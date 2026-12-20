import {
  GRID_STEP,
  STREET_WIDTH,
  classifyBlockKind,
  isGardenBlock,
} from './shared';
import { isGreenYardBlock } from './greenYardPath';

/**
 * West Rail Silver Streamliner Line ("Silver Zephyr · West Express").
 *
 * Runs northward from Union West Terminal (bx = -1, bz = 0) along existing
 * N-S street sx = -1 (x = -105.0, between bx = -2 and bx = -1), which has no
 * streetcar home route (streetcars sit on sx = 3k and 3k+1).
 *
 * Single-track mainline between 20-block double-track passing sidings
 * (bz = -20, -40, -60, ..., spacing 1400m). Two terminal tracks at Union West
 * (Track 1 at x = -105.0, Track 2 at x = -98.2).
 */

export const WEST_RAIL_SX = -1;
export const WEST_RAIL_X = (WEST_RAIL_SX - 0.5) * GRID_STEP; // -105.0
export const WEST_RAIL_TRACK2_X = -98.2; // Union West Terminal East track
export const WEST_RAIL_SIDING_HALF_SEP = 2.3; // East NB -102.7, West SB -107.3
export const WEST_RAIL_GAUGE = 1.435;

export const WEST_RAIL_TERMINAL_BX = -1;
export const WEST_RAIL_TERMINAL_BZ = 0;
export const WEST_RAIL_TERMINAL_BUMPER_Z = 24.8;
export const WEST_RAIL_TRACK2_STRAIGHT_Q = 21.0; // z = -21.0
export const WEST_RAIL_TRACK2_MERGE_Q = 65.0; // z = -65.0 (44m cosine S-curve, R_min = 57.7m)

export const WEST_RAIL_SIDING_INTERVAL_BLOCKS = 20;
export const WEST_RAIL_SIDING_SPACING = WEST_RAIL_SIDING_INTERVAL_BLOCKS * GRID_STEP; // 1400.0m
export const WEST_RAIL_SIDING_FLAT_HALF = 24.0; // Straight siding length ±24m
export const WEST_RAIL_SIDING_TAPER_END = 46.0; // 22m cosine S-curve turnout (R_min = 42.6m)

export const WEST_RAIL_HEAD_Y = 0.32;
export const WEST_RAIL_FLOOR_Y = 1.05;
export const WEST_RAIL_PLATFORM_Y = 1.05;
export const WEST_RAIL_BRIDGE_DECK_Y = 5.45;
export const WEST_RAIL_UNDERPASS_FLOOR_Y = -4.25;

// Timetable: intentionally much slower than subways (headway 240s vs 32–48s, max speed 17.5 m/s vs ~23–32 m/s).
// Each leg (1400m): 12s raised-cosine accel (105m) + 68s cruise at 17.5 m/s (1190m) + 12s decel (105m) = 92s exact.
export const WEST_RAIL_MAX_SPEED = 17.5;
export const WEST_RAIL_ACCEL_DUR = 12.0;
export const WEST_RAIL_CRUISE_DUR = 68.0;
export const WEST_RAIL_LEG_RUN_DUR = WEST_RAIL_ACCEL_DUR * 2 + WEST_RAIL_CRUISE_DUR; // 92.0s
export const WEST_RAIL_SIDING_DWELL = 28.0;
export const WEST_RAIL_LEG_DUR = WEST_RAIL_LEG_RUN_DUR + WEST_RAIL_SIDING_DWELL; // 120.0s
export const WEST_RAIL_HEADWAY = 240.0;
export const WEST_RAIL_TERMINAL_HALF_LAYOVER = 131.0; // 262s total terminal layover
export const WEST_RAIL_PHASE_OFFSET = 105.0; // At t=0: Train 0 waits on Track 1, Train 1 glides into Track 2

// Consist geometry (longitudinal offset s relative to train center q; +s = north / -Z)
export const WEST_RAIL_CAR_SPECS = [
  { role: 'loco', sOffset: 12.4, length: 12.6, bogieHalf: 4.1, halfWidth: 1.54 },
  { role: 'parlor', sOffset: -0.2, length: 11.6, bogieHalf: 3.9, halfWidth: 1.52 },
  { role: 'obs', sOffset: -12.4, length: 11.8, bogieHalf: 3.9, halfWidth: 1.52 },
] as const;

