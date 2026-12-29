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
  buildStaticPerspectiveShadowVolumeGeometry,
  buildStaticShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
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
 *   Silver Zephyr West Platform by a lantern-lit alpine footpath, with a gently lowered launch
 *   trench and rising launch rail ensuring generous ground clearance beneath swinging cabins.
 * - 4 steel lattice mountain support pylons carrying twin catenary haul cables up the western
 *   shoulder of the Northern Cordillera to the Summit Ski Chalet & Upper Station (~195-275m elev).
 * - 10 detachable-grip alpine cable cars circulating continuously around both station bullwheels:
 *   they decelerate cleanly to 0.85 m/s with doors wide open as they rotate around each station
 *   platform so players can easily walk in/out, then clamp onto the haul cable and accelerate back
 *   up to 11.5 m/s line speed.
 * - Real 2-axis damped pendulum dynamics swing each cabin fore-aft under launch/braking acceleration
 *   and side-to-side/fore-aft in alpine wind gusts high up the mountain slope.
 * - Watertight static & dynamic stencil shadows across chalet, stations, pylons, pine trees, and
 *   windowed cable cars, plus pre-baked shadowed ConeLightData interior/station fixtures at calm
 *   33% atmospheric lighting levels.
 * - Custom GLSL transparent flickering fireplace flames, rising GPU ember/spark/wisp particles,
 *   and drifting stone-chimney woodsmoke.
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

// Raised Base Station concourse & inclined launch portal for generous bottom ground clearance!
const BASE_DECK_Y = 1.35;
const BASE_CABLE_Y = BASE_DECK_Y + 0.04 + CAR_DROP; // 6.29m (cabin floor at 1.39m inside station)
const BASE_PORTAL_RISE = 2.35; // Launch rail rises +2.35m from u=5.5 to u=23.5 -> cabin floor at 3.74m over lowered ground!
const BASE_PORTAL_CABLE_Y = BASE_CABLE_Y + BASE_PORTAL_RISE; // 8.64m

// Station curved boarding platform radii (outer wrap-around platform facing cabin's +localRight door)
const R_PLAT_INNER = 4.86;
const R_PLAT_OUTER = 9.0;

// Pendulum physics parameters
const PENDULUM_OMEGA = Math.sqrt(9.81 / 2.65); // ~1.92 rad/s (3.27s natural swing period)
const PENDULUM_ZETA = 0.16;
const MAX_PITCH_RAD = 0.34;
const MAX_ROLL_RAD = 0.24;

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
  coneLights: ConeLightData[];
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
  isNearRegion: () => boolean;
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
  accel: number;
  centrifugal: number;
  doorOpen: number;
  exposure: number;
  inStation: 'base' | 'upper' | null;
  isUphill: boolean;
  pylonBump: number;
}

interface CableCarEntity {
  carIdx: number;
  pivotGroup: THREE.Group;
  swingGroup: THREE.Group;
  cabinGroup: THREE.Group;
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

/**
 * Builds a strictly watertight CCW-outward occluder template for a cable car cabin WITH open
 * panoramic window cutouts so moonlight and station spotlights cast window-frame shadows cleanly!
 */
function createCableCarOccluderTemplate(): OccluderTemplate {
  const positions: number[] = [];
  const indices: number[] = [];
  // Lower wainscot cabin hull (0..1.02m)
  appendBoxToRaw(positions, indices, CABIN_W, 1.02, CABIN_LEN, 0, 0.51, 0);
  // Roof deck + crown cap (2.08..2.46m)
  appendBoxToRaw(positions, indices, CABIN_W + 0.06, 0.24, CABIN_LEN + 0.06, 0, CABIN_H - 0.06, 0);
  appendBoxToRaw(positions, indices, CABIN_W * 0.72, 0.14, CABIN_LEN * 0.78, 0, CABIN_H + 0.11, 0);
  // Four corner structural mullions framing the open panoramic windows
  const mx = CABIN_HALF_W - 0.07;
  const mz = CABIN_HALF_LEN - 0.07;
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      appendBoxToRaw(positions, indices, 0.14, 1.16, 0.14, sx * mx, 1.56, sz * mz);
    }
  }
  // Vertical hanger mast + yoke
  appendBoxToRaw(positions, indices, 0.18, HANGER_LEN, 0.22, 0, CABIN_H + HANGER_LEN * 0.5, 0);
  appendBoxToRaw(positions, indices, 0.24, 0.24, 0.92, 0, CABIN_H + 0.14, 0);
  return buildOccluderTemplate(positions, indices);
}

/** Appends a Y-rotated watertight CCW-outward box into raw shadow occluder buffers. */
function appendRotatedBoxToRaw(
  positions: number[],
  indices: number[],
  w: number,
  h: number,
  d: number,
  cx: number,
  cy: number,
  cz: number,
  rotY: number
): void {
  const startVert = positions.length / 3;
  appendBoxToRaw(positions, indices, w, h, d, 0, 0, 0);
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const endVert = positions.length / 3;
  for (let vi = startVert; vi < endVert; vi++) {
    const lx = positions[vi * 3];
    const ly = positions[vi * 3 + 1];
    const lz = positions[vi * 3 + 2];
    positions[vi * 3] = cx + lx * c + lz * s;
    positions[vi * 3 + 1] = cy + ly;
    positions[vi * 3 + 2] = cz - lx * s + lz * c;
  }
}

/**
 * Watertight spoked bullwheel shadow occluder (central octagonal hub, 4 full-diameter radial spokes,
 * and 16-segment steel outer rim ring) so overhead station spotlights and moonlight cast crisp
 * rotating spoke & rim shadows across moving cable cars and boarding platforms.
 */
function createBullwheelOccluderTemplate(): OccluderTemplate {
  const positions: number[] = [];
  const indices: number[] = [];
  // Central octagonal hub matching visual cylinder (r ≈ 0.78, h = 0.68)
  appendRotatedBoxToRaw(positions, indices, 1.44, 0.66, 1.44, 0, 0, 0, 0);
  appendRotatedBoxToRaw(positions, indices, 1.44, 0.66, 1.44, 0, 0, 0, Math.PI / 4);
  // 4 full-diameter radial spokes matching visual spokes
  for (let i = 0; i < 4; i++) {
    appendRotatedBoxToRaw(positions, indices, R_WHEEL * 1.92, 0.18, 0.22, 0, 0, 0, (i * Math.PI) / 4);
  }
  // 16-segment closed outer steel rim ring at radius R_WHEEL (leaves all 8 spoke sectors open!)
  const rimSegs = 16;
  const segLen = 2 * R_WHEEL * Math.tan(Math.PI / rimSegs) + 0.08;
  for (let i = 0; i < rimSegs; i++) {
    const a = ((i + 0.5) * Math.PI * 2) / rimSegs;
    appendRotatedBoxToRaw(
      positions,
      indices,
      0.34,
      0.32,
      segLen,
      Math.cos(a) * R_WHEEL,
      0,
      Math.sin(a) * R_WHEEL,
      -a
    );
  }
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

  const plankCount = 8;
  const plankH = 256 / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const y0 = i * plankH;
    const shade = 0.92 + ((i * 37) % 17) * 0.01;
    ctx.fillStyle = `rgb(${Math.round(base.r * 255 * shade)},${Math.round(base.g * 255 * shade)},${Math.round(base.b * 255 * shade)})`;
    ctx.fillRect(0, y0, 256, plankH);

    ctx.fillStyle = `rgba(${Math.round(grain.r * 255)},${Math.round(grain.g * 255)},${Math.round(grain.b * 255)},0.30)`;
    for (let s = 0; s < 6; s++) {
      const sy = y0 + 3 + ((s * 7 + i * 3) % Math.max(4, Math.floor(plankH - 6)));
      ctx.fillRect(0, sy, 256, 1.5);
    }
    // Wood knots on alternating planks
    if (i % 2 === 0) {
      ctx.fillStyle = `rgba(${Math.round(grain.r * 190)},${Math.round(grain.g * 190)},${Math.round(grain.b * 190)},0.45)`;
      ctx.beginPath();
      ctx.ellipse(42 + ((i * 67) % 180), y0 + plankH * 0.52, 7, 3.2, 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(14, 9, 6, 0.54)';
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

/** Create a woven alpine hearth rug texture with Nordic geometric border. */
function createAlpineRugMaterial(mats: MaterialLibrary): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#6c1f24';
  ctx.fillRect(0, 0, 256, 160);
  // Cream & gold outer Nordic border
  ctx.strokeStyle = '#d6c29a';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, 232, 136);
  ctx.strokeStyle = '#253932';
  ctx.lineWidth = 4;
  ctx.strokeRect(22, 22, 212, 116);
  // Diamond alpine motifs down center
  ctx.fillStyle = '#c89b54';
  for (let i = 0; i < 5; i++) {
    const cx = 48 + i * 40;
    const cy = 80;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 22);
    ctx.lineTo(cx + 15, cy);
    ctx.lineTo(cx, cy + 22);
    ctx.lineTo(cx - 15, cy);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1f2b29';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx + 7, cy);
    ctx.lineTo(cx, cy + 10);
    ctx.lineTo(cx - 7, cy);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#c89b54';
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.94,
    metalness: 0.02,
    fog: true,
  });
  mats.applyDistanceFade(mat);
  return mat;
}

/** Create a vintage 1930s Metropolis Alpine travel poster texture. */
function createAlpinePosterMaterial(
  mats: MaterialLibrary,
  variant: 0 | 1
): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 240;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 240);
  if (variant === 0) {
    grad.addColorStop(0, '#162844');
    grad.addColorStop(0.55, '#3b5f82');
    grad.addColorStop(1, '#d8c9a8');
  } else {
    grad.addColorStop(0, '#2a1d32');
    grad.addColorStop(0.55, '#8c4c38');
    grad.addColorStop(1, '#e0d2b8');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 160, 240);
  // Stylized Art Deco snow peaks
  ctx.fillStyle = '#e8eef5';
  ctx.beginPath();
  ctx.moveTo(8, 178);
  ctx.lineTo(62, 74);
  ctx.lineTo(106, 140);
  ctx.lineTo(132, 92);
  ctx.lineTo(154, 178);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#2e4156';
  ctx.beginPath();
  ctx.moveTo(62, 74);
  ctx.lineTo(84, 178);
  ctx.lineTo(106, 140);
  ctx.closePath();
  ctx.fill();
  // Caption bar
  ctx.fillStyle = '#181412';
  ctx.fillRect(10, 182, 140, 48);
  ctx.fillStyle = '#e5c994';
  ctx.font = 'bold 14px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(variant === 0 ? 'NORDIC RIDGE' : 'ALPINE CABLEWAY', 80, 203);
  ctx.font = '10px Georgia, serif';
  ctx.fillStyle = '#c8b48c';
  ctx.fillText('METROPOLIS · WINTER', 80, 220);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.72,
    metalness: 0.05,
    fog: true,
  });
  mats.applyDistanceFade(mat);
  return mat;
}

/** Create a vintage enamel car-number plaque material ("01".."10"). */
function createCarNumberPlaqueMat(mats: MaterialLibrary, num: number): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1b1714';
  ctx.fillRect(0, 0, 96, 64);
  ctx.strokeStyle = '#d4a652';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 88, 56);
  ctx.fillStyle = '#f2e4c6';
  ctx.font = 'bold 34px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num).padStart(2, '0'), 48, 34);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.42,
    metalness: 0.25,
    fog: true,
  });
  mats.applyDistanceFade(mat);
  return mat;
}

/** Detailed transparent flickering fireplace flame ShaderMaterial (layered turbulent tongues). */
const FLAME_VERT = /* glsl */ `
uniform float uTime;
attribute float aPhase;
varying vec2 vUv;
varying float vPhase;

void main() {
  vUv = uv;
  vPhase = aPhase;
  vec3 pos = position;
  // Organic gentle swaying & flame tip flutter increasing with height
  float h = clamp(uv.y, 0.0, 1.0);
  float swayX = sin(uTime * 5.2 + aPhase * 6.2831 + h * 4.2) * 0.065 * h * h;
  float swayZ = cos(uTime * 4.4 + aPhase * 4.17 + h * 3.6) * 0.055 * h * h;
  pos.x += swayX;
  pos.z += swayZ;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const FLAME_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vPhase;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.12 + vec2(7.3, -4.1);
    a *= 0.48;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  float cx = (uv.x - 0.5) * 2.0;
  float y = uv.y;

  // Upward advecting multi-octave turbulent flame noise
  float t = uTime * 2.35 + vPhase * 11.7;
  float n1 = fbm(vec2(cx * 2.1 + vPhase * 5.3, y * 3.1 - t));
  float n2 = fbm(vec2(cx * 4.4 - vPhase * 3.1, y * 6.0 - t * 1.65));
  float turb = n1 * 0.68 + n2 * 0.32;

  // Teardrop tapered flame silhouette distorted into licking tongues
  float taper = mix(0.95, 0.14, pow(y, 0.72));
  float dx = cx + (turb - 0.5) * (0.48 + 0.52 * y);
  float radial = abs(dx) / max(0.08, taper);

  // Eroded flickering tips near top + soft ignition fade at base
  float tipMask = 1.0 - smoothstep(0.32, 1.0, y + (0.48 - turb) * 0.58);
  float baseMask = smoothstep(0.0, 0.13, y);
  float body = (1.0 - smoothstep(0.18, 1.0, radial)) * tipMask * baseMask;
  float flameDensity = clamp(body * (0.72 + turb * 0.68), 0.0, 1.0);

  if (flameDensity < 0.025) discard;

  // Physically inspired blackbody gradient: white-yellow inner core -> amber -> deep crimson-orange edge
  float core = clamp((1.0 - radial * 1.15) * (1.0 - y * 1.18) * (0.65 + n2 * 0.5), 0.0, 1.0);
  vec3 outerCol = vec3(0.92, 0.22, 0.03);
  vec3 midCol = vec3(1.0, 0.56, 0.10);
  vec3 innerCol = vec3(1.0, 0.93, 0.68);
  vec3 col = mix(outerCol, midCol, smoothstep(0.08, 0.58, flameDensity));
  col = mix(col, innerCol, smoothstep(0.22, 0.85, core));

  // Subtle transparency so layered flame sheets blend organically without blowing out the hearth
  float alpha = flameDensity * mix(0.76, 0.42, y);
  gl_FragColor = vec4(col * (0.85 + core * 0.55), alpha);
}
`;

/** GPU particle fire/ember/wisp/smoke ShaderMaterial (zero CPU per-frame vertex updates!). */
const FIRE_PARTICLE_VERT = /* glsl */ `
uniform float uTime;
uniform float uPointScale;
attribute vec3 aVel;
attribute vec4 aMeta; // x = life, y = phase, z = baseSize, w = kind (0=wisp, 1=ember, 2=hearthSmoke, 3=chimneySmoke)
varying float vAge;
varying float vKind;
varying float vSeed;

void main() {
  float life = max(0.25, aMeta.x);
  float phase = aMeta.y;
  float age = fract((uTime / life) + phase);
  float t = age * life;
  float kind = aMeta.w;

  vec3 pos = position + aVel * t;
  // Swirling convective curl as particles ascend
  float swirlAmp = kind > 2.5 ? 0.52 * age : (kind > 0.5 ? 0.14 : 0.08) * age;
  float freq = kind > 2.5 ? 1.6 : 4.8;
  pos.x += sin(uTime * freq + phase * 31.4 + age * 7.5) * swirlAmp;
  pos.z += cos(uTime * (freq * 0.87) + phase * 23.7 + age * 6.8) * swirlAmp;
  // Gentle upward buoyancy acceleration
  pos.y += (kind > 2.5 ? 0.45 : 0.24) * t * t;

  vAge = age;
  vKind = kind;
  vSeed = phase;

  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  float sizeMul = kind > 2.5
    ? mix(0.6, 2.35, age)
    : (kind > 1.5 ? mix(0.7, 1.75, age) : (kind > 0.5 ? mix(1.0, 0.35, age) : mix(1.15, 0.45, age)));
  gl_PointSize = clamp((aMeta.z * sizeMul * uPointScale) / max(0.6, -mvPos.z), 1.5, 48.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const FIRE_PARTICLE_FRAG = /* glsl */ `
