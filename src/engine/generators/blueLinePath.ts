import { GRID_STEP } from './shared';

/**
 * Blue Line Grand Loop Subway ("IRT · Blue Line Express").
 *
 * Enters Union Station (0, 0) from ~31.6° NE, sweeps through curved vault platforms
 * (R = 34.0m centered at (0, -29.5), apex at (0, +4.5)) at y = -24.0m (safely 8m below
 * Red Line at -16.0m and 18m below Green Line at -6.0m), exits at ~31.6° NW inside the
 * northern wedge between Red Line (45° NW) and Yellow Line (45° NE), curves gently every
 * few blocks, runs East-West along the midtown-country boundary (bz = -38), and returns
 * down the NE leg into Union Station as one giant closed double-track loop.
 */

export const BLUE_FLOOR_Y = -24.0;
export const BLUE_RAIL_Y = BLUE_FLOOR_Y - 1.02; // -25.02
export const BLUE_CEIL_Y = -18.85;
export const BLUE_MEZZ_Y = -15.0;
export const BLUE_SIDE_BRIDGE_Y = -18.2;

export const BLUE_TRACK_HALF_SEP = 5.2; // Track 0 at v = -5.2, Track 1 at v = +5.2
export const BLUE_ISLAND_HALF_V = 3.45; // 6.9m center island (1.75m boarding edge from track center)
export const BLUE_SIDE_PLAT_INNER_V = 6.95; // 1.75m outside track center
export const BLUE_SIDE_PLAT_OUTER_V = 10.75; // 3.8m wide side platform
export const BLUE_PLAT_HALF_U = 24.5; // 49.0m station platform length
export const BLUE_TUNNEL_HALF_V = 8.75;

// Curved Union Station Sub-Vault circular arc parameters
export const BLUE_UNION_ARC_CX = 0.0;
export const BLUE_UNION_ARC_CZ = -29.5;
export const BLUE_UNION_ARC_R = 34.0; // Apex at (0, +4.5), R_inner = 28.8m, R_outer = 39.2m
export const BLUE_UNION_ISLAND_R_MIN = BLUE_UNION_ARC_R - 3.25; // 30.75m (extra curve clearance)
export const BLUE_UNION_ISLAND_R_MAX = BLUE_UNION_ARC_R + 3.25; // 37.25m
export const BLUE_UNION_INNER_GALLERY_R_MIN = 23.6;
export const BLUE_UNION_INNER_GALLERY_R_MAX = 26.85;
export const BLUE_UNION_OUTER_GALLERY_R_MIN = 41.15;
export const BLUE_UNION_OUTER_GALLERY_R_MAX = 44.4;
export const BLUE_UNION_VAULT_HALF_ANG = 0.80; // ±45.8° vault hall span (arc ~54.4m)
export const BLUE_UNION_PLAT_HALF_ANG = 0.72; // ±41.3° curved platform span (arc ~49.0m)

export type BluePlatformStyle = 'curved_vault' | 'island' | 'side';

export interface BlueLineStationSpec {
  idx: number;
  bx: number;
  bz: number;
  worldX: number;
  worldZ: number;
  name: string;
  platformStyle: BluePlatformStyle;
  /** Centerline unit tangent along Track 0 direction (CW around northern wedge: Union->NW->E->NE->Union). */
  tx: number;
  tz: number;
  /** Three.js Y rotation aligning local +X with (tx, tz) and local +Z with right-hand normal (-tz, tx). */
  yaw: number;
  /** Centerline arc length s (m) from Union apex (0, +4.5). */
  sCenter: number;
  /** Exact track arc-length coordinate q (m) for Track 0 (CW) and Track 1 (CCW). */
  qTrack: [number, number];
}

export interface BlueTrackPoint {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  curvature: number;
}

export interface BlueTunnelSlice {
  s0: number;
  s1: number;
}

interface BluePathSegment {
  kind: 'line' | 'arc';
  sStart: number;
  sEnd: number;
  len: number;
  // Line params
  x0: number;
  z0: number;
  tx: number;
  tz: number;
  // Arc params
  cx: number;
  cz: number;
  radius: number;
  startAng: number;
  sweepAng: number; // signed: + = CCW in (x,z) atan2(z,x), - = CW in (x,z)
  curvature: number; // signed: positive when curving toward right-hand normal (-tz, tx)
}

function lineIntersectXZ(
  p1x: number,
  p1z: number,
  d1x: number,
  d1z: number,
  p2x: number,
  p2z: number,
  d2x: number,
  d2z: number
): { x: number; z: number } {
  const det = d1x * d2z - d1z * d2x;
  const dx = p2x - p1x;
  const dz = p2z - p1z;
  const t = (dx * d2z - dz * d2x) / det;
  return { x: p1x + d1x * t, z: p1z + d1z * t };
}

