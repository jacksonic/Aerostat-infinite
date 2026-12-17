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
import { GRID_STEP, WATERFRONT_BZ } from './shared';
import { StreetcarNetwork } from './streetcarNetwork';
import {
  HotelCarBay,
  TRUCK_LANE_OFFSET,
  getCarParkingBaysInRange,
  getMonorailStreetFootingObstacles,
  isTruckEWRoadOpen,
  isTruckNSRoadOpen,
} from './truckYards';

export const CAR_MIN_HOTEL_DWELL_SEC = 30;
export const CAR_HALF_LEN = 2.3;
export const CAR_HALF_WIDTH = 0.96;
export const CAR_WHEELBASE = 2.8; // Front z=+1.42, Rear z=-1.38
export const CAR_REAR_SEAT_EYE_Y = 1.44;
export const CAR_REAR_SEAT_ALONG = -0.56;
export const CAR_REAR_SEAT_LAT = 0.34;
export const CAR_POOL_SIZE = 20;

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
  originBayKind: 'hotel' | 'brownstone';
  destBayKind: 'hotel' | 'brownstone' | '';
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
  speedLimit: number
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

function appendQuarterArc(
  segs: CarPathSegment[],
  x0: number,
  z0: number,
  t0x: number,
  t0z: number,
  t1x: number,
  t1z: number,
  radius: number,
  speedLimit: number
): void {
  const cx = x0 + radius * t1x;
  const cz = z0 + radius * t1z;
  const rx0 = x0 - cx;
  const rz0 = z0 - cz;
  const rx1 = radius * t0x;
  const rz1 = radius * t0z;
  const startAngle = Math.atan2(rz0, rx0);
  const endAngle = Math.atan2(rz1, rx1);
  let sweep = endAngle - startAngle;
  while (sweep > Math.PI) sweep -= Math.PI * 2;
  while (sweep < -Math.PI) sweep += Math.PI * 2;
  const len = Math.abs(sweep) * radius;
  const sStart = segs.length > 0 ? segs[segs.length - 1].sEnd : 0;
  const cross = t0x * t1z - t0z * t1x;
  const curvature = (cross >= 0 ? -1 : 1) / radius;
  segs.push({
    type: 'arc',
    sStart,
    sEnd: sStart + len,
    len,
    x0,
    z0,
    x1: cx + rx1,
    z1: cz + rz1,
    tx: t0x,
    tz: t0z,
    nx: 0,
    nz: 0,
    latShift: 0,
    cx,
    cz,
    radius,
    startAngle,
    sweepAngle: sweep,
    curvature,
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
          const p = (Math.PI * ds) / halfW;
          const bump = 0.5 * (1 + Math.cos(p));
          totalOffset += sw.peak * bump;
          totalSlope += sw.peak * (-0.5 * (Math.PI / halfW) * Math.sin(p));
          totalCurv +=
            sw.peak * (-0.5 * (Math.PI / halfW) * (Math.PI / halfW) * Math.cos(p));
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
    const lat = seg.latShift * 0.5 * (1 - Math.cos(Math.PI * u));
    const dLatDAlong =
      (seg.latShift * 0.5 * Math.PI * Math.sin(Math.PI * u)) / alongTotal;
    const d2Lat =
      (seg.latShift * 0.5 * Math.PI * Math.PI * Math.cos(Math.PI * u)) /
      (alongTotal * alongTotal);
    out.x = seg.x0 + seg.tx * along + seg.nx * lat;
    out.y = 0;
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

  const ang = seg.startAngle + seg.sweepAngle * u;
  const cosA = Math.cos(ang);
  const sinA = Math.sin(ang);
  out.x = seg.cx + seg.radius * cosA;
  out.y = 0;
  out.z = seg.cz + seg.radius * sinA;
  const dirSign = seg.sweepAngle >= 0 ? 1 : -1;
  out.fwdX = -sinA * dirSign;
  out.fwdZ = cosA * dirSign;
  out.curvature = seg.curvature;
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
  // 1. REFINED 1930s SEDAN & CHECKER TAXI GEOMETRY (HOLLOW CABIN + INTERIOR + ANIMATED REAR DOORS)
  // =========================================================================
  const BODY_PIVOT_Y = 0.42;
  // 5 visual variants: 0 = Taxi Yellow, 1 = Dark Sedan, 2 = Maroon Sedan, 3 = Navy Sedan, 4 = Forest Sedan
  const VARIANT_COUNT = 5;
  const variantPaint = (v: number): THREE.Material => {
    if (v === 0) return mats.taxiYellow;
    if (v === 1) return mats.carSedanDark;
    if (v === 2) return mats.carSedanMaroon;
    if (v === 3) return mats.carSedanNavy;
    return mats.carSedanForest;
  };
  const variantSeatMat = (v: number): THREE.Material =>
    v === 0 || v === 4 ? mats.carInteriorLeather : mats.velvetCrimson;

  const carLampMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffefc2 }));
  const brakeOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff2818 }));
  const brakeIdleMat = regMat(new THREE.MeshBasicMaterial({ color: 0xa61d14 }));

  // Shared fender extrusion matching streetProps.ts
  const fenderShape = new THREE.Shape();
  fenderShape.moveTo(2.08, 0.34);
  fenderShape.lineTo(1.88, 0.26);
  fenderShape.absarc(1.42, 0.37, 0.45, -0.16, Math.PI + 0.14, false);
  fenderShape.lineTo(0.86, 0.25);
  fenderShape.lineTo(-0.84, 0.25);
  fenderShape.absarc(-1.38, 0.37, 0.45, -0.14, Math.PI + 0.16, false);
  fenderShape.lineTo(-1.86, 0.26);
  fenderShape.lineTo(-2.08, 0.33);
  fenderShape.lineTo(-2.06, 0.5);
  fenderShape.bezierCurveTo(-1.84, 1.12, -0.92, 1.12, -0.74, 0.38);
  fenderShape.lineTo(0.76, 0.38);
  fenderShape.bezierCurveTo(0.94, 1.12, 1.86, 1.12, 2.08, 0.48);
  fenderShape.closePath();
  const fenderBaseGeo = new THREE.ExtrudeGeometry(fenderShape, {
    depth: 0.2,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 14,
  });
  fenderBaseGeo.translate(0, 0, -0.1);
  fenderBaseGeo.rotateY(-Math.PI / 2);

  interface StaticBodyBucket {
    mat: THREE.Material;
    geo: THREE.BufferGeometry;
  }

  const mergeTempGroup = (
    tempGroup: THREE.Group,
    tmpParts: THREE.BufferGeometry[]
  ): StaticBodyBucket[] => {
    tempGroup.updateMatrixWorld(true);
    const matMap = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const normMat = new THREE.Matrix3();
    const tmpVec = new THREE.Vector3();
    for (const ch of tempGroup.children) {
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
    }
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

  const buildMergedCarBody = (variantIdx: number): StaticBodyBucket[] => {
    const bodyMat = variantPaint(variantIdx);
    const seatMat = variantSeatMat(variantIdx);
    const isTaxi = variantIdx === 0;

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

    // Underbody pan + sculpted Art Deco engine hood + rear bustle trunk
    addBox(1.44, 0.05, 2.02, 0, 0.385, -0.28, mats.rustedIron);
    addBox(1.3, 0.66, 1.36, 0, 0.74, 1.4, bodyMat);
    addBox(1.18, 0.14, 1.3, 0, 1.12, 1.39, bodyMat);
    addBox(0.045, 0.075, 0.32, 0, 1.245, 1.92, mats.chromeTrim);
    addBox(1.42, 0.66, 0.84, 0, 0.74, -1.7, bodyMat);
    addBox(1.34, 0.16, 0.76, 0, 1.13, -1.66, bodyMat, -0.22, 0, 0);
    for (const side of [-1, 1] as const) {
      addBox(0.05, 0.04, 0.72, side * 0.655, 0.9, 1.42, mats.chromeTrim);
      addBox(0.05, 0.04, 0.72, side * 0.655, 0.8, 1.42, mats.chromeTrim);
    }

    // Hollow cabin shell (front doors fixed, rear doors live on animated rearDoorL/R pivots!)
    addBox(1.34, 0.72, 0.09, 0, 0.8, 0.66, bodyMat);
    addBox(1.34, 0.72, 0.09, 0, 0.8, -1.22, bodyMat);
    for (const side of [-1, 1] as const) {
      addBox(0.06, 0.72, 0.82, side * 0.7, 0.8, 0.19, bodyMat);
      addBox(0.022, 0.6, 0.74, side * 0.648, 0.8, 0.19, seatMat);
      addBox(0.036, 0.04, 0.84, side * 0.732, 1.09, 0.19, mats.chromeTrim);
      addBox(0.035, 0.032, 0.15, side * 0.762, 1.01, -0.09, mats.chromeTrim);
      addBox(0.055, 0.035, 1.48, side * 0.968, 0.34, 0.0, mats.chromeTrim);
    }

    // Upper greenhouse: A/B/C pillars, roof rails, crowned roof, headliner, dome lamp & fixed glass
    for (const side of [-1, 1] as const) {
      addBox(0.036, 0.56, 0.065, side * 0.7, 1.43, 0.55, bodyMat, -0.3, 0, 0);
      addBox(0.036, 0.5, 0.085, side * 0.7, 1.43, -0.24, bodyMat);
      addBox(0.036, 0.55, 0.13, side * 0.7, 1.43, -1.14, bodyMat, 0.24, 0, 0);
      addBox(0.08, 0.08, 1.56, side * 0.695, 1.695, -0.3, bodyMat);
      addBox(0.018, 0.46, 0.66, side * 0.7, 1.42, 0.16, mats.vehicleWindowGlass);
    }
    addBox(1.52, 0.06, 1.62, 0, 1.745, -0.3, bodyMat);
    addBox(1.26, 0.06, 1.34, 0, 1.795, -0.3, bodyMat);
    addBox(1.24, 0.022, 1.44, 0, 1.675, -0.3, mats.carInteriorCarpet);
    addCyl(0.06, 0.06, 0.024, 10, 0, 1.652, -0.3, mats.carDashGlow);
    addBox(1.28, 0.48, 0.018, 0, 1.43, 0.55, mats.vehicleWindowGlass, -0.3, 0, 0);
    addBox(0.034, 0.5, 0.036, 0, 1.43, 0.55, mats.chromeTrim, -0.3, 0, 0);
    addBox(1.24, 0.45, 0.018, 0, 1.43, -1.14, mats.vehicleWindowGlass, 0.24, 0, 0);

    // Detailed 1930s Cabin Interior: carpet, tunnel, walnut dashboard, glowing gauges, steering wheel, seats
    addBox(1.3, 0.028, 1.84, 0, 0.435, -0.28, mats.carInteriorCarpet);
    addBox(0.22, 0.11, 1.7, 0, 0.49, -0.28, mats.carInteriorCarpet);
    addBox(1.24, 0.24, 0.22, 0, 1.07, 0.49, mats.mahoganyWood);
    addBox(1.2, 0.032, 0.04, 0, 1.08, 0.376, mats.chromeTrim);
    addCyl(0.046, 0.046, 0.032, 10, 0.36, 1.09, 0.358, mats.carDashGlow, Math.PI * 0.5, 0, 0);
    addCyl(0.046, 0.046, 0.032, 10, 0.21, 1.09, 0.358, mats.carDashGlow, Math.PI * 0.5, 0, 0);
    addCyl(0.046, 0.046, 0.032, 10, -0.02, 1.09, 0.358, mats.carDashGlow, Math.PI * 0.5, 0, 0);
    addCyl(0.024, 0.026, 0.48, 8, 0.36, 0.97, 0.4, mats.chromeTrim, -0.74, 0, 0);
    addTorus(0.18, 0.02, 6, 14, 0.36, 1.16, 0.19, mats.mahoganyWood, Math.PI * 0.5 - 0.74, 0, 0);
    addBox(0.32, 0.022, 0.022, 0.36, 1.16, 0.19, mats.chromeTrim, -0.74, 0, 0);

    // Front & rear plush bench seats + passenger grab rail + rear armrests + parcel shelf
    addBox(1.14, 0.16, 0.36, 0, 0.54, -0.04, mats.mahoganyWood);
    addBox(1.24, 0.19, 0.45, 0, 0.69, -0.03, seatMat);
    addBox(1.2, 0.46, 0.12, 0, 0.97, -0.22, seatMat, -0.14, 0, 0);
    addCyl(0.015, 0.015, 0.92, 8, 0, 1.09, -0.31, mats.chromeTrim, 0, 0, Math.PI * 0.5);

    addBox(1.14, 0.16, 0.36, 0, 0.54, -0.84, mats.mahoganyWood);
    addBox(1.24, 0.21, 0.48, 0, 0.7, -0.84, seatMat);
    addBox(1.2, 0.52, 0.13, 0, 1.02, -1.07, seatMat, -0.15, 0, 0);
    for (const side of [-1, 1] as const) {
      addBox(0.1, 0.09, 0.38, side * 0.57, 0.87, -0.82, seatMat);
    }
    addBox(1.24, 0.04, 0.18, 0, 1.17, -1.11, mats.carInteriorCarpet);

    // Sweeping wheel-arch fenders
    for (const side of [-1, 1] as const) {
      const fGeo = fenderBaseGeo.clone();
      tmpParts.push(fGeo);
      const fm = new THREE.Mesh(fGeo, bodyMat);
      fm.position.set(side * 0.86, -BODY_PIVOT_Y, 0);
      tempGroup.add(fm);
    }

    // Fluted chrome radiator grille + bumpers + overriders
    addBox(0.72, 0.7, 0.12, 0, 0.77, 2.13, mats.chromeTrim);
    for (const gx of [-0.26, -0.13, 0, 0.13, 0.26]) {
      addBox(0.04, 0.72, 0.05, gx, 0.78, 2.195, mats.chromeTrim);
    }
    for (const bz of [2.3, -2.29]) {
      addBox(1.98, 0.13, 0.1, 0, 0.36, bz, mats.chromeTrim);
      for (const ox of [-0.46, 0.46]) {
        addBox(0.07, 0.24, 0.14, ox, 0.38, bz, mats.chromeTrim);
      }
    }

    // Bullet chrome headlamps + glowing lenses
    for (const side of [-1, 1] as const) {
      addCyl(0.12, 0.06, 0.24, 12, side * 0.66, 0.87, 1.98, mats.chromeTrim, Math.PI * 0.5, 0, 0);
      const lensGeo = new THREE.SphereGeometry(0.11, 10, 8);
      tmpParts.push(lensGeo);
      const lm = new THREE.Mesh(lensGeo, carLampMat);
      lm.position.set(side * 0.66, 0.87 - BODY_PIVOT_Y, 2.08);
      tempGroup.add(lm);
    }

    // Rear Continental spare wheel
    addTorus(0.25, 0.085, 8, 16, 0, 0.81, -2.17, mats.carTire, -0.18, 0, 0);
    addCyl(0.23, 0.23, 0.14, 12, 0, 0.81, -2.18, bodyMat, Math.PI * 0.5 - 0.18, 0, 0);

    // Illuminated TAXI roof crest
    if (isTaxi) {
      addBox(0.56, 0.18, 0.24, 0, 1.88, 0.2, mats.taxiSignLit);
    }

    return mergeTempGroup(tempGroup, tmpParts);
  };

  // Build hinged rear passenger door geometry relative to hinge at (side * 0.70, 0, -0.26)
  const buildMergedRearDoor = (
    variantIdx: number,
    side: -1 | 1
  ): StaticBodyBucket[] => {
    const bodyMat = variantPaint(variantIdx);
    const seatMat = variantSeatMat(variantIdx);
    const tempGroup = new THREE.Group();
    const tmpParts: THREE.BufferGeometry[] = [];
    const addBox = (
      w: number,
      h: number,
      d: number,
      lx: number,
      yWorld: number,
      lz: number,
      mat: THREE.Material
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      tmpParts.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, yWorld - BODY_PIVOT_Y, lz);
      tempGroup.add(m);
    };
    // Door spans z ∈ [-0.90..0.0] in hinge-local coords (world z ∈ [-1.16..-0.26])
    addBox(0.06, 0.72, 0.86, 0, 0.8, -0.45, bodyMat);
    addBox(0.022, 0.6, 0.78, -side * 0.052, 0.8, -0.45, seatMat);
    addBox(0.036, 0.04, 0.84, side * 0.032, 1.09, -0.45, mats.chromeTrim);
    addBox(0.035, 0.032, 0.15, side * 0.062, 1.01, -0.18, mats.chromeTrim);
    // Transparent rear door glass window
    addBox(0.018, 0.46, 0.72, 0, 1.42, -0.44, mats.vehicleWindowGlass);
    return mergeTempGroup(tempGroup, tmpParts);
  };

  const variantBodyBuckets: StaticBodyBucket[][] = [];
  const variantDoorLBuckets: StaticBodyBucket[][] = [];
  const variantDoorRBuckets: StaticBodyBucket[][] = [];
  for (let v = 0; v < VARIANT_COUNT; v++) {
    variantBodyBuckets.push(buildMergedCarBody(v));
    variantDoorLBuckets.push(buildMergedRearDoor(v, 1));
    variantDoorRBuckets.push(buildMergedRearDoor(v, -1));
  }
  fenderBaseGeo.dispose();

  // Shared articulated whitewall wheel, brake-lamp & headlight beam geometries
  const tireGeo = regGeo(new THREE.TorusGeometry(0.275, 0.095, 10, 18));
  tireGeo.rotateY(Math.PI * 0.5);
  const whitewallGeo = regGeo(new THREE.TorusGeometry(0.235, 0.026, 6, 16));
  whitewallGeo.rotateY(Math.PI * 0.5);
  const rimGeo = regGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.15, 12));
  rimGeo.rotateZ(Math.PI * 0.5);
  const hubGeo = regGeo(new THREE.SphereGeometry(0.13, 10, 8));
  hubGeo.scale(0.45, 1, 1);
  const brakeLampGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 8));
  brakeLampGeo.rotateX(Math.PI * 0.5);
  const beamGeo = regGeo(new THREE.CylinderGeometry(0.09, 1.7, 10.5, 16, 4, true));
  beamGeo.rotateX(-Math.PI * 0.5);
  beamGeo.translate(0, 0, 5.25);

  const buildWheelGroup = (side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, mats.carTire);
    const ww = new THREE.Mesh(whitewallGeo, mats.silkIvory);
    ww.position.x = side * 0.055;
    const rim = new THREE.Mesh(rimGeo, mats.carSedanDark);
    const cap = new THREE.Mesh(hubGeo, mats.chromeTrim);
    cap.position.x = side * 0.085;
    wg.add(tire, ww, rim, cap);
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

      const R_RIGHT = 5.2;
      const R_LEFT = 7.4;

      // 1) LEAVING_HOTEL: smooth S-curve from hotel curb into hotel-side driving lane
      const leaveSegments: CarPathSegment[] = [];
      appendSCurveSegment(
        leaveSegments,
        originBay.parkX,
        originBay.parkZ,
        originBay.departX,
        originBay.departZ,
        originBay.parkFwdX,
        originBay.parkFwdZ,
        4.6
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
          5.6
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

      // 3) ENTERING_HOTEL: smooth S-curve from hotel-side driving lane to hotel curb
      const enterSegments: CarPathSegment[] = [];
      appendSCurveSegment(
        enterSegments,
        destBay.approachX,
        destBay.approachZ,
        destBay.parkX,
        destBay.parkZ,
        destBay.parkFwdX,
        destBay.parkFwdZ,
        4.2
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
      Math.abs(centerBz - initializedCenterBz) <= 2 &&
      cachedNearbyBays.length > 0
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
      y: bay.parkY,
      z: bay.parkZ,
      fwdX: bay.parkFwdX,
      fwdZ: bay.parkFwdZ,
      yaw,
      steerAngle: 0,
      wheelRot: 0,
      signedSpeed: 0,
      curAccel: 0,
      smoothCurvature: 0,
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
    const sortedBays: HotelCarBay[] = [];
    const maxLen = Math.max(hotelBays.length, brownstoneBays.length);
    for (let k = 0; k < maxLen; k++) {
      if (k < hotelBays.length) sortedBays.push(hotelBays[k]);
      if (k < brownstoneBays.length) sortedBays.push(brownstoneBays[k]);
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

  function stepPhysics(
    dtRaw: number,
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
            actor.y = pick.parkY;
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
            actor.smoothYieldCap = 12.0;
            actor.gear = 1;
            actor.shiftEngageTimer = 0;
            actor.yieldBlockedTimer = 0;
            actor.evadeStage = 'none';
            actor.evadeTimer = 0;
            actor.evadeLatOffset = 0;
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

      // Continuous multi-point braking lookahead envelope (aComfort = 1.65 m/s^2)
      let desiredSpeedMag = _sampleScratch.speedLimit;
      const A_COMFORT = 1.65;
      if (actor.phase === 'ENTERING_HOTEL') {
        desiredSpeedMag = Math.min(desiredSpeedMag, Math.sqrt(Math.max(0, 2 * 1.35 * remDist)));
      } else if (actor.phase === 'DRIVING_ROAD') {
        const lookDists = [4.0, 9.0, 15.0, 22.0];
        for (let li = 0; li < lookDists.length; li++) {
          const ld = lookDists[li];
          if (actor.pathS + ld <= activeTotalLen) {
            sampleCarPath(activeSegs, actor.pathS + ld, _lookSampleScratch);
            const vLim = _lookSampleScratch.speedLimit;
            if (vLim < desiredSpeedMag) {
              const envSpeed = Math.sqrt(vLim * vLim + 2 * A_COMFORT * ld);
              if (envSpeed < desiredSpeedMag) desiredSpeedMag = envSpeed;
            }
          }
        }
        // Smooth deceleration toward hotel arrival transition (entry speed ~ 4.4 m/s)
        const hotelApproachSpeed = Math.sqrt(4.4 * 4.4 + 2 * A_COMFORT * remDist);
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

      // Trigger backup-and-steer-around maneuver if blocked on a road
      if (
        actor.phase === 'DRIVING_ROAD' &&
        actor.evadeStage === 'none' &&
        actor.evadeCooldown <= 0 &&
        actor.bumpStunTimer <= 0 &&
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
        actor.evadeCount++;
        actor.yieldBlockedTimer = 0;
      }

      actor.yielding = actor.evadeStage === 'none' && yieldDecision.mustYield;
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
      } else if (actor.evadeStage === 'none') {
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

      if (actor.bumpStunTimer > 0) {
        // Briefly stunned while rocking on springs after a streetcar bump
        brakingNow = true;
        nextSignedSpeed = THREE.MathUtils.damp(actor.signedSpeed, 0, 5.5, dt);
        actor.curAccel = 0;
        pitchTarget = 0.022;
        targetSqueal = Math.abs(nextSignedSpeed) > 0.3 ? 0.65 : 0.25;
      } else if (actor.evadeStage === 'backup') {
        // Stage 1: Smoothly back up ~2.2-2.6m while cutting front wheels opposite to swing nose around blocker
        actor.evadeTimer = Math.max(0, actor.evadeTimer - dt);
        const targetRev = -2.15;
        const desiredRevAccel = THREE.MathUtils.clamp((targetRev - actor.signedSpeed) * 2.8, -3.2, 2.8);
        actor.curAccel = THREE.MathUtils.damp(actor.curAccel, desiredRevAccel, 7.0, dt);
        nextSignedSpeed = THREE.MathUtils.clamp(actor.signedSpeed + actor.curAccel * dt, -2.35, 1.0);
        steerOverride = -actor.evadeDir * 0.44;
        actor.evadeLatOffset = THREE.MathUtils.damp(actor.evadeLatOffset, actor.evadeDir * 0.35, 2.5, dt);
        actor.evadeYawOffset = THREE.MathUtils.damp(actor.evadeYawOffset, -actor.evadeDir * 0.14, 3.2, dt);
        pitchTarget = 0.012;
        if (actor.evadeTimer <= 0 || actor.pathS <= 0.45) {
          actor.evadeStage = 'steer_around';
          actor.evadeTimer = 5.4;
        }
      } else if (actor.evadeStage === 'steer_around') {
        // Stage 2: Drive forward while smoothly steering laterally around the obstacle, then merge back into lane
        actor.evadeTimer = Math.max(0, actor.evadeTimer - dt);
        const passSpeedCap = Math.min(desiredSpeedMag, 6.6);
        let targetFwd = passSpeedCap;
        // Still brake smoothly if a fast streetcar or immediate dead-ahead obstacle crosses the new offset path
        if (
          yieldDecision.mustYield &&
          (yieldDecision.blockerKind === 'streetcar' || yieldDecision.urgentStop)
        ) {
          targetFwd = Math.min(targetFwd, yieldDecision.targetMaxSpeed);
          brakingNow = curSpeedMag > targetFwd + 0.25;
        }
        const prevLat = actor.evadeLatOffset;
        const onCurve = Math.abs(_sampleScratch.curvature) > 0.02;
        const mergeNow = actor.evadeTimer < 1.4 || remDist < 8.5 || onCurve;
        const desiredLat = mergeNow ? 0 : actor.evadeLatTarget;
        actor.evadeLatOffset = THREE.MathUtils.damp(
          actor.evadeLatOffset,
          desiredLat,
          onCurve ? 5.0 : mergeNow ? 2.6 : 2.9,
          dt
        );
        const latRate = (actor.evadeLatOffset - prevLat) / Math.max(dt, 1e-3);
        const steerSign = THREE.MathUtils.clamp(-latRate * 0.13, -0.32, 0.32);
        actor.evadeYawOffset = THREE.MathUtils.damp(actor.evadeYawOffset, steerSign, 5.5, dt);
        steerOverride = THREE.MathUtils.clamp(steerSign * 1.4, -0.5, 0.5);

        const spdDiff = targetFwd - actor.signedSpeed;
        const rawAccel =
          spdDiff >= 0
            ? THREE.MathUtils.clamp(spdDiff * 1.35, 0, 2.2)
            : THREE.MathUtils.clamp(spdDiff * 2.1, -4.4, 0);
        actor.curAccel = THREE.MathUtils.damp(actor.curAccel, rawAccel, 6.0, dt);
        nextSignedSpeed = THREE.MathUtils.clamp(actor.signedSpeed + actor.curAccel * dt, -0.5, 7.2);
        if (nextSignedSpeed < 0 && targetFwd >= 0 && actor.curAccel > 0) {
          // Smoothly cross zero from reverse to forward without stalling
          nextSignedSpeed = Math.min(0.4, actor.signedSpeed + Math.max(actor.curAccel, 1.8) * dt);
        }
        pitchTarget = THREE.MathUtils.clamp(-actor.curAccel * 0.006, -0.015, 0.02);

        if (actor.evadeTimer <= 0 && Math.abs(actor.evadeLatOffset) < 0.08) {
          actor.evadeStage = 'none';
          actor.evadeLatOffset = 0;
          actor.evadeYawOffset = 0;
          actor.evadeCooldown = 4.0;
          actor.yieldBlockedTimer = 0;
        }
      } else {
        // Unified smooth C1 jerk-limited forward driving & graceful braking
        actor.evadeLatOffset = THREE.MathUtils.damp(actor.evadeLatOffset, 0, 3.8, dt);
        actor.evadeYawOffset = THREE.MathUtils.damp(actor.evadeYawOffset, 0, 5.5, dt);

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
        let targetAccel: number;
        if (yieldDecision.urgentStop && actor.yielding) {
          brakingNow = true;
          targetAccel = -THREE.MathUtils.clamp(1.6 + curSpeedMag * 1.15, 1.6, 6.8);
          targetSqueal =
            curSpeedMag > 0.65 ? THREE.MathUtils.clamp((curSpeedMag / 7.0) * 0.55, 0, 0.6) : 0;
        } else if (spdError < -0.06) {
          brakingNow = spdError < -0.22 || actor.yielding;
          const excess = -spdError;
          targetAccel = -THREE.MathUtils.clamp(excess * 1.15, 0.15, actor.yielding ? 4.4 : 3.4);
          if (actor.yielding && curSpeedMag > 0.55 && excess > 1.4) {
            targetSqueal = THREE.MathUtils.clamp(((excess - 1.4) / 5.5) * 0.45, 0, 0.45);
          }
        } else if (spdError > 0.04) {
          const gearAccel = actor.gear === 1 ? 2.25 : actor.gear === 2 ? 1.85 : 1.45;
          targetAccel = THREE.MathUtils.clamp(spdError * 0.95, 0, gearAccel);
        } else {
          targetAccel = 0;
        }

        // Gently ease braking pressure right as the car comes to a complete halt (no nose-lock jerk)
        if (targetAccel < 0 && effectiveTargetSpeed <= 0.05 && curSpeedMag < 0.7) {
          targetAccel = Math.max(targetAccel, -(0.6 + curSpeedMag * 2.8));
        }

        // Jerk-limit acceleration so transitions between cruise, braking, and launch are silky smooth
        const maxJerk =
          yieldDecision.urgentStop && actor.yielding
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

        let nextSpeedMag = THREE.MathUtils.clamp(curSpeedMag + actor.curAccel * dt, 0, 10.8);
        if (effectiveTargetSpeed <= 0.05 && nextSpeedMag < 0.04) {
          nextSpeedMag = 0;
          actor.curAccel = 0;
        }
        nextSignedSpeed = nextSpeedMag;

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
      // Preserve exact pathS progression without phase-start clamping jumps!
      const minPathS = actor.evadeStage === 'backup' ? 0.35 : 0.0;
      actor.pathS = Math.max(minPathS, actor.pathS + nextSignedSpeed * dt);
      actor.wheelRot += (nextSignedSpeed * dt) / 0.37;

      // Streetcar physical collision bump check (moving streetcars knock cars out of the way!)
      let bumpedThisStep = false;
      for (let oi = 0; oi < _allObstaclesScratch.length; oi++) {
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
          const pushSide = relLat >= -0.05 ? 1 : -1;
          const sep = overlapLat + 0.32;
          actor.bumpOffsetX += scSideX * pushSide * sep;
          actor.bumpOffsetZ += scSideZ * pushSide * sep;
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
          break;
        }
      }

      // Integrate & damp streetcar bump displacement and recovery
      actor.bumpOffsetX += actor.bumpVelX * dt;
      actor.bumpOffsetZ += actor.bumpVelZ * dt;
      actor.bumpYawOffset += actor.bumpYawVel * dt;
      const velDamp = Math.exp(-5.4 * dt);
      actor.bumpVelX *= velDamp;
      actor.bumpVelZ *= velDamp;
      actor.bumpYawVel *= Math.exp(-6.2 * dt);
      const bumpDist = Math.hypot(actor.bumpOffsetX, actor.bumpOffsetZ);
      if (bumpDist > 4.0) {
        const s = 4.0 / bumpDist;
        actor.bumpOffsetX *= s;
        actor.bumpOffsetZ *= s;
      }
      actor.bumpYawOffset = THREE.MathUtils.clamp(actor.bumpYawOffset, -0.65, 0.65);
      actor.bumpRollImpulse *= Math.exp(-4.5 * dt);
      actor.bumpPitchImpulse *= Math.exp(-5.0 * dt);
      if (!bumpedThisStep && actor.bumpStunTimer <= 0) {
        const recLambda = 0.9 + nextSpeedMag * 0.22;
        actor.bumpOffsetX = THREE.MathUtils.damp(actor.bumpOffsetX, 0, recLambda, dt);
        actor.bumpOffsetZ = THREE.MathUtils.damp(actor.bumpOffsetZ, 0, recLambda, dt);
        actor.bumpYawOffset = THREE.MathUtils.damp(actor.bumpYawOffset, 0, 2.0, dt);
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
        _sampleScratch.curvature,
        5.5,
        dt
      );
      const cornerRoll = -THREE.MathUtils.clamp(
        actor.smoothCurvature * nextSpeedMag * 0.042,
        -0.052,
        0.052
      );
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
      if (actor.pathS >= activeTotalLen - phaseEndMargin && actor.evadeStage !== 'backup') {
        const overshoot = Math.max(0, actor.pathS - activeTotalLen);
        if (actor.phase === 'LEAVING_HOTEL') {
          actor.phase = 'DRIVING_ROAD';
          actor.pathS = overshoot;
        } else if (actor.phase === 'DRIVING_ROAD') {
          actor.phase = 'ENTERING_HOTEL';
          actor.pathS = overshoot;
          actor.evadeStage = 'none';
          actor.evadeLatOffset = 0;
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
          actor.y = arrivedBay.parkY;
          actor.z = arrivedBay.parkZ;
          actor.fwdX = arrivedBay.parkFwdX;
          actor.fwdZ = arrivedBay.parkFwdZ;
          actor.yaw = Math.atan2(arrivedBay.parkFwdX, arrivedBay.parkFwdZ);
          actor.signedSpeed = 0;
          actor.curAccel = 0;
          actor.smoothCurvature = 0;
          actor.smoothYieldCap = 12.0;
          actor.hasMoved = true;
          actor.completedTrips++;
          actor.evadeStage = 'none';
          actor.evadeLatOffset = 0;
          actor.evadeYawOffset = 0;
          actor.bumpOffsetX = 0;
          actor.bumpOffsetZ = 0;
          actor.bumpVelX = 0;
          actor.bumpVelZ = 0;
          actor.bumpYawOffset = 0;
          actor.bumpYawVel = 0;
          // Cars only stop for 30s at a time at hotels!
          const dwellDur = CAR_MIN_HOTEL_DWELL_SEC;
          actor.dwellRemaining = dwellDur;
          actor.lastDwellDuration = dwellDur;
          actor.haltReboundTimer = 0.55;
          continue;
        }
      }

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
        if (Math.abs(_sampleScratch.fwdZ) >= Math.abs(_sampleScratch.fwdX)) {
          const streetCenterX = (Math.round(_sampleScratch.x / GRID_STEP + 0.5) - 0.5) * GRID_STEP;
          nextX = THREE.MathUtils.clamp(nextX, streetCenterX - maxRoadLat, streetCenterX + maxRoadLat);
        } else {
          const streetCenterZ = (Math.round(_sampleScratch.z / GRID_STEP + 0.5) - 0.5) * GRID_STEP;
          nextZ = THREE.MathUtils.clamp(nextZ, streetCenterZ - maxRoadLat, streetCenterZ + maxRoadLat);
        }
      }
      actor.x = nextX;
      actor.y = _sampleScratch.y;
      actor.z = nextZ;
      const baseYaw = Math.atan2(_sampleScratch.fwdX, _sampleScratch.fwdZ);
      const targetYaw = baseYaw + actor.evadeYawOffset + actor.bumpYawOffset;
      const yawDiff = Math.atan2(Math.sin(targetYaw - actor.yaw), Math.cos(targetYaw - actor.yaw));
      // Smooth shortest-angle heading damping eliminates micro-kinks at segment transitions & evades
      const yawLambda = bumpedThisStep ? 24.0 : 12.5;
      actor.yaw += yawDiff * (1 - Math.exp(-yawLambda * dt));
      actor.fwdX = Math.sin(actor.yaw);
      actor.fwdZ = Math.cos(actor.yaw);
      const targetSteer =
        steerOverride !== null
          ? steerOverride
          : THREE.MathUtils.clamp(Math.atan(CAR_WHEELBASE * actor.smoothCurvature), -0.6, 0.6);
      actor.steerAngle = THREE.MathUtils.damp(actor.steerAngle, targetSteer, 7.5, dt);
    }
  }

  function update(
    delta: number,
    _elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    externalObstacles: readonly TrafficVehicleObstacle[],
    options?: { hideForHotel?: boolean }
  ): DrivingCarAudioStatus {
    stepPhysics(delta, playerPos, externalObstacles);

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
