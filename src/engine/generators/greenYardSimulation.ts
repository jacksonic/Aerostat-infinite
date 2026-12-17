import {
  GREEN_YARD_MAINLINE_HEADWAY,
  GREEN_YARD_PRE_DEPART_SEC,
  GREEN_YARD_SEAM_SPEED,
  GREEN_YARD_SLOT_COUNT,
  GreenYardRoute,
  createEmptyYardCarPose,
  evalGreenYardCarPose,
  getGreenYardRoute,
} from './greenYardPath';

export type GreenYardTrainPhase = 'arriving' | 'parked' | 'pre_depart' | 'departing';
export type GreenYardSignalAspect = 'red' | 'yellow' | 'green';
export type GreenYardMimicState = 'empty' | 'parked' | 'pre_depart' | 'moving';

export interface GreenYardDepartureHandoff {
  uid: number;
  track: 0 | 1;
  mainlineTrainId: number;
  dirSign: 1 | -1;
  seamTime: number;
}

export interface GreenYardTrain {
  uid: number;
  slot: number;
  facingDir: 1 | -1;
  phase: GreenYardTrainPhase;
  phaseTime: number;
  parkDuration: number;
  route: GreenYardRoute;
  s: number;
  speed: number;
  accelNorm: number;
  doorOpen: number;
  lightsOn: boolean;
  hasRider: boolean;
  stationStopTime: number;
  platformOnlyDoors: boolean;
  releasedSlot: boolean;
  releasedThroat: boolean;
  mainlineTrainId: number;
  parkedSince: number;
  eventStartTime: number;
  seamTime: number;
  travelDur: number;
  yielding: boolean;
  timingOffsetSec: number;
}

export interface GreenYardSimulation {
  reset: (seed: number, rngFn?: () => number) => void;
  syncToElapsed: (elapsed: number) => void;
  update: (dt: number) => void;
  getTrains: () => readonly GreenYardTrain[];
  getTrainByUid: (uid: number) => GreenYardTrain | null;
  hasActiveMainlineTrain: (track: 0 | 1, mainlineTrainId: number) => boolean;
  claimArrivingTrainForRider: (end: 'west' | 'east', mainlineTrainId: number) => GreenYardTrain | null;
  getCompletedDepartureHandoff: (uid: number) => GreenYardDepartureHandoff | null;
  adoptMainlineRider: (dirSign: 1 | -1, worldX: number) => GreenYardTrain | null;
  getGantrySignalAspect: (end: 'west' | 'east', slot: number) => GreenYardSignalAspect;
  getPortalSignalAspect: (end: 'west' | 'east', track: 0 | 1) => 'red' | 'green';
  getSlotMimicState: (slot: number) => GreenYardMimicState;
  getSlotMimicFacing: (slot: number) => 1 | -1 | 0;
}

const T_WEST_TRAVEL = 17.0;
const T_EAST_TRAVEL = 23.0;
const HANDOFF_RETENTION_SEC = 10.0;

const SUBWAY_CAR_OFFSETS = [-16.68, -5.56, 5.56, 16.68] as const;
const SIM_SUBSTEP_SEC = 0.05;
const CAR_LOOKAHEAD_HALF_L = 6.20;
const CAR_LOOKAHEAD_HALF_W = 1.66; // Strictly < 2.15m (half of 4.30m yard slot pitch)
const YARD_SERVICE_BRAKE = 2.6;
const YARD_MAX_BRAKE = 4.5;
const YARD_MAX_ACCEL = 2.8;
const YARD_PARK_DECEL = 1.6;
const YARD_RECOVERY_MAX_SPEED = GREEN_YARD_SEAM_SPEED * 1.24;
const YARD_CONFLICT_CLEAR_PAD = 11.0;
const YARD_FOLLOW_STOP_PAD = 10.0;
const YARD_LOOKAHEAD_MAX_T = 7.5;
const YARD_LOOKAHEAD_STEP_T = 0.30;
const YARD_LOOKAHEAD_MAX_DIST = 115.0;
const YARD_LOOKAHEAD_STEP_S = 5.5;
const YARD_CLEAR_SCAN_MAX_T = 10.5;

interface CarBox2D {
  x: number;
  z: number;
  fx: number;
  fz: number;
  rx: number;
  rz: number;
}

interface RouteCarLut {
  len: number;
  count: number;
  x: Float32Array;
  z: Float32Array;
  fx: Float32Array;
  fz: Float32Array;
}

interface Center2D {
  x: number;
  z: number;
  fx: number;
  fz: number;
}

function createEmptyCarBox2D(): CarBox2D {
  return { x: 0, z: 0, fx: 1, fz: 0, rx: 0, rz: 1 };
}

const routeLutCache = new Map<string, RouteCarLut>();
const routePairOverlapCache = new Map<string, boolean>();
const _lutPoseScratch = createEmptyYardCarPose();

const _boxesA: CarBox2D[] = [
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
];
const _boxesB: CarBox2D[] = [
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
];
const _boxesTmp: CarBox2D[] = [
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
];
const _pairBoxesA: CarBox2D[] = [
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
];
const _pairBoxesB: CarBox2D[] = [
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
  createEmptyCarBox2D(),
];

const _centerA: Center2D = { x: 0, z: 0, fx: 1, fz: 0 };
const _centerB: Center2D = { x: 0, z: 0, fx: 1, fz: 0 };
const _centerTmpA: Center2D = { x: 0, z: 0, fx: 1, fz: 0 };
const _centerTmpB: Center2D = { x: 0, z: 0, fx: 1, fz: 0 };
const _centerEndA: Center2D = { x: 0, z: 0, fx: 1, fz: 0 };
const _centerFutA: Center2D = { x: 0, z: 0, fx: 1, fz: 0 };
const _centerFutB: Center2D = { x: 0, z: 0, fx: 1, fz: 0 };
const _profileScratch = { dist: 0, speed: 0, accel: 0 };
const _nominalScratch = { sNom: 0, vNom: 0, aNom: 0 };

