import {
  CityBlockKind,
  GRID_STEP,
  MONO_HALF_SPAN_U,
  MONO_LOOP_ARC2_LEN,
  MONO_LOOP_CENTER_U,
  MONO_LOOP_FILLET_R,
  MONO_LOOP_JOIN_U,
  MONO_LOOP_LEN,
  MONO_LOOP_RADIUS,
  MONO_NORTH_LOOP_ALPHA,
  MONO_NORTH_LOOP_ARC1_LEN,
  MONO_NORTH_LOOP_ARC2_LEN,
  MONO_NORTH_LOOP_BX,
  MONO_NORTH_LOOP_CENTER_U,
  MONO_NORTH_LOOP_FILLET_R,
  MONO_NORTH_LOOP_JOIN_U,
  MONO_NORTH_LOOP_LEN,
  MONO_NORTH_LOOP_RADIUS,
  MONO_TRACK_V,
  MONO_UNION_Q,
  MonoTrackPoint,
  classifyBlockKind,
  getHotelRotSteps,
  isYellowMonorailBlock,
  isYellowMonorailStation,
  localRotatedToWorldXZ,
} from './shared';

export const MONO_DETOUR_R1 = 20.0;
export const MONO_DETOUR_R2 = 18.0;
export const MONO_DETOUR_T1 = MONO_DETOUR_R1 * (Math.SQRT2 - 1); // 8.284271247461902m
export const MONO_DETOUR_T2 = MONO_DETOUR_R2; // 18.0m
export const MONO_DETOUR_STRAIGHT_LEN = GRID_STEP - MONO_DETOUR_T1 - MONO_DETOUR_T2; // 43.7157287525381m
export const MONO_DETOUR_TOTAL_LEN =
  2 * MONO_DETOUR_STRAIGHT_LEN + (MONO_DETOUR_R1 + MONO_DETOUR_R2) * (Math.PI * 0.5); // 147.12171792328228m
export const MONO_DETOUR_STRAIGHT_SPAN = 2 * (MONO_HALF_SPAN_U + MONO_DETOUR_T1); // 115.56349186104046m
export const MONO_DETOUR_EXTRA_LEN = MONO_DETOUR_TOTAL_LEN - MONO_DETOUR_STRAIGHT_SPAN; // 31.55822606224182m

export const MONO_STRAIGHT_OUTER_BENT_U = 33.0;
export const MONO_DETOUR_STREET_BENT_OFFSETS = [-17.0, 5.0, 22.5] as const;
export const MONO_DETOUR_PORTAL_FOOT_LAT = 7.35; // Places both feet 1.35m onto sidewalks outside 12m roadway
export const MONO_DETOUR_CORNER_PIER_COORD = 25.49; // -29.73 + 6.0 / sqrt(2) on hotel NW/SE corner sidewalk

export interface DetourLocalPoint {
  lx: number;
  lz: number;
  tx: number;
  tz: number;
  curvature: number;
}

interface HotelDetourBlockInfo {
  k: number;
  cx: number;
  cz: number;
  side: -1 | 1;
  qStart: number;
  qEnd: number;
  uStart: number;
  uEnd: number;
  cumHotelsBefore: number;
}

interface MonoTrackLayout {
  seed: number;
  maxKComputed: number;
  cumHotels: number[]; // cumHotels[k] = count of hotel blocks with block index j < k
  detours: HotelDetourBlockInfo[];
}

const layoutCache = new Map<number, MonoTrackLayout>();
let activeMonoTrackSeed = 193408;

export function setActiveMonoTrackSeed(seed: number): void {
  activeMonoTrackSeed = seed;
}

export function getActiveMonoTrackSeed(): number {
  return activeMonoTrackSeed;
}

export function isYellowMonorailHotel(seed: number, bx: number, bz: number): boolean {
  return bx === -bz && bx >= 1 && classifyBlockKind(seed, bx, bz) === 'hotel';
}

export function getHotelDetourSide(seed: number, bx: number, bz: number): -1 | 1 {
  const rotSteps = getHotelRotSteps(seed, bx, bz);
  return rotSteps === 0 || rotSteps === 1 ? -1 : 1;
}

