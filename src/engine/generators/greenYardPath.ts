export const GREEN_YARD_MIN_BX = 8;
export const GREEN_YARD_MAX_BX = 12;
export const GREEN_YARD_CENTER_BX = 10;
export const GREEN_YARD_BZ = 0;
export const GREEN_YARD_GRID_STEP = 70;
export const GREEN_YARD_MIN_X = GREEN_YARD_MIN_BX * GREEN_YARD_GRID_STEP - 35; // 525
export const GREEN_YARD_MAX_X = GREEN_YARD_MAX_BX * GREEN_YARD_GRID_STEP + 35; // 875
export const GREEN_YARD_CENTER_X = GREEN_YARD_CENTER_BX * GREEN_YARD_GRID_STEP; // 700

export const GREEN_YARD_SLOT_COUNT = 10;
export const GREEN_YARD_SLOT_Z0 = -14.2;
export const GREEN_YARD_SLOT_PITCH_Z = 4.3;
export const GREEN_YARD_PLAT_COUNT = GREEN_YARD_SLOT_COUNT + 1;
export const GREEN_YARD_PLAT_WIDTH = 1.18;
export const GREEN_YARD_PLAT_MIN_X = 676.0;
export const GREEN_YARD_PLAT_MAX_X = 724.0;
export const GREEN_YARD_PLAT_RAMP_LEN = 3.5;
export const GREEN_YARD_PLAT_Y = 1.02;

export const GREEN_YARD_NORTH_TRACK_Z = 6.7;
export const GREEN_YARD_SOUTH_TRACK_Z = 12.1;
export const GREEN_YARD_UNDERGROUND_RAIL_Y = -7.02;
export const GREEN_YARD_UNDERGROUND_FLOOR_Y = -6.0;
export const GREEN_YARD_BOGIE_HALF_BASE = 3.65;

export const GREEN_YARD_WEST_PORTAL_X = 532.5;
export const GREEN_YARD_EAST_PORTAL_X = 867.5;
export const GREEN_YARD_WEST_RAMP_START_X = 532.0;
export const GREEN_YARD_WEST_RAMP_END_X = 592.0;
export const GREEN_YARD_EAST_RAMP_START_X = 808.0;
export const GREEN_YARD_EAST_RAMP_END_X = 868.0;
export const GREEN_YARD_RAMP_LEN = 60.0;
export const GREEN_YARD_RAMP_EASE = 12.0;

export const GREEN_YARD_WEST_PORTAL_GANTRY_X = 594.0;
export const GREEN_YARD_EAST_PORTAL_GANTRY_X = 806.0;
export const GREEN_YARD_WEST_GANTRY_X = 663.5;
export const GREEN_YARD_EAST_GANTRY_X = 736.5;

export const GREEN_YARD_WEST_SEAM_X = 490.0;
export const GREEN_YARD_EAST_SEAM_X = 910.0;
export const GREEN_YARD_MAINLINE_HEADWAY = 32.0;
export const GREEN_YARD_MAINLINE_RUN_DUR = 22.0;
export const GREEN_YARD_NORTH_PHASE = 2.0;
export const GREEN_YARD_SOUTH_PHASE = 14.5;
export const GREEN_YARD_SEAM_SPEED = (2.0 * 70.0) / (0.32 * 22.0);
export const GREEN_YARD_PRE_DEPART_SEC = 10.0;

export const GREEN_YARD_OFFICE_BOUNDS = {
  minX: 694.5,
  maxX: 705.5,
  minZ: -26.6,
  maxZ: -21.2,
  floorY: 0.24,
  wallHeight: 3.55,
  doorMinX: 695.6,
  doorMaxX: 697.4,
} as const;

export const GREEN_YARD_STREETLIGHT_POS = {
  x: 693.6,
  y: 0.14,
  z: -20.2,
} as const;

/**
 * Car repair workshops filling the otherwise unused North corners of the yard.
 * Each shed sits on the North apron of a portal block (bx = 8 / bx = 12) with three
 * service tracks that run out of open doorways into short buffer-stop spurs on the
 * shop apron of the neighbouring switch-throat block (bx = 9 / bx = 11), well clear
 * of the ladder tracks (which never reach North of z = -0.5 at the apron ends).
 */
export const GREEN_YARD_SHOP_FLOOR_Y = 0.16;
export const GREEN_YARD_SHOP_RAIL_Y = 0.19;
export const GREEN_YARD_SHOP_TRACK_ZS = [-20.4, -14.2, -8.0] as const;
export const GREEN_YARD_SHOP_MIN_Z = -25.8;
export const GREEN_YARD_SHOP_MAX_Z = -2.6;
export const GREEN_YARD_SHOP_APRON_MIN_Z = -23.6;
export const GREEN_YARD_SHOP_APRON_MAX_Z = -4.6;

export interface GreenYardWorkshopLayout {
  end: 'west' | 'east';
  /** Outer (closed) gable wall face, x. */
  closedX: number;
  /** Doorway wall face toward the yard throat, x. */
  doorX: number;
  /** +1 when the doorway end is at larger x than the closed end. */
  dir: 1 | -1;
  /** Block boundary between the portal block and the throat block, x. */
  seamX: number;
  /** Far end of the outdoor shop apron / buffer stops, x. */
  apronEndX: number;
}

