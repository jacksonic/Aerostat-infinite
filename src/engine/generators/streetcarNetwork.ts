import * as THREE from 'three';
import { isGreenYardBlock } from './greenYardPath';
import {
  WEST_RAIL_SX,
  WEST_RAIL_X,
  evalWestRailCrossingVehicleCap,
  evalWestRailTrainCollision,
} from './westRailNetwork';
import {
  BLOCK_SIZE,
  CityBlockKind,
  GRID_STEP,
  INDUSTRIAL_PIER_BX,
  STREET_WIDTH,
  WATERFRONT_BZ,
  classifyBlockKind,
  getHotelRotSteps,
  getLowriseRotSteps,
  getStreetcarRouteNorthLimitSz,
  isBotanicalBlock,
  isGardenBlock,
  isMountainBlock,
  isPlazaBlock,
  isStreetcarRouteActive,
  isWildernessBlock,
} from './shared';
import { evalRiverBridgeDeckAt, isRiverBlockingNSStreet } from './riverNetwork';

export const STREETCAR_ROUTE_SPACING = 3; // Perpendicular N-S routes every 3 blocks (south home = 3k, north home = 3k + 1)
export const STREETCAR_TRACK_HALF_SEP = 2.9; // Half center-to-center track separation (5.8m total) for safe opposing corner sweeps
export const STREETCAR_GAUGE = 1.435;
export const STREETCAR_CORNER_RADIUS = 10.0;
export const STREETCAR_INNER_CORNER_RADIUS = 8.4; // Keeps inner railhead <= 5.97m from street center (outside 6.0m curb)
export const STREETCAR_OUTER_CORNER_RADIUS = 10.0; // Non-concentric wider turn (+0.578m opposing car gap)
export const STREETCAR_QUAY_RADIUS = 15.0;
export const STREETCAR_QUAY_LOCAL_Z = 27.2; // z = 97.2 on waterfront bz = 1 (tracks at 94.3 & 100.1)
export const STREETCAR_QUAY_WORLD_Z = WATERFRONT_BZ * GRID_STEP + STREETCAR_QUAY_LOCAL_Z; // 97.2
export const STREETCAR_QUAY_ELEV_Y = 0.14;
export const STREETCAR_WIRE_HEIGHT = 5.85;
export const STREETCAR_POLE_WIRE_Y = 6.50;
export const STREETCAR_FLOOR_OFFSET_Y = 0.88;
export const STREETCAR_BOGIE_HALF_BASE = 4.14;
export const STREETCAR_CAR_HALF_LEN = 8.28;
export const STREETCAR_CAR_HALF_WIDTH = 1.512;
export const STREETCAR_DOOR_FRONT_X = 5.52;
export const STREETCAR_DOOR_CENTER_X = -0.06;
export const STREETCAR_TURRET_X = -4.65;
export const STREETCAR_TURRET_Y = 4.12;
export const STREETCAR_POLE_HORIZ = 4.75;
export const STREETCAR_POLE_DY = STREETCAR_WIRE_HEIGHT - STREETCAR_TURRET_Y;
export const STREETCAR_POLE_LEN = Math.hypot(STREETCAR_POLE_HORIZ, STREETCAR_POLE_DY);
export const STREETCAR_POLE_BASE_PITCH = Math.atan2(STREETCAR_POLE_DY, STREETCAR_POLE_HORIZ);
export const STREETCAR_HEADWAY = 38.0;
export const STREETCAR_DWELL_DUR = 7.5;
export const STREETCAR_CRUISE_SPEED = 11.5;
export const STREETCAR_CURVE_SPEED = 6.0;
export const STREETCAR_INIT_NORTH_SZ = -48; // Initial north horizon; extends north on demand in 48-row chunks
/** Rigid low-slung tow bar length linking lead rear bogie pivot to trailer front bogie pivot (meters). */
export const STREETCAR_TOWBAR_LEN = 10.4;
/** Straight-track center-to-center spacing between lead car and trailer (1.80 m bumper gap). */
export const STREETCAR_TRAILER_SPACING = STREETCAR_BOGIE_HALF_BASE * 2 + STREETCAR_TOWBAR_LEN;
/** Height of the low-slung tow bar centerline above rail head (meters, clears axles & cowcatcher). */
export const STREETCAR_TOWBAR_Y = 0.225;

export type StreetcarTrackDir = 0 | 1;

/** Deterministic 1-in-4 trailer assignment staggered evenly across routes and directions. */
export function streetcarHasTrailer(
  routeIdx: number,
  trackDir: StreetcarTrackDir,
  carId: number
): boolean {
  return (((carId + routeIdx * 3 + trackDir * 2) % 4) + 4) % 4 === 0;
}

export function streetX(sx: number): number {
  return (sx - 0.5) * GRID_STEP;
}

export function streetZ(sz: number): number {
  return (sz - 0.5) * GRID_STEP;
}

/**
 * Returns true if N-S street corridor `sx` across row `bz` is open to traffic
 * (blocked when two east/west neighboring Roman gardens, abutting plazas, or green yard blocks merge over the omitted road).
 */
export function isNSStreetOpen(seed: number, sx: number, bz: number): boolean {
  if (bz > WATERFRONT_BZ) return false;
  if (bz === WATERFRONT_BZ) return true;
  if (sx === WEST_RAIL_SX && bz <= 0) return false;
  if (isRiverBlockingNSStreet(sx, bz)) return false;
  const aNoRoad = isMountainBlock(sx - 1, bz) || isWildernessBlock(sx - 1, bz);
  const bNoRoad = isMountainBlock(sx, bz) || isWildernessBlock(sx, bz);
  if (aNoRoad && bNoRoad) return false;
  if (isGreenYardBlock(sx - 1, bz) && isGreenYardBlock(sx, bz)) return false;
  if (isGardenBlock(seed, sx - 1, bz) && isGardenBlock(seed, sx, bz)) return false;
  if (isPlazaBlock(seed, sx - 1, bz) && isPlazaBlock(seed, sx, bz)) return false;
  return true;
}

/**
 * Returns true if E-W street corridor `sz` across column `bx` is open to traffic
 * (blocked when two north/south neighboring Roman gardens or two abutting plazas merge over the omitted road).
 */
export function isEWStreetOpen(seed: number, bx: number, sz: number): boolean {
  if (sz > WATERFRONT_BZ) return false;
  if (sz === WATERFRONT_BZ) return true;
  const aNoRoad = isMountainBlock(bx, sz - 1) || isWildernessBlock(bx, sz - 1);
  const bNoRoad = isMountainBlock(bx, sz) || isWildernessBlock(bx, sz);
  if (aNoRoad && bNoRoad) return false;
  if (isBotanicalBlock(bx, sz - 1) && isBotanicalBlock(bx, sz)) return false;
  // Industrial Coal Train Shunting Ramp climbs from ground level (bz=-8) to elevated viaduct across sz=-7..-6 on bx=-29
  if (bx === INDUSTRIAL_PIER_BX && (sz === -7 || sz === -6)) return false;
  if (isGardenBlock(seed, bx, sz - 1) && isGardenBlock(seed, bx, sz)) return false;
  if (isPlazaBlock(seed, bx, sz - 1) && isPlazaBlock(seed, bx, sz)) return false;
  return true;
}

/**
 * Returns true if world position (wx, wz) lies on an open street roadway (including curbMargin).
 */
export function isPointOnOpenRoad(
  seed: number,
  wx: number,
  wz: number,
  curbMargin = 0
): boolean {
  const roadHalf = STREET_WIDTH * 0.5 + curbMargin;
  const sx = Math.round(wx / GRID_STEP + 0.5);
  const sz = Math.round(wz / GRID_STEP + 0.5);
  const sX = (sx - 0.5) * GRID_STEP;
  const sZ = (sz - 0.5) * GRID_STEP;
  const onNSBand = Math.abs(wx - sX) < roadHalf;
  const onEWBand = Math.abs(wz - sZ) < roadHalf;
  if (!onNSBand && !onEWBand) return false;

  if (onNSBand && onEWBand) {
    return (
      isNSStreetOpen(seed, sx, sz - 1) ||
      isNSStreetOpen(seed, sx, sz) ||
      isEWStreetOpen(seed, sx - 1, sz) ||
      isEWStreetOpen(seed, sx, sz)
    );
  }
  if (onNSBand) {
    return isNSStreetOpen(seed, sx, Math.round(wz / GRID_STEP));
  }
  return isEWStreetOpen(seed, Math.round(wx / GRID_STEP), sz);
}

export interface StreetcarTrackSegment {
  type: 'line' | 'arc';
  qStart: number;
  qEnd: number;
  len: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y0: number;
  y1: number;
  tx: number;
  tz: number;
  // Arc parameters when type === 'arc'
  cx: number;
  cz: number;
  radius: number;
  startAngle: number;
  sweepAngle: number;
  rampElev: 'none' | 'up' | 'down';
}

export interface StreetcarStop {
  index: number;
  trackDir: StreetcarTrackDir;
  q: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  signX: number;
  signY: number;
  signZ: number;
  label: string;
  routeLabel: string;
  directionName: string;
  isWaterfront: boolean;
  isUnionPlatform?: boolean;
  arriveT: number;
  departT: number;
}

export interface StreetcarLegWarpTable {
  fromQ: number;
  toQ: number;
  departT: number;
  arriveT: number;
  runDur: number;
  qs: Float64Array;
  taus: Float64Array;
  speeds: Float64Array;
}

export interface StreetcarTrackData {
  routeIdx: number;
  trackDir: StreetcarTrackDir;
  label: string;
  minQ: number;
  maxQ: number;
  loopLen: number;
  cycleDur: number;
  carCount: number;
  headway: number;
  segments: StreetcarTrackSegment[];
  stops: StreetcarStop[];
  legTables: StreetcarLegWarpTable[];
  phaseOffset: number;
}

export interface StreetcarRouteData {
  routeIdx: number;
  label: string;
  southHomeSx: number;
  northHomeSx: number;
  minSz: number;
  tracks: [StreetcarTrackData, StreetcarTrackData];
  // Primary (trackDir = 0) convenience aliases
  minQ: number;
  maxQ: number;
  segments: StreetcarTrackSegment[];
  stops: StreetcarStop[];
  legTables: StreetcarLegWarpTable[];
  phaseOffset: number;
  minWorldX: number;
  maxWorldX: number;
  minWorldZ: number;
  maxWorldZ: number;
}

export interface StreetcarTrackPoint {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  curvature: number;
  segmentIdx: number;
}

export interface StreetcarEvalState {
  routeIdx: number;
  trackDir: StreetcarTrackDir;
  carId: number;
  q: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  yaw: number;
  pitchRad: number;
  rollRad: number;
  poleYawOffset: number;
  polePitchRad: number;
  poleWireQ: number;
  doorOpen: number;
  speedMps: number;
  speedNorm: number;
  maxCurvature: number;
  shudderY: number;
  shudderAlong: number;
  shudderPitchRad: number;
  shudderRollRad: number;
  atStopIdx: number;
  destLabel: string;
  rearBogie: StreetcarTrackPoint;
  frontBogie: StreetcarTrackPoint;
  hasTrailer?: boolean;
  isTrailer?: boolean;
}

export interface WallAnchorPoint {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
}

export interface StreetcarNetwork {
  seed: number;
  getRouteLabel: (routeIdx: number) => string;
  getRoute: (routeIdx: number, requiredMinSz?: number) => StreetcarRouteData;
  getRoutesNearBlock: (bx: number, bz: number) => StreetcarRouteData[];
  evalTrackPoint: (
    track: StreetcarTrackData | StreetcarRouteData,
    q: number,
    out?: StreetcarTrackPoint
  ) => StreetcarTrackPoint;
  evalStreetcarById: (
    route: StreetcarRouteData,
    trackDir: StreetcarTrackDir,
    carId: number,
    elapsed: number,
    out?: StreetcarEvalState
  ) => StreetcarEvalState | null;
  evalStreetcarTrailerById: (
    route: StreetcarRouteData,
    trackDir: StreetcarTrackDir,
    carId: number,
    elapsed: number,
    out?: StreetcarEvalState,
    leadState?: StreetcarEvalState
  ) => StreetcarEvalState | null;
  getFirstCarIdAtTime: (
    track: StreetcarTrackData | StreetcarRouteData,
    elapsed: number,
    qTarget: number
  ) => number;
  /** Centre the streetcar collision-avoidance simulation on the player. */
  setTrafficFocus: (x: number, z: number) => void;
  /** Step streetcar collision avoidance (rear cars brake, crossings yield) up to `elapsed`. */
  advanceTraffic: (elapsed: number) => void;
  /** Largest timetable lag (s) any braked streetcar currently carries. */
  getMaxTrafficDelay: () => number;
  isPointNearTrack: (wx: number, wz: number, pad?: number) => boolean;
  isPointInStreetcarClearance: (wx: number, wz: number, extraPad?: number) => boolean;
  getBuildingWallAnchor: (
    bx: number,
    bz: number,
    originX: number,
    originZ: number,
    dirX: number,
    dirZ: number
  ) => WallAnchorPoint | null;
}

interface GridCoord {
  sx: number;
  sz: number;
}

interface WorldVertex {
  x: number;
  y: number;
  z: number;
  radius: number;
  rampElev: 'none' | 'up' | 'down';
}

function edgeKey(ax: number, az: number, bx: number, bz: number): string {
  if (ax < bx || (ax === bx && az < bz)) {
    return `${ax},${az}:${bx},${bz}`;
  }
  return `${bx},${bz}:${ax},${az}`;
}

/**
 * Deterministic A* street pathfinder heading northward from `(startSx, startSz)` to `(targetSx, targetSz)`,
 * curving around merged-garden street blockages and keeping opposite-direction legs disjoint.
 */
