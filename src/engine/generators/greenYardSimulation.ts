import {
  GREEN_YARD_MAINLINE_HEADWAY,
  GREEN_YARD_PRE_DEPART_SEC,
  GREEN_YARD_SEAM_SPEED,
  GREEN_YARD_SLOT_COUNT,
  GreenYardRoute,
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
}

export interface GreenYardSimulation {
  reset: (seed: number, rngFn?: () => number) => void;
  syncToElapsed: (elapsed: number) => void;
  update: (dt: number) => void;
  getTrains: () => readonly GreenYardTrain[];
  getTrainByUid: (uid: number) => GreenYardTrain | null;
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

function createMulberry(seed: number): () => number {
  let a = (seed | 0) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
  isArrival: boolean
): { dist: number; speed: number; accel: number } {
  const u = Math.max(0, Math.min(1, tau / T));
  const Vr = (GREEN_YARD_SEAM_SPEED * T) / Math.max(1e-3, D);
  const c2 = 3 - Vr;
  const c3 = Vr - 2;
  if (!isArrival) {
    const f = c2 * u * u + c3 * u * u * u;
    const fp = 2 * c2 * u + 3 * c3 * u * u;
    const fpp = 2 * c2 + 6 * c3 * u;
    return {
      dist: D * f,
      speed: (D / T) * fp,
      accel: (D / (T * T)) * fpp,
    };
  }
  const w = 1 - u;
  const f = 1 - (c2 * w * w + c3 * w * w * w);
  const fp = 2 * c2 * w + 3 * c3 * w * w;
  const fpp = -(2 * c2 + 6 * c3 * w);
  return {
    dist: D * f,
    speed: (D / T) * fp,
    accel: (D / (T * T)) * fpp,
  };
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

  const getEmptySlots = (): number[] => {
    const empty: number[] = [];
    for (let s = 0; s < GREEN_YARD_SLOT_COUNT; s++) {
      if (slotOwner[s] === null) empty.push(s);
    }
    return empty;
  };

  const evaluateTrainKinematicsAt = (tr: GreenYardTrain, t: number): void => {
    tr.phaseTime = Math.max(0, t - tr.eventStartTime);

    if (tr.phase === 'arriving') {
      const tau = t - tr.eventStartTime;
      const dA = tr.route.parkS - tr.route.seamS;
      const prof = evalTravelProfile(tau, tr.travelDur, dA, true);
      tr.s = Math.min(tr.route.parkS, tr.route.seamS + prof.dist);
      tr.speed = prof.speed;
      tr.accelNorm = Math.max(-1, Math.min(1, prof.accel / 2.2));
      tr.lightsOn = true;
      tr.doorOpen = 0;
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
    } else if (tr.phase === 'pre_depart') {
      tr.s = tr.route.parkS;
      tr.speed = 0;
      tr.accelNorm = 0;
      tr.lightsOn = true;
      tr.doorOpen = getDoorOpenForPreDepart(tr.phaseTime);
      tr.platformOnlyDoors = false;
    } else {
      const tau = t - tr.eventStartTime;
      const dD = tr.route.seamS - tr.route.parkS;
      const prof = evalTravelProfile(tau, tr.travelDur, dD, false);
      tr.s = tr.route.parkS + prof.dist;
      tr.speed = prof.speed;
      tr.accelNorm = Math.max(-1, Math.min(1, prof.accel / 2.2));
      tr.lightsOn = true;
      tr.doorOpen = 0;
      tr.platformOnlyDoors = false;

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
      });
    }