export type WestRailCrossingKind = 'bridge' | 'underpass' | 'none';

export interface WestRailRoadCrossingEval {
  y: number;
  slopeX: number;
  kind: 'bridge' | 'underpass';
  sz: number;
  flatHalfWest: number;
  flatHalfEast: number;
}

export interface WestRailCutoutRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface WestRailTrainState {
  trainId: number;
  q: number;
  z: number;
  x: number;
  dir: 1 | -1; // +1 = northbound (-Z), -1 = southbound (+Z)
  terminalTrack: 0 | 1; // 0 = Track 1 West (-105.0), 1 = Track 2 East (-98.2)
  speedMps: number;
  speedNorm: number;
  doorOpen: number;
  atStationIdx: number; // 0 = Union West Terminal, k >= 1 = Sector 20*k siding; -1 in transit
  atTerminal: boolean;
  statusLabel: string;
}

export function isWestRailTerminalBlock(bx: number, bz: number): boolean {
  return bx === WEST_RAIL_TERMINAL_BX && bz === WEST_RAIL_TERMINAL_BZ;
}

export function isWestRailCorridorBlock(bx: number, bz: number): boolean {
  return (bx === -2 || bx === -1) && bz <= 0;
}

export function isWestRailSidingBz(bz: number): boolean {
  return bz < 0 && bz % WEST_RAIL_SIDING_INTERVAL_BLOCKS === 0;
}

export function isWestRailViaductAtBz(seed: number, bz: number): boolean {
  return bz < 0 && isGardenBlock(seed, -2, bz) && isGardenBlock(seed, -1, bz);
}

/**
 * On merged Roman Garden pairs spanning sx = -1, the west garden block (-2, bz) owns
 * the monumental statue normally placed at the omitted East road midpoint (x = -105).
 * Shift it west beside the viaduct so the train passes cleanly unobstructed.
 */
export function isWestRailRomanStatueDisplaced(seed: number, bx: number, bz: number): boolean {
  return bx === -2 && bz < 0 && isGardenBlock(seed, -2, bz) && isGardenBlock(seed, -1, bz);
}

// Local copy of E-W street openness (matches streetcarNetwork.isEWStreetOpen without circular imports)
function isCorridorEWStreetOpen(seed: number, bx: number, sz: number): boolean {
  if (sz > 1) return false;
  if (sz === 1) return true;
  if (isGardenBlock(seed, bx, sz - 1) && isGardenBlock(seed, bx, sz)) return false;
  const k0 = classifyBlockKind(seed, bx, sz - 1);
  const k1 = classifyBlockKind(seed, bx, sz);
  if (k0 === 'plaza' && k1 === 'plaza') return false;
  void isGreenYardBlock;
  return true;
}

export function getWestRailCrossingKind(seed: number, sz: number): WestRailCrossingKind {
  if (sz > 0) return 'none';
  if (!isCorridorEWStreetOpen(seed, -2, sz) && !isCorridorEWStreetOpen(seed, -1, sz)) {
    return 'none';
  }
  const gNW = isGardenBlock(seed, -2, sz - 1);
  const gNE = isGardenBlock(seed, -1, sz - 1);
  const gSW = isGardenBlock(seed, -2, sz);
  const gSE = isGardenBlock(seed, -1, sz);
  if (gNW && gNE && gSW && gSE) {
    return 'none';
  }
  if (sz === 0 || gNW || gNE || gSW || gSE || Math.abs(sz) % 2 === 0) {
    return 'bridge';
  }
  return 'underpass';
}

