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
  side: 1 | -1,
  highDetail = true,
  opts?: { capRoot?: boolean; capTip?: boolean; invertWinding?: boolean }
): THREE.BufferGeometry {
  const capRoot = opts?.capRoot ?? true;
  const capTip = opts?.capTip ?? true;
  const invert = opts?.invertWinding ?? false;
  // NACA 2415-inspired cambered airfoil: smooth 20-point cosine-spaced ring for visuals, 8-point for shadow occluders
  const profile: Array<[number, number]> = highDetail
    ? [
        [0.0, 0.0],
        [0.025, 0.19],
        [0.08, 0.34],
        [0.16, 0.45],
        [0.27, 0.51],
        [0.4, 0.52],
        [0.54, 0.46],
        [0.68, 0.35],
        [0.82, 0.2],
        [0.93, 0.08],
        [1.0, 0.0],
        [0.93, -0.05],
        [0.82, -0.13],
        [0.68, -0.23],
        [0.54, -0.32],
        [0.4, -0.39],
        [0.27, -0.43],
        [0.16, -0.4],
        [0.08, -0.31],
        [0.025, -0.17],
      ]
    : [
        [0.0, 0.02],
        [0.14, 0.42],
        [0.36, 0.52],
        [0.72, 0.3],
        [1.0, 0.0],
        [0.72, -0.22],
        [0.35, -0.44],
        [0.12, -0.34],
      ];

  // Append smoothly rounded elliptical wingtip stations for visual meshes
  const effectiveStations: WingStation[] = [...stations];
  if (highDetail && !invert && stations.length >= 2) {
    const tip = stations[stations.length - 1];
    const prev = stations[stations.length - 2];
    const chord = tip.zLead - tip.zTrail;
    const zMid = (tip.zLead + tip.zTrail) * 0.5;
    const tipExt = Math.min(1.65, chord * 0.34);
    const dyDx = (tip.yCenter - prev.yCenter) / Math.max(0.1, tip.x - prev.x);
    const tipRings = [
      { f: 0.42, cScale: 0.86, tScale: 0.8 },
      { f: 0.78, cScale: 0.58, tScale: 0.5 },
      { f: 1.0, cScale: 0.22, tScale: 0.16 },
    ];
    for (const r of tipRings) {
      const dx = tipExt * r.f;
      const halfC = chord * 0.5 * r.cScale;
      effectiveStations.push({
        x: tip.x + dx,
        yCenter: tip.yCenter + dyDx * dx,
        zLead: zMid + halfC,
        zTrail: zMid - halfC,
        thickness: Math.max(0.08, tip.thickness * r.tScale),
      });
    }
  }

  const ringPts = profile.length;
  const cols = effectiveStations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const st = effectiveStations[i];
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

  // Side quads — verified strictly CCW outward for both side = +1 and side = -1 (or inward when invert = true)
  for (let i = 0; i < cols - 1; i++) {
    const baseA = i * ringPts;
    const baseB = (i + 1) * ringPts;
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      const flip = invert ? side < 0 : side > 0;
      if (flip) {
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
    const dirSign = invert ? -outwardAlongX : outwardAlongX;
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      if (dirSign > 0) {
        indices.push(centerIdx, base + kNext, base + k);
      } else {
        indices.push(centerIdx, base + k, base + kNext);
      }
    }
  };
  if (capRoot) addCap(0, -side);
  if (capTip) addCap(cols - 1, side);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Watertight lofted fuselage section along Z (stations strictly increasing in z).
 * High-detail mode generates a smooth 24-point sculpted flying-boat hull ring
 * (V-bottom deadrise, flared hydroplane chine, curved tumblehome sides & elliptical dorsal arch).
 */
interface HullStation {
  z: number;
  halfW: number;
  yKeel: number;
  yChine: number;
  yShoulder: number;
  yCrown: number;
}

function buildWatertightHullLoftGeometry(
  stations: HullStation[],
  highDetail = true,
  opts?: {
    capBack?: boolean;
    capFront?: boolean;
    invertWinding?: boolean;
    skipPortalRange?: { zMin: number; zMax: number; kRightMin: number; kRightMax: number };
  }
): THREE.BufferGeometry {
  const capBack = opts?.capBack ?? true;
  const capFront = opts?.capFront ?? true;
  const invert = opts?.invertWinding ?? false;
  const skipPortal = opts?.skipPortalRange;
  const ringPts = highDetail ? 24 : 8;
  const cols = stations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const s = stations[i];
    const hw = Math.max(0.06, s.halfW);
    const pts: Array<[number, number]> = [];

    if (highDetail) {
      // Smooth 24-point CCW ring starting at bottom keel (0, yKeel) -> +X chine -> +X curved flank -> crown -> -X mirror
      const chineW = hw * 0.96;
      const shoulderW = hw * 0.84;
      const sideH = Math.max(0.02, s.yShoulder - s.yChine);
      const archH = Math.max(0.02, s.yCrown - s.yShoulder);

      // Right half (+X) from keel (idx 0) to crown (idx 12)
      const rightPts: Array<[number, number]> = [
        [0, s.yKeel], // 0: keel bottom
        [chineW * 0.36, THREE.MathUtils.lerp(s.yKeel, s.yChine, 0.32)], // 1: lower V-hull
        [chineW * 0.72, THREE.MathUtils.lerp(s.yKeel, s.yChine, 0.68)], // 2: outer V-hull
        [chineW, s.yChine], // 3: hydroplane chine edge
        [hw * 0.995, s.yChine + sideH * 0.18], // 4: lower flank curve
        [hw, s.yChine + sideH * 0.42], // 5: maximum beam mid-flank
        [hw * 0.975, s.yChine + sideH * 0.68], // 6: upper tumblehome
        [hw * 0.92, s.yChine + sideH * 0.88], // 7: shoulder curve
        [shoulderW, s.yShoulder], // 8: dorsal arch springline
        [shoulderW * Math.cos(Math.PI * 0.125), s.yShoulder + archH * Math.sin(Math.PI * 0.125)], // 9
        [shoulderW * Math.cos(Math.PI * 0.25), s.yShoulder + archH * Math.sin(Math.PI * 0.25)], // 10
        [shoulderW * Math.cos(Math.PI * 0.375), s.yShoulder + archH * Math.sin(Math.PI * 0.375)], // 11
        [0, s.yCrown], // 12: top dorsal crown
      ];
      for (let k = 0; k < rightPts.length; k++) {
        pts.push(rightPts[k]);
      }
      // Mirror left half (-X) from idx 11 down to idx 1 (11 points -> total 24)
      for (let k = rightPts.length - 2; k >= 1; k--) {
        pts.push([-rightPts[k][0], rightPts[k][1]]);
      }
    } else {
      const crownW = hw * 0.56;
      const chineW = hw * 0.96;
      pts.push(
        [0, s.yKeel],
        [chineW, s.yChine],
        [hw, (s.yChine + s.yShoulder) * 0.52],
        [crownW, s.yShoulder],
        [0, s.yCrown],
        [-crownW, s.yShoulder],
        [-hw, (s.yChine + s.yShoulder) * 0.52],
        [-chineW, s.yChine]
      );
    }

    for (let j = 0; j < ringPts; j++) {
      positions.push(pts[j][0], pts[j][1], s.z);
      uvs.push(s.z / 8.0, j / ringPts);
    }
  }

  for (let i = 0; i < cols - 1; i++) {
    const baseA = i * ringPts;
    const baseB = (i + 1) * ringPts;
    const zMid = (stations[i].z + stations[i + 1].z) * 0.5;
    for (let k = 0; k < ringPts; k++) {
      // Leave clean side doorway cutouts into Port & Starboard Wing Tunnels
      if (
        skipPortal &&
        highDetail &&
        zMid >= skipPortal.zMin &&
        zMid <= skipPortal.zMax &&
        ((k >= skipPortal.kRightMin && k <= skipPortal.kRightMax) ||
          (k >= 23 - skipPortal.kRightMax && k <= 23 - skipPortal.kRightMin))
      ) {
        continue;
      }
      const kNext = (k + 1) % ringPts;
      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      // Verified strictly CCW outward for stations increasing in +Z and CCW ring in XY (or inward when invert = true)
      if (invert) {
        indices.push(a, c, b, a, d, c);
      } else {
        indices.push(a, b, c, a, c, d);
      }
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
    const frontWinding = invert ? !isFront : isFront;
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      if (frontWinding) {
        indices.push(centerIdx, base + k, base + kNext);
      } else {
        indices.push(centerIdx, base + kNext, base + k);
      }
    }
  };
  if (capBack) addCap(0, false);
  if (capFront) addCap(cols - 1, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Watertight tapered vertical fin loft along +Y (stations increasing in y).
 * High-detail mode uses a smooth 16-point NACA symmetrical airfoil and rounded dome tip.
 */
interface FinStation {
  y: number;
  zLead: number;
  zTrail: number;
  halfThick: number;
}

function buildWatertightVerticalFinGeometry(
  stations: FinStation[],
  highDetail = true
): THREE.BufferGeometry {
  // Symmetrical NACA airfoil fractions (tChord 0..1, thickness multiplier 0..1)
  const nacaHalf: Array<[number, number]> = highDetail
    ? [
        [0.0, 0.0],
        [0.04, 0.48],
        [0.12, 0.78],
        [0.24, 0.96],
        [0.36, 1.0],
        [0.52, 0.88],
        [0.7, 0.64],
        [0.86, 0.34],
        [1.0, 0.0],
      ]
    : [
        [0.0, 0.0],
        [0.34, 1.0],
        [0.72, 0.55],
        [1.0, 0.0],
      ];

  const effectiveStations: FinStation[] = [...stations];
  if (highDetail && stations.length >= 2) {
    const top = stations[stations.length - 1];
    const chord = top.zLead - top.zTrail;
    const zMid = (top.zLead + top.zTrail) * 0.5;
    effectiveStations.push(
      {
        y: top.y + 0.38,
        zLead: zMid + chord * 0.4,
        zTrail: zMid - chord * 0.4,
        halfThick: Math.max(0.08, top.halfThick * 0.72),
      },
      {
        y: top.y + 0.62,
        zLead: zMid + chord * 0.22,
        zTrail: zMid - chord * 0.22,
        halfThick: Math.max(0.05, top.halfThick * 0.35),
      }
    );
  }

  const ringPts = (nacaHalf.length - 1) * 2;
  const cols = effectiveStations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const s = effectiveStations[i];
    const chord = s.zLead - s.zTrail;
    const ht = Math.max(0.05, s.halfThick);
    const pts: Array<[number, number]> = [];
    // Leading -> +X side -> trailing
    for (let j = 0; j < nacaHalf.length; j++) {
      pts.push([ht * nacaHalf[j][1], s.zLead - chord * nacaHalf[j][0]]);
    }
    // Trailing -> -X side -> leading (excluding endpoints)
    for (let j = nacaHalf.length - 2; j >= 1; j--) {
      pts.push([-ht * nacaHalf[j][1], s.zLead - chord * nacaHalf[j][0]]);
    }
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
 * Watertight convex polygonal horizontal slab (CCW outward) for sealing curved cockpit floor & ceiling caps.
 * pointsXZ must be ordered CCW when viewed from +Y looking down (or clockwise in XZ — centroid fan fixes winding).
 */
function buildWatertightConvexSlab(
  pointsXZ: Array<[number, number]>,
  yBot: number,
  yTop: number
): THREE.BufferGeometry {
  const n = pointsXZ.length;
  // Ensure CCW when viewed from +Y: signed area in (x, -z) > 0 => sum(x0*z1 - x1*z0) < 0
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = pointsXZ[i];
    const [x1, z1] = pointsXZ[(i + 1) % n];
    area2 += x0 * z1 - x1 * z0;
  }
  const ring = area2 > 0 ? [...pointsXZ].reverse() : pointsXZ;

  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    cx += ring[i][0];
    cz += ring[i][1];
  }
  cx /= n;
  cz /= n;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // 0..n-1 bottom ring, n..2n-1 top ring, 2n bottom center, 2n+1 top center
  for (let i = 0; i < n; i++) {
    positions.push(ring[i][0], yBot, ring[i][1]);
    uvs.push(ring[i][0] / 4, ring[i][1] / 4);
  }
  for (let i = 0; i < n; i++) {
    positions.push(ring[i][0], yTop, ring[i][1]);
    uvs.push(ring[i][0] / 4, ring[i][1] / 4);
  }
  const botCenter = 2 * n;
  const topCenter = 2 * n + 1;
  positions.push(cx, yBot, cz, cx, yTop, cz);
  uvs.push(cx / 4, cz / 4, cx / 4, cz / 4);

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // Side walls (outward)
    indices.push(i, j, n + j, i, n + j, n + i);
    // Top cap (+Y outward)
    indices.push(topCenter, n + i, n + j);
    // Bottom cap (-Y outward)
    indices.push(botCenter, j, i);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Shared forward fuselage & cockpit aerodynamic geometry constants (z in [13.6, 33.32])
const AERO_Z_AFT = 13.6;
const AERO_Z_ARC = 25.2;
const AERO_NOSE_TIP_Z = 33.32;
const AERO_BOW_LEN = AERO_NOSE_TIP_Z - AERO_Z_ARC; // 8.12 m elliptical bow length
const AERO_HULL_HALF_W = 3.74;
const AERO_SILL_Y = 6.38;
const AERO_BROW_Y = 8.02;
const AERO_CROWN_Y = 9.28;
const AERO_SILL_W = 3.08;
const AERO_SILL_L = 3.95; // Windshield base reaches z = 29.15
const AERO_BROW_W = 2.74;
const AERO_BROW_L = 3.2; // Raked windshield top reaches z = 28.40 (24.6 deg aerodynamic rake)

/**
 * Watertight continuous aerodynamic Flight-Deck coaming & sculpted sloped nose hood
 * (z in [13.6, 33.32], y from bow seam up to panoramic windowsill y = 6.38).
 * Replaces separate tilted flank slabs, cheek boxes, and segmented sill boxes with
 * one single silky-smooth curved Duramold shell (CCW outward manifold).
 */
function buildWatertightAeroNoseCoamingGeometry(highDetail = true): THREE.BufferGeometry {
  const arcSegs = highDetail ? 20 : 8;
  const vSteps = highDetail ? 6 : 3;
  const yBaseSide = 5.2;
  const yInnerBot = 5.22;
  const inW = 2.66;
  const inL = 3.55;

  interface PathSample {
    isArc: boolean;
    side: number;
    zFlat: number;
    theta: number;
  }
  const path: PathSample[] = [];
  // Port straight flank aft -> forward (z: 13.6 -> 25.2)
  const flankZs = highDetail ? [AERO_Z_AFT, 17.5, 21.4, AERO_Z_ARC] : [AERO_Z_AFT, AERO_Z_ARC];
  for (let i = 0; i < flankZs.length - 1; i++) {
    path.push({ isArc: false, side: 1, zFlat: flankZs[i], theta: 0 });
  }
  // Curved nose arc (theta: 0 -> PI, port -> nose -> starboard)
  for (let i = 0; i <= arcSegs; i++) {
    path.push({ isArc: true, side: 0, zFlat: AERO_Z_ARC, theta: (i / arcSegs) * Math.PI });
  }
  // Starboard straight flank forward -> aft (z: 25.2 -> 13.6)
  for (let i = flankZs.length - 2; i >= 0; i--) {
    path.push({ isArc: false, side: -1, zFlat: flankZs[i], theta: Math.PI });
  }

  // Cross-section ring: vSteps+1 outer curve points (s: 0..1 bottom->top) + 2 inner cabin wall points (top, bottom)
  const ringPts = vSteps + 3;
  const cols = path.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const p = path[i];
    const uCoord = i / (cols - 1);
    const cosT = p.isArc ? Math.cos(p.theta) : p.side;
    const sinT = p.isArc ? Math.sin(p.theta) : 0;
    const yBot = p.isArc ? yBaseSide - 1.25 * Math.pow(sinT, 2.2) : yBaseSide;

    for (let v = 0; v <= vSteps; v++) {
      const s = v / vSteps;
      const radCurve = Math.sin((1 - s) * Math.PI * 0.5);
      const yCurve = Math.sin(s * Math.PI * 0.5);
      const wS = AERO_SILL_W + (AERO_HULL_HALF_W - AERO_SILL_W) * radCurve;
      const yS = yBot + (AERO_SILL_Y - yBot) * yCurve;
      let xS: number;
      let zS: number;
      if (p.isArc) {
        const lS = AERO_SILL_L + (AERO_BOW_LEN - AERO_SILL_L) * radCurve;
        xS = wS * cosT;
        zS = AERO_Z_ARC + lS * sinT;
      } else {
        xS = p.side * wS;
        zS = p.zFlat;
      }
      positions.push(xS, yS, zS);
      uvs.push(uCoord * 12.0, s);
    }

    // Inner cabin wall top (y = AERO_SILL_Y) & bottom (y = yInnerBot)
    const xIn = p.isArc ? inW * cosT : p.side * inW;
    const zIn = p.isArc ? AERO_Z_ARC + inL * sinT : p.zFlat;
    positions.push(xIn, AERO_SILL_Y, zIn);
    uvs.push(uCoord * 12.0, 1.15);
    positions.push(xIn, yInnerBot, zIn);
    uvs.push(uCoord * 12.0, 1.45);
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

  const addCap = (stationIdx: number, reverseWinding: boolean) => {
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
      if (reverseWinding) {
        indices.push(centerIdx, base + kNext, base + k);
      } else {
        indices.push(centerIdx, base + k, base + kNext);
      }
    }
  };
  addCap(0, true);
  addCap(cols - 1, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Watertight true-ellipsoid vaulted dorsal roof canopy & streamlined windshield brow
 * (z in [13.6, 28.40], y in [8.00, 9.28], arched recessed ceiling underside inside).
 * Replaces flat upper side headers, sawtooth cockpit brow boxes, and protruding roof slabs.
 */
function buildWatertightAeroRoofCapGeometry(highDetail = true): THREE.BufferGeometry {
  const zStations: number[] = highDetail
    ? [
        AERO_Z_AFT,
        17.5,
        21.4,
        AERO_Z_ARC,
        25.75,
        26.3,
        26.82,
        27.3,
        27.72,
        28.05,
        28.28,
        28.39,
      ]
    : [AERO_Z_AFT, AERO_Z_ARC, 26.4, 27.5, 28.2, 28.38];

  const archSteps = highDetail ? 12 : 6;
  const nArc = archSteps + 1; // 0..archSteps along outer arch (+X -> crown -> -X)
  const ringPts = nArc * 2; // 0..nArc-1 outer arch, nArc..2*nArc-1 inner ceiling arch (-X -> crown -> +X)
  const yBrow = AERO_BROW_Y - 0.02; // 8.00 m
  const crownRise = AERO_CROWN_Y - yBrow; // 1.28 m
  const cols = zStations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const z = zStations[i];
    const u = z <= AERO_Z_ARC ? 0 : Math.min(0.996, (z - AERO_Z_ARC) / AERO_BROW_L);
    const ellip = Math.sqrt(Math.max(0.002, 1 - u * u));
    const hw = Math.max(0.14, AERO_BROW_W * ellip);
    const rise = Math.max(0.1, crownRise * ellip);
    const wallT = Math.min(0.32, hw * 0.42);
    const inW = Math.max(0.04, hw - wallT);
    const inRise = Math.max(0.03, Math.min(rise * 0.52, 0.56));

    // Outer arch (+X -> crown -> -X)
    for (let a = 0; a < nArc; a++) {
      const ang = (a / archSteps) * Math.PI;
      positions.push(hw * Math.cos(ang), yBrow + rise * Math.sin(ang), z);
      uvs.push(z / 8.0, a / archSteps);
    }
    // Inner ceiling arch (-X -> crown -> +X)
    for (let a = archSteps; a >= 0; a--) {
      const ang = (a / archSteps) * Math.PI;
      positions.push(inW * Math.cos(ang), yBrow + inRise * Math.sin(ang), z);
      uvs.push(z / 8.0, 1.0 + (archSteps - a) / archSteps);
    }
  }

  // Exact CCW outward winding for ring ordered CCW in XY as z increases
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

  // Exact non-overlapping convex quad caps between outer arch and inner arch
  const addArchCap = (stationIdx: number, isFront: boolean) => {
    const base = stationIdx * ringPts;
    for (let a = 0; a < archSteps; a++) {
      const o0 = base + a;
      const o1 = base + a + 1;
      const i0 = base + (ringPts - 1 - a);
      const i1 = base + (ringPts - 2 - a);
      if (isFront) {
        // Outward normal = +Z: (o1 - o0) x (i0 - o0) points +Z
        indices.push(o0, o1, i1, o0, i1, i0);
      } else {
        // Outward normal = -Z
        indices.push(o0, i1, o1, o0, i0, i1);
      }
    }
  };
  addArchCap(0, false);
  addArchCap(cols - 1, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smooth 24-segment NACA radial engine cowling & streamlined aft nacelle fairing (local +Z = front).
 */
function buildStreamlinedNacelleGeometry(): THREE.BufferGeometry {
  // Lathe profile around +Y axis, then rotated +PI/2 around X so +Y maps to +Z (forward)!
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.05, -3.25), // Anchors inside outer wing leading edge without poking into hollow wing tunnel
    new THREE.Vector2(0.95, -2.85),
    new THREE.Vector2(1.28, -2.2),
    new THREE.Vector2(1.38, -1.4),
    new THREE.Vector2(1.4, -0.35), // Max cowling diameter over R-4360 cylinders
    new THREE.Vector2(1.36, 0.55),
    new THREE.Vector2(1.27, 1.15),
    new THREE.Vector2(1.16, 1.48), // Rounded NACA leading lip
    new THREE.Vector2(1.04, 1.62),
    new THREE.Vector2(0.96, 1.56), // Curves slightly inward into dark intake throat
    new THREE.Vector2(0.94, 1.25),
  ];
  const geo = new THREE.LatheGeometry(pts, 24);
  geo.rotateX(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smooth parabolic aerodynamic propeller spinner (local +Z = nose tip).
 */
function buildStreamlinedSpinnerGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.45, -0.25),
    new THREE.Vector2(0.44, 0.05),
    new THREE.Vector2(0.39, 0.35),
    new THREE.Vector2(0.3, 0.62),
    new THREE.Vector2(0.17, 0.84),
    new THREE.Vector2(0.02, 0.96),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.rotateX(Math.PI * 0.5);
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
    new THREE.MeshBasicMaterial({ color: 0x9c8258 })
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

  const _intStrutUp = new THREE.Vector3(0, 1, 0);
  const _intStrutDir = new THREE.Vector3();
  const _intStrutQuat = new THREE.Quaternion();
  const _intStrutMid = new THREE.Vector3();
  const _intStrutScale = new THREE.Vector3(1, 1, 1);
  const _intStrutMat = new THREE.Matrix4();

  const addInteriorStrut = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    thickW: number,
    thickD: number,
    mat: THREE.Material,
    withLightOcc = false
  ) => {
    _intStrutDir.set(x1 - x0, y1 - y0, z1 - z0);
    const len = _intStrutDir.length();
    if (len < 0.05) return;
    _intStrutDir.multiplyScalar(1 / len);
    _intStrutQuat.setFromUnitVectors(_intStrutUp, _intStrutDir);
    _intStrutMid.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    _intStrutMat.compose(_intStrutMid, _intStrutQuat, _intStrutScale);
    const g = trackTmp(new THREE.BoxGeometry(thickW, len, thickD));
    const mesh = new THREE.Mesh(g, mat);
    mesh.applyMatrix4(_intStrutMat);
    staticIntBuilder.add(mesh);
    if (withLightOcc) {
      const occM = new THREE.Matrix4();
      occM.compose(_intStrutMid, _intStrutQuat, new THREE.Vector3(thickW, len, thickD));
      interiorBoxMatrices.push(occM);
    }
  };

  // --------------------------------------------------------------------------
  // 1A. FULL-SCALE SMOOTH SCULPTED FLYING-BOAT HULL (Length 66.65 m: z in [-33.32, +33.32])
  // --------------------------------------------------------------------------
  // 1) Lower watertight planing boat hull beneath the cabin floor (y <= 2.55)
  //    Maintains full beam (halfW >= 3.74) across the entire walkable cabin z in [-10.5, +25.8] -> ZERO floor-wall leaks!
  const lowerHullStations: HullStation[] = [
    { z: -10.6, halfW: 3.74, yKeel: -0.78, yChine: 0.58, yShoulder: 2.38, yCrown: 2.52 },
    { z: -5.0, halfW: 3.76, yKeel: -1.12, yChine: 0.36, yShoulder: 2.42, yCrown: 2.52 },
    { z: 1.5, halfW: 3.8, yKeel: -1.44, yChine: 0.16, yShoulder: 2.44, yCrown: 2.52 }, // Planing step aft
    { z: 2.1, halfW: 3.82, yKeel: -1.78, yChine: 0.06, yShoulder: 2.44, yCrown: 2.52 }, // Planing step drop!
    { z: 9.0, halfW: 3.84, yKeel: -1.76, yChine: 0.12, yShoulder: 2.44, yCrown: 2.52 },
    { z: 16.5, halfW: 3.84, yKeel: -1.68, yChine: 0.24, yShoulder: 2.44, yCrown: 2.52 },
    { z: 22.0, halfW: 3.8, yKeel: -1.42, yChine: 0.46, yShoulder: 2.44, yCrown: 2.52 },
    { z: 25.2, halfW: 3.72, yKeel: -1.08, yChine: 0.78, yShoulder: 2.38, yCrown: 2.46 },
    { z: 26.6, halfW: 3.64, yKeel: -0.84, yChine: 1.0, yShoulder: 2.44, yCrown: 2.52 },
    { z: 28.0, halfW: 3.47, yKeel: -0.48, yChine: 1.28, yShoulder: 2.54, yCrown: 2.62 },
    { z: 29.4, halfW: 3.16, yKeel: 0.02, yChine: 1.64, yShoulder: 2.68, yCrown: 2.76 },
    { z: 30.8, halfW: 2.66, yKeel: 0.68, yChine: 2.1, yShoulder: 2.86, yCrown: 2.94 },
    { z: 32.0, halfW: 1.98, yKeel: 1.48, yChine: 2.64, yShoulder: 3.04, yCrown: 3.1 },
    { z: 32.72, halfW: 1.32, yKeel: 2.24, yChine: 2.94, yShoulder: 3.14, yCrown: 3.2 },
    { z: 33.02, halfW: 0.88, yKeel: 2.68, yChine: 3.04, yShoulder: 3.16, yCrown: 3.22 }, // Tucks cleanly aft of nose tip!
  ];
  const lowerHullGeo = trackTmp(buildWatertightHullLoftGeometry(lowerHullStations, true));
  const lowerHullOccGeo = trackTmp(buildWatertightHullLoftGeometry(lowerHullStations, false));
  staticExtBuilder.add(new THREE.Mesh(lowerHullGeo, duramoldBottomMat));
  appendGeometryToRaw(extOccPos, extOccIdx, lowerHullOccGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, lowerHullOccGeo);

  // 2) Smooth elliptical lower bow loft (z: 25.20..33.32, strictly above dark lowerHull & below nose coaming y=3.95 at tip)
  //    Open at z=25.20 on visual mesh + matched inward laminated birchwood liner for the walkable Bow Mooring Bay!
  const bowZSamples = [25.2, 26.2, 27.3, 28.4, 29.5, 30.6, 31.6, 32.45, 33.02, 33.22, 33.32];
  const forwardBowStations: HullStation[] = bowZSamples.map((z) => {
    const t = Math.min(1, Math.max(0, (z - AERO_Z_ARC) / AERO_BOW_LEN));
    const hw = Math.max(0.08, AERO_HULL_HALF_W * Math.sqrt(Math.max(0.0004, 1 - t * t)));
    const yBowTop = 5.2 - 1.25 * Math.pow(t, 2.2); // 5.20 at z=25.20 -> 3.95 at z=33.32
    const ySeam = 2.38 + 0.84 * Math.pow(Math.min(1, t / 0.963), 1.55); // Matches lowerHull shoulder seam (2.38..3.22)
    const tipBlend = Math.max(0, (t - 0.963) / 0.037); // Smoothly rounds bottom of nose tip over z=33.02..33.32
    const yChine = ySeam + tipBlend * 0.44;
    const yKeel = ySeam - 0.14 + tipBlend * 0.47;
    // Tuck yShoulder/yCrown strictly below yBowTop near the nose tip so the tip cap never z-fights with aeroNoseCoamingGeo
    const topMargin = 0.04 * (1 - tipBlend);
    const crownMargin = 0.14 * (1 - tipBlend) - 0.01 * tipBlend;
    return {
      z,
      halfW: hw,
      yKeel,
      yChine,
      yShoulder: Math.max(yChine + 0.08, yBowTop + topMargin - 0.07 * tipBlend),
      yCrown: Math.max(yChine + 0.14, yBowTop + crownMargin),
    };
  });
  const forwardBowGeo = trackTmp(
    buildWatertightHullLoftGeometry(forwardBowStations, true, { capBack: false, capFront: true })
  );
  const forwardBowInnerStations: HullStation[] = forwardBowStations
    .slice(0, -2) // Stop cleanly inside rounded nose tip at z=33.02 -> zero tip protrusion!
    .map((s) => {
      const inset = Math.min(0.18, s.halfW * 0.25);
      const yBot = Math.min(s.yCrown - 0.16, s.yKeel + 0.08);
      const yCh = Math.min(s.yCrown - 0.12, Math.max(yBot + 0.04, s.yChine + 0.04));
      const ySh = Math.max(yCh + 0.05, s.yShoulder - 0.12);
      const yCr = Math.max(ySh + 0.04, s.yCrown - 0.14);
      return {
        z: s.z,
        halfW: Math.max(0.08, s.halfW - inset),
        yKeel: yBot,
        yChine: yCh,
        yShoulder: ySh,
        yCrown: yCr,
      };
    });
  const forwardBowInnerGeo = trackTmp(
    buildWatertightHullLoftGeometry(forwardBowInnerStations, true, {
      capBack: false,
      capFront: true,
      invertWinding: true,
    })
  );
  const forwardBowOccGeo = trackTmp(buildWatertightHullLoftGeometry(forwardBowStations, false));
  staticExtBuilder.add(new THREE.Mesh(forwardBowGeo, duramoldMat));
  staticIntBuilder.add(new THREE.Mesh(forwardBowInnerGeo, birchMat));
  appendGeometryToRaw(extOccPos, extOccIdx, forwardBowOccGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, forwardBowOccGeo);

  // 3) Smooth swept aft tailboom fuselage (z in [-33.32, -9.8], matches mid-fuselage beam 3.74 & vaulted crown 9.25 seamlessly!)
  //    Open at z=-9.8 on visual mesh + matched inward laminated birchwood liner for the walkable Aft Tailboom Cavern!
  const aftHullStations: HullStation[] = [
    { z: -33.32, halfW: 0.14, yKeel: 4.88, yChine: 5.12, yShoulder: 5.52, yCrown: 5.74 },
    { z: -32.2, halfW: 0.36, yKeel: 4.62, yChine: 5.0, yShoulder: 5.82, yCrown: 6.22 },
    { z: -30.0, halfW: 0.78, yKeel: 4.1, yChine: 4.72, yShoulder: 6.18, yCrown: 6.72 },
    { z: -27.0, halfW: 1.28, yKeel: 3.32, yChine: 4.18, yShoulder: 6.46, yCrown: 7.12 },
    { z: -23.5, halfW: 1.84, yKeel: 2.38, yChine: 3.45, yShoulder: 6.74, yCrown: 7.52 },
    { z: -19.8, halfW: 2.42, yKeel: 1.38, yChine: 2.62, yShoulder: 7.04, yCrown: 7.98 },
    { z: -16.0, halfW: 2.98, yKeel: 0.45, yChine: 1.82, yShoulder: 7.36, yCrown: 8.46 },
    { z: -12.8, halfW: 3.44, yKeel: -0.26, yChine: 1.16, yShoulder: 7.64, yCrown: 8.88 },
    { z: -10.2, halfW: 3.74, yKeel: -0.76, yChine: 0.62, yShoulder: 7.82, yCrown: 9.18 },
    { z: -9.8, halfW: 3.74, yKeel: -0.82, yChine: 0.56, yShoulder: 7.84, yCrown: 9.2 },
  ];
  const aftHullInnerStations: HullStation[] = aftHullStations.slice(1).map((s) => {
    const inset = Math.min(0.18, s.halfW * 0.25);
    return {
      z: s.z,
      halfW: Math.max(0.12, s.halfW - inset),
      yKeel: s.yKeel + 0.14,
      yChine: s.yChine + 0.14,
      yShoulder: s.yShoulder - 0.14,
      yCrown: s.yCrown - 0.16,
    };
  });
  const aftHullGeo = trackTmp(
    buildWatertightHullLoftGeometry(aftHullStations, true, { capBack: true, capFront: false })
  );
  const aftHullInnerGeo = trackTmp(
    buildWatertightHullLoftGeometry(aftHullInnerStations, true, {
      capBack: true,
      capFront: false,
      invertWinding: true,
    })
  );
  const aftHullOccGeo = trackTmp(buildWatertightHullLoftGeometry(aftHullStations, false));
  staticExtBuilder.add(new THREE.Mesh(aftHullGeo, duramoldMat));
  staticIntBuilder.add(new THREE.Mesh(aftHullInnerGeo, birchMat));
  appendGeometryToRaw(extOccPos, extOccIdx, aftHullOccGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, aftHullOccGeo);

  // 4) Walkable Mid-Fuselage Cabin Shell (z in [-10.4, +25.35]) with REAL WINDOW & DOOR CUTOUTS
  //    and airtight overlapping wall/floor/ceiling seams!
  const hullOuterX = 3.74;
  const hullInnerX = 3.24;
  const wallThick = hullOuterX - hullInnerX; // 0.50 m
  const wallMidX = (hullOuterX + hullInnerX) * 0.5; // 3.49 m
  const lowerWallEndZ = 25.35; // Ends seamlessly where the elliptical bow loft begins (z = 25.20)!

  // Porthole Z centers along lower cargo hold (6 port, 5 starboard — slot at z=19.8 is the starboard boarding door!)
  const portholeZs = [-6.5, -1.5, 3.5, 8.5, 13.5, 19.8];

  for (const side of [-1, 1] as const) {
    const wx = side * wallMidX;
    const fullLowerLen = lowerWallEndZ - -10.4; // 35.75 m
    const fullLowerMidZ = (-10.4 + lowerWallEndZ) * 0.5;
    // Lower skirt below portholes (y: 2.38..3.63) — butts cleanly against pier bottoms (y=3.63) with ZERO coplanar overlap!
    if (side > 0) {
      addExtBox(wallThick, 1.25, fullLowerLen, wx, 3.005, fullLowerMidZ, duramoldMat, 0, 0, 0, true, true);
    } else {
      addExtBox(wallThick, 1.25, 28.8, wx, 3.005, 4.0, duramoldMat, 0, 0, 0, true, true);
      const aftBowSkirtLen = lowerWallEndZ - 21.2;
      addExtBox(wallThick, 1.25, aftBowSkirtLen, wx, 3.005, (21.2 + lowerWallEndZ) * 0.5, duramoldMat, 0, 0, 0, true, true);
    }

    // Upper header above lower portholes (y: 4.87..5.21) — butts cleanly against pier tops (y=4.87) & coaming bottom (y=5.20)!
    addExtBox(wallThick, 0.34, fullLowerLen, wx, 5.04, fullLowerMidZ, duramoldMat, 0, 0, 0, true, true);

    // Wall piers between porthole cutouts (y: 3.63..4.87, exact butt joints -> ZERO outer/inner face coplanars!)
    let prevZ = -10.4;
    for (let pi = 0; pi < portholeZs.length; pi++) {
      const pz = portholeZs[pi];
      const isBoardingDoor = side < 0 && pi === portholeZs.length - 1;
      const halfOpen = isBoardingDoor ? 1.45 : 0.72;
      const segStart = prevZ;
      const segEnd = pz - halfOpen;
      if (segEnd > segStart + 0.05) {
        const segLen = segEnd - segStart;
        addExtBox(wallThick, 1.24, segLen, wx, 4.25, (segStart + segEnd) * 0.5, duramoldMat, 0, 0, 0, true, true);
        // Matching warm birchwood interior wall pier cladding (flush inside at +/-3.22, recessed 0.01 from jamb edges)
        addIntBox(0.06, 1.24, Math.max(0.04, segLen - 0.02), side * 3.22, 4.25, (segStart + segEnd) * 0.5, birchMat);
      }
      // Window glass & crisp 4-sided brass porthole surround (proud of +/-3.19 birch inner face, non-overlapping corners!)
      if (!isBoardingDoor) {
        const pGlass = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(1.42, 1.18)), glassMat);
        pGlass.position.set(side * (hullOuterX - 0.16), 4.25, pz);
        pGlass.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        staticExtBuilder.add(pGlass);
        // 4-sided brass porthole frame: sill & lintel full width, jambs fitted cleanly between them (ZERO corner coplanars!)
        const brassD = wallThick + 0.14; // +/-3.17 inner .. +/-3.81 outer (proud of both outer skin & inner birch!)
        addExtBox(brassD, 0.09, 1.56, wx, 3.64, pz, mats.agedBrass);
        addExtBox(brassD, 0.09, 1.56, wx, 4.86, pz, mats.agedBrass);
        addExtBox(brassD, 1.13, 0.09, wx, 4.25, pz - 0.735, mats.agedBrass);
        addExtBox(brassD, 1.13, 0.09, wx, 4.25, pz + 0.735, mats.agedBrass);
      } else {
        // 4-sided brass boarding doorway jambs (proud of birch cladding, vertical jambs fitted between threshold & header!)
        const doorBrassD = wallThick + 0.16;
        addExtBox(doorBrassD, 0.08, 3.04, wx, CARGO_DECK_LOCAL_Y - 0.02, pz, mats.agedBrass);
        addExtBox(doorBrassD, 0.1, 3.04, wx, 4.89, pz, mats.agedBrass);
        addExtBox(doorBrassD, 2.27, 0.1, wx, 3.705, pz - 1.47, mats.agedBrass);
        addExtBox(doorBrassD, 2.27, 0.1, wx, 3.705, pz + 1.47, mats.agedBrass);
      }
      prevZ = pz + halfOpen;
    }
    // Final lower pier aft of nose bow transition (z: prevZ..25.35)
    if (lowerWallEndZ > prevZ + 0.05) {
      const endSegLen = lowerWallEndZ - prevZ;
      addExtBox(
        wallThick,
        1.24,
        endSegLen,
        wx,
        4.25,
        (prevZ + lowerWallEndZ) * 0.5,
        duramoldMat,
        0,
        0,
        0,
        true,
        true
      );
      addIntBox(0.06, 1.24, Math.max(0.04, endSegLen - 0.02), side * 3.22, 4.25, (prevZ + lowerWallEndZ) * 0.5, birchMat);
    }

    // Warm birchwood interior lower-sill lining along Flight Deck flanks (cleanly clear of coaming inner face +/-2.66 & floor 5.45)
    addIntBox(0.05, 0.9, 10.95, side * 2.615, 5.91, 19.62, birchMat);

    // Classic Hughes navy-blue hull livery plaque on port & starboard flanks (offset proud to prevent coplanars)
    const livMesh = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(16.8, 2.2)), liveryMat);
    livMesh.position.set(side * (hullOuterX + 0.05), 5.35, 4.5);
    livMesh.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    staticExtBuilder.add(livMesh);
  }

  // Smooth sculpted mid-upper hull body behind Flight Deck (z in [-10.4, +14.05], y in [5.25, 9.28])
  // Gently tapers forward shoulder into the Flight Deck greenhouse (shoulderW = 3.26 * 0.84 = 2.74 == AERO_BROW_W!)
  // Includes crisp z=6.1 & z=9.9 breakpoints for unobstructed Port & Starboard Wing Tunnel portals!
  const midUpperHullStations: HullStation[] = [
    { z: -10.4, halfW: 3.74, yKeel: 5.25, yChine: 5.55, yShoulder: 7.82, yCrown: 9.18 },
    { z: -2.0, halfW: 3.76, yKeel: 5.25, yChine: 5.55, yShoulder: 7.9, yCrown: 9.28 },
    { z: 6.1, halfW: 3.76, yKeel: 5.25, yChine: 5.55, yShoulder: 7.94, yCrown: 9.32 },
    { z: 8.0, halfW: 3.72, yKeel: 5.25, yChine: 5.55, yShoulder: 7.95, yCrown: 9.32 },
    { z: 9.9, halfW: 3.63, yKeel: 5.25, yChine: 5.56, yShoulder: 7.97, yCrown: 9.31 },
    { z: 10.8, halfW: 3.58, yKeel: 5.25, yChine: 5.56, yShoulder: 7.98, yCrown: 9.3 },
    { z: 14.05, halfW: 3.26, yKeel: 5.25, yChine: 5.56, yShoulder: 8.0, yCrown: 9.27 },
  ];
  const midUpperInnerStations: HullStation[] = midUpperHullStations.map((s) => ({
    z: s.z,
    halfW: s.halfW - 0.18,
    yKeel: 5.38,
    yChine: 5.62,
    yShoulder: s.yShoulder - 0.14,
    yCrown: s.yCrown - 0.16,
  }));
  const midUpperGeo = trackTmp(
    buildWatertightHullLoftGeometry(midUpperHullStations, true, {
      capBack: false,
      capFront: false,
      skipPortalRange: { zMin: 6.1, zMax: 9.9, kRightMin: 7, kRightMax: 11 },
    })
  );
  const midUpperInnerGeo = trackTmp(
    buildWatertightHullLoftGeometry(midUpperInnerStations, true, {
      capBack: false,
      capFront: false,
      invertWinding: true,
      skipPortalRange: { zMin: 6.1, zMax: 9.9, kRightMin: 7, kRightMax: 11 },
    })
  );
  const midUpperOccGeo = trackTmp(buildWatertightHullLoftGeometry(midUpperHullStations, false));
  staticExtBuilder.add(new THREE.Mesh(midUpperGeo, duramoldMat));
  staticIntBuilder.add(new THREE.Mesh(midUpperInnerGeo, birchMat));
  appendGeometryToRaw(extOccPos, extOccIdx, midUpperOccGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, midUpperOccGeo);

  // 5) Continuous Smooth Aerodynamic Flight-Deck Coaming & Sculpted Sloped Nose Hood (z: 13.6..33.32)
  //    Replaces cheek boxes, angled shoulder slabs, side sill boxes, and sawtooth cockpit sills!
  const aeroNoseCoamingGeo = trackTmp(buildWatertightAeroNoseCoamingGeometry(true));
  const aeroNoseCoamingOccGeo = trackTmp(buildWatertightAeroNoseCoamingGeometry(false));
  staticExtBuilder.add(new THREE.Mesh(aeroNoseCoamingGeo, duramoldMat));
  appendGeometryToRaw(extOccPos, extOccIdx, aeroNoseCoamingOccGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, aeroNoseCoamingOccGeo);

  // 6) True-Ellipsoid Vaulted Dorsal Roof Canopy & Streamlined Brow (z: 13.6..28.40, y: 8.00..9.28)
  //    Replaces flat upper side headers, sawtooth cockpit brow boxes, and protruding ceiling slabs!
  const aeroRoofCapGeo = trackTmp(buildWatertightAeroRoofCapGeometry(true));
  const aeroRoofCapOccGeo = trackTmp(buildWatertightAeroRoofCapGeometry(false));
  staticExtBuilder.add(new THREE.Mesh(aeroRoofCapGeo, duramoldMat));
  appendGeometryToRaw(extOccPos, extOccIdx, aeroRoofCapOccGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, aeroRoofCapOccGeo);

  // 7) Raked Aerodynamic Panoramic Cockpit & Flight-Deck Glazing + Slim Flush Mullions
  //    Every glass pane and structural mullion lies strictly along the smooth ruled surface between
  //    the lower coaming rim (y=6.38) and raked upper roof brow (y=8.02) — ZERO protruding boxes!
  const _mullionUp = new THREE.Vector3(0, 1, 0);
  const _mullionDir = new THREE.Vector3();
  const _mullionQuat = new THREE.Quaternion();
  const _mullionMid = new THREE.Vector3();
  const _mullionScale = new THREE.Vector3(1, 1, 1);
  const _mullionMat = new THREE.Matrix4();

  const addFlushRakedMullion = (
    bot: THREE.Vector3,
    top: THREE.Vector3,
    wThick: number,
    dThick: number,
    mat: THREE.Material
  ) => {
    _mullionDir.subVectors(top, bot);
    const len = _mullionDir.length() + 0.08;
    _mullionDir.normalize();
    _mullionQuat.setFromUnitVectors(_mullionUp, _mullionDir);
    _mullionMid.addVectors(bot, top).multiplyScalar(0.5);
    _mullionMat.compose(_mullionMid, _mullionQuat, _mullionScale);
    const mGeo = trackTmp(new THREE.BoxGeometry(wThick, len, dThick));
    const mMesh = new THREE.Mesh(mGeo, mat);
    mMesh.applyMatrix4(_mullionMat);
    staticExtBuilder.add(mMesh);
    appendMatrixBoxToRaw(intOccPos, intOccIdx, wThick, len, dThick, _mullionMat);
  };

  const addRakedGlassQuad = (
    b0: THREE.Vector3,
    b1: THREE.Vector3,
    t1: THREE.Vector3,
    t0: THREE.Vector3
  ) => {
    const qGeo = trackTmp(new THREE.BufferGeometry());
    qGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [b0.x, b0.y, b0.z, b1.x, b1.y, b1.z, t1.x, t1.y, t1.z, t0.x, t0.y, t0.z],
        3
      )
    );
    qGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    qGeo.setIndex([0, 1, 2, 0, 2, 3]);
    qGeo.computeVertexNormals();
    staticExtBuilder.add(new THREE.Mesh(qGeo, glassMat));
  };

  // Straight Flight Deck side panoramic windows (tumblehome-raked smoothly; mullions straddle the glass symmetrically -> ZERO glass/mullion coplanars!)
  const sideWinZStart = 14.02;
  const sideWinZEnd = AERO_Z_ARC;
  const winInsetBot = 0.16; // Centerline of window & mullions (inside coaming rim 3.08, outside inner wall 2.66)
  const winInsetTop = 0.13; // Centerline of window & mullions (inside brow rim 2.74, outside inner brow 2.42)
  for (const side of [-1, 1] as const) {
    const sb0 = new THREE.Vector3(side * (AERO_SILL_W - winInsetBot), AERO_SILL_Y - 0.02, sideWinZStart);
    const sb1 = new THREE.Vector3(side * (AERO_SILL_W - winInsetBot), AERO_SILL_Y - 0.02, sideWinZEnd);
    const st1 = new THREE.Vector3(side * (AERO_BROW_W - winInsetTop), AERO_BROW_Y + 0.02, sideWinZEnd);
    const st0 = new THREE.Vector3(side * (AERO_BROW_W - winInsetTop), AERO_BROW_Y + 0.02, sideWinZStart);
    if (side > 0) {
      addRakedGlassQuad(sb0, sb1, st1, st0);
    } else {
      addRakedGlassQuad(sb1, sb0, st0, st1);
    }
    for (const mz of [14.18, 16.92, 19.68, 22.44]) {
      addFlushRakedMullion(
        new THREE.Vector3(side * (AERO_SILL_W - winInsetBot), AERO_SILL_Y - 0.02, mz),
        new THREE.Vector3(side * (AERO_BROW_W - winInsetTop), AERO_BROW_Y + 0.02, mz),
        0.16,
        0.16,
        duramoldTrimMat
      );
    }
  }

  // 8-panel wraparound aerodynamic raked cockpit windshield (theta: 0 -> PI)
  // Glass sits along exact centerline of the 0.14m mullions so mullions frame the glass cleanly on both sides with ZERO coplanars!
  const windshieldPanels = 8;
  const wsBotPts: THREE.Vector3[] = [];
  const wsTopPts: THREE.Vector3[] = [];
  for (let wi = 0; wi <= windshieldPanels; wi++) {
    const theta = (wi / windshieldPanels) * Math.PI;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    wsBotPts.push(
      new THREE.Vector3(
        (AERO_SILL_W - winInsetBot) * cosT,
        AERO_SILL_Y - 0.02,
        AERO_Z_ARC + (AERO_SILL_L - winInsetBot) * sinT
      )
    );
    wsTopPts.push(
      new THREE.Vector3(
        (AERO_BROW_W - winInsetTop) * cosT,
        AERO_BROW_Y + 0.02,
        AERO_Z_ARC + (AERO_BROW_L - winInsetTop) * sinT
      )
    );
  }
  for (let wi = 0; wi < windshieldPanels; wi++) {
    addRakedGlassQuad(wsBotPts[wi], wsBotPts[wi + 1], wsTopPts[wi + 1], wsTopPts[wi]);
    addFlushRakedMullion(wsBotPts[wi], wsTopPts[wi], 0.14, 0.14, duramoldTrimMat);
  }
  addFlushRakedMullion(
    wsBotPts[windshieldPanels],
    wsTopPts[windshieldPanels],
    0.14,
    0.14,
    duramoldTrimMat
  );

  // Sculpted smooth Wing-Root Dorsal Carry-Through Hump (raised to y=11.52 so player head has generous clearance on wing stairs!)
  // Belly sits strictly above midUpperInnerGeo's ceiling (y>=9.18) with portal cutouts at z in [6.1, 9.9] into the wing tunnels.
  const wingFairingStations: HullStation[] = [
    { z: -3.4, halfW: 1.9, yKeel: 9.14, yChine: 9.18, yShoulder: 9.26, yCrown: 9.36 },
    { z: 0.5, halfW: 3.55, yKeel: 9.18, yChine: 9.22, yShoulder: 10.28, yCrown: 10.92 },
    { z: 6.1, halfW: 3.85, yKeel: 9.2, yChine: 9.24, yShoulder: 10.78, yCrown: 11.48 },
    { z: 8.0, halfW: 3.85, yKeel: 9.2, yChine: 9.24, yShoulder: 10.82, yCrown: 11.52 },
    { z: 9.9, halfW: 3.72, yKeel: 9.2, yChine: 9.24, yShoulder: 10.68, yCrown: 11.38 },
    { z: 11.8, halfW: 3.55, yKeel: 9.18, yChine: 9.22, yShoulder: 10.35, yCrown: 10.95 },
    { z: 15.0, halfW: 1.75, yKeel: 9.14, yChine: 9.18, yShoulder: 9.28, yCrown: 9.38 },
  ];
  const wingFairingGeo = trackTmp(
    buildWatertightHullLoftGeometry(wingFairingStations, true, {
      skipPortalRange: { zMin: 6.1, zMax: 9.9, kRightMin: 0, kRightMax: 5 },
    })
  );
  // Inward-facing laminated birchwood cupola liner inside the raised fuselage hump (z: 6.06..9.94, yCrown: 11.26)
  const wingFairingInnerStations: HullStation[] = [
    { z: 6.06, halfW: 3.65, yKeel: 8.95, yChine: 9.0, yShoulder: 10.52, yCrown: 11.22 },
    { z: 8.0, halfW: 3.65, yKeel: 8.95, yChine: 9.0, yShoulder: 10.56, yCrown: 11.26 },
    { z: 9.94, halfW: 3.52, yKeel: 8.95, yChine: 9.0, yShoulder: 10.42, yCrown: 11.12 },
  ];
  const wingFairingInnerGeo = trackTmp(
    buildWatertightHullLoftGeometry(wingFairingInnerStations, true, {
      capBack: true,
      capFront: true,
      invertWinding: true,
      skipPortalRange: { zMin: 6.0, zMax: 10.0, kRightMin: 0, kRightMax: 5 },
    })
  );
  const wingFairingOccGeo = trackTmp(buildWatertightHullLoftGeometry(wingFairingStations, false));
  staticExtBuilder.add(new THREE.Mesh(wingFairingGeo, duramoldMat));
  staticIntBuilder.add(new THREE.Mesh(wingFairingInnerGeo, birchMat));
  appendGeometryToRaw(extOccPos, extOccIdx, wingFairingOccGeo);
  appendGeometryToRaw(intOccPos, intOccIdx, wingFairingOccGeo);

  // --------------------------------------------------------------------------
  // 1B. FULL-SCALE 97.54 m SMOOTH NACA AIRFOIL HIGH WING (x in [-48.77, +48.77])
  // --------------------------------------------------------------------------
  const mainWingStations: WingStation[] = [
    { x: 2.6, yCenter: 8.65, zLead: 13.6, zTrail: -1.9, thickness: 3.75 }, // Root carry-through (15.5 m chord!)
    { x: 6.6, yCenter: 8.8, zLead: 13.38, zTrail: -1.72, thickness: 3.52 },
    { x: 10.6, yCenter: 8.95, zLead: 13.1, zTrail: -1.5, thickness: 3.25 }, // Inboard engine #4/#5
    { x: 17.5, yCenter: 9.22, zLead: 12.55, zTrail: -0.95, thickness: 2.75 }, // Engine #3/#6
    { x: 24.4, yCenter: 9.5, zLead: 11.95, zTrail: -0.25, thickness: 2.28 }, // Engine #2/#7
    { x: 31.3, yCenter: 9.78, zLead: 11.25, zTrail: 0.55, thickness: 1.82 }, // Outboard engine #1/#8
    { x: 37.2, yCenter: 10.02, zLead: 10.6, zTrail: 1.45, thickness: 1.42 }, // Stabilizing float station
    { x: 43.2, yCenter: 10.26, zLead: 9.8, zTrail: 2.62, thickness: 1.02 },
    { x: 47.4, yCenter: 10.43, zLead: 8.75, zTrail: 3.75, thickness: 0.68 }, // Rounded tip extends smoothly to 48.77 m!
  ];
  // Hollow inward laminated birchwood wing tunnel liner (x in [3.25, 36.2], strictly inset inside NACA 2415 skin!)
  const wingInnerStations: WingStation[] = [
    { x: 3.25, yCenter: 8.674, zLead: 13.14, zTrail: -1.44, thickness: 3.45 },
    ...mainWingStations.slice(1, 7).map((st) => ({
      x: st.x === 37.2 ? 36.2 : st.x,
      yCenter: st.x === 37.2 ? 9.98 : st.yCenter,
      zLead: st.zLead - 0.44,
      zTrail: st.zTrail + 0.44,
      thickness: Math.max(0.5, st.thickness - 0.24),
    })),
  ];
  for (const side of [-1, 1] as const) {
    const wingGeo = trackTmp(
      buildWatertightWingHalfGeometry(mainWingStations, side, true, { capRoot: false, capTip: true })
    );
    const wingInnerGeo = trackTmp(
      buildWatertightWingHalfGeometry(wingInnerStations, side, true, {
        capRoot: false,
        capTip: true,
        invertWinding: true,
      })
    );
    const wingOccGeo = trackTmp(buildWatertightWingHalfGeometry(mainWingStations, side, false));
    staticExtBuilder.add(new THREE.Mesh(wingGeo, duramoldMat));
    staticIntBuilder.add(new THREE.Mesh(wingInnerGeo, birchMat));
    appendGeometryToRaw(extOccPos, extOccIdx, wingOccGeo);
    appendGeometryToRaw(intOccPos, intOccIdx, wingOccGeo);

    // Classic dark navy wingtip accent stripe & aileron seam strip
    addExtBox(5.5, 0.08, 0.24, side * 42.5, 10.46, 4.0, duramoldTrimMat, 0, -side * 0.14, side * 0.04);

    // Wingtip Navigation Light (Port +X = RED, Starboard -X = GREEN)
    const navBulb = new THREE.Mesh(
      trackTmp(new THREE.SphereGeometry(0.42, 12, 10)),
      side > 0 ? navRedMat : navGreenMat
    );
    navBulb.position.set(side * 48.88, 10.5, 6.25);
    staticExtBuilder.add(navBulb);
  }

  // --------------------------------------------------------------------------
  // 1C. EIGHT SMOOTH NACA-COWLED PRATT & WHITNEY R-4360 ENGINES & 5.23 m PROPS
  // --------------------------------------------------------------------------
  const engineXOffsets = [10.6, 17.5, 24.4, 31.3];
  const propHubs: THREE.Group[] = [];
  const propBlurMeshes: THREE.Mesh[] = [];
  const enginePairIndex: number[] = []; // 0 = inboard (#4/#5) .. 3 = outboard (#1/#8)

  const nacelleLatheGeo = regGeo(buildStreamlinedNacelleGeometry());
  const cowlLipRingGeo = regGeo(new THREE.TorusGeometry(1.12, 0.12, 10, 24));
  const intakeDiskGeo = regGeo(new THREE.CircleGeometry(0.98, 20));
  const spinnerGeo = regGeo(buildStreamlinedSpinnerGeometry());
  const bladeGeo = regGeo(new THREE.BoxGeometry(0.32, 2.52, 0.06));
  const bladeTipGeo = regGeo(new THREE.BoxGeometry(0.33, 0.36, 0.07));
  const propBlurGeo = regGeo(new THREE.CircleGeometry(2.62, 24)); // 5.24 m diameter!

  for (let ei = 0; ei < engineXOffsets.length; ei++) {
    const absX = engineXOffsets[ei];
    const tWing = (absX - 2.6) / (48.77 - 2.6);
    const nacY = THREE.MathUtils.lerp(8.68, 10.42, tWing) - 0.15;
    const nacLeadZ = THREE.MathUtils.lerp(13.55, 9.5, tWing) + 2.75;

    for (const side of [-1, 1] as const) {
      const ex = side * absX;
      // Smooth 24-segment LatheGeometry NACA radial cowling + tapered aft wing-blend fairing
      const nacMesh = new THREE.Mesh(nacelleLatheGeo, duramoldMat);
      nacMesh.position.set(ex, nacY, nacLeadZ + 0.1);
      staticExtBuilder.add(nacMesh);

      // Brushed aluminum leading cowling lip ring & dark recessed radial engine face
      const cowlRing = new THREE.Mesh(cowlLipRingGeo, cowlMat);
      cowlRing.position.set(ex, nacY, nacLeadZ + 1.62);
      staticExtBuilder.add(cowlRing);

      const intakeMesh = new THREE.Mesh(intakeDiskGeo, intakeDarkMat);
      intakeMesh.position.set(ex, nacY, nacLeadZ + 1.48);
      staticExtBuilder.add(intakeMesh);

      // Watertight box occluder for each engine nacelle
      appendBoxToRaw(extOccPos, extOccIdx, 2.55, 2.55, 7.6, ex, nacY, nacLeadZ - 2.0);

      // Animated 4-blade Hamilton Standard Propeller + Spinning Blur Disc
      const hub = new THREE.Group();
      hub.position.set(ex, nacY, nacLeadZ + 1.88);
      const spinner = new THREE.Mesh(spinnerGeo, cowlMat);
      spinner.position.set(0, 0, 0.05);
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
  // 1D. TWO SMOOTH UNDERWING STABILIZING FLOATS (PONTOONS) AT x = ±36.8 m
  // --------------------------------------------------------------------------
  const floatHullStations: HullStation[] = [
    { z: -5.4, halfW: 0.1, yKeel: 0.58, yChine: 0.72, yShoulder: 0.98, yCrown: 1.12 },
    { z: -4.1, halfW: 0.45, yKeel: 0.15, yChine: 0.56, yShoulder: 1.18, yCrown: 1.42 },
    { z: -2.2, halfW: 0.88, yKeel: -0.35, yChine: 0.35, yShoulder: 1.38, yCrown: 1.68 },
    { z: 0.6, halfW: 1.08, yKeel: -0.45, yChine: 0.28, yShoulder: 1.48, yCrown: 1.8 },
    { z: 3.4, halfW: 1.06, yKeel: -0.42, yChine: 0.32, yShoulder: 1.48, yCrown: 1.78 },
    { z: 5.4, halfW: 0.84, yKeel: -0.22, yChine: 0.5, yShoulder: 1.48, yCrown: 1.74 },
    { z: 7.0, halfW: 0.54, yKeel: 0.14, yChine: 0.74, yShoulder: 1.42, yCrown: 1.64 },
    { z: 8.1, halfW: 0.26, yKeel: 0.55, yChine: 0.92, yShoulder: 1.32, yCrown: 1.48 },
    { z: 8.7, halfW: 0.09, yKeel: 0.84, yChine: 1.02, yShoulder: 1.2, yCrown: 1.3 },
  ];
  const floatGeoBase = trackTmp(buildWatertightHullLoftGeometry(floatHullStations, true));
  const floatOccBase = trackTmp(buildWatertightHullLoftGeometry(floatHullStations, false));
  const floatStrutGeo = trackTmp(new THREE.CylinderGeometry(0.28, 0.32, 8.3, 16));
  floatStrutGeo.scale(0.85, 1, 3.6); // Smooth streamlined teardrop vertical strut!
  const braceStrutUnitGeo = trackTmp(new THREE.CylinderGeometry(0.14, 0.14, 1.0, 12));
  braceStrutUnitGeo.scale(0.9, 1, 2.2);

  const _strutUp = new THREE.Vector3(0, 1, 0);
  const _strutDir = new THREE.Vector3();
  const _strutQuat = new THREE.Quaternion();
  const _strutMid = new THREE.Vector3();
  const _strutScale = new THREE.Vector3();
  const _strutMat = new THREE.Matrix4();

  const addOrientedBraceStrut = (bot: THREE.Vector3, top: THREE.Vector3) => {
    _strutDir.subVectors(top, bot);
    const len = _strutDir.length();
    _strutDir.normalize();
    _strutQuat.setFromUnitVectors(_strutUp, _strutDir);
    _strutMid.addVectors(bot, top).multiplyScalar(0.5);
    _strutScale.set(1, len, 1);
    _strutMat.compose(_strutMid, _strutQuat, _strutScale);
    const mesh = new THREE.Mesh(braceStrutUnitGeo, duramoldTrimMat);
    mesh.applyMatrix4(_strutMat);
    staticExtBuilder.add(mesh);
  };

  for (const side of [-1, 1] as const) {
    const fx = side * 36.8;
    const fzOff = 4.6;
    const fMat = new THREE.Matrix4().makeTranslation(fx, 0, fzOff);
    const fMesh = new THREE.Mesh(floatGeoBase, duramoldMat);
    fMesh.position.set(fx, 0, fzOff);
    staticExtBuilder.add(fMesh);
    appendGeometryToRaw(extOccPos, extOccIdx, floatOccBase, fMat);

    // Smooth streamlined teardrop main vertical strut + V-shaped bipod bracing struts (pontoon crown -> wing underside!)
    const mainStrut = new THREE.Mesh(floatStrutGeo, duramoldMat);
    mainStrut.position.set(fx, 5.6, fzOff + 1.2);
    staticExtBuilder.add(mainStrut);
    appendBoxToRaw(extOccPos, extOccIdx, 0.52, 8.2, 2.0, fx, 5.6, fzOff + 1.2);

    const braceZ = fzOff + 1.1;
    // Inboard V-strut: anchors inside pontoon crown -> fans upward & inboard into wing underside
    addOrientedBraceStrut(
      new THREE.Vector3(fx - side * 0.22, 1.5, braceZ),
      new THREE.Vector3(fx - side * 4.1, 9.6, braceZ)
    );
    // Outboard V-strut: anchors inside pontoon crown -> fans upward & outboard into wing underside
    addOrientedBraceStrut(
      new THREE.Vector3(fx + side * 0.22, 1.5, braceZ),
      new THREE.Vector3(fx + side * 3.8, 9.9, braceZ)
    );
  }

  // --------------------------------------------------------------------------
  // 1E. TOWERING 24.18 m SMOOTH VERTICAL TAIL FIN & 34.6 m DIHEDRAL STABILIZER
  // --------------------------------------------------------------------------
  const vFinStations: FinStation[] = [
    { y: 5.55, zLead: -30.8, zTrail: -33.2, halfThick: 0.28 }, // Anchors inside aft tail cone tip
    { y: 6.6, zLead: -27.2, zTrail: -33.25, halfThick: 0.56 }, // Clears walkable tailboom ceiling
    { y: 7.6, zLead: -21.2, zTrail: -33.25, halfThick: 0.78 }, // Nested in dorsal skin above inner vault
    { y: 8.45, zLead: -15.8, zTrail: -33.25, halfThick: 0.92 }, // Long sweeping dorsal fillet
    { y: 10.2, zLead: -21.4, zTrail: -33.2, halfThick: 0.86 },
    { y: 12.2, zLead: -22.6, zTrail: -33.1, halfThick: 0.78 }, // Horizontal stabilizer junction
    { y: 15.2, zLead: -23.85, zTrail: -32.9, halfThick: 0.66 },
    { y: 18.2, zLead: -25.1, zTrail: -32.65, halfThick: 0.54 },
    { y: 20.5, zLead: -26.2, zTrail: -32.35, halfThick: 0.42 },
    { y: 21.8, zLead: -27.1, zTrail: -32.0, halfThick: 0.3 }, // Rounded dome cap rises to exact 22.42 m (24.18 m above keel)!
  ];
  const vFinGeo = trackTmp(buildWatertightVerticalFinGeometry(vFinStations, true));
  const vFinOccGeo = trackTmp(buildWatertightVerticalFinGeometry(vFinStations, false));
  staticExtBuilder.add(new THREE.Mesh(vFinGeo, duramoldMat));
  appendGeometryToRaw(extOccPos, extOccIdx, vFinOccGeo);

  // High-mounted 34.6 m-span horizontal stabilizer with smooth NACA airfoil & rounded tips
  const hStabStations: WingStation[] = [
    { x: 0.5, yCenter: 11.45, zLead: -22.4, zTrail: -31.6, thickness: 1.15 },
    { x: 4.5, yCenter: 11.94, zLead: -23.0, zTrail: -31.15, thickness: 1.0 },
    { x: 8.8, yCenter: 12.46, zLead: -23.65, zTrail: -30.65, thickness: 0.84 },
    { x: 12.8, yCenter: 12.95, zLead: -24.3, zTrail: -30.15, thickness: 0.66 },
    { x: 16.0, yCenter: 13.34, zLead: -25.1, zTrail: -29.45, thickness: 0.46 }, // Rounded tip reaches exact 17.3 m (34.6 m span)!
  ];
  for (const side of [-1, 1] as const) {
    const hGeo = trackTmp(buildWatertightWingHalfGeometry(hStabStations, side, true));
    const hOccGeo = trackTmp(buildWatertightWingHalfGeometry(hStabStations, side, false));
    staticExtBuilder.add(new THREE.Mesh(hGeo, duramoldMat));
    appendGeometryToRaw(extOccPos, extOccIdx, hOccGeo);
  }

  // Flashing red tail beacon atop the 24.18 m vertical fin + white stern nav light
  const tailBeaconMesh = new THREE.Mesh(
    regGeo(new THREE.SphereGeometry(0.46, 12, 10)),
    beaconMat
  );
  tailBeaconMesh.position.set(0, 22.62, -29.6);
  rootGroup.add(tailBeaconMesh);

  const tailWhiteBulb = new THREE.Mesh(
    trackTmp(new THREE.SphereGeometry(0.35, 10, 8)),
    navWhiteMat
  );
  tailWhiteBulb.position.set(0, 5.45, -33.42);
  staticExtBuilder.add(tailWhiteBulb);

  // ==========================================================================
  // 2. HERMETICALLY SEALED WALKABLE MULTI-LEVEL LAMINATED BIRCHWOOD INTERIOR
  // ==========================================================================
  const interiorColliders: CollisionBox[] = [];
  const interiorFloors: HotelFloorSlab[] = [];
  const interiorStairs: HotelStairFlight[] = [];

  // 2A. Lower Cargo Deck Floor (width 7.06 buried inside walls +/-3.24..+/-3.74, ends cleanly at z=25.30)
  addIntBox(7.06, 0.24, 35.6, 0, CARGO_DECK_LOCAL_Y - 0.12, 7.5, cargoDeckMat);
  interiorFloors.push({
    minX: -3.18,
    maxX: 3.18,
    minZ: -9.8,
    maxZ: 25.1,
    y: CARGO_DECK_LOCAL_Y,
  });

  // Full wall-to-wall Lower Cargo Hold Birchwood Ceiling / Upper Subfloor (y: 5.21..5.45, width 7.06 -> ZERO side leaks, ZERO poking!)
  // 1) Aft & Mid Cargo Hold ceiling (z: -10.3 .. +20.65)
  addIntBox(7.06, 0.24, 30.95, 0, FLIGHT_DECK_LOCAL_Y - 0.12, 5.175, cargoDeckMat, 0, 0, 0, true);
  appendBoxToRaw(intOccPos, intOccIdx, 7.06, 0.24, 30.95, 0, FLIGHT_DECK_LOCAL_Y - 0.12, 5.175);
  // 2) Side ceiling / catwalk slabs flanking the stairwell cutout (z: 20.6..24.65, x: +/-1.14..+/-3.54)
  for (const side of [-1, 1] as const) {
    const slabW = 2.4;
    const slabX = side * (1.14 + slabW * 0.5);
    addIntBox(slabW, 0.24, 4.1, slabX, FLIGHT_DECK_LOCAL_Y - 0.12, 22.62, cargoDeckMat, 0, 0, 0, true);
    appendBoxToRaw(intOccPos, intOccIdx, slabW, 0.24, 4.1, slabX, FLIGHT_DECK_LOCAL_Y - 0.12, 22.62);
  }
  // 3) Forward lower ceiling slab bridging stairwell top to forward bulkhead (z: 24.6..25.35, width 7.06)
  addIntBox(7.06, 0.24, 0.78, 0, FLIGHT_DECK_LOCAL_Y - 0.12, 24.98, cargoDeckMat, 0, 0, 0, true);
  appendBoxToRaw(intOccPos, intOccIdx, 7.06, 0.24, 0.78, 0, FLIGHT_DECK_LOCAL_Y - 0.12, 24.98);

  // Watertight elliptical Cockpit Floor Slab (strictly recessed inside coaming wall thickness: ZERO leaks & ZERO exterior poking!)
  const cockpitFloorPoly: Array<[number, number]> = [[2.86, 25.0]];
  const floorArcSegs = 12;
  for (let fi = 0; fi <= floorArcSegs; fi++) {
    const th = (fi / floorArcSegs) * Math.PI;
    cockpitFloorPoly.push([2.86 * Math.cos(th), AERO_Z_ARC + 3.74 * Math.sin(th)]);
  }
  cockpitFloorPoly.push([-2.86, 25.0]);
  const cockpitFloorSlabGeo = trackTmp(
    buildWatertightConvexSlab(cockpitFloorPoly, FLIGHT_DECK_LOCAL_Y - 0.24, FLIGHT_DECK_LOCAL_Y)
  );
  staticIntBuilder.add(new THREE.Mesh(cockpitFloorSlabGeo, cargoDeckMat));
  appendGeometryToRaw(intOccPos, intOccIdx, cockpitFloorSlabGeo);

  // Subtle recessed overhead structural birch ribs inside the vaulted dorsal roof dome (strictly inside roof arch!)
  for (let frz = 15.0; frz <= 24.8; frz += 2.45) {
    addIntBox(3.7, 0.14, 0.16, 0, 8.42, frz, birchRibMat);
  }

  // Interior birchwood curved structural laminated hull ribs every 3.4 m along Lower Cargo Hold
  for (let rz = -9.5; rz <= 24.5; rz += 3.4) {
    for (const side of [-1, 1] as const) {
      // Skip rib right across the starboard boarding door
      if (side < 0 && rz > 17.5 && rz < 21.8) continue;
      addIntBox(0.24, 2.75, 0.24, side * 3.14, CARGO_DECK_LOCAL_Y + 1.375, rz, birchRibMat, 0, 0, 0, true);
    }
    // Overhead laminated birch cross-beam supporting the upper deck
    if (rz < 20.2) {
      addIntBox(6.35, 0.22, 0.24, 0, FLIGHT_DECK_LOCAL_Y - 0.3, rz, birchRibMat, 0, 0, 0, true);
    }
  }

  // Interior birchwood wall paneling along lower hold (butts cleanly at y=3.63 & y=4.87 -> ZERO pier coplanars!)
  for (const side of [-1, 1] as const) {
    const px = side * 3.22;
    if (side > 0) {
      addIntBox(0.06, 1.08, 35.2, px, 3.09, 7.6, birchMat);
    } else {
      addIntBox(0.06, 1.08, 28.6, px, 3.09, 4.0, birchMat);
      addIntBox(0.06, 1.08, 4.0, px, 3.09, 23.25, birchMat);
    }
    // Continuous birchwood interior upper frieze above portholes & boarding door (y: 4.87..5.21)
    addIntBox(0.06, 0.34, 35.2, px, 5.04, 7.6, birchMat);
  }

  // --------------------------------------------------------------------------
  // Helper samplers for exact flush interior frames & crossing struts
  // --------------------------------------------------------------------------
  const sampleHullStations = (stations: HullStation[], z: number): HullStation => {
    if (z <= stations[0].z) return stations[0];
    const last = stations[stations.length - 1];
    if (z >= last.z) return last;
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i];
      const b = stations[i + 1];
      if (z >= a.z && z <= b.z) {
        const t = (z - a.z) / Math.max(0.0001, b.z - a.z);
        return {
          z,
          halfW: THREE.MathUtils.lerp(a.halfW, b.halfW, t),
          yKeel: THREE.MathUtils.lerp(a.yKeel, b.yKeel, t),
          yChine: THREE.MathUtils.lerp(a.yChine, b.yChine, t),
          yShoulder: THREE.MathUtils.lerp(a.yShoulder, b.yShoulder, t),
          yCrown: THREE.MathUtils.lerp(a.yCrown, b.yCrown, t),
        };
      }
    }
    return last;
  };

  const sampleWingInnerProfileY = (absX: number, z: number): { yBot: number; yTop: number; valid: boolean } => {
    let st = wingInnerStations[0];
    const last = wingInnerStations[wingInnerStations.length - 1];
    if (absX >= last.x) {
      st = last;
    } else {
      for (let i = 0; i < wingInnerStations.length - 1; i++) {
        const a = wingInnerStations[i];
        const b = wingInnerStations[i + 1];
        if (absX >= a.x && absX <= b.x) {
          const t = (absX - a.x) / Math.max(0.0001, b.x - a.x);
          st = {
            x: absX,
            yCenter: THREE.MathUtils.lerp(a.yCenter, b.yCenter, t),
            zLead: THREE.MathUtils.lerp(a.zLead, b.zLead, t),
            zTrail: THREE.MathUtils.lerp(a.zTrail, b.zTrail, t),
            thickness: THREE.MathUtils.lerp(a.thickness, b.thickness, t),
          };
          break;
        }
      }
    }
    const chord = st.zLead - st.zTrail;
    const tc = (st.zLead - z) / Math.max(0.01, chord);
    if (tc <= 0.04 || tc >= 0.94) {
      return { yBot: st.yCenter, yTop: st.yCenter, valid: false };
    }
    // Smooth analytical fit matching our NACA 2415 inner liner (safely recessed 0.06 m inside liner skin)
    const upperF =
      tc < 0.36
        ? 0.52 * Math.sin((tc / 0.36) * Math.PI * 0.5)
        : 0.52 * Math.cos(((tc - 0.36) / 0.64) * Math.PI * 0.5);
    const lowerF =
      tc < 0.28
        ? -0.42 * Math.sin((tc / 0.28) * Math.PI * 0.5)
        : -0.42 * Math.pow(1 - (tc - 0.28) / 0.72, 1.35);
    return {
      yBot: st.yCenter + lowerF * st.thickness + 0.06,
      yTop: st.yCenter + upperF * st.thickness - 0.06,
      valid: true,
    };
  };

  // Aft Cargo Hold Bulkhead (z = -10.0) with OPEN 2.5 m framed archway into Aft Tailboom Cavern!
  for (const side of [-1, 1] as const) {
    const wallW = 2.29;
    const wallX = side * (1.25 + wallW * 0.5);
    addIntBox(wallW, 2.98, 0.34, wallX, 3.91, -10.0, birchMat, 0, 0, 0, true);
    appendBoxToRaw(intOccPos, intOccIdx, wallW, 2.98, 0.34, wallX, 3.91, -10.0);
    // Brass doorway jambs
    addIntBox(0.1, 2.34, 0.42, side * 1.25, CARGO_DECK_LOCAL_Y + 1.17, -10.0, mats.agedBrass);
  }
  addIntBox(2.54, 0.56, 0.34, 0, 5.12, -10.0, birchMat, 0, 0, 0, true);
  appendBoxToRaw(intOccPos, intOccIdx, 2.54, 0.56, 0.34, 0, 5.12, -10.0);
  addIntBox(2.64, 0.1, 0.42, 0, 4.86, -10.0, mats.agedBrass);

  // Forward Lower Bulkhead under Nose (z = +25.25) with OPEN 2.2 m framed archway into Bow Mooring Bay!
  for (const side of [-1, 1] as const) {
    const wallW = 2.43;
    const wallX = side * (1.1 + wallW * 0.5);
    addIntBox(wallW, 2.98, 0.34, wallX, 3.91, 25.25, birchMat, 0, 0, 0, true);
    appendBoxToRaw(intOccPos, intOccIdx, wallW, 2.98, 0.34, wallX, 3.91, 25.25);
    addIntBox(0.1, 2.28, 0.42, side * 1.1, CARGO_DECK_LOCAL_Y + 1.14, 25.25, mats.agedBrass);
  }
  addIntBox(2.24, 0.62, 0.34, 0, 5.09, 25.25, birchMat, 0, 0, 0, true);
  appendBoxToRaw(intOccPos, intOccIdx, 2.24, 0.62, 0.34, 0, 5.09, 25.25);
  addIntBox(2.34, 0.1, 0.42, 0, 4.82, 25.25, mats.agedBrass);

  // Wooden passenger/crew bench seating along port & starboard cargo flanks (clear center aisle!)
  for (const side of [-1, 1] as const) {
    const bx = side * 2.58;
    const benchSpans: Array<[number, number]> =
      side > 0 ? [[-7.0, 1.2], [5.2, 16.4]] : [[-7.0, 1.2], [5.2, 15.8]];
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

  // Stowed wooden aviation cargo crates neatly tucked along aft flanks (clear of center tailboom archway!)
  const crateSpecs = [
    { x: 2.38, z: -8.65, w: 1.15, h: 1.05, d: 1.15 },
    { x: -2.4, z: -8.55, w: 1.05, h: 0.92, d: 1.18 },
    { x: 2.32, z: -8.65, w: 0.74, h: 0.66, d: 0.74, yOff: 1.05 },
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

  // --------------------------------------------------------------------------
  // 2B-BOW. WALKABLE FORWARD BOW & MOORING BAY (z: 25.1..28.9) + NOSE STRUTS
  // --------------------------------------------------------------------------
  const BOW_PLATFORM_Y = 2.82;
  // Aft bow entry floor flush with cargo deck (z: 25.1..27.2) + raised bow mooring platform (z: 27.4..29.1) clearing lowerHull!
  addIntBox(6.2, 0.22, 2.2, 0, CARGO_DECK_LOCAL_Y - 0.11, 26.2, cargoDeckMat);
  addIntBox(5.2, 0.22, 1.85, 0, BOW_PLATFORM_Y - 0.11, 28.25, cargoDeckMat);
  // Subtle single step riser at z=27.32
  addIntBox(5.4, 0.14, 0.36, 0, CARGO_DECK_LOCAL_Y + 0.07, 27.25, birchRibMat);
  interiorFloors.push({ minX: -2.75, maxX: 2.75, minZ: 25.0, maxZ: 27.35, y: CARGO_DECK_LOCAL_Y });
  interiorFloors.push({ minX: -2.25, maxX: 2.25, minZ: 27.25, maxZ: 28.9, y: BOW_PLATFORM_Y });

  // Brass bow overlook guardrail & twin bronze mooring bollards
  addIntBox(4.4, 0.07, 0.07, 0, BOW_PLATFORM_Y + 0.92, 28.88, mats.agedBrass);
  for (const bx of [-2.1, -0.8, 0.8, 2.1]) {
    addIntBox(0.07, 0.92, 0.07, bx, BOW_PLATFORM_Y + 0.46, 28.88, mats.agedBrass);
  }
  for (const side of [-1, 1] as const) {
    addIntBox(0.42, 0.34, 0.42, side * 1.75, BOW_PLATFORM_Y + 0.17, 28.35, mats.rustedIron);
    addIntBox(0.48, 0.08, 0.48, side * 1.75, BOW_PLATFORM_Y + 0.36, 28.35, mats.agedBrass);
  }

  // Forward nose cone laminated birch ribs & crossing X-struts (z: 26.4..32.3, strictly inside forwardBowInnerStations!)
  const bowRibZs = [26.6, 28.0, 29.4, 30.6, 31.7, 32.45];
  for (let i = 0; i < bowRibZs.length; i++) {
    const bz = bowRibZs[i];
    const st = sampleHullStations(forwardBowInnerStations, bz);
    const rw = Math.max(0.2, st.halfW - 0.12);
    const yLo = Math.max(st.yChine + 0.14, bz < 29.2 ? BOW_PLATFORM_Y : st.yChine + 0.18);
    const yHi = Math.max(yLo + 0.25, st.yShoulder - 0.1);
    for (const side of [-1, 1] as const) {
      addInteriorStrut(side * rw, yLo, bz, side * rw * 0.84, yHi, bz, 0.12, 0.12, birchRibMat, i >= 2);
    }
    addInteriorStrut(-rw * 0.82, yHi, bz, rw * 0.82, yHi, bz, 0.12, 0.12, birchRibMat);
    // Crossing X-struts inside nose bay forward of overlook rail
    if (bz >= 29.2 && rw > 0.32 && yHi - yLo > 0.45) {
      addInteriorStrut(-rw * 0.78, yLo + 0.06, bz, rw * 0.74, yHi - 0.06, bz, 0.1, 0.1, birchRibMat, true);
      addInteriorStrut(rw * 0.78, yLo + 0.06, bz, -rw * 0.74, yHi - 0.06, bz, 0.1, 0.1, birchRibMat, true);
    }
  }
  // Bow perimeter colliders
  interiorColliders.push(
    { minX: 2.72, maxX: 3.9, minZ: 25.1, maxZ: 29.3, minY: 2.2, maxY: 5.2 },
    { minX: -3.9, maxX: -2.72, minZ: 25.1, maxZ: 29.3, minY: 2.2, maxY: 5.2 },
    { minX: 2.22, maxX: 3.5, minZ: 27.1, maxZ: 29.3, minY: 2.2, maxY: 5.2 },
    { minX: -3.5, maxX: -2.22, minZ: 27.1, maxZ: 29.3, minY: 2.2, maxY: 5.2 },
    { minX: -3.2, maxX: 3.2, minZ: 28.82, maxZ: 29.5, minY: 2.2, maxY: 5.2 }
  );

  // --------------------------------------------------------------------------
  // 2B-TAIL. WALKABLE AFT TAILBOOM CAVERN (z: -10.0..-26.0) + CROSSING TAIL STRUTS
  // --------------------------------------------------------------------------
  const TAIL_RAMP_START_Z = -18.5;
  const TAIL_RAMP_END_Z = -26.0;
  const TAIL_RAMP_END_Y = 4.15;

  // Lower flat birchwood tailboom catwalk (z: -10.0..-18.5, y = 2.55, width 2.2 m)
  addIntBox(2.24, 0.2, 8.7, 0, CARGO_DECK_LOCAL_Y - 0.1, -14.25, cargoDeckMat, 0, 0, 0, true);
  interiorFloors.push({
    minX: -1.06,
    maxX: 1.06,
    minZ: TAIL_RAMP_START_Z - 0.1,
    maxZ: -9.8,
    y: CARGO_DECK_LOCAL_Y,
  });

  // Ascending birchwood tailboom ramp (z: -18.5 -> -26.0, y: 2.55 -> 4.15, width 1.64 m)
  const tailRampRise = TAIL_RAMP_END_Y - CARGO_DECK_LOCAL_Y;
  const tailRampRun = TAIL_RAMP_START_Z - TAIL_RAMP_END_Z; // 7.5 m
  const tailRampLen = Math.hypot(tailRampRise, tailRampRun);
  const tailRampPitch = Math.atan2(tailRampRise, tailRampRun);
  addIntBox(
    1.68,
    0.16,
    tailRampLen,
    0,
    (CARGO_DECK_LOCAL_Y + TAIL_RAMP_END_Y) * 0.5 - 0.08,
    (TAIL_RAMP_START_Z + TAIL_RAMP_END_Z) * 0.5,
    cargoDeckMat,
    tailRampPitch,
    0,
    0,
    true
  );
  interiorStairs.push({
    minX: -0.8,
    maxX: 0.8,
    minZ: TAIL_RAMP_END_Z,
    maxZ: TAIL_RAMP_START_Z,
    axis: 'z',
    dir: -1,
    yLow: CARGO_DECK_LOCAL_Y,
    yHigh: TAIL_RAMP_END_Y,
  });

  // Brass guardrails along lower tailboom walkway & ascending ramp + aft overlook rail
  for (const side of [-1, 1] as const) {
    // Flat section rail (z: -10.0..-18.5)
    addIntBox(0.07, 0.07, 8.5, side * 1.08, CARGO_DECK_LOCAL_Y + 0.92, -14.25, mats.agedBrass);
    addIntBox(0.07, 0.07, 8.5, side * 1.08, CARGO_DECK_LOCAL_Y + 0.46, -14.25, mats.agedBrass);
    for (let pz = -10.6; pz >= -18.4; pz -= 1.95) {
      addIntBox(0.07, 0.94, 0.07, side * 1.08, CARGO_DECK_LOCAL_Y + 0.47, pz, mats.agedBrass);
    }
    // Transition return rail at z = -18.5 (x = +/-1.08 -> +/-0.80)
    addIntBox(0.32, 0.07, 0.07, side * 0.94, CARGO_DECK_LOCAL_Y + 0.92, TAIL_RAMP_START_Z, mats.agedBrass);
    // Sloped ramp rail (z: -18.5..-26.0)
    addIntBox(
      0.07,
      0.07,
      tailRampLen,
      side * 0.82,
      (CARGO_DECK_LOCAL_Y + TAIL_RAMP_END_Y) * 0.5 + 0.92,
      (TAIL_RAMP_START_Z + TAIL_RAMP_END_Z) * 0.5,
      mats.agedBrass,
      tailRampPitch
    );
    addIntBox(
      0.07,
      0.07,
      tailRampLen,
      side * 0.82,
      (CARGO_DECK_LOCAL_Y + TAIL_RAMP_END_Y) * 0.5 + 0.46,
      (TAIL_RAMP_START_Z + TAIL_RAMP_END_Z) * 0.5,
      mats.agedBrass,
      tailRampPitch
    );
    for (let ri = 0; ri <= 4; ri++) {
      const f = ri / 4;
      const pz = THREE.MathUtils.lerp(TAIL_RAMP_START_Z, TAIL_RAMP_END_Z, f);
      const py = THREE.MathUtils.lerp(CARGO_DECK_LOCAL_Y, TAIL_RAMP_END_Y, f);
      addIntBox(0.07, 0.94, 0.07, side * 0.82, py + 0.47, pz, mats.agedBrass);
    }
  }
  // Aft lower overlook rail at z = -26.0
  addIntBox(1.7, 0.07, 0.07, 0, TAIL_RAMP_END_Y + 0.92, TAIL_RAMP_END_Z, mats.agedBrass);
  addIntBox(1.7, 0.07, 0.07, 0, TAIL_RAMP_END_Y + 0.46, TAIL_RAMP_END_Z, mats.agedBrass);

  // Lower tailboom colliders (strictly below Upper Tail Catwalk y = 5.45 where they overlap!)
  interiorColliders.push(
    { minX: 1.06, maxX: 3.6, minZ: -18.6, maxZ: -9.85, minY: 2.2, maxY: 5.15 },
    { minX: -3.6, maxX: -1.06, minZ: -18.6, maxZ: -9.85, minY: 2.2, maxY: 5.15 },
    { minX: 0.8, maxX: 2.8, minZ: -26.4, maxZ: -18.35, minY: 2.2, maxY: 5.15 },
    { minX: -2.8, maxX: -0.8, minZ: -26.4, maxZ: -18.35, minY: 2.2, maxY: 5.15 },
    { minX: 0.8, maxX: 2.4, minZ: -26.4, maxZ: -20.6, minY: 5.15, maxY: 6.4 },
    { minX: -2.4, maxX: -0.8, minZ: -26.4, maxZ: -20.6, minY: 5.15, maxY: 6.4 },
    { minX: -1.6, maxX: 1.6, minZ: -26.55, maxZ: -25.95, minY: 3.6, maxY: 6.8 }
  );

  // Suspended Upper Tail Catwalk (z: -10.0..-20.5, y = 5.45, width 1.9 m) overlooking the tailboom cavern!
  const UPPER_TAIL_END_Z = -20.5;
  addIntBox(1.94, 0.18, 10.6, 0, FLIGHT_DECK_LOCAL_Y - 0.09, -15.25, cargoDeckMat, 0, 0, 0, true);
  interiorFloors.push({
    minX: -0.92,
    maxX: 0.92,
    minZ: UPPER_TAIL_END_Z,
    maxZ: -9.85,
    y: FLIGHT_DECK_LOCAL_Y,
  });
  for (const side of [-1, 1] as const) {
    addIntBox(0.07, 0.07, 10.5, side * 0.94, FLIGHT_DECK_LOCAL_Y + 0.94, -15.25, mats.agedBrass);
    addIntBox(0.07, 0.07, 10.5, side * 0.94, FLIGHT_DECK_LOCAL_Y + 0.48, -15.25, mats.agedBrass);
    for (let pz = -10.5; pz >= -20.4; pz -= 2.0) {
      addIntBox(0.07, 0.96, 0.07, side * 0.94, FLIGHT_DECK_LOCAL_Y + 0.48, pz, mats.agedBrass);
    }
    interiorColliders.push({
      minX: side > 0 ? 0.9 : -3.4,
      maxX: side > 0 ? 3.4 : -0.9,
      minZ: UPPER_TAIL_END_Z - 0.2,
      maxZ: -9.95,
      minY: FLIGHT_DECK_LOCAL_Y - 0.1,
      maxY: FLIGHT_DECK_LOCAL_Y + 2.8,
    });
  }
  // Aft overlook brass rail on Upper Tail Catwalk
  addIntBox(1.94, 0.07, 0.07, 0, FLIGHT_DECK_LOCAL_Y + 0.94, UPPER_TAIL_END_Z, mats.agedBrass);
  addIntBox(1.94, 0.07, 0.07, 0, FLIGHT_DECK_LOCAL_Y + 0.48, UPPER_TAIL_END_Z, mats.agedBrass);
  interiorColliders.push({
    minX: -1.4,
    maxX: 1.4,
    minZ: UPPER_TAIL_END_Z - 0.35,
    maxZ: UPPER_TAIL_END_Z + 0.05,
    minY: FLIGHT_DECK_LOCAL_Y - 0.1,
    maxY: FLIGHT_DECK_LOCAL_Y + 2.6,
  });

  // Prominent Laminated Birchwood Tail Ring Frames & Crossing Diagonal X-Struts (z: -11.2..-31.4)!
  const tailFrameZs = [-11.2, -14.0, -16.8, -19.6, -22.4, -25.2, -26.8, -28.4, -30.0, -31.3];
  for (let i = 0; i < tailFrameZs.length; i++) {
    const fz = tailFrameZs[i];
    const st = sampleHullStations(aftHullInnerStations, fz);
    const xFlank = Math.max(0.14, st.halfW * 0.93 - 0.08);
    const xSh = Math.max(0.12, st.halfW * 0.78 - 0.06);
    const yLo = st.yChine + 0.22;
    const yHi = st.yShoulder - 0.18;
    const yTopArch = st.yCrown - 0.16;

    // Ring frame ribs (left/right curved wall ribs + overhead crown arch tie + keel floor cross-beam)
    for (const side of [-1, 1] as const) {
      addInteriorStrut(side * xFlank, yLo, fz, side * xSh, yHi, fz, 0.16, 0.16, birchRibMat, i < 6);
      addInteriorStrut(side * xSh, yHi, fz, 0, yTopArch, fz, 0.14, 0.14, birchRibMat);
      // Under-catwalk diagonal knee-brace struts supporting Upper Tail Catwalk from hull flanks
      if (fz >= -20.2 && xFlank > 1.35) {
        addInteriorStrut(side * 0.9, FLIGHT_DECK_LOCAL_Y - 0.12, fz, side * xFlank, Math.max(yLo + 0.4, 3.65), fz, 0.14, 0.14, birchRibMat, true);
      }
      // Lower walkway keel support struts
      if (fz >= -25.6) {
        const deckY = fz >= TAIL_RAMP_START_Z
          ? CARGO_DECK_LOCAL_Y - 0.12
          : THREE.MathUtils.lerp(CARGO_DECK_LOCAL_Y, TAIL_RAMP_END_Y, (TAIL_RAMP_START_Z - fz) / tailRampRun) - 0.1;
        const deckHalfW = fz >= TAIL_RAMP_START_Z ? 1.02 : 0.76;
        if (deckY > st.yKeel + 0.35) {
          addInteriorStrut(side * deckHalfW, deckY, fz, side * xFlank * 0.65, Math.min(deckY - 0.2, st.yChine + 0.18), fz, 0.13, 0.13, birchRibMat);
        }
      }
    }
    // Overhead cross-tie beam (strictly above standing headroom!)
    if (yHi > 6.55 || fz < -26.2) {
      addInteriorStrut(-xSh, yHi, fz, xSh, yHi, fz, 0.14, 0.14, birchRibMat, i < 6);
    }

    // FULL-WIDTH CROSSING TAIL X-STRUTS aft of walkable overlook rail (z <= -26.6) supporting vertical tail fin!
    if (fz <= -26.6 && xSh > 0.22 && yHi - yLo > 0.4) {
      addInteriorStrut(-xFlank * 0.92, yLo, fz, xSh * 0.92, yHi, fz, 0.14, 0.14, birchRibMat, true);
      addInteriorStrut(xFlank * 0.92, yLo, fz, -xSh * 0.92, yHi, fz, 0.14, 0.14, birchRibMat, true);
      // Central brass steel gusset hub where crossing X-struts intersect
      addIntBox(0.24, 0.24, 0.2, 0, (yLo + yHi) * 0.5, fz, mats.rustedIron);
    }

    // Longitudinal bay crossing X-struts along BOTH flanks + overhead vault between adjacent frames!
    if (i < tailFrameZs.length - 1) {
      const nz = tailFrameZs[i + 1];
      const nst = sampleHullStations(aftHullInnerStations, nz);
      const nxFlank = Math.max(0.14, nst.halfW * 0.93 - 0.08);
      const nxSh = Math.max(0.12, nst.halfW * 0.78 - 0.06);
      const nyLo = nst.yChine + 0.22;
      const nyHi = nst.yShoulder - 0.18;
      const castShadow = i < 6;

      for (const side of [-1, 1] as const) {
        // Side-wall crossing X-struts spanning the full tailboom bay height!
        addInteriorStrut(side * xFlank, yLo, fz, side * nxSh, nyHi, nz, 0.12, 0.12, birchRibMat, castShadow);
        addInteriorStrut(side * xSh, yHi, fz, side * nxFlank, nyLo, nz, 0.12, 0.12, birchRibMat, castShadow);
      }
      // Overhead dorsal vault crossing X-struts
      addInteriorStrut(-xSh * 0.85, yHi + 0.12, fz, nxSh * 0.85, nyHi + 0.12, nz, 0.11, 0.11, birchRibMat);
      addInteriorStrut(xSh * 0.85, yHi + 0.12, fz, -nxSh * 0.85, nyHi + 0.12, nz, 0.11, 0.11, birchRibMat);
      // Full-interior longitudinal crossing struts aft of the overlook rail rising toward the tail fin root!
      if (fz <= -26.5) {
        addInteriorStrut(-xFlank * 0.7, yLo, fz, nxSh * 0.7, nyHi, nz, 0.11, 0.11, birchRibMat);
        addInteriorStrut(xFlank * 0.7, yLo, fz, -nxSh * 0.7, nyHi, nz, 0.11, 0.11, birchRibMat);
      }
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

  // 2C. Upper Flight Deck & Panoramic Cockpit Walkable Surfaces & Furnishings (y = 5.45)
  interiorFloors.push({
    minX: -2.45,
    maxX: 2.45,
    minZ: 24.55,
    maxZ: 28.55,
    y: FLIGHT_DECK_LOCAL_Y,
  });
  for (const side of [-1, 1] as const) {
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
  interiorFloors.push({
    minX: -2.62,
    maxX: 2.62,
    minZ: 14.05,
    maxZ: 20.65,
    y: FLIGHT_DECK_LOCAL_Y,
  });
  // Safety rail across aft edge of stairwell opening (z = 20.6)
  addIntBox(2.42, 0.96, 0.07, 0, FLIGHT_DECK_LOCAL_Y + 0.48, 20.62, mats.agedBrass);

  // Aft Flight Deck Bulkhead (z = 13.95) with OPEN 2.2 m framed archway into Upper Wing-Root Truss Gallery!
  for (const side of [-1, 1] as const) {
    const bw = 1.66;
    const bx = side * (1.1 + bw * 0.5);
    addIntBox(bw, 2.74, 0.3, bx, 6.73, 13.95, birchMat, 0, 0, 0, true);
    appendBoxToRaw(intOccPos, intOccIdx, bw, 2.74, 0.3, bx, 6.73, 13.95);
    addIntBox(0.1, 2.38, 0.38, side * 1.1, FLIGHT_DECK_LOCAL_Y + 1.19, 13.95, mats.agedBrass);
  }
  addIntBox(4.1, 0.92, 0.3, 0, 8.28, 13.95, birchMat, 0, 0, 0, true);
  appendBoxToRaw(intOccPos, intOccIdx, 4.1, 0.92, 0.3, 0, 8.28, 13.95);
  addIntBox(2.3, 0.1, 0.38, 0, 7.82, 13.95, mats.agedBrass);

  // --------------------------------------------------------------------------
  // 2C-GALLERY. UPPER WING-ROOT TRUSS GALLERY (z: -10.2..+14.0, y = 5.45)
  // --------------------------------------------------------------------------
  interiorFloors.push({
    minX: -2.95,
    maxX: 2.95,
    minZ: -10.15,
    maxZ: 14.1,
    y: FLIGHT_DECK_LOCAL_Y,
  });

  // Aft gallery overlook rails flanking the entrance onto the Suspended Upper Tail Catwalk (z = -10.0)
  for (const side of [-1, 1] as const) {
    const rx = side * 2.02;
    addIntBox(2.05, 0.07, 0.07, rx, FLIGHT_DECK_LOCAL_Y + 0.94, -10.0, mats.agedBrass);
    addIntBox(2.05, 0.07, 0.07, rx, FLIGHT_DECK_LOCAL_Y + 0.48, -10.0, mats.agedBrass);
    for (const px of [1.02, 1.95, 2.88]) {
      addIntBox(0.07, 0.96, 0.07, side * px, FLIGHT_DECK_LOCAL_Y + 0.48, -10.0, mats.agedBrass);
    }
    interiorColliders.push({
      minX: side > 0 ? 0.94 : -3.5,
      maxX: side > 0 ? 3.5 : -0.94,
      minZ: -10.25,
      maxZ: -9.85,
      minY: FLIGHT_DECK_LOCAL_Y - 0.1,
      maxY: FLIGHT_DECK_LOCAL_Y + 2.8,
    });
  }

  // Massive Wing-Carry-Through Spars, Diagonal Compression Struts & Overhead Crossing X-Braces (z: -9.6..+13.4)
  const gallerySparZs = [13.2, 10.6, 5.4, 1.6, -2.4, -6.2, -9.6];
  for (let i = 0; i < gallerySparZs.length; i++) {
    const gz = gallerySparZs[i];
    const st = sampleHullStations(midUpperInnerStations, gz);
    const isMainWingSpar = gz === 10.6 || gz === 5.4;
    const beamH = isMainWingSpar ? 0.44 : 0.24;
    const beamD = isMainWingSpar ? 0.36 : 0.22;
    const beamY = isMainWingSpar ? 8.62 : 8.68;
    const spanW = st.halfW * 1.66;
    // Heavy laminated birch overhead carry-through spar beam
    addIntBox(spanW, beamH, beamD, 0, beamY, gz, birchRibMat, 0, 0, 0, true);
    // Flanking curved wall ribs & diagonal compression knee-struts (keeps center 2.7 m aisle wide open!)
    for (const side of [-1, 1] as const) {
      const xWall = st.halfW * 0.92;
      const xSh = st.halfW * 0.78;
      addInteriorStrut(side * xWall, FLIGHT_DECK_LOCAL_Y, gz, side * xSh, st.yShoulder - 0.1, gz, 0.2, 0.2, birchRibMat, true);
      addInteriorStrut(side * (xWall - 0.08), FLIGHT_DECK_LOCAL_Y + 0.05, gz, side * 1.48, beamY - 0.12, gz, 0.18, 0.18, birchRibMat, true);
      if (isMainWingSpar) {
        // Steel gusset plates at main wing carry-through spar joints
        addIntBox(0.32, 0.32, 0.42, side * 1.48, beamY - 0.1, gz, mats.rustedIron);
      }
    }
    // Overhead ceiling crossing X-struts + side-wall crossing X-struts between adjacent gallery frames
    if (i < gallerySparZs.length - 1) {
      const ngz = gallerySparZs[i + 1];
      const nst = sampleHullStations(midUpperInnerStations, ngz);
      const midZ = (gz + ngz) * 0.5;
      // Overhead crossing X-braces (raised up inside the wing-root cupola over the wing stairs so headroom stays wide open!)
      const xBraceY = midZ >= 5.8 && midZ <= 10.2 ? 10.42 : 8.56;
      const xBraceZ0 = midZ >= 5.8 && midZ <= 10.2 ? 9.85 : gz;
      const xBraceZ1 = midZ >= 5.8 && midZ <= 10.2 ? 6.15 : ngz;
      addInteriorStrut(-1.85, xBraceY, xBraceZ0, 1.85, xBraceY, xBraceZ1, 0.13, 0.13, birchRibMat, true);
      addInteriorStrut(1.85, xBraceY, xBraceZ0, -1.85, xBraceY, xBraceZ1, 0.13, 0.13, birchRibMat, true);
      // Side-wall crossing X-struts (skip the open Port & Starboard Wing Tunnel portals z in [6.0, 10.0]!)
      if (midZ < 5.8 || midZ > 10.2) {
        for (const side of [-1, 1] as const) {
          const x0 = side * (st.halfW * 0.89);
          const x1 = side * (nst.halfW * 0.89);
          addInteriorStrut(x0, FLIGHT_DECK_LOCAL_Y + 0.25, gz, x1, st.yShoulder - 0.2, ngz, 0.13, 0.13, birchRibMat, true);
          addInteriorStrut(x0, st.yShoulder - 0.2, gz, x1, FLIGHT_DECK_LOCAL_Y + 0.25, ngz, 0.13, 0.13, birchRibMat, true);
        }
      }
    }
  }

  // Gallery perimeter wall colliders (leaves Port & Starboard Wing Companionway entrances at z in [6.95, 9.05] wide open!)
  for (const side of [-1, 1] as const) {
    const cMinX = side > 0 ? 2.86 : -3.9;
    const cMaxX = side > 0 ? 3.9 : -2.86;
    interiorColliders.push(
      { minX: cMinX, maxX: cMaxX, minZ: -10.2, maxZ: 6.95, minY: FLIGHT_DECK_LOCAL_Y - 0.1, maxY: FLIGHT_DECK_LOCAL_Y + 3.2 },
      { minX: cMinX, maxX: cMaxX, minZ: 9.05, maxZ: 14.0, minY: FLIGHT_DECK_LOCAL_Y - 0.1, maxY: FLIGHT_DECK_LOCAL_Y + 3.2 }
    );
  }

  // --------------------------------------------------------------------------
  // 2C-WINGS. HOLLOW WALKABLE PORT & STARBOARD MAIN WING TUNNELS + CROSSING WING STRUTS
  // --------------------------------------------------------------------------
  const WING_STAIR_INNER_X = 1.45;
  const WING_STAIR_OUTER_X = 3.65;
  const WING_PORTAL_Y = 7.65;
  const WING_CATWALK_END_X = 20.0;
  const WING_CATWALK_END_Y = 8.46;
  const WING_TUNNEL_Z = 8.0;

  const wingStairRun = WING_STAIR_OUTER_X - WING_STAIR_INNER_X; // 2.20 m
  const wingStairRise = WING_PORTAL_Y - FLIGHT_DECK_LOCAL_Y; // 2.20 m
  const wingStairDiag = Math.hypot(wingStairRun, wingStairRise);
  const wingStairSlope = Math.atan2(wingStairRise, wingStairRun);

  const wingWalkRun = WING_CATWALK_END_X - WING_STAIR_OUTER_X; // 16.35 m
  const wingWalkRise = WING_CATWALK_END_Y - WING_PORTAL_Y; // 0.81 m
  const wingWalkLen = Math.hypot(wingWalkRun, wingWalkRise);
  const wingWalkAngle = Math.atan2(wingWalkRise, wingWalkRun);
  const wingRibXs = [4.4, 7.05, 9.7, 12.35, 15.0, 17.65, 20.3, 22.95, 25.6, 28.25, 30.9, 33.55];

  // Solid 2-sided birchwood header beams at fore & aft cupola transitions (z=6.06 & z=9.94, strictly overhead at y=8.72..9.32)
  addIntBox(6.7, 0.62, 0.24, 0, 9.03, 9.94, birchMat, 0, 0, 0, true);
  addIntBox(6.7, 0.62, 0.24, 0, 9.03, 6.06, birchMat, 0, 0, 0, true);

  for (const side of [-1, 1] as const) {
    // 1) Full sealed birchwood wing-root portal collar bridging the raised cupola into the hollow NACA wing interior
    // Outer portal jamb walls (|x|=2.70..3.95, y=7.48..10.42 — strictly above mainWingGeo underside at |x|>3.76!)
    addIntBox(1.26, 2.94, 0.28, side * 3.32, 8.95, 9.96, birchMat, 0, 0, 0, true);
    addIntBox(1.26, 2.94, 0.28, side * 3.32, 8.95, 6.04, birchMat, 0, 0, 0, true);
    // Overhead triangular-cheek seals closing the corner between cupola header (y=8.72) and midUpperInnerGeo shoulder (y=8.25)
    addIntBox(0.95, 0.8, 0.24, side * 2.38, 8.62, 9.94, birchMat, 0, 0, 0, true);
    addIntBox(0.95, 0.8, 0.24, side * 2.38, 8.62, 6.06, birchMat, 0, 0, 0, true);
    // Upper portal ceiling soffit bridging cupola lower shoulder (|x|=3.55, y=10.18) cleanly into wing inner ceiling (y=10.35)
    addIntBox(0.95, 0.24, 4.16, side * 3.62, 10.34, WING_TUNNEL_Z, birchMat, 0, 0, 0, true);
    // Deep inner threshold seal (strictly inside fuselage |x|=2.55..3.58) + thin outer bridge above mainWingGeo underside
    addIntBox(1.04, 0.58, 4.18, side * 3.06, WING_PORTAL_Y - 0.29, WING_TUNNEL_Z, cargoDeckMat, 0, 0, 0, true);
    addIntBox(1.38, 0.17, 4.14, side * 3.24, WING_PORTAL_Y - 0.085, WING_TUNNEL_Z, cargoDeckMat, 0, 0, 0, true);
    // Tall brass portal threshold arch trim (y: 7.65..10.22 -> 2.57 m tall doorway clearance!)
    addIntBox(0.14, 2.58, 0.12, side * 3.2, 8.94, 9.8, mats.agedBrass);
    addIntBox(0.14, 2.58, 0.12, side * 3.2, 8.94, 6.2, mats.agedBrass);
    addIntBox(0.14, 0.12, 3.72, side * 3.2, 10.2, WING_TUNNEL_Z, mats.agedBrass);

    // 2) Wing Companionway Stairs climbing from Wing-Root Gallery (|x|=1.45, y=5.45) to Wing Portal (|x|=3.65, y=7.65)
    const wingSteps = 10;
    for (let s = 0; s < wingSteps; s++) {
      const f0 = s / wingSteps;
      const f1 = (s + 1) / wingSteps;
      const sx = side * THREE.MathUtils.lerp(WING_STAIR_INNER_X, WING_STAIR_OUTER_X, (f0 + f1) * 0.5);
      const sy = THREE.MathUtils.lerp(FLIGHT_DECK_LOCAL_Y, WING_PORTAL_Y, f1);
      addIntBox(wingStairRun / wingSteps + 0.04, 0.1, 2.02, sx, sy - 0.05, WING_TUNNEL_Z, birchRibMat);
    }
    for (const zSide of [-1, 1] as const) {
      const rz = WING_TUNNEL_Z + zSide * 1.05;
      addIntBox(
        wingStairDiag,
        0.22,
        0.1,
        side * ((WING_STAIR_INNER_X + WING_STAIR_OUTER_X) * 0.5),
        (FLIGHT_DECK_LOCAL_Y + WING_PORTAL_Y) * 0.5 - 0.06,
        rz,
        birchRibMat,
        0,
        0,
        side * wingStairSlope
      );
      addIntBox(
        wingStairDiag,
        0.07,
        0.07,
        side * ((WING_STAIR_INNER_X + WING_STAIR_OUTER_X) * 0.5),
        (FLIGHT_DECK_LOCAL_Y + WING_PORTAL_Y) * 0.5 + 0.92,
        rz,
        mats.agedBrass,
        0,
        0,
        side * wingStairSlope
      );
      interiorColliders.push({
        minX: side > 0 ? WING_STAIR_INNER_X + 0.08 : -WING_STAIR_OUTER_X,
        maxX: side > 0 ? WING_STAIR_OUTER_X : -(WING_STAIR_INNER_X + 0.08),
        minZ: zSide > 0 ? WING_TUNNEL_Z + 0.92 : WING_TUNNEL_Z - 1.25,
        maxZ: zSide > 0 ? WING_TUNNEL_Z + 1.25 : WING_TUNNEL_Z - 0.92,
        minY: FLIGHT_DECK_LOCAL_Y - 0.05,
        maxY: WING_PORTAL_Y + 2.2,
      });
    }
    interiorStairs.push({
      minX: side > 0 ? WING_STAIR_INNER_X : -WING_STAIR_OUTER_X,
      maxX: side > 0 ? WING_STAIR_OUTER_X : -WING_STAIR_INNER_X,
      minZ: WING_TUNNEL_Z - 0.95,
      maxZ: WING_TUNNEL_Z + 0.95,
      axis: 'x',
      dir: side,
      yLow: FLIGHT_DECK_LOCAL_Y,
      yHigh: WING_PORTAL_Y,
    });

    // 3) Sloped Dihedral Mechanics' Wing Catwalk (|x|: 3.65..20.0, z: 7.30..8.70, y: 7.65..8.46)
    const cwMidX = side * ((WING_STAIR_OUTER_X + WING_CATWALK_END_X) * 0.5);
    const cwMidY = (WING_PORTAL_Y + WING_CATWALK_END_Y) * 0.5;
    addIntBox(wingWalkLen, 0.1, 1.44, cwMidX, cwMidY - 0.05, WING_TUNNEL_Z, cargoDeckMat, 0, 0, side * wingWalkAngle, true);
    for (const zSide of [-1, 1] as const) {
      const rz = WING_TUNNEL_Z + zSide * 0.7;
      // Birch catwalk side stringers + twin brass safety rails
      addIntBox(wingWalkLen, 0.16, 0.08, cwMidX, cwMidY - 0.09, rz, birchRibMat, 0, 0, side * wingWalkAngle);
      addIntBox(wingWalkLen, 0.06, 0.06, cwMidX, cwMidY + 0.88, rz, mats.agedBrass, 0, 0, side * wingWalkAngle);
      addIntBox(wingWalkLen, 0.05, 0.05, cwMidX, cwMidY + 0.44, rz, mats.agedBrass, 0, 0, side * wingWalkAngle);
      for (let rx = 4.2; rx <= 20.0; rx += 2.63) {
        const f = (rx - WING_STAIR_OUTER_X) / wingWalkRun;
        const py = THREE.MathUtils.lerp(WING_PORTAL_Y, WING_CATWALK_END_Y, f);
        addIntBox(0.06, 0.9, 0.06, side * rx, py + 0.45, rz, mats.agedBrass);
      }
      // Catwalk side colliders
      interiorColliders.push({
        minX: side > 0 ? WING_STAIR_OUTER_X - 0.1 : -(WING_CATWALK_END_X + 0.3),
        maxX: side > 0 ? WING_CATWALK_END_X + 0.3 : -(WING_STAIR_OUTER_X - 0.1),
        minZ: zSide > 0 ? WING_TUNNEL_Z + 0.64 : WING_TUNNEL_Z - 1.35,
        maxZ: zSide > 0 ? WING_TUNNEL_Z + 1.35 : WING_TUNNEL_Z - 0.64,
        minY: WING_PORTAL_Y - 0.4,
        maxY: WING_CATWALK_END_Y + 2.4,
      });
    }
    // End overlook rail at |x| = 20.0 overlooking the outboard crossing wing-box trusses!
    addIntBox(0.07, 0.07, 1.46, side * WING_CATWALK_END_X, WING_CATWALK_END_Y + 0.88, WING_TUNNEL_Z, mats.agedBrass);
    addIntBox(0.07, 0.07, 1.46, side * WING_CATWALK_END_X, WING_CATWALK_END_Y + 0.44, WING_TUNNEL_Z, mats.agedBrass);
    interiorColliders.push({
      minX: side > 0 ? WING_CATWALK_END_X - 0.06 : -(WING_CATWALK_END_X + 0.5),
      maxX: side > 0 ? WING_CATWALK_END_X + 0.5 : -(WING_CATWALK_END_X - 0.06),
      minZ: WING_TUNNEL_Z - 1.1,
      maxZ: WING_TUNNEL_Z + 1.1,
      minY: WING_PORTAL_Y - 0.2,
      maxY: WING_CATWALK_END_Y + 2.4,
    });
    interiorStairs.push({
      minX: side > 0 ? WING_STAIR_OUTER_X - 0.12 : -WING_CATWALK_END_X,
      maxX: side > 0 ? WING_CATWALK_END_X : -(WING_STAIR_OUTER_X - 0.12),
      minZ: WING_TUNNEL_Z - 0.72,
      maxZ: WING_TUNNEL_Z + 0.72,
      axis: 'x',
      dir: side,
      yLow: WING_PORTAL_Y,
      yHigh: WING_CATWALK_END_Y,
    });

    // 4) Spanwise Laminated Birch Front & Rear Main Wing Spars + Rib Frames + CROSSING WING X-STRUTS (|x|: 4.4..33.55)
    const zFrontSpar = 9.65;
    const zRearSpar = 6.35;
    const zLeadBay = 11.15;
    const zTrailBay = 3.65;

    for (let i = 0; i < wingRibXs.length; i++) {
      const rx = wingRibXs[i];
      const fSec = sampleWingInnerProfileY(rx, zFrontSpar);
      const rSec = sampleWingInnerProfileY(rx, zRearSpar);
      if (!fSec.valid || !rSec.valid) continue;
      const castShadow = rx <= 23.2;

      // Vertical front & rear wing-spar rib posts
      addInteriorStrut(side * rx, fSec.yBot, zFrontSpar, side * rx, fSec.yTop, zFrontSpar, 0.16, 0.16, birchRibMat, castShadow);
      addInteriorStrut(side * rx, rSec.yBot, zRearSpar, side * rx, rSec.yTop, zRearSpar, 0.16, 0.16, birchRibMat, castShadow);
      // Overhead wing rib chord beam spanning across the catwalk roof
      addInteriorStrut(side * rx, fSec.yTop - 0.04, zFrontSpar, side * rx, rSec.yTop - 0.04, zRearSpar, 0.14, 0.14, birchRibMat, castShadow);
      // Lower wing rib floor tie beneath the catwalk
      addInteriorStrut(side * rx, fSec.yBot + 0.04, zFrontSpar, side * rx, rSec.yBot + 0.04, zRearSpar, 0.14, 0.14, birchRibMat);

      // Transverse diagonal crossing struts radiating into the hollow leading-edge & trailing-edge wing cavities!
      const lSec = sampleWingInnerProfileY(rx, zLeadBay);
      if (lSec.valid && lSec.yTop - lSec.yBot > 0.35) {
        addInteriorStrut(side * rx, lSec.yBot, zLeadBay, side * rx, lSec.yTop, zLeadBay, 0.12, 0.12, birchRibMat);
        addInteriorStrut(side * rx, fSec.yBot, zFrontSpar, side * rx, lSec.yTop, zLeadBay, 0.11, 0.11, birchRibMat);
        addInteriorStrut(side * rx, fSec.yTop, zFrontSpar, side * rx, lSec.yBot, zLeadBay, 0.11, 0.11, birchRibMat);
      }
      const tSec = sampleWingInnerProfileY(rx, zTrailBay);
      if (tSec.valid && tSec.yTop - tSec.yBot > 0.35) {
        addInteriorStrut(side * rx, tSec.yBot, zTrailBay, side * rx, tSec.yTop, zTrailBay, 0.12, 0.12, birchRibMat);
        addInteriorStrut(side * rx, rSec.yBot, zRearSpar, side * rx, tSec.yTop, zTrailBay, 0.11, 0.11, birchRibMat);
        addInteriorStrut(side * rx, rSec.yTop, zRearSpar, side * rx, tSec.yBot, zTrailBay, 0.11, 0.11, birchRibMat);
      }

      // FULL-WIDTH OUTBOARD CROSSING WING X-STRUTS past the catwalk overlook rail (|x| >= 20.3)!
      if (rx >= 20.25) {
        addInteriorStrut(side * rx, fSec.yBot, zFrontSpar, side * rx, rSec.yTop, zRearSpar, 0.14, 0.14, birchRibMat, castShadow);
        addInteriorStrut(side * rx, fSec.yTop, zFrontSpar, side * rx, rSec.yBot, zRearSpar, 0.14, 0.14, birchRibMat, castShadow);
        addIntBox(0.2, 0.24, 0.24, side * rx, (fSec.yBot + fSec.yTop + rSec.yBot + rSec.yTop) * 0.25, WING_TUNNEL_Z, mats.rustedIron);
      }

      // Spanwise Front/Rear Spar Chords & CRISS-CROSSING DIAGONAL X-STRUTS in every wing bay (rx -> nrx)!
      if (i < wingRibXs.length - 1) {
        const nrx = wingRibXs[i + 1];
        const nfSec = sampleWingInnerProfileY(nrx, zFrontSpar);
        const nrSec = sampleWingInnerProfileY(nrx, zRearSpar);
        if (!nfSec.valid || !nrSec.valid) continue;

        // Top & bottom laminated birch spar chords (front & rear)
        addInteriorStrut(side * rx, fSec.yTop - 0.04, zFrontSpar, side * nrx, nfSec.yTop - 0.04, zFrontSpar, 0.16, 0.16, birchRibMat);
        addInteriorStrut(side * rx, fSec.yBot + 0.04, zFrontSpar, side * nrx, nfSec.yBot + 0.04, zFrontSpar, 0.16, 0.16, birchRibMat);
        addInteriorStrut(side * rx, rSec.yTop - 0.04, zRearSpar, side * nrx, nrSec.yTop - 0.04, zRearSpar, 0.16, 0.16, birchRibMat);
        addInteriorStrut(side * rx, rSec.yBot + 0.04, zRearSpar, side * nrx, nrSec.yBot + 0.04, zRearSpar, 0.16, 0.16, birchRibMat);

        // Front Spar Bay Crossing X-Struts (leading side of catwalk)
        addInteriorStrut(side * rx, fSec.yBot + 0.06, zFrontSpar, side * nrx, nfSec.yTop - 0.06, zFrontSpar, 0.12, 0.12, birchRibMat, castShadow);
        addInteriorStrut(side * rx, fSec.yTop - 0.06, zFrontSpar, side * nrx, nfSec.yBot + 0.06, zFrontSpar, 0.12, 0.12, birchRibMat, castShadow);

        // Rear Spar Bay Crossing X-Struts (trailing side of catwalk)
        addInteriorStrut(side * rx, rSec.yBot + 0.06, zRearSpar, side * nrx, nrSec.yTop - 0.06, zRearSpar, 0.12, 0.12, birchRibMat, castShadow);
        addInteriorStrut(side * rx, rSec.yTop - 0.06, zRearSpar, side * nrx, nrSec.yBot + 0.06, zRearSpar, 0.12, 0.12, birchRibMat, castShadow);

        // Overhead Roof Crossing X-Struts directly above the mechanics' catwalk!
        addInteriorStrut(side * rx, fSec.yTop - 0.06, zFrontSpar, side * nrx, nrSec.yTop - 0.06, zRearSpar, 0.11, 0.11, birchRibMat);
        addInteriorStrut(side * rx, rSec.yTop - 0.06, zRearSpar, side * nrx, nfSec.yTop - 0.06, zFrontSpar, 0.11, 0.11, birchRibMat);

        // Full-bay 3D diagonal crossing struts outboard of the catwalk!
        if (rx >= 20.25) {
          addInteriorStrut(side * rx, fSec.yBot + 0.08, zFrontSpar, side * nrx, nrSec.yTop - 0.08, zRearSpar, 0.11, 0.11, birchRibMat);
          addInteriorStrut(side * rx, rSec.yBot + 0.08, zRearSpar, side * nrx, nfSec.yTop - 0.08, zFrontSpar, 0.11, 0.11, birchRibMat);
        }
      }
    }

    // 5) In-Flight Engine Mechanics' Inspection Stations behind Engines #4/#5 (|x|=10.6) & #3/#6 (|x|=17.5)
    for (const engX of [10.6, 17.5]) {
      const f = (engX - WING_STAIR_OUTER_X) / wingWalkRun;
      const py = THREE.MathUtils.lerp(WING_PORTAL_Y, WING_CATWALK_END_Y, f);
      addIntBox(1.5, 0.92, 0.16, side * engX, py + 1.15, zFrontSpar - 0.16, duramoldTrimMat);
      const engGauge = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(1.32, 0.62)), instPanelMat);
      engGauge.position.set(side * engX, py + 1.18, zFrontSpar - 0.26);
      engGauge.rotation.y = Math.PI;
      staticIntBuilder.add(engGauge);
      // Brass fuel shutoff valve wheel
      addIntBox(0.24, 0.24, 0.08, side * engX, py + 0.56, zFrontSpar - 0.16, mats.agedBrass);
    }
  }

  // Pilot & Co-Pilot Instruments, Twin Control Yokes & 8 Animated Brass Throttle Levers!
  addIntBox(3.16, 0.9, 0.56, 0, FLIGHT_DECK_LOCAL_Y + 0.45, 27.72, duramoldTrimMat, 0, 0, 0, true);
  const instFace = new THREE.Mesh(trackTmp(new THREE.PlaneGeometry(2.96, 0.62)), instPanelMat);
  instFace.position.set(0, FLIGHT_DECK_LOCAL_Y + 0.68, 27.42);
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
    addIntBox(0.09, 0.82, 0.09, px, FLIGHT_DECK_LOCAL_Y + 0.41, 27.25, mats.rustedIron);
    addIntBox(0.46, 0.08, 0.08, px, FLIGHT_DECK_LOCAL_Y + 0.82, 27.18, mats.carTire);
    addIntBox(0.07, 0.24, 0.07, px - 0.2, FLIGHT_DECK_LOCAL_Y + 0.94, 27.18, mats.carTire);
    addIntBox(0.07, 0.24, 0.07, px + 0.2, FLIGHT_DECK_LOCAL_Y + 0.94, 27.18, mats.carTire);

    addIntBox(0.58, 0.12, 0.56, px, FLIGHT_DECK_LOCAL_Y + 0.46, 26.55, mats.carInteriorLeather);
    addIntBox(0.56, 0.68, 0.12, px, FLIGHT_DECK_LOCAL_Y + 0.82, 26.28, mats.carInteriorLeather);
    addIntBox(0.18, 0.42, 0.18, px, FLIGHT_DECK_LOCAL_Y + 0.21, 26.55, mats.rustedIron);
  }
  interiorColliders.push({
    minX: -2.5,
    maxX: 2.5,
    minZ: 26.18,
    maxZ: 29.2,
    minY: FLIGHT_DECK_LOCAL_Y - 0.1,
    maxY: FLIGHT_DECK_LOCAL_Y + 2.8,
  });

  // Flight Engineer's Desk (starboard aft) + Navigator's Chart Table (port aft)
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

  // Cabin ceiling lamp globes (visual fixtures mounted cleanly below the birch ceilings; dimmed to 33%)
  // Update() dynamically activates only the closest <= 4 lamps to the player to stay lean in LIGHT_POOL_SIZE!
  const cabinLightLocals = [
    { x: 0, y: CARGO_DECK_LOCAL_Y + 2.55, z: 2.0, color: 0xffcf88, range: 18, intensity: 0.54 },
    { x: 0, y: CARGO_DECK_LOCAL_Y + 2.55, z: 16.8, color: 0xffd28c, range: 16, intensity: 0.56 },
    { x: 0, y: FLIGHT_DECK_LOCAL_Y + 2.88, z: 20.2, color: 0xffc676, range: 16, intensity: 0.5 },
    { x: 0, y: 4.82, z: 27.1, color: 0xffcc80, range: 13, intensity: 0.44 }, // Bow Mooring Bay
    { x: 0, y: 7.35, z: -17.8, color: 0xffc97d, range: 19, intensity: 0.5 }, // Aft Tailboom Cavern
    { x: 0, y: 8.38, z: 4.2, color: 0xffce84, range: 18, intensity: 0.52 }, // Upper Wing-Root Gallery
    { x: 12.2, y: 10.16, z: WING_TUNNEL_Z, color: 0xffcb7e, range: 18, intensity: 0.46 }, // Port Wing Tunnel
    { x: -12.2, y: 10.16, z: WING_TUNNEL_Z, color: 0xffcb7e, range: 18, intensity: 0.46 }, // Starboard Wing Tunnel
  ];
  for (const cl of cabinLightLocals) {
    const bulb = new THREE.Mesh(trackTmp(new THREE.SphereGeometry(0.15, 10, 8)), cabinBulbMat);
    bulb.position.set(cl.x, cl.y, cl.z);
    staticIntBuilder.add(bulb);
  }

  // Interior perimeter wall colliders (Lower Cargo Hold, Upper Flight Deck & Open Archway Bulkheads)
  interiorColliders.push(
    // Lower Cargo Hold port & starboard walls
    { minX: 3.12, maxX: 4.1, minZ: -10.3, maxZ: 25.5, minY: CARGO_DECK_LOCAL_Y - 0.2, maxY: FLIGHT_DECK_LOCAL_Y - 0.1 },
    { minX: -4.1, maxX: -3.12, minZ: -10.3, maxZ: 18.35, minY: CARGO_DECK_LOCAL_Y - 0.2, maxY: FLIGHT_DECK_LOCAL_Y - 0.1 },
    { minX: -4.1, maxX: -3.12, minZ: 21.25, maxZ: 25.5, minY: CARGO_DECK_LOCAL_Y - 0.2, maxY: FLIGHT_DECK_LOCAL_Y - 0.1 },
    // Aft Cargo Bulkhead flanking the open 2.5 m tailboom archway (x in [-1.22, +1.22] open!)
    { minX: -4.0, maxX: -1.22, minZ: -10.22, maxZ: -9.78, minY: CARGO_DECK_LOCAL_Y - 0.2, maxY: FLIGHT_DECK_LOCAL_Y - 0.1 },
    { minX: 1.22, maxX: 4.0, minZ: -10.22, maxZ: -9.78, minY: CARGO_DECK_LOCAL_Y - 0.2, maxY: FLIGHT_DECK_LOCAL_Y - 0.1 },
    // Forward Lower Bulkhead flanking the open 2.2 m bow bay archway (x in [-1.08, +1.08] open!)
    { minX: -4.0, maxX: -1.08, minZ: 25.05, maxZ: 25.45, minY: CARGO_DECK_LOCAL_Y - 0.2, maxY: FLIGHT_DECK_LOCAL_Y - 0.1 },
    { minX: 1.08, maxX: 4.0, minZ: 25.05, maxZ: 25.45, minY: CARGO_DECK_LOCAL_Y - 0.2, maxY: FLIGHT_DECK_LOCAL_Y - 0.1 },
    // Upper Flight Deck side walls (z: 13.8..29.0)
    { minX: 2.52, maxX: 3.4, minZ: 13.8, maxZ: 29.0, minY: FLIGHT_DECK_LOCAL_Y - 0.15, maxY: FLIGHT_DECK_LOCAL_Y + 3.2 },
    { minX: -3.4, maxX: -2.52, minZ: 13.8, maxZ: 29.0, minY: FLIGHT_DECK_LOCAL_Y - 0.15, maxY: FLIGHT_DECK_LOCAL_Y + 3.2 },
    // Aft Flight Deck Bulkhead flanking the open 2.2 m Wing-Root Gallery archway (x in [-1.08, +1.08] open!)
    { minX: -3.2, maxX: -1.08, minZ: 13.78, maxZ: 14.12, minY: FLIGHT_DECK_LOCAL_Y - 0.15, maxY: FLIGHT_DECK_LOCAL_Y + 3.2 },
    { minX: 1.08, maxX: 3.2, minZ: 13.78, maxZ: 14.12, minY: FLIGHT_DECK_LOCAL_Y - 0.15, maxY: FLIGHT_DECK_LOCAL_Y + 3.2 },
    // Safety rail across aft edge of stairwell opening on Flight Deck
    { minX: -1.18, maxX: 1.18, minZ: 20.48, maxZ: 20.72, minY: FLIGHT_DECK_LOCAL_Y - 0.05, maxY: FLIGHT_DECK_LOCAL_Y + 1.3 }
  );

  // --------------------------------------------------------------------------
  // 2D. TIGHTLY-SEALING DRAWBRIDGE STARBOARD BOARDING DOOR & SUPPORT CABLES
  // --------------------------------------------------------------------------
  // Bottom-hinged drawbridge door: seals flush in the starboard hull opening when closed (rotZ = 0)
  // and hinges smoothly downward (+91.2 deg around +Z) onto Pier 58's finger dock as the boarding ramp!
  const DRAWBRIDGE_PIVOT_X = -3.62;
  const DRAWBRIDGE_PIVOT_Y = CARGO_DECK_LOCAL_Y - 0.11; // 2.44 -> inner ramp deck (+0.11) sits flush at CARGO_DECK_LOCAL_Y (2.55)!
  const DRAWBRIDGE_OPEN_ANGLE = 1.592; // ~91.2 deg: lowers outer lip cleanly onto Pier 58 (worldX=146.06, worldY=0.30)
  const boardingDoorPivot = new THREE.Group();
  boardingDoorPivot.position.set(DRAWBRIDGE_PIVOT_X, DRAWBRIDGE_PIVOT_Y, BOARDING_DOOR_LOCAL_Z);

  // Outer Duramold hull skin (x: -0.12..+0.02 -> flush at hullOuterX = -3.74 when closed; y: 0..2.46 -> 2.44..4.90)
  const doorSlab = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.14, 2.46, 2.98)), duramoldMat);
  doorSlab.position.set(-0.05, 1.23, 0);
  // Inner walkable laminated birchwood ramp face (butts cleanly at x=+0.02 -> +0.11, ZERO coplanar overlap!)
  const doorInnerFace = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.09, 2.42, 2.92)), birchMat);
  doorInnerFace.position.set(0.065, 1.21, 0);
  // Brass outer threshold lip along top/outer edge of drawbridge
  const doorTrim = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, 0.07, 2.96)), mats.agedBrass);
  doorTrim.position.set(0.01, 2.455, 0);
  boardingDoorPivot.add(doorSlab, doorInnerFace, doorTrim);

  // Non-slip wooden ramp tread cleats mounted cleanly proud of the inner walkable face (+0.11)
  const treadGeo = regGeo(new THREE.BoxGeometry(0.022, 0.07, 2.66));
  for (let ti = 0; ti < 6; ti++) {
    const tread = new THREE.Mesh(treadGeo, birchRibMat);
    tread.position.set(0.121, 0.34 + ti * 0.38, 0);
    boardingDoorPivot.add(tread);
  }
  // Heavy brass lower piano-hinge barrels along the bottom sill hinge axis
  const hingeBarrelGeo = regGeo(new THREE.CylinderGeometry(0.045, 0.045, 0.34, 8));
  hingeBarrelGeo.rotateX(Math.PI * 0.5);
  for (const hz of [-1.15, 0, 1.15]) {
    const barrel = new THREE.Mesh(hingeBarrelGeo, mats.agedBrass);
    barrel.position.set(0, 0, hz);
    boardingDoorPivot.add(barrel);
  }
  // Twin brass cable attachment cleats near the outer corners of the drawbridge ramp
  const cleatGeo = regGeo(new THREE.BoxGeometry(0.06, 0.1, 0.1));
  for (const zSide of [-1, 1] as const) {
    const cleat = new THREE.Mesh(cleatGeo, mats.agedBrass);
    cleat.position.set(0.14, 2.15, zSide * 1.38);
    boardingDoorPivot.add(cleat);
  }
  rootGroup.add(boardingDoorPivot);

  // Twin animated steel drawbridge suspension cables connecting upper doorway jambs to the lowering door corners
  const drawbridgeCableGeo = regGeo(new THREE.CylinderGeometry(0.022, 0.022, 1.0, 6));
  const drawbridgeCables: THREE.Mesh[] = [];
  for (let ci = 0; ci < 2; ci++) {
    const cable = new THREE.Mesh(drawbridgeCableGeo, mats.rustedIron);
    cable.visible = false;
    rootGroup.add(cable);
    drawbridgeCables.push(cable);
  }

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
  // Every waypoint stays well clear of Empire State ((70,-210), maxY=329m), Chatsworth ((-210,-210), maxY=236m),
  // circling airships (y=41m & 118m), and the Ocean Colossus ((0,300,1650), halfLen=380m)!
  const circuitWaypoints: THREE.Vector3[] = [
    new THREE.Vector3(595, 5.0, 588), // 0: Liftoff over open harbor
    new THREE.Vector3(820, 62.0, 680), // 1: Climbing east-southeast over harbor mouth
    new THREE.Vector3(960, 142.0, 320), // 2: Banking north along eastern bay
    new THREE.Vector3(780, 196.0, -290), // 3: East Metropolis skyline & Crystal Palace flyby
    new THREE.Vector3(440, 224.0, -680), // 4: Northeast downtown panorama
    new THREE.Vector3(-120, 238.0, -760), // 5: North Metropolis skyline crest (clear of Empire State!)
    new THREE.Vector3(-590, 220.0, -440), // 6: Northwest sweep past Chatsworth Complex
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

    // Animate starboard boarding door hinging down like a drawbridge onto Pier 58 + taut suspension cables
    const doorAngle = doorOpen * DRAWBRIDGE_OPEN_ANGLE;
    boardingDoorPivot.rotation.z = doorAngle;
    const showCables = doorOpen > 0.03;
    const cosD = Math.cos(doorAngle);
    const sinD = Math.sin(doorAngle);
    const attachX = DRAWBRIDGE_PIVOT_X + 0.14 * cosD - 2.15 * sinD;
    const attachY = DRAWBRIDGE_PIVOT_Y + 0.14 * sinD + 2.15 * cosD;
    const anchorX = DRAWBRIDGE_PIVOT_X;
    const anchorY = 4.72;
    const cableDx = attachX - anchorX;
    const cableDy = attachY - anchorY;
    const cableLen = Math.hypot(cableDx, cableDy);
    const cableAngleZ = Math.atan2(cableDy, cableDx) - Math.PI * 0.5;
    for (let ci = 0; ci < 2; ci++) {
      const cable = drawbridgeCables[ci];
      cable.visible = showCables && cableLen > 0.08;
      if (cable.visible) {
        const zSide = ci === 0 ? -1 : 1;
        cable.position.set(
          (anchorX + attachX) * 0.5,
          (anchorY + attachY) * 0.5,
          BOARDING_DOOR_LOCAL_Z + zSide * 1.38
        );
        cable.scale.set(1, cableLen, 1);
        cable.rotation.set(0, 0, cableAngleZ);
      }
    }

    // Animate tail red anti-collision strobe beacon
    const beaconFlash = Math.sin(elapsed * 5.2) > 0.35 ? 1.0 : 0.25;
    beaconMat.color.setRGB(1.0 * beaconFlash, 0.14 * beaconFlash, 0.08 * beaconFlash);

    // Update attenuated landing ConeLightData spotlights (no volumetric headlight geometry)
    const showBeams = renderEnabled && landingLightStrength > 0.05;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      _lightPos.set(side * 6.8, 7.45, 13.75).applyMatrix4(rootGroup.matrixWorld);
      _lightDir.set(0, -0.14, 1).transformDirection(rootGroup.matrixWorld).normalize();
      searchlightPool[i].origin.copy(_lightPos);
      searchlightPool[i].direction.copy(_lightDir);
      searchlightPool[i].intensity = showBeams ? 4.2 * landingLightStrength : 0;
    }

    // Update interior cabin cone lights when player is aboard (closest <= 4 lamps) or close by outside (windowed rooms only)
    const distSqToPlayer =
      (playerPos.x - wx) * (playerPos.x - wx) +
      (playerPos.y - wy) * (playerPos.y - wy) +
      (playerPos.z - wz) * (playerPos.z - wz);
    const cabinLightsActive = renderEnabled && (playerAboard || distSqToPlayer < 95 * 95);
    if (!cabinLightsActive) {
      for (let i = 0; i < cabinLightLocals.length; i++) {
        interiorLightPool[i].intensity = 0;
      }
    } else if (!playerAboard) {
      // Outside view: only illuminate the 3 windowed Cargo Hold & Flight Deck globes
      for (let i = 0; i < cabinLightLocals.length; i++) {
        const pool = interiorLightPool[i];
        if (i < 3) {
          const cl = cabinLightLocals[i];
          pool.origin.set(cl.x, cl.y, cl.z).applyMatrix4(rootGroup.matrixWorld);
          pool.direction.set(0, -1, 0).transformDirection(rootGroup.matrixWorld).normalize();
          pool.intensity = cl.intensity * (shadowVolumesOn ? 1.0 : 0.75);
        } else {
          pool.intensity = 0;
        }
      }
    } else {
      // Aboard: activate up to 4 closest interior lamps within 30 m to stay lean inside LIGHT_POOL_SIZE
      const activeIndices: number[] = [];
      const lightDists: number[] = [];
      for (let i = 0; i < cabinLightLocals.length; i++) {
        const cl = cabinLightLocals[i];
        const pool = interiorLightPool[i];
        pool.origin.set(cl.x, cl.y, cl.z).applyMatrix4(rootGroup.matrixWorld);
        pool.direction.set(0, -1, 0).transformDirection(rootGroup.matrixWorld).normalize();
        const dSq = pool.origin.distanceToSquared(playerPos);
        lightDists.push(dSq);
        pool.intensity = 0;
        if (dSq <= 30 * 30) {
          activeIndices.push(i);
        }
      }
      activeIndices.sort((a, b) => lightDists[a] - lightDists[b]);
      const maxActive = Math.min(4, activeIndices.length);
      for (let k = 0; k < maxActive; k++) {
        const idx = activeIndices[k];
        interiorLightPool[idx].intensity =
          cabinLightLocals[idx].intensity * (shadowVolumesOn ? 1.0 : 0.75);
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
    // Check companionway stairs, aft tailboom ramp, wing companionway stairs & sloped wing catwalks first
    let bestStairY = currentFootY;
    let bestStairDiff = Infinity;
    for (let i = 0; i < interiorStairs.length; i++) {
      const st = interiorStairs[i];
      if (
        lx >= st.minX - 0.14 &&
        lx <= st.maxX + 0.14 &&
        lz >= st.minZ - 0.14 &&
        lz <= st.maxZ + 0.14
      ) {
        const span = st.axis === 'x' ? st.maxX - st.minX : st.maxZ - st.minZ;
        const coord = st.axis === 'x' ? lx - st.minX : lz - st.minZ;
        const rawT = THREE.MathUtils.clamp(coord / Math.max(0.01, span), 0, 1);
        const t = st.dir === 1 ? rawT : 1 - rawT;
        const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
        const diff = Math.abs(sy - currentFootY);
        if (diff <= 1.05 && diff < bestStairDiff) {
          bestStairDiff = diff;
          bestStairY = sy;
        }
      }
    }
    if (bestStairDiff < Infinity) {
      return bestStairY;
    }
    // Check Cargo Deck, Bow Bay, Aft Tailboom, Flight Deck & Wing-Root Gallery floor slabs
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
    if (localFootPos.y >= FLIGHT_DECK_LOCAL_Y + 0.75) {
      zoneLabel =
        localFootPos.x >= 0
          ? "Spruce Goose · Port Wing Mechanics' Tunnel"
          : "Spruce Goose · Starboard Wing Mechanics' Tunnel";
    } else if (localFootPos.y >= FLIGHT_DECK_LOCAL_Y - 0.65) {
      if (localFootPos.z >= 24.5) {
        zoneLabel = 'Spruce Goose · Panoramic Flight Deck';
      } else if (localFootPos.z >= 14.0) {
        zoneLabel = 'Spruce Goose · Flight Engineer & Navigator Deck';
      } else if (localFootPos.z >= -10.0) {
        zoneLabel = 'Spruce Goose · Wing-Root Truss Gallery';
      } else {
        zoneLabel = 'Spruce Goose · Upper Tail Catwalk';
      }
    } else if (localFootPos.z >= 25.15) {
      zoneLabel = 'Spruce Goose · Forward Bow & Mooring Bay';
    } else if (localFootPos.z <= -9.95) {
      zoneLabel = 'Spruce Goose · Aft Tailboom Cavern';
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
    out.center.set(0, 6.2, 2.0).applyMatrix4(mat);
    out.halfExtents.set(25.0, 4.8, 30.0);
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