    syncAllTrainsAt(0);
  };

  reset(initialSeed, rngOverride);

  const advanceTo = (targetTime: number): void => {
    const tGoal = Math.max(simTime, targetTime);

    while (true) {
      let bestTime = Infinity;
      let bestKind:
        | 'dep_done'
        | 'arr_park'
        | 'pre_launch'
        | 'west_pre'
        | 'east_pre'
        | 'west_arr'
        | 'east_arr'
        | null = null;
      let bestIdx = -1;

      for (let i = 0; i < trains.length; i++) {
        const tr = trains[i];
        if (tr.phase === 'departing') {
          if (tr.seamTime < bestTime) {
            bestTime = tr.seamTime;
            bestKind = 'dep_done';
            bestIdx = i;
          }
        } else if (tr.phase === 'arriving') {
          const parkT = tr.eventStartTime + tr.travelDur;
          if (parkT < bestTime) {
            bestTime = parkT;
            bestKind = 'arr_park';
            bestIdx = i;
          }
        } else if (tr.phase === 'pre_depart') {
          const launchT = tr.seamTime - tr.travelDur;
          if (launchT < bestTime) {
            bestTime = launchT;
            bestKind = 'pre_launch';
            bestIdx = i;
          }
        }
      }

      const tWestPre = getWestDepSeamTime(nextWestDepId) - T_WEST_TRAVEL - GREEN_YARD_PRE_DEPART_SEC;
      if (tWestPre < bestTime) {
        bestTime = tWestPre;
        bestKind = 'west_pre';
        bestIdx = -1;
      }

      const tEastPre = getEastDepSeamTime(nextEastDepId) - T_EAST_TRAVEL - GREEN_YARD_PRE_DEPART_SEC;
      if (tEastPre < bestTime) {
        bestTime = tEastPre;
        bestKind = 'east_pre';
        bestIdx = -1;
      }

      const tWestArr = getWestArrSeamTime(nextWestArrId);
      if (tWestArr < bestTime) {
        bestTime = tWestArr;
        bestKind = 'west_arr';
        bestIdx = -1;
      }

      const tEastArr = getEastArrSeamTime(nextEastArrId);
      if (tEastArr < bestTime) {
        bestTime = tEastArr;
        bestKind = 'east_arr';
        bestIdx = -1;
      }

      if (bestKind === null || bestTime > tGoal + 1e-9) {
        break;
      }

      // Ensure all trains update kinematics up to bestTime (and release departing slots at throatClearS) BEFORE spawns
      syncAllTrainsAt(bestTime);

      if (bestKind === 'dep_done') {
        const tr = trains[bestIdx];
        if (slotOwner[tr.slot] === tr.uid) {
          slotOwner[tr.slot] = null;
        }
        recentHandoffs.push({
          uid: tr.uid,
          track: tr.route.mainlineTrack,
          mainlineTrainId: tr.mainlineTrainId,
          dirSign: tr.facingDir,
          seamTime: tr.seamTime,
        });
        trains.splice(bestIdx, 1);
      } else if (bestKind === 'arr_park') {
        const tr = trains[bestIdx];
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
        tr.parkedSince = bestTime;
        tr.eventStartTime = bestTime;
        tr.phaseTime = 0;
      } else if (bestKind === 'pre_launch') {
        const tr = trains[bestIdx];
        tr.phase = 'departing';
        tr.eventStartTime = bestTime;
        tr.phaseTime = 0;
        tr.doorOpen = 0;
        tr.lightsOn = true;
        tr.releasedSlot = false;
        tr.releasedThroat = false;
      } else if (bestKind === 'west_pre' || bestKind === 'east_pre') {
        const isEastDep = bestKind === 'east_pre';
        const wantDir: 1 | -1 = isEastDep ? 1 : -1;
        const depId = isEastDep ? nextEastDepId++ : nextWestDepId++;
        const seamT = isEastDep ? getEastDepSeamTime(depId) : getWestDepSeamTime(depId);
        const candidates = trains.filter((t) => t.phase === 'parked' && t.facingDir === wantDir);
        if (candidates.length > 0) {
          candidates.sort((a, b) => {
            if (a.hasRider !== b.hasRider) return a.hasRider ? -1 : 1;
            return a.parkedSince - b.parkedSince;
          });
          const chosen = candidates[0];
          chosen.phase = 'pre_depart';
          chosen.eventStartTime = bestTime;
          chosen.phaseTime = 0;
          chosen.seamTime = seamT;
          chosen.travelDur = isEastDep ? T_EAST_TRAVEL : T_WEST_TRAVEL;
          chosen.mainlineTrainId = depId;
          chosen.lightsOn = true;
          chosen.doorOpen = 1;
        }
      } else if (bestKind === 'west_arr' || bestKind === 'east_arr') {
        const isWestArr = bestKind === 'west_arr';
        const arrId = isWestArr ? nextWestArrId++ : nextEastArrId++;
        const emptySlots = getEmptySlots();
        if (emptySlots.length > 0) {
          const slot = emptySlots[Math.floor(rng() * emptySlots.length)];
          const end: 'west' | 'east' = isWestArr ? 'west' : 'east';
          const track: 0 | 1 = isWestArr ? 0 : 1;
          const facingDir: 1 | -1 = isWestArr ? 1 : -1;
          const route = getGreenYardRoute(end, track, slot, true);
          const uid = nextUid++;
          slotOwner[slot] = uid;
          trains.push({
            uid,
            slot,
            facingDir,
            phase: 'arriving',
            phaseTime: 0,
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
            eventStartTime: bestTime,
            seamTime: bestTime,
            travelDur: isWestArr ? T_WEST_TRAVEL : T_EAST_TRAVEL,
          });
        }
      }
    }

    simTime = tGoal;
    syncAllTrainsAt(simTime);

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
      if (tr.phase === 'pre_depart') return 'yellow';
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
    claimArrivingTrainForRider,
    getCompletedDepartureHandoff,
    adoptMainlineRider,
    getGantrySignalAspect,
    getPortalSignalAspect,
    getSlotMimicState,
    getSlotMimicFacing,
  };
}
