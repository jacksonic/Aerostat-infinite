import * as THREE from 'three';
import {
  FountainParticleLibrary,
  createFountainParticleLibrary,
} from './fountainParticles';
import { CollisionBox, LightAnchor, RainShelterBox, RainSpoutPoint } from '../../types/world';
import { generateHotelName, hashCoords, mulberry32 } from '../../utils/prng';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildStaticShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import { isGreenYardBlock } from './greenYardPath';
import { isBlueLineStationBlock } from './blueLinePath';
import {
  applyRiverTerrainCarve,
  isRiverBlock,
  isRiverWaterfrontMouthBlock,
} from './riverNetwork';

export const WATERFRONT_BZ = 1;
export const OCEAN_START_BZ = 2;

export const BLOCK_SIZE = 58;
export const STREET_WIDTH = 12;
export const GRID_STEP = BLOCK_SIZE + STREET_WIDTH; // 70m center-to-center

// Three concentric city zones measured in block distance from Union Station (0, 0), 20-block radius per zone
export type CityZone = 'downtown' | 'midtown' | 'country';
export const DOWNTOWN_RADIUS_BLOCKS = 20;
export const MIDTOWN_RADIUS_BLOCKS = 40;

// Distant snow-capped mountain range begins 60 blocks past the country boundary (40 + 60 = 100 blocks = 7000m)
export const COUNTRY_FARM_ONLY_OFFSET_BLOCKS = 12;
export const COUNTRY_SCRUB_MIX_OFFSET_BLOCKS = 20;
export const COUNTRY_WILDERNESS_OFFSET_BLOCKS = 30;
export const COUNTRY_MOUNTAIN_OFFSET_BLOCKS = 60;
export const COUNTRY_FARM_ONLY_BLOCKS = MIDTOWN_RADIUS_BLOCKS + COUNTRY_FARM_ONLY_OFFSET_BLOCKS; // 52 blocks
export const COUNTRY_SCRUB_MIX_BLOCKS = MIDTOWN_RADIUS_BLOCKS + COUNTRY_SCRUB_MIX_OFFSET_BLOCKS; // 60 blocks
export const COUNTRY_WILDERNESS_BLOCKS = MIDTOWN_RADIUS_BLOCKS + COUNTRY_WILDERNESS_OFFSET_BLOCKS; // 70 blocks
export const MOUNTAIN_START_BLOCKS = MIDTOWN_RADIUS_BLOCKS + COUNTRY_MOUNTAIN_OFFSET_BLOCKS; // 100 blocks
export const MOUNTAIN_START_RADIUS = MOUNTAIN_START_BLOCKS * GRID_STEP; // 7000m
export const MOUNTAIN_DEPTH_M = 4000; // Massif spans r = 7000m .. 11000m
export const WEST_RAIL_TUNNEL_BZ = -102;
export const WEST_RAIL_TUNNEL_PORTAL_Z = -7130.0; // Mountain tunnel mouth north of Sector 100 siding

export function getBlockDistanceFromUnion(bx: number, bz: number): number {
  return Math.hypot(bx, bz);
}

export function getCityZone(bx: number, bz: number): CityZone {
  const dist = Math.hypot(bx, bz);
  if (dist <= DOWNTOWN_RADIUS_BLOCKS) return 'downtown';
  if (dist <= MIDTOWN_RADIUS_BLOCKS) return 'midtown';
  return 'country';
}

/** Soft-cornered triangle wave in [-1, 1] with period 2*PI — creates crisp angular spurs & notches without C0 mesh kinks. */
function jaggedTriWave(x: number): number {
  const t = (((x / (Math.PI * 2)) % 1) + 1) % 1;
  const d = t - 0.5;
  // Slightly rounded corner avoids razor-sharp non-differentiable spikes while staying centered around 0
  return 1.05 - 4.0 * Math.sqrt(d * d + 0.0045);
}

/**
 * Deterministic jagged radial distance (meters from Union Station) where the snow-capped
 * mountain range meets the outer wilderness foothills.
 * - Pure function of polar angle `theta` so polar mountain rings align exactly along every ray.
 * - Varies organically by roughly -360m .. +420m (~5-6 blocks) around MOUNTAIN_START_RADIUS (7000m)
 *   using domain-warped multi-scale angular spurs & valleys so the mountain front never forms
 *   a straight line or smooth circular arc, while remaining cleanly resolvable by the polar mesh.
 * - Smoothly anchors to exact MOUNTAIN_START_RADIUS (7000m) across the Silver Zephyr & Alpine
 *   Ski Chalet northern corridor (x in [-340, +60]) so Sector 100 station, tunnel portal,
 *   cableway base station, and summit chalet remain at their exact engineered coordinates.
 */
export function getMountainBoundaryRadiusM(wx: number, wz: number): number {
  const theta = Math.atan2(-wz, wx); // 0 = East, PI/2 = North, PI = West

  // Pure-angle suppression across West Rail (-105) + Ski Chalet (-158 .. -276) northern corridor
  const thetaCorridor = Math.atan2(MOUNTAIN_START_RADIUS, -140.0);
  const arcDistFromCorridor = Math.abs(theta - thetaCorridor) * MOUNTAIN_START_RADIUS;
  const supT = THREE.MathUtils.clamp((arcDistFromCorridor - 200.0) / 260.0, 0, 1);
  const corridorSuppress = supT * supT * (3 - 2 * supT);

  // Domain-warped polar angle breaks symmetry and creates irregular headlands & coves
  const warp = 0.038 * Math.sin(theta * 7.0 + 0.6) + 0.018 * Math.cos(theta * 13.0 - 1.1);
  const tw = theta + warp;

  // Multi-scale jagged spurs & indented wilderness coves (well-resolved angular frequencies k <= 37)
  const broadSpurs = jaggedTriWave(tw * 11.0 + 0.4) * 200.0;
  const midSpurs = jaggedTriWave(tw * 21.0 - 1.3) * 130.0;
  const fineTeeth = jaggedTriWave(tw * 37.0 + 2.1) * 60.0;

  // Sharp rocky promontories jutting further south/inward into the wilderness
  const rA = jaggedTriWave(tw * 15.0 + 1.7);
  const rB = jaggedTriWave(tw * 29.0 - 2.4);
  const ridgeA = Math.max(0, 1.0 - Math.sqrt(rA * rA + 0.02));
  const ridgeB = Math.max(0, 1.0 - Math.sqrt(rB * rB + 0.02));
  const promontoryPush = -(Math.pow(ridgeA, 1.6) * 125.0 + Math.pow(ridgeB, 1.7) * 60.0) + 55.0;

  const rawOffset = broadSpurs + midSpurs + fineTeeth + promontoryPush;
  const clampedOffset = THREE.MathUtils.clamp(rawOffset, -380.0, 420.0);
  return MOUNTAIN_START_RADIUS + clampedOffset * corridorSuppress;
}

/** Signed radial distance (meters) past the jagged mountain foot (< 0 wilderness, >= 0 mountain). */
export function getSignedMountainDistM(wx: number, wz: number): number {
  return Math.hypot(wx, wz) - getMountainBoundaryRadiusM(wx, wz);
}

export function isMountainBlock(bx: number, bz: number): boolean {
  if (bz >= WATERFRONT_BZ) return false;
  // Keep West Rail corridor Sector 100 anchored at bz = -100
  if (bx === -2 || bx === -1) {
    return Math.hypot(bx, bz) >= MOUNTAIN_START_BLOCKS;
  }
  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  // Fast reject well inside wilderness or deep inside mountain massif
  const rCenter = Math.hypot(cx, cz);
  if (rCenter < MOUNTAIN_START_RADIUS - 480.0) return false;
  if (rCenter > MOUNTAIN_START_RADIUS + 540.0) return true;

  // Require center + all 4 block corners to lie past the jagged mountain foot so wilderness
  // terrain covers every single point with signed distance < 0 with zero gaps.
  const half = GRID_STEP * 0.5;
  return (
    getSignedMountainDistM(cx, cz) >= 12.0 &&
    getSignedMountainDistM(cx - half, cz - half) >= 0.0 &&
    getSignedMountainDistM(cx + half, cz - half) >= 0.0 &&
    getSignedMountainDistM(cx - half, cz + half) >= 0.0 &&
    getSignedMountainDistM(cx + half, cz + half) >= 0.0
  );
}

/** True for pure roadless wilderness blocks (30 blocks past country boundary up to the jagged mountain foot). */
export function isWildernessBlock(bx: number, bz: number): boolean {
  if (bz >= WATERFRONT_BZ) return false;
  return Math.hypot(bx, bz) >= COUNTRY_WILDERNESS_BLOCKS && !isMountainBlock(bx, bz);
}

// 45° NW–SE Diagonal Red Line Subway constants (along x = z, bx === bz)
export const DIAG_ROT_Y = -Math.PI / 4; // +u = (+SQRT1_2, 0, +SQRT1_2), +v = (-SQRT1_2, 0, +SQRT1_2)
export const DIAG_FLOOR_Y = -16.0;
export const DIAG_MEZZ_Y = -10.5;
export const DIAG_TRACK_V = 6.0;
export const DIAG_PLAT_HALF_U = 24.5;
export const DIAG_PLAT_HALF_V = 4.25;
export const DIAG_HALF_SPAN_U = (GRID_STEP / 2) * Math.SQRT2; // 49.497474683m per diagonal block
export const DIAG_STATION_SPACING = GRID_STEP * 2 * Math.SQRT2; // 197.989898732m station-to-station

// Red Line NW country-zone transition:
// - Last underground station at (-28, -28) (dist 39.6 <= 40)
// - Curved climbing underground tunnel beneath normal country block (-29, -29)
// - Axis-aligned row bz = -29 (rotY = 0):
//   - (-30, -29): Single tunnel portal & open-cut surface ramp
//   - (-31, -29): Switching yard throat & Yardmaster Control Tower
//   - (-32, -29): Storage yard & Carhouse Repair Workshop
//   - (-33, -29): 180° surface turnaround balloon loop
export const RED_LINE_MAX_STATION_B = -28;
export const RED_LINE_MAX_STATION_IDX = Math.abs(RED_LINE_MAX_STATION_B) / 2; // 14
export const RED_YARD_ROW_BZ = -29;
export const RED_YARD_ROW_Z = RED_YARD_ROW_BZ * GRID_STEP; // -2030.0
export const RED_YARD_CURVE_BX = -29;
export const RED_YARD_PORTAL_BX = -30;
export const RED_YARD_THROAT_BX = -31;
export const RED_YARD_STORAGE_BX = -32;
export const RED_YARD_LOOP_BX = -33;
export const RED_YARD_MIN_BX = RED_YARD_LOOP_BX;

export function isRedLineCurvedTunnelBlock(bx: number, bz: number): boolean {
  return bx === RED_YARD_CURVE_BX && bz === RED_YARD_ROW_BZ;
}

export function isRedLineSurfaceRampBlock(bx: number, bz: number): boolean {
  return bz === RED_YARD_ROW_BZ && bx === RED_YARD_PORTAL_BX;
}

export function isRedLineSwitchingYardBlock(bx: number, bz: number): boolean {
  return bz === RED_YARD_ROW_BZ && bx <= RED_YARD_THROAT_BX && bx >= RED_YARD_MIN_BX;
}

export function isDiagonalRedLineStation(bx: number, bz: number): boolean {
  return bx === bz && bx % 2 === 0 && bz <= 0 && bx >= RED_LINE_MAX_STATION_B && !isRiverBlock(bx, bz);
}

export function isDiagonalRedLineTunnel(bx: number, bz: number): boolean {
  return bx === bz && (bx % 2 !== 0 || isRiverBlock(bx, bz)) && bz < 0 && bx > RED_LINE_MAX_STATION_B;
}

export function isDiagonalRedLineTerminusStub(bx: number, bz: number): boolean {
  return bx === 1 && bz === 1;
}

// Green Line E-W Subway country-zone termination (terminates in underground balloon loop at country border)
export function getGreenLineMaxAbsBx(bz: number): number {
  if (bz > 0 || bz % 2 !== 0) return -1;
  const rSq = MIDTOWN_RADIUS_BLOCKS * MIDTOWN_RADIUS_BLOCKS - bz * bz;
  if (rSq < 0) return -1;
  return Math.floor(Math.sqrt(rSq) / 2) * 2;
}

export function isGreenLineSubwayBlock(bx: number, bz: number): boolean {
  const maxAbs = getGreenLineMaxAbsBx(bz);
  return maxAbs >= 0 && Math.abs(bx) <= maxAbs;
}

export function isGreenLineTerminusLoop(bx: number, bz: number): boolean {
  const maxAbs = getGreenLineMaxAbsBx(bz);
  return maxAbs >= 0 && Math.abs(bx) === maxAbs + 1;
}

export const GREEN_LOOP_CENTER_Z = 9.4;
export const GREEN_LOOP_TRACK_HALF_SEP = 2.7; // north track = 6.7, south track = 12.1
export const GREEN_LOOP_JOIN_LOCAL_X = 25.0; // 10m inside entry edge (±35)
export const GREEN_LOOP_FILLET_R = 12.0;
export const GREEN_LOOP_RADIUS = 16.0;
export const GREEN_LOOP_ALPHA = Math.acos(
  (GREEN_LOOP_TRACK_HALF_SEP + GREEN_LOOP_FILLET_R) / (GREEN_LOOP_RADIUS + GREEN_LOOP_FILLET_R)
);
export const GREEN_LOOP_ARC1_LEN = GREEN_LOOP_FILLET_R * GREEN_LOOP_ALPHA;
export const GREEN_LOOP_ARC2_LEN = GREEN_LOOP_RADIUS * (Math.PI + 2 * GREEN_LOOP_ALPHA);
export const GREEN_LOOP_LEN = 2 * GREEN_LOOP_ARC1_LEN + GREEN_LOOP_ARC2_LEN;
export const GREEN_LOOP_APPROACH_LEN = GRID_STEP - GREEN_LOOP_JOIN_LOCAL_X; // 45.0m from last station center to loop join
export const GREEN_LOOP_TOTAL_LEN = 2 * GREEN_LOOP_APPROACH_LEN + GREEN_LOOP_LEN;

export interface GreenLoopPoint {
  x: number;
  z: number;
  tx: number;
  tz: number;
  curvature: number;
}

/**
 * Evaluates exact C1-continuous block-local position, unit tangent, and signed curvature
 * along the underground Green Line terminus balloon loop on block `bx = dir * (maxAbsBx + 1)`.
 * - `fromSouthTrack = false`: s = 0 enters on north track (z = 6.7, tx = dir), exits on south track (z = 12.1, tx = -dir).
 * - `fromSouthTrack = true`:  s = 0 enters on south track (z = 12.1, tx = dir), exits on north track (z = 6.7, tx = -dir).
 */
export function evalGreenTerminusLoopLocal(
  dir: 1 | -1,
  s: number,
  fromSouthTrack = false,
  out: GreenLoopPoint = { x: 0, z: 0, tx: 1, tz: 0, curvature: 0 }
): GreenLoopPoint {
  const sClamped = Math.max(0, Math.min(GREEN_LOOP_LEN, s));
  const sEff = fromSouthTrack ? GREEN_LOOP_LEN - sClamped : sClamped;
  const joinLocalX = -dir * GREEN_LOOP_JOIN_LOCAL_X;
  const centerLocalX =
    joinLocalX + dir * (GREEN_LOOP_RADIUS + GREEN_LOOP_FILLET_R) * Math.sin(GREEN_LOOP_ALPHA);

  let lx: number;
  let lz: number;
  let tx: number;
  let tz: number;
  let curvature: number;

  if (sEff < GREEN_LOOP_ARC1_LEN) {
    const th = sEff / GREEN_LOOP_FILLET_R;
    const c = Math.cos(th);
    const sn = Math.sin(th);
    lx = joinLocalX + dir * GREEN_LOOP_FILLET_R * sn;
    lz = GREEN_LOOP_CENTER_Z - (GREEN_LOOP_TRACK_HALF_SEP + GREEN_LOOP_FILLET_R) + GREEN_LOOP_FILLET_R * c;
    tx = dir * c;
    tz = -sn;
    curvature = -dir / GREEN_LOOP_FILLET_R;
  } else if (sEff <= GREEN_LOOP_ARC1_LEN + GREEN_LOOP_ARC2_LEN) {
    const phi =
      -Math.PI * 0.5 - GREEN_LOOP_ALPHA + (sEff - GREEN_LOOP_ARC1_LEN) / GREEN_LOOP_RADIUS;
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    lx = centerLocalX + dir * GREEN_LOOP_RADIUS * c;
    lz = GREEN_LOOP_CENTER_Z + GREEN_LOOP_RADIUS * sn;
    tx = -dir * sn;
    tz = c;
    curvature = dir / GREEN_LOOP_RADIUS;
  } else {
    const b = (GREEN_LOOP_LEN - sEff) / GREEN_LOOP_FILLET_R;
    const c = Math.cos(b);
    const sn = Math.sin(b);
    lx = joinLocalX + dir * GREEN_LOOP_FILLET_R * sn;
    lz = GREEN_LOOP_CENTER_Z + (GREEN_LOOP_TRACK_HALF_SEP + GREEN_LOOP_FILLET_R) - GREEN_LOOP_FILLET_R * c;
    tx = -dir * c;
    tz = -sn;
    curvature = -dir / GREEN_LOOP_FILLET_R;
  }

  if (fromSouthTrack) {
    tx = -tx;
    tz = -tz;
    curvature = -curvature;
  }

  out.x = lx;
  out.z = lz;
  out.tx = tx;
  out.tz = tz;
  out.curvature = curvature;
  return out;
}