function dirFromNorthDeg(degCWFromNorth: number): { x: number; z: number } {
  const rad = (degCWFromNorth * Math.PI) / 180;
  return { x: Math.sin(rad), z: -Math.cos(rad) };
}

// Solve exact Union Station tangent angle so the R = 34m curved vault centered at (0, -29.5)
// exits symmetrically at ~31.6° NW right through station (-4, -6) and enters at ~31.6° NE from (+4, -6).
function solveUnionExitDeg(): number {
  const sx = -4 * GRID_STEP;
  const sz = -6 * GRID_STEP;
  let a = 0.55;
  for (let i = 0; i < 40; i++) {
    const f = sx * Math.cos(a) + (BLUE_UNION_ARC_CZ - sz) * Math.sin(a) + BLUE_UNION_ARC_R;
    const df = -sx * Math.sin(a) + (BLUE_UNION_ARC_CZ - sz) * Math.cos(a);
    a -= f / df;
  }
  return (a * 180) / Math.PI;
}

export const BLUE_UNION_EXIT_DEG = solveUnionExitDeg(); // ~31.678°

interface LineDef {
  px: number;
  pz: number;
  bearingDeg: number;
  filletRNext: number;
  stations: Array<{
    bx: number;
    bz: number;
    name: string;
    style: 'island' | 'side';
  }>;
}

const BLUE_LINE_DEFS: LineDef[] = [
  {
    px: -4 * GRID_STEP,
    pz: -6 * GRID_STEP,
    bearingDeg: -BLUE_UNION_EXIT_DEG,
    filletRNext: 120,
    stations: [{ bx: -4, bz: -6, name: 'Belvedere North', style: 'island' }],
  },
  {
    px: -6 * GRID_STEP,
    pz: -12 * GRID_STEP,
    bearingDeg: -10.0,
    filletRNext: 120,
    stations: [{ bx: -6, bz: -12, name: 'St. Clair Terrace', style: 'side' }],
  },
  {
    px: -10 * GRID_STEP,
    pz: -18 * GRID_STEP,
    bearingDeg: -40.0,
    filletRNext: 120,
    stations: [{ bx: -10, bz: -18, name: 'Astor Heights', style: 'island' }],
  },
  {
    px: -12 * GRID_STEP,
    pz: -24 * GRID_STEP,
    bearingDeg: -10.0,
    filletRNext: 120,
    stations: [{ bx: -12, bz: -24, name: 'Lenox Square', style: 'side' }],
  },
  {
    px: -16 * GRID_STEP,
    pz: -30 * GRID_STEP,
    bearingDeg: -40.0,
    filletRNext: 100,
    stations: [{ bx: -16, bz: -30, name: 'Morningside Park', style: 'island' }],
  },
  {
    px: -16 * GRID_STEP,
    pz: -36 * GRID_STEP,
    bearingDeg: 26.0,
    filletRNext: 100,
    stations: [{ bx: -16, bz: -36, name: 'Palisade Gate', style: 'side' }],
  },
  {
    px: 0,
    pz: -38 * GRID_STEP,
    bearingDeg: 90.0,
    filletRNext: 100,
    stations: [
      { bx: -10, bz: -38, name: 'Northridge West', style: 'island' },
      { bx: -4, bz: -38, name: 'Ridgeview Plaza', style: 'side' },
      { bx: 4, bz: -38, name: 'Meadowbrook', style: 'island' },
      { bx: 10, bz: -38, name: 'Northridge East', style: 'side' },
    ],
  },
  {
    px: 16 * GRID_STEP,
    pz: -36 * GRID_STEP,
    bearingDeg: 154.0,
    filletRNext: 100,
    stations: [{ bx: 16, bz: -36, name: 'Highland Crest', style: 'island' }],
  },
  {
    px: 16 * GRID_STEP,
    pz: -30 * GRID_STEP,
    bearingDeg: 220.0,
    filletRNext: 120,
    stations: [{ bx: 16, bz: -30, name: 'Fairview Terrace', style: 'side' }],
  },
  {
    px: 12 * GRID_STEP,
    pz: -24 * GRID_STEP,
    bearingDeg: 190.0,
    filletRNext: 120,
    stations: [{ bx: 12, bz: -24, name: 'Kensington Row', style: 'island' }],
  },
  {
    px: 10 * GRID_STEP,
    pz: -18 * GRID_STEP,
    bearingDeg: 220.0,
    filletRNext: 120,
    stations: [{ bx: 10, bz: -18, name: 'Sutton Commons', style: 'side' }],
  },
  {
    px: 6 * GRID_STEP,
    pz: -12 * GRID_STEP,
    bearingDeg: 190.0,
    filletRNext: 120,
    stations: [{ bx: 6, bz: -12, name: 'Gramercy North', style: 'island' }],
  },
  {
    px: 4 * GRID_STEP,
    pz: -6 * GRID_STEP,
    bearingDeg: 180.0 + BLUE_UNION_EXIT_DEG,
    filletRNext: BLUE_UNION_ARC_R,
    stations: [{ bx: 4, bz: -6, name: 'Conservatory Row', style: 'side' }],
  },
];

