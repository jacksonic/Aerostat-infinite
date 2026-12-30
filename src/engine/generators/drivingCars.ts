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
  HotelCarBay,
  TRUCK_LANE_OFFSET,
  getCarParkingBaysInRange,
  getMonorailStreetFootingObstacles,
  isTruckEWRoadOpen,
  isTruckNSRoadOpen,
} from './truckYards';
import {
  evalWestRailCrossingVehicleCap,
  evalWestRailRoadCrossingY,
  evalWestRailTrainCollision,
} from './westRailNetwork';
import {
  CAR_COLOR_RIM_DARK,
  CAR_VARIANT_COUNT,
  bakeVintageCarGroup,
  buildMergedCarWheelGeometry,
  populateVintageCarBody,
  populateVintageCarRearDoor,
} from './vintageCar';
import {
  BumpRecoverStage,
  CLOTHOID_LEN_PER_OFFSET,
  CLOTHOID_PEAK_CURV_TIMES_OFFSET,
  ClothoidTurnSample,
  computeBackupRecoverySteer,
  computeClothoidTurnSpeedLimit,
  computePurePursuitSteer,
  evalC2SwerveBump,
  evalQuinticSCurve,
  projectPointOntoPathWindow,
  sampleClothoidQuarterTurn,
  slewSteerAngle,
  stepAckermannPose,
  wrapAngleRad,
} from './vehicleKinematics';

export const CAR_MIN_HOTEL_DWELL_SEC = 30;
export const CAR_HALF_LEN = 2.3;
export const CAR_HALF_WIDTH = 0.96;
export const CAR_WHEELBASE = 2.8; // Front z=+1.42, Rear z=-1.38
export const CAR_REAR_SEAT_EYE_Y = 1.44;
export const CAR_REAR_SEAT_ALONG = -0.56;
export const CAR_REAR_SEAT_LAT = 0.34;
export const CAR_POOL_SIZE = 20;
const CAR_MAX_TURN_LAT_ACCEL = 2.15; // m/s^2 (~0.22g realistic city cornering)
const CAR_MAX_STEER_RAD = 0.56; // ~32 deg front-wheel lock

export type DrivingCarPhase =
  | 'PARKED_AT_HOTEL'
  | 'LEAVING_HOTEL'
  | 'DRIVING_ROAD'
  | 'ENTERING_HOTEL';

export type CarEvadeStage = 'none' | 'backup' | 'steer_around';

export interface DrivingCarAudioStatus {
  nearestDist: number;
  engineIntensity: number;
  engineRpm: number;
  enginePan: number;
  brakeSqueal: number;
  brakePan: number;
}

export interface CarCollisionResult {
  x: number;
  z: number;
  hit: boolean;
  shoved: boolean;
  impulseX: number;
  impulseZ: number;
  shoveSide: -1 | 0 | 1;
}

export interface CarBoardCandidate {
  carId: number;
  seatSide: -1 | 1;
  distance: number;
  speedMps: number;
  vehicleLabel: string;
  destHotelName: string;
}

export interface CarRiderState {
  carId: number;
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  yaw: number;
  bodyPitchRad: number;
  bodyRollRad: number;
  bodyBounceY: number;
  signedSpeed: number;
  phase: DrivingCarPhase;
  vehicleLabel: string;
  originHotelName: string;
  destHotelName: string;
}

export interface DrivingCarDebugSnapshot {
  id: number;
  isTaxi: boolean;
  phase: DrivingCarPhase;
  originBayId: string;
  destBayId: string;
  originBayKind: 'hotel' | 'brownstone' | 'country_house';
  destBayKind: 'hotel' | 'brownstone' | 'country_house' | '';
  originHotelName: string;
  destHotelName: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  signedSpeed: number;
  gear: number;
  bodyPitchRad: number;
  bodyRollRad: number;
  bodyBounceY: number;
  brakeSqueal: number;
  yielding: boolean;
  yieldJerkPulse: number;
  evadeStage: CarEvadeStage;
  evadeCount: number;
  bumpCount: number;
  dwellRemaining: number;
  hasMoved: boolean;
  completedTrips: number;
  turnIntervals: number[];
  lastDwellDuration: number;
}

export interface DrivingCarSystem {
  group: THREE.Group;
  update: (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    externalObstacles: readonly TrafficVehicleObstacle[],
    options?: { hideForHotel?: boolean }
  ) => DrivingCarAudioStatus;
  getHeadlights: (out: ConeLightData[]) => void;
  getActiveVehicleObstacles: (out: TrafficVehicleObstacle[]) => void;
  findBoardableCarNear: (
    px: number,
    pz: number,
    footY: number
  ) => CarBoardCandidate | null;
  /** Nearest active car regardless of speed or door proximity (for the HUD ride button). */
  findNearestCar: (
    px: number,
    pz: number,
    maxDist: number
  ) => { carId: number; distance: number; seatSide: -1 | 1 } | null;
  getCarRiderStateById: (
    carId: number,
    out?: CarRiderState
  ) => CarRiderState | null;
  computeCarSeatEyeWorld: (
    carId: number,
    relLat: number,
    out: THREE.Vector3
  ) => boolean;
  getCarBodyTiltQuaternion: (
    carId: number,
    out: THREE.Quaternion
  ) => boolean;
  triggerRearDoorOpen: (carId: number, side: -1 | 1, durationSec?: number) => void;
  resolvePlayerCollision: (
    x: number,
    z: number,
    radius: number,
    footY: number,
    preferSide?: -1 | 1,
    excludeCarId?: number
  ) => CarCollisionResult;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  getDebugSnapshots: () => DrivingCarDebugSnapshot[];
  dispose: () => void;
}

interface CarPathSwerve {
  peak: number;
  centerS: number;
  leadLen: number;
  trailLen: number;
}

interface CarPathSegment {
  type: 'line' | 'arc' | 's_curve';
  sStart: number;
  sEnd: number;
  len: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y0?: number;
  y1?: number;
  tx: number;
  tz: number;
  /** For s_curve: right-side unit normal and signed lateral shift from start to end */
  nx: number;
  nz: number;
  latShift: number;
  /** For arc: circle center, radius, angles, curvature */
  cx: number;
  cz: number;
  radius: number;
  startAngle: number;
  sweepAngle: number;
  curvature: number;
  speedLimit: number;
  swerves?: CarPathSwerve[];
}

interface CarPathSample {
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  curvature: number;
  speedLimit: number;
}

interface PlannedCarRoute {
  destBay: HotelCarBay;
  leaveSegments: CarPathSegment[];
  leaveTotalLen: number;
  roadSegments: CarPathSegment[];
  roadTotalLen: number;
  enterSegments: CarPathSegment[];
  enterTotalLen: number;
  turnIntervals: number[];
}

interface CarActorState {
  id: number;
  isTaxi: boolean;
  variantIdx: number;
  phase: DrivingCarPhase;
  originBay: HotelCarBay;
  destBay: HotelCarBay | null;
  leaveSegments: CarPathSegment[];
  leaveTotalLen: number;
  roadSegments: CarPathSegment[];
  roadTotalLen: number;
  enterSegments: CarPathSegment[];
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
  wheelRot: number;
  signedSpeed: number;
  curAccel: number;
  smoothCurvature: number;
  smoothLatAccel: number;
  smoothYieldCap: number;
  gear: 1 | 2 | 3;
  shiftEngageTimer: number;
  haltReboundTimer: number;
  wasMovingLastStep: boolean;
  brakePhase: number;
  enginePhase: number;
  yieldPhase: number;
  yielding: boolean;
  yieldBlockedTimer: number;
  yieldJerkPulse: number;
  lateralOffset: number;
  bodyPitchRad: number;
  bodyRollRad: number;
  bodyBounceY: number;
  bodyLatJiggle: number;
  swayPhase: number;
  roadJigglePhase: number;
  evadeStage: CarEvadeStage;
  evadeTimer: number;
  evadeDir: -1 | 1;
  evadeLatOffset: number;
  evadeLatVel: number;
  evadeLatTarget: number;
  evadeYawOffset: number;
  evadeCooldown: number;
  evadeCount: number;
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
  brakeSqueal: number;
  isBraking: boolean;
  dwellRemaining: number;
  lastDwellDuration: number;
  hasMoved: boolean;
  completedTrips: number;
  doorOpenL: number;
  doorOpenR: number;
  doorHoldTimerL: number;
  doorHoldTimerR: number;
}

interface CarVisualSlot {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  rearDoorL: THREE.Group;
  rearDoorR: THREE.Group;
  steerFL: THREE.Group;
  steerFR: THREE.Group;
  wheelFL: THREE.Group;
  wheelFR: THREE.Group;
  wheelRL: THREE.Group;
  wheelRR: THREE.Group;
  brakeLampL: THREE.Mesh;
  brakeLampR: THREE.Mesh;
  bodyVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }>;
  doorLVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }>;
  doorRVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }>;
  bodyMatrixWorld: THREE.Matrix4;
  visible: boolean;
}

// 4-Connected cardinals in XZ plane
const DIRS: ReadonlyArray<{ dx: number; dz: number; rx: number; rz: number }> = [
  { dx: 1, dz: 0, rx: 0, rz: 1 }, // 0: +X East (right = +Z)
  { dx: -1, dz: 0, rx: 0, rz: -1 }, // 1: -X West (right = -Z)
  { dx: 0, dz: 1, rx: -1, rz: 0 }, // 2: +Z South (right = -X)
  { dx: 0, dz: -1, rx: 1, rz: 0 }, // 3: -Z North (right = +X)
];

function appendLineSegment(
  segs: CarPathSegment[],
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  speedLimit: number,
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
    tx: dx / len,
    tz: dz / len,
    nx: 0,
    nz: 0,
    latShift: 0,
    cx: 0,
    cz: 0,
    radius: 0,
    startAngle: 0,
    sweepAngle: 0,
    curvature: 0,
    speedLimit,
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

function appendSCurveSegment(
  segs: CarPathSegment[],
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  fwdX: number,
  fwdZ: number,
  speedLimit: number,
  y0 = 0,
  y1 = 0
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const alongLen = dx * fwdX + dz * fwdZ;
  if (alongLen < 0.2) return;
  // Right normal of fwd: (rx, rz) = (-fwdZ, fwdX)
  const nx = -fwdZ;
  const nz = fwdX;
  const latShift = dx * nx + dz * nz;
  const approxLen = Math.hypot(alongLen, latShift * 1.15);
  const sStart = segs.length > 0 ? segs[segs.length - 1].sEnd : 0;
  segs.push({
    type: 's_curve',
    sStart,
    sEnd: sStart + approxLen,
    len: approxLen,
    x0,
    z0,
    x1,
    z1,
    y0,
    y1,
    tx: fwdX,
    tz: fwdZ,
    nx,
    nz,
    latShift,
    cx: alongLen, // store exact longitudinal span
    cz: 0,
    radius: 0,
    startAngle: 0,
    sweepAngle: 0,
    curvature: 0,
    speedLimit,
  });
}

const _carClothoidScratch: ClothoidTurnSample = {
  x: 0,
  z: 0,
  tx: 0,
  tz: 1,
  curvature: 0,
};
const _carSwerveScratch = { val: 0, dVal: 0, d2Val: 0 };
const _carSCurveScratch = { ease: 0, dEase: 0, d2Ease: 0 };

function appendQuarterArc(
  segs: CarPathSegment[],
  x0: number,
  z0: number,
  t0x: number,
  t0z: number,
  t1x: number,
  t1z: number,
  turnOffset: number,
  speedLimit: number
): void {
  const len = turnOffset * CLOTHOID_LEN_PER_OFFSET;
  const sStart = segs.length > 0 ? segs[segs.length - 1].sEnd : 0;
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
    tx: t0x,
    tz: t0z,
    // Store exit unit tangent (t1x, t1z) in nx/nz for G2 clothoid evaluation
    nx: t1x,
    nz: t1z,
    latShift: 0,
    cx: x0 + turnOffset * t1x,
    cz: z0 + turnOffset * t1z,
    radius: turnOffset,
    startAngle: 0,
    sweepAngle: cross >= 0 ? -Math.PI * 0.5 : Math.PI * 0.5,
    curvature: peakSignedCurvature,
    speedLimit,
  });
}

function sampleCarPath(
  segs: readonly CarPathSegment[],
  s: number,
  out: CarPathSample
): CarPathSample {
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
    let tx = seg.tx;
    let tz = seg.tz;
    let curv = 0;

    if (seg.swerves && seg.swerves.length > 0) {
      let totalOffset = 0;
      let totalSlope = 0;
      let totalCurv = 0;
      for (let i = 0; i < seg.swerves.length; i++) {
        const sw = seg.swerves[i];
        const ds = clampedS - sw.centerS;
        const halfW = ds < 0 ? sw.leadLen : sw.trailLen;
        if (Math.abs(ds) < halfW && halfW > 0.25) {
          evalC2SwerveBump(ds, halfW, _carSwerveScratch);
          totalOffset += sw.peak * _carSwerveScratch.val;
          totalSlope += sw.peak * _carSwerveScratch.dVal;
          totalCurv += sw.peak * _carSwerveScratch.d2Val;
        }
      }
      if (Math.abs(totalOffset) > 1e-5 || Math.abs(totalSlope) > 1e-5) {
        const leftX = seg.tz;
        const leftZ = -seg.tx;
        bx += leftX * totalOffset;
        bz += leftZ * totalOffset;
        const rawTx = seg.tx + leftX * totalSlope;
        const rawTz = seg.tz + leftZ * totalSlope;
        const inv = 1 / Math.hypot(rawTx, rawTz);
        tx = rawTx * inv;
        tz = rawTz * inv;
        curv = totalCurv * inv * inv * inv;
      }
    }

    out.x = bx;
    out.y = 0;
    out.z = bz;
    out.fwdX = tx;
    out.fwdZ = tz;
    out.curvature = curv;
    out.speedLimit = seg.speedLimit;
    return out;
  }

  if (seg.type === 's_curve') {
    const alongTotal = Math.max(0.5, seg.cx);
    const along = u * alongTotal;
    evalQuinticSCurve(u, _carSCurveScratch);
    const ease = _carSCurveScratch.ease;
    const lat = seg.latShift * ease;
    const dLatDAlong = (seg.latShift * _carSCurveScratch.dEase) / alongTotal;
    const d2Lat = (seg.latShift * _carSCurveScratch.d2Ease) / (alongTotal * alongTotal);
    out.x = seg.x0 + seg.tx * along + seg.nx * lat;
    out.y = THREE.MathUtils.lerp(seg.y0 ?? 0, seg.y1 ?? 0, ease);
    out.z = seg.z0 + seg.tz * along + seg.nz * lat;
    const rawTx = seg.tx + seg.nx * dLatDAlong;
    const rawTz = seg.tz + seg.nz * dLatDAlong;
    const inv = 1 / Math.hypot(rawTx, rawTz);
    out.fwdX = rawTx * inv;
    out.fwdZ = rawTz * inv;
    // Right shift (nx, nz) turning clockwise -> negative curvature (right steer)
    out.curvature = -d2Lat * inv * inv * inv;
    out.speedLimit = seg.speedLimit;
    return out;
  }

  sampleClothoidQuarterTurn(
    seg.x0,
    seg.z0,
    seg.tx,
    seg.tz,
    seg.nx,
    seg.nz,
    seg.radius,
    seg.curvature,
    u,
    _carClothoidScratch
  );
  out.x = _carClothoidScratch.x;
  out.y = 0;
  out.z = _carClothoidScratch.z;
  out.fwdX = _carClothoidScratch.tx;
  out.fwdZ = _carClothoidScratch.tz;
  out.curvature = _carClothoidScratch.curvature;
  out.speedLimit = seg.speedLimit;
  return out;
}