uniform float uTime;
varying float vAge;
varying float vKind;
varying float vSeed;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c) * 4.0;
  if (r2 >= 1.0) discard;
  float soft = pow(1.0 - r2, vKind > 0.5 && vKind < 1.5 ? 2.4 : 1.7);
  float fadeIn = smoothstep(0.0, 0.14, vAge);
  float fadeOut = 1.0 - smoothstep(0.45, 1.0, vAge);

  if (vKind < 0.5) {
    // Translucent golden-orange flame wisp
    vec3 col = mix(vec3(1.0, 0.78, 0.32), vec3(0.95, 0.26, 0.04), vAge);
    float a = soft * fadeIn * fadeOut * 0.48;
    gl_FragColor = vec4(col, a);
  } else if (vKind < 1.5) {
    // Glowing rising ember / spark with twinkle
    float twinkle = 0.65 + 0.35 * sin(uTime * 19.0 + vSeed * 87.3);
    vec3 col = mix(vec3(1.0, 0.92, 0.58), vec3(1.0, 0.36, 0.06), smoothstep(0.1, 0.9, vAge));
    float a = soft * fadeIn * fadeOut * twinkle * 0.92;
    gl_FragColor = vec4(col * 1.25, a);
  } else {
    // Soft translucent hearth / chimney woodsmoke curl
    float isChimney = step(2.5, vKind);
    vec3 col = mix(vec3(0.32, 0.28, 0.26), vec3(0.42, 0.46, 0.52), isChimney);
    float a = soft * fadeIn * fadeOut * mix(0.22, 0.16, isChimney);
    gl_FragColor = vec4(col, a);
  }
}
`;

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

  // Shared placeholder material for Z-Fail stencil shadow volumes (matches shared.ts & titanic.ts)
  const shadowPlaceholderMat = regMat(
    new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    })
  );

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
  const carvedTrimMat = regMat(createAlpineTimberMaterial(mats, 0x9b714a, 0x5d3d22, 0.78));
  const snowMat = regMat(createAlpineSnowMaterial(mats));
  const hearthRugMat = regMat(createAlpineRugMaterial(mats));
  const posterMatA = regMat(createAlpinePosterMaterial(mats, 0));
  const posterMatB = regMat(createAlpinePosterMaterial(mats, 1));

  const fieldStoneMat = makeStdMat({
    color: 0x6c7278,
    map: mats.rubbleStone.map,
    bumpMap: mats.rubbleStone.bumpMap,
    bumpScale: 0.08,
    roughness: 0.92,
    metalness: 0.06,
  });
  const sootStoneMat = makeStdMat({
    color: 0x2a2a2d,
    map: mats.rubbleStone.map,
    roughness: 0.96,
    metalness: 0.04,
  });
  const pylonSteelMat = makeStdMat({
    color: 0x3d4650,
    roughness: 0.52,
    metalness: 0.68,
  });
  const forgedIronMat = makeStdMat({
    color: 0x202327,
    roughness: 0.48,
    metalness: 0.82,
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
  // Reduced to 33% atmospheric warmth for chalet, station, and cable car fixtures!
  const warmLampMat = makeStdMat({
    color: 0xe6c894,
    emissive: 0xffb252,
    emissiveIntensity: 0.52,
    roughness: 0.35,
    metalness: 0.05,
  });
  const beaconAmberMat = makeStdMat({
    color: 0xe89c3a,
    emissive: 0xff7718,
    emissiveIntensity: 0.65,
    roughness: 0.3,
    metalness: 0.05,
  });
  const charredLogMat = makeStdMat({
    color: 0x1e1612,
    emissive: 0x6b1804,
    emissiveIntensity: 0.42,
    roughness: 0.94,
    metalness: 0.02,
  });
  const emberBedMat = makeStdMat({
    color: 0x3b1208,
    emissive: 0xff4206,
    emissiveIntensity: 1.35,
    roughness: 0.82,
    metalness: 0.0,
  });
  const pineFoliageMat = makeStdMat({
    color: 0x1d3b2c,
    roughness: 0.9,
    metalness: 0.02,
  });
  const shutterGreenMat = makeStdMat({
    color: 0x264436,
    roughness: 0.78,
    metalness: 0.04,
  });
  const cushionCrimsonMat = makeStdMat({
    color: 0x762228,
    roughness: 0.88,
    metalness: 0.02,
  });
  const skiRedMat = makeStdMat({ color: 0xa62626, roughness: 0.38, metalness: 0.15 });
  const skiBlueMat = makeStdMat({ color: 0x264c7d, roughness: 0.38, metalness: 0.15 });
  const skiGoldMat = makeStdMat({ color: 0xc28f2e, roughness: 0.38, metalness: 0.18 });
  const safetyYellowMat = makeStdMat({ color: 0xc79e2c, roughness: 0.7, metalness: 0.06 });
  const chaletGlassMat = makeStdMat({
    color: 0x9fc2db,
    roughness: 0.15,
    metalness: 0.1,
    transparent: true,
    opacity: 0.26,
  });
  const icicleGlassMat = makeStdMat({
    color: 0xd8eeff,
    roughness: 0.1,
    metalness: 0.08,
    transparent: true,
    opacity: 0.58,
  });
  const bottleGreenMat = makeStdMat({
    color: 0x245534,
    roughness: 0.18,
    metalness: 0.12,
  });
  const bottleAmberMat = makeStdMat({
    color: 0x8a4b16,
    roughness: 0.18,
    metalness: 0.12,
  });
  const walkwayStoneMat = makeStdMat({
    color: 0x7a766d,
    map: mats.countryTextures.gravelPath.map,
    bumpMap: mats.countryTextures.gravelPath.bumpMap,
    bumpScale: 0.05,
    roughness: 0.92,
    metalness: 0.03,
  });

  // Compute deterministic Summit Chalet elevation & pylon heights with strict ground clearance
  const chaletDeckY = getSkiChaletTerraceY(seed);
  const upperCableY = chaletDeckY + 0.04 + CAR_DROP;
  const elevFeet = Math.round(chaletDeckY * 3.28084);

  // Support node positions along uphill axis u:
  // [0]=Base Portal (elevated +2.35m above bullwheel for generous launch ground clearance!), [1..4]=Pylons 1..4, [5]=Upper Portal
  const nodeUs = [PORTAL_U_BASE, 98.0, 188.0, 282.0, 368.0, PORTAL_U_UPPER];
  const nodeGroundYs: number[] = nodeUs.map((u) => {
    const pE = { x: 0, z: 0 };
    const pW = { x: 0, z: 0 };
    lineToWorldXZ(R_WHEEL, u, pE);
    lineToWorldXZ(-R_WHEEL, u, pW);
    return Math.max(getMountainHeightAt(seed, pE.x, pE.z), getMountainHeightAt(seed, pW.x, pW.z));
  });
  const nodeCableYs: number[] = nodeUs.map((u, idx) => {
    if (idx === 0) return BASE_PORTAL_CABLE_Y;
    if (idx === nodeUs.length - 1) return upperCableY;
    const t = (u - PORTAL_U_BASE) / (PORTAL_U_UPPER - PORTAL_U_BASE);
    const chordY = THREE.MathUtils.lerp(BASE_PORTAL_CABLE_Y, upperCableY, t);
    return Math.max(nodeGroundYs[idx] + 20.0, chordY + 6.5);
  });

  // Compute catenary sag per span and automatically lift interior pylons so every span keeps >= 5.0m daylight under swinging cabins!
  const spanSags: number[] = [];
  for (let i = 0; i < nodeUs.length - 1; i++) {
    spanSags.push((nodeUs[i + 1] - nodeUs[i]) * 0.021);
  }
  for (let iter = 0; iter < 4; iter++) {
    for (let i = 0; i < nodeUs.length - 1; i++) {
      const u0 = nodeUs[i];
      const u1 = nodeUs[i + 1];
      const sag = spanSags[i];
      const sampleSteps = i === 0 ? 16 : 10;
      for (let s = 1; s < sampleSteps; s++) {
        const frac = s / sampleSteps;
        const u = THREE.MathUtils.lerp(u0, u1, frac);
        const cableY =
          THREE.MathUtils.lerp(nodeCableYs[i], nodeCableYs[i + 1], frac) - 4 * sag * frac * (1 - frac);
        const pE = { x: 0, z: 0 };
        const pW = { x: 0, z: 0 };
        lineToWorldXZ(R_WHEEL, u, pE);
        lineToWorldXZ(-R_WHEEL, u, pW);
        // Include valley gravel floor y = 0.0 in the lower approach zone so clearance holds above BOTH valley floor & mountain slope!
        const valleyFloor = u < 45.0 ? 0.0 : -10.0;
        const gY = Math.max(
          valleyFloor,
          getMountainHeightAt(seed, pE.x, pE.z),
          getMountainHeightAt(seed, pW.x, pW.z)
        );
        const minClear = gY + CAR_DROP + 5.0; // >= 5.0m clear air beneath cabin floor!
        if (cableY < minClear) {
          const deficit = minClear - cableY;
          if (i > 0 && i + 1 < nodeUs.length - 1) {
            nodeCableYs[i] += deficit * (1 - frac + 0.25);
            nodeCableYs[i + 1] += deficit * (frac + 0.25);
          } else if (i === 0) {
            nodeCableYs[1] += deficit / Math.max(0.22, frac);
          } else {
            nodeCableYs[i] += deficit / Math.max(0.22, 1 - frac);
          }
        }
      }
    }
  }

  /** Evaluates the exact launch rail & catenary cable elevation + slope dy/du for u in [0, LINE_HORIZ_LEN]. */
  const evalCableProfile = (u: number): { y: number; dydU: number; nearPylonBump: number } => {
    if (u <= ST_STRAIGHT) {
      return { y: BASE_CABLE_Y, dydU: 0, nearPylonBump: 0 };
    }
    if (u < PORTAL_U_BASE) {
      // Smooth C1 cubic launch incline from BASE_CABLE_Y (u=5.5) up to BASE_PORTAL_CABLE_Y (u=23.5)
      const f = THREE.MathUtils.clamp((u - ST_STRAIGHT) / ACCEL_LEN, 0, 1);
      const s = f * f * (3 - 2 * f);
      const dsDf = 6 * f * (1 - f);
      return {
        y: BASE_CABLE_Y + BASE_PORTAL_RISE * s,
        dydU: (BASE_PORTAL_RISE * dsDf) / ACCEL_LEN,
        nearPylonBump: 0,
      };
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
  const BASE_ACCEL_3D_LEN = Math.hypot(ACCEL_LEN, BASE_PORTAL_RISE);
  const segLens = [
    HALF_CIRC, // 0: base bullwheel
    ST_STRAIGHT, // 1: base east slow apron
    BASE_ACCEL_3D_LEN, // 2: base inclined launch accel chute
    MOUNTAIN_3D_LEN, // 3: uphill line
    ACCEL_LEN, // 4: upper decel
    ST_STRAIGHT, // 5: upper east slow apron
    HALF_CIRC, // 6: upper bullwheel
    ST_STRAIGHT, // 7: upper west slow apron
    ACCEL_LEN, // 8: upper accel
    MOUNTAIN_3D_LEN, // 9: downhill line
    BASE_ACCEL_3D_LEN, // 10: base inclined arrival decel chute
    ST_STRAIGHT, // 11: base west slow apron
  ];
  const segStarts: number[] = [];
  let totalLoopLen = 0;
  for (let i = 0; i < segLens.length; i++) {
    segStarts.push(totalLoopLen);
    totalLoopLen += segLens[i];
  }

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
      // Inclined Base Station launch accel chute rising smoothly from BASE_CABLE_Y to BASE_PORTAL_CABLE_Y
      const ramp = 0.5 - 0.5 * Math.cos(Math.PI * f);
      const dRampDf = 0.5 * Math.PI * Math.sin(Math.PI * f);
      const v = V_STATION + (V_LINE - V_STATION) * ramp;
      const dvDs = ((V_LINE - V_STATION) * dRampDf) / len;
      const u = ST_STRAIGHT + f * ACCEL_LEN;
      const prof = evalCableProfile(u);
      const invNorm = 1 / Math.hypot(1, prof.dydU);
      out.u = u;
      out.r = R_WHEEL;
      out.y = prof.y;
      out.fwdU = invNorm;
      out.fwdR = 0;
      out.fwdY = prof.dydU * invNorm;
      out.speed = v;
      out.accel = v * dvDs;
      out.exposure = smoothstep01((f - 0.4) / 0.6) * 0.25;
      out.isUphill = true;
    } else if (seg === 3) {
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
      // Inclined Base Station arrival deceleration chute descending smoothly to BASE_CABLE_Y
      const ramp = 0.5 - 0.5 * Math.cos(Math.PI * f);
      const dRampDf = 0.5 * Math.PI * Math.sin(Math.PI * f);
      const v = V_LINE - (V_LINE - V_STATION) * ramp;
      const dvDs = (-(V_LINE - V_STATION) * dRampDf) / len;
      const u = PORTAL_U_BASE - f * ACCEL_LEN;
      const prof = evalCableProfile(u);
      const invNorm = 1 / Math.hypot(1, prof.dydU);
      out.u = u;
      out.r = -R_WHEEL;
      out.y = prof.y;
      out.fwdU = -invNorm;
      out.fwdR = 0;
      out.fwdY = -prof.dydU * invNorm;
      out.speed = v;
      out.accel = v * dvDs;
      out.exposure = (1.0 - smoothstep01(f / 0.55)) * 0.25;
      out.isUphill = false;
    } else {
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
  // Shared Collections (Colliders, Lights, Shadowed Cones, Rain Shelters, Spatial Chunks)
  // =========================================================================
  const colliders: CollisionBox[] = [];
  const skyObstacles: CollisionBox[] = [];
  const lightAnchors: LightAnchor[] = [];
  const coneLights: ConeLightData[] = [];
  const surfaceOccluders: StaticOccluderRecord[] = [];
  const rainShelters: RainShelterBox[] = [];
  const spatialChunks: SpatialChunk[] = [];
  const bullwheelEntries: Array<{
    group: THREE.Group;
    worldCenter: THREE.Vector3;
    worldMat: THREE.Matrix4;
    visible: boolean;
  }> = [];
  const flywheelMeshes: THREE.Mesh[] = [];

  // Precomputed watertight conical prism templates for accurate alpine pine tree shadows
  const pineConeOccLow = createClosedPrismOccluderTemplate(0.08, 2.3, 3.4, 7);
  const pineConeOccMid = createClosedPrismOccluderTemplate(0.06, 1.8, 3.1, 7);
  const pineConeOccTop = createClosedPrismOccluderTemplate(0.04, 1.2, 2.6, 7);
  const bullwheelOccluderTemplate = createBullwheelOccluderTemplate();

  const pushStaticTemplate = (
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
    template: OccluderTemplate,
    r: number,
    y: number,
    u: number,
    sx: number,
    sy: number,
    sz: number,
    rotX = 0,
    rotY = 0,
    rotZ = 0
  ) => {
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
      new THREE.Vector3(sx, sy, sz)
    );
    const caster: StaticShadowCaster = { template, matrix: m4 };
    casters.push(caster);
    const rec = buildStaticOccluderRecord(caster);
    surfaceOccluders.push(rec);
    occPool.push(rec);
  };

  const registerStaticBox = (
    targetGroup: THREE.Group,
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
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
      pushStaticTemplate(casters, occPool, UNIT_BOX_OCCLUDER, r, y, u, w, h, d, rotX, rotY, rotZ);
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
    decay = 1.25,
    phase = 0,
    pulseRate?: number,
    hasConeShadow = false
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
      hasConeShadow,
      ...(pulseRate ? { pulseRate, pulseMinFactor: 0.7 } : {}),
    });
  };

  /** Registers a pre-baked perspective-shadowed dim ConeLightData fixture for stations or ski chalet. */
  const addShadowedConeLight = (
    occPool: StaticOccluderRecord[],
    r: number,
    y: number,
    u: number,
    dirR: number,
    dirY: number,
    dirU: number,
    innerDeg: number,
    outerDeg: number,
    range: number,
    color: number,
    intensity: number,
    skipNearDist = 0.45,
    includeDynamicVehicles = false
  ): ConeLightData => {
    const p = { x: 0, z: 0 };
    lineToWorldXZ(r, u, p);
    const wx = dirR * LINE_RX + dirU * LINE_UX;
    const wz = dirR * LINE_RZ + dirU * LINE_UZ;
    const dir = new THREE.Vector3(wx, dirY, wz).normalize();
    const outerRad = THREE.MathUtils.degToRad(outerDeg);
    const cone: ConeLightData = {
      id: `ski_chalet_cone_${coneLights.length}`,
      origin: new THREE.Vector3(p.x, y, p.z),
      direction: dir,
      cosInner: Math.cos(THREE.MathUtils.degToRad(innerDeg)),
      cosOuter: Math.cos(outerRad),
      sinOuter: Math.sin(outerRad),
      range,
      color,
      intensity,
      isUnderground: false,
      includeDynamicVehicles,
    };
    const filteredPool = occPool.filter((occ) => {
      if (occ.sphereRadius >= 3.0) return true;
      const dx = occ.sphereCenter.x - p.x;
      const dy = occ.sphereCenter.y - y;
      const dz = occ.sphereCenter.z - p.z;
      return dx * dx + dy * dy + dz * dz > skipNearDist * skipNearDist;
    });
    cone.staticShadowGeometry = regGeo(
      buildStaticPerspectiveShadowVolumeGeometry(filteredPool, cone, range + 5.0, -1, -1, 0.035)
    );
    coneLights.push(cone);
    return cone;
  };

  /**
   * Mounts a visible overhead industrial enamel station spotlight fixture ABOVE the spinning bullwheel
   * and registers its shadowed ConeLightData with `includeDynamicVehicles = true` so both the rotating
   * spoked bullwheel and moving cable cars cast real-time moving shadows across the cars and deck.
   */
  const addOverheadStationFloodlight = (
    parent: THREE.Group,
    bakeGroup: THREE.Group,
    occPool: StaticOccluderRecord[],
    r: number,
    y: number,
    u: number,
    dirR: number,
    dirY: number,
    dirU: number,
    intensity: number
  ): ConeLightData => {
    // Stem + enameled industrial reflector hood (castShadow = false so fixture never self-occludes spotlight)
    const stem = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.72, 6)), forgedIronMat);
    stem.position.set(r, y + 0.44, -u);
    bakeGroup.add(stem);
    const shade = new THREE.Mesh(regGeo(new THREE.ConeGeometry(0.32, 0.24, 10)), forgedIronMat);
    shade.position.set(r, y + 0.14, -u);
    bakeGroup.add(shade);
    const bulb = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.11, 8, 6)), warmLampMat);
    bulb.position.set(r, y + 0.02, -u);
    parent.add(bulb);
    const cone = addShadowedConeLight(
      occPool,
      r,
      y,
      u,
      dirR,
      dirY,
      dirU,
      46,
      72,
      19.0,
      0xffcf88,
      intensity,
      0.55,
      true
    );
    cone.isOutdoorSpotlight = true;
    return cone;
  };

  const addPineTree = (
    targetGroup: THREE.Group,
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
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
    pushStaticTemplate(
      casters,
      occPool,
      UNIT_BOX_OCCLUDER,
      r,
      groundY + trunkH * 0.5 - 0.2,
      u,
      0.42 * scale,
      trunkH,
      0.42 * scale
    );

    const tiers = [
      { yOff: 2.4, rad: 2.35, h: 3.4, tpl: pineConeOccLow },
      { yOff: 4.5, rad: 1.85, h: 3.1, tpl: pineConeOccMid },
      { yOff: 6.4, rad: 1.25, h: 2.6, tpl: pineConeOccTop },
    ];
    for (const tier of tiers) {
      const coneGeo = regGeo(new THREE.ConeGeometry(tier.rad * scale, tier.h * scale, 7));
      const cone = new THREE.Mesh(coneGeo, pineFoliageMat);
      cone.position.set(r, groundY + tier.yOff * scale, -u);
      cone.receiveShadow = true;
      targetGroup.add(cone);

      const snowCapGeo = regGeo(
        new THREE.ConeGeometry(tier.rad * 0.74 * scale, tier.h * 0.56 * scale, 7)
      );
      const snowCap = new THREE.Mesh(snowCapGeo, snowMat);
      snowCap.position.set(r, groundY + (tier.yOff + tier.h * 0.25) * scale, -u);
      snowCap.receiveShadow = true;
      targetGroup.add(snowCap);

      // Conical pine-tree silhouette shadow caster!
      pushStaticTemplate(
        casters,
        occPool,
        tier.tpl,
        r,
        groundY + tier.yOff * scale,
        u,
        scale,
        scale,
        scale
      );
    }
  };

  /** Builds a detailed spoked horizontal bullwheel + overhead drive gearbox & spinning flywheel. */
  const buildBullwheelAssembly = (
    r: number,
    y: number,
    u: number,
    parent: THREE.Group,
    bakeGroup: THREE.Group,
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
    isUpper: boolean
  ) => {
    const bwGroup = new THREE.Group();
    bwGroup.position.set(r, y, -u);

    const rimGeo = regGeo(new THREE.TorusGeometry(R_WHEEL, 0.17, 8, 28));
    rimGeo.rotateX(Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, bullwheelSteelMat);
    bwGroup.add(rim);

    // Inner steel flange ring
    const flangeGeo = regGeo(new THREE.TorusGeometry(R_WHEEL - 0.34, 0.08, 6, 24));
    flangeGeo.rotateX(Math.PI / 2);
    const flange = new THREE.Mesh(flangeGeo, pylonSteelMat);
    bwGroup.add(flange);

    const hubGeo = regGeo(new THREE.CylinderGeometry(0.72, 0.84, 0.68, 12));
    const hub = new THREE.Mesh(hubGeo, pylonSteelMat);
    bwGroup.add(hub);

    const spokeGeo = regGeo(new THREE.BoxGeometry(R_WHEEL * 1.94, 0.16, 0.2));
    for (let i = 0; i < 4; i++) {
      const sp = new THREE.Mesh(spokeGeo, bullwheelSteelMat);
      sp.rotation.y = (i * Math.PI) / 4;
      bwGroup.add(sp);
    }

    parent.add(bwGroup);
    const bwWorld = { x: 0, z: 0 };
    lineToWorldXZ(r, u, bwWorld);
    bullwheelEntries.push({
      group: bwGroup,
      worldCenter: new THREE.Vector3(bwWorld.x, y, bwWorld.z),
      worldMat: new THREE.Matrix4(),
      visible: false,
    });

    // Overhead drive gearbox housing & spinning brass-rimmed flywheel mounted above bullwheel hub
    registerStaticBox(bakeGroup, casters, occPool, r, y + 0.72, u, 1.9, 0.85, 2.4, pylonSteelMat, 4, true);
    const dirSign = isUpper ? 1 : -1;
    registerStaticBox(
      bakeGroup,
      casters,
      occPool,
      r,
      y + 0.78,
      u + dirSign * 1.65,
      1.35,
      0.95,
      1.15,
      bullwheelSteelMat,
      4,
      true
    );
    // Spinning steel/brass flywheel on drive motor side
    const fwGeo = regGeo(new THREE.TorusGeometry(0.54, 0.08, 6, 16));
    fwGeo.rotateY(Math.PI / 2);
    const fw = new THREE.Mesh(fwGeo, carTrimBrassMat);
    fw.position.set(r + 0.74, y + 0.78, -(u + dirSign * 1.65));
    parent.add(fw);
    flywheelMeshes.push(fw);
  };

  /** Helper to create a curved U-shaped boarding platform wrapping around a bullwheel. */
  const buildStationConcourseDeck = (
    targetGroup: THREE.Group,
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
    uCenter: number,
    deckY: number,
    isUpper: boolean,
    skirtDepth: number
  ) => {
    const dirSign = isUpper ? 1 : -1;
    const segs = 14;
    const midR = (R_PLAT_INNER + R_PLAT_OUTER) * 0.5;
    const radW = R_PLAT_OUTER - R_PLAT_INNER;

    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI;
      const a1 = ((i + 1) / segs) * Math.PI;
      const aMid = (a0 + a1) * 0.5;
      const chordLen = 2 * R_PLAT_OUTER * Math.sin((a1 - a0) * 0.5) + 0.18;
      const rPos = Math.cos(aMid) * midR;
      const uPos = uCenter + dirSign * Math.sin(aMid) * midR;
      const segRotY = dirSign > 0 ? aMid - Math.PI * 0.5 : Math.PI * 0.5 - aMid;

      // Timber plank walking deck (casts shadow on overhangs!)
      registerStaticBox(
        targetGroup,
        casters,
        occPool,
        rPos,
        deckY - 0.12,
        uPos,
        radW,
        0.24,
        chordLen,
        deckPlankMat,
        6,
        true,
        0,
        0,
        segRotY
      );
      // Yellow safety boarding rim strip proud +0.015m along inner curved edge
      const rimR = Math.cos(aMid) * (R_PLAT_INNER + 0.16);
      const rimU = uCenter + dirSign * Math.sin(aMid) * (R_PLAT_INNER + 0.16);
      registerStaticBox(
        targetGroup,
        casters,
        occPool,
        rimR,
        deckY + 0.012,
        rimU,
        0.22,
        0.024,
        chordLen * 0.62,
        safetyYellowMat,
        4,
        false,
        0,
        0,
        segRotY
      );
      // Stone foundation masonry skirt extending cleanly down into ground / mountain
      registerStaticBox(
        targetGroup,
        casters,
        occPool,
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

    // Straight side boarding wings
    const wingLen = ST_STRAIGHT + 1.2;
    const wingUCenter = uCenter - dirSign * (wingLen * 0.5);
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        targetGroup,
        casters,
        occPool,
        sgn * midR,
        deckY - 0.12,
        wingUCenter,
        radW,
        0.24,
        wingLen,
        deckPlankMat,
        6,
        true
      );
      // Yellow boarding edge safety strip along straight apron
      registerStaticBox(
        targetGroup,
        casters,
        occPool,
        sgn * (R_PLAT_INNER + 0.16),
        deckY + 0.012,
        wingUCenter,
        0.22,
        0.024,
        wingLen - 0.2,
        safetyYellowMat,
        4,
        false
      );
      registerStaticBox(
        targetGroup,
        casters,
        occPool,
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

    // Recessed central drive-pit floor (0.24m below boarding deck -> safely walkable & clears cabins)
    registerStaticBox(
      targetGroup,
      casters,
      occPool,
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
    // Block walking out the open cable-portal launch end of the station pit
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
    // Central bullwheel vertical drive column & timber-clad stone base
    registerStaticBox(targetGroup, casters, occPool, 0, deckY + 2.45, uCenter, 1.35, 5.7, 1.35, pylonSteelMat, 4, true);
    registerStaticBox(targetGroup, casters, occPool, 0, deckY + 0.58, uCenter, 2.3, 1.3, 2.3, fieldStoneMat, 4, true);
    registerStaticBox(targetGroup, casters, occPool, 0, deckY + 1.28, uCenter, 2.46, 0.16, 2.46, darkTimberMat, 4, true);

    colliders.push(
      makeLineObbCollider(0, uCenter - dirSign * 0.6, 2.2, 2.2, deckY - 0.2, deckY + 3.0)
    );
  };

  /** Places an exact node-to-node structural steel truss beam from (r0,y0,u0) to (r1,y1,u1) with zero joint gaps. */
  const _trussUp = new THREE.Vector3(0, 1, 0);
  const _trussA = new THREE.Vector3();
  const _trussB = new THREE.Vector3();
  const _trussDir = new THREE.Vector3();
  const _trussQuat = new THREE.Quaternion();
  const _trussLineQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), LINE_YAW);
  const addTrussMember = (
    targetGroup: THREE.Group,
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
    r0: number,
    y0: number,
    u0: number,
    r1: number,
    y1: number,
    u1: number,
    thickness: number,
    mat: THREE.Material,
    castShadow = true,
    depthThickness = thickness
  ) => {
    _trussA.set(r0, y0, -u0);
    _trussB.set(r1, y1, -u1);
    _trussDir.subVectors(_trussB, _trussA);
    const len = _trussDir.length();
    if (len < 1e-4) return;
    _trussDir.divideScalar(len);
    _trussQuat.setFromUnitVectors(_trussUp, _trussDir);

    const midR = (r0 + r1) * 0.5;
    const midY = (y0 + y1) * 0.5;
    const midU = (u0 + u1) * 0.5;

    const geo = regGeo(
      applyBoxWorldUVs(
        new THREE.BoxGeometry(thickness, len, depthThickness),
        thickness,
        len,
        depthThickness,
        4
      )
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(midR, midY, -midU);
    mesh.quaternion.copy(_trussQuat);
    mesh.receiveShadow = true;
    targetGroup.add(mesh);

    if (castShadow) {
      const worldPt = { x: 0, z: 0 };
      lineToWorldXZ(midR, midU, worldPt);
      const qWorld = _trussLineQuat.clone().multiply(_trussQuat);
      const m4 = new THREE.Matrix4().compose(
        new THREE.Vector3(worldPt.x, midY, worldPt.z),
        qWorld,
        new THREE.Vector3(thickness, len, depthThickness)
      );
      const caster: StaticShadowCaster = { template: UNIT_BOX_OCCLUDER, matrix: m4 };
      casters.push(caster);
      const rec = buildStaticOccluderRecord(caster);
      surfaceOccluders.push(rec);
      occPool.push(rec);
    }
  };

  /**
   * Places a box in an object's local rotated frame centered at (baseR, baseY, baseU) with Y-rotation `yaw`
   * (local -Z = forward, local +Z = rear, local +X = right) and optional local pitch around local +X.
   * Guarantees millimeter-exact furniture alignment at any rotation angle!
   */
  const placeRotatedBox = (
    targetGroup: THREE.Group,
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
    baseR: number,
    baseY: number,
    baseU: number,
    yaw: number,
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    uvScale = 3,
    castShadow = true,
    localPitchX = 0
  ) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const r = baseR + lx * c + lz * s;
    const y = baseY + ly;
    const u = baseU + lx * s - lz * c;

    const qLocal = new THREE.Quaternion().setFromEuler(new THREE.Euler(localPitchX, yaw, 0, 'YXZ'));
    const geo = regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(r, y, -u);
    mesh.quaternion.copy(qLocal);
    mesh.receiveShadow = true;
    targetGroup.add(mesh);

    if (castShadow) {
      const worldPt = { x: 0, z: 0 };
      lineToWorldXZ(r, u, worldPt);
      const qWorld = _trussLineQuat.clone().multiply(qLocal);
      const m4 = new THREE.Matrix4().compose(
        new THREE.Vector3(worldPt.x, y, worldPt.z),
        qWorld,
        new THREE.Vector3(w, h, d)
      );
      const caster: StaticShadowCaster = { template: UNIT_BOX_OCCLUDER, matrix: m4 };
      casters.push(caster);
      const rec = buildStaticOccluderRecord(caster);
      surfaceOccluders.push(rec);
      occPool.push(rec);
    }
  };

  /** Adds a detailed wooden alpine waiting bench with properly aligned backrest, stretchers & armrests. */
  const addAlpineBench = (
    bakeGroup: THREE.Group,
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
    r: number,
    deckY: number,
    u: number,
    yaw = 0
  ) => {
    // Slatted plank seat & front/rear seat rails
    placeRotatedBox(bakeGroup, casters, occPool, r, deckY, u, yaw, 0, 0.46, 0.0, 2.2, 0.08, 0.52, deckPlankMat, 3, true);
    placeRotatedBox(bakeGroup, casters, occPool, r, deckY, u, yaw, 0, 0.22, 0.0, 1.84, 0.08, 0.1, darkTimberMat, 3, false);
    // Backrest vertical stiles & tilted backrest plank (local +Z = back of bench)
    placeRotatedBox(bakeGroup, casters, occPool, r, deckY, u, yaw, 0, 0.84, 0.24, 2.18, 0.34, 0.07, darkTimberMat, 3, true, 0.14);
    for (const sx of [-0.94, 0.94]) {
      // Front & back legs + armrest + back stile
      placeRotatedBox(bakeGroup, casters, occPool, r, deckY, u, yaw, sx, 0.33, -0.2, 0.1, 0.66, 0.1, darkTimberMat, 2, true);
      placeRotatedBox(bakeGroup, casters, occPool, r, deckY, u, yaw, sx, 0.5, 0.21, 0.1, 1.0, 0.1, darkTimberMat, 2, true);
      placeRotatedBox(bakeGroup, casters, occPool, r, deckY, u, yaw, sx, 0.66, 0.01, 0.12, 0.07, 0.52, carvedTrimMat, 2, true);
      placeRotatedBox(bakeGroup, casters, occPool, r, deckY, u, yaw, sx, 0.24, 0.0, 0.08, 0.08, 0.42, darkTimberMat, 2, false);
    }
  };

  /** Adds a warm hanging brass lantern fixture (33% dim emissive globe + iron hood & stem). */
  const addHangingLantern = (
    parent: THREE.Group,
    bakeGroup: THREE.Group,
    casters: StaticShadowCaster[],
    occPool: StaticOccluderRecord[],
    r: number,
    y: number,
    u: number,
    stemH = 0.65
  ) => {
    registerStaticBox(bakeGroup, casters, occPool, r, y + stemH * 0.5 + 0.18, u, 0.07, stemH, 0.07, forgedIronMat, 2, false);
    registerStaticBox(bakeGroup, casters, occPool, r, y + 0.16, u, 0.44, 0.08, 0.44, forgedIronMat, 2, true);
    const globe = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.17, 8, 6)), warmLampMat);
    globe.position.set(r, y, -u);
    parent.add(globe);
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
    const baseOccs: StaticOccluderRecord[] = [];

    buildStationConcourseDeck(baseBake, baseCasters, baseOccs, 0.0, BASE_DECK_Y, false, 1.9);
    buildBullwheelAssembly(0, BASE_CABLE_Y, 0, baseRoot, baseBake, baseCasters, baseOccs, false);

    // Overhead station track rail girders (level inside station, then inclined upward along launch chute!)
    const launchPitch = Math.atan2(BASE_PORTAL_RISE, ACCEL_LEN);
    const launchHyp = Math.hypot(ACCEL_LEN, BASE_PORTAL_RISE);
    const launchMidU = ST_STRAIGHT + ACCEL_LEN * 0.5;
    const launchMidY = BASE_CABLE_Y + BASE_PORTAL_RISE * 0.5 + 0.36;
    for (const sgn of [-1, 1] as const) {
      // Level section inside station (u in [0, 5.5])
      registerStaticBox(
        baseBake,
        baseCasters,
        baseOccs,
        sgn * R_WHEEL,
        BASE_CABLE_Y + 0.36,
        ST_STRAIGHT * 0.5,
        0.34,
        0.42,
        ST_STRAIGHT + 0.6,
        pylonSteelMat,
        4,
        true
      );
      // Smoothly inclined launch track rail rising up to the elevated exit portal (u in [5.5, 23.5])
      registerStaticBox(
        baseBake,
        baseCasters,
        baseOccs,
        sgn * R_WHEEL,
        launchMidY,
        launchMidU,
        0.34,
        0.42,
        launchHyp + 0.4,
        pylonSteelMat,
        4,
        true,
        0,
        launchPitch
      );
    }
    // Cross portal gantry frame at elevated base station launch exit (u = PORTAL_U_BASE)
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        baseBake,
        baseCasters,
        baseOccs,
        sgn * (R_WHEEL + 1.55),
        (BASE_PORTAL_CABLE_Y + 0.7 - 1.5) * 0.5,
        PORTAL_U_BASE,
        0.58,
        BASE_PORTAL_CABLE_Y + 2.2,
        0.58,
        pylonSteelMat,
        4,
        true
      );
      // Stone pier footings anchored into lowered launch trench
      registerStaticBox(
        baseBake,
        baseCasters,
        baseOccs,
        sgn * (R_WHEEL + 1.55),
        0.1,
        PORTAL_U_BASE,
        1.4,
        2.6,
        1.4,
        fieldStoneMat,
        4,
        true
      );
    }
    registerStaticBox(
      baseBake,
      baseCasters,
      baseOccs,
      0,
      BASE_PORTAL_CABLE_Y + 0.85,
      PORTAL_U_BASE,
      (R_WHEEL + 2.0) * 2,
      0.58,
      0.66,
      pylonSteelMat,
      4,
      true
    );
    // Low stone retaining curbs framing the lowered cable launch trench (u in [8, 34])
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        baseBake,
        baseCasters,
        baseOccs,
        sgn * 7.8,
        -0.3,
        20.5,
        1.2,
        1.4,
        25.0,
        fieldStoneMat,
        6,
        true
      );
    }

    // Heavy timber roof posts on stone plinths with diagonal knee braces
    const roofEaveY = BASE_CABLE_Y + 1.55;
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
      registerStaticBox(baseBake, baseCasters, baseOccs, pr, BASE_DECK_Y + 0.42, pu, 0.82, 0.84, 0.82, fieldStoneMat, 4, true);
      registerStaticBox(
        baseBake,
        baseCasters,
        baseOccs,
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
      // Decorative timber knee brace under eave beam
      if (Math.abs(pr) > 5) {
        const sgn = Math.sign(pr);
        registerStaticBox(
          baseBake,
          baseCasters,
          baseOccs,
          pr - sgn * 0.55,
          roofEaveY - 0.65,
          pu,
          1.35,
          0.22,
          0.24,
          carvedTrimMat,
          3,
          true,
          -sgn * 0.78
        );
      }
      colliders.push(makeLineObbCollider(pr, pu, 0.4, 0.4, BASE_DECK_Y - 0.1, roofEaveY));
    }

    // Perimeter timber-and-baluster safety railings around Base Station
    const addTimberRailingU = (rPos: number, u0: number, u1: number) => {
      const len = u1 - u0;
      const mid = (u0 + u1) * 0.5;
      registerStaticBox(baseBake, baseCasters, baseOccs, rPos, BASE_DECK_Y + 1.0, mid, 0.24, 0.14, len, carvedTrimMat, 4, true);
      registerStaticBox(baseBake, baseCasters, baseOccs, rPos, BASE_DECK_Y + 0.54, mid, 0.16, 0.12, len, darkTimberMat, 4, true);
      registerStaticBox(baseBake, baseCasters, baseOccs, rPos, BASE_DECK_Y + 0.18, mid, 0.26, 0.36, len, fieldStoneMat, 4, true);
      const balCount = Math.max(2, Math.floor(len / 1.35));
      for (let bi = 0; bi <= balCount; bi++) {
        const bu = THREE.MathUtils.lerp(u0 + 0.2, u1 - 0.2, bi / balCount);
        registerStaticBox(baseBake, baseCasters, baseOccs, rPos, BASE_DECK_Y + 0.62, bu, 0.14, 0.74, 0.14, darkTimberMat, 2, true);
      }
      colliders.push(makeLineObbCollider(rPos, mid, 0.34, len * 0.5 + 0.1, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    };

    addTimberRailingU(-8.75, -7.2, 6.4);
    addTimberRailingU(8.75, -7.6, -2.0);
    addTimberRailingU(8.75, 3.5, 6.3);
    // South back timber wall & stone wainscot behind bullwheel
    registerStaticBox(baseBake, baseCasters, baseOccs, 0, BASE_DECK_Y + 0.85, -8.85, 14.8, 1.7, 0.56, fieldStoneMat, 6, true);
    registerStaticBox(baseBake, baseCasters, baseOccs, 0, BASE_DECK_Y + 3.45, -8.85, 14.8, 3.6, 0.46, logWallMat, 6, true);
    colliders.push(makeLineObbCollider(0, -8.85, 7.6, 0.42, BASE_DECK_Y - 0.1, BASE_DECK_Y + 5.4));
    colliders.push(makeLineObbCollider(-7.9, -7.9, 1.4, 1.4, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    colliders.push(makeLineObbCollider(7.9, -7.9, 1.4, 1.4, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(baseBake, baseCasters, baseOccs, sgn * 6.9, BASE_DECK_Y + 0.55, 6.45, 4.1, 1.1, 0.28, darkTimberMat, 4, true);
      colliders.push(makeLineObbCollider(sgn * 6.9, 6.45, 2.15, 0.32, BASE_DECK_Y - 0.1, BASE_DECK_Y + 2.2));
    }

    // Detailed Alpine Ticket & Dispatch Booth tucked on the SW concourse wing (r = -7.0, u = -5.6)
    const tbR = -7.0;
    const tbU = -5.4;
    registerStaticBox(baseBake, baseCasters, baseOccs, tbR, BASE_DECK_Y + 0.6, tbU, 2.5, 1.2, 3.0, logWallMat, 4, true);
    registerStaticBox(baseBake, baseCasters, baseOccs, tbR, BASE_DECK_Y + 2.55, tbU, 2.75, 0.32, 3.25, darkTimberMat, 4, true);
    registerStaticBox(baseBake, baseCasters, baseOccs, tbR + 1.28, BASE_DECK_Y + 1.18, tbU, 0.36, 0.08, 2.2, carvedTrimMat, 3, true); // Brass-edged ticket counter ledge
    for (const du of [-1.35, 1.35]) {
      registerStaticBox(baseBake, baseCasters, baseOccs, tbR + 1.16, BASE_DECK_Y + 1.82, tbU + du, 0.18, 1.24, 0.2, darkTimberMat, 3, true);
    }
    const tbGlass = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 1.15, 2.4)), chaletGlassMat);
    tbGlass.position.set(tbR + 1.18, BASE_DECK_Y + 1.82, -tbU);
    baseRoot.add(tbGlass);
    const tbLamp = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.13, 8, 6)), warmLampMat);
    tbLamp.position.set(tbR + 0.25, BASE_DECK_Y + 2.18, -tbU);
    baseRoot.add(tbLamp);
    colliders.push(makeLineObbCollider(tbR, tbU, 1.45, 1.65, BASE_DECK_Y, BASE_DECK_Y + 2.8));

    // Wooden waiting bench & vintage Alpine poster on south concourse
    addAlpineBench(baseBake, baseCasters, baseOccs, 1.2, BASE_DECK_Y, -7.8, 0);
    const basePoster = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(1.15, 1.72)), posterMatB);
    basePoster.position.set(-2.6, BASE_DECK_Y + 2.25, 8.54);
    baseRoot.add(basePoster);

    // Steep pitched Alpine Gable Roof over Base Station + carved gable trusses + hanging icicles
    const roofSpanU = 18.6;
    const roofMidU = -1.2;
    const roofPitch = 0.44;
    const slopeHalfW = 10.8;
    const slopeLen = slopeHalfW / Math.cos(roofPitch);
    const roofRidgeY = roofEaveY + slopeHalfW * Math.tan(roofPitch);
    for (const sgn of [-1, 1] as const) {
      const slopeCenterR = sgn * (slopeHalfW * 0.5);
      const slopeCenterY = (roofEaveY + roofRidgeY) * 0.5;
      registerStaticBox(baseBake, baseCasters, baseOccs, slopeCenterR, slopeCenterY, roofMidU, slopeLen, 0.36, roofSpanU, darkTimberMat, 6, true, -sgn * roofPitch);
      registerStaticBox(baseBake, baseCasters, baseOccs, slopeCenterR, slopeCenterY + 0.24, roofMidU, slopeLen * 0.98, 0.18, roofSpanU - 0.3, snowMat, 6, false, -sgn * roofPitch);
      // Translucent eaves icicles along outer roof lip
      for (let ic = 0; ic < 9; ic++) {
        const icU = roofMidU - 7.8 + ic * 1.95;
        const icH = 0.36 + ((ic * 17) % 5) * 0.11;
        const icMesh = new THREE.Mesh(regGeo(new THREE.ConeGeometry(0.055, icH, 5)), icicleGlassMat);
        icMesh.rotation.x = Math.PI;
        icMesh.position.set(sgn * (slopeHalfW - 0.25), roofEaveY - icH * 0.45, -icU);
        baseRoot.add(icMesh);
      }
    }
    // Exposed ridge beam + north & south timber gable trusses (casts crisp roof truss shadows!)
    registerStaticBox(baseBake, baseCasters, baseOccs, 0, roofRidgeY + 0.15, roofMidU, 0.48, 0.48, roofSpanU + 1.0, darkTimberMat, 4, true);
    for (const uTruss of [-8.8, -1.2, 6.8]) {
      registerStaticBox(baseBake, baseCasters, baseOccs, 0, roofEaveY + 0.12, uTruss, 18.4, 0.44, 0.42, darkTimberMat, 4, true);
      registerStaticBox(
        baseBake,
        baseCasters,
        baseOccs,
        0,
        (roofEaveY + roofRidgeY) * 0.5,
        uTruss,
        0.34,
        roofRidgeY - roofEaveY,
        0.34,
        carvedTrimMat,
        4,
        true
      );
      for (const sgn of [-1, 1] as const) {
        registerStaticBox(
          baseBake,
          baseCasters,
          baseOccs,
          sgn * 3.1,
          roofEaveY + 1.45,
          uTruss,
          3.4,
          0.26,
          0.26,
          carvedTrimMat,
          3,
          true,
          sgn * 0.68
        );
      }
    }

    // Illuminated Station Sign facing East toward Silver Line Mountain Station
    const baseSignMat = mats.createUnionSignMaterial(
      'ALPINE AERIAL CABLEWAY',
      'SUMMIT SKI CHALET · BOARDING'
    );
    const baseSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(6.8, 1.3)), baseSignMat);
    baseSign.position.set(9.16, BASE_DECK_Y + 4.45, -0.8);
    baseSign.rotation.y = Math.PI / 2;
    baseRoot.add(baseSign);

    // Wide gentle timber-and-stone entrance ramp on East side (r in [9.0, 14.8], u in [-1.8, +3.4])
    const rampLen = 5.8;
    const rampAng = Math.atan2(BASE_DECK_Y, rampLen);
    const rampHyp = Math.hypot(rampLen, BASE_DECK_Y);
    registerStaticBox(
      baseBake,
      baseCasters,
      baseOccs,
      R_PLAT_OUTER + rampLen * 0.5,
      BASE_DECK_Y * 0.5 - 0.08,
      0.8,
      rampHyp,
      0.24,
      5.2,
      deckPlankMat,
      6,
      true,
      -rampAng
    );
    for (const uEdge of [-1.85, 3.45]) {
      registerStaticBox(
        baseBake,
        baseCasters,
        baseOccs,
        R_PLAT_OUTER + rampLen * 0.5,
        BASE_DECK_Y * 0.5 + 0.18,
        uEdge,
        rampLen,
        0.72,
        0.36,
        fieldStoneMat,
        4,
        true
      );
    }

    // Lit alpine footpath running East toward Silver Line Mountain Station (r = 14.7..42.5, u ≈ 0.8)
    registerStaticBox(baseBake, baseCasters, baseOccs, 28.6, 0.03, 0.8, 28.0, 0.06, 4.4, walkwayStoneMat, 8, false);
    // Trailhead lanterns reduced to 33% calm warm brightness!
    for (const rLamp of [16.5, 24.5, 32.5, 40.5]) {
      for (const uSide of [-1.6, 3.2]) {
        registerStaticBox(baseBake, baseCasters, baseOccs, rLamp, 1.35, uSide, 0.22, 2.7, 0.22, darkTimberMat, 3, true);
        registerStaticBox(baseBake, baseCasters, baseOccs, rLamp, 2.66, uSide, 0.44, 0.08, 0.44, forgedIronMat, 2, true);
        const globe = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.16, 8, 6)), warmLampMat);
        globe.position.set(rLamp, 2.82, -uSide);
        baseRoot.add(globe);
      }
      pushLineLight(rLamp, 3.1, 0.8, 0xffd290, 3.1, 16, 1.35, rLamp * 0.3);
    }
    // Trailhead directional signpost near Silver Line West Platform
    registerStaticBox(baseBake, baseCasters, baseOccs, 41.2, 1.65, -2.5, 0.24, 3.3, 0.24, darkTimberMat, 3, true);
    registerStaticBox(baseBake, baseCasters, baseOccs, 41.28, 2.65, -2.5, 0.12, 0.92, 3.55, darkTimberMat, 3, true);
    const trailSignMat = mats.createUnionSignMaterial('ALPINE CABLEWAY', 'SUMMIT SKI CHALET');
    const trailSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(3.4, 0.82)), trailSignMat);
    trailSign.position.set(41.38, 2.65, 2.5);
    trailSign.rotation.y = Math.PI / 2;
    baseRoot.add(trailSign);

    // Base station hanging brass concourse lanterns (33% dim brightness + shadowed overhead station floodlights!)
    for (const [lr, lu] of [
      [-6.8, 2.5],
      [6.8, 2.5],
      [-5.5, -5.5],
      [5.5, -5.5],
      [0, -7.0],
    ]) {
      addHangingLantern(baseRoot, baseBake, baseCasters, baseOccs, lr, BASE_DECK_Y + 4.35, lu, 0.9);
      pushLineLight(lr, BASE_DECK_Y + 4.05, lu, 0xffd292, 2.6, 19, 1.35, lr + lu, undefined, true);
    }

    // Snow-dusted pine trees framing Base Station (conical shadow occluders!)
    for (const [tr, tu, sc] of [
      [-12.8, -5.5, 1.15],
      [-13.5, 3.5, 0.95],
      [-9.5, -13.2, 1.2],
      [9.5, -12.8, 1.05],
      [18.5, -6.5, 0.9],
      [28.5, 7.8, 1.1],
    ]) {
      addPineTree(baseBake, baseCasters, baseOccs, tr, 0.0, tu, sc);
    }

    // Overhead station spotlights mounted ABOVE the spinning bullwheel (BASE_CABLE_Y + 1.42)
    // with includeDynamicVehicles=true so rotating spoked-wheel & moving cable car shadows sweep across cars and deck!
    addOverheadStationFloodlight(baseRoot, baseBake, baseOccs, 2.8, BASE_CABLE_Y + 1.42, 2.6, -0.26, -1.0, -0.22, 0.66);
    addOverheadStationFloodlight(baseRoot, baseBake, baseOccs, -2.8, BASE_CABLE_Y + 1.42, -3.4, 0.26, -1.0, 0.24, 0.64);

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
      baseShadowMesh = new THREE.Mesh(baseShadowGeo, shadowPlaceholderMat);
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
  // 2. FOUR VERTICAL TRUSS LATTICE MOUNTAIN PYLONS (nodes 1..4)
  // =========================================================================
  for (let pi = 1; pi <= 4; pi++) {
    const pU = nodeUs[pi];
    const saddleY = nodeCableYs[pi];
    const groundY = nodeGroundYs[pi];
    const baseFootY = groundY - 18.0;
    const towerH = saddleY - baseFootY;
    const pWorld = { x: 0, z: 0 };
    lineToWorldXZ(0, pU, pWorld);

    const pylonRoot = new THREE.Group();
    pylonRoot.position.set(SKI_CHALET_BASE_X, 0, SKI_CHALET_BASE_Z);
    pylonRoot.rotation.y = LINE_YAW;
    const pylonBake = new THREE.Group();
    const pylonCasters: StaticShadowCaster[] = [];
    const pylonOccs: StaticOccluderRecord[] = [];

    // Stepped alpine concrete/fieldstone foundation pedestal anchored deep into mountain rock
    const pierTopY = groundY + 2.2;
    const pierH = Math.max(4.0, pierTopY - baseFootY);
    registerStaticBox(pylonBake, pylonCasters, pylonOccs, 0, baseFootY + pierH * 0.5, pU, 4.4, pierH, 4.4, fieldStoneMat, 6, true);
    registerStaticBox(pylonBake, pylonCasters, pylonOccs, 0, pierTopY + 0.25, pU, 3.5, 0.5, 3.5, fieldStoneMat, 4, true);

    // True vertical 4-column box-truss lattice shaft (constant HALF_W = 1.25m -> 100% flush joints!)
    // Crossarm sits cleanly ABOVE the haul cables (saddleY + 1.15 .. +2.15) with inner-dropped sheave hangers
    // so cables ride on top of the rollers and swinging cabins clear the steelwork with real-world gondola geometry.
    const HALF_W = 1.25;
    const legBotY = pierTopY + 0.5;
    const crossBotY = saddleY + 1.15;
    const crossTopY = saddleY + 2.15;
    const legH = Math.max(6.0, crossTopY - legBotY);

    // 4 bolted steel baseplates + 4 strictly plumb vertical corner columns running all the way through the crossarm
    for (const sr of [-1, 1] as const) {
      for (const su of [-1, 1] as const) {
        const cr = sr * HALF_W;
        const cu = pU + su * HALF_W;
        registerStaticBox(pylonBake, pylonCasters, pylonOccs, cr, legBotY + 0.08, cu, 0.56, 0.16, 0.56, forgedIronMat, 2, false);
        addTrussMember(pylonBake, pylonCasters, pylonOccs, cr, legBotY, cu, cr, crossTopY, cu, 0.26, pylonSteelMat, true);
      }
    }

    // Modular vertical lattice bays (~2.9m per bay) with exact node-to-node horizontal frames & 4-face X-bracing
    const shaftTopY = crossBotY;
    const shaftSpan = Math.max(3.0, shaftTopY - legBotY);
    const numBays = Math.max(2, Math.round(shaftSpan / 2.9));
    for (let bi = 0; bi < numBays; bi++) {
      const y0 = legBotY + (bi / numBays) * shaftSpan;
      const y1 = legBotY + ((bi + 1) / numBays) * shaftSpan;

      // Top horizontal perimeter square tie beams of bay (connecting exact column centers)
      addTrussMember(pylonBake, pylonCasters, pylonOccs, -HALF_W, y1, pU - HALF_W, HALF_W, y1, pU - HALF_W, 0.16, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, -HALF_W, y1, pU + HALF_W, HALF_W, y1, pU + HALF_W, 0.16, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, -HALF_W, y1, pU - HALF_W, -HALF_W, y1, pU + HALF_W, 0.16, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, HALF_W, y1, pU - HALF_W, HALF_W, y1, pU + HALF_W, 0.16, pylonSteelMat, true);

      // Node-to-node diagonal X-bracing on all 4 vertical faces (South, North, West, East)
      for (const su of [-1, 1] as const) {
        const fu = pU + su * HALF_W;
        addTrussMember(pylonBake, pylonCasters, pylonOccs, -HALF_W, y0, fu, HALF_W, y1, fu, 0.11, pylonSteelMat, false);
        addTrussMember(pylonBake, pylonCasters, pylonOccs, HALF_W, y0, fu, -HALF_W, y1, fu, 0.11, pylonSteelMat, false);
      }
      for (const sr of [-1, 1] as const) {
        const fr = sr * HALF_W;
        addTrussMember(pylonBake, pylonCasters, pylonOccs, fr, y0, pU - HALF_W, fr, y1, pU + HALF_W, 0.11, pylonSteelMat, false);
        addTrussMember(pylonBake, pylonCasters, pylonOccs, fr, y0, pU + HALF_W, fr, y1, pU - HALF_W, 0.11, pylonSteelMat, false);
      }
    }

    // Horizontal Box-Truss Crossarm at tower head (r in [-4.55, +4.55], seamlessly sharing the vertical shaft's top bay!)
    const ARM_HALF = 4.55;
    const ARM_MID = 2.9;
    for (const su of [-1, 1] as const) {
      const au = pU + su * HALF_W;
      // Lower & upper horizontal crossarm chords
      addTrussMember(pylonBake, pylonCasters, pylonOccs, -ARM_HALF, crossBotY, au, ARM_HALF, crossBotY, au, 0.24, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, -ARM_HALF, crossTopY, au, ARM_HALF, crossTopY, au, 0.24, pylonSteelMat, true);
      // Central shaft head X-bracing tying vertical shaft seamlessly into crossarm chords
      addTrussMember(pylonBake, pylonCasters, pylonOccs, -HALF_W, crossBotY, au, HALF_W, crossTopY, au, 0.13, pylonSteelMat, false);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, HALF_W, crossBotY, au, -HALF_W, crossTopY, au, 0.13, pylonSteelMat, false);
      // Cantilever vertical posts & diagonal Warren truss web struts on both East & West arms
      for (const sgn of [-1, 1] as const) {
        const rInner = sgn * HALF_W;
        const rMid = sgn * ARM_MID;
        const rOuter = sgn * ARM_HALF;
        addTrussMember(pylonBake, pylonCasters, pylonOccs, rMid, crossBotY, au, rMid, crossTopY, au, 0.18, pylonSteelMat, true);
        addTrussMember(pylonBake, pylonCasters, pylonOccs, rOuter, crossBotY, au, rOuter, crossTopY, au, 0.2, pylonSteelMat, true);
        // Diagonal web struts connecting exact crossarm nodes
        addTrussMember(pylonBake, pylonCasters, pylonOccs, rInner, crossBotY, au, rMid, crossTopY, au, 0.13, pylonSteelMat, false);
        addTrussMember(pylonBake, pylonCasters, pylonOccs, rMid, crossTopY, au, rOuter, crossBotY, au, 0.13, pylonSteelMat, false);
        addTrussMember(pylonBake, pylonCasters, pylonOccs, rInner, crossTopY, au, rMid, crossBotY, au, 0.13, pylonSteelMat, false);
        addTrussMember(pylonBake, pylonCasters, pylonOccs, rMid, crossBotY, au, rOuter, crossTopY, au, 0.13, pylonSteelMat, false);
      }
    }
    // Cross-ties connecting front & back chords along the crossarm (at r = ±HALF_W, ±ARM_MID, ±ARM_HALF)
    for (const xr of [-ARM_HALF, -ARM_MID, -HALF_W, HALF_W, ARM_MID, ARM_HALF]) {
      addTrussMember(pylonBake, pylonCasters, pylonOccs, xr, crossBotY, pU - HALF_W, xr, crossBotY, pU + HALF_W, 0.18, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, xr, crossTopY, pU - HALF_W, xr, crossTopY, pU + HALF_W, 0.18, pylonSteelMat, true);
    }
    // Twin diagonal knee struts connecting exact shaft bay node (legTop - 1 bay) straight up to crossarm mid-node r = ±ARM_MID!
    const kneeBotY = Math.max(legBotY + 0.5, shaftTopY - shaftSpan / numBays);
    for (const sgn of [-1, 1] as const) {
      for (const su of [-1, 1] as const) {
        const ku = pU + su * HALF_W;
        addTrussMember(
          pylonBake,
          pylonCasters,
          pylonOccs,
          sgn * HALF_W,
          kneeBotY,
          ku,
          sgn * ARM_MID,
          crossBotY,
          ku,
          0.2,
          pylonSteelMat,
          true
        );
      }
    }

    // Service catwalk deck & steel safety handrails along top of crossarm + vertical service ladder on south shaft face
    registerStaticBox(pylonBake, pylonCasters, pylonOccs, 0, crossTopY + 0.14, pU, ARM_HALF * 1.94, 0.12, HALF_W * 2.04, forgedIronMat, 4, true);
    for (const su of [-1, 1] as const) {
      const ru = pU + su * (HALF_W + 0.02);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, -ARM_HALF, crossTopY + 1.12, ru, ARM_HALF, crossTopY + 1.12, ru, 0.07, forgedIronMat, false);
      for (const pr of [-ARM_HALF, -ARM_MID, -HALF_W, HALF_W, ARM_MID, ARM_HALF]) {
        addTrussMember(pylonBake, pylonCasters, pylonOccs, pr, crossTopY + 0.14, ru, pr, crossTopY + 1.12, ru, 0.07, forgedIronMat, false);
      }
    }
    // Service ladder bolted cleanly onto south face with horizontal standoff brackets at every lattice bay
    const ladderU = pU - HALF_W - 0.16;
    for (const lr of [-0.24, 0.24]) {
      addTrussMember(pylonBake, pylonCasters, pylonOccs, lr, legBotY, ladderU, lr, crossTopY + 0.2, ladderU, 0.06, forgedIronMat, false);
      for (let bi = 1; bi <= numBays; bi++) {
        const by = legBotY + (bi / numBays) * shaftSpan;
        addTrussMember(pylonBake, pylonCasters, pylonOccs, lr, by, pU - HALF_W, lr, by, ladderU, 0.05, forgedIronMat, false);
      }
    }
    const rungCount = Math.max(6, Math.floor(legH / 0.55));
    for (let ri = 0; ri < rungCount; ri++) {
      const ry = legBotY + 0.4 + ri * 0.55;
      if (ry < crossTopY) {
        addTrussMember(pylonBake, pylonCasters, pylonOccs, -0.24, ry, ladderU, 0.24, ry, ladderU, 0.04, forgedIronMat, false);
      }
    }

    // Twin multi-wheel sheave batteries hung cleanly below the overhead crossarm via inner C-yokes at r = ±ARM_MID
    // reaching out to the tilted 6-wheel rocker beam at r = ±R_WHEEL (leaves outer cable/grip path 100% unobstructed!)
    const prevSlope = (nodeCableYs[pi] - nodeCableYs[pi - 1]) / (nodeUs[pi] - nodeUs[pi - 1]);
    const nextSlope = (nodeCableYs[pi + 1] - nodeCableYs[pi]) / (nodeUs[pi + 1] - nodeUs[pi]);
    const avgPitch = Math.atan((prevSlope + nextSlope) * 0.5);
    for (const sgn of [-1, 1] as const) {
      const sr = sgn * R_WHEEL;
      const hangerR = sgn * ARM_MID;
      // Twin vertical drop legs from crossarm mid-node down to axle height + diagonal brace + horizontal axle stub
      addTrussMember(pylonBake, pylonCasters, pylonOccs, hangerR, saddleY - 0.24, pU - 0.55, hangerR, crossBotY, pU - 0.55, 0.18, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, hangerR, saddleY - 0.24, pU + 0.55, hangerR, crossBotY, pU + 0.55, 0.18, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, hangerR, saddleY - 0.24, pU - 0.55, hangerR, saddleY - 0.24, pU + 0.55, 0.16, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, hangerR, saddleY - 0.24, pU, sr, saddleY - 0.24, pU, 0.22, pylonSteelMat, true);
      addTrussMember(pylonBake, pylonCasters, pylonOccs, hangerR, crossBotY, pU - 0.55, hangerR, saddleY - 0.24, pU + 0.55, 0.1, pylonSteelMat, false);
      registerStaticBox(pylonBake, pylonCasters, pylonOccs, sr, saddleY - 0.2, pU, 0.46, 0.36, 4.4, bullwheelSteelMat, 4, true, 0, avgPitch);
      // 6 visible cable guide roller wheels along the rocker beam
      for (let wi = 0; wi < 6; wi++) {
        const wOff = -1.75 + wi * 0.7;
        const wU = pU + wOff * Math.cos(avgPitch);
        const wY = saddleY - 0.06 + wOff * Math.sin(avgPitch);
        const wMesh = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.14, 10)), forgedIronMat);
        wMesh.rotation.z = Math.PI / 2;
        wMesh.position.set(sr, wY, -wU);
        pylonBake.add(wMesh);
      }
    }

    // Center beacon lattice mast braced onto crossarm top + 33% dimmed amber aircraft warning lamp
    const mastTopY = crossTopY + 2.55;
    addTrussMember(pylonBake, pylonCasters, pylonOccs, 0, crossTopY + 0.15, pU, 0, mastTopY, pU, 0.14, pylonSteelMat, false);
    for (const sr of [-1, 1] as const) {
      addTrussMember(pylonBake, pylonCasters, pylonOccs, sr * HALF_W, crossTopY + 0.15, pU, 0, crossTopY + 1.4, pU, 0.09, pylonSteelMat, false);
    }
    const beacon = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.2, 8, 6)), beaconAmberMat);
    beacon.position.set(0, mastTopY + 0.12, -pU);
    pylonRoot.add(beacon);
    pushLineLight(0, mastTopY + 0.2, pU, 0xffaa44, 3.3, 18, 1.4, pi * 1.3);

    skyObstacles.push({
      minX: pWorld.x - 5.5,
      maxX: pWorld.x + 5.5,
      minZ: pWorld.z - 5.5,
      maxZ: pWorld.z + 5.5,
      minY: groundY,
      maxY: mastTopY + 2.5,
    });

    bakeInto(pylonBake, pylonRoot);
    group.add(pylonRoot);

    const pShadowGeo = buildStaticShadowVolumeGeometry(pylonCasters);
    let pShadowMesh: THREE.Mesh | null = null;
    if (pShadowGeo) {
      ownedGeometries.push(pShadowGeo);
      pShadowMesh = new THREE.Mesh(pShadowGeo, shadowPlaceholderMat);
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
  // 3. TWIN CATENARY HAUL CABLES (5 spatially culled spans)
  // =========================================================================
  for (let si = 0; si < nodeUs.length - 1; si++) {
    const u0 = nodeUs[si];
    const u1 = nodeUs[si + 1];
    const spanRoot = new THREE.Group();
    spanRoot.position.set(SKI_CHALET_BASE_X, 0, SKI_CHALET_BASE_Z);
    spanRoot.rotation.y = LINE_YAW;
    const spanBake = new THREE.Group();

    const segCount = 14;
    for (const rSide of [-R_WHEEL, R_WHEEL] as const) {
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j <= segCount; j++) {
        const u = THREE.MathUtils.lerp(u0, u1, j / segCount);
        const y = evalCableProfile(u).y;
        pts.push(new THREE.Vector3(rSide, y, -u));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const ropeGeo = regGeo(new THREE.TubeGeometry(curve, 20, 0.075, 5, false));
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
  // Uniforms updated live each frame for detailed transparent flames & GPU fire/smoke particles
  const flameTimeUniform = { value: 0 };
  const fireParticleTimeUniform = { value: 0 };
  const fireParticleScaleUniform = { value: 360.0 };
  let hearthConeLight: ConeLightData | null = null;

  {
    const chaletRoot = new THREE.Group();
    chaletRoot.position.set(SKI_CHALET_BASE_X, 0, SKI_CHALET_BASE_Z);
    chaletRoot.rotation.y = LINE_YAW;
    const chaletBake = new THREE.Group();
    const chaletCasters: StaticShadowCaster[] = [];
    const chaletOccs: StaticOccluderRecord[] = [];

    const FOUNDATION_DEPTH = 28.0;

    // --- 4A. Upper Cable Car Station Concourse & Bullwheel Assembly ---
    buildStationConcourseDeck(chaletBake, chaletCasters, chaletOccs, UPPER_U, chaletDeckY, true, FOUNDATION_DEPTH);
    buildBullwheelAssembly(0, upperCableY, UPPER_U, chaletRoot, chaletBake, chaletCasters, chaletOccs, true);

    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        chaletBake,
        chaletCasters,
        chaletOccs,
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
    const upPortalU = UPPER_U - ST_STRAIGHT - 1.5;
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(
        chaletBake,
        chaletCasters,
        chaletOccs,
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
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, 0, upperCableY + 0.82, upPortalU, (R_WHEEL + 1.8) * 2, 0.56, 0.62, pylonSteelMat, 4, true);

    // Upper Station snow-capped gable roof & timber trusses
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
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, sr, sy, upRoofMidU, upSlopeLen, 0.36, upRoofSpanU, darkTimberMat, 6, true, -sgn * upRoofPitch);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, sr, sy + 0.24, upRoofMidU, upSlopeLen * 0.98, 0.18, upRoofSpanU - 0.3, snowMat, 6, false, -sgn * upRoofPitch);
    }
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, 0, upRidgeY + 0.15, upRoofMidU, 0.48, 0.48, upRoofSpanU + 0.9, darkTimberMat, 4, true);
    for (const uTr of [UPPER_U - 6.0, UPPER_U + 1.5, UPPER_U + 8.6]) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, 0, upEaveY + 0.1, uTr, 18.2, 0.4, 0.38, darkTimberMat, 4, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, 0, (upEaveY + upRidgeY) * 0.5, uTr, 0.32, upRidgeY - upEaveY, 0.32, carvedTrimMat, 4, true);
    }

    for (const [pr, pu] of [
      [-8.6, UPPER_U - 6.0],
      [8.6, UPPER_U - 6.0],
      [-8.6, UPPER_U + 1.5],
      [8.6, UPPER_U + 1.5],
      [-8.4, UPPER_U + 8.6],
      [8.4, UPPER_U + 8.6],
    ]) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, pr, chaletDeckY + 0.4, pu, 0.8, 0.8, 0.8, fieldStoneMat, 4, true);
      registerStaticBox(
        chaletBake,
        chaletCasters,
        chaletOccs,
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
      const sgn = Math.sign(pr);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, pr - sgn * 0.52, upEaveY - 0.62, pu, 1.3, 0.22, 0.22, carvedTrimMat, 3, true, -sgn * 0.78);
      colliders.push(makeLineObbCollider(pr, pu, 0.38, 0.38, chaletDeckY - 0.1, upEaveY));
    }

    // Upper Station carved timber safety railings with balusters
    const addUpperBalusterRail = (
      r0: number,
      u0: number,
      r1: number,
      u1: number
    ) => {
      const dr = r1 - r0;
      const du = u1 - u0;
      const len = Math.hypot(dr, du);
      const midR = (r0 + r1) * 0.5;
      const midU = (u0 + u1) * 0.5;
      const isAlongR = Math.abs(dr) >= Math.abs(du);
      const w = isAlongR ? len : 0.24;
      const d = isAlongR ? 0.24 : len;
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, midR, chaletDeckY + 1.02, midU, w, 0.14, d, carvedTrimMat, 4, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, midR, chaletDeckY + 0.54, midU, isAlongR ? len : 0.14, 0.1, isAlongR ? 0.14 : len, darkTimberMat, 4, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, midR, chaletDeckY + 0.16, midU, isAlongR ? len : 0.28, 0.32, isAlongR ? 0.28 : len, fieldStoneMat, 4, true);
      const cnt = Math.max(2, Math.floor(len / 1.3));
      for (let bi = 0; bi <= cnt; bi++) {
        const f = bi / cnt;
        registerStaticBox(
          chaletBake,
          chaletCasters,
          chaletOccs,
          THREE.MathUtils.lerp(r0, r1, f),
          chaletDeckY + 0.62,
          THREE.MathUtils.lerp(u0, u1, f),
          0.14,
          0.74,
          0.14,
          darkTimberMat,
          2,
          true
        );
      }
      colliders.push(
        makeLineObbCollider(
          midR,
          midU,
          (isAlongR ? len * 0.5 : 0.34) + 0.05,
          (isAlongR ? 0.34 : len * 0.5) + 0.05,
          chaletDeckY - 0.1,
          chaletDeckY + 2.4
        )
      );
    };

    addUpperBalusterRail(-8.9, UPPER_U - 6.45, -4.85, UPPER_U - 6.45);
    addUpperBalusterRail(4.85, UPPER_U - 6.45, 8.9, UPPER_U - 6.45);
    addUpperBalusterRail(-8.8, UPPER_U - 6.4, -8.8, UPPER_U + 8.6);

    // --- 4B. Panoramic Alpine Viewing Deck & Covered Veranda (flush at chaletDeckY) ---
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, 0.5, chaletDeckY - 0.12, UPPER_U + 11.0, 26.0, 0.24, 5.2, deckPlankMat, 6, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, 0.5, chaletDeckY - 0.24 - FOUNDATION_DEPTH * 0.5, UPPER_U + 11.0, 25.4, FOUNDATION_DEPTH, 4.8, fieldStoneMat, 8, true);

    // East Panoramic Cliffside Viewing Deck
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, 11.2, chaletDeckY - 0.12, UPPER_U + 5.0, 5.6, 0.24, 17.4, deckPlankMat, 6, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, 11.2, chaletDeckY - 0.24 - FOUNDATION_DEPTH * 0.5, UPPER_U + 5.0, 5.2, FOUNDATION_DEPTH, 16.8, fieldStoneMat, 8, true);

    addUpperBalusterRail(13.85, UPPER_U - 3.55, 13.85, UPPER_U + 13.55);
    addUpperBalusterRail(8.4, UPPER_U - 3.55, 13.85, UPPER_U - 3.55);
    addUpperBalusterRail(8.4, UPPER_U + 13.55, 13.85, UPPER_U + 13.55);
    addUpperBalusterRail(-12.2, UPPER_U + 8.55, -12.2, UPPER_U + 13.45);
    addUpperBalusterRail(-12.2, UPPER_U + 8.55, -8.8, UPPER_U + 8.55);

    // Panoramic Terrace alpine benches & snowdrifts piled gently in deck corners
    addAlpineBench(chaletBake, chaletCasters, chaletOccs, 12.6, chaletDeckY, UPPER_U + 5.0, -Math.PI / 2);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, 13.2, chaletDeckY + 0.16, UPPER_U - 2.9, 1.1, 0.34, 1.2, snowMat, 3, false);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, -11.5, chaletDeckY + 0.16, UPPER_U + 9.2, 1.2, 0.34, 1.1, snowMat, 3, false);

    // Vintage wooden Ski Racks stocked with colorful 1930s wooden skis & bamboo ski poles!
    const skiMats = [skiRedMat, skiBlueMat, skiGoldMat, carCrimsonMat];
    for (const rackR of [-6.8, 4.6]) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, rackR, chaletDeckY + 0.72, CHALET_WALL_SOUTH_U - 0.75, 2.4, 0.14, 0.45, darkTimberMat, 3, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, rackR, chaletDeckY + 1.48, CHALET_WALL_SOUTH_U - 0.68, 2.4, 0.12, 0.16, darkTimberMat, 3, true);
      for (const sgn of [-1, 1] as const) {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, rackR + sgn * 1.12, chaletDeckY + 0.8, CHALET_WALL_SOUTH_U - 0.72, 0.14, 1.6, 0.35, darkTimberMat, 3, true);
      }
      for (let sk = 0; sk < 5; sk++) {
        const sx = rackR - 0.84 + sk * 0.42;
        const sm = skiMats[(sk + (rackR > 0 ? 2 : 0)) % skiMats.length];
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, sx - 0.06, chaletDeckY + 1.05, CHALET_WALL_SOUTH_U - 0.62, 0.09, 1.98, 0.04, sm, 2, true, 0, -0.14);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, sx + 0.06, chaletDeckY + 1.05, CHALET_WALL_SOUTH_U - 0.62, 0.09, 1.98, 0.04, sm, 2, true, 0, -0.14);
        // Bamboo ski pole leaning beside ski pair
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, sx + 0.16, chaletDeckY + 0.8, CHALET_WALL_SOUTH_U - 0.64, 0.03, 1.48, 0.03, carvedTrimMat, 2, false, 0, -0.12);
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

    registerStaticBox(chaletBake, chaletCasters, chaletOccs, chaletCenterR, chaletDeckY - FOUNDATION_DEPTH * 0.5, chaletCenterU, chaletW + 0.6, FOUNDATION_DEPTH, chaletD + 0.6, fieldStoneMat, 8, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, chaletCenterR, chaletFloorY - 0.14, chaletCenterU, chaletW, 0.28, chaletD, floorOakMat, 6, true);

    // Helper: log wall segment with framed panoramic window cutouts, cross-muntins, snow sills & alpine shutters!
    const addWindowedWallR = (uWall: number, r0: number, r1: number, hasWindows: boolean, exteriorSign: -1 | 1) => {
      const span = r1 - r0;
      const mid = (r0 + r1) * 0.5;
      if (!hasWindows || span < 2.6) {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, mid, chaletFloorY + wallH * 0.5, uWall, span, wallH, 0.44, logWallMat, 5, true);
      } else {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, mid, chaletFloorY + 0.575, uWall, span, 1.15, 0.44, logWallMat, 5, true);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, mid, chaletFloorY + 3.925, uWall, span, 1.35, 0.44, logWallMat, 5, true);
        const pierW = 0.72;
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, r0 + pierW * 0.5, chaletFloorY + 2.2, uWall, pierW, 2.1, 0.46, darkTimberMat, 4, true);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, r1 - pierW * 0.5, chaletFloorY + 2.2, uWall, pierW, 2.1, 0.46, darkTimberMat, 4, true);
        // Vertical center mullion + horizontal transom muntin bar (casts crisp cross-window shadows!)
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, mid, chaletFloorY + 2.2, uWall, 0.2, 2.1, 0.28, darkTimberMat, 4, true);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, mid, chaletFloorY + 2.45, uWall, span - pierW * 2, 0.14, 0.24, darkTimberMat, 4, true);
        // Projecting carved timber sill + snow ledge outside window
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, mid, chaletFloorY + 1.14, uWall + exteriorSign * 0.2, span - pierW * 1.4, 0.14, 0.62, carvedTrimMat, 4, true);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, mid, chaletFloorY + 1.24, uWall + exteriorSign * 0.34, span - pierW * 1.6, 0.09, 0.26, snowMat, 3, false);
        // Decorative forest-green wooden alpine shutters flanking exterior window frame
        for (const sgn of [-1, 1] as const) {
          const shR = sgn < 0 ? r0 + pierW * 0.55 : r1 - pierW * 0.55;
          registerStaticBox(chaletBake, chaletCasters, chaletOccs, shR, chaletFloorY + 2.2, uWall + exteriorSign * 0.28, 0.56, 2.02, 0.08, shutterGreenMat, 3, true);
        }
        const winGeo = regGeo(new THREE.BoxGeometry(span - pierW * 2, 2.05, 0.06));
        const winMesh = new THREE.Mesh(winGeo, chaletGlassMat);
        winMesh.position.set(mid, chaletFloorY + 2.2, -uWall);
        chaletRoot.add(winMesh);
      }
      colliders.push(makeLineObbCollider(mid, uWall, span * 0.5 + 0.05, 0.34, chaletFloorY - 0.2, wallTopY));
    };

    // South front wall split around wide open entrance doorway (exterior faces -U => exteriorSign = -1)
    addWindowedWallR(CHALET_WALL_SOUTH_U, CHALET_R_MIN, CHALET_DOOR_R_CENTER - CHALET_DOOR_HALF_W, true, -1);
    addWindowedWallR(CHALET_WALL_SOUTH_U, CHALET_DOOR_R_CENTER + CHALET_DOOR_HALF_W, CHALET_R_MAX, true, -1);
    registerStaticBox(
      chaletBake,
      chaletCasters,
      chaletOccs,
      CHALET_DOOR_R_CENTER,
      chaletFloorY + 3.85,
      CHALET_WALL_SOUTH_U,
      CHALET_DOOR_HALF_W * 2 + 0.5,
      1.5,
      0.54,
      darkTimberMat,
      4,
      true
    );
    // Swung-open decorative double timber lodge doors with brass handles
    for (const sgn of [-1, 1] as const) {
      const doorR = CHALET_DOOR_R_CENTER + sgn * (CHALET_DOOR_HALF_W + 0.08);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, doorR, chaletFloorY + 1.55, CHALET_WALL_SOUTH_U + 0.65, 0.12, 3.05, 1.15, darkTimberMat, 4, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, doorR - sgn * 0.08, chaletFloorY + 1.25, CHALET_WALL_SOUTH_U + 0.98, 0.06, 0.24, 0.08, carTrimBrassMat, 2, false);
    }

    // North back wall (exterior faces +U => exteriorSign = +1)
    addWindowedWallR(CHALET_WALL_NORTH_U, CHALET_R_MIN, CHALET_DOOR_R_CENTER - 2.6, true, 1);
    addWindowedWallR(CHALET_WALL_NORTH_U, CHALET_DOOR_R_CENTER - 2.6, CHALET_DOOR_R_CENTER + 2.6, false, 1);
    addWindowedWallR(CHALET_WALL_NORTH_U, CHALET_DOOR_R_CENTER + 2.6, CHALET_R_MAX, true, 1);

    // West & East side walls with framed panoramic windows, cross-muntins & shutters
    for (const rWall of [CHALET_R_MIN, CHALET_R_MAX]) {
      const outR = rWall < 0 ? -1 : 1;
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, rWall, chaletFloorY + 0.575, chaletCenterU, 0.44, 1.15, chaletD, logWallMat, 5, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, rWall, chaletFloorY + 3.925, chaletCenterU, 0.44, 1.35, chaletD, logWallMat, 5, true);
      for (const uPier of [CHALET_WALL_SOUTH_U + 0.6, chaletCenterU, CHALET_WALL_NORTH_U - 0.6]) {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, rWall, chaletFloorY + 2.2, uPier, 0.48, 2.1, 0.85, darkTimberMat, 4, true);
      }
      for (const uWin of [chaletCenterU - 2.8, chaletCenterU + 2.8]) {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, rWall, chaletFloorY + 2.2, uWin, 0.26, 2.1, 0.18, darkTimberMat, 3, true);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, rWall, chaletFloorY + 2.45, uWin, 0.24, 0.14, 4.4, darkTimberMat, 3, true);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, rWall + outR * 0.2, chaletFloorY + 1.14, uWin, 0.6, 0.14, 4.5, carvedTrimMat, 4, true);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, rWall + outR * 0.34, chaletFloorY + 1.24, uWin, 0.24, 0.09, 4.3, snowMat, 3, false);
        const winGeo = regGeo(new THREE.BoxGeometry(0.06, 2.05, 4.4));
        const winMesh = new THREE.Mesh(winGeo, chaletGlassMat);
        winMesh.position.set(rWall, chaletFloorY + 2.2, -uWin);
        chaletRoot.add(winMesh);
      }
      colliders.push(makeLineObbCollider(rWall, chaletCenterU, 0.34, chaletD * 0.5 + 0.1, chaletFloorY - 0.2, wallTopY));
    }

    // Steep Snow-Capped Swiss Chalet Gable Roof + overhanging eaves knee braces + icicles
    const chaletPitch = 0.56;
    const roofOverhangR = 2.2;
    const roofOverhangU = 2.4;
    const chaletRoofW = chaletW + roofOverhangR * 2;
    const halfDepthRoof = chaletD * 0.5 + roofOverhangU;
    const chaletSlopeLen = halfDepthRoof / Math.cos(chaletPitch);
    const chaletEaveY = wallTopY - 0.35;
    const chaletRidgeY = chaletEaveY + halfDepthRoof * Math.tan(chaletPitch);

    for (const sgn of [-1, 1] as const) {
      const uSlope = chaletCenterU + sgn * (halfDepthRoof * 0.5);
      const ySlope = (chaletEaveY + chaletRidgeY) * 0.5;
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, chaletCenterR, ySlope, uSlope, chaletRoofW, 0.42, chaletSlopeLen, darkTimberMat, 6, true, 0, -sgn * chaletPitch);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, chaletCenterR, ySlope + 0.27, uSlope, chaletRoofW - 0.2, 0.22, chaletSlopeLen * 0.99, snowMat, 6, false, 0, -sgn * chaletPitch);
      // Carved eaves fascia board & translucent hanging icicles
      const eaveU = chaletCenterU + sgn * (halfDepthRoof - 0.18);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, chaletCenterR, chaletEaveY - 0.1, eaveU, chaletRoofW + 0.1, 0.32, 0.16, carvedTrimMat, 4, true);
      for (let ic = 0; ic < 12; ic++) {
        const icR = chaletCenterR - 10.2 + ic * 1.85;
        const icH = 0.34 + ((ic * 13) % 5) * 0.12;
        const icMesh = new THREE.Mesh(regGeo(new THREE.ConeGeometry(0.055, icH, 5)), icicleGlassMat);
        icMesh.rotation.x = Math.PI;
        icMesh.position.set(icR, chaletEaveY - 0.22 - icH * 0.45, -eaveU);
        chaletRoot.add(icMesh);
      }
      // Exterior eave support purlins & diagonal timber knee braces
      for (const rBr of [-9.2, -5.0, -1.0, 3.0, 7.2]) {
        registerStaticBox(
          chaletBake,
          chaletCasters,
          chaletOccs,
          rBr,
          wallTopY - 0.65,
          chaletCenterU + sgn * (chaletD * 0.5 + 0.72),
          0.22,
          0.24,
          1.65,
          carvedTrimMat,
          3,
          true,
          0,
          sgn * 0.65
        );
      }
    }

    // Gap-free overlapping attic gable end walls (eliminates moonlight leak gaps under chalet roof!)
    const gableSteps = 7;
    for (let gi = 0; gi < gableSteps; gi++) {
      const f = (gi + 0.5) / gableSteps;
      const gY = THREE.MathUtils.lerp(wallTopY - 0.1, chaletRidgeY - 0.1, f);
      const gSpan = Math.max(1.2, chaletD * (1 - f) + 0.95);
      const gH = (chaletRidgeY - wallTopY) / gableSteps + 0.28;
      for (const rEnd of [CHALET_R_MIN, CHALET_R_MAX]) {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, rEnd, gY, chaletCenterU, 0.46, gH, gSpan, logWallMat, 5, true);
      }
    }
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, chaletCenterR, chaletRidgeY + 0.1, chaletCenterU, chaletRoofW + 0.8, 0.54, 0.54, darkTimberMat, 4, true);

    // Interior A-frame timber roof trusses + dimmed 33% brass antler/wheel chandeliers + shadowed ConeLights!
    for (const rTruss of [-6.5, -1.0, 4.5]) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, rTruss, wallTopY - 0.12, chaletCenterU, 0.34, 0.38, chaletD - 0.5, darkTimberMat, 4, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, rTruss, (wallTopY + chaletRidgeY) * 0.5, chaletCenterU, 0.28, chaletRidgeY - wallTopY, 0.28, darkTimberMat, 4, true);
      for (const sgn of [-1, 1] as const) {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, rTruss, wallTopY + 1.35, chaletCenterU + sgn * 2.2, 0.22, 0.24, 3.2, carvedTrimMat, 3, true, 0, sgn * 0.72);
      }
      // Wrought-iron wheel chandelier with 4 small dim amber globes (33% brightness!)
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, rTruss, wallTopY - 0.62, chaletCenterU, 0.08, 1.0, 0.08, forgedIronMat, 2, false);
      const ringGeo = regGeo(new THREE.TorusGeometry(0.62, 0.05, 6, 16));
      ringGeo.rotateX(Math.PI / 2);
      const ring = new THREE.Mesh(ringGeo, forgedIronMat);
      ring.position.set(rTruss, wallTopY - 1.14, -chaletCenterU);
      chaletRoot.add(ring);
      for (let gi = 0; gi < 4; gi++) {
        const a = (gi * Math.PI) / 2;
        const gMesh = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.11, 7, 5)), warmLampMat);
        gMesh.position.set(rTruss + Math.cos(a) * 0.62, wallTopY - 1.06, -(chaletCenterU + Math.sin(a) * 0.62));
        chaletRoot.add(gMesh);
      }
      // 33% pooled fill light (perspective shadow cone baked below after all interior furniture is registered!)
      pushLineLight(rTruss, wallTopY - 1.35, chaletCenterU, 0xffcc82, 4.1, 18, 1.4, rTruss * 0.7, undefined, true);
    }

    // --- 4D. Monumental Fieldstone Fireplace, Detailed Transparent Flames & GPU Particle Fire ---
    const fpU = CHALET_WALL_NORTH_U - 1.05;
    const fpR = CHALET_DOOR_R_CENTER;
    // Stone hearth plinth, blackened fireback, cheek piers, arched keystone, timber mantel & corbelled chimney stack
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 0.14, fpU - 0.34, 4.6, 0.28, 1.95, fieldStoneMat, 4, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 1.15, fpU + 0.46, 2.2, 2.1, 0.28, sootStoneMat, 4, true);
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR + sgn * 1.42, chaletFloorY + 1.15, fpU, 1.08, 2.3, 1.38, fieldStoneMat, 4, true);
    }
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 2.16, fpU - 0.48, 0.56, 0.48, 0.56, fieldStoneMat, 3, true); // Keystone
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 2.48, fpU - 0.08, 4.35, 0.34, 1.62, darkTimberMat, 4, true); // Heavy carved mantel
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 5.8, fpU + 0.1, 2.95, 6.6, 1.38, fieldStoneMat, 5, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletRidgeY + 1.4, fpU + 0.1, 2.15, 2.8, 1.28, fieldStoneMat, 5, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletRidgeY + 2.86, fpU + 0.1, 2.48, 0.24, 1.56, fieldStoneMat, 4, true); // Stone chimney cap
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletRidgeY + 3.02, fpU + 0.1, 2.32, 0.12, 1.42, snowMat, 4, false);

    // Forged iron log grate, twin ornate andirons, glowing ember bed & stacked charred firewood logs
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 0.3, fpU - 0.02, 1.58, 0.08, 0.72, emberBedMat, 2, false);
    for (const sgn of [-1, 1] as const) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR + sgn * 0.68, chaletFloorY + 0.48, fpU - 0.34, 0.1, 0.48, 0.1, forgedIronMat, 2, false);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR + sgn * 0.68, chaletFloorY + 0.36, fpU - 0.04, 0.08, 0.08, 0.62, forgedIronMat, 2, false);
    }
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 0.43, fpU - 0.04, 1.38, 0.18, 0.22, charredLogMat, 2, false, 0.08, 0, 0.15);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR - 0.18, chaletFloorY + 0.56, fpU + 0.02, 1.05, 0.19, 0.21, charredLogMat, 2, false, 0.24, 0.12, 0.32);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR + 0.2, chaletFloorY + 0.57, fpU - 0.08, 1.02, 0.18, 0.2, charredLogMat, 2, false, -0.22, -0.1, -0.28);

    // Stacked firewood pile & forged iron fireplace tools beside the hearth
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const logMesh = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.08, 0.085, 0.72, 6)), logWallMat);
        logMesh.rotation.x = Math.PI / 2;
        logMesh.position.set(fpR - 2.38 + col * 0.17, chaletFloorY + 0.1 + row * 0.15, -(fpU - 0.05));
        chaletBake.add(logMesh);
      }
    }
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR + 2.25, chaletFloorY + 0.48, fpU - 0.22, 0.07, 0.96, 0.07, forgedIronMat, 2, false);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR + 2.25, chaletFloorY + 0.04, fpU - 0.22, 0.34, 0.08, 0.34, forgedIronMat, 2, false);

    // --- Detailed Transparent Layered Flickering Flames (Custom GLSL Shader) ---
    const flameMat = regMat(
      new THREE.ShaderMaterial({
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
        uniforms: {
          uTime: flameTimeUniform,
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false, // Contained inside chalet (culled at 285m with chaletRoot)
      })
    );
    const flameGroup = new THREE.Group();
    flameGroup.position.set(fpR, chaletFloorY + 0.42, -(fpU - 0.04));
    const flameSpecs: Array<{ x: number; z: number; w: number; h: number; rotY: number; phase: number }> = [
      { x: 0.0, z: 0.0, w: 0.72, h: 1.02, rotY: 0.08, phase: 0.0 },
      { x: 0.0, z: 0.02, w: 0.68, h: 0.96, rotY: Math.PI * 0.52, phase: 0.21 },
      { x: -0.32, z: 0.04, w: 0.52, h: 0.78, rotY: 0.42, phase: 0.43 },
      { x: -0.28, z: -0.03, w: 0.48, h: 0.72, rotY: -0.95, phase: 0.61 },
      { x: 0.34, z: -0.02, w: 0.54, h: 0.82, rotY: -0.36, phase: 0.77 },
      { x: 0.26, z: 0.05, w: 0.46, h: 0.68, rotY: 1.08, phase: 0.91 },
    ];
    for (const fs of flameSpecs) {
      const fGeo = regGeo(new THREE.PlaneGeometry(fs.w, fs.h, 4, 8));
      fGeo.translate(0, fs.h * 0.5, 0);
      const count = fGeo.attributes.position.count;
      const phases = new Float32Array(count);
      phases.fill(fs.phase);
      fGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
      const fMesh = new THREE.Mesh(fGeo, flameMat);
      fMesh.position.set(fs.x, 0, fs.z);
      fMesh.rotation.y = fs.rotY;
      fMesh.renderOrder = 3;
      flameGroup.add(fMesh);
    }
    chaletRoot.add(flameGroup);

    // --- GPU Particle Effect: Rising Fire Wisps, Glowing Embers/Sparks & Chimney Woodsmoke ---
    {
      const TOTAL_FIRE_PTS = 244; // 80 fire wisps + 76 embers + 24 hearth smoke + 64 chimney smoke
      const pPos = new Float32Array(TOTAL_FIRE_PTS * 3);
      const pVel = new Float32Array(TOTAL_FIRE_PTS * 3);
      const pMeta = new Float32Array(TOTAL_FIRE_PTS * 4);
      let idx = 0;
      const detRand = (n: number) => {
        const s = Math.sin(n * 127.1 + seed * 0.31) * 43758.5453;
        return s - Math.floor(s);
      };
      const pushPt = (
        x: number,
        y: number,
        z: number,
        vx: number,
        vy: number,
        vz: number,
        life: number,
        phase: number,
        size: number,
        kind: number
      ) => {
        pPos[idx * 3] = x;
        pPos[idx * 3 + 1] = y;
        pPos[idx * 3 + 2] = z;
        pVel[idx * 3] = vx;
        pVel[idx * 3 + 1] = vy;
        pVel[idx * 3 + 2] = vz;
        pMeta[idx * 4] = life;
        pMeta[idx * 4 + 1] = phase;
        pMeta[idx * 4 + 2] = size;
        pMeta[idx * 4 + 3] = kind;
        idx++;
      };

      const fBaseX = fpR;
      const fBaseY = chaletFloorY + 0.44;
      const fBaseZ = -(fpU - 0.04);

      // 80 buoyant flame wisps
      for (let i = 0; i < 80; i++) {
        const r1 = detRand(i * 5 + 1) - 0.5;
        const r2 = detRand(i * 5 + 2) - 0.5;
        pushPt(
          fBaseX + r1 * 0.95,
          fBaseY + detRand(i * 5 + 3) * 0.16,
          fBaseZ + r2 * 0.38,
          r1 * 0.14,
          0.62 + detRand(i * 5 + 4) * 0.55,
          r2 * 0.1,
          0.75 + detRand(i * 5 + 5) * 0.6,
          detRand(i * 7 + 9),
          0.32 + detRand(i * 3 + 2) * 0.24,
          0
        );
      }
      // 76 glowing sparks & rising embers
      for (let i = 0; i < 76; i++) {
        const r1 = detRand(i * 6 + 101) - 0.5;
        const r2 = detRand(i * 6 + 102) - 0.5;
        pushPt(
          fBaseX + r1 * 1.1,
          fBaseY + detRand(i * 6 + 103) * 0.22,
          fBaseZ + r2 * 0.42,
          r1 * 0.34,
          0.75 + detRand(i * 6 + 104) * 0.9,
          r2 * 0.24,
          1.15 + detRand(i * 6 + 105) * 1.35,
          detRand(i * 9 + 111),
          0.07 + detRand(i * 4 + 107) * 0.06,
          1
        );
      }
      // 24 translucent hearth flue smoke wisps
      for (let i = 0; i < 24; i++) {
        const r1 = detRand(i * 5 + 301) - 0.5;
        const r2 = detRand(i * 5 + 302) - 0.5;
        pushPt(
          fBaseX + r1 * 0.72,
          fBaseY + 0.65,
          fBaseZ + r2 * 0.26,
          r1 * 0.08,
          0.68 + detRand(i * 5 + 303) * 0.35,
          r2 * 0.06,
          1.35 + detRand(i * 5 + 304) * 0.7,
          detRand(i * 5 + 305),
          0.42 + detRand(i * 3 + 309) * 0.25,
          2
        );
      }
      // 64 drifting alpine chimney woodsmoke puffs rising above the snow-capped chimney
      const cTopX = fpR;
      const cTopY = chaletRidgeY + 3.05;
      const cTopZ = -(fpU + 0.1);
      for (let i = 0; i < 64; i++) {
        const r1 = detRand(i * 5 + 501) - 0.5;
        const r2 = detRand(i * 5 + 502) - 0.5;
        pushPt(
          cTopX + r1 * 0.48,
          cTopY,
          cTopZ + r2 * 0.38,
          0.45 + r1 * 0.22, // Drifts gently in alpine mountain breeze
          0.95 + detRand(i * 5 + 503) * 0.55,
          0.25 + r2 * 0.22,
          5.2 + detRand(i * 5 + 504) * 3.8,
          detRand(i * 5 + 505),
          0.85 + detRand(i * 3 + 509) * 0.65,
          3
        );
      }

      const firePtsGeo = regGeo(new THREE.BufferGeometry());
      firePtsGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
      firePtsGeo.setAttribute('aVel', new THREE.BufferAttribute(pVel, 3));
      firePtsGeo.setAttribute('aMeta', new THREE.BufferAttribute(pMeta, 4));

      const firePtsMat = regMat(
        new THREE.ShaderMaterial({
          vertexShader: FIRE_PARTICLE_VERT,
          fragmentShader: FIRE_PARTICLE_FRAG,
          uniforms: {
            uTime: fireParticleTimeUniform,
            uPointScale: fireParticleScaleUniform,
          },
          transparent: true,
          depthWrite: false,
          blending: THREE.NormalBlending,
        })
      );
      const firePoints = new THREE.Points(firePtsGeo, firePtsMat);
      firePoints.frustumCulled = false;
      firePoints.renderOrder = 4;
      chaletRoot.add(firePoints);
    }

    // Crossed vintage skis & brass alpine medallion mounted above the fireplace mantel
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 3.3, fpU - 0.72, 0.11, 2.25, 0.04, skiRedMat, 2, true, 0.92);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 3.3, fpU - 0.77, 0.11, 2.25, 0.04, skiGoldMat, 2, true, -0.92);
    const barom = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 12)), carTrimBrassMat);
    barom.rotation.x = Math.PI / 2;
    barom.position.set(fpR, chaletFloorY + 3.3, -(fpU - 0.82));
    chaletRoot.add(barom);

    // 33% dimmed warm flickering hearth firelight (shadowed fire ConeLightData baked below after furniture occluders!)
    pushLineLight(fpR, chaletFloorY + 1.25, fpU - 1.15, 0xff9438, 6.1, 18, 1.35, 0.4, 4.4, true);
    colliders.push(makeLineObbCollider(fpR, fpU - 0.1, 2.35, 1.0, chaletFloorY - 0.1, chaletFloorY + 4.0));

    // --- 4E. Properly Aligned Chalet Armchairs, Fireside Coffee Table, Dining Sets & Lodge Detail ---
    const addChaletArmchair = (cr: number, cu: number, yaw: number) => {
      // 4 sturdy square timber legs + perimeter seat rails
      for (const lx of [-0.36, 0.36]) {
        for (const lz of [-0.34, 0.34]) {
          placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, lx, 0.16, lz, 0.09, 0.32, 0.09, darkTimberMat, 2, true);
        }
      }
      // Side stretchers connecting front & rear legs
      for (const lx of [-0.36, 0.36]) {
        placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, lx, 0.14, 0.0, 0.07, 0.07, 0.64, darkTimberMat, 2, false);
      }
      // Solid timber seat frame + plush crimson seat cushion (proud above frame)
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.31, 0.0, 0.82, 0.09, 0.78, darkTimberMat, 3, true);
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.43, -0.02, 0.72, 0.16, 0.68, cushionCrimsonMat, 3, true);
      // Reclined wooden backrest stiles, top crest rail, slatted back & tufted crimson back cushion (local +Z = rear)
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.78, 0.35, 0.82, 0.74, 0.09, darkTimberMat, 3, true, 0.14);
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 1.15, 0.4, 0.88, 0.11, 0.12, carvedTrimMat, 3, true, 0.14);
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.76, 0.25, 0.68, 0.58, 0.14, cushionCrimsonMat, 3, true, 0.14);
      // Warm cream lumbar throw pillow nestled against backrest
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.59, 0.13, 0.42, 0.24, 0.12, carCreamMat, 2, false, 0.18);
      // Left & right timber armrests with vertical front support posts & side panels
      for (const lx of [-0.41, 0.41]) {
        placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, lx, 0.48, -0.32, 0.09, 0.34, 0.09, darkTimberMat, 2, true);
        placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, lx, 0.48, 0.02, 0.06, 0.24, 0.62, logWallMat, 2, false);
        placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, lx, 0.66, 0.03, 0.14, 0.08, 0.78, carvedTrimMat, 2, true);
      }
      colliders.push(makeLineObbCollider(cr, cu, 0.56, 0.56, chaletFloorY, chaletFloorY + 1.25));
    };

    const addChaletDiningChair = (cr: number, cu: number, yaw: number) => {
      for (const lx of [-0.21, 0.21]) {
        for (const lz of [-0.2, 0.2]) {
          placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, lx, 0.22, lz, 0.06, 0.44, 0.06, darkTimberMat, 2, true);
        }
      }
      // Wooden seat + thin crimson seat pad
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.45, 0.0, 0.5, 0.06, 0.48, deckPlankMat, 2, true);
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.5, 0.0, 0.42, 0.05, 0.4, cushionCrimsonMat, 2, false);
      // Tall alpine backrest stiles + carved top rail + center splat
      for (const lx of [-0.21, 0.21]) {
        placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, lx, 0.74, 0.21, 0.06, 0.56, 0.06, darkTimberMat, 2, true);
      }
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.99, 0.21, 0.48, 0.1, 0.06, carvedTrimMat, 2, true);
      placeRotatedBox(chaletBake, chaletCasters, chaletOccs, cr, chaletFloorY, cu, yaw, 0, 0.72, 0.21, 0.18, 0.44, 0.04, deckPlankMat, 2, true);
    };

    // Patterned Nordic woven hearth rug + two properly angled fireside wing armchairs + rustic coffee table!
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 0.015, fpU - 2.95, 5.2, 0.03, 3.2, hearthRugMat, 1, false);
    addChaletArmchair(fpR - 2.05, fpU - 3.65, -0.46);
    addChaletArmchair(fpR + 2.05, fpU - 3.65, 0.46);

    // Low rustic timber coffee table centered on the hearth rug between the armchairs
    const ctU = fpU - 3.15;
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 0.46, ctU, 1.38, 0.09, 0.76, floorOakMat, 3, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR, chaletFloorY + 0.16, ctU, 1.18, 0.05, 0.58, darkTimberMat, 3, false);
    for (const sx of [-0.56, 0.56]) {
      for (const sz of [-0.28, 0.28]) {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR + sx, chaletFloorY + 0.22, ctU + sz, 0.09, 0.44, 0.09, darkTimberMat, 2, true);
      }
    }
    // Copper kettle, two hot cocoa mugs & an open alpine guide book on the coffee table
    const kettle = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.18, 10)), carTrimBrassMat);
    kettle.position.set(fpR - 0.22, chaletFloorY + 0.59, -ctU);
    chaletBake.add(kettle);
    for (const mr of [0.16, 0.38]) {
      const cMug = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.048, 0.052, 0.12, 8)), carCreamMat);
      cMug.position.set(fpR + mr, chaletFloorY + 0.56, -(ctU + (mr > 0.25 ? 0.14 : -0.12)));
      chaletBake.add(cMug);
    }
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, fpR - 0.34, chaletFloorY + 0.52, ctU + 0.18, 0.34, 0.035, 0.24, skiBlueMat, 2, false, 0, 0, 0.24);
    colliders.push(makeLineObbCollider(fpR, ctU, 0.75, 0.44, chaletFloorY, chaletFloorY + 0.7));

    // Alpine Dining Tables with PROPER 2-legged timber benches, alpine end chairs, table runners & tableware (west side)
    for (const uTab of [chaletCenterU - 2.8, chaletCenterU + 2.2]) {
      const tr = -6.7;
      // Heavy plank tabletop, trestle legs & lower central stretcher beam
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, tr, chaletFloorY + 0.78, uTab, 2.45, 0.12, 1.15, darkTimberMat, 3, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, tr, chaletFloorY + 0.24, uTab, 1.88, 0.12, 0.14, darkTimberMat, 3, true);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, tr, chaletFloorY + 0.85, uTab, 2.28, 0.018, 0.36, cushionCrimsonMat, 2, false); // Woven table runner
      for (const sgn of [-1, 1] as const) {
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, tr + sgn * 0.95, chaletFloorY + 0.38, uTab, 0.18, 0.76, 0.88, darkTimberMat, 3, true);
        // Full 2-legged dining bench with stretcher rail on BOTH north & south sides of table!
        const bu = uTab + sgn * 0.94;
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, tr, chaletFloorY + 0.45, bu, 2.25, 0.09, 0.38, deckPlankMat, 3, true);
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, tr, chaletFloorY + 0.18, bu, 1.66, 0.07, 0.08, darkTimberMat, 2, false);
        for (const legSgn of [-1, 1] as const) {
          registerStaticBox(chaletBake, chaletCasters, chaletOccs, tr + legSgn * 0.86, chaletFloorY + 0.22, bu, 0.14, 0.44, 0.34, darkTimberMat, 2, true);
        }
      }
      // Two carved alpine timber dining chairs tucked cleanly at the east & west ends of each table
      addChaletDiningChair(tr - 1.52, uTab, -Math.PI / 2);
      addChaletDiningChair(tr + 1.52, uTab, Math.PI / 2);

      // Small brass table lantern + plates & pewter mugs resting on tabletop
      const tLamp = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.06, 0.08, 0.22, 6)), warmLampMat);
      tLamp.position.set(tr, chaletFloorY + 0.97, -uTab);
      chaletRoot.add(tLamp);
      for (const mr of [-0.62, 0.56]) {
        const mug = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.05, 0.055, 0.14, 6)), carTrimBrassMat);
        mug.position.set(tr + mr, chaletFloorY + 0.92, -(uTab + (mr > 0 ? 0.26 : -0.24)));
        chaletBake.add(mug);
        const plate = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.15, 0.13, 0.025, 10)), carCreamMat);
        plate.position.set(tr + mr * 0.85, chaletFloorY + 0.87, -(uTab + (mr > 0 ? -0.28 : 0.28)));
        chaletBake.add(plate);
      }
      colliders.push(makeLineObbCollider(tr, uTab, 1.78, 1.18, chaletFloorY, chaletFloorY + 1.1));
    }

    // Carved Below-Sill Alpine Bookshelf / Credenza along SW wall (sits cleanly beneath the 1.15m window sill!)
    const bsR = -8.2;
    const bsU = CHALET_WALL_SOUTH_U + 0.56;
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, bsR, chaletFloorY + 0.51, bsU, 2.35, 1.02, 0.52, darkTimberMat, 4, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, bsR, chaletFloorY + 1.05, bsU, 2.48, 0.08, 0.6, carvedTrimMat, 3, true);
    const bookMats = [skiRedMat, skiBlueMat, shutterGreenMat, skiGoldMat, carCrimsonMat];
    for (let sh = 0; sh < 2; sh++) {
      const sy = chaletFloorY + 0.22 + sh * 0.4;
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, bsR, sy, bsU + 0.04, 2.14, 0.05, 0.44, floorOakMat, 3, false);
      for (let bk = 0; bk < 10; bk++) {
        const br = bsR - 0.9 + bk * 0.2;
        const bh = 0.22 + ((bk * 7 + sh * 3) % 4) * 0.03;
        registerStaticBox(chaletBake, chaletCasters, chaletOccs, br, sy + 0.025 + bh * 0.5, bsU + 0.12, 0.11, bh, 0.24, bookMats[(bk + sh) % bookMats.length], 2, false);
      }
    }
    // Brass alpine ski trophy cup & folded crimson wool blanket atop the credenza
    const trophy = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.11, 0.06, 0.28, 8)), carTrimBrassMat);
    trophy.position.set(bsR + 0.52, chaletFloorY + 1.23, -bsU);
    chaletBake.add(trophy);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, bsR - 0.55, chaletFloorY + 1.15, bsU, 0.58, 0.12, 0.36, cushionCrimsonMat, 2, false);
    colliders.push(makeLineObbCollider(bsR, bsU, 1.25, 0.38, chaletFloorY, chaletFloorY + 1.25));

    // Ornate Carved Swiss Pendulum / Cuckoo Wall Clock mounted on West timber center pier (between windows)
    const clkR = CHALET_R_MIN + 0.34;
    const clkU = chaletCenterU;
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, clkR, chaletFloorY + 2.62, clkU, 0.24, 0.62, 0.46, darkTimberMat, 3, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, clkR + 0.02, chaletFloorY + 3.0, clkU - 0.14, 0.32, 0.08, 0.36, carvedTrimMat, 2, false, 0, -0.58);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, clkR + 0.02, chaletFloorY + 3.0, clkU + 0.14, 0.32, 0.08, 0.36, carvedTrimMat, 2, false, 0, 0.58);
    const dial = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.14, 0.14, 0.04, 12)), carCreamMat);
    dial.rotation.z = Math.PI / 2;
    dial.position.set(clkR + 0.13, chaletFloorY + 2.66, -clkU);
    chaletBake.add(dial);
    // Brass pendulum rod & bob hanging below clock case
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, clkR + 0.04, chaletFloorY + 2.08, clkU, 0.03, 0.5, 0.03, carTrimBrassMat, 2, false);
    const bob = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 10)), carTrimBrassMat);
    bob.rotation.z = Math.PI / 2;
    bob.position.set(clkR + 0.05, chaletFloorY + 1.82, -clkU);
    chaletBake.add(bob);

    // Warm 33% dim brass wall sconces mounted strictly on solid timber wall piers (never over windows!)
    for (const [sr, su] of [
      [CHALET_DOOR_R_CENTER - 2.05, CHALET_WALL_SOUTH_U + 0.34],
      [CHALET_DOOR_R_CENTER + 2.05, CHALET_WALL_SOUTH_U + 0.34],
      [CHALET_R_MIN + 0.34, CHALET_WALL_NORTH_U - 0.6],
      [CHALET_R_MAX - 0.34, CHALET_WALL_NORTH_U - 0.6],
    ]) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, sr, chaletFloorY + 2.35, su, 0.12, 0.28, 0.12, carTrimBrassMat, 2, false);
      const scGlobe = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.09, 7, 5)), warmLampMat);
      scGlobe.position.set(sr, chaletFloorY + 2.52, -su);
      chaletRoot.add(scGlobe);
    }

    // East Alpine Ski-Lodge Bar Counter, Brass Footrail, Detailed Barstools & Bottle Back-Shelf
    const barR = 5.4;
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, barR, chaletFloorY + 0.56, chaletCenterU + 0.4, 0.96, 1.12, 5.5, darkTimberMat, 4, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, barR - 0.05, chaletFloorY + 1.16, chaletCenterU + 0.4, 1.16, 0.1, 5.7, floorOakMat, 4, true);
    // Decorative timber front molding panels on bar face
    for (let pi = 0; pi < 3; pi++) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, barR - 0.49, chaletFloorY + 0.58, chaletCenterU - 1.3 + pi * 1.7, 0.06, 0.72, 1.35, carvedTrimMat, 3, false);
    }
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, barR - 0.62, chaletFloorY + 0.18, chaletCenterU + 0.4, 0.06, 0.06, 5.2, carTrimBrassMat, 2, false);
    // Brass cocktail shaker & mugs resting on the bar counter
    const shaker = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.045, 0.06, 0.24, 8)), carTrimBrassMat);
    shaker.position.set(barR - 0.15, chaletFloorY + 1.33, -(chaletCenterU + 0.9));
    chaletBake.add(shaker);
    for (const bm of [-0.9, 0.1, 1.6]) {
      const bmug = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.048, 0.052, 0.13, 6)), carCreamMat);
      bmug.position.set(barR - 0.22, chaletFloorY + 1.28, -(chaletCenterU + bm));
      chaletBake.add(bmug);
    }
    // 4 detailed timber barstools with 4 legs, brass footrest ring & crimson cushioned seats
    for (let si = 0; si < 4; si++) {
      const su = chaletCenterU - 1.55 + si * 1.3;
      const sx0 = barR - 1.08;
      for (const lx of [-0.14, 0.14]) {
        for (const lz of [-0.14, 0.14]) {
          registerStaticBox(chaletBake, chaletCasters, chaletOccs, sx0 + lx, chaletFloorY + 0.36, su + lz, 0.06, 0.72, 0.06, darkTimberMat, 2, true);
        }
      }
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, sx0, chaletFloorY + 0.24, su, 0.32, 0.04, 0.32, carTrimBrassMat, 2, false);
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, sx0, chaletFloorY + 0.75, su, 0.42, 0.09, 0.42, cushionCrimsonMat, 2, true);
    }
    // Back-bar wooden bottle display shelves against east wall
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, CHALET_R_MAX - 0.46, chaletFloorY + 1.55, chaletCenterU + 0.4, 0.42, 0.08, 4.4, carvedTrimMat, 3, true);
    registerStaticBox(chaletBake, chaletCasters, chaletOccs, CHALET_R_MAX - 0.46, chaletFloorY + 2.15, chaletCenterU + 0.4, 0.42, 0.08, 4.4, carvedTrimMat, 3, true);
    for (let bi = 0; bi < 8; bi++) {
      const bu = chaletCenterU - 1.35 + bi * 0.5;
      const bMat = bi % 2 === 0 ? bottleGreenMat : bottleAmberMat;
      const bot = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.045, 0.055, 0.32, 6)), bMat);
      bot.position.set(CHALET_R_MAX - 0.46, chaletFloorY + 1.75, -bu);
      chaletBake.add(bot);
    }
    colliders.push(makeLineObbCollider(barR - 0.25, chaletCenterU + 0.4, 0.98, 2.9, chaletFloorY, chaletFloorY + 1.5));

    // Framed vintage Metropolis Alpine posters mounted on solid North log wall flanking the fieldstone fireplace
    for (const [pR, pMat] of [
      [fpR - 2.76, posterMatA],
      [fpR + 2.76, posterMatB],
    ] as const) {
      registerStaticBox(chaletBake, chaletCasters, chaletOccs, pR, chaletFloorY + 2.25, CHALET_WALL_NORTH_U - 0.26, 1.04, 1.48, 0.06, darkTimberMat, 3, false);
      const posterMesh = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(0.92, 1.36)), pMat);
      posterMesh.position.set(pR, chaletFloorY + 2.25, -(CHALET_WALL_NORTH_U - 0.30));
      chaletRoot.add(posterMesh);
    }

    // Chalet Entrance Sign above the front double doors
    const chaletSignMat = mats.createUnionSignMaterial(
      'NORDIC RIDGE SKI CHALET',
      `ELEV. ${elevFeet} FT · METROPOLIS ALPINE`
    );
    const chaletSign = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(6.2, 1.18)), chaletSignMat);
    chaletSign.position.set(CHALET_DOOR_R_CENTER, chaletFloorY + 3.88, -(CHALET_WALL_SOUTH_U - 0.34));
    chaletRoot.add(chaletSign);

    // Outdoor Veranda & Upper Station warm brass lanterns (33% dim brightness + shadowed overhead floodlights!)
    for (const [lr, lu] of [
      [-6.8, UPPER_U + 3.0],
      [6.8, UPPER_U + 3.0],
      [-5.2, UPPER_U + 11.4],
      [3.2, UPPER_U + 11.4],
      [12.8, UPPER_U + 1.2],
      [12.8, UPPER_U + 9.2],
    ]) {
      addHangingLantern(chaletRoot, chaletBake, chaletCasters, chaletOccs, lr, chaletDeckY + 3.35, lu, 0.72);
      pushLineLight(lr, chaletDeckY + 3.15, lu, 0xffd088, 2.4, 17, 1.35, lr * 0.4 + lu * 0.1, undefined, true);
    }
    // Snow-laden alpine evergreens clinging to the mountain flanks around the Ski Chalet (conical shadow casters!)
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
      addPineTree(chaletBake, chaletCasters, chaletOccs, tr, tGround, tu, sc);
    }

    // Bake all Chalet & Upper Station shadowed ConeLightData AFTER every wall, truss, fireplace,
    // armchair, table, bench, barstool, railing, and pine tree is registered in chaletOccs!
    for (const rTruss of [-6.5, -1.0, 4.5]) {
      addShadowedConeLight(chaletOccs, rTruss, wallTopY - 1.25, chaletCenterU, 0, -1, 0, 44, 72, 13.5, 0xffca7c, 0.42, 0.6);
    }
    hearthConeLight = addShadowedConeLight(
      chaletOccs,
      fpR,
      chaletFloorY + 1.15,
      fpU - 0.55,
      0,
      -0.18,
      -1.0,
      46,
      78,
      14.5,
      0xff9234,
      0.62,
      0.55
    );
    // Overhead Upper Station spotlights mounted ABOVE the spinning bullwheel (upperCableY + 1.42)
    // with includeDynamicVehicles=true so rotating spoked-wheel & moving cable car shadows sweep across cars and deck!
    addOverheadStationFloodlight(chaletRoot, chaletBake, chaletOccs, -2.8, upperCableY + 1.42, UPPER_U + 3.4, 0.26, -1.0, -0.24, 0.64);
    addOverheadStationFloodlight(chaletRoot, chaletBake, chaletOccs, 2.8, upperCableY + 1.42, UPPER_U - 2.6, -0.26, -1.0, 0.22, 0.64);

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
      chaletShadowMesh = new THREE.Mesh(chaletShadowGeo, shadowPlaceholderMat);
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
  // 5. TEN DETAILED DETACHABLE-GRIP SWINGING AERIAL CABLE CARS
  // =========================================================================
  const carOccluderTemplate = createCableCarOccluderTemplate();
  const cars: CableCarEntity[] = [];

  const gripBodyGeo = regGeo(new THREE.BoxGeometry(0.46, 0.3, 0.96));
  const gripJawGeo = regGeo(new THREE.BoxGeometry(0.26, 0.24, 0.32));
  const rollerGeo = regGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 8));
  rollerGeo.rotateZ(Math.PI / 2);
  const hangerArmVertGeo = regGeo(new THREE.BoxGeometry(0.14, HANGER_LEN + 0.12, 0.18));
  const hangerStrutGeo = regGeo(new THREE.BoxGeometry(0.09, 0.82, 0.1));
  const hangerBraceGeo = regGeo(new THREE.BoxGeometry(0.18, 0.16, 1.05));
  const damperCylGeo = regGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.44, 8));
  const floorGeo = regGeo(new THREE.BoxGeometry(CABIN_W, 0.12, CABIN_LEN));
  const roofGeo = regGeo(new THREE.BoxGeometry(CABIN_W + 0.08, 0.16, CABIN_LEN + 0.08));
  const roofCrownGeo = regGeo(new THREE.BoxGeometry(CABIN_W * 0.72, 0.12, CABIN_LEN * 0.78));
  const roofVentGeo = regGeo(new THREE.BoxGeometry(0.54, 0.1, 0.74));
  const wainscotEndGeo = regGeo(new THREE.BoxGeometry(CABIN_W, 0.96, 0.09));
  const wainscotLeftGeo = regGeo(new THREE.BoxGeometry(0.09, 0.96, CABIN_LEN));
  const wainscotRightSideGeo = regGeo(new THREE.BoxGeometry(0.09, 0.96, 0.62));
  const trimBandEndGeo = regGeo(new THREE.BoxGeometry(CABIN_W + 0.04, 0.07, 0.11));
  const trimBandLeftGeo = regGeo(new THREE.BoxGeometry(0.11, 0.07, CABIN_LEN + 0.04));
  const headerEndGeo = regGeo(new THREE.BoxGeometry(CABIN_W, 0.24, 0.1));
  const headerSideGeo = regGeo(new THREE.BoxGeometry(0.1, 0.24, CABIN_LEN));
  const cornerPostGeo = regGeo(new THREE.BoxGeometry(0.11, CABIN_H, 0.11));
  const midMullionGeo = regGeo(new THREE.BoxGeometry(0.06, 1.12, 0.06));
  const glassEndGeo = regGeo(new THREE.BoxGeometry(CABIN_W - 0.24, 1.06, 0.04));
  const glassLeftGeo = regGeo(new THREE.BoxGeometry(0.04, 1.06, CABIN_LEN - 0.24));
  const glassRightSideGeo = regGeo(new THREE.BoxGeometry(0.04, 1.06, 0.52));
  const doorPanelLowerGeo = regGeo(new THREE.BoxGeometry(0.07, 0.96, 0.68));
  const doorPanelGlassGeo = regGeo(new THREE.BoxGeometry(0.04, 1.02, 0.6));
  const doorPanelTopGeo = regGeo(new THREE.BoxGeometry(0.07, 0.18, 0.68));
  const benchSeatGeo = regGeo(new THREE.BoxGeometry(0.46, 0.08, CABIN_LEN - 0.36));
  const benchBackGeo = regGeo(new THREE.BoxGeometry(0.07, 0.38, CABIN_LEN - 0.38));
  const grabRailGeo = regGeo(new THREE.CylinderGeometry(0.022, 0.022, CABIN_LEN - 0.3, 6));
  grabRailGeo.rotateX(Math.PI / 2);
  const handStrapGeo = regGeo(new THREE.BoxGeometry(0.03, 0.22, 0.06));
  const cabinLampGeo = regGeo(new THREE.SphereGeometry(0.11, 8, 6));
  const plaqueGeo = regGeo(new THREE.PlaneGeometry(0.46, 0.3));

  for (let ci = 0; ci < NUM_CARS; ci++) {
    const pivotGroup = new THREE.Group();
    const swingGroup = new THREE.Group();
    const cabinGroup = new THREE.Group();
    cabinGroup.position.set(0, -CAR_DROP, 0);

    // Overhead detachable grip carriage with spring clamp jaws & 4 guide rollers
    const grip = new THREE.Mesh(gripBodyGeo, pylonSteelMat);
    grip.position.set(0, 0.16, 0);
    pivotGroup.add(grip);
    const jaw = new THREE.Mesh(gripJawGeo, carTrimBrassMat);
    jaw.position.set(0, 0.01, 0);
    pivotGroup.add(jaw);
    for (const rz of [-0.34, 0.34]) {
      const roller = new THREE.Mesh(rollerGeo, bullwheelSteelMat);
      roller.position.set(0, 0.05, rz);
      pivotGroup.add(roller);
    }

    // Swinging suspension hanger mast + hydraulic sway damper + diagonal roof yoke struts
    const mast = new THREE.Mesh(hangerArmVertGeo, pylonSteelMat);
    mast.position.set(0, -HANGER_LEN * 0.5, 0);
    swingGroup.add(mast);
    const damper = new THREE.Mesh(damperCylGeo, forgedIronMat);
    damper.position.set(0, -0.36, 0);
    swingGroup.add(damper);
    const brace = new THREE.Mesh(hangerBraceGeo, carTrimBrassMat);
    brace.position.set(0, -HANGER_LEN + 0.06, 0);
    swingGroup.add(brace);
    for (const sz of [-1, 1] as const) {
      const strut = new THREE.Mesh(hangerStrutGeo, pylonSteelMat);
      strut.position.set(0, -HANGER_LEN + 0.36, sz * 0.32);
      strut.rotation.x = sz * 0.68;
      swingGroup.add(strut);
    }

    // Detailed cabin shell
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
    const vent = new THREE.Mesh(roofVentGeo, pylonSteelMat);
    vent.position.set(0, CABIN_H + 0.17, 0);
    cabinGroup.add(vent);

    const plaqueMat = regMat(createCarNumberPlaqueMat(mats, ci + 1));

    // Front (-Z) and Rear (+Z) walls with brass beltline, center window mullion & car number plaques
    for (const sz of [-1, 1] as const) {
      const zPos = sz * (CABIN_HALF_LEN - 0.045);
      const wEnd = new THREE.Mesh(wainscotEndGeo, carCrimsonMat);
      wEnd.position.set(0, 0.54, zPos);
      cabinGroup.add(wEnd);
      const tEnd = new THREE.Mesh(trimBandEndGeo, carTrimBrassMat);
      tEnd.position.set(0, 1.02, zPos);
      cabinGroup.add(tEnd);
      const hEnd = new THREE.Mesh(headerEndGeo, carCreamMat);
      hEnd.position.set(0, CABIN_H - 0.22, zPos);
      cabinGroup.add(hEnd);
      const mEnd = new THREE.Mesh(midMullionGeo, carTrimBrassMat);
      mEnd.position.set(0, 1.56, zPos);
      cabinGroup.add(mEnd);
      const gEnd = new THREE.Mesh(glassEndGeo, carGlassMat);
      gEnd.position.set(0, 1.56, zPos);
      cabinGroup.add(gEnd);
      const plaque = new THREE.Mesh(plaqueGeo, plaqueMat);
      plaque.position.set(0, 0.64, sz * (CABIN_HALF_LEN + 0.015));
      if (sz < 0) plaque.rotation.y = Math.PI;
      cabinGroup.add(plaque);
    }

    // Left wall (-X, non-boarding side) with brass beltline, mullions & slatted alpine bench with backrest
    const wLeft = new THREE.Mesh(wainscotLeftGeo, carCrimsonMat);
    wLeft.position.set(-(CABIN_HALF_W - 0.045), 0.54, 0);
    cabinGroup.add(wLeft);
    const tLeft = new THREE.Mesh(trimBandLeftGeo, carTrimBrassMat);
    tLeft.position.set(-(CABIN_HALF_W - 0.045), 1.02, 0);
    cabinGroup.add(tLeft);
    const hLeft = new THREE.Mesh(headerSideGeo, carCreamMat);
    hLeft.position.set(-(CABIN_HALF_W - 0.045), CABIN_H - 0.22, 0);
    cabinGroup.add(hLeft);
    const mLeft = new THREE.Mesh(midMullionGeo, carTrimBrassMat);
    mLeft.position.set(-(CABIN_HALF_W - 0.045), 1.56, 0);
    cabinGroup.add(mLeft);
    const gLeft = new THREE.Mesh(glassLeftGeo, carGlassMat);
    gLeft.position.set(-(CABIN_HALF_W - 0.045), 1.56, 0);
    cabinGroup.add(gLeft);

    const bench = new THREE.Mesh(benchSeatGeo, deckPlankMat);
    bench.position.set(-(CABIN_HALF_W - 0.31), 0.52, 0);
    cabinGroup.add(bench);
    const benchBack = new THREE.Mesh(benchBackGeo, cushionCrimsonMat);
    benchBack.position.set(-(CABIN_HALF_W - 0.13), 0.78, 0);
    cabinGroup.add(benchBack);

    // Right wall (+X, boarding side) with wide biparting sliding doors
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

    // Corner brass Art Deco mullions
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const post = new THREE.Mesh(cornerPostGeo, carTrimBrassMat);
        post.position.set(sx * (CABIN_HALF_W - 0.05), CABIN_H * 0.5, sz * (CABIN_HALF_LEN - 0.05));
        cabinGroup.add(post);
      }
    }

    // Overhead brass grab rail + hanging leather hand straps + dim 33% ceiling sconce
    const rail = new THREE.Mesh(grabRailGeo, carTrimBrassMat);
    rail.position.set(-0.22, CABIN_H - 0.28, 0);
    cabinGroup.add(rail);
    for (const zs of [-0.65, 0.0, 0.65]) {
      const strap = new THREE.Mesh(handStrapGeo, darkTimberMat);
      strap.position.set(-0.22, CABIN_H - 0.42, zs);
      cabinGroup.add(strap);
    }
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
  // Runtime Update: Fog-Distance Culling, Bullwheels, Fire Shaders & Pendulum Physics
  // =========================================================================
  let nearRegionCached = false;
  let visibleCarsCount = 0;
  let visibleBullwheelsCount = 0;
  const _tmpQuat = new THREE.Quaternion();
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

    const coarseDx = px - -215.0;
    const coarseDz = pz - -7220.0;
    const nearRegion = visibleOnSurface && coarseDx * coarseDx + coarseDz * coarseDz < 680 * 680;
    nearRegionCached = nearRegion;
    group.visible = nearRegion;
    shadowVolumeGroup.visible = nearRegion;

    if (!nearRegion) {
      visibleCarsCount = 0;
      visibleBullwheelsCount = 0;
      return;
    }

    // Per-chunk standard fog-distance culling (<= 285m visual, <= 225m shadow)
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

    // Rotate overhead station bullwheels & drive flywheels, refreshing live world matrices for dynamic shadow volumes
    const wheelAngle = (elapsed * V_STATION) / R_WHEEL;
    visibleBullwheelsCount = 0;
    group.updateMatrixWorld(false);
    for (let i = 0; i < bullwheelEntries.length; i++) {
      const bw = bullwheelEntries[i];
      bw.group.rotation.y = wheelAngle;
      const bdx = bw.worldCenter.x - px;
      const bdz = bw.worldCenter.z - pz;
      const bwInShadowRange = bdx * bdx + bdz * bdz <= MAX_SHADOW_DIST_SQ;
      bw.visible = bwInShadowRange;
      if (bwInShadowRange) {
        bw.group.parent?.updateMatrixWorld(false);
        bw.group.updateMatrixWorld(true);
        bw.worldMat.copy(bw.group.matrixWorld);
        visibleBullwheelsCount++;
      }
    }
    for (let i = 0; i < flywheelMeshes.length; i++) {
      flywheelMeshes[i].rotation.x = elapsed * 4.2;
    }

    // Drive detailed transparent flame shader, GPU fire/smoke particles & subtle hearth cone flicker
    flameTimeUniform.value = elapsed;
    fireParticleTimeUniform.value = elapsed;
    fireParticleScaleUniform.value = typeof window !== 'undefined' ? Math.max(220, window.innerHeight * 0.45) : 360;
    if (hearthConeLight) {
      const flick =
        0.84 +
        0.11 * Math.sin(elapsed * 7.3) +
        0.07 * Math.sin(elapsed * 13.7 + 1.2) +
        0.04 * Math.cos(elapsed * 21.1);
      hearthConeLight.intensity = 0.62 * flick;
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

      const rawFwdX = tmpSample.fwdR * LINE_RX + tmpSample.fwdU * LINE_UX;
      const rawFwdZ = tmpSample.fwdR * LINE_RZ + tmpSample.fwdU * LINE_UZ;
      const hLen = Math.max(1e-5, Math.hypot(rawFwdX, rawFwdZ));
      const fwdX = rawFwdX / hLen;
      const fwdZ = rawFwdZ / hLen;
      const sideX = -fwdZ;
      const sideZ = fwdX;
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

      const L_EFF = 2.65;
      const targetPitchTorque =
        (-tmpSample.accel / L_EFF) * 1.35 + windLong * 0.42 + tmpSample.pylonBump * 0.75;
      const targetRollTorque = (tmpSample.centrifugal / L_EFF) * 0.85 + windLat * 0.78;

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

      const cdx = wp.x - px;
      const cdz = wp.z - pz;
      const carDistSq = cdx * cdx + cdz * cdz;
      const carInRange = carDistSq <= MAX_VISIBLE_DIST_SQ;

      car.pivotGroup.position.set(wp.x, tmpSample.y, wp.z);
      car.pivotGroup.rotation.set(0, yaw, 0);
      car.swingGroup.rotation.set(car.pitchRad, 0, car.rollRad);

      const slide = tmpSample.doorOpen * 0.58;
      car.doorLeft.position.z = -0.34 - slide;
      car.doorRight.position.z = 0.34 + slide;

      car.pivotGroup.visible = carInRange;
      car.visible = carInRange;

      if (carInRange) {
        car.pivotGroup.updateMatrixWorld(true);
        car.cabinGroup.matrixWorld.decompose(car.worldFloorPos, _tmpQuat, _tmpScale);
        car.occluderMat.copy(car.cabinGroup.matrixWorld);
        car.occluderWorldCenter
          .set(0, (CABIN_H + HANGER_LEN) * 0.45, 0)
          .applyMatrix4(car.cabinGroup.matrixWorld);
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

    // 1. Base Station Concourse, Entrance Ramp & Lit Footpath
    if (currentFootY < 8.0 && u >= -11.0 && u <= 8.5 && r >= -10.0 && r <= 44.0) {
      if (r >= 14.6 && r <= 43.0 && u >= -1.8 && u <= 3.4) {
        return 0.06;
      }
      if (r >= R_PLAT_OUTER && r <= 14.8 && u >= -1.8 && u <= 3.4) {
        const t = THREE.MathUtils.clamp((r - R_PLAT_OUTER) / 5.8, 0, 1);
        return THREE.MathUtils.lerp(BASE_DECK_Y, 0.06, t);
      }
      const rad = Math.hypot(r, u);
      const onCurve = u <= 0.1 && rad >= R_PLAT_INNER - 0.15 && rad <= R_PLAT_OUTER + 0.25;
      const onWings =
        u >= -0.1 &&
        u <= ST_STRAIGHT + 1.15 &&
        Math.abs(r) >= R_PLAT_INNER - 0.15 &&
        Math.abs(r) <= R_PLAT_OUTER + 0.25;
      if (onCurve || onWings) {
        return BASE_DECK_Y;
      }
      if (u >= -R_PLAT_INNER && u <= ST_STRAIGHT + 1.15 && Math.abs(r) < R_PLAT_INNER) {
        return BASE_DECK_Y - 0.24;
      }
    }

    // 2. Summit Ski Chalet, Panoramic Terrace & Upper Cable Car Station
    if (
      currentFootY > chaletDeckY - 12.0 &&
      u >= UPPER_U - 8.5 &&
      u <= CHALET_WALL_NORTH_U + 2.0 &&
      r >= -13.5 &&
      r <= 14.5
    ) {
      if (
        u >= CHALET_WALL_SOUTH_U - 0.2 &&
        u <= CHALET_WALL_NORTH_U + 0.2 &&
        r >= CHALET_R_MIN - 0.2 &&
        r <= CHALET_R_MAX + 0.2
      ) {
        return chaletDeckY + CHALET_FLOOR_OFFSET;
      }
      if (u >= CHALET_VERANDA_U0 - 0.6 && u <= CHALET_WALL_SOUTH_U + 0.2 && r >= -12.4 && r <= 14.0) {
        return chaletDeckY;
      }
      if (u >= UPPER_U - 3.7 && u <= UPPER_U + 13.7 && r >= 8.3 && r <= 14.0) {
        return chaletDeckY;
      }
      const du = u - UPPER_U;
      const rad = Math.hypot(r, du);
      const onCurve = du >= -0.1 && rad >= R_PLAT_INNER - 0.15 && rad <= R_PLAT_OUTER + 0.35;
      const onWings =
        du <= 0.1 &&
        du >= -(ST_STRAIGHT + 1.15) &&
        Math.abs(r) >= R_PLAT_INNER - 0.15 &&
        Math.abs(r) <= R_PLAT_OUTER + 0.35;
      if (onCurve || onWings) {
        return chaletDeckY;
      }
      if (du <= R_PLAT_INNER && du >= -(ST_STRAIGHT + 1.15) && Math.abs(r) < R_PLAT_INNER) {
        return chaletDeckY - 0.24;
      }
    }

    return null;
  };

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
    if (
      y > chaletDeckY - 10.0 &&
      u >= UPPER_U - 10.0 &&
      u <= CHALET_WALL_NORTH_U + 4.0 &&
      r >= -15.0 &&
      r <= 16.0
    ) {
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
    if (!group.visible || (visibleCarsCount === 0 && visibleBullwheelsCount === 0)) return ptr;
    for (let i = 0; i < bullwheelEntries.length; i++) {
      const bw = bullwheelEntries[i];
      if (!bw.visible) continue;
      const c = bw.worldCenter;
      if (!sphereIntersectsCone(c.x, c.y, c.z, R_WHEEL + 0.85, cone)) continue;
      const buf = getBuffer(ptr + bullwheelOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        bullwheelOccluderTemplate,
        bw.worldMat,
        cone.origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (!car.visible) continue;
      const c = car.occluderWorldCenter;
      if (!sphereIntersectsCone(c.x, c.y, c.z, 3.6, cone)) continue;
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
    if (!group.visible || (visibleCarsCount === 0 && visibleBullwheelsCount === 0)) return ptr;
    for (let i = 0; i < bullwheelEntries.length; i++) {
      const bw = bullwheelEntries[i];
      if (!bw.visible) continue;
      const dx = bw.worldCenter.x - cameraPos.x;
      const dz = bw.worldCenter.z - cameraPos.z;
      if (dx * dx + dz * dz > MAX_SHADOW_DIST_SQ) continue;
      const buf = getBuffer(ptr + bullwheelOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudeTemplateIntoBuffer(
        bullwheelOccluderTemplate,
        bw.worldMat,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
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
    coneLights,
    surfaceOccluders,
    rainShelters,
    chaletDeckY,
    update,
    isNearRegion: () => nearRegionCached,
    hasVisibleCars: () => visibleCarsCount > 0 || visibleBullwheelsCount > 0,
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
