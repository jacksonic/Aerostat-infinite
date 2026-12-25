import {
  GRID_STEP,
  MOUNTAIN_START_BLOCKS,
  STREET_WIDTH,
  WEST_RAIL_TUNNEL_BZ,
  WEST_RAIL_TUNNEL_PORTAL_Z,
  classifyBlockKind,
  isGardenBlock,
  isMountainBlock,
  isWildernessBlock,
} from './shared';
import { isGreenYardBlock } from './greenYardPath';

export { WEST_RAIL_TUNNEL_BZ, WEST_RAIL_TUNNEL_PORTAL_Z };

/**
 * West Rail Silver Streamliner Line ("Silver Zephyr · West Express").
 *
 * Runs northward from Union West Terminal (bx = -1, bz = 0) along existing
 * N-S street sx = -1 (x = -105.0, between bx = -2 and bx = -1), which has no
 * streetcar home route (streetcars sit on sx = 3k and 3k+1).
 *
 * Single-track mainline between 20-block double-track passing sidings
 * (bz = -20, -40, -60, -80, -100, spacing 1400m) before entering the
 * Northern Range Mountain Tunnel at z = -7130.0. Two terminal tracks at
 * Union West (Track 1 at x = -105.0, Track 2 at x = -97.0).
 * All open E-W street crossings are level grade crossings with animated
 * crossing arms and alternating flashing red lights.
 */

export const WEST_RAIL_SX = -1;
export const WEST_RAIL_X = (WEST_RAIL_SX - 0.5) * GRID_STEP; // -105.0
export const WEST_RAIL_TRACK2_X = -97.0; // Union West Terminal East track (8.0m c-t-c clears +33% 4.48m trains + island platform)
export const WEST_RAIL_SIDING_HALF_SEP = 3.15; // East NB -101.85, West SB -108.15 (6.30m c-t-c clears 4.48m trains)
export const WEST_RAIL_GAUGE = 1.435;

export const WEST_RAIL_TERMINAL_BX = -1;
export const WEST_RAIL_TERMINAL_BZ = 0;
export const WEST_RAIL_TERMINAL_BUMPER_Z = 27.6;
export const WEST_RAIL_TERMINAL_CENTER_Q = 48.2; // South end at z=+25.70 (< 27.6 bumper), short Union West platforms align with open coach doors
export const WEST_RAIL_TRACK2_STRAIGHT_Q = 128.0; // z = -128.0 (straight beyond full 147.8m parked consist at Union West)
export const WEST_RAIL_TRACK2_MERGE_Q = 186.0; // z = -186.0 (58m smooth cosine S-curve onto mainline in bz = -3)

export const WEST_RAIL_SIDING_INTERVAL_BLOCKS = 20;
export const WEST_RAIL_SIDING_SPACING = WEST_RAIL_SIDING_INTERVAL_BLOCKS * GRID_STEP; // 1400.0m
export const WEST_RAIL_SIDING_FLAT_HALF = 78.0; // 156.0m straight double-track clears the 147.8m 4-car double-length consist
export const WEST_RAIL_SIDING_TAPER_END = 114.0; // 36.0m cosine S-curve turnout (spans bz_s ± 2; platforms remain short 54m on bz_s)
export const WEST_RAIL_MAX_SIDING_IDX = Math.floor(MOUNTAIN_START_BLOCKS / WEST_RAIL_SIDING_INTERVAL_BLOCKS); // 5 (Sector 100)

export const WEST_RAIL_TUNNEL_PORTAL_Q = -WEST_RAIL_TUNNEL_PORTAL_Z; // 7130.0m
export const WEST_RAIL_TUNNEL_BORE_LEN = 90.0; // Dark lined masonry tunnel extends z = -7130 .. -7220
export const WEST_RAIL_TUNNEL_EJECT_X = WEST_RAIL_X + 6.2; // -98.8m (lit east trackside gravel terrace, ~4m clear of passing train)
export const WEST_RAIL_TUNNEL_EJECT_Z = WEST_RAIL_TUNNEL_PORTAL_Z + 11.5; // -7118.5m (just south of tunnel portal)