/**
 * Evaluates world position, unit tangent, and curvature along the full Green Line terminus
 * turnaround path from the last station center (`sTotal = 0`) into the balloon loop and back
 * to the last station center on the opposite track (`sTotal = GREEN_LOOP_TOTAL_LEN`).
 * Linearly extrapolates along the straight station tracks for bogies overhanging either end.
 */
export function evalGreenTerminusLoopWorld(
  lineZ: number,
  maxAbsBx: number,
  dir: 1 | -1,
  fromSouthTrack: boolean,
  sTotal: number,
  out: GreenLoopPoint = { x: 0, z: 0, tx: 1, tz: 0, curvature: 0 }
): GreenLoopPoint {
  const stationWorldX = dir * maxAbsBx * GRID_STEP;
  const loopBlockWorldX = dir * (maxAbsBx + 1) * GRID_STEP;
  const inLocalZ = fromSouthTrack
    ? GREEN_LOOP_CENTER_Z + GREEN_LOOP_TRACK_HALF_SEP
    : GREEN_LOOP_CENTER_Z - GREEN_LOOP_TRACK_HALF_SEP;
  const outLocalZ = fromSouthTrack
    ? GREEN_LOOP_CENTER_Z - GREEN_LOOP_TRACK_HALF_SEP
    : GREEN_LOOP_CENTER_Z + GREEN_LOOP_TRACK_HALF_SEP;

  if (sTotal <= GREEN_LOOP_APPROACH_LEN) {
    out.x = stationWorldX + dir * sTotal;
    out.z = lineZ + inLocalZ;
    out.tx = dir;
    out.tz = 0;
    out.curvature = 0;
    return out;
  }
  if (sTotal < GREEN_LOOP_APPROACH_LEN + GREEN_LOOP_LEN) {
    evalGreenTerminusLoopLocal(dir, sTotal - GREEN_LOOP_APPROACH_LEN, fromSouthTrack, out);
    out.x += loopBlockWorldX;
    out.z += lineZ;
    return out;
  }
  const sExit = sTotal - (GREEN_LOOP_APPROACH_LEN + GREEN_LOOP_LEN);
  const joinWorldX = stationWorldX + dir * GREEN_LOOP_APPROACH_LEN;
  out.x = joinWorldX - dir * sExit;
  out.z = lineZ + outLocalZ;
  out.tx = -dir;
  out.tz = 0;
  out.curvature = 0;
  return out;
}

// Streetcar route country-zone boundaries (active routes inside 40-block radius, north loop at country edge)
export function isStreetcarRouteActive(routeIdx: number): boolean {
  const southHomeSx = routeIdx * 3;
  const northHomeSx = southHomeSx + 1;
  return (
    Math.abs(southHomeSx) <= MIDTOWN_RADIUS_BLOCKS - 1 &&
    Math.abs(northHomeSx) <= MIDTOWN_RADIUS_BLOCKS
  );
}

export function getStreetcarRouteNorthLimitSz(routeIdx: number): number {
  const southHomeSx = routeIdx * 3;
  const northHomeSx = southHomeSx + 1;
  const worstSx = Math.max(Math.abs(southHomeSx), Math.abs(northHomeSx));
  const maxN = Math.floor(Math.sqrt(Math.max(0, MIDTOWN_RADIUS_BLOCKS * MIDTOWN_RADIUS_BLOCKS - worstSx * worstSx)));
  return -Math.max(4, Math.floor(maxN / 2) * 2);
}

// 45° NW–SE Diagonal Red Line Harbourfront Loop constants centered on block (1, 1)
export const RED_LOOP_CENTER_X = GRID_STEP; // 70.0
export const RED_LOOP_CENTER_Z = GRID_STEP; // 70.0
export const RED_LOOP_CENTER_U = 2 * DIAG_HALF_SPAN_U; // 98.994949366
export const RED_LOOP_RADIUS = 21.0;
export const RED_LOOP_FILLET_R = 17.0;
export const RED_LOOP_ALPHA = Math.acos(
  (DIAG_TRACK_V + RED_LOOP_FILLET_R) / (RED_LOOP_RADIUS + RED_LOOP_FILLET_R)
);
export const RED_LOOP_JOIN_U =
  RED_LOOP_CENTER_U - (RED_LOOP_RADIUS + RED_LOOP_FILLET_R) * Math.sin(RED_LOOP_ALPHA);
export const RED_LOOP_ARC1_LEN = RED_LOOP_FILLET_R * RED_LOOP_ALPHA;
export const RED_LOOP_ARC2_LEN = RED_LOOP_RADIUS * (Math.PI + 2 * RED_LOOP_ALPHA);
export const RED_LOOP_LEN = 2 * RED_LOOP_ARC1_LEN + RED_LOOP_ARC2_LEN;
export const RED_UNION_Q = RED_LOOP_JOIN_U + RED_LOOP_LEN * 0.5;

export const RED_LOOP_STAIR_CORE_R = 0.5;
export const RED_LOOP_STAIR_OUTER_R = 2.2;
export const RED_LOOP_STAIR_TURNS = 3 + 7 / 12;
export const RED_LOOP_STAIR_START_ANGLE = -0.75 * Math.PI;
export const RED_LOOP_STAIR_TOP_ANGLE = (5 / 12) * Math.PI;

// 45° SW–NE Yellow Line 1930s Hanging Monorail constants (along x = -z, bx === -bz, 90° to Red Line)
export const MONO_ROT_Y = Math.PI / 4; // +u = (+SQRT1_2, 0, -SQRT1_2) NE, +v = (+SQRT1_2, 0, +SQRT1_2) SE
export const MONO_FLOOR_Y = 11.6; // Walkable suspended car floor & open gallery platform
export const MONO_RAIL_Y = 15.65; // Overhead running rail & pendulum rocking pivot
export const MONO_TRUSS_TOP_Y = 17.35; // Top of riveted 1930s steel truss guideway (< Union nave 18.6)
export const MONO_TRACK_V = 2.55; // Track 0 NW (NE-bound) at -2.55, Track 1 SE (SW-bound) at +2.55
export const MONO_PLAT_INNER_V = 4.02;
export const MONO_PLAT_OUTER_V = 7.50;
export const MONO_PLAT_HALF_U = 17.5;
export const MONO_TUNNEL_MIN_Y = 10.75;
export const MONO_TUNNEL_MAX_Y = 17.75;
export const MONO_TUNNEL_HALF_V = 4.65;
export const MONO_HALF_SPAN_U = (GRID_STEP / 2) * Math.SQRT2; // 49.497474683m per diagonal block
export const MONO_STATION_SPACING = GRID_STEP * 4 * Math.SQRT2; // 395.979797464m station-to-station

export const MONO_BOGIE_HALF_BASE = 3.40;
export const MONO_LOOP_JOIN_U = -160.0; // 11.5m past seawall (u = -148.49), over open water
export const MONO_LOOP_FILLET_R = 24.0;
export const MONO_LOOP_RADIUS = 30.0; // 60m diameter turnaround loop over harbor ocean
export const MONO_LOOP_ALPHA = Math.acos(
  (MONO_TRACK_V + MONO_LOOP_FILLET_R) / (MONO_LOOP_RADIUS + MONO_LOOP_FILLET_R)
);
export const MONO_LOOP_CENTER_U =
  MONO_LOOP_JOIN_U - (MONO_LOOP_RADIUS + MONO_LOOP_FILLET_R) * Math.sin(MONO_LOOP_ALPHA);
export const MONO_LOOP_ARC1_LEN = MONO_LOOP_FILLET_R * MONO_LOOP_ALPHA;
export const MONO_LOOP_ARC2_LEN = MONO_LOOP_RADIUS * (Math.PI + 2 * MONO_LOOP_ALPHA);
export const MONO_LOOP_LEN = 2 * MONO_LOOP_ARC1_LEN + MONO_LOOP_ARC2_LEN;
export const MONO_UNION_Q = Math.abs(MONO_LOOP_JOIN_U) + MONO_LOOP_LEN * 0.5;

// Yellow Monorail NE country-zone turnaround loop on block (29, -29) (last station at (28, -28), dist 39.6 <= 40)
export const MONO_NORTH_MAX_STATION_BX = 28;
export const MONO_NORTH_LOOP_BX = 29;
export const MONO_NORTH_LOOP_FILLET_R = 16.0;
export const MONO_NORTH_LOOP_RADIUS = 22.0;
export const MONO_NORTH_LOOP_ALPHA = Math.acos(
  (MONO_TRACK_V + MONO_NORTH_LOOP_FILLET_R) / (MONO_NORTH_LOOP_RADIUS + MONO_NORTH_LOOP_FILLET_R)
);
export const MONO_NORTH_LOOP_JOIN_U = MONO_NORTH_LOOP_BX * 2 * MONO_HALF_SPAN_U - 32.0;
export const MONO_NORTH_LOOP_CENTER_U =
  MONO_NORTH_LOOP_JOIN_U + (MONO_NORTH_LOOP_RADIUS + MONO_NORTH_LOOP_FILLET_R) * Math.sin(MONO_NORTH_LOOP_ALPHA);
export const MONO_NORTH_LOOP_ARC1_LEN = MONO_NORTH_LOOP_FILLET_R * MONO_NORTH_LOOP_ALPHA;
export const MONO_NORTH_LOOP_ARC2_LEN = MONO_NORTH_LOOP_RADIUS * (Math.PI + 2 * MONO_NORTH_LOOP_ALPHA);
export const MONO_NORTH_LOOP_LEN = 2 * MONO_NORTH_LOOP_ARC1_LEN + MONO_NORTH_LOOP_ARC2_LEN;

export interface MonoTrackPoint {
  x: number;
  z: number;
  tx: number;
  tz: number;
  u: number;
  v: number;
  tu: number;
  tv: number;
  curvature: number;
}

// Red Line NW 45° curved climbing tunnel (NW corner of (-28,-28) -> axis-aligned row bz = -29),
// open-cut ramp on (-30,-29), yard leads across (-31..-32,-29), and 180° surface balloon loop on (-33,-29)
export const RED_NW_CURVE_JOIN_X = (RED_LINE_MAX_STATION_B - 0.5) * GRID_STEP; // -1995.0
export const RED_NW_CURVE_JOIN_Z = (RED_LINE_MAX_STATION_B - 0.5) * GRID_STEP; // -1995.0
export const RED_NW_CURVE_JOIN_U = (RED_NW_CURVE_JOIN_X + RED_NW_CURVE_JOIN_Z) * Math.SQRT1_2;
export const RED_NW_CURVE_RADIUS = (RED_NW_CURVE_JOIN_Z - RED_YARD_ROW_Z) / (1 - Math.SQRT1_2); // 119.4975m
export const RED_NW_CURVE_CX = RED_NW_CURVE_JOIN_X - RED_NW_CURVE_RADIUS * Math.SQRT1_2; // -2079.4975m
export const RED_NW_CURVE_CZ = RED_NW_CURVE_JOIN_Z + RED_NW_CURVE_RADIUS * Math.SQRT1_2; // -1910.5025m
export const RED_NW_CURVE_CENTER_LEN = RED_NW_CURVE_RADIUS * (Math.PI / 4); // 93.8531m
export const RED_NW_CURVE_OUT_R = RED_NW_CURVE_RADIUS + DIAG_TRACK_V; // 125.4975m (outbound north track)
export const RED_NW_CURVE_IN_R = RED_NW_CURVE_RADIUS - DIAG_TRACK_V; // 113.4975m (inbound south track)
export const RED_NW_CURVE_OUT_LEN = RED_NW_CURVE_OUT_R * (Math.PI / 4); // 98.5655m
export const RED_NW_CURVE_IN_LEN = RED_NW_CURVE_IN_R * (Math.PI / 4); // 89.1407m
export const RED_NW_CURVE_SEAM_X = (RED_YARD_CURVE_BX - 0.5) * GRID_STEP; // -2065.0
export const RED_NW_CURVE_SEAM_THETA =
  Math.acos((RED_NW_CURVE_SEAM_X - RED_NW_CURVE_CX) / RED_NW_CURVE_RADIUS) - Math.PI / 4;

export const RED_YARD_PORTAL_WORLD_X = RED_YARD_PORTAL_BX * GRID_STEP + 19.0; // -2081.0
export const RED_YARD_RAMP_TOP_WORLD_X = RED_YARD_PORTAL_BX * GRID_STEP - 32.0; // -2132.0
export const RED_YARD_RAMP_TOTAL_S =
  RED_NW_CURVE_CENTER_LEN + (RED_NW_CURVE_CX - RED_YARD_RAMP_TOP_WORLD_X); // 146.3556m
export const RED_UNDERGROUND_RAIL_Y = DIAG_FLOOR_Y - 1.02; // -17.02
export const RED_YARD_SURFACE_RAIL_Y = 0.26;
export const RED_YARD_SURFACE_FLOOR_Y = RED_YARD_SURFACE_RAIL_Y + 1.02; // 1.28

export const RED_YARD_LOOP_JOIN_LOCAL_X = 24.0;
export const RED_YARD_LOOP_JOIN_WORLD_X =
  RED_YARD_LOOP_BX * GRID_STEP + RED_YARD_LOOP_JOIN_LOCAL_X; // -2286.0
export const RED_YARD_LOOP_FILLET_R = 14.0;
export const RED_YARD_LOOP_RADIUS = 20.0;
export const RED_YARD_LOOP_ALPHA = Math.acos(
  (DIAG_TRACK_V + RED_YARD_LOOP_FILLET_R) / (RED_YARD_LOOP_RADIUS + RED_YARD_LOOP_FILLET_R)
);
export const RED_YARD_LOOP_CENTER_WORLD_X =
  RED_YARD_LOOP_JOIN_WORLD_X -
  (RED_YARD_LOOP_RADIUS + RED_YARD_LOOP_FILLET_R) * Math.sin(RED_YARD_LOOP_ALPHA);
export const RED_YARD_LOOP_ARC1_LEN = RED_YARD_LOOP_FILLET_R * RED_YARD_LOOP_ALPHA;
export const RED_YARD_LOOP_ARC2_LEN =
  RED_YARD_LOOP_RADIUS * (Math.PI + 2 * RED_YARD_LOOP_ALPHA);
export const RED_YARD_LOOP_LEN = 2 * RED_YARD_LOOP_ARC1_LEN + RED_YARD_LOOP_ARC2_LEN;
export const RED_YARD_STRAIGHT_LEN = RED_NW_CURVE_CX - RED_YARD_LOOP_JOIN_WORLD_X; // 206.5025m

// Cumulative q milestones around the closed Red Line loop (q = 0 at SE Harbourfront apex)
export const RED_NW_Q1 = RED_LOOP_LEN * 0.5 + (RED_LOOP_JOIN_U - RED_NW_CURVE_JOIN_U);
export const RED_NW_Q2 = RED_NW_Q1 + RED_NW_CURVE_OUT_LEN;
export const RED_NW_Q3 = RED_NW_Q2 + RED_YARD_STRAIGHT_LEN;
export const RED_NW_Q4 = RED_NW_Q3 + RED_YARD_LOOP_LEN;
export const RED_NW_Q5 = RED_NW_Q4 + RED_YARD_STRAIGHT_LEN;
export const RED_NW_Q6 = RED_NW_Q5 + RED_NW_CURVE_IN_LEN;
export const RED_FULL_CYCLE_Q = RED_NW_Q6 + RED_NW_Q1;
export const RED_LAST_STATION_Q = RED_UNION_Q + RED_LINE_MAX_STATION_IDX * DIAG_STATION_SPACING;
export const RED_YARD_ROUNDTRIP_DIST = RED_FULL_CYCLE_Q - 2 * RED_LAST_STATION_Q;