export const GREEN_YARD_WORKSHOPS: readonly GreenYardWorkshopLayout[] = [
  { end: 'west', closedX: 536.5, doorX: 594.0, dir: 1, seamX: 595.0, apronEndX: 626.0 },
  { end: 'east', closedX: 863.5, doorX: 806.0, dir: -1, seamX: 805.0, apronEndX: 774.0 },
];

/** True when (x, z) lies on a workshop floor slab or its outdoor apron (walkable at GREEN_YARD_SHOP_FLOOR_Y). */
export function isOnGreenYardWorkshopFloor(worldX: number, worldZ: number): boolean {
  if (worldZ < GREEN_YARD_SHOP_MIN_Z || worldZ > GREEN_YARD_SHOP_MAX_Z) return false;
  for (let i = 0; i < GREEN_YARD_WORKSHOPS.length; i++) {
    const w = GREEN_YARD_WORKSHOPS[i];
    const u = (worldX - w.closedX) * w.dir; // 0 at closed wall, increasing toward doors
    const doorU = (w.doorX - w.closedX) * w.dir;
    const apronU = (w.apronEndX - w.closedX) * w.dir;
    if (u >= 0 && u <= doorU + 0.4) return true;
    if (
      u > doorU &&
      u <= apronU &&
      worldZ >= GREEN_YARD_SHOP_APRON_MIN_Z &&
      worldZ <= GREEN_YARD_SHOP_APRON_MAX_Z
    ) {
      return true;
    }
  }
  return false;
}

export function isGreenYardBlock(bx: number, bz: number): boolean {
  return bz === GREEN_YARD_BZ && bx >= GREEN_YARD_MIN_BX && bx <= GREEN_YARD_MAX_BX;
}

export function getGreenYardSlotZ(slot: number): number {
  return GREEN_YARD_SLOT_Z0 + slot * GREEN_YARD_SLOT_PITCH_Z;
}

export function getGreenYardPlatformZ(platIdx: number): number {
  return GREEN_YARD_SLOT_Z0 - GREEN_YARD_SLOT_PITCH_Z * 0.5 + platIdx * GREEN_YARD_SLOT_PITCH_Z;
}

/**
 * Evaluates exact C1-continuous rail-top elevation, dy/dx slope, and track pitch along the yard corridor.
 * West ramp rises from -7.02 at x=532 to 0.0 at x=592; East ramp descends symmetrically from x=808 to x=868.
 */
export function evalGreenYardRailY(worldX: number): { y: number; slope: number; pitch: number } {
  const H = -GREEN_YARD_UNDERGROUND_RAIL_Y; // 7.02
  const L = GREEN_YARD_RAMP_LEN; // 60
  const E = GREEN_YARD_RAMP_EASE; // 12
  const linSpan = L - E; // 48
  const maxS = H / linSpan; // 0.14625

  const evalNormalizedRamp = (d: number): { h: number; dhdd: number } => {
    if (d <= 0) return { h: 0, dhdd: 0 };
    if (d >= L) return { h: H, dhdd: 0 };
    if (d < E) {
      return {
        h: 0.5 * maxS * ((d * d) / E),
        dhdd: maxS * (d / E),
      };
    }
    if (d <= L - E) {
      return {
        h: maxS * (d - 0.5 * E),
        dhdd: maxS,
      };
    }
    const rem = L - d;
    return {
      h: H - 0.5 * maxS * ((rem * rem) / E),
      dhdd: maxS * (rem / E),
    };
  };

  if (worldX <= GREEN_YARD_WEST_RAMP_START_X) {
    return { y: GREEN_YARD_UNDERGROUND_RAIL_Y, slope: 0, pitch: 0 };
  }
  if (worldX < GREEN_YARD_WEST_RAMP_END_X) {
    const r = evalNormalizedRamp(worldX - GREEN_YARD_WEST_RAMP_START_X);
    return {
      y: GREEN_YARD_UNDERGROUND_RAIL_Y + r.h,
      slope: r.dhdd,
      pitch: Math.atan(r.dhdd),
    };
  }
  if (worldX <= GREEN_YARD_EAST_RAMP_START_X) {
    return { y: 0, slope: 0, pitch: 0 };
  }
  if (worldX < GREEN_YARD_EAST_RAMP_END_X) {
    const r = evalNormalizedRamp(GREEN_YARD_EAST_RAMP_END_X - worldX);
    const slope = -r.dhdd;
    return {
      y: GREEN_YARD_UNDERGROUND_RAIL_Y + r.h,
      slope,
      pitch: Math.atan(slope),
    };
  }
  return { y: GREEN_YARD_UNDERGROUND_RAIL_Y, slope: 0, pitch: 0 };
}

type PathSegment2D =
  | {
      kind: 'line';
      x0: number;
      z0: number;
      tx: number;
      tz: number;
      len: number;
      s0: number;
      s1: number;
    }
  | {
      kind: 'arc';
      cx: number;
      cz: number;
      r: number;
      ang0: number;
      dAng: number;
      len: number;
      s0: number;
      s1: number;
    };