function buildSegmentsFromDefs(): {
  centerSegs: BluePathSegment[];
  track0Segs: BluePathSegment[];
  track1Segs: BluePathSegment[];
  centerLen: number;
  track0Len: number;
  track1Len: number;
  stations: BlueLineStationSpec[];
  unionArcHalfLen: number;
} {
  const N = BLUE_LINE_DEFS.length;
  const dirs = BLUE_LINE_DEFS.map((d) => dirFromNorthDeg(d.bearingDeg));
  const verts: Array<{
    x: number;
    z: number;
    r: number;
    trim: number;
    turnAng: number;
    cross: number; // d0.x * d1.z - d0.z * d1.x (> 0 => turning toward right-hand normal (-tz, tx))
    cx: number;
    cz: number;
    tInX: number;
    tInZ: number;
    tOutX: number;
    tOutZ: number;
    startAng: number;
    sweepAng: number;
    curvature: number;
  }> = [];

  for (let i = 0; i < N; i++) {
    const L0 = BLUE_LINE_DEFS[i];
    const L1 = BLUE_LINE_DEFS[(i + 1) % N];
    const d0 = dirs[i];
    const d1 = dirs[(i + 1) % N];
    const v = lineIntersectXZ(L0.px, L0.pz, d0.x, d0.z, L1.px, L1.pz, d1.x, d1.z);
    const dot = Math.max(-1, Math.min(1, d0.x * d1.x + d0.z * d1.z));
    const turnAng = Math.acos(dot);
    const cross = d0.x * d1.z - d0.z * d1.x; // > 0 means right turn in XZ (curving toward (-d0.z, d0.x))
    const sign = cross >= 0 ? 1 : -1;
    const r = L0.filletRNext;
    const trim = r * Math.tan(turnAng * 0.5);
    const tInX = v.x - d0.x * trim;
    const tInZ = v.z - d0.z * trim;
    const tOutX = v.x + d1.x * trim;
    const tOutZ = v.z + d1.z * trim;
    // Right-hand normal of d0 is (-d0.z, d0.x); center lies in direction sign * normal
    const n0x = -d0.z;
    const n0z = d0.x;
    const cx = tInX + sign * n0x * r;
    const cz = tInZ + sign * n0z * r;
    const startAng = Math.atan2(tInZ - cz, tInX - cx);
    const sweepAng = sign * turnAng;
    const curvature = sign / r;
    verts.push({
      x: v.x,
      z: v.z,
      r,
      trim,
      turnAng,
      cross,
      cx,
      cz,
      tInX,
      tInZ,
      tOutX,
      tOutZ,
      startAng,
      sweepAng,
      curvature,
    });
  }

  // Vertex N-1 is the Union Station curve (between NE1 bearing 180+31.68° and NW1 bearing -31.68°).
  // Split the Union curve exactly at its south apex (0, +4.5) so s = 0 starts dead-center at Union Station!
  const vUnion = verts[N - 1];
  const unionHalfSweep = vUnion.sweepAng * 0.5;
  const unionMidAng = vUnion.startAng + unionHalfSweep;
  const unionHalfArcLen = vUnion.r * Math.abs(unionHalfSweep);

  // Build ordered centerline segments starting from Union apex (0, +4.5) heading West -> NW -> E-W -> NE -> Union apex
  const centerSegs: BluePathSegment[] = [];
  let sCur = 0;

  const pushArc = (
    arr: BluePathSegment[],
    s0: number,
    cx: number,
    cz: number,
    radius: number,
    startAng: number,
    sweepAng: number,
    curvature: number
  ): number => {
    const len = radius * Math.abs(sweepAng);
    arr.push({
      kind: 'arc',
      sStart: s0,
      sEnd: s0 + len,
      len,
      x0: 0,
      z0: 0,
      tx: 0,
      tz: 0,
      cx,
      cz,
      radius,
      startAng,
      sweepAng,
      curvature,
    });
    return s0 + len;
  };

  const pushLine = (
    arr: BluePathSegment[],
    s0: number,
    x0: number,
    z0: number,
    tx: number,
    tz: number,
    len: number
  ): number => {
    arr.push({
      kind: 'line',
      sStart: s0,
      sEnd: s0 + len,
      len,
      x0,
      z0,
      tx,
      tz,
      cx: 0,
      cz: 0,
      radius: 0,
      startAng: 0,
      sweepAng: 0,
      curvature: 0,
    });
    return s0 + len;
  };

  // First half of Union curve: apex -> NW exit tangent
  sCur = pushArc(
    centerSegs,
    sCur,
    vUnion.cx,
    vUnion.cz,
    vUnion.r,
    unionMidAng,
    unionHalfSweep,
    vUnion.curvature
  );

  // Stations list (index 0 = Union Station at s = 0)
  const stations: BlueLineStationSpec[] = [
    {
      idx: 0,
      bx: 0,
      bz: 0,
      worldX: 0,
      worldZ: BLUE_UNION_ARC_CZ + BLUE_UNION_ARC_R, // +4.5
      name: 'Union Station',
      platformStyle: 'curved_vault',
      tx: -1,
      tz: 0,
      yaw: Math.PI,
      sCenter: 0,
      qTrack: [0, 0],
    },
  ];

  // Track 0 (vOff = -5.2, forward along centerline) & Track 1 (vOff = +5.2, built forward first then reversed!)
  const track0Segs: BluePathSegment[] = [];
  const track1FwdSegs: BluePathSegment[] = [];
  let q0Cur = 0;
  let q1FwdCur = 0;

  const pushParallelArc = (
    vOff: number,
    arr: BluePathSegment[],
    q0: number,
    cx: number,
    cz: number,
    baseR: number,
    startAng: number,
    sweepAng: number,
    baseCurv: number
  ): number => {
    const sign = baseCurv >= 0 ? 1 : -1;
    // Right-hand normal points toward center when sign > 0, so P + n*vOff has radius R - sign*vOff
    const rEff = baseR - sign * vOff;
    return pushArc(arr, q0, cx, cz, rEff, startAng, sweepAng, sign / rEff);
  };

  const pushParallelLine = (
    vOff: number,
    arr: BluePathSegment[],
    q0: number,
    x0: number,
    z0: number,
    tx: number,
    tz: number,
    len: number
  ): number => {
    const nx = -tz;
    const nz = tx;
    return pushLine(arr, q0, x0 + nx * vOff, z0 + nz * vOff, tx, tz, len);
  };

  q0Cur = pushParallelArc(
    -BLUE_TRACK_HALF_SEP,
    track0Segs,
    q0Cur,
    vUnion.cx,
    vUnion.cz,
    vUnion.r,
    unionMidAng,
    unionHalfSweep,
    vUnion.curvature
  );
  q1FwdCur = pushParallelArc(
    BLUE_TRACK_HALF_SEP,
    track1FwdSegs,
    q1FwdCur,
    vUnion.cx,
    vUnion.cz,
    vUnion.r,
    unionMidAng,
    unionHalfSweep,
    vUnion.curvature
  );

  for (let i = 0; i < N; i++) {
    const prevV = verts[(i - 1 + N) % N];
    const nextV = verts[i];
    const d = dirs[i];
    const segLen = Math.hypot(nextV.tInX - prevV.tOutX, nextV.tInZ - prevV.tOutZ);
    const sLineStart = sCur;
    const q0LineStart = q0Cur;
    const q1LineStart = q1FwdCur;

    sCur = pushLine(centerSegs, sCur, prevV.tOutX, prevV.tOutZ, d.x, d.z, segLen);
    q0Cur = pushParallelLine(
      -BLUE_TRACK_HALF_SEP,
      track0Segs,
      q0Cur,
      prevV.tOutX,
      prevV.tOutZ,
      d.x,
      d.z,
      segLen
    );
    q1FwdCur = pushParallelLine(
      BLUE_TRACK_HALF_SEP,
      track1FwdSegs,
      q1FwdCur,
      prevV.tOutX,
      prevV.tOutZ,
      d.x,
      d.z,
      segLen
    );

    // Record stations along this straight segment
    for (const st of BLUE_LINE_DEFS[i].stations) {
      const wx = st.bx * GRID_STEP;
      const wz = st.bz * GRID_STEP;
      const along = (wx - prevV.tOutX) * d.x + (wz - prevV.tOutZ) * d.z;
      const yaw = Math.atan2(-d.z, d.x);
      stations.push({
        idx: stations.length,
        bx: st.bx,
        bz: st.bz,
        worldX: wx,
        worldZ: wz,
        name: st.name,
        platformStyle: st.style,
        tx: d.x,
        tz: d.z,
        yaw,
        sCenter: sLineStart + along,
        qTrack: [q0LineStart + along, q1LineStart + along],
      });
    }

    // Fillet arc at nextV (except at i === N-1, where we only take the second half of Union curve to close at apex!)
    if (i < N - 1) {
      sCur = pushArc(
        centerSegs,
        sCur,
        nextV.cx,
        nextV.cz,
        nextV.r,
        nextV.startAng,
        nextV.sweepAng,
        nextV.curvature
      );
      q0Cur = pushParallelArc(
        -BLUE_TRACK_HALF_SEP,
        track0Segs,
        q0Cur,
        nextV.cx,
        nextV.cz,
        nextV.r,
        nextV.startAng,
        nextV.sweepAng,
        nextV.curvature
      );
      q1FwdCur = pushParallelArc(
        BLUE_TRACK_HALF_SEP,
        track1FwdSegs,
        q1FwdCur,
        nextV.cx,
        nextV.cz,
        nextV.r,
        nextV.startAng,
        nextV.sweepAng,
        nextV.curvature
      );
    } else {
      // Second half of Union curve: NE entry tangent -> Union apex (0, +4.5)
      sCur = pushArc(
        centerSegs,
        sCur,
        vUnion.cx,
        vUnion.cz,
        vUnion.r,
        vUnion.startAng,
        unionHalfSweep,
        vUnion.curvature
      );
      q0Cur = pushParallelArc(
        -BLUE_TRACK_HALF_SEP,
        track0Segs,
        q0Cur,
        vUnion.cx,
        vUnion.cz,
        vUnion.r,
        vUnion.startAng,
        unionHalfSweep,
        vUnion.curvature
      );
      q1FwdCur = pushParallelArc(
        BLUE_TRACK_HALF_SEP,
        track1FwdSegs,
        q1FwdCur,
        vUnion.cx,
        vUnion.cz,
        vUnion.r,
        vUnion.startAng,
        unionHalfSweep,
        vUnion.curvature
      );
    }
  }

  // Reverse track1FwdSegs so Track 1 runs in the opposite direction (Union -> NE -> E-W West -> NW -> Union)
  // with q = 0 still sitting dead-center at Union Station apex!
  const track1Len = q1FwdCur;
  const track1Segs: BluePathSegment[] = [];
  let q1Cur = 0;
  for (let i = track1FwdSegs.length - 1; i >= 0; i--) {
    const seg = track1FwdSegs[i];
    if (seg.kind === 'line') {
      const endX = seg.x0 + seg.tx * seg.len;
      const endZ = seg.z0 + seg.tz * seg.len;
      q1Cur = pushLine(track1Segs, q1Cur, endX, endZ, -seg.tx, -seg.tz, seg.len);
    } else {
      const endAng = seg.startAng + seg.sweepAng;
      q1Cur = pushArc(
        track1Segs,
        q1Cur,
        seg.cx,
        seg.cz,
        seg.radius,
        endAng,
        -seg.sweepAng,
        -seg.curvature
      );
    }
  }
  // Convert station qTrack[1] to reversed Track 1 arc-length coordinates
  for (let i = 1; i < stations.length; i++) {
    stations[i].qTrack[1] = track1Len - stations[i].qTrack[1];
  }

  return {
    centerSegs,
    track0Segs,
    track1Segs,
    centerLen: sCur,
    track0Len: q0Cur,
    track1Len: q1Cur,
    stations,
    unionArcHalfLen: unionHalfArcLen,
  };
}

