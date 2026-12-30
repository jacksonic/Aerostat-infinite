import * as THREE from 'three';
import {
  COUNTRY_WILDERNESS_BLOCKS,
  DOWNTOWN_RADIUS_BLOCKS,
  GRID_STEP,
  MIDTOWN_RADIUS_BLOCKS,
  MOUNTAIN_START_RADIUS,
  STREET_WIDTH,
  WATERFRONT_BZ,
  getMountainBoundaryRadiusM,
  isGreenLineSubwayBlock,
} from './shared';

/**
 * Metropolis West River Network ("Metropolis River" / "West Canal & Three Alpine Forks").
 *
 * Single deterministic source of truth for:
 * - Downtown 2-block-wide Art Deco Stone Canal along bx ∈ {-8, -7} (x = -525 m, bz ∈ [-18, +1]),
 *   opening cleanly into the harbor ocean at bz = 1 (WATER_LEVEL_Y = -2.20 m), completely clear
 *   of Union West Terminal, Chatsworth Complex, Yellow Monorail Harbor Loop, Titanic Pier,
 *   all Blue Line stations, and all downtown streetcar home routes (sx = -7 is a buffer street!).
 * - Midtown 2-block-wide naturally zigzagging river (bz ∈ [-39, -19]), weaving between
 *   bx ∈ [-11, -6] completely clear of every Blue Line & Red Line station.
 * - Country 2-block-wide naturally zigzagging river (bz ∈ [-52, -40]) up to Country Confluence #1
 *   at (-910, -3640) (bx = -13, bz = -52).
 * - East-Central Fork winding from Country Confluence #1 into Scrub/Wilderness Confluence #2
 *   at (-1190, -5040) (bx = -17, bz = -72).
 * - Three Alpine Tributaries rising from mountain waterfalls & whitewater rapids:
 *   1. West Fork ("Cascade Gorge"): NW from Country Confluence #1 to mountain foot ~(-3080, -6460).
 *   2. Center Fork ("Granite Falls"): NNW from Scrub Confluence #2 to mountain foot ~(-1680, -6790).
 *   3. East Fork ("Silverhead Falls"): NNE from Scrub Confluence #2 to mountain foot ~(-640, -6965),
 *      safely west of the Ski Chalet (-276) and Silver Zephyr (-105).
 */

export const RIVER_WATER_BASE_Y = -2.2; // Exact match with ocean WATER_LEVEL_Y
export const RIVER_CANAL_CENTER_X = -525.0; // Midpoint between bx = -8 (-560) and bx = -7 (-490)
export const RIVER_CANAL_WEST_BX = -8;
export const RIVER_CANAL_EAST_BX = -7;
export const RIVER_CANAL_NORTH_BZ = -18;
export const RIVER_CANAL_NORTH_Z = (RIVER_CANAL_NORTH_BZ - 0.5) * GRID_STEP; // -1295.0
export const RIVER_CANAL_WATER_HALF_W = 50.0; // 100m wide stone canal water channel (leaves 14m promenade+road each bank)
export const RIVER_CANAL_PROMENADE_Y = -1.15;

/**
 * Green Line under-river cast-iron tube vertical curve parameters:
 * - Standard station/tunnel ceiling underside = -1.10m, ballast bottom = -7.55m, train roof = -2.86m.
 * - River tube curves smoothly down by -3.00m so at bottom of dip:
 *   - Ballast bottom (-10.55m) clears Red Line lower roof top (-10.75m) at (-8, -8) by +0.20m.
 *   - Tube roof top (-5.26m) stays buried below deepest canal & natural riverbed (-5.05m).
 *   - Tube ceiling underside (-5.60m) clears train roof (-5.86m) by +0.26m.
 */
export const RIVER_TUNNEL_DIP_Y = -3.0;
export const RIVER_TUNNEL_RAMP_LEN = 34.0;
export const RIVER_TUNNEL_BASE_CEIL_Y = -2.6;
export const RIVER_TUNNEL_PORTAL_CEIL_Y = -1.1;

export interface GreenRiverTunnelSpan {
  bz: number;
  minBx: number;
  maxBx: number;
  dipMinX: number;
  dipMaxX: number;
  rampLen: number;
  westStationBx: number;
  eastStationBx: number;
}

export interface GreenRiverTunnelDipSample {
  dipY: number;
  slopeX: number;
  ceilY: number;
  inRiverTube: boolean;
  distFromPortal: number;
}

export type RiverBranchId = 'main' | 'east_central' | 'trib_west' | 'trib_center' | 'trib_east';

export type RiverBridgeStyle =
  | 'art_deco_canal'
  | 'tied_arch'
  | 'beaux_arts'
  | 'country_stone'
  | 'country_truss'
  | 'country_wood'
  | 'country_wood_covered';

export interface RiverSegment {
  branchId: RiverBranchId;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  dx: number;
  dz: number;
  len: number;
  invLenSq: number;
  /** Downstream unit flow vector (pointing toward ocean / +Z). */
  flowX: number;
  flowZ: number;
  halfW0: number;
  halfW1: number;
  bankW0: number;
  bankW1: number;
  rapids0: number;
  rapids1: number;
  isCanal: boolean;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface RiverWaterfallSpec {
  id: 'trib_west' | 'trib_center' | 'trib_east';
  name: string;
  /** Direction angle from Union Station (theta = atan2(-wz, wx)). */
  theta: number;
  /** Mountain foot world coordinates (at exact jagged mountain boundary). */
  footX: number;
  footZ: number;
  /** Upper source point high up on the alpine ridge (dr ~ +500m into massif). */
  topX: number;
  topZ: number;
  /** Downstream unit vector from mountain top to foot. */
  downX: number;
  downZ: number;
  /** Gorge / cascade half-width in meters. */
  cascadeHalfW: number;
  /** Total length along the mountain slope from top to foot (m). */
  slopeLen: number;
  /** Number of major waterfall cliff tiers along the chute. */
  tierCount: number;
}

export interface RiverFieldSample {
  inInfluence: boolean;
  inWater: boolean;
  distFromCenter: number;
  /** Signed lateral coordinate (- = west/left bank looking downstream, + = east/right bank). */
  signedLateral: number;
  halfWidth: number;
  bankWidth: number;
  waterY: number;
  bedY: number;
  flowX: number;
  flowZ: number;
  isCanal: boolean;
  rapids: number;
  branchId: RiverBranchId;
}

export interface RiverBridgeJunction {
  /** Centerline coordinate of the intersecting street along the bridge axis (worldX for EW bridge, worldZ for NS bridge). */
  alongCenter: number;
  /** Which side of the bridge the intersecting street enters from (-1 = North/-Z or West/-X, +1 = South/+Z or East/+X). */
  side: -1 | 1;
  /** Smooth lateral approach ramp length outward from the bridge roadway edge (0 = flush roadway mouth only, no ramp needed). */
  rampLen: number;
  /** Roadway half-width of the intersecting street (6.0m). */
  roadHalfW: number;
  /** Outer sidewalk half-width of the intersecting street (8.4m in city, 7.4m in country). */
  totalHalfW: number;
}

export interface RiverBridgeSpan {
  axis: 'EW' | 'NS';
  /** Street index (sz for EW bridge, sx for NS bridge). */
  streetIdx: number;
  /** Centerline coordinate on the perpendicular axis (worldZ for EW, worldX for NS). */
  centerPerp: number;
  /** Span start/end along the bridge roadway (worldX for EW, worldZ for NS). */
  spanMin: number;
  spanMax: number;
  /** Water channel bounds under the bridge (for piers & arch springing). */
  waterMin: number;
  waterMax: number;
  /** Chasm bounds where protective guard rails & superstructures are permitted (never blocking land sidewalks!). */
  guardMin: number;
  guardMax: number;
  /** Gradual approach ramp length (m) at each end for smooth streetcar & vehicle grades. */
  rampLen: number;
  /** World-coordinate [min, max] clearance cutouts along the North/West (-perp) side for open streets & turning tracks. */
  openMinusGaps: Array<[number, number]>;
  /** World-coordinate [min, max] clearance cutouts along the South/East (+perp) side for open streets & turning tracks. */
  openPlusGaps: Array<[number, number]>;
  /** Open cross-street junctions along the bridge with flush roadway mouths and smooth lateral approach ramps. */
  junctions: RiverBridgeJunction[];
  /** Base abutment elevation at spanMin and spanMax. */
  baseYMin: number;
  baseYMax: number;
  /** Peak arch rise above linear abutment interpolation at mid-span (m). */
  archRise: number;
  /** Roadway half-width (6.0m). */
  roadHalfW: number;
  /** Outer sidewalk half-width (8.4m in city, 7.4m in country). */
  totalHalfW: number;
  style: RiverBridgeStyle;
  isCanal: boolean;
}

export interface RiverBridgeDeckEval {
  onBridge: boolean;
  onRoadway: boolean;
  onSidewalk: boolean;
  deckY: number;
  slopeX: number;
  slopeZ: number;
  bridge: RiverBridgeSpan | null;
}

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Catmull-Rom spline interpolation for natural river bends and meanders.
 */
function samplePolylineCatmullRom(
  pts: ReadonlyArray<readonly [number, number, number, number, number]>, // [x, z, halfW, bankW, rapids]
  substepsPerSpan: number
): Array<{ x: number; z: number; halfW: number; bankW: number; rapids: number }> {
  const out: Array<{ x: number; z: number; halfW: number; bankW: number; rapids: number }> = [];
  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n - 1, i + 2)];
    const steps = i === n - 2 ? substepsPerSpan : substepsPerSpan;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (v0: number, v1: number, v2: number, v3: number) =>
        0.5 *
        (2 * v1 +
          (-v0 + v2) * t +
          (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 +
          (-v0 + 3 * v1 - 3 * v2 + v3) * t3);
      out.push({
        x: cr(p0[0], p1[0], p2[0], p3[0]),
        z: cr(p0[1], p1[1], p2[1], p3[1]),
        halfW: THREE.MathUtils.lerp(p1[2], p2[2], t),
        bankW: THREE.MathUtils.lerp(p1[3], p2[3], t),
        rapids: THREE.MathUtils.lerp(p1[4], p2[4], t),
      });
    }
  }
  const last = pts[n - 1];
  out.push({ x: last[0], z: last[1], halfW: last[2], bankW: last[3], rapids: last[4] });
  return out;
}