export function getWestRailCrossingBounds(
  seed: number,
  sz: number
): {
  kind: 'bridge' | 'underpass';
  flatMinX: number;
  flatMaxX: number;
  rampWestMinX: number;
  rampEastMaxX: number;
} | null {
  const kind = getWestRailCrossingKind(seed, sz);
  if (kind === 'none') return null;
  if (kind === 'bridge') {
    if (sz === 0) {
      return {
        kind,
        flatMinX: -112.5,
        flatMaxX: -94.0,
        rampWestMinX: -136.0,
        rampEastMaxX: -71.0,
      };
    }
    const nearSiding = isWestRailSidingBz(sz) || isWestRailSidingBz(sz - 1);
    const flatHalf = nearSiding ? 8.5 : 7.5;
    return {
      kind,
      flatMinX: WEST_RAIL_X - flatHalf,
      flatMaxX: WEST_RAIL_X + flatHalf,
      rampWestMinX: WEST_RAIL_X - 31.0,
      rampEastMaxX: WEST_RAIL_X + 31.0,
    };
  }
  const flatHalf = 7.0;
  return {
    kind,
    flatMinX: WEST_RAIL_X - flatHalf,
    flatMaxX: WEST_RAIL_X + flatHalf,
    rampWestMinX: WEST_RAIL_X - 31.0,
    rampEastMaxX: WEST_RAIL_X + 31.0,
  };
}

/**
 * Evaluates road surface height and longitudinal X-slope for E-W road bridges
 * and underpasses crossing the West Rail corridor. Returns null outside the ramps.
 */
export function evalWestRailRoadCrossingY(
  seed: number,
  wx: number,
  wz: number,
  roadHalfPad = 0.2
): WestRailRoadCrossingEval | null {
  const sz = Math.round(wz / GRID_STEP + 0.5);
  if (sz > 0) return null;
  const szZ = (sz - 0.5) * GRID_STEP;
  if (Math.abs(wz - szZ) > STREET_WIDTH * 0.5 + roadHalfPad) return null;

  const bounds = getWestRailCrossingBounds(seed, sz);
  if (!bounds) return null;
  if (wx < bounds.rampWestMinX || wx > bounds.rampEastMaxX) return null;

  const peakY = bounds.kind === 'bridge' ? WEST_RAIL_BRIDGE_DECK_Y : WEST_RAIL_UNDERPASS_FLOOR_Y;
  const flatHalfWest = WEST_RAIL_X - bounds.flatMinX;
  const flatHalfEast = bounds.flatMaxX - WEST_RAIL_X;

  if (wx >= bounds.flatMinX && wx <= bounds.flatMaxX) {
    return { y: peakY, slopeX: 0, kind: bounds.kind, sz, flatHalfWest, flatHalfEast };
  }
  if (wx < bounds.flatMinX) {
    const span = bounds.flatMinX - bounds.rampWestMinX;
    const t = Math.max(0, Math.min(1, (wx - bounds.rampWestMinX) / span));
    const h = 0.5 * (1 - Math.cos(Math.PI * t));
    const dhDt = 0.5 * Math.PI * Math.sin(Math.PI * t);
    return {
      y: peakY * h,
      slopeX: (peakY * dhDt) / span,
      kind: bounds.kind,
      sz,
      flatHalfWest,
      flatHalfEast,
    };
  }
  const span = bounds.rampEastMaxX - bounds.flatMaxX;
  const t = Math.max(0, Math.min(1, (wx - bounds.flatMaxX) / span));
  const h = 0.5 * (1 + Math.cos(Math.PI * t));
  const dhDt = -0.5 * Math.PI * Math.sin(Math.PI * t);
  return {
    y: peakY * h,
    slopeX: (peakY * dhDt) / span,
    kind: bounds.kind,
    sz,
    flatHalfWest,
    flatHalfEast,
  };
}

/**
 * Block-local asphalt cutout rectangles for depressed underpass roadways so
 * flat y=0 asphalt planes never cover the sunken road opening.
 */
