import * as THREE from 'three';
import {
  CollisionBox,
  ConeLightData,
  LightAnchor,
  RainShelterBox,
  StaticOccluderRecord,
} from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  appendBoxToRaw,
  buildOccluderTemplate,
  buildStaticOccluderRecord,
  buildStaticShadowVolumeGeometry,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  SKI_CHALET_BASE_X,
  SKI_CHALET_BASE_Z,
  SKI_CHALET_SHELF_X,
  SKI_CHALET_SHELF_Z,
  SKI_CHALET_UPPER_X,
  SKI_CHALET_UPPER_Z,
  getMountainHeightAt,
  getSkiChaletTerraceY,
} from './mountains';
import { applyBoxWorldUVs, bakeGroupToParts } from './shared';

/**
 * Alpine Ski Chalet & Detachable-Grip Circulating Aerial Cable Car ("Nordic Ridge Aerial Cableway")
 *
 * Situated immediately west of Silver Line Mountain Station (Sector 100 Siding, x = -105, z = -7000):
 * - Base Station on the flat valley gravel floor at (-158, 0, -7000), connected west from the
 *   Silver Zephyr West Platform by a lantern-lit alpine footpath.
 * - 4 steel lattice mountain support pylons carrying twin catenary haul cables up the western
 *   shoulder of the Northern Cordillera to the Summit Ski Chalet & Upper Station (~200-275m elev).
 * - 10 detachable-grip alpine cable cars circulating continuously around both station bullwheels:
 *   they decelerate cleanly to 0.85 m/s with doors wide open as they rotate around each station
 *   platform so players can easily walk in/out, then clamp onto the haul cable and accelerate back
 *   up to 11.5 m/s line speed.
 * - Real 2-axis damped pendulum dynamics swing each cabin fore-aft under launch/braking acceleration
 *   and side-to-side/fore-aft in alpine wind gusts high up the mountain slope.
 * - Strictly renders with standard city block fog and distance culling (<= 285m, `fog: true`,
 *   `applyDistanceFade`) — never bypasses fog from distant blocks.
 */

// Standard block visibility & shadow cutoffs (identical to normal blocks in cityGenerator.ts)
const MAX_VISIBLE_DIST = 285.0;
const MAX_VISIBLE_DIST_SQ = MAX_VISIBLE_DIST * MAX_VISIBLE_DIST;
const MAX_SHADOW_DIST = 225.0;
const MAX_SHADOW_DIST_SQ = MAX_SHADOW_DIST * MAX_SHADOW_DIST;

// Cableway centerline & station dimensions
const LINE_DX = SKI_CHALET_UPPER_X - SKI_CHALET_BASE_X; // -112.0
const LINE_DZ = SKI_CHALET_UPPER_Z - SKI_CHALET_BASE_Z; // -430.0
const LINE_HORIZ_LEN = Math.hypot(LINE_DX, LINE_DZ); // 444.347m
const LINE_UX = LINE_DX / LINE_HORIZ_LEN; // Uphill unit X (-0.252055)
const LINE_UZ = LINE_DZ / LINE_HORIZ_LEN; // Uphill unit Z (-0.967713)
const LINE_RX = -LINE_UZ; // Right-of-uphill unit X (+0.967713, ENE)
const LINE_RZ = LINE_UX; // Right-of-uphill unit Z (-0.252055)
const LINE_YAW = Math.atan2(-LINE_UX, -LINE_UZ); // +0.2548 rad (local -Z = uphill, local +X = right)

const R_WHEEL = 3.6; // Station bullwheel radius (7.2m cable separation)
const ST_STRAIGHT = 5.5; // Slow straight boarding apron entering/leaving each bullwheel
const ACCEL_LEN = 18.0; // Launch acceleration / arrival deceleration chute length
const PORTAL_U_BASE = ST_STRAIGHT + ACCEL_LEN; // 23.5m uphill from base bullwheel center
const PORTAL_U_UPPER = LINE_HORIZ_LEN - (ST_STRAIGHT + ACCEL_LEN); // ~420.85m

const V_STATION = 0.85; // Gentle boarding crawl speed around station bullwheels (m/s)
const V_LINE = 11.5; // Brisk alpine mountain haul cable speed (m/s)
const NUM_CARS = 10; // Evenly spaced in time (~14s interval; 1-2 cars rotating in each station!)

// Cabin physical geometry (pivot at cable grip carriage; cabin hangs beneath)
const CABIN_LEN = 2.6;
const CABIN_HALF_LEN = CABIN_LEN * 0.5; // 1.30m
const CABIN_W = 2.1;
const CABIN_HALF_W = CABIN_W * 0.5; // 1.05m
const CABIN_H = 2.32;
const HANGER_LEN = 2.58;
const CAR_DROP = CABIN_H + HANGER_LEN; // 4.90m from cable/rail pivot down to cabin floor

const BASE_DECK_Y = 0.9;
const BASE_CABLE_Y = BASE_DECK_Y + 0.04 + CAR_DROP; // 5.84m

// Station curved boarding platform radii (outer wrap-around platform facing cabin's +localRight door)
const R_PLAT_INNER = 4.86; // Clears 3.6 + 1.05 cabin width & rotating corners cleanly (~0.21m gap)
const R_PLAT_OUTER = 9.0;

// Pendulum physics parameters
const PENDULUM_OMEGA = Math.sqrt(9.81 / 2.65); // ~1.92 rad/s (3.27s natural swing period)
const PENDULUM_ZETA = 0.16;
const MAX_PITCH_RAD = 0.34; // ~19.5 deg
const MAX_ROLL_RAD = 0.24; // ~13.7 deg

// Chalet footprint in upper-station local (r, u) coordinates (relative to BASE bullwheel)
const UPPER_U = LINE_HORIZ_LEN;
const CHALET_VERANDA_U0 = UPPER_U + R_PLAT_OUTER; // U + 9.0
const CHALET_WALL_SOUTH_U = UPPER_U + 13.0;
const CHALET_WALL_NORTH_U = UPPER_U + 25.0;
const CHALET_R_MIN = -10.5;
const CHALET_R_MAX = 8.5;
const CHALET_DOOR_R_CENTER = -1.0;
const CHALET_DOOR_HALF_W = 1.65;
const CHALET_FLOOR_OFFSET = 0.1;

export interface CableCarRiderState {
  carIdx: number;
  floorX: number;
  floorY: number;
  floorZ: number;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  yaw: number;
  speed: number;
  doorOpen: number;
  inStation: 'base' | 'upper' | null;
  phaseLabel: string;
  pitchRad: number;
  rollRad: number;
}

export interface CableCarBoardCandidate {
  carIdx: number;
  relAlong: number;
  relLat: number;
  yaw: number;
  distance: number;
  inStation: 'base' | 'upper';
}

export interface CableCarRainObbOut {
  center: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  halfExtents: THREE.Vector3;
}

export interface SkiChaletCableCarSystem {
  group: THREE.Group;
  shadowVolumeGroup: THREE.Group;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  lightAnchors: LightAnchor[];
  surfaceOccluders: StaticOccluderRecord[];
  rainShelters: RainShelterBox[];
  chaletDeckY: number;
  update: (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    frustum: THREE.Frustum,
    visibleOnSurface: boolean,
    windBoost: number
  ) => void;
  hasVisibleCars: () => boolean;
  getGroundHeightAt: (x: number, z: number, currentFootY: number) => number | null;
  isOnWalkableMountainStructure: (x: number, z: number) => boolean;
  getLandmarkLabelAt: (x: number, y: number, z: number) => string | null;
  findBoardableCarNear: (
    x: number,
    footY: number,
    z: number,
    maxDist?: number
  ) => CableCarBoardCandidate | null;
  getCarRiderState: (carIdx: number, out: CableCarRiderState) => boolean;
  computeRiderEyeWorld: (
    carIdx: number,
    relAlong: number,
    relLat: number,
    out: THREE.Vector3
  ) => boolean;
  getCarTiltQuaternion: (carIdx: number, out: THREE.Quaternion) => boolean;
  getCarRainShelterObb: (carIdx: number, out: CableCarRainObbOut) => boolean;
  getCarExitPosition: (
    carIdx: number,
    out: THREE.Vector3
  ) => { ok: boolean; inStation: 'base' | 'upper' | null };
  resolveExteriorCarCollision: (
    x: number,
    footY: number,
    z: number,
    radius: number
  ) => { x: number; z: number } | null;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

interface LoopSample {
  u: number;
  r: number;
  y: number;
  fwdU: number;
  fwdR: number;
  fwdY: number;
  speed: number;
  accel: number; // dv/dt along travel direction
  centrifugal: number; // v^2 / R signed (+ pushes cabin toward +localRight outward on CCW bullwheel)
  doorOpen: number;
  exposure: number; // 0 inside stations, 1 high on exposed mountain slope
  inStation: 'base' | 'upper' | null;
  isUphill: boolean;
  pylonBump: number;
}

interface CableCarEntity {
  carIdx: number;
  pivotGroup: THREE.Group; // Positioned at grip/cable point, rotated to horizontal travel yaw
  swingGroup: THREE.Group; // Child of pivotGroup, tilted by 2-axis pendulum (pitch + roll)
  cabinGroup: THREE.Group; // Child of swingGroup, centered at cabin floor (0, -CAR_DROP, 0)
  doorLeft: THREE.Mesh;
  doorRight: THREE.Mesh;
  pitchRad: number;
  pitchVel: number;
  rollRad: number;
  rollVel: number;
  initialized: boolean;
  visible: boolean;
  worldGripPos: THREE.Vector3;
  worldFloorPos: THREE.Vector3;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  yaw: number;
  speed: number;
  doorOpen: number;
  inStation: 'base' | 'upper' | null;
  isUphill: boolean;
  occluderMat: THREE.Matrix4;
  occluderWorldCenter: THREE.Vector3;
}

interface SpatialChunk {
  group: THREE.Group;
  shadowMesh: THREE.Mesh | null;
  centerX: number;
  centerZ: number;
  radiusPad: number;
}

function lineToWorldXZ(r: number, u: number, out: { x: number; z: number }): void {
  out.x = SKI_CHALET_BASE_X + r * LINE_RX + u * LINE_UX;
  out.z = SKI_CHALET_BASE_Z + r * LINE_RZ + u * LINE_UZ;
}

function worldToLineRU(wx: number, wz: number): { r: number; u: number } {
  const dx = wx - SKI_CHALET_BASE_X;
  const dz = wz - SKI_CHALET_BASE_Z;
  return {
    r: dx * LINE_RX + dz * LINE_RZ,
    u: dx * LINE_UX + dz * LINE_UZ,
  };
}

function makeLineObbCollider(
  rCenter: number,
  uCenter: number,
  hr: number,
  hu: number,
  minY: number,
  maxY: number
): CollisionBox {
  const p = { x: 0, z: 0 };
  lineToWorldXZ(rCenter, uCenter, p);
  // World-space OBB matching localToWorld: local +X = (cos, -sin) = (LINE_RX, LINE_RZ)
  // For collidesXZ: lu = dx * cos - dz * sin, lv = dx * sin + dz * cos
  // We want lu = dx * LINE_RX + dz * LINE_RZ => cos = LINE_RX, sin = -LINE_RZ
  // Check lv = dx * (-LINE_RZ) + dz * LINE_RX = dx * (-LINE_UX) + dz * (-LINE_UZ) = -u!
  const cosA = LINE_RX;
  const sinA = -LINE_RZ;
  const ax = Math.abs(cosA) * hr + Math.abs(sinA) * hu;
  const az = Math.abs(sinA) * hr + Math.abs(cosA) * hu;
  return {
    minX: p.x - ax,
    maxX: p.x + ax,
    minZ: p.z - az,
    maxZ: p.z + az,
    minY,
    maxY,
    obb: {
      cx: p.x,
      cz: p.z,
      hx: hr,
      hz: hu,
      cos: cosA,
      sin: sinA,
    },
  };
}

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/** Build a compact, strictly watertight CCW outward occluder template for a cable car cabin + hanger. */
function createCableCarOccluderTemplate(): OccluderTemplate {
  const positions: number[] = [];
  const indices: number[] = [];
  // Cabin body box centered at (0, 1.16, 0) in cabinGroup local space (floor = 0, roof = 2.32)
  appendBoxToRaw(positions, indices, CABIN_W, CABIN_H, CABIN_LEN, 0, CABIN_H * 0.5, 0);
  // Roof cap
  appendBoxToRaw(positions, indices, CABIN_W * 0.86, 0.22, CABIN_LEN * 0.88, 0, CABIN_H + 0.11, 0);
  // Vertical hanger mast
  appendBoxToRaw(positions, indices, 0.22, HANGER_LEN, 0.28, 0, CABIN_H + HANGER_LEN * 0.5, 0);
  return buildOccluderTemplate(positions, indices);
}

/** Create a procedural rustic pine timber / log wall texture. */
function createAlpineTimberMaterial(
  mats: MaterialLibrary,
  baseHex: number,
  grainHex: number,
  roughness = 0.84
): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const base = new THREE.Color(baseHex);
  const grain = new THREE.Color(grainHex);
  ctx.fillStyle = `#${base.getHexString()}`;
  ctx.fillRect(0, 0, 256, 256);

  // Horizontal log / timber plank seams + subtle wood grain
  const plankCount = 8;
  const plankH = 256 / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const y0 = i * plankH;
    const shade = 0.92 + ((i * 37) % 17) * 0.01;
    ctx.fillStyle = `rgb(${Math.round(base.r * 255 * shade)},${Math.round(base.g * 255 * shade)},${Math.round(base.b * 255 * shade)})`;
    ctx.fillRect(0, y0, 256, plankH);

    // Subtle wood streaks
    ctx.fillStyle = `rgba(${Math.round(grain.r * 255)},${Math.round(grain.g * 255)},${Math.round(grain.b * 255)},0.28)`;
    for (let s = 0; s < 5; s++) {
      const sy = y0 + 4 + ((s * 7 + i * 3) % Math.max(4, Math.floor(plankH - 7)));
      ctx.fillRect(0, sy, 256, 1.5);
    }
    // Dark bevel shadow between horizontal logs/planks
    ctx.fillStyle = 'rgba(14, 9, 6, 0.52)';
    ctx.fillRect(0, y0, 256, 2.5);
    ctx.fillStyle = 'rgba(255, 232, 200, 0.08)';
    ctx.fillRect(0, y0 + 2.5, 256, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness,
    metalness: 0.04,
    fog: true,
  });
  mats.applyDistanceFade(mat);
  return mat;
}

/** Create a crisp snow-pack material using standard fog + city distance fade. */
function createAlpineSnowMaterial(mats: MaterialLibrary): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#dce8f4';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 420; i++) {
    const x = (i * 53) % 128;
    const y = (i * 97) % 128;
    const v = 205 + ((i * 29) % 48);
    ctx.fillStyle = `rgba(${v},${Math.min(255, v + 8)},${Math.min(255, v + 18)},0.35)`;
    ctx.fillRect(x, y, 4, 3);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0xe6f0fb,
    roughness: 0.78,
    metalness: 0.04,
    fog: true,
  });
  mats.applyDistanceFade(mat);
  return mat;
}

