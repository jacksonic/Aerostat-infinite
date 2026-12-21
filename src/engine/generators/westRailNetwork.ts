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
export const WEST_RAIL_SIDING_HALF_SEP = 2.55; // East NB -102.45, West SB -107.55 (5.10m c-t-c clears 3.36m trains)
export const WEST_RAIL_GAUGE = 1.435;

export const WEST_RAIL_TERMINAL_BX = -1;
export const WEST_RAIL_TERMINAL_BZ = 0;
export const WEST_RAIL_TERMINAL_BUMPER_Z = 27.6;
export const WEST_RAIL_TRACK2_STRAIGHT_Q = 28.0; // z = -28.0
export const WEST_RAIL_TRACK2_MERGE_Q = 78.0; // z = -78.0 (50m smooth cosine S-curve)

export const WEST_RAIL_SIDING_INTERVAL_BLOCKS = 20;
export const WEST_RAIL_SIDING_SPACING = WEST_RAIL_SIDING_INTERVAL_BLOCKS * GRID_STEP; // 1400.0m
export const WEST_RAIL_SIDING_FLAT_HALF = 28.5; // 57.0m straight deck clears the 54.8m 4-car consist
export const WEST_RAIL_SIDING_TAPER_END = 54.0; // 25.5m cosine S-curve turnout

export const WEST_RAIL_HEAD_Y = 0.32;
export const WEST_RAIL_FLOOR_Y = 1.15;
export const WEST_RAIL_PLATFORM_Y = 1.15;
export const WEST_RAIL_BRIDGE_DECK_Y = 6.40; // girders underside >= 5.65 -> +1.15m clear over 4.50m train roof
export const WEST_RAIL_UNDERPASS_FLOOR_Y = -4.65; // rail bridge underside -0.52 -> 4.13m clear headroom

// Timetable: intentionally much slower than subways (headway 240s vs 32–48s, max speed 17.5 m/s vs ~23–32 m/s).
// Each leg (1400m): 12s raised-cosine accel (105m) + 68s cruise at 17.5 m/s (1190m) + 12s decel (105m) = 92s exact.
export const WEST_RAIL_MAX_SPEED = 17.5;
export const WEST_RAIL_ACCEL_DUR = 12.0;
export const WEST_RAIL_CRUISE_DUR = 68.0;
export const WEST_RAIL_LEG_RUN_DUR = WEST_RAIL_ACCEL_DUR * 2 + WEST_RAIL_CRUISE_DUR; // 92.0s
export const WEST_RAIL_SIDING_DWELL = 28.0;
export const WEST_RAIL_LEG_DUR = WEST_RAIL_LEG_RUN_DUR + WEST_RAIL_SIDING_DWELL; // 120.0s
export const WEST_RAIL_HEADWAY = 240.0;
export const WEST_RAIL_TERMINAL_HALF_LAYOVER = 134.0; // 268s total terminal layover -> exact 28s meets at every siding
export const WEST_RAIL_PHASE_OFFSET = 112.0; // At t=0: Train 0 waits ready to board on Track 1, Train 1 glides into Track 2

// Larger main-line scale 4-car luxury silver consist (54.8m total, 3.36m wide, walkable end-to-end)
export const WEST_RAIL_CAR_SPECS = [
  { role: 'loco_n', sOffset: 20.5, length: 13.8, bogieHalf: 4.5, halfWidth: 1.68 },
  { role: 'diner', sOffset: 6.8, length: 13.4, bogieHalf: 4.4, halfWidth: 1.66 },
  { role: 'lounge', sOffset: -6.8, length: 13.4, bogieHalf: 4.4, halfWidth: 1.66 },
  { role: 'loco_s', sOffset: -20.5, length: 13.8, bogieHalf: 4.5, halfWidth: 1.68 },
] as const;

export type WestRailCrossingKind = 'bridge' | 'underpass' | 'none';

