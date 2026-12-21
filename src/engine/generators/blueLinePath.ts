import { GRID_STEP } from './shared';

export const BLUE_FLOOR_Y = -23.5;
export const BLUE_MEZZ_Y = -19.2;
export const BLUE_CEIL_Y = -18.8;
export const BLUE_UNION_CENTER_Z = -24.0;
export const BLUE_UNION_RADIUS = 28.0;
export const BLUE_UNION_ARC_HALF_S = BLUE_UNION_RADIUS * (Math.PI / 3); // 29.3215m (θ ∈ [-60°, +60°])
export const BLUE_ISLAND_HALF_SEP = 5.2; // Center island spans v ∈ [-3.75, +3.75]
export const BLUE_TUNNEL_HALF_SEP = 2.7; // Side platforms span |v| ∈ [4.15, 8.5]
export const BLUE_PLAT_HALF_U = 24.0;

export type BlueStationStyle = 'union_curved' | 'island' | 'side';

export interface BlueStationSpec {
  id: string;
  idx: number; // 0 = NE-8 terminus ... 8 = Union ... 16 = NW-8 terminus
  bx: number;
  bz: number;
  cx: number;
  cz: number;
  name: string;
  style: BlueStationStyle;
  sCenter: number;
  headingRad: number; // rotY such that local +u = (dirX, dirZ) and local +v = (-dirZ, dirX)
  dirX: number;
  dirZ: number;
}

export interface BlueCenterPose {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number; // (-tz, tx): points inner/north at Union (+v side, Track 0)
  nz: number;
  halfSep: number;
  curvature: number;
}

export interface BlueTrackPose {
  x: number;
  z: number;
  tx: number; // tangent in +s direction (NE -> Union -> NW)
  tz: number;
  fwdX: number; // tangent in train travel direction (Track 0: +s, Track 1: -s)
  fwdZ: number;
  nx: number; // normal pointing toward Track 0 (+v side)
  nz: number;
  halfSep: number;
}

interface RawStationDef {
  id: string;
  bx: number;
  bz: number;
  name: string;
  style: BlueStationStyle;
  angleJitterDeg: number;
}

// Ordered from NE Terminus (+sMin) -> Union (0) -> NW Terminus (+sMax)
const RAW_STATIONS: readonly RawStationDef[] = [
  // NE Arm (8 stations, ~30° NE wedge between Yellow +45° and North)
  { id: 'ne_8', bx: 20, bz: -34, name: 'NE Ridge Terminus', style: 'side', angleJitterDeg: -4 },
  { id: 'ne_7', bx: 18, bz: -30, name: 'Cedarwood', style: 'island', angleJitterDeg: 5 },
  { id: 'ne_6', bx: 16, bz: -24, name: 'Midtown East', style: 'side', angleJitterDeg: -5 },
  { id: 'ne_5', bx: 12, bz: -20, name: 'Beacon Hill', style: 'island', angleJitterDeg: 4 },
  { id: 'ne_4', bx: 10, bz: -16, name: 'Gilded Market', style: 'island', angleJitterDeg: -4 },
  { id: 'ne_3', bx: 8, bz: -12, name: 'Eastspire Plaza', style: 'side', angleJitterDeg: 5 },
  { id: 'ne_2', bx: 4, bz: -8, name: 'Linden Arcade', style: 'island', angleJitterDeg: -4 },
  { id: 'ne_1', bx: 2, bz: -4, name: 'Avenue of Arches', style: 'side', angleJitterDeg: 4 },
  // Union Station Curved Vault
  { id: 'union', bx: 0, bz: 0, name: 'Union Station', style: 'union_curved', angleJitterDeg: 0 },
  // NW Arm (8 stations, ~30° NW wedge between North and Red -45°; skips river bx in {-5, -4})
  { id: 'nw_1', bx: -2, bz: -4, name: 'Northgate Terrace', style: 'island', angleJitterDeg: -4 },
  { id: 'nw_2', bx: -6, bz: -8, name: 'Westbank Crossing', style: 'side', angleJitterDeg: 5 },
  { id: 'nw_3', bx: -8, bz: -12, name: 'Clockwork Heights', style: 'island', angleJitterDeg: -5 },
  { id: 'nw_4', bx: -10, bz: -16, name: 'Foundry Square', style: 'side', angleJitterDeg: 4 },
  { id: 'nw_5', bx: -12, bz: -20, name: 'Observatory Row', style: 'side', angleJitterDeg: -4 },
  { id: 'nw_6', bx: -14, bz: -24, name: 'Midtown West', style: 'island', angleJitterDeg: 5 },
  { id: 'nw_7', bx: -18, bz: -30, name: 'Alderbrook', style: 'side', angleJitterDeg: -4 },
  { id: 'nw_8', bx: -20, bz: -34, name: 'NW Highlands Terminus', style: 'island', angleJitterDeg: 3 },
];