function evalDetourNW(
  vTrack: number,
  segIdx: 0 | 1 | 2 | 3 | 4,
  t: number,
  out: DetourLocalPoint
): void {
  const r1 = MONO_DETOUR_R1 + vTrack;
  const r2 = MONO_DETOUR_R2 - vTrack;
  if (segIdx === 0) {
    const alpha = t * (Math.PI * 0.25);
    const phi = Math.PI * 0.25 - alpha;
    const c1x = -35 - MONO_DETOUR_R1;
    const c1z = 35 - MONO_DETOUR_T1;
    out.lx = c1x + r1 * Math.cos(phi);
    out.lz = c1z + r1 * Math.sin(phi);
    out.tx = Math.sin(phi);
    out.tz = -Math.cos(phi);
    out.curvature = 1 / r1;
  } else if (segIdx === 1) {
    out.lx = -35 + vTrack;
    out.lz = 35 - MONO_DETOUR_T1 - t * MONO_DETOUR_STRAIGHT_LEN;
    out.tx = 0;
    out.tz = -1;
    out.curvature = 0;
  } else if (segIdx === 2) {
    const beta = t * (Math.PI * 0.5);
    const c2x = -35 + MONO_DETOUR_R2;
    const c2z = -35 + MONO_DETOUR_R2;
    out.lx = c2x - r2 * Math.cos(beta);
    out.lz = c2z - r2 * Math.sin(beta);
    out.tx = Math.sin(beta);
    out.tz = -Math.cos(beta);
    out.curvature = -1 / r2;
  } else if (segIdx === 3) {
    out.lx = -35 + MONO_DETOUR_T2 + t * MONO_DETOUR_STRAIGHT_LEN;
    out.lz = -35 + vTrack;
    out.tx = 1;
    out.tz = 0;
    out.curvature = 0;
  } else {
    const gamma = t * (Math.PI * 0.25);
    const psi = Math.PI * 0.5 - gamma;
    const c3x = 35 - MONO_DETOUR_T1;
    const c3z = -35 - MONO_DETOUR_R1;
    out.lx = c3x + r1 * Math.cos(psi);
    out.lz = c3z + r1 * Math.sin(psi);
    out.tx = Math.sin(psi);
    out.tz = -Math.cos(psi);
    out.curvature = 1 / r1;
  }
}

export function evalHotelDetourAtSegParam(
  side: -1 | 1,
  vTrack: number,
  segIdx: 0 | 1 | 2 | 3 | 4,
  t: number,
  out: DetourLocalPoint = { lx: 0, lz: 0, tx: 0, tz: 0, curvature: 0 }
): DetourLocalPoint {
  if (side < 0) {
    evalDetourNW(vTrack, segIdx, t, out);
  } else {
    evalDetourNW(-vTrack, segIdx, t, out);
    const lx0 = out.lx;
    const lz0 = out.lz;
    const tx0 = out.tx;
    const tz0 = out.tz;
    out.lx = -lz0;
    out.lz = -lx0;
    out.tx = -tz0;
    out.tz = -tx0;
    out.curvature = -out.curvature;
  }
  return out;
}

export function evalHotelDetourLocal(
  side: -1 | 1,
  vTrack: number,
  s: number,
  out: DetourLocalPoint = { lx: 0, lz: 0, tx: 0, tz: 0, curvature: 0 }
): DetourLocalPoint {
  const vEff = side < 0 ? vTrack : -vTrack;
  const r1 = MONO_DETOUR_R1 + vEff;
  const r2 = MONO_DETOUR_R2 - vEff;
  const l1 = r1 * (Math.PI * 0.25);
  const l2 = MONO_DETOUR_STRAIGHT_LEN;
  const l3 = r2 * (Math.PI * 0.5);
  const l4 = MONO_DETOUR_STRAIGHT_LEN;
  const l5 = l1;

  const s1End = l1;
  const s2End = s1End + l2;
  const s3End = s2End + l3;
  const s4End = s3End + l4;

  let segIdx: 0 | 1 | 2 | 3 | 4;
  let t: number;
  if (s <= s1End) {
    segIdx = 0;
    t = Math.max(0, Math.min(1, s / l1));
  } else if (s <= s2End) {
    segIdx = 1;
    t = (s - s1End) / l2;
  } else if (s <= s3End) {
    segIdx = 2;
    t = (s - s2End) / l3;
  } else if (s <= s4End) {
    segIdx = 3;
    t = (s - s3End) / l4;
  } else {
    segIdx = 4;
    t = Math.max(0, Math.min(1, (s - s4End) / l5));
  }

  return evalHotelDetourAtSegParam(side, vTrack, segIdx, t, out);
}

