import * as THREE from 'three';
import {
  ConeLightData,
  StaticOccluderRecord,
  TrafficVehicleObstacle,
} from '../../types/world';
import { hashCoords, mulberry32 } from '../../utils/prng';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  UNIT_BOX_OCCLUDER,
  buildStaticOccluderRecord,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  GRID_STEP,
  WATERFRONT_BZ,
  getCountryTerrainHeightAt,
  getUncarvedCountryTerrainHeightAt,
} from './shared';
import { evalRiverBridgeDeckAt } from './riverNetwork';
import { StreetcarNetwork } from './streetcarNetwork';
import {
  TRUCK_LANE_OFFSET,
  TruckYardBay,
  getMonorailStreetFootingObstacles,
  getYardBaysInRange,
  isTruckEWRoadOpen,
  isTruckNSRoadOpen,
} from './truckYards';
import {
  evalWestRailCrossingVehicleCap,
  evalWestRailRoadCrossingY,
  evalWestRailTrainCollision,
} from './westRailNetwork';
import {
  VAN_CARGO_FLOOR_Y,
  VAN_FRONT_WHEEL_X,
  VAN_FRONT_WHEEL_Y,
  VAN_FRONT_WHEEL_Z,
  VAN_HEADLIGHT_X,
  VAN_HEADLIGHT_Y,
  VAN_HEADLIGHT_Z,
  VAN_REAR_DOOR_HINGE_X,
  VAN_REAR_DOOR_HINGE_Z,
  VAN_REAR_WHEEL_X,
  VAN_REAR_WHEEL_Y,
  VAN_REAR_WHEEL_Z,
  VAN_RIDER_EYE_OFFSET_Y,
  bakeStreamlinerVanGroup,
  buildMergedVanWheelGeometry,
  buildStreamlinerVanOccluderSpecs,
  populateStreamlinerVanBody,
  populateStreamlinerVanRearDoor,
} from './streamlinerVan';
import {
  BumpRecoverStage,
  CLOTHOID_LEN_PER_OFFSET,
  CLOTHOID_PEAK_CURV_TIMES_OFFSET,
  ClothoidTurnSample,
  computeBackupRecoverySteer,
  computeClothoidTurnSpeedLimit,
  computePurePursuitSteer,
  evalC2SwerveBump,
  projectPointOntoPathWindow,
  sampleClothoidQuarterTurn,
  slewSteerAngle,
  stepAckermannPose,
  wrapAngleRad,
} from './vehicleKinematics';

export const TRUCK_MIN_YARD_DWELL_SEC = 120;
export const TRUCK_SCALE = 1.2;
export const TRUCK_HALF_LEN = 3.23; // 2.69 * 1.2
export const TRUCK_HALF_WIDTH = 1.25; // 1.04 * 1.2
export const TRUCK_WHEELBASE = 3.984; // Front z=+2.112, Rear z=-1.872
export const TRUCK_BED_FLOOR_Y = 1.236; // Top of weathered timber flatbed deck
export const TRUCK_BED_MIN_ALONG = -3.02;
export const TRUCK_BED_MAX_ALONG = -1.1;
export const TRUCK_BED_HALF_LAT = 0.96;
export const TRUCK_POOL_SIZE = 10;
const TRUCK_MAX_TURN_LAT_ACCEL = 1.5; // m/s^2 (~0.15g realistic heavy truck / van cornering)
const TRUCK_MAX_STEER_RAD = 0.58; // ~33 deg front-wheel lock

export type TruckPhase =
  | 'PARKED_IN_YARD'
  | 'LEAVING_YARD'
  | 'DRIVING_ROAD'
  | 'ENTERING_YARD';

export interface DrivingTruckAudioStatus {
  nearestDist: number;
  engineIntensity: number;
  engineRpm: number;
  engineLurch: number;
  enginePan: number;
  brakeSqueal: number;
  brakePan: number;
}

export interface TruckCollisionResult {
  x: number;
  z: number;
  hit: boolean;
  shoved: boolean;
  impulseX: number;
  impulseZ: number;
  shoveSide: -1 | 0 | 1;
}

export interface TruckBoardCandidate {
  truckId: number;
  isVan: boolean;
  relAlong: number;
  relLat: number;
  distance: number;
  autoStepIn: boolean;
  speedMps: number;
  destLabel: string;
}

export interface TruckRiderState {
  truckId: number;
  isVan: boolean;
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  yaw: number;
  bedFloorY: number;
  cabPitchRad: number;
  cabRollRad: number;
  cabBounceY: number;
  signedSpeed: number;
  phase: TruckPhase;
  destLabel: string;
}

export interface DrivingTruckDebugSnapshot {
  id: number;
  isVan: boolean;
  phase: TruckPhase;
  originBayId: string;
  destBayId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  signedSpeed: number;
  gear: number;
  shifting: boolean;
  cabPitchRad: number;
  cabRollRad: number;
  cabBounceY: number;
  brakeSqueal: number;
  yielding: boolean;
  yieldJerkPulse: number;
  bumpCount: number;
  dwellRemaining: number;
  hasMoved: boolean;
  completedTrips: number;
  turnIntervals: number[];
  lastDwellDuration: number;
}

export interface DrivingTruckSystem {
  group: THREE.Group;
  update: (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    externalObstacles: readonly TrafficVehicleObstacle[],
    options?: { hideForHotel?: boolean }
  ) => DrivingTruckAudioStatus;
  getHeadlights: (out: ConeLightData[]) => void;
  getActiveVehicleObstacles: (out: TrafficVehicleObstacle[]) => void;
  findBoardableTruckBedNear: (
    px: number,
    pz: number,
    footY: number
  ) => TruckBoardCandidate | null;
  /** Nearest active truck or cargo van regardless of speed or bed proximity (for the HUD ride button). */
  findNearestTruck: (
    px: number,
    pz: number,
    maxDist: number
  ) => { truckId: number; distance: number } | null;
  getTruckRiderStateById: (
    truckId: number,
    out?: TruckRiderState
  ) => TruckRiderState | null;
  computeTruckBedEyeWorld: (
    truckId: number,
    relAlong: number,
    relLat: number,
    out: THREE.Vector3
  ) => boolean;
  getTruckBodyTiltQuaternion: (
    truckId: number,
    out: THREE.Quaternion
  ) => boolean;
  triggerRearDoorOpen: (truckId: number, durationSec?: number) => void;
  resolvePlayerCollision: (
    x: number,
    z: number,
    radius: number,
    footY: number,
    preferSide?: -1 | 1,
    excludeTruckId?: number
  ) => TruckCollisionResult;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  getDebugSnapshots: () => DrivingTruckDebugSnapshot[];
  dispose: () => void;
}

interface TruckPathSwerve {
  peak: number;
  centerS: number;
  leadLen: number;
  trailLen: number;
}

interface TruckPathSegment {
  type: 'line' | 'arc';
  sStart: number;
  sEnd: number;
  len: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y0: number;
  y1: number;
  tx: number;
  tz: number;
  t1x: number;
  t1z: number;
  cx: number;
  cz: number;
  radius: number;
  startAngle: number;
  sweepAngle: number;
  curvature: number;
  speedLimit: number;
  isReverse: boolean;
  swerves?: TruckPathSwerve[];
}

interface PathSample {
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  curvature: number;
  speedLimit: number;
  isReverse: boolean;
}

interface PlannedRouteData {
  destBay: TruckYardBay;
  leaveSegments: TruckPathSegment[];
  leaveTotalLen: number;
  roadSegments: TruckPathSegment[];
  roadTotalLen: number;
  enterSegments: TruckPathSegment[];
  enterTotalLen: number;
  turnIntervals: number[];
}

interface TruckActorState {
  id: number;
  isVan: boolean;
  variantIdx: number;
  withCargo: boolean;
  phase: TruckPhase;
  originBay: TruckYardBay;
  destBay: TruckYardBay | null;
  leaveSegments: TruckPathSegment[];
  leaveTotalLen: number;
  roadSegments: TruckPathSegment[];
  roadTotalLen: number;
  enterSegments: TruckPathSegment[];
  enterTotalLen: number;
  turnIntervals: number[];
  pathS: number;
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  yaw: number;
  steerAngle: number;
  wheelRotFront: number;
  wheelRotRear: number;
  signedSpeed: number;
  smoothCurvature: number;
  smoothLatAccel: number;
  gear: 0 | 1 | 2 | 3; // 0 = reverse / neutral
  shifting: boolean;
  clutchPauseTimer: number;
  shiftEngageTimer: number;
  shiftDir: 1 | -1;
  pendingGear: 1 | 2 | 3;
  haltReboundTimer: number;
  wasMovingLastStep: boolean;
  brakePhase: number;
  enginePhase: number;
  yieldPhase: number;
  yielding: boolean;
  yieldBlockedTimer: number;
  yieldJerkPulse: number;
  lateralOffset: number;
  lateralVel: number;
  lateralYawOffset: number;
  cabPitchRad: number;
  cabRollRad: number;
  cabBounceY: number;
  cabLatJiggle: number;
  swayPhase: number;
  roadJigglePhase: number;
  bumpOffsetX: number;
  bumpOffsetZ: number;
  bumpVelX: number;
  bumpVelZ: number;
  bumpYawOffset: number;
  bumpYawVel: number;
  bumpRollImpulse: number;
  bumpPitchImpulse: number;
  bumpStunTimer: number;
  bumpRecoverStage: BumpRecoverStage;
  bumpRecoverTimer: number;
  bumpRecoverBackupDist: number;
  bumpRecoverTargetBackup: number;
  bumpRecoverSteerTarget: number;
  bumpRecoverRetries: number;
  bumpCount: number;
  engineRpm: number;
  engineLurch: number;
  brakeSqueal: number;
  isBraking: boolean;
  dwellRemaining: number;
  lastDwellDuration: number;
  hasMoved: boolean;
  completedTrips: number;
  rearDoorOpen: number;
  rearDoorHoldTimer: number;
}

interface TruckVisualSlot {
  isVan: boolean;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  rearDoorL: THREE.Group | null;
  rearDoorR: THREE.Group | null;
  steerFL: THREE.Group;
  steerFR: THREE.Group;
  wheelFL: THREE.Group;
  wheelFR: THREE.Group;
  wheelRL: THREE.Group;
  wheelRR: THREE.Group;
  brakeLampMeshes: THREE.Mesh[];
  bodyVariantMeshes: Array<{ variant: number; withCargo: boolean; mesh: THREE.Mesh }>;
  doorLVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }>;
  doorRVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }>;
  bodyMatrixWorld: THREE.Matrix4;
  visible: boolean;
}

// 4-Connected cardinals in XZ plane
const DIRS: ReadonlyArray<{ dx: number; dz: number; rx: number; rz: number }> = [
  { dx: 1, dz: 0, rx: 0, rz: 1 },   // 0: +X East (right = +Z)
  { dx: -1, dz: 0, rx: 0, rz: -1 }, // 1: -X West (right = -Z)
  { dx: 0, dz: 1, rx: -1, rz: 0 },  // 2: +Z South (right = -X)
  { dx: 0, dz: -1, rx: 1, rz: 0 },  // 3: -Z North (right = +X)
];

function dirIndexOf(dx: number, dz: number): number {
  if (dx > 0.5) return 0;
  if (dx < -0.5) return 1;
  if (dz > 0.5) return 2;
  return 3;
}

const _truckClothoidScratch: ClothoidTurnSample = {
  x: 0,
  z: 0,
  tx: 0,
  tz: 1,
  curvature: 0,
};
const _truckSwerveScratch = { val: 0, dVal: 0, d2Val: 0 };

function appendLineSegment(
  segs: TruckPathSegment[],
  x0: number,
  z0: number,
  y0: number,
  x1: number,
  z1: number,
  y1: number,
  speedLimit: number,
  isReverse: boolean,
  swerves?: Array<{ peak: number; relCenterS: number; leadLen: number; trailLen: number }>
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.02) return;
  const sStart = segs.length > 0 ? segs[segs.length - 1].sEnd : 0;
  segs.push({
    type: 'line',
    sStart,
    sEnd: sStart + len,
    len,
    x0,
    z0,
    x1,
    z1,
    y0,
    y1,
    tx: dx / len,
    tz: dz / len,
    t1x: dx / len,
    t1z: dz / len,
    cx: 0,
    cz: 0,
    radius: 0,
    startAngle: 0,
    sweepAngle: 0,
    curvature: 0,
    speedLimit,
    isReverse,
    swerves:
      swerves && swerves.length > 0
        ? swerves.map((sw) => ({
            peak: sw.peak,
            centerS: sStart + sw.relCenterS,
            leadLen: sw.leadLen,
            trailLen: sw.trailLen,
          }))
        : undefined,
  });
}

function appendQuarterArc(
  segs: TruckPathSegment[],
  x0: number,
  z0: number,
  y: number,
  t0x: number,
  t0z: number,
  t1x: number,
  t1z: number,
  turnOffset: number,
  speedLimit: number,
  isReverse: boolean
): void {
  const len = turnOffset * CLOTHOID_LEN_PER_OFFSET;
  const sStart = segs.length > 0 ? segs[segs.length - 1].sEnd : 0;
  // Cross product (t0 x t1) in XZ: negative = +yaw left turn (+steer), positive = -yaw right turn (-steer)
  const cross = t0x * t1z - t0z * t1x;
  const peakSignedCurvature =
    ((cross >= 0 ? -1 : 1) * CLOTHOID_PEAK_CURV_TIMES_OFFSET) / Math.max(0.5, turnOffset);
  segs.push({
    type: 'arc',
    sStart,
    sEnd: sStart + len,
    len,
    x0,
    z0,
    x1: x0 + turnOffset * (t0x + t1x),
    z1: z0 + turnOffset * (t0z + t1z),
    y0: y,
    y1: y,
    tx: t0x,
    tz: t0z,
    t1x,
    t1z,
    cx: x0 + turnOffset * t1x,
    cz: z0 + turnOffset * t1z,
    radius: turnOffset,
    startAngle: 0,
    sweepAngle: cross >= 0 ? -Math.PI * 0.5 : Math.PI * 0.5,
    curvature: peakSignedCurvature,
    speedLimit,
    isReverse,
  });
}

function sampleTruckPath(
  segs: readonly TruckPathSegment[],
  s: number,
  out: PathSample
): PathSample {
  if (segs.length === 0) return out;
  const totalLen = segs[segs.length - 1].sEnd;
  const clampedS = THREE.MathUtils.clamp(s, 0, totalLen);

  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].sEnd < clampedS) lo = mid + 1;
    else hi = mid;
  }
  const seg = segs[lo];
  const localS = clampedS - seg.sStart;
  const u = seg.len > 1e-5 ? localS / seg.len : 0;

  if (seg.type === 'line') {
    let bx = THREE.MathUtils.lerp(seg.x0, seg.x1, u);
    let bz = THREE.MathUtils.lerp(seg.z0, seg.z1, u);
    const by = THREE.MathUtils.lerp(seg.y0, seg.y1, u);
    let tx = seg.tx;
    let tz = seg.tz;
    let curv = 0;

    if (seg.swerves && seg.swerves.length > 0) {
      let totalOffset = 0;
      let totalSlope = 0;
      let totalCurv = 0;
      const rx = -seg.tz;
      const rz = seg.tx;
      for (let k = 0; k < seg.swerves.length; k++) {
        const sw = seg.swerves[k];
        const ds = clampedS - sw.centerS;
        const w = ds <= 0 ? sw.leadLen : sw.trailLen;
        if (w > 0.5 && Math.abs(ds) < w) {
          evalC2SwerveBump(ds, w, _truckSwerveScratch);
          totalOffset += sw.peak * _truckSwerveScratch.val;
          totalSlope += sw.peak * _truckSwerveScratch.dVal;
          totalCurv += sw.peak * _truckSwerveScratch.d2Val;
        }
      }
      if (Math.abs(totalOffset) > 1e-6 || Math.abs(totalSlope) > 1e-6) {
        bx += rx * totalOffset;
        bz += rz * totalOffset;
        const tanNorm = 1 / Math.hypot(1, totalSlope);
        tx = (seg.tx + rx * totalSlope) * tanNorm;
        tz = (seg.tz + rz * totalSlope) * tanNorm;
        // Shifting along right normal (rx, rz) curves clockwise -> negative curvature (right steer)
        curv = -totalCurv * tanNorm * tanNorm * tanNorm;
      }
    }

    out.x = bx;
    out.y = by;
    out.z = bz;
    out.fwdX = seg.isReverse ? -tx : tx;
    out.fwdZ = seg.isReverse ? -tz : tz;
    out.curvature = curv;
    out.speedLimit = seg.speedLimit;
    out.isReverse = seg.isReverse;
    return out;
  }

  sampleClothoidQuarterTurn(
    seg.x0,
    seg.z0,
    seg.tx,
    seg.tz,
    seg.t1x,
    seg.t1z,
    seg.radius,
    seg.curvature,
    u,
    _truckClothoidScratch
  );
  out.x = _truckClothoidScratch.x;
  out.y = THREE.MathUtils.lerp(seg.y0, seg.y1, u);
  out.z = _truckClothoidScratch.z;
  out.fwdX = seg.isReverse ? -_truckClothoidScratch.tx : _truckClothoidScratch.tx;
  out.fwdZ = seg.isReverse ? -_truckClothoidScratch.tz : _truckClothoidScratch.tz;
  out.curvature = _truckClothoidScratch.curvature;
  out.speedLimit = seg.speedLimit;
  out.isReverse = seg.isReverse;
  return out;
}

/**
 * Evaluates whether a driving truck must slow jerkily / yield to an obstacle vehicle
 * (other driving truck, car, or streetcar), and whether to ease right/left to give streetcar passing room.
 */
export function evaluateYieldDecision(
  truckId: number,
  truckX: number,
  truckZ: number,
  fwdX: number,
  fwdZ: number,
  motionDirX: number,
  motionDirZ: number,
  signedSpeed: number,
  obstacles: readonly TrafficVehicleObstacle[],
  yieldBlockedTimer: number
): {
  mustYield: boolean;
  targetMaxSpeed: number;
  desiredLateralShift: number;
  urgentStop: boolean;
} {
  let mustYield = false;
  let urgentStop = false;
  let targetMaxSpeed = 99;
  let desiredLateralShift = 0;

  const sideX = -motionDirZ;
  const sideZ = motionDirX;
  const speedAbs = Math.abs(signedSpeed);
  const truckLookahead = 17.5 + speedAbs * 0.7;

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (obs.id === `trk_${truckId}`) continue;

    const dx0 = obs.x - truckX;
    const dz0 = obs.z - truckZ;
    const distSq0 = dx0 * dx0 + dz0 * dz0;
    if (distSq0 > 38 * 38) continue;

    const obsSpeed = obs.speedMps;
    const alignment = motionDirX * obs.fwdX + motionDirZ * obs.fwdZ;

    // 1. Overtaking faster streetcar approaching behind us in the same lane -> nudge toward center & yield
    if (obs.kind === 'streetcar' && alignment > 0.65 && obsSpeed > 0.5) {
      const alongBehind = dx0 * fwdX + dz0 * fwdZ;
      const latBehind = dx0 * sideX + dz0 * sideZ;
      if (alongBehind > -26.0 && alongBehind < 5.0 && Math.abs(latBehind) < 2.65) {
        desiredLateralShift = -0.35;
        if (alongBehind > -16.0) {
          mustYield = true;
          targetMaxSpeed = Math.min(targetMaxSpeed, 1.4);
        }
      }
    }

    // Check predicted positions over next 2.2 seconds
    const steps = obsSpeed > 0.3 ? 4 : 1;
    for (let s = 0; s < steps; s++) {
      const t = s * 0.7;
      const ox = obs.x + obs.fwdX * obsSpeed * t;
      const oz = obs.z + obs.fwdZ * obsSpeed * t;
      const txP = truckX + motionDirX * Math.min(speedAbs, 6.5) * t;
      const tzP = truckZ + motionDirZ * Math.min(speedAbs, 6.5) * t;
      const ddx = ox - txP;
      const ddz = oz - tzP;

      const along = ddx * motionDirX + ddz * motionDirZ;
      const lat = ddx * sideX + ddz * sideZ;
      const maxRange = obs.kind === 'streetcar' ? truckLookahead + 6.5 : truckLookahead;

      // Immediate relative clearance along truck direction (for t=0 or slow approach)
      const relAlong0 = dx0 * motionDirX + dz0 * motionDirZ;
      const relLat0 = dx0 * sideX + dz0 * sideZ;

      const isParkedCar = obs.kind === 'car' && obsSpeed < 0.15;
      const obsProjectedHalfLat = Math.max(
        obs.halfWidth,
        Math.abs(obs.fwdX * sideX + obs.fwdZ * sideZ) * obs.halfLen
      );
      const latPad = isParkedCar ? 0.05 : Math.abs(alignment) > 0.65 ? 0.25 : 0.65;
      const latEnvelope =
        Math.abs(alignment) > 0.65 || isParkedCar
          ? TRUCK_HALF_WIDTH + obsProjectedHalfLat + latPad
          : TRUCK_HALF_WIDTH + Math.max(obs.halfLen, obs.halfWidth) + 0.65;
      const minBumperGap =
        obs.kind === 'streetcar' ? 5.2 : obs.kind === 'car' ? 3.8 : 4.2;

      const inFuturePath =
        along > -1.0 &&
        along < maxRange &&
        Math.abs(lat) < latEnvelope;

      const immLatPad = isParkedCar ? 0.05 : Math.abs(alignment) > 0.65 ? 0.25 : 0.55;
      const inImmediateFront =
        relAlong0 > 0.2 &&
        relAlong0 < TRUCK_HALF_LEN + obs.halfLen + minBumperGap &&
        Math.abs(relLat0) < TRUCK_HALF_WIDTH + obsProjectedHalfLat + immLatPad;

      if (!inFuturePath && !inImmediateFront) continue;

      // Determine yielding priority
      let shouldYield = false;
      if (obs.kind === 'streetcar' || obs.kind === 'car') {
        shouldYield = true;
      } else {
        // Another driving truck
        if (alignment > 0.7) {
          // Moving same direction: behind yields to vehicle in front
          shouldYield = relAlong0 > 0.2;
        } else if (alignment < -0.7) {
          // Oncoming opposite lanes only yield if severely overlapping laterally
          shouldYield = Math.abs(relLat0) < TRUCK_HALF_WIDTH + obs.halfWidth + 0.15 && relAlong0 > 0;
        } else {
          // Crossing / turning intersection conflict: yield to higher priority / closer vehicle, tiebreak by id
          const obsNumericId = Number(obs.id.replace('trk_', '')) || 0;
          const distSelf = Math.max(0, relAlong0);
          const distOther = Math.hypot(dx0, dz0);
          if (yieldBlockedTimer > 4.0 && truckId < obsNumericId) {
            shouldYield = false;
          } else if (Math.abs(distSelf - distOther) > 2.2) {
            shouldYield = distSelf > distOther - 1.2;
          } else {
            shouldYield = truckId > obsNumericId;
          }
        }
      }

      if (!shouldYield) continue;

      mustYield = true;
      const clearDist = Math.max(0, (inImmediateFront ? relAlong0 : along) - (TRUCK_HALF_LEN + obs.halfLen + 1.8));
      if (clearDist < 1.8 || (inImmediateFront && relAlong0 < TRUCK_HALF_LEN + obs.halfLen + 2.2)) {
        urgentStop = true;
        targetMaxSpeed = 0;
      } else {
        const cap = THREE.MathUtils.clamp(clearDist * 0.48, 0.3, 4.6);
        targetMaxSpeed = Math.min(targetMaxSpeed, cap);
      }
      break;
    }
  }

  return { mustYield, targetMaxSpeed, desiredLateralShift, urgentStop };
}