const SAMPLE_DS = 2.0;
const TAIL_LEN = 120.0;
const STRAIGHT_HALF_LEN = 25.0;
const UNION_INDEX = 8;

interface CenterSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  curv: number;
}

function appendHermite(
  pts: Array<{ x: number; z: number }>,
  x0: number,
  z0: number,
  t0x: number,
  t0z: number,
  x1: number,
  z1: number,
  t1x: number,
  t1z: number,
  steps: number
): void {
  const chord = Math.hypot(x1 - x0, z1 - z0);
  const scale = chord * 0.38;
  const m0x = t0x * scale;
  const m0z = t0z * scale;
  const m1x = t1x * scale;
  const m1z = t1z * scale;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    pts.push({
      x: h00 * x0 + h10 * m0x + h01 * x1 + h11 * m1x,
      z: h00 * z0 + h10 * m0z + h01 * z1 + h11 * m1z,
    });
  }
}

function appendLine(
  pts: Array<{ x: number; z: number }>,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  steps: number
): void {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    pts.push({
      x: x0 + (x1 - x0) * t,
      z: z0 + (z1 - z0) * t,
    });
  }
}

function buildBlueLineData() {
  // Compute station directions (along +s: NE -> Union -> NW)
  const stCoords = RAW_STATIONS.map((s) => ({
    x: s.bx * GRID_STEP,
    z: s.style === 'union_curved' ? BLUE_UNION_CENTER_Z + BLUE_UNION_RADIUS : s.bz * GRID_STEP,
  }));

  const stDirs: Array<{ dx: number; dz: number }> = RAW_STATIONS.map((s, i) => {
    if (s.style === 'union_curved') {
      return { dx: -1, dz: 0 };
    }
    const prev = stCoords[Math.max(0, i - 1)];
    const next = stCoords[Math.min(stCoords.length - 1, i + 1)];
    let dx = next.x - prev.x;
    let dz = next.z - prev.z;
    if (i === UNION_INDEX - 1) {
      // NE-1 approaches Union entry (+60° arc end)
      dx = Math.sin(Math.PI / 3) * BLUE_UNION_RADIUS - stCoords[i].x;
      dz = BLUE_UNION_CENTER_Z + Math.cos(Math.PI / 3) * BLUE_UNION_RADIUS - stCoords[i].z;
    } else if (i === UNION_INDEX + 1) {
      // NW-1 departs Union exit (-60° arc end)
      dx = stCoords[i].x - Math.sin(-Math.PI / 3) * BLUE_UNION_RADIUS;
      dz = stCoords[i].z - (BLUE_UNION_CENTER_Z + Math.cos(-Math.PI / 3) * BLUE_UNION_RADIUS);
    }
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const jitter = (s.angleJitterDeg * Math.PI) / 180;
    const c = Math.cos(jitter);
    const sn = Math.sin(jitter);
    return { dx: dx * c - dz * sn, dz: dx * sn + dz * c };
  });

  // Build dense raw polyline recording marker indices for exact arc-length lookup
  const poly: Array<{ x: number; z: number }> = [];
  const stationPolyIdx: number[] = new Array(RAW_STATIONS.length).fill(0);

  // NE turnaround tail leading into NE-8
  const neTailStart = {
    x: stCoords[0].x - stDirs[0].dx * TAIL_LEN,
    z: stCoords[0].z - stDirs[0].dz * TAIL_LEN,
  };
  poly.push(neTailStart);
  appendLine(
    poly,
    neTailStart.x,
    neTailStart.z,
    stCoords[0].x - stDirs[0].dx * STRAIGHT_HALF_LEN,
    stCoords[0].z - stDirs[0].dz * STRAIGHT_HALF_LEN,
    24
  );

  // NE arm stations 0..7
  for (let i = 0; i < UNION_INDEX; i++) {
    const c = stCoords[i];
    const d = stDirs[i];
    const sx0 = c.x - d.dx * STRAIGHT_HALF_LEN;
    const sz0 = c.z - d.dz * STRAIGHT_HALF_LEN;
    const sx1 = c.x + d.dx * STRAIGHT_HALF_LEN;
    const sz1 = c.z + d.dz * STRAIGHT_HALF_LEN;
    if (i > 0) {
      const prevEnd = poly[poly.length - 1];
      const pd = stDirs[i - 1];
      const chord = Math.hypot(sx0 - prevEnd.x, sz0 - prevEnd.z);
      appendHermite(
        poly,
        prevEnd.x,
        prevEnd.z,
        pd.dx,
        pd.dz,
        sx0,
        sz0,
        d.dx,
        d.dz,
        Math.max(16, Math.ceil(chord / 4))
      );
    }
    const halfSteps = 10;
    appendLine(poly, sx0, sz0, c.x, c.z, halfSteps);
    stationPolyIdx[i] = poly.length - 1;
    appendLine(poly, c.x, c.z, sx1, sz1, halfSteps);
  }

  // Hermite from NE-1 exit into Union +60° arc entry
  const unionEntryTheta = Math.PI / 3;
  const unionExitTheta = -Math.PI / 3;
  const ueX = Math.sin(unionEntryTheta) * BLUE_UNION_RADIUS;
  const ueZ = BLUE_UNION_CENTER_Z + Math.cos(unionEntryTheta) * BLUE_UNION_RADIUS;
  const ueTx = -Math.cos(unionEntryTheta); // d/d(-theta)
  const ueTz = Math.sin(unionEntryTheta);
  {
    const prevEnd = poly[poly.length - 1];
    const pd = stDirs[UNION_INDEX - 1];
    const chord = Math.hypot(ueX - prevEnd.x, ueZ - prevEnd.z);
    appendHermite(
      poly,
      prevEnd.x,
      prevEnd.z,
      pd.dx,
      pd.dz,
      ueX,
      ueZ,
      ueTx,
      ueTz,
      Math.max(20, Math.ceil(chord / 4))
    );
  }

  // Exact circular arc through Union Station (θ: +60° -> -60°)
  const arcHalfSteps = 30;
  for (let i = 1; i <= arcHalfSteps * 2; i++) {
    const theta = unionEntryTheta + (unionExitTheta - unionEntryTheta) * (i / (arcHalfSteps * 2));
    poly.push({
      x: Math.sin(theta) * BLUE_UNION_RADIUS,
      z: BLUE_UNION_CENTER_Z + Math.cos(theta) * BLUE_UNION_RADIUS,
    });
    if (i === arcHalfSteps) {
      stationPolyIdx[UNION_INDEX] = poly.length - 1;
    }
  }

  // NW arm stations 9..16
  const uxTx = -Math.cos(unionExitTheta);
  const uxTz = Math.sin(unionExitTheta);
  for (let i = UNION_INDEX + 1; i < RAW_STATIONS.length; i++) {
    const c = stCoords[i];
    const d = stDirs[i];
    const sx0 = c.x - d.dx * STRAIGHT_HALF_LEN;
    const sz0 = c.z - d.dz * STRAIGHT_HALF_LEN;
    const sx1 = c.x + d.dx * STRAIGHT_HALF_LEN;
    const sz1 = c.z + d.dz * STRAIGHT_HALF_LEN;
    const prevEnd = poly[poly.length - 1];
    const ptx = i === UNION_INDEX + 1 ? uxTx : stDirs[i - 1].dx;
    const ptz = i === UNION_INDEX + 1 ? uxTz : stDirs[i - 1].dz;
    const chord = Math.hypot(sx0 - prevEnd.x, sz0 - prevEnd.z);
    appendHermite(
      poly,
      prevEnd.x,
      prevEnd.z,
      ptx,
      ptz,
      sx0,
      sz0,
      d.dx,
      d.dz,
      Math.max(16, Math.ceil(chord / 4))
    );
    const halfSteps = 10;
    appendLine(poly, sx0, sz0, c.x, c.z, halfSteps);
    stationPolyIdx[i] = poly.length - 1;
    appendLine(poly, c.x, c.z, sx1, sz1, halfSteps);
  }

  // NW turnaround tail past NW-8
  const lastIdx = RAW_STATIONS.length - 1;
  const nwTailEnd = {
    x: stCoords[lastIdx].x + stDirs[lastIdx].dx * TAIL_LEN,
    z: stCoords[lastIdx].z + stDirs[lastIdx].dz * TAIL_LEN,
  };
  const nwStart = poly[poly.length - 1];
  appendLine(poly, nwStart.x, nwStart.z, nwTailEnd.x, nwTailEnd.z, 24);

  // Cumulative arc length along raw polyline
  const cumS: number[] = new Array(poly.length).fill(0);
  for (let i = 1; i < poly.length; i++) {
    cumS[i] = cumS[i - 1] + Math.hypot(poly[i].x - poly[i - 1].x, poly[i].z - poly[i - 1].z);
  }
  const unionRawS = cumS[stationPolyIdx[UNION_INDEX]];
  const totalLen = cumS[cumS.length - 1];
  const minRawS = 0;
  const maxRawS = totalLen;

  const sampleRawAt = (rawS: number): { x: number; z: number } => {
    const s = Math.max(minRawS, Math.min(maxRawS, rawS));
    let lo = 0;
    let hi = cumS.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cumS[mid] <= s) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(1e-6, cumS[hi] - cumS[lo]);
    const t = (s - cumS[lo]) / segLen;
    return {
      x: poly[lo].x + (poly[hi].x - poly[lo].x) * t,
      z: poly[lo].z + (poly[hi].z - poly[lo].z) * t,
    };
  };

  // Shift arc length so s = 0 is EXACTLY Union Station (0, +4.0)
  const sMin = -unionRawS;
  const sMax = totalLen - unionRawS;
  const sCount = Math.floor((sMax - sMin) / SAMPLE_DS) + 1;
  const sOrigin = Math.round(sMin / SAMPLE_DS) * SAMPLE_DS;
  const samples: CenterSample[] = new Array(sCount);
  for (let i = 0; i < sCount; i++) {
    const s = sOrigin + i * SAMPLE_DS;
    const p = sampleRawAt(s + unionRawS);
    samples[i] = { x: p.x, z: p.z, tx: -1, tz: 0, curv: 0 };
  }
  // Exact tangents & curvatures
  for (let i = 0; i < sCount; i++) {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(sCount - 1, i + 1)];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    samples[i].tx = dx / len;
    samples[i].tz = dz / len;
  }
  for (let i = 1; i < sCount - 1; i++) {
    const a = samples[i - 1];
    const b = samples[i + 1];
    const dtx = b.tx - a.tx;
    const dtz = b.tz - a.tz;
    const nx = -samples[i].tz;
    const nz = samples[i].tx;
    samples[i].curv = (dtx * nx + dtz * nz) / (2 * SAMPLE_DS);
  }

  const stations: BlueStationSpec[] = RAW_STATIONS.map((raw, i) => {
    const sCenter = cumS[stationPolyIdx[i]] - unionRawS;
    const dir = stDirs[i];
    return {
      id: raw.id,
      idx: i,
      bx: raw.bx,
      bz: raw.bz,
      cx: raw.bx * GRID_STEP,
      cz: raw.bz * GRID_STEP,
      name: raw.name,
      style: raw.style,
      sCenter,
      headingRad: Math.atan2(-dir.dz, dir.dx),
      dirX: dir.dx,
      dirZ: dir.dz,
    };
  });

  const stationByKey = new Map<string, BlueStationSpec>();
  for (const st of stations) {
    stationByKey.set(`${st.bx},${st.bz}`, st);
  }

  // Island zones where tracks flare smoothly to ±BLUE_ISLAND_HALF_SEP
  const islandZones: Array<{ s0: number; s1: number }> = [];
  for (const st of stations) {
    if (st.style === 'union_curved') {
      islandZones.push({ s0: -BLUE_UNION_ARC_HALF_S, s1: BLUE_UNION_ARC_HALF_S });
    } else if (st.style === 'island') {
      islandZones.push({
        s0: st.sCenter - BLUE_PLAT_HALF_U,
        s1: st.sCenter + BLUE_PLAT_HALF_U,
      });
    }
  }

  // Precompute per-block tunnel spans with ±16m overlap margin for seamless block seams
  const blockSpanMap = new Map<string, Array<{ sStart: number; sEnd: number }>>();
  const addSampleToBlock = (key: string, s: number) => {
    let spans = blockSpanMap.get(key);
    if (!spans) {
      spans = [{ sStart: s, sEnd: s }];
      blockSpanMap.set(key, spans);
      return;
    }
    const last = spans[spans.length - 1];
    if (s <= last.sEnd + SAMPLE_DS * 3.5) {
      if (s > last.sEnd) last.sEnd = s;
    } else {
      spans.push({ sStart: s, sEnd: s });
    }
  };
  for (let i = 0; i < sCount; i++) {
    const s = sOrigin + i * SAMPLE_DS;
    const p = samples[i];
    // Include adjacent block when near boundary so curved tunnels never leave seam gaps
    const bx = Math.round(p.x / GRID_STEP);
    const bz = Math.round(p.z / GRID_STEP);
    const lx = p.x - bx * GRID_STEP;
    const lz = p.z - bz * GRID_STEP;
    addSampleToBlock(`${bx},${bz}`, s);
    if (lx > 19) addSampleToBlock(`${bx + 1},${bz}`, s);
    if (lx < -19) addSampleToBlock(`${bx - 1},${bz}`, s);
    if (lz > 19) addSampleToBlock(`${bx},${bz + 1}`, s);
    if (lz < -19) addSampleToBlock(`${bx},${bz - 1}`, s);
  }
  for (const spans of blockSpanMap.values()) {
    for (const sp of spans) {
      sp.sStart = Math.max(sOrigin, sp.sStart - 8.0);
      sp.sEnd = Math.min(sOrigin + (sCount - 1) * SAMPLE_DS, sp.sEnd + 8.0);
    }
  }

  return {
    samples,
    sOrigin,
    sMin: sOrigin,
    sMax: sOrigin + (sCount - 1) * SAMPLE_DS,
    sCount,
    stations,
    stationByKey,
    islandZones,
    blockSpanMap,
    unionEntryAngleDeg: (Math.atan2(-ueTx, ueTz) * 180) / Math.PI, // outward NE bearing from Union
    unionExitAngleDeg: (Math.atan2(uxTx, -uxTz) * 180) / Math.PI, // outward NW bearing from Union
  };
}