// Snap a mountain foot coordinate cleanly onto the jagged mountain boundary contour (dr = -18m)
function resolveMountainFootPoint(approxX: number, approxZ: number): { x: number; z: number; theta: number } {
  const theta = Math.atan2(-approxZ, approxX);
  const rBound = getMountainBoundaryRadiusM(
    MOUNTAIN_START_RADIUS * Math.cos(theta),
    -MOUNTAIN_START_RADIUS * Math.sin(theta)
  );
  const rFoot = rBound - 18.0;
  return {
    x: rFoot * Math.cos(theta),
    z: -rFoot * Math.sin(theta),
    theta,
  };
}

function buildWaterfallSpec(
  id: 'trib_west' | 'trib_center' | 'trib_east',
  name: string,
  foot: { x: number; z: number; theta: number },
  slopeLen: number,
  cascadeHalfW: number,
  tierCount: number
): RiverWaterfallSpec {
  const ux = Math.cos(foot.theta);
  const uz = -Math.sin(foot.theta);
  const topX = foot.x + ux * slopeLen;
  const topZ = foot.z + uz * slopeLen;
  return {
    id,
    name,
    theta: foot.theta,
    footX: foot.x,
    footZ: foot.z,
    topX,
    topZ,
    downX: -ux,
    downZ: -uz,
    cascadeHalfW,
    slopeLen,
    tierCount,
  };
}

// Confluence anchor coordinates (Country zone & Scrub zone)
export const COUNTRY_CONFLUENCE_X = -910.0; // bx = -13
export const COUNTRY_CONFLUENCE_Z = -3640.0; // bz = -52 (r = 53.6 blocks -> Country Zone)
export const SCRUB_CONFLUENCE_X = -1190.0; // bx = -17
export const SCRUB_CONFLUENCE_Z = -5040.0; // bz = -72 (r = 74.0 blocks -> Scrub/Wilderness Zone)

const RIVER_WATERFALL_SPECS_LIST: RiverWaterfallSpec[] = [];
const ALL_RIVER_SEGMENTS: RiverSegment[] = [];

// Spatial Z-band index (200m buckets) for O(1) river field queries on any world coordinate
const Z_BUCKET_SIZE = 200.0;
const Z_BUCKET_MIN = -7400.0;
const Z_BUCKET_MAX = 400.0;
const Z_BUCKET_COUNT = Math.ceil((Z_BUCKET_MAX - Z_BUCKET_MIN) / Z_BUCKET_SIZE);
const SEGMENTS_BY_Z_BUCKET: RiverSegment[][] = Array.from({ length: Z_BUCKET_COUNT }, () => []);

// Global bounding box for ultra-fast rejection of points east of the river or south of ocean
let RIVER_GLOBAL_MIN_X = Infinity;
let RIVER_GLOBAL_MAX_X = -Infinity;
let RIVER_GLOBAL_MIN_Z = Infinity;
let RIVER_GLOBAL_MAX_Z = -Infinity;

const RIVER_BLOCK_KEYS = new Set<string>();
const RIVER_CANAL_KEYS = new Set<string>();
const RIVER_ROW_BOUNDS = new Map<number, { minBx: number; maxBx: number }>();
const GREEN_RIVER_SPANS_BY_BZ = new Map<number, GreenRiverTunnelSpan>();
const EW_BRIDGES_BY_SZ = new Map<number, RiverBridgeSpan[]>();
const NS_BRIDGES_BY_SX = new Map<number, RiverBridgeSpan[]>();
const OWNED_BRIDGES_BY_BLOCK = new Map<string, RiverBridgeSpan[]>();
const EW_BRIDGE_BLOCK_KEYS = new Set<string>();
const NS_BRIDGE_BLOCK_KEYS = new Set<string>();
const BLOCKED_NS_STREETS = new Set<string>();

let _riverNetworkInitialized = false;

function pushPolylineSegments(
  branchId: RiverBranchId,
  pts: ReadonlyArray<{ x: number; z: number; halfW: number; bankW: number; rapids: number }>,
  isCanal: boolean
): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-4) continue;
    const len = Math.sqrt(lenSq);
    const pad = Math.max(a.halfW + a.bankW, b.halfW + b.bankW) + 4.0;
    ALL_RIVER_SEGMENTS.push({
      branchId,
      x0: a.x,
      z0: a.z,
      x1: b.x,
      z1: b.z,
      dx,
      dz,
      len,
      invLenSq: 1.0 / lenSq,
      flowX: dx / len,
      flowZ: dz / len,
      halfW0: a.halfW,
      halfW1: b.halfW,
      bankW0: a.bankW,
      bankW1: b.bankW,
      rapids0: a.rapids,
      rapids1: b.rapids,
      isCanal,
      minX: Math.min(a.x, b.x) - pad,
      maxX: Math.max(a.x, b.x) + pad,
      minZ: Math.min(a.z, b.z) - pad,
      maxZ: Math.max(a.z, b.z) + pad,
    });
  }
}

function registerRiverBlock(bx: number, bz: number, isCanal = false): void {
  const key = `${bx},${bz}`;
  RIVER_BLOCK_KEYS.add(key);
  if (isCanal) {
    RIVER_CANAL_KEYS.add(key);
  }
  const existing = RIVER_ROW_BOUNDS.get(bz);
  if (!existing) {
    RIVER_ROW_BOUNDS.set(bz, { minBx: bx, maxBx: bx });
  } else {
    if (bx < existing.minBx) existing.minBx = bx;
    if (bx > existing.maxBx) existing.maxBx = bx;
  }
}

function pickBridgeStyle(
  isCanal: boolean,
  midX: number,
  midZ: number,
  idx: number,
  rusticOrdinal = 0
): RiverBridgeStyle {
  if (isCanal) return 'art_deco_canal';
  const rBlocks = Math.hypot(midX, midZ) / GRID_STEP;
  if (rBlocks <= MIDTOWN_RADIUS_BLOCKS + 0.5) {
    return Math.abs(idx) % 2 === 0 ? 'tied_arch' : 'beaux_arts';
  }
  // Country & farm-scrub areas: farm rustic wood bridges, with exactly 10% covered bridges
  return rusticOrdinal % 10 === 3 ? 'country_wood_covered' : 'country_wood';
}