export function getWestRailUnderpassCutoutsForBlock(
  seed: number,
  bx: number,
  bz: number
): WestRailCutoutRect[] {
  if (!isWestRailCorridorBlock(bx, bz)) return [];
  const out: WestRailCutoutRect[] = [];
  const xMin = bx === -2 ? 4.0 : -35.0;
  const xMax = bx === -2 ? 35.0 : -4.0;
  if (getWestRailCrossingKind(seed, bz) === 'underpass') {
    out.push({ minX: xMin, maxX: xMax, minZ: -35.0, maxZ: -29.02 });
  }
  if (getWestRailCrossingKind(seed, bz + 1) === 'underpass') {
    out.push({ minX: xMin, maxX: xMax, minZ: 29.02, maxZ: 35.0 });
  }
  return out;
}

/**
 * Evaluates world X position and derivative dx/dq along the West Rail corridor.
 * q = -z (q = 0 at z = 0, q = 1400 at bz = -20, etc.).
 */
export function evalWestRailTrackX(
  q: number,
  dir: 1 | -1,
  terminalTrack: 0 | 1
): { x: number; dxDq: number } {
  // Union West Terminal Track 2 turnout (east platform track merging onto mainline x = -105)
  if (terminalTrack === 1 && q < WEST_RAIL_TRACK2_MERGE_Q) {
    const dxTotal = WEST_RAIL_TRACK2_X - WEST_RAIL_X; // +6.8m
    if (q <= WEST_RAIL_TRACK2_STRAIGHT_Q) {
      return { x: WEST_RAIL_TRACK2_X, dxDq: 0 };
    }
    const span = WEST_RAIL_TRACK2_MERGE_Q - WEST_RAIL_TRACK2_STRAIGHT_Q;
    const t = (q - WEST_RAIL_TRACK2_STRAIGHT_Q) / span;
    const blend = 0.5 * (1 + Math.cos(Math.PI * t));
    const dBlendDq = (-0.5 * Math.PI * Math.sin(Math.PI * t)) / span;
    return { x: WEST_RAIL_X + dxTotal * blend, dxDq: dxTotal * dBlendDq };
  }

  // 20-block passing sidings: NB (dir = +1) takes East track (-102.7), SB (dir = -1) takes West track (-107.3)
  const k = Math.round(q / WEST_RAIL_SIDING_SPACING);
  if (k >= 1) {
    const centerQ = k * WEST_RAIL_SIDING_SPACING;
    const diff = q - centerQ;
    const ad = Math.abs(diff);
    if (ad < WEST_RAIL_SIDING_TAPER_END) {
      const targetOff = dir * WEST_RAIL_SIDING_HALF_SEP;
      if (ad <= WEST_RAIL_SIDING_FLAT_HALF) {
        return { x: WEST_RAIL_X + targetOff, dxDq: 0 };
      }
      const span = WEST_RAIL_SIDING_TAPER_END - WEST_RAIL_SIDING_FLAT_HALF;
      const t = (ad - WEST_RAIL_SIDING_FLAT_HALF) / span;
      const blend = 0.5 * (1 + Math.cos(Math.PI * t));
      const dBlendDad = (-0.5 * Math.PI * Math.sin(Math.PI * t)) / span;
      const signDiff = diff >= 0 ? 1 : -1;
      return {
        x: WEST_RAIL_X + targetOff * blend,
        dxDq: targetOff * dBlendDad * signDiff,
      };
    }
  }

  return { x: WEST_RAIL_X, dxDq: 0 };
}

/**
 * Evaluates smooth C1 distance [0..1400m] and speed [0..17.5 m/s] for one 92s inter-siding leg.
 */
export function evalWestRailLegMotion(lt: number): { dist: number; speed: number } {
  const aDur = WEST_RAIL_ACCEL_DUR;
  const cDur = WEST_RAIL_CRUISE_DUR;
  const vMax = WEST_RAIL_MAX_SPEED;
  if (lt <= 0) return { dist: 0, speed: 0 };
  if (lt >= WEST_RAIL_LEG_RUN_DUR) return { dist: WEST_RAIL_SIDING_SPACING, speed: 0 };
  if (lt < aDur) {
    const dist = vMax * 0.5 * (lt - (aDur / Math.PI) * Math.sin((Math.PI * lt) / aDur));
    const speed = vMax * 0.5 * (1 - Math.cos((Math.PI * lt) / aDur));
    return { dist, speed };
  }
  const accelDist = vMax * 0.5 * aDur; // 105.0m
  if (lt <= aDur + cDur) {
    return { dist: accelDist + vMax * (lt - aDur), speed: vMax };
  }
  const dt = lt - (aDur + cDur);
  const cruiseDist = vMax * cDur; // 1190.0m
  const dist =
    accelDist + cruiseDist + vMax * 0.5 * (dt + (aDur / Math.PI) * Math.sin((Math.PI * dt) / aDur));
  const speed = vMax * 0.5 * (1 + Math.cos((Math.PI * dt) / aDur));
  return { dist, speed };
}