export function createSkiChaletCableCarSystem(
  mats: MaterialLibrary,
  seed: number
): SkiChaletCableCarSystem {
  const group = new THREE.Group();
  const shadowVolumeGroup = new THREE.Group();

  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeometries.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  const makeStdMat = (params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial({ ...params, fog: true });
    mats.applyDistanceFade(m);
    return regMat(m);
  };

  // Dedicated alpine chalet & cableway materials (ALL fog: true + applyDistanceFade -> exact normal-block fog behavior!)
  const logWallMat = regMat(createAlpineTimberMaterial(mats, 0x6f4a2e, 0x3b2213, 0.85));
  const darkTimberMat = regMat(createAlpineTimberMaterial(mats, 0x3c2516, 0x1d110a, 0.86));
  const deckPlankMat = regMat(createAlpineTimberMaterial(mats, 0x7e583b, 0x472d1b, 0.88));
  const floorOakMat = regMat(createAlpineTimberMaterial(mats, 0x8b5f3a, 0x52341c, 0.72));
  const snowMat = regMat(createAlpineSnowMaterial(mats));

  const fieldStoneMat = makeStdMat({
    color: 0x6c7278,
    map: mats.rubbleStone.map,
    bumpMap: mats.rubbleStone.bumpMap,
    bumpScale: 0.08,
    roughness: 0.92,
    metalness: 0.06,
  });
  const pylonSteelMat = makeStdMat({
    color: 0x3d4650,
    roughness: 0.52,
    metalness: 0.68,
  });
  const bullwheelSteelMat = makeStdMat({
    color: 0x7b2528,
    roughness: 0.45,
    metalness: 0.55,
  });
  const cableSteelMat = makeStdMat({
    color: 0x262d36,
    roughness: 0.42,
    metalness: 0.8,
  });
  const carCrimsonMat = makeStdMat({
    color: 0x9b222a,
    roughness: 0.36,
    metalness: 0.34,
  });
  const carCreamMat = makeStdMat({
    color: 0xd9cfb8,
    roughness: 0.4,
    metalness: 0.18,
  });
  const carTrimBrassMat = makeStdMat({
    color: 0xc29b4a,
    roughness: 0.34,
    metalness: 0.76,
  });
  const carGlassMat = makeStdMat({
    color: 0x8cb5d0,
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.32,
  });
  const warmLampMat = makeStdMat({
    color: 0xffe4b0,
    emissive: 0xffb85c,
    emissiveIntensity: 1.55,
    roughness: 0.3,
    metalness: 0.05,
  });
  const beaconAmberMat = makeStdMat({
    color: 0xffaa44,
    emissive: 0xff7718,
    emissiveIntensity: 1.8,
    roughness: 0.3,
    metalness: 0.05,
  });
  const fireEmberMat = makeStdMat({
    color: 0xff6b22,
    emissive: 0xff4c08,
    emissiveIntensity: 2.2,
    roughness: 0.55,
    metalness: 0.0,
  });
  const fireFlameMat = makeStdMat({
    color: 0xffcc55,
    emissive: 0xff9424,
    emissiveIntensity: 2.4,
    roughness: 0.35,
    metalness: 0.0,
  });
  const hearthRugMat = makeStdMat({
    color: 0x7b2126,
    roughness: 0.94,
    metalness: 0.02,
  });
  const pineFoliageMat = makeStdMat({
    color: 0x1d3b2c,
    roughness: 0.9,
    metalness: 0.02,
  });
  const skiRedMat = makeStdMat({ color: 0xa62626, roughness: 0.38, metalness: 0.15 });
  const skiBlueMat = makeStdMat({ color: 0x264c7d, roughness: 0.38, metalness: 0.15 });
  const skiGoldMat = makeStdMat({ color: 0xc28f2e, roughness: 0.38, metalness: 0.18 });
  const chaletGlassMat = makeStdMat({
    color: 0x9fc2db,
    roughness: 0.15,
    metalness: 0.1,
    transparent: true,
    opacity: 0.28,
  });
  const walkwayStoneMat = makeStdMat({
    color: 0x7a766d,
    map: mats.countryTextures.gravelPath.map,
    bumpMap: mats.countryTextures.gravelPath.bumpMap,
    bumpScale: 0.05,
    roughness: 0.92,
    metalness: 0.03,
  });

  // Compute deterministic Summit Chalet elevation & pylon heights with guaranteed terrain clearance
  const chaletDeckY = getSkiChaletTerraceY(seed);
  const upperCableY = chaletDeckY + 0.04 + CAR_DROP;
  const elevFeet = Math.round(chaletDeckY * 3.28084);

  // Support node positions along uphill axis u:
  // [0]=Base Portal, [1..4]=Mountain Pylons 1..4, [5]=Upper Portal
  const nodeUs = [PORTAL_U_BASE, 98.0, 188.0, 282.0, 368.0, PORTAL_U_UPPER];
  const nodeGroundYs: number[] = nodeUs.map((u) => {
    const pE = { x: 0, z: 0 };
    const pW = { x: 0, z: 0 };
    lineToWorldXZ(R_WHEEL, u, pE);
    lineToWorldXZ(-R_WHEEL, u, pW);
    return Math.max(getMountainHeightAt(seed, pE.x, pE.z), getMountainHeightAt(seed, pW.x, pW.z));
  });
  const nodeCableYs: number[] = nodeUs.map((u, idx) => {
    if (idx === 0) return BASE_CABLE_Y;
    if (idx === nodeUs.length - 1) return upperCableY;
    const t = (u - PORTAL_U_BASE) / (PORTAL_U_UPPER - PORTAL_U_BASE);
    const chordY = THREE.MathUtils.lerp(BASE_CABLE_Y, upperCableY, t);
    return Math.max(nodeGroundYs[idx] + 19.0, chordY + 5.0);
  });

  // Compute catenary sag per span and automatically lift interior pylons if any span approaches terrain
  const spanSags: number[] = [];
  for (let i = 0; i < nodeUs.length - 1; i++) {
    spanSags.push((nodeUs[i + 1] - nodeUs[i]) * 0.024);
  }
  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < nodeUs.length - 1; i++) {
      const u0 = nodeUs[i];
      const u1 = nodeUs[i + 1];
      const sag = spanSags[i];
      for (let s = 1; s <= 7; s++) {
        const frac = s / 8;
        const u = THREE.MathUtils.lerp(u0, u1, frac);
        const cableY = THREE.MathUtils.lerp(nodeCableYs[i], nodeCableYs[i + 1], frac) - 4 * sag * frac * (1 - frac);
        const pE = { x: 0, z: 0 };
        const pW = { x: 0, z: 0 };
        lineToWorldXZ(R_WHEEL, u, pE);
        lineToWorldXZ(-R_WHEEL, u, pW);
        const gY = Math.max(getMountainHeightAt(seed, pE.x, pE.z), getMountainHeightAt(seed, pW.x, pW.z));
        const minClear = gY + 11.5;
        if (cableY < minClear) {
          const deficit = minClear - cableY;
          if (i > 0 && i + 1 < nodeUs.length - 1) {
            nodeCableYs[i] += deficit * (1 - frac + 0.25);
            nodeCableYs[i + 1] += deficit * (frac + 0.25);
          } else if (i === 0) {
            nodeCableYs[1] += deficit / Math.max(0.25, frac);
          } else {
            nodeCableYs[i] += deficit / Math.max(0.25, 1 - frac);
          }
        }
      }
    }
  }

  /** Evaluates the exact catenary cable elevation & slope dy/du for u in [0, LINE_HORIZ_LEN]. */
  const evalCableProfile = (u: number): { y: number; dydU: number; nearPylonBump: number } => {
    if (u <= PORTAL_U_BASE) {
      return { y: BASE_CABLE_Y, dydU: 0, nearPylonBump: 0 };
    }
    if (u >= PORTAL_U_UPPER) {
      return { y: upperCableY, dydU: 0, nearPylonBump: 0 };
    }
    let idx = 0;
    while (idx < nodeUs.length - 2 && u > nodeUs[idx + 1]) idx++;
    const u0 = nodeUs[idx];
    const u1 = nodeUs[idx + 1];
    const span = u1 - u0;
    const f = THREE.MathUtils.clamp((u - u0) / span, 0, 1);
    const y0 = nodeCableYs[idx];
    const y1 = nodeCableYs[idx + 1];
    const sag = spanSags[idx];
    const y = y0 + (y1 - y0) * f - 4 * sag * f * (1 - f);
    const dydU = (y1 - y0) / span - (4 * sag * (1 - 2 * f)) / span;

    // Gentle roller bump as the grip carriage rolls across each support pylon sheave battery
    let bump = 0;
    for (let k = 1; k <= 4; k++) {
      const d = u - nodeUs[k];
      if (Math.abs(d) < 3.2) {
        bump = Math.sin((d / 3.2) * Math.PI) * Math.exp(-(d * d) / 2.6);
      }
    }
    return { y, dydU, nearPylonBump: bump };
  };

  // =========================================================================
  // Closed-Loop Path Parameterization & Exact Time-to-Arc-Length Table
  // =========================================================================
  // 8 ordered segments forming a smooth CCW loop around Base & Upper bullwheels:
  //   0: Base bullwheel semicircle (length pi * R_WHEEL)   [slow V_STATION]
  //   1: Base east slow apron      (u: 0 -> ST_STRAIGHT)   [slow V_STATION]
  //   2: Base launch accel chute   (u: ST -> PORTAL_BASE)  [ramp V_STATION -> V_LINE]
  //   3: Uphill mountain cable     (u: PORTAL_BASE -> UPPER)[cruise V_LINE]
  //   4: Upper arrival decel chute (u: PORTAL_UP -> L-ST)  [ramp V_LINE -> V_STATION]
  //   5: Upper east slow apron     (u: L-ST -> L)          [slow V_STATION]
  //   6: Upper bullwheel semicircle(length pi * R_WHEEL)   [slow V_STATION]
  //   7: Upper west slow apron     (u: L -> L-ST)          [slow V_STATION]
  //   8: Upper launch accel chute  (u: L-ST -> PORTAL_UP)  [ramp V_STATION -> V_LINE]
  //   9: Downhill mountain cable   (u: PORTAL_UP -> BASE)  [cruise V_LINE]
  //  10: Base arrival decel chute  (u: PORTAL_BASE -> ST)  [ramp V_LINE -> V_STATION]
  //  11: Base west slow apron      (u: ST -> 0)            [slow V_STATION]

  // Integrate exact 3D cable length of the uphill/downhill mountain span
  const CABLE_SAMPLES = 240;
  const cableCumLen = new Float64Array(CABLE_SAMPLES + 1);
  const cableUAtSample = new Float64Array(CABLE_SAMPLES + 1);
  {
    let acc = 0;
    let prevU = PORTAL_U_BASE;
    let prevY = evalCableProfile(prevU).y;
    cableCumLen[0] = 0;
    cableUAtSample[0] = prevU;
    for (let i = 1; i <= CABLE_SAMPLES; i++) {
      const u = THREE.MathUtils.lerp(PORTAL_U_BASE, PORTAL_U_UPPER, i / CABLE_SAMPLES);
      const y = evalCableProfile(u).y;
      acc += Math.hypot(u - prevU, y - prevY);
      cableCumLen[i] = acc;
      cableUAtSample[i] = u;
      prevU = u;
      prevY = y;
    }
  }
  const MOUNTAIN_3D_LEN = cableCumLen[CABLE_SAMPLES];

  const cableArcToU = (arcDist: number): number => {
    const d = THREE.MathUtils.clamp(arcDist, 0, MOUNTAIN_3D_LEN);
    let lo = 0;
    let hi = CABLE_SAMPLES;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cableCumLen[mid] <= d) lo = mid;
      else hi = mid;
    }
    const seg = Math.max(1e-6, cableCumLen[hi] - cableCumLen[lo]);
    const t = (d - cableCumLen[lo]) / seg;
    return THREE.MathUtils.lerp(cableUAtSample[lo], cableUAtSample[hi], t);
  };

  const HALF_CIRC = Math.PI * R_WHEEL;
  const segLens = [
    HALF_CIRC, // 0: base bullwheel
    ST_STRAIGHT, // 1: base east slow apron
    ACCEL_LEN, // 2: base accel
    MOUNTAIN_3D_LEN, // 3: uphill line
    ACCEL_LEN, // 4: upper decel
    ST_STRAIGHT, // 5: upper east slow apron
    HALF_CIRC, // 6: upper bullwheel
    ST_STRAIGHT, // 7: upper west slow apron
    ACCEL_LEN, // 8: upper accel
    MOUNTAIN_3D_LEN, // 9: downhill line
    ACCEL_LEN, // 10: base decel
    ST_STRAIGHT, // 11: base west slow apron
  ];
  const segStarts: number[] = [];
  let totalLoopLen = 0;
  for (let i = 0; i < segLens.length; i++) {
    segStarts.push(totalLoopLen);
    totalLoopLen += segLens[i];
  }

  /** Evaluates exact kinematics at loop arc-length s in [0, totalLoopLen). */
  const evalLoopAtArcLen = (sIn: number, out: LoopSample): void => {
    const s = ((sIn % totalLoopLen) + totalLoopLen) % totalLoopLen;
    let seg = 0;
    while (seg < segLens.length - 1 && s >= segStarts[seg + 1]) seg++;
    const localS = s - segStarts[seg];
    const len = segLens[seg];
    const f = THREE.MathUtils.clamp(localS / len, 0, 1);

    out.accel = 0;
    out.centrifugal = 0;
    out.doorOpen = 0;
    out.exposure = 0;
    out.inStation = null;
    out.isUphill = false;
    out.pylonBump = 0;

    if (seg === 0) {
      // Base bullwheel semicircle: a = 0 at (-R, 0) heading -U -> a = pi at (+R, 0) heading +U
      const a = f * Math.PI;
      out.u = -R_WHEEL * Math.sin(a);
      out.r = -R_WHEEL * Math.cos(a);
      out.y = BASE_CABLE_Y;
      out.fwdU = -Math.cos(a);
      out.fwdR = Math.sin(a);
      out.fwdY = 0;
      out.speed = V_STATION;
      out.centrifugal = (V_STATION * V_STATION) / R_WHEEL;
      out.doorOpen = 1.0;
      out.inStation = 'base';
      out.isUphill = a >= Math.PI * 0.5;
    } else if (seg === 1) {
      // Base east slow straight apron (doors close smoothly on last 1.6m before launch)
      out.u = localS;
      out.r = R_WHEEL;
      out.y = BASE_CABLE_Y;
      out.fwdU = 1;
      out.fwdR = 0;
      out.fwdY = 0;
      out.speed = V_STATION;
      out.doorOpen = 1.0 - smoothstep01((localS - (ST_STRAIGHT - 1.8)) / 1.6);
      out.inStation = 'base';
      out.isUphill = true;
    } else if (seg === 2) {
      // Base launch acceleration chute: smooth raised-cosine velocity ramp V_STATION -> V_LINE
      const ramp = 0.5 - 0.5 * Math.cos(Math.PI * f);
      const dRampDf = 0.5 * Math.PI * Math.sin(Math.PI * f);
      const v = V_STATION + (V_LINE - V_STATION) * ramp;
      const dvDs = ((V_LINE - V_STATION) * dRampDf) / len;
      out.u = ST_STRAIGHT + localS;
      out.r = R_WHEEL;
      out.y = BASE_CABLE_Y;
      out.fwdU = 1;
      out.fwdR = 0;
      out.fwdY = 0;
      out.speed = v;
      out.accel = v * dvDs;
      out.exposure = smoothstep01((f - 0.45) / 0.55) * 0.25;
      out.isUphill = true;
    } else if (seg === 3) {
      // Uphill mountain catenary cable
      const u = cableArcToU(localS);
      const prof = evalCableProfile(u);
      const invNorm = 1 / Math.hypot(1, prof.dydU);
      out.u = u;
      out.r = R_WHEEL;
      out.y = prof.y;
      out.fwdU = invNorm;
      out.fwdR = 0;
      out.fwdY = prof.dydU * invNorm;
      out.speed = V_LINE;
      out.exposure = 0.25 + 0.75 * Math.sin(Math.PI * f);
      out.isUphill = true;
      out.pylonBump = prof.nearPylonBump;
    } else if (seg === 4) {
      // Upper arrival deceleration chute: V_LINE -> V_STATION
      const ramp = 0.5 - 0.5 * Math.cos(Math.PI * f);
      const dRampDf = 0.5 * Math.PI * Math.sin(Math.PI * f);
      const v = V_LINE - (V_LINE - V_STATION) * ramp;
      const dvDs = (-(V_LINE - V_STATION) * dRampDf) / len;
      out.u = PORTAL_U_UPPER + localS;
      out.r = R_WHEEL;
      out.y = upperCableY;
      out.fwdU = 1;
      out.fwdR = 0;
      out.fwdY = 0;
      out.speed = v;
      out.accel = v * dvDs;
      out.exposure = (1.0 - smoothstep01(f / 0.55)) * 0.25;
      out.isUphill = true;
    } else if (seg === 5) {
      // Upper east slow straight apron (doors slide open smoothly in first 1.6m)
      out.u = UPPER_U - ST_STRAIGHT + localS;
      out.r = R_WHEEL;
      out.y = upperCableY;
      out.fwdU = 1;
      out.fwdR = 0;
      out.fwdY = 0;
      out.speed = V_STATION;
      out.doorOpen = smoothstep01((localS - 0.2) / 1.6);
      out.inStation = 'upper';
      out.isUphill = true;
    } else if (seg === 6) {
      // Upper bullwheel semicircle: a = 0 at (+R, L) heading +U -> a = pi at (-R, L) heading -U
      const a = f * Math.PI;
      out.u = UPPER_U + R_WHEEL * Math.sin(a);
      out.r = R_WHEEL * Math.cos(a);
      out.y = upperCableY;
      out.fwdU = Math.cos(a);
      out.fwdR = -Math.sin(a);
      out.fwdY = 0;
      out.speed = V_STATION;
      out.centrifugal = (V_STATION * V_STATION) / R_WHEEL;
      out.doorOpen = 1.0;
      out.inStation = 'upper';
      out.isUphill = a < Math.PI * 0.5;
    } else if (seg === 7) {
      // Upper west slow straight apron (doors close smoothly on last 1.6m before downhill launch)
      out.u = UPPER_U - localS;
      out.r = -R_WHEEL;
      out.y = upperCableY;
      out.fwdU = -1;
      out.fwdR = 0;
      out.fwdY = 0;
      out.speed = V_STATION;
      out.doorOpen = 1.0 - smoothstep01((localS - (ST_STRAIGHT - 1.8)) / 1.6);
      out.inStation = 'upper';
      out.isUphill = false;
    } else if (seg === 8) {
      // Upper launch acceleration chute downhill: V_STATION -> V_LINE
      const ramp = 0.5 - 0.5 * Math.cos(Math.PI * f);
      const dRampDf = 0.5 * Math.PI * Math.sin(Math.PI * f);
      const v = V_STATION + (V_LINE - V_STATION) * ramp;
      const dvDs = ((V_LINE - V_STATION) * dRampDf) / len;
      out.u = UPPER_U - ST_STRAIGHT - localS;
      out.r = -R_WHEEL;
      out.y = upperCableY;
      out.fwdU = -1;
      out.fwdR = 0;
      out.fwdY = 0;
      out.speed = v;
      out.accel = v * dvDs;
      out.exposure = smoothstep01((f - 0.45) / 0.55) * 0.25;
      out.isUphill = false;
    } else if (seg === 9) {
      // Downhill mountain catenary cable
      const u = cableArcToU(MOUNTAIN_3D_LEN - localS);
      const prof = evalCableProfile(u);
      const invNorm = 1 / Math.hypot(1, prof.dydU);
      out.u = u;
      out.r = -R_WHEEL;
      out.y = prof.y;
      out.fwdU = -invNorm;
      out.fwdR = 0;
      out.fwdY = -prof.dydU * invNorm;
      out.speed = V_LINE;
      out.exposure = 0.25 + 0.75 * Math.sin(Math.PI * f);
      out.isUphill = false;
      out.pylonBump = -prof.nearPylonBump;
    } else if (seg === 10) {
      // Base arrival deceleration chute: V_LINE -> V_STATION
      const ramp = 0.5 - 0.5 * Math.cos(Math.PI * f);
      const dRampDf = 0.5 * Math.PI * Math.sin(Math.PI * f);
      const v = V_LINE - (V_LINE - V_STATION) * ramp;
      const dvDs = (-(V_LINE - V_STATION) * dRampDf) / len;
      out.u = PORTAL_U_BASE - localS;
      out.r = -R_WHEEL;
      out.y = BASE_CABLE_Y;
      out.fwdU = -1;
      out.fwdR = 0;
      out.fwdY = 0;
      out.speed = v;
      out.accel = v * dvDs;
      out.exposure = (1.0 - smoothstep01(f / 0.55)) * 0.25;
      out.isUphill = false;
    } else {
      // Base west slow straight apron (doors slide open in first 1.6m)
      out.u = ST_STRAIGHT - localS;
      out.r = -R_WHEEL;
      out.y = BASE_CABLE_Y;
      out.fwdU = -1;
      out.fwdR = 0;
      out.fwdY = 0;
      out.speed = V_STATION;
      out.doorOpen = smoothstep01((localS - 0.2) / 1.6);
      out.inStation = 'base';
      out.isUphill = false;
    }
  };

  // Precompute exact time-to-arc-length lookup table (1024 samples)
  const LUT_N = 1024;
  const lutS = new Float64Array(LUT_N + 1);
  const lutT = new Float64Array(LUT_N + 1);
  const tmpSample: LoopSample = {
    u: 0,
    r: 0,
    y: 0,
    fwdU: 1,
    fwdR: 0,
    fwdY: 0,
    speed: V_STATION,
    accel: 0,
    centrifugal: 0,
    doorOpen: 0,
    exposure: 0,
    inStation: null,
    isUphill: true,
    pylonBump: 0,
  };
  {
    let cumT = 0;
    const ds = totalLoopLen / LUT_N;
    lutS[0] = 0;
    lutT[0] = 0;
    for (let i = 1; i <= LUT_N; i++) {
      const sMid = (i - 0.5) * ds;
      evalLoopAtArcLen(sMid, tmpSample);
      cumT += ds / Math.max(0.2, tmpSample.speed);
      lutS[i] = i * ds;
      lutT[i] = cumT;
    }
  }
  const TOTAL_CYCLE_TIME = lutT[LUT_N];

  const timeToLoopS = (tIn: number): number => {
    const t = ((tIn % TOTAL_CYCLE_TIME) + TOTAL_CYCLE_TIME) % TOTAL_CYCLE_TIME;
    let lo = 0;
    let hi = LUT_N;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (lutT[mid] <= t) lo = mid;
      else hi = mid;
    }
    const dtSeg = Math.max(1e-6, lutT[hi] - lutT[lo]);
    const frac = (t - lutT[lo]) / dtSeg;
    return THREE.MathUtils.lerp(lutS[lo], lutS[hi], frac);
  };

  // =========================================================================
  // Shared Collections (Colliders, Lights, Rain Shelters, Shadows, Spatial Chunks)
  // =========================================================================
  const colliders: CollisionBox[] = [];
  const skyObstacles: CollisionBox[] = [];
  const lightAnchors: LightAnchor[] = [];
  const surfaceOccluders: StaticOccluderRecord[] = [];
  const rainShelters: RainShelterBox[] = [];
  const spatialChunks: SpatialChunk[] = [];
  const bullwheelMeshes: THREE.Group[] = [];
  const fireFlameMeshes: THREE.Mesh[] = [];

  const registerStaticBox = (
    targetGroup: THREE.Group,
    casters: StaticShadowCaster[],
    r: number,
    y: number,
    u: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    uvScale = 6,
    castShadow = true,
    rotZ = 0,
    rotX = 0,
    rotY = 0
  ) => {
    const geo = regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(r, y, -u);
    if (rotX || rotY || rotZ) {
      mesh.rotation.set(rotX, rotY, rotZ);
    }
    mesh.receiveShadow = true;
    targetGroup.add(mesh);

    if (castShadow) {
      const worldPt = { x: 0, z: 0 };
      lineToWorldXZ(r, u, worldPt);
      const qLine = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), LINE_YAW);
      if (rotX || rotY || rotZ) {
        const qLocal = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ));
        qLine.multiply(qLocal);
      }
      const m4 = new THREE.Matrix4().compose(
        new THREE.Vector3(worldPt.x, y, worldPt.z),
        qLine,
        new THREE.Vector3(w, h, d)
      );
      const caster: StaticShadowCaster = { template: UNIT_BOX_OCCLUDER, matrix: m4 };
      casters.push(caster);
      surfaceOccluders.push(buildStaticOccluderRecord(caster));
    }
  };

  const bakeInto = (bakeGroup: THREE.Group, targetRoot: THREE.Group) => {
    const parts = bakeGroupToParts(bakeGroup, regGeo);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.receiveShadow = part.receiveShadow;
      m.renderOrder = part.renderOrder;
      targetRoot.add(m);
    }
  };

  const pushLineLight = (
    r: number,
    y: number,
    u: number,
    colorHex: number,
    intensity: number,
    distance: number,
    decay = 1.1,
    phase = 0,
    pulseRate?: number
  ) => {
    const p = { x: 0, z: 0 };
    lineToWorldXZ(r, u, p);
    lightAnchors.push({
      worldPos: new THREE.Vector3(p.x, y, p.z),
      color: colorHex,
      baseIntensity: intensity,
      distance,
      decay,
      phase,
      isUnderground: false,
      ...(pulseRate ? { pulseRate, pulseMinFactor: 0.72 } : {}),
    });
  };

  const addPineTree = (
    targetGroup: THREE.Group,
    casters: StaticShadowCaster[],
    r: number,
    groundY: number,
    u: number,
    scale = 1.0
  ) => {
    const trunkH = 2.6 * scale;
    const trunkGeo = regGeo(new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, trunkH, 6));
    const trunk = new THREE.Mesh(trunkGeo, darkTimberMat);
    trunk.position.set(r, groundY + trunkH * 0.5 - 0.3, -u);
    trunk.receiveShadow = true;
    targetGroup.add(trunk);

    const tiers = [
      { yOff: 2.4, rad: 2.35, h: 3.4 },
      { yOff: 4.5, rad: 1.85, h: 3.1 },
      { yOff: 6.4, rad: 1.25, h: 2.6 },
    ];
    for (const tier of tiers) {
      const coneGeo = regGeo(new THREE.ConeGeometry(tier.rad * scale, tier.h * scale, 7));
      const cone = new THREE.Mesh(coneGeo, pineFoliageMat);
      cone.position.set(r, groundY + tier.yOff * scale, -u);
      cone.receiveShadow = true;
      targetGroup.add(cone);

      // Snow dusting cap on upper crown of each pine tier
      const snowCapGeo = regGeo(
        new THREE.ConeGeometry(tier.rad * 0.72 * scale, tier.h * 0.56 * scale, 7)
      );
      const snowCap = new THREE.Mesh(snowCapGeo, snowMat);
      snowCap.position.set(r, groundY + (tier.yOff + tier.h * 0.25) * scale, -u);
      snowCap.receiveShadow = true;
      targetGroup.add(snowCap);
    }

    const wp = { x: 0, z: 0 };
    lineToWorldXZ(r, u, wp);
    const m4 = new THREE.Matrix4().compose(
      new THREE.Vector3(wp.x, groundY + 3.8 * scale, wp.z),
      new THREE.Quaternion(),
      new THREE.Vector3(2.2 * scale, 7.2 * scale, 2.2 * scale)
    );
    casters.push({ template: UNIT_BOX_OCCLUDER, matrix: m4 });
  };

  /** Builds a visible spoked horizontal bullwheel overhead in a station. */
  const buildBullwheel = (r: number, y: number, u: number, parent: THREE.Group): THREE.Group => {
    const bwGroup = new THREE.Group();
    bwGroup.position.set(r, y, -u);

    const rimGeo = regGeo(new THREE.TorusGeometry(R_WHEEL, 0.16, 8, 28));
    rimGeo.rotateX(Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, bullwheelSteelMat);
    bwGroup.add(rim);

    const hubGeo = regGeo(new THREE.CylinderGeometry(0.68, 0.78, 0.62, 12));
    const hub = new THREE.Mesh(hubGeo, pylonSteelMat);
    bwGroup.add(hub);

    const spokeGeo = regGeo(new THREE.BoxGeometry(R_WHEEL * 1.94, 0.14, 0.18));
    for (let i = 0; i < 4; i++) {
      const sp = new THREE.Mesh(spokeGeo, bullwheelSteelMat);
      sp.rotation.y = (i * Math.PI) / 4;
      bwGroup.add(sp);
    }

    parent.add(bwGroup);
    bullwheelMeshes.push(bwGroup);
    return bwGroup;
  };

  /** Helper to create a curved U-shaped boarding platform wrapping around a bullwheel. */
  const buildStationConcourseDeck = (
    targetGroup: THREE.Group,
    casters: StaticShadowCaster[],
    uCenter: number,
    deckY: number,
    isUpper: boolean,
    skirtDepth: number
  ) => {
    const dirSign = isUpper ? 1 : -1; // Semicircle bulges toward +U at upper station, -U at base station
    const segs = 14;
    const midR = (R_PLAT_INNER + R_PLAT_OUTER) * 0.5;
    const radW = R_PLAT_OUTER - R_PLAT_INNER;

    // Curved wrap-around boarding concourse segments
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI;
      const a1 = ((i + 1) / segs) * Math.PI;
      const aMid = (a0 + a1) * 0.5;
      const chordLen = 2 * R_PLAT_OUTER * Math.sin((a1 - a0) * 0.5) + 0.18;
      const rPos = Math.cos(aMid) * midR;
      const uPos = uCenter + dirSign * Math.sin(aMid) * midR;
      const segRotY = dirSign > 0 ? aMid - Math.PI * 0.5 : Math.PI * 0.5 - aMid;

      // Timber plank walking deck
      registerStaticBox(
        targetGroup,
        casters,
        rPos,
        deckY - 0.12,
        uPos,
        radW,
        0.24,
        chordLen,
        deckPlankMat,
        6,
        false,
        0,
        0,
        segRotY
      );
      // Stone foundation masonry skirt extending cleanly down into ground / mountain
      registerStaticBox(
        targetGroup,
        casters,
        rPos,
        deckY - 0.24 - skirtDepth * 0.5,
        uPos,
        radW - 0.16,
        skirtDepth,
        chordLen * 0.96,
        fieldStoneMat,
        8,
        true,
        0,
        0,
        segRotY
      );
    }

    // Straight side boarding wings (west & east of the straight boarding aprons)
    const wingLen = ST_STRAIGHT + 1.2;
    const wingUCenter = uCenter - dirSign * (wingLen * 0.5);
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        targetGroup,
        casters,
        sgn * midR,
        deckY - 0.12,
        wingUCenter,
        radW,
        0.24,
        wingLen,
        deckPlankMat,
        6,
        false
      );
      registerStaticBox(
        targetGroup,
        casters,
        sgn * midR,
        deckY - 0.24 - skirtDepth * 0.5,
        wingUCenter,
        radW - 0.16,
        skirtDepth,
        wingLen,
        fieldStoneMat,
        8,
        true
      );
    }

    // Recessed central drive-pit floor (only 0.24m below boarding deck -> clears moving cabins while staying safely walkable!)
    registerStaticBox(
      targetGroup,
      casters,
      0,
      deckY - 0.49,
      uCenter - dirSign * 1.4,
      R_PLAT_INNER * 2.02,
      0.5,
      R_PLAT_INNER + ST_STRAIGHT + 1.0,
      fieldStoneMat,
      8,
      false
    );
    // Block walking out the open cable-portal launch end of the station pit (cabins pass overhead / through portal)
    colliders.push(
      makeLineObbCollider(
        0,
        uCenter - dirSign * (ST_STRAIGHT + 1.1),
        R_PLAT_INNER + 0.1,
        0.35,
        deckY - 0.5,
        deckY + 2.4
      )
    );
    // Central bullwheel vertical drive shaft & motor housing
    registerStaticBox(
      targetGroup,
      casters,
      0,
      deckY + 2.4,
      uCenter,
      1.35,
      5.6,
      1.35,
      pylonSteelMat,
      4,
      true
    );
    registerStaticBox(
      targetGroup,
      casters,
      0,
      deckY + 0.55,
      uCenter,
      2.2,
      1.25,
      2.2,
      darkTimberMat,
      4,
      true
    );

    // Central drive-pit inner safety rail (prevents walking off the inner pit edge!)
    colliders.push(
      makeLineObbCollider(0, uCenter - dirSign * 0.6, 2.2, 2.2, deckY - 0.2, deckY + 3.0)
    );
  };

  // =========================================================================
  // 1. GROUND STATION ("Alpine Base Station" at x = -158, z = -7000)
  // =========================================================================
  {
    const baseRoot = new THREE.Group();
    baseRoot.position.set(SKI_CHALET_BASE_X, 0, SKI_CHALET_BASE_Z);
    baseRoot.rotation.y = LINE_YAW;
    const baseBake = new THREE.Group();
    const baseCasters: StaticShadowCaster[] = [];

    // U-shaped boarding deck & masonry plinth
    buildStationConcourseDeck(baseBake, baseCasters, 0.0, BASE_DECK_Y, false, 1.4);

    // Overhead rotating bullwheel + steel drive beams + acceleration launch gantry
    buildBullwheel(0, BASE_CABLE_Y, 0, baseRoot);

    // Overhead station steel track rail girders (supports cars around bullwheel and out the launch portal)
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        baseBake,
        baseCasters,
        sgn * R_WHEEL,
        BASE_CABLE_Y + 0.36,
        PORTAL_U_BASE * 0.5,
        0.34,
        0.42,
        PORTAL_U_BASE + 0.8,
        pylonSteelMat,
        4,
        true
      );
    }
    // Cross portal gantry frame at base station launch exit (u = PORTAL_U_BASE)
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        baseBake,
        baseCasters,
        sgn * (R_WHEEL + 1.45),
        (BASE_CABLE_Y + 0.6) * 0.5,
        PORTAL_U_BASE,
        0.55,
        BASE_CABLE_Y + 1.1,
        0.55,
        pylonSteelMat,
        4,
        true
      );
    }
    registerStaticBox(
      baseBake,
      baseCasters,
      0,
      BASE_CABLE_Y + 0.85,
      PORTAL_U_BASE,
      (R_WHEEL + 1.8) * 2,
      0.56,
      0.62,
      pylonSteelMat,
      4,
      true
    );

    // Heavy timber corner posts supporting the steep snow-covered Alpine Station Roof
    const roofEaveY = BASE_CABLE_Y + 1.45; // 7.29m
    const postPositions: Array<[number, number]> = [
      [-8.6, 6.2],
      [8.6, 6.2],
      [8.6, 3.6],
      [-8.6, -1.0],
      [8.6, -2.1],
      [-7.2, -7.2],
      [7.2, -7.2],
      [0, -8.7],
    ];
    for (const [pr, pu] of postPositions) {
      registerStaticBox(
        baseBake,
        baseCasters,
        pr,
        BASE_DECK_Y + (roofEaveY - BASE_DECK_Y) * 0.5,
        pu,
        0.52,
        roofEaveY - BASE_DECK_Y,
        0.52,
        darkTimberMat,
        4,
        true
      );
      colliders.push(makeLineObbCollider(pr, pu, 0.34, 0.34, BASE_DECK_Y - 0.1, roofEaveY));
    }

    // Perimeter low stone-and-timber safety railings around the Base Station (leaving east entry ramp open!)
    // West railing (r = -8.7, u in [-7.2, +6.4])
    registerStaticBox(baseBake, baseCasters, -8.75, BASE_DECK_Y + 0.52, -0.4, 0.3, 1.04, 13.6, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(-8.75, -0.4, 0.35, 6.9, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    // South back wall / timber windbreak behind bullwheel (u = -8.75, r in [-7.2, +7.2])
    registerStaticBox(baseBake, baseCasters, 0, BASE_DECK_Y + 2.6, -8.85, 14.8, 5.2, 0.48, logWallMat, 6, true);
    colliders.push(makeLineObbCollider(0, -8.85, 7.6, 0.4, BASE_DECK_Y - 0.1, BASE_DECK_Y + 5.2));
    // South-west & south-east chamfered railings
    colliders.push(makeLineObbCollider(-7.9, -7.9, 1.4, 1.4, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    colliders.push(makeLineObbCollider(7.9, -7.9, 1.4, 1.4, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    // East railing split around the wide 5.2m entrance ramp (ramp spans u in [-1.8, +3.4])
    registerStaticBox(baseBake, baseCasters, 8.75, BASE_DECK_Y + 0.52, -4.8, 0.3, 1.04, 5.6, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(8.75, -4.8, 0.35, 2.9, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    registerStaticBox(baseBake, baseCasters, 8.75, BASE_DECK_Y + 0.52, 4.9, 0.3, 1.04, 2.8, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(8.75, 4.9, 0.35, 1.5, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    // North launch edge safety railings on west & east wings (blocks walking off into cable trench)
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(baseBake, baseCasters, sgn * 6.9, BASE_DECK_Y + 0.52, 6.45, 4.1, 1.04, 0.28, darkTimberMat, 4, true);
      colliders.push(makeLineObbCollider(sgn * 6.9, 6.45, 2.15, 0.32, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    }

    // Steep pitched Alpine Gable Roof over the Base Station (spanning u in [-10.0, +7.6], r in [-10.2, +10.2])
    const roofSpanU = 18.2;
    const roofMidU = -1.2;
    const roofPitch = 0.44; // ~25 deg
    const slopeHalfW = 10.6;
    const slopeLen = slopeHalfW / Math.cos(roofPitch);
    const roofRidgeY = roofEaveY + slopeHalfW * Math.tan(roofPitch);
    for (const sgn of [-1, 1] as const) {
      const slopeCenterR = sgn * (slopeHalfW * 0.5);
      const slopeCenterY = (roofEaveY + roofRidgeY) * 0.5;
      registerStaticBox(
        baseBake,
        baseCasters,
        slopeCenterR,
        slopeCenterY,
        roofMidU,
        slopeLen,
        0.34,
        roofSpanU,
        darkTimberMat,
        6,
        true,
        -sgn * roofPitch
      );
      // Fresh snow cap resting atop each roof slope (proud +0.20m -> zero coplanar!)
      registerStaticBox(
        baseBake,
        baseCasters,
        slopeCenterR,
        slopeCenterY + 0.22,
        roofMidU,
        slopeLen * 0.98,
        0.16,
        roofSpanU - 0.3,
        snowMat,
        6,
        false,
        -sgn * roofPitch
      );
    }
    // Exposed timber ridge beam & front/rear gable fascia beams
    registerStaticBox(baseBake, baseCasters, 0, roofRidgeY + 0.15, roofMidU, 0.46, 0.46, roofSpanU + 0.8, darkTimberMat, 4, true);
    registerStaticBox(baseBake, baseCasters, 0, roofEaveY + 0.12, 6.8, 18.4, 0.45, 0.42, darkTimberMat, 4, true);

    // Illuminated Station Sign facing East toward Silver Line Mountain Station
    const baseSignMat = mats.createUnionSignMaterial(
      'ALPINE AERIAL CABLEWAY',
      'SUMMIT SKI CHALET · BOARDING'
    );
    const baseSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(6.8, 1.3)), baseSignMat);
    baseSign.position.set(9.12, BASE_DECK_Y + 4.4, -0.8);
    baseSign.rotation.y = Math.PI / 2;
    baseRoot.add(baseSign);

    // Wide gentle timber-and-stone entrance ramp on East side (r in [9.0, 13.6], u in [-1.8, +3.4])
    const rampLen = 4.6;
    const rampAng = Math.atan2(BASE_DECK_Y, rampLen);
    const rampHyp = Math.hypot(rampLen, BASE_DECK_Y);
    registerStaticBox(
      baseBake,
      baseCasters,
      R_PLAT_OUTER + rampLen * 0.5,
      BASE_DECK_Y * 0.5 - 0.08,
      0.8,
      rampHyp,
      0.22,
      5.2,
      deckPlankMat,
      6,
      false,
      -rampAng
    );
    // Low stone cheek curbs flanking the entrance ramp
    for (const uEdge of [-1.85, 3.45]) {
      registerStaticBox(
        baseBake,
        baseCasters,
        R_PLAT_OUTER + rampLen * 0.5,
        BASE_DECK_Y * 0.5 + 0.16,
        uEdge,
        rampLen,
        0.6,
        0.34,
        fieldStoneMat,
        4,
        true
      );
    }

    // Lit alpine footpath running East from the Base Station ramp toward Silver Line Mountain Station (r = 13.5..42.5, u ≈ 0.8)
    registerStaticBox(
      baseBake,
      baseCasters,
      28.0,
      0.03,
      0.8,
      29.2,
      0.06,
      4.4,
      walkwayStoneMat,
      8,
      false
    );
    // Timber trailhead lanterns & wooden welcome signpost beside the Silver Line West Platform
    for (const rLamp of [15.5, 24.0, 32.5, 40.5]) {
      for (const uSide of [-1.6, 3.2]) {
        registerStaticBox(baseBake, baseCasters, rLamp, 1.35, uSide, 0.22, 2.7, 0.22, darkTimberMat, 3, true);
        const globe = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.18, 8, 6)), warmLampMat);
        globe.position.set(rLamp, 2.82, -uSide);
        baseRoot.add(globe);
      }
      pushLineLight(rLamp, 3.1, 0.8, 0xffd290, 9.5, 19, 0.7, rLamp * 0.3);
    }
    // Trailhead directional signpost near Silver Line West Platform
    registerStaticBox(baseBake, baseCasters, 41.2, 1.65, -2.5, 0.24, 3.3, 0.24, darkTimberMat, 3, true);
    registerStaticBox(baseBake, baseCasters, 41.28, 2.65, -2.5, 0.12, 0.92, 3.55, darkTimberMat, 3, true);
    const trailSignMat = mats.createUnionSignMaterial('ALPINE CABLEWAY', 'SUMMIT SKI CHALET');
    const trailSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(3.4, 0.82)), trailSignMat);
    trailSign.position.set(41.38, 2.65, 2.5);
    trailSign.rotation.y = Math.PI / 2;
    baseRoot.add(trailSign);

    // Base station overhead concourse lanterns & warm pooled lights
    for (const [lr, lu] of [
      [-6.8, 2.5],
      [6.8, 2.5],
      [-5.5, -5.5],
      [5.5, -5.5],
      [0, -7.0],
    ]) {
      const lamp = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.22, 8, 6)), warmLampMat);
      lamp.position.set(lr, BASE_DECK_Y + 4.35, -lu);
      baseRoot.add(lamp);
      pushLineLight(lr, BASE_DECK_Y + 4.1, lu, 0xffd59a, 14, 24, 0.8, lr + lu);
    }

    // Snow-dusted pine trees framing the Base Station
    for (const [tr, tu, sc] of [
      [-12.8, -5.5, 1.15],
      [-13.5, 3.5, 0.95],
      [-9.5, -13.2, 1.2],
      [9.5, -12.8, 1.05],
      [18.5, -6.5, 0.9],
      [28.5, 7.8, 1.1],
    ]) {
      addPineTree(baseBake, baseCasters, tr, 0.0, tu, sc);
    }

    // Rain shelter covering the Base Station concourse
    const baseMinW = { x: 0, z: 0 };
    const baseMaxW = { x: 0, z: 0 };
    lineToWorldXZ(0, -1.2, baseMinW);
    rainShelters.push({
      minX: baseMinW.x - 10.5,
      maxX: baseMinW.x + 10.5,
      minZ: baseMinW.z - 10.5,
      maxZ: baseMinW.z + 10.5,
      minY: BASE_DECK_Y - 0.5,
      maxY: roofRidgeY + 0.5,
    });

    // Sky obstacle for airship avoidance
    lineToWorldXZ(0, 0, baseMaxW);
    skyObstacles.push({
      minX: baseMaxW.x - 12,
      maxX: baseMaxW.x + 12,
      minZ: baseMaxW.z - 12,
      maxZ: baseMaxW.z + 12,
      minY: 0,
      maxY: roofRidgeY + 4,
    });

    bakeInto(baseBake, baseRoot);
    group.add(baseRoot);

    const baseShadowGeo = buildStaticShadowVolumeGeometry(baseCasters);
    let baseShadowMesh: THREE.Mesh | null = null;
    if (baseShadowGeo) {
      ownedGeometries.push(baseShadowGeo);
      baseShadowMesh = new THREE.Mesh(baseShadowGeo);
      baseShadowMesh.frustumCulled = false;
      shadowVolumeGroup.add(baseShadowMesh);
    }

    spatialChunks.push({
      group: baseRoot,
      shadowMesh: baseShadowMesh,
      centerX: SKI_CHALET_BASE_X + 12,
      centerZ: SKI_CHALET_BASE_Z,
      radiusPad: 42,
    });
  }

  // =========================================================================
  // 2. FOUR STEEL LATTICE MOUNTAIN PYLONS (nodes 1..4)
  // =========================================================================
  for (let pi = 1; pi <= 4; pi++) {
    const pU = nodeUs[pi];
    const saddleY = nodeCableYs[pi];
    const groundY = nodeGroundYs[pi];
    const baseFootY = groundY - 18.0; // Deep rock anchorage (zero floating on any slope!)
    const towerH = saddleY - baseFootY;
    const pWorld = { x: 0, z: 0 };
    lineToWorldXZ(0, pU, pWorld);

    const pylonRoot = new THREE.Group();
    pylonRoot.position.set(SKI_CHALET_BASE_X, 0, SKI_CHALET_BASE_Z);
    pylonRoot.rotation.y = LINE_YAW;
    const pylonBake = new THREE.Group();
    const pylonCasters: StaticShadowCaster[] = [];

    // Concrete mountain rock pier pedestal
    const pierH = Math.max(4.0, groundY + 2.2 - baseFootY);
    registerStaticBox(
      pylonBake,
      pylonCasters,
      0,
      baseFootY + pierH * 0.5,
      pU,
      4.4,
      pierH,
      4.4,
      fieldStoneMat,
      6,
      true
    );

    // Four tapered steel lattice corner legs rising to the crossarm
    const legBotY = groundY + 1.8;
    const legTopY = saddleY - 0.5;
    const legH = Math.max(6.0, legTopY - legBotY);
    const legMidY = (legBotY + legTopY) * 0.5;
    for (const sr of [-1, 1] as const) {
      for (const su of [-1, 1] as const) {
        registerStaticBox(
          pylonBake,
          pylonCasters,
          sr * 1.15,
          legMidY,
          pU + su * 1.15,
          0.34,
          legH,
          0.34,
          pylonSteelMat,
          4,
          true,
          sr * 0.045,
          -su * 0.045
        );
      }
    }
    // Horizontal bracing rings along tower height
    const ringCount = Math.max(3, Math.floor(legH / 4.2));
    for (let ri = 0; ri < ringCount; ri++) {
      const f = (ri + 0.5) / ringCount;
      const ry = THREE.MathUtils.lerp(legBotY + 1.5, legTopY - 1.2, f);
      const halfSpan = THREE.MathUtils.lerp(1.45, 0.85, f);
      registerStaticBox(pylonBake, pylonCasters, 0, ry, pU - halfSpan, halfSpan * 2.1, 0.22, 0.22, pylonSteelMat, 4, false);
      registerStaticBox(pylonBake, pylonCasters, 0, ry, pU + halfSpan, halfSpan * 2.1, 0.22, 0.22, pylonSteelMat, 4, false);
      registerStaticBox(pylonBake, pylonCasters, -halfSpan, ry, pU, 0.22, 0.22, halfSpan * 2.1, pylonSteelMat, 4, false);
      registerStaticBox(pylonBake, pylonCasters, halfSpan, ry, pU, 0.22, 0.22, halfSpan * 2.1, pylonSteelMat, 4, false);
    }

    // Wide steel T-head crossarm (8.8m wide) carrying both Uphill & Downhill sheave batteries
    registerStaticBox(pylonBake, pylonCasters, 0, saddleY + 0.45, pU, 9.2, 0.65, 0.95, pylonSteelMat, 4, true);
    // Diagonal knee braces beneath crossarm
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        pylonBake,
        pylonCasters,
        sgn * 2.35,
        saddleY - 0.85,
        pU,
        3.6,
        0.28,
        0.34,
        pylonSteelMat,
        4,
        true,
        sgn * 0.62
      );
    }

    // Angled 6-wheel sheave batteries matching exact cable slope on both Uphill (+R) and Downhill (-R) sides
    const prevSlope = (nodeCableYs[pi] - nodeCableYs[pi - 1]) / (nodeUs[pi] - nodeUs[pi - 1]);
    const nextSlope = (nodeCableYs[pi + 1] - nodeCableYs[pi]) / (nodeUs[pi + 1] - nodeUs[pi]);
    const avgPitch = Math.atan((prevSlope + nextSlope) * 0.5);
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        pylonBake,
        pylonCasters,
        sgn * R_WHEEL,
        saddleY - 0.08,
        pU,
        0.52,
        0.48,
        4.2,
        bullwheelSteelMat,
        4,
        true,
        0,
        avgPitch
      );
    }

    // Service beacon mast & glowing amber alpine aircraft warning lamp on tower crown
    registerStaticBox(pylonBake, pylonCasters, 0, saddleY + 1.8, pU, 0.16, 2.2, 0.16, pylonSteelMat, 2, false);
    const beacon = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.22, 8, 6)), beaconAmberMat);
    beacon.position.set(0, saddleY + 2.95, -pU);
    pylonRoot.add(beacon);
    pushLineLight(0, saddleY + 3.1, pU, 0xffaa44, 10, 22, 1.6, pi * 1.3);

    skyObstacles.push({
      minX: pWorld.x - 5.5,
      maxX: pWorld.x + 5.5,
      minZ: pWorld.z - 5.5,
      maxZ: pWorld.z + 5.5,
      minY: groundY,
      maxY: saddleY + 5.0,
    });

    bakeInto(pylonBake, pylonRoot);
    group.add(pylonRoot);

    const pShadowGeo = buildStaticShadowVolumeGeometry(pylonCasters);
    let pShadowMesh: THREE.Mesh | null = null;
    if (pShadowGeo) {
      ownedGeometries.push(pShadowGeo);
      pShadowMesh = new THREE.Mesh(pShadowGeo);
      pShadowMesh.frustumCulled = false;
      shadowVolumeGroup.add(pShadowMesh);
    }

    spatialChunks.push({
      group: pylonRoot,
      shadowMesh: pShadowMesh,
      centerX: pWorld.x,
      centerZ: pWorld.z,
      radiusPad: Math.max(24, towerH * 0.4),
    });
  }

  // =========================================================================
  // 3. TWIN CATENARY HAUL CABLES (5 spatially culled spans so fog/distance culling matches normal blocks)
  // =========================================================================
  for (let si = 0; si < nodeUs.length - 1; si++) {
    const u0 = nodeUs[si];
    const u1 = nodeUs[si + 1];
    const spanRoot = new THREE.Group();
    spanRoot.position.set(SKI_CHALET_BASE_X, 0, SKI_CHALET_BASE_Z);
    spanRoot.rotation.y = LINE_YAW;
    const spanBake = new THREE.Group();

    const segCount = 12;
    for (const rSide of [-R_WHEEL, R_WHEEL] as const) {
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j <= segCount; j++) {
        const u = THREE.MathUtils.lerp(u0, u1, j / segCount);
        const y = evalCableProfile(u).y;
        pts.push(new THREE.Vector3(rSide, y, -u));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      // Primary haul rope + upper carrier track cable
      const ropeGeo = regGeo(new THREE.TubeGeometry(curve, 18, 0.075, 5, false));
      const ropeMesh = new THREE.Mesh(ropeGeo, cableSteelMat);
      spanBake.add(ropeMesh);
    }

    bakeInto(spanBake, spanRoot);
    group.add(spanRoot);

    const midU = (u0 + u1) * 0.5;
    const midPt = { x: 0, z: 0 };
    lineToWorldXZ(0, midU, midPt);
    spatialChunks.push({
      group: spanRoot,
      shadowMesh: null,
      centerX: midPt.x,
      centerZ: midPt.z,
      radiusPad: (u1 - u0) * 0.55,
    });
  }

  // =========================================================================
  // 4. SUMMIT SKI CHALET & UPPER CABLE CAR STATION ("Nordic Ridge Ski Chalet")
  // =========================================================================
  {
    const chaletRoot = new THREE.Group();
    chaletRoot.position.set(SKI_CHALET_BASE_X, 0, SKI_CHALET_BASE_Z);
    chaletRoot.rotation.y = LINE_YAW;
    const chaletBake = new THREE.Group();
    const chaletCasters: StaticShadowCaster[] = [];

    const FOUNDATION_DEPTH = 28.0; // Anchored deep into mountain cliff (zero floating!)

    // --- 4A. Upper Cable Car Station Concourse & Bullwheel ---
    buildStationConcourseDeck(chaletBake, chaletCasters, UPPER_U, chaletDeckY, true, FOUNDATION_DEPTH);
    buildBullwheel(0, upperCableY, UPPER_U, chaletRoot);

    // Overhead station track girders & mountain-edge arrival gantry at u = PORTAL_U_UPPER
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        chaletBake,
        chaletCasters,
        sgn * R_WHEEL,
        upperCableY + 0.36,
        (PORTAL_U_UPPER + UPPER_U) * 0.5,
        0.34,
        0.42,
        UPPER_U - PORTAL_U_UPPER + 0.8,
        pylonSteelMat,
        4,
        true
      );
    }
    // Portal frame at upper cliff edge (u = UPPER_U - ST_STRAIGHT - 2.0)
    const upPortalU = UPPER_U - ST_STRAIGHT - 1.5;
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        chaletBake,
        chaletCasters,
        sgn * (R_WHEEL + 1.45),
        chaletDeckY + (upperCableY - chaletDeckY) * 0.5,
        upPortalU,
        0.55,
        upperCableY - chaletDeckY + 1.2,
        0.55,
        pylonSteelMat,
        4,
        true
      );
    }
    registerStaticBox(
      chaletBake,
      chaletCasters,
      0,
      upperCableY + 0.82,
      upPortalU,
      (R_WHEEL + 1.8) * 2,
      0.56,
      0.62,
      pylonSteelMat,
      4,
      true
    );

    // Upper Station pitched snow-capped roof shelter
    const upEaveY = upperCableY + 1.42;
    const upRoofPitch = 0.42;
    const upSlopeHalfW = 10.6;
    const upSlopeLen = upSlopeHalfW / Math.cos(upRoofPitch);
    const upRidgeY = upEaveY + upSlopeHalfW * Math.tan(upRoofPitch);
    const upRoofMidU = UPPER_U + 1.6;
    const upRoofSpanU = 17.6;
    for (const sgn of [-1, 1] as const) {
      const sr = sgn * (upSlopeHalfW * 0.5);
      const sy = (upEaveY + upRidgeY) * 0.5;
      registerStaticBox(chaletBake, chaletCasters, sr, sy, upRoofMidU, upSlopeLen, 0.34, upRoofSpanU, darkTimberMat, 6, true, -sgn * upRoofPitch);
      registerStaticBox(chaletBake, chaletCasters, sr, sy + 0.22, upRoofMidU, upSlopeLen * 0.98, 0.16, upRoofSpanU - 0.3, snowMat, 6, false, -sgn * upRoofPitch);
    }
    registerStaticBox(chaletBake, chaletCasters, 0, upRidgeY + 0.15, upRoofMidU, 0.46, 0.46, upRoofSpanU + 0.8, darkTimberMat, 4, true);

    // Upper Station timber roof posts
    for (const [pr, pu] of [
      [-8.6, UPPER_U - 6.0],
      [8.6, UPPER_U - 6.0],
      [-8.6, UPPER_U + 1.5],
      [8.6, UPPER_U + 1.5],
      [-8.4, UPPER_U + 8.6],
      [8.4, UPPER_U + 8.6],
    ]) {
      registerStaticBox(
        chaletBake,
        chaletCasters,
        pr,
        chaletDeckY + (upEaveY - chaletDeckY) * 0.5,
        pu,
        0.52,
        upEaveY - chaletDeckY,
        0.52,
        darkTimberMat,
        4,
        true
      );
      colliders.push(makeLineObbCollider(pr, pu, 0.34, 0.34, chaletDeckY - 0.1, upEaveY));
    }

    // Upper Station cliffside safety railings (south entry & west edge)
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(chaletBake, chaletCasters, sgn * 6.9, chaletDeckY + 0.55, UPPER_U - 6.45, 4.1, 1.1, 0.28, darkTimberMat, 4, true);
      colliders.push(makeLineObbCollider(sgn * 6.9, UPPER_U - 6.45, 2.15, 0.35, chaletDeckY - 0.1, chaletDeckY + 2.4));
    }
    // West cliffside railing along upper station
    registerStaticBox(chaletBake, chaletCasters, -8.8, chaletDeckY + 0.55, UPPER_U + 1.4, 0.28, 1.1, 15.6, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(-8.8, UPPER_U + 1.4, 0.35, 8.0, chaletDeckY - 0.1, chaletDeckY + 2.4));

    // --- 4B. Panoramic Alpine Viewing Deck & Covered Veranda (flush at chaletDeckY) ---
    // Breezeway & Front Veranda bridging Upper Station (u = UPPER_U + 9.0) into Ski Chalet (u = UPPER_U + 13.0)
    registerStaticBox(chaletBake, chaletCasters, 0.5, chaletDeckY - 0.12, UPPER_U + 11.0, 26.0, 0.24, 5.2, deckPlankMat, 6, false);
    registerStaticBox(chaletBake, chaletCasters, 0.5, chaletDeckY - 0.24 - FOUNDATION_DEPTH * 0.5, UPPER_U + 11.0, 25.4, FOUNDATION_DEPTH, 4.8, fieldStoneMat, 8, true);

    // East Panoramic Cliffside Viewing Deck (r in [8.5, 13.8], u in [UPPER_U - 3.5, UPPER_U + 13.5])
    registerStaticBox(chaletBake, chaletCasters, 11.2, chaletDeckY - 0.12, UPPER_U + 5.0, 5.6, 0.24, 17.4, deckPlankMat, 6, false);
    registerStaticBox(chaletBake, chaletCasters, 11.2, chaletDeckY - 0.24 - FOUNDATION_DEPTH * 0.5, UPPER_U + 5.0, 5.2, FOUNDATION_DEPTH, 16.8, fieldStoneMat, 8, true);

    // Panoramic Deck railings + safety colliders (east cliff edge, south edge, north edge)
    registerStaticBox(chaletBake, chaletCasters, 13.85, chaletDeckY + 0.55, UPPER_U + 5.0, 0.26, 1.1, 17.4, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(13.85, UPPER_U + 5.0, 0.35, 8.9, chaletDeckY - 0.1, chaletDeckY + 2.4));
    registerStaticBox(chaletBake, chaletCasters, 11.2, chaletDeckY + 0.55, UPPER_U - 3.55, 5.6, 1.1, 0.26, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(11.2, UPPER_U - 3.55, 2.9, 0.35, chaletDeckY - 0.1, chaletDeckY + 2.4));
    registerStaticBox(chaletBake, chaletCasters, 11.2, chaletDeckY + 0.55, UPPER_U + 13.55, 5.6, 1.1, 0.26, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(11.2, UPPER_U + 13.55, 2.9, 0.35, chaletDeckY - 0.1, chaletDeckY + 2.4));
    // West veranda edge railing (r = -12.3, u in [UPPER_U + 8.5, UPPER_U + 13.4])
    registerStaticBox(chaletBake, chaletCasters, -12.2, chaletDeckY + 0.55, UPPER_U + 11.0, 0.26, 1.1, 5.2, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(-12.2, UPPER_U + 11.0, 0.35, 2.8, chaletDeckY - 0.1, chaletDeckY + 2.4));
    registerStaticBox(chaletBake, chaletCasters, -10.5, chaletDeckY + 0.55, UPPER_U + 8.55, 3.8, 1.1, 0.26, darkTimberMat, 4, true);
    colliders.push(makeLineObbCollider(-10.5, UPPER_U + 8.55, 2.0, 0.35, chaletDeckY - 0.1, chaletDeckY + 2.4));

    // Vintage wooden Ski Racks stocked with colorful 1930s wooden skis on the Veranda!
    const skiMats = [skiRedMat, skiBlueMat, skiGoldMat, carCrimsonMat];
    for (const rackR of [-6.8, 4.6]) {
      registerStaticBox(chaletBake, chaletCasters, rackR, chaletDeckY + 0.72, CHALET_WALL_SOUTH_U - 0.75, 2.4, 0.14, 0.45, darkTimberMat, 3, false);
      registerStaticBox(chaletBake, chaletCasters, rackR, chaletDeckY + 1.48, CHALET_WALL_SOUTH_U - 0.68, 2.4, 0.12, 0.16, darkTimberMat, 3, false);
      for (const sgn of [-1, 1] as const) {
        registerStaticBox(chaletBake, chaletCasters, rackR + sgn * 1.12, chaletDeckY + 0.8, CHALET_WALL_SOUTH_U - 0.72, 0.14, 1.6, 0.35, darkTimberMat, 3, true);
      }
      for (let sk = 0; sk < 5; sk++) {
        const sx = rackR - 0.84 + sk * 0.42;
        const sm = skiMats[(sk + (rackR > 0 ? 2 : 0)) % skiMats.length];
        registerStaticBox(chaletBake, chaletCasters, sx - 0.06, chaletDeckY + 1.05, CHALET_WALL_SOUTH_U - 0.62, 0.09, 1.98, 0.04, sm, 2, false, 0, -0.14);
        registerStaticBox(chaletBake, chaletCasters, sx + 0.06, chaletDeckY + 1.05, CHALET_WALL_SOUTH_U - 0.62, 0.09, 1.98, 0.04, sm, 2, false, 0, -0.14);
      }
      colliders.push(makeLineObbCollider(rackR, CHALET_WALL_SOUTH_U - 0.72, 1.25, 0.35, chaletDeckY, chaletDeckY + 2.0));
    }

    // --- 4C. Walkable Grand Alpine Ski Chalet Lodge (u in [U+13, U+25], r in [-10.5, +8.5]) ---
    const chaletFloorY = chaletDeckY + CHALET_FLOOR_OFFSET;
    const chaletCenterR = (CHALET_R_MIN + CHALET_R_MAX) * 0.5; // -1.0
    const chaletCenterU = (CHALET_WALL_SOUTH_U + CHALET_WALL_NORTH_U) * 0.5; // U + 19.0
    const chaletW = CHALET_R_MAX - CHALET_R_MIN; // 19.0m
    const chaletD = CHALET_WALL_NORTH_U - CHALET_WALL_SOUTH_U; // 12.0m
    const wallH = 4.6;
    const wallTopY = chaletFloorY + wallH;

    // Chalet stone foundation pier + warm oak plank interior floor
    registerStaticBox(
      chaletBake,
      chaletCasters,
      chaletCenterR,
      chaletDeckY - FOUNDATION_DEPTH * 0.5,
      chaletCenterU,
      chaletW + 0.6,
      FOUNDATION_DEPTH,
      chaletD + 0.6,
      fieldStoneMat,
      8,
      true
    );
    registerStaticBox(
      chaletBake,
      chaletCasters,
      chaletCenterR,
      chaletFloorY - 0.14,
      chaletCenterU,
      chaletW,
      0.28,
      chaletD,
      floorOakMat,
      6,
      false
    );

    // Helper: build a log wall segment with panoramic window cutouts
    const addWindowedWallR = (
      uWall: number,
      r0: number,
      r1: number,
      hasWindows: boolean
    ) => {
      const span = r1 - r0;
      const mid = (r0 + r1) * 0.5;
      if (!hasWindows || span < 2.6) {
        registerStaticBox(chaletBake, chaletCasters, mid, chaletFloorY + wallH * 0.5, uWall, span, wallH, 0.44, logWallMat, 5, true);
      } else {
        // Wainscot below windows (0..1.15m) + header above (3.25..4.6m) + corner piers + glass
        registerStaticBox(chaletBake, chaletCasters, mid, chaletFloorY + 0.575, uWall, span, 1.15, 0.44, logWallMat, 5, true);
        registerStaticBox(chaletBake, chaletCasters, mid, chaletFloorY + 3.925, uWall, span, 1.35, 0.44, logWallMat, 5, true);
        const pierW = 0.72;
        registerStaticBox(chaletBake, chaletCasters, r0 + pierW * 0.5, chaletFloorY + 2.2, uWall, pierW, 2.1, 0.46, darkTimberMat, 4, true);
        registerStaticBox(chaletBake, chaletCasters, r1 - pierW * 0.5, chaletFloorY + 2.2, uWall, pierW, 2.1, 0.46, darkTimberMat, 4, true);
        // Center mullion
        registerStaticBox(chaletBake, chaletCasters, mid, chaletFloorY + 2.2, uWall, 0.22, 2.1, 0.28, darkTimberMat, 4, true);
        // Window glass pane
        const winGeo = regGeo(new THREE.BoxGeometry(span - pierW * 2, 2.05, 0.08));
        const winMesh = new THREE.Mesh(winGeo, chaletGlassMat);
        winMesh.position.set(mid, chaletFloorY + 2.2, -uWall);
        chaletRoot.add(winMesh);
      }
      colliders.push(makeLineObbCollider(mid, uWall, span * 0.5 + 0.05, 0.34, chaletFloorY - 0.2, wallTopY));
    };

    // South front wall split around wide open entrance doorway (r in [DOOR-1.65, DOOR+1.65])
    addWindowedWallR(CHALET_WALL_SOUTH_U, CHALET_R_MIN, CHALET_DOOR_R_CENTER - CHALET_DOOR_HALF_W, true);
    addWindowedWallR(CHALET_WALL_SOUTH_U, CHALET_DOOR_R_CENTER + CHALET_DOOR_HALF_W, CHALET_R_MAX, true);
    // Heavy timber doorway lintel & jambs
    registerStaticBox(
      chaletBake,
      chaletCasters,
      CHALET_DOOR_R_CENTER,
      chaletFloorY + 3.85,
      CHALET_WALL_SOUTH_U,
      CHALET_DOOR_HALF_W * 2 + 0.5,
      1.5,
      0.52,
      darkTimberMat,
      4,
      true
    );
    // Swung-open decorative double timber lodge doors
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        chaletBake,
        chaletCasters,
        CHALET_DOOR_R_CENTER + sgn * (CHALET_DOOR_HALF_W + 0.08),
        chaletFloorY + 1.55,
        CHALET_WALL_SOUTH_U + 0.65,
        0.12,
        3.05,
        1.15,
        darkTimberMat,
        4,
        true
      );
    }

    // North back wall (solid alpine timber behind grand stone fireplace, flanked by windows)
    addWindowedWallR(CHALET_WALL_NORTH_U, CHALET_R_MIN, CHALET_DOOR_R_CENTER - 2.6, true);
    addWindowedWallR(CHALET_WALL_NORTH_U, CHALET_DOOR_R_CENTER - 2.6, CHALET_DOOR_R_CENTER + 2.6, false);
    addWindowedWallR(CHALET_WALL_NORTH_U, CHALET_DOOR_R_CENTER + 2.6, CHALET_R_MAX, true);

    // West & East side walls with panoramic alpine windows
    for (const rWall of [CHALET_R_MIN, CHALET_R_MAX]) {
      registerStaticBox(chaletBake, chaletCasters, rWall, chaletFloorY + 0.575, chaletCenterU, 0.44, 1.15, chaletD, logWallMat, 5, true);
      registerStaticBox(chaletBake, chaletCasters, rWall, chaletFloorY + 3.925, chaletCenterU, 0.44, 1.35, chaletD, logWallMat, 5, true);
      for (const uPier of [CHALET_WALL_SOUTH_U + 0.6, chaletCenterU, CHALET_WALL_NORTH_U - 0.6]) {
        registerStaticBox(chaletBake, chaletCasters, rWall, chaletFloorY + 2.2, uPier, 0.48, 2.1, 0.85, darkTimberMat, 4, true);
      }
      for (const uWin of [chaletCenterU - 2.8, chaletCenterU + 2.8]) {
        const winGeo = regGeo(new THREE.BoxGeometry(0.08, 2.05, 4.4));
        const winMesh = new THREE.Mesh(winGeo, chaletGlassMat);
        winMesh.position.set(rWall, chaletFloorY + 2.2, -uWin);
        chaletRoot.add(winMesh);
      }
      colliders.push(makeLineObbCollider(rWall, chaletCenterU, 0.34, chaletD * 0.5 + 0.1, chaletFloorY - 0.2, wallTopY));
    }

    // Steep Snow-Capped Swiss Chalet Gable Roof (ridge runs E-W across chalet, huge dramatic overhanging eaves!)
    const chaletPitch = 0.56; // ~32 deg alpine snow roof!
    const roofOverhangR = 2.2;
    const roofOverhangU = 2.4;
    const chaletRoofW = chaletW + roofOverhangR * 2; // 23.4m
    const halfDepthRoof = chaletD * 0.5 + roofOverhangU; // 8.4m
    const chaletSlopeLen = halfDepthRoof / Math.cos(chaletPitch);
    const chaletEaveY = wallTopY - 0.35;
    const chaletRidgeY = chaletEaveY + halfDepthRoof * Math.tan(chaletPitch); // ~4.9m above eaves!

    for (const sgn of [-1, 1] as const) {
      const uSlope = chaletCenterU + sgn * (halfDepthRoof * 0.5);
      const ySlope = (chaletEaveY + chaletRidgeY) * 0.5;
      registerStaticBox(
        chaletBake,
        chaletCasters,
        chaletCenterR,
        ySlope,
        uSlope,
        chaletRoofW,
        0.38,
        chaletSlopeLen,
        darkTimberMat,
        6,
        true,
        0,
        -sgn * chaletPitch
      );
      // Thick alpine snow blanket on chalet roof slopes
      registerStaticBox(
        chaletBake,
        chaletCasters,
        chaletCenterR,
        ySlope + 0.25,
        uSlope,
        chaletRoofW - 0.2,
        0.2,
        chaletSlopeLen * 0.99,
        snowMat,
        6,
        false,
        0,
        -sgn * chaletPitch
      );
    }
    // Exposed timber gable end triangles (stepped timber beams closing west & east attic gables cleanly)
    const gableSteps = 5;
    for (let gi = 0; gi < gableSteps; gi++) {
      const f = (gi + 0.5) / gableSteps;
      const gY = THREE.MathUtils.lerp(wallTopY, chaletRidgeY - 0.2, f);
      const gSpan = chaletD * (1 - f);
      const gH = (chaletRidgeY - wallTopY) / gableSteps + 0.12;
      for (const rEnd of [CHALET_R_MIN, CHALET_R_MAX]) {
        registerStaticBox(chaletBake, chaletCasters, rEnd, gY, chaletCenterU, 0.42, gH, gSpan, logWallMat, 5, true);
      }
    }
    // Exposed heavy ridge beam + interior A-frame timber tie beams & king posts
    registerStaticBox(chaletBake, chaletCasters, chaletCenterR, chaletRidgeY + 0.1, chaletCenterU, chaletRoofW + 0.6, 0.52, 0.52, darkTimberMat, 4, true);
    for (const rTruss of [-6.5, -1.0, 4.5]) {
      registerStaticBox(chaletBake, chaletCasters, rTruss, wallTopY - 0.12, chaletCenterU, 0.34, 0.38, chaletD - 0.5, darkTimberMat, 4, true);
      registerStaticBox(
        chaletBake,
        chaletCasters,
        rTruss,
        (wallTopY + chaletRidgeY) * 0.5,
        chaletCenterU,
        0.28,
        chaletRidgeY - wallTopY,
        0.28,
        darkTimberMat,
        4,
        true
      );
      // Warm brass pendant lodge chandelier hanging from each truss
      registerStaticBox(chaletBake, chaletCasters, rTruss, wallTopY - 0.65, chaletCenterU, 0.08, 1.0, 0.08, carTrimBrassMat, 2, false);
      const chand = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.28, 10, 8)), warmLampMat);
      chand.position.set(rTruss, wallTopY - 1.25, -chaletCenterU);
      chaletRoot.add(chand);
      pushLineLight(rTruss, wallTopY - 1.4, chaletCenterU, 0xffd088, 12.5, 22, 0.6, rTruss * 0.7);
    }

    // --- 4D. Monumental Fieldstone Fireplace & Flickering Hearth (north wall) ---
    const fpU = CHALET_WALL_NORTH_U - 1.05;
    const fpR = CHALET_DOOR_R_CENTER;
    // Stone hearth slab & cheek piers + firebox hood + tall chimney stack rising above roof ridge!
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletFloorY + 0.14, fpU - 0.3, 4.4, 0.28, 1.85, fieldStoneMat, 4, false);
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(chaletBake, chaletCasters, fpR + sgn * 1.42, chaletFloorY + 1.15, fpU, 1.05, 2.3, 1.35, fieldStoneMat, 4, true);
    }
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletFloorY + 2.45, fpU - 0.05, 4.1, 0.32, 1.55, darkTimberMat, 4, true); // Mantel beam
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletFloorY + 5.8, fpU + 0.1, 2.9, 6.6, 1.35, fieldStoneMat, 5, true); // Chimney breast
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletRidgeY + 1.35, fpU + 0.1, 2.1, 2.7, 1.25, fieldStoneMat, 5, true); // Exterior chimney stack
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletRidgeY + 2.78, fpU + 0.1, 2.35, 0.22, 1.48, snowMat, 4, false);
    // Glowing logs, embers & animated warm fire flames inside the hearth
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletFloorY + 0.36, fpU - 0.05, 1.45, 0.22, 0.55, fireEmberMat, 2, false);
    registerStaticBox(chaletBake, chaletCasters, fpR - 0.2, chaletFloorY + 0.48, fpU - 0.05, 0.95, 0.2, 0.22, darkTimberMat, 2, false, 0.18, 0, 0.25);
    registerStaticBox(chaletBake, chaletCasters, fpR + 0.22, chaletFloorY + 0.5, fpU - 0.02, 0.92, 0.2, 0.22, darkTimberMat, 2, false, -0.22, 0, -0.3);
    for (let fi = 0; fi < 3; fi++) {
      const fGeo = regGeo(new THREE.ConeGeometry(0.24 - fi * 0.03, 0.72 + (fi % 2) * 0.2, 6));
      const flame = new THREE.Mesh(fGeo, fi === 1 ? fireFlameMat : fireEmberMat);
      flame.position.set(fpR + (fi - 1) * 0.34, chaletFloorY + 0.78, -(fpU - 0.05));
      chaletRoot.add(flame);
      fireFlameMeshes.push(flame);
    }
    // Crossed vintage skis mounted above the fireplace mantel!
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletFloorY + 3.25, fpU - 0.68, 0.11, 2.15, 0.04, skiRedMat, 2, false, 0.92);
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletFloorY + 3.25, fpU - 0.73, 0.11, 2.15, 0.04, skiGoldMat, 2, false, -0.92);

    // Warm flickering hearth firelight
    pushLineLight(fpR, chaletFloorY + 1.35, fpU - 1.15, 0xff9b42, 18.5, 24, 1.2, 0.4, 4.2);
    colliders.push(makeLineObbCollider(fpR, fpU - 0.1, 2.25, 0.95, chaletFloorY - 0.1, chaletFloorY + 4.0));

    // Cozy crimson woven hearth rug (proud +0.02m -> zero coplanar!)
    registerStaticBox(chaletBake, chaletCasters, fpR, chaletFloorY + 0.015, fpU - 2.6, 4.8, 0.03, 2.8, hearthRugMat, 4, false);

    // Alpine Lounge Furniture: rustic timber tables & benches (west side) + Ski Lodge Bar (east side)
    for (const uTab of [chaletCenterU - 2.6, chaletCenterU + 2.2]) {
      const tr = -6.6;
      registerStaticBox(chaletBake, chaletCasters, tr, chaletFloorY + 0.78, uTab, 2.4, 0.12, 1.1, darkTimberMat, 3, true);
      for (const sgn of [-1, 1] as const) {
        registerStaticBox(chaletBake, chaletCasters, tr + sgn * 0.95, chaletFloorY + 0.38, uTab, 0.16, 0.76, 0.85, darkTimberMat, 3, false);
        registerStaticBox(chaletBake, chaletCasters, tr, chaletFloorY + 0.44, uTab + sgn * 0.92, 2.2, 0.09, 0.36, deckPlankMat, 3, false);
      }
      colliders.push(makeLineObbCollider(tr, uTab, 1.3, 1.15, chaletFloorY, chaletFloorY + 1.1));
    }

    // East Alpine Lodge Bar Counter & Stools
    const barR = 5.4;
    registerStaticBox(chaletBake, chaletCasters, barR, chaletFloorY + 0.56, chaletCenterU + 0.4, 0.95, 1.12, 5.4, darkTimberMat, 4, true);
    registerStaticBox(chaletBake, chaletCasters, barR - 0.05, chaletFloorY + 1.15, chaletCenterU + 0.4, 1.12, 0.09, 5.6, floorOakMat, 4, false);
    colliders.push(makeLineObbCollider(barR, chaletCenterU + 0.4, 0.65, 2.85, chaletFloorY, chaletFloorY + 1.5));

    // Chalet Entrance Sign above the front double doors (offset proud -> zero coplanar!)
    const chaletSignMat = mats.createUnionSignMaterial(
      'NORDIC RIDGE SKI CHALET',
      `ELEV. ${elevFeet} FT · METROPOLIS ALPINE`
    );
    const chaletSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(6.2, 1.18)), chaletSignMat);
    chaletSign.position.set(CHALET_DOOR_R_CENTER, chaletFloorY + 3.88, -(CHALET_WALL_SOUTH_U - 0.34));
    chaletRoot.add(chaletSign);

    // Outdoor Veranda & Upper Station warm brass lanterns
    for (const [lr, lu] of [
      [-6.8, UPPER_U + 3.0],
      [6.8, UPPER_U + 3.0],
      [-5.2, UPPER_U + 11.4],
      [3.2, UPPER_U + 11.4],
      [12.8, UPPER_U + 1.2],
      [12.8, UPPER_U + 9.2],
    ]) {
      const lamp = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.2, 8, 6)), warmLampMat);
      lamp.position.set(lr, chaletDeckY + 3.35, -lu);
      chaletRoot.add(lamp);
      pushLineLight(lr, chaletDeckY + 3.2, lu, 0xffd28e, 11.5, 21, 0.7, lr * 0.4 + lu * 0.1);
    }

    // Snow-laden alpine evergreens clinging to the mountain flanks around the Ski Chalet
    for (const [tr, tu, sc] of [
      [-14.8, UPPER_U + 11.5, 1.15],
      [-14.2, UPPER_U + 20.5, 1.3],
      [-12.5, UPPER_U + 28.0, 1.1],
      [-2.5, UPPER_U + 29.5, 1.25],
      [8.5, UPPER_U + 28.5, 1.15],
      [13.5, UPPER_U + 21.0, 1.05],
      [16.2, UPPER_U + 14.5, 0.95],
    ]) {
      const tp = { x: 0, z: 0 };
      lineToWorldXZ(tr, tu, tp);
      const tGround = Math.min(chaletDeckY - 0.4, getMountainHeightAt(seed, tp.x, tp.z));
      addPineTree(chaletBake, chaletCasters, tr, tGround, tu, sc);
    }

    // Rain shelters covering both the Upper Station concourse AND the Ski Chalet interior + veranda
    const upCtr = { x: 0, z: 0 };
    lineToWorldXZ(0, UPPER_U + 1.5, upCtr);
    rainShelters.push({
      minX: upCtr.x - 10.5,
      maxX: upCtr.x + 10.5,
      minZ: upCtr.z - 10.5,
      maxZ: upCtr.z + 10.5,
      minY: chaletDeckY - 1.0,
      maxY: upRidgeY + 0.6,
    });
    const chCtr = { x: 0, z: 0 };
    lineToWorldXZ(chaletCenterR, chaletCenterU, chCtr);
    rainShelters.push({
      minX: chCtr.x - 12.5,
      maxX: chCtr.x + 12.5,
      minZ: chCtr.z - 10.5,
      maxZ: chCtr.z + 10.5,
      minY: chaletDeckY - 1.0,
      maxY: chaletRidgeY + 0.6,
    });

    // Sky obstacle for airship avoidance
    skyObstacles.push({
      minX: SKI_CHALET_SHELF_X - 24,
      maxX: SKI_CHALET_SHELF_X + 24,
      minZ: SKI_CHALET_SHELF_Z - 24,
      maxZ: SKI_CHALET_SHELF_Z + 24,
      minY: chaletDeckY - 10,
      maxY: chaletRidgeY + 6,
    });

    bakeInto(chaletBake, chaletRoot);
    group.add(chaletRoot);

    const chaletShadowGeo = buildStaticShadowVolumeGeometry(chaletCasters);
    let chaletShadowMesh: THREE.Mesh | null = null;
    if (chaletShadowGeo) {
      ownedGeometries.push(chaletShadowGeo);
      chaletShadowMesh = new THREE.Mesh(chaletShadowGeo);
      chaletShadowMesh.frustumCulled = false;
      shadowVolumeGroup.add(chaletShadowMesh);
    }

    spatialChunks.push({
      group: chaletRoot,
      shadowMesh: chaletShadowMesh,
      centerX: SKI_CHALET_SHELF_X,
      centerZ: SKI_CHALET_SHELF_Z,
      radiusPad: 38,
    });
  }

  // =========================================================================
  // 5. TEN DETACHABLE-GRIP SWINGING AERIAL CABLE CARS
  // =========================================================================
  const carOccluderTemplate = createCableCarOccluderTemplate();
  const cars: CableCarEntity[] = [];

  // Shared cabin sub-geometries (reused across all 10 cable cars for lean memory)
  const gripBodyGeo = regGeo(new THREE.BoxGeometry(0.42, 0.28, 0.92));
  const rollerGeo = regGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 8));
  rollerGeo.rotateZ(Math.PI / 2);
  const hangerArmVertGeo = regGeo(new THREE.BoxGeometry(0.14, HANGER_LEN + 0.12, 0.18));
  const hangerBraceGeo = regGeo(new THREE.BoxGeometry(0.14, 0.14, 0.95));
  const floorGeo = regGeo(new THREE.BoxGeometry(CABIN_W, 0.12, CABIN_LEN));
  const roofGeo = regGeo(new THREE.BoxGeometry(CABIN_W + 0.08, 0.16, CABIN_LEN + 0.08));
  const roofCrownGeo = regGeo(new THREE.BoxGeometry(CABIN_W * 0.72, 0.12, CABIN_LEN * 0.78));
  const wainscotEndGeo = regGeo(new THREE.BoxGeometry(CABIN_W, 0.96, 0.09));
  const wainscotLeftGeo = regGeo(new THREE.BoxGeometry(0.09, 0.96, CABIN_LEN));
  const wainscotRightSideGeo = regGeo(new THREE.BoxGeometry(0.09, 0.96, 0.62));
  const headerEndGeo = regGeo(new THREE.BoxGeometry(CABIN_W, 0.24, 0.1));
  const headerSideGeo = regGeo(new THREE.BoxGeometry(0.1, 0.24, CABIN_LEN));
  const cornerPostGeo = regGeo(new THREE.BoxGeometry(0.11, CABIN_H, 0.11));
  const glassEndGeo = regGeo(new THREE.BoxGeometry(CABIN_W - 0.24, 1.06, 0.04));
  const glassLeftGeo = regGeo(new THREE.BoxGeometry(0.04, 1.06, CABIN_LEN - 0.24));
  const glassRightSideGeo = regGeo(new THREE.BoxGeometry(0.04, 1.06, 0.52));
  const doorPanelLowerGeo = regGeo(new THREE.BoxGeometry(0.07, 0.96, 0.68));
  const doorPanelGlassGeo = regGeo(new THREE.BoxGeometry(0.04, 1.02, 0.6));
  const doorPanelTopGeo = regGeo(new THREE.BoxGeometry(0.07, 0.18, 0.68));
  const benchSeatGeo = regGeo(new THREE.BoxGeometry(0.44, 0.08, CABIN_LEN - 0.36));
  const grabRailGeo = regGeo(new THREE.CylinderGeometry(0.022, 0.022, CABIN_LEN - 0.3, 6));
  grabRailGeo.rotateX(Math.PI / 2);
  const cabinLampGeo = regGeo(new THREE.SphereGeometry(0.14, 8, 6));

  for (let ci = 0; ci < NUM_CARS; ci++) {
    const pivotGroup = new THREE.Group();
    const swingGroup = new THREE.Group();
    const cabinGroup = new THREE.Group();
    cabinGroup.position.set(0, -CAR_DROP, 0);

    // Overhead grip carriage (stays upright on cable in pivotGroup, does not swing)
    const grip = new THREE.Mesh(gripBodyGeo, pylonSteelMat);
    grip.position.set(0, 0.16, 0);
    pivotGroup.add(grip);
    for (const rz of [-0.32, 0.32]) {
      const roller = new THREE.Mesh(rollerGeo, bullwheelSteelMat);
      roller.position.set(0, 0.04, rz);
      pivotGroup.add(roller);
    }

    // Swinging swan-neck steel hanger arm (child of swingGroup, drops down to cabin roof)
    const mast = new THREE.Mesh(hangerArmVertGeo, pylonSteelMat);
    mast.position.set(0, -HANGER_LEN * 0.5, 0);
    swingGroup.add(mast);
    const brace = new THREE.Mesh(hangerBraceGeo, carTrimBrassMat);
    brace.position.set(0, -HANGER_LEN + 0.06, 0);
    swingGroup.add(brace);

    // Cabin body (child of cabinGroup; local +Z = forward along travel, local +X = right/boarding door side)
    // Wait: let's verify local orientation!
    // We'll orient pivotGroup so local +Z is forward travel direction (fwdX, 0, fwdZ) and local +X is LEFT (-sideX, 0, -sideZ) OR local -Z is forward and local +X is RIGHT!
    // Let's use standard Three.js convention: local -Z = forward travel (fwdX, 0, fwdZ), local +X = RIGHT (+sideX, 0, +sideZ, facing outer boarding platform!).
    const floor = new THREE.Mesh(floorGeo, floorOakMat);
    floor.position.set(0, 0.06, 0);
    floor.receiveShadow = true;
    cabinGroup.add(floor);

    const roof = new THREE.Mesh(roofGeo, carCreamMat);
    roof.position.set(0, CABIN_H - 0.04, 0);
    cabinGroup.add(roof);
    const crown = new THREE.Mesh(roofCrownGeo, carCrimsonMat);
    crown.position.set(0, CABIN_H + 0.08, 0);
    cabinGroup.add(crown);

    // Front (-Z) and Rear (+Z) walls with panoramic windows
    for (const sz of [-1, 1] as const) {
      const zPos = sz * (CABIN_HALF_LEN - 0.045);
      const wEnd = new THREE.Mesh(wainscotEndGeo, carCrimsonMat);
      wEnd.position.set(0, 0.54, zPos);
      cabinGroup.add(wEnd);
      const hEnd = new THREE.Mesh(headerEndGeo, carCreamMat);
      hEnd.position.set(0, CABIN_H - 0.22, zPos);
      cabinGroup.add(hEnd);
      const gEnd = new THREE.Mesh(glassEndGeo, carGlassMat);
      gEnd.position.set(0, 1.56, zPos);
      cabinGroup.add(gEnd);
    }

    // Left wall (-X, non-boarding side) with panoramic window + wooden bench
    const wLeft = new THREE.Mesh(wainscotLeftGeo, carCrimsonMat);
    wLeft.position.set(-(CABIN_HALF_W - 0.045), 0.54, 0);
    cabinGroup.add(wLeft);
    const hLeft = new THREE.Mesh(headerSideGeo, carCreamMat);
    hLeft.position.set(-(CABIN_HALF_W - 0.045), CABIN_H - 0.22, 0);
    cabinGroup.add(hLeft);
    const gLeft = new THREE.Mesh(glassLeftGeo, carGlassMat);
    gLeft.position.set(-(CABIN_HALF_W - 0.045), 1.56, 0);
    cabinGroup.add(gLeft);

    const bench = new THREE.Mesh(benchSeatGeo, deckPlankMat);
    bench.position.set(-(CABIN_HALF_W - 0.3), 0.52, 0);
    cabinGroup.add(bench);

    // Right wall (+X, boarding side facing station platforms!) with wide 1.36m center sliding doorway
    const hRight = new THREE.Mesh(headerSideGeo, carCreamMat);
    hRight.position.set(CABIN_HALF_W - 0.045, CABIN_H - 0.22, 0);
    cabinGroup.add(hRight);
    for (const sz of [-1, 1] as const) {
      const zSide = sz * (CABIN_HALF_LEN - 0.31);
      const wSide = new THREE.Mesh(wainscotRightSideGeo, carCrimsonMat);
      wSide.position.set(CABIN_HALF_W - 0.045, 0.54, zSide);
      cabinGroup.add(wSide);
      const gSide = new THREE.Mesh(glassRightSideGeo, carGlassMat);
      gSide.position.set(CABIN_HALF_W - 0.045, 1.56, zSide);
      cabinGroup.add(gSide);
    }

    // Animated biparting sliding doors on right side (+X)
    const makeSlidingDoorLeaf = (): THREE.Mesh => {
      const leaf = new THREE.Mesh(doorPanelLowerGeo, carCreamMat);
      const dGlass = new THREE.Mesh(doorPanelGlassGeo, carGlassMat);
      dGlass.position.set(0, 1.0, 0);
      leaf.add(dGlass);
      const dTop = new THREE.Mesh(doorPanelTopGeo, carCrimsonMat);
      dTop.position.set(0, 1.56, 0);
      leaf.add(dTop);
      return leaf;
    };
    const doorLeft = makeSlidingDoorLeaf();
    doorLeft.position.set(CABIN_HALF_W - 0.02, 0.54, -0.34);
    cabinGroup.add(doorLeft);
    const doorRight = makeSlidingDoorLeaf();
    doorRight.position.set(CABIN_HALF_W - 0.02, 0.54, 0.34);
    cabinGroup.add(doorRight);

    // Corner brass/cream Art Deco mullions
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const post = new THREE.Mesh(cornerPostGeo, carTrimBrassMat);
        post.position.set(sx * (CABIN_HALF_W - 0.05), CABIN_H * 0.5, sz * (CABIN_HALF_LEN - 0.05));
        cabinGroup.add(post);
      }
    }

    // Overhead brass grab rail + warm interior ceiling globe lamp
    const rail = new THREE.Mesh(grabRailGeo, carTrimBrassMat);
    rail.position.set(-0.22, CABIN_H - 0.28, 0);
    cabinGroup.add(rail);
    const lamp = new THREE.Mesh(cabinLampGeo, warmLampMat);
    lamp.position.set(0, CABIN_H - 0.16, 0);
    cabinGroup.add(lamp);

    swingGroup.add(cabinGroup);
    pivotGroup.add(swingGroup);
    group.add(pivotGroup);

    cars.push({
      carIdx: ci,
      pivotGroup,
      swingGroup,
      cabinGroup,
      doorLeft,
      doorRight,
      pitchRad: 0,
      pitchVel: 0,
      rollRad: 0,
      rollVel: 0,
      initialized: false,
      visible: false,
      worldGripPos: new THREE.Vector3(),
      worldFloorPos: new THREE.Vector3(),
      fwdX: LINE_UX,
      fwdZ: LINE_UZ,
      sideX: LINE_RX,
      sideZ: LINE_RZ,
      yaw: LINE_YAW,
      speed: V_STATION,
      doorOpen: 0,
      inStation: null,
      isUphill: true,
      occluderMat: new THREE.Matrix4(),
      occluderWorldCenter: new THREE.Vector3(),
    });
  }

  // =========================================================================
  // Runtime Update: Visibility (strictly standard fog distance), Bullwheels & Pendulum Physics
  // =========================================================================
  let visibleCarsCount = 0;
  const _tmpQuat = new THREE.Quaternion();
  const _tmpPos = new THREE.Vector3();
  const _tmpScale = new THREE.Vector3();
  const _tmpRight = new THREE.Vector3();
  const _tmpUp = new THREE.Vector3();
  const _tmpFwd = new THREE.Vector3();
  const _eulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');

  const update = (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    frustum: THREE.Frustum,
    visibleOnSurface: boolean,
    windBoost: number
  ) => {
    const dt = Math.min(0.05, Math.max(0.001, delta));
    const px = playerPos.x;
    const pz = playerPos.z;

    // Quick coarse bailout when player is far away from the entire Mountain Station / Chalet region
    // (guarantees zero CPU / draw overhead across downtown, midtown, and country!)
    const coarseDx = px - -215.0;
    const coarseDz = pz - -7220.0;
    const nearRegion = visibleOnSurface && coarseDx * coarseDx + coarseDz * coarseDz < 680 * 680;
    group.visible = nearRegion;
    shadowVolumeGroup.visible = nearRegion;

    if (!nearRegion) {
      visibleCarsCount = 0;
      return;
    }

    // Per-chunk standard fog-distance culling (<= 285m, matching normal city blocks in cityGenerator.ts!)
    for (let i = 0; i < spatialChunks.length; i++) {
      const ch = spatialChunks[i];
      const dx = ch.centerX - px;
      const dz = ch.centerZ - pz;
      const d = Math.hypot(dx, dz) - ch.radiusPad;
      const inFogRange = d <= MAX_VISIBLE_DIST;
      ch.group.visible = inFogRange;
      if (ch.shadowMesh) {
        ch.shadowMesh.visible = d <= MAX_SHADOW_DIST;
      }
    }

    // Rotate overhead station bullwheels smoothly matching V_STATION angular velocity (CCW from above)
    const wheelAngle = (elapsed * V_STATION) / R_WHEEL;
    for (let i = 0; i < bullwheelMeshes.length; i++) {
      bullwheelMeshes[i].rotation.y = wheelAngle;
    }

    // Gentle hearth fireplace flame flicker
    for (let i = 0; i < fireFlameMeshes.length; i++) {
      const f = fireFlameMeshes[i];
      const wave = 0.86 + 0.24 * Math.sin(elapsed * (9.5 + i * 2.7) + i * 1.9);
      f.scale.set(0.92 + 0.12 * Math.cos(elapsed * 7.3 + i), wave, 0.92 + 0.12 * Math.sin(elapsed * 8.1 + i));
    }

    // Advance all 10 circulating cable cars with exact time-spacing & 2-axis damped pendulum swing
    const windMul = 1.0 + Math.max(0, windBoost) * 0.65;
    visibleCarsCount = 0;

    for (let ci = 0; ci < NUM_CARS; ci++) {
      const car = cars[ci];
      const carTime = elapsed + (ci / NUM_CARS) * TOTAL_CYCLE_TIME;
      const s = timeToLoopS(carTime);
      evalLoopAtArcLen(s, tmpSample);

      const wp = { x: 0, z: 0 };
      lineToWorldXZ(tmpSample.r, tmpSample.u, wp);

      // Horizontal travel heading in world XZ
      const rawFwdX = tmpSample.fwdR * LINE_RX + tmpSample.fwdU * LINE_UX;
      const rawFwdZ = tmpSample.fwdR * LINE_RZ + tmpSample.fwdU * LINE_UZ;
      const hLen = Math.max(1e-5, Math.hypot(rawFwdX, rawFwdZ));
      const fwdX = rawFwdX / hLen;
      const fwdZ = rawFwdZ / hLen;
      // Right-hand side of travel direction (+localRight -> faces outer station boarding platform!)
      const sideX = -fwdZ;
      const sideZ = fwdX;
      // Three.js Y-rotation where local -Z = (fwdX, 0, fwdZ) and local +X = (sideX, 0, sideZ)
      const yaw = Math.atan2(-fwdX, -fwdZ);

      car.worldGripPos.set(wp.x, tmpSample.y, wp.z);
      car.fwdX = fwdX;
      car.fwdZ = fwdZ;
      car.sideX = sideX;
      car.sideZ = sideZ;
      car.yaw = yaw;
      car.speed = tmpSample.speed;
      car.doorOpen = tmpSample.doorOpen;
      car.inStation = tmpSample.inStation;
      car.isUphill = tmpSample.isUphill;

      // Mountain wind gusts (layered multi-frequency deterministic gusts, calm inside stations!)
      const exp = tmpSample.exposure;
      const phase = ci * 1.93 + tmpSample.u * 0.017;
      const windLat =
        exp *
        windMul *
        (0.55 * Math.sin(elapsed * 0.72 + phase) +
          0.38 * Math.sin(elapsed * 1.54 + ci * 2.7) +
          0.24 * Math.cos(elapsed * 2.41 - tmpSample.u * 0.031));
      const windLong =
        exp *
        windMul *
        (0.32 * Math.cos(elapsed * 0.89 + phase * 1.3) +
          0.22 * Math.sin(elapsed * 1.88 + ci * 1.6));

      // 2-Axis Damped Pendulum Integration:
      // Pitch around cabin local +X (right axis):
      //   In Three.js, rotating cabin (hanging at y = -CAR_DROP) by +theta around +X moves bottom toward -Z (FORWARD).
      //   When accelerating forward (+accel), inertia lags the cabin BACKWARD (+Z), i.e., NEGATIVE pitch torque (-accel / L)!
      // Roll around cabin local -Z (forward axis) = -rotZ:
      //   Rotating by +rotZ moves bottom toward +X (RIGHT / outward).
      const L_EFF = 2.65;
      const targetPitchTorque =
        (-tmpSample.accel / L_EFF) * 1.35 +
        windLong * 0.42 +
        tmpSample.pylonBump * 0.75;
      const targetRollTorque =
        (tmpSample.centrifugal / L_EFF) * 0.85 +
        windLat * 0.78;

      if (!car.initialized) {
        car.pitchRad = THREE.MathUtils.clamp(
          targetPitchTorque / (PENDULUM_OMEGA * PENDULUM_OMEGA),
          -MAX_PITCH_RAD,
          MAX_PITCH_RAD
        );
        car.rollRad = THREE.MathUtils.clamp(
          targetRollTorque / (PENDULUM_OMEGA * PENDULUM_OMEGA),
          -MAX_ROLL_RAD,
          MAX_ROLL_RAD
        );
        car.pitchVel = 0;
        car.rollVel = 0;
        car.initialized = true;
      } else {
        // Substep twice for crisp stability
        const subDt = dt * 0.5;
        for (let sub = 0; sub < 2; sub++) {
          const pAcc =
            -PENDULUM_OMEGA * PENDULUM_OMEGA * Math.sin(car.pitchRad) -
            2 * PENDULUM_ZETA * PENDULUM_OMEGA * car.pitchVel +
            targetPitchTorque * Math.cos(car.pitchRad);
          car.pitchVel += pAcc * subDt;
          car.pitchRad += car.pitchVel * subDt;

          const rAcc =
            -PENDULUM_OMEGA * PENDULUM_OMEGA * Math.sin(car.rollRad) -
            2 * PENDULUM_ZETA * PENDULUM_OMEGA * car.rollVel +
            targetRollTorque * Math.cos(car.rollRad);
          car.rollVel += rAcc * subDt;
          car.rollRad += car.rollVel * subDt;
        }
        car.pitchRad = THREE.MathUtils.clamp(car.pitchRad, -MAX_PITCH_RAD, MAX_PITCH_RAD);
        car.rollRad = THREE.MathUtils.clamp(car.rollRad, -MAX_ROLL_RAD, MAX_ROLL_RAD);
      }

      // Standard block fog distance culling per cable car (<= 285m)
      const cdx = wp.x - px;
      const cdz = wp.z - pz;
      const carDistSq = cdx * cdx + cdz * cdz;
      const carInRange = carDistSq <= MAX_VISIBLE_DIST_SQ;

      car.pivotGroup.position.set(wp.x, tmpSample.y, wp.z);
      car.pivotGroup.rotation.set(0, yaw, 0);
      car.swingGroup.rotation.set(car.pitchRad, 0, car.rollRad);

      // Animate biparting sliding doors on right side (+X)
      const slide = tmpSample.doorOpen * 0.58;
      car.doorLeft.position.z = -0.34 - slide;
      car.doorRight.position.z = 0.34 + slide;

      car.pivotGroup.visible = carInRange;
      car.visible = carInRange;

      if (carInRange) {
        car.pivotGroup.updateMatrixWorld(true);
        car.cabinGroup.matrixWorld.decompose(car.worldFloorPos, _tmpQuat, _tmpScale);
        car.occluderMat.copy(car.cabinGroup.matrixWorld);
        car.occluderWorldCenter.set(0, CABIN_H * 0.5, 0).applyMatrix4(car.cabinGroup.matrixWorld);
        if (carDistSq <= MAX_SHADOW_DIST_SQ || frustum.containsPoint(car.occluderWorldCenter)) {
          visibleCarsCount++;
        }
      } else {
        car.worldFloorPos.set(wp.x, tmpSample.y - CAR_DROP, wp.z);
      }
    }
  };

  // =========================================================================
  // Walkable Surfaces, Mountain Cliff Bypass, Boarding & Riding Queries
  // =========================================================================
  const getGroundHeightAt = (x: number, z: number, currentFootY: number): number | null => {
    const { r, u } = worldToLineRU(x, z);

    // 1. Base Station Concourse, Entrance Ramp & Lit Footpath (near y = 0..0.90)
    if (currentFootY < 8.0 && u >= -11.0 && u <= 8.5 && r >= -10.0 && r <= 44.0) {
      // Footpath to Silver Line Mountain Station
      if (r >= 13.4 && r <= 43.0 && u >= -1.8 && u <= 3.4) {
        return 0.06;
      }
      // East entrance ramp (r in [9.0, 13.6], u in [-1.8, 3.4])
      if (r >= R_PLAT_OUTER && r <= 13.6 && u >= -1.8 && u <= 3.4) {
        const t = THREE.MathUtils.clamp((r - R_PLAT_OUTER) / 4.6, 0, 1);
        return THREE.MathUtils.lerp(BASE_DECK_Y, 0.06, t);
      }
      // Base Station curved wrap-around concourse & straight wings
      const rad = Math.hypot(r, u);
      const onCurve = u <= 0.1 && rad >= R_PLAT_INNER - 0.15 && rad <= R_PLAT_OUTER + 0.25;
      const onWings = u >= -0.1 && u <= ST_STRAIGHT + 1.15 && Math.abs(r) >= R_PLAT_INNER - 0.15 && Math.abs(r) <= R_PLAT_OUTER + 0.25;
      if (onCurve || onWings) {
        return BASE_DECK_Y;
      }
      // Recessed central drive-pit floor
      if (u >= -R_PLAT_INNER && u <= ST_STRAIGHT + 1.15 && Math.abs(r) < R_PLAT_INNER) {
        return BASE_DECK_Y - 0.24;
      }
    }

    // 2. Summit Ski Chalet, Panoramic Terrace & Upper Cable Car Station (near chaletDeckY)
    if (
      currentFootY > chaletDeckY - 12.0 &&
      u >= UPPER_U - 8.5 &&
      u <= CHALET_WALL_NORTH_U + 2.0 &&
      r >= -13.5 &&
      r <= 14.5
    ) {
      // Inside Ski Chalet Great Room
      if (
        u >= CHALET_WALL_SOUTH_U - 0.2 &&
        u <= CHALET_WALL_NORTH_U + 0.2 &&
        r >= CHALET_R_MIN - 0.2 &&
        r <= CHALET_R_MAX + 0.2
      ) {
        return chaletDeckY + CHALET_FLOOR_OFFSET;
      }
      // Covered Veranda & Breezeway
      if (u >= CHALET_VERANDA_U0 - 0.6 && u <= CHALET_WALL_SOUTH_U + 0.2 && r >= -12.4 && r <= 14.0) {
        return chaletDeckY;
      }
      // East Panoramic Cliffside Viewing Deck
      if (u >= UPPER_U - 3.7 && u <= UPPER_U + 13.7 && r >= 8.3 && r <= 14.0) {
        return chaletDeckY;
      }
      // Upper Station curved wrap-around boarding platform & straight wings
      const du = u - UPPER_U;
      const rad = Math.hypot(r, du);
      const onCurve = du >= -0.1 && rad >= R_PLAT_INNER - 0.15 && rad <= R_PLAT_OUTER + 0.35;
      const onWings = du <= 0.1 && du >= -(ST_STRAIGHT + 1.15) && Math.abs(r) >= R_PLAT_INNER - 0.15 && Math.abs(r) <= R_PLAT_OUTER + 0.35;
      if (onCurve || onWings) {
        return chaletDeckY;
      }
      // Upper Station recessed central drive-pit floor
      if (du <= R_PLAT_INNER && du >= -(ST_STRAIGHT + 1.15) && Math.abs(r) < R_PLAT_INNER) {
        return chaletDeckY - 0.24;
      }
    }

    return null;
  };

  /** Bypasses steep-cliff mountain collision while walking anywhere on the Summit Ski Chalet or Upper Station. */
  const isOnWalkableMountainStructure = (x: number, z: number): boolean => {
    const { r, u } = worldToLineRU(x, z);
    if (u >= UPPER_U - 8.0 && u <= CHALET_WALL_NORTH_U + 1.5 && r >= -13.2 && r <= 14.4) {
      return true;
    }
    if (u >= -10.5 && u <= 8.0 && r >= -10.5 && r <= 44.0) {
      return true;
    }
    return false;
  };

  const getLandmarkLabelAt = (x: number, y: number, z: number): string | null => {
    const { r, u } = worldToLineRU(x, z);
    if (y < 14.0 && u >= -12.0 && u <= 12.0 && r >= -12.0 && r <= 36.0) {
      return 'Alpine Cableway · Base Station';
    }
    if (y > chaletDeckY - 10.0 && u >= UPPER_U - 10.0 && u <= CHALET_WALL_NORTH_U + 4.0 && r >= -15.0 && r <= 16.0) {
      if (u >= CHALET_WALL_SOUTH_U - 0.2 && r >= CHALET_R_MIN && r <= CHALET_R_MAX) {
        return 'Nordic Ridge Ski Chalet · Hearth Lounge';
      }
      if (r >= 8.5 && u >= UPPER_U - 4.0 && u <= UPPER_U + 14.0) {
        return 'Nordic Ridge Ski Chalet · Alpine Terrace';
      }
      return 'Nordic Ridge · Summit Cable Station';
    }
    return null;
  };

  const findBoardableCarNear = (
    x: number,
    footY: number,
    z: number,
    maxDist = 3.6
  ): CableCarBoardCandidate | null => {
    let best: CableCarBoardCandidate | null = null;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (!car.visible || !car.inStation || car.doorOpen < 0.45) continue;
      if (Math.abs(footY - car.worldFloorPos.y) > 1.25) continue;

      const dx = x - car.worldFloorPos.x;
      const dz = z - car.worldFloorPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > maxDist) continue;

      const relAlong = dx * car.fwdX + dz * car.fwdZ;
      const relLat = dx * car.sideX + dz * car.sideZ;
      if (!best || dist < best.distance) {
        best = {
          carIdx: car.carIdx,
          relAlong: THREE.MathUtils.clamp(relAlong, -0.78, 0.78),
          relLat: THREE.MathUtils.clamp(relLat, -0.58, 0.58),
          yaw: car.yaw,
          distance: dist,
          inStation: car.inStation,
        };
      }
    }
    return best;
  };

  const getCarRiderState = (carIdx: number, out: CableCarRiderState): boolean => {
    const car = cars[carIdx];
    if (!car) return false;
    out.carIdx = car.carIdx;
    out.floorX = car.worldFloorPos.x;
    out.floorY = car.worldFloorPos.y;
    out.floorZ = car.worldFloorPos.z;
    out.fwdX = car.fwdX;
    out.fwdZ = car.fwdZ;
    out.sideX = car.sideX;
    out.sideZ = car.sideZ;
    out.yaw = car.yaw;
    out.speed = car.speed;
    out.doorOpen = car.doorOpen;
    out.inStation = car.inStation;
    out.pitchRad = car.pitchRad;
    out.rollRad = car.rollRad;
    if (car.inStation === 'base') {
      out.phaseLabel = 'Alpine Cable Car · Base Station';
    } else if (car.inStation === 'upper') {
      out.phaseLabel = 'Alpine Cable Car · Summit Chalet Station';
    } else {
      out.phaseLabel = car.isUphill
        ? 'Alpine Cable Car · Ascending to Ski Chalet'
        : 'Alpine Cable Car · Descending to Mountain Station';
    }
    return true;
  };

  const computeRiderEyeWorld = (
    carIdx: number,
    relAlong: number,
    relLat: number,
    out: THREE.Vector3
  ): boolean => {
    const car = cars[carIdx];
    if (!car) return false;
    // Cabin local space: +X = relLat (right/door), -Z = relAlong (forward), +Y = eye height above floor (1.72m)
    out.set(relLat, 1.72, -relAlong).applyMatrix4(car.cabinGroup.matrixWorld);
    return true;
  };

  const _tiltLocalQuat = new THREE.Quaternion();
  const _tiltYawQuat = new THREE.Quaternion();
  const _tiltYawInvQuat = new THREE.Quaternion();
  const _yAxis = new THREE.Vector3(0, 1, 0);

  const getCarTiltQuaternion = (carIdx: number, out: THREE.Quaternion): boolean => {
    const car = cars[carIdx];
    if (!car) return false;
    // Subtle 55% pendulum feel in camera horizon so launch kick & mountain wind feel real & comfortable
    _eulerScratch.set(car.pitchRad * 0.55, 0, car.rollRad * 0.55, 'YXZ');
    _tiltLocalQuat.setFromEuler(_eulerScratch);
    _tiltYawQuat.setFromAxisAngle(_yAxis, car.yaw);
    _tiltYawInvQuat.copy(_tiltYawQuat).invert();
    out.copy(_tiltYawQuat).multiply(_tiltLocalQuat).multiply(_tiltYawInvQuat);
    return true;
  };

  const getCarRainShelterObb = (carIdx: number, out: CableCarRainObbOut): boolean => {
    const car = cars[carIdx];
    if (!car) return false;
    car.cabinGroup.matrixWorld.extractBasis(_tmpRight, _tmpUp, _tmpFwd);
    // local -Z is forward, +X is right, +Y is up
    out.right.copy(_tmpRight).normalize();
    out.up.copy(_tmpUp).normalize();
    out.forward.copy(_tmpFwd).negate().normalize();
    out.center.set(0, CABIN_H * 0.52, 0).applyMatrix4(car.cabinGroup.matrixWorld);
    out.halfExtents.set(CABIN_HALF_W + 0.14, CABIN_H * 0.56 + 0.18, CABIN_HALF_LEN + 0.14);
    return true;
  };

  const getCarExitPosition = (
    carIdx: number,
    out: THREE.Vector3
  ): { ok: boolean; inStation: 'base' | 'upper' | null } => {
    const car = cars[carIdx];
    if (!car || !car.inStation || car.doorOpen < 0.4) {
      return { ok: false, inStation: null };
    }
    // Step cleanly out through the right-side open doorway (+side) onto the curved station concourse!
    const exitX = car.worldFloorPos.x + car.sideX * 1.95;
    const exitZ = car.worldFloorPos.z + car.sideZ * 1.95;
    const deckY = car.inStation === 'base' ? BASE_DECK_Y : chaletDeckY;
    out.set(exitX, deckY + 1.72, exitZ);
    return { ok: true, inStation: car.inStation };
  };

  const resolveExteriorCarCollision = (
    x: number,
    footY: number,
    z: number,
    radius: number
  ): { x: number; z: number } | null => {
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (!car.visible) continue;
      if (footY > car.worldFloorPos.y + CABIN_H || footY + 1.8 < car.worldFloorPos.y - 0.1) continue;

      const dx = x - car.worldFloorPos.x;
      const dz = z - car.worldFloorPos.z;
      const relAlong = dx * car.fwdX + dz * car.fwdZ;
      const relLat = dx * car.sideX + dz * car.sideZ;
      const hx = CABIN_HALF_W + radius;
      const hz = CABIN_HALF_LEN + radius;
      if (Math.abs(relLat) < hx && Math.abs(relAlong) < hz) {
        // Leave the open right-side doorway unblocked so players can walk straight inside!
        if (car.doorOpen > 0.45 && relLat > 0.4 && Math.abs(relAlong) < 0.62) {
          continue;
        }
        const penLat = hx - Math.abs(relLat);
        const penAlong = hz - Math.abs(relAlong);
        let newLat = relLat;
        let newAlong = relAlong;
        if (penLat <= penAlong) {
          newLat = (relLat >= 0 ? 1 : -1) * hx;
        } else {
          newAlong = (relAlong >= 0 ? 1 : -1) * hz;
        }
        return {
          x: car.worldFloorPos.x + newAlong * car.fwdX + newLat * car.sideX,
          z: car.worldFloorPos.z + newAlong * car.fwdZ + newLat * car.sideZ,
        };
      }
    }
    return null;
  };

  // =========================================================================
  // Dynamic Shadow Volume Appenders (Moonlight Directional + Perspective Spotlights)
  // =========================================================================
  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone: ConeLightData,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    if (!group.visible || visibleCarsCount === 0) return ptr;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (!car.visible) continue;
      const c = car.occluderWorldCenter;
      if (!sphereIntersectsCone(c.x, c.y, c.z, 3.2, cone)) continue;
      const buf = getBuffer(ptr + carOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        carOccluderTemplate,
        car.occluderMat,
        cone.origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  const appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender = (
    lightDir,
    extrudeDist,
    bias,
    cameraPos,
    getBuffer,
    ptr
  ) => {
    if (!group.visible || visibleCarsCount === 0) return ptr;
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (!car.visible) continue;
      const dx = car.occluderWorldCenter.x - cameraPos.x;
      const dz = car.occluderWorldCenter.z - cameraPos.z;
      if (dx * dx + dz * dz > MAX_SHADOW_DIST_SQ) continue;
      const buf = getBuffer(ptr + carOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudeTemplateIntoBuffer(
        carOccluderTemplate,
        car.occluderMat,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  const dispose = () => {
    for (const g of ownedGeometries) g.dispose();
    for (const m of ownedMaterials) {
      if ('map' in m && m.map instanceof THREE.Texture) {
        m.map.dispose();
      }
      m.dispose();
    }
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
  };

  return {
    group,
    shadowVolumeGroup,
    colliders,
    skyObstacles,
    lightAnchors,
    surfaceOccluders,
    rainShelters,
    chaletDeckY,
    update,
    hasVisibleCars: () => visibleCarsCount > 0,
    getGroundHeightAt,
    isOnWalkableMountainStructure,
    getLandmarkLabelAt,
    findBoardableCarNear,
    getCarRiderState,
    computeRiderEyeWorld,
    getCarTiltQuaternion,
    getCarRainShelterObb,
    getCarExitPosition,
    resolveExteriorCarCollision,
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose,
  };
}