export interface GreenYardRoute {
  key: string;
  end: 'west' | 'east';
  mainlineTrack: 0 | 1;
  slot: number;
  isArrival: boolean;
  facingDir: 1 | -1;
  segments: PathSegment2D[];
  totalLength: number;
  seamS: number;
  parkS: number;
  exitTunnelS: number;
  stationStopS: number;
  portalClearS: number;
  throatClearS: number;
  minRadius: number;
}

export interface GreenYardRouteSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  yaw: number;
  pitch: number;
  curvature: number;
}

export interface GreenYardCarPose {
  carX: number;
  carY: number;
  carZ: number;
  fwdX: number;
  fwdY: number;
  fwdZ: number;
  rightX: number;
  rightZ: number;
  yaw: number;
  pitch: number;
  rearBogieX: number;
  rearBogieY: number;
  rearBogieZ: number;
  rearBogieYaw: number;
  rearBogiePitch: number;
  frontBogieX: number;
  frontBogieY: number;
  frontBogieZ: number;
  frontBogieYaw: number;
  frontBogiePitch: number;
  curvature: number;
}

interface BuildCursor {
  x: number;
  z: number;
  tx: number;
  tz: number;
  s: number;
  segments: PathSegment2D[];
  minRadius: number;
}

function appendLine(cur: BuildCursor, len: number): void {
  if (len <= 1e-6) return;
  const s0 = cur.s;
  const s1 = s0 + len;
  cur.segments.push({
    kind: 'line',
    x0: cur.x,
    z0: cur.z,
    tx: cur.tx,
    tz: cur.tz,
    len,
    s0,
    s1,
  });
  cur.x += cur.tx * len;
  cur.z += cur.tz * len;
  cur.s = s1;
}

function appendLineToX(cur: BuildCursor, targetX: number): void {
  const dx = (targetX - cur.x) * cur.tx;
  if (dx > 1e-6) {
    appendLine(cur, dx);
  }
}

/**
 * Appends a circular arc of radius r turning through sweepRad (>0).
 * turnSide = +1 bends toward right-hand normal (-tz, tx); turnSide = -1 bends toward (tz, -tx).
 */
function appendArc(cur: BuildCursor, r: number, sweepRad: number, turnSide: 1 | -1): void {
  if (sweepRad <= 1e-6) return;
  const nx = -cur.tz;
  const nz = cur.tx;
  const cx = cur.x + turnSide * r * nx;
  const cz = cur.z + turnSide * r * nz;
  const ang0 = Math.atan2(cur.z - cz, cur.x - cx);
  const dAng = turnSide * sweepRad;
  const len = r * sweepRad;
  const s0 = cur.s;
  const s1 = s0 + len;
  cur.segments.push({
    kind: 'arc',
    cx,
    cz,
    r,
    ang0,
    dAng,
    len,
    s0,
    s1,
  });
  const ang1 = ang0 + dAng;
  cur.x = cx + r * Math.cos(ang1);
  cur.z = cz + r * Math.sin(ang1);
  const signTurn = dAng >= 0 ? 1 : -1;
  cur.tx = -signTurn * Math.sin(ang1);
  cur.tz = signTurn * Math.cos(ang1);
  cur.s = s1;
  if (r < cur.minRadius) cur.minRadius = r;
}

/**
 * Appends an exact C1 tangent-arc-line-arc S-curve between current (x, z) heading (dirX, 0)
 * and target (targetX, zTarget) exiting horizontally along (dirX, 0).
 */
function appendHorizontalSCurve(
  cur: BuildCursor,
  targetX: number,
  zTarget: number,
  preferredR: number
): void {
  const dirX = cur.tx >= 0 ? 1 : -1;
  const dx = Math.abs(targetX - cur.x);
  const dzSigned = zTarget - cur.z;
  const h = Math.abs(dzSigned);
  if (h <= 1e-6) {
    appendLineToX(cur, targetX);
    return;
  }

  // Right normal of (dirX, 0) is (0, dirX); so turning toward +z needs turnSide = +dirX
  const zSign = dzSigned >= 0 ? 1 : -1;
  const firstTurnSide = (zSign * dirX >= 0 ? 1 : -1) as 1 | -1;

  const rMaxFit = (dx * dx + h * h) / (4 * h) - 1e-5;
  const r = Math.min(preferredR, rMaxFit);
  const lin = Math.sqrt(Math.max(0, dx * dx + h * h - 4 * r * h));
  const denom = 4 * r * r + lin * lin;
  const sinT = (dx * (2 * r) - lin * (2 * r - h)) / denom;
  const cosT = (dx * lin + (2 * r - h) * (2 * r)) / denom;
  const theta = Math.atan2(sinT, cosT);

  appendArc(cur, r, theta, firstTurnSide);
  appendLine(cur, lin);
  appendArc(cur, r, theta, (-firstTurnSide) as 1 | -1);
}