function createMulberry(seed: number): () => number {
  let a = (seed | 0) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampVal(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Exact C2-continuous cubic travel profile matching:
 * - departure: s(0) = 0, v(0) = 0 at parked center (x=700), s(T) = D, v(T) = GREEN_YARD_SEAM_SPEED at seamS
 * - arrival:   s(0) = 0, v(0) = GREEN_YARD_SEAM_SPEED at seamS, s(T) = D, v(T) = 0 at parked center (x=700)
 */
function evalTravelProfile(
  tau: number,
  T: number,
  D: number,
  isArrival: boolean,
  out = _profileScratch
): { dist: number; speed: number; accel: number } {
  const u = Math.max(0, Math.min(1, tau / T));
  const Vr = (GREEN_YARD_SEAM_SPEED * T) / Math.max(1e-3, D);
  const c2 = 3 - Vr;
  const c3 = Vr - 2;
  if (!isArrival) {
    const f = c2 * u * u + c3 * u * u * u;
    const fp = 2 * c2 * u + 3 * c3 * u * u;
    const fpp = 2 * c2 + 6 * c3 * u;
    out.dist = D * f;
    out.speed = (D / T) * fp;
    out.accel = (D / (T * T)) * fpp;
    return out;
  }
  const w = 1 - u;
  const f = 1 - (c2 * w * w + c3 * w * w * w);
  const fp = 2 * c2 * w + 3 * c3 * w * w;
  const fpp = -(2 * c2 + 6 * c3 * w);
  out.dist = D * f;
  out.speed = (D / T) * fp;
  out.accel = (D / (T * T)) * fpp;
  return out;
}

// Exact mainline seam event schedules for lineZ === 0 (matched 1:1 with evalLocalTrainById)
function getWestArrSeamTime(k: number): number {
  return k * GREEN_YARD_MAINLINE_HEADWAY + 86.0;
}

function getEastArrSeamTime(k: number): number {
  return k * GREEN_YARD_MAINLINE_HEADWAY - 146.5;
}

function getWestDepSeamTime(m: number): number {
  return m * GREEN_YARD_MAINLINE_HEADWAY - 80.5;
}

function getEastDepSeamTime(m: number): number {
  return m * GREEN_YARD_MAINLINE_HEADWAY + 152.0;
}

function getDoorOpenForPreDepart(phaseTime: number): number {
  if (phaseTime <= 7.5) return 1.0;
  if (phaseTime >= 9.4) return 0.0;
  const t = (phaseTime - 7.5) / 1.9;
  return 1.0 - t * t * (3 - 2 * t);
}

function getRouteCarLut(route: GreenYardRoute): RouteCarLut {
  let lut = routeLutCache.get(route.key);
  if (lut) return lut;
  const count = Math.ceil(route.totalLength) + 1;
  const x = new Float32Array(count);
  const z = new Float32Array(count);
  const fx = new Float32Array(count);
  const fz = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const pose = evalGreenYardCarPose(
      route,
      Math.min(route.totalLength, i),
      0,
      _lutPoseScratch
    );
    x[i] = pose.carX;
    z[i] = pose.carZ;
    fx[i] = pose.rightZ;
    fz[i] = -pose.rightX;
  }
  lut = { len: route.totalLength, count, x, z, fx, fz };
  routeLutCache.set(route.key, lut);
  return lut;
}

function sampleLutCenter(lut: RouteCarLut, s: number, out: Center2D): Center2D {
  const sc = clampVal(s, 0, lut.len);
  const i0 = sc >= lut.len ? lut.count - 1 : Math.floor(sc);
  const i1 = i0 + 1 < lut.count ? i0 + 1 : i0;
  const stepLen = i1 > i0 && i1 === lut.count - 1 ? Math.max(1e-6, lut.len - i0) : 1;
  const f = i1 > i0 ? clampVal((sc - i0) / stepLen, 0, 1) : 0;
  out.x = lut.x[i0] + (lut.x[i1] - lut.x[i0]) * f;
  out.z = lut.z[i0] + (lut.z[i1] - lut.z[i0]) * f;
  const fx = lut.fx[i0] + (lut.fx[i1] - lut.fx[i0]) * f;
  const fz = lut.fz[i0] + (lut.fz[i1] - lut.fz[i0]) * f;
  const inv = 1 / (Math.hypot(fx, fz) || 1);
  out.fx = fx * inv;
  out.fz = fz * inv;
  return out;
}

function evalTrainBoxes2D(lut: RouteCarLut, s: number, boxes: CarBox2D[]): void {
  for (let i = 0; i < 4; i++) {
    const sc = clampVal(s + SUBWAY_CAR_OFFSETS[i], 0, lut.len);
    const i0 = sc >= lut.len ? lut.count - 1 : Math.floor(sc);
    const i1 = i0 + 1 < lut.count ? i0 + 1 : i0;
    const stepLen = i1 > i0 && i1 === lut.count - 1 ? Math.max(1e-6, lut.len - i0) : 1;
    const f = i1 > i0 ? clampVal((sc - i0) / stepLen, 0, 1) : 0;
    const box = boxes[i];
    box.x = lut.x[i0] + (lut.x[i1] - lut.x[i0]) * f;
    box.z = lut.z[i0] + (lut.z[i1] - lut.z[i0]) * f;
    const fx = lut.fx[i0] + (lut.fx[i1] - lut.fx[i0]) * f;
    const fz = lut.fz[i0] + (lut.fz[i1] - lut.fz[i0]) * f;
    const inv = 1 / (Math.hypot(fx, fz) || 1);
    box.fx = fx * inv;
    box.fz = fz * inv;
    box.rx = -box.fz;
    box.rz = box.fx;
  }
}

/**
 * Exact 4-axis 2D OBB SAT check in XZ using normalized 2D unit axes.
 */
function carBoxesOverlapXZ(
  a: CarBox2D,
  b: CarBox2D,
  halfL: number,
  halfW: number
): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const bound = 2 * (halfL + halfW);
  if (dx * dx + dz * dz > bound * bound) return false;

  {
    const dist = Math.abs(dx * a.fx + dz * a.fz);
    const rb =
      halfL * Math.abs(b.fx * a.fx + b.fz * a.fz) +
      halfW * Math.abs(b.rx * a.fx + b.rz * a.fz);
    if (dist > halfL + rb) return false;
  }
  {
    const dist = Math.abs(dx * a.rx + dz * a.rz);
    const rb =
      halfL * Math.abs(b.fx * a.rx + b.fz * a.rz) +
      halfW * Math.abs(b.rx * a.rx + b.rz * a.rz);
    if (dist > halfW + rb) return false;
  }
  {
    const dist = Math.abs(dx * b.fx + dz * b.fz);
    const ra =
      halfL * Math.abs(a.fx * b.fx + a.fz * b.fz) +
      halfW * Math.abs(a.rx * b.fx + a.rz * b.fz);
    if (dist > ra + halfL) return false;
  }
  {
    const dist = Math.abs(dx * b.rx + dz * b.rz);
    const ra =
      halfL * Math.abs(a.fx * b.rx + a.fz * b.rz) +
      halfW * Math.abs(a.rx * b.rx + a.rz * b.rz);
    if (dist > ra + halfW) return false;
  }
  return true;
}

function isStraightCorridorX(x: number): boolean {
  return x <= 569 || x >= 831 || (x >= 687 && x <= 713);
}

function trainBoxesOverlapPreB(
  lutA: RouteCarLut,
  sA: number,
  boxesA: CarBox2D[],
  centerB: { x: number; z: number },
  boxesB: CarBox2D[],
  halfL: number,
  halfW: number
): boolean {
  const cA = sampleLutCenter(lutA, sA, _centerTmpA);
  if (Math.abs(cA.x - centerB.x) > 47 || Math.abs(cA.z - centerB.z) > 32) {
    return false;
  }
  if (
    isStraightCorridorX(cA.x) &&
    isStraightCorridorX(centerB.x) &&
    Math.abs(cA.z - centerB.z) > 2 * halfW + 0.05
  ) {
    return false;
  }
  evalTrainBoxes2D(lutA, sA, boxesA);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (carBoxesOverlapXZ(boxesA[i], boxesB[j], halfL, halfW)) return true;
    }
  }
  return false;
}

function trainBoxesOverlap(
  lutA: RouteCarLut,
  sA: number,
  boxesA: CarBox2D[],
  lutB: RouteCarLut,
  sB: number,
  boxesB: CarBox2D[],
  halfL: number,
  halfW: number
): boolean {
  const cA = sampleLutCenter(lutA, sA, _centerTmpA);
  const cB = sampleLutCenter(lutB, sB, _centerTmpB);
  if (Math.abs(cA.x - cB.x) > 47 || Math.abs(cA.z - cB.z) > 32) {
    return false;
  }
  if (
    isStraightCorridorX(cA.x) &&
    isStraightCorridorX(cB.x) &&
    Math.abs(cA.z - cB.z) > 2 * halfW + 0.05
  ) {
    return false;
  }
  evalTrainBoxes2D(lutA, sA, boxesA);
  evalTrainBoxes2D(lutB, sB, boxesB);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (carBoxesOverlapXZ(boxesA[i], boxesB[j], halfL, halfW)) return true;
    }
  }
  return false;
}

function routesCanEverOverlap(routeA: GreenYardRoute, routeB: GreenYardRoute): boolean {
  if (routeA.end !== routeB.end && routeA.slot !== routeB.slot) {
    return false;
  }
  const key =
    routeA.key <= routeB.key ? `${routeA.key}|${routeB.key}` : `${routeB.key}|${routeA.key}`;
  const cached = routePairOverlapCache.get(key);
  if (cached !== undefined) return cached;

  const lutA = getRouteCarLut(routeA);
  const lutB = getRouteCarLut(routeB);
  const minSA = Math.min(routeA.seamS, routeA.parkS);
  const maxSA = Math.min(routeA.totalLength, Math.max(routeA.seamS, routeA.parkS) + 55);
  const minSB = Math.min(routeB.seamS, routeB.parkS);
  const maxSB = Math.min(routeB.totalLength, Math.max(routeB.seamS, routeB.parkS) + 55);

  let overlap = false;
  for (let sA = minSA; sA <= maxSA + 1e-6 && !overlap; sA += 4.0) {
    const sAC = Math.min(maxSA, sA);
    for (let sB = minSB; sB <= maxSB + 1e-6; sB += 4.0) {
      const sBC = Math.min(maxSB, sB);
      if (
        trainBoxesOverlap(
          lutA,
          sAC,
          _pairBoxesA,
          lutB,
          sBC,
          _pairBoxesB,
          CAR_LOOKAHEAD_HALF_L,
          CAR_LOOKAHEAD_HALF_W
        )
      ) {
        overlap = true;
        break;
      }
    }
  }
  routePairOverlapCache.set(key, overlap);
  return overlap;
}