function ensureRiverNetworkInit(): void {
  if (_riverNetworkInitialized) return;
  _riverNetworkInitialized = true;

  const westFoot = resolveMountainFootPoint(-3080, -6460);
  const centerFoot = resolveMountainFootPoint(-1680, -6790);
  const eastFoot = resolveMountainFootPoint(-640, -6965);

  RIVER_WATERFALL_SPECS_LIST.push(
    buildWaterfallSpec('trib_west', 'Cascade Gorge Falls', westFoot, 520, 14.5, 4),
    buildWaterfallSpec('trib_center', 'Granite Falls', centerFoot, 540, 13.5, 4),
    buildWaterfallSpec('trib_east', 'Silverhead Falls', eastFoot, 500, 13.0, 3)
  );

  // Control points ordered from UPSTREAM (north) to DOWNSTREAM (south) so flow vector points downstream (+Z)
  const mainCanalPts: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [RIVER_CANAL_CENTER_X, RIVER_CANAL_NORTH_Z, RIVER_CANAL_WATER_HALF_W, 9.0, 0.0],
    [RIVER_CANAL_CENTER_X, -910.0, RIVER_CANAL_WATER_HALF_W, 9.0, 0.0],
    [RIVER_CANAL_CENTER_X, -420.0, RIVER_CANAL_WATER_HALF_W, 9.0, 0.0],
    [RIVER_CANAL_CENTER_X, 0.0, RIVER_CANAL_WATER_HALF_W, 9.0, 0.0],
    [RIVER_CANAL_CENTER_X, 112.0, RIVER_CANAL_WATER_HALF_W + 4.0, 9.0, 0.0],
  ];

  // Midtown & Country 2-block-wide natural zigzagging river (100% clear of all Blue Line & Red Line stations!)
  const mainMeanderCtrl: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [COUNTRY_CONFLUENCE_X, COUNTRY_CONFLUENCE_Z, 44.0, 20.0, 0.28], // bz = -52 Country Confluence #1
    [-670.0, -3360.0, 45.0, 19.0, 0.22], // bz = -48 zigzag East
    [-860.0, -3045.0, 46.0, 18.0, 0.18], // bz = -43.5 zigzag West
    [-560.0, -2765.0, 47.0, 17.0, 0.14], // bz = -39.5 Midtown/Country border
    [-525.0, -2625.0, 47.0, 16.0, 0.10], // bz = -37.5 between (-10,-38) and (-4,-38)
    [-735.0, -2380.0, 47.0, 16.0, 0.08], // bz = -34 zigzag West
    [-525.0, -2100.0, 47.0, 15.0, 0.06], // bz = -30 zigzag East
    [-665.0, -1820.0, 48.0, 15.0, 0.05], // bz = -26 zigzag West
    [-455.0, -1540.0, 48.0, 15.0, 0.04], // bz = -22 zigzag East
    [RIVER_CANAL_CENTER_X, RIVER_CANAL_NORTH_Z, RIVER_CANAL_WATER_HALF_W, 12.0, 0.02], // bz = -18.5 enters Downtown Canal!
  ];

  // East-Central Fork: Scrub Confluence #2 -> Country Confluence #1
  const eastCentralCtrl: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [SCRUB_CONFLUENCE_X, SCRUB_CONFLUENCE_Z, 30.0, 24.0, 0.52],
    [-980.0, -4655.0, 32.0, 23.0, 0.44],
    [-1120.0, -4270.0, 34.0, 22.0, 0.36],
    [-920.0, -3920.0, 37.0, 22.0, 0.32],
    [COUNTRY_CONFLUENCE_X, COUNTRY_CONFLUENCE_Z, 41.0, 22.0, 0.28],
  ];

  // Tributary 1 (West Fork - Cascade Gorge): Mountain Foot -> Country Confluence #1
  const tribWestCtrl: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [westFoot.x, westFoot.z, 16.5, 22.0, 1.0],
    [westFoot.x + 280, westFoot.z + 420, 18.0, 22.0, 0.88],
    [-2480.0, -5620.0, 20.0, 23.0, 0.78],
    [-2120.0, -5140.0, 21.5, 23.0, 0.68],
    [-1680.0, -4720.0, 23.0, 24.0, 0.58],
    [-1420.0, -4240.0, 24.5, 24.0, 0.48],
    [-1130.0, -3900.0, 26.0, 23.0, 0.38],
    [COUNTRY_CONFLUENCE_X, COUNTRY_CONFLUENCE_Z, 28.0, 22.0, 0.30],
  ];

  // Tributary 2 (Center Fork - Granite Falls): Mountain Foot -> Scrub Confluence #2
  const tribCenterCtrl: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [centerFoot.x, centerFoot.z, 15.5, 22.0, 1.0],
    [centerFoot.x + 60, centerFoot.z + 360, 17.0, 22.0, 0.90],
    [-1480.0, -6160.0, 18.5, 23.0, 0.78],
    [-1560.0, -5680.0, 20.0, 23.0, 0.68],
    [-1310.0, -5340.0, 22.0, 24.0, 0.58],
    [SCRUB_CONFLUENCE_X, SCRUB_CONFLUENCE_Z, 24.0, 24.0, 0.52],
  ];

  // Tributary 3 (East Fork - Silverhead Falls): Mountain Foot -> Scrub Confluence #2
  const tribEastCtrl: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [eastFoot.x, eastFoot.z, 15.0, 22.0, 1.0],
    [eastFoot.x - 90, eastFoot.z + 360, 16.5, 22.0, 0.88],
    [-860.0, -6220.0, 18.0, 23.0, 0.76],
    [-780.0, -5760.0, 19.5, 23.0, 0.66],
    [-1030.0, -5360.0, 21.5, 24.0, 0.58],
    [SCRUB_CONFLUENCE_X, SCRUB_CONFLUENCE_Z, 24.0, 24.0, 0.52],
  ];

  pushPolylineSegments(
    'main',
    mainCanalPts.map(([x, z, halfW, bankW, rapids]) => ({ x, z, halfW, bankW, rapids })),
    true
  );
  pushPolylineSegments('main', samplePolylineCatmullRom(mainMeanderCtrl, 6), false);
  pushPolylineSegments('east_central', samplePolylineCatmullRom(eastCentralCtrl, 5), false);
  pushPolylineSegments('trib_west', samplePolylineCatmullRom(tribWestCtrl, 5), false);
  pushPolylineSegments('trib_center', samplePolylineCatmullRom(tribCenterCtrl, 5), false);
  pushPolylineSegments('trib_east', samplePolylineCatmullRom(tribEastCtrl, 5), false);

  for (let i = 0; i < ALL_RIVER_SEGMENTS.length; i++) {
    const seg = ALL_RIVER_SEGMENTS[i];
    if (seg.minX < RIVER_GLOBAL_MIN_X) RIVER_GLOBAL_MIN_X = seg.minX;
    if (seg.maxX > RIVER_GLOBAL_MAX_X) RIVER_GLOBAL_MAX_X = seg.maxX;
    if (seg.minZ < RIVER_GLOBAL_MIN_Z) RIVER_GLOBAL_MIN_Z = seg.minZ;
    if (seg.maxZ > RIVER_GLOBAL_MAX_Z) RIVER_GLOBAL_MAX_Z = seg.maxZ;
    const b0 = Math.max(0, Math.floor((seg.minZ - Z_BUCKET_MIN) / Z_BUCKET_SIZE));
    const b1 = Math.min(Z_BUCKET_COUNT - 1, Math.floor((seg.maxZ - Z_BUCKET_MIN) / Z_BUCKET_SIZE));
    for (let b = b0; b <= b1; b++) {
      SEGMENTS_BY_Z_BUCKET[b].push(seg);
    }
  }

  // 1. Downtown Canal: exact 2-block-wide straight column bx ∈ {-8, -7}, bz ∈ [-18, +1]
  for (let bz = WATERFRONT_BZ; bz >= RIVER_CANAL_NORTH_BZ; bz--) {
    registerRiverBlock(RIVER_CANAL_WEST_BX, bz, true);
    registerRiverBlock(RIVER_CANAL_EAST_BX, bz, true);
  }

  // Protected Blue Line station blocks that must never become river blocks
  const protectedBlueStations = new Set<string>([
    '-4,-6',
    '-6,-12',
    '-10,-18',
    '-12,-24',
    '-16,-30',
    '-16,-36',
    '-10,-38',
    '-4,-38',
  ]);

  // 2. Scan Midtown, Country & Scrub/Wilderness blocks touched by the meandering river & 3 tributaries
  const scanSample: RiverFieldSample = { ..._defaultSample };
  const midtownOffsets = [-24, 0, 24] as const;
  const outerOffsets = [-35, -24, -12, 0, 12, 24, 35] as const;
  for (let bz = RIVER_CANAL_NORTH_BZ - 1; bz >= -106; bz--) {
    const cz = bz * GRID_STEP;
    if (cz < RIVER_GLOBAL_MIN_Z - GRID_STEP) break;

    for (let bx = -54; bx <= -5; bx++) {
      if (bx >= -4) continue;
      if (protectedBlueStations.has(`${bx},${bz}`)) continue;
      if (bz === -29 && bx <= -29 && bx >= -34) continue;

      const cx = bx * GRID_STEP;
      if (cx < RIVER_GLOBAL_MIN_X - GRID_STEP || cx > RIVER_GLOBAL_MAX_X + GRID_STEP) continue;

      const isOuter = Math.hypot(bx, bz) > MIDTOWN_RADIUS_BLOCKS + 1.5;
      const offs = isOuter ? outerOffsets : midtownOffsets;
      const edgePad = isOuter ? 6.5 : 3.5;

      let touchesWater = false;
      for (let oi = 0; oi < offs.length; oi++) {
        const ox = offs[oi];
        for (let oj = 0; oj < offs.length; oj++) {
          const oz = offs[oj];
          const s = evalRiverFieldAtInternal(cx + ox, cz + oz, scanSample);
          if (s.inInfluence && s.distFromCenter - s.halfWidth <= edgePad) {
            touchesWater = true;
            break;
          }
        }
        if (touchesWater) break;
      }

      if (touchesWater) {
        const rBound = getMountainBoundaryRadiusM(cx, cz);
        if (Math.hypot(cx, cz) < rBound + 14.0) {
          registerRiverBlock(bx, bz, false);
        }
      }
    }
  }

  // 3. Precompute blocked longitudinal N-S streets and crossing N-S bridges FIRST
  // so E-W bridges know every open intersecting N-S street & T-junction!
  let rusticBridgeOrdinal = 0;
  for (let bz = WATERFRONT_BZ; bz >= -74; bz--) {
    const cz = bz * GRID_STEP;
    for (let sx = -52; sx <= -5; sx++) {
      const wx = (sx - 0.5) * GRID_STEP;
      if (Math.hypot(wx, cz) / GRID_STEP >= COUNTRY_WILDERNESS_BLOCKS) continue;

      const bothRiver = RIVER_BLOCK_KEYS.has(`${sx - 1},${bz}`) && RIVER_BLOCK_KEYS.has(`${sx},${bz}`);
      if (bothRiver) {
        const sMid = evalRiverFieldAtInternal(wx, cz, scanSample);
        if (!sMid.inInfluence || Math.abs(sMid.flowZ) > 0.52 || sMid.isCanal) {
          BLOCKED_NS_STREETS.add(`${sx},${bz}`);
          continue;
        }
      }
      let wetCount = 0;
      let avgAbsFlowZ = 0;
      for (let k = -3; k <= 3; k++) {
        const s = evalRiverFieldAtInternal(wx, cz + k * 9.0, scanSample);
        if (s.inInfluence && s.distFromCenter <= s.halfWidth + 5.5) {
          wetCount++;
          avgAbsFlowZ += Math.abs(s.flowZ);
        }
      }
      if (wetCount >= 3) {
        const meanFlowZ = avgAbsFlowZ / wetCount;
        if (meanFlowZ > 0.55) {
          BLOCKED_NS_STREETS.add(`${sx},${bz}`);
        } else {
          const z0 = cz - 35.0;
          const z1 = cz + 35.0;
          const rMid = Math.hypot(wx, cz) / GRID_STEP;
          const style = pickBridgeStyle(
            false,
            wx,
            cz,
            sx,
            rMid > MIDTOWN_RADIUS_BLOCKS + 0.5 ? rusticBridgeOrdinal++ : 0
          );
          const isRusticBridge =
            style === 'country_wood' || style === 'country_wood_covered';
          const span: RiverBridgeSpan = {
            axis: 'NS',
            streetIdx: sx,
            centerPerp: wx,
            spanMin: z0,
            spanMax: z1,
            waterMin: cz - 22.0,
            waterMax: cz + 22.0,
            guardMin: cz - 24.0,
            guardMax: cz + 24.0,
            rampLen: 26.0,
            openMinusGaps: [],
            openPlusGaps: [],
            junctions: [],
            baseYMin: 0,
            baseYMax: 0,
            archRise: rMid <= MIDTOWN_RADIUS_BLOCKS + 0.5 ? 1.25 : 1.15,
            roadHalfW: isRusticBridge ? 3.25 : STREET_WIDTH * 0.5,
            totalHalfW: isRusticBridge ? 3.6 : rMid <= MIDTOWN_RADIUS_BLOCKS + 0.5 ? 8.4 : 7.4,
            style,
            isCanal: false,
          };
          let list = NS_BRIDGES_BY_SX.get(sx);
          if (!list) {
            list = [];
            NS_BRIDGES_BY_SX.set(sx, list);
          }
          list.push(span);
          const owner = getRiverBridgeOwnerBlock(span);
          const ownerKey = `${owner.bx},${owner.bz}`;
          let owned = OWNED_BRIDGES_BY_BLOCK.get(ownerKey);
          if (!owned) {
            owned = [];
            OWNED_BRIDGES_BY_BLOCK.set(ownerKey, owned);
          }
          owned.push(span);
          NS_BRIDGE_BLOCK_KEYS.add(`${sx},${bz}`);
        }
      }
    }
  }

  // 4. Precompute all E-W road bridges across the river (from waterfront sz = 1 up to wilderness border r < 70)
  for (let sz = WATERFRONT_BZ; sz >= -74; sz--) {
    const wz = (sz - 0.5) * GRID_STEP;
    if (wz < RIVER_GLOBAL_MIN_Z) break;

    const xStart = Math.floor(RIVER_GLOBAL_MIN_X / GRID_STEP) * GRID_STEP - GRID_STEP;
    const xEnd = -350.0;
    let inWaterRun = false;
    let waterMinX = 0;
    let waterMaxX = 0;
    let runIsCanal = false;

    const commitEWBridge = (wMin: number, wMax: number, canal: boolean) => {
      const midX = (wMin + wMax) * 0.5;
      if (Math.hypot(midX, wz) / GRID_STEP >= COUNTRY_WILDERNESS_BLOCKS - 0.5) return;

      const rMid = Math.hypot(midX, wz) / GRID_STEP;
      const isCity = rMid <= MIDTOWN_RADIUS_BLOCKS + 0.5;

      let spanMin: number;
      let spanMax: number;
      let guardMin: number;
      let guardMax: number;

      if (canal) {
        // Canal roadway spans cleanly from outer avenue curb (-589) to outer avenue curb (-461),
        // while guard rails & pylons stay strictly over the canal chasm (-580.5 .. -469.5) so both
        // 8.5m N-S canal esplanade sidewalks remain 100% unobstructed!
        spanMin = RIVER_CANAL_CENTER_X - RIVER_CANAL_WATER_HALF_W - 14.0;
        spanMax = RIVER_CANAL_CENTER_X + RIVER_CANAL_WATER_HALF_W + 14.0;
        guardMin = RIVER_CANAL_CENTER_X - RIVER_CANAL_WATER_HALF_W - 5.5;
        guardMax = RIVER_CANAL_CENTER_X + RIVER_CANAL_WATER_HALF_W + 5.5;
      } else {
        // Extend landings strictly to the exact dry bank edge where riverbank carving returns to y = 0,
        // so zero abutments float over carved ditches while never overshooting past dry bank frontages.
        let dryW = wMin;
        while (dryW > wMin - 36.0) {
          const sf = evalRiverFieldAtInternal(dryW, wz, scanSample);
          if (!sf.inInfluence || sf.distFromCenter - sf.halfWidth >= sf.bankWidth - 0.35) break;
          dryW -= 1.0;
        }
        let dryE = wMax;
        while (dryE < wMax + 36.0) {
          const sf = evalRiverFieldAtInternal(dryE, wz, scanSample);
          if (!sf.inInfluence || sf.distFromCenter - sf.halfWidth >= sf.bankWidth - 0.35) break;
          dryE += 1.0;
        }
        spanMin = dryW - 2.0;
        spanMax = dryE + 2.0;

        // Guard rails ONLY span over the actual river chasm (wMin - 2.0 .. wMax + 2.0), never blocking
        // land-block sidewalks, house frontages, or intersecting bankside walkways!
        guardMin = Math.max(spanMin + 2.0, wMin - 2.0);
        guardMax = Math.min(spanMax - 2.0, wMax + 2.0);
      }

      // Record per-side clearance cutouts for any open N-S street (full intersection or T-junction)
      // within 14m of the span so NO side wall, guard rail, pylon, or truss post ever blocks turning streetcars or sidewalks!
      const openMinusGaps: Array<[number, number]> = []; // North (-Z) side
      const openPlusGaps: Array<[number, number]> = []; // South (+Z) side
      const gapSxMin = Math.floor((spanMin - 16.0) / GRID_STEP + 0.5);
      const gapSxMax = Math.ceil((spanMax + 16.0) / GRID_STEP + 0.5);
      for (let sx = gapSxMin; sx <= gapSxMax; sx++) {
        const sxX = (sx - 0.5) * GRID_STEP;
        if (sxX < spanMin - 14.5 || sxX > spanMax + 14.5) continue;
        const openN = !BLOCKED_NS_STREETS.has(`${sx},${sz - 1}`);
        const openS = !BLOCKED_NS_STREETS.has(`${sx},${sz}`);
        // ±13.5m around street centerline clears 12m road + 2.4m sidewalks + 10m streetcar curve sweep!
        if (openN) openMinusGaps.push([sxX - 13.5, sxX + 13.5]);
        if (openS) openPlusGaps.push([sxX - 13.5, sxX + 13.5]);
      }

      const spanLen = Math.max(24.0, spanMax - spanMin);
      const style = pickBridgeStyle(
        canal,
        midX,
        wz,
        sz,
        !canal && !isCity ? rusticBridgeOrdinal++ : 0
      );
      const isRusticBridge =
        style === 'country_wood' || style === 'country_wood_covered';
      // Gentle arch rise + long C2-smooth quintic ramps keep track grades <= ~4.0% and Midtown landing inclines tiny!
      const archRise = canal ? 1.30 : isCity ? 1.24 : 1.12;
      const rampLen = Math.min(spanLen * 0.48, spanLen >= 135.0 ? 56.0 : 46.0);
      // Rustic country/farm-scrub wood bridges are snug two-lane timber spans (6.5m roadway + 0.35m wheel-guard shoulders)
      const roadHalfW = isRusticBridge ? 3.25 : STREET_WIDTH * 0.5;
      const totalHalfW = isRusticBridge ? 3.6 : isCity ? 8.4 : 7.4;

      const junctions: RiverBridgeJunction[] = [];
      const span: RiverBridgeSpan = {
        axis: 'EW',
        streetIdx: sz,
        centerPerp: wz,
        spanMin,
        spanMax,
        waterMin: wMin,
        waterMax: wMax,
        guardMin,
        guardMax,
        rampLen,
        openMinusGaps,
        openPlusGaps,
        junctions,
        baseYMin: 0,
        baseYMax: 0,
        archRise,
        roadHalfW,
        totalHalfW,
        style,
        isCanal: canal,
      };

      // Populate open cross-street junctions so intersecting roadways cut bridge sidewalks flush
      // and gain gentle C1-smooth lateral approach ramps whenever the bridge is elevated at the junction.
      const juncRoadHalfW = isRusticBridge ? 4.0 : STREET_WIDTH * 0.5;
      const juncTotalHalfW = isRusticBridge ? 4.4 : totalHalfW;
      for (let sx = gapSxMin; sx <= gapSxMax; sx++) {
        const sxX = (sx - 0.5) * GRID_STEP;
        if (sxX < spanMin - 6.8 || sxX > spanMax + 6.8) continue;
        const openN = !BLOCKED_NS_STREETS.has(`${sx},${sz - 1}`);
        const openS = !BLOCKED_NS_STREETS.has(`${sx},${sz}`);
        if (!openN && !openS) continue;

        const xLo = THREE.MathUtils.clamp(sxX - juncRoadHalfW, spanMin, spanMax);
        const xHi = THREE.MathUtils.clamp(sxX + juncRoadHalfW, spanMin, spanMax);
        const maxEdgeRise = Math.max(
          evalBridgeProfileY(span, xLo, 0, 0).y,
          evalBridgeProfileY(span, xHi, 0, 0).y,
          evalBridgeProfileY(span, THREE.MathUtils.clamp(sxX, spanMin, spanMax), 0, 0).y
        );
        const juncRampLen =
          maxEdgeRise >= 0.025 ? THREE.MathUtils.clamp(maxEdgeRise / 0.025, 14.0, 25.0) : 0.0;

        if (openN) {
          junctions.push({
            alongCenter: sxX,
            side: -1,
            rampLen: juncRampLen,
            roadHalfW: juncRoadHalfW,
            totalHalfW: juncTotalHalfW,
          });
        }
        if (openS) {
          junctions.push({
            alongCenter: sxX,
            side: 1,
            rampLen: juncRampLen,
            roadHalfW: juncRoadHalfW,
            totalHalfW: juncTotalHalfW,
          });
        }
      }
      let list = EW_BRIDGES_BY_SZ.get(sz);
      if (!list) {
        list = [];
        EW_BRIDGES_BY_SZ.set(sz, list);
      }
      list.push(span);

      const owner = getRiverBridgeOwnerBlock(span);
      const ownerKey = `${owner.bx},${owner.bz}`;
      let owned = OWNED_BRIDGES_BY_BLOCK.get(ownerKey);
      if (!owned) {
        owned = [];
        OWNED_BRIDGES_BY_BLOCK.set(ownerKey, owned);
      }
      owned.push(span);

      const bMin = Math.floor((spanMin + GRID_STEP * 0.5) / GRID_STEP);
      const bMax = Math.floor((spanMax + GRID_STEP * 0.5) / GRID_STEP);
      for (let bx = bMin; bx <= bMax; bx++) {
        EW_BRIDGE_BLOCK_KEYS.add(`${bx},${sz}`);
      }
    };

    for (let wx = xStart; wx <= xEnd; wx += 4.0) {
      const s = evalRiverFieldAtInternal(wx, wz, scanSample);
      const wet = s.inInfluence && s.distFromCenter <= s.halfWidth + 2.0;
      if (wet) {
        if (!inWaterRun) {
          inWaterRun = true;
          waterMinX = wx;
          waterMaxX = wx;
          runIsCanal = s.isCanal;
        } else {
          waterMaxX = wx;
          if (s.isCanal) runIsCanal = true;
        }
      } else if (inWaterRun) {
        inWaterRun = false;
        if (waterMaxX - waterMinX >= 10.0) {
          commitEWBridge(waterMinX, waterMaxX, runIsCanal);
        }
      }
    }
    if (inWaterRun && waterMaxX - waterMinX >= 10.0) {
      commitEWBridge(waterMinX, waterMaxX, runIsCanal);
    }
  }

  // 5. Precompute Green Line under-river tunnel spans (even bz <= 0 within Midtown radius)
  for (let bz = 0; bz >= -MIDTOWN_RADIUS_BLOCKS; bz -= 2) {
    const rowBounds = RIVER_ROW_BOUNDS.get(bz);
    if (!rowBounds) continue;
    let minBx = Infinity;
    let maxBx = -Infinity;
    for (let bx = rowBounds.minBx; bx <= rowBounds.maxBx; bx++) {
      if (RIVER_BLOCK_KEYS.has(`${bx},${bz}`) && isGreenLineSubwayBlock(bx, bz)) {
        if (bx < minBx) minBx = bx;
        if (bx > maxBx) maxBx = bx;
      }
    }
    if (minBx <= maxBx) {
      const dipMinX = minBx * GRID_STEP - GRID_STEP * 0.5;
      const dipMaxX = maxBx * GRID_STEP + GRID_STEP * 0.5;
      const spanLen = dipMaxX - dipMinX;
      const rampLen = Math.min(RIVER_TUNNEL_RAMP_LEN, spanLen * 0.36);
      const westAdj = minBx - 1;
      const eastAdj = maxBx + 1;
      const westStationBx = westAdj % 2 === 0 ? westAdj : westAdj - 1;
      const eastStationBx = eastAdj % 2 === 0 ? eastAdj : eastAdj + 1;
      GREEN_RIVER_SPANS_BY_BZ.set(bz, {
        bz,
        minBx,
        maxBx,
        dipMinX,
        dipMaxX,
        rampLen,
        westStationBx,
        eastStationBx,
      });
    }
  }
}

