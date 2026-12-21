import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  LightAnchor,
  MonorailStationZone,
  RotatedFloorSlab,
  RotatedStairFlight,
} from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import {
  BLOCK_SIZE,
  CityBlockKind,
  CityBuilderContext,
  GRID_STEP,
  MONO_FLOOR_Y,
  MONO_HALF_SPAN_U,
  MONO_LOOP_ARC2_LEN,
  MONO_LOOP_JOIN_U,
  MONO_LOOP_LEN,
  MONO_PLAT_HALF_U,
  MONO_PLAT_INNER_V,
  MONO_PLAT_OUTER_V,
  MONO_RAIL_Y,
  MONO_ROT_Y,
  MONO_TRACK_V,
  MONO_TRUSS_TOP_Y,
  MONO_TUNNEL_HALF_V,
  MONO_TUNNEL_MAX_Y,
  MONO_TUNNEL_MIN_Y,
  MONO_WEST_TERMINUS_BX,
  RIVER_WEST_BX,
  applyBoxWorldUVs,
  bakeGroupToParts,
  isInsideOppositeUnionPlatform,
  isRiverBlock,
  isYellowMonorailNorthLoop,
  isYellowMonorailStation,
  isYellowMonorailTurnCorner,
  isYellowMonorailWestLeg,
  isYellowMonorailWestStation,
  localRotatedBoxToWorldOBB,
  localRotatedToWorldXZ,
} from './shared';
import {
  DetourLocalPoint,
  MONO_DETOUR_CORNER_PIER_COORD,
  MONO_DETOUR_PORTAL_FOOT_LAT,
  MONO_DETOUR_R2,
  MONO_DETOUR_STREET_BENT_OFFSETS,
  MONO_DETOUR_T1,
  MONO_WEST_TURN_CX,
  MONO_WEST_TURN_CZ,
  MONO_WEST_TURN_D,
  MONO_WEST_TURN_R,
  evalHotelDetourAtSegParam,
  evalMonoTrackPoint,
  getHotelDetourSide,
  getStraightMonorailBentUs,
  isYellowMonorailHotel,
} from './monorailPath';
import { isPointOnOpenRoad } from './streetcarNetwork';

export type Pt2 = [number, number];

/**
 * Inverse transform from block-local (lx, lz) into the 45° SW-NE monorail frame (u, v)
 * corresponding to group rotation.y = MONO_ROT_Y (+Math.PI / 4).
 */
export function localXZToMonoUV(lx: number, lz: number): [number, number] {
  return [(lx - lz) * Math.SQRT1_2, (lx + lz) * Math.SQRT1_2];
}

export function monoUVToLocalXZ(u: number, v: number): [number, number] {
  return [(u + v) * Math.SQRT1_2, (-u + v) * Math.SQRT1_2];
}

export function isPointInMonorailTunnel(
  lx: number,
  ly: number,
  lz: number,
  padV = 0.65,
  padY = 0.45
): boolean {
  if (ly < MONO_TUNNEL_MIN_Y - padY || ly > MONO_TUNNEL_MAX_Y + padY) return false;
  const v = (lx + lz) * Math.SQRT1_2;
  return Math.abs(v) <= MONO_TUNNEL_HALF_V + padV;
}

export function doesBoxIntersectMonorailTunnel(
  x: number,
  z: number,
  w: number,
  d: number,
  yBase: number,
  h: number
): boolean {
  const yTop = yBase + h;
  if (yTop <= MONO_TUNNEL_MIN_Y + 0.05 || yBase >= MONO_TUNNEL_MAX_Y - 0.05) return false;
  const vCenter = (x + z) * Math.SQRT1_2;
  const vHalfSpan = (w + d) * 0.5 * Math.SQRT1_2;
  return vCenter - vHalfSpan < MONO_TUNNEL_HALF_V - 0.05 && vCenter + vHalfSpan > -MONO_TUNNEL_HALF_V + 0.05;
}

/**
 * Sutherland-Hodgman 2D polygon half-plane clip keeping points where x * nx + z * nz <= maxDot.
 */
export function clipPolygonHalfPlane(
  pts: Pt2[],
  nx: number,
  nz: number,
  maxDot: number
): Pt2[] {
  if (pts.length === 0) return [];
  const out: Pt2[] = [];
  const eps = 1e-6;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const da = a[0] * nx + a[1] * nz - maxDot;
    const db = b[0] * nx + b[1] * nz - maxDot;
    const inA = da <= eps;
    const inB = db <= eps;
    if (inA && inB) {
      out.push(b);
    } else if (inA && !inB) {
      const denom = da - db;
      const t = Math.abs(denom) > 1e-9 ? da / denom : 0;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    } else if (!inA && inB) {
      const denom = da - db;
      const t = Math.abs(denom) > 1e-9 ? da / denom : 0;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      out.push(b);
    }
  }
  // Remove near-duplicate vertices
  const cleaned: Pt2[] = [];
  for (let i = 0; i < out.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(out[i][0] - prev[0], out[i][1] - prev[1]) > 1e-4) {
      cleaned.push(out[i]);
    }
  }
  if (
    cleaned.length > 1 &&
    Math.hypot(cleaned[0][0] - cleaned[cleaned.length - 1][0], cleaned[0][1] - cleaned[cleaned.length - 1][1]) < 1e-4
  ) {
    cleaned.pop();
  }
  return cleaned;
}

function polygonSignedArea2(pts: Pt2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum;
}

/**
 * Builds a clean non-indexed extruded prism from a convex XZ polygon with outward normals
 * and world-scaled UVs matching applyBoxWorldUVs.
 */
export function buildVerticalPrismGeometry(
  rawPts: Pt2[],
  yMin: number,
  yMax: number,
  uvScale = 20
): THREE.BufferGeometry {
  const area2 = polygonSignedArea2(rawPts);
  const pts = area2 < 0 ? [...rawPts].reverse() : rawPts;
  const h = yMax - yMin;

  const pos: number[] = [];
  const uv: number[] = [];
  const pushTri = (
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uv.push(au, av, bu, bv, cu, cv);
  };

  // Top (+Y) & Bottom (-Y) caps (for signedArea2 > 0, (p0, p[i+1], p[i]) yields +Y normal)
  const p0 = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    pushTri(
      p0[0], yMax, p0[1], p0[0] / uvScale, p0[1] / uvScale,
      p2[0], yMax, p2[1], p2[0] / uvScale, p2[1] / uvScale,
      p1[0], yMax, p1[1], p1[0] / uvScale, p1[1] / uvScale
    );
    pushTri(
      p0[0], yMin, p0[1], p0[0] / uvScale, p0[1] / uvScale,
      p1[0], yMin, p1[1], p1[0] / uvScale, p1[1] / uvScale,
      p2[0], yMin, p2[1], p2[0] / uvScale, p2[1] / uvScale
    );
  }

  // Outward side walls along polygon perimeter
  const v0 = yMin / uvScale;
  const v1 = (yMin + h) / uvScale;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const edgeLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (edgeLen < 1e-4) continue;
    const u0 = 0;
    const u1 = edgeLen / uvScale;
    // Triangle winding (a_bot, a_top, b_top) & (a_bot, b_top, b_bot) yields outward (+dz, 0, -dx) normal
    pushTri(
      a[0], yMin, a[1], u0, v0,
      a[0], yMax, a[1], u0, v1,
      b[0], yMax, b[1], u1, v1
    );
    pushTri(
      a[0], yMin, a[1], u0, v0,
      b[0], yMax, b[1], u1, v1,
      b[0], yMin, b[1], u1, v0
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Adds an axis-aligned masonry box carved cleanly around the 45° Yellow Line monorail tunnel
 * (y in [MONO_TUNNEL_MIN_Y, MONO_TUNNEL_MAX_Y], |v| <= MONO_TUNNEL_HALF_V) without coplanar overlaps.
 */
export function appendBoxWithMonorailTunnel(
  targetGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  x: number,
  z: number,
  w: number,
  d: number,
  yBase: number,
  h: number,
  mat: THREE.Material,
  uvScale = 20
): void {
  const pushBoxPart = (bw: number, bh: number, bd: number, px: number, py: number, pz: number) => {
    if (bw <= 0.02 || bh <= 0.02 || bd <= 0.02) return;
    const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvScale);
    tmpGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    targetGroup.add(m);
  };

  if (!doesBoxIntersectMonorailTunnel(x, z, w, d, yBase, h)) {
    pushBoxPart(w, h, d, x, yBase + h * 0.5, z);
    return;
  }

  const yTop = yBase + h;
  if (yBase < MONO_TUNNEL_MIN_Y - 0.02) {
    const lowTop = Math.min(yTop, MONO_TUNNEL_MIN_Y);
    const lowH = lowTop - yBase;
    pushBoxPart(w, lowH, d, x, yBase + lowH * 0.5, z);
  }
  if (yTop > MONO_TUNNEL_MAX_Y + 0.02) {
    const highBot = Math.max(yBase, MONO_TUNNEL_MAX_Y);
    const highH = yTop - highBot;
    pushBoxPart(w, highH, d, x, highBot + highH * 0.5, z);
  }

  const midBot = Math.max(yBase, MONO_TUNNEL_MIN_Y);
  const midTop = Math.min(yTop, MONO_TUNNEL_MAX_Y);
  if (midTop - midBot > 0.02) {
    const rect: Pt2[] = [
      [x - w * 0.5, z - d * 0.5],
      [x + w * 0.5, z - d * 0.5],
      [x + w * 0.5, z + d * 0.5],
      [x - w * 0.5, z + d * 0.5],
    ];
    // NW pier: v <= -MONO_TUNNEL_HALF_V  =>  (px + pz) * SQRT1_2 <= -MONO_TUNNEL_HALF_V
    const nwPts = clipPolygonHalfPlane(rect, Math.SQRT1_2, Math.SQRT1_2, -MONO_TUNNEL_HALF_V);
    if (nwPts.length >= 3 && Math.abs(polygonSignedArea2(nwPts)) > 0.08) {
      const geo = buildVerticalPrismGeometry(nwPts, midBot, midTop, uvScale);
      tmpGeos.push(geo);
      targetGroup.add(new THREE.Mesh(geo, mat));
    }
    // SE pier: v >= +MONO_TUNNEL_HALF_V  =>  (-px - pz) * SQRT1_2 <= -MONO_TUNNEL_HALF_V
    const sePts = clipPolygonHalfPlane(rect, -Math.SQRT1_2, -Math.SQRT1_2, -MONO_TUNNEL_HALF_V);
    if (sePts.length >= 3 && Math.abs(polygonSignedArea2(sePts)) > 0.08) {
      const geo = buildVerticalPrismGeometry(sePts, midBot, midTop, uvScale);
      tmpGeos.push(geo);
      targetGroup.add(new THREE.Mesh(geo, mat));
    }
  }
}

/**
 * Computes the longitudinal monorail corridor span [uMin, uMax] through an axis-aligned footprint.
 */
export function computeTunnelSpanInBox(
  x: number,
  z: number,
  w: number,
  d: number
): { uMin: number; uMax: number } | null {
  const rect: Pt2[] = [
    [x - w * 0.5, z - d * 0.5],
    [x + w * 0.5, z - d * 0.5],
    [x + w * 0.5, z + d * 0.5],
    [x - w * 0.5, z + d * 0.5],
  ];
  let clipped = clipPolygonHalfPlane(rect, Math.SQRT1_2, Math.SQRT1_2, MONO_TUNNEL_HALF_V);
  clipped = clipPolygonHalfPlane(clipped, -Math.SQRT1_2, -Math.SQRT1_2, MONO_TUNNEL_HALF_V);
  if (clipped.length < 3 || Math.abs(polygonSignedArea2(clipped)) < 0.05) return null;
  let uMin = Infinity;
  let uMax = -Infinity;
  for (let i = 0; i < clipped.length; i++) {
    const u = (clipped[i][0] - clipped[i][1]) * Math.SQRT1_2;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
  }
  return uMax - uMin > 0.25 ? { uMin, uMax } : null;
}

/**
 * Lines a carved building monorail tunnel with riveted 1930s steel deck/ceiling, transverse arched ribs,
 * stone-trimmed steel entry/exit portal arches, and warm overhead interior lights.
 */
export function appendBuildingTunnelLining(
  parent: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  uMin: number,
  uMax: number,
  mats: MaterialLibrary,
  lightAnchors: LightAnchor[],
  cx: number,
  cz: number,
  options: { enclosedWalls?: boolean; addPortals?: boolean } = {}
): void {
  const span = uMax - uMin;
  if (span < 0.5) return;
  const uMid = (uMin + uMax) * 0.5;
  const { enclosedWalls = false, addPortals = true } = options;

  const tunGroup = new THREE.Group();
  tunGroup.rotation.y = MONO_ROT_Y;
  parent.add(tunGroup);

  const pushBox = (
    bw: number,
    bh: number,
    bd: number,
    u: number,
    y: number,
    v: number,
    mat: THREE.Material,
    uvRef = 14
  ) => {
    const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
    tmpGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(u, y, v);
    tunGroup.add(mesh);
  };

  // Inset steel-trimmed concrete soffits & bumper curbs (non-coplanar with clipped masonry at ±4.65 / 10.75 / 17.75)
  pushBox(span + 0.08, 0.14, (MONO_TUNNEL_HALF_V - 0.07) * 2, uMid, MONO_TUNNEL_MIN_Y + 0.07, 0, mats.sootConcrete);
  pushBox(span + 0.08, 0.14, (MONO_TUNNEL_HALF_V - 0.07) * 2, uMid, MONO_TUNNEL_MAX_Y - 0.07, 0, mats.monorailSteel);

  for (const sgn of [-1, 1]) {
    const sideV = sgn * (MONO_TUNNEL_HALF_V - 0.08);
    // Bumper curb & brass accent rail
    pushBox(span + 0.08, 0.62, 0.24, uMid, MONO_TUNNEL_MIN_Y + 0.36, sideV - sgn * 0.08, mats.monorailSteel);
    pushBox(span + 0.08, 0.09, 0.08, uMid, MONO_TUNNEL_MIN_Y + 0.72, sideV - sgn * 0.16, mats.agedBrass);

    if (enclosedWalls) {
      // Hotel atrium enclosed tunnel walls (lower wainscoting + upper spandrel + mullions framing warm-lit observation slits)
      pushBox(span + 0.08, 2.35, 0.22, uMid, MONO_TUNNEL_MIN_Y + 1.25, sideV, mats.monorailSteel);
      pushBox(span + 0.08, 2.15, 0.22, uMid, MONO_TUNNEL_MAX_Y - 1.15, sideV, mats.monorailSteel);
      pushBox(span + 0.08, 0.14, 0.28, uMid, MONO_TUNNEL_MIN_Y + 2.48, sideV - sgn * 0.02, mats.agedBrass);
      pushBox(span + 0.08, 0.14, 0.28, uMid, MONO_TUNNEL_MAX_Y - 2.26, sideV - sgn * 0.02, mats.agedBrass);
      const mullCount = Math.max(3, Math.floor(span / 4.2));
      for (let i = 0; i <= mullCount; i++) {
        const mu = THREE.MathUtils.lerp(uMin + 0.35, uMax - 0.35, i / mullCount);
        pushBox(0.48, 2.35, 0.26, mu, 14.28, sideV, mats.monorailSteel);
      }
      // Subtle translucent bronze-tinted glazing sealing tunnel observation strip
      pushBox(span + 0.04, 2.34, 0.04, uMid, 14.35, sideV, mats.hotelDoorFrostedGlass, 8);
    }
  }

  // Riveted steel transverse tunnel ribs every ~4.6m
  const ribSteps = Math.max(2, Math.round(span / 4.6));
  for (let i = 0; i <= ribSteps; i++) {
    const ru = THREE.MathUtils.lerp(uMin + 0.25, uMax - 0.25, i / ribSteps);
    for (const sgn of [-1, 1]) {
      pushBox(0.32, 6.65, 0.28, ru, 14.25, sgn * (MONO_TUNNEL_HALF_V - 0.22), mats.monorailSteel);
      pushBox(0.38, 1.35, 1.05, ru, 16.95, sgn * (MONO_TUNNEL_HALF_V - 0.56), mats.monorailSteel);
    }
    pushBox(0.34, 0.36, (MONO_TUNNEL_HALF_V - 0.14) * 2, ru, MONO_TUNNEL_MAX_Y - 0.28, 0, mats.monorailSteel);
  }

  // Entry & exit riveted steel + aged brass portal arch frames
  if (addPortals) {
    for (const endDir of [-1, 1] as const) {
      const pu = endDir < 0 ? uMin - 0.12 : uMax + 0.12;
      for (const sgn of [-1, 1]) {
        pushBox(0.58, 7.15, 0.62, pu, 14.25, sgn * (MONO_TUNNEL_HALF_V + 0.14), mats.monorailSteel);
        pushBox(0.68, 0.38, 0.72, pu, MONO_TUNNEL_MIN_Y + 0.18, sgn * (MONO_TUNNEL_HALF_V + 0.14), mats.agedBrass);
      }
      pushBox(0.64, 0.68, (MONO_TUNNEL_HALF_V + 0.45) * 2, pu, MONO_TUNNEL_MAX_Y + 0.12, 0, mats.monorailSteel);
      pushBox(0.72, 0.22, (MONO_TUNNEL_HALF_V + 0.48) * 2, pu, MONO_TUNNEL_MAX_Y + 0.48, 0, mats.agedBrass);
      // Warm glowing keystone medallion over each portal mouth
      pushBox(0.68, 0.64, 1.35, pu, MONO_TUNNEL_MAX_Y + 0.14, 0, mats.agedBrass);
      pushBox(0.72, 0.36, 0.72, pu, MONO_TUNNEL_MAX_Y + 0.14, 0, mats.windowWarmLit, 4);
    }
  }

  // Warm overhead tunnel lamps & PointLight anchors
  const lampCount = Math.max(1, Math.min(3, Math.round(span / 12)));
  for (let i = 0; i < lampCount; i++) {
    const lu = THREE.MathUtils.lerp(uMin + span * 0.22, uMax - span * 0.22, lampCount === 1 ? 0.5 : i / (lampCount - 1));
    for (const sgn of [-1, 1]) {
      pushBox(0.85, 0.14, 0.28, lu, MONO_TUNNEL_MAX_Y - 0.26, sgn * 3.85, mats.windowWarmLit, 4);
    }
    const [wx, wz] = localRotatedToWorldXZ(lu, 0, cx, cz, MONO_ROT_Y);
    lightAnchors.push({
      worldPos: new THREE.Vector3(wx, MONO_TUNNEL_MAX_Y - 0.8, wz),
      color: 0xffcc7a,
      baseIntensity: 18,
      distance: 22,
      decay: 1.5,
      phase: Math.abs(lu) * 0.3,
      isUnderground: false,
      isMonorailLight: true,
    });
  }
}