const _built = buildSegmentsFromDefs();

export const BLUE_CENTERLINE_LEN = _built.centerLen;
export const BLUE_TRACK_LEN: readonly [number, number] = [_built.track0Len, _built.track1Len];
export const BLUE_LINE_STATIONS: readonly BlueLineStationSpec[] = _built.stations;
export const BLUE_UNION_ARC_HALF_LEN = _built.unionArcHalfLen;

const _stationByBlockKey = new Map<string, BlueLineStationSpec>();
for (let i = 0; i < BLUE_LINE_STATIONS.length; i++) {
  const st = BLUE_LINE_STATIONS[i];
  _stationByBlockKey.set(`${st.bx},${st.bz}`, st);
}

/** Returns the Blue Line station spec at block (bx, bz), or undefined (includes Union Station at (0,0)). */
export function getBlueLineStationAtBlock(bx: number, bz: number): BlueLineStationSpec | undefined {
  return _stationByBlockKey.get(`${bx},${bz}`);
}

/** True for the 16 non-Union even-even subway station blocks that also host a Blue Line platform. */
export function isBlueLineStationBlock(bx: number, bz: number): boolean {
  if (bx === 0 && bz === 0) return false;
  return _stationByBlockKey.has(`${bx},${bz}`);
}

function evalSegments(
  segs: BluePathSegment[],
  totalLen: number,
  qRaw: number,
  out: BlueTrackPoint
): BlueTrackPoint {
  let q = qRaw % totalLen;
  if (q < 0) q += totalLen;

  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (q > segs[mid].sEnd) lo = mid + 1;
    else hi = mid;
  }
  const seg = segs[lo];
  const localS = Math.max(0, Math.min(seg.len, q - seg.sStart));

  if (seg.kind === 'line') {
    out.x = seg.x0 + seg.tx * localS;
    out.z = seg.z0 + seg.tz * localS;
    out.tx = seg.tx;
    out.tz = seg.tz;
    out.nx = -seg.tz;
    out.nz = seg.tx;
    out.curvature = 0;
  } else {
    const frac = seg.len > 1e-6 ? localS / seg.len : 0;
    const ang = seg.startAng + seg.sweepAng * frac;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    out.x = seg.cx + seg.radius * ca;
    out.z = seg.cz + seg.radius * sa;
    const dirSign = seg.sweepAng >= 0 ? 1 : -1;
    out.tx = -sa * dirSign;
    out.tz = ca * dirSign;
    out.nx = -out.tz;
    out.nz = out.tx;
    out.curvature = seg.curvature;
  }
  return out;
}