export function getGreenRiverTunnelSpanAtBz(bz: number): GreenRiverTunnelSpan | null {
  if (bz > 0 || bz % 2 !== 0 || bz < -MIDTOWN_RADIUS_BLOCKS) return null;
  ensureRiverNetworkInit();
  return GREEN_RIVER_SPANS_BY_BZ.get(bz) ?? null;
}

const _greenDipDefaultOut: GreenRiverTunnelDipSample = {
  dipY: 0,
  slopeX: 0,
  ceilY: RIVER_TUNNEL_PORTAL_CEIL_Y,
  inRiverTube: false,
  distFromPortal: 0,
};

/**
 * Evaluates the smooth C1 vertical curve dip of a Green Line under-river tunnel at world X on row bz.
 * Outside the river span, returns dipY = 0, slopeX = 0, ceilY = -1.10m (flush with standard stations & tunnels).
 */
export function evalGreenRiverTunnelDip(
  wx: number,
  bz: number,
  out: GreenRiverTunnelDipSample = _greenDipDefaultOut
): GreenRiverTunnelDipSample {
  const span = getGreenRiverTunnelSpanAtBz(bz);
  if (!span || wx <= span.dipMinX || wx >= span.dipMaxX) {
    out.dipY = 0;
    out.slopeX = 0;
    out.ceilY = RIVER_TUNNEL_PORTAL_CEIL_Y;
    out.inRiverTube = false;
    out.distFromPortal = 0;
    return out;
  }

  const sW = wx - span.dipMinX;
  const sE = span.dipMaxX - wx;
  const R = span.rampLen;
  let dipY: number;
  let slopeX: number;

  if (sW < R) {
    const t = sW / R;
    const ease = t * t * (3 - 2 * t);
    dipY = RIVER_TUNNEL_DIP_Y * ease;
    slopeX = (RIVER_TUNNEL_DIP_Y * 6 * t * (1 - t)) / R;
  } else if (sE < R) {
    const t = sE / R;
    const ease = t * t * (3 - 2 * t);
    dipY = RIVER_TUNNEL_DIP_Y * ease;
    slopeX = -(RIVER_TUNNEL_DIP_Y * 6 * t * (1 - t)) / R;
  } else {
    dipY = RIVER_TUNNEL_DIP_Y;
    slopeX = 0;
  }

  out.dipY = dipY;
  out.slopeX = slopeX;
  out.ceilY = RIVER_TUNNEL_BASE_CEIL_Y + dipY;
  out.inRiverTube = true;
  out.distFromPortal = Math.min(sW, sE);
  return out;
}