export interface YellowMonorailGenerator {
  attachYellowMonorailViaduct: (
    rec: CityBlockRecord,
    kind: CityBlockKind,
    rng: () => number
  ) => void;
  addSharedMonorailGuideway: (
    targetGroup: THREE.Group,
    staticCasters: StaticShadowCaster[],
    cx: number,
    cz: number,
    uStart?: number,
    uEnd?: number
  ) => void;
}

export function createYellowMonorailGenerator(
  ctx: CityBuilderContext,
  isStreetcarTrackNear?: (wx: number, wz: number, pad?: number) => boolean
): YellowMonorailGenerator {
  const {
    mats,
    isSoftwareGl,
    finalizeBlockShadowMesh,
    pushStaticBoxCaster,
  } = ctx;

  const isRotatedColliderHit = (
    colliders: CollisionBox[],
    wx: number,
    wz: number,
    minY: number,
    maxY: number,
    pad = 0.75
  ): boolean => {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const cMin = c.minY ?? -0.5;
      if (c.maxY < minY || cMin > maxY) continue;
      if (wx + pad > c.minX && wx - pad < c.maxX && wz + pad > c.minZ && wz - pad < c.maxZ) {
        if (c.obb) {
          const dx = wx - c.obb.cx;
          const dz = wz - c.obb.cz;
          const lu = dx * c.obb.cos - dz * c.obb.sin;
          const lv = dx * c.obb.sin + dz * c.obb.cos;
          if (Math.abs(lu) < c.obb.hx + pad && Math.abs(lv) < c.obb.hz + pad) return true;
          continue;
        }
        return true;
      }
    }
    return false;
  };

  /**
   * Builds the continuous 1930s riveted steel lattice truss guideway and twin overhead running rails.
   */
  function addSharedMonorailGuideway(
    targetGroup: THREE.Group,
    staticCasters: StaticShadowCaster[],
    cx: number,
    cz: number,
    uStart = -MONO_HALF_SPAN_U + 0.01,
    uEnd = MONO_HALF_SPAN_U - 0.01
  ): void {
    const span = uEnd - uStart;
    if (span <= 0.5) return;
    const uMid = (uStart + uEnd) * 0.5;

    const rootBakeGroup = new THREE.Group();
    const bakeGroup = new THREE.Group();
    bakeGroup.rotation.y = MONO_ROT_Y;
    rootBakeGroup.add(bakeGroup);
    const tmpGeos: THREE.BufferGeometry[] = [];

    const pushTrussBox = (
      bw: number,
      bh: number,
      bd: number,
      u: number,
      y: number,
      v: number,
      mat: THREE.Material,
      rotZ = 0,
      rotX = 0,
      castShadow = false,
      rotY = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 10);
      tmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(u, y, v);
      if (rotZ !== 0 || rotX !== 0 || rotY !== 0) {
        mesh.rotation.set(rotX, rotY, rotZ);
      }
      bakeGroup.add(mesh);
      if (castShadow) {
        const [wx, wz] = localRotatedToWorldXZ(u, v, cx, cz, MONO_ROT_Y);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx - cx, y, wz - cz, bw, bh, bd, rotX, MONO_ROT_Y + rotY, rotZ);
      }
    };

    // Twin continuous overhead box-truss longitudinal girders directly over each running rail (v = ±2.55)
    for (const sgn of [-1, 1]) {
      const tv = sgn * MONO_TRACK_V;
      // Overhead steel running rail head + web I-beam (top rail riding surface at y = MONO_RAIL_Y = 15.65)
      pushTrussBox(span, 0.14, 0.16, uMid, MONO_RAIL_Y + 0.03, tv, mats.rustedIron);
      pushTrussBox(span, 0.24, 0.08, uMid, MONO_RAIL_Y + 0.20, tv, mats.monorailSteel);
      // Lower & upper double chords of riveted steel truss (y = 15.88 .. 17.32)
      pushTrussBox(span, 0.22, 0.48, uMid, 15.88, tv, mats.monorailSteel, 0, 0, true);
      pushTrussBox(span, 0.22, 0.52, uMid, MONO_TRUSS_TOP_Y - 0.06, tv, mats.monorailSteel, 0, 0, true);
      // Brass-copper insulated power busbar strip tucked beside web
      pushTrussBox(span, 0.06, 0.05, uMid, MONO_RAIL_Y + 0.16, tv - sgn * 0.14, mats.agedBrass);
    }

    // Alternating riveted lattice diagonals, vertical stanchions, and transverse overhead cross-trusses
    const bayLen = 4.95;
    const bayCount = Math.max(2, Math.round(span / bayLen));
    const actualBay = span / bayCount;
    const diagLen = Math.hypot(actualBay * 0.96, 1.38);
    const diagAng = Math.atan2(1.38, actualBay);
    const crossSpan = MONO_TRACK_V * 2 + 0.56;

    for (let i = 0; i < bayCount; i++) {
      const u0 = uStart + i * actualBay;
      const uC = u0 + actualBay * 0.5;
      const diagDir = i % 2 === 0 ? 1 : -1;

      for (const sgn of [-1, 1]) {
        const tv = sgn * MONO_TRACK_V;
        pushTrussBox(0.18, 1.48, 0.34, u0, 16.60, tv, mats.monorailSteel);
        pushTrussBox(diagLen, 0.12, 0.18, uC, 16.60, tv, mats.monorailSteel, diagDir * diagAng);
      }

      // Every other bay, tie NW and SE longitudinal trusses together overhead (above rail & car hangers)
      if (i % 2 === 0) {
        pushTrussBox(0.24, 0.22, crossSpan, u0, 16.30, 0, mats.monorailSteel, 0, 0, true);
        pushTrussBox(0.26, 0.24, crossSpan + 0.2, u0, MONO_TRUSS_TOP_Y - 0.04, 0, mats.monorailSteel);
        pushTrussBox(0.14, 1.06, 0.14, u0, 16.78, 0, mats.monorailSteel);
        // Diagonal overhead wind bracing X-straps in the top chord plane (fit strictly inside top chords & bay span)
        if (i + 2 <= bayCount) {
          const windDu = actualBay * 1.9;
          const windDv = crossSpan * 0.85;
          const windLen = Math.hypot(windDu, windDv);
          const windAngY = Math.atan2(windDu, windDv);
          pushTrussBox(0.14, 0.08, windLen, u0 + actualBay, MONO_TRUSS_TOP_Y - 0.05, 0, mats.monorailSteel, 0, 0, false, windAngY);
          pushTrussBox(0.14, 0.08, windLen, u0 + actualBay, MONO_TRUSS_TOP_Y - 0.05, 0, mats.monorailSteel, 0, 0, false, -windAngY);
        }
      }
    }

    const bakedParts = bakeGroupToParts(rootBakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      targetGroup.add(mesh);
    }
  }

  /**
   * Builds monumental fluted Roman garden marble pillars topped with 1930s riveted steel cantilevered trusses.
   */
  function addRomanGardenMarbleSupport(
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    colliders: CollisionBox[],
    lightAnchors: LightAnchor[],
    staticCasters: StaticShadowCaster[],
    cx: number,
    cz: number,
    uPos: number,
    baseY: number,
    shaftRadius: number,
    isMainCentralPillar: boolean
  ): void {
    const pushPart = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      u: number,
      y: number,
      v: number,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(u, y, v);
      m.rotation.set(rotX, rotY, rotZ);
      bakeGroup.add(m);
    };

    const plinthTopY = baseY + 1.85;
    const colTopY = 14.42;
    const capTopY = 15.14;

    // 1. Stepped classical travertine & marble pedestal plinth (rises cleanly out of reflecting pool / garden floor)
    const pw = isMainCentralPillar ? 3.5 : 2.25;
    pushPart(
      applyBoxWorldUVs(new THREE.BoxGeometry(pw, 0.72, pw), pw, 0.72, pw, 8),
      mats.romanTravertine,
      uPos,
      baseY + 0.34,
      0
    );
    pushPart(
      applyBoxWorldUVs(new THREE.BoxGeometry(pw * 0.74, 0.82, pw * 0.74), pw * 0.74, 0.82, pw * 0.74, 8),
      mats.lobbyMarble,
      uPos,
      baseY + 1.11,
      0
    );
    pushPart(
      applyBoxWorldUVs(new THREE.BoxGeometry(pw * 0.80, 0.18, pw * 0.80), pw * 0.80, 0.18, pw * 0.80, 8),
      mats.agedBrass,
      uPos,
      baseY + 1.60,
      0
    );
    pushPart(
      new THREE.CylinderGeometry(shaftRadius * 1.18, shaftRadius * 1.32, 0.42, 16),
      mats.lobbyMarble,
      uPos,
      plinthTopY - 0.16,
      0
    );
    pushPart(
      new THREE.TorusGeometry(shaftRadius * 1.08, 0.08, 8, 18),
      mats.agedBrass,
      uPos,
      plinthTopY + 0.06,
      0,
      Math.PI / 2,
      0,
      0
    );

    // 2. Monumental fluted marble column shaft (fits cleanly inside the 2.16m gap between passing Track 0 & Track 1 cars!)
    const shaftH = colTopY - plinthTopY;
    pushPart(
      new THREE.CylinderGeometry(shaftRadius * 0.92, shaftRadius, shaftH, 16),
      mats.lobbyMarble,
      uPos,
      plinthTopY + shaftH * 0.5,
      0
    );
    // 8 projecting vertical marble flutes + periodic decorative bronze banding rings
    const fluteCount = 8;
    const fluteR = isMainCentralPillar ? 0.065 : 0.05;
    for (let f = 0; f < fluteCount; f++) {
      const a = (f / fluteCount) * Math.PI * 2;
      const fr = shaftRadius * 0.94;
      pushPart(
        new THREE.CylinderGeometry(fluteR, fluteR * 1.08, shaftH - 0.35, 6),
        mats.romanTravertine,
        uPos + Math.cos(a) * fr,
        plinthTopY + shaftH * 0.5,
        Math.sin(a) * fr
      );
    }
    for (const bandY of [baseY + 7.4, 7.6]) {
      if (bandY > plinthTopY + 1.2 && bandY < colTopY - 1.2) {
        pushPart(
          new THREE.TorusGeometry(shaftRadius * 0.98, 0.065, 8, 18),
          mats.agedBrass,
          uPos,
          bandY,
          0,
          Math.PI / 2,
          0,
          0
        );
      }
    }

    // 3. Flared Classical Corinthian/Doric Marble Capital + Abacus right above car roofs (y = 14.42..15.14)
    pushPart(
      new THREE.CylinderGeometry(shaftRadius * 1.68, shaftRadius * 0.94, 0.52, 16),
      mats.lobbyMarble,
      uPos,
      colTopY + 0.26,
      0
    );
    const abacusW = shaftRadius * 3.1;
    pushPart(
      applyBoxWorldUVs(new THREE.BoxGeometry(abacusW, 0.26, abacusW), abacusW, 0.26, abacusW, 8),
      mats.romanTravertine,
      uPos,
      capTopY - 0.13,
      0
    );
    pushPart(
      new THREE.BoxGeometry(abacusW + 0.16, 0.10, abacusW + 0.16),
      mats.agedBrass,
      uPos,
      capTopY + 0.05,
      0
    );

    // 4. Ornate 1930s Riveted Steel Cantilevered Cross-Trusses perched atop the marble pillar capital (y = 15.16..17.55)
    const trussW = 0.66;
    const cantileverHalfV = 3.95;
    // Steel bearing shoe
    pushPart(new THREE.BoxGeometry(1.45, 0.26, 2.2), mats.monorailSteel, uPos, capTopY + 0.22, 0);
    // Main upper & lower cantilevered riveted steel cross-girder chords carrying both tracks
    pushPart(new THREE.BoxGeometry(trussW, 0.28, cantileverHalfV * 2), mats.monorailSteel, uPos, 15.96, 0);
    pushPart(new THREE.BoxGeometry(trussW + 0.08, 0.30, cantileverHalfV * 2), mats.monorailSteel, uPos, 17.42, 0);
    // Vertical steel truss posts & gusset plates
    for (const pv of [-3.7, -2.55, -1.1, 0, 1.1, 2.55, 3.7]) {
      pushPart(new THREE.BoxGeometry(0.46, 1.48, 0.24), mats.monorailSteel, uPos, 16.69, pv);
    }
    // Angled riveted compression knee-brace struts flaring from marble capital out to tracks (y > 15.1 > car roofs!)
    for (const sgn of [-1, 1]) {
      pushPart(
        new THREE.BoxGeometry(0.42, 0.26, 2.45),
        mats.monorailSteel,
        uPos,
        15.62,
        sgn * 1.92,
        -sgn * 0.44,
        0,
        0
      );
      pushPart(
        new THREE.BoxGeometry(0.42, 0.26, 1.85),
        mats.monorailSteel,
        uPos,
        16.68,
        sgn * 3.12,
        -sgn * 0.84,
        0,
        0
      );
      pushPart(
        new THREE.BoxGeometry(0.46, 0.28, 0.28),
        mats.agedBrass,
        uPos,
        15.96,
        sgn * MONO_TRACK_V
      );
    }
    // Cross-web diagonals inside the top T-truss frame
    for (const dv of [-1.82, 1.82]) {
      const ang = dv < 0 ? 0.72 : -0.72;
      pushPart(new THREE.BoxGeometry(0.24, 0.16, 2.05), mats.monorailSteel, uPos, 16.69, dv, ang, 0, 0);
    }

    // Uplights & colliders
    const [wx, wz] = localRotatedToWorldXZ(uPos, 0, cx, cz, MONO_ROT_Y);
    colliders.push(
      localRotatedBoxToWorldOBB(
        cx,
        cz,
        MONO_ROT_Y,
        uPos,
        0,
        pw * 0.46,
        pw * 0.46,
        plinthTopY,
        baseY - 0.5
      ),
      localRotatedBoxToWorldOBB(
        cx,
        cz,
        MONO_ROT_Y,
        uPos,
        0,
        shaftRadius + 0.12,
        shaftRadius + 0.12,
        colTopY,
        baseY - 0.5
      )
    );
    pushStaticBoxCaster(
      staticCasters,
      cx,
      cz,
      0,
      wx - cx,
      (baseY + capTopY) * 0.5,
      wz - cz,
      shaftRadius * 2.05,
      capTopY - baseY,
      shaftRadius * 2.05,
      0,
      MONO_ROT_Y,
      0
    );
    pushStaticBoxCaster(
      staticCasters,
      cx,
      cz,
      0,
      wx - cx,
      16.68,
      wz - cz,
      trussW,
      1.65,
      cantileverHalfV * 2,
      0,
      MONO_ROT_Y,
      0
    );

    if (isMainCentralPillar) {
      for (const sgnU of [-1, 1]) {
        pushPart(
          new THREE.CylinderGeometry(0.14, 0.18, 0.24, 8),
          mats.windowWarmLit,
          uPos + sgnU * 1.05,
          plinthTopY + 0.12,
          0
        );
      }
      lightAnchors.push({
        worldPos: new THREE.Vector3(wx, baseY + 4.8, wz),
        color: 0xffd286,
        baseIntensity: 20,
        distance: 26,
        decay: 1.4,
        phase: Math.abs(uPos) * 0.2,
        isUnderground: false,
        isMonorailLight: true,
      });
    }
  }

  /**
   * Builds a 1930s riveted steel straddle A-frame portal bent carrying both rails across streets/plazas/water.
   * When crossing streetcar tracks, widens its straddle portal legs to clear both tracks and overhead trolley wires.
   */
  function addSteelAFrameBent(
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    colliders: CollisionBox[],
    existingColliders: CollisionBox[],
    staticCasters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rawUPos: number,
    footBaseY: number,
    withCaisson = false,
    forcePlacement = false
  ): void {
    const baseFootV = 6.25;
    const legTopVFor = (footV: number): number => (footV > 8.0 ? footV - 1.25 : 4.05);
    let uPos = rawUPos;
    let legFootVNeg = baseFootV;
    let legFootVPos = baseFootV;

    if (!forcePlacement && !withCaisson) {
      const checkSingleFoot = (
        candU: number,
        sgn: -1 | 1,
        footV: number
      ): 'ok' | 'collider' | 'track' | 'road' => {
        const [wx, wz] = localRotatedToWorldXZ(candU, sgn * footV, cx, cz, MONO_ROT_Y);
        if (footV > 8.0 && (Math.abs(wx - cx) > 42.0 || Math.abs(wz - cz) > 42.0)) {
          return 'collider';
        }
        if (isInsideOppositeUnionPlatform(wx, wz, 0.8)) {
          return 'collider';
        }
        if (isRotatedColliderHit(existingColliders, wx, wz, 0.0, 12.0, 0.95)) {
          return 'collider';
        }
        if (isPointOnOpenRoad(ctx.seed, wx, wz, 0.72)) {
          return 'road';
        }
        if (
          (isStreetcarTrackNear && isStreetcarTrackNear(wx, wz, 3.05)) ||
          ctx.isPointInStreetcarClearance(wx, wz, 1.05)
        ) {
          return 'track';
        }
        const topV = legTopVFor(footV);
        for (const t of [0.22, 0.35]) {
          const midV = THREE.MathUtils.lerp(footV, topV, t);
          const [mx, mz] = localRotatedToWorldXZ(candU, sgn * midV, cx, cz, MONO_ROT_Y);
          if (ctx.isPointInStreetcarClearance(mx, mz, 0.75)) {
            return 'track';
          }
        }
        return 'ok';
      };

      const negBase = checkSingleFoot(uPos, -1, baseFootV);
      const posBase = checkSingleFoot(uPos, 1, baseFootV);
      if (negBase !== 'ok' || posBase !== 'ok') {
        if (
          negBase !== 'track' &&
          negBase !== 'road' &&
          posBase !== 'track' &&
          posBase !== 'road'
        ) {
          return;
        }
        const wideCandidates = [
          5.75, 5.2, 7.2, 8.5, 10.0, 11.5, 13.0, 14.5, 16.0, 16.5, 17.0, 17.5, 18.0,
        ];
        let resolved = false;

        // Priority 1: Symmetric sidewalk portal at rawUPos
        for (let i = 0; i < wideCandidates.length; i++) {
          const candV = wideCandidates[i];
          if (
            checkSingleFoot(uPos, -1, candV) === 'ok' &&
            checkSingleFoot(uPos, 1, candV) === 'ok'
          ) {
            legFootVNeg = candV;
            legFootVPos = candV;
            resolved = true;
            break;
          }
        }

        // Priority 2: Asymmetric sidewalk portal at rawUPos
        if (!resolved) {
          const allCandidates = [baseFootV, ...wideCandidates];
          let foundNeg: number | null = negBase === 'ok' ? baseFootV : null;
          let foundPos: number | null = posBase === 'ok' ? baseFootV : null;
          if (foundNeg === null) {
            for (let i = 0; i < allCandidates.length; i++) {
              if (checkSingleFoot(uPos, -1, allCandidates[i]) === 'ok') {
                foundNeg = allCandidates[i];
                break;
              }
            }
          }
          if (foundPos === null) {
            for (let i = 0; i < allCandidates.length; i++) {
              if (checkSingleFoot(uPos, 1, allCandidates[i]) === 'ok') {
                foundPos = allCandidates[i];
                break;
              }
            }
          }
          if (foundNeg !== null && foundPos !== null) {
            legFootVNeg = foundNeg;
            legFootVPos = foundPos;
            resolved = true;
          }
        }

        // Priority 3: Shift uPos inward or outward onto sidewalk clear of roads/tracks
        if (!resolved) {
          const allCandidates = [baseFootV, ...wideCandidates];
          const shiftDeltas =
            uPos < 0
              ? [2.0, -2.0, 4.0, -4.0, 6.5, -6.5, 9.0, -9.0]
              : [-2.0, 2.0, -4.0, 4.0, -6.5, 6.5, -9.0, 9.0];
          for (const delta of shiftDeltas) {
            const candU = uPos + delta;
            if (Math.abs(candU) > 44.0) continue;
            for (let i = 0; i < allCandidates.length; i++) {
              const candV = allCandidates[i];
              if (
                checkSingleFoot(candU, -1, candV) === 'ok' &&
                checkSingleFoot(candU, 1, candV) === 'ok'
              ) {
                uPos = candU;
                legFootVNeg = candV;
                legFootVPos = candV;
                resolved = true;
                break;
              }
            }
            if (resolved) break;
          }
        }

        if (!resolved) {
          return;
        }
      }
    }

    const pushBox = (
      bw: number,
      bh: number,
      bd: number,
      u: number,
      y: number,
      v: number,
      mat: THREE.Material,
      rotX = 0,
      rotZ = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 10);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(u, y, v);
      m.rotation.set(rotX, 0, rotZ);
      bakeGroup.add(m);
    };

    const footTopY = Math.max(footBaseY + 0.55, 0.55);
    const legTopY = 16.05;
    const dY = legTopY - footTopY;
    const legTopVNeg = legTopVFor(legFootVNeg);
    const legTopVPos = legTopVFor(legFootVPos);

    for (const sgn of [-1, 1] as const) {
      const legFootV = sgn < 0 ? legFootVNeg : legFootVPos;
      const legTopV = sgn < 0 ? legTopVNeg : legTopVPos;
      const dV = legFootV - legTopV;
      const legLen = Math.hypot(dY, dV);
      const tiltX = Math.atan2(dV, dY);
      const fv = sgn * legFootV;

      if (withCaisson) {
        pushBox(2.6, 5.8, 2.6, uPos, -1.6, fv, mats.sootConcrete);
        pushBox(2.9, 0.45, 2.9, uPos, 1.35, fv, mats.limestone);
      } else {
        pushBox(1.15, Math.max(0.8, footTopY + 0.4), 1.15, uPos, (footTopY - 0.4) * 0.5, fv, mats.limestone);
        pushBox(0.95, 0.24, 0.95, uPos, footTopY + 0.12, fv, mats.monorailSteel);
      }

      // Double-chord riveted steel lattice A-frame inclined portal legs
      const midV = sgn * (legFootV + legTopV) * 0.5;
      const midY = (footTopY + legTopY) * 0.5;
      for (const uOff of [-0.28, 0.28]) {
        pushBox(0.18, legLen, 0.42, uPos + uOff, midY, midV, mats.monorailSteel, -sgn * tiltX);
      }
      // Cross lacing struts connecting the twin chords along the inclined leg
      const laceSteps = 6;
      for (let k = 1; k < laceSteps; k++) {
        const t = k / laceSteps;
        const lv = sgn * THREE.MathUtils.lerp(legFootV, legTopV, t);
        const ly = THREE.MathUtils.lerp(footTopY, legTopY, t);
        pushBox(0.64, 0.14, 0.36, uPos, ly, lv, mats.monorailSteel, -sgn * tiltX);
      }
      // Corner haunch knee-brace into overhead cross-truss (bw=0.42 avoids coplanars with verticals/chords)
      if (legFootV > 8.0) {
        pushBox(0.42, 0.30, 2.6, uPos, 15.32, sgn * (legTopV - 0.85), mats.monorailSteel, sgn * 0.62);
      } else {
        pushBox(0.42, 0.28, 2.1, uPos, 15.48, sgn * (legTopV - 0.60), mats.monorailSteel, sgn * 0.55);
      }

      colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, uPos, fv, 0.62, 0.62, footTopY + 4.0, footBaseY - 0.5)
      );
      const [midWx, midWz] = localRotatedToWorldXZ(uPos, midV, cx, cz, MONO_ROT_Y);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, midWx - cx, midY, midWz - cz, 0.72, legLen, 0.55, -sgn * tiltX, MONO_ROT_Y, 0);
    }

    // Overhead riveted steel portal cross-truss girder spanning legs and both running rails
    const vMinTop = -legTopVNeg - 0.55;
    const vMaxTop = legTopVPos + 0.55;
    const headSpan = vMaxTop - vMinTop;
    const headMidV = (vMinTop + vMaxTop) * 0.5;
    pushBox(0.68, 0.28, headSpan, uPos, 15.94, headMidV, mats.monorailSteel);
    pushBox(0.72, 0.30, headSpan + 0.3, uPos, 17.42, headMidV, mats.monorailSteel);
    for (const pv of [-2.55, 0, 2.55]) {
      pushBox(0.46, 1.48, 0.24, uPos, 16.68, pv, mats.monorailSteel);
    }
    for (const sgn of [-1, 1] as const) {
      const legTopV = sgn < 0 ? legTopVNeg : legTopVPos;
      const outerV = legTopV - 0.15;
      if (legTopV <= 4.5) {
        pushBox(0.46, 1.48, 0.24, uPos, 16.68, sgn * outerV, mats.monorailSteel);
      } else {
        const outerBays = Math.max(2, Math.round((outerV - 2.55) / 2.55));
        const bayW = (outerV - 2.55) / outerBays;
        const diagLen = Math.hypot(bayW * 0.88, 1.18);
        const diagAng = Math.atan2(1.18, bayW * 0.88);
        for (let k = 1; k <= outerBays; k++) {
          const v0 = sgn * (2.55 + (k - 1) * bayW);
          const v1 = sgn * (2.55 + k * bayW);
          pushBox(0.46, 1.48, 0.24, uPos, 16.68, v1, mats.monorailSteel);
          const rotX = (k % 2 === 0 ? 1 : -1) * sgn * diagAng;
          const diagBw = k % 2 === 0 ? 0.26 : 0.30;
          pushBox(diagBw, 0.16, diagLen, uPos, 16.68, (v0 + v1) * 0.5, mats.monorailSteel, rotX);
        }
      }
    }
    const [wxC, wzC] = localRotatedToWorldXZ(uPos, headMidV, cx, cz, MONO_ROT_Y);
    pushStaticBoxCaster(staticCasters, cx, cz, 0, wxC - cx, 16.68, wzC - cz, 0.7, 1.6, headSpan, 0, MONO_ROT_Y, 0);
  }

  /**
   * Builds an intermediate 1930s Open-Air Elevated Monorail Station over a Plaza block (`isYellowMonorailStation`).
   */
  function attachElevatedPlazaStation(
    rec: CityBlockRecord,
    rng: () => number,
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    staticCasters: StaticShadowCaster[]
  ): MonorailStationZone {
    const cx = rec.bx * (BLOCK_SIZE + 12);
    const cz = rec.bz * (BLOCK_SIZE + 12);
    const stIdx = Math.round(rec.bx / 4);
    const stationName = `${rec.name.replace(' Plaza', '')} Aerie`;

    const floors: RotatedFloorSlab[] = [];
    const stairs: RotatedStairFlight[] = [];

    const pushStMesh = (
      bw: number,
      bh: number,
      bd: number,
      u: number,
      y: number,
      v: number,
      mat: THREE.Material,
      rotX = 0,
      rotZ = 0,
      uvRef = 10
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(u, y, v);
      if (rotX !== 0 || rotZ !== 0) m.rotation.set(rotX, 0, rotZ);
      bakeGroup.add(m);
    };
    const pushSignPlaque = (
      signW: number,
      signH: number,
      casingDepth: number,
      u: number,
      y: number,
      v: number,
      signMat: THREE.Material,
      broadAxis: 'z' | 'x'
    ) => {
      const framePad = 0.08;
      if (broadAxis === 'z') {
        pushStMesh(signW + framePad, signH + framePad, casingDepth, u, y, v, mats.monorailSteel);
        const faceOffset = casingDepth * 0.5 + 0.012;
        for (const side of [-1, 1] as const) {
          const geo = new THREE.PlaneGeometry(signW, signH);
          tmpGeos.push(geo);
          const face = new THREE.Mesh(geo, signMat);
          face.position.set(u, y, v + side * faceOffset);
          if (side < 0) face.rotation.y = Math.PI;
          bakeGroup.add(face);
        }
      } else {
        pushStMesh(casingDepth, signH + framePad, signW + framePad, u, y, v, mats.monorailSteel);
        const faceOffset = casingDepth * 0.5 + 0.012;
        for (const side of [-1, 1] as const) {
          const geo = new THREE.PlaneGeometry(signW, signH);
          tmpGeos.push(geo);
          const face = new THREE.Mesh(geo, signMat);
          face.position.set(u + side * faceOffset, y, v);
          face.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
          bakeGroup.add(face);
        }
      }
    };
    const pushStCaster = (
      bw: number,
      bh: number,
      bd: number,
      u: number,
      y: number,
      v: number,
      rotX = 0,
      rotZ = 0
    ) => {
      const [wx, wz] = localRotatedToWorldXZ(u, v, cx, cz, MONO_ROT_Y);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, wx - cx, y, wz - cz, bw, bh, bd, rotX, MONO_ROT_Y, rotZ);
    };

    const platLen = MONO_PLAT_HALF_U * 2; // 35.0
    const platW = MONO_PLAT_OUTER_V - MONO_PLAT_INNER_V; // 3.48
    const platMidV = (MONO_PLAT_INNER_V + MONO_PLAT_OUTER_V) * 0.5; // 5.76

    // Twin open elevated side platforms (NW: v in [-7.50, -4.02], SE: v in [4.02, 7.50], y = 11.6)
    for (const sgn of [-1, 1] as const) {
      const vMin = sgn < 0 ? -MONO_PLAT_OUTER_V : MONO_PLAT_INNER_V;
      const vMax = sgn < 0 ? -MONO_PLAT_INNER_V : MONO_PLAT_OUTER_V;
      const cv = sgn * platMidV;
      const innerEdgeV = sgn * (MONO_PLAT_INNER_V + 0.25);

      pushStMesh(platLen, 0.34, platW - 0.52, 0, MONO_FLOOR_Y - 0.17, sgn * (MONO_PLAT_INNER_V + 0.5 + (platW - 0.52) * 0.5), mats.limestone, 0, 0, 12);
      pushStMesh(platLen, 0.34, 0.50, 0, MONO_FLOOR_Y - 0.17, innerEdgeV, mats.subwaySafetyYellow, 0, 0, 4);
      pushStCaster(platLen, 0.34, platW, 0, MONO_FLOOR_Y - 0.17, cv);
      floors.push({ minU: -MONO_PLAT_HALF_U, maxU: MONO_PLAT_HALF_U, minV: vMin, maxV: vMax, y: MONO_FLOOR_Y });

      // Platform steel girder fascia & cantilevered deck struts
      pushStMesh(platLen, 0.38, 0.24, 0, MONO_FLOOR_Y - 0.22, sgn * (MONO_PLAT_OUTER_V + 0.08), mats.monorailSteel);
      for (const pu of [-16, -8, 0, 8, 16]) {
        pushStMesh(0.32, 0.38, platW + 0.3, pu, MONO_FLOOR_Y - 0.42, cv, mats.monorailSteel);
        // Cantilever brace up to overhead steel portal frame at v = ±7.8
        pushStMesh(0.32, 4.4, 0.32, pu, MONO_FLOOR_Y + 2.15, sgn * (MONO_PLAT_OUTER_V - 0.15), mats.monorailSteel);
      }

      // Open-air 1930s platform steel & translucent canopy awnings + warm hanging lamps (leave central view open!)
      pushStMesh(platLen - 1.2, 0.16, 2.75, 0, MONO_FLOOR_Y + 4.35, sgn * (MONO_PLAT_OUTER_V - 1.25), mats.verdigrisCopper);
      pushStCaster(platLen - 1.2, 0.16, 2.75, 0, MONO_FLOOR_Y + 4.35, sgn * (MONO_PLAT_OUTER_V - 1.25));
      pushStMesh(platLen - 1.0, 0.14, 0.22, 0, MONO_FLOOR_Y + 4.22, sgn * (MONO_PLAT_INNER_V + 0.28), mats.agedBrass);

      // Illuminating Yellow Line station plaques facing the tracks & platforms (exact 4:1 ratio matching 512x128 canvas)
      const signMat = mats.createYellowLineSignMaterial(stationName);
      pushSignPlaque(4.0, 1.0, 0.16, 0, MONO_FLOOR_Y + 3.45, sgn * (MONO_PLAT_OUTER_V - 0.22), signMat, 'z');
      for (const lu of [-11, 0, 11]) {
        pushStMesh(0.32, 0.32, 0.32, lu, MONO_FLOOR_Y + 3.85, cv, mats.windowWarmLit, 0, 0, 4);
        const [wx, wz] = localRotatedToWorldXZ(lu, cv, cx, cz, MONO_ROT_Y);
        rec.lightAnchors.push({
          worldPos: new THREE.Vector3(wx, MONO_FLOOR_Y + 3.5, wz),
          color: 0xffd584,
          baseIntensity: 6.12,
          distance: 22,
          decay: 1.5,
          phase: rng() * Math.PI * 2,
          isUnderground: false,
          isMonorailLight: true,
        });
      }

      // Perimeter safety balustrades (leave u in [6.5, 13.5] open on outer edge v = ±7.50 for stair throat!)
      const addPlatRail = (u0: number, u1: number, v0: number, v1: number, yBase = MONO_FLOOR_Y) => {
        const alongU = Math.abs(u1 - u0) >= Math.abs(v1 - v0);
        const len = Math.hypot(u1 - u0, v1 - v0);
        const mu = (u0 + u1) * 0.5;
        const mv = (v0 + v1) * 0.5;
        pushStMesh(alongU ? len : 0.14, 1.02, alongU ? 0.14 : len, mu, yBase + 0.51, mv, mats.rustedIron);
        pushStMesh(alongU ? len + 0.08 : 0.22, 0.10, alongU ? 0.22 : len + 0.08, mu, yBase + 1.07, mv, mats.agedBrass);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(
            cx,
            cz,
            MONO_ROT_Y,
            mu,
            mv,
            Math.max(0.18, alongU ? len * 0.5 : 0.18),
            Math.max(0.18, alongU ? 0.18 : len * 0.5),
            yBase + 1.6,
            yBase - 0.15
          )
        );
      };

      addPlatRail(-MONO_PLAT_HALF_U, -MONO_PLAT_HALF_U, vMin, vMax);
      addPlatRail(MONO_PLAT_HALF_U, MONO_PLAT_HALF_U, vMin, vMax);
      addPlatRail(-MONO_PLAT_HALF_U, 0.8, sgn * MONO_PLAT_OUTER_V, sgn * MONO_PLAT_OUTER_V);
      addPlatRail(3.2, MONO_PLAT_HALF_U, sgn * MONO_PLAT_OUTER_V, sgn * MONO_PLAT_OUTER_V);
    }

    // 4 heavy outer steel support columns supporting the elevated station outside central plaza centerpiece & crossover bridge (u = ±17.1, v = ±7.8)
    for (const pu of [-17.1, 17.1]) {
      for (const sgn of [-1, 1]) {
        const pv = sgn * 7.8;
        pushStMesh(0.75, 16.2, 0.75, pu, 8.1, pv, mats.monorailSteel);
        pushStMesh(1.1, 0.65, 1.1, pu, 0.45, pv, mats.limestone);
        rec.colliders.push(localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, pu, pv, 0.52, 0.52, 16.5, -0.5));
        const [wx, wz] = localRotatedToWorldXZ(pu, pv, cx, cz, MONO_ROT_Y);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx - cx, 8.1, wz - cz, 0.75, 16.2, 0.75, 0, MONO_ROT_Y, 0);
      }
      // Transverse steel frame overhead & under-platform
      pushStMesh(0.62, 0.36, 16.2, pu, MONO_TRUSS_TOP_Y - 0.1, 0, mats.monorailSteel);
      pushStCaster(0.62, 0.36, 16.2, pu, MONO_TRUSS_TOP_Y - 0.1, 0);
      pushStMesh(0.48, 0.36, 15.8, pu, MONO_FLOOR_Y - 0.38, 0, mats.monorailSteel);
      pushStCaster(0.48, 0.36, 15.8, pu, MONO_FLOOR_Y - 0.38, 0);
    }

    // Walkable Stairway & Under-Track Crossover Bridge (y = 8.2, tucked inside u in [9.2, 11.8] so all stairs/landings stay >= 3m clear of plaza arches)
    const BRIDGE_Y = 8.2;
    const addRotatedSlabAndStairs = () => {
      // Under-track crossover bridge (u in [9.2, 11.8], v in [-7.5, +7.5], y = 8.2)
      pushStMesh(2.6, 0.32, 15.0, 10.5, BRIDGE_Y - 0.16, 0, mats.limestone, 0, 0, 10);
      pushStCaster(2.6, 0.32, 15.0, 10.5, BRIDGE_Y - 0.16, 0);
      floors.push({ minU: 9.2, maxU: 11.8, minV: -7.5, maxV: 7.5, y: BRIDGE_Y });
      // Bridge railings at u = 9.24 & u = 11.76 across [-7.48..7.48]
      for (const ru of [9.24, 11.76]) {
        pushStMesh(0.14, 1.0, 14.96, ru, BRIDGE_Y + 0.5, 0, mats.rustedIron);
        pushStMesh(0.22, 0.10, 15.04, ru, BRIDGE_Y + 1.05, 0, mats.agedBrass);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, ru, 0, 0.16, 7.5, BRIDGE_Y + 1.6, BRIDGE_Y - 0.15)
        );
      }

      // Suspended 1930s riveted steel cross-girders & hanger rods supporting crossover bridge & landings directly from elevated station steelwork
      for (const bu of [9.48, 11.52]) {
        pushStMesh(0.32, 0.40, 21.8, bu, 7.72, -1.05, mats.monorailSteel);
        pushStCaster(0.32, 0.40, 21.8, bu, 7.72, -1.05);
      }
      for (const hu of [9.26, 11.74]) {
        for (const sgnH of [-1, 1] as const) {
          pushStMesh(0.26, 3.74, 0.26, hu, 9.57, sgnH * 7.54, mats.monorailSteel);
          pushStCaster(0.26, 3.74, 0.26, hu, 9.57, sgnH * 7.54);
        }
      }
      // Angled outer tension-tie struts framing outside the u = 11.80 bridge & turn landings
      const nwTieLen = Math.hypot(4.17, 3.52);
      const nwTieAng = Math.atan2(3.52, 4.17);
      pushStMesh(0.24, 0.24, nwTieLen, 11.94, 9.48, -9.665, mats.monorailSteel, -nwTieAng);
      const seTieLen = Math.hypot(2.07, 3.52);
      const seTieAng = Math.atan2(3.52, 2.07);
      pushStMesh(0.24, 0.24, seTieLen, 11.94, 9.48, 8.615, mats.monorailSteel, seTieAng);

      // Twin platform-to-bridge stairs (NW v in [-10.0, -7.5] and SE v in [7.5, 10.0], u in [3.2, 9.2], climbs -u -> 11.6 at u in [0.8, 3.2] top landing)
      for (const sgn of [-1, 1] as const) {
        const landVMin = sgn < 0 ? -10.0 : 7.5;
        const landVMax = sgn < 0 ? -7.5 : 10.0;
        const landMidV = (landVMin + landVMax) * 0.5;
        // Bottom landing at u in [9.2, 11.8], y = 8.2
        pushStMesh(2.6, 0.32, 2.5, 10.5, BRIDGE_Y - 0.16, landMidV, mats.limestone, 0, 0, 10);
        pushStCaster(2.6, 0.32, 2.5, 10.5, BRIDGE_Y - 0.16, landMidV);
        floors.push({ minU: 9.2, maxU: 11.8, minV: landVMin, maxV: landVMax, y: BRIDGE_Y });
        // Back wall rail on bottom landing
        pushStMesh(0.14, 1.0, 2.46, 11.76, BRIDGE_Y + 0.5, landMidV, mats.rustedIron);
        pushStMesh(0.22, 0.10, 2.48, 11.76, BRIDGE_Y + 1.05, landMidV, mats.agedBrass);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 11.76, landMidV, 0.16, 1.25, BRIDGE_Y + 1.6, BRIDGE_Y - 0.15)
        );
        if (sgn > 0) {
          // Seal outer SE end at v = +10.0 (offset slightly in bw to avoid corner coplanars)
          pushStMesh(2.4, 1.0, 0.14, 10.48, BRIDGE_Y + 0.5, 9.96, mats.rustedIron);
          pushStMesh(2.42, 0.10, 0.22, 10.48, BRIDGE_Y + 1.05, 9.96, mats.agedBrass);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 10.5, 9.96, 1.3, 0.16, BRIDGE_Y + 1.6, BRIDGE_Y - 0.15)
          );
        }

        // Top turn landing at u in [0.8, 3.2], y = 11.6 (opens smoothly into platform across v = ±7.50)
        pushStMesh(2.4, 0.34, 2.5, 2.0, MONO_FLOOR_Y - 0.17, landMidV, mats.limestone, 0, 0, 10);
        pushStCaster(2.4, 0.34, 2.5, 2.0, MONO_FLOOR_Y - 0.17, landMidV);
        floors.push({ minU: 0.8, maxU: 3.2, minV: landVMin, maxV: landVMax, y: MONO_FLOOR_Y });
        pushStMesh(0.14, 1.02, 2.34, 0.84, MONO_FLOOR_Y + 0.51, landMidV, mats.rustedIron);
        pushStMesh(0.22, 0.10, 2.36, 0.84, MONO_FLOOR_Y + 1.07, landMidV, mats.agedBrass);
        pushStMesh(2.28, 1.02, 0.14, 2.02, MONO_FLOOR_Y + 0.51, sgn * 9.96, mats.rustedIron);
        pushStMesh(2.30, 0.10, 0.22, 2.02, MONO_FLOOR_Y + 1.07, sgn * 9.96, mats.agedBrass);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 0.84, landMidV, 0.16, 1.25, MONO_FLOOR_Y + 1.6, MONO_FLOOR_Y - 0.15),
          localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 2.0, sgn * 9.96, 1.2, 0.16, MONO_FLOOR_Y + 1.6, MONO_FLOOR_Y - 0.15)
        );

        // Sloped stair flight u in [3.2, 9.2], yLow = 8.2 at u = 9.2, yHigh = 11.6 at u = 3.2 (dir = -1)
        stairs.push({
          minU: 3.2,
          maxU: 9.2,
          minV: landVMin,
          maxV: landVMax,
          axis: 'u',
          dir: -1,
          yLow: BRIDGE_Y,
          yHigh: MONO_FLOOR_Y,
        });
        const steps = 12;
        const stepU = 6.0 / steps;
        const slopeAng = Math.atan2(MONO_FLOOR_Y - BRIDGE_Y, 6.0);
        const strLen = Math.hypot(6.0, MONO_FLOOR_Y - BRIDGE_Y);
        pushStCaster(strLen, 0.36, 2.34, 6.2, (BRIDGE_Y + MONO_FLOOR_Y) * 0.5 - 0.18, landMidV, 0, -slopeAng);
        for (let i = 0; i < steps; i++) {
          const t = (i + 0.5) / steps;
          const su = THREE.MathUtils.lerp(3.2, 9.2, t);
          const sy = THREE.MathUtils.lerp(MONO_FLOOR_Y, BRIDGE_Y, t);
          pushStMesh(stepU + 0.04, 0.36, 2.34, su, sy - 0.18, landMidV, mats.limestone, 0, 0, 8);
          pushStMesh(0.08, 0.04, 2.30, su - stepU * 0.36, sy + 0.015, landMidV, mats.agedBrass);
        }
        // Sloped steel stringer rails on outer sides (strictly bounded to stair [3.3..9.1])
        pushStMesh(strLen, 0.95, 0.14, 6.2, (BRIDGE_Y + MONO_FLOOR_Y) * 0.5 + 0.48, sgn * 9.94, mats.rustedIron, 0, -slopeAng);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 6.2, sgn * 9.94, 2.9, 0.16, MONO_FLOOR_Y + 1.4, BRIDGE_Y - 0.2)
        );
        // Inner stringer guard along v = ±7.56
        pushStMesh(strLen, 0.95, 0.14, 6.2, (BRIDGE_Y + MONO_FLOOR_Y) * 0.5 + 0.48, sgn * 7.56, mats.rustedIron, 0, -slopeAng);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 6.2, sgn * 7.56, 2.9, 0.16, MONO_FLOOR_Y + 1.4, BRIDGE_Y - 0.2)
        );
      }

      // Ground-to-Bridge Grand Stair on NW side: v in [-12.1, -10.0], u in [-4.2, +9.2], climbs +u from 0.14 -> 8.2
      // Turn landing at u in [9.2, 11.8], v in [-12.1, -10.0], y = 8.2
      pushStMesh(2.6, 0.32, 2.1, 10.5, BRIDGE_Y - 0.16, -11.05, mats.limestone, 0, 0, 10);
      pushStCaster(2.6, 0.32, 2.1, 10.5, BRIDGE_Y - 0.16, -11.05);
      floors.push({ minU: 9.2, maxU: 11.8, minV: -12.1, maxV: -10.0, y: BRIDGE_Y });
      // Landing corner guard rails at u = 11.76 & v = -12.06 (gapped slightly at corner to prevent coplanars)
      pushStMesh(0.14, 1.0, 2.02, 11.76, BRIDGE_Y + 0.5, -11.01, mats.rustedIron);
      pushStMesh(0.22, 0.10, 2.04, 11.76, BRIDGE_Y + 1.05, -11.01, mats.agedBrass);
      pushStMesh(2.44, 1.0, 0.14, 10.46, BRIDGE_Y + 0.5, -12.06, mats.rustedIron);
      pushStMesh(2.46, 0.10, 0.22, 10.46, BRIDGE_Y + 1.05, -12.06, mats.agedBrass);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 11.76, -11.05, 0.16, 1.05, BRIDGE_Y + 1.6, BRIDGE_Y - 0.15),
        localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 10.5, -12.06, 1.3, 0.16, BRIDGE_Y + 1.6, BRIDGE_Y - 0.15)
      );

      stairs.push({
        minU: -4.2,
        maxU: 9.2,
        minV: -12.1,
        maxV: -10.0,
        axis: 'u',
        dir: 1,
        yLow: 0.14,
        yHigh: BRIDGE_Y,
      });
      const gSteps = 24;
      const gStepU = 13.4 / gSteps;
      const gAng = Math.atan2(BRIDGE_Y - 0.14, 13.4);
      const gStrLen = Math.hypot(13.4, BRIDGE_Y - 0.14);
      pushStCaster(gStrLen, 0.36, 1.98, 2.5, (0.14 + BRIDGE_Y) * 0.5 - 0.18, -11.05, 0, gAng);
      for (let i = 0; i < gSteps; i++) {
        const t = (i + 0.5) / gSteps;
        const su = THREE.MathUtils.lerp(-4.2, 9.2, t);
        const sy = THREE.MathUtils.lerp(0.14, BRIDGE_Y, t);
        pushStMesh(gStepU + 0.04, 0.36, 1.98, su, sy - 0.18, -11.05, mats.limestone, 0, 0, 8);
        pushStMesh(0.08, 0.04, 1.94, su + gStepU * 0.36, sy + 0.015, -11.05, mats.agedBrass);
      }
      // Illuminated Yellow Line Monorail overhead entry sign at plaza stair foot (exact 4:1 ratio matching 512x128 canvas)
      pushStMesh(0.32, 3.6, 0.32, -4.2, 1.94, -12.08, mats.monorailSteel);
      pushStMesh(0.32, 3.6, 0.32, -4.2, 1.94, -10.02, mats.monorailSteel);
      pushSignPlaque(2.48, 0.62, 0.22, -4.2, 3.74, -11.05, mats.createYellowLineSignMaterial('YELLOW LINE · MONORAIL ↑'), 'x');

      // Steel stringer guards along ground stair (stepped minY lets plaza walkers walk under upper stair span)
      pushStMesh(gStrLen, 0.95, 0.14, 2.5, (0.14 + BRIDGE_Y) * 0.5 + 0.48, -12.06, mats.rustedIron, 0, gAng);
      pushStMesh(gStrLen, 0.95, 0.14, 2.5, (0.14 + BRIDGE_Y) * 0.5 + 0.48, -10.04, mats.rustedIron, 0, gAng);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, -2.0, -12.06, 2.2, 0.16, 4.2, -0.5),
        localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, -2.0, -10.04, 2.2, 0.16, 4.2, -0.5),
        localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 4.7, -12.06, 4.5, 0.16, BRIDGE_Y + 1.2, 2.2),
        localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 4.7, -10.04, 4.5, 0.16, BRIDGE_Y + 1.2, 2.2)
      );
    };
    addRotatedSlabAndStairs();

    return {
      worldX: cx,
      worldZ: cz,
      stationName,
      stationIdx: stIdx,
      rotY: MONO_ROT_Y,
      platMinU: -MONO_PLAT_HALF_U,
      platMaxU: MONO_PLAT_HALF_U,
      nwPlatMinV: -MONO_PLAT_OUTER_V,
      nwPlatMaxV: -MONO_PLAT_INNER_V,
      sePlatMinV: MONO_PLAT_INNER_V,
      sePlatMaxV: MONO_PLAT_OUTER_V,
      floorY: MONO_FLOOR_Y,
      floors,
      stairs,
    };
  }

  /**
   * Builds the sweeping 60m-diameter elevated ocean turnaround loop connecting Inbound Track 1 (+2.55)
   * back onto Outbound Track 0 (-2.55) over open harbor water on block (-2, 2).
   */
  function addOceanTurnaroundLoop(
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    colliders: CollisionBox[],
    lightAnchors: LightAnchor[],
    staticCasters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockWorldU: number
  ): void {
    const halfLoop = MONO_LOOP_LEN * 0.5;
    const halfArc2 = MONO_LOOP_ARC2_LEN * 0.5;
    const qs: number[] = [];
    const pushRange = (q0: number, q1: number, segs: number, skipStart: boolean) => {
      for (let i = skipStart ? 1 : 0; i <= segs; i++) {
        qs.push(THREE.MathUtils.lerp(q0, q1, i / segs));
      }
    };
    pushRange(-halfLoop, -halfArc2, 6, false);
    pushRange(-halfArc2, halfArc2, 36, true);
    pushRange(halfArc2, halfLoop, 6, true);

    const pushRotatedLoopBox = (
      bw: number,
      bh: number,
      bd: number,
      lu: number,
      ly: number,
      lv: number,
      mat: THREE.Material,
      yaw: number,
      rotX = 0,
      rotZ = 0,
      uvRef = 10
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lu, ly, lv);
      m.rotation.order = 'YXZ';
      m.rotation.set(rotX, yaw, rotZ);
      bakeGroup.add(m);
    };

    const pts = qs.map((q) => evalMonoTrackPoint(q));
    const bayCount = pts.length - 1;
    const busbarOffsetSign = -1; // inside of loop

    for (let i = 0; i < bayCount; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const u0 = p0.u - blockWorldU;
      const v0 = p0.v;
      const u1 = p1.u - blockWorldU;
      const v1 = p1.v;
      const du = u1 - u0;
      const dv = v1 - v0;
      const segLen = Math.hypot(du, dv);
      const segYaw = Math.atan2(-dv, du);
      const uMid = (u0 + u1) * 0.5;
      const vMid = (v0 + v1) * 0.5;

      // Single-track riveted 1930s box-truss guideway matching addSharedMonorailGuideway
      pushRotatedLoopBox(segLen + 0.08, 0.14, 0.16, uMid, MONO_RAIL_Y + 0.03, vMid, mats.rustedIron, segYaw);
      pushRotatedLoopBox(segLen + 0.06, 0.24, 0.08, uMid, MONO_RAIL_Y + 0.20, vMid, mats.monorailSteel, segYaw);
      pushRotatedLoopBox(segLen + 0.08, 0.22, 0.50, uMid, 15.88, vMid, mats.monorailSteel, segYaw);
      pushRotatedLoopBox(segLen + 0.08, 0.22, 0.56, uMid, MONO_TRUSS_TOP_Y - 0.06, vMid, mats.monorailSteel, segYaw);

      const nU = -dv / segLen;
      const nV = du / segLen;
      pushRotatedLoopBox(
        segLen + 0.06,
        0.06,
        0.05,
        uMid + busbarOffsetSign * nU * 0.14,
        MONO_RAIL_Y + 0.16,
        vMid + busbarOffsetSign * nV * 0.14,
        mats.agedBrass,
        segYaw
      );

      // Vertical post at chord start & alternating diagonal lattice bracing along the curved web
      pushRotatedLoopBox(0.18, 1.48, 0.36, u0, 16.60, v0, mats.monorailSteel, segYaw);
      const diagLen = Math.hypot(segLen * 0.94, 1.38);
      const diagAng = Math.atan2(1.38, segLen);
      const diagDir = i % 2 === 0 ? 1 : -1;
      pushRotatedLoopBox(diagLen, 0.12, 0.20, uMid, 16.60, vMid, mats.monorailSteel, segYaw, 0, diagDir * diagAng);

      if (i % 2 === 0) {
        const [wxMid, wzMid] = localRotatedToWorldXZ(uMid, vMid, cx, cz, MONO_ROT_Y);
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          0,
          wxMid - cx,
          16.60,
          wzMid - cz,
          segLen * 1.95,
          1.62,
          0.56,
          0,
          MONO_ROT_Y + segYaw,
          0
        );
      }
    }

    // Dramatic single-track riveted steel ocean straddle A-frame portal bents on concrete caissons
    const isUnsafeWaterCaisson = (wx: number, wz: number): boolean => {
      if (wz < 107.0) return true; // Keep south of SEAWALL_Z (105.0)
      // Avoid bx = -2 wooden pier & docked rowboats (worldX ∈ [-161, -143], worldZ ∈ [104, 153])
      return wx > -161.0 && wx < -143.0 && wz > 104.0 && wz < 153.5;
    };

    const candidateBays = [3, 9, 13, 17, 21, 25, 29, 34, 42, 45];
    const legFootPerp = 4.4;
    const legTopPerp = 2.45;
    const footTopY = 1.55;
    const legTopY = 16.05;
    const dY = legTopY - footTopY;
    const dPerp = legFootPerp - legTopPerp;
    const legLen = Math.hypot(dY, dPerp);
    const tiltAng = Math.atan2(dPerp, dY);

    for (let bIdx = 0; bIdx < candidateBays.length; bIdx++) {
      const bay = candidateBays[bIdx];
      const p = pts[bay];
      const lu = p.u - blockWorldU;
      const lv = p.v;
      const bentYaw = Math.atan2(-p.tv, p.tu);
      const cosB = Math.cos(bentYaw);
      const sinB = Math.sin(bentYaw);
      const bentQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), bentYaw);
      const localBentToGroup = (lx: number, ly: number, lz: number, lRotX = 0) => {
        const pos = new THREE.Vector3(lx, ly, lz).applyQuaternion(bentQuat);
        pos.x += lu;
        pos.z += lv;
        const m = new THREE.Matrix4();
        const lq = new THREE.Quaternion().setFromEuler(new THREE.Euler(lRotX, 0, 0));
        m.compose(pos, new THREE.Quaternion().multiplyQuaternions(bentQuat, lq), new THREE.Vector3(1, 1, 1));
        return m;
      };
      const localBentPos = (lx: number, lz: number): [number, number] => [
        lu + lx * cosB + lz * sinB,
        lv - lx * sinB + lz * cosB,
      ];

      let skip = false;
      for (const sgn of [-1, 1]) {
        const [fLu, fLv] = localBentPos(0, sgn * legFootPerp);
        const [wx, wz] = localRotatedToWorldXZ(fLu, fLv, cx, cz, MONO_ROT_Y);
        if (isUnsafeWaterCaisson(wx, wz)) {
          skip = true;
          break;
        }
      }
      if (skip) continue;

      const addBentPart = (
        bw: number,
        bh: number,
        bd: number,
        lx: number,
        ly: number,
        lz: number,
        mat: THREE.Material,
        lRotX = 0
      ) => {
        const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 10);
        geo.applyMatrix4(localBentToGroup(lx, ly, lz, lRotX));
        tmpGeos.push(geo);
        bakeGroup.add(new THREE.Mesh(geo, mat));
      };

      for (const sgn of [-1, 1]) {
        const fz = sgn * legFootPerp;
        addBentPart(2.4, 5.8, 2.4, 0, -1.6, fz, mats.sootConcrete);
        addBentPart(2.7, 0.45, 2.7, 0, 1.35, fz, mats.limestone);

        const midPerp = sgn * (legFootPerp + legTopPerp) * 0.5;
        const midY = (footTopY + legTopY) * 0.5;
        for (const uOff of [-0.26, 0.26]) {
          addBentPart(0.18, legLen, 0.40, uOff, midY, midPerp, mats.monorailSteel, -sgn * tiltAng);
        }
        for (let k = 1; k < 6; k++) {
          const t = k / 6;
          const lz = sgn * THREE.MathUtils.lerp(legFootPerp, legTopPerp, t);
          const ly = THREE.MathUtils.lerp(footTopY, legTopY, t);
          addBentPart(0.60, 0.14, 0.34, 0, ly, lz, mats.monorailSteel, -sgn * tiltAng);
        }
        // Inward haunch knee brace clear of swinging streamliner car width
        addBentPart(0.42, 0.24, 1.65, 0, 15.62, sgn * 1.95, mats.monorailSteel, sgn * 0.48);

        const [fLu, fLv] = localBentPos(0, fz);
        const [wx, wz] = localRotatedToWorldXZ(fLu, fLv, cx, cz, MONO_ROT_Y);
        colliders.push(
          localRotatedBoxToWorldOBB(wx, wz, MONO_ROT_Y + bentYaw, 0, 0, 1.35, 1.35, 16.2, -4.5)
        );
        const [mLu, mLv] = localBentPos(0, midPerp);
        const [wxM, wzM] = localRotatedToWorldXZ(mLu, mLv, cx, cz, MONO_ROT_Y);
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          0,
          wxM - cx,
          midY,
          wzM - cz,
          0.66,
          legLen,
          0.5,
          -sgn * tiltAng,
          MONO_ROT_Y + bentYaw,
          0
        );
      }

      // Overhead riveted portal cross-truss head above single track
      const headSpan = legTopPerp * 2 + 1.0;
      addBentPart(0.64, 0.28, headSpan, 0, 15.94, 0, mats.monorailSteel);
      addBentPart(0.68, 0.30, headSpan + 0.3, 0, 17.42, 0, mats.monorailSteel);
      for (const pz of [-2.4, -1.2, 0, 1.2, 2.4]) {
        addBentPart(0.44, 1.48, 0.22, 0, 16.68, pz, mats.monorailSteel);
      }

      if (bay === 9 || bay === 17 || bay === 25 || bay === 34) {
        const lampGeo = new THREE.SphereGeometry(0.24, 8, 6);
        lampGeo.applyMatrix4(localBentToGroup(0, 17.85, 0));
        tmpGeos.push(lampGeo);
        bakeGroup.add(new THREE.Mesh(lampGeo, mats.windowWarmLit));
        const [wxL, wzL] = localRotatedToWorldXZ(lu, lv, cx, cz, MONO_ROT_Y);
        lightAnchors.push({
          worldPos: new THREE.Vector3(wxL, 18.0, wzL),
          color: 0xffd280,
          baseIntensity: 18,
          distance: 30,
          decay: 1.35,
          phase: bay * 0.4,
          isUnderground: false,
          isMonorailLight: true,
        });
      }
    }

    // 1930s Art Deco Yellow Line beacon arch & marine lantern crowning SW ocean apex (q = 0)
    const apexPt = pts[24];
    const apexLu = apexPt.u - blockWorldU;
    const apexLv = apexPt.v;
    const apexYaw = Math.atan2(-apexPt.tv, apexPt.tu);
    pushRotatedLoopBox(0.55, 1.35, 0.55, apexLu, 18.05, apexLv, mats.monorailSteel, apexYaw);
    pushRotatedLoopBox(0.75, 0.22, 0.75, apexLu, 18.75, apexLv, mats.agedBrass, apexYaw);
    const apexBeaconGeo = new THREE.SphereGeometry(0.32, 10, 8);
    apexBeaconGeo.translate(apexLu, 19.12, apexLv);
    tmpGeos.push(apexBeaconGeo);
    bakeGroup.add(new THREE.Mesh(apexBeaconGeo, mats.windowWarmLit));
    const [wxA, wzA] = localRotatedToWorldXZ(apexLu, apexLv, cx, cz, MONO_ROT_Y);
    lightAnchors.push({
      worldPos: new THREE.Vector3(wxA, 19.2, wzA),
      color: 0xffe08e,
      baseIntensity: 24,
      distance: 36,
      decay: 1.3,
      phase: 1.1,
      isUnderground: false,
      isMonorailLight: true,
    });
  }

  /**
   * Builds the curved 1930s riveted steel lattice truss guideway & twin overhead running rails
   * routing around a Grand Hotel overtop of its adjacent perimeter streets.
   */
  function addHotelDetourGuideway(
    targetGroup: THREE.Group,
    staticCasters: StaticShadowCaster[],
    cx: number,
    cz: number,
    side: -1 | 1
  ): void {
    const rootBakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const crossSpan = MONO_TRACK_V * 2 + 0.56;

    const pushTrussBox = (
      bw: number,
      bh: number,
      bd: number,
      lx: number,
      ly: number,
      lz: number,
      mat: THREE.Material,
      yaw: number,
      rotX = 0,
      rotZ = 0,
      castShadow = false
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 10);
      tmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(lx, ly, lz);
      mesh.rotation.order = 'YXZ';
      mesh.rotation.set(rotX, yaw, rotZ);
      rootBakeGroup.add(mesh);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, ly, lz, bw, bh, bd, rotX, yaw, rotZ);
      }
    };

    const bayCounts = [6, 9, 12, 9, 6] as const;
    const p0Scratch: DetourLocalPoint = { lx: 0, lz: 0, tx: 0, tz: 0, curvature: 0 };
    const p1Scratch: DetourLocalPoint = { lx: 0, lz: 0, tx: 0, tz: 0, curvature: 0 };
    const c0Scratch: DetourLocalPoint = { lx: 0, lz: 0, tx: 0, tz: 0, curvature: 0 };
    const c1Scratch: DetourLocalPoint = { lx: 0, lz: 0, tx: 0, tz: 0, curvature: 0 };
    const c2Scratch: DetourLocalPoint = { lx: 0, lz: 0, tx: 0, tz: 0, curvature: 0 };

    let globalBayIdx = 0;
    for (let segIdx = 0; segIdx < 5; segIdx++) {
      const typedSeg = segIdx as 0 | 1 | 2 | 3 | 4;
      const bays = bayCounts[segIdx];
      const isStraightSeg = segIdx === 1 || segIdx === 3;

      for (let i = 0; i < bays; i++) {
        const t0 = i / bays;
        const t1 = (i + 1) / bays;
        const diagDir = globalBayIdx % 2 === 0 ? 1 : -1;

        for (const sgn of [-1, 1] as const) {
          const tv = sgn * MONO_TRACK_V;
          evalHotelDetourAtSegParam(side, tv, typedSeg, t0, p0Scratch);
          evalHotelDetourAtSegParam(side, tv, typedSeg, t1, p1Scratch);

          const dx = p1Scratch.lx - p0Scratch.lx;
          const dz = p1Scratch.lz - p0Scratch.lz;
          const segLen = Math.hypot(dx, dz) || 0.01;
          const segYaw = Math.atan2(-dz, dx);
          const lxMid = (p0Scratch.lx + p1Scratch.lx) * 0.5;
          const lzMid = (p0Scratch.lz + p1Scratch.lz) * 0.5;
          const padLen = isStraightSeg ? segLen : segLen + 0.08;

          pushTrussBox(padLen, 0.14, 0.16, lxMid, MONO_RAIL_Y + 0.03, lzMid, mats.rustedIron, segYaw);
          pushTrussBox(padLen, 0.24, 0.08, lxMid, MONO_RAIL_Y + 0.20, lzMid, mats.monorailSteel, segYaw);
          pushTrussBox(
            padLen,
            0.22,
            0.48,
            lxMid,
            15.88,
            lzMid,
            mats.monorailSteel,
            segYaw,
            0,
            0,
            isStraightSeg
          );
          pushTrussBox(
            padLen,
            0.22,
            0.52,
            lxMid,
            MONO_TRUSS_TOP_Y - 0.06,
            lzMid,
            mats.monorailSteel,
            segYaw,
            0,
            0,
            isStraightSeg
          );

          const nX = -dz / segLen;
          const nZ = dx / segLen;
          pushTrussBox(
            padLen,
            0.06,
            0.05,
            lxMid - sgn * 0.14 * nX,
            MONO_RAIL_Y + 0.16,
            lzMid - sgn * 0.14 * nZ,
            mats.agedBrass,
            segYaw
          );

          // Vertical stanchion at bay start & diagonal web strut
          pushTrussBox(0.18, 1.48, 0.34, p0Scratch.lx, 16.60, p0Scratch.lz, mats.monorailSteel, segYaw);
          const diagLen = Math.hypot(segLen * 0.94, 1.38);
          const diagAng = Math.atan2(1.38, segLen);
          pushTrussBox(
            diagLen,
            0.12,
            0.18,
            lxMid,
            16.60,
            lzMid,
            mats.monorailSteel,
            segYaw,
            0,
            diagDir * diagAng
          );

          if (!isStraightSeg && i % 2 === 0) {
            pushStaticBoxCaster(
              staticCasters,
              cx,
              cz,
              0,
              lxMid,
              16.60,
              lzMid,
              segLen * 1.95,
              1.62,
              0.54,
              0,
              segYaw,
              0
            );
          }
        }

        // Transverse cross-trusses tying Track 0 & Track 1 together every 2 bays
        if (i % 2 === 0) {
          evalHotelDetourAtSegParam(side, 0, typedSeg, t0, c0Scratch);
          const cYaw = Math.atan2(-c0Scratch.tz, c0Scratch.tx);
          pushTrussBox(
            0.24,
            0.22,
            crossSpan,
            c0Scratch.lx,
            16.30,
            c0Scratch.lz,
            mats.monorailSteel,
            cYaw,
            0,
            0,
            true
          );
          pushTrussBox(
            0.26,
            0.24,
            crossSpan + 0.2,
            c0Scratch.lx,
            MONO_TRUSS_TOP_Y - 0.04,
            c0Scratch.lz,
            mats.monorailSteel,
            cYaw
          );
          pushTrussBox(0.14, 1.06, 0.14, c0Scratch.lx, 16.78, c0Scratch.lz, mats.monorailSteel, cYaw);

          if (isStraightSeg && i + 2 <= bays) {
            evalHotelDetourAtSegParam(side, 0, typedSeg, (i + 1) / bays, c1Scratch);
            evalHotelDetourAtSegParam(side, 0, typedSeg, (i + 2) / bays, c2Scratch);
            const windDu = Math.hypot(c2Scratch.lx - c0Scratch.lx, c2Scratch.lz - c0Scratch.lz) * 0.95;
            const windDv = crossSpan * 0.85;
            const windLen = Math.hypot(windDu, windDv);
            const windAngY = Math.atan2(windDu, windDv);
            pushTrussBox(
              0.14,
              0.08,
              windLen,
              c1Scratch.lx,
              MONO_TRUSS_TOP_Y - 0.05,
              c1Scratch.lz,
              mats.monorailSteel,
              cYaw + windAngY
            );
            pushTrussBox(
              0.14,
              0.08,
              windLen,
              c1Scratch.lx,
              MONO_TRUSS_TOP_Y - 0.05,
              c1Scratch.lz,
              mats.monorailSteel,
              cYaw - windAngY
            );
          }
        }

        globalBayIdx++;
      }
    }

    const bakedParts = bakeGroupToParts(rootBakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      targetGroup.add(mesh);
    }
  }

  /**
   * Builds a 1930s riveted steel street-straddling portal bent whose legs stand cleanly on
   * the sidewalks on both sides of a detour street (never inside the open roadway).
   */
  function addStreetSidewalkPortalBent(
    detourBakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    colliders: CollisionBox[],
    existingColliders: CollisionBox[],
    staticCasters: StaticShadowCaster[],
    cx: number,
    cz: number,
    bxLocal: number,
    bzLocal: number,
    bentYaw: number
  ): void {
    const legTopLatFor = (footLat: number): number => Math.max(4.05, footLat - 1.0);
    const cosB = Math.cos(bentYaw);
    const sinB = Math.sin(bentYaw);

    const checkSingleFoot = (alongDelta: number, sgn: -1 | 1, footLat: number): boolean => {
      const bCenterX = bxLocal + alongDelta * cosB;
      const bCenterZ = bzLocal - alongDelta * sinB;
      const [wx, wz] = localRotatedToWorldXZ(0, sgn * footLat, cx + bCenterX, cz + bCenterZ, bentYaw);
      if (isRotatedColliderHit(existingColliders, wx, wz, 0.0, 12.0, 0.85)) {
        return false;
      }
      if (isPointOnOpenRoad(ctx.seed, wx, wz, 0.72)) {
        return false;
      }
      if (
        (isStreetcarTrackNear && isStreetcarTrackNear(wx, wz, 3.05)) ||
        ctx.isPointInStreetcarClearance(wx, wz, 0.75)
      ) {
        return false;
      }
      const topLat = legTopLatFor(footLat);
      for (const t of [0.22, 0.35]) {
        const midLat = THREE.MathUtils.lerp(footLat, topLat, t);
        const [mx, mz] = localRotatedToWorldXZ(0, sgn * midLat, cx + bCenterX, cz + bCenterZ, bentYaw);
        if (ctx.isPointInStreetcarClearance(mx, mz, 0.75)) {
          return false;
        }
      }
      return true;
    };

    const footLatCands = [MONO_DETOUR_PORTAL_FOOT_LAT, 7.9, 8.5, 6.95];
    const alongDeltas = [0.0, 2.0, -2.0, 4.0, -4.0];
    let chosenAlong = 0.0;
    let legFootLatNeg = MONO_DETOUR_PORTAL_FOOT_LAT;
    let legFootLatPos = MONO_DETOUR_PORTAL_FOOT_LAT;
    let resolved = false;

    for (const delta of alongDeltas) {
      let negFound: number | null = null;
      let posFound: number | null = null;
      for (let i = 0; i < footLatCands.length; i++) {
        if (checkSingleFoot(delta, -1, footLatCands[i])) {
          negFound = footLatCands[i];
          break;
        }
      }
      for (let i = 0; i < footLatCands.length; i++) {
        if (checkSingleFoot(delta, 1, footLatCands[i])) {
          posFound = footLatCands[i];
          break;
        }
      }
      if (negFound !== null && posFound !== null) {
        chosenAlong = delta;
        legFootLatNeg = negFound;
        legFootLatPos = posFound;
        resolved = true;
        break;
      }
    }
    if (!resolved) return;

    const centerX = bxLocal + chosenAlong * cosB;
    const centerZ = bzLocal - chosenAlong * sinB;
    const bentGroup = new THREE.Group();
    bentGroup.position.set(centerX, 0, centerZ);
    bentGroup.rotation.y = bentYaw;
    detourBakeGroup.add(bentGroup);

    const pushBox = (
      bw: number,
      bh: number,
      bd: number,
      lx: number,
      ly: number,
      lz: number,
      mat: THREE.Material,
      rotX = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 10);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, ly, lz);
      if (rotX !== 0) m.rotation.set(rotX, 0, 0);
      bentGroup.add(m);
    };

    const footTopY = 0.55;
    const legTopY = 16.05;
    const dY = legTopY - footTopY;
    const legTopLatNeg = legTopLatFor(legFootLatNeg);
    const legTopLatPos = legTopLatFor(legFootLatPos);

    for (const sgn of [-1, 1] as const) {
      const legFootLat = sgn < 0 ? legFootLatNeg : legFootLatPos;
      const legTopLat = sgn < 0 ? legTopLatNeg : legTopLatPos;
      const dLat = legFootLat - legTopLat;
      const legLen = Math.hypot(dY, dLat);
      const tiltX = Math.atan2(dLat, dY);
      const fv = sgn * legFootLat;

      pushBox(1.15, Math.max(0.8, footTopY + 0.4), 1.15, 0, (footTopY - 0.4) * 0.5, fv, mats.limestone);
      pushBox(0.95, 0.24, 0.95, 0, footTopY + 0.12, fv, mats.monorailSteel);

      const midLat = sgn * (legFootLat + legTopLat) * 0.5;
      const midY = (footTopY + legTopY) * 0.5;
      for (const xOff of [-0.28, 0.28]) {
        pushBox(0.18, legLen, 0.42, xOff, midY, midLat, mats.monorailSteel, -sgn * tiltX);
      }
      const laceSteps = 6;
      for (let k = 1; k < laceSteps; k++) {
        const t = k / laceSteps;
        const lv = sgn * THREE.MathUtils.lerp(legFootLat, legTopLat, t);
        const ly = THREE.MathUtils.lerp(footTopY, legTopY, t);
        pushBox(0.64, 0.14, 0.36, 0, ly, lv, mats.monorailSteel, -sgn * tiltX);
      }
      pushBox(0.42, 0.30, 2.5, 0, 15.32, sgn * (legTopLat - 0.85), mats.monorailSteel, sgn * 0.62);

      colliders.push(
        localRotatedBoxToWorldOBB(
          cx + centerX,
          cz + centerZ,
          bentYaw,
          0,
          fv,
          0.62,
          0.62,
          footTopY + 4.0,
          -0.5
        )
      );
      const [midWx, midWz] = localRotatedToWorldXZ(0, midLat, cx + centerX, cz + centerZ, bentYaw);
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        0,
        midWx - cx,
        midY,
        midWz - cz,
        0.72,
        legLen,
        0.55,
        -sgn * tiltX,
        bentYaw,
        0
      );
    }

    // Overhead riveted cross-truss portal girder spanning both sidewalks and both tracks
    const latMinTop = -legTopLatNeg - 0.55;
    const latMaxTop = legTopLatPos + 0.55;
    const headSpan = latMaxTop - latMinTop;
    const headMidLat = (latMinTop + latMaxTop) * 0.5;
    pushBox(0.68, 0.28, headSpan, 0, 15.94, headMidLat, mats.monorailSteel);
    pushBox(0.72, 0.30, headSpan + 0.3, 0, 17.42, headMidLat, mats.monorailSteel);
    for (const pv of [-2.55, 0, 2.55]) {
      pushBox(0.46, 1.48, 0.24, 0, 16.68, pv, mats.monorailSteel);
    }
    for (const sgn of [-1, 1] as const) {
      const legTopLat = sgn < 0 ? legTopLatNeg : legTopLatPos;
      const outerLat = legTopLat - 0.15;
      if (legTopLat <= 4.5) {
        pushBox(0.46, 1.48, 0.24, 0, 16.68, sgn * outerLat, mats.monorailSteel);
      } else {
        const outerBays = Math.max(2, Math.round((outerLat - 2.55) / 2.55));
        const bayW = (outerLat - 2.55) / outerBays;
        const diagLen = Math.hypot(bayW * 0.88, 1.18);
        const diagAng = Math.atan2(1.18, bayW * 0.88);
        for (let k = 1; k <= outerBays; k++) {
          const v0 = sgn * (2.55 + (k - 1) * bayW);
          const v1 = sgn * (2.55 + k * bayW);
          pushBox(0.46, 1.48, 0.24, 0, 16.68, v1, mats.monorailSteel);
          const rotX = (k % 2 === 0 ? 1 : -1) * sgn * diagAng;
          const diagBw = k % 2 === 0 ? 0.26 : 0.30;
          pushBox(diagBw, 0.16, diagLen, 0, 16.68, (v0 + v1) * 0.5, mats.monorailSteel, rotX);
        }
      }
    }
    const [wxC, wzC] = localRotatedToWorldXZ(0, headMidLat, cx + centerX, cz + centerZ, bentYaw);
    pushStaticBoxCaster(staticCasters, cx, cz, 0, wxC - cx, 16.68, wzC - cz, 0.7, 1.6, headSpan, 0, bentYaw, 0);
  }

  /**
   * Builds a heavy 1930s riveted steel cantilever pier anchored squarely on the hotel corner
   * sidewalk at ±(25.49, 25.49), reaching overhead to support both tracks around the 90° curve apex.
   */
  function addCornerSidewalkCantileverPier(
    detourBakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    colliders: CollisionBox[],
    staticCasters: StaticShadowCaster[],
    cx: number,
    cz: number,
    side: -1 | 1
  ): void {
    const pierGroup = new THREE.Group();
    pierGroup.rotation.y = MONO_ROT_Y;
    detourBakeGroup.add(pierGroup);

    const pushBox = (
      bw: number,
      bh: number,
      bd: number,
      u: number,
      y: number,
      v: number,
      mat: THREE.Material,
      rotX = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 10);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(u, y, v);
      if (rotX !== 0) m.rotation.set(rotX, 0, 0);
      pierGroup.add(m);
    };

    const vPier = side * MONO_DETOUR_CORNER_PIER_COORD * Math.SQRT2;
    const c2Offset = 35 - MONO_DETOUR_R2;
    const vCurve = side * (c2Offset + MONO_DETOUR_R2 * Math.SQRT1_2) * Math.SQRT2;
    const vPierEdge = vPier - side * 0.72;
    const vOuterTip = vCurve + side * 3.30;
    const headVMin = Math.min(vPierEdge, vOuterTip);
    const headVMax = Math.max(vPierEdge, vOuterTip);
    const headSpan = headVMax - headVMin;
    const headMidV = (headVMin + headVMax) * 0.5;

    // Stepped limestone & steel sidewalk pier pedestal + double-chord vertical column
    pushBox(1.45, 0.85, 1.45, 0, 0.425, vPier, mats.limestone);
    pushBox(1.15, 0.24, 1.15, 0, 0.97, vPier, mats.monorailSteel);
    for (const uOff of [-0.28, 0.28]) {
      pushBox(0.22, 14.95, 0.50, uOff, 8.56, vPier, mats.monorailSteel);
    }
    for (let k = 0; k < 7; k++) {
      pushBox(0.76, 0.14, 0.42, 0, 1.9 + k * 2.0, vPier, mats.monorailSteel);
    }

    // High angled haunch knee brace strictly above car roofs (y = 14.3..15.94)
    const braceDv = 1.95;
    const braceDy = 1.64;
    const braceLen = Math.hypot(braceDv, braceDy);
    const braceRotX = -side * Math.atan2(braceDy, braceDv);
    pushBox(0.42, 0.28, braceLen, 0, 15.12, vPier + side * (braceDv * 0.5), mats.monorailSteel, braceRotX);

    // Overhead cantilevered riveted truss head reaching across both curved tracks
    pushBox(0.68, 0.28, headSpan, 0, 15.94, headMidV, mats.monorailSteel);
    pushBox(0.72, 0.30, headSpan + 0.3, 0, 17.42, headMidV, mats.monorailSteel);

    const postVs = [
      vPier,
      vCurve - side * MONO_TRACK_V,
      vCurve,
      vCurve + side * MONO_TRACK_V,
      vCurve + side * 3.10,
    ];
    for (let i = 0; i < postVs.length; i++) {
      pushBox(0.46, 1.48, 0.24, 0, 16.68, postVs[i], mats.monorailSteel);
      if (i + 1 < postVs.length) {
        const va = postVs[i];
        const vb = postVs[i + 1];
        const span = Math.abs(vb - va);
        const diagLen = Math.hypot(span * 0.88, 1.18);
        const diagAng = Math.atan2(1.18, span * 0.88);
        const signDir = vb >= va ? 1 : -1;
        const rotX = (i % 2 === 0 ? 1 : -1) * signDir * diagAng;
        pushBox(i % 2 === 0 ? 0.26 : 0.30, 0.16, diagLen, 0, 16.68, (va + vb) * 0.5, mats.monorailSteel, rotX);
      }
    }

    colliders.push(
      localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 0, vPier, 0.76, 0.76, 16.2, -0.5)
    );
    const [wxCol, wzCol] = localRotatedToWorldXZ(0, vPier, cx, cz, MONO_ROT_Y);
    pushStaticBoxCaster(staticCasters, cx, cz, 0, wxCol - cx, 8.0, wzCol - cz, 0.80, 15.9, 0.58, 0, MONO_ROT_Y, 0);
    const [wxHead, wzHead] = localRotatedToWorldXZ(0, headMidV, cx, cz, MONO_ROT_Y);
    pushStaticBoxCaster(staticCasters, cx, cz, 0, wxHead - cx, 16.68, wzHead - cz, 0.72, 1.65, headSpan, 0, MONO_ROT_Y, 0);
  }

  function attachWestOrTurnMonorailViaduct(
    rec: CityBlockRecord,
    kind: CityBlockKind,
    rng: () => number
  ): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const rootBake = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const steelMat = mats.monorailSteel;
    const darkMat = mats.rustedIron;
    const brassMat = mats.agedBrass;

    const addBox = (
      target: THREE.Group,
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      ry = 0,
      rz = 0
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (ry !== 0) m.rotation.y = ry;
      if (rz !== 0) m.rotation.z = rz;
      target.add(m);
    };

    const addPortalBentX = (lx: number, halfZ = 5.4) => {
      for (const sgn of [-1, 1] as const) {
        addBox(rootBake, darkMat, 0.72, MONO_TRUSS_TOP_Y + 0.2, 0.72, lx, (MONO_TRUSS_TOP_Y + 0.2) * 0.5, sgn * halfZ);
        addBox(rootBake, mats.sootConcrete, 1.35, 1.0, 1.35, lx, 0.5, sgn * halfZ);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, 0, lx, sgn * halfZ, 0.65, 0.65, 16.5, -0.5)
        );
      }
      addBox(rootBake, steelMat, 0.85, 1.15, halfZ * 2 + 1.1, lx, MONO_TRUSS_TOP_Y - 0.55, 0);
    };

    if (isYellowMonorailTurnCorner(rec.bx, rec.bz)) {
      // 135° left turn around (MONO_WEST_TURN_CX, MONO_WEST_TURN_CZ) inside (28, -28)
      const cLx = MONO_WEST_TURN_CX - cx;
      const cLz = MONO_WEST_TURN_CZ - cz;
      const segs = 16;
      const phiStart = Math.PI * 0.25;
      const phiEnd = -Math.PI * 0.5;
      for (let i = 0; i < segs; i++) {
        const p0 = phiStart + (i / segs) * (phiEnd - phiStart);
        const p1 = phiStart + ((i + 1) / segs) * (phiEnd - phiStart);
        for (const vTrack of [-MONO_TRACK_V, MONO_TRACK_V]) {
          const r = MONO_WEST_TURN_R + vTrack;
          const x0 = cLx + r * Math.cos(p0);
          const z0 = cLz + r * Math.sin(p0);
          const x1 = cLx + r * Math.cos(p1);
          const z1 = cLz + r * Math.sin(p1);
          const segLen = Math.hypot(x1 - x0, z1 - z0) + 0.16;
          const ry = Math.atan2(-(z1 - z0), x1 - x0);
          addBox(rootBake, steelMat, segLen, 1.25, 0.58, (x0 + x1) * 0.5, MONO_TRUSS_TOP_Y - 0.55, (z0 + z1) * 0.5, ry);
          addBox(rootBake, darkMat, segLen, 0.24, 0.28, (x0 + x1) * 0.5, MONO_RAIL_Y, (z0 + z1) * 0.5, ry);
        }
        if (i % 4 === 2) {
          const pm = (p0 + p1) * 0.5;
          const rx = cLx + MONO_WEST_TURN_R * Math.cos(pm);
          const rz = cLz + MONO_WEST_TURN_R * Math.sin(pm);
          const ry = Math.atan2(-Math.cos(pm), Math.sin(pm));
          addBox(rootBake, steelMat, 0.72, 1.1, 7.6, rx, MONO_TRUSS_TOP_Y - 0.55, rz, ry);
          addBox(rootBake, darkMat, 0.75, MONO_TRUSS_TOP_Y, 0.75, rx, MONO_TRUSS_TOP_Y * 0.5, rz);
          rec.colliders.push(localRotatedBoxToWorldOBB(cx, cz, 0, rx, rz, 0.55, 0.55, 16.5, -0.5));
        }
      }
      // Straight SW diagonal entry tail from block SW edge (-49.5) to turn start (-MONO_WEST_TURN_D)
      const diagLen = MONO_HALF_SPAN_U - MONO_WEST_TURN_D + 0.25;
      const diagMidU = (-MONO_HALF_SPAN_U + -MONO_WEST_TURN_D) * 0.5;
      const diagGroup = new THREE.Group();
      diagGroup.rotation.y = MONO_ROT_Y;
      for (const vTrack of [-MONO_TRACK_V, MONO_TRACK_V]) {
        addBox(diagGroup, steelMat, diagLen, 1.25, 0.58, diagMidU, MONO_TRUSS_TOP_Y - 0.55, vTrack);
        addBox(diagGroup, darkMat, diagLen, 0.24, 0.28, diagMidU, MONO_RAIL_Y, vTrack);
      }
      rootBake.add(diagGroup);
      // West straight exit stub connecting to (27, -28)
      const stubLen = Math.max(0.4, cLx + 35.0 + 0.2);
      const stubMidX = (-35.0 + cLx) * 0.5;
      for (const lz of [-MONO_TRACK_V, MONO_TRACK_V]) {
        addBox(rootBake, steelMat, stubLen, 1.25, 0.58, stubMidX, MONO_TRUSS_TOP_Y - 0.55, lz);
        addBox(rootBake, darkMat, stubLen, 0.24, 0.28, stubMidX, MONO_RAIL_Y, lz);
      }
    } else {
      // Straight E-W Westward Leg along bz = -28 (Track 0 south at +2.55, Track 1 north at -2.55)
      for (const lz of [-MONO_TRACK_V, MONO_TRACK_V]) {
        addBox(rootBake, steelMat, 70.06, 1.25, 0.58, 0, MONO_TRUSS_TOP_Y - 0.55, lz);
        addBox(rootBake, darkMat, 70.06, 0.24, 0.28, 0, MONO_RAIL_Y, lz);
      }
      // Cross ties every 10m
      for (let lx = -30; lx <= 30; lx += 10) {
        addBox(rootBake, steelMat, 0.45, 0.9, 5.8, lx, MONO_TRUSS_TOP_Y - 0.55, 0);
      }

      if (kind === 'river' || isRiverBlock(rec.bx, rec.bz)) {
        // Elevated Monorail River Bridge-Track Span: ZERO mid-channel piers, single heavy riverbank pier
        const isWest = rec.bx === RIVER_WEST_BX;
        const bankX = isWest ? -27.5 : 27.5;
        addBox(rootBake, mats.limestone, 3.6, 17.5, 9.6, bankX, 8.0, 0);
        addBox(rootBake, steelMat, 3.2, 2.0, 10.0, bankX, MONO_TRUSS_TOP_Y - 0.5, 0);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, 0, bankX, 0, 1.8, 4.8, 17.5, -1.0)
        );
        // Soaring steel overhead arch/truss chord spanning clear over the river
        const archSegs = 8;
        for (let i = 0; i < archSegs; i++) {
          const x0 = -35 + (i / archSegs) * 70;
          const x1 = -35 + ((i + 1) / archSegs) * 70;
          const u0 = isWest ? (x0 + 31) / 66 : (x0 - 31) / 66;
          const u1 = isWest ? (x1 + 31) / 66 : (x1 - 31) / 66;
          const y0 = MONO_TRUSS_TOP_Y + 0.6 + 6.2 * Math.max(0, 1 - u0 * u0);
          const y1 = MONO_TRUSS_TOP_Y + 0.6 + 6.2 * Math.max(0, 1 - u1 * u1);
          const len = Math.hypot(x1 - x0, y1 - y0) + 0.15;
          const rz = Math.atan2(y1 - y0, x1 - x0);
          for (const side of [-1, 1] as const) {
            addBox(rootBake, steelMat, len, 0.72, 0.58, (x0 + x1) * 0.5, (y0 + y1) * 0.5, side * 4.4, 0, rz);
            const ym = (y0 + y1) * 0.5;
            const hVert = Math.max(0.4, ym - MONO_TRUSS_TOP_Y);
            addBox(rootBake, darkMat, 0.22, hVert, 0.22, (x0 + x1) * 0.5, MONO_TRUSS_TOP_Y + hVert * 0.5, side * 4.4);
          }
          addBox(rootBake, steelMat, 0.42, 0.42, 8.8, (x0 + x1) * 0.5, (y0 + y1) * 0.5, 0);
        }
      } else if (isYellowMonorailWestStation(rec.bx, rec.bz)) {
        // Elevated E-W Dual-Platform Station (rotY = Math.PI => local +u = West, +v = North)
        const isTerminus = rec.bx === MONO_WEST_TERMINUS_BX;
        const stName = isTerminus
          ? 'Red Line Terminus · West End'
          : rec.bx === 0
          ? 'North Midtown Central'
          : `Westline ${rec.bx >= 0 ? `E${rec.bx}` : `W${Math.abs(rec.bx)}`}`;
        const platLen = MONO_PLAT_HALF_U * 2; // 35m
        const platW = MONO_PLAT_OUTER_V - MONO_PLAT_INNER_V; // 3.48m
        const platMidV = (MONO_PLAT_INNER_V + MONO_PLAT_OUTER_V) * 0.5; // 5.76m
        const stGroup = new THREE.Group();
        stGroup.rotation.y = Math.PI;
        const signMat = mats.createYellowLineSignMaterial(
          isTerminus ? 'WEST END · RED LINE' : stName.toUpperCase()
        );
        for (const sgn of [-1, 1] as const) {
          const pz = sgn * platMidV;
          addBox(stGroup, mats.sootConcrete, platLen, 0.42, platW, 0, MONO_FLOOR_Y - 0.21, pz);
          addBox(stGroup, brassMat, platLen, 0.06, 0.24, 0, MONO_FLOOR_Y + 0.03, sgn * (MONO_PLAT_INNER_V + 0.16));
          addBox(stGroup, darkMat, platLen, 1.05, 0.14, 0, MONO_FLOOR_Y + 0.52, sgn * MONO_PLAT_OUTER_V);
          // Canopy roof & ribs
          addBox(stGroup, steelMat, platLen + 0.6, 0.28, platW + 0.4, 0, MONO_FLOOR_Y + 3.85, pz);
          for (const ru of [-12, 0, 12]) {
            addBox(stGroup, darkMat, 0.26, 3.85, 0.26, ru, MONO_FLOOR_Y + 1.92, sgn * (MONO_PLAT_OUTER_V - 0.2));
          }
          // Glowing station sign
          const sign = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.78, 0.18), signMat);
          sign.position.set(0, MONO_FLOOR_Y + 3.25, sgn * (MONO_PLAT_OUTER_V - 0.18));
          stGroup.add(sign);
          // Street access staircase from lu = 17.5 -> 29.0 down to street (y = 0.14)
          const steps = 22;
          for (let i = 0; i < steps; i++) {
            const t = (i + 0.5) / steps;
            const su = MONO_PLAT_HALF_U + t * 11.5;
            const sy = THREE.MathUtils.lerp(MONO_FLOOR_Y, 0.14, t);
            addBox(stGroup, mats.limestone, 11.5 / steps + 0.06, 0.28, 2.6, su, sy - 0.14, pz);
          }
          rec.lightAnchors.push({
            worldPos: new THREE.Vector3(cx, MONO_FLOOR_Y + 3.4, cz - pz),
            color: 0xffd584,
            baseIntensity: 14,
            distance: 26,
            decay: 1.0,
            phase: rng() * Math.PI * 2,
            isUnderground: false,
            isMonorailLight: true,
          });
        }
        rootBake.add(stGroup);
        addPortalBentX(-26.0, 7.6);
        addPortalBentX(26.0, 7.6);

        const floors: RotatedFloorSlab[] = [
          { minU: -MONO_PLAT_HALF_U, maxU: MONO_PLAT_HALF_U, minV: -MONO_PLAT_OUTER_V, maxV: -MONO_PLAT_INNER_V, y: MONO_FLOOR_Y },
          { minU: -MONO_PLAT_HALF_U, maxU: MONO_PLAT_HALF_U, minV: MONO_PLAT_INNER_V, maxV: MONO_PLAT_OUTER_V, y: MONO_FLOOR_Y },
        ];
        const stairs: RotatedStairFlight[] = [
          { minU: MONO_PLAT_HALF_U, maxU: MONO_PLAT_HALF_U + 11.5, minV: -MONO_PLAT_OUTER_V, maxV: -MONO_PLAT_INNER_V, axis: 'u', dir: -1, yLow: 0.14, yHigh: MONO_FLOOR_Y },
          { minU: MONO_PLAT_HALF_U, maxU: MONO_PLAT_HALF_U + 11.5, minV: MONO_PLAT_INNER_V, maxV: MONO_PLAT_OUTER_V, axis: 'u', dir: -1, yLow: 0.14, yHigh: MONO_FLOOR_Y },
        ];
        rec.monorailStation = {
          worldX: cx,
          worldZ: cz,
          stationName: stName,
          stationIdx: isTerminus ? 14 : 7,
          rotY: Math.PI,
          platMinU: -MONO_PLAT_HALF_U,
          platMaxU: MONO_PLAT_HALF_U,
          nwPlatMinV: -MONO_PLAT_OUTER_V,
          nwPlatMaxV: -MONO_PLAT_INNER_V,
          sePlatMinV: MONO_PLAT_INNER_V,
          sePlatMaxV: MONO_PLAT_OUTER_V,
          floorY: MONO_FLOOR_Y,
          floors,
          stairs,
        };
      } else {
        addPortalBentX(-29.0);
        addPortalBentX(29.0);
      }
    }

    const monorailGroup = new THREE.Group();
    monorailGroup.name = 'yellow_monorail_west_group';
    const bakedParts = bakeGroupToParts(rootBake, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      monorailGroup.add(mesh);
    }
    rec.monorailGroup = monorailGroup;
    rec.surfaceGroup.add(monorailGroup);
    rec.boundingBox.max.y = Math.max(rec.boundingBox.max.y, 26);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 40);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 40);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 14);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 14);
  }

  function attachYellowMonorailViaduct(
    rec: CityBlockRecord,
    kind: CityBlockKind,
    rng: () => number
  ): void {
    rec.hasMonorail = true;
    if (isYellowMonorailTurnCorner(rec.bx, rec.bz) || isYellowMonorailWestLeg(rec.bx, rec.bz)) {
      attachWestOrTurnMonorailViaduct(rec, kind, rng);
      return;
    }
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const blockWorldU = (cx - cz) * Math.SQRT1_2;
    const staticCasters: StaticShadowCaster[] = [];
    const existingColliders = [...rec.colliders];

    const isOceanStubEnd = kind === 'ocean' && rec.bx === -2 && rec.bz === 2;
    const isHotelBlock = kind === 'hotel' && rec.bx >= 1;
    const hotelSide = isHotelBlock ? getHotelDetourSide(ctx.seed, rec.bx, rec.bz) : -1;

    if (isHotelBlock) {
      addHotelDetourGuideway(rec.surfaceGroup, staticCasters, cx, cz, hotelSide);
    } else {
      const prevHotel = isYellowMonorailHotel(ctx.seed, rec.bx - 1, rec.bz + 1);
      const nextHotel = isYellowMonorailHotel(ctx.seed, rec.bx + 1, rec.bz - 1);
      const uStart = isOceanStubEnd
        ? MONO_LOOP_JOIN_U - blockWorldU
        : prevHotel
          ? -MONO_HALF_SPAN_U + MONO_DETOUR_T1 - 0.02
          : -MONO_HALF_SPAN_U + 0.01;
      const uEnd = nextHotel
        ? MONO_HALF_SPAN_U - MONO_DETOUR_T1 + 0.02
        : MONO_HALF_SPAN_U - 0.01;
      addSharedMonorailGuideway(rec.surfaceGroup, staticCasters, cx, cz, uStart, uEnd);
    }

    const rootBakeGroup = new THREE.Group();
    const bakeGroup = new THREE.Group();
    bakeGroup.rotation.y = MONO_ROT_Y;
    rootBakeGroup.add(bakeGroup);
    const tmpGeos: THREE.BufferGeometry[] = [];

    if (isHotelBlock) {
      // Sidewalk-footed street portal bents on both street segments + corner cantilever sidewalk pier
      const streetSpecs =
        hotelSide < 0
          ? [
              ...MONO_DETOUR_STREET_BENT_OFFSETS.map((off) => ({ bx: -35.0, bz: off, yaw: Math.PI / 2 })),
              ...MONO_DETOUR_STREET_BENT_OFFSETS.map((off) => ({ bx: off, bz: -35.0, yaw: 0.0 })),
            ]
          : [
              ...MONO_DETOUR_STREET_BENT_OFFSETS.map((off) => ({ bx: -off, bz: 35.0, yaw: 0.0 })),
              ...MONO_DETOUR_STREET_BENT_OFFSETS.map((off) => ({ bx: 35.0, bz: -off, yaw: Math.PI / 2 })),
            ];
      for (let i = 0; i < streetSpecs.length; i++) {
        const sp = streetSpecs[i];
        addStreetSidewalkPortalBent(
          rootBakeGroup,
          tmpGeos,
          rec.colliders,
          existingColliders,
          staticCasters,
          cx,
          cz,
          sp.bx,
          sp.bz,
          sp.yaw
        );
      }
      addCornerSidewalkCantileverPier(
        rootBakeGroup,
        tmpGeos,
        rec.colliders,
        staticCasters,
        cx,
        cz,
        hotelSide
      );
    } else if (kind === 'garden') {
      const hasEW = Boolean(rec.romanGarden?.hasSubwayTracks);
      const centerU = hasEW ? 14.42 : 0.0;
      // Monumental classical marble pillar with riveted steel cross-trusses perched on top!
      addRomanGardenMarbleSupport(
        bakeGroup,
        tmpGeos,
        rec.colliders,
        rec.lightAnchors,
        staticCasters,
        cx,
        cz,
        centerU,
        -6.08,
        0.72,
        true
      );
      // Flanking rim marble pillars with steel truss brackets seated strictly inside the garden sidewalk rim
      for (const rawU of [-37.5, 37.5]) {
        let flankU = rawU;
        const [wx0, wz0] = localRotatedToWorldXZ(flankU, 0, cx, cz, MONO_ROT_Y);
        if (ctx.isPointInStreetcarClearance(wx0, wz0, 1.55)) {
          for (const candAbs of [36.8, 38.2]) {
            const candU = Math.sign(rawU) * candAbs;
            const [cwx, cwz] = localRotatedToWorldXZ(candU, 0, cx, cz, MONO_ROT_Y);
            if (!ctx.isPointInStreetcarClearance(cwx, cwz, 1.55)) {
              flankU = candU;
              break;
            }
          }
        }
        addRomanGardenMarbleSupport(
          bakeGroup,
          tmpGeos,
          rec.colliders,
          rec.lightAnchors,
          staticCasters,
          cx,
          cz,
          flankU,
          0.0,
          0.54,
          false
        );
      }
    } else if (kind === 'ocean') {
      if (isOceanStubEnd) {
        // Straight twin-track caisson bent on the ocean neck before curving into the 60m harbor loop
        addSteelAFrameBent(bakeGroup, tmpGeos, rec.colliders, existingColliders, staticCasters, cx, cz, 40.5, -4.5, true, true);
        addOceanTurnaroundLoop(bakeGroup, tmpGeos, rec.colliders, rec.lightAnchors, staticCasters, cx, cz, blockWorldU);
      } else {
        for (const bu of [-42.0, -14.0, 22.0]) {
          addSteelAFrameBent(bakeGroup, tmpGeos, rec.colliders, existingColliders, staticCasters, cx, cz, bu, -4.5, true, true);
        }
      }
    } else if (isYellowMonorailNorthLoop(rec.bx, rec.bz)) {
      // Elevated steel turnaround loop connecting Track 0 (-2.55) back onto Track 1 (+2.55)
      const loopR = 22.0;
      const loopSteelMat = mats.monorailSteel;
      const arcSegs = 16;
      for (let i = 0; i < arcSegs; i++) {
        const a0 = -Math.PI / 2 + (i / arcSegs) * Math.PI;
        const a1 = -Math.PI / 2 + ((i + 1) / arcSegs) * Math.PI;
        const am = (a0 + a1) * 0.5;
        const segLen = loopR * (Math.PI / arcSegs) + 0.15;
        const beam = new THREE.Mesh(
          new THREE.BoxGeometry(0.85, 1.35, segLen),
          loopSteelMat
        );
        beam.position.set(
          Math.cos(am) * loopR - 2.0,
          16.1,
          Math.sin(am) * loopR
        );
        beam.rotation.y = -am;
        bakeGroup.add(beam);
        tmpGeos.push(beam.geometry);
      }
      addSteelAFrameBent(bakeGroup, tmpGeos, rec.colliders, existingColliders, staticCasters, cx, cz, -24.0, 0.0, false, false);
      addSteelAFrameBent(bakeGroup, tmpGeos, rec.colliders, existingColliders, staticCasters, cx, cz, 14.0, 0.0, false, false);
    } else if ((kind === 'plaza' || kind === 'botanical' || kind === 'park') && isYellowMonorailStation(rec.bx, rec.bz)) {
      rec.monorailStation = attachElevatedPlazaStation(rec, rng, bakeGroup, tmpGeos, staticCasters);
      // Outer sidewalk A-frame bents flanking the plaza arches
      for (const bu of getStraightMonorailBentUs(kind, rec.bx, rec.bz)) {
        addSteelAFrameBent(bakeGroup, tmpGeos, rec.colliders, existingColliders, staticCasters, cx, cz, bu, 0.0, false, false);
      }
    } else {
      const bentUs = getStraightMonorailBentUs(kind, rec.bx, rec.bz);
      for (let i = 0; i < bentUs.length; i++) {
        addSteelAFrameBent(
          bakeGroup,
          tmpGeos,
          rec.colliders,
          existingColliders,
          staticCasters,
          cx,
          cz,
          bentUs[i],
          0.0,
          false,
          false
        );
      }
    }

    const monorailGroup = new THREE.Group();
    monorailGroup.name = 'yellow_monorail_group';
    const bakedParts = bakeGroupToParts(rootBakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      monorailGroup.add(mesh);
    }
    rec.monorailGroup = monorailGroup;
    rec.surfaceGroup.add(monorailGroup);

    // Shadow volume mesh + surface occluders for crisp moonlight & headlight shadows
    if (staticCasters.length > 0) {
      const sh = finalizeBlockShadowMesh(staticCasters, 54);
      rec.monorailShadowMesh = sh.mesh;
      rec.monorailShadowBounds = sh.bounds;
      if (!rec.surfaceOccluders) rec.surfaceOccluders = [];
      for (let i = 0; i < staticCasters.length; i++) {
        rec.surfaceOccluders.push(buildStaticOccluderRecord(staticCasters[i]));
      }
    }

    if (rec.monorailStation) {
      const stationLights: ConeLightData[] = [];
      for (const sgn of [-1, 1] as const) {
        const [wx, wz] = localRotatedToWorldXZ(0, sgn * 5.76, cx, cz, MONO_ROT_Y);
        const dv = -sgn * 0.39;
        const dir = new THREE.Vector3(dv * Math.SQRT1_2, -0.92, dv * Math.SQRT1_2).normalize();
        const innerAng = 0.58;
        const outerAng = 1.22;
        const cone: ConeLightData = {
          id: `${rec.key}_mono_st_${sgn < 0 ? 'nw' : 'se'}`,
          origin: new THREE.Vector3(wx, MONO_FLOOR_Y + 4.05, wz),
          direction: dir,
          cosInner: Math.cos(innerAng),
          cosOuter: Math.cos(outerAng),
          sinOuter: Math.sin(outerAng),
          range: 22,
          color: 0xffd584,
          intensity: 0.425,
          isUnderground: false,
          includeDynamicMonorail: true,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          rec.surfaceOccluders ?? [],
          cone,
          cone.range + 8,
          -1,
          -1,
          0.03
        );
        stationLights.push(cone);
      }
      rec.monorailStation.stationLights = stationLights;
    }

    // Ensure frustum culling & airships stay safely aware of the elevated viaduct / street detour / ocean loop
    const extSpan = isOceanStubEnd ? 50 : isHotelBlock ? 48 : 45;
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - extSpan);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + extSpan);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - extSpan);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + extSpan);
    rec.boundingBox.max.y = Math.max(rec.boundingBox.max.y, 22);
    if (isHotelBlock) {
      if (hotelSide < 0) {
        rec.skyObstacles.push(
          { minX: cx - 42, maxX: cx - 28, minZ: cz - 42, maxZ: cz + 42, minY: 10.5, maxY: 20.5 },
          { minX: cx - 42, maxX: cx + 42, minZ: cz - 42, maxZ: cz - 28, minY: 10.5, maxY: 20.5 }
        );
      } else {
        rec.skyObstacles.push(
          { minX: cx + 28, maxX: cx + 42, minZ: cz - 42, maxZ: cz + 42, minY: 10.5, maxY: 20.5 },
          { minX: cx - 42, maxX: cx + 42, minZ: cz + 28, maxZ: cz + 42, minY: 10.5, maxY: 20.5 }
        );
      }
    } else {
      rec.skyObstacles.push(
        localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, 0, 0, MONO_HALF_SPAN_U, 6.2, 20.5, 10.5)
      );
    }
    if (isOceanStubEnd) {
      rec.skyObstacles.push({
        minX: -182,
        maxX: -112,
        minZ: 112,
        maxZ: 182,
        minY: 10.5,
        maxY: 20.5,
      });
    }
  }

  return {
    attachYellowMonorailViaduct,
    addSharedMonorailGuideway,
  };
}
