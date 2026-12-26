import * as THREE from 'three';
import {
  CollisionBox,
  LightAnchor,
  RainShelterBox,
  StaticOccluderRecord,
} from '../../types/world';
import { mulberry32 } from '../../utils/prng';
import {
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildStaticOccluderRecord,
} from '../shadowVolumes';
import { paintGeometryVertexColor } from './streamlinerVan';

export type MazeBrokenCarArchetype = 'sedan' | 'taxi' | 'pickup' | 'coupe' | 'van';

export interface MazeHeroCarSpec {
  wx: number;
  wz: number;
  baseY: number;
  yaw: number;
  archetype: MazeBrokenCarArchetype;
  paintHex: number;
  mismatchDoorHex?: number;
  rustTintHex: number;
  seatHex: number;
  wheelsPresent: [boolean, boolean, boolean, boolean];
  hoodMode: 'closed' | 'propped' | 'missing';
  hasEngine: boolean;
  openDriverDoorRad: number;
  openPassDoorRad: number;
  brokenWindshield: boolean;
  tiltedBumper: boolean;
  missingHeadlampSide: -1 | 0 | 1;
  rollRad: number;
  pitchRad: number;
  onCribbing: boolean;
  spareWheelOnGroundSide: -1 | 0 | 1;
  priceText?: string;
}

export interface ScrapCarMazeContext {
  Z0: number;
  yardFloorY: number;
  seed: number;
  dustyYardMat: THREE.Material;
  gravelFloorMat: THREE.Material;
  darkTimberMat: THREE.Material;
  agedWoodMat: THREE.Material;
  corrugatedTinMat: THREE.Material;
  rustedTinMat: THREE.Material;
  darkIronMat: THREE.Material;
  salvagePropMat: THREE.Material;
  crackedGlassMat: THREE.Material;
  mazePortalSignMat: THREE.Material;
  getPriceSignMat: (label: string) => THREE.Material;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  rainShelters: RainShelterBox[];
  lightAnchors: LightAnchor[];
  surfaceOccluders: StaticOccluderRecord[];
  addWorldBox: (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    wy: number,
    wz: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    uvScale?: number,
    castShadow?: boolean,
    rotX?: number,
    rotY?: number,
    rotZ?: number
  ) => void;
  addWorldCyl: (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    rt: number,
    rb: number,
    h: number,
    segs: number,
    mat: THREE.Material,
    rotX?: number,
    rotY?: number,
    rotZ?: number
  ) => void;
  addWorldAabbCollider: (
    wx: number,
    wz: number,
    hx: number,
    hz: number,
    maxY: number,
    minY?: number
  ) => void;
  addGooseneckLamp: (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    outDirX: number,
    outDirZ: number,
    withAnchor?: boolean,
    anchorIntensity?: number,
    anchorRange?: number
  ) => void;
  addShadowedMarketConeLight: (
    occPool: StaticOccluderRecord[],
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    innerDeg: number,
    outerDeg: number,
    range: number,
    color: number,
    intensity: number,
    hangHeight?: number
  ) => void;
  pushBoxShadow: (
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    wy: number,
    wz: number,
    w: number,
    h: number,
    d: number,
    rotX?: number,
    rotY?: number,
    rotZ?: number
  ) => void;
  addPropBox: (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    w: number,
    h: number,
    d: number,
    hex: number,
    rx?: number,
    ry?: number,
    rz?: number
  ) => void;
  addPropCyl: (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    rt: number,
    rb: number,
    h: number,
    segs: number,
    hex: number,
    rx?: number,
    ry?: number,
    rz?: number
  ) => void;
  addPropTorus: (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    r: number,
    tube: number,
    rSegs: number,
    tSegs: number,
    hex: number,
    rx?: number,
    ry?: number,
    rz?: number
  ) => void;
  addDetailedScrapHeap: (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    baseY: number,
    wz: number,
    radius: number,
    height: number,
    localRng: () => number
  ) => void;
  addDetailedEngineBlock: (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    yaw: number,
    onPallet: boolean
  ) => void;
  addOilDrum: (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    hex: number,
    tipped: boolean,
    yaw: number
  ) => void;
  buildBrokenVintageCar: (
    targetParent: THREE.Group,
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    signBakeGroup: THREE.Group,
    signTmpGeos: THREE.BufferGeometry[],
    spec: MazeHeroCarSpec
  ) => void;
  finalizeChunk: (
    name: string,
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    carGroup: THREE.Group,
    casters: StaticShadowCaster[],
    centerX: number,
    centerZ: number,
    radiusPad: number,
    maxVisibleDist?: number
  ) => void;
}

// Maze world-space footprint immediately south of the West Auto Wrecking Lot (Chunk D)
// Sits 100% on the guaranteed-flat West Rail plateau (x in [-175, -35], y = 0) and clear of tracks (x <= -116.5).
export const MAZE_PAD_MIN_X = -173.0;
export const MAZE_PAD_MAX_X = -116.5;
export const MAZE_PAD_MIN_DZ = 32.0;
export const MAZE_PAD_MAX_DZ = 104.0;

const COLS = 9;
const ROWS = 11;
const PITCH = 5.4;
const WALL_HALF_T = 1.08;
const MAZE_X0 = -169.3; // wall X lines: -169.3 .. -120.7 (center -145.0)
const MAZE_DZ0 = 38.0; // wall Z lines: Z0 + 38.0 .. Z0 + 97.4 (center Z0 + 67.7)

const COLOR_RUST_DARK = 0x562b1c;
const COLOR_RUST_MID = 0x7a4228;
const COLOR_RUST_LIGHT = 0x995833;
const COLOR_PRIMER = 0x6f6860;
const COLOR_IRON = 0x2a2524;
const COLOR_STEEL_GREASY = 0x3b3836;
const COLOR_CHROME_TARNISHED = 0xa4aab0;
const COLOR_TIRE = 0x1b1b1d;
const COLOR_WOOD_SLAT = 0x6a4f36;
const COLOR_CINDER = 0x77736c;

const SCRAP_PAINT_PALETTE = [
  0x2b3f52, // dusty slate navy
  0x264136, // oxidized forest green
  0x6b2824, // faded barn maroon
  0xb2832e, // peeling mustard taxi
  0x4c4a46, // sun-bleached charcoal
  0x6e442c, // burnt sienna rust
  0x395159, // weathered slate teal
  0x4b5239, // olive drab
  0x7c6a52, // dusty khaki tan
  0x57262d, // deep oxblood
  0x847a6a, // chalky faded cream
  0x35404a, // steel blue-gray
];

interface ChunkBuckets {
  bake: THREE.Group;
  tmpGeos: THREE.BufferGeometry[];
  props: THREE.Group;
  propGeos: THREE.BufferGeometry[];
  cars: THREE.Group;
  casters: StaticShadowCaster[];
  occs: StaticOccluderRecord[];
}

interface StackedCarParams {
  wx: number;
  wz: number;
  supportY: number;
  yaw: number;
  pitch: number;
  roll: number;
  upsideDown: boolean;
  archetype: MazeBrokenCarArchetype;
  paintHex: number;
  rustHex: number;
  mismatchHex: number | null;
  missingHood: boolean;
  proppedHood: boolean;
  wheelsPresent: [boolean, boolean, boolean, boolean];
  includeCabinShadow: boolean;
}

/**
 * Builds Chunk G (North & South halves): a large 9×11 walkable labyrinth of 2-to-3-high
 * piled-up vintage 1930s scrap cars immediately south of the West Auto Wrecking Lot.
 *
 * Features:
 * - Guaranteed connected labyrinth with a 3×3 central derrick-hoist clearing, twisty corridors,
 *   dead-end salvage alcoves, strategic loops, and 3 walkable entrances (North Main Portal
 *   connected directly to the West Auto Wrecking Lot, East Trackside Cut, and South Exit).
 * - Frugal vertex-colored stacked scrap cars (upright, tilted, and upside-down hulks exposing
 *   frames/axles/tires) baked into minimal draw calls with exact rotated watertight box shadow
 *   volumes and seam-free merged wall colliders.
 * - Overhead walk-under scrap car bridge portals, central timber derrick hoisting a dangling
 *   wreck, hero broken cars, and atmospheric pole spotlights with pre-baked perspective shadows.
 */