const RED_RAMP_EASE_START = 18.0;
const RED_RAMP_EASE_END = 18.0;

/** Smooth C1 ramp fraction in [0, 1] as a function of centerline climb distance sCenter from P0 (-1995,-1995). */
export function evalRedRampFracAtCenterS(sCenter: number): number {
  if (sCenter <= 0) return 0;
  if (sCenter >= RED_YARD_RAMP_TOTAL_S) return 1;
  const d0 = RED_RAMP_EASE_START;
  const d1 = RED_RAMP_EASE_END;
  const L = RED_YARD_RAMP_TOTAL_S;
  const effSpan = L - 0.5 * (d0 + d1);
  if (sCenter < d0) {
    return (0.5 * sCenter * sCenter) / (d0 * effSpan);
  }
  if (sCenter > L - d1) {
    const rem = L - sCenter;
    return 1 - (0.5 * rem * rem) / (d1 * effSpan);
  }
  return (sCenter - 0.5 * d0) / effSpan;
}

/** Rail-top world Y at centerline climb distance sCenter from P0 (-1995,-1995). */
export function evalRedRailYAtCenterS(sCenter: number): number {
  const f = evalRedRampFracAtCenterS(sCenter);
  return RED_UNDERGROUND_RAIL_Y + (RED_YARD_SURFACE_RAIL_Y - RED_UNDERGROUND_RAIL_Y) * f;
}

/** Normalizes any Red Line arc-length coordinate q onto the single closed loop [-RED_NW_Q1, RED_NW_Q6). */
export function wrapRedTrackQ(q: number): number {
  if (q >= -RED_NW_Q1 && q < RED_NW_Q6) return q;
  return ((((q + RED_NW_Q1) % RED_FULL_CYCLE_Q) + RED_FULL_CYCLE_Q) % RED_FULL_CYCLE_Q) - RED_NW_Q1;
}

/** Exact C1-continuous Red Line train floor world Y at closed-loop coordinate q. */
export function evalRedTrackFloorY(q: number): number {
  const qw = wrapRedTrackQ(q);
  if (qw <= RED_NW_Q1) return DIAG_FLOOR_Y;
  let sCenter: number;
  if (qw <= RED_NW_Q2) {
    const theta = (qw - RED_NW_Q1) / RED_NW_CURVE_OUT_R;
    sCenter = RED_NW_CURVE_RADIUS * theta;
  } else if (qw <= RED_NW_Q3) {
    sCenter = RED_NW_CURVE_CENTER_LEN + (qw - RED_NW_Q2);
  } else if (qw <= RED_NW_Q4) {
    return RED_YARD_SURFACE_FLOOR_Y;
  } else if (qw <= RED_NW_Q5) {
    sCenter = RED_NW_CURVE_CENTER_LEN + (RED_NW_Q5 - qw);
  } else {
    const theta = Math.PI / 4 - (qw - RED_NW_Q5) / RED_NW_CURVE_IN_R;
    sCenter = RED_NW_CURVE_RADIUS * theta;
  }
  return evalRedRailYAtCenterS(sCenter) + 1.02;
}

/**
 * Evaluates exact C1-continuous world position, tangent, (u,v) track coordinates,
 * and signed curvature along the complete closed Red Line loop:
 * - Harbourfront SE Loop on (1, 1) (q = 0 at SE apex)
 * - Diagonal underground mainline (0, 0) .. (-28, -28)
 * - 45° curved climbing tunnel beneath (-29, -29) -> single portal on (-30, -29)
 * - Axis-aligned switching yard leads across (-31..-32, -29)
 * - 180° surface turnaround balloon loop on (-33, -29)
 */
export function evalRedTrackPoint(
  q: number,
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
  const qw = wrapRedTrackQ(q);
  const halfLoop = RED_LOOP_LEN * 0.5;
  const halfArc2 = RED_LOOP_ARC2_LEN * 0.5;

  if (qw > RED_NW_Q1) {
    let x: number;
    let z: number;
    let tx: number;
    let tz: number;
    let curvature: number;

    if (qw <= RED_NW_Q2) {
      // Outbound 45° curved tunnel (radius R + 6, turning left from NW to due West)
      const theta = (qw - RED_NW_Q1) / RED_NW_CURVE_OUT_R;
      const phi = Math.PI / 4 + theta;
      x = RED_NW_CURVE_CX + RED_NW_CURVE_OUT_R * Math.cos(phi);
      z = RED_NW_CURVE_CZ - RED_NW_CURVE_OUT_R * Math.sin(phi);
      tx = -Math.sin(phi);
      tz = -Math.cos(phi);
      curvature = -1 / RED_NW_CURVE_OUT_R;
    } else if (qw <= RED_NW_Q3) {
      // Outbound straight West ramp + yard north lead (z = -2036.0)
      const s = qw - RED_NW_Q2;
      x = RED_NW_CURVE_CX - s;
      z = RED_YARD_ROW_Z - DIAG_TRACK_V;
      tx = -1;
      tz = 0;
      curvature = 0;
    } else if (qw <= RED_NW_Q4) {
      // 180° surface turnaround balloon loop on (-33, -29)
      const s = qw - RED_NW_Q3;
      const arc1End = RED_YARD_LOOP_ARC1_LEN;
      const arc2End = arc1End + RED_YARD_LOOP_ARC2_LEN;
      if (s < arc1End) {
        const gamma = s / RED_YARD_LOOP_FILLET_R;
        x = RED_YARD_LOOP_JOIN_WORLD_X - RED_YARD_LOOP_FILLET_R * Math.sin(gamma);
        z =
          RED_YARD_ROW_Z -
          (DIAG_TRACK_V + RED_YARD_LOOP_FILLET_R) +
          RED_YARD_LOOP_FILLET_R * Math.cos(gamma);
        tx = -Math.cos(gamma);
        tz = -Math.sin(gamma);
        curvature = 1 / RED_YARD_LOOP_FILLET_R;
      } else if (s <= arc2End) {
        const phi = Math.PI / 2 - RED_YARD_LOOP_ALPHA + (s - arc1End) / RED_YARD_LOOP_RADIUS;
        x = RED_YARD_LOOP_CENTER_WORLD_X + RED_YARD_LOOP_RADIUS * Math.cos(phi);
        z = RED_YARD_ROW_Z - RED_YARD_LOOP_RADIUS * Math.sin(phi);
        tx = -Math.sin(phi);
        tz = -Math.cos(phi);
        curvature = -1 / RED_YARD_LOOP_RADIUS;
      } else {
        const gamma = (RED_YARD_LOOP_LEN - s) / RED_YARD_LOOP_FILLET_R;
        x = RED_YARD_LOOP_JOIN_WORLD_X - RED_YARD_LOOP_FILLET_R * Math.sin(gamma);
        z =
          RED_YARD_ROW_Z +
          (DIAG_TRACK_V + RED_YARD_LOOP_FILLET_R) -
          RED_YARD_LOOP_FILLET_R * Math.cos(gamma);
        tx = Math.cos(gamma);
        tz = -Math.sin(gamma);
        curvature = 1 / RED_YARD_LOOP_FILLET_R;
      }
    } else if (qw <= RED_NW_Q5) {
      // Inbound straight East yard south lead + ramp (z = -2024.0)
      const s = qw - RED_NW_Q4;
      x = RED_YARD_LOOP_JOIN_WORLD_X + s;
      z = RED_YARD_ROW_Z + DIAG_TRACK_V;
      tx = 1;
      tz = 0;
      curvature = 0;
    } else {
      // Inbound 45° curved tunnel (radius R - 6, turning right from due East to SE)
      const theta = Math.PI / 4 - (qw - RED_NW_Q5) / RED_NW_CURVE_IN_R;
      const phi = Math.PI / 4 + theta;
      x = RED_NW_CURVE_CX + RED_NW_CURVE_IN_R * Math.cos(phi);
      z = RED_NW_CURVE_CZ - RED_NW_CURVE_IN_R * Math.sin(phi);
      tx = Math.sin(phi);
      tz = Math.cos(phi);
      curvature = 1 / RED_NW_CURVE_IN_R;
    }

    out.x = x;
    out.z = z;
    out.tx = tx;
    out.tz = tz;
    out.u = (x + z) * Math.SQRT1_2;
    out.v = (-x + z) * Math.SQRT1_2;
    out.tu = (tx + tz) * Math.SQRT1_2;
    out.tv = (-tx + tz) * Math.SQRT1_2;
    out.curvature = curvature;
    return out;
  }

  let u: number;
  let v: number;
  let tu: number;
  let tv: number;
  let curvature: number;

  if (qw <= -halfLoop) {
    u = RED_LOOP_JOIN_U - (-halfLoop - qw);
    v = DIAG_TRACK_V;
    tu = 1;
    tv = 0;
    curvature = 0;
  } else if (qw < -halfArc2) {
    const s = qw + halfLoop;
    const theta = s / RED_LOOP_FILLET_R;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    u = RED_LOOP_JOIN_U + RED_LOOP_FILLET_R * sinT;
    v = DIAG_TRACK_V + RED_LOOP_FILLET_R * (1 - cosT);
    tu = cosT;
    tv = sinT;
    curvature = 1 / RED_LOOP_FILLET_R;
  } else if (qw <= halfArc2) {
    const phi = -qw / RED_LOOP_RADIUS;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    u = RED_LOOP_CENTER_U + RED_LOOP_RADIUS * cosP;
    v = RED_LOOP_RADIUS * sinP;
    tu = sinP;
    tv = -cosP;
    curvature = -1 / RED_LOOP_RADIUS;
  } else if (qw < halfLoop) {
    const beta = (halfLoop - qw) / RED_LOOP_FILLET_R;
    const cosB = Math.cos(beta);
    const sinB = Math.sin(beta);
    u = RED_LOOP_JOIN_U + RED_LOOP_FILLET_R * sinB;
    v = -(DIAG_TRACK_V + RED_LOOP_FILLET_R) + RED_LOOP_FILLET_R * cosB;
    tu = -cosB;
    tv = sinB;
    curvature = 1 / RED_LOOP_FILLET_R;
  } else {
    u = RED_LOOP_JOIN_U - (qw - halfLoop);
    v = -DIAG_TRACK_V;
    tu = -1;
    tv = 0;
    curvature = 0;
  }

  out.u = u;
  out.v = v;
  out.tu = tu;
  out.tv = tv;
  out.curvature = curvature;
  out.x = (u - v) * Math.SQRT1_2;
  out.z = (u + v) * Math.SQRT1_2;
  out.tx = (tu - tv) * Math.SQRT1_2;
  out.tz = (tu + tv) * Math.SQRT1_2;
  return out;
}

export function isYellowMonorailNorthLoop(bx: number, bz: number): boolean {
  return bx === MONO_NORTH_LOOP_BX && bz === -MONO_NORTH_LOOP_BX;
}

export function isYellowMonorailBlock(bx: number, bz: number): boolean {
  return bx === -bz && bx >= -2 && bx <= MONO_NORTH_LOOP_BX;
}

export function isYellowMonorailStation(bx: number, bz: number): boolean {
  return bx === -bz && bx >= 0 && bx <= MONO_NORTH_MAX_STATION_BX && bx % 4 === 0;
}

export function isYellowMonorailTerminusStub(bx: number, bz: number): boolean {
  return bx === -bz && (bx === -1 || bx === -2);
}

export type CityBlockKind =
  | 'ocean'
  | 'waterfront'
  | 'hotel'
  | 'district'
  | 'plaza'
  | 'garden'
  | 'union'
  | 'storefront'
  | 'brownstone'
  | 'green_yard'
  | 'west_terminal'
  | 'small_house'
  | 'park'
  | 'village'
  | 'farm'
  | 'red_yard'
  | 'botanical'
  | 'empire'
  | 'chatsworth'
  | 'mountain'
  | 'scrub_grass'
  | 'rocky_dirt'
  | 'rock_formation'
  | 'river'
  | 'industrial'
  | 'industrial_yard';

export function isWildernessBlockKind(kind: CityBlockKind): boolean {
  return kind === 'scrub_grass' || kind === 'rocky_dirt' || kind === 'rock_formation';
}

// Grand Botanical Gardens (2×2 Crystal Palace) at bx ∈ {2, 3}, bz ∈ {-3, -2}:
// Centered at world (175, -175) so Yellow Monorail (bx === -bz), Streetcar Route 1 (sx = 3),
// and Green Line Subway Station (2, -2) all run directly through/inside the glass conservatory!
export const BOTANICAL_MIN_BX = 2;
export const BOTANICAL_MAX_BX = 3;
export const BOTANICAL_MIN_BZ = -3;
export const BOTANICAL_MAX_BZ = -2;
export const BOTANICAL_CENTER_X = 2.5 * GRID_STEP; // 175.0
export const BOTANICAL_CENTER_Z = -2.5 * GRID_STEP; // -175.0

export function isBotanicalBlock(bx: number, bz: number): boolean {
  return (
    bx >= BOTANICAL_MIN_BX &&
    bx <= BOTANICAL_MAX_BX &&
    bz >= BOTANICAL_MIN_BZ &&
    bz <= BOTANICAL_MAX_BZ
  );
}

// Partially complete 80-story Empire State Building construction site at (1, -3):
// Centered at world (70, -210), clear of all underground rail lines and monorail corridors,
// looming over Downtown Metropolis immediately west of Crystal Palace and NNE of Union Station.
export const EMPIRE_BX = 1;
export const EMPIRE_BZ = -3;
export const EMPIRE_BLOCK_KEY = `${EMPIRE_BX},${EMPIRE_BZ}`;
export const EMPIRE_CENTER_X = EMPIRE_BX * GRID_STEP; // 70.0
export const EMPIRE_CENTER_Z = EMPIRE_BZ * GRID_STEP; // -210.0
export const EMPIRE_FULL_VISIBLE_BLOCKS = 20;
export const EMPIRE_FULL_VISIBLE_DIST = EMPIRE_FULL_VISIBLE_BLOCKS * GRID_STEP; // 1400.0 m

export function isEmpireBlock(bx: number, bz: number): boolean {
  return bx === EMPIRE_BX && bz === EMPIRE_BZ;
}

// Art Deco Chatsworth Skyscraper Complex centered 4 blocks NW of Union Station at (-3, -3),
// with four smaller Art Deco annex skyscrapers & elevated skybridges on the four NESW blocks around it:
// Center (-3, -3), North (-3, -4), East (-2, -3), South (-3, -2), West (-4, -3).
// Odd-odd center parity keeps all 5 blocks completely clear of surface subway station kiosks, Yellow Monorail,
// Blue Line stations, and West Rail tracks.
export const CHATSWORTH_CENTER_BX = -3;
export const CHATSWORTH_CENTER_BZ = -3;
export const CHATSWORTH_CENTER_X = CHATSWORTH_CENTER_BX * GRID_STEP; // -210.0
export const CHATSWORTH_CENTER_Z = CHATSWORTH_CENTER_BZ * GRID_STEP; // -210.0
export const CHATSWORTH_COMPLEX_HOTEL_KEY = 'chatsworth_complex';

export type ChatsworthRole = 'center' | 'north' | 'east' | 'south' | 'west';

export function getChatsworthRole(bx: number, bz: number): ChatsworthRole | null {
  if (bx === CHATSWORTH_CENTER_BX && bz === CHATSWORTH_CENTER_BZ) return 'center';
  if (bx === CHATSWORTH_CENTER_BX && bz === CHATSWORTH_CENTER_BZ - 1) return 'north';
  if (bx === CHATSWORTH_CENTER_BX + 1 && bz === CHATSWORTH_CENTER_BZ) return 'east';
  if (bx === CHATSWORTH_CENTER_BX && bz === CHATSWORTH_CENTER_BZ + 1) return 'south';
  if (bx === CHATSWORTH_CENTER_BX - 1 && bz === CHATSWORTH_CENTER_BZ) return 'west';
  return null;
}

export function isChatsworthComplexBlock(bx: number, bz: number): boolean {
  return getChatsworthRole(bx, bz) !== null;
}

// West Midtown Industrial Complex (8×8 core + surrounding outer storage yard ring + industrial waterfront & pier):
// - Core 8×8 complex: bx ∈ [-33, -26], bz ∈ [-7, 0] (Steel Foundry, Car Plant, Heavy Warehouses)
// - Outer storage yard ring (West, North, East): bx = -34, bx = -25, bz = -8 (26 storage yard blocks)
// - Industrial waterfront quay: bz = 1, bx ∈ [-34, -25]
// - Long Industrial Pier & Elevated Ore Rail Spine along odd column bx = -29 (x = -2030.0, clear of subway stairs)
// Every block sits strictly inside Midtown (r ∈ [25.0, 34.93] ⊂ (20, 40]), completely clear of River, Red/Blue/Yellow/West Rail.
export const INDUSTRIAL_MIN_BX = -33;
export const INDUSTRIAL_MAX_BX = -26;
export const INDUSTRIAL_MIN_BZ = -7;
export const INDUSTRIAL_MAX_BZ = 0;