function getMonoLayout(seed: number): MonoTrackLayout {
  let layout = layoutCache.get(seed);
  if (!layout) {
    if (layoutCache.size >= 8) {
      const firstKey = layoutCache.keys().next().value;
      if (firstKey !== undefined) layoutCache.delete(firstKey);
    }
    layout = {
      seed,
      maxKComputed: -1,
      cumHotels: [],
      detours: [],
    };
    layoutCache.set(seed, layout);
  }
  return layout;
}

function ensureMonoLayoutToBlock(layout: MonoTrackLayout, targetMaxK: number): void {
  const maxK = Math.max(0, targetMaxK);
  if (maxK <= layout.maxKComputed) return;
  let hotelsBefore =
    layout.maxKComputed >= 0
      ? layout.cumHotels[layout.maxKComputed] +
        (isYellowMonorailHotel(layout.seed, layout.maxKComputed, -layout.maxKComputed) ? 1 : 0)
      : 0;

  for (let k = layout.maxKComputed + 1; k <= maxK; k++) {
    layout.cumHotels[k] = hotelsBefore;
    if (isYellowMonorailHotel(layout.seed, k, -k)) {
      const uBlock = k * 2 * MONO_HALF_SPAN_U;
      const uStart = uBlock - MONO_HALF_SPAN_U - MONO_DETOUR_T1;
      const uEnd = uBlock + MONO_HALF_SPAN_U + MONO_DETOUR_T1;
      const qStart = MONO_UNION_Q + uStart + hotelsBefore * MONO_DETOUR_EXTRA_LEN;
      const qEnd = qStart + MONO_DETOUR_TOTAL_LEN;
      layout.detours.push({
        k,
        cx: k * GRID_STEP,
        cz: -k * GRID_STEP,
        side: getHotelDetourSide(layout.seed, k, -k),
        qStart,
        qEnd,
        uStart,
        uEnd,
        cumHotelsBefore: hotelsBefore,
      });
      hotelsBefore++;
    }
    layout.maxKComputed = k;
  }
}

export function getMonoStationQ(
  stationIdx: number,
  seed: number = activeMonoTrackSeed
): number {
  if (stationIdx <= 0) return MONO_UNION_Q;
  const layout = getMonoLayout(seed);
  const blockK = stationIdx * 4;
  ensureMonoLayoutToBlock(layout, blockK);
  return (
    MONO_UNION_Q +
    stationIdx * (MONO_HALF_SPAN_U * 8) +
    layout.cumHotels[blockK] * MONO_DETOUR_EXTRA_LEN
  );
}

export function findNearestMonoStationByQ(
  absQ: number,
  seed: number = activeMonoTrackSeed
): { stationIdx: number; stationQ: number } {
  const spacing = MONO_HALF_SPAN_U * 8;
  let g = Math.max(0, Math.round((absQ - MONO_UNION_Q) / spacing));
  let bestQ = getMonoStationQ(g, seed);
  let bestDiff = Math.abs(absQ - bestQ);

  while (g > 0) {
    const prevQ = getMonoStationQ(g - 1, seed);
    const prevDiff = Math.abs(absQ - prevQ);
    if (prevDiff < bestDiff) {
      g--;
      bestQ = prevQ;
      bestDiff = prevDiff;
    } else {
      break;
    }
  }
  while (true) {
    const nextQ = getMonoStationQ(g + 1, seed);
    const nextDiff = Math.abs(absQ - nextQ);
    if (nextDiff < bestDiff) {
      g++;
      bestQ = nextQ;
      bestDiff = nextDiff;
    } else {
      break;
    }
  }
  return { stationIdx: g, stationQ: bestQ };
}