// Switch ladder constants on West (x = 616..670); East mirrors around x = 700
const LADDER_JOIN_WEST_X = 616.0;
const CROSS_START_WEST_X = 592.0;
const LADDER_NORTH_R = 26.5;
const LADDER_NORTH_ANGLE = (33 * Math.PI) / 180;
const LADDER_SOUTH_R = 26.5;
const LADDER_SOUTH_ANGLE = (26 * Math.PI) / 180;

/**
 * Appends switch ladder traversal from mainline Track 0 (z=6.7) or Track 1 (z=12.1)
 * to/from a target slot, ensuring routes onto slots 0..4 and 7..9 follow the shared ladder spines.
 */
function appendWestSwitchLadderForward(
  cur: BuildCursor,
  ladderTrack: 0 | 1,
  slot: number
): void {
  const zTarget = getGreenYardSlotZ(slot);
  const zStart = ladderTrack === 0 ? GREEN_YARD_NORTH_TRACK_Z : GREEN_YARD_SOUTH_TRACK_Z;

  // Slots 5 (+7.3) and 6 (+11.6) make a gentle transition from their home tracks
  if ((ladderTrack === 0 && slot === 5) || (ladderTrack === 1 && slot === 6)) {
    appendLine(cur, 4.0);
    appendHorizontalSCurve(cur, 654.0, zTarget, 220.0);
    return;
  }

  if (ladderTrack === 0) {
    // North ladder (slots 0..4): bends -Z relative to +X travel -> turnSide = -1
    const r = LADDER_NORTH_R;
    const maxA = LADDER_NORTH_ANGLE;
    const maxDzLead = r * (1 - Math.cos(maxA));
    const dzAbs = Math.abs(zTarget - zStart);
    if (dzAbs <= 2 * maxDzLead + 1e-4) {
      const th = Math.acos(1 - dzAbs / (2 * r));
      appendArc(cur, r, th, -1);
      appendArc(cur, r, th, 1);
    } else {
      const spineZLen = dzAbs - 2 * maxDzLead;
      const spineLen = spineZLen / Math.sin(maxA);
      appendArc(cur, r, maxA, -1);
      appendLine(cur, spineLen);
      appendArc(cur, r, maxA, 1);
    }
    return;
  }

  // South ladder (slots 7..9): bends +Z relative to +X travel -> turnSide = +1
  const r = LADDER_SOUTH_R;
  const maxA = LADDER_SOUTH_ANGLE;
  const maxDzLead = r * (1 - Math.cos(maxA));
  const dzAbs = Math.abs(zTarget - zStart);
  if (dzAbs <= 2 * maxDzLead + 1e-4) {
    const th = Math.acos(1 - dzAbs / (2 * r));
    appendArc(cur, r, th, 1);
    appendArc(cur, r, th, -1);
  } else {
    const spineZLen = dzAbs - 2 * maxDzLead;
    const spineLen = spineZLen / Math.sin(maxA);
    appendArc(cur, r, maxA, 1);
    appendLine(cur, spineLen);
    appendArc(cur, r, maxA, -1);
  }
}

function mirrorCursorSegmentsAcrossXCenter(segs: PathSegment2D[], xMirror: number): PathSegment2D[] {
  return segs.map((seg) => {
    if (seg.kind === 'line') {
      return {
        kind: 'line',
        x0: 2 * xMirror - seg.x0,
        z0: seg.z0,
        tx: -seg.tx,
        tz: seg.tz,
        len: seg.len,
        s0: seg.s0,
        s1: seg.s1,
      };
    }
    const cx = 2 * xMirror - seg.cx;
    const ang0 = Math.PI - seg.ang0;
    const dAng = -seg.dAng;
    return {
      kind: 'arc',
      cx,
      cz: seg.cz,
      r: seg.r,
      ang0,
      dAng,
      len: seg.len,
      s0: seg.s0,
      s1: seg.s1,
    };
  });
}

function reverseSegments(segs: PathSegment2D[]): PathSegment2D[] {
  const rev: PathSegment2D[] = [];
  let sAcc = 0;
  for (let i = segs.length - 1; i >= 0; i--) {
    const seg = segs[i];
    if (seg.kind === 'line') {
      const endX = seg.x0 + seg.tx * seg.len;
      const endZ = seg.z0 + seg.tz * seg.len;
      rev.push({
        kind: 'line',
        x0: endX,
        z0: endZ,
        tx: -seg.tx,
        tz: -seg.tz,
        len: seg.len,
        s0: sAcc,
        s1: sAcc + seg.len,
      });
    } else {
      const ang1 = seg.ang0 + seg.dAng;
      rev.push({
        kind: 'arc',
        cx: seg.cx,
        cz: seg.cz,
        r: seg.r,
        ang0: ang1,
        dAng: -seg.dAng,
        len: seg.len,
        s0: sAcc,
        s1: sAcc + seg.len,
      });
    }
    sAcc += seg.len;
  }
  return rev;
}

const routeCache = new Map<string, GreenYardRoute>();

/**
 * Returns the exact 3D switch route linking mainline Track 0 or Track 1 on West or East end
 * with yard storage slot (0..9), either arriving (tunnel -> parked x=700) or departing (x=700 -> tunnel).
 */