export const INDUSTRIAL_YARD_MIN_BX = INDUSTRIAL_MIN_BX - 1; // -34
export const INDUSTRIAL_YARD_MAX_BX = INDUSTRIAL_MAX_BX + 1; // -25
export const INDUSTRIAL_YARD_MIN_BZ = INDUSTRIAL_MIN_BZ - 1; // -8

export const INDUSTRIAL_PIER_BX = -29;
export const INDUSTRIAL_PIER_CENTER_X = INDUSTRIAL_PIER_BX * GRID_STEP; // -2030.0
export const INDUSTRIAL_PIER_HALF_W = 12.0;
export const INDUSTRIAL_PIER_MIN_X = INDUSTRIAL_PIER_CENTER_X - INDUSTRIAL_PIER_HALF_W; // -2042.0
export const INDUSTRIAL_PIER_MAX_X = INDUSTRIAL_PIER_CENTER_X + INDUSTRIAL_PIER_HALF_W; // -2018.0
export const INDUSTRIAL_PIER_MIN_Z = 105.0; // SEAWALL_Z
export const INDUSTRIAL_PIER_MAX_Z = 445.0; // 340m long industrial pier
export const INDUSTRIAL_PIER_DECK_Y = 0.25;
export const INDUSTRIAL_RAIL_WORLD_X = INDUSTRIAL_PIER_CENTER_X - 5.5; // -2035.5 (west side of pier above bulk hauler holds)
export const INDUSTRIAL_SHIP_CENTER_X = -2059.0; // Moored along west side of pier (beam 32m -> [-2075, -2043])
export const INDUSTRIAL_SHIP_CENTER_Z = 272.0; // 272m LOA Titanic-sized bulk hauler (z ∈ [136, 408])
export const INDUSTRIAL_SHIP_HALF_LEN = 136.0;
export const INDUSTRIAL_SHIP_HALF_BEAM = 16.0;

export type IndustrialDistrictRole = 'foundry' | 'car_plant' | 'warehouse' | 'yard';

export function isIndustrialComplexBlock(bx: number, bz: number): boolean {
  return (
    bx >= INDUSTRIAL_MIN_BX &&
    bx <= INDUSTRIAL_MAX_BX &&
    bz >= INDUSTRIAL_MIN_BZ &&
    bz <= INDUSTRIAL_MAX_BZ
  );
}

export function isIndustrialYardBlock(bx: number, bz: number): boolean {
  if (
    bx < INDUSTRIAL_YARD_MIN_BX ||
    bx > INDUSTRIAL_YARD_MAX_BX ||
    bz < INDUSTRIAL_YARD_MIN_BZ ||
    bz > INDUSTRIAL_MAX_BZ
  ) {
    return false;
  }
  return !isIndustrialComplexBlock(bx, bz);
}

export function isIndustrialWaterfrontBlock(bx: number, bz: number): boolean {
  return bz === WATERFRONT_BZ && bx >= INDUSTRIAL_YARD_MIN_BX && bx <= INDUSTRIAL_YARD_MAX_BX;
}

export function getIndustrialRole(bx: number, bz: number): IndustrialDistrictRole | null {
  if (isIndustrialYardBlock(bx, bz)) return 'yard';
  if (!isIndustrialComplexBlock(bx, bz)) return null;
  // Steel Foundry & Blast Furnaces: NW & North-Central 5×4 blocks (bx ∈ [-33, -29], bz ∈ [-7, -4])
  if (bx <= -29 && bz <= -4) return 'foundry';
  // Metropolis Motor Works (Car Plant): East 3×6 blocks (bx ∈ [-28, -26], bz ∈ [-7, -2])
  if (bx >= -28 && bz <= -2) return 'car_plant';
  // Heavy Port Warehouses & Freight Transfer Depots: South waterfront-facing band
  return 'warehouse';
}

export function getLowriseRotSteps(seed: number, bx: number, bz: number): number {
  const isSubwayGrid = bx % 2 === 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz);
  const hasSouthSubwayEntry =
    bx % 2 === 0 &&
    (bz - 1) % 2 === 0 &&
    !isGreenYardBlock(bx, bz - 1) &&
    isGreenLineSubwayBlock(bx, bz - 1);
  if (isSubwayGrid || hasSouthSubwayEntry || isYellowMonorailBlock(bx, bz)) {
    return 0;
  }
  return hashCoords(seed, bx, bz, 811) % 2;
}

export function classifyBlockKind(seed: number, bx: number, bz: number): CityBlockKind {
  if (bz >= OCEAN_START_BZ) return 'ocean';
  if (bz === WATERFRONT_BZ) {
    if (isRiverWaterfrontMouthBlock(bx, bz)) return 'river';
    return 'waterfront';
  }
  if (isMountainBlock(bx, bz)) return 'mountain';
  if (isRiverBlock(bx, bz)) return 'river';
  if (bx === 0 && bz === -1) return 'hotel';
  if (bx === 0 && bz === 0) return 'union';
  if (bx === -1 && bz === 0) return 'west_terminal';
  if (
    (bx === 1 && bz === 0) ||
    (bx === 1 && bz === -1) ||
    (bx === 2 && bz === -1) ||
    (bx === 2 && bz === 0)
  ) {
    return 'garden';
  }
  if (isBotanicalBlock(bx, bz)) {
    return 'botanical';
  }
  if (isEmpireBlock(bx, bz)) {
    return 'empire';
  }
  if (isChatsworthComplexBlock(bx, bz)) {
    return 'chatsworth';
  }
  if (isIndustrialComplexBlock(bx, bz)) {
    return 'industrial';
  }
  if (isIndustrialYardBlock(bx, bz)) {
    return 'industrial_yard';
  }
  if (isGreenYardBlock(bx, bz)) {
    return 'green_yard';
  }
  if (isRedLineSurfaceRampBlock(bx, bz) || isRedLineSwitchingYardBlock(bx, bz)) {
    return 'red_yard';
  }

  const zone = getCityZone(bx, bz);
  const kindRng = mulberry32(hashCoords(seed, bx, bz));
  const isSubwayGrid = bx % 2 === 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz);

  if (zone === 'country') {
    if (isYellowMonorailNorthLoop(bx, bz)) {
      return 'farm';
    }
    const dist = Math.hypot(bx, bz);
    const roll = kindRng();
    // 30+ blocks past country boundary (r >= 70): 30% scrub grass, 50% rocky dirt, 20% rock formation
    if (dist >= COUNTRY_WILDERNESS_BLOCKS) {
      if (roll < 0.30) return 'scrub_grass';
      if (roll < 0.80) return 'rocky_dirt';
      return 'rock_formation';
    }
    // 20..30 blocks past country boundary (60 <= r < 70): 50% farms, 25% scrub grass, 25% rocky dirt
    if (dist >= COUNTRY_SCRUB_MIX_BLOCKS) {
      if (roll < 0.50) return 'farm';
      if (roll < 0.75) return 'scrub_grass';
      return 'rocky_dirt';
    }
    // 12..20 blocks past country boundary (52 <= r < 60): farms only, no towns
    if (dist >= COUNTRY_FARM_ONLY_BLOCKS) {
      return 'farm';
    }
    // 0..12 blocks past country boundary (40 < r < 52): villages & farms
    return roll < 0.24 ? 'village' : 'farm';
  }

  if (zone === 'midtown') {
    if (isYellowMonorailStation(bx, bz) && bx > 0) {
      return 'park';
    }
    if (isSubwayGrid) {
      const r = kindRng();
      if (r < 0.24) return 'park';
      if (r < 0.52) return 'storefront';
      if (r < 0.78) return 'brownstone';
      return 'small_house';
    }
    const roll = kindRng();
    if (roll < 0.16) return 'park';
    if (roll < 0.46) return 'small_house';
    if (roll < 0.74) return 'brownstone';
    return 'storefront';
  }

  // Downtown zone (radius <= 20 blocks): existing city blocks
  if (isYellowMonorailStation(bx, bz) && bx > 0) {
    return 'plaza';
  }
  if (isSubwayGrid) {
    const r = kindRng();
    if (!isDiagonalRedLineStation(bx, bz) && !isBlueLineStationBlock(bx, bz) && r < 0.30) {
      return 'garden';
    }
    if (r < 0.56) return 'plaza';
    if (r < 0.68) return 'district';
    if (r < 0.84) return 'storefront';
    return 'brownstone';
  }
  const roll = kindRng();
  if (roll < 0.25) return 'hotel';
  if (roll < 0.35) return 'brownstone';
  if (roll < 0.60) return 'garden';
  if (roll < 0.66) return 'plaza';
  if (roll < 0.72) return 'district';
  if (roll < 0.88) return 'storefront';
  return 'brownstone';
}

export function isGardenBlock(seed: number, bx: number, bz: number): boolean {
  return classifyBlockKind(seed, bx, bz) === 'garden';
}

export function isPlazaBlock(seed: number, bx: number, bz: number): boolean {
  return classifyBlockKind(seed, bx, bz) === 'plaza';
}

function isCountryElevatedBlock(seed: number, bx: number, bz: number): boolean {
  // Keep beach-adjacent row (bz >= 0) and Silver Zephyr West Rail corridor (bx === -2 | -1) flat at y = 0
  if (bz >= WATERFRONT_BZ - 1) return false;
  if (bx === -2 || bx === -1) return false;
  const kind = classifyBlockKind(seed, bx, bz);
  return (
    kind === 'farm' ||
    kind === 'village' ||
    kind === 'scrub_grass' ||
    kind === 'rocky_dirt' ||
    kind === 'rock_formation' ||
    kind === 'mountain' ||
    (kind === 'river' && Math.hypot(bx, bz) > MIDTOWN_RADIUS_BLOCKS)
  );
}

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates continuous rolling-hill + mountain-foothill base elevation (meters) at world (wx, wz).
 * - Inner country (r <= 58 blocks): 0..4m rolling hills strictly bounded to <= 0.2m/block.
 * - Outer scrub / rocky dirt / rock formation wilderness (r = 60..100 blocks):
 *   smoothly varies heights by up to 10m and rises smoothly across r = 84..100 into the
 *   distant mountain foothills while tapering cleanly to 0m at the beach and West Rail corridor.
 */
export function evalWildernessBaseHeightAt(seed: number, wx: number, wz: number): number {
  if (wz >= -35.0) return 0; // Keep beach-adjacent row bz >= 0 flat at y = 0
  const bxF = wx / GRID_STEP;
  const bzF = wz / GRID_STEP;
  const r = Math.hypot(bxF, bzF);
  if (r <= MIDTOWN_RADIUS_BLOCKS) return 0;
  const theta = Math.atan2(bzF, bxF);

  const p1 = ((seed & 0x3ff) / 1023) * Math.PI * 2;
  const p2 = (((seed >>> 10) & 0x3ff) / 1023) * Math.PI * 2;
  const p3 = (((seed >>> 20) & 0x3ff) / 1023) * Math.PI * 2;

  // Inner country gentle rolling hills [0..1] (max 1-block gradient <= 0.172m at 4m amplitude)
  const h1 = 0.44 * Math.sin(0.042 * r + 2 * theta + p1);
  const h2 = 0.32 * Math.cos(0.032 * r - 3 * theta + p2);
  const h3 = 0.24 * Math.sin(0.022 * r + theta + p3);
  const waveInner = THREE.MathUtils.clamp(0.5 + 0.5 * (h1 + h2 + h3), 0, 1);

  // Outer wilderness multi-scale undulating hills [0..1] (smooth 10m valleys, knolls & ridges)
  const w1 = 0.50 * Math.sin(0.155 * r + 5 * theta + p1 * 1.7);
  const w2 = 0.34 * Math.cos(0.108 * r - 7 * theta + p2 * 1.3);
  const w3 = 0.22 * Math.sin(0.235 * r + 3 * theta + p3 * 0.9);
  const waveWild = THREE.MathUtils.clamp(0.5 + 0.62 * (w1 + w2 + w3), 0, 1);

  // Smooth transition from 4m inner-country hills to 10m wilderness hills across 18..32 blocks past country boundary
  const wildMix = smoothstep01((r - (COUNTRY_SCRUB_MIX_BLOCKS - 2)) / 14.0);
  // Follow the jagged mountain foot contour so piedmont hills & decay wrap naturally around rocky spurs and coves
  const rBoundBlocks = getMountainBoundaryRadiusM(wx, wz) / GRID_STEP;
  const distFromMtnBlocks = r - rBoundBlocks;
  // Gently decay rolling hills deep inside the mountain massif so distant massif dominates cleanly
  const mountainDecay = 1.0 - smoothstep01(distFromMtnBlocks / 12.0);
  const hillAmp = THREE.MathUtils.lerp(4.0, 10.0, wildMix);
  const hillWave = THREE.MathUtils.lerp(waveInner, waveInner * 0.18 + waveWild * 0.82, wildMix);
  const hillHeight = hillWave * hillAmp * mountainDecay;

  // Smooth piedmont foothill rise across the final 16 blocks approaching the jagged mountain foot
  const mtnApproach = smoothstep01((distFromMtnBlocks + 16.0) / 16.0);
  const shoreDistNorth = Math.max(0, 55.0 - wz);
  const shoreTaper = Math.pow(smoothstep01(shoreDistNorth / 2250.0), 1.32);
  const railDistM = wx < -175.0 ? -175.0 - wx : wx > -35.0 ? wx + 35.0 : 0;
  const railDistBlocks = railDistM / GRID_STEP;
  const beachDistBlocks = Math.max(0, (-35.0 - wz) / GRID_STEP);

  // Lipschitz caps keep inner country (wildMix = 0) <= 0.19m/block while allowing full 10m wilderness hills
  const boundaryCap = Math.max(0, r - MIDTOWN_RADIUS_BLOCKS) * (0.19 + 0.45 * wildMix);
  const railCap = railDistBlocks * (0.19 + 1.15 * wildMix);
  const beachCap = beachDistBlocks * (0.19 + 0.95 * wildMix);

  const railPiedmontClear = smoothstep01(railDistBlocks / 2.6);
  const piedmontRise =
    mtnApproach * mtnApproach * 15.0 * shoreTaper * railPiedmontClear * mountainDecay;

  const baseH = Math.min(hillHeight, boundaryCap, railCap, beachCap);
  const footH = Math.min(piedmontRise, railCap, beachCap);
  return baseH + footH;
}

const COUNTRY_ELEV_CACHE_BIAS = 32768;
const COUNTRY_ELEV_CACHE_STRIDE = 65536;
const COUNTRY_ELEV_CACHE_MAX = 16384;
let _countryElevCacheSeed = Number.NaN;
const _countryElevCache = new Map<number, number>();

/**
 * Returns the deterministic block elevation (>= 0) for elevated country/wilderness blocks,
 * or -1 if `(bx, bz)` is not an elevated country block. Cached by packed `(bx, bz)` integer
 * key to avoid redundant trig/PRNG evaluations during country terrain mesh generation.
 */
function getCountryBlockElevOrNeg1(seed: number, bx: number, bz: number): number {
  if (seed !== _countryElevCacheSeed) {
    _countryElevCacheSeed = seed;
    _countryElevCache.clear();
  }
  const canCache =
    bx >= -COUNTRY_ELEV_CACHE_BIAS &&
    bx < COUNTRY_ELEV_CACHE_BIAS &&
    bz >= -COUNTRY_ELEV_CACHE_BIAS &&
    bz < COUNTRY_ELEV_CACHE_BIAS;
  let cacheKey = 0;
  if (canCache) {
    cacheKey = (bx + COUNTRY_ELEV_CACHE_BIAS) * COUNTRY_ELEV_CACHE_STRIDE + (bz + COUNTRY_ELEV_CACHE_BIAS);
    const cached = _countryElevCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }

  let val = -1;
  if (isCountryElevatedBlock(seed, bx, bz)) {
    const r = Math.hypot(bx, bz);
    const h = evalWildernessBaseHeightAt(seed, bx * GRID_STEP, bz * GRID_STEP);
    // Preserve strict 0.19m/block boundary cap across inner farm/village blocks (r < 60)
    if (r < COUNTRY_SCRUB_MIX_BLOCKS) {
      const railDist = bx < -2 ? -2 - bx : bx > -1 ? bx + 1 : 0;
      const beachDist = Math.max(0, WATERFRONT_BZ - 1 - bz);
      const capped = Math.min(
        h,
        Math.max(0, r - MIDTOWN_RADIUS_BLOCKS) * 0.19,
        railDist * 0.19,
        beachDist * 0.19
      );
      val = Math.max(0, Math.round(capped * 1000) / 1000);
    } else {
      val = Math.max(0, Math.round(h * 1000) / 1000);
    }
  }

  if (canCache) {
    if (_countryElevCache.size >= COUNTRY_ELEV_CACHE_MAX) {
      _countryElevCache.clear();
    }
    _countryElevCache.set(cacheKey, val);
  }
  return val;
}