function findDetourIndexAtOrBefore(
  detours: HotelDetourBlockInfo[],
  absQ: number
): number {
  let lo = 0;
  let hi = detours.length - 1;
  let res = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (detours[mid].qStart <= absQ) {
      res = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return res;
}

export function isQNearMonoDetour(
  absQ: number,
  pad: number,
  seed: number = activeMonoTrackSeed
): boolean {
  if (absQ <= MONO_UNION_Q - pad) return false;
  const layout = getMonoLayout(seed);
  const estK = Math.max(0, Math.ceil((absQ + pad - MONO_UNION_Q) / (2 * MONO_HALF_SPAN_U)) + 4);
  ensureMonoLayoutToBlock(layout, estK);
  const detours = layout.detours;
  if (detours.length === 0) return false;
  const idx = findDetourIndexAtOrBefore(detours, absQ + pad);
  if (idx < 0) return false;
  const d = detours[idx];
  return absQ >= d.qStart - pad && absQ <= d.qEnd + pad;
}

export interface MonoDetourInterval {
  k: number;
  qStart: number;
  qEnd: number;
}

const EMPTY_DETOURS: readonly MonoDetourInterval[] = [];

export function getMonoDetoursInLeg(
  legIdx: number,
  seed: number = activeMonoTrackSeed
): readonly MonoDetourInterval[] {
  if (legIdx < 0) return EMPTY_DETOURS;
  const layout = getMonoLayout(seed);
  const startK = legIdx * 4;
  const endK = (legIdx + 1) * 4;
  ensureMonoLayoutToBlock(layout, endK);
  if (layout.cumHotels[endK] === layout.cumHotels[startK]) {
    return EMPTY_DETOURS;
  }
  const out: MonoDetourInterval[] = [];
  for (let i = 0; i < layout.detours.length; i++) {
    const d = layout.detours[i];
    if (d.k > startK && d.k < endK) {
      out.push({ k: d.k, qStart: d.qStart, qEnd: d.qEnd });
    }
  }
  return out;
}

const _detourScratch: DetourLocalPoint = { lx: 0, lz: 0, tx: 0, tz: 0, curvature: 0 };

/**
 * Evaluates exact C1-continuous world position, tangent, (u, v) track coordinates,
 * and signed curvature along the NE country-boundary turnaround loop on block (29, -29).
 * s = 0 enters from Track 0 (v = -MONO_TRACK_V, tu = +1) at u = MONO_NORTH_LOOP_JOIN_U;
 * s = MONO_NORTH_LOOP_LEN exits onto Track 1 (v = +MONO_TRACK_V, tu = -1) at u = MONO_NORTH_LOOP_JOIN_U.
 */
export function evalMonoNorthLoopPoint(
  s: number,
  out: MonoTrackPoint = {
    x: 0,
    z: 0,
    tx: 0,
    tz: 0,
    u: 0,
    v: 0,
    tu: 0,
    tv: 0,
    curvature: 0,
  }
): MonoTrackPoint {
  const arc1 = MONO_NORTH_LOOP_ARC1_LEN;
  const arc2 = MONO_NORTH_LOOP_ARC2_LEN;
  const total = MONO_NORTH_LOOP_LEN;
  const sClamped = Math.max(0, Math.min(total, s));

  let u: number;
  let v: number;
  let tu: number;
  let tv: number;
  let curvature: number;

  if (sClamped < arc1) {
    const theta = sClamped / MONO_NORTH_LOOP_FILLET_R;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    u = MONO_NORTH_LOOP_JOIN_U + MONO_NORTH_LOOP_FILLET_R * sinT;
    v = -(MONO_TRACK_V + MONO_NORTH_LOOP_FILLET_R) + MONO_NORTH_LOOP_FILLET_R * cosT;
    tu = cosT;
    tv = -sinT;
    curvature = -1 / MONO_NORTH_LOOP_FILLET_R;
  } else if (sClamped <= arc1 + arc2) {
    const phi = -Math.PI * 0.5 - MONO_NORTH_LOOP_ALPHA + (sClamped - arc1) / MONO_NORTH_LOOP_RADIUS;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    u = MONO_NORTH_LOOP_CENTER_U + MONO_NORTH_LOOP_RADIUS * cosP;
    v = MONO_NORTH_LOOP_RADIUS * sinP;
    tu = -sinP;
    tv = cosP;
    curvature = 1 / MONO_NORTH_LOOP_RADIUS;
  } else {
    const beta = (total - sClamped) / MONO_NORTH_LOOP_FILLET_R;
    const cosB = Math.cos(beta);
    const sinB = Math.sin(beta);
    u = MONO_NORTH_LOOP_JOIN_U + MONO_NORTH_LOOP_FILLET_R * sinB;
    v = MONO_TRACK_V + MONO_NORTH_LOOP_FILLET_R - MONO_NORTH_LOOP_FILLET_R * cosB;
    tu = -cosB;
    tv = -sinB;
    curvature = -1 / MONO_NORTH_LOOP_FILLET_R;
  }

  out.u = u;
  out.v = v;
  out.tu = tu;
  out.tv = tv;
  out.curvature = curvature;
  out.x = (u + v) * Math.SQRT1_2;
  out.z = (-u + v) * Math.SQRT1_2;
  out.tx = (tu + tv) * Math.SQRT1_2;
  out.tz = (-tu + tv) * Math.SQRT1_2;
  return out;
}

export function getMonoNorthLoopStartQ(seed: number = activeMonoTrackSeed): number {
  const layout = getMonoLayout(seed);
  ensureMonoLayoutToBlock(layout, MONO_NORTH_LOOP_BX);
  return (
    MONO_UNION_Q +
    MONO_NORTH_LOOP_JOIN_U +
    layout.cumHotels[MONO_NORTH_LOOP_BX] * MONO_DETOUR_EXTRA_LEN
  );
}

export function getMonoFullCycleLen(seed: number = activeMonoTrackSeed): number {
  return 2 * getMonoNorthLoopStartQ(seed) + MONO_NORTH_LOOP_LEN;
}

/**
 * Evaluates exact C1-continuous world position, tangent, (u,v) track coordinates,
 * and signed curvature along the continuous Yellow Line (Inbound SE -> Ocean Loop -> Outbound NE -> Country North Loop),
 * smoothly curving around hotel blocks overtop of the surrounding streets.
 */
export function evalMonoTrackPoint(
  qRaw: number,
  out: MonoTrackPoint = {
    x: 0,
    z: 0,
    tx: 0,
    tz: 0,
    u: 0,
    v: 0,
    tu: 0,
    tv: 0,
    curvature: 0,
  },
  seed: number = activeMonoTrackSeed
): MonoTrackPoint {
  const qNorthJoin = getMonoNorthLoopStartQ(seed);
  const fullCycle = 2 * qNorthJoin + MONO_NORTH_LOOP_LEN;
  // Wrap q periodically onto [-qNorthJoin, qNorthJoin + MONO_NORTH_LOOP_LEN)
  let q = qRaw;
  if (q >= qNorthJoin + MONO_NORTH_LOOP_LEN || q < -qNorthJoin) {
    q = ((((q + qNorthJoin) % fullCycle) + fullCycle) % fullCycle) - qNorthJoin;
  }
  if (q >= qNorthJoin) {
    return evalMonoNorthLoopPoint(q - qNorthJoin, out);
  }

  const halfLoop = MONO_LOOP_LEN * 0.5;
  const halfArc2 = MONO_LOOP_ARC2_LEN * 0.5;

  if (Math.abs(q) < halfLoop) {
    let u: number;
    let v: number;
    let tu: number;
    let tv: number;
    let curvature: number;

    if (q < -halfArc2) {
      const s = q + halfLoop;
      const theta = s / MONO_LOOP_FILLET_R;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      u = MONO_LOOP_JOIN_U - MONO_LOOP_FILLET_R * sinT;
      v = MONO_TRACK_V + MONO_LOOP_FILLET_R - MONO_LOOP_FILLET_R * cosT;
      tu = -cosT;
      tv = sinT;
      curvature = 1 / MONO_LOOP_FILLET_R;
    } else if (q <= halfArc2) {
      const phi = Math.PI + q / MONO_LOOP_RADIUS;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);
      u = MONO_LOOP_CENTER_U + MONO_LOOP_RADIUS * cosP;
      v = MONO_LOOP_RADIUS * sinP;
      tu = -sinP;
      tv = cosP;
      curvature = -1 / MONO_LOOP_RADIUS;
    } else {
      const beta = (halfLoop - q) / MONO_LOOP_FILLET_R;
      const cosB = Math.cos(beta);
      const sinB = Math.sin(beta);
      u = MONO_LOOP_JOIN_U - MONO_LOOP_FILLET_R * sinB;
      v = -(MONO_TRACK_V + MONO_LOOP_FILLET_R) + MONO_LOOP_FILLET_R * cosB;
      tu = cosB;
      tv = sinB;
      curvature = 1 / MONO_LOOP_FILLET_R;
    }

    out.u = u;
    out.v = v;
    out.tu = tu;
    out.tv = tv;
    out.curvature = curvature;
    out.x = (u + v) * Math.SQRT1_2;
    out.z = (-u + v) * Math.SQRT1_2;
    out.tx = (tu + tv) * Math.SQRT1_2;
    out.tz = (-tu + tv) * Math.SQRT1_2;
    return out;
  }

  const absQ = Math.abs(q);
  const isOutbound = q >= 0;
  const vTrack = isOutbound ? -MONO_TRACK_V : MONO_TRACK_V;

  if (absQ <= MONO_UNION_Q) {
    const u = MONO_LOOP_JOIN_U + (absQ - halfLoop);
    const tu = isOutbound ? 1 : -1;
    out.u = u;
    out.v = vTrack;
    out.tu = tu;
    out.tv = 0;
    out.curvature = 0;
    out.x = (u + vTrack) * Math.SQRT1_2;
    out.z = (-u + vTrack) * Math.SQRT1_2;
    out.tx = tu * Math.SQRT1_2;
    out.tz = -tu * Math.SQRT1_2;
    return out;
  }

  const layout = getMonoLayout(seed);
  const estK = Math.max(0, Math.ceil((absQ - MONO_UNION_Q) / (2 * MONO_HALF_SPAN_U)) + 4);
  ensureMonoLayoutToBlock(layout, estK);

  const detours = layout.detours;
  const idx = findDetourIndexAtOrBefore(detours, absQ);
  const d = idx >= 0 ? detours[idx] : undefined;

  if (d && absQ < d.qEnd) {
    const pt = evalHotelDetourLocal(d.side, vTrack, absQ - d.qStart, _detourScratch);
    const x = d.cx + pt.lx;
    const z = d.cz + pt.lz;
    const dir = isOutbound ? 1 : -1;
    const tx = pt.tx * dir;
    const tz = pt.tz * dir;
    out.x = x;
    out.z = z;
    out.tx = tx;
    out.tz = tz;
    out.curvature = pt.curvature * dir;
    out.u = (x - z) * Math.SQRT1_2;
    out.v = (x + z) * Math.SQRT1_2;
    out.tu = (tx - tz) * Math.SQRT1_2;
    out.tv = (tx + tz) * Math.SQRT1_2;
    return out;
  }

  const hotelsPassed = d ? d.cumHotelsBefore + 1 : 0;
  const u = absQ - MONO_UNION_Q - hotelsPassed * MONO_DETOUR_EXTRA_LEN;
  const tu = isOutbound ? 1 : -1;
  out.u = u;
  out.v = vTrack;
  out.tu = tu;
  out.tv = 0;
  out.curvature = 0;
  out.x = (u + vTrack) * Math.SQRT1_2;
  out.z = (-u + vTrack) * Math.SQRT1_2;
  out.tx = tu * Math.SQRT1_2;
  out.tz = -tu * Math.SQRT1_2;
  return out;
}