export function evalBlueCenterlinePoint(
  s: number,
  out: BlueTrackPoint = { x: 0, z: 0, tx: -1, tz: 0, nx: 0, nz: -1, curvature: 0 }
): BlueTrackPoint {
  return evalSegments(_built.centerSegs, BLUE_CENTERLINE_LEN, s, out);
}

/**
 * Evaluates exact world (x, z), unit tangent (tx, tz), right-hand normal (nx, nz), and curvature
 * on Blue Line Track 0 (Union -> NW -> E-W East -> NE -> Union) or Track 1 (opposite direction).
 */
export function evalBlueTrackPoint(
  track: 0 | 1,
  q: number,
  out: BlueTrackPoint = { x: 0, z: 0, tx: -1, tz: 0, nx: 0, nz: -1, curvature: 0 }
): BlueTrackPoint {
  return evalSegments(
    track === 0 ? _built.track0Segs : _built.track1Segs,
    BLUE_TRACK_LEN[track],
    q,
    out
  );
}

// Exact arc-length transition points (line <-> arc boundaries) for smooth swept tunnel tessellation
export const BLUE_CENTER_SEG_BREAKS: readonly number[] = _built.centerSegs.map((seg) => seg.sStart);

// =============================================================================
// Per-Block Tunnel Spatial Index (precomputed once for O(1) lookup per block!)
// =============================================================================
const _tunnelSlicesByBlock = new Map<string, BlueTunnelSlice[]>();
// Expanded footprint including any neighboring block overlapped by the ±8.75m tunnel envelope
const _tunnelFootprintBlocks = new Set<string>();

