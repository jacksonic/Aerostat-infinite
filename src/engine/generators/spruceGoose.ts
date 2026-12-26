import * as THREE from 'three';
import { CollisionBox, ConeLightData, HotelFloorSlab, HotelStairFlight } from '../../types/world';
import { MaterialLibrary } from '../materials';
import { RainShelterObb } from '../rainSystem';
import {
  OccluderTemplate,
  ShadowBufferAllocator,
  UNIT_BOX_OCCLUDER,
  appendBoxToRaw,
  buildOccluderTemplate,
  extrudePerspectiveIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  HARBOR_PIER_DECK_Y,
  SPRUCE_GOOSE_FINGER_MIN_X,
  SPRUCE_GOOSE_GATE_MAX_Z,
  SPRUCE_GOOSE_GATE_MIN_Z,
  SPRUCE_GOOSE_PIER_BX,
} from './harborPiers';
import { GRID_STEP, WATERFRONT_BZ, bakeGroupToParts } from './shared';
import { WATER_LEVEL_Y } from './titanic';

// ============================================================================
// HUGHES H-4 HERCULES ("SPRUCE GOOSE") — FULL-SCALE FLYING BOAT
// True historical dimensions:
//   Wingspan: 97.54 m (320 ft 11 in)
//   Length:   66.65 m (218 ft 8 in)
//   Height:   24.18 m (79 ft 4 in) tail fin above keel
//   Engines:  8 x Pratt & Whitney R-4360 Wasp Major radial engines (4 per wing)
//   Cycle:    Exact 5-minute (300 s) automated schedule from Pier 58 (bx = 2)
// ============================================================================

export const SPRUCE_GOOSE_CYCLE_DURATION = 300.0; // Exact 5 minutes (seconds)
export const SPRUCE_GOOSE_WINGSPAN = 97.54;
export const SPRUCE_GOOSE_LENGTH = 66.65;
export const SPRUCE_GOOSE_TAIL_HEIGHT = 24.18;

// Pier 58 world anchor (bx = 2, bz = 1 -> cx = 140, cz = 70)
const PIER_WORLD_X = SPRUCE_GOOSE_PIER_BX * GRID_STEP; // 140.0
const PIER_WORLD_Z = WATERFRONT_BZ * GRID_STEP; // 70.0
export const SPRUCE_GOOSE_DOCK_X = PIER_WORLD_X; // 140.0
export const SPRUCE_GOOSE_DOCK_Z = 262.0; // Nose at z=228.7 (clear of pierhead z=227), wings at z=255 (clear of bx=1,3 ships)
export const SPRUCE_GOOSE_DOCK_Y = WATER_LEVEL_Y; // -2.2
export const SPRUCE_GOOSE_DOCK_YAW = Math.PI; // Facing North (-Z) directly toward Pier 58

// Boarding gate world coordinates on Pier 58's starboard finger dock
export const SPRUCE_GOOSE_GATE_WORLD_X = PIER_WORLD_X + SPRUCE_GOOSE_FINGER_MIN_X; // 144.3
export const SPRUCE_GOOSE_GATE_WORLD_MIN_Z = PIER_WORLD_Z + SPRUCE_GOOSE_GATE_MIN_Z; // 240.3
export const SPRUCE_GOOSE_GATE_WORLD_MAX_Z = PIER_WORLD_Z + SPRUCE_GOOSE_GATE_MAX_Z; // 244.1
const BOARDING_DOOR_LOCAL_Z = 19.8; // Maps to world Z = 262.0 - 19.8 = 242.2 (center of Pier 58 gate!)
const BOARDING_DOOR_LOCAL_X = -3.72; // Starboard flank -> world X = 140.0 + 3.72 = 143.72 (0.58 m gap bridged by gangway)
const CARGO_DECK_LOCAL_Y = 2.55; // World Y = -2.2 + 2.55 = +0.35 m (nearly flush with pier deck 0.24 m)
const FLIGHT_DECK_LOCAL_Y = 5.45; // Upper cockpit & flight engineer deck

const PLAYER_EYE_HEIGHT = 1.72;
const PLAYER_RADIUS = 0.42;

// Schedule timestamps within the 300-second (5-minute) loop
const T_DOCKED_END = 110.0; // 0..110s: Moored at Pier 58, boarding open
const T_POWERUP_END = 126.0; // 110..126s: Door closes, 8 radial engines start in staggered pairs
const T_PULLBACK_END = 142.0; // 126..142s: Reversible-pitch props back aircraft cleanly out of berth
const T_TURN_END = 156.0; // 142..156s: Swing onto East-Southeast harbor takeoff heading
const T_TAKEOFF_END = 174.0; // 156..174s: Full-power takeoff run across harbor & liftoff
const T_CIRCUIT_END = 260.0; // 174..260s: Scenic flight circuit around Metropolis & Ocean Colossus
const T_LANDING_END = 276.0; // 260..276s: Harbor water landing & rollout
// 276..300s: Taxi back into Pier 58 berth, shut down engines, reopen boarding gangway

export type SpruceGoosePhase =
  | 'DOCKED'
  | 'POWER_UP'
  | 'PULL_BACK'
  | 'TAXI_TURN'
  | 'TAKEOFF_RUN'
  | 'FLIGHT_CIRCUIT'
  | 'LANDING_ROLLOUT'
  | 'TAXI_TO_PIER';

export interface SpruceGooseStatus {
  phase: SpruceGoosePhase;
  phaseLabel: string;
  secondsToDeparture: number;
  isBoardable: boolean;
  doorOpen: number;
  engineRpm: number; // 0..1
  powerLoad: number; // 0..1
  waterSplash: number; // 0..1
  speedMps: number;
  altitudeM: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  yaw: number;
  pitch: number;
  roll: number;
}

export interface SpruceGooseRideUpdate {
  zoneLabel: string;
  exitedToPier: boolean;
  exitWorldPos: THREE.Vector3;
}

export interface SpruceGooseSystem {
  group: THREE.Group;
  shadowGroup: THREE.Group;
  update: (
    elapsed: number,
    delta: number,
    playerPos: THREE.Vector3,
    playerAboard: boolean,
    shadowVolumesOn: boolean
  ) => SpruceGooseStatus;
  getStatus: () => SpruceGooseStatus;
  isBoardable: () => boolean;
  canWalkBoardFromPier: (wx: number, footY: number, wz: number) => boolean;
  isNearPierBoardingPrompt: (wx: number, footY: number, wz: number) => boolean;
  worldToLocalFoot: (wx: number, footY: number, wz: number, out: THREE.Vector3) => void;
  getDefaultBoardingLocalPos: (out: THREE.Vector3) => void;
  getPierDisembarkWorldPos: (out: THREE.Vector3) => void;
  resolvePierGateCollision: (
    x: number,
    footY: number,
    z: number,
    radius: number,
    out: THREE.Vector3
  ) => boolean;
  resolveAboardMovement: (
    localFootPos: THREE.Vector3,
    worldVx: number,
    worldVz: number,
    delta: number,
    outEyeWorld: THREE.Vector3
  ) => SpruceGooseRideUpdate;
  computeEyeWorld: (
    localFootPos: THREE.Vector3,
    bobX: number,
    bobY: number,
    outEyeWorld: THREE.Vector3
  ) => void;
  getTiltQuaternion: (out: THREE.Quaternion) => void;
  getYaw: () => number;
  getRainShelterObb: (out: RainShelterObb) => boolean;
  appendSearchlights: (out: ConeLightData[]) => void;
  appendInteriorLights: (out: ConeLightData[]) => void;
  appendInteriorShadowOccluders: (
    cone: ConeLightData,
    extrudeDist: number,
    bias: number,
    getBuffer: ShadowBufferAllocator,
    ptr: number
  ) => number;
  getWorldPosition: (out: THREE.Vector3) => void;
  setRenderEnabled: (enabled: boolean) => void;
  dispose: () => void;
}

// ============================================================================
// GEOMETRY & OCCLUDER HELPERS (strictly watertight CCW outward)
// ============================================================================

function appendMatrixBoxToRaw(
  positions: number[],
  indices: number[],
  w: number,
  h: number,
  d: number,
  mat: THREE.Matrix4
): void {
  const base = positions.length / 3;
  const hx = w * 0.5;
  const hy = h * 0.5;
  const hz = d * 0.5;
  const corners: [number, number, number][] = [
    [-hx, -hy, -hz],
    [hx, -hy, -hz],
    [hx, hy, -hz],
    [-hx, hy, -hz],
    [-hx, -hy, hz],
    [hx, -hy, hz],
    [hx, hy, hz],
    [-hx, hy, hz],
  ];
  const v = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    v.set(corners[i][0], corners[i][1], corners[i][2]).applyMatrix4(mat);
    positions.push(v.x, v.y, v.z);
  }
  const faces = [
    [0, 3, 2, 1], // -Z back
    [4, 5, 6, 7], // +Z front
    [0, 4, 7, 3], // -X left
    [1, 2, 6, 5], // +X right
    [3, 7, 6, 2], // +Y top
    [0, 1, 5, 4], // -Y bottom
  ];
  for (let f = 0; f < 6; f++) {
    const [a, b, c, dd] = faces[f];
    indices.push(base + a, base + b, base + c, base + a, base + c, base + dd);
  }
}

/**
 * Watertight lofted airfoil wing / stabilizer half-span along +X (mirror for -X).
 * Stations increase monotonically in x. Strictly outward CCW winding.
 */
interface WingStation {
  x: number;
  yCenter: number;
  zLead: number;
  zTrail: number;
  thickness: number;
}

function buildWatertightWingHalfGeometry(
  stations: WingStation[],
  side: 1 | -1
): THREE.BufferGeometry {
  // 8-point airfoil cross-section clockwise in (z, y) from leading edge over top to trailing edge and back underneath
  // Profile fractions: (tChord from lead=0..trail=1, yFrac in [-0.5..+0.5])
  const profile: Array<[number, number]> = [
    [0.0, 0.02], // leading nose
    [0.14, 0.42], // upper forward camber
    [0.36, 0.52], // upper crest
    [0.72, 0.3], // upper aft taper
    [1.0, 0.0], // trailing edge
    [0.72, -0.22], // lower aft
    [0.35, -0.44], // lower belly
    [0.12, -0.34], // lower forward
  ];
  const ringPts = profile.length;
  const cols = stations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const st = stations[i];
    const chord = st.zLead - st.zTrail;
    const xPos = st.x * side;
    for (let j = 0; j < ringPts; j++) {
      const [tc, yf] = profile[j];
      const z = st.zLead - tc * chord;
      const y = st.yCenter + yf * st.thickness;
      positions.push(xPos, y, z);
      uvs.push(st.x / 10.0, tc * 2.0);
    }
  }

  // Side quads — verified strictly CCW outward for both side = +1 and side = -1
  for (let i = 0; i < cols - 1; i++) {
    const baseA = i * ringPts;
    const baseB = (i + 1) * ringPts;
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      if (side > 0) {
        indices.push(a, c, b, a, d, c);
      } else {
        indices.push(a, b, c, a, c, d);
      }
    }
  }

  // Root cap (i = 0) & Tip cap (i = cols - 1) via fan around centroid
  const addCap = (stationIdx: number, outwardAlongX: number) => {
    const base = stationIdx * ringPts;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let k = 0; k < ringPts; k++) {
      cx += positions[(base + k) * 3];
      cy += positions[(base + k) * 3 + 1];
      cz += positions[(base + k) * 3 + 2];
    }
    const centerIdx = positions.length / 3;
    positions.push(cx / ringPts, cy / ringPts, cz / ringPts);
    uvs.push(0.5, 0.5);
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      if (outwardAlongX > 0) {
        indices.push(centerIdx, base + kNext, base + k);
      } else {
        indices.push(centerIdx, base + k, base + kNext);
      }
    }
  };
  addCap(0, -side);
  addCap(cols - 1, side);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Watertight lofted fuselage section along Z (stations strictly increasing in z).
 * Cross-section is an 8-point rounded-top V-bottom flying-boat hull ring.
 */
interface HullStation {
  z: number;
  halfW: number;
  yKeel: number;
  yChine: number;
  yShoulder: number;
  yCrown: number;
}

function buildWatertightHullLoftGeometry(stations: HullStation[]): THREE.BufferGeometry {
  const ringPts = 8;
  const cols = stations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const s = stations[i];
    const hw = Math.max(0.06, s.halfW);
    const crownW = hw * 0.56;
    const chineW = hw * 0.96;
    const pts: Array<[number, number]> = [
      [0, s.yKeel], // 0 bottom keel
      [chineW, s.yChine], // 1 +X chine
      [hw, (s.yChine + s.yShoulder) * 0.52], // 2 +X mid-flank
      [crownW, s.yShoulder], // 3 +X upper shoulder
      [0, s.yCrown], // 4 top crown
      [-crownW, s.yShoulder], // 5 -X upper shoulder
      [-hw, (s.yChine + s.yShoulder) * 0.52], // 6 -X mid-flank
      [-chineW, s.yChine], // 7 -X chine
    ];
    for (let j = 0; j < ringPts; j++) {
      positions.push(pts[j][0], pts[j][1], s.z);
      uvs.push(s.z / 8.0, j / ringPts);
    }
  }

  for (let i = 0; i < cols - 1; i++) {
    const baseA = i * ringPts;
    const baseB = (i + 1) * ringPts;
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      // Verified strictly CCW outward for stations increasing in +Z and CCW ring in XY
      indices.push(a, b, c, a, c, d);
    }
  }

  const addCap = (stationIdx: number, isFront: boolean) => {
    const base = stationIdx * ringPts;
    let cy = 0;
    const cz = positions[base * 3 + 2];
    for (let k = 0; k < ringPts; k++) {
      cy += positions[(base + k) * 3 + 1];
    }
    const centerIdx = positions.length / 3;
    positions.push(0, cy / ringPts, cz);
    uvs.push(0.5, 0.5);
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      if (isFront) {
        indices.push(centerIdx, base + k, base + kNext);
      } else {
        indices.push(centerIdx, base + kNext, base + k);
      }
    }
  };
  addCap(0, false);
  addCap(cols - 1, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Watertight tapered vertical fin loft along +Y (stations increasing in y).
 */
interface FinStation {
  y: number;
  zLead: number;
  zTrail: number;
  halfThick: number;
}

function buildWatertightVerticalFinGeometry(stations: FinStation[]): THREE.BufferGeometry {
  const ringPts = 6;
  const cols = stations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const s = stations[i];
    const chord = s.zLead - s.zTrail;
    const zMid = s.zLead - chord * 0.34;
    const zAft = s.zLead - chord * 0.72;
    const ht = Math.max(0.06, s.halfThick);
    // Ordered CW in XZ -> outward normals as y increases
    const pts: Array<[number, number]> = [
      [0, s.zLead], // 0 leading edge
      [ht, zMid], // 1 +X max thick
      [ht * 0.55, zAft], // 2 +X aft
      [0, s.zTrail], // 3 trailing edge
      [-ht * 0.55, zAft], // 4 -X aft
      [-ht, zMid], // 5 -X max thick
    ];
    for (let j = 0; j < ringPts; j++) {
      positions.push(pts[j][0], s.y, pts[j][1]);
      uvs.push(s.y / 6.0, j / ringPts);
    }
  }

  for (let i = 0; i < cols - 1; i++) {
    const baseA = i * ringPts;
    const baseB = (i + 1) * ringPts;
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      indices.push(a, b, c, a, c, d);
    }
  }

  const addCap = (stationIdx: number, isTop: boolean) => {
    const base = stationIdx * ringPts;
    let cz = 0;
    const cy = positions[base * 3 + 1];
    for (let k = 0; k < ringPts; k++) cz += positions[(base + k) * 3 + 2];
    const centerIdx = positions.length / 3;
    positions.push(0, cy, cz / ringPts);
    uvs.push(0.5, 0.5);
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      if (isTop) {
        indices.push(centerIdx, base + k, base + kNext);
      } else {
        indices.push(centerIdx, base + kNext, base + k);
      }
    }
  };
  addCap(0, false);
  addCap(cols - 1, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Append a closed watertight BufferGeometry into raw occluder arrays with optional matrix transform.
 */
function appendGeometryToRaw(
  positions: number[],
  indices: number[],
  geo: THREE.BufferGeometry,
  mat?: THREE.Matrix4
): void {
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const base = positions.length / 3;
  const v = new THREE.Vector3();
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i);
    if (mat) v.applyMatrix4(mat);
    positions.push(v.x, v.y, v.z);
  }
  const idx = geo.index;
  if (idx) {
    for (let i = 0; i < idx.count; i++) {
      indices.push(base + idx.getX(i));
    }
  } else {
    for (let i = 0; i < posAttr.count; i++) {
      indices.push(base + i);
    }
  }
}