export function getOwnedRiverBridgesForBlock(bx: number, bz: number): readonly RiverBridgeSpan[] {
  if (bz > WATERFRONT_BZ || bx > -4 || bx < -56 || bz < -76) return [];
  ensureRiverNetworkInit();
  return OWNED_BRIDGES_BY_BLOCK.get(`${bx},${bz}`) ?? [];
}

export function getRiverWaterfallSpecs(): readonly RiverWaterfallSpec[] {
  ensureRiverNetworkInit();
  return RIVER_WATERFALL_SPECS_LIST;
}

export function getAllRiverSegments(): readonly RiverSegment[] {
  ensureRiverNetworkInit();
  return ALL_RIVER_SEGMENTS;
}

/**
 * Evaluates smooth monotonic river water surface elevation (meters) at world (wx, wz).
 * - Downtown & Midtown (r <= 40 blocks): flat at WATER_LEVEL_Y (-2.20 m) matching the harbor ocean.
 * - Country & Scrub/Wilderness (r = 40..100 blocks): gently rises up into the foothill valleys
 *   with subtle rapid riffle steps approaching the mountain foot (~+7.5 m at r = 100 blocks).
 */
export function evalRiverWaterSurfaceYAt(wx: number, wz: number): number {
  if (wz >= RIVER_CANAL_NORTH_Z) return RIVER_WATER_BASE_Y;
  const rBlocks = Math.hypot(wx, wz) / GRID_STEP;
  if (rBlocks <= MIDTOWN_RADIUS_BLOCKS) return RIVER_WATER_BASE_Y;

  const rBoundBlocks = getMountainBoundaryRadiusM(wx, wz) / GRID_STEP;
  // Track true country -> low scrubland basin (rawY >= 1.8m) -> steepening alpine foothills (rawY 5..21m)
  // so the river stays naturally incised inside a valley and NEVER floats above scrubland ground!
  const tCountry = smoothstep01((rBlocks - MIDTOWN_RADIUS_BLOCKS) / 22.0);
  const tBasin = smoothstep01((rBlocks - 60.0) / 26.0);
  const tFoothill = smoothstep01((rBlocks - 82.0) / Math.max(10.0, rBoundBlocks - 82.0));

  let y =
    RIVER_WATER_BASE_Y +
    tCountry * 1.95 +
    tBasin * 0.75 +
    Math.pow(tFoothill, 1.65) * 8.2;

  // Subtle natural riffle cascade terraces climbing the upper mountain foothills (r > 84)
  if (rBlocks > 84.0) {
    const riffleMask = smoothstep01((rBlocks - 84.0) / 6.0);
    const stepPhase = (rBlocks - 84.0) * 0.45;
    const stepFrac = stepPhase - Math.floor(stepPhase);
    const stairWave = smoothstep01((stepFrac - 0.65) / 0.35);
    y += riffleMask * (Math.floor(stepPhase) * 0.24 + stairWave * 0.24);
  }

  return y;
}