function buildTunnelBlockIndex(): void {
  const pt: BlueTrackPoint = { x: 0, z: 0, tx: 0, tz: 0, nx: 0, nz: 0, curvature: 0 };
  const unionSkipHalfS = BLUE_UNION_ARC_R * BLUE_UNION_VAULT_HALF_ANG; // exact Union Vault portal arc length (~27.2m)

  // 1. Build exact ordered station exclusion intervals [start, end] within [0, BLUE_CENTERLINE_LEN]
  const halls: Array<{ s0: number; s1: number }> = [
    { s0: 0, s1: unionSkipHalfS },
    { s0: BLUE_CENTERLINE_LEN - unionSkipHalfS, s1: BLUE_CENTERLINE_LEN },
  ];
  for (let i = 1; i < BLUE_LINE_STATIONS.length; i++) {
    const sc = BLUE_LINE_STATIONS[i].sCenter;
    halls.push({
      s0: Math.max(0, sc - BLUE_PLAT_HALF_U),
      s1: Math.min(BLUE_CENTERLINE_LEN, sc + BLUE_PLAT_HALF_U),
    });
  }
  halls.sort((a, b) => a.s0 - b.s0);

  // Merge overlapping/touching halls and collect open tunnel intervals between them
  const openIntervals: Array<{ s0: number; s1: number }> = [];
  let cursor = 0;
  for (let i = 0; i < halls.length; i++) {
    if (halls[i].s0 > cursor + 0.05) {
      openIntervals.push({ s0: cursor, s1: halls[i].s0 });
    }
    if (halls[i].s1 > cursor) {
      cursor = halls[i].s1;
    }
  }
  if (cursor < BLUE_CENTERLINE_LEN - 0.05) {
    openIntervals.push({ s0: cursor, s1: BLUE_CENTERLINE_LEN });
  }

  const blockKeyAtS = (s: number): string => {
    evalBlueCenterlinePoint(s, pt);
    return `${Math.round(pt.x / GRID_STEP)},${Math.round(pt.z / GRID_STEP)}`;
  };

  const pushSlice = (key: string, s0: number, s1: number) => {
    if (s1 <= s0 + 0.01) return;
    let arr = _tunnelSlicesByBlock.get(key);
    if (!arr) {
      arr = [];
      _tunnelSlicesByBlock.set(key, arr);
    }
    arr.push({ s0, s1 });
  };

  // 2. Partition each open tunnel interval across blocks with exact binary-searched seam crossings (ZERO gaps!)
  const probeStep = 0.5;
  for (let ii = 0; ii < openIntervals.length; ii++) {
    const { s0: intStart, s1: intEnd } = openIntervals[ii];
    let segStart = intStart;
    let curKey = blockKeyAtS(intStart + 1e-4);
    let prevS = intStart;

    for (let s = intStart + probeStep; s < intEnd + probeStep; s += probeStep) {
      const clampedS = Math.min(intEnd, s);
      const nextKey = blockKeyAtS(clampedS - (clampedS >= intEnd ? 1e-4 : 0));
      if (nextKey !== curKey) {
        // Binary search exact block-boundary crossing sCross in [prevS, clampedS]
        let lo = prevS;
        let hi = clampedS;
        for (let iter = 0; iter < 12; iter++) {
          const mid = (lo + hi) * 0.5;
          if (blockKeyAtS(mid) === curKey) lo = mid;
          else hi = mid;
        }
        const sCross = (lo + hi) * 0.5;
        pushSlice(curKey, segStart, sCross);
        segStart = sCross;
        curKey = nextKey;
      }
      prevS = clampedS;
      if (clampedS >= intEnd) break;
    }
    pushSlice(curKey, segStart, intEnd);
  }

  // 3. Record EVERY block touched by the full ±(BLUE_TUNNEL_HALF_V + 1.5m) tunnel envelope so floor ground lookups never fail near block borders!
  const lateralOffsets = [-BLUE_TUNNEL_HALF_V - 1.5, -BLUE_TUNNEL_HALF_V * 0.5, 0, BLUE_TUNNEL_HALF_V * 0.5, BLUE_TUNNEL_HALF_V + 1.5];
  for (let s = 0; s <= BLUE_CENTERLINE_LEN; s += 1.5) {
    evalBlueCenterlinePoint(s, pt);
    for (let li = 0; li < lateralOffsets.length; li++) {
      const v = lateralOffsets[li];
      const wx = pt.x + pt.nx * v;
      const wz = pt.z + pt.nz * v;
      _tunnelFootprintBlocks.add(`${Math.round(wx / GRID_STEP)},${Math.round(wz / GRID_STEP)}`);
    }
  }
}
buildTunnelBlockIndex();