const BLUE_DATA = buildBlueLineData();

export const BLUE_STATIONS: readonly BlueStationSpec[] = BLUE_DATA.stations;
export const BLUE_MIN_S = BLUE_DATA.sMin;
export const BLUE_MAX_S = BLUE_DATA.sMax;
export const BLUE_UNION_ENTRY_DEG = BLUE_DATA.unionEntryAngleDeg; // ~+30° NE
export const BLUE_UNION_EXIT_DEG = BLUE_DATA.unionExitAngleDeg; // ~-30° NW

export function getBlueStationAtBlock(bx: number, bz: number): BlueStationSpec | null {
  return BLUE_DATA.stationByKey.get(`${bx},${bz}`) ?? null;
}

export function isBlueLineStation(bx: number, bz: number): boolean {
  const st = BLUE_DATA.stationByKey.get(`${bx},${bz}`);
  return !!st && st.style !== 'union_curved';
}

export function getBlueLineSpansForBlock(
  bx: number,
  bz: number
): ReadonlyArray<{ sStart: number; sEnd: number }> {
  return BLUE_DATA.blockSpanMap.get(`${bx},${bz}`) ?? [];
}

export function evalBlueHalfSep(s: number): number {
  const TRANSITION = 55.0;
  let maxBlend = 0;
  for (let i = 0; i < BLUE_DATA.islandZones.length; i++) {
    const z = BLUE_DATA.islandZones[i];
    if (s >= z.s0 && s <= z.s1) return BLUE_ISLAND_HALF_SEP;
    const dist = s < z.s0 ? z.s0 - s : s - z.s1;
    if (dist < TRANSITION) {
      const b = 0.5 * (1 + Math.cos((Math.PI * dist) / TRANSITION));
      if (b > maxBlend) maxBlend = b;
    }
  }
  return BLUE_TUNNEL_HALF_SEP + (BLUE_ISLAND_HALF_SEP - BLUE_TUNNEL_HALF_SEP) * maxBlend;
}