/**
 * Deterministic elevation offset for country blocks (0..4m in inner country <= 0.2m/block step,
 * smoothly varying up to 10m across scrub/rocky-dirt/rock-formation wilderness and rising into
 * the mountain foothills at r = 100 blocks).
 */
export function getCountryBlockElevation(seed: number, bx: number, bz: number): number {
  const v = getCountryBlockElevOrNeg1(seed, bx, bz);
  return v >= 0 ? v : 0;
}

/**
 * Flat road elevation along the shared edge between two adjoining blocks:
 * equals the exact average of the two blocks' elevations when both are country blocks,
 * or 0 when bordering a non-country (flat asphalt/waterfront) block.
 */
export function getCountryEdgeRoadHeight(
  seed: number,
  axis: 'NS' | 'EW',
  edgeIdx: number,
  blockIdx: number
): number {
  if (axis === 'NS') {
    const ea = getCountryBlockElevOrNeg1(seed, edgeIdx - 1, blockIdx);
    if (ea < 0) return 0;
    const eb = getCountryBlockElevOrNeg1(seed, edgeIdx, blockIdx);
    if (eb < 0) return 0;
    return 0.5 * (ea + eb);
  }
  const ea = getCountryBlockElevOrNeg1(seed, blockIdx, edgeIdx - 1);
  if (ea < 0) return 0;
  const eb = getCountryBlockElevOrNeg1(seed, blockIdx, edgeIdx);
  if (eb < 0) return 0;
  return 0.5 * (ea + eb);
}

/**
 * Gentle intersection elevation at grid corner (ix, iz) shared by 4 adjoining blocks:
 * equals the average of all 4 blocks when all 4 are country blocks, or 0 if any is non-country.
 */
export function getCountryCornerHeight(seed: number, ix: number, iz: number): number {
  const e00 = getCountryBlockElevOrNeg1(seed, ix - 1, iz - 1);
  if (e00 < 0) return 0;
  const e10 = getCountryBlockElevOrNeg1(seed, ix, iz - 1);
  if (e10 < 0) return 0;
  const e01 = getCountryBlockElevOrNeg1(seed, ix - 1, iz);
  if (e01 < 0) return 0;
  const e11 = getCountryBlockElevOrNeg1(seed, ix, iz);
  if (e11 < 0) return 0;
  return 0.25 * (e00 + e10 + e01 + e11);
}

// Secret Science Installation ("Metropolis Proving Ground · Sector IX") deep in the NE scrubland:
// Centered at block (60, -60) -> world (4200, -4200), r = 84.85 blocks (~5.94 km NE of Union Station),
// safely deep inside pure roadless scrubland (70 <= r < 100) and clear of rivers, rail, and mountains.
export const SCIENCE_BASE_BX = 60;
export const SCIENCE_BASE_BZ = -60;
export const SCIENCE_BASE_CENTER_X = SCIENCE_BASE_BX * GRID_STEP; // 4200.0
export const SCIENCE_BASE_CENTER_Z = SCIENCE_BASE_BZ * GRID_STEP; // -4200.0
export const SCIENCE_BASE_PAD_HALF_X = 104.0;
export const SCIENCE_BASE_PAD_HALF_Z = 94.0;
export const SCIENCE_BASE_BLEND_M = 28.0;
export const SCIENCE_BASE_CLEAR_MIN_X = SCIENCE_BASE_CENTER_X - 118.0;
export const SCIENCE_BASE_CLEAR_MAX_X = SCIENCE_BASE_CENTER_X + 118.0;
export const SCIENCE_BASE_CLEAR_MIN_Z = SCIENCE_BASE_CENTER_Z - 108.0;
export const SCIENCE_BASE_CLEAR_MAX_Z = SCIENCE_BASE_CENTER_Z + 108.0;

let _cachedScienceSeed = Number.NaN;
let _cachedSciencePadY = 0;

export function getScienceBasePlateauY(seed: number): number {
  if (seed !== _cachedScienceSeed) {
    _cachedScienceSeed = seed;
    const raw = evalWildernessBaseHeightAt(seed, SCIENCE_BASE_CENTER_X, SCIENCE_BASE_CENTER_Z);
    _cachedSciencePadY = Math.round(raw * 20) / 20;
  }
  return _cachedSciencePadY;
}

// Sector IX <-> Sector 60 Silver Line Station Jeep trail centerline across the roadless scrubland
export const SCIENCE_JEEP_ROAD_Z = -4165.0; // Existing E-W country dirt street (sz = -59) just south of Sector 60 Station
export const SCIENCE_JEEP_SCRUB_START_X = 2480.0; // Where roadless scrubland begins east of farm-mix band
export const SCIENCE_JEEP_GATE_APPROACH_Z = SCIENCE_BASE_CENTER_Z + 98.0; // -4102.0 (just outside South Gate at -4114)

export function evalScienceJeepScrubTrailZ(wx: number): number {
  if (wx <= SCIENCE_JEEP_SCRUB_START_X) return SCIENCE_JEEP_ROAD_Z;
  const endX = SCIENCE_BASE_CENTER_X - 4.0;
  if (wx >= endX) return SCIENCE_JEEP_GATE_APPROACH_Z;
  const t = (wx - SCIENCE_JEEP_SCRUB_START_X) / (endX - SCIENCE_JEEP_SCRUB_START_X);
  const s = t * t * (3 - 2 * t);
  const baseZ = SCIENCE_JEEP_ROAD_Z + (SCIENCE_JEEP_GATE_APPROACH_Z - SCIENCE_JEEP_ROAD_Z) * s;
  const wander = 18.0 * Math.sin(Math.PI * t) * Math.sin(Math.PI * 2.0 * t);
  return baseZ + wander;
}

export function isPointNearScienceJeepTrail(wx: number, wz: number, pad = 0): boolean {
  if (
    wx < SCIENCE_JEEP_SCRUB_START_X - 24.0 - pad ||
    wx > SCIENCE_BASE_CENTER_X + 24.0 + pad ||
    wz < SCIENCE_JEEP_ROAD_Z - 32.0 - pad ||
    wz > SCIENCE_JEEP_GATE_APPROACH_Z + 32.0 + pad
  ) {
    return false;
  }
  const trailZ = evalScienceJeepScrubTrailZ(wx);
  return Math.abs(wz - trailZ) <= 9.0 + pad;
}

/**
 * Uncarved country & wilderness terrain height (used for bridge abutment elevation endpoints
 * so country bridges spring smoothly from the surrounding bank level).
 */
export function getUncarvedCountryTerrainHeightAt(seed: number, wx: number, wz: number): number {
  const rBlocks = Math.hypot(wx, wz) / GRID_STEP;
  const smoothBlend = smoothstep01((rBlocks - (COUNTRY_WILDERNESS_BLOCKS + 0.6)) / 3.0);
  if (smoothBlend >= 1.0) {
    const rawH = evalWildernessBaseHeightAt(seed, wx, wz);
    const sdx = Math.abs(wx - SCIENCE_BASE_CENTER_X) - SCIENCE_BASE_PAD_HALF_X;
    const sdz = Math.abs(wz - SCIENCE_BASE_CENTER_Z) - SCIENCE_BASE_PAD_HALF_Z;
    if (sdx < SCIENCE_BASE_BLEND_M && sdz < SCIENCE_BASE_BLEND_M) {
      const ex = Math.max(0, sdx);
      const ez = Math.max(0, sdz);
      const distOut = Math.hypot(ex, ez);
      if (distOut <= 0) {
        return getScienceBasePlateauY(seed);
      }
      if (distOut < SCIENCE_BASE_BLEND_M) {
        const t = smoothstep01(distOut / SCIENCE_BASE_BLEND_M);
        return THREE.MathUtils.lerp(getScienceBasePlateauY(seed), rawH, t);
      }
    }
    return rawH;
  }

  const bx = Math.round(wx / GRID_STEP);
  const bz = Math.round(wz / GRID_STEP);
  const lx = wx - bx * GRID_STEP;
  const lz = wz - bz * GRID_STEP;
  const ax = Math.abs(lx);
  const az = Math.abs(lz);

  const eC = getCountryBlockElevOrNeg1(seed, bx, bz);
  let hBlocky: number;
  if (eC < 0) {
    // Non-country block: center plateau, all 4 shared edges, and all 4 corners are identically 0.
    hBlocky = 0;
  } else if (ax <= 29.0 && az <= 29.0) {
    hBlocky = eC;
  } else {
    const nxOff = lx < 0 ? -1 : 1;
    const nzOff = lz < 0 ? -1 : 1;
    const eX = getCountryBlockElevOrNeg1(seed, bx + nxOff, bz);
    const eZ = getCountryBlockElevOrNeg1(seed, bx, bz + nzOff);
    const eXZ = getCountryBlockElevOrNeg1(seed, bx + nxOff, bz + nzOff);

    const hRoadX = eX >= 0 ? 0.5 * (eC + eX) : 0;
    const hRoadZ = eZ >= 0 ? 0.5 * (eC + eZ) : 0;
    const hCorner = eX >= 0 && eZ >= 0 && eXZ >= 0 ? 0.25 * (eC + eX + eZ + eXZ) : 0;

    if (eC === 0 && hRoadX === 0 && hRoadZ === 0 && hCorner === 0) {
      hBlocky = 0;
    } else {
      const tx = smoothstep01((ax - 29.0) / 3.2);
      const tz = smoothstep01((az - 29.0) / 3.2);
      const ixT = smoothstep01((ax - 26.0) / 9.0);
      const izT = smoothstep01((az - 26.0) / 9.0);

      const hEdgeX = hRoadX + (hCorner - hRoadX) * izT;
      const hEdgeZ = hRoadZ + (hCorner - hRoadZ) * ixT;

      hBlocky =
        (1 - tx) * (1 - tz) * eC +
        tx * (1 - tz) * hEdgeX +
        (1 - tx) * tz * hEdgeZ +
        tx * tz * hCorner;
    }
  }

  if (smoothBlend <= 0) {
    return hBlocky;
  }
  const hSmooth = evalWildernessBaseHeightAt(seed, wx, wz);
  return THREE.MathUtils.lerp(hBlocky, hSmooth, smoothBlend);
}

/**
 * Continuous C1 country & wilderness terrain height at any world (wx, wz),
 * with smooth river & tributary valley carving along the West River network.
 * Guaranteed bit-for-bit continuous across every ±35 block boundary!
 */
export function getCountryTerrainHeightAt(seed: number, wx: number, wz: number): number {
  const raw = getUncarvedCountryTerrainHeightAt(seed, wx, wz);
  if (Math.hypot(wx, wz) / GRID_STEP <= MIDTOWN_RADIUS_BLOCKS - 0.5) {
    return raw;
  }
  return applyRiverTerrainCarve(wx, wz, raw);
}

function getWildernessBlockBiomeAffinity(seed: number, bx: number, bz: number): [number, number, number] {
  const k = classifyBlockKind(seed, bx, bz);
  if (k === 'scrub_grass') return [1.0, 0.0, 0.0];
  if (k === 'rocky_dirt') return [0.0, 1.0, 0.0];
  if (k === 'rock_formation') return [0.06, 0.36, 0.58];
  if (k === 'mountain') return [0.04, 0.14, 0.82];
  if (k === 'river') return [0.42, 0.38, 0.20];
  if (k === 'farm' || k === 'village') return [0.74, 0.26, 0.0];
  return [0.25, 0.75, 0.0];
}

/**
 * Deterministic world-space biome splat weights [scrub, rockyDirt, alpineRock]
 * bilinearly interpolated across neighboring blocks with organic noise & mountain-edge rock shift.
 * Shared by both `zoneBlocks.ts` and `riverBlock.ts` so scrub-to-shore block edges match bit-for-bit.
 */
export function sampleWildernessBiomeWeights(
  seed: number,
  wx: number,
  wz: number,
  ny: number
): [number, number, number] {
  const fx = wx / GRID_STEP;
  const fz = wz / GRID_STEP;
  const bx0 = Math.floor(fx);
  const bz0 = Math.floor(fz);
  const tx = fx - bx0;
  const tz = fz - bz0;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);

  const a00 = getWildernessBlockBiomeAffinity(seed, bx0, bz0);
  const a10 = getWildernessBlockBiomeAffinity(seed, bx0 + 1, bz0);
  const a01 = getWildernessBlockBiomeAffinity(seed, bx0, bz0 + 1);
  const a11 = getWildernessBlockBiomeAffinity(seed, bx0 + 1, bz0 + 1);

  let wScrub =
    (1 - sx) * (1 - sz) * a00[0] +
    sx * (1 - sz) * a10[0] +
    (1 - sx) * sz * a01[0] +
    sx * sz * a11[0];
  let wDirt =
    (1 - sx) * (1 - sz) * a00[1] +
    sx * (1 - sz) * a10[1] +
    (1 - sx) * sz * a01[1] +
    sx * sz * a11[1];
  let wRock =
    (1 - sx) * (1 - sz) * a00[2] +
    sx * (1 - sz) * a10[2] +
    (1 - sx) * sz * a01[2] +
    sx * sz * a11[2];

  // Subtle organic domain noise breaks up rectangular block affinity transitions
  const n1 = Math.sin(wx * 0.031 + wz * 0.023 + (seed & 0xff)) * 0.14;
  const n2 = Math.cos(wx * 0.019 - wz * 0.037 - ((seed >>> 8) & 0xff)) * 0.12;
  wScrub = Math.max(0, wScrub + n1);
  wDirt = Math.max(0, wDirt - n1 * 0.6 + n2);
  wRock = Math.max(0, wRock - n2 * 0.5);

  // Blend progressively toward rocky mountain scree as terrain nears the jagged mountain foot or steepens
  const rBlocks = Math.hypot(wx, wz) / GRID_STEP;
  const boundBlocks = getMountainBoundaryRadiusM(wx, wz) / GRID_STEP;
  const mtnRock = THREE.MathUtils.clamp((rBlocks - (boundBlocks - 10)) / 11.0, 0, 1);
  const slopeRock = THREE.MathUtils.clamp((0.94 - ny) * 3.2, 0, 0.65);
  const extraRock = Math.max(mtnRock * mtnRock * 0.72, slopeRock);
  wScrub *= 1 - extraRock;
  wDirt *= 1 - extraRock * 0.65;
  wRock += extraRock;

  const sum = Math.max(0.001, wScrub + wDirt + wRock);
  return [wScrub / sum, wDirt / sum, wRock / sum];
}

/**
 * Deterministic hotel entrance rotation steps (0..3) matching buildHotelBlock in hotel.ts.
 */
export function getHotelRotSteps(seed: number, bx: number, bz: number): number {
  const rng = mulberry32(hashCoords(seed, bx, bz));
  const isFixedBlock =
    (bx === 0 && bz === -1) ||
    (bx === 0 && bz === 0) ||
    (bx === 1 && bz === 0) ||
    (bx === 1 && bz === -1) ||
    (bx === 2 && bz === -1) ||
    (bx === 2 && bz === 0) ||
    isBotanicalBlock(bx, bz) ||
    isEmpireBlock(bx, bz) ||
    isChatsworthComplexBlock(bx, bz);
  if (!isFixedBlock) {
    rng();
  }
  generateHotelName(rng);
  const rolledRotSteps = bx === 0 && bz === -1 ? 0 : Math.floor(rng() * 4);
  return rolledRotSteps;
}

export interface GreenLineConnectionSignInfo {
  northTrackIsEast: boolean;
  northDirLabel: string;
  southDirLabel: string;
  redSide: 'NORTH' | 'SOUTH' | 'HERE';
  yellowSide: 'NORTH' | 'SOUTH' | 'HERE';
  redText: string;
  yellowText: string;
}

/**
 * Computes which Green Line E-W station platform (NORTH vs SOUTH) connects to the
 * 45° NW-SE Red Line (bx === bz <= 0) and 45° SW-NE Yellow Monorail (bx === -bz >= 0, bx % 4 === 0).
 */