export const WEST_RAIL_HEAD_Y = 0.32;
export const WEST_RAIL_FLOOR_Y = 1.62; // 1.30m above railhead -> clears 1.12m wheels & 1.18m flanges cleanly
export const WEST_RAIL_PLATFORM_Y = 1.62;
export const WEST_RAIL_CAB_FLOOR_STEP = 0.90; // Elevated EMD engineer's cab deck above engine hallway
export const WEST_RAIL_CROSSING_DECK_Y = WEST_RAIL_HEAD_Y - 0.024; // 0.296m concrete apron flush under 0.310m planks & 0.320m railheads
export const WEST_RAIL_CROSSING_RAMP_W = 2.40; // Gentle approach ramp (0.00 -> 0.296m) on both sides of level crossing

// Timetable: unhurried mainline express (max speed 17.5 m/s, 48s dwell at terminal & every 20-block siding).
// Each leg (1400m): 12s raised-cosine accel + 68s cruise + 12s decel = 92s exact.
// Exact 48.0s simultaneous passing-siding meets at every siding k >= 1, zero single-track conflicts.
export const WEST_RAIL_MAX_SPEED = 17.5;
export const WEST_RAIL_ACCEL_DUR = 12.0;
export const WEST_RAIL_CRUISE_DUR = 68.0;
export const WEST_RAIL_LEG_RUN_DUR = WEST_RAIL_ACCEL_DUR * 2 + WEST_RAIL_CRUISE_DUR; // 92.0s
export const WEST_RAIL_SIDING_DWELL = 48.0;
export const WEST_RAIL_LEG_DUR = WEST_RAIL_LEG_RUN_DUR + WEST_RAIL_SIDING_DWELL; // 140.0s
export const WEST_RAIL_HEADWAY = 280.0;
export const WEST_RAIL_TERMINAL_HALF_LAYOVER = 24.0; // 48.0s total terminal layover
export const WEST_RAIL_PHASE_OFFSET = -16.0; // At t=0: Train 0 is waiting & boarding at Union West Track 1 for 40s

// Inter-carriage coupling gap (1.40m between car body ends -> >=1.25m body clearance and >=0.07m bellows clearance on sharpest S-curves)
export const WEST_RAIL_INTER_CAR_GAP = 1.40;

// Double-length mainline-scale 4-car luxury silver streamliner consist (147.8m total, 4.48m wide, walkable end-to-end):
//   Car 0: 36.8m EMD E-unit bulldog-nose diesel locomotive (single locomotive, push-pull at either end)
//   Car 1: 35.6m fluted-silver Dining Car
//   Car 2: 35.6m fluted-silver Parlor Lounge Car
//   Car 3: 35.6m fluted-silver Rounded-End Streamliner Observation Car
export const WEST_RAIL_CAR_SPECS = [
  { role: 'loco', sOffset: 55.50, length: 36.8, bogieHalf: 11.8, halfWidth: 2.24 },
  { role: 'diner', sOffset: 17.90, length: 35.6, bogieHalf: 11.5, halfWidth: 2.21 },
  { role: 'lounge', sOffset: -19.10, length: 35.6, bogieHalf: 11.5, halfWidth: 2.21 },
  { role: 'observation', sOffset: -56.10, length: 35.6, bogieHalf: 11.5, halfWidth: 2.21 },
] as const;

export const WEST_RAIL_CONSIST_HALF_LEN = 73.90;

export type WestRailCrossingKind = 'grade' | 'none';

export interface WestRailRoadCrossingEval {
  y: number;
  slopeX: number;
  kind: 'grade';
  sz: number;
  flatMinX: number;
  flatMaxX: number;
  flatHalfWest: number;
  flatHalfEast: number;
}

export interface WestRailGradeCrossingGeom {
  sz: number;
  worldZ: number;
  deckMinX: number;
  deckMaxX: number;
  westGateX: number;
  eastGateX: number;
  trackXs: number[];
}

export interface WestRailGradeCrossingState {
  active: boolean;
  gateProgress: number; // 0 = vertical raised, 1 = horizontal lowered
  flashing: boolean;
  flashSide: 0 | 1;
  geom: WestRailGradeCrossingGeom;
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
  /** True when the single locomotive sits at the South end (-q) and observation car at North (+q); trains run push-pull without turning around. */
  locoAtSouth: boolean;
  terminalTrack: 0 | 1; // 0 = Track 1 West (-105.0), 1 = Track 2 East (-97.0)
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
  return (bx === -2 || bx === -1) && bz <= 0 && bz >= WEST_RAIL_TUNNEL_BZ - 1;
}