export function getStraightMonorailBentUs(
  kind: CityBlockKind,
  bx: number,
  bz: number
): number[] {
  if (!isYellowMonorailBlock(bx, bz)) return [];
  if (kind === 'union' || kind === 'ocean' || kind === 'garden' || kind === 'hotel') {
    return [];
  }
  if (kind === 'botanical') {
    return bx === 2 ? [-36.5, -6.0, 33.5] : [-33.5, 6.0, 36.5];
  }
  if (kind === 'plaza' || kind === 'park') {
    return isYellowMonorailStation(bx, bz)
      ? [-MONO_STRAIGHT_OUTER_BENT_U, MONO_STRAIGHT_OUTER_BENT_U]
      : [-MONO_STRAIGHT_OUTER_BENT_U, -16.5, 16.5, MONO_STRAIGHT_OUTER_BENT_U];
  }
  if (kind === 'river') {
    return [-MONO_STRAIGHT_OUTER_BENT_U, MONO_STRAIGHT_OUTER_BENT_U];
  }
  if (kind === 'storefront' || kind === 'brownstone') {
    return [-MONO_STRAIGHT_OUTER_BENT_U, 0.0, MONO_STRAIGHT_OUTER_BENT_U];
  }
  return [-MONO_STRAIGHT_OUTER_BENT_U, -14.0, 14.0, MONO_STRAIGHT_OUTER_BENT_U];
}