export function getGreenYardRoute(
  end: 'west' | 'east',
  mainlineTrack: 0 | 1,
  slot: number,
  isArrival: boolean
): GreenYardRoute {
  const key = `${end}:${mainlineTrack}:${slot}:${isArrival ? 'arr' : 'dep'}`;
  const cached = routeCache.get(key);
  if (cached) return cached;

  const mainZ = mainlineTrack === 0 ? GREEN_YARD_NORTH_TRACK_Z : GREEN_YARD_SOUTH_TRACK_Z;
  const ladderTrack: 0 | 1 = slot <= 5 ? 0 : 1;
  const ladderZ = ladderTrack === 0 ? GREEN_YARD_NORTH_TRACK_Z : GREEN_YARD_SOUTH_TRACK_Z;

  // Build canonical West-to-Center arrival (+X) starting well inside tunnel (x=390) through (x=735)
  const cur: BuildCursor = {
    x: 390.0,
    z: mainZ,
    tx: 1,
    tz: 0,
    s: 0,
    segments: [],
    minRadius: Infinity,
  };

  appendLineToX(cur, CROSS_START_WEST_X); // 390 -> 592
  if (mainlineTrack !== ladderTrack) {
    appendHorizontalSCurve(cur, LADDER_JOIN_WEST_X, ladderZ, 28.0);
  } else {
    appendLineToX(cur, LADDER_JOIN_WEST_X);
  }
  appendWestSwitchLadderForward(cur, ladderTrack, slot);
  appendLineToX(cur, GREEN_YARD_CENTER_X); // -> 700
  const canonParkS = cur.s;
  appendLine(cur, 45.0); // straight tail past 700 to 745 so bogies never clamp prematurely

  let finalSegs = cur.segments;
  if (end === 'east') {
    finalSegs = mirrorCursorSegmentsAcrossXCenter(finalSegs, GREEN_YARD_CENTER_X);
  }
  if (!isArrival) {
    finalSegs = reverseSegments(finalSegs);
  }

  const totalLength = finalSegs[finalSegs.length - 1].s1;
  const facingDir: 1 | -1 = isArrival
    ? end === 'west'
      ? 1
      : -1
    : end === 'east'
      ? 1
      : -1;

  const parkS = isArrival ? canonParkS : totalLength - canonParkS;

  // Exact binary search for S at a given worldX along monotonic [0, parkS] or [parkS, totalLength]
  const findSAtX = (targetX: number): number => {
    let lo = isArrival ? 0 : parkS;
    let hi = isArrival ? parkS : totalLength;
    const tmpLo = createEmptyRouteSample();
    const tmpHi = createEmptyRouteSample();
    evalSegmentsAtS(finalSegs, lo, tmpLo);
    evalSegmentsAtS(finalSegs, hi, tmpHi);
    const increasing = tmpHi.x >= tmpLo.x;
    const tmp = createEmptyRouteSample();
    for (let i = 0; i < 36; i++) {
      const mid = 0.5 * (lo + hi);
      evalSegmentsAtS(finalSegs, mid, tmp);
      if ((increasing && tmp.x < targetX) || (!increasing && tmp.x > targetX)) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return 0.5 * (lo + hi);
  };

  const seamS = findSAtX(end === 'west' ? GREEN_YARD_WEST_SEAM_X : GREEN_YARD_EAST_SEAM_X);
  const exitTunnelS = isArrival
    ? 0
    : findSAtX(end === 'east' ? 915.0 : 485.0);
  const stationStopS = isArrival
    ? 0
    : findSAtX(end === 'east' ? 980.0 : 420.0);
  const portalClearS = isArrival
    ? findSAtX(end === 'west' ? GREEN_YARD_WEST_PORTAL_X + 26.0 : GREEN_YARD_EAST_PORTAL_X - 26.0)
    : findSAtX(end === 'east' ? GREEN_YARD_EAST_PORTAL_X + 26.0 : GREEN_YARD_WEST_PORTAL_X - 26.0);
  const throatClearS = isArrival
    ? findSAtX(end === 'west' ? 694.0 : 706.0) // rear bogie past gantry/ladder
    : findSAtX(end === 'east' ? 812.0 : 588.0); // rear clear of switch ladder onto ramp

  const route: GreenYardRoute = {
    key,
    end,
    mainlineTrack,
    slot,
    isArrival,
    facingDir,
    segments: finalSegs,
    totalLength,
    seamS,
    parkS,
    exitTunnelS,
    stationStopS,
    portalClearS,
    throatClearS,
    minRadius: cur.minRadius,
  };
  routeCache.set(key, route);
  return route;
}

export function createEmptyRouteSample(): GreenYardRouteSample {
  return { x: 0, y: 0, z: 0, tx: 1, ty: 0, tz: 0, yaw: 0, pitch: 0, curvature: 0 };
}

function evalSegmentsAtS(
  segments: PathSegment2D[],
  s: number,
  out: GreenYardRouteSample
): GreenYardRouteSample {
  const totalLen = segments[segments.length - 1].s1;
  const sc = Math.max(0, Math.min(totalLen, s));

  let lo = 0;
  let hi = segments.length - 1;
  let seg = segments[0];
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const candidate = segments[mid];
    if (sc < candidate.s0) {
      hi = mid - 1;
    } else if (sc > candidate.s1 && mid < segments.length - 1) {
      lo = mid + 1;
    } else {
      seg = candidate;
      break;
    }
  }

  let x: number;
  let z: number;
  let tx2: number;
  let tz2: number;
  let curvature: number;
  const ds = Math.max(0, Math.min(seg.len, sc - seg.s0));

  if (seg.kind === 'line') {
    x = seg.x0 + seg.tx * ds;
    z = seg.z0 + seg.tz * ds;
    tx2 = seg.tx;
    tz2 = seg.tz;
    curvature = 0;
  } else {
    const frac = seg.len > 1e-9 ? ds / seg.len : 0;
    const ang = seg.ang0 + seg.dAng * frac;
    const signTurn = seg.dAng >= 0 ? 1 : -1;
    x = seg.cx + seg.r * Math.cos(ang);
    z = seg.cz + seg.r * Math.sin(ang);
    tx2 = -signTurn * Math.sin(ang);
    tz2 = signTurn * Math.cos(ang);
    curvature = signTurn / seg.r;
  }

  const elev = evalGreenYardRailY(x);
  // Normalize 3D tangent along (tx2, slope * tx2, tz2)
  const rawTy = elev.slope * tx2;
  const invNorm = 1 / Math.hypot(tx2, rawTy, tz2);

  out.x = x;
  out.y = elev.y;
  out.z = z;
  out.tx = tx2 * invNorm;
  out.ty = rawTy * invNorm;
  out.tz = tz2 * invNorm;
  out.yaw = Math.atan2(-tz2, tx2);
  out.pitch = Math.asin(Math.max(-1, Math.min(1, out.ty)));
  out.curvature = curvature;
  return out;
}