export function isWestRailSidingBz(bz: number): boolean {
  return (
    bz < 0 &&
    bz >= -WEST_RAIL_MAX_SIDING_IDX * WEST_RAIL_SIDING_INTERVAL_BLOCKS &&
    bz % WEST_RAIL_SIDING_INTERVAL_BLOCKS === 0
  );
}

/** True for any block touched by the extended 20-block passing siding double-track or turnout (±114m -> bz_s ± 2). */
export function isWestRailSidingTrackBz(bz: number): boolean {
  return (
    isWestRailSidingBz(bz) ||
    isWestRailSidingBz(bz - 1) ||
    isWestRailSidingBz(bz + 1) ||
    isWestRailSidingBz(bz - 2) ||
    isWestRailSidingBz(bz + 2)
  );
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

/**
 * Returns the world-X clearance envelope occupied by West Rail tracks, viaduct decks,
 * and siding platforms at world Z `wz` (or null south of Union West Terminal).
 */
export function getWestRailClearanceXBounds(
  wz: number,
  extraPad = 0
): { minX: number; maxX: number } | null {
  if (wz > WEST_RAIL_TERMINAL_BUMPER_Z + 3.0) return null;
  if (wz < WEST_RAIL_TUNNEL_PORTAL_Z - WEST_RAIL_TUNNEL_BORE_LEN) return null;
  const q = Math.max(0, -wz);

  // Union West Terminal + Track 2 turnout zone
  if (q <= WEST_RAIL_TRACK2_MERGE_Q + 4.0) {
    const t2x = evalWestRailTrackX(q, 1, 1).x;
    const minTrackX = Math.min(WEST_RAIL_X, t2x);
    const maxTrackX = Math.max(WEST_RAIL_X, t2x);
    return {
      minX: minTrackX - 4.4 - extraPad,
      maxX: maxTrackX + 4.4 + extraPad,
    };
  }

  // 20-block passing sidings & siding platforms
  const k = Math.round(q / WEST_RAIL_SIDING_SPACING);
  if (k >= 1 && k <= WEST_RAIL_MAX_SIDING_IDX) {
    const ad = Math.abs(q - k * WEST_RAIL_SIDING_SPACING);
    if (ad <= 30.5) {
      // Covers both parallel tracks (-108.15, -101.85) AND both 3.4m siding platforms (-112.15, -97.85)
      return {
        minX: WEST_RAIL_X - 9.6 - extraPad,
        maxX: WEST_RAIL_X + 9.6 + extraPad,
      };
    }
    if (ad < WEST_RAIL_SIDING_TAPER_END + 4.0) {
      const nbX = evalWestRailTrackX(q, 1, 0).x;
      const sbX = evalWestRailTrackX(q, -1, 0).x;
      return {
        minX: Math.min(nbX, sbX) - 4.4 - extraPad,
        maxX: Math.max(nbX, sbX) + 4.4 + extraPad,
      };
    }
  }

  // Single-track mainline (+33% 4.48m train + viaduct/ballast clearance)
  return {
    minX: WEST_RAIL_X - 4.4 - extraPad,
    maxX: WEST_RAIL_X + 4.4 + extraPad,
  };
}

/**
 * Returns true if world position (wx, wz) falls inside the West Rail track/platform
 * clearance envelope (used to keep fences, balustrades, statues, benches, trees, and
 * plaza/garden props safely off the tracks).
 */
export function isPointInWestRailClearance(wx: number, wz: number, extraPad = 0): boolean {
  const b = getWestRailClearanceXBounds(wz, extraPad);
  if (!b) return false;
  return wx >= b.minX && wx <= b.maxX;
}

// Local copy of E-W street openness (matches streetcarNetwork.isEWStreetOpen without circular imports)
function isCorridorEWStreetOpen(seed: number, bx: number, sz: number): boolean {
  if (sz > 1) return false;
  if (sz === 1) return true;
  const aNoRoad = isMountainBlock(bx, sz - 1) || isWildernessBlock(bx, sz - 1);
  const bNoRoad = isMountainBlock(bx, sz) || isWildernessBlock(bx, sz);
  if (aNoRoad && bNoRoad) return false;
  if (isGardenBlock(seed, bx, sz - 1) && isGardenBlock(seed, bx, sz)) return false;
  const k0 = classifyBlockKind(seed, bx, sz - 1);
  const k1 = classifyBlockKind(seed, bx, sz);
  if (k0 === 'plaza' && k1 === 'plaza') return false;
  void isGreenYardBlock;
  return true;
}

export function getWestRailCrossingKind(seed: number, sz: number): WestRailCrossingKind {
  if (sz > 0 || sz <= -MOUNTAIN_START_BLOCKS) return 'none';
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
  return 'grade';
}

export function getWestRailGradeCrossingGeom(
  seed: number,
  sz: number
): WestRailGradeCrossingGeom | null {
  if (getWestRailCrossingKind(seed, sz) !== 'grade') return null;
  const worldZ = (sz - 0.5) * GRID_STEP;
  const q = -worldZ;

  // Determine active track centerlines at this E-W street
  const trackXs: number[] = [];
  const xMain = evalWestRailTrackX(q, -1, 0).x;
  trackXs.push(xMain);
  if (q < WEST_RAIL_TRACK2_MERGE_Q) {
    const xT2 = evalWestRailTrackX(q, 1, 1).x;
    if (Math.abs(xT2 - xMain) > 0.25) trackXs.push(xT2);
  } else {
    const xNb = evalWestRailTrackX(q, 1, 0).x;
    if (Math.abs(xNb - xMain) > 0.25) trackXs.push(xNb);
  }
  trackXs.sort((a, b) => a - b);

  const minTx = trackXs[0];
  const maxTx = trackXs[trackXs.length - 1];
  const deckMinX = minTx - 2.45;
  const deckMaxX = maxTx + 2.45;
  return {
    sz,
    worldZ,
    deckMinX,
    deckMaxX,
    westGateX: deckMinX - WEST_RAIL_CROSSING_RAMP_W - 0.35,
    eastGateX: deckMaxX + WEST_RAIL_CROSSING_RAMP_W + 0.35,
    trackXs,
  };
}

/**
 * Evaluates the smooth level grade-crossing deck & approach ramp elevation
 * (aligned flush with WEST_RAIL_HEAD_Y = 0.32m rails) so pedestrians and road
 * vehicles ride smoothly up and over the tracks.
 */
export function evalWestRailRoadCrossingY(
  seed: number,
  wx: number,
  wz: number,
  roadHalfPad = 0.2
): WestRailRoadCrossingEval | null {
  if (wz > 10.0) return null;
  if (wx < WEST_RAIL_X - 24.0 || wx > WEST_RAIL_X + 26.0) return null;
  const sz = Math.round(wz / GRID_STEP + 0.5);
  if (sz > 0) return null;
  const szZ = (sz - 0.5) * GRID_STEP;
  if (Math.abs(wz - szZ) > STREET_WIDTH * 0.5 + roadHalfPad) return null;

  const geom = getWestRailGradeCrossingGeom(seed, sz);
  if (!geom) return null;

  const rampW = WEST_RAIL_CROSSING_RAMP_W;
  const deckY = WEST_RAIL_CROSSING_DECK_Y;
  const outerMinX = geom.deckMinX - rampW;
  const outerMaxX = geom.deckMaxX + rampW;
  if (wx < outerMinX || wx > outerMaxX) return null;

  let y = deckY;
  let slopeX = 0;
  if (wx < geom.deckMinX) {
    const u = (wx - outerMinX) / rampW;
    y = u * deckY;
    slopeX = deckY / rampW;
  } else if (wx > geom.deckMaxX) {
    const u = (outerMaxX - wx) / rampW;
    y = u * deckY;
    slopeX = -deckY / rampW;
  }

  return {
    y,
    slopeX,
    kind: 'grade',
    sz,
    flatMinX: geom.deckMinX,
    flatMaxX: geom.deckMaxX,
    flatHalfWest: WEST_RAIL_X - geom.deckMinX,
    flatHalfEast: geom.deckMaxX - WEST_RAIL_X,
  };
}

/**
 * Underpasses have been removed; returns an empty cutout list.
 */
export function getWestRailUnderpassCutoutsForBlock(
  _seed: number,
  _bx: number,
  _bz: number
): WestRailCutoutRect[] {
  return [];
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
    const dxTotal = WEST_RAIL_TRACK2_X - WEST_RAIL_X; // +8.0m
    if (q <= WEST_RAIL_TRACK2_STRAIGHT_Q) {
      return { x: WEST_RAIL_TRACK2_X, dxDq: 0 };
    }
    const span = WEST_RAIL_TRACK2_MERGE_Q - WEST_RAIL_TRACK2_STRAIGHT_Q;
    const t = (q - WEST_RAIL_TRACK2_STRAIGHT_Q) / span;
    const blend = 0.5 * (1 + Math.cos(Math.PI * t));
    const dBlendDq = (-0.5 * Math.PI * Math.sin(Math.PI * t)) / span;
    return { x: WEST_RAIL_X + dxTotal * blend, dxDq: dxTotal * dBlendDq };
  }

  // 20-block passing sidings: NB (dir = +1) takes East track (-101.85), SB (dir = -1) takes West track (-108.15)
  const k = Math.round(q / WEST_RAIL_SIDING_SPACING);
  if (k >= 1 && k <= WEST_RAIL_MAX_SIDING_IDX) {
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
 *   SB arrival:       t ∈ [-∞ .. -TERMINAL_HALF_LAYOVER] (q decreasing to TERMINAL_CENTER_Q)
 *   Terminal layover: t ∈ [-TERMINAL_HALF_LAYOVER .. +TERMINAL_HALF_LAYOVER] (q = TERMINAL_CENTER_Q, doors open)
 *   NB departure:     t ∈ [+TERMINAL_HALF_LAYOVER .. +∞] (q increasing from TERMINAL_CENTER_Q)
 *
 * Algebraic meet check (T = 24, L = 140, H = 280, run = 92, dwell = 48):
 *   NB train n dwells at siding k ∈ [140k - 24, 140k + 24]
 *   SB train n + k has t_sb = t - 280k -> dwells at siding k when
 *     280k - t ∈ [140k - 24, 140k + 24] -> t ∈ [140k - 24, 140k + 24]
 *   EXACT 48.0s simultaneous meet at every siding k >= 1, zero single-track conflicts!
 */
export function evalWestRailTrainById(
  trainId: number,
  elapsed: number,
  out: WestRailTrainState = {
    trainId: 0,
    q: WEST_RAIL_TERMINAL_CENTER_Q,
    z: -WEST_RAIL_TERMINAL_CENTER_Q,
    x: WEST_RAIL_X,
    dir: 1,
    locoAtSouth: false,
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
  // Alternate locomotive end per train (North on Track 1, South on Track 2); trains run push-pull without turning around
  const locoAtSouth = terminalTrack === 1;
  const leg0Scale = (WEST_RAIL_SIDING_SPACING - WEST_RAIL_TERMINAL_CENTER_Q) / WEST_RAIL_SIDING_SPACING;

  let q = WEST_RAIL_TERMINAL_CENTER_Q;
  let dir: 1 | -1 = 1;
  let speedMps = 0;
  let doorOpen = 0;
  let atStationIdx = -1;
  let atTerminal = false;
  let statusLabel = 'SILVER ZEPHYR';

  if (Math.abs(t) <= WEST_RAIL_TERMINAL_HALF_LAYOVER) {
    q = WEST_RAIL_TERMINAL_CENTER_Q;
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
      if (legIdx === 0) {
        q = WEST_RAIL_TERMINAL_CENTER_Q + m.dist * leg0Scale;
        speedMps = m.speed * leg0Scale;
      } else {
        q = legIdx * WEST_RAIL_SIDING_SPACING + m.dist;
        speedMps = m.speed;
      }
      statusLabel =
        legIdx >= WEST_RAIL_MAX_SIDING_IDX
          ? 'NORTHBOUND · MOUNTAIN TUNNEL'
          : `NORTHBOUND · TO SECTOR ${(legIdx + 1) * WEST_RAIL_SIDING_INTERVAL_BLOCKS}`;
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
      if (legIdx === 0) {
        q = WEST_RAIL_TERMINAL_CENTER_Q + m.dist * leg0Scale;
        speedMps = m.speed * leg0Scale;
      } else {
        q = legIdx * WEST_RAIL_SIDING_SPACING + m.dist;
        speedMps = m.speed;
      }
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
  out.locoAtSouth = locoAtSouth;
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
  halfWindowM = 320.0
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

  if (minQ <= 160) {
    pushRange(-WEST_RAIL_TERMINAL_HALF_LAYOVER, WEST_RAIL_TERMINAL_HALF_LAYOVER);
  }
  const tLegMin = Math.floor(minQ / WEST_RAIL_SIDING_SPACING) * WEST_RAIL_LEG_DUR;
  const tLegMax = (Math.floor(maxQ / WEST_RAIL_SIDING_SPACING) + 1) * WEST_RAIL_LEG_DUR;
  pushRange(WEST_RAIL_TERMINAL_HALF_LAYOVER + tLegMin, WEST_RAIL_TERMINAL_HALF_LAYOVER + tLegMax);
  pushRange(-WEST_RAIL_TERMINAL_HALF_LAYOVER - tLegMax, -WEST_RAIL_TERMINAL_HALF_LAYOVER - tLegMin);

  return Array.from(ids);
}

const _crossingTrainScratch = evalWestRailTrainById(0, 0);

/**
 * Evaluates live grade-crossing gate arm angle progress [0=up .. 1=down] and
 * alternating flashing red light state for E-W street `sz` at simulation time `elapsed`.
 */
export function evalWestRailGradeCrossingState(
  seed: number,
  sz: number,
  elapsed: number
): WestRailGradeCrossingState | null {
  const geom = getWestRailGradeCrossingGeom(seed, sz);
  if (!geom) return null;

  const qCross = -geom.worldZ;
  const ids = findActiveWestRailTrainIds(elapsed, qCross, 290.0);
  let gateProgress = 0;

  for (let i = 0; i < ids.length; i++) {
    evalWestRailTrainById(ids[i], elapsed, _crossingTrainScratch);
    const qMin = _crossingTrainScratch.q - WEST_RAIL_CONSIST_HALF_LEN - 1.5;
    const qMax = _crossingTrainScratch.q + WEST_RAIL_CONSIST_HALF_LEN + 1.5;

    let demand = 0;
    if (qMin <= qCross + 10.0 && qMax >= qCross - 10.0) {
      demand = 1.0;
    } else if (
      (_crossingTrainScratch.dir === 1 && qMax < qCross) ||
      (_crossingTrainScratch.dir === -1 && qMin > qCross)
    ) {
      // Approaching crossing: lower smoothly from 155m out to fully closed at 95m out
      const gap = _crossingTrainScratch.dir === 1 ? qCross - qMax : qMin - qCross;
      if (gap < 155.0) {
        const u = Math.max(0, Math.min(1, (155.0 - gap) / 60.0));
        demand = 0.5 * (1 - Math.cos(Math.PI * u));
      }
    } else {
      // Departing crossing: stay closed until 14m clear, then raise smoothly over 34m
      const gap = _crossingTrainScratch.dir === 1 ? qMin - qCross : qCross - qMax;
      if (gap < 48.0) {
        const u = Math.max(0, Math.min(1, (48.0 - gap) / 34.0));
        demand = 0.5 * (1 - Math.cos(Math.PI * u));
      }
    }
    if (demand > gateProgress) gateProgress = demand;
  }

  const flashing = gateProgress > 0.03;
  const flashSide: 0 | 1 = ((Math.floor(elapsed * 3.2) % 2) + 2) % 2 === 0 ? 0 : 1;
  return {
    active: flashing,
    gateProgress,
    flashing,
    flashSide,
    geom,
  };
}

export interface WestRailCrossingVehicleCap {
  maxSpeed: number;
  urgentStop: boolean;
  distToStop: number;
}

/**
 * Computes a speed cap for an E-W vehicle (car, truck/van, or streetcar) approaching an active
 * West Rail level grade crossing so it brakes early and holds behind lowered crossing arms.
 * Returns null if no crossing stop is needed (or if the vehicle is already committed past the arm).
 */
export function evalWestRailCrossingVehicleCap(
  seed: number,
  x: number,
  z: number,
  fwdX: number,
  elapsed: number,
  vehicleHalfLen: number
): WestRailCrossingVehicleCap | null {
  if (Math.abs(fwdX) < 0.45 || z > 10.0) return null;
  if (x < WEST_RAIL_X - 56.0 || x > WEST_RAIL_X + 60.0) return null;
  const sz = Math.round(z / GRID_STEP + 0.5);
  if (sz > 0) return null;
  const szZ = (sz - 0.5) * GRID_STEP;
  if (Math.abs(z - szZ) > 6.5) return null;

  const state = evalWestRailGradeCrossingState(seed, sz, elapsed);
  if (!state || state.gateProgress <= 0.04) return null;

  // Distance from front bumper to the approach stop line just outside the crossing gate arm
  const stopX = fwdX > 0 ? state.geom.westGateX - 1.45 : state.geom.eastGateX + 1.45;
  const distToStop = fwdX > 0 ? stopX - (x + vehicleHalfLen) : (x - vehicleHalfLen) - stopX;
  // Once more than 2.25m past the stop line (front bumper > 0.8m past the lowered gate arm),
  // the vehicle is already committed onto the tracks — let it clear (train collision handles impact).
  if (distToStop < -2.25 || distToStop > 38.0) return null;
  if (distToStop <= 0.65) {
    return { maxSpeed: 0, urgentStop: true, distToStop };
  }
  const brakeSpeed = Math.sqrt(2.0 * 1.95 * Math.max(0, distToStop - 0.5));
  return { maxSpeed: brakeSpeed, urgentStop: distToStop < 2.6, distToStop };
}

export interface WestRailTrainCollisionHit {
  trainId: number;
  trainX: number;
  trainDir: 1 | -1;
  trainSpeed: number;
  /** World X unit direction pushing the vehicle back away from the train (+1 east, -1 west). */
  pushDirX: 1 | -1;
  overlapX: number;
}

const _collisionTrainScratch = evalWestRailTrainById(0, 0);
const WEST_RAIL_TRAIN_HALF_W = 2.24;

/**
 * Checks whether a road or rail vehicle OBB centered at (x, z) with unit forward (fwdX, fwdZ)
 * overlaps any active Silver Zephyr train consist at simulation time `elapsed`.
 */
export function evalWestRailTrainCollision(
  x: number,
  z: number,
  fwdX: number,
  fwdZ: number,
  halfLen: number,
  halfWidth: number,
  elapsed: number
): WestRailTrainCollisionHit | null {
  if (x < WEST_RAIL_X - 24.0 || x > WEST_RAIL_X + 26.0 || z > 34.0) return null;
  const absFx = Math.abs(fwdX);
  const absFz = Math.abs(fwdZ);
  const vehHalfX = halfLen * absFx + halfWidth * absFz;
  const vehHalfZ = halfLen * absFz + halfWidth * absFx;
  const vehQ = -z;

  const ids = findActiveWestRailTrainIds(
    elapsed,
    Math.max(0, vehQ),
    WEST_RAIL_CONSIST_HALF_LEN + vehHalfZ + 8.0
  );
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    evalWestRailTrainById(id, elapsed, _collisionTrainScratch);
    const qMin = _collisionTrainScratch.q - WEST_RAIL_CONSIST_HALF_LEN;
    const qMax = _collisionTrainScratch.q + WEST_RAIL_CONSIST_HALF_LEN;
    if (vehQ + vehHalfZ < qMin - 0.15 || vehQ - vehHalfZ > qMax + 0.15) continue;

    const sampleQ = Math.max(qMin, Math.min(qMax, vehQ));
    const trX = evalWestRailTrackX(
      sampleQ,
      _collisionTrainScratch.dir,
      _collisionTrainScratch.terminalTrack
    ).x;
    const dx = x - trX;
    const overlapX = WEST_RAIL_TRAIN_HALF_W + vehHalfX + 0.18 - Math.abs(dx);
    if (overlapX > 0) {
      let pushDirX: 1 | -1;
      if (Math.abs(dx) < 0.35 && Math.abs(fwdX) > 0.25) {
        pushDirX = fwdX > 0 ? -1 : 1;
      } else {
        pushDirX = dx >= 0 ? 1 : -1;
      }
      return {
        trainId: id,
        trainX: trX,
        trainDir: _collisionTrainScratch.dir,
        trainSpeed: _collisionTrainScratch.speedMps,
        pushDirX,
        overlapX,
      };
    }
  }
  return null;
}



