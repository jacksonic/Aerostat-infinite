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
  TRUCK_LANE_OFFSET,
  TruckYardBay,
  getMonorailStreetFootingObstacles,
  getYardBaysInRange,
  isTruckEWRoadOpen,
  isTruckNSRoadOpen,
} from './truckYards';

export const TRUCK_MIN_YARD_DWELL_SEC = 120;
export const TRUCK_HALF_LEN = 2.69;
export const TRUCK_HALF_WIDTH = 1.04;
export const TRUCK_WHEELBASE = 3.32; // Front z=+1.76, Rear z=-1.56
export const TRUCK_POOL_SIZE = 10;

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

export interface DrivingTruckDebugSnapshot {
  id: number;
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
  brakeSqueal: number;
  yielding: boolean;
  yieldJerkPulse: number;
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
  resolvePlayerCollision: (
    x: number,
    z: number,
    radius: number,
    footY: number,
    preferSide?: -1 | 1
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
  cabPitchRad: number;
  cabRollRad: number;
  cabBounceY: number;
  engineRpm: number;
  engineLurch: number;
  brakeSqueal: number;
  isBraking: boolean;
  dwellRemaining: number;
  lastDwellDuration: number;
  hasMoved: boolean;
  completedTrips: number;
}

interface TruckVisualSlot {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  steerFL: THREE.Group;
  steerFR: THREE.Group;
  wheelFL: THREE.Group;
  wheelFR: THREE.Group;
  wheelRL: THREE.Group;
  wheelRR: THREE.Group;
  brakeLampMesh: THREE.Mesh;
  bodyVariantMeshes: Array<{ variant: number; withCargo: boolean; mesh: THREE.Mesh }>;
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
  radius: number,
  speedLimit: number,
  isReverse: boolean
): void {
  // Center is at start + radius * turnNormal, where turnNormal points along t1!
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
  // Cross product (t0 x t1) in XZ: negative = +yaw left turn (+steer), positive = -yaw right turn (-steer)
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
    y0: y,
    y1: y,
    tx: t0x,
    tz: t0z,
    cx,
    cz,
    radius,
    startAngle,
    sweepAngle: sweep,
    curvature,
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
          const theta = (Math.PI * ds) / w;
          const bump = 0.5 * (1 + Math.cos(theta));
          const dBump = (-0.5 * Math.PI * Math.sin(theta)) / w;
          const ddBump = (-0.5 * Math.PI * Math.PI * Math.cos(theta)) / (w * w);
          totalOffset += sw.peak * bump;
          totalSlope += sw.peak * dBump;
          totalCurv += sw.peak * ddBump;
        }
      }
      if (Math.abs(totalOffset) > 1e-6 || Math.abs(totalSlope) > 1e-6) {
        bx += rx * totalOffset;
        bz += rz * totalOffset;
        const tanNorm = 1 / Math.hypot(1, totalSlope);
        tx = (seg.tx + rx * totalSlope) * tanNorm;
        tz = (seg.tz + rz * totalSlope) * tanNorm;
        curv = totalCurv;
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

  const ang = seg.startAngle + seg.sweepAngle * u;
  const cosA = Math.cos(ang);
  const sinA = Math.sin(ang);
  const signSweep = seg.sweepAngle >= 0 ? 1 : -1;
  const tx = -sinA * signSweep;
  const tz = cosA * signSweep;

  out.x = seg.cx + seg.radius * cosA;
  out.y = THREE.MathUtils.lerp(seg.y0, seg.y1, u);
  out.z = seg.cz + seg.radius * sinA;
  out.fwdX = seg.isReverse ? -tx : tx;
  out.fwdZ = seg.isReverse ? -tz : tz;
  out.curvature = seg.curvature;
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
  // 1. REUSABLE 1920s/1930s TRUCK BODY & WHEEL GEOMETRIES (ZERO COPLANARS)
  // =========================================================================
  const BODY_PIVOT_Y = 0.62;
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

    // Frame rails, axles, bumper, crank
    for (const side of [-1, 1] as const) {
      addBox(0.12, 0.16, 5.15, side * 0.48, 0.56, 0.0, mats.rustedIron);
    }
    addCyl(0.055, 0.055, 1.64, 8, 0, 0.43, 1.76, mats.rustedIron, 0, 0, Math.PI * 0.5);
    addCyl(0.055, 0.055, 1.64, 8, 0, 0.50, -1.56, mats.rustedIron, 0, 0, Math.PI * 0.5);
    addBox(1.96, 0.16, 0.14, 0, 0.54, 2.6, mats.rustedIron);
    addCyl(0.035, 0.035, 0.22, 8, 0, 0.64, 2.68, mats.agedBrass, Math.PI * 0.5, 0, 0);

    // Upright hood & tall radiator shell
    addBox(0.94, 0.78, 1.24, 0, 1.18, 1.76, bodyMat);
    addBox(0.90, 0.10, 1.26, 0, 1.60, 1.76, bodyMat);
    addBox(0.92, 0.88, 0.16, 0, 1.16, 2.42, radShellMat);
    addBox(0.74, 0.72, 0.06, 0, 1.16, 2.49, mats.rustedIron);
    addCyl(0.065, 0.075, 0.09, 10, 0, 1.64, 2.42, radShellMat);

    // Boxy cab, upright split windshield, roof & sun visor (non-overlapping posts & frame)
    addBox(1.64, 0.84, 0.92, 0, 1.14, 0.72, bodyMat);
    addBox(1.60, 1.56, 0.12, 0, 1.56, 0.28, bodyMat);
    addBox(1.50, 0.72, 0.08, 0, 1.90, 1.13, bodyMat);
    addBox(1.38, 0.58, 0.11, 0, 1.90, 1.13, mats.carGlass);
    addBox(1.74, 0.10, 1.12, 0, 2.34, 0.76, mats.tarPaperRoof);
    addBox(1.66, 0.05, 0.36, 0, 2.28, 1.38, bodyMat, 0.24, 0, 0);

    for (const px of [-0.74, 0.74]) {
      for (const pz of [0.32, 1.12]) {
        addBox(0.08, 0.74, 0.08, px, 1.92, pz, bodyMat);
      }
    }

    // Cab seat & steering wheel silhouette
    addBox(1.42, 0.28, 0.44, 0, 1.12, 0.56, mats.mahoganyWood);
    addCyl(0.03, 0.03, 0.78, 8, 0.38, 1.36, 0.96, mats.rustedIron, -0.52, 0, 0);

    // Front fenders & running boards
    for (const side of [-1, 1] as const) {
      addBox(0.42, 0.06, 0.86, side * 0.78, 0.96, 1.78, fenderMat);
      addBox(0.40, 0.06, 0.58, side * 0.78, 0.82, 2.34, fenderMat, 0.48, 0, 0);
      addBox(0.40, 0.06, 0.58, side * 0.78, 0.74, 1.24, fenderMat, -0.68, 0, 0);
      addBox(0.36, 0.06, 1.14, side * 0.82, 0.52, 0.72, mats.weatheredWood);
    }

    // Timber flatbed + cross beams + slatted stake sides + closed tailgate
    addBox(2.00, 0.14, 2.92, 0, 0.96, -1.24, mats.weatheredWood);
    for (const bz of [-2.4, -1.6, -0.8, -0.05]) {
      addBox(1.86, 0.14, 0.14, 0, 0.82, bz, mats.rustedIron);
    }
    for (const side of [-1, 1] as const) {
      for (const sz of [-2.62, -1.94, -1.25, -0.56, 0.14]) {
        addBox(0.08, 1.12, 0.08, side * 1.0, 1.56, sz, mats.weatheredWood);
      }
      for (const sy of [1.24, 1.56, 1.88]) {
        addBox(0.055, 0.16, 2.76, side * 0.92, sy, -1.24, mats.weatheredWood);
      }
    }
    for (const sy of [1.24, 1.56, 1.88]) {
      addBox(1.76, 0.16, 0.055, 0, sy, 0.15, mats.weatheredWood);
    }
    addBox(1.90, 0.62, 0.075, 0, 1.32, -2.69, mats.weatheredWood);

    // Optional cargo cleanly seated 8mm proud above flatbed deck (y=1.038)
    if (withCargo) {
      addBox(0.84, 0.72, 0.84, -0.44, 1.398, -0.56, mats.crateWood, 0, 0.08, 0);
      addBox(0.72, 0.59, 0.77, 0.46, 1.333, -1.18, mats.crateWood, 0, -0.14, 0);
      addBox(0.62, 0.52, 0.64, -0.32, 2.026, -0.60, mats.crateWood, 0, -0.22, 0);
      addCyl(0.32, 0.32, 0.88, 12, -0.46, 1.478, -1.96, mats.rustedIron);
    }

    // Brass drum headlights + lamp bar + volumetric forward beams
    addCyl(0.022, 0.022, 1.36, 8, 0, 0.96, 2.38, mats.rustedIron, 0, 0, Math.PI * 0.5);
    for (const side of [-1, 1] as const) {
      addCyl(0.028, 0.032, 0.34, 8, side * 0.66, 0.90, 2.38, mats.rustedIron);
      addCyl(0.14, 0.115, 0.24, 12, side * 0.66, 1.08, 2.38, radShellMat, Math.PI * 0.5, 0, 0);
      const lensGeo = new THREE.SphereGeometry(0.125, 10, 8);
      tmpParts.push(lensGeo);
      const lensM = new THREE.Mesh(lensGeo, carLampMat);
      lensM.position.set(side * 0.66, 1.08 - BODY_PIVOT_Y, 2.49);
      tempGroup.add(lensM);
    }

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

  // Pre-build 8 paint variants x 2 cargo configurations (16 light merged templates)
  const variantMeshesMeta: Array<{ variant: number; withCargo: boolean; buckets: StaticBodyBucket[] }> = [];
  for (let v = 0; v < paintPool.length; v++) {
    for (const wc of [false, true]) {
      variantMeshesMeta.push({
        variant: v,
        withCargo: wc,
        buckets: buildMergedBodyParts(v, wc),
      });
    }
  }

  // Shared wheel & brake-lamp geometries (outside bodyPivot so wheels stay planted!)
  const frontTireGeo = regGeo(new THREE.TorusGeometry(0.32, 0.11, 10, 16));
  frontTireGeo.rotateY(Math.PI * 0.5);
  const frontRimGeo = regGeo(new THREE.CylinderGeometry(0.27, 0.27, 0.16, 12));
  frontRimGeo.rotateZ(Math.PI * 0.5);
  const rearTireGeo = regGeo(new THREE.TorusGeometry(0.37, 0.135, 10, 16));
  rearTireGeo.rotateY(Math.PI * 0.5);
  const rearRimGeo = regGeo(new THREE.CylinderGeometry(0.31, 0.31, 0.24, 12));
  rearRimGeo.rotateZ(Math.PI * 0.5);
  const hubCapGeo = regGeo(new THREE.CylinderGeometry(0.085, 0.095, 0.14, 10));
  hubCapGeo.rotateZ(Math.PI * 0.5);
  const brakeLampGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 8));
  brakeLampGeo.rotateX(Math.PI * 0.5);
  const beamGeo = regGeo(new THREE.CylinderGeometry(0.09, 1.75, 10.5, 16, 4, true));
  beamGeo.rotateX(-Math.PI * 0.5);
  beamGeo.translate(0, 0, 5.25);

  const buildWheelGroup = (isFront: boolean, side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    const tire = new THREE.Mesh(isFront ? frontTireGeo : rearTireGeo, mats.carTire);
    const rim = new THREE.Mesh(isFront ? frontRimGeo : rearRimGeo, mats.rustedIron);
    const hub = new THREE.Mesh(hubCapGeo, mats.agedBrass);
    hub.position.set(side * (isFront ? 0.06 : 0.08), 0, 0);
    wg.add(tire, rim, hub);
    return wg;
  };

  // Prebuild truck shadow occluders (hood, cab, stake bed relative to bodyPivot origin at y = BODY_PIVOT_Y)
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
  pushOcc(1.42, 1.08, 1.50, 0, 0.96, 1.65);
  pushOcc(1.70, 1.76, 1.04, 0, 1.48, 0.72);
  pushOcc(2.04, 1.36, 2.90, 0, 1.26, -1.24);
  const nearMaxFloats = nearOccluders.reduce(
    (s, r) => s + r.template.maxOutputTriangles * 9,
    0
  );
  const _occFarMat = new THREE.Matrix4();
  const _occFarPos = new THREE.Vector3();
  const _occFarQuat = new THREE.Quaternion();
  const _occFarScale = new THREE.Vector3(2.0, 2.0, 5.2);
  const _occUp = new THREE.Vector3(0, 1, 0);
  const _occWorldMat = new THREE.Matrix4();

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

  // Instantiate visual pool slots
  const visualSlots: TruckVisualSlot[] = [];
  for (let i = 0; i < TRUCK_POOL_SIZE; i++) {
    const root = new THREE.Group();
    root.name = `driving_truck_${i}`;

    const bodyPivot = new THREE.Group();
    bodyPivot.position.set(0, BODY_PIVOT_Y, 0);
    bodyPivot.rotation.order = 'YXZ';
    root.add(bodyPivot);

    const bodyVariantMeshes: Array<{ variant: number; withCargo: boolean; mesh: THREE.Mesh }> = [];
    for (let mi = 0; mi < variantMeshesMeta.length; mi++) {
      const meta = variantMeshesMeta[mi];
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

    for (const side of [-1, 1] as const) {
      const beam = new THREE.Mesh(beamGeo, mats.carHeadlightBeam);
      beam.position.set(side * 0.66, 1.08 - BODY_PIVOT_Y, 2.50);
      beam.rotation.x = 0.065;
      bodyPivot.add(beam);
    }

    const brakeLampMesh = new THREE.Mesh(brakeLampGeo, brakeIdleMat);
    brakeLampMesh.position.set(-0.72, 0.78 - BODY_PIVOT_Y, -2.69);
    bodyPivot.add(brakeLampMesh);

    const steerFL = new THREE.Group();
    steerFL.position.set(-0.86, 0.43, 1.76);
    const wheelFL = buildWheelGroup(true, -1);
    steerFL.add(wheelFL);

    const steerFR = new THREE.Group();
    steerFR.position.set(0.86, 0.43, 1.76);
    const wheelFR = buildWheelGroup(true, 1);
    steerFR.add(wheelFR);

    const wheelRL = buildWheelGroup(false, -1);
    wheelRL.position.set(-0.90, 0.50, -1.56);

    const wheelRR = buildWheelGroup(false, 1);
    wheelRR.position.set(0.90, 0.50, -1.56);

    root.add(steerFL, steerFR, wheelRL, wheelRR);
    root.visible = false;
    rootGroup.add(root);

    visualSlots.push({
      root,
      bodyPivot,
      steerFL,
      steerFR,
      wheelFL,
      wheelFR,
      wheelRL,
      wheelRR,
      brakeLampMesh,
      bodyVariantMeshes,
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

    // Shuffle destinations and prefer cross-kind (dock <-> store) while allowing any reachable yard
    const scoredDests = candidateDests
      .filter((d) => d.id !== originBay.id)
      .map((d) => {
        const manhattan = Math.abs(d.bx - originBay.bx) + Math.abs(d.bz - originBay.bz);
        const crossKindBonus = d.kind !== originBay.kind ? -2.0 : 0.0;
        const distPenalty = Math.abs(manhattan - 5) * 0.45;
        return { bay: d, score: crossKindBonus + distPenalty + rng() * 1.4 };
      })
      .filter((item) => {
        const m = Math.abs(item.bay.bx - originBay.bx) + Math.abs(item.bay.bz - originBay.bz);
        return m >= 2 && m <= 12;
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

        // Now assemble C1-continuous leaveSegments, roadSegments, enterSegments!
        const R_RIGHT = 5.2;
        const R_LEFT = 7.4;

        // 1) Departure reverse maneuver from originBay onto nodes[0]'s outgoing lane
        const depDir = DIRS[startOpt.dirIdx];
        const depRightDotInward = depDir.rx * oInfo.inwardX + depDir.rz * oInfo.inwardZ;
        const depSameSide = depRightDotInward > 0;
        const depTurnR = depSameSide ? 4.6 : 7.2;
        const depTurnStartDist = depSameSide ? 6.05 : 5.75; // from street centerline along inward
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
          2.6,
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
          2.6,
          true
        );
        // Reverse 90 deg arc: tail travels from outward -> -depDir, so nose ends facing +depDir!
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
          2.5,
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
            4.8,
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
        const arrTurnEndDist = arrSameSide ? 6.05 : 5.75; // distance from street center along inward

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
          4.2,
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
      y: bay.parkY,
      z: bay.parkZ,
      fwdX: bay.parkFwdX,
      fwdZ: bay.parkFwdZ,
      yaw: Math.atan2(bay.parkFwdX, bay.parkFwdZ),
      steerAngle: 0,
      wheelRotFront: 0,
      wheelRotRear: 0,
      signedSpeed: 0,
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
      cabPitchRad: 0,
      cabRollRad: 0,
      cabBounceY: 0,
      engineRpm: 0.12,
      engineLurch: 0,
      brakeSqueal: 0,
      isBraking: false,
      dwellRemaining: initDwell,
      lastDwellDuration: initDwell,
      hasMoved: false,
      completedTrips: 0,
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
    const searchCenterBz = Math.round(
      THREE.MathUtils.clamp(actor.originBay.bz, -14, WATERFRONT_BZ)
    );
    const nearbyBays = getYardBaysInRange(
      seed,
      searchCenterBx - 6,
      searchCenterBx + 6,
      searchCenterBz - 6,
      WATERFRONT_BZ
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
    actor.gear = 0;
    actor.shifting = false;
    actor.clutchPauseTimer = 0;
    actor.shiftEngageTimer = 0;
    actor.yieldBlockedTimer = 0;
    return true;
  };

  const relocateDistantActor = (actor: TruckActorState, playerPos: THREE.Vector3): void => {
    const pbx = Math.round(playerPos.x / GRID_STEP);
    const pbz = Math.min(WATERFRONT_BZ, Math.round(playerPos.z / GRID_STEP));
    const bays = getYardBaysInRange(seed, pbx - 5, pbx + 5, pbz - 5, WATERFRONT_BZ);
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
    actor.y = bestBay.parkY;
    actor.z = bestBay.parkZ;
    actor.fwdX = bestBay.parkFwdX;
    actor.fwdZ = bestBay.parkFwdZ;
    actor.yaw = Math.atan2(bestBay.parkFwdX, bestBay.parkFwdZ);
    actor.signedSpeed = 0;
    actor.gear = 1;
    actor.shifting = false;
    actor.clutchPauseTimer = 0;
    actor.shiftEngageTimer = 0;
    actor.yielding = false;
    actor.brakeSqueal = 0;
    actor.cabPitchRad = 0;
    actor.cabRollRad = 0;
    actor.cabBounceY = 0;
    // Keep strictly >= 120s if already moved previously
    if (actor.hasMoved) {
      actor.dwellRemaining = Math.max(actor.dwellRemaining, TRUCK_MIN_YARD_DWELL_SEC);
    } else {
      actor.dwellRemaining = 3.0 + rng() * 14.0;
    }
  };

  function stepPhysics(
    delta: number,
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

      // Reposition off-screen far-away parked/finished trucks when player travels across the city
      const distPlayer = Math.hypot(actor.x - playerPos.x, actor.z - playerPos.z);
      if (distPlayer > 460 && actor.phase === 'PARKED_IN_YARD') {
        relocateDistantActor(actor, playerPos);
      }

      if (actor.phase === 'PARKED_IN_YARD') {
        actor.dwellRemaining = Math.max(0, actor.dwellRemaining - dt);
        actor.signedSpeed = 0;
        actor.engineRpm = 0.08;
        actor.engineLurch = THREE.MathUtils.lerp(actor.engineLurch, 0, Math.min(1, dt * 8));
        actor.brakeSqueal = THREE.MathUtils.lerp(actor.brakeSqueal, 0, Math.min(1, dt * 12));
        actor.yielding = false;
        actor.yieldJerkPulse = 0;
        actor.isBraking = false;
        actor.steerAngle = THREE.MathUtils.lerp(actor.steerAngle, 0, Math.min(1, dt * 6));

        // Damped suspension settle / brake-slip shudder right after coming to a stop in the bay
        if (actor.haltReboundTimer > 0) {
          actor.haltReboundTimer = Math.max(0, actor.haltReboundTimer - dt);
          const u = 1 - actor.haltReboundTimer / 0.55;
          const decay = Math.exp(-u * 4.5);
          actor.cabPitchRad = 0.032 * decay * Math.cos(u * Math.PI * 3.0);
          actor.cabRollRad = 0.014 * decay * Math.sin(u * Math.PI * 4.0);
          actor.cabBounceY = -0.012 * decay * Math.sin(u * Math.PI * 2.5);
        } else {
          actor.cabPitchRad = THREE.MathUtils.lerp(actor.cabPitchRad, 0, Math.min(1, dt * 8));
          actor.cabRollRad = THREE.MathUtils.lerp(actor.cabRollRad, 0, Math.min(1, dt * 8));
          actor.cabBounceY = THREE.MathUtils.lerp(actor.cabBounceY, 0, Math.min(1, dt * 8));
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
      const motionDirX = isRevPhase ? -_sampleScratch.fwdX : _sampleScratch.fwdX;
      const motionDirZ = isRevPhase ? -_sampleScratch.fwdZ : _sampleScratch.fwdZ;

      // Evaluate yielding / jerky slowing around trucks, streetcars, and cars
      const yieldDecision = evaluateYieldDecision(
        actor.id,
        actor.x,
        actor.z,
        _sampleScratch.fwdX,
        _sampleScratch.fwdZ,
        motionDirX,
        motionDirZ,
        actor.signedSpeed,
        _combinedObstacles,
        actor.yieldBlockedTimer
      );

      actor.yielding = yieldDecision.mustYield;
      if (yieldDecision.mustYield && Math.abs(actor.signedSpeed) < 0.8) {
        actor.yieldBlockedTimer += dt;
      } else {
        actor.yieldBlockedTimer = Math.max(0, actor.yieldBlockedTimer - dt * 1.5);
      }

      actor.lateralOffset = THREE.MathUtils.lerp(
        actor.lateralOffset,
        yieldDecision.desiredLateralShift,
        Math.min(1, dt * 2.4)
      );

      // Compute path stopping distance cap (reverse stopping into street lane or parking in yard bay)
      const remS = Math.max(0, activeTotalLen - actor.pathS);
      const mustStopAtEnd = actor.phase === 'LEAVING_YARD' || actor.phase === 'ENTERING_YARD';
      const baseBrakeDecel = 2.45;
      const endStopCap = mustStopAtEnd
        ? Math.sqrt(Math.max(0, 2 * baseBrakeDecel * Math.max(0, remS - 0.06)))
        : 99;

      // Also cap speed cleanly before upcoming tight corners in roadSegments
      let lookaheadLimit = _sampleScratch.speedLimit;
      if (!isRevPhase) {
        const probeS = Math.min(activeTotalLen, actor.pathS + 14.0);
        const probeOut = sampleTruckPath(activeSegs, probeS, _probeSampleScratch);
        const distToProbe = probeS - actor.pathS;
        if (probeOut.speedLimit < lookaheadLimit && distToProbe > 0.1) {
          const brakeReach = Math.sqrt(
            probeOut.speedLimit * probeOut.speedLimit + 2 * 2.1 * distToProbe
          );
          lookaheadLimit = Math.min(lookaheadLimit, brakeReach);
        }
      }

      let desiredSpeedMag = Math.min(
        lookaheadLimit,
        endStopCap,
        yieldDecision.targetMaxSpeed
      );
      if (yieldDecision.urgentStop) desiredSpeedMag = 0;

      const curSpeedMag = Math.abs(actor.signedSpeed);
      let accelMag = 0;
      let pitchTarget = 0;
      let rollTarget = 0;
      let bounceTarget = 0;
      let targetSqueal = 0;
      let brakingNow = false;
      let jerkyPulse = 0;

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
          const yieldMod = actor.yielding
            ? THREE.MathUtils.clamp(
                0.55 +
                  0.55 * Math.sin(actor.yieldPhase * 11.5) +
                  0.25 * Math.sin(actor.yieldPhase * 19.0),
                0.15,
                1.38
              )
            : 1.0;
          jerkyPulse = actor.yielding ? yieldMod : 0;
          const decelStrength =
            yieldDecision.urgentStop || remS < 4.5 ? baseBrakeDecel * 1.15 : baseBrakeDecel;
          accelMag = -decelStrength * grabWave * yieldMod;
          // Nose-down pitch dive during rough braking (negative rotation.x tilts +Z hood DOWN)
          pitchTarget = (0.036 + (actor.yielding ? 0.012 : 0)) * (0.65 + 0.45 * Math.sin(actor.brakePhase * 16));
          rollTarget = 0.008 * Math.sin(actor.brakePhase * 21);
          bounceTarget = -0.009 * Math.abs(Math.sin(actor.brakePhase * 19));

          if (curSpeedMag > 0.12 && curSpeedMag < 5.8) {
            targetSqueal = THREE.MathUtils.clamp(
              (0.28 + 0.72 * Math.sin((curSpeedMag / 5.8) * Math.PI)) *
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
            actor.engineLurch = THREE.MathUtils.lerp(actor.engineLurch, 0.25, dt * 8);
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
            actor.engineRpm = THREE.MathUtils.lerp(actor.engineRpm, 0.48 + u * 0.28, dt * 10);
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
          actor.engineLurch = THREE.MathUtils.lerp(actor.engineLurch, 0.18 + 0.1 * Math.abs(chug), dt * 6);
        } else {
          // Cruising smoothly
          accelMag = THREE.MathUtils.clamp((desiredSpeedMag - curSpeedMag) * 2.0, -0.5, 0.5);
          actor.engineLurch = THREE.MathUtils.lerp(actor.engineLurch, 0, Math.min(1, dt * 6));
        }
      }

      actor.enginePhase += dt * (1.2 + curSpeedMag * 0.28);
      if (actor.yielding) actor.yieldPhase += dt;
      actor.yieldJerkPulse = jerkyPulse;
      actor.isBraking = brakingNow;
      actor.brakeSqueal = THREE.MathUtils.lerp(
        actor.brakeSqueal,
        targetSqueal,
        Math.min(1, dt * 14)
      );

      // Integrate speed & position along path
      let nextSpeedMag = THREE.MathUtils.clamp(curSpeedMag + accelMag * dt, 0, 9.2);
      if (yieldDecision.urgentStop && nextSpeedMag < 0.35 && curSpeedMag < 0.35) {
        nextSpeedMag = 0;
      }

      // Compute engine RPM smoothly when not clutch-dipped
      if (!(actor.shifting && actor.clutchPauseTimer > 0)) {
        const gearTop = actor.gear <= 1 ? 3.0 : actor.gear === 2 ? 6.0 : 8.8;
        const gearMin = actor.gear <= 1 ? 0.0 : actor.gear === 2 ? 2.5 : 5.2;
        const rpmNorm = THREE.MathUtils.clamp(
          (nextSpeedMag - gearMin) / Math.max(0.5, gearTop - gearMin),
          0.14,
          0.96
        );
        actor.engineRpm = THREE.MathUtils.lerp(actor.engineRpm, rpmNorm, Math.min(1, dt * 7));
      }

      actor.signedSpeed = isRevPhase ? -nextSpeedMag : nextSpeedMag;
      actor.pathS += nextSpeedMag * dt;

      // Wheel roll rotation
      const signedDist = actor.signedSpeed * dt;
      actor.wheelRotFront += signedDist / 0.43;
      actor.wheelRotRear += signedDist / 0.50;

      // Damped cab suspension smoothing
      const smooth = Math.min(1, dt * 11);
      actor.cabPitchRad = THREE.MathUtils.lerp(actor.cabPitchRad, pitchTarget, smooth);
      actor.cabRollRad = THREE.MathUtils.lerp(
        actor.cabRollRad,
        rollTarget - THREE.MathUtils.clamp(_sampleScratch.curvature * nextSpeedMag * 0.02, -0.025, 0.025),
        smooth
      );
      actor.cabBounceY = THREE.MathUtils.lerp(actor.cabBounceY, bounceTarget, smooth);

      const wasMoving = actor.wasMovingLastStep;
      actor.wasMovingLastStep = nextSpeedMag > 0.25;
      if (wasMoving && nextSpeedMag <= 0.12 && brakingNow) {
        actor.haltReboundTimer = 0.52;
      }

      // Transition phases at segment end
      if (actor.pathS >= activeTotalLen - 0.05) {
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
        } else if (actor.phase === 'ENTERING_YARD') {
          const arrivedBay = actor.destBay ?? actor.originBay;
          targetedBayIds.delete(arrivedBay.id);
          occupiedBayIds.add(arrivedBay.id);
          actor.originBay = arrivedBay;
          actor.destBay = null;
          actor.phase = 'PARKED_IN_YARD';
          actor.pathS = 0;
          actor.x = arrivedBay.parkX;
          actor.y = arrivedBay.parkY;
          actor.z = arrivedBay.parkZ;
          actor.fwdX = arrivedBay.parkFwdX;
          actor.fwdZ = arrivedBay.parkFwdZ;
          actor.yaw = Math.atan2(arrivedBay.parkFwdX, arrivedBay.parkFwdZ);
          actor.signedSpeed = 0;
          actor.hasMoved = true;
          actor.completedTrips++;
          // STRICTLY >= 120 seconds (2 minutes) yard dwell after every completed move!
          const dwellDur = TRUCK_MIN_YARD_DWELL_SEC + rng() * 60.0;
          actor.dwellRemaining = dwellDur;
          actor.lastDwellDuration = dwellDur;
          actor.haltReboundTimer = 0.55;
          continue;
        }
      }

      // Update world pose from current phase path
      const postSegs =
        actor.phase === 'LEAVING_YARD'
          ? actor.leaveSegments
          : actor.phase === 'DRIVING_ROAD'
            ? actor.roadSegments
            : actor.enterSegments;
      sampleTruckPath(postSegs, actor.pathS, _sampleScratch);
      const latShiftX = -_sampleScratch.fwdZ * actor.lateralOffset;
      const latShiftZ = _sampleScratch.fwdX * actor.lateralOffset;
      actor.x = _sampleScratch.x + latShiftX;
      actor.y = _sampleScratch.y;
      actor.z = _sampleScratch.z + latShiftZ;
      actor.fwdX = _sampleScratch.fwdX;
      actor.fwdZ = _sampleScratch.fwdZ;
      actor.yaw = Math.atan2(actor.fwdX, actor.fwdZ);
      const targetSteer = THREE.MathUtils.clamp(
        Math.atan(TRUCK_WHEELBASE * _sampleScratch.curvature) * (isRevPhase ? -1 : 1),
        -0.64,
        0.64
      );
      actor.steerAngle = THREE.MathUtils.lerp(actor.steerAngle, targetSteer, Math.min(1, dt * 8));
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
  ): DrivingTruckAudioStatus {
    stepPhysics(delta, playerPos, externalObstacles);

    const hideForHotel = Boolean(options?.hideForHotel);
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

      _sphereScratch.center.set(actor.x, actor.y + 1.25, actor.z);
      _sphereScratch.radius = 4.5;
      const inRangeAndFrustum =
        !hideForHotel &&
        dist < 220 &&
        (dist < 52 || frustum.intersectsSphere(_sphereScratch));

      slot.visible = inRangeAndFrustum;
      slot.root.visible = inRangeAndFrustum;
      if (!inRangeAndFrustum) continue;

      slot.root.position.set(actor.x, actor.y, actor.z);
      slot.root.rotation.y = actor.yaw;

      slot.bodyPivot.position.set(0, BODY_PIVOT_Y + actor.cabBounceY, 0);
      slot.bodyPivot.rotation.set(actor.cabPitchRad, 0, actor.cabRollRad);

      slot.steerFL.rotation.y = actor.steerAngle;
      slot.steerFR.rotation.y = actor.steerAngle;
      slot.wheelFL.rotation.x = actor.wheelRotFront;
      slot.wheelFR.rotation.x = actor.wheelRotFront;
      slot.wheelRL.rotation.x = actor.wheelRotRear;
      slot.wheelRR.rotation.x = actor.wheelRotRear;

      slot.brakeLampMesh.material = actor.isBraking ? brakeOnMat : brakeIdleMat;

      for (let m = 0; m < slot.bodyVariantMeshes.length; m++) {
        const entry = slot.bodyVariantMeshes[m];
        entry.mesh.visible =
          entry.variant === actor.variantIdx && entry.withCargo === actor.withCargo;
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
      const ly = 1.08 - BODY_PIVOT_Y;
      const lz = 2.55;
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

  function resolvePlayerCollision(
    x: number,
    z: number,
    radius: number,
    footY: number,
    preferSide?: -1 | 1
  ): TruckCollisionResult {
    if (footY < -0.45 || footY > 3.1) {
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
      if (!visualSlots[i].visible && Math.hypot(rx - a.x, rz - a.z) > 12.0) continue;
      if (footY < a.y - 0.45 || footY > a.y + 2.5) continue;

      const dx = rx - a.x;
      const dz = rz - a.z;
      if (dx * dx + dz * dz > 5.0 * 5.0) continue;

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
          (penAlong < penLat || signedAlongMotion > TRUCK_HALF_LEN - 0.95);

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
    const detailDistSq = 48 * 48;
    for (let i = 0; i < actors.length; i++) {
      const slot = visualSlots[i];
      if (!slot.visible) continue;
      if (cone.id === headlightPool[i].id) continue;
      const a = actors[i];
      if (!sphereIntersectsCone(a.x, a.y + 1.25, a.z, 3.6, cone)) continue;

      const dx = a.x - cone.origin.x;
      const dz = a.z - cone.origin.z;
      if (dx * dx + dz * dz <= detailDistSq) {
        const buf = getBuffer(ptr + nearMaxFloats);
        for (let k = 0; k < nearOccluders.length; k++) {
          const rec = nearOccluders[k];
          _occWorldMat.multiplyMatrices(slot.bodyMatrixWorld, rec.matrix);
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
      } else {
        const buf = getBuffer(ptr + farHullOccluder.maxOutputTriangles * 9);
        _occFarPos.set(a.x, a.y + 1.15, a.z);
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
    const detailDistSq = 65 * 65;
    const maxDistSq = 120 * 120;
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
      } else {
        const buf = getBuffer(ptr + farHullOccluder.maxOutputTriangles * 9);
        _occFarPos.set(a.x, a.y + 1.15, a.z);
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
      brakeSqueal: a.brakeSqueal,
      yielding: a.yielding,
      yieldJerkPulse: a.yieldJerkPulse,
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