export function evalGreenYardRouteAtS(
  route: GreenYardRoute,
  s: number,
  out: GreenYardRouteSample = createEmptyRouteSample()
): GreenYardRouteSample {
  return evalSegmentsAtS(route.segments, s, out);
}

const _rearPt = createEmptyRouteSample();
const _frontPt = createEmptyRouteSample();
const _midPt = createEmptyRouteSample();

export function createEmptyYardCarPose(): GreenYardCarPose {
  return {
    carX: 0,
    carY: 0,
    carZ: 0,
    fwdX: 1,
    fwdY: 0,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    pitch: 0,
    rearBogieX: 0,
    rearBogieY: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    rearBogiePitch: 0,
    frontBogieX: 0,
    frontBogieY: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    frontBogiePitch: 0,
    curvature: 0,
  };
}

export function evalGreenYardCarPose(
  route: GreenYardRoute,
  sCenter: number,
  carOffsetX: number,
  out: GreenYardCarPose = createEmptyYardCarPose()
): GreenYardCarPose {
  const sCar = sCenter + carOffsetX;
  evalSegmentsAtS(route.segments, sCar - GREEN_YARD_BOGIE_HALF_BASE, _rearPt);
  evalSegmentsAtS(route.segments, sCar + GREEN_YARD_BOGIE_HALF_BASE, _frontPt);
  evalSegmentsAtS(route.segments, sCar, _midPt);

  const carX = (_rearPt.x + _frontPt.x) * 0.5;
  const carY = (_rearPt.y + _frontPt.y) * 0.5;
  const carZ = (_rearPt.z + _frontPt.z) * 0.5;
  const dx = _frontPt.x - _rearPt.x;
  const dy = _frontPt.y - _rearPt.y;
  const dz = _frontPt.z - _rearPt.z;
  const len3 = Math.hypot(dx, dy, dz) || 1;
  const lenXZ = Math.hypot(dx, dz) || 1;
  const fwdX = dx / len3;
  const fwdY = dy / len3;
  const fwdZ = dz / len3;

  out.carX = carX;
  out.carY = carY;
  out.carZ = carZ;
  out.fwdX = fwdX;
  out.fwdY = fwdY;
  out.fwdZ = fwdZ;
  out.rightX = -dz / lenXZ;
  out.rightZ = dx / lenXZ;
  out.yaw = Math.atan2(-dz, dx);
  out.pitch = Math.asin(Math.max(-1, Math.min(1, fwdY)));
  out.rearBogieX = _rearPt.x;
  out.rearBogieY = _rearPt.y;
  out.rearBogieZ = _rearPt.z;
  out.rearBogieYaw = _rearPt.yaw;
  out.rearBogiePitch = _rearPt.pitch;
  out.frontBogieX = _frontPt.x;
  out.frontBogieY = _frontPt.y;
  out.frontBogieZ = _frontPt.z;
  out.frontBogieYaw = _frontPt.yaw;
  out.frontBogiePitch = _frontPt.pitch;
  out.curvature = _midPt.curvature;
  return out;
}

export interface YardTrackPolylinePoint {
  x: number;
  z: number;
  tx: number;
  tz: number;
}