export function createDrivingTruckSystem(
  seed: number,
  mats: MaterialLibrary,
  streetcarNetwork?: StreetcarNetwork
): DrivingTruckSystem {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'driving_trucks_group';

  const sharedGeos: THREE.BufferGeometry[] = [];
  const sharedMats: THREE.Material[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    sharedMats.push(m);
    return m;
  };

  // =========================================================================
  // 1. REUSABLE 1920s/1930s TRUCK BODY & WHEEL GEOMETRIES (1.2x, HOLLOW CAB INTERIOR, ZERO COPLANARS)
  // =========================================================================
  const TS = TRUCK_SCALE;
  const BODY_PIVOT_Y = 0.62 * TS;
  const paintPool =
    mats.truckPaints.length > 0 ? mats.truckPaints : [mats.carSedanDark];
  const carLampMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffefc2 }));
  const brakeOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff2818 }));
  const brakeIdleMat = regMat(new THREE.MeshBasicMaterial({ color: 0xa61d14 }));

  // Build merged body geometry for a given (variantIdx, withCargo) shifted by -BODY_PIVOT_Y so bodyPivot pitches cleanly!
  interface StaticBodyBucket {
    mat: THREE.Material;
    geo: THREE.BufferGeometry;
  }

  const buildMergedBodyParts = (
    variantIdx: number,
    withCargo: boolean
  ): StaticBodyBucket[] => {
    const bodyMat = paintPool[variantIdx % paintPool.length];
    const fenderMat = variantIdx % 3 === 0 ? bodyMat : mats.rustedIron;
    const radShellMat = mats.agedBrass;

    const tempGroup = new THREE.Group();
    const tmpParts: THREE.BufferGeometry[] = [];
    const addBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      tmpParts.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y - BODY_PIVOT_Y, z);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      tempGroup.add(m);
    };
    const addCyl = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
      tmpParts.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y - BODY_PIVOT_Y, z);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      tempGroup.add(m);
    };
    const addTorus = (
      r: number,
      tube: number,
      rSegs: number,
      tSegs: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const geo = new THREE.TorusGeometry(r, tube, rSegs, tSegs);
      tmpParts.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y - BODY_PIVOT_Y, z);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      tempGroup.add(m);
    };

    // Frame rails, axles, bumper, crank (1.2x scale)
    for (const side of [-1, 1] as const) {
      addBox(0.12 * TS, 0.16 * TS, 5.15 * TS, side * 0.48 * TS, 0.56 * TS, 0.0, mats.rustedIron);
    }
    addCyl(0.055 * TS, 0.055 * TS, 1.64 * TS, 8, 0, 0.43 * TS, 1.76 * TS, mats.rustedIron, 0, 0, Math.PI * 0.5);
    addCyl(0.055 * TS, 0.055 * TS, 1.64 * TS, 8, 0, 0.5 * TS, -1.56 * TS, mats.rustedIron, 0, 0, Math.PI * 0.5);
    addBox(1.96 * TS, 0.16 * TS, 0.14 * TS, 0, 0.54 * TS, 2.6 * TS, mats.rustedIron);
    addCyl(0.035 * TS, 0.035 * TS, 0.22 * TS, 8, 0, 0.64 * TS, 2.68 * TS, mats.agedBrass, Math.PI * 0.5, 0, 0);

    // Upright hood & tall radiator shell (1.2x scale)
    addBox(0.94 * TS, 0.78 * TS, 1.24 * TS, 0, 1.18 * TS, 1.78 * TS, bodyMat);
    addBox(0.9 * TS, 0.1 * TS, 1.26 * TS, 0, 1.6 * TS, 1.78 * TS, bodyMat);
    addBox(0.92 * TS, 0.88 * TS, 0.16 * TS, 0, 1.16 * TS, 2.44 * TS, radShellMat);
    addBox(0.74 * TS, 0.72 * TS, 0.06 * TS, 0, 1.16 * TS, 2.52 * TS, mats.rustedIron);
    addCyl(0.065 * TS, 0.075 * TS, 0.09 * TS, 10, 0, 1.64 * TS, 2.44 * TS, radShellMat);

    // Hollow 1920s cab shell (floorboard, firewall, left/right doors + interior panels, rear bulkhead w/ window)
    addBox(1.74, 0.08, 1.02, 0, 0.9, 0.85, mats.weatheredWood);
    addBox(1.8, 0.88, 0.08, 0, 1.41, 1.3, bodyMat);
    for (const side of [-1, 1] as const) {
      addBox(0.1, 0.92, 0.94, side * 0.96, 1.41, 0.85, bodyMat);
      addBox(0.04, 0.76, 0.8, side * 0.905, 1.41, 0.85, mats.carInteriorLeather);
      addBox(0.04, 0.036, 0.16, side * 1.03, 1.72, 0.62, radShellMat);
    }
    addBox(1.8, 0.98, 0.11, 0, 1.42, 0.34, bodyMat);
    addBox(1.8, 0.24, 0.11, 0, 2.64, 0.34, bodyMat);
    for (const side of [-1, 1] as const) {
      addBox(0.34, 0.65, 0.08, side * 0.71, 2.215, 0.34, bodyMat);
    }
    addBox(1.0, 0.57, 0.02, 0, 2.215, 0.34, mats.vehicleWindowGlass);

    // 4 Corner cab posts + split windshield rails/mullion/transparent glass + roof + headliner + visor
    for (const px of [-0.92, 0.92]) {
      for (const pz of [0.465, 1.3]) {
        addBox(0.096, 0.86, 0.096, px, 2.31, pz, bodyMat);
      }
    }
    addBox(1.66, 0.07, 0.08, 0, 2.7, 1.31, bodyMat);
    addBox(1.66, 0.07, 0.08, 0, 1.92, 1.31, bodyMat);
    addBox(0.05, 0.7, 0.08, 0, 2.31, 1.31, bodyMat);
    addBox(1.64, 0.68, 0.02, 0, 2.31, 1.31, mats.vehicleWindowGlass);
    addBox(1.74 * TS, 0.1 * TS, 1.12 * TS, 0, 2.34 * TS, 0.76 * TS, mats.tarPaperRoof);
    addBox(1.72, 0.028, 0.82, 0, 2.715, 0.84, mats.weatheredWood);
    addBox(1.66 * TS, 0.05 * TS, 0.36 * TS, 0, 2.28 * TS, 1.38 * TS, bodyMat, 0.24, 0, 0);

    // Detailed 1920s cab interior: dashboard, glowing brass gauges, leather bench seat & backrest, wheel, levers, pedals
    addBox(1.7, 0.3, 0.22, 0, 1.66, 1.13, mats.mahoganyWood);
    addBox(0.54, 0.15, 0.04, 0.36, 1.68, 1.015, radShellMat);
    addCyl(0.046, 0.046, 0.03, 10, 0.24, 1.68, 0.985, mats.carDashGlow, Math.PI * 0.5, 0, 0);
    addCyl(0.046, 0.046, 0.03, 10, 0.48, 1.68, 0.985, mats.carDashGlow, Math.PI * 0.5, 0, 0);
    addBox(1.6, 0.17, 0.46, 0, 1.045, 0.69, mats.mahoganyWood);
    addBox(1.64, 0.21, 0.52, 0, 1.255, 0.69, mats.carInteriorLeather);
    addBox(1.64, 0.62, 0.13, 0, 1.69, 0.49, mats.carInteriorLeather, -0.1, 0, 0);
    addCyl(0.034, 0.034, 0.88, 8, 0.44, 1.54, 1.09, mats.rustedIron, -0.56, 0, 0);
    addTorus(0.22, 0.026, 6, 14, 0.44, 1.88, 0.88, mats.mahoganyWood, Math.PI * 0.5 - 0.56, 0, 0);
    addBox(0.4, 0.026, 0.026, 0.44, 1.88, 0.88, mats.rustedIron, -0.56, 0, 0);
    addCyl(0.018, 0.02, 0.64, 6, 0.04, 1.26, 0.99, mats.rustedIron, -0.22, 0, 0);
    const knobGeo = new THREE.SphereGeometry(0.04, 8, 6);
    tmpParts.push(knobGeo);
    const knobM = new THREE.Mesh(knobGeo, radShellMat);
    knobM.position.set(0.04, 1.57 - BODY_PIVOT_Y, 0.92);
    tempGroup.add(knobM);
    addCyl(0.016, 0.018, 0.52, 6, -0.12, 1.2, 0.93, mats.rustedIron, -0.18, 0, 0);
    for (const px of [0.28, 0.42, 0.56]) {
      addBox(0.07, 0.12, 0.03, px, 1.05, 1.18, mats.rustedIron, -0.35, 0, 0);
    }

    // Front fenders & running boards (1.2x scale)
    for (const side of [-1, 1] as const) {
      addBox(0.42 * TS, 0.06 * TS, 0.86 * TS, side * 0.78 * TS, 0.96 * TS, 1.78 * TS, fenderMat);
      addBox(0.4 * TS, 0.06 * TS, 0.58 * TS, side * 0.78 * TS, 0.82 * TS, 2.34 * TS, fenderMat, 0.48, 0, 0);
      addBox(0.4 * TS, 0.06 * TS, 0.58 * TS, side * 0.78 * TS, 0.74 * TS, 1.24 * TS, fenderMat, -0.68, 0, 0);
      addBox(0.36 * TS, 0.06 * TS, 1.14 * TS, side * 0.82 * TS, 0.52 * TS, 0.72 * TS, mats.weatheredWood);
    }

    // Timber flatbed + cross beams + slatted stake sides + half-height tailgate (1.2x scale, rear bed wide open for riders!)
    addBox(2.0 * TS, 0.14 * TS, 2.92 * TS, 0, 0.96 * TS, -1.24 * TS, mats.weatheredWood);
    for (const bz of [-2.4, -1.6, -0.8, -0.05]) {
      addBox(1.86 * TS, 0.14 * TS, 0.14 * TS, 0, 0.84 * TS, bz * TS, mats.rustedIron);
    }
    for (const side of [-1, 1] as const) {
      for (const sz of [-2.62, -1.94, -1.25, -0.56, 0.14]) {
        addBox(0.08 * TS, 1.12 * TS, 0.08 * TS, side * 1.0 * TS, 1.56 * TS, sz * TS, mats.weatheredWood);
      }
      for (const sy of [1.24, 1.56, 1.88]) {
        addBox(0.055 * TS, 0.16 * TS, 2.76 * TS, side * 0.92 * TS, sy * TS, -1.24 * TS, mats.weatheredWood);
      }
    }
    for (const sy of [1.24, 1.56, 1.88]) {
      addBox(1.76 * TS, 0.16 * TS, 0.055 * TS, 0, sy * TS, 0.15 * TS, mats.weatheredWood);
    }
    // Lowered rear tailgate board so players can visually step into the open flatbed cleanly
    addBox(1.9 * TS, 0.44 * TS, 0.075 * TS, 0, 1.24 * TS, -2.69 * TS, mats.weatheredWood);

    // Optional cargo cleanly stacked at the FRONT of the flatbed (z > -1.0), leaving [-3.02..-1.10] open for riding!
    if (withCargo) {
      addBox(0.86, 0.78, 0.82, -0.54, 1.636, -0.44, mats.crateWood, 0, 0.06, 0);
      addBox(0.74, 0.64, 0.74, 0.56, 1.566, -0.48, mats.crateWood, 0, -0.1, 0);
      addCyl(0.3, 0.3, 0.92, 12, -0.64, 1.706, -1.22, mats.rustedIron);
    }

    // Brass drum headlights + lamp bar (1.2x scale)
    addCyl(0.022 * TS, 0.022 * TS, 1.36 * TS, 8, 0, 0.96 * TS, 2.4 * TS, mats.rustedIron, 0, 0, Math.PI * 0.5);
    for (const side of [-1, 1] as const) {
      addCyl(0.028 * TS, 0.032 * TS, 0.34 * TS, 8, side * 0.66 * TS, 0.9 * TS, 2.4 * TS, mats.rustedIron);
      addCyl(0.14 * TS, 0.115 * TS, 0.24 * TS, 12, side * 0.66 * TS, 1.08 * TS, 2.4 * TS, radShellMat, Math.PI * 0.5, 0, 0);
      const lensGeo = new THREE.SphereGeometry(0.125 * TS, 10, 8);
      tmpParts.push(lensGeo);
      const lensM = new THREE.Mesh(lensGeo, carLampMat);
      lensM.position.set(side * 0.66 * TS, 1.08 * TS - BODY_PIVOT_Y, 2.51 * TS);
      tempGroup.add(lensM);
    }

    return mergeTempGroup(tempGroup, tmpParts);
  };

  const mergeTempGroup = (
    tempGroup: THREE.Group,
    tmpParts: THREE.BufferGeometry[]
  ): StaticBodyBucket[] => {
    tempGroup.updateMatrixWorld(true);
    const matMap = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const normMat = new THREE.Matrix3();
    const tmpVec = new THREE.Vector3();
    tempGroup.traverse((ch) => {
      if (!(ch as THREE.Mesh).isMesh) return;
      const m = ch as THREE.Mesh;
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      normMat.getNormalMatrix(m.matrixWorld);
      const nAttr = g.getAttribute('normal');
      if (nAttr) {
        for (let k = 0; k < nAttr.count; k++) {
          tmpVec.fromBufferAttribute(nAttr, k).applyMatrix3(normMat).normalize();
          nAttr.setXYZ(k, tmpVec.x, tmpVec.y, tmpVec.z);
        }
      }
      const list = matMap.get(m.material as THREE.Material);
      if (list) list.push(g);
      else matMap.set(m.material as THREE.Material, [g]);
    });
    for (let i = 0; i < tmpParts.length; i++) tmpParts[i].dispose();

    const result: StaticBodyBucket[] = [];
    for (const [mat, geos] of matMap.entries()) {
      let totalVerts = 0;
      for (const g of geos) totalVerts += g.getAttribute('position').count;
      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const uvs = new Float32Array(totalVerts * 2);
      let off = 0;
      for (const g of geos) {
        const p = g.getAttribute('position');
        const n = g.getAttribute('normal');
        const u = g.getAttribute('uv');
        const c = p.count;
        positions.set(p.array as Float32Array, off * 3);
        normals.set(n.array as Float32Array, off * 3);
        if (u) uvs.set(u.array as Float32Array, off * 2);
        off += c;
        g.dispose();
      }
      const merged = regGeo(new THREE.BufferGeometry());
      merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      result.push({ mat, geo: merged });
    }
    return result;
  };

  const buildMergedVanBodyParts = (
    variantIdx: number,
    withCargo: boolean
  ): StaticBodyBucket[] => {
    const tempGroup = new THREE.Group();
    const tmpParts: THREE.BufferGeometry[] = [];
    populateStreamlinerVanBody(tempGroup, tmpParts, mats, {
      variantIdx,
      withCargo,
      isDead: false,
      bodyPivotY: BODY_PIVOT_Y,
      includeStaticRearDoors: false,
      includeStaticTailLamps: false,
    });
    return bakeStreamlinerVanGroup(tempGroup, tmpParts, regGeo);
  };

  const buildMergedVanRearDoor = (
    variantIdx: number,
    side: -1 | 1
  ): StaticBodyBucket[] => {
    const tempGroup = new THREE.Group();
    const tmpParts: THREE.BufferGeometry[] = [];
    populateStreamlinerVanRearDoor(
      tempGroup,
      tmpParts,
      mats,
      variantIdx,
      side,
      BODY_PIVOT_Y,
      false
    );
    return bakeStreamlinerVanGroup(tempGroup, tmpParts, regGeo);
  };

  // Pre-build 8 paint variants x 2 cargo configurations for trucks and streamliner cargo vans
  const variantMeshesMeta: Array<{ variant: number; withCargo: boolean; buckets: StaticBodyBucket[] }> = [];
  const vanVariantMeshesMeta: Array<{ variant: number; withCargo: boolean; buckets: StaticBodyBucket[] }> = [];
  const vanDoorLBuckets: StaticBodyBucket[][] = [];
  const vanDoorRBuckets: StaticBodyBucket[][] = [];
  for (let v = 0; v < paintPool.length; v++) {
    for (const wc of [false, true]) {
      variantMeshesMeta.push({
        variant: v,
        withCargo: wc,
        buckets: buildMergedBodyParts(v, wc),
      });
      vanVariantMeshesMeta.push({
        variant: v,
        withCargo: wc,
        buckets: buildMergedVanBodyParts(v, wc),
      });
    }
    vanDoorLBuckets.push(buildMergedVanRearDoor(v, 1));
    vanDoorRBuckets.push(buildMergedVanRearDoor(v, -1));
  }

  // Shared 1.2x wheel & brake-lamp geometries (outside bodyPivot so wheels stay planted!)
  const frontTireGeo = regGeo(new THREE.TorusGeometry(0.32 * TS, 0.11 * TS, 10, 16));
  frontTireGeo.rotateY(Math.PI * 0.5);
  const frontRimGeo = regGeo(new THREE.CylinderGeometry(0.27 * TS, 0.27 * TS, 0.16 * TS, 12));
  frontRimGeo.rotateZ(Math.PI * 0.5);
  const rearTireGeo = regGeo(new THREE.TorusGeometry(0.37 * TS, 0.135 * TS, 10, 16));
  rearTireGeo.rotateY(Math.PI * 0.5);
  const rearRimGeo = regGeo(new THREE.CylinderGeometry(0.31 * TS, 0.31 * TS, 0.24 * TS, 12));
  rearRimGeo.rotateZ(Math.PI * 0.5);
  const hubCapGeo = regGeo(new THREE.CylinderGeometry(0.085 * TS, 0.095 * TS, 0.14 * TS, 10));
  hubCapGeo.rotateZ(Math.PI * 0.5);
  const vanWheelFLGeo = buildMergedVanWheelGeometry(true, -1, 0xd9e1eb, regGeo, mats);
  const vanWheelFRGeo = buildMergedVanWheelGeometry(true, 1, 0xd9e1eb, regGeo, mats);
  const vanWheelRLGeo = buildMergedVanWheelGeometry(false, -1, 0xd9e1eb, regGeo, mats);
  const vanWheelRRGeo = buildMergedVanWheelGeometry(false, 1, 0xd9e1eb, regGeo, mats);
  const brakeLampGeo = regGeo(new THREE.CylinderGeometry(0.072, 0.072, 0.1, 8));
  brakeLampGeo.rotateX(Math.PI * 0.5);
  const beamGeo = regGeo(new THREE.CylinderGeometry(0.11, 1.9, 11.2, 16, 4, true));
  beamGeo.rotateX(-Math.PI * 0.5);
  beamGeo.translate(0, 0, 5.6);

  const buildWheelGroup = (isFront: boolean, side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    const tire = new THREE.Mesh(isFront ? frontTireGeo : rearTireGeo, mats.carTire);
    const rim = new THREE.Mesh(isFront ? frontRimGeo : rearRimGeo, mats.rustedIron);
    const hub = new THREE.Mesh(hubCapGeo, mats.agedBrass);
    hub.position.set(side * (isFront ? 0.06 * TS : 0.08 * TS), 0, 0);
    wg.add(tire, rim, hub);
    return wg;
  };

  const buildVanWheelGroup = (isFront: boolean, side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    const wheelGeo = isFront
      ? side < 0
        ? vanWheelFLGeo
        : vanWheelFRGeo
      : side < 0
      ? vanWheelRLGeo
      : vanWheelRRGeo;
    wg.add(new THREE.Mesh(wheelGeo, mats.vanBodyLambert));
    return wg;
  };

  // Prebuild 1.2x hollow-cab & open-bed shadow occluders (leaves cab windows & cargo bed open to moonlight!)
  const nearOccluders: StaticOccluderRecord[] = [];
  const farHullOccluder = UNIT_BOX_OCCLUDER;
  const _occQuat = new THREE.Quaternion();
  const _occPos = new THREE.Vector3();
  const _occScale = new THREE.Vector3();
  const pushOcc = (
    targetList: StaticOccluderRecord[],
    w: number,
    h: number,
    d: number,
    x: number,
    yWorld: number,
    z: number
  ) => {
    const m = new THREE.Matrix4();
    _occPos.set(x, yWorld - BODY_PIVOT_Y, z);
    _occQuat.identity();
    _occScale.set(w, h, d);
    m.compose(_occPos, _occQuat, _occScale);
    targetList.push(buildStaticOccluderRecord({ template: UNIT_BOX_OCCLUDER, matrix: m }));
  };
  // Engine hood + front fenders + front & rear 1.2x wheel/axle blocks
  pushOcc(nearOccluders, 1.68, 1.28, 1.78, 0, 1.14, 2.02);
  pushOcc(nearOccluders, 2.26, 0.96, 1.0, 0, 0.5, 1.76 * TS);
  pushOcc(nearOccluders, 2.38, 1.12, 1.16, 0, 0.58, -1.56 * TS);
  // Hollow cab: lower beltline box + roof slab + corner posts
  pushOcc(nearOccluders, 2.0, 1.0, 1.1, 0, 1.38, 0.864);
  pushOcc(nearOccluders, 2.08, 0.14, 1.36, 0, 2.81, 0.912);
  for (const side of [-1, 1] as const) {
    pushOcc(nearOccluders, 0.22, 0.88, 0.14, side * 0.86, 2.31, 0.36);
    pushOcc(nearOccluders, 0.12, 0.88, 0.12, side * 0.88, 2.31, 1.34);
  }
  // Open-bed flatbed deck + left/right stake rails + front headboard (hollow center for riders!)
  pushOcc(nearOccluders, 2.42, 0.22, 3.5, 0, 1.14, -1.488);
  for (const side of [-1, 1] as const) {
    pushOcc(nearOccluders, 0.14, 1.14, 3.36, side * 1.15, 1.82, -1.488);
  }
  pushOcc(nearOccluders, 2.18, 1.14, 0.14, 0, 1.82, 0.18);

  const vanNearOccluders: StaticOccluderRecord[] = [];
  for (const spec of buildStreamlinerVanOccluderSpecs(0)) {
    pushOcc(vanNearOccluders, spec.w, spec.h, spec.d, spec.x, spec.y, spec.z);
  }
  const vanDoorOccLocalMatL = new THREE.Matrix4().compose(
    new THREE.Vector3(-0.46, 1.27 - BODY_PIVOT_Y, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(0.92, 0.98, 0.07)
  );
  const vanDoorOccLocalMatR = new THREE.Matrix4().compose(
    new THREE.Vector3(0.46, 1.27 - BODY_PIVOT_Y, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(0.92, 0.98, 0.07)
  );

  const nearMaxFloats = nearOccluders.reduce(
    (s, r) => s + r.template.maxOutputTriangles * 9,
    0
  );
  const vanNearMaxFloats =
    vanNearOccluders.reduce((s, r) => s + r.template.maxOutputTriangles * 9, 0) +
    UNIT_BOX_OCCLUDER.maxOutputTriangles * 9 * 2;
  const _occFarMat = new THREE.Matrix4();
  const _occFarPos = new THREE.Vector3();
  const _occFarQuat = new THREE.Quaternion();
  const _occFarScale = new THREE.Vector3(2.45, 2.45, 6.25);
  const _occBodyMat = new THREE.Matrix4();
  const _occBodyScale = new THREE.Vector3(1, 1, 1);
  const _occUp = new THREE.Vector3(0, 1, 0);
  const _occWorldMat = new THREE.Matrix4();
  let lastHideForHotel = false;

  // Headlight spot pool
  const outerAng = 0.28;
  const innerAng = 0.12;
  const cosOuter = Math.cos(outerAng);
  const cosInner = Math.cos(innerAng);
  const sinOuter = Math.sin(outerAng);
  const headlightPool: ConeLightData[] = [];
  for (let i = 0; i < TRUCK_POOL_SIZE; i++) {
    headlightPool.push({
      id: `driving_truck_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, -0.06, 1),
      cosInner,
      cosOuter,
      sinOuter,
      range: 28,
      color: 0xffe09c,
      intensity: 1.9,
      isUnderground: false,
    });
  }

  // Instantiate visual pool slots (replace 1/3 of fleet — indices 1, 4, 7 — with streamliner cargo vans)
  const visualSlots: TruckVisualSlot[] = [];
  for (let i = 0; i < TRUCK_POOL_SIZE; i++) {
    const slotIsVan = i % 3 === 1;
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.name = slotIsVan ? `driving_van_${i}` : `driving_truck_${i}`;

    const bodyPivot = new THREE.Group();
    bodyPivot.position.set(0, BODY_PIVOT_Y, 0);
    bodyPivot.rotation.order = 'YXZ';
    root.add(bodyPivot);

    const bodyVariantMeshes: Array<{ variant: number; withCargo: boolean; mesh: THREE.Mesh }> = [];
    const activeMeta = slotIsVan ? vanVariantMeshesMeta : variantMeshesMeta;
    for (let mi = 0; mi < activeMeta.length; mi++) {
      const meta = activeMeta[mi];
      for (let bi = 0; bi < meta.buckets.length; bi++) {
        const mesh = new THREE.Mesh(meta.buckets[bi].geo, meta.buckets[bi].mat);
        mesh.visible = false;
        bodyPivot.add(mesh);
        bodyVariantMeshes.push({
          variant: meta.variant,
          withCargo: meta.withCargo,
          mesh,
        });
      }
    }

    let rearDoorL: THREE.Group | null = null;
    let rearDoorR: THREE.Group | null = null;
    const doorLVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }> = [];
    const doorRVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }> = [];
    const brakeLampMeshes: THREE.Mesh[] = [];

    if (slotIsVan) {
      rearDoorL = new THREE.Group();
      rearDoorL.position.set(VAN_REAR_DOOR_HINGE_X, 0, VAN_REAR_DOOR_HINGE_Z);
      bodyPivot.add(rearDoorL);
      rearDoorR = new THREE.Group();
      rearDoorR.position.set(-VAN_REAR_DOOR_HINGE_X, 0, VAN_REAR_DOOR_HINGE_Z);
      bodyPivot.add(rearDoorR);
      for (let v = 0; v < paintPool.length; v++) {
        for (const b of vanDoorLBuckets[v]) {
          const m = new THREE.Mesh(b.geo, b.mat);
          m.visible = false;
          rearDoorL.add(m);
          doorLVariantMeshes.push({ variant: v, mesh: m });
        }
        for (const b of vanDoorRBuckets[v]) {
          const m = new THREE.Mesh(b.geo, b.mat);
          m.visible = false;
          rearDoorR.add(m);
          doorRVariantMeshes.push({ variant: v, mesh: m });
        }
      }

      for (const side of [-1, 1] as const) {
        const beam = new THREE.Mesh(beamGeo, mats.carHeadlightBeam);
        beam.position.set(side * VAN_HEADLIGHT_X, VAN_HEADLIGHT_Y - BODY_PIVOT_Y, VAN_HEADLIGHT_Z);
        beam.rotation.x = 0.065;
        bodyPivot.add(beam);

        const brakeLamp = new THREE.Mesh(brakeLampGeo, brakeIdleMat);
        brakeLamp.position.set(side * 0.98, 0.96 - BODY_PIVOT_Y, -3.02);
        bodyPivot.add(brakeLamp);
        brakeLampMeshes.push(brakeLamp);
      }
    } else {
      for (const side of [-1, 1] as const) {
        const beam = new THREE.Mesh(beamGeo, mats.carHeadlightBeam);
        beam.position.set(side * 0.66 * TS, 1.08 * TS - BODY_PIVOT_Y, 2.52 * TS);
        beam.rotation.x = 0.065;
        bodyPivot.add(beam);
      }
      const brakeLampMesh = new THREE.Mesh(brakeLampGeo, brakeIdleMat);
      brakeLampMesh.position.set(-0.72 * TS, 0.78 * TS - BODY_PIVOT_Y, -2.69 * TS);
      bodyPivot.add(brakeLampMesh);
      brakeLampMeshes.push(brakeLampMesh);
    }

    const mkWheel = slotIsVan ? buildVanWheelGroup : buildWheelGroup;
    const frontWx = slotIsVan ? VAN_FRONT_WHEEL_X : 0.86 * TS;
    const rearWx = slotIsVan ? VAN_REAR_WHEEL_X : 0.9 * TS;

    const steerFL = new THREE.Group();
    steerFL.position.set(-frontWx, VAN_FRONT_WHEEL_Y, VAN_FRONT_WHEEL_Z);
    const wheelFL = mkWheel(true, -1);
    steerFL.add(wheelFL);

    const steerFR = new THREE.Group();
    steerFR.position.set(frontWx, VAN_FRONT_WHEEL_Y, VAN_FRONT_WHEEL_Z);
    const wheelFR = mkWheel(true, 1);
    steerFR.add(wheelFR);

    const wheelRL = mkWheel(false, -1);
    wheelRL.position.set(-rearWx, VAN_REAR_WHEEL_Y, VAN_REAR_WHEEL_Z);

    const wheelRR = mkWheel(false, 1);
    wheelRR.position.set(rearWx, VAN_REAR_WHEEL_Y, VAN_REAR_WHEEL_Z);

    root.add(steerFL, steerFR, wheelRL, wheelRR);
    root.visible = false;
    rootGroup.add(root);

    visualSlots.push({
      isVan: slotIsVan,
      root,
      bodyPivot,
      rearDoorL,
      rearDoorR,
      steerFL,
      steerFR,
      wheelFL,
      wheelFR,
      wheelRL,
      wheelRR,
      brakeLampMeshes,
      bodyVariantMeshes,
      doorLVariantMeshes,
      doorRVariantMeshes,
      bodyMatrixWorld: new THREE.Matrix4(),
      visible: false,
    });
  }

  // =========================================================================
  // 2. AUTONOMOUS ROUTE PLANNER (TURN EVERY 1-3 BLOCKS BETWEEN YARDS)
  // =========================================================================
  const isEdgeOpen = (
    ix: number,
    iz: number,
    dirIdx: number
  ): boolean => {
    // Edge from intersection (ix, iz) to (ix + dx, iz + dz)
    if (dirIdx === 0) {
      // Going East (+X) along E-W street sz = iz across column bx = ix
      return isTruckEWRoadOpen(seed, ix, iz);
    }
    if (dirIdx === 1) {
      // Going West (-X) along E-W street sz = iz across column bx = ix - 1
      return isTruckEWRoadOpen(seed, ix - 1, iz);
    }
    if (dirIdx === 2) {
      // Going South (+Z) along N-S street sx = ix across row bz = iz
      return isTruckNSRoadOpen(seed, ix, iz);
    }
    // Going North (-Z) along N-S street sx = ix across row bz = iz - 1
    return isTruckNSRoadOpen(seed, ix, iz - 1);
  };

  const getYardSegmentInfo = (
    bay: TruckYardBay
  ): {
    startX: number;
    startZ: number;
    endX: number;
    endZ: number;
    blockCoord: number;
    inwardX: number;
    inwardZ: number;
    outwardX: number;
    outwardZ: number;
  } => {
    const inwardX = bay.parkFwdX;
    const inwardZ = bay.parkFwdZ;
    const outwardX = -inwardX;
    const outwardZ = -inwardZ;
    if (bay.streetAxis === 'NS') {
      // Fronts N-S street sx = streetIndex, spanning bz ∈ [iz, iz+1] -> intersections (sx, bz) & (sx, bz+1)
      return {
        startX: bay.streetIndex,
        startZ: bay.bz,
        endX: bay.streetIndex,
        endZ: bay.bz + 1,
        blockCoord: bay.bz,
        inwardX,
        inwardZ,
        outwardX,
        outwardZ,
      };
    }
    return {
      startX: bay.bx,
      startZ: bay.streetIndex,
      endX: bay.bx + 1,
      endZ: bay.streetIndex,
      blockCoord: bay.bx,
      inwardX,
      inwardZ,
      outwardX,
      outwardZ,
    };
  };

  const isNearStreetcar = streetcarNetwork
    ? (wx: number, wz: number, pad: number) => streetcarNetwork.isPointNearTrack(wx, wz, pad)
    : undefined;

  const planRouteFromBayToBays = (
    originBay: TruckYardBay,
    candidateDests: TruckYardBay[],
    rng: () => number
  ): PlannedRouteData | null => {
    const oInfo = getYardSegmentInfo(originBay);
    // Allowed road directions along originBay's fronting street
    const originDirs: Array<{ dirIdx: number; firstIx: number; firstIz: number }> =
      originBay.streetAxis === 'NS'
        ? [
            { dirIdx: 2, firstIx: oInfo.endX, firstIz: oInfo.endZ },     // heading +Z toward bz+1
            { dirIdx: 3, firstIx: oInfo.startX, firstIz: oInfo.startZ }, // heading -Z toward bz
          ]
        : [
            { dirIdx: 0, firstIx: oInfo.endX, firstIz: oInfo.endZ },     // heading +X toward bx+1
            { dirIdx: 1, firstIx: oInfo.startX, firstIz: oInfo.startZ }, // heading -X toward bx
          ];

    // Shuffle destinations and prefer cross-kind (farm <-> store, dock <-> store) while allowing any reachable yard
    const scoredDests = candidateDests
      .filter((d) => d.id !== originBay.id)
      .map((d) => {
        const manhattan = Math.abs(d.bx - originBay.bx) + Math.abs(d.bz - originBay.bz);
        const isFarmStorePair =
          (originBay.kind === 'farm_yard' && d.kind === 'store_yard') ||
          (originBay.kind === 'store_yard' && d.kind === 'farm_yard');
        const crossKindBonus = isFarmStorePair ? -3.4 : d.kind !== originBay.kind ? -2.0 : 0.0;
        const distPenalty = Math.abs(manhattan - 5) * 0.45;
        return { bay: d, score: crossKindBonus + distPenalty + rng() * 1.4 };
      })
      .filter((item) => {
        const m = Math.abs(item.bay.bx - originBay.bx) + Math.abs(item.bay.bz - originBay.bz);
        return m >= 2 && m <= 14;
      })
      .sort((a, b) => a.score - b.score);

    for (let di = 0; di < Math.min(12, scoredDests.length); di++) {
      const destBay = scoredDests[di].bay;
      const dInfo = getYardSegmentInfo(destBay);

      // Shuffle starting direction
      const dirOrder = rng() < 0.5 ? [0, 1] : [1, 0];
      for (const ord of dirOrder) {
        const startOpt = originDirs[ord];

        interface SearchNode {
          ix: number;
          iz: number;
          dirIdx: number;
          straightCount: number; // blocks in current straight leg so far (1..3)
          turnsMade: number;
          turnIntervals: number[];
          totalBlocks: number;
          parentIdx: number;
          isFirstSeg?: boolean;
        }

        const queue: SearchNode[] = [
          {
            ix: startOpt.firstIx,
            iz: startOpt.firstIz,
            dirIdx: startOpt.dirIdx,
            straightCount: 1,
            turnsMade: 0,
            turnIntervals: [],
            totalBlocks: 1,
            parentIdx: -1,
            isFirstSeg: true,
          },
        ];
        const visited = new Map<string, number>();
        let goalNode: SearchNode | null = null;
        let goalEnterIx = 0;
        let goalEnterIz = 0;
        let goalArrDirIdx = 0;

        for (let qHead = 0; qHead < queue.length && qHead < 1800; qHead++) {
          const cur = queue[qHead];
          if (cur.totalBlocks > 14) continue;

          // Check next block transitions from intersection (cur.ix, cur.iz)
          const candDirs: number[] = [];
          // Perpendicular turns are always valid (resetting straightCount to 1)
          const turnDirs = cur.dirIdx < 2 ? [2, 3] : [0, 1];
          if (rng() < 0.5) candDirs.push(turnDirs[0], turnDirs[1]);
          else candDirs.push(turnDirs[1], turnDirs[0]);
          // Continuing straight is only permitted if straightCount < 3 (MUST turn every 1-3 blocks!)
          if (cur.straightCount < 3) {
            candDirs.push(cur.dirIdx);
          }

          for (const nd of candDirs) {
            if (!isEdgeOpen(cur.ix, cur.iz, nd)) continue;
            const dSpec = DIRS[nd];
            const nix = cur.ix + dSpec.dx;
            const niz = cur.iz + dSpec.dz;

            // Keep search within a reasonable neighborhood
            if (Math.abs(nix - originBay.bx) > 10 || niz < originBay.bz - 10 || niz > WATERFRONT_BZ + 1) {
              continue;
            }

            const turned = nd !== cur.dirIdx;
            const nextStraight = turned ? 1 : cur.straightCount + 1;
            if (nextStraight > 3) continue;

            const nextTurns = turned ? cur.turnsMade + 1 : cur.turnsMade;
            const nextIntervals = turned
              ? [...cur.turnIntervals, cur.straightCount]
              : cur.turnIntervals;

            // Check if stepping across edge (cur.ix, cur.iz) -> (nix, niz) passes straight into destBay!
            const hitsDestSegment =
              (destBay.streetAxis === 'NS' &&
                nd >= 2 &&
                cur.ix === destBay.streetIndex &&
                Math.min(cur.iz, niz) === destBay.bz) ||
              (destBay.streetAxis === 'EW' &&
                nd < 2 &&
                cur.iz === destBay.streetIndex &&
                Math.min(cur.ix, nix) === destBay.bx);

            if (hitsDestSegment && nextTurns >= 2) {
              goalNode = {
                ix: nix,
                iz: niz,
                dirIdx: nd,
                straightCount: nextStraight,
                turnsMade: nextTurns,
                turnIntervals: [...nextIntervals, nextStraight],
                totalBlocks: cur.totalBlocks + 1,
                parentIdx: qHead,
              };
              goalEnterIx = cur.ix;
              goalEnterIz = cur.iz;
              goalArrDirIdx = nd;
              break;
            }

            const vKey = `${nix},${niz},${nd},${nextStraight},${Math.min(nextTurns, 2)}`;
            const prevBest = visited.get(vKey);
            if (prevBest !== undefined && prevBest <= cur.totalBlocks + 1) continue;
            visited.set(vKey, cur.totalBlocks + 1);

            queue.push({
              ix: nix,
              iz: niz,
              dirIdx: nd,
              straightCount: nextStraight,
              turnsMade: nextTurns,
              turnIntervals: nextIntervals,
              totalBlocks: cur.totalBlocks + 1,
              parentIdx: qHead,
            });
          }
          if (goalNode) break;
        }

        if (!goalNode) continue;

        // Reconstruct intersection sequence!
        const nodes: SearchNode[] = [];
        let walker: SearchNode | null = goalNode;
        while (walker) {
          nodes.push(walker);
          walker = walker.parentIdx >= 0 ? queue[walker.parentIdx] : null;
        }
        nodes.reverse();

        // Now assemble G2-continuous clothoid leaveSegments, roadSegments, enterSegments!
        const R_RIGHT = 6.2;
        const R_LEFT = 8.4;

        // 1) Departure reverse maneuver from originBay onto nodes[0]'s outgoing lane
        const depDir = DIRS[startOpt.dirIdx];
        const depRightDotInward = depDir.rx * oInfo.inwardX + depDir.rz * oInfo.inwardZ;
        const depSameSide = depRightDotInward > 0;
        const depTurnR = depSameSide ? 4.6 : 7.2;
        const depTurnStartDist = depSameSide
          ? depTurnR + TRUCK_LANE_OFFSET
          : depTurnR - TRUCK_LANE_OFFSET;
        const originStreetCenterCoord =
          originBay.streetAxis === 'NS'
            ? (originBay.streetIndex - 0.5) * GRID_STEP
            : (originBay.streetIndex - 0.5) * GRID_STEP;

        const mouthStreetWorldX =
          originBay.streetAxis === 'NS' ? originStreetCenterCoord : originBay.mouthX;
        const mouthStreetWorldZ =
          originBay.streetAxis === 'NS' ? originBay.mouthZ : originStreetCenterCoord;

        const depTurnStartX = mouthStreetWorldX + oInfo.inwardX * depTurnStartDist;
        const depTurnStartZ = mouthStreetWorldZ + oInfo.inwardZ * depTurnStartDist;
        const depApronSplitX = mouthStreetWorldX + oInfo.inwardX * 8.5;
        const depApronSplitZ = mouthStreetWorldZ + oInfo.inwardZ * 8.5;

        const leaveSegments: TruckPathSegment[] = [];
        appendLineSegment(
          leaveSegments,
          originBay.parkX,
          originBay.parkZ,
          originBay.parkY,
          depApronSplitX,
          depApronSplitZ,
          originBay.parkY,
          2.4,
          true
        );
        appendLineSegment(
          leaveSegments,
          depApronSplitX,
          depApronSplitZ,
          originBay.parkY,
          depTurnStartX,
          depTurnStartZ,
          0.0,
          2.4,
          true
        );
        // Reverse 90 deg clothoid turn: tail travels from outward -> -depDir, so nose ends facing +depDir!
        appendQuarterArc(
          leaveSegments,
          depTurnStartX,
          depTurnStartZ,
          0.0,
          oInfo.outwardX,
          oInfo.outwardZ,
          -depDir.dx,
          -depDir.dz,
          depTurnR,
          Math.min(2.3, computeClothoidTurnSpeedLimit(depTurnR, 1.35)),
          true
        );

        const leaveLast = leaveSegments[leaveSegments.length - 1];
        let curX = leaveLast.x1;
        let curZ = leaveLast.z1;

        // 2) Road segments between intersections
        const roadSegments: TruckPathSegment[] = [];

        // Helper to emit a block street straight while smoothly swerving around any monorail bent footing
        const pushRoadStraight = (
          xA: number,
          zA: number,
          xB: number,
          zB: number,
          dirIdx: number
        ) => {
          const segLen = Math.hypot(xB - xA, zB - zA);
          if (segLen < 0.02) return;
          const streetAxis = dirIdx >= 2 ? 'NS' : 'EW';
          const streetIdx =
            streetAxis === 'NS'
              ? Math.round(xA / GRID_STEP + 0.5)
              : Math.round(zA / GRID_STEP + 0.5);
          const d = DIRS[dirIdx];
          const startAlongCoord = streetAxis === 'NS' ? zA : xA;
          const endAlongCoord = streetAxis === 'NS' ? zB : xB;
          const travelSign = streetAxis === 'NS' ? d.dz : d.dx;
          const minBlock = Math.floor(Math.min(startAlongCoord, endAlongCoord) / GRID_STEP + 0.5);
          const maxBlock = Math.floor(Math.max(startAlongCoord, endAlongCoord) / GRID_STEP + 0.5);
          const laneLatFromCenter =
            streetAxis === 'NS' ? d.rx * TRUCK_LANE_OFFSET : d.rz * TRUCK_LANE_OFFSET;
          const segRightAxisSign = streetAxis === 'NS' ? -d.dz : d.dx;

          const swerves: Array<{
            peak: number;
            relCenterS: number;
            leadLen: number;
            trailLen: number;
          }> = [];

          for (let blk = minBlock; blk <= maxBlock; blk++) {
            const feet = getMonorailStreetFootingObstacles(
              seed,
              streetAxis,
              streetIdx,
              blk,
              isNearStreetcar
            );
            for (let fi = 0; fi < feet.length; fi++) {
              const f = feet[fi];
              const footWorldCoord = blk * GRID_STEP + f.along;
              const localDist = (footWorldCoord - startAlongCoord) * travelSign;
              if (localDist < -2.5 || localDist > segLen + 2.5) continue;

              const reqSep = TRUCK_HALF_WIDTH + Math.max(f.radius, 1.15) + 0.65;
              if (Math.abs(laneLatFromCenter - f.lat) < reqSep && segLen > 6.0) {
                let avoidDir = laneLatFromCenter >= f.lat ? 1 : -1;
                let targetLat = f.lat + avoidDir * reqSep;
                if (Math.abs(targetLat) > 4.55) {
                  avoidDir = -avoidDir;
                  targetLat = f.lat + avoidDir * reqSep;
                }
                targetLat = THREE.MathUtils.clamp(targetLat, -4.55, 4.55);
                const deltaWorldLat = targetLat - laneLatFromCenter;
                const relCenterS = THREE.MathUtils.clamp(localDist, 0.5, segLen - 0.5);
                swerves.push({
                  peak: deltaWorldLat * segRightAxisSign,
                  relCenterS,
                  leadLen: Math.min(10.0, Math.max(2.6, relCenterS)),
                  trailLen: Math.min(10.0, Math.max(2.6, segLen - relCenterS)),
                });
              }
            }
          }
          appendLineSegment(roadSegments, xA, zA, 0.0, xB, zB, 0.0, 8.6, false, swerves);
        };

        // Iterate consecutive corners between nodes[0 .. nodes.length - 2] (last node is exit of destBay block)
        let validGeometry = true;
        for (let ni = 0; ni < nodes.length - 1; ni++) {
          const inter = nodes[ni]; // Intersection we pass through or leave from?
          // Wait: node k records arriving at (inter.ix, inter.iz) moving in inter.dirIdx;
          // node k+1 records leaving (inter.ix, inter.iz) moving in nextNode.dirIdx!
          const nextNode = nodes[ni + 1];
          const inDir = DIRS[inter.dirIdx];
          const outDir = DIRS[nextNode.dirIdx];
          const interCenterX = (inter.ix - 0.5) * GRID_STEP;
          const interCenterZ = (inter.iz - 0.5) * GRID_STEP;

          if (inter.dirIdx === nextNode.dirIdx) {
            // Continuing straight through intersection (inter.ix, inter.iz)
            // Nothing to curve; emit straight segment cleanly to near-side of intersection
            const targetX = interCenterX + outDir.rx * TRUCK_LANE_OFFSET;
            const targetZ = interCenterZ + outDir.rz * TRUCK_LANE_OFFSET;
            const distForward =
              (targetX - curX) * inDir.dx + (targetZ - curZ) * inDir.dz;
            if (distForward < 0.25) {
              validGeometry = false;
              break;
            }
            pushRoadStraight(curX, curZ, targetX, targetZ, inter.dirIdx);
            curX = targetX;
            curZ = targetZ;
            continue;
          }

          // 90-degree turn at (inter.ix, inter.iz)!
          // Right turn: cross(inDir, outDir) = in.dx * out.dz - in.dz * out.dx
          const crossTurn = inDir.dx * outDir.dz - inDir.dz * outDir.dx;
          const isRightTurn = crossTurn > 0;
          const turnR = isRightTurn ? R_RIGHT : R_LEFT;

          const distFromInter = isRightTurn
            ? turnR + TRUCK_LANE_OFFSET
            : turnR - TRUCK_LANE_OFFSET;

          const entryX =
            interCenterX + inDir.rx * TRUCK_LANE_OFFSET - inDir.dx * distFromInter;
          const entryZ =
            interCenterZ + inDir.rz * TRUCK_LANE_OFFSET - inDir.dz * distFromInter;

          const straightDist =
            (entryX - curX) * inDir.dx + (entryZ - curZ) * inDir.dz;
          if (straightDist < 0.25) {
            validGeometry = false;
            break;
          }

          pushRoadStraight(curX, curZ, entryX, entryZ, inter.dirIdx);

          appendQuarterArc(
            roadSegments,
            entryX,
            entryZ,
            0.0,
            inDir.dx,
            inDir.dz,
            outDir.dx,
            outDir.dz,
            turnR,
            computeClothoidTurnSpeedLimit(turnR, TRUCK_MAX_TURN_LAT_ACCEL),
            false
          );
          const arcEnd = roadSegments[roadSegments.length - 1];
          curX = arcEnd.x1;
          curZ = arcEnd.z1;
        }

        if (!validGeometry) continue;

        // 3) Final straight approach to destBay turn-in point & smooth ENTERING_YARD maneuver
        const arrDir = DIRS[goalArrDirIdx];
        const arrRightDotInward = arrDir.rx * dInfo.inwardX + arrDir.rz * dInfo.inwardZ;
        const arrSameSide = arrRightDotInward > 0;
        const arrTurnR = arrSameSide ? 4.6 : 7.2;
        const arrTurnEndDist = arrSameSide
          ? arrTurnR + TRUCK_LANE_OFFSET
          : arrTurnR - TRUCK_LANE_OFFSET;

        const destStreetCenterCoord = (destBay.streetIndex - 0.5) * GRID_STEP;
        const destMouthStreetWorldX =
          destBay.streetAxis === 'NS' ? destStreetCenterCoord : destBay.mouthX;
        const destMouthStreetWorldZ =
          destBay.streetAxis === 'NS' ? destBay.mouthZ : destStreetCenterCoord;

        const pullInStartX =
          destMouthStreetWorldX + arrDir.rx * TRUCK_LANE_OFFSET - arrDir.dx * arrTurnR;
        const pullInStartZ =
          destMouthStreetWorldZ + arrDir.rz * TRUCK_LANE_OFFSET - arrDir.dz * arrTurnR;

        const finalStraight =
          (pullInStartX - curX) * arrDir.dx + (pullInStartZ - curZ) * arrDir.dz;
        if (finalStraight < 0.25) continue;

        pushRoadStraight(
          curX,
          curZ,
          pullInStartX,
          pullInStartZ,
          goalArrDirIdx
        );

        const pullInEndX = destMouthStreetWorldX + dInfo.inwardX * arrTurnEndDist;
        const pullInEndZ = destMouthStreetWorldZ + dInfo.inwardZ * arrTurnEndDist;
        const destApronSplitX = destMouthStreetWorldX + dInfo.inwardX * 8.5;
        const destApronSplitZ = destMouthStreetWorldZ + dInfo.inwardZ * 8.5;

        const enterSegments: TruckPathSegment[] = [];
        appendQuarterArc(
          enterSegments,
          pullInStartX,
          pullInStartZ,
          0.0,
          arrDir.dx,
          arrDir.dz,
          dInfo.inwardX,
          dInfo.inwardZ,
          arrTurnR,
          computeClothoidTurnSpeedLimit(arrTurnR, 1.4),
          false
        );
        appendLineSegment(
          enterSegments,
          pullInEndX,
          pullInEndZ,
          0.0,
          destApronSplitX,
          destApronSplitZ,
          destBay.parkY,
          3.4,
          false
        );
        appendLineSegment(
          enterSegments,
          destApronSplitX,
          destApronSplitZ,
          destBay.parkY,
          destBay.parkX,
          destBay.parkZ,
          destBay.parkY,
          3.0,
          false
        );

        void goalEnterIx;
        void goalEnterIz;
        return {
          destBay,
          leaveSegments,
          leaveTotalLen: leaveSegments[leaveSegments.length - 1].sEnd,
          roadSegments,
          roadTotalLen: roadSegments[roadSegments.length - 1].sEnd,
          enterSegments,
          enterTotalLen: enterSegments[enterSegments.length - 1].sEnd,
          turnIntervals: goalNode.turnIntervals,
        };
      }
    }
    return null;
  };

  // =========================================================================
  // 3. INITIALIZE FLEET ACROSS MIX OF STORE YARDS & DOCK YARDS
  // =========================================================================
  const rng = mulberry32(hashCoords(seed, 313, 977, 1934));
  const occupiedBayIds = new Set<string>();
  const targetedBayIds = new Set<string>();

  const initialBays: TruckYardBay[] = [];
  const allNeighborhoodBays = getYardBaysInRange(seed, -4, 4, -4, WATERFRONT_BZ);
  // Prioritize Pier 54 (dock:0,1:0) + nearest dock & store yards around player start (0,0)
  allNeighborhoodBays.sort((a, b) => {
    const da = Math.hypot(a.parkX, a.parkZ);
    const db = Math.hypot(b.parkX, b.parkZ);
    return da - db;
  });

  // Pick a balanced mix of dock_yard & store_yard origins
  const dockBays = allNeighborhoodBays.filter((b) => b.kind === 'dock_yard');
  const storeBays = allNeighborhoodBays.filter((b) => b.kind === 'store_yard');
  for (let i = 0; initialBays.length < TRUCK_POOL_SIZE; i++) {
    const wantDock = i % 3 === 0;
    const list = wantDock && dockBays.length > 0 ? dockBays : storeBays;
    const candidate = list.shift() ?? dockBays.shift() ?? storeBays.shift();
    if (!candidate) break;
    initialBays.push(candidate);
  }

  const actors: TruckActorState[] = [];
  for (let i = 0; i < initialBays.length; i++) {
    const bay = initialBays[i];
    occupiedBayIds.add(bay.id);
    // Stagger 4 initial pre-first-move departure delays so traffic starts immediately;
    // any dwell AFTER moving will strictly be >= TRUCK_MIN_YARD_DWELL_SEC (120s)!
    const initDwell =
      i < 4 ? 1.5 + i * 2.8 : 26.0 + (i - 4) * 20.0 + rng() * 14.0;
    const th = hashCoords(seed, bay.bx, bay.bz, 409 + i * 37);
    actors.push({
      id: i,
      isVan: i % 3 === 1,
      variantIdx: th % paintPool.length,
      withCargo: (th & 3) !== 0,
      phase: 'PARKED_IN_YARD',
      originBay: bay,
      destBay: null,
      leaveSegments: [],
      leaveTotalLen: 0,
      roadSegments: [],
      roadTotalLen: 0,
      enterSegments: [],
      enterTotalLen: 0,
      turnIntervals: [],
      pathS: 0,
      x: bay.parkX,
      y: bay.parkY + getCountryTerrainHeightAt(seed, bay.parkX, bay.parkZ),
      z: bay.parkZ,
      fwdX: bay.parkFwdX,
      fwdZ: bay.parkFwdZ,
      yaw: Math.atan2(bay.parkFwdX, bay.parkFwdZ),
      steerAngle: 0,
      wheelRotFront: 0,
      wheelRotRear: 0,
      signedSpeed: 0,
      smoothCurvature: 0,
      smoothLatAccel: 0,
      gear: 1,
      shifting: false,
      clutchPauseTimer: 0,
      shiftEngageTimer: 0,
      shiftDir: 1,
      pendingGear: 1,
      haltReboundTimer: 0,
      wasMovingLastStep: false,
      brakePhase: 0,
      enginePhase: rng() * Math.PI * 2,
      yieldPhase: rng() * Math.PI * 2,
      yielding: false,
      yieldBlockedTimer: 0,
      yieldJerkPulse: 0,
      lateralOffset: 0,
      lateralVel: 0,
      lateralYawOffset: 0,
      cabPitchRad: 0,
      cabRollRad: 0,
      cabBounceY: 0,
      cabLatJiggle: 0,
      swayPhase: ((th & 0xff) / 255) * Math.PI * 2,
      roadJigglePhase: (((th >>> 8) & 0xff) / 255) * Math.PI * 2,
      bumpOffsetX: 0,
      bumpOffsetZ: 0,
      bumpVelX: 0,
      bumpVelZ: 0,
      bumpYawOffset: 0,
      bumpYawVel: 0,
      bumpRollImpulse: 0,
      bumpPitchImpulse: 0,
      bumpStunTimer: 0,
      bumpRecoverStage: 'none',
      bumpRecoverTimer: 0,
      bumpRecoverBackupDist: 0,
      bumpRecoverTargetBackup: 0,
      bumpRecoverSteerTarget: 0,
      bumpRecoverRetries: 0,
      bumpCount: 0,
      engineRpm: 0.12,
      engineLurch: 0,
      brakeSqueal: 0,
      isBraking: false,
      dwellRemaining: initDwell,
      lastDwellDuration: initDwell,
      hasMoved: false,
      completedTrips: 0,
      rearDoorOpen: 0,
      rearDoorHoldTimer: 0,
    });
  }

  // =========================================================================
  // 4. PREALLOCATED SCRATCH OBJECTS & STEP KINEMATICS
  // =========================================================================
  const _sampleScratch: PathSample = {
    x: 0,
    y: 0,
    z: 0,
    fwdX: 0,
    fwdZ: 1,
    curvature: 0,
    speedLimit: 8.6,
    isReverse: false,
  };
  const _probeSampleScratch: PathSample = {
    x: 0,
    y: 0,
    z: 0,
    fwdX: 0,
    fwdZ: 1,
    curvature: 0,
    speedLimit: 8.6,
    isReverse: false,
  };
  const _projSampleScratch: PathSample = {
    x: 0,
    y: 0,
    z: 0,
    fwdX: 0,
    fwdZ: 1,
    curvature: 0,
    speedLimit: 8.6,
    isReverse: false,
  };
  const _roadClampScratch = { x: 0, z: 0, hitCurb: false };
  const _behindCheckScratch = { blocked: false, moving: false };
  const _combinedObstacles: TrafficVehicleObstacle[] = [];
  const _actorObstacles: TrafficVehicleObstacle[] = Array.from(
    { length: TRUCK_POOL_SIZE },
    (_, i) => ({
      id: `trk_${i}`,
      kind: 'truck',
      x: 0,
      z: 0,
      fwdX: 0,
      fwdZ: 1,
      halfLen: TRUCK_HALF_LEN,
      halfWidth: TRUCK_HALF_WIDTH,
      speedMps: 0,
      priority: 1,
    })
  );
  const _sphereScratch = new THREE.Sphere();
  const _rightVec = new THREE.Vector3();

  const tryStartTrip = (actor: TruckActorState, playerPos: THREE.Vector3): boolean => {
    const searchCenterBx = Math.round(actor.originBay.bx * 0.5 + (playerPos.x / GRID_STEP) * 0.5);
    const searchCenterBz = Math.min(
      WATERFRONT_BZ,
      Math.round(actor.originBay.bz * 0.5 + (playerPos.z / GRID_STEP) * 0.5)
    );
    const nearbyBays = getYardBaysInRange(
      seed,
      searchCenterBx - 8,
      searchCenterBx + 8,
      searchCenterBz - 8,
      Math.min(WATERFRONT_BZ, searchCenterBz + 8)
    );
    const available = nearbyBays.filter(
      (b) => b.id !== actor.originBay.id && !occupiedBayIds.has(b.id) && !targetedBayIds.has(b.id)
    );
    if (available.length === 0) return false;

    const planned = planRouteFromBayToBays(actor.originBay, available, rng);
    if (!planned) return false;

    occupiedBayIds.delete(actor.originBay.id);
    targetedBayIds.add(planned.destBay.id);

    actor.destBay = planned.destBay;
    actor.leaveSegments = planned.leaveSegments;
    actor.leaveTotalLen = planned.leaveTotalLen;
    actor.roadSegments = planned.roadSegments;
    actor.roadTotalLen = planned.roadTotalLen;
    actor.enterSegments = planned.enterSegments;
    actor.enterTotalLen = planned.enterTotalLen;
    actor.turnIntervals = planned.turnIntervals;
    actor.phase = 'LEAVING_YARD';
    actor.pathS = 0;
    actor.signedSpeed = 0;
    actor.smoothCurvature = 0;
    actor.smoothLatAccel = 0;
    actor.lateralOffset = 0;
    actor.lateralVel = 0;
    actor.lateralYawOffset = 0;
    actor.gear = 0;
    actor.shifting = false;
    actor.clutchPauseTimer = 0;
    actor.shiftEngageTimer = 0;
    actor.yieldBlockedTimer = 0;
    actor.bumpOffsetX = 0;
    actor.bumpOffsetZ = 0;
    actor.bumpVelX = 0;
    actor.bumpVelZ = 0;
    actor.bumpYawOffset = 0;
    actor.bumpYawVel = 0;
    actor.bumpRollImpulse = 0;
    actor.bumpPitchImpulse = 0;
    actor.bumpStunTimer = 0;
    actor.bumpRecoverStage = 'none';
    actor.bumpRecoverTimer = 0;
    actor.bumpRecoverBackupDist = 0;
    actor.bumpRecoverTargetBackup = 0;
    actor.bumpRecoverSteerTarget = 0;
    actor.bumpRecoverRetries = 0;
    return true;
  };

  let relocCacheBx = Number.NaN;
  let relocCacheBz = Number.NaN;
  let relocCachedBays: TruckYardBay[] = [];

  const getRelocationBaysAround = (pbx: number, pbz: number): TruckYardBay[] => {
    if (Math.abs(pbx - relocCacheBx) <= 2 && Math.abs(pbz - relocCacheBz) <= 2) {
      return relocCachedBays;
    }
    relocCacheBx = pbx;
    relocCacheBz = pbz;
    relocCachedBays = getYardBaysInRange(
      seed,
      pbx - 7,
      pbx + 7,
      pbz - 7,
      Math.min(WATERFRONT_BZ, pbz + 7)
    );
    return relocCachedBays;
  };

  const relocateDistantActor = (actor: TruckActorState, playerPos: THREE.Vector3): void => {
    const pbx = Math.round(playerPos.x / GRID_STEP);
    const pbz = Math.min(WATERFRONT_BZ, Math.round(playerPos.z / GRID_STEP));
    const bays = getRelocationBaysAround(pbx, pbz);
    if (bays.length === 0) return;
    let bestBay: TruckYardBay | null = null;
    for (let i = 0; i < bays.length; i++) {
      const cand = bays[i];
      if (occupiedBayIds.has(cand.id) || targetedBayIds.has(cand.id)) continue;
      const dist = Math.hypot(cand.parkX - playerPos.x, cand.parkZ - playerPos.z);
      if (dist >= 110 && dist <= 260) {
        bestBay = cand;
        break;
      }
    }
    if (!bestBay) return;
    occupiedBayIds.delete(actor.originBay.id);
    if (actor.destBay) targetedBayIds.delete(actor.destBay.id);
    actor.originBay = bestBay;
    actor.destBay = null;
    occupiedBayIds.add(bestBay.id);
    actor.phase = 'PARKED_IN_YARD';
    actor.pathS = 0;
    actor.x = bestBay.parkX;
    actor.y = bestBay.parkY + getCountryTerrainHeightAt(seed, bestBay.parkX, bestBay.parkZ);
    actor.z = bestBay.parkZ;
    actor.fwdX = bestBay.parkFwdX;
    actor.fwdZ = bestBay.parkFwdZ;
    actor.yaw = Math.atan2(bestBay.parkFwdX, bestBay.parkFwdZ);
    actor.signedSpeed = 0;
    actor.smoothCurvature = 0;
    actor.smoothLatAccel = 0;
    actor.lateralOffset = 0;
    actor.lateralVel = 0;
    actor.lateralYawOffset = 0;
    actor.gear = 1;
    actor.shifting = false;
    actor.clutchPauseTimer = 0;
    actor.shiftEngageTimer = 0;
    actor.yielding = false;
    actor.brakeSqueal = 0;
    actor.cabPitchRad = 0;
    actor.cabRollRad = 0;
    actor.cabBounceY = 0;
    actor.bumpOffsetX = 0;
    actor.bumpOffsetZ = 0;
    actor.bumpVelX = 0;
    actor.bumpVelZ = 0;
    actor.bumpYawOffset = 0;
    actor.bumpYawVel = 0;
    actor.bumpStunTimer = 0;
    actor.bumpRecoverStage = 'none';
    actor.bumpRecoverTimer = 0;
    actor.bumpRecoverBackupDist = 0;
    actor.bumpRecoverTargetBackup = 0;
    actor.bumpRecoverSteerTarget = 0;
    actor.bumpRecoverRetries = 0;
    // Keep strictly >= 120s if already moved previously
    if (actor.hasMoved) {
      actor.dwellRemaining = Math.max(actor.dwellRemaining, TRUCK_MIN_YARD_DWELL_SEC);
    } else {
      actor.dwellRemaining = 3.0 + rng() * 14.0;
    }
  };

  const computeTruckGroundY = (wx: number, wz: number, sampleY: number): number => {
    const riverBr = evalRiverBridgeDeckAt(wx, wz, (ax, az) =>
      getUncarvedCountryTerrainHeightAt(seed, ax, az)
    );
    if (riverBr.onBridge) return riverBr.deckY;
    const wrCross = evalWestRailRoadCrossingY(seed, wx, wz, 0.3);
    return (
      (wrCross ? Math.max(sampleY, wrCross.y) : sampleY) +
      getCountryTerrainHeightAt(seed, wx, wz)
    );
  };

  const truckRoadEdgeExcess = (wx: number, wz: number, maxRoadLat: number): number => {
    const nearestStreetX = (Math.round(wx / GRID_STEP + 0.5) - 0.5) * GRID_STEP;
    const nearestStreetZ = (Math.round(wz / GRID_STEP + 0.5) - 0.5) * GRID_STEP;
    const minDist = Math.min(Math.abs(wx - nearestStreetX), Math.abs(wz - nearestStreetZ));
    return Math.max(0, minDist - maxRoadLat);
  };

  const clampTruckToRoadCorridor = (
    wx: number,
    wz: number,
    _sample: PathSample,
    phase: TruckPhase,
    maxRoadLat: number,
    out: { x: number; z: number; hitCurb: boolean }
  ): void => {
    let cx = wx;
    let cz = wz;
    let hitCurb = false;
    if (phase === 'DRIVING_ROAD') {
      const nearestStreetX = (Math.round(cx / GRID_STEP + 0.5) - 0.5) * GRID_STEP;
      const nearestStreetZ = (Math.round(cz / GRID_STEP + 0.5) - 0.5) * GRID_STEP;
      const dx = cx - nearestStreetX;
      const dz = cz - nearestStreetZ;
      if (Math.abs(dx) > maxRoadLat && Math.abs(dz) > maxRoadLat) {
        hitCurb = true;
        if (Math.abs(dx) <= Math.abs(dz)) {
          cx = nearestStreetX + Math.sign(dx) * maxRoadLat;
        } else {
          cz = nearestStreetZ + Math.sign(dz) * maxRoadLat;
        }
      }
    }
    out.x = cx;
    out.z = cz;
    out.hitCurb = hitCurb;
  };

  const checkTruckBlockedInDir = (
    truckId: number,
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    obstacles: readonly TrafficVehicleObstacle[],
    out: { blocked: boolean; moving: boolean }
  ): void => {
    out.blocked = false;
    out.moving = false;
    const sideX = -dirZ;
    const sideZ = dirX;
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (obs.id === `trk_${truckId}`) continue;
      const dx = obs.x - x;
      const dz = obs.z - z;
      if (dx * dx + dz * dz > 16.0 * 16.0) continue;
      const relAlong = dx * dirX + dz * dirZ;
      const relLat = dx * sideX + dz * sideZ;
      const extraDist = obs.kind === 'streetcar' && obs.speedMps > 0.4 ? 5.6 : 2.1;
      if (
        relAlong > 0.2 &&
        relAlong < TRUCK_HALF_LEN + obs.halfLen + extraDist &&
        Math.abs(relLat) < TRUCK_HALF_WIDTH + obs.halfWidth + 0.46
      ) {
        out.blocked = true;
        if (obs.speedMps > 0.4) out.moving = true;
      }
    }
  };

  const TRUCK_LOOK_DISTS = [2.0, 4.5, 8.0, 12.5, 18.0, 24.5, 30.0] as const;

  function stepPhysics(
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    externalObstacles: readonly TrafficVehicleObstacle[]
  ): void {
    const dt = THREE.MathUtils.clamp(delta, 0.001, 0.08);

    // Refresh combined vehicle obstacle array (external streetcars/cars + all trucks)
    _combinedObstacles.length = 0;
    for (let i = 0; i < externalObstacles.length; i++) {
      _combinedObstacles.push(externalObstacles[i]);
    }
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const ao = _actorObstacles[i];
      ao.x = a.x;
      ao.z = a.z;
      ao.fwdX = a.fwdX;
      ao.fwdZ = a.fwdZ;
      ao.speedMps = a.signedSpeed;
      _combinedObstacles.push(ao);
    }

    for (let i = 0; i < actors.length; i++) {
      const actor = actors[i];

      if (actor.isVan) {
        if (actor.rearDoorHoldTimer > 0) {
          actor.rearDoorHoldTimer = Math.max(0, actor.rearDoorHoldTimer - dt);
        }
        let wantRearDoors = actor.rearDoorHoldTimer > 0;
        if (!wantRearDoors && Math.abs(actor.signedSpeed) < 2.2) {
          const pdx = playerPos.x - actor.x;
          const pdz = playerPos.z - actor.z;
          if (pdx * pdx + pdz * pdz < 5.0 * 5.0 && Math.abs(playerPos.y - (actor.y + 1.7)) < 2.0) {
            const relAlong = pdx * actor.fwdX + pdz * actor.fwdZ;
            const relLat = pdx * -actor.fwdZ + pdz * actor.fwdX;
            if (relAlong >= -4.4 && relAlong <= -1.8 && Math.abs(relLat) <= 1.65) {
              wantRearDoors = true;
            }
          }
        }
        actor.rearDoorOpen = THREE.MathUtils.damp(
          actor.rearDoorOpen,
          wantRearDoors ? 1 : 0,
          6.2,
          dt
        );
      } else {
        actor.rearDoorOpen = 0;
        actor.rearDoorHoldTimer = 0;
      }

      // Reposition off-screen far-away parked/finished trucks when player travels across the city
      const distPlayer = Math.hypot(actor.x - playerPos.x, actor.z - playerPos.z);
      if (distPlayer > 460 && actor.phase === 'PARKED_IN_YARD') {
        relocateDistantActor(actor, playerPos);
      }

      if (actor.phase === 'PARKED_IN_YARD') {
        actor.dwellRemaining = Math.max(0, actor.dwellRemaining - dt);
        actor.signedSpeed = 0;
        actor.smoothCurvature = 0;
        actor.smoothLatAccel = 0;
        actor.engineRpm = 0.08;
        actor.engineLurch = THREE.MathUtils.damp(actor.engineLurch, 0, 8, dt);
        actor.brakeSqueal = THREE.MathUtils.damp(actor.brakeSqueal, 0, 12, dt);
        actor.yielding = false;
        actor.yieldJerkPulse = 0;
        actor.isBraking = false;
        actor.steerAngle = THREE.MathUtils.damp(actor.steerAngle, 0, 6, dt);

        // Damped suspension settle / brake-slip shudder right after coming to a stop in the bay
        if (actor.haltReboundTimer > 0) {
          actor.haltReboundTimer = Math.max(0, actor.haltReboundTimer - dt);
          const u = 1 - actor.haltReboundTimer / 0.55;
          const decay = Math.exp(-u * 4.5);
          actor.cabPitchRad = 0.032 * decay * Math.cos(u * Math.PI * 3.0);
          actor.cabRollRad = 0.014 * decay * Math.sin(u * Math.PI * 4.0);
          actor.cabBounceY = -0.012 * decay * Math.sin(u * Math.PI * 2.5);
        } else {
          actor.cabPitchRad = THREE.MathUtils.damp(actor.cabPitchRad, 0, 8, dt);
          actor.cabRollRad = THREE.MathUtils.damp(actor.cabRollRad, 0, 8, dt);
          actor.cabBounceY = THREE.MathUtils.damp(actor.cabBounceY, 0, 8, dt);
        }

        if (actor.dwellRemaining <= 0) {
          if (!tryStartTrip(actor, playerPos)) {
            actor.dwellRemaining = 8.0 + rng() * 10.0;
          }
        }
        continue;
      }

      const activeSegs =
        actor.phase === 'LEAVING_YARD'
          ? actor.leaveSegments
          : actor.phase === 'DRIVING_ROAD'
            ? actor.roadSegments
            : actor.enterSegments;
      const activeTotalLen =
        actor.phase === 'LEAVING_YARD'
          ? actor.leaveTotalLen
          : actor.phase === 'DRIVING_ROAD'
            ? actor.roadTotalLen
            : actor.enterTotalLen;

      sampleTruckPath(activeSegs, actor.pathS, _sampleScratch);
      const isRevPhase = actor.phase === 'LEAVING_YARD';
      const travelSign: 1 | -1 = isRevPhase ? -1 : 1;
      const motionDirX = isRevPhase ? -_sampleScratch.fwdX : _sampleScratch.fwdX;
      const motionDirZ = isRevPhase ? -_sampleScratch.fwdZ : _sampleScratch.fwdZ;

      // Evaluate yielding / jerky slowing around trucks, streetcars, and cars
      const yieldDecision = evaluateYieldDecision(
        actor.id,
        actor.x,
        actor.z,
        actor.bumpRecoverStage !== 'none' ? actor.fwdX : _sampleScratch.fwdX,
        actor.bumpRecoverStage !== 'none' ? actor.fwdZ : _sampleScratch.fwdZ,
        actor.bumpRecoverStage !== 'none' ? actor.fwdX * travelSign : motionDirX,
        actor.bumpRecoverStage !== 'none' ? actor.fwdZ * travelSign : motionDirZ,
        actor.signedSpeed,
        _combinedObstacles,
        actor.yieldBlockedTimer
      );

      actor.yielding = actor.bumpRecoverStage === 'none' && yieldDecision.mustYield;
      if (actor.yielding && Math.abs(actor.signedSpeed) < 0.8) {
        actor.yieldBlockedTimer += dt;
      } else {
        actor.yieldBlockedTimer = Math.max(0, actor.yieldBlockedTimer - dt * 1.5);
      }

      // Compute path stopping distance cap (reverse stopping into street lane or parking in yard bay)
      const remS = Math.max(0, activeTotalLen - actor.pathS);
      const mustStopAtEnd = actor.phase === 'LEAVING_YARD' || actor.phase === 'ENTERING_YARD';
      const baseBrakeDecel = 2.45;
      const endStopCap = mustStopAtEnd
        ? Math.sqrt(Math.max(0, 2 * baseBrakeDecel * Math.max(0, remS - 0.06)))
        : 99;

      // Multi-point curvature-aware braking lookahead envelope so heavy trucks slow early before every turn
      const localCurvCap = Math.sqrt(
        TRUCK_MAX_TURN_LAT_ACCEL / Math.max(Math.abs(_sampleScratch.curvature), 1e-4)
      );
      let lookaheadLimit = Math.min(_sampleScratch.speedLimit, localCurvCap);
      const A_COMFORT_TRUCK = 1.55;
      if (!isRevPhase) {
        for (let li = 0; li < TRUCK_LOOK_DISTS.length; li++) {
          const ld = TRUCK_LOOK_DISTS[li];
          const probeS = actor.pathS + ld;
          let sampled = false;
          if (probeS <= activeTotalLen) {
            sampleTruckPath(activeSegs, probeS, _probeSampleScratch);
            sampled = true;
          } else if (actor.phase === 'DRIVING_ROAD' && actor.enterSegments.length > 0) {
            sampleTruckPath(
              actor.enterSegments,
              Math.min(actor.enterTotalLen, probeS - activeTotalLen),
              _probeSampleScratch
            );
            sampled = true;
          }
          if (sampled) {
            const curvLim = Math.sqrt(
              TRUCK_MAX_TURN_LAT_ACCEL / Math.max(Math.abs(_probeSampleScratch.curvature), 1e-4)
            );
            const vLim = Math.min(_probeSampleScratch.speedLimit, curvLim);
            if (vLim < lookaheadLimit) {
              const brakeReach = Math.sqrt(vLim * vLim + 2 * A_COMFORT_TRUCK * ld);
              if (brakeReach < lookaheadLimit) lookaheadLimit = brakeReach;
            }
          }
        }
      }

      const railGateCap = !isRevPhase
        ? evalWestRailCrossingVehicleCap(seed, actor.x, actor.z, actor.fwdX, elapsed, TRUCK_HALF_LEN)
        : null;
      if (railGateCap && actor.bumpRecoverStage === 'none') {
        actor.yielding = true;
      }

      let desiredSpeedMag = Math.min(
        lookaheadLimit,
        endStopCap,
        yieldDecision.targetMaxSpeed,
        railGateCap ? railGateCap.maxSpeed : 99
      );
      if (yieldDecision.urgentStop || railGateCap?.urgentStop) desiredSpeedMag = 0;

      if (actor.bumpStunTimer > 0) actor.bumpStunTimer = Math.max(0, actor.bumpStunTimer - dt);

      const curSpeedMag = Math.abs(actor.signedSpeed);
      let accelMag = 0;
      let pitchTarget = 0;
      let rollTarget = 0;
      let bounceTarget = 0;
      let targetSqueal = 0;
      let brakingNow = false;
      let jerkyPulse = 0;
      let poseManagedByRecovery = false;
      let effectiveCurvature = _sampleScratch.curvature;
      let nextSpeedMag = curSpeedMag;

      if (actor.bumpRecoverStage !== 'none') {
        // World-space impact slide + non-holonomic Ackermann backup/turn repositioning
        poseManagedByRecovery = true;
        actor.shifting = false;
        actor.clutchPauseTimer = 0;
        actor.shiftEngageTimer = 0;

        if (actor.bumpRecoverStage === 'stun') {
          brakingNow = true;
          const dampLambda = actor.signedSpeed < 0 ? 4.2 : 5.5;
          const nextSigned = THREE.MathUtils.damp(actor.signedSpeed, 0, dampLambda, dt);
          actor.signedSpeed = Math.abs(nextSigned) < 0.03 ? 0 : nextSigned;
          nextSpeedMag = Math.abs(actor.signedSpeed);
          pitchTarget = actor.signedSpeed < -0.2 ? -0.026 : 0.028;
          const slideSpeed = Math.hypot(actor.bumpVelX, actor.bumpVelZ);
          targetSqueal = slideSpeed > 0.3 || nextSpeedMag > 0.3 ? 0.78 : 0.25;

          actor.x += (actor.bumpVelX + actor.fwdX * actor.signedSpeed) * dt;
          actor.z += (actor.bumpVelZ + actor.fwdZ * actor.signedSpeed) * dt;
          actor.yaw = wrapAngleRad(actor.yaw + actor.bumpYawVel * dt);
          actor.fwdX = Math.sin(actor.yaw);
          actor.fwdZ = Math.cos(actor.yaw);
          const velDamp = Math.exp(-5.0 * dt);
          actor.bumpVelX *= velDamp;
          actor.bumpVelZ *= velDamp;
          actor.bumpYawVel *= Math.exp(-5.8 * dt);

          clampTruckToRoadCorridor(
            actor.x,
            actor.z,
            _sampleScratch,
            actor.phase,
            4.65,
            _roadClampScratch
          );
          actor.x = _roadClampScratch.x;
          actor.z = _roadClampScratch.z;
          effectiveCurvature = 0;

          if (
            actor.bumpStunTimer <= 0 &&
            Math.hypot(actor.bumpVelX, actor.bumpVelZ) < 0.22 &&
            Math.abs(actor.bumpYawVel) < 0.14 &&
            nextSpeedMag < 0.1
          ) {
            actor.bumpVelX = 0;
            actor.bumpVelZ = 0;
            actor.bumpYawVel = 0;
            actor.signedSpeed = 0;
            nextSpeedMag = 0;

            // If bumped right near the end of reversing out of a yard, transition onto DRIVING_ROAD cleanly
            if (
              actor.phase === 'LEAVING_YARD' &&
              actor.pathS >= actor.leaveTotalLen - 3.5 &&
              actor.roadSegments.length > 0
            ) {
              actor.phase = 'DRIVING_ROAD';
              actor.pathS = 0;
            }
            const recSegs =
              actor.phase === 'LEAVING_YARD'
                ? actor.leaveSegments
                : actor.phase === 'DRIVING_ROAD'
                  ? actor.roadSegments
                  : actor.enterSegments;
            const recLen =
              actor.phase === 'LEAVING_YARD'
                ? actor.leaveTotalLen
                : actor.phase === 'DRIVING_ROAD'
                  ? actor.roadTotalLen
                  : actor.enterTotalLen;

            const projS = projectPointOntoPathWindow(
              actor.x,
              actor.z,
              Math.max(0, actor.pathS - 14.0),
              Math.min(recLen - 0.3, actor.pathS + 16.0),
              (s, out) => sampleTruckPath(recSegs, s, out),
              _projSampleScratch
            );
            actor.pathS = projS;
            sampleTruckPath(recSegs, projS, _projSampleScratch);
            const pathRightX = -_projSampleScratch.fwdZ;
            const pathRightZ = _projSampleScratch.fwdX;
            const latErr =
              (actor.x - _projSampleScratch.x) * pathRightX +
              (actor.z - _projSampleScratch.z) * pathRightZ;
            const baseYaw = Math.atan2(_projSampleScratch.fwdX, _projSampleScratch.fwdZ);
            const yawErr = wrapAngleRad(actor.yaw - baseYaw);

            if (Math.abs(latErr) < 0.24 && Math.abs(yawErr) < 0.1) {
              actor.bumpRecoverStage = 'none';
              actor.bumpOffsetX = actor.x - _projSampleScratch.x;
              actor.bumpOffsetZ = actor.z - _projSampleScratch.z;
              actor.bumpYawOffset = yawErr;
            } else {
              actor.bumpRecoverStage = 'backup';
              actor.bumpRecoverBackupDist = 0;
              actor.bumpRecoverTargetBackup = THREE.MathUtils.clamp(
                2.4 + Math.abs(latErr) * 1.0 + Math.abs(yawErr) * 1.8,
                2.6,
                5.2
              );
              actor.bumpRecoverTimer = 4.6;
            }
          }
        } else if (actor.bumpRecoverStage === 'backup') {
          const projS = projectPointOntoPathWindow(
            actor.x,
            actor.z,
            Math.max(0, actor.pathS - 7.0),
            Math.min(activeTotalLen - 0.25, actor.pathS + 7.0),
            (s, out) => sampleTruckPath(activeSegs, s, out),
            _projSampleScratch
          );
          actor.pathS = projS;
          sampleTruckPath(activeSegs, projS, _projSampleScratch);
          const pathRightX = -_projSampleScratch.fwdZ;
          const pathRightZ = _projSampleScratch.fwdX;
          const latErr =
            (actor.x - _projSampleScratch.x) * pathRightX +
            (actor.z - _projSampleScratch.z) * pathRightZ;
          const baseYaw = Math.atan2(_projSampleScratch.fwdX, _projSampleScratch.fwdZ);
          const yawErr = wrapAngleRad(actor.yaw - baseYaw);

          const backupDirX = -actor.fwdX * travelSign;
          const backupDirZ = -actor.fwdZ * travelSign;
          const rearX = actor.x + backupDirX * TRUCK_HALF_LEN;
          const rearZ = actor.z + backupDirZ * TRUCK_HALF_LEN;
          clampTruckToRoadCorridor(
            rearX,
            rearZ,
            _projSampleScratch,
            actor.phase,
            4.45,
            _roadClampScratch
          );
          const nearCurb = _roadClampScratch.hitCurb;

          const targetSteer = computeBackupRecoverySteer(
            latErr,
            yawErr,
            travelSign,
            TRUCK_MAX_STEER_RAD,
            nearCurb
          );
          actor.steerAngle = slewSteerAngle(actor.steerAngle, targetSteer, 1.45, dt);

          checkTruckBlockedInDir(
            actor.id,
            actor.x,
            actor.z,
            backupDirX,
            backupDirZ,
            _combinedObstacles,
            _behindCheckScratch
          );
          if (!railGateCap && !(_behindCheckScratch.blocked && _behindCheckScratch.moving)) {
            actor.bumpRecoverTimer = Math.max(0, actor.bumpRecoverTimer - dt);
          }

          const remBackup = Math.max(0, actor.bumpRecoverTargetBackup - actor.bumpRecoverBackupDist);
          const wheelsReady =
            Math.abs(actor.steerAngle - targetSteer) < 0.28 || actor.bumpRecoverBackupDist > 0.15;
          let targetBackupSigned = 0;
          if (!railGateCap && !_behindCheckScratch.blocked && wheelsReady) {
            const taper = THREE.MathUtils.clamp(Math.sqrt(remBackup * 2.4), 0.32, 1.65);
            targetBackupSigned = -travelSign * Math.min(1.65, taper);
          } else {
            brakingNow = true;
          }

          const spdDiff = targetBackupSigned - actor.signedSpeed;
          const maxAcc = 2.0;
          actor.signedSpeed += THREE.MathUtils.clamp(spdDiff * 2.8, -maxAcc, maxAcc) * dt;
          if (Math.abs(targetBackupSigned) < 0.02 && Math.abs(actor.signedSpeed) < 0.05) {
            actor.signedSpeed = 0;
          }
          nextSpeedMag = Math.abs(actor.signedSpeed);
          actor.gear = travelSign > 0 ? 0 : 1;

          const prevX = actor.x;
          const prevZ = actor.z;
          const prevYaw = actor.yaw;
          const prevExcess = actor.phase === 'DRIVING_ROAD' ? truckRoadEdgeExcess(prevX, prevZ, 4.6) : 0;
          const wheelCurv = stepAckermannPose(
            actor,
            actor.signedSpeed,
            actor.steerAngle,
            TRUCK_WHEELBASE,
            dt
          );
          const nextExcess = actor.phase === 'DRIVING_ROAD' ? truckRoadEdgeExcess(actor.x, actor.z, 4.6) : 0;
          let hitCurb = false;
          if (nextExcess > prevExcess + 1e-4) {
            actor.x = prevX;
            actor.z = prevZ;
            actor.yaw = prevYaw;
            actor.fwdX = Math.sin(prevYaw);
            actor.fwdZ = Math.cos(prevYaw);
            actor.signedSpeed = 0;
            nextSpeedMag = 0;
            hitCurb = true;
          }
          actor.bumpRecoverBackupDist += Math.hypot(actor.x - prevX, actor.z - prevZ);
          effectiveCurvature = wheelCurv;
          pitchTarget = travelSign > 0 ? 0.014 : -0.012;

          const finishBackup =
            remBackup <= 0.08 ||
            actor.bumpRecoverTimer <= 0 ||
            hitCurb ||
            (_behindCheckScratch.blocked &&
              !_behindCheckScratch.moving &&
              actor.bumpRecoverBackupDist >= 0.4) ||
            actor.pathS <= 0.5;
          if (finishBackup) {
            const lookS = Math.min(activeTotalLen, actor.pathS + 7.5);
            sampleTruckPath(activeSegs, lookS, _probeSampleScratch);
            actor.bumpRecoverSteerTarget = computePurePursuitSteer(
              actor.x,
              actor.z,
              actor.fwdX,
              actor.fwdZ,
              _probeSampleScratch.x,
              _probeSampleScratch.z,
              TRUCK_WHEELBASE,
              TRUCK_MAX_STEER_RAD
            );
            actor.bumpRecoverStage = 'pause';
            actor.bumpRecoverTimer = 0.5;
          }
        } else if (actor.bumpRecoverStage === 'pause') {
          // Heavy manual gearbox shift pause while driver cranks steering wheel toward the lane
          actor.bumpRecoverTimer = Math.max(0, actor.bumpRecoverTimer - dt);
          brakingNow = true;
          const nextSigned = THREE.MathUtils.damp(actor.signedSpeed, 0, 8.0, dt);
          actor.signedSpeed = Math.abs(nextSigned) < 0.04 ? 0 : nextSigned;
          nextSpeedMag = Math.abs(actor.signedSpeed);
          actor.steerAngle = slewSteerAngle(actor.steerAngle, actor.bumpRecoverSteerTarget, 1.55, dt);
          if (nextSpeedMag > 0.02) {
            stepAckermannPose(actor, actor.signedSpeed, actor.steerAngle, TRUCK_WHEELBASE, dt);
          }
          effectiveCurvature = 0;
          if (actor.bumpRecoverTimer <= 0 && nextSpeedMag < 0.06) {
            actor.bumpRecoverStage = 'forward';
            actor.bumpRecoverTimer = 10.0;
          }
        } else if (actor.bumpRecoverStage === 'forward') {
          if (!railGateCap && !(yieldDecision.mustYield && curSpeedMag < 0.3)) {
            actor.bumpRecoverTimer = Math.max(0, actor.bumpRecoverTimer - dt);
          }
          const projS = projectPointOntoPathWindow(
            actor.x,
            actor.z,
            Math.max(0, actor.pathS - 4.0),
            Math.min(activeTotalLen, actor.pathS + 14.0),
            (s, out) => sampleTruckPath(activeSegs, s, out),
            _projSampleScratch
          );
          actor.pathS = projS;
          sampleTruckPath(activeSegs, projS, _projSampleScratch);
          const pathRightX = -_projSampleScratch.fwdZ;
          const pathRightZ = _projSampleScratch.fwdX;
          const latErr =
            (actor.x - _projSampleScratch.x) * pathRightX +
            (actor.z - _projSampleScratch.z) * pathRightZ;

          const lookDist = THREE.MathUtils.clamp(
            5.8 + Math.abs(latErr) * 1.25 + curSpeedMag * 1.0,
            5.8,
            12.5
          );
          const rawLookS = actor.pathS + lookDist;
          let lookX: number;
          let lookZ: number;
          if (rawLookS <= activeTotalLen) {
            sampleTruckPath(activeSegs, rawLookS, _probeSampleScratch);
            lookX = _probeSampleScratch.x;
            lookZ = _probeSampleScratch.z;
          } else {
            sampleTruckPath(activeSegs, activeTotalLen, _probeSampleScratch);
            const extra = rawLookS - activeTotalLen;
            const endDirX = _probeSampleScratch.fwdX * travelSign;
            const endDirZ = _probeSampleScratch.fwdZ * travelSign;
            lookX = _probeSampleScratch.x + endDirX * extra;
            lookZ = _probeSampleScratch.z + endDirZ * extra;
          }

          const targetSteer = computePurePursuitSteer(
            actor.x,
            actor.z,
            actor.fwdX,
            actor.fwdZ,
            lookX,
            lookZ,
            TRUCK_WHEELBASE,
            TRUCK_MAX_STEER_RAD
          );
          actor.steerAngle = slewSteerAngle(actor.steerAngle, targetSteer, 1.6, dt);

          const wheelCurv = Math.tan(actor.steerAngle) / TRUCK_WHEELBASE;
          const latAccelSpeedCap = Math.sqrt(
            TRUCK_MAX_TURN_LAT_ACCEL / Math.max(Math.abs(wheelCurv), 1e-4)
          );
          let targetMag = Math.min(
            desiredSpeedMag,
            isRevPhase ? 2.2 : 3.8,
            latAccelSpeedCap
          );
          if (yieldDecision.mustYield) {
            targetMag = Math.min(targetMag, yieldDecision.targetMaxSpeed);
            if (yieldDecision.urgentStop) targetMag = 0;
            brakingNow = curSpeedMag > targetMag + 0.2 || targetMag <= 0.05;
          }
          const targetSigned = travelSign * targetMag;
          const spdDiff = targetSigned - actor.signedSpeed;
          const maxAcc = brakingNow ? 3.2 : 1.45;
          actor.signedSpeed += THREE.MathUtils.clamp(spdDiff * 2.2, -maxAcc, maxAcc) * dt;
          if (targetMag <= 0.05 && Math.abs(actor.signedSpeed) < 0.05) {
            actor.signedSpeed = 0;
          }
          nextSpeedMag = Math.abs(actor.signedSpeed);
          actor.gear = isRevPhase ? 0 : nextSpeedMag < 3.0 ? 1 : 2;

          const prevX = actor.x;
          const prevZ = actor.z;
          const prevYaw = actor.yaw;
          const prevExcess = actor.phase === 'DRIVING_ROAD' ? truckRoadEdgeExcess(prevX, prevZ, 4.6) : 0;
          stepAckermannPose(actor, actor.signedSpeed, actor.steerAngle, TRUCK_WHEELBASE, dt);
          const nextExcess = actor.phase === 'DRIVING_ROAD' ? truckRoadEdgeExcess(actor.x, actor.z, 4.6) : 0;
          let hitCurb = false;
          if (nextExcess > prevExcess + 1e-4) {
            actor.x = prevX;
            actor.z = prevZ;
            actor.yaw = prevYaw;
            actor.fwdX = Math.sin(prevYaw);
            actor.fwdZ = Math.cos(prevYaw);
            actor.signedSpeed = 0;
            nextSpeedMag = 0;
            hitCurb = true;
          }
          effectiveCurvature = wheelCurv;
          pitchTarget = brakingNow ? 0.022 : -0.012;

          const postS = projectPointOntoPathWindow(
            actor.x,
            actor.z,
            Math.max(0, actor.pathS - 2.0),
            Math.min(activeTotalLen, actor.pathS + 6.0),
            (s, out) => sampleTruckPath(activeSegs, s, out),
            _projSampleScratch
          );
          actor.pathS = postS;
          sampleTruckPath(activeSegs, postS, _projSampleScratch);
          const postLatErr =
            (actor.x - _projSampleScratch.x) * -_projSampleScratch.fwdZ +
            (actor.z - _projSampleScratch.z) * _projSampleScratch.fwdX;
          const postYawErr = wrapAngleRad(
            actor.yaw - Math.atan2(_projSampleScratch.fwdX, _projSampleScratch.fwdZ)
          );

          if (
            hitCurb &&
            Math.abs(postLatErr) > 0.7 &&
            Math.abs(postYawErr) > 0.3 &&
            actor.bumpRecoverRetries < 2
          ) {
            // Execute one more short K-turn backup pass if still pinched at an awkward angle
            actor.bumpRecoverRetries++;
            actor.bumpRecoverStage = 'backup';
            actor.bumpRecoverBackupDist = 0;
            actor.bumpRecoverTargetBackup = 2.8;
            actor.bumpRecoverTimer = 3.8;
          } else if (
            (Math.abs(postLatErr) < 0.12 && Math.abs(postYawErr) < 0.07) ||
            actor.bumpRecoverTimer <= 0 ||
            actor.pathS >= activeTotalLen - 0.25
          ) {
            actor.bumpRecoverStage = 'none';
            actor.bumpOffsetX = actor.x - _projSampleScratch.x;
            actor.bumpOffsetZ = actor.z - _projSampleScratch.z;
            actor.bumpYawOffset = postYawErr;
          }
        }
      } else {
        if (isRevPhase) {
          actor.gear = 0;
          actor.shifting = false;
          if (curSpeedMag > desiredSpeedMag + 0.08) {
            brakingNow = true;
            actor.brakePhase += dt;
            const grabWave =
              1.0 +
              0.34 * Math.sin(actor.brakePhase * 15.5) +
              0.22 * Math.sin(actor.brakePhase * 26.0);
            const yieldMod = actor.yielding
              ? THREE.MathUtils.clamp(
                  0.55 + 0.55 * Math.sin(actor.yieldPhase * 11.5) + 0.25 * Math.sin(actor.yieldPhase * 19.0),
                  0.15,
                  1.35
                )
              : 1.0;
            jerkyPulse = actor.yielding ? yieldMod : 0;
            accelMag = -baseBrakeDecel * grabWave * yieldMod;
            pitchTarget = -0.026 * (0.7 + 0.4 * Math.sin(actor.brakePhase * 14));
            if (curSpeedMag > 0.12 && curSpeedMag < 5.6) {
              targetSqueal = THREE.MathUtils.clamp(
                (1 - curSpeedMag / 5.6) * 0.85 * Math.max(0.2, grabWave * 0.7),
                0.2,
                1.0
              );
            }
          } else if (curSpeedMag < desiredSpeedMag - 0.05) {
            accelMag = 1.1; // underpowered reverse gear
            pitchTarget = 0.016;
          }
        } else {
          // Forward 3-speed manual transmission (underpowered 1920s engine!)
          const gearIdx: 1 | 2 | 3 =
            curSpeedMag < 3.0 ? 1 : curSpeedMag < 6.0 ? 2 : 3;

          // Detect upshift into next higher gear while accelerating
          if (
            !actor.shifting &&
            desiredSpeedMag > curSpeedMag + 0.45 &&
            gearIdx > actor.gear &&
            actor.gear >= 1
          ) {
            actor.shifting = true;
            actor.clutchPauseTimer = 0.44;
            actor.shiftEngageTimer = 0;
            actor.shiftDir = 1;
            actor.pendingGear = gearIdx;
          } else if (!actor.shifting && gearIdx < actor.gear) {
            actor.gear = gearIdx;
          } else if (actor.gear === 0) {
            actor.gear = 1;
          }

          if (actor.shifting && desiredSpeedMag <= curSpeedMag - 0.15) {
            // Cancel shift if driver slams brakes
            actor.shifting = false;
            actor.clutchPauseTimer = 0;
            actor.shiftEngageTimer = 0;
          }

          if (curSpeedMag > desiredSpeedMag + 0.08) {
            // Braking (either stopping into yard, slowing for turn, or jerky yielding to another vehicle)
            brakingNow = true;
            actor.brakePhase += dt;
            const grabWave =
              1.0 +
              0.34 * Math.sin(actor.brakePhase * 15.0) +
              0.22 * Math.sin(actor.brakePhase * 27.0);
            const rawYieldMod = actor.yielding
              ? THREE.MathUtils.clamp(
                  0.55 +
                    0.55 * Math.sin(actor.yieldPhase * 11.5) +
                    0.25 * Math.sin(actor.yieldPhase * 19.0),
                  0.15,
                  1.38
                )
              : 1.0;
            // At an active railroad crossing gate, hold steady firm brake pressure without low-pressure dips
            const yieldMod = railGateCap ? Math.max(0.92, rawYieldMod) : rawYieldMod;
            jerkyPulse = actor.yielding ? yieldMod : 0;
            if (railGateCap?.urgentStop) {
              accelMag = -Math.max(baseBrakeDecel * 2.5, 8.2);
            } else {
              const decelStrength =
                yieldDecision.urgentStop || railGateCap || remS < 4.5
                  ? baseBrakeDecel * 1.35
                  : baseBrakeDecel;
              accelMag = -decelStrength * grabWave * yieldMod;
            }
            // Nose-down pitch dive during rough braking (negative rotation.x tilts +Z hood DOWN)
            pitchTarget = (0.036 + (actor.yielding ? 0.012 : 0)) * (0.65 + 0.45 * Math.sin(actor.brakePhase * 16));
            rollTarget = 0.008 * Math.sin(actor.brakePhase * 21);
            bounceTarget = -0.009 * Math.abs(Math.sin(actor.brakePhase * 19));

            if (curSpeedMag > 0.12 && curSpeedMag < 8.8) {
              targetSqueal = THREE.MathUtils.clamp(
                (0.28 + 0.72 * Math.sin(Math.min(1, curSpeedMag / 8.8) * Math.PI)) *
                  THREE.MathUtils.clamp(grabWave * 0.78, 0.25, 1.0),
                0.2,
                1.0
              );
            }
          } else if (actor.shifting) {
            if (actor.clutchPauseTimer > 0) {
              // Clutch pressed in: underpowered truck briefly loses drive & lurches forward slightly
              actor.clutchPauseTimer = Math.max(0, actor.clutchPauseTimer - dt);
              accelMag = -0.52;
              pitchTarget = 0.022;
              actor.engineRpm = Math.max(0.2, actor.engineRpm - dt * 1.4);
              actor.engineLurch = THREE.MathUtils.damp(actor.engineLurch, 0.25, 8, dt);
              if (actor.clutchPauseTimer <= 0) {
                actor.gear = actor.pendingGear;
                actor.shiftEngageTimer = 0.38;
              }
            } else if (actor.shiftEngageTimer > 0) {
              // Clutch released! Underpowered drivetrain snaps torque in -> cab pitches backward (-X)
              actor.shiftEngageTimer = Math.max(0, actor.shiftEngageTimer - dt);
              const u = 1 - actor.shiftEngageTimer / 0.38;
              const snapCurve = Math.sin(u * Math.PI);
              const gearAccel = actor.gear === 2 ? 1.15 : 0.74;
              accelMag = gearAccel * (1.55 * snapCurve + 0.45);
              pitchTarget = -0.034 * snapCurve;
              rollTarget = 0.014 * snapCurve;
              bounceTarget = 0.01 * snapCurve;
              actor.engineLurch = Math.max(actor.engineLurch, snapCurve);
              actor.engineRpm = THREE.MathUtils.damp(actor.engineRpm, 0.48 + u * 0.28, 10, dt);
              if (actor.shiftEngageTimer <= 0) {
                actor.shifting = false;
              }
            }
          } else if (curSpeedMag < desiredSpeedMag - 0.05) {
            // Underpowered steady acceleration in current gear
            const gearAccel = actor.gear === 1 ? 1.55 : actor.gear === 2 ? 1.12 : 0.72;
            const speedGap = THREE.MathUtils.clamp((desiredSpeedMag - curSpeedMag) / 1.5, 0.2, 1.0);
            accelMag = gearAccel * speedGap;
            // Heavy underpowered 4-cylinder chug + nose-up squat
            const chug = Math.sin(actor.enginePhase * (actor.gear === 1 ? 14 : 18));
            pitchTarget = -(0.012 + (actor.gear === 1 ? 0.008 : 0.004)) - 0.005 * chug;
            rollTarget = 0.006 * Math.sin(actor.enginePhase * 11);
            bounceTarget = 0.005 * chug;
            actor.engineLurch = THREE.MathUtils.damp(actor.engineLurch, 0.18 + 0.1 * Math.abs(chug), 6, dt);
          } else {
            // Cruising smoothly
            accelMag = THREE.MathUtils.clamp((desiredSpeedMag - curSpeedMag) * 2.0, -0.5, 0.5);
            actor.engineLurch = THREE.MathUtils.damp(actor.engineLurch, 0, 6, dt);
          }
        }

        nextSpeedMag = THREE.MathUtils.clamp(curSpeedMag + accelMag * dt, 0, 9.2);
        if (
          (yieldDecision.urgentStop || railGateCap?.urgentStop) &&
          nextSpeedMag < 0.45 &&
          curSpeedMag < 0.45
        ) {
          nextSpeedMag = 0;
        }
        actor.signedSpeed = isRevPhase ? -nextSpeedMag : nextSpeedMag;
        actor.pathS += nextSpeedMag * dt;

        // Speed-coupled smooth lateral offset nudge (zero lateral slip when stationary)
        const latErr = yieldDecision.desiredLateralShift - actor.lateralOffset;
        const maxLatVel = Math.min(nextSpeedMag * 0.2, 0.9);
        const targetLatVel = THREE.MathUtils.clamp(latErr * 1.4, -maxLatVel, maxLatVel);
        const prevLatVel = actor.lateralVel;
        actor.lateralVel += THREE.MathUtils.clamp(
          targetLatVel - actor.lateralVel,
          -0.95 * dt,
          0.95 * dt
        );
        actor.lateralOffset += actor.lateralVel * dt;
        const latAccelShift = (actor.lateralVel - prevLatVel) / Math.max(dt, 1e-3);
        const desiredLatYaw =
          nextSpeedMag > 0.25
            ? THREE.MathUtils.clamp(
                -Math.atan2(actor.lateralVel, nextSpeedMag) * travelSign,
                -0.18,
                0.18
              )
            : 0;
        actor.lateralYawOffset = THREE.MathUtils.damp(actor.lateralYawOffset, desiredLatYaw, 5.0, dt);
        const shiftCurv =
          nextSpeedMag > 0.4
            ? THREE.MathUtils.clamp(-latAccelShift / Math.max(nextSpeedMag * nextSpeedMag, 1.0), -0.1, 0.1)
            : 0;
        effectiveCurvature = _sampleScratch.curvature + shiftCurv;
      }

      actor.enginePhase += dt * (1.2 + curSpeedMag * 0.28);
      if (actor.yielding) actor.yieldPhase += dt;
      actor.yieldJerkPulse = jerkyPulse;
      actor.isBraking = brakingNow || actor.bumpStunTimer > 0;
      actor.brakeSqueal = THREE.MathUtils.damp(
        actor.brakeSqueal,
        actor.bumpStunTimer > 0 ? Math.max(targetSqueal, 0.55) : targetSqueal,
        14,
        dt
      );

      actor.swayPhase += dt * (1.55 + nextSpeedMag * 0.34);
      actor.roadJigglePhase += dt * (4.9 + nextSpeedMag * 2.25);

      // Compute engine RPM smoothly when not clutch-dipped
      if (!(actor.shifting && actor.clutchPauseTimer > 0)) {
        const gearTop = actor.gear <= 1 ? 3.0 : actor.gear === 2 ? 6.0 : 8.8;
        const gearMin = actor.gear <= 1 ? 0.0 : actor.gear === 2 ? 2.5 : 5.2;
        const rpmNorm = THREE.MathUtils.clamp(
          (nextSpeedMag - gearMin) / Math.max(0.5, gearTop - gearMin),
          0.14,
          0.96
        );
        actor.engineRpm = THREE.MathUtils.damp(actor.engineRpm, rpmNorm, 7, dt);
      }

      // Wheel roll rotation (1.2x tire radii: 0.516m front, 0.60m rear)
      const signedDist = actor.signedSpeed * dt;
      actor.wheelRotFront += signedDist / (0.43 * TS);
      actor.wheelRotRear += signedDist / (0.5 * TS);

      // Silver Zephyr train & streetcar physical collision bump check
      let bumpedThisStep = false;
      const trainHit = evalWestRailTrainCollision(
        actor.x,
        actor.z,
        actor.fwdX,
        actor.fwdZ,
        TRUCK_HALF_LEN,
        TRUCK_HALF_WIDTH,
        elapsed
      );
      if (trainHit) {
        bumpedThisStep = true;
        actor.lateralOffset = 0;
        actor.lateralVel = 0;
        actor.lateralYawOffset = 0;
        actor.bumpOffsetX = 0;
        actor.bumpOffsetZ = 0;
        actor.bumpYawOffset = 0;
        actor.bumpRecoverStage = 'stun';
        actor.bumpRecoverRetries = 0;
        const alongPush = actor.fwdX * trainHit.pushDirX;
        if (!isRevPhase && alongPush < 0) {
          // Front hit into the Silver Zephyr: halt immediately and bounce backward!
          actor.x += trainHit.pushDirX * (trainHit.overlapX + 0.48);
          actor.signedSpeed = -THREE.MathUtils.clamp(2.8 + trainHit.trainSpeed * 0.2, 2.8, 4.8);
          actor.bumpVelX =
            trainHit.pushDirX * THREE.MathUtils.clamp(2.2 + trainHit.trainSpeed * 0.18, 2.2, 4.6);
          actor.bumpVelZ = -trainHit.trainDir * Math.min(2.4, trainHit.trainSpeed * 0.14);
          actor.bumpPitchImpulse = -0.095;
        } else {
          // Clipped while clearing or reversing: shove clear off the tracks and halt!
          actor.x += trainHit.pushDirX * (trainHit.overlapX + 0.5);
          actor.bumpVelX =
            trainHit.pushDirX * THREE.MathUtils.clamp(4.6 + trainHit.trainSpeed * 0.28, 4.6, 8.8);
          actor.bumpVelZ = -trainHit.trainDir * Math.min(2.8, trainHit.trainSpeed * 0.16);
          actor.signedSpeed = 0;
          actor.bumpPitchImpulse = 0.06;
        }
        actor.bumpRollImpulse = trainHit.pushDirX * 0.16;
        actor.bumpYawVel = trainHit.trainDir * trainHit.pushDirX * 1.25;
        actor.bumpStunTimer = 1.25;
        actor.shifting = false;
        actor.clutchPauseTimer = 0;
        actor.shiftEngageTimer = 0;
        actor.brakeSqueal = 1.0;
        actor.bumpCount++;
        poseManagedByRecovery = true;
      }

      for (let oi = 0; !bumpedThisStep && oi < _combinedObstacles.length; oi++) {
        const obs = _combinedObstacles[oi];
        if (obs.kind !== 'streetcar' || obs.speedMps <= 0.25) continue;
        const dx = actor.x - obs.x;
        const dz = actor.z - obs.z;
        if (dx * dx + dz * dz > 16.0 * 16.0) continue;
        const scFwdX = obs.fwdX;
        const scFwdZ = obs.fwdZ;
        const scSideX = -scFwdZ;
        const scSideZ = scFwdX;
        const relAlong = dx * scFwdX + dz * scFwdZ;
        const relLat = dx * scSideX + dz * scSideZ;
        const dotFF = Math.abs(actor.fwdX * scFwdX + actor.fwdZ * scFwdZ);
        const dotFS = Math.abs(actor.fwdX * scSideX + actor.fwdZ * scSideZ);
        const trkHalfAlong = TRUCK_HALF_LEN * dotFF + TRUCK_HALF_WIDTH * dotFS;
        const trkHalfLat = TRUCK_HALF_LEN * dotFS + TRUCK_HALF_WIDTH * dotFF;
        const overlapAlong = obs.halfLen + trkHalfAlong + 0.16 - Math.abs(relAlong);
        const overlapLat = obs.halfWidth + trkHalfLat + 0.2 - Math.abs(relLat);
        if (overlapAlong > 0 && overlapLat > 0) {
          bumpedThisStep = true;
          actor.lateralOffset = 0;
          actor.lateralVel = 0;
          actor.lateralYawOffset = 0;
          actor.bumpOffsetX = 0;
          actor.bumpOffsetZ = 0;
          actor.bumpYawOffset = 0;
          actor.bumpRecoverStage = 'stun';
          actor.bumpRecoverRetries = 0;
          const pushSide = relLat >= -0.05 ? 1 : -1;
          const sep = overlapLat + 0.34;
          actor.x += scSideX * pushSide * sep;
          actor.z += scSideZ * pushSide * sep;
          clampTruckToRoadCorridor(
            actor.x,
            actor.z,
            _sampleScratch,
            actor.phase,
            4.65,
            _roadClampScratch
          );
          actor.x = _roadClampScratch.x;
          actor.z = _roadClampScratch.z;
          const shoveSpeed = THREE.MathUtils.clamp(4.6 + obs.speedMps * 0.6, 5.2, 10.2);
          actor.bumpVelX = scSideX * pushSide * shoveSpeed + scFwdX * obs.speedMps * 0.32;
          actor.bumpVelZ = scSideZ * pushSide * shoveSpeed + scFwdZ * obs.speedMps * 0.32;
          actor.bumpYawVel = pushSide * (relAlong >= 0 ? -1.85 : 1.45);
          actor.bumpRollImpulse = pushSide * 0.15;
          actor.bumpPitchImpulse = 0.05;
          actor.bumpStunTimer = 0.85;
          actor.signedSpeed *= 0.35;
          actor.shifting = false;
          actor.clutchPauseTimer = 0;
          actor.shiftEngageTimer = 0;
          actor.brakeSqueal = Math.max(actor.brakeSqueal, 0.94);
          actor.bumpCount++;
          poseManagedByRecovery = true;
          break;
        }
      }

      actor.bumpRollImpulse *= Math.exp(-4.2 * dt);
      actor.bumpPitchImpulse *= Math.exp(-4.8 * dt);
      // Tiny post-recovery residual (< 0.12m) damps strictly proportional to rolling speed (zero stationary crab-walk)
      if (!poseManagedByRecovery && !bumpedThisStep) {
        if (nextSpeedMag > 0.05) {
          const recLambda = nextSpeedMag * 1.4;
          actor.bumpOffsetX = THREE.MathUtils.damp(actor.bumpOffsetX, 0, recLambda, dt);
          actor.bumpOffsetZ = THREE.MathUtils.damp(actor.bumpOffsetZ, 0, recLambda, dt);
          actor.bumpYawOffset = THREE.MathUtils.damp(actor.bumpYawOffset, 0, recLambda * 1.4, dt);
          if (Math.hypot(actor.bumpOffsetX, actor.bumpOffsetZ) < 0.004) {
            actor.bumpOffsetX = 0;
            actor.bumpOffsetZ = 0;
          }
          if (Math.abs(actor.bumpYawOffset) < 0.003) actor.bumpYawOffset = 0;
        }
      }

      // Heavy 1920s leaf-spring driving sway & cobblestone jiggle
      const moveNorm = THREE.MathUtils.clamp(nextSpeedMag / 6.4, 0, 1);
      const driveActive = nextSpeedMag > 0.15 ? 0.3 + 0.7 * moveNorm : 0;
      const swayRoll =
        (0.019 * Math.sin(actor.swayPhase * 1.2) +
          0.01 * Math.sin(actor.swayPhase * 2.3 + 0.8)) *
        driveActive;
      const jiggleY =
        (0.018 * Math.sin(actor.roadJigglePhase) +
          0.011 * Math.sin(actor.roadJigglePhase * 1.93 + 0.5) +
          0.006 * Math.sin(actor.roadJigglePhase * 3.3)) *
          moveNorm +
        0.003 * Math.sin(actor.enginePhase * 19);
      const jigglePitch =
        (0.012 * Math.sin(actor.roadJigglePhase * 0.88 + 0.3) +
          0.006 * Math.sin(actor.roadJigglePhase * 2.2)) *
        moveNorm;
      const jiggleRoll =
        0.009 * Math.sin(actor.roadJigglePhase * 1.55 + 1.4) * moveNorm +
        0.002 * Math.sin(actor.enginePhase * 17);
      const latJiggleTarget = 0.022 * Math.sin(actor.swayPhase * 1.65 + 0.3) * moveNorm;

      // Smooth centripetal lateral acceleration a_lat = v^2 * kappa -> realistic outward cab body roll
      actor.smoothCurvature = THREE.MathUtils.damp(
        actor.smoothCurvature,
        effectiveCurvature,
        5.2,
        dt
      );
      // Ackermann wheel curvature ICR is always on the steer side regardless of forward/reverse;
      // path curvature in LEAVING_YARD is defined along travel direction (-fwd), so flip sign by travelSign.
      const latSign = poseManagedByRecovery ? 1 : travelSign;
      const rawLatAccel = nextSpeedMag * nextSpeedMag * actor.smoothCurvature * latSign;
      actor.smoothLatAccel = THREE.MathUtils.damp(actor.smoothLatAccel, rawLatAccel, 4.5, dt);
      const cornerRoll = THREE.MathUtils.clamp(actor.smoothLatAccel * 0.03, -0.072, 0.072);

      // Frame-rate-independent damped cab suspension smoothing
      actor.cabPitchRad = THREE.MathUtils.damp(
        actor.cabPitchRad,
        pitchTarget + jigglePitch + actor.bumpPitchImpulse,
        9.5,
        dt
      );
      actor.cabRollRad = THREE.MathUtils.damp(
        actor.cabRollRad,
        rollTarget + cornerRoll + swayRoll + jiggleRoll + actor.bumpRollImpulse,
        7.5,
        dt
      );
      actor.cabBounceY = THREE.MathUtils.damp(
        actor.cabBounceY,
        bounceTarget + jiggleY,
        11.0,
        dt
      );
      actor.cabLatJiggle = THREE.MathUtils.damp(actor.cabLatJiggle, latJiggleTarget, 9.5, dt);

      const wasMoving = actor.wasMovingLastStep;
      actor.wasMovingLastStep = nextSpeedMag > 0.25;
      if (wasMoving && nextSpeedMag <= 0.12 && brakingNow) {
        actor.haltReboundTimer = 0.52;
      }

      // Transition phases at segment end
      if (!poseManagedByRecovery && actor.pathS >= activeTotalLen - 0.05) {
        if (actor.phase === 'LEAVING_YARD') {
          actor.phase = 'DRIVING_ROAD';
          actor.pathS = 0;
          actor.signedSpeed = 0.2;
          actor.gear = 1;
          actor.shifting = false;
          actor.clutchPauseTimer = 0;
          actor.shiftEngageTimer = 0;
        } else if (actor.phase === 'DRIVING_ROAD') {
          actor.phase = 'ENTERING_YARD';
          actor.pathS = 0;
          actor.lateralOffset = 0;
          actor.lateralVel = 0;
          actor.lateralYawOffset = 0;
        } else if (actor.phase === 'ENTERING_YARD') {
          const arrivedBay = actor.destBay ?? actor.originBay;
          targetedBayIds.delete(arrivedBay.id);
          occupiedBayIds.add(arrivedBay.id);
          actor.originBay = arrivedBay;
          actor.destBay = null;
          actor.phase = 'PARKED_IN_YARD';
          actor.pathS = 0;
          actor.x = arrivedBay.parkX;
          actor.y = arrivedBay.parkY + getCountryTerrainHeightAt(seed, arrivedBay.parkX, arrivedBay.parkZ);
          actor.z = arrivedBay.parkZ;
          actor.fwdX = arrivedBay.parkFwdX;
          actor.fwdZ = arrivedBay.parkFwdZ;
          actor.yaw = Math.atan2(arrivedBay.parkFwdX, arrivedBay.parkFwdZ);
          actor.signedSpeed = 0;
          actor.smoothCurvature = 0;
          actor.smoothLatAccel = 0;
          actor.lateralOffset = 0;
          actor.lateralVel = 0;
          actor.lateralYawOffset = 0;
          actor.hasMoved = true;
          actor.completedTrips++;
          actor.bumpOffsetX = 0;
          actor.bumpOffsetZ = 0;
          actor.bumpVelX = 0;
          actor.bumpVelZ = 0;
          actor.bumpYawOffset = 0;
          actor.bumpYawVel = 0;
          actor.bumpRecoverStage = 'none';
          actor.bumpRecoverTimer = 0;
          actor.bumpRecoverBackupDist = 0;
          actor.bumpRecoverTargetBackup = 0;
          actor.bumpRecoverSteerTarget = 0;
          actor.bumpRecoverRetries = 0;
          // STRICTLY >= 120 seconds (2 minutes) yard dwell after every completed move!
          const dwellDur = TRUCK_MIN_YARD_DWELL_SEC + rng() * 60.0;
          actor.dwellRemaining = dwellDur;
          actor.lastDwellDuration = dwellDur;
          actor.haltReboundTimer = 0.55;
          continue;
        }
      }

      const postSegs =
        actor.phase === 'LEAVING_YARD'
          ? actor.leaveSegments
          : actor.phase === 'DRIVING_ROAD'
            ? actor.roadSegments
            : actor.enterSegments;
      if (poseManagedByRecovery) {
        sampleTruckPath(postSegs, actor.pathS, _sampleScratch);
        actor.y = computeTruckGroundY(actor.x, actor.z, _sampleScratch.y);
      } else {
        // Update world pose from current phase path
        sampleTruckPath(postSegs, actor.pathS, _sampleScratch);
        const latShiftX = -_sampleScratch.fwdZ * actor.lateralOffset;
        const latShiftZ = _sampleScratch.fwdX * actor.lateralOffset;
        let nextX = _sampleScratch.x + latShiftX + actor.bumpOffsetX;
        let nextZ = _sampleScratch.z + latShiftZ + actor.bumpOffsetZ;
        if (
          actor.phase === 'DRIVING_ROAD' &&
          Math.abs(actor.bumpOffsetX) + Math.abs(actor.bumpOffsetZ) > 0.01 &&
          Math.abs(_sampleScratch.curvature) < 0.02
        ) {
          clampTruckToRoadCorridor(nextX, nextZ, _sampleScratch, actor.phase, 4.6, _roadClampScratch);
          nextX = _roadClampScratch.x;
          nextZ = _roadClampScratch.z;
        }
        actor.x = nextX;
        actor.y = computeTruckGroundY(nextX, nextZ, _sampleScratch.y);
        actor.z = nextZ;
        const baseYaw = Math.atan2(_sampleScratch.fwdX, _sampleScratch.fwdZ);
        const targetYaw = baseYaw + actor.lateralYawOffset + actor.bumpYawOffset;
        const yawDiff = wrapAngleRad(targetYaw - actor.yaw);
        actor.yaw = wrapAngleRad(actor.yaw + yawDiff * (1 - Math.exp(-11.5 * dt)));
        actor.fwdX = Math.sin(actor.yaw);
        actor.fwdZ = Math.cos(actor.yaw);
        const targetSteer = THREE.MathUtils.clamp(
          Math.atan(TRUCK_WHEELBASE * actor.smoothCurvature) * (isRevPhase ? -1 : 1) +
            actor.lateralYawOffset * 0.4,
          -TRUCK_MAX_STEER_RAD,
          TRUCK_MAX_STEER_RAD
        );
        actor.steerAngle = slewSteerAngle(actor.steerAngle, targetSteer, 1.85, dt);
      }
    }
  }

  function update(
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    externalObstacles: readonly TrafficVehicleObstacle[],
    options?: { hideForHotel?: boolean }
  ): DrivingTruckAudioStatus {
    stepPhysics(delta, elapsed, playerPos, externalObstacles);

    const hideForHotel = Boolean(options?.hideForHotel);
    lastHideForHotel = hideForHotel;
    const status: DrivingTruckAudioStatus = {
      nearestDist: 9999,
      engineIntensity: 0,
      engineRpm: 0,
      engineLurch: 0,
      enginePan: 0,
      brakeSqueal: 0,
      brakePan: 0,
    };

    _rightVec.set(Math.cos(playerYaw), 0, -Math.sin(playerYaw));
    let bestEngineScore = 0;
    let bestBrakeScore = 0;

    for (let i = 0; i < actors.length; i++) {
      const actor = actors[i];
      const slot = visualSlots[i];

      const dx = actor.x - playerPos.x;
      const dy = actor.y + 1.2 - playerPos.y;
      const dz = actor.z - playerPos.z;
      const dist = Math.hypot(dx, dy * 1.4, dz);

      if (dist < status.nearestDist) {
        status.nearestDist = dist;
      }

      if (!hideForHotel && dist < 85.0) {
        const prox = THREE.MathUtils.clamp(1 - dist / 85.0, 0, 1);
        const movingFactor =
          actor.phase === 'PARKED_IN_YARD'
            ? 0.08
            : THREE.MathUtils.clamp(0.28 + Math.abs(actor.signedSpeed) / 9.0, 0.25, 1.0);
        const engScore = prox * prox * movingFactor;
        const pan = THREE.MathUtils.clamp(
          (dx * _rightVec.x + dz * _rightVec.z) / Math.max(1.0, dist),
          -1,
          1
        );
        if (engScore > bestEngineScore) {
          bestEngineScore = engScore;
          status.engineIntensity = engScore;
          status.engineRpm = actor.engineRpm;
          status.engineLurch = actor.engineLurch;
          status.enginePan = pan;
        }
        const brkScore = prox * actor.brakeSqueal;
        if (brkScore > bestBrakeScore) {
          bestBrakeScore = brkScore;
          status.brakeSqueal = THREE.MathUtils.clamp(brkScore * 1.15, 0, 1);
          status.brakePan = pan;
        }
      }

      _sphereScratch.center.set(actor.x, actor.y + 1.5, actor.z);
      _sphereScratch.radius = 5.4;
      let inRangeAndFrustum =
        !hideForHotel &&
        dist < 220 &&
        (dist < 56 || frustum.intersectsSphere(_sphereScratch));
      if (!inRangeAndFrustum && !hideForHotel && dist < 95) {
        _sphereScratch.center.set(
          actor.x + actor.fwdX * 16.0,
          actor.y + 0.8,
          actor.z + actor.fwdZ * 16.0
        );
        _sphereScratch.radius = 16.5;
        inRangeAndFrustum = frustum.intersectsSphere(_sphereScratch);
      }

      slot.visible = inRangeAndFrustum;
      slot.root.visible = inRangeAndFrustum;
      if (!inRangeAndFrustum) continue;

      slot.root.position.set(actor.x, actor.y, actor.z);
      slot.root.rotation.y = actor.yaw;
      slot.root.rotation.x = 0;

      slot.bodyPivot.position.set(actor.cabLatJiggle, BODY_PIVOT_Y + actor.cabBounceY, 0);
      slot.bodyPivot.rotation.set(actor.cabPitchRad, 0, actor.cabRollRad);

      slot.steerFL.rotation.y = actor.steerAngle;
      slot.steerFR.rotation.y = actor.steerAngle;
      slot.wheelFL.rotation.x = actor.wheelRotFront;
      slot.wheelFR.rotation.x = actor.wheelRotFront;
      slot.wheelRL.rotation.x = actor.wheelRotRear;
      slot.wheelRR.rotation.x = actor.wheelRotRear;

      const brakeMat = actor.isBraking ? brakeOnMat : brakeIdleMat;
      for (let b = 0; b < slot.brakeLampMeshes.length; b++) {
        slot.brakeLampMeshes[b].material = brakeMat;
      }

      for (let m = 0; m < slot.bodyVariantMeshes.length; m++) {
        const entry = slot.bodyVariantMeshes[m];
        entry.mesh.visible =
          entry.variant === actor.variantIdx && entry.withCargo === actor.withCargo;
      }

      if (slot.isVan && slot.rearDoorL && slot.rearDoorR) {
        for (let m = 0; m < slot.doorLVariantMeshes.length; m++) {
          const entry = slot.doorLVariantMeshes[m];
          entry.mesh.visible = entry.variant === actor.variantIdx;
        }
        for (let m = 0; m < slot.doorRVariantMeshes.length; m++) {
          const entry = slot.doorRVariantMeshes[m];
          entry.mesh.visible = entry.variant === actor.variantIdx;
        }
        slot.rearDoorL.rotation.y = -actor.rearDoorOpen * 1.55;
        slot.rearDoorR.rotation.y = actor.rearDoorOpen * 1.55;
      }

      slot.root.updateMatrixWorld(true);
      slot.bodyMatrixWorld.copy(slot.bodyPivot.matrixWorld);
    }

    return status;
  }

  function getHeadlights(out: ConeLightData[]): void {
    out.length = 0;
    for (let i = 0; i < actors.length; i++) {
      const slot = visualSlots[i];
      if (!slot.visible) continue;
      const actor = actors[i];
      const m = slot.bodyMatrixWorld.elements;
      const hl = headlightPool[i];
      const ly = (actor.isVan ? VAN_HEADLIGHT_Y : 1.08 * TS) - BODY_PIVOT_Y;
      const lz = actor.isVan ? VAN_HEADLIGHT_Z + 0.04 : 2.58 * TS;
      hl.origin.set(
        m[4] * ly + m[8] * lz + m[12],
        m[5] * ly + m[9] * lz + m[13],
        m[6] * ly + m[10] * lz + m[14]
      );
      hl.direction
        .set(m[8] - m[4] * 0.065, m[9] - m[5] * 0.065, m[10] - m[6] * 0.065)
        .normalize();
      hl.intensity = actor.phase === 'PARKED_IN_YARD' ? 1.15 : 2.1;
      out.push(hl);
    }
  }

  const obstaclePool: TrafficVehicleObstacle[] = [];
  for (let i = 0; i < TRUCK_POOL_SIZE; i++) {
    obstaclePool.push({
      id: `trk_${i}`,
      kind: 'truck',
      x: 0,
      z: 0,
      fwdX: 0,
      fwdZ: 1,
      halfLen: TRUCK_HALF_LEN,
      halfWidth: TRUCK_HALF_WIDTH,
      speedMps: 0,
      priority: 2,
    });
  }

  function getActiveVehicleObstacles(out: TrafficVehicleObstacle[]): void {
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const obs = obstaclePool[i];
      obs.id = `trk_${a.id}`;
      obs.x = a.x;
      obs.z = a.z;
      obs.fwdX = a.fwdX;
      obs.fwdZ = a.fwdZ;
      obs.halfLen = TRUCK_HALF_LEN;
      obs.halfWidth = TRUCK_HALF_WIDTH;
      obs.speedMps = Math.abs(a.signedSpeed);
      obs.priority = 2;
      out.push(obs);
    }
  }

  const formatTruckDestLabel = (a: TruckActorState): string => {
    const bay = a.destBay ?? a.originBay;
    if (bay.kind === 'dock_yard') return `Harbor Dock Yard (Pier ${54 + bay.bx})`;
    if (bay.kind === 'farm_yard') return `Country Farm Yard (${bay.bx}, ${bay.bz})`;
    if (bay.id.startsWith('vstore:')) return `Village General Store (${bay.bx}, ${bay.bz})`;
    return `Storefront Alley (${bay.bx}, ${bay.bz})`;
  };

  function findNearestTruck(
    px: number,
    pz: number,
    maxDist: number
  ): { truckId: number; distance: number } | null {
    let best: { truckId: number; distance: number } | null = null;
    let bestD2 = maxDist * maxDist;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const dx = px - a.x;
      const dz = pz - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= bestD2) continue;
      bestD2 = d2;
      best = { truckId: a.id, distance: Math.sqrt(d2) };
    }
    return best;
  }

  function findBoardableTruckBedNear(
    px: number,
    pz: number,
    footY: number
  ): TruckBoardCandidate | null {
    if (footY < -0.5 || footY > 3.2) return null;
    let best: TruckBoardCandidate | null = null;
    let bestDist = Infinity;

    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const speedAbs = Math.abs(a.signedSpeed);
      // Allow climbing aboard stopped or moderately slow trucks (<= 4.5 m/s)
      if (speedAbs > 4.5) continue;
      if (Math.abs(footY - a.y) > 1.8) continue;

      const dx = px - a.x;
      const dz = pz - a.z;
      if (dx * dx + dz * dz > 6.4 * 6.4) continue;

      const sideX = -a.fwdZ;
      const sideZ = a.fwdX;
      const relAlong = dx * a.fwdX + dz * a.fwdZ;
      const relLat = dx * sideX + dz * sideZ;

      // Distance from the open rear flatbed zone [TRUCK_BED_MIN_ALONG..TRUCK_BED_MAX_ALONG] x [-TRUCK_BED_HALF_LAT..+TRUCK_BED_HALF_LAT]
      const clampedAlong = THREE.MathUtils.clamp(
        relAlong,
        TRUCK_BED_MIN_ALONG,
        TRUCK_BED_MAX_ALONG
      );
      const clampedLat = THREE.MathUtils.clamp(
        relLat,
        -TRUCK_BED_HALF_LAT,
        TRUCK_BED_HALF_LAT
      );
      const dBed = Math.hypot(relAlong - clampedAlong, relLat - clampedLat);

      // Must be near the rear bed or tailgate (not standing directly at the front bumper!)
      if (relAlong > 0.25 || dBed > 2.35) continue;

      const autoStepIn =
        speedAbs < 1.8 &&
        relAlong <= -2.75 &&
        relAlong >= -3.95 &&
        Math.abs(relLat) <= 1.05 &&
        footY >= a.y - 0.25;

      if (dBed < bestDist) {
        bestDist = dBed;
        best = {
          truckId: a.id,
          isVan: a.isVan,
          relAlong: THREE.MathUtils.clamp(
            relAlong,
            TRUCK_BED_MIN_ALONG + 0.12,
            TRUCK_BED_MAX_ALONG - 0.12
          ),
          relLat: THREE.MathUtils.clamp(
            relLat,
            -TRUCK_BED_HALF_LAT + 0.12,
            TRUCK_BED_HALF_LAT - 0.12
          ),
          distance: dBed,
          autoStepIn,
          speedMps: speedAbs,
          destLabel: formatTruckDestLabel(a),
        };
      }
    }
    return best;
  }

  function getTruckRiderStateById(
    truckId: number,
    out?: TruckRiderState
  ): TruckRiderState | null {
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (a.id !== truckId) continue;
      const target: TruckRiderState = out ?? {
        truckId: a.id,
        isVan: a.isVan,
        x: 0,
        y: 0,
        z: 0,
        fwdX: 0,
        fwdZ: 1,
        yaw: 0,
        bedFloorY: 0,
        cabPitchRad: 0,
        cabRollRad: 0,
        cabBounceY: 0,
        signedSpeed: 0,
        phase: a.phase,
        destLabel: '',
      };
      target.truckId = a.id;
      target.isVan = a.isVan;
      target.x = a.x;
      target.y = a.y;
      target.z = a.z;
      target.fwdX = a.fwdX;
      target.fwdZ = a.fwdZ;
      target.yaw = a.yaw;
      target.bedFloorY =
        a.y + (a.isVan ? VAN_CARGO_FLOOR_Y : TRUCK_BED_FLOOR_Y) + a.cabBounceY;
      target.cabPitchRad = a.cabPitchRad;
      target.cabRollRad = a.cabRollRad;
      target.cabBounceY = a.cabBounceY;
      target.signedSpeed = a.signedSpeed;
      target.phase = a.phase;
      target.destLabel = formatTruckDestLabel(a);
      return target;
    }
    return null;
  }

  const _tiltYawQ = new THREE.Quaternion();
  const _tiltYawInvQ = new THREE.Quaternion();
  const _tiltBodyQ = new THREE.Quaternion();
  const _tiltEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const _tiltYAxis = new THREE.Vector3(0, 1, 0);

  function computeTruckBedEyeWorld(
    truckId: number,
    relAlong: number,
    relLat: number,
    out: THREE.Vector3
  ): boolean {
    for (let i = 0; i < actors.length; i++) {
      if (actors[i].id !== truckId) continue;
      const actor = actors[i];
      const slot = visualSlots[i];
      slot.root.position.set(actor.x, actor.y, actor.z);
      slot.root.rotation.y = actor.yaw;
      slot.root.rotation.x = 0;
      slot.bodyPivot.position.set(actor.cabLatJiggle, BODY_PIVOT_Y + actor.cabBounceY, 0);
      slot.bodyPivot.rotation.set(actor.cabPitchRad, 0, actor.cabRollRad);
      slot.root.updateMatrixWorld(true);
      const localEyeY = actor.isVan
        ? VAN_CARGO_FLOOR_Y + VAN_RIDER_EYE_OFFSET_Y - BODY_PIVOT_Y
        : TRUCK_BED_FLOOR_Y + 1.72 - BODY_PIVOT_Y;
      out.set(-relLat, localEyeY, relAlong);
      slot.bodyPivot.localToWorld(out);
      return true;
    }
    return false;
  }

  function triggerRearDoorOpen(truckId: number, durationSec = 1.4): void {
    for (let i = 0; i < actors.length; i++) {
      if (actors[i].id !== truckId) continue;
      if (actors[i].isVan) {
        actors[i].rearDoorHoldTimer = Math.max(actors[i].rearDoorHoldTimer, durationSec);
      }
      return;
    }
  }

  function getTruckBodyTiltQuaternion(
    truckId: number,
    out: THREE.Quaternion
  ): boolean {
    for (let i = 0; i < actors.length; i++) {
      if (actors[i].id !== truckId) continue;
      const actor = actors[i];
      _tiltYawQ.setFromAxisAngle(_tiltYAxis, actor.yaw);
      _tiltYawInvQ.copy(_tiltYawQ).invert();
      _tiltEuler.set(actor.cabPitchRad, 0, actor.cabRollRad, 'XYZ');
      _tiltBodyQ.setFromEuler(_tiltEuler);
      out.copy(_tiltYawQ).multiply(_tiltBodyQ).multiply(_tiltYawInvQ);
      return true;
    }
    return false;
  }

  function resolvePlayerCollision(
    x: number,
    z: number,
    radius: number,
    footY: number,
    preferSide?: -1 | 1,
    excludeTruckId?: number
  ): TruckCollisionResult {
    if (footY < -0.45 || footY > 3.6) {
      return { x, z, hit: false, shoved: false, impulseX: 0, impulseZ: 0, shoveSide: 0 };
    }
    let rx = x;
    let rz = z;
    let hit = false;
    let shoved = false;
    let impulseX = 0;
    let impulseZ = 0;
    let shoveSide: -1 | 0 | 1 = 0;

    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (excludeTruckId !== undefined && a.id === excludeTruckId) continue;
      if (!visualSlots[i].visible && Math.hypot(rx - a.x, rz - a.z) > 12.0) continue;
      if (footY < a.y - 0.45 || footY > a.y + 3.0) continue;

      const dx = rx - a.x;
      const dz = rz - a.z;
      if (dx * dx + dz * dz > 6.2 * 6.2) continue;

      const sideX = -a.fwdZ;
      const sideZ = a.fwdX;
      const relAlong = dx * a.fwdX + dz * a.fwdZ;
      const relLat = dx * sideX + dz * sideZ;

      const halfAlong = TRUCK_HALF_LEN + radius;
      const halfLat = TRUCK_HALF_WIDTH + radius;

      if (Math.abs(relAlong) < halfAlong && Math.abs(relLat) < halfLat) {
        hit = true;
        const penAlong = halfAlong - Math.abs(relAlong);
        const penLat = halfLat - Math.abs(relLat);
        const speedAbs = Math.abs(a.signedSpeed);
        const moving = speedAbs > 0.35;
        const motionSign = a.signedSpeed >= 0 ? 1 : -1;
        const signedAlongMotion = relAlong * motionSign;
        const inFrontOfMotion =
          signedAlongMotion > 0 &&
          (penAlong < penLat || signedAlongMotion > TRUCK_HALF_LEN - 1.1);

        if (moving && inFrontOfMotion) {
          const sSide: -1 | 1 = preferSide ?? (relLat >= -0.05 ? 1 : -1);
          const distToSideEdge = halfLat - sSide * relLat;
          const latStep = Math.max(
            0.55,
            Math.min(distToSideEdge + 0.12, penAlong * 2.1 + speedAbs * 0.06)
          );
          rx += sideX * sSide * latStep;
          rz += sideZ * sSide * latStep;
          if (latStep < distToSideEdge - 1e-4) {
            rx += a.fwdX * motionSign * penAlong;
            rz += a.fwdZ * motionSign * penAlong;
          }
          const latShoveSpeed = THREE.MathUtils.clamp(7.2 + speedAbs * 0.65, 7.8, 13.5);
          const fwdGlance = speedAbs * 0.22;
          impulseX = sideX * sSide * latShoveSpeed + a.fwdX * motionSign * fwdGlance;
          impulseZ = sideZ * sSide * latShoveSpeed + a.fwdZ * motionSign * fwdGlance;
          shoved = true;
          shoveSide = sSide;
        } else if (penLat <= penAlong) {
          const pushSide: -1 | 1 = relLat >= 0 ? 1 : -1;
          rx += sideX * pushSide * penLat;
          rz += sideZ * pushSide * penLat;
          if (moving && !shoved) {
            impulseX = sideX * pushSide * 3.4;
            impulseZ = sideZ * pushSide * 3.4;
            shoved = true;
            shoveSide = pushSide;
          }
        } else {
          const pushAlong = (relAlong >= 0 ? 1 : -1) * penAlong;
          rx += a.fwdX * pushAlong;
          rz += a.fwdZ * pushAlong;
        }
      }
    }

    return { x: rx, z: rz, hit, shoved, impulseX, impulseZ, shoveSide };
  }

  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    if (lastHideForHotel) return ptr;
    const detailDistSq = 54 * 54;
    for (let i = 0; i < actors.length; i++) {
      if (cone.id === headlightPool[i].id) continue;
      const a = actors[i];
      if (!sphereIntersectsCone(a.x, a.y + 1.5, a.z, 4.4, cone)) continue;

      const slot = visualSlots[i];
      const occs = a.isVan ? vanNearOccluders : nearOccluders;
      const maxF = a.isVan ? vanNearMaxFloats : nearMaxFloats;
      const dx = a.x - cone.origin.x;
      const dz = a.z - cone.origin.z;
      if (dx * dx + dz * dz <= detailDistSq) {
        const buf = getBuffer(ptr + maxF);
        let bodyMat: THREE.Matrix4;
        if (slot.visible) {
          bodyMat = slot.bodyMatrixWorld;
        } else {
          _occFarPos.set(a.x, a.y + BODY_PIVOT_Y + a.cabBounceY, a.z);
          _occFarQuat.setFromAxisAngle(_occUp, a.yaw);
          _occBodyMat.compose(_occFarPos, _occFarQuat, _occBodyScale);
          bodyMat = _occBodyMat;
        }
        for (let k = 0; k < occs.length; k++) {
          const rec = occs[k];
          _occWorldMat.multiplyMatrices(bodyMat, rec.matrix);
          ptr = extrudePerspectiveIntoBuffer(
            rec.template,
            _occWorldMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
        if (a.isVan && slot.visible && slot.rearDoorL && slot.rearDoorR) {
          _occWorldMat.multiplyMatrices(slot.rearDoorL.matrixWorld, vanDoorOccLocalMatL);
          ptr = extrudePerspectiveIntoBuffer(
            UNIT_BOX_OCCLUDER,
            _occWorldMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
          _occWorldMat.multiplyMatrices(slot.rearDoorR.matrixWorld, vanDoorOccLocalMatR);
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
      } else {
        const buf = getBuffer(ptr + farHullOccluder.maxOutputTriangles * 9);
        _occFarPos.set(a.x, a.y + 1.4, a.z);
        _occFarQuat.setFromAxisAngle(_occUp, a.yaw);
        _occFarMat.compose(_occFarPos, _occFarQuat, _occFarScale);
        ptr = extrudePerspectiveIntoBuffer(
          farHullOccluder,
          _occFarMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );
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
    if (lastHideForHotel) return ptr;
    const detailDistSq = 72 * 72;
    const maxDistSq = 128 * 128;
    for (let i = 0; i < actors.length; i++) {
      const slot = visualSlots[i];
      if (!slot.visible) continue;
      const a = actors[i];
      const dx = a.x - cameraPos.x;
      const dz = a.z - cameraPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > maxDistSq) continue;

      if (dSq <= detailDistSq) {
        const occs = a.isVan ? vanNearOccluders : nearOccluders;
        const maxF = a.isVan ? vanNearMaxFloats : nearMaxFloats;
        const buf = getBuffer(ptr + maxF);
        for (let k = 0; k < occs.length; k++) {
          const rec = occs[k];
          _occWorldMat.multiplyMatrices(slot.bodyMatrixWorld, rec.matrix);
          ptr = extrudeTemplateIntoBuffer(
            rec.template,
            _occWorldMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
        if (a.isVan && slot.rearDoorL && slot.rearDoorR) {
          _occWorldMat.multiplyMatrices(slot.rearDoorL.matrixWorld, vanDoorOccLocalMatL);
          ptr = extrudeTemplateIntoBuffer(
            UNIT_BOX_OCCLUDER,
            _occWorldMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
          _occWorldMat.multiplyMatrices(slot.rearDoorR.matrixWorld, vanDoorOccLocalMatR);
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
      } else {
        const buf = getBuffer(ptr + farHullOccluder.maxOutputTriangles * 9);
        _occFarPos.set(a.x, a.y + 1.4, a.z);
        _occFarQuat.setFromAxisAngle(_occUp, a.yaw);
        _occFarMat.compose(_occFarPos, _occFarQuat, _occFarScale);
        ptr = extrudeTemplateIntoBuffer(
          farHullOccluder,
          _occFarMat,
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

  function getDebugSnapshots(): DrivingTruckDebugSnapshot[] {
    return actors.map((a) => ({
      id: a.id,
      isVan: a.isVan,
      phase: a.phase,
      originBayId: a.originBay.id,
      destBayId: a.destBay ? a.destBay.id : '',
      x: a.x,
      y: a.y,
      z: a.z,
      yaw: a.yaw,
      signedSpeed: a.signedSpeed,
      gear: a.gear,
      shifting: a.shifting,
      cabPitchRad: a.cabPitchRad,
      cabRollRad: a.cabRollRad,
      cabBounceY: a.cabBounceY,
      brakeSqueal: a.brakeSqueal,
      yielding: a.yielding,
      yieldJerkPulse: a.yieldJerkPulse,
      bumpCount: a.bumpCount,
      dwellRemaining: a.dwellRemaining,
      hasMoved: a.hasMoved,
      completedTrips: a.completedTrips,
      turnIntervals: [...a.turnIntervals],
      lastDwellDuration: a.lastDwellDuration,
    }));
  }

  return {
    group: rootGroup,
    update,
    getHeadlights,
    getActiveVehicleObstacles,
    findBoardableTruckBedNear,
    findNearestTruck,
    getTruckRiderStateById,
    computeTruckBedEyeWorld,
    getTruckBodyTiltQuaternion,
    triggerRearDoorOpen,
    resolvePlayerCollision,
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    getDebugSnapshots,
    dispose: () => {
      for (let i = 0; i < sharedGeos.length; i++) sharedGeos[i].dispose();
      for (let i = 0; i < sharedMats.length; i++) sharedMats[i].dispose();
    },
  };
}
