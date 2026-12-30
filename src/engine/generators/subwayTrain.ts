import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConeLightData, SubwayStationZone } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  appendBoxToRaw,
  buildOccluderTemplate,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  DIAG_HALF_SPAN_U,
  DIAG_STATION_SPACING,
  DIAG_TRACK_V,
  GREEN_LOOP_CENTER_Z,
  GREEN_LOOP_TOTAL_LEN,
  GRID_STEP,
  GreenLoopPoint,
  MONO_BOGIE_HALF_BASE,
  MONO_FLOOR_Y,
  MONO_LOOP_ARC2_LEN,
  MONO_LOOP_FILLET_R,
  MONO_LOOP_LEN,
  MONO_LOOP_RADIUS,
  MONO_NORTH_LOOP_LEN,
  MONO_NORTH_MAX_STATION_BX,
  MONO_RAIL_Y,
  MONO_STATION_SPACING,
  MONO_TRACK_V,
  MONO_UNION_Q,
  MonoTrackPoint,
  RED_LAST_STATION_Q,
  RED_LINE_MAX_STATION_IDX,
  RED_LOOP_CENTER_X,
  RED_LOOP_CENTER_Z,
  RED_LOOP_LEN,
  RED_NW_Q3,
  RED_NW_Q4,
  RED_UNION_Q,
  RED_YARD_LOOP_BX,
  RED_YARD_PORTAL_BX,
  RED_YARD_ROUNDTRIP_DIST,
  RED_YARD_ROW_Z,
  evalGreenTerminusLoopWorld,
  evalRedTrackFloorY,
  evalRedTrackPoint,
  getGreenLineMaxAbsBx,
  wrapRedTrackQ,
} from './shared';
import {
  MonoDetourInterval,
  evalMonoTrackPoint,
  getActiveMonoTrackSeed,
  getMonoDetoursInLeg,
  getMonoNorthLoopStartQ,
  getMonoStationQ,
  isQNearMonoDetour,
} from './monorailPath';
import {
  MONO_CAR_GAP,
  MONO_CAR_OFFSETS,
  MONO_DOOR_Y_OFFSET,
  MONO_DOOR_Z,
  MonoCarPose,
  MonorailTrainPrototype,
  createMonorailOccluderTemplates,
  createMonorailTrainPrototype,
  evalMonoCarPoseOnTrack,
} from './monorailTrain';
import {
  GREEN_YARD_MAX_X,
  GREEN_YARD_MIN_X,
  GREEN_YARD_SEAM_SPEED,
  GreenYardRoute,
  createEmptyRouteSample,
  createEmptyYardCarPose,
  evalGreenYardCarPose,
  evalGreenYardRouteAtS,
} from './greenYardPath';
import {
  GreenYardSimulation,
  GreenYardTrain,
  createGreenYardSimulation,
} from './greenYardSimulation';
import {
  BLUE_CRUISE_SPEED,
  BLUE_FLOOR_Y,
  BLUE_LINE_STATIONS,
  BLUE_TRAINS_PER_TRACK,
  BlueTrackPoint,
  BlueTrainEvalState,
  evalBlueTrackPoint,
  evalBlueTrainById,
} from './blueLinePath';
import {
  evalGreenRiverTunnelDip,
  getGreenRiverTunnelSpanAtBz,
  isRiverBlock,
} from './riverNetwork';

export interface SubwayAudioStatus {
  nearestTrainDist: number;
  pan: number;
  trainIntensity: number;
  clackIntensity: number;
  isNearestElevated: boolean;
  curveSqueal: number;
  curveGrind: number;
  curvePan: number;
  curvePitchFactor: number;
  curveIsElevated: boolean;
}

export interface RideableTrainState {
  lineType: 'ew' | 'diag' | 'mono' | 'yard' | 'blue';
  lineZ: number;
  track: 0 | 1;
  dirSign: 1 | -1;
  trainId: number;
  worldX: number;
  worldZ: number;
  floorY: number;
  pivotYOffset: number;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  stationSpacing: number;
  doorOpen: number;
  speedNorm: number;
  accelNorm: number;
  rollRad: number;
  lateralOffset: number;
  phaseSeed: number;
  brakeRollRad: number;
  shudderAlong: number;
  shudderY: number;
  shudderPitchRad: number;
  q?: number;
  yaw?: number;
  bankRad?: number;
  lightsOn?: boolean;
  yardUid?: number;
  pitch?: number;
  platformOnlyDoors?: boolean;
  openDoorSide?: 'minus' | 'plus' | 'both';
  atStationIdx?: number;
}

export interface SubwayTrainWind {
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  speedNorm: number;
}

export interface YardRiderFrame {
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  rightX: number;
  rightZ: number;
  yaw: number;
  pitch: number;
}

export interface TrainHitBoardingResult {
  lineType: 'ew' | 'diag' | 'mono' | 'yard' | 'blue';
  lineZ: number;
  track: 0 | 1;
  trainId: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  relAlong: number;
  relLat: number;
  yaw: number;
}

export interface SubwayTrainSystem {
  group: THREE.Group;
  update: (
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    stations: SubwayStationZone[],
    options?: {
      hideMonorails?: boolean;
      disableSurfaceHeadlights?: boolean;
      isOpenAirAt?: (x: number, y: number, z: number) => boolean;
      blueOnly?: boolean;
    }
  ) => SubwayAudioStatus;
  syncGreenYardSimulation: (elapsed: number) => void;
  stepGreenYardSimulation: (dt: number) => void;
  getGreenYardSimulation: () => GreenYardSimulation;
  adoptRiderIntoGreenYard: (dirSign: 1 | -1, worldX: number) => GreenYardTrain | null;
  evalYardRiderFrame: (
    uid: number,
    relAlong: number,
    relLat: number,
    out: YardRiderFrame
  ) => boolean;
  evalEwLoopRiderFrame: (
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    elapsed: number,
    relAlong: number,
    relLat: number,
    out: YardRiderFrame
  ) => boolean;
  getEwLoopHandoff: (
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    elapsed: number
  ) => { track: 0 | 1; trainId: number; dirSign: 1 | -1 } | null;
  getActiveTrainWinds: () => readonly SubwayTrainWind[];
  getHeadlights: (out: ConeLightData[]) => void;
  getLocalTrainStateById: (
    lineType: 'ew' | 'diag' | 'mono' | 'yard' | 'blue',
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    elapsed: number,
    out?: RideableTrainState
  ) => RideableTrainState;
  getLocalTrainDelta: (
    lineType: 'ew' | 'diag' | 'mono' | 'yard' | 'blue',
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    prevElapsed: number,
    currElapsed: number,
    out: THREE.Vector2
  ) => THREE.Vector2;
  findStopOrBoardingTrainNear: (
    px: number,
    pz: number,
    footY: number,
    elapsed: number,
    stations: SubwayStationZone[],
    out?: RideableTrainState
  ) => RideableTrainState | null;
  findMovingTrainHittingPlayer: (
    px: number,
    pz: number,
    footY: number,
    headY: number,
    elapsed: number,
    out?: TrainHitBoardingResult
  ) => TrainHitBoardingResult | null;
  isTrainOpenDoorAt: (
    trainRelX: number,
    doorOpen: number,
    lineType?: 'ew' | 'diag' | 'mono' | 'yard' | 'blue'
  ) => number | null;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

export const SUBWAY_CAR_LEN = 10.5;
export const SUBWAY_CAR_GAP = 0.62;
export const SUBWAY_CAR_PITCH = SUBWAY_CAR_LEN + SUBWAY_CAR_GAP; // 11.12m
export const SUBWAY_BOGIE_HALF_BASE = 3.65;
export const SUBWAY_CAR_OFFSETS = [
  -1.5 * SUBWAY_CAR_PITCH,
  -0.5 * SUBWAY_CAR_PITCH,
  0.5 * SUBWAY_CAR_PITCH,
  1.5 * SUBWAY_CAR_PITCH,
];
export const SUBWAY_DOOR_XS = [-3.05, 0, 3.05];
export const SUBWAY_STRAP_XS = [-4.2, -2.5, -1.2, 1.2, 2.5, 4.2] as const;
export const SUBWAY_STRAP_SIDES = [-1, 1] as const;
const MAX_STRAP_SWING_ROLL_RAD = THREE.MathUtils.degToRad(17.0); // 0.2967 rad — stays clear of grab poles
const MAX_STRAP_SWING_PITCH_RAD = THREE.MathUtils.degToRad(8.0);
const STRAP_ROLL_INERTIAL_RAD = THREE.MathUtils.degToRad(8.5);
const STRAP_SWAY_INERTIAL_RAD = THREE.MathUtils.degToRad(4.2);
const STRAP_LAT_DIRECT_RAD = THREE.MathUtils.degToRad(2.2);
const STRAP_FREE_FLUTTER_RAD = THREE.MathUtils.degToRad(2.2);
const STRAP_LONG_ACCEL_RAD = THREE.MathUtils.degToRad(4.8);
export const SUBWAY_TRACK_LOCAL_Z = 6.7;
export const SUBWAY_SOUTH_TRACK_LOCAL_Z = 12.1;
export const SUBWAY_TRAIN_FLOOR_WORLD_Y = -6.0;
export const SUBWAY_DIAG_TRAIN_FLOOR_WORLD_Y = -16.0;

const TRAIN_DELAY_SEC = 10.0;
const LOCAL_RUN_DUR = 22.0;
const LOCAL_HEADWAY = LOCAL_RUN_DUR + TRAIN_DELAY_SEC; // 32.0s
const NORTH_TRACK_PHASE_OFFSET = 2.0;
const SOUTH_TRACK_PHASE_OFFSET = 14.5;
const STATION_SPACING = 140.0;

export interface LoopSpeedProfile {
  unionQ: number;
  qGate: number;
  vNormal: number;
  vLoop: number;
  dRamp: number;
  dCruise: number;
  dStation: number;
  tLoop: number;
  tRamp: number;
  tCruise: number;
  tStation: number;
  moveHalf: number;
  dwellHalf: number;
  halfTime: number;
}

function createLoopSpeedProfile(cfg: {
  unionQ: number;
  qGate: number;
  vNormal: number;
  dRamp: number;
  dStation: number;
  dwellHalf: number;
}): LoopSpeedProfile {
  const vLoop = 0.5 * cfg.vNormal;
  const dCruise = Math.max(0, cfg.unionQ - cfg.qGate - cfg.dRamp - cfg.dStation);
  const tLoop = cfg.qGate / vLoop;
  const tRamp = cfg.dRamp / (0.75 * cfg.vNormal);
  const tCruise = dCruise / cfg.vNormal;
  const tStation = cfg.dStation / (0.5 * cfg.vNormal);
  const moveHalf = tLoop + tRamp + tCruise + tStation;
  return {
    unionQ: cfg.unionQ,
    qGate: cfg.qGate,
    vNormal: cfg.vNormal,
    vLoop,
    dRamp: cfg.dRamp,
    dCruise,
    dStation: cfg.dStation,
    tLoop,
    tRamp,
    tCruise,
    tStation,
    moveHalf,
    dwellHalf: cfg.dwellHalf,
    halfTime: moveHalf + cfg.dwellHalf,
  };
}

// 45° Diagonal Red Line Schedule Constants + Harbourfront Loop Turnaround
const DIAG_HALF_SPAN = DIAG_STATION_SPACING * 0.5; // 98.99495m
const DIAG_RUN_DUR = 25.0;
const DIAG_DELAY_SEC = 13.0;
const DIAG_HEADWAY = DIAG_RUN_DUR + DIAG_DELAY_SEC; // 38.0s
const RED_PHASE_OFFSET = 4.0;
const RED_DWELL_HALF = 0.16 * DIAG_RUN_DUR; // 4.0s
const RED_MAX_SPEED = (2.0 * DIAG_HALF_SPAN) / (0.34 * DIAG_RUN_DUR);
export const RED_LOOP_PROFILE = createLoopSpeedProfile({
  unionQ: RED_UNION_Q,
  qGate: RED_LOOP_LEN * 0.5 + 6.0,
  vNormal: 15.0,
  dRamp: 26.0,
  dStation: 26.0,
  dwellHalf: RED_DWELL_HALF,
});
export const RED_LOOP_HALF_TIME = RED_LOOP_PROFILE.halfTime;
const RED_T_LAST_STATION = RED_LOOP_HALF_TIME + RED_LINE_MAX_STATION_IDX * DIAG_RUN_DUR;
const RED_T_DEPART_LAST = RED_T_LAST_STATION + RED_DWELL_HALF;
const RED_YARD_CRUISE_SPEED = 10.5; // smooth yard & 180° surface loop cruise speed (m/s)
const RED_YARD_RAMP_T = 6.0; // smooth accel/decel time leaving/arriving at (-28,-28)
const RED_YARD_ROUNDTRIP_DUR =
  RED_YARD_ROUNDTRIP_DIST / RED_YARD_CRUISE_SPEED + RED_YARD_RAMP_T;
const RED_T_YARD_MID = RED_T_DEPART_LAST + RED_YARD_ROUNDTRIP_DUR * 0.5;
const RED_CYCLE_DUR = 2 * RED_T_YARD_MID;
export const RED_TRAIN_COUNT = Math.max(1, Math.round(RED_CYCLE_DUR / DIAG_HEADWAY));
export const RED_CLOSED_HEADWAY = RED_CYCLE_DUR / RED_TRAIN_COUNT;
const RED_YARD_LOOP_MID_Q = (RED_NW_Q3 + RED_NW_Q4) * 0.5;
const DIAG_FWD_X = Math.SQRT1_2;
const DIAG_FWD_Z = Math.SQRT1_2;
const DIAG_SIDE_X = -Math.SQRT1_2;
const DIAG_SIDE_Z = Math.SQRT1_2;

// Elevated 45° Yellow Line Hanging Monorail Schedule Constants (+u NE along x=-z, +v SE)
const MONO_HALF_SPAN = MONO_STATION_SPACING * 0.5; // 197.9899m
const MONO_RUN_DUR = 36.0;
const MONO_DELAY_SEC = 12.0;
const MONO_HEADWAY = MONO_RUN_DUR + MONO_DELAY_SEC; // 48.0s
const MONO_PHASE_OFFSET = 14.0;
const MONO_DWELL_HALF = 0.16 * MONO_RUN_DUR; // 5.76s
const MONO_MAX_SPEED = (2.0 * MONO_HALF_SPAN) / (0.34 * MONO_RUN_DUR); // 32.3513 m/s
export const MONO_LOOP_PROFILE = createLoopSpeedProfile({
  unionQ: MONO_UNION_Q,
  qGate: MONO_LOOP_LEN * 0.5 + 16.0,
  vNormal: 22.0,
  dRamp: 58.0,
  dStation: 58.0,
  dwellHalf: MONO_DWELL_HALF,
});
export const MONO_LOOP_HALF_TIME = MONO_LOOP_PROFILE.halfTime;
const MONO_HOTEL_STRAIGHT_MAX_SPEED = 28.0;
const MONO_HOTEL_DETOUR_SPEED = 10.5;
const MONO_HOTEL_CORNER_SPEED = 8.0;
const MONO_HOTEL_MAX_ACCEL = 2.4;
const MONO_HOTEL_DETOUR_PAD = 16.0;
const MONO_HOTEL_CORNER_HALF_SPAN = 34.0;
const MONO_LEG_SAMPLES = 512;
const MONO_FWD_X = Math.SQRT1_2;
const MONO_FWD_Z = -Math.SQRT1_2;
const MONO_SIDE_X = Math.SQRT1_2;
const MONO_SIDE_Z = Math.SQRT1_2;

const _loopMotionScratch = { q: 0, speedNorm: 0, accelNorm: 0 };

function evalLoopMotion(
  profile: LoopSpeedProfile,
  t: number,
  maxSpeed: number,
  out = _loopMotionScratch
): { q: number; speedNorm: number; accelNorm: number } {
  const absT = Math.abs(t);
  const sSign = t >= 0 ? 1 : -1;
  let q: number;
  let v: number;
  let accelNorm = 0;

  if (absT <= profile.tLoop) {
    q = t * profile.vLoop;
    v = profile.vLoop;
  } else if (absT <= profile.tLoop + profile.tRamp) {
    const u = (absT - profile.tLoop) / profile.tRamp;
    const u2 = u * u;
    const rampVal = u2 * u * (10 + u * (-15 + 6 * u));
    const rampInt = u2 * u2 * (2.5 + u * (-3 + u));
    q =
      sSign *
      (profile.qGate +
        (profile.vLoop * u + (profile.vNormal - profile.vLoop) * rampInt) * profile.tRamp);
    v = profile.vLoop + (profile.vNormal - profile.vLoop) * rampVal;
    accelNorm = sSign * 0.45 * Math.sin(Math.PI * u);
  } else if (absT <= profile.tLoop + profile.tRamp + profile.tCruise) {
    q =
      sSign *
      (profile.qGate +
        profile.dRamp +
        (absT - profile.tLoop - profile.tRamp) * profile.vNormal);
    v = profile.vNormal;
  } else if (absT < profile.moveHalf) {
    const rem = profile.moveHalf - absT;
    const decel = profile.vNormal / profile.tStation;
    q = sSign * (profile.unionQ - 0.5 * decel * rem * rem);
    v = decel * rem;
    if (sSign > 0) {
      accelNorm = -THREE.MathUtils.smoothstep(profile.tStation - rem, 0, 0.45);
    } else {
      accelNorm =
        THREE.MathUtils.smoothstep(rem, 0, 0.45) *
        THREE.MathUtils.smoothstep(profile.tStation - rem, 0, 0.45);
    }
  } else {
    q = sSign * profile.unionQ;
    v = 0;
    if (t >= profile.moveHalf) {
      const dtAfterStop = t - profile.moveHalf;
      if (dtAfterStop < 0.58) {
        const fade = THREE.MathUtils.smoothstep(0.58 - dtAfterStop, 0, 0.14);
        accelNorm = -Math.cos(dtAfterStop * 7.5) * Math.exp(-dtAfterStop * 5.2) * fade;
      }
    }
  }

  out.q = q;
  out.speedNorm = v / maxSpeed;
  out.accelNorm = accelNorm;
  return out;
}

interface TrainDoorSet {
  nearDoorInst: THREE.InstancedMesh;
  nearDoorWinInst: THREE.InstancedMesh;
  farDoorInst: THREE.InstancedMesh;
  farDoorWinInst: THREE.InstancedMesh;
  nearDoorLocalXs: number[];
  doorZ: number;
}

interface CarStrapSet {
  dropInst: THREE.InstancedMesh;
  handleInst: THREE.InstancedMesh;
  pivotY: number;
  atRest: boolean;
}

interface DynamicBellowsSpec {
  endX: number;
  floorEndX: number;
  inW: number;
  outWBase: number;
  pleatDepth: number;
  botY: number;
  inH: number;
  outHBase: number;
  floorW: number;
  floorBotY: number;
  floorTopY: number;
  baseOccluderLen: number;
  boundsCenterY: number;
}

interface DynamicTrainBellows {
  group: THREE.Group;
  occluderNode: THREE.Object3D;
  bellowsPos: Float32Array;
  bellowsNorm: Float32Array;
  bellowsPosAttr: THREE.BufferAttribute;
  bellowsNormAttr: THREE.BufferAttribute;
  floorPos: Float32Array;
  floorNorm: Float32Array;
  floorPosAttr: THREE.BufferAttribute;
  floorNormAttr: THREE.BufferAttribute;
}

const TRAIN_BELLOW_SEGS = 6;
const TRAIN_BELLOW_RINGS = TRAIN_BELLOW_SEGS + 1;
const TRAIN_BELLOW_FACES = 8;
const TRAIN_FLOOR_SEGS = 3;
const TRAIN_FLOOR_RINGS = TRAIN_FLOOR_SEGS + 1;
const TRAIN_FLOOR_FACES = 4;
const _trainBellowRingScratch = new Float32Array(TRAIN_BELLOW_RINGS * TRAIN_BELLOW_FACES * 3);
const _trainFloorRingScratch = new Float32Array(TRAIN_FLOOR_RINGS * TRAIN_FLOOR_FACES * 3);

const SUBWAY_BELLOWS_SPEC: DynamicBellowsSpec = {
  endX: SUBWAY_CAR_LEN * 0.5 - 0.06, // 5.19m (flush inside ±5.19 end bulkheads)
  floorEndX: SUBWAY_CAR_LEN * 0.5 - 0.11, // 5.14m (tucked cleanly under doorway threshold)
  inW: 0.68,
  outWBase: 0.80,
  pleatDepth: 0.045,
  botY: 0.94,
  inH: 3.16,
  outHBase: 3.28,
  floorW: 0.68,
  floorBotY: 0.935,
  floorTopY: 1.015, // 5mm below car floor top (1.02) -> zero coplanar Z-fighting
  baseOccluderLen: SUBWAY_CAR_GAP + 0.16,
  boundsCenterY: 2.1,
};

const MONO_BELLOWS_SPEC: DynamicBellowsSpec = {
  endX: 5.12, // flush inside ±5.12 monorail end bulkheads
  floorEndX: 5.06, // tucked cleanly under doorway threshold
  inW: 0.68,
  outWBase: 0.80,
  pleatDepth: 0.045,
  botY: -4.12,
  inH: -1.90,
  outHBase: -1.76,
  floorW: 0.68,
  floorBotY: -4.125,
  floorTopY: -4.055, // 5mm below monorail oak floor (-4.05) -> zero coplanar Z-fighting
  baseOccluderLen: MONO_CAR_GAP + 0.66,
  boundsCenterY: -2.95,
};

function createTrainLoftGeo(
  segs: number,
  faces: number,
  boundsCenterY: number,
  sharedGeos: THREE.BufferGeometry[]
): {
  geo: THREE.BufferGeometry;
  pos: Float32Array;
  norm: Float32Array;
  posAttr: THREE.BufferAttribute;
  normAttr: THREE.BufferAttribute;
} {
  const quadCount = segs * faces;
  const vertCount = quadCount * 4;
  const pos = new Float32Array(vertCount * 3);
  const norm = new Float32Array(vertCount * 3);
  const idx = new Uint16Array(quadCount * 6);
  for (let q = 0; q < quadCount; q++) {
    const v = q * 4;
    const o = q * 6;
    idx[o] = v;
    idx[o + 1] = v + 1;
    idx[o + 2] = v + 2;
    idx[o + 3] = v;
    idx[o + 4] = v + 2;
    idx[o + 5] = v + 3;
  }
  const geo = new THREE.BufferGeometry();
  sharedGeos.push(geo);
  const posAttr = new THREE.BufferAttribute(pos, 3);
  const normAttr = new THREE.BufferAttribute(norm, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  normAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', normAttr);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, boundsCenterY, 0), 4.2);
  return { geo, pos, norm, posAttr, normAttr };
}

function writeTrainLoftQuads(
  rings: Float32Array,
  segs: number,
  faces: number,
  pos: Float32Array,
  norm: Float32Array
): void {
  const ringStride = faces * 3;
  let vp = 0;
  for (let s = 0; s < segs; s++) {
    const r0Base = s * ringStride;
    const r1Base = (s + 1) * ringStride;
    for (let f = 0; f < faces; f++) {
      const k0 = f * 3;
      const k1 = ((f + 1) % faces) * 3;
      const x00 = rings[r0Base + k0];
      const y00 = rings[r0Base + k0 + 1];
      const z00 = rings[r0Base + k0 + 2];
      const x10 = rings[r1Base + k0];
      const y10 = rings[r1Base + k0 + 1];
      const z10 = rings[r1Base + k0 + 2];
      const x11 = rings[r1Base + k1];
      const y11 = rings[r1Base + k1 + 1];
      const z11 = rings[r1Base + k1 + 2];
      const x01 = rings[r0Base + k1];
      const y01 = rings[r0Base + k1 + 1];
      const z01 = rings[r0Base + k1 + 2];

      const e1x = x10 - x00;
      const e1y = y10 - y00;
      const e1z = z10 - z00;
      const e2x = x01 - x00;
      const e2y = y01 - y00;
      const e2z = z01 - z00;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      pos[vp] = x00;
      pos[vp + 1] = y00;
      pos[vp + 2] = z00;
      pos[vp + 3] = x10;
      pos[vp + 4] = y10;
      pos[vp + 5] = z10;
      pos[vp + 6] = x11;
      pos[vp + 7] = y11;
      pos[vp + 8] = z11;
      pos[vp + 9] = x01;
      pos[vp + 10] = y01;
      pos[vp + 11] = z01;

      for (let k = 0; k < 12; k += 3) {
        norm[vp + k] = nx;
        norm[vp + k + 1] = ny;
        norm[vp + k + 2] = nz;
      }
      vp += 12;
    }
  }
}

function createDynamicTrainBellows(
  parent: THREE.Group,
  bellowsMat: THREE.Material,
  floorMat: THREE.Material,
  spec: DynamicBellowsSpec,
  sharedGeos: THREE.BufferGeometry[]
): DynamicTrainBellows {
  const g = new THREE.Group();
  const b = createTrainLoftGeo(TRAIN_BELLOW_SEGS, TRAIN_BELLOW_FACES, spec.boundsCenterY, sharedGeos);
  const bellowsMesh = new THREE.Mesh(b.geo, bellowsMat);
  const f = createTrainLoftGeo(TRAIN_FLOOR_SEGS, TRAIN_FLOOR_FACES, spec.boundsCenterY, sharedGeos);
  const floorMesh = new THREE.Mesh(f.geo, floorMat);
  g.add(bellowsMesh, floorMesh);
  parent.add(g);

  const occluderNode = new THREE.Object3D();
  occluderNode.rotation.order = 'YXZ';
  parent.add(occluderNode);

  return {
    group: g,
    occluderNode,
    bellowsPos: b.pos,
    bellowsNorm: b.norm,
    bellowsPosAttr: b.posAttr,
    bellowsNormAttr: b.normAttr,
    floorPos: f.pos,
    floorNorm: f.norm,
    floorPosAttr: f.posAttr,
    floorNormAttr: f.normAttr,
  };
}

/**
 * Anchors a dynamic pleated black bellows & walkway floor directly to carA's front (+X)
 * and carB's rear (-X) 3D end bulkheads, stretching/shearing/twisting smoothly across
 * curves, slopes, banking, and per-car rocking/sway.
 */
function updateDynamicTrainBellows(
  conn: DynamicTrainBellows,
  carA: THREE.Group,
  carB: THREE.Group,
  spec: DynamicBellowsSpec
): void {
  carA.updateMatrix();
  carB.updateMatrix();
  const mA = carA.matrix.elements;
  const mB = carB.matrix.elements;

  // Car local +X points from carA -> carB; define R = -localZ and U = +localY so R × U = +localX (CCW outward)
  const endX = spec.endX;
  const p0x = mA[0] * endX + mA[12];
  const p0y = mA[1] * endX + mA[13];
  const p0z = mA[2] * endX + mA[14];
  const p1x = -mB[0] * endX + mB[12];
  const p1y = -mB[1] * endX + mB[13];
  const p1z = -mB[2] * endX + mB[14];

  const midX = 0.5 * (p0x + p1x);
  const midY = 0.5 * (p0y + p1y);
  const midZ = 0.5 * (p0z + p1z);
  conn.group.position.set(midX, midY, midZ);

  const r0x = -mA[8];
  const r0y = -mA[9];
  const r0z = -mA[10];
  const u0x = mA[4];
  const u0y = mA[5];
  const u0z = mA[6];

  const r1x = -mB[8];
  const r1y = -mB[9];
  const r1z = -mB[10];
  const u1x = mB[4];
  const u1y = mB[5];
  const u1z = mB[6];

  const a0x = p0x - midX;
  const a0y = p0y - midY;
  const a0z = p0z - midZ;
  const a1x = p1x - midX;
  const a1y = p1y - midY;
  const a1z = p1z - midZ;

  const { inW, outWBase, pleatDepth, botY, inH, outHBase } = spec;

  for (let i = 0; i <= TRAIN_BELLOW_SEGS; i++) {
    const t = i / TRAIN_BELLOW_SEGS;
    const cx = a0x + (a1x - a0x) * t;
    const cy = a0y + (a1y - a0y) * t;
    const cz = a0z + (a1z - a0z) * t;

    let rx = r0x + (r1x - r0x) * t;
    let ry = r0y + (r1y - r0y) * t;
    let rz = r0z + (r1z - r0z) * t;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl;
    ry /= rl;
    rz /= rl;

    let ux = u0x + (u1x - u0x) * t;
    let uy = u0y + (u1y - u0y) * t;
    let uz = u0z + (u1z - u0z) * t;
    const dotUR = ux * rx + uy * ry + uz * rz;
    ux -= dotUR * rx;
    uy -= dotUR * ry;
    uz -= dotUR * rz;
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul;
    uy /= ul;
    uz /= ul;

    const pleat = i % 2 === 1 ? pleatDepth : 0;
    const outW = outWBase + pleat;
    const outH = outHBase + pleat;
    const base = i * TRAIN_BELLOW_FACES * 3;

    // 0: (-outW, botY), 1: (-outW, outH), 2: (+outW, outH), 3: (+outW, botY)
    // 4: (+inW, botY),  5: (+inW, inH),   6: (-inW, inH),   7: (-inW, botY)
    _trainBellowRingScratch[base] = cx - outW * rx + botY * ux;
    _trainBellowRingScratch[base + 1] = cy - outW * ry + botY * uy;
    _trainBellowRingScratch[base + 2] = cz - outW * rz + botY * uz;
    _trainBellowRingScratch[base + 3] = cx - outW * rx + outH * ux;
    _trainBellowRingScratch[base + 4] = cy - outW * ry + outH * uy;
    _trainBellowRingScratch[base + 5] = cz - outW * rz + outH * uz;
    _trainBellowRingScratch[base + 6] = cx + outW * rx + outH * ux;
    _trainBellowRingScratch[base + 7] = cy + outW * ry + outH * uy;
    _trainBellowRingScratch[base + 8] = cz + outW * rz + outH * uz;
    _trainBellowRingScratch[base + 9] = cx + outW * rx + botY * ux;
    _trainBellowRingScratch[base + 10] = cy + outW * ry + botY * uy;
    _trainBellowRingScratch[base + 11] = cz + outW * rz + botY * uz;
    _trainBellowRingScratch[base + 12] = cx + inW * rx + botY * ux;
    _trainBellowRingScratch[base + 13] = cy + inW * ry + botY * uy;
    _trainBellowRingScratch[base + 14] = cz + inW * rz + botY * uz;
    _trainBellowRingScratch[base + 15] = cx + inW * rx + inH * ux;
    _trainBellowRingScratch[base + 16] = cy + inW * ry + inH * uy;
    _trainBellowRingScratch[base + 17] = cz + inW * rz + inH * uz;
    _trainBellowRingScratch[base + 18] = cx - inW * rx + inH * ux;
    _trainBellowRingScratch[base + 19] = cy - inW * ry + inH * uy;
    _trainBellowRingScratch[base + 20] = cz - inW * rz + inH * uz;
    _trainBellowRingScratch[base + 21] = cx - inW * rx + botY * ux;
    _trainBellowRingScratch[base + 22] = cy - inW * ry + botY * uy;
    _trainBellowRingScratch[base + 23] = cz - inW * rz + botY * uz;
  }
  writeTrainLoftQuads(
    _trainBellowRingScratch,
    TRAIN_BELLOW_SEGS,
    TRAIN_BELLOW_FACES,
    conn.bellowsPos,
    conn.bellowsNorm
  );
  conn.bellowsPosAttr.needsUpdate = true;
  conn.bellowsNormAttr.needsUpdate = true;

  // Stretched walkway floor plate bridging both doorways inside the bellows walls
  const fEndX = spec.floorEndX;
  const f0x = mA[0] * fEndX + mA[12] - midX;
  const f0y = mA[1] * fEndX + mA[13] - midY;
  const f0z = mA[2] * fEndX + mA[14] - midZ;
  const f1x = -mB[0] * fEndX + mB[12] - midX;
  const f1y = -mB[1] * fEndX + mB[13] - midY;
  const f1z = -mB[2] * fEndX + mB[14] - midZ;
  const { floorW, floorBotY, floorTopY } = spec;

  for (let i = 0; i <= TRAIN_FLOOR_SEGS; i++) {
    const t = i / TRAIN_FLOOR_SEGS;
    const cx = f0x + (f1x - f0x) * t;
    const cy = f0y + (f1y - f0y) * t;
    const cz = f0z + (f1z - f0z) * t;

    let rx = r0x + (r1x - r0x) * t;
    let ry = r0y + (r1y - r0y) * t;
    let rz = r0z + (r1z - r0z) * t;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl;
    ry /= rl;
    rz /= rl;

    let ux = u0x + (u1x - u0x) * t;
    let uy = u0y + (u1y - u0y) * t;
    let uz = u0z + (u1z - u0z) * t;
    const dotUR = ux * rx + uy * ry + uz * rz;
    ux -= dotUR * rx;
    uy -= dotUR * ry;
    uz -= dotUR * rz;
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul;
    uy /= ul;
    uz /= ul;

    const base = i * TRAIN_FLOOR_FACES * 3;
    _trainFloorRingScratch[base] = cx - floorW * rx + floorBotY * ux;
    _trainFloorRingScratch[base + 1] = cy - floorW * ry + floorBotY * uy;
    _trainFloorRingScratch[base + 2] = cz - floorW * rz + floorBotY * uz;
    _trainFloorRingScratch[base + 3] = cx - floorW * rx + floorTopY * ux;
    _trainFloorRingScratch[base + 4] = cy - floorW * ry + floorTopY * uy;
    _trainFloorRingScratch[base + 5] = cz - floorW * rz + floorTopY * uz;
    _trainFloorRingScratch[base + 6] = cx + floorW * rx + floorTopY * ux;
    _trainFloorRingScratch[base + 7] = cy + floorW * ry + floorTopY * uy;
    _trainFloorRingScratch[base + 8] = cz + floorW * rz + floorTopY * uz;
    _trainFloorRingScratch[base + 9] = cx + floorW * rx + floorBotY * ux;
    _trainFloorRingScratch[base + 10] = cy + floorW * ry + floorBotY * uy;
    _trainFloorRingScratch[base + 11] = cz + floorW * rz + floorBotY * uz;
  }
  writeTrainLoftQuads(
    _trainFloorRingScratch,
    TRAIN_FLOOR_SEGS,
    TRAIN_FLOOR_FACES,
    conn.floorPos,
    conn.floorNorm
  );
  conn.floorPosAttr.needsUpdate = true;
  conn.floorNormAttr.needsUpdate = true;

  // Keep shadow occluder proxy aligned and length-scaled along the stretched bellows
  const gdx = p1x - p0x;
  const gdy = p1y - p0y;
  const gdz = p1z - p0z;
  const gHoriz = Math.hypot(gdx, gdz);
  const chordLen = Math.hypot(gHoriz, gdy) || spec.baseOccluderLen;
  const gYaw = gHoriz > 1e-4 ? Math.atan2(-gdz, gdx) : carA.rotation.y;
  const gPitch = gHoriz > 1e-4 ? Math.atan2(gdy, gHoriz) : carA.rotation.z;
  const midRoll = 0.5 * (carA.rotation.x + carB.rotation.x);
  conn.occluderNode.position.set(midX, midY, midZ);
  conn.occluderNode.rotation.set(midRoll, gYaw, gPitch);
  conn.occluderNode.scale.set(Math.max(0.25, chordLen / spec.baseOccluderLen), 1, 1);
}

interface TrainPoolSlot {
  group: THREE.Group;
  cars: THREE.Group[];
  carDoors: TrainDoorSet[];
  carStraps: CarStrapSet[];
  bogies: THREE.Group[];
  gangways: DynamicTrainBellows[];
  lastDoorOpen: number;
  lastPlatformOnPlusZ: boolean;
  beamOriginLocalX: number;
  beamOriginY: number;
  beamMesh?: THREE.Mesh | null;
}

interface ArticulatedSubwayPoolSlot {
  group: THREE.Group;
  cars: THREE.Group[];
  carDoors: TrainDoorSet[];
  carStraps: CarStrapSet[];
  bogies: THREE.Group[];
  gangways: DynamicTrainBellows[];
  lastDoorOpen: number;
  beamOriginLocalX: number;
  beamOriginY: number;
  litMeshes?: THREE.Mesh[];
  beamMesh?: THREE.Mesh | null;
  lastLightsOn?: boolean;
  lastDoorNear?: number;
  lastDoorFar?: number;
}

interface MonorailPoolSlot {
  group: THREE.Group;
  cars: THREE.Group[];
  carDoors: TrainDoorSet[];
  carStraps: CarStrapSet[];
  bogies: THREE.Group[];
  gangways: DynamicTrainBellows[];
  lastDoorOpen: number;
  beamOriginLocalX: number;
  beamOriginY: number;
  beamMesh?: THREE.Mesh | null;
}

const _trainPos = new THREE.Vector3();
const _closestPt = new THREE.Vector3();
const _trainSphere = new THREE.Sphere();
const _dummy = new THREE.Object3D();
const _occCarOffset = new THREE.Matrix4();
const _occWorldMat = new THREE.Matrix4();
const _occScaleMat = new THREE.Matrix4();
const _shudderZeroScratch = { along: 0, y: 0, rollRad: 0, pitchRad: 0 };
const _trackPtScratch: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: MONO_FWD_X,
  tz: MONO_FWD_Z,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};
const _bankTrackPtScratch: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: MONO_FWD_X,
  tz: MONO_FWD_Z,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};
const _redTrackPtScratch: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: DIAG_FWD_X,
  tz: DIAG_FWD_Z,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};
const _redRearBogiePt: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: DIAG_FWD_X,
  tz: DIAG_FWD_Z,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};
const _redFrontBogiePt: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: DIAG_FWD_X,
  tz: DIAG_FWD_Z,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};
const _redMidBogiePt: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: DIAG_FWD_X,
  tz: DIAG_FWD_Z,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};

export interface TrainOccluderTemplates {
  carShell: OccluderTemplate;
  frontCab: OccluderTemplate;
  rearCab: OccluderTemplate;
  gangway: OccluderTemplate;
  closedDoorsMinusZ: OccluderTemplate;
  closedDoorsPlusZ: OccluderTemplate;
}

function createTrainOccluderTemplates(): TrainOccluderTemplates {
  const carLen = SUBWAY_CAR_LEN;
  const carGap = SUBWAY_CAR_GAP;

  // 1. Main hollow car shell (floor, lower bays, window pillars/mullions, upper headers, eaves, roof, end corners)
  const carPos: number[] = [];
  const carIdx: number[] = [];

  // Floor & chassis slab (top at y = 0.99 < floor top 1.02 to prevent floor self-shadowing)
  appendBoxToRaw(carPos, carIdx, carLen - 0.14, 0.54, 2.60, 0, 0.72, 0);

  for (const side of [-1, 1]) {
    const wallZ = side * 1.38;
    // Lower side wall bays (y = 0.96..1.52, inset 1cm inside 0.10m visual wall to avoid moon self-shadowing)
    for (const bx of [-4.45, 4.45]) {
      appendBoxToRaw(carPos, carIdx, 1.48, 0.56, 0.08, bx, 1.24, wallZ);
    }
    for (const bx of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 1.73, 0.56, 0.08, bx, 1.24, wallZ);
    }
    // Window belt pillars & mullions (y = 1.51..3.18, inset inside 0.10m visual wall)
    for (const px of [-4.99, -3.91, 3.91, 4.99]) {
      appendBoxToRaw(carPos, carIdx, 0.40, 1.67, 0.08, px, 2.345, wallZ);
    }
    for (const px of [-2.31, -0.74, 0.74, 2.31]) {
      appendBoxToRaw(carPos, carIdx, 0.16, 1.67, 0.08, px, 2.345, wallZ);
    }
    for (const px of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 0.13, 1.67, 0.08, px, 2.345, wallZ);
    }
  }
  // 2-tier clerestory roof cap matching sloped eaves & upper monitor (prevents roof eave self-shadowing under moon!)
  appendBoxToRaw(carPos, carIdx, carLen - 0.16, 0.22, 2.74, 0, 3.29, 0);
  appendBoxToRaw(carPos, carIdx, carLen - 0.16, 0.72, 1.66, 0, 3.76, 0);

  // End bulkheads (open 1.24m center gangway portal, trimmed cleanly below roof cap)
  for (const endDir of [-1, 1]) {
    const endX = endDir * (carLen / 2 - 0.06);
    for (const side of [-1, 1]) {
      appendBoxToRaw(carPos, carIdx, 0.08, 2.16, 0.72, endX, 2.08, side * 0.99);
    }
  }
  const carShell = buildOccluderTemplate(carPos, carIdx);

  // 2. Front (+X) & Rear (-X) cab bulkhead framing around twin cab windshields
  const makeCabEnd = (dir: 1 | -1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const ex = dir * (carLen / 2 - 0.06);
    appendBoxToRaw(p, ix, 0.08, 0.66, 1.24, ex, 1.35, 0);
    appendBoxToRaw(p, ix, 0.08, 0.24, 1.24, ex, 3.06, 0);
    appendBoxToRaw(p, ix, 0.08, 1.26, 0.30, ex, 2.31, -0.47);
    appendBoxToRaw(p, ix, 0.08, 1.26, 0.30, ex, 2.31, 0.47);
    return buildOccluderTemplate(p, ix);
  };
  const frontCab = makeCabEnd(1);
  const rearCab = makeCabEnd(-1);

  // 3. Single inter-car gangway tunnel
  const gPos: number[] = [];
  const gIdx: number[] = [];
  appendBoxToRaw(gPos, gIdx, carGap + 0.16, 0.08, 1.48, 0, 0.94, 0);
  appendBoxToRaw(gPos, gIdx, carGap + 0.16, 0.12, 1.56, 0, 3.20, 0);
  appendBoxToRaw(gPos, gIdx, carGap + 0.16, 2.18, 0.08, 0, 2.11, -0.72);
  appendBoxToRaw(gPos, gIdx, carGap + 0.16, 2.18, 0.08, 0, 2.11, 0.72);
  const gangway = buildOccluderTemplate(gPos, gIdx);

  // 4. Closed doorway hollow frames (lower panel, top rail, center & outer stiles leaving open door windows)
  const makeClosedDoorsSide = (side: -1 | 1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const dz = side * 1.48;
    for (const dx of SUBWAY_DOOR_XS) {
      appendBoxToRaw(p, ix, 1.30, 0.67, 0.03, dx, 1.355, dz);
      appendBoxToRaw(p, ix, 1.30, 0.21, 0.03, dx, 3.175, dz);
      appendBoxToRaw(p, ix, 0.31, 1.38, 0.03, dx, 2.38, dz);
      appendBoxToRaw(p, ix, 0.155, 1.38, 0.03, dx - 0.5775, 2.38, dz);
      appendBoxToRaw(p, ix, 0.155, 1.38, 0.03, dx + 0.5775, 2.38, dz);
    }
    return buildOccluderTemplate(p, ix);
  };
  const closedDoorsMinusZ = makeClosedDoorsSide(-1);
  const closedDoorsPlusZ = makeClosedDoorsSide(1);

  return {
    carShell,
    frontCab,
    rearCab,
    gangway,
    closedDoorsMinusZ,
    closedDoorsPlusZ,
  };
}

export function getLineDirection(lineZ: number): 1 | -1 {
  const lineIdx = Math.round(lineZ / STATION_SPACING);
  return Math.abs(lineIdx) % 2 === 1 ? -1 : 1;
}

function getLineSeedPhase(lineZ: number): number {
  return Math.abs(lineZ * 0.07) % 11;
}

function evalDoorWithBounce(
  u: number,
  openStart: number,
  openEnd: number,
  openBounceDur: number,
  closeStart: number,
  closeEnd: number,
  closeBounceDur: number
): number {
  if (u < openStart) return 0;
  if (u < openEnd) {
    const t = (u - openStart) / (openEnd - openStart);
    return t * t * (3 - 2 * t);
  }
  const openBounceEnd = openEnd + openBounceDur;
  if (u < openBounceEnd) {
    const b = (u - openEnd) / openBounceDur;
    const rebound = 0.105 * Math.abs(Math.sin(b * Math.PI * 2.0)) * Math.exp(-b * 2.4) * (1 - b);
    return 1 - rebound;
  }
  if (u <= closeStart) return 1;
  if (u < closeEnd) {
    const t = 1 - (u - closeStart) / (closeEnd - closeStart);
    return t * t * (3 - 2 * t);
  }
  const closeBounceEnd = closeEnd + closeBounceDur;
  if (u < closeBounceEnd) {
    const b = (u - closeEnd) / closeBounceDur;
    return 0.105 * Math.abs(Math.sin(b * Math.PI * 2.0)) * Math.exp(-b * 2.4) * (1 - b);
  }
  return 0;
}

function evalBrakeStopAccelNorm(
  u: number,
  stopU: number,
  startU: number,
  runDur: number
): number {
  if (u < stopU) {
    return -THREE.MathUtils.smoothstep(u, 0, 0.03);
  }
  const dtAfterStop = (u - stopU) * runDur;
  if (dtAfterStop < 0.58) {
    const fade = THREE.MathUtils.smoothstep(0.58 - dtAfterStop, 0, 0.14);
    return -Math.cos(dtAfterStop * 7.5) * Math.exp(-dtAfterStop * 5.2) * fade;
  }
  if (u > startU) {
    const p = (u - startU) / (1 - startU);
    return (
      THREE.MathUtils.smoothstep(p, 0, 0.10) *
      THREE.MathUtils.smoothstep(1 - p, 0, 0.08)
    );
  }
  return 0;
}

function evalScheduleAtPhase(
  u: number,
  halfSpan: number
): { s: number; speedNorm: number; doorOpen: number } {
  let s: number;
  let speedNorm: number;
  let doorOpen = 0;

  if (u < 0.34) {
    const p = u / 0.34;
    const easeOut = 1 - (1 - p) * (1 - p);
    s = -halfSpan * (1 - easeOut);
    speedNorm = THREE.MathUtils.clamp(1 - p, 0, 1);
  } else if (u <= 0.66) {
    s = 0;
    speedNorm = 0;
    doorOpen = evalDoorWithBounce(u, 0.355, 0.393, 0.016, 0.594, 0.640, 0.016);
  } else {
    const p = (u - 0.66) / 0.34;
    s = halfSpan * (p * p);
    speedNorm = THREE.MathUtils.clamp(p, 0, 1);
  }

  return { s, speedNorm, doorOpen };
}

function evalLocalSAndSpeed(u: number): { s: number; speedNorm: number; doorOpen: number } {
  let s: number;
  let speedNorm: number;
  let doorOpen = 0;

  if (u < 0.32) {
    const p = u / 0.32;
    const easeOut = 1 - (1 - p) * (1 - p);
    s = -70 * (1 - easeOut);
    speedNorm = THREE.MathUtils.clamp(1 - p, 0, 1);
  } else if (u <= 0.68) {
    s = 0;
    speedNorm = 0;
    doorOpen = evalDoorWithBounce(u, 0.335, 0.378, 0.018, 0.608, 0.658, 0.018);
  } else {
    const p = (u - 0.68) / 0.32;
    s = 70 * (p * p);
    speedNorm = THREE.MathUtils.clamp(p, 0, 1);
  }

  return { s, speedNorm, doorOpen };
}

const MAX_TRAIN_ROCK_ROLL_RAD = THREE.MathUtils.degToRad(2.0);
// 0.05m half-amplitude => 0.10m total horizontal side-to-side travel
const MAX_TRAIN_ROCK_LATERAL_HALF = 0.05;
const MAX_BRAKE_PITCH_RAD = THREE.MathUtils.degToRad(0.24);
const MAX_BRAKE_ROLL_RAD = THREE.MathUtils.degToRad(0.28);

function getTrainRockPhaseSeed(
  lineType: 'ew' | 'diag' | 'mono' | 'blue',
  lineZ: number,
  track: 0 | 1,
  trainId: number
): number {
  return (
    trainId * 1.73 +
    track * 2.41 +
    (lineType === 'mono'
      ? 8.37
      : lineType === 'diag'
        ? 5.19
        : lineType === 'blue'
          ? 11.63
          : lineZ * 0.037)
  );
}

const _shudderScratch = { along: 0, y: 0, rollRad: 0, pitchRad: 0 };

function evalTrainBrakeShudder(
  u: number,
  stopU: number,
  runDur: number,
  phaseSeed: number,
  out = _shudderScratch
): { along: number; y: number; rollRad: number; pitchRad: number } {
  const dtFromStop = (u - stopU) * runDur; // negative while braking in, positive right after stopping
  if (dtFromStop < -1.35 || dtFromStop > 0.58) {
    out.along = 0;
    out.y = 0;
    out.rollRad = 0;
    out.pitchRad = 0;
    return out;
  }

  if (dtFromStop < 0) {
    // Stick-slip cast-iron brake chatter during final 1.35s before full lockup
    const timeToStop = -dtFromStop;
    const progress = 1 - timeToStop / 1.35; // 0 -> 1
    const env = progress * progress * (1 - 0.15 * progress);
    const slipWave =
      0.62 * Math.sin(timeToStop * 27.0 + phaseSeed) +
      0.38 * Math.sin(timeToStop * 43.0 + phaseSeed * 1.9);
    const buzzWave =
      0.65 * Math.sin(timeToStop * 37.0 + phaseSeed * 0.7) +
      0.35 * Math.cos(timeToStop * 53.0 + phaseSeed * 1.3);
    out.along = slipWave * env * 0.028;
    out.y = buzzWave * env * 0.0085;
    out.rollRad = slipWave * env * MAX_BRAKE_ROLL_RAD * 0.75;
    out.pitchRad = (0.35 + 0.35 * slipWave) * env * MAX_BRAKE_PITCH_RAD * 0.6;
    return out;
  }

  // Final brake lockup grab & coupler recoil settle over ~0.55s
  const t = dtFromStop;
  const decay = Math.exp(-t * 6.8);
  const fadeEnd = THREE.MathUtils.smoothstep(0.58 - t, 0, 0.1);
  const env = decay * fadeEnd;
  out.along = 0.044 * Math.sin(t * 17.5) * env;
  out.y = -0.011 * Math.sin(t * 23.0) * env;
  out.rollRad = Math.sin(t * 19.5 + phaseSeed) * env * MAX_BRAKE_ROLL_RAD;
  out.pitchRad = Math.sin(t * 13.0) * Math.exp(-t * 6.0) * fadeEnd * MAX_BRAKE_PITCH_RAD;
  return out;
}

const _rockScratch = { rollRad: 0, lateralOffset: 0 };
const _rockBlendA = { rollRad: 0, lateralOffset: 0 };
const _rockBlendB = { rollRad: 0, lateralOffset: 0 };

function hashCarRand(phaseSeed: number, carIdx: number, salt: number): number {
  const s = Math.sin(phaseSeed * 12.9898 + carIdx * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

function evalTrainRocking(
  elapsed: number,
  speedNorm: number,
  phaseSeed: number,
  brakeRollRad = 0,
  out = _rockScratch
): { rollRad: number; lateralOffset: number } {
  if (speedNorm <= 0.001 && Math.abs(brakeRollRad) <= 1e-6) {
    out.rollRad = 0;
    out.lateralOffset = 0;
    return out;
  }
  const amp =
    speedNorm <= 0.001
      ? 0
      : Math.min(1, Math.pow(THREE.MathUtils.clamp(speedNorm, 0, 1), 0.75));
  const rollWave =
    0.7 * Math.sin(elapsed * 2.15 + phaseSeed) +
    0.3 * Math.sin(elapsed * 3.65 + phaseSeed * 1.7);
  const swayWave =
    0.72 * Math.sin(elapsed * 1.65 + phaseSeed + 0.8) +
    0.28 * Math.sin(elapsed * 2.95 + phaseSeed * 1.3);
  const baseRoll = THREE.MathUtils.clamp(rollWave, -1, 1) * amp * MAX_TRAIN_ROCK_ROLL_RAD;
  out.rollRad = THREE.MathUtils.clamp(
    baseRoll + brakeRollRad,
    -MAX_TRAIN_ROCK_ROLL_RAD,
    MAX_TRAIN_ROCK_ROLL_RAD
  );
  out.lateralOffset =
    THREE.MathUtils.clamp(swayWave, -1, 1) * amp * MAX_TRAIN_ROCK_LATERAL_HALF;
  return out;
}

/**
 * Evaluates slightly randomized rocking roll and lateral sway for a single subway car (carIdx 0..3).
 * Preserves alternating base polarity between adjacent cars while giving each car unique
 * deterministic frequency, phase, and amplitude variation within ±2° roll and ±0.1m lateral bounds.
 */
export function evalSubwayCarRock(
  elapsed: number,
  speedNorm: number,
  phaseSeed: number,
  brakeRollRad: number,
  carIdx: number,
  out: { rollRad: number; lateralOffset: number } = _rockScratch
): { rollRad: number; lateralOffset: number } {
  if (speedNorm <= 0.001 && Math.abs(brakeRollRad) <= 1e-6) {
    out.rollRad = 0;
    out.lateralOffset = 0;
    return out;
  }
  const amp =
    speedNorm <= 0.001
      ? 0
      : Math.min(1, Math.pow(THREE.MathUtils.clamp(speedNorm, 0, 1), 0.75));
  const baseSign = carIdx % 2 === 0 ? 1 : -1;
  const rollFreq = 0.88 + hashCarRand(phaseSeed, carIdx, 1) * 0.26;
  const rollPhaseOff = (hashCarRand(phaseSeed, carIdx, 2) - 0.5) * 1.35;
  const rollHarm2Phase = hashCarRand(phaseSeed, carIdx, 3) * Math.PI * 2;
  const rollAmpScale = 0.80 + hashCarRand(phaseSeed, carIdx, 4) * 0.34;
  const swayFreq = 0.86 + hashCarRand(phaseSeed, carIdx, 5) * 0.28;
  const swayPhaseOff = (hashCarRand(phaseSeed, carIdx, 6) - 0.5) * 1.45;
  const swayHarm2Phase = hashCarRand(phaseSeed, carIdx, 7) * Math.PI * 2;
  const swayAmpScale = 0.78 + hashCarRand(phaseSeed, carIdx, 8) * 0.36;
  const brakeScale = 0.82 + hashCarRand(phaseSeed, carIdx, 9) * 0.34;

  const rollWave =
    0.66 * Math.sin(elapsed * 2.15 * rollFreq + phaseSeed + rollPhaseOff) +
    0.34 * Math.sin(elapsed * 3.65 * (2 - rollFreq) + rollHarm2Phase);
  const swayWave =
    0.68 * Math.sin(elapsed * 1.65 * swayFreq + phaseSeed + 0.8 + swayPhaseOff) +
    0.32 * Math.sin(elapsed * 2.95 * (2 - swayFreq) + swayHarm2Phase);

  const baseRoll =
    baseSign * THREE.MathUtils.clamp(rollWave, -1, 1) * amp * MAX_TRAIN_ROCK_ROLL_RAD * rollAmpScale;
  out.rollRad = THREE.MathUtils.clamp(
    baseRoll + baseSign * brakeRollRad * brakeScale,
    -MAX_TRAIN_ROCK_ROLL_RAD,
    MAX_TRAIN_ROCK_ROLL_RAD
  );
  out.lateralOffset = THREE.MathUtils.clamp(
    baseSign * THREE.MathUtils.clamp(swayWave, -1, 1) * amp * MAX_TRAIN_ROCK_LATERAL_HALF * swayAmpScale,
    -MAX_TRAIN_ROCK_LATERAL_HALF,
    MAX_TRAIN_ROCK_LATERAL_HALF
  );
  return out;
}

/**
 * Evaluates exact per-car subway rocking at a longitudinal localCarX along the 4-car consist,
 * blending smoothly across inter-car gangways so the rider camera matches each car rigidly.
 */
export function evalSubwayCarRockAtLocalX(
  elapsed: number,
  speedNorm: number,
  phaseSeed: number,
  brakeRollRad: number,
  localCarX: number,
  out: { rollRad: number; lateralOffset: number } = _rockScratch
): { rollRad: number; lateralOffset: number } {
  const halfBlend = 0.55;
  if (localCarX <= -SUBWAY_CAR_PITCH - halfBlend) {
    return evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 0, out);
  }
  if (localCarX < -SUBWAY_CAR_PITCH + halfBlend) {
    const t = THREE.MathUtils.smoothstep(
      localCarX,
      -SUBWAY_CAR_PITCH - halfBlend,
      -SUBWAY_CAR_PITCH + halfBlend
    );
    evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 0, _rockBlendA);
    evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 1, _rockBlendB);
    out.rollRad = THREE.MathUtils.lerp(_rockBlendA.rollRad, _rockBlendB.rollRad, t);
    out.lateralOffset = THREE.MathUtils.lerp(_rockBlendA.lateralOffset, _rockBlendB.lateralOffset, t);
    return out;
  }
  if (localCarX <= -halfBlend) {
    return evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 1, out);
  }
  if (localCarX < halfBlend) {
    const t = THREE.MathUtils.smoothstep(localCarX, -halfBlend, halfBlend);
    evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 1, _rockBlendA);
    evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 2, _rockBlendB);
    out.rollRad = THREE.MathUtils.lerp(_rockBlendA.rollRad, _rockBlendB.rollRad, t);
    out.lateralOffset = THREE.MathUtils.lerp(_rockBlendA.lateralOffset, _rockBlendB.lateralOffset, t);
    return out;
  }
  if (localCarX <= SUBWAY_CAR_PITCH - halfBlend) {
    return evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 2, out);
  }
  if (localCarX < SUBWAY_CAR_PITCH + halfBlend) {
    const t = THREE.MathUtils.smoothstep(
      localCarX,
      SUBWAY_CAR_PITCH - halfBlend,
      SUBWAY_CAR_PITCH + halfBlend
    );
    evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 2, _rockBlendA);
    evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 3, _rockBlendB);
    out.rollRad = THREE.MathUtils.lerp(_rockBlendA.rollRad, _rockBlendB.rollRad, t);
    out.lateralOffset = THREE.MathUtils.lerp(_rockBlendA.lateralOffset, _rockBlendB.lateralOffset, t);
    return out;
  }
  return evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 3, out);
}

/**
 * Evaluates slightly randomized pendulum rocking roll for a single Yellow Line monorail car (carIdx 0..2).
 */
export function evalMonoCarRock(
  elapsed: number,
  speedNorm: number,
  phaseSeed: number,
  brakeRollRad: number,
  carIdx: number
): number {
  return evalSubwayCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, carIdx, _rockBlendA).rollRad * 0.68;
}

export function evalMonoCarRockAtLocalX(
  elapsed: number,
  speedNorm: number,
  phaseSeed: number,
  brakeRollRad: number,
  localCarX: number
): number {
  const halfBlend = 0.55;
  const g0 = -5.4;
  const g1 = 5.4;
  if (localCarX <= g0 - halfBlend) {
    return evalMonoCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 0);
  }
  if (localCarX < g0 + halfBlend) {
    const t = THREE.MathUtils.smoothstep(localCarX, g0 - halfBlend, g0 + halfBlend);
    return THREE.MathUtils.lerp(
      evalMonoCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 0),
      evalMonoCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 1),
      t
    );
  }
  if (localCarX <= g1 - halfBlend) {
    return evalMonoCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 1);
  }
  if (localCarX < g1 + halfBlend) {
    const t = THREE.MathUtils.smoothstep(localCarX, g1 - halfBlend, g1 + halfBlend);
    return THREE.MathUtils.lerp(
      evalMonoCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 1),
      evalMonoCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 2),
      t
    );
  }
  return evalMonoCarRock(elapsed, speedNorm, phaseSeed, brakeRollRad, 2);
}

const _strapSwingScratch = { rotX: 0, rotZ: 0 };

function hashStrapRand(phaseSeed: number, carIdx: number, strapIdx: number, salt: number): number {
  const s =
    Math.sin(phaseSeed * 12.9898 + carIdx * 78.233 + strapIdx * 45.164 + salt * 37.719) *
    43758.5453;
  return s - Math.floor(s);
}

/**
 * Evaluates physical damped-pendulum counter-sway (rotX) and longitudinal swing (rotZ)
 * for an individual overhead strap hanger relative to its car's rail pivot.
 */
export function evalStrapHangerSwing(
  elapsed: number,
  speedNorm: number,
  phaseSeed: number,
  carIdx: number,
  strapIdx: number,
  localRoll: number,
  localLat: number,
  dirSign: 1 | -1,
  brakeRollRad: number,
  shudderAlong: number,
  shudderPitchRad: number,
  accelNorm: number,
  centrifugalRotX: number,
  rockScale = 1.0,
  out: { rotX: number; rotZ: number } = _strapSwingScratch
): { rotX: number; rotZ: number } {
  if (
    speedNorm <= 0.001 &&
    Math.abs(localRoll) <= 1e-6 &&
    Math.abs(localLat) <= 1e-6 &&
    Math.abs(brakeRollRad) <= 1e-6 &&
    Math.abs(accelNorm) <= 1e-4 &&
    Math.abs(shudderAlong) <= 1e-6 &&
    Math.abs(shudderPitchRad) <= 1e-6 &&
    Math.abs(centrifugalRotX) <= 1e-6
  ) {
    out.rotX = 0;
    out.rotZ = 0;
    return out;
  }

  const amp =
    speedNorm <= 0.001
      ? 0
      : Math.min(1, Math.pow(THREE.MathUtils.clamp(speedNorm, 0, 1), 0.75));
  const baseSign = carIdx % 2 === 0 ? 1 : -1;
  // Match exact per-car rocking frequencies/phases from evalSubwayCarRock
  const rollFreq = 0.88 + hashCarRand(phaseSeed, carIdx, 1) * 0.26;
  const rollPhaseOff = (hashCarRand(phaseSeed, carIdx, 2) - 0.5) * 1.35;
  const rollHarm2Phase = hashCarRand(phaseSeed, carIdx, 3) * Math.PI * 2;
  const rollAmpScale = 0.80 + hashCarRand(phaseSeed, carIdx, 4) * 0.34;
  const swayFreq = 0.86 + hashCarRand(phaseSeed, carIdx, 5) * 0.28;
  const swayPhaseOff = (hashCarRand(phaseSeed, carIdx, 6) - 0.5) * 1.45;
  const swayHarm2Phase = hashCarRand(phaseSeed, carIdx, 7) * Math.PI * 2;
  const swayAmpScale = 0.78 + hashCarRand(phaseSeed, carIdx, 8) * 0.36;
  const brakeScale = 0.82 + hashCarRand(phaseSeed, carIdx, 9) * 0.34;

  // Per-strap physical pendulum lag & liveliness variation (7°–16° phase lag)
  const phaseLag = 0.12 + hashStrapRand(phaseSeed, carIdx, strapIdx, 1) * 0.16;
  const strapAmpMul = 0.85 + hashStrapRand(phaseSeed, carIdx, strapIdx, 2) * 0.33;
  const flutterPhase = hashStrapRand(phaseSeed, carIdx, strapIdx, 3) * Math.PI * 2;
  const flutterFreq = 4.85 + hashStrapRand(phaseSeed, carIdx, strapIdx, 4) * 0.65;

  // Phase-lagged driven pendulum response opposing the car's roll & lateral sway
  const rollLagWave =
    0.64 * Math.sin(elapsed * 2.15 * rollFreq + phaseSeed + rollPhaseOff - phaseLag) +
    0.36 * Math.sin(elapsed * 3.65 * (2 - rollFreq) + rollHarm2Phase - phaseLag * 1.45);
  const swayLagWave =
    0.66 * Math.sin(elapsed * 1.65 * swayFreq + phaseSeed + 0.8 + swayPhaseOff - phaseLag * 0.85) +
    0.34 * Math.sin(elapsed * 2.95 * (2 - swayFreq) + swayHarm2Phase - phaseLag * 1.25);

  const counterSign = -dirSign * baseSign;
  const rollInertial =
    counterSign *
    THREE.MathUtils.clamp(rollLagWave, -1, 1) *
    amp *
    rockScale *
    rollAmpScale *
    strapAmpMul *
    STRAP_ROLL_INERTIAL_RAD;
  const swayInertial =
    counterSign *
    THREE.MathUtils.clamp(swayLagWave, -1, 1) *
    amp *
    rockScale *
    swayAmpScale *
    strapAmpMul *
    STRAP_SWAY_INERTIAL_RAD;
  const latDirect =
    -(localLat / MAX_TRAIN_ROCK_LATERAL_HALF) * STRAP_LAT_DIRECT_RAD * strapAmpMul;
  const freeFlutter =
    Math.sin(elapsed * flutterFreq + flutterPhase) *
    amp *
    rockScale *
    strapAmpMul *
    STRAP_FREE_FLUTTER_RAD;
  const brakeKick =
    counterSign * brakeRollRad * brakeScale * (3.8 + hashStrapRand(phaseSeed, carIdx, strapIdx, 5) * 1.4);

  // -localRoll cancels car roll so rest is plumb with ground; inertial terms pivot visibly against car sway
  out.rotX = THREE.MathUtils.clamp(
    -localRoll + rollInertial + swayInertial + latDirect + freeFlutter + brakeKick + centrifugalRotX,
    -MAX_STRAP_SWING_ROLL_RAD,
    MAX_STRAP_SWING_ROLL_RAD
  );

  // Longitudinal swing: braking (accelNorm < 0) swings straps forward (+rotZ), accelerating swings backward (-rotZ)
  const longFlutter =
    Math.cos(elapsed * (flutterFreq * 0.92) + flutterPhase * 1.3) *
    amp *
    0.012 *
    strapAmpMul;
  out.rotZ = THREE.MathUtils.clamp(
    -accelNorm * STRAP_LONG_ACCEL_RAD * strapAmpMul +
      shudderPitchRad * 11.5 * strapAmpMul +
      shudderAlong * 2.8 * strapAmpMul +
      longFlutter,
    -MAX_STRAP_SWING_PITCH_RAD,
    MAX_STRAP_SWING_PITCH_RAD
  );
  return out;
}

export function getSubwayCarRockSign(localCarX: number): number {
  const halfBlend = 0.55;
  if (localCarX <= -SUBWAY_CAR_PITCH - halfBlend) return 1;
  if (localCarX < -SUBWAY_CAR_PITCH + halfBlend) {
    const t = THREE.MathUtils.smoothstep(
      localCarX,
      -SUBWAY_CAR_PITCH - halfBlend,
      -SUBWAY_CAR_PITCH + halfBlend
    );
    return 1 - 2 * t;
  }
  if (localCarX <= -halfBlend) return -1;
  if (localCarX < halfBlend) {
    const t = THREE.MathUtils.smoothstep(localCarX, -halfBlend, halfBlend);
    return -1 + 2 * t;
  }
  if (localCarX <= SUBWAY_CAR_PITCH - halfBlend) return 1;
  if (localCarX < SUBWAY_CAR_PITCH + halfBlend) {
    const t = THREE.MathUtils.smoothstep(
      localCarX,
      SUBWAY_CAR_PITCH - halfBlend,
      SUBWAY_CAR_PITCH + halfBlend
    );
    return 1 - 2 * t;
  }
  return -1;
}

function createEmptyTrainState(): RideableTrainState {
  return {
    lineType: 'ew',
    lineZ: 0,
    track: 0,
    dirSign: 1,
    trainId: 0,
    worldX: 0,
    worldZ: SUBWAY_TRACK_LOCAL_Z,
    floorY: SUBWAY_TRAIN_FLOOR_WORLD_Y,
    pivotYOffset: -1.02,
    fwdX: 1,
    fwdZ: 0,
    sideX: 0,
    sideZ: 1,
    stationSpacing: STATION_SPACING,
    doorOpen: 0,
    speedNorm: 0,
    accelNorm: 0,
    rollRad: 0,
    lateralOffset: 0,
    phaseSeed: 0,
    brakeRollRad: 0,
    shudderAlong: 0,
    shudderY: 0,
    shudderPitchRad: 0,
    q: 0,
    yaw: 0,
    bankRad: 0,
    lightsOn: true,
    yardUid: -1,
    pitch: 0,
    platformOnlyDoors: true,
  };
}

export interface GreenLoopScheduleParams {
  lineZ: number;
  maxAbsBx: number;
  gMax: number;
  endDir: 1 | -1;
  inTrack: 0 | 1;
  outTrack: 0 | 1;
  phaseIn: number;
  phaseOut: number;
  deltaK: number;
  loopDur: number;
  tOriginDepart: number;
  tOriginArrive: number;
}

const LOCAL_MAX_SPEED = (2 * 70) / (0.32 * LOCAL_RUN_DUR); // 19.886 m/s

export function getGreenLoopScheduleParams(
  lineZ: number,
  endDir: 1 | -1
): GreenLoopScheduleParams | null {
  const lineBz = Math.round(lineZ / GRID_STEP);
  const maxAbsBx = getGreenLineMaxAbsBx(lineBz);
  if (maxAbsBx < 0) return null;
  const gMax = maxAbsBx / 2;
  const lineDir = getLineDirection(lineZ);
  const inTrack: 0 | 1 = lineDir === endDir ? 0 : 1;
  const outTrack: 0 | 1 = inTrack === 0 ? 1 : 0;
  const phaseIn = inTrack === 0 ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
  const phaseOut = outTrack === 0 ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
  const rawBase = phaseOut - phaseIn + (2 * gMax + 0.36) * LOCAL_RUN_DUR;
  const deltaK = Math.ceil((20.0 + rawBase) / LOCAL_HEADWAY);
  const loopDur = deltaK * LOCAL_HEADWAY - rawBase;
  return {
    lineZ,
    maxAbsBx,
    gMax,
    endDir,
    inTrack,
    outTrack,
    phaseIn,
    phaseOut,
    deltaK,
    loopDur,
    tOriginDepart: (gMax + 0.68) * LOCAL_RUN_DUR,
    tOriginArrive: (-gMax + 0.32) * LOCAL_RUN_DUR,
  };
}

const _greenLoopMotionScratch = { s: 0, speedMps: 0, speedNorm: 0, accelNorm: 0 };

export function evalGreenLoopMotion(
  tau: number,
  loopDur: number,
  out = _greenLoopMotionScratch
): { s: number; speedMps: number; speedNorm: number; accelNorm: number } {
  const u = THREE.MathUtils.clamp(tau / loopDur, 0, 1);
  const a = 0.18;
  const invSpan = 1 / (1 - a);
  const vCruise = GREEN_LOOP_TOTAL_LEN / ((1 - a) * loopDur);
  let s: number;
  let v: number;
  let accelNorm = 0;

  if (u < a) {
    const r = u / a;
    const r2 = r * r;
    s = GREEN_LOOP_TOTAL_LEN * a * (r2 * r - 0.5 * r2 * r2) * invSpan;
    v = vCruise * r2 * (3 - 2 * r);
    accelNorm = 0.6 * (6 * r * (1 - r));
  } else if (u <= 1 - a) {
    s = GREEN_LOOP_TOTAL_LEN * (0.5 * a + (u - a)) * invSpan;
    v = vCruise;
  } else {
    const r = (1 - u) / a;
    const r2 = r * r;
    s = GREEN_LOOP_TOTAL_LEN * (1 - a * (r2 * r - 0.5 * r2 * r2) * invSpan);
    v = vCruise * r2 * (3 - 2 * r);
    accelNorm = -0.6 * (6 * r * (1 - r));
  }

  out.s = s;
  out.speedMps = v;
  out.speedNorm = THREE.MathUtils.clamp(v / LOCAL_MAX_SPEED, 0, 1);
  out.accelNorm = accelNorm;
  return out;
}

const _greenLoopRearPt: GreenLoopPoint = { x: 0, z: 0, tx: 1, tz: 0, curvature: 0 };
const _greenLoopFrontPt: GreenLoopPoint = { x: 0, z: 0, tx: 1, tz: 0, curvature: 0 };
const _greenLoopMidPt: GreenLoopPoint = { x: 0, z: 0, tx: 1, tz: 0, curvature: 0 };

export function evalGreenLoopCarPose(
  lineZ: number,
  maxAbsBx: number,
  endDir: 1 | -1,
  fromSouthTrack: boolean,
  sCenter: number,
  carOffsetX: number,
  out: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  }
): MonoCarPose {
  const sCar = sCenter + carOffsetX;
  evalGreenTerminusLoopWorld(
    lineZ,
    maxAbsBx,
    endDir,
    fromSouthTrack,
    sCar - SUBWAY_BOGIE_HALF_BASE,
    _greenLoopRearPt
  );
  evalGreenTerminusLoopWorld(
    lineZ,
    maxAbsBx,
    endDir,
    fromSouthTrack,
    sCar + SUBWAY_BOGIE_HALF_BASE,
    _greenLoopFrontPt
  );
  evalGreenTerminusLoopWorld(lineZ, maxAbsBx, endDir, fromSouthTrack, sCar, _greenLoopMidPt);

  const carX = (_greenLoopRearPt.x + _greenLoopFrontPt.x) * 0.5;
  const carZ = (_greenLoopRearPt.z + _greenLoopFrontPt.z) * 0.5;
  const dx = _greenLoopFrontPt.x - _greenLoopRearPt.x;
  const dz = _greenLoopFrontPt.z - _greenLoopRearPt.z;
  const chordLen = Math.hypot(dx, dz) || 1;
  const fwdX = dx / chordLen;
  const fwdZ = dz / chordLen;

  out.carX = carX;
  out.carZ = carZ;
  out.fwdX = fwdX;
  out.fwdZ = fwdZ;
  out.rightX = -fwdZ;
  out.rightZ = fwdX;
  out.yaw = Math.atan2(-fwdZ, fwdX);
  out.rearBogieX = _greenLoopRearPt.x;
  out.rearBogieZ = _greenLoopRearPt.z;
  out.rearBogieYaw = Math.atan2(-_greenLoopRearPt.tz, _greenLoopRearPt.tx);
  out.frontBogieX = _greenLoopFrontPt.x;
  out.frontBogieZ = _greenLoopFrontPt.z;
  out.frontBogieYaw = Math.atan2(-_greenLoopFrontPt.tz, _greenLoopFrontPt.tx);
  out.curvature = _greenLoopMidPt.curvature;
  return out;
}

const _ewCorridorMotionScratch = {
  worldX: 0,
  speedNorm: 0,
  doorOpen: 0,
  accelNorm: 0,
  shudderAlong: 0,
  shudderY: 0,
  shudderRollRad: 0,
  shudderPitchRad: 0,
};

const _ewDipScratchA = { dipY: 0, slopeX: 0, ceilY: -1.1, inRiverTube: false, distFromPortal: 0 };
const _ewDipScratchB = { dipY: 0, slopeX: 0, ceilY: -1.1, inRiverTube: false, distFromPortal: 0 };

/**
 * Evaluates Green Line mainline motion along a row `lineBz`.
 * Across any river-crossing span between opposite-bank stations, trains run express non-stop
 * (smooth accelerate -> steady cruise straight through the curved under-river tube -> decelerate)
 * while preserving the exact global LOCAL_RUN_DUR arrival/departure schedule at all stations.
 */
function evalGreenLineCorridorMotion(
  lineBz: number,
  dirSign: 1 | -1,
  tOrigin: number,
  phaseSeed: number,
  out = _ewCorridorMotionScratch
) {
  const span = getGreenRiverTunnelSpanAtBz(lineBz);
  if (span) {
    const gStart = dirSign > 0 ? span.westStationBx * 0.5 : -span.eastStationBx * 0.5;
    const gEnd = dirSign > 0 ? span.eastStationBx * 0.5 : -span.westStationBx * 0.5;
    const tDepart = (gStart + 0.68) * LOCAL_RUN_DUR;
    const tArrive = (gEnd + 0.32) * LOCAL_RUN_DUR;
    if (tOrigin > tDepart && tOrigin < tArrive) {
      const dur = tArrive - tDepart;
      const totalDist = (gEnd - gStart) * STATION_SPACING;
      const p = (tOrigin - tDepart) / dur;
      const a = 0.2;
      const invSpan = 1 / (1 - a);
      const vCruise = totalDist / ((1 - a) * dur);
      let along: number;
      let v: number;
      let accelNorm = 0;

      if (p < a) {
        const r = p / a;
        const r2 = r * r;
        along = totalDist * a * (r2 * r - 0.5 * r2 * r2) * invSpan;
        v = vCruise * r2 * (3 - 2 * r);
        accelNorm = 0.7 * (6 * r * (1 - r));
      } else if (p <= 1 - a) {
        along = totalDist * (0.5 * a + (p - a)) * invSpan;
        v = vCruise;
      } else {
        const r = (1 - p) / a;
        const r2 = r * r;
        along = totalDist * (1 - a * (r2 * r - 0.5 * r2 * r2) * invSpan);
        v = vCruise * r2 * (3 - 2 * r);
        accelNorm = -0.7 * (6 * r * (1 - r));
      }

      out.worldX = (gStart * STATION_SPACING + along) * dirSign;
      out.speedNorm = THREE.MathUtils.clamp(v / LOCAL_MAX_SPEED, 0, 1);
      out.doorOpen = 0;
      out.accelNorm = accelNorm;
      out.shudderAlong = 0;
      out.shudderY = 0;
      out.shudderRollRad = 0;
      out.shudderPitchRad = 0;
      return out;
    }
  }

  const g = Math.floor(tOrigin / LOCAL_RUN_DUR);
  const u = (tOrigin - g * LOCAL_RUN_DUR) / LOCAL_RUN_DUR;
  const { s, speedNorm, doorOpen } = evalLocalSAndSpeed(u);
  const accelNorm = evalBrakeStopAccelNorm(u, 0.32, 0.68, LOCAL_RUN_DUR);
  const shudder = evalTrainBrakeShudder(u, 0.32, LOCAL_RUN_DUR, phaseSeed);

  out.worldX = (g * STATION_SPACING + s) * dirSign;
  out.speedNorm = speedNorm;
  out.doorOpen = doorOpen;
  out.accelNorm = accelNorm;
  out.shudderAlong = shudder.along;
  out.shudderY = shudder.y;
  out.shudderRollRad = shudder.rollRad;
  out.shudderPitchRad = shudder.pitchRad;
  return out;
}

export function evalLocalTrainById(
  lineZ: number,
  track: 0 | 1,
  trainId: number,
  elapsed: number,
  out: RideableTrainState = createEmptyTrainState()
): RideableTrainState {
  const lineDir = getLineDirection(lineZ);
  const dirSign: 1 | -1 = track === 0 ? lineDir : (lineDir === 1 ? -1 : 1);
  const phaseOffset = track === 0 ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
  const seedPhase = getLineSeedPhase(lineZ);
  const tOrigin = elapsed + seedPhase + phaseOffset - trainId * LOCAL_HEADWAY;
  const phaseSeed = getTrainRockPhaseSeed('ew', lineZ, track, trainId);

  const loopParams = getGreenLoopScheduleParams(lineZ, dirSign);
  if (loopParams && tOrigin > loopParams.tOriginDepart) {
    const tau = tOrigin - loopParams.tOriginDepart;
    if (tau < loopParams.loopDur) {
      const motion = evalGreenLoopMotion(tau, loopParams.loopDur, _greenLoopMotionScratch);
      evalGreenTerminusLoopWorld(
        lineZ,
        loopParams.maxAbsBx,
        dirSign,
        track === 1,
        motion.s,
        _greenLoopMidPt
      );
      const rock = evalTrainRocking(elapsed, motion.speedNorm, phaseSeed, 0);
      out.lineType = 'ew';
      out.lineZ = lineZ;
      out.track = track;
      out.dirSign = dirSign;
      out.trainId = trainId;
      out.worldX = _greenLoopMidPt.x;
      out.worldZ = _greenLoopMidPt.z;
      out.floorY = SUBWAY_TRAIN_FLOOR_WORLD_Y;
      out.pivotYOffset = -1.02;
      out.fwdX = _greenLoopMidPt.tx;
      out.fwdZ = _greenLoopMidPt.tz;
      out.sideX = -_greenLoopMidPt.tz;
      out.sideZ = _greenLoopMidPt.tx;
      out.stationSpacing = STATION_SPACING;
      out.doorOpen = 0;
      out.speedNorm = motion.speedNorm;
      out.accelNorm = motion.accelNorm;
      out.rollRad = rock.rollRad;
      out.lateralOffset = rock.lateralOffset;
      out.phaseSeed = phaseSeed;
      out.brakeRollRad = 0;
      out.shudderAlong = 0;
      out.shudderY = 0;
      out.shudderPitchRad = 0;
      out.q = motion.s;
      out.yaw = Math.atan2(-_greenLoopMidPt.tz, _greenLoopMidPt.tx);
      return out;
    }
  }

  const ewBz = Math.round(lineZ / GRID_STEP);
  const motion = evalGreenLineCorridorMotion(ewBz, dirSign, tOrigin, phaseSeed, _ewCorridorMotionScratch);
  const rock = evalTrainRocking(elapsed, motion.speedNorm, phaseSeed, motion.shudderRollRad);
  const dip = evalGreenRiverTunnelDip(motion.worldX, ewBz, _ewDipScratchA);

  out.lineType = 'ew';
  out.lineZ = lineZ;
  out.track = track;
  out.dirSign = dirSign;
  out.trainId = trainId;
  out.worldX = motion.worldX;
  out.worldZ = lineZ + (track === 0 ? SUBWAY_TRACK_LOCAL_Z : SUBWAY_SOUTH_TRACK_LOCAL_Z);
  out.floorY = SUBWAY_TRAIN_FLOOR_WORLD_Y + dip.dipY;
  out.pivotYOffset = -1.02;
  out.fwdX = 1;
  out.fwdZ = 0;
  out.sideX = 0;
  out.sideZ = 1;
  out.stationSpacing = STATION_SPACING;
  const ewBx = Math.round(out.worldX / GRID_STEP);
  out.doorOpen = isRiverBlock(ewBx, ewBz) ? 0 : motion.doorOpen;
  out.speedNorm = motion.speedNorm;
  out.accelNorm = motion.accelNorm;
  out.rollRad = rock.rollRad;
  out.lateralOffset = rock.lateralOffset;
  out.phaseSeed = phaseSeed;
  out.brakeRollRad = motion.shudderRollRad;
  out.shudderAlong = motion.shudderAlong;
  out.shudderY = motion.shudderY;
  out.shudderPitchRad = motion.shudderPitchRad;
  out.q = undefined;
  out.yaw = dirSign > 0 ? 0 : Math.PI;
  return out;
}

export function evalRedCarPoseOnTrack(
  qCenter: number,
  carOffsetX: number,
  out: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  }
): MonoCarPose {
  const qCar = qCenter + carOffsetX;
  evalRedTrackPoint(qCar - SUBWAY_BOGIE_HALF_BASE, _redRearBogiePt);
  evalRedTrackPoint(qCar + SUBWAY_BOGIE_HALF_BASE, _redFrontBogiePt);
  evalRedTrackPoint(qCar, _redMidBogiePt);

  const carX = (_redRearBogiePt.x + _redFrontBogiePt.x) * 0.5;
  const carZ = (_redRearBogiePt.z + _redFrontBogiePt.z) * 0.5;
  const dx = _redFrontBogiePt.x - _redRearBogiePt.x;
  const dz = _redFrontBogiePt.z - _redRearBogiePt.z;
  const chordLen = Math.hypot(dx, dz) || 1;
  const fwdX = dx / chordLen;
  const fwdZ = dz / chordLen;

  out.carX = carX;
  out.carZ = carZ;
  out.fwdX = fwdX;
  out.fwdZ = fwdZ;
  out.rightX = -fwdZ;
  out.rightZ = fwdX;
  out.yaw = Math.atan2(-fwdZ, fwdX);
  out.rearBogieX = _redRearBogiePt.x;
  out.rearBogieZ = _redRearBogiePt.z;
  out.rearBogieYaw = Math.atan2(-_redRearBogiePt.tz, _redRearBogiePt.tx);
  out.frontBogieX = _redFrontBogiePt.x;
  out.frontBogieZ = _redFrontBogiePt.z;
  out.frontBogieYaw = Math.atan2(-_redFrontBogiePt.tz, _redFrontBogiePt.tx);
  out.curvature = _redMidBogiePt.curvature;
  return out;
}

export function evalDiagTrainById(
  _track: 0 | 1,
  trainId: number,
  elapsed: number,
  out: RideableTrainState = createEmptyTrainState()
): RideableTrainState {
  const normId = ((trainId % RED_TRAIN_COUNT) + RED_TRAIN_COUNT) % RED_TRAIN_COUNT;
  const tRaw = elapsed + RED_PHASE_OFFSET - normId * RED_CLOSED_HEADWAY;
  const t =
    ((((tRaw + RED_T_YARD_MID) % RED_CYCLE_DUR) + RED_CYCLE_DUR) % RED_CYCLE_DUR) - RED_T_YARD_MID;
  const phaseSeed = getTrainRockPhaseSeed('diag', 0, 0, normId);

  let q = 0;
  let speedNorm = 0;
  let doorOpen = 0;
  let accelNorm = 0;
  let shudder = _shudderZeroScratch;

  if (Math.abs(t) > RED_T_DEPART_LAST) {
    // Traversing NW 45° curved climbing tunnel, single portal on (-30,-29), yard leads,
    // 180° surface turnaround balloon loop on (-33,-29), and returning through the same tunnel
    const tau =
      t > 0 ? t - RED_T_DEPART_LAST : RED_YARD_ROUNDTRIP_DUR + (t + RED_T_DEPART_LAST);
    const rampT = RED_YARD_RAMP_T;
    const vCruise = RED_YARD_CRUISE_SPEED;
    let sYard: number;
    let vMps: number;
    if (tau < rampT) {
      sYard = (0.5 * vCruise * tau * tau) / rampT;
      vMps = vCruise * (tau / rampT);
      accelNorm = 0.55;
    } else if (tau > RED_YARD_ROUNDTRIP_DUR - rampT) {
      const rem = Math.max(0, RED_YARD_ROUNDTRIP_DUR - tau);
      sYard = RED_YARD_ROUNDTRIP_DIST - (0.5 * vCruise * rem * rem) / rampT;
      vMps = vCruise * (rem / rampT);
      accelNorm = -0.55;
      if (rem <= 1.35) {
        shudder = evalTrainBrakeShudder(
          0.34 - rem / DIAG_RUN_DUR,
          0.34,
          DIAG_RUN_DUR,
          phaseSeed
        );
      }
    } else {
      sYard = vCruise * (tau - 0.5 * rampT);
      vMps = vCruise;
      accelNorm = 0;
    }
    q = RED_LAST_STATION_Q + sYard;
    speedNorm = THREE.MathUtils.clamp(vMps / RED_MAX_SPEED, 0, 1);
    doorOpen = 0;
  } else if (t >= RED_LOOP_HALF_TIME) {
    const tau = t - RED_LOOP_HALF_TIME;
    const shifted = tau + 0.5 * DIAG_RUN_DUR;
    const g = Math.min(RED_LINE_MAX_STATION_IDX, Math.floor(shifted / DIAG_RUN_DUR));
    const u = THREE.MathUtils.clamp((shifted - g * DIAG_RUN_DUR) / DIAG_RUN_DUR, 0, 1);
    const res = evalScheduleAtPhase(u, DIAG_HALF_SPAN);
    q = RED_UNION_Q + g * DIAG_STATION_SPACING + res.s;
    speedNorm = res.speedNorm;
    doorOpen = res.doorOpen;
    accelNorm = evalBrakeStopAccelNorm(u, 0.34, 0.66, DIAG_RUN_DUR);
    shudder = evalTrainBrakeShudder(u, 0.34, DIAG_RUN_DUR, phaseSeed);
  } else if (t <= -RED_LOOP_HALF_TIME) {
    const tau = -RED_LOOP_HALF_TIME - t;
    const shifted = tau + 0.5 * DIAG_RUN_DUR;
    const g = Math.min(RED_LINE_MAX_STATION_IDX, Math.floor(shifted / DIAG_RUN_DUR));
    const tCenter = -RED_LOOP_HALF_TIME - g * DIAG_RUN_DUR;
    const uFwd = THREE.MathUtils.clamp(0.5 + (t - tCenter) / DIAG_RUN_DUR, 0, 1);
    const res = evalScheduleAtPhase(uFwd, DIAG_HALF_SPAN);
    q = -RED_UNION_Q - g * DIAG_STATION_SPACING + res.s;
    speedNorm = res.speedNorm;
    doorOpen = res.doorOpen;
    accelNorm = evalBrakeStopAccelNorm(uFwd, 0.34, 0.66, DIAG_RUN_DUR);
    shudder = evalTrainBrakeShudder(uFwd, 0.34, DIAG_RUN_DUR, phaseSeed);
  } else {
    const loopRes = evalLoopMotion(RED_LOOP_PROFILE, t, RED_MAX_SPEED);
    q = loopRes.q;
    speedNorm = loopRes.speedNorm;
    accelNorm = loopRes.accelNorm;
    if (Math.abs(t) >= RED_LOOP_PROFILE.moveHalf) {
      const uDoor =
        t < 0
          ? 0.5 + (t + RED_LOOP_HALF_TIME) / DIAG_RUN_DUR
          : 0.5 + (t - RED_LOOP_HALF_TIME) / DIAG_RUN_DUR;
      doorOpen = evalDoorWithBounce(uDoor, 0.355, 0.393, 0.016, 0.594, 0.640, 0.016);
    }

    const uShud = (t - RED_LOOP_PROFILE.moveHalf) / DIAG_RUN_DUR + 0.34;
    shudder = evalTrainBrakeShudder(uShud, 0.34, DIAG_RUN_DUR, phaseSeed);
  }

  const qEff = wrapRedTrackQ(q + shudder.along);
  evalRedTrackPoint(qEff, _redTrackPtScratch);
  const rock = evalTrainRocking(elapsed, speedNorm, phaseSeed, shudder.rollRad);

  out.lineType = 'diag';
  out.lineZ = 0;
  out.track = qEff >= 0 && qEff <= RED_YARD_LOOP_MID_Q ? 0 : 1;
  out.dirSign = 1;
  out.trainId = normId;
  out.worldX = _redTrackPtScratch.x;
  out.worldZ = _redTrackPtScratch.z;
  out.floorY = evalRedTrackFloorY(qEff);
  out.pivotYOffset = -1.02;
  out.fwdX = _redTrackPtScratch.tx;
  out.fwdZ = _redTrackPtScratch.tz;
  out.sideX = -_redTrackPtScratch.tz;
  out.sideZ = _redTrackPtScratch.tx;
  out.stationSpacing = DIAG_STATION_SPACING;
  const diagBx = Math.round(out.worldX / GRID_STEP);
  const diagBz = Math.round(out.worldZ / GRID_STEP);
  out.doorOpen = isRiverBlock(diagBx, diagBz) ? 0 : doorOpen;
  out.speedNorm = speedNorm;
  out.accelNorm = accelNorm;
  out.rollRad = rock.rollRad;
  out.lateralOffset = rock.lateralOffset;
  out.phaseSeed = phaseSeed;
  out.brakeRollRad = shudder.rollRad;
  out.shudderAlong = shudder.along;
  out.shudderY = shudder.y;
  out.shudderPitchRad = shudder.pitchRad;
  out.q = qEff;
  out.yaw = Math.atan2(-_redTrackPtScratch.tz, _redTrackPtScratch.tx);
  out.bankRad = 0;
  return out;
}

const _blueRearBogiePt: BlueTrackPoint = { x: 0, z: 0, tx: -1, tz: 0, nx: 0, nz: -1, curvature: 0 };
const _blueFrontBogiePt: BlueTrackPoint = { x: 0, z: 0, tx: -1, tz: 0, nx: 0, nz: -1, curvature: 0 };
const _blueMidBogiePt: BlueTrackPoint = { x: 0, z: 0, tx: -1, tz: 0, nx: 0, nz: -1, curvature: 0 };
const _blueTrackPtScratch: BlueTrackPoint = { x: 0, z: 0, tx: -1, tz: 0, nx: 0, nz: -1, curvature: 0 };
const _blueEvalScratch: BlueTrainEvalState = {
  track: 0,
  trainId: 0,
  q: 0,
  speedMps: 0,
  speedNorm: 0,
  doorOpen: 0,
  atStationIdx: -1,
  atUnion: false,
  nextStationName: 'Union Station',
};

export function evalBlueCarPoseOnTrack(
  track: 0 | 1,
  qCenter: number,
  carOffsetX: number,
  out: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  }
): MonoCarPose {
  const qCar = qCenter + carOffsetX;
  evalBlueTrackPoint(track, qCar - SUBWAY_BOGIE_HALF_BASE, _blueRearBogiePt);
  evalBlueTrackPoint(track, qCar + SUBWAY_BOGIE_HALF_BASE, _blueFrontBogiePt);
  evalBlueTrackPoint(track, qCar, _blueMidBogiePt);

  const carX = (_blueRearBogiePt.x + _blueFrontBogiePt.x) * 0.5;
  const carZ = (_blueRearBogiePt.z + _blueFrontBogiePt.z) * 0.5;
  const dx = _blueFrontBogiePt.x - _blueRearBogiePt.x;
  const dz = _blueFrontBogiePt.z - _blueRearBogiePt.z;
  const chordLen = Math.hypot(dx, dz) || 1;
  const fwdX = dx / chordLen;
  const fwdZ = dz / chordLen;

  out.carX = carX;
  out.carZ = carZ;
  out.fwdX = fwdX;
  out.fwdZ = fwdZ;
  out.rightX = -fwdZ;
  out.rightZ = fwdX;
  out.yaw = Math.atan2(-fwdZ, fwdX);
  out.rearBogieX = _blueRearBogiePt.x;
  out.rearBogieZ = _blueRearBogiePt.z;
  out.rearBogieYaw = Math.atan2(-_blueRearBogiePt.tz, _blueRearBogiePt.tx);
  out.frontBogieX = _blueFrontBogiePt.x;
  out.frontBogieZ = _blueFrontBogiePt.z;
  out.frontBogieYaw = Math.atan2(-_blueFrontBogiePt.tz, _blueFrontBogiePt.tx);
  out.curvature = _blueMidBogiePt.curvature;
  return out;
}

export function evalBlueRideableTrainById(
  track: 0 | 1,
  trainId: number,
  elapsed: number,
  out: RideableTrainState = createEmptyTrainState()
): RideableTrainState {
  const normId = ((trainId % BLUE_TRAINS_PER_TRACK) + BLUE_TRAINS_PER_TRACK) % BLUE_TRAINS_PER_TRACK;
  const ev = evalBlueTrainById(track, normId, elapsed, _blueEvalScratch);
  evalBlueTrackPoint(track, ev.q, _blueTrackPtScratch);
  const phaseSeed = getTrainRockPhaseSeed('blue', 0, track, normId);
  const rock = evalTrainRocking(elapsed, ev.speedNorm, phaseSeed, 0);

  let openDoorSide: 'minus' | 'plus' | 'both' | undefined = undefined;
  if (ev.atStationIdx >= 0 && ev.atStationIdx < BLUE_LINE_STATIONS.length) {
    const stStyle = BLUE_LINE_STATIONS[ev.atStationIdx].platformStyle;
    openDoorSide = stStyle === 'curved_vault' ? 'both' : stStyle === 'island' ? 'plus' : 'minus';
  }

  out.lineType = 'blue';
  out.lineZ = 0;
  out.track = track;
  out.dirSign = 1;
  out.trainId = normId;
  out.worldX = _blueTrackPtScratch.x;
  out.worldZ = _blueTrackPtScratch.z;
  out.floorY = BLUE_FLOOR_Y;
  out.pivotYOffset = -1.02;
  out.fwdX = _blueTrackPtScratch.tx;
  out.fwdZ = _blueTrackPtScratch.tz;
  out.sideX = -_blueTrackPtScratch.tz;
  out.sideZ = _blueTrackPtScratch.tx;
  out.stationSpacing = 450;
  out.doorOpen = ev.doorOpen;
  out.speedNorm = ev.speedNorm;
  out.accelNorm = 0;
  out.rollRad = rock.rollRad;
  out.lateralOffset = rock.lateralOffset;
  out.phaseSeed = phaseSeed;
  out.brakeRollRad = 0;
  out.shudderAlong = 0;
  out.shudderY = 0;
  out.shudderPitchRad = 0;
  out.q = ev.q;
  out.yaw = Math.atan2(-_blueTrackPtScratch.tz, _blueTrackPtScratch.tx);
  out.bankRad = 0;
  out.openDoorSide = openDoorSide;
  out.atStationIdx = ev.atStationIdx;
  return out;
}

const MONO_BANK_HALF_LOOP = MONO_LOOP_LEN * 0.5;
const MONO_BANK_HALF_ARC2 = MONO_LOOP_ARC2_LEN * 0.5;
const MONO_BANK_K_FILLET = 1 / MONO_LOOP_FILLET_R;
const MONO_BANK_K_LOOP = -1 / MONO_LOOP_RADIUS;
const MONO_BANK_LEAD = MONO_BOGIE_HALF_BASE;
const MONO_BANK_TRANSITION_LEN = 40.0;
const MONO_BANK_GAIN = 0.0095;
const MONO_BANK_MAX_RAD = 0.075;

function evalJerkSmoothStep(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const u2 = u * u;
  return u2 * u2 * (35 + u * (-84 + u * (70 - 20 * u)));
}

const MONO_DETOUR_BANK_OFFSETS = [-9.0, -6.0, -3.0, 0.0, 3.0, 6.0, 9.0] as const;
const MONO_DETOUR_BANK_WEIGHTS = [0.06, 0.14, 0.20, 0.20, 0.20, 0.14, 0.06] as const;

function evalMonoSmoothBank(qVal: number, speedMps: number, seed?: number): number {
  if (speedMps <= 0.1) return 0;

  if (Math.abs(qVal) < MONO_BANK_HALF_LOOP + MONO_BANK_TRANSITION_LEN + MONO_BANK_LEAD) {
    if (
      qVal <= -MONO_BANK_HALF_LOOP - MONO_BANK_LEAD ||
      qVal >= MONO_BANK_HALF_LOOP - MONO_BANK_LEAD + MONO_BANK_TRANSITION_LEN
    ) {
      return 0;
    }
    const invSpan = 1 / MONO_BANK_TRANSITION_LEN;
    const s0 = evalJerkSmoothStep((qVal - (-MONO_BANK_HALF_LOOP - MONO_BANK_LEAD)) * invSpan);
    const s1 = evalJerkSmoothStep((qVal - (-MONO_BANK_HALF_ARC2 - MONO_BANK_LEAD)) * invSpan);
    const s2 = evalJerkSmoothStep((qVal - (MONO_BANK_HALF_ARC2 - MONO_BANK_LEAD)) * invSpan);
    const s3 = evalJerkSmoothStep((qVal - (MONO_BANK_HALF_LOOP - MONO_BANK_LEAD)) * invSpan);
    const kSmooth =
      MONO_BANK_K_FILLET * s0 +
      (MONO_BANK_K_LOOP - MONO_BANK_K_FILLET) * s1 +
      (MONO_BANK_K_FILLET - MONO_BANK_K_LOOP) * s2 -
      MONO_BANK_K_FILLET * s3;
    const rawBank = -kSmooth * speedMps * speedMps * MONO_BANK_GAIN;
    return MONO_BANK_MAX_RAD * Math.tanh(rawBank / MONO_BANK_MAX_RAD);
  }

  const qNorthJoin = getMonoNorthLoopStartQ(seed);
  const fullCycle = 2 * qNorthJoin + MONO_NORTH_LOOP_LEN;
  let qNorm = qVal;
  if (qNorm >= qNorthJoin + MONO_NORTH_LOOP_LEN || qNorm < -qNorthJoin) {
    qNorm = ((((qNorm + qNorthJoin) % fullCycle) + fullCycle) % fullCycle) - qNorthJoin;
  }

  if (
    qNorm >= qNorthJoin - 16.0 ||
    qNorm <= -qNorthJoin + 16.0 ||
    isQNearMonoDetour(Math.abs(qNorm), 12.0, seed)
  ) {
    let kSmooth = 0;
    for (let i = 0; i < MONO_DETOUR_BANK_OFFSETS.length; i++) {
      const pt = evalMonoTrackPoint(
        qNorm + MONO_DETOUR_BANK_OFFSETS[i],
        _bankTrackPtScratch,
        seed
      );
      kSmooth += pt.curvature * MONO_DETOUR_BANK_WEIGHTS[i];
    }
    const rawBank = -kSmooth * speedMps * speedMps * MONO_BANK_GAIN;
    return MONO_BANK_MAX_RAD * Math.tanh(rawBank / MONO_BANK_MAX_RAD);
  }

  return 0;
}

export function evalMonoCarBank(qVal: number, speedNorm: number, seed?: number): number {
  return evalMonoSmoothBank(qVal, speedNorm * MONO_MAX_SPEED, seed);
}

interface MonoLegProfile {
  qStart: number;
  qEnd: number;
  length: number;
  ds: number;
  moveDur: number;
  tArr: Float64Array;
  vArr: Float64Array;
}

interface MonoScheduleLayout {
  seed: number;
  stationTimes: number[];
  legs: Array<MonoLegProfile | null>;
}

const monoScheduleCache = new Map<number, MonoScheduleLayout>();
const _vSmoothScratch = new Float64Array(MONO_LEG_SAMPLES + 1);
const _legMotionScratch = { s: 0, v: 0, a: 0 };

function buildHotelLegProfile(
  qStart: number,
  qEnd: number,
  detours: readonly MonoDetourInterval[]
): MonoLegProfile {
  const N = MONO_LEG_SAMPLES;
  const length = qEnd - qStart;
  const ds = length / N;
  const vArr = new Float64Array(N + 1);
  vArr[0] = 0;
  vArr[N] = 0;

  for (let i = 1; i < N; i++) {
    const qAbs = qStart + i * ds;
    let limit = MONO_HOTEL_STRAIGHT_MAX_SPEED;
    for (let j = 0; j < detours.length; j++) {
      const d = detours[j];
      if (
        qAbs >= d.qStart - MONO_HOTEL_DETOUR_PAD &&
        qAbs <= d.qEnd + MONO_HOTEL_DETOUR_PAD
      ) {
        limit = Math.min(limit, MONO_HOTEL_DETOUR_SPEED);
      }
      const dMid = 0.5 * (d.qStart + d.qEnd);
      if (Math.abs(qAbs - dMid) <= MONO_HOTEL_CORNER_HALF_SPAN) {
        limit = Math.min(limit, MONO_HOTEL_CORNER_SPEED);
      }
    }
    vArr[i] = limit;
  }

  const twoADs = 2 * MONO_HOTEL_MAX_ACCEL * ds;
  for (let i = 1; i < N; i++) {
    vArr[i] = Math.min(vArr[i], Math.sqrt(vArr[i - 1] * vArr[i - 1] + twoADs));
  }
  for (let i = N - 1; i >= 1; i--) {
    vArr[i] = Math.min(vArr[i], Math.sqrt(vArr[i + 1] * vArr[i + 1] + twoADs));
  }

  for (let pass = 0; pass < 6; pass++) {
    _vSmoothScratch.set(vArr);
    for (let i = 3; i <= N - 3; i++) {
      _vSmoothScratch[i] = 0.25 * vArr[i - 1] + 0.5 * vArr[i] + 0.25 * vArr[i + 1];
    }
    for (let i = 3; i <= N - 3; i++) {
      vArr[i] = _vSmoothScratch[i];
    }
  }

  const tArr = new Float64Array(N + 1);
  tArr[0] = 0;
  for (let i = 0; i < N; i++) {
    const vSum = vArr[i] + vArr[i + 1];
    tArr[i + 1] = tArr[i] + (vSum > 1e-9 ? (2 * ds) / vSum : 0);
  }

  return {
    qStart,
    qEnd,
    length,
    ds,
    moveDur: tArr[N],
    tArr,
    vArr,
  };
}

function evalMonoLegProfile(
  profile: MonoLegProfile,
  tau: number,
  out: { s: number; v: number; a: number }
): { s: number; v: number; a: number } {
  if (tau <= 0) {
    out.s = 0;
    out.v = 0;
    out.a = 0;
    return out;
  }
  if (tau >= profile.moveDur) {
    out.s = profile.length;
    out.v = 0;
    out.a = 0;
    return out;
  }

  const tArr = profile.tArr;
  const vArr = profile.vArr;
  const n = MONO_LEG_SAMPLES;
  let lo = 0;
  let hi = n - 1;
  let i = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (tArr[mid] <= tau) {
      i = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const dt = tArr[i + 1] - tArr[i];
  const f = tau - tArr[i];
  const v0 = vArr[i];
  const v1 = vArr[i + 1];
  const a = dt > 1e-9 ? (v1 - v0) / dt : 0;
  out.s = i * profile.ds + v0 * f + 0.5 * a * f * f;
  out.v = v0 + a * f;
  out.a = a;
  return out;
}

function getMonoScheduleLayout(seed: number): MonoScheduleLayout {
  let layout = monoScheduleCache.get(seed);
  if (!layout) {
    if (monoScheduleCache.size >= 8) {
      const oldestKey = monoScheduleCache.keys().next().value;
      if (oldestKey !== undefined) monoScheduleCache.delete(oldestKey);
    }
    layout = {
      seed,
      stationTimes: [MONO_LOOP_HALF_TIME],
      legs: [],
    };
    monoScheduleCache.set(seed, layout);
  }
  return layout;
}

function extendMonoScheduleOneLeg(layout: MonoScheduleLayout): void {
  const g = layout.legs.length;
  const detours = getMonoDetoursInLeg(g, layout.seed);
  if (detours.length === 0) {
    layout.legs.push(null);
    layout.stationTimes.push(layout.stationTimes[g] + MONO_RUN_DUR);
  } else {
    const qStart = getMonoStationQ(g, layout.seed);
    const qEnd = getMonoStationQ(g + 1, layout.seed);
    const prof = buildHotelLegProfile(qStart, qEnd, detours);
    layout.legs.push(prof);
    layout.stationTimes.push(layout.stationTimes[g] + prof.moveDur + 2 * MONO_DWELL_HALF);
  }
}

function ensureMonoScheduleToStation(
  layout: MonoScheduleLayout,
  targetStation: number
): MonoScheduleLayout {
  const safeTarget = Math.max(0, targetStation);
  while (layout.stationTimes.length <= safeTarget) {
    extendMonoScheduleOneLeg(layout);
  }
  return layout;
}

export function getMonoStationTime(
  stationIdx: number,
  seed: number = getActiveMonoTrackSeed()
): number {
  const safeIdx = Math.max(0, stationIdx);
  const layout = ensureMonoScheduleToStation(getMonoScheduleLayout(seed), safeIdx);
  return layout.stationTimes[safeIdx];
}

export function getMonoTimeAtU(
  uWorld: number,
  seed: number = getActiveMonoTrackSeed()
): number {
  if (uWorld <= 0) return MONO_LOOP_HALF_TIME;
  const g = Math.floor(uWorld / MONO_STATION_SPACING);
  const frac = (uWorld - g * MONO_STATION_SPACING) / MONO_STATION_SPACING;
  const layout = ensureMonoScheduleToStation(getMonoScheduleLayout(seed), g + 1);
  return THREE.MathUtils.lerp(layout.stationTimes[g], layout.stationTimes[g + 1], frac);
}

export interface MonoFleetInfo {
  tNorthApex: number;
  cycleDur: number;
  trainCount: number;
  headway: number;
}

export function getMonoNorthApexTime(seed?: number): number {
  const effSeed = seed ?? getActiveMonoTrackSeed();
  const maxStationIdx = MONO_NORTH_MAX_STATION_BX / 4; // 7 at (28, -28)
  const layout = ensureMonoScheduleToStation(getMonoScheduleLayout(effSeed), maxStationIdx);
  const tDepartLast = layout.stationTimes[maxStationIdx] + MONO_DWELL_HALF;
  const qLast = getMonoStationQ(maxStationIdx, effSeed);
  const qNorthJoin = getMonoNorthLoopStartQ(effSeed);
  const halfDist = qNorthJoin + MONO_NORTH_LOOP_LEN * 0.5 - qLast;
  const halfDur = Math.max(8.0, halfDist / 10.5);
  return tDepartLast + halfDur;
}

export function getMonoFleetInfo(seed?: number): MonoFleetInfo {
  const tNorthApex = getMonoNorthApexTime(seed);
  const cycleDur = 2 * tNorthApex;
  const trainCount = Math.max(1, Math.round(cycleDur / MONO_HEADWAY));
  const headway = cycleDur / trainCount;
  return { tNorthApex, cycleDur, trainCount, headway };
}

export function evalMonoTrainById(
  _track: 0 | 1,
  trainId: number,
  elapsed: number,
  out: RideableTrainState = createEmptyTrainState(),
  seed?: number
): RideableTrainState {
  const effSeed = seed ?? getActiveMonoTrackSeed();
  const maxStationIdx = MONO_NORTH_MAX_STATION_BX / 4; // 7 at (28, -28)
  const fleet = getMonoFleetInfo(effSeed);
  const normId = ((trainId % fleet.trainCount) + fleet.trainCount) % fleet.trainCount;
  const tRaw = elapsed + MONO_PHASE_OFFSET - normId * fleet.headway;
  const t =
    ((((tRaw + fleet.tNorthApex) % fleet.cycleDur) + fleet.cycleDur) % fleet.cycleDur) -
    fleet.tNorthApex;
  const phaseSeed = getTrainRockPhaseSeed('mono', 0, 0, normId);

  let q = 0;
  let speedNorm = 0;
  let doorOpen = 0;
  let accelNorm = 0;
  let shudder = _shudderZeroScratch;

  const qNorthJoin = getMonoNorthLoopStartQ(effSeed);
  const qNorthApex = qNorthJoin + MONO_NORTH_LOOP_LEN * 0.5;
  const fullCycle = 2 * qNorthJoin + MONO_NORTH_LOOP_LEN;

  if (Math.abs(t) >= MONO_LOOP_HALF_TIME) {
    const isOutbound = t >= 0;
    const absT = Math.abs(t);
    const layout = ensureMonoScheduleToStation(getMonoScheduleLayout(effSeed), maxStationIdx);
    const stTimes = layout.stationTimes;
    const tDepartLast = stTimes[maxStationIdx] + MONO_DWELL_HALF;
    if (absT > tDepartLast) {
      // Traversing the elevated NE country-boundary turnaround loop on block (29, -29)
      const qLast = getMonoStationQ(maxStationIdx, effSeed);
      const halfDist = qNorthApex - qLast;
      const halfDur = Math.max(8.0, halfDist / 10.5);
      const uRaw = THREE.MathUtils.clamp((absT - tDepartLast) / halfDur, 0, 1);
      // Smooth acceleration leaving station 7 into steady curve cruise across the north apex,
      // and exact symmetric deceleration arriving back into station 7 on Track 1.
      const rampFrac = 0.35;
      const effSpan = 1 - rampFrac * 0.5;
      const sNorm =
        uRaw < rampFrac
          ? (uRaw * uRaw) / (2 * rampFrac * effSpan)
          : (uRaw - rampFrac * 0.5) / effSpan;
      q = isOutbound
        ? THREE.MathUtils.lerp(qLast, qNorthApex, sNorm)
        : qNorthApex + THREE.MathUtils.lerp(halfDist, 0, sNorm);
      const vCruise = halfDist / (halfDur * effSpan);
      const vMps = uRaw < rampFrac ? vCruise * (uRaw / rampFrac) : vCruise;
      speedNorm = THREE.MathUtils.clamp(vMps / MONO_MAX_SPEED, 0, 1);
      doorOpen = 0;
      if (uRaw < rampFrac) {
        accelNorm = isOutbound ? 0.55 : -0.55;
      } else {
        accelNorm = 0;
      }
      if (!isOutbound) {
        const remToStop = absT - tDepartLast;
        if (remToStop <= 1.35) {
          shudder = evalTrainBrakeShudder(
            0.34 - remToStop / MONO_RUN_DUR,
            0.34,
            MONO_RUN_DUR,
            phaseSeed
          );
        }
      }
    } else {
      let lo = 0;
      let hi = Math.min(stTimes.length - 2, maxStationIdx);
      let g = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (stTimes[mid] <= absT) {
          g = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      const tDepart = stTimes[g] + MONO_DWELL_HALF;
      const tArrive = stTimes[g + 1] - MONO_DWELL_HALF;
      if (absT <= tDepart || absT >= tArrive) {
        const dwellG = absT <= tDepart ? g : g + 1;
        const tCenter = isOutbound ? stTimes[dwellG] : -stTimes[dwellG];
        const uDwell = THREE.MathUtils.clamp(0.5 + (t - tCenter) / MONO_RUN_DUR, 0, 1);
        q = (isOutbound ? 1 : -1) * getMonoStationQ(dwellG, effSeed);
        speedNorm = 0;
        doorOpen = evalDoorWithBounce(uDwell, 0.355, 0.393, 0.016, 0.594, 0.640, 0.016);
        accelNorm = evalBrakeStopAccelNorm(uDwell, 0.34, 0.66, MONO_RUN_DUR);
        shudder = evalTrainBrakeShudder(uDwell, 0.34, MONO_RUN_DUR, phaseSeed);
      } else {
        const tauOut = absT - tDepart;
        const legProf = layout.legs[g];
        if (legProf === null) {
          const moveDur = 0.68 * MONO_RUN_DUR;
          const halfMove = 0.34 * MONO_RUN_DUR;
          let u: number;
          let stQ: number;
          if (isOutbound) {
            if (tauOut < halfMove) {
              u = 0.66 + tauOut / MONO_RUN_DUR;
              stQ = getMonoStationQ(g, effSeed);
            } else {
              u = (tauOut - halfMove) / MONO_RUN_DUR;
              stQ = getMonoStationQ(g + 1, effSeed);
            }
            const res = evalScheduleAtPhase(u, MONO_HALF_SPAN);
            q = stQ + res.s;
            speedNorm = res.speedNorm;
            doorOpen = res.doorOpen;
          } else {
            const tauIn = moveDur - tauOut;
            if (tauIn < halfMove) {
              u = 0.66 + tauIn / MONO_RUN_DUR;
              stQ = getMonoStationQ(g + 1, effSeed);
            } else {
              u = (tauIn - halfMove) / MONO_RUN_DUR;
              stQ = getMonoStationQ(g, effSeed);
            }
            const res = evalScheduleAtPhase(u, MONO_HALF_SPAN);
            q = -stQ + res.s;
            speedNorm = res.speedNorm;
            doorOpen = res.doorOpen;
          }
          accelNorm = evalBrakeStopAccelNorm(u, 0.34, 0.66, MONO_RUN_DUR);
          shudder = evalTrainBrakeShudder(u, 0.34, MONO_RUN_DUR, phaseSeed);
        } else {
          evalMonoLegProfile(legProf, tauOut, _legMotionScratch);
          q = isOutbound
            ? legProf.qStart + _legMotionScratch.s
            : -(legProf.qStart + _legMotionScratch.s);
          speedNorm = _legMotionScratch.v / MONO_MAX_SPEED;
          doorOpen = 0;
          accelNorm = THREE.MathUtils.clamp(
            (isOutbound ? _legMotionScratch.a : -_legMotionScratch.a) / 2.64,
            -1,
            1
          );
          const remToStop = isOutbound ? legProf.moveDur - tauOut : tauOut;
          if (remToStop <= 1.35) {
            shudder = evalTrainBrakeShudder(
              0.34 - remToStop / MONO_RUN_DUR,
              0.34,
              MONO_RUN_DUR,
              phaseSeed
            );
          }
        }
      }
    }
  } else {
    const loopRes = evalLoopMotion(MONO_LOOP_PROFILE, t, MONO_MAX_SPEED);
    q = loopRes.q;
    speedNorm = loopRes.speedNorm;
    accelNorm = loopRes.accelNorm;
    if (Math.abs(t) >= MONO_LOOP_PROFILE.moveHalf) {
      const uDoor =
        t < 0
          ? 0.5 + (t + MONO_LOOP_HALF_TIME) / MONO_RUN_DUR
          : 0.5 + (t - MONO_LOOP_HALF_TIME) / MONO_RUN_DUR;
      doorOpen = evalDoorWithBounce(uDoor, 0.355, 0.393, 0.016, 0.594, 0.640, 0.016);
    }

    const uShud = (t - MONO_LOOP_PROFILE.moveHalf) / MONO_RUN_DUR + 0.34;
    shudder = evalTrainBrakeShudder(uShud, 0.34, MONO_RUN_DUR, phaseSeed);
  }

  let qEff = q + shudder.along;
  if (qEff >= qNorthJoin + MONO_NORTH_LOOP_LEN || qEff < -qNorthJoin) {
    qEff = ((((qEff + qNorthJoin) % fullCycle) + fullCycle) % fullCycle) - qNorthJoin;
  }
  evalMonoTrackPoint(qEff, _trackPtScratch, seed);
  const rock = evalTrainRocking(elapsed, speedNorm, phaseSeed, shudder.rollRad);
  const speedMps = speedNorm * MONO_MAX_SPEED;
  const bankRad = evalMonoSmoothBank(qEff, speedMps, seed);

  out.lineType = 'mono';
  out.lineZ = 0;
  out.track = qEff >= 0 && qEff <= qNorthApex ? 0 : 1;
  out.dirSign = 1;
  out.trainId = normId;
  out.worldX = _trackPtScratch.x;
  out.worldZ = _trackPtScratch.z;
  out.floorY = MONO_FLOOR_Y;
  out.pivotYOffset = MONO_RAIL_Y - MONO_FLOOR_Y;
  out.fwdX = _trackPtScratch.tx;
  out.fwdZ = _trackPtScratch.tz;
  out.sideX = -_trackPtScratch.tz;
  out.sideZ = _trackPtScratch.tx;
  out.stationSpacing = MONO_STATION_SPACING;
  out.doorOpen = doorOpen;
  out.speedNorm = speedNorm;
  out.accelNorm = accelNorm;
  out.rollRad = rock.rollRad * 0.68;
  out.lateralOffset = 0;
  out.phaseSeed = phaseSeed;
  out.brakeRollRad = shudder.rollRad;
  out.shudderAlong = shudder.along;
  out.shudderY = shudder.y;
  out.shudderPitchRad = shudder.pitchRad;
  out.q = qEff;
  out.yaw = Math.atan2(-_trackPtScratch.tz, _trackPtScratch.tx);
  out.bankRad = bankRad;
  return out;
}

function createRouteSignMaterial(variant: 'green' | 'red' | 'blue'): {
  mat: THREE.MeshLambertMaterial;
  tex: THREE.CanvasTexture;
} {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = variant === 'red' ? '#24090d' : variant === 'blue' ? '#081529' : '#090b0e';
  ctx.fillRect(0, 0, 256, 64);

  ctx.strokeStyle = variant === 'red' || variant === 'blue' ? '#d4a254' : '#9e7d3b';
  ctx.lineWidth = 4;
  ctx.strokeRect(3, 3, 250, 58);

  ctx.fillStyle = variant === 'red' ? '#a6212c' : variant === 'blue' ? '#1a5fd0' : '#1f7a4c';
  ctx.beginPath();
  ctx.arc(38, 32, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff3cf';
  ctx.font = '700 22px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(variant === 'red' ? '1' : variant === 'blue' ? 'B' : '7', 38, 33);

  ctx.fillStyle = variant === 'red' ? '#ffe5b4' : variant === 'blue' ? '#dceeff' : '#ffdf9a';
  ctx.font = '700 19px Georgia, serif';
  ctx.fillText(
    variant === 'red' ? '45° RED EXPRESS' : variant === 'blue' ? 'BLUE LOOP EXPRESS' : 'IRT · LOCAL',
    152,
    33
  );

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshLambertMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: new THREE.Color(
      variant === 'red' ? 0xffc6a0 : variant === 'blue' ? 0x9ecaff : 0xffdfa3
    ),
    emissiveIntensity: 1.5,
  });
  return { mat, tex };
}

export interface BakedTrainPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
}

export function bakeStaticInstancedParts(
  insts: THREE.InstancedMesh[],
  regGeoFn: <T extends THREE.BufferGeometry>(g: T) => T,
  keepInstanceX?: (x: number) => boolean,
  shiftX = 0
): BakedTrainPart[] {
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const instMat = new THREE.Matrix4();

  for (let m = 0; m < insts.length; m++) {
    const inst = insts[m];
    const mat = Array.isArray(inst.material) ? inst.material[0] : inst.material;
    if (!mat) continue;
    let list = buckets.get(mat);
    if (!list) {
      list = [];
      buckets.set(mat, list);
    }
    const src = inst.geometry;
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, instMat);
      if (keepInstanceX && !keepInstanceX(instMat.elements[12])) continue;
      if (shiftX !== 0) instMat.elements[12] += shiftX;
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
      g.applyMatrix4(instMat);
      list.push(g);
    }
  }

  const parts: BakedTrainPart[] = [];
  for (const [mat, geos] of buckets.entries()) {
    if (geos.length === 0) continue;
    let finalGeo: THREE.BufferGeometry;
    if (geos.length === 1) {
      finalGeo = regGeoFn(geos[0]);
    } else {
      const merged = mergeGeometries(geos, false);
      for (let i = 0; i < geos.length; i++) {
        geos[i].dispose();
      }
      if (!merged) continue;
      finalGeo = regGeoFn(merged);
    }
    finalGeo.computeBoundingBox();
    finalGeo.computeBoundingSphere();
    parts.push({ geo: finalGeo, mat });
  }
  return parts;
}

export interface TrainPrototype {
  evenStaticParts: BakedTrainPart[];
  oddStaticParts: BakedTrainPart[];
  gangwayStaticParts: BakedTrainPart[];
  bogieStaticParts: BakedTrainPart[];
  carTailParts: BakedTrainPart[];
  carMidParts: BakedTrainPart[];
  carLeadParts: BakedTrainPart[];
  litCarTailParts?: BakedTrainPart[];
  litCarMidParts?: BakedTrainPart[];
  litCarLeadParts?: BakedTrainPart[];
  strapDropGeo: THREE.BufferGeometry;
  strapHandleGeo: THREE.BufferGeometry;
  strapDropMat: THREE.Material;
  strapHandleMat: THREE.Material;
  strapPivotY: number;
  bogieSingleParts?: BakedTrainPart[];
  gangwaySingleParts?: BakedTrainPart[];
  carDoorLocalXs: number[];
  carBeamOriginLocalX: number;
  doorLeafGeo: THREE.BufferGeometry;
  doorLeafGlassGeo: THREE.BufferGeometry;
  beamGeo: THREE.BufferGeometry;
  doorMat: THREE.Material;
  glassMat: THREE.Material;
  beamMat: THREE.Material;
  evenDoorLocalXs: number[];
  oddDoorLocalXs: number[];
  beamOriginLocalX: number;
  beamOriginY?: number;
  beamParentParity?: 'even' | 'odd';
}

export interface TrainCommonMaterials {
  glassMat: THREE.MeshBasicMaterial;
  creamInteriorMat: THREE.MeshLambertMaterial;
  rattanSeatMat: THREE.MeshLambertMaterial;
  trainWoodMat: THREE.MeshLambertMaterial;
  trainIronMat: THREE.MeshLambertMaterial;
  trainRoofMat: THREE.MeshLambertMaterial;
  trainBrassMat: THREE.MeshLambertMaterial;
  wheelSteelMat: THREE.MeshLambertMaterial;
  bellowsMat: THREE.MeshLambertMaterial;
  headlampMat: THREE.MeshBasicMaterial;
  tailLampMat: THREE.MeshBasicMaterial;
}

export function createTrainCommonMaterials(sharedMats: THREE.Material[]): TrainCommonMaterials {
  // Ultra-clear front-side glass (80% more transparent; shared by side, cab, and hollow door windows)
  const glassMat = new THREE.MeshBasicMaterial({
    color: 0x9ac0d8,
    transparent: true,
    opacity: 0.044,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  // Shared Lambert materials avoid MeshPhysicalMaterial clearcoat, bumpMap screen-space derivatives, GGX specular, and surface distance-fade shaders
  const creamInteriorMat = new THREE.MeshLambertMaterial({ color: 0xd9cfb8 });
  const rattanSeatMat = new THREE.MeshLambertMaterial({ color: 0x8f6b3a });
  const trainWoodMat = new THREE.MeshLambertMaterial({ color: 0x5c3621 });
  const trainIronMat = new THREE.MeshLambertMaterial({ color: 0x2c2726 });
  const trainRoofMat = new THREE.MeshLambertMaterial({ color: 0x3a3d42 });
  const trainBrassMat = new THREE.MeshLambertMaterial({ color: 0xb88e46 });
  const wheelSteelMat = new THREE.MeshLambertMaterial({ color: 0xa4aeb9 });
  const bellowsMat = new THREE.MeshLambertMaterial({ color: 0x1a1d21 });
  const headlampMat = new THREE.MeshBasicMaterial({ color: 0xfff0c4 });
  const tailLampMat = new THREE.MeshBasicMaterial({ color: 0xe03224 });

  sharedMats.push(
    glassMat,
    creamInteriorMat,
    rattanSeatMat,
    trainWoodMat,
    trainIronMat,
    trainRoofMat,
    trainBrassMat,
    wheelSteelMat,
    bellowsMat,
    headlampMat,
    tailLampMat
  );
  return {
    glassMat,
    creamInteriorMat,
    rattanSeatMat,
    trainWoodMat,
    trainIronMat,
    trainRoofMat,
    trainBrassMat,
    wheelSteelMat,
    bellowsMat,
    headlampMat,
    tailLampMat,
  };
}

function createTrainPrototype(
  mats: MaterialLibrary,
  commonMats: TrainCommonMaterials,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[],
  sharedTexs: THREE.Texture[],
  variant: 'green' | 'red' | 'blue',
  options?: { articulated?: boolean; toggleableLights?: boolean }
): TrainPrototype {
  const toggleableLights = Boolean(options?.toggleableLights);
  const articulated = Boolean(options?.articulated) || variant === 'red' || variant === 'blue';
  const carLen = SUBWAY_CAR_LEN;
  const carGap = SUBWAY_CAR_GAP;
  const carOffsets = SUBWAY_CAR_OFFSETS;
  const carCount = carOffsets.length;
  const bodyMat =
    variant === 'red'
      ? mats.subwayTrainBodyRed
      : variant === 'blue'
        ? mats.subwayTrainBodyBlue
        : mats.subwayTrainBody;

  const reg = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const tmpGeos: THREE.BufferGeometry[] = [];
  const tmpReg = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };

  const {
    glassMat,
    creamInteriorMat,
    rattanSeatMat,
    trainWoodMat,
    trainIronMat,
    trainRoofMat,
    trainBrassMat,
    wheelSteelMat,
    headlampMat,
    tailLampMat,
  } = commonMats;

  const doorMat = new THREE.MeshLambertMaterial({
    color: variant === 'red' ? 0x6b171f : variant === 'blue' ? 0x163663 : 0x202731,
  });
  const { mat: routeSignMat, tex: routeSignTex } = createRouteSignMaterial(variant);
  sharedMats.push(doorMat, routeSignMat);
  sharedTexs.push(routeSignTex);

  // 1. Hollow Floor Deck (top flush at localY = +1.02 => world y = -6.00) & Undercarriage
  const floorGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.14, 0.10, 2.74));
  const aisleRunnerGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.18, 0.03, 1.24));
  const chassisGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.08, 0.44, 2.60));
  const skirtSillGeo = tmpReg(new THREE.BoxGeometry(carLen + 0.04, 0.14, 2.82));
  const tankGeo = tmpReg(new THREE.CylinderGeometry(0.21, 0.21, 1.45, 10));
  tankGeo.rotateZ(Math.PI / 2);
  const underBoxGeo = tmpReg(new THREE.BoxGeometry(1.6, 0.34, 1.15));

  // Bogie trucks & wheelsets
  const bogieSideGeo = tmpReg(new THREE.BoxGeometry(2.18, 0.28, 0.16));
  const bogieBolsterGeo = tmpReg(new THREE.BoxGeometry(0.56, 0.32, 2.16));
  const springGeo = tmpReg(new THREE.CylinderGeometry(0.11, 0.11, 0.26, 8));
  const wheelTreadGeo = tmpReg(new THREE.CylinderGeometry(0.36, 0.36, 0.13, 14));
  wheelTreadGeo.rotateX(Math.PI / 2);
  const wheelFlangeGeo = tmpReg(new THREE.CylinderGeometry(0.41, 0.41, 0.03, 14));
  wheelFlangeGeo.rotateX(Math.PI / 2);
  const axleGeo = tmpReg(new THREE.CylinderGeometry(0.08, 0.08, 1.65, 8));
  axleGeo.rotateX(Math.PI / 2);
  const shoeBeamGeo = tmpReg(new THREE.BoxGeometry(1.4, 0.08, 0.22));

  // 2. Side Wall Piers between Doorways (leaving 3 clean 1.32m doorway openings down to floor 1.02)
  const lowerLongGeo = tmpReg(new THREE.BoxGeometry(1.73, 0.50, 0.10)); // Bays 1 & 2 (center)
  const lowerEndGeo = tmpReg(new THREE.BoxGeometry(1.48, 0.50, 0.10));  // Bays 0 & 3 (ends)
  const beltBayLongGeo = tmpReg(new THREE.BoxGeometry(1.73, 0.08, 0.11));
  const beltBayEndGeo = tmpReg(new THREE.BoxGeometry(1.48, 0.08, 0.11));

  // Window belt pillars & mullions (y = 1.52..3.16, h = 1.64)
  const cornerPostGeo = tmpReg(new THREE.BoxGeometry(0.40, 1.64, 0.10));
  const wideJambGeo = tmpReg(new THREE.BoxGeometry(0.16, 1.64, 0.10));
  const narrowMullionGeo = tmpReg(new THREE.BoxGeometry(0.13, 1.64, 0.10));
  const sideWinGlassGeo = tmpReg(new THREE.BoxGeometry(0.66, 1.56, 0.014));

  // Upper side header & raised sloped clerestory roof (+33% taller cabin/roof profile)
  const upperHeaderGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.12, 0.24, 0.10));
  const eaveTrimGeo = tmpReg(new THREE.BoxGeometry(carLen + 0.04, 0.09, 0.14));
  const eaveSlopeGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.16, 0.10, 0.70));
  const monitorWallGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.14, 0.38, 0.08));
  const roofDeckGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.10, 0.12, 1.76));
  const roofLinerGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.18, 0.04, 1.62));

  // Interior Details: Benches, Grab Poles, Strap Hangers, Dome Lamps
  const benchEndSeatGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.44, 0.42));
  const benchMidSeatGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.44, 0.42));
  const benchEndBackGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.50, 0.08));
  const benchMidBackGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.50, 0.08));
  const poleGeo = tmpReg(new THREE.CylinderGeometry(0.025, 0.025, 2.62, 8));
  const strapRailGeo = tmpReg(new THREE.CylinderGeometry(0.018, 0.018, carLen - 0.65, 8));
  strapRailGeo.rotateZ(Math.PI / 2);
  const strapDropGeo = reg(new THREE.CylinderGeometry(0.014, 0.014, 0.32, 6));
  strapDropGeo.translate(0, -0.16, 0);
  const strapHandleGeo = reg(new THREE.TorusGeometry(0.055, 0.013, 6, 12));
  strapHandleGeo.rotateY(Math.PI / 2);
  strapHandleGeo.translate(0, -0.36, 0);
  const ceilingDomeGeo = tmpReg(new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55));
  ceilingDomeGeo.rotateX(Math.PI);
  const domeBulbGeo = toggleableLights ? tmpReg(new THREE.SphereGeometry(0.11, 8, 6)) : null;
  const interiorGlowGeo = toggleableLights
    ? tmpReg(new THREE.BoxGeometry(8.6, 0.035, 0.24))
    : null;
  const darkLensGeo = toggleableLights ? tmpReg(new THREE.SphereGeometry(0.145, 8, 8)) : null;
  const darkSignGeo = toggleableLights ? tmpReg(new THREE.BoxGeometry(0.03, 0.32, 1.18)) : null;

  // End bulkhead corner panels & cab wall pieces (trimmed cleanly at y = 3.18 below endHeaderGeo)
  const endCornerGeo = tmpReg(new THREE.BoxGeometry(0.10, 2.16, 0.74));
  const endHeaderGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.24, 2.74));
  const endMonitorHeaderGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.64, 1.72));
  const cabLowerCenterGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.66, 1.24));
  const cabUpperCenterGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.24, 1.24));
  const cabMullionGeo = tmpReg(new THREE.BoxGeometry(0.10, 1.26, 0.30));
  const cabWinGlassGeo = tmpReg(new THREE.BoxGeometry(0.014, 1.26, 0.64));
  const consoleGeo = tmpReg(new THREE.BoxGeometry(0.42, 0.94, 0.52));

  // Hollow Walk-Through Inter-Car Gangway Sleeve (open 1.24m center tunnel!)
  const gangFloorGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.16, 0.08, 1.48));
  const gangWallGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.16, 2.18, 0.08));
  const gangRoofGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.16, 0.12, 1.56));

  // Animated 2-leaf sliding door: hollow 4-piece frame (0.65×2.26 centered at y=2.15) with true open 0.34×1.38 window cutout at dy=+0.23
  const doorBotPart = new THREE.BoxGeometry(0.65, 0.67, 0.04);
  doorBotPart.translate(0, -0.795, 0);
  const doorTopPart = new THREE.BoxGeometry(0.65, 0.21, 0.04);
  doorTopPart.translate(0, 1.025, 0);
  const doorLeftPart = new THREE.BoxGeometry(0.155, 1.38, 0.04);
  doorLeftPart.translate(-0.2475, 0.23, 0);
  const doorRightPart = new THREE.BoxGeometry(0.155, 1.38, 0.04);
  doorRightPart.translate(0.2475, 0.23, 0);
  const mergedDoorLeaf = mergeGeometries([doorBotPart, doorTopPart, doorLeftPart, doorRightPart], false);
  doorBotPart.dispose();
  doorTopPart.dispose();
  doorLeftPart.dispose();
  doorRightPart.dispose();
  const doorLeafGeo = reg(mergedDoorLeaf ?? new THREE.BoxGeometry(0.65, 2.26, 0.04));
  const doorLeafGlassGeo = reg(new THREE.BoxGeometry(0.34, 1.38, 0.014));

  // Exterior Front/Rear Cab Hardware & Headlight Beam
  const antiClimberGeo = tmpReg(new THREE.BoxGeometry(0.18, 0.22, 2.45));
  const couplerGeo = tmpReg(new THREE.BoxGeometry(0.55, 0.2, 0.36));
  const grabRailGeo = tmpReg(new THREE.CylinderGeometry(0.022, 0.022, 1.80, 6));
  const signGeo = tmpReg(new THREE.PlaneGeometry(1.16, 0.3));
  const lampHousingGeo = tmpReg(new THREE.CylinderGeometry(0.17, 0.2, 0.22, 10));
  lampHousingGeo.rotateZ(Math.PI / 2);
  const lampLensGeo = tmpReg(new THREE.SphereGeometry(0.15, 8, 8));
  const beamGeo = reg(new THREE.CylinderGeometry(0.32, 5.2, 28, 16, 1, true));
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(14, 0, 0);

  // Build static InstancedMeshes to bake down into material-bucketed meshes
  const floorInst = new THREE.InstancedMesh(floorGeo, trainWoodMat, carCount);
  const runnerInst = new THREE.InstancedMesh(aisleRunnerGeo, trainRoofMat, carCount);
  const chassisInst = new THREE.InstancedMesh(chassisGeo, trainIronMat, carCount);
  const skirtSillInst = new THREE.InstancedMesh(skirtSillGeo, trainBrassMat, carCount);
  const underBoxInst = new THREE.InstancedMesh(underBoxGeo, trainIronMat, carCount * 2);
  const tankInst = new THREE.InstancedMesh(tankGeo, trainRoofMat, carCount * 2);

  const bogieCount = carCount * 2;
  const bogieSideInst = new THREE.InstancedMesh(bogieSideGeo, trainIronMat, bogieCount * 2);
  const bogieBolsterInst = new THREE.InstancedMesh(bogieBolsterGeo, trainIronMat, bogieCount);
  const springInst = new THREE.InstancedMesh(springGeo, trainBrassMat, bogieCount * 4);
  const shoeInst = new THREE.InstancedMesh(shoeBeamGeo, trainWoodMat, bogieCount * 2);
  const axleCount = bogieCount * 2;
  const axleInst = new THREE.InstancedMesh(axleGeo, trainIronMat, axleCount);
  const wheelTreadInst = new THREE.InstancedMesh(wheelTreadGeo, wheelSteelMat, axleCount * 2);
  const wheelFlangeInst = new THREE.InstancedMesh(wheelFlangeGeo, trainIronMat, axleCount * 2);

  // Wall piers: 4 bays x 2 sides x 4 cars
  const lowerLongInst = new THREE.InstancedMesh(lowerLongGeo, bodyMat, carCount * 4);
  const lowerEndInst = new THREE.InstancedMesh(lowerEndGeo, bodyMat, carCount * 4);
  const beltLongInst = new THREE.InstancedMesh(beltBayLongGeo, trainBrassMat, carCount * 4);
  const beltEndInst = new THREE.InstancedMesh(beltBayEndGeo, trainBrassMat, carCount * 4);

  // Window belt pillars & panes: per car side: 4 corner posts, 4 wide jambs, 2 mullions, 6 windows -> x2 sides x4 cars
  const cornerPostInst = new THREE.InstancedMesh(cornerPostGeo, bodyMat, carCount * 8);
  const wideJambInst = new THREE.InstancedMesh(wideJambGeo, bodyMat, carCount * 8);
  const mullionInst = new THREE.InstancedMesh(narrowMullionGeo, bodyMat, carCount * 4);
  const sideWinGlassInst = new THREE.InstancedMesh(sideWinGlassGeo, glassMat, carCount * 12);

  // Roof & upper headers
  const upperHeaderInst = new THREE.InstancedMesh(upperHeaderGeo, bodyMat, carCount * 2);
  const eaveTrimInst = new THREE.InstancedMesh(eaveTrimGeo, trainBrassMat, carCount * 2);
  const eaveSlopeInst = new THREE.InstancedMesh(eaveSlopeGeo, creamInteriorMat, carCount * 2);
  const monitorWallInst = new THREE.InstancedMesh(monitorWallGeo, creamInteriorMat, carCount * 2);
  const roofDeckInst = new THREE.InstancedMesh(roofDeckGeo, trainRoofMat, carCount);
  const roofLinerInst = new THREE.InstancedMesh(roofLinerGeo, creamInteriorMat, carCount);

  // Interior furniture & lights
  const benchEndSeatInst = new THREE.InstancedMesh(benchEndSeatGeo, rattanSeatMat, carCount * 4);
  const benchMidSeatInst = new THREE.InstancedMesh(benchMidSeatGeo, rattanSeatMat, carCount * 4);
  const benchEndBackInst = new THREE.InstancedMesh(benchEndBackGeo, trainWoodMat, carCount * 4);
  const benchMidBackInst = new THREE.InstancedMesh(benchMidBackGeo, trainWoodMat, carCount * 4);
  const poleInst = new THREE.InstancedMesh(poleGeo, trainBrassMat, carCount * 12);
  const strapRailInst = new THREE.InstancedMesh(strapRailGeo, trainBrassMat, carCount * 2);
  const domeInst = new THREE.InstancedMesh(ceilingDomeGeo, trainRoofMat, carCount * 4);
  const domeBulbInst = domeBulbGeo
    ? new THREE.InstancedMesh(domeBulbGeo, headlampMat, carCount * 4)
    : null;
  const interiorGlowInst = interiorGlowGeo
    ? new THREE.InstancedMesh(interiorGlowGeo, headlampMat, carCount)
    : null;

  // End bulkheads & gangways
  const endCornerInst = new THREE.InstancedMesh(endCornerGeo, bodyMat, carCount * 4);
  const endHeaderInst = new THREE.InstancedMesh(endHeaderGeo, bodyMat, carCount * 2);
  const endMonitorHeaderInst = new THREE.InstancedMesh(endMonitorHeaderGeo, bodyMat, carCount * 2);
  const cabLowerInst = new THREE.InstancedMesh(cabLowerCenterGeo, bodyMat, 2);
  const cabUpperInst = new THREE.InstancedMesh(cabUpperCenterGeo, bodyMat, 2);
  const cabMullionInst = new THREE.InstancedMesh(cabMullionGeo, bodyMat, 4);
  const cabWinGlassInst = new THREE.InstancedMesh(cabWinGlassGeo, glassMat, 2);
  const consoleInst = new THREE.InstancedMesh(consoleGeo, trainIronMat, 2);

  const gangFloorInst = new THREE.InstancedMesh(gangFloorGeo, trainRoofMat, carCount - 1);
  const gangWallInst = new THREE.InstancedMesh(gangWallGeo, trainIronMat, (carCount - 1) * 2);
  const gangRoofInst = new THREE.InstancedMesh(gangRoofGeo, trainIronMat, carCount - 1);

  // Cab exterior noses
  const antiClimberInst = new THREE.InstancedMesh(antiClimberGeo, trainIronMat, 2);
  const couplerInst = new THREE.InstancedMesh(couplerGeo, trainIronMat, 2);
  const grabRailInst = new THREE.InstancedMesh(grabRailGeo, trainBrassMat, 8);
  const signInst = new THREE.InstancedMesh(signGeo, routeSignMat, 2);
  const lampHousingInst = new THREE.InstancedMesh(lampHousingGeo, trainBrassMat, 5);
  const headlampInst = new THREE.InstancedMesh(lampLensGeo, headlampMat, 3);
  const tailLampInst = new THREE.InstancedMesh(lampLensGeo, tailLampMat, 2);
  const darkLensBackInst = darkLensGeo
    ? new THREE.InstancedMesh(darkLensGeo, trainRoofMat, 5)
    : null;
  const darkSignBackInst = darkSignGeo
    ? new THREE.InstancedMesh(darkSignGeo, trainIronMat, 2)
    : null;

  let underIdx = 0;
  let tankIdx = 0;
  let bogieSideIdx = 0;
  let bogieBolsterIdx = 0;
  let springIdx = 0;
  let shoeIdx = 0;
  let axleIdx = 0;
  let wheelIdx = 0;

  let lowerLongIdx = 0;
  let lowerEndIdx = 0;
  let cornerPostIdx = 0;
  let wideJambIdx = 0;
  let mullionIdx = 0;
  let sideWinIdx = 0;
  let upperIdx = 0;

  let benchEndIdx = 0;
  let benchMidIdx = 0;
  let poleIdx = 0;
  let strapRailIdx = 0;
  let domeIdx = 0;
  let endCornerIdx = 0;
  let endHeaderIdx = 0;
  let gangWallIdx = 0;
  const evenDoorLocalXs: number[] = [];
  const oddDoorLocalXs: number[] = [];

  for (let cIdx = 0; cIdx < carOffsets.length; cIdx++) {
    const cx = carOffsets[cIdx];
    _dummy.scale.set(1, 1, 1);
    _dummy.rotation.set(0, 0, 0);

    // Floor & underbody
    _dummy.position.set(cx, 0.97, 0);
    _dummy.updateMatrix();
    floorInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, 1.025, 0);
    _dummy.updateMatrix();
    runnerInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, 0.70, 0);
    _dummy.updateMatrix();
    chassisInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, 0.56, 0);
    _dummy.updateMatrix();
    skirtSillInst.setMatrixAt(cIdx, _dummy.matrix);

    for (const side of [-1, 1]) {
      _dummy.position.set(cx - 0.9, 0.42, side * 0.68);
      _dummy.updateMatrix();
      underBoxInst.setMatrixAt(underIdx++, _dummy.matrix);

      _dummy.position.set(cx + 0.95, 0.39, side * 0.65);
      _dummy.updateMatrix();
      tankInst.setMatrixAt(tankIdx++, _dummy.matrix);
    }

    // Bogies & wheels
    for (const bx of [-3.65, 3.65]) {
      _dummy.position.set(cx + bx, 0.42, 0);
      _dummy.updateMatrix();
      bogieBolsterInst.setMatrixAt(bogieBolsterIdx++, _dummy.matrix);

      for (const side of [-1, 1]) {
        _dummy.position.set(cx + bx, 0.4, side * 1.08);
        _dummy.updateMatrix();
        bogieSideInst.setMatrixAt(bogieSideIdx++, _dummy.matrix);

        for (const sx of [-0.26, 0.26]) {
          _dummy.position.set(cx + bx + sx, 0.48, side * 1.08);
          _dummy.updateMatrix();
          springInst.setMatrixAt(springIdx++, _dummy.matrix);
        }

        _dummy.position.set(cx + bx, 0.24, side * 1.24);
        _dummy.updateMatrix();
        shoeInst.setMatrixAt(shoeIdx++, _dummy.matrix);
      }

      for (const wx of [-0.72, 0.72]) {
        _dummy.position.set(cx + bx + wx, 0.36, 0);
        _dummy.updateMatrix();
        axleInst.setMatrixAt(axleIdx++, _dummy.matrix);

        for (const side of [-1, 1]) {
          _dummy.position.set(cx + bx + wx, 0.36, side * 0.78);
          _dummy.updateMatrix();
          wheelTreadInst.setMatrixAt(wheelIdx, _dummy.matrix);

          _dummy.position.set(cx + bx + wx, 0.36, side * 0.71);
          _dummy.updateMatrix();
          wheelFlangeInst.setMatrixAt(wheelIdx, _dummy.matrix);
          wheelIdx++;
        }
      }
    }

    // Side walls, window mullions, glazing, benches & roof
    for (const side of [-1, 1]) {
      const wallZ = side * 1.38;

      // End lower bays & benches: cx ± 4.45
      for (const bx of [-4.45, 4.45]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, 1.27, wallZ);
        _dummy.updateMatrix();
        lowerEndInst.setMatrixAt(lowerEndIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.49, side * 1.395);
        _dummy.updateMatrix();
        beltEndInst.setMatrixAt(lowerEndIdx++, _dummy.matrix);

        // Interior rattan bench
        _dummy.position.set(cx + bx, 1.24, side * 1.09);
        _dummy.updateMatrix();
        benchEndSeatInst.setMatrixAt(benchEndIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.71, side * 1.27);
        _dummy.updateMatrix();
        benchEndBackInst.setMatrixAt(benchEndIdx++, _dummy.matrix);
      }

      // Center lower bays & benches: cx ± 1.525
      for (const bx of [-1.525, 1.525]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, 1.27, wallZ);
        _dummy.updateMatrix();
        lowerLongInst.setMatrixAt(lowerLongIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.49, side * 1.395);
        _dummy.updateMatrix();
        beltLongInst.setMatrixAt(lowerLongIdx++, _dummy.matrix);

        _dummy.position.set(cx + bx, 1.24, side * 1.09);
        _dummy.updateMatrix();
        benchMidSeatInst.setMatrixAt(benchMidIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.71, side * 1.27);
        _dummy.updateMatrix();
        benchMidBackInst.setMatrixAt(benchMidIdx++, _dummy.matrix);
      }

      // Window belt pillars & panes
      for (const px of [-4.99, -3.91, 3.91, 4.99]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34, wallZ);
        _dummy.updateMatrix();
        cornerPostInst.setMatrixAt(cornerPostIdx++, _dummy.matrix);
      }
      for (const px of [-2.31, -0.74, 0.74, 2.31]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34, wallZ);
        _dummy.updateMatrix();
        wideJambInst.setMatrixAt(wideJambIdx++, _dummy.matrix);
      }
      for (const px of [-1.525, 1.525]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34, wallZ);
        _dummy.updateMatrix();
        mullionInst.setMatrixAt(mullionIdx++, _dummy.matrix);
      }
      for (const wx of [-4.45, -1.91, -1.14, 1.14, 1.91, 4.45]) {
        _dummy.rotation.set(0, side > 0 ? 0 : Math.PI, 0);
        _dummy.position.set(cx + wx, 2.34, wallZ);
        _dummy.updateMatrix();
        sideWinGlassInst.setMatrixAt(sideWinIdx++, _dummy.matrix);
      }

      // Upper header, sloped roof eaves & clerestory sides
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.28, wallZ);
      _dummy.updateMatrix();
      upperHeaderInst.setMatrixAt(upperIdx, _dummy.matrix);

      _dummy.position.set(cx, 3.40, side * 1.41);
      _dummy.updateMatrix();
      eaveTrimInst.setMatrixAt(upperIdx, _dummy.matrix);

      _dummy.rotation.set(side * 0.54, 0, 0);
      _dummy.position.set(cx, 3.56, side * 1.12);
      _dummy.updateMatrix();
      eaveSlopeInst.setMatrixAt(upperIdx, _dummy.matrix);

      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.89, side * 0.85);
      _dummy.updateMatrix();
      monitorWallInst.setMatrixAt(upperIdx++, _dummy.matrix);

      // Overhead brass strap-hanger rail (dangling straps & handles pivot vertically around y=3.24, z=side*0.66)
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.24, side * 0.66);
      _dummy.updateMatrix();
      strapRailInst.setMatrixAt(strapRailIdx++, _dummy.matrix);
    }

    // Main arched clerestory roof deck & interior cream ceiling liner
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(cx, 4.10, 0);
    _dummy.updateMatrix();
    roofDeckInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, 4.02, 0);
    _dummy.updateMatrix();
    roofLinerInst.setMatrixAt(cIdx, _dummy.matrix);

    // 4 ceiling Edison dome lamps per car
    for (const lx of [-3.3, -1.1, 1.1, 3.3]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx + lx, 4.00, 0);
      _dummy.updateMatrix();
      domeInst.setMatrixAt(domeIdx, _dummy.matrix);
      if (domeBulbInst) {
        _dummy.position.set(cx + lx, 3.95, 0);
        _dummy.updateMatrix();
        domeBulbInst.setMatrixAt(domeIdx, _dummy.matrix);
      }
      domeIdx++;
    }
    if (interiorGlowInst) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.97, 0);
      _dummy.updateMatrix();
      interiorGlowInst.setMatrixAt(cIdx, _dummy.matrix);
    }

    // Brass vertical grab poles flanking the 3 doorways on both sides
    for (const dx of SUBWAY_DOOR_XS) {
      for (const pOff of [-0.72, 0.72]) {
        for (const side of [-1, 1]) {
          _dummy.rotation.set(0, 0, 0);
          _dummy.position.set(cx + dx + pOff, 2.33, side * 0.86);
          _dummy.updateMatrix();
          poleInst.setMatrixAt(poleIdx++, _dummy.matrix);
        }
      }

      const doorBaseX = cx + dx;
      const targetDoorXs = cIdx % 2 === 0 ? evenDoorLocalXs : oddDoorLocalXs;
      for (const leafSign of [-1, 1]) {
        targetDoorXs.push(doorBaseX + leafSign * 0.33);
      }
    }

    // End bulkheads (open 1.24m gangway portal in center, closed side pockets |z| >= 0.62)
    for (const endDir of [-1, 1]) {
      const endX = cx + endDir * (carLen / 2 - 0.06);
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(endX, 3.30, 0);
      _dummy.updateMatrix();
      endHeaderInst.setMatrixAt(endHeaderIdx, _dummy.matrix);

      _dummy.position.set(endX, 3.74, 0);
      _dummy.updateMatrix();
      endMonitorHeaderInst.setMatrixAt(endHeaderIdx++, _dummy.matrix);

      for (const side of [-1, 1]) {
        _dummy.position.set(endX, 2.10, side * 0.99);
        _dummy.updateMatrix();
        endCornerInst.setMatrixAt(endCornerIdx++, _dummy.matrix);
      }
    }

    // Walk-through inter-car bellows tunnel
    if (cIdx < carCount - 1) {
      const gx = cx + carLen / 2 + carGap / 2;
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(gx, 0.98, 0);
      _dummy.updateMatrix();
      gangFloorInst.setMatrixAt(cIdx, _dummy.matrix);

      _dummy.position.set(gx, 3.20, 0);
      _dummy.updateMatrix();
      gangRoofInst.setMatrixAt(cIdx, _dummy.matrix);

      for (const side of [-1, 1]) {
        _dummy.position.set(gx, 2.11, side * 0.72);
        _dummy.updateMatrix();
        gangWallInst.setMatrixAt(gangWallIdx++, _dummy.matrix);
      }
    }
  }

  // Front (+X) & Rear (-X) Cab Bulkheads, Motorman Consoles, Lamps & Exterior Hardware
  const noseX = carOffsets[carCount - 1] + carLen / 2 - 0.06;
  const tailX = carOffsets[0] - carLen / 2 + 0.06;
  let mullIdx = 0;
  let grabIdx = 0;

  [
    { x: noseX, dir: 1, rotY: Math.PI / 2 },
    { x: tailX, dir: -1, rotY: -Math.PI / 2 },
  ].forEach((end, eIdx) => {
    _dummy.scale.set(1, 1, 1);
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(end.x, 1.35, 0);
    _dummy.updateMatrix();
    cabLowerInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.position.set(end.x, 3.06, 0);
    _dummy.updateMatrix();
    cabUpperInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.position.set(end.x, 2.31, 0);
    _dummy.updateMatrix();
    cabWinGlassInst.setMatrixAt(eIdx, _dummy.matrix);

    for (const mz of [-0.47, 0.47]) {
      _dummy.position.set(end.x, 2.31, mz);
      _dummy.updateMatrix();
      cabMullionInst.setMatrixAt(mullIdx++, _dummy.matrix);
    }

    // Motorman control stand inside the cab
    _dummy.position.set(end.x - end.dir * 0.34, 1.49, 0.42);
    _dummy.updateMatrix();
    consoleInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.position.set(end.x + end.dir * 0.11, 0.62, 0);
    _dummy.updateMatrix();
    antiClimberInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.position.set(end.x + end.dir * 0.31, 0.45, 0);
    _dummy.updateMatrix();
    couplerInst.setMatrixAt(eIdx, _dummy.matrix);

    if (darkSignBackInst) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(end.x + end.dir * 0.055, 3.18, 0);
      _dummy.updateMatrix();
      darkSignBackInst.setMatrixAt(eIdx, _dummy.matrix);
    }

    _dummy.rotation.set(0, end.rotY, 0);
    _dummy.position.set(end.x + end.dir * 0.08, 3.18, 0);
    _dummy.updateMatrix();
    signInst.setMatrixAt(eIdx, _dummy.matrix);

    for (const zGrab of [-1.22, -0.36, 0.36, 1.22]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(end.x + end.dir * 0.12, 1.72, zGrab);
      _dummy.updateMatrix();
      grabRailInst.setMatrixAt(grabIdx++, _dummy.matrix);
    }
  });

  // Headlamps & Tail Lamps
  _dummy.rotation.set(0, 0, 0);
  _dummy.scale.set(1, 1, 1);
  const headlampPositions: [number, number, number, number][] = [
    [noseX + 0.11, 1.22, -0.78, 1],
    [noseX + 0.11, 1.22, 0.78, 1],
    [noseX + 0.10, 3.84, 0, 0.85],
  ];
  headlampPositions.forEach(([hx, hy, hz, sc], i) => {
    _dummy.scale.setScalar(sc);
    _dummy.position.set(hx, hy, hz);
    _dummy.updateMatrix();
    lampHousingInst.setMatrixAt(i, _dummy.matrix);
    if (darkLensBackInst) {
      _dummy.position.set(hx + 0.06, hy, hz);
      _dummy.updateMatrix();
      darkLensBackInst.setMatrixAt(i, _dummy.matrix);
    }
    _dummy.position.set(hx + 0.09, hy, hz);
    _dummy.updateMatrix();
    headlampInst.setMatrixAt(i, _dummy.matrix);
  });

  const tailPositions: [number, number, number][] = [
    [tailX - 0.11, 3.12, -0.92],
    [tailX - 0.11, 3.12, 0.92],
  ];
  tailPositions.forEach(([tx, ty, tz], i) => {
    _dummy.scale.setScalar(0.75);
    _dummy.position.set(tx, ty, tz);
    _dummy.updateMatrix();
    lampHousingInst.setMatrixAt(3 + i, _dummy.matrix);
    if (darkLensBackInst) {
      _dummy.position.set(tx - 0.05, ty, tz);
      _dummy.updateMatrix();
      darkLensBackInst.setMatrixAt(3 + i, _dummy.matrix);
    }
    _dummy.position.set(tx - 0.08, ty, tz);
    _dummy.updateMatrix();
    tailLampInst.setMatrixAt(i, _dummy.matrix);
  });

  const bodyStaticInsts: THREE.InstancedMesh[] = [
    floorInst,
    runnerInst,
    chassisInst,
    skirtSillInst,
    underBoxInst,
    tankInst,
    lowerLongInst,
    lowerEndInst,
    beltLongInst,
    beltEndInst,
    cornerPostInst,
    wideJambInst,
    mullionInst,
    sideWinGlassInst,
    upperHeaderInst,
    eaveTrimInst,
    eaveSlopeInst,
    monitorWallInst,
    roofDeckInst,
    roofLinerInst,
    benchEndSeatInst,
    benchMidSeatInst,
    benchEndBackInst,
    benchMidBackInst,
    poleInst,
    strapRailInst,
    domeInst,
    endCornerInst,
    endHeaderInst,
    endMonitorHeaderInst,
    cabLowerInst,
    cabUpperInst,
    cabMullionInst,
    cabWinGlassInst,
    consoleInst,
    antiClimberInst,
    couplerInst,
    grabRailInst,
    lampHousingInst,
  ];
  const litInsts: THREE.InstancedMesh[] = [];
  if (toggleableLights) {
    if (darkLensBackInst) bodyStaticInsts.push(darkLensBackInst);
    if (darkSignBackInst) bodyStaticInsts.push(darkSignBackInst);
    if (domeBulbInst) litInsts.push(domeBulbInst);
    if (interiorGlowInst) litInsts.push(interiorGlowInst);
    litInsts.push(signInst, headlampInst, tailLampInst);
  } else {
    bodyStaticInsts.push(signInst, headlampInst, tailLampInst);
  }

  const bogieInsts = [
    bogieSideInst,
    bogieBolsterInst,
    springInst,
    shoeInst,
    axleInst,
    wheelTreadInst,
    wheelFlangeInst,
  ];
  const staticInsts = [...bodyStaticInsts, ...bogieInsts, ...litInsts];
  const gangwayInsts = [gangFloorInst, gangWallInst, gangRoofInst];

  const evenStaticParts: BakedTrainPart[] = [];
  const oddStaticParts: BakedTrainPart[] = [];
  let gangwayStaticParts: BakedTrainPart[] = [];
  let bogieStaticParts: BakedTrainPart[] = [];
  const carTailParts = bakeStaticInstancedParts(
    bodyStaticInsts,
    reg,
    (x) => x < -SUBWAY_CAR_PITCH,
    -SUBWAY_CAR_OFFSETS[0]
  );
  const carMidParts = bakeStaticInstancedParts(
    bodyStaticInsts,
    reg,
    (x) => x >= -SUBWAY_CAR_PITCH && x < 0,
    -SUBWAY_CAR_OFFSETS[1]
  );
  const carLeadParts = bakeStaticInstancedParts(
    bodyStaticInsts,
    reg,
    (x) => x >= SUBWAY_CAR_PITCH,
    -SUBWAY_CAR_OFFSETS[3]
  );
  let litCarTailParts: BakedTrainPart[] | undefined;
  let litCarMidParts: BakedTrainPart[] | undefined;
  let litCarLeadParts: BakedTrainPart[] | undefined;
  if (toggleableLights) {
    litCarTailParts = bakeStaticInstancedParts(
      litInsts,
      reg,
      (x) => x < -SUBWAY_CAR_PITCH,
      -SUBWAY_CAR_OFFSETS[0]
    );
    litCarMidParts = bakeStaticInstancedParts(
      litInsts,
      reg,
      (x) => x >= -SUBWAY_CAR_PITCH && x < 0,
      -SUBWAY_CAR_OFFSETS[1]
    );
    litCarLeadParts = bakeStaticInstancedParts(
      litInsts,
      reg,
      (x) => x >= SUBWAY_CAR_PITCH,
      -SUBWAY_CAR_OFFSETS[3]
    );
  }
  const carDoorLocalXs = SUBWAY_DOOR_XS.flatMap((dx) => [dx - 0.33, dx + 0.33]);
  const carBeamOriginLocalX = carLen / 2 - 0.06 + 0.16;
  let bogieSingleParts: BakedTrainPart[] | undefined;
  let gangwaySingleParts: BakedTrainPart[] | undefined;

  if (articulated) {
    const sampleBogieX = SUBWAY_CAR_OFFSETS[1] - SUBWAY_BOGIE_HALF_BASE;
    bogieSingleParts = bakeStaticInstancedParts(
      bogieInsts,
      reg,
      (x) => Math.abs(x - sampleBogieX) < 1.8,
      -sampleBogieX
    );

    const extGangLen = carGap + 0.72;
    const extGangFloorGeo = tmpReg(new THREE.BoxGeometry(extGangLen, 0.08, 1.48));
    const extGangWallGeo = tmpReg(new THREE.BoxGeometry(extGangLen, 2.18, 0.08));
    const extGangRoofGeo = tmpReg(new THREE.BoxGeometry(extGangLen, 0.12, 1.56));
    const extGangFloorInst = new THREE.InstancedMesh(extGangFloorGeo, trainRoofMat, 1);
    const extGangWallInst = new THREE.InstancedMesh(extGangWallGeo, commonMats.bellowsMat, 2);
    const extGangRoofInst = new THREE.InstancedMesh(extGangRoofGeo, commonMats.bellowsMat, 1);
    _dummy.scale.set(1, 1, 1);
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(0, 0.975, 0);
    _dummy.updateMatrix();
    extGangFloorInst.setMatrixAt(0, _dummy.matrix);
    _dummy.position.set(0, 3.2, 0);
    _dummy.updateMatrix();
    extGangRoofInst.setMatrixAt(0, _dummy.matrix);
    _dummy.position.set(0, 2.11, -0.72);
    _dummy.updateMatrix();
    extGangWallInst.setMatrixAt(0, _dummy.matrix);
    _dummy.position.set(0, 2.11, 0.72);
    _dummy.updateMatrix();
    extGangWallInst.setMatrixAt(1, _dummy.matrix);
    const extGangInsts = [extGangFloorInst, extGangWallInst, extGangRoofInst];
    gangwaySingleParts = bakeStaticInstancedParts(extGangInsts, reg);
    for (let i = 0; i < extGangInsts.length; i++) {
      extGangInsts[i].dispose();
    }
  } else {
    bogieStaticParts = bakeStaticInstancedParts(bogieInsts, reg);
    gangwayStaticParts = bakeStaticInstancedParts(gangwayInsts, reg);
  }

  for (let i = 0; i < staticInsts.length; i++) {
    staticInsts[i].dispose();
  }
  for (let i = 0; i < gangwayInsts.length; i++) {
    gangwayInsts[i].dispose();
  }
  for (let i = 0; i < tmpGeos.length; i++) {
    tmpGeos[i].dispose();
  }

  return {
    evenStaticParts,
    oddStaticParts,
    gangwayStaticParts,
    bogieStaticParts,
    carTailParts,
    carMidParts,
    carLeadParts,
    litCarTailParts,
    litCarMidParts,
    litCarLeadParts,
    strapDropGeo,
    strapHandleGeo,
    strapDropMat: trainIronMat,
    strapHandleMat: trainBrassMat,
    strapPivotY: 3.24,
    bogieSingleParts,
    gangwaySingleParts,
    carDoorLocalXs,
    carBeamOriginLocalX,
    doorLeafGeo,
    doorLeafGlassGeo,
    beamGeo,
    doorMat,
    glassMat,
    beamMat: mats.trainHeadlightBeam,
    evenDoorLocalXs,
    oddDoorLocalXs,
    beamOriginLocalX: noseX + 0.16,
  };
}

function createTrainDoorSet(
  proto: Pick<TrainPrototype, 'doorLeafGeo' | 'doorLeafGlassGeo' | 'doorMat' | 'glassMat'>,
  doorLocalXs: number[],
  parentGroup: THREE.Group,
  doorZ = 1.48
): TrainDoorSet {
  const leafCountPerSide = doorLocalXs.length;
  const farDoorInst = new THREE.InstancedMesh(proto.doorLeafGeo, proto.doorMat, leafCountPerSide);
  const farDoorWinInst = new THREE.InstancedMesh(
    proto.doorLeafGlassGeo,
    proto.glassMat,
    leafCountPerSide
  );
  const nearDoorInst = new THREE.InstancedMesh(proto.doorLeafGeo, proto.doorMat, leafCountPerSide);
  const nearDoorWinInst = new THREE.InstancedMesh(
    proto.doorLeafGlassGeo,
    proto.glassMat,
    leafCountPerSide
  );
  farDoorInst.frustumCulled = false;
  farDoorWinInst.frustumCulled = false;
  nearDoorInst.frustumCulled = false;
  nearDoorWinInst.frustumCulled = false;

  _dummy.scale.set(1, 1, 1);
  for (let i = 0; i < leafCountPerSide; i++) {
    const lx = doorLocalXs[i];

    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(lx, 2.15, doorZ);
    _dummy.updateMatrix();
    farDoorInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(lx, 2.38, doorZ);
    _dummy.updateMatrix();
    farDoorWinInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(lx, 2.15, -doorZ);
    _dummy.updateMatrix();
    nearDoorInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(lx, 2.38, -doorZ);
    _dummy.updateMatrix();
    nearDoorWinInst.setMatrixAt(i, _dummy.matrix);
  }
  farDoorInst.instanceMatrix.needsUpdate = true;
  farDoorWinInst.instanceMatrix.needsUpdate = true;
  nearDoorInst.instanceMatrix.needsUpdate = true;
  nearDoorWinInst.instanceMatrix.needsUpdate = true;
  farDoorInst.computeBoundingSphere();
  farDoorWinInst.computeBoundingSphere();
  nearDoorInst.computeBoundingSphere();
  nearDoorWinInst.computeBoundingSphere();

  parentGroup.add(farDoorInst, farDoorWinInst, nearDoorInst, nearDoorWinInst);
  return {
    nearDoorInst,
    nearDoorWinInst,
    farDoorInst,
    farDoorWinInst,
    nearDoorLocalXs: doorLocalXs,
    doorZ,
  };
}

function createCarStrapSet(
  carGroup: THREE.Group,
  proto: {
    strapDropGeo: THREE.BufferGeometry;
    strapHandleGeo: THREE.BufferGeometry;
    strapDropMat: THREE.Material;
    strapHandleMat: THREE.Material;
    strapPivotY: number;
  }
): CarStrapSet {
  const count = SUBWAY_STRAP_SIDES.length * SUBWAY_STRAP_XS.length;
  const dropInst = new THREE.InstancedMesh(proto.strapDropGeo, proto.strapDropMat, count);
  const handleInst = new THREE.InstancedMesh(proto.strapHandleGeo, proto.strapHandleMat, count);
  dropInst.frustumCulled = false;
  handleInst.frustumCulled = false;

  _dummy.scale.set(1, 1, 1);
  _dummy.rotation.set(0, 0, 0);
  let sIdx = 0;
  for (let sideIdx = 0; sideIdx < SUBWAY_STRAP_SIDES.length; sideIdx++) {
    const zPos = SUBWAY_STRAP_SIDES[sideIdx] * 0.66;
    for (let xIdx = 0; xIdx < SUBWAY_STRAP_XS.length; xIdx++) {
      _dummy.position.set(SUBWAY_STRAP_XS[xIdx], proto.strapPivotY, zPos);
      _dummy.updateMatrix();
      dropInst.setMatrixAt(sIdx, _dummy.matrix);
      handleInst.setMatrixAt(sIdx, _dummy.matrix);
      sIdx++;
    }
  }
  dropInst.instanceMatrix.needsUpdate = true;
  handleInst.instanceMatrix.needsUpdate = true;
  carGroup.add(dropInst, handleInst);

  return {
    dropInst,
    handleInst,
    pivotY: proto.strapPivotY,
    atRest: true,
  };
}

function updateCarStrapSet(
  straps: CarStrapSet,
  elapsed: number,
  speedNorm: number,
  phaseSeed: number,
  carIdx: number,
  localRoll: number,
  localLat: number,
  dirSign: 1 | -1,
  brakeRollRad: number,
  shudderAlong: number,
  shudderPitchRad: number,
  accelNorm: number,
  centrifugalRotX: number,
  rockScale = 1.0
): void {
  const isAtRest =
    speedNorm <= 0.001 &&
    Math.abs(localRoll) <= 1e-6 &&
    Math.abs(localLat) <= 1e-6 &&
    Math.abs(brakeRollRad) <= 1e-6 &&
    Math.abs(accelNorm) <= 1e-4 &&
    Math.abs(shudderAlong) <= 1e-6 &&
    Math.abs(shudderPitchRad) <= 1e-6 &&
    Math.abs(centrifugalRotX) <= 1e-6;
  if (isAtRest && straps.atRest) return;

  _dummy.scale.set(1, 1, 1);
  let sIdx = 0;
  for (let sideIdx = 0; sideIdx < SUBWAY_STRAP_SIDES.length; sideIdx++) {
    const zPos = SUBWAY_STRAP_SIDES[sideIdx] * 0.66;
    for (let xIdx = 0; xIdx < SUBWAY_STRAP_XS.length; xIdx++) {
      if (isAtRest) {
        _dummy.rotation.set(0, 0, 0);
      } else {
        const swing = evalStrapHangerSwing(
          elapsed,
          speedNorm,
          phaseSeed,
          carIdx,
          sIdx,
          localRoll,
          localLat,
          dirSign,
          brakeRollRad,
          shudderAlong,
          shudderPitchRad,
          accelNorm,
          centrifugalRotX,
          rockScale,
          _strapSwingScratch
        );
        _dummy.rotation.set(swing.rotX, 0, swing.rotZ);
      }
      _dummy.position.set(SUBWAY_STRAP_XS[xIdx], straps.pivotY, zPos);
      _dummy.updateMatrix();
      straps.dropInst.setMatrixAt(sIdx, _dummy.matrix);
      straps.handleInst.setMatrixAt(sIdx, _dummy.matrix);
      sIdx++;
    }
  }
  straps.dropInst.instanceMatrix.needsUpdate = true;
  straps.handleInst.instanceMatrix.needsUpdate = true;
  straps.atRest = isAtRest;
}

function instantiateTrainSlot(
  proto: TrainPrototype,
  commonMats: TrainCommonMaterials,
  sharedGeos: THREE.BufferGeometry[]
): {
  train: THREE.Group;
  cars: THREE.Group[];
  carDoors: TrainDoorSet[];
  carStraps: CarStrapSet[];
  bogies: THREE.Group[];
  gangways: DynamicTrainBellows[];
  beamOriginLocalX: number;
  beamOriginY: number;
  beamMesh: THREE.Mesh | null;
} {
  const train = new THREE.Group();
  const cars: THREE.Group[] = [];
  const carDoors: TrainDoorSet[] = [];
  const carStraps: CarStrapSet[] = [];
  const bogies: THREE.Group[] = [];
  const gangways: DynamicTrainBellows[] = [];
  let beamMesh: THREE.Mesh | null = null;

  const bogieSingleParts = proto.bogieSingleParts;
  if (bogieSingleParts && bogieSingleParts.length > 0) {
    for (let c = 0; c < 4; c++) {
      for (const offset of [-SUBWAY_BOGIE_HALF_BASE, SUBWAY_BOGIE_HALF_BASE]) {
        const bogieGroup = new THREE.Group();
        bogieGroup.rotation.order = 'YXZ';
        bogieGroup.position.set(SUBWAY_CAR_OFFSETS[c] + offset, 0, 0);
        for (let i = 0; i < bogieSingleParts.length; i++) {
          const part = bogieSingleParts[i];
          bogieGroup.add(new THREE.Mesh(part.geo, part.mat));
        }
        train.add(bogieGroup);
        bogies.push(bogieGroup);
      }
    }
  } else {
    for (let i = 0; i < proto.bogieStaticParts.length; i++) {
      const part = proto.bogieStaticParts[i];
      train.add(new THREE.Mesh(part.geo, part.mat));
    }
  }

  const carPartSets = [
    proto.carTailParts,
    proto.carMidParts,
    proto.carMidParts,
    proto.carLeadParts,
  ];
  const beamOriginLocalX = proto.carBeamOriginLocalX;
  const beamOriginY = proto.beamOriginY ?? 1.32;

  for (let c = 0; c < 4; c++) {
    const carGroup = new THREE.Group();
    carGroup.rotation.order = 'YXZ';
    carGroup.position.set(SUBWAY_CAR_OFFSETS[c], 0, 0);
    const parts = carPartSets[c];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      carGroup.add(new THREE.Mesh(part.geo, part.mat));
    }
    carDoors.push(createTrainDoorSet(proto, proto.carDoorLocalXs, carGroup, 1.48));
    carStraps.push(createCarStrapSet(carGroup, proto));
    if (c === 3) {
      const beam = new THREE.Mesh(proto.beamGeo, proto.beamMat);
      beam.position.set(beamOriginLocalX, beamOriginY, 0);
      carGroup.add(beam);
      beamMesh = beam;
    }
    train.add(carGroup);
    cars.push(carGroup);
  }

  for (let g = 0; g < 3; g++) {
    const conn = createDynamicTrainBellows(
      train,
      commonMats.bellowsMat,
      commonMats.trainRoofMat,
      SUBWAY_BELLOWS_SPEC,
      sharedGeos
    );
    updateDynamicTrainBellows(conn, cars[g], cars[g + 1], SUBWAY_BELLOWS_SPEC);
    gangways.push(conn);
  }

  return {
    train,
    cars,
    carDoors,
    carStraps,
    bogies,
    gangways,
    beamOriginLocalX,
    beamOriginY,
    beamMesh,
  };
}

function instantiateArticulatedSubwaySlot(
  proto: TrainPrototype,
  commonMats: TrainCommonMaterials,
  sharedGeos: THREE.BufferGeometry[]
): ArticulatedSubwayPoolSlot {
  const group = new THREE.Group();
  const cars: THREE.Group[] = [];
  const carDoors: TrainDoorSet[] = [];
  const carStraps: CarStrapSet[] = [];
  const bogies: THREE.Group[] = [];
  const gangways: DynamicTrainBellows[] = [];
  const litMeshes: THREE.Mesh[] = [];
  let beamMesh: THREE.Mesh | null = null;
  const doorLocalXs = proto.carDoorLocalXs;
  const beamOriginLocalX = proto.carBeamOriginLocalX;
  const beamOriginY = proto.beamOriginY ?? 1.32;

  const carPartSets = [
    proto.carTailParts,
    proto.carMidParts,
    proto.carMidParts,
    proto.carLeadParts,
  ];
  const litPartSets = [
    proto.litCarTailParts,
    proto.litCarMidParts,
    proto.litCarMidParts,
    proto.litCarLeadParts,
  ];
  for (let c = 0; c < 4; c++) {
    const carGroup = new THREE.Group();
    carGroup.rotation.order = 'YXZ';
    const parts = carPartSets[c];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      carGroup.add(new THREE.Mesh(part.geo, part.mat));
    }
    const litParts = litPartSets[c];
    if (litParts) {
      for (let i = 0; i < litParts.length; i++) {
        const lm = new THREE.Mesh(litParts[i].geo, litParts[i].mat);
        carGroup.add(lm);
        litMeshes.push(lm);
      }
    }
    carDoors.push(createTrainDoorSet(proto, doorLocalXs, carGroup, 1.48));
    carStraps.push(createCarStrapSet(carGroup, proto));
    if (c === 3) {
      const beam = new THREE.Mesh(proto.beamGeo, proto.beamMat);
      beam.position.set(beamOriginLocalX, beamOriginY, 0);
      carGroup.add(beam);
      beamMesh = beam;
    }
    group.add(carGroup);
    cars.push(carGroup);
  }

  const bogieParts = proto.bogieSingleParts ?? [];
  for (let b = 0; b < 8; b++) {
    const bogieGroup = new THREE.Group();
    bogieGroup.rotation.order = 'YXZ';
    for (let i = 0; i < bogieParts.length; i++) {
      const part = bogieParts[i];
      bogieGroup.add(new THREE.Mesh(part.geo, part.mat));
    }
    group.add(bogieGroup);
    bogies.push(bogieGroup);
  }

  for (let g = 0; g < 3; g++) {
    gangways.push(
      createDynamicTrainBellows(
        group,
        commonMats.bellowsMat,
        commonMats.trainRoofMat,
        SUBWAY_BELLOWS_SPEC,
        sharedGeos
      )
    );
  }

  return {
    group,
    cars,
    carDoors,
    carStraps,
    bogies,
    gangways,
    lastDoorOpen: -1,
    beamOriginLocalX,
    beamOriginY,
    litMeshes: litMeshes.length > 0 ? litMeshes : undefined,
    beamMesh,
    lastLightsOn: true,
    lastDoorNear: -1,
    lastDoorFar: -1,
  };
}

function instantiateMonorailSlot(
  proto: MonorailTrainPrototype,
  commonMats: TrainCommonMaterials,
  sharedGeos: THREE.BufferGeometry[]
): MonorailPoolSlot {
  const group = new THREE.Group();
  const cars: THREE.Group[] = [];
  const carDoors: TrainDoorSet[] = [];
  const carStraps: CarStrapSet[] = [];
  const bogies: THREE.Group[] = [];
  const gangways: DynamicTrainBellows[] = [];

  let beamMesh: THREE.Mesh | null = null;

  for (let c = 0; c < 3; c++) {
    const carGroup = new THREE.Group();
    carGroup.rotation.order = 'YXZ';
    const parts = c === 0 ? proto.carTailParts : c === 1 ? proto.carMidParts : proto.carLeadParts;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      carGroup.add(new THREE.Mesh(part.geo, part.mat));
    }
    carDoors.push(createTrainDoorSet(proto, proto.carDoorLocalXs, carGroup, MONO_DOOR_Z));
    carStraps.push(createCarStrapSet(carGroup, proto));
    if (c === 2) {
      const beam = new THREE.Mesh(proto.beamGeo, proto.beamMat);
      beam.position.set(proto.beamOriginLocalX, proto.beamOriginY, 0);
      carGroup.add(beam);
      beamMesh = beam;
    }
    group.add(carGroup);
    cars.push(carGroup);
  }

  for (let b = 0; b < 6; b++) {
    const bogieGroup = new THREE.Group();
    bogieGroup.rotation.order = 'YXZ';
    for (let i = 0; i < proto.bogieStaticParts.length; i++) {
      const part = proto.bogieStaticParts[i];
      bogieGroup.add(new THREE.Mesh(part.geo, part.mat));
    }
    group.add(bogieGroup);
    bogies.push(bogieGroup);
  }

  for (let g = 0; g < 2; g++) {
    gangways.push(
      createDynamicTrainBellows(
        group,
        commonMats.bellowsMat,
        commonMats.trainRoofMat,
        MONO_BELLOWS_SPEC,
        sharedGeos
      )
    );
  }

  return {
    group,
    cars,
    carDoors,
    carStraps,
    bogies,
    gangways,
    lastDoorOpen: -1,
    beamOriginLocalX: proto.beamOriginLocalX,
    beamOriginY: proto.beamOriginY,
    beamMesh,
  };
}

function updateDoorSetMatrices(
  doors: TrainDoorSet,
  nearSlide: number,
  farSlide: number
): void {
  const xs = doors.nearDoorLocalXs;
  _dummy.scale.set(1, 1, 1);

  for (let i = 0; i < xs.length; i++) {
    const leafSign = i % 2 === 0 ? -1 : 1;

    const nearX = xs[i] + leafSign * nearSlide;
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(nearX, 2.15, -doors.doorZ);
    _dummy.updateMatrix();
    doors.nearDoorInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(nearX, 2.38, -doors.doorZ);
    _dummy.updateMatrix();
    doors.nearDoorWinInst.setMatrixAt(i, _dummy.matrix);

    const farX = xs[i] + leafSign * farSlide;
    _dummy.position.set(farX, 2.15, doors.doorZ);
    _dummy.updateMatrix();
    doors.farDoorInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(farX, 2.38, doors.doorZ);
    _dummy.updateMatrix();
    doors.farDoorWinInst.setMatrixAt(i, _dummy.matrix);
  }
  doors.nearDoorInst.instanceMatrix.needsUpdate = true;
  doors.nearDoorWinInst.instanceMatrix.needsUpdate = true;
  doors.farDoorInst.instanceMatrix.needsUpdate = true;
  doors.farDoorWinInst.instanceMatrix.needsUpdate = true;
}

function updateSlotDoors(
  slot: TrainPoolSlot,
  doorOpen: number,
  platformOnPlusZ: boolean
): void {
  if (
    Math.abs(slot.lastDoorOpen - doorOpen) < 0.0005 &&
    slot.lastPlatformOnPlusZ === platformOnPlusZ
  ) {
    return;
  }
  slot.lastDoorOpen = doorOpen;
  slot.lastPlatformOnPlusZ = platformOnPlusZ;

  const nearSlide = (platformOnPlusZ ? 0 : doorOpen) * 0.64;
  const farSlide = (platformOnPlusZ ? doorOpen : 0) * 0.64;
  for (let c = 0; c < slot.carDoors.length; c++) {
    updateDoorSetMatrices(slot.carDoors[c], nearSlide, farSlide);
  }
}

export interface RealRedLineYardKit {
  /** Instantiates a real 1..4-car Red Line subway consist centered at local x=0 with wheel treads at y=0. */
  createParkedConsist: (
    carCount: 1 | 2 | 3 | 4,
    lit: boolean,
    openDoorSide?: -1 | 0 | 1
  ) => THREE.Group;
  /** Instantiates a single authentic Red Line bogie truck (wheels, axles, coil springs, bolster, shoe beams) with wheel bottom at y=0. */
  createLooseBogie: () => THREE.Group;
  /** Pushes exact hollow-windowed Red Line car, cab, door, and gangway shadow casters for a parked consist. */
  pushConsistCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    lxCenter: number,
    baseY: number,
    lzTrack: number,
    carCount: 1 | 2 | 3 | 4,
    yaw?: number,
    openDoorSide?: -1 | 0 | 1
  ) => void;
  /** Total consist bumper-to-bumper length in meters. */
  getConsistLength: (carCount: 1 | 2 | 3 | 4) => number;
}

export function createRealRedLineYardKit(
  mats: MaterialLibrary,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  regMat: <T extends THREE.Material>(m: T) => T,
  regTex: <T extends THREE.Texture>(t: T) => T,
  isSoftwareGl = false
): RealRedLineYardKit {
  const sharedGeos: THREE.BufferGeometry[] = [];
  const sharedMats: THREE.Material[] = [];
  const sharedTexs: THREE.Texture[] = [];
  const commonMats = createTrainCommonMaterials(sharedMats);
  const proto = createTrainPrototype(
    mats,
    commonMats,
    sharedGeos,
    sharedMats,
    sharedTexs,
    'red',
    { articulated: true, toggleableLights: true }
  );
  for (let i = 0; i < sharedGeos.length; i++) regGeo(sharedGeos[i]);
  for (let i = 0; i < sharedMats.length; i++) regMat(sharedMats[i]);
  for (let i = 0; i < sharedTexs.length; i++) regTex(sharedTexs[i]);

  const occluderTemplates = createTrainOccluderTemplates();
  const _casterMat = new THREE.Matrix4();
  const _consistMat = new THREE.Matrix4();
  const _carLocalMat = new THREE.Matrix4();
  const _rotQuat = new THREE.Quaternion();
  const _upAxis = new THREE.Vector3(0, 1, 0);
  const _unitScale = new THREE.Vector3(1, 1, 1);
  const _posVec = new THREE.Vector3();

  const getCarOffsets = (carCount: 1 | 2 | 3 | 4): number[] => {
    const out: number[] = [];
    const halfSpan = ((carCount - 1) * SUBWAY_CAR_PITCH) * 0.5;
    for (let c = 0; c < carCount; c++) {
      out.push(c * SUBWAY_CAR_PITCH - halfSpan);
    }
    return out;
  };

  const getConsistLength = (carCount: 1 | 2 | 3 | 4): number =>
    carCount * SUBWAY_CAR_LEN + (carCount - 1) * SUBWAY_CAR_GAP;

  const createLooseBogie = (): THREE.Group => {
    const bogieGroup = new THREE.Group();
    const parts = proto.bogieSingleParts ?? [];
    for (let i = 0; i < parts.length; i++) {
      const m = new THREE.Mesh(parts[i].geo, parts[i].mat);
      m.castShadow = !isSoftwareGl;
      m.receiveShadow = true;
      bogieGroup.add(m);
    }
    return bogieGroup;
  };

  const createParkedConsist = (
    carCount: 1 | 2 | 3 | 4,
    lit: boolean,
    openDoorSide: -1 | 0 | 1 = 0
  ): THREE.Group => {
    const group = new THREE.Group();
    const offsets = getCarOffsets(carCount);
    const doorLocalXs = proto.carDoorLocalXs;
    const bogieParts = proto.bogieSingleParts ?? [];
    const gangParts = proto.gangwaySingleParts ?? [];
    const nearSlide = openDoorSide === -1 ? 0.54 : 0;
    const farSlide = openDoorSide === 1 ? 0.54 : 0;

    for (let c = 0; c < carCount; c++) {
      const carX = offsets[c];
      const carGroup = new THREE.Group();
      carGroup.position.set(carX, 0, 0);

      const isTail = c === 0 && carCount > 1;
      const isLead = c === carCount - 1;
      const parts = isLead ? proto.carLeadParts : isTail ? proto.carTailParts : proto.carMidParts;
      for (let i = 0; i < parts.length; i++) {
        const m = new THREE.Mesh(parts[i].geo, parts[i].mat);
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        carGroup.add(m);
      }

      if (lit) {
        const litParts = isLead
          ? proto.litCarLeadParts
          : isTail
            ? proto.litCarTailParts
            : proto.litCarMidParts;
        if (litParts) {
          for (let i = 0; i < litParts.length; i++) {
            const lm = new THREE.Mesh(litParts[i].geo, litParts[i].mat);
            carGroup.add(lm);
          }
        }
      }

      const doors = createTrainDoorSet(proto, doorLocalXs, carGroup, 1.48);
      updateDoorSetMatrices(doors, nearSlide, farSlide);
      createCarStrapSet(carGroup, proto);

      for (const bx of [-SUBWAY_BOGIE_HALF_BASE, SUBWAY_BOGIE_HALF_BASE]) {
        const bogieGroup = new THREE.Group();
        bogieGroup.position.set(bx, 0, 0);
        for (let i = 0; i < bogieParts.length; i++) {
          const bm = new THREE.Mesh(bogieParts[i].geo, bogieParts[i].mat);
          bm.castShadow = !isSoftwareGl;
          bm.receiveShadow = true;
          bogieGroup.add(bm);
        }
        carGroup.add(bogieGroup);
      }

      group.add(carGroup);
    }

    for (let g = 0; g < carCount - 1; g++) {
      const gx = (offsets[g] + offsets[g + 1]) * 0.5;
      const gangGroup = new THREE.Group();
      gangGroup.position.set(gx, 0, 0);
      for (let i = 0; i < gangParts.length; i++) {
        const gm = new THREE.Mesh(gangParts[i].geo, gangParts[i].mat);
        gm.castShadow = !isSoftwareGl;
        gm.receiveShadow = true;
        gangGroup.add(gm);
      }
      group.add(gangGroup);
    }

    return group;
  };

  const pushConsistCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    lxCenter: number,
    baseY: number,
    lzTrack: number,
    carCount: 1 | 2 | 3 | 4,
    yaw = 0,
    openDoorSide: -1 | 0 | 1 = 0
  ): void => {
    const offsets = getCarOffsets(carCount);
    _rotQuat.setFromAxisAngle(_upAxis, yaw);
    _posVec.set(cx + lxCenter, baseY, cz + lzTrack);
    _consistMat.compose(_posVec, _rotQuat, _unitScale);

    for (let c = 0; c < carCount; c++) {
      _carLocalMat.makeTranslation(offsets[c], 0, 0);
      _casterMat.multiplyMatrices(_consistMat, _carLocalMat);
      const carMat = _casterMat.clone();
      casters.push({ template: occluderTemplates.carShell, matrix: carMat });
      if (c === 0 && carCount > 1) {
        casters.push({ template: occluderTemplates.rearCab, matrix: carMat });
      }
      if (c === carCount - 1) {
        casters.push({ template: occluderTemplates.frontCab, matrix: carMat });
      }
      if (openDoorSide !== -1) {
        casters.push({ template: occluderTemplates.closedDoorsMinusZ, matrix: carMat });
      }
      if (openDoorSide !== 1) {
        casters.push({ template: occluderTemplates.closedDoorsPlusZ, matrix: carMat });
      }
    }
    for (let g = 0; g < carCount - 1; g++) {
      _carLocalMat.makeTranslation((offsets[g] + offsets[g + 1]) * 0.5, 0, 0);
      _casterMat.multiplyMatrices(_consistMat, _carLocalMat);
      casters.push({ template: occluderTemplates.gangway, matrix: _casterMat.clone() });
    }
  };

  return {
    createParkedConsist,
    createLooseBogie,
    pushConsistCasters,
    getConsistLength,
  };
}

export function createSubwayTrainSystem(
  mats: MaterialLibrary,
  seed = 193408
): SubwayTrainSystem {
  const rootGroup = new THREE.Group();
  const sharedGeos: THREE.BufferGeometry[] = [];
  const sharedMats: THREE.Material[] = [];
  const sharedTexs: THREE.Texture[] = [];

  // Pool of 12 E-W green IRT trains + 8 45° articulated Red Line trains + 6 Yellow Line hanging monorails + 16 Yard trains
  const POOL_SIZE = 12;
  const DIAG_POOL_SIZE = 8;
  const BLUE_POOL_SIZE = 8;
  const MONO_POOL_SIZE = 6;
  const GREEN_YARD_POOL_SIZE = 16;
  const pool: TrainPoolSlot[] = [];
  const redPool: ArticulatedSubwayPoolSlot[] = [];
  const bluePool: ArticulatedSubwayPoolSlot[] = [];
  const monoPool: MonorailPoolSlot[] = [];
  const yardPool: ArticulatedSubwayPoolSlot[] = [];
  const headlightPool: ConeLightData[] = [];
  const redHeadlightPool: ConeLightData[] = [];
  const blueHeadlightPool: ConeLightData[] = [];
  const monoHeadlightPool: ConeLightData[] = [];
  const yardHeadlightPool: ConeLightData[] = [];
  const occluderTemplates = createTrainOccluderTemplates();
  const monoOccluderTemplates = createMonorailOccluderTemplates();
  const outerAng = 0.25;
  const innerAng = 0.11;
  const cosOuter = Math.cos(outerAng);
  const cosInner = Math.cos(innerAng);
  const sinOuter = Math.sin(outerAng);

  const commonMats = createTrainCommonMaterials(sharedMats);
  const greenProto = createTrainPrototype(
    mats,
    commonMats,
    sharedGeos,
    sharedMats,
    sharedTexs,
    'green',
    { articulated: true }
  );
  const greenYardProto = createTrainPrototype(
    mats,
    commonMats,
    sharedGeos,
    sharedMats,
    sharedTexs,
    'green',
    { articulated: true, toggleableLights: true }
  );
  const redProto = createTrainPrototype(mats, commonMats, sharedGeos, sharedMats, sharedTexs, 'red');
  const blueProto = createTrainPrototype(mats, commonMats, sharedGeos, sharedMats, sharedTexs, 'blue');
  const monoProto = createMonorailTrainPrototype(mats, commonMats, sharedGeos, sharedMats, sharedTexs);

  const greenYardSim = createGreenYardSimulation(seed);

  const initPoolSlots = (
    proto: TrainPrototype,
    count: number,
    targetPool: TrainPoolSlot[],
    targetLights: ConeLightData[],
    idPrefix: string,
    beamColor: number,
    isUnderground = true,
    range = 38,
    intensity = 2.65
  ) => {
    for (let i = 0; i < count; i++) {
      const built = instantiateTrainSlot(proto, commonMats, sharedGeos);
      built.train.visible = false;
      built.train.rotation.order = 'YXZ';
      rootGroup.add(built.train);
      targetPool.push({
        group: built.train,
        cars: built.cars,
        carDoors: built.carDoors,
        carStraps: built.carStraps,
        bogies: built.bogies,
        gangways: built.gangways,
        lastDoorOpen: 0,
        lastPlatformOnPlusZ: false,
        beamOriginLocalX: built.beamOriginLocalX,
        beamOriginY: built.beamOriginY,
        beamMesh: built.beamMesh,
      });
      targetLights.push({
        id: `${idPrefix}${i}`,
        origin: new THREE.Vector3(),
        direction: new THREE.Vector3(1, 0, 0),
        cosInner,
        cosOuter,
        sinOuter,
        range,
        color: beamColor,
        intensity,
        isUnderground,
      });
    }
  };

  initPoolSlots(greenProto, POOL_SIZE, pool, headlightPool, 'sub_hl_', 0xffe4ad, true);

  for (let i = 0; i < GREEN_YARD_POOL_SIZE; i++) {
    const slot = instantiateArticulatedSubwaySlot(greenYardProto, commonMats, sharedGeos);
    slot.group.visible = false;
    rootGroup.add(slot.group);
    yardPool.push(slot);
    yardHeadlightPool.push({
      id: `sub_yard_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(1, 0, 0),
      cosInner,
      cosOuter,
      sinOuter,
      range: 42,
      color: 0xffe4ad,
      intensity: 0,
      isUnderground: false,
    });
  }

  for (let i = 0; i < DIAG_POOL_SIZE; i++) {
    const slot = instantiateArticulatedSubwaySlot(redProto, commonMats, sharedGeos);
    slot.group.visible = false;
    rootGroup.add(slot.group);
    redPool.push(slot);
    redHeadlightPool.push({
      id: `sub_red_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(1, 0, 0),
      cosInner,
      cosOuter,
      sinOuter,
      range: 38,
      color: 0xffdc9a,
      intensity: 2.65,
      isUnderground: true,
    });
  }

  for (let i = 0; i < BLUE_POOL_SIZE; i++) {
    const slot = instantiateArticulatedSubwaySlot(blueProto, commonMats, sharedGeos);
    slot.group.visible = false;
    rootGroup.add(slot.group);
    bluePool.push(slot);
    blueHeadlightPool.push({
      id: `sub_blue_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(1, 0, 0),
      cosInner,
      cosOuter,
      sinOuter,
      range: 38,
      color: 0xffe6ba,
      intensity: 2.65,
      isUnderground: true,
    });
  }

  for (let i = 0; i < MONO_POOL_SIZE; i++) {
    const slot = instantiateMonorailSlot(monoProto, commonMats, sharedGeos);
    slot.group.visible = false;
    rootGroup.add(slot.group);
    monoPool.push(slot);
    monoHeadlightPool.push({
      id: `mono_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(1, 0, 0),
      cosInner,
      cosOuter,
      sinOuter,
      range: 52,
      color: 0xffe59e,
      intensity: 2.8,
      isUnderground: false,
    });
  }

  const rankedStations: Array<{ zone: SubwayStationZone; distSq: number }> = [];
  interface EwTrainCandidate {
    lineZ: number;
    lineBz: number;
    track: 0 | 1;
    dirSign: 1 | -1;
    trainId: number;
    trainX: number;
    trainY: number;
    trainZ: number;
    centerDipY: number;
    distSq: number;
    speedNorm: number;
    doorOpen: number;
    accelNorm: number;
    phaseSeed: number;
    shudderRollRad: number;
    shudderAlong: number;
    shudderPitchRad: number;
  }
  const activeEwLineZs: number[] = [];
  const ewCandidatePool: EwTrainCandidate[] = Array.from({ length: 24 }, () => ({
    lineZ: 0,
    lineBz: 0,
    track: 0,
    dirSign: 1,
    trainId: 0,
    trainX: 0,
    trainY: -7.02,
    trainZ: SUBWAY_TRACK_LOCAL_Z,
    centerDipY: 0,
    distSq: 0,
    speedNorm: 0,
    doorOpen: 0,
    accelNorm: 0,
    phaseSeed: 0,
    shudderRollRad: 0,
    shudderAlong: 0,
    shudderPitchRad: 0,
  }));
  const ewVisibleCandidates: EwTrainCandidate[] = [];
  const _prevStateScratch: RideableTrainState = createEmptyTrainState();
  const _currStateScratch: RideableTrainState = createEmptyTrainState();
  const _redStateScratch: RideableTrainState = createEmptyTrainState();
  const _redCarPoseScratch: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  };
  const _yardRouteSample = createEmptyRouteSample();
  const _yardCarPoseScratch = createEmptyYardCarPose();
  const _yardPoseA = createEmptyYardCarPose();
  const _yardPoseB = createEmptyYardCarPose();
  const _yardCurvePt: MonoTrackPoint = {
    x: 0,
    z: 0,
    tx: 1,
    tz: 0,
    u: 0,
    v: 0,
    tu: 1,
    tv: 0,
    curvature: 0,
  };
  const _monoStateScratch: RideableTrainState = createEmptyTrainState();
  const _monoCarPoseScratch: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  };

  const activeTrainWinds: SubwayTrainWind[] = [];
  const trainWindPool: SubwayTrainWind[] = Array.from({ length: 28 }, () => ({
    x: 0,
    y: -4.4,
    z: 0,
    fwdX: 1,
    fwdZ: 0,
    speedNorm: 0,
  }));
  const _audioCurvePt: MonoTrackPoint = {
    x: 0,
    z: 0,
    tx: 1,
    tz: 0,
    u: 0,
    v: 0,
    tu: 1,
    tv: 0,
    curvature: 0,
  };
  let _activeYardAudioRoute: GreenYardRoute | null = null;
  const _evalActiveYardAudioPt = (s: number, out = _yardCurvePt): MonoTrackPoint => {
    if (_activeYardAudioRoute) {
      const sr = evalGreenYardRouteAtS(_activeYardAudioRoute, s, _yardRouteSample);
      out.x = sr.x;
      out.z = sr.z;
      out.tx = sr.tx;
      out.tz = sr.tz;
      out.curvature = sr.curvature;
    }
    return out;
  };

  const syncGreenYardSimulation = (elapsed: number): void => {
    greenYardSim.syncToElapsed(elapsed);
  };

  const stepGreenYardSimulation = (dt: number): void => {
    greenYardSim.update(dt);
  };

  const getGreenYardSimulation = (): GreenYardSimulation => greenYardSim;

  const adoptRiderIntoGreenYard = (dirSign: 1 | -1, worldX: number): GreenYardTrain | null =>
    greenYardSim.adoptMainlineRider(dirSign, worldX);

  const evalYardRiderFrame = (
    uid: number,
    relAlong: number,
    relLat: number,
    out: YardRiderFrame
  ): boolean => {
    const yt = greenYardSim.getTrainByUid(uid);
    if (!yt) return false;

    const blendHalf = 0.55;
    const joins = [
      (SUBWAY_CAR_OFFSETS[0] + SUBWAY_CAR_OFFSETS[1]) * 0.5,
      (SUBWAY_CAR_OFFSETS[1] + SUBWAY_CAR_OFFSETS[2]) * 0.5,
      (SUBWAY_CAR_OFFSETS[2] + SUBWAY_CAR_OFFSETS[3]) * 0.5,
    ];
    let idxA = relAlong < joins[0] ? 0 : relAlong < joins[1] ? 1 : relAlong < joins[2] ? 2 : 3;
    let idxB = idxA;
    let blendT = 0;

    for (let j = 0; j < joins.length; j++) {
      const jPos = joins[j];
      if (Math.abs(relAlong - jPos) < blendHalf) {
        idxA = j;
        idxB = j + 1;
        const t = THREE.MathUtils.clamp((relAlong - (jPos - blendHalf)) / (2 * blendHalf), 0, 1);
        blendT = t * t * t * (10 + t * (-15 + 6 * t));
        break;
      }
    }

    const offA = SUBWAY_CAR_OFFSETS[idxA];
    const pA = evalGreenYardCarPose(yt.route, yt.s, offA, _yardPoseA);
    const locA = relAlong - offA;
    const xA = pA.carX + locA * pA.fwdX + relLat * pA.rightX;
    const yA = pA.carY + 1.02 + locA * pA.fwdY;
    const zA = pA.carZ + locA * pA.fwdZ + relLat * pA.rightZ;

    if (idxB === idxA || blendT <= 0) {
      out.x = xA;
      out.y = yA;
      out.z = zA;
      out.fwdX = Math.cos(pA.yaw);
      out.fwdZ = -Math.sin(pA.yaw);
      out.rightX = pA.rightX;
      out.rightZ = pA.rightZ;
      out.yaw = pA.yaw;
      out.pitch = pA.pitch;
      return true;
    }

    const offB = SUBWAY_CAR_OFFSETS[idxB];
    const pB = evalGreenYardCarPose(yt.route, yt.s, offB, _yardPoseB);
    const locB = relAlong - offB;
    const xB = pB.carX + locB * pB.fwdX + relLat * pB.rightX;
    const yB = pB.carY + 1.02 + locB * pB.fwdY;
    const zB = pB.carZ + locB * pB.fwdZ + relLat * pB.rightZ;

    const dYaw = Math.atan2(Math.sin(pB.yaw - pA.yaw), Math.cos(pB.yaw - pA.yaw));
    const yaw = pA.yaw + dYaw * blendT;
    const pitch = THREE.MathUtils.lerp(pA.pitch, pB.pitch, blendT);
    const fwdX = Math.cos(yaw);
    const fwdZ = -Math.sin(yaw);

    out.x = THREE.MathUtils.lerp(xA, xB, blendT);
    out.y = THREE.MathUtils.lerp(yA, yB, blendT);
    out.z = THREE.MathUtils.lerp(zA, zB, blendT);
    out.fwdX = fwdX;
    out.fwdZ = fwdZ;
    out.rightX = -fwdZ;
    out.rightZ = fwdX;
    out.yaw = yaw;
    out.pitch = pitch;
    return true;
  };

  const _ewLoopPoseA: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  };
  const _ewLoopPoseB: MonoCarPose = { ..._ewLoopPoseA };

  const evalEwLoopRiderFrame = (
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    elapsed: number,
    relAlong: number,
    relLat: number,
    out: YardRiderFrame
  ): boolean => {
    const lineDir = getLineDirection(lineZ);
    const dirSign: 1 | -1 = track === 0 ? lineDir : (lineDir === 1 ? -1 : 1);
    const phaseOffset = track === 0 ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
    const seedPhase = getLineSeedPhase(lineZ);
    const tOrigin = elapsed + seedPhase + phaseOffset - trainId * LOCAL_HEADWAY;
    const params = getGreenLoopScheduleParams(lineZ, dirSign);
    if (!params || tOrigin <= params.tOriginDepart) return false;
    const tau = tOrigin - params.tOriginDepart;
    if (tau >= params.loopDur) return false;

    const motion = evalGreenLoopMotion(tau, params.loopDur, _greenLoopMotionScratch);
    const fromSouth = track === 1;
    const blendHalf = 0.55;
    const joins = [
      (SUBWAY_CAR_OFFSETS[0] + SUBWAY_CAR_OFFSETS[1]) * 0.5,
      (SUBWAY_CAR_OFFSETS[1] + SUBWAY_CAR_OFFSETS[2]) * 0.5,
      (SUBWAY_CAR_OFFSETS[2] + SUBWAY_CAR_OFFSETS[3]) * 0.5,
    ];
    let idxA = relAlong < joins[0] ? 0 : relAlong < joins[1] ? 1 : relAlong < joins[2] ? 2 : 3;
    let idxB = idxA;
    let blendT = 0;

    for (let j = 0; j < joins.length; j++) {
      const jPos = joins[j];
      if (Math.abs(relAlong - jPos) < blendHalf) {
        idxA = j;
        idxB = j + 1;
        const t = THREE.MathUtils.clamp((relAlong - (jPos - blendHalf)) / (2 * blendHalf), 0, 1);
        blendT = t * t * t * (10 + t * (-15 + 6 * t));
        break;
      }
    }

    const offA = SUBWAY_CAR_OFFSETS[idxA];
    const pA = evalGreenLoopCarPose(lineZ, params.maxAbsBx, dirSign, fromSouth, motion.s, offA, _ewLoopPoseA);
    const locA = relAlong - offA;
    const xA = pA.carX + locA * pA.fwdX + relLat * pA.rightX;
    const zA = pA.carZ + locA * pA.fwdZ + relLat * pA.rightZ;

    if (idxB === idxA || blendT <= 0) {
      out.x = xA;
      out.y = SUBWAY_TRAIN_FLOOR_WORLD_Y;
      out.z = zA;
      out.fwdX = pA.fwdX;
      out.fwdZ = pA.fwdZ;
      out.rightX = pA.rightX;
      out.rightZ = pA.rightZ;
      out.yaw = pA.yaw;
      out.pitch = 0;
      return true;
    }

    const offB = SUBWAY_CAR_OFFSETS[idxB];
    const pB = evalGreenLoopCarPose(lineZ, params.maxAbsBx, dirSign, fromSouth, motion.s, offB, _ewLoopPoseB);
    const locB = relAlong - offB;
    const xB = pB.carX + locB * pB.fwdX + relLat * pB.rightX;
    const zB = pB.carZ + locB * pB.fwdZ + relLat * pB.rightZ;
    const dYaw = Math.atan2(Math.sin(pB.yaw - pA.yaw), Math.cos(pB.yaw - pA.yaw));
    const yaw = pA.yaw + dYaw * blendT;
    const fwdX = Math.cos(yaw);
    const fwdZ = -Math.sin(yaw);

    out.x = THREE.MathUtils.lerp(xA, xB, blendT);
    out.y = SUBWAY_TRAIN_FLOOR_WORLD_Y;
    out.z = THREE.MathUtils.lerp(zA, zB, blendT);
    out.fwdX = fwdX;
    out.fwdZ = fwdZ;
    out.rightX = -fwdZ;
    out.rightZ = fwdX;
    out.yaw = yaw;
    out.pitch = 0;
    return true;
  };

  const getEwLoopHandoff = (
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    elapsed: number
  ): { track: 0 | 1; trainId: number; dirSign: 1 | -1 } | null => {
    const lineDir = getLineDirection(lineZ);
    const dirSign: 1 | -1 = track === 0 ? lineDir : (lineDir === 1 ? -1 : 1);
    const phaseOffset = track === 0 ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
    const seedPhase = getLineSeedPhase(lineZ);
    const tOrigin = elapsed + seedPhase + phaseOffset - trainId * LOCAL_HEADWAY;
    const params = getGreenLoopScheduleParams(lineZ, dirSign);
    if (!params) return null;
    if (tOrigin >= params.tOriginDepart + params.loopDur) {
      return {
        track: params.outTrack,
        trainId: trainId + params.deltaK,
        dirSign: dirSign === 1 ? -1 : 1,
      };
    }
    return null;
  };

  const _blueAudioPtScratch: BlueTrackPoint = {
    x: 0,
    z: 0,
    tx: -1,
    tz: 0,
    nx: 0,
    nz: -1,
    curvature: 0,
  };
  const makeBlueAudioEvaluator =
    (track: 0 | 1) =>
    (q: number, out?: MonoTrackPoint): MonoTrackPoint => {
      const res = out ?? _audioCurvePt;
      evalBlueTrackPoint(track, q, _blueAudioPtScratch);
      res.x = _blueAudioPtScratch.x;
      res.z = _blueAudioPtScratch.z;
      res.tx = _blueAudioPtScratch.tx;
      res.tz = _blueAudioPtScratch.tz;
      res.u = 0;
      res.v = 0;
      res.tu = 1;
      res.tv = 0;
      res.curvature = _blueAudioPtScratch.curvature;
      return res;
    };
  const evalBlueAudio0 = makeBlueAudioEvaluator(0);
  const evalBlueAudio1 = makeBlueAudioEvaluator(1);

  const update = (
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    stations: SubwayStationZone[],
    options?: {
      hideMonorails?: boolean;
      disableSurfaceHeadlights?: boolean;
      isOpenAirAt?: (x: number, y: number, z: number) => boolean;
      blueOnly?: boolean;
    }
  ): SubwayAudioStatus => {
    const hideMonorails = Boolean(options?.hideMonorails);
    const disableSurfaceHeadlights = Boolean(options?.disableSurfaceHeadlights);
    const isOpenAirAt = options?.isOpenAirAt;
    const blueOnly = Boolean(options?.blueOnly);
    const isSlotHeadlightOpenAir = (
      cabGroup: THREE.Group,
      beamOriginLocalX: number,
      beamOriginY: number,
      fallbackOpenAir: boolean
    ): boolean => {
      if (!isOpenAirAt) return fallbackOpenAir;
      const m = cabGroup.matrixWorld.elements;
      const hx = m[0] * beamOriginLocalX + m[4] * beamOriginY + m[12];
      const hy = m[1] * beamOriginLocalX + m[5] * beamOriginY + m[13];
      const hz = m[2] * beamOriginLocalX + m[6] * beamOriginY + m[14];
      return isOpenAirAt(hx, hy, hz);
    };
    activeTrainWinds.length = 0;
    for (let i = 0; i < POOL_SIZE; i++) {
      pool[i].group.visible = false;
    }
    for (let i = 0; i < GREEN_YARD_POOL_SIZE; i++) {
      yardPool[i].group.visible = false;
      yardHeadlightPool[i].intensity = 0;
    }
    for (let i = 0; i < DIAG_POOL_SIZE; i++) {
      redPool[i].group.visible = false;
    }
    for (let i = 0; i < BLUE_POOL_SIZE; i++) {
      bluePool[i].group.visible = false;
    }
    for (let i = 0; i < MONO_POOL_SIZE; i++) {
      monoPool[i].group.visible = false;
    }

    rankedStations.length = 0;
    if (!blueOnly) {
      for (let i = 0; i < stations.length; i++) {
        const z = stations[i];
        const dx = z.worldX - playerPos.x;
        const dz = z.worldZ - playerPos.z;
        rankedStations.push({ zone: z, distSq: dx * dx + dz * dz });
      }
      rankedStations.sort((a, b) => a.distSq - b.distSq);
    }

    let slotIdx = 0;
    let yardSlotIdx = 0;
    let redSlotIdx = 0;
    let blueSlotIdx = 0;
    let monoSlotIdx = 0;
    let nearestTrainDist = 999;
    let nearestIntensity = 0;
    let nearestPan = 0;
    let nearestClack = 0;
    let nearestIsElevated = false;
    let bestCurveScore = 0;
    let curveSqueal = 0;
    let curveGrind = 0;
    let curvePan = 0;
    let curvePitchFactor = 0;
    let curveIsElevated = false;

    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);

    const recordTrainAudioAndWind = (
      speedNorm: number,
      dirSign: 1 | -1,
      windY: number,
      fwdX: number,
      fwdZ: number,
      isElevated = false
    ) => {
      const toPlayerX = playerPos.x - _trainPos.x;
      const toPlayerZ = playerPos.z - _trainPos.z;
      if (
        speedNorm > 0.01 &&
        toPlayerX * toPlayerX + toPlayerZ * toPlayerZ <= 95 * 95 &&
        activeTrainWinds.length < trainWindPool.length
      ) {
        const w = trainWindPool[activeTrainWinds.length];
        w.x = _trainPos.x;
        w.y = windY;
        w.z = _trainPos.z;
        w.fwdX = fwdX * dirSign;
        w.fwdZ = fwdZ * dirSign;
        w.speedNorm = speedNorm;
        activeTrainWinds.push(w);
      }
      const proj = THREE.MathUtils.clamp(toPlayerX * fwdX + toPlayerZ * fwdZ, -21, 21);
      _closestPt.set(_trainPos.x + fwdX * proj, _trainPos.y, _trainPos.z + fwdZ * proj);

      const dist = _closestPt.distanceTo(playerPos);
      const motionScale = 0.14 + 0.72 * speedNorm;
      const nearRef = isElevated ? 6 : 3;
      const maxAudibleSpan = isElevated ? 115 : 68;
      const rawInt = THREE.MathUtils.clamp(1 - (dist - nearRef) / maxAudibleSpan, 0, 1) * motionScale;

      if (rawInt > nearestIntensity || dist < nearestTrainDist) {
        if (dist < nearestTrainDist) nearestTrainDist = dist;
        if (rawInt > nearestIntensity) {
          nearestIntensity = rawInt;
          nearestIsElevated = isElevated;
          const dx = _closestPt.x - playerPos.x;
          const dz = _closestPt.z - playerPos.z;
          const horiz = Math.max(1, Math.hypot(dx, dz));
          nearestPan = THREE.MathUtils.clamp((dx * rightX + dz * rightZ) / horiz, -1, 1);
          nearestClack =
            THREE.MathUtils.clamp(1 - (dist - nearRef) / maxAudibleSpan, 0, 1) *
            (0.85 * speedNorm);
        }
      }
    };

    const recordCurvedTrainAudio = (
      qCenter: number,
      carOffsets: readonly number[],
      halfLoop: number,
      maxCarSpan: number,
      trackEvalFn: (q: number, out?: MonoTrackPoint) => MonoTrackPoint,
      refCurvature: number,
      railY: number,
      speedNorm: number,
      isElevated: boolean
    ) => {
      if (speedNorm < 0.03 || Math.abs(qCenter) > halfLoop + maxCarSpan) return;

      let maxK = 0;
      let sumK = 0;
      let bestCurvedDistSq = Infinity;
      let bestX = 0;
      let bestZ = 0;

      for (let i = 0; i < carOffsets.length; i++) {
        const pt = trackEvalFn(qCenter + carOffsets[i], _audioCurvePt);
        const kNorm = THREE.MathUtils.clamp(Math.abs(pt.curvature) / refCurvature, 0, 1);
        sumK += kNorm;
        if (kNorm > maxK) maxK = kNorm;
        if (kNorm > 0.05) {
          const dx = pt.x - playerPos.x;
          const dy = railY - playerPos.y;
          const dz = pt.z - playerPos.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < bestCurvedDistSq) {
            bestCurvedDistSq = dSq;
            bestX = pt.x;
            bestZ = pt.z;
          }
        }
      }
      if (maxK <= 0.01 || bestCurvedDistSq === Infinity) return;

      const dist = Math.sqrt(bestCurvedDistSq);
      const curveFactor = 0.55 * maxK + 0.45 * (sumK / carOffsets.length);
      const prox = isElevated
        ? Math.pow(THREE.MathUtils.clamp(1 - (dist - 8) / 127, 0, 1), 1.3)
        : Math.pow(THREE.MathUtils.clamp(1 - (dist - 4) / 78, 0, 1), 1.35);
      if (prox <= 0.002) return;

      const grindSpeed = THREE.MathUtils.smoothstep(speedNorm, 0.04, 0.35);
      const squealSpeed = THREE.MathUtils.smoothstep(speedNorm, 0.08, 0.45);
      const grind = THREE.MathUtils.clamp(prox * curveFactor * grindSpeed, 0, 1);
      const squeal = THREE.MathUtils.clamp(
        prox * curveFactor * squealSpeed * (0.78 + 0.22 * maxK),
        0,
        1
      );
      const score = Math.max(grind, squeal);
      if (score > bestCurveScore) {
        bestCurveScore = score;
        curveSqueal = squeal;
        curveGrind = grind;
        curveIsElevated = isElevated;
        curvePitchFactor = THREE.MathUtils.clamp(
          (isElevated ? 0.52 : 0.24) + 0.34 * maxK + 0.24 * speedNorm,
          0,
          1
        );
        const dx = bestX - playerPos.x;
        const dz = bestZ - playerPos.z;
        const horiz = Math.max(1, Math.hypot(dx, dz));
        curvePan = THREE.MathUtils.clamp((dx * rightX + dz * rightZ) / horiz, -1, 1);
      }
    };

    if (!blueOnly) {
    // 1. Continuous per-line E-W Green IRT Trains (y = -7.02)
    activeEwLineZs.length = 0;
    for (let i = 0; i < stations.length; i++) {
      const wz = stations[i].worldZ;
      if (!activeEwLineZs.includes(wz)) activeEwLineZs.push(wz);
    }
    if (playerPos.y < 0.15) {
      const nearLineZ =
        (Math.min(0, Math.round(playerPos.z / STATION_SPACING)) * STATION_SPACING) || 0;
      if (Math.abs(playerPos.z - nearLineZ) < 60 && !activeEwLineZs.includes(nearLineZ)) {
        activeEwLineZs.push(nearLineZ);
      }
    }
    if (
      Math.abs(playerPos.z - 9.4) < 85 &&
      (Math.abs(playerPos.x - 532.5) < 210 || Math.abs(playerPos.x - 867.5) < 210) &&
      !activeEwLineZs.includes(0)
    ) {
      activeEwLineZs.push(0);
    }

    let ewCandCount = 0;
    ewVisibleCandidates.length = 0;
    for (let lIdx = 0; lIdx < activeEwLineZs.length; lIdx++) {
      const lineZ = activeEwLineZs[lIdx];
      const lineDir = getLineDirection(lineZ);
      const stationSeedPhase = getLineSeedPhase(lineZ);
      const playerUndergroundOnLine =
        playerPos.y < 0.15 && Math.abs(playerPos.z - lineZ) < 55;

      for (let track = 0; track < 2; track++) {
        const isNorthTrack = track === 0;
        const dirSign: 1 | -1 = isNorthTrack ? lineDir : (lineDir === 1 ? -1 : 1);
        const phaseOffset = isNorthTrack ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
        const localZ = isNorthTrack ? SUBWAY_TRACK_LOCAL_Z : SUBWAY_SOUTH_TRACK_LOCAL_Z;
        const trainZ = lineZ + localZ;

        const gCenter = (playerPos.x * dirSign) / STATION_SPACING;
        const idCenter =
          (elapsed + stationSeedPhase + phaseOffset - gCenter * LOCAL_RUN_DUR) / LOCAL_HEADWAY;
        const minId = Math.floor(idCenter) - 2;
        const maxId = Math.ceil(idCenter) + 2;

        for (let trainId = minId; trainId <= maxId; trainId++) {
          const lineBz = Math.round(lineZ / GRID_STEP);
          const maxAbsBx = getGreenLineMaxAbsBx(lineBz);
          if (maxAbsBx < 0) {
            continue;
          }
          const tOrigin = elapsed + stationSeedPhase + phaseOffset - trainId * LOCAL_HEADWAY;
          const gMax = maxAbsBx / 2;
          if (
            tOrigin < (-gMax + 0.32) * LOCAL_RUN_DUR ||
            tOrigin > (gMax + 0.68) * LOCAL_RUN_DUR
          ) {
            continue;
          }

          const phaseSeed = getTrainRockPhaseSeed('ew', lineZ, track as 0 | 1, trainId);
          const motion = evalGreenLineCorridorMotion(
            lineBz,
            dirSign,
            tOrigin,
            phaseSeed,
            _ewCorridorMotionScratch
          );
          const trainX = motion.worldX + motion.shudderAlong * dirSign;
          const centerDipY = evalGreenRiverTunnelDip(trainX, lineBz, _ewDipScratchA).dipY;
          const trainY = -7.02 + centerDipY + motion.shudderY;

          if (
            lineZ === 0 &&
            ((trainX > 490.0 && trainX < 910.0) ||
              greenYardSim.hasActiveMainlineTrain(track as 0 | 1, trainId))
          ) {
            continue;
          }

          const dxT = trainX - playerPos.x;
          const dzT = trainZ - playerPos.z;
          const distSqT = dxT * dxT + dzT * dzT;

          if (distSqT <= 185 * 185) {
            _trainPos.set(trainX, trainY, trainZ);
            recordTrainAudioAndWind(
              motion.speedNorm,
              dirSign,
              -4.4 + centerDipY,
              1,
              0
            );
          }

          if (distSqT > 290 * 290) continue;

          let canRender =
            playerUndergroundOnLine ||
            (lineZ === 0 &&
              Math.abs(playerPos.z - 9.4) < 85 &&
              ((Math.abs(trainX - 490.0) < 95 && Math.abs(playerPos.x - 532.5) < 210) ||
                (Math.abs(trainX - 910.0) < 95 && Math.abs(playerPos.x - 867.5) < 210)));

          if (!canRender) {
            for (let sIdx = 0; sIdx < stations.length; sIdx++) {
              const st = stations[sIdx];
              if (
                st.worldZ === lineZ &&
                st.isUndergroundVisible &&
                Math.abs(st.worldX - trainX) < 135
              ) {
                canRender = true;
                break;
              }
            }
          }
          if (!canRender) continue;

          _trainSphere.center.set(trainX, -5.4 + centerDipY, trainZ);
          _trainSphere.radius = 52;
          if (distSqT > 85 * 85 && !frustum.intersectsSphere(_trainSphere)) continue;

          if (ewCandCount >= ewCandidatePool.length) continue;
          const cand = ewCandidatePool[ewCandCount++];
          cand.lineZ = lineZ;
          cand.lineBz = lineBz;
          cand.track = track as 0 | 1;
          cand.dirSign = dirSign;
          cand.trainId = trainId;
          cand.trainX = trainX;
          cand.trainY = trainY;
          cand.trainZ = trainZ;
          cand.centerDipY = centerDipY;
          cand.distSq = distSqT;
          cand.speedNorm = motion.speedNorm;
          cand.doorOpen = motion.doorOpen;
          cand.accelNorm = motion.accelNorm;
          cand.phaseSeed = phaseSeed;
          cand.shudderRollRad = motion.shudderRollRad;
          cand.shudderAlong = motion.shudderAlong;
          cand.shudderPitchRad = motion.shudderPitchRad;
          ewVisibleCandidates.push(cand);
        }
      }
    }

    if (ewVisibleCandidates.length > 1) {
      ewVisibleCandidates.sort((a, b) => a.distSq - b.distSq);
    }

    const ewRenderCount = Math.min(POOL_SIZE, ewVisibleCandidates.length);
    for (let i = 0; i < ewRenderCount; i++) {
      const c = ewVisibleCandidates[i];
      const mySlotIdx = slotIdx++;
      const slot = pool[mySlotIdx];
      slot.group.visible = true;
      slot.group.position.set(c.trainX, c.trainY, c.trainZ);
      slot.group.rotation.set(0, c.dirSign < 0 ? Math.PI : 0, 0);
      for (let cIdx = 0; cIdx < 4; cIdx++) {
        const carRock = evalSubwayCarRock(
          elapsed,
          c.speedNorm,
          c.phaseSeed,
          c.shudderRollRad,
          cIdx,
          _rockScratch
        );
        const localRoll = carRock.rollRad * c.dirSign;
        const localLat = carRock.lateralOffset * c.dirSign;
        const carLocalX = SUBWAY_CAR_OFFSETS[cIdx];
        const rearLocalX = carLocalX - SUBWAY_BOGIE_HALF_BASE;
        const frontLocalX = carLocalX + SUBWAY_BOGIE_HALF_BASE;
        const rearDip = evalGreenRiverTunnelDip(
          c.trainX + rearLocalX * c.dirSign,
          c.lineBz,
          _ewDipScratchA
        );
        const frontDip = evalGreenRiverTunnelDip(
          c.trainX + frontLocalX * c.dirSign,
          c.lineBz,
          _ewDipScratchB
        );
        const carMidDipY = 0.5 * (rearDip.dipY + frontDip.dipY);
        const carPitch = Math.atan2(frontDip.dipY - rearDip.dipY, SUBWAY_BOGIE_HALF_BASE * 2);
        const car = slot.cars[cIdx];
        car.position.set(carLocalX, carMidDipY - c.centerDipY, localLat);
        car.rotation.set(localRoll, 0, carPitch);
        if (slot.bogies.length === 8) {
          const rearBogie = slot.bogies[cIdx * 2];
          rearBogie.position.set(rearLocalX, rearDip.dipY - c.centerDipY, 0);
          rearBogie.rotation.set(0, 0, Math.atan(rearDip.slopeX * c.dirSign));
          const frontBogie = slot.bogies[cIdx * 2 + 1];
          frontBogie.position.set(frontLocalX, frontDip.dipY - c.centerDipY, 0);
          frontBogie.rotation.set(0, 0, Math.atan(frontDip.slopeX * c.dirSign));
        }
        // Pivot overhead strap hangers against car sway and longitudinal accel
        updateCarStrapSet(
          slot.carStraps[cIdx],
          elapsed,
          c.speedNorm,
          c.phaseSeed,
          cIdx,
          localRoll,
          localLat,
          c.dirSign,
          c.shudderRollRad,
          c.shudderAlong,
          c.shudderPitchRad,
          c.accelNorm,
          0,
          1.0
        );
      }
      for (let gIdx = 0; gIdx < slot.gangways.length; gIdx++) {
        updateDynamicTrainBellows(
          slot.gangways[gIdx],
          slot.cars[gIdx],
          slot.cars[gIdx + 1],
          SUBWAY_BELLOWS_SPEC
        );
      }
      // Open platform-facing doors: Track 0 faces north platform (-Z), Track 1 faces south platform (+Z)
      const platformOnPlusZ = c.track === 0 ? c.dirSign < 0 : c.dirSign > 0;
      updateSlotDoors(slot, c.doorOpen, platformOnPlusZ);
      slot.group.updateMatrixWorld();
      const inOpenAir = isSlotHeadlightOpenAir(
        slot.cars[3],
        slot.beamOriginLocalX,
        slot.beamOriginY,
        false
      );
      const showHeadlight = !disableSurfaceHeadlights || !inOpenAir;
      headlightPool[mySlotIdx].intensity = showHeadlight ? 2.65 : 0;
      if (slot.beamMesh) {
        slot.beamMesh.visible = showHeadlight;
      }
    }

    // 2. 45° Diagonal Red Line Trains + Harbourfront Loop + NW Curved Ramp & Surface Turnaround Yard
    const playerDiagU = playerPos.x * DIAG_FWD_X + playerPos.z * DIAG_FWD_Z;
    const playerDiagV = playerPos.x * DIAG_SIDE_X + playerPos.z * DIAG_SIDE_Z;
    const nearRedYardCorridor =
      playerPos.x >= (RED_YARD_LOOP_BX - 2.5) * GRID_STEP &&
      playerPos.x <= (RED_YARD_PORTAL_BX + 3.5) * GRID_STEP &&
      Math.abs(playerPos.z - RED_YARD_ROW_Z) <= 220;
    let redCanRender = playerPos.y < -4.5;
    if (!redCanRender) {
      for (let i = 0; i < rankedStations.length; i++) {
        if (
          rankedStations[i].zone.hasDiagonalLowerLevel &&
          rankedStations[i].zone.isUndergroundVisible
        ) {
          redCanRender = true;
          break;
        }
      }
    }
    if (
      !redCanRender &&
      (Math.hypot(playerPos.x - RED_LOOP_CENTER_X, playerPos.z - RED_LOOP_CENTER_Z) < 95 ||
        nearRedYardCorridor)
    ) {
      redCanRender = true;
    }

    if ((Math.abs(playerDiagV) <= 240 && playerDiagU <= 240) || nearRedYardCorridor) {
      const processRedTrain = (trainId: number) => {
        const rState = evalDiagTrainById(0, trainId, elapsed, _redStateScratch);
        const dxR = rState.worldX - playerPos.x;
        const dzR = rState.worldZ - playerPos.z;
        const distSqR = dxR * dxR + dzR * dzR;
        if (distSqR > 480 * 480) return;

        const effCenterFloorY = rState.floorY;
        const floorBaseY = effCenterFloorY + rState.pivotYOffset + rState.shudderY;
        const qEff = rState.q ?? 0;
        if (distSqR <= 220 * 220) {
          _trainPos.set(rState.worldX, floorBaseY, rState.worldZ);
          recordTrainAudioAndWind(
            rState.speedNorm,
            1,
            effCenterFloorY + 1.6,
            rState.fwdX,
            rState.fwdZ,
            false
          );
          recordCurvedTrainAudio(
            qEff,
            SUBWAY_CAR_OFFSETS,
            Infinity,
            21.0,
            evalRedTrackPoint,
            0.05,
            floorBaseY,
            rState.speedNorm,
            false
          );
        }

        if (!redCanRender || redSlotIdx >= DIAG_POOL_SIZE) return;
        _trainSphere.center.set(rState.worldX, effCenterFloorY + 0.6, rState.worldZ);
        _trainSphere.radius = 32;
        if (distSqR > 85 * 85 && !frustum.intersectsSphere(_trainSphere)) return;

        const myRedSlotIdx = redSlotIdx++;
        const slot = redPool[myRedSlotIdx];
        slot.group.visible = true;

        for (let cIdx = 0; cIdx < 4; cIdx++) {
          const offset = SUBWAY_CAR_OFFSETS[cIdx];
          const qCar = qEff + offset;
          const pose = evalRedCarPoseOnTrack(qEff, offset, _redCarPoseScratch);
          const car = slot.cars[cIdx];
          const carRock = evalSubwayCarRock(
            elapsed,
            rState.speedNorm,
            rState.phaseSeed,
            rState.brakeRollRad,
            cIdx,
            _rockScratch
          );
          const localRoll = carRock.rollRad;
          const localLat = carRock.lateralOffset;
          const rearBaseY =
            evalRedTrackFloorY(qCar - SUBWAY_BOGIE_HALF_BASE) +
            rState.pivotYOffset +
            rState.shudderY;
          const frontBaseY =
            evalRedTrackFloorY(qCar + SUBWAY_BOGIE_HALF_BASE) +
            rState.pivotYOffset +
            rState.shudderY;
          const carBaseY = (rearBaseY + frontBaseY) * 0.5;
          const carPitch = Math.atan2(frontBaseY - rearBaseY, SUBWAY_BOGIE_HALF_BASE * 2);

          car.position.set(
            pose.carX + localLat * pose.rightX,
            carBaseY,
            pose.carZ + localLat * pose.rightZ
          );
          car.rotation.set(localRoll, pose.yaw, carPitch);
          // Pivot overhead strap hangers against car sway, loop centrifugal force, and longitudinal accel
          const redSpeedMps = rState.speedNorm * RED_MAX_SPEED;
          const redCentrifugalRotX = THREE.MathUtils.clamp(
            (pose.curvature * redSpeedMps * redSpeedMps) / 9.81,
            -0.14,
            0.14
          );
          updateCarStrapSet(
            slot.carStraps[cIdx],
            elapsed,
            rState.speedNorm,
            rState.phaseSeed,
            cIdx,
            localRoll,
            localLat,
            1,
            rState.brakeRollRad,
            rState.shudderAlong,
            rState.shudderPitchRad,
            rState.accelNorm,
            redCentrifugalRotX,
            1.0
          );

          const rearBogie = slot.bogies[cIdx * 2];
          rearBogie.position.set(pose.rearBogieX, rearBaseY, pose.rearBogieZ);
          rearBogie.rotation.set(0, pose.rearBogieYaw, carPitch);

          const frontBogie = slot.bogies[cIdx * 2 + 1];
          frontBogie.position.set(pose.frontBogieX, frontBaseY, pose.frontBogieZ);
          frontBogie.rotation.set(0, pose.frontBogieYaw, carPitch);
        }

        for (let gIdx = 0; gIdx < 3; gIdx++) {
          updateDynamicTrainBellows(
            slot.gangways[gIdx],
            slot.cars[gIdx],
            slot.cars[gIdx + 1],
            SUBWAY_BELLOWS_SPEC
          );
        }

        if (Math.abs(slot.lastDoorOpen - rState.doorOpen) >= 0.0005) {
          slot.lastDoorOpen = rState.doorOpen;
          const nearSlide = rState.doorOpen * 0.64;
          for (let cIdx = 0; cIdx < 4; cIdx++) {
            updateDoorSetMatrices(slot.carDoors[cIdx], nearSlide, 0);
          }
        }
        slot.group.updateMatrixWorld();
        const redInOpenAir = isSlotHeadlightOpenAir(
          slot.cars[3],
          slot.beamOriginLocalX,
          slot.beamOriginY,
          slot.cars[3].position.y >= -1.2
        );
        const showRedHeadlight = !disableSurfaceHeadlights || !redInOpenAir;
        redHeadlightPool[myRedSlotIdx].isUnderground = slot.cars[3].position.y < -1.2;
        redHeadlightPool[myRedSlotIdx].intensity = showRedHeadlight ? 2.65 : 0;
        if (slot.beamMesh) {
          slot.beamMesh.visible = showRedHeadlight;
        }
      };

      for (let id = 0; id < RED_TRAIN_COUNT; id++) {
        processRedTrain(id);
      }
    }
    }

    // 2b. Deep Grand Loop Blue Line Articulated Trains (y = -24.0, curved Union vault + alternating island/side stations)
    if (playerPos.y < -12.0) {
      const _blueStateScratch = _redStateScratch;

      for (let trk = 0; trk < 2; trk++) {
        const track = trk as 0 | 1;
        const audioEval = track === 0 ? evalBlueAudio0 : evalBlueAudio1;
        for (let id = 0; id < BLUE_TRAINS_PER_TRACK; id++) {
          const bState = evalBlueRideableTrainById(track, id, elapsed, _blueStateScratch);
          const dxB = bState.worldX - playerPos.x;
          const dzB = bState.worldZ - playerPos.z;
          const distSqB = dxB * dxB + dzB * dzB;
          if (distSqB > 360 * 360) continue;

          const qEff = bState.q ?? 0;
          const baseY = BLUE_FLOOR_Y + bState.pivotYOffset;
          if (distSqB <= 220 * 220) {
            _trainPos.set(bState.worldX, baseY, bState.worldZ);
            recordTrainAudioAndWind(
              bState.speedNorm,
              1,
              BLUE_FLOOR_Y + 1.6,
              bState.fwdX,
              bState.fwdZ,
              false
            );
            recordCurvedTrainAudio(
              qEff,
              SUBWAY_CAR_OFFSETS,
              Infinity,
              21.0,
              audioEval,
              0.045,
              baseY,
              bState.speedNorm,
              false
            );
          }

          if (blueSlotIdx >= BLUE_POOL_SIZE) continue;
          _trainSphere.center.set(bState.worldX, BLUE_FLOOR_Y + 0.6, bState.worldZ);
          _trainSphere.radius = 32;
          if (distSqB > 85 * 85 && !frustum.intersectsSphere(_trainSphere)) continue;

          const slot = bluePool[blueSlotIdx++];
          slot.group.visible = true;

          for (let cIdx = 0; cIdx < 4; cIdx++) {
            const offset = SUBWAY_CAR_OFFSETS[cIdx];
            const pose = evalBlueCarPoseOnTrack(track, qEff, offset, _redCarPoseScratch);
            const car = slot.cars[cIdx];
            const carRock = evalSubwayCarRock(
              elapsed,
              bState.speedNorm,
              bState.phaseSeed,
              0,
              cIdx,
              _rockScratch
            );
            const localRoll = carRock.rollRad;
            const localLat = carRock.lateralOffset;

            car.position.set(
              pose.carX + localLat * pose.rightX,
              baseY,
              pose.carZ + localLat * pose.rightZ
            );
            car.rotation.set(localRoll, pose.yaw, 0);

            const blueSpeedMps = bState.speedNorm * BLUE_CRUISE_SPEED;
            const blueCentrifugalRotX = THREE.MathUtils.clamp(
              (pose.curvature * blueSpeedMps * blueSpeedMps) / 9.81,
              -0.14,
              0.14
            );
            updateCarStrapSet(
              slot.carStraps[cIdx],
              elapsed,
              bState.speedNorm,
              bState.phaseSeed,
              cIdx,
              localRoll,
              localLat,
              1,
              0,
              0,
              0,
              0,
              blueCentrifugalRotX,
              1.0
            );

            const rearBogie = slot.bogies[cIdx * 2];
            rearBogie.position.set(pose.rearBogieX, baseY, pose.rearBogieZ);
            rearBogie.rotation.set(0, pose.rearBogieYaw, 0);

            const frontBogie = slot.bogies[cIdx * 2 + 1];
            frontBogie.position.set(pose.frontBogieX, baseY, pose.frontBogieZ);
            frontBogie.rotation.set(0, pose.frontBogieYaw, 0);
          }

          for (let gIdx = 0; gIdx < 3; gIdx++) {
            updateDynamicTrainBellows(
              slot.gangways[gIdx],
              slot.cars[gIdx],
              slot.cars[gIdx + 1],
              SUBWAY_BELLOWS_SPEC
            );
          }

          const dSide = bState.openDoorSide;
          const nearOpen = dSide === 'minus' || dSide === 'both' ? bState.doorOpen : 0;
          const farOpen = dSide === 'plus' || dSide === 'both' ? bState.doorOpen : 0;
          if (
            Math.abs((slot.lastDoorNear ?? -1) - nearOpen) >= 0.0005 ||
            Math.abs((slot.lastDoorFar ?? -1) - farOpen) >= 0.0005
          ) {
            slot.lastDoorNear = nearOpen;
            slot.lastDoorFar = farOpen;
            slot.lastDoorOpen = Math.max(nearOpen, farOpen);
            const nearSlide = nearOpen * 0.64;
            const farSlide = farOpen * 0.64;
            for (let cIdx = 0; cIdx < 4; cIdx++) {
              updateDoorSetMatrices(slot.carDoors[cIdx], nearSlide, farSlide);
            }
          }
          slot.group.updateMatrixWorld();
        }
      }
    }

    if (blueOnly) {
      return {
        nearestTrainDist,
        pan: nearestPan,
        trainIntensity: nearestIntensity,
        clackIntensity: nearestClack,
        isNearestElevated: nearestIsElevated,
        curveSqueal,
        curveGrind,
        curvePan,
        curvePitchFactor,
        curveIsElevated,
      };
    }

    // 3. Elevated 45° Yellow Line Hanging Monorail Trains + Harbor & Country Turnaround Loops
    const playerU = playerPos.x * MONO_FWD_X + playerPos.z * MONO_FWD_Z;
    const playerV = playerPos.x * MONO_SIDE_X + playerPos.z * MONO_SIDE_Z;
    if (Math.abs(playerV) <= 280 && playerU >= -340) {
      const monoFleet = getMonoFleetInfo();

      const processMonoTrain = (trainId: number) => {
        const mState = evalMonoTrainById(0, trainId, elapsed, _monoStateScratch);
        const dxM = mState.worldX - playerPos.x;
        const dzM = mState.worldZ - playerPos.z;
        const distSqM = dxM * dxM + dzM * dzM;
        if (distSqM > 480 * 480) return;
        const qEff = mState.q ?? 0;
        const railY = MONO_RAIL_Y + mState.shudderY;
        if (distSqM <= 320 * 320) {
          _trainPos.set(mState.worldX, railY, mState.worldZ);
          recordTrainAudioAndWind(
            mState.speedNorm,
            1,
            MONO_FLOOR_Y + 1.5,
            mState.fwdX,
            mState.fwdZ,
            true
          );
          recordCurvedTrainAudio(
            qEff,
            MONO_CAR_OFFSETS,
            Infinity,
            16.0,
            evalMonoTrackPoint,
            0.038,
            MONO_RAIL_Y,
            mState.speedNorm,
            true
          );
        }

        if (hideMonorails || monoSlotIdx >= MONO_POOL_SIZE) return;
        _trainSphere.center.set(mState.worldX, MONO_FLOOR_Y + 1.8, mState.worldZ);
        _trainSphere.radius = 28;
        if (dxM * dxM + dzM * dzM > 85 * 85 && !frustum.intersectsSphere(_trainSphere)) return;

        const slot = monoPool[monoSlotIdx++];
        slot.group.visible = true;
        const speedMps = mState.speedNorm * MONO_MAX_SPEED;

        for (let cIdx = 0; cIdx < 3; cIdx++) {
          const offset = MONO_CAR_OFFSETS[cIdx];
          const pose = evalMonoCarPoseOnTrack(qEff, offset, _monoCarPoseScratch);
          const car = slot.cars[cIdx];
          const localRoll = evalMonoCarRock(
            elapsed,
            mState.speedNorm,
            mState.phaseSeed,
            mState.brakeRollRad,
            cIdx
          );
          const carBank = evalMonoSmoothBank(qEff + offset, speedMps);
          const totalCarRoll = carBank + localRoll;
          car.position.set(pose.carX, railY, pose.carZ);
          car.rotation.set(totalCarRoll, pose.yaw, 0);
          // Pivot overhead strap hangers against car roll, banking, and longitudinal accel
          updateCarStrapSet(
            slot.carStraps[cIdx],
            elapsed,
            mState.speedNorm,
            mState.phaseSeed,
            cIdx,
            totalCarRoll,
            0,
            1,
            mState.brakeRollRad,
            mState.shudderAlong,
            mState.shudderPitchRad,
            mState.accelNorm,
            0,
            0.78
          );

          const rearBogie = slot.bogies[cIdx * 2];
          rearBogie.position.set(pose.rearBogieX, railY, pose.rearBogieZ);
          rearBogie.rotation.set(0, pose.rearBogieYaw, 0);

          const frontBogie = slot.bogies[cIdx * 2 + 1];
          frontBogie.position.set(pose.frontBogieX, railY, pose.frontBogieZ);
          frontBogie.rotation.set(0, pose.frontBogieYaw, 0);
        }

        for (let gIdx = 0; gIdx < 2; gIdx++) {
          updateDynamicTrainBellows(
            slot.gangways[gIdx],
            slot.cars[gIdx],
            slot.cars[gIdx + 1],
            MONO_BELLOWS_SPEC
          );
        }

        if (Math.abs(slot.lastDoorOpen - mState.doorOpen) >= 0.0005) {
          slot.lastDoorOpen = mState.doorOpen;
          const slide = mState.doorOpen * 0.64;
          for (let cIdx = 0; cIdx < 3; cIdx++) {
            updateDoorSetMatrices(slot.carDoors[cIdx], slide, 0);
          }
        }
        if (slot.beamMesh) {
          slot.beamMesh.visible = !disableSurfaceHeadlights;
        }
        slot.group.updateMatrixWorld();
      };

      for (let id = 0; id < monoFleet.trainCount; id++) {
        processMonoTrain(id);
      }
    }

    // 4. Green Line Switching Yard Trains (10 surface tracks <-> sloped open-cut portal ramps <-> E-W subway)
    const yardTrains = greenYardSim.getTrains();
    for (let yIdx = 0; yIdx < yardTrains.length; yIdx++) {
      const yt = yardTrains[yIdx];
      const sample = evalGreenYardRouteAtS(yt.route, yt.s, _yardRouteSample);
      const dxY = sample.x - playerPos.x;
      const dzY = sample.z - playerPos.z;
      const distSqY = dxY * dxY + dzY * dzY;
      const speedNorm = Math.min(1, yt.speed / GREEN_YARD_SEAM_SPEED);

      if (distSqY <= 220 * 220 && speedNorm > 0.01) {
        const xzLen = Math.hypot(sample.tx, sample.tz) || 1;
        _trainPos.set(sample.x, sample.y + 1.02, sample.z);
        recordTrainAudioAndWind(
          speedNorm,
          1,
          sample.y + 2.6,
          sample.tx / xzLen,
          sample.tz / xzLen,
          false
        );
        _activeYardAudioRoute = yt.route;
        recordCurvedTrainAudio(
          yt.s,
          SUBWAY_CAR_OFFSETS,
          Infinity,
          21.0,
          _evalActiveYardAudioPt,
          0.04,
          sample.y,
          speedNorm,
          false
        );
      }

      if (yardSlotIdx >= GREEN_YARD_POOL_SIZE || distSqY > 350 * 350) continue;
      _trainSphere.center.set(sample.x, sample.y + 2.0, sample.z);
      _trainSphere.radius = 44;
      if (distSqY > 85 * 85 && !frustum.intersectsSphere(_trainSphere)) continue;

      const mySlotIdx = yardSlotIdx++;
      const slot = yardPool[mySlotIdx];
      slot.group.visible = true;
      const phaseSeed = getTrainRockPhaseSeed('ew', 0, yt.route.mainlineTrack, yt.mainlineTrainId);
      const rockScale = Math.min(1, speedNorm * 8);
      const speedMps = yt.speed;

      for (let cIdx = 0; cIdx < 4; cIdx++) {
        const offset = SUBWAY_CAR_OFFSETS[cIdx];
        const pose = evalGreenYardCarPose(yt.route, yt.s, offset, _yardCarPoseScratch);
        const car = slot.cars[cIdx];
        const carRock = evalSubwayCarRock(elapsed, speedNorm, phaseSeed, 0, cIdx, _rockScratch);
        const localRoll = carRock.rollRad * rockScale * yt.facingDir;
        const localLat = carRock.lateralOffset * rockScale * yt.facingDir;
        car.position.set(
          pose.carX + localLat * pose.rightX,
          pose.carY,
          pose.carZ + localLat * pose.rightZ
        );
        car.rotation.set(localRoll, pose.yaw, pose.pitch);

        const centRotX = THREE.MathUtils.clamp(
          -(speedMps * speedMps * pose.curvature) / 9.81,
          -0.25,
          0.25
        );
        updateCarStrapSet(
          slot.carStraps[cIdx],
          elapsed,
          speedNorm,
          phaseSeed,
          cIdx,
          localRoll,
          localLat,
          1,
          0,
          0,
          0,
          yt.accelNorm,
          centRotX,
          0.85 * rockScale
        );

        const rearBogie = slot.bogies[cIdx * 2];
        rearBogie.position.set(pose.rearBogieX, pose.rearBogieY, pose.rearBogieZ);
        rearBogie.rotation.set(0, pose.rearBogieYaw, pose.rearBogiePitch);

        const frontBogie = slot.bogies[cIdx * 2 + 1];
        frontBogie.position.set(pose.frontBogieX, pose.frontBogieY, pose.frontBogieZ);
        frontBogie.rotation.set(0, pose.frontBogieYaw, pose.frontBogiePitch);
      }

      for (let gIdx = 0; gIdx < 3; gIdx++) {
        updateDynamicTrainBellows(
          slot.gangways[gIdx],
          slot.cars[gIdx],
          slot.cars[gIdx + 1],
          SUBWAY_BELLOWS_SPEC
        );
      }

      if (slot.lastLightsOn !== yt.lightsOn) {
        slot.lastLightsOn = yt.lightsOn;
        if (slot.litMeshes) {
          for (let li = 0; li < slot.litMeshes.length; li++) {
            slot.litMeshes[li].visible = yt.lightsOn;
          }
        }
      }

      const slide = yt.doorOpen * 0.64;
      const nearSlide = slide;
      const farSlide = yt.platformOnlyDoors ? 0 : slide;
      if (
        Math.abs((slot.lastDoorNear ?? -1) - nearSlide) >= 0.0005 ||
        Math.abs((slot.lastDoorFar ?? -1) - farSlide) >= 0.0005
      ) {
        slot.lastDoorNear = nearSlide;
        slot.lastDoorFar = farSlide;
        slot.lastDoorOpen = yt.doorOpen;
        for (let cIdx = 0; cIdx < 4; cIdx++) {
          updateDoorSetMatrices(slot.carDoors[cIdx], nearSlide, farSlide);
        }
      }

      slot.group.updateMatrixWorld();

      const yardInOpenAir = isSlotHeadlightOpenAir(
        slot.cars[3],
        slot.beamOriginLocalX,
        slot.beamOriginY,
        slot.cars[3].position.y >= -1.2
      );
      const showYardHeadlight = yt.lightsOn && (!disableSurfaceHeadlights || !yardInOpenAir);
      if (slot.beamMesh) {
        slot.beamMesh.visible = showYardHeadlight;
      }

      const hl = yardHeadlightPool[mySlotIdx];
      if (showYardHeadlight) {
        const cabM = slot.cars[3].matrixWorld.elements;
        const bx = slot.beamOriginLocalX;
        const by = slot.beamOriginY;
        hl.origin.set(
          cabM[0] * bx + cabM[4] * by + cabM[12],
          cabM[1] * bx + cabM[5] * by + cabM[13],
          cabM[2] * bx + cabM[6] * by + cabM[14]
        );
        hl.direction.set(cabM[0], cabM[1], cabM[2]).normalize();
        hl.isUnderground = slot.cars[3].position.y < -1.2;
        hl.intensity = 2.65;
      } else {
        hl.isUnderground = slot.cars[3].position.y < -1.2;
        hl.intensity = 0;
      }
    }

    // 5. Green Line Country-Boundary Underground Balloon Loop Trains (articulated 4-car consists on y = -7.02)
    let _activeEwLoopLineZ = 0;
    let _activeEwLoopMaxAbsBx = 0;
    let _activeEwLoopDir: 1 | -1 = 1;
    let _activeEwLoopFromSouth = false;
    const _evalActiveEwLoopAudioPt = (
      s: number,
      out: MonoTrackPoint = _audioCurvePt
    ): MonoTrackPoint => {
      evalGreenTerminusLoopWorld(
        _activeEwLoopLineZ,
        _activeEwLoopMaxAbsBx,
        _activeEwLoopDir,
        _activeEwLoopFromSouth,
        s,
        _greenLoopMidPt
      );
      out.x = _greenLoopMidPt.x;
      out.z = _greenLoopMidPt.z;
      out.tx = _greenLoopMidPt.tx;
      out.tz = _greenLoopMidPt.tz;
      out.curvature = _greenLoopMidPt.curvature;
      return out;
    };

    for (let lIdx = 0; lIdx < activeEwLineZs.length; lIdx++) {
      const lineZ = activeEwLineZs[lIdx];
      const seedPhase = getLineSeedPhase(lineZ);
      const playerUndergroundOnLine =
        playerPos.y < 0.15 && Math.abs(playerPos.z - lineZ) < 65;

      for (const endDir of [-1, 1] as const) {
        const params = getGreenLoopScheduleParams(lineZ, endDir);
        if (!params) continue;
        const loopCenterX = endDir * (params.maxAbsBx + 1) * GRID_STEP;
        const loopCenterZ = lineZ + GREEN_LOOP_CENTER_Z;
        const dxLoop = loopCenterX - playerPos.x;
        const dzLoop = loopCenterZ - playerPos.z;
        if (dxLoop * dxLoop + dzLoop * dzLoop > 340 * 340) continue;

        const minId = Math.floor(
          (elapsed + seedPhase + params.phaseIn - params.tOriginDepart - params.loopDur) /
            LOCAL_HEADWAY
        );
        const maxId = Math.ceil(
          (elapsed + seedPhase + params.phaseIn - params.tOriginDepart) / LOCAL_HEADWAY
        );
        const fromSouth = params.inTrack === 1;

        for (let trainId = minId; trainId <= maxId; trainId++) {
          const tau =
            elapsed + seedPhase + params.phaseIn - trainId * LOCAL_HEADWAY - params.tOriginDepart;
          if (tau <= 0 || tau >= params.loopDur) continue;

          const motion = evalGreenLoopMotion(tau, params.loopDur, _greenLoopMotionScratch);
          evalGreenTerminusLoopWorld(
            lineZ,
            params.maxAbsBx,
            endDir,
            fromSouth,
            motion.s,
            _greenLoopMidPt
          );
          const dxL = _greenLoopMidPt.x - playerPos.x;
          const dzL = _greenLoopMidPt.z - playerPos.z;
          const distSqL = dxL * dxL + dzL * dzL;

          if (distSqL <= 200 * 200) {
            _trainPos.set(_greenLoopMidPt.x, -7.02, _greenLoopMidPt.z);
            recordTrainAudioAndWind(
              motion.speedNorm,
              1,
              -4.4,
              _greenLoopMidPt.tx,
              _greenLoopMidPt.tz,
              false
            );
            _activeEwLoopLineZ = lineZ;
            _activeEwLoopMaxAbsBx = params.maxAbsBx;
            _activeEwLoopDir = endDir;
            _activeEwLoopFromSouth = fromSouth;
            recordCurvedTrainAudio(
              motion.s,
              SUBWAY_CAR_OFFSETS,
              Infinity,
              21.0,
              _evalActiveEwLoopAudioPt,
              0.055,
              -7.02,
              motion.speedNorm,
              false
            );
          }

          if (yardSlotIdx >= GREEN_YARD_POOL_SIZE || distSqL > 290 * 290) continue;
          let canRender = playerUndergroundOnLine;
          if (!canRender) {
            for (let sIdx = 0; sIdx < stations.length; sIdx++) {
              const st = stations[sIdx];
              if (
                st.worldZ === lineZ &&
                st.isUndergroundVisible &&
                Math.abs(st.worldX - _greenLoopMidPt.x) < 155
              ) {
                canRender = true;
                break;
              }
            }
          }
          if (!canRender) continue;

          _trainSphere.center.set(_greenLoopMidPt.x, -5.4, _greenLoopMidPt.z);
          _trainSphere.radius = 42;
          if (distSqL > 85 * 85 && !frustum.intersectsSphere(_trainSphere)) continue;

          const mySlotIdx = yardSlotIdx++;
          const slot = yardPool[mySlotIdx];
          slot.group.visible = true;
          const phaseSeed = getTrainRockPhaseSeed('ew', lineZ, params.inTrack, trainId);
          const rockScale = Math.min(1, motion.speedNorm * 8);

          for (let cIdx = 0; cIdx < 4; cIdx++) {
            const offset = SUBWAY_CAR_OFFSETS[cIdx];
            const pose = evalGreenLoopCarPose(
              lineZ,
              params.maxAbsBx,
              endDir,
              fromSouth,
              motion.s,
              offset,
              _redCarPoseScratch
            );
            const car = slot.cars[cIdx];
            const carRock = evalSubwayCarRock(
              elapsed,
              motion.speedNorm,
              phaseSeed,
              0,
              cIdx,
              _rockScratch
            );
            const localRoll = carRock.rollRad * rockScale;
            const localLat = carRock.lateralOffset * rockScale;
            car.position.set(
              pose.carX + localLat * pose.rightX,
              -7.02,
              pose.carZ + localLat * pose.rightZ
            );
            car.rotation.set(localRoll, pose.yaw, 0);

            const centRotX = THREE.MathUtils.clamp(
              -(motion.speedMps * motion.speedMps * pose.curvature) / 9.81,
              -0.18,
              0.18
            );
            updateCarStrapSet(
              slot.carStraps[cIdx],
              elapsed,
              motion.speedNorm,
              phaseSeed,
              cIdx,
              localRoll,
              localLat,
              1,
              0,
              0,
              0,
              motion.accelNorm,
              centRotX,
              0.9 * rockScale
            );

            const rearBogie = slot.bogies[cIdx * 2];
            rearBogie.position.set(pose.rearBogieX, -7.02, pose.rearBogieZ);
            rearBogie.rotation.set(0, pose.rearBogieYaw, 0);

            const frontBogie = slot.bogies[cIdx * 2 + 1];
            frontBogie.position.set(pose.frontBogieX, -7.02, pose.frontBogieZ);
            frontBogie.rotation.set(0, pose.frontBogieYaw, 0);
          }

          for (let gIdx = 0; gIdx < 3; gIdx++) {
            updateDynamicTrainBellows(
              slot.gangways[gIdx],
              slot.cars[gIdx],
              slot.cars[gIdx + 1],
              SUBWAY_BELLOWS_SPEC
            );
          }

          if (slot.lastLightsOn !== true) {
            slot.lastLightsOn = true;
            if (slot.litMeshes) {
              for (let li = 0; li < slot.litMeshes.length; li++) {
                slot.litMeshes[li].visible = true;
              }
            }
            if (slot.beamMesh) {
              slot.beamMesh.visible = true;
            }
          }

          if (
            Math.abs(slot.lastDoorNear ?? -1) >= 0.0005 ||
            Math.abs(slot.lastDoorFar ?? -1) >= 0.0005
          ) {
            slot.lastDoorNear = 0;
            slot.lastDoorFar = 0;
            slot.lastDoorOpen = 0;
            for (let cIdx = 0; cIdx < 4; cIdx++) {
              updateDoorSetMatrices(slot.carDoors[cIdx], 0, 0);
            }
          }

          slot.group.updateMatrixWorld();

          const hl = yardHeadlightPool[mySlotIdx];
          const cabM = slot.cars[3].matrixWorld.elements;
          const bx = slot.beamOriginLocalX;
          const by = slot.beamOriginY;
          hl.origin.set(
            cabM[0] * bx + cabM[4] * by + cabM[12],
            cabM[1] * bx + cabM[5] * by + cabM[13],
            cabM[2] * bx + cabM[6] * by + cabM[14]
          );
          hl.direction.set(cabM[0], cabM[1], cabM[2]).normalize();
          hl.isUnderground = true;
          hl.intensity = 2.65;
        }
      }
    }

    return {
      nearestTrainDist,
      pan: nearestPan,
      trainIntensity: nearestIntensity,
      clackIntensity: nearestClack,
      isNearestElevated: nearestIsElevated,
      curveSqueal,
      curveGrind,
      curvePan,
      curvePitchFactor,
      curveIsElevated,
    };
  };

  const pushPoolHeadlights = (
    targetPool: TrainPoolSlot[],
    targetLights: ConeLightData[],
    out: ConeLightData[]
  ) => {
    for (let i = 0; i < targetPool.length; i++) {
      const slot = targetPool[i];
      const hl = targetLights[i];
      if (!slot.group.visible || hl.intensity <= 0.01) continue;
      const cabGroup = slot.cars[3];
      const m = cabGroup.matrixWorld.elements;
      const bx = slot.beamOriginLocalX;
      const by = slot.beamOriginY;
      hl.origin.set(
        m[0] * bx + m[4] * by + m[12],
        m[1] * bx + m[5] * by + m[13],
        m[2] * bx + m[6] * by + m[14]
      );
      hl.direction.set(m[0], m[1], m[2]).normalize();
      out.push(hl);
    }
  };

  const pushArticulatedRedHeadlights = (out: ConeLightData[]) => {
    for (let i = 0; i < redPool.length; i++) {
      const slot = redPool[i];
      const hl = redHeadlightPool[i];
      if (!slot.group.visible || hl.intensity <= 0.01) continue;
      const cabGroup = slot.cars[3];
      const m = cabGroup.matrixWorld.elements;
      const bx = slot.beamOriginLocalX;
      const by = slot.beamOriginY;
      hl.origin.set(
        m[0] * bx + m[4] * by + m[12],
        m[1] * bx + m[5] * by + m[13],
        m[2] * bx + m[6] * by + m[14]
      );
      hl.direction.set(m[0], m[1], m[2]).normalize();
      out.push(hl);
    }
  };

  const pushArticulatedBlueHeadlights = (out: ConeLightData[]) => {
    for (let i = 0; i < bluePool.length; i++) {
      const slot = bluePool[i];
      if (!slot.group.visible) continue;
      const cabGroup = slot.cars[3];
      const m = cabGroup.matrixWorld.elements;
      const bx = slot.beamOriginLocalX;
      const by = slot.beamOriginY;
      const hl = blueHeadlightPool[i];
      hl.origin.set(
        m[0] * bx + m[4] * by + m[12],
        m[1] * bx + m[5] * by + m[13],
        m[2] * bx + m[6] * by + m[14]
      );
      hl.direction.set(m[0], m[1], m[2]).normalize();
      out.push(hl);
    }
  };

  const pushMonoHeadlights = (out: ConeLightData[]) => {
    for (let i = 0; i < monoPool.length; i++) {
      const slot = monoPool[i];
      if (!slot.group.visible) continue;
      const cabGroup = slot.cars[2];
      const m = cabGroup.matrixWorld.elements;
      const bx = slot.beamOriginLocalX;
      const by = slot.beamOriginY;
      const hl = monoHeadlightPool[i];
      hl.origin.set(
        m[0] * bx + m[4] * by + m[12],
        m[1] * bx + m[5] * by + m[13],
        m[2] * bx + m[6] * by + m[14]
      );
      hl.direction.set(m[0], m[1], m[2]).normalize();
      out.push(hl);
    }
  };

  const getHeadlights = (out: ConeLightData[]): void => {
    out.length = 0;
    pushPoolHeadlights(pool, headlightPool, out);
    for (let i = 0; i < yardPool.length; i++) {
      if (yardPool[i].group.visible && yardHeadlightPool[i].intensity > 0.01) {
        out.push(yardHeadlightPool[i]);
      }
    }
    pushArticulatedRedHeadlights(out);
    pushArticulatedBlueHeadlights(out);
    pushMonoHeadlights(out);
  };

  const getLocalTrainStateById = (
    lineType: 'ew' | 'diag' | 'mono' | 'yard' | 'blue',
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    elapsed: number,
    out?: RideableTrainState
  ): RideableTrainState => {
    if (lineType === 'blue') {
      return evalBlueRideableTrainById(track, trainId, elapsed, out);
    }
    if (lineType === 'yard') {
      const s = out ?? createEmptyTrainState();
      const yt = greenYardSim.getTrainByUid(trainId);
      s.lineType = 'yard';
      s.lineZ = 0;
      s.trainId = trainId;
      s.stationSpacing = STATION_SPACING;
      s.rollRad = 0;
      s.lateralOffset = 0;
      s.brakeRollRad = 0;
      s.shudderAlong = 0;
      s.shudderY = 0;
      s.shudderPitchRad = 0;
      s.bankRad = 0;
      if (!yt) {
        s.yardUid = -1;
        s.doorOpen = 0;
        s.speedNorm = 0;
        s.accelNorm = 0;
        s.lightsOn = false;
        return s;
      }
      const sr = evalGreenYardRouteAtS(yt.route, yt.s, _yardRouteSample);
      const xzLen = Math.hypot(sr.tx, sr.tz) || 1;
      const fwdX = sr.tx / xzLen;
      const fwdZ = sr.tz / xzLen;
      s.track = yt.route.mainlineTrack;
      s.dirSign = yt.facingDir;
      s.worldX = sr.x;
      s.worldZ = sr.z;
      s.floorY = sr.y + 1.02;
      s.pivotYOffset = -1.02;
      s.fwdX = fwdX;
      s.fwdZ = fwdZ;
      s.sideX = -fwdZ;
      s.sideZ = fwdX;
      s.doorOpen = yt.doorOpen;
      s.speedNorm = Math.min(1, yt.speed / GREEN_YARD_SEAM_SPEED);
      s.accelNorm = yt.accelNorm;
      s.phaseSeed = getTrainRockPhaseSeed('ew', 0, yt.route.mainlineTrack, yt.mainlineTrainId);
      s.q = yt.s;
      s.yaw = sr.yaw;
      s.pitch = sr.pitch;
      s.lightsOn = yt.lightsOn;
      s.yardUid = yt.uid;
      s.platformOnlyDoors = yt.platformOnlyDoors;
      return s;
    }
    if (lineType === 'mono') {
      return evalMonoTrainById(track, trainId, elapsed, out);
    }
    return lineType === 'diag'
      ? evalDiagTrainById(track, trainId, elapsed, out)
      : evalLocalTrainById(lineZ, track, trainId, elapsed, out);
  };

  const getLocalTrainDelta = (
    lineType: 'ew' | 'diag' | 'mono' | 'yard' | 'blue',
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    prevElapsed: number,
    currElapsed: number,
    out: THREE.Vector2
  ): THREE.Vector2 => {
    if (lineType === 'yard') {
      return out.set(0, 0);
    }
    if (lineType === 'blue') {
      evalBlueRideableTrainById(track, trainId, prevElapsed, _prevStateScratch);
      evalBlueRideableTrainById(track, trainId, currElapsed, _currStateScratch);
    } else if (lineType === 'mono') {
      evalMonoTrainById(track, trainId, prevElapsed, _prevStateScratch);
      evalMonoTrainById(track, trainId, currElapsed, _currStateScratch);
    } else if (lineType === 'diag') {
      evalDiagTrainById(track, trainId, prevElapsed, _prevStateScratch);
      evalDiagTrainById(track, trainId, currElapsed, _currStateScratch);
    } else {
      evalLocalTrainById(lineZ, track, trainId, prevElapsed, _prevStateScratch);
      evalLocalTrainById(lineZ, track, trainId, currElapsed, _currStateScratch);
    }
    return out.set(
      _currStateScratch.worldX - _prevStateScratch.worldX,
      _currStateScratch.worldZ - _prevStateScratch.worldZ
    );
  };

  const findStopOrBoardingTrainNear = (
    px: number,
    pz: number,
    footY: number,
    elapsed: number,
    stations: SubwayStationZone[],
    out?: RideableTrainState
  ): RideableTrainState | null => {
    // Deep Blue Line Grand Loop platforms (y = -24.0)
    if (footY < -20.5) {
      let bestTrack: 0 | 1 = 0;
      let bestId = -1;
      let bestLat = Infinity;
      for (let trk = 0; trk < 2; trk++) {
        const track = trk as 0 | 1;
        for (let id = 0; id < BLUE_TRAINS_PER_TRACK; id++) {
          const st = evalBlueRideableTrainById(track, id, elapsed, _redStateScratch);
          const dx = px - st.worldX;
          const dz = pz - st.worldZ;
          if (dx * dx + dz * dz > 34 * 34) continue;
          const qEff = st.q ?? 0;
          for (let cIdx = 0; cIdx < 4; cIdx++) {
            const pose = evalBlueCarPoseOnTrack(track, qEff, SUBWAY_CAR_OFFSETS[cIdx], _redCarPoseScratch);
            const cdx = px - pose.carX;
            const cdz = pz - pose.carZ;
            const locAlong = cdx * pose.fwdX + cdz * pose.fwdZ;
            const locLat = Math.abs(cdx * pose.rightX + cdz * pose.rightZ);
            if (Math.abs(locAlong) <= 6.2 && locLat <= 3.2 && locLat < bestLat) {
              bestLat = locLat;
              bestTrack = track;
              bestId = id;
            }
          }
        }
      }
      if (bestId >= 0) {
        return evalBlueRideableTrainById(bestTrack, bestId, elapsed, out);
      }
      return null;
    }
    const inYardPlatforms =
      footY >= -0.4 &&
      footY <= 2.2 &&
      px >= GREEN_YARD_MIN_X - 15 &&
      px <= GREEN_YARD_MAX_X + 15 &&
      Math.abs(pz) <= 30;
    if (inYardPlatforms) {
      const yTrains = greenYardSim.getTrains();
      for (let i = 0; i < yTrains.length; i++) {
        const yt = yTrains[i];
        if (yt.doorOpen < 0.58 || yt.speed >= 0.4) continue;
        const sr = evalGreenYardRouteAtS(yt.route, yt.s, _yardRouteSample);
        const xzLen = Math.hypot(sr.tx, sr.tz) || 1;
        const fwdX = sr.tx / xzLen;
        const fwdZ = sr.tz / xzLen;
        const sideX = -fwdZ;
        const sideZ = fwdX;
        const alongDiff = (px - sr.x) * fwdX + (pz - sr.z) * fwdZ;
        const latDiff = (px - sr.x) * sideX + (pz - sr.z) * sideZ;
        if (Math.abs(alongDiff) <= 22.6 && Math.abs(latDiff) <= 2.55) {
          return getLocalTrainStateById(
            'yard',
            0,
            yt.route.mainlineTrack,
            yt.uid,
            elapsed,
            out
          );
        }
      }
    }

    if (footY >= 10.0) {
      const uWorld = px * MONO_FWD_X + pz * MONO_FWD_Z;
      const vWorld = px * MONO_SIDE_X + pz * MONO_SIDE_Z;
      let track: 0 | 1 | null = null;
      const distNW = Math.abs(-MONO_TRACK_V - vWorld);
      const distSE = Math.abs(MONO_TRACK_V - vWorld);
      if (distNW <= 3.1 && distNW <= distSE) track = 0;
      else if (distSE <= 3.1) track = 1;
      if (track === null) return null;

      const stationIdx = Math.round(uWorld / MONO_STATION_SPACING);
      if (stationIdx < 0 || stationIdx > MONO_NORTH_MAX_STATION_BX / 4) return null;

      const monoFleet = getMonoFleetInfo();
      const stTime = getMonoStationTime(stationIdx);
      const tTarget = track === 0 ? stTime : -stTime;
      const rawId = Math.round((elapsed + MONO_PHASE_OFFSET - tTarget) / monoFleet.headway);
      const trainId = ((rawId % monoFleet.trainCount) + monoFleet.trainCount) % monoFleet.trainCount;

      const state = evalMonoTrainById(track, trainId, elapsed, out);
      if (state.track !== track) return null;
      const alongDiff = (px - state.worldX) * state.fwdX + (pz - state.worldZ) * state.fwdZ;
      const latDiff = (px - state.worldX) * state.sideX + (pz - state.worldZ) * state.sideZ;
      if (Math.abs(alongDiff) <= 17.5 && Math.abs(latDiff) <= 3.1) {
        return state;
      }
      return null;
    }

    if (footY < -10.5) {
      const uWorld = px * DIAG_FWD_X + pz * DIAG_FWD_Z;
      const vWorld = px * DIAG_SIDE_X + pz * DIAG_SIDE_Z;
      let track: 0 | 1 | null = null;
      const distNE = Math.abs(-DIAG_TRACK_V - vWorld);
      const distSW = Math.abs(DIAG_TRACK_V - vWorld);
      if (distNE <= 3.1 && distNE <= distSW) track = 0;
      else if (distSW <= 3.1) track = 1;
      if (track === null) return null;

      const stationIdx = Math.round(uWorld / DIAG_STATION_SPACING);
      if (stationIdx > 0) return null;

      for (let i = 0; i < stations.length; i++) {
        const st = stations[i];
        if (!st.hasDiagonalLowerLevel) continue;
        const stIdx = Math.round(((st.worldX + st.worldZ) * Math.SQRT1_2) / DIAG_STATION_SPACING);
        if (stIdx !== stationIdx) continue;

        const g = -stationIdx;
        if (g < 0 || g > RED_LINE_MAX_STATION_IDX) continue;
        const tTarget =
          track === 0
            ? RED_LOOP_HALF_TIME + g * DIAG_RUN_DUR
            : -RED_LOOP_HALF_TIME - g * DIAG_RUN_DUR;
        const rawId = Math.round((elapsed + RED_PHASE_OFFSET - tTarget) / RED_CLOSED_HEADWAY);
        const trainId = ((rawId % RED_TRAIN_COUNT) + RED_TRAIN_COUNT) % RED_TRAIN_COUNT;

        const state = evalDiagTrainById(track, trainId, elapsed, out);
        if (state.track !== track) return null;
        const alongDiff = (px - state.worldX) * state.fwdX + (pz - state.worldZ) * state.fwdZ;
        const latDiff = (px - state.worldX) * state.sideX + (pz - state.worldZ) * state.sideZ;
        if (Math.abs(alongDiff) <= 22.6 && Math.abs(latDiff) <= 3.1) {
          return state;
        }
      }
      return null;
    }

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const distNorth = Math.abs(st.worldZ + SUBWAY_TRACK_LOCAL_Z - pz);
      const distSouth = Math.abs(st.worldZ + SUBWAY_SOUTH_TRACK_LOCAL_Z - pz);
      let track: 0 | 1 | null = null;
      if (distNorth <= 2.9 && distNorth <= distSouth) track = 0;
      else if (distSouth <= 2.9) track = 1;
      if (track === null) continue;

      const lineDir = getLineDirection(st.worldZ);
      const dirSign = track === 0 ? lineDir : -lineDir;
      const phaseOffset = track === 0 ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
      const stationGridIdx = Math.round(st.worldX / STATION_SPACING);
      const dirStationIdx = dirSign * stationGridIdx;
      const rawPhase =
        elapsed + getLineSeedPhase(st.worldZ) + phaseOffset - dirStationIdx * LOCAL_RUN_DUR;
      const trainId = Math.floor(rawPhase / LOCAL_HEADWAY);
      const cyclePos = rawPhase - trainId * LOCAL_HEADWAY;
      if (cyclePos >= LOCAL_RUN_DUR) continue;

      if (st.worldZ === 0 && greenYardSim.hasActiveMainlineTrain(track, trainId)) continue;
      const state = evalLocalTrainById(st.worldZ, track, trainId, elapsed, out);
      if (st.worldZ === 0 && state.worldX > 490.0 && state.worldX < 910.0) continue;
      if (Math.abs(px - state.worldX) <= 22.6) {
        return state;
      }
    }
    return null;
  };

  const _hitStateScratch: RideableTrainState = createEmptyTrainState();
  const _hitYardFrameScratch: YardRiderFrame = {
    x: 0,
    y: 0,
    z: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    pitch: 0,
  };
  const _hitDefaultResult: TrainHitBoardingResult = {
    lineType: 'ew',
    lineZ: 0,
    track: 0,
    trainId: 0,
    worldX: 0,
    worldY: 0,
    worldZ: 0,
    relAlong: 0,
    relLat: 0,
    yaw: 0,
  };
  const _hitRedTriedIds = new Set<number>();
  const _hitMonoTriedIds = new Set<number>();

  const findMovingTrainHittingPlayer = (
    px: number,
    pz: number,
    footY: number,
    headY: number,
    elapsed: number,
    out?: TrainHitBoardingResult
  ): TrainHitBoardingResult | null => {
    const res = out ?? _hitDefaultResult;

    // A. Green Line Switching Yard trains ('yard')
    if (px >= 460 && px <= 940 && Math.abs(pz) <= 36) {
      const yTrains = greenYardSim.getTrains();
      for (let i = 0; i < yTrains.length; i++) {
        const yt = yTrains[i];
        if (Math.abs(yt.speed) <= 0.35) continue;
        const sample = evalGreenYardRouteAtS(yt.route, yt.s, _yardRouteSample);
        if (Math.abs(px - sample.x) > 32 || Math.abs(pz - sample.z) > 32) continue;

        for (let cIdx = 0; cIdx < 4; cIdx++) {
          const offset = SUBWAY_CAR_OFFSETS[cIdx];
          const pose = evalGreenYardCarPose(yt.route, yt.s, offset, _yardCarPoseScratch);
          if (headY <= pose.carY + 0.15 || footY >= pose.carY + 3.65) continue;
          const fwdX = Math.cos(pose.yaw);
          const fwdZ = -Math.sin(pose.yaw);
          const dx = px - pose.carX;
          const dz = pz - pose.carZ;
          const localAlong = dx * fwdX + dz * fwdZ;
          const localLat = dx * pose.rightX + dz * pose.rightZ;
          if (Math.abs(localAlong) <= 5.85 && Math.abs(localLat) <= 1.52) {
            const relAlong = THREE.MathUtils.clamp(offset + localAlong, -19.6, 19.6);
            const relLat = THREE.MathUtils.clamp(localLat, -0.72, 0.72);
            evalYardRiderFrame(yt.uid, relAlong, relLat, _hitYardFrameScratch);
            yt.hasRider = true;
            res.lineType = 'yard';
            res.lineZ = 0;
            res.track = yt.facingDir > 0 ? 0 : 1;
            res.trainId = yt.uid;
            res.worldX = _hitYardFrameScratch.x;
            res.worldY = _hitYardFrameScratch.y;
            res.worldZ = _hitYardFrameScratch.z;
            res.relAlong = relAlong;
            res.relLat = relLat;
            res.yaw = _hitYardFrameScratch.yaw;
            return res;
          }
        }
      }
    }

    // B. Mainline E-W Green Line trains ('ew')
    if (headY > -10.5 && footY < -3.3) {
      const lineZ = Math.round(pz / STATION_SPACING) * STATION_SPACING;
      const distNorth = Math.abs(pz - (lineZ + SUBWAY_TRACK_LOCAL_Z));
      const distSouth = Math.abs(pz - (lineZ + SUBWAY_SOUTH_TRACK_LOCAL_Z));
      let track: 0 | 1 | null = null;
      if (distNorth <= 1.52 && distNorth <= distSouth) track = 0;
      else if (distSouth <= 1.52) track = 1;

      if (track !== null && !(lineZ === 0 && px > 490.0 && px < 910.0)) {
        const lineDir = getLineDirection(lineZ);
        const dirSign: 1 | -1 = track === 0 ? lineDir : (lineDir === 1 ? -1 : 1);
        const phaseOffset = track === 0 ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
        const seedPhase = getLineSeedPhase(lineZ);
        const gCenter = (px * dirSign) / STATION_SPACING;
        const idCenter =
          (elapsed + seedPhase + phaseOffset - gCenter * LOCAL_RUN_DUR) / LOCAL_HEADWAY;
        const minId = Math.floor(idCenter) - 2;
        const maxId = Math.ceil(idCenter) + 2;

        for (let trainId = minId; trainId <= maxId; trainId++) {
          const st = evalLocalTrainById(lineZ, track, trainId, elapsed, _hitStateScratch);
          if (st.speedNorm <= 0.03) continue;
          if (headY <= st.floorY - 0.9 || footY >= st.floorY + 2.7) continue;
          if (
            lineZ === 0 &&
            ((st.worldX > 490.0 && st.worldX < 910.0) ||
              greenYardSim.hasActiveMainlineTrain(track, trainId))
          ) {
            continue;
          }
          if (Math.abs(px - st.worldX) <= 22.53 && Math.abs(pz - st.worldZ) <= 1.52) {
            const relAlong = THREE.MathUtils.clamp((px - st.worldX) * st.dirSign, -19.6, 19.6);
            const relLat = THREE.MathUtils.clamp((pz - st.worldZ) * st.dirSign, -0.72, 0.72);
            const hitX = st.worldX + relAlong * st.dirSign;
            const hitDipY = evalGreenRiverTunnelDip(
              hitX,
              Math.round(lineZ / GRID_STEP),
              _ewDipScratchA
            ).dipY;
            res.lineType = 'ew';
            res.lineZ = lineZ;
            res.track = track;
            res.trainId = trainId;
            res.worldX = hitX;
            res.worldY = SUBWAY_TRAIN_FLOOR_WORLD_Y + hitDipY;
            res.worldZ = st.worldZ + relLat * st.dirSign;
            res.relAlong = relAlong;
            res.relLat = relLat;
            res.yaw = st.dirSign > 0 ? 0 : Math.PI;
            return res;
          }
        }
      }
    }

    // C. 45-degree Diagonal Red Line trains + NW Curved Ramp & Surface Turnaround Yard ('diag')
    const inRedYardHitZone =
      px >= (RED_YARD_LOOP_BX - 1) * GRID_STEP &&
      px <= (RED_YARD_PORTAL_BX + 2) * GRID_STEP &&
      Math.abs(pz - RED_YARD_ROW_Z) <= 55;
    if ((headY > -16.9 && footY < -13.3) || (inRedYardHitZone && headY > -16.9 && footY < 4.5)) {
      const playerDiagU = (px + pz) * Math.SQRT1_2;
      const playerDiagV = (-px + pz) * Math.SQRT1_2;
      if ((Math.abs(playerDiagV) <= 45 && playerDiagU <= 105) || inRedYardHitZone) {
        _hitRedTriedIds.clear();
        for (let trainId = 0; trainId < RED_TRAIN_COUNT; trainId++) {
          if (_hitRedTriedIds.has(trainId)) continue;
          _hitRedTriedIds.add(trainId);
          const rState = evalDiagTrainById(0, trainId, elapsed, _redStateScratch);
          if (rState.speedNorm <= 0.03) continue;
          if (Math.hypot(px - rState.worldX, pz - rState.worldZ) > 32) continue;
          const qEff = rState.q ?? 0;
          for (let cIdx = 0; cIdx < 4; cIdx++) {
            const offset = SUBWAY_CAR_OFFSETS[cIdx];
            const carFloorY = evalRedTrackFloorY(qEff + offset);
            if (headY <= carFloorY - 0.85 || footY >= carFloorY + 2.75) continue;
            const pose = evalRedCarPoseOnTrack(qEff, offset, _redCarPoseScratch);
            const dx = px - pose.carX;
            const dz = pz - pose.carZ;
            const localAlong = dx * pose.fwdX + dz * pose.fwdZ;
            const localLat = dx * pose.rightX + dz * pose.rightZ;
            if (Math.abs(localAlong) <= 5.85 && Math.abs(localLat) <= 1.52) {
              const relAlong = THREE.MathUtils.clamp(offset + localAlong, -19.6, 19.6);
              const relLat = THREE.MathUtils.clamp(localLat, -0.72, 0.72);
              const loc = relAlong - offset;
              res.lineType = 'diag';
              res.lineZ = 0;
              res.track = rState.track;
              res.trainId = rState.trainId;
              res.worldX = pose.carX + loc * pose.fwdX + relLat * pose.rightX;
              res.worldY = evalRedTrackFloorY(qEff + relAlong);
              res.worldZ = pose.carZ + loc * pose.fwdZ + relLat * pose.rightZ;
              res.relAlong = relAlong;
              res.relLat = relLat;
              res.yaw = pose.yaw;
              return res;
            }
          }
        }
      }
    }

    // D. Yellow Line Hanging Monorail trains ('mono')
    if (headY > MONO_FLOOR_Y - 0.8 && footY < MONO_FLOOR_Y + 2.8) {
      const playerU = px * MONO_FWD_X + pz * MONO_FWD_Z;
      const playerV = px * MONO_SIDE_X + pz * MONO_SIDE_Z;
      if (Math.abs(playerV) <= 55 && playerU >= -250) {
        const monoFleet = getMonoFleetInfo();
        _hitMonoTriedIds.clear();
        for (let id = 0; id < monoFleet.trainCount; id++) {
          if (_hitMonoTriedIds.has(id)) continue;
          _hitMonoTriedIds.add(id);
          const mState = evalMonoTrainById(0, id, elapsed, _monoStateScratch);
          if (mState.speedNorm <= 0.03) continue;
          if (Math.hypot(px - mState.worldX, pz - mState.worldZ) > 28) continue;
          const qEff = mState.q ?? 0;
          for (let cIdx = 0; cIdx < 3; cIdx++) {
            const offset = MONO_CAR_OFFSETS[cIdx];
            const pose = evalMonoCarPoseOnTrack(qEff, offset, _monoCarPoseScratch);
            const dx = px - pose.carX;
            const dz = pz - pose.carZ;
            const localAlong = dx * pose.fwdX + dz * pose.fwdZ;
            const localLat = dx * pose.rightX + dz * pose.rightZ;
            if (Math.abs(localAlong) <= 5.85 && Math.abs(localLat) <= 1.48) {
              const relAlong = THREE.MathUtils.clamp(offset + localAlong, -14.8, 14.8);
              const relLat = THREE.MathUtils.clamp(localLat, -0.68, 0.68);
              const loc = relAlong - offset;
              res.lineType = 'mono';
              res.lineZ = 0;
              res.track = mState.track;
              res.trainId = mState.trainId;
              res.worldX = pose.carX + loc * pose.fwdX + relLat * pose.rightX;
              res.worldY = MONO_FLOOR_Y;
              res.worldZ = pose.carZ + loc * pose.fwdZ + relLat * pose.rightZ;
              res.relAlong = relAlong;
              res.relLat = relLat;
              res.yaw = pose.yaw;
              return res;
            }
          }
        }
      }
    }

    // E. Deep Grand Loop Blue Line trains ('blue')
    if (headY > BLUE_FLOOR_Y - 0.9 && footY < BLUE_FLOOR_Y + 2.75) {
      for (let trk = 0; trk < 2; trk++) {
        const track = trk as 0 | 1;
        for (let id = 0; id < BLUE_TRAINS_PER_TRACK; id++) {
          const bState = evalBlueRideableTrainById(track, id, elapsed, _redStateScratch);
          if (bState.speedNorm <= 0.03) continue;
          if (Math.hypot(px - bState.worldX, pz - bState.worldZ) > 32) continue;
          const qEff = bState.q ?? 0;
          for (let cIdx = 0; cIdx < 4; cIdx++) {
            const offset = SUBWAY_CAR_OFFSETS[cIdx];
            const pose = evalBlueCarPoseOnTrack(track, qEff, offset, _redCarPoseScratch);
            const dx = px - pose.carX;
            const dz = pz - pose.carZ;
            const localAlong = dx * pose.fwdX + dz * pose.fwdZ;
            const localLat = dx * pose.rightX + dz * pose.rightZ;
            if (Math.abs(localAlong) <= 5.85 && Math.abs(localLat) <= 1.52) {
              const relAlong = THREE.MathUtils.clamp(offset + localAlong, -19.6, 19.6);
              const relLat = THREE.MathUtils.clamp(localLat, -0.72, 0.72);
              const loc = relAlong - offset;
              res.lineType = 'blue';
              res.lineZ = 0;
              res.track = track;
              res.trainId = bState.trainId;
              res.worldX = pose.carX + loc * pose.fwdX + relLat * pose.rightX;
              res.worldY = BLUE_FLOOR_Y;
              res.worldZ = pose.carZ + loc * pose.fwdZ + relLat * pose.rightZ;
              res.relAlong = relAlong;
              res.relLat = relLat;
              res.yaw = pose.yaw;
              return res;
            }
          }
        }
      }
    }

    return null;
  };

  const isTrainOpenDoorAt = (
    trainRelX: number,
    doorOpen: number,
    lineType: 'ew' | 'diag' | 'mono' | 'yard' | 'blue' = 'ew'
  ): number | null => {
    if (doorOpen < 0.58) return null;
    const carOffsets = lineType === 'mono' ? MONO_CAR_OFFSETS : SUBWAY_CAR_OFFSETS;
    for (let c = 0; c < carOffsets.length; c++) {
      const carCx = carOffsets[c];
      for (let d = 0; d < SUBWAY_DOOR_XS.length; d++) {
        const doorCenter = carCx + SUBWAY_DOOR_XS[d];
        if (Math.abs(trainRelX - doorCenter) <= 0.44) {
          return doorCenter;
        }
      }
    }
    return null;
  };

  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    const appendSlot = (
      slot: TrainPoolSlot,
      selfConeId: string,
      carOffsets: readonly number[],
      templates: TrainOccluderTemplates,
      doorYOffset: number,
      sphereYOffset: number
    ) => {
      if (!slot.group.visible || cone.id === selfConeId) return;

      const gm = slot.group.matrixWorld.elements;
      const fwdX = gm[0];
      const fwdZ = gm[2];
      const sideX = gm[8];
      const sideZ = gm[10];
      const gx0 = gm[12];
      const gy0 = gm[13];
      const gz0 = gm[14];

      if (!sphereIntersectsCone(gx0, gy0 + sphereYOffset, gz0, 24.5, cone)) return;

      for (let cIdx = 0; cIdx < carOffsets.length; cIdx++) {
        const cx = carOffsets[cIdx];
        const carWx = gx0 + fwdX * cx;
        const carWz = gz0 + fwdZ * cx;
        if (!sphereIntersectsCone(carWx, gy0 + sphereYOffset, carWz, 6.4, cone)) continue;

        _occWorldMat.copy(slot.cars[cIdx].matrixWorld);

        let buf = getBuffer(ptr + templates.carShell.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          templates.carShell,
          _occWorldMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );

        if (cIdx === 0) {
          buf = getBuffer(ptr + templates.rearCab.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            templates.rearCab,
            _occWorldMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        } else if (cIdx === carOffsets.length - 1) {
          buf = getBuffer(ptr + templates.frontCab.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            templates.frontCab,
            _occWorldMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }

        // Non-platform side doors stay closed
        const closedSideTpl = slot.lastPlatformOnPlusZ
          ? templates.closedDoorsMinusZ
          : templates.closedDoorsPlusZ;
        buf = getBuffer(ptr + closedSideTpl.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          closedSideTpl,
          _occWorldMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );

        // Platform side doors: static closed template when shut, sliding leaves when open
        if (slot.lastDoorOpen <= 0.02) {
          const platClosedTpl = slot.lastPlatformOnPlusZ
            ? templates.closedDoorsPlusZ
            : templates.closedDoorsMinusZ;
          buf = getBuffer(ptr + platClosedTpl.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            platClosedTpl,
            _occWorldMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        } else {
          const doorZ = slot.lastPlatformOnPlusZ ? 1.48 : -1.48;
          const slide = slot.lastDoorOpen * 0.64;
          for (let d = 0; d < SUBWAY_DOOR_XS.length; d++) {
            const dx = SUBWAY_DOOR_XS[d];
            if (
              !sphereIntersectsCone(
                carWx + fwdX * dx + sideX * doorZ,
                gy0 + 2.15 + doorYOffset,
                carWz + fwdZ * dx + sideZ * doorZ,
                1.85,
                cone
              )
            ) {
              continue;
            }
            const carMat = slot.cars[cIdx].matrixWorld;
            for (const leafSign of [-1, 1]) {
              const lx = dx + leafSign * (0.33 + slide);

              // Lower solid door leaf
              _occScaleMat.makeScale(0.65, 0.68, 0.06);
              _occScaleMat.setPosition(lx, 1.35 + doorYOffset, doorZ);
              _occWorldMat.multiplyMatrices(carMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
              ptr = extrudePerspectiveIntoBuffer(
                UNIT_BOX_OCCLUDER,
                _occWorldMat,
                cone.origin,
                extrudeDist,
                bias,
                buf,
                ptr
              );

              // Inner door stile around window
              _occScaleMat.makeScale(0.16, 1.42, 0.06);
              _occScaleMat.setPosition(lx - leafSign * 0.245, 2.38 + doorYOffset, doorZ);
              _occWorldMat.multiplyMatrices(carMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
              ptr = extrudePerspectiveIntoBuffer(
                UNIT_BOX_OCCLUDER,
                _occWorldMat,
                cone.origin,
                extrudeDist,
                bias,
                buf,
                ptr
              );

              // Outer door stile around window
              _occScaleMat.setPosition(lx + leafSign * 0.245, 2.38 + doorYOffset, doorZ);
              _occWorldMat.multiplyMatrices(carMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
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
          }
        }
      }

      // Inter-car gangways
      for (let g = 0; g < slot.gangways.length; g++) {
        const gMat = slot.gangways[g].occluderNode.matrixWorld;
        const gm = gMat.elements;
        if (!sphereIntersectsCone(gm[12], gm[13] + 2.1 + doorYOffset, gm[14], 2.2, cone)) {
          continue;
        }
        const buf = getBuffer(ptr + templates.gangway.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          templates.gangway,
          gMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );
      }
    };

    if (cone.isUnderground || cone.origin.y < 3.0) {
      for (let sIdx = 0; sIdx < POOL_SIZE; sIdx++) {
        appendSlot(pool[sIdx], `sub_hl_${sIdx}`, SUBWAY_CAR_OFFSETS, occluderTemplates, 0, 2.2);
      }
      for (let rIdx = 0; rIdx < DIAG_POOL_SIZE; rIdx++) {
        const slot = redPool[rIdx];
        if (!slot.group.visible || cone.id === `sub_red_hl_${rIdx}`) continue;

        const midM = slot.cars[1].matrixWorld.elements;
        if (!sphereIntersectsCone(midM[12], midM[13] + 2.2, midM[14], 26.0, cone)) continue;

        for (let cIdx = 0; cIdx < slot.cars.length; cIdx++) {
          const carGroupMat = slot.cars[cIdx].matrixWorld;
          const cm = carGroupMat.elements;
          const fwdX = cm[0];
          const fwdZ = cm[2];
          const sideX = cm[8];
          const sideZ = cm[10];
          const carWx = cm[12];
          const carWy = cm[13];
          const carWz = cm[14];
          if (!sphereIntersectsCone(carWx, carWy + 2.2, carWz, 6.8, cone)) continue;

          let buf = getBuffer(ptr + occluderTemplates.carShell.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            occluderTemplates.carShell,
            carGroupMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );

          if (cIdx === 0) {
            buf = getBuffer(ptr + occluderTemplates.rearCab.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.rearCab,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          } else if (cIdx === slot.cars.length - 1) {
            buf = getBuffer(ptr + occluderTemplates.frontCab.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.frontCab,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          }

          buf = getBuffer(ptr + occluderTemplates.closedDoorsPlusZ.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            occluderTemplates.closedDoorsPlusZ,
            carGroupMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );

          if (slot.lastDoorOpen <= 0.02) {
            buf = getBuffer(ptr + occluderTemplates.closedDoorsMinusZ.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.closedDoorsMinusZ,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          } else {
            const doorZ = -1.48;
            const slide = slot.lastDoorOpen * 0.64;
            for (let d = 0; d < SUBWAY_DOOR_XS.length; d++) {
              const dx = SUBWAY_DOOR_XS[d];
              if (
                !sphereIntersectsCone(
                  carWx + fwdX * dx + sideX * doorZ,
                  carWy + 2.15,
                  carWz + fwdZ * dx + sideZ * doorZ,
                  1.85,
                  cone
                )
              ) {
                continue;
              }
              for (const leafSign of [-1, 1]) {
                const lx = dx + leafSign * (0.33 + slide);

                _occScaleMat.makeScale(0.65, 0.68, 0.06);
                _occScaleMat.setPosition(lx, 1.35, doorZ);
                _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                ptr = extrudePerspectiveIntoBuffer(
                  UNIT_BOX_OCCLUDER,
                  _occWorldMat,
                  cone.origin,
                  extrudeDist,
                  bias,
                  buf,
                  ptr
                );

                _occScaleMat.makeScale(0.16, 1.42, 0.06);
                _occScaleMat.setPosition(lx - leafSign * 0.245, 2.38, doorZ);
                _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                ptr = extrudePerspectiveIntoBuffer(
                  UNIT_BOX_OCCLUDER,
                  _occWorldMat,
                  cone.origin,
                  extrudeDist,
                  bias,
                  buf,
                  ptr
                );

                _occScaleMat.setPosition(lx + leafSign * 0.245, 2.38, doorZ);
                _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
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
            }
          }
        }

        for (let g = 0; g < slot.gangways.length; g++) {
          const gMat = slot.gangways[g].occluderNode.matrixWorld;
          const gm = gMat.elements;
          if (!sphereIntersectsCone(gm[12], gm[13] + 2.1, gm[14], 2.2, cone)) {
            continue;
          }
          const buf = getBuffer(ptr + occluderTemplates.gangway.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            occluderTemplates.gangway,
            gMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
      }
      for (let bIdx = 0; bIdx < BLUE_POOL_SIZE; bIdx++) {
        const slot = bluePool[bIdx];
        if (!slot.group.visible || cone.id === `sub_blue_hl_${bIdx}`) continue;

        const midM = slot.cars[1].matrixWorld.elements;
        if (!sphereIntersectsCone(midM[12], midM[13] + 2.2, midM[14], 26.0, cone)) continue;

        const nearOpen = slot.lastDoorNear ?? 0;
        const farOpen = slot.lastDoorFar ?? 0;
        for (let cIdx = 0; cIdx < slot.cars.length; cIdx++) {
          const carGroupMat = slot.cars[cIdx].matrixWorld;
          const cm = carGroupMat.elements;
          if (!sphereIntersectsCone(cm[12], cm[13] + 2.2, cm[14], 6.8, cone)) continue;

          let buf = getBuffer(ptr + occluderTemplates.carShell.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            occluderTemplates.carShell,
            carGroupMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );

          if (cIdx === 0) {
            buf = getBuffer(ptr + occluderTemplates.rearCab.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.rearCab,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          } else if (cIdx === slot.cars.length - 1) {
            buf = getBuffer(ptr + occluderTemplates.frontCab.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.frontCab,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          }

          if (nearOpen <= 0.02) {
            buf = getBuffer(ptr + occluderTemplates.closedDoorsMinusZ.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.closedDoorsMinusZ,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          }
          if (farOpen <= 0.02) {
            buf = getBuffer(ptr + occluderTemplates.closedDoorsPlusZ.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.closedDoorsPlusZ,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          }
        }

        for (let g = 0; g < slot.gangways.length; g++) {
          const gMat = slot.gangways[g].occluderNode.matrixWorld;
          const gm = gMat.elements;
          if (!sphereIntersectsCone(gm[12], gm[13] + 2.1, gm[14], 2.2, cone)) {
            continue;
          }
          const buf = getBuffer(ptr + occluderTemplates.gangway.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            occluderTemplates.gangway,
            gMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
      }
    }
    if (
      cone.isUnderground ||
      cone.origin.y < 10.0 ||
      cone.id === 'player_fl' ||
      cone.id.startsWith('zepp_')
    ) {
      for (let yIdx = 0; yIdx < GREEN_YARD_POOL_SIZE; yIdx++) {
        const slot = yardPool[yIdx];
        if (!slot.group.visible || cone.id === `sub_yard_hl_${yIdx}`) continue;

        const midM = slot.cars[1].matrixWorld.elements;
        if (!sphereIntersectsCone(midM[12], midM[13] + 2.2, midM[14], 26.0, cone)) continue;

        const nearSlide = slot.lastDoorNear ?? 0;
        const farSlide = slot.lastDoorFar ?? 0;

        for (let cIdx = 0; cIdx < slot.cars.length; cIdx++) {
          const carGroupMat = slot.cars[cIdx].matrixWorld;
          const cm = carGroupMat.elements;
          const fwdX = cm[0];
          const fwdZ = cm[2];
          const sideX = cm[8];
          const sideZ = cm[10];
          const carWx = cm[12];
          const carWy = cm[13];
          const carWz = cm[14];
          if (!sphereIntersectsCone(carWx, carWy + 2.2, carWz, 6.8, cone)) continue;

          let buf = getBuffer(ptr + occluderTemplates.carShell.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            occluderTemplates.carShell,
            carGroupMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );

          if (cIdx === 0) {
            buf = getBuffer(ptr + occluderTemplates.rearCab.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.rearCab,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          } else if (cIdx === slot.cars.length - 1) {
            buf = getBuffer(ptr + occluderTemplates.frontCab.maxOutputTriangles * 9);
            ptr = extrudePerspectiveIntoBuffer(
              occluderTemplates.frontCab,
              carGroupMat,
              cone.origin,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          }

          for (let s = 0; s < 2; s++) {
            const isMinus = s === 0;
            const slide = isMinus ? nearSlide : farSlide;
            const closedTpl = isMinus
              ? occluderTemplates.closedDoorsMinusZ
              : occluderTemplates.closedDoorsPlusZ;
            if (slide <= 0.015) {
              buf = getBuffer(ptr + closedTpl.maxOutputTriangles * 9);
              ptr = extrudePerspectiveIntoBuffer(
                closedTpl,
                carGroupMat,
                cone.origin,
                extrudeDist,
                bias,
                buf,
                ptr
              );
            } else {
              const doorZ = isMinus ? -1.48 : 1.48;
              for (let d = 0; d < SUBWAY_DOOR_XS.length; d++) {
                const dx = SUBWAY_DOOR_XS[d];
                if (
                  !sphereIntersectsCone(
                    carWx + fwdX * dx + sideX * doorZ,
                    carWy + 2.15,
                    carWz + fwdZ * dx + sideZ * doorZ,
                    1.85,
                    cone
                  )
                ) {
                  continue;
                }
                for (const leafSign of [-1, 1]) {
                  const lx = dx + leafSign * (0.33 + slide);

                  _occScaleMat.makeScale(0.65, 0.68, 0.06);
                  _occScaleMat.setPosition(lx, 1.35, doorZ);
                  _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                  buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                  ptr = extrudePerspectiveIntoBuffer(
                    UNIT_BOX_OCCLUDER,
                    _occWorldMat,
                    cone.origin,
                    extrudeDist,
                    bias,
                    buf,
                    ptr
                  );

                  _occScaleMat.makeScale(0.16, 1.42, 0.06);
                  _occScaleMat.setPosition(lx - leafSign * 0.245, 2.38, doorZ);
                  _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                  buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                  ptr = extrudePerspectiveIntoBuffer(
                    UNIT_BOX_OCCLUDER,
                    _occWorldMat,
                    cone.origin,
                    extrudeDist,
                    bias,
                    buf,
                    ptr
                  );

                  _occScaleMat.setPosition(lx + leafSign * 0.245, 2.38, doorZ);
                  _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                  buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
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
              }
            }
          }
        }

        for (let g = 0; g < slot.gangways.length; g++) {
          const gMat = slot.gangways[g].occluderNode.matrixWorld;
          const gm = gMat.elements;
          if (!sphereIntersectsCone(gm[12], gm[13] + 2.1, gm[14], 2.2, cone)) {
            continue;
          }
          const buf = getBuffer(ptr + occluderTemplates.gangway.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            occluderTemplates.gangway,
            gMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
      }
    }
    if (
      !cone.isUnderground &&
      (cone.includeDynamicMonorail ||
        cone.id.startsWith('mono_hl_') ||
        cone.id === 'player_fl' ||
        cone.id.startsWith('zepp_') ||
        cone.origin.y >= 8.0)
    ) {
      for (let mIdx = 0; mIdx < MONO_POOL_SIZE; mIdx++) {
      const slot = monoPool[mIdx];
      if (!slot.group.visible || cone.id === `mono_hl_${mIdx}`) continue;

      const midM = slot.cars[1].matrixWorld.elements;
      if (!sphereIntersectsCone(midM[12], midM[13] - 2.2, midM[14], 22.0, cone)) continue;

      for (let cIdx = 0; cIdx < slot.cars.length; cIdx++) {
        const carGroupMat = slot.cars[cIdx].matrixWorld;
        const cm = carGroupMat.elements;
        const fwdX = cm[0];
        const fwdZ = cm[2];
        const sideX = cm[8];
        const sideZ = cm[10];
        const carWx = cm[12];
        const carWy = cm[13];
        const carWz = cm[14];
        if (!sphereIntersectsCone(carWx, carWy - 2.2, carWz, 6.8, cone)) continue;

        let buf = getBuffer(ptr + monoOccluderTemplates.carShell.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          monoOccluderTemplates.carShell,
          carGroupMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );

        if (cIdx === 0) {
          buf = getBuffer(ptr + monoOccluderTemplates.rearCab.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            monoOccluderTemplates.rearCab,
            carGroupMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        } else if (cIdx === slot.cars.length - 1) {
          buf = getBuffer(ptr + monoOccluderTemplates.frontCab.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            monoOccluderTemplates.frontCab,
            carGroupMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }

        buf = getBuffer(ptr + monoOccluderTemplates.closedDoorsPlusZ.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          monoOccluderTemplates.closedDoorsPlusZ,
          carGroupMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );

        if (slot.lastDoorOpen <= 0.02) {
          buf = getBuffer(ptr + monoOccluderTemplates.closedDoorsMinusZ.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            monoOccluderTemplates.closedDoorsMinusZ,
            carGroupMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        } else {
          const doorZ = -MONO_DOOR_Z;
          const slide = slot.lastDoorOpen * 0.64;
          for (let d = 0; d < SUBWAY_DOOR_XS.length; d++) {
            const dx = SUBWAY_DOOR_XS[d];
            if (
              !sphereIntersectsCone(
                carWx + fwdX * dx + sideX * doorZ,
                carWy + 2.15 + MONO_DOOR_Y_OFFSET,
                carWz + fwdZ * dx + sideZ * doorZ,
                1.85,
                cone
              )
            ) {
              continue;
            }
            for (const leafSign of [-1, 1]) {
              const lx = dx + leafSign * (0.33 + slide);

              _occScaleMat.makeScale(0.65, 0.68, 0.06);
              _occScaleMat.setPosition(lx, 1.35 + MONO_DOOR_Y_OFFSET, doorZ);
              _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
              ptr = extrudePerspectiveIntoBuffer(
                UNIT_BOX_OCCLUDER,
                _occWorldMat,
                cone.origin,
                extrudeDist,
                bias,
                buf,
                ptr
              );

              _occScaleMat.makeScale(0.16, 1.42, 0.06);
              _occScaleMat.setPosition(lx - leafSign * 0.245, 2.38 + MONO_DOOR_Y_OFFSET, doorZ);
              _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
              ptr = extrudePerspectiveIntoBuffer(
                UNIT_BOX_OCCLUDER,
                _occWorldMat,
                cone.origin,
                extrudeDist,
                bias,
                buf,
                ptr
              );

              _occScaleMat.setPosition(lx + leafSign * 0.245, 2.38 + MONO_DOOR_Y_OFFSET, doorZ);
              _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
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
          }
        }
      }

      for (let g = 0; g < slot.gangways.length; g++) {
        const gMat = slot.gangways[g].occluderNode.matrixWorld;
        const gm = gMat.elements;
        if (!sphereIntersectsCone(gm[12], gm[13] + 2.1 + MONO_DOOR_Y_OFFSET, gm[14], 2.2, cone)) {
          continue;
        }
        const buf = getBuffer(ptr + monoOccluderTemplates.gangway.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          monoOccluderTemplates.gangway,
          gMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );
      }
      }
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
    const maxDistSq = 115 * 115;

    const appendDirPool = (
      targetPool: TrainPoolSlot[],
      count: number,
      carOffsets: readonly number[],
      templates: TrainOccluderTemplates,
      doorYOffset: number
    ) => {
      for (let sIdx = 0; sIdx < count; sIdx++) {
        const slot = targetPool[sIdx];
        if (!slot.group.visible) continue;

        const gm = slot.group.matrixWorld.elements;
        const fwdX = gm[0];
        const fwdZ = gm[2];
        const gx0 = gm[12];
        const gz0 = gm[14];

        const tdx = gx0 - cameraPos.x;
        const tdz = gz0 - cameraPos.z;
        if (tdx * tdx + tdz * tdz > (115 + 25) * (115 + 25)) continue;

        for (let cIdx = 0; cIdx < carOffsets.length; cIdx++) {
          const cx = carOffsets[cIdx];
          const carWx = gx0 + fwdX * cx;
          const carWz = gz0 + fwdZ * cx;
          const cdx = carWx - cameraPos.x;
          const cdz = carWz - cameraPos.z;
          if (cdx * cdx + cdz * cdz > maxDistSq) continue;

          _occWorldMat.copy(slot.cars[cIdx].matrixWorld);

          let buf = getBuffer(ptr + templates.carShell.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            templates.carShell,
            _occWorldMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );

          if (cIdx === 0) {
            buf = getBuffer(ptr + templates.rearCab.maxOutputTriangles * 9);
            ptr = extrudeTemplateIntoBuffer(
              templates.rearCab,
              _occWorldMat,
              lightDir,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          } else if (cIdx === carOffsets.length - 1) {
            buf = getBuffer(ptr + templates.frontCab.maxOutputTriangles * 9);
            ptr = extrudeTemplateIntoBuffer(
              templates.frontCab,
              _occWorldMat,
              lightDir,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          }

          const closedSideTpl = slot.lastPlatformOnPlusZ
            ? templates.closedDoorsMinusZ
            : templates.closedDoorsPlusZ;
          buf = getBuffer(ptr + closedSideTpl.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            closedSideTpl,
            _occWorldMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );

          if (slot.lastDoorOpen <= 0.02) {
            const platClosedTpl = slot.lastPlatformOnPlusZ
              ? templates.closedDoorsPlusZ
              : templates.closedDoorsMinusZ;
            buf = getBuffer(ptr + platClosedTpl.maxOutputTriangles * 9);
            ptr = extrudeTemplateIntoBuffer(
              platClosedTpl,
              _occWorldMat,
              lightDir,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          } else {
            const doorZ = slot.lastPlatformOnPlusZ ? 1.48 : -1.48;
            const slide = slot.lastDoorOpen * 0.64;
            const carMat = slot.cars[cIdx].matrixWorld;
            for (let d = 0; d < SUBWAY_DOOR_XS.length; d++) {
              const dx = SUBWAY_DOOR_XS[d];
              for (const leafSign of [-1, 1]) {
                const lx = dx + leafSign * (0.33 + slide);

                // Lower solid door leaf
                _occScaleMat.makeScale(0.65, 0.67, 0.03);
                _occScaleMat.setPosition(lx, 1.355 + doorYOffset, doorZ);
                _occWorldMat.multiplyMatrices(carMat, _occScaleMat);
                buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                ptr = extrudeTemplateIntoBuffer(
                  UNIT_BOX_OCCLUDER,
                  _occWorldMat,
                  lightDir,
                  extrudeDist,
                  bias,
                  buf,
                  ptr
                );

                // Top door transom rail
                _occScaleMat.makeScale(0.65, 0.21, 0.03);
                _occScaleMat.setPosition(lx, 3.175 + doorYOffset, doorZ);
                _occWorldMat.multiplyMatrices(carMat, _occScaleMat);
                buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                ptr = extrudeTemplateIntoBuffer(
                  UNIT_BOX_OCCLUDER,
                  _occWorldMat,
                  lightDir,
                  extrudeDist,
                  bias,
                  buf,
                  ptr
                );

                // Inner door stile around window
                _occScaleMat.makeScale(0.155, 1.38, 0.03);
                _occScaleMat.setPosition(lx - leafSign * 0.2475, 2.38 + doorYOffset, doorZ);
                _occWorldMat.multiplyMatrices(carMat, _occScaleMat);
                buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                ptr = extrudeTemplateIntoBuffer(
                  UNIT_BOX_OCCLUDER,
                  _occWorldMat,
                  lightDir,
                  extrudeDist,
                  bias,
                  buf,
                  ptr
                );

                // Outer door stile around window
                _occScaleMat.setPosition(lx + leafSign * 0.2475, 2.38 + doorYOffset, doorZ);
                _occWorldMat.multiplyMatrices(carMat, _occScaleMat);
                buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                ptr = extrudeTemplateIntoBuffer(
                  UNIT_BOX_OCCLUDER,
                  _occWorldMat,
                  lightDir,
                  extrudeDist,
                  bias,
                  buf,
                  ptr
                );
              }
            }
          }
        }

        // Inter-car gangways
        for (let g = 0; g < slot.gangways.length; g++) {
          const gMat = slot.gangways[g].occluderNode.matrixWorld;
          const gm = gMat.elements;
          const gdx = gm[12] - cameraPos.x;
          const gdz = gm[14] - cameraPos.z;
          if (gdx * gdx + gdz * gdz > maxDistSq) continue;
          const buf = getBuffer(ptr + templates.gangway.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            templates.gangway,
            gMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
      }
    };

    // Only E-W green trains (y = -7.02) run outdoors in sunken gardens; Yellow Line monorail & Green Yard run outdoors above/at surface
    if (cameraPos.y <= 3.5) {
      appendDirPool(pool, POOL_SIZE, SUBWAY_CAR_OFFSETS, occluderTemplates, 0);
    }

    if (cameraPos.y <= 18.0) {
      for (let yIdx = 0; yIdx < GREEN_YARD_POOL_SIZE; yIdx++) {
        const slot = yardPool[yIdx];
        if (!slot.group.visible) continue;

        const midE = slot.cars[1].matrixWorld.elements;
        const tdx = midE[12] - cameraPos.x;
        const tdz = midE[14] - cameraPos.z;
        if (tdx * tdx + tdz * tdz > (115 + 28) * (115 + 28)) continue;

        const nearSlide = slot.lastDoorNear ?? 0;
        const farSlide = slot.lastDoorFar ?? 0;

        for (let cIdx = 0; cIdx < slot.cars.length; cIdx++) {
          const carGroupMat = slot.cars[cIdx].matrixWorld;
          const cm = carGroupMat.elements;
          const cdx = cm[12] - cameraPos.x;
          const cdz = cm[14] - cameraPos.z;
          if (cdx * cdx + cdz * cdz > maxDistSq) continue;

          let buf = getBuffer(ptr + occluderTemplates.carShell.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            occluderTemplates.carShell,
            carGroupMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );

          if (cIdx === 0) {
            buf = getBuffer(ptr + occluderTemplates.rearCab.maxOutputTriangles * 9);
            ptr = extrudeTemplateIntoBuffer(
              occluderTemplates.rearCab,
              carGroupMat,
              lightDir,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          } else if (cIdx === slot.cars.length - 1) {
            buf = getBuffer(ptr + occluderTemplates.frontCab.maxOutputTriangles * 9);
            ptr = extrudeTemplateIntoBuffer(
              occluderTemplates.frontCab,
              carGroupMat,
              lightDir,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          }

          for (let s = 0; s < 2; s++) {
            const isMinus = s === 0;
            const slide = isMinus ? nearSlide : farSlide;
            const closedTpl = isMinus
              ? occluderTemplates.closedDoorsMinusZ
              : occluderTemplates.closedDoorsPlusZ;
            if (slide <= 0.015) {
              buf = getBuffer(ptr + closedTpl.maxOutputTriangles * 9);
              ptr = extrudeTemplateIntoBuffer(
                closedTpl,
                carGroupMat,
                lightDir,
                extrudeDist,
                bias,
                buf,
                ptr
              );
            } else {
              const doorZ = isMinus ? -1.48 : 1.48;
              for (let d = 0; d < SUBWAY_DOOR_XS.length; d++) {
                const dx = SUBWAY_DOOR_XS[d];
                for (const leafSign of [-1, 1]) {
                  const lx = dx + leafSign * (0.33 + slide);

                  _occScaleMat.makeScale(0.65, 0.67, 0.03);
                  _occScaleMat.setPosition(lx, 1.355, doorZ);
                  _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                  buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                  ptr = extrudeTemplateIntoBuffer(
                    UNIT_BOX_OCCLUDER,
                    _occWorldMat,
                    lightDir,
                    extrudeDist,
                    bias,
                    buf,
                    ptr
                  );

                  _occScaleMat.makeScale(0.65, 0.21, 0.03);
                  _occScaleMat.setPosition(lx, 3.175, doorZ);
                  _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                  buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                  ptr = extrudeTemplateIntoBuffer(
                    UNIT_BOX_OCCLUDER,
                    _occWorldMat,
                    lightDir,
                    extrudeDist,
                    bias,
                    buf,
                    ptr
                  );

                  _occScaleMat.makeScale(0.155, 1.38, 0.03);
                  _occScaleMat.setPosition(lx - leafSign * 0.2475, 2.38, doorZ);
                  _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                  buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                  ptr = extrudeTemplateIntoBuffer(
                    UNIT_BOX_OCCLUDER,
                    _occWorldMat,
                    lightDir,
                    extrudeDist,
                    bias,
                    buf,
                    ptr
                  );

                  _occScaleMat.setPosition(lx + leafSign * 0.2475, 2.38, doorZ);
                  _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
                  buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
                  ptr = extrudeTemplateIntoBuffer(
                    UNIT_BOX_OCCLUDER,
                    _occWorldMat,
                    lightDir,
                    extrudeDist,
                    bias,
                    buf,
                    ptr
                  );
                }
              }
            }
          }
        }

        for (let g = 0; g < slot.gangways.length; g++) {
          const gMat = slot.gangways[g].occluderNode.matrixWorld;
          const gm = gMat.elements;
          const gdx = gm[12] - cameraPos.x;
          const gdz = gm[14] - cameraPos.z;
          if (gdx * gdx + gdz * gdz > maxDistSq) continue;
          const buf = getBuffer(ptr + occluderTemplates.gangway.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            occluderTemplates.gangway,
            gMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
      }

      // Surface Red Line trains ascending the open-cut ramp, rolling through the country yard, & rounding the 180° loop
      for (let rIdx = 0; rIdx < DIAG_POOL_SIZE; rIdx++) {
        const slot = redPool[rIdx];
        if (!slot.group.visible) continue;

        const midE = slot.cars[1].matrixWorld.elements;
        if (midE[13] < -6.2) continue;
        const tdx = midE[12] - cameraPos.x;
        const tdz = midE[14] - cameraPos.z;
        if (tdx * tdx + tdz * tdz > (115 + 28) * (115 + 28)) continue;

        for (let cIdx = 0; cIdx < slot.cars.length; cIdx++) {
          const carGroupMat = slot.cars[cIdx].matrixWorld;
          const cm = carGroupMat.elements;
          if (cm[13] < -6.2) continue;
          const cdx = cm[12] - cameraPos.x;
          const cdz = cm[14] - cameraPos.z;
          if (cdx * cdx + cdz * cdz > maxDistSq) continue;

          let buf = getBuffer(ptr + occluderTemplates.carShell.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            occluderTemplates.carShell,
            carGroupMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );

          if (cIdx === 0) {
            buf = getBuffer(ptr + occluderTemplates.rearCab.maxOutputTriangles * 9);
            ptr = extrudeTemplateIntoBuffer(
              occluderTemplates.rearCab,
              carGroupMat,
              lightDir,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          } else if (cIdx === slot.cars.length - 1) {
            buf = getBuffer(ptr + occluderTemplates.frontCab.maxOutputTriangles * 9);
            ptr = extrudeTemplateIntoBuffer(
              occluderTemplates.frontCab,
              carGroupMat,
              lightDir,
              extrudeDist,
              bias,
              buf,
              ptr
            );
          }

          buf = getBuffer(ptr + occluderTemplates.closedDoorsMinusZ.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            occluderTemplates.closedDoorsMinusZ,
            carGroupMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
          buf = getBuffer(ptr + occluderTemplates.closedDoorsPlusZ.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            occluderTemplates.closedDoorsPlusZ,
            carGroupMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }

        for (let g = 0; g < slot.gangways.length; g++) {
          const gMat = slot.gangways[g].occluderNode.matrixWorld;
          const gm = gMat.elements;
          if (gm[13] < -6.2) continue;
          const gdx = gm[12] - cameraPos.x;
          const gdz = gm[14] - cameraPos.z;
          if (gdx * gdx + gdz * gdz > maxDistSq) continue;
          const buf = getBuffer(ptr + occluderTemplates.gangway.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            occluderTemplates.gangway,
            gMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
      }
    }

    for (let mIdx = 0; mIdx < MONO_POOL_SIZE; mIdx++) {
      const slot = monoPool[mIdx];
      if (!slot.group.visible) continue;

      const midE = slot.cars[1].matrixWorld.elements;
      const tdx = midE[12] - cameraPos.x;
      const tdz = midE[14] - cameraPos.z;
      if (tdx * tdx + tdz * tdz > (115 + 25) * (115 + 25)) continue;

      for (let cIdx = 0; cIdx < slot.cars.length; cIdx++) {
        const carGroupMat = slot.cars[cIdx].matrixWorld;
        const cm = carGroupMat.elements;
        const cdx = cm[12] - cameraPos.x;
        const cdz = cm[14] - cameraPos.z;
        if (cdx * cdx + cdz * cdz > maxDistSq) continue;

        let buf = getBuffer(ptr + monoOccluderTemplates.carShell.maxOutputTriangles * 9);
        ptr = extrudeTemplateIntoBuffer(
          monoOccluderTemplates.carShell,
          carGroupMat,
          lightDir,
          extrudeDist,
          bias,
          buf,
          ptr
        );

        if (cIdx === 0) {
          buf = getBuffer(ptr + monoOccluderTemplates.rearCab.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            monoOccluderTemplates.rearCab,
            carGroupMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        } else if (cIdx === slot.cars.length - 1) {
          buf = getBuffer(ptr + monoOccluderTemplates.frontCab.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            monoOccluderTemplates.frontCab,
            carGroupMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }

        buf = getBuffer(ptr + monoOccluderTemplates.closedDoorsPlusZ.maxOutputTriangles * 9);
        ptr = extrudeTemplateIntoBuffer(
          monoOccluderTemplates.closedDoorsPlusZ,
          carGroupMat,
          lightDir,
          extrudeDist,
          bias,
          buf,
          ptr
        );

        if (slot.lastDoorOpen <= 0.02) {
          buf = getBuffer(ptr + monoOccluderTemplates.closedDoorsMinusZ.maxOutputTriangles * 9);
          ptr = extrudeTemplateIntoBuffer(
            monoOccluderTemplates.closedDoorsMinusZ,
            carGroupMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        } else {
          const slide = slot.lastDoorOpen * 0.64;
          for (let d = 0; d < SUBWAY_DOOR_XS.length; d++) {
            const dx = SUBWAY_DOOR_XS[d];
            for (const leafSign of [-1, 1]) {
              const lx = dx + leafSign * (0.33 + slide);

              _occScaleMat.makeScale(0.65, 0.67, 0.03);
              _occScaleMat.setPosition(lx, 1.355 + MONO_DOOR_Y_OFFSET, -MONO_DOOR_Z);
              _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
              ptr = extrudeTemplateIntoBuffer(
                UNIT_BOX_OCCLUDER,
                _occWorldMat,
                lightDir,
                extrudeDist,
                bias,
                buf,
                ptr
              );

              _occScaleMat.makeScale(0.65, 0.21, 0.03);
              _occScaleMat.setPosition(lx, 3.175 + MONO_DOOR_Y_OFFSET, -MONO_DOOR_Z);
              _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
              ptr = extrudeTemplateIntoBuffer(
                UNIT_BOX_OCCLUDER,
                _occWorldMat,
                lightDir,
                extrudeDist,
                bias,
                buf,
                ptr
              );

              _occScaleMat.makeScale(0.155, 1.38, 0.03);
              _occScaleMat.setPosition(lx - leafSign * 0.2475, 2.38 + MONO_DOOR_Y_OFFSET, -MONO_DOOR_Z);
              _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
              ptr = extrudeTemplateIntoBuffer(
                UNIT_BOX_OCCLUDER,
                _occWorldMat,
                lightDir,
                extrudeDist,
                bias,
                buf,
                ptr
              );

              _occScaleMat.setPosition(lx + leafSign * 0.2475, 2.38 + MONO_DOOR_Y_OFFSET, -MONO_DOOR_Z);
              _occWorldMat.multiplyMatrices(carGroupMat, _occScaleMat);
              buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
              ptr = extrudeTemplateIntoBuffer(
                UNIT_BOX_OCCLUDER,
                _occWorldMat,
                lightDir,
                extrudeDist,
                bias,
                buf,
                ptr
              );
            }
          }
        }
      }

      for (let g = 0; g < slot.gangways.length; g++) {
        const gMat = slot.gangways[g].occluderNode.matrixWorld;
        const gm = gMat.elements;
        const gdx = gm[12] - cameraPos.x;
        const gdz = gm[14] - cameraPos.z;
        if (gdx * gdx + gdz * gdz > maxDistSq) continue;
        const buf = getBuffer(ptr + monoOccluderTemplates.gangway.maxOutputTriangles * 9);
        ptr = extrudeTemplateIntoBuffer(
          monoOccluderTemplates.gangway,
          gMat,
          lightDir,
          extrudeDist,
          bias,
          buf,
          ptr
        );
      }
    }
    return ptr;
  };

  return {
    group: rootGroup,
    update,
    syncGreenYardSimulation,
    stepGreenYardSimulation,
    getGreenYardSimulation,
    adoptRiderIntoGreenYard,
    evalYardRiderFrame,
    evalEwLoopRiderFrame,
    getEwLoopHandoff,
    getActiveTrainWinds: () => activeTrainWinds,
    getHeadlights,
    getLocalTrainStateById,
    getLocalTrainDelta,
    findStopOrBoardingTrainNear,
    findMovingTrainHittingPlayer,
    isTrainOpenDoorAt,
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose: () => {
      for (const s of pool) {
        for (const cs of s.carStraps) {
          cs.dropInst.dispose();
          cs.handleInst.dispose();
        }
      }
      for (const s of yardPool) {
        for (const cs of s.carStraps) {
          cs.dropInst.dispose();
          cs.handleInst.dispose();
        }
      }
      for (const s of redPool) {
        for (const cs of s.carStraps) {
          cs.dropInst.dispose();
          cs.handleInst.dispose();
        }
      }
      for (const s of bluePool) {
        for (const cs of s.carStraps) {
          cs.dropInst.dispose();
          cs.handleInst.dispose();
        }
      }
      for (const s of monoPool) {
        for (const cs of s.carStraps) {
          cs.dropInst.dispose();
          cs.handleInst.dispose();
        }
      }
      sharedGeos.forEach((g) => g.dispose());
      sharedMats.forEach((m) => m.dispose());
      sharedTexs.forEach((t) => t.dispose());
    },
  };
}