export function evalBlueCenterPose(
  s: number,
  out: BlueCenterPose = {
    x: 0,
    z: 0,
    tx: -1,
    tz: 0,
    nx: 0,
    nz: -1,
    halfSep: BLUE_ISLAND_HALF_SEP,
    curvature: 0,
  }
): BlueCenterPose {
  const clamped = Math.max(BLUE_DATA.sMin, Math.min(BLUE_DATA.sMax, s));
  const f = (clamped - BLUE_DATA.sOrigin) / SAMPLE_DS;
  const i0 = Math.max(0, Math.min(BLUE_DATA.sCount - 2, Math.floor(f)));
  const t = f - i0;
  const a = BLUE_DATA.samples[i0];
  const b = BLUE_DATA.samples[i0 + 1];

  const txRaw = a.tx + (b.tx - a.tx) * t;
  const tzRaw = a.tz + (b.tz - a.tz) * t;
  const tLen = Math.hypot(txRaw, tzRaw) || 1;
  const tx = txRaw / tLen;
  const tz = tzRaw / tLen;

  out.x = a.x + (b.x - a.x) * t;
  out.z = a.z + (b.z - a.z) * t;
  out.tx = tx;
  out.tz = tz;
  out.nx = -tz;
  out.nz = tx;
  out.halfSep = evalBlueHalfSep(clamped);
  out.curvature = a.curv + (b.curv - a.curv) * t;
  return out;
}