export function getHotelDetourFeetWorldXZ(
  seed: number,
  bx: number,
  bz: number
): Array<[number, number]> {
  if (!isYellowMonorailHotel(seed, bx, bz)) return [];
  const side = getHotelDetourSide(seed, bx, bz);
  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const out: Array<[number, number]> = [];
  const lat = MONO_DETOUR_PORTAL_FOOT_LAT;
  if (side < 0) {
    // NW detour: West street (x = cx - 35) and North street (z = cz - 35)
    for (const off of MONO_DETOUR_STREET_BENT_OFFSETS) {
      out.push([cx - 35 - lat, cz + off], [cx - 35 + lat, cz + off]);
      out.push([cx + off, cz - 35 - lat], [cx + off, cz - 35 + lat]);
    }
    out.push([cx - MONO_DETOUR_CORNER_PIER_COORD, cz - MONO_DETOUR_CORNER_PIER_COORD]);
  } else {
    // SE detour: South street (z = cz + 35) and East street (x = cx + 35)
    for (const off of MONO_DETOUR_STREET_BENT_OFFSETS) {
      out.push([cx - off, cz + 35 - lat], [cx - off, cz + 35 + lat]);
      out.push([cx + 35 - lat, cz - off], [cx + 35 + lat, cz - off]);
    }
    out.push([cx + MONO_DETOUR_CORNER_PIER_COORD, cz + MONO_DETOUR_CORNER_PIER_COORD]);
  }
  return out;
}