const _defaultSample: RiverFieldSample = {
  inInfluence: false,
  inWater: false,
  distFromCenter: Infinity,
  signedLateral: 0,
  halfWidth: 0,
  bankWidth: 0,
  waterY: RIVER_WATER_BASE_Y,
  bedY: RIVER_WATER_BASE_Y - 2.6,
  flowX: 0,
  flowZ: 1,
  isCanal: false,
  rapids: 0,
  branchId: 'main',
};

function evalRiverFieldAtInternal(
  wx: number,
  wz: number,
  out: RiverFieldSample
): RiverFieldSample {
  out.inInfluence = false;
  out.inWater = false;
  out.distFromCenter = Infinity;

  if (
    wx < RIVER_GLOBAL_MIN_X ||
    wx > RIVER_GLOBAL_MAX_X ||
    wz < RIVER_GLOBAL_MIN_Z ||
    wz > RIVER_GLOBAL_MAX_Z
  ) {
    return out;
  }

  const bIdx = Math.floor((wz - Z_BUCKET_MIN) / Z_BUCKET_SIZE);
  if (bIdx < 0 || bIdx >= Z_BUCKET_COUNT) return out;
  const bucket = SEGMENTS_BY_Z_BUCKET[bIdx];
  if (bucket.length === 0) return out;

  let bestScore = Infinity;
  let bestDist = Infinity;
  let bestSigned = 0;
  let bestHalfW = 0;
  let bestBankW = 0;
  let bestFlowX = 0;
  let bestFlowZ = 1;
  let bestRapids = 0;
  let bestIsCanal = false;
  let bestBranch: RiverBranchId = 'main';

  for (let i = 0; i < bucket.length; i++) {
    const seg = bucket[i];
    if (wx < seg.minX || wx > seg.maxX || wz < seg.minZ || wz > seg.maxZ) continue;

    const px = wx - seg.x0;
    const pz = wz - seg.z0;
    let t = (px * seg.dx + pz * seg.dz) * seg.invLenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;

    const cx = seg.x0 + seg.dx * t;
    const cz = seg.z0 + seg.dz * t;
    const ox = wx - cx;
    const oz = wz - cz;
    const dist = Math.hypot(ox, oz);
    const halfW = seg.halfW0 + (seg.halfW1 - seg.halfW0) * t;
    const bankW = seg.bankW0 + (seg.bankW1 - seg.bankW0) * t;
    const totalW = halfW + bankW;
    if (dist > totalW) continue;

    const score = (dist - halfW) / Math.max(1.0, bankW);
    if (score < bestScore) {
      bestScore = score;
      bestDist = dist;
      bestSigned = ox * seg.flowZ - oz * seg.flowX;
      bestHalfW = halfW;
      bestBankW = bankW;
      bestFlowX = seg.flowX;
      bestFlowZ = seg.flowZ;
      bestRapids = seg.rapids0 + (seg.rapids1 - seg.rapids0) * t;
      bestIsCanal = seg.isCanal;
      bestBranch = seg.branchId;
    }
  }

  if (bestScore === Infinity) return out;

  // Add smooth multi-octave rocky shoreline jagginess on natural (non-canal) reaches.
  // Adjusting halfW by +jag and bankW by -jag keeps (halfW + bankW === totalW) strictly invariant
  // so the outer bank boundary stays 100% seamless while the waterline carves natural coves & points.
  if (!bestIsCanal) {
    const rBlocks = Math.hypot(wx, wz) / GRID_STEP;
    const jagAmp = rBlocks > 56.0 ? 4.2 : rBlocks > 40.5 ? 3.2 : 1.5;
    const w1 = Math.sin(wx * 0.048 + wz * 0.041 + 1.3) * 0.54;
    const w2 = Math.cos(wx * 0.105 - wz * 0.093 + 2.7) * 0.30;
    const w3 = Math.sin(wx * 0.215 + wz * 0.189 - 0.9) * 0.16;
    const rawJag = (w1 + w2 + w3) * jagAmp;
    const minHalf = bestHalfW * 0.64;
    const maxExtra = Math.max(0.0, bestBankW - 12.0);
    const jag = THREE.MathUtils.clamp(rawJag, minHalf - bestHalfW, maxExtra);
    bestHalfW += jag;
    bestBankW -= jag;
  }

  const waterY = evalRiverWaterSurfaceYAt(wx, wz);
  const maxDepth = bestIsCanal ? 2.8 : bestBranch === 'main' ? 2.6 : 1.9;
  const centerRatio = Math.min(1.0, bestDist / Math.max(1.0, bestHalfW));
  const bedProfile = 1.0 - centerRatio * centerRatio;
  const bedY = waterY - maxDepth * (0.25 + 0.75 * bedProfile);

  out.inInfluence = true;
  out.inWater = bestDist <= bestHalfW;
  out.distFromCenter = bestDist;
  out.signedLateral = bestSigned;
  out.halfWidth = bestHalfW;
  out.bankWidth = bestBankW;
  out.waterY = waterY;
  out.bedY = bedY;
  out.flowX = bestFlowX;
  out.flowZ = bestFlowZ;
  out.isCanal = bestIsCanal;
  out.rapids = bestRapids;
  out.branchId = bestBranch;
  return out;
}