function evalDoorCurve(dwellElapsed: number, dwellTotal: number): number {
  const openTime = 1.6;
  const closeStart = dwellTotal - 2.0;
  if (dwellElapsed < 0.8 || dwellElapsed > dwellTotal - 0.6) return 0;
  if (dwellElapsed < 0.8 + openTime) {
    const t = (dwellElapsed - 0.8) / openTime;
    return 0.5 * (1 - Math.cos(Math.PI * t));
  }
  if (dwellElapsed > closeStart) {
    const t = Math.min(1, (dwellElapsed - closeStart) / 1.4);
    return 0.5 * (1 + Math.cos(Math.PI * t));
  }
  return 1;
}

/**
 * Evaluates a West Rail train's exact world position, direction, speed, doors, and
 * terminal track assignment at simulation time `elapsed`.
 *
 * Each trainId runs:
 *   SB arrival: t ∈ [-∞ .. -TERMINAL_HALF_LAYOVER] (q decreasing to 0)
 *   Terminal layover: t ∈ [-TERMINAL_HALF_LAYOVER .. +TERMINAL_HALF_LAYOVER] (q = 0, doors open)
 *   NB departure: t ∈ [+TERMINAL_HALF_LAYOVER .. +∞] (q increasing from 0)
 * Even trainIds use Track 1 (x = -105.0); odd trainIds use Track 2 (x = -98.2).
 */
export function evalWestRailTrainById(
  trainId: number,
  elapsed: number,
  out: WestRailTrainState = {
    trainId: 0,
    q: 0,
    z: 0,
    x: WEST_RAIL_X,
    dir: 1,
    terminalTrack: 0,
    speedMps: 0,
    speedNorm: 0,
    doorOpen: 0,
    atStationIdx: 0,
    atTerminal: true,
    statusLabel: 'SILVER ZEPHYR',
  }
): WestRailTrainState {
  const terminalTrack: 0 | 1 = ((trainId & 1) as 0 | 1);
  const t = elapsed + WEST_RAIL_PHASE_OFFSET - trainId * WEST_RAIL_HEADWAY;
  const lay = WEST_RAIL_TERMINAL_HALF_LAYOVER;
  const absT = Math.abs(t);

  let q = 0;
  let dir: 1 | -1 = t >= 0 ? 1 : -1;
  let speedMps = 0;
  let doorOpen = 0;
  let atStationIdx = -1;
  let atTerminal = false;
  let statusLabel = t >= 0 ? 'NORTHBOUND · SILVER ZEPHYR' : 'UNION WEST · SILVER ZEPHYR';

  if (absT <= lay) {
    // Dwelling at Union West Terminal (q = 0, doors open on both sides)
    q = 0;
    dir = 1;
    speedMps = 0;
    atStationIdx = 0;
    atTerminal = true;
    doorOpen = evalDoorCurve(t + lay, lay * 2);
    statusLabel = `UNION WEST · TRACK ${terminalTrack + 1}`;
  } else {
    const outT = absT - lay;
    const legIdx = Math.floor(outT / WEST_RAIL_LEG_DUR);
    const inLeg = outT - legIdx * WEST_RAIL_LEG_DUR;

    if (inLeg < WEST_RAIL_LEG_RUN_DUR) {
      if (t >= 0) {
        const m = evalWestRailLegMotion(inLeg);
        q = legIdx * WEST_RAIL_SIDING_SPACING + m.dist;
        speedMps = m.speed;
        dir = 1;
        statusLabel = `NORTHBOUND · NEXT SECTOR ${(legIdx + 1) * WEST_RAIL_SIDING_INTERVAL_BLOCKS}`;
      } else {
        // Mirror leg for southbound arrival
        const m = evalWestRailLegMotion(WEST_RAIL_LEG_RUN_DUR - inLeg);
        q = legIdx * WEST_RAIL_SIDING_SPACING + m.dist;
        speedMps = m.speed;
        dir = -1;
        statusLabel =
          legIdx === 0
            ? 'SOUTHBOUND · NEXT UNION WEST'
            : `SOUTHBOUND · NEXT SECTOR ${legIdx * WEST_RAIL_SIDING_INTERVAL_BLOCKS}`;
      }
    } else {
      const stIdx = legIdx + 1;
      const dwellElapsed = inLeg - WEST_RAIL_LEG_RUN_DUR;
      q = stIdx * WEST_RAIL_SIDING_SPACING;
      speedMps = 0;
      dir = t >= 0 ? 1 : -1;
      atStationIdx = stIdx;
      doorOpen = evalDoorCurve(dwellElapsed, WEST_RAIL_SIDING_DWELL);
      statusLabel = `SECTOR ${stIdx * WEST_RAIL_SIDING_INTERVAL_BLOCKS} · PASSING SIDING`;
    }
  }

  const tx = evalWestRailTrackX(q, dir, terminalTrack);
  out.trainId = trainId;
  out.q = q;
  out.z = -q;
  out.x = tx.x;
  out.dir = dir;
  out.terminalTrack = terminalTrack;
  out.speedMps = speedMps;
  out.speedNorm = speedMps / WEST_RAIL_MAX_SPEED;
  out.doorOpen = doorOpen;
  out.atStationIdx = atStationIdx;
  out.atTerminal = atTerminal;
  out.statusLabel = statusLabel;
  return out;
}