const _cA: BlueCenterPose = { x: 0, z: 0, tx: -1, tz: 0, nx: 0, nz: -1, halfSep: 5.2, curvature: 0 };
const _cB: BlueCenterPose = { x: 0, z: 0, tx: -1, tz: 0, nx: 0, nz: -1, halfSep: 5.2, curvature: 0 };

/**
 * Evaluates exact world position & tangent along Track 0 (Inner/North, +s NE->Union->NW)
 * or Track 1 (Outer/South, -s NW->Union->NE).
 */
export function evalBlueTrackPose(
  s: number,
  track: 0 | 1,
  out: BlueTrackPose = {
    x: 0,
    z: 0,
    tx: -1,
    tz: 0,
    fwdX: -1,
    fwdZ: 0,
    nx: 0,
    nz: -1,
    halfSep: BLUE_ISLAND_HALF_SEP,
  }
): BlueTrackPose {
  const sign = track === 0 ? 1 : -1;
  evalBlueCenterPose(s, _cA);
  const px = _cA.x + _cA.nx * (_cA.halfSep * sign);
  const pz = _cA.z + _cA.nz * (_cA.halfSep * sign);

  const eps = 0.5;
  evalBlueCenterPose(s + eps, _cB);
  const bx = _cB.x + _cB.nx * (_cB.halfSep * sign);
  const bz = _cB.z + _cB.nz * (_cB.halfSep * sign);
  evalBlueCenterPose(s - eps, _cB);
  const ax = _cB.x + _cB.nx * (_cB.halfSep * sign);
  const az = _cB.z + _cB.nz * (_cB.halfSep * sign);

  const dx = bx - ax;
  const dz = bz - az;
  const dLen = Math.hypot(dx, dz) || 1;
  const tx = dx / dLen;
  const tz = dz / dLen;

  out.x = px;
  out.z = pz;
  out.tx = tx;
  out.tz = tz;
  out.fwdX = track === 0 ? tx : -tx;
  out.fwdZ = track === 0 ? tz : -tz;
  out.nx = _cA.nx;
  out.nz = _cA.nz;
  out.halfSep = _cA.halfSep;
  return out;
}