export function buildScrapCarMaze(ctx: ScrapCarMazeContext): void {
  const {
    Z0,
    yardFloorY,
    seed,
    dustyYardMat,
    darkTimberMat,
    agedWoodMat,
    corrugatedTinMat,
    rustedTinMat,
    darkIronMat,
    salvagePropMat,
    crackedGlassMat,
    mazePortalSignMat,
    getPriceSignMat,
    colliders,
    skyObstacles,
    rainShelters,
    surfaceOccluders,
    addWorldBox,
    addWorldCyl,
    addWorldAabbCollider,
    addGooseneckLamp,
    addShadowedMarketConeLight,
    pushBoxShadow,
    addPropBox,
    addPropCyl,
    addDetailedScrapHeap,
    addDetailedEngineBlock,
    addOilDrum,
    buildBrokenVintageCar,
    finalizeChunk,
  } = ctx;

  const rng = mulberry32((seed ^ 0x80ca75) >>> 0);
  const MAZE_Z0 = Z0 + MAZE_DZ0;
  const SPLIT_Z = Z0 + 68.0;

  const makeBucket = (): ChunkBuckets => ({
    bake: new THREE.Group(),
    tmpGeos: [],
    props: new THREE.Group(),
    propGeos: [],
    cars: new THREE.Group(),
    casters: [],
    occs: [],
  });

  const north = makeBucket();
  const south = makeBucket();
  const pickBucket = (wz: number): ChunkBuckets => (wz < SPLIT_Z ? north : south);

  const cellCenterX = (cx: number) => MAZE_X0 + (cx + 0.5) * PITCH;
  const cellCenterZ = (cz: number) => MAZE_Z0 + (cz + 0.5) * PITCH;

  // Helper: register a watertight UNIT_BOX_OCCLUDER directly from a composed world Matrix4
  const pushMatrixBoxShadow = (
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    worldMat: THREE.Matrix4
  ) => {
    const caster: StaticShadowCaster = { template: UNIT_BOX_OCCLUDER, matrix: worldMat };
    casters.push(caster);
    const rec = buildStaticOccluderRecord(caster);
    occList.push(rec);
    surfaceOccluders.push(rec);
  };

  // =========================================================================
  // 1. Dusty Gravel Floor Pads (cleanly split at SPLIT_Z, zero coplanar overlap with Chunk D!)
  // =========================================================================
  const padW = MAZE_PAD_MAX_X - MAZE_PAD_MIN_X;
  const padMidX = (MAZE_PAD_MIN_X + MAZE_PAD_MAX_X) * 0.5;
  addWorldBox(
    north.bake,
    north.tmpGeos,
    north.casters,
    north.occs,
    padMidX,
    0.0,
    Z0 + 50.0,
    padW,
    0.05,
    36.0,
    dustyYardMat,
    12,
    false
  );
  addWorldBox(
    south.bake,
    south.tmpGeos,
    south.casters,
    south.occs,
    padMidX,
    0.0,
    Z0 + 86.0,
    padW,
    0.05,
    36.0,
    dustyYardMat,
    12,
    false
  );

  // =========================================================================
  // 2. Deterministic 9×11 Labyrinth Generation with 3×3 Central Clearing & Loops
  // =========================================================================
  // hWall[gz][cx] = horizontal E-W wall along z = MAZE_Z0 + gz * PITCH spanning cell cx
  // vWall[cz][gx] = vertical N-S wall along x = MAZE_X0 + gx * PITCH spanning cell cz
  const hWall: boolean[][] = Array.from({ length: ROWS + 1 }, () =>
    Array.from({ length: COLS }, () => true)
  );
  const vWall: boolean[][] = Array.from({ length: ROWS }, () =>
    Array.from({ length: COLS + 1 }, () => true)
  );

  const isClearingCell = (cx: number, cz: number) =>
    cx >= 3 && cx <= 5 && cz >= 4 && cz <= 6;

  // Carve 3×3 central clearing open
  for (let cz = 4; cz <= 6; cz++) {
    for (let cx = 3; cx <= 5; cx++) {
      if (cx < 5) vWall[cz][cx + 1] = false;
      if (cz < 6) hWall[cz + 1][cx] = false;
    }
  }

  // Iterative randomized DFS backtracker over all non-clearing cells (guarantees 100% reachability)
  const visited: boolean[][] = Array.from({ length: ROWS }, (_, cz) =>
    Array.from({ length: COLS }, (_, cx) => isClearingCell(cx, cz))
  );

  const stack: Array<[number, number]> = [[6, 0]];
  visited[0][6] = true;

  const dirs: Array<[number, number]> = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];

  while (stack.length > 0) {
    const [cx, cz] = stack[stack.length - 1];
    const neighbors: Array<[number, number, number]> = [];
    for (let d = 0; d < 4; d++) {
      const nx = cx + dirs[d][0];
      const nz = cz + dirs[d][1];
      if (nx >= 0 && nx < COLS && nz >= 0 && nz < ROWS && !visited[nz][nx]) {
        neighbors.push([nx, nz, d]);
      }
    }
    if (neighbors.length === 0) {
      stack.pop();
      continue;
    }
    const pick = neighbors[Math.floor(rng() * neighbors.length)];
    const [nx, nz, d] = pick;
    if (d === 0) hWall[cz][cx] = false;
    else if (d === 1) vWall[cz][cx + 1] = false;
    else if (d === 2) hWall[cz + 1][cx] = false;
    else vWall[cz][cx] = false;
    visited[nz][nx] = true;
    stack.push([nx, nz]);
  }

  // Connect Central Clearing to the maze via 2 opposite gateways (West & South)
  vWall[5][3] = false; // West gateway into clearing
  hWall[7][4] = false; // South gateway into clearing

  // Open 3 perimeter entrances/exits:
  hWall[0][6] = false; // North Main Portal directly facing West Auto Wrecking Lot driveway
  vWall[5][COLS] = false; // East Trackside Cut facing Silver Zephyr rail corridor
  hWall[ROWS][2] = false; // South Back Exit out into the southern yard apron

  // Punch 8 strategic interior shortcut loops (never touching perimeter or clearing boundary,
  // and never creating a 2×2 open void outside the clearing)
  const candidateLoops: Array<{ type: 'h' | 'v'; a: number; b: number }> = [];
  for (let gz = 1; gz < ROWS; gz++) {
    for (let cx = 0; cx < COLS; cx++) {
      if (!hWall[gz][cx]) continue;
      if (isClearingCell(cx, gz - 1) || isClearingCell(cx, gz)) continue;
      candidateLoops.push({ type: 'h', a: gz, b: cx });
    }
  }
  for (let cz = 0; cz < ROWS; cz++) {
    for (let gx = 1; gx < COLS; gx++) {
      if (!vWall[cz][gx]) continue;
      if (isClearingCell(gx - 1, cz) || isClearingCell(gx, cz)) continue;
      candidateLoops.push({ type: 'v', a: cz, b: gx });
    }
  }
  // Fisher-Yates shuffle
  for (let i = candidateLoops.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = candidateLoops[i];
    candidateLoops[i] = candidateLoops[j];
    candidateLoops[j] = tmp;
  }

  const wouldMakeEmpty2x2 = (cx0: number, cz0: number): boolean => {
    if (cx0 < 0 || cz0 < 0 || cx0 >= COLS - 1 || cz0 >= ROWS - 1) return false;
    return (
      !vWall[cz0][cx0 + 1] &&
      !vWall[cz0 + 1][cx0 + 1] &&
      !hWall[cz0 + 1][cx0] &&
      !hWall[cz0 + 1][cx0 + 1]
    );
  };

  let loopsAdded = 0;
  for (const cand of candidateLoops) {
    if (loopsAdded >= 8) break;
    if (cand.type === 'h') {
      const gz = cand.a;
      const cx = cand.b;
      hWall[gz][cx] = false;
      if (wouldMakeEmpty2x2(cx - 1, gz - 1) || wouldMakeEmpty2x2(cx, gz - 1)) {
        hWall[gz][cx] = true;
      } else {
        loopsAdded++;
      }
    } else {
      const cz = cand.a;
      const gx = cand.b;
      vWall[cz][gx] = false;
      if (wouldMakeEmpty2x2(gx - 1, cz - 1) || wouldMakeEmpty2x2(gx - 1, cz)) {
        vWall[cz][gx] = true;
      } else {
        loopsAdded++;
      }
    }
  }

  // =========================================================================
  // 3. Frugal Multi-Tier Stacked Scrap Car Builder (~170-210 tris/car, 1 draw call!)
  // =========================================================================
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tmpRotMat = new THREE.Matrix4();
  const tmpCorner = new THREE.Vector3();
  const tmpLocalBoxMat = new THREE.Matrix4();
  const tmpBoxPos = new THREE.Vector3();
  const tmpBoxQuat = new THREE.Quaternion();
  const tmpBoxScale = new THREE.Vector3();

  /**
   * Builds a chunky, weathered 1930s scrap car hulk (upright, tilted, or upside-down),
   * anchors it cleanly onto `supportY` with zero floating, and registers exact rotated
   * watertight box shadow casters. Returns the new resting top height for stacking another car.
   */
  const addStackedScrapCar = (
    bucket: ChunkBuckets,
    p: StackedCarParams
  ): number => {
    const isVan = p.archetype === 'van';
    const isPickup = p.archetype === 'pickup';
    const isCoupe = p.archetype === 'coupe';
    const isTaxi = p.archetype === 'taxi';

    const carLen = isVan ? 4.85 : isPickup ? 4.65 : 4.45;
    const halfLen = carLen * 0.5;
    const roofH = isVan ? 1.98 : 1.66;
    const effRoll = p.upsideDown ? Math.PI + p.roll : p.roll;

    // Compute exact vertical bounds of the rotated mid-body envelope so tilted & upside-down
    // cars rest solidly on supportY with zero floating and return accurate top supportY!
    tmpEuler.set(p.pitch, 0, effRoll, 'YXZ');
    tmpRotMat.makeRotationFromEuler(tmpEuler);
    let minRotY = Infinity;
    let maxRotY = -Infinity;
    const envHalfW = 0.80;
    const envHalfL = 1.55;
    const envMinY = 0.04;
    const envMaxY = roofH;
    for (const sx of [-envHalfW, envHalfW]) {
      for (const sy of [envMinY, envMaxY]) {
        for (const sz of [-envHalfL, envHalfL]) {
          tmpCorner.set(sx, sy, sz).applyMatrix4(tmpRotMat);
          if (tmpCorner.y < minRotY) minRotY = tmpCorner.y;
          if (tmpCorner.y > maxRotY) maxRotY = tmpCorner.y;
        }
      }
    }

    const embed = p.supportY <= yardFloorY + 0.05 ? 0.05 : p.upsideDown ? 0.16 : 0.14;
    const rootY = p.supportY - minRotY - embed;

    const carRoot = new THREE.Group();
    carRoot.position.set(p.wx, rootY, p.wz);
    carRoot.rotation.order = 'YXZ';
    carRoot.rotation.set(p.pitch, p.yaw, effRoll);
    bucket.props.add(carRoot);

    const addBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      hex: number,
      rx = 0,
      ry = 0,
      rz = 0,
      mat: THREE.Material = salvagePropMat
    ) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (mat === salvagePropMat) paintGeometryVertexColor(g, hex);
      bucket.propGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      if (rx || ry || rz) {
        m.rotation.order = 'YXZ';
        m.rotation.set(rx, ry, rz);
      }
      carRoot.add(m);
    };

    const addCyl = (
      r: number,
      h: number,
      segs: number,
      x: number,
      y: number,
      z: number,
      hex: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = paintGeometryVertexColor(new THREE.CylinderGeometry(r, r, h, segs), hex);
      bucket.propGeos.push(g);
      const m = new THREE.Mesh(g, salvagePropMat);
      m.position.set(x, y, z);
      if (rx || ry || rz) {
        m.rotation.order = 'YXZ';
        m.rotation.set(rx, ry, rz);
      }
      carRoot.add(m);
    };

    const bodyHex = p.paintHex;
    const rustHex = p.rustHex;
    const sidePanelHex = p.mismatchHex ?? bodyHex;

    // A. Steel ladder chassis rails & axles (dramatically visible when upside-down or missing wheels!)
    addBox(1.18, 0.11, carLen - 0.35, 0, 0.34, 0, COLOR_IRON);
    addCyl(0.05, 1.66, 6, 0, 0.34, 1.36, COLOR_RUST_DARK, 0, 0, Math.PI * 0.5);
    addCyl(0.055, 1.66, 6, 0, 0.34, -1.34, COLOR_RUST_DARK, 0, 0, Math.PI * 0.5);
    if (p.upsideDown) {
      // Extra undercarriage detail (differential pumpkin + rusted muffler) when belly faces skyward!
      addBox(0.24, 0.22, 0.24, 0, 0.32, -1.34, COLOR_IRON);
      addCyl(0.08, 0.72, 6, 0.30, 0.24, -0.68, COLOR_RUST_MID, Math.PI * 0.5, 0, 0);
    }

    // B. Wheels (6-sided frugal chunky tires with rusty hubs; missing wheels expose brake drums!)
    const wheelSlots: Array<[number, number, number]> = [
      [-0.86, 1.36, -1],
      [0.86, 1.36, 1],
      [-0.86, -1.34, -1],
      [0.86, -1.34, 1],
    ];
    for (let wi = 0; wi < 4; wi++) {
      const [wx, wz, side] = wheelSlots[wi];
      if (p.wheelsPresent[wi]) {
        addCyl(0.35, 0.21, 7, wx, 0.35, wz, COLOR_TIRE, 0, 0, Math.PI * 0.5);
        addCyl(0.18, 0.23, 6, wx, 0.35, wz, wi === 1 ? COLOR_RUST_MID : bodyHex, 0, 0, Math.PI * 0.5);
      } else {
        addCyl(0.16, 0.12, 6, wx - side * 0.06, 0.35, wz, COLOR_RUST_DARK, 0, 0, Math.PI * 0.5);
      }
    }

    // C. Sculpted front/rear wheel-arch fenders & running boards
    for (const side of [-1, 1] as const) {
      const fHex = side === 1 && p.mismatchHex ? COLOR_PRIMER : bodyHex;
      addBox(0.24, 0.54, 1.24, side * 0.85, 0.62, 1.38, fHex);
      addBox(0.24, 0.54, 1.24, side * 0.85, 0.62, -1.34, fHex);
      addBox(0.22, 0.10, 1.56, side * 0.84, 0.38, 0.02, COLOR_RUST_DARK);
    }

    // D. Radiator grille, crooked chrome bumpers & headlamps
    addBox(0.76, 0.68, 0.14, 0, 0.76, halfLen - 0.16, COLOR_CHROME_TARNISHED);
    addBox(0.56, 0.56, 0.06, 0, 0.76, halfLen - 0.07, COLOR_RUST_DARK);
    addBox(1.90, 0.12, 0.09, 0, 0.37, halfLen + 0.02, COLOR_CHROME_TARNISHED, 0, 0, 0.10);
    addBox(1.88, 0.12, 0.09, 0, 0.37, -halfLen - 0.01, COLOR_CHROME_TARNISHED, 0, 0, -0.07);
    addCyl(0.10, 0.20, 6, -0.64, 0.86, halfLen - 0.24, COLOR_CHROME_TARNISHED, Math.PI * 0.5, 0, 0);
    addCyl(0.10, 0.20, 6, 0.66, 0.76, halfLen - 0.22, COLOR_RUST_MID, Math.PI * 0.5 + 0.35, 0, 0.2);

    // E. Engine bay & hood (closed, propped open, or missing revealing greasy cast engine chunk!)
    if (p.missingHood) {
      addBox(1.24, 0.44, 1.22, 0, 0.62, 1.34, COLOR_IRON);
      addBox(0.46, 0.46, 0.86, 0, 0.76, 1.34, COLOR_STEEL_GREASY);
      addBox(0.34, 0.16, 0.80, 0, 1.04, 1.34, COLOR_RUST_MID);
    } else {
      addBox(1.28, 0.66, 1.32, 0, 0.76, 1.34, bodyHex);
      if (p.proppedHood) {
        addBox(1.24, 0.09, 1.30, 0, 1.36, 1.26, rustHex, -0.58, 0, 0);
        addBox(0.46, 0.40, 0.82, 0, 0.84, 1.34, COLOR_STEEL_GREASY);
      } else {
        addBox(1.10, 0.07, 1.24, 0, 1.11, 1.34, rustHex);
      }
    }

    // F. Main body & hollow-window greenhouse by archetype
    if (isVan) {
      // High-roof 1930s delivery van cargo body
      addBox(1.56, 1.48, 2.75, 0, 1.18, -0.82, bodyHex);
      addBox(1.60, 0.42, 2.55, 0, 0.68, -0.82, rustHex);
      addBox(1.38, 0.12, 2.55, 0, 1.94, -0.82, rustHex);
      // Recessed cab windshield frame
      addBox(1.48, 0.64, 0.64, 0, 0.74, 0.44, sidePanelHex);
      addBox(0.08, 0.54, 0.08, -0.68, 1.38, 0.56, bodyHex, -0.22, 0, 0);
      addBox(0.08, 0.54, 0.08, 0.68, 1.38, 0.56, bodyHex, -0.22, 0, 0);
    } else if (isPickup) {
      // Short truck cab + open wooden-slat pickup bed with scrap barrel & steel pipes!
      addBox(1.44, 0.68, 1.12, 0, 0.74, 0.08, sidePanelHex);
      for (const sx of [-0.67, 0.67]) {
        addBox(0.07, 0.56, 0.08, sx, 1.36, 0.56, bodyHex, -0.24, 0, 0);
        addBox(0.07, 0.56, 0.12, sx, 1.36, -0.44, bodyHex);
      }
      addBox(1.42, 0.58, 0.10, 0, 1.36, -0.46, bodyHex);
      addBox(1.48, 0.09, 1.16, 0, 1.66, 0.06, bodyHex);
      addBox(1.24, 0.06, 0.94, 0, 1.72, 0.06, rustHex);
      // Open cargo bed
      addBox(1.50, 0.12, 1.76, 0, 0.58, -1.36, COLOR_WOOD_SLAT);
      for (const sx of [-0.71, 0.71]) {
        addBox(0.08, 0.44, 1.76, sx, 0.84, -1.36, bodyHex);
        addBox(0.06, 0.18, 1.72, sx, 1.22, -1.36, COLOR_WOOD_SLAT);
      }
      addBox(1.44, 0.36, 0.08, 0, 0.72, -2.26, bodyHex, -0.65, 0, 0); // sagging tailgate
      addCyl(0.24, 0.72, 6, -0.26, 0.96, -1.16, COLOR_RUST_MID);
      addCyl(0.045, 1.85, 5, 0.24, 1.06, -1.48, COLOR_STEEL_GREASY, Math.PI * 0.5 - 0.18, 0.12, 0);
    } else {
      // Sedan, Taxi, or Coupe with hollow cabin pillars & bustle trunk
      const cabBackZ = isCoupe ? -0.84 : -1.18;
      const trunkLen = isCoupe ? 1.24 : 0.92;
      const trunkMidZ = cabBackZ - trunkLen * 0.5;
      // Lower cabin beltline
      addBox(1.42, 0.68, 0.68 - cabBackZ, 0, 0.74, (0.68 + cabBackZ) * 0.5, sidePanelHex);
      // Hollow cabin A / B / C pillars (lets moonlight & spotlights shine through open windows!)
      for (const sx of [-0.67, 0.67]) {
        addBox(0.07, 0.54, 0.08, sx, 1.35, 0.56, bodyHex, -0.25, 0, 0);
        if (!isCoupe) {
          addBox(0.06, 0.54, 0.09, sx, 1.35, -0.22, bodyHex);
        }
        addBox(0.07, 0.54, 0.16, sx, 1.35, cabBackZ + 0.08, bodyHex, 0.20, 0, 0);
      }
      // Interior dark bench seat silhouette
      addBox(1.18, 0.38, 0.38, 0, 0.94, -0.10, 0x3b261c);
      // Roof crown & rust patch
      const roofLen = isCoupe ? 1.34 : 1.66;
      const roofMidZ = isCoupe ? -0.10 : -0.28;
      addBox(1.46, 0.09, roofLen, 0, 1.65, roofMidZ, bodyHex);
      addBox(1.20, 0.06, roofLen - 0.24, 0, 1.71, roofMidZ, rustHex);
      // Bustle trunk deck
      addBox(1.40, 0.64, trunkLen, 0, 0.72, trunkMidZ, bodyHex);
      addBox(1.30, 0.14, trunkLen - 0.08, 0, 1.08, trunkMidZ + 0.04, rustHex, -0.20, 0, 0);

      // Broken half-windshield shard on ~40% of cars
      if (p.missingHood) {
        addBox(0.56, 0.42, 0.025, -0.32, 1.34, 0.56, 0, -0.25, 0, 0, crackedGlassMat);
      }

      // Crooked TAXI roof sign & checker stripe
      if (isTaxi) {
        addBox(0.54, 0.18, 0.22, 0.04, 1.80, 0.14, 0xd4a437, 0.10, 0.24, -0.18);
        for (const sx of [-0.725, 0.725]) {
          addBox(0.03, 0.08, 1.48, sx, 0.98, -0.20, 0x1c1a18);
        }
      }
    }

    // G. Exact rotated watertight box shadow casters (strictly aligned with carRoot matrix!)
    carRoot.updateMatrix();
    const hullH = isVan ? 1.68 : 0.86;
    const hullY = isVan ? 1.12 : 0.66;
    tmpBoxPos.set(0, hullY, 0);
    tmpBoxQuat.identity();
    tmpBoxScale.set(1.80, hullH, carLen);
    tmpLocalBoxMat.compose(tmpBoxPos, tmpBoxQuat, tmpBoxScale);
    pushMatrixBoxShadow(
      bucket.casters,
      bucket.occs,
      new THREE.Matrix4().multiplyMatrices(carRoot.matrix, tmpLocalBoxMat)
    );

    if (p.includeCabinShadow && !isVan) {
      const cabD = isPickup ? 1.18 : isCoupe ? 1.38 : 1.68;
      const cabZ = isPickup ? 0.06 : isCoupe ? -0.10 : -0.28;
      tmpBoxPos.set(0, 1.38, cabZ);
      tmpBoxScale.set(1.44, 0.62, cabD);
      tmpLocalBoxMat.compose(tmpBoxPos, tmpBoxQuat, tmpBoxScale);
      pushMatrixBoxShadow(
        bucket.casters,
        bucket.occs,
        new THREE.Matrix4().multiplyMatrices(carRoot.matrix, tmpLocalBoxMat)
      );
    }

    return rootY + maxRotY;
  };

  // =========================================================================
  // 4. Build Stacked Scrap Car Walls (2 to 3 Tiers High!)
  // =========================================================================
  const pickArchetype = (tier: number): MazeBrokenCarArchetype => {
    const r = rng();
    if (tier === 0) {
      if (r < 0.34) return 'sedan';
      if (r < 0.56) return 'pickup';
      if (r < 0.74) return 'coupe';
      if (r < 0.88) return 'taxi';
      return 'van';
    }
    if (r < 0.38) return 'sedan';
    if (r < 0.64) return 'coupe';
    if (r < 0.80) return 'pickup';
    if (r < 0.93) return 'taxi';
    return 'van';
  };

  const buildCarWallStack = (
    wx: number,
    wz: number,
    baseYaw: number,
    isPerimeter: boolean,
    isClearingWall: boolean,
    forceTall = false
  ) => {
    const bucket = pickBucket(wz);
    const numTiers = forceTall
      ? 3
      : isPerimeter || isClearingWall
        ? rng() < 0.72
          ? 3
          : 2
        : rng() < 0.48
          ? 3
          : 2;

    let supportY = yardFloorY;
    for (let tier = 0; tier < numTiers; tier++) {
      const arch = pickArchetype(tier);
      const flip = rng() < 0.5 ? 0 : Math.PI;
      const yawJit = tier === 0 ? (rng() - 0.5) * 0.14 : (rng() - 0.5) * 0.30;
      const pitch = tier === 0 ? (rng() - 0.5) * 0.05 : (rng() - 0.5) * 0.18;
      const roll = tier === 0 ? (rng() - 0.5) * 0.10 : (rng() - 0.5) * 0.24;
      const upsideDown = tier >= 1 && arch !== 'van' && rng() < (tier === 1 ? 0.22 : 0.28);

      // Slight organic horizontal stagger on upper tiers (kept tight so walls stay neat along corridors!)
      const along = tier === 0 ? 0 : (rng() - 0.5) * 0.45;
      const across = tier === 0 ? 0 : (rng() - 0.5) * 0.24;
      const sinB = Math.sin(baseYaw);
      const cosB = Math.cos(baseYaw);
      const carX = wx + sinB * along + cosB * across;
      const carZ = wz + cosB * along - sinB * across;

      const paintHex =
        arch === 'taxi'
          ? 0xb2832e
          : SCRAP_PAINT_PALETTE[Math.floor(rng() * SCRAP_PAINT_PALETTE.length)];
      const rustHex = rng() < 0.5 ? COLOR_RUST_MID : COLOR_RUST_DARK;
      const mismatchHex = rng() < 0.32 ? COLOR_PRIMER : null;

      const wheelsPresent: [boolean, boolean, boolean, boolean] = [
        rng() > 0.28,
        rng() > 0.28,
        rng() > 0.28,
        rng() > 0.28,
      ];
      if (!wheelsPresent[0] && !wheelsPresent[1] && !wheelsPresent[2] && !wheelsPresent[3]) {
        wheelsPresent[Math.floor(rng() * 4)] = true;
      }

      supportY = addStackedScrapCar(bucket, {
        wx: carX,
        wz: carZ,
        supportY,
        yaw: baseYaw + flip + yawJit,
        pitch,
        roll,
        upsideDown,
        archetype: arch,
        paintHex,
        rustHex,
        mismatchHex,
        missingHood: rng() < 0.28,
        proppedHood: rng() < 0.22,
        wheelsPresent,
        includeCabinShadow: tier === numTiers - 1 || numTiers === 2,
      });
    }
  };

  // Horizontal (E-W) stacked car walls
  for (let gz = 0; gz <= ROWS; gz++) {
    const wz = MAZE_Z0 + gz * PITCH;
    const isPerim = gz === 0 || gz === ROWS;
    for (let cx = 0; cx < COLS; cx++) {
      if (!hWall[gz][cx]) continue;
      const wx = cellCenterX(cx);
      const isClearing = (gz === 4 || gz === 7) && cx >= 3 && cx <= 5;
      // Make portal-flanking sentinel towers extra tall (3 cars high!)
      const isPortalFlank =
        (gz === 0 && (cx === 5 || cx === 7)) || (gz === ROWS && (cx === 1 || cx === 3));
      buildCarWallStack(wx, wz, Math.PI * 0.5, isPerim, isClearing, isPortalFlank);
    }
  }

  // Vertical (N-S) stacked car walls
  for (let cz = 0; cz < ROWS; cz++) {
    const wz = cellCenterZ(cz);
    for (let gx = 0; gx <= COLS; gx++) {
      if (!vWall[cz][gx]) continue;
      const wx = MAZE_X0 + gx * PITCH;
      const isPerim = gx === 0 || gx === COLS;
      const isClearing = (gx === 3 || gx === 6) && cz >= 4 && cz <= 6;
      const isPortalFlank = gx === COLS && (cz === 4 || cz === 6);
      buildCarWallStack(wx, wz, 0, isPerim, isClearing, isPortalFlank);
    }
  }

  // =========================================================================
  // 5. Merged Seam-Free Wall Colliders (zero snagging on straight corridors, zero corner leaks!)
  // =========================================================================
  // Merge contiguous horizontal wall runs
  for (let gz = 0; gz <= ROWS; gz++) {
    const wz = MAZE_Z0 + gz * PITCH;
    let cx = 0;
    while (cx < COLS) {
      if (!hWall[gz][cx]) {
        cx++;
        continue;
      }
      const startCx = cx;
      while (cx < COLS && hWall[gz][cx]) cx++;
      const minX = MAZE_X0 + startCx * PITCH - WALL_HALF_T;
      const maxX = MAZE_X0 + cx * PITCH + WALL_HALF_T;
      colliders.push({
        minX,
        maxX,
        minZ: wz - WALL_HALF_T,
        maxZ: wz + WALL_HALF_T,
        minY: -0.3,
        maxY: 5.8,
      });
    }
  }
  // Merge contiguous vertical wall runs
  for (let gx = 0; gx <= COLS; gx++) {
    const wx = MAZE_X0 + gx * PITCH;
    let cz = 0;
    while (cz < ROWS) {
      if (!vWall[cz][gx]) {
        cz++;
        continue;
      }
      const startCz = cz;
      while (cz < ROWS && vWall[cz][gx]) cz++;
      const minZ = MAZE_Z0 + startCz * PITCH - WALL_HALF_T;
      const maxZ = MAZE_Z0 + cz * PITCH + WALL_HALF_T;
      colliders.push({
        minX: wx - WALL_HALF_T,
        maxX: wx + WALL_HALF_T,
        minZ,
        maxZ,
        minY: -0.3,
        maxY: 5.8,
      });
    }
  }

  // =========================================================================
  // 6. Dense Scrap Corner Plugs at Wall Junctions (seals visual gaps between cars!)
  // =========================================================================
  for (let gz = 0; gz <= ROWS; gz++) {
    for (let gx = 0; gx <= COLS; gx++) {
      let incident = 0;
      if (gx > 0 && hWall[gz][gx - 1]) incident++;
      if (gx < COLS && hWall[gz][gx]) incident++;
      if (gz > 0 && vWall[gz - 1][gx]) incident++;
      if (gz < ROWS && vWall[gz][gx]) incident++;
      if (incident < 2) continue;

      const vx = MAZE_X0 + gx * PITCH;
      const vz = MAZE_Z0 + gz * PITCH;
      const b = pickBucket(vz);
      const jitterYaw = rng() * Math.PI * 2;

      // Stack of 3–4 worn tires + leaning rusted corrugated plate / salvaged hood tucked strictly inside ±0.85m
      const tireCount = 3 + Math.floor(rng() * 3);
      for (let ti = 0; ti < tireCount; ti++) {
        const tx = vx + (rng() - 0.5) * 0.28;
        const tz = vz + (rng() - 0.5) * 0.28;
        addPropCyl(
          b.props,
          b.propGeos,
          tx,
          yardFloorY + 0.14 + ti * 0.26,
          tz,
          0.37,
          0.37,
          0.24,
          7,
          COLOR_TIRE,
          (rng() - 0.5) * 0.12,
          rng() * Math.PI,
          (rng() - 0.5) * 0.12
        );
      }
      // Tilted rusted sheet-metal fender/hood wedged into the junction gap
      addPropBox(
        b.props,
        b.propGeos,
        vx + (rng() - 0.5) * 0.35,
        yardFloorY + 1.35 + rng() * 0.55,
        vz + (rng() - 0.5) * 0.35,
        0.10,
        1.55,
        1.15,
        rng() < 0.5 ? COLOR_RUST_MID : COLOR_RUST_DARK,
        (rng() - 0.5) * 0.32,
        jitterYaw,
        (rng() - 0.5) * 0.28
      );
      if (rng() < 0.45) {
        addOilDrum(
          b.props,
          b.propGeos,
          vx + (rng() - 0.5) * 0.45,
          yardFloorY,
          vz + (rng() - 0.5) * 0.45,
          rng() < 0.5 ? COLOR_RUST_MID : 0x3b4d44,
          false,
          jitterYaw
        );
      }
    }
  }

  // =========================================================================
  // 7. Walk-Under Overpass Scrap Car Bridges Inside the Labyrinth (3–4 dramatic tunnels!)
  // =========================================================================
  interface BridgeCand {
    wx: number;
    wz: number;
    yaw: number;
    spanX: boolean;
  }
  const bridgeCands: BridgeCand[] = [];
  for (let gz = 1; gz < ROWS; gz++) {
    for (let cx = 1; cx < COLS - 1; cx++) {
      if (hWall[gz][cx]) continue;
      if (isClearingCell(cx, gz - 1) || isClearingCell(cx, gz)) continue;
      if (hWall[gz][cx - 1] && hWall[gz][cx + 1]) {
        bridgeCands.push({
          wx: cellCenterX(cx),
          wz: MAZE_Z0 + gz * PITCH,
          yaw: Math.PI * 0.5,
          spanX: true,
        });
      }
    }
  }
  for (let cz = 1; cz < ROWS - 1; cz++) {
    for (let gx = 1; gx < COLS; gx++) {
      if (vWall[cz][gx]) continue;
      if (isClearingCell(gx - 1, cz) || isClearingCell(gx, cz)) continue;
      if (vWall[cz - 1][gx] && vWall[cz + 1][gx]) {
        bridgeCands.push({
          wx: MAZE_X0 + gx * PITCH,
          wz: cellCenterZ(cz),
          yaw: 0,
          spanX: false,
        });
      }
    }
  }
  for (let i = bridgeCands.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = bridgeCands[i];
    bridgeCands[i] = bridgeCands[j];
    bridgeCands[j] = tmp;
  }

  const chosenBridges: BridgeCand[] = [];
  for (const bc of bridgeCands) {
    if (chosenBridges.length >= 4) break;
    // Keep overpass bridges well spaced (>= 14m apart)
    const tooClose = chosenBridges.some(
      (o) => Math.hypot(o.wx - bc.wx, o.wz - bc.wz) < 14.0
    );
    if (tooClose) continue;
    chosenBridges.push(bc);

    const b = pickBucket(bc.wz);
    const beamY = 3.16;
    const beamLen = 6.4;
    // Ground-anchored timber trestle posts tucked cleanly inside flanking car stacks (±2.42m -> keeps 3.24m corridor wide open!)
    for (const endSgn of [-1, 1] as const) {
      for (const off of [-0.62, 0.62]) {
        const px = bc.spanX ? bc.wx + endSgn * 2.42 : bc.wx + off;
        const pz = bc.spanX ? bc.wz + off : bc.wz + endSgn * 2.42;
        addWorldBox(
          b.bake,
          b.tmpGeos,
          b.casters,
          b.occs,
          px,
          beamY * 0.5,
          pz,
          0.22,
          beamY,
          0.22,
          darkTimberMat,
          4,
          true
        );
      }
    }
    // Twin weathered timber bridge beams spanning solidly between flanking trestles (3.04m clear walk-under headroom!)
    for (const off of [-0.62, 0.62]) {
      const bx = bc.spanX ? bc.wx : bc.wx + off;
      const bz = bc.spanX ? bc.wz + off : bc.wz;
      addWorldBox(
        b.bake,
        b.tmpGeos,
        b.casters,
        b.occs,
        bx,
        beamY,
        bz,
        bc.spanX ? beamLen : 0.22,
        0.24,
        bc.spanX ? 0.22 : beamLen,
        darkTimberMat,
        4,
        true
      );
    }

    // Perched scrap car bridging overhead!
    addStackedScrapCar(b, {
      wx: bc.wx,
      wz: bc.wz,
      supportY: beamY + 0.14,
      yaw: bc.yaw + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.12,
      pitch: (rng() - 0.5) * 0.08,
      roll: (rng() - 0.5) * 0.14,
      upsideDown: rng() < 0.35,
      archetype: rng() < 0.5 ? 'sedan' : 'coupe',
      paintHex: SCRAP_PAINT_PALETTE[Math.floor(rng() * SCRAP_PAINT_PALETTE.length)],
      rustHex: COLOR_RUST_MID,
      mismatchHex: rng() < 0.4 ? COLOR_PRIMER : null,
      missingHood: rng() < 0.35,
      proppedHood: false,
      wheelsPresent: [true, false, true, false],
      includeCabinShadow: true,
    });

    // Overhead-only collider (minY = 3.05 -> player walks cleanly underneath!)
    colliders.push({
      minX: bc.wx - (bc.spanX ? 2.5 : 1.05),
      maxX: bc.wx + (bc.spanX ? 2.5 : 1.05),
      minZ: bc.wz - (bc.spanX ? 1.05 : 2.5),
      maxZ: bc.wz + (bc.spanX ? 1.05 : 2.5),
      minY: 3.05,
      maxY: 5.3,
    });
    rainShelters.push({
      minX: bc.wx - (bc.spanX ? 2.4 : 1.15),
      maxX: bc.wx + (bc.spanX ? 2.4 : 1.15),
      minY: 0,
      maxY: 5.2,
      minZ: bc.wz - (bc.spanX ? 1.15 : 2.4),
      maxZ: bc.wz + (bc.spanX ? 1.15 : 2.4),
    });
  }

  // =========================================================================
  // 8. North Main Entrance Portal (beside West Auto Wrecking Lot), East Cut & South Exit
  // =========================================================================
  {
    // --- 8A. North Main Portal at hWall[0][6] (x = -134.2, dz = +38.0) ---
    const pX = cellCenterX(6); // -134.2
    const pZ = MAZE_Z0; // Z0 + 38.0
    const postHalfSpan = 2.05; // 4.1m clear portal opening!
    const lintelY = 4.05;

    for (const sgn of [-1, 1] as const) {
      const px = pX + sgn * postHalfSpan;
      addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, px, 2.15, pZ, 0.36, 4.3, 0.36, darkTimberMat, 4, true);
      addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, px - sgn * 0.55, 3.45, pZ, 1.35, 0.22, 0.22, darkTimberMat, 3, true, 0, 0, sgn * 0.68);
      addWorldAabbCollider(px, pZ, 0.26, 0.26, 4.3, 0);
    }
    // Heavy twin timber lintel beams supporting the perched gateway car!
    addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, pX, lintelY, pZ - 0.55, 5.4, 0.34, 0.32, darkTimberMat, 5, true);
    addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, pX, lintelY, pZ + 0.55, 5.4, 0.34, 0.32, darkTimberMat, 5, true);
    addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, pX, lintelY + 0.24, pZ, 5.6, 0.14, 1.85, rustedTinMat, 5, true);

    // Double-sided weathered portal signboard bolted squarely onto the timber lintel faces (bottom Y = 3.38m -> generous headroom!)
    for (const sgn of [-1, 1] as const) {
      const sg = new THREE.BoxGeometry(3.85, 0.88, 0.07);
      north.tmpGeos.push(sg);
      const sm = new THREE.Mesh(sg, mazePortalSignMat);
      sm.position.set(pX, 3.82, pZ + sgn * 0.75);
      if (sgn < 0) sm.rotation.y = Math.PI;
      sm.receiveShadow = true;
      north.bake.add(sm);
    }

    // Iconic battered red 1930s coupe perched crookedly ON TOP OF THE PORTAL ARCH!
    addStackedScrapCar(north, {
      wx: pX,
      wz: pZ,
      supportY: lintelY + 0.32,
      yaw: Math.PI * 0.5 + 0.14,
      pitch: -0.06,
      roll: 0.11,
      upsideDown: false,
      archetype: 'coupe',
      paintHex: 0x7a2622,
      rustHex: COLOR_RUST_LIGHT,
      mismatchHex: COLOR_PRIMER,
      missingHood: false,
      proppedHood: true,
      wheelsPresent: [true, false, true, true],
      includeCabinShadow: true,
    });
    colliders.push({
      minX: pX - 2.6,
      maxX: pX + 2.6,
      minZ: pZ - 1.15,
      maxZ: pZ + 1.15,
      minY: 3.3,
      maxY: 6.2,
    });
    rainShelters.push({
      minX: pX - 2.6,
      maxX: pX + 2.6,
      minY: 0,
      maxY: 6.0,
      minZ: pZ - 1.25,
      maxZ: pZ + 1.25,
    });

    // Twin warm gooseneck lamps mounted onto the portal lintel welcoming visitors from the West Auto Wrecking Lot
    addGooseneckLamp(north.bake, north.tmpGeos, pX - 1.55, 4.18, pZ - 0.72, 0, -1, true, 13, 20);
    addGooseneckLamp(north.bake, north.tmpGeos, pX + 1.55, 4.18, pZ - 0.72, 0, -1, true, 13, 20);

    // Featured Hero Wreck parked out front on the NW entrance apron (clear of portal & Chunk D!)
    buildBrokenVintageCar(north.cars, north.casters, north.occs, north.bake, north.tmpGeos, {
      wx: -146.5,
      wz: Z0 + 34.4,
      baseY: yardFloorY,
      yaw: 1.22,
      archetype: 'taxi',
      paintHex: 0xb68632,
      mismatchDoorHex: 0x5d2822,
      rustTintHex: 0x7b4724,
      seatHex: 0x563222,
      wheelsPresent: [false, true, true, false],
      hoodMode: 'propped',
      hasEngine: true,
      openDriverDoorRad: 0.58,
      openPassDoorRad: 0.0,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: -1,
      rollRad: 0.07,
      pitchRad: 0.02,
      onCribbing: true,
      spareWheelOnGroundSide: 1,
      priceText: '$8 CAB|MAZE GATE',
    });

    // --- 8B. East Trackside Cut Timber Frame at vWall[5][COLS] (x = -120.7, dz = +67.7) ---
    const eX = MAZE_X0 + COLS * PITCH; // -120.7
    const eZ = cellCenterZ(5); // Z0 + 67.7
    for (const sgn of [-1, 1] as const) {
      addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, eX, 1.95, eZ + sgn * 1.95, 0.30, 3.9, 0.30, darkTimberMat, 4, true);
      addWorldAabbCollider(eX, eZ + sgn * 1.95, 0.22, 0.22, 3.9, 0);
    }
    addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, eX, 3.85, eZ, 0.34, 0.30, 4.4, darkTimberMat, 4, true);
    addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, eX, 4.08, eZ, 0.95, 0.12, 4.6, corrugatedTinMat, 4, true);
    addGooseneckLamp(north.bake, north.tmpGeos, eX + 0.22, 3.55, eZ, 1, 0, true, 11, 18);

    // --- 8C. South Wilderness Back Exit Frame & Lamp at hWall[ROWS][2] (x = -155.8, dz = +97.4) ---
    const sX = cellCenterX(2); // -155.8
    const sZ = MAZE_Z0 + ROWS * PITCH; // Z0 + 97.4
    for (const sgn of [-1, 1] as const) {
      addWorldBox(south.bake, south.tmpGeos, south.casters, south.occs, sX + sgn * 1.95, 1.95, sZ, 0.30, 3.9, 0.30, darkTimberMat, 4, true);
      addWorldAabbCollider(sX + sgn * 1.95, sZ, 0.22, 0.22, 3.9, 0);
    }
    addWorldBox(south.bake, south.tmpGeos, south.casters, south.occs, sX, 3.85, sZ, 4.4, 0.30, 0.34, darkTimberMat, 4, true);
    addGooseneckLamp(south.bake, south.tmpGeos, sX, 3.55, sZ + 0.22, 0, 1, true, 11, 18);
  }

  // =========================================================================
  // 9. Central Clearing Centerpiece: Timber Derrick Hoist, Dangling Wreck & Hero Cars
  //    Clearing spans cells cx ∈ [3..5], cz ∈ [4..6] -> center (-145.0, Z0 + 67.7)
  // =========================================================================
  const clearX = cellCenterX(4); // -145.0
  const clearZ = cellCenterZ(5); // Z0 + 67.7
  {
    const cb = north; // clearZ = Z0 + 67.7 < SPLIT_Z (Z0 + 68.0)

    // Central scrap mound beneath the derrick hoist
    addDetailedScrapHeap(cb.props, cb.propGeos, cb.casters, cb.occs, clearX + 0.3, yardFloorY, clearZ + 0.4, 2.35, 1.55, rng);

    // Helper: add a structural beam or rod connecting two exact 3D world points (zero floating/misaligned struts!)
    const addBeamBetween = (
      b: ChunkBuckets,
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      thickness: number,
      mat: THREE.Material,
      castShadow = true
    ) => {
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const len = Math.hypot(dx, dy, dz);
      if (len < 0.05) return;
      const horiz = Math.hypot(dx, dz);
      const rotY = Math.atan2(dx, dz);
      const rotX = -Math.atan2(dy, horiz);
      addWorldBox(
        b.bake,
        b.tmpGeos,
        b.casters,
        b.occs,
        (ax + bx) * 0.5,
        (ay + by) * 0.5,
        (az + bz) * 0.5,
        thickness,
        thickness,
        len,
        mat,
        4,
        castShadow,
        rotX,
        rotY,
        0
      );
    };

    // Heavy Timber & Steel Junkyard A-Frame Derrick Mast rising 7.7m in the clearing center!
    const mastX = clearX - 1.55;
    const mastZ = clearZ - 1.15;
    addWorldBox(cb.bake, cb.tmpGeos, cb.casters, cb.occs, mastX, 3.85, mastZ, 0.34, 7.7, 0.34, darkTimberMat, 4, true);
    addWorldAabbCollider(mastX, mastZ, 0.30, 0.30, 7.7, 0);
    // Heavy counterweight timber ballast box at foot of derrick
    const ballX = mastX - 1.55;
    const ballZ = mastZ - 1.45;
    addWorldBox(cb.bake, cb.tmpGeos, cb.casters, cb.occs, ballX, yardFloorY + 0.65, ballZ, 1.55, 1.30, 1.55, agedWoodMat, 4, true);
    addWorldAabbCollider(ballX, ballZ, 0.82, 0.82, 1.35, 0);
    // Twin angled back-stay braces anchored cleanly from upper mast into counterweight ballast crib
    addBeamBetween(cb, mastX, 6.25, mastZ, ballX + 0.35, yardFloorY + 1.15, ballZ - 0.35, 0.22, darkTimberMat, true);
    addBeamBetween(cb, mastX, 6.25, mastZ, ballX - 0.35, yardFloorY + 1.15, ballZ + 0.35, 0.22, darkTimberMat, true);

    // Angled steel derrick boom reaching cleanly from mast pivot to hoist tip over clearing center!
    const tipX = clearX + 1.05;
    const tipY = 6.35;
    const tipZ = clearZ + 0.75;
    addBeamBetween(cb, mastX, 2.25, mastZ, tipX, tipY, tipZ, 0.28, darkIronMat, true);
    // Tension tie-rod connecting mast crown straight to boom tip
    addBeamBetween(cb, mastX, 7.50, mastZ, tipX, tipY, tipZ, 0.08, darkIronMat, false);

    // Pulley sheave block & hanging heavy chain cable down to dangling car!
    addWorldBox(cb.bake, cb.tmpGeos, cb.casters, cb.occs, tipX, tipY - 0.22, tipZ, 0.36, 0.48, 0.28, darkIronMat, 3, true);
    addWorldCyl(cb.bake, cb.tmpGeos, tipX, 5.25, tipZ, 0.04, 0.04, 1.80, 6, darkIronMat);
    // Spreader bar & twin sling straps gripping the suspended coupe roof cleanly!
    const spreadY = 4.35;
    addWorldBox(cb.bake, cb.tmpGeos, cb.casters, cb.occs, tipX, spreadY, tipZ, 0.14, 0.14, 2.05, darkIronMat, 3, true, 0, -0.55, 0);
    const sSin = Math.sin(-0.55);
    const sCos = Math.cos(-0.55);
    for (const endOff of [-0.90, 0.90]) {
      const sx = tipX + sSin * endOff;
      const sz = tipZ + sCos * endOff;
      addWorldCyl(cb.bake, cb.tmpGeos, sx, spreadY - 0.32, sz, 0.025, 0.025, 0.68, 5, darkIronMat);
    }

    // Dangling 1930s coupe hulk suspended precariously 2.65m off the ground!
    addStackedScrapCar(cb, {
      wx: tipX,
      wz: tipZ,
      supportY: 2.55,
      yaw: -0.55,
      pitch: 0.20,
      roll: -0.14,
      upsideDown: false,
      archetype: 'coupe',
      paintHex: 0x354e59,
      rustHex: COLOR_RUST_LIGHT,
      mismatchHex: 0x7a3026,
      missingHood: true,
      proppedHood: false,
      wheelsPresent: [false, true, false, false],
      includeCabinShadow: true,
    });
    // High collider for dangling car (minY = 2.45 -> players can walk right past below/around!)
    colliders.push({
      minX: tipX - 1.85,
      maxX: tipX + 1.85,
      minZ: tipZ - 1.85,
      maxZ: tipZ + 1.85,
      minY: 2.45,
      maxY: 4.8,
    });

    // Two detailed hero broken cars tucked cleanly into SW & SE corners of the clearing
    // (leaving wide >= 4.2m walkways around the derrick ballast crib and to both West and South gateways!)
    buildBrokenVintageCar(south.cars, south.casters, south.occs, south.bake, south.tmpGeos, {
      wx: clearX - 4.6,
      wz: clearZ + 4.6,
      baseY: yardFloorY,
      yaw: 2.38,
      archetype: 'sedan',
      paintHex: 0x2a3e54,
      mismatchDoorHex: 0x6f6860,
      rustTintHex: 0x7d4527,
      seatHex: 0x513122,
      wheelsPresent: [true, false, false, true],
      hoodMode: 'missing',
      hasEngine: true,
      openDriverDoorRad: 0.45,
      openPassDoorRad: 0.0,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: 1,
      rollRad: -0.07,
      pitchRad: 0.03,
      onCribbing: false,
      spareWheelOnGroundSide: -1,
      priceText: '$6 SEDAN|MAZE CENTER',
    });

    buildBrokenVintageCar(south.cars, south.casters, south.occs, south.bake, south.tmpGeos, {
      wx: clearX + 4.2,
      wz: clearZ + 4.3,
      baseY: yardFloorY,
      yaw: -2.28,
      archetype: 'pickup',
      paintHex: 0x4b5239,
      rustTintHex: 0x824426,
      seatHex: 0x563422,
      wheelsPresent: [true, true, false, true],
      hoodMode: 'propped',
      hasEngine: true,
      openDriverDoorRad: 0.0,
      openPassDoorRad: 0.55,
      brokenWindshield: false,
      tiltedBumper: true,
      missingHeadlampSide: -1,
      rollRad: 0.06,
      pitchRad: -0.02,
      onCribbing: true,
      spareWheelOnGroundSide: 0,
      priceText: '$9 TRUCK|DIG IT OUT',
    });

    // Tall central floodlight mast beside derrick + mounted cross-arm for the clearing spotlight
    const lampMastX = clearX + 3.2;
    const lampMastZ = clearZ - 3.6;
    addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, lampMastX, 4.15, lampMastZ, 0.24, 8.3, 0.24, darkTimberMat, 4, true);
    addWorldAabbCollider(lampMastX, lampMastZ, 0.20, 0.20, 8.3, 0);
    addGooseneckLamp(north.bake, north.tmpGeos, lampMastX, 7.65, lampMastZ, -1, 1, true, 15, 28);
    // Horizontal mounting arm extending from mast to clearing spotlight shade at (clearX + 2.4, 7.60, clearZ - 2.8)
    addBeamBetween(north, lampMastX, 7.65, lampMastZ, clearX + 2.4, 7.65, clearZ - 2.8, 0.10, darkIronMat, false);

    // North portal-side floodlight pole + horizontal mounting arm supporting the portal spotlight
    const pPoleX = cellCenterX(6) + 2.85;
    const pPoleZ = MAZE_Z0 - 2.5;
    addWorldBox(north.bake, north.tmpGeos, north.casters, north.occs, pPoleX, 3.1, pPoleZ, 0.22, 6.2, 0.22, darkTimberMat, 4, true);
    addWorldAabbCollider(pPoleX, pPoleZ, 0.20, 0.20, 6.2, 0);
    addBeamBetween(north, pPoleX, 5.75, pPoleZ, cellCenterX(6) + 1.35, 5.75, pPoleZ, 0.10, darkIronMat, false);
  }

  // =========================================================================
  // 10. Dead-End Salvage Alcoves & Interior Wayfinding Pole Lamps
  // =========================================================================
  const deadEndLabels = [
    'DEAD END|SCRAP ONLY',
    'NO WAY OUT|CAR STACKS',
    'TURN BACK|V8 PILE',
    'WATCH HEAD|LOOSE IRON',
    'PARTS LOT|KEEP DIGGING',
    'RUST ALLEY|DEAD END',
  ];
  let deadEndCount = 0;

  for (let cz = 0; cz < ROWS; cz++) {
    for (let cx = 0; cx < COLS; cx++) {
      if (isClearingCell(cx, cz)) continue;
      if ((cx === 6 && cz === 0) || (cx === 8 && cz === 5) || (cx === 2 && cz === 10)) continue;

      const closedN = hWall[cz][cx];
      const closedS = hWall[cz + 1][cx];
      const closedW = vWall[cz][cx];
      const closedE = vWall[cz][cx + 1];
      const closedCount = (closedN ? 1 : 0) + (closedS ? 1 : 0) + (closedW ? 1 : 0) + (closedE ? 1 : 0);
      if (closedCount !== 3 || deadEndCount >= 6) continue;

      // Determine the single open direction so we tuck the dead-end prop cleanly against the BACK wall!
      let backDx = 0;
      let backDz = 0;
      let faceYaw = 0;
      if (!closedN) {
        backDz = 1;
        faceYaw = Math.PI;
      } else if (!closedS) {
        backDz = -1;
        faceYaw = 0;
      } else if (!closedW) {
        backDx = 1;
        faceYaw = -Math.PI * 0.5;
      } else {
        backDx = -1;
        faceYaw = Math.PI * 0.5;
      }

      const px = cellCenterX(cx) + backDx * 1.15;
      const pz = cellCenterZ(cz) + backDz * 1.15;
      const b = pickBucket(pz);

      if (deadEndCount % 3 === 0) {
        addDetailedEngineBlock(b.props, b.propGeos, px, yardFloorY, pz, faceYaw + 0.3, true);
        pushBoxShadow(b.casters, b.occs, px, yardFloorY + 0.48, pz, 1.05, 0.96, 1.05, 0, faceYaw + 0.3, 0);
      } else if (deadEndCount % 3 === 1) {
        addOilDrum(b.props, b.propGeos, px - 0.32, yardFloorY, pz, COLOR_RUST_MID, false, faceYaw);
        addOilDrum(b.props, b.propGeos, px + 0.36, yardFloorY, pz + 0.15, 0x3b4d44, true, faceYaw + 0.6);
        pushBoxShadow(b.casters, b.occs, px, yardFloorY + 0.45, pz, 1.15, 0.90, 0.85, 0, faceYaw, 0);
      } else {
        // Leaning tire stack & cinder block
        for (let ti = 0; ti < 3; ti++) {
          addPropCyl(b.props, b.propGeos, px, yardFloorY + 0.14 + ti * 0.25, pz, 0.36, 0.36, 0.23, 7, COLOR_TIRE);
        }
        addPropBox(b.props, b.propGeos, px + 0.48, yardFloorY + 0.16, pz, 0.36, 0.32, 0.24, COLOR_CINDER, 0, 0.4, 0);
        pushBoxShadow(b.casters, b.occs, px, yardFloorY + 0.42, pz, 0.85, 0.84, 0.85, 0, 0, 0);
      }

      // Hand-painted weathered wooden warning stake facing into the corridor
      const sx = px - backDx * 0.45 + backDz * 0.65;
      const sz = pz - backDz * 0.45 - backDx * 0.65;
      addWorldBox(b.bake, b.tmpGeos, b.casters, b.occs, sx, yardFloorY + 0.64, sz, 0.08, 1.28, 0.08, agedWoodMat, 3, true, 0, faceYaw, 0.05);
      const boardMat = getPriceSignMat(deadEndLabels[deadEndCount % deadEndLabels.length]);
      const boardGeo = new THREE.BoxGeometry(0.96, 0.46, 0.045);
      b.tmpGeos.push(boardGeo);
      const board = new THREE.Mesh(boardGeo, boardMat);
      board.position.set(sx, yardFloorY + 1.26, sz);
      board.rotation.order = 'YXZ';
      board.rotation.set(-0.06, faceYaw + 0.15, 0.04);
      board.receiveShadow = true;
      b.bake.add(board);

      deadEndCount++;
    }
  }

  // Two atmospheric warm yard light poles guaranteed to sit inside solid wall vertices (never in an open walkway!)
  const pickSolidVertexNear = (
    targetGx: number,
    targetGz: number
  ): [number, number] => {
    let bestGx = targetGx;
    let bestGz = targetGz;
    let bestDist = Infinity;
    for (let gz = 1; gz < ROWS; gz++) {
      for (let gx = 1; gx < COLS; gx++) {
        let inc = 0;
        if (hWall[gz][gx - 1]) inc++;
        if (hWall[gz][gx]) inc++;
        if (vWall[gz - 1][gx]) inc++;
        if (vWall[gz][gx]) inc++;
        if (inc < 2) continue;
        const d = Math.hypot(gx - targetGx, gz - targetGz);
        if (d < bestDist) {
          bestDist = d;
          bestGx = gx;
          bestGz = gz;
        }
      }
    }
    return [MAZE_X0 + bestGx * PITCH, MAZE_Z0 + bestGz * PITCH];
  };

  const poleA = pickSolidVertexNear(2, 3);
  const poleB = pickSolidVertexNear(7, 8);
  const interiorPoles: Array<[number, number, number, number]> = [
    [poleA[0], poleA[1], 1, 1],
    [poleB[0], poleB[1], -1, -1],
  ];
  for (const [lx, lz, dx, dz] of interiorPoles) {
    const b = pickBucket(lz);
    addWorldBox(b.bake, b.tmpGeos, b.casters, b.occs, lx, 3.6, lz, 0.22, 7.2, 0.22, darkTimberMat, 4, true);
    addGooseneckLamp(b.bake, b.tmpGeos, lx, 6.75, lz, dx, dz, true, 12, 22);
  }

  // =========================================================================
  // 11. Pre-Baked Perspective-Shadowed Spotlights (North Portal + Central Clearing)
  // =========================================================================
  const allMazeOccs = [...north.occs, ...south.occs];
  // 1. North Maze Entrance Portal overhead spotlight (mounted cleanly on portal pole cross-arm!)
  addShadowedMarketConeLight(
    north.occs,
    north.bake,
    north.tmpGeos,
    cellCenterX(6) + 1.35,
    5.45,
    MAZE_Z0 - 2.5,
    -0.26,
    -0.91,
    0.32,
    30,
    62,
    22.0,
    0xffc276,
    0.45,
    0.22
  );
  // 2. Central Clearing derrick floodlight (mounted cleanly on central mast cross-arm!)
  addShadowedMarketConeLight(
    allMazeOccs,
    north.bake,
    north.tmpGeos,
    clearX + 2.4,
    7.35,
    clearZ - 2.8,
    -0.24,
    -0.94,
    0.24,
    34,
    66,
    26.0,
    0xffbe70,
    0.48,
    0.22
  );

  // Register overall sky obstacle envelope for the towering car stacks & central derrick
  skyObstacles.push({
    minX: MAZE_PAD_MIN_X,
    maxX: MAZE_PAD_MAX_X,
    minZ: Z0 + MAZE_PAD_MIN_DZ,
    maxZ: Z0 + MAZE_PAD_MAX_DZ,
    minY: 0,
    maxY: 8.6,
  });

  // =========================================================================
  // 12. Finalize North & South Spatial Chunks (2 ultra-frugal chunks!)
  // =========================================================================
  finalizeChunk(
    'ScrapCarMazeNorth',
    north.bake,
    north.tmpGeos,
    north.props,
    north.propGeos,
    north.cars,
    north.casters,
    padMidX,
    Z0 + 50.0,
    38.0
  );
  finalizeChunk(
    'ScrapCarMazeSouth',
    south.bake,
    south.tmpGeos,
    south.props,
    south.propGeos,
    south.cars,
    south.casters,
    padMidX,
    Z0 + 86.0,
    38.0
  );
}
