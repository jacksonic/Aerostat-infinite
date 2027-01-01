import * as THREE from 'three';
import {
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
  StaticOccluderRecord,
  WaterShaderMode,
} from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildOccluderTemplate,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  buildStaticShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
  createExtrudedPolygonOccluderTemplate,
  createTriangularPrismOccluderTemplate,
} from '../shadowVolumes';
import { buildTitanicEngineRoom } from './titanicEngineRoom';
import { OCEAN_START_BZ, WATERFRONT_BZ, bakeGroupToParts } from './shared';

export { OCEAN_START_BZ, WATERFRONT_BZ };
export const SEAWALL_Z = 105.0; // South edge of bz = 1 street/quay band
export const WATER_LEVEL_Y = -2.2;

export const PIER_MIN_X = 4.0;
export const PIER_MAX_X = 22.0;
export const PIER_MIN_Z = SEAWALL_Z;
export const PIER_MAX_Z = 398.0;
export const PIER_DECK_Y = 0.25;

export const TITANIC_CENTER_X = -12.5;
export const TITANIC_CENTER_Z = 250.0;
export const TITANIC_HALF_LEN = 134.0; // 268m LOA
export const TITANIC_HALF_BEAM = 14.1; // 28.2m beam

// Ship Deck Elevations (Ship & World Y)
export const D_DECK_Y = 3.25;
export const MID_LANDING_Y = 5.25;
export const C_DECK_Y = 7.25;
export const B_DECK_Y = 11.45;
export const A_DECK_Y = 15.35;
export const BOAT_DECK_Y = 19.40;
export const BRIDGE_Y = 22.65;

const GANGWAY_ZS = [192, 232] as const; // s = -58 (Fore), s = -18 (Aft)

export const TITANIC_SHIP_BOARDING_POS = {
  x: 5.6,
  y: PIER_DECK_Y + 1.72,
  z: 171.5,
  yaw: Math.PI + 0.18,
} as const;

export const TITANIC_PIANO_POSITIONS: ReadonlyArray<{
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}> = [
  { id: 'd_deck_grand', x: TITANIC_CENTER_X, y: D_DECK_Y + 0.9, z: TITANIC_CENTER_Z - 18.8 },
  { id: 'a_deck_lounge', x: TITANIC_CENTER_X - 4.6, y: A_DECK_Y + 0.82, z: TITANIC_CENTER_Z - 8.8 },
];

export interface TitanicHarborSystem {
  group: THREE.Group;
  shadowVolumeMesh: THREE.Mesh;
  interiorShadowVolumeMesh: THREE.Mesh;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  lightAnchors: LightAnchor[];
  surfaceOccluders: StaticOccluderRecord[];
  interiorOccluders: StaticOccluderRecord[];
  interiorLights: ConeLightData[];
  shoreLights: ConeLightData[];
  isNearHarbor: () => boolean;
  isInteriorVisible: () => boolean;
  getGroundHeightAt: (x: number, z: number, currentFootY?: number) => number | null;
  setWaterShaderMode: (mode: WaterShaderMode) => void;
  setSpecularEnabled: (enabled: boolean) => void;
  update: (
    playerPos: THREE.Vector3,
    shadowVolumesEnabled: boolean,
    elapsed?: number,
    flightMode?: boolean
  ) => void;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function makeColorTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

function makeBumpTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

function hullBeamFactor(s: number): number {
  if (s < -56) {
    const t = THREE.MathUtils.clamp((s + TITANIC_HALF_LEN) / 78, 0, 1);
    return Math.max(0.014, Math.pow(Math.sin(t * Math.PI * 0.5), 0.78));
  }
  if (s > 58) {
    const t = THREE.MathUtils.clamp((TITANIC_HALF_LEN - s) / 76, 0, 1);
    return Math.max(0.02, Math.pow(Math.sin(t * Math.PI * 0.5), 0.68));
  }
  return 1.0;
}

function hullDeckTopY(s: number): number {
  const norm = s / TITANIC_HALF_LEN;
  const sheer = 11.4 + (norm < 0 ? 2.75 * norm * norm : 1.75 * norm * norm);
  if (s > -93 && s < -67) {
    const blend = Math.sin(((s + 93) / 26) * Math.PI);
    return sheer - 1.15 * blend;
  }
  if (s > 81 && s < 106) {
    const blend = Math.sin(((s - 81) / 25) * Math.PI);
    return sheer - 1.05 * blend;
  }
  return sheer;
}

function hullHalfBeamAt(s: number, y: number): number {
  const baseHalf = TITANIC_HALF_BEAM * hullBeamFactor(s);
  const topY = hullDeckTopY(s);
  const vNorm = THREE.MathUtils.clamp((y + 5.6) / (topY + 5.6), 0, 1);

  let depthScale = 1.0;
  if (vNorm < 0.22) {
    depthScale = 0.28 + 0.72 * Math.sin((vNorm / 0.22) * Math.PI * 0.5);
  }
  if (s > 84) {
    const sternU = THREE.MathUtils.clamp((s - 84) / 50, 0, 1);
    const underCut = Math.max(0.18, 1.0 - sternU * Math.max(0, 1 - vNorm * 1.45) * 0.88);
    depthScale *= underCut;
  } else if (s < -72) {
    const bowU = THREE.MathUtils.clamp((-72 - s) / 62, 0, 1);
    depthScale *= 0.86 + 0.16 * vNorm + bowU * 0.08 * vNorm;
  }
  return Math.max(0.16, baseHalf * depthScale);
}

/**
 * Watertight lofted hull geometry with strictly OUTWARD CCW winding:
 * Ring k = 0..rows-1 walks Starboard (+X) bottom -> top (+Y),
 * Ring k = rows..2*rows-1 walks Port (-X) top -> bottom (-Y).
 * Advancing i -> i+1 goes Bow (-Z) -> Stern (+Z).
 * Therefore (i,k) -> (i,k+1) -> (i+1,k+1) has outward normal!
 */
function buildLoftedHullSection(
  sStations: number[],
  yLevelsFn: (s: number) => number[],
  skipCellFn?: (sMid: number, yMid: number, side: 1 | -1 | 0) => boolean
): THREE.BufferGeometry {
  const cols = sStations.length;
  const rows = yLevelsFn(0).length;
  const ringPts = rows * 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const s = sStations[i];
    const u = (s + TITANIC_HALF_LEN) / (TITANIC_HALF_LEN * 2);
    const ys = yLevelsFn(s);

    // Starboard (+X) bottom -> top
    for (let j = 0; j < rows; j++) {
      const y = ys[j];
      positions.push(hullHalfBeamAt(s, y), y, s);
      uvs.push(u * 14, (j / (rows - 1)) * 2);
    }
    // Port (-X) top -> bottom
    for (let j = rows - 1; j >= 0; j--) {
      const y = ys[j];
      positions.push(-hullHalfBeamAt(s, y), y, s);
      uvs.push(u * 14, (j / (rows - 1)) * 2);
    }
  }

  for (let i = 0; i < cols - 1; i++) {
    const baseA = i * ringPts;
    const baseB = (i + 1) * ringPts;
    const sMid = 0.5 * (sStations[i] + sStations[i + 1]);
    const ysMid = yLevelsFn(sMid);

    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      let side: 1 | -1 | 0 = 0;
      let yMid = 0;
      if (k < rows - 1) {
        side = 1;
        yMid = 0.5 * (ysMid[k] + ysMid[k + 1]);
      } else if (k === rows - 1) {
        side = 0; // Top closure strip
        yMid = ysMid[rows - 1];
      } else if (k < ringPts - 1) {
        side = -1;
        const portIdx = ringPts - 1 - k;
        yMid = 0.5 * (ysMid[portIdx] + ysMid[portIdx - 1]);
      } else {
        side = 0; // Keel closure strip
        yMid = ysMid[0];
      }

      if (skipCellFn && skipCellFn(sMid, yMid, side)) {
        continue;
      }

      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      // Outward CCW winding: a -> b -> c and a -> c -> d
      indices.push(a, b, c, a, c, d);
    }
  }

  // Stem cap (i = 0, facing -Z) & Stern cap (i = cols - 1, facing +Z)
  for (let j = 0; j < rows - 1; j++) {
    const sb0 = j;
    const sb1 = j + 1;
    const pt1 = ringPts - 1 - (j + 1);
    const pt0 = ringPts - 1 - j;
    indices.push(sb0, pt0, pt1, sb0, pt1, sb1);
  }
  const endBase = (cols - 1) * ringPts;
  for (let j = 0; j < rows - 1; j++) {
    const sb0 = endBase + j;
    const sb1 = endBase + j + 1;
    const pt1 = endBase + ringPts - 1 - (j + 1);
    const pt0 = endBase + ringPts - 1 - j;
    indices.push(sb0, sb1, pt1, sb0, pt1, pt0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Watertight lofted hull slice OccluderTemplate (strictly paired half-edges & outward CCW)
 * sampling Titanic's real flared bow, parallel midbody & tapered stern.
 */
function createHullSliceOccluder(sMin: number, sMax: number, segs = 1): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  const ringVerts = 6; // +X bilge, +X mid, +X top, -X top, -X mid, -X bilge

  const addRingAt = (s: number) => {
    const yTop = hullDeckTopY(s);
    const yBot = -2.2;
    const yMid = (yBot + yTop) * 0.5;
    const xb = Math.max(0.2, hullHalfBeamAt(s, yBot) * 0.96);
    const xm = Math.max(0.22, hullHalfBeamAt(s, yMid));
    const xt = Math.max(0.22, hullHalfBeamAt(s, yTop));
    const coords: [number, number, number][] = [
      [xb, yBot, s],
      [xm, yMid, s],
      [xt, yTop, s],
      [-xt, yTop, s],
      [-xm, yMid, s],
      [-xb, yBot, s],
    ];
    for (let i = 0; i < coords.length; i++) {
      pos.push(coords[i][0], coords[i][1], coords[i][2]);
    }
  };

  for (let i = 0; i <= segs; i++) {
    addRingAt(THREE.MathUtils.lerp(sMin, sMax, i / segs));
  }

  // Center vertices for fore (-Z) & aft (+Z) end caps
  const foreCenterIdx = pos.length / 3;
  pos.push(0, (hullDeckTopY(sMin) - 2.2) * 0.5, sMin);
  const aftCenterIdx = pos.length / 3;
  pos.push(0, (hullDeckTopY(sMax) - 2.2) * 0.5, sMax);

  // Side quads across segments
  for (let r = 0; r < segs; r++) {
    const baseA = r * ringVerts;
    const baseB = (r + 1) * ringVerts;
    for (let k = 0; k < ringVerts; k++) {
      const kNext = (k + 1) % ringVerts;
      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      idx.push(a, b, c, a, c, d);
    }
  }

  // Fore (-Z) cap & Aft (+Z) cap
  const aftBase = segs * ringVerts;
  for (let k = 0; k < ringVerts; k++) {
    const kNext = (k + 1) % ringVerts;
    idx.push(foreCenterIdx, kNext, k);
    idx.push(aftCenterIdx, aftBase + k, aftBase + kNext);
  }

  return buildOccluderTemplate(pos, idx);
}

/**
 * Builds a cambered/sheer-conforming solid teak weather deck slab that follows
 * Titanic's actual curved hull sheer & beam without poking out past curved steel plating.
 */
function buildConformingDeckGeo(
  sMin: number,
  sMax: number,
  steps: number,
  widthInset: number,
  yOffset: number,
  thickness: number
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const s = THREE.MathUtils.lerp(sMin, sMax, t);
    const yTop = hullDeckTopY(s) + yOffset;
    const yBot = yTop - thickness;
    const hw = Math.max(0.4, hullHalfBeamAt(s, yTop) - widthInset);
    // 4 verts per ring: +X bot, +X top, -X top, -X bot
    pos.push(hw, yBot, s, hw, yTop, s, -hw, yTop, s, -hw, yBot, s);
    uvs.push(1, t * 4, 1, t * 4, 0, t * 4, 0, t * 4);
  }

  for (let i = 0; i < steps; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    for (let k = 0; k < 4; k++) {
      const kNext = (k + 1) % 4;
      idx.push(a + k, a + kNext, b + kNext, a + k, b + kNext, b + k);
    }
  }
  idx.push(0, 3, 2, 0, 2, 1);
  const e = steps * 4;
  idx.push(e, e + 1, e + 2, e, e + 2, e + 3);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createClosedCurveTubeOccluderTemplate(
  curve: THREE.Curve<THREE.Vector3>,
  tubularSegments: number,
  radius: number,
  radialSegments: number
): OccluderTemplate {
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const pos: number[] = [];
  const idx: number[] = [];

  const p0 = curve.getPointAt(0);
  pos.push(p0.x, p0.y, p0.z);

  const flipSign = new THREE.Vector3().crossVectors(frames.normals[0], frames.binormals[0]).dot(frames.tangents[0]) < 0 ? -1 : 1;

  for (let i = 0; i <= tubularSegments; i++) {
    const pt = curve.getPointAt(i / tubularSegments);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    for (let k = 0; k < radialSegments; k++) {
      const theta = (k / radialSegments) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta) * flipSign;
      pos.push(
        pt.x + (N.x * cosT + B.x * sinT) * radius,
        pt.y + (N.y * cosT + B.y * sinT) * radius,
        pt.z + (N.z * cosT + B.z * sinT) * radius
      );
    }
  }

  const pEnd = curve.getPointAt(1);
  const endCenterIdx = 1 + (tubularSegments + 1) * radialSegments;
  pos.push(pEnd.x, pEnd.y, pEnd.z);

  for (let i = 0; i < tubularSegments; i++) {
    for (let k = 0; k < radialSegments; k++) {
      const kNext = (k + 1) % radialSegments;
      const a = 1 + i * radialSegments + k;
      const b = 1 + (i + 1) * radialSegments + k;
      const c = 1 + (i + 1) * radialSegments + kNext;
      const d = 1 + i * radialSegments + kNext;
      idx.push(a, d, c, a, c, b);
    }
  }

  for (let k = 0; k < radialSegments; k++) {
    const kNext = (k + 1) % radialSegments;
    const a0 = 1 + k;
    const d0 = 1 + kNext;
    idx.push(0, d0, a0);

    const bEnd = 1 + tubularSegments * radialSegments + k;
    const cEnd = 1 + tubularSegments * radialSegments + kNext;
    idx.push(endCenterIdx, bEnd, cEnd);
  }

  return buildOccluderTemplate(pos, idx);
}

function applyBoxWorldUVs(
  geo: THREE.BoxGeometry,
  w: number,
  h: number,
  d: number,
  tileW: number,
  tileH = tileW,
  cx = 0,
  cy = 0,
  cz = 0
): THREE.BoxGeometry {
  const uvAttr = geo.getAttribute('uv');
  if (!uvAttr) return geo;
  const faceDims: Array<[number, number, number, number]> = [
    [d, h, cz - d * 0.5, cy - h * 0.5], // +X
    [d, h, cz - d * 0.5, cy - h * 0.5], // -X
    [w, d, cx - w * 0.5, cz - d * 0.5], // +Y
    [w, d, cx - w * 0.5, cz - d * 0.5], // -Y
    [w, h, cx - w * 0.5, cy - h * 0.5], // +Z
    [w, h, cx - w * 0.5, cy - h * 0.5], // -Z
  ];
  for (let f = 0; f < 6; f++) {
    const [fw, fh, ox, oy] = faceDims[f];
    const base = f * 4;
    const uOff = ox / tileW;
    const vOff = oy / tileH;
    for (let i = 0; i < 4; i++) {
      const idx = base + i;
      const u = uvAttr.getX(idx);
      const v = uvAttr.getY(idx);
      uvAttr.setXY(idx, (u * fw) / tileW + uOff, (v * fh) / tileH + vOff);
    }
  }
  uvAttr.needsUpdate = true;
  return geo;
}

function hash2D(ix: number, iy: number, seed = 1): number {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function buildHullPlateTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(256, 256);
  const [b, bCtx] = makeCanvas(256, 256);
  ctx.fillStyle = '#14171d';
  ctx.fillRect(0, 0, 256, 256);
  bCtx.fillStyle = '#787878';
  bCtx.fillRect(0, 0, 256, 256);

  for (let row = 0; row < 8; row++) {
    const y = row * 32;
    const shade = 18 + ((row * 7) % 9);
    ctx.fillStyle = `rgb(${shade}, ${shade + 3}, ${shade + 7})`;
    ctx.fillRect(0, y + 1, 256, 30);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, y, 256, 2);
    bCtx.fillStyle = '#505050';
    bCtx.fillRect(0, y, 256, 2);

    const offset = (row % 2) * 32;
    for (let x = offset; x < 256; x += 64) {
      ctx.fillRect(x, y, 2, 32);
      bCtx.fillRect(x, y, 2, 32);
      bCtx.fillStyle = '#b4b4b4';
      for (let rx = x + 6; rx < x + 60; rx += 10) {
        bCtx.fillRect(rx, y + 4, 2, 2);
        bCtx.fillRect(rx, y + 26, 2, 2);
      }
      bCtx.fillStyle = '#505050';
    }
  }
  return {
    map: makeColorTex(c, 1, 1),
    bumpMap: makeBumpTex(b, 1, 1),
  };
}

function buildWhiteSteelPlateTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);
  const [b, bCtx] = makeCanvas(size, size);
  const [r, rCtx] = makeCanvas(size, size);

  ctx.fillStyle = '#ded9ce';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#7c7c7c';
  rCtx.fillRect(0, 0, size, size);

  const rows = 4;
  const rowH = size / rows;
  const plateW = size / 2;

  for (let row = 0; row < rows; row++) {
    const y = row * rowH;
    const offset = (row % 2) * (plateW * 0.5);

    for (let p = -1; p < 3; p++) {
      const px = p * plateW + offset;
      const tone = (hash2D(p + 10, row, 17) - 0.5) * 14;
      const baseR = Math.round(224 + tone);
      const baseG = Math.round(220 + tone);
      const baseB = Math.round(210 + tone * 0.9);
      ctx.fillStyle = `rgb(${baseR}, ${baseG}, ${baseB})`;
      ctx.fillRect(px, y, plateW, rowH);

      const roughTone = Math.round(118 + (hash2D(p + 20, row, 31) - 0.5) * 26);
      rCtx.fillStyle = `rgb(${roughTone}, ${roughTone}, ${roughTone})`;
      rCtx.fillRect(px, y, plateW, rowH);

      const bumpBase = Math.round(128 + (hash2D(p + 30, row, 43) - 0.5) * 10);
      bCtx.fillStyle = `rgb(${bumpBase}, ${bumpBase}, ${bumpBase})`;
      bCtx.fillRect(px, y, plateW, rowH);
    }

    // Rolled horizontal steel brush grain & subtle weathered streaks
    for (let sy = 4; sy < rowH - 4; sy += 2) {
      const hVal = hash2D(row, sy, 91);
      const alpha = 0.025 + hVal * 0.045;
      ctx.fillStyle = hVal > 0.5 ? `rgba(255,255,252,${alpha})` : `rgba(110,116,126,${alpha * 0.9})`;
      ctx.fillRect(0, y + sy, size, 1);

      const bVal = hVal > 0.5 ? 136 : 120;
      bCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
      bCtx.fillRect(0, y + sy, size, 1);

      const rVal = hVal > 0.5 ? 98 : 138;
      rCtx.fillStyle = `rgba(${rVal}, ${rVal}, ${rVal}, 0.35)`;
      rCtx.fillRect(0, y + sy, size, 1);
    }

    // Horizontal plate lap seam + highlight lip + subtle soot/salt drip beneath
    const dripGrad = ctx.createLinearGradient(0, y + 2, 0, y + 22);
    dripGrad.addColorStop(0, 'rgba(65, 72, 82, 0.16)');
    dripGrad.addColorStop(1, 'rgba(65, 72, 82, 0)');
    ctx.fillStyle = dripGrad;
    ctx.fillRect(0, y + 2, size, 20);

    ctx.fillStyle = 'rgba(44, 52, 62, 0.42)';
    ctx.fillRect(0, y, size, 3);
    ctx.fillStyle = 'rgba(255, 255, 250, 0.58)';
    ctx.fillRect(0, y + 3, size, 2);

    bCtx.fillStyle = '#404040';
    bCtx.fillRect(0, y, size, 3);
    bCtx.fillStyle = '#a2a2a2';
    bCtx.fillRect(0, y + 3, size, 2);

    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, y, size, 4);

    // Vertical butt-straps & perimeter rivet rows
    for (let x = offset; x < size + plateW; x += plateW) {
      const vx = ((x % size) + size) % size;
      ctx.fillStyle = 'rgba(48, 56, 66, 0.36)';
      ctx.fillRect(vx, y, 3, rowH);
      ctx.fillStyle = 'rgba(255, 255, 250, 0.46)';
      ctx.fillRect(vx + 3, y, 2, rowH);

      bCtx.fillStyle = '#484848';
      bCtx.fillRect(vx, y, 3, rowH);
      bCtx.fillStyle = '#9c9c9c';
      bCtx.fillRect(vx + 3, y, 2, rowH);

      rCtx.fillStyle = '#c0c0c0';
      rCtx.fillRect(vx, y, 4, rowH);

      // Vertical rivet columns flanking butt joint
      for (let ry = y + 10; ry < y + rowH - 6; ry += 16) {
        for (const dx of [-8, 10]) {
          const rx = ((vx + dx) % size + size) % size;
          ctx.fillStyle = 'rgba(60, 68, 78, 0.38)';
          ctx.beginPath();
          ctx.arc(rx, ry + 1, 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(252, 250, 244, 0.85)';
          ctx.beginPath();
          ctx.arc(rx, ry, 2.1, 0, Math.PI * 2);
          ctx.fill();

          bCtx.fillStyle = '#dedede';
          bCtx.beginPath();
          bCtx.arc(rx, ry, 2.3, 0, Math.PI * 2);
          bCtx.fill();

          rCtx.fillStyle = '#626262';
          rCtx.beginPath();
          rCtx.arc(rx, ry, 2.2, 0, Math.PI * 2);
          rCtx.fill();
        }
      }
    }

    // Horizontal top & bottom plate rivets
    for (let rx = 12; rx < size; rx += 16) {
      for (const dy of [10, rowH - 9]) {
        const ry = y + dy;
        ctx.fillStyle = 'rgba(60, 68, 78, 0.35)';
        ctx.beginPath();
        ctx.arc(rx, ry + 1, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(252, 250, 244, 0.82)';
        ctx.beginPath();
        ctx.arc(rx, ry, 2.0, 0, Math.PI * 2);
        ctx.fill();

        bCtx.fillStyle = '#dcdcdc';
        bCtx.beginPath();
        bCtx.arc(rx, ry, 2.2, 0, Math.PI * 2);
        bCtx.fill();

        rCtx.fillStyle = '#646464';
        rCtx.beginPath();
        rCtx.arc(rx, ry, 2.1, 0, Math.PI * 2);
        rCtx.fill();
      }
    }
  }

  const map = makeColorTex(c, 1, 1);
  const bumpMap = makeBumpTex(b, 1, 1);
  const roughnessMap = makeBumpTex(r, 1, 1);
  map.anisotropy = maxAniso;
  bumpMap.anisotropy = maxAniso;
  roughnessMap.anisotropy = maxAniso;
  return { map, bumpMap, roughnessMap };
}

function buildInteriorWallpaperTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);
  const [b, bCtx] = makeCanvas(size, size);
  const [r, rCtx] = makeCanvas(size, size);

  // Warm Edwardian champagne-ivory damask ground
  ctx.fillStyle = '#dfd3b6';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#767676';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d4d4d4';
  rCtx.fillRect(0, 0, size, size);

  // Vertical Regency silk stripes (8 columns across 512px)
  const stripeW = size / 8;
  for (let i = 0; i < 8; i++) {
    const sx = i * stripeW;
    if (i % 2 === 0) {
      ctx.fillStyle = '#e7ddc2';
      ctx.fillRect(sx, 0, stripeW, size);
      rCtx.fillStyle = '#9e9e9e';
      rCtx.fillRect(sx, 0, stripeW, size);
      bCtx.fillStyle = '#828282';
      bCtx.fillRect(sx, 0, stripeW, size);
    }
    // Fine sage-gold pinstripe edging
    ctx.fillStyle = 'rgba(166, 146, 98, 0.34)';
    ctx.fillRect(sx, 0, 2, size);
    ctx.fillRect(sx + stripeW - 2, 0, 2, size);
    bCtx.fillStyle = '#969696';
    bCtx.fillRect(sx, 0, 2, size);
  }

  // Subtle woven linen fabric crosshatch
  for (let i = 0; i < size; i += 4) {
    const tone = (hash2D(i, 7, 55) - 0.5) * 14;
    ctx.fillStyle = tone > 0 ? 'rgba(255,248,232,0.06)' : 'rgba(110,92,62,0.05)';
    ctx.fillRect(i, 0, 1, size);
    ctx.fillRect(0, i, size, 1);

    const bv = Math.round(120 + tone);
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.28)`;
    bCtx.fillRect(i, 0, 2, size);
    bCtx.fillRect(0, i, size, 2);
  }

  // Helper drawing a symmetric Edwardian acanthus & medallion damask motif
  const drawDamaskMotif = (
    targetCtx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    scale: number,
    fillMain: string,
    strokeAccent: string
  ) => {
    targetCtx.save();
    targetCtx.translate(cx, cy);
    targetCtx.scale(scale, scale);

    // Outer ogee diamond trellis frame
    targetCtx.strokeStyle = strokeAccent;
    targetCtx.lineWidth = 3.2;
    targetCtx.beginPath();
    targetCtx.moveTo(0, -64);
    targetCtx.bezierCurveTo(22, -40, 48, -24, 52, 0);
    targetCtx.bezierCurveTo(48, 24, 22, 40, 0, 64);
    targetCtx.bezierCurveTo(-22, 40, -48, 24, -52, 0);
    targetCtx.bezierCurveTo(-48, -24, -22, -40, 0, -64);
    targetCtx.closePath();
    targetCtx.stroke();

    // Four symmetric acanthus scroll fronds
    targetCtx.fillStyle = fillMain;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        targetCtx.save();
        targetCtx.scale(sx, sy);
        targetCtx.beginPath();
        targetCtx.moveTo(0, -4);
        targetCtx.bezierCurveTo(10, -28, 34, -36, 32, -16);
        targetCtx.bezierCurveTo(30, -4, 16, -2, 8, 0);
        targetCtx.closePath();
        targetCtx.fill();

        targetCtx.beginPath();
        targetCtx.moveTo(4, -14);
        targetCtx.bezierCurveTo(16, -42, 6, -54, 0, -48);
        targetCtx.bezierCurveTo(-2, -34, 2, -24, 4, -14);
        targetCtx.closePath();
        targetCtx.fill();
        targetCtx.restore();
      }
    }

    // Crown fleur-de-lis finial top & bottom + central rosette
    for (const sy of [-1, 1]) {
      targetCtx.beginPath();
      targetCtx.moveTo(0, sy * 58);
      targetCtx.quadraticCurveTo(11, sy * 42, 0, sy * 28);
      targetCtx.quadraticCurveTo(-11, sy * 42, 0, sy * 58);
      targetCtx.fill();
    }
    targetCtx.beginPath();
    targetCtx.arc(0, 0, 9.5, 0, Math.PI * 2);
    targetCtx.fill();

    targetCtx.restore();
  };

  // Tile damask repeats cleanly across boundaries (staggered half-drop lattice)
  const centers: Array<[number, number]> = [];
  for (let gx = -128; gx <= size + 128; gx += 128) {
    for (let gy = -128; gy <= size + 128; gy += 128) {
      centers.push([gx, gy]);
      centers.push([gx + 64, gy + 64]);
    }
  }
  for (const [cx, cy] of centers) {
    drawDamaskMotif(ctx, cx, cy, 0.92, 'rgba(196, 174, 126, 0.42)', 'rgba(174, 152, 102, 0.34)');
    drawDamaskMotif(bCtx, cx, cy, 0.92, '#c0c0c0', '#a8a8a8');
    drawDamaskMotif(rCtx, cx, cy, 0.92, '#6c6c6c', '#7e7e7e');
  }

  const map = makeColorTex(c, 1, 1);
  const bumpMap = makeBumpTex(b, 1, 1);
  const roughnessMap = makeBumpTex(r, 1, 1);
  map.anisotropy = maxAniso;
  bumpMap.anisotropy = maxAniso;
  roughnessMap.anisotropy = maxAniso;
  return { map, bumpMap, roughnessMap };
}

function buildPianoSheetMusicTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 320);
  ctx.fillStyle = '#efe4ca';
  ctx.fillRect(0, 0, 512, 320);

  // Center fold shadow & double-page framing
  const foldGrad = ctx.createLinearGradient(242, 0, 270, 0);
  foldGrad.addColorStop(0, 'rgba(60, 42, 22, 0)');
  foldGrad.addColorStop(0.5, 'rgba(60, 42, 22, 0.28)');
  foldGrad.addColorStop(1, 'rgba(60, 42, 22, 0)');
  ctx.fillStyle = foldGrad;
  ctx.fillRect(240, 0, 32, 320);

  ctx.strokeStyle = 'rgba(110, 82, 48, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, 492, 300);

  ctx.fillStyle = '#2d2015';
  ctx.font = 'bold 14px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText("SONGE D'AUTOMNE", 132, 34);
  ctx.fillText('RMS TITANIC', 380, 34);

  // Musical staves & notes on both pages
  for (const pageX of [26, 274]) {
    for (let stave = 0; stave < 4; stave++) {
      const sy = 56 + stave * 62;
      ctx.strokeStyle = 'rgba(42, 32, 22, 0.72)';
      ctx.lineWidth = 1.1;
      for (let line = 0; line < 5; line++) {
        const ly = sy + line * 6;
        ctx.beginPath();
        ctx.moveTo(pageX, ly);
        ctx.lineTo(pageX + 210, ly);
        ctx.stroke();
      }
      for (let bar = 0; bar <= 3; bar++) {
        const bx = pageX + bar * 70;
        ctx.beginPath();
        ctx.moveTo(bx, sy);
        ctx.lineTo(bx, sy + 24);
        ctx.stroke();
      }
      ctx.fillStyle = '#1f160f';
      for (let n = 0; n < 12; n++) {
        const nx = pageX + 12 + n * 16.5;
        const ny = sy + ((n * 7 + stave * 5) % 9) * 3;
        ctx.beginPath();
        ctx.ellipse(nx, ny, 3.3, 2.3, -0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(nx + 2.4, ny - 15, 1.3, 15);
      }
    }
  }

  const tex = makeColorTex(c, 1, 1);
  tex.anisotropy = maxAniso;
  return tex;
}

function buildPianoRugTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);

  // Rich Edwardian Persian crimson field
  ctx.fillStyle = '#5e1319';
  ctx.fillRect(0, 0, size, size);

  // Navy outer guard stripe & gold trim borders
  ctx.strokeStyle = '#182236';
  ctx.lineWidth = 52;
  ctx.strokeRect(26, 26, size - 52, size - 52);
  ctx.strokeStyle = '#c89b4b';
  ctx.lineWidth = 6;
  ctx.strokeRect(54, 54, size - 108, size - 108);
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, size - 28, size - 28);
  ctx.strokeRect(68, 68, size - 136, size - 136);

  // Repeating border florets
  ctx.fillStyle = '#d3a959';
  for (let p = 32; p <= size - 32; p += 32) {
    for (const [bx, by] of [
      [p, 30],
      [p, size - 30],
      [30, p],
      [size - 30, p],
    ]) {
      ctx.beginPath();
      ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Central diamond medallion
  ctx.save();
  ctx.translate(size * 0.5, size * 0.5);
  ctx.fillStyle = '#1b263b';
  ctx.strokeStyle = '#cfa352';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, -116);
  ctx.lineTo(116, 0);
  ctx.lineTo(0, 116);
  ctx.lineTo(-116, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#751c24';
  ctx.beginPath();
  ctx.moveTo(0, -68);
  ctx.lineTo(68, 0);
  ctx.lineTo(0, 68);
  ctx.lineTo(-68, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const tex = makeColorTex(c, 1, 1);
  tex.anisotropy = maxAniso;
  return tex;
}

function buildTimberPlankTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(256, 256);
  const [b, bCtx] = makeCanvas(256, 256);
  ctx.fillStyle = '#4f3e2e';
  ctx.fillRect(0, 0, 256, 256);
  bCtx.fillStyle = '#787878';
  bCtx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 16; i++) {
    const x = i * 16;
    const tone = (i * 19) % 22;
    ctx.fillStyle = `rgb(${68 + tone}, ${54 + Math.floor(tone * 0.8)}, ${40 + Math.floor(tone * 0.6)})`;
    ctx.fillRect(x + 1, 0, 14, 256);
    ctx.fillStyle = 'rgba(14, 11, 8, 0.55)';
    ctx.fillRect(x, 0, 2, 256);
    bCtx.fillStyle = '#404040';
    bCtx.fillRect(x, 0, 2, 256);
    for (let y = (i % 3) * 42; y < 256; y += 128) {
      ctx.fillRect(x, y, 16, 2);
      bCtx.fillRect(x, y, 16, 2);
    }
  }
  return {
    map: makeColorTex(c, 4, 48),
    bumpMap: makeBumpTex(b, 4, 48),
  };
}

function buildEdwardianMarbleTileTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  const [b, bCtx] = makeCanvas(S, S);
  const [r, rCtx] = makeCanvas(S, S);

  // Warm ivory / cream Edwardian marble base
  ctx.fillStyle = '#ddd3bf';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#d4d4d4';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#525252';
  rCtx.fillRect(0, 0, S, S);

  // Subtle diagonal marble veining (tileable across 512x512 via periodic offsets)
  for (let v = 0; v < 28; v++) {
    const startX = (v * 73) % S;
    const startY = (v * 131) % S;
    const alpha = 0.08 + (v % 4) * 0.035;
    ctx.strokeStyle = v % 3 === 0 ? `rgba(116, 102, 82, ${alpha})` : `rgba(248, 242, 228, ${alpha * 1.4})`;
    ctx.lineWidth = 1.2 + (v % 3) * 0.9;
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        ctx.beginPath();
        ctx.moveTo(startX + ox, startY + oy);
        ctx.bezierCurveTo(
          startX + ox + 48,
          startY + oy + 26,
          startX + ox + 96,
          startY + oy - 18,
          startX + ox + 150,
          startY + oy + 32
        );
        ctx.stroke();
      }
    }
  }

  // 4×4 checkered Edwardian linoleum-marble tiles with corner cabochon diamond inlays
  const tile = S / 4; // 128px
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const x = gx * tile;
      const y = gy * tile;
      const alt = (gx + gy) % 2 === 1;
      // Subtle warm/cool stone tone shift between alternating tiles
      ctx.fillStyle = alt ? 'rgba(186, 174, 152, 0.34)' : 'rgba(242, 236, 222, 0.24)';
      ctx.fillRect(x + 3, y + 3, tile - 6, tile - 6);

      // Inner hairline border inside each marble tile
      ctx.strokeStyle = alt ? 'rgba(92, 78, 60, 0.32)' : 'rgba(128, 112, 90, 0.28)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 12, y + 12, tile - 24, tile - 24);

      // Center muted-teal & walnut geometric medallion dot on alternating tiles
      if (alt) {
        const cx = x + tile * 0.5;
        const cy = y + tile * 0.5;
        ctx.fillStyle = '#53615c';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 16);
        ctx.lineTo(cx + 16, cy);
        ctx.lineTo(cx, cy + 16);
        ctx.lineTo(cx - 16, cy);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#b99352';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 7);
        ctx.lineTo(cx + 7, cy);
        ctx.lineTo(cx, cy + 7);
        ctx.lineTo(cx - 7, cy);
        ctx.closePath();
        ctx.fill();
      }

      // Crisp dark grout lines + recessed bump + matte grout roughness
      ctx.strokeStyle = '#6a5d4c';
      ctx.lineWidth = 3;
      ctx.strokeRect(x + 1.5, y + 1.5, tile - 3, tile - 3);
      bCtx.strokeStyle = '#404040';
      bCtx.lineWidth = 4;
      bCtx.strokeRect(x + 1.5, y + 1.5, tile - 3, tile - 3);
      rCtx.strokeStyle = '#dcdcdc';
      rCtx.lineWidth = 5;
      rCtx.strokeRect(x + 1.5, y + 1.5, tile - 3, tile - 3);
    }
  }

  // Dark walnut diamond cabochons at every tile intersection (tileable!)
  for (let iy = 0; iy <= 4; iy++) {
    for (let ix = 0; ix <= 4; ix++) {
      const cx = ix * tile;
      const cy = iy * tile;
      ctx.fillStyle = '#443528';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 15);
      ctx.lineTo(cx + 15, cy);
      ctx.lineTo(cx, cy + 15);
      ctx.lineTo(cx - 15, cy);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#bda06b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      rCtx.fillStyle = '#6a6a6a';
      rCtx.beginPath();
      rCtx.moveTo(cx, cy - 14);
      rCtx.lineTo(cx + 14, cy);
      rCtx.lineTo(cx, cy + 14);
      rCtx.lineTo(cx - 14, cy);
      rCtx.closePath();
      rCtx.fill();
    }
  }

  const map = makeColorTex(c, 1, 1);
  const bumpMap = makeBumpTex(b, 1, 1);
  const roughnessMap = makeBumpTex(r, 1, 1);
  map.anisotropy = maxAniso;
  bumpMap.anisotropy = maxAniso;
  roughnessMap.anisotropy = maxAniso;
  return { map, bumpMap, roughnessMap };
}

function buildAxminsterCarpetTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  const [b, bCtx] = makeCanvas(S, S);

  // Rich Edwardian crimson wool pile base
  ctx.fillStyle = '#5e1118';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#7e7e7e';
  bCtx.fillRect(0, 0, S, S);

  // Fine woven wool cross-hatch grain
  for (let y = 0; y < S; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(32, 4, 8, 0.22)' : 'rgba(130, 30, 38, 0.14)';
    ctx.fillRect(0, y, S, 2);
    bCtx.fillStyle = y % 8 === 0 ? '#686868' : '#929292';
    bCtx.fillRect(0, y, S, 2);
  }
  for (let x = 0; x < S; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(26, 4, 7, 0.18)' : 'rgba(146, 38, 44, 0.10)';
    ctx.fillRect(x, 0, 2, S);
    bCtx.fillStyle = x % 8 === 0 ? '#707070' : '#8a8a8a';
    bCtx.fillRect(x, 0, 1, S);
  }

  // Interlocking gold & burgundy Edwardian damask lattice + rosettes (2×2 seamless repeat)
  const cell = S / 2; // 256px
  for (let gy = 0; gy < 2; gy++) {
    for (let gx = 0; gx < 2; gx++) {
      const cx = gx * cell + cell * 0.5;
      const cy = gy * cell + cell * 0.5;

      // Outer gilded ogee diamond trellis
      ctx.strokeStyle = 'rgba(196, 152, 74, 0.68)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 118);
      ctx.lineTo(cx + 118, cy);
      ctx.lineTo(cx, cy + 118);
      ctx.lineTo(cx - 118, cy);
      ctx.closePath();
      ctx.stroke();

      // Secondary deep claret frame
      ctx.fillStyle = 'rgba(72, 12, 20, 0.55)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 88);
      ctx.lineTo(cx + 88, cy);
      ctx.lineTo(cx, cy + 88);
      ctx.lineTo(cx - 88, cy);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(214, 174, 96, 0.52)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // 8-petal Tudor / Edwardian gilded wool medallion
      for (let p = 0; p < 8; p++) {
        const a = (p / 8) * Math.PI * 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(a);
        ctx.fillStyle = p % 2 === 0 ? 'rgba(198, 156, 76, 0.72)' : 'rgba(148, 38, 42, 0.78)';
        ctx.beginPath();
        ctx.ellipse(0, -34, 10, 22, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        bCtx.save();
        bCtx.translate(cx, cy);
        bCtx.rotate(a);
        bCtx.fillStyle = '#aaaaaa';
        bCtx.beginPath();
        bCtx.ellipse(0, -34, 9, 20, 0, 0, Math.PI * 2);
        bCtx.fill();
        bCtx.restore();
      }

      // Medallion center boss
      ctx.fillStyle = '#d4aa5a';
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#581016';
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Corner gold fleurons at tile joints
  for (let iy = 0; iy <= 2; iy++) {
    for (let ix = 0; ix <= 2; ix++) {
      const cx = ix * cell;
      const cy = iy * cell;
      ctx.fillStyle = 'rgba(198, 156, 78, 0.64)';
      ctx.beginPath();
      ctx.arc(cx, cy, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4a0d13';
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const map = makeColorTex(c, 1, 1);
  const bumpMap = makeBumpTex(b, 1, 1);
  map.anisotropy = maxAniso;
  bumpMap.anisotropy = maxAniso;
  return { map, bumpMap };
}

function buildCarvedOakPanelTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  const [b, bCtx] = makeCanvas(S, S);

  // Warm polished English oak base
  ctx.fillStyle = '#684024';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, S, S);

  // Rich vertical wood grain striations
  for (let x = 0; x < S; x += 2) {
    const wave = Math.sin(x * 0.085) * 10 + Math.cos(x * 0.23) * 6;
    const tone = Math.round(wave);
    ctx.fillStyle = `rgb(${102 + tone}, ${62 + Math.round(tone * 0.65)}, ${35 + Math.round(tone * 0.45)})`;
    ctx.fillRect(x, 0, 2, S);
    const bv = 136 + Math.round(tone * 0.7);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, 0, 2, S);
  }

  // 2×2 Edwardian chamfered oak wainscoting panels with beveled stiles & rails
  const cell = S / 2; // 256px
  for (let gy = 0; gy < 2; gy++) {
    for (let gx = 0; gx < 2; gx++) {
      const x = gx * cell;
      const y = gy * cell;
      // Outer stile shadow
      ctx.strokeStyle = 'rgba(28, 15, 7, 0.75)';
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4);

      // Recessed chamfered inner molding
      ctx.fillStyle = 'rgba(42, 22, 11, 0.32)';
      ctx.fillRect(x + 22, y + 22, cell - 44, cell - 44);
      // Raised inner center field
      ctx.fillStyle = 'rgba(130, 82, 46, 0.28)';
      ctx.fillRect(x + 36, y + 36, cell - 72, cell - 72);

      // Top/Left catch-light bevel + Bottom/Right deep bevel
      ctx.strokeStyle = 'rgba(182, 128, 76, 0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x + 36, y + cell - 36);
      ctx.lineTo(x + 36, y + 36);
      ctx.lineTo(x + cell - 36, y + 36);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(28, 14, 6, 0.65)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x + cell - 36, y + 36);
      ctx.lineTo(x + cell - 36, y + cell - 36);
      ctx.lineTo(x + 36, y + cell - 36);
      ctx.stroke();

      // Subtle gilded rosette corner pin inside panel
      ctx.fillStyle = 'rgba(196, 152, 74, 0.38)';
      ctx.beginPath();
      ctx.arc(x + cell * 0.5, y + cell * 0.5, 8, 0, Math.PI * 2);
      ctx.fill();

      // Matching bump relief for chamfered groove & raised field
      bCtx.strokeStyle = '#383838';
      bCtx.lineWidth = 10;
      bCtx.strokeRect(x + 26, y + 26, cell - 52, cell - 52);
      bCtx.strokeStyle = '#d8d8d8';
      bCtx.lineWidth = 4;
      bCtx.strokeRect(x + 36, y + 36, cell - 72, cell - 72);
    }
  }

  const map = makeColorTex(c, 1, 1);
  const bumpMap = makeBumpTex(b, 1, 1);
  map.anisotropy = maxAniso;
  bumpMap.anisotropy = maxAniso;
  return { map, bumpMap };
}

function buildDamaskLinenTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  const [b, bCtx] = makeCanvas(S, S);

  ctx.fillStyle = '#f3ede0';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#888888';
  bCtx.fillRect(0, 0, S, S);

  // Fine woven damask warp/weft
  for (let i = 0; i < S; i += 4) {
    ctx.fillStyle = i % 8 === 0 ? 'rgba(218, 208, 190, 0.35)' : 'rgba(255, 252, 245, 0.35)';
    ctx.fillRect(0, i, S, 1);
    ctx.fillRect(i, 0, 1, S);
    bCtx.fillStyle = i % 8 === 0 ? '#767676' : '#9c9c9c';
    bCtx.fillRect(0, i, S, 1);
    bCtx.fillRect(i, 0, 1, S);
  }

  // Subtle satin-woven White Star damask floral diamonds
  const step = 64;
  for (let y = 0; y < S; y += step) {
    for (let x = 0; x < S; x += step) {
      const cx = x + step * 0.5;
      const cy = y + step * 0.5;
      ctx.strokeStyle = 'rgba(222, 212, 192, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 22);
      ctx.lineTo(cx + 22, cy);
      ctx.lineTo(cx, cy + 22);
      ctx.lineTo(cx - 22, cy);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 253, 247, 0.55)';
      ctx.beginPath();
      ctx.arc(cx, cy, 7, 0, Math.PI * 2);
      ctx.fill();
      bCtx.fillStyle = '#a8a8a8';
      bCtx.beginPath();
      bCtx.arc(cx, cy, 8, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  const map = makeColorTex(c, 1, 1);
  const bumpMap = makeBumpTex(b, 1, 1);
  map.anisotropy = maxAniso;
  bumpMap.anisotropy = maxAniso;
  return { map, bumpMap };
}

function buildEdwardianPlasterTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  const [b, bCtx] = makeCanvas(S, S);

  // Warm cream plasterwork base
  ctx.fillStyle = '#e7ddc6';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#8e8e8e';
  bCtx.fillRect(0, 0, S, S);

  // 2×2 coffered Edwardian Adam-style plaster ceiling panels with relief rosettes
  const cell = S / 2;
  for (let gy = 0; gy < 2; gy++) {
    for (let gx = 0; gx < 2; gx++) {
      const x = gx * cell;
      const y = gy * cell;
      const cx = x + cell * 0.5;
      const cy = y + cell * 0.5;

      // Coffer beam border
      ctx.strokeStyle = '#c4b596';
      ctx.lineWidth = 14;
      ctx.strokeRect(x + 7, y + 7, cell - 14, cell - 14);
      // Inner recessed molding & subtle gilt hairline
      ctx.strokeStyle = '#b49456';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x + 26, y + 26, cell - 52, cell - 52);

      // Plaster ceiling medallion rosette
      ctx.strokeStyle = '#cbbba0';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, 46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(186, 152, 86, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 34, 0, Math.PI * 2);
      ctx.stroke();

      for (let p = 0; p < 12; p++) {
        const a = (p / 12) * Math.PI * 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(a);
        ctx.fillStyle = '#f2ead8';
        ctx.beginPath();
        ctx.ellipse(0, -22, 4.5, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Bump map for coffered beams & rosette relief
      bCtx.strokeStyle = '#d8d8d8';
      bCtx.lineWidth = 14;
      bCtx.strokeRect(x + 7, y + 7, cell - 14, cell - 14);
      bCtx.strokeStyle = '#505050';
      bCtx.lineWidth = 6;
      bCtx.strokeRect(x + 22, y + 22, cell - 44, cell - 44);
      bCtx.strokeStyle = '#d2d2d2';
      bCtx.lineWidth = 5;
      bCtx.beginPath();
      bCtx.arc(cx, cy, 44, 0, Math.PI * 2);
      bCtx.stroke();
    }
  }

  const map = makeColorTex(c, 1, 1);
  const bumpMap = makeBumpTex(b, 1, 1);
  map.anisotropy = maxAniso;
  bumpMap.anisotropy = maxAniso;
  return { map, bumpMap };
}

function buildPierBrickTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  const [b, bCtx] = makeCanvas(S, S);

  // Weathered harbor mortar background
  ctx.fillStyle = '#6c645a';
  ctx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#383838';
  bCtx.fillRect(0, 0, S, S);

  // 16 courses of Flemish-bond harbor red-brown brick
  const rows = 16;
  const rowH = S / rows; // 32px
  const cols = 8;
  const colW = S / cols; // 64px
  for (let row = 0; row < rows; row++) {
    const offset = (row % 2) * (colW * 0.5);
    const y = row * rowH;
    for (let col = -1; col <= cols; col++) {
      const x = col * colW + offset;
      const hash = ((row * 37 + col * 19) & 31) - 15;
      const rCol = THREE.MathUtils.clamp(96 + hash, 68, 124);
      const gCol = THREE.MathUtils.clamp(52 + Math.round(hash * 0.55), 36, 72);
      const bCol = THREE.MathUtils.clamp(42 + Math.round(hash * 0.45), 28, 60);
      ctx.fillStyle = `rgb(${rCol}, ${gCol}, ${bCol})`;
      ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
      // Slight soot darkening near top edge of each brick
      ctx.fillStyle = 'rgba(22, 16, 14, 0.22)';
      ctx.fillRect(x + 2, y + 2, colW - 4, 5);
      // Raised brick face in bump map
      const bv = 178 + Math.round(hash * 1.4);
      bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bCtx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
    }
  }

  const map = makeColorTex(c, 1, 1);
  const bumpMap = makeBumpTex(b, 1, 1);
  map.anisotropy = maxAniso;
  bumpMap.anisotropy = maxAniso;
  return { map, bumpMap };
}

function buildNameplateTexture(text: string, subtext?: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 128);
  ctx.fillStyle = '#12151a';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#e5be68';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 54px "Playfair Display", Georgia, serif';
  ctx.fillText(text, 256, subtext ? 48 : 64, 470);
  if (subtext) {
    ctx.fillStyle = '#c8a65a';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.fillText(subtext, 256, 98, 460);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildPierSignTexture(title: string, subtitle: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 128);
  ctx.fillStyle = '#161b21';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#c89b54';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 112);
  ctx.fillStyle = '#f2e6cc';
  ctx.textAlign = 'center';
  ctx.font = 'bold 34px "Playfair Display", Georgia, serif';
  ctx.fillText(title, 256, 56, 460);
  ctx.fillStyle = '#d4aa60';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(subtitle, 256, 94, 460);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildGrandClockTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#2d1c10';
  ctx.fillRect(0, 0, 256, 256);

  // Carved oak wreath surround
  ctx.strokeStyle = '#c89b48';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(128, 128, 98, 0, Math.PI * 2);
  ctx.stroke();

  // Warm illuminated porcelain clock dial
  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 86);
  grad.addColorStop(0, '#fff4da');
  grad.addColorStop(1, '#e8cf9a');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(128, 128, 86, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#231912';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(128, 128, 82, 0, Math.PI * 2);
  ctx.stroke();

  // Roman hour ticks & hands fixed at 11:40 / midnight vigil aesthetic
  ctx.fillStyle = '#1b140d';
  for (let h = 0; h < 12; h++) {
    const a = (h / 12) * Math.PI * 2 - Math.PI * 0.5;
    ctx.save();
    ctx.translate(128 + Math.cos(a) * 66, 128 + Math.sin(a) * 66);
    ctx.rotate(a + Math.PI * 0.5);
    ctx.fillRect(-3, -7, 6, 14);
    ctx.restore();
  }
  // Hour & Minute hands
  ctx.strokeStyle = '#14110c';
  ctx.lineCap = 'round';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(128, 128);
  ctx.lineTo(128 - 22, 128 - 38);
  ctx.stroke();
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 128);
  ctx.lineTo(128 - 44, 128 - 24);
  ctx.stroke();

  ctx.fillStyle = '#b98838';
  ctx.beginPath();
  ctx.arc(128, 128, 7, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildAtlanticChartTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#e7d7b4';
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = 'rgba(72, 92, 112, 0.35)';
  ctx.lineWidth = 1;
  for (let x = 32; x < 512; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  for (let y = 24; y < 256; y += 42) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Stylized North Atlantic landmasses (Newfoundland / Cape Race west, Ireland / UK east)
  ctx.fillStyle = '#b99c6b';
  ctx.beginPath();
  ctx.moveTo(0, 20);
  ctx.lineTo(95, 36);
  ctx.lineTo(118, 92);
  ctx.lineTo(78, 152);
  ctx.lineTo(36, 212);
  ctx.lineTo(0, 232);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(512, 14);
  ctx.lineTo(432, 32);
  ctx.lineTo(415, 86);
  ctx.lineTo(446, 134);
  ctx.lineTo(512, 168);
  ctx.closePath();
  ctx.fill();

  // Great-circle steamship lane from Southampton/Queenstown to Metropolis
  ctx.strokeStyle = '#9b241d';
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(438, 92);
  ctx.quadraticCurveTo(260, 128, 72, 168);
  ctx.stroke();
  ctx.setLineDash([]);

  // Compass rose
  ctx.strokeStyle = '#3a2b1d';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(256, 72, 26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(256, 38);
  ctx.lineTo(256, 106);
  ctx.moveTo(222, 72);
  ctx.lineTo(290, 72);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildTelegraphDialTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#2a2016';
  ctx.fillRect(0, 0, 256, 256);

  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 108);
  grad.addColorStop(0, '#fff4dc');
  grad.addColorStop(1, '#dfc084');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(128, 128, 106, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#1f160e';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(128, 128, 102, 0, Math.PI * 2);
  ctx.stroke();

  // Ahead (right) and Astern (left) command arcs
  ctx.strokeStyle = '#204e28';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(128, 128, 82, -Math.PI * 0.42, Math.PI * 0.42);
  ctx.stroke();

  ctx.strokeStyle = '#8b1e1a';
  ctx.beginPath();
  ctx.arc(128, 128, 82, Math.PI * 0.58, Math.PI * 1.42);
  ctx.stroke();

  ctx.fillStyle = '#1a120a';
  ctx.font = 'bold 18px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('STOP', 128, 46);
  ctx.fillText('FULL', 184, 134);
  ctx.fillText('ASTERN', 72, 134);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createTitanicHarborSystem(mats: MaterialLibrary): TitanicHarborSystem {
  const rootGroup = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const localMats: THREE.Material[] = [];
  const localTexs: THREE.Texture[] = [];

  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    localMats.push(m);
    return m;
  };
  const regTex = <T extends THREE.Texture>(t: T): T => {
    localTexs.push(t);
    return t;
  };

  const texAniso = mats.lobbyMarble.map?.anisotropy ?? 4;

  const hullPlateTex = buildHullPlateTextures();
  regTex(hullPlateTex.map);
  regTex(hullPlateTex.bumpMap);

  const whiteSteelTex = buildWhiteSteelPlateTextures(texAniso);
  regTex(whiteSteelTex.map);
  regTex(whiteSteelTex.bumpMap);
  regTex(whiteSteelTex.roughnessMap);

  const wallpaperTex = buildInteriorWallpaperTextures(texAniso);
  regTex(wallpaperTex.map);
  regTex(wallpaperTex.bumpMap);
  regTex(wallpaperTex.roughnessMap);

  const plankTex = buildTimberPlankTextures();
  regTex(plankTex.map);
  regTex(plankTex.bumpMap);

  const marbleTileTex = buildEdwardianMarbleTileTextures(texAniso);
  regTex(marbleTileTex.map);
  regTex(marbleTileTex.bumpMap);
  regTex(marbleTileTex.roughnessMap);

  const axminsterTex = buildAxminsterCarpetTextures(texAniso);
  regTex(axminsterTex.map);
  regTex(axminsterTex.bumpMap);

  const carvedOakTex = buildCarvedOakPanelTextures(texAniso);
  regTex(carvedOakTex.map);
  regTex(carvedOakTex.bumpMap);

  const damaskLinenTex = buildDamaskLinenTextures(texAniso);
  regTex(damaskLinenTex.map);
  regTex(damaskLinenTex.bumpMap);

  const edwardianPlasterTex = buildEdwardianPlasterTextures(texAniso);
  regTex(edwardianPlasterTex.map);
  regTex(edwardianPlasterTex.bumpMap);

  const pierBrickTex = buildPierBrickTextures(texAniso);
  regTex(pierBrickTex.map);
  regTex(pierBrickTex.bumpMap);

  const hullBlackMat = regMat(
    new THREE.MeshStandardMaterial({
      map: hullPlateTex.map,
      bumpMap: hullPlateTex.bumpMap,
      bumpScale: 1.5,
      color: 0x1a1e24,
      roughness: 0.56,
      metalness: 0.42,
    })
  );

  const hullRedMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c1b18,
      bumpMap: hullPlateTex.bumpMap,
      bumpScale: 1.2,
      roughness: 0.64,
      metalness: 0.25,
    })
  );

  const superstructureWhiteMat = regMat(
    new THREE.MeshStandardMaterial({
      map: whiteSteelTex.map,
      bumpMap: whiteSteelTex.bumpMap,
      bumpScale: 1.65,
      roughnessMap: whiteSteelTex.roughnessMap,
      color: 0xf7f4ec,
      roughness: 0.72,
      metalness: 0.34,
      emissive: 0x161a20,
      emissiveIntensity: 0.22,
    })
  );

  const funnelBuffMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc98b44,
      bumpMap: hullPlateTex.bumpMap,
      bumpScale: 0.9,
      roughness: 0.52,
      metalness: 0.22,
      emissive: 0x26180a,
      emissiveIntensity: 0.22,
    })
  );

  const funnelBlackMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x141518,
      roughness: 0.72,
      metalness: 0.28,
    })
  );

  const shipTeakMat = regMat(
    new THREE.MeshStandardMaterial({
      map: plankTex.map,
      bumpMap: plankTex.bumpMap,
      bumpScale: 1.6,
      color: 0x8b6e4e,
      roughness: 0.76,
      metalness: 0.05,
    })
  );

  const interiorOakMat = regMat(
    new THREE.MeshStandardMaterial({
      map: carvedOakTex.map,
      bumpMap: carvedOakTex.bumpMap,
      bumpScale: 1.35,
      color: 0xd9b894,
      roughness: 0.44,
      metalness: 0.08,
    })
  );

  const interiorWallCreamMat = regMat(
    new THREE.MeshStandardMaterial({
      map: edwardianPlasterTex.map,
      bumpMap: edwardianPlasterTex.bumpMap,
      bumpScale: 0.85,
      color: 0xf6efe0,
      roughness: 0.62,
      metalness: 0.04,
      emissive: 0x241d12,
      emissiveIntensity: 0.24,
    })
  );

  const interiorWallpaperMat = regMat(
    new THREE.MeshStandardMaterial({
      map: wallpaperTex.map,
      bumpMap: wallpaperTex.bumpMap,
      bumpScale: 1.1,
      roughnessMap: wallpaperTex.roughnessMap,
      color: 0xfaf5e8,
      roughness: 0.88,
      metalness: 0.04,
      emissive: 0x221b11,
      emissiveIntensity: 0.22,
    })
  );

  const interiorTileFloorMat = regMat(
    new THREE.MeshStandardMaterial({
      map: marbleTileTex.map,
      bumpMap: marbleTileTex.bumpMap,
      bumpScale: 0.55,
      roughnessMap: marbleTileTex.roughnessMap,
      roughness: 0.68,
      metalness: 0.1,
      color: 0xf5efe2,
    })
  );

  const linenClothMat = regMat(
    new THREE.MeshStandardMaterial({
      map: damaskLinenTex.map,
      bumpMap: damaskLinenTex.bumpMap,
      bumpScale: 0.45,
      color: 0xfaf6ec,
      roughness: 0.82,
      metalness: 0.02,
      emissive: 0x241d14,
      emissiveIntensity: 0.16,
    })
  );

  const pierTimberMat = regMat(
    new THREE.MeshStandardMaterial({
      map: plankTex.map,
      bumpMap: plankTex.bumpMap,
      bumpScale: 2.2,
      color: 0x62503e,
      roughness: 0.86,
      metalness: 0.04,
    })
  );

  const creosotePileMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x241e19,
      roughness: 0.92,
      metalness: 0.04,
    })
  );

  const shipGoldMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd4a652,
      roughness: 0.28,
      metalness: 0.85,
      emissive: 0x3b2a10,
      emissiveIntensity: 0.24,
    })
  );

  const shipWarmWindowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffdfa8,
      emissive: 0xffb85c,
      emissiveIntensity: 2.15,
      roughness: 0.22,
      metalness: 0.1,
    })
  );

  // Dedicated shore-powered lamp/window material for Pier 54 so ship power loss does not darken the pier
  const pierWarmLampMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffdfa8,
      emissive: 0xffb85c,
      emissiveIntensity: 2.15,
      roughness: 0.22,
      metalness: 0.1,
    })
  );

  const shipWindowGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa4c8dc,
      emissive: 0x263a48,
      emissiveIntensity: 0.28,
      roughness: 0.08,
      metalness: 0.22,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  const shipDarkPaneMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x16222e,
      emissive: 0x2c4252,
      emissiveIntensity: 0.35,
      roughness: 0.15,
      metalness: 0.35,
    })
  );

  const shipCarpetMat = regMat(
    new THREE.MeshStandardMaterial({
      map: axminsterTex.map,
      bumpMap: axminsterTex.bumpMap,
      bumpScale: 0.75,
      color: 0xeadcd0,
      roughness: 0.9,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );

  const hawserRopeMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8e7955,
      roughness: 0.94,
      metalness: 0.02,
    })
  );

  const pierBrickMat = regMat(
    new THREE.MeshStandardMaterial({
      map: pierBrickTex.map,
      bumpMap: pierBrickTex.bumpMap,
      bumpScale: 1.4,
      color: 0xd0beb4,
      roughness: 0.86,
      metalness: 0.05,
    })
  );

  const porcelainMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xfaf7ef,
      roughness: 0.16,
      metalness: 0.05,
    })
  );

  const silverwareMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xdce2e8,
      roughness: 0.18,
      metalness: 0.92,
    })
  );

  const emeraldShadeMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x195e3a,
      emissive: 0x0d3b22,
      emissiveIntensity: 0.45,
      roughness: 0.24,
      metalness: 0.12,
    })
  );

  const ebonyLacquerMat = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0c0b0e,
      roughness: 0.13,
      metalness: 0.06,
      clearcoat: 0.92,
      clearcoatRoughness: 0.1,
    })
  );

  const emberGlowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xff7028,
      emissive: 0xff4c12,
      emissiveIntensity: 2.2,
      roughness: 0.55,
    })
  );

  const cafeTrellisWhiteMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xebe6d8,
      roughness: 0.54,
      metalness: 0.04,
    })
  );

  const cafeIvyMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a5430,
      roughness: 0.78,
      metalness: 0.02,
    })
  );

  const pierLimestoneMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8e8372,
      roughness: 0.82,
      metalness: 0.05,
    })
  );

  const pierIronMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x23262b,
      roughness: 0.62,
      metalness: 0.72,
    })
  );

  const mastBeaconMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff0cc }));
  const navGreenMat = regMat(new THREE.MeshBasicMaterial({ color: 0x45f29a }));
  const navRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xf44f42 }));

  const shadowCasters: StaticShadowCaster[] = [];
  const interiorShadowCasters: StaticShadowCaster[] = [];
  const surfaceOccluders: StaticOccluderRecord[] = [];
  const interiorOccluders: StaticOccluderRecord[] = [];
  const interiorLights: ConeLightData[] = [];
  const shoreLights: ConeLightData[] = [];
  const colliders: CollisionBox[] = [];
  const lightAnchors: LightAnchor[] = [];
  const skyObstacles: CollisionBox[] = [];

  const _casterDummy = new THREE.Object3D();
  const pushBoxOccluder = (
    targetArray: StaticOccluderRecord[] | null,
    addMoonlightCaster: boolean,
    cx: number,
    cy: number,
    cz: number,
    hw: number,
    hh: number,
    hd: number,
    rx = 0,
    ry = 0,
    rz = 0,
    addInteriorMoonlight = false
  ) => {
    _casterDummy.position.set(cx, cy, cz);
    _casterDummy.rotation.set(rx, ry, rz);
    _casterDummy.scale.set(hw * 2, hh * 2, hd * 2);
    _casterDummy.updateMatrix();
    const mat = _casterDummy.matrix.clone();
    const caster: StaticShadowCaster = { template: UNIT_BOX_OCCLUDER, matrix: mat };
    if (addMoonlightCaster) {
      shadowCasters.push(caster);
    }
    if (addInteriorMoonlight) {
      interiorShadowCasters.push(caster);
    }
    if (targetArray) {
      targetArray.push(buildStaticOccluderRecord(caster));
    }
  };

  const pushSharedBoxOccluder = (
    addMoonlightCaster: boolean,
    cx: number,
    cy: number,
    cz: number,
    hw: number,
    hh: number,
    hd: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    pushBoxOccluder(interiorOccluders, addMoonlightCaster, cx, cy, cz, hw, hh, hd, rx, ry, rz, false);
    surfaceOccluders.push(interiorOccluders[interiorOccluders.length - 1]);
  };

  const pushTemplateOccluder = (
    template: OccluderTemplate,
    targetArray: StaticOccluderRecord[] | null,
    addMoonlightCaster: boolean,
    cx: number,
    cy: number,
    cz: number,
    sx = 1,
    sy = 1,
    sz = 1,
    rx = 0,
    ry = 0,
    rz = 0,
    addInteriorMoonlight = false
  ) => {
    _casterDummy.position.set(cx, cy, cz);
    _casterDummy.rotation.set(rx, ry, rz);
    _casterDummy.scale.set(sx, sy, sz);
    _casterDummy.updateMatrix();
    const mat = _casterDummy.matrix.clone();
    const caster: StaticShadowCaster = { template, matrix: mat };
    if (addMoonlightCaster) {
      shadowCasters.push(caster);
    }
    if (addInteriorMoonlight) {
      interiorShadowCasters.push(caster);
    }
    if (targetArray) {
      targetArray.push(buildStaticOccluderRecord(caster));
    }
  };

  const titanicConeLights: Array<{
    data: ConeLightData;
    baseIntensity: number;
    offset: number;
  }> = [];
  const titanicLightAnchors: Array<{
    anchor: LightAnchor;
    baseIntensity: number;
    offset: number;
  }> = [];

  // Helper adding cone light + PointLight anchor for Titanic interior spaces
  const addInteriorConeLight = (
    id: string,
    wx: number,
    wy: number,
    wz: number,
    dx: number,
    dy: number,
    dz: number,
    innerDeg: number,
    outerDeg: number,
    range: number,
    intensity: number,
    pointIntensity: number,
    color = 0xffcf7e,
    phase = 0
  ) => {
    const dir = new THREE.Vector3(dx, dy, dz).normalize();
    const outerRad = THREE.MathUtils.degToRad(outerDeg);
    const coneData: ConeLightData = {
      id,
      origin: new THREE.Vector3(wx, wy, wz),
      direction: dir,
      cosInner: Math.cos(THREE.MathUtils.degToRad(innerDeg)),
      cosOuter: Math.cos(outerRad),
      sinOuter: Math.sin(outerRad),
      range,
      color,
      intensity,
      isUnderground: false,
    };
    const circuitOffset = Math.abs(phase * 0.19) % 0.22;
    interiorLights.push(coneData);
    titanicConeLights.push({
      data: coneData,
      baseIntensity: intensity,
      offset: circuitOffset,
    });
    if (pointIntensity > 0) {
      const anchor: LightAnchor = {
        worldPos: new THREE.Vector3(wx, wy - 0.35, wz),
        color,
        baseIntensity: pointIntensity,
        distance: range * 1.15,
        decay: 1.5,
        phase,
        isUnderground: false,
        hotelKey: 'titanic_interior',
        hasConeShadow: true,
      };
      lightAnchors.push(anchor);
      titanicLightAnchors.push({
        anchor,
        baseIntensity: pointIntensity,
        offset: circuitOffset,
      });
    }
  };

  // =========================================================================
  // 1. CONTINUOUS ANIMATED OCEAN WATER SURFACE
  // =========================================================================
  const oceanGeo = regGeo(new THREE.PlaneGeometry(1750, 960, 140, 88));
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.Material> = new THREE.Mesh(
    oceanGeo,
    mats.oceanWater
  );
  oceanMesh.position.set(0, WATER_LEVEL_Y, SEAWALL_Z + 478);
  oceanMesh.receiveShadow = false;
  oceanMesh.frustumCulled = false;
  rootGroup.add(oceanMesh);

  const flatOceanGeo = regGeo(new THREE.PlaneGeometry(1750, 960, 1, 1));
  flatOceanGeo.rotateX(-Math.PI / 2);
  const flatOceanMesh = new THREE.Mesh(flatOceanGeo, mats.oceanWaterFlat);
  flatOceanMesh.position.set(0, WATER_LEVEL_Y, SEAWALL_Z + 478);
  flatOceanMesh.receiveShadow = false;
  flatOceanMesh.frustumCulled = false;
  flatOceanMesh.visible = false;
  rootGroup.add(flatOceanMesh);

  // =========================================================================
  // 2. PIER 54 OCEAN LINER FINGER PIER (x = 4..22, z = 105..398)
  // =========================================================================
  const pierGroup = new THREE.Group();
  rootGroup.add(pierGroup);

  const rampGeo = regGeo(new THREE.BoxGeometry(18.0, 0.34, 3.6));
  const rampMesh = new THREE.Mesh(rampGeo, pierLimestoneMat);
  rampMesh.position.set(13.0, 0.025, 106.75);
  rampMesh.rotation.x = -Math.atan2(0.11, 3.5);
  pierGroup.add(rampMesh);
  pushBoxOccluder(surfaceOccluders, true, 13.0, 0.025, 106.75, 9.0, 0.17, 1.8, -Math.atan2(0.11, 3.5), 0, 0);

  const pierLen = PIER_MAX_Z - 108.5;
  const pierDeckGeo = regGeo(new THREE.BoxGeometry(18.0, 0.42, pierLen));
  const pierDeckMesh = new THREE.Mesh(pierDeckGeo, pierTimberMat);
  pierDeckMesh.position.set(13.0, PIER_DECK_Y - 0.21, 108.5 + pierLen * 0.5);
  pierDeckMesh.receiveShadow = true;
  pierGroup.add(pierDeckMesh);
  pushBoxOccluder(
    surfaceOccluders,
    true,
    13.0,
    PIER_DECK_Y - 0.21,
    108.5 + pierLen * 0.5,
    9.0,
    0.21,
    pierLen * 0.5
  );

  const pierSkirtGeo = regGeo(new THREE.BoxGeometry(17.4, 2.2, PIER_MAX_Z - PIER_MIN_Z - 1.0));
  const pierSkirtMesh = new THREE.Mesh(pierSkirtGeo, creosotePileMat);
  pierSkirtMesh.position.set(13.0, -1.05, (PIER_MIN_Z + PIER_MAX_Z) * 0.5 + 0.3);
  pierGroup.add(pierSkirtMesh);
  pushBoxOccluder(
    surfaceOccluders,
    true,
    13.0,
    -0.9,
    (PIER_MIN_Z + PIER_MAX_Z) * 0.5,
    8.9,
    1.15,
    (PIER_MAX_Z - PIER_MIN_Z) * 0.5
  );

  // Creosote Timber Pile Bents
  const pileRows = 25;
  const pileXs = [4.35, 8.6, 13.0, 17.4, 21.65];
  const pileGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.27, 4.8, 8));
  const pileInst = new THREE.InstancedMesh(pileGeo, creosotePileMat, pileRows * pileXs.length);
  const capGeo = regGeo(new THREE.BoxGeometry(18.3, 0.34, 0.44));
  const capInst = new THREE.InstancedMesh(capGeo, creosotePileMat, pileRows);
  const pierPileTemplate = createClosedPrismOccluderTemplate(0.26, 0.26, 2.4, 8);
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (let r = 0; r < pileRows; r++) {
    const pz = 109 + r * 12;
    dummy.position.set(13.0, -0.35, pz);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    capInst.setMatrixAt(r, dummy.matrix);
    pushBoxOccluder(surfaceOccluders, true, 13.0, -0.35, pz, 9.15, 0.17, 0.22);
    for (let c = 0; c < pileXs.length; c++) {
      dummy.position.set(pileXs[c], -2.6, pz);
      dummy.updateMatrix();
      pileInst.setMatrixAt(pIdx++, dummy.matrix);
      if (c === 0 || c === pileXs.length - 1) {
        pushTemplateOccluder(pierPileTemplate, surfaceOccluders, true, pileXs[c], -1.4, pz);
      }
    }
  }
  pierGroup.add(pileInst, capInst);

  // Oak curbs along pier
  const curbGeo = regGeo(new THREE.BoxGeometry(0.45, 0.24, pierLen));
  const westCurb = new THREE.Mesh(curbGeo, creosotePileMat);
  westCurb.position.set(4.22, PIER_DECK_Y + 0.12, 108.5 + pierLen * 0.5);
  const eastCurb = new THREE.Mesh(curbGeo, creosotePileMat);
  eastCurb.position.set(21.78, PIER_DECK_Y + 0.12, 108.5 + pierLen * 0.5);
  const endCurb = new THREE.Mesh(regGeo(new THREE.BoxGeometry(18.0, 0.28, 0.5)), creosotePileMat);
  endCurb.position.set(13.0, PIER_DECK_Y + 0.14, PIER_MAX_Z - 0.25);
  pierGroup.add(westCurb, eastCurb, endCurb);
  pushBoxOccluder(surfaceOccluders, true, 4.22, PIER_DECK_Y + 0.12, 108.5 + pierLen * 0.5, 0.225, 0.12, pierLen * 0.5);
  pushBoxOccluder(surfaceOccluders, true, 21.78, PIER_DECK_Y + 0.12, 108.5 + pierLen * 0.5, 0.225, 0.12, pierLen * 0.5);
  pushBoxOccluder(surfaceOccluders, true, 13.0, PIER_DECK_Y + 0.14, PIER_MAX_Z - 0.25, 9.0, 0.14, 0.25);

  // West pier railings segmented cleanly around the two Boarding Ramp & Bridge openings
  // Gap 1: [176.2, 194.2], Gap 2: [216.2, 234.2]
  const westRailSegs: Array<[number, number]> = [
    [PIER_MIN_Z, 176.2],
    [194.2, 216.2],
    [234.2, PIER_MAX_Z - 0.2],
  ];
  const eastPostZs: number[] = [];
  for (let pz = 106.5; pz <= 397.5; pz += 4.0) {
    eastPostZs.push(pz);
  }
  const westPostZs: number[] = [];
  for (const [zA, zB] of westRailSegs) {
    for (let pz = zA + 0.5; pz <= zB - 0.1; pz += 4.0) {
      westPostZs.push(pz);
    }
    westPostZs.push(zB - 0.15);
  }
  const railPostGeo = regGeo(new THREE.BoxGeometry(0.12, 1.08, 0.12));
  const postInst = new THREE.InstancedMesh(
    railPostGeo,
    pierIronMat,
    eastPostZs.length + westPostZs.length + 5
  );
  let rpIdx = 0;
  for (const pz of eastPostZs) {
    dummy.position.set(21.82, PIER_DECK_Y + 0.54, pz);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    postInst.setMatrixAt(rpIdx++, dummy.matrix);
    pushBoxOccluder(surfaceOccluders, true, 21.82, PIER_DECK_Y + 0.54, pz, 0.06, 0.54, 0.06);
  }
  for (const pz of westPostZs) {
    dummy.position.set(4.18, PIER_DECK_Y + 0.54, pz);
    dummy.updateMatrix();
    postInst.setMatrixAt(rpIdx++, dummy.matrix);
    pushBoxOccluder(surfaceOccluders, true, 4.18, PIER_DECK_Y + 0.54, pz, 0.06, 0.54, 0.06);
  }
  for (let px = 6.5; px <= 19.5; px += 3.25) {
    dummy.position.set(px, PIER_DECK_Y + 0.54, PIER_MAX_Z - 0.18);
    dummy.updateMatrix();
    postInst.setMatrixAt(rpIdx++, dummy.matrix);
    pushBoxOccluder(surfaceOccluders, true, px, PIER_DECK_Y + 0.54, PIER_MAX_Z - 0.18, 0.06, 0.54, 0.06);
  }
  pierGroup.add(postInst);

  // Horizontal railing bars (West segmented around gangways, East continuous, End closing)
  for (const [zA, zB] of westRailSegs) {
    const segLen = zB - zA;
    const barGeo = regGeo(new THREE.BoxGeometry(0.08, 0.08, segLen));
    for (const ry of [PIER_DECK_Y + 0.55, PIER_DECK_Y + 1.04]) {
      const bar = new THREE.Mesh(barGeo, pierIronMat);
      bar.position.set(4.18, ry, (zA + zB) * 0.5);
      pierGroup.add(bar);
      pushBoxOccluder(surfaceOccluders, true, 4.18, ry, (zA + zB) * 0.5, 0.04, 0.04, segLen * 0.5);
    }
    colliders.push({
      minX: 3.85,
      maxX: 4.35,
      minZ: zA,
      maxZ: zB,
      minY: -0.5,
      maxY: 2.3,
    });
  }
  const eastRailGeo = regGeo(new THREE.BoxGeometry(0.08, 0.08, PIER_MAX_Z - PIER_MIN_Z - 0.4));
  for (const ry of [PIER_DECK_Y + 0.55, PIER_DECK_Y + 1.04]) {
    const bar = new THREE.Mesh(eastRailGeo, pierIronMat);
    bar.position.set(21.82, ry, (PIER_MIN_Z + PIER_MAX_Z) * 0.5);
    pierGroup.add(bar);
    pushBoxOccluder(
      surfaceOccluders,
      true,
      21.82,
      ry,
      (PIER_MIN_Z + PIER_MAX_Z) * 0.5,
      0.04,
      0.04,
      (PIER_MAX_Z - PIER_MIN_Z - 0.4) * 0.5
    );
  }
  const railEndGeo = regGeo(new THREE.BoxGeometry(17.7, 0.08, 0.08));
  for (const ry of [PIER_DECK_Y + 0.55, PIER_DECK_Y + 1.04]) {
    const bar = new THREE.Mesh(railEndGeo, pierIronMat);
    bar.position.set(13.0, ry, PIER_MAX_Z - 0.18);
    pierGroup.add(bar);
    pushBoxOccluder(surfaceOccluders, true, 13.0, ry, PIER_MAX_Z - 0.18, 8.85, 0.04, 0.04);
  }
  colliders.push(
    { minX: 21.5, maxX: 22.15, minZ: PIER_MIN_Z, maxZ: PIER_MAX_Z + 0.2, minY: -0.5, maxY: 2.3 },
    {
      minX: 3.85,
      maxX: 22.15,
      minZ: PIER_MAX_Z - 0.5,
      maxZ: PIER_MAX_Z + 0.3,
      minY: -0.5,
      maxY: 2.3,
    }
  );

  // Pier 54 Walkable White Star Line First-Class Embarkation & Boarding Hall (x = 12.6 .. 21.4, z = 114 .. 186)
  const shedX = 17.0;
  const shedZ = 150.0;
  const shedW = 8.8;
  const shedD = 72.0;
  const shedH = 8.4;
  const shedWT = 0.44;
  const shedMinX = shedX - shedW * 0.5; // 12.6
  const shedMaxX = shedX + shedW * 0.5; // 21.4
  const shedMinZ = shedZ - shedD * 0.5; // 114.0
  const shedMaxZ = shedZ + shedD * 0.5; // 186.0
  const shedFloorTop = PIER_DECK_Y + 0.045; // 0.295m (cleanly proud of PIER_DECK_Y = 0.25m, zero coplanar!)
  const shedPortalH = 4.2;

  const shedBakeGroup = new THREE.Group();
  const shedTmpGeos: THREE.BufferGeometry[] = [];
  const addShedBox = (
    w: number,
    h: number,
    d: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (mat === pierBrickMat) {
      applyBoxWorldUVs(g, w, h, d, 2.6, 2.6, px, py, pz);
    } else if (mat === interiorTileFloorMat || mat === shipCarpetMat) {
      applyBoxWorldUVs(g, w, h, d, 2.4, 2.4, px, py, pz);
    } else if (mat === interiorOakMat || mat === mats.mahoganyWood) {
      applyBoxWorldUVs(g, w, h, d, 2.2, 2.2, px, py, pz);
    } else if (mat === interiorWallCreamMat || mat === mats.hotelPlasterGilt) {
      applyBoxWorldUVs(g, w, h, d, 3.2, 3.2, px, py, pz);
    } else if (mat === mats.lobbyMarble) {
      applyBoxWorldUVs(g, w, h, d, 2.8, 2.8, px, py, pz);
    }
    shedTmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(px, py, pz);
    if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
    shedBakeGroup.add(m);
  };
  const addShedCyl = (
    rt: number,
    rb: number,
    h: number,
    segs: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = new THREE.CylinderGeometry(rt, rb, h, segs);
    shedTmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(px, py, pz);
    if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
    shedBakeGroup.add(m);
  };
  const addShedWall = (
    w: number,
    h: number,
    d: number,
    px: number,
    yBot: number,
    pz: number,
    mat: THREE.Material = pierBrickMat,
    addCol = true
  ) => {
    const py = yBot + h * 0.5;
    addShedBox(w, h, d, px, py, pz, mat);
    pushBoxOccluder(surfaceOccluders, true, px, py, pz, w * 0.5, h * 0.5, d * 0.5);
    if (addCol) {
      colliders.push({
        minX: px - w * 0.5 - 0.05,
        maxX: px + w * 0.5 + 0.05,
        minZ: pz - d * 0.5 - 0.05,
        maxZ: pz + d * 0.5 + 0.05,
        minY: yBot - 0.2,
        maxY: yBot + h + 0.1,
      });
    }
  };

  // 1. Hollow Brick & Limestone Outer Walls with 5 Open West Boarding Portals + Open North & South Entrances!
  // East Wall (solid outer harbor wall, inset between North & South walls to eliminate corner coplanars)
  addShedWall(shedWT, shedH, shedD - shedWT * 2, shedMaxX - shedWT * 0.5, PIER_DECK_Y, shedZ);

  // North & South Walls: centered 4.4m × 4.2m open Edwardian walk-in entrances (x ∈ [14.8, 19.2])
  for (const wallZ of [shedMinZ + shedWT * 0.5, shedMaxZ - shedWT * 0.5]) {
    addShedWall(2.2, shedH, shedWT, shedMinX + 1.1, PIER_DECK_Y, wallZ);
    addShedWall(2.2, shedH, shedWT, shedMaxX - 1.1, PIER_DECK_Y, wallZ);
    addShedWall(4.4, shedH - shedPortalH, shedWT, shedX, PIER_DECK_Y + shedPortalH, wallZ);
    // Limestone portal surround & brass transom bar
    addShedBox(0.32, shedPortalH + 0.2, shedWT + 0.12, shedX - 2.28, PIER_DECK_Y + (shedPortalH + 0.2) * 0.5, wallZ, pierLimestoneMat);
    addShedBox(0.32, shedPortalH + 0.2, shedWT + 0.12, shedX + 2.28, PIER_DECK_Y + (shedPortalH + 0.2) * 0.5, wallZ, pierLimestoneMat);
    addShedBox(4.9, 0.36, shedWT + 0.14, shedX, PIER_DECK_Y + shedPortalH + 0.18, wallZ, pierLimestoneMat);
    addShedBox(4.5, 0.12, shedWT + 0.18, shedX, PIER_DECK_Y + shedPortalH - 0.04, wallZ, mats.agedBrass);
  }

  // West Wall (facing RMS Titanic's boarding ramps): 5 open 4.6m × 4.2m embarkation portals at bz = 122, 136, 150, 164, 178!
  const westBayZs = [122, 136, 150, 164, 178];
  const westWallPiers: Array<[number, number]> = [
    [shedMinZ + shedWT, 119.7],
    [124.3, 133.7],
    [138.3, 147.7],
    [152.3, 161.7],
    [166.3, 175.7],
    [180.3, shedMaxZ - shedWT],
  ];
  for (const [z0, z1] of westWallPiers) {
    addShedWall(shedWT, shedH, z1 - z0, shedMinX + shedWT * 0.5, PIER_DECK_Y, (z0 + z1) * 0.5);
  }
  for (const bz of westBayZs) {
    addShedWall(shedWT, shedH - shedPortalH, 4.6, shedMinX + shedWT * 0.5, PIER_DECK_Y + shedPortalH, bz);
    // Ornamental limestone jambs, crown lintel, brass threshold bar & glowing upper transom glass above open portal
    addShedBox(shedWT + 0.14, shedPortalH + 0.2, 0.34, shedMinX + shedWT * 0.5, PIER_DECK_Y + (shedPortalH + 0.2) * 0.5, bz - 2.36, pierLimestoneMat);
    addShedBox(shedWT + 0.14, shedPortalH + 0.2, 0.34, shedMinX + shedWT * 0.5, PIER_DECK_Y + (shedPortalH + 0.2) * 0.5, bz + 2.36, pierLimestoneMat);
    addShedBox(shedWT + 0.16, 0.38, 5.1, shedMinX + shedWT * 0.5, PIER_DECK_Y + shedPortalH + 0.19, bz, pierLimestoneMat);
    addShedBox(shedWT + 0.2, 0.12, 4.68, shedMinX + shedWT * 0.5, PIER_DECK_Y + shedPortalH - 0.04, bz, mats.agedBrass);
    addShedBox(0.1, 0.82, 4.2, shedMinX - 0.04, PIER_DECK_Y + shedPortalH + 0.86, bz, pierWarmLampMat);
  }

  // Interior Ceiling Slab sealing cleanly beneath the existing cornice & clerestory gable roof
  addShedWall(shedW - 0.2, 0.42, shedD - 0.2, shedX, PIER_DECK_Y + shedH - 0.42, shedZ, interiorWallCreamMat, false);

  // 2. Fancy Edwardian White Star First-Class Boarding Lounge Interior (x ∈ [13.04, 20.96], z ∈ [114.44, 185.56])
  // Inset veined Edwardian marble floor (zero wall overlap) + strictly non-overlapping Axminster carpet runners
  addShedBox(shedW - shedWT * 2 - 0.02, 0.064, shedD - shedWT * 2 - 0.02, shedX, shedFloorTop - 0.032, shedZ, interiorTileFloorMat);
  // Main North-South promenade runner (x ∈ [15.00, 17.60]), seated 1mm into marble so bottom never floats
  addShedBox(2.6, 0.024, shedD - 2.4, 16.3, shedFloorTop + 0.011, shedZ, shipCarpetMat);
  // West embarkation portal cross-runners trimmed cleanly to x ∈ [13.05, 14.99] (zero overlap with main runner!)
  for (const bz of westBayZs) {
    addShedBox(1.94, 0.024, 2.8, 14.02, shedFloorTop + 0.011, bz, shipCarpetMat);
  }
  // Carved oak interior wainscoting along East wall (lifted +4mm off marble) + pilasters trimmed cleanly between rail & ceiling beams
  addShedBox(0.1, 1.49, shedD - shedWT * 2 - 0.1, shedMaxX - shedWT - 0.055, shedFloorTop + 0.75, shedZ, interiorOakMat);
  addShedBox(0.14, 0.09, shedD - shedWT * 2 - 0.1, shedMaxX - shedWT - 0.065, shedFloorTop + 1.54, shedZ, mats.agedBrass);
  const pilBotY = shedFloorTop + 1.59;
  const beamBotY = PIER_DECK_Y + shedH - 0.79;
  const pilH = beamBotY - pilBotY;
  for (let pzPil = 119; pzPil <= 181; pzPil += 7) {
    addShedBox(0.24, pilH, 0.42, shedMaxX - shedWT - 0.125, pilBotY + pilH * 0.5, pzPil, interiorWallCreamMat);
    addShedBox(shedW - shedWT * 2 - 0.1, 0.36, 0.38, shedX, PIER_DECK_Y + shedH - 0.6, pzPil, interiorWallCreamMat);
  }

  // Two Ornate White Star First-Class Purser & Customs Ticket Counters (East side between portals at z = 129 & z = 157!)
  const pierSignTex = regTex(
    buildPierSignTexture('PIER 54 · WHITE STAR LINE', 'RMS TITANIC · NORTH ATLANTIC BERTH')
  );
  const pierSignMat = regMat(
    new THREE.MeshStandardMaterial({
      map: pierSignTex,
      emissiveMap: pierSignTex,
      emissive: 0xd8a85a,
      emissiveIntensity: 0.72,
      roughness: 0.4,
    })
  );
  for (const deskZ of [129, 157]) {
    const deskX = 19.65;
    const deskLen = 7.2;
    addShedBox(1.15, 1.06, deskLen, deskX, shedFloorTop + 0.53, deskZ, mats.mahoganyWood);
    addShedBox(1.32, 0.09, deskLen + 0.2, deskX, shedFloorTop + 1.1, deskZ, mats.lobbyMarble);
    addShedBox(0.06, 0.12, deskLen, deskX - 0.6, shedFloorTop + 0.09, deskZ, mats.agedBrass);
    // Brass teller grille cage & 3 arched check-in windows with emerald banker's lamps
    addShedBox(0.14, 0.12, deskLen, deskX - 0.46, shedFloorTop + 2.28, deskZ, mats.agedBrass);
    for (let wi = 0; wi <= 3; wi++) {
      const wzPost = deskZ - deskLen * 0.5 + 0.25 + wi * ((deskLen - 0.5) / 3);
      addShedBox(0.14, 1.18, 0.14, deskX - 0.46, shedFloorTop + 1.69, wzPost, mats.agedBrass);
      if (wi < 3) {
        const midWz = wzPost + (deskLen - 0.5) / 6;
        for (const barOff of [-0.72, 0.72]) {
          addShedCyl(0.022, 0.022, 1.12, 6, deskX - 0.46, shedFloorTop + 1.69, midWz + barOff, mats.agedBrass);
        }
        addShedCyl(0.07, 0.1, 0.32, 8, deskX - 0.05, shedFloorTop + 1.3, midWz + 0.35, mats.agedBrass);
        addShedBox(0.18, 0.12, 0.28, deskX - 0.05, shedFloorTop + 1.5, midWz + 0.35, mats.gownEmerald);
        addShedBox(0.12, 0.07, 0.2, deskX - 0.05, shedFloorTop + 1.42, midWz + 0.35, pierWarmLampMat);
      }
    }
    // Framed White Star Line gilt plaque mounted on East wall behind each counter
    addShedBox(0.1, 1.52, 5.4, shedMaxX - shedWT - 0.08, shedFloorTop + 3.65, deskZ, mats.agedBrass);
    const wallPlaque = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(5.1, 1.28)), pierSignMat);
    wallPlaque.position.set(shedMaxX - shedWT - 0.15, shedFloorTop + 3.65, deskZ);
    wallPlaque.rotation.y = -Math.PI * 0.5;
    pierGroup.add(wallPlaque);
    colliders.push({
      minX: deskX - 0.72,
      maxX: deskX + 0.72,
      minZ: deskZ - deskLen * 0.5 - 0.1,
      maxZ: deskZ + deskLen * 0.5 + 0.1,
      minY: PIER_DECK_Y,
      maxY: shedFloorTop + 2.4,
    });
  }

  // Plush Crimson Velvet & Carved Mahogany Edwardian Waiting Benches + Potted Palms along East Promenade!
  for (const benchZ of [118.8, 143.0, 171.0, 181.2]) {
    const bxBench = 19.95;
    const bLen = 4.6;
    addShedBox(0.86, 0.42, bLen, bxBench, shedFloorTop + 0.21, benchZ, mats.mahoganyWood);
    addShedBox(0.76, 0.15, bLen - 0.16, bxBench - 0.04, shedFloorTop + 0.49, benchZ, mats.velvetCrimson);
    addShedBox(0.18, 0.72, bLen, bxBench + 0.34, shedFloorTop + 0.84, benchZ, mats.mahoganyWood);
    addShedBox(0.12, 0.56, bLen - 0.2, bxBench + 0.22, shedFloorTop + 0.84, benchZ, mats.velvetCrimson);
    for (const armZ of [-bLen * 0.5 + 0.08, 0, bLen * 0.5 - 0.08]) {
      addShedBox(0.82, 0.3, 0.12, bxBench - 0.02, shedFloorTop + 0.65, benchZ + armZ, mats.agedBrass);
    }
    colliders.push({
      minX: bxBench - 0.52,
      maxX: bxBench + 0.52,
      minZ: benchZ - bLen * 0.5 - 0.08,
      maxZ: benchZ + bLen * 0.5 + 0.08,
      minY: PIER_DECK_Y,
      maxY: shedFloorTop + 1.3,
    });
    // Flanking marble urns & potted palms
    for (const pzPalm of [benchZ - bLen * 0.5 - 0.85, benchZ + bLen * 0.5 + 0.85]) {
      if (pzPalm < shedMinZ + 1.4 || pzPalm > shedMaxZ - 1.4) continue;
      addShedCyl(0.38, 0.28, 0.64, 8, 20.1, shedFloorTop + 0.32, pzPalm, mats.romanTravertine);
      addShedCyl(0.09, 0.12, 1.15, 6, 20.1, shedFloorTop + 1.18, pzPalm, mats.mahoganyWood);
      for (let fi = 0; fi < 5; fi++) {
        const a = (fi / 5) * Math.PI * 2;
        addShedBox(
          0.26,
          0.07,
          0.98,
          20.1 + Math.sin(a) * 0.38,
          shedFloorTop + 1.72,
          pzPalm + Math.cos(a) * 0.38,
          mats.cypressFoliage,
          0.34,
          a,
          0
        );
      }
    }
  }

  // Brass Velvet-Rope Queue Stanchions framing the North Entry & First-Class Baggage Trunk Trolley at z = 176.5
  for (const qz of [118.5, 121.5, 124.5, 146.5, 149.5, 152.5]) {
    addShedCyl(0.13, 0.17, 0.07, 8, 18.2, shedFloorTop + 0.035, qz, mats.agedBrass);
    addShedCyl(0.032, 0.032, 0.88, 6, 18.2, shedFloorTop + 0.48, qz, mats.agedBrass);
    if (qz === 118.5 || qz === 121.5 || qz === 146.5 || qz === 149.5) {
      addShedBox(0.05, 0.05, 2.9, 18.2, shedFloorTop + 0.74, qz + 1.5, mats.velvetCrimson);
    }
  }
  // Stacked First-Class Steamer Trunks & Brass Baggage Cart near South-East Bay
  addShedBox(1.3, 0.12, 2.3, 19.8, shedFloorTop + 0.2, 176.4, mats.mahoganyWood);
  addShedBox(1.18, 0.78, 0.92, 19.8, shedFloorTop + 0.65, 175.9, mats.mahoganyWood);
  addShedBox(1.06, 0.64, 0.84, 19.8, shedFloorTop + 0.58, 176.9, mats.carInteriorLeather);
  addShedBox(0.92, 0.5, 0.72, 19.8, shedFloorTop + 1.28, 175.95, mats.crateWood);
  colliders.push({
    minX: 19.05,
    maxX: 20.55,
    minZ: 175.15,
    maxZ: 177.65,
    minY: PIER_DECK_Y,
    maxY: shedFloorTop + 1.8,
  });

  // 5 Ornate Tiered Brass & Crystal Edwardian Chandeliers (shore-powered warm atmospheric lighting!)
  for (let ci = 0; ci < westBayZs.length; ci++) {
    const chZ = westBayZs[ci];
    const chY = PIER_DECK_Y + 6.15;
    addShedCyl(0.04, 0.04, 1.85, 6, shedX, PIER_DECK_Y + 7.05, chZ, mats.agedBrass);
    addShedCyl(0.88, 0.78, 0.13, 12, shedX, chY, chZ, mats.agedBrass);
    addShedCyl(0.48, 0.36, 0.22, 10, shedX, chY - 0.2, chZ, mats.chandelierCrystal);
    for (let gi = 0; gi < 6; gi++) {
      const ang = (gi / 6) * Math.PI * 2;
      addShedCyl(
        0.08,
        0.08,
        0.15,
        6,
        shedX + Math.cos(ang) * 0.8,
        chY + 0.09,
        chZ + Math.sin(ang) * 0.8,
        pierWarmLampMat
      );
    }
    lightAnchors.push({
      worldPos: new THREE.Vector3(shedX, chY - 0.25, chZ),
      color: 0xffd38a,
      baseIntensity: 13,
      distance: 20,
      decay: 1.75,
      phase: ci * 1.3 + 0.4,
      isUnderground: false,
      isShoreLight: true,
    });
  }

  // Bake all Pier 54 Boarding Hall geometry by material for ultra-low draw calls!
  const bakedShedParts = bakeGroupToParts(shedBakeGroup, (g) => regGeo(g));
  for (let i = 0; i < shedTmpGeos.length; i++) shedTmpGeos[i].dispose();
  for (let i = 0; i < bakedShedParts.length; i++) {
    const m = new THREE.Mesh(bakedShedParts[i].geo, bakedShedParts[i].mat);
    m.receiveShadow = true;
    pierGroup.add(m);
  }

  const shedCornice = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(shedW + 0.5, 0.5, shedD + 0.5)),
    pierLimestoneMat
  );
  shedCornice.position.set(shedX, PIER_DECK_Y + shedH + 0.25, shedZ);
  pierGroup.add(shedCornice);
  pushBoxOccluder(
    surfaceOccluders,
    true,
    shedX,
    PIER_DECK_Y + shedH + 0.25,
    shedZ,
    (shedW + 0.5) * 0.5,
    0.25,
    (shedD + 0.5) * 0.5
  );

  const shedRoofLower = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(shedW + 0.2, 2.2, shedD - 1.2)),
    pierIronMat
  );
  shedRoofLower.position.set(shedX, PIER_DECK_Y + shedH + 1.5, shedZ);
  const shedClerestory = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(4.4, 1.8, shedD - 4.0)),
    pierWarmLampMat
  );
  shedClerestory.position.set(shedX, PIER_DECK_Y + shedH + 3.1, shedZ);
  const shedRoofCap = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(4.9, 0.55, shedD - 3.6)),
    mats.verdigrisCopper
  );
  shedRoofCap.position.set(shedX, PIER_DECK_Y + shedH + 4.15, shedZ);
  pierGroup.add(shedRoofLower, shedClerestory, shedRoofCap);
  pushBoxOccluder(
    surfaceOccluders,
    true,
    shedX,
    PIER_DECK_Y + shedH + 3.1,
    shedZ,
    2.2,
    0.9,
    (shedD - 4.0) * 0.5
  );
  pushBoxOccluder(
    surfaceOccluders,
    true,
    shedX,
    PIER_DECK_Y + shedH + 4.15,
    shedZ,
    2.45,
    0.275,
    (shedD - 3.6) * 0.5
  );

  const northSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(7.6, 1.9)), pierSignMat);
  northSign.position.set(shedX, PIER_DECK_Y + 6.8, shedZ - shedD * 0.5 - 0.08);
  northSign.rotation.y = Math.PI;
  const westSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(10.0, 2.4)), pierSignMat);
  westSign.position.set(shedX - shedW * 0.5 - 0.14, PIER_DECK_Y + 6.9, 136);
  westSign.rotation.y = -Math.PI * 0.5;
  pierGroup.add(northSign, westSign);

  // Upper roof/clerestory collider + gabled shed roof prism caster
  colliders.push({
    minX: shedX - shedW * 0.5 - 0.2,
    maxX: shedX + shedW * 0.5 + 0.2,
    minZ: shedZ - shedD * 0.5 - 0.2,
    maxZ: shedZ + shedD * 0.5 + 0.2,
    minY: PIER_DECK_Y + shedH - 0.4,
    maxY: PIER_DECK_Y + shedH + 4.5,
  });
  const gableTemplate = createTriangularPrismOccluderTemplate();
  pushTemplateOccluder(
    gableTemplate,
    surfaceOccluders,
    true,
    shedX,
    PIER_DECK_Y + shedH + 1.8,
    shedZ,
    shedW + 0.2,
    2.7,
    shedD - 1.2
  );
  skyObstacles.push({
    minX: shedX - shedW * 0.5 - 2,
    maxX: shedX + shedW * 0.5 + 2,
    minZ: shedZ - shedD * 0.5 - 2,
    maxZ: shedZ + shedD * 0.5 + 2,
    minY: 0,
    maxY: PIER_DECK_Y + shedH + 6,
  });

  // Bollards
  const bollardBaseGeo = regGeo(new THREE.BoxGeometry(0.76, 0.16, 1.25));
  const bollardHornGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.55, 10));
  const bollardHornTemplate = createClosedPrismOccluderTemplate(0.18, 0.22, 0.55, 8);
  const bollardZs = [118, 140, 168, 198, 240, 258, 290, 322, 354, 384];
  for (const bz of bollardZs) {
    const bBase = new THREE.Mesh(bollardBaseGeo, pierIronMat);
    bBase.position.set(4.95, PIER_DECK_Y + 0.08, bz);
    const h1 = new THREE.Mesh(bollardHornGeo, pierIronMat);
    h1.position.set(4.95, PIER_DECK_Y + 0.36, bz - 0.28);
    const h2 = new THREE.Mesh(bollardHornGeo, pierIronMat);
    h2.position.set(4.95, PIER_DECK_Y + 0.36, bz + 0.28);
    pierGroup.add(bBase, h1, h2);
    pushBoxOccluder(surfaceOccluders, true, 4.95, PIER_DECK_Y + 0.08, bz, 0.38, 0.08, 0.625);
    pushTemplateOccluder(bollardHornTemplate, surfaceOccluders, true, 4.95, PIER_DECK_Y + 0.36, bz - 0.28);
    pushTemplateOccluder(bollardHornTemplate, surfaceOccluders, true, 4.95, PIER_DECK_Y + 0.36, bz + 0.28);
  }

  // Maritime Lamp Standards down Pier 54
  const lampPostGeo = regGeo(new THREE.CylinderGeometry(0.08, 0.14, 4.2, 8));
  const lampPostTemplate = createClosedPrismOccluderTemplate(0.08, 0.14, 4.2, 8);
  const lampGlobeGeo = regGeo(new THREE.SphereGeometry(0.28, 10, 8));
  const lampZs = [114, 152, 190, 228, 266, 304, 342, 382];
  const shoreLightSpecs: Array<{
    id: string;
    x: number;
    y: number;
    z: number;
    dx: number;
    dy: number;
    dz: number;
    innerDeg: number;
    outerDeg: number;
    range: number;
    color: number;
    intensity: number;
    skipSamePole?: boolean;
  }> = [];

  for (let i = 0; i < lampZs.length; i++) {
    const lz = lampZs[i];
    const lx = lz <= 236 ? 11.6 : 19.6;
    const pole = new THREE.Mesh(lampPostGeo, pierIronMat);
    pole.position.set(lx, PIER_DECK_Y + 2.1, lz);
    const globe = new THREE.Mesh(lampGlobeGeo, pierWarmLampMat);
    globe.position.set(lx, PIER_DECK_Y + 4.35, lz);
    pierGroup.add(pole, globe);
    pushTemplateOccluder(lampPostTemplate, surfaceOccluders, true, lx, PIER_DECK_Y + 2.1, lz);
    lightAnchors.push({
      worldPos: new THREE.Vector3(lx, PIER_DECK_Y + 4.3, lz),
      color: 0xffc670,
      baseIntensity: 24,
      distance: 32,
      decay: 1.55,
      phase: i * 1.1,
      isUnderground: false,
      hasConeShadow: true,
      isShoreLight: true,
    });
    shoreLightSpecs.push({
      id: `pier_lamp_${i}`,
      x: lx,
      y: PIER_DECK_Y + 4.3,
      z: lz,
      dx: 0,
      dy: -1,
      dz: 0,
      innerDeg: 72,
      outerDeg: 152,
      range: 32,
      color: 0xffc670,
      intensity: 0.13,
      skipSamePole: true,
    });
  }

  // Stacked steamer trunks & cargo crates beside Pier Shed (shifted clear of x=4..7.2 boarding ramp corridor & open shed portals!)
  const cratePositions: Array<[number, number, number, number, number, number]> = [
    [11.4, 126, 1.3, 0.9, 1.0, 0.2],
    [11.3, 127.4, 1.1, 0.8, 0.85, -0.35],
    [11.5, 157.5, 1.5, 1.0, 1.1, 0.15],
    [11.2, 204, 1.4, 0.85, 0.95, 0.4],
    [11.5, 205.5, 1.1, 0.7, 0.8, -0.2],
    [18.8, 212, 1.8, 1.2, 1.3, 0.1],
    [18.4, 298, 1.6, 1.1, 1.2, -0.25],
  ];
  for (const [cx, cz, w, h, d, ry] of cratePositions) {
    const crate = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w, h, d)), mats.mahoganyWood);
    crate.position.set(cx, PIER_DECK_Y + h * 0.5, cz);
    crate.rotation.y = ry;
    pierGroup.add(crate);
    pushBoxOccluder(surfaceOccluders, true, cx, PIER_DECK_Y + h * 0.5, cz, w * 0.5, h * 0.5, d * 0.5, 0, ry, 0);
    colliders.push({
      minX: cx - w * 0.55,
      maxX: cx + w * 0.55,
      minZ: cz - d * 0.55,
      maxZ: cz + d * 0.55,
      minY: -0.2,
      maxY: PIER_DECK_Y + h + 0.2,
    });
  }

  // Floating fender camels
  for (const fz of [165, 205, 250, 295, 335]) {
    const camel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.15, 0.85, 14.0)), creosotePileMat);
    camel.position.set(2.85, WATER_LEVEL_Y + 0.12, fz);
    pierGroup.add(camel);
    pushBoxOccluder(surfaceOccluders, true, 2.85, WATER_LEVEL_Y + 0.12, fz, 0.575, 0.425, 7.0);
  }

  // =========================================================================
  // 3. RMS TITANIC EXTERIOR HULL (Fixed Outward Winding + Clean Portal Bays!)
  // =========================================================================
  const shipGroup = new THREE.Group();
  shipGroup.position.set(TITANIC_CENTER_X, 0, TITANIC_CENTER_Z);
  rootGroup.add(shipGroup);

  const uniformStations = (count: number): number[] => {
    const arr: number[] = [];
    for (let i = 0; i <= count; i++) {
      arr.push(THREE.MathUtils.lerp(-TITANIC_HALF_LEN, TITANIC_HALF_LEN, i / count));
    }
    return arr;
  };

  // Lower oxide-red anti-fouling hull (y = -5.6 .. -1.35)
  const redStations = uniformStations(54);
  const redHullGeo = regGeo(
    buildLoftedHullSection(redStations, () => [-5.6, -4.9, -4.1, -3.2, -2.3, -1.35])
  );
  const redHullMesh = new THREE.Mesh(redHullGeo, hullRedMat);
  shipGroup.add(redHullMesh);

  // Upper black riveted hull plating with exact station stops at Portal Bays (-59.5..-56.5 and -19.5..-16.5)
  // AND Interior Span (-62.5 .. +4.0) so interior doorways & Atrium skylight cut cleanly!
  const blackStationsSet = new Set<number>([
    -134, -128, -122, -116, -110, -104, -98, -93, -88, -83, -78, -73, -67,
    -62.5, -59.5, -56.5, -50, -44, -38, -32, -29, -24, -19.5, -16.5, -13, -8, -2, 4,
    12, 22, 34, 46, 58, 66, 74, 81, 88, 95, 102, 108, 114, 120, 126, 130, 134,
  ]);
  const blackStations = Array.from(blackStationsSet).sort((a, b) => a - b);

  const blackHullGeo = regGeo(
    buildLoftedHullSection(
      blackStations,
      (s) => {
        const top = hullDeckTopY(s);
        // Clamp intermediate deck stops monotonically inside [-1.35, top]
        const dBot = Math.min(D_DECK_Y, top - 0.6);
        const dTop = Math.min(6.75, top - 0.3);
        const m1 = 1.0;
        const m2 = Math.min(8.8, top - 0.15);
        return [-1.35, m1, dBot, dTop, m2, top];
      },
      (sMid, yMid, side) => {
        // Cut clean Starboard Shell Doors into D-Deck (y = 3.25..6.75) at Forward (-58) & Aft (-18) gangways
        if (side === 1 && yMid > D_DECK_Y + 0.05 && yMid < 6.7) {
          if ((sMid > -59.5 && sMid < -56.5) || (sMid > -19.5 && sMid < -16.5)) {
            return true;
          }
        }
        // Leave hull deck top open above Interior Hall (-62.5 .. +4.0) so Atrium well & framed C/B/A decks handle roofing cleanly
        if (side === 0 && yMid > 10.0 && sMid > -62.5 && sMid < 4.0) {
          return true;
        }
        return false;
      }
    )
  );
  const blackHullMesh = new THREE.Mesh(blackHullGeo, hullBlackMat);
  shipGroup.add(blackHullMesh);

  // Gold sheer strake pinstripe ribbon along starboard & port sides
  for (const side of [-1, 1]) {
    const sheerPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const s = THREE.MathUtils.lerp(-133.2, 133.2, i / 40);
      const y = hullDeckTopY(s) - 0.38;
      const x = side * (hullHalfBeamAt(s, y) + 0.09);
      sheerPts.push(new THREE.Vector3(x, y, s));
    }
    const sheerCurve = new THREE.CatmullRomCurve3(sheerPts);
    const sheerGeo = regGeo(new THREE.TubeGeometry(sheerCurve, 64, 0.09, 6, false));
    shipGroup.add(new THREE.Mesh(sheerGeo, shipGoldMat));
  }

  // Gilded "TITANIC" Bow & Stern Nameplates
  const bowTex = regTex(buildNameplateTexture('TITANIC'));
  const bowPlateMat = regMat(
    new THREE.MeshStandardMaterial({
      map: bowTex,
      emissiveMap: bowTex,
      emissive: 0xc99c48,
      emissiveIntensity: 0.42,
      roughness: 0.45,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  const sternTex = regTex(buildNameplateTexture('TITANIC', 'LIVERPOOL'));
  const sternPlateMat = regMat(
    new THREE.MeshStandardMaterial({
      map: sternTex,
      emissiveMap: sternTex,
      emissive: 0xc99c48,
      emissiveIntensity: 0.42,
      roughness: 0.45,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );

  const buildBowNameplateGeo = (
    side: -1 | 1,
    sStart: number,
    sEnd: number,
    yBot: number,
    yTop: number
  ): THREE.BufferGeometry => {
    const segS = 10;
    const segY = 2;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let iy = 0; iy <= segY; iy++) {
      const v = iy / segY;
      const y = THREE.MathUtils.lerp(yBot, yTop, v);
      for (let is = 0; is <= segS; is++) {
        const u = is / segS;
        const s =
          side > 0
            ? THREE.MathUtils.lerp(sEnd, sStart, u)
            : THREE.MathUtils.lerp(sStart, sEnd, u);
        const xb = hullHalfBeamAt(s, y);
        const dx = hullHalfBeamAt(s + 0.5, y) - hullHalfBeamAt(s - 0.5, y);
        const len = Math.hypot(1.0, dx);
        const nx = side / len;
        const nz = -dx / len;
        positions.push(side * xb + nx * 0.14, y, s + nz * 0.14);
        uvs.push(u, v);
      }
    }
    const stride = segS + 1;
    for (let iy = 0; iy < segY; iy++) {
      for (let is = 0; is < segS; is++) {
        const a = iy * stride + is;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  for (const side of [-1, 1] as const) {
    const plate = new THREE.Mesh(
      regGeo(buildBowNameplateGeo(side, -123.3, -115.7, 10.0, 11.8)),
      bowPlateMat
    );
    shipGroup.add(plate);
  }
  const sternPlate = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(3.8, 0.95)), sternPlateMat);
  sternPlate.position.set(0, 11.35, 134.18);
  shipGroup.add(sternPlate);

  // Twin bower anchors & forecastle anchor crane
  for (const side of [-1, 1]) {
    const sAnc = -124.5;
    const yAnc = 9.4;
    const xAnc = side * (hullHalfBeamAt(sAnc, yAnc) + 0.2);
    const flukes = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.45, 2.2, 1.35)), pierIronMat);
    flukes.position.set(xAnc, yAnc, sAnc);
    flukes.rotation.z = side * 0.18;
    shipGroup.add(flukes);
  }
  const anchorCraneMast = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.16, 0.2, 4.6, 8)),
    pierIronMat
  );
  anchorCraneMast.position.set(0, 16.0, -124);
  const anchorCraneBoom = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(0.24, 0.24, 5.2)),
    pierIronMat
  );
  anchorCraneBoom.position.set(0, 17.8, -126.2);
  anchorCraneBoom.rotation.x = 0.28;
  shipGroup.add(anchorCraneMast, anchorCraneBoom);

  // Conforming Sheer-Matched Teak Plank Weather Decks + Walkable Bow/Stern Transitions
  const teakFore = new THREE.Mesh(
    regGeo(buildConformingDeckGeo(-130, -93.5, 10, 0.45, 0.12, 0.22)),
    shipTeakMat
  );
  const teakWellF = new THREE.Mesh(
    regGeo(buildConformingDeckGeo(-92.5, -67.5, 8, 0.45, 0.12, 0.22)),
    shipTeakMat
  );
  // Short 1m transition step slab between Forward Well Deck (-92.5) and Forecastle (-93.5)
  const foreStepTop = hullDeckTopY(-93.5) + 0.12;
  const wellFTop = hullDeckTopY(-92.5) + 0.12;
  const foreStepRamp = new THREE.Mesh(regGeo(new THREE.BoxGeometry(5.2, 0.22, 1.3)), shipTeakMat);
  foreStepRamp.position.set(0, (foreStepTop + wellFTop) * 0.5 - 0.11, -93.0);
  foreStepRamp.rotation.x = Math.atan2(foreStepTop - wellFTop, 1.0);

  // Sloped transition ramp connecting B-Deck Fore Open Deck (s=-62, y=11.45) up to Forward Well Deck (s=-67.5, y=12.22)
  const wellFJoinY = hullDeckTopY(-67.5) + 0.12;
  const bForeRampLen = 5.5;
  const bForeRise = wellFJoinY - B_DECK_Y;
  const bForeRamp = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(22.6, 0.26, Math.hypot(bForeRampLen, bForeRise) + 0.1)),
    shipTeakMat
  );
  bForeRamp.position.set(0, (B_DECK_Y + wellFJoinY) * 0.5 - 0.13, -64.75);
  bForeRamp.rotation.x = Math.atan2(bForeRise, bForeRampLen);

  // Aft Main Weather Deck (s = +64 .. +81.5) + Transition Ramp from B-Deck Aft (s = +59.5, y=11.45)
  const aftJoinY = hullDeckTopY(64.0) + 0.12;
  const bAftRampLen = 4.5;
  const bAftRise = aftJoinY - B_DECK_Y;
  const bAftRamp = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(22.6, 0.26, Math.hypot(bAftRampLen, bAftRise) + 0.1)),
    shipTeakMat
  );
  bAftRamp.position.set(0, (B_DECK_Y + aftJoinY) * 0.5 - 0.13, 61.75);
  bAftRamp.rotation.x = -Math.atan2(bAftRise, bAftRampLen);
  const teakWellMidA = new THREE.Mesh(
    regGeo(buildConformingDeckGeo(64.0, 81.5, 6, 0.45, 0.12, 0.22)),
    shipTeakMat
  );
  const teakWellA = new THREE.Mesh(
    regGeo(buildConformingDeckGeo(81.5, 105.5, 8, 0.45, 0.12, 0.22)),
    shipTeakMat
  );
  const wellATop = hullDeckTopY(105.5) + 0.12;
  const poopTop = hullDeckTopY(106.5) + 0.12;
  const poopStepRamp = new THREE.Mesh(regGeo(new THREE.BoxGeometry(5.2, 0.22, 1.3)), shipTeakMat);
  poopStepRamp.position.set(0, (wellATop + poopTop) * 0.5 - 0.11, 106.0);
  poopStepRamp.rotation.x = -Math.atan2(poopTop - wellATop, 1.0);
  const teakPoop = new THREE.Mesh(
    regGeo(buildConformingDeckGeo(106.5, 130, 8, 0.45, 0.12, 0.22)),
    shipTeakMat
  );
  shipGroup.add(
    teakFore,
    teakWellF,
    foreStepRamp,
    bForeRamp,
    bAftRamp,
    teakWellMidA,
    teakWellA,
    poopStepRamp,
    teakPoop
  );

  // Cargo Hatches & Crane Booms (flush atop exact sheer deck heights, with player colliders)
  for (const hz of [-103, -82, -73, 88, 99]) {
    const dy = hullDeckTopY(hz) + 0.12;
    const hatch = new THREE.Mesh(regGeo(new THREE.BoxGeometry(6.2, 0.9, 5.6)), mats.mahoganyWood);
    hatch.position.set(0, dy + 0.45, hz);
    shipGroup.add(hatch);
    pushBoxOccluder(
      surfaceOccluders,
      true,
      TITANIC_CENTER_X,
      dy + 0.45,
      TITANIC_CENTER_Z + hz,
      3.1,
      0.45,
      2.8
    );
    colliders.push({
      minX: TITANIC_CENTER_X - 3.15,
      maxX: TITANIC_CENTER_X + 3.15,
      minZ: TITANIC_CENTER_Z + hz - 2.85,
      maxZ: TITANIC_CENTER_Z + hz + 2.85,
      minY: dy - 0.2,
      maxY: dy + 1.8,
    });
  }
  for (const [side, bz, dirZ] of [
    [-1, -67, -1],
    [1, -67, -1],
    [-1, 82, 1],
    [1, 82, 1],
  ] as Array<[number, number, number]>) {
    const cranePost = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.18, 0.22, 6.2, 8)),
      superstructureWhiteMat
    );
    cranePost.position.set(side * 9.2, 14.0, bz);
    const boom = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.1, 0.14, 9.2, 8)), shipTeakMat);
    boom.position.set(side * 8.2, 16.0, bz + dirZ * 3.6);
    boom.rotation.x = dirZ * -0.95;
    shipGroup.add(cranePost, boom);
    colliders.push({
      minX: TITANIC_CENTER_X + side * 9.2 - 0.45,
      maxX: TITANIC_CENTER_X + side * 9.2 + 0.45,
      minZ: TITANIC_CENTER_Z + bz - 0.45,
      maxZ: TITANIC_CENTER_Z + bz + 0.45,
      minY: 11.0,
      maxY: 17.5,
    });
  }

  // =========================================================================
  // 4. FRAMED SUPERSTRUCTURE DECKS (Trimmed for Stern Taper + Open Atrium Shaft!)
  // =========================================================================
  const addShipBox = (
    mat: THREE.Material,
    sx: number,
    y: number,
    s: number,
    w: number,
    h: number,
    d: number
  ): THREE.Mesh => {
    const boxGeo = new THREE.BoxGeometry(w, h, d);
    if (mat === superstructureWhiteMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 3.2, 3.2, sx, y, s);
    } else if (mat === interiorWallpaperMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 1.6, 1.6, sx, y, s);
    }
    const m = new THREE.Mesh(regGeo(boxGeo), mat);
    m.position.set(sx, y, s);
    shipGroup.add(m);
    return m;
  };

  const addShipCol = (
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    minY: number,
    maxY: number
  ) => {
    colliders.push({
      minX: TITANIC_CENTER_X + minX,
      maxX: TITANIC_CENTER_X + maxX,
      minZ: TITANIC_CENTER_Z + minZ,
      maxZ: TITANIC_CENTER_Z + maxZ,
      minY,
      maxY,
    });
  };

  // Helper: Builds individual crisp framed exterior cabin windows along deckhouse walls (zero Z-fighting)
  const addExteriorWindowRow = (
    wallX: number,
    yMid: number,
    sStart: number,
    sEnd: number,
    step: number,
    winW: number,
    winH: number,
    lit: boolean,
    outDirX: -1 | 1
  ) => {
    const glassMat = lit ? shipWarmWindowMat : shipDarkPaneMat;
    for (let sz = sStart; sz <= sEnd; sz += step) {
      addShipBox(interiorOakMat, wallX + outDirX * 0.03, yMid, sz, 0.06, winH + 0.16, winW + 0.16);
      addShipBox(glassMat, wallX + outDirX * 0.07, yMid, sz, 0.04, winH, winW);
      addShipBox(superstructureWhiteMat, wallX + outDirX * 0.095, yMid, sz, 0.03, winH + 0.02, 0.06);
      addShipBox(superstructureWhiteMat, wallX + outDirX * 0.095, yMid + 0.16, sz, 0.03, 0.05, winW + 0.04);
    }
  };

  // Aft Solid Exterior Superstructure aft of Walkable Promenades (s = +8.0 .. +52.5 / +52.0)
  // Narrowed to sx in [-8.8, +8.8] (B-Deck) & [-9.2, +9.2] (A-Deck) and fitted cleanly below upper deck undersides
  addShipBox(superstructureWhiteMat, 0, B_DECK_Y + 3.635 * 0.5, 30.25, 17.6, 3.635, 44.5); // B-Deck aft house (11.45..15.085)
  addShipBox(superstructureWhiteMat, 0, A_DECK_Y + 3.705 * 0.5, 30.0, 18.4, 3.705, 44.0);  // A-Deck aft core (15.35..19.055)
  for (const side of [-1, 1] as const) {
    addExteriorWindowRow(side * 8.8, B_DECK_Y + 1.85, 10.5, 50.0, 3.4, 1.3, 1.35, true, side);
    addExteriorWindowRow(side * 9.2, A_DECK_Y + 1.85, 10.5, 49.5, 3.2, 1.5, 1.55, true, side);
  }
  // Aft A-Deck & B-Deck Verandah French Doors & Windows facing Spacious Aft Stern Overlooks (s = +52.0 / +52.5)
  for (const sxOff of [-5.2, 0, 5.2]) {
    addShipBox(interiorOakMat, sxOff, A_DECK_Y + 1.35, 52.05, 1.8, 2.5, 0.1);
    addShipBox(shipWarmWindowMat, sxOff, A_DECK_Y + 1.45, 52.12, 1.4, 2.0, 0.04);
    addShipBox(interiorOakMat, sxOff, B_DECK_Y + 1.35, 52.55, 1.8, 2.5, 0.1);
    addShipBox(shipWarmWindowMat, sxOff, B_DECK_Y + 1.45, 52.62, 1.4, 2.0, 0.04);
  }

  // Watertight hull-conformal outer teak margin strip builder (strictly inside curved bow/midship hull skin)
  const buildConformingMarginStripGeo = (
    sStations: number[],
    innerX: number,
    side: -1 | 1,
    yBot: number,
    yTop: number,
    hullInset: number
  ): THREE.BufferGeometry => {
    const n = sStations.length;
    const xL = new Array<number>(n);
    const xR = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const outer = Math.max(innerX + 0.08, hullHalfBeamAt(sStations[i], yTop) - hullInset);
      xL[i] = side < 0 ? -outer : innerX;
      xR[i] = side < 0 ? -innerX : outer;
    }
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const uvScale = 2.2;
    const pushQuad = (
      p0: [number, number, number],
      p1: [number, number, number],
      p2: [number, number, number],
      p3: [number, number, number],
      nx: number,
      ny: number,
      nz: number,
      u0: [number, number],
      u1: [number, number],
      u2: [number, number],
      u3: [number, number]
    ) => {
      const base = positions.length / 3;
      positions.push(...p0, ...p1, ...p2, ...p3);
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      uvs.push(...u0, ...u1, ...u2, ...u3);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (let i = 0; i < n - 1; i++) {
      const s0 = sStations[i];
      const s1 = sStations[i + 1];
      const l0 = xL[i];
      const r0 = xR[i];
      const l1 = xL[i + 1];
      const r1 = xR[i + 1];
      // Top (+Y)
      pushQuad([l0, yTop, s0], [l1, yTop, s1], [r1, yTop, s1], [r0, yTop, s0], 0, 1, 0, [l0 / uvScale, s0 / uvScale], [l1 / uvScale, s1 / uvScale], [r1 / uvScale, s1 / uvScale], [r0 / uvScale, s0 / uvScale]);
      // Bottom (-Y)
      pushQuad([l0, yBot, s0], [r0, yBot, s0], [r1, yBot, s1], [l1, yBot, s1], 0, -1, 0, [l0 / uvScale, s0 / uvScale], [r0 / uvScale, s0 / uvScale], [r1 / uvScale, s1 / uvScale], [l1 / uvScale, s1 / uvScale]);
      // Left (-X)
      pushQuad([l0, yTop, s0], [l0, yBot, s0], [l1, yBot, s1], [l1, yTop, s1], -1, 0, 0, [s0 / uvScale, yTop / uvScale], [s0 / uvScale, yBot / uvScale], [s1 / uvScale, yBot / uvScale], [s1 / uvScale, yTop / uvScale]);
      // Right (+X)
      pushQuad([r0, yTop, s0], [r1, yTop, s1], [r1, yBot, s1], [r0, yBot, s0], 1, 0, 0, [s0 / uvScale, yTop / uvScale], [s1 / uvScale, yTop / uvScale], [s1 / uvScale, yBot / uvScale], [s0 / uvScale, yBot / uvScale]);
    }
    pushQuad([xL[0], yTop, sStations[0]], [xR[0], yTop, sStations[0]], [xR[0], yBot, sStations[0]], [xL[0], yBot, sStations[0]], 0, 0, -1, [xL[0] / uvScale, yTop / uvScale], [xR[0] / uvScale, yTop / uvScale], [xR[0] / uvScale, yBot / uvScale], [xL[0] / uvScale, yBot / uvScale]);
    const last = n - 1;
    pushQuad([xL[last], yTop, sStations[last]], [xL[last], yBot, sStations[last]], [xR[last], yBot, sStations[last]], [xR[last], yTop, sStations[last]], 0, 0, 1, [xL[last] / uvScale, yTop / uvScale], [xL[last] / uvScale, yBot / uvScale], [xR[last] / uvScale, yBot / uvScale], [xR[last] / uvScale, yTop / uvScale]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  };

  // B-Deck & A-Deck Walkable Exterior Promenade Teak Floors (Zero overlap with Boat Deck or Interiors!)
  // Fore B-Deck Open Promenade (s = -61.99 .. -44.01, sx = -12.0 .. +12.0)
  addShipBox(shipTeakMat, 0, B_DECK_Y - 0.13, -53.0, 24.0, 0.26, 17.98);
  // Conforming Hull-Margin Teak Strips (s in [-62.0..+4.0], strictly inside hull curve and zero overlap with B-Deck wall/promenade edges)
  for (const side of [-1, 1] as const) {
    shipGroup.add(
      new THREE.Mesh(
        regGeo(buildConformingMarginStripGeo([-62.0, -58.0, -54.0, -50.0, -44.01], 12.01, side, B_DECK_Y - 0.26, B_DECK_Y, 0.08)),
        shipTeakMat
      ),
      new THREE.Mesh(
        regGeo(buildConformingMarginStripGeo([-43.99, 1.99], 11.91, side, B_DECK_Y - 0.26, B_DECK_Y, 0.08)),
        shipTeakMat
      ),
      new THREE.Mesh(
        regGeo(buildConformingMarginStripGeo([2.01, 4.0], 12.01, side, B_DECK_Y - 0.26, B_DECK_Y, 0.08)),
        shipTeakMat
      )
    );
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 12.85, B_DECK_Y - 0.17, TITANIC_CENTER_Z - 29.25, 1.25, 0.17, 33.25);
  }
  // Starboard C-Deck Ceiling Soffits strictly inside Starboard Wall (+13.36) and dropped cleanly below B-Deck teak (y = 11.06..11.16)
  for (const [czSeg, cdSeg] of [
    [-52.975, 17.85],
    [-21.0, 45.9],
    [2.975, 1.85],
  ] as Array<[number, number]>) {
    addShipBox(interiorWallCreamMat, 12.68, B_DECK_Y - 0.34, czSeg, 1.32, 0.10, cdSeg);
  }
  // B-Deck Fore Promenade Ceiling Soffit covering C-Deck Forward Cabin Wing (s = -61.90 .. -44.05, y = 11.06..11.16)
  addShipBox(interiorWallCreamMat, 0, B_DECK_Y - 0.34, -52.975, 23.80, 0.10, 17.85);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, B_DECK_Y - 0.17, TITANIC_CENTER_Z - 53.0, 12.0, 0.17, 9.0);

  // Aft B-Deck Cross-Hall (s = +2.01 .. +7.99) + Wide Port/Stbd Promenades + Stern Terrace
  addShipBox(shipTeakMat, 0, B_DECK_Y - 0.13, 5.0, 24.0, 0.26, 5.98);
  addShipBox(shipTeakMat, -10.405, B_DECK_Y - 0.13, 33.75, 3.19, 0.26, 51.48);
  addShipBox(shipTeakMat, 10.405, B_DECK_Y - 0.13, 33.75, 3.19, 0.26, 51.48);
  addShipBox(shipTeakMat, 0, B_DECK_Y - 0.13, 56.0, 17.58, 0.26, 6.98);

  // Fore A-Deck Observation Promenade (s = -56.0 .. -39.01, sx = -11.9 .. +11.9)
  addShipBox(shipTeakMat, 0, A_DECK_Y - 0.13, -47.505, 23.8, 0.26, 16.99);
  // Shadow caster for Fore A-Deck Observation Promenade overhang under Bridge (s = -56.0 .. -44.0)
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, A_DECK_Y - 0.13, TITANIC_CENTER_Z - 50.0, 11.9, 0.13, 6.0);
  // Interior Cream Ceiling Soffit & Occluder under A-Deck Fore above B-Deck Fore Lounge (s = -43.82 .. -39.18, y = 14.97..15.07)
  addShipBox(interiorWallCreamMat, 0, A_DECK_Y - 0.33, -41.5, 23.10, 0.10, 4.64);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, A_DECK_Y - 0.17, TITANIC_CENTER_Z - 41.5, 11.6, 0.17, 2.5);
  // Port & Starboard A-Deck Covered Promenades:
  // Flanking A-Deck Interior (-38.99..-5.01): [-11.9,-10.21] & [10.21,11.9]
  addShipBox(shipTeakMat, -11.055, A_DECK_Y - 0.13, -22.0, 1.69, 0.26, 33.98);
  addShipBox(shipTeakMat, 11.055, A_DECK_Y - 0.13, -22.0, 1.69, 0.26, 33.98);
  for (const side of [-1, 1] as const) {
    addShipBox(interiorWallCreamMat, side * 10.92, A_DECK_Y - 0.33, -22.0, 1.32, 0.10, 33.90);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 11.05, A_DECK_Y - 0.17, TITANIC_CENTER_Z - 22.0, 0.85, 0.17, 17.0);
  }
  // Aft Cross-Verandah (s = -4.99 .. +7.99, full width 23.8m)
  addShipBox(shipTeakMat, 0, A_DECK_Y - 0.13, 1.5, 23.8, 0.26, 12.98);
  // Interior Cream Ceiling Soffit & Occluder under A-Deck Aft above B-Deck Café Parisien (s = -4.82 .. +1.82)
  addShipBox(interiorWallCreamMat, 0, A_DECK_Y - 0.33, -1.5, 23.10, 0.10, 6.64);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, A_DECK_Y - 0.17, TITANIC_CENTER_Z - 1.5, 11.6, 0.17, 3.5);
  // Exterior A-Deck Aft Cross-Verandah (s = +2.0 .. +8.0) overhang shadow caster above B-Deck Aft Cross-Hall
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, A_DECK_Y - 0.13, TITANIC_CENTER_Z + 5.0, 11.9, 0.13, 3.0);
  // Wide Port/Stbd Aft Covered Promenades (s = +8.01 .. +51.99, 2.7m wide each)
  addShipBox(shipTeakMat, -10.55, A_DECK_Y - 0.13, 30.0, 2.7, 0.26, 43.98);
  addShipBox(shipTeakMat, 10.55, A_DECK_Y - 0.13, 30.0, 2.7, 0.26, 43.98);
  for (const side of [-1, 1] as const) {
    pushBoxOccluder(surfaceOccluders, true, TITANIC_CENTER_X + side * 10.55, A_DECK_Y - 0.13, TITANIC_CENTER_Z + 30.0, 1.35, 0.13, 22.0);
  }
  // Spacious Aft Verandah Stern Overlook (s = +52.01 .. +59.50, 7.49m deep)
  addShipBox(shipTeakMat, 0, A_DECK_Y - 0.13, 55.755, 23.8, 0.26, 7.49);
  pushBoxOccluder(surfaceOccluders, true, TITANIC_CENTER_X, A_DECK_Y - 0.13, TITANIC_CENTER_Z + 55.75, 11.9, 0.13, 3.75);

  // Boat Deck Teak Deck (y = 19.06 .. 19.40)
  // NOTE: Keep Flights 4L (sx:-6.8..-4.2) & 4R (sx:+4.2..+6.8) over s in [-27.2,-18.0] COMPLETELY OPEN overhead!
  // Left Wing Boat Deck (sx: -11.9 .. -7.405, s: -56 .. +58)
  addShipBox(shipTeakMat, -9.6525, BOAT_DECK_Y - 0.17, 1, 4.495, 0.34, 114);
  // Right Wing Boat Deck (sx: +7.405 .. +11.9, s: -56 .. +58)
  addShipBox(shipTeakMat, 9.6525, BOAT_DECK_Y - 0.17, 1, 4.495, 0.34, 114);
  // Fore Boat Deck under Bridge (sx: -7.395 .. +7.395, s: -56 .. -27.21)
  addShipBox(shipTeakMat, 0, BOAT_DECK_Y - 0.17, -41.605, 14.79, 0.34, 28.79);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, BOAT_DECK_Y - 0.17, TITANIC_CENTER_Z - 41.6, 7.4, 0.17, 14.4);
  // Mid & Aft Boat Deck aft of Vestibule & Stairs 4L/4R (sx: -7.395 .. +7.395, s: -17.99 .. +58.0)
  addShipBox(shipTeakMat, 0, BOAT_DECK_Y - 0.17, 20.005, 14.79, 0.34, 75.99);
  // Narrow Outer Strips flanking Stairwells 4L/4R (sx in [-7.395,-6.81] & [6.81,7.395], s in [-27.19,-18.01])
  addShipBox(shipTeakMat, -7.1025, BOAT_DECK_Y - 0.17, -22.6, 0.585, 0.34, 9.18);
  addShipBox(shipTeakMat, 7.1025, BOAT_DECK_Y - 0.17, -22.6, 0.585, 0.34, 9.18);

  // A-Deck Interior & Promenade Cream Ceiling Soffits underneath Boat Deck (y = 18.94..19.04, strictly below 19.06 teak!)
  addShipBox(interiorWallCreamMat, 0, BOAT_DECK_Y - 0.41, -33.1, 19.90, 0.10, 11.40); // Fore A-Deck salon (-38.80..-27.40)
  addShipBox(interiorWallCreamMat, 0, BOAT_DECK_Y - 0.41, -11.5, 19.90, 0.10, 12.60); // Aft A-Deck salon (-17.80..-5.20)
  for (const side of [-1, 1] as const) {
    addShipBox(interiorWallCreamMat, side * 8.40, BOAT_DECK_Y - 0.41, -22.6, 3.10, 0.10, 9.16); // Side aisles beside 4L/4R (±6.85..±9.95)
  }

  // White Promenade Overhang Eave dropped cleanly BELOW Boat Deck Teak (y = 18.88, h = 0.24 -> 18.76..19.00)
  for (const side of [-1, 1] as const) {
    addShipBox(superstructureWhiteMat, side * 11.45, 18.88, 1, 1.5, 0.24, 114);
  }
  const stanchionGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(0.24, 2.55, 0.24), 0.24, 2.55, 0.24, 3.2, 3.2)
  );
  const stanchionXs = [-11.85, 11.85];
  const stanchionZs: number[] = [];
  for (let sz = -54; sz <= 56; sz += 3.2) {
    stanchionZs.push(sz);
  }
  const stanchionInst = new THREE.InstancedMesh(
    stanchionGeo,
    superstructureWhiteMat,
    stanchionZs.length * 2
  );
  let stIdx = 0;
  for (const sz of stanchionZs) {
    for (const sx of stanchionXs) {
      dummy.position.set(sx, 17.5, sz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      stanchionInst.setMatrixAt(stIdx++, dummy.matrix);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + sx, 17.5, TITANIC_CENTER_Z + sz, 0.12, 1.275, 0.12);
    }
  }
  shipGroup.add(stanchionInst);

  // =========================================================================
  // COMMAND BRIDGE, WHEELHOUSE, CHART/MARCONI ROOM & WALKABLE BRIDGE WINGS
  // =========================================================================
  // 1) Lower Officers' Quarters, Chart Room & Marconi Radio Room (y = BOAT_DECK_Y..BRIDGE_Y-0.28, sx: -7.1..+7.1, s: -54.1..-44.9)
  const buildBridgeForeAftWall = (
    sPos: number,
    yBase: number,
    wallH: number,
    xMin: number,
    xMax: number,
    openSpans: Array<[number, number]>,
    winSpans: Array<[number, number]>,
    sillH = 1.05,
    winH = 1.75,
    wallD = 0.34
  ) => {
    type Seg = { x0: number; x1: number; kind: 'open' | 'win' };
    const ops: Seg[] = [
      ...openSpans.map(([x0, x1]) => ({ x0, x1, kind: 'open' as const })),
      ...winSpans.map(([x0, x1]) => ({ x0, x1, kind: 'win' as const })),
    ].sort((a, b) => a.x0 - b.x0);
    let cursor = xMin;
    const pushBridgeShellBox = (cx: number, cy: number, cz: number, hw: number, hh: number, hd: number) => {
      pushBoxOccluder(interiorOccluders, true, cx, cy, cz, hw, hh, hd);
      surfaceOccluders.push(interiorOccluders[interiorOccluders.length - 1]);
    };
    for (const op of ops) {
      if (op.x0 > cursor + 0.04) {
        const w = op.x0 - cursor;
        const cx = (cursor + op.x0) * 0.5;
        addShipBox(superstructureWhiteMat, cx, yBase + wallH * 0.5, sPos, w, wallH, wallD);
        addShipCol(cursor, op.x0, sPos - 0.24, sPos + 0.24, yBase - 0.15, yBase + wallH);
        pushBridgeShellBox(TITANIC_CENTER_X + cx, yBase + wallH * 0.5, TITANIC_CENTER_Z + sPos, w * 0.5, wallH * 0.5, wallD * 0.5);
      }
      const w = op.x1 - op.x0;
      const cx = (op.x0 + op.x1) * 0.5;
      if (op.kind === 'win') {
        const headH = Math.max(0.24, wallH - sillH - winH);
        addShipBox(superstructureWhiteMat, cx, yBase + sillH * 0.5, sPos, w, sillH, wallD);
        pushBridgeShellBox(TITANIC_CENTER_X + cx, yBase + sillH * 0.5, TITANIC_CENTER_Z + sPos, w * 0.5, sillH * 0.5, wallD * 0.5);
        addShipBox(superstructureWhiteMat, cx, yBase + sillH + winH + headH * 0.5, sPos, w, headH, wallD);
        pushBridgeShellBox(TITANIC_CENTER_X + cx, yBase + sillH + winH + headH * 0.5, TITANIC_CENTER_Z + sPos, w * 0.5, headH * 0.5, wallD * 0.5);
        addShipBox(interiorOakMat, cx, yBase + sillH + 0.04, sPos, w - 0.02, 0.08, wallD + 0.06);
        addShipBox(interiorOakMat, cx, yBase + sillH + winH - 0.04, sPos, w - 0.02, 0.08, wallD + 0.06);
        addShipBox(interiorOakMat, cx, yBase + sillH + winH * 0.5, sPos, 0.09, winH - 0.10, 0.12);
        addShipBox(interiorOakMat, cx, yBase + sillH + winH * 0.68, sPos, w - 0.04, 0.07, 0.12);
        pushBridgeShellBox(TITANIC_CENTER_X + cx, yBase + sillH + winH * 0.5, TITANIC_CENTER_Z + sPos, 0.055, (winH - 0.10) * 0.5, 0.07);
        pushBridgeShellBox(TITANIC_CENTER_X + cx, yBase + sillH + winH * 0.68, TITANIC_CENTER_Z + sPos, Math.max(0.05, w * 0.5 - 0.02), 0.04, 0.07);
        const wp = addShipBox(shipWindowGlassMat, cx, yBase + sillH + winH * 0.5, sPos, w - 0.08, winH - 0.14, 0.05);
        wp.renderOrder = 3;
        addShipCol(op.x0, op.x1, sPos - 0.24, sPos + 0.24, yBase - 0.15, yBase + wallH);
      }
      cursor = op.x1;
    }
    if (xMax > cursor + 0.04) {
      const w = xMax - cursor;
      const cx = (cursor + xMax) * 0.5;
      addShipBox(superstructureWhiteMat, cx, yBase + wallH * 0.5, sPos, w, wallH, wallD);
      addShipCol(cursor, xMax, sPos - 0.24, sPos + 0.24, yBase - 0.15, yBase + wallH);
      pushBridgeShellBox(TITANIC_CENTER_X + cx, yBase + wallH * 0.5, TITANIC_CENTER_Z + sPos, w * 0.5, wallH * 0.5, wallD * 0.5);
    }
  };

  // Lower Chart & Marconi Room Fore (-54.1) & Aft (-44.9) bulkheads own corners [-7.27..+7.27], height 2.97m up to BRIDGE_Y - 0.28
  const chartWallH = 2.97;
  buildBridgeForeAftWall(-54.1, BOAT_DECK_Y, chartWallH, -7.27, 7.27, [], [[-5.8, -3.2], [-2.2, 2.2], [3.2, 5.8]], 1.05, 1.65, 0.34);
  buildBridgeForeAftWall(-44.9, BOAT_DECK_Y, chartWallH, -7.27, 7.27, [], [[-5.8, -2.8], [2.8, 5.8]], 1.05, 1.65, 0.34);

  const pushBridgeOccluderBox = (cx: number, cy: number, cz: number, hw: number, hh: number, hd: number) => {
    pushBoxOccluder(interiorOccluders, true, cx, cy, cz, hw, hh, hd);
    surfaceOccluders.push(interiorOccluders[interiorOccluders.length - 1]);
  };

  // Lower Chart Room Port & Starboard walls (sx = ±7.1, strictly between inner faces s = -53.93 .. -45.07 so zero corner overlap!)
  for (const side of [-1, 1] as const) {
    const wx = side * 7.1;
    // Fore solid (-53.93 .. -52.60) + glazed window bay (-52.60 .. -49.60) + pier (-49.60 .. -48.60)
    addShipBox(superstructureWhiteMat, wx, BOAT_DECK_Y + chartWallH * 0.5, -53.265, 0.34, chartWallH, 1.33);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BOAT_DECK_Y + chartWallH * 0.5, TITANIC_CENTER_Z - 53.265, 0.17, chartWallH * 0.5, 0.665);
    addShipBox(superstructureWhiteMat, wx, BOAT_DECK_Y + 0.525, -51.1, 0.34, 1.05, 3.0);
    addShipBox(superstructureWhiteMat, wx, BOAT_DECK_Y + 2.835, -51.1, 0.34, 0.27, 3.0);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BOAT_DECK_Y + 0.525, TITANIC_CENTER_Z - 51.1, 0.17, 0.525, 1.5);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BOAT_DECK_Y + 2.835, TITANIC_CENTER_Z - 51.1, 0.17, 0.135, 1.5);
    addShipBox(interiorOakMat, wx, BOAT_DECK_Y + 1.09, -51.1, 0.40, 0.08, 2.98);
    addShipBox(interiorOakMat, wx, BOAT_DECK_Y + 2.66, -51.1, 0.40, 0.08, 2.98);
    addShipBox(interiorOakMat, wx, BOAT_DECK_Y + 1.875, -51.1, 0.12, 1.50, 0.1);
    addShipBox(interiorOakMat, wx, BOAT_DECK_Y + 2.15, -51.1, 0.12, 0.07, 2.96);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BOAT_DECK_Y + 1.875, TITANIC_CENTER_Z - 51.1, 0.06, 0.75, 0.055);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BOAT_DECK_Y + 2.15, TITANIC_CENTER_Z - 51.1, 0.06, 0.04, 1.48);
    const sidePane = addShipBox(shipWindowGlassMat, wx, BOAT_DECK_Y + 1.875, -51.1, 0.05, 1.48, 2.90);
    sidePane.renderOrder = 3;
    addShipBox(superstructureWhiteMat, wx, BOAT_DECK_Y + chartWallH * 0.5, -49.1, 0.34, chartWallH, 1.0);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BOAT_DECK_Y + chartWallH * 0.5, TITANIC_CENTER_Z - 49.1, 0.17, chartWallH * 0.5, 0.5);
    addShipCol(wx - 0.24, wx + 0.24, -54.1, -48.6, BOAT_DECK_Y - 0.15, BRIDGE_Y);

    // Bridge Entrance Double Doorway (s = -48.6 .. -46.2) with overhead lintel + swung-open mahogany/glass doors!
    addShipBox(superstructureWhiteMat, wx, BOAT_DECK_Y + 2.81, -47.4, 0.34, 0.32, 2.40);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BOAT_DECK_Y + 2.81, TITANIC_CENTER_Z - 47.4, 0.17, 0.16, 1.20);
    addShipBox(interiorOakMat, wx, BOAT_DECK_Y + 2.61, -47.4, 0.40, 0.08, 2.40);
    addShipBox(shipGoldMat, wx, BOAT_DECK_Y + 0.025, -47.4, 0.40, 0.02, 2.34);
    addShipBox(interiorOakMat, wx + side * 0.68, BOAT_DECK_Y + 1.25, -48.52, 1.05, 2.48, 0.1);
    addShipBox(interiorOakMat, wx + side * 0.68, BOAT_DECK_Y + 1.25, -46.28, 1.05, 2.48, 0.1);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx + side * 0.68, BOAT_DECK_Y + 1.25, TITANIC_CENTER_Z - 48.52, 0.52, 1.24, 0.05);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx + side * 0.68, BOAT_DECK_Y + 1.25, TITANIC_CENTER_Z - 46.28, 0.52, 1.24, 0.05);
    const dl1 = addShipBox(shipWindowGlassMat, wx + side * 0.68, BOAT_DECK_Y + 1.55, -48.52, 0.72, 1.35, 0.04);
    const dl2 = addShipBox(shipWindowGlassMat, wx + side * 0.68, BOAT_DECK_Y + 1.55, -46.28, 0.72, 1.35, 0.04);
    dl1.renderOrder = 3;
    dl2.renderOrder = 3;
    // Brass plaque above Bridge Entrance ("COMMAND BRIDGE")
    addShipBox(shipGoldMat, wx + side * 0.22, BOAT_DECK_Y + 2.82, -47.4, 0.06, 0.24, 1.95);

    // Aft wall segment (-46.20 .. -45.07)
    addShipBox(superstructureWhiteMat, wx, BOAT_DECK_Y + chartWallH * 0.5, -45.635, 0.34, chartWallH, 1.13);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BOAT_DECK_Y + chartWallH * 0.5, TITANIC_CENTER_Z - 45.635, 0.17, chartWallH * 0.5, 0.565);
    addShipCol(wx - 0.24, wx + 0.24, -46.2, -44.8, BOAT_DECK_Y - 0.15, BRIDGE_Y);
  }

  // Lower Chart Room Roof / Bridge Subfloor Slab (y = BRIDGE_Y-0.28 .. BRIDGE_Y-0.12, flush atop walls with cutout [-1.42,1.42]x[-50.4,-46.3] open!)
  const chartRoofSlabs: Array<{ rx: number; rs: number; rw: number; rd: number; sx: number; sz: number; sw: number; sd: number }> = [
    { rx: -4.345, rs: -49.50, rw: 5.85, rd: 9.54, sx: -4.18, sz: -49.50, sw: 5.44, sd: 8.80 }, // Port wing ceiling
    { rx: 4.345, rs: -49.50, rw: 5.85, rd: 9.54, sx: 4.18, sz: -49.50, sw: 5.44, sd: 8.80 },   // Starboard wing ceiling
    { rx: 0, rs: -52.335, rw: 2.84, rd: 3.87, sx: 0, sz: -52.16, sw: 2.80, sd: 3.48 },      // Fore center under Wheelhouse
    { rx: 0, rs: -45.515, rw: 2.84, rd: 1.57, sx: 0, sz: -45.68, sw: 2.80, sd: 1.18 },      // Aft center trim
  ];
  for (const r of chartRoofSlabs) {
    addShipBox(superstructureWhiteMat, r.rx, BRIDGE_Y - 0.20, r.rs, r.rw, 0.16, r.rd);
    addShipBox(interiorWallCreamMat, r.sx, BRIDGE_Y - 0.32, r.sz, r.sw, 0.08, r.sd);
    pushBridgeOccluderBox(TITANIC_CENTER_X + r.rx, BRIDGE_Y - 0.20, TITANIC_CENTER_Z + r.rs, r.rw * 0.5, 0.10, r.rd * 0.5);
  }

  // 2) Upper Wheelhouse (y = BRIDGE_Y..25.13, sx: -4.95..+4.95, s: -54.8..-50.2) + Stairwell Companionway Hood (-50.05..-46.16)
  const wheelWallH = 2.48;
  buildBridgeForeAftWall(
    -54.8,
    BRIDGE_Y,
    wheelWallH,
    -4.95,
    4.95,
    [],
    [[-4.35, -2.75], [-2.4, -0.9], [-0.55, 0.55], [0.9, 2.4], [2.75, 4.35]],
    0.92,
    1.26,
    0.30
  );
  // Wheelhouse Aft Wall (s = -50.2) with wide central Stair Archway ([-1.42, +1.42]) & Aft Windows
  buildBridgeForeAftWall(-50.2, BRIDGE_Y, wheelWallH, -4.95, 4.95, [[-1.42, 1.42]], [[-4.1, -2.1], [2.1, 4.1]], 0.92, 1.26, 0.30);

  // Wheelhouse Side Walls (sx = ±4.80, strictly between inner faces s = -54.65 .. -50.35!)
  for (const side of [-1, 1] as const) {
    const wx = side * 4.80;
    // Fore glazed bridge corner window (-54.65 .. -53.40) with vertical mullion & transom bar
    addShipBox(superstructureWhiteMat, wx, BRIDGE_Y + 0.46, -54.025, 0.30, 0.92, 1.25);
    addShipBox(superstructureWhiteMat, wx, BRIDGE_Y + 2.33, -54.025, 0.30, 0.30, 1.25);
    addShipBox(interiorOakMat, wx, BRIDGE_Y + 0.96, -54.025, 0.36, 0.08, 1.23);
    addShipBox(interiorOakMat, wx, BRIDGE_Y + 2.14, -54.025, 0.36, 0.08, 1.23);
    addShipBox(interiorOakMat, wx, BRIDGE_Y + 1.55, -54.025, 0.12, 1.12, 0.08);
    addShipBox(interiorOakMat, wx, BRIDGE_Y + 1.78, -54.025, 0.12, 0.07, 1.20);
    const wpFore = addShipBox(shipWindowGlassMat, wx, BRIDGE_Y + 1.55, -54.025, 0.05, 1.10, 1.15);
    wpFore.renderOrder = 3;
    addShipCol(wx - 0.22, wx + 0.22, -54.9, -53.4, BRIDGE_Y - 0.15, BRIDGE_Y + 2.65);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BRIDGE_Y + 0.46, TITANIC_CENTER_Z - 54.025, 0.15, 0.46, 0.625);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BRIDGE_Y + 2.33, TITANIC_CENTER_Z - 54.025, 0.15, 0.15, 0.625);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BRIDGE_Y + 1.55, TITANIC_CENTER_Z - 54.025, 0.06, 0.56, 0.045);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BRIDGE_Y + 1.78, TITANIC_CENTER_Z - 54.025, 0.06, 0.04, 0.60);

    // Open Bridge Wing Doorway (-53.40 .. -51.50)
    addShipBox(superstructureWhiteMat, wx, BRIDGE_Y + 2.28, -52.45, 0.30, 0.40, 1.90);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BRIDGE_Y + 2.28, TITANIC_CENTER_Z - 52.45, 0.15, 0.20, 0.95);
    addShipBox(interiorOakMat, wx + side * 0.55, BRIDGE_Y + 1.1, -53.35, 0.85, 2.2, 0.08);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx + side * 0.55, BRIDGE_Y + 1.1, TITANIC_CENTER_Z - 53.35, 0.425, 1.1, 0.045);
    addShipBox(shipGoldMat, wx, BRIDGE_Y + 0.022, -52.45, 0.34, 0.024, 1.88);

    // Aft wall segment (-51.50 .. -50.35)
    addShipBox(superstructureWhiteMat, wx, BRIDGE_Y + wheelWallH * 0.5, -50.925, 0.30, wheelWallH, 1.15);
    addShipCol(wx - 0.22, wx + 0.22, -51.5, -50.15, BRIDGE_Y - 0.15, BRIDGE_Y + 2.65);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wx, BRIDGE_Y + wheelWallH * 0.5, TITANIC_CENTER_Z - 50.925, 0.15, wheelWallH * 0.5, 0.575);

    // Raised Companionway Stairwell Hood Side Walls (sx = ±1.55, strictly between s = -50.05 .. -46.44, y = BRIDGE_Y-0.12 .. BRIDGE_Y+2.48)
    addShipBox(superstructureWhiteMat, side * 1.55, BRIDGE_Y + 1.18, -48.245, 0.26, 2.60, 3.61);
    addShipCol(side * 1.55 - 0.12, side * 1.55 + 0.12, -50.32, -46.16, BRIDGE_Y - 0.15, BRIDGE_Y + 2.65);
    pushBridgeOccluderBox(TITANIC_CENTER_X + side * 1.55, BRIDGE_Y + 1.18, TITANIC_CENTER_Z - 48.245, 0.13, 1.30, 1.805);
  }
  // Companionway Hood Aft Wall (s = -46.30, owns corners [-1.68..+1.68], y = BRIDGE_Y-0.12 .. BRIDGE_Y+2.48) with glazed aft window (no artificial glow)
  buildBridgeForeAftWall(-46.30, BRIDGE_Y - 0.12, 2.60, -1.68, 1.68, [], [[-0.85, 0.85]], 1.05, 0.95, 0.28);

  // Wheelhouse Roof (-55.05..-49.95) & Companionway Hood Roof (-49.95..-46.10) cleanly abutted at y = BRIDGE_Y + 2.48..2.72!
  addShipBox(superstructureWhiteMat, 0, BRIDGE_Y + 2.60, -52.50, 10.2, 0.24, 5.10);
  addShipBox(interiorWallCreamMat, 0, BRIDGE_Y + 2.43, -52.50, 9.20, 0.08, 4.20);
  pushBridgeOccluderBox(TITANIC_CENTER_X, BRIDGE_Y + 2.58, TITANIC_CENTER_Z - 52.50, 5.1, 0.16, 2.55);

  addShipBox(superstructureWhiteMat, 0, BRIDGE_Y + 2.60, -48.025, 3.56, 0.24, 3.85);
  addShipBox(interiorWallCreamMat, 0, BRIDGE_Y + 2.43, -48.24, 2.76, 0.08, 3.56);
  pushBridgeOccluderBox(TITANIC_CENTER_X, BRIDGE_Y + 2.58, TITANIC_CENTER_Z - 48.025, 1.78, 0.16, 1.925);

  // Wheelhouse Interior & Lower Floor Slabs (y <= BRIDGE_Y, strictly clear of stairwell [-1.42,1.42]x[-50.4,-46.3] & wings)
  addShipBox(shipTeakMat, 0, BRIDGE_Y - 0.06, -52.675, 9.90, 0.12, 4.55);
  addShipBox(shipTeakMat, -3.185, BRIDGE_Y - 0.06, -50.225, 3.53, 0.12, 0.35);
  addShipBox(shipTeakMat, 3.185, BRIDGE_Y - 0.06, -50.225, 3.53, 0.12, 0.35);
  addShipBox(interiorOakMat, 0, BRIDGE_Y + 0.015, -52.515, 9.26, 0.03, 4.23);
  addShipBox(shipCarpetMat, 0, BRIDGE_Y + 0.040, -52.50, 7.60, 0.018, 3.00);
  pushBridgeOccluderBox(TITANIC_CENTER_X, BRIDGE_Y - 0.06, TITANIC_CENTER_Z - 52.675, 4.95, 0.06, 2.275);
  pushBridgeOccluderBox(TITANIC_CENTER_X - 3.185, BRIDGE_Y - 0.06, TITANIC_CENTER_Z - 50.225, 1.765, 0.06, 0.175);
  pushBridgeOccluderBox(TITANIC_CENTER_X + 3.185, BRIDGE_Y - 0.06, TITANIC_CENTER_Z - 50.225, 1.765, 0.06, 0.175);

  // 3) Walkable Port & Starboard Elevated Bridge Wings (y = BRIDGE_Y = 22.65, sx: ±4.95..±15.32, s: -54.1..-50.9)
  for (const side of [-1, 1] as const) {
    const wingCx = side * 10.135;
    addShipBox(shipTeakMat, wingCx, BRIDGE_Y - 0.06, -52.5, 10.37, 0.12, 3.20);
    // White underside only outside Chart Room width (±7.27 .. ±15.32)
    addShipBox(superstructureWhiteMat, side * 11.295, BRIDGE_Y - 0.20, -52.5, 8.05, 0.16, 3.24);
    pushBridgeOccluderBox(TITANIC_CENTER_X + wingCx, BRIDGE_Y - 0.14, TITANIC_CENTER_Z - 52.5, 5.18, 0.14, 1.62);
    // Bridge Wing Cab End & Navigation Sidelight Box (sits cleanly ON TOP of Bridge Wing teak at y = BRIDGE_Y)
    addShipBox(superstructureWhiteMat, side * 15.15, BRIDGE_Y + 0.575, -52.5, 0.34, 1.15, 3.20);
    pushBridgeOccluderBox(TITANIC_CENTER_X + side * 15.15, BRIDGE_Y + 0.575, TITANIC_CENTER_Z - 52.5, 0.17, 0.575, 1.60);
    addShipBox(interiorOakMat, side * 15.15, BRIDGE_Y + 1.20, -52.5, 0.42, 0.10, 3.28);
    pushBridgeOccluderBox(TITANIC_CENTER_X + side * 15.15, BRIDGE_Y + 1.20, TITANIC_CENTER_Z - 52.5, 0.21, 0.05, 1.64);
    addShipBox(side > 0 ? navGreenMat : navRedMat, side * 15.51, BRIDGE_Y + 0.85, -53.2, 0.38, 0.52, 0.52);
    pushBridgeOccluderBox(TITANIC_CENTER_X + side * 15.51, BRIDGE_Y + 0.85, TITANIC_CENTER_Z - 53.2, 0.19, 0.26, 0.26);
    // Fore & Aft Bridge Wing Safety Railings (spanning strictly between ±4.95 and ±14.98)
    addShipBox(superstructureWhiteMat, side * 9.965, BRIDGE_Y + 0.96, -54.05, 10.03, 0.08, 0.08);
    addShipBox(superstructureWhiteMat, side * 9.965, BRIDGE_Y + 0.48, -54.05, 10.03, 0.08, 0.08);
    pushBridgeOccluderBox(TITANIC_CENTER_X + side * 9.965, BRIDGE_Y + 0.96, TITANIC_CENTER_Z - 54.05, 5.015, 0.04, 0.04);
    pushBridgeOccluderBox(TITANIC_CENTER_X + side * 9.965, BRIDGE_Y + 0.48, TITANIC_CENTER_Z - 54.05, 5.015, 0.04, 0.04);
    addShipBox(superstructureWhiteMat, side * 9.965, BRIDGE_Y + 0.96, -50.95, 10.03, 0.08, 0.08);
    addShipBox(superstructureWhiteMat, side * 9.965, BRIDGE_Y + 0.48, -50.95, 10.03, 0.08, 0.08);
    pushBridgeOccluderBox(TITANIC_CENTER_X + side * 9.965, BRIDGE_Y + 0.96, TITANIC_CENTER_Z - 50.95, 5.015, 0.04, 0.04);
    pushBridgeOccluderBox(TITANIC_CENTER_X + side * 9.965, BRIDGE_Y + 0.48, TITANIC_CENTER_Z - 50.95, 5.015, 0.04, 0.04);
    // Bridge Wing Rail Colliders
    addShipCol(side < 0 ? -15.4 : 4.8, side < 0 ? -4.8 : 15.4, -54.25, -53.9, BRIDGE_Y - 0.2, BRIDGE_Y + 2.4);
    addShipCol(side < 0 ? -15.4 : 4.8, side < 0 ? -4.8 : 15.4, -51.1, -50.75, BRIDGE_Y - 0.2, BRIDGE_Y + 2.4);
    addShipCol(side < 0 ? -15.45 : 14.95, side < 0 ? -14.95 : 15.45, -54.2, -50.8, BRIDGE_Y - 0.2, BRIDGE_Y + 2.4);
  }

  // Boat Deck Funnel Houses flanking Funnels (strictly separated from Dome Vestibule Fore -27.60 & Aft -12.975 walls!)
  addShipBox(superstructureWhiteMat, 0, 20.625, -35.81, 13.8, 2.45, 16.38); // Funnel #1 house (s: -44.0 .. -27.62)
  addShipBox(superstructureWhiteMat, 0, 20.625, -2.225, 13.8, 2.45, 21.45); // Funnel #2 house (s: -12.95 .. +8.50)
  addShipBox(superstructureWhiteMat, 0, 20.6, 33.45, 13.8, 2.35, 40.1);  // Funnels #3 & #4 house (s: 13.4 .. 53.5)
  for (const side of [-1, 1] as const) {
    addExteriorWindowRow(side * 6.9, 20.75, -42.5, -29.0, 3.2, 1.2, 1.15, true, side);
    addExteriorWindowRow(side * 6.9, 20.75, -11.0, 6.8, 3.2, 1.2, 1.15, true, side);
    addExteriorWindowRow(side * 6.9, 20.75, 15.5, 51.0, 3.6, 1.2, 1.15, true, side);
  }

  // Hollow Dome Vestibule House on Boat Deck (s = -27.2 .. -13.2, sx = -7.4..+7.4)
  // Wide Port & Starboard Boat Deck Doors (s = -18..-14); Aft wall (-13.2) sits cleanly fore of Funnel #2 house (-12.95)!
  addShipBox(superstructureWhiteMat, 0, 20.9, -27.40, 14.8, 3.0, 0.40); // Fore wall of vestibule (-27.60 .. -27.20)
  addShipBox(superstructureWhiteMat, 0, 20.9, -13.2, 14.8, 3.0, 0.45);  // Aft wall of vestibule (-13.425 .. -12.975)
  addShipBox(interiorWallpaperMat, 0, 21.515, -13.48, 13.94, 1.41, 0.06);
  addShipBox(interiorOakMat, 0, 20.105, -13.48, 13.94, 1.39, 0.06);
  for (const side of [-1, 1] as const) {
    // Wall segment fore of Boat Deck Side Door (-27.20 .. -18.00) sealed cleanly to fore wall (-27.20) with real see-through glazed window bays!
    addShipBox(superstructureWhiteMat, side * 7.2, 19.95, -22.60, 0.42, 1.1, 9.20);
    addShipBox(superstructureWhiteMat, side * 7.2, 22.0, -22.60, 0.42, 0.8, 9.20);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 19.95, TITANIC_CENTER_Z - 22.60, 0.21, 0.55, 4.60);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 22.0, TITANIC_CENTER_Z - 22.60, 0.21, 0.40, 4.60);
    // Solid fore corner pier sealing -27.20 .. -25.375 cleanly between 20.50..21.60
    addShipBox(superstructureWhiteMat, side * 7.2, 21.05, -26.2875, 0.42, 1.10, 1.825);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 21.05, TITANIC_CENTER_Z - 26.2875, 0.21, 0.55, 0.9125);
    for (const wz of [-22.5, -19.4]) {
      addShipBox(superstructureWhiteMat, side * 7.2, 21.05, wz, 0.42, 1.10, 0.45);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 21.05, TITANIC_CENTER_Z + wz, 0.21, 0.55, 0.225);
    }
    for (const wz of [-24.05, -20.95]) {
      addShipBox(interiorOakMat, side * 7.2, 20.54, wz, 0.44, 0.06, 2.60);
      addShipBox(interiorOakMat, side * 7.2, 21.56, wz, 0.44, 0.06, 2.60);
      addShipBox(interiorOakMat, side * 7.2, 21.05, wz, 0.12, 0.96, 0.08);
      addShipBox(interiorOakMat, side * 7.2, 21.24, wz, 0.12, 0.07, 2.60);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 20.54, TITANIC_CENTER_Z + wz, 0.22, 0.03, 1.30);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 21.56, TITANIC_CENTER_Z + wz, 0.22, 0.03, 1.30);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 21.05, TITANIC_CENTER_Z + wz, 0.06, 0.48, 0.05);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 21.24, TITANIC_CENTER_Z + wz, 0.06, 0.04, 1.30);
      const pane = addShipBox(shipWindowGlassMat, side * 7.2, 21.05, wz, 0.05, 0.96, 2.55);
      pane.renderOrder = 3;
    }
    // Overhead Lintel & Swung-open mahogany double doors at Boat Deck Side Doorways (-18 .. -14)
    addShipBox(superstructureWhiteMat, side * 7.2, 22.0, -16.0, 0.42, 0.8, 4.0);
    addShipBox(superstructureWhiteMat, side * 7.2, 20.9, -13.715, 0.42, 3.0, 0.57);
    addShipBox(interiorOakMat, side * 7.85, 20.6, -17.85, 1.15, 2.4, 0.12);
    addShipBox(interiorOakMat, side * 7.85, 20.6, -14.15, 1.15, 2.4, 0.12);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 22.0, TITANIC_CENTER_Z - 16.0, 0.21, 0.4, 2.0);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.2, 20.9, TITANIC_CENTER_Z - 13.715, 0.21, 1.5, 0.285);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.85, 20.6, TITANIC_CENTER_Z - 17.85, 0.575, 1.2, 0.06);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.85, 20.6, TITANIC_CENTER_Z - 14.15, 0.575, 1.2, 0.06);
  }

  // Boat Deck Dome Vestibule Roof & Cream Interior Ceiling (y = 22.40 .. 22.62, framing Dome Skylight Well [-4.2,4.2]x[-26.5,-15.5])
  const domeRoofSlabs: Array<[number, number, number, number, number, number, number, number]> = [
    [-5.8, -20.2, 3.2, 14.4, -5.59, -20.35, 2.74, 13.66], // Port roof wing
    [5.8, -20.2, 3.2, 14.4, 5.59, -20.35, 2.74, 13.66],   // Starboard roof wing
    [0, -26.90, 8.38, 1.0, 0, -26.78, 8.34, 0.78],        // Fore roof strip
    [0, -14.30, 8.38, 2.6, 0, -14.56, 8.34, 2.08],        // Aft roof strip above chandelier
  ];
  for (const [rx, rs, rw, rd, sx, sz, sw, sd] of domeRoofSlabs) {
    addShipBox(superstructureWhiteMat, rx, 22.51, rs, rw, 0.22, rd);
    addShipBox(interiorWallCreamMat, sx, 22.28, sz, sw, 0.10, sd);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + rx, 22.51, TITANIC_CENTER_Z + rs, rw * 0.5, 0.11, rd * 0.5);
  }

  // Boat Deck Illuminated Cut-Glass Skylight Dome directly above the 4-deck Grand Staircase Atrium (s = -21)
  for (const side of [-1, 1] as const) {
    addShipBox(superstructureWhiteMat, side * 4.2, 22.96, -21, 0.55, 0.68, 10.44);
  }
  addShipBox(superstructureWhiteMat, 0, 22.96, -26.5, 8.9, 0.68, 0.55);
  addShipBox(superstructureWhiteMat, 0, 22.96, -15.5, 8.9, 0.68, 0.55);
  const domeGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffebb8,
      emissive: 0xffc668,
      emissiveIntensity: 1.9,
      roughness: 0.25,
      metalness: 0.15,
      side: THREE.DoubleSide,
    })
  );
  const domeGlass = new THREE.Mesh(
    regGeo(new THREE.SphereGeometry(4.0, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.48)),
    domeGlassMat
  );
  domeGlass.scale.set(1.0, 0.62, 1.3);
  domeGlass.position.set(0, 23.0, -21);
  shipGroup.add(domeGlass);

  // Boat Deck White Steel Perimeter Safety Railings & Colliders
  const boatRailZs: Array<[number, number, number]> = [
    [-11.8, 11.8, -55.2],
    [-11.8, 11.8, 57.6],
  ];
  for (const [x1, x2, z1] of boatRailZs) {
    addShipBox(superstructureWhiteMat, (x1 + x2) * 0.5, BOAT_DECK_Y + 0.95, z1, x2 - x1, 0.08, 0.08);
    addShipBox(superstructureWhiteMat, (x1 + x2) * 0.5, BOAT_DECK_Y + 0.48, z1, x2 - x1, 0.08, 0.08);
  }
  for (const side of [-1, 1] as const) {
    addShipBox(superstructureWhiteMat, side * 11.8, BOAT_DECK_Y + 0.95, 1.2, 0.08, 0.08, 112.8);
    addShipBox(superstructureWhiteMat, side * 11.8, BOAT_DECK_Y + 0.48, 1.2, 0.08, 0.08, 112.8);
  }
  const addBoatCol = (minX: number, maxX: number, minZ: number, maxZ: number, minY = BOAT_DECK_Y - 0.08, maxY = 21.8) => {
    colliders.push({
      minX: TITANIC_CENTER_X + minX,
      maxX: TITANIC_CENTER_X + maxX,
      minZ: TITANIC_CENTER_Z + minZ,
      maxZ: TITANIC_CENTER_Z + maxZ,
      minY,
      maxY,
    });
  };
  addBoatCol(-12.3, -11.65, -56, 58.2);
  addBoatCol(11.65, 12.3, -56, 58.2);
  addBoatCol(-12.2, 12.2, -56.0, -54.9);
  addBoatCol(-12.2, 12.2, 57.4, 58.4);
  addBoatCol(-7.4, 7.4, -44.1, -27.22);   // Funnel #1 house (strictly fore of 4L/4R stairwell)
  addBoatCol(-7.4, 7.4, -13.45, 8.6);     // Funnel #2 house (filled flush to Aft Dome Vestibule s = -13.2!)
  addBoatCol(-7.2, 7.2, 13.4, 53.6);      // Funnels #3 & #4 house
  addBoatCol(-4.04, 4.04, -26.8, -18.18); // Center Dome Skylight shaft guard rail on Boat Deck (clear of 4L/4R!)
  addBoatCol(-7.45, -6.96, -27.2, -18.4); // Port vestibule wall fore of exit door
  addBoatCol(6.96, 7.45, -27.2, -18.4);   // Starboard vestibule wall fore of exit door
  addBoatCol(-7.45, 7.45, -13.45, -12.95); // Solid Aft vestibule wall sealed cleanly against Funnel #2 house

  // A-Deck & B-Deck Exterior Promenade Railings + Continuous Curved Bow/Stern Well Deck Railings & Colliders
  // 1) A-Deck Exterior Promenade Rails (y = A_DECK_Y)
  for (const side of [-1, 1] as const) {
    addShipBox(superstructureWhiteMat, side * 11.82, A_DECK_Y + 0.96, 1.75, 0.08, 0.08, 115.5);
    addShipBox(superstructureWhiteMat, side * 11.82, A_DECK_Y + 0.48, 1.75, 0.08, 0.08, 115.5);
    colliders.push({
      minX: TITANIC_CENTER_X + (side < 0 ? -12.25 : 11.75),
      maxX: TITANIC_CENTER_X + (side < 0 ? -11.75 : 12.25),
      minZ: TITANIC_CENTER_Z - 56.2,
      maxZ: TITANIC_CENTER_Z + 59.8,
      minY: A_DECK_Y - 0.2,
      maxY: A_DECK_Y + 2.4,
    });
  }
  addShipBox(superstructureWhiteMat, 0, A_DECK_Y + 0.96, -55.85, 23.6, 0.08, 0.08);
  addShipBox(superstructureWhiteMat, 0, A_DECK_Y + 0.48, -55.85, 23.6, 0.08, 0.08);
  addShipBox(superstructureWhiteMat, 0, A_DECK_Y + 0.96, 59.45, 23.6, 0.08, 0.08);
  addShipBox(superstructureWhiteMat, 0, A_DECK_Y + 0.48, 59.45, 23.6, 0.08, 0.08);
  colliders.push(
    { minX: TITANIC_CENTER_X - 12.2, maxX: TITANIC_CENTER_X + 12.2, minZ: TITANIC_CENTER_Z - 56.3, maxZ: TITANIC_CENTER_Z - 55.7, minY: A_DECK_Y - 0.2, maxY: A_DECK_Y + 2.4 },
    { minX: TITANIC_CENTER_X - 12.2, maxX: TITANIC_CENTER_X + 12.2, minZ: TITANIC_CENTER_Z + 59.35, maxZ: TITANIC_CENTER_Z + 60.0, minY: A_DECK_Y - 0.2, maxY: A_DECK_Y + 2.4 },
    // Narrowed Aft A-Deck House collider (s = 8.0 .. 52.0, sx = -9.25 .. +9.25)
    { minX: TITANIC_CENTER_X - 9.25, maxX: TITANIC_CENTER_X + 9.25, minZ: TITANIC_CENTER_Z + 7.9, maxZ: TITANIC_CENTER_Z + 52.1, minY: A_DECK_Y - 0.2, maxY: A_DECK_Y + 3.8 }
  );

  // 2) B-Deck Exterior Promenade Rails & Aft House Collider (y = B_DECK_Y)
  for (const side of [-1, 1] as const) {
    addShipBox(superstructureWhiteMat, side * 12.0, B_DECK_Y + 0.96, -53.0, 0.08, 0.08, 18.0);
    addShipBox(superstructureWhiteMat, side * 12.0, B_DECK_Y + 0.48, -53.0, 0.08, 0.08, 18.0);
    addShipBox(superstructureWhiteMat, side * 12.0, B_DECK_Y + 0.96, 30.75, 0.08, 0.08, 57.5);
    addShipBox(superstructureWhiteMat, side * 12.0, B_DECK_Y + 0.48, 30.75, 0.08, 0.08, 57.5);
    colliders.push(
      { minX: TITANIC_CENTER_X + (side < 0 ? -12.45 : 11.95), maxX: TITANIC_CENTER_X + (side < 0 ? -11.95 : 12.45), minZ: TITANIC_CENTER_Z - 62.2, maxZ: TITANIC_CENTER_Z - 43.8, minY: B_DECK_Y - 0.2, maxY: B_DECK_Y + 2.4 },
      { minX: TITANIC_CENTER_X + (side < 0 ? -12.45 : 11.95), maxX: TITANIC_CENTER_X + (side < 0 ? -11.95 : 12.45), minZ: TITANIC_CENTER_Z + 1.8, maxZ: TITANIC_CENTER_Z + 59.8, minY: B_DECK_Y - 0.2, maxY: B_DECK_Y + 2.4 }
    );
  }
  // Fore & Aft B-Deck rails (wide center companionway openings at sx in [-3.4, +3.4]) + companionway ramp handrails
  for (const side of [-1, 1] as const) {
    addShipBox(superstructureWhiteMat, side * 7.7, B_DECK_Y + 0.96, -62.0, 8.6, 0.08, 0.08);
    addShipBox(superstructureWhiteMat, side * 7.7, B_DECK_Y + 0.48, -62.0, 8.6, 0.08, 0.08);
    const foreRailLen = Math.hypot(bForeRampLen, bForeRise);
    const foreRailPitch = Math.atan2(bForeRise, bForeRampLen);
    const fRail = addShipBox(superstructureWhiteMat, side * 3.4, (B_DECK_Y + wellFJoinY) * 0.5 + 0.92, -64.75, 0.08, 0.08, foreRailLen);
    fRail.rotation.x = foreRailPitch;

    addShipBox(superstructureWhiteMat, side * 7.7, B_DECK_Y + 0.96, 59.5, 8.6, 0.08, 0.08);
    addShipBox(superstructureWhiteMat, side * 7.7, B_DECK_Y + 0.48, 59.5, 8.6, 0.08, 0.08);
    const aftRailLen = Math.hypot(bAftRampLen, bAftRise);
    const aftRailPitch = -Math.atan2(bAftRise, bAftRampLen);
    const aRail = addShipBox(superstructureWhiteMat, side * 3.4, (B_DECK_Y + aftJoinY) * 0.5 + 0.92, 61.75, 0.08, 0.08, aftRailLen);
    aRail.rotation.x = aftRailPitch;

    // Forecastle (-93.0) & Poop (+106.0) break-of-deck side rails leaving wide center companionways open
    addShipBox(superstructureWhiteMat, side * 5.2, hullDeckTopY(-93.0) + 0.98, -93.0, 5.0, 0.08, 0.08);
    addShipBox(superstructureWhiteMat, side * 5.2, hullDeckTopY(106.0) + 0.98, 106.0, 5.0, 0.08, 0.08);
    colliders.push(
      {
        minX: TITANIC_CENTER_X + (side < 0 ? -12.2 : 3.4),
        maxX: TITANIC_CENTER_X + (side < 0 ? -3.4 : 12.2),
        minZ: TITANIC_CENTER_Z - 62.35,
        maxZ: TITANIC_CENTER_Z - 61.75,
        minY: B_DECK_Y - 0.2,
        maxY: B_DECK_Y + 2.4,
      },
      {
        minX: TITANIC_CENTER_X + (side < 0 ? -12.2 : 3.4),
        maxX: TITANIC_CENTER_X + (side < 0 ? -3.4 : 12.2),
        minZ: TITANIC_CENTER_Z + 59.25,
        maxZ: TITANIC_CENTER_Z + 59.85,
        minY: B_DECK_Y - 0.2,
        maxY: B_DECK_Y + 2.4,
      },
      {
        minX: TITANIC_CENTER_X + (side < 0 ? -9.5 : 2.6),
        maxX: TITANIC_CENTER_X + (side < 0 ? -2.6 : 9.5),
        minZ: TITANIC_CENTER_Z - 93.45,
        maxZ: TITANIC_CENTER_Z - 92.65,
        minY: B_DECK_Y,
        maxY: B_DECK_Y + 4.5,
      },
      {
        minX: TITANIC_CENTER_X + (side < 0 ? -9.5 : 2.6),
        maxX: TITANIC_CENTER_X + (side < 0 ? -2.6 : 9.5),
        minZ: TITANIC_CENTER_Z + 105.65,
        maxZ: TITANIC_CENTER_Z + 106.45,
        minY: B_DECK_Y,
        maxY: B_DECK_Y + 4.5,
      }
    );
  }
  // Narrowed Aft B-Deck House collider (s = 8.0 .. 52.5, sx = -8.85 .. +8.85)
  colliders.push({
    minX: TITANIC_CENTER_X - 8.85,
    maxX: TITANIC_CENTER_X + 8.85,
    minZ: TITANIC_CENTER_Z + 7.9,
    maxZ: TITANIC_CENTER_Z + 52.6,
    minY: B_DECK_Y - 0.2,
    maxY: B_DECK_Y + 3.8,
  });

  // 3) Seamless Continuous Curved Bow & Stern Exterior Safety Railings (TubeGeometry + Stanchion Posts!)
  const buildContinuousCurvedRailLoop = (
    sJoin: number,
    sShoulder: number,
    sTip: number,
    endSign: -1 | 1
  ) => {
    // Trace a single continuous perimeter polyline: Port sJoin -> Bow/Stern Tip -> Starboard sJoin
    const basePts: THREE.Vector3[] = [];
    const sampleY = (s: number): number => {
      if (endSign < 0) {
        if (s > -67.5) {
          const t = THREE.MathUtils.clamp((-62.0 - s) / 5.5, 0, 1);
          return THREE.MathUtils.lerp(B_DECK_Y, hullDeckTopY(-67.5) + 0.12, t);
        }
        return hullDeckTopY(s) + 0.12;
      } else {
        if (s < 64.0) {
          const t = THREE.MathUtils.clamp((s - 59.5) / 4.5, 0, 1);
          return THREE.MathUtils.lerp(B_DECK_Y, hullDeckTopY(64.0) + 0.12, t);
        }
        return hullDeckTopY(s) + 0.12;
      }
    };
    const sampleBeam = (s: number, y: number): number => {
      if (endSign < 0 && s > -67.5) {
        const t = THREE.MathUtils.clamp((-62.0 - s) / 5.5, 0, 1);
        return THREE.MathUtils.lerp(12.0, hullHalfBeamAt(-67.5, y) - 0.42, t);
      }
      if (endSign > 0 && s < 64.0) {
        const t = THREE.MathUtils.clamp((s - 59.5) / 4.5, 0, 1);
        return THREE.MathUtils.lerp(12.0, hullHalfBeamAt(64.0, y) - 0.42, t);
      }
      return Math.max(0.35, hullHalfBeamAt(s, y) - 0.42);
    };

    const sideSteps = 28;
    // Port side: sJoin -> sShoulder
    for (let i = 0; i <= sideSteps; i++) {
      const s = THREE.MathUtils.lerp(sJoin, sShoulder, i / sideSteps);
      const y = sampleY(s);
      basePts.push(new THREE.Vector3(-sampleBeam(s, y), y, s));
    }
    // Curved nose/stern arc: Port sShoulder -> Apex sTip -> Starboard sShoulder
    const ySh = sampleY(sShoulder);
    const hwSh = sampleBeam(sShoulder, ySh);
    const yTip = sampleY(sTip);
    const arcSteps = 8;
    for (let i = 1; i < arcSteps; i++) {
      const ang = THREE.MathUtils.lerp(Math.PI, 0, i / arcSteps);
      const px = Math.cos(ang) * hwSh;
      const pz = sShoulder + Math.sin(ang) * (sTip - sShoulder);
      const py = THREE.MathUtils.lerp(ySh, yTip, Math.sin(ang));
      basePts.push(new THREE.Vector3(px, py, pz));
    }
    // Starboard side: sShoulder -> sJoin
    for (let i = 0; i <= sideSteps; i++) {
      const s = THREE.MathUtils.lerp(sShoulder, sJoin, i / sideSteps);
      const y = sampleY(s);
      basePts.push(new THREE.Vector3(sampleBeam(s, y), y, s));
    }

    // Build 3 continuous tube rails (top, mid, lower) along exact deck sheer curve
    for (const [yOff, rad] of [
      [0.96, 0.048],
      [0.54, 0.036],
      [0.20, 0.032],
    ] as Array<[number, number]>) {
      const railPts = basePts.map((p) => new THREE.Vector3(p.x, p.y + yOff, p.z));
      const curve = new THREE.CatmullRomCurve3(railPts, false, 'centripetal', 0.25);
      const tubeGeo = regGeo(new THREE.TubeGeometry(curve, 150, rad, 6, false));
      shipGroup.add(new THREE.Mesh(tubeGeo, superstructureWhiteMat));
    }

    // Add dense vertical stanchion posts anchored flush to the deck along the curved rail
    const postGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.038, 1.04, 6));
    const stanchionInstCurve = new THREE.InstancedMesh(postGeo, superstructureWhiteMat, basePts.length);
    for (let i = 0; i < basePts.length; i++) {
      const p = basePts[i];
      dummy.position.set(p.x, p.y + 0.48, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      stanchionInstCurve.setMatrixAt(i, dummy.matrix);
    }
    shipGroup.add(stanchionInstCurve);
    stanchionInstCurve.computeBoundingSphere();

    // Tight curved perimeter colliders keeping players safely inside the rails
    const colSteps = 26;
    const sEdgeA = Math.min(sJoin, sShoulder);
    const sEdgeB = Math.max(sJoin, sShoulder);
    for (let i = 0; i < colSteps; i++) {
      const s0 = THREE.MathUtils.lerp(sEdgeA, sEdgeB, i / colSteps);
      const s1 = THREE.MathUtils.lerp(sEdgeA, sEdgeB, (i + 1) / colSteps);
      const sMid = 0.5 * (s0 + s1);
      const yMid = sampleY(sMid);
      const hwMin = Math.min(sampleBeam(s0, sampleY(s0)), sampleBeam(s1, sampleY(s1)));
      for (const side of [-1, 1] as const) {
        colliders.push({
          minX: TITANIC_CENTER_X + (side < 0 ? -hwMin - 0.85 : hwMin - 0.15),
          maxX: TITANIC_CENTER_X + (side < 0 ? -hwMin + 0.15 : hwMin + 0.85),
          minZ: TITANIC_CENTER_Z + s0 - 0.15,
          maxZ: TITANIC_CENTER_Z + s1 + 0.15,
          minY: yMid - 0.8,
          maxY: yMid + 2.4,
        });
      }
    }
    colliders.push({
      minX: TITANIC_CENTER_X - hwSh - 0.5,
      maxX: TITANIC_CENTER_X + hwSh + 0.5,
      minZ: TITANIC_CENTER_Z + (endSign < 0 ? sTip - 0.8 : sShoulder - 0.1),
      maxZ: TITANIC_CENTER_Z + (endSign < 0 ? sShoulder + 0.1 : sTip + 0.8),
      minY: yTip - 1.2,
      maxY: yTip + 2.6,
    });
  };

  buildContinuousCurvedRailLoop(-62.0, -126.5, -129.6, -1);
  buildContinuousCurvedRailLoop(59.5, 126.5, 129.6, 1);

  // 16 Lifeboats on Welin Davits
  const lifeboatZs = [-42, -31, -20, -9, 16, 27, 38, 49];
  const boatBodyGeo = regGeo(new THREE.CylinderGeometry(0.62, 0.38, 7.6, 8));
  boatBodyGeo.rotateX(Math.PI * 0.5);
  {
    const uvAttr = boatBodyGeo.getAttribute('uv');
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, uvAttr.getX(i) * 2.2, uvAttr.getY(i) * 2.4);
    }
    uvAttr.needsUpdate = true;
  }
  const boatCoverGeo = regGeo(new THREE.BoxGeometry(1.18, 0.24, 7.2));
  const davitArmGeo = regGeo(new THREE.BoxGeometry(0.18, 2.45, 0.18));
  const lifeboatPrismTemplate = createClosedPrismOccluderTemplate(0.62, 0.44, 7.6, 8);
  const boatInst = new THREE.InstancedMesh(boatBodyGeo, superstructureWhiteMat, 16);
  const coverInst = new THREE.InstancedMesh(boatCoverGeo, mats.silkIvory, 16);
  const davitInst = new THREE.InstancedMesh(davitArmGeo, pierIronMat, 32);
  let lbIdx = 0;
  let dvIdx = 0;
  for (const lz of lifeboatZs) {
    for (const side of [-1, 1]) {
      const lx = side * 11.45;
      dummy.position.set(lx, 21.05, lz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      boatInst.setMatrixAt(lbIdx, dummy.matrix);
      dummy.position.set(lx, 21.45, lz);
      dummy.updateMatrix();
      coverInst.setMatrixAt(lbIdx, dummy.matrix);
      lbIdx++;
      pushTemplateOccluder(
        lifeboatPrismTemplate,
        surfaceOccluders,
        true,
        TITANIC_CENTER_X + lx,
        21.05,
        TITANIC_CENTER_Z + lz,
        1,
        1,
        1,
        Math.PI * 0.5,
        0,
        0
      );

      for (const dz of [-3.3, 3.3]) {
        dummy.position.set(side * 10.65, 20.6, lz + dz);
        dummy.rotation.set(0, 0, side * -0.22);
        dummy.updateMatrix();
        davitInst.setMatrixAt(dvIdx++, dummy.matrix);
      }
    }
  }
  shipGroup.add(boatInst, coverInst, davitInst);

  // =========================================================================
  // 5. FOUR CANTED FUNNELS & MASTS (With Real Elliptical/Cylindrical Shadow Casters!)
  // =========================================================================
  const funnelZs = [-34, -8, 18, 44];
  const funnelRake = 0.095;
  const funnelShaftGeo = regGeo(new THREE.CylinderGeometry(1.0, 1.0, 17.6, 20));
  const funnelCrownGeo = regGeo(new THREE.CylinderGeometry(1.015, 1.015, 4.1, 20));
  const funnelBoreGeo = regGeo(new THREE.CylinderGeometry(0.92, 0.92, 0.5, 16));
  const whistlePipeGeo = regGeo(new THREE.CylinderGeometry(0.11, 0.13, 18.8, 8));
  const stayGeo = regGeo(new THREE.CylinderGeometry(0.035, 0.035, 1.0, 5));
  const funnelPrismTemplate = createClosedPrismOccluderTemplate(1.0, 1.0, 19.6, 12);
  const mastPrismTemplate = createClosedPrismOccluderTemplate(0.14, 0.42, 46.5, 8);

  for (let f = 0; f < funnelZs.length; f++) {
    const fz = funnelZs[f];
    const funnelUnit = new THREE.Group();
    funnelUnit.position.set(0, 21.4, fz);
    funnelUnit.rotation.x = funnelRake;

    const casing = new THREE.Mesh(
      regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(5.6, 2.1, 7.6), 5.6, 2.1, 7.6, 3.2, 3.2)),
      superstructureWhiteMat
    );
    casing.position.set(0, 0.4, 0);
    funnelUnit.add(casing);

    const shaft = new THREE.Mesh(funnelShaftGeo, funnelBuffMat);
    shaft.scale.set(2.45, 1, 3.35);
    shaft.position.set(0, 9.2, 0);
    funnelUnit.add(shaft);

    const crown = new THREE.Mesh(funnelCrownGeo, funnelBlackMat);
    crown.scale.set(2.46, 1, 3.36);
    crown.position.set(0, 17.85, 0);
    funnelUnit.add(crown);

    const bore = new THREE.Mesh(funnelBoreGeo, funnelBlackMat);
    bore.scale.set(2.35, 1, 3.25);
    bore.position.set(0, 19.72, 0);
    funnelUnit.add(bore);

    if (f < 2) {
      const pipe = new THREE.Mesh(whistlePipeGeo, shipGoldMat);
      pipe.position.set(0, 10.0, -3.52);
      funnelUnit.add(pipe);
    }
    shipGroup.add(funnelUnit);

    const topWorldY = 39.0;
    const topZ = fz + Math.sin(funnelRake) * 17.6;
    for (const [gx, gzOff] of [
      [-9.2, -5.5],
      [9.2, -5.5],
      [-9.2, 5.5],
      [9.2, 5.5],
    ]) {
      const start = new THREE.Vector3(Math.sign(gx) * 2.3, topWorldY, topZ + Math.sign(gzOff) * 2.2);
      const end = new THREE.Vector3(gx, 19.5, fz + gzOff);
      const dir = new THREE.Vector3().subVectors(end, start);
      const len = dir.length();
      const stay = new THREE.Mesh(stayGeo, pierIronMat);
      stay.scale.set(1, len, 1);
      stay.position.copy(start).addScaledVector(dir, 0.5);
      stay.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      shipGroup.add(stay);
    }

    // Canted elliptical funnel prism + rectangular base casing occluders
    pushBoxOccluder(
      surfaceOccluders,
      true,
      TITANIC_CENTER_X,
      21.4 + Math.cos(funnelRake) * 0.4,
      TITANIC_CENTER_Z + fz + Math.sin(funnelRake) * 0.4,
      2.8,
      1.05,
      3.8,
      funnelRake,
      0,
      0
    );
    const midY = 21.4 + Math.cos(funnelRake) * 9.8;
    const midZ = TITANIC_CENTER_Z + fz + Math.sin(funnelRake) * 9.8;
    pushTemplateOccluder(
      funnelPrismTemplate,
      surfaceOccluders,
      true,
      TITANIC_CENTER_X,
      midY,
      midZ,
      2.45,
      1.0,
      3.35,
      funnelRake,
      0,
      0
    );
  }

  // Foremast & Mainmast
  const mastConfigs = [
    { z: -86, baseY: 10.6, h: 48.0, hasCrowsNest: true },
    { z: 78, baseY: 12.8, h: 45.4, hasCrowsNest: false },
  ];
  const mastTipWorld: THREE.Vector3[] = [];
  for (const mc of mastConfigs) {
    const mastGrp = new THREE.Group();
    mastGrp.position.set(0, mc.baseY, mc.z);
    mastGrp.rotation.x = 0.085;

    const lower = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.28, 0.42, mc.h * 0.65, 10)),
      shipTeakMat
    );
    lower.position.y = mc.h * 0.325;
    const upper = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.11, 0.25, mc.h * 0.38, 8)),
      funnelBlackMat
    );
    upper.position.y = mc.h * 0.81;
    const yard = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.11, 0.11, 14.5, 8)), shipTeakMat);
    yard.rotation.z = Math.PI * 0.5;
    yard.position.y = mc.h * 0.62;
    const wirelessSpreader = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.06, 0.06, 9.6, 6)),
      shipTeakMat
    );
    wirelessSpreader.rotation.z = Math.PI * 0.5;
    wirelessSpreader.position.y = mc.h - 0.8;
    const tipBeacon = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.32, 8, 8)), mastBeaconMat);
    tipBeacon.position.y = mc.h + 0.2;
    mastGrp.add(lower, upper, yard, wirelessSpreader, tipBeacon);

    if (mc.hasCrowsNest) {
      const nestGeo = new THREE.CylinderGeometry(0.86, 0.72, 1.35, 10);
      const nestUv = nestGeo.getAttribute('uv');
      for (let i = 0; i < nestUv.count; i++) {
        nestUv.setXY(i, nestUv.getX(i) * 1.6, nestUv.getY(i) * 0.45);
      }
      nestUv.needsUpdate = true;
      const nest = new THREE.Mesh(
        regGeo(nestGeo),
        superstructureWhiteMat
      );
      nest.position.set(0, 24.5, -0.55);
      const nestRim = new THREE.Mesh(
        regGeo(new THREE.CylinderGeometry(0.92, 0.92, 0.2, 10)),
        hullBlackMat
      );
      nestRim.position.set(0, 25.2, -0.55);
      mastGrp.add(nest, nestRim);
    }
    shipGroup.add(mastGrp);

    // Tall tapered mast prism shadow caster
    pushTemplateOccluder(
      mastPrismTemplate,
      surfaceOccluders,
      true,
      TITANIC_CENTER_X,
      mc.baseY + Math.cos(0.085) * 23.2,
      TITANIC_CENTER_Z + mc.z + Math.sin(0.085) * 23.2,
      1,
      1,
      1,
      0.085,
      0,
      0
    );

    const tipZ = mc.z + Math.sin(0.085) * mc.h;
    const tipY = mc.baseY + Math.cos(0.085) * mc.h;
    mastTipWorld.push(new THREE.Vector3(0, tipY, tipZ));
  }

  for (const ax of [-3.6, -1.2, 1.2, 3.6]) {
    const p1 = new THREE.Vector3(ax, mastTipWorld[0].y - 0.8, mastTipWorld[0].z);
    const p2 = new THREE.Vector3(ax, mastTipWorld[1].y - 0.8, mastTipWorld[1].z);
    const curve = new THREE.CatmullRomCurve3([
      p1,
      new THREE.Vector3(ax, Math.min(p1.y, p2.y) - 1.9, (p1.z + p2.z) * 0.5),
      p2,
    ]);
    shipGroup.add(new THREE.Mesh(regGeo(new THREE.TubeGeometry(curve, 20, 0.035, 5, false)), pierIronMat));
  }
  const riggingPairs: Array<[THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(0, mastTipWorld[0].y - 4, mastTipWorld[0].z), new THREE.Vector3(0, 14.2, -133.2)],
    [new THREE.Vector3(0, mastTipWorld[1].y - 4, mastTipWorld[1].z), new THREE.Vector3(0, 13.0, 132.5)],
  ];
  for (const [start, end] of riggingPairs) {
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    const wire = new THREE.Mesh(stayGeo, pierIronMat);
    wire.scale.set(1, len, 1);
    wire.position.copy(start).addScaledVector(dir, 0.5);
    wire.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    shipGroup.add(wire);
  }

  // =========================================================================
  // 6. INSTANCED HULL PORTHOLES (Skip Open Starboard Shell-Door Bays!)
  // =========================================================================
  const portholeTransforms: THREE.Matrix4[] = [];
  const pDummy = new THREE.Object3D();
  const deckHeights = [4.6, 7.2, 9.7];
  for (let dIdx = 0; dIdx < deckHeights.length; dIdx++) {
    const py = deckHeights[dIdx];
    for (let s = -114; s <= 118; s += 4.2) {
      if ((Math.abs(Math.round(s * 7 + dIdx * 13)) % 7) === 0) continue;
      for (const side of [-1, 1]) {
        // Never place floating portholes inside Starboard D-Deck boarding portals!
        if (side === 1 && py < 6.9 && ((s > -61 && s < -55) || (s > -21 && s < -15))) {
          continue;
        }
        const px = side * (hullHalfBeamAt(s, py) + 0.08);
        const dx = hullHalfBeamAt(s + 1.0, py) - hullHalfBeamAt(s - 1.0, py);
        const ny = Math.atan2(dx, 2.0) * side;
        pDummy.position.set(px, py, s);
        pDummy.rotation.set(0, side * Math.PI * 0.5 + ny, 0);
        pDummy.updateMatrix();
        portholeTransforms.push(pDummy.matrix.clone());
      }
    }
  }
  const portHoleGeo = regGeo(new THREE.CircleGeometry(0.28, 10));
  const portBrassGeo = regGeo(new THREE.RingGeometry(0.27, 0.36, 10));
  const portLitInst = new THREE.InstancedMesh(
    portHoleGeo,
    shipWarmWindowMat,
    portholeTransforms.length
  );
  const portBrassInst = new THREE.InstancedMesh(
    portBrassGeo,
    shipGoldMat,
    portholeTransforms.length
  );
  for (let i = 0; i < portholeTransforms.length; i++) {
    portLitInst.setMatrixAt(i, portholeTransforms[i]);
    portBrassInst.setMatrixAt(i, portholeTransforms[i]);
  }
  shipGroup.add(portLitInst, portBrassInst);

  // =========================================================================
  // 7. MOORING HAWSERS & USABLE WALKABLE BOARDING RAMPS & BRIDGES
  // =========================================================================
  const hawsers: Array<[THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(TITANIC_CENTER_X + 3.2, 13.6, 124), new THREE.Vector3(4.95, 0.62, 118)],
    [new THREE.Vector3(TITANIC_CENTER_X + 8.4, 12.8, 146), new THREE.Vector3(4.95, 0.62, 140)],
    [new THREE.Vector3(TITANIC_CENTER_X + 12.8, 11.4, 174), new THREE.Vector3(4.95, 0.62, 168)],
    [new THREE.Vector3(TITANIC_CENTER_X + 13.8, 11.0, 206), new THREE.Vector3(4.95, 0.62, 198)],
    [new THREE.Vector3(TITANIC_CENTER_X + 13.9, 11.0, 246), new THREE.Vector3(4.95, 0.62, 240)],
    [new THREE.Vector3(TITANIC_CENTER_X + 13.8, 11.0, 272), new THREE.Vector3(4.95, 0.62, 258)],
    [new THREE.Vector3(TITANIC_CENTER_X + 13.4, 11.2, 304), new THREE.Vector3(4.95, 0.62, 290)],
    [new THREE.Vector3(TITANIC_CENTER_X + 12.0, 11.4, 336), new THREE.Vector3(4.95, 0.62, 322)],
    [new THREE.Vector3(TITANIC_CENTER_X + 8.6, 12.2, 362), new THREE.Vector3(4.95, 0.62, 354)],
    [new THREE.Vector3(TITANIC_CENTER_X + 3.8, 12.6, 378), new THREE.Vector3(4.95, 0.62, 384)],
  ];
  for (const [shipPt, pierPt] of hawsers) {
    const mid = new THREE.Vector3().lerpVectors(shipPt, pierPt, 0.55);
    mid.y -= 1.35;
    const curve = new THREE.CatmullRomCurve3([shipPt, mid, pierPt]);
    shipGroup.parent!.add(
      new THREE.Mesh(regGeo(new THREE.TubeGeometry(curve, 14, 0.085, 6, false)), hawserRopeMat)
    );
    const hawserTemplate = createClosedCurveTubeOccluderTemplate(curve, 14, 0.085, 6);
    pushTemplateOccluder(hawserTemplate, surfaceOccluders, true, 0, 0, 0);
  }

  // Usable Pier-Side Boarding Ramps + Landings + Covered Gangway Bridges -> D-Deck Shell Doors!
  const boardingSignTex = regTex(buildPierSignTexture('1ST CLASS BOARDING', 'RMS TITANIC · D-DECK'));
  const boardingSignMat = regMat(
    new THREE.MeshStandardMaterial({
      map: boardingSignTex,
      emissiveMap: boardingSignTex,
      emissive: 0xdca854,
      emissiveIntensity: 0.65,
      roughness: 0.4,
    })
  );

  for (const gz of GANGWAY_ZS) {
    const rampStartZ = gz - 15.5; // 176.5 or 216.5
    const rampEndZ = gz - 2.0;    // 190.0 or 230.0
    const landEndZ = gz + 2.0;    // 194.0 or 234.0
    const rampX = 5.6;            // spans x = 4.2 .. 7.0 (2.8m wide!)
    const rampSpan = rampEndZ - rampStartZ; // 13.5m
    const rise = 3.05 - PIER_DECK_Y;        // 2.80m
    const hyp = Math.hypot(rampSpan, rise);
    const pitch = Math.atan2(rise, rampSpan); // ~11.7 deg!

    // 1. Sloped Timber Approach Ramp rising S -> N toward Upper Landing
    const appGrp = new THREE.Group();
    appGrp.position.set(rampX, PIER_DECK_Y + rise * 0.5, (rampStartZ + rampEndZ) * 0.5);
    appGrp.rotation.x = -pitch;

    const appDeck = new THREE.Mesh(regGeo(new THREE.BoxGeometry(2.8, 0.22, hyp + 0.3)), shipTeakMat);
    appDeck.position.y = -0.11;
    const appSideE = new THREE.Mesh(
      regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 1.05, hyp), 0.14, 1.05, hyp, 3.2, 3.2)),
      superstructureWhiteMat
    );
    appSideE.position.set(1.36, 0.48, 0);
    const appSideW = new THREE.Mesh(
      regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 1.05, hyp), 0.14, 1.05, hyp, 3.2, 3.2)),
      superstructureWhiteMat
    );
    appSideW.position.set(-1.36, 0.48, 0);
    const appRailE = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, 0.1, hyp)), interiorOakMat);
    appRailE.position.set(1.36, 1.02, 0);
    const appRailW = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, 0.1, hyp)), interiorOakMat);
    appRailW.position.set(-1.36, 1.02, 0);
    appGrp.add(appDeck, appSideE, appSideW, appRailE, appRailW);
    rootGroup.add(appGrp);

    // Non-slip cleat ribs & support trestle bents beneath ramp
    for (let s = 1; s <= 4; s++) {
      const t = s / 4;
      const bz = THREE.MathUtils.lerp(rampStartZ, rampEndZ, t);
      const topY = THREE.MathUtils.lerp(PIER_DECK_Y, 3.05, t) - 0.12;
      const postH = Math.max(0.2, topY - PIER_DECK_Y);
      for (const px of [4.35, 6.85]) {
        const leg = new THREE.Mesh(
          regGeo(new THREE.BoxGeometry(0.22, postH, 0.22)),
          creosotePileMat
        );
        leg.position.set(px, PIER_DECK_Y + postH * 0.5, bz);
        rootGroup.add(leg);
        pushBoxOccluder(surfaceOccluders, true, px, PIER_DECK_Y + postH * 0.5, bz, 0.11, postH * 0.5, 0.11);
      }
    }

    // Illuminated Archway Gate at Ramp Entrance (z = rampStartZ)
    for (const px of [4.32, 6.88]) {
      const archPillar = new THREE.Mesh(
        regGeo(new THREE.BoxGeometry(0.22, 3.4, 0.22)),
        pierIronMat
      );
      archPillar.position.set(px, PIER_DECK_Y + 1.7, rampStartZ + 0.15);
      const archLamp = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.18, 8, 8)), pierWarmLampMat);
      archLamp.position.set(px, PIER_DECK_Y + 3.55, rampStartZ + 0.15);
      rootGroup.add(archPillar, archLamp);
      pushBoxOccluder(surfaceOccluders, true, px, PIER_DECK_Y + 1.7, rampStartZ + 0.15, 0.11, 1.7, 0.11);
    }
    const archBanner = new THREE.Mesh(regGeo(new THREE.BoxGeometry(2.9, 0.72, 0.14)), boardingSignMat);
    archBanner.position.set(rampX, PIER_DECK_Y + 3.2, rampStartZ + 0.15);
    rootGroup.add(archBanner);
    pushBoxOccluder(surfaceOccluders, true, rampX, PIER_DECK_Y + 3.2, rampStartZ + 0.15, 1.45, 0.36, 0.07);

    // 2. Flat Timber Upper Boarding Landing (x = 4.2..7.0, z = gz-2 .. gz+2, y = 3.05)
    const landDeck = new THREE.Mesh(regGeo(new THREE.BoxGeometry(2.9, 0.28, 4.1)), shipTeakMat);
    landDeck.position.set(rampX, 3.05 - 0.14, gz);
    const landRailE = new THREE.Mesh(
      regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 1.1, 4.1), 0.14, 1.1, 4.1, 3.2, 3.2)),
      superstructureWhiteMat
    );
    landRailE.position.set(6.95, 3.05 + 0.55, gz);
    const landRailS = new THREE.Mesh(
      regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(2.9, 1.1, 0.14), 2.9, 1.1, 0.14, 3.2, 3.2)),
      superstructureWhiteMat
    );
    landRailS.position.set(rampX, 3.05 + 0.55, landEndZ);
    const landRailNW = new THREE.Mesh(
      regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 1.1, 0.5), 0.14, 1.1, 0.5, 3.2, 3.2)),
      superstructureWhiteMat
    );
    landRailNW.position.set(4.24, 3.05 + 0.55, gz - 1.9);
    rootGroup.add(landDeck, landRailE, landRailS, landRailNW);
    pushBoxOccluder(surfaceOccluders, true, 4.24, 3.05 + 0.55, gz - 1.9, 0.07, 0.55, 0.25);
    for (const px of [4.35, 6.85]) {
      for (const pz of [gz - 1.8, gz + 1.8]) {
        const leg = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.24, 2.75, 0.24)), creosotePileMat);
        leg.position.set(px, PIER_DECK_Y + 1.375, pz);
        rootGroup.add(leg);
        pushBoxOccluder(surfaceOccluders, true, px, PIER_DECK_Y + 1.375, pz, 0.12, 1.375, 0.12);
      }
    }

    // 3. Enclosed White Star Covered Gangway Bridge (x = 4.2 -> 1.1, y = 3.05 -> D_DECK_Y = 3.25)
    const brStartX = 4.2;
    const brEndX = 1.05; // extends cleanly across threshold into D-Deck reception floor!
    const brDx = brStartX - brEndX;
    const brDy = D_DECK_Y - 3.05;
    const brLen = Math.hypot(brDx, brDy);
    const brTilt = Math.atan2(brDy, brDx); // upward slope walking West (-X)

    const bridgeInner = new THREE.Group();
    bridgeInner.position.set((brStartX + brEndX) * 0.5, (3.05 + D_DECK_Y) * 0.5, gz);
    bridgeInner.rotation.z = -brTilt;

    const brDeck = new THREE.Mesh(regGeo(new THREE.BoxGeometry(brLen, 0.22, 3.3)), shipTeakMat);
    brDeck.position.y = -0.11;
    const brWallN = new THREE.Mesh(
      regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(brLen, 1.15, 0.14), brLen, 1.15, 0.14, 3.2, 3.2)),
      superstructureWhiteMat
    );
    brWallN.position.set(0, 0.58, -1.62);
    const brWallS = new THREE.Mesh(
      regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(brLen, 1.15, 0.14), brLen, 1.15, 0.14, 3.2, 3.2)),
      superstructureWhiteMat
    );
    brWallS.position.set(0, 0.58, 1.62);
    const brCanopy = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(brLen + 0.15, 0.18, 3.65)),
      mats.velvetCrimson
    );
    brCanopy.position.set(0, 2.72, 0);
    const brGlow = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(brLen - 0.3, 0.12, 0.65)),
      pierWarmLampMat
    );
    brGlow.position.set(0, 2.6, 0);
    const brCx = (brStartX + brEndX) * 0.5;
    const brCy = (3.05 + D_DECK_Y) * 0.5;
    for (const px of [-brLen * 0.4, 0, brLen * 0.4]) {
      for (const pz of [-1.6, 1.6]) {
        const post = new THREE.Mesh(
          regGeo(new THREE.BoxGeometry(0.12, 2.65, 0.12)),
          pierIronMat
        );
        post.position.set(px, 1.32, pz);
        bridgeInner.add(post);
        pushBoxOccluder(
          surfaceOccluders,
          true,
          brCx + Math.cos(brTilt) * px + Math.sin(brTilt) * 1.32,
          brCy - Math.sin(brTilt) * px + Math.cos(brTilt) * 1.32,
          gz + pz,
          0.06,
          1.325,
          0.06,
          0,
          0,
          -brTilt
        );
      }
    }
    bridgeInner.add(brDeck, brWallN, brWallS, brCanopy, brGlow);
    rootGroup.add(bridgeInner);

    // Shadow occluders for Covered Gangway Bridge Canopy, Side Walls & Pier Landing / Approach Ramp
    const appCy = PIER_DECK_Y + rise * 0.5;
    const appCz = (rampStartZ + rampEndZ) * 0.5;
    pushBoxOccluder(surfaceOccluders, true, rampX, appCy - 0.11, appCz, 1.4, 0.11, hyp * 0.5 + 0.15, -pitch, 0, 0);
    pushBoxOccluder(surfaceOccluders, true, rampX + 1.36, appCy + Math.cos(pitch) * 0.48, appCz + Math.sin(pitch) * 0.48, 0.07, 0.525, hyp * 0.5, -pitch, 0, 0);
    pushBoxOccluder(surfaceOccluders, true, rampX - 1.36, appCy + Math.cos(pitch) * 0.48, appCz + Math.sin(pitch) * 0.48, 0.07, 0.525, hyp * 0.5, -pitch, 0, 0);
    pushBoxOccluder(surfaceOccluders, true, rampX, 3.05 - 0.14, gz, 1.45, 0.14, 2.05);
    pushBoxOccluder(surfaceOccluders, true, 6.95, 3.05 + 0.55, gz, 0.07, 0.55, 2.05);
    pushBoxOccluder(surfaceOccluders, true, rampX, 3.05 + 0.55, landEndZ, 1.45, 0.55, 0.07);
    pushBoxOccluder(surfaceOccluders, true, brCx, brCy - 0.11, gz, brLen * 0.5, 0.11, 1.65, 0, 0, -brTilt);
    pushBoxOccluder(surfaceOccluders, true, brCx + Math.sin(brTilt) * 0.58, brCy + Math.cos(brTilt) * 0.58, gz - 1.62, brLen * 0.5, 0.575, 0.07, 0, 0, -brTilt);
    pushBoxOccluder(surfaceOccluders, true, brCx + Math.sin(brTilt) * 0.58, brCy + Math.cos(brTilt) * 0.58, gz + 1.62, brLen * 0.5, 0.575, 0.07, 0, 0, -brTilt);
    pushBoxOccluder(surfaceOccluders, true, brCx + Math.sin(brTilt) * 2.72, brCy + Math.cos(brTilt) * 2.72, gz, (brLen + 0.15) * 0.5, 0.09, 1.825, 0, 0, -brTilt);

    // Ramp + Landing + Bridge Colliders (prevent stepping under ramp or falling off bridge!)
    // East ramp/trestle wall (blocks from x=7.0..7.25)
    colliders.push({
      minX: 6.95,
      maxX: 7.25,
      minZ: rampStartZ + 0.2,
      maxZ: landEndZ + 0.2,
      minY: -0.2,
      maxY: 4.9,
    });
    // West ramp waterside rail
    colliders.push({
      minX: 3.92,
      maxX: 4.22,
      minZ: rampStartZ,
      maxZ: gz - 1.72,
      minY: -0.2,
      maxY: 4.9,
    });
    // Back South landing rail
    colliders.push({
      minX: 4.0,
      maxX: 7.2,
      minZ: landEndZ - 0.15,
      maxZ: landEndZ + 0.25,
      minY: -0.2,
      maxY: 4.9,
    });
    // West drop edge of landing South of bridge mouth (z = gz+1.72 .. gz+2.1)
    colliders.push({
      minX: 3.92,
      maxX: 4.22,
      minZ: gz + 1.72,
      maxZ: landEndZ + 0.2,
      minY: -0.2,
      maxY: 4.9,
    });
    // Covered Gangway Bridge North & South side rails (x = 1.0 .. 4.25)
    colliders.push(
      { minX: 1.0, maxX: 4.25, minZ: gz - 1.92, maxZ: gz - 1.62, minY: 1.8, maxY: 6.5 },
      { minX: 1.0, maxX: 4.25, minZ: gz + 1.62, maxZ: gz + 1.92, minY: 1.8, maxY: 6.5 }
    );

    // Door Jamb Steel Framing + Swung-Open Riveted Brass Shell Doors at Titanic Starboard Portal (sx = +13.7..+14.1, s = gz - 250)
    const sPortal = gz - TITANIC_CENTER_Z; // -58 or -18
    const wallX = 13.72;
    addShipBox(hullBlackMat, wallX, D_DECK_Y + 1.75, sPortal - 1.68, 0.72, 3.6, 0.36);
    addShipBox(hullBlackMat, wallX, D_DECK_Y + 1.75, sPortal + 1.68, 0.72, 3.6, 0.36);
    addShipBox(hullBlackMat, wallX, D_DECK_Y + 3.65, sPortal, 0.72, 0.45, 3.6);
    // Swung-open mahogany & brass portal doors neatly tucked against inner jambs
    addShipBox(interiorOakMat, wallX - 0.65, D_DECK_Y + 1.65, sPortal - 1.56, 1.15, 3.3, 0.14);
    addShipBox(interiorOakMat, wallX - 0.65, D_DECK_Y + 1.65, sPortal + 1.56, 1.15, 3.3, 0.14);
    addShipBox(shipGoldMat, wallX - 0.65, D_DECK_Y + 1.65, sPortal - 1.48, 0.9, 2.9, 0.04);
    addShipBox(shipGoldMat, wallX - 0.65, D_DECK_Y + 1.65, sPortal + 1.48, 0.9, 2.9, 0.04);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + wallX - 0.65, D_DECK_Y + 1.65, TITANIC_CENTER_Z + sPortal - 1.56, 0.575, 1.65, 0.07);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + wallX - 0.65, D_DECK_Y + 1.65, TITANIC_CENTER_Z + sPortal + 1.56, 0.575, 1.65, 0.07);

    // Gangway Bridge & Boarding Ramp Lights (wall-occluded via ShadowVolumeSystem!)
    lightAnchors.push(
      {
        worldPos: new THREE.Vector3(rampX, PIER_DECK_Y + 3.6, rampStartZ + 0.5),
        color: 0xffcf7e,
        baseIntensity: 24,
        distance: 26,
        decay: 1.5,
        phase: gz * 0.03,
        isUnderground: false,
        hasConeShadow: true,
        isShoreLight: true,
      },
      {
        worldPos: new THREE.Vector3(3.0, 5.4, gz),
        color: 0xffc876,
        baseIntensity: 28,
        distance: 28,
        decay: 1.5,
        phase: gz * 0.05,
        isUnderground: false,
        hasConeShadow: true,
        isShoreLight: true,
      }
    );
    shoreLightSpecs.push(
      {
        id: `ramp_arch_${gz}`,
        x: rampX,
        y: PIER_DECK_Y + 3.6,
        z: rampStartZ + 0.5,
        dx: 0,
        dy: -1,
        dz: 0,
        innerDeg: 68,
        outerDeg: 138,
        range: 26,
        color: 0xffcf7e,
        intensity: 0.12,
      },
      {
        id: `gangway_bridge_${gz}`,
        x: 3.0,
        y: 5.4,
        z: gz,
        dx: -0.34,
        dy: -0.94,
        dz: 0,
        innerDeg: 58,
        outerDeg: 122,
        range: 28,
        color: 0xffc876,
        intensity: 0.13,
      }
    );
  }

  // Dockside exterior spotlights on bow nameplate & forward/mid/aft superstructure (occluded by ship walls!)
  lightAnchors.push(
    {
      worldPos: new THREE.Vector3(-4.0, 11.5, 130),
      color: 0xffcf88,
      baseIntensity: 36,
      distance: 44,
      decay: 1.4,
      phase: 0.4,
      isUnderground: false,
      hasConeShadow: true,
      isShoreLight: true,
    },
    {
      worldPos: new THREE.Vector3(1.5, 14.0, 210),
      color: 0xffc87a,
      baseIntensity: 34,
      distance: 46,
      decay: 1.4,
      phase: 1.9,
      isUnderground: false,
      hasConeShadow: true,
      isShoreLight: true,
    },
    {
      worldPos: new THREE.Vector3(1.5, 14.0, 285),
      color: 0xffc87a,
      baseIntensity: 32,
      distance: 46,
      decay: 1.4,
      phase: 3.1,
      isUnderground: false,
      hasConeShadow: true,
      isShoreLight: true,
    }
  );
  shoreLightSpecs.push(
    {
      id: 'dock_spot_bow',
      x: -4.0,
      y: 11.5,
      z: 130,
      dx: -0.90,
      dy: -0.08,
      dz: -0.43,
      innerDeg: 38,
      outerDeg: 76,
      range: 44,
      color: 0xffcf88,
      intensity: 0.14,
    },
    {
      id: 'dock_spot_mid',
      x: 1.5,
      y: 14.0,
      z: 210,
      dx: -0.98,
      dy: -0.14,
      dz: 0,
      innerDeg: 40,
      outerDeg: 78,
      range: 46,
      color: 0xffc87a,
      intensity: 0.125,
    },
    {
      id: 'dock_spot_aft',
      x: 1.5,
      y: 14.0,
      z: 285,
      dx: -0.98,
      dy: -0.14,
      dz: 0,
      innerDeg: 40,
      outerDeg: 78,
      range: 46,
      color: 0xffc87a,
      intensity: 0.125,
    },
    // South Street Quay & Pier 54 Approach lamps (waterfront block bz=1, z=94..103.4) occluded by Titanic bow walls
    {
      id: 'quay_lamp_w2',
      x: -44,
      y: 5.64,
      z: 103.4,
      dx: 0,
      dy: -1,
      dz: 0,
      innerDeg: 72,
      outerDeg: 152,
      range: 28,
      color: 0xffc670,
      intensity: 0.125,
      skipSamePole: true,
    },
    {
      id: 'quay_lamp_w',
      x: -28,
      y: 5.64,
      z: 103.4,
      dx: 0,
      dy: -1,
      dz: 0,
      innerDeg: 72,
      outerDeg: 152,
      range: 28,
      color: 0xffc670,
      intensity: 0.125,
      skipSamePole: true,
    },
    {
      id: 'quay_lamp_c',
      x: -4,
      y: 5.64,
      z: 103.4,
      dx: 0,
      dy: -1,
      dz: 0,
      innerDeg: 72,
      outerDeg: 152,
      range: 28,
      color: 0xffc670,
      intensity: 0.125,
      skipSamePole: true,
    },
    {
      id: 'quay_lamp_approach',
      x: 3.2,
      y: 5.64,
      z: 94.0,
      dx: 0,
      dy: -1,
      dz: 0,
      innerDeg: 72,
      outerDeg: 152,
      range: 26,
      color: 0xffc670,
      intensity: 0.125,
      skipSamePole: true,
    },
    {
      id: 'quay_lamp_e',
      x: 26,
      y: 5.64,
      z: 103.4,
      dx: 0,
      dy: -1,
      dz: 0,
      innerDeg: 72,
      outerDeg: 152,
      range: 28,
      color: 0xffc670,
      intensity: 0.125,
      skipSamePole: true,
    }
  );

  // =========================================================================
  // 8. TITANIC WALKABLE INTERIOR ROOMS & GRAND STAIRCASE ATRIUM
  //    Span: local sx in [-12.0, +13.6], s in [-62.0, +4.0]
  //    Decks: D (3.25) -> Mid (5.25) -> C (7.25) -> B (11.45) -> A (15.35) -> Boat (19.40)
  // =========================================================================
  const interiorGroup = new THREE.Group();
  shipGroup.add(interiorGroup);

  const addIntMesh = (
    mat: THREE.Material,
    sx: number,
    y: number,
    s: number,
    w: number,
    h: number,
    d: number,
    ry = 0,
    rx = 0
  ) => {
    const boxGeo = new THREE.BoxGeometry(w, h, d);
    if (mat === superstructureWhiteMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 3.2, 3.2, sx, y, s);
    } else if (mat === interiorWallpaperMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 1.6, 1.6, sx, y, s);
    } else if (mat === interiorTileFloorMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 2.4, 2.4, sx, y, s);
    } else if (mat === shipCarpetMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 2.4, 2.4, sx, y, s);
    } else if (mat === interiorOakMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 2.2, 2.2, sx, y, s);
    } else if (mat === interiorWallCreamMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 3.2, 3.2, sx, y, s);
    } else if (mat === linenClothMat) {
      applyBoxWorldUVs(boxGeo, w, h, d, 1.6, 1.6, sx, y, s);
    }
    const m = new THREE.Mesh(regGeo(boxGeo), mat);
    m.position.set(sx, y, s);
    m.rotation.set(rx, ry, 0);
    interiorGroup.add(m);
    return m;
  };

  // --- Interior Floor & Stair Data Structures (Non-overlapping 2D slabs!) ---
  const shipFloors: HotelFloorSlab[] = [
    // 0: D-Deck Main Hall (Boarding Reception + Atrium + Dining Saloon)
    { minX: -12.0, maxX: 14.2, minZ: -62.0, maxZ: 4.0, y: D_DECK_Y },
    // 1: D-Deck Forward Bow Cabin Passage & Crew/Third-Class Berths (accessible through Fore Reception Doors s = -62.1)
    { minX: -8.6, maxX: 8.6, minZ: -86.0, maxZ: -62.0, y: D_DECK_Y },
    // 2: Mid-Landing (facing Honour & Glory Clock)
    { minX: -4.4, maxX: 4.4, minZ: -27.5, maxZ: -23.5, y: MID_LANDING_Y },

    // C-Deck Forward First-Class Cabin Wing (s = -62.0 .. -44.0) -> also seals D-Deck Reception Ceiling!
    { minX: -11.95, maxX: 13.38, minZ: -62.0, maxZ: -44.0, y: C_DECK_Y },

    // C-Deck Mezzanine Gallery (expanded flush to Port -11.95 & Starboard +13.38 walls — zero gaps!)
    { minX: -11.95, maxX: 13.38, minZ: -44.0, maxZ: -36.0, y: C_DECK_Y },
    { minX: -11.95, maxX: -8.4, minZ: -36.0, maxZ: -13.0, y: C_DECK_Y },
    { minX: 8.4, maxX: 13.38, minZ: -36.0, maxZ: -13.0, y: C_DECK_Y },
    { minX: -8.4, maxX: -6.2, minZ: -24.5, maxZ: -13.0, y: C_DECK_Y },
    { minX: 6.2, maxX: 8.4, minZ: -24.5, maxZ: -13.0, y: C_DECK_Y },
    { minX: -11.95, maxX: 13.38, minZ: -13.0, maxZ: 2.0, y: C_DECK_Y },

    // B-Deck Café Parisien & Promenade Gallery (sx in [-11.6, +11.6], s in [-44.0, +2.0])
    { minX: -11.6, maxX: 11.6, minZ: -44.0, maxZ: -29.0, y: B_DECK_Y },
    { minX: -11.6, maxX: -8.4, minZ: -29.0, maxZ: -23.0, y: B_DECK_Y },
    { minX: 8.4, maxX: 11.6, minZ: -29.0, maxZ: -23.0, y: B_DECK_Y },
    { minX: -8.4, maxX: -6.8, minZ: -29.0, maxZ: -13.0, y: B_DECK_Y },
    { minX: 6.8, maxX: 8.4, minZ: -29.0, maxZ: -13.0, y: B_DECK_Y },
    { minX: -11.6, maxX: 11.6, minZ: -13.0, maxZ: 2.0, y: B_DECK_Y },

    // A-Deck Dome Gallery (strictly non-overlapping: fore flanks stop at -29.5!)
    { minX: -10.2, maxX: -2.8, minZ: -39.0, maxZ: -29.5, y: A_DECK_Y },
    { minX: 2.8, maxX: 10.2, minZ: -39.0, maxZ: -29.5, y: A_DECK_Y },
    { minX: -10.2, maxX: 10.2, minZ: -29.5, maxZ: -27.2, y: A_DECK_Y },
    { minX: -10.2, maxX: -6.8, minZ: -27.2, maxZ: -13.0, y: A_DECK_Y },
    { minX: 6.8, maxX: 10.2, minZ: -27.2, maxZ: -13.0, y: A_DECK_Y },
    { minX: -10.2, maxX: 10.2, minZ: -13.0, maxZ: -5.0, y: A_DECK_Y },
  ];

  // Exterior Teak Promenades & Boat Deck walkable slabs (no marble/carpet overlay!)
  const shipExteriorFloors: HotelFloorSlab[] = [
    // B-Deck Exterior Fore & Aft Promenades (wide 6m cross-hall, 3.2m side promenades, 7m stern terrace)
    { minX: -12.0, maxX: 12.0, minZ: -62.0, maxZ: -44.0, y: B_DECK_Y },
    { minX: -12.0, maxX: 12.0, minZ: 2.0, maxZ: 8.0, y: B_DECK_Y },
    { minX: -12.0, maxX: -8.8, minZ: 8.0, maxZ: 59.5, y: B_DECK_Y },
    { minX: 8.8, maxX: 12.0, minZ: 8.0, maxZ: 59.5, y: B_DECK_Y },
    { minX: -8.8, maxX: 8.8, minZ: 52.5, maxZ: 59.5, y: B_DECK_Y },

    // A-Deck Exterior Fore, Covered Side & Aft Promenades
    { minX: -11.9, maxX: 11.9, minZ: -56.0, maxZ: -39.0, y: A_DECK_Y },
    { minX: -11.9, maxX: -10.2, minZ: -39.0, maxZ: -5.0, y: A_DECK_Y },
    { minX: 10.2, maxX: 11.9, minZ: -39.0, maxZ: -5.0, y: A_DECK_Y },
    { minX: -11.9, maxX: 11.9, minZ: -5.0, maxZ: 8.0, y: A_DECK_Y },
    { minX: -11.9, maxX: -9.2, minZ: 8.0, maxZ: 52.0, y: A_DECK_Y },
    { minX: 9.2, maxX: 11.9, minZ: 8.0, maxZ: 52.0, y: A_DECK_Y },
    { minX: -11.9, maxX: 11.9, minZ: 52.0, maxZ: 59.5, y: A_DECK_Y },

    // Boat Deck Open Weather Promenade + Dome Vestibule + Lower Command Bridge
    { minX: -11.8, maxX: -7.4, minZ: -55.0, maxZ: 58.0, y: BOAT_DECK_Y },
    { minX: 7.4, maxX: 11.8, minZ: -55.0, maxZ: 58.0, y: BOAT_DECK_Y },
    { minX: -7.4, maxX: 7.4, minZ: -55.0, maxZ: -27.2, y: BOAT_DECK_Y },
    { minX: -7.4, maxX: 7.4, minZ: -18.0, maxZ: 58.0, y: BOAT_DECK_Y },

    // Command Bridge Upper Wheelhouse & Walkable Elevated Port/Starboard Bridge Wings (y = BRIDGE_Y = 22.65)
    { minX: -4.8, maxX: 4.8, minZ: -54.8, maxZ: -50.2, y: BRIDGE_Y },
    { minX: -15.2, maxX: -4.8, minZ: -54.1, maxZ: -50.9, y: BRIDGE_Y },
    { minX: 4.8, maxX: 15.2, minZ: -54.1, maxZ: -50.9, y: BRIDGE_Y },
  ];

  const shipStairs: HotelStairFlight[] = [
    // Flight 1A: D-Deck Reception -> Mid Landing (Facing Clock!)
    { minX: -2.4, maxX: 2.4, minZ: -35.5, maxZ: -27.5, axis: 'z', dir: 1, yLow: D_DECK_Y, yHigh: MID_LANDING_Y },
    // Flights 1L & 1R: Mid Landing -> C-Deck Mezzanine
    { minX: -8.4, maxX: -4.4, minZ: -27.5, maxZ: -24.5, axis: 'x', dir: -1, yLow: MID_LANDING_Y, yHigh: C_DECK_Y },
    { minX: 4.4, maxX: 8.4, minZ: -27.5, maxZ: -24.5, axis: 'x', dir: 1, yLow: MID_LANDING_Y, yHigh: C_DECK_Y },
    // Flights 2L & 2R: C-Deck -> B-Deck Café Parisien
    { minX: -11.6, maxX: -8.4, minZ: -23.0, maxZ: -13.0, axis: 'z', dir: 1, yLow: C_DECK_Y, yHigh: B_DECK_Y },
    { minX: 8.4, maxX: 11.6, minZ: -23.0, maxZ: -13.0, axis: 'z', dir: 1, yLow: C_DECK_Y, yHigh: B_DECK_Y },
    // Flight 3: B-Deck -> A-Deck Dome Gallery
    { minX: -2.4, maxX: 2.4, minZ: -38.5, maxZ: -29.5, axis: 'z', dir: 1, yLow: B_DECK_Y, yHigh: A_DECK_Y },
    // Flights 4L & 4R: A-Deck -> Boat Deck Companionway Vestibule (flanking Dome Lightwell!)
    { minX: -6.8, maxX: -4.2, minZ: -27.2, maxZ: -18.0, axis: 'z', dir: 1, yLow: A_DECK_Y, yHigh: BOAT_DECK_Y },
    { minX: 4.2, maxX: 6.8, minZ: -27.2, maxZ: -18.0, axis: 'z', dir: 1, yLow: A_DECK_Y, yHigh: BOAT_DECK_Y },
    // Flight 5: Lower Bridge Chart Room -> Elevated Wheelhouse
    { minX: -1.35, maxX: 1.35, minZ: -50.4, maxZ: -46.4, axis: 'z', dir: -1, yLow: BOAT_DECK_Y, yHigh: BRIDGE_Y },
  ];

  // Build D-Deck Continuous Marble & Z-Fight-Free Carpet Runner (top exactly at D_DECK_Y = 3.25)
  addIntMesh(interiorTileFloorMat, 0.8, D_DECK_Y - 0.16, -29.0, 25.6, 0.32, 66.0);
  addIntMesh(shipCarpetMat, 0, D_DECK_Y + 0.011, -46.0, 4.2, 0.024, 22.0);
  addIntMesh(shipCarpetMat, 0, D_DECK_Y + 0.011, -4.0, 6.2, 0.024, 14.0);

  // Upper Interior Floor Slabs (Mid, C, B, A Decks) with inset ceiling soffits & non-overlapping carpets
  // Skip i = 0 (D-Deck main) & i = 1 (D-Deck Bow Cabin floor, built separately below)
  for (let i = 2; i < shipFloors.length; i++) {
    const fl = shipFloors[i];
    const w = fl.maxX - fl.minX;
    const d = fl.maxZ - fl.minZ;
    const fx = (fl.minX + fl.maxX) * 0.5;
    const fz = (fl.minZ + fl.maxZ) * 0.5;
    // Slight 0.004m visual inset on slab edges prevents coplanar side-face Z-fighting between abutting platforms
    addIntMesh(
      interiorTileFloorMat,
      fx,
      fl.y - 0.12,
      fz,
      Math.max(0.2, w - 0.008),
      0.24,
      Math.max(0.2, d - 0.008)
    );
    // Ceiling soffit dropped 1.5cm below marble slab underside and inset 6cm so faces never touch/fight
    addIntMesh(
      interiorWallCreamMat,
      fx,
      fl.y - 0.325,
      fz,
      Math.max(0.2, w - 0.06),
      0.14,
      Math.max(0.2, d - 0.06)
    );
    // Add carpet only for open gallery slabs (skip C-Deck Fore Cabin slab i = 3 which gets custom suite rugs + corridor runner!)
    if (i !== 3 && w >= 4.0 && d >= 4.0) {
      addIntMesh(
        shipCarpetMat,
        fx,
        fl.y + 0.011,
        fz,
        Math.max(1.8, w - 1.8),
        0.024,
        Math.max(1.8, d - 1.8)
      );
    }
    pushBoxOccluder(
      interiorOccluders,
      false,
      TITANIC_CENTER_X + fx,
      fl.y - 0.2,
      TITANIC_CENTER_Z + fz,
      w * 0.5,
      0.2,
      d * 0.5,
      0,
      0,
      0,
      true
    );
  }

  // Seal Aft Dining Saloon Ceiling gap at s = +2.0 .. +4.05 under C-Deck Aft Bulkhead!
  addIntMesh(interiorTileFloorMat, 0.72, C_DECK_Y - 0.12, 3.025, 25.3, 0.24, 2.02);
  addIntMesh(interiorWallCreamMat, 0.72, C_DECK_Y - 0.325, 3.025, 25.2, 0.14, 1.98);
  pushBoxOccluder(
    interiorOccluders,
    false,
    TITANIC_CENTER_X + 0.72,
    C_DECK_Y - 0.2,
    TITANIC_CENTER_Z + 3.025,
    12.65,
    0.2,
    1.02,
    0,
    0,
    0,
    true
  );

  // --- Helper: Builds a Z-Axis (Fore/Aft Bulkhead) Wall with Glazed Deck Access Doors & Translucent Windows ---
  const buildForeAftDeckWall = (
    sPos: number,
    yBase: number,
    wallH: number,
    minX: number,
    maxX: number,
    doorSpans: Array<[number, number]>,
    winSpans: Array<[number, number]>,
    swingDirZ: -1 | 1,
    wallMat: THREE.Material,
    isExterior = true
  ) => {
    const pushBulkheadBox = (cx: number, cy: number, cz: number, hw: number, hh: number, hd: number) => {
      if (isExterior) {
        pushSharedBoxOccluder(true, cx, cy, cz, hw, hh, hd);
      } else {
        pushBoxOccluder(interiorOccluders, false, cx, cy, cz, hw, hh, hd, 0, 0, 0, true);
      }
    };
    type Opening = { x0: number; x1: number; kind: 'door' | 'win' };
    const ops: Opening[] = [
      ...doorSpans.map(([x0, x1]) => ({ x0, x1, kind: 'door' as const })),
      ...winSpans.map(([x0, x1]) => ({ x0, x1, kind: 'win' as const })),
    ].sort((a, b) => a.x0 - b.x0);

    let cursorX = minX;
    for (const op of ops) {
      if (op.x0 > cursorX + 0.04) {
        const segW = op.x0 - cursorX;
        const cx = (cursorX + op.x0) * 0.5;
        addShipBox(wallMat, cx, yBase + wallH * 0.5, sPos, segW, wallH, 0.32);
        addShipCol(cursorX, op.x0, sPos - 0.22, sPos + 0.22, yBase - 0.2, yBase + wallH);
        pushBulkheadBox(TITANIC_CENTER_X + cx, yBase + wallH * 0.5, TITANIC_CENTER_Z + sPos, segW * 0.5, wallH * 0.5, 0.16);
      }

      const opW = op.x1 - op.x0;
      const opCx = (op.x0 + op.x1) * 0.5;
      if (op.kind === 'door') {
        const doorH = 2.65;
        const lintelH = Math.max(0.4, wallH - doorH);
        addShipBox(wallMat, opCx, yBase + doorH + lintelH * 0.5, sPos, opW, lintelH, 0.32);
        pushBulkheadBox(TITANIC_CENTER_X + opCx, yBase + doorH + lintelH * 0.5, TITANIC_CENTER_Z + sPos, opW * 0.5, lintelH * 0.5, 0.16);
        addShipBox(interiorOakMat, opCx - opW * 0.5 + 0.05, yBase + (doorH - 0.06) * 0.5, sPos, 0.1, doorH - 0.06, 0.38);
        addShipBox(interiorOakMat, opCx + opW * 0.5 - 0.05, yBase + (doorH - 0.06) * 0.5, sPos, 0.1, doorH - 0.06, 0.38);
        addShipBox(interiorOakMat, opCx, yBase + doorH, sPos, opW + 0.08, 0.12, 0.38);
        addShipBox(shipGoldMat, opCx, yBase + 0.018, sPos, opW - 0.22, 0.02, 0.38);
        const leafLen = Math.min(1.05, opW * 0.44);
        for (const side of [-1, 1] as const) {
          const lx = opCx + side * (opW * 0.5 - 0.08);
          const lz = sPos + swingDirZ * (leafLen * 0.5 + 0.18);
          addShipBox(interiorOakMat, lx, yBase + 1.255, lz, 0.1, 2.47, leafLen);
          pushBulkheadBox(TITANIC_CENTER_X + lx, yBase + 1.255, TITANIC_CENTER_Z + lz, 0.05, 1.235, leafLen * 0.5);
          const dPane = addShipBox(
            shipWindowGlassMat,
            lx,
            yBase + 1.55,
            lz,
            0.04,
            1.35,
            Math.max(0.3, leafLen - 0.24)
          );
          dPane.renderOrder = 3;
          addShipBox(shipGoldMat, lx, yBase + 0.25, lz, 0.12, 0.35, Math.max(0.3, leafLen - 0.18));
          addShipBox(shipGoldMat, lx, yBase + 1.12, lz + swingDirZ * (leafLen * 0.25), 0.16, 0.18, 0.06);
        }
      } else {
        const sillH = 1.05;
        const winH = 1.75;
        const headH = Math.max(0.4, wallH - sillH - winH);
        addShipBox(wallMat, opCx, yBase + sillH * 0.5, sPos, opW, sillH, 0.32);
        pushBulkheadBox(TITANIC_CENTER_X + opCx, yBase + sillH * 0.5, TITANIC_CENTER_Z + sPos, opW * 0.5, sillH * 0.5, 0.16);
        addShipBox(
          wallMat,
          opCx,
          yBase + sillH + winH + headH * 0.5,
          sPos,
          opW,
          headH,
          0.32
        );
        pushBulkheadBox(TITANIC_CENTER_X + opCx, yBase + sillH + winH + headH * 0.5, TITANIC_CENTER_Z + sPos, opW * 0.5, headH * 0.5, 0.16);
        addShipBox(interiorOakMat, opCx, yBase + sillH + 0.04, sPos, opW - 0.01, 0.08, 0.38);
        addShipBox(interiorOakMat, opCx, yBase + sillH + winH - 0.04, sPos, opW - 0.01, 0.08, 0.38);
        addShipBox(interiorOakMat, opCx, yBase + sillH + winH * 0.5, sPos, 0.09, winH - 0.16, 0.12);
        addShipBox(interiorOakMat, opCx, yBase + sillH + winH * 0.72, sPos, opW - 0.02, 0.07, 0.12);
        pushBulkheadBox(TITANIC_CENTER_X + opCx, yBase + sillH + 0.04, TITANIC_CENTER_Z + sPos, opW * 0.5, 0.04, 0.19);
        pushBulkheadBox(TITANIC_CENTER_X + opCx, yBase + sillH + winH - 0.04, TITANIC_CENTER_Z + sPos, opW * 0.5, 0.04, 0.19);
        pushBulkheadBox(TITANIC_CENTER_X + opCx, yBase + sillH + winH * 0.5, TITANIC_CENTER_Z + sPos, 0.055, winH * 0.5, 0.07);
        pushBulkheadBox(TITANIC_CENTER_X + opCx, yBase + sillH + winH * 0.72, TITANIC_CENTER_Z + sPos, opW * 0.5, 0.04, 0.07);
        const wPane = addShipBox(shipWindowGlassMat, opCx, yBase + sillH + winH * 0.5, sPos, opW - 0.06, winH - 0.16, 0.05);
        wPane.renderOrder = 3;
        addShipCol(op.x0, op.x1, sPos - 0.22, sPos + 0.22, yBase - 0.2, yBase + wallH);
      }
      cursorX = op.x1;
    }
    if (maxX > cursorX + 0.04) {
      const segW = maxX - cursorX;
      const cx = (cursorX + maxX) * 0.5;
      addShipBox(wallMat, cx, yBase + wallH * 0.5, sPos, segW, wallH, 0.32);
      addShipCol(cursorX, maxX, sPos - 0.22, sPos + 0.22, yBase - 0.2, yBase + wallH);
      pushBulkheadBox(TITANIC_CENTER_X + cx, yBase + wallH * 0.5, TITANIC_CENTER_Z + sPos, segW * 0.5, wallH * 0.5, 0.16);
    }
  };

  // --- Helper: Builds an X-Axis Side Wall (Port/Starboard) with Real Translucent Promenade Windows ---
  const buildGlazedSideWall = (
    wx: number,
    yBase: number,
    wallH: number,
    sStart: number,
    sEnd: number,
    bayPitch: number,
    pierW: number,
    wallMat: THREE.Material
  ) => {
    const span = sEnd - sStart;
    const count = Math.max(1, Math.round(span / bayPitch));
    const step = span / count;
    const sillH = 1.05;
    const winH = 1.75;
    const headH = Math.max(0.35, wallH - sillH - winH);

    addShipBox(wallMat, wx, yBase + sillH * 0.5, (sStart + sEnd) * 0.5, 0.3, sillH, span);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + wx, yBase + sillH * 0.5, TITANIC_CENTER_Z + (sStart + sEnd) * 0.5, 0.15, sillH * 0.5, span * 0.5);
    addShipBox(
      wallMat,
      wx,
      yBase + sillH + winH + headH * 0.5,
      (sStart + sEnd) * 0.5,
      0.3,
      headH,
      span
    );
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + wx, yBase + sillH + winH + headH * 0.5, TITANIC_CENTER_Z + (sStart + sEnd) * 0.5, 0.15, headH * 0.5, span * 0.5);

    for (let k = 0; k <= count; k++) {
      const ps =
        k === 0
          ? sStart + pierW * 0.25
          : k === count
            ? sEnd - pierW * 0.25
            : sStart + k * step;
      const pw = k === 0 || k === count ? pierW * 0.5 : pierW;
      addShipBox(wallMat, wx, yBase + sillH + winH * 0.5, ps, 0.32, winH, pw);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + wx, yBase + sillH + winH * 0.5, TITANIC_CENTER_Z + ps, 0.16, winH * 0.5, pw * 0.5);
    }
    for (let k = 0; k < count; k++) {
      const ws = sStart + (k + 0.5) * step;
      const openD = step - pierW;
      addShipBox(interiorOakMat, wx, yBase + sillH + 0.038, ws, 0.36, 0.072, openD - 0.01);
      addShipBox(interiorOakMat, wx, yBase + sillH + winH - 0.038, ws, 0.36, 0.072, openD - 0.01);
      addShipBox(interiorOakMat, wx, yBase + sillH + winH * 0.5, ws, 0.1, winH - 0.15, 0.08);
      addShipBox(interiorOakMat, wx, yBase + sillH + winH * 0.72, ws, 0.1, 0.07, openD - 0.01);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + wx, yBase + sillH + 0.04, TITANIC_CENTER_Z + ws, 0.18, 0.04, openD * 0.5);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + wx, yBase + sillH + winH - 0.04, TITANIC_CENTER_Z + ws, 0.18, 0.04, openD * 0.5);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + wx, yBase + sillH + winH * 0.5, TITANIC_CENTER_Z + ws, 0.06, (winH - 0.08) * 0.5, 0.05);
      pushSharedBoxOccluder(true, TITANIC_CENTER_X + wx, yBase + sillH + winH * 0.72, TITANIC_CENTER_Z + ws, 0.06, 0.04, openD * 0.5);
      const pane = addShipBox(
        shipWindowGlassMat,
        wx,
        yBase + sillH + winH * 0.5,
        ws,
        0.05,
        winH - 0.15,
        openD - 0.04
      );
      pane.renderOrder = 3;
    }
  };

  // --- Helper: Builds an X-Axis Interior Partition Wall with Openable Doorways ---
  const buildInteriorSideDoorWall = (
    wx: number,
    yBase: number,
    wallH: number,
    sMin: number,
    sMax: number,
    doorSpans: Array<[number, number]>,
    swingDirX: -1 | 1,
    wallMat: THREE.Material
  ) => {
    const ops = [...doorSpans].sort((a, b) => a[0] - b[0]);
    let cursorZ = sMin;
    for (const [z0, z1] of ops) {
      if (z0 > cursorZ + 0.04) {
        const segD = z0 - cursorZ;
        const cz = (cursorZ + z0) * 0.5;
        addShipBox(wallMat, wx, yBase + wallH * 0.5, cz, 0.28, wallH, segD);
        addShipBox(interiorOakMat, wx - 0.15, yBase + 0.68, cz, 0.04, 1.36, segD);
        addShipBox(interiorOakMat, wx + 0.15, yBase + 0.68, cz, 0.04, 1.36, segD);
        addShipCol(wx - 0.22, wx + 0.22, cursorZ, z0, yBase - 0.2, yBase + wallH);
        pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + wx, yBase + wallH * 0.5, TITANIC_CENTER_Z + cz, 0.14, wallH * 0.5, segD * 0.5, 0, 0, 0, true);
      }
      const doorH = 2.65;
      const opD = z1 - z0;
      const opCz = (z0 + z1) * 0.5;
      const lintelH = Math.max(0.4, wallH - doorH);
      addShipBox(wallMat, wx, yBase + doorH + lintelH * 0.5, opCz, 0.28, lintelH, opD);
      pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + wx, yBase + doorH + lintelH * 0.5, TITANIC_CENTER_Z + opCz, 0.14, lintelH * 0.5, opD * 0.5, 0, 0, 0, true);
      addShipBox(interiorOakMat, wx, yBase + (doorH - 0.06) * 0.5, z0 + 0.05, 0.34, doorH - 0.06, 0.1);
      addShipBox(interiorOakMat, wx, yBase + (doorH - 0.06) * 0.5, z1 - 0.05, 0.34, doorH - 0.06, 0.1);
      addShipBox(interiorOakMat, wx, yBase + doorH, opCz, 0.34, 0.12, opD + 0.06);
      const leafLen = Math.min(0.95, opD * 0.42);
      for (const side of [-1, 1] as const) {
        const lz = opCz + side * (opD * 0.5 - 0.08);
        const lx = wx + swingDirX * (leafLen * 0.5 + 0.18);
        addShipBox(interiorOakMat, lx, yBase + 1.25, lz, leafLen, 2.45, 0.08);
        addShipBox(shipGoldMat, lx + swingDirX * (leafLen * 0.25), yBase + 1.12, lz, 0.06, 0.16, 0.14);
      }
      cursorZ = z1;
    }
    if (sMax > cursorZ + 0.04) {
      const segD = sMax - cursorZ;
      const cz = (cursorZ + sMax) * 0.5;
      addShipBox(wallMat, wx, yBase + wallH * 0.5, cz, 0.28, wallH, segD);
      addShipBox(interiorOakMat, wx - 0.15, yBase + 0.68, cz, 0.04, 1.36, segD);
      addShipBox(interiorOakMat, wx + 0.15, yBase + 0.68, cz, 0.04, 1.36, segD);
      addShipCol(wx - 0.22, wx + 0.22, cursorZ, sMax, yBase - 0.2, yBase + wallH);
      pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + wx, yBase + wallH * 0.5, TITANIC_CENTER_Z + cz, 0.14, wallH * 0.5, segD * 0.5, 0, 0, 0, true);
    }
  };

  // --- Enclosure Interior Walls & Bulkheads ---
  // D-Deck Fore Bulkhead (s = -62.1) OPENED with central Double Saloon Doors leading to Bow Cabin Passage (-86..-62)!
  buildForeAftDeckWall(
    -62.1,
    D_DECK_Y,
    4.0,
    -12.1,
    13.7,
    [[-2.0, 2.0]],
    [],
    -1,
    interiorOakMat,
    false
  );
  // C-Deck Fore Bulkhead (s = -62.1, y = C_DECK_Y..11.25) solid oak wall with leaded windows
  addIntMesh(interiorOakMat, 0.725, C_DECK_Y + 2.0, -62.1, 25.29, 4.0, 0.35);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X + 0.8, C_DECK_Y + 2.0, TITANIC_CENTER_Z - 62.1, 12.9, 2.0, 0.18);
  addShipCol(-12.5, 14.2, -62.6, -61.8, C_DECK_Y - 0.3, 11.4);
  for (const wxFore of [-7.0, 0.0, 7.6]) {
    addIntMesh(shipWarmWindowMat, wxFore, C_DECK_Y + 2.32, -61.88, 1.82, 1.30, 0.08);
    addIntMesh(interiorOakMat, wxFore, C_DECK_Y + 1.63, -61.84, 2.04, 0.1, 0.14);
    addIntMesh(interiorOakMat, wxFore, C_DECK_Y + 3.01, -61.84, 2.04, 0.1, 0.14);
  }

  // D-Deck Aft Bulkhead (s = +4.1) OPENED cleanly onto the Engine Room Forward Observation Balcony!
  buildForeAftDeckWall(
    4.1,
    D_DECK_Y,
    4.0,
    -12.1,
    13.7,
    [[-2.0, 2.0]],
    [],
    -1,
    interiorOakMat,
    false
  );
  // C-Deck Aft solid bulkhead backing (s = +4.1, y = C_DECK_Y..11.25)
  addIntMesh(interiorOakMat, 0.725, C_DECK_Y + 2.0, 4.1, 25.29, 4.0, 0.35);
  // C-Deck Aft bulkhead (s = +2.1, full width cleanly between -11.92..+13.37 walls)
  addIntMesh(interiorWallpaperMat, 0.725, C_DECK_Y + 2.0, 2.1, 25.29, 4.0, 0.32);

  // Port inner hull paneling (sx = -12.1) + Starboard inner hull paneling (sx = +13.55, split around Portals -59.5..-56.5 and -19.5..-16.5!)
  addIntMesh(interiorWallpaperMat, -12.1, 7.2, -29.0, 0.35, 8.1, 65.84);
  addIntMesh(interiorOakMat, -11.9, D_DECK_Y + 0.72, -29.0, 0.08, 1.44, 65.8);
  addIntMesh(interiorOakMat, -11.9, C_DECK_Y + 0.68, -30.0, 0.08, 1.36, 63.8);
  const stbdWallSegs: Array<[number, number]> = [
    [-61.92, -59.5],
    [-56.5, -19.5],
    [-16.5, 3.92],
  ];
  for (const [sA, sB] of stbdWallSegs) {
    const len = sB - sA;
    const mid = (sA + sB) * 0.5;
    addIntMesh(interiorWallpaperMat, 13.55, 7.2, mid, 0.35, 8.1, len);
    addIntMesh(interiorOakMat, 13.35, D_DECK_Y + 0.72, mid, 0.08, 1.44, len);
    addIntMesh(interiorOakMat, 13.35, C_DECK_Y + 0.68, mid, 0.08, 1.36, len);
  }
  for (const sPort of [-58, -18]) {
    addIntMesh(interiorWallpaperMat, 13.55, 9.1, sPort, 0.35, 4.3, 2.99);
  }

  // D-Deck & C-Deck Recessed Multi-Pane Leaded Windows (extending all the way forward into C-Deck Suites!)
  for (let s = -52; s <= 0; s += 6.5) {
    if (Math.abs(s + 18) < 2.8) continue;
    for (const side of [-1, 1]) {
      const wx = side < 0 ? -11.86 : 13.32;
      const inDir = side < 0 ? 1 : -1;
      addIntMesh(shipWarmWindowMat, wx, D_DECK_Y + 2.38, s, 0.08, 1.32, 1.82);
      addIntMesh(interiorOakMat, wx + inDir * 0.04, D_DECK_Y + 1.68, s, 0.14, 0.1, 2.08);
      addIntMesh(interiorOakMat, wx + inDir * 0.04, D_DECK_Y + 3.08, s, 0.14, 0.1, 2.08);
      addIntMesh(interiorOakMat, wx + inDir * 0.04, D_DECK_Y + 2.38, s - 0.96, 0.14, 1.42, 0.14);
      addIntMesh(interiorOakMat, wx + inDir * 0.04, D_DECK_Y + 2.38, s + 0.96, 0.14, 1.42, 0.14);
      addIntMesh(interiorOakMat, wx + inDir * 0.05, D_DECK_Y + 2.38, s, 0.05, 1.32, 0.07);
      addIntMesh(interiorOakMat, wx + inDir * 0.05, D_DECK_Y + 2.45, s, 0.05, 0.07, 1.82);
    }
  }
  for (let s = -59; s <= -1; s += 6.5) {
    for (const side of [-1, 1]) {
      const wx = side < 0 ? -11.86 : 13.32;
      const inDir = side < 0 ? 1 : -1;
      addIntMesh(shipWarmWindowMat, wx, C_DECK_Y + 2.32, s, 0.08, 1.30, 1.72);
      addIntMesh(interiorOakMat, wx + inDir * 0.04, C_DECK_Y + 1.63, s, 0.14, 0.1, 1.98);
      addIntMesh(interiorOakMat, wx + inDir * 0.04, C_DECK_Y + 3.01, s, 0.14, 0.1, 1.98);
      addIntMesh(interiorOakMat, wx + inDir * 0.04, C_DECK_Y + 2.32, s - 0.90, 0.14, 1.38, 0.14);
      addIntMesh(interiorOakMat, wx + inDir * 0.04, C_DECK_Y + 2.32, s + 0.90, 0.14, 1.38, 0.14);
      addIntMesh(interiorOakMat, wx + inDir * 0.05, C_DECK_Y + 2.32, s, 0.05, 1.30, 0.07);
    }
  }

  // B-Deck Real Glazed Side Window Walls (sx = ±11.75, strictly between fore/aft bulkhead inner faces s = -43.84..+1.84, y <= 15.085)
  for (const side of [-1, 1] as const) {
    buildGlazedSideWall(side * 11.75, B_DECK_Y, 3.635, -43.84, 1.84, 4.568, 0.9, superstructureWhiteMat);
  }
  // B-Deck Fore Bulkhead (s = -44.0) with Central Fore Deck Access Double Door + Windows (owns outer corners ±11.90)
  buildForeAftDeckWall(
    -44.0,
    B_DECK_Y,
    3.635,
    -11.90,
    11.90,
    [[-1.8, 1.8]],
    [
      [-9.6, -6.2],
      [-5.2, -2.6],
      [2.6, 5.2],
      [6.2, 9.6],
    ],
    -1,
    superstructureWhiteMat
  );
  // B-Deck Aft Bulkhead (s = +2.0) with Wide Port, Central & Starboard Aft Deck Access Doors + Windows (owns outer corners ±11.90)
  buildForeAftDeckWall(
    2.0,
    B_DECK_Y,
    3.635,
    -11.90,
    11.90,
    [
      [-11.2, -8.8],
      [-2.4, 2.4],
      [8.8, 11.2],
    ],
    [
      [-8.0, -3.2],
      [3.2, 8.0],
    ],
    1,
    superstructureWhiteMat
  );

  // A-Deck Real Glazed Side Promenade Window Walls (sx = ±10.20, strictly between -38.84..-5.16, y <= 19.055 below Boat Deck teak)
  for (const side of [-1, 1] as const) {
    buildGlazedSideWall(side * 10.20, A_DECK_Y, 3.705, -38.84, -5.16, 4.21, 0.85, superstructureWhiteMat);
  }
  // A-Deck Fore Bulkhead (s = -39.0) with Twin Fore Deck Access Doors ([-7.6,-5.4], [5.4,7.6]) + Windows (owns outer corners ±10.35)
  buildForeAftDeckWall(
    -39.0,
    A_DECK_Y,
    3.705,
    -10.35,
    10.35,
    [
      [-7.6, -5.4],
      [5.4, 7.6],
    ],
    [
      [-9.8, -8.1],
      [-4.8, -3.1],
      [-2.1, 2.1],
      [3.1, 4.8],
      [8.1, 9.8],
    ],
    -1,
    superstructureWhiteMat
  );
  // A-Deck Aft Bulkhead (s = -5.0) with Wide Port, Central & Starboard Aft Deck Access Doors + Windows (owns outer corners ±10.35)
  buildForeAftDeckWall(
    -5.0,
    A_DECK_Y,
    3.705,
    -10.35,
    10.35,
    [
      [-9.9, -7.4],
      [-2.4, 2.4],
      [7.4, 9.9],
    ],
    [
      [-6.8, -3.0],
      [3.0, 6.8],
    ],
    1,
    superstructureWhiteMat
  );

  // Interior Hull & Boundary Colliders (Aligned cleanly to real walls across D/C/B/A!)
  addShipCol(-12.6, -11.75, -62.5, 4.5, D_DECK_Y - 0.5, 11.4); // Port D/C wall
  addShipCol(-12.5, 14.2, 3.85, 4.6, C_DECK_Y - 0.3, 11.4);     // Aft C-Deck bulkhead above D-Deck engine doorway
  addShipCol(-12.2, 13.8, 1.85, 2.4, C_DECK_Y - 0.5, B_DECK_Y - 0.15); // Aft C-Deck wall
  // Starboard wall colliders around Open Portals (-59.5..-56.5 and -19.5..-16.5)
  addShipCol(13.3, 14.2, -62.5, -59.5, D_DECK_Y - 0.5, 11.4);
  addShipCol(13.3, 14.2, -56.5, -19.5, D_DECK_Y - 0.5, 11.4);
  addShipCol(13.3, 14.2, -16.5, 4.5, D_DECK_Y - 0.5, 11.4);
  addShipCol(13.3, 14.2, -59.5, -56.5, C_DECK_Y - 0.3, 11.4); // C-Deck solid above fore portal
  addShipCol(13.3, 14.2, -19.5, -16.5, C_DECK_Y - 0.3, 11.4); // C-Deck solid above aft portal
  addShipCol(-12.4, -11.78, -62.5, 2.5, C_DECK_Y - 0.5, B_DECK_Y - 0.15); // Upper C Port boundary
  addShipCol(13.25, 13.85, -62.5, 2.5, C_DECK_Y - 0.5, B_DECK_Y - 0.15);  // Upper C Starboard boundary (flush with 13.55!)
  addShipCol(-12.02, -11.62, -44.2, 2.2, B_DECK_Y - 0.05, A_DECK_Y - 0.15); // B-Deck Port Glazed Window Wall
  addShipCol(11.62, 12.02, -44.2, 2.2, B_DECK_Y - 0.05, A_DECK_Y - 0.15);   // B-Deck Starboard Glazed Window Wall
  addShipCol(-10.45, -10.0, -39.2, -4.8, A_DECK_Y - 0.3, BOAT_DECK_Y - 0.2); // A-Deck Port Glazed Window Wall
  addShipCol(10.0, 10.45, -39.2, -4.8, A_DECK_Y - 0.3, BOAT_DECK_Y - 0.2);   // A-Deck Starboard Glazed Window Wall

  // Exterior & Interior Structural Occluders for Moonlight & Baked Dynamic Interior Cones
  pushSharedBoxOccluder(true, TITANIC_CENTER_X + 0.8, C_DECK_Y + 2.0, TITANIC_CENTER_Z + 4.02, 12.9, 2.0, 0.18);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X + 0.75, C_DECK_Y + 2.0, TITANIC_CENTER_Z + 2.1, 12.75, 2.0, 0.16);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X - 12.1, 7.2, TITANIC_CENTER_Z - 29.0, 0.2, 4.1, 33.2, 0, 0, 0, true);
  for (const [sA, sB] of stbdWallSegs) {
    pushBoxOccluder(
      interiorOccluders,
      false,
      TITANIC_CENTER_X + 13.55,
      7.2,
      TITANIC_CENTER_Z + (sA + sB) * 0.5,
      0.2,
      4.1,
      (sB - sA) * 0.5,
      0,
      0,
      0,
      true
    );
  }
  // Boat Deck Dome Vestibule walls, Skylight Curb & Inner A-Deck Ceiling Slabs for interior shadows + moonlight shafts
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 20.9, TITANIC_CENTER_Z - 27.40, 7.4, 1.5, 0.20);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 20.9, TITANIC_CENTER_Z - 13.2, 7.4, 1.5, 0.225);
  for (const side of [-1, 1] as const) {
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 4.2, 22.6, TITANIC_CENTER_Z - 21.0, 0.28, 0.6, 5.3);
  }
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 22.6, TITANIC_CENTER_Z - 26.5, 4.45, 0.6, 0.28);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 22.6, TITANIC_CENTER_Z - 15.5, 4.45, 0.6, 0.28);
  // Mid/Aft Boat Deck roof slab & narrow outer strips covering A-Deck (Fore Boat Deck slab already pushed above!)
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, BOAT_DECK_Y - 0.17, TITANIC_CENTER_Z + 20.0, 7.4, 0.17, 38.0);
  for (const side of [-1, 1] as const) {
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + side * 7.1, BOAT_DECK_Y - 0.17, TITANIC_CENTER_Z - 22.6, 0.3, 0.17, 4.6);
  }

  // --- Sculpted Grand Staircase Flights (Oak Treads, Z-Fight-Free Velvet Runners, Balustrades) ---
  const buildShipStairMesh = (st: HotelStairFlight, steps: number) => {
    const wX = st.maxX - st.minX;
    const dZ = st.maxZ - st.minZ;
    const span = st.axis === 'z' ? dZ : wX;
    const run = span / steps;
    const rise = (st.yHigh - st.yLow) / steps;

    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      const topY = st.yLow + (k + 1) * rise;
      const stepH = rise + 0.16;
      const cy = topY - stepH * 0.5;
      const off = (st.dir === 1 ? t : 1 - t) * span;
      const isTopStep = k === steps - 1;
      const treadRun = isTopStep ? run : run + 0.04;
      const carpetRun = Math.max(0.08, run - 0.02);

      if (st.axis === 'z') {
        const sz = st.minZ + off;
        const cx = (st.minX + st.maxX) * 0.5;
        addIntMesh(interiorOakMat, cx, cy, sz, wX, stepH, treadRun);
        addIntMesh(shipCarpetMat, cx, topY + 0.016, sz, wX * 0.65, 0.018, carpetRun);
      } else {
        const sx = st.minX + off;
        const cz = (st.minZ + st.maxZ) * 0.5;
        addIntMesh(interiorOakMat, sx, cy, cz, treadRun, stepH, dZ);
        addIntMesh(shipCarpetMat, sx, topY + 0.016, cz, carpetRun, 0.018, dZ * 0.65);
      }
    }

    const railLen = Math.hypot(span, st.yHigh - st.yLow);
    const slope = Math.atan2(st.yHigh - st.yLow, span);
    const midY = (st.yLow + st.yHigh) * 0.5 + 0.96;
    for (const side of [-1, 1] as const) {
      if (st.axis === 'z') {
        const rx = side < 0 ? st.minX + 0.08 : st.maxX - 0.08;
        const czMid = (st.minZ + st.maxZ) * 0.5;
        addIntMesh(interiorOakMat, rx, midY, czMid, 0.12, 0.1, railLen, 0, st.dir === 1 ? -slope : slope);
      } else {
        const rz = side < 0 ? st.minZ + 0.08 : st.maxZ - 0.08;
        const cxMid = (st.minX + st.maxX) * 0.5;
        const m = addIntMesh(interiorOakMat, cxMid, midY, rz, railLen, 0.1, 0.12);
        m.rotation.z = st.dir === 1 ? slope : -slope;
      }
    }
  };

  buildShipStairMesh(shipStairs[0], 12);
  buildShipStairMesh(shipStairs[1], 10);
  buildShipStairMesh(shipStairs[2], 10);
  buildShipStairMesh(shipStairs[3], 18);
  buildShipStairMesh(shipStairs[4], 18);
  buildShipStairMesh(shipStairs[5], 16);
  buildShipStairMesh(shipStairs[6], 16);
  buildShipStairMesh(shipStairs[7], 16);
  buildShipStairMesh(shipStairs[8], 14);
  addShipCol(-1.68, -1.44, -50.32, -46.3, BOAT_DECK_Y - 0.1, BRIDGE_Y + 0.4);
  addShipCol(1.44, 1.68, -50.32, -46.3, BOAT_DECK_Y - 0.1, BRIDGE_Y + 0.4);

  // Under-stair oak enclosures & colliders prevent walking under low treads and getting trapped on Flights 2L/2R, 3, and 5!
  addIntMesh(interiorOakMat, 0, (BOAT_DECK_Y + 0.04 + 20.85) * 0.5, -49.6, 2.76, 1.41, 1.6);
  addShipCol(-1.42, 1.42, -50.4, -48.8, BOAT_DECK_Y - 0.1, 20.85);
  addIntMesh(interiorOakMat, 0, (B_DECK_Y + 0.03 + 13.10) * 0.5, -30.95, 4.9, 1.62, 2.9);
  addShipCol(-2.48, 2.48, -32.4, -29.5, B_DECK_Y - 0.1, 13.10);
  for (const side of [-1, 1] as const) {
    addIntMesh(interiorOakMat, side * 10.0, (C_DECK_Y + 9.15) * 0.5, -14.9, 3.16, 1.90, 3.8);
    addShipCol(side < 0 ? -11.6 : 8.4, side < 0 ? -8.4 : 11.6, -16.8, -13.0, C_DECK_Y - 0.1, 9.15);
    // Outer side oak skirt & safety collider on Flights 2L & 2R so player cannot step off onto C-Deck
    addIntMesh(interiorOakMat, side * 11.71, (C_DECK_Y + B_DECK_Y - 0.28) * 0.5, -18.0, 0.22, B_DECK_Y - 0.28 - C_DECK_Y, 9.96);
    addShipCol(side < 0 ? -11.82 : 11.62, side < 0 ? -11.62 : 11.82, -22.85, -13.10, C_DECK_Y - 0.1, B_DECK_Y + 1.2);
  }

  // Solid mahogany side-skirt carriages & stair side-wall colliders on Grand Staircase flights (flush outside stair openings!)
  addIntMesh(interiorOakMat, -2.35, (D_DECK_Y + MID_LANDING_Y) * 0.5 - 0.35, -31.5, 0.16, 1.5, 8.0);
  addIntMesh(interiorOakMat, 2.35, (D_DECK_Y + MID_LANDING_Y) * 0.5 - 0.35, -31.5, 0.16, 1.5, 8.0);
  addShipCol(-2.66, -2.46, -35.35, -27.60, D_DECK_Y - 0.1, MID_LANDING_Y + 1.2);
  addShipCol(2.46, 2.66, -35.35, -27.60, D_DECK_Y - 0.1, MID_LANDING_Y + 1.2);
  addShipCol(-8.35, -4.45, -27.62, -27.45, MID_LANDING_Y - 0.1, C_DECK_Y + 1.2);
  addShipCol(-8.35, -4.45, -24.55, -24.38, MID_LANDING_Y - 0.1, C_DECK_Y + 1.2);
  addShipCol(4.45, 8.35, -27.62, -27.45, MID_LANDING_Y - 0.1, C_DECK_Y + 1.2);
  addShipCol(4.45, 8.35, -24.55, -24.38, MID_LANDING_Y - 0.1, C_DECK_Y + 1.2);
  addShipCol(-8.36, -8.18, -22.85, -13.10, C_DECK_Y - 0.1, B_DECK_Y + 1.2);
  addShipCol(8.18, 8.36, -22.85, -13.10, C_DECK_Y - 0.1, B_DECK_Y + 1.2);
  addShipCol(-2.68, -2.48, -38.35, -29.60, B_DECK_Y - 0.1, A_DECK_Y + 1.2);
  addShipCol(2.48, 2.68, -38.35, -29.60, B_DECK_Y - 0.1, A_DECK_Y + 1.2);
  addShipCol(-7.00, -6.82, -27.15, -18.08, A_DECK_Y - 0.1, BOAT_DECK_Y + 1.2);
  addShipCol(-4.18, -4.00, -27.15, -18.08, A_DECK_Y - 0.1, BOAT_DECK_Y + 1.2);
  addShipCol(4.00, 4.18, -27.15, -18.08, A_DECK_Y - 0.1, BOAT_DECK_Y + 1.2);
  addShipCol(6.82, 7.00, -27.15, -18.08, A_DECK_Y - 0.1, BOAT_DECK_Y + 1.2);

  // Atrium Balcony Balustrades, Safety Colliders & Shadow Occluder Rails
  const addBalustrade = (x1: number, x2: number, z1: number, z2: number, floorY: number) => {
    const cx = (x1 + x2) * 0.5;
    const cz = (z1 + z2) * 0.5;
    const dx = Math.abs(x2 - x1);
    const dz = Math.abs(z2 - z1);
    const isX = dx >= dz;
    addIntMesh(interiorOakMat, cx, floorY + 0.96, cz, isX ? dx : 0.14, 0.1, isX ? 0.14 : dz);
    addIntMesh(shipGoldMat, cx, floorY + 0.48, cz, isX ? dx : 0.08, 0.88, isX ? 0.08 : dz);
    // Keep balustrade colliders flush to endpoint span [x1..x2] / [z1..z2] without end-cap protrusion into stair openings
    addShipCol(
      isX ? Math.min(x1, x2) : x1 - 0.08,
      isX ? Math.max(x1, x2) : x1 + 0.08,
      isX ? z1 - 0.08 : Math.min(z1, z2),
      isX ? z1 + 0.08 : Math.max(z1, z2),
      floorY - 0.1,
      floorY + 1.5
    );
    pushBoxOccluder(
      interiorOccluders,
      false,
      TITANIC_CENTER_X + cx,
      floorY + 0.52,
      TITANIC_CENTER_Z + cz,
      Math.max(0.08, (isX ? dx : 0.14) * 0.5),
      0.5,
      Math.max(0.08, (isX ? 0.14 : dz) * 0.5),
      0,
      0,
      0,
      true
    );
  };
  addBalustrade(-4.4, -2.48, -27.55, -27.55, MID_LANDING_Y);
  addBalustrade(2.48, 4.4, -27.55, -27.55, MID_LANDING_Y);
  addBalustrade(-4.4, -2.5, -23.5, -23.5, MID_LANDING_Y);
  addBalustrade(2.5, 4.4, -23.5, -23.5, MID_LANDING_Y);
  // Note: old C-Deck Fore rail at s=-44 replaced by Forward Cabin Wing bulkhead with central double doors!
  addBalustrade(-8.4, 8.4, -36.0, -36.0, C_DECK_Y);
  addBalustrade(-8.4, -8.4, -36.0, -27.5, C_DECK_Y);
  addBalustrade(8.4, 8.4, -36.0, -27.5, C_DECK_Y);
  addBalustrade(-8.32, -6.2, -24.42, -24.42, C_DECK_Y);
  addBalustrade(6.2, 8.32, -24.42, -24.42, C_DECK_Y);
  addBalustrade(-6.2, -6.2, -24.5, -13.0, C_DECK_Y);
  addBalustrade(6.2, 6.2, -24.5, -13.0, C_DECK_Y);
  addBalustrade(-6.2, 6.2, -13.0, -13.0, C_DECK_Y);
  addBalustrade(-6.8, 6.8, -29.0, -29.0, B_DECK_Y);
  addBalustrade(-6.8, -6.8, -29.0, -13.0, B_DECK_Y);
  addBalustrade(6.8, 6.8, -29.0, -13.0, B_DECK_Y);
  addBalustrade(-6.8, 6.8, -13.0, -13.0, B_DECK_Y);
  addBalustrade(-11.6, -8.4, -23.0, -23.0, B_DECK_Y);
  addBalustrade(8.4, 11.6, -23.0, -23.0, B_DECK_Y);
  addBalustrade(-4.12, 4.12, -27.15, -27.15, A_DECK_Y);
  addBalustrade(-6.88, -6.88, -27.12, -13.0, A_DECK_Y);
  addBalustrade(6.88, 6.88, -27.12, -13.0, A_DECK_Y);
  addBalustrade(-6.88, 6.88, -13.0, -13.0, A_DECK_Y);
  addBalustrade(-2.85, 2.85, -38.85, -38.85, A_DECK_Y);
  addBalustrade(-2.85, -2.85, -38.85, -29.55, A_DECK_Y);
  addBalustrade(2.85, 2.85, -38.85, -29.55, A_DECK_Y);
  // Boat Deck Dome Lightwell balustrades (strictly framing center opening [-4.10,4.10]x[-27.12,-18.08] & outer edges ±6.90 without crossing stairwells!)
  addBalustrade(-4.10, 4.10, -18.08, -18.08, BOAT_DECK_Y);
  addBalustrade(-6.90, -6.90, -27.15, -18.08, BOAT_DECK_Y);
  addBalustrade(-4.10, -4.10, -27.15, -18.08, BOAT_DECK_Y);
  addBalustrade(4.10, 4.10, -27.15, -18.08, BOAT_DECK_Y);
  addBalustrade(6.90, 6.90, -27.15, -18.08, BOAT_DECK_Y);

  // Stepped staircase shadow occluders for all Grand Staircase & Bridge flights
  for (let sIdx = 0; sIdx < shipStairs.length; sIdx++) {
    const st = shipStairs[sIdx];
    const isBridgeStair = st.yHigh === BRIDGE_Y;
    const wX = st.maxX - st.minX;
    const dZ = st.maxZ - st.minZ;
    const fx = (st.minX + st.maxX) * 0.5;
    const fz = (st.minZ + st.maxZ) * 0.5;
    const segs = 4;
    for (let seg = 0; seg < segs; seg++) {
      const t0 = seg / segs;
      const t1 = (seg + 1) / segs;
      const tMid = 0.5 * (t0 + t1);
      const uMid = st.dir === 1 ? tMid : 1 - tMid;
      const yTop = THREE.MathUtils.lerp(st.yLow, st.yHigh, uMid) - 0.1;
      const hh = Math.max(0.18, (yTop - st.yLow) * 0.5);
      const cy = st.yLow + hh;
      if (st.axis === 'z') {
        const segZ = st.minZ + tMid * dZ;
        pushBoxOccluder(interiorOccluders, isBridgeStair, TITANIC_CENTER_X + fx, cy, TITANIC_CENTER_Z + segZ, wX * 0.5, hh, (dZ / segs) * 0.48, 0, 0, 0, !isBridgeStair);
      } else {
        const segX = st.minX + tMid * wX;
        pushBoxOccluder(interiorOccluders, isBridgeStair, TITANIC_CENTER_X + segX, cy, TITANIC_CENTER_Z + fz, (wX / segs) * 0.48, hh, dZ * 0.5, 0, 0, 0, !isBridgeStair);
      }
    }
  }

  // Iconic "Honour & Glory Crowning Time" Carved Oak Clock Wall on Mid-Landing!
  addIntMesh(interiorOakMat, 0, MID_LANDING_Y + 1.85, -23.35, 5.2, 4.1, 0.35);
  addIntMesh(shipGoldMat, 0, MID_LANDING_Y + 3.7, -23.1, 4.4, 0.35, 0.45);
  addShipCol(-2.65, 2.65, -23.6, -23.1, MID_LANDING_Y - 0.1, MID_LANDING_Y + 4.1);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X, MID_LANDING_Y + 1.85, TITANIC_CENTER_Z - 23.35, 2.6, 2.05, 0.18, 0, 0, 0, true);
  const clockTex = regTex(buildGrandClockTexture());
  const clockMat = regMat(
    new THREE.MeshStandardMaterial({
      map: clockTex,
      emissiveMap: clockTex,
      emissive: 0xffd284,
      emissiveIntensity: 0.72,
      roughness: 0.35,
    })
  );
  const clockFace = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(1.85, 1.85)), clockMat);
  clockFace.position.set(0, MID_LANDING_Y + 2.05, -23.14);
  clockFace.rotation.y = Math.PI;
  interiorGroup.add(clockFace);

  // Plinth under Mid-Landing tucked cleanly between D-Deck top & Mid-Landing soffit (maxY lowered so sprinting up Flight 1A never snags)
  addIntMesh(interiorOakMat, 0, 4.05, -25.4, 8.4, 1.56, 3.8);
  addShipCol(-4.35, 4.35, -27.2, -23.3, D_DECK_Y - 0.1, MID_LANDING_Y - 0.85);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X, 4.05, TITANIC_CENTER_Z - 25.4, 4.2, 0.78, 1.9, 0, 0, 0, true);

  // =========================================================================
  // NEW FORWARD CABIN AREA #1: C-DECK 1ST-CLASS FORWARD CABIN WING (s = -62 .. -44, y = 7.25)
  // =========================================================================
  // Forward Cabin Wing Aft Bulkhead (s = -44.0) with Swung-Open Double Doors & Glazed Salon Windows
  buildForeAftDeckWall(
    -44.0,
    C_DECK_Y,
    3.79,
    -11.90,
    13.35,
    [[-2.2, 2.2]],
    [
      [-9.8, -4.8],
      [4.8, 9.8],
    ],
    1,
    interiorWallpaperMat,
    false
  );
  // Reusable baked interior decor builder (merged per material via bakeGroupToParts at end of interior rooms)
  const interiorDecorGroup = new THREE.Group();
  const interiorDecorTmpGeos: THREE.BufferGeometry[] = [];
  const addDecorBox = (
    w: number,
    h: number,
    d: number,
    sx: number,
    y: number,
    s: number,
    mat: THREE.Material,
    ry = 0,
    rx = 0,
    rz = 0
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (mat === interiorOakMat) {
      applyBoxWorldUVs(g, w, h, d, 2.2, 2.2, sx, y, s);
    } else if (mat === interiorTileFloorMat || mat === shipCarpetMat) {
      applyBoxWorldUVs(g, w, h, d, 2.4, 2.4, sx, y, s);
    } else if (mat === interiorWallCreamMat) {
      applyBoxWorldUVs(g, w, h, d, 3.2, 3.2, sx, y, s);
    } else if (mat === linenClothMat) {
      applyBoxWorldUVs(g, w, h, d, 1.6, 1.6, sx, y, s);
    }
    interiorDecorTmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(sx, y, s);
    if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
    interiorDecorGroup.add(m);
  };
  const addDecorCyl = (
    rt: number,
    rb: number,
    h: number,
    segs: number,
    sx: number,
    y: number,
    s: number,
    mat: THREE.Material,
    ry = 0,
    rx = 0,
    rz = 0
  ) => {
    const g = new THREE.CylinderGeometry(rt, rb, h, segs);
    interiorDecorTmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(sx, y, s);
    if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
    interiorDecorGroup.add(m);
  };
  const addDecorSphere = (
    radius: number,
    wSegs: number,
    hSegs: number,
    sx: number,
    y: number,
    s: number,
    mat: THREE.Material,
    scaleY = 1
  ) => {
    const g = new THREE.SphereGeometry(radius, wSegs, hSegs);
    if (scaleY !== 1) g.scale(1, scaleY, 1);
    interiorDecorTmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(sx, y, s);
    interiorDecorGroup.add(m);
  };
  // Sculpted 4-legged Edwardian dining/parlor chair (or Parisian wrought-iron bistro chair when isBistro = true)
  const addEdwardianChair = (
    sx: number,
    baseY: number,
    s: number,
    yaw: number,
    isBistro = false
  ) => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const tx = (lx: number, lz: number) => sx + lx * cosY + lz * sinY;
    const tz = (lx: number, lz: number) => s - lx * sinY + lz * cosY;
    const frameMat = isBistro ? pierIronMat : interiorOakMat;
    const seatMat = isBistro ? interiorWallCreamMat : mats.velvetCrimson;
    const legR = isBistro ? 0.018 : 0.028;
    // 4 legs
    for (const [lx, lz] of [
      [-0.21, -0.2],
      [0.21, -0.2],
      [-0.21, 0.2],
      [0.21, 0.2],
    ]) {
      addDecorCyl(legR, legR * 0.85, 0.45, 6, tx(lx, lz), baseY + 0.225, tz(lx, lz), frameMat);
    }
    // Seat frame + plush upholstered cushion
    addDecorBox(0.48, 0.06, 0.46, sx, baseY + 0.45, s, frameMat, yaw);
    addDecorBox(0.44, 0.08, 0.42, sx, baseY + 0.51, s, seatMat, yaw);
    // Backrest uprights (+Z local = back of chair)
    for (const lx of [-0.2, 0.2]) {
      addDecorCyl(
        legR * 0.9,
        legR * 0.9,
        0.54,
        6,
        tx(lx, 0.2),
        baseY + 0.74,
        tz(lx, 0.2),
        frameMat
      );
    }
    // Backrest crest rail + padded medallion back
    addDecorBox(0.46, 0.07, 0.055, tx(0, 0.2), baseY + 0.99, tz(0, 0.2), frameMat, yaw);
    if (isBistro) {
      addDecorBox(0.36, 0.045, 0.04, tx(0, 0.2), baseY + 0.74, tz(0, 0.2), frameMat, yaw);
      addDecorBox(0.04, 0.34, 0.04, tx(0, 0.2), baseY + 0.78, tz(0, 0.2), frameMat, yaw);
    } else {
      addDecorBox(0.34, 0.34, 0.065, tx(0, 0.19), baseY + 0.78, tz(0, 0.19), seatMat, yaw);
    }
  };
  // Classical marble urn potted parlor palm
  const addPottedPalm = (sx: number, baseY: number, s: number, scale = 1) => {
    addDecorBox(0.56 * scale, 0.09 * scale, 0.56 * scale, sx, baseY + 0.045 * scale, s, shipGoldMat);
    addDecorCyl(0.32 * scale, 0.23 * scale, 0.6 * scale, 10, sx, baseY + 0.38 * scale, s, mats.romanTravertine);
    addDecorCyl(0.35 * scale, 0.32 * scale, 0.07 * scale, 10, sx, baseY + 0.71 * scale, s, shipGoldMat);
    addDecorCyl(0.07 * scale, 0.1 * scale, 1.08 * scale, 6, sx, baseY + 1.24 * scale, s, interiorOakMat);
    for (let fi = 0; fi < 6; fi++) {
      const a = (fi / 6) * Math.PI * 2 + 0.3;
      addDecorBox(
        0.24 * scale,
        0.05 * scale,
        0.92 * scale,
        sx + Math.sin(a) * 0.36 * scale,
        baseY + 1.72 * scale,
        s + Math.cos(a) * 0.36 * scale,
        cafeIvyMat,
        a,
        0.36,
        0
      );
    }
  };
  // Edwardian emerald-shaded brass banker's / desk lamp
  const addBankersLamp = (sx: number, baseY: number, s: number, yaw = 0) => {
    addDecorCyl(0.085, 0.105, 0.04, 8, sx, baseY + 0.02, s, shipGoldMat);
    addDecorCyl(0.018, 0.022, 0.28, 6, sx, baseY + 0.17, s, shipGoldMat);
    addDecorBox(0.24, 0.11, 0.14, sx, baseY + 0.33, s, emeraldShadeMat, yaw);
    addDecorBox(0.17, 0.05, 0.09, sx, baseY + 0.27, s, shipWarmWindowMat, yaw);
  };
  // Stocked row of leather-bound books on a bookcase shelf
  const bookMats = [mats.velvetCrimson, emeraldShadeMat, hullBlackMat, interiorOakMat, shipGoldMat];
  const addBookRow = (sx: number, shelfY: number, s: number, spanW: number, depthOff: number, seed: number) => {
    const count = Math.max(4, Math.floor(spanW / 0.11));
    const step = spanW / count;
    for (let bi = 0; bi < count; bi++) {
      const bh = 0.22 + ((bi * 7 + seed * 3) % 5) * 0.024;
      const bw = step * 0.82;
      const bx = sx - spanW * 0.5 + (bi + 0.5) * step;
      addDecorBox(bw, bh, 0.2, bx, shelfY + bh * 0.5 + 0.01, s + depthOff, bookMats[(bi + seed) % bookMats.length]);
    }
  };

  // Central Crimson Corridor Carpet Runner (s = -61.6 .. -44.2)
  addIntMesh(shipCarpetMat, 0, C_DECK_Y + 0.011, -52.9, 3.3, 0.024, 17.4);
  // Corridor Partition Walls (sx = -2.4 & +2.4, with Suite Doorways at s = -58.5..-55.8 & -49.5..-46.8)
  buildInteriorSideDoorWall(-2.4, C_DECK_Y, 3.79, -61.88, -44.18, [[-58.5, -55.8], [-49.5, -46.8]], -1, interiorWallpaperMat);
  buildInteriorSideDoorWall(2.4, C_DECK_Y, 3.79, -61.88, -44.18, [[-58.5, -55.8], [-49.5, -46.8]], 1, interiorWallpaperMat);
  // Transverse Suite Divider Walls at s = -53.0
  addIntMesh(interiorWallpaperMat, -7.15, C_DECK_Y + 1.895, -53.0, 9.2, 3.79, 0.28);
  addIntMesh(interiorOakMat, -7.15, C_DECK_Y + 0.68, -53.0, 9.1, 1.36, 0.34);
  addShipCol(-11.8, -2.4, -53.2, -52.8, C_DECK_Y - 0.2, C_DECK_Y + 4.0);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X - 7.15, C_DECK_Y + 2.0, TITANIC_CENTER_Z - 53.0, 4.6, 2.0, 0.14, 0, 0, 0, true);

  addIntMesh(interiorWallpaperMat, 7.85, C_DECK_Y + 1.895, -53.0, 10.6, 3.79, 0.28);
  addIntMesh(interiorOakMat, 7.85, C_DECK_Y + 0.68, -53.0, 10.5, 1.36, 0.34);
  addShipCol(2.4, 13.3, -53.2, -52.8, C_DECK_Y - 0.2, C_DECK_Y + 4.0);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + 7.85, C_DECK_Y + 2.0, TITANIC_CENTER_Z - 53.0, 5.3, 2.0, 0.14, 0, 0, 0, true);

  // Furnish 4 Luxury First-Class Forward Suites (Port Fore, Port Aft, Stbd Fore, Stbd Aft)
  const forwardSuites: Array<{ side: -1 | 1; sMid: number; wallX: number }> = [
    { side: -1, sMid: -57.5, wallX: -10.3 },
    { side: -1, sMid: -48.5, wallX: -10.3 },
    { side: 1, sMid: -57.5, wallX: 11.7 },
    { side: 1, sMid: -48.5, wallX: 11.7 },
  ];
  for (const st of forwardSuites) {
    const deskX = st.wallX;
    const roomCx = st.side < 0 ? -7.0 : 7.6;
    const foreFlag = st.sMid < -53 ? -1 : 1;
    // Suite Axminster Area Rug (seated flush into marble)
    addIntMesh(shipCarpetMat, roomCx, C_DECK_Y + 0.011, st.sMid, 4.8, 0.024, 5.4);
    // Mahogany & Brass Cabin Bedstead with plump damask pillows, gilded finials & bedside nightstand
    const bedX = roomCx - st.side * 1.1;
    const bedS = st.sMid + foreFlag * 1.8;
    addIntMesh(interiorOakMat, bedX, C_DECK_Y + 0.28, bedS, 1.85, 0.42, 2.25);
    addIntMesh(interiorOakMat, bedX, C_DECK_Y + 0.85, bedS + foreFlag * 1.04, 1.9, 1.55, 0.14);
    addIntMesh(linenClothMat, bedX, C_DECK_Y + 0.56, bedS, 1.72, 0.22, 2.05);
    addIntMesh(mats.velvetCrimson, bedX, C_DECK_Y + 0.68, bedS - foreFlag * 0.35, 1.74, 0.08, 1.25);
    // Twin plump white damask pillows + brass finials on all 4 posts
    for (const pxOff of [-0.42, 0.42]) {
      addDecorBox(0.68, 0.16, 0.42, bedX + pxOff, C_DECK_Y + 0.74, bedS + foreFlag * 0.72, linenClothMat);
    }
    for (const pxOff of [-0.88, 0.88]) {
      addIntMesh(shipGoldMat, bedX + pxOff, C_DECK_Y + 0.9, bedS - foreFlag * 1.04, 0.09, 1.1, 0.09);
      addDecorSphere(0.075, 8, 6, bedX + pxOff, C_DECK_Y + 1.5, bedS - foreFlag * 1.04, shipGoldMat);
      addDecorSphere(0.085, 8, 6, bedX + pxOff, C_DECK_Y + 1.66, bedS + foreFlag * 1.04, shipGoldMat);
    }
    // Bedside mahogany nightstand + warm brass lamp
    const nsX = bedX + st.side * 1.32;
    const nsS = bedS + foreFlag * 0.65;
    addDecorBox(0.56, 0.66, 0.54, nsX, C_DECK_Y + 0.33, nsS, interiorOakMat);
    addDecorBox(0.62, 0.05, 0.58, nsX, C_DECK_Y + 0.68, nsS, interiorTileFloorMat);
    addDecorCyl(0.055, 0.075, 0.26, 8, nsX, C_DECK_Y + 0.83, nsS, shipGoldMat);
    addDecorCyl(0.11, 0.17, 0.18, 10, nsX, C_DECK_Y + 1.02, nsS, shipWarmWindowMat);
    addShipCol(bedX - 1.0, bedX + 1.0, bedS - 1.2, bedS + 1.2, C_DECK_Y - 0.1, C_DECK_Y + 1.6);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + bedX, C_DECK_Y + 0.48, TITANIC_CENTER_Z + bedS, 0.94, 0.48, 1.12, 0, 0, 0, true);

    // Tall Carved Oak Wardrobe / Armoire with crown molding & twin brass handles against transverse divider
    const wardS = st.sMid < -53 ? -53.65 : -52.35;
    const wardX = roomCx + st.side * 1.6;
    addIntMesh(interiorOakMat, wardX, C_DECK_Y + 1.15, wardS, 1.6, 2.3, 0.72);
    addDecorBox(1.74, 0.14, 0.82, wardX, C_DECK_Y + 2.35, wardS, interiorOakMat);
    for (const hx of [-0.14, 0.14]) {
      addDecorBox(0.04, 0.22, 0.05, wardX + hx, C_DECK_Y + 1.18, wardS + foreFlag * 0.37, shipGoldMat);
    }
    addShipCol(wardX - 0.85, wardX + 0.85, wardS - 0.42, wardS + 0.42, C_DECK_Y - 0.1, C_DECK_Y + 2.4);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + wardX, C_DECK_Y + 1.15, TITANIC_CENTER_Z + wardS, 0.8, 1.15, 0.36, 0, 0, 0, true);

    // Writing Desk, Emerald Banker's Lamp, Parchment Stationery, Gilded Vanity Mirror & Sculpted Edwardian Chair
    addIntMesh(interiorOakMat, deskX, C_DECK_Y + 0.42, st.sMid, 0.85, 0.84, 1.75);
    addDecorBox(0.92, 0.055, 1.82, deskX, C_DECK_Y + 0.86, st.sMid, mats.mahoganyWood);
    addBankersLamp(deskX, C_DECK_Y + 0.89, st.sMid + 0.52, Math.PI * 0.5);
    // Open White Star stationery folio & brass inkwell
    addDecorBox(0.32, 0.014, 0.42, deskX - st.side * 0.08, C_DECK_Y + 0.896, st.sMid - 0.12, linenClothMat, 0.08);
    addDecorCyl(0.04, 0.045, 0.07, 8, deskX + st.side * 0.16, C_DECK_Y + 0.925, st.sMid - 0.48, shipGoldMat);
    // Gilded vanity mirror framed proudly on desk back
    addDecorBox(0.08, 0.96, 1.18, deskX + st.side * 0.38, C_DECK_Y + 1.48, st.sMid, shipGoldMat);
    addDecorBox(0.04, 0.8, 1.02, deskX + st.side * 0.34, C_DECK_Y + 1.48, st.sMid, shipDarkPaneMat);
    // Sculpted velvet & oak armchair facing the writing desk
    addEdwardianChair(deskX - st.side * 0.92, C_DECK_Y, st.sMid, st.side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
    addShipCol(deskX - 1.35, deskX + 0.55, st.sMid - 0.95, st.sMid + 0.95, C_DECK_Y - 0.1, C_DECK_Y + 1.4);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + deskX, C_DECK_Y + 0.42, TITANIC_CENTER_Z + st.sMid, 0.42, 0.42, 0.88, 0, 0, 0, true);
  }

  // =========================================================================
  // NEW FORWARD CABIN AREA #2: D-DECK BOW CABIN PASSAGE ("SCOTLAND ROAD", s = -86..-62, y = 3.25)
  // =========================================================================
  addIntMesh(interiorTileFloorMat, 0, D_DECK_Y - 0.16, -74.0, 17.2, 0.32, 24.0);
  addIntMesh(shipCarpetMat, 0, D_DECK_Y + 0.011, -73.8, 2.6, 0.024, 23.2);
  // Paneled Cream Ceiling & Occluder at y = 6.95 (safely inside hull below C/B-Deck ramp)
  addIntMesh(interiorWallCreamMat, 0, D_DECK_Y + 3.85, -74.0, 17.4, 0.22, 24.2);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X, D_DECK_Y + 3.85, TITANIC_CENTER_Z - 74.0, 8.7, 0.14, 12.1, 0, 0, 0, true);
  // Bow Passage Fore Wall (s = -86.1) + Side Walls (sx = ±8.75) + Brass Portholes
  addIntMesh(interiorOakMat, 0, D_DECK_Y + 1.95, -86.1, 17.5, 4.0, 0.34);
  addShipCol(-8.8, 8.8, -86.4, -85.85, D_DECK_Y - 0.2, D_DECK_Y + 4.1);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X, D_DECK_Y + 1.95, TITANIC_CENTER_Z - 86.1, 8.75, 2.0, 0.17, 0, 0, 0, true);
  for (const side of [-1, 1] as const) {
    addIntMesh(interiorWallpaperMat, side * 8.75, D_DECK_Y + 1.95, -74.0, 0.34, 4.0, 24.4);
    addIntMesh(interiorOakMat, side * 8.54, D_DECK_Y + 0.68, -74.0, 0.08, 1.36, 24.0);
    addShipCol(side < 0 ? -9.0 : 8.5, side < 0 ? -8.5 : 9.0, -86.2, -62.0, D_DECK_Y - 0.2, D_DECK_Y + 4.1);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + side * 8.75, D_DECK_Y + 1.95, TITANIC_CENTER_Z - 74.0, 0.17, 2.0, 12.2, 0, 0, 0, true);
    for (const ps of [-81.5, -74.5, -67.5]) {
      const pLight = new THREE.Mesh(regGeo(new THREE.CircleGeometry(0.32, 12)), shipWarmWindowMat);
      pLight.position.set(side * 8.52, D_DECK_Y + 2.15, ps);
      pLight.rotation.y = side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      const pBrass = new THREE.Mesh(regGeo(new THREE.RingGeometry(0.31, 0.41, 12)), shipGoldMat);
      pBrass.position.set(side * 8.51, D_DECK_Y + 2.15, ps);
      pBrass.rotation.y = side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      interiorGroup.add(pLight, pBrass);
    }
  }
  // Bow Central Corridor Walls (sx = ±2.0) with Berth Doorways at s = -79..-76 and s = -69.5..-66.5 + Transverse wall at s = -73.0
  buildInteriorSideDoorWall(-2.0, D_DECK_Y, 3.85, -85.9, -62.2, [[-79.0, -76.0], [-69.5, -66.5]], -1, interiorWallpaperMat);
  buildInteriorSideDoorWall(2.0, D_DECK_Y, 3.85, -85.9, -62.2, [[-79.0, -76.0], [-69.5, -66.5]], 1, interiorWallpaperMat);
  for (const bxMid of [-5.3, 5.3]) {
    addIntMesh(interiorOakMat, bxMid, D_DECK_Y + 1.9, -73.0, 6.4, 3.85, 0.26);
    addShipCol(bxMid - 3.3, bxMid + 3.3, -73.2, -72.8, D_DECK_Y - 0.2, D_DECK_Y + 4.0);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + bxMid, D_DECK_Y + 1.9, TITANIC_CENTER_Z - 73.0, 3.2, 1.92, 0.13, 0, 0, 0, true);
  }
  // Furnish 4 Forward Bow Crew / Third-Class Double-Bunk Cabins
  for (const side of [-1, 1] as const) {
    for (const cs of [-82.5, -65.5]) {
      const bx = side * 6.8;
      // Two-tier oak bunk bed against side bulkhead + folded blankets & pillows
      addIntMesh(interiorOakMat, bx, D_DECK_Y + 0.52, cs, 1.35, 0.2, 2.3);
      addIntMesh(linenClothMat, bx, D_DECK_Y + 0.68, cs, 1.24, 0.14, 2.15);
      addDecorBox(0.75, 0.13, 0.36, bx, D_DECK_Y + 0.81, cs - 0.78, porcelainMat);
      addIntMesh(interiorOakMat, bx, D_DECK_Y + 1.72, cs, 1.35, 0.2, 2.3);
      addIntMesh(linenClothMat, bx, D_DECK_Y + 1.88, cs, 1.24, 0.14, 2.15);
      addDecorBox(0.75, 0.13, 0.36, bx, D_DECK_Y + 2.01, cs - 0.78, porcelainMat);
      for (const dz of [-1.1, 1.1]) {
        addIntMesh(interiorOakMat, bx - side * 0.62, D_DECK_Y + 1.1, cs + dz, 0.12, 2.2, 0.12);
      }
      addShipCol(bx - 0.8, bx + 0.8, cs - 1.25, cs + 1.25, D_DECK_Y - 0.1, D_DECK_Y + 2.4);
      pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + bx, D_DECK_Y + 1.05, TITANIC_CENTER_Z + cs, 0.68, 1.05, 1.15, 0, 0, 0, true);
      // Brass-banded Sea Trunk & Mess Bench
      const tx = side * 4.2;
      const ts = cs + (cs < -73 ? 2.5 : -2.5);
      addIntMesh(mats.mahoganyWood, tx, D_DECK_Y + 0.34, ts, 1.15, 0.68, 0.72);
      for (const bxOff of [-0.36, 0.36]) {
        addDecorBox(0.06, 0.7, 0.75, tx + bxOff, D_DECK_Y + 0.35, ts, shipGoldMat);
      }
      addShipCol(tx - 0.65, tx + 0.65, ts - 0.45, ts + 0.45, D_DECK_Y - 0.1, D_DECK_Y + 0.9);
      pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + tx, D_DECK_Y + 0.34, TITANIC_CENTER_Z + ts, 0.58, 0.34, 0.36, 0, 0, 0, true);
    }
  }

  // --- Interior Rooms & Rich Furnishing (D/C/B/A Decks) ---
  // 1) D-Deck Purser's Reception Counter + Reception Lounge Settees, Luggage Trolley & Potted Palms
  addIntMesh(interiorOakMat, -6.4, D_DECK_Y + 0.56, -54.0, 5.2, 1.12, 1.35);
  addDecorBox(5.38, 0.08, 1.48, -6.4, D_DECK_Y + 1.15, -54.0, interiorTileFloorMat);
  addDecorBox(5.26, 0.12, 0.06, -6.4, D_DECK_Y + 0.09, -53.3, shipGoldMat); // Brass foot kickplate
  // Open ornate brass teller grille cage (3 arched inquiry windows instead of a solid brass wall!)
  addDecorBox(5.1, 0.1, 0.12, -6.4, D_DECK_Y + 2.32, -53.42, shipGoldMat);
  for (let pi = 0; pi <= 3; pi++) {
    const pxPost = -8.8 + pi * 1.6;
    addDecorBox(0.11, 1.14, 0.11, pxPost, D_DECK_Y + 1.74, -53.42, shipGoldMat);
    if (pi < 3) {
      const midPx = pxPost + 0.8;
      for (const barOff of [-0.52, -0.34, 0.34, 0.52]) {
        addDecorCyl(0.016, 0.016, 1.08, 6, midPx + barOff, D_DECK_Y + 1.74, -53.42, shipGoldMat);
      }
    }
  }
  // Emerald Purser banker's lamps, open passenger manifest ledger & brass service bell
  addBankersLamp(-7.8, D_DECK_Y + 1.19, -53.88, 0);
  addBankersLamp(-5.0, D_DECK_Y + 1.19, -53.88, 0);
  addDecorBox(0.54, 0.04, 0.36, -6.4, D_DECK_Y + 1.21, -53.82, mats.mahoganyWood, 0.08);
  addDecorBox(0.48, 0.03, 0.31, -6.4, D_DECK_Y + 1.235, -53.82, linenClothMat, 0.08);
  addDecorCyl(0.06, 0.08, 0.06, 8, -5.85, D_DECK_Y + 1.22, -53.65, shipGoldMat);
  addShipCol(-9.1, -3.7, -54.8, -53.2, D_DECK_Y - 0.2, D_DECK_Y + 2.6);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X - 6.4, D_DECK_Y + 0.7, TITANIC_CENTER_Z - 54.0, 2.6, 0.7, 0.68, 0, 0, 0, true);

  // Starboard Reception Double-Sided Crimson Velvet Settee with Carved Oak Plinth & Brass Armrests
  addDecorBox(1.36, 0.22, 3.26, 6.2, D_DECK_Y + 0.11, -53.5, interiorOakMat);
  addIntMesh(mats.velvetCrimson, 6.2, D_DECK_Y + 0.36, -53.5, 1.32, 0.34, 3.2);
  addIntMesh(interiorOakMat, 6.2, D_DECK_Y + 0.76, -53.5, 0.26, 0.92, 3.24);
  addDecorBox(0.36, 0.56, 3.04, 6.2, D_DECK_Y + 0.78, -53.5, mats.velvetCrimson);
  for (const armS of [-55.02, -53.5, -51.98]) {
    addDecorBox(1.34, 0.28, 0.1, 6.2, D_DECK_Y + 0.62, armS, shipGoldMat);
  }
  addShipCol(5.45, 6.95, -55.2, -51.8, D_DECK_Y - 0.1, D_DECK_Y + 1.4);
  pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + 6.2, D_DECK_Y + 0.55, TITANIC_CENTER_Z - 53.5, 0.65, 0.55, 1.6, 0, 0, 0, true);

  // First-Class Brass Bellhop Luggage Trolley with Stacked Leather Steamer Trunks (clear of Starboard shell door!)
  {
    const lx = 9.9;
    const ls = -53.8;
    addDecorBox(1.04, 0.1, 1.72, lx, D_DECK_Y + 0.16, ls, mats.velvetCrimson);
    addDecorBox(1.12, 0.08, 1.8, lx, D_DECK_Y + 0.12, ls, shipGoldMat);
    // Brass hoop cage & wheels
    for (const wz of [-0.72, 0.72]) {
      for (const wx of [-0.46, 0.46]) {
        addDecorCyl(0.08, 0.08, 0.05, 8, lx + wx, D_DECK_Y + 0.08, ls + wz, pierIronMat, 0, 0, Math.PI * 0.5);
        addDecorCyl(0.024, 0.024, 1.56, 6, lx + wx, D_DECK_Y + 0.94, ls + wz, shipGoldMat);
      }
      addDecorBox(0.96, 0.05, 0.05, lx, D_DECK_Y + 1.72, ls + wz, shipGoldMat);
    }
    addDecorBox(0.05, 0.05, 1.52, lx, D_DECK_Y + 1.78, ls, shipGoldMat);
    // Stacked steamer trunks with brass corner bands
    addDecorBox(0.84, 0.56, 0.96, lx, D_DECK_Y + 0.49, ls - 0.22, mats.mahoganyWood);
    addDecorBox(0.86, 0.08, 0.98, lx, D_DECK_Y + 0.49, ls - 0.22, shipGoldMat);
    addDecorBox(0.68, 0.44, 0.62, lx, D_DECK_Y + 0.43, ls + 0.52, mats.carInteriorLeather, 0.12);
    addDecorBox(0.64, 0.36, 0.74, lx - 0.04, D_DECK_Y + 0.95, ls - 0.18, mats.crateWood, -0.09);
    addShipCol(lx - 0.68, lx + 0.68, ls - 1.02, ls + 1.02, D_DECK_Y - 0.1, D_DECK_Y + 1.85);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + lx, D_DECK_Y + 0.55, TITANIC_CENTER_Z + ls, 0.56, 0.55, 0.9, 0, 0, 0, true);
  }

  // Twin Marble-Urn Potted Palms flanking the foot of the Grand Staircase (s = -36.0, sx = ±3.6)
  for (const pxPalm of [-3.6, 3.6]) {
    addPottedPalm(pxPalm, D_DECK_Y, -36.0, 1.05);
    addShipCol(pxPalm - 0.42, pxPalm + 0.42, -36.42, -35.58, D_DECK_Y - 0.1, D_DECK_Y + 1.9);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + pxPalm, D_DECK_Y + 0.85, TITANIC_CENTER_Z - 36.0, 0.34, 0.85, 0.34, 0, 0, 0, true);
  }

  // Fluted Reception Hall, C-Deck, B-Deck & A-Deck Columns (every column is a crisp cylinder + box shadow caster!)
  const pillarPositions: Array<[number, number, number, number]> = [
    [-5.8, -46.5, D_DECK_Y, 3.8],
    [5.8, -46.5, D_DECK_Y, 3.8],
    [-6.6, -37.5, D_DECK_Y, 3.8],
    [6.6, -37.5, D_DECK_Y, 3.8],
    [-5.6, -11.5, D_DECK_Y, 3.8],
    [5.6, -11.5, D_DECK_Y, 3.8],
    [-5.6, -3.5, D_DECK_Y, 3.8],
    [5.6, -3.5, D_DECK_Y, 3.8],
    [-6.8, -39.5, C_DECK_Y, 4.0],
    [6.8, -39.5, C_DECK_Y, 4.0],
    [-6.8, -12.2, C_DECK_Y, 4.0],
    [6.8, -12.2, C_DECK_Y, 4.0],
    [-5.8, -40.5, B_DECK_Y, 3.8],
    [5.8, -40.5, B_DECK_Y, 3.8],
    [-6.2, -10.5, B_DECK_Y, 3.8],
    [6.2, -10.5, B_DECK_Y, 3.8],
    [-6.2, -31.5, A_DECK_Y, 3.8],
    [6.2, -31.5, A_DECK_Y, 3.8],
    [-6.2, -11.5, A_DECK_Y, 3.8],
    [6.2, -11.5, A_DECK_Y, 3.8],
  ];
  const colGeo = regGeo(new THREE.CylinderGeometry(0.28, 0.32, 1.0, 12));
  for (const [px, ps, baseY, h] of pillarPositions) {
    const col = new THREE.Mesh(colGeo, interiorWallCreamMat);
    col.scale.set(1, h, 1);
    col.position.set(px, baseY + h * 0.5, ps);
    interiorGroup.add(col);
    addShipCol(px - 0.42, px + 0.42, ps - 0.42, ps + 0.42, baseY - 0.2, baseY + h);
    pushBoxOccluder(
      interiorOccluders,
      false,
      TITANIC_CENTER_X + px,
      baseY + h * 0.5,
      TITANIC_CENTER_Z + ps,
      0.32,
      h * 0.5,
      0.32,
      0,
      0,
      0,
      true
    );
  }

  // 2) First-Class Dining Saloon (s = -10 .. +3.5, D-Deck) — Fine China, Crystal Goblets, Sculpted Chairs & Carving Buffets!
  const tablePositions: Array<[number, number]> = [
    [-7.8, -8.2],
    [0.0, -8.2],
    [7.8, -8.2],
    [-7.8, -1.2],
    [0.0, -1.2],
    [7.8, -1.2],
  ];
  const tblTopGeo = regGeo(new THREE.CylinderGeometry(1.18, 1.18, 0.14, 14));
  const tblPedGeo = regGeo(new THREE.CylinderGeometry(0.2, 0.45, 0.78, 10));
  const lampShadeGeo = regGeo(new THREE.CylinderGeometry(0.14, 0.24, 0.22, 10));
  for (const [tx, ts] of tablePositions) {
    const ped = new THREE.Mesh(tblPedGeo, interiorOakMat);
    ped.position.set(tx, D_DECK_Y + 0.39, ts);
    const cloth = new THREE.Mesh(tblTopGeo, linenClothMat);
    cloth.position.set(tx, D_DECK_Y + 0.82, ts);
    const lamp = new THREE.Mesh(lampShadeGeo, shipWarmWindowMat);
    lamp.position.set(tx, D_DECK_Y + 1.2, ts);
    interiorGroup.add(ped, cloth, lamp);
    // Ornate brass table lamp base & stem + silver centerpiece dish
    addDecorCyl(0.11, 0.15, 0.05, 8, tx, D_DECK_Y + 0.915, ts, shipGoldMat);
    addDecorCyl(0.025, 0.032, 0.24, 8, tx, D_DECK_Y + 1.04, ts, shipGoldMat);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + tx, D_DECK_Y + 0.39, TITANIC_CENTER_Z + ts, 0.24, 0.39, 0.24, 0, 0, 0, true);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + tx, D_DECK_Y + 0.82, TITANIC_CENTER_Z + ts, 1.08, 0.08, 1.08, 0, 0, 0, true);

    for (let c = 0; c < 4; c++) {
      const ang = (c / 4) * Math.PI * 2 + Math.PI * 0.25;
      // Fine First-Class place setting on the damask cloth: gilded porcelain plate, silverware & stemmed wine goblet
      const pxPlate = tx + Math.cos(ang) * 0.78;
      const psPlate = ts + Math.sin(ang) * 0.78;
      addDecorCyl(0.19, 0.16, 0.022, 10, pxPlate, D_DECK_Y + 0.902, psPlate, shipGoldMat);
      addDecorCyl(0.155, 0.14, 0.026, 10, pxPlate, D_DECK_Y + 0.908, psPlate, porcelainMat);
      // Silverware flatware flanking the dinner plate
      const perpX = -Math.sin(ang);
      const perpS = Math.cos(ang);
      addDecorBox(0.025, 0.012, 0.22, pxPlate + perpX * 0.24, D_DECK_Y + 0.897, psPlate + perpS * 0.24, silverwareMat, Math.atan2(Math.cos(ang), Math.sin(ang)));
      addDecorBox(0.025, 0.012, 0.22, pxPlate - perpX * 0.24, D_DECK_Y + 0.897, psPlate - perpS * 0.24, silverwareMat, Math.atan2(Math.cos(ang), Math.sin(ang)));
      // Crystal wine goblet
      const gx = tx + Math.cos(ang - 0.24) * 0.54;
      const gs = ts + Math.sin(ang - 0.24) * 0.54;
      addDecorCyl(0.036, 0.04, 0.012, 8, gx, D_DECK_Y + 0.897, gs, silverwareMat);
      addDecorCyl(0.01, 0.01, 0.09, 6, gx, D_DECK_Y + 0.945, gs, silverwareMat);
      addDecorCyl(0.042, 0.026, 0.08, 8, gx, D_DECK_Y + 1.02, gs, porcelainMat);

      // Sculpted 4-legged oak & crimson-velvet Edwardian dining chair facing the table center
      const cx = tx + Math.cos(ang) * 1.44;
      const cs = ts + Math.sin(ang) * 1.44;
      addEdwardianChair(cx, D_DECK_Y, cs, Math.atan2(Math.cos(ang), Math.sin(ang)));
      pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + cx, D_DECK_Y + 0.48, TITANIC_CENTER_Z + cs, 0.26, 0.48, 0.26, 0, 0, 0, true);
    }
    addShipCol(tx - 1.4, tx + 1.4, ts - 1.4, ts + 1.4, D_DECK_Y - 0.1, D_DECK_Y + 1.6);
  }

  // Twin Grand Mahogany Carving Sideboards & Silver Cloche Buffets flanking Aft Engine Room Doorway (s = +3.35)
  for (const bufX of [-6.0, 6.0]) {
    const bufS = 3.35;
    addDecorBox(4.0, 0.92, 0.82, bufX, D_DECK_Y + 0.46, bufS, interiorOakMat);
    addDecorBox(4.16, 0.07, 0.92, bufX, D_DECK_Y + 0.955, bufS, interiorTileFloorMat);
    addDecorBox(4.0, 0.12, 0.05, bufX, D_DECK_Y + 0.08, bufS - 0.42, shipGoldMat);
    // 3 gleaming silver serving trays & domed cloches
    for (const cOff of [-1.15, 0, 1.15]) {
      addDecorCyl(0.32, 0.3, 0.025, 10, bufX + cOff, D_DECK_Y + 1.005, bufS, silverwareMat);
      addDecorSphere(0.24, 10, 8, bufX + cOff, D_DECK_Y + 1.02, bufS, silverwareMat, 0.72);
      addDecorSphere(0.04, 6, 6, bufX + cOff, D_DECK_Y + 1.21, bufS, shipGoldMat);
    }
    // Twin brass 3-branch buffet candelabras on left & right ends
    for (const kOff of [-1.72, 1.72]) {
      addDecorCyl(0.08, 0.11, 0.05, 8, bufX + kOff, D_DECK_Y + 1.015, bufS, shipGoldMat);
      addDecorCyl(0.022, 0.026, 0.38, 6, bufX + kOff, D_DECK_Y + 1.22, bufS, shipGoldMat);
      addDecorBox(0.32, 0.03, 0.03, bufX + kOff, D_DECK_Y + 1.38, bufS, shipGoldMat);
      for (const cSub of [-0.14, 0, 0.14]) {
        addDecorCyl(0.018, 0.018, 0.14, 6, bufX + kOff + cSub, D_DECK_Y + 1.46, bufS, porcelainMat);
        addDecorSphere(0.026, 6, 6, bufX + kOff + cSub, D_DECK_Y + 1.56, bufS, shipWarmWindowMat);
      }
    }
    // Gilded framed wall mirror / overmantel panel above each buffet (proud of aft bulkhead at s = 4.1)
    addDecorBox(3.1, 1.24, 0.08, bufX, D_DECK_Y + 2.38, 3.84, shipGoldMat);
    addDecorBox(2.86, 1.02, 0.05, bufX, D_DECK_Y + 2.38, 3.8, shipDarkPaneMat);
    addShipCol(bufX - 2.15, bufX + 2.15, bufS - 0.55, bufS + 0.55, D_DECK_Y - 0.1, D_DECK_Y + 1.6);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + bufX, D_DECK_Y + 0.48, TITANIC_CENTER_Z + bufS, 2.05, 0.48, 0.44, 0, 0, 0, true);
  }

  // 2b) D-Deck Grand Staircase Atrium Concert Grand Piano (behind main staircase at sx = 0, s = -18.8)
  {
    const pianoS = -18.8;
    const pianoX = 0.0;
    const pianoYaw = 0.28;

    const pianoLacquerMat = regMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x0b0a0d,
        roughness: 0.14,
        metalness: 0.06,
        clearcoat: 0.92,
        clearcoatRoughness: 0.10,
      })
    );
    const soundboardSpruceMat = regMat(
      new THREE.MeshStandardMaterial({
        color: 0xb98a4c,
        roughness: 0.56,
        metalness: 0.04,
      })
    );
    const pianoIvoryMat = regMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4eee0,
        roughness: 0.28,
        metalness: 0.02,
      })
    );
    const pianoStringMat = regMat(
      new THREE.MeshStandardMaterial({
        color: 0xd8b468,
        roughness: 0.24,
        metalness: 0.88,
      })
    );
    const rugTex = regTex(buildPianoRugTexture(texAniso));
    const pianoRugMat = regMat(
      new THREE.MeshStandardMaterial({
        map: rugTex,
        roughness: 0.92,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const sheetTex = regTex(buildPianoSheetMusicTexture(texAniso));
    const sheetMusicMat = regMat(
      new THREE.MeshStandardMaterial({
        map: sheetTex,
        roughness: 0.72,
        metalness: 0.02,
      })
    );

    // Woven Persian Carpet beneath the Grand Piano (seated 1mm into marble, zero floating gap)
    const rugMesh = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(5.2, 0.024, 4.8)),
      pianoRugMat
    );
    rugMesh.position.set(pianoX, D_DECK_Y + 0.011, pianoS + 0.2);
    rugMesh.rotation.y = pianoYaw;
    interiorGroup.add(rugMesh);

    const pianoGroup = new THREE.Group();
    pianoGroup.position.set(pianoX, D_DECK_Y, pianoS);
    pianoGroup.rotation.y = pianoYaw;
    interiorGroup.add(pianoGroup);

    // 2D Grand Piano Contour (CCW in u,v -> mapped via rotateX(-PI/2) to x=u, z=-v)
    const rimShape = new THREE.Shape();
    rimShape.moveTo(-0.78, -0.56);
    rimShape.lineTo(0.78, -0.56);
    rimShape.lineTo(0.78, -0.18);
    rimShape.bezierCurveTo(0.78, 0.25, 0.44, 0.42, 0.42, 0.78);
    rimShape.bezierCurveTo(0.40, 1.18, 0.12, 1.44, -0.22, 1.44);
    rimShape.bezierCurveTo(-0.56, 1.44, -0.78, 1.24, -0.78, 0.96);
    rimShape.closePath();

    // Hollow interior rim cutout (leaving solid rim wall & pinblock beam)
    const rimHole = new THREE.Path();
    rimHole.moveTo(-0.70, -0.18);
    rimHole.lineTo(0.70, -0.18);
    rimHole.bezierCurveTo(0.68, 0.22, 0.36, 0.39, 0.34, 0.76);
    rimHole.bezierCurveTo(0.32, 1.12, 0.08, 1.35, -0.22, 1.35);
    rimHole.bezierCurveTo(-0.52, 1.35, -0.70, 1.18, -0.70, 0.92);
    rimHole.closePath();
    rimShape.holes.push(rimHole);

    const rimGeo = regGeo(
      new THREE.ExtrudeGeometry(rimShape, {
        depth: 0.26,
        curveSegments: 14,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.012,
        bevelSegments: 2,
      })
    );
    rimGeo.rotateX(-Math.PI * 0.5);
    const rimMesh = new THREE.Mesh(rimGeo, pianoLacquerMat);
    rimMesh.position.y = 0.72;
    pianoGroup.add(rimMesh);

    // Solid Lower Belly + Spruce Soundboard inside cavity
    const bellyShape = new THREE.Shape();
    bellyShape.moveTo(-0.78, -0.56);
    bellyShape.lineTo(0.78, -0.56);
    bellyShape.lineTo(0.78, -0.18);
    bellyShape.bezierCurveTo(0.78, 0.25, 0.44, 0.42, 0.42, 0.78);
    bellyShape.bezierCurveTo(0.40, 1.18, 0.12, 1.44, -0.22, 1.44);
    bellyShape.bezierCurveTo(-0.56, 1.44, -0.78, 1.24, -0.78, 0.96);
    bellyShape.closePath();
    const bellyPts = bellyShape.getPoints(10);

    const bellyGeo = regGeo(
      new THREE.ExtrudeGeometry(bellyShape, {
        depth: 0.08,
        curveSegments: 14,
        bevelEnabled: false,
      })
    );
    bellyGeo.rotateX(-Math.PI * 0.5);
    const bellyMesh = new THREE.Mesh(bellyGeo, pianoLacquerMat);
    bellyMesh.position.y = 0.67;
    pianoGroup.add(bellyMesh);

    const soundboardShape = new THREE.Shape();
    soundboardShape.moveTo(-0.71, -0.20);
    soundboardShape.lineTo(0.71, -0.20);
    soundboardShape.bezierCurveTo(0.69, 0.22, 0.37, 0.39, 0.35, 0.76);
    soundboardShape.bezierCurveTo(0.33, 1.13, 0.09, 1.36, -0.22, 1.36);
    soundboardShape.bezierCurveTo(-0.53, 1.36, -0.71, 1.19, -0.71, 0.92);
    soundboardShape.closePath();
    const soundboardGeo = regGeo(
      new THREE.ExtrudeGeometry(soundboardShape, {
        depth: 0.03,
        curveSegments: 12,
        bevelEnabled: false,
      })
    );
    soundboardGeo.rotateX(-Math.PI * 0.5);
    const soundboardMesh = new THREE.Mesh(soundboardGeo, soundboardSpruceMat);
    soundboardMesh.position.y = 0.75;
    pianoGroup.add(soundboardMesh);

    // Golden Cast-Iron Harp Plate Struts & Soundholes inside open body
    for (const [hx, hz, hw, hd, ry] of [
      [-0.45, -0.45, 0.07, 1.25, -0.05],
      [-0.08, -0.52, 0.06, 1.35, 0.08],
      [0.24, -0.34, 0.06, 0.95, 0.24],
    ]) {
      const strut = new THREE.Mesh(
        regGeo(new THREE.BoxGeometry(hw, 0.03, hd)),
        shipGoldMat
      );
      strut.position.set(hx, 0.80, hz);
      strut.rotation.y = ry;
      pianoGroup.add(strut);
    }
    const pinBlockPlate = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(1.38, 0.035, 0.22)),
      shipGoldMat
    );
    pinBlockPlate.position.set(0, 0.79, 0.08);
    pianoGroup.add(pinBlockPlate);

    // 22 Diagonal Stretched Bronze Strings & Brass Tuning Pins (InstancedMesh)
    const stringCount = 22;
    const stringGeo = regGeo(new THREE.CylinderGeometry(0.004, 0.004, 1.0, 5));
    stringGeo.rotateX(Math.PI * 0.5);
    const stringInst = new THREE.InstancedMesh(stringGeo, pianoStringMat, stringCount);
    const pinGeo = regGeo(new THREE.CylinderGeometry(0.008, 0.008, 0.035, 6));
    const pinInst = new THREE.InstancedMesh(pinGeo, shipGoldMat, stringCount);
    const sDummy = new THREE.Object3D();
    for (let si = 0; si < stringCount; si++) {
      const t = si / (stringCount - 1);
      const startX = THREE.MathUtils.lerp(-0.62, 0.62, t);
      const startZ = 0.14;
      const endX = THREE.MathUtils.lerp(-0.48, 0.28, t);
      const endZ = THREE.MathUtils.lerp(-1.22, -0.35, t * t);
      const len = Math.hypot(endX - startX, endZ - startZ);
      sDummy.position.set((startX + endX) * 0.5, 0.818, (startZ + endZ) * 0.5);
      sDummy.rotation.set(0, Math.atan2(endX - startX, endZ - startZ), 0);
      sDummy.scale.set(1, 1, len);
      sDummy.updateMatrix();
      stringInst.setMatrixAt(si, sDummy.matrix);

      sDummy.position.set(startX, 0.815, startZ);
      sDummy.rotation.set(0, 0, 0);
      sDummy.scale.set(1, 1, 1);
      sDummy.updateMatrix();
      pinInst.setMatrixAt(si, sDummy.matrix);
    }
    stringInst.instanceMatrix.needsUpdate = true;
    stringInst.computeBoundingSphere();
    pinInst.instanceMatrix.needsUpdate = true;
    pinInst.computeBoundingSphere();
    pianoGroup.add(stringInst, pinInst);

    // Keybed, Cheekblocks, Fallboard & Brass Nameplate
    const keybed = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(1.56, 0.085, 0.44)),
      pianoLacquerMat
    );
    keybed.position.set(0, 0.682, 0.39);
    pianoGroup.add(keybed);
    for (const side of [-1, 1] as const) {
      const cheek = new THREE.Mesh(
        regGeo(new THREE.BoxGeometry(0.09, 0.14, 0.36)),
        pianoLacquerMat
      );
      cheek.position.set(side * 0.735, 0.77, 0.41);
      pianoGroup.add(cheek);
    }
    const fallboard = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(1.38, 0.14, 0.035)),
      pianoLacquerMat
    );
    fallboard.position.set(0, 0.815, 0.25);
    fallboard.rotation.x = -0.22;
    const brassStrip = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.42, 0.028, 0.01)),
      shipGoldMat
    );
    brassStrip.position.set(0, 0.815, 0.27);
    brassStrip.rotation.x = -0.22;
    pianoGroup.add(fallboard, brassStrip);

    // Keyboard: Ivory Keybed Strip + 36 Ebony Sharp Keys (InstancedMesh)
    const ivoryDeck = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(1.36, 0.028, 0.28)),
      pianoIvoryMat
    );
    ivoryDeck.position.set(0, 0.738, 0.43);
    pianoGroup.add(ivoryDeck);
    const sharpCoords: number[] = [];
    const whiteCount = 52;
    const keySpan = 1.34;
    const whiteStep = keySpan / whiteCount;
    for (let wi = 0; wi < whiteCount - 1; wi++) {
      const noteInOctave = wi % 7; // A=0, B=1, C=2, D=3, E=4, F=5, G=6
      if (noteInOctave !== 1 && noteInOctave !== 4) {
        sharpCoords.push(-keySpan * 0.5 + (wi + 1) * whiteStep);
      }
    }
    const sharpGeo = regGeo(new THREE.BoxGeometry(whiteStep * 0.58, 0.024, 0.17));
    const sharpInst = new THREE.InstancedMesh(sharpGeo, pianoLacquerMat, sharpCoords.length);
    for (let si = 0; si < sharpCoords.length; si++) {
      sDummy.position.set(sharpCoords[si], 0.758, 0.37);
      sDummy.rotation.set(0, 0, 0);
      sDummy.scale.set(1, 1, 1);
      sDummy.updateMatrix();
      sharpInst.setMatrixAt(si, sDummy.matrix);
    }
    sharpInst.instanceMatrix.needsUpdate = true;
    sharpInst.computeBoundingSphere();
    pianoGroup.add(sharpInst);

    // Ornate Music Desk & Open Sheet Music Folio
    const musicDeskGroup = new THREE.Group();
    musicDeskGroup.position.set(0, 1.00, 0.19);
    musicDeskGroup.rotation.x = -0.24;
    const deskRail = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.76, 0.032, 0.06)),
      pianoLacquerMat
    );
    deskRail.position.set(0, 0.015, 0.02);
    const deskFrame = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.74, 0.24, 0.022)),
      pianoLacquerMat
    );
    deskFrame.position.set(0, 0.14, -0.01);
    const sheetMesh = new THREE.Mesh(
      regGeo(new THREE.PlaneGeometry(0.56, 0.32)),
      sheetMusicMat
    );
    sheetMesh.position.set(0, 0.17, 0.008);
    musicDeskGroup.add(deskRail, deskFrame, sheetMesh);
    pianoGroup.add(musicDeskGroup);

    // Propped-Open Curved Grand Lid (hinged along spine x = -0.77, lifted 32°)
    const lidShape = new THREE.Shape();
    lidShape.moveTo(-0.78, -0.26);
    lidShape.lineTo(0.78, -0.26);
    lidShape.lineTo(0.78, -0.18);
    lidShape.bezierCurveTo(0.78, 0.25, 0.44, 0.42, 0.42, 0.78);
    lidShape.bezierCurveTo(0.40, 1.18, 0.12, 1.44, -0.22, 1.44);
    lidShape.bezierCurveTo(-0.56, 1.44, -0.78, 1.24, -0.78, 0.96);
    lidShape.closePath();
    const lidPts = lidShape.getPoints(10);

    const lidAngle = 0.56;
    const lidPivotX = -0.77;
    const lidPivotY = 0.99;
    const lidGeo = regGeo(
      new THREE.ExtrudeGeometry(lidShape, {
        depth: 0.034,
        curveSegments: 14,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.01,
        bevelSegments: 2,
      })
    );
    lidGeo.rotateX(-Math.PI * 0.5);
    lidGeo.translate(-lidPivotX, 0, 0);
    const lidMesh = new THREE.Mesh(lidGeo, pianoLacquerMat);
    lidMesh.position.set(lidPivotX, lidPivotY, 0);
    lidMesh.rotation.z = lidAngle;
    pianoGroup.add(lidMesh);

    // Brass Lid Hinges along Spine
    for (const hz of [-0.96, -0.35, 0.14]) {
      const hinge = new THREE.Mesh(
        regGeo(new THREE.BoxGeometry(0.04, 0.045, 0.11)),
        shipGoldMat
      );
      hinge.position.set(-0.775, 0.985, hz);
      pianoGroup.add(hinge);
    }

    // Angled Lid Prop Stick (rim top to lid underside)
    const propBase = new THREE.Vector3(0.67, 0.94, 0.05);
    const propTip = new THREE.Vector3(
      lidPivotX + 1.38 * Math.cos(lidAngle),
      lidPivotY + 1.38 * Math.sin(lidAngle),
      0.05
    );
    const propMid = new THREE.Vector3().lerpVectors(propBase, propTip, 0.5);
    const propVec = new THREE.Vector3().subVectors(propTip, propBase);
    const propLen = propVec.length();
    const propQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      propVec.clone().normalize()
    );
    const propStick = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.016, 0.022, propLen, 8)),
      pianoLacquerMat
    );
    propStick.position.copy(propMid);
    propStick.quaternion.copy(propQuat);
    const propCap = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.04, 8)),
      shipGoldMat
    );
    propCap.position.copy(propBase);
    propCap.quaternion.copy(propQuat);
    pianoGroup.add(propStick, propCap);

    // Three Turned Edwardian Grand Piano Legs (LatheGeometry) + Brass Caster Ferrules
    const legProfile = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.026, 0.0),
      new THREE.Vector2(0.028, 0.06),
      new THREE.Vector2(0.022, 0.10),
      new THREE.Vector2(0.046, 0.24),
      new THREE.Vector2(0.066, 0.42),
      new THREE.Vector2(0.048, 0.52),
      new THREE.Vector2(0.062, 0.60),
      new THREE.Vector2(0.072, 0.68),
      new THREE.Vector2(0.001, 0.68),
    ];
    const turnedLegGeo = regGeo(new THREE.LatheGeometry(legProfile, 12));
    const casterGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.045, 10));
    const legMountGeo = regGeo(new THREE.BoxGeometry(0.16, 0.08, 0.16));
    const pianoLegPositions: Array<[number, number]> = [
      [-0.63, 0.44],
      [0.63, 0.44],
      [-0.24, -1.14],
    ];
    for (const [lx, lz] of pianoLegPositions) {
      const leg = new THREE.Mesh(turnedLegGeo, pianoLacquerMat);
      leg.position.set(lx, 0, lz);
      const ferrule = new THREE.Mesh(casterGeo, shipGoldMat);
      ferrule.position.set(lx, 0.025, lz);
      const mount = new THREE.Mesh(legMountGeo, pianoLacquerMat);
      mount.position.set(lx, 0.66, lz);
      pianoGroup.add(leg, ferrule, mount);
    }

    // Carved Pedal Lyre & 3 Brass Pedals
    const pedalBox = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.36, 0.10, 0.14)),
      pianoLacquerMat
    );
    pedalBox.position.set(0, 0.07, 0.36);
    pianoGroup.add(pedalBox);
    for (const side of [-1, 1] as const) {
      const lyreCol = new THREE.Mesh(
        regGeo(new THREE.CylinderGeometry(0.024, 0.028, 0.56, 8)),
        pianoLacquerMat
      );
      lyreCol.position.set(side * 0.13, 0.38, 0.36);
      const stayRod = new THREE.Mesh(
        regGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.62, 6)),
        shipGoldMat
      );
      stayRod.position.set(side * 0.11, 0.38, 0.18);
      stayRod.rotation.x = 0.58;
      pianoGroup.add(lyreCol, stayRod);
    }
    for (const px of [-0.085, 0, 0.085]) {
      const pedal = new THREE.Mesh(
        regGeo(new THREE.BoxGeometry(0.036, 0.018, 0.13)),
        shipGoldMat
      );
      pedal.position.set(px, 0.06, 0.44);
      pedal.rotation.x = 0.14;
      pianoGroup.add(pedal);
    }

    // Padded Tufted Crimson Velvet Piano Bench (4 turned legs + mahogany frame + cushion)
    const benchZ = 1.06;
    const benchFrame = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.98, 0.07, 0.38)),
      pianoLacquerMat
    );
    benchFrame.position.set(0, 0.43, benchZ);
    const benchCushion = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.94, 0.068, 0.35)),
      mats.velvetCrimson
    );
    benchCushion.position.set(0, 0.49, benchZ);
    pianoGroup.add(benchFrame, benchCushion);
    const benchLegGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.020, 0.42, 8));
    const benchLegs: Array<[number, number]> = [
      [-0.42, benchZ - 0.13],
      [0.42, benchZ - 0.13],
      [-0.42, benchZ + 0.13],
      [0.42, benchZ + 0.13],
    ];
    for (const [bx, bz] of benchLegs) {
      const bLeg = new THREE.Mesh(benchLegGeo, pianoLacquerMat);
      bLeg.position.set(bx, 0.21, bz);
      const bTip = new THREE.Mesh(
        regGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.035, 8)),
        shipGoldMat
      );
      bTip.position.set(bx, 0.018, bz);
      pianoGroup.add(bLeg, bTip);
    }

    // Nicely Shaped Custom Shadow Volumes (Curved Grand Body, Open Tilted Lid, 3 Turned Legs, Prop Stick, Music Desk, Lyre & Bench)
    const pianoTransformMat = new THREE.Matrix4().compose(
      new THREE.Vector3(TITANIC_CENTER_X + pianoX, D_DECK_Y, TITANIC_CENTER_Z + pianoS),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), pianoYaw),
      new THREE.Vector3(1, 1, 1)
    );
    const pushPianoPartOccluder = (template: OccluderTemplate, localMat: THREE.Matrix4) => {
      const worldMat = new THREE.Matrix4().multiplyMatrices(pianoTransformMat, localMat);
      const caster: StaticShadowCaster = { template, matrix: worldMat };
      interiorShadowCasters.push(caster);
      interiorOccluders.push(buildStaticOccluderRecord(caster));
    };

    const identMat = new THREE.Matrix4();
    // 1) Curved S-Bentside Grand Piano Body (y = 0.68 .. 0.98)
    const pianoBodyTemplate = createExtrudedPolygonOccluderTemplate(bellyPts, 0.68, 0.98);
    pushPianoPartOccluder(pianoBodyTemplate, identMat);

    // 2) Curved Open Tilted Grand Lid (y = 0 .. 0.04, rotated +32° around spine hinge)
    const lidLocalMat = new THREE.Matrix4()
      .makeTranslation(lidPivotX, lidPivotY, 0)
      .multiply(new THREE.Matrix4().makeRotationZ(lidAngle))
      .multiply(new THREE.Matrix4().makeTranslation(-lidPivotX, 0, 0));
    const pianoLidTemplate = createExtrudedPolygonOccluderTemplate(lidPts, 0.0, 0.04, lidLocalMat);
    pushPianoPartOccluder(pianoLidTemplate, identMat);

    // 3) Lid Prop Stick & 3 Tapered Turned Legs
    const propTemplate = createClosedPrismOccluderTemplate(0.018, 0.022, propLen, 6);
    pushPianoPartOccluder(
      propTemplate,
      new THREE.Matrix4().compose(propMid, propQuat, new THREE.Vector3(1, 1, 1))
    );
    const legShadowTemplate = createClosedPrismOccluderTemplate(0.068, 0.032, 0.68, 8);
    for (const [lx, lz] of pianoLegPositions) {
      pushPianoPartOccluder(
        legShadowTemplate,
        new THREE.Matrix4().makeTranslation(lx, 0.34, lz)
      );
    }

    // 4) Keybed, Music Desk, Pedal Lyre Columns & Pedal Box
    pushPianoPartOccluder(
      UNIT_BOX_OCCLUDER,
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, 0.682, 0.39),
        new THREE.Quaternion(),
        new THREE.Vector3(1.56, 0.085, 0.44)
      )
    );
    pushPianoPartOccluder(
      UNIT_BOX_OCCLUDER,
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, 1.13, 0.16),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.24),
        new THREE.Vector3(0.74, 0.25, 0.03)
      )
    );
    pushPianoPartOccluder(
      UNIT_BOX_OCCLUDER,
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, 0.07, 0.36),
        new THREE.Quaternion(),
        new THREE.Vector3(0.36, 0.10, 0.14)
      )
    );
    for (const side of [-1, 1] as const) {
      pushPianoPartOccluder(
        UNIT_BOX_OCCLUDER,
        new THREE.Matrix4().compose(
          new THREE.Vector3(side * 0.13, 0.38, 0.36),
          new THREE.Quaternion(),
          new THREE.Vector3(0.05, 0.56, 0.05)
        )
      );
    }

    // 5) Piano Bench Seat & 4 Tapered Bench Legs
    pushPianoPartOccluder(
      UNIT_BOX_OCCLUDER,
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, 0.46, benchZ),
        new THREE.Quaternion(),
        new THREE.Vector3(0.98, 0.12, 0.38)
      )
    );
    const benchLegShadowTemplate = createClosedPrismOccluderTemplate(0.034, 0.022, 0.42, 6);
    for (const [bx, bz] of benchLegs) {
      pushPianoPartOccluder(
        benchLegShadowTemplate,
        new THREE.Matrix4().makeTranslation(bx, 0.21, bz)
      );
    }

    // Colliders keeping walkway around the piano tight and smooth
    const addLocalPianoCol = (lx0: number, lx1: number, lz0: number, lz1: number, maxY: number) => {
      const cosY = Math.cos(pianoYaw);
      const sinY = Math.sin(pianoYaw);
      let minSx = Infinity, maxSx = -Infinity, minS = Infinity, maxS = -Infinity;
      for (const cx of [lx0, lx1]) {
        for (const cz of [lz0, lz1]) {
          const rx = pianoX + cx * cosY + cz * sinY;
          const rz = pianoS - cx * sinY + cz * cosY;
          if (rx < minSx) minSx = rx;
          if (rx > maxSx) maxSx = rx;
          if (rz < minS) minS = rz;
          if (rz > maxS) maxS = rz;
        }
      }
      addShipCol(minSx, maxSx, minS, maxS, D_DECK_Y - 0.1, D_DECK_Y + maxY);
    };
    addLocalPianoCol(-0.84, 0.84, -0.58, 0.64, 1.85);
    addLocalPianoCol(-0.78, 0.46, -1.46, -0.58, 1.85);
    addLocalPianoCol(-0.52, 0.52, benchZ - 0.22, benchZ + 0.22, 0.85);

    // Decorative Brass Atrium Spotlight Sconce on back of Mid-Landing Clock Wall casting the piano shadow!
    const sconceMount = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.14, 0.18, 0.16, 10)),
      shipGoldMat
    );
    sconceMount.rotation.x = Math.PI * 0.5;
    sconceMount.position.set(-0.8, MID_LANDING_Y + 1.55, -23.12);
    const sconceCone = new THREE.Mesh(
      regGeo(new THREE.ConeGeometry(0.18, 0.28, 12)),
      shipGoldMat
    );
    sconceCone.position.set(-0.74, MID_LANDING_Y + 1.48, -22.92);
    sconceCone.rotation.set(0.68, 0, -0.22);
    const sconceBulb = new THREE.Mesh(
      regGeo(new THREE.SphereGeometry(0.11, 10, 8)),
      shipWarmWindowMat
    );
    sconceBulb.position.set(-0.72, MID_LANDING_Y + 1.40, -22.85);
    interiorGroup.add(sconceMount, sconceCone, sconceBulb);
  }

  // 3) C-Deck Mezzanine Aft Reading Gallery: Marble Fireplace Hearth, Mahogany Bookcases, Reading Tables & Potted Palms
  for (const [tx, ts] of [
    [-5.5, -5.0],
    [5.5, -5.0],
  ]) {
    const ped = new THREE.Mesh(tblPedGeo, interiorOakMat);
    ped.position.set(tx, C_DECK_Y + 0.39, ts);
    const top = new THREE.Mesh(tblTopGeo, linenClothMat);
    top.scale.set(0.86, 1, 0.86);
    top.position.set(tx, C_DECK_Y + 0.82, ts);
    const lamp = new THREE.Mesh(lampShadeGeo, shipWarmWindowMat);
    lamp.position.set(tx, C_DECK_Y + 1.19, ts);
    interiorGroup.add(ped, top, lamp);
    addDecorCyl(0.1, 0.14, 0.05, 8, tx, C_DECK_Y + 0.91, ts, shipGoldMat);
    addDecorCyl(0.022, 0.028, 0.23, 8, tx, C_DECK_Y + 1.03, ts, shipGoldMat);
    // Porcelain teacups & leather-bound book on reading table
    addDecorCyl(0.1, 0.09, 0.014, 8, tx - 0.44, C_DECK_Y + 0.897, ts + 0.28, porcelainMat);
    addDecorCyl(0.055, 0.042, 0.065, 8, tx - 0.44, C_DECK_Y + 0.935, ts + 0.28, porcelainMat);
    addDecorBox(0.24, 0.04, 0.32, tx + 0.44, C_DECK_Y + 0.91, ts - 0.24, mats.velvetCrimson, 0.35);
    // 2 sculpted Edwardian armchairs flanking each reading table
    addEdwardianChair(tx - 1.24, C_DECK_Y, ts, -Math.PI * 0.5);
    addEdwardianChair(tx + 1.24, C_DECK_Y, ts, Math.PI * 0.5);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + tx, C_DECK_Y + 0.45, TITANIC_CENTER_Z + ts, 0.9, 0.45, 0.9, 0, 0, 0, true);
    addShipCol(tx - 1.25, tx + 1.25, ts - 1.1, ts + 1.1, C_DECK_Y - 0.1, C_DECK_Y + 1.5);
  }
  // Ornate Edwardian Marble Fireplace Hearth & Glowing Coal Fire centered on solid C-Deck Aft Bulkhead (s = +1.55)
  {
    const fpS = 1.55;
    addDecorBox(2.9, 0.12, 0.98, 0, C_DECK_Y + 0.06, fpS - 0.08, interiorTileFloorMat); // Hearthstone
    addDecorBox(2.55, 1.38, 0.62, 0, C_DECK_Y + 0.78, fpS + 0.05, interiorWallCreamMat); // Carved marble surround
    addDecorBox(1.22, 0.96, 0.44, 0, C_DECK_Y + 0.6, fpS - 0.07, hullBlackMat); // Cast-iron firebox recess
    // Glowing coal embers & iron fire grate bars
    addDecorBox(0.92, 0.18, 0.3, 0, C_DECK_Y + 0.24, fpS - 0.06, emberGlowMat);
    for (let gi = -3; gi <= 3; gi++) {
      addDecorBox(0.03, 0.24, 0.03, gi * 0.14, C_DECK_Y + 0.28, fpS - 0.24, pierIronMat);
    }
    addDecorBox(2.84, 0.12, 0.76, 0, C_DECK_Y + 1.52, fpS + 0.02, interiorOakMat); // Carved oak mantel shelf
    // Brass Edwardian mantle clock & twin brass candlesticks on the mantel
    addDecorBox(0.46, 0.38, 0.2, 0, C_DECK_Y + 1.77, fpS + 0.02, interiorOakMat);
    addDecorCyl(0.13, 0.13, 0.04, 12, 0, C_DECK_Y + 1.78, fpS - 0.09, porcelainMat, 0, Math.PI * 0.5);
    addDecorCyl(0.15, 0.15, 0.03, 12, 0, C_DECK_Y + 1.78, fpS - 0.075, shipGoldMat, 0, Math.PI * 0.5);
    for (const cxC of [-1.05, 1.05]) {
      addDecorCyl(0.05, 0.07, 0.26, 8, cxC, C_DECK_Y + 1.71, fpS + 0.02, shipGoldMat);
      addDecorSphere(0.03, 6, 6, cxC, C_DECK_Y + 1.88, fpS + 0.02, shipWarmWindowMat);
    }
    // Carved gilded overmantel mirror framed above the fireplace
    addDecorBox(2.1, 1.32, 0.1, 0, C_DECK_Y + 2.66, 1.86, shipGoldMat);
    addDecorBox(1.86, 1.08, 0.06, 0, C_DECK_Y + 2.66, 1.81, shipDarkPaneMat);
    addShipCol(-1.55, 1.55, fpS - 0.58, 2.1, C_DECK_Y - 0.1, C_DECK_Y + 3.2);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X, C_DECK_Y + 0.85, TITANIC_CENTER_Z + fpS, 1.38, 0.85, 0.38, 0, 0, 0, true);
  }
  // Twin Carved Mahogany Bookcases stocked with leather-bound volumes flanking the C-Deck Fireplace
  for (const [bkIdx, bkX] of [
    [1, -3.55],
    [2, 3.55],
  ] as const) {
    const bkS = 1.62;
    addDecorBox(2.35, 2.48, 0.48, bkX, C_DECK_Y + 1.24, bkS, interiorOakMat);
    addDecorBox(2.5, 0.14, 0.58, bkX, C_DECK_Y + 2.52, bkS, interiorOakMat);
    for (let sh = 0; sh < 4; sh++) {
      const sy = C_DECK_Y + 0.42 + sh * 0.5;
      addDecorBox(2.18, 0.05, 0.42, bkX, sy, bkS - 0.04, mats.mahoganyWood);
      addBookRow(bkX, sy + 0.025, bkS, 2.04, -0.14, bkIdx * 11 + sh * 5);
    }
    addShipCol(bkX - 1.28, bkX + 1.28, bkS - 0.34, 2.1, C_DECK_Y - 0.1, C_DECK_Y + 2.65);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + bkX, C_DECK_Y + 1.25, TITANIC_CENTER_Z + bkS, 1.2, 1.25, 0.28, 0, 0, 0, true);
  }
  // Potted palms flanking C-Deck Forward Mezzanine Overlook
  for (const pxPalm of [-7.5, 7.5]) {
    addPottedPalm(pxPalm, C_DECK_Y, -36.8, 0.95);
    addShipCol(pxPalm - 0.38, pxPalm + 0.38, -37.18, -36.42, C_DECK_Y - 0.1, C_DECK_Y + 1.8);
  }

  // 4) B-Deck Café Parisien: Parisian Bistro Tables, Wrought-Iron Chairs, Pastry Stands & White Ivy Garden Trellises!
  for (const [tx, ts] of [
    [-6.5, -5.5],
    [0.0, -5.5],
    [6.5, -5.5],
  ]) {
    const ped = new THREE.Mesh(tblPedGeo, pierIronMat);
    ped.position.set(tx, B_DECK_Y + 0.39, ts);
    const top = new THREE.Mesh(tblTopGeo, interiorWallCreamMat);
    top.scale.set(0.82, 1, 0.82);
    top.position.set(tx, B_DECK_Y + 0.82, ts);
    const lamp = new THREE.Mesh(lampShadeGeo, shipWarmWindowMat);
    lamp.position.set(tx, B_DECK_Y + 1.18, ts);
    interiorGroup.add(ped, top, lamp);
    addDecorCyl(0.09, 0.13, 0.04, 8, tx, B_DECK_Y + 0.91, ts, shipGoldMat);
    addDecorCyl(0.02, 0.024, 0.22, 6, tx, B_DECK_Y + 1.03, ts, shipGoldMat);
    // 2-tier silver Parisian pastry stand & espresso cups
    addDecorCyl(0.18, 0.16, 0.018, 10, tx + 0.42, B_DECK_Y + 0.902, ts + 0.22, silverwareMat);
    addDecorCyl(0.016, 0.016, 0.2, 6, tx + 0.42, B_DECK_Y + 1.0, ts + 0.22, silverwareMat);
    addDecorCyl(0.12, 0.11, 0.016, 10, tx + 0.42, B_DECK_Y + 1.09, ts + 0.22, silverwareMat);
    for (let c = 0; c < 4; c++) {
      const ang = (c / 4) * Math.PI * 2 + Math.PI * 0.25;
      // Espresso cup & saucer
      const ex = tx + Math.cos(ang) * 0.62;
      const es = ts + Math.sin(ang) * 0.62;
      addDecorCyl(0.085, 0.075, 0.014, 8, ex, B_DECK_Y + 0.897, es, porcelainMat);
      addDecorCyl(0.048, 0.036, 0.055, 8, ex, B_DECK_Y + 0.93, es, porcelainMat);
      // Wrought-iron & cream Parisian bistro chair
      const cx = tx + Math.cos(ang) * 1.24;
      const cs = ts + Math.sin(ang) * 1.24;
      addEdwardianChair(cx, B_DECK_Y, cs, Math.atan2(Math.cos(ang), Math.sin(ang)), true);
      pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + cx, B_DECK_Y + 0.46, TITANIC_CENTER_Z + cs, 0.22, 0.46, 0.22, 0, 0, 0, true);
    }
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + tx, B_DECK_Y + 0.39, TITANIC_CENTER_Z + ts, 0.2, 0.39, 0.2, 0, 0, 0, true);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + tx, B_DECK_Y + 0.82, TITANIC_CENTER_Z + ts, 0.88, 0.08, 0.88, 0, 0, 0, true);
    addShipCol(tx - 1.15, tx + 1.15, ts - 1.15, ts + 1.15, B_DECK_Y - 0.1, B_DECK_Y + 1.5);
  }
  // Iconic Café Parisien white wooden lattice trellises & climbing green ivy on side wall piers & aft window boxes (clear of doors!)
  for (const side of [-1, 1] as const) {
    const trX = side * 11.42;
    for (const pierS of [-10.2, -5.6, -1.0]) {
      // White wooden garden planter box + vertical lattice strips + emerald ivy clusters
      addDecorBox(0.32, 0.56, 1.48, trX, B_DECK_Y + 0.28, pierS, cafeTrellisWhiteMat);
      addDecorBox(0.05, 2.7, 0.05, trX + side * 0.08, B_DECK_Y + 1.9, pierS - 0.62, cafeTrellisWhiteMat);
      addDecorBox(0.05, 2.7, 0.05, trX + side * 0.08, B_DECK_Y + 1.9, pierS + 0.62, cafeTrellisWhiteMat);
      for (let ti = 0; ti < 5; ti++) {
        addDecorBox(0.04, 0.04, 1.28, trX + side * 0.08, B_DECK_Y + 0.85 + ti * 0.55, pierS, cafeTrellisWhiteMat);
      }
      // Climbing ivy vine tufts
      for (let vi = 0; vi < 6; vi++) {
        addDecorBox(
          0.14,
          0.26,
          0.32,
          trX + side * 0.02,
          B_DECK_Y + 0.72 + vi * 0.42,
          pierS + ((vi % 2 === 0 ? -1 : 1) * 0.28),
          cafeIvyMat,
          0,
          0.25 * (vi % 2 === 0 ? 1 : -1),
          0
        );
      }
    }
    // Potted palms under B-Deck aft windows (sx = ±4.2, s = +1.25 — completely clear of all 3 aft doors!)
    addPottedPalm(side * 4.2, B_DECK_Y, 1.25, 0.95);
    addShipCol(side * 4.2 - 0.38, side * 4.2 + 0.38, 0.87, 1.63, B_DECK_Y - 0.1, B_DECK_Y + 1.8);
  }

  // 5) A-Deck Reading & Music Lounge: Glossy Ebony Baby Grand Piano, Reading Armchairs, Sheet-Music Credenza & Potted Palms
  {
    const px = -4.6;
    const ps = -8.8;
    // Glossy ebony rim & curved tail approximation (stepped cabinet + rounded tail cylinder + open lid!)
    addDecorBox(1.62, 0.28, 1.38, px, A_DECK_Y + 0.84, ps + 0.46, ebonyLacquerMat);
    addDecorBox(1.24, 0.28, 0.94, px - 0.16, A_DECK_Y + 0.84, ps - 0.56, ebonyLacquerMat);
    addDecorCyl(0.62, 0.62, 0.28, 14, px - 0.16, A_DECK_Y + 0.84, ps - 1.0, ebonyLacquerMat);
    // Warm spruce soundboard & gleaming brass harp strings visible beneath the open lid
    addDecorBox(1.42, 0.04, 1.18, px, A_DECK_Y + 0.97, ps + 0.38, interiorOakMat);
    addDecorBox(1.06, 0.04, 0.86, px - 0.16, A_DECK_Y + 0.97, ps - 0.52, interiorOakMat);
    for (let si = 0; si < 9; si++) {
      const strX = px - 0.6 + si * 0.14;
      const strLen = 1.95 - si * 0.11;
      addDecorBox(0.014, 0.014, strLen, strX, A_DECK_Y + 1.005, ps + 0.82 - strLen * 0.5, shipGoldMat);
    }
    // Propped-open glossy ebony lid angled gracefully up on the bass/port side + brass prop stick
    addDecorBox(1.58, 0.045, 2.24, px - 0.12, A_DECK_Y + 1.38, ps - 0.12, ebonyLacquerMat, 0, 0, -0.44);
    addDecorCyl(0.014, 0.014, 0.82, 6, px + 0.56, A_DECK_Y + 1.38, ps + 0.05, shipGoldMat, 0, 0, 0.12);
    // 3 tapered ebony legs with brass casters + central brass pedal lyre
    for (const [lx, ls] of [
      [px - 0.68, ps + 1.02],
      [px + 0.68, ps + 1.02],
      [px - 0.16, ps - 1.36],
    ]) {
      addDecorCyl(0.068, 0.042, 0.66, 8, lx, A_DECK_Y + 0.37, ls, ebonyLacquerMat);
      addDecorCyl(0.045, 0.045, 0.06, 8, lx, A_DECK_Y + 0.03, ls, shipGoldMat);
    }
    addDecorBox(0.32, 0.08, 0.14, px, A_DECK_Y + 0.12, ps + 0.66, ebonyLacquerMat);
    for (const pdOff of [-0.09, 0, 0.09]) {
      addDecorBox(0.03, 0.025, 0.14, px + pdOff, A_DECK_Y + 0.09, ps + 0.74, shipGoldMat);
    }
    // Keyboard bed, crisp ivory white keys & ebony black accidentals + music desk
    addDecorBox(1.58, 0.1, 0.42, px, A_DECK_Y + 0.73, ps + 1.28, ebonyLacquerMat);
    addDecorBox(1.42, 0.045, 0.24, px, A_DECK_Y + 0.795, ps + 1.35, porcelainMat);
    for (let ki = 0; ki < 14; ki++) {
      if (ki % 7 === 2 || ki % 7 === 6) continue;
      addDecorBox(0.035, 0.032, 0.13, px - 0.62 + ki * 0.095, A_DECK_Y + 0.825, ps + 1.29, ebonyLacquerMat);
    }
    addDecorBox(0.62, 0.28, 0.025, px, A_DECK_Y + 1.12, ps + 1.02, linenClothMat, 0, -0.26);
    // Tufted crimson-velvet ebony piano bench with 4 legs
    addDecorBox(1.06, 0.08, 0.44, px, A_DECK_Y + 0.44, ps + 2.18, ebonyLacquerMat);
    addDecorBox(1.0, 0.075, 0.38, px, A_DECK_Y + 0.51, ps + 2.18, mats.velvetCrimson);
    for (const [bx, bz] of [
      [-0.46, -0.16],
      [0.46, -0.16],
      [-0.46, 0.16],
      [0.46, 0.16],
    ]) {
      addDecorCyl(0.028, 0.022, 0.42, 6, px + bx, A_DECK_Y + 0.21, ps + 2.18 + bz, ebonyLacquerMat);
    }
    addShipCol(-5.8, -3.4, -10.4, -6.2, A_DECK_Y - 0.1, A_DECK_Y + 1.6);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X - 4.6, A_DECK_Y + 0.65, TITANIC_CENTER_Z - 8.8, 0.95, 0.55, 1.3, 0, 0, 0, true);
  }

  for (const [tx, ts] of [[4.8, -8.8]]) {
    const ped = new THREE.Mesh(tblPedGeo, interiorOakMat);
    ped.position.set(tx, A_DECK_Y + 0.39, ts);
    const top = new THREE.Mesh(tblTopGeo, linenClothMat);
    top.scale.set(0.84, 1, 0.84);
    top.position.set(tx, A_DECK_Y + 0.82, ts);
    const lamp = new THREE.Mesh(lampShadeGeo, shipWarmWindowMat);
    lamp.position.set(tx, A_DECK_Y + 1.18, ts);
    interiorGroup.add(ped, top, lamp);
    addDecorCyl(0.1, 0.13, 0.04, 8, tx, A_DECK_Y + 0.91, ts, shipGoldMat);
    addDecorCyl(0.022, 0.028, 0.22, 6, tx, A_DECK_Y + 1.03, ts, shipGoldMat);
    // Silver tea service tray + open reading book + 3 Edwardian reading chairs
    addDecorCyl(0.24, 0.22, 0.018, 10, tx - 0.36, A_DECK_Y + 0.9, ts + 0.24, silverwareMat);
    addDecorCyl(0.075, 0.09, 0.18, 8, tx - 0.36, A_DECK_Y + 0.99, ts + 0.24, silverwareMat);
    addDecorBox(0.26, 0.035, 0.34, tx + 0.42, A_DECK_Y + 0.91, ts - 0.2, emeraldShadeMat, -0.22);
    for (const ang of [Math.PI * 0.2, Math.PI * 0.95, Math.PI * 1.65]) {
      const cx = tx + Math.cos(ang) * 1.28;
      const cs = ts + Math.sin(ang) * 1.28;
      addEdwardianChair(cx, A_DECK_Y, cs, Math.atan2(Math.cos(ang), Math.sin(ang)));
    }
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + tx, A_DECK_Y + 0.45, TITANIC_CENTER_Z + ts, 0.9, 0.45, 0.9, 0, 0, 0, true);
    addShipCol(tx - 1.2, tx + 1.2, ts - 1.2, ts + 1.2, A_DECK_Y - 0.1, A_DECK_Y + 1.5);
  }
  // Low Carved Mahogany Sheet-Music Credenza tucked cleanly beneath A-Deck starboard aft window (h = 0.82m, below 0.85m sill!)
  {
    const crX = 4.9;
    const crS = -5.58;
    addDecorBox(2.8, 0.78, 0.56, crX, A_DECK_Y + 0.39, crS, interiorOakMat);
    addDecorBox(2.92, 0.05, 0.62, crX, A_DECK_Y + 0.805, crS, interiorTileFloorMat);
    addBookRow(crX, A_DECK_Y + 0.44, crS, 2.4, -0.16, 17);
    addBankersLamp(crX + 0.95, A_DECK_Y + 0.83, crS, 0);
    addShipCol(crX - 1.5, crX + 1.5, crS - 0.38, -5.0, A_DECK_Y - 0.1, A_DECK_Y + 1.2);
    pushBoxOccluder(interiorOccluders, false, TITANIC_CENTER_X + crX, A_DECK_Y + 0.42, TITANIC_CENTER_Z + crS, 1.45, 0.42, 0.3, 0, 0, 0, true);
  }
  // Potted palms framing A-Deck Grand Dome Staircase landing
  for (const pxPalm of [-3.4, 3.4]) {
    addPottedPalm(pxPalm, A_DECK_Y, -28.4, 0.9);
    addShipCol(pxPalm - 0.36, pxPalm + 0.36, -28.76, -28.04, A_DECK_Y - 0.1, A_DECK_Y + 1.7);
  }

  // 5b) Command Bridge Lower Chart/Marconi Room (y = BOAT_DECK_Y) & Upper Wheelhouse + Wings (y = BRIDGE_Y)
  addIntMesh(interiorOakMat, 0, BOAT_DECK_Y + 0.018, -49.5, 13.7, 0.028, 8.7);
  addIntMesh(shipCarpetMat, 0, BOAT_DECK_Y + 0.04, -47.4, 11.4, 0.02, 2.8);

  // North Atlantic Chart Table in Lower Chart Room (sx = 0, s = -52.6) with Brass Navigation Tools & Rolled Charts
  const chartTex = regTex(buildAtlanticChartTexture());
  const chartMapMat = regMat(
    new THREE.MeshStandardMaterial({
      map: chartTex,
      roughness: 0.48,
    })
  );
  addIntMesh(interiorOakMat, 0, BOAT_DECK_Y + 0.475, -52.6, 2.4, 0.85, 1.2);
  addIntMesh(mats.mahoganyWood, 0, BOAT_DECK_Y + 0.92, -52.6, 2.55, 0.08, 1.35);
  const chartTop = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(2.25, 1.12)), chartMapMat);
  chartTop.rotation.x = -Math.PI * 0.5;
  chartTop.position.set(0, BOAT_DECK_Y + 0.975, -52.6);
  interiorGroup.add(chartTop);
  addBankersLamp(-0.92, BOAT_DECK_Y + 0.96, -52.95, 0.25);
  // Brass parallel ruler, chart dividers, brass compass bowl & rolled North Atlantic charts
  addDecorBox(0.46, 0.014, 0.06, 0.12, BOAT_DECK_Y + 0.985, -52.42, shipGoldMat, 0.34);
  addDecorBox(0.46, 0.014, 0.06, 0.16, BOAT_DECK_Y + 0.985, -52.32, shipGoldMat, 0.34);
  addDecorCyl(0.11, 0.12, 0.07, 10, 0.88, BOAT_DECK_Y + 0.995, -52.88, shipGoldMat);
  addDecorCyl(0.085, 0.085, 0.02, 10, 0.88, BOAT_DECK_Y + 1.035, -52.88, porcelainMat);
  addDecorCyl(0.042, 0.042, 0.72, 8, 0.96, BOAT_DECK_Y + 1.005, -52.28, linenClothMat, 0.2, 0, Math.PI * 0.5);
  addShipCol(-1.38, 1.38, -53.35, -51.85, BOAT_DECK_Y - 0.1, BOAT_DECK_Y + 1.5);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X, BOAT_DECK_Y + 0.48, TITANIC_CENTER_Z - 52.6, 1.28, 0.48, 0.68);

  // Captain's Study Desk (Port: sx = -4.6, s = -51.8) with Emerald Banker's Lamp, Ship's Logbook, Spyglass & Sculpted Chair
  addIntMesh(mats.mahoganyWood, -4.6, BOAT_DECK_Y + 0.46, -51.8, 1.75, 0.85, 0.95);
  addBankersLamp(-5.15, BOAT_DECK_Y + 0.885, -52.0, -0.2);
  addDecorBox(0.44, 0.04, 0.32, -4.55, BOAT_DECK_Y + 0.905, -51.76, interiorOakMat, 0.06);
  addDecorBox(0.38, 0.03, 0.27, -4.55, BOAT_DECK_Y + 0.93, -51.76, linenClothMat, 0.06);
  // Brass Captain's spyglass telescope resting on the desk
  addDecorCyl(0.032, 0.044, 0.48, 8, -4.02, BOAT_DECK_Y + 0.925, -51.92, shipGoldMat, 0.42, 0, Math.PI * 0.5);
  addEdwardianChair(-4.6, BOAT_DECK_Y, -50.82, 0);
  addShipCol(-5.55, -3.65, -52.45, -50.45, BOAT_DECK_Y - 0.1, BOAT_DECK_Y + 1.5);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X - 4.6, BOAT_DECK_Y + 0.44, TITANIC_CENTER_Z - 51.8, 0.88, 0.44, 0.48);

  // Marconi Wireless Telegraph Station (Starboard: sx = +4.6, s = -51.8) — Spark-Gap Coils, Morse Key & Glowing Valves!
  addIntMesh(interiorOakMat, 4.6, BOAT_DECK_Y + 0.46, -51.8, 1.85, 0.85, 0.95);
  // Twin copper/brass Marconi induction spark-gap coils
  addDecorBox(0.56, 0.05, 0.36, 4.24, BOAT_DECK_Y + 0.91, -51.94, ebonyLacquerMat);
  addDecorCyl(0.085, 0.085, 0.36, 10, 4.14, BOAT_DECK_Y + 1.08, -51.94, shipGoldMat, 0, 0, Math.PI * 0.5);
  addDecorCyl(0.085, 0.085, 0.36, 10, 4.38, BOAT_DECK_Y + 1.08, -51.94, shipGoldMat, 0, 0, Math.PI * 0.5);
  // Radio valve console with 3 glowing amber vacuum tubes
  addDecorBox(0.46, 0.34, 0.24, 4.96, BOAT_DECK_Y + 1.055, -51.96, pierIronMat);
  for (const vxOff of [-0.12, 0, 0.12]) {
    addDecorCyl(0.028, 0.028, 0.11, 8, 4.96 + vxOff, BOAT_DECK_Y + 1.28, -51.96, shipWarmWindowMat);
  }
  // Brass Morse telegraph sending key on ebony plinth + wireless logbook
  addDecorBox(0.14, 0.03, 0.22, 4.58, BOAT_DECK_Y + 0.9, -51.56, ebonyLacquerMat);
  addDecorBox(0.03, 0.035, 0.18, 4.58, BOAT_DECK_Y + 0.935, -51.56, shipGoldMat);
  addDecorCyl(0.032, 0.032, 0.025, 8, 4.58, BOAT_DECK_Y + 0.96, -51.49, ebonyLacquerMat);
  addDecorBox(0.32, 0.025, 0.26, 4.16, BOAT_DECK_Y + 0.9, -51.55, linenClothMat, -0.14);
  // Operator chair
  addEdwardianChair(4.6, BOAT_DECK_Y, -50.86, 0);
  addShipCol(3.6, 5.6, -52.45, -50.5, BOAT_DECK_Y - 0.1, BOAT_DECK_Y + 1.5);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X + 4.6, BOAT_DECK_Y + 0.44, TITANIC_CENTER_Z - 51.8, 0.92, 0.44, 0.48);

  // Bake all rich Edwardian interior furniture & decor into ultra-lean per-material meshes!
  const bakedInteriorDecor = bakeGroupToParts(interiorDecorGroup, (g) => regGeo(g));
  for (let i = 0; i < interiorDecorTmpGeos.length; i++) interiorDecorTmpGeos[i].dispose();
  for (let i = 0; i < bakedInteriorDecor.length; i++) {
    const m = new THREE.Mesh(bakedInteriorDecor[i].geo, bakedInteriorDecor[i].mat);
    m.receiveShadow = true;
    interiorGroup.add(m);
  }

  // Upper Wheelhouse: Carved Ship's Helm Wheel (sx = 0, s = -53.5) with pedestal, hub, spokes & rim shadow volumes
  const helmGroup = new THREE.Group();
  helmGroup.position.set(0, BRIDGE_Y + 0.048, -53.5);
  const helmStand = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.14, 0.24, 1.08, 12)), shipGoldMat);
  helmStand.position.y = 0.54;
  const wheelRim = new THREE.Mesh(regGeo(new THREE.TorusGeometry(0.56, 0.055, 8, 18)), interiorOakMat);
  wheelRim.position.set(0, 1.08, -0.18);
  const wheelHub = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.12, 0.12, 0.16, 12)), shipGoldMat);
  wheelHub.rotation.x = Math.PI * 0.5;
  wheelHub.position.set(0, 1.08, -0.18);
  helmGroup.add(helmStand, wheelRim, wheelHub);
  const spokeGeo = regGeo(new THREE.CylinderGeometry(0.025, 0.028, 1.32, 6));
  for (let sp = 0; sp < 4; sp++) {
    const ang = (sp / 4) * Math.PI;
    const spoke = new THREE.Mesh(spokeGeo, interiorOakMat);
    spoke.position.set(0, 1.08, -0.18);
    spoke.rotation.z = ang;
    helmGroup.add(spoke);
    pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X, BRIDGE_Y + 1.08, TITANIC_CENTER_Z - 53.68, 0.032, 0.64, 0.032, 0, 0, ang);
  }
  for (let r = 0; r < 8; r++) {
    const ang = (r / 8) * Math.PI * 2;
    pushBoxOccluder(
      interiorOccluders,
      true,
      TITANIC_CENTER_X + Math.cos(ang) * 0.56,
      BRIDGE_Y + 1.08 + Math.sin(ang) * 0.56,
      TITANIC_CENTER_Z - 53.68,
      0.055,
      0.23,
      0.055,
      0,
      0,
      ang
    );
  }
  interiorGroup.add(helmGroup);
  addShipCol(-0.72, 0.72, -53.95, -53.05, BRIDGE_Y - 0.1, BRIDGE_Y + 1.8);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X, BRIDGE_Y + 0.54, TITANIC_CENTER_Z - 53.5, 0.18, 0.54, 0.18);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X, BRIDGE_Y + 1.08, TITANIC_CENTER_Z - 53.68, 0.12, 0.12, 0.08);

  // Brass Magnetic Binnacle Compass Stand (sx = 0, s = -52.1) with subtle dim compass dial light & detailed shadow casters
  const binnacleGroup = new THREE.Group();
  binnacleGroup.position.set(0, BRIDGE_Y + 0.048, -52.1);
  const binCol = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.18, 0.28, 1.15, 12)), mats.mahoganyWood);
  binCol.position.y = 0.58;
  const binHood = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.24, 12, 10)), shipGoldMat);
  binHood.position.y = 1.24;
  const binnacleDialMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9be8c,
      emissive: 0xffb658,
      emissiveIntensity: 0.24,
      roughness: 0.4,
    })
  );
  const binDial = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(0.20, 0.12)), binnacleDialMat);
  binDial.position.set(0, 1.22, 0.225);
  const sphereGeo = regGeo(new THREE.SphereGeometry(0.13, 10, 8));
  const binPortMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x6b1a16, emissive: 0x420b08, emissiveIntensity: 0.12, roughness: 0.42, metalness: 0.3 })
  );
  const binStbdMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x184f34, emissive: 0x0a2e1c, emissiveIntensity: 0.12, roughness: 0.42, metalness: 0.3 })
  );
  const portBall = new THREE.Mesh(sphereGeo, binPortMat);
  portBall.position.set(-0.34, 1.16, 0);
  const stbdBall = new THREE.Mesh(sphereGeo, binStbdMat);
  stbdBall.position.set(0.34, 1.16, 0);
  binnacleGroup.add(binCol, binHood, binDial, portBall, stbdBall);
  interiorGroup.add(binnacleGroup);
  addShipCol(-0.58, 0.58, -52.5, -51.7, BRIDGE_Y - 0.1, BRIDGE_Y + 1.6);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X, BRIDGE_Y + 0.58, TITANIC_CENTER_Z - 52.1, 0.22, 0.58, 0.22);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X, BRIDGE_Y + 1.24, TITANIC_CENTER_Z - 52.1, 0.22, 0.22, 0.22);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X - 0.34, BRIDGE_Y + 1.16, TITANIC_CENTER_Z - 52.1, 0.13, 0.13, 0.13);
  pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X + 0.34, BRIDGE_Y + 1.16, TITANIC_CENTER_Z - 52.1, 0.13, 0.13, 0.13);

  // Twin Brass Chadburn Engine Telegraphs inside Wheelhouse (sx = ±1.75, s = -53.3) & Docking Telegraphs on Wings (sx = ±13.6, s = -52.5)
  const teleTex = regTex(buildTelegraphDialTexture());
  const teleDialMat = regMat(
    new THREE.MeshStandardMaterial({
      map: teleTex,
      emissiveMap: teleTex,
      emissive: 0xffc872,
      emissiveIntensity: 0.22,
      roughness: 0.38,
    })
  );
  const telePedGeo = regGeo(new THREE.CylinderGeometry(0.11, 0.22, 1.02, 10));
  const teleHeadGeo = regGeo(new THREE.CylinderGeometry(0.26, 0.26, 0.18, 14));
  teleHeadGeo.rotateX(Math.PI * 0.5);
  const teleFaceGeo = regGeo(new THREE.CircleGeometry(0.23, 14));
  for (const [tx, ts] of [
    [-1.75, -53.3],
    [1.75, -53.3],
    [-13.6, -52.5],
    [13.6, -52.5],
  ]) {
    const tGrp = new THREE.Group();
    tGrp.position.set(tx, Math.abs(tx) < 5 ? BRIDGE_Y + 0.048 : BRIDGE_Y, ts);
    const ped = new THREE.Mesh(telePedGeo, shipGoldMat);
    ped.position.y = 0.51;
    const head = new THREE.Mesh(teleHeadGeo, shipGoldMat);
    head.position.y = 1.15;
    const faceFore = new THREE.Mesh(teleFaceGeo, teleDialMat);
    faceFore.position.set(0, 1.15, -0.095);
    faceFore.rotation.y = Math.PI;
    const faceAft = new THREE.Mesh(teleFaceGeo, teleDialMat);
    faceAft.position.set(0, 1.15, 0.095);
    const lever = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, 0.32, 0.05)), interiorOakMat);
    lever.position.set(0.22, 1.24, 0);
    lever.rotation.z = -0.35;
    tGrp.add(ped, head, faceFore, faceAft, lever);
    interiorGroup.add(tGrp);
    addShipCol(tx - 0.42, tx + 0.42, ts - 0.42, ts + 0.42, BRIDGE_Y - 0.1, BRIDGE_Y + 1.5);
    pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X + tx, BRIDGE_Y + 0.51, TITANIC_CENTER_Z + ts, 0.16, 0.51, 0.16);
    pushBoxOccluder(interiorOccluders, true, TITANIC_CENTER_X + tx, BRIDGE_Y + 1.15, TITANIC_CENTER_Z + ts, 0.26, 0.26, 0.10);
    if (Math.abs(tx) > 5.0) {
      surfaceOccluders.push(interiorOccluders[interiorOccluders.length - 2]);
      surfaceOccluders.push(interiorOccluders[interiorOccluders.length - 1]);
    }
  }

  // Very dim warm amber instrument cluster light over the Wheelhouse Helm, Binnacle & Telegraphs
  // Uses shadowed ConeLightData so bridge instruments, walls, mullions & player all cast perspective shadow volumes!
  addInteriorConeLight(
    'titanic_wheelhouse_cluster',
    TITANIC_CENTER_X,
    BRIDGE_Y + 1.46,
    TITANIC_CENTER_Z - 52.75,
    0,
    -1,
    0,
    62,
    155,
    5.4,
    0.28,
    0.36,
    0xffb65c,
    7.8
  );

  // 6) Interior Chandeliers, Cone Lights & PointLight Anchors (Dimmed 50% for atmospheric ocean-liner warmth!)
  const addChandelier = (
    id: string,
    sx: number,
    y: number,
    s: number,
    coneRange: number,
    coneIntensity: number,
    pointIntensity: number,
    phase: number,
    outerDeg = 80
  ) => {
    addIntMesh(shipGoldMat, sx, y + 0.35, s, 0.12, 0.7, 0.12);
    const ring = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.85, 0.65, 0.28, 12)), shipWarmWindowMat);
    ring.position.set(sx, y, s);
    interiorGroup.add(ring);

    addInteriorConeLight(
      id,
      TITANIC_CENTER_X + sx,
      y - 0.12,
      TITANIC_CENTER_Z + s,
      0,
      -1,
      0,
      38,
      outerDeg,
      coneRange,
      coneIntensity,
      pointIntensity,
      0xffce7d,
      phase
    );
  };

  addInteriorConeLight(
    'titanic_dome_sky',
    TITANIC_CENTER_X,
    22.8,
    TITANIC_CENTER_Z - 21.0,
    0,
    -1,
    0,
    30,
    66,
    24.0,
    1.38,
    17,
    0xffd992,
    0.2
  );
  // Bow Cabin Passage ("Scotland Road" & Double-Bunk Berths, D-Deck s = -86..-62)
  addChandelier('titanic_bow_fwd', 0, D_DECK_Y + 3.25, -79.5, 13.5, 0.98, 11, 0.25, 82);
  addChandelier('titanic_bow_mid', 0, D_DECK_Y + 3.25, -69.0, 13.5, 0.98, 11, 0.45, 82);
  addChandelier('titanic_bow_berth_p', -5.3, D_DECK_Y + 3.25, -78.0, 12.0, 0.88, 9, 0.52, 82);
  addChandelier('titanic_bow_berth_s', 5.3, D_DECK_Y + 3.25, -68.0, 12.0, 0.88, 9, 0.61, 82);
  // D-Deck Main Reception, Grand Staircase & Dining Saloon
  addChandelier('titanic_foyer_ch', 0, D_DECK_Y + 3.35, -54.0, 15.0, 1.08, 15, 0.7);
  addChandelier('titanic_stair_ch', 0, D_DECK_Y + 3.35, -39.0, 15.0, 1.02, 14, 1.4);
  addInteriorConeLight(
    'titanic_piano_spot',
    TITANIC_CENTER_X - 0.70,
    MID_LANDING_Y + 1.38,
    TITANIC_CENTER_Z - 22.80,
    0.16,
    -0.75,
    0.64,
    24,
    56,
    14.5,
    0.58,
    4.2,
    0xffd28a,
    1.85
  );
  addChandelier('titanic_dining_ch1', -5.5, D_DECK_Y + 3.35, -4.5, 14.5, 1.02, 14, 2.1);
  addChandelier('titanic_dining_ch2', 5.5, D_DECK_Y + 3.35, -4.5, 14.5, 1.02, 14, 2.8);
  // C-Deck Forward First-Class Cabin Wing (Corridor & Suites, s = -62..-44)
  addChandelier('titanic_c_fwd_ch1', 0, C_DECK_Y + 3.45, -48.5, 13.5, 0.98, 11, 3.0, 82);
  addChandelier('titanic_c_fwd_ch2', 0, C_DECK_Y + 3.45, -57.5, 13.5, 0.98, 11, 3.2, 82);
  addChandelier('titanic_c_cab_p', -7.0, C_DECK_Y + 3.45, -56.5, 12.5, 0.92, 10, 3.3, 82);
  addChandelier('titanic_c_cab_s', 7.6, C_DECK_Y + 3.45, -48.5, 12.5, 0.92, 10, 3.4, 82);
  // C-Deck Mezzanine Gallery
  addChandelier('titanic_c_ch1', 0, C_DECK_Y + 3.45, -39.5, 13.5, 0.98, 12, 3.5);
  addChandelier('titanic_c_ch2', 0, C_DECK_Y + 3.45, -5.0, 13.5, 0.98, 12, 4.1);
  // B-Deck (Fore placed cleanly under A-Deck Fore soffit ceiling at -41.5, plus Café Parisien)
  addChandelier('titanic_b_fore', 0, B_DECK_Y + 3.25, -41.5, 13.5, 0.98, 11, 4.5, 82);
  addChandelier('titanic_b_cafe', 0, B_DECK_Y + 3.30, -5.5, 13.5, 1.02, 12, 4.9);
  // A-Deck Dome Gallery (placed under solid Boat Deck ceiling at -28.2 & Aft Reading/Music Lounge at -10.0)
  addChandelier('titanic_a_dome', 0, A_DECK_Y + 3.25, -28.2, 13.0, 0.98, 11, 5.6);
  addChandelier('titanic_a_aft', 0, A_DECK_Y + 3.25, -10.0, 13.0, 0.98, 11, 6.1);
  // Boat Deck Dome Vestibule (clear of skylight curb at -15.5, hanging from vestibule ceiling)
  addChandelier('titanic_boat_vest', 0, BOAT_DECK_Y + 2.55, -14.3, 10.5, 0.92, 9, 6.7);
  // Note: Upper Wheelhouse & Lower Chart/Marconi Room remain dark except for the Wheelhouse instrument cluster & moonlight!

  // Build Vast Ribbed-Metal Aft Engine & Boiler Room (s = 4.1 .. 82.0, y = -1.40 .. 10.60)
  const engineRoom = buildTitanicEngineRoom({
    hullHalfBeamAt,
    applyBoxWorldUVs,
    regGeo,
    regMat,
    regTex,
    maxAniso: texAniso,
    titanicCenterX: TITANIC_CENTER_X,
    titanicCenterZ: TITANIC_CENTER_Z,
    interiorGroup,
    shipFloors,
    shipStairs,
    brassMat: shipGoldMat,
    ironMat: pierIronMat,
    addShipCol,
    pushInteriorOccluder: (cx, cy, cz, hw, hh, hd, rx, ry, rz, addInteriorMoonlight) =>
      pushBoxOccluder(
        interiorOccluders,
        false,
        cx,
        cy,
        cz,
        hw,
        hh,
        hd,
        rx,
        ry,
        rz,
        addInteriorMoonlight
      ),
    addInteriorConeLight,
  });

  // Bake perspective shadow-volume geometry for every Titanic interior light against interiorOccluders!
  for (let i = 0; i < interiorLights.length; i++) {
    const cone = interiorLights[i];
    cone.staticShadowGeometry = regGeo(
      buildStaticPerspectiveShadowVolumeGeometry(
        interiorOccluders,
        cone,
        cone.range + 8,
        -1,
        -1,
        0.025
      )
    );
  }

  // =========================================================================
  // 9. WATERTIGHT CONVEX HULL SHADOW CASTERS (Curved Bow, Midship, Stern)
  // =========================================================================
  const bowSlice1 = createHullSliceOccluder(-134, -102, 4);
  pushTemplateOccluder(bowSlice1, surfaceOccluders, true, TITANIC_CENTER_X, 0, TITANIC_CENTER_Z);
  const bowSlice2 = createHullSliceOccluder(-102, -62.5, 4);
  pushTemplateOccluder(bowSlice2, surfaceOccluders, true, TITANIC_CENTER_X, 0, TITANIC_CENTER_Z);

  // Lower midbody hull box (y = -5.6 .. -1.1) sealing waterline shadows along midship keel
  pushBoxOccluder(surfaceOccluders, true, TITANIC_CENTER_X, -3.35, TITANIC_CENTER_Z - 29.15, 13.7, 2.25, 33.35);

  for (const [sA, sB] of stbdWallSegs) {
    const midS = (sA + sB) * 0.5;
    const halfD = (sB - sA) * 0.5;
    pushBoxOccluder(surfaceOccluders, true, TITANIC_CENTER_X + 13.7, 5.1, TITANIC_CENTER_Z + midS, 0.35, 6.2, halfD);
  }
  for (const sPort of [-58, -18]) {
    // Sub-portal lower black hull (-1.1 .. 3.25) & C-Deck upper portal lintel wall (6.75 .. 11.30)
    pushBoxOccluder(surfaceOccluders, true, TITANIC_CENTER_X + 13.7, 1.075, TITANIC_CENTER_Z + sPort, 0.35, 2.175, 1.50);
    pushSharedBoxOccluder(true, TITANIC_CENTER_X + 13.7, 9.025, TITANIC_CENTER_Z + sPort, 0.35, 2.275, 1.50);
  }
  pushBoxOccluder(surfaceOccluders, true, TITANIC_CENTER_X - 13.7, 5.1, TITANIC_CENTER_Z - 29.15, 0.35, 6.2, 33.35);
  const aftMidSlice = createHullSliceOccluder(4.2, 60.0, 2);
  pushTemplateOccluder(aftMidSlice, surfaceOccluders, true, TITANIC_CENTER_X, 0, TITANIC_CENTER_Z);
  const sternSlice1 = createHullSliceOccluder(60.0, 98.0, 4);
  pushTemplateOccluder(sternSlice1, surfaceOccluders, true, TITANIC_CENTER_X, 0, TITANIC_CENTER_Z);
  const sternSlice2 = createHullSliceOccluder(98.0, 134.0, 4);
  pushTemplateOccluder(sternSlice2, surfaceOccluders, true, TITANIC_CENTER_X, 0, TITANIC_CENTER_Z);

  // Narrowed Aft Superstructure (exact B-Deck & A-Deck outside walls) + Boat Deck Slabs + Funnel Houses
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 13.30, TITANIC_CENTER_Z + 30.25, 8.8, 1.85, 22.25);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 17.20, TITANIC_CENTER_Z + 30.0, 9.2, 1.85, 22.0);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X - 9.65, BOAT_DECK_Y - 0.17, TITANIC_CENTER_Z + 1.0, 2.25, 0.2, 57.0);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X + 9.65, BOAT_DECK_Y - 0.17, TITANIC_CENTER_Z + 1.0, 2.25, 0.2, 57.0);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 20.65, TITANIC_CENTER_Z - 35.6, 6.9, 1.22, 8.4);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 20.65, TITANIC_CENTER_Z - 2.2375, 6.9, 1.22, 10.7375);
  pushSharedBoxOccluder(true, TITANIC_CENTER_X, 20.6, TITANIC_CENTER_Z + 33.45, 6.9, 1.18, 20.05);

  skyObstacles.push({
    minX: TITANIC_CENTER_X - TITANIC_HALF_BEAM - 8,
    maxX: TITANIC_CENTER_X + TITANIC_HALF_BEAM + 8,
    minZ: TITANIC_CENTER_Z - TITANIC_HALF_LEN - 8,
    maxZ: TITANIC_CENTER_Z + TITANIC_HALF_LEN + 8,
    minY: 0,
    maxY: 63.0,
  });

  // Deduplicated union of all ship hull, exterior superstructure, interior floors/bulkheads, and Pier 54 occluders
  // so shore lights cannot shine through any ship hull plate, bulkhead, cabin partition, or deck slab!
  const shoreOccluderPool = Array.from(new Set([...surfaceOccluders, ...interiorOccluders]));
  for (let i = 0; i < shoreLightSpecs.length; i++) {
    const sp = shoreLightSpecs[i];
    const dir = new THREE.Vector3(sp.dx, sp.dy, sp.dz).normalize();
    const outerRad = THREE.MathUtils.degToRad(sp.outerDeg);
    const cone: ConeLightData = {
      id: sp.id,
      origin: new THREE.Vector3(sp.x, sp.y, sp.z),
      direction: dir,
      cosInner: Math.cos(THREE.MathUtils.degToRad(sp.innerDeg)),
      cosOuter: Math.cos(outerRad),
      sinOuter: Math.sin(outerRad),
      range: sp.range,
      color: sp.color,
      intensity: sp.intensity,
      isUnderground: false,
      isOutdoorSpotlight: true,
    };
    let bakePool = shoreOccluderPool;
    if (sp.skipSamePole) {
      bakePool = shoreOccluderPool.filter((occ) => {
        if (occ.sphereRadius >= 3.0) return true;
        const dx = occ.sphereCenter.x - sp.x;
        const dz = occ.sphereCenter.z - sp.z;
        return dx * dx + dz * dz > 0.36;
      });
    }
    cone.staticShadowGeometry = regGeo(
      buildStaticPerspectiveShadowVolumeGeometry(
        bakePool,
        cone,
        sp.range + 6,
        -1,
        -1,
        0.035
      )
    );
    shoreLights.push(cone);
  }

  const shadowVolumeGeo = regGeo(buildStaticShadowVolumeGeometry(shadowCasters, undefined, 260));
  // OLD: const shadowPlaceholderMat = regMat(new THREE.MeshBasicMaterial({ visible: false }));
  const shadowPlaceholderMat = new THREE.MeshBasicMaterial({ // from cityGenerator
    colorWrite: false,
    depthWrite: false,
  });
  const shadowVolumeMesh = new THREE.Mesh(shadowVolumeGeo, shadowPlaceholderMat);
  shadowVolumeMesh.frustumCulled = false;

  const interiorShadowVolumeGeo = regGeo(
    buildStaticShadowVolumeGeometry(interiorShadowCasters, undefined, 76)
  );
  const interiorShadowVolumeMesh = new THREE.Mesh(interiorShadowVolumeGeo, shadowPlaceholderMat);
  interiorShadowVolumeMesh.frustumCulled = false;
  interiorShadowVolumeMesh.visible = false;

  // =========================================================================
  // 10. CONTINUOUS WALKABLE GROUND HEIGHT SOLVER (Pier, Ramps, Bridges, Multi-Deck Ship!)
  // =========================================================================
  const evalShipInteriorGround = (sx: number, s: number, footY: number): number | null => {
    // 1. Always prefer any stair ramp whose slope matches player's current foot height
    let stairY: number | null = null;
    let stairDiff = Infinity;
    for (let i = 0; i < shipStairs.length; i++) {
      const st = shipStairs[i];
      if (sx >= st.minX - 0.14 && sx <= st.maxX + 0.14 && s >= st.minZ - 0.14 && s <= st.maxZ + 0.14) {
        const span = st.axis === 'z' ? st.maxZ - st.minZ : st.maxX - st.minX;
        const rawT = st.axis === 'z' ? (s - st.minZ) / span : (sx - st.minX) / span;
        const u = THREE.MathUtils.clamp(st.dir === 1 ? rawT : 1 - rawT, 0, 1);
        const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, u);
        const deltaY = sy - footY;
        if (deltaY >= -1.15 && deltaY <= 1.15 && Math.abs(deltaY) < stairDiff) {
          stairDiff = Math.abs(deltaY);
          stairY = sy;
        }
      }
    }
    if (stairY !== null) {
      return stairY;
    }

    // 2. Fore & Aft Weather Deck Companionway Ramps & Sheer-Matched Teak Bow/Stern Decks
    if (footY >= 9.5 && footY <= 15.6) {
      if (s < -62.0 && s >= -67.5 && Math.abs(sx) <= 11.4) {
        const t = THREE.MathUtils.clamp((-62.0 - s) / 5.5, 0, 1);
        return THREE.MathUtils.lerp(B_DECK_Y, hullDeckTopY(-67.5) + 0.12, t);
      }
      if (s < -67.5 && s >= -130.5) {
        const wy = hullDeckTopY(s) + 0.12;
        if (Math.abs(sx) <= Math.max(0.8, hullHalfBeamAt(s, wy) - 0.35)) {
          return wy;
        }
      }
      if (s > 59.5 && s <= 64.0 && Math.abs(sx) <= 11.4) {
        const t = THREE.MathUtils.clamp((s - 59.5) / 4.5, 0, 1);
        return THREE.MathUtils.lerp(B_DECK_Y, hullDeckTopY(64.0) + 0.12, t);
      }
      if (s > 64.0 && s <= 130.5) {
        const wy = hullDeckTopY(s) + 0.12;
        if (Math.abs(sx) <= Math.max(0.8, hullHalfBeamAt(s, wy) - 0.35)) {
          return wy;
        }
      }
    }

    // 3. Otherwise resolve onto closest matching walkable interior or exterior slab
    let floorY: number | null = null;
    let floorDiff = Infinity;
    for (const list of [shipFloors, shipExteriorFloors]) {
      for (let i = 0; i < list.length; i++) {
        const fl = list[i];
        if (sx >= fl.minX - 0.15 && sx <= fl.maxX + 0.15 && s >= fl.minZ - 0.15 && s <= fl.maxZ + 0.15) {
          const deltaY = fl.y - footY;
          if (deltaY <= 1.35 && Math.abs(deltaY) < floorDiff) {
            floorDiff = Math.abs(deltaY);
            floorY = fl.y;
          }
        }
      }
    }

    return floorY;
  };

  const getGroundHeightAt = (x: number, z: number, currentFootY = 0): number | null => {
    // 1. Enclosed White Star Gangway Bridges (x = 1.0 .. 4.3, z = gz ± 1.8)
    for (const gz of GANGWAY_ZS) {
      if (x >= 0.9 && x <= 4.35 && z >= gz - 1.85 && z <= gz + 1.85 && currentFootY >= 1.5) {
        const t = THREE.MathUtils.clamp((4.2 - x) / 2.8, 0, 1);
        return THREE.MathUtils.lerp(3.05, D_DECK_Y, t);
      }
    }

    // 2. Pier-side Boarding Approach Ramps & Upper Landings (x = 4.2 .. 7.05)
    if (x >= 4.15 && x <= 7.05) {
      for (const gz of GANGWAY_ZS) {
        const rampStartZ = gz - 15.5;
        const rampEndZ = gz - 2.0;
        const landEndZ = gz + 2.0;
        if (z >= rampStartZ - 0.2 && z <= rampEndZ) {
          const t = THREE.MathUtils.clamp((z - rampStartZ) / (rampEndZ - rampStartZ), 0, 1);
          const rampY = THREE.MathUtils.lerp(PIER_DECK_Y, 3.05, t);
          if (currentFootY >= -0.4 && Math.abs(rampY - currentFootY) < 1.5) {
            return rampY;
          }
        }
        if (z > rampEndZ && z <= landEndZ + 0.15 && currentFootY >= 1.6) {
          return 3.05;
        }
      }
    }

    // 3. Aboard RMS Titanic Interior Decks, Grand Staircase, Aft Engine Room, Promenades, Boat Deck, Command Bridge Wings, Forecastle & Poop Deck!
    const sx = x - TITANIC_CENTER_X;
    const s = z - TITANIC_CENTER_Z;
    const minShipFootY =
      s >= 3.5 && s <= 83.0 && Math.abs(sx) <= 13.6 ? -2.0 : 1.6;
    if (sx >= -16.2 && sx <= 16.2 && s >= -131.5 && s <= 131.5 && currentFootY >= minShipFootY) {
      const shipY = evalShipInteriorGround(sx, s, currentFootY);
      if (shipY !== null) {
        return shipY;
      }
    }

    // 4. Pier 54 Promenade & Quay Ramp
    if (x >= PIER_MIN_X && x <= PIER_MAX_X && z >= PIER_MIN_Z && z <= PIER_MAX_Z) {
      if (z < 108.5) {
        const t = THREE.MathUtils.clamp((z - PIER_MIN_Z) / 3.5, 0, 1);
        return THREE.MathUtils.lerp(0.14, PIER_DECK_Y, t);
      }
      return PIER_DECK_Y;
    }

    // 5. Open Atlantic Water beyond Seawall
    if (z > SEAWALL_Z + 0.05) {
      return WATER_LEVEL_Y;
    }
    return null;
  };

  let interiorVisible = false;

  const WIN_DARK_COLOR = new THREE.Color(0x16222e);
  const WIN_LIT_COLOR = new THREE.Color(0xffdfa8);
  const WIN_EMISSIVE_COOL = new THREE.Color(0xff7224);
  const WIN_EMISSIVE_WARM = new THREE.Color(0xffb85c);
  const DOME_DARK_COLOR = new THREE.Color(0x18222c);
  const DOME_LIT_COLOR = new THREE.Color(0xffebb8);
  const DOME_EMISSIVE_COOL = new THREE.Color(0xff7626);
  const DOME_EMISSIVE_WARM = new THREE.Color(0xffc668);
  const CLOCK_DARK_COLOR = new THREE.Color(0x7c7466);
  const CLOCK_LIT_COLOR = new THREE.Color(0xffffff);
  const BIN_DARK_COLOR = new THREE.Color(0x645742);
  const BIN_LIT_COLOR = new THREE.Color(0xd9be8c);
  const MAST_DARK_COLOR = new THREE.Color(0x1c2026);
  const MAST_LIT_COLOR = new THREE.Color(0xfff0cc);
  const NAV_G_DARK_COLOR = new THREE.Color(0x0c2216);
  const NAV_G_LIT_COLOR = new THREE.Color(0x45f29a);
  const NAV_R_DARK_COLOR = new THREE.Color(0x260e0d);
  const NAV_R_LIT_COLOR = new THREE.Color(0xf44f42);

  // 60s repeating ship power cycle: 30s powered -> ~2s brownout flicker & death -> 30s dark -> ~1.4s generator surge back on
  const evalTitanicPowerLevel = (t: number, offset = 0): number => {
    const shifted = t - offset;
    if (shifted < 0) return 1;
    const cycleT = shifted % 60;
    const cycleIdx = Math.floor(shifted / 60);

    // Restoring power at 60s, 120s, ... (first cycle starts cleanly illuminated)
    if (cycleIdx >= 1 && cycleT < 1.45) {
      const u = cycleT / 1.45;
      let level: number;
      if (u < 0.14) {
        level = 0.35 * (u / 0.14);
      } else if (u < 0.28) {
        level = 0.08;
      } else if (u < 0.48) {
        level = 0.12 + 0.72 * ((u - 0.28) / 0.2);
      } else if (u < 0.64) {
        level = 0.42;
      } else if (u < 0.82) {
        level = 0.55 + 0.4 * ((u - 0.64) / 0.18);
      } else {
        level = 0.82 + 0.18 * ((u - 0.82) / 0.18);
      }
      const jitter = Math.sin(t * 43 + offset * 29) * 0.08;
      return THREE.MathUtils.clamp(level + jitter, 0, 1);
    }

    if (cycleT < 30.0) {
      return 1;
    }

    // Power failure & dying filament flicker (30.0s .. 32.0s)
    if (cycleT < 32.0) {
      const u = (cycleT - 30.0) / 2.0;
      let env: number;
      if (u < 0.16) {
        env = 1.0 - 0.78 * (u / 0.16);
      } else if (u < 0.32) {
        const s = (u - 0.16) / 0.16;
        env = 0.22 + Math.sin(s * Math.PI) * 0.64;
      } else if (u < 0.52) {
        const s = (u - 0.32) / 0.2;
        env = 0.1 + Math.sin(s * Math.PI) * 0.48;
      } else if (u < 0.74) {
        const s = (u - 0.52) / 0.22;
        env = 0.04 + Math.sin(s * Math.PI) * 0.3;
      } else {
        const s = (u - 0.74) / 0.26;
        env = 0.14 * Math.pow(1 - s, 1.8);
      }
      const jitter = Math.sin(t * 53 + offset * 37) * 0.11 * (1 - u * 0.5);
      return THREE.MathUtils.clamp(env + jitter, 0, 1);
    }

    return 0;
  };

  let lastPowerSignature = -1;

  let currentWaterMode: WaterShaderMode = 'waves';
  let specularLightingEnabled = true;

  const applyOceanMaterial = (): void => {
    if (currentWaterMode === 'flat') {
      oceanMesh.visible = false;
      flatOceanMesh.visible = true;
    } else {
      oceanMesh.material =
        currentWaterMode === 'specular' && specularLightingEnabled
          ? mats.oceanWaterSpecular
          : mats.oceanWater;
      oceanMesh.visible = true;
      flatOceanMesh.visible = false;
    }
  };

  const setWaterShaderMode = (mode: WaterShaderMode): void => {
    currentWaterMode = mode;
    applyOceanMaterial();
  };

  interface LocalHighlightBaseline {
    roughness: number;
    metalness: number;
    envMapIntensity: number;
    clearcoat?: number;
    specularIntensity?: number;
  }
  const localHighlightBaselines = new Map<THREE.Material, LocalHighlightBaseline>();

  const setSpecularEnabled = (enabled: boolean): void => {
    specularLightingEnabled = enabled;
    applyOceanMaterial();
    for (let i = 0; i < localMats.length; i++) {
      const m = localMats[i];
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      let base = localHighlightBaselines.get(m);
      if (!base) {
        base = {
          roughness: m.roughness,
          metalness: m.metalness,
          envMapIntensity: m.envMapIntensity,
          clearcoat: m instanceof THREE.MeshPhysicalMaterial ? m.clearcoat : undefined,
          specularIntensity: m instanceof THREE.MeshPhysicalMaterial ? m.specularIntensity : undefined,
        };
        localHighlightBaselines.set(m, base);
      }
      const prevCoat = m instanceof THREE.MeshPhysicalMaterial ? m.clearcoat : 0;
      if (enabled) {
        m.roughness = base.roughness;
        m.metalness = base.metalness;
        m.envMapIntensity = base.envMapIntensity;
        if (m instanceof THREE.MeshPhysicalMaterial) {
          m.clearcoat = base.clearcoat ?? 0;
          m.specularIntensity = base.specularIntensity ?? 1;
        }
      } else {
        m.roughness = 1.0;
        m.metalness = 0.0;
        m.envMapIntensity = 0.0;
        if (m instanceof THREE.MeshPhysicalMaterial) {
          m.clearcoat = 0;
          m.specularIntensity = 0;
        }
      }
      const nextCoat = m instanceof THREE.MeshPhysicalMaterial ? m.clearcoat : 0;
      if ((prevCoat > 0) !== (nextCoat > 0)) {
        m.needsUpdate = true;
      }
    }
  };

  const update = (
    playerPos: THREE.Vector3,
    shadowVolumesEnabled: boolean,
    elapsed = 0,
    flightMode = false
  ): void => {
    const snappedX = Math.round(playerPos.x / 50) * 50;
    const snappedZ = Math.max(SEAWALL_Z + 478, Math.round(playerPos.z / 50) * 50);
    oceanMesh.position.x = snappedX;
    oceanMesh.position.z = snappedZ;
    flatOceanMesh.position.x = snappedX;
    flatOceanMesh.position.z = snappedZ;

    const nearHarbor =
      playerPos.y > -2.5 &&
      (playerPos.z > -165 ||
        (playerPos.y > 40 && playerPos.z > -320) ||
        (flightMode && playerPos.z > -2250));
    rootGroup.visible = nearHarbor;
    shadowVolumeMesh.visible = !flightMode && shadowVolumesEnabled && nearHarbor && playerPos.z > -95;

    const sx = playerPos.x - TITANIC_CENTER_X;
    const s = playerPos.z - TITANIC_CENTER_Z;
    interiorVisible =
      nearHarbor && sx >= -34 && sx <= 38 && s >= -140 && s <= 140 && playerPos.y >= -1.8;
    interiorGroup.visible = interiorVisible;
    interiorShadowVolumeMesh.visible = shadowVolumesEnabled && interiorVisible;

    const shipPower = evalTitanicPowerLevel(elapsed, 0);
    const domePower = evalTitanicPowerLevel(elapsed, 0.16);
    const navPower = evalTitanicPowerLevel(elapsed, 0.24);
    const signature =
      shipPower === 1 && domePower === 1 && navPower === 1
        ? 1
        : shipPower === 0 && domePower === 0 && navPower === 0
          ? 0
          : elapsed;

    if (signature !== lastPowerSignature) {
      lastPowerSignature = signature;

      // Windows, portholes, cabin/saloon lamps, and chandeliers
      shipWarmWindowMat.color.copy(WIN_DARK_COLOR).lerp(WIN_LIT_COLOR, shipPower);
      shipWarmWindowMat.emissive.copy(WIN_EMISSIVE_COOL).lerp(WIN_EMISSIVE_WARM, shipPower);
      shipWarmWindowMat.emissiveIntensity = 2.15 * shipPower;

      engineRoom.utilityBulbMat.color.setHex(0x2b2016).lerp(WIN_LIT_COLOR, shipPower);
      engineRoom.utilityBulbMat.emissiveIntensity = 0.92 * shipPower;

      shipDarkPaneMat.emissiveIntensity = 0.35 * shipPower;
      shipWindowGlassMat.emissiveIntensity = 0.28 * shipPower;
      interiorWallCreamMat.emissiveIntensity = 0.25 * shipPower;
      interiorWallpaperMat.emissiveIntensity = 0.22 * shipPower;
      linenClothMat.emissiveIntensity = 0.18 * shipPower;
      shipGoldMat.emissiveIntensity = 0.24 * shipPower;
      bowPlateMat.emissiveIntensity = 0.42 * shipPower;
      sternPlateMat.emissiveIntensity = 0.42 * shipPower;

      // Grand Staircase glass skylight dome & carved oak clock
      domeGlassMat.color.copy(DOME_DARK_COLOR).lerp(DOME_LIT_COLOR, domePower);
      domeGlassMat.emissive.copy(DOME_EMISSIVE_COOL).lerp(DOME_EMISSIVE_WARM, domePower);
      domeGlassMat.emissiveIntensity = 1.9 * domePower;
      clockMat.color.copy(CLOCK_DARK_COLOR).lerp(CLOCK_LIT_COLOR, domePower);
      clockMat.emissiveIntensity = 0.72 * domePower;

      // Mast beacons, bridge navigation lights & illuminated instruments
      mastBeaconMat.color.copy(MAST_DARK_COLOR).lerp(MAST_LIT_COLOR, navPower);
      navGreenMat.color.copy(NAV_G_DARK_COLOR).lerp(NAV_G_LIT_COLOR, navPower);
      navRedMat.color.copy(NAV_R_DARK_COLOR).lerp(NAV_R_LIT_COLOR, navPower);
      binnacleDialMat.color.copy(BIN_DARK_COLOR).lerp(BIN_LIT_COLOR, navPower);
      binnacleDialMat.emissiveIntensity = 0.24 * navPower;
      binPortMat.emissiveIntensity = 0.12 * navPower;
      binStbdMat.emissiveIntensity = 0.12 * navPower;
      teleDialMat.color.copy(CLOCK_DARK_COLOR).lerp(CLOCK_LIT_COLOR, navPower);
      teleDialMat.emissiveIntensity = 0.22 * navPower;

      // Shipboard interior cone & point lights
      for (let i = 0; i < titanicConeLights.length; i++) {
        const rec = titanicConeLights[i];
        rec.data.intensity = rec.baseIntensity * evalTitanicPowerLevel(elapsed, rec.offset);
      }
      for (let i = 0; i < titanicLightAnchors.length; i++) {
        const rec = titanicLightAnchors[i];
        rec.anchor.baseIntensity =
          rec.baseIntensity * evalTitanicPowerLevel(elapsed, rec.offset);
      }
    }
  };

  return {
    group: rootGroup,
    shadowVolumeMesh,
    interiorShadowVolumeMesh,
    colliders,
    skyObstacles,
    lightAnchors,
    surfaceOccluders,
    interiorOccluders,
    interiorLights,
    shoreLights,
    isNearHarbor: () => rootGroup.visible,
    isInteriorVisible: () => interiorVisible,
    getGroundHeightAt,
    setWaterShaderMode,
    setSpecularEnabled,
    update,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      localMats.forEach((m) => m.dispose());
      localTexs.forEach((t) => t.dispose());
    },
  };
}