function sampleSegmentsPolyline(
  segments: PathSegment2D[],
  minX: number,
  maxX: number,
  step = 1.15
): YardTrackPolylinePoint[] {
  const pts: YardTrackPolylinePoint[] = [];
  const tmp = createEmptyRouteSample();
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const count = Math.max(1, Math.ceil(seg.len / step));
    for (let k = 0; k <= count; k++) {
      if (i > 0 && k === 0) continue;
      const s = seg.s0 + (seg.len * k) / count;
      evalSegmentsAtS(segments, s, tmp);
      if (tmp.x >= minX - 1.5 && tmp.x <= maxX + 1.5) {
        const l2 = Math.hypot(tmp.tx, tmp.tz) || 1;
        pts.push({ x: tmp.x, z: tmp.z, tx: tmp.tx / l2, tz: tmp.tz / l2 });
      }
    }
  }
  return pts;
}

/**
 * Returns exact sampled centerlines for rendering rails/ties across the West or East switch throat (x in [592..670] or [730..808]),
 * matching every physical train trajectory without redundant duplicate mainline overlays.
 */
export function getGreenYardVisualTrackPolylines(
  end: 'west' | 'east'
): YardTrackPolylinePoint[][] {
  const xLo = end === 'west' ? CROSS_START_WEST_X : 730.0;
  const xHi = end === 'west' ? 670.0 : GREEN_YARD_EAST_RAMP_START_X;
  const tracks: YardTrackPolylinePoint[][] = [];

  // 1. Both straight mainline stubs across the crossover zone
  for (const zLine of [GREEN_YARD_NORTH_TRACK_Z, GREEN_YARD_SOUTH_TRACK_Z]) {
    tracks.push([
      { x: end === 'west' ? 592.0 : 782.0, z: zLine, tx: 1, tz: 0 },
      { x: end === 'west' ? 618.0 : 808.0, z: zLine, tx: 1, tz: 0 },
    ]);
  }

  // 2. Both X-crossover switches between Track 0 (z=6.7) and Track 1 (z=12.1)
  const crossCurA: BuildCursor = {
    x: CROSS_START_WEST_X,
    z: GREEN_YARD_NORTH_TRACK_Z,
    tx: 1,
    tz: 0,
    s: 0,
    segments: [],
    minRadius: Infinity,
  };
  appendHorizontalSCurve(crossCurA, LADDER_JOIN_WEST_X, GREEN_YARD_SOUTH_TRACK_Z, 28.0);
  const crossCurB: BuildCursor = {
    x: CROSS_START_WEST_X,
    z: GREEN_YARD_SOUTH_TRACK_Z,
    tx: 1,
    tz: 0,
    s: 0,
    segments: [],
    minRadius: Infinity,
  };
  appendHorizontalSCurve(crossCurB, LADDER_JOIN_WEST_X, GREEN_YARD_NORTH_TRACK_Z, 28.0);

  for (const c of [crossCurA, crossCurB]) {
    const segs =
      end === 'west' ? c.segments : mirrorCursorSegmentsAcrossXCenter(c.segments, GREEN_YARD_CENTER_X);
    tracks.push(sampleSegmentsPolyline(segs, xLo, xHi, 1.0));
  }

  // 3. All 10 ladder turnouts feeding Storage Slots 0..9
  for (let slot = 0; slot < GREEN_YARD_SLOT_COUNT; slot++) {
    const ladderTrack: 0 | 1 = slot <= 5 ? 0 : 1;
    const zStart = ladderTrack === 0 ? GREEN_YARD_NORTH_TRACK_Z : GREEN_YARD_SOUTH_TRACK_Z;
    const cur: BuildCursor = {
      x: LADDER_JOIN_WEST_X,
      z: zStart,
      tx: 1,
      tz: 0,
      s: 0,
      segments: [],
      minRadius: Infinity,
    };
    appendWestSwitchLadderForward(cur, ladderTrack, slot);
    appendLineToX(cur, 671.0);
    const segs =
      end === 'west' ? cur.segments : mirrorCursorSegmentsAcrossXCenter(cur.segments, GREEN_YARD_CENTER_X);
    tracks.push(sampleSegmentsPolyline(segs, xLo, xHi, 1.1));
  }

  return tracks;
}

/**
 * Exact walkable surface elevation lookup across all 5 Green Line Switching Yard blocks (`bx = 8..12, bz = 0`).
 * Returns null outside the yard corridor.
 */