interface YieldDecision {
  mustYield: boolean;
  targetMaxSpeed: number;
  desiredLateralShift: number;
  urgentStop: boolean;
  blockerRelLat: number;
  blockerKind: TrafficVehicleObstacle['kind'] | null;
  blockerSpeed: number;
}

function evaluateCarYieldDecision(
  carId: number,
  x: number,
  z: number,
  fwdX: number,
  fwdZ: number,
  speedMag: number,
  yieldBlockedTimer: number,
  obstacles: readonly TrafficVehicleObstacle[]
): YieldDecision {
  let mustYield = false;
  let targetMaxSpeed = 99;
  const desiredLateralShift = 0;
  let urgentStop = false;
  let blockerRelLat = 0;
  let blockerKind: TrafficVehicleObstacle['kind'] | null = null;
  let blockerSpeed = 0;
  let bestBlockerDist = Infinity;

  const sideX = -fwdZ;
  const sideZ = fwdX;
  const maxRange = 20.0 + speedMag * 1.4;

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (obs.id === `car_${carId}`) continue;

    const dx0 = obs.x - x;
    const dz0 = obs.z - z;
    if (dx0 * dx0 + dz0 * dz0 > (maxRange + obs.halfLen + 5.0) ** 2) continue;

    const obsSpeed = obs.speedMps;
    const alignment = fwdX * obs.fwdX + fwdZ * obs.fwdZ;

    // Lookahead checks t = 0, 0.7s, 1.4s
    for (let ti = 0; ti < 3; ti++) {
      const tPred = ti === 0 ? 0 : ti === 1 ? 0.7 : 1.4;
      const ox = obs.x + obs.fwdX * obsSpeed * tPred;
      const oz = obs.z + obs.fwdZ * obsSpeed * tPred;
      const dx = ox - x;
      const dz = oz - z;
      const along = dx * fwdX + dz * fwdZ;
      const lat = dx * sideX + dz * sideZ;

      const relAlong0 = dx0 * fwdX + dz0 * fwdZ;
      const relLat0 = dx0 * sideX + dz0 * sideZ;

      const isParkedCar = obs.kind === 'car' && obsSpeed < 0.15;
      const obsProjectedHalfLat = Math.max(
        obs.halfWidth,
        Math.abs(obs.fwdX * sideX + obs.fwdZ * sideZ) * obs.halfLen
      );
      const latPad = isParkedCar ? 0.06 : Math.abs(alignment) > 0.65 ? 0.25 : 0.6;
      const latEnvelope =
        Math.abs(alignment) > 0.65 || isParkedCar
          ? CAR_HALF_WIDTH + obsProjectedHalfLat + latPad
          : CAR_HALF_WIDTH + Math.max(obs.halfLen, obs.halfWidth) + 0.6;
      const minBumperGap =
        obs.kind === 'streetcar' ? 5.0 : obs.kind === 'truck' ? 4.4 : 3.6;

      const inFuturePath =
        along > -0.8 && along < maxRange && Math.abs(lat) < latEnvelope;

      const immLatPad = isParkedCar ? 0.06 : Math.abs(alignment) > 0.65 ? 0.24 : 0.5;
      const inImmediateFront =
        relAlong0 > 0.2 &&
        relAlong0 < CAR_HALF_LEN + obs.halfLen + minBumperGap &&
        Math.abs(relLat0) < CAR_HALF_WIDTH + obsProjectedHalfLat + immLatPad;

      if (!inFuturePath && !inImmediateFront) continue;

      let shouldYield = false;
      if (obs.kind === 'streetcar' || obs.kind === 'truck') {
        // Yield to streetcars and heavy trucks when ahead or crossing (ignore opposite lane unless overlapping)
        if (alignment < -0.7 && Math.abs(relLat0) >= CAR_HALF_WIDTH + obs.halfWidth + 0.12) {
          shouldYield = false;
        } else {
          shouldYield = true;
        }
      } else {
        // Another car (parked or driving)
        if (isParkedCar) {
          shouldYield = Math.abs(relLat0) < CAR_HALF_WIDTH + obsProjectedHalfLat + 0.05 && relAlong0 > 0;
        } else if (alignment > 0.7) {
          shouldYield = relAlong0 > 0.2;
        } else if (alignment < -0.7) {
          shouldYield =
            Math.abs(relLat0) < CAR_HALF_WIDTH + obs.halfWidth + 0.14 && relAlong0 > 0;
        } else {
          const obsNumericId = Number(obs.id.replace('car_', '')) || 0;
          const distSelf = Math.max(0, relAlong0);
          const distOther = Math.hypot(dx0, dz0);
          if (yieldBlockedTimer > 4.0 && carId < obsNumericId) {
            shouldYield = false;
          } else if (Math.abs(distSelf - distOther) > 2.0) {
            shouldYield = distSelf > distOther - 1.0;
          } else {
            shouldYield = carId > obsNumericId;
          }
        }
      }

      if (!shouldYield) continue;

      mustYield = true;
      const clearDist = Math.max(
        0,
        (inImmediateFront ? relAlong0 : along) - (CAR_HALF_LEN + obs.halfLen + 1.6)
      );
      if (clearDist < bestBlockerDist) {
        bestBlockerDist = clearDist;
        blockerRelLat = relLat0;
        blockerKind = obs.kind;
        blockerSpeed = obsSpeed;
      }
      if (
        clearDist < 1.6 ||
        (inImmediateFront && relAlong0 < CAR_HALF_LEN + obs.halfLen + 2.0)
      ) {
        urgentStop = true;
        targetMaxSpeed = 0;
      } else {
        // Continuous constant-deceleration stopping curve (a ~ 1.45 m/s^2) so cars glide smoothly to a stop
        const stopEnvelope = Math.sqrt(2 * 1.45 * Math.max(0, clearDist - 1.2));
        const cap = THREE.MathUtils.clamp(stopEnvelope, 0, 8.8);
        targetMaxSpeed = Math.min(targetMaxSpeed, cap);
      }
      break;
    }
  }

  return {
    mustYield,
    targetMaxSpeed,
    desiredLateralShift,
    urgentStop,
    blockerRelLat,
    blockerKind,
    blockerSpeed,
  };
}

