import * as THREE from 'three';
import { CityBlockRecord } from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  WEST_RAIL_CROSSING_DECK_Y,
  WEST_RAIL_CROSSING_RAMP_W,
  WEST_RAIL_GAUGE,
  WEST_RAIL_HEAD_Y,
  WEST_RAIL_PLATFORM_Y,
  WEST_RAIL_SIDING_FLAT_HALF,
  WEST_RAIL_SIDING_HALF_SEP,
  WEST_RAIL_SIDING_INTERVAL_BLOCKS,
  WEST_RAIL_TERMINAL_BUMPER_Z,
  WEST_RAIL_TRACK2_MERGE_Q,
  WEST_RAIL_TRACK2_X,
  WEST_RAIL_TUNNEL_BORE_LEN,
  WEST_RAIL_TUNNEL_BZ,
  WEST_RAIL_TUNNEL_PORTAL_Z,
  WEST_RAIL_X,
  evalWestRailTrackX,
  getWestRailGradeCrossingGeom,
  isWestRailCorridorBlock,
  isWestRailSidingBz,
  isWestRailSidingTrackBz,
  isWestRailViaductAtBz,
} from './westRailNetwork';

/**
 * Creates a wide shallow segmental stone arch spandrel for the Roman Garden West Rail viaduct.
 * Lies in the YZ plane (span along Z, height along Y, extruded along X).
 * Springing height stays strictly above E-W subway clearance (BRIDGE_SOFFIT_Y = -2.27).
 */
function createViaductArchWallGeo(
  spanZ: number,
  wallTopY: number,
  crownY: number,
  springY: number,
  thicknessX: number
): THREE.ExtrudeGeometry {
  const hz = spanZ * 0.5;
  const rise = Math.max(0.08, crownY - springY);
  const archR = (hz * hz + rise * rise) / (2 * rise);
  const centerY = crownY - archR;
  const aStart = Math.atan2(springY - centerY, -hz);
  const aEnd = Math.atan2(springY - centerY, hz);

  const shape = new THREE.Shape();
  shape.moveTo(-hz, wallTopY);
  shape.lineTo(-hz, springY);
  shape.absarc(0, centerY, archR, aStart, aEnd, true);
  shape.lineTo(hz, wallTopY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessX,
    bevelEnabled: false,
    curveSegments: 20,
  });
  geo.translate(0, 0, -thicknessX * 0.5);
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Creates a solid arched tunnel portal headwall in the XY plane (width along X, height along Y,
 * extruded along Z from 0 to -thicknessZ) with a semicircular vaulted railway opening.
 */
function createTunnelPortalHeadwallGeo(
  totalHalfW: number,
  topY: number,
  openHalfW: number,
  springY: number,
  thicknessZ: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-totalHalfW, -0.6);
  shape.lineTo(-openHalfW, -0.6);
  shape.lineTo(-openHalfW, springY);
  shape.absarc(0, springY, openHalfW, Math.PI, 0, true);
  shape.lineTo(openHalfW, -0.6);
  shape.lineTo(totalHalfW, -0.6);
  shape.lineTo(totalHalfW, topY);
  shape.lineTo(-totalHalfW, topY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessZ,
    bevelEnabled: false,
    curveSegments: 22,
  });
  // Orient extrusion into -Z so front face lies cleanly at local z = 0
  geo.translate(0, 0, -thicknessZ);
  return geo;
}

/**
 * Attaches West Rail tracks, sleepers, buffer stops, wayside signals,
 * true-arch Roman Garden stone viaducts, flush timber/concrete level grade crossings
 * (no bridges or underpasses!), 20-block passing siding stations sized for the
 * +33% enlarged Silver Zephyr streamliner, and the Northern Range Mountain Tunnel Portal.
 */