export function getGreenLineConnectionInfo(
  bx: number,
  bz: number
): GreenLineConnectionSignInfo {
  const lineIdx = Math.round(bz / 2);
  const northTrackIsEast = Math.abs(lineIdx) % 2 === 0;
  const platformSideForDir = (dir: 1 | -1): 'NORTH' | 'SOUTH' =>
    dir === 1
      ? northTrackIsEast
        ? 'NORTH'
        : 'SOUTH'
      : northTrackIsEast
        ? 'SOUTH'
        : 'NORTH';

  const northDirLabel = northTrackIsEast
    ? 'NORTH PLAT · EASTBOUND ->'
    : 'NORTH PLAT · <- WESTBOUND';
  const southDirLabel = northTrackIsEast
    ? 'SOUTH PLAT · <- WESTBOUND'
    : 'SOUTH PLAT · EASTBOUND ->';

  let redSide: 'NORTH' | 'SOUTH' | 'HERE';
  let redText: string;
  if (bx === 0 && bz === 0) {
    redSide = 'HERE';
    redText = 'THIS STATION · WEST END STAIRS ↓';
  } else if (isDiagonalRedLineStation(bx, bz)) {
    redSide = 'NORTH';
    redText = 'NORTH PLATFORM · STAIRS DOWN ↓';
  } else if (bz <= 0) {
    const redBx = bz;
    const redDir: 1 | -1 = redBx > bx ? 1 : -1;
    const stops = Math.max(1, Math.round(Math.abs(redBx - bx) / 2));
    redSide = platformSideForDir(redDir);
    const dirStr = redDir === 1 ? 'EASTBOUND' : 'WESTBOUND';
    redText = `${redSide} PLATFORM (${dirStr} · ${stops} ${stops === 1 ? 'STOP' : 'STOPS'})`;
  } else {
    const toUnionDir: 1 | -1 = bx <= 0 ? 1 : -1;
    redSide = platformSideForDir(toUnionDir);
    redText = `${redSide} PLATFORM (TO UNION STA.)`;
  }

  let yellowSide: 'NORTH' | 'SOUTH' | 'HERE';
  let yellowText: string;
  if (bx === 0 && bz === 0) {
    yellowSide = 'HERE';
    yellowText = 'THIS STATION · UPPER GALLERY ↑';
  } else if (bz <= 0 && bz % 4 === 0) {
    const yelBx = -bz;
    if (bx === yelBx) {
      yellowSide = 'NORTH';
      yellowText = 'NORTH EXIT · SURFACE MONORAIL ↑';
    } else {
      const yelDir: 1 | -1 = yelBx > bx ? 1 : -1;
      const stops = Math.max(1, Math.round(Math.abs(yelBx - bx) / 2));
      yellowSide = platformSideForDir(yelDir);
      const dirStr = yelDir === 1 ? 'EASTBOUND' : 'WESTBOUND';
      yellowText = `${yellowSide} PLATFORM (${dirStr} · ${stops} ${stops === 1 ? 'STOP' : 'STOPS'})`;
    }
  } else if (isDiagonalRedLineStation(bx, bz)) {
    yellowSide = 'NORTH';
    yellowText = 'NORTH PLAT · VIA RED LINE ↓';
  } else if (bz <= 0) {
    const redBx = bz;
    const redDir: 1 | -1 = redBx > bx ? 1 : -1;
    yellowSide = platformSideForDir(redDir);
    const dirStr = redDir === 1 ? 'EASTBOUND' : 'WESTBOUND';
    yellowText = `${yellowSide} PLATFORM (${dirStr} · VIA RED)`;
  } else {
    const toUnionDir: 1 | -1 = bx <= 0 ? 1 : -1;
    yellowSide = platformSideForDir(toUnionDir);
    yellowText = `${yellowSide} PLATFORM (TO UNION STA.)`;
  }

  return {
    northTrackIsEast,
    northDirLabel,
    southDirLabel,
    redSide,
    yellowSide,
    redText,
    yellowText,
  };
}

export function isInsideOppositeUnionPlatform(wx: number, wz: number, pad = 0): boolean {
  const ax = Math.abs(wx);
  return ax >= 39.55 - pad && ax <= 43.95 + pad && Math.abs(wz) <= 16.5 + pad;
}

export interface WindowBatch {
  dark: THREE.Matrix4[];
  lit: THREE.Matrix4[];
  boarded: THREE.Matrix4[];
}

export interface BakedStaticPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  renderOrder: number;
  receiveShadow: boolean;
}

const _bakeInvRoot = new THREE.Matrix4();
const _bakeWorldMat = new THREE.Matrix4();
const _bakeInstMat = new THREE.Matrix4();
const _bakeRelMat = new THREE.Matrix4();
const _bakeBoxMat = new THREE.Matrix4();
const _bakeBoxPos = new THREE.Vector3();
const _bakeBoxQuat = new THREE.Quaternion();
const _bakeBoxEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _bakeUnitScale = new THREE.Vector3(1, 1, 1);
const _bakeTmpMat4 = new THREE.Matrix4();
const _bakeNormalMat = new THREE.Matrix3();

// Precomputed 36-vertex unit box tables (matching THREE.BoxGeometry(1, 1, 1) + applyBoxWorldUVs exactly)
const _UNIT_BOX_POS = new Float32Array(36 * 3);
const _UNIT_BOX_NORM = new Float32Array(36 * 3);
const _UNIT_BOX_UV = new Float32Array(36 * 2);
const _UNIT_BOX_FACE_KIND = new Uint8Array(36); // 0: |nx|>0.5, 1: |ny|>0.5, 2: |nz|>0.5
{
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const pos = unit.attributes.position;
  const norm = unit.attributes.normal;
  const uv = unit.attributes.uv;
  const idx = unit.index!;
  for (let i = 0; i < 36; i++) {
    const vi = idx.getX(i);
    const i3 = i * 3;
    const i2 = i * 2;
    _UNIT_BOX_POS[i3] = pos.getX(vi);
    _UNIT_BOX_POS[i3 + 1] = pos.getY(vi);
    _UNIT_BOX_POS[i3 + 2] = pos.getZ(vi);
    const nx = norm.getX(vi);
    const ny = norm.getY(vi);
    const nz = norm.getZ(vi);
    _UNIT_BOX_NORM[i3] = nx;
    _UNIT_BOX_NORM[i3 + 1] = ny;
    _UNIT_BOX_NORM[i3 + 2] = nz;
    _UNIT_BOX_UV[i2] = uv.getX(vi);
    _UNIT_BOX_UV[i2 + 1] = uv.getY(vi);
    _UNIT_BOX_FACE_KIND[i] = Math.abs(nx) > 0.5 ? 0 : Math.abs(ny) > 0.5 ? 1 : 2;
  }
  unit.dispose();
}

interface BakedBoxList {
  mats: THREE.Material[];
  /** 13 floats per box: bw, bh, bd, px, py, pz, rx, ry, rz, refU, refV, vOffset, rotOrderCode (0=XYZ, 1=YXZ) */
  data: number[];
}

/**
 * Queues a world-UV box directly onto `group` for zero-allocation merging inside `bakeGroupToParts`.
 * Produces identical positions, normals, and UVs to `applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU, refV, vOffset)`
 * placed on a `THREE.Mesh` inside `group`, without allocating temporary `BoxGeometry` or `Mesh` objects.
 */
export function pushBakedBox(
  group: THREE.Object3D,
  bw: number,
  bh: number,
  bd: number,
  px: number,
  py: number,
  pz: number,
  mat: THREE.Material,
  refU = 8,
  rotX = 0,
  rotY = 0,
  rotZ = 0,
  rotOrder: THREE.EulerOrder = 'XYZ',
  refV = refU,
  vOffset = 0
): void {
  let list = group.userData.__bakedBoxes as BakedBoxList | undefined;
  if (!list) {
    list = { mats: [], data: [] };
    group.userData.__bakedBoxes = list;
  }
  list.mats.push(mat);
  list.data.push(
    bw,
    bh,
    bd,
    px,
    py,
    pz,
    rotX,
    rotY,
    rotZ,
    refU,
    refV,
    vOffset,
    rotOrder === 'YXZ' ? 1 : 0
  );
}

