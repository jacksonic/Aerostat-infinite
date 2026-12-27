import * as THREE from 'three';
import { CollisionBox, LightAnchor } from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  BLUE_CENTERLINE_LEN,
  BLUE_LINE_STATIONS,
  BlueTrackPoint,
  evalBlueCenterlinePoint,
} from './blueLinePath';
import { GREEN_YARD_MAX_BX, GREEN_YARD_MIN_BX } from './greenYardPath';
import {
  BOTANICAL_CENTER_X,
  BOTANICAL_CENTER_Z,
  CityBuilderContext,
  DOWNTOWN_RADIUS_BLOCKS,
  GRID_STEP,
  MIDTOWN_RADIUS_BLOCKS,
  MONO_NORTH_LOOP_BX,
  RED_LINE_MAX_STATION_B,
  RED_YARD_LOOP_BX,
  RED_YARD_PORTAL_BX,
  RED_YARD_ROW_BZ,
  getGreenLineMaxAbsBx,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { getAllRiverSegments } from './riverNetwork';

/**
 * Renders a high-resolution 1930s Art Deco illuminated transit map of Metropolis
 * depicting every live transit system in the world using their true city coordinates:
 * - Green Line E-W Subway Grid, N-S transfers, Country Loops & Green Line Car Yard
 * - Red Line 45° NW-SE Express Subway, Harbourfront Loop & NW Surface Switching Yard
 * - Blue Line Northern Curved Grand Loop (sampled directly from evalBlueCenterlinePoint)
 * - Yellow Line 45° SW-NE Suspended Monorail, Harbor Loop, Botanical Gardens & NE Loop
 * - Silver Zephyr Northbound Streamliner Rail (Union West Terminal -> Country)
 * - Surface Streetcar Avenue Network
 */
function createMetropolisTransitMapMaterial(ctx: CityBuilderContext): THREE.MeshStandardMaterial {
  const W = 2048;
  const H = 1536;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d')!;

  // 1. Deep bronze-ebony outer mat & gilded Art Deco double frame border
  c.fillStyle = '#15120f';
  c.fillRect(0, 0, W, H);

  c.strokeStyle = '#d4a254';
  c.lineWidth = 8;
  c.strokeRect(18, 18, W - 36, H - 36);
  c.strokeStyle = '#f2deb4';
  c.lineWidth = 2.5;
  c.strokeRect(30, 30, W - 60, H - 60);

  // Art Deco stepped corner ornaments
  const drawCornerAccent = (ox: number, oy: number, sx: number, sy: number) => {
    c.save();
    c.translate(ox, oy);
    c.scale(sx, sy);
    c.fillStyle = '#d4a254';
    c.fillRect(0, 0, 28, 8);
    c.fillRect(0, 0, 8, 28);
    c.fillRect(14, 14, 12, 12);
    c.restore();
  };
  drawCornerAccent(34, 34, 1, 1);
  drawCornerAccent(W - 34, 34, -1, 1);
  drawCornerAccent(34, H - 34, 1, -1);
  drawCornerAccent(W - 34, H - 34, -1, -1);

  // 2. Monumental Top Title Cartouche
  c.fillStyle = '#1b1713';
  c.fillRect(54, 44, W - 108, 108);
  c.strokeStyle = '#c89748';
  c.lineWidth = 3;
  c.strokeRect(54, 44, W - 108, 108);

  // Flanking Art Deco chevron bars inside header
  c.fillStyle = '#c89748';
  for (let i = 0; i < 3; i++) {
    c.fillRect(80 + i * 16, 70 + i * 7, 110 - i * 24, 4);
    c.fillRect(W - 190 + i * 8, 70 + i * 7, 110 - i * 24, 4);
    c.fillRect(80 + i * 16, 124 - i * 7, 110 - i * 24, 4);
    c.fillRect(W - 190 + i * 8, 124 - i * 7, 110 - i * 24, 4);
  }

  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#f8ecd4';
  c.font = 'bold 46px Georgia, "Times New Roman", serif';
  c.fillText('METROPOLIS  TRANSIT  SYSTEM', W * 0.5, 86);

  c.fillStyle = '#d8aa5b';
  c.font = 'bold 20px monospace';
  c.fillText('OFFICIAL SUBWAY, MONORAIL, STREAMLINER & STREETCAR NETWORK  ·  UNION STATION', W * 0.5, 128);

  // 3. Map Viewport & Isotropic Block-to-Canvas Projection
  const mapL = 54;
  const mapT = 166;
  const mapW = W - 108; // 1940
  const mapH = 1094; // bottom at y = 1260
  const mapR = mapL + mapW;
  const mapB = mapT + mapH;

  // Center horizontally at Union Station (bx = 0), vertically near waterfront so bz ∈ [-45..+5] fits cleanly
  const scale = 20.8; // px per city block (70m)
  const originX = W * 0.5;
  const originY = 1138;
  const toX = (bx: number) => originX + bx * scale;
  const toY = (bz: number) => originY + bz * scale;
  const worldToX = (wx: number) => originX + (wx / GRID_STEP) * scale;
  const worldToY = (wz: number) => originY + (wz / GRID_STEP) * scale;

  c.save();
  c.beginPath();
  c.rect(mapL, mapT, mapW, mapH);
  c.clip();

  // Layer A: Land Background (Country Zone) + Concentric Midtown & Downtown Semi-Circular Zones
  c.fillStyle = '#d9d8c4'; // Country sage-parchment
  c.fillRect(mapL, mapT, mapW, mapH);

  // Subtle radial glow from Union Station
  const landGrad = c.createRadialGradient(originX, originY, 40, originX, originY, MIDTOWN_RADIUS_BLOCKS * scale * 1.2);
  landGrad.addColorStop(0, '#f5eedc');
  landGrad.addColorStop(0.55, '#ece3cc');
  landGrad.addColorStop(1, '#d4d5bf');
  c.fillStyle = landGrad;
  c.fillRect(mapL, mapT, mapW, mapH);

  // Midtown 40-block zone disk
  c.beginPath();
  c.arc(originX, originY, MIDTOWN_RADIUS_BLOCKS * scale, Math.PI, 0, false);
  c.closePath();
  c.fillStyle = '#eae1cb';
  c.fill();

  // Downtown 20-block zone disk
  c.beginPath();
  c.arc(originX, originY, DOWNTOWN_RADIUS_BLOCKS * scale, Math.PI, 0, false);
  c.closePath();
  c.fillStyle = '#f5eedc';
  c.fill();

  // Subtle urban block street-grid hairlines (every 2 blocks over land)
  const shoreY = toY(1.45);
  c.strokeStyle = 'rgba(130, 114, 84, 0.16)';
  c.lineWidth = 1;
  c.beginPath();
  for (let bx = -46; bx <= 46; bx += 2) {
    const px = toX(bx);
    c.moveTo(px, mapT);
    c.lineTo(px, shoreY);
  }
  for (let bz = -46; bz <= 1; bz += 2) {
    const py = toY(bz);
    c.moveTo(mapL, py);
    c.lineTo(mapR, py);
  }
  c.stroke();

  // Concentric Zone Boundary Arcs & Labels
  c.save();
  c.setLineDash([12, 8]);
  c.strokeStyle = 'rgba(138, 106, 54, 0.55)';
  c.lineWidth = 2.2;
  c.beginPath();
  c.arc(originX, originY, DOWNTOWN_RADIUS_BLOCKS * scale, Math.PI, 0, false);
  c.stroke();

  c.strokeStyle = 'rgba(105, 116, 82, 0.65)';
  c.lineWidth = 2.6;
  c.beginPath();
  c.arc(originX, originY, MIDTOWN_RADIUS_BLOCKS * scale, Math.PI, 0, false);
  c.stroke();
  c.restore();

  // Subtle zone labels tucked cleanly into open western/eastern arcs
  c.font = 'bold 17px Georgia, serif';
  c.fillStyle = 'rgba(120, 92, 48, 0.72)';
  c.textAlign = 'center';
  c.fillText('DOWNTOWN', toX(-12.5), toY(-6.2));
  c.fillText('MIDTOWN', toX(-27.5), toY(-10.5));
  c.fillText('MIDTOWN', toX(27.5), toY(-10.5));
  c.fillStyle = 'rgba(84, 98, 66, 0.85)';
  c.fillText('COUNTRY', toX(-40.5), toY(-21.5));
  c.fillText('COUNTRY', toX(40.5), toY(-21.5));

  // Layer B: Metropolis Harbor & Waterfront Seawall (bz >= 1.45)
  const seaGrad = c.createLinearGradient(0, shoreY, 0, mapB);
  seaGrad.addColorStop(0, '#234f63');
  seaGrad.addColorStop(0.5, '#193b4c');
  seaGrad.addColorStop(1, '#122b38');
  c.fillStyle = seaGrad;
  c.fillRect(mapL, shoreY, mapW, mapB - shoreY);

  // Fine nautical shoreline bathymetry ripples
  c.strokeStyle = 'rgba(165, 208, 224, 0.22)';
  c.lineWidth = 1.5;
  for (let wi = 1; wi <= 4; wi++) {
    const wy = shoreY + wi * 11;
    c.beginPath();
    c.moveTo(mapL, wy);
    c.lineTo(mapR, wy);
    c.stroke();
  }

  // Layer B2: Metropolis River & Downtown West Canal (flowing south from northern valleys into the Harbor)
  const riverSegs = getAllRiverSegments();
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < riverSegs.length; i++) {
      const seg = riverSegs[i];
      const wPx = ((seg.halfW0 + seg.halfW1) / GRID_STEP) * scale;
      c.strokeStyle = pass === 0 ? '#7999a4' : '#245266';
      c.lineWidth = Math.max(2.5, wPx + (pass === 0 ? 4.0 : 0.0));
      c.beginPath();
      c.moveTo(worldToX(seg.x0), worldToY(seg.z0));
      c.lineTo(worldToX(seg.x1), worldToY(seg.z1));
      c.stroke();
    }
  }
  c.save();
  c.translate(toX(-7.5), toY(-10.0));
  c.rotate(-Math.PI / 2);
  c.font = 'bold 14px Georgia, serif';
  c.fillStyle = '#d8eef4';
  c.textAlign = 'center';
  c.fillText('METROPOLIS  RIVER  CANAL', 0, 1);
  c.restore();
  c.restore();

  // Waterfront promenade / piers / parkland / beach strip along bz = 1
  c.fillStyle = '#c5b898';
  c.fillRect(toX(-DOWNTOWN_RADIUS_BLOCKS), toY(0.85), DOWNTOWN_RADIUS_BLOCKS * 2 * scale, 0.60 * scale);
  c.fillStyle = '#9bb385'; // Midtown waterfront parkland
  c.fillRect(toX(-MIDTOWN_RADIUS_BLOCKS), toY(0.85), (MIDTOWN_RADIUS_BLOCKS - DOWNTOWN_RADIUS_BLOCKS) * scale, 0.60 * scale);
  c.fillRect(toX(DOWNTOWN_RADIUS_BLOCKS), toY(0.85), (MIDTOWN_RADIUS_BLOCKS - DOWNTOWN_RADIUS_BLOCKS) * scale, 0.60 * scale);
  c.fillStyle = '#cfc29f'; // Country natural beach & rocks
  c.fillRect(mapL, toY(0.85), toX(-MIDTOWN_RADIUS_BLOCKS) - mapL, 0.60 * scale);
  c.fillRect(toX(MIDTOWN_RADIUS_BLOCKS), toY(0.85), mapR - toX(MIDTOWN_RADIUS_BLOCKS), 0.60 * scale);

  // Downtown piers jutting slightly into the harbor
  c.fillStyle = '#9e8d6c';
  for (let pxB = -18; pxB <= 18; pxB += 3) {
    if (Math.abs(pxB) <= 2) continue;
    c.fillRect(toX(pxB) - 3, shoreY, 6, 14);
  }
  c.strokeStyle = '#705c3b';
  c.lineWidth = 2.5;
  c.beginPath();
  c.moveTo(mapL, shoreY);
  c.lineTo(mapR, shoreY);
  c.stroke();

  c.fillStyle = 'rgba(196, 224, 236, 0.68)';
  c.font = 'italic bold 26px Georgia, serif';
  c.textAlign = 'center';
  c.fillText('M E T R O P O L I S    H A R B O R', toX(16.5), toY(3.85));
  c.fillText('M E T R O P O L I S    H A R B O R', toX(-19.5), toY(3.85));

  // Layer C: Surface Streetcar Avenue Network (warm copper dashed hairlines)
  c.save();
  c.strokeStyle = 'rgba(184, 108, 44, 0.42)';
  c.lineWidth = 2.0;
  c.setLineDash([6, 4]);
  for (let routeIdx = -13; routeIdx <= 13; routeIdx++) {
    const sx = routeIdx * 3 + 0.5;
    if (Math.abs(sx) >= MIDTOWN_RADIUS_BLOCKS - 0.5) continue;
    const maxNorthBz = -Math.floor(Math.sqrt(Math.max(0, MIDTOWN_RADIUS_BLOCKS * MIDTOWN_RADIUS_BLOCKS - sx * sx)));
    if (maxNorthBz >= 0) continue;
    const xPx = toX(sx);
    c.beginPath();
    c.moveTo(xPx, toY(0.95));
    c.lineTo(xPx, toY(maxNorthBz));
    c.stroke();
  }
  c.restore();

  // Layer D: GREEN LINE SUBWAY (E-W Grid + Country Balloon Loops + N-S Transfers + Green Yard)
  // Subtle N-S transfer connectors along even columns
  c.strokeStyle = 'rgba(26, 138, 82, 0.34)';
  c.lineWidth = 2.4;
  for (let bx = -36; bx <= 36; bx += 4) {
    const maxN = -Math.floor(Math.sqrt(Math.max(0, MIDTOWN_RADIUS_BLOCKS * MIDTOWN_RADIUS_BLOCKS - bx * bx)) / 2) * 2;
    if (maxN < 0) {
      c.beginPath();
      c.moveTo(toX(bx), toY(0));
      c.lineTo(toX(bx), toY(maxN));
      c.stroke();
    }
  }

  // E-W Green Line trunk rows with country-border balloon turnaround loops
  for (let bz = 0; bz >= -38; bz -= 2) {
    const maxAbs = getGreenLineMaxAbsBx(bz);
    if (maxAbs < 0) continue;
    const isMainRow = bz === 0 || bz % 6 === 0;
    const yPx = toY(bz);
    const xL = toX(-maxAbs);
    const xR = toX(maxAbs);

    // Cream casing for crisp separation
    c.strokeStyle = '#f5eedc';
    c.lineWidth = isMainRow ? 8.5 : 5.5;
    c.beginPath();
    c.moveTo(xL, yPx);
    c.lineTo(xR, yPx);
    c.stroke();

    // Emerald Green trunk line
    c.strokeStyle = isMainRow ? '#178a4c' : '#25a35e';
    c.lineWidth = isMainRow ? 5.2 : 3.0;
    c.beginPath();
    c.moveTo(xL, yPx);
    c.lineTo(xR, yPx);
    c.stroke();

    // Underground balloon turnaround loops at BOTH country edges ±(maxAbs + 1)
    c.strokeStyle = '#178a4c';
    c.lineWidth = isMainRow ? 3.2 : 2.2;
    for (const dir of [-1, 1] as const) {
      const lx = toX(dir * (maxAbs + 0.85));
      c.beginPath();
      c.arc(lx, yPx, isMainRow ? 7.5 : 5.2, 0, Math.PI * 2);
      c.stroke();
    }

    // Station tick circles on key E-W rows
    if (isMainRow) {
      for (let bx = -maxAbs; bx <= maxAbs; bx += 4) {
        if (bx === 0 && bz === 0) continue;
        if (bz === 0 && bx >= GREEN_YARD_MIN_BX && bx <= GREEN_YARD_MAX_BX) continue;
        c.fillStyle = '#f5eedc';
        c.beginPath();
        c.arc(toX(bx), yPx, 3.6, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#146e3c';
        c.lineWidth = 1.6;
        c.stroke();
      }
    }
  }

  // Green Line Car Yard & Workshops (bx = 8..12, bz = 0)
  {
    const gyX0 = toX(GREEN_YARD_MIN_BX - 0.3);
    const gyX1 = toX(GREEN_YARD_MAX_BX + 0.3);
    const gyY = toY(0);
    c.fillStyle = '#134e2c';
    c.fillRect(gyX0, gyY - 12, gyX1 - gyX0, 24);
    c.strokeStyle = '#6fe09c';
    c.lineWidth = 2;
    c.strokeRect(gyX0, gyY - 12, gyX1 - gyX0, 24);
    for (const dy of [-5, 0, 5]) {
      c.beginPath();
      c.moveTo(gyX0 + 4, gyY + dy);
      c.lineTo(gyX1 - 4, gyY + dy);
      c.stroke();
    }
    // Callout label
    c.fillStyle = '#114426';
    c.fillRect(toX(10) - 66, gyY + 18, 132, 22);
    c.strokeStyle = '#6fe09c';
    c.lineWidth = 1.4;
    c.strokeRect(toX(10) - 66, gyY + 18, 132, 22);
    c.fillStyle = '#e8fff0';
    c.font = 'bold 12px monospace';
    c.textAlign = 'center';
    c.fillText('GREEN LINE YARD', toX(10), gyY + 30);
  }

  // Layer E: SILVER ZEPHYR STREAMLINER (Northbound Heavy Rail along bx = -1 from Union West Terminal)
  {
    const szX = toX(-1);
    const szStartY = toY(0);
    const szEndY = toY(-44.5);

    // Dark steel casing
    c.strokeStyle = '#24303e';
    c.lineWidth = 10.5;
    c.beginPath();
    c.moveTo(szX, szStartY);
    c.lineTo(szX, szEndY);
    c.stroke();

    // Bright burnished silver core
    c.strokeStyle = '#dde7f2';
    c.lineWidth = 5.6;
    c.beginPath();
    c.moveTo(szX, szStartY);
    c.lineTo(szX, szEndY);
    c.stroke();

    // Classic cartographic railway cross-hatch ticks
    c.strokeStyle = '#334558';
    c.lineWidth = 2.0;
    for (let py = szStartY - 10; py >= szEndY + 12; py -= 14) {
      c.beginPath();
      c.moveTo(szX - 5, py);
      c.lineTo(szX + 5, py);
      c.stroke();
    }

    // Passing sidings every 10 blocks (bz = -10, -20, -30, -40)
    for (const sBz of [-10, -20, -30, -40]) {
      const sy = toY(sBz);
      c.fillStyle = '#24303e';
      c.beginPath();
      c.ellipse(szX, sy, 7.5, 13, 0, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#eef5fc';
      c.lineWidth = 2.2;
      c.stroke();
    }

    // Northbound arrow head + Silver Zephyr label
    c.fillStyle = '#24303e';
    c.beginPath();
    c.moveTo(szX, szEndY - 14);
    c.lineTo(szX - 10, szEndY + 4);
    c.lineTo(szX + 10, szEndY + 4);
    c.closePath();
    c.fill();
    c.strokeStyle = '#eef5fc';
    c.lineWidth = 2;
    c.stroke();

    c.fillStyle = '#1e2b38';
    c.fillRect(szX - 96, szEndY - 40, 192, 24);
    c.strokeStyle = '#d4e2f0';
    c.lineWidth = 1.6;
    c.strokeRect(szX - 96, szEndY - 40, 192, 24);
    c.fillStyle = '#f2f7fc';
    c.font = 'bold 13px monospace';
    c.textAlign = 'center';
    c.fillText('SILVER ZEPHYR ↑ COUNTRY', szX, szEndY - 28);
  }

  // Layer F: YELLOW LINE MONORAIL (45° SW-NE Suspended Express + Harbor Loop + Botanical Gardens + NE Country Loop)
  {
    const yLoopSWx = toX(-2.3);
    const yLoopSWy = toY(2.3);
    const yEndNEx = toX(MONO_NORTH_LOOP_BX - 0.5);
    const yEndNEy = toY(-(MONO_NORTH_LOOP_BX - 0.5));

    // Dark bronze casing
    c.strokeStyle = '#4a3208';
    c.lineWidth = 11.5;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(yLoopSWx, yLoopSWy);
    c.lineTo(yEndNEx, yEndNEy);
    c.stroke();

    // Vibrant golden monorail line
    c.strokeStyle = '#f5be2c';
    c.lineWidth = 6.8;
    c.beginPath();
    c.moveTo(yLoopSWx, yLoopSWy);
    c.lineTo(yEndNEx, yEndNEy);
    c.stroke();

    // SW Harbor Over-Water Turnaround Loop
    c.strokeStyle = '#4a3208';
    c.lineWidth = 9.5;
    c.beginPath();
    c.arc(toX(-2.85), toY(2.85), 14, 0, Math.PI * 2);
    c.stroke();
    c.strokeStyle = '#f5be2c';
    c.lineWidth = 5.2;
    c.stroke();

    // NE Country Boundary Turnaround Loop
    c.strokeStyle = '#4a3208';
    c.lineWidth = 9.5;
    c.beginPath();
    c.arc(toX(MONO_NORTH_LOOP_BX + 0.15), toY(-(MONO_NORTH_LOOP_BX + 0.15)), 12, 0, Math.PI * 2);
    c.stroke();
    c.strokeStyle = '#f5be2c';
    c.lineWidth = 5.2;
    c.stroke();

    // Monorail stations every 4 diagonal blocks
    for (let k = 4; k <= 28; k += 4) {
      const mx = toX(k);
      const my = toY(-k);
      c.fillStyle = '#fff8df';
      c.beginPath();
      c.arc(mx, my, 5.8, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#7a5209';
      c.lineWidth = 2.4;
      c.stroke();
    }

    // Callout badges for Harbor Loop & NE Country Loop
    c.fillStyle = '#3b2807';
    c.fillRect(toX(-2.85) - 72, toY(2.85) + 19, 144, 22);
    c.strokeStyle = '#f5be2c';
    c.lineWidth = 1.4;
    c.strokeRect(toX(-2.85) - 72, toY(2.85) + 19, 144, 22);
    c.fillStyle = '#fff3c4';
    c.font = 'bold 12px monospace';
    c.textAlign = 'center';
    c.fillText('HARBOR MONORAIL LOOP', toX(-2.85), toY(2.85) + 30);

    c.fillStyle = '#3b2807';
    c.fillRect(toX(MONO_NORTH_LOOP_BX + 0.15) - 74, toY(-(MONO_NORTH_LOOP_BX + 0.15)) - 38, 148, 22);
    c.strokeStyle = '#f5be2c';
    c.strokeRect(toX(MONO_NORTH_LOOP_BX + 0.15) - 74, toY(-(MONO_NORTH_LOOP_BX + 0.15)) - 38, 148, 22);
    c.fillStyle = '#fff3c4';
    c.fillText('NE MONORAIL LOOP', toX(MONO_NORTH_LOOP_BX + 0.15), toY(-(MONO_NORTH_LOOP_BX + 0.15)) - 27);
  }

  // Layer G: RED LINE SUBWAY (45° NW-SE Express + Harbourfront Loop + NW Switching Yard & Loop)
  {
    const rSE = toX(1.0);
    const rSEy = toY(1.0);
    const rNWx = toX(RED_LINE_MAX_STATION_B);
    const rNWy = toY(RED_LINE_MAX_STATION_B);
    const rCurveX = toX(RED_YARD_PORTAL_BX + 0.5);
    const rYardY = toY(RED_YARD_ROW_BZ);
    const rYardEndX = toX(RED_YARD_LOOP_BX + 0.35);

    const drawRedPath = () => {
      c.beginPath();
      c.moveTo(rSE, rSEy);
      c.lineTo(rNWx, rNWy);
      c.quadraticCurveTo(toX(-29), rYardY, rCurveX, rYardY);
      c.lineTo(rYardEndX, rYardY);
    };

    c.strokeStyle = '#4f110c';
    c.lineWidth = 11.5;
    c.lineCap = 'round';
    drawRedPath();
    c.stroke();

    c.strokeStyle = '#dc3626';
    c.lineWidth = 6.8;
    drawRedPath();
    c.stroke();

    // SE Harbourfront Loop at (1, 1)
    c.strokeStyle = '#4f110c';
    c.lineWidth = 8.5;
    c.beginPath();
    c.arc(toX(1.45), toY(1.45), 10, 0, Math.PI * 2);
    c.stroke();
    c.strokeStyle = '#dc3626';
    c.lineWidth = 4.6;
    c.stroke();

    // NW Country Red Line Switching Yard & 180° Surface Turnaround Loop (-30..-33, -29)
    const ryX0 = toX(RED_YARD_LOOP_BX + 0.5);
    const ryX1 = toX(RED_YARD_PORTAL_BX + 0.2);
    c.fillStyle = '#5c140e';
    c.fillRect(ryX0, rYardY - 12, ryX1 - ryX0, 24);
    c.strokeStyle = '#ff8a7a';
    c.lineWidth = 2;
    c.strokeRect(ryX0, rYardY - 12, ryX1 - ryX0, 24);
    for (const dy of [-5, 0, 5]) {
      c.beginPath();
      c.moveTo(ryX0 + 3, rYardY + dy);
      c.lineTo(ryX1 - 3, rYardY + dy);
      c.stroke();
    }
    // 180° surface turnaround loop at (-33, -29)
    c.strokeStyle = '#4f110c';
    c.lineWidth = 8.5;
    c.beginPath();
    c.arc(toX(RED_YARD_LOOP_BX - 0.15), rYardY, 12, 0, Math.PI * 2);
    c.stroke();
    c.strokeStyle = '#dc3626';
    c.lineWidth = 4.6;
    c.stroke();

    // Red Line Stations every 2 diagonal blocks
    for (let k = -2; k >= RED_LINE_MAX_STATION_B; k -= 2) {
      const rx = toX(k);
      const ry = toY(k);
      c.fillStyle = '#fff0ed';
      c.beginPath();
      c.arc(rx, ry, k % 4 === 0 ? 5.6 : 3.8, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#80170f';
      c.lineWidth = 2.0;
      c.stroke();
    }

    // Callout badges for Red Line Yard & Harbourfront Loop
    c.fillStyle = '#4f110c';
    c.fillRect(toX(-31.5) - 78, rYardY - 38, 156, 22);
    c.strokeStyle = '#ff8a7a';
    c.lineWidth = 1.4;
    c.strokeRect(toX(-31.5) - 78, rYardY - 38, 156, 22);
    c.fillStyle = '#ffe8e4';
    c.font = 'bold 12px monospace';
    c.textAlign = 'center';
    c.fillText('RED LINE YARD & LOOP', toX(-31.5), rYardY - 27);

    c.fillStyle = '#4f110c';
    c.fillRect(toX(3.8) - 66, toY(2.6) - 11, 132, 22);
    c.strokeStyle = '#ff8a7a';
    c.strokeRect(toX(3.8) - 66, toY(2.6) - 11, 132, 22);
    c.fillStyle = '#ffe8e4';
    c.fillText('HARBOURFRONT LOOP', toX(3.8), toY(2.6));
  }

  // Layer H: BLUE LINE GRAND NORTHERN CURVED LOOP (exact geometry from evalBlueCenterlinePoint!)
  {
    const pt: BlueTrackPoint = { x: 0, z: 0, tx: 0, tz: 0, nx: 0, nz: 0, curvature: 0 };
    const samples = 420;

    const traceBlueLoop = () => {
      c.beginPath();
      for (let i = 0; i <= samples; i++) {
        const s = (BLUE_CENTERLINE_LEN * i) / samples;
        evalBlueCenterlinePoint(s, pt);
        const px = worldToX(pt.x);
        const py = worldToY(pt.z);
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
    };

    // Crisp ivory outer halo + deep navy casing + brilliant royal sapphire core
    c.strokeStyle = '#f5eedc';
    c.lineWidth = 13.0;
    c.lineJoin = 'round';
    traceBlueLoop();
    c.stroke();

    c.strokeStyle = '#10295c';
    c.lineWidth = 9.8;
    traceBlueLoop();
    c.stroke();

    c.strokeStyle = '#2d72f5';
    c.lineWidth = 6.2;
    traceBlueLoop();
    c.stroke();

    // Plot ALL 16 named intermediate Blue Line stations + selected crisp labels
    const labeledStations = new Set([
      'Belvedere North',
      'Astor Heights',
      'Palisade Gate',
      'Northridge West',
      'Northridge East',
      'Highland Crest',
      'Sutton Commons',
      'Conservatory Row',
    ]);
    for (let i = 1; i < BLUE_LINE_STATIONS.length; i++) {
      const st = BLUE_LINE_STATIONS[i];
      const sx = worldToX(st.worldX);
      const sy = worldToY(st.worldZ);
      c.fillStyle = '#eef5ff';
      c.beginPath();
      c.arc(sx, sy, 5.8, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#153a8a';
      c.lineWidth = 2.6;
      c.stroke();

      if (labeledStations.has(st.name)) {
        const isTopRow = st.bz <= -37;
        const isWest = st.bx < 0;
        c.font = 'bold 13px monospace';
        const tw = c.measureText(st.name.toUpperCase()).width + 14;
        const lx = isTopRow ? sx : isWest ? sx - tw * 0.5 - 12 : sx + tw * 0.5 + 12;
        const ly = isTopRow ? sy - 20 : sy;
        c.fillStyle = 'rgba(14, 34, 78, 0.88)';
        c.fillRect(lx - tw * 0.5, ly - 10, tw, 20);
        c.strokeStyle = '#7bb0ff';
        c.lineWidth = 1.2;
        c.strokeRect(lx - tw * 0.5, ly - 10, tw, 20);
        c.fillStyle = '#eaf2ff';
        c.textAlign = 'center';
        c.fillText(st.name.toUpperCase(), lx, ly + 1);
      }
    }
  }

  // Layer I: Grand Botanical Gardens Crystal Palace Landmark (bx = 2.5, bz = -2.5)
  {
    const bgX = worldToX(BOTANICAL_CENTER_X);
    const bgY = worldToY(BOTANICAL_CENTER_Z);
    c.fillStyle = '#1a6e43';
    c.beginPath();
    c.arc(bgX, bgY, 13, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#f8f5e8';
    c.lineWidth = 3;
    c.stroke();
    // Crystal dome ironwork cross
    c.strokeStyle = '#b9f2d0';
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(bgX - 8, bgY);
    c.lineTo(bgX + 8, bgY);
    c.moveTo(bgX, bgY - 8);
    c.lineTo(bgX, bgY + 8);
    c.stroke();

    c.fillStyle = '#144d2f';
    c.fillRect(bgX + 16, bgY - 12, 152, 24);
    c.strokeStyle = '#b9f2d0';
    c.lineWidth = 1.4;
    c.strokeRect(bgX + 16, bgY - 12, 152, 24);
    c.fillStyle = '#e8fff2';
    c.font = 'bold 12px monospace';
    c.textAlign = 'center';
    c.fillText('BOTANICAL GARDENS', bgX + 92, bgY + 1);
  }

  // Layer J: UNION STATION GRAND HUB MEDALLION at (0, 0) ("YOU ARE HERE")
  {
    const ux = toX(0);
    const uy = toY(0);
    // Golden starburst halo
    c.fillStyle = 'rgba(245, 190, 44, 0.28)';
    c.beginPath();
    c.arc(ux, uy, 30, 0, Math.PI * 2);
    c.fill();

    // Multi-line transfer ring
    c.fillStyle = '#16130f';
    c.beginPath();
    c.arc(ux, uy, 19, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#f5be2c';
    c.lineWidth = 4.5;
    c.stroke();

    c.fillStyle = '#fff8e6';
    c.beginPath();
    c.arc(ux, uy, 10, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = '#16130f';
    c.beginPath();
    c.arc(ux, uy, 4.5, 0, Math.PI * 2);
    c.fill();

    // Prominent "UNION STATION · YOU ARE HERE" cartouche tucked cleanly in harbor just south of hub
    c.fillStyle = '#16130f';
    c.fillRect(ux - 108, uy + 24, 216, 42);
    c.strokeStyle = '#e0af52';
    c.lineWidth = 2.6;
    c.strokeRect(ux - 108, uy + 24, 216, 42);
    c.fillStyle = '#f8ecd4';
    c.font = 'bold 16px Georgia, serif';
    c.textAlign = 'center';
    c.fillText('UNION STATION', ux, uy + 40);
    c.fillStyle = '#f5be2c';
    c.font = 'bold 12px monospace';
    c.fillText('★  YOU ARE HERE  ★', ux, uy + 56);
  }

  // Layer K: Art Deco Compass Rose in Lower-Right Harbor Corner
  {
    const crX = mapR - 92;
    const crY = mapB - 86;
    c.save();
    c.translate(crX, crY);
    c.fillStyle = 'rgba(18, 30, 38, 0.85)';
    c.beginPath();
    c.arc(0, 0, 56, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#d4a254';
    c.lineWidth = 2.5;
    c.stroke();

    // 4 cardinal Art Deco diamond points
    for (let k = 0; k < 4; k++) {
      c.save();
      c.rotate((k * Math.PI) / 2);
      c.fillStyle = k === 0 ? '#f5be2c' : '#d4a254';
      c.beginPath();
      c.moveTo(0, -40);
      c.lineTo(8, 0);
      c.lineTo(0, -8);
      c.closePath();
      c.fill();
      c.fillStyle = '#7a5926';
      c.beginPath();
      c.moveTo(0, -40);
      c.lineTo(-8, 0);
      c.lineTo(0, -8);
      c.closePath();
      c.fill();
      c.restore();
    }
    c.fillStyle = '#f8ecd4';
    c.font = 'bold 16px Georgia, serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('N', 0, -47);
    c.font = 'bold 13px Georgia, serif';
    c.fillText('S', 0, 47);
    c.fillText('E', 46, 0);
    c.fillText('W', -46, 0);
    c.restore();
  }

  c.restore(); // End map viewport clip

  // Crisp gold border framing the map viewport
  c.strokeStyle = '#d4a254';
  c.lineWidth = 4;
  c.strokeRect(mapL, mapT, mapW, mapH);

  // 4. Bottom Legend Panel (y = 1278..1494) — All 6 Metropolis Transit Lines!
  const legT = 1278;
  const legH = 216;
  c.fillStyle = '#1b1713';
  c.fillRect(54, legT, W - 108, legH);
  c.strokeStyle = '#c89748';
  c.lineWidth = 3;
  c.strokeRect(54, legT, W - 108, legH);

  const legendItems: Array<{
    title: string;
    detail: string;
    color: string;
    style: 'solid' | 'rail' | 'dashed';
  }> = [
    {
      title: 'GREEN LINE SUBWAY',
      detail: 'E–W Grid, N–S Transfers, Loops & Car Yard',
      color: '#1ea35a',
      style: 'solid',
    },
    {
      title: 'RED LINE EXPRESS',
      detail: '45° NW–SE Subway, Harbourfront & NW Yard',
      color: '#dc3626',
      style: 'solid',
    },
    {
      title: 'BLUE LINE GRAND LOOP',
      detail: '30° Curved Union Vault & Northern Loop',
      color: '#2d72f5',
      style: 'solid',
    },
    {
      title: 'YELLOW LINE MONORAIL',
      detail: '45° SW–NE Suspended · Botanical Gardens',
      color: '#f5be2c',
      style: 'solid',
    },
    {
      title: 'SILVER ZEPHYR RAIL',
      detail: 'Northbound Streamliner · Union West Terminal',
      color: '#dde7f2',
      style: 'rail',
    },
    {
      title: 'STREETCAR NETWORK',
      detail: 'Surface Avenue Trolleys · Downtown & Midtown',
      color: '#c97b36',
      style: 'dashed',
    },
  ];

  const colW = (W - 148) / 3;
  for (let i = 0; i < legendItems.length; i++) {
    const item = legendItems[i];
    const col = i % 3;
    const row = Math.floor(i / 3);
    const lx = 84 + col * colW;
    const ly = legT + 56 + row * 94;

    // Color swatch bar
    c.save();
    if (item.style === 'rail') {
      c.strokeStyle = '#24303e';
      c.lineWidth = 14;
      c.beginPath();
      c.moveTo(lx, ly);
      c.lineTo(lx + 72, ly);
      c.stroke();
      c.strokeStyle = item.color;
      c.lineWidth = 8;
      c.stroke();
      c.strokeStyle = '#334558';
      c.lineWidth = 2.5;
      for (let tx = lx + 10; tx <= lx + 64; tx += 14) {
        c.beginPath();
        c.moveTo(tx, ly - 6);
        c.lineTo(tx, ly + 6);
        c.stroke();
      }
    } else {
      c.strokeStyle = item.color;
      c.lineWidth = item.style === 'dashed' ? 6 : 10;
      if (item.style === 'dashed') c.setLineDash([12, 7]);
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(lx + 4, ly);
      c.lineTo(lx + 68, ly);
      c.stroke();
      if (item.style === 'solid') {
        c.fillStyle = '#fff8e8';
        c.beginPath();
        c.arc(lx + 36, ly, 5.5, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#15120f';
        c.lineWidth = 2;
        c.stroke();
      }
    }
    c.restore();

    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = '#f8ecd4';
    c.font = 'bold 22px Georgia, serif';
    c.fillText(item.title, lx + 88, ly - 12);

    c.fillStyle = '#cbb996';
    c.font = 'bold 15px monospace';
    c.fillText(item.detail, lx + 88, ly + 15);
  }

  const tex = ctx.regTex(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;

  return ctx.regMat(
    ctx.mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xfff1d6),
        emissiveIntensity: 0.42,
        roughness: 0.34,
        metalness: 0.08,
      })
    )
  );
}

/**
 * Mounts the illuminated Beaux-Arts / Art Deco Metropolis Transit Wall Map
 * onto the unobstructed solid limestone South Wall SE Bay of Union Station Gallery
 * (x = +7.10, z = +24.38, facing North -Z straight toward the Central Clock Pavilion).
 */
export function attachUnionTransitWallMap(
  ctx: CityBuilderContext,
  hotelInteriorGroup: THREE.Group,
  colliders: CollisionBox[],
  interiorCasters: StaticShadowCaster[],
  lightAnchors: LightAnchor[],
  cx: number,
  cz: number,
  galleryY: number,
  key: string
): void {
  const { mats, regGeo, pushStaticBoxCaster } = ctx;

  // Solid window-free bay on Union Station Gallery South Wall (x ∈ [4.70, 9.50], inner wall face at z = +24.50)
  const mapX = 7.10;
  const mapY = galleryY + 2.58; // 2.76m center (eye-level walkable viewing: y ∈ [1.17..4.35])
  const wallZ = 24.50;
  const faceW = 4.24;
  const faceH = 3.18; // Exact 4:3 aspect matching 2048x1536 canvas

  const mapGroup = new THREE.Group();
  mapGroup.position.set(mapX, 0, wallZ);
  hotelInteriorGroup.add(mapGroup);

  const addPart = (
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    mat: THREE.Material
  ) => {
    const m = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w, h, d)), mat);
    m.position.set(lx, ly, lz);
    m.receiveShadow = true;
    mapGroup.add(m);
    return m;
  };

  // 1. Dark mahogany shadow-box backplate proud of limestone wall
  addPart(faceW + 0.34, faceH + 0.34, 0.14, 0, mapY, -0.075, mats.mahoganyWood);

  // 2. Stepped heavy aged-brass Art Deco frame molding & 4 corner rosettes
  const frameT = 0.16;
  const frameD = 0.22;
  addPart(faceW + frameT * 2 + 0.08, frameT, frameD, 0, mapY + faceH * 0.5 + frameT * 0.5, -0.11, mats.agedBrass);
  addPart(faceW + frameT * 2 + 0.08, frameT, frameD, 0, mapY - faceH * 0.5 - frameT * 0.5, -0.11, mats.agedBrass);
  addPart(frameT, faceH + 0.04, frameD, -(faceW * 0.5 + frameT * 0.5), mapY, -0.11, mats.agedBrass);
  addPart(frameT, faceH + 0.04, frameD, faceW * 0.5 + frameT * 0.5, mapY, -0.11, mats.agedBrass);

  // Corner Art Deco brass bosses
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      addPart(0.24, 0.24, 0.26, sx * (faceW * 0.5 + frameT * 0.5), mapY + sy * (faceH * 0.5 + frameT * 0.5), -0.13, mats.agedBrass);
    }
  }

  // 3. Illuminated Metropolis Transit Wall Map Face (facing North -Z into Grand Gallery, zero coplanarity!)
  const mapMat = createMetropolisTransitMapMaterial(ctx);
  const mapPlane = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(faceW, faceH)), mapMat);
  mapPlane.position.set(0, mapY, -0.165);
  mapPlane.rotation.y = Math.PI; // Faces -Z (North into Union Station Gallery)
  mapGroup.add(mapPlane);

  // 4. Stepped Art Deco Crown Pediment & Header Plaque above frame
  const crownY = mapY + faceH * 0.5 + frameT + 0.26;
  addPart(3.30, 0.44, 0.18, 0, crownY, -0.10, mats.agedBrass);
  addPart(2.20, 0.14, 0.20, 0, crownY + 0.28, -0.11, mats.agedBrass);
  const headerSignMat = mats.createUnionSignMaterial('TRANSIT SYSTEM MAP', 'SUBWAY · MONORAIL · RAIL');
  const headerSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(3.10, 0.36)), headerSignMat);
  headerSign.position.set(0, crownY, -0.205);
  headerSign.rotation.y = Math.PI;
  mapGroup.add(headerSign);

  // 5. Three Brass Gallery Picture-Light Sconces overhanging the top cornice
  for (const lx of [-1.40, 0, 1.40]) {
    const lampY = mapY + faceH * 0.5 + 0.12;
    addPart(0.08, 0.08, 0.42, lx, lampY, -0.26, mats.agedBrass); // Swan-neck bracket arm
    addPart(0.56, 0.11, 0.16, lx, lampY - 0.04, -0.46, mats.agedBrass); // Brass reflector hood
    const bulb = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.46, 0.045, 0.06)), mats.windowWarmLit);
    bulb.position.set(lx, lampY - 0.10, -0.46);
    mapGroup.add(bulb);
  }

  // 6. Low Mahogany & Brass Viewing Credenza Ledge beneath the map
  const ledgeH = 0.80;
  addPart(faceW + 0.44, ledgeH, 0.44, 0, galleryY + ledgeH * 0.5, -0.22, mats.mahoganyWood);
  addPart(faceW + 0.52, 0.08, 0.50, 0, galleryY + ledgeH + 0.04, -0.24, mats.romanTravertine);
  addPart(faceW + 0.56, 0.05, 0.08, 0, galleryY + ledgeH + 0.06, -0.49, mats.agedBrass);

  // Collider & static shadow volume for the map cabinet and credenza
  colliders.push(
    localBoxToWorldAABB(cx, cz, 0, mapX, wallZ - 0.26, (faceW + 0.56) * 0.5, 0.30, crownY + 0.35, -0.5)
  );
  pushStaticBoxCaster(
    interiorCasters,
    cx,
    cz,
    0,
    mapX,
    galleryY + ledgeH * 0.5,
    wallZ - 0.22,
    faceW + 0.44,
    ledgeH,
    0.44
  );

  // Soft warm gallery accent light illuminating the map & viewing floor
  pushLightAnchor(
    lightAnchors,
    cx,
    cz,
    0,
    mapX,
    mapY + 1.45,
    wallZ - 0.95,
    0xffdca2,
    6.5,
    12,
    1.5,
    0.4,
    false,
    key
  );
}