export function getGreenYardGroundHeightAt(
  worldX: number,
  worldZ: number,
  currentFootY: number
): number | null {
  if (worldX < GREEN_YARD_MIN_X || worldX > GREEN_YARD_MAX_X || Math.abs(worldZ) > 35.0) {
    return null;
  }

  // Outer perimeter streets along N/S (z > 29 or z < -29) and W/E (x < 531 or x > 869)
  if (
    Math.abs(worldZ) > 29.0 ||
    worldX < 531.0 ||
    worldX > 869.0
  ) {
    // Below-ground inside West/East portal tunnels when player stays below ceiling
    if (
      currentFootY < -1.1 &&
      (worldX < 533.0 || worldX > 867.0) &&
      worldZ >= 4.0 &&
      worldZ <= 14.8
    ) {
      return GREEN_YARD_UNDERGROUND_FLOOR_Y;
    }
    return 0.0;
  }

  // West / East sloped open-cut tunnel ramp trenches (bx = 8 & bx = 12)
  const inRampTrenchZ = worldZ >= 4.07 && worldZ <= 14.73;
  const inWestCut = worldX >= 531.0 && worldX <= GREEN_YARD_WEST_RAMP_END_X + 0.5;
  const inEastCut = worldX >= GREEN_YARD_EAST_RAMP_START_X - 0.5 && worldX <= 869.0;
  if (inRampTrenchZ && (inWestCut || inEastCut)) {
    if (currentFootY < -1.1 && (worldX < GREEN_YARD_WEST_PORTAL_X || worldX > GREEN_YARD_EAST_PORTAL_X)) {
      return GREEN_YARD_UNDERGROUND_FLOOR_Y;
    }
    if (worldX >= GREEN_YARD_WEST_PORTAL_X && worldX <= GREEN_YARD_EAST_PORTAL_X) {
      return evalGreenYardRailY(worldX).y - 0.14;
    }
    // Directly above underground barrel between 531..532.5 / 867.5..869 when at surface height
    return 0.14;
  }

  // Underground N-S connector floor above underground seal edge near North street when underground
  if (currentFootY < -1.1) {
    const bx = Math.round(worldX / GREEN_YARD_GRID_STEP);
    const lx = worldX - bx * GREEN_YARD_GRID_STEP;
    if (bx % 2 === 0 && lx >= -22.95 && lx <= -19.05 && worldZ <= -28.0) {
      return GREEN_YARD_UNDERGROUND_FLOOR_Y;
    }
  }

  // Small walkable Yardmaster's Office floor (y = 0.24)
  if (
    worldX >= GREEN_YARD_OFFICE_BOUNDS.minX &&
    worldX <= GREEN_YARD_OFFICE_BOUNDS.maxX &&
    worldZ >= GREEN_YARD_OFFICE_BOUNDS.minZ &&
    worldZ <= GREEN_YARD_OFFICE_BOUNDS.maxZ
  ) {
    return GREEN_YARD_OFFICE_BOUNDS.floorY;
  }

  // Car repair workshop floors & outdoor shop aprons in the North corners (y = 0.16)
  if (isOnGreenYardWorkshopFloor(worldX, worldZ)) {
    return GREEN_YARD_SHOP_FLOOR_Y;
  }

  // 11 Narrow wooden boarding platforms (x = 676..724, y = 1.02) & 3.5m timber ramps at both ends
  for (let p = 0; p < GREEN_YARD_PLAT_COUNT; p++) {
    const pz = getGreenYardPlatformZ(p);
    if (Math.abs(worldZ - pz) <= GREEN_YARD_PLAT_WIDTH * 0.5 + 0.14) {
      if (worldX >= GREEN_YARD_PLAT_MIN_X && worldX <= GREEN_YARD_PLAT_MAX_X) {
        return GREEN_YARD_PLAT_Y;
      }
      if (
        worldX >= GREEN_YARD_PLAT_MIN_X - GREEN_YARD_PLAT_RAMP_LEN &&
        worldX < GREEN_YARD_PLAT_MIN_X
      ) {
        const t = (worldX - (GREEN_YARD_PLAT_MIN_X - GREEN_YARD_PLAT_RAMP_LEN)) / GREEN_YARD_PLAT_RAMP_LEN;
        return 0.14 + t * (GREEN_YARD_PLAT_Y - 0.14);
      }
      if (
        worldX > GREEN_YARD_PLAT_MAX_X &&
        worldX <= GREEN_YARD_PLAT_MAX_X + GREEN_YARD_PLAT_RAMP_LEN
      ) {
        const t = (GREEN_YARD_PLAT_MAX_X + GREEN_YARD_PLAT_RAMP_LEN - worldX) / GREEN_YARD_PLAT_RAMP_LEN;
        return 0.14 + t * (GREEN_YARD_PLAT_Y - 0.14);
      }
    }
  }

  // Walkable surface sidewalks, North office apron, headwalkways, and ramp flanking aprons (y = 0.14)
  if (Math.abs(worldZ) >= 26.8) {
    return 0.14;
  }
  if (worldX <= 533.5 || worldX >= 866.5) {
    return 0.14;
  }
  if (inWestCut || inEastCut) {
    // Concrete sidewalk aprons flanking the open tunnel cuts on bx = 8 and bx = 12
    return 0.14;
  }
  if (worldX >= 668.0 && worldX <= 732.0 && worldZ <= -16.2) {
    return 0.14;
  }
  if (
    ((worldX >= 669.5 && worldX <= 672.5) || (worldX >= 727.5 && worldX <= 730.5)) &&
    worldZ >= -17.5 &&
    worldZ <= 27.85
  ) {
    return 0.14;
  }

  // Flat gravel ballast bed throughout the yard switches & trackway (y = -0.14)
  return -0.14;
}