// ============================================================================
// PROCEDURAL TEXTURES (Duramold silver birch skin, interior birch grain, livery)
// ============================================================================

function createDuramoldSkinTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Satin aluminized silver-birch Duramold finish
  ctx.fillStyle = '#c4c9cf';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle horizontal plywood sheet seams & brushed silver grain
  for (let y = 0; y < 512; y += 2) {
    const n = Math.sin(y * 0.43) * 4 + Math.cos(y * 1.17) * 2;
    const v = Math.round(196 + n);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(0, y, 512, 2);
  }

  // Molded panel grid seams (subtle riveted/laminated birch sheets)
  ctx.strokeStyle = 'rgba(85, 96, 110, 0.28)';
  ctx.lineWidth = 1.5;
  for (let x = 0; x < 512; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, 512);
    ctx.stroke();
  }
  for (let y = 0; y < 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(512, y + 0.5);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBirchInteriorTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Warm varnished laminated birchwood interior
  ctx.fillStyle = '#b98f5c';
  ctx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 2) {
    const wave = Math.sin(y * 0.16) * 8 + Math.sin(y * 0.71) * 4;
    const r = Math.min(255, Math.max(0, Math.round(182 + wave)));
    const g = Math.min(255, Math.max(0, Math.round(139 + wave * 0.85)));
    const b = Math.min(255, Math.max(0, Math.round(88 + wave * 0.6)));
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, y, 512, 2);
  }

  ctx.strokeStyle = 'rgba(72, 48, 22, 0.35)';
  ctx.lineWidth = 2;
  for (let y = 0; y < 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHullLiveryTexture(text: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 1024, 192);
  // Classic 1947 Hughes Aircraft navy-blue cheatline & stencil lettering
  ctx.fillStyle = '#182b44';
  ctx.fillRect(0, 140, 1024, 24);
  ctx.fillStyle = '#b38b46';
  ctx.fillRect(0, 130, 1024, 7);

  ctx.fillStyle = '#16263c';
  ctx.font = 'bold 74px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, 74);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createInstrumentPanelTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, 512, 160);

  // Backlit radium-emerald & warm amber 1940s aviation dials
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 8; col++) {
      const cx = 34 + col * 62;
      const cy = 44 + row * 70;
      const rad = 23;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fillStyle = '#090e12';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#6c747e';
      ctx.stroke();

      // Glowing dial ticks
      const dialColor = (row + col) % 3 === 0 ? '#ffc766' : '#58f2b8';
      ctx.strokeStyle = dialColor;
      ctx.lineWidth = 1.5;
      for (let t = 0; t < 8; t++) {
        const a = -Math.PI * 0.75 + (t / 7) * Math.PI * 1.5;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (rad - 7), cy + Math.sin(a) * (rad - 7));
        ctx.lineTo(cx + Math.cos(a) * (rad - 3), cy + Math.sin(a) * (rad - 3));
        ctx.stroke();
      }
      // Indicator needle
      const na = -0.9 + ((col * 3 + row * 5) % 7) * 0.35;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(na) * (rad - 6), cy + Math.sin(na) * (rad - 6));
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPropBlurTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 256);
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 126);
  grad.addColorStop(0.0, 'rgba(30, 34, 38, 0.55)');
  grad.addColorStop(0.75, 'rgba(40, 44, 50, 0.24)');
  grad.addColorStop(0.92, 'rgba(235, 200, 70, 0.48)'); // Iconic yellow Hamilton Standard safety tip ring!
  grad.addColorStop(1.0, 'rgba(235, 200, 70, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(128, 128, 126, 0, Math.PI * 2);
  ctx.fill();

  // Four subtle radial streaks
  ctx.fillStyle = 'rgba(20, 22, 26, 0.22)';
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(128, 128);
    ctx.rotate((i * Math.PI) / 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 122, -0.18, 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ============================================================================
// SMOOTH ARC-LENGTH PARAMETERIZED SPLINE FOR SCENIC METROPOLIS + COLOSSUS CIRCUIT
// ============================================================================

interface ArcLengthCurve {
  curve: THREE.CatmullRomCurve3;
  tableU: Float32Array;
  tableLen: Float32Array;
  totalLength: number;
}

function buildArcLengthCurve(points: THREE.Vector3[], samples = 600): ArcLengthCurve {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);
  const tableU = new Float32Array(samples + 1);
  const tableLen = new Float32Array(samples + 1);
  const prev = curve.getPoint(0);
  const curr = new THREE.Vector3();
  let accum = 0;
  tableU[0] = 0;
  tableLen[0] = 0;
  for (let i = 1; i <= samples; i++) {
    const u = i / samples;
    curve.getPoint(u, curr);
    accum += curr.distanceTo(prev);
    prev.copy(curr);
    tableU[i] = u;
    tableLen[i] = accum;
  }
  return { curve, tableU, tableLen, totalLength: accum };
}

function evalArcLengthU(arc: ArcLengthCurve, dist: number): number {
  const d = THREE.MathUtils.clamp(dist, 0, arc.totalLength);
  let lo = 0;
  let hi = arc.tableLen.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (arc.tableLen[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segLen = Math.max(1e-5, arc.tableLen[hi] - arc.tableLen[lo]);
  const f = (d - arc.tableLen[lo]) / segLen;
  return THREE.MathUtils.lerp(arc.tableU[lo], arc.tableU[hi], f);
}

function smoothstep01(x: number): number {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

function smootherstep01(x: number): number {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

// ============================================================================
// MAIN FACTORY
// ============================================================================

export function createSpruceGooseSystem(mats: MaterialLibrary): SpruceGooseSystem {
  const sharedGeos: THREE.BufferGeometry[] = [];
  const sharedMats: THREE.Material[] = [];
  const sharedTexs: THREE.Texture[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    sharedMats.push(m);
    return m;
  };
  const regTex = <T extends THREE.Texture>(t: T | null): T | null => {
    if (t) sharedTexs.push(t);
    return t;
  };

  // Dedicated cloned/custom materials (never mutating shared MaterialLibrary instances)
  const skinTex = regTex(createDuramoldSkinTexture());
  const birchTex = regTex(createBirchInteriorTexture());
  const liveryTex = regTex(createHullLiveryTexture('HUGHES FLYING BOAT · NX37602'));
  const instTex = regTex(createInstrumentPanelTexture());
  const propBlurTex = regTex(createPropBlurTexture());

  const duramoldMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd0d6dc,
      map: skinTex,
      roughness: 0.42,
      metalness: 0.34,
    })
  );
  const duramoldBottomMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4856,
      roughness: 0.48,
      metalness: 0.25,
    })
  );
  const duramoldTrimMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x20324a,
      roughness: 0.46,
      metalness: 0.28,
    })
  );
  const birchMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc99f6c,
      map: birchTex,
      roughness: 0.62,
      metalness: 0.06,
    })
  );
  const birchRibMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8f663a,
      roughness: 0.68,
      metalness: 0.06,
    })
  );
  const cargoDeckMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7a5c3c,
      map: birchTex,
      roughness: 0.74,
      metalness: 0.08,
    })
  );
  const liveryMat = regMat(
    new THREE.MeshStandardMaterial({
      map: liveryTex,
      transparent: true,
      roughness: 0.46,
      metalness: 0.2,
      depthWrite: false,
    })
  );
  const cowlMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9fa8b2,
      roughness: 0.34,
      metalness: 0.56,
    })
  );
  const intakeDarkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x16191e,
      roughness: 0.85,
      metalness: 0.25,
    })
  );
  const propBladeMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b1e23,
      roughness: 0.42,
      metalness: 0.48,
    })
  );
  const propTipMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6be38,
      roughness: 0.45,
      metalness: 0.2,
    })
  );
  const propBlurMat = regMat(
    new THREE.MeshBasicMaterial({
      map: propBlurTex,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const glassMat = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x8db8d8,
      transparent: true,
      opacity: 0.24,
      roughness: 0.12,
      metalness: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const instPanelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x20262e,
      map: instTex,
      emissive: new THREE.Color(0x9effd2),
      emissiveMap: instTex,
      emissiveIntensity: 0.95,
      roughness: 0.5,
      metalness: 0.2,
    })
  );
  const navRedMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0xff3b30 })
  );
  const navGreenMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0x34e87a })
  );
  const navWhiteMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0xfff4d6 })
  );
  const beaconMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0xff2c1a })
  );
  const cabinBulbMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0xffdea0 })
  );
  const landingLampMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0xfff3d4 })
  );
  const searchlightConeMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xffe9bc,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const wakeFoamMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xdbe9f6,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );

  // ==========================================================================
  // 1. AIRCRAFT HIERARCHY & FULL-SCALE MODEL CONSTRUCTION
  // ==========================================================================
  const rootGroup = new THREE.Group();
  rootGroup.name = 'SpruceGooseRoot';
  rootGroup.rotation.order = 'YXZ';

  // Baked static exterior & interior geometry builders (minimal draw calls!)
  const staticExtBuilder = new THREE.Group();
  const staticIntBuilder = new THREE.Group();
  const tmpGeos: THREE.BufferGeometry[] = [];
  const trackTmp = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };

  // Watertight occluder raw buffers
  const extOccPos: number[] = [];
  const extOccIdx: number[] = [];
  const intOccPos: number[] = [];
  const intOccIdx: number[] = [];
  const interiorBoxMatrices: THREE.Matrix4[] = [];

  const pushInteriorBoxOccluder = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(w, h, d));
    interiorBoxMatrices.push(m);
  };

  const addExtBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0,
    addToExtOcc = false,
    addToIntOcc = false
  ) => {
    const g = trackTmp(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(x, y, z);
    if (rx !== 0 || ry !== 0 || rz !== 0) mesh.rotation.set(rx, ry, rz);
    staticExtBuilder.add(mesh);
    if (addToExtOcc || addToIntOcc) {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
      if (addToExtOcc) appendMatrixBoxToRaw(extOccPos, extOccIdx, w, h, d, m);
      if (addToIntOcc) appendMatrixBoxToRaw(intOccPos, intOccIdx, w, h, d, m);
    }
  };

  const addIntBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0,
    withLightOcc = false
  ) => {
    const g = trackTmp(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(x, y, z);
    if (rx !== 0 || ry !== 0 || rz !== 0) mesh.rotation.set(rx, ry, rz);
    staticIntBuilder.add(mesh);
    if (withLightOcc) {
      pushInteriorBoxOccluder(w, h, d, x, y, z, rx, ry, rz);
    }
  };

  // --------------------------------------------------------------------------
  // 1A. FULL-SCALE LOFTED FLYING-BOAT HULL (Length 66.65 m: z in [-33.32, +33.32])
  // --------------------------------------------------------------------------
  // 1) Lower watertight planing boat hull beneath the cabin floor (y <= 2.55)
  const lowerHullStations: HullStation[] = [
    { z: -10.5, halfW: 3.35, yKeel: -0.75, yChine: 0.55, yShoulder: 2.35, yCrown: 2.48 },
    { z: 1.5, halfW: 3.72, yKeel: -1.42, yChine: 0.15, yShoulder: 2.42, yCrown: 2.48 }, // Planing step aft
    { z: 2.1, halfW: 3.76, yKeel: -1.78, yChine: 0.05, yShoulder: 2.42, yCrown: 2.48 }, // Planing step drop!
    { z: 14.5, halfW: 3.82, yKeel: -1.72, yChine: 0.2, yShoulder: 2.42, yCrown: 2.48 },
    { z: 23.5, halfW: 3.55, yKeel: -1.25, yChine: 0.65, yShoulder: 2.42, yCrown: 2.48 },
    { z: 29.2, halfW: 2.35, yKeel: -0.25, yChine: 1.45, yShoulder: 2.85, yCrown: 3.4 },
    { z: 32.1, halfW: 1.12, yKeel: 1.15, yChine: 2.55, yShoulder: 3.85, yCrown: 4.55 },
    { z: 33.32, halfW: 0.18, yKeel: 2.95, yChine: 3.35, yShoulder: 3.85, yCrown: 4.15 }, // Rounded nose tip!
  ];
  const lowerHullGeo = trackTmp(buildWatertightHullLoftGeometry(lowerHullStations));
  staticExtBuilder.add(new THREE.Mesh(lowerHullGeo, duramoldBottomMat));
  appendGeometryToRaw(extOccPos, extOccIdx, lowerHullGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, lowerHullGeo);

  // 2) Nose forward fairing (between cockpit front glass z=28.8 and nose tip z=33.32)
  const noseFairingStations: HullStation[] = [
    { z: 28.6, halfW: 2.42, yKeel: 2.4, yChine: 3.2, yShoulder: 5.55, yCrown: 6.28 },
    { z: 30.8, halfW: 1.72, yKeel: 2.35, yChine: 3.25, yShoulder: 5.15, yCrown: 5.72 },
    { z: 32.4, halfW: 0.92, yKeel: 2.45, yChine: 3.2, yShoulder: 4.45, yCrown: 4.92 },
    { z: 33.32, halfW: 0.18, yKeel: 3.1, yChine: 3.5, yShoulder: 4.0, yCrown: 4.25 },
  ];
  const noseFairingGeo = trackTmp(buildWatertightHullLoftGeometry(noseFairingStations));
  staticExtBuilder.add(new THREE.Mesh(noseFairingGeo, duramoldMat));
  appendGeometryToRaw(extOccPos, extOccIdx, noseFairingGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, noseFairingGeo);

  // 3) Aft swept tailboom fuselage (z in [-33.32, -10.2], completely closed)
  const aftHullStations: HullStation[] = [
    { z: -33.32, halfW: 0.16, yKeel: 4.85, yChine: 5.1, yShoulder: 5.55, yCrown: 5.8 },
    { z: -30.0, halfW: 0.72, yKeel: 4.15, yChine: 4.75, yShoulder: 6.15, yCrown: 6.65 },
    { z: -23.5, halfW: 1.72, yKeel: 2.45, yChine: 3.5, yShoulder: 6.6, yCrown: 7.35 },
    { z: -16.5, halfW: 2.72, yKeel: 0.65, yChine: 2.05, yShoulder: 7.15, yCrown: 8.15 },
    { z: -10.2, halfW: 3.45, yKeel: -0.7, yChine: 0.65, yShoulder: 7.65, yCrown: 8.95 },
  ];
  const aftHullGeo = trackTmp(buildWatertightHullLoftGeometry(aftHullStations));
  staticExtBuilder.add(new THREE.Mesh(aftHullGeo, duramoldMat));
  appendGeometryToRaw(extOccPos, extOccIdx, aftHullGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, aftHullGeo);

  // 4) Walkable Mid-Fuselage Cabin Shell (z in [-10.3, +28.8]) with REAL WINDOW & DOOR CUTOUTS!
  //    Lower cargo walls (y: 2.48..5.45) + Upper fuselage walls & roof (y: 5.45..8.95)
  const hullOuterX = 3.74;
  const hullInnerX = 3.24;
  const wallThick = hullOuterX - hullInnerX; // 0.50 m
  const wallMidX = (hullOuterX + hullInnerX) * 0.5; // 3.49 m

  // Porthole Z centers along lower cargo hold (6 port, 5 starboard — slot at z=19.8 is the starboard boarding door!)
  const portholeZs = [-6.5, -1.5, 3.5, 8.5, 13.5, 19.8];

  for (const side of [-1, 1] as const) {
    const wx = side * wallMidX;
    // Lower skirt below portholes (y: 2.48..3.62) — leave open at starboard boarding door (side=-1, z in [18.3, 21.3])
    if (side > 0) {
      addExtBox(wallThick, 1.16, 36.2, wx, 3.06, 7.8, duramoldMat, 0, 0, 0, true, true);
    } else {
      addExtBox(wallThick, 1.16, 28.6, wx, 3.06, 4.0, duramoldMat, 0, 0, 0, true, true);
      addExtBox(wallThick, 1.16, 4.8, wx, 3.06, 23.5, duramoldMat, 0, 0, 0, true, true);
    }

    // Upper header above lower portholes (y: 4.88..5.52)
    addExtBox(wallThick, 0.66, 36.2, wx, 5.21, 7.8, duramoldMat, 0, 0, 0, true, true);

    // Wall piers between porthole cutouts (y: 3.62..4.88)
    let prevZ = -10.3;
    for (let pi = 0; pi < portholeZs.length; pi++) {
      const pz = portholeZs[pi];
      const isBoardingDoor = side < 0 && pi === portholeZs.length - 1;
      const halfOpen = isBoardingDoor ? 1.45 : 0.72;
      const segStart = prevZ;
      const segEnd = pz - halfOpen;
      if (segEnd > segStart + 0.05) {
        const segLen = segEnd - segStart;
        addExtBox(wallThick, 1.28, segLen, wx, 4.25, (segStart + segEnd) * 0.5, duramoldMat, 0, 0, 0, true, true);
      }
      // Window glass & brass porthole bezel frame (skip for open boarding door)
      if (!isBoardingDoor) {
        const pGlass = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(1.46, 1.26)), glassMat);
        pGlass.position.set(side * (hullOuterX - 0.14), 4.25, pz);
        pGlass.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        staticExtBuilder.add(pGlass);
        // Exterior & interior window sill trim
        addExtBox(wallThick + 0.08, 0.09, 1.54, wx, 3.64, pz, mats.agedBrass);
        addExtBox(wallThick + 0.08, 0.09, 1.54, wx, 4.86, pz, mats.agedBrass);
      }
      prevZ = pz + halfOpen;
    }
    // Final lower pier aft of nose taper (z: prevZ..25.9)
    if (25.9 > prevZ + 0.05) {
      addExtBox(wallThick, 1.28, 25.9 - prevZ, wx, 4.25, (prevZ + 25.9) * 0.5, duramoldMat, 0, 0, 0, true, true);
    }

    // Tapered forward lower cheek walls (z: 25.9..28.9) connecting cabin width to nose fairing
    const cheekMat = new THREE.Matrix4().compose(
      new THREE.Vector3(side * 2.92, 4.02, 27.35),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, side * 0.34, 0)),
      new THREE.Vector3(1, 1, 1)
    );
    const cheekMesh = new THREE.Mesh(trackTmp(new THREE.BoxGeometry(0.46, 3.05, 3.35)), duramoldMat);
    cheekMesh.applyMatrix4(cheekMat);
    staticExtBuilder.add(cheekMesh);
    appendMatrixBoxToRaw(extOccPos, extOccIdx, 0.46, 3.05, 3.35, cheekMat);
    appendMatrixBoxToRaw(intOccPos, intOccIdx, 0.46, 3.05, 3.35, cheekMat);

    // Upper deck fuselage sides (y: 5.52..8.65, tapered inward slightly from 3.49 to 2.95)
    // Aft of flight deck (z: -10.3..+14.0): solid upper hull flanking wing carry-through box
    addExtBox(0.56, 3.16, 24.3, side * 3.24, 7.1, 1.85, duramoldMat, 0, 0, side * 0.14, true, true);

    // Upper Flight Deck side walls (z: +14.0..+26.2) with panoramic side observation windows (y: 6.45..7.95)!
    const upWallX = side * 2.86;
    // Side sill below upper windows (y: 5.45..6.45)
    addExtBox(0.46, 1.04, 12.4, upWallX, 5.96, 20.1, duramoldMat, 0, 0, 0, true, true);
    // Side header above upper windows (y: 7.95..8.72)
    addExtBox(0.46, 0.78, 12.4, upWallX, 8.34, 20.1, duramoldMat, 0, 0, 0, true, true);
    // Narrow window mullions along Flight Deck sides (leaving huge clear vistas of the 97.5m wings & 8 engines!)
    for (const mz of [14.1, 17.1, 20.1, 23.1, 26.05]) {
      addExtBox(0.46, 1.54, 0.34, upWallX, 7.2, mz, duramoldMat, 0, 0, 0, true, true);
    }
    const sideFlightGlass = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(11.8, 1.52)), glassMat);
    sideFlightGlass.position.set(side * 2.94, 7.2, 20.1);
    sideFlightGlass.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    staticExtBuilder.add(sideFlightGlass);

    // Classic Hughes navy-blue hull livery plaque on port & starboard flanks (offset proud to prevent coplanars)
    const livMesh = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(16.8, 2.2)), liveryMat);
    livMesh.position.set(side * (hullOuterX + 0.04), 5.65, 5.5);
    livMesh.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    staticExtBuilder.add(livMesh);
  }

  // Forward Cockpit Wraparound Panoramic Windshield (z: +26.1..+29.0, y: 6.32..8.12)
  // Built from angled pillars & transparent glass panels so the pilot view is completely unobstructed!
  const cockpitSillPoints: Array<[number, number]> = [
    [2.82, 26.1],
    [2.32, 27.65],
    [1.42, 28.65],
    [0.0, 29.02],
    [-1.42, 28.65],
    [-2.32, 27.65],
    [-2.82, 26.1],
  ];
  for (let wi = 0; wi < cockpitSillPoints.length - 1; wi++) {
    const [x0, z0] = cockpitSillPoints[wi];
    const [x1, z1] = cockpitSillPoints[wi + 1];
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    const yawSeg = Math.atan2(x1 - x0, z1 - z0);
    // Lower cockpit nose sill under windshield (y: 5.45..6.35)
    addExtBox(0.32, 0.94, segLen + 0.14, mx, 5.9, mz, duramoldMat, 0, yawSeg, 0, true, true);
    // Upper brow above windshield (y: 8.08..8.68)
    addExtBox(0.32, 0.62, segLen + 0.14, mx, 8.38, mz, duramoldMat, 0, yawSeg, 0, true, true);
    // Thin vertical windshield mullion pillar at joint
    addExtBox(0.16, 1.78, 0.16, x0, 7.22, z0, duramoldTrimMat, 0, yawSeg, 0, false, true);
    // Glazed windshield pane
    const pane = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(segLen, 1.74)), glassMat);
    pane.position.set(mx, 7.22, mz);
    pane.rotation.y = yawSeg + Math.PI * 0.5;
    staticExtBuilder.add(pane);
  }
  addExtBox(0.16, 1.78, 0.16, -2.82, 7.22, 26.1, duramoldTrimMat, 0, 0, 0, false, true);

  // Rounded Dorsal Roof Crown over Mid-Fuselage & Cockpit (z: -10.4..+28.8)
  addExtBox(5.65, 0.52, 36.8, 0, 8.92, 8.0, duramoldMat, 0, 0, 0, true, true);
  addExtBox(4.35, 0.42, 3.4, 0, 8.78, 27.3, duramoldMat, 0.12, 0, 0, true, true);
  // Crown side fillets bridging walls to dorsal roof
  for (const side of [-1, 1] as const) {
    addExtBox(0.95, 0.42, 36.6, side * 2.95, 8.72, 8.0, duramoldMat, 0, 0, -side * 0.34, true, false);
  }

  // --------------------------------------------------------------------------
  // 1B. FULL-SCALE 97.54 m SWEPT HIGH WING (x in [-48.77, +48.77])
  // --------------------------------------------------------------------------
  const mainWingStations: WingStation[] = [
    { x: 2.8, yCenter: 8.65, zLead: 13.6, zTrail: -1.9, thickness: 3.75 }, // Root carry-through (15.5 m chord!)
    { x: 10.6, yCenter: 8.95, zLead: 13.1, zTrail: -1.5, thickness: 3.25 }, // Inboard engine #4/#5
    { x: 17.5, yCenter: 9.22, zLead: 12.55, zTrail: -0.95, thickness: 2.75 }, // Engine #3/#6
    { x: 24.4, yCenter: 9.5, zLead: 11.95, zTrail: -0.25, thickness: 2.28 }, // Engine #2/#7
    { x: 31.3, yCenter: 9.78, zLead: 11.25, zTrail: 0.55, thickness: 1.82 }, // Outboard engine #1/#8
    { x: 37.2, yCenter: 10.02, zLead: 10.6, zTrail: 1.45, thickness: 1.42 }, // Stabilizing float station
    { x: 44.5, yCenter: 10.32, zLead: 9.65, zTrail: 2.85, thickness: 0.96 }, // Outer taper
    { x: 48.77, yCenter: 10.48, zLead: 8.35, zTrail: 4.15, thickness: 0.55 }, // Exact 97.54 m wingtip!
  ];
  for (const side of [-1, 1] as const) {
    const wingGeo = trackTmp(buildWatertightWingHalfGeometry(mainWingStations, side));
    staticExtBuilder.add(new THREE.Mesh(wingGeo, duramoldMat));
    appendGeometryToRaw(extOccPos, extOccIdx, wingGeo);
    appendGeometryToRaw(intOccPos, intOccIdx, wingGeo);

    // Classic dark navy wingtip accent stripe & aileron seam strip
    addExtBox(5.5, 0.08, 0.24, side * 42.5, 10.42, 4.0, duramoldTrimMat, 0, -side * 0.14, side * 0.04);

    // Wingtip Navigation Light (Port +X = RED, Starboard -X = GREEN)
    const navPosX = side * 48.85;
    const navPosY = 10.52;
    const navPosZ = 7.45;
    const navBulb = new THREE.Mesh(
      trackTmp(new THREE.SphereGeometry(0.44, 10, 8)),
      side > 0 ? navRedMat : navGreenMat
    );
    navBulb.position.set(navPosX, navPosY, navPosZ);
    staticExtBuilder.add(navBulb);
  }
  // Wing center box fairing cleanly across fuselage crown
  addExtBox(6.2, 2.2, 15.2, 0, 9.25, 5.85, duramoldMat, 0, 0, 0, true, true);

  // --------------------------------------------------------------------------
  // 1C. EIGHT PRATT & WHITNEY R-4360 RADIAL ENGINES & 5.23 m 4-BLADE PROPS
  // --------------------------------------------------------------------------
  const engineXOffsets = [10.6, 17.5, 24.4, 31.3];
  const propHubs: THREE.Group[] = [];
  const propBlurMeshes: THREE.Mesh[] = [];
  const enginePairIndex: number[] = []; // 0 = inboard (#4/#5) .. 3 = outboard (#1/#8)

  const nacelleCylGeo = regGeo(new THREE.CylinderGeometry(1.18, 1.38, 6.4, 14));
  nacelleCylGeo.rotateX(Math.PI * 0.5);
  const cowlLipGeo = regGeo(new THREE.CylinderGeometry(1.06, 1.24, 1.35, 14));
  cowlLipGeo.rotateX(Math.PI * 0.5);
  const intakeDiskGeo = regGeo(new THREE.CircleGeometry(1.02, 14));
  const spinnerGeo = regGeo(new THREE.ConeGeometry(0.42, 1.15, 10));
  spinnerGeo.rotateX(Math.PI * 0.5);
  const bladeGeo = regGeo(new THREE.BoxGeometry(0.32, 2.52, 0.06));
  const bladeTipGeo = regGeo(new THREE.BoxGeometry(0.33, 0.36, 0.07));
  const propBlurGeo = regGeo(new THREE.CircleGeometry(2.62, 18)); // 5.24 m diameter!

  for (let ei = 0; ei < engineXOffsets.length; ei++) {
    const absX = engineXOffsets[ei];
    const tWing = (absX - 2.8) / (48.77 - 2.8);
    const nacY = THREE.MathUtils.lerp(8.68, 10.42, tWing) - 0.15;
    const nacLeadZ = THREE.MathUtils.lerp(13.55, 9.5, tWing) + 2.75;

    for (const side of [-1, 1] as const) {
      const ex = side * absX;
      // Streamlined engine nacelle body extending forward of leading edge
      const nacMesh = new THREE.Mesh(nacelleCylGeo, duramoldMat);
      nacMesh.position.set(ex, nacY, nacLeadZ - 2.6);
      staticExtBuilder.add(nacMesh);

      // Cowling nose ring & radial air intake
      const cowlMesh = new THREE.Mesh(cowlLipGeo, cowlMat);
      cowlMesh.position.set(ex, nacY, nacLeadZ + 0.95);
      staticExtBuilder.add(cowlMesh);

      const intakeMesh = new THREE.Mesh(intakeDiskGeo, intakeDarkMat);
      intakeMesh.position.set(ex, nacY, nacLeadZ + 1.64);
      staticExtBuilder.add(intakeMesh);

      // Watertight box occluder for each engine nacelle
      appendBoxToRaw(extOccPos, extOccIdx, 2.55, 2.55, 7.6, ex, nacY, nacLeadZ - 2.0);

      // Animated 4-blade Hamilton Standard Propeller + Spinning Blur Disc
      const hub = new THREE.Group();
      hub.position.set(ex, nacY, nacLeadZ + 1.88);
      const spinner = new THREE.Mesh(spinnerGeo, cowlMat);
      spinner.position.set(0, 0, 0.32);
      hub.add(spinner);

      for (let b = 0; b < 4; b++) {
        const bladeArm = new THREE.Group();
        bladeArm.rotation.z = (b * Math.PI) / 2;
        const blade = new THREE.Mesh(bladeGeo, propBladeMat);
        blade.position.set(0, 1.32, 0);
        blade.rotation.y = 0.28; // Authentic airfoil blade pitch twist
        bladeArm.add(blade);

        const tip = new THREE.Mesh(bladeTipGeo, propTipMat);
        tip.position.set(0, 2.42, 0);
        tip.rotation.y = 0.28;
        bladeArm.add(tip);
        hub.add(bladeArm);
      }

      const blurMesh = new THREE.Mesh(propBlurGeo, propBlurMat);
      blurMesh.position.set(0, 0, 0.04);
      hub.add(blurMesh);

      rootGroup.add(hub);
      propHubs.push(hub);
      propBlurMeshes.push(blurMesh);
      enginePairIndex.push(ei);
    }
  }

  // --------------------------------------------------------------------------
  // 1D. TWO UNDERWING STABILIZING FLOATS (PONTOONS) AT x = ±36.8 m
  // --------------------------------------------------------------------------
  const floatHullStations: HullStation[] = [
    { z: -5.2, halfW: 0.14, yKeel: 0.45, yChine: 0.65, yShoulder: 1.05, yCrown: 1.25 },
    { z: -2.2, halfW: 0.88, yKeel: -0.35, yChine: 0.35, yShoulder: 1.35, yCrown: 1.65 },
    { z: 3.4, halfW: 1.08, yKeel: -0.45, yChine: 0.3, yShoulder: 1.45, yCrown: 1.78 },
    { z: 6.8, halfW: 0.64, yKeel: -0.1, yChine: 0.65, yShoulder: 1.48, yCrown: 1.72 },
    { z: 8.6, halfW: 0.12, yKeel: 0.72, yChine: 0.95, yShoulder: 1.25, yCrown: 1.38 },
  ];
  const floatGeoBase = trackTmp(buildWatertightHullLoftGeometry(floatHullStations));

  for (const side of [-1, 1] as const) {
    const fx = side * 36.8;
    const fzOff = 4.6;
    const fMat = new THREE.Matrix4().makeTranslation(fx, 0, fzOff);
    const fMesh = new THREE.Mesh(floatGeoBase, duramoldMat);
    fMesh.position.set(fx, 0, fzOff);
    staticExtBuilder.add(fMesh);
    appendGeometryToRaw(extOccPos, extOccIdx, floatGeoBase, fMat);

    // Main vertical cantilevered float strut + twin aerodynamic bracing struts up to wing underside (y = 9.4)
    addExtBox(0.55, 8.1, 2.2, fx, 5.55, fzOff + 1.2, duramoldMat, 0, 0, 0, true, false);
    addExtBox(0.28, 9.2, 0.65, fx - side * 2.1, 5.65, fzOff + 1.1, duramoldTrimMat, 0, 0, -side * 0.44, true, false);
    addExtBox(0.28, 9.2, 0.65, fx + side * 1.9, 5.75, fzOff + 1.1, duramoldTrimMat, 0, 0, side * 0.4, true, false);
  }

  // --------------------------------------------------------------------------
  // 1E. TOWERING 24.18 m VERTICAL TAIL FIN & 34.6 m DIHEDRAL HORIZONTAL STABILIZER
  // --------------------------------------------------------------------------
  // Vertical fin rises from fuselage top (y = 5.4) to y = 22.4 above waterline (= 24.18 m above keel at -1.78!)
  const vFinStations: FinStation[] = [
    { y: 5.4, zLead: -15.5, zTrail: -33.2, halfThick: 1.05 }, // Long graceful dorsal fillet
    { y: 8.5, zLead: -20.8, zTrail: -33.25, halfThick: 0.92 },
    { y: 12.2, zLead: -22.6, zTrail: -33.1, halfThick: 0.78 }, // Horizontal stabilizer junction
    { y: 18.2, zLead: -25.1, zTrail: -32.65, halfThick: 0.56 },
    { y: 21.8, zLead: -26.8, zTrail: -32.15, halfThick: 0.36 },
    { y: 22.4, zLead: -28.0, zTrail: -31.5, halfThick: 0.16 }, // Exact 24.18 m above keel!
  ];
  const vFinGeo = trackTmp(buildWatertightVerticalFinGeometry(vFinStations));
  staticExtBuilder.add(new THREE.Mesh(vFinGeo, duramoldMat));
  appendGeometryToRaw(extOccPos, extOccIdx, vFinGeo);

  // High-mounted 34.6 m-span horizontal stabilizer with iconic upward dihedral (~7°)
  const hStabStations: WingStation[] = [
    { x: 0.55, yCenter: 11.45, zLead: -22.4, zTrail: -31.6, thickness: 1.15 },
    { x: 8.5, yCenter: 12.42, zLead: -23.6, zTrail: -30.7, thickness: 0.85 },
    { x: 15.2, yCenter: 13.24, zLead: -24.75, zTrail: -29.8, thickness: 0.55 },
    { x: 17.3, yCenter: 13.48, zLead: -25.55, zTrail: -29.15, thickness: 0.32 }, // 34.6 m span!
  ];
  for (const side of [-1, 1] as const) {
    const hGeo = trackTmp(buildWatertightWingHalfGeometry(hStabStations, side));
    staticExtBuilder.add(new THREE.Mesh(hGeo, duramoldMat));
    appendGeometryToRaw(extOccPos, extOccIdx, hGeo);
  }

  // Flashing red tail beacon atop the 24.18 m vertical fin + white stern nav light
  const tailBeaconMesh = new THREE.Mesh(
    regGeo(new THREE.SphereGeometry(0.48, 10, 8)),
    beaconMat
  );
  tailBeaconMesh.position.set(0, 22.65, -29.7);
  rootGroup.add(tailBeaconMesh);

  const tailWhiteBulb = new THREE.Mesh(
    trackTmp(new THREE.SphereGeometry(0.35, 8, 6)),
    navWhiteMat
  );
  tailWhiteBulb.position.set(0, 5.45, -33.42);
  staticExtBuilder.add(tailWhiteBulb);

  // Dual forward landing light housings + volumetric beam cones (mounted under wing roots)
  const landingCones: THREE.Mesh[] = [];
  const beamConeGeo = regGeo(new THREE.ConeGeometry(7.2, 62.0, 14, 1, true));
  beamConeGeo.translate(0, -31.0, 0);
  beamConeGeo.rotateX(-Math.PI * 0.5 + 0.14); // Angled slightly downward toward water/ground

  for (const side of [-1, 1] as const) {
    const lx = side * 6.8;
    const ly = 7.45;
    const lz = 13.65;
    const lampLens = new THREE.Mesh(trackTmp(new THREE.SphereGeometry(0.34, 8, 6)), landingLampMat);
    lampLens.position.set(lx, ly, lz);
    staticExtBuilder.add(lampLens);

    const cone = new THREE.Mesh(beamConeGeo, searchlightConeMat);
    cone.position.set(lx, ly, lz + 0.25);
    cone.visible = false;
    rootGroup.add(cone);
    landingCones.push(cone);
  }

  // ==========================================================================
  // 2. WALKABLE MULTI-LEVEL LAMINATED BIRCHWOOD INTERIOR
  // ==========================================================================
  const interiorColliders: CollisionBox[] = [];
  const interiorFloors: HotelFloorSlab[] = [];
  const interiorStairs: HotelStairFlight[] = [];

  // 2A. Lower Cargo Deck Floor (y = 2.55, z in [-10.0, +25.4], x in [-3.22, +3.22])
  addIntBox(6.48, 0.18, 35.6, 0, CARGO_DECK_LOCAL_Y - 0.09, 7.6, cargoDeckMat);
  interiorFloors.push({
    minX: -3.18,
    maxX: 3.18,
    minZ: -9.8,
    maxZ: 25.2,
    y: CARGO_DECK_LOCAL_Y,
  });

  // Interior birchwood cladding & iconic curved structural laminated hull ribs every 3.5 m
  for (let rz = -9.5; rz <= 24.5; rz += 3.4) {
    for (const side of [-1, 1] as const) {
      // Skip rib right across the starboard boarding door
      if (side < 0 && rz > 17.5 && rz < 21.8) continue;
      addIntBox(0.24, 2.85, 0.24, side * 3.16, CARGO_DECK_LOCAL_Y + 1.42, rz, birchRibMat, 0, 0, 0, true);
    }
    // Overhead laminated birch cross-beam supporting the upper deck
    if (rz < 20.2) {
      addIntBox(6.2, 0.24, 0.26, 0, FLIGHT_DECK_LOCAL_Y - 0.18, rz, birchRibMat, 0, 0, 0, true);
    }
  }

  // Interior birchwood wall paneling along lower hold (below/above portholes)
  for (const side of [-1, 1] as const) {
    const px = side * 3.23;
    if (side > 0) {
      addIntBox(0.06, 1.05, 35.2, px, CARGO_DECK_LOCAL_Y + 0.52, 7.6, birchMat);
    } else {
      addIntBox(0.06, 1.05, 28.2, px, CARGO_DECK_LOCAL_Y + 0.52, 4.1, birchMat);
      addIntBox(0.06, 1.05, 4.0, px, CARGO_DECK_LOCAL_Y + 0.52, 23.4, birchMat);
    }
  }

  // Aft Cargo Hold Bulkhead (z = -9.9) with framed service hatch silhouette & stenciled builder plaque
  addIntBox(6.48, 3.0, 0.28, 0, CARGO_DECK_LOCAL_Y + 1.5, -10.0, birchMat, 0, 0, 0, true);
  addIntBox(1.5, 2.15, 0.14, 0, CARGO_DECK_LOCAL_Y + 1.12, -9.82, birchRibMat);
  addIntBox(0.18, 0.18, 0.12, 0.48, CARGO_DECK_LOCAL_Y + 1.1, -9.72, mats.agedBrass);

  // Forward Lower Bulkhead under Nose (z = +25.4)
  addIntBox(5.9, 3.0, 0.28, 0, CARGO_DECK_LOCAL_Y + 1.5, 25.45, birchMat, 0, 0, 0, true);

  // Wooden passenger/crew bench seating along port & starboard cargo flanks (clear center aisle!)
  for (const side of [-1, 1] as const) {
    const bx = side * 2.58;
    const benchSpans: Array<[number, number]> =
      side > 0 ? [[-7.2, 1.2], [5.2, 16.4]] : [[-7.2, 1.2], [5.2, 15.8]];
    for (const [z0, z1] of benchSpans) {
      const len = z1 - z0;
      const mz = (z0 + z1) * 0.5;
      addIntBox(0.68, 0.1, len, bx, CARGO_DECK_LOCAL_Y + 0.48, mz, birchRibMat);
      addIntBox(0.1, 0.52, len, bx + side * 0.3, CARGO_DECK_LOCAL_Y + 0.74, mz, birchRibMat);
      for (let lz = z0 + 0.5; lz <= z1 - 0.4; lz += 2.2) {
        addIntBox(0.12, 0.46, 0.12, bx - side * 0.22, CARGO_DECK_LOCAL_Y + 0.23, lz, birchRibMat);
      }
      interiorColliders.push({
        minX: bx - 0.38,
        maxX: bx + 0.38,
        minZ: z0 - 0.1,
        maxZ: z1 + 0.1,
        minY: CARGO_DECK_LOCAL_Y - 0.1,
        maxY: CARGO_DECK_LOCAL_Y + 1.15,
      });
    }
  }

  // Stowed wooden aviation cargo crates & spare radial parts neatly tucked aft-port
  const crateSpecs = [
    { x: 1.95, z: -8.6, w: 1.25, h: 1.05, d: 1.15 },
    { x: -2.05, z: -8.5, w: 1.1, h: 0.92, d: 1.2 },
    { x: 1.85, z: -8.6, w: 0.78, h: 0.68, d: 0.78, yOff: 1.05 },
  ];
  for (const c of crateSpecs) {
    const cy = CARGO_DECK_LOCAL_Y + (c.yOff ?? 0) + c.h * 0.5;
    addIntBox(c.w, c.h, c.d, c.x, cy, c.z, mats.crateWood, 0, 0, 0, true);
    if (!c.yOff) {
      interiorColliders.push({
        minX: c.x - c.w * 0.5 - 0.08,
        maxX: c.x + c.w * 0.5 + 0.08,
        minZ: c.z - c.d * 0.5 - 0.08,
        maxZ: c.z + c.d * 0.5 + 0.08,
        minY: CARGO_DECK_LOCAL_Y - 0.1,
        maxY: CARGO_DECK_LOCAL_Y + 2.0,
      });
    }
  }

  // 2B. Companionway Staircase from Cargo Hold (y=2.55 at z=20.8) up to Flight Deck (y=5.45 at z=24.6)
  const stairMinX = -1.05;
  const stairMaxX = 1.05;
  const stairMinZ = 20.8;
  const stairMaxZ = 24.6;
  const numSteps = 14;
  for (let s = 0; s < numSteps; s++) {
    const t0 = s / numSteps;
    const t1 = (s + 1) / numSteps;
    const sy = THREE.MathUtils.lerp(CARGO_DECK_LOCAL_Y, FLIGHT_DECK_LOCAL_Y, t1);
    const sz = THREE.MathUtils.lerp(stairMinZ, stairMaxZ, (t0 + t1) * 0.5);
    const stepD = (stairMaxZ - stairMinZ) / numSteps + 0.04;
    addIntBox(stairMaxX - stairMinX, 0.1, stepD, 0, sy - 0.05, sz, birchRibMat);
  }
  // Stair side stringers & brass handrails
  const stairRise = FLIGHT_DECK_LOCAL_Y - CARGO_DECK_LOCAL_Y;
  const stairRun = stairMaxZ - stairMinZ;
  const stairDiag = Math.hypot(stairRise, stairRun);
  const stairSlope = Math.atan2(stairRise, stairRun);
  for (const side of [-1, 1] as const) {
    const rx = side * (stairMaxX + 0.06);
    addIntBox(0.1, 0.24, stairDiag, rx, (CARGO_DECK_LOCAL_Y + FLIGHT_DECK_LOCAL_Y) * 0.5 - 0.06, (stairMinZ + stairMaxZ) * 0.5, birchRibMat, -stairSlope);
    addIntBox(0.07, 0.07, stairDiag, rx, (CARGO_DECK_LOCAL_Y + FLIGHT_DECK_LOCAL_Y) * 0.5 + 0.92, (stairMinZ + stairMaxZ) * 0.5, mats.agedBrass, -stairSlope);
  }
  interiorStairs.push({
    minX: stairMinX - 0.05,
    maxX: stairMaxX + 0.05,
    minZ: stairMinZ,
    maxZ: stairMaxZ,
    axis: 'z',
    dir: 1,
    yLow: CARGO_DECK_LOCAL_Y,
    yHigh: FLIGHT_DECK_LOCAL_Y,
  });

  // 2C. Upper Flight Deck & Panoramic Cockpit (y = 5.45)
  // Built around the stairwell cutout (x in [-1.18, +1.18], z in [20.6, 24.6])!
  // 1) Forward Cockpit Floor (z: 24.6..28.7)
  addIntBox(5.1, 0.16, 4.1, 0, FLIGHT_DECK_LOCAL_Y - 0.08, 26.65, cargoDeckMat);
  interiorFloors.push({
    minX: -2.45,
    maxX: 2.45,
    minZ: 24.55,
    maxZ: 28.55,
    y: FLIGHT_DECK_LOCAL_Y,
  });
  // 2) Side Catwalk Floors flanking stairwell (z: 20.6..24.6)
  for (const side of [-1, 1] as const) {
    const sx = side * 1.92;
    addIntBox(1.48, 0.16, 4.1, sx, FLIGHT_DECK_LOCAL_Y - 0.08, 22.6, cargoDeckMat);
    interiorFloors.push({
      minX: side > 0 ? 1.18 : -2.62,
      maxX: side > 0 ? 2.62 : -1.18,
      minZ: 20.55,
      maxZ: 24.65,
      y: FLIGHT_DECK_LOCAL_Y,
    });
    // Brass safety rail along stairwell edge on upper deck
    addIntBox(0.07, 0.96, 4.05, side * 1.18, FLIGHT_DECK_LOCAL_Y + 0.48, 22.6, mats.agedBrass);
    interiorColliders.push({
      minX: side * 1.18 - 0.08,
      maxX: side * 1.18 + 0.08,
      minZ: 20.55,
      maxZ: 24.6,
      minY: FLIGHT_DECK_LOCAL_Y - 0.1,
      maxY: FLIGHT_DECK_LOCAL_Y + 1.3,
    });
  }
  // 3) Aft Flight Engineer & Navigator Deck (z: 14.0..20.6)
  addIntBox(5.45, 0.16, 6.65, 0, FLIGHT_DECK_LOCAL_Y - 0.08, 17.3, cargoDeckMat);
  interiorFloors.push({
    minX: -2.62,
    maxX: 2.62,
    minZ: 14.05,
    maxZ: 20.65,
    y: FLIGHT_DECK_LOCAL_Y,
  });
  // Safety rail across aft edge of stairwell opening (z = 20.6)
  addIntBox(2.42, 0.96, 0.07, 0, FLIGHT_DECK_LOCAL_Y + 0.48, 20.62, mats.agedBrass);
  // Aft Flight Deck Bulkhead (z = 13.95)
  addIntBox(5.6, 3.2, 0.24, 0, FLIGHT_DECK_LOCAL_Y + 1.6, 13.95, birchMat, 0, 0, 0, true);
  // Wing-root internal inspection hatch detail on aft Flight Deck bulkhead
  addIntBox(1.15, 1.85, 0.1, 0, FLIGHT_DECK_LOCAL_Y + 0.96, 14.1, birchRibMat);
  addIntBox(0.14, 0.14, 0.12, 0.38, FLIGHT_DECK_LOCAL_Y + 0.96, 14.16, mats.agedBrass);

  // Pilot & Co-Pilot Instruments, Twin Control Yokes & 8 Animated Brass Throttle Levers!
  // Angled glowing instrument panel console (z = 27.95, y = 5.45..6.42)
  addIntBox(3.4, 0.92, 0.62, 0, FLIGHT_DECK_LOCAL_Y + 0.46, 27.98, duramoldTrimMat, 0, 0, 0, true);
  const instFace = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(3.12, 0.64)), instPanelMat);
  instFace.position.set(0, FLIGHT_DECK_LOCAL_Y + 0.68, 27.64);
  instFace.rotation.y = Math.PI;
  instFace.rotation.x = 0.22;
  staticIntBuilder.add(instFace);

  // Central Throttle Pedestal between Pilot & Co-Pilot
  addIntBox(0.56, 0.88, 1.15, 0, FLIGHT_DECK_LOCAL_Y + 0.44, 27.1, duramoldTrimMat, 0, 0, 0, true);
  const throttleLeversGroup = new THREE.Group();
  throttleLeversGroup.position.set(0, FLIGHT_DECK_LOCAL_Y + 0.86, 27.15);
  for (let tl = 0; tl < 8; tl++) {
    const lx = -0.21 + (tl / 7) * 0.42;
    const stem = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.26, 6)), mats.agedBrass);
    stem.position.set(lx, 0.13, 0);
    const knob = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.026, 6, 6)), mats.velvetCrimson);
    knob.position.set(lx, 0.27, 0);
    throttleLeversGroup.add(stem, knob);
  }
  rootGroup.add(throttleLeversGroup);

  // Pilot (+X port) and Co-Pilot (-X starboard) seats & twin control yokes
  for (const side of [-1, 1] as const) {
    const px = side * 0.96;
    // Control column + U-yoke
    addIntBox(0.09, 0.82, 0.09, px, FLIGHT_DECK_LOCAL_Y + 0.41, 27.25, mats.rustedIron);
    addIntBox(0.46, 0.08, 0.08, px, FLIGHT_DECK_LOCAL_Y + 0.82, 27.18, mats.carTire);
    addIntBox(0.07, 0.24, 0.07, px - 0.2, FLIGHT_DECK_LOCAL_Y + 0.94, 27.18, mats.carTire);
    addIntBox(0.07, 0.24, 0.07, px + 0.2, FLIGHT_DECK_LOCAL_Y + 0.94, 27.18, mats.carTire);

    // Aviator leather captain's chair
    addIntBox(0.58, 0.12, 0.56, px, FLIGHT_DECK_LOCAL_Y + 0.46, 26.55, mats.carInteriorLeather);
    addIntBox(0.56, 0.68, 0.12, px, FLIGHT_DECK_LOCAL_Y + 0.82, 26.28, mats.carInteriorLeather);
    addIntBox(0.18, 0.42, 0.18, px, FLIGHT_DECK_LOCAL_Y + 0.21, 26.55, mats.rustedIron);
  }
  // Keep player cleanly behind the cockpit console & seats (can still walk right up to z = 26.0 for a panoramic view!)
  interiorColliders.push({
    minX: -2.5,
    maxX: 2.5,
    minZ: 26.18,
    maxZ: 29.2,
    minY: FLIGHT_DECK_LOCAL_Y - 0.1,
    maxY: FLIGHT_DECK_LOCAL_Y + 2.8,
  });

  // Flight Engineer's Desk (starboard aft, x = -2.05, z = 16.2..19.4) + Navigator's Chart Table (port aft, x = +2.05)
  addIntBox(0.74, 0.86, 2.8, -2.18, FLIGHT_DECK_LOCAL_Y + 0.43, 17.6, birchRibMat, 0, 0, 0, true);
  const engFace = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(2.4, 0.56)), instPanelMat);
  engFace.position.set(-2.52, FLIGHT_DECK_LOCAL_Y + 1.12, 17.6);
  engFace.rotation.y = Math.PI * 0.5;
  staticIntBuilder.add(engFace);
  interiorColliders.push({
    minX: -2.65,
    maxX: -1.75,
    minZ: 16.1,
    maxZ: 19.1,
    minY: FLIGHT_DECK_LOCAL_Y - 0.1,
    maxY: FLIGHT_DECK_LOCAL_Y + 2.0,
  });

  addIntBox(0.84, 0.86, 2.3, 2.12, FLIGHT_DECK_LOCAL_Y + 0.43, 17.4, birchRibMat, 0, 0, 0, true);
  addIntBox(0.62, 0.03, 1.55, 2.12, FLIGHT_DECK_LOCAL_Y + 0.88, 17.4, mats.letterParchment);
  interiorColliders.push({
    minX: 1.66,
    maxX: 2.65,
    minZ: 16.15,
    maxZ: 18.65,
    minY: FLIGHT_DECK_LOCAL_Y - 0.1,
    maxY: FLIGHT_DECK_LOCAL_Y + 2.0,
  });

  // Cabin ceiling lamp globes (visual fixtures for warm interior lights)
  const cabinLightLocals = [
    { x: 0, y: CARGO_DECK_LOCAL_Y + 2.62, z: 2.0, color: 0xffcf88, range: 18, intensity: 1.65 },
    { x: 0, y: CARGO_DECK_LOCAL_Y + 2.62, z: 16.8, color: 0xffd28c, range: 16, intensity: 1.7 },
    { x: 0, y: FLIGHT_DECK_LOCAL_Y + 2.72, z: 20.2, color: 0xffc676, range: 16, intensity: 1.5 },
  ];
  for (const cl of cabinLightLocals) {
    const bulb = new THREE.Mesh(trackTmp(new THREE.SphereGeometry(0.16, 8, 6)), cabinBulbMat);
    bulb.position.set(cl.x, cl.y, cl.z);
    staticIntBuilder.add(bulb);
  }

  // Interior perimeter wall colliders (Lower Cargo Hold & Upper Flight Deck)
  // Port lower wall (solid)
  interiorColliders.push({
    minX: 3.12,
    maxX: 4.1,
    minZ: -10.5,
    maxZ: 26.0,
    minY: CARGO_DECK_LOCAL_Y - 0.2,
    maxY: FLIGHT_DECK_LOCAL_Y - 0.1,
  });
  // Starboard lower wall (split around the boarding door opening z in [18.35, 21.25]!)
  interiorColliders.push({
    minX: -4.1,
    maxX: -3.12,
    minZ: -10.5,
    maxZ: 18.35,
    minY: CARGO_DECK_LOCAL_Y - 0.2,
    maxY: FLIGHT_DECK_LOCAL_Y - 0.1,
  });
  interiorColliders.push({
    minX: -4.1,
    maxX: -3.12,
    minZ: 21.25,
    maxZ: 26.0,
    minY: CARGO_DECK_LOCAL_Y - 0.2,
    maxY: FLIGHT_DECK_LOCAL_Y - 0.1,
  });
  // Lower aft & forward bulkheads
  interiorColliders.push({
    minX: -4.0,
    maxX: 4.0,
    minZ: -10.6,
    maxZ: -9.75,
    minY: CARGO_DECK_LOCAL_Y - 0.2,
    maxY: FLIGHT_DECK_LOCAL_Y - 0.1,
  });
  interiorColliders.push({
    minX: -4.0,
    maxX: 4.0,
    minZ: 25.15,
    maxZ: 26.2,
    minY: CARGO_DECK_LOCAL_Y - 0.2,
    maxY: FLIGHT_DECK_LOCAL_Y - 0.1,
  });
  // Upper Flight Deck perimeter walls
  interiorColliders.push({
    minX: 2.52,
    maxX: 3.4,
    minZ: 13.5,
    maxZ: 29.0,
    minY: FLIGHT_DECK_LOCAL_Y - 0.15,
    maxY: FLIGHT_DECK_LOCAL_Y + 3.2,
  });
  interiorColliders.push({
    minX: -3.4,
    maxX: -2.52,
    minZ: 13.5,
    maxZ: 29.0,
    minY: FLIGHT_DECK_LOCAL_Y - 0.15,
    maxY: FLIGHT_DECK_LOCAL_Y + 3.2,
  });
  interiorColliders.push({
    minX: -3.2,
    maxX: 3.2,
    minZ: 13.4,
    maxZ: 14.12,
    minY: FLIGHT_DECK_LOCAL_Y - 0.15,
    maxY: FLIGHT_DECK_LOCAL_Y + 3.2,
  });
  // Aft stairwell lip rail collider (keeps player on upper deck from walking back into stairwell hole at z = 20.6)
  interiorColliders.push({
    minX: -1.18,
    maxX: 1.18,
    minZ: 20.48,
    maxZ: 20.72,
    minY: FLIGHT_DECK_LOCAL_Y - 0.05,
    maxY: FLIGHT_DECK_LOCAL_Y + 1.3,
  });

  // --------------------------------------------------------------------------
  // 2D. ANIMATED STARBOARD BOARDING DOOR & RETRACTABLE GANGWAY BRIDGE
  // --------------------------------------------------------------------------
  const boardingDoorPivot = new THREE.Group();
  boardingDoorPivot.position.set(-3.62, CARGO_DECK_LOCAL_Y + 1.18, 18.42);
  const doorSlab = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.22, 2.32, 2.78)), duramoldMat);
  doorSlab.position.set(0, 0, 1.39);
  const doorTrim = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.26, 2.26, 0.12)), mats.agedBrass);
  doorTrim.position.set(0, 0, 2.72);
  boardingDoorPivot.add(doorSlab, doorTrim);
  rootGroup.add(boardingDoorPivot);

  // Fold-down boarding bridge spanning from hull sill (x=-3.65) onto Pier 58 finger dock (x=-4.65 -> world x=144.65!)
  const gangwayPivot = new THREE.Group();
  gangwayPivot.position.set(-3.45, CARGO_DECK_LOCAL_Y - 0.04, BOARDING_DOOR_LOCAL_Z);
  const gangwayDeck = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.38, 0.12, 2.55)), mats.weatheredWood);
  gangwayDeck.position.set(-0.69, 0, 0);
  gangwayPivot.add(gangwayDeck);
  for (const gz of [-1.22, 1.22]) {
    const gRail = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.34, 0.08, 0.08)), mats.agedBrass);
    gRail.position.set(-0.67, 0.92, gz);
    const gPost = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, 0.92, 0.08)), mats.rustedIron);
    gPost.position.set(-1.26, 0.46, gz);
    gangwayPivot.add(gRail, gPost);
  }
  rootGroup.add(gangwayPivot);

  // --------------------------------------------------------------------------
  // 2E. ANIMATED WATER WAKE & PLANING SPRAY RIBBONS (on harbor takeoff/landing)
  // --------------------------------------------------------------------------
  const wakeGroup = new THREE.Group();
  const wakeRibbonGeo = regGeo(new THREE.PlaneGeometry(5.5, 48.0));
  wakeRibbonGeo.rotateX(-Math.PI * 0.5);
  for (const side of [-1, 1] as const) {
    const wMesh = new THREE.Mesh(wakeRibbonGeo, wakeFoamMat);
    wMesh.position.set(side * 6.5, 0.14, -22.0);
    wMesh.rotation.y = side * 0.22;
    wakeGroup.add(wMesh);
  }
  const centerWake = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(8.5, 58.0)).rotateX(-Math.PI * 0.5), wakeFoamMat);
  centerWake.position.set(0, 0.12, -30.0);
  wakeGroup.add(centerWake);
  // Twin foaming spray plumes beside the planing step
  const sprayGeo = regGeo(new THREE.PlaneGeometry(3.8, 12.0));
  for (const side of [-1, 1] as const) {
    const sMesh = new THREE.Mesh(sprayGeo, wakeFoamMat);
    sMesh.position.set(side * 5.2, 1.6, 1.0);
    sMesh.rotation.y = side * 0.62;
    sMesh.rotation.z = side * 0.45;
    wakeGroup.add(sMesh);
  }
  wakeGroup.visible = false;
  rootGroup.add(wakeGroup);

  // Bake static exterior & interior groups by material for ultra-low draw calls!
  const bakedExtParts = bakeGroupToParts(staticExtBuilder, regGeo);
  const bakedIntParts = bakeGroupToParts(staticIntBuilder, regGeo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

  const extMeshGroup = new THREE.Group();
  for (let i = 0; i < bakedExtParts.length; i++) {
    const p = bakedExtParts[i];
    const m = new THREE.Mesh(p.geo, p.mat);
    m.frustumCulled = false;
    extMeshGroup.add(m);
  }
  rootGroup.add(extMeshGroup);

  const intMeshGroup = new THREE.Group();
  for (let i = 0; i < bakedIntParts.length; i++) {
    const p = bakedIntParts[i];
    const m = new THREE.Mesh(p.geo, p.mat);
    m.frustumCulled = false;
    intMeshGroup.add(m);
  }
  rootGroup.add(intMeshGroup);

  // Build watertight CCW outward exterior & windowed interior shadow templates
  const exteriorOccluderTemplate: OccluderTemplate = buildOccluderTemplate(extOccPos, extOccIdx);
  const interiorOccluderTemplate: OccluderTemplate = buildOccluderTemplate(intOccPos, intOccIdx);

  // Shadow proxy group synced to rootGroup's transform (integrated into ShadowVolumeSystem)
  const shadowGroup = new THREE.Group();
  shadowGroup.name = 'SpruceGooseShadowProxy';
  shadowGroup.rotation.order = 'YXZ';
  shadowGroup.userData.customTemplate = exteriorOccluderTemplate;
  shadowGroup.userData.interiorTemplate = interiorOccluderTemplate;
  shadowGroup.userData.useInteriorTemplate = false;
  shadowGroup.userData.shadowExtrudeDist = 660;
  shadowGroup.userData.shadowSurfaceBias = 0.095;
  shadowGroup.userData.airshipEnabled = true;

  // ==========================================================================
  // 3. GRAND FLIGHT CIRCUIT SPLINE (HARBOR -> METROPOLIS -> COLOSSUS -> HARBOR)
  // ==========================================================================
  // Takeoff run: (175, -2.2, 378) -> liftoff at (595, 5.0, 588) heading ESE (dx=+420, dz=+210 -> yaw ≈ 1.107 rad)
  // Landing touchdown: (335, -1.0, 472) heading WNW toward (156, -2.2, 386) (dx=-179, dz=-86 -> yaw ≈ -2.018 rad)
  // Every waypoint stays well clear of Empire State ((70,-210), maxY=329m), Chrysler ((-210,-210), maxY=142m),
  // circling airships (y=41m & 118m), and the Ocean Colossus ((0,300,1650), halfLen=380m)!
  const circuitWaypoints: THREE.Vector3[] = [
    new THREE.Vector3(595, 5.0, 588), // 0: Liftoff over open harbor
    new THREE.Vector3(820, 62.0, 680), // 1: Climbing east-southeast over harbor mouth
    new THREE.Vector3(960, 142.0, 320), // 2: Banking north along eastern bay
    new THREE.Vector3(780, 196.0, -290), // 3: East Metropolis skyline & Crystal Palace flyby
    new THREE.Vector3(440, 224.0, -680), // 4: Northeast downtown panorama
    new THREE.Vector3(-120, 238.0, -760), // 5: North Metropolis skyline crest (clear of Empire State!)
    new THREE.Vector3(-590, 220.0, -440), // 6: Northwest sweep past Chrysler Complex
    new THREE.Vector3(-680, 198.0, 140), // 7: West harbor & Titanic aerial overlook
    new THREE.Vector3(-560, 232.0, 960), // 8: Heading south over moonlit ocean toward Colossus
    new THREE.Vector3(-490, 295.0, 1660), // 9: Passing illuminated port flank of Ocean Colossus!
    new THREE.Vector3(-250, 336.0, 2140), // 10: Sweeping behind Colossus's massive stern
    new THREE.Vector3(240, 338.0, 2170), // 11: Rounding behind Colossus stern (clear of 760 m hull!)
    new THREE.Vector3(530, 304.0, 1700), // 12: Banking past Colossus's starboard gantries & spotlights
    new THREE.Vector3(610, 205.0, 1080), // 13: Returning north toward glowing Metropolis skyline
    new THREE.Vector3(585, 84.0, 645), // 14: Base turn onto final harbor approach
    new THREE.Vector3(445, 22.0, 526), // 15: Short final descending smoothly toward harbor water
    new THREE.Vector3(335, -1.0, 472), // 16: Gentle water touchdown!
  ];
  const circuitCurve = buildArcLengthCurve(circuitWaypoints, 720);

  // Taxi turn spline: backs out to (140, 336) facing North (yaw=pi), then curves smoothly onto
  // takeoff run start (175, 378) facing ESE (yaw = atan2(420, 210) = 1.10715 rad).
  const TAKEOFF_START_X = 175.0;
  const TAKEOFF_START_Z = 378.0;
  const TAKEOFF_END_X = 595.0;
  const TAKEOFF_END_Z = 588.0;
  const TAKEOFF_YAW = Math.atan2(TAKEOFF_END_X - TAKEOFF_START_X, TAKEOFF_END_Z - TAKEOFF_START_Z); // ~1.107 rad

  const LANDING_START_X = 335.0;
  const LANDING_START_Z = 472.0;
  const LANDING_END_X = 156.0;
  const LANDING_END_Z = 386.0;
  const LANDING_YAW = Math.atan2(LANDING_END_X - LANDING_START_X, LANDING_END_Z - LANDING_START_Z); // ~-2.018 rad

  const PULLBACK_Z = 336.0;

  // ==========================================================================
  // 4. SIMULATION STATE & SCRATCH VECTORS
  // ==========================================================================
  const status: SpruceGooseStatus = {
    phase: 'DOCKED',
    phaseLabel: 'Pier 58 · Boarding Open',
    secondsToDeparture: T_DOCKED_END,
    isBoardable: true,
    doorOpen: 1.0,
    engineRpm: 0,
    powerLoad: 0,
    waterSplash: 0,
    speedMps: 0,
    altitudeM: 0,
    worldX: SPRUCE_GOOSE_DOCK_X,
    worldY: SPRUCE_GOOSE_DOCK_Y,
    worldZ: SPRUCE_GOOSE_DOCK_Z,
    yaw: SPRUCE_GOOSE_DOCK_YAW,
    pitch: 0,
    roll: 0,
  };

  let smoothYaw = SPRUCE_GOOSE_DOCK_YAW;
  let smoothPitch = 0;
  let smoothRoll = 0;
  let initialized = false;
  let renderEnabled = true;
  const propAngles = new Float32Array(8);

  const _posCurr = new THREE.Vector3();
  const _posNext = new THREE.Vector3();
  const _posPrev = new THREE.Vector3();
  const _invWorldMat = new THREE.Matrix4();
  const _tempVec = new THREE.Vector3();
  const _lightPos = new THREE.Vector3();
  const _lightDir = new THREE.Vector3();
  const _localConeOrigin = new THREE.Vector3();
  const _localConeDir = new THREE.Vector3();
  const _localConeScratch: ConeLightData = {
    id: 'spruce_goose_local_scratch',
    origin: _localConeOrigin,
    direction: _localConeDir,
    color: 0xffffff,
    intensity: 1,
    range: 10,
    cosOuter: 0,
    cosInner: 0.5,
    sinOuter: 1,
    isUnderground: false,
    isAirshipLight: true,
  };
  const _occWorldMat = new THREE.Matrix4();

  const searchlightPool: ConeLightData[] = [
    {
      id: 'spruce_goose_landing_starboard',
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, -0.14, 1),
      color: 0xffe4b4,
      intensity: 0,
      range: 135,
      cosOuter: Math.cos(0.24),
      cosInner: Math.cos(0.11),
      sinOuter: Math.sin(0.24),
      isUnderground: false,
    },
    {
      id: 'spruce_goose_landing_port',
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, -0.14, 1),
      color: 0xffe4b4,
      intensity: 0,
      range: 135,
      cosOuter: Math.cos(0.24),
      cosInner: Math.cos(0.11),
      sinOuter: Math.sin(0.24),
      isUnderground: false,
    },
  ];
  const interiorLightPool: ConeLightData[] = cabinLightLocals.map((cl, idx) => ({
    id: `spruce_goose_cabin_${idx}`,
    origin: new THREE.Vector3(),
    direction: new THREE.Vector3(0, -1, 0),
    color: cl.color,
    intensity: cl.intensity,
    range: cl.range,
    cosOuter: Math.cos(1.38),
    cosInner: Math.cos(0.75),
    sinOuter: Math.sin(1.38),
    isUnderground: false,
    isAirshipLight: true,
  }));

  function lerpAngle(a: number, b: number, t: number): number {
    const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a));
    return a + diff * t;
  }

  function update(
    elapsed: number,
    delta: number,
    playerPos: THREE.Vector3,
    playerAboard: boolean,
    shadowVolumesOn: boolean
  ): SpruceGooseStatus {
    const dt = Math.min(Math.max(delta, 0.001), 0.1);
    const tCycle = ((elapsed % SPRUCE_GOOSE_CYCLE_DURATION) + SPRUCE_GOOSE_CYCLE_DURATION) % SPRUCE_GOOSE_CYCLE_DURATION;

    let wx = SPRUCE_GOOSE_DOCK_X;
    let wy = SPRUCE_GOOSE_DOCK_Y;
    let wz = SPRUCE_GOOSE_DOCK_Z;
    let targetYaw = SPRUCE_GOOSE_DOCK_YAW;
    let targetPitch = 0;
    let targetRoll = 0;
    let doorOpen = 0;
    let engineRpm = 0;
    let powerLoad = 0;
    let waterSplash = 0;
    let speedMps = 0;
    let phase: SpruceGoosePhase = 'DOCKED';
    let phaseLabel = 'Pier 58 · Boarding Open';
    let landingLightStrength = 0;
    let reverseThrottle = false;

    const bob = Math.sin(elapsed * 1.15) * 0.045;
    const rollBob = Math.sin(elapsed * 0.82 + 0.7) * 0.004;

    if (tCycle < T_DOCKED_END) {
      // 1. DOCKED AT PIER 58 (0 .. 110 s)
      phase = 'DOCKED';
      const rem = Math.max(0, Math.ceil(T_DOCKED_END - tCycle));
      const mm = Math.floor(rem / 60);
      const ss = String(rem % 60).padStart(2, '0');
      phaseLabel = `Pier 58 · Departs in ${mm}:${ss}`;
      wx = SPRUCE_GOOSE_DOCK_X;
      wy = SPRUCE_GOOSE_DOCK_Y + bob;
      wz = SPRUCE_GOOSE_DOCK_Z;
      targetYaw = SPRUCE_GOOSE_DOCK_YAW;
      targetRoll = rollBob;
      doorOpen = 1.0;
      engineRpm = 0;
      powerLoad = 0;
    } else if (tCycle < T_POWERUP_END) {
      // 2. POWER UP — Hatch closes, 8 radial engines cough and spool up (110 .. 126 s)
      phase = 'POWER_UP';
      phaseLabel = 'Spruce Goose · Starting 8 Radial Engines';
      const u = (tCycle - T_DOCKED_END) / (T_POWERUP_END - T_DOCKED_END);
      wx = SPRUCE_GOOSE_DOCK_X;
      wy = SPRUCE_GOOSE_DOCK_Y + bob * (1 - u * 0.3);
      wz = SPRUCE_GOOSE_DOCK_Z;
      targetYaw = SPRUCE_GOOSE_DOCK_YAW;
      targetRoll = rollBob;
      doorOpen = 1.0 - smoothstep01(u / 0.25);
      engineRpm = smoothstep01((u - 0.14) / 0.86) * 0.42;
      powerLoad = smoothstep01((u - 0.2) / 0.8) * 0.32;
      landingLightStrength = smoothstep01((u - 0.55) / 0.35);
    } else if (tCycle < T_PULLBACK_END) {
      // 3. PULL BACK — Reversible-pitch propellers pull smoothly backward from Pier 58 (126 .. 142 s)
      phase = 'PULL_BACK';
      phaseLabel = 'Spruce Goose · Pulling Back from Pier 58';
      const dur = T_PULLBACK_END - T_POWERUP_END;
      const u = (tCycle - T_POWERUP_END) / dur;
      const s = smootherstep01(u);
      const dsdu = 30 * u * u * (1 - u) * (1 - u); // derivative of smootherstep
      wx = SPRUCE_GOOSE_DOCK_X;
      wy = SPRUCE_GOOSE_DOCK_Y + bob;
      wz = THREE.MathUtils.lerp(SPRUCE_GOOSE_DOCK_Z, PULLBACK_Z, s);
      targetYaw = SPRUCE_GOOSE_DOCK_YAW;
      targetPitch = -0.008 * Math.sin(u * Math.PI);
      targetRoll = rollBob;
      speedMps = (dsdu * (PULLBACK_Z - SPRUCE_GOOSE_DOCK_Z)) / dur;
      engineRpm = 0.42 + 0.26 * Math.sin(u * Math.PI);
      powerLoad = 0.45 + 0.25 * Math.sin(u * Math.PI);
      waterSplash = 0.32 * Math.sin(u * Math.PI);
      landingLightStrength = 1.0;
      reverseThrottle = true;
    } else if (tCycle < T_TURN_END) {
      // 4. TAXI TURN — Swing in open harbor water onto ESE takeoff heading (142 .. 156 s)
      phase = 'TAXI_TURN';
      phaseLabel = 'Spruce Goose · Aligning for Harbor Takeoff';
      const dur = T_TURN_END - T_PULLBACK_END;
      const u = (tCycle - T_PULLBACK_END) / dur;
      const s = smoothstep01(u);
      // Smooth arc from (140, 336) to (175, 378) while rotating yaw from pi -> TAKEOFF_YAW (1.107)
      wx = THREE.MathUtils.lerp(SPRUCE_GOOSE_DOCK_X, TAKEOFF_START_X, s);
      wz = THREE.MathUtils.lerp(PULLBACK_Z, TAKEOFF_START_Z, s) + Math.sin(u * Math.PI) * 10.0;
      wy = SPRUCE_GOOSE_DOCK_Y + bob;
      targetYaw = lerpAngle(SPRUCE_GOOSE_DOCK_YAW, TAKEOFF_YAW, s);
      targetRoll = 0.018 * Math.sin(u * Math.PI);
      speedMps = 4.2;
      engineRpm = THREE.MathUtils.lerp(0.45, 0.62, u);
      powerLoad = THREE.MathUtils.lerp(0.35, 0.55, u);
      waterSplash = 0.28;
      landingLightStrength = 1.0;
    } else if (tCycle < T_TAKEOFF_END) {
      // 5. TAKEOFF RUN ACROSS HARBOR — Full 8-engine roar, planing step, liftoff! (156 .. 174 s)
      phase = 'TAKEOFF_RUN';
      const dur = T_TAKEOFF_END - T_TURN_END;
      const u = (tCycle - T_TURN_END) / dur;
      // Smooth acceleration curve (distance fraction s(u) with gentle start, brisk finish matching circuit speed)
      const s = 0.14 * u + 0.86 * u * u;
      const dsdu = 0.14 + 1.72 * u;
      const totalRunDist = Math.hypot(
        TAKEOFF_END_X - TAKEOFF_START_X,
        TAKEOFF_END_Z - TAKEOFF_START_Z
      );
      wx = THREE.MathUtils.lerp(TAKEOFF_START_X, TAKEOFF_END_X, s);
      wz = THREE.MathUtils.lerp(TAKEOFF_START_Z, TAKEOFF_END_Z, s);
      targetYaw = TAKEOFF_YAW;
      speedMps = (dsdu * totalRunDist) / dur;

      // Rise onto planing step (u: 0.25..0.78), then rotate & lift off water (u: 0.78..1.0)!
      const stepT = smoothstep01((u - 0.2) / 0.55);
      const liftT = smootherstep01((u - 0.76) / 0.24);
      wy = WATER_LEVEL_Y + stepT * 1.15 + liftT * 6.05;
      targetPitch = stepT * 0.045 + liftT * 0.13;
      engineRpm = THREE.MathUtils.lerp(0.62, 1.0, smoothstep01(u / 0.35));
      powerLoad = THREE.MathUtils.lerp(0.55, 1.0, smoothstep01(u / 0.28));
      waterSplash = Math.sin(THREE.MathUtils.clamp(u / 0.86, 0, 1) * Math.PI) * (1.0 - liftT);
      landingLightStrength = 1.0;
      phaseLabel =
        liftT > 0.12
          ? 'Spruce Goose · Liftoff over Metropolis Harbor'
          : 'Spruce Goose · Full-Power Harbor Takeoff';
    } else if (tCycle < T_CIRCUIT_END) {
      // 6. GRAND SCENIC CIRCUIT AROUND METROPOLIS & OCEAN COLOSSUS (174 .. 260 s)
      phase = 'FLIGHT_CIRCUIT';
      const dur = T_CIRCUIT_END - T_TAKEOFF_END;
      const u = (tCycle - T_TAKEOFF_END) / dur;
      // Gentle speed profile: climb-out accelerates smoothly, cruises majestically, decelerates on final
      const speedShape = u - 0.045 * Math.sin(u * Math.PI * 2) * (1 - Math.abs(u - 0.5));
      const dist = THREE.MathUtils.clamp(speedShape, 0, 1) * circuitCurve.totalLength;
      const epsDist = 18.0;

      const uMid = evalArcLengthU(circuitCurve, dist);
      const uPrev = evalArcLengthU(circuitCurve, Math.max(0, dist - epsDist));
      const uNext = evalArcLengthU(circuitCurve, Math.min(circuitCurve.totalLength, dist + epsDist));

      circuitCurve.curve.getPoint(uMid, _posCurr);
      circuitCurve.curve.getPoint(uPrev, _posPrev);
      circuitCurve.curve.getPoint(uNext, _posNext);

      wx = _posCurr.x;
      wy = _posCurr.y;
      wz = _posCurr.z;

      const dx = _posNext.x - _posPrev.x;
      const dy = _posNext.y - _posPrev.y;
      const dz = _posNext.z - _posPrev.z;
      const horiz = Math.max(1e-4, Math.hypot(dx, dz));
      targetYaw = Math.atan2(dx, dz);
      targetPitch = THREE.MathUtils.clamp(Math.atan2(dy, horiz), -0.22, 0.24);

      // Compute signed yaw curvature for realistic coordinated aerodynamic banking
      const yawPrev = Math.atan2(_posCurr.x - _posPrev.x, _posCurr.z - _posPrev.z);
      const yawNext = Math.atan2(_posNext.x - _posCurr.x, _posNext.z - _posCurr.z);
      const dYaw = Math.atan2(Math.sin(yawNext - yawPrev), Math.cos(yawNext - yawPrev));
      const curvature = dYaw / Math.max(8.0, epsDist);
      speedMps = circuitCurve.totalLength / dur;
      // Left turn (dYaw > 0) banks port wing down (roll < 0); right turn banks starboard wing down (roll > 0)
      targetRoll = THREE.MathUtils.clamp(-curvature * speedMps * 0.42, -0.34, 0.34);

      engineRpm = u < 0.14 ? 0.96 : u > 0.86 ? 0.72 : 0.88;
      powerLoad = u < 0.14 ? 0.92 : u > 0.86 ? 0.56 : 0.78;
      landingLightStrength = u < 0.12 ? 1.0 - u / 0.12 : u > 0.82 ? (u - 0.82) / 0.18 : 0.0;

      if (u < 0.12) phaseLabel = 'Spruce Goose · Climbing over Metropolis Harbor';
      else if (u < 0.44) phaseLabel = 'Spruce Goose · Metropolis Skyline Circuit';
      else if (u < 0.54) phaseLabel = 'Spruce Goose · Outbound toward Ocean Colossus';
      else if (u < 0.78) phaseLabel = 'Spruce Goose · Orbiting Ocean Colossus';
      else if (u < 0.90) phaseLabel = 'Spruce Goose · Returning to Metropolis Harbor';
      else phaseLabel = 'Spruce Goose · Final Approach to Harbor';
    } else if (tCycle < T_LANDING_END) {
      // 7. HARBOR WATER LANDING & ROLLOUT (260 .. 276 s)
      phase = 'LANDING_ROLLOUT';
      phaseLabel = 'Spruce Goose · Harbor Water Landing';
      const dur = T_LANDING_END - T_CIRCUIT_END;
      const u = (tCycle - T_CIRCUIT_END) / dur;
      // Smooth deceleration along (335, 472) -> (156, 386)
      const s = 1.0 - (1.0 - u) * (1.0 - u);
      const dsdu = 2.0 * (1.0 - u);
      const rollDist = Math.hypot(
        LANDING_END_X - LANDING_START_X,
        LANDING_END_Z - LANDING_START_Z
      );
      wx = THREE.MathUtils.lerp(LANDING_START_X, LANDING_END_X, s);
      wz = THREE.MathUtils.lerp(LANDING_START_Z, LANDING_END_Z, s);
      targetYaw = LANDING_YAW;
      speedMps = (dsdu * rollDist) / dur;

      // Settle smoothly from planing step (-1.0) down to displacement depth (-2.2)
      const settle = smoothstep01(u / 0.65);
      wy = THREE.MathUtils.lerp(-1.0, WATER_LEVEL_Y, settle) + bob * settle;
      targetPitch = (1.0 - settle) * 0.07;
      targetRoll = rollBob * settle;
      engineRpm = THREE.MathUtils.lerp(0.68, 0.42, u);
      powerLoad = THREE.MathUtils.lerp(0.52, 0.28, u);
      waterSplash = (1.0 - u * 0.85) * 0.92;
      landingLightStrength = 1.0;
    } else {
      // 8. TAXI BACK TO PIER 58 BERTH & ENGINE SHUTDOWN (276 .. 300 s)
      phase = 'TAXI_TO_PIER';
      const dur = SPRUCE_GOOSE_CYCLE_DURATION - T_LANDING_END;
      const u = (tCycle - T_LANDING_END) / dur;
      if (u < 0.45) {
        // Swing smoothly from (156, 386) onto pier approach centerline (140, 326) facing North (yaw = pi)
        const v = smoothstep01(u / 0.45);
        wx = THREE.MathUtils.lerp(LANDING_END_X, SPRUCE_GOOSE_DOCK_X, v);
        wz = THREE.MathUtils.lerp(LANDING_END_Z, 326.0, v);
        targetYaw = lerpAngle(LANDING_YAW, SPRUCE_GOOSE_DOCK_YAW, v);
        speedMps = 5.6;
        engineRpm = 0.44;
        powerLoad = 0.3;
        waterSplash = 0.25;
        landingLightStrength = 1.0;
        phaseLabel = 'Spruce Goose · Taxiing to Pier 58';
      } else {
        // Glide straight north into Pier 58 berth (326 -> 262), feather props, open boarding gangway
        const v = smootherstep01((u - 0.45) / 0.55);
        wx = SPRUCE_GOOSE_DOCK_X;
        wz = THREE.MathUtils.lerp(326.0, SPRUCE_GOOSE_DOCK_Z, v);
        targetYaw = SPRUCE_GOOSE_DOCK_YAW;
        speedMps = (1.0 - v) * 5.2;
        const shutT = smoothstep01((u - 0.72) / 0.22);
        engineRpm = 0.42 * (1.0 - shutT);
        powerLoad = 0.26 * (1.0 - shutT);
        waterSplash = 0.18 * (1.0 - v);
        landingLightStrength = 1.0 - shutT;
        doorOpen = smoothstep01((u - 0.88) / 0.12);
        phaseLabel =
          doorOpen > 0.5
            ? 'Pier 58 · Boarding Open'
            : 'Spruce Goose · Docking at Pier 58';
      }
      wy = SPRUCE_GOOSE_DOCK_Y + bob;
      targetRoll = rollBob;
    }

    if (!initialized) {
      smoothYaw = targetYaw;
      smoothPitch = targetPitch;
      smoothRoll = targetRoll;
      initialized = true;
    } else {
      const angDamp = 1 - Math.exp(-5.5 * dt);
      smoothYaw = lerpAngle(smoothYaw, targetYaw, angDamp);
      smoothPitch = THREE.MathUtils.damp(smoothPitch, targetPitch, 4.8, dt);
      smoothRoll = THREE.MathUtils.damp(smoothRoll, targetRoll, 3.8, dt);
    }

    // Apply transform to aircraft root & shadow proxy (note: -smoothPitch pitches +Z nose UP!)
    rootGroup.position.set(wx, wy, wz);
    rootGroup.rotation.set(-smoothPitch, smoothYaw, smoothRoll, 'YXZ');
    rootGroup.updateMatrixWorld(true);

    shadowGroup.position.copy(rootGroup.position);
    shadowGroup.rotation.copy(rootGroup.rotation);
    shadowGroup.userData.useInteriorTemplate = playerAboard;
    shadowGroup.userData.airshipEnabled = renderEnabled;
    shadowGroup.visible = renderEnabled;
    shadowGroup.updateMatrixWorld(false);

    // Animate 8 Hamilton Standard propellers (staggered pair startup during POWER_UP!)
    for (let i = 0; i < 8; i++) {
      const pairIdx = enginePairIndex[i];
      let indRpm = engineRpm;
      if (phase === 'POWER_UP') {
        const u = (tCycle - T_DOCKED_END) / (T_POWERUP_END - T_DOCKED_END);
        const startGate = 0.12 + pairIdx * 0.16;
        indRpm = smoothstep01((u - startGate) / 0.28) * 0.44;
      }
      // Alternating counter-feel & slight per-engine phase offset for natural 8-engine look
      const spinDir = i % 2 === 0 ? 1 : -1;
      propAngles[i] += spinDir * (indRpm * 34.0) * dt;
      propHubs[i].rotation.z = propAngles[i];
      propBlurMeshes[i].visible = indRpm > 0.22;
    }
    propBlurMat.opacity = THREE.MathUtils.clamp((engineRpm - 0.2) * 0.95, 0, 0.72);

    // Animate cockpit 8-lever throttle quadrant
    throttleLeversGroup.rotation.x = reverseThrottle
      ? -0.34
      : THREE.MathUtils.lerp(-0.18, 0.42, powerLoad);

    // Animate starboard boarding door & fold-down pier gangway bridge
    boardingDoorPivot.rotation.y = doorOpen * 1.48;
    gangwayPivot.rotation.z = (1.0 - doorOpen) * (Math.PI * 0.49);
    gangwayPivot.visible = doorOpen > 0.04;

    // Animate tail red anti-collision strobe beacon
    const beaconFlash = Math.sin(elapsed * 5.2) > 0.35 ? 1.0 : 0.25;
    beaconMat.color.setRGB(1.0 * beaconFlash, 0.14 * beaconFlash, 0.08 * beaconFlash);

    // Animate landing searchlight cones & ConeLightData
    const showBeams = renderEnabled && landingLightStrength > 0.05;
    searchlightConeMat.opacity = 0.11 * landingLightStrength;
    for (let i = 0; i < 2; i++) {
      landingCones[i].visible = showBeams;
      const side = i === 0 ? -1 : 1;
      _lightPos.set(side * 6.8, 7.45, 13.75).applyMatrix4(rootGroup.matrixWorld);
      _lightDir.set(0, -0.14, 1).transformDirection(rootGroup.matrixWorld).normalize();
      searchlightPool[i].origin.copy(_lightPos);
      searchlightPool[i].direction.copy(_lightDir);
      searchlightPool[i].intensity = showBeams ? 4.2 * landingLightStrength : 0;
    }

    // Update interior cabin cone lights when player is aboard or close by
    const distSqToPlayer =
      (playerPos.x - wx) * (playerPos.x - wx) +
      (playerPos.y - wy) * (playerPos.y - wy) +
      (playerPos.z - wz) * (playerPos.z - wz);
    const cabinLightsActive = renderEnabled && (playerAboard || distSqToPlayer < 95 * 95);
    for (let i = 0; i < cabinLightLocals.length; i++) {
      const cl = cabinLightLocals[i];
      const pool = interiorLightPool[i];
      if (cabinLightsActive) {
        pool.origin.set(cl.x, cl.y, cl.z).applyMatrix4(rootGroup.matrixWorld);
        pool.direction.set(0, -1, 0).transformDirection(rootGroup.matrixWorld).normalize();
        pool.intensity = cl.intensity * (shadowVolumesOn ? 1.0 : 0.75);
      } else {
        pool.intensity = 0;
      }
    }

    // Animate foaming harbor water wake & spray ribbons when moving on the water
    const wakeVisible = renderEnabled && waterSplash > 0.03;
    wakeGroup.visible = wakeVisible;
    if (wakeVisible) {
      wakeFoamMat.opacity = Math.min(0.68, waterSplash * 0.72);
      const wakeScaleZ = 0.45 + Math.min(1.4, speedMps / 28.0);
      wakeGroup.scale.set(0.85 + waterSplash * 0.35, 1, wakeScaleZ);
      // Keep wake sitting at water level even as hull rises onto the planing step!
      wakeGroup.position.y = WATER_LEVEL_Y - wy + 0.08;
    }

    // Populate live status record
    const isBoardable = phase === 'DOCKED' || (phase === 'TAXI_TO_PIER' && doorOpen > 0.85);
    const secondsToDeparture =
      tCycle < T_DOCKED_END
        ? T_DOCKED_END - tCycle
        : SPRUCE_GOOSE_CYCLE_DURATION - tCycle + T_DOCKED_END;

    status.phase = phase;
    status.phaseLabel = phaseLabel;
    status.secondsToDeparture = secondsToDeparture;
    status.isBoardable = isBoardable;
    status.doorOpen = doorOpen;
    status.engineRpm = engineRpm;
    status.powerLoad = powerLoad;
    status.waterSplash = waterSplash;
    status.speedMps = speedMps;
    status.altitudeM = Math.max(0, wy - WATER_LEVEL_Y);
    status.worldX = wx;
    status.worldY = wy;
    status.worldZ = wz;
    status.yaw = smoothYaw;
    status.pitch = smoothPitch;
    status.roll = smoothRoll;

    return status;
  }

  // ==========================================================================
  // 5. WALK-ON / WALK-INSIDE / RIDE / WALK-OFF PHYSICS
  // ==========================================================================

  const worldToLocalFoot = (wx: number, footY: number, wz: number, out: THREE.Vector3): void => {
    _invWorldMat.copy(rootGroup.matrixWorld).invert();
    out.set(wx, footY, wz).applyMatrix4(_invWorldMat);
    out.x = THREE.MathUtils.clamp(out.x, -3.55, 2.95);
    out.z = THREE.MathUtils.clamp(out.z, -9.5, 25.0);
    out.y = CARGO_DECK_LOCAL_Y;
  };

  const getDefaultBoardingLocalPos = (out: THREE.Vector3): void => {
    out.set(-2.35, CARGO_DECK_LOCAL_Y, BOARDING_DOOR_LOCAL_Z);
  };

  const getPierDisembarkWorldPos = (out: THREE.Vector3): void => {
    // Steps cleanly onto Pier 58's finger dock center right beside the boarding gate
    out.set(
      SPRUCE_GOOSE_GATE_WORLD_X + 1.35,
      HARBOR_PIER_DECK_Y + PLAYER_EYE_HEIGHT,
      (SPRUCE_GOOSE_GATE_WORLD_MIN_Z + SPRUCE_GOOSE_GATE_WORLD_MAX_Z) * 0.5
    );
  };

  const canWalkBoardFromPier = (wx: number, footY: number, wz: number): boolean => {
    if (!status.isBoardable) return false;
    if (Math.abs(footY - HARBOR_PIER_DECK_Y) > 1.35) return false;
    // Player steps westward through Pier 58's open boarding gate onto the Spruce Goose gangway
    return (
      wx <= SPRUCE_GOOSE_GATE_WORLD_X + 0.52 &&
      wx >= SPRUCE_GOOSE_GATE_WORLD_X - 1.6 &&
      wz >= SPRUCE_GOOSE_GATE_WORLD_MIN_Z - 0.25 &&
      wz <= SPRUCE_GOOSE_GATE_WORLD_MAX_Z + 0.25
    );
  };

  const isNearPierBoardingPrompt = (wx: number, footY: number, wz: number): boolean => {
    if (Math.abs(footY - HARBOR_PIER_DECK_Y) > 2.2) return false;
    return (
      wx >= SPRUCE_GOOSE_GATE_WORLD_X - 1.5 &&
      wx <= SPRUCE_GOOSE_GATE_WORLD_X + 4.2 &&
      wz >= SPRUCE_GOOSE_GATE_WORLD_MIN_Z - 4.0 &&
      wz <= SPRUCE_GOOSE_GATE_WORLD_MAX_Z + 3.5
    );
  };

  // Dynamic safety barrier across Pier 58's open boarding gate when Spruce Goose is departed/doors closed
  const resolvePierGateCollision = (
    x: number,
    footY: number,
    z: number,
    radius: number,
    out: THREE.Vector3
  ): boolean => {
    if (status.isBoardable) return false;
    if (footY < -1.0 || footY > 2.6) return false;
    const minX = SPRUCE_GOOSE_GATE_WORLD_X - 0.15;
    const maxX = SPRUCE_GOOSE_GATE_WORLD_X + 0.45;
    const minZ = SPRUCE_GOOSE_GATE_WORLD_MIN_Z - 0.25;
    const maxZ = SPRUCE_GOOSE_GATE_WORLD_MAX_Z + 0.25;
    if (x + radius > minX && x - radius < maxX && z + radius > minZ && z - radius < maxZ) {
      out.set(maxX + radius + 0.02, footY, z);
      return true;
    }
    return false;
  };

  const collidesInteriorXZ = (
    lx: number,
    lz: number,
    r: number,
    footY: number,
    headY: number
  ): boolean => {
    for (let i = 0; i < interiorColliders.length; i++) {
      const b = interiorColliders[i];
      const minY = b.minY ?? -20;
      if (b.maxY < footY + 0.34 || minY > headY) continue;
      if (lx + r > b.minX && lx - r < b.maxX && lz + r > b.minZ && lz - r < b.maxZ) {
        return true;
      }
    }
    // Keep player inside starboard door threshold whenever door is NOT open/boardable!
    if (!status.isBoardable && footY < FLIGHT_DECK_LOCAL_Y - 0.4) {
      if (lx - r < -3.12 && lz + r > 18.2 && lz - r < 21.4) {
        return true;
      }
    }
    return false;
  };

  const getLocalGroundY = (lx: number, lz: number, currentFootY: number): number => {
    // Check companionway stairs first
    for (let i = 0; i < interiorStairs.length; i++) {
      const st = interiorStairs[i];
      if (
        lx >= st.minX - 0.14 &&
        lx <= st.maxX + 0.14 &&
        lz >= st.minZ - 0.14 &&
        lz <= st.maxZ + 0.14
      ) {
        const span = st.maxZ - st.minZ;
        const rawT = THREE.MathUtils.clamp((lz - st.minZ) / span, 0, 1);
        const t = st.dir === 1 ? rawT : 1 - rawT;
        const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
        if (Math.abs(sy - currentFootY) <= 1.05) {
          return sy;
        }
      }
    }
    // Check Cargo Deck & Flight Deck floor slabs
    let bestY = currentFootY;
    let bestDiff = Infinity;
    for (let i = 0; i < interiorFloors.length; i++) {
      const fl = interiorFloors[i];
      if (
        lx >= fl.minX - 0.15 &&
        lx <= fl.maxX + 0.15 &&
        lz >= fl.minZ - 0.15 &&
        lz <= fl.maxZ + 0.15
      ) {
        const diff = Math.abs(fl.y - currentFootY);
        if (fl.y - currentFootY <= 1.1 && diff < bestDiff) {
          bestDiff = diff;
          bestY = fl.y;
        }
      }
    }
    return bestY;
  };

  const computeEyeWorld = (
    localFootPos: THREE.Vector3,
    bobX: number,
    bobY: number,
    outEyeWorld: THREE.Vector3
  ): void => {
    _tempVec.set(localFootPos.x + bobX, localFootPos.y + PLAYER_EYE_HEIGHT + bobY, localFootPos.z);
    _tempVec.applyMatrix4(rootGroup.matrixWorld);
    outEyeWorld.copy(_tempVec);
  };

  const _exitWorldScratch = new THREE.Vector3();

  const resolveAboardMovement = (
    localFootPos: THREE.Vector3,
    worldVx: number,
    worldVz: number,
    delta: number,
    outEyeWorld: THREE.Vector3
  ): SpruceGooseRideUpdate => {
    // Project horizontal world velocity into aircraft local XZ plane:
    // Local +Z forward in world is (sin(yaw), cos(yaw)); Local +X port is (cos(yaw), -sin(yaw))
    const fwdX = Math.sin(smoothYaw);
    const fwdZ = Math.cos(smoothYaw);
    const lvx = worldVx * fwdZ - worldVz * fwdX;
    const lvz = worldVx * fwdX + worldVz * fwdZ;

    const footY = localFootPos.y;
    const headY = footY + 1.82;

    const nextLx = localFootPos.x + lvx * delta;
    if (!collidesInteriorXZ(nextLx, localFootPos.z, PLAYER_RADIUS, footY, headY)) {
      localFootPos.x = nextLx;
    }

    const nextLz = localFootPos.z + lvz * delta;
    if (!collidesInteriorXZ(localFootPos.x, nextLz, PLAYER_RADIUS, footY, headY)) {
      localFootPos.z = nextLz;
    }

    const targetLocalY = getLocalGroundY(localFootPos.x, localFootPos.z, localFootPos.y);
    localFootPos.y = THREE.MathUtils.damp(localFootPos.y, targetLocalY, 18, delta);

    // Check smooth walk-off onto Pier 58 finger dock when boardable
    let exitedToPier = false;
    if (
      status.isBoardable &&
      localFootPos.y < FLIGHT_DECK_LOCAL_Y - 0.5 &&
      localFootPos.x < -3.92 &&
      localFootPos.z >= 18.2 &&
      localFootPos.z <= 21.4
    ) {
      exitedToPier = true;
      computeEyeWorld(localFootPos, 0, 0, _exitWorldScratch);
      _exitWorldScratch.x = Math.max(SPRUCE_GOOSE_GATE_WORLD_X + 0.72, _exitWorldScratch.x);
      _exitWorldScratch.y = HARBOR_PIER_DECK_Y + PLAYER_EYE_HEIGHT;
    }

    computeEyeWorld(localFootPos, 0, 0, outEyeWorld);

    let zoneLabel = 'Spruce Goose · Birchwood Cargo Hold';
    if (localFootPos.y >= FLIGHT_DECK_LOCAL_Y - 0.65) {
      zoneLabel =
        localFootPos.z >= 24.5
          ? 'Spruce Goose · Panoramic Flight Deck'
          : 'Spruce Goose · Flight Engineer & Navigator Deck';
    } else if (localFootPos.z >= 20.5 && localFootPos.y > CARGO_DECK_LOCAL_Y + 0.35) {
      zoneLabel = 'Spruce Goose · Companionway Stairs';
    }

    return {
      zoneLabel,
      exitedToPier,
      exitWorldPos: _exitWorldScratch,
    };
  };

  const _yawQ = new THREE.Quaternion();
  const _invYawQ = new THREE.Quaternion();
  const _localTiltQ = new THREE.Quaternion();
  const _yAxis = new THREE.Vector3(0, 1, 0);

  const getTiltQuaternion = (out: THREE.Quaternion): void => {
    // World-space aircraft tilt (55% damped) so looking forward, out wing windows, or aft all feel physically true
    _yawQ.setFromAxisAngle(_yAxis, smoothYaw);
    _invYawQ.setFromAxisAngle(_yAxis, -smoothYaw);
    _localTiltQ.setFromEuler(new THREE.Euler(-smoothPitch * 0.55, 0, smoothRoll * 0.55, 'YXZ'));
    out.copy(_yawQ).multiply(_localTiltQ).multiply(_invYawQ);
  };

  const getRainShelterObb = (out: RainShelterObb): boolean => {
    const mat = rootGroup.matrixWorld;
    mat.extractBasis(out.right, out.up, out.forward);
    out.right.normalize();
    out.up.normalize();
    out.forward.normalize();
    out.center.set(0, 5.6, 9.2).applyMatrix4(mat);
    out.halfExtents.set(3.9, 3.6, 20.2);
    return true;
  };

  const appendSearchlights = (out: ConeLightData[]): void => {
    for (let i = 0; i < searchlightPool.length; i++) {
      if (searchlightPool[i].intensity > 0.05) {
        out.push(searchlightPool[i]);
      }
    }
  };

  const appendInteriorLights = (out: ConeLightData[]): void => {
    for (let i = 0; i < interiorLightPool.length; i++) {
      if (interiorLightPool[i].intensity > 0.05) {
        out.push(interiorLightPool[i]);
      }
    }
  };

  const appendInteriorShadowOccluders = (
    cone: ConeLightData,
    extrudeDist: number,
    bias: number,
    getBuffer: ShadowBufferAllocator,
    ptr: number
  ): number => {
    if (!renderEnabled) return ptr;
    const mw = rootGroup.matrixWorld;
    _invWorldMat.copy(mw).invert();
    _localConeOrigin.copy(cone.origin).applyMatrix4(_invWorldMat);
    _localConeDir.copy(cone.direction).transformDirection(_invWorldMat).normalize();
    _localConeScratch.range = cone.range;
    _localConeScratch.cosOuter = cone.cosOuter;
    _localConeScratch.sinOuter = cone.sinOuter;

    for (let i = 0; i < interiorBoxMatrices.length; i++) {
      const m = interiorBoxMatrices[i];
      const e = m.elements;
      const cx = e[12];
      const cy = e[13];
      const cz = e[14];
      const hx = Math.hypot(e[0], e[1], e[2]) * 0.5;
      const hy = Math.hypot(e[4], e[5], e[6]) * 0.5;
      const hz = Math.hypot(e[8], e[9], e[10]) * 0.5;
      if (
        Math.abs(_localConeOrigin.x - cx) <= hx + 0.05 &&
        Math.abs(_localConeOrigin.y - cy) <= hy + 0.05 &&
        Math.abs(_localConeOrigin.z - cz) <= hz + 0.05
      ) {
        continue;
      }
      const rad = Math.hypot(hx, hy, hz);
      if (!sphereIntersectsCone(cx, cy, cz, rad, _localConeScratch)) continue;

      _occWorldMat.multiplyMatrices(mw, m);
      const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        UNIT_BOX_OCCLUDER,
        _occWorldMat,
        cone.origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  // Initial placement at Pier 58
  update(0, 0.016, new THREE.Vector3(0, 1.72, 0), false, true);

  return {
    group: rootGroup,
    shadowGroup,
    update,
    getStatus: () => status,
    isBoardable: () => status.isBoardable,
    canWalkBoardFromPier,
    isNearPierBoardingPrompt,
    worldToLocalFoot,
    getDefaultBoardingLocalPos,
    getPierDisembarkWorldPos,
    resolvePierGateCollision,
    resolveAboardMovement,
    computeEyeWorld,
    getTiltQuaternion,
    getYaw: () => smoothYaw,
    getRainShelterObb,
    appendSearchlights,
    appendInteriorLights,
    appendInteriorShadowOccluders,
    getWorldPosition: (out: THREE.Vector3) => out.copy(rootGroup.position),
    setRenderEnabled: (enabled: boolean) => {
      renderEnabled = enabled;
      rootGroup.visible = enabled;
      shadowGroup.visible = enabled;
      shadowGroup.userData.airshipEnabled = enabled;
    },
    dispose: () => {
      for (let i = 0; i < sharedGeos.length; i++) sharedGeos[i].dispose();
      for (let i = 0; i < sharedMats.length; i++) sharedMats[i].dispose();
      for (let i = 0; i < sharedTexs.length; i++) sharedTexs[i].dispose();
    },
  };
}