/**
 * Evaluates the river channel distance field at any world (wx, wz) in O(1) time.
 * Smoothly blends junctions at confluences using minimum normalized distance.
 */
export function evalRiverFieldAt(
  wx: number,
  wz: number,
  out: RiverFieldSample = { ..._defaultSample }
): RiverFieldSample {
  ensureRiverNetworkInit();
  return evalRiverFieldAtInternal(wx, wz, out);
}

const _carveScratch: RiverFieldSample = { ..._defaultSample };

/**
 * Smoothly carves the country / scrub / wilderness terrain height down into the river & tributary
 * valleys so banks, water, and adjacent land blocks meet with zero seams or floating lips.
 */
export function applyRiverTerrainCarve(wx: number, wz: number, rawTerrainY: number): number {
  ensureRiverNetworkInit();
  const sample = evalRiverFieldAtInternal(wx, wz, _carveScratch);
  if (!sample.inInfluence) return rawTerrainY;

  const bankDist = sample.distFromCenter - sample.halfWidth;
  if (bankDist <= 0) {
    const u = Math.min(1.0, sample.distFromCenter / Math.max(1.0, sample.halfWidth));
    const depthFactor = 1.0 - u * u;
    const maxDepth = sample.isCanal ? 2.8 : sample.branchId === 'main' ? 2.6 : 1.95;
    return sample.waterY - (0.35 + maxDepth * depthFactor);
  }

  const t = smoothstep01(bankDist / Math.max(1.0, sample.bankWidth));
  const bankEdgeY = sample.waterY - 0.35;
  let carved = THREE.MathUtils.lerp(bankEdgeY, rawTerrainY, t);
  // Subtle natural rocky bank micro-relief (vanishes cleanly at both waterline and outer bank!)
  if (!sample.isCanal) {
    const reliefMask = Math.sin(t * Math.PI);
    const relief =
      (Math.sin(wx * 0.19 + wz * 0.23) * 0.6 + Math.cos(wx * 0.37 - wz * 0.31) * 0.4) * 0.24;
    carved += relief * reliefMask;
  }
  return carved;
}

const _shoreWetScratch: RiverFieldSample = { ..._defaultSample };

/**
 * Evaluates continuous world-space `[cobbleMask, wetDarkMask]` shore blending weights in `[0, 1]`
 * so both river blocks and adjacent scrub/wilderness blocks share bit-for-bit identical rocky/wet
 * shoreline transitions across every ±35m block boundary.
 */
export function evalRiverShoreWetnessAt(wx: number, wz: number): [number, number] {
  ensureRiverNetworkInit();
  const sample = evalRiverFieldAtInternal(wx, wz, _shoreWetScratch);
  if (!sample.inInfluence || sample.isCanal) return [0, 0];

  const bankDist = sample.distFromCenter - sample.halfWidth;
  const edgeNoise =
    Math.sin(wx * 0.21 + wz * 0.17 + 0.5) * 0.85 + Math.cos(wx * 0.39 - wz * 0.31) * 0.45;
  const d = bankDist + edgeNoise;
  const cobbleSpan = Math.max(4.0, sample.bankWidth * 0.68);
  const cobbleMask = 1.0 - smoothstep01((d - 1.8) / cobbleSpan);
  const wetDarkMask = 1.0 - smoothstep01((d - 0.5) / 3.6);
  return [cobbleMask, wetDarkMask];
}

/**
 * Mountain waterfall gorge carving mask [0, 1] for `mountains.ts` (`getMountainCliffRiseAt`):
 * Carves crisp alpine gorges along each of the 3 mountain waterfall chutes so the cascades sit
 * recessed inside rocky canyons rather than poking in front of smooth mountain slopes.
 */
export function evalRiverMountainGorgeCarveMask(wx: number, wz: number): number {
  if (wx > -360.0 || wz > -5800.0) return 1.0;
  ensureRiverNetworkInit();

  let keep = 1.0;
  for (let i = 0; i < RIVER_WATERFALL_SPECS_LIST.length; i++) {
    const wf = RIVER_WATERFALL_SPECS_LIST[i];
    const upX = -wf.downX;
    const upZ = -wf.downZ;
    const rx = wx - wf.footX;
    const rz = wz - wf.footZ;
    const along = rx * upX + rz * upZ;
    if (along < -60.0 || along > wf.slopeLen + 120.0) continue;
    const lat = Math.abs(rx * wf.downZ - rz * wf.downX);
    const outerLat = wf.cascadeHalfW + 46.0;
    if (lat >= outerLat) continue;

    const latT = smoothstep01((lat - wf.cascadeHalfW * 0.65) / (outerLat - wf.cascadeHalfW * 0.65));
    const alongEndT = smoothstep01((along - wf.slopeLen * 0.72) / (wf.slopeLen * 0.42));
    const alongStartT = along < 0 ? smoothstep01(-along / 60.0) : 0.0;
    const baseCarve = THREE.MathUtils.lerp(0.62, 0.92, alongEndT);
    const mask = Math.max(alongStartT, THREE.MathUtils.lerp(baseCarve, 1.0, latT));
    if (mask < keep) keep = mask;
  }
  return keep;
}

export function isRiverBlock(bx: number, bz: number): boolean {
  if (bz > WATERFRONT_BZ || bx > -5 || bx < -56 || bz < -108) return false;
  ensureRiverNetworkInit();
  return RIVER_BLOCK_KEYS.has(`${bx},${bz}`);
}

export function isRiverCanalBlock(bx: number, bz: number): boolean {
  if (bz > WATERFRONT_BZ || bz < RIVER_CANAL_NORTH_BZ) return false;
  ensureRiverNetworkInit();
  return RIVER_CANAL_KEYS.has(`${bx},${bz}`);
}

export function isRiverWaterfrontMouthBlock(bx: number, bz: number): boolean {
  return bz === WATERFRONT_BZ && (bx === RIVER_CANAL_WEST_BX || bx === RIVER_CANAL_EAST_BX);
}

/**
 * True if a world point (wx, wz) sits inside the river/tributary water channel (plus optional pad).
 * Used to keep wilderness/farm/park props, trees, boulders, and parked cars cleanly out of the water.
 */
export function isPointInRiverChannel(wx: number, wz: number, pad = 0): boolean {
  ensureRiverNetworkInit();
  const s = evalRiverFieldAtInternal(wx, wz, _carveScratch);
  return s.inInfluence && s.distFromCenter <= s.halfWidth + pad;
}

/**
 * Determines if N-S street `sx` across row `bz` is blocked because it lies longitudinally inside
 * the river water channel (e.g., `sx = -7` straight down the middle of the Downtown Canal).
 */
export function isRiverBlockingNSStreet(sx: number, bz: number): boolean {
  if (bz > WATERFRONT_BZ || sx > -5 || sx < -56 || bz < -108) return false;
  ensureRiverNetworkInit();
  return BLOCKED_NS_STREETS.has(`${sx},${bz}`);
}

export function getEWBridgesOnStreet(sz: number): readonly RiverBridgeSpan[] {
  ensureRiverNetworkInit();
  return EW_BRIDGES_BY_SZ.get(sz) ?? [];
}

export function getNSBridgesOnStreet(sx: number): readonly RiverBridgeSpan[] {
  ensureRiverNetworkInit();
  return NS_BRIDGES_BY_SX.get(sx) ?? [];
}

export function hasRiverBridgeOnEWBlock(bx: number, sz: number): boolean {
  ensureRiverNetworkInit();
  return EW_BRIDGE_BLOCK_KEYS.has(`${bx},${sz}`);
}

export function hasRiverBridgeOnNSBlock(sx: number, bz: number): boolean {
  ensureRiverNetworkInit();
  return NS_BRIDGE_BLOCK_KEYS.has(`${sx},${bz}`);
}

/**
 * Returns the exact owning block `(bx, bz)` responsible for rendering a bridge span once
 * (so bridge geometry is never duplicated across blocks and streams cleanly with its river span).
 */
export function getRiverBridgeOwnerBlock(span: RiverBridgeSpan): { bx: number; bz: number } {
  if (span.axis === 'EW') {
    const midX = (span.spanMin + span.spanMax) * 0.5;
    const bx = Math.round(midX / GRID_STEP);
    return { bx, bz: span.streetIdx };
  }
  const midZ = (span.spanMin + span.spanMax) * 0.5;
  const bz = Math.round(midZ / GRID_STEP);
  return { bx: span.streetIdx, bz };
}

/**
 * Evaluates the smooth gradual-ramp + gentle-crown bridge deck height `Y` and slope at world `(wx, wz)`,
 * given a base abutment height lookup (0 in Downtown/Midtown, terrain road height in Country).
 * Uses C1-continuous cubic eased ramps (`slope = 0` at both abutments, max track grade <= ~4%)
 * transitioning smoothly onto a shallow central crown over the water.
 */