function solveLegNorthward(
  seed: number,
  homeSx: number,
  partnerHomeSx: number,
  startSx: number,
  startSz: number,
  targetSx: number,
  targetSz: number,
  preferSide: -1 | 1,
  forbiddenEdges: Set<string>
): GridCoord[] {
  const minSx = Math.min(homeSx, startSx, targetSx) - 5;
  const maxSx = Math.max(homeSx, startSx, targetSx) + 5;
  const minSz = targetSz - 3;
  const maxSz = startSz + 2;

  type Dir = 0 | 1 | 2 | 3; // 0=N(-Z), 1=E(+X), 2=S(+Z), 3=W(-X)
  interface Node {
    sx: number;
    sz: number;
    dir: Dir;
    g: number;
    f: number;
    parent: Node | null;
  }

  const keyOf = (sx: number, sz: number, dir: Dir) => `${sx},${sz},${dir}`;
  const bestG = new Map<string, number>();
  const heap: Node[] = [];

  const pushHeap = (n: Node) => {
    heap.push(n);
    let idx = heap.length - 1;
    while (idx > 0) {
      const p = (idx - 1) >> 1;
      if (heap[p].f <= heap[idx].f) break;
      const tmp = heap[p];
      heap[p] = heap[idx];
      heap[idx] = tmp;
      idx = p;
    }
  };
  const popHeap = (): Node | undefined => {
    if (heap.length === 0) return undefined;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let idx = 0;
      for (;;) {
        const l = idx * 2 + 1;
        const r = l + 1;
        let sm = idx;
        if (l < heap.length && heap[l].f < heap[sm].f) sm = l;
        if (r < heap.length && heap[r].f < heap[sm].f) sm = r;
        if (sm === idx) break;
        const tmp = heap[idx];
        heap[idx] = heap[sm];
        heap[sm] = tmp;
        idx = sm;
      }
    }
    return top;
  };

  const startNode: Node = {
    sx: startSx,
    sz: startSz,
    dir: 0,
    g: 0,
    f: Math.abs(startSx - targetSx) + Math.abs(startSz - targetSz),
    parent: null,
  };
  bestG.set(keyOf(startSx, startSz, 0), 0);
  pushHeap(startNode);

  const dSx = [0, 1, 0, -1] as const;
  const dSz = [-1, 0, 1, 0] as const;
  const homeMod =
    ((homeSx % STREETCAR_ROUTE_SPACING) + STREETCAR_ROUTE_SPACING) % STREETCAR_ROUTE_SPACING;

  let goalNode: Node | null = null;
  let guard = 0;
  while (heap.length > 0 && guard++ < 60000) {
    const cur = popHeap()!;
    const ck = keyOf(cur.sx, cur.sz, cur.dir);
    if (cur.g > (bestG.get(ck) ?? Infinity) + 1e-6) continue;

    if (cur.sx === targetSx && cur.sz === targetSz) {
      goalNode = cur;
      break;
    }

    for (let nd = 0 as Dir; nd < 4; nd = (nd + 1) as Dir) {
      // Forbid 180-degree hairpins
      if (cur.parent !== null && Math.abs(nd - cur.dir) === 2) continue;

      const nsx = cur.sx + dSx[nd];
      const nsz = cur.sz + dSz[nd];
      if (nsx < minSx || nsx > maxSx || nsz < minSz || nsz > maxSz) continue;

      let passable = false;
      if (nd === 0) passable = isNSStreetOpen(seed, cur.sx, cur.sz - 1);
      else if (nd === 2) passable = isNSStreetOpen(seed, cur.sx, cur.sz);
      else if (nd === 1) passable = isEWStreetOpen(seed, cur.sx, cur.sz);
      else passable = isEWStreetOpen(seed, cur.sx - 1, cur.sz);

      if (!passable) continue;
      if (nsx === WEST_RAIL_SX && nsz <= 0) continue;

      const ek = edgeKey(cur.sx, cur.sz, nsx, nsz);
      let stepCost = nd === 0 ? 1.0 : nd === 2 ? 2.6 : 1.12;
      if (nd === 1 || nd === 3) {
        // E-W diamond crossing across perpendicular N-S corridors
        stepCost += Math.abs(nsx - homeSx) * 0.25;
      } else {
        const col = cur.sx;
        if (col !== homeSx) {
          const colMod =
            ((col % STREETCAR_ROUTE_SPACING) + STREETCAR_ROUTE_SPACING) % STREETCAR_ROUTE_SPACING;
          if (colMod === 2) {
            // Dedicated buffer street between adjacent 3-block routes
            stepCost += Math.abs(col - homeSx) * 1.15;
          } else if (colMod === homeMod && col !== partnerHomeSx) {
            // Another route's same-direction home corridor
            stepCost += 28.0 + Math.abs(col - homeSx) * 0.45;
          } else {
            // Own partner corridor or any neighboring route's opposite-direction home corridor
            stepCost += 80.0 + Math.abs(col - homeSx) * 0.45;
          }
        }
      }
      if (forbiddenEdges.has(ek)) stepCost += 24.0;
      if (cur.parent !== null && nd !== cur.dir) stepCost += 0.48;
      // Tiebreak to steer detours away from neighboring route corridors
      if ((nsx - homeSx) * preferSide < 0) stepCost += 0.04;
      if ((nsx - homeSx) * preferSide > 0) stepCost -= 0.015;

      const ng = cur.g + stepCost;
      const nk = keyOf(nsx, nsz, nd);
      if (ng < (bestG.get(nk) ?? Infinity) - 1e-6) {
        bestG.set(nk, ng);
        const h = Math.max(0, nsz - targetSz) * 1.0 + Math.abs(nsx - targetSx) * 0.9;
        pushHeap({
          sx: nsx,
          sz: nsz,
          dir: nd,
          g: ng,
          f: ng + h,
          parent: cur,
        });
      }
    }
  }

  if (!goalNode) {
    // Fallback straight column if an extreme hypothetical blockage occurs
    const pts: GridCoord[] = [];
    for (let sz = startSz; sz >= targetSz; sz--) {
      pts.push({ sx: homeSx, sz });
    }
    return pts;
  }

  const rev: GridCoord[] = [];
  let p: Node | null = goalNode;
  while (p) {
    rev.push({ sx: p.sx, sz: p.sz });
    p = p.parent;
  }
  rev.reverse();
  return rev;
}