export function createWestRailTrackGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
) {
  const { seed, mats, isSoftwareGl, pushStaticBoxCaster, finalizeBlockShadowMesh } = ctx;
  void streetProps;

  const railSteelMat = mats.streetcarRailSteel;
  const ballastMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x45423d, roughness: 0.94, metalness: 0.04 })
  );
  const sleeperMat = mats.weatheredWood;
  const crossingPlankMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x5c5348, roughness: 0.90, metalness: 0.05 })
  );
  const crossingApronMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x6f6e6a, roughness: 0.88, metalness: 0.04 })
  );
  const viaductStoneMat = mats.romanTravertine;
  const tunnelGraniteMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0x535a63,
      roughness: 0.88,
      metalness: 0.06,
      bumpMap: mats.limestone.bumpMap,
      bumpScale: 0.05,
    })
  );
  const tunnelTrimStoneMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6c737d,
      roughness: 0.82,
      metalness: 0.08,
      bumpMap: mats.limestone.bumpMap,
      bumpScale: 0.04,
    })
  );
  const alpineRockDarkMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4452,
      roughness: 0.94,
      metalness: 0.04,
      bumpMap: mats.limestone.bumpMap,
      bumpScale: 0.09,
    })
  );
  const alpineRockSlateMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4f5a69,
      roughness: 0.92,
      metalness: 0.05,
      bumpMap: mats.limestone.bumpMap,
      bumpScale: 0.08,
    })
  );
  const tunnelDarkLiningMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x0b0d11, roughness: 0.97, metalness: 0.02 })
  );
  const tunnelVoidMat = ctx.regMat(new THREE.MeshBasicMaterial({ color: 0x020305 }));
  const parapetSteelMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.45, metalness: 0.72 })
  );
  const safetyStripMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0xd9a834, roughness: 0.65, metalness: 0.05 })
  );
  const signalGreenMat = ctx.regMat(new THREE.MeshBasicMaterial({ color: 0x3bd176 }));
  const signalAmberMat = ctx.regMat(new THREE.MeshBasicMaterial({ color: 0xffb84d }));
  const signalRedMat = ctx.regMat(new THREE.MeshBasicMaterial({ color: 0xff3b3b }));

  const createNoSecretRadarSignMat = (): THREE.MeshStandardMaterial => {
    const w = 1024;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d')!;

    // Weathered cream enamel notice plate with bold hazard border stripes
    c.fillStyle = '#e8e0ca';
    c.fillRect(0, 0, w, h);

    // Top & bottom crimson/charcoal border bands
    c.fillStyle = '#9a2c22';
    c.fillRect(0, 0, w, 20);
    c.fillRect(0, h - 20, w, 20);
    c.fillStyle = '#1f211e';
    for (let x = -28; x < w + 28; x += 48) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x + 20, 0);
      c.lineTo(x + 6, 20);
      c.lineTo(x - 14, 20);
      c.closePath();
      c.fill();

      c.beginPath();
      c.moveTo(x, h - 20);
      c.lineTo(x + 20, h - 20);
      c.lineTo(x + 6, h);
      c.lineTo(x - 14, h);
      c.closePath();
      c.fill();
    }

    c.strokeStyle = '#252722';
    c.lineWidth = 4;
    c.strokeRect(16, 28, w - 32, h - 56);

    const maxTextW = w - 84;
    c.textAlign = 'center';
    c.textBaseline = 'middle';

    // Main deadpan notice headline (auto-fitted cleanly within frame)
    const headline = 'NO SECRET RADAR BASE HERE';
    let titleSize = 62;
    c.font = `bold ${titleSize}px "Courier New", monospace`;
    const measuredTitle = c.measureText(headline).width;
    if (measuredTitle > maxTextW) {
      titleSize = Math.max(28, Math.floor((titleSize * maxTextW) / measuredTitle));
      c.font = `bold ${titleSize}px "Courier New", monospace`;
    }
    c.fillStyle = '#1b1c19';
    c.fillText(headline, w * 0.5, 112, maxTextW);

    const subtitle = 'OFFICIAL METROPOLIS TRANSIT NOTICE · SECTOR 60';
    let subSize = 26;
    c.font = `bold ${subSize}px "Courier New", monospace`;
    const measuredSub = c.measureText(subtitle).width;
    if (measuredSub > maxTextW) {
      subSize = Math.max(16, Math.floor((subSize * maxTextW) / measuredSub));
      c.font = `bold ${subSize}px "Courier New", monospace`;
    }
    c.fillStyle = '#7e241b';
    c.fillText(subtitle, w * 0.5, 182, maxTextW);

    // Subtle weathering patina flecks
    for (let i = 0; i < 42; i++) {
      const fx = ((i * 197 + 43) % (w - 40)) + 20;
      const fy = ((i * 89 + 29) % (h - 56)) + 28;
      c.fillStyle = i % 2 === 0 ? 'rgba(92, 64, 34, 0.14)' : 'rgba(28, 28, 24, 0.10)';
      c.fillRect(fx, fy, 10 + (i % 18), 3 + (i % 7));
    }

    const tex = ctx.regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;

    return ctx.regMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.72,
        metalness: 0.12,
      })
    );
  };
  let noSecretRadarSignMat: THREE.MeshStandardMaterial | null = null;

  function attachWestRailInfrastructure(rec: CityBlockRecord) {
    const { bx, bz } = rec;
    if (!isWestRailCorridorBlock(bx, bz)) return;

    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;
    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const casters: StaticShadowCaster[] = [];
    const anchors = rec.lightAnchors;

    const addWorldBox = (
      w: number,
      h: number,
      d: number,
      wx: number,
      wy: number,
      wz: number,
      mat: THREE.Material,
      uvScale = 8,
      castShadow = false,
      yaw = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(wx - cx, wy, wz - cz);
      if (yaw !== 0) m.rotation.y = yaw;
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (castShadow && yaw === 0) {
        pushStaticBoxCaster(casters, cx, cz, 0, wx - cx, wy, wz - cz, w, h, d);
      }
      return m;
    };

    // Grade crossing Z zones for this block's north street (sz = bz) and south street (sz = bz + 1)
    const northCrossing = getWestRailGradeCrossingGeom(seed, bz);
    const southCrossing = getWestRailGradeCrossingGeom(seed, bz + 1);
    const isInsideGradeCrossingZ = (wz: number): boolean => {
      if (northCrossing && Math.abs(wz - northCrossing.worldZ) <= 6.2) return true;
      if (southCrossing && Math.abs(wz - southCrossing.worldZ) <= 6.2) return true;
      return false;
    };

    const addTrackSpan = (
      zStart: number,
      zEnd: number,
      dir: 1 | -1,
      terminalTrack: 0 | 1,
      skipCenterIfSame: boolean
    ) => {
      const steps = Math.max(4, Math.ceil(Math.abs(zEnd - zStart) / 2.2));
      const dz = (zEnd - zStart) / steps;
      const halfGauge = WEST_RAIL_GAUGE * 0.5;
      for (let i = 0; i < steps; i++) {
        const za = zStart + i * dz;
        const zb = za + dz;
        const x0 = evalWestRailTrackX(-za, dir, terminalTrack).x;
        const x1 = evalWestRailTrackX(-zb, dir, terminalTrack).x;
        if (skipCenterIfSame && Math.abs(x0 - WEST_RAIL_X) < 0.04 && Math.abs(x1 - WEST_RAIL_X) < 0.04) {
          continue;
        }
        const dx = x1 - x0;
        const segLen = Math.hypot(dx, dz);
        const yaw = Math.atan2(dx, dz);
        const mx = (x0 + x1) * 0.5;
        const mz = (za + zb) * 0.5;
        const nx = dz / segLen;
        const nz = -dx / segLen;
        const inCrossing = isInsideGradeCrossingZ(mz);

        if (!inCrossing) {
          const isStraight = Math.abs(dx) < 1e-4;
          const ballastLen = isStraight ? segLen : segLen + 0.04;
          const baseBallastH = skipCenterIfSame ? 0.072 : 0.08;
          const ballastH = isStraight ? baseBallastH : baseBallastH - (i & 1) * 0.002;
          addWorldBox(3.15, ballastH, ballastLen, mx, ballastH * 0.5, mz, ballastMat, 6, false, yaw);
        }
        // Keep steel rails 100% continuous & vertically level at WEST_RAIL_HEAD_Y through crossings!
        const railTopY = WEST_RAIL_HEAD_Y;
        const railH = 0.16;
        const railLen = Math.abs(dx) < 1e-4 ? segLen : segLen + 0.05;
        addWorldBox(0.11, railH, railLen, mx + nx * halfGauge, railTopY - railH * 0.5, mz + nz * halfGauge, railSteelMat, 4, false, yaw);
        addWorldBox(0.11, railH, railLen, mx - nx * halfGauge, railTopY - railH * 0.5, mz - nz * halfGauge, railSteelMat, 4, false, yaw);

        if (!inCrossing) {
          const sleeperH = skipCenterIfSame ? 0.094 : 0.10;
          const sleeperY = skipCenterIfSame ? 0.114 : 0.12;
          for (const t of [0.25, 0.75]) {
            addWorldBox(
              2.65,
              sleeperH,
              0.26,
              THREE.MathUtils.lerp(x0, x1, t),
              sleeperY,
              THREE.MathUtils.lerp(za, zb, t),
              sleeperMat,
              4,
              false,
              yaw
            );
          }
        }
      }
    };

    const isSiding = isWestRailSidingBz(bz);
    const isViaduct = isWestRailViaductAtBz(seed, bz);

    // Helper: build a raised timber & concrete level grade-crossing deck flush with WEST_RAIL_HEAD_Y
    // flanked by gentle sloped approach ramps (0.00 -> 0.296m) on both sides!
    const buildLevelGradeCrossingDeck = (sz: number) => {
      const geom = getWestRailGradeCrossingGeom(seed, sz);
      if (!geom) return;
      const szZ = geom.worldZ;
      const deckW = geom.deckMaxX - geom.deckMinX;
      const deckMidX = (geom.deckMinX + geom.deckMaxX) * 0.5;
      const deckY = WEST_RAIL_CROSSING_DECK_Y; // 0.296m (flush under 0.310m planks & 0.320m railheads)
      const rampW = WEST_RAIL_CROSSING_RAMP_W; // 2.40m

      // Raised concrete crossing deck spanning road width (±5.8m) up to deckY = 0.296m
      addWorldBox(deckW, deckY, 11.6, deckMidX, deckY * 0.5, szZ, crossingApronMat, 8, false);

      // Gentle sloped concrete approach ramps on West & East sides (0.00m <-> 0.296m)
      const rampThick = 0.08;
      const rLen = Math.hypot(rampW, deckY);
      const rAng = Math.atan2(deckY, rampW);
      const rCenterY = deckY * 0.5 - rampThick * 0.5 * Math.cos(rAng);
      for (const sgn of [-1, 1] as const) {
        const rx = sgn === -1 ? geom.deckMinX - rampW * 0.5 : geom.deckMaxX + rampW * 0.5;
        const rGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(rLen, rampThick, 11.6), rLen, rampThick, 11.6, 8));
        const rMesh = new THREE.Mesh(rGeo, crossingApronMat);
        rMesh.position.set(rx - cx, rCenterY, szZ - cz);
        rMesh.rotation.z = -sgn * rAng;
        rMesh.receiveShadow = true;
        bakeGroup.add(rMesh);
      }

      // Heavy timber flangeway crossing planks flush with the 0.320m railheads (plank top = 0.310m)
      const plankH = 0.024;
      const plankTopY = WEST_RAIL_HEAD_Y - 0.010; // 0.310m (10mm below shiny steel railheads!)
      const plankCy = plankTopY - plankH * 0.5;
      const halfGauge = WEST_RAIL_GAUGE * 0.5;
      for (const tx of geom.trackXs) {
        // Center timber plank between rails
        addWorldBox(WEST_RAIL_GAUGE - 0.18, plankH, 11.8, tx, plankCy, szZ, crossingPlankMat, 6, false);
        // Outer timber planks flanking each rail
        for (const sgn of [-1, 1] as const) {
          addWorldBox(0.68, plankH, 11.8, tx + sgn * (halfGauge + 0.42), plankCy, szZ, crossingPlankMat, 6, false);
        }
      }

      // Crisp yellow/white painted stop bars on both approaches ahead of the crossing arms
      addWorldBox(0.45, 0.02, 5.2, geom.westGateX - 1.65, 0.015, szZ + 2.8, safetyStripMat, 4, false);
      addWorldBox(0.45, 0.02, 5.2, geom.eastGateX + 1.65, 0.015, szZ - 2.8, safetyStripMat, 4, false);
    };

    // Helper: build a 54m 20-block Victorian brick siding high-level platform cleanly inside |lz| <= 29.0
    // Widened to clear +33% enlarged Silver Zephyr (tracks at -108.15 / -101.85, halfWidth = 2.24m -> platform inner edge ±5.45m!)
    const buildSidingPlatform = (side: 'east' | 'west') => {
      const pX = side === 'east' ? -97.85 : -112.15; // inner edge -99.55 / -110.45 (clears ±5.39m train!)
      const pW = 3.4;
      const edgeX = side === 'east' ? pX - pW * 0.5 + 0.16 : pX + pW * 0.5 - 0.16;
      const pLen = 54.0;
      const topY = WEST_RAIL_PLATFORM_Y;
      addWorldBox(pW, topY - 0.16, pLen, pX, (topY - 0.16) * 0.5, cz, mats.darkBrick, 10, true);
      addWorldBox(pW + 0.04, 0.16, pLen, pX, topY - 0.08, cz, mats.limestone, 10, false);
      addWorldBox(0.22, 0.03, pLen - 0.6, edgeX, topY + 0.015, cz, safetyStripMat, 6, false);

      // Sloped end ramps down to y = 0.14 (z ∈ ±[27.0, 29.0])
      for (const sgn of [-1, 1] as const) {
        const rampSpan = 2.0;
        const rLen = Math.hypot(rampSpan, topY - 0.14);
        const rAng = Math.atan2(topY - 0.14, rampSpan);
        const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(pW, 0.18, rLen), pW, 0.18, rLen, 8));
        const m = new THREE.Mesh(geo, mats.limestone);
        m.position.set(pX - cx, (topY + 0.14) * 0.5 - 0.09, sgn * (pLen * 0.5 + rampSpan * 0.5));
        m.rotation.x = sgn * rAng;
        m.receiveShadow = true;
        bakeGroup.add(m);
      }

      if (rec.kind === 'garden') {
        for (const pzOff of [-23.5, 0, 23.5]) {
          addWorldBox(2.0, 6.4, 1.4, pX, -3.15, cz + pzOff, viaductStoneMat, 8, true);
          rec.colliders.push(localBoxToWorldAABB(cx, cz, 0, pX - cx, pzOff, 1.0, 0.7, 0.1, -6.4));
        }
      }

      // Tall Victorian canopy & columns (clears raised 5.72m Silver Zephyr roof cleanly!)
      const canopyH = 5.15; // topY (1.62) + 5.15 = 6.77m
      const colX = pX + (side === 'east' ? 0.96 : -0.96);
      addWorldBox(pW + 0.15, 0.22, 40.0, pX, topY + canopyH, cz, parapetSteelMat, 10, true);
      for (const lz of [-18, -6, 6, 18]) {
        addWorldBox(0.24, canopyH, 0.24, colX, topY + canopyH * 0.5, cz + lz, parapetSteelMat, 4, true);
        rec.colliders.push(
          localBoxToWorldAABB(cx, cz, 0, colX - cx, lz, 0.18, 0.18, topY + canopyH, topY)
        );
      }

      const sectorNum = Math.abs(bz);
      const signTitle =
        sectorNum === 80 ? 'SECTOR 80 · SALVAGE MARKET' : `SECTOR ${sectorNum} · SIDING`;
      const signMat = mats.createUnionSignMaterial(
        signTitle,
        side === 'east' ? 'NORTHBOUND · SILVER ZEPHYR' : 'SOUTHBOUND · UNION WEST'
      );
      const signPlane = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(4.2, 0.9)), signMat);
      signPlane.position.set(pX - cx + (side === 'east' ? -0.35 : 0.35), topY + 4.15, 0);
      signPlane.rotation.y = side === 'east' ? -Math.PI / 2 : Math.PI / 2;
      bakeGroup.add(signPlane);

      for (const lz of [-12, 0, 12]) {
        pushLightAnchor(anchors, cx, cz, 0, pX - cx, topY + canopyH - 0.35, lz, 0xffdba0, 12, 20, 1.2, 0, false);
      }
      // Set signal post cleanly back along the outer column line so the boarding edge stays obstacle-free
      addWorldBox(0.18, 3.2, 0.18, colX, topY + 1.6, cz + 25.5, parapetSteelMat, 4, false);
      const sigLamp = new THREE.Mesh(
        regTmp(new THREE.SphereGeometry(0.14, 8, 6)),
        side === 'east' ? signalGreenMat : signalAmberMat
      );
      sigLamp.position.set(colX - cx, topY + 3.3, 25.5);
      bakeGroup.add(sigLamp);

      // Sector 60 (Jeep stop): standing double-sided "NO SECRET RADAR BASE HERE" notice board on both platforms
      if (sectorNum === 60) {
        if (!noSecretRadarSignMat) noSecretRadarSignMat = createNoSecretRadarSignMat();
        const noticeLz = 21.6;
        const boardY = topY + 2.58;
        const frameThickX = 0.26;
        const faceOffsetX = 0.12; // 0.24m separation between opposite faces, recessed 1cm inside the hollow steel frame
        // Twin dark steel support posts cleanly terminating at the underside of the bottom frame bar (y = topY..topY+2.04)
        for (const postOff of [-1.42, 1.42]) {
          addWorldBox(0.12, 2.04, 0.12, colX, topY + 1.02, cz + noticeLz + postOff, parapetSteelMat, 4, true);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, colX - cx, noticeLz + postOff, 0.14, 0.14, topY + 3.15, topY)
          );
        }
        // Thick 0.26m hollow perimeter steel frame around the sign faces (no backing slab behind faces => zero coplanars!)
        addWorldBox(frameThickX, 0.08, 3.58, colX, boardY + 0.50, cz + noticeLz, parapetSteelMat, 4, false);
        addWorldBox(frameThickX, 0.08, 3.58, colX, boardY - 0.50, cz + noticeLz, parapetSteelMat, 4, false);
        addWorldBox(frameThickX, 0.92, 0.08, colX, boardY, cz + noticeLz - 1.75, parapetSteelMat, 4, false);
        addWorldBox(frameThickX, 0.92, 0.08, colX, boardY, cz + noticeLz + 1.75, parapetSteelMat, 4, false);
        // Single watertight shadow caster covering the full thickened 3D signboard housing
        pushStaticBoxCaster(casters, cx, cz, 0, colX - cx, boardY, noticeLz, frameThickX, 1.08, 3.58);
        // Double-sided high-contrast sign faces spaced 0.24m apart inside the frame (zero z-fighting at any distance)
        const noticeGeo = regTmp(new THREE.PlaneGeometry(3.42, 0.92));
        const faceWest = new THREE.Mesh(noticeGeo, noSecretRadarSignMat);
        faceWest.position.set(colX - cx - faceOffsetX, boardY, noticeLz);
        faceWest.rotation.y = -Math.PI * 0.5;
        faceWest.receiveShadow = true;
        bakeGroup.add(faceWest);
        const faceEast = new THREE.Mesh(noticeGeo, noSecretRadarSignMat);
        faceEast.position.set(colX - cx + faceOffsetX, boardY, noticeLz);
        faceEast.rotation.y = Math.PI * 0.5;
        faceEast.receiveShadow = true;
        bakeGroup.add(faceEast);
        // Warm notice lamp anchor illuminating the sign clearly at night
        pushLightAnchor(
          anchors,
          cx,
          cz,
          0,
          colX - cx + (side === 'east' ? -0.45 : 0.45),
          topY + 3.45,
          noticeLz,
          0xffdfa8,
          10,
          16,
          0.9,
          0,
          false
        );
      }
    };

    // -------------------------------------------------------------------------
    // Block (-1, bz) owns: tracks, viaducts, grade crossing decks, east siding platform
    // -------------------------------------------------------------------------
    if (bx === -1) {
      const zSouth = bz === 0 ? WEST_RAIL_TERMINAL_BUMPER_Z : cz + 35.0;
      const boreEndZ = WEST_RAIL_TUNNEL_PORTAL_Z - WEST_RAIL_TUNNEL_BORE_LEN + 4.0;
      const zNorth = Math.max(cz - 35.0, boreEndZ);

      if (zNorth < zSouth) {
        addTrackSpan(zSouth, zNorth, -1, 0, false);
      }
      if (bz <= 0 && bz >= -3) {
        const t2South = Math.min(zSouth, WEST_RAIL_TERMINAL_BUMPER_Z);
        const t2North = Math.max(zNorth, -WEST_RAIL_TRACK2_MERGE_Q);
        if (t2North < t2South) {
          addTrackSpan(t2South, t2North, 1, 1, bz !== 0);
        }
      }
      if (isWestRailSidingTrackBz(bz)) {
        if (zNorth < zSouth) {
          addTrackSpan(zSouth, zNorth, 1, 0, true);
        }
        if (isSiding) {
          addWorldBox(
            WEST_RAIL_SIDING_HALF_SEP * 2 + 3.2,
            0.09,
            56.0,
            WEST_RAIL_X,
            0.045,
            cz,
            ballastMat,
            10,
            false
          );
        } else if (isWestRailSidingBz(bz - 1)) {
          // Extended straight double-track ballast immediately south of siding block (between E-W streets)
          addWorldBox(
            WEST_RAIL_SIDING_HALF_SEP * 2 + 3.2,
            0.09,
            36.0,
            WEST_RAIL_X,
            0.045,
            cz - 10.0,
            ballastMat,
            10,
            false
          );
        } else if (isWestRailSidingBz(bz + 1)) {
          // Extended straight double-track ballast immediately north of siding block (between E-W streets)
          addWorldBox(
            WEST_RAIL_SIDING_HALF_SEP * 2 + 3.2,
            0.09,
            36.0,
            WEST_RAIL_X,
            0.045,
            cz + 10.0,
            ballastMat,
            10,
            false
          );
        }
      }

      // Union West Terminal buffer stops aligned with Track 1 (-105.0) & Track 2 (-97.0)
      if (bz === 0) {
        for (const bxW of [WEST_RAIL_X, WEST_RAIL_TRACK2_X]) {
          addWorldBox(2.6, 1.25, 0.76, bxW, 0.625, WEST_RAIL_TERMINAL_BUMPER_Z + 0.38, parapetSteelMat, 4, true);
          addWorldBox(2.75, 0.26, 0.26, bxW, 1.06, WEST_RAIL_TERMINAL_BUMPER_Z + 0.04, safetyStripMat, 4, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, bxW - cx, WEST_RAIL_TERMINAL_BUMPER_Z + 0.38, 1.35, 0.44, 1.5, 0.1)
          );
        }
      }

      // Mainline right-of-way limestone curbs (strictly between E-W roads, widened for +33% train!)
      if (!isViaduct && bz < 0 && bz > WEST_RAIL_TUNNEL_BZ && !isSiding) {
        const curbMinZ = cz - 28.5;
        const curbMaxZ = cz + 28.5;
        const curbLen = curbMaxZ - curbMinZ;
        // Skip curbs along the extended Track 2 turnout zone (bz = -1..-3) or extended siding turnouts so they never cross tracks!
        const nearTurnout = (bz >= -3 && bz <= -1) || isWestRailSidingTrackBz(bz);
        if (!nearTurnout) {
          addWorldBox(0.30, 0.18, curbLen, WEST_RAIL_X - 3.65, 0.09, cz, mats.limestone, 10, false);
          addWorldBox(0.30, 0.18, curbLen, WEST_RAIL_X + 3.65, 0.09, cz, mats.limestone, 10, false);
        }
      }

      if (bz < 0 && bz > WEST_RAIL_TUNNEL_BZ && !isSiding && Math.abs(bz) % 5 === 0) {
        const sigX = WEST_RAIL_X + 4.15;
        addWorldBox(0.18, 4.4, 0.18, sigX, 2.2, cz, parapetSteelMat, 4, true);
        addWorldBox(0.48, 0.82, 0.38, sigX, 4.25, cz, parapetSteelMat, 4, false);
        const lamp = new THREE.Mesh(
          regTmp(new THREE.SphereGeometry(0.14, 8, 6)),
          Math.abs(bz) % 10 === 0 ? signalGreenMat : signalAmberMat
        );
        lamp.position.set(sigX - cx, 4.25, 0.22);
        bakeGroup.add(lamp);
      }

      // Roman Garden stone viaduct trimmed strictly to the sunken garden span (clear of E-W roads & sidewalks!),
      // supported only at block edges and one central pier (lz = 0) with wide high arches clear of E-W subway tracks!
      if (isViaduct) {
        const wideViaduct = isWestRailSidingTrackBz(bz);
        const deckW = wideViaduct ? 12.6 : 7.8;
        const mergeNorth = isWestRailViaductAtBz(seed, bz - 1);
        const mergeSouth = isWestRailViaductAtBz(seed, bz + 1);

        // Deck slab butts flush against the inner retaining wall face (±24.50) or spans ±35.0 on merged quads
        const deckMinZ = mergeNorth ? -35.0 : -24.5;
        const deckMaxZ = mergeSouth ? 35.0 : 24.5;
        const deckLen = deckMaxZ - deckMinZ;
        const deckMidZ = (deckMinZ + deckMaxZ) * 0.5;
        addWorldBox(deckW, 0.72, deckLen, WEST_RAIL_X, -0.36, cz + deckMidZ, viaductStoneMat, 12, true);

        // Parapet walls & brass rails terminate cleanly at the Roman Garden rim balustrade (±24.86), never entering the road!
        const wallMinZ = mergeNorth ? -35.0 : -24.86;
        const wallMaxZ = mergeSouth ? 35.0 : 24.86;
        const wallLen = wallMaxZ - wallMinZ;
        const wallMidZ = (wallMinZ + wallMaxZ) * 0.5;
        for (const sgn of [-1, 1] as const) {
          const px = WEST_RAIL_X + sgn * (deckW * 0.5 - 0.22);
          addWorldBox(0.38, 0.96, wallLen, px, 0.48, cz + wallMidZ, viaductStoneMat, 10, true);
          addWorldBox(0.14, 0.10, wallLen, px, 1.02, cz + wallMidZ, mats.agedBrass, 8, false);
          if (!mergeNorth) {
            addWorldBox(0.56, 1.12, 0.56, px, 0.56, cz - 24.77, viaductStoneMat, 8, true);
            addWorldBox(0.62, 0.08, 0.62, px, 1.16, cz - 24.77, mats.agedBrass, 6, false);
          }
          if (!mergeSouth) {
            addWorldBox(0.56, 1.12, 0.56, px, 0.56, cz + 24.77, viaductStoneMat, 8, true);
            addWorldBox(0.62, 0.08, 0.62, px, 1.16, cz + 24.77, mats.agedBrass, 6, false);
          }
        }

        // Pillars strictly limited to block edges and one central support (lz = 0), well clear of E-W subway [4.5..14.3]
        const pierW = deckW - 0.6;
        const pillars: Array<{ pz: number; d: number; trimOutDir: -1 | 0 | 1 }> = [];
        if (mergeNorth) {
          // Shared seam edge pier at lz = -35.0 (owned exclusively by the south block of the pair)
          pillars.push({ pz: -35.0, d: 2.6, trimOutDir: 0 });
        } else {
          // North abutment pier flush against north retaining wall (lz ∈ [-24.5, -22.5])
          pillars.push({ pz: -23.5, d: 2.0, trimOutDir: -1 });
        }
        // Single central support per block at lz = 0 (lz ∈ [-1.3, +1.3], 3.2m north of subway trench!)
        pillars.push({ pz: 0.0, d: 2.6, trimOutDir: 0 });
        if (!mergeSouth) {
          // South abutment pier flush against south retaining wall (lz ∈ [+22.5, +24.5], 8.2m south of subway!)
          pillars.push({ pz: 23.5, d: 2.0, trimOutDir: 1 });
        }

        for (const p of pillars) {
          addWorldBox(pierW, 5.58, p.d, WEST_RAIL_X, -3.51, cz + p.pz, viaductStoneMat, 10, true);
          // Molded plinth & capital collar (trimmed flush at ±24.5 on non-merged abutments to avoid retaining-wall overlap)
          const baseD = p.trimOutDir === 0 ? p.d + 0.6 : p.d + 0.35;
          const baseZ = p.pz - p.trimOutDir * 0.175;
          const capD = p.trimOutDir === 0 ? p.d + 0.7 : p.d + 0.4;
          const capZ = p.pz - p.trimOutDir * 0.2;
          addWorldBox(deckW - 0.1, 0.46, baseD, WEST_RAIL_X, -6.07, cz + baseZ, viaductStoneMat, 8, false);
          addWorldBox(deckW - 0.1, 0.42, capD, WEST_RAIL_X, -0.93, cz + capZ, viaductStoneMat, 8, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, WEST_RAIL_X - cx, p.pz, pierW * 0.5, p.d * 0.5 + 0.15, -0.6, -6.4)
          );
          pushLightAnchor(anchors, cx, cz, 0, WEST_RAIL_X - cx, 1.35, p.pz, 0xffdba0, 10, 16, 0.9, 0, false);
        }

        // Two wide shallow segmental arches spanning edge->center and center->edge (springY = -2.18 > -2.27 subway clearance!)
        const northSpanStart = mergeNorth ? -33.7 : -22.5;
        const southSpanEnd = mergeSouth ? 33.7 : 22.5;
        const archSpans: Array<[number, number]> = [
          [northSpanStart, -1.3],
          [1.3, southSpanEnd],
        ];
        for (const [z0, z1] of archSpans) {
          const spanLen = z1 - z0;
          if (spanLen <= 0.5) continue;
          const spanGeo = regTmp(
            createViaductArchWallGeo(spanLen, -0.72, -1.14, -2.18, pierW)
          );
          const archMesh = new THREE.Mesh(spanGeo, viaductStoneMat);
          archMesh.position.set(WEST_RAIL_X - cx, 0, (z0 + z1) * 0.5);
          archMesh.receiveShadow = true;
          bakeGroup.add(archMesh);
        }
      }

      // Level grade crossing deck on north street sz = bz
      buildLevelGradeCrossingDeck(bz);

      if (isSiding) {
        buildSidingPlatform('east');
      }

      // Northern Range Mountain Tunnel Portal, dark masonry bore & trackside ejection apron
      if (bz === WEST_RAIL_TUNNEL_BZ) {
        const portalZ = WEST_RAIL_TUNNEL_PORTAL_Z;
        const boreLen = WEST_RAIL_TUNNEL_BORE_LEN;
        const openHalfW = 3.6; // 7.2m wide clear opening for 4.48m Silver Zephyr
        const springY = 4.6; // Crown at 8.2m (clears 6.04m train top cleanly)
        const totalHalfW = 8.4; // 16.8m monumental granite headwall
        const headTopY = 12.2;
        const headDepth = 5.4; // Deeply embedded into cliff so mountain crest ring (z ≈ -7133.4) sits well inside

        // Main arched stone portal headwall (front face at portalZ, extruded into -Z)
        const headGeo = regTmp(
          createTunnelPortalHeadwallGeo(totalHalfW, headTopY, openHalfW, springY, headDepth)
        );
        const headMesh = new THREE.Mesh(headGeo, tunnelGraniteMat);
        headMesh.position.set(WEST_RAIL_X - cx, 0, portalZ - cz);
        headMesh.receiveShadow = true;
        bakeGroup.add(headMesh);

        // Stepped Art Deco granite cornice & crowning parapet cap
        addWorldBox(
          totalHalfW * 2 + 1.0,
          0.85,
          headDepth + 0.8,
          WEST_RAIL_X,
          headTopY + 0.425,
          portalZ - headDepth * 0.5,
          tunnelTrimStoneMat,
          10,
          true
        );
        addWorldBox(
          totalHalfW * 2 - 2.6,
          0.75,
          headDepth + 0.2,
          WEST_RAIL_X,
          headTopY + 1.225,
          portalZ - headDepth * 0.5,
          tunnelGraniteMat,
          10,
          true
        );

        // Projecting Art Deco flank pilasters & stone arch keystone
        for (const sgn of [-1, 1] as const) {
          const pilX = WEST_RAIL_X + sgn * 5.35;
          addWorldBox(1.85, headTopY + 0.3, 1.15, pilX, (headTopY - 0.3) * 0.5, portalZ + 0.45, tunnelTrimStoneMat, 8, true);
          addWorldBox(2.15, 0.72, 1.35, pilX, 0.36, portalZ + 0.48, tunnelGraniteMat, 8, false);
          // Portal warning signal housing & glowing red/amber tunnel beacons
          const sigX = WEST_RAIL_X + sgn * 4.35;
          addWorldBox(0.46, 0.96, 0.42, sigX, 5.45, portalZ + 0.62, parapetSteelMat, 4, false);
          const redLens = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.14, 8, 6)), signalRedMat);
          redLens.position.set(sigX - cx, 5.66, portalZ + 0.84 - cz);
          bakeGroup.add(redLens);
          const amberLens = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.14, 8, 6)), signalAmberMat);
          amberLens.position.set(sigX - cx, 5.24, portalZ + 0.84 - cz);
          bakeGroup.add(amberLens);
          pushLightAnchor(anchors, cx, cz, 0, sigX - cx, 5.45, portalZ + 1.1 - cz, 0xffaa55, 10, 18, 1.3, sgn > 0 ? 0 : 1.5, false);
        }
        // Keystone & proud bronze/stone tunnel title tablet (offset +0.08m proud of front face -> zero coplanar)
        addWorldBox(1.25, 1.55, 0.48, WEST_RAIL_X, springY + openHalfW + 0.65, portalZ + 0.22, tunnelTrimStoneMat, 6, true);
        const portalSignMat = mats.createUnionSignMaterial(
          'NORTHERN RANGE TUNNEL',
          'SILVER ZEPHYR · METROPOLIS'
        );
        const portalSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(7.2, 1.25)), portalSignMat);
        portalSign.position.set(WEST_RAIL_X - cx, 10.65, portalZ + 0.08 - cz);
        bakeGroup.add(portalSign);

        // Watertight static shadow casters for the portal piers & upper lintel (leaves arch opening clear for moonlight!)
        const pierW = totalHalfW - openHalfW; // 4.8m
        pushStaticBoxCaster(
          casters,
          cx,
          cz,
          0,
          WEST_RAIL_X - openHalfW - pierW * 0.5 - cx,
          headTopY * 0.5,
          portalZ - headDepth * 0.5 - cz,
          pierW,
          headTopY,
          headDepth
        );
        pushStaticBoxCaster(
          casters,
          cx,
          cz,
          0,
          WEST_RAIL_X + openHalfW + pierW * 0.5 - cx,
          headTopY * 0.5,
          portalZ - headDepth * 0.5 - cz,
          pierW,
          headTopY,
          headDepth
        );
        const lintelBot = springY + openHalfW - 0.5;
        const lintelH = headTopY - lintelBot;
        pushStaticBoxCaster(
          casters,
          cx,
          cz,
          0,
          WEST_RAIL_X - cx,
          lintelBot + lintelH * 0.5,
          portalZ - headDepth * 0.5 - cz,
          openHalfW * 2,
          lintelH,
          headDepth
        );

        // Helper: sculpted faceted alpine rock crag / boulder baked into the tunnel block (minimal draw calls)
        const addAlpineCrag = (
          wx: number,
          wy: number,
          wz: number,
          rx: number,
          ry: number,
          rz: number,
          rotY: number,
          tiltX: number,
          tiltZ: number,
          useSlate: boolean,
          withShadow = true,
          withCollider = false
        ) => {
          const geo = regTmp(new THREE.DodecahedronGeometry(1.0, 1));
          const pos = geo.attributes.position as THREE.BufferAttribute;
          for (let i = 0; i < pos.count; i++) {
            const vx = pos.getX(i);
            const vy = pos.getY(i);
            const vz = pos.getZ(i);
            const n =
              1.0 +
              0.15 * Math.sin(vx * 3.1 + vy * 2.4 + wx * 0.17) +
              0.11 * Math.cos(vz * 2.9 - vx * 2.1 + wz * 0.13);
            pos.setXYZ(i, vx * rx * n, vy * ry * n, vz * rz * n);
          }
          geo.computeVertexNormals();
          const mesh = new THREE.Mesh(geo, useSlate ? alpineRockSlateMat : alpineRockDarkMat);
          mesh.position.set(wx - cx, wy, wz - cz);
          mesh.rotation.set(tiltX, rotY, tiltZ);
          mesh.receiveShadow = true;
          bakeGroup.add(mesh);

          if (withShadow) {
            pushStaticBoxCaster(
              casters,
              cx,
              cz,
              0,
              wx - cx,
              wy,
              wz - cz,
              rx * 1.48,
              ry * 1.42,
              rz * 1.48
            );
          }
          if (withCollider) {
            rec.colliders.push(
              localBoxToWorldAABB(
                cx,
                cz,
                0,
                wx - cx,
                wz - cz,
                rx * 0.85,
                rz * 0.85,
                wy + ry * 0.9,
                Math.min(-0.5, wy - ry * 0.6)
              )
            );
          }
        };

        // Connected battered granite wing walls tying both headwall piers cleanly into the rising canyon flanks:
        // 1. West wing wall: anchored directly into the West headwall pier (-113.4, -7130) and flaring smoothly SSW
        //    into the rising West canyon cliff with stepped dressed-stone coping caps.
        const westWingBays: [number, number, number, number, number, number][] = [
          // [centerDxFromRail, zOffFromPortal, widthX, depthZ, heightY, yaw]
          [-10.2, -0.4, 4.4, 5.2, 10.6, 0.22],
          [-12.2, 4.4, 4.0, 5.4, 8.2, 0.28],
          [-14.2, 9.4, 3.8, 5.4, 5.6, 0.32],
          [-16.2, 14.4, 3.4, 5.2, 3.2, 0.34],
        ];
        for (const [dxW, dzW, wX, dZ, hY, yaw] of westWingBays) {
          const wx = WEST_RAIL_X + dxW;
          const wz = portalZ + dzW;
          addWorldBox(wX, hY + 0.8, dZ, wx, (hY - 0.8) * 0.5, wz, tunnelGraniteMat, 10, true, yaw);
          // Stepped dressed granite coping stone crowning each wing-wall bay
          addWorldBox(wX + 0.32, 0.36, dZ + 0.32, wx, hY + 0.18, wz, tunnelTrimStoneMat, 8, false, yaw);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, wx - cx, wz - cz, wX * 0.5 + 0.15, dZ * 0.5 + 0.15, hY + 0.4, -0.5)
          );
        }

        // 2. East return abutment + terraced retaining wing wall:
        //    - Return abutment seals cleanly from the East headwall pier (+8.4) out to +12.2 strictly NORTH of
        //      the ejection apron (apron starts at portalZ + 1.5), eliminating any walk-behind gap.
        //    - Retaining bays then step gracefully south along the east edge of the apron (inner face at +10.2,
        //      strictly clear of apronMaxX = +9.8 and lantern posts at +8.85) directly against the rising East cliff.
        addWorldBox(
          5.0,
          11.2,
          3.4,
          WEST_RAIL_X + 10.3,
          5.2,
          portalZ - 0.8,
          tunnelGraniteMat,
          10,
          true
        );
        addWorldBox(
          5.3,
          0.38,
          3.7,
          WEST_RAIL_X + 10.3,
          10.99,
          portalZ - 0.8,
          tunnelTrimStoneMat,
          8,
          false
        );
        rec.colliders.push(
          localBoxToWorldAABB(cx, cz, 0, WEST_RAIL_X + 10.3 - cx, portalZ - 0.8 - cz, 2.55, 1.75, 11.2, -0.5)
        );

        const eastWingBays: [number, number, number, number, number, number][] = [
          // Inner (west) face stays >= WEST_RAIL_X + 10.2 (0.4m clear east of apronMaxX = +9.8)
          [12.0, 2.8, 3.4, 5.4, 9.0, -0.06],
          [12.4, 8.0, 3.4, 5.6, 6.8, -0.08],
          [12.9, 13.4, 3.4, 5.6, 4.6, -0.10],
          [13.4, 18.8, 3.2, 5.4, 2.6, -0.12],
        ];
        for (const [dxE, dzE, wX, dZ, hY, yaw] of eastWingBays) {
          const wx = WEST_RAIL_X + dxE;
          const wz = portalZ + dzE;
          addWorldBox(wX, hY + 0.8, dZ, wx, (hY - 0.8) * 0.5, wz, tunnelGraniteMat, 10, true, yaw);
          addWorldBox(wX + 0.3, 0.36, dZ + 0.3, wx, hY + 0.18, wz, tunnelTrimStoneMat, 8, false, yaw);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, wx - cx, wz - cz, wX * 0.5 + 0.15, dZ * 0.5 + 0.15, hY + 0.4, -0.5)
          );
        }

        // 3. Sculpted Alpine Rock Collar & Brow Crags organically embedding the granite headwall into the cliff
        //    (All brow/shoulder crags stay strictly behind portalZ - 0.3 and outside the ±6.3m pilasters so front
        //    masonry, arch, signals & title sign stay 100% crisp and unobstructed)
        const browCrags: [number, number, number, number, number, number, number, boolean][] = [
          // [dxFromRail, y, dzFromPortal, rx, ry, rz, rotY, slate]
          // Upper mountain brow crowning the back half of the parapet
          [-4.8, 14.3, -4.6, 4.4, 2.3, 3.1, 0.4, false],
          [0.4, 14.6, -5.0, 4.8, 2.5, 3.2, -0.3, true],
          [5.2, 14.2, -4.5, 4.2, 2.2, 3.0, 0.8, false],
          // West shoulder cliff buttresses tying headwall & west wing wall into the mountainside
          [-11.8, 12.2, -4.6, 3.9, 3.4, 3.3, 0.6, true],
          [-14.6, 9.6, -2.4, 4.2, 4.2, 3.5, 1.2, false],
          [-16.2, 6.2, 2.4, 3.8, 3.8, 3.4, -0.5, true],
          [-18.2, 3.4, 7.8, 3.5, 3.0, 3.3, 0.9, false],
          // East shoulder cliff buttresses tying headwall & east retaining wall into the mountainside
          [12.0, 12.4, -4.6, 4.0, 3.6, 3.3, -0.7, false],
          [15.2, 9.8, -2.2, 4.2, 4.2, 3.5, 0.5, true],
          [16.0, 6.6, 3.2, 3.6, 3.8, 3.4, -1.1, false],
          [16.6, 4.2, 9.2, 3.6, 3.2, 3.4, 0.3, true],
          [17.2, 2.4, 15.2, 3.5, 2.4, 3.2, -0.4, false],
        ];
        for (const [dxC, cyC, dzC, rx, ry, rz, rotY, useSlate] of browCrags) {
          addAlpineCrag(
            WEST_RAIL_X + dxC,
            cyC,
            portalZ + dzC,
            rx,
            ry,
            rz,
            rotY,
            0.08 * Math.sin(dxC),
            0.08 * Math.cos(dzC),
            useSlate,
            true,
            false
          );
        }

        // 4. Portal-block flank talus boulders (within bz = -102, deeply rooted at the floor-to-cliff toe)
        const portalTalus: [number, number, number, number, number, number, boolean][] = [
          [-14.8, 19.8, 2.3, 1.4, 2.0, 0.5, true],
          [-13.6, 23.6, 1.7, 1.1, 1.6, 1.3, false],
          [14.8, 23.2, 2.2, 1.3, 1.9, -0.6, false],
        ];
        for (const [dxT, dzT, rx, ry, rz, rotY, useSlate] of portalTalus) {
          const wx = WEST_RAIL_X + dxT;
          const wz = portalZ + dzT;
          addAlpineCrag(
            wx,
            ry * 0.25,
            wz,
            rx,
            ry,
            rz,
            rotY,
            0.08 * Math.sin(dzT * 0.3),
            0.08 * Math.cos(dxT * 0.3),
            useSlate,
            true,
            true
          );
        }

        // Dark lined masonry tunnel bore extending 90m deep into the mountain + pitch-black light-trap end wall
        const boreStartZ = portalZ - headDepth + 0.3;
        const boreEndZ = portalZ - boreLen;
        const boreSpan = boreStartZ - boreEndZ;
        const boreMidZ = (boreStartZ + boreEndZ) * 0.5;
        for (const sgn of [-1, 1] as const) {
          addWorldBox(
            1.6,
            9.2,
            boreSpan,
            WEST_RAIL_X + sgn * (openHalfW + 0.8),
            4.3,
            boreMidZ,
            tunnelDarkLiningMat,
            12,
            false
          );
        }
        // Dark barrel roof & upper rock-seal slab over tunnel bore
        addWorldBox(openHalfW * 2 + 3.2, 1.8, boreSpan, WEST_RAIL_X, 9.1, boreMidZ, tunnelDarkLiningMat, 12, false);
        // Matte-black inner ceiling chamfer plates matching the arch haunches
        for (const sgn of [-1, 1] as const) {
          const haunchGeo = regTmp(new THREE.BoxGeometry(2.6, 0.7, boreSpan));
          const haunch = new THREE.Mesh(haunchGeo, tunnelDarkLiningMat);
          haunch.position.set(WEST_RAIL_X + sgn * (openHalfW - 0.55) - cx, 7.65, boreMidZ - cz);
          haunch.rotation.z = -sgn * 0.62;
          bakeGroup.add(haunch);
        }
        // Pitch-black light-trap end bulkhead inside the mountain
        addWorldBox(openHalfW * 2 + 2.4, 9.6, 1.5, WEST_RAIL_X, 4.5, boreEndZ - 0.5, tunnelVoidMat, 6, false);

        // Portal pier colliders + player-only dark tunnel barrier (blocks walking into dark void while trains pass through!)
        rec.colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            0,
            WEST_RAIL_X - openHalfW - pierW * 0.5 - cx,
            portalZ - headDepth * 0.5 - cz,
            pierW * 0.5 + 0.2,
            headDepth * 0.5 + 0.4,
            headTopY,
            -0.5
          ),
          localBoxToWorldAABB(
            cx,
            cz,
            0,
            WEST_RAIL_X + openHalfW + pierW * 0.5 - cx,
            portalZ - headDepth * 0.5 - cz,
            pierW * 0.5 + 0.2,
            headDepth * 0.5 + 0.4,
            headTopY,
            -0.5
          ),
          // Invisible tunnel-interior safety stop just behind the portal arch
          localBoxToWorldAABB(
            cx,
            cz,
            0,
            WEST_RAIL_X - cx,
            portalZ - 4.2 - cz,
            openHalfW + 0.6,
            2.2,
            8.5,
            -0.5
          )
        );

        // Lit East trackside gravel & limestone ejection terrace (safe landing apron south of portal)
        const apronMinX = WEST_RAIL_X + 3.4; // -101.6 (1.16m clear of 4.48m train)
        const apronMaxX = WEST_RAIL_X + 9.8; // -95.2 (clear of East wing wall)
        const apronMinZ = portalZ + 1.5; // -7128.5
        const apronMaxZ = portalZ + 24.5; // -7105.5
        const apronW = apronMaxX - apronMinX;
        const apronLen = apronMaxZ - apronMinZ;
        const apronMidX = (apronMinX + apronMaxX) * 0.5;
        const apronMidZ = (apronMinZ + apronMaxZ) * 0.5;
        addWorldBox(apronW, 0.14, apronLen, apronMidX, 0.07, apronMidZ, crossingApronMat, 10, false);
        addWorldBox(0.24, 0.025, apronLen - 0.8, apronMinX + 0.22, 0.152, apronMidZ, safetyStripMat, 6, false);

        // Two warm brass railway lantern posts illuminating the ejection apron (placed near east edge, clear of center landing spot)
        for (const lzOff of [6.5, 18.5]) {
          const postX = apronMaxX - 0.95;
          const postZ = portalZ + lzOff;
          addWorldBox(0.22, 3.8, 0.22, postX, 2.04, postZ, parapetSteelMat, 4, true);
          addWorldBox(0.46, 0.46, 0.46, postX, 4.05, postZ, mats.agedBrass, 4, false);
          const globe = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.20, 8, 6)), signalAmberMat);
          globe.position.set(postX - cx, 4.05, postZ - cz);
          bakeGroup.add(globe);
          pushLightAnchor(anchors, cx, cz, 0, postX - cx, 4.05, postZ - cz, 0xffd79a, 14, 24, 1.3, lzOff * 0.2, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, postX - cx, postZ - cz, 0.26, 0.26, 4.3, 0.1)
          );
        }

        // Expand block bounds to cover entire 90m tunnel bore & flared wing walls
        rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, WEST_RAIL_X - 24);
        rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, WEST_RAIL_X + 24);
        rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, boreEndZ - 4);
        rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, apronMaxZ + 4);
        rec.boundingBox.max.y = Math.max(rec.boundingBox.max.y, headTopY + 5);
      }

      // Canyon approach flank scree boulders on block bz = -101 (z in [-7105, -7035]),
      // deeply rooted along the flat gravel-to-cliff toe so zero boulders float on steep slopes
      if (bz === WEST_RAIL_TUNNEL_BZ + 1) {
        const approachTalus: [number, number, number, number, number, number, boolean][] = [
          // [dxFromRail, wz, rx, ry, rz, rotY, slate]
          [-14.2, -7099.0, 2.4, 1.4, 2.2, -0.8, false],
          [-15.0, -7089.5, 2.1, 1.2, 1.9, 0.9, true],
          [-16.4, -7078.0, 2.6, 1.5, 2.3, -0.4, false],
          [-17.8, -7065.0, 2.3, 1.3, 2.0, 1.1, true],
          [15.2, -7100.0, 2.4, 1.4, 2.2, 0.8, true],
          [15.8, -7091.0, 2.0, 1.2, 1.8, -1.2, false],
          [17.0, -7081.0, 2.5, 1.4, 2.2, 0.4, true],
          [18.2, -7070.0, 2.6, 1.5, 2.3, -0.9, false],
          [19.2, -7058.0, 2.2, 1.3, 2.0, 1.4, true],
        ];
        for (const [dxT, wz, rx, ry, rz, rotY, useSlate] of approachTalus) {
          const wx = WEST_RAIL_X + dxT;
          const geo = regTmp(new THREE.DodecahedronGeometry(1.0, 1));
          const pos = geo.attributes.position as THREE.BufferAttribute;
          for (let i = 0; i < pos.count; i++) {
            const vx = pos.getX(i);
            const vy = pos.getY(i);
            const vz = pos.getZ(i);
            const n =
              1.0 +
              0.15 * Math.sin(vx * 3.1 + vy * 2.4 + wx * 0.17) +
              0.11 * Math.cos(vz * 2.9 - vx * 2.1 + wz * 0.13);
            pos.setXYZ(i, vx * rx * n, vy * ry * n, vz * rz * n);
          }
          geo.computeVertexNormals();
          const mesh = new THREE.Mesh(geo, useSlate ? alpineRockSlateMat : alpineRockDarkMat);
          const wy = ry * 0.25;
          mesh.position.set(wx - cx, wy, wz - cz);
          mesh.rotation.set(0.08 * Math.sin(wz * 0.3), rotY, 0.08 * Math.cos(dxT * 0.3));
          mesh.receiveShadow = true;
          bakeGroup.add(mesh);
          pushStaticBoxCaster(
            casters,
            cx,
            cz,
            0,
            wx - cx,
            wy,
            wz - cz,
            rx * 1.45,
            ry * 1.38,
            rz * 1.45
          );
          rec.colliders.push(
            localBoxToWorldAABB(
              cx,
              cz,
              0,
              wx - cx,
              wz - cz,
              rx * 0.85,
              rz * 0.85,
              wy + ry * 0.9,
              Math.min(-0.5, wy - ry * 0.6)
            )
          );
        }
      }
    }

    // -------------------------------------------------------------------------
    // Block (-2, bz) owns: west 20-block siding platform
    // -------------------------------------------------------------------------
    if (bx === -2) {
      if (isSiding) {
        buildSidingPlatform('west');
      }
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const expandBox = new THREE.Box3();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      rec.surfaceGroup.add(mesh);
      if (!part.geo.boundingBox) part.geo.computeBoundingBox();
      if (part.geo.boundingBox) {
        expandBox.copy(part.geo.boundingBox).translate(new THREE.Vector3(cx, 0, cz));
        rec.boundingBox.union(expandBox);
      }
    }

    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 38);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 38);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 42);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 42);

    if (casters.length > 0) {
      const { mesh, bounds } = finalizeBlockShadowMesh(casters);
      rec.westRailShadowMesh = mesh;
      rec.westRailShadowBounds = bounds;
    }

    void WEST_RAIL_SIDING_INTERVAL_BLOCKS;
    void WEST_RAIL_SIDING_FLAT_HALF;
  }

  return { attachWestRailInfrastructure };
}