export function getBlueTunnelSlicesForBlock(bx: number, bz: number): readonly BlueTunnelSlice[] | undefined {
  return _tunnelSlicesByBlock.get(`${bx},${bz}`);
}

export function hasBlueTunnelAtBlock(bx: number, bz: number): boolean {
  return _tunnelSlicesByBlock.has(`${bx},${bz}`);
}

export function hasBlueTunnelFootprintAtBlock(bx: number, bz: number): boolean {
  return _tunnelFootprintBlocks.has(`${bx},${bz}`);
}

// =============================================================================
// Blue Line Timetable & Smooth C1 Train Motion around the Closed Loop
// =============================================================================
export const BLUE_CRUISE_SPEED = 18.0; // m/s
export const BLUE_ACCEL_DUR = 6.5; // s raised-cosine accel / decel
export const BLUE_DWELL_DUR = 11.0; // s door-open dwell at every station
export const BLUE_TRAINS_PER_TRACK = 12;

interface BlueScheduleLeg {
  fromStationIdx: number;
  toStationIdx: number;
  qStart: number;
  dist: number;
  runDur: number;
  departT: number;
  arriveT: number;
  dwellEndT: number;
}

function buildTrackSchedule(track: 0 | 1): { legs: BlueScheduleLeg[]; cycleDur: number } {
  const numSt = BLUE_LINE_STATIONS.length;
  // Ordered station indices in direction of travel starting from Union (0)
  const order: number[] = [0];
  if (track === 0) {
    for (let i = 1; i < numSt; i++) order.push(i);
  } else {
    for (let i = numSt - 1; i >= 1; i--) order.push(i);
  }

  const totalLen = BLUE_TRACK_LEN[track];
  const legs: BlueScheduleLeg[] = [];
  let tCur = 0;

  for (let i = 0; i < order.length; i++) {
    const fromIdx = order[i];
    const toIdx = order[(i + 1) % order.length];
    const qStart = BLUE_LINE_STATIONS[fromIdx].qTrack[track];
    const qEnd = i === order.length - 1 ? totalLen : BLUE_LINE_STATIONS[toIdx].qTrack[track];
    const dist = Math.max(10, qEnd - qStart);
    const rampDist = BLUE_CRUISE_SPEED * BLUE_ACCEL_DUR; // accel + decel distance (0.5*v*aDur * 2)
    let runDur: number;
    if (dist >= rampDist) {
      runDur = BLUE_ACCEL_DUR * 2 + (dist - rampDist) / BLUE_CRUISE_SPEED;
    } else {
      runDur = 2 * Math.sqrt((dist * BLUE_ACCEL_DUR) / BLUE_CRUISE_SPEED);
    }
    const departT = tCur + BLUE_DWELL_DUR;
    const arriveT = departT + runDur;
    legs.push({
      fromStationIdx: fromIdx,
      toStationIdx: toIdx,
      qStart,
      dist,
      runDur,
      departT,
      arriveT,
      dwellEndT: departT,
    });
    tCur = arriveT;
  }

  return { legs, cycleDur: tCur };
}

const _blueSched: readonly [{ legs: BlueScheduleLeg[]; cycleDur: number }, { legs: BlueScheduleLeg[]; cycleDur: number }] = [
  buildTrackSchedule(0),
  buildTrackSchedule(1),
];