export interface WestRailRoadCrossingEval {
  y: number;
  slopeX: number;
  kind: 'bridge' | 'underpass';
  sz: number;
  flatMinX: number;
  flatMaxX: number;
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
  return bx === -2 && isWestRailViaductAtBz(seed, bz);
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
        flatMinX: -110.5,
        flatMaxX: -94.0,
        rampWestMinX: -134.0,
        rampEastMaxX: -74.0,
      };
    }
    const nearSiding = isWestRailSidingBz(sz) || isWestRailSidingBz(sz - 1);
    const flatHalf = nearSiding ? 8.5 : 7.5;
    return {
      kind,
      flatMinX: WEST_RAIL_X - flatHalf,
      flatMaxX: WEST_RAIL_X + flatHalf,
      rampWestMinX: -134.0,
      rampEastMaxX: -76.0,
    };
  }
  const flatHalf = 7.0;
  return {
    kind,
    flatMinX: WEST_RAIL_X - flatHalf,
    flatMaxX: WEST_RAIL_X + flatHalf,
    rampWestMinX: -134.0,
    rampEastMaxX: -76.0,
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
  const flatMinX = bounds.flatMinX;
  const flatMaxX = bounds.flatMaxX;
  const flatHalfWest = WEST_RAIL_X - flatMinX;
  const flatHalfEast = flatMaxX - WEST_RAIL_X;

  if (wx >= flatMinX && wx <= flatMaxX) {
    return { y: peakY, slopeX: 0, kind: bounds.kind, sz, flatMinX, flatMaxX, flatHalfWest, flatHalfEast };
  }
  if (wx < flatMinX) {
    const span = flatMinX - bounds.rampWestMinX;
    const t = Math.max(0, Math.min(1, (wx - bounds.rampWestMinX) / span));
    const h = 0.5 * (1 - Math.cos(Math.PI * t));
    const dhDt = 0.5 * Math.PI * Math.sin(Math.PI * t);
    return {
      y: peakY * h,
      slopeX: (peakY * dhDt) / span,
      kind: bounds.kind,
      sz,
      flatMinX,
      flatMaxX,
      flatHalfWest,
      flatHalfEast,
    };
  }
  const span = bounds.rampEastMaxX - flatMaxX;
  const t = Math.max(0, Math.min(1, (wx - flatMaxX) / span));
  const h = 0.5 * (1 + Math.cos(Math.PI * t));
  const dhDt = -0.5 * Math.PI * Math.sin(Math.PI * t);
  return {
    y: peakY * h,
    slopeX: (peakY * dhDt) / span,
    kind: bounds.kind,
    sz,
    flatMinX,
    flatMaxX,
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
  const xMin = bx === -2 ? 6.0 : -35.0;
  const xMax = bx === -2 ? 35.0 : -6.0;
  if (getWestRailCrossingKind(seed, bz) === 'underpass') {
    out.push({ minX: xMin, maxX: xMax, minZ: -35.0, maxZ: -29.0 });
  }
  if (getWestRailCrossingKind(seed, bz + 1) === 'underpass') {
    out.push({ minX: xMin, maxX: xMax, minZ: 29.0, maxZ: 35.0 });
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

  // 20-block passing sidings: NB (dir = +1) takes East track (-102.65), SB (dir = -1) takes West track (-107.35)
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
 *   SB arrival:       t ∈ [-∞ .. -TERMINAL_HALF_LAYOVER] (q decreasing to 0)
 *   Terminal layover: t ∈ [-TERMINAL_HALF_LAYOVER .. +TERMINAL_HALF_LAYOVER] (q = 0, doors open)
 *   NB departure:     t ∈ [+TERMINAL_HALF_LAYOVER .. +∞] (q increasing from 0)
 *
 * Algebraic meet check (T = 134, L = 120, H = 240, run = 92, dwell = 28):
 *   NB train n dwells at siding k ∈ [134 + 120k - 28, 134 + 120k] = [106 + 120k, 134 + 120k]
 *   SB train n + k + 1 has t_sb = t - 240(k + 1) -> dwells at siding k when
 *     -t_sb ∈ [134 + 120(k-1) + 92, 134 + 120k] = [106 + 120k, 134 + 120k]
 *   EXACT 28.0s simultaneous meet at every siding k >= 1!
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
    atStationIdx: -1,
    atTerminal: false,
    statusLabel: 'SILVER ZEPHYR',
  }
): WestRailTrainState {
  const t = elapsed + WEST_RAIL_PHASE_OFFSET - trainId * WEST_RAIL_HEADWAY;
  const terminalTrack: 0 | 1 = ((trainId % 2) + 2) % 2 === 0 ? 0 : 1;

  let q = 0;
  let dir: 1 | -1 = 1;
  let speedMps = 0;
  let doorOpen = 0;
  let atStationIdx = -1;
  let atTerminal = false;
  let statusLabel = 'SILVER ZEPHYR';

  if (Math.abs(t) <= WEST_RAIL_TERMINAL_HALF_LAYOVER) {
    q = 0;
    dir = t >= 0 ? 1 : -1;
    atStationIdx = 0;
    atTerminal = true;
    doorOpen = evalDoorCurve(t + WEST_RAIL_TERMINAL_HALF_LAYOVER, WEST_RAIL_TERMINAL_HALF_LAYOVER * 2);
    statusLabel = terminalTrack === 0 ? 'UNION WEST · TRACK 1' : 'UNION WEST · TRACK 2';
  } else if (t > WEST_RAIL_TERMINAL_HALF_LAYOVER) {
    dir = 1;
    const tOut = t - WEST_RAIL_TERMINAL_HALF_LAYOVER;
    const legIdx = Math.floor(tOut / WEST_RAIL_LEG_DUR);
    const lt = tOut - legIdx * WEST_RAIL_LEG_DUR;
    if (lt < WEST_RAIL_LEG_RUN_DUR) {
      const m = evalWestRailLegMotion(lt);
      q = legIdx * WEST_RAIL_SIDING_SPACING + m.dist;
      speedMps = m.speed;
      statusLabel = `NORTHBOUND · TO SECTOR ${(legIdx + 1) * WEST_RAIL_SIDING_INTERVAL_BLOCKS}`;
    } else {
      q = (legIdx + 1) * WEST_RAIL_SIDING_SPACING;
      atStationIdx = legIdx + 1;
      doorOpen = evalDoorCurve(lt - WEST_RAIL_LEG_RUN_DUR, WEST_RAIL_SIDING_DWELL);
      statusLabel = `SECTOR ${atStationIdx * WEST_RAIL_SIDING_INTERVAL_BLOCKS} · PASSING SIDING`;
    }
  } else {
    dir = -1;
    const tIn = -t - WEST_RAIL_TERMINAL_HALF_LAYOVER;
    const legIdx = Math.floor(tIn / WEST_RAIL_LEG_DUR);
    const lt = tIn - legIdx * WEST_RAIL_LEG_DUR;
    if (lt < WEST_RAIL_LEG_RUN_DUR) {
      const m = evalWestRailLegMotion(lt);
      q = legIdx * WEST_RAIL_SIDING_SPACING + m.dist;
      speedMps = m.speed;
      statusLabel = legIdx === 0 ? 'SOUTHBOUND · UNION WEST' : `SOUTHBOUND · TO SECTOR ${legIdx * WEST_RAIL_SIDING_INTERVAL_BLOCKS}`;
    } else {
      q = (legIdx + 1) * WEST_RAIL_SIDING_SPACING;
      atStationIdx = legIdx + 1;
      doorOpen = evalDoorCurve(lt - WEST_RAIL_LEG_RUN_DUR, WEST_RAIL_SIDING_DWELL);
      statusLabel = `SECTOR ${atStationIdx * WEST_RAIL_SIDING_INTERVAL_BLOCKS} · PASSING SIDING`;
    }
  }

  const posX = evalWestRailTrackX(q, dir, terminalTrack);
  out.trainId = trainId;
  out.q = q;
  out.z = -q;
  out.x = posX.x;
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
 * Returns all trainIds whose center q could be within `halfWindowM` of `focusQ`
 * at simulation time `elapsed`. Includes terminal layovers, NB departures, and SB arrivals.
 */
export function findActiveWestRailTrainIds(
  elapsed: number,
  focusQ: number,
  halfWindowM = 280.0
): number[] {
  const minQ = Math.max(0, focusQ - halfWindowM);
  const maxQ = Math.max(0, focusQ + halfWindowM);
  const ids = new Set<number>();

  // Helper to add trainIds for a given t-interval [tMin, tMax]
  const pushRange = (tMin: number, tMax: number) => {
    const idLo = Math.floor((elapsed + WEST_RAIL_PHASE_OFFSET - tMax) / WEST_RAIL_HEADWAY);
    const idHi = Math.ceil((elapsed + WEST_RAIL_PHASE_OFFSET - tMin) / WEST_RAIL_HEADWAY);
    for (let id = idLo; id <= idHi; id++) ids.add(id);
  };

  if (minQ <= 60) {
    pushRange(-WEST_RAIL_TERMINAL_HALF_LAYOVER, WEST_RAIL_TERMINAL_HALF_LAYOVER);
  }
  const tLegMin = Math.floor(minQ / WEST_RAIL_SIDING_SPACING) * WEST_RAIL_LEG_DUR;
  const tLegMax = (Math.floor(maxQ / WEST_RAIL_SIDING_SPACING) + 1) * WEST_RAIL_LEG_DUR;
  pushRange(WEST_RAIL_TERMINAL_HALF_LAYOVER + tLegMin, WEST_RAIL_TERMINAL_HALF_LAYOVER + tLegMax);
  pushRange(-WEST_RAIL_TERMINAL_HALF_LAYOVER - tLegMax, -WEST_RAIL_TERMINAL_HALF_LAYOVER - tLegMin);

  return Array.from(ids);
}