export function bakeGroupToParts(
  group: THREE.Group,
  regGeoFn: <T extends THREE.BufferGeometry>(g: T) => T
): BakedStaticPart[] {
  group.updateMatrixWorld(true);
  _bakeInvRoot.copy(group.matrixWorld).invert();

  type Bucket = {
    mat: THREE.Material;
    renderOrder: number;
    receiveShadow: boolean;
    geos: THREE.BufferGeometry[];
    matrices: number[];
    /** 22 floats per box: 16-float transform matrix (without bw/bh/bd scale) + bw, bh, bd, refU, refV, vOffset */
    boxes: number[];
    totalVerts: number;
  };
  const buckets = new Map<string, Bucket>();
  const matIds = new WeakMap<THREE.Material, number>();
  let nextMatId = 1;

  const getOrCreateBucket = (
    mat: THREE.Material,
    renderOrder: number,
    receiveShadow: boolean
  ): Bucket => {
    let mid = matIds.get(mat);
    if (mid === undefined) {
      mid = nextMatId++;
      matIds.set(mat, mid);
    }
    const key = `${mid}_${renderOrder}_${receiveShadow ? 1 : 0}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        mat,
        renderOrder,
        receiveShadow,
        geos: [],
        matrices: [],
        boxes: [],
        totalVerts: 0,
      };
      buckets.set(key, bucket);
    }
    return bucket;
  };

  const pushGeoForMat = (
    src: THREE.BufferGeometry,
    xform: THREE.Matrix4,
    mat: THREE.Material,
    renderOrder: number,
    receiveShadow: boolean
  ) => {
    const posAttr = src.attributes.position;
    if (!posAttr || posAttr.count === 0) return;
    const vertCount = src.index ? src.index.count : posAttr.count;
    if (vertCount === 0) return;

    const bucket = getOrCreateBucket(mat, renderOrder, receiveShadow);
    bucket.geos.push(src);
    const e = xform.elements;
    const matsArr = bucket.matrices;
    for (let k = 0; k < 16; k++) {
      matsArr.push(e[k]);
    }
    bucket.totalVerts += vertCount;
  };

  group.traverse((obj) => {
    const boxList = obj.userData?.__bakedBoxes as BakedBoxList | undefined;
    if (boxList && boxList.mats.length > 0) {
      _bakeWorldMat.multiplyMatrices(_bakeInvRoot, obj.matrixWorld);
      const we = _bakeWorldMat.elements;
      const bMats = boxList.mats;
      const bData = boxList.data;
      const count = bMats.length;
      for (let bi = 0; bi < count; bi++) {
        const off = bi * 13;
        const bw = bData[off];
        const bh = bData[off + 1];
        const bd = bData[off + 2];
        const px = bData[off + 3];
        const py = bData[off + 4];
        const pz = bData[off + 5];
        const rx = bData[off + 6];
        const ry = bData[off + 7];
        const rz = bData[off + 8];
        const refU = bData[off + 9];
        const refV = bData[off + 10];
        const vOffset = bData[off + 11];
        const rotOrderCode = bData[off + 12];

        const bucket = getOrCreateBucket(bMats[bi], 0, false);
        const dst = bucket.boxes;
        if (rx === 0 && ry === 0 && rz === 0) {
          dst.push(
            we[0], we[1], we[2], we[3],
            we[4], we[5], we[6], we[7],
            we[8], we[9], we[10], we[11],
            we[0] * px + we[4] * py + we[8] * pz + we[12],
            we[1] * px + we[5] * py + we[9] * pz + we[13],
            we[2] * px + we[6] * py + we[10] * pz + we[14],
            we[15],
            bw, bh, bd, refU, refV, vOffset
          );
        } else {
          _bakeBoxPos.set(px, py, pz);
          _bakeBoxEuler.set(rx, ry, rz, rotOrderCode === 1 ? 'YXZ' : 'XYZ');
          _bakeBoxQuat.setFromEuler(_bakeBoxEuler);
          _bakeBoxMat.compose(_bakeBoxPos, _bakeBoxQuat, _bakeUnitScale);
          _bakeRelMat.multiplyMatrices(_bakeWorldMat, _bakeBoxMat);
          const re = _bakeRelMat.elements;
          dst.push(
            re[0], re[1], re[2], re[3],
            re[4], re[5], re[6], re[7],
            re[8], re[9], re[10], re[11],
            re[12], re[13], re[14], re[15],
            bw, bh, bd, refU, refV, vOffset
          );
        }
        bucket.totalVerts += 36;
      }
      obj.userData.__bakedBoxes = undefined;
    }

    if ((obj as THREE.InstancedMesh).isInstancedMesh) {
      const inst = obj as THREE.InstancedMesh;
      const mat = Array.isArray(inst.material) ? inst.material[0] : inst.material;
      if (!mat) return;
      _bakeWorldMat.multiplyMatrices(_bakeInvRoot, inst.matrixWorld);
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, _bakeInstMat);
        _bakeRelMat.multiplyMatrices(_bakeWorldMat, _bakeInstMat);
        pushGeoForMat(inst.geometry, _bakeRelMat, mat, inst.renderOrder, inst.receiveShadow);
      }
      return;
    }
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!mat) return;
      _bakeRelMat.multiplyMatrices(_bakeInvRoot, mesh.matrixWorld);
      pushGeoForMat(mesh.geometry, _bakeRelMat, mat, mesh.renderOrder, mesh.receiveShadow);
    }
  });

  const parts: BakedStaticPart[] = [];
  const tmpE = _bakeTmpMat4.elements;
  for (const bucket of buckets.values()) {
    const totalVerts = bucket.totalVerts;
    if (totalVerts === 0) continue;

    const outPos = new Float32Array(totalVerts * 3);
    const outNorm = new Float32Array(totalVerts * 3);
    const outUv = new Float32Array(totalVerts * 2);

    let dstVert = 0;
    const geos = bucket.geos;
    const matrices = bucket.matrices;
    for (let gi = 0; gi < geos.length; gi++) {
      const src = geos[gi];
      const posAttr = src.attributes.position as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
      const normAttr = src.attributes.normal as
        | THREE.BufferAttribute
        | THREE.InterleavedBufferAttribute
        | undefined;
      const uvAttr = src.attributes.uv as
        | THREE.BufferAttribute
        | THREE.InterleavedBufferAttribute
        | undefined;
      const indexAttr = src.index;

      const mOff = gi * 16;
      const m0 = matrices[mOff];
      const m1 = matrices[mOff + 1];
      const m2 = matrices[mOff + 2];
      const m3 = matrices[mOff + 3];
      const m4 = matrices[mOff + 4];
      const m5 = matrices[mOff + 5];
      const m6 = matrices[mOff + 6];
      const m7 = matrices[mOff + 7];
      const m8 = matrices[mOff + 8];
      const m9 = matrices[mOff + 9];
      const m10 = matrices[mOff + 10];
      const m11 = matrices[mOff + 11];
      const m12 = matrices[mOff + 12];
      const m13 = matrices[mOff + 13];
      const m14 = matrices[mOff + 14];
      const m15 = matrices[mOff + 15];

      tmpE[0] = m0; tmpE[1] = m1; tmpE[2] = m2; tmpE[3] = m3;
      tmpE[4] = m4; tmpE[5] = m5; tmpE[6] = m6; tmpE[7] = m7;
      tmpE[8] = m8; tmpE[9] = m9; tmpE[10] = m10; tmpE[11] = m11;
      tmpE[12] = m12; tmpE[13] = m13; tmpE[14] = m14; tmpE[15] = m15;
      _bakeNormalMat.getNormalMatrix(_bakeTmpMat4);
      const ne = _bakeNormalMat.elements;
      const n0 = ne[0], n1 = ne[1], n2 = ne[2];
      const n3 = ne[3], n4 = ne[4], n5 = ne[5];
      const n6 = ne[6], n7 = ne[7], n8 = ne[8];

      const vertCount = indexAttr ? indexAttr.count : posAttr.count;
      const startDst = dstVert;
      const posFast = !(posAttr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;
      const normFast =
        normAttr !== undefined &&
        !(normAttr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;
      const uvFast =
        uvAttr !== undefined &&
        !(uvAttr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;

      const posArr = posFast ? (posAttr as THREE.BufferAttribute).array : null;
      const normArr = normFast ? (normAttr as THREE.BufferAttribute).array : null;
      const uvArr = uvFast ? (uvAttr as THREE.BufferAttribute).array : null;
      const idxArr = indexAttr ? indexAttr.array : null;

      if (posFast && normFast && uvFast && posArr && normArr && uvArr) {
        if (idxArr) {
          for (let i = 0; i < vertCount; i++) {
            const vi = idxArr[i];
            const s3 = vi * 3;
            const s2 = vi * 2;
            const d3 = dstVert * 3;
            const d2 = dstVert * 2;
            const px = posArr[s3];
            const py = posArr[s3 + 1];
            const pz = posArr[s3 + 2];
            outPos[d3] = m0 * px + m4 * py + m8 * pz + m12;
            outPos[d3 + 1] = m1 * px + m5 * py + m9 * pz + m13;
            outPos[d3 + 2] = m2 * px + m6 * py + m10 * pz + m14;

            const nx = normArr[s3];
            const ny = normArr[s3 + 1];
            const nz = normArr[s3 + 2];
            const rnx = n0 * nx + n3 * ny + n6 * nz;
            const rny = n1 * nx + n4 * ny + n7 * nz;
            const rnz = n2 * nx + n5 * ny + n8 * nz;
            const lenSq = rnx * rnx + rny * rny + rnz * rnz;
            if (lenSq > 0) {
              const invLen = 1 / Math.sqrt(lenSq);
              outNorm[d3] = rnx * invLen;
              outNorm[d3 + 1] = rny * invLen;
              outNorm[d3 + 2] = rnz * invLen;
            } else {
              outNorm[d3] = 0;
              outNorm[d3 + 1] = 1;
              outNorm[d3 + 2] = 0;
            }

            outUv[d2] = uvArr[s2];
            outUv[d2 + 1] = uvArr[s2 + 1];
            dstVert++;
          }
        } else {
          for (let i = 0; i < vertCount; i++) {
            const s3 = i * 3;
            const s2 = i * 2;
            const d3 = dstVert * 3;
            const d2 = dstVert * 2;
            const px = posArr[s3];
            const py = posArr[s3 + 1];
            const pz = posArr[s3 + 2];
            outPos[d3] = m0 * px + m4 * py + m8 * pz + m12;
            outPos[d3 + 1] = m1 * px + m5 * py + m9 * pz + m13;
            outPos[d3 + 2] = m2 * px + m6 * py + m10 * pz + m14;

            const nx = normArr[s3];
            const ny = normArr[s3 + 1];
            const nz = normArr[s3 + 2];
            const rnx = n0 * nx + n3 * ny + n6 * nz;
            const rny = n1 * nx + n4 * ny + n7 * nz;
            const rnz = n2 * nx + n5 * ny + n8 * nz;
            const lenSq = rnx * rnx + rny * rny + rnz * rnz;
            if (lenSq > 0) {
              const invLen = 1 / Math.sqrt(lenSq);
              outNorm[d3] = rnx * invLen;
              outNorm[d3 + 1] = rny * invLen;
              outNorm[d3 + 2] = rnz * invLen;
            } else {
              outNorm[d3] = 0;
              outNorm[d3 + 1] = 1;
              outNorm[d3 + 2] = 0;
            }

            outUv[d2] = uvArr[s2];
            outUv[d2 + 1] = uvArr[s2 + 1];
            dstVert++;
          }
        }
      } else {
        for (let i = 0; i < vertCount; i++) {
          const vi = idxArr ? idxArr[i] : i;
          const d3 = dstVert * 3;
          const d2 = dstVert * 2;
          const px = posAttr.getX(vi);
          const py = posAttr.getY(vi);
          const pz = posAttr.getZ(vi);
          outPos[d3] = m0 * px + m4 * py + m8 * pz + m12;
          outPos[d3 + 1] = m1 * px + m5 * py + m9 * pz + m13;
          outPos[d3 + 2] = m2 * px + m6 * py + m10 * pz + m14;

          if (normAttr) {
            const nx = normAttr.getX(vi);
            const ny = normAttr.getY(vi);
            const nz = normAttr.getZ(vi);
            const rnx = n0 * nx + n3 * ny + n6 * nz;
            const rny = n1 * nx + n4 * ny + n7 * nz;
            const rnz = n2 * nx + n5 * ny + n8 * nz;
            const lenSq = rnx * rnx + rny * rny + rnz * rnz;
            if (lenSq > 0) {
              const invLen = 1 / Math.sqrt(lenSq);
              outNorm[d3] = rnx * invLen;
              outNorm[d3 + 1] = rny * invLen;
              outNorm[d3 + 2] = rnz * invLen;
            }
          }
          if (uvAttr) {
            outUv[d2] = uvAttr.getX(vi);
            outUv[d2 + 1] = uvAttr.getY(vi);
          }
          dstVert++;
        }

        // Compute flat triangle normals in-place if source geometry lacked a normal attribute
        if (!normAttr) {
          for (let v = startDst; v + 2 < dstVert; v += 3) {
            const i0 = v * 3;
            const i1 = (v + 1) * 3;
            const i2 = (v + 2) * 3;
            const abx = outPos[i1] - outPos[i0];
            const aby = outPos[i1 + 1] - outPos[i0 + 1];
            const abz = outPos[i1 + 2] - outPos[i0 + 2];
            const acx = outPos[i2] - outPos[i0];
            const acy = outPos[i2 + 1] - outPos[i0 + 1];
            const acz = outPos[i2 + 2] - outPos[i0 + 2];
            let fnx = aby * acz - abz * acy;
            let fny = abz * acx - abx * acz;
            let fnz = abx * acy - aby * acx;
            const lenSq = fnx * fnx + fny * fny + fnz * fnz;
            if (lenSq > 0) {
              const inv = 1 / Math.sqrt(lenSq);
              fnx *= inv;
              fny *= inv;
              fnz *= inv;
            } else {
              fnx = 0;
              fny = 1;
              fnz = 0;
            }
            outNorm[i0] = fnx; outNorm[i0 + 1] = fny; outNorm[i0 + 2] = fnz;
            outNorm[i1] = fnx; outNorm[i1 + 1] = fny; outNorm[i1 + 2] = fnz;
            outNorm[i2] = fnx; outNorm[i2 + 1] = fny; outNorm[i2 + 2] = fnz;
          }
        }
      }
    }

    // Direct zero-allocation write for queued pushBakedBox entries
    const boxes = bucket.boxes;
    for (let bo = 0; bo < boxes.length; bo += 22) {
      const m0 = boxes[bo];
      const m1 = boxes[bo + 1];
      const m2 = boxes[bo + 2];
      const m4 = boxes[bo + 4];
      const m5 = boxes[bo + 5];
      const m6 = boxes[bo + 6];
      const m8 = boxes[bo + 8];
      const m9 = boxes[bo + 9];
      const m10 = boxes[bo + 10];
      const m12 = boxes[bo + 12];
      const m13 = boxes[bo + 13];
      const m14 = boxes[bo + 14];
      const bw = boxes[bo + 16];
      const bh = boxes[bo + 17];
      const bd = boxes[bo + 18];
      const refU = boxes[bo + 19];
      const refV = boxes[bo + 20];
      const vOffset = boxes[bo + 21];

      const uScaleX = bd / refU;
      const vScaleX = bh / refV;
      const uScaleY = bw / refU;
      const vScaleY = bd / refV;
      const uScaleZ = bw / refU;
      const vScaleZ = bh / refV;

      const isAxisAlignedIdentity =
        m0 === 1 && m5 === 1 && m10 === 1 &&
        m1 === 0 && m2 === 0 && m4 === 0 && m6 === 0 && m8 === 0 && m9 === 0;

      if (isAxisAlignedIdentity) {
        for (let i = 0; i < 36; i++) {
          const s3 = i * 3;
          const s2 = i * 2;
          const d3 = dstVert * 3;
          const d2 = dstVert * 2;
          outPos[d3] = _UNIT_BOX_POS[s3] * bw + m12;
          outPos[d3 + 1] = _UNIT_BOX_POS[s3 + 1] * bh + m13;
          outPos[d3 + 2] = _UNIT_BOX_POS[s3 + 2] * bd + m14;
          outNorm[d3] = _UNIT_BOX_NORM[s3];
          outNorm[d3 + 1] = _UNIT_BOX_NORM[s3 + 1];
          outNorm[d3 + 2] = _UNIT_BOX_NORM[s3 + 2];
          const fk = _UNIT_BOX_FACE_KIND[i];
          if (fk === 0) {
            outUv[d2] = _UNIT_BOX_UV[s2] * uScaleX;
            outUv[d2 + 1] = _UNIT_BOX_UV[s2 + 1] * vScaleX + vOffset;
          } else if (fk === 1) {
            outUv[d2] = _UNIT_BOX_UV[s2] * uScaleY;
            outUv[d2 + 1] = _UNIT_BOX_UV[s2 + 1] * vScaleY;
          } else {
            outUv[d2] = _UNIT_BOX_UV[s2] * uScaleZ;
            outUv[d2 + 1] = _UNIT_BOX_UV[s2 + 1] * vScaleZ + vOffset;
          }
          dstVert++;
        }
      } else {
        tmpE[0] = m0; tmpE[1] = m1; tmpE[2] = m2; tmpE[3] = boxes[bo + 3];
        tmpE[4] = m4; tmpE[5] = m5; tmpE[6] = m6; tmpE[7] = boxes[bo + 7];
        tmpE[8] = m8; tmpE[9] = m9; tmpE[10] = m10; tmpE[11] = boxes[bo + 11];
        tmpE[12] = m12; tmpE[13] = m13; tmpE[14] = m14; tmpE[15] = boxes[bo + 15];
        _bakeNormalMat.getNormalMatrix(_bakeTmpMat4);
        const ne = _bakeNormalMat.elements;
        const n0 = ne[0], n1 = ne[1], n2 = ne[2];
        const n3 = ne[3], n4 = ne[4], n5 = ne[5];
        const n6 = ne[6], n7 = ne[7], n8 = ne[8];

        for (let i = 0; i < 36; i++) {
          const s3 = i * 3;
          const s2 = i * 2;
          const d3 = dstVert * 3;
          const d2 = dstVert * 2;
          const px = _UNIT_BOX_POS[s3] * bw;
          const py = _UNIT_BOX_POS[s3 + 1] * bh;
          const pz = _UNIT_BOX_POS[s3 + 2] * bd;
          outPos[d3] = m0 * px + m4 * py + m8 * pz + m12;
          outPos[d3 + 1] = m1 * px + m5 * py + m9 * pz + m13;
          outPos[d3 + 2] = m2 * px + m6 * py + m10 * pz + m14;

          const nx = _UNIT_BOX_NORM[s3];
          const ny = _UNIT_BOX_NORM[s3 + 1];
          const nz = _UNIT_BOX_NORM[s3 + 2];
          const rnx = n0 * nx + n3 * ny + n6 * nz;
          const rny = n1 * nx + n4 * ny + n7 * nz;
          const rnz = n2 * nx + n5 * ny + n8 * nz;
          const lenSq = rnx * rnx + rny * rny + rnz * rnz;
          if (lenSq > 0) {
            const invLen = 1 / Math.sqrt(lenSq);
            outNorm[d3] = rnx * invLen;
            outNorm[d3 + 1] = rny * invLen;
            outNorm[d3 + 2] = rnz * invLen;
          } else {
            outNorm[d3] = 0;
            outNorm[d3 + 1] = 1;
            outNorm[d3 + 2] = 0;
          }

          const fk = _UNIT_BOX_FACE_KIND[i];
          if (fk === 0) {
            outUv[d2] = _UNIT_BOX_UV[s2] * uScaleX;
            outUv[d2 + 1] = _UNIT_BOX_UV[s2 + 1] * vScaleX + vOffset;
          } else if (fk === 1) {
            outUv[d2] = _UNIT_BOX_UV[s2] * uScaleY;
            outUv[d2 + 1] = _UNIT_BOX_UV[s2 + 1] * vScaleY;
          } else {
            outUv[d2] = _UNIT_BOX_UV[s2] * uScaleZ;
            outUv[d2 + 1] = _UNIT_BOX_UV[s2 + 1] * vScaleZ + vOffset;
          }
          dstVert++;
        }
      }
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
    const finalGeo = regGeoFn(merged);
    finalGeo.computeBoundingBox();
    finalGeo.computeBoundingSphere();
    parts.push({
      geo: finalGeo,
      mat: bucket.mat,
      renderOrder: bucket.renderOrder,
      receiveShadow: bucket.receiveShadow,
    });
  }
  return parts;
}

const _winDummy = new THREE.Object3D();

// Helper to transform local XZ box to world AABB given block center + 90deg rotation steps
export function localBoxToWorldAABB(
  cx: number,
  cz: number,
  rotSteps: number,
  lx: number,
  lz: number,
  halfW: number,
  halfD: number,
  maxY: number,
  minY = -0.5
): CollisionBox {
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));

  const wx = cx + lx * cos + lz * sin;
  const wz = cz - lx * sin + lz * cos;

  const w = rotSteps % 2 === 0 ? halfW : halfD;
  const d = rotSteps % 2 === 0 ? halfD : halfW;

  return {
    minX: wx - w,
    maxX: wx + w,
    minZ: wz - d,
    maxZ: wz + d,
    minY,
    maxY,
  };
}

export function localRotatedBoxToWorldOBB(
  worldCx: number,
  worldCz: number,
  rotY: number,
  localX: number,
  localZ: number,
  halfX: number,
  halfZ: number,
  maxY: number,
  minY = -0.5
): CollisionBox {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const cx = worldCx + localX * cos + localZ * sin;
  const cz = worldCz - localX * sin + localZ * cos;
  const extX = Math.abs(halfX * cos) + Math.abs(halfZ * sin);
  const extZ = Math.abs(halfX * sin) + Math.abs(halfZ * cos);

  return {
    minX: cx - extX,
    maxX: cx + extX,
    minZ: cz - extZ,
    maxZ: cz + extZ,
    minY,
    maxY,
    obb: {
      cx,
      cz,
      cos,
      sin,
      hx: halfX,
      hz: halfZ,
    },
  };
}

export function localRotatedToWorldXZ(
  lx: number,
  lz: number,
  worldCx: number,
  worldCz: number,
  rotY: number
): [number, number] {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return [worldCx + lx * cos + lz * sin, worldCz - lx * sin + lz * cos];
}

export function localRotatedDirToWorld(
  dlx: number,
  dly: number,
  dlz: number,
  rotY: number
): THREE.Vector3 {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return new THREE.Vector3(dlx * cos + dlz * sin, dly, -dlx * sin + dlz * cos).normalize();
}

export function worldToLocalXZ(
  wx: number,
  wz: number,
  cx: number,
  cz: number,
  rotSteps: number
): [number, number] {
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  const dx = wx - cx;
  const dz = wz - cz;
  return [dx * cos - dz * sin, dx * sin + dz * cos];
}

export function localToWorldXZ(
  lx: number,
  lz: number,
  cx: number,
  cz: number,
  rotSteps: number
): [number, number] {
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  return [cx + lx * cos + lz * sin, cz - lx * sin + lz * cos];
}

export function localDirToWorld(
  dlx: number,
  dly: number,
  dlz: number,
  rotSteps: number
): THREE.Vector3 {
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  return new THREE.Vector3(dlx * cos + dlz * sin, dly, -dlx * sin + dlz * cos).normalize();
}

export function pushLightAnchor(
  anchors: LightAnchor[],
  cx: number,
  cz: number,
  rotSteps: number,
  lx: number,
  ly: number,
  lz: number,
  color: number,
  baseIntensity: number,
  distance: number,
  decay: number,
  phase: number,
  isUnderground: boolean,
  hotelKey?: string,
  hasConeShadow = false,
  isShoreLight = false
): LightAnchor {
  const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
  const anchor: LightAnchor = {
    worldPos: new THREE.Vector3(wx, ly, wz),
    color,
    baseIntensity,
    distance,
    decay,
    phase,
    isUnderground,
    hotelKey,
    hasConeShadow,
    isShoreLight,
  };
  anchors.push(anchor);
  return anchor;
}

export function pushRainSpout(
  spouts: RainSpoutPoint[],
  cx: number,
  cz: number,
  rotSteps: number,
  lx: number,
  ly: number,
  lz: number,
  groundY: number,
  localOutX: number,
  localOutZ: number,
  kind: RainSpoutPoint['kind']
): void {
  const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  const ox = localOutX * cos + localOutZ * sin;
  const oz = -localOutX * sin + localOutZ * cos;
  const len = Math.hypot(ox, oz) || 1;
  spouts.push({
    x: wx,
    y: ly,
    z: wz,
    groundY,
    outX: ox / len,
    outZ: oz / len,
    kind,
  });
}

export function pushRectCornerSpouts(
  spouts: RainSpoutPoint[],
  cx: number,
  cz: number,
  rotSteps: number,
  centerX: number,
  centerZ: number,
  halfW: number,
  halfD: number,
  spoutY: number,
  groundY: number,
  kind: RainSpoutPoint['kind'],
  yaw = 0
): void {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const rx = sx * halfW;
      const rz = sz * halfD;
      const lx = centerX + rx * cosY + rz * sinY;
      const lz = centerZ - rx * sinY + rz * cosY;
      const ox = sx * cosY + sz * sinY;
      const oz = -sx * sinY + sz * cosY;
      pushRainSpout(spouts, cx, cz, rotSteps, lx, spoutY, lz, groundY, ox, oz, kind);
    }
  }
}

export function pushRainShelterBox(
  shelters: RainShelterBox[],
  cx: number,
  cz: number,
  rotSteps: number,
  centerX: number,
  centerZ: number,
  halfW: number,
  halfD: number,
  minY: number,
  maxY: number
): void {
  const [wx1, wz1] = localToWorldXZ(centerX - halfW, centerZ - halfD, cx, cz, rotSteps);
  const [wx2, wz2] = localToWorldXZ(centerX + halfW, centerZ + halfD, cx, cz, rotSteps);
  shelters.push({
    minX: Math.min(wx1, wx2),
    maxX: Math.max(wx1, wx2),
    minY,
    maxY,
    minZ: Math.min(wz1, wz2),
    maxZ: Math.max(wz1, wz2),
  });
}

export function applyBoxWorldUVs(
  geo: THREE.BoxGeometry,
  w: number,
  h: number,
  d: number,
  refU: number,
  refV = refU,
  vOffset = 0
): THREE.BoxGeometry {
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    let u = uv.getX(i);
    let v = uv.getY(i);
    if (nx > 0.5) {
      u *= d / refU;
      v = v * (h / refV) + vOffset;
    } else if (ny > 0.5) {
      u *= w / refU;
      v *= d / refV;
    } else {
      u *= w / refU;
      v = v * (h / refV) + vOffset;
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  return geo;
}

export interface BuildingExteriorDetailOpts {
  x: number;
  z: number;
  yBase: number;
  h: number;
  w: number;
  d: number;
  wallMat: THREE.Material;
  mats: MaterialLibrary;
  includeCorners?: boolean;
  includeBasePlinth?: boolean;
  includeQuoins?: boolean;
  includeCornice?: boolean;
  solidCornice?: boolean;
  includeRoof?: boolean;
  skipYRange?: { minY: number; maxY: number; testXZ: (x: number, z: number) => boolean };
}

export function appendBuildingExteriorDetails(
  targetGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  opts: BuildingExteriorDetailOpts
): void {
  const {
    x,
    z,
    yBase,
    h,
    w,
    d,
    wallMat,
    mats,
    includeCorners = true,
    includeBasePlinth = false,
    includeQuoins = true,
    includeCornice = true,
    solidCornice = true,
    includeRoof = true,
    skipYRange,
  } = opts;

  const trimMat = wallMat === mats.limestone ? mats.sootConcrete : mats.limestone;
  const corniceMat = mats.limestone;
  const topY = yBase + h;

  const pushBox = (
    bw: number,
    bh: number,
    bd: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    refU = 20
  ) => {
    const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU);
    tmpGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(px, py, pz);
    targetGroup.add(mesh);
  };

  if (includeCorners) {
    const pilasterW = 0.84;
    const cornerOffX = w / 2 - 0.22;
    const cornerOffZ = d / 2 - 0.22;
    const pilasterH = Math.max(0.5, h - 0.28);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = x + sx * cornerOffX;
        const cz = z + sz * cornerOffZ;
        const skipCorner = Boolean(skipYRange && skipYRange.testXZ(cx, cz));

        // Vertical projecting corner pilaster framing both adjacent walls
        if (skipCorner && skipYRange) {
          const pTop = yBase + pilasterH;
          if (skipYRange.minY > yBase + 0.2) {
            const botH = Math.min(skipYRange.minY, pTop) - yBase;
            pushBox(pilasterW, botH, pilasterW, cx, yBase + botH / 2, cz, mats.limestone);
          }
          if (pTop > skipYRange.maxY + 0.2) {
            const botStart = Math.max(yBase, skipYRange.maxY);
            const upH = pTop - botStart;
            pushBox(pilasterW, upH, pilasterW, cx, botStart + upH / 2, cz, mats.limestone);
          }
        } else {
          pushBox(pilasterW, pilasterH, pilasterW, cx, yBase + pilasterH / 2, cz, mats.limestone);
        }

        if (includeBasePlinth) {
          pushBox(1.06, 1.32, 1.06, cx, yBase + 0.66, cz, trimMat);
        }

        if (includeQuoins) {
          const qStart = yBase + (includeBasePlinth ? 1.85 : 0.75);
          const qEnd = Math.min(topY - 1.25, yBase + 7.2);
          for (let qy = qStart; qy <= qEnd; qy += 1.25) {
            if (skipCorner && skipYRange && qy >= skipYRange.minY && qy <= skipYRange.maxY) {
              continue;
            }
            pushBox(0.96, 0.44, 0.96, cx, qy, cz, trimMat);
          }
        }

        // Stepped capital block tucked directly beneath the cornice necking
        if (includeCornice && h > 2.2) {
          pushBox(1.0, 0.44, 1.0, cx, topY - 0.46, cz, trimMat);
        }
      }
    }
  }

  if (includeCornice) {
    if (solidCornice) {
      // Under-cornice necking molding + projecting stone cornice crown
      pushBox(w + 0.46, 0.3, d + 0.46, x, topY - 0.13, z, trimMat);
      pushBox(w + 0.9, 0.34, d + 0.9, x, topY + 0.19, z, corniceMat);
    } else {
      // Hollow 4-sided perimeter belt cornice (keeps interior spaces such as hotel atriums open)
      const beltW = 1.24;
      pushBox(beltW, 0.38, d + 0.88, x - (w / 2 - 0.18), topY - 0.02, z, corniceMat);
      pushBox(beltW, 0.38, d + 0.88, x + (w / 2 - 0.18), topY - 0.02, z, corniceMat);
      pushBox(w + 0.88, 0.38, beltW, x, topY - 0.02, z - (d / 2 - 0.18), corniceMat);
      pushBox(w + 0.88, 0.38, beltW, x, topY - 0.02, z + (d / 2 - 0.18), corniceMat);
    }
  }

  if (includeRoof) {
    // Built-up tar paper roof membrane inset cleanly inside the stone cornice rim
    pushBox(w + 0.12, 0.06, d + 0.12, x, topY + 0.39, z, mats.tarPaperRoof, 8);
  }
}

export function buildInstancedMeshFromMatrices(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  matrices: THREE.Matrix4[]
): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
  for (let i = 0; i < matrices.length; i++) {
    inst.setMatrixAt(i, matrices[i]);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

export function addWindowsGrid(
  batch: WindowBatch,
  width: number,
  height: number,
  depth: number,
  yBase: number,
  rng: () => number,
  skipFrontGround = false,
  xOffset = 0,
  zOffset = 0,
  skipPredicate?: (px: number, py: number, pz: number) => boolean
): void {
  const colsX = Math.max(2, Math.floor((width - 4) / 3.8));
  const colsZ = Math.max(2, Math.floor((depth - 4) / 3.8));
  const floors = Math.max(1, Math.floor((height - 2) / 4.2));
  const spacingX = (width - 4) / colsX;
  const spacingZ = (depth - 4) / colsZ;

  const pushWin = (px: number, py: number, pz: number, rotY: number) => {
    if (skipPredicate && skipPredicate(px, py, pz)) return;
    _winDummy.position.set(px, py, pz);
    _winDummy.rotation.set(0, rotY, 0);
    _winDummy.scale.set(1, 1, 1);
    _winDummy.updateMatrix();
    const r = rng();
    const mat4 = _winDummy.matrix.clone();
    if (r < 0.16) batch.lit.push(mat4);
    else if (r < 0.38) batch.boarded.push(mat4);
    else batch.dark.push(mat4);
  };

  for (let f = 0; f < floors; f++) {
    const wy = yBase + 2.4 + f * 4.2;
    if (wy > yBase + height - 1.6) continue;

    for (let c = 0; c < colsX; c++) {
      const wx = -((colsX - 1) * spacingX) / 2 + c * spacingX;
      if (!(skipFrontGround && f === 0 && Math.abs(wx) < 6.2)) {
        pushWin(xOffset + wx, wy, zOffset + depth / 2 + 0.05, 0);
      }
      pushWin(xOffset + wx, wy, zOffset - depth / 2 - 0.05, Math.PI);
    }

    for (let c = 0; c < colsZ; c++) {
      const wz = -((colsZ - 1) * spacingZ) / 2 + c * spacingZ;
      pushWin(xOffset + width / 2 + 0.05, wy, zOffset + wz, Math.PI / 2);
      pushWin(xOffset - width / 2 - 0.05, wy, zOffset + wz, -Math.PI / 2);
    }
  }
}

export interface CityBuilderContext {
  seed: number;
  mats: MaterialLibrary;
  isSoftwareGl: boolean;
  shadowVolumeRoot: THREE.Group;
  sharedGeos: Set<THREE.BufferGeometry>;
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T;
  regMat: <T extends THREE.Material>(m: T) => T;
  regTex: <T extends THREE.Texture>(t: T) => T;
  streetPlaneGeo: THREE.PlaneGeometry;
  sidewalkGeo: THREE.BoxGeometry;
  windowPaneGeo: THREE.PlaneGeometry;
  redSigMat: THREE.MeshBasicMaterial;
  greenSigMat: THREE.MeshBasicMaterial;
  blueSigMat: THREE.MeshBasicMaterial;
  carLampMat: THREE.MeshBasicMaterial;
  lampPoleOccluder: OccluderTemplate;
  pedestalOccluder: OccluderTemplate;
  fountainParticles: FountainParticleLibrary;
  pushStaticBoxCaster: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    localRotX?: number,
    localRotY?: number,
    localRotZ?: number
  ) => void;
  pushStaticPrismCaster: (
    casters: StaticShadowCaster[],
    template: OccluderTemplate,
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    scaleX?: number,
    scaleY?: number,
    scaleZ?: number,
    localRotY?: number
  ) => void;
  finalizeBlockShadowMesh: (
    casters: StaticShadowCaster[],
    extrudeDist?: number
  ) => { mesh: THREE.Mesh; bounds: THREE.Box3 };
  flushWindowBatch: (target: THREE.Group, batch: WindowBatch) => void;
  isPointNearStreetcarTrack: (wx: number, wz: number, pad?: number) => boolean;
  isPointInStreetcarClearance: (wx: number, wz: number, extraPad?: number) => boolean;
  dispose: () => void;
}

export function createCityBuilderContext(
  seed: number,
  mats: MaterialLibrary,
  isSoftwareGl: boolean,
  shadowVolumeRoot: THREE.Group,
  streetcarClearance?: {
    isPointNearTrack: (wx: number, wz: number, pad?: number) => boolean;
    isPointInStreetcarClearance: (wx: number, wz: number, extraPad?: number) => boolean;
  }
): CityBuilderContext {
  const shadowPlaceholderMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
  });
  const shadowDummy = new THREE.Object3D();
  shadowDummy.rotation.order = 'YXZ';

  // Shared reusable geometries, materials & textures to minimize allocations & draw-call overhead
  const sharedGeos = new Set<THREE.BufferGeometry>();
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.add(g);
    return g;
  };
  const sharedMats: THREE.Material[] = [];
  const regMat = <T extends THREE.Material>(m: T): T => {
    sharedMats.push(m);
    return m;
  };
  const sharedTexs: THREE.Texture[] = [];
  const regTex = <T extends THREE.Texture>(t: T): T => {
    sharedTexs.push(t);
    return t;
  };
  const fountainParticles = createFountainParticleLibrary(regGeo, regMat);

  const streetPlaneGeo = regGeo(new THREE.PlaneGeometry(GRID_STEP, GRID_STEP));
  streetPlaneGeo.rotateX(-Math.PI / 2);

  const sidewalkGeo = regGeo(
    applyBoxWorldUVs(
      new THREE.BoxGeometry(BLOCK_SIZE, 0.14, BLOCK_SIZE),
      BLOCK_SIZE,
      0.14,
      BLOCK_SIZE,
      BLOCK_SIZE
    )
  );
  const windowPaneGeo = regGeo(new THREE.PlaneGeometry(1.5, 2.3));

  const redSigMat = regMat(new THREE.MeshBasicMaterial({ color: 0xd93829 }));
  const greenSigMat = regMat(new THREE.MeshBasicMaterial({ color: 0x3ea86b }));
  const blueSigMat = regMat(new THREE.MeshBasicMaterial({ color: 0x2b7fff }));
  const carLampMat = regMat(
    mats.applyDistanceFade(new THREE.MeshBasicMaterial({ color: 0xfff0c2 }))
  );

  const lampPoleOccluder = createClosedPrismOccluderTemplate(0.14, 0.24, 5.6, 6);
  const pedestalOccluder = createClosedPrismOccluderTemplate(0.32, 0.42, 0.86, 8);

  const pushStaticBoxCaster = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    localRotX = 0,
    localRotY = 0,
    localRotZ = 0
  ) => {
    const rotAngle = rotSteps * (Math.PI / 2);
    const cos = Math.round(Math.cos(rotAngle));
    const sin = Math.round(Math.sin(rotAngle));
    const wx = cx + lx * cos + lz * sin;
    const wz = cz - lx * sin + lz * cos;
    shadowDummy.position.set(wx, ly, wz);
    shadowDummy.rotation.set(localRotX, rotAngle + localRotY, localRotZ);
    shadowDummy.scale.set(w, h, d);
    shadowDummy.updateMatrix();
    casters.push({ template: UNIT_BOX_OCCLUDER, matrix: shadowDummy.matrix.clone() });
  };

  const pushStaticPrismCaster = (
    casters: StaticShadowCaster[],
    template: OccluderTemplate,
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    scaleX = 1,
    scaleY = 1,
    scaleZ = 1,
    localRotY = 0
  ) => {
    const rotAngle = rotSteps * (Math.PI / 2);
    const cos = Math.round(Math.cos(rotAngle));
    const sin = Math.round(Math.sin(rotAngle));
    const wx = cx + lx * cos + lz * sin;
    const wz = cz - lx * sin + lz * cos;
    shadowDummy.position.set(wx, ly, wz);
    shadowDummy.rotation.set(0, rotAngle + localRotY, 0);
    shadowDummy.scale.set(scaleX, scaleY, scaleZ);
    shadowDummy.updateMatrix();
    casters.push({ template, matrix: shadowDummy.matrix.clone() });
  };

  const finalizeBlockShadowMesh = (casters: StaticShadowCaster[], extrudeDist?: number) => {
    const geo = buildStaticShadowVolumeGeometry(casters, undefined, extrudeDist);
    const mesh = new THREE.Mesh(geo, shadowPlaceholderMat);
    mesh.frustumCulled = false;
    shadowVolumeRoot.add(mesh);
    return {
      mesh,
      bounds: geo.boundingBox ? geo.boundingBox.clone() : new THREE.Box3(),
    };
  };

  const flushWindowBatch = (target: THREE.Group, batch: WindowBatch): void => {
    if (batch.dark.length > 0) {
      target.add(buildInstancedMeshFromMatrices(windowPaneGeo, mats.windowDark, batch.dark));
    }
    if (batch.lit.length > 0) {
      target.add(buildInstancedMeshFromMatrices(windowPaneGeo, mats.windowWarmLit, batch.lit));
    }
    if (batch.boarded.length > 0) {
      target.add(buildInstancedMeshFromMatrices(windowPaneGeo, mats.windowBoarded, batch.boarded));
    }
  };

  return {
    seed,
    mats,
    isSoftwareGl,
    shadowVolumeRoot,
    sharedGeos,
    regGeo,
    regMat,
    regTex,
    streetPlaneGeo,
    sidewalkGeo,
    windowPaneGeo,
    redSigMat,
    greenSigMat,
    blueSigMat,
    carLampMat,
    lampPoleOccluder,
    pedestalOccluder,
    fountainParticles,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    flushWindowBatch,
    isPointNearStreetcarTrack: streetcarClearance?.isPointNearTrack ?? (() => false),
    isPointInStreetcarClearance: streetcarClearance?.isPointInStreetcarClearance ?? (() => false),
    dispose: () => {
      sharedGeos.forEach((g) => g.dispose());
      sharedGeos.clear();
      sharedMats.forEach((m) => m.dispose());
      sharedTexs.forEach((t) => t.dispose());
      shadowPlaceholderMat.dispose();
    },
  };
}