/**
 * Returns all integer trainIds whose center q is within `rangeZ` of `focusQ = max(0, -focusZ)`.
 */
export function findActiveWestRailTrainIds(
  focusZ: number,
  elapsed: number,
  rangeZ = 460
): number[] {
  const focusQ = Math.max(0, -focusZ);
  const lay = WEST_RAIL_TERMINAL_HALF_LAYOVER;
  // Convert approximate q range to leg time around NB and SB branches
  const approxLegT = (focusQ / WEST_RAIL_SIDING_SPACING) * WEST_RAIL_LEG_DUR;
  const halfWinT = (rangeZ / WEST_RAIL_SIDING_SPACING) * WEST_RAIL_LEG_DUR + WEST_RAIL_SIDING_DWELL + 20;

  const ids = new Set<number>();
  const addBranch = (centerT: number) => {
    const idMin = Math.floor((elapsed + WEST_RAIL_PHASE_OFFSET - (centerT + halfWinT)) / WEST_RAIL_HEADWAY);
    const idMax = Math.ceil((elapsed + WEST_RAIL_PHASE_OFFSET - (centerT - halfWinT)) / WEST_RAIL_HEADWAY);
    for (let id = idMin; id <= idMax; id++) {
      ids.add(id);
    }
  };

  if (focusQ <= rangeZ + 120) {
    // Include trains dwelling at Union West Terminal
    const idMin = Math.floor((elapsed + WEST_RAIL_PHASE_OFFSET - lay) / WEST_RAIL_HEADWAY);
    const idMax = Math.ceil((elapsed + WEST_RAIL_PHASE_OFFSET + lay) / WEST_RAIL_HEADWAY);
    for (let id = idMin; id <= idMax; id++) {
      ids.add(id);
    }
  }
  addBranch(lay + approxLegT);
  addBranch(-(lay + approxLegT));

  const result: number[] = [];
  const probe = evalWestRailTrainById(0, elapsed);
  for (const id of ids) {
    evalWestRailTrainById(id, elapsed, probe);
    if (Math.abs(probe.z - focusZ) <= rangeZ + 28) {
      result.push(id);
    }
  }
  return result;
}