export function evalBridgeProfileY(
  span: RiverBridgeSpan,
  alongCoord: number,
  baseYMin: number,
  baseYMax: number
): { y: number; slopeAlong: number } {
  const len = Math.max(1.0, span.spanMax - span.spanMin);
  const s = THREE.MathUtils.clamp(alongCoord - span.spanMin, 0, len);
  const u = s / len;
  const rampL = Math.min(len * 0.48, Math.max(12.0, span.rampLen));
  const plateauRatio = 0.85;

  let arch: number;
  let dArchDs: number;

  if (s < rampL) {
    const t = s / rampL;
    const t2 = t * t;
    const t3 = t2 * t;
    arch = plateauRatio * (t3 * (10.0 - 15.0 * t + 6.0 * t2));
    const om = 1.0 - t;
    dArchDs = (plateauRatio * 30.0 * t2 * om * om) / rampL;
  } else if (s > len - rampL) {
    const t = (len - s) / rampL;
    const t2 = t * t;
    const t3 = t2 * t;
    arch = plateauRatio * (t3 * (10.0 - 15.0 * t + 6.0 * t2));
    const om = 1.0 - t;
    dArchDs = -(plateauRatio * 30.0 * t2 * om * om) / rampL;
  } else {
    const midSpan = Math.max(1.0, len - 2.0 * rampL);
    const m = (s - rampL) / midSpan;
    const crownAmp = 1.0 - plateauRatio;
    arch = plateauRatio + crownAmp * 0.5 * (1.0 - Math.cos(Math.PI * 2.0 * m));
    dArchDs = (crownAmp * Math.PI * Math.sin(Math.PI * 2.0 * m)) / midSpan;
  }

  const y = THREE.MathUtils.lerp(baseYMin, baseYMax, u) + span.archRise * arch;
  const slopeAlong = (baseYMax - baseYMin) / len + span.archRise * dArchDs;
  return { y, slopeAlong };
}

/**
 * Evaluates whether world position `(wx, wz)` is on any river road bridge (roadway or sidewalk)
 * and computes its exact deck elevation & slope. Fast O(1) lookup via nearest street index.
 */
export function evalRiverBridgeDeckAt(
  wx: number,
  wz: number,
  getAbutmentY?: (ax: number, az: number) => number,
  extraSidePad = 0.0
): RiverBridgeDeckEval {
  ensureRiverNetworkInit();
  if (
    wx < RIVER_GLOBAL_MIN_X - 40.0 ||
    wx > RIVER_GLOBAL_MAX_X + 40.0 ||
    wz < RIVER_GLOBAL_MIN_Z - 40.0 ||
    wz > WATERFRONT_BZ * GRID_STEP + 40.0
  ) {
    return {
      onBridge: false,
      onRoadway: false,
      onSidewalk: false,
      deckY: 0,
      slopeX: 0,
      slopeZ: 0,
      bridge: null,
    };
  }

  const evalSpanAt = (
    b: RiverBridgeSpan,
    alongVal: number,
    perpSigned: number
  ): RiverBridgeDeckEval | null => {
    const isEW = b.axis === 'EW';
    const perpAbs = Math.abs(perpSigned);
    const side: -1 | 1 = perpSigned < 0 ? -1 : 1;

    // 1. Check open cross-street junction mouths & smooth lateral approach ramps
    let inJunctionRoadMouth = false;
    if (b.junctions.length > 0 && perpAbs > b.roadHalfW) {
      for (let ji = 0; ji < b.junctions.length; ji++) {
        const j = b.junctions[ji];
        if (j.side !== side) continue;
        const dAlong = Math.abs(alongVal - j.alongCenter);
        if (dAlong > j.totalHalfW + extraSidePad) continue;
        const dOut = perpAbs - b.roadHalfW;
        if (dAlong <= j.roadHalfW && dOut <= b.totalHalfW - b.roadHalfW + extraSidePad + 0.5) {
          inJunctionRoadMouth = true;
        }
        if (j.rampLen > 0.5 && dOut <= j.rampLen) {
          const yMin = getAbutmentY
            ? isEW
              ? getAbutmentY(b.spanMin, b.centerPerp)
              : getAbutmentY(b.centerPerp, b.spanMin)
            : 0;
          const yMax = getAbutmentY
            ? isEW
              ? getAbutmentY(b.spanMax, b.centerPerp)
              : getAbutmentY(b.centerPerp, b.spanMax)
            : 0;
          const clampedAlong = THREE.MathUtils.clamp(alongVal, b.spanMin, b.spanMax);
          const spanLen = Math.max(1.0, b.spanMax - b.spanMin);
          const prof = evalBridgeProfileY(b, clampedAlong, yMin, yMax);
          const baseY = THREE.MathUtils.lerp(yMin, yMax, (clampedAlong - b.spanMin) / spanLen);
          const t = THREE.MathUtils.clamp(1.0 - dOut / j.rampLen, 0, 1);
          const ease = t * t * (3.0 - 2.0 * t);
          const dEaseDdOut = -(6.0 * t * (1.0 - t)) / j.rampLen;
          const rampY = baseY + (prof.y - baseY) * ease;
          const onRoadway = dAlong <= j.roadHalfW;
          const onSidewalk = !onRoadway;
          const slopeAlong = prof.slopeAlong * ease;
          const slopePerp = side * (prof.y - baseY) * dEaseDdOut;
          return {
            onBridge: true,
            onRoadway,
            onSidewalk,
            deckY: onSidewalk ? rampY + 0.14 : rampY,
            slopeX: isEW ? slopeAlong : slopePerp,
            slopeZ: isEW ? slopePerp : slopeAlong,
            bridge: b,
          };
        }
      }
    }

    // 2. Main bridge span (roadway + sidewalks, with flush roadway cutout across open junction mouths)
    if (perpAbs <= b.totalHalfW + extraSidePad && alongVal >= b.spanMin - 0.4 && alongVal <= b.spanMax + 0.4) {
      const yMin = getAbutmentY
        ? isEW
          ? getAbutmentY(b.spanMin, b.centerPerp)
          : getAbutmentY(b.centerPerp, b.spanMin)
        : 0;
      const yMax = getAbutmentY
        ? isEW
          ? getAbutmentY(b.spanMax, b.centerPerp)
          : getAbutmentY(b.centerPerp, b.spanMax)
        : 0;
      const prof = evalBridgeProfileY(b, alongVal, yMin, yMax);
      const onRoadway = perpAbs <= b.roadHalfW || inJunctionRoadMouth;
      const onSidewalk = !onRoadway && perpAbs <= b.totalHalfW + extraSidePad;
      return {
        onBridge: true,
        onRoadway,
        onSidewalk,
        deckY: onSidewalk ? prof.y + 0.14 : prof.y,
        slopeX: isEW ? prof.slopeAlong : 0,
        slopeZ: isEW ? 0 : prof.slopeAlong,
        bridge: b,
      };
    }

    return null;
  };

  const sz = Math.round(wz / GRID_STEP + 0.5);
  const ewList = EW_BRIDGES_BY_SZ.get(sz);
  if (ewList) {
    for (let i = 0; i < ewList.length; i++) {
      const hit = evalSpanAt(ewList[i], wx, wz - ewList[i].centerPerp);
      if (hit) return hit;
    }
  }

  const sx = Math.round(wx / GRID_STEP + 0.5);
  const nsList = NS_BRIDGES_BY_SX.get(sx);
  if (nsList) {
    for (let i = 0; i < nsList.length; i++) {
      const hit = evalSpanAt(nsList[i], wz, wx - nsList[i].centerPerp);
      if (hit) return hit;
    }
  }

  return {
    onBridge: false,
    onRoadway: false,
    onSidewalk: false,
    deckY: 0,
    slopeX: 0,
    slopeZ: 0,
    bridge: null,
  };
}

/**
 * Helper to determine if a city block lies inside the Downtown Canal zone (r <= DOWNTOWN_RADIUS_BLOCKS)
 * vs Midtown vs Country vs Scrub.
 */
export function getRiverZoneLabel(bx: number, bz: number): string {
  if (isRiverWaterfrontMouthBlock(bx, bz)) return 'West Canal Harbor Mouth';
  if (isRiverCanalBlock(bx, bz)) return 'Metropolis West Canal';
  const r = Math.hypot(bx, bz);
  if (r <= DOWNTOWN_RADIUS_BLOCKS) return 'Metropolis West Canal';
  if (r <= MIDTOWN_RADIUS_BLOCKS) return 'Metropolis River · Midtown Bend';
  if (r < COUNTRY_WILDERNESS_BLOCKS) return 'Metropolis River · Country Reach';
  return 'Metropolis River · Highland Tributary';
}