const MONO_ROT_Y_VAL = Math.PI / 4;

export function isNearMonorailColumnFoot(
  seed: number,
  wx: number,
  wz: number,
  pad: number
): boolean {
  const bx = Math.round(wx / GRID_STEP);
  const bz = Math.round(wz / GRID_STEP);
  const padSq = pad * pad;

  const checkBlock = (tbx: number, tbz: number): boolean => {
    if (!isYellowMonorailBlock(tbx, tbz)) return false;
    const bcx = tbx * GRID_STEP;
    const bcz = tbz * GRID_STEP;
    const kind = classifyBlockKind(seed, tbx, tbz);

    if (kind === 'hotel') {
      const feet = getHotelDetourFeetWorldXZ(seed, tbx, tbz);
      for (let i = 0; i < feet.length; i++) {
        const dx = wx - feet[i][0];
        const dz = wz - feet[i][1];
        if (dx * dx + dz * dz < padSq) return true;
      }
      return false;
    }

    if (kind === 'garden') {
      for (const u of [-37.5, 37.5]) {
        const [fx, fz] = localRotatedToWorldXZ(u, 0, bcx, bcz, MONO_ROT_Y_VAL);
        const dx = wx - fx;
        const dz = wz - fz;
        if (dx * dx + dz * dz < padSq) return true;
      }
      return false;
    }

    const bentUs = getStraightMonorailBentUs(kind, tbx, tbz);
    for (let i = 0; i < bentUs.length; i++) {
      for (const v of [-6.25, 6.25]) {
        const [fx, fz] = localRotatedToWorldXZ(bentUs[i], v, bcx, bcz, MONO_ROT_Y_VAL);
        const dx = wx - fx;
        const dz = wz - fz;
        if (dx * dx + dz * dz < padSq) return true;
      }
    }
    return false;
  };

  for (let ox = -1; ox <= 1; ox++) {
    for (let oz = -1; oz <= 1; oz++) {
      if (checkBlock(bx + ox, bz + oz)) return true;
    }
  }
  return false;
}
