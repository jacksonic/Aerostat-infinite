import * as THREE from 'three';
import {
  FountainParticleLibrary,
  createFountainParticleLibrary,
} from './fountainParticles';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CollisionBox, LightAnchor } from '../../types/world';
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

export const WATERFRONT_BZ = 1;
export const OCEAN_START_BZ = 2;

export const BLOCK_SIZE = 58;
export const STREET_WIDTH = 12;
export const GRID_STEP = BLOCK_SIZE + STREET_WIDTH; // 70m center-to-center

// Three concentric city zones measured in block distance from Union Station (0, 0), 20-block radius per zone
export type CityZone = 'downtown' | 'midtown' | 'country';
export const DOWNTOWN_RADIUS_BLOCKS = 20;
export const MIDTOWN_RADIUS_BLOCKS = 40;

export function getBlockDistanceFromUnion(bx: number, bz: number): number {
  return Math.hypot(bx, bz);
}

export function getCityZone(bx: number, bz: number): CityZone {
  const dist = Math.hypot(bx, bz);
  if (dist <= DOWNTOWN_RADIUS_BLOCKS) return 'downtown';
  if (dist <= MIDTOWN_RADIUS_BLOCKS) return 'midtown';
  return 'country';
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

// Red Line NW country-zone transition: last underground station at (-28,-28) (dist 39.6 <= 40),
// open-cut surface ramp at (-29,-29), 3-block surface switching yard at (-30..-32, -30..-32)
export const RED_LINE_MAX_STATION_B = -28;
export const RED_YARD_RAMP_B = -29;
export const RED_YARD_MIN_B = -32;

export function isRedLineSurfaceRampBlock(bx: number, bz: number): boolean {
  return bx === bz && bx === RED_YARD_RAMP_B;
}

export function isRedLineSwitchingYardBlock(bx: number, bz: number): boolean {
  return bx === bz && bx <= RED_YARD_RAMP_B - 1 && bx >= RED_YARD_MIN_B;
}

export function isDiagonalRedLineStation(bx: number, bz: number): boolean {
  return bx === bz && bx % 2 === 0 && bz <= 0 && bx >= RED_LINE_MAX_STATION_B;
}

export function isDiagonalRedLineTunnel(bx: number, bz: number): boolean {
  return bx === bz && bx % 2 !== 0 && bz < 0 && bx > RED_YARD_RAMP_B;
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

/**
 * Evaluates exact C1-continuous world position, tangent, (u,v) track coordinates,
 * and signed curvature along the 45° Diagonal Red Line Harbourfront Loop on block (1, 1).
 * q = 0 sits at the SE loop apex; q = -RED_UNION_Q at Union SE (Track 1); q = +RED_UNION_Q at Union NW (Track 0).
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
  const halfLoop = RED_LOOP_LEN * 0.5;
  const halfArc2 = RED_LOOP_ARC2_LEN * 0.5;

  let u: number;
  let v: number;
  let tu: number;
  let tv: number;
  let curvature: number;

  if (q <= -halfLoop) {
    u = RED_LOOP_JOIN_U - (-halfLoop - q);
    v = DIAG_TRACK_V;
    tu = 1;
    tv = 0;
    curvature = 0;
  } else if (q < -halfArc2) {
    const s = q + halfLoop;
    const theta = s / RED_LOOP_FILLET_R;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    u = RED_LOOP_JOIN_U + RED_LOOP_FILLET_R * sinT;
    v = DIAG_TRACK_V + RED_LOOP_FILLET_R * (1 - cosT);
    tu = cosT;
    tv = sinT;
    curvature = 1 / RED_LOOP_FILLET_R;
  } else if (q <= halfArc2) {
    const phi = -q / RED_LOOP_RADIUS;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    u = RED_LOOP_CENTER_U + RED_LOOP_RADIUS * cosP;
    v = RED_LOOP_RADIUS * sinP;
    tu = sinP;
    tv = -cosP;
    curvature = -1 / RED_LOOP_RADIUS;
  } else if (q < halfLoop) {
    const beta = (halfLoop - q) / RED_LOOP_FILLET_R;
    const cosB = Math.cos(beta);
    const sinB = Math.sin(beta);
    u = RED_LOOP_JOIN_U + RED_LOOP_FILLET_R * sinB;
    v = -(DIAG_TRACK_V + RED_LOOP_FILLET_R) + RED_LOOP_FILLET_R * cosB;
    tu = -cosB;
    tv = sinB;
    curvature = 1 / RED_LOOP_FILLET_R;
  } else {
    u = RED_LOOP_JOIN_U - (q - halfLoop);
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
  | 'botanical';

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
  if (bz === WATERFRONT_BZ) return 'waterfront';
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
    const roll = kindRng();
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
    if (!isDiagonalRedLineStation(bx, bz) && r < 0.30) {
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
    isBotanicalBlock(bx, bz);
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

export function bakeGroupToParts(
  group: THREE.Group,
  regGeoFn: <T extends THREE.BufferGeometry>(g: T) => T
): BakedStaticPart[] {
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  type Bucket = {
    mat: THREE.Material;
    renderOrder: number;
    receiveShadow: boolean;
    geos: THREE.BufferGeometry[];
  };
  const buckets = new Map<string, Bucket>();
  const matIds = new WeakMap<THREE.Material, number>();
  let nextMatId = 1;

  const pushGeoForMat = (
    src: THREE.BufferGeometry,
    xform: THREE.Matrix4,
    mat: THREE.Material,
    renderOrder: number,
    receiveShadow: boolean
  ) => {
    let mid = matIds.get(mat);
    if (mid === undefined) {
      mid = nextMatId++;
      matIds.set(mat, mid);
    }
    const key = `${mid}_${renderOrder}_${receiveShadow ? 1 : 0}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { mat, renderOrder, receiveShadow, geos: [] };
      buckets.set(key, bucket);
    }
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        g.deleteAttribute(attrName);
      }
    }
    g.applyMatrix4(xform);
    bucket.geos.push(g);
  };

  group.traverse((obj) => {
    if ((obj as THREE.InstancedMesh).isInstancedMesh) {
      const inst = obj as THREE.InstancedMesh;
      const mat = Array.isArray(inst.material) ? inst.material[0] : inst.material;
      if (!mat) return;
      worldMat.multiplyMatrices(invRoot, inst.matrixWorld);
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, instMat);
        relMat.multiplyMatrices(worldMat, instMat);
        pushGeoForMat(inst.geometry, relMat, mat, inst.renderOrder, inst.receiveShadow);
      }
      return;
    }
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!mat) return;
      relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
      pushGeoForMat(mesh.geometry, relMat, mat, mesh.renderOrder, mesh.receiveShadow);
    }
  });

  const parts: BakedStaticPart[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.geos.length === 0) continue;
    let finalGeo: THREE.BufferGeometry;
    if (bucket.geos.length === 1) {
      finalGeo = regGeoFn(bucket.geos[0]);
    } else {
      const merged = mergeGeometries(bucket.geos, false);
      for (let i = 0; i < bucket.geos.length; i++) {
        bucket.geos[i].dispose();
      }
      if (!merged) continue;
      finalGeo = regGeoFn(merged);
    }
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