export function createDrivingCarSystem(
  seed: number,
  mats: MaterialLibrary,
  streetcarNetwork?: StreetcarNetwork
): DrivingCarSystem {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'driving_cars_group';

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
  // 1. REFINED 1930s SEDAN & CHECKER TAXI GEOMETRY (SIMPLIFIED LAMBERT/BASIC SHADERS)
  // =========================================================================
  const BODY_PIVOT_Y = 0.42;
  // 5 visual variants: 0 = Taxi Yellow, 1 = Dark Sedan, 2 = Maroon Sedan, 3 = Navy Sedan, 4 = Forest Sedan
  const VARIANT_COUNT = CAR_VARIANT_COUNT;

  const brakeOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff2818 }));
  const brakeIdleMat = regMat(new THREE.MeshBasicMaterial({ color: 0xa61d14 }));

  interface StaticBodyBucket {
    mat: THREE.Material;
    geo: THREE.BufferGeometry;
  }

  const buildMergedCarBody = (variantIdx: number): StaticBodyBucket[] => {
    const tempGroup = new THREE.Group();
    const tmpParts: THREE.BufferGeometry[] = [];
    populateVintageCarBody(tempGroup, tmpParts, mats, {
      variantIdx,
      bodyPivotY: BODY_PIVOT_Y,
      includeStaticRearDoors: false,
      includeStaticWheels: false,
      includeStaticTailLamps: false,
      lightsOn: true,
    });
    return bakeVintageCarGroup(tempGroup, tmpParts, regGeo);
  };

  // Build hinged rear passenger door geometry relative to hinge at (side * 0.70, 0, -0.26)
  const buildMergedRearDoor = (
    variantIdx: number,
    side: -1 | 1
  ): StaticBodyBucket[] => {
    const tempGroup = new THREE.Group();
    const tmpParts: THREE.BufferGeometry[] = [];
    populateVintageCarRearDoor(tempGroup, tmpParts, mats, variantIdx, side, BODY_PIVOT_Y);
    return bakeVintageCarGroup(tempGroup, tmpParts, regGeo);
  };

  const variantBodyBuckets: StaticBodyBucket[][] = [];
  const variantDoorLBuckets: StaticBodyBucket[][] = [];
  const variantDoorRBuckets: StaticBodyBucket[][] = [];
  for (let v = 0; v < VARIANT_COUNT; v++) {
    variantBodyBuckets.push(buildMergedCarBody(v));
    variantDoorLBuckets.push(buildMergedRearDoor(v, 1));
    variantDoorRBuckets.push(buildMergedRearDoor(v, -1));
  }

  // Shared merged whitewall wheels (1 Lambert draw call per wheel), brake lamps & headlight beams
  const carWheelLGeo = buildMergedCarWheelGeometry(-1, CAR_COLOR_RIM_DARK, regGeo, mats);
  const carWheelRGeo = buildMergedCarWheelGeometry(1, CAR_COLOR_RIM_DARK, regGeo, mats);
  const brakeLampGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 8));
  brakeLampGeo.rotateX(Math.PI * 0.5);
  const beamGeo = regGeo(new THREE.CylinderGeometry(0.09, 1.7, 10.5, 16, 4, true));
  beamGeo.rotateX(-Math.PI * 0.5);
  beamGeo.translate(0, 0, 5.25);

  const buildWheelGroup = (side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    wg.add(new THREE.Mesh(side < 0 ? carWheelLGeo : carWheelRGeo, mats.vanBodyLambert));
    return wg;
  };

  // Hollow-cabin shadow occluders (lower body + wheels/axles + roof + A/B/C pillars -> grounded tire shadows & open windows!)
  const nearOccluders: StaticOccluderRecord[] = [];
  const farHullOccluder = UNIT_BOX_OCCLUDER;
  const _occQuat = new THREE.Quaternion();
  const _occPos = new THREE.Vector3();
  const _occScale = new THREE.Vector3();
  const pushOcc = (w: number, h: number, d: number, x: number, yWorld: number, z: number) => {
    const m = new THREE.Matrix4();
    _occPos.set(x, yWorld - BODY_PIVOT_Y, z);
    _occQuat.identity();
    _occScale.set(w, h, d);
    m.compose(_occPos, _occQuat, _occScale);
    nearOccluders.push(buildStaticOccluderRecord({ template: UNIT_BOX_OCCLUDER, matrix: m }));
  };
  pushOcc(1.9, 0.78, 4.32, 0, 0.76, 0.0);
  pushOcc(1.94, 0.64, 0.7, 0, 0.34, 1.42);
  pushOcc(1.94, 0.64, 0.7, 0, 0.34, -1.38);
  pushOcc(1.5, 0.11, 1.66, 0, 1.74, -0.32);
  for (const side of [-1, 1] as const) {
    pushOcc(0.08, 0.52, 0.09, side * 0.7, 1.43, 0.55);
    pushOcc(0.09, 0.52, 0.11, side * 0.7, 1.43, -0.24);
    pushOcc(0.09, 0.54, 0.16, side * 0.7, 1.43, -1.14);
  }
  const rearDoorOccLocalMat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0.8 - BODY_PIVOT_Y, -0.45),
    new THREE.Quaternion(),
    new THREE.Vector3(0.07, 0.72, 0.86)
  );
  const nearMaxFloats =
    nearOccluders.reduce((s, r) => s + r.template.maxOutputTriangles * 9, 0) +
    UNIT_BOX_OCCLUDER.maxOutputTriangles * 9 * 2;
  const _occFarMat = new THREE.Matrix4();
  const _occFarPos = new THREE.Vector3();
  const _occFarQuat = new THREE.Quaternion();
  const _occFarScale = new THREE.Vector3(1.9, 1.55, 4.35);
  const _occBodyMat = new THREE.Matrix4();
  const _occBodyScale = new THREE.Vector3(1, 1, 1);
  const _occUp = new THREE.Vector3(0, 1, 0);
  const _occWorldMat = new THREE.Matrix4();
  let lastHideForHotel = false;

  // Headlight spot pool
  const outerAng = 0.29;
  const innerAng = 0.13;
  const cosOuter = Math.cos(outerAng);
  const cosInner = Math.cos(innerAng);
  const sinOuter = Math.sin(outerAng);
  const headlightPool: ConeLightData[] = [];
  for (let i = 0; i < CAR_POOL_SIZE; i++) {
    headlightPool.push({
      id: `driving_car_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, -0.055, 1),
      cosInner,
      cosOuter,
      sinOuter,
      range: 28,
      color: 0xffe4aa,
      intensity: 2.4,
      isUnderground: false,
    });
  }

  // Instantiate visual slots
  const visualSlots: CarVisualSlot[] = [];
  for (let i = 0; i < CAR_POOL_SIZE; i++) {
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.name = `driving_car_${i}`;

    const bodyPivot = new THREE.Group();
    bodyPivot.position.set(0, BODY_PIVOT_Y, 0);
    bodyPivot.rotation.order = 'YXZ';
    root.add(bodyPivot);

    const bodyVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }> = [];
    for (let v = 0; v < VARIANT_COUNT; v++) {
      const buckets = variantBodyBuckets[v];
      for (let bi = 0; bi < buckets.length; bi++) {
        const mesh = new THREE.Mesh(buckets[bi].geo, buckets[bi].mat);
        mesh.visible = false;
        bodyPivot.add(mesh);
        bodyVariantMeshes.push({ variant: v, mesh });
      }
    }

    const rearDoorL = new THREE.Group();
    rearDoorL.position.set(0.7, 0, -0.26);
    bodyPivot.add(rearDoorL);
    const doorLVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }> = [];
    for (let v = 0; v < VARIANT_COUNT; v++) {
      const buckets = variantDoorLBuckets[v];
      for (let bi = 0; bi < buckets.length; bi++) {
        const mesh = new THREE.Mesh(buckets[bi].geo, buckets[bi].mat);
        mesh.visible = false;
        rearDoorL.add(mesh);
        doorLVariantMeshes.push({ variant: v, mesh });
      }
    }

    const rearDoorR = new THREE.Group();
    rearDoorR.position.set(-0.7, 0, -0.26);
    bodyPivot.add(rearDoorR);
    const doorRVariantMeshes: Array<{ variant: number; mesh: THREE.Mesh }> = [];
    for (let v = 0; v < VARIANT_COUNT; v++) {
      const buckets = variantDoorRBuckets[v];
      for (let bi = 0; bi < buckets.length; bi++) {
        const mesh = new THREE.Mesh(buckets[bi].geo, buckets[bi].mat);
        mesh.visible = false;
        rearDoorR.add(mesh);
        doorRVariantMeshes.push({ variant: v, mesh });
      }
    }

    for (const side of [-1, 1] as const) {
      const beam = new THREE.Mesh(beamGeo, mats.carHeadlightBeam);
      beam.position.set(side * 0.66, 0.87 - BODY_PIVOT_Y, 2.09);
      beam.rotation.x = 0.055;
      bodyPivot.add(beam);
    }

    const brakeLampL = new THREE.Mesh(brakeLampGeo, brakeIdleMat);
    brakeLampL.position.set(0.68, 0.74 - BODY_PIVOT_Y, -2.14);
    const brakeLampR = new THREE.Mesh(brakeLampGeo, brakeIdleMat);
    brakeLampR.position.set(-0.68, 0.74 - BODY_PIVOT_Y, -2.14);
    bodyPivot.add(brakeLampL, brakeLampR);

    const steerFL = new THREE.Group();
    steerFL.position.set(-0.86, 0.37, 1.42);
    const wheelFL = buildWheelGroup(-1);
    steerFL.add(wheelFL);

    const steerFR = new THREE.Group();
    steerFR.position.set(0.86, 0.37, 1.42);
    const wheelFR = buildWheelGroup(1);
    steerFR.add(wheelFR);

    const wheelRL = buildWheelGroup(-1);
    wheelRL.position.set(-0.86, 0.37, -1.38);

    const wheelRR = buildWheelGroup(1);
    wheelRR.position.set(0.86, 0.37, -1.38);

    root.add(steerFL, steerFR, wheelRL, wheelRR);
    root.visible = false;
    rootGroup.add(root);

    visualSlots.push({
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
      brakeLampL,
      brakeLampR,
      bodyVariantMeshes,
      doorLVariantMeshes,
      doorRVariantMeshes,
      bodyMatrixWorld: new THREE.Matrix4(),
      visible: false,
    });
  }

  // =========================================================================
  // 2. HOTEL-TO-HOTEL ROUTE PLANNER (TURN EVERY 1-3 BLOCKS)
  // =========================================================================
  const isEdgeOpen = (ix: number, iz: number, dirIdx: number): boolean => {
    if (dirIdx === 0) return isTruckEWRoadOpen(seed, ix, iz);
    if (dirIdx === 1) return isTruckEWRoadOpen(seed, ix - 1, iz);
    if (dirIdx === 2) return isTruckNSRoadOpen(seed, ix, iz);
    return isTruckNSRoadOpen(seed, ix, iz - 1);
  };

  const isNearStreetcar = streetcarNetwork
    ? (wx: number, wz: number, pad: number) =>
        streetcarNetwork.isPointNearTrack(wx, wz, pad)
    : undefined;

  const getFirstIntersectionForBay = (
    bay: HotelCarBay
  ): { firstIx: number; firstIz: number } => {
    if (bay.travelDirIdx === 0) return { firstIx: bay.bx + 1, firstIz: bay.streetIndex };
    if (bay.travelDirIdx === 1) return { firstIx: bay.bx, firstIz: bay.streetIndex };
    if (bay.travelDirIdx === 2) return { firstIx: bay.streetIndex, firstIz: bay.bz + 1 };
    return { firstIx: bay.streetIndex, firstIz: bay.bz };
  };

  const planRouteFromHotelToHotels = (
    originBay: HotelCarBay,
    candidateDests: HotelCarBay[],
    rng: () => number
  ): PlannedCarRoute | null => {
    const startOpt = getFirstIntersectionForBay(originBay);
    const startDirIdx = originBay.travelDirIdx;

    const scoredDests = candidateDests
      .filter((d) => d.id !== originBay.id)
      .map((d) => {
        const manhattan = Math.abs(d.bx - originBay.bx) + Math.abs(d.bz - originBay.bz);
        const distPenalty = Math.abs(manhattan - 5) * 0.45;
        return { bay: d, score: distPenalty + rng() * 1.6 };
      })
      .filter((item) => {
        const m = Math.abs(item.bay.bx - originBay.bx) + Math.abs(item.bay.bz - originBay.bz);
        return m >= 2 && m <= 12;
      })
      .sort((a, b) => a.score - b.score);

    for (let di = 0; di < Math.min(18, scoredDests.length); di++) {
      const destBay = scoredDests[di].bay;

      interface SearchNode {
        ix: number;
        iz: number;
        dirIdx: number;
        straightCount: number;
        turnsMade: number;
        turnIntervals: number[];
        totalBlocks: number;
        parentIdx: number;
      }

      const queue: SearchNode[] = [
        {
          ix: startOpt.firstIx,
          iz: startOpt.firstIz,
          dirIdx: startDirIdx,
          straightCount: 1,
          turnsMade: 0,
          turnIntervals: [],
          totalBlocks: 1,
          parentIdx: -1,
        },
      ];
      const visited = new Map<string, number>();
      let goalNode: SearchNode | null = null;

      for (let qHead = 0; qHead < queue.length && qHead < 2000; qHead++) {
        const cur = queue[qHead];
        if (cur.totalBlocks > 15) continue;

        const candDirs: number[] = [];
        const turnDirs = cur.dirIdx < 2 ? [2, 3] : [0, 1];
        if (rng() < 0.5) candDirs.push(turnDirs[0], turnDirs[1]);
        else candDirs.push(turnDirs[1], turnDirs[0]);
        if (cur.straightCount < 3) {
          candDirs.push(cur.dirIdx);
        }

        for (const nd of candDirs) {
          if (!isEdgeOpen(cur.ix, cur.iz, nd)) continue;
          const dSpec = DIRS[nd];
          const nix = cur.ix + dSpec.dx;
          const niz = cur.iz + dSpec.dz;

          if (
            Math.abs(nix - originBay.bx) > 10 ||
            niz < originBay.bz - 10 ||
            niz > WATERFRONT_BZ
          ) {
            continue;
          }

          const turned = nd !== cur.dirIdx;
          const nextStraight = turned ? 1 : cur.straightCount + 1;
          if (nextStraight > 3) continue;

          const nextTurns = turned ? cur.turnsMade + 1 : cur.turnsMade;
          const nextIntervals = turned
            ? [...cur.turnIntervals, cur.straightCount]
            : cur.turnIntervals;

          const hitsDestHotel =
            nd === destBay.travelDirIdx &&
            ((destBay.streetAxis === 'NS' &&
              nd >= 2 &&
              cur.ix === destBay.streetIndex &&
              Math.min(cur.iz, niz) === destBay.bz) ||
              (destBay.streetAxis === 'EW' &&
                nd < 2 &&
                cur.iz === destBay.streetIndex &&
                Math.min(cur.ix, nix) === destBay.bx));

          if (hitsDestHotel && nextTurns >= 2) {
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

      const nodes: SearchNode[] = [];
      let walker: SearchNode | null = goalNode;
      while (walker) {
        nodes.push(walker);
        walker = walker.parentIdx >= 0 ? queue[walker.parentIdx] : null;
      }
      nodes.reverse();

      const R_RIGHT = 6.2;
      const R_LEFT = 8.4;

      // 1) LEAVING_HOTEL: smooth C2 quintic S-curve from hotel curb or brownstone sidewalk into driving lane
      const leaveSegments: CarPathSegment[] = [];
      appendSCurveSegment(
        leaveSegments,
        originBay.parkX,
        originBay.parkZ,
        originBay.departX,
        originBay.departZ,
        originBay.parkFwdX,
        originBay.parkFwdZ,
        3.8,
        originBay.parkY,
        0
      );

      let curX = originBay.departX;
      let curZ = originBay.departZ;

      const roadSegments: CarPathSegment[] = [];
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
          streetAxis === 'NS'
            ? xA - (streetIdx - 0.5) * GRID_STEP
            : zA - (streetIdx - 0.5) * GRID_STEP;
        const leftLatSign = streetAxis === 'NS' ? d.dz : -d.dx;

        const swerves: Array<{
          peak: number;
          relCenterS: number;
          leadLen: number;
          trailLen: number;
        }> = [];
        for (let b = minBlock; b <= maxBlock; b++) {
          const obs = getMonorailStreetFootingObstacles(
            seed,
            streetAxis,
            streetIdx,
            b,
            isNearStreetcar
          );
          for (let oi = 0; oi < obs.length; oi++) {
            const o = obs[oi];
            const obsWorldAlong = b * GRID_STEP + o.along;
            const relCenterS = (obsWorldAlong - startAlongCoord) * travelSign;
            if (relCenterS < -6.0 || relCenterS > segLen + 6.0) continue;
            const latDiff = o.lat - laneLatFromCenter;
            const clearNeeded = CAR_HALF_WIDTH + o.radius + 0.55;
            if (Math.abs(latDiff) < clearNeeded) {
              const targetWorldLat =
                o.lat > 0
                  ? Math.max(-3.6, o.lat - clearNeeded)
                  : Math.min(3.6, o.lat + clearNeeded);
              const shiftWorldLat = targetWorldLat - laneLatFromCenter;
              const peak = shiftWorldLat * leftLatSign;
              const maxLead = relCenterS - 0.25;
              const maxTrail = segLen - relCenterS - 0.25;
              if (maxLead >= 1.5 && maxTrail >= 1.5) {
                const leadLen = Math.min(10.5, maxLead);
                const trailLen = Math.min(10.5, maxTrail);
                swerves.push({ peak, relCenterS, leadLen, trailLen });
              }
            }
          }
        }
        appendLineSegment(roadSegments, xA, zA, xB, zB, 10.6, swerves);
      };

      let validGeometry = true;
      for (let ni = 0; ni < nodes.length - 1; ni++) {
        const inter = nodes[ni];
        const nextNode = nodes[ni + 1];
        const inDir = DIRS[inter.dirIdx];
        const outDir = DIRS[nextNode.dirIdx];
        const interCenterX = (inter.ix - 0.5) * GRID_STEP;
        const interCenterZ = (inter.iz - 0.5) * GRID_STEP;

        if (inter.dirIdx === nextNode.dirIdx) {
          const targetX = interCenterX + outDir.rx * TRUCK_LANE_OFFSET;
          const targetZ = interCenterZ + outDir.rz * TRUCK_LANE_OFFSET;
          const distForward = (targetX - curX) * inDir.dx + (targetZ - curZ) * inDir.dz;
          if (distForward < 0.25) {
            validGeometry = false;
            break;
          }
          pushRoadStraight(curX, curZ, targetX, targetZ, inter.dirIdx);
          curX = targetX;
          curZ = targetZ;
          continue;
        }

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

        const straightDist = (entryX - curX) * inDir.dx + (entryZ - curZ) * inDir.dz;
        if (straightDist < 0.25) {
          validGeometry = false;
          break;
        }
        pushRoadStraight(curX, curZ, entryX, entryZ, inter.dirIdx);

        appendQuarterArc(
          roadSegments,
          entryX,
          entryZ,
          inDir.dx,
          inDir.dz,
          outDir.dx,
          outDir.dz,
          turnR,
          computeClothoidTurnSpeedLimit(turnR, CAR_MAX_TURN_LAT_ACCEL)
        );
        const arcEnd = roadSegments[roadSegments.length - 1];
        curX = arcEnd.x1;
        curZ = arcEnd.z1;
      }

      if (!validGeometry) continue;

      // Final straight approach to destBay.approachX/Z
      const arrDir = DIRS[destBay.travelDirIdx];
      const finalStraight =
        (destBay.approachX - curX) * arrDir.dx + (destBay.approachZ - curZ) * arrDir.dz;
      if (finalStraight < 0.25) continue;

      pushRoadStraight(
        curX,
        curZ,
        destBay.approachX,
        destBay.approachZ,
        destBay.travelDirIdx
      );

      // 3) ENTERING_HOTEL: smooth C2 quintic S-curve from driving lane onto hotel curb or brownstone sidewalk
      const enterSegments: CarPathSegment[] = [];
      appendSCurveSegment(
        enterSegments,
        destBay.approachX,
        destBay.approachZ,
        destBay.parkX,
        destBay.parkZ,
        destBay.parkFwdX,
        destBay.parkFwdZ,
        3.6,
        0,
        destBay.parkY
      );

      if (leaveSegments.length === 0 || roadSegments.length === 0 || enterSegments.length === 0) {
        continue;
      }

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

    return null;
  };

  // =========================================================================
  // 3. ACTOR POOL & HOTEL BAY MANAGEMENT
  // =========================================================================
  const rng = mulberry32(seed ^ 0x5c3a11e7);
  const actors: CarActorState[] = [];
  const occupiedBayIds = new Set<string>();
  const targetedBayIds = new Set<string>();
  let initializedCenterBx = Number.NaN;
  let initializedCenterBz = Number.NaN;
  let cachedNearbyBays: HotelCarBay[] = [];

  const refreshNearbyBays = (centerBx: number, centerBz: number) => {
    if (
      Math.abs(centerBx - initializedCenterBx) <= 2 &&
      Math.abs(centerBz - initializedCenterBz) <= 2
    ) {
      return;
    }
    initializedCenterBx = centerBx;
    initializedCenterBz = centerBz;
    cachedNearbyBays = getCarParkingBaysInRange(
      seed,
      centerBx - 9,
      centerBx + 9,
      centerBz - 10,
      Math.min(WATERFRONT_BZ - 1, centerBz + 8),
      isNearStreetcar
    );
  };

  const spawnActorAtBay = (id: number, bay: HotelCarBay, initialDwellSec: number) => {
    occupiedBayIds.add(bay.id);
    const h = hashCoords(seed, bay.bx, bay.bz, 401 + id * 23);
    const isTaxi = h % 100 < 45;
    const variantIdx = isTaxi ? 0 : 1 + ((h >>> 3) % (VARIANT_COUNT - 1));
    const yaw = Math.atan2(bay.parkFwdX, bay.parkFwdZ);
    actors.push({
      id,
      isTaxi,
      variantIdx,
      phase: 'PARKED_AT_HOTEL',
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
      yaw,
      steerAngle: 0,
      wheelRot: 0,
      signedSpeed: 0,
      curAccel: 0,
      smoothCurvature: 0,
      smoothLatAccel: 0,
      smoothYieldCap: 12.0,
      gear: 1,
      shiftEngageTimer: 0,
      haltReboundTimer: 0,
      wasMovingLastStep: false,
      brakePhase: rng() * Math.PI * 2,
      enginePhase: rng() * Math.PI * 2,
      yieldPhase: 0,
      yielding: false,
      yieldBlockedTimer: 0,
      yieldJerkPulse: 0,
      lateralOffset: 0,
      bodyPitchRad: 0,
      bodyRollRad: 0,
      bodyBounceY: 0,
      bodyLatJiggle: 0,
      swayPhase: rng() * Math.PI * 2,
      roadJigglePhase: rng() * Math.PI * 2,
      evadeStage: 'none',
      evadeTimer: 0,
      evadeDir: -1,
      evadeLatOffset: 0,
      evadeLatVel: 0,
      evadeLatTarget: 0,
      evadeYawOffset: 0,
      evadeCooldown: 0,
      evadeCount: 0,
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
      engineRpm: 0.16,
      brakeSqueal: 0,
      isBraking: false,
      dwellRemaining: initialDwellSec,
      lastDwellDuration: initialDwellSec,
      hasMoved: false,
      completedTrips: 0,
      doorOpenL: 0,
      doorOpenR: 0,
      doorHoldTimerL: 0,
      doorHoldTimerR: 0,
    });
  };

  const ensureInitializedAround = (px: number, pz: number) => {
    const centerBx = Math.round(px / GRID_STEP);
    const centerBz = Math.round(pz / GRID_STEP);
    refreshNearbyBays(centerBx, centerBz);
    if (actors.length > 0 || cachedNearbyBays.length === 0) return;

    const hotelBays = cachedNearbyBays
      .filter((b) => b.bayKind === 'hotel')
      .sort(
        (a, b) => Math.hypot(a.parkX - px, a.parkZ - pz) - Math.hypot(b.parkX - px, b.parkZ - pz)
      );
    const brownstoneBays = cachedNearbyBays
      .filter((b) => b.bayKind === 'brownstone')
      .sort(
        (a, b) => Math.hypot(a.parkX - px, a.parkZ - pz) - Math.hypot(b.parkX - px, b.parkZ - pz)
      );
    const countryHouseBays = cachedNearbyBays
      .filter((b) => b.bayKind === 'country_house')
      .sort(
        (a, b) => Math.hypot(a.parkX - px, a.parkZ - pz) - Math.hypot(b.parkX - px, b.parkZ - pz)
      );
    const sortedBays: HotelCarBay[] = [];
    const maxLen = Math.max(hotelBays.length, brownstoneBays.length, countryHouseBays.length);
    for (let k = 0; k < maxLen; k++) {
      if (k < hotelBays.length) sortedBays.push(hotelBays[k]);
      if (k < brownstoneBays.length) sortedBays.push(brownstoneBays[k]);
      if (k < countryHouseBays.length) sortedBays.push(countryHouseBays[k]);
    }

    const targetCount = Math.min(CAR_POOL_SIZE, Math.max(2, sortedBays.length - 1));
    for (let i = 0; i < targetCount; i++) {
      const bay = sortedBays[i];
      // Stagger initial departures within <= 28s so cars only stop up to 30s at a time
      const initDwell = Math.min(28.0, 1.2 + i * 1.35 + rng() * 0.8);
      spawnActorAtBay(i, bay, initDwell);
    }
  };

  ensureInitializedAround(0, -14);

  // =========================================================================
  // 4. PHYSICS, JERKY YIELDING, RELOCATION & DOOR ANIMATION
  // =========================================================================
  const _sampleScratch: CarPathSample = {
    x: 0,
    y: 0,
    z: 0,
    fwdX: 0,
    fwdZ: 1,
    curvature: 0,
    speedLimit: 10,
  };
  const _allObstaclesScratch: TrafficVehicleObstacle[] = [];
  const _selfObsPool: TrafficVehicleObstacle[] = [];
  for (let i = 0; i < CAR_POOL_SIZE; i++) {
    _selfObsPool.push({
      id: `car_${i}`,
      kind: 'car',
      x: 0,
      z: 0,
      fwdX: 0,
      fwdZ: 1,
      halfLen: CAR_HALF_LEN,
      halfWidth: CAR_HALF_WIDTH,
      speedMps: 0,
      priority: 1,
    });
  }
  const _sphereScratch = new THREE.Sphere();
  const _rightVec = new THREE.Vector3();

  const _lookSampleScratch: CarPathSample = {
    x: 0,
    y: 0,
    z: 0,
    fwdX: 0,
    fwdZ: 1,
    curvature: 0,
    speedLimit: 10.6,
  };
  const _projSampleScratch: CarPathSample = {
    x: 0,
    y: 0,
    z: 0,
    fwdX: 0,
    fwdZ: 1,
    curvature: 0,
    speedLimit: 10.6,
  };
  const _roadClampScratch = { x: 0, z: 0, hitCurb: false };
  const _behindCheckScratch = { blocked: false, moving: false };

  const computeCarGroundY = (wx: number, wz: number, sampleY: number): number => {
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

  const carRoadEdgeExcess = (wx: number, wz: number, maxRoadLat: number): number => {
    const nearestStreetX = (Math.round(wx / GRID_STEP + 0.5) - 0.5) * GRID_STEP;
    const nearestStreetZ = (Math.round(wz / GRID_STEP + 0.5) - 0.5) * GRID_STEP;
    const minDist = Math.min(Math.abs(wx - nearestStreetX), Math.abs(wz - nearestStreetZ));
    return Math.max(0, minDist - maxRoadLat);
  };

  const clampCarToRoadCorridor = (
    wx: number,
    wz: number,
    _sample: CarPathSample,
    phase: DrivingCarPhase,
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

  const checkCarBlockedBehind = (
    carId: number,
    x: number,
    z: number,
    fwdX: number,
    fwdZ: number,
    obstacles: readonly TrafficVehicleObstacle[],
    out: { blocked: boolean; moving: boolean }
  ): void => {
    out.blocked = false;
    out.moving = false;
    const sideX = -fwdZ;
    const sideZ = fwdX;
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (obs.id === `car_${carId}`) continue;
      const dx = obs.x - x;
      const dz = obs.z - z;
      if (dx * dx + dz * dz > 14.0 * 14.0) continue;
      const relAlong = dx * fwdX + dz * fwdZ;
      const relLat = dx * sideX + dz * sideZ;
      const extraDist = obs.kind === 'streetcar' && obs.speedMps > 0.4 ? 5.2 : 1.9;
      if (
        relAlong < -0.2 &&
        relAlong > -(CAR_HALF_LEN + obs.halfLen + extraDist) &&
        Math.abs(relLat) < CAR_HALF_WIDTH + obs.halfWidth + 0.42
      ) {
        out.blocked = true;
        if (obs.speedMps > 0.4) out.moving = true;
      }
    }
  };

  const CAR_LOOK_DISTS = [1.5, 3.5, 6.5, 10.5, 15.5, 21.5, 28.5, 36.5] as const;

  function stepPhysics(
    dtRaw: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    externalObstacles: readonly TrafficVehicleObstacle[]
  ) {
    const dt = Math.min(dtRaw, 0.05);
    if (dt <= 0) return;

    ensureInitializedAround(playerPos.x, playerPos.z);
    const playerBx = Math.round(playerPos.x / GRID_STEP);
    const playerBz = Math.round(playerPos.z / GRID_STEP);
    refreshNearbyBays(playerBx, playerBz);

    _allObstaclesScratch.length = 0;
    for (let i = 0; i < externalObstacles.length; i++) {
      _allObstaclesScratch.push(externalObstacles[i]);
    }
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const obs = _selfObsPool[i];
      obs.id = `car_${a.id}`;
      obs.x = a.x;
      obs.z = a.z;
      obs.fwdX = a.fwdX;
      obs.fwdZ = a.fwdZ;
      obs.speedMps = Math.abs(a.signedSpeed);
      _allObstaclesScratch.push(obs);
    }

    for (let i = 0; i < actors.length; i++) {
      const actor = actors[i];

      // Animate rear passenger doors smoothly toward proximity/board hold state
      if (actor.doorHoldTimerL > 0) actor.doorHoldTimerL = Math.max(0, actor.doorHoldTimerL - dt);
      if (actor.doorHoldTimerR > 0) actor.doorHoldTimerR = Math.max(0, actor.doorHoldTimerR - dt);
      let wantL = actor.doorHoldTimerL > 0;
      let wantR = actor.doorHoldTimerR > 0;
      if (Math.abs(actor.signedSpeed) < 2.2) {
        const pdx = playerPos.x - actor.x;
        const pdz = playerPos.z - actor.z;
        if (pdx * pdx + pdz * pdz < 3.6 * 3.6 && Math.abs(playerPos.y - (actor.y + 1.7)) < 1.8) {
          const sideX = -actor.fwdZ;
          const sideZ = actor.fwdX;
          const relAlong = pdx * actor.fwdX + pdz * actor.fwdZ;
          const relLat = pdx * sideX + pdz * sideZ;
          if (relAlong >= -1.9 && relAlong <= 0.25 && Math.abs(relLat) <= 2.35) {
            if (relLat >= 0) wantL = true;
            else wantR = true;
          }
        }
      }
      actor.doorOpenL = THREE.MathUtils.damp(actor.doorOpenL, wantL ? 1 : 0, 6.5, dt);
      actor.doorOpenR = THREE.MathUtils.damp(actor.doorOpenR, wantR ? 1 : 0, 6.5, dt);

      // Relocate far parked cars to open hotel bays near the player
      if (actor.phase === 'PARKED_AT_HOTEL') {
        const distToPlayer = Math.hypot(actor.x - playerPos.x, actor.z - playerPos.z);
        if (distToPlayer > 440 && cachedNearbyBays.length > actors.length) {
          const candidates = cachedNearbyBays.filter(
            (b) =>
              !occupiedBayIds.has(b.id) &&
              !targetedBayIds.has(b.id) &&
              Math.hypot(b.parkX - playerPos.x, b.parkZ - playerPos.z) > 85 &&
              Math.hypot(b.parkX - playerPos.x, b.parkZ - playerPos.z) < 280
          );
          if (candidates.length > 0) {
            const pick = candidates[Math.floor(rng() * candidates.length)];
            occupiedBayIds.delete(actor.originBay.id);
            occupiedBayIds.add(pick.id);
            actor.originBay = pick;
            actor.x = pick.parkX;
            actor.y = pick.parkY + getCountryTerrainHeightAt(seed, pick.parkX, pick.parkZ);
            actor.z = pick.parkZ;
            actor.fwdX = pick.parkFwdX;
            actor.fwdZ = pick.parkFwdZ;
            actor.yaw = Math.atan2(pick.parkFwdX, pick.parkFwdZ);
            actor.dwellRemaining = 3.0 + rng() * 14.0;
          }
        }

        // Gentle idle suspension settle
        if (actor.haltReboundTimer > 0) {
          actor.haltReboundTimer = Math.max(0, actor.haltReboundTimer - dt);
          const t = 1 - actor.haltReboundTimer / 0.55;
          const damp = Math.exp(-t * 4.5);
          const reboundPitch = 0.011 * Math.sin(t * Math.PI * 1.6) * damp;
          const reboundBounce = -0.007 * Math.sin(t * Math.PI * 1.8) * damp;
          actor.bodyPitchRad = THREE.MathUtils.damp(actor.bodyPitchRad, reboundPitch, 8, dt);
          actor.bodyBounceY = THREE.MathUtils.damp(actor.bodyBounceY, reboundBounce, 8, dt);
        } else {
          actor.bodyPitchRad = THREE.MathUtils.damp(actor.bodyPitchRad, 0, 5.5, dt);
          actor.bodyBounceY = THREE.MathUtils.damp(actor.bodyBounceY, 0, 5.5, dt);
        }
        actor.bodyRollRad = THREE.MathUtils.damp(actor.bodyRollRad, 0, 5.5, dt);
        actor.bodyLatJiggle = THREE.MathUtils.damp(actor.bodyLatJiggle, 0, 5.5, dt);
        actor.steerAngle = THREE.MathUtils.damp(actor.steerAngle, 0, 5.0, dt);
        actor.engineRpm = THREE.MathUtils.damp(actor.engineRpm, 0.14, 5.0, dt);
        actor.brakeSqueal = THREE.MathUtils.damp(actor.brakeSqueal, 0, 10.0, dt);
        actor.curAccel = 0;
        actor.smoothCurvature = 0;
        actor.smoothLatAccel = 0;
        actor.smoothYieldCap = 12.0;
        actor.isBraking = false;
        actor.yielding = false;
        actor.yieldJerkPulse = 0;

        actor.dwellRemaining -= dt;
        if (actor.dwellRemaining <= 0) {
          const openDests = cachedNearbyBays.filter(
            (b) =>
              b.id !== actor.originBay.id &&
              !occupiedBayIds.has(b.id) &&
              !targetedBayIds.has(b.id)
          );
          const planned = planRouteFromHotelToHotels(actor.originBay, openDests, rng);
          if (planned) {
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
            actor.phase = 'LEAVING_HOTEL';
            actor.pathS = 0;
            actor.signedSpeed = 0;
            actor.curAccel = 0;
            actor.smoothCurvature = 0;
            actor.smoothLatAccel = 0;
            actor.smoothYieldCap = 12.0;
            actor.gear = 1;
            actor.shiftEngageTimer = 0;
            actor.yieldBlockedTimer = 0;
            actor.evadeStage = 'none';
            actor.evadeTimer = 0;
            actor.evadeLatOffset = 0;
            actor.evadeLatVel = 0;
            actor.evadeLatTarget = 0;
            actor.evadeYawOffset = 0;
            actor.evadeCooldown = 0;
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
          } else {
            actor.dwellRemaining = 4.0 + rng() * 4.0;
          }
        }
        continue;
      }

      const activeSegs =
        actor.phase === 'LEAVING_HOTEL'
          ? actor.leaveSegments
          : actor.phase === 'DRIVING_ROAD'
          ? actor.roadSegments
          : actor.enterSegments;
      const activeTotalLen =
        actor.phase === 'LEAVING_HOTEL'
          ? actor.leaveTotalLen
          : actor.phase === 'DRIVING_ROAD'
          ? actor.roadTotalLen
          : actor.enterTotalLen;

      sampleCarPath(activeSegs, actor.pathS, _sampleScratch);
      const remDist = Math.max(0, activeTotalLen - actor.pathS);

      if (actor.evadeCooldown > 0) actor.evadeCooldown = Math.max(0, actor.evadeCooldown - dt);
      if (actor.bumpStunTimer > 0) actor.bumpStunTimer = Math.max(0, actor.bumpStunTimer - dt);

      // Continuous multi-point curvature-aware braking lookahead envelope (aComfort = 1.35 m/s^2)
      const localCurvCap = Math.sqrt(
        CAR_MAX_TURN_LAT_ACCEL / Math.max(Math.abs(_sampleScratch.curvature), 1e-4)
      );
      let desiredSpeedMag = Math.min(_sampleScratch.speedLimit, localCurvCap);
      const A_COMFORT = 1.35;
      if (actor.phase === 'ENTERING_HOTEL') {
        desiredSpeedMag = Math.min(desiredSpeedMag, Math.sqrt(Math.max(0, 2 * 1.35 * remDist)));
      } else if (actor.phase === 'DRIVING_ROAD') {
        for (let li = 0; li < CAR_LOOK_DISTS.length; li++) {
          const ld = CAR_LOOK_DISTS[li];
          const probeS = actor.pathS + ld;
          let sampled = false;
          if (probeS <= activeTotalLen) {
            sampleCarPath(activeSegs, probeS, _lookSampleScratch);
            sampled = true;
          } else if (actor.enterSegments.length > 0) {
            sampleCarPath(
              actor.enterSegments,
              Math.min(actor.enterTotalLen, probeS - activeTotalLen),
              _lookSampleScratch
            );
            sampled = true;
          }
          if (sampled) {
            const curvLim = Math.sqrt(
              CAR_MAX_TURN_LAT_ACCEL / Math.max(Math.abs(_lookSampleScratch.curvature), 1e-4)
            );
            const vLim = Math.min(_lookSampleScratch.speedLimit, curvLim);
            if (vLim < desiredSpeedMag) {
              const effDist = Math.max(0, ld - 1.2);
              const envSpeed = Math.sqrt(vLim * vLim + 2 * A_COMFORT * effDist);
              if (envSpeed < desiredSpeedMag) desiredSpeedMag = envSpeed;
            }
          }
        }
        // Smooth deceleration toward hotel arrival transition (entry speed ~ 3.6 m/s)
        const hotelApproachSpeed = Math.sqrt(3.6 * 3.6 + 2 * A_COMFORT * remDist);
        if (hotelApproachSpeed < desiredSpeedMag) desiredSpeedMag = hotelApproachSpeed;
      }

      const curSpeedMag = Math.abs(actor.signedSpeed);
      const yieldDecision = evaluateCarYieldDecision(
        actor.id,
        actor.x,
        actor.z,
        actor.fwdX,
        actor.fwdZ,
        curSpeedMag,
        actor.yieldBlockedTimer,
        _allObstaclesScratch
      );
      const railGateCap = evalWestRailCrossingVehicleCap(
        seed,
        actor.x,
        actor.z,
        actor.fwdX,
        elapsed,
        CAR_HALF_LEN
      );
      if (railGateCap) {
        // Never evade/steer around a lowered railroad crossing gate arm
        if (actor.evadeStage !== 'none') {
          actor.evadeStage = 'none';
          actor.evadeTimer = 0;
          actor.evadeCooldown = Math.max(actor.evadeCooldown, 2.5);
        }
        yieldDecision.mustYield = true;
        yieldDecision.targetMaxSpeed = Math.min(yieldDecision.targetMaxSpeed, railGateCap.maxSpeed);
        if (railGateCap.urgentStop) yieldDecision.urgentStop = true;
        yieldDecision.blockerKind = 'streetcar';
        yieldDecision.blockerSpeed = 5.0; // Never try to back up & steer around a lowered railroad gate!
      }

      // Trigger backup-and-steer-around maneuver if blocked on a road (only when not recovering from bump)
      if (
        actor.phase === 'DRIVING_ROAD' &&
        actor.bumpRecoverStage === 'none' &&
        actor.evadeStage === 'none' &&
        actor.evadeCooldown <= 0 &&
        actor.bumpStunTimer <= 0 &&
        !railGateCap &&
        remDist > 6.5 &&
        actor.pathS > 1.2 &&
        Math.abs(_sampleScratch.curvature) < 0.02 &&
        yieldDecision.mustYield &&
        curSpeedMag < 0.85 &&
        actor.yieldBlockedTimer >= 1.6 &&
        (yieldDecision.blockerKind !== 'streetcar' || yieldDecision.blockerSpeed < 0.5)
      ) {
        // Default pass left (-1, toward center of 12m street); pass right (+1) only if blocker sits on left
        const passRight = yieldDecision.blockerRelLat < -0.65;
        actor.evadeDir = passRight ? 1 : -1;
        actor.evadeLatTarget = passRight ? 2.05 : -2.6;
        actor.evadeStage = 'backup';
        actor.evadeTimer = 1.25;
        actor.evadeLatVel = 0;
        actor.evadeCount++;
        actor.yieldBlockedTimer = 0;
      }

      actor.yielding =
        actor.bumpRecoverStage === 'none' &&
        actor.evadeStage === 'none' &&
        yieldDecision.mustYield;
      const rawYieldCap = actor.yielding ? yieldDecision.targetMaxSpeed : 12.0;
      // Fast downward response when yielding, smooth upward release so boundary grazing never stutters
      if (yieldDecision.urgentStop && actor.yielding) {
        actor.smoothYieldCap = 0;
      } else {
        const capLambda = rawYieldCap < actor.smoothYieldCap ? 9.5 : 3.2;
        actor.smoothYieldCap = THREE.MathUtils.damp(actor.smoothYieldCap, rawYieldCap, capLambda, dt);
      }
      if (actor.yielding) {
        if (curSpeedMag < 0.85) actor.yieldBlockedTimer += dt;
      } else if (actor.evadeStage === 'none' && actor.bumpRecoverStage === 'none') {
        actor.yieldBlockedTimer = Math.max(0, actor.yieldBlockedTimer - dt * 2.0);
      }
      const effectiveTargetSpeed = Math.min(desiredSpeedMag, actor.smoothYieldCap);

      let pitchTarget = 0;
      let rollTarget = 0;
      let bounceTarget = 0;
      let brakingNow = false;
      let targetSqueal = 0;
      let jerkyPulse = 0;
      let nextSignedSpeed = actor.signedSpeed;
      let steerOverride: number | null = null;
      let poseManagedByRecovery = false;
      let effectiveCurvature = _sampleScratch.curvature;

      if (actor.bumpRecoverStage !== 'none') {
        // World-space impact slide + non-holonomic Ackermann backup/turn repositioning
        poseManagedByRecovery = true;
        if (actor.bumpRecoverStage === 'stun') {
          brakingNow = true;
          const dampLambda = actor.signedSpeed < 0 ? 4.2 : 5.5;
          nextSignedSpeed = THREE.MathUtils.damp(actor.signedSpeed, 0, dampLambda, dt);
          if (Math.abs(nextSignedSpeed) < 0.03) nextSignedSpeed = 0;
          actor.curAccel = 0;
          pitchTarget = actor.signedSpeed < -0.2 ? -0.024 : 0.022;
          const slideSpeed = Math.hypot(actor.bumpVelX, actor.bumpVelZ);
          targetSqueal = slideSpeed > 0.35 || Math.abs(nextSignedSpeed) > 0.3 ? 0.72 : 0.2;

          actor.x += (actor.bumpVelX + actor.fwdX * nextSignedSpeed) * dt;
          actor.z += (actor.bumpVelZ + actor.fwdZ * nextSignedSpeed) * dt;
          actor.yaw = wrapAngleRad(actor.yaw + actor.bumpYawVel * dt);
          actor.fwdX = Math.sin(actor.yaw);
          actor.fwdZ = Math.cos(actor.yaw);
          const velDamp = Math.exp(-5.4 * dt);
          actor.bumpVelX *= velDamp;
          actor.bumpVelZ *= velDamp;
          actor.bumpYawVel *= Math.exp(-6.2 * dt);

          clampCarToRoadCorridor(
            actor.x,
            actor.z,
            _sampleScratch,
            actor.phase,
            4.85,
            _roadClampScratch
          );
          actor.x = _roadClampScratch.x;
          actor.z = _roadClampScratch.z;
          effectiveCurvature = 0;

          if (
            actor.bumpStunTimer <= 0 &&
            Math.hypot(actor.bumpVelX, actor.bumpVelZ) < 0.22 &&
            Math.abs(actor.bumpYawVel) < 0.14 &&
            Math.abs(nextSignedSpeed) < 0.1
          ) {
            actor.bumpVelX = 0;
            actor.bumpVelZ = 0;
            actor.bumpYawVel = 0;
            nextSignedSpeed = 0;

            const projS = projectPointOntoPathWindow(
              actor.x,
              actor.z,
              Math.max(0, actor.pathS - 14.0),
              Math.min(activeTotalLen - 0.3, actor.pathS + 16.0),
              (s, out) => sampleCarPath(activeSegs, s, out),
              _projSampleScratch
            );
            actor.pathS = projS;
            sampleCarPath(activeSegs, projS, _projSampleScratch);
            const pathRightX = -_projSampleScratch.fwdZ;
            const pathRightZ = _projSampleScratch.fwdX;
            const latErr =
              (actor.x - _projSampleScratch.x) * pathRightX +
              (actor.z - _projSampleScratch.z) * pathRightZ;
            const baseYaw = Math.atan2(_projSampleScratch.fwdX, _projSampleScratch.fwdZ);
            const yawErr = wrapAngleRad(actor.yaw - baseYaw);

            if (Math.abs(latErr) < 0.22 && Math.abs(yawErr) < 0.1) {
              actor.bumpRecoverStage = 'none';
              actor.bumpOffsetX = actor.x - _projSampleScratch.x;
              actor.bumpOffsetZ = actor.z - _projSampleScratch.z;
              actor.bumpYawOffset = yawErr;
            } else {
              actor.bumpRecoverStage = 'backup';
              actor.bumpRecoverBackupDist = 0;
              actor.bumpRecoverTargetBackup = THREE.MathUtils.clamp(
                1.9 + Math.abs(latErr) * 0.85 + Math.abs(yawErr) * 1.4,
                2.1,
                4.2
              );
              actor.bumpRecoverTimer = 3.8;
            }
          }
        } else if (actor.bumpRecoverStage === 'backup') {
          const projS = projectPointOntoPathWindow(
            actor.x,
            actor.z,
            Math.max(0, actor.pathS - 6.0),
            Math.min(activeTotalLen - 0.25, actor.pathS + 6.0),
            (s, out) => sampleCarPath(activeSegs, s, out),
            _projSampleScratch
          );
          actor.pathS = projS;
          sampleCarPath(activeSegs, projS, _projSampleScratch);
          const pathRightX = -_projSampleScratch.fwdZ;
          const pathRightZ = _projSampleScratch.fwdX;
          const latErr =
            (actor.x - _projSampleScratch.x) * pathRightX +
            (actor.z - _projSampleScratch.z) * pathRightZ;
          const baseYaw = Math.atan2(_projSampleScratch.fwdX, _projSampleScratch.fwdZ);
          const yawErr = wrapAngleRad(actor.yaw - baseYaw);

          // Check if rear bumper is near road curb so we don't swing tail onto sidewalk
          const rearX = actor.x - actor.fwdX * CAR_HALF_LEN;
          const rearZ = actor.z - actor.fwdZ * CAR_HALF_LEN;
          clampCarToRoadCorridor(
            rearX,
            rearZ,
            _projSampleScratch,
            actor.phase,
            4.55,
            _roadClampScratch
          );
          const nearCurb = _roadClampScratch.hitCurb;

          const targetSteer = computeBackupRecoverySteer(
            latErr,
            yawErr,
            1,
            CAR_MAX_STEER_RAD,
            nearCurb
          );
          actor.steerAngle = slewSteerAngle(actor.steerAngle, targetSteer, 2.1, dt);

          checkCarBlockedBehind(
            actor.id,
            actor.x,
            actor.z,
            actor.fwdX,
            actor.fwdZ,
            _allObstaclesScratch,
            _behindCheckScratch
          );
          if (!railGateCap && !(_behindCheckScratch.blocked && _behindCheckScratch.moving)) {
            actor.bumpRecoverTimer = Math.max(0, actor.bumpRecoverTimer - dt);
          }

          const remBackup = Math.max(0, actor.bumpRecoverTargetBackup - actor.bumpRecoverBackupDist);
          const wheelsReady =
            Math.abs(actor.steerAngle - targetSteer) < 0.26 || actor.bumpRecoverBackupDist > 0.15;
          let targetRevSpeed = 0;
          if (!railGateCap && !_behindCheckScratch.blocked && wheelsReady) {
            const taper = THREE.MathUtils.clamp(Math.sqrt(remBackup * 3.0), 0.35, 2.05);
            targetRevSpeed = -Math.min(2.05, taper);
          } else {
            brakingNow = true;
          }

          const desiredRevAccel = THREE.MathUtils.clamp(
            (targetRevSpeed - actor.signedSpeed) * 3.2,
            -3.0,
            3.2
          );
          actor.curAccel = THREE.MathUtils.damp(actor.curAccel, desiredRevAccel, 7.0, dt);
          nextSignedSpeed = THREE.MathUtils.clamp(actor.signedSpeed + actor.curAccel * dt, -2.15, 0.0);
          if (Math.abs(targetRevSpeed) < 0.02 && Math.abs(nextSignedSpeed) < 0.05) {
            nextSignedSpeed = 0;
            actor.curAccel = 0;
          }

          const prevX = actor.x;
          const prevZ = actor.z;
          const prevYaw = actor.yaw;
          const prevExcess = actor.phase === 'DRIVING_ROAD' ? carRoadEdgeExcess(prevX, prevZ, 4.75) : 0;
          const wheelCurv = stepAckermannPose(actor, nextSignedSpeed, actor.steerAngle, CAR_WHEELBASE, dt);
          const nextExcess = actor.phase === 'DRIVING_ROAD' ? carRoadEdgeExcess(actor.x, actor.z, 4.75) : 0;
          let hitCurb = false;
          if (nextExcess > prevExcess + 1e-4) {
            // Stop cleanly at curb without any sideways teleport!
            actor.x = prevX;
            actor.z = prevZ;
            actor.yaw = prevYaw;
            actor.fwdX = Math.sin(prevYaw);
            actor.fwdZ = Math.cos(prevYaw);
            nextSignedSpeed = 0;
            actor.curAccel = 0;
            hitCurb = true;
          }
          actor.bumpRecoverBackupDist += Math.hypot(actor.x - prevX, actor.z - prevZ);
          effectiveCurvature = wheelCurv;
          pitchTarget = THREE.MathUtils.clamp(-actor.curAccel * 0.005, -0.012, 0.014);

          const finishBackup =
            remBackup <= 0.06 ||
            actor.bumpRecoverTimer <= 0 ||
            hitCurb ||
            (_behindCheckScratch.blocked &&
              !_behindCheckScratch.moving &&
              actor.bumpRecoverBackupDist >= 0.35) ||
            actor.pathS <= 0.45;
          if (finishBackup) {
            const lookS = Math.min(activeTotalLen, actor.pathS + 6.5);
            sampleCarPath(activeSegs, lookS, _lookSampleScratch);
            actor.bumpRecoverSteerTarget = computePurePursuitSteer(
              actor.x,
              actor.z,
              actor.fwdX,
              actor.fwdZ,
              _lookSampleScratch.x,
              _lookSampleScratch.z,
              CAR_WHEELBASE,
              CAR_MAX_STEER_RAD
            );
            actor.bumpRecoverStage = 'pause';
            actor.bumpRecoverTimer = 0.38;
          }
        } else if (actor.bumpRecoverStage === 'pause') {
          // Realistic gear-shift stop while driver turns the front wheels toward the lane
          actor.bumpRecoverTimer = Math.max(0, actor.bumpRecoverTimer - dt);
          brakingNow = true;
          nextSignedSpeed = THREE.MathUtils.damp(actor.signedSpeed, 0, 8.5, dt);
          if (Math.abs(nextSignedSpeed) < 0.04) nextSignedSpeed = 0;
          actor.curAccel = 0;
          actor.steerAngle = slewSteerAngle(actor.steerAngle, actor.bumpRecoverSteerTarget, 2.2, dt);
          if (Math.abs(nextSignedSpeed) > 0.02) {
            stepAckermannPose(actor, nextSignedSpeed, actor.steerAngle, CAR_WHEELBASE, dt);
          }
          effectiveCurvature = 0;
          if (actor.bumpRecoverTimer <= 0 && Math.abs(nextSignedSpeed) < 0.06) {
            actor.bumpRecoverStage = 'forward';
            actor.bumpRecoverTimer = 8.5;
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
            (s, out) => sampleCarPath(activeSegs, s, out),
            _projSampleScratch
          );
          actor.pathS = projS;
          sampleCarPath(activeSegs, projS, _projSampleScratch);
          const pathRightX = -_projSampleScratch.fwdZ;
          const pathRightZ = _projSampleScratch.fwdX;
          const latErr =
            (actor.x - _projSampleScratch.x) * pathRightX +
            (actor.z - _projSampleScratch.z) * pathRightZ;

          const lookDist = THREE.MathUtils.clamp(
            4.6 + Math.abs(latErr) * 1.1 + curSpeedMag * 0.9,
            4.6,
            10.5
          );
          const rawLookS = actor.pathS + lookDist;
          let lookX: number;
          let lookZ: number;
          if (rawLookS <= activeTotalLen) {
            sampleCarPath(activeSegs, rawLookS, _lookSampleScratch);
            lookX = _lookSampleScratch.x;
            lookZ = _lookSampleScratch.z;
          } else {
            sampleCarPath(activeSegs, activeTotalLen, _lookSampleScratch);
            const extra = rawLookS - activeTotalLen;
            lookX = _lookSampleScratch.x + _lookSampleScratch.fwdX * extra;
            lookZ = _lookSampleScratch.z + _lookSampleScratch.fwdZ * extra;
          }

          const targetSteer = computePurePursuitSteer(
            actor.x,
            actor.z,
            actor.fwdX,
            actor.fwdZ,
            lookX,
            lookZ,
            CAR_WHEELBASE,
            CAR_MAX_STEER_RAD
          );
          actor.steerAngle = slewSteerAngle(actor.steerAngle, targetSteer, 2.2, dt);

          const wheelCurv = Math.tan(actor.steerAngle) / CAR_WHEELBASE;
          const latAccelSpeedCap = Math.sqrt(
            CAR_MAX_TURN_LAT_ACCEL / Math.max(Math.abs(wheelCurv), 1e-4)
          );
          let targetFwd = Math.min(desiredSpeedMag, 4.8, latAccelSpeedCap);
          if (yieldDecision.mustYield) {
            targetFwd = Math.min(targetFwd, yieldDecision.targetMaxSpeed);
            if (yieldDecision.urgentStop) targetFwd = 0;
            brakingNow = curSpeedMag > targetFwd + 0.2 || targetFwd <= 0.05;
          }

          const spdDiff = targetFwd - Math.max(0, actor.signedSpeed);
          const rawAccel =
            spdDiff >= 0
              ? THREE.MathUtils.clamp(spdDiff * 1.2, 0, 2.0)
              : THREE.MathUtils.clamp(spdDiff * 2.4, -5.0, 0);
          const maxJerk = yieldDecision.urgentStop ? 14.0 : 6.0;
          actor.curAccel += THREE.MathUtils.clamp(
            rawAccel - actor.curAccel,
            -maxJerk * dt,
            maxJerk * dt
          );
          nextSignedSpeed = THREE.MathUtils.clamp(
            Math.max(0, actor.signedSpeed) + actor.curAccel * dt,
            0,
            5.2
          );
          if (targetFwd <= 0.05 && nextSignedSpeed < 0.04) {
            nextSignedSpeed = 0;
            actor.curAccel = 0;
          }

          const prevX = actor.x;
          const prevZ = actor.z;
          const prevYaw = actor.yaw;
          const prevExcess = actor.phase === 'DRIVING_ROAD' ? carRoadEdgeExcess(prevX, prevZ, 4.75) : 0;
          stepAckermannPose(actor, nextSignedSpeed, actor.steerAngle, CAR_WHEELBASE, dt);
          const nextExcess = actor.phase === 'DRIVING_ROAD' ? carRoadEdgeExcess(actor.x, actor.z, 4.75) : 0;
          let hitCurb = false;
          if (nextExcess > prevExcess + 1e-4) {
            actor.x = prevX;
            actor.z = prevZ;
            actor.yaw = prevYaw;
            actor.fwdX = Math.sin(prevYaw);
            actor.fwdZ = Math.cos(prevYaw);
            nextSignedSpeed = 0;
            actor.curAccel = 0;
            hitCurb = true;
          }
          effectiveCurvature = wheelCurv;
          pitchTarget = THREE.MathUtils.clamp(-actor.curAccel * 0.0055, -0.014, 0.02);

          // Re-evaluate alignment after moving forward
          const postS = projectPointOntoPathWindow(
            actor.x,
            actor.z,
            Math.max(0, actor.pathS - 2.0),
            Math.min(activeTotalLen, actor.pathS + 6.0),
            (s, out) => sampleCarPath(activeSegs, s, out),
            _projSampleScratch
          );
          actor.pathS = postS;
          sampleCarPath(activeSegs, postS, _projSampleScratch);
          const postLatErr =
            (actor.x - _projSampleScratch.x) * -_projSampleScratch.fwdZ +
            (actor.z - _projSampleScratch.z) * _projSampleScratch.fwdX;
          const postYawErr = wrapAngleRad(
            actor.yaw - Math.atan2(_projSampleScratch.fwdX, _projSampleScratch.fwdZ)
          );

          if (
            hitCurb &&
            Math.abs(postLatErr) > 0.65 &&
            Math.abs(postYawErr) > 0.3 &&
            actor.bumpRecoverRetries < 2
          ) {
            // Execute one more short K-turn backup pass if still pinched at an awkward angle
            actor.bumpRecoverRetries++;
            actor.bumpRecoverStage = 'backup';
            actor.bumpRecoverBackupDist = 0;
            actor.bumpRecoverTargetBackup = 2.4;
            actor.bumpRecoverTimer = 3.2;
          } else if (
            (Math.abs(postLatErr) < 0.11 && Math.abs(postYawErr) < 0.065) ||
            actor.bumpRecoverTimer <= 0 ||
            actor.pathS >= activeTotalLen - 0.2
          ) {
            actor.bumpRecoverStage = 'none';
            actor.bumpOffsetX = actor.x - _projSampleScratch.x;
            actor.bumpOffsetZ = actor.z - _projSampleScratch.z;
            actor.bumpYawOffset = postYawErr;
          }
        }
      } else if (actor.evadeStage === 'backup') {
        // Stage 1: Smoothly back up ~2.2-2.6m while cutting front wheels opposite to swing nose around blocker
        actor.evadeTimer = Math.max(0, actor.evadeTimer - dt);
        const targetRev = -2.05;
        const desiredRevAccel = THREE.MathUtils.clamp((targetRev - actor.signedSpeed) * 2.8, -3.0, 2.8);
        actor.curAccel = THREE.MathUtils.damp(actor.curAccel, desiredRevAccel, 7.0, dt);
        nextSignedSpeed = THREE.MathUtils.clamp(actor.signedSpeed + actor.curAccel * dt, -2.25, 1.0);
        steerOverride = -actor.evadeDir * 0.42;
        // Speed-coupled lateral drift & nose angle so car never slides laterally when stopped
        const revSpeedAbs = Math.max(0, -nextSignedSpeed);
        const desiredEvadeLat = actor.evadeDir * 0.35;
        const latErr = desiredEvadeLat - actor.evadeLatOffset;
        const targetLatVel = THREE.MathUtils.clamp(
          latErr * 1.6,
          -revSpeedAbs * 0.24,
          revSpeedAbs * 0.24
        );
        actor.evadeLatVel += THREE.MathUtils.clamp(
          targetLatVel - actor.evadeLatVel,
          -1.8 * dt,
          1.8 * dt
        );
        actor.evadeLatOffset += actor.evadeLatVel * dt;
        const desiredEvadeYaw = -actor.evadeDir * 0.14 * THREE.MathUtils.clamp(Math.abs(actor.evadeLatOffset) / 0.35, 0, 1);
        actor.evadeYawOffset = THREE.MathUtils.damp(actor.evadeYawOffset, desiredEvadeYaw, 3.8, dt);
        pitchTarget = 0.012;
        if (actor.evadeTimer <= 0 || actor.pathS <= 0.45) {
          actor.evadeStage = 'steer_around';
          actor.evadeTimer = 5.4;
          actor.evadeLatVel = 0;
        }
      } else if (actor.evadeStage === 'steer_around') {
        // Stage 2: Drive forward while smoothly steering laterally around the obstacle, then merge back into lane
        actor.evadeTimer = Math.max(0, actor.evadeTimer - dt);
        const passSpeedCap = Math.min(desiredSpeedMag, 6.2);
        let targetFwd = passSpeedCap;
        // Still brake smoothly if a fast streetcar or immediate dead-ahead obstacle crosses the new offset path
        if (
          yieldDecision.mustYield &&
          (yieldDecision.blockerKind === 'streetcar' || yieldDecision.urgentStop)
        ) {
          targetFwd = Math.min(targetFwd, yieldDecision.targetMaxSpeed);
          brakingNow = curSpeedMag > targetFwd + 0.25;
        }

        const spdDiff = targetFwd - actor.signedSpeed;
        const rawAccel =
          spdDiff >= 0
            ? THREE.MathUtils.clamp(spdDiff * 1.35, 0, 2.2)
            : THREE.MathUtils.clamp(spdDiff * 2.1, -4.4, 0);
        actor.curAccel = THREE.MathUtils.damp(actor.curAccel, rawAccel, 6.0, dt);
        nextSignedSpeed = THREE.MathUtils.clamp(actor.signedSpeed + actor.curAccel * dt, -0.5, 6.8);
        if (nextSignedSpeed < 0 && targetFwd >= 0 && actor.curAccel > 0) {
          // Smoothly cross zero from reverse to forward without stalling
          nextSignedSpeed = Math.min(0.4, actor.signedSpeed + Math.max(actor.curAccel, 1.8) * dt);
        }

        const fwdSpeedPos = Math.max(0, nextSignedSpeed);
        const onCurve = Math.abs(_sampleScratch.curvature) > 0.02;
        const mergeNow = actor.evadeTimer < 1.5 || remDist < 8.5 || onCurve;
        const desiredLat = mergeNow ? 0 : actor.evadeLatTarget;
        const latErr = desiredLat - actor.evadeLatOffset;
        // Smooth, acceleration-limited & speed-coupled lane change (never slides sideways when slow/stopped)
        const maxLatVel = Math.min(fwdSpeedPos * 0.34, 1.85);
        const targetLatVel = THREE.MathUtils.clamp(latErr * 1.35, -maxLatVel, maxLatVel);
        const prevLatVel = actor.evadeLatVel;
        const maxLatAccel = 1.65;
        actor.evadeLatVel += THREE.MathUtils.clamp(
          targetLatVel - actor.evadeLatVel,
          -maxLatAccel * dt,
          maxLatAccel * dt
        );
        actor.evadeLatOffset += actor.evadeLatVel * dt;
        const latAccelEvade = (actor.evadeLatVel - prevLatVel) / Math.max(dt, 1e-3);
        const yawTarget =
          fwdSpeedPos > 0.2
            ? THREE.MathUtils.clamp(-Math.atan2(actor.evadeLatVel, fwdSpeedPos), -0.32, 0.32)
            : 0;
        actor.evadeYawOffset = THREE.MathUtils.damp(actor.evadeYawOffset, yawTarget, 5.5, dt);
        const evadeCurv =
          fwdSpeedPos > 0.4
            ? THREE.MathUtils.clamp(-latAccelEvade / Math.max(fwdSpeedPos * fwdSpeedPos, 1.0), -0.18, 0.18)
            : 0;
        effectiveCurvature = _sampleScratch.curvature + evadeCurv;
        steerOverride = THREE.MathUtils.clamp(
          Math.atan(CAR_WHEELBASE * effectiveCurvature) + yawTarget * 0.45,
          -CAR_MAX_STEER_RAD,
          CAR_MAX_STEER_RAD
        );
        pitchTarget = THREE.MathUtils.clamp(-actor.curAccel * 0.006, -0.015, 0.02);

        if (actor.evadeTimer <= 0 && Math.abs(actor.evadeLatOffset) < 0.08) {
          actor.evadeStage = 'none';
          actor.evadeLatOffset = 0;
          actor.evadeLatVel = 0;
          actor.evadeYawOffset = 0;
          actor.evadeCooldown = 4.0;
          actor.yieldBlockedTimer = 0;
        }
      } else {
        // Unified smooth C1 jerk-limited forward driving & graceful braking
        const prevGear = actor.gear;
        if (curSpeedMag < 3.4) actor.gear = 1;
        else if (curSpeedMag < 6.8) actor.gear = 2;
        else actor.gear = 3;
        if (actor.gear !== prevGear && actor.gear > prevGear) {
          actor.shiftEngageTimer = 0.24;
        }
        if (actor.shiftEngageTimer > 0) {
          actor.shiftEngageTimer = Math.max(0, actor.shiftEngageTimer - dt);
        }

        const spdError = effectiveTargetSpeed - curSpeedMag;
        const railUrgent = Boolean(railGateCap?.urgentStop);
        let targetAccel: number;
        if (yieldDecision.urgentStop && actor.yielding) {
          brakingNow = true;
          targetAccel = railUrgent
            ? -THREE.MathUtils.clamp(3.6 + curSpeedMag * 1.45, 3.6, 9.0)
            : -THREE.MathUtils.clamp(1.6 + curSpeedMag * 1.15, 1.6, 6.8);
          targetSqueal =
            curSpeedMag > 0.55 ? THREE.MathUtils.clamp((curSpeedMag / 6.5) * 0.65, 0, 0.7) : 0;
        } else if (spdError < -0.06) {
          brakingNow = spdError < -0.22 || actor.yielding;
          const excess = -spdError;
          targetAccel = -THREE.MathUtils.clamp(excess * 2.4, 0.2, actor.yielding ? 4.4 : 3.6);
          if (actor.yielding && curSpeedMag > 0.55 && excess > 1.4) {
            targetSqueal = THREE.MathUtils.clamp(((excess - 1.4) / 5.5) * 0.45, 0, 0.45);
          }
        } else if (spdError > 0.04) {
          const gearAccel = actor.gear === 1 ? 2.25 : actor.gear === 2 ? 1.85 : 1.45;
          targetAccel = THREE.MathUtils.clamp(spdError * 0.95, 0, gearAccel);
        } else {
          targetAccel = 0;
        }

        // Gently ease braking pressure right as the car comes to a complete halt (skip for urgent rail gates)
        if (!railUrgent && targetAccel < 0 && effectiveTargetSpeed <= 0.05 && curSpeedMag < 0.7) {
          targetAccel = Math.max(targetAccel, -(0.6 + curSpeedMag * 2.8));
        }

        // Jerk-limit acceleration so transitions between cruise, braking, and launch are silky smooth
        const maxJerk = railUrgent
          ? 36.0
          : yieldDecision.urgentStop && actor.yielding
            ? 12.0
            : targetAccel < actor.curAccel
              ? 7.0
              : 5.2;
        const maxDeltaAccel = maxJerk * dt;
        const dAccel = THREE.MathUtils.clamp(
          targetAccel - actor.curAccel,
          -maxDeltaAccel,
          maxDeltaAccel
        );
        actor.curAccel += dAccel;
        if (railUrgent && curSpeedMag > 0.05) {
          actor.curAccel = Math.min(actor.curAccel, -3.5);
        }

        let nextSpeedMag = THREE.MathUtils.clamp(curSpeedMag + actor.curAccel * dt, 0, 10.8);
        if (
          (effectiveTargetSpeed <= 0.05 && nextSpeedMag < 0.04) ||
          (railUrgent && railGateCap!.distToStop <= 0.65 && curSpeedMag < 0.4)
        ) {
          nextSpeedMag = 0;
          actor.curAccel = 0;
        }
        nextSignedSpeed = nextSpeedMag;

        // Speed-coupled settling of any residual evade offset (zero lateral slip when stationary)
        if (Math.abs(actor.evadeLatOffset) > 1e-4) {
          const settleLambda = nextSpeedMag * 1.1;
          actor.evadeLatOffset = THREE.MathUtils.damp(actor.evadeLatOffset, 0, settleLambda, dt);
          actor.evadeYawOffset = THREE.MathUtils.damp(actor.evadeYawOffset, 0, settleLambda * 1.4, dt);
          if (Math.abs(actor.evadeLatOffset) < 0.005) {
            actor.evadeLatOffset = 0;
            actor.evadeYawOffset = 0;
          }
        } else {
          actor.evadeYawOffset = THREE.MathUtils.damp(actor.evadeYawOffset, 0, 5.5, dt);
        }
        actor.evadeLatVel = 0;

        // Proportional nose-dive under braking & gentle rear squat under acceleration
        pitchTarget = THREE.MathUtils.clamp(-actor.curAccel * 0.0055, -0.014, 0.024);
        if (brakingNow && curSpeedMag > 0.3) {
          actor.brakePhase += dt * 7.0;
          jerkyPulse = 0.25 + 0.15 * Math.sin(actor.yieldPhase * 4.2);
          bounceTarget = -0.004 * THREE.MathUtils.clamp(-actor.curAccel / 3.5, 0, 1);
        }
      }

      const nextSpeedMag = Math.abs(nextSignedSpeed);
      actor.enginePhase += dt * (1.4 + nextSpeedMag * 0.26);
      actor.swayPhase += dt * (1.25 + nextSpeedMag * 0.18);
      actor.roadJigglePhase += dt * (3.2 + nextSpeedMag * 0.95);
      if (actor.yielding) actor.yieldPhase += dt;
      actor.yieldJerkPulse = jerkyPulse;
      actor.isBraking = brakingNow;
      actor.brakeSqueal = THREE.MathUtils.damp(actor.brakeSqueal, targetSqueal, 10.0, dt);

      const gearTop = actor.gear === 1 ? 3.8 : actor.gear === 2 ? 7.2 : 10.8;
      const gearMin = actor.gear === 1 ? 0.0 : actor.gear === 2 ? 3.0 : 6.4;
      const rpmNorm = THREE.MathUtils.clamp(
        (nextSpeedMag - gearMin) / Math.max(0.5, gearTop - gearMin),
        0.16,
        0.92
      );
      actor.engineRpm = THREE.MathUtils.damp(actor.engineRpm, rpmNorm, 6.5, dt);

      actor.signedSpeed = nextSignedSpeed;
      if (!poseManagedByRecovery) {
        // Preserve exact pathS progression without phase-start clamping jumps!
        const minPathS = actor.evadeStage === 'backup' ? 0.35 : 0.0;
        actor.pathS = Math.max(minPathS, actor.pathS + nextSignedSpeed * dt);
      }
      actor.wheelRot += (nextSignedSpeed * dt) / 0.37;

      // Streetcar & Silver Zephyr train physical collision check
      let bumpedThisStep = false;
      const trainHit = evalWestRailTrainCollision(
        actor.x,
        actor.z,
        actor.fwdX,
        actor.fwdZ,
        CAR_HALF_LEN,
        CAR_HALF_WIDTH,
        elapsed
      );
      if (trainHit) {
        bumpedThisStep = true;
        actor.evadeStage = 'none';
        actor.evadeTimer = 0;
        actor.evadeLatOffset = 0;
        actor.evadeLatVel = 0;
        actor.evadeYawOffset = 0;
        actor.bumpOffsetX = 0;
        actor.bumpOffsetZ = 0;
        actor.bumpYawOffset = 0;
        actor.bumpRecoverStage = 'stun';
        actor.bumpRecoverRetries = 0;
        const alongPush = actor.fwdX * trainHit.pushDirX;
        if (alongPush < 0) {
          // Head-on / angled hit into the Silver Zephyr: stop immediately and bounce backward!
          actor.x += trainHit.pushDirX * (trainHit.overlapX + 0.45);
          actor.signedSpeed = -THREE.MathUtils.clamp(3.2 + trainHit.trainSpeed * 0.22, 3.2, 5.6);
          actor.bumpVelX = trainHit.pushDirX * THREE.MathUtils.clamp(2.4 + trainHit.trainSpeed * 0.2, 2.4, 5.0);
          actor.bumpVelZ = -trainHit.trainDir * Math.min(2.6, trainHit.trainSpeed * 0.14);
          actor.bumpPitchImpulse = -0.105;
        } else {
          // Clipped while clearing the tracks: shove clear off the rails and stop!
          actor.x += trainHit.pushDirX * (trainHit.overlapX + 0.48);
          actor.bumpVelX = trainHit.pushDirX * THREE.MathUtils.clamp(4.8 + trainHit.trainSpeed * 0.3, 4.8, 9.2);
          actor.bumpVelZ = -trainHit.trainDir * Math.min(3.0, trainHit.trainSpeed * 0.16);
          actor.signedSpeed = 0;
          actor.bumpPitchImpulse = 0.065;
        }
        actor.bumpRollImpulse = trainHit.pushDirX * 0.18;
        actor.bumpYawVel = trainHit.trainDir * trainHit.pushDirX * 1.45;
        actor.bumpStunTimer = 1.25;
        actor.curAccel = 0;
        actor.brakeSqueal = 1.0;
        actor.bumpCount++;
        poseManagedByRecovery = true;
      }

      for (let oi = 0; !bumpedThisStep && oi < _allObstaclesScratch.length; oi++) {
        const obs = _allObstaclesScratch[oi];
        if (obs.kind !== 'streetcar' || obs.speedMps <= 0.25) continue;
        const dx = actor.x - obs.x;
        const dz = actor.z - obs.z;
        if (dx * dx + dz * dz > 14.5 * 14.5) continue;
        const scFwdX = obs.fwdX;
        const scFwdZ = obs.fwdZ;
        const scSideX = -scFwdZ;
        const scSideZ = scFwdX;
        const relAlong = dx * scFwdX + dz * scFwdZ;
        const relLat = dx * scSideX + dz * scSideZ;
        const dotFF = Math.abs(actor.fwdX * scFwdX + actor.fwdZ * scFwdZ);
        const dotFS = Math.abs(actor.fwdX * scSideX + actor.fwdZ * scSideZ);
        const carHalfAlong = CAR_HALF_LEN * dotFF + CAR_HALF_WIDTH * dotFS;
        const carHalfLat = CAR_HALF_LEN * dotFS + CAR_HALF_WIDTH * dotFF;
        const overlapAlong = obs.halfLen + carHalfAlong + 0.16 - Math.abs(relAlong);
        const overlapLat = obs.halfWidth + carHalfLat + 0.2 - Math.abs(relLat);
        if (overlapAlong > 0 && overlapLat > 0) {
          bumpedThisStep = true;
          actor.evadeStage = 'none';
          actor.evadeTimer = 0;
          actor.evadeLatOffset = 0;
          actor.evadeLatVel = 0;
          actor.evadeYawOffset = 0;
          actor.bumpOffsetX = 0;
          actor.bumpOffsetZ = 0;
          actor.bumpYawOffset = 0;
          actor.bumpRecoverStage = 'stun';
          actor.bumpRecoverRetries = 0;
          const pushSide = relLat >= -0.05 ? 1 : -1;
          const sep = overlapLat + 0.32;
          actor.x += scSideX * pushSide * sep;
          actor.z += scSideZ * pushSide * sep;
          clampCarToRoadCorridor(
            actor.x,
            actor.z,
            _sampleScratch,
            actor.phase,
            4.85,
            _roadClampScratch
          );
          actor.x = _roadClampScratch.x;
          actor.z = _roadClampScratch.z;
          const shoveSpeed = THREE.MathUtils.clamp(5.2 + obs.speedMps * 0.7, 5.8, 11.5);
          actor.bumpVelX = scSideX * pushSide * shoveSpeed + scFwdX * obs.speedMps * 0.35;
          actor.bumpVelZ = scSideZ * pushSide * shoveSpeed + scFwdZ * obs.speedMps * 0.35;
          actor.bumpYawVel = pushSide * (relAlong >= 0 ? -2.4 : 1.9);
          actor.bumpRollImpulse = pushSide * 0.16;
          actor.bumpPitchImpulse = 0.055;
          actor.bumpStunTimer = 0.75;
          actor.signedSpeed *= 0.3;
          actor.curAccel = 0;
          actor.brakeSqueal = Math.max(actor.brakeSqueal, 0.94);
          actor.bumpCount++;
          poseManagedByRecovery = true;
          break;
        }
      }

      actor.bumpRollImpulse *= Math.exp(-4.5 * dt);
      actor.bumpPitchImpulse *= Math.exp(-5.0 * dt);
      // Tiny post-recovery residual (< 0.11m) damps strictly proportional to rolling speed (zero crab-walk when stopped)
      if (!poseManagedByRecovery && !bumpedThisStep) {
        if (nextSpeedMag > 0.05) {
          const recLambda = nextSpeedMag * 1.5;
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

      // Plush, low-frequency 1930s suspension sway & gentle cobblestone undulation (aliasing-free!)
      const moveNorm = THREE.MathUtils.clamp(nextSpeedMag / 7.5, 0, 1);
      const driveActive = nextSpeedMag > 0.12 ? THREE.MathUtils.smoothstep(nextSpeedMag, 0.12, 2.5) : 0;
      const swayRoll =
        (0.013 * Math.sin(actor.swayPhase) +
          0.005 * Math.sin(actor.swayPhase * 1.72 + 1.1)) *
        driveActive;
      const jiggleY =
        (0.011 * Math.sin(actor.roadJigglePhase) +
          0.005 * Math.sin(actor.roadJigglePhase * 1.63 + 0.7)) *
        moveNorm;
      const jigglePitch =
        (0.007 * Math.sin(actor.roadJigglePhase * 0.85 + 0.4) +
          0.003 * Math.sin(actor.roadJigglePhase * 1.52)) *
        moveNorm;
      const jiggleRoll = 0.005 * Math.sin(actor.roadJigglePhase * 1.18 + 2.0) * moveNorm;
      const latJiggleTarget = 0.011 * Math.sin(actor.swayPhase * 1.35 + 0.5) * moveNorm;

      actor.smoothCurvature = THREE.MathUtils.damp(
        actor.smoothCurvature,
        effectiveCurvature,
        6.0,
        dt
      );
      // True centripetal lateral acceleration a_lat = v^2 * kappa; positive (+left turn) rolls roof outward (+Z -> right)
      const rawLatAccel = nextSpeedMag * nextSpeedMag * actor.smoothCurvature;
      actor.smoothLatAccel = THREE.MathUtils.damp(actor.smoothLatAccel, rawLatAccel, 5.2, dt);
      const cornerRoll = THREE.MathUtils.clamp(actor.smoothLatAccel * 0.022, -0.062, 0.062);
      rollTarget = cornerRoll + swayRoll + jiggleRoll + actor.bumpRollImpulse;
      actor.bodyPitchRad = THREE.MathUtils.damp(
        actor.bodyPitchRad,
        pitchTarget + jigglePitch + actor.bumpPitchImpulse,
        6.5,
        dt
      );
      actor.bodyRollRad = THREE.MathUtils.damp(actor.bodyRollRad, rollTarget, 6.2, dt);
      actor.bodyBounceY = THREE.MathUtils.damp(actor.bodyBounceY, bounceTarget + jiggleY, 7.5, dt);
      actor.bodyLatJiggle = THREE.MathUtils.damp(actor.bodyLatJiggle, latJiggleTarget, 6.5, dt);

      const wasMoving = actor.wasMovingLastStep;
      actor.wasMovingLastStep = nextSpeedMag > 0.25;
      if (wasMoving && nextSpeedMag <= 0.12 && brakingNow) {
        actor.haltReboundTimer = 0.55;
      }

      const phaseEndMargin = actor.phase === 'ENTERING_HOTEL' ? 0.02 : 0.0;
      if (
        !poseManagedByRecovery &&
        actor.pathS >= activeTotalLen - phaseEndMargin &&
        actor.evadeStage !== 'backup'
      ) {
        const overshoot = Math.max(0, actor.pathS - activeTotalLen);
        if (actor.phase === 'LEAVING_HOTEL') {
          actor.phase = 'DRIVING_ROAD';
          actor.pathS = overshoot;
        } else if (actor.phase === 'DRIVING_ROAD') {
          actor.phase = 'ENTERING_HOTEL';
          actor.pathS = overshoot;
          actor.evadeStage = 'none';
          actor.evadeLatOffset = 0;
          actor.evadeLatVel = 0;
          actor.evadeYawOffset = 0;
        } else if (actor.phase === 'ENTERING_HOTEL') {
          const arrivedBay = actor.destBay ?? actor.originBay;
          targetedBayIds.delete(arrivedBay.id);
          occupiedBayIds.add(arrivedBay.id);
          actor.originBay = arrivedBay;
          actor.destBay = null;
          actor.phase = 'PARKED_AT_HOTEL';
          actor.pathS = 0;
          actor.x = arrivedBay.parkX;
          actor.y = arrivedBay.parkY + getCountryTerrainHeightAt(seed, arrivedBay.parkX, arrivedBay.parkZ);
          actor.z = arrivedBay.parkZ;
          actor.fwdX = arrivedBay.parkFwdX;
          actor.fwdZ = arrivedBay.parkFwdZ;
          actor.yaw = Math.atan2(arrivedBay.parkFwdX, arrivedBay.parkFwdZ);
          actor.signedSpeed = 0;
          actor.curAccel = 0;
          actor.smoothCurvature = 0;
          actor.smoothLatAccel = 0;
          actor.smoothYieldCap = 12.0;
          actor.hasMoved = true;
          actor.completedTrips++;
          actor.evadeStage = 'none';
          actor.evadeLatOffset = 0;
          actor.evadeLatVel = 0;
          actor.evadeYawOffset = 0;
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
          // Cars only stop for 30s at a time at hotels!
          const dwellDur = CAR_MIN_HOTEL_DWELL_SEC;
          actor.dwellRemaining = dwellDur;
          actor.lastDwellDuration = dwellDur;
          actor.haltReboundTimer = 0.55;
          continue;
        }
      }

      if (poseManagedByRecovery) {
        sampleCarPath(activeSegs, actor.pathS, _sampleScratch);
        actor.y = computeCarGroundY(actor.x, actor.z, _sampleScratch.y);
      } else {
        const postSegs =
          actor.phase === 'LEAVING_HOTEL'
            ? actor.leaveSegments
            : actor.phase === 'DRIVING_ROAD'
            ? actor.roadSegments
            : actor.enterSegments;
        sampleCarPath(postSegs, actor.pathS, _sampleScratch);
        const baseSideX = -_sampleScratch.fwdZ;
        const baseSideZ = _sampleScratch.fwdX;
        let nextX = _sampleScratch.x + baseSideX * actor.evadeLatOffset + actor.bumpOffsetX;
        let nextZ = _sampleScratch.z + baseSideZ * actor.evadeLatOffset + actor.bumpOffsetZ;
        // Keep evasive/bumped cars safely inside clear road asphalt during DRIVING_ROAD
        if (
          actor.phase === 'DRIVING_ROAD' &&
          (Math.abs(actor.evadeLatOffset) > 0.01 || Math.abs(actor.bumpOffsetX) + Math.abs(actor.bumpOffsetZ) > 0.01) &&
          Math.abs(_sampleScratch.curvature) < 0.02
        ) {
          const maxRoadLat = Math.abs(actor.bumpOffsetX) + Math.abs(actor.bumpOffsetZ) > 0.1 ? 4.85 : 4.45;
          clampCarToRoadCorridor(nextX, nextZ, _sampleScratch, actor.phase, maxRoadLat, _roadClampScratch);
          nextX = _roadClampScratch.x;
          nextZ = _roadClampScratch.z;
        }
        actor.x = nextX;
        actor.y = computeCarGroundY(nextX, nextZ, _sampleScratch.y);
        actor.z = nextZ;
        const baseYaw = Math.atan2(_sampleScratch.fwdX, _sampleScratch.fwdZ);
        const targetYaw = baseYaw + actor.evadeYawOffset + actor.bumpYawOffset;
        const yawDiff = Math.atan2(Math.sin(targetYaw - actor.yaw), Math.cos(targetYaw - actor.yaw));
        // Smooth shortest-angle heading damping eliminates micro-kinks at segment transitions & evades
        const yawLambda = 12.5;
        actor.yaw += yawDiff * (1 - Math.exp(-yawLambda * dt));
        actor.fwdX = Math.sin(actor.yaw);
        actor.fwdZ = Math.cos(actor.yaw);
        const targetSteer =
          steerOverride !== null
            ? steerOverride
            : THREE.MathUtils.clamp(
                Math.atan(CAR_WHEELBASE * actor.smoothCurvature),
                -CAR_MAX_STEER_RAD,
                CAR_MAX_STEER_RAD
              );
        actor.steerAngle = slewSteerAngle(actor.steerAngle, targetSteer, 2.4, dt);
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
  ): DrivingCarAudioStatus {
    stepPhysics(delta, elapsed, playerPos, externalObstacles);

    const hideForHotel = Boolean(options?.hideForHotel);
    lastHideForHotel = hideForHotel;
    const status: DrivingCarAudioStatus = {
      nearestDist: 9999,
      engineIntensity: 0,
      engineRpm: 0,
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
      const dy = actor.y + 1.0 - playerPos.y;
      const dz = actor.z - playerPos.z;
      const dist = Math.hypot(dx, dy * 1.4, dz);

      if (dist < status.nearestDist) status.nearestDist = dist;

      if (!hideForHotel && dist < 72.0) {
        const prox = THREE.MathUtils.clamp(1 - dist / 72.0, 0, 1);
        const movingFactor =
          actor.phase === 'PARKED_AT_HOTEL'
            ? 0.06
            : THREE.MathUtils.clamp(0.22 + Math.abs(actor.signedSpeed) / 10.8, 0.2, 0.85);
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
          status.enginePan = pan;
        }
        const brkScore = prox * actor.brakeSqueal;
        if (brkScore > bestBrakeScore) {
          bestBrakeScore = brkScore;
          status.brakeSqueal = THREE.MathUtils.clamp(brkScore, 0, 1);
          status.brakePan = pan;
        }
      }

      _sphereScratch.center.set(actor.x, actor.y + 1.0, actor.z);
      _sphereScratch.radius = 3.8;
      let inRangeAndFrustum =
        !hideForHotel &&
        dist < 210 &&
        (dist < 56 || frustum.intersectsSphere(_sphereScratch));
      if (!inRangeAndFrustum && !hideForHotel && dist < 95) {
        // Keep cars active when their forward headlight cone sweeps into the camera frustum
        _sphereScratch.center.set(
          actor.x + actor.fwdX * 15.0,
          actor.y + 0.5,
          actor.z + actor.fwdZ * 15.0
        );
        _sphereScratch.radius = 16.0;
        inRangeAndFrustum = frustum.intersectsSphere(_sphereScratch);
      }

      slot.visible = inRangeAndFrustum;
      slot.root.visible = inRangeAndFrustum;
      if (!inRangeAndFrustum) continue;

      slot.root.position.set(actor.x, actor.y, actor.z);
      slot.root.rotation.y = actor.yaw;
      slot.root.rotation.x = 0;

      slot.bodyPivot.position.set(actor.bodyLatJiggle, BODY_PIVOT_Y + actor.bodyBounceY, 0);
      slot.bodyPivot.rotation.set(actor.bodyPitchRad, 0, actor.bodyRollRad);

      // Front-hinged rear doors swing cleanly outward!
      slot.rearDoorL.rotation.y = -actor.doorOpenL * 1.08;
      slot.rearDoorR.rotation.y = actor.doorOpenR * 1.08;

      slot.steerFL.rotation.y = actor.steerAngle;
      slot.steerFR.rotation.y = actor.steerAngle;
      slot.wheelFL.rotation.x = actor.wheelRot;
      slot.wheelFR.rotation.x = actor.wheelRot;
      slot.wheelRL.rotation.x = actor.wheelRot;
      slot.wheelRR.rotation.x = actor.wheelRot;

      const bMat = actor.isBraking ? brakeOnMat : brakeIdleMat;
      slot.brakeLampL.material = bMat;
      slot.brakeLampR.material = bMat;

      for (let m = 0; m < slot.bodyVariantMeshes.length; m++) {
        slot.bodyVariantMeshes[m].mesh.visible =
          slot.bodyVariantMeshes[m].variant === actor.variantIdx;
      }
      for (let m = 0; m < slot.doorLVariantMeshes.length; m++) {
        slot.doorLVariantMeshes[m].mesh.visible =
          slot.doorLVariantMeshes[m].variant === actor.variantIdx;
      }
      for (let m = 0; m < slot.doorRVariantMeshes.length; m++) {
        slot.doorRVariantMeshes[m].mesh.visible =
          slot.doorRVariantMeshes[m].variant === actor.variantIdx;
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
      const ly = 0.87 - BODY_PIVOT_Y;
      const lz = 2.18;
      hl.origin.set(
        m[4] * ly + m[8] * lz + m[12],
        m[5] * ly + m[9] * lz + m[13],
        m[6] * ly + m[10] * lz + m[14]
      );
      hl.direction
        .set(m[8] - m[4] * 0.055, m[9] - m[5] * 0.055, m[10] - m[6] * 0.055)
        .normalize();
      hl.intensity = actor.phase === 'PARKED_AT_HOTEL' ? 1.25 : 2.4;
      out.push(hl);
    }
  }

  function getActiveVehicleObstacles(out: TrafficVehicleObstacle[]): void {
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const obs = _selfObsPool[i];
      obs.id = `car_${a.id}`;
      obs.x = a.x;
      obs.z = a.z;
      obs.fwdX = a.fwdX;
      obs.fwdZ = a.fwdZ;
      obs.halfLen = CAR_HALF_LEN;
      obs.halfWidth = CAR_HALF_WIDTH;
      obs.speedMps = Math.abs(a.signedSpeed);
      obs.priority = 1;
      out.push(obs);
    }
  }

  const labelForCar = (a: CarActorState): string =>
    a.isTaxi ? '1930s Checker Cab' : '1930s Art Deco Sedan';

  function findNearestCar(
    px: number,
    pz: number,
    maxDist: number
  ): { carId: number; distance: number; seatSide: -1 | 1 } | null {
    let best: { carId: number; distance: number; seatSide: -1 | 1 } | null = null;
    let bestD2 = maxDist * maxDist;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const dx = px - a.x;
      const dz = pz - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= bestD2) continue;
      bestD2 = d2;
      const relLat = dx * -a.fwdZ + dz * a.fwdX;
      best = { carId: a.id, distance: Math.sqrt(d2), seatSide: relLat >= 0 ? 1 : -1 };
    }
    return best;
  }

  function findBoardableCarNear(
    px: number,
    pz: number,
    footY: number
  ): CarBoardCandidate | null {
    if (footY < -0.5 || footY > 2.2) return null;
    let best: CarBoardCandidate | null = null;
    let bestDist = Infinity;

    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const speedAbs = Math.abs(a.signedSpeed);
      if (speedAbs > 3.2) continue;
      if (Math.abs(footY - a.y) > 1.4) continue;

      const dx = px - a.x;
      const dz = pz - a.z;
      if (dx * dx + dz * dz > 4.6 * 4.6) continue;

      const sideX = -a.fwdZ;
      const sideZ = a.fwdX;
      const relAlong = dx * a.fwdX + dz * a.fwdZ;
      const relLat = dx * sideX + dz * sideZ;

      // Must be near the rear passenger door zone (z ∈ [-2.0..+0.4], side within 2.5m)
      const clampedAlong = THREE.MathUtils.clamp(relAlong, -1.25, -0.25);
      const clampedLat = THREE.MathUtils.clamp(relLat, -0.96, 0.96);
      const dDoor = Math.hypot(relAlong - clampedAlong, relLat - clampedLat);
      if (relAlong > 0.75 || dDoor > 2.2) continue;

      if (dDoor < bestDist) {
        bestDist = dDoor;
        best = {
          carId: a.id,
          seatSide: relLat >= 0 ? 1 : -1,
          distance: dDoor,
          speedMps: speedAbs,
          vehicleLabel: labelForCar(a),
          destHotelName: (a.destBay ?? a.originBay).hotelName,
        };
      }
    }
    return best;
  }

  function getCarRiderStateById(
    carId: number,
    out?: CarRiderState
  ): CarRiderState | null {
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (a.id !== carId) continue;
      const target: CarRiderState = out ?? {
        carId: a.id,
        x: 0,
        y: 0,
        z: 0,
        fwdX: 0,
        fwdZ: 1,
        yaw: 0,
        bodyPitchRad: 0,
        bodyRollRad: 0,
        bodyBounceY: 0,
        signedSpeed: 0,
        phase: a.phase,
        vehicleLabel: '',
        originHotelName: '',
        destHotelName: '',
      };
      target.carId = a.id;
      target.x = a.x;
      target.y = a.y;
      target.z = a.z;
      target.fwdX = a.fwdX;
      target.fwdZ = a.fwdZ;
      target.yaw = a.yaw;
      target.bodyPitchRad = a.bodyPitchRad;
      target.bodyRollRad = a.bodyRollRad;
      target.bodyBounceY = a.bodyBounceY;
      target.signedSpeed = a.signedSpeed;
      target.phase = a.phase;
      target.vehicleLabel = labelForCar(a);
      target.originHotelName = a.originBay.hotelName;
      target.destHotelName = (a.destBay ?? a.originBay).hotelName;
      return target;
    }
    return null;
  }

  const _tiltYawQ = new THREE.Quaternion();
  const _tiltYawInvQ = new THREE.Quaternion();
  const _tiltBodyQ = new THREE.Quaternion();
  const _tiltEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const _tiltYAxis = new THREE.Vector3(0, 1, 0);

  function computeCarSeatEyeWorld(
    carId: number,
    relLat: number,
    out: THREE.Vector3
  ): boolean {
    for (let i = 0; i < actors.length; i++) {
      if (actors[i].id !== carId) continue;
      const actor = actors[i];
      const slot = visualSlots[i];
      slot.root.position.set(actor.x, actor.y, actor.z);
      slot.root.rotation.y = actor.yaw;
      slot.root.rotation.x = 0;
      slot.bodyPivot.position.set(actor.bodyLatJiggle, BODY_PIVOT_Y + actor.bodyBounceY, 0);
      slot.bodyPivot.rotation.set(actor.bodyPitchRad, 0, actor.bodyRollRad);
      slot.root.updateMatrixWorld(true);
      // side = (-fwdZ, fwdX) corresponds to local -X in root/bodyPivot space
      out.set(-relLat, CAR_REAR_SEAT_EYE_Y - BODY_PIVOT_Y, CAR_REAR_SEAT_ALONG);
      slot.bodyPivot.localToWorld(out);
      return true;
    }
    return false;
  }

  function getCarBodyTiltQuaternion(
    carId: number,
    out: THREE.Quaternion
  ): boolean {
    for (let i = 0; i < actors.length; i++) {
      if (actors[i].id !== carId) continue;
      const actor = actors[i];
      _tiltYawQ.setFromAxisAngle(_tiltYAxis, actor.yaw);
      _tiltYawInvQ.copy(_tiltYawQ).invert();
      _tiltEuler.set(actor.bodyPitchRad, 0, actor.bodyRollRad, 'XYZ');
      _tiltBodyQ.setFromEuler(_tiltEuler);
      out.copy(_tiltYawQ).multiply(_tiltBodyQ).multiply(_tiltYawInvQ);
      return true;
    }
    return false;
  }

  function triggerRearDoorOpen(carId: number, side: -1 | 1, durationSec = 1.4): void {
    for (let i = 0; i < actors.length; i++) {
      if (actors[i].id !== carId) continue;
      if (side >= 0) actors[i].doorHoldTimerL = Math.max(actors[i].doorHoldTimerL, durationSec);
      else actors[i].doorHoldTimerR = Math.max(actors[i].doorHoldTimerR, durationSec);
      return;
    }
  }

  function resolvePlayerCollision(
    x: number,
    z: number,
    radius: number,
    footY: number,
    preferSide?: -1 | 1,
    excludeCarId?: number
  ): CarCollisionResult {
    if (footY < -0.45 || footY > 2.4) {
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
      if (excludeCarId !== undefined && a.id === excludeCarId) continue;
      if (!visualSlots[i].visible && Math.hypot(rx - a.x, rz - a.z) > 10.0) continue;
      if (footY < a.y - 0.45 || footY > a.y + 1.95) continue;

      const dx = rx - a.x;
      const dz = rz - a.z;
      if (dx * dx + dz * dz > 4.4 * 4.4) continue;

      const sideX = -a.fwdZ;
      const sideZ = a.fwdX;
      const relAlong = dx * a.fwdX + dz * a.fwdZ;
      const relLat = dx * sideX + dz * sideZ;

      const halfAlong = CAR_HALF_LEN + radius;
      const halfLat = CAR_HALF_WIDTH + radius;

      if (Math.abs(relAlong) < halfAlong && Math.abs(relLat) < halfLat) {
        hit = true;
        const penAlong = halfAlong - Math.abs(relAlong);
        const penLat = halfLat - Math.abs(relLat);
        const speedAbs = Math.abs(a.signedSpeed);
        const moving = speedAbs > 0.35;
        const inFront = relAlong > 0 && (penAlong < penLat || relAlong > CAR_HALF_LEN - 0.85);

        if (moving && inFront) {
          const sSide: -1 | 1 = preferSide ?? (relLat >= -0.05 ? 1 : -1);
          const distToSideEdge = halfLat - sSide * relLat;
          const latStep = Math.max(
            0.5,
            Math.min(distToSideEdge + 0.12, penAlong * 2.0 + speedAbs * 0.05)
          );
          rx += sideX * sSide * latStep;
          rz += sideZ * sSide * latStep;
          if (latStep < distToSideEdge - 1e-4) {
            rx += a.fwdX * penAlong;
            rz += a.fwdZ * penAlong;
          }
          const latShoveSpeed = THREE.MathUtils.clamp(6.8 + speedAbs * 0.55, 7.2, 12.2);
          const fwdGlance = speedAbs * 0.18;
          impulseX = sideX * sSide * latShoveSpeed + a.fwdX * fwdGlance;
          impulseZ = sideZ * sSide * latShoveSpeed + a.fwdZ * fwdGlance;
          shoved = true;
          shoveSide = sSide;
        } else if (penLat <= penAlong) {
          const pushSide: -1 | 1 = relLat >= 0 ? 1 : -1;
          rx += sideX * pushSide * penLat;
          rz += sideZ * pushSide * penLat;
          if (moving && !shoved) {
            impulseX = sideX * pushSide * 3.0;
            impulseZ = sideZ * pushSide * 3.0;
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
    const detailDistSq = 48 * 48;
    for (let i = 0; i < actors.length; i++) {
      if (cone.id === headlightPool[i].id) continue;
      const a = actors[i];
      if (!sphereIntersectsCone(a.x, a.y + 1.0, a.z, 3.0, cone)) continue;

      const slot = visualSlots[i];
      const dx = a.x - cone.origin.x;
      const dz = a.z - cone.origin.z;
      if (dx * dx + dz * dz <= detailDistSq) {
        const buf = getBuffer(ptr + nearMaxFloats);
        let bodyMat: THREE.Matrix4;
        if (slot.visible) {
          bodyMat = slot.bodyMatrixWorld;
        } else {
          _occFarPos.set(a.x, a.y + BODY_PIVOT_Y + a.bodyBounceY, a.z);
          _occFarQuat.setFromAxisAngle(_occUp, a.yaw);
          _occBodyMat.compose(_occFarPos, _occFarQuat, _occBodyScale);
          bodyMat = _occBodyMat;
        }
        for (let k = 0; k < nearOccluders.length; k++) {
          const rec = nearOccluders[k];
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
        if (slot.visible && a.doorOpenL > 0.03) {
          _occWorldMat.multiplyMatrices(slot.rearDoorL.matrixWorld, rearDoorOccLocalMat);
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
        if (slot.visible && a.doorOpenR > 0.03) {
          _occWorldMat.multiplyMatrices(slot.rearDoorR.matrixWorld, rearDoorOccLocalMat);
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
        _occFarPos.set(a.x, a.y + 0.9, a.z);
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
    const detailDistSq = 65 * 65;
    const maxDistSq = 115 * 115;
    for (let i = 0; i < actors.length; i++) {
      const slot = visualSlots[i];
      if (!slot.visible) continue;
      const a = actors[i];
      const dx = a.x - cameraPos.x;
      const dz = a.z - cameraPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > maxDistSq) continue;

      if (dSq <= detailDistSq) {
        const buf = getBuffer(ptr + nearMaxFloats);
        for (let k = 0; k < nearOccluders.length; k++) {
          const rec = nearOccluders[k];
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
        if (a.doorOpenL > 0.03) {
          _occWorldMat.multiplyMatrices(slot.rearDoorL.matrixWorld, rearDoorOccLocalMat);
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
        if (a.doorOpenR > 0.03) {
          _occWorldMat.multiplyMatrices(slot.rearDoorR.matrixWorld, rearDoorOccLocalMat);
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
        _occFarPos.set(a.x, a.y + 0.9, a.z);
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

  function getDebugSnapshots(): DrivingCarDebugSnapshot[] {
    return actors.map((a) => ({
      id: a.id,
      isTaxi: a.isTaxi,
      phase: a.phase,
      originBayId: a.originBay.id,
      destBayId: a.destBay ? a.destBay.id : '',
      originBayKind: a.originBay.bayKind,
      destBayKind: a.destBay ? a.destBay.bayKind : '',
      originHotelName: a.originBay.hotelName,
      destHotelName: a.destBay ? a.destBay.hotelName : '',
      x: a.x,
      y: a.y,
      z: a.z,
      yaw: a.yaw,
      signedSpeed: a.signedSpeed,
      gear: a.gear,
      bodyPitchRad: a.bodyPitchRad,
      bodyRollRad: a.bodyRollRad,
      bodyBounceY: a.bodyBounceY,
      brakeSqueal: a.brakeSqueal,
      yielding: a.yielding,
      yieldJerkPulse: a.yieldJerkPulse,
      evadeStage: a.evadeStage,
      evadeCount: a.evadeCount,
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
    findBoardableCarNear,
    findNearestCar,
    getCarRiderStateById,
    computeCarSeatEyeWorld,
    getCarBodyTiltQuaternion,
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