export const BLUE_CYCLE_DUR: readonly [number, number] = [
  _blueSched[0].cycleDur,
  _blueSched[1].cycleDur,
];
export const BLUE_HEADWAY: readonly [number, number] = [
  BLUE_CYCLE_DUR[0] / BLUE_TRAINS_PER_TRACK,
  BLUE_CYCLE_DUR[1] / BLUE_TRAINS_PER_TRACK,
];

export interface BlueTrainEvalState {
  track: 0 | 1;
  trainId: number;
  q: number;
  speedMps: number;
  speedNorm: number;
  doorOpen: number;
  atStationIdx: number;
  atUnion: boolean;
  nextStationName: string;
}

function evalBlueDoorCurve(dwellElapsed: number): number {
  const openStart = 0.7;
  const openDur = 1.1;
  const closeStart = BLUE_DWELL_DUR - 1.7;
  const closeDur = 1.1;
  if (dwellElapsed < openStart || dwellElapsed > closeStart + closeDur) return 0;
  if (dwellElapsed < openStart + openDur) {
    const u = (dwellElapsed - openStart) / openDur;
    return 0.5 * (1 - Math.cos(Math.PI * u));
  }
  if (dwellElapsed > closeStart) {
    const u = Math.min(1, (dwellElapsed - closeStart) / closeDur);
    return 0.5 * (1 + Math.cos(Math.PI * u));
  }
  return 1;
}

/**
 * Evaluates exact C1-continuous track arc-length q, speed, door opening [0..1], and station status
 * for Blue Line train `trainId` (0..BLUE_TRAINS_PER_TRACK-1) on `track` (0 or 1) at time `elapsed`.
 */
export function evalBlueTrainById(
  track: 0 | 1,
  trainId: number,
  elapsed: number,
  out: BlueTrainEvalState = {
    track: 0,
    trainId: 0,
    q: 0,
    speedMps: 0,
    speedNorm: 0,
    doorOpen: 0,
    atStationIdx: -1,
    atUnion: false,
    nextStationName: 'Union Station',
  }
): BlueTrainEvalState {
  const sched = _blueSched[track];
  const cycle = sched.cycleDur;
  const phase = track === 0 ? 4.0 : 28.5; // Offset so Track 0 & Track 1 arrive staggered at Union!
  let t = (elapsed + phase + trainId * BLUE_HEADWAY[track]) % cycle;
  if (t < 0) t += cycle;

  const legs = sched.legs;
  let lo = 0;
  let hi = legs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t >= legs[mid].arriveT) lo = mid + 1;
    else hi = mid;
  }
  const leg = legs[lo];
  const legStartT = leg.departT - BLUE_DWELL_DUR;

  out.track = track;
  out.trainId = trainId;

  if (t < leg.departT) {
    // Dwelling at leg.fromStationIdx with doors open
    const dwellElapsed = t - legStartT;
    out.q = leg.qStart;
    out.speedMps = 0;
    out.speedNorm = 0;
    out.doorOpen = evalBlueDoorCurve(dwellElapsed);
    out.atStationIdx = leg.fromStationIdx;
    out.atUnion = leg.fromStationIdx === 0;
    out.nextStationName = BLUE_LINE_STATIONS[leg.toStationIdx].name;
    return out;
  }

  // Smooth C1 raised-cosine accel + cruise + raised-cosine decel
  const lt = t - leg.departT;
  const aDur = Math.min(BLUE_ACCEL_DUR, leg.runDur * 0.5);
  const cDur = Math.max(0, leg.runDur - 2 * aDur);
  const vPeak = leg.dist / Math.max(0.1, aDur + cDur);

  let sLeg: number;
  let speed: number;
  if (lt < aDur) {
    sLeg = vPeak * 0.5 * (lt - (aDur / Math.PI) * Math.sin((Math.PI * lt) / aDur));
    speed = vPeak * 0.5 * (1 - Math.cos((Math.PI * lt) / aDur));
  } else if (lt <= aDur + cDur) {
    sLeg = vPeak * 0.5 * aDur + vPeak * (lt - aDur);
    speed = vPeak;
  } else {
    const dt = Math.min(aDur, lt - (aDur + cDur));
    sLeg =
      vPeak * 0.5 * aDur +
      vPeak * cDur +
      vPeak * 0.5 * (dt + (aDur / Math.PI) * Math.sin((Math.PI * dt) / aDur));
    speed = vPeak * 0.5 * (1 + Math.cos((Math.PI * dt) / aDur));
  }

  let q = leg.qStart + sLeg;
  const totalLen = BLUE_TRACK_LEN[track];
  if (q >= totalLen) q -= totalLen;

  out.q = q;
  out.speedMps = speed;
  out.speedNorm = speed / BLUE_CRUISE_SPEED;
  out.doorOpen = 0;
  out.atStationIdx = -1;
  out.atUnion = false;
  out.nextStationName = BLUE_LINE_STATIONS[leg.toStationIdx].name;
  return out;
}