function simplifyCollinearGrid(pts: GridCoord[]): GridCoord[] {
  if (pts.length <= 2) return pts;
  const out: GridCoord[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const dx0 = Math.sign(b.sx - a.sx);
    const dz0 = Math.sign(b.sz - a.sz);
    const dx1 = Math.sign(c.sx - b.sx);
    const dz1 = Math.sign(c.sz - b.sz);
    if (dx0 === dx1 && dz0 === dz1) continue;
    out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function createStreetcarNetwork(seed: number): StreetcarNetwork {
  const routes = new Map<number, StreetcarRouteData>();

  const getRouteLabel = (routeIdx: number): string => {
    if (routeIdx === 0) return 'Line A · Union';
    if (routeIdx > 0) return `Line ${String.fromCharCode(65 + (routeIdx % 20))}`;
    return `Line W${Math.abs(routeIdx)}`;
  };

  function buildRoute(routeIdx: number, minSzTarget: number): StreetcarRouteData {
    const southHomeSx = routeIdx * STREETCAR_ROUTE_SPACING;
    const northHomeSx = southHomeSx + 1;

    // Pick northern anchor sz <= minSzTarget where BOTH home streets AND the connecting cross-street are open
    let anchorSz = Math.min(-4, Math.floor(minSzTarget / 2) * 2);
    while (
      !(
        isNSStreetOpen(seed, southHomeSx, anchorSz) &&
        isNSStreetOpen(seed, northHomeSx, anchorSz) &&
        isEWStreetOpen(seed, southHomeSx, anchorSz)
      )
    ) {
      anchorSz -= 2;
    }

    // Solve in 48-row deterministic chunks northward from waterfront sz = 1 so extending north preserves all south segments
    const chunkBoundaries: number[] = [1];
    let curZ = 1;
    while (curZ > anchorSz) {
      let nextZ = Math.max(anchorSz, curZ - 48);
      if (nextZ > anchorSz) {
        while (
          nextZ > anchorSz &&
          !(
            isNSStreetOpen(seed, southHomeSx, nextZ) &&
            isNSStreetOpen(seed, northHomeSx, nextZ)
          )
        ) {
          nextZ--;
        }
      }
      chunkBoundaries.push(nextZ);
      curZ = nextZ;
    }

    const forbiddenForSouth = new Set<string>();
    const forbiddenForNorth = new Set<string>();
    const southLegNorthward: GridCoord[] = [];
    const northLegNorthward: GridCoord[] = [];

    for (let c = 0; c < chunkBoundaries.length - 1; c++) {
      const zFrom = chunkBoundaries[c];
      const zTo = chunkBoundaries[c + 1];

      // Steer southbound detours away from northHomeSx unless no other detour exists
      for (let sz = zFrom; sz >= zTo + 1; sz--) {
        forbiddenForSouth.add(edgeKey(northHomeSx, sz, northHomeSx, sz - 1));
      }

      const sChunk = solveLegNorthward(
        seed,
        southHomeSx,
        northHomeSx,
        southHomeSx,
        zFrom,
        southHomeSx,
        zTo,
        -1,
        forbiddenForSouth
      );
      for (let i = 0; i < sChunk.length - 1; i++) {
        forbiddenForNorth.add(
          edgeKey(sChunk[i].sx, sChunk[i].sz, sChunk[i + 1].sx, sChunk[i + 1].sz)
        );
      }

      if (c === 0) southLegNorthward.push(...sChunk);
      else southLegNorthward.push(...sChunk.slice(1));

      const nChunk = solveLegNorthward(
        seed,
        northHomeSx,
        southHomeSx,
        northHomeSx,
        zFrom,
        northHomeSx,
        zTo,
        1,
        forbiddenForNorth
      );
      for (let i = 0; i < nChunk.length - 1; i++) {
        forbiddenForSouth.add(
          edgeKey(nChunk[i].sx, nChunk[i].sz, nChunk[i + 1].sx, nChunk[i + 1].sz)
        );
      }
      if (c === 0) northLegNorthward.push(...nChunk);
      else northLegNorthward.push(...nChunk.slice(1));
    }

    // Build canonical closed-loop centerline vertices cut cleanly at the midpoint of the northern
    // country-boundary cross-street sz = anchorSz so both tracks are C1-continuous non-overlapping loops.
    const simpSouth = simplifyCollinearGrid(southLegNorthward);
    const simpNorth = simplifyCollinearGrid(northLegNorthward);
    const southOutbound = [...simpSouth].reverse();
    const northMidX = (streetX(southHomeSx) + streetX(northHomeSx)) * 0.5;
    const northMidZ = streetZ(anchorSz);

    const rawCenterVertices: WorldVertex[] = [];
    rawCenterVertices.push({
      x: northMidX,
      y: 0,
      z: northMidZ,
      radius: STREETCAR_CORNER_RADIUS,
      rampElev: 'none',
    });
    for (let i = 0; i < southOutbound.length; i++) {
      const pt = southOutbound[i];
      rawCenterVertices.push({
        x: streetX(pt.sx),
        y: 0,
        z: streetZ(pt.sz),
        radius: STREETCAR_CORNER_RADIUS,
        rampElev: 'none',
      });
    }
    rawCenterVertices.push({
      x: streetX(southHomeSx),
      y: 0,
      z: STREETCAR_QUAY_WORLD_Z,
      radius: STREETCAR_QUAY_RADIUS,
      rampElev: 'up',
    });
    rawCenterVertices.push({
      x: streetX(northHomeSx),
      y: 0,
      z: STREETCAR_QUAY_WORLD_Z,
      radius: STREETCAR_QUAY_RADIUS,
      rampElev: 'down',
    });
    for (let i = 0; i < simpNorth.length; i++) {
      const pt = simpNorth[i];
      rawCenterVertices.push({
        x: streetX(pt.sx),
        y: 0,
        z: streetZ(pt.sz),
        radius: STREETCAR_CORNER_RADIUS,
        rampElev: 'none',
      });
    }
    rawCenterVertices.push({
      x: northMidX,
      y: 0,
      z: northMidZ,
      radius: STREETCAR_CORNER_RADIUS,
      rampElev: 'none',
    });

    // Drop duplicate vertices or collinear triple points
    const centerVertices: WorldVertex[] = [rawCenterVertices[0]];
    for (let i = 1; i < rawCenterVertices.length - 1; i++) {
      const a = centerVertices[centerVertices.length - 1];
      const b = rawCenterVertices[i];
      const c = rawCenterVertices[i + 1];
      if (Math.hypot(b.x - a.x, b.z - a.z) < 0.1) continue;
      const d0x = b.x - a.x;
      const d0z = b.z - a.z;
      const l0 = Math.hypot(d0x, d0z);
      const d1x = c.x - b.x;
      const d1z = c.z - b.z;
      const l1 = Math.hypot(d1x, d1z);
      if (l1 < 0.1) continue;
      const cross = (d0x * d1z - d0z * d1x) / (l0 * l1);
      if (Math.abs(cross) < 1e-4 && b.rampElev === 'none') continue;
      centerVertices.push(b);
    }
    centerVertices.push(rawCenterVertices[rawCenterVertices.length - 1]);

    const rLabel = getRouteLabel(routeIdx);
    const halfSep = STREETCAR_TRACK_HALF_SEP;

    const buildDirectionalTrack = (
      baseVertices: WorldVertex[],
      trackDir: StreetcarTrackDir
    ): StreetcarTrackData => {
      const verts: WorldVertex[] =
        trackDir === 0
          ? baseVertices
          : [...baseVertices].reverse().map((v) => ({
              ...v,
              rampElev: v.rampElev === 'up' ? 'down' : v.rampElev === 'down' ? 'up' : 'none',
            }));

      // Offset every straight by +halfSep to the RIGHT of travel and use concentric corner arcs
      // so opposing cars around the same corner share the exact arc center with R_in = Rc - halfSep, R_out = Rc + halfSep.
      const segments: StreetcarTrackSegment[] = [];
      let qCursor = 0;

      const dInitX = verts[1].x - verts[0].x;
      const dInitZ = verts[1].z - verts[0].z;
      const lInit = Math.max(1e-4, Math.hypot(dInitX, dInitZ));
      const tInitX = dInitX / lInit;
      const tInitZ = dInitZ / lInit;
      let prevX = verts[0].x - tInitZ * halfSep;
      let prevZ = verts[0].z + tInitX * halfSep;
      let prevY = verts[0].y;
      let quaySegIdx = -1;

      for (let i = 1; i < verts.length - 1; i++) {
        const prevV = verts[i - 1];
        const corner = verts[i];
        const nextV = verts[i + 1];

        const dxIn = corner.x - prevV.x;
        const dzIn = corner.z - prevV.z;
        const lenIn = Math.max(1e-4, Math.hypot(dxIn, dzIn));
        const txIn = dxIn / lenIn;
        const tzIn = dzIn / lenIn;

        const dxOut = nextV.x - corner.x;
        const dzOut = nextV.z - corner.z;
        const lenOut = Math.max(1e-4, Math.hypot(dxOut, dzOut));
        const txOut = dxOut / lenOut;
        const tzOut = dzOut / lenOut;

        const rInX = -tzIn;
        const rInZ = txIn;
        const rOutX = -tzOut;
        const rOutZ = txOut;

        // cross > 0 = right turn (inner track), cross < 0 = left turn (outer track)
        const cross = txIn * tzOut - tzIn * txOut;
        const rTrack =
          corner.rampElev === 'none'
            ? cross > 0
              ? STREETCAR_INNER_CORNER_RADIUS
              : STREETCAR_OUTER_CORNER_RADIUS
            : cross > 0
              ? Math.max(4.0, corner.radius - halfSep)
              : corner.radius + halfSep;
        const cornerOffX = corner.x + (rInX + rOutX) * halfSep;
        const cornerOffZ = corner.z + (rInZ + rOutZ) * halfSep;
        const enterX = cornerOffX - txIn * rTrack;
        const enterZ = cornerOffZ - tzIn * rTrack;
        const exitX = cornerOffX + txOut * rTrack;
        const exitZ = cornerOffZ + tzOut * rTrack;
        const enterY = corner.rampElev === 'down' ? STREETCAR_QUAY_ELEV_Y : 0;
        const exitY = corner.rampElev === 'up' ? STREETCAR_QUAY_ELEV_Y : 0;

        const lineLen = Math.hypot(enterX - prevX, enterZ - prevZ);
        if (lineLen > 0.05) {
          if (corner.rampElev === 'down') {
            quaySegIdx = segments.length;
          }
          segments.push({
            type: 'line',
            qStart: qCursor,
            qEnd: qCursor + lineLen,
            len: lineLen,
            x0: prevX,
            z0: prevZ,
            x1: enterX,
            z1: enterZ,
            y0: prevY,
            y1: enterY,
            tx: txIn,
            tz: tzIn,
            cx: 0,
            cz: 0,
            radius: 0,
            startAngle: 0,
            sweepAngle: 0,
            rampElev: 'none',
          });
          qCursor += lineLen;
        }

        const nX = cross > 0 ? -tzIn : tzIn;
        const nZ = cross > 0 ? txIn : -txIn;
        const arcCx = enterX + nX * rTrack;
        const arcCz = enterZ + nZ * rTrack;
        const startAngle = Math.atan2(enterZ - arcCz, enterX - arcCx);
        const endAngle = Math.atan2(exitZ - arcCz, exitX - arcCx);
        let sweep = endAngle - startAngle;
        while (sweep <= -Math.PI) sweep += Math.PI * 2;
        while (sweep > Math.PI) sweep -= Math.PI * 2;
        const arcLen = Math.abs(sweep) * rTrack;

        segments.push({
          type: 'arc',
          qStart: qCursor,
          qEnd: qCursor + arcLen,
          len: arcLen,
          x0: enterX,
          z0: enterZ,
          x1: exitX,
          z1: exitZ,
          y0: enterY,
          y1: exitY,
          tx: txIn,
          tz: tzIn,
          cx: arcCx,
          cz: arcCz,
          radius: rTrack,
          startAngle,
          sweepAngle: sweep,
          rampElev: corner.rampElev,
        });
        qCursor += arcLen;
        prevX = exitX;
        prevZ = exitZ;
        prevY = exitY;
      }

      // Final straight segment north to anchor
      const lastPrevV = verts[verts.length - 2];
      const lastV = verts[verts.length - 1];
      const fDxC = lastV.x - lastPrevV.x;
      const fDzC = lastV.z - lastPrevV.z;
      const fLenC = Math.max(1e-4, Math.hypot(fDxC, fDzC));
      const tLastX = fDxC / fLenC;
      const tLastZ = fDzC / fLenC;
      const endX = lastV.x - tLastZ * halfSep;
      const endZ = lastV.z + tLastX * halfSep;

      const finalDx = endX - prevX;
      const finalDz = endZ - prevZ;
      const finalLen = Math.hypot(finalDx, finalDz);
      if (finalLen > 0.05) {
        segments.push({
          type: 'line',
          qStart: qCursor,
          qEnd: qCursor + finalLen,
          len: finalLen,
          x0: prevX,
          z0: prevZ,
          x1: endX,
          z1: endZ,
          y0: prevY,
          y1: 0,
          tx: finalDx / finalLen,
          tz: finalDz / finalLen,
          cx: 0,
          cz: 0,
          radius: 0,
          startAngle: 0,
          sweepAngle: 0,
          rampElev: 'none',
        });
        qCursor += finalLen;
      }

      // Shift q origin so q = 0 sits at exact midpoint of waterfront quay straight
      const qOrigin =
        quaySegIdx >= 0
          ? (segments[quaySegIdx].qStart + segments[quaySegIdx].qEnd) * 0.5
          : qCursor * 0.5;
      for (let i = 0; i < segments.length; i++) {
        segments[i].qStart -= qOrigin;
        segments[i].qEnd -= qOrigin;
      }

      const minQ = segments[0].qStart;
      const maxQ = segments[segments.length - 1].qEnd;
      const loopLen = Math.max(1e-4, maxQ - minQ);
      const wrapLocalQ = (qRaw: number): number => {
        if (qRaw >= minQ && qRaw < maxQ) return qRaw;
        return ((((qRaw - minQ) % loopLen) + loopLen) % loopLen) + minQ;
      };

      const evalLocalTrack = (
        qRaw: number,
        out: StreetcarTrackPoint = {
          x: 0,
          y: 0,
          z: 0,
          tx: 0,
          tz: 0,
          curvature: 0,
          segmentIdx: 0,
        }
      ): StreetcarTrackPoint => {
        const q = wrapLocalQ(qRaw);
        let lo = 0;
        let hi = segments.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (q > segments[mid].qEnd) lo = mid + 1;
          else hi = mid;
        }
        const seg = segments[lo];
        const u = THREE.MathUtils.clamp((q - seg.qStart) / seg.len, 0, 1);
        if (seg.type === 'line') {
          out.x = THREE.MathUtils.lerp(seg.x0, seg.x1, u);
          out.y = THREE.MathUtils.lerp(seg.y0, seg.y1, u);
          out.z = THREE.MathUtils.lerp(seg.z0, seg.z1, u);
          out.tx = seg.tx;
          out.tz = seg.tz;
          out.curvature = 0;
        } else {
          const ang = seg.startAngle + seg.sweepAngle * u;
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);
          out.x = seg.cx + seg.radius * cosA;
          out.z = seg.cz + seg.radius * sinA;
          const dirSgn = seg.sweepAngle >= 0 ? 1 : -1;
          out.tx = -sinA * dirSgn;
          out.tz = cosA * dirSgn;
          out.y =
            seg.rampElev === 'up'
              ? STREETCAR_QUAY_ELEV_Y * THREE.MathUtils.smoothstep(u, 0.0, 0.45)
              : seg.rampElev === 'down'
                ? STREETCAR_QUAY_ELEV_Y * (1 - THREE.MathUtils.smoothstep(u, 0.55, 1.0))
                : THREE.MathUtils.lerp(seg.y0, seg.y1, u);
          out.curvature = -dirSgn / seg.radius;
        }
        out.segmentIdx = lo;
        return out;
      };

      // Place stops every 2 blocks along both Southbound (q < 0) and Northbound (q > 0) legs, plus q = 0 at Waterfront Quay
      const makeStopCandidate = (
        qVal: number,
        label: string,
        dirName: string,
        isWaterfront: boolean,
        isUnionPlatform = false
      ): StreetcarStop => {
        const pt = evalLocalTrack(qVal);
        // Right-hand side = Forward x Up = (-tz, 0, tx)
        const rx = -pt.tz;
        const rz = pt.tx;
        const curbOff = isWaterfront ? 2.65 : 6.35;
        const signFwdOff = routeIdx === 0 && isWaterfront && trackDir === 0 ? 3.2 : 5.75;
        let signX = pt.x + pt.tx * signFwdOff + rx * curbOff;
        let signZ = pt.z + pt.tz * signFwdOff + rz * curbOff;
        if (!isWaterfront && Math.abs(pt.tz) > 0.5) {
          const sxNear = Math.round(pt.x / GRID_STEP + 0.5);
          signX = streetX(sxNear) + rx * curbOff;
        } else if (!isWaterfront && Math.abs(pt.tx) > 0.5) {
          const szNear = Math.round(pt.z / GRID_STEP + 0.5);
          signZ = streetZ(szNear) + rz * curbOff;
        }
        return {
          index: 0,
          trackDir,
          q: qVal,
          x: pt.x,
          y: pt.y,
          z: pt.z,
          tx: pt.tx,
          tz: pt.tz,
          signX,
          signY: isWaterfront ? STREETCAR_QUAY_ELEV_Y : isUnionPlatform ? 0.28 : 0.14,
          signZ,
          label,
          routeLabel: rLabel,
          directionName: dirName,
          isWaterfront,
          isUnionPlatform,
          arriveT: 0,
          departT: 0,
        };
      };

      const pickStopNearZ = (isFirstLeg: boolean, targetBz: number, minGapQ: number): number | null => {
        const targetZ = targetBz * GRID_STEP;
        let bestQ: number | null = null;
        let bestScore = Infinity;
        const segStart = isFirstLeg ? 0 : quaySegIdx + 1;
        const segEnd = isFirstLeg ? quaySegIdx : segments.length;

        for (let i = segStart; i < segEnd; i++) {
          const seg = segments[i];
          if (seg.type !== 'line' || seg.len < 16.0) continue;
          const qMin = seg.qStart + 8.0;
          const qMax = seg.qEnd - 8.0;
          if (qMax <= qMin) continue;

          let candQ: number;
          if (Math.abs(seg.tz) > 0.5) {
            const tRaw = (targetZ - seg.z0) / (seg.z1 - seg.z0);
            candQ = THREE.MathUtils.clamp(seg.qStart + tRaw * seg.len, qMin, qMax);
          } else {
            candQ = (qMin + qMax) * 0.5;
          }
          const pt = evalLocalTrack(candQ);
          const distZ = Math.abs(pt.z - targetZ);
          if (distZ > 36) continue;
          if (minGapQ !== 0 && Math.abs(candQ - minGapQ) < 88.0) continue;

          const score = distZ + (Math.abs(pt.tz) < 0.5 ? 18.0 : 0.0);
          if (score < bestScore) {
            bestScore = score;
            bestQ = candQ;
          }
        }
        return bestQ;
      };

      const firstStops: StreetcarStop[] = [];
      for (let bz = 0; bz >= anchorSz; bz -= 2) {
        const prevQ = firstStops.length > 0 ? firstStops[firstStops.length - 1].q : 0;
        const qVal = pickStopNearZ(true, bz, prevQ);
        if (qVal !== null) {
          const isUnion = routeIdx === 0 && bz === 0;
          const isUnionPlat = isUnion;
          const stopName = isUnion
            ? trackDir === 0
              ? 'Union West Annex Platform · Waterfront'
              : 'Union East Platform · Waterfront'
            : `${Math.abs(bz)} Av · Southbound`;
          firstStops.push(makeStopCandidate(qVal, stopName, 'Southbound', false, isUnionPlat));
        }
      }
      firstStops.reverse(); // Ascending q toward q = 0

      const quayStop = makeStopCandidate(
        0,
        routeIdx === 0
          ? trackDir === 0
            ? 'Pier 54 · Eastbound'
            : 'Pier 54 · Westbound'
          : trackDir === 0
            ? 'Harbor Quay · Eastbound'
            : 'Harbor Quay · Westbound',
        trackDir === 0 ? 'Eastbound Quay' : 'Westbound Quay',
        true,
        false
      );

      const secondStops: StreetcarStop[] = [];
      for (let bz = 0; bz >= anchorSz; bz -= 2) {
        const prevQ = secondStops.length > 0 ? secondStops[secondStops.length - 1].q : 0;
        const qVal = pickStopNearZ(false, bz, prevQ);
        if (qVal !== null) {
          const isUnion = routeIdx === 0 && bz === 0;
          const isUnionPlat = isUnion;
          const stopName = isUnion
            ? trackDir === 0
              ? 'Union East Annex Platform · Uptown'
              : 'Union West Platform · Uptown'
            : `${Math.abs(bz)} Av · Northbound`;
          secondStops.push(makeStopCandidate(qVal, stopName, 'Northbound', false, isUnionPlat));
        }
      }

      const stops: StreetcarStop[] = [...firstStops, quayStop, ...secondStops];
      for (let i = 0; i < stops.length; i++) {
        stops[i].index = i;
      }
      const quayStopIdx = firstStops.length;

      // Build C1-continuous, strictly monotonic schedule tables anchored at quayStop.departT = 0,
      // including the closing turnaround leg around the northern Country-Zone block back to stops[0].
      const legTables: StreetcarLegWarpTable[] = [];
      const buildLegTable = (fromQ: number, toQ: number): StreetcarLegWarpTable => {
        const N = 48;
        const qs = new Float64Array(N + 1);
        const taus = new Float64Array(N + 1);
        const speeds = new Float64Array(N + 1);

        const speedAt = (qRaw: number): number => {
          const q = wrapLocalQ(qRaw);
          const pt = evalLocalTrack(q);
          if (Math.abs(pt.curvature) > 1e-4) return STREETCAR_CURVE_SPEED;
          const seg = segments[pt.segmentIdx];
          const prevSegIdx = (pt.segmentIdx - 1 + segments.length) % segments.length;
          const nextSegIdx = (pt.segmentIdx + 1) % segments.length;
          let minCurveDist = 999;
          if (segments[prevSegIdx].type === 'arc') {
            minCurveDist = Math.min(minCurveDist, q - seg.qStart);
          }
          if (segments[nextSegIdx].type === 'arc') {
            minCurveDist = Math.min(minCurveDist, seg.qEnd - q);
          }
          if (minCurveDist < 6.0) {
            const t = THREE.MathUtils.clamp(minCurveDist / 6.0, 0, 1);
            return THREE.MathUtils.lerp(STREETCAR_CURVE_SPEED, STREETCAR_CRUISE_SPEED, t * t * (3 - 2 * t));
          }
          return STREETCAR_CRUISE_SPEED;
        };

        const rawTimes = new Float64Array(N + 1);
        qs[0] = fromQ;
        speeds[0] = speedAt(fromQ);
        rawTimes[0] = 0;
        const stepQ = (toQ - fromQ) / N;
        for (let i = 1; i <= N; i++) {
          const q = fromQ + stepQ * i;
          qs[i] = q;
          speeds[i] = speedAt(q);
          const vAvg = (speeds[i - 1] + speeds[i]) * 0.5;
          rawTimes[i] = rawTimes[i - 1] + stepQ / vAvg;
        }
        const totalRaw = rawTimes[N];
        const runDur = Math.max(4.0, totalRaw * 1.24);
        taus[0] = 0;
        for (let i = 1; i <= N; i++) {
          taus[i] = rawTimes[i] / totalRaw;
        }
        return {
          fromQ,
          toQ,
          departT: 0,
          arriveT: 0,
          runDur,
          qs,
          taus,
          speeds,
        };
      };

      for (let i = 0; i < stops.length - 1; i++) {
        legTables.push(buildLegTable(stops[i].q, stops[i + 1].q));
      }
      // Closing turnaround leg rounding the northern block from stops[last] back into stops[0]
      const wrapLeg = buildLegTable(stops[stops.length - 1].q, stops[0].q + loopLen);
      legTables.push(wrapLeg);

      stops[quayStopIdx].departT = 0;
      stops[quayStopIdx].arriveT = -STREETCAR_DWELL_DUR;
      for (let i = quayStopIdx; i < stops.length - 1; i++) {
        const leg = legTables[i];
        leg.departT = stops[i].departT;
        leg.arriveT = leg.departT + leg.runDur;
        stops[i + 1].arriveT = leg.arriveT;
        stops[i + 1].departT = leg.arriveT + STREETCAR_DWELL_DUR;
      }
      for (let i = quayStopIdx - 1; i >= 0; i--) {
        const leg = legTables[i];
        leg.arriveT = stops[i + 1].arriveT;
        leg.departT = leg.arriveT - leg.runDur;
        stops[i].departT = leg.departT;
        stops[i].arriveT = leg.departT - STREETCAR_DWELL_DUR;
      }
      wrapLeg.departT = stops[stops.length - 1].departT;
      wrapLeg.arriveT = wrapLeg.departT + wrapLeg.runDur;

      const cycleDur = Math.max(STREETCAR_HEADWAY, wrapLeg.arriveT - stops[0].arriveT);
      const carCount = Math.max(1, Math.round(cycleDur / STREETCAR_HEADWAY));
      const headway = cycleDur / carCount;

      return {
        routeIdx,
        trackDir,
        label: rLabel,
        minQ,
        maxQ,
        loopLen,
        cycleDur,
        carCount,
        headway,
        segments,
        stops,
        legTables,
        phaseOffset:
          (trackDir === 0 ? 11.0 : 29.5) + Math.abs(routeIdx) * 14.3,
      };
    };

    const track0 = buildDirectionalTrack(centerVertices, 0);
    const track1 = buildDirectionalTrack(centerVertices, 1);

    let minWorldX = Infinity;
    let maxWorldX = -Infinity;
    let minWorldZ = Infinity;
    let maxWorldZ = -Infinity;
    for (const track of [track0, track1]) {
      for (let i = 0; i < track.segments.length; i++) {
        const seg = track.segments[i];
        minWorldX = Math.min(minWorldX, seg.x0, seg.x1);
        maxWorldX = Math.max(maxWorldX, seg.x0, seg.x1);
        minWorldZ = Math.min(minWorldZ, seg.z0, seg.z1);
        maxWorldZ = Math.max(maxWorldZ, seg.z0, seg.z1);
        if (seg.type === 'arc') {
          minWorldX = Math.min(minWorldX, seg.cx - seg.radius);
          maxWorldX = Math.max(maxWorldX, seg.cx + seg.radius);
          minWorldZ = Math.min(minWorldZ, seg.cz - seg.radius);
          maxWorldZ = Math.max(maxWorldZ, seg.cz + seg.radius);
        }
      }
    }

    return {
      routeIdx,
      label: rLabel,
      southHomeSx,
      northHomeSx,
      minSz: anchorSz,
      tracks: [track0, track1],
      minQ: track0.minQ,
      maxQ: track0.maxQ,
      segments: track0.segments,
      stops: track0.stops,
      legTables: track0.legTables,
      phaseOffset: track0.phaseOffset,
      minWorldX,
      maxWorldX,
      minWorldZ,
      maxWorldZ,
    };
  }

  function getRoute(routeIdx: number, _requiredMinSz = STREETCAR_INIT_NORTH_SZ): StreetcarRouteData {
    const existing = routes.get(routeIdx);
    if (existing) {
      return existing;
    }
    const built = buildRoute(routeIdx, getStreetcarRouteNorthLimitSz(routeIdx));
    routes.set(routeIdx, built);
    return built;
  }

  function getRoutesNearBlock(bx: number, bz: number): StreetcarRouteData[] {
    if (bz >= WATERFRONT_BZ + 1) return [];
    const reqMinSz = Math.min(STREETCAR_INIT_NORTH_SZ, bz - 6);
    const centerSx = bx;
    const minK = Math.floor((centerSx - 5) / STREETCAR_ROUTE_SPACING);
    const maxK = Math.ceil((centerSx + 5) / STREETCAR_ROUTE_SPACING);
    const list: StreetcarRouteData[] = [];
    const bMinX = bx * GRID_STEP - GRID_STEP * 0.5 - 24;
    const bMaxX = bx * GRID_STEP + GRID_STEP * 0.5 + 24;
    for (let k = minK; k <= maxK; k++) {
      if (!isStreetcarRouteActive(k)) continue;
      if (bz < getStreetcarRouteNorthLimitSz(k) - 4) continue;
      const r = getRoute(k, reqMinSz);
      if (r.maxWorldX >= bMinX && r.minWorldX <= bMaxX) {
        list.push(r);
      }
    }
    return list;
  }

  function wrapTrackQ(track: StreetcarTrackData | StreetcarRouteData, qRaw: number): number {
    const minQ = track.minQ;
    const maxQ = track.maxQ;
    if (qRaw >= minQ && qRaw < maxQ) return qRaw;
    const loopLen = Math.max(1e-4, maxQ - minQ);
    return ((((qRaw - minQ) % loopLen) + loopLen) % loopLen) + minQ;
  }

  function evalTrackPoint(
    track: StreetcarTrackData | StreetcarRouteData,
    qRaw: number,
    out: StreetcarTrackPoint = {
      x: 0,
      y: 0,
      z: 0,
      tx: 0,
      tz: 0,
      curvature: 0,
      segmentIdx: 0,
    }
  ): StreetcarTrackPoint {
    const q = wrapTrackQ(track, qRaw);
    const segs = track.segments;
    let lo = 0;
    let hi = segs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (q > segs[mid].qEnd) lo = mid + 1;
      else hi = mid;
    }
    const seg = segs[lo];
    const uRaw = (q - seg.qStart) / seg.len;
    const u = uRaw < 0 ? 0 : uRaw > 1 ? 1 : uRaw;
    if (seg.type === 'line') {
      out.x = seg.x0 + (seg.x1 - seg.x0) * u;
      out.y = seg.y0 + (seg.y1 - seg.y0) * u;
      out.z = seg.z0 + (seg.z1 - seg.z0) * u;
      out.tx = seg.tx;
      out.tz = seg.tz;
      out.curvature = 0;
    } else {
      const ang = seg.startAngle + seg.sweepAngle * u;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      out.x = seg.cx + seg.radius * cosA;
      out.z = seg.cz + seg.radius * sinA;
      const dirSgn = seg.sweepAngle >= 0 ? 1 : -1;
      out.tx = -sinA * dirSgn;
      out.tz = cosA * dirSgn;
      out.y =
        seg.rampElev === 'up'
          ? STREETCAR_QUAY_ELEV_Y * THREE.MathUtils.smoothstep(u, 0.0, 0.45)
          : seg.rampElev === 'down'
            ? STREETCAR_QUAY_ELEV_Y * (1 - THREE.MathUtils.smoothstep(u, 0.55, 1.0))
            : THREE.MathUtils.lerp(seg.y0, seg.y1, u);
      out.curvature = -dirSgn / seg.radius;
    }
    const brEval = evalRiverBridgeDeckAt(out.x, out.z);
    if (brEval.onBridge && brEval.deckY > out.y) {
      out.y = brEval.deckY;
    }
    out.segmentIdx = lo;
    return out;
  }

  function evalStreetcarDoorWithBounce(dtSinceArr: number, dwellDur: number): number {
    const openStart = 0.25;
    const openEnd = 1.05;
    const openBounceDur = 0.44;
    const closeStart = Math.max(openEnd + openBounceDur + 0.5, dwellDur - 1.50);
    const closeEnd = dwellDur - 0.65;
    const closeBounceDur = 0.45;
    const amp = 0.115;

    if (dtSinceArr < openStart) return 0;
    if (dtSinceArr < openEnd) {
      const t = (dtSinceArr - openStart) / (openEnd - openStart);
      return t * t * (3 - 2 * t);
    }
    const openBounceEnd = openEnd + openBounceDur;
    if (dtSinceArr < openBounceEnd) {
      const b = (dtSinceArr - openEnd) / openBounceDur;
      const rebound = amp * Math.abs(Math.sin(b * Math.PI * 2.0)) * Math.exp(-b * 2.4) * (1 - b);
      return 1 - rebound;
    }
    if (dtSinceArr <= closeStart) return 1;
    if (dtSinceArr < closeEnd) {
      const t = 1 - (dtSinceArr - closeStart) / (closeEnd - closeStart);
      return t * t * (3 - 2 * t);
    }
    const closeBounceEnd = closeEnd + closeBounceDur;
    if (dtSinceArr < closeBounceEnd) {
      const b = (dtSinceArr - closeEnd) / closeBounceDur;
      return amp * Math.abs(Math.sin(b * Math.PI * 2.0)) * Math.exp(-b * 2.4) * (1 - b);
    }
    return 0;
  }

  const MAX_SC_BRAKE_PITCH_RAD = THREE.MathUtils.degToRad(0.32);
  const MAX_SC_BRAKE_ROLL_RAD = THREE.MathUtils.degToRad(0.30);
  const _scShudderScratch = { along: 0, y: 0, rollRad: 0, pitchRad: 0 };

  function evalStreetcarBrakeShudder(
    dtFromStop: number,
    phaseSeed: number,
    out = _scShudderScratch
  ): { along: number; y: number; rollRad: number; pitchRad: number } {
    if (dtFromStop < -1.35 || dtFromStop > 0.62) {
      out.along = 0;
      out.y = 0;
      out.rollRad = 0;
      out.pitchRad = 0;
      return out;
    }

    if (dtFromStop < 0) {
      // Stick-slip cast-iron brake chatter during final 1.35s before stopping
      const timeToStop = -dtFromStop;
      const progress = 1 - timeToStop / 1.35;
      const env = progress * progress * (1 - 0.15 * progress);
      const slipWave =
        0.62 * Math.sin(timeToStop * 27.0 + phaseSeed) +
        0.38 * Math.sin(timeToStop * 43.0 + phaseSeed * 1.9);
      const buzzWave =
        0.65 * Math.sin(timeToStop * 37.0 + phaseSeed * 0.7) +
        0.35 * Math.cos(timeToStop * 53.0 + phaseSeed * 1.3);
      out.along = slipWave * env * 0.028;
      out.y = buzzWave * env * 0.0085;
      out.rollRad = slipWave * env * MAX_SC_BRAKE_ROLL_RAD * 0.75;
      out.pitchRad = -(0.42 + 0.35 * slipWave) * env * MAX_SC_BRAKE_PITCH_RAD * 0.65;
      return out;
    }

    // Final brake lockup grab & spring suspension recoil settle over ~0.62s
    const t = dtFromStop;
    const decay = Math.exp(-t * 6.4);
    const fadeEnd = THREE.MathUtils.smoothstep(0.62 - t, 0, 0.12);
    const env = decay * fadeEnd;
    out.along = 0.046 * Math.sin(t * 17.5) * env;
    out.y = -0.011 * Math.sin(t * 23.0) * env;
    out.rollRad = Math.sin(t * 19.5 + phaseSeed) * env * MAX_SC_BRAKE_ROLL_RAD;
    out.pitchRad = Math.sin(t * 13.0) * Math.exp(-t * 5.8) * fadeEnd * MAX_SC_BRAKE_PITCH_RAD;
    return out;
  }

  const _poleBodyEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _poleBodyQuat = new THREE.Quaternion();
  const _poleBodyQuatInv = new THREE.Quaternion();
  const _turretWorld = new THREE.Vector3();
  const _poleLocal = new THREE.Vector3();
  const _wireSearchPt: StreetcarTrackPoint = {
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    tz: 0,
    curvature: 0,
    segmentIdx: 0,
  };
  const POLE_LEN_SQ = STREETCAR_POLE_LEN * STREETCAR_POLE_LEN;

  interface ScheduleSample {
    q: number;
    speed: number;
    atStopIdx: number;
    dtSinceArr: number;
    dwellDur: number;
    legRunDur: number;
    dtToNextStop: number;
  }
  const _schedScratch: ScheduleSample = {
    q: 0,
    speed: 0,
    atStopIdx: -1,
    dtSinceArr: 0,
    dwellDur: 0,
    legRunDur: 0,
    dtToNextStop: 0,
  };

  /** Timetable position/speed of a car at periodic closed-loop schedule time `tCarRaw`. */
  function evalScheduleAt(track: StreetcarTrackData, tCarRaw: number, out: ScheduleSample): ScheduleSample {
    const stops = track.stops;
    const legs = track.legTables;
    const t0 = stops[0].arriveT;
    const cDur = track.cycleDur;
    const tCar = ((((tCarRaw - t0) % cDur) + cDur) % cDur) + t0;

    out.q = stops[0].q;
    out.speed = 0;
    out.atStopIdx = -1;
    out.dtSinceArr = 0;
    out.dwellDur = 0;
    out.legRunDur = 0;
    out.dtToNextStop = -Infinity;

    // Check stop dwell windows via binary search
    let lo = 0;
    let hi = stops.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (tCar >= stops[mid].arriveT) lo = mid;
      else hi = mid - 1;
    }

    const st = stops[lo];
    if (tCar <= st.departT) {
      out.q = st.q;
      out.atStopIdx = lo;
      out.dtSinceArr = tCar - st.arriveT;
      out.dwellDur = Math.max(2.0, st.departT - st.arriveT);
    } else if (lo < legs.length) {
      const leg = legs[lo];
      const uRaw = (tCar - leg.departT) / leg.runDur;
      const u = uRaw < 0 ? 0 : uRaw > 1 ? 1 : uRaw;
      const tau = u * u * (3 - 2 * u);
      const dTauDu = 6 * u * (1 - u);

      const taus = leg.taus;
      let ti = 0;
      let thi = taus.length - 1;
      while (ti < thi - 1) {
        const tmid = (ti + thi) >> 1;
        if (tau >= taus[tmid]) ti = tmid;
        else thi = tmid;
      }
      const spanTau = Math.max(1e-7, taus[ti + 1] - taus[ti]);
      const fracRaw = (tau - taus[ti]) / spanTau;
      const frac = fracRaw < 0 ? 0 : fracRaw > 1 ? 1 : fracRaw;
      const rawQ = leg.qs[ti] + (leg.qs[ti + 1] - leg.qs[ti]) * frac;
      out.q = wrapTrackQ(track, rawQ);
      const localDqDTau = (leg.qs[ti + 1] - leg.qs[ti]) / spanTau;
      out.speed = Math.max(0, (localDqDTau * dTauDu) / leg.runDur);
      out.legRunDur = leg.runDur;
      out.dtToNextStop = tCar - (leg.departT + leg.runDur);
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------
  // Streetcar collision avoidance. Routes share lanes and cross at intersections, so each car looks
  // ahead along its own track for any other car's body (or the space a moving car is about to claim)
  // and brakes to stop short of it, then proceeds when clear. Braking is applied as a time-warp of
  // the car's timetable (`rate` < 1 accumulates `delay`), so every consumer of evalStreetcarById —
  // rendering, riders, boarding — sees the identical braked position. Lag is recovered afterwards by
  // running slightly fast (max +12%) while the path ahead is clear.
  // ---------------------------------------------------------------------------------------------
  interface StreetcarTrafficState {
    delay: number;
    rate: number;
    stuck: number;
    stepId: number;
    /** Right-of-way granted in a circular conflict stays with this car until this time (hysteresis). */
    rightUntil: number;
    /** Physical speed (m/s) applied on the prior traffic tick (`0` at stops, `-1` uninitialized). */
    lastSpeed: number;
    /** Signed track-space bounce displacement (m) after hitting a Silver Zephyr train. */
    bounceOffset: number;
    /** Signed track-space bounce recoil velocity (m/s). */
    bounceVel: number;
    /** Remaining seconds stunned/halted after a train collision before resuming forward motion. */
    bounceStun: number;
    /** Damped body pitch recoil (rad) on train impact. */
    bouncePitch: number;
  }
  const trafficStates = new Map<number, StreetcarTrafficState>();
  const trafficKey = (routeIdx: number, trackDir: StreetcarTrackDir, carId: number): number =>
    ((routeIdx + 4096) * 2 + trackDir) * 2000003 + (carId + 1000000);

  const TRAFFIC_SIM_RADIUS = 700;
  const TRAFFIC_ROUTE_REACH = 3;
  const TRAFFIC_SERVICE_DECEL = 1.8;
  const TRAFFIC_MAX_DECEL = 8.0;
  const TRAFFIC_ACCEL = 1.2;
  const TRAFFIC_CURVE_DECEL = 1.5; // Gentle curve-approach decel (< TRAFFIC_SERVICE_DECEL so braking always tracks smoothly)
  const TRAFFIC_CURVE_LOOKAHEAD = 56.0; // Braking lookahead ahead of lead front bogie into upcoming arcs
  const TRAFFIC_STOP_GAP = 1.6; // Bumper clearance kept to the obstacle ahead
  const TRAFFIC_PATH_STEP = 1.5;
  const TRAFFIC_CLAIM_STEP = 4.0;
  const TRAFFIC_CELL = 24;
  const TRAFFIC_MAX_RECOVERY = 0.12;
  const TRAFFIC_STUCK_RELEASE = 30.0;
  const TRAFFIC_TICK = 0.05; // Fixed controller step (20 Hz)
  const TRAFFIC_WARMUP = 16.0;
  const TRAFFIC_WARMUP_TICK = 0.4;

  let trafficTime = -Infinity;
  let trafficStepId = 0;
  let trafficFocusX = 0;
  let trafficFocusZ = 0;
  let maxTrafficDelay = 0;

  interface TrafficCar {
    route: StreetcarRouteData;
    track: StreetcarTrackData;
    trackDir: StreetcarTrackDir;
    carId: number;
    key: number;
    state: StreetcarTrafficState | undefined;
    q: number;
    vSched: number;
    vEff: number;
    atStopIdx: number;
    dtSinceArr: number;
    dwellDur: number;
    cx: number;
    cz: number;
    fx: number;
    fz: number;
    hasTrailer: boolean;
    qTrailer: number;
    dFree: number;
    vLead: number;
    blocker: number;
  }
  const _trafficCars: TrafficCar[] = [];
  let _trafficCarCount = 0;
  // Flat obstacle boxes (bodies + forward claims): center, forward axis, half length, owner car index
  const _boxCx: number[] = [];
  const _boxCz: number[] = [];
  const _boxFx: number[] = [];
  const _boxFz: number[] = [];
  const _boxHalfLen: number[] = [];
  const _boxOwner: number[] = [];
  const _boxIsBody: boolean[] = [];
  let _boxCount = 0;
  const _boxGrid = new Map<number, number[]>();
  const _gridPoolFree: number[][] = [];
  const _scanCand: number[] = [];
  const _cycleMembers: number[] = [];
  const _cycleMark: number[] = [];
  const _goerMark: number[] = [];
  let _cycleStamp = 0;
  const _trRear: StreetcarTrackPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 };
  const _trFront: StreetcarTrackPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 };
  const _towProbePt: StreetcarTrackPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 };
  const TOWBAR_LEN_SQ = STREETCAR_TOWBAR_LEN * STREETCAR_TOWBAR_LEN;
  const _trBody = { cx: 0, cz: 0, fx: 1, fz: 0 };
  const _trSched: ScheduleSample = {
    q: 0,
    speed: 0,
    atStopIdx: -1,
    dtSinceArr: 0,
    dwellDur: 0,
    legRunDur: 0,
    dtToNextStop: 0,
  };

  const gridKey = (ix: number, iz: number): number => (ix + 32768) * 65536 + (iz + 32768);

  /**
   * Solves trailer center track coordinate `qTrailer` so the exact 3D straight-line distance
   * from the lead car's rear bogie pivot to the trailer's front bogie pivot equals `STREETCAR_TOWBAR_LEN`.
   * On straight flat track this exits immediately after 1 track evaluation.
   */
  function solveTrailerCenterQ(
    track: StreetcarTrackData,
    leadRearX: number,
    leadRearY: number,
    leadRearZ: number,
    qLead: number
  ): number | null {
    const qRearBogie = qLead - STREETCAR_BOGIE_HALF_BASE;
    const straightFrontQ = qRearBogie - STREETCAR_TOWBAR_LEN;

    evalTrackPoint(track, straightFrontQ, _towProbePt);
    const d0Sq =
      (_towProbePt.x - leadRearX) ** 2 +
      (_towProbePt.y - leadRearY) ** 2 +
      (_towProbePt.z - leadRearZ) ** 2;
    if (Math.abs(d0Sq - TOWBAR_LEN_SQ) < 0.0025) {
      return wrapTrackQ(track, straightFrontQ - STREETCAR_BOGIE_HALF_BASE);
    }

    let hiQ = straightFrontQ;
    let loQ = straightFrontQ - 2.6;
    evalTrackPoint(track, loQ, _towProbePt);
    const dLoSq =
      (_towProbePt.x - leadRearX) ** 2 +
      (_towProbePt.y - leadRearY) ** 2 +
      (_towProbePt.z - leadRearZ) ** 2;
    if (dLoSq < TOWBAR_LEN_SQ) {
      return wrapTrackQ(track, loQ - STREETCAR_BOGIE_HALF_BASE);
    }

    for (let iter = 0; iter < 11; iter++) {
      const midQ = (loQ + hiQ) * 0.5;
      evalTrackPoint(track, midQ, _towProbePt);
      const dSq =
        (_towProbePt.x - leadRearX) ** 2 +
        (_towProbePt.y - leadRearY) ** 2 +
        (_towProbePt.z - leadRearZ) ** 2;
      if (dSq > TOWBAR_LEN_SQ) {
        loQ = midQ;
      } else {
        hiQ = midQ;
      }
    }
    return wrapTrackQ(track, (loQ + hiQ) * 0.5 - STREETCAR_BOGIE_HALF_BASE);
  }

  /**
   * Maximum safe speed (m/s) considering all curved ('arc') track segments overlapping the
   * streetcar span [qTail, qHead] (including any coupled trailer) or approaching ahead of qHead,
   * wrapping cleanly across the closed-loop northern turnaround seam.
   */
  function computeCurveSpeedCap(
    track: StreetcarTrackData,
    qHeadRaw: number,
    qTailRaw: number
  ): number {
    const segs = track.segments;
    const n = segs.length;
    if (n === 0) return Infinity;

    const qHead = wrapTrackQ(track, qHeadRaw);
    let span = qHeadRaw - qTailRaw;
    if (span < 0) span += track.loopLen;
    span = Math.min(span, track.loopLen);

    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (qHead > segs[mid].qEnd) lo = mid + 1;
      else hi = mid;
    }

    // 1. Hold curve speed while any part of the streetcar (or coupled trailer) overlaps an arc
    let idx = lo;
    let remBack = span;
    let steps = 0;
    while (remBack > 0 && steps < n) {
      const seg = segs[idx];
      if (seg.type === 'arc') {
        return STREETCAR_CURVE_SPEED;
      }
      const distInSeg = steps === 0 ? Math.max(0, qHead - seg.qStart) : seg.len;
      remBack -= distInSeg;
      idx = (idx - 1 + n) % n;
      steps++;
    }

    // 2. Smoothly decelerate before the lead front bogie enters an upcoming arc
    let distAhead = Math.max(0, segs[lo].qEnd - qHead);
    idx = (lo + 1) % n;
    steps = 1;
    while (distAhead <= TRAFFIC_CURVE_LOOKAHEAD && steps < n) {
      const seg = segs[idx];
      if (seg.type === 'arc') {
        return Math.sqrt(
          STREETCAR_CURVE_SPEED * STREETCAR_CURVE_SPEED +
            2 * TRAFFIC_CURVE_DECEL * distAhead
        );
      }
      distAhead += seg.len;
      idx = (idx + 1) % n;
      steps++;
    }

    return Infinity;
  }

  /** Exact car-body footprint (bogie chord) when the car center sits at track coordinate `q`. */
  function bodyAt(track: StreetcarTrackData, q: number): boolean {
    evalTrackPoint(track, q - STREETCAR_BOGIE_HALF_BASE, _trRear);
    evalTrackPoint(track, q + STREETCAR_BOGIE_HALF_BASE, _trFront);
    const chX = _trFront.x - _trRear.x;
    const chZ = _trFront.z - _trRear.z;
    const len = Math.max(1e-4, Math.hypot(chX, chZ));
    _trBody.cx = (_trRear.x + _trFront.x) * 0.5;
    _trBody.cz = (_trRear.z + _trFront.z) * 0.5;
    _trBody.fx = chX / len;
    _trBody.fz = chZ / len;
    return true;
  }

  // Crossing-zone mask per track, computed lazily in 64 m chunks: a sample is "in junction" when the
  // car body there overlaps another track's swept path at an angle (crossings, merges, diverges, or
  // a self-crossing of the same track). Parallel shared lanes are not junctions.
  const JUNCTION_STEP = 2.0;
  const JUNCTION_CHUNK_SAMPLES = 32;
  const junctionChunks = new WeakMap<StreetcarTrackData, Map<number, Uint8Array>>();
  const _jcCx = new Float64Array(JUNCTION_CHUNK_SAMPLES);
  const _jcCz = new Float64Array(JUNCTION_CHUNK_SAMPLES);
  const _jcFx = new Float64Array(JUNCTION_CHUNK_SAMPLES);
  const _jcFz = new Float64Array(JUNCTION_CHUNK_SAMPLES);
  const _jcValid = new Uint8Array(JUNCTION_CHUNK_SAMPLES);

  function bodiesOverlap(
    ax: number, az: number, afx: number, afz: number,
    bx: number, bz: number, bfx: number, bfz: number
  ): boolean {
    const L = STREETCAR_CAR_HALF_LEN;
    const W = STREETCAR_CAR_HALF_WIDTH + 0.12;
    const dx = bx - ax;
    const dz = bz - az;
    if (dx * dx + dz * dz > (2 * L + 2 * W) ** 2) return false;
    for (let a = 0; a < 4; a++) {
      const axx = a === 0 ? afx : a === 1 ? -afz : a === 2 ? bfx : -bfz;
      const axz = a === 0 ? afz : a === 1 ? afx : a === 2 ? bfz : bfx;
      const ra = L * Math.abs(afx * axx + afz * axz) + W * Math.abs(-afz * axx + afx * axz);
      const rb = L * Math.abs(bfx * axx + bfz * axz) + W * Math.abs(-bfz * axx + bfx * axz);
      if (Math.abs(dx * axx + dz * axz) > ra + rb) return false;
    }
    return true;
  }

  function computeJunctionChunk(track: StreetcarTrackData, chunk: number): Uint8Array {
    const mask = new Uint8Array(JUNCTION_CHUNK_SAMPLES);
    const q0 = track.minQ + chunk * JUNCTION_CHUNK_SAMPLES * JUNCTION_STEP;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < JUNCTION_CHUNK_SAMPLES; i++) {
      _jcValid[i] = bodyAt(track, q0 + i * JUNCTION_STEP) ? 1 : 0;
      if (!_jcValid[i]) continue;
      _jcCx[i] = _trBody.cx;
      _jcCz[i] = _trBody.cz;
      _jcFx[i] = _trBody.fx;
      _jcFz[i] = _trBody.fz;
      minX = Math.min(minX, _trBody.cx);
      maxX = Math.max(maxX, _trBody.cx);
      minZ = Math.min(minZ, _trBody.cz);
      maxZ = Math.max(maxZ, _trBody.cz);
    }
    if (!Number.isFinite(minX)) return mask;
    const pad = STREETCAR_CAR_HALF_LEN * 2 + 4;
    minX -= pad;
    maxX += pad;
    minZ -= pad;
    maxZ += pad;

    for (let rk = track.routeIdx - 2; rk <= track.routeIdx + 2; rk++) {
      const other = routes.get(rk);
      if (!other) continue;
      for (const ot of other.tracks) {
        const segs = ot.segments;
        for (let si = 0; si < segs.length; si++) {
          const seg = segs[si];
          const sMinX = seg.type === 'arc' ? seg.cx - seg.radius : Math.min(seg.x0, seg.x1);
          const sMaxX = seg.type === 'arc' ? seg.cx + seg.radius : Math.max(seg.x0, seg.x1);
          const sMinZ = seg.type === 'arc' ? seg.cz - seg.radius : Math.min(seg.z0, seg.z1);
          const sMaxZ = seg.type === 'arc' ? seg.cz + seg.radius : Math.max(seg.z0, seg.z1);
          if (sMaxX < minX || sMinX > maxX || sMaxZ < minZ || sMinZ > maxZ) continue;
          for (let oq = seg.qStart; oq <= seg.qEnd; oq += JUNCTION_STEP) {
            if (!bodyAt(ot, oq)) continue;
            const ox = _trBody.cx;
            const oz = _trBody.cz;
            const ofx = _trBody.fx;
            const ofz = _trBody.fz;
            for (let i = 0; i < JUNCTION_CHUNK_SAMPLES; i++) {
              if (!_jcValid[i] || mask[i]) continue;
              if (ot === track && Math.abs(oq - (q0 + i * JUNCTION_STEP)) < 30) continue;
              if (Math.abs(ofx * _jcFx[i] + ofz * _jcFz[i]) > 0.87) continue;
              if (bodiesOverlap(_jcCx[i], _jcCz[i], _jcFx[i], _jcFz[i], ox, oz, ofx, ofz)) {
                mask[i] = 1;
              }
            }
          }
        }
      }
    }
    return mask;
  }

  function isInJunction(track: StreetcarTrackData, qRaw: number): boolean {
    const q = wrapTrackQ(track, qRaw);
    const idx = Math.round((q - track.minQ) / JUNCTION_STEP);
    if (idx < 0) return false;
    const chunk = Math.floor(idx / JUNCTION_CHUNK_SAMPLES);
    let chunks = junctionChunks.get(track);
    if (!chunks) {
      chunks = new Map();
      junctionChunks.set(track, chunks);
    }
    let mask = chunks.get(chunk);
    if (!mask) {
      mask = computeJunctionChunk(track, chunk);
      chunks.set(chunk, mask);
    }
    return mask[idx - chunk * JUNCTION_CHUNK_SAMPLES] === 1;
  }

  function pushBox(cx: number, cz: number, fx: number, fz: number, halfLen: number, owner: number, isBody: boolean): void {
    const i = _boxCount++;
    _boxCx[i] = cx;
    _boxCz[i] = cz;
    _boxFx[i] = fx;
    _boxFz[i] = fz;
    _boxHalfLen[i] = halfLen;
    _boxOwner[i] = owner;
    _boxIsBody[i] = isBody;
    const k = gridKey(Math.floor(cx / TRAFFIC_CELL), Math.floor(cz / TRAFFIC_CELL));
    let cell = _boxGrid.get(k);
    if (!cell) {
      cell = _gridPoolFree.pop() ?? [];
      _boxGrid.set(k, cell);
    }
    cell.push(i);
  }

  /** OBB overlap between a probe car body (half length `pL`, padded) and obstacle box `b`. */
  function probeHitsBox(px: number, pz: number, pfx: number, pfz: number, pL: number, b: number): boolean {
    const W = STREETCAR_CAR_HALF_WIDTH + 0.12;
    const bL = _boxHalfLen[b];
    const bfx = _boxFx[b];
    const bfz = _boxFz[b];
    const dx = _boxCx[b] - px;
    const dz = _boxCz[b] - pz;
    if (dx * dx + dz * dz > (pL + bL + 2 * W) ** 2) return false;
    // Separating axes: probe fwd/side, box fwd/side
    for (let a = 0; a < 4; a++) {
      const ax = a === 0 ? pfx : a === 1 ? -pfz : a === 2 ? bfx : -bfz;
      const az = a === 0 ? pfz : a === 1 ? pfx : a === 2 ? bfz : bfx;
      const ra = pL * Math.abs(pfx * ax + pfz * az) + W * Math.abs(-pfz * ax + pfx * az);
      const rb = bL * Math.abs(bfx * ax + bfz * az) + W * Math.abs(-bfz * ax + bfx * az);
      if (Math.abs(dx * ax + dz * az) > ra + rb) return false;
    }
    return true;
  }

  /**
   * Scan car `ci`'s track ahead for the first obstacle box (ignoring the claimed space — never the
   * body — of car `exclude`).
   * Fills dFree (clear distance before contact), vLead (obstacle speed along our path) and blocker.
   */
  function scanAhead(ci: number, exclude: number): void {
    const car = _trafficCars[ci];
    car.dFree = Infinity;
    car.vLead = 0;
    car.blocker = -1;
    const vRef = Math.max(car.vEff, car.vSched, 3.0);
    const lookahead =
      vRef * vRef / (2 * TRAFFIC_SERVICE_DECEL) + vRef * 0.8 + TRAFFIC_STOP_GAP + 4.0;
    const probeHalfLen = STREETCAR_CAR_HALF_LEN + 0.3;

    // Gather nearby candidate boxes once; most cars have nothing within reach and skip probing
    const reach = lookahead + STREETCAR_CAR_HALF_LEN * 2 + 6;
    const ix0 = Math.floor((car.cx - reach) / TRAFFIC_CELL);
    const ix1 = Math.floor((car.cx + reach) / TRAFFIC_CELL);
    const iz0 = Math.floor((car.cz - reach) / TRAFFIC_CELL);
    const iz1 = Math.floor((car.cz + reach) / TRAFFIC_CELL);
    const reachSq = reach * reach;
    _scanCand.length = 0;
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const cell = _boxGrid.get(gridKey(ix, iz));
        if (!cell) continue;
        for (let n = 0; n < cell.length; n++) {
          const b = cell[n];
          const owner = _boxOwner[b];
          if (owner === ci || (owner === exclude && !_boxIsBody[b])) continue;
          const bdx = _boxCx[b] - car.cx;
          const bdz = _boxCz[b] - car.cz;
          if (bdx * bdx + bdz * bdz > reachSq) continue;
          const bx = _boxCx[b];
          const bz = _boxCz[b];
          const bfx = _boxFx[b];
          const bfz = _boxFz[b];
          const along = (bx - car.cx) * car.fx + (bz - car.cz) * car.fz;
          // Boxes behind us moving in the same direction never block our path
          if (along < 0 && bfx * car.fx + bfz * car.fz > 0.3) continue;
          // A body already brushing ours from the side (e.g. we are mid-crossing) is not in front of
          // us: driving on carries us away from it, so only genuine rear-end contacts block
          if (
            _boxIsBody[b] &&
            along < STREETCAR_CAR_HALF_LEN * 0.5 &&
            probeHitsBox(car.cx, car.cz, car.fx, car.fz, STREETCAR_CAR_HALF_LEN, b)
          ) {
            continue;
          }
          _scanCand.push(b);
        }
      }
    }
    if (_scanCand.length === 0) return;

    for (let s = 0; s <= lookahead; s += TRAFFIC_PATH_STEP) {
      if (!bodyAt(car.track, car.q + s)) break;
      const px = _trBody.cx;
      const pz = _trBody.cz;
      const pfx = _trBody.fx;
      const pfz = _trBody.fz;
      let hit = -1;
      let bestAhead = Infinity;
      for (let n = 0; n < _scanCand.length; n++) {
        const b = _scanCand[n];
        const along = (_boxCx[b] - car.cx) * car.fx + (_boxCz[b] - car.cz) * car.fz;
        // At s = 0 only treat an existing overlap as blocking when the other body is ahead
        if (s === 0 && (!_boxIsBody[b] || along <= 0)) continue;
        if (!probeHitsBox(px, pz, pfx, pfz, probeHalfLen, b)) continue;
        if (along < bestAhead) {
          bestAhead = along;
          hit = b;
        }
      }
      if (hit >= 0) {
        const owner = _boxOwner[hit];
        const o = _trafficCars[owner];
        car.dFree = Math.max(0, s - TRAFFIC_PATH_STEP);
        car.blocker = owner;
        car.vLead = _boxIsBody[hit] ? Math.max(0, o.vEff * (_boxFx[hit] * pfx + _boxFz[hit] * pfz)) : 0;
        return;
      }
    }
  }

  function trafficStep(t: number, h: number): void {
    trafficStepId++;
    // Recycle spatial grid
    for (const cell of _boxGrid.values()) {
      cell.length = 0;
      _gridPoolFree.push(cell);
    }
    _boxGrid.clear();
    _boxCount = 0;
    _trafficCarCount = 0;

    const focusBx = Math.round(trafficFocusX / GRID_STEP);
    const focusBz = Math.round(trafficFocusZ / GRID_STEP);
    const centerRouteIdx = Math.round(focusBx / STREETCAR_ROUTE_SPACING);
    const reqMinSz = Math.min(-48, focusBz - 8);
    let newMaxDelay = 0;

    for (let rk = centerRouteIdx - TRAFFIC_ROUTE_REACH; rk <= centerRouteIdx + TRAFFIC_ROUTE_REACH; rk++) {
      if (!isStreetcarRouteActive(rk)) continue;
      const route = getRoute(rk, reqMinSz);
      if (
        trafficFocusX < route.minWorldX - TRAFFIC_SIM_RADIUS ||
        trafficFocusX > route.maxWorldX + TRAFFIC_SIM_RADIUS ||
        trafficFocusZ > route.maxWorldZ + TRAFFIC_SIM_RADIUS
      ) {
        continue;
      }
      for (const trackDir of [0, 1] as const) {
        const track = route.tracks[trackDir];
        const stops = track.stops;
        if (stops.length < 2) continue;
        const base = t + track.phaseOffset;
        for (let carId = 0; carId < track.carCount; carId++) {
          const key = trafficKey(rk, trackDir, carId);
          const state = trafficStates.get(key);
          const delay = state ? state.delay : 0;
          const bounceOff = state ? state.bounceOffset : 0;
          const tCar = base - carId * track.headway - delay;
          evalScheduleAt(track, tCar, _trSched);
          const qEff = _trSched.q + bounceOff;
          if (!bodyAt(track, qEff)) continue;
          const dfx = _trBody.cx - trafficFocusX;
          const dfz = _trBody.cz - trafficFocusZ;
          if (dfx * dfx + dfz * dfz > TRAFFIC_SIM_RADIUS * TRAFFIC_SIM_RADIUS) continue;

          const leadCx = _trBody.cx;
          const leadCz = _trBody.cz;
          const leadFx = _trBody.fx;
          const leadFz = _trBody.fz;
          let hasTrailer = streetcarHasTrailer(rk, trackDir, carId);
          let qTrailer = NaN;
          if (hasTrailer) {
            const solvedQ = solveTrailerCenterQ(track, _trRear.x, _trRear.y, _trRear.z, qEff);
            if (solvedQ !== null) {
              qTrailer = solvedQ;
            } else {
              hasTrailer = false;
            }
          }

          const ci = _trafficCarCount++;
          let car = _trafficCars[ci];
          if (!car) {
            car = {
              route,
              track,
              trackDir,
              carId,
              key,
              state,
              q: 0,
              vSched: 0,
              vEff: 0,
              atStopIdx: -1,
              dtSinceArr: 0,
              dwellDur: 0,
              cx: 0,
              cz: 0,
              fx: 1,
              fz: 0,
              hasTrailer: false,
              qTrailer: NaN,
              dFree: Infinity,
              vLead: 0,
              blocker: -1,
            };
            _trafficCars[ci] = car;
          }
          car.route = route;
          car.track = track;
          car.trackDir = trackDir;
          car.carId = carId;
          car.key = key;
          car.state = state;
          car.q = qEff;
          car.vSched = _trSched.speed;
          car.vEff = _trSched.speed * (state ? state.rate : 1);
          car.atStopIdx = _trSched.atStopIdx;
          car.dtSinceArr = _trSched.dtSinceArr;
          car.dwellDur = _trSched.dwellDur;
          car.cx = leadCx;
          car.cz = leadCz;
          car.fx = leadFx;
          car.fz = leadFz;
          car.hasTrailer = hasTrailer;
          car.qTrailer = qTrailer;
        }
      }
    }

    // Obstacle boxes: every lead body + trailer body (if coupled), plus forward stopping claims
    for (let ci = 0; ci < _trafficCarCount; ci++) {
      const car = _trafficCars[ci];
      pushBox(car.cx, car.cz, car.fx, car.fz, STREETCAR_CAR_HALF_LEN, ci, true);
      if (car.hasTrailer && bodyAt(car.track, car.qTrailer)) {
        const trCx = _trBody.cx;
        const trCz = _trBody.cz;
        const trFx = _trBody.fx;
        const trFz = _trBody.fz;
        pushBox(trCx, trCz, trFx, trFz, STREETCAR_CAR_HALF_LEN, ci, true);
        // Tow-bar coupling gap box so crossing streetcars never clip between lead car and trailer
        const gapDx = car.cx - trCx;
        const gapDz = car.cz - trCz;
        const gapLen = Math.max(1e-4, Math.hypot(gapDx, gapDz));
        pushBox(
          (car.cx + trCx) * 0.5,
          (car.cz + trCz) * 0.5,
          gapDx / gapLen,
          gapDz / gapLen,
          1.4,
          ci,
          true
        );
      }
      // Claim at least the service stopping distance so crossing traffic can yield in time
      const claimLen =
        car.vEff > 0.4
          ? (car.vEff * car.vEff) / (2 * TRAFFIC_SERVICE_DECEL) + car.vEff * 1.0 + 3.0
          : 0;
      for (let s = TRAFFIC_CLAIM_STEP; s <= claimLen; s += TRAFFIC_CLAIM_STEP) {
        if (!bodyAt(car.track, car.q + s)) break;
        pushBox(_trBody.cx, _trBody.cz, _trBody.fx, _trBody.fz, STREETCAR_CAR_HALF_LEN, ci, false);
      }
    }

    for (let ci = 0; ci < _trafficCarCount; ci++) scanAhead(ci, -1);

    // Antisymmetric right-of-way for circular conflicts (crossings/merges, including 3-4 way
    // junction cycles): the car in the cycle closest to its conflict proceeds past the claimed
    // space (but never into the body) of the car it waits on; the rest yield — so a ring of cars
    // can never wait on each other forever.
    _cycleStamp++;
    for (let ci = 0; ci < _trafficCarCount; ci++) {
      if (_trafficCars[ci].blocker < 0 || _cycleMark[ci] === _cycleStamp) continue;
      _cycleMembers.length = 0;
      let j = ci;
      let closed = false;
      for (let hop = 0; hop < 8; hop++) {
        _cycleMembers.push(j);
        j = _trafficCars[j].blocker;
        if (j < 0) break;
        if (j === ci) {
          closed = true;
          break;
        }
      }
      if (!closed) continue;
      // Sticky priority: whoever already holds right-of-way keeps it, otherwise closest car wins.
      // (Without hysteresis the yielding car's shrinking gap would flip priority mid-approach.)
      let goer = -1;
      let goerRight = false;
      for (const m of _cycleMembers) {
        _cycleMark[m] = _cycleStamp;
        const cm = _trafficCars[m];
        const right = cm.state !== undefined && cm.state.rightUntil > t;
        if (
          goer < 0 ||
          (right && !goerRight) ||
          (right === goerRight &&
            (cm.dFree < _trafficCars[goer].dFree ||
              (cm.dFree === _trafficCars[goer].dFree && cm.key < _trafficCars[goer].key)))
        ) {
          goer = m;
          goerRight = right;
        }
      }
      const g = _trafficCars[goer];
      if (!g.state) {
        g.state = {
          delay: 0,
          rate: 1,
          stuck: 0,
          stepId: 0,
          rightUntil: 0,
          lastSpeed: -1,
          bounceOffset: 0,
          bounceVel: 0,
          bounceStun: 0,
          bouncePitch: 0,
        };
        trafficStates.set(g.key, g.state);
      }
      g.state.rightUntil = t + 2.5;
      _goerMark[goer] = _cycleStamp;
      scanAhead(goer, g.blocker);
    }

    // "Don't block the box": never plan to stop with the body (or coupled trailer) inside a crossing
    // zone — wait at the zone entry instead, so cross traffic always has a way through.
    for (let ci = 0; ci < _trafficCarCount; ci++) {
      const car = _trafficCars[ci];
      if (car.blocker < 0 || car.atStopIdx >= 0) continue;
      if (isInJunction(car.track, car.q) || (car.hasTrailer && isInJunction(car.track, car.qTrailer))) {
        continue; // Already committed: clear the box
      }
      let qStop = car.q + Math.max(0, car.dFree - TRAFFIC_STOP_GAP);
      const stopInBox = (qCand: number): boolean =>
        isInJunction(car.track, qCand) ||
        (car.hasTrailer && isInJunction(car.track, qCand - STREETCAR_TRAILER_SPACING));
      if (!stopInBox(qStop)) continue;
      while (qStop > car.q && stopInBox(qStop)) qStop -= JUNCTION_STEP;
      qStop = Math.max(car.q, qStop - JUNCTION_STEP);
      car.dFree = Math.max(0, qStop - car.q) + TRAFFIC_STOP_GAP;
      car.vLead = 0;
    }

    for (let ci = 0; ci < _trafficCarCount; ci++) {
      const car = _trafficCars[ci];
      let state = car.state;
      const prevRate = state ? state.rate : 1;
      const delay = state ? state.delay : 0;
      const stuck = state ? state.stuck : 0;
      let bounceOffset = state ? state.bounceOffset : 0;
      let bounceVel = state ? state.bounceVel : 0;
      let bounceStun = state ? state.bounceStun : 0;
      let bouncePitch = state ? state.bouncePitch : 0;
      const hasLivePrev = state !== undefined && state.stepId === trafficStepId - 1 && state.lastSpeed >= 0;

      // West Rail level-crossing gate enforcement (cars, trucks, and streetcars must stop for lowered arms)
      let railGateCap = evalWestRailCrossingVehicleCap(
        seed,
        car.cx,
        car.cz,
        car.fx,
        t,
        STREETCAR_CAR_HALF_LEN
      );
      if (
        !railGateCap &&
        Math.abs(car.cx - WEST_RAIL_X) < 52.0 &&
        car.cz <= 12.0 &&
        bodyAt(car.track, car.q + 8.0)
      ) {
        const aheadCap = evalWestRailCrossingVehicleCap(
          seed,
          _trBody.cx,
          _trBody.cz,
          _trBody.fx,
          t,
          STREETCAR_CAR_HALF_LEN
        );
        if (aheadCap) {
          const dist = aheadCap.distToStop + 8.0;
          railGateCap = {
            maxSpeed: Math.sqrt(2.0 * 1.95 * Math.max(0, dist - 0.5)),
            urgentStop: dist < 2.6,
            distToStop: dist,
          };
        }
      }
      const railBlocked = railGateCap !== null;

      // Silver Zephyr train physical collision check (lead car and coupled trailer)
      let trainHit = evalWestRailTrainCollision(
        car.cx,
        car.cz,
        car.fx,
        car.fz,
        STREETCAR_CAR_HALF_LEN,
        STREETCAR_CAR_HALF_WIDTH,
        t
      );
      let hitFx = car.fx;
      if (!trainHit && car.hasTrailer && Number.isFinite(car.qTrailer) && bodyAt(car.track, car.qTrailer)) {
        trainHit = evalWestRailTrainCollision(
          _trBody.cx,
          _trBody.cz,
          _trBody.fx,
          _trBody.fz,
          STREETCAR_CAR_HALF_LEN,
          STREETCAR_CAR_HALF_WIDTH,
          t
        );
        hitFx = _trBody.fx;
      }
      if (trainHit) {
        // Immediately stop and bounce backward along the rails away from the train
        const alongPush = hitFx * trainHit.pushDirX >= 0 ? 1 : -1;
        bounceOffset = THREE.MathUtils.clamp(
          bounceOffset + alongPush * (trainHit.overlapX + 0.45),
          -7.5,
          7.5
        );
        bounceVel = alongPush * THREE.MathUtils.clamp(4.0 + trainHit.trainSpeed * 0.25, 4.0, 7.5);
        bounceStun = 1.35;
        bouncePitch = alongPush < 0 ? -0.055 : 0.045;
      }

      // Deadlock fallback only for the priority car of a blocking cycle — never for a lowered rail gate
      const streetcarBlocked =
        car.blocker >= 0 && !(_goerMark[ci] === _cycleStamp && stuck >= TRAFFIC_STUCK_RELEASE);
      const blocked = streetcarBlocked || railBlocked;
      let rate = prevRate;

      if (bounceStun > 0) {
        bounceStun = Math.max(0, bounceStun - h);
        rate = 0;
      } else if (car.atStopIdx >= 0) {
        // Hold at the platform with doors fully open while the way ahead is occupied or gate is down
        const closeStart = Math.max(1.99, car.dwellDur - 1.5);
        const doorsOpenPlateau = car.dtSinceArr >= 1.6 && car.dtSinceArr < closeStart - 0.05;
        const hold =
          doorsOpenPlateau &&
          ((streetcarBlocked && car.dFree < 10.0) ||
            (railBlocked && railGateCap!.distToStop < 12.0));
        if (hold) rate = 0;
        else if (doorsOpenPlateau && car.dtSinceArr < closeStart - 0.25 && delay > 0.05) {
          // Running late: shorten the doors-open wait (nothing moves, so the time-skip is invisible)
          rate = 1 + Math.min(2.0, delay);
        } else rate = 1;
      } else {
        const qHead = car.q + STREETCAR_BOGIE_HALF_BASE;
        const qTail =
          car.hasTrailer && Number.isFinite(car.qTrailer)
            ? car.qTrailer - STREETCAR_CAR_HALF_LEN
            : car.q - STREETCAR_BOGIE_HALF_BASE;
        const vCurveCap = computeCurveSpeedCap(car.track, qHead, qTail);

        let vDes = streetcarBlocked
          ? Math.sqrt(
              car.vLead * car.vLead +
                2 * TRAFFIC_SERVICE_DECEL * Math.max(0, car.dFree - TRAFFIC_STOP_GAP)
            )
          : Infinity;
        if (railBlocked) {
          vDes = Math.min(vDes, railGateCap!.urgentStop ? 0 : railGateCap!.maxSpeed);
        }
        const rateMax =
          !blocked && delay > 0 && vCurveCap > STREETCAR_CRUISE_SPEED
            ? 1 + Math.min(TRAFFIC_MAX_RECOVERY, delay * 0.04)
            : 1;

        if (car.vSched > 0.3) {
          const vSchedCap = rateMax * car.vSched;
          const vCap = Math.min(vDes, vCurveCap);
          const vTarget = Math.min(vSchedCap, vCap);

          const vPrev = hasLivePrev
            ? state!.lastSpeed
            : vCurveCap <= STREETCAR_CURVE_SPEED + 0.01
              ? Math.min(car.vSched, vCurveCap)
              : prevRate * car.vSched;

          let vNext: number;
          if (vCap >= vSchedCap && prevRate >= 0.999) {
            vNext = Math.min(vTarget, Math.max(car.vSched, vPrev + TRAFFIC_ACCEL * h));
          } else if (vTarget > vPrev) {
            vNext = Math.min(vTarget, vPrev + TRAFFIC_ACCEL * h);
          } else {
            let aUse = TRAFFIC_SERVICE_DECEL;
            if (blocked) {
              const scRoom = streetcarBlocked ? Math.max(0.1, car.dFree - TRAFFIC_STOP_GAP * 0.5) : Infinity;
              const railRoom = railBlocked ? Math.max(0.1, railGateCap!.distToStop) : Infinity;
              const room = Math.min(scRoom, railRoom);
              const aReq = (vPrev * vPrev) / (2 * room);
              const maxDecel = railBlocked && railGateCap!.urgentStop ? TRAFFIC_MAX_DECEL * 1.4 : TRAFFIC_MAX_DECEL;
              aUse = THREE.MathUtils.clamp(aReq * 1.2, TRAFFIC_SERVICE_DECEL, maxDecel);
              if (railBlocked && railGateCap!.urgentStop) {
                aUse = Math.max(aUse, 6.5);
              }
            }
            vNext = Math.max(vTarget, vPrev - aUse * h);
          }
          if (railBlocked && railGateCap!.urgentStop && (vNext < 0.45 || railGateCap!.distToStop <= 0.1)) {
            vNext = 0;
          }
          rate = THREE.MathUtils.clamp(vNext / car.vSched, 0, rateMax);
        } else {
          const nearBlocker =
            (streetcarBlocked && car.dFree < TRAFFIC_STOP_GAP + 1.0) ||
            (railBlocked && railGateCap!.distToStop < 4.5);
          rate = nearBlocker ? 0 : rateMax;
        }
        if (streetcarBlocked && car.dFree <= 0.25 && rate * car.vSched < 1.0) rate = 0;
        if (railBlocked && railGateCap!.distToStop <= 0.65 && rate * car.vSched < 1.2) rate = 0;
      }

      // Integrate & damp track-space bounce recoil
      if (Math.abs(bounceVel) > 1e-4) {
        bounceOffset = THREE.MathUtils.clamp(bounceOffset + bounceVel * h, -7.5, 7.5);
        bounceVel *= Math.exp(-4.5 * h);
        if (Math.abs(bounceVel) < 0.02) bounceVel = 0;
      }
      if (Math.abs(bouncePitch) > 1e-4) {
        bouncePitch *= Math.exp(-5.0 * h);
        if (Math.abs(bouncePitch) < 1e-4) bouncePitch = 0;
      }

      let newDelay = delay + (1 - rate) * h;
      if (newDelay < 0) {
        newDelay = 0;
        rate = Math.min(rate, 1);
      }
      const nextSpeed = car.atStopIdx >= 0 || bounceStun > 0 ? 0 : rate * car.vSched;

      // Once clear and rolling forward again, seamlessly absorb bounceOffset into timetable delay
      // with exact zero position discontinuity (Δ(sched.q + bounceOffset) === nextSpeed * h).
      if (
        bounceStun <= 0 &&
        Math.abs(bounceVel) < 0.02 &&
        Math.abs(bounceOffset) > 1e-4 &&
        car.atStopIdx < 0 &&
        car.vSched > 0.3 &&
        nextSpeed > 0.05
      ) {
        if (bounceOffset < 0) {
          const payDist = Math.min(-bounceOffset, nextSpeed * h);
          bounceOffset += payDist;
          newDelay += payDist / car.vSched;
        } else {
          const payDist = Math.min(bounceOffset, nextSpeed * 0.25 * h);
          const payT = payDist / car.vSched;
          if (newDelay >= payT) {
            bounceOffset -= payDist;
            newDelay -= payT;
          } else {
            bounceOffset = Math.max(0, bounceOffset - Math.min(bounceOffset, 0.3 * h));
          }
        }
        if (Math.abs(bounceOffset) < 1e-4) bounceOffset = 0;
      }

      const newStuck =
        streetcarBlocked && !railBlocked && rate < 0.02 ? stuck + h : rate > 0.2 ? 0 : stuck;
      const bounceActive =
        Math.abs(bounceOffset) > 1e-4 ||
        Math.abs(bounceVel) > 1e-4 ||
        bounceStun > 0 ||
        Math.abs(bouncePitch) > 1e-4;

      if (
        newDelay < 1e-4 &&
        Math.abs(rate - 1) < 1e-6 &&
        newStuck === 0 &&
        !bounceActive &&
        !(state && state.rightUntil > t)
      ) {
        if (state) trafficStates.delete(car.key);
        continue;
      }
      if (!state) {
        state = {
          delay: 0,
          rate: 1,
          stuck: 0,
          stepId: 0,
          rightUntil: 0,
          lastSpeed: -1,
          bounceOffset: 0,
          bounceVel: 0,
          bounceStun: 0,
          bouncePitch: 0,
        };
        trafficStates.set(car.key, state);
      }
      state.delay = newDelay;
      state.rate = rate;
      state.stuck = newStuck;
      state.stepId = trafficStepId;
      state.lastSpeed = nextSpeed;
      state.bounceOffset = bounceOffset;
      state.bounceVel = bounceVel;
      state.bounceStun = bounceStun;
      state.bouncePitch = bouncePitch;
      if (newDelay > newMaxDelay) newMaxDelay = newDelay;
    }

    // Keep id-range margins wide enough for lagging cars that are outside the simulated area
    for (const st of trafficStates.values()) {
      if (st.delay > newMaxDelay) newMaxDelay = st.delay;
    }
    maxTrafficDelay = newMaxDelay;
  }

  /** Set the area (player position) around which streetcar traffic is simulated. */
  function setTrafficFocus(x: number, z: number): void {
    trafficFocusX = x;
    trafficFocusZ = z;
  }

  /** Advance streetcar collision avoidance to `elapsed` (idempotent for repeated calls per frame). */
  function advanceTraffic(elapsed: number): void {
    if (!Number.isFinite(trafficTime) || elapsed < trafficTime - 1.0) {
      // Warm up with a coarse pre-roll so cars that the raw timetable would overlap at start-up
      // have already sorted themselves out by the first rendered frame
      trafficTime = elapsed - TRAFFIC_WARMUP;
      while (trafficTime < elapsed - 1e-6) {
        const h = Math.min(TRAFFIC_WARMUP_TICK, elapsed - trafficTime);
        trafficTime += h;
        trafficStep(trafficTime, h);
      }
      trafficTime = elapsed;
      return;
    }
    if (elapsed - trafficTime > 3.0) {
      // Long hitch (e.g. background tab): skip uncontrolled time rather than simulate it all
      trafficTime = elapsed - 3.0;
    }
    while (elapsed - trafficTime >= TRAFFIC_TICK - 1e-6) {
      trafficTime += TRAFFIC_TICK;
      trafficStep(trafficTime, TRAFFIC_TICK);
    }
  }

  function getMaxTrafficDelay(): number {
    return maxTrafficDelay;
  }

  function evalStreetcarById(
    route: StreetcarRouteData,
    trackDir: StreetcarTrackDir,
    carId: number,
    elapsed: number,
    out: StreetcarEvalState = {
      routeIdx: 0,
      trackDir: 0,
      carId: 0,
      q: 0,
      centerX: 0,
      centerY: 0,
      centerZ: 0,
      fwdX: 0,
      fwdZ: 1,
      sideX: -1,
      sideZ: 0,
      yaw: 0,
      pitchRad: 0,
      rollRad: 0,
      poleYawOffset: 0,
      polePitchRad: STREETCAR_POLE_BASE_PITCH,
      poleWireQ: 0,
      doorOpen: 0,
      speedMps: 0,
      speedNorm: 0,
      maxCurvature: 0,
      shudderY: 0,
      shudderAlong: 0,
      shudderPitchRad: 0,
      shudderRollRad: 0,
      atStopIdx: -1,
      destLabel: 'WATERFRONT · PIER 54',
      rearBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
      frontBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
    }
  ): StreetcarEvalState | null {
    const track = route.tracks[trackDir];
    const stops = track.stops;
    if (stops.length < 2) return null;

    const normCarId = ((carId % track.carCount) + track.carCount) % track.carCount;
    // Collision-avoidance braking time-warps each car's schedule: `delay` is the accumulated lag
    // behind the timetable, `rate` the current fraction of scheduled speed (shared with riders).
    const traffic = trafficStates.get(trafficKey(route.routeIdx, trackDir, normCarId));
    const live = traffic !== undefined && traffic.stepId === trafficStepId;
    const rate = live ? traffic.rate : 1;
    // Controller runs at a fixed tick; extrapolate the lag linearly so motion stays continuous
    const sinceStep = live ? Math.min(TRAFFIC_TICK * 2, Math.max(0, elapsed - trafficTime)) : 0;
    const delay = traffic ? Math.max(0, traffic.delay + (1 - rate) * sinceStep) : 0;
    const tCar = elapsed + track.phaseOffset - normCarId * track.headway - delay;

    let doorOpen = 0;
    let shudderAlong = 0;
    let shudderY = 0;
    let shudderPitchRad = 0;
    let shudderRollRad = 0;
    const phaseSeed = normCarId * 2.13 + route.routeIdx * 1.37 + trackDir * 3.17;

    const sched = evalScheduleAt(track, tCar, _schedScratch);
    const bounceOffset = traffic
      ? THREE.MathUtils.clamp(traffic.bounceOffset + traffic.bounceVel * sinceStep, -7.5, 7.5)
      : 0;
    const q = sched.q + bounceOffset;
    const atStopIdx = sched.atStopIdx;
    const rawSpeedMps = live && traffic.bounceStun > 0 ? 0 : sched.speed * rate;
    const speedMps =
      live && traffic.lastSpeed >= 0 && atStopIdx < 0
        ? Math.min(rawSpeedMps, traffic.lastSpeed + TRAFFIC_ACCEL * sinceStep)
        : rawSpeedMps;
    if (atStopIdx >= 0) {
      // Dwelling at stop `atStopIdx`
      doorOpen = evalStreetcarDoorWithBounce(sched.dtSinceArr, sched.dwellDur);
      if (sched.dtSinceArr <= 0.62) {
        const sh = evalStreetcarBrakeShudder(sched.dtSinceArr, phaseSeed);
        shudderAlong = sh.along;
        shudderY = sh.y;
        shudderPitchRad = sh.pitchRad;
        shudderRollRad = sh.rollRad;
      }
    } else if (sched.legRunDur > 1.5 && sched.dtToNextStop >= -1.35) {
      const sh = evalStreetcarBrakeShudder(sched.dtToNextStop, phaseSeed);
      shudderAlong = sh.along;
      shudderY = sh.y;
      shudderPitchRad = sh.pitchRad;
      shudderRollRad = sh.rollRad;
    }
    if (traffic && Math.abs(traffic.bouncePitch) > 1e-4) {
      shudderPitchRad += traffic.bouncePitch;
    }

    evalTrackPoint(track, q - STREETCAR_BOGIE_HALF_BASE, out.rearBogie);
    evalTrackPoint(track, q + STREETCAR_BOGIE_HALF_BASE, out.frontBogie);

    const cx = (out.rearBogie.x + out.frontBogie.x) * 0.5;
    const cy = (out.rearBogie.y + out.frontBogie.y) * 0.5;
    const cz = (out.rearBogie.z + out.frontBogie.z) * 0.5;
    const chordX = out.frontBogie.x - out.rearBogie.x;
    const chordZ = out.frontBogie.z - out.rearBogie.z;
    const chordHoriz = Math.max(1e-4, Math.hypot(chordX, chordZ));
    const fwdX = chordX / chordHoriz;
    const fwdZ = chordZ / chordHoriz;
    const yaw = Math.atan2(-fwdZ, fwdX);
    const pitchRad = Math.atan2(out.frontBogie.y - out.rearBogie.y, chordHoriz);

    const speedNorm = THREE.MathUtils.clamp(speedMps / STREETCAR_CRUISE_SPEED, 0, 1.25);
    const sway =
      speedNorm > 0.02
        ? Math.sin(elapsed * 2.4 + phaseSeed) * 0.011 * Math.min(1, speedNorm)
        : 0;

    const centerX = cx + fwdX * shudderAlong;
    const centerY = cy + shudderY;
    const centerZ = cz + fwdZ * shudderAlong;
    const totalPitchRad = pitchRad + shudderPitchRad;
    const totalRollRad = sway + shudderRollRad;

    // Solve exact 3D turret-to-wire intersection along the track behind the car
    _poleBodyEuler.set(totalRollRad, yaw, totalPitchRad, 'YXZ');
    _poleBodyQuat.setFromEuler(_poleBodyEuler);
    _poleBodyQuatInv.copy(_poleBodyQuat).invert();
    _turretWorld.set(STREETCAR_TURRET_X, STREETCAR_TURRET_Y, 0).applyQuaternion(_poleBodyQuat);
    _turretWorld.x += centerX;
    _turretWorld.y += centerY;
    _turretWorld.z += centerZ;

    let loQ = q - 12.5;
    let hiQ = q - STREETCAR_BOGIE_HALF_BASE;
    evalTrackPoint(track, loQ, _wireSearchPt);
    const distLoSq =
      (_wireSearchPt.x - _turretWorld.x) ** 2 +
      (_wireSearchPt.y + STREETCAR_WIRE_HEIGHT - _turretWorld.y) ** 2 +
      (_wireSearchPt.z - _turretWorld.z) ** 2;

    let poleYawOffset = 0;
    let polePitchRad = STREETCAR_POLE_BASE_PITCH;
    let poleWireQ = loQ;
    if (distLoSq >= POLE_LEN_SQ && hiQ > loQ) {
      for (let iter = 0; iter < 12; iter++) {
        const midQ = (loQ + hiQ) * 0.5;
        evalTrackPoint(track, midQ, _wireSearchPt);
        const dSq =
          (_wireSearchPt.x - _turretWorld.x) ** 2 +
          (_wireSearchPt.y + STREETCAR_WIRE_HEIGHT - _turretWorld.y) ** 2 +
          (_wireSearchPt.z - _turretWorld.z) ** 2;
        if (dSq > POLE_LEN_SQ) {
          loQ = midQ;
        } else {
          hiQ = midQ;
        }
      }
      poleWireQ = (loQ + hiQ) * 0.5;
      evalTrackPoint(track, poleWireQ, _wireSearchPt);
      _poleLocal
        .set(
          _wireSearchPt.x - _turretWorld.x,
          _wireSearchPt.y + STREETCAR_WIRE_HEIGHT - _turretWorld.y,
          _wireSearchPt.z - _turretWorld.z
        )
        .applyQuaternion(_poleBodyQuatInv);
      const horizLen = Math.max(0.25, Math.hypot(_poleLocal.x, _poleLocal.z));
      poleYawOffset = THREE.MathUtils.clamp(
        Math.atan2(_poleLocal.z, Math.max(0.25, -_poleLocal.x)),
        -1.2,
        1.2
      );
      polePitchRad = THREE.MathUtils.clamp(Math.atan2(_poleLocal.y, horizLen), 0.12, 0.95);
    }

    out.routeIdx = route.routeIdx;
    out.trackDir = trackDir;
    out.carId = normCarId;
    out.q = q;
    out.centerX = centerX;
    out.centerY = centerY;
    out.centerZ = centerZ;
    out.fwdX = fwdX;
    out.fwdZ = fwdZ;
    out.sideX = -fwdZ;
    out.sideZ = fwdX;
    out.yaw = yaw;
    out.pitchRad = totalPitchRad;
    out.rollRad = totalRollRad;
    out.poleYawOffset = poleYawOffset;
    out.polePitchRad = polePitchRad;
    out.poleWireQ = wrapTrackQ(track, poleWireQ);
    out.doorOpen = doorOpen;
    out.speedMps = speedMps;
    out.speedNorm = speedNorm;
    out.maxCurvature = Math.max(
      Math.abs(out.rearBogie.curvature),
      Math.abs(out.frontBogie.curvature)
    );
    out.shudderY = shudderY;
    out.shudderAlong = shudderAlong;
    out.shudderPitchRad = shudderPitchRad;
    out.shudderRollRad = shudderRollRad;
    out.atStopIdx = atStopIdx;
    out.destLabel =
      q < -18
        ? route.routeIdx === 0
          ? 'WATERFRONT · PIER 54'
          : 'HARBOR QUAY'
        : route.routeIdx === 0
          ? trackDir === 0
            ? 'UNION EAST · UPTOWN'
            : 'UNION WEST · UPTOWN'
          : `${route.label} · UPTOWN`;
    out.hasTrailer = streetcarHasTrailer(route.routeIdx, trackDir, normCarId);
    out.isTrailer = false;
    return out;
  }

  const _trailerLeadScratch: StreetcarEvalState = {
    routeIdx: 0,
    trackDir: 0,
    carId: 0,
    q: 0,
    centerX: 0,
    centerY: 0,
    centerZ: 0,
    fwdX: 0,
    fwdZ: 1,
    sideX: -1,
    sideZ: 0,
    yaw: 0,
    pitchRad: 0,
    rollRad: 0,
    poleYawOffset: 0,
    polePitchRad: STREETCAR_POLE_BASE_PITCH,
    poleWireQ: 0,
    doorOpen: 0,
    speedMps: 0,
    speedNorm: 0,
    maxCurvature: 0,
    shudderY: 0,
    shudderAlong: 0,
    shudderPitchRad: 0,
    shudderRollRad: 0,
    atStopIdx: -1,
    destLabel: 'WATERFRONT · PIER 54',
    rearBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
    frontBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
    hasTrailer: false,
    isTrailer: false,
  };

  function evalStreetcarTrailerById(
    route: StreetcarRouteData,
    trackDir: StreetcarTrackDir,
    carId: number,
    elapsed: number,
    out: StreetcarEvalState = {
      routeIdx: 0,
      trackDir: 0,
      carId: 0,
      q: 0,
      centerX: 0,
      centerY: 0,
      centerZ: 0,
      fwdX: 0,
      fwdZ: 1,
      sideX: -1,
      sideZ: 0,
      yaw: 0,
      pitchRad: 0,
      rollRad: 0,
      poleYawOffset: 0,
      polePitchRad: STREETCAR_POLE_BASE_PITCH,
      poleWireQ: 0,
      doorOpen: 0,
      speedMps: 0,
      speedNorm: 0,
      maxCurvature: 0,
      shudderY: 0,
      shudderAlong: 0,
      shudderPitchRad: 0,
      shudderRollRad: 0,
      atStopIdx: -1,
      destLabel: 'WATERFRONT · PIER 54',
      rearBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
      frontBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
      hasTrailer: false,
      isTrailer: true,
    },
    leadState?: StreetcarEvalState
  ): StreetcarEvalState | null {
    const track = route.tracks[trackDir];
    const normCarId = ((carId % track.carCount) + track.carCount) % track.carCount;
    if (!streetcarHasTrailer(route.routeIdx, trackDir, normCarId)) return null;
    const lead =
      leadState ?? evalStreetcarById(route, trackDir, normCarId, elapsed, _trailerLeadScratch);
    if (!lead) return null;

    const qTrailer = solveTrailerCenterQ(
      track,
      lead.rearBogie.x,
      lead.rearBogie.y,
      lead.rearBogie.z,
      lead.q
    );
    if (qTrailer === null) return null;

    evalTrackPoint(track, qTrailer - STREETCAR_BOGIE_HALF_BASE, out.rearBogie);
    evalTrackPoint(track, qTrailer + STREETCAR_BOGIE_HALF_BASE, out.frontBogie);

    const cx = (out.rearBogie.x + out.frontBogie.x) * 0.5;
    const cy = (out.rearBogie.y + out.frontBogie.y) * 0.5;
    const cz = (out.rearBogie.z + out.frontBogie.z) * 0.5;
    const chordX = out.frontBogie.x - out.rearBogie.x;
    const chordZ = out.frontBogie.z - out.rearBogie.z;
    const chordHoriz = Math.max(1e-4, Math.hypot(chordX, chordZ));
    const fwdX = chordX / chordHoriz;
    const fwdZ = chordZ / chordHoriz;
    const yaw = Math.atan2(-fwdZ, fwdX);
    const pitchRad = Math.atan2(out.frontBogie.y - out.rearBogie.y, chordHoriz);

    const phaseSeed = normCarId * 2.13 + route.routeIdx * 1.37 + trackDir * 3.17 + 1.45;
    const sway =
      lead.speedNorm > 0.02
        ? Math.sin(elapsed * 2.4 + phaseSeed) * 0.011 * Math.min(1, lead.speedNorm)
        : 0;

    out.routeIdx = route.routeIdx;
    out.trackDir = trackDir;
    out.carId = normCarId;
    out.q = qTrailer;
    out.centerX = cx + fwdX * lead.shudderAlong;
    out.centerY = cy + lead.shudderY;
    out.centerZ = cz + fwdZ * lead.shudderAlong;
    out.fwdX = fwdX;
    out.fwdZ = fwdZ;
    out.sideX = -fwdZ;
    out.sideZ = fwdX;
    out.yaw = yaw;
    out.pitchRad = pitchRad + lead.shudderPitchRad;
    out.rollRad = sway + lead.shudderRollRad;
    out.poleYawOffset = 0;
    out.polePitchRad = STREETCAR_POLE_BASE_PITCH;
    out.poleWireQ = qTrailer;
    out.doorOpen = lead.doorOpen;
    out.speedMps = lead.speedMps;
    out.speedNorm = lead.speedNorm;
    out.maxCurvature = Math.max(
      Math.abs(out.rearBogie.curvature),
      Math.abs(out.frontBogie.curvature)
    );
    out.shudderY = lead.shudderY;
    out.shudderAlong = lead.shudderAlong;
    out.shudderPitchRad = lead.shudderPitchRad;
    out.shudderRollRad = lead.shudderRollRad;
    out.atStopIdx = lead.atStopIdx;
    out.destLabel = lead.destLabel;
    out.hasTrailer = false;
    out.isTrailer = true;
    return out;
  }

  function getFirstCarIdAtTime(
    track: StreetcarTrackData | StreetcarRouteData,
    elapsed: number,
    qTarget: number
  ): number {
    // Binary search stop schedule for time tQ when a car reaches qTarget, then invert tCar
    const stops = track.stops;
    let tQ = 0;
    if (qTarget <= stops[0].q) tQ = stops[0].arriveT;
    else if (qTarget >= stops[stops.length - 1].q) tQ = stops[stops.length - 1].departT;
    else {
      for (let i = 0; i < stops.length - 1; i++) {
        if (qTarget >= stops[i].q && qTarget <= stops[i + 1].q) {
          const frac = (qTarget - stops[i].q) / Math.max(1e-4, stops[i + 1].q - stops[i].q);
          tQ = THREE.MathUtils.lerp(stops[i].departT, stops[i + 1].arriveT, frac);
          break;
        }
      }
    }
    const headway = 'headway' in track ? track.headway : track.tracks[0].headway;
    const carCount = 'carCount' in track ? track.carCount : track.tracks[0].carCount;
    const rawId = Math.round((elapsed + track.phaseOffset - tQ) / headway);
    return ((rawId % carCount) + carCount) % carCount;
  }

  function isPointNearTrack(wx: number, wz: number, pad = 2.6): boolean {
    const bx = Math.round(wx / GRID_STEP);
    const bz = Math.round(wz / GRID_STEP);
    const nearRoutes = getRoutesNearBlock(bx, bz);
    for (let r = 0; r < nearRoutes.length; r++) {
      const tracks = nearRoutes[r].tracks;
      for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
        const segs = tracks[tIdx].segments;
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          if (s.type === 'line') {
            const dx = s.x1 - s.x0;
            const dz = s.z1 - s.z0;
            const lSq = dx * dx + dz * dz;
            const t = lSq > 1e-6 ? THREE.MathUtils.clamp(((wx - s.x0) * dx + (wz - s.z0) * dz) / lSq, 0, 1) : 0;
            const px = s.x0 + t * dx;
            const pz = s.z0 + t * dz;
            if (Math.hypot(wx - px, wz - pz) <= pad) return true;
          } else {
            const d = Math.abs(Math.hypot(wx - s.cx, wz - s.cz) - s.radius);
            if (d <= pad) {
              const ang = Math.atan2(wz - s.cz, wx - s.cx);
              let rel = ang - s.startAngle;
              if (s.sweepAngle >= 0) {
                while (rel < -0.15) rel += Math.PI * 2;
                while (rel > Math.PI * 2 - 0.15) rel -= Math.PI * 2;
                if (rel >= -0.15 && rel <= s.sweepAngle + 0.15) return true;
              } else {
                while (rel > 0.15) rel -= Math.PI * 2;
                while (rel < -Math.PI * 2 + 0.15) rel += Math.PI * 2;
                if (rel <= 0.15 && rel >= s.sweepAngle - 0.15) return true;
              }
            }
          }
        }
      }
    }
    return false;
  }

  function isPointInStreetcarClearance(wx: number, wz: number, extraPad = 0.65): boolean {
    const bx = Math.round(wx / GRID_STEP);
    const bz = Math.round(wz / GRID_STEP);
    const nearRoutes = getRoutesNearBlock(bx, bz);
    for (let r = 0; r < nearRoutes.length; r++) {
      const tracks = nearRoutes[r].tracks;
      for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
        const segs = tracks[tIdx].segments;
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          if (s.type === 'line') {
            const dx = s.x1 - s.x0;
            const dz = s.z1 - s.z0;
            const lSq = dx * dx + dz * dz;
            const t =
              lSq > 1e-6
                ? THREE.MathUtils.clamp(((wx - s.x0) * dx + (wz - s.z0) * dz) / lSq, 0, 1)
                : 0;
            const px = s.x0 + t * dx;
            const pz = s.z0 + t * dz;
            if (Math.hypot(wx - px, wz - pz) <= STREETCAR_CAR_HALF_WIDTH + extraPad) return true;
          } else {
            const rad = Math.hypot(wx - s.cx, wz - s.cz);
            const chordRad = Math.sqrt(
              Math.max(1.0, s.radius * s.radius - STREETCAR_BOGIE_HALF_BASE * STREETCAR_BOGIE_HALF_BASE)
            );
            const innerReach = s.radius - chordRad + STREETCAR_CAR_HALF_WIDTH + extraPad;
            const outerReach =
              Math.hypot(chordRad + STREETCAR_CAR_HALF_WIDTH, STREETCAR_CAR_HALF_LEN - 0.9) -
              s.radius +
              extraPad;
            if (rad >= s.radius - innerReach && rad <= s.radius + outerReach) {
              const ang = Math.atan2(wz - s.cz, wx - s.cx);
              let rel = ang - s.startAngle;
              if (s.sweepAngle >= 0) {
                while (rel < -0.22) rel += Math.PI * 2;
                while (rel > Math.PI * 2 - 0.22) rel -= Math.PI * 2;
                if (rel >= -0.22 && rel <= s.sweepAngle + 0.22) return true;
              } else {
                while (rel > 0.22) rel -= Math.PI * 2;
                while (rel < -Math.PI * 2 + 0.22) rel += Math.PI * 2;
                if (rel <= 0.22 && rel >= s.sweepAngle - 0.22) return true;
              }
            }
          }
        }
      }
    }
    return false;
  }

  function getBuildingWallAnchor(
    bx: number,
    bz: number,
    originX: number,
    originZ: number,
    dirX: number,
    dirZ: number
  ): WallAnchorPoint | null {
    const kind: CityBlockKind = classifyBlockKind(seed, bx, bz);
    if (
      kind === 'ocean' ||
      kind === 'garden' ||
      kind === 'plaza' ||
      kind === 'green_yard' ||
      kind === 'industrial' ||
      kind === 'industrial_yard'
    ) {
      return null;
    }

    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;
    const ox = originX - cx;
    const oz = originZ - cz;

    interface BoxSpec {
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
      minHeight: number;
      skipDoorAxis?: 'z+' | 'allSides';
    }
    const boxes: BoxSpec[] = [];

    if (kind === 'union') {
      boxes.push({ minX: -26.5, maxX: 26.5, minZ: -26.5, maxZ: 26.5, minHeight: 16, skipDoorAxis: 'allSides' });
    } else if (kind === 'botanical') {
      const minX = bx === 2 ? -19.0 : -28.4;
      const maxX = bx === 2 ? 28.4 : 19.0;
      const minZ = bz === -3 ? -19.0 : -35.0;
      const maxZ = bz === -3 ? 35.0 : 19.0;
      boxes.push({ minX, maxX, minZ, maxZ, minHeight: 16, skipDoorAxis: 'allSides' });
    } else if (kind === 'empire') {
      boxes.push({ minX: -18.0, maxX: 18.0, minZ: -18.0, maxZ: 18.0, minHeight: 19.0, skipDoorAxis: 'allSides' });
    } else if (kind === 'hotel') {
      const rotSteps = getHotelRotSteps(seed, bx, bz);
      const hw = rotSteps % 2 === 0 ? 19.0 : 18.0;
      const hd = rotSteps % 2 === 0 ? 18.0 : 19.0;
      boxes.push({ minX: -hw, maxX: hw, minZ: -hd, maxZ: hd, minHeight: 7.6 });
    } else if (kind === 'waterfront') {
      if (bx === 0) {
        boxes.push({ minX: -27.0, maxX: 4.0, minZ: -8.0, maxZ: 16.0, minHeight: 13.0 });
      } else {
        boxes.push(
          { minX: -26.5, maxX: -3.5, minZ: -5.5, maxZ: 18.5, minHeight: 10.0 },
          { minX: 3.5, maxX: 24.5, minZ: -3.5, maxZ: 18.5, minHeight: 10.0 }
        );
      }
    } else if (kind === 'storefront' || kind === 'brownstone') {
      const hasSubway = bx % 2 === 0 && bz % 2 === 0;
      const rotSteps = getLowriseRotSteps(seed, bx, bz);
      const minHeight = kind === 'brownstone' ? 9.5 : 7.4;
      if (rotSteps % 2 === 0) {
        boxes.push(
          { minX: -21.6, maxX: hasSubway ? 0.0 : 21.6, minZ: -19.0, maxZ: -5.8, minHeight },
          { minX: -21.6, maxX: 21.6, minZ: 5.8, maxZ: 19.0, minHeight }
        );
      } else {
        boxes.push(
          { minX: -19.0, maxX: -5.8, minZ: -21.6, maxZ: 21.6, minHeight },
          { minX: 5.8, maxX: 19.0, minZ: -21.6, maxZ: 21.6, minHeight }
        );
      }
    } else {
      // 'district': matches district.ts subOffsets & hasSubway = (bx%2===0 && bz%2===0)
      const hasSubway = bx % 2 === 0 && bz % 2 === 0;
      const raw = [
        { x: -11, z: -10, w: 18, d: 18 },
        ...(hasSubway ? [] : [{ x: 11, z: -10, w: 17, d: 19 }]),
        { x: -10, z: 11, w: 19, d: 16 },
        { x: 11, z: 11, w: 17, d: 17 },
      ];
      for (const b of raw) {
        boxes.push({
          minX: b.x - b.w * 0.5,
          maxX: b.x + b.w * 0.5,
          minZ: b.z - b.d * 0.5,
          maxZ: b.z + b.d * 0.5,
          minHeight: 16,
        });
      }
    }

    let bestT = Infinity;
    let bestAnchor: WallAnchorPoint | null = null;

    for (const box of boxes) {
      if (box.minHeight < 7.2) continue;
      // Ray-AABB slab intersection in XZ for ray (ox, oz) + t * (dirX, dirZ)
      const MIN_RAY_DIST = 3.0;
      let tMin = MIN_RAY_DIST;
      let tMax = 21.5;
      let hitNx = 0;
      let hitNz = 0;

      if (Math.abs(dirX) > 1e-5) {
        const invX = 1 / dirX;
        const tx1 = (box.minX - ox) * invX;
        const tx2 = (box.maxX - ox) * invX;
        const tEnterX = Math.min(tx1, tx2);
        const tExitX = Math.max(tx1, tx2);
        if (tEnterX > tMin) {
          tMin = tEnterX;
          hitNx = dirX > 0 ? -1 : 1;
          hitNz = 0;
        }
        tMax = Math.min(tMax, tExitX);
      } else if (ox < box.minX || ox > box.maxX) {
        continue;
      }

      if (Math.abs(dirZ) > 1e-5) {
        const invZ = 1 / dirZ;
        const tz1 = (box.minZ - oz) * invZ;
        const tz2 = (box.maxZ - oz) * invZ;
        const tEnterZ = Math.min(tz1, tz2);
        const tExitZ = Math.max(tz1, tz2);
        if (tEnterZ > tMin) {
          tMin = tEnterZ;
          hitNx = 0;
          hitNz = dirZ > 0 ? -1 : 1;
        }
        tMax = Math.min(tMax, tExitZ);
      } else if (oz < box.minZ || oz > box.maxZ) {
        continue;
      }

      if (tMin > tMax || tMin < MIN_RAY_DIST || tMin > 21.5 || (hitNx === 0 && hitNz === 0)) continue;
      const hx = ox + dirX * tMin;
      const hz = oz + dirZ * tMin;
      if (box.skipDoorAxis === 'allSides' && (Math.abs(hx) < 7.2 || Math.abs(hz) < 7.2)) {
        continue;
      }
      // Keep well inside facade edge and clear of corner pilasters
      if (hitNx !== 0 && (hz < box.minZ + 1.2 || hz > box.maxZ - 1.2)) continue;
      if (hitNz !== 0 && (hx < box.minX + 1.2 || hx > box.maxX - 1.2)) continue;

      if (tMin < bestT) {
        bestT = tMin;
        bestAnchor = {
          x: cx + hx + hitNx * 0.04,
          y: 6.80,
          z: cz + hz + hitNz * 0.04,
          nx: hitNx,
          nz: hitNz,
        };
      }
    }

    return bestAnchor;
  }

  return {
    seed,
    getRouteLabel,
    getRoute,
    getRoutesNearBlock,
    evalTrackPoint,
    evalStreetcarById,
    evalStreetcarTrailerById,
    getFirstCarIdAtTime,
    setTrafficFocus,
    advanceTraffic,
    getMaxTrafficDelay,
    isPointNearTrack,
    isPointInStreetcarClearance,
    getBuildingWallAnchor,
  };
}