function getTrainMaxLookS(tr: GreenYardTrain): number {
  return tr.phase === 'arriving'
    ? tr.route.parkS
    : Math.min(tr.route.totalLength, tr.route.seamS + 55);
}

function evalNominalState(
  tr: GreenYardTrain,
  t: number,
  out = _nominalScratch
): { sNom: number; vNom: number; aNom: number } {
  if (tr.phase === 'arriving') {
    const tau = t - tr.eventStartTime;
    const dA = tr.route.parkS - tr.route.seamS;
    const prof = evalTravelProfile(tau, tr.travelDur, dA, true);
    out.sNom = Math.min(tr.route.parkS, tr.route.seamS + prof.dist);
    out.vNom = prof.speed;
    out.aNom = prof.accel;
    return out;
  }
  if (tr.phase === 'departing') {
    const tau = t - tr.eventStartTime;
    const dD = tr.route.seamS - tr.route.parkS;
    const prof = evalTravelProfile(tau, tr.travelDur, dD, false);
    out.sNom = tr.route.parkS + prof.dist;
    out.vNom = prof.speed;
    out.aNom = prof.accel;
    return out;
  }
  out.sNom = tr.route.parkS;
  out.vNom = 0;
  out.aNom = 0;
  return out;
}

export function createGreenYardSimulation(
  initialSeed = 193408,
  rngOverride?: () => number
): GreenYardSimulation {
  let rng: () => number = rngOverride ?? createMulberry(initialSeed ^ 0x47594152);
  let nextUid = 1;
  let simTime = 0;
  let trains: GreenYardTrain[] = [];
  const slotOwner: Array<number | null> = new Array(GREEN_YARD_SLOT_COUNT).fill(null);
  const recentHandoffs: GreenYardDepartureHandoff[] = [];

  let nextWestArrId = -2;
  let nextEastArrId = 5;
  let nextWestDepId = 4;
  let nextEastDepId = -3;

  // Scratch buffers per substep so stepKinematics allocates zero arrays
  const desiredSpeedBuf: number[] = [];
  const safeLimitBuf: number[] = [];
  const pendingPreLaunchUids: number[] = [];

  const getEmptySlots = (): number[] => {
    const empty: number[] = [];
    for (let s = 0; s < GREEN_YARD_SLOT_COUNT; s++) {
      if (slotOwner[s] === null) empty.push(s);
    }
    return empty;
  };

  const pickArrivalSlot = (): number | null => {
    const emptySlots = getEmptySlots();
    if (emptySlots.length > 0) {
      return emptySlots[Math.floor(rng() * emptySlots.length)];
    }
    let bestDep: GreenYardTrain | null = null;
    let bestProgress = -Infinity;
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (tr.phase !== 'departing') continue;
      const prog = tr.s - tr.route.parkS;
      if (prog > bestProgress) {
        bestProgress = prog;
        bestDep = tr;
      }
    }
    return bestDep ? bestDep.slot : null;
  };

  const _sweepRefCenter = { x: 0, z: 0 };
  const _clearRefCenter = { x: 0, z: 0 };

  /**
   * Checks whether candidate point `routeQ` at `sQ` overlaps any position along `other`'s
   * forward swept path `[sOtherStart, sOtherEnd]`.
   */
  const doesPointOverlapOtherSweep = (
    lutQ: RouteCarLut,
    sQ: number,
    lutOther: RouteCarLut,
    sOtherStart: number,
    sOtherEnd: number
  ): boolean => {
    const qInfo = sampleLutCenter(lutQ, sQ, _centerTmpB);
    _sweepRefCenter.x = qInfo.x;
    _sweepRefCenter.z = qInfo.z;
    evalTrainBoxes2D(lutQ, sQ, _boxesTmp);
    const span = Math.max(0, sOtherEnd - sOtherStart);
    const steps = Math.max(1, Math.ceil(span / YARD_LOOKAHEAD_STEP_S));
    const ds = span / steps;
    for (let k = 0; k <= steps; k++) {
      const sO = sOtherStart + k * ds;
      if (
        trainBoxesOverlapPreB(
          lutOther,
          sO,
          _boxesB,
          _sweepRefCenter,
          _boxesTmp,
          CAR_LOOKAHEAD_HALF_L,
          CAR_LOOKAHEAD_HALF_W
        )
      ) {
        return true;
      }
    }
    return false;
  };

  const estimateClearTimeAgainstS = (
    sCheckA: number,
    lutA: RouteCarLut,
    trainB: GreenYardTrain,
    lutB: RouteCarLut,
    vPredB: number,
    minClearSearchTau: number
  ): number => {
    if (vPredB <= 0.1 || (trainB.phase !== 'arriving' && trainB.phase !== 'departing')) {
      return Infinity;
    }
    const sMaxB = getTrainMaxLookS(trainB);
    const cCheckA = sampleLutCenter(lutA, sCheckA, _centerTmpB);
    _clearRefCenter.x = cCheckA.x;
    _clearRefCenter.z = cCheckA.z;
    evalTrainBoxes2D(lutA, sCheckA, _boxesTmp);

    let sawOverlap = false;
    let lastOverlapTau = -1;
    for (let tau = 0; tau <= YARD_CLEAR_SCAN_MAX_T + 1e-6; tau += YARD_LOOKAHEAD_STEP_T) {
      const sBt = Math.min(sMaxB, trainB.s + vPredB * tau);
      const ov = trainBoxesOverlapPreB(
        lutB,
        sBt,
        _boxesB,
        _clearRefCenter,
        _boxesTmp,
        CAR_LOOKAHEAD_HALF_L,
        CAR_LOOKAHEAD_HALF_W
      );
      if (ov) {
        sawOverlap = true;
        lastOverlapTau = tau;
      } else if (sawOverlap && tau >= minClearSearchTau) {
        return tau + 0.55;
      }
    }
    if (sawOverlap && sMaxB - trainB.s <= vPredB * YARD_CLEAR_SCAN_MAX_T + 0.1) {
      // B stops permanently while still overlapping sCheckA (e.g., arriving into parked slot)
      const sEndOv = trainBoxesOverlapPreB(
        lutB,
        sMaxB,
        _boxesB,
        _clearRefCenter,
        _boxesTmp,
        CAR_LOOKAHEAD_HALF_L,
        CAR_LOOKAHEAD_HALF_W
      );
      if (sEndOv) return Infinity;
    }
    if (lastOverlapTau >= 0) {
      return Math.max(minClearSearchTau, lastOverlapTau + YARD_LOOKAHEAD_STEP_T) + 0.55;
    }
    return minClearSearchTau + 0.55;
  };

  /**
   * Computes predictive collision-free speed cap for `trainA` against all other trains in the yard.
   * Uses strictly antisymmetric right-of-way arbitration so conflicting trains never deadlock.
   */
  const computeSafeSpeedLimit = (
    trainA: GreenYardTrain,
    t: number,
    vDesiredA: number
  ): number => {
    if (trainA.phase !== 'arriving' && trainA.phase !== 'departing') {
      return Infinity;
    }

    let vLimit = Infinity;
    const sMaxA = getTrainMaxLookS(trainA);
    const lutA = getRouteCarLut(trainA.route);
    sampleLutCenter(lutA, trainA.s, _centerA);
    const afx0 = _centerA.fx;
    const afz0 = _centerA.fz;

    const maxScanA = Math.min(YARD_LOOKAHEAD_MAX_DIST, Math.max(0, sMaxA - trainA.s));
    sampleLutCenter(lutA, Math.min(sMaxA, trainA.s + maxScanA), _centerEndA);
    const scanMinXA = Math.min(_centerA.x, _centerEndA.x) - 48;
    const scanMaxXA = Math.max(_centerA.x, _centerEndA.x) + 48;

    const vPredA = Math.max(trainA.speed, vDesiredA, 4.0);
    const sFutA = Math.min(sMaxA, trainA.s + vPredA * YARD_LOOKAHEAD_MAX_T);
    sampleLutCenter(lutA, sFutA, _centerFutA);
    const futMinXA = Math.min(_centerA.x, _centerFutA.x);
    const futMaxXA = Math.max(_centerA.x, _centerFutA.x);

    for (let bIdx = 0; bIdx < trains.length; bIdx++) {
      const trainB = trains[bIdx];
      if (trainB.uid === trainA.uid) continue;

      const bIsStationary = trainB.phase === 'parked' || trainB.phase === 'pre_depart';
      if (!bIsStationary && !routesCanEverOverlap(trainA.route, trainB.route)) {
        continue;
      }

      const lutB = getRouteCarLut(trainB.route);
      sampleLutCenter(lutB, trainB.s, _centerB);
      if (Math.abs(_centerA.x - _centerB.x) > 165) continue;

      if (bIsStationary) {
        if (trainA.slot !== trainB.slot && Math.abs(_centerB.x - 700) <= 1.0) continue;
        if (Math.abs(_centerA.x - _centerB.x) > 125) continue;
      }

      const bfx0 = _centerB.fx;
      const bfz0 = _centerB.fz;
      const dirDot = afx0 * bfx0 + afz0 * bfz0;

      // Step 1: Current-hull spatial forward scan against B at current B.s (skipped when outside swept-X AABB)
      let firstBlockDs = -1;
      if (_centerB.x >= scanMinXA && _centerB.x <= scanMaxXA) {
        evalTrainBoxes2D(lutB, trainB.s, _boxesB);
        for (let ds = 0; ds <= maxScanA + 1e-6; ds += YARD_LOOKAHEAD_STEP_S) {
          const sCheck = Math.min(sMaxA, trainA.s + ds);
          if (
            trainBoxesOverlapPreB(
              lutA,
              sCheck,
              _boxesA,
              _centerB,
              _boxesB,
              CAR_LOOKAHEAD_HALF_L,
              CAR_LOOKAHEAD_HALF_W
            )
          ) {
            firstBlockDs = Math.min(maxScanA, ds);
            break;
          }
        }
      }

      let bAlreadyOccupiesAhead = false;
      if (firstBlockDs >= 0) {
        if (bIsStationary || trainB.speed < 0.5 || dirDot > 0.35) {
          // Case 1a: Same-direction following or stationary B ahead
          const proj = (_centerB.x - _centerA.x) * afx0 + (_centerB.z - _centerA.z) * afz0;
          let aIsRear = true;
          if (!bIsStationary && trainB.speed >= 0.5) {
            if (proj < -0.5 || (Math.abs(proj) <= 0.5 && trainA.uid < trainB.uid)) {
              aIsRear = false;
            }
          }
          if (aIsRear) {
            const dClear = firstBlockDs - YARD_FOLLOW_STOP_PAD;
            const vLead = bIsStationary ? 0 : Math.max(0, trainB.speed * Math.max(0, dirDot));
            const vSafe =
              dClear <= 0
                ? firstBlockDs <= 4.0
                  ? 0
                  : Math.max(0, vLead - 3.5)
                : Math.sqrt(vLead * vLead + 2 * YARD_SERVICE_BRAKE * dClear);
            if (vSafe < vLimit) vLimit = vSafe;
            continue;
          }
        } else if (firstBlockDs > 0) {
          // Case 1b: B is moving across/opposite and already occupies A's upcoming path
          bAlreadyOccupiesAhead = true;
          const sMaxB = getTrainMaxLookS(trainB);
          const maxScanB = Math.min(YARD_LOOKAHEAD_MAX_DIST, Math.max(0, sMaxB - trainB.s));
          let aBlocksB = false;
          evalTrainBoxes2D(lutA, trainA.s, _boxesA);
          for (let dsB = 0; dsB <= maxScanB + 1e-6; dsB += YARD_LOOKAHEAD_STEP_S) {
            const sBCheck = Math.min(sMaxB, trainB.s + dsB);
            if (
              trainBoxesOverlapPreB(
                lutB,
                sBCheck,
                _boxesB,
                _centerA,
                _boxesA,
                CAR_LOOKAHEAD_HALF_L,
                CAR_LOOKAHEAD_HALF_W
              )
            ) {
              aBlocksB = true;
              break;
            }
          }
          const bHasPriority =
            !aBlocksB ||
            (trainB.phase === 'departing' && trainA.phase !== 'departing') ||
            (trainB.phase === trainA.phase &&
              (trainB.seamTime < trainA.seamTime ||
                (trainB.seamTime === trainA.seamTime && trainB.uid < trainA.uid)));

          if (bHasPriority) {
            const vPredB = Math.max(trainB.speed, 2.0);
            const tClearB = estimateClearTimeAgainstS(
              trainA.s + firstBlockDs,
              lutA,
              trainB,
              lutB,
              vPredB,
              0
            );
            const dStop = Math.max(0, firstBlockDs - YARD_CONFLICT_CLEAR_PAD);
            const vStop = Math.sqrt(2 * YARD_SERVICE_BRAKE * dStop);
            const vPace = Number.isFinite(tClearB) ? dStop / Math.max(0.35, tClearB) : 0;
            const vSafe = Math.min(vStop, Math.max(0, vPace));
            if (vSafe < vLimit) vLimit = vSafe;
          }
        }
      }

      if (bIsStationary || bAlreadyOccupiesAhead) continue;

      // Step 2: Predictive time-synchronized lookahead when both A and B are moving
      const sMaxB = getTrainMaxLookS(trainB);
      const nomB = evalNominalState(trainB, t);
      const vPredB = trainB.yielding
        ? Math.max(trainB.speed, 1.5)
        : Math.max(trainB.speed, nomB.vNom, 2.0);

      const sFutB = Math.min(sMaxB, trainB.s + vPredB * YARD_LOOKAHEAD_MAX_T);
      sampleLutCenter(lutB, sFutB, _centerFutB);
      const futMinXB = Math.min(_centerB.x, _centerFutB.x);
      const futMaxXB = Math.max(_centerB.x, _centerFutB.x);
      if (futMaxXA + 48 < futMinXB || futMaxXB + 48 < futMinXA) continue;

      let firstTauHit = -1;
      let lastTauHit = -1;
      for (let tau = YARD_LOOKAHEAD_STEP_T; tau <= YARD_LOOKAHEAD_MAX_T + 1e-6; tau += YARD_LOOKAHEAD_STEP_T) {
        const sAt = Math.min(sMaxA, trainA.s + vPredA * tau);
        const sBt = Math.min(sMaxB, trainB.s + vPredB * tau);
        if (
          trainBoxesOverlap(
            lutA,
            sAt,
            _boxesA,
            lutB,
            sBt,
            _boxesB,
            CAR_LOOKAHEAD_HALF_L,
            CAR_LOOKAHEAD_HALF_W
          )
        ) {
          if (firstTauHit < 0) firstTauHit = tau;
          lastTauHit = tau;
        }
      }

      if (firstTauHit < 0) continue;

      const sAtLast = Math.min(sMaxA, trainA.s + vPredA * lastTauHit);
      const sBtLast = Math.min(sMaxB, trainB.s + vPredB * lastTauHit);
      const sAtHit = Math.min(sMaxA, trainA.s + vPredA * firstTauHit);
      const sBtHit = Math.min(sMaxB, trainB.s + vPredB * firstTauHit);
      const hitA = sampleLutCenter(lutA, sAtHit, _centerTmpA);
      const hitB = sampleLutCenter(lutB, sBtHit, _centerTmpB);
      const dotHit = hitA.fx * hitB.fx + hitA.fz * hitB.fz;

      let sFirstA = sAtHit;
      let shouldYield = false;

      if (dotHit > 0.35) {
        const projNow = (_centerB.x - _centerA.x) * afx0 + (_centerB.z - _centerA.z) * afz0;
        if (projNow > 0.5 || (Math.abs(projNow) <= 0.5 && trainA.uid > trainB.uid)) {
          shouldYield = true;
          for (let sScan = trainA.s; sScan <= sAtLast + 1e-6; sScan += YARD_LOOKAHEAD_STEP_S) {
            const sClamp = Math.min(sAtLast, sScan);
            if (doesPointOverlapOtherSweep(lutA, sClamp, lutB, trainB.s, sBtLast)) {
              sFirstA = sClamp;
              break;
            }
          }
        }
      } else {
        // Crossing or opposite-direction convergence: find entry s along each route into the shared sweep box
        for (let sScan = trainA.s; sScan <= sAtLast + 1e-6; sScan += YARD_LOOKAHEAD_STEP_S) {
          const sClamp = Math.min(sAtLast, sScan);
          if (doesPointOverlapOtherSweep(lutA, sClamp, lutB, trainB.s, sBtLast)) {
            sFirstA = sClamp;
            break;
          }
        }
        let sFirstB = sBtHit;
        for (let sScan = trainB.s; sScan <= sBtLast + 1e-6; sScan += YARD_LOOKAHEAD_STEP_S) {
          const sClamp = Math.min(sBtLast, sScan);
          if (doesPointOverlapOtherSweep(lutB, sClamp, lutA, trainA.s, sAtLast)) {
            sFirstB = sClamp;
            break;
          }
        }

        const tEnterA = Math.max(0, sFirstA - trainA.s) / Math.max(2.0, vPredA);
        const tEnterB = Math.max(0, sFirstB - trainB.s) / Math.max(2.0, vPredB);

        if (tEnterB + 0.4 < tEnterA) {
          shouldYield = true;
        } else if (tEnterA + 0.4 < tEnterB) {
          shouldYield = false;
        } else {
          // Tie-breaker within 0.4s: departing > arriving, then earlier seamTime, then smaller uid
          const bBeatsA =
            (trainB.phase === 'departing' && trainA.phase !== 'departing') ||
            (trainB.phase === trainA.phase &&
              (trainB.seamTime < trainA.seamTime ||
                (trainB.seamTime === trainA.seamTime && trainB.uid < trainA.uid)));
          shouldYield = bBeatsA;
        }
      }

      if (shouldYield) {
        const dToConflict = Math.max(0, sFirstA - trainA.s - YARD_CONFLICT_CLEAR_PAD);
        const tClearB = estimateClearTimeAgainstS(
          sFirstA,
          lutA,
          trainB,
          lutB,
          vPredB,
          lastTauHit
        );
        const vStop = Math.sqrt(2 * YARD_SERVICE_BRAKE * dToConflict);
        const vPace = Number.isFinite(tClearB) ? dToConflict / Math.max(0.35, tClearB) : 0;
        const vSafe = Math.min(vStop, Math.max(0, vPace));
        if (vSafe < vLimit) vLimit = vSafe;
      }
    }

    return vLimit;
  };

  const evaluateTrainKinematicsAt = (tr: GreenYardTrain, t: number): void => {
    tr.phaseTime = Math.max(0, t - tr.eventStartTime);

    if (tr.phase === 'arriving') {
      const nom = evalNominalState(tr, t);
      tr.s = nom.sNom;
      tr.speed = nom.vNom;
      tr.accelNorm = clampVal(nom.aNom / 2.2, -1, 1);
      tr.lightsOn = true;
      tr.doorOpen = 0;
      tr.yielding = false;
      tr.timingOffsetSec = 0;
      if (!tr.releasedThroat && tr.s >= tr.route.throatClearS) {
        tr.releasedThroat = true;
      }
    } else if (tr.phase === 'parked') {
      tr.phaseTime = Math.max(0, t - tr.parkedSince);
      tr.s = tr.route.parkS;
      tr.speed = 0;
      tr.accelNorm = 0;
      tr.lightsOn = false;
      tr.doorOpen = Math.min(1, tr.phaseTime / 1.35);
      tr.platformOnlyDoors = false;
      tr.yielding = false;
      tr.timingOffsetSec = 0;
    } else if (tr.phase === 'pre_depart') {
      tr.s = tr.route.parkS;
      tr.speed = 0;
      tr.accelNorm = 0;
      tr.lightsOn = true;
      tr.doorOpen = getDoorOpenForPreDepart(tr.phaseTime);
      tr.platformOnlyDoors = false;
      tr.yielding = false;
      tr.timingOffsetSec = 0;
    } else {
      const nom = evalNominalState(tr, t);
      tr.s = nom.sNom;
      tr.speed = nom.vNom;
      tr.accelNorm = clampVal(nom.aNom / 2.2, -1, 1);
      tr.lightsOn = true;
      tr.doorOpen = 0;
      tr.platformOnlyDoors = false;
      tr.yielding = false;
      tr.timingOffsetSec = 0;

      if (!tr.releasedThroat && tr.s >= tr.route.throatClearS) {
        tr.releasedThroat = true;
      }
      if (!tr.releasedSlot && tr.s >= tr.route.throatClearS) {
        tr.releasedSlot = true;
        if (slotOwner[tr.slot] === tr.uid) {
          slotOwner[tr.slot] = null;
        }
      }
    }
  };

  const syncAllTrainsAt = (t: number): void => {
    for (let i = 0; i < trains.length; i++) {
      evaluateTrainKinematicsAt(trains[i], t);
    }
  };

  const stepKinematics = (t0: number, dt: number): void => {
    const t1 = t0 + dt;
    desiredSpeedBuf.length = trains.length;
    safeLimitBuf.length = trains.length;

    // First pass: evaluate desired unconstrained speed and predictive collision limits BEFORE mutating any train state
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (tr.phase === 'arriving' || tr.phase === 'departing') {
        const nom1 = evalNominalState(tr, t1);
        const vDes = nom1.vNom;
        desiredSpeedBuf[i] = vDes;
        safeLimitBuf[i] = computeSafeSpeedLimit(tr, t0, vDes);
      } else {
        desiredSpeedBuf[i] = 0;
        safeLimitBuf[i] = Infinity;
      }
    }

    // Second pass: integrate positions & transitions in order-independent manner
    for (let i = trains.length - 1; i >= 0; i--) {
      const tr = trains[i];
      if (tr.phase === 'parked') {
        tr.phaseTime = Math.max(0, t1 - tr.parkedSince);
        tr.s = tr.route.parkS;
        tr.speed = 0;
        tr.accelNorm = 0;
        tr.lightsOn = false;
        tr.doorOpen = Math.min(1, tr.phaseTime / 1.35);
        tr.platformOnlyDoors = false;
        tr.yielding = false;
        tr.timingOffsetSec = 0;
        continue;
      }
      if (tr.phase === 'pre_depart') {
        tr.phaseTime = Math.max(0, t1 - tr.eventStartTime);
        tr.s = tr.route.parkS;
        tr.speed = 0;
        tr.accelNorm = 0;
        tr.lightsOn = true;
        tr.doorOpen = getDoorOpenForPreDepart(tr.phaseTime);
        tr.platformOnlyDoors = false;
        tr.yielding = false;
        tr.timingOffsetSec = 0;
        continue;
      }

      const prevS = tr.s;
      const prevSpeed = tr.speed;
      const vLimit = safeLimitBuf[i];
      const nom0 = evalNominalState(tr, t0);
      const sNom0 = nom0.sNom;
      const vNom0 = nom0.vNom;
      const nom1 = evalNominalState(tr, t1);
      const sNom1 = nom1.sNom;
      const vNom1 = nom1.vNom;
      const aNom1 = nom1.aNom;

      const isInSync = Math.abs(prevS - sNom0) < 0.03 && Math.abs(prevSpeed - vNom0) < 0.08;
      tr.yielding = vLimit < Math.max(vNom0, prevSpeed) - 0.15;
      tr.phaseTime = Math.max(0, t1 - tr.eventStartTime);
      tr.lightsOn = true;
      tr.doorOpen = 0;
      tr.platformOnlyDoors = false;

      const exactDeadlineOk =
        tr.phase === 'departing'
          ? t1 <= tr.seamTime + 1e-6
          : t1 <= tr.eventStartTime + tr.travelDur + 1e-6;

      if (!tr.yielding && isInSync && exactDeadlineOk) {
        // Regime A: exact analytic schedule lock (zero drift, exact seam synchronization)
        tr.s = sNom1;
        tr.speed = vNom1;
        tr.accelNorm = clampVal(aNom1 / 2.2, -1, 1);
        tr.timingOffsetSec = 0;
      } else {
        // Regime B: closed-loop collision braking + Hermite schedule timing restoration
        let aRestore = 0;
        if (tr.phase === 'departing') {
          const dRem = Math.max(0, tr.route.seamS - prevS);
          const tRem = tr.seamTime - t0;
          if (tRem >= 0.75) {
            aRestore = clampVal(
              (6 * dRem - 2 * tRem * (2 * prevSpeed + GREEN_YARD_SEAM_SPEED)) / (tRem * tRem),
              -YARD_MAX_BRAKE,
              YARD_MAX_ACCEL
            );
          } else {
            const vGoal =
              tRem > 0.08
                ? clampVal(dRem / tRem, GREEN_YARD_SEAM_SPEED * 0.7, YARD_RECOVERY_MAX_SPEED)
                : GREEN_YARD_SEAM_SPEED;
            aRestore = clampVal((vGoal - prevSpeed) / 0.25, -YARD_MAX_BRAKE, YARD_MAX_ACCEL);
          }
        } else {
          const dRem = Math.max(0, tr.route.parkS - prevS);
          const tRem = tr.eventStartTime + tr.travelDur - t0;
          if (tRem >= 1.2) {
            aRestore = clampVal(
              (6 * dRem - 4 * tRem * prevSpeed) / (tRem * tRem),
              -YARD_MAX_BRAKE,
              YARD_MAX_ACCEL
            );
          } else {
            const vParkCap = Math.sqrt(2 * YARD_PARK_DECEL * dRem);
            const vGoal =
              dRem <= 0.04
                ? 0
                : Math.min(YARD_RECOVERY_MAX_SPEED, vParkCap, Math.max(1.2, 0.85 * dRem));
            aRestore = clampVal((vGoal - prevSpeed) / 0.30, -YARD_MAX_BRAKE, YARD_MAX_ACCEL);
          }
        }

        const maxSpeedCap =
          tr.phase === 'arriving'
            ? Math.min(
                YARD_RECOVERY_MAX_SPEED,
                Math.sqrt(2 * YARD_PARK_DECEL * Math.max(0, tr.route.parkS - prevS))
              )
            : YARD_RECOVERY_MAX_SPEED;
        const vTarget = Math.min(maxSpeedCap, vLimit);

        let aFinal = aRestore;
        if (prevSpeed + aRestore * dt > vTarget) {
          const aBrake = clampVal(
            (vTarget - prevSpeed) / Math.max(dt, 0.12),
            -YARD_MAX_BRAKE,
            YARD_MAX_ACCEL
          );
          aFinal = Math.min(aRestore, aBrake);
        }

        let vNext = clampVal(prevSpeed + aFinal * dt, 0, maxSpeedCap);
        if (vLimit < prevSpeed && vNext > vTarget) {
          if (vTarget <= 0.25) {
            vNext = Math.max(0, vTarget);
          } else if (vNext > vTarget + 1.5) {
            const emergBrake = clampVal(prevSpeed - YARD_MAX_BRAKE * 1.8 * dt, vTarget, prevSpeed);
            vNext = emergBrake;
          }
        }

        let sNext = prevS + 0.5 * (prevSpeed + vNext) * dt;
        if (tr.phase === 'arriving') {
          sNext = Math.min(tr.route.parkS, sNext);
        }
        tr.s = sNext;
        tr.speed = vNext;
        tr.accelNorm = clampVal(aFinal / 2.2, -1, 1);
        tr.timingOffsetSec = (sNom1 - tr.s) / Math.max(2.0, Math.max(vNom1, GREEN_YARD_SEAM_SPEED * 0.4));
      }

      if (!tr.releasedThroat && tr.s >= tr.route.throatClearS) {
        tr.releasedThroat = true;
      }
      if (tr.phase === 'departing' && !tr.releasedSlot && tr.s >= tr.route.throatClearS) {
        tr.releasedSlot = true;
        if (slotOwner[tr.slot] === tr.uid) {
          slotOwner[tr.slot] = null;
        }
      }

      // Spatial completion transitions
      if (tr.phase === 'arriving' && tr.s >= tr.route.parkS - 0.04 && tr.speed <= 0.45) {
        const depEnd: 'west' | 'east' = tr.facingDir === 1 ? 'east' : 'west';
        const depTrack: 0 | 1 = tr.facingDir === 1 ? 0 : 1;
        const depRoute = getGreenYardRoute(depEnd, depTrack, tr.slot, false);
        tr.route = depRoute;
        tr.phase = 'parked';
        tr.s = depRoute.parkS;
        tr.speed = 0;
        tr.accelNorm = 0;
        tr.lightsOn = false;
        tr.doorOpen = 0;
        tr.releasedSlot = false;
        tr.releasedThroat = false;
        tr.platformOnlyDoors = false;
        tr.parkedSince = t1;
        tr.eventStartTime = t1;
        tr.phaseTime = 0;
        tr.yielding = false;
        tr.timingOffsetSec = 0;
      } else if (tr.phase === 'departing' && tr.s >= tr.route.seamS - 0.001 && t1 >= tr.seamTime - 1e-7) {
        const dsStep = tr.s - prevS;
        let tCross = t1;
        if (dsStep > 1e-6 && prevS < tr.route.seamS) {
          const frac = clampVal((tr.route.seamS - prevS) / dsStep, 0, 1);
          tCross = t0 + frac * dt;
        } else if (prevS >= tr.route.seamS - 0.001) {
          tCross = Math.max(t1, tr.seamTime);
        }
        if (Math.abs(tCross - tr.seamTime) < 0.03) {
          tCross = tr.seamTime;
        }
        if (slotOwner[tr.slot] === tr.uid) {
          slotOwner[tr.slot] = null;
        }
        recentHandoffs.push({
          uid: tr.uid,
          track: tr.route.mainlineTrack,
          mainlineTrainId: tr.mainlineTrainId,
          dirSign: tr.facingDir,
          seamTime: tCross,
        });
        trains.splice(i, 1);
      }
    }
  };

  const reset = (seed: number, customRng?: () => number): void => {
    rng = customRng ?? rngOverride ?? createMulberry(seed ^ 0x47594152);
    nextUid = 1;
    simTime = 0;
    trains = [];
    slotOwner.fill(null);
    recentHandoffs.length = 0;

    nextWestArrId = -2;
    nextEastArrId = 5;
    nextWestDepId = 4;
    nextEastDepId = -3;

    // Shuffle all 10 slots randomly per seed; slot order[9] starts empty
    const order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }

    // order[0]: Active West arrival (mainlineId = -3, seam = -10.0, parks at +7.0)
    {
      const slot = order[0];
      const uid = nextUid++;
      const route = getGreenYardRoute('west', 0, slot, true);
      slotOwner[slot] = uid;
      trains.push({
        uid,
        slot,
        facingDir: 1,
        phase: 'arriving',
        phaseTime: 10.0,
        parkDuration: 20.0,
        route,
        s: route.seamS,
        speed: GREEN_YARD_SEAM_SPEED,
        accelNorm: 0,
        doorOpen: 0,
        lightsOn: true,
        hasRider: false,
        stationStopTime: 0,
        platformOnlyDoors: false,
        releasedSlot: false,
        releasedThroat: false,
        mainlineTrainId: -3,
        parkedSince: 0,
        eventStartTime: -10.0,
        seamTime: -10.0,
        travelDur: T_WEST_TRAVEL,
        yielding: false,
        timingOffsetSec: 0,
      });
    }

    // order[1]: Active East arrival (mainlineId = 4, seam = -18.5, parks at +4.5)
    {
      const slot = order[1];
      const uid = nextUid++;
      const route = getGreenYardRoute('east', 1, slot, true);
      slotOwner[slot] = uid;
      trains.push({
        uid,
        slot,
        facingDir: -1,
        phase: 'arriving',
        phaseTime: 18.5,
        parkDuration: 20.0,
        route,
        s: route.seamS,
        speed: GREEN_YARD_SEAM_SPEED,
        accelNorm: 0,
        doorOpen: 0,
        lightsOn: true,
        hasRider: false,
        stationStopTime: 0,
        platformOnlyDoors: false,
        releasedSlot: false,
        releasedThroat: false,
        mainlineTrainId: 4,
        parkedSince: 0,
        eventStartTime: -18.5,
        seamTime: -18.5,
        travelDur: T_EAST_TRAVEL,
        yielding: false,
        timingOffsetSec: 0,
      });
    }

    // order[2]: Active West departure (mainlineId = 3, launched at -1.5, reaches seam at +15.5)
    {
      const slot = order[2];
      const uid = nextUid++;
      const route = getGreenYardRoute('west', 1, slot, false);
      slotOwner[slot] = uid;
      trains.push({
        uid,
        slot,
        facingDir: -1,
        phase: 'departing',
        phaseTime: 1.5,
        parkDuration: 20.0,
        route,
        s: route.parkS,
        speed: 0,
        accelNorm: 0,
        doorOpen: 0,
        lightsOn: true,
        hasRider: false,
        stationStopTime: 0,
        platformOnlyDoors: false,
        releasedSlot: false,
        releasedThroat: false,
        mainlineTrainId: 3,
        parkedSince: -110.0,
        eventStartTime: -1.5,
        seamTime: 15.5,
        travelDur: T_WEST_TRAVEL,
        yielding: false,
        timingOffsetSec: 0,
      });
    }

    // order[3]: Active East pre_depart (mainlineId = -4, started at -9.0, launches at +1.0, seam at +24.0)
    {
      const slot = order[3];
      const uid = nextUid++;
      const route = getGreenYardRoute('east', 0, slot, false);
      slotOwner[slot] = uid;
      trains.push({
        uid,
        slot,
        facingDir: 1,
        phase: 'pre_depart',
        phaseTime: 9.0,
        parkDuration: 20.0,
        route,
        s: route.parkS,
        speed: 0,
        accelNorm: 0,
        doorOpen: getDoorOpenForPreDepart(9.0),
        lightsOn: true,
        hasRider: false,
        stationStopTime: 0,
        platformOnlyDoors: false,
        releasedSlot: false,
        releasedThroat: false,
        mainlineTrainId: -4,
        parkedSince: -100.0,
        eventStartTime: -9.0,
        seamTime: 24.0,
        travelDur: T_EAST_TRAVEL,
        yielding: false,
        timingOffsetSec: 0,
      });
    }

    // order[4..6]: 3 parked East-facing trains (+1), doors open & lights OFF
    const eastParkedTimes = [-90.0, -60.0, -30.0];
    for (let i = 0; i < 3; i++) {
      const slot = order[4 + i];
      const uid = nextUid++;
      const route = getGreenYardRoute('east', 0, slot, false);
      slotOwner[slot] = uid;
      trains.push({
        uid,
        slot,
        facingDir: 1,
        phase: 'parked',
        phaseTime: -eastParkedTimes[i],
        parkDuration: 20.0,
        route,
        s: route.parkS,
        speed: 0,
        accelNorm: 0,
        doorOpen: 1,
        lightsOn: false,
        hasRider: false,
        stationStopTime: 0,
        platformOnlyDoors: false,
        releasedSlot: false,
        releasedThroat: false,
        mainlineTrainId: -10 - i,
        parkedSince: eastParkedTimes[i],
        eventStartTime: eastParkedTimes[i],
        seamTime: 0,
        travelDur: T_EAST_TRAVEL,
        yielding: false,
        timingOffsetSec: 0,
      });
    }

    // order[7..8]: 2 parked West-facing trains (-1), doors open & lights OFF
    const westParkedTimes = [-75.0, -45.0];
    for (let i = 0; i < 2; i++) {
      const slot = order[7 + i];
      const uid = nextUid++;
      const route = getGreenYardRoute('west', 1, slot, false);
      slotOwner[slot] = uid;
      trains.push({
        uid,
        slot,
        facingDir: -1,
        phase: 'parked',
        phaseTime: -westParkedTimes[i],
        parkDuration: 20.0,
        route,
        s: route.parkS,
        speed: 0,
        accelNorm: 0,
        doorOpen: 1,
        lightsOn: false,
        hasRider: false,
        stationStopTime: 0,
        platformOnlyDoors: false,
        releasedSlot: false,
        releasedThroat: false,
        mainlineTrainId: 10 + i,
        parkedSince: westParkedTimes[i],
        eventStartTime: westParkedTimes[i],
        seamTime: 0,
        travelDur: T_WEST_TRAVEL,
        yielding: false,
        timingOffsetSec: 0,
      });
    }

    syncAllTrainsAt(0);
  };

  reset(initialSeed, rngOverride);

  const processScheduleEventsAt = (t: number): void => {
    const eps = 1e-7;

    // 1. Pre-depart launches
    pendingPreLaunchUids.length = 0;
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (tr.phase === 'pre_depart' && tr.seamTime - tr.travelDur <= t + eps) {
        pendingPreLaunchUids.push(tr.uid);
      }
    }
    for (let i = 0; i < pendingPreLaunchUids.length; i++) {
      const tr = getTrainByUid(pendingPreLaunchUids[i]);
      if (tr && tr.phase === 'pre_depart') {
        const launchT = tr.seamTime - tr.travelDur;
        tr.phase = 'departing';
        tr.eventStartTime = launchT;
        tr.phaseTime = Math.max(0, t - launchT);
        tr.doorOpen = 0;
        tr.lightsOn = true;
        tr.releasedSlot = false;
        tr.releasedThroat = false;
        tr.yielding = false;
        tr.timingOffsetSec = 0;
      }
    }

    // 2. Schedule new West/East pre-departures & mainline arrivals
    while (getWestDepSeamTime(nextWestDepId) - T_WEST_TRAVEL - GREEN_YARD_PRE_DEPART_SEC <= t + eps) {
      const depId = nextWestDepId++;
      const seamT = getWestDepSeamTime(depId);
      const startT = seamT - T_WEST_TRAVEL - GREEN_YARD_PRE_DEPART_SEC;
      const candidates = trains.filter((tr) => tr.phase === 'parked' && tr.facingDir === -1);
      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          if (a.hasRider !== b.hasRider) return a.hasRider ? -1 : 1;
          return a.parkedSince - b.parkedSince;
        });
        const chosen = candidates[0];
        chosen.phase = 'pre_depart';
        chosen.eventStartTime = startT;
        chosen.phaseTime = Math.max(0, t - startT);
        chosen.seamTime = seamT;
        chosen.travelDur = T_WEST_TRAVEL;
        chosen.mainlineTrainId = depId;
        chosen.lightsOn = true;
        chosen.doorOpen = getDoorOpenForPreDepart(chosen.phaseTime);
      }
    }

    while (getEastDepSeamTime(nextEastDepId) - T_EAST_TRAVEL - GREEN_YARD_PRE_DEPART_SEC <= t + eps) {
      const depId = nextEastDepId++;
      const seamT = getEastDepSeamTime(depId);
      const startT = seamT - T_EAST_TRAVEL - GREEN_YARD_PRE_DEPART_SEC;
      const candidates = trains.filter((tr) => tr.phase === 'parked' && tr.facingDir === 1);
      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          if (a.hasRider !== b.hasRider) return a.hasRider ? -1 : 1;
          return a.parkedSince - b.parkedSince;
        });
        const chosen = candidates[0];
        chosen.phase = 'pre_depart';
        chosen.eventStartTime = startT;
        chosen.phaseTime = Math.max(0, t - startT);
        chosen.seamTime = seamT;
        chosen.travelDur = T_EAST_TRAVEL;
        chosen.mainlineTrainId = depId;
        chosen.lightsOn = true;
        chosen.doorOpen = getDoorOpenForPreDepart(chosen.phaseTime);
      }
    }

    while (getWestArrSeamTime(nextWestArrId) <= t + eps) {
      const arrId = nextWestArrId++;
      const arrT = getWestArrSeamTime(arrId);
      const slot = pickArrivalSlot();
      if (slot !== null) {
        const route = getGreenYardRoute('west', 0, slot, true);
        const uid = nextUid++;
        slotOwner[slot] = uid;
        trains.push({
          uid,
          slot,
          facingDir: 1,
          phase: 'arriving',
          phaseTime: Math.max(0, t - arrT),
          parkDuration: 20.0,
          route,
          s: route.seamS,
          speed: GREEN_YARD_SEAM_SPEED,
          accelNorm: 0,
          doorOpen: 0,
          lightsOn: true,
          hasRider: false,
          stationStopTime: 0,
          platformOnlyDoors: false,
          releasedSlot: false,
          releasedThroat: false,
          mainlineTrainId: arrId,
          parkedSince: 0,
          eventStartTime: arrT,
          seamTime: arrT,
          travelDur: T_WEST_TRAVEL,
          yielding: false,
          timingOffsetSec: 0,
        });
      }
    }

    while (getEastArrSeamTime(nextEastArrId) <= t + eps) {
      const arrId = nextEastArrId++;
      const arrT = getEastArrSeamTime(arrId);
      const slot = pickArrivalSlot();
      if (slot !== null) {
        const route = getGreenYardRoute('east', 1, slot, true);
        const uid = nextUid++;
        slotOwner[slot] = uid;
        trains.push({
          uid,
          slot,
          facingDir: -1,
          phase: 'arriving',
          phaseTime: Math.max(0, t - arrT),
          parkDuration: 20.0,
          route,
          s: route.seamS,
          speed: GREEN_YARD_SEAM_SPEED,
          accelNorm: 0,
          doorOpen: 0,
          lightsOn: true,
          hasRider: false,
          stationStopTime: 0,
          platformOnlyDoors: false,
          releasedSlot: false,
          releasedThroat: false,
          mainlineTrainId: arrId,
          parkedSince: 0,
          eventStartTime: arrT,
          seamTime: arrT,
          travelDur: T_EAST_TRAVEL,
          yielding: false,
          timingOffsetSec: 0,
        });
      }
    }
  };

  const advanceTo = (targetTime: number): void => {
    const tGoal = Math.max(simTime, targetTime);

    while (simTime < tGoal - 1e-9) {
      // Flush any events due right at simTime before integrating
      processScheduleEventsAt(simTime);

      let nextEventT = Infinity;
      for (let i = 0; i < trains.length; i++) {
        const tr = trains[i];
        if (tr.phase === 'pre_depart') {
          const launchT = tr.seamTime - tr.travelDur;
          if (launchT > simTime + 1e-9 && launchT < nextEventT) {
            nextEventT = launchT;
          }
        } else if (tr.phase === 'departing') {
          const nom = evalNominalState(tr, simTime);
          if (
            tr.seamTime > simTime + 1e-9 &&
            tr.seamTime < nextEventT &&
            ((!tr.yielding && Math.abs(tr.s - nom.sNom) < 0.05) || tr.s >= tr.route.seamS - 2.0)
          ) {
            nextEventT = tr.seamTime;
          }
        }
      }

      const tWestPre = getWestDepSeamTime(nextWestDepId) - T_WEST_TRAVEL - GREEN_YARD_PRE_DEPART_SEC;
      if (tWestPre > simTime + 1e-9 && tWestPre < nextEventT) nextEventT = tWestPre;

      const tEastPre = getEastDepSeamTime(nextEastDepId) - T_EAST_TRAVEL - GREEN_YARD_PRE_DEPART_SEC;
      if (tEastPre > simTime + 1e-9 && tEastPre < nextEventT) nextEventT = tEastPre;

      const tWestArr = getWestArrSeamTime(nextWestArrId);
      if (tWestArr > simTime + 1e-9 && tWestArr < nextEventT) nextEventT = tWestArr;

      const tEastArr = getEastArrSeamTime(nextEastArrId);
      if (tEastArr > simTime + 1e-9 && tEastArr < nextEventT) nextEventT = tEastArr;

      const stepTarget = Math.min(tGoal, simTime + SIM_SUBSTEP_SEC, nextEventT);
      if (stepTarget > simTime + 1e-9) {
        stepKinematics(simTime, stepTarget - simTime);
        simTime = stepTarget;
      }

      processScheduleEventsAt(simTime);
    }

    for (let i = recentHandoffs.length - 1; i >= 0; i--) {
      if (simTime - recentHandoffs[i].seamTime > HANDOFF_RETENTION_SEC) {
        recentHandoffs.splice(i, 1);
      }
    }
  };

  const syncToElapsed = (elapsed: number): void => {
    if (!Number.isFinite(elapsed)) return;
    if (elapsed + 1e-6 < simTime) {
      reset(initialSeed, rng);
    }
    advanceTo(Math.max(0, elapsed));
  };

  const update = (dt: number): void => {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const stepDt = Math.max(0, dt);
    advanceTo(simTime + stepDt);
  };

  const getTrains = (): readonly GreenYardTrain[] => trains;

  const getTrainByUid = (uid: number): GreenYardTrain | null => {
    for (let i = 0; i < trains.length; i++) {
      if (trains[i].uid === uid) return trains[i];
    }
    return null;
  };

  const hasActiveMainlineTrain = (track: 0 | 1, mainlineTrainId: number): boolean => {
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (
        (tr.phase === 'arriving' || tr.phase === 'departing') &&
        tr.route.mainlineTrack === track &&
        tr.mainlineTrainId === mainlineTrainId
      ) {
        return true;
      }
    }
    return false;
  };

  const claimArrivingTrainForRider = (
    end: 'west' | 'east',
    mainlineTrainId: number
  ): GreenYardTrain | null => {
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (tr.phase === 'arriving' && tr.route.end === end && tr.mainlineTrainId === mainlineTrainId) {
        tr.hasRider = true;
        return tr;
      }
    }
    let fallback: GreenYardTrain | null = null;
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (tr.phase === 'arriving' && tr.route.end === end) {
        if (!fallback || tr.s < fallback.s) {
          fallback = tr;
        }
      }
    }
    if (fallback) {
      fallback.hasRider = true;
    }
    return fallback;
  };

  const getCompletedDepartureHandoff = (uid: number): GreenYardDepartureHandoff | null => {
    for (let i = recentHandoffs.length - 1; i >= 0; i--) {
      if (recentHandoffs[i].uid === uid) {
        return recentHandoffs[i];
      }
    }
    return null;
  };

  const adoptMainlineRider = (dirSign: 1 | -1, worldX: number): GreenYardTrain | null => {
    const end: 'west' | 'east' = dirSign > 0 ? 'west' : 'east';
    let best: GreenYardTrain | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (tr.phase === 'arriving' && tr.route.end === end) {
        const expectedSeam = tr.route.seamS;
        const estX = end === 'west' ? 490.0 + (tr.s - expectedSeam) : 910.0 - (tr.s - expectedSeam);
        const d = Math.abs(estX - worldX);
        if (d < bestDist) {
          bestDist = d;
          best = tr;
        }
      }
    }
    if (best) {
      best.hasRider = true;
      return best;
    }
    return claimArrivingTrainForRider(end, dirSign > 0 ? nextWestArrId - 1 : nextEastArrId - 1);
  };

  const getGantrySignalAspect = (end: 'west' | 'east', slot: number): GreenYardSignalAspect => {
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (tr.slot !== slot) continue;
      const onThisEnd =
        (tr.phase === 'arriving' && tr.route.end === end && !tr.releasedThroat) ||
        ((tr.phase === 'pre_depart' || tr.phase === 'departing') &&
          ((end === 'east' && tr.facingDir === 1) || (end === 'west' && tr.facingDir === -1)) &&
          !tr.releasedThroat);
      if (!onThisEnd) continue;
      if (tr.phase === 'pre_depart' || tr.yielding) return 'yellow';
      return 'green';
    }
    return 'red';
  };

  const getPortalSignalAspect = (end: 'west' | 'east', track: 0 | 1): 'red' | 'green' => {
    for (let i = 0; i < trains.length; i++) {
      const tr = trains[i];
      if (tr.phase !== 'arriving' && tr.phase !== 'departing') continue;
      if (tr.route.end === end && tr.route.mainlineTrack === track && !tr.releasedThroat) {
        return 'green';
      }
    }
    return 'red';
  };

  const getSlotMimicState = (slot: number): GreenYardMimicState => {
    const uid = slotOwner[slot];
    if (uid === null) return 'empty';
    const tr = getTrainByUid(uid);
    if (!tr) return 'empty';
    if (tr.phase === 'parked') return 'parked';
    if (tr.phase === 'pre_depart') return 'pre_depart';
    return 'moving';
  };

  const getSlotMimicFacing = (slot: number): 1 | -1 | 0 => {
    const uid = slotOwner[slot];
    if (uid === null) return 0;
    const tr = getTrainByUid(uid);
    return tr ? tr.facingDir : 0;
  };

  return {
    reset,
    syncToElapsed,
    update,
    getTrains,
    getTrainByUid,
    hasActiveMainlineTrain,
    claimArrivingTrainForRider,
    getCompletedDepartureHandoff,
    adoptMainlineRider,
    getGantrySignalAspect,
    getPortalSignalAspect,
    getSlotMimicState,
    getSlotMimicFacing,
  };
}

