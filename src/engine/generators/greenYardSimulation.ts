import {
  GREEN_YARD_CENTER_X,
  GREEN_YARD_PRE_DEPART_SEC,
  GREEN_YARD_SLOT_COUNT,
  GreenYardRoute,
  createEmptyRouteSample,
  evalGreenYardRouteAtS,
  getGreenYardRoute,
} from './greenYardPath';

export type GreenYardTrainPhase = 'arriving' | 'parked' | 'pre_depart' | 'departing';
export type GreenYardSignalAspect = 'red' | 'yellow' | 'green';
export type GreenYardMimicState = 'empty' | 'parked' | 'pre_depart' | 'moving';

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
}

export interface GreenYardSimulation {
  reset: (seed: number, rngFn?: () => number) => void;
  update: (dt: number) => void;
  getTrains: () => readonly GreenYardTrain[];
  getTrainByUid: (uid: number) => GreenYardTrain | null;
  adoptMainlineRider: (dirSign: 1 | -1, worldX: number) => GreenYardTrain | null;
  getGantrySignalAspect: (end: 'west' | 'east', slot: number) => GreenYardSignalAspect;
  getPortalSignalAspect: (end: 'west' | 'east', track: 0 | 1) => 'red' | 'green';
  getSlotMimicState: (slot: number) => GreenYardMimicState;
  getSlotMimicFacing: (slot: number) => 1 | -1 | 0;
}

function createMulberry(seed: number): () => number {
  let a = (seed | 0) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createGreenYardSimulation(
  initialSeed = 193408,
  rngOverride?: () => number
): GreenYardSimulation {
  let rng: () => number = rngOverride ?? createMulberry(initialSeed ^ 0x47594152);
  let nextUid = 1;
  let trains: GreenYardTrain[] = [];
  const slotOwner: Array<number | null> = new Array(GREEN_YARD_SLOT_COUNT).fill(null);
  let westThroatOwner: number | null = null;
  let eastThroatOwner: number | null = null;
  let arrivalCooldown = 1.5;
  const _sampleScratch = createEmptyRouteSample();

  const clearThroatLocksFor = (uid: number): void => {
    if (westThroatOwner === uid) westThroatOwner = null;
    if (eastThroatOwner === uid) eastThroatOwner = null;
  };

  const reset = (seed: number, customRng?: () => number): void => {
    rng = customRng ?? rngOverride ?? createMulberry(seed ^ 0x47594152);
    nextUid = 1;
    trains = [];
    slotOwner.fill(null);
    westThroatOwner = null;
    eastThroatOwner = null;

    // Shuffle all 10 slots cleanly
    const order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }

    // 8 parked trains + 1 pre-departing train (lights ON, 3s elapsed -> leaves in 7s) + 1 empty slot
    for (let idx = 0; idx < 9; idx++) {
      const slot = order[idx];
      const facingDir: 1 | -1 = idx % 2 === 0 ? 1 : -1;
      const depEnd: 'west' | 'east' = facingDir === 1 ? 'east' : 'west';
      const depTrack: 0 | 1 = facingDir === 1 ? 0 : 1;
      const depRoute = getGreenYardRoute(depEnd, depTrack, slot, false);
      const uid = nextUid++;

      const isPreDepart = idx === 8 && (facingDir === 1 ? eastThroatOwner === null : westThroatOwner === null);
      if (isPreDepart) {
        if (facingDir === 1) eastThroatOwner = uid;
        else westThroatOwner = uid;
      }

      slotOwner[slot] = uid;
      trains.push({
        uid,
        slot,
        facingDir,
        phase: isPreDepart ? 'pre_depart' : 'parked',
        phaseTime: isPreDepart ? 3.0 : rng() * 6.0,
        parkDuration: 11.0 + idx * 2.6 + rng() * 3.0,
        route: depRoute,
        s: depRoute.parkS,
        speed: 0,
        accelNorm: 0,
        doorOpen: 1,
        lightsOn: isPreDepart,
        hasRider: false,
        stationStopTime: 0,
        platformOnlyDoors: false,
        releasedSlot: false,
        releasedThroat: false,
      });
    }

    // Promptly bring an incoming train up one sloped ramp into the 1 empty slot
    arrivalCooldown = 1.4;
  };

  reset(initialSeed, rngOverride);

  const getEmptySlots = (): number[] => {
    const empty: number[] = [];
    for (let s = 0; s < GREEN_YARD_SLOT_COUNT; s++) {
      if (slotOwner[s] === null) empty.push(s);
    }
    return empty;
  };

  const countOccupiedSlots = (): number => {
    let n = 0;
    for (let s = 0; s < GREEN_YARD_SLOT_COUNT; s++) {
      if (slotOwner[s] !== null) n++;
    }
    return n;
  };

  const spawnArrival = (end: 'west' | 'east', slot: number, hasRider = false, worldX?: number): GreenYardTrain => {
    const mainlineTrack: 0 | 1 = end === 'west' ? 0 : 1;
    const facingDir: 1 | -1 = end === 'west' ? 1 : -1;
    const arrRoute = getGreenYardRoute(end, mainlineTrack, slot, true);
    const uid = nextUid++;

    // Find spawnS matching requested worldX (default x=495 West or x=905 East inside portal approach)
    const spawnWorldX = worldX ?? (end === 'west' ? 495.0 : 905.0);
    let spawnS = 0;
    if (end === 'west') {
      spawnS = Math.max(20, Math.min(arrRoute.parkS - 30, spawnWorldX - 390.0));
    } else {
      const mirroredDist = 1400.0 - spawnWorldX - 390.0;
      spawnS = Math.max(20, Math.min(arrRoute.parkS - 30, mirroredDist));
    }

    slotOwner[slot] = uid;
    if (end === 'west') westThroatOwner = uid;
    else eastThroatOwner = uid;

    const train: GreenYardTrain = {
      uid,
      slot,
      facingDir,
      phase: 'arriving',
      phaseTime: 0,
      parkDuration: 12.0 + rng() * 14.0,
      route: arrRoute,
      s: spawnS,
      speed: hasRider ? 12.0 : 11.5,
      accelNorm: 0,
      doorOpen: 0,
      lightsOn: true,
      hasRider,
      stationStopTime: 0,
      platformOnlyDoors: false,
      releasedSlot: false,
      releasedThroat: false,
    };
    trains.push(train);
    return train;
  };

  const adoptMainlineRider = (dirSign: 1 | -1, worldX: number): GreenYardTrain | null => {
    const end: 'west' | 'east' = dirSign > 0 ? 'west' : 'east';
    // Clear any existing un-ridden train holding that arrival throat so the player's mainline train never collides
    const existingOwner = end === 'west' ? westThroatOwner : eastThroatOwner;
    if (existingOwner !== null) {
      const blocker = trains.find((t) => t.uid === existingOwner);
      if (blocker && !blocker.hasRider) {
        if (blocker.phase === 'pre_depart') {
          blocker.phase = 'parked';
          blocker.phaseTime = 0;
          blocker.lightsOn = false;
          blocker.doorOpen = 1;
          clearThroatLocksFor(blocker.uid);
        } else if (blocker.phase === 'arriving' || blocker.phase === 'departing') {
          // Instant yield cleanly off throat if AI train is on track during player transfer
          if (slotOwner[blocker.slot] === blocker.uid) {
            slotOwner[blocker.slot] = null;
          }
          clearThroatLocksFor(blocker.uid);
          trains = trains.filter((t) => t.uid !== blocker.uid);
        }
      }
    }

    let empty = getEmptySlots();
    if (empty.length === 0) {
      // Vacate a parked train without rider cleanly to accept inbound mainline passenger
      const victimIdx = trains.findIndex((t) => t.phase === 'parked' && !t.hasRider);
      if (victimIdx >= 0) {
        const victim = trains[victimIdx];
        slotOwner[victim.slot] = null;
        clearThroatLocksFor(victim.uid);
        trains.splice(victimIdx, 1);
      }
      empty = getEmptySlots();
    }
    if (empty.length === 0) return null;
    const chosenSlot = empty[Math.floor(rng() * empty.length)];
    return spawnArrival(end, chosenSlot, true, worldX);
  };

  const getDoorOpenForPreDepart = (phaseTime: number): number => {
    if (phaseTime <= 7.5) return 1.0;
    if (phaseTime >= 9.4) return 0.0;
    const t = (phaseTime - 7.5) / 1.9;
    return 1.0 - t * t * (3 - 2 * t);
  };

  const stepOneTick = (dt: number): void => {
    // 1. Update active trains
    for (let i = trains.length - 1; i >= 0; i--) {
      const tr = trains[i];
      tr.phaseTime += dt;

      if (tr.phase === 'arriving') {
        const prevSpeed = tr.speed;
        const rem = Math.max(0, tr.route.parkS - tr.s);
        evalGreenYardRouteAtS(tr.route, tr.s, _sampleScratch);
        const nearCurve = Math.abs(_sampleScratch.curvature) > 0.002;
        const inThroatZone = Math.abs(_sampleScratch.x - GREEN_YARD_CENTER_X) < 110 && Math.abs(_sampleScratch.x - GREEN_YARD_CENTER_X) > 28;
        const targetCruise = nearCurve || inThroatZone ? 7.5 : 11.5;
        const vBrake = Math.sqrt(2 * 1.45 * rem);
        const vGoal = Math.min(targetCruise, vBrake);

        if (tr.speed < vGoal) {
          tr.speed = Math.min(vGoal, tr.speed + 1.55 * dt);
        } else {
          tr.speed = Math.max(vGoal, tr.speed - 1.65 * dt);
        }
        tr.accelNorm = Math.max(-1, Math.min(1, (tr.speed - prevSpeed) / Math.max(1e-4, 2.2 * dt)));
        tr.s = Math.min(tr.route.parkS, tr.s + tr.speed * dt);
        tr.lightsOn = true;
        tr.doorOpen = 0;

        if (!tr.releasedThroat && tr.s >= tr.route.throatClearS) {
          tr.releasedThroat = true;
          clearThroatLocksFor(tr.uid);
        }

        if (tr.route.parkS - tr.s <= 0.025 || (tr.speed <= 0.08 && tr.route.parkS - tr.s <= 0.35)) {
          // Snap parked at x=700, switch route to directional exit track, turn OFF lights and open doors
          const depEnd: 'west' | 'east' = tr.facingDir === 1 ? 'east' : 'west';
          const depTrack: 0 | 1 = tr.facingDir === 1 ? 0 : 1;
          const depRoute = getGreenYardRoute(depEnd, depTrack, tr.slot, false);
          clearThroatLocksFor(tr.uid);
          tr.route = depRoute;
          tr.s = depRoute.parkS;
          tr.speed = 0;
          tr.accelNorm = 0;
          tr.phase = 'parked';
          tr.phaseTime = 0;
          tr.lightsOn = false;
          tr.doorOpen = 0;
          tr.releasedSlot = false;
          tr.releasedThroat = false;
          tr.platformOnlyDoors = false;
        }
      } else if (tr.phase === 'parked') {
        tr.speed = 0;
        tr.accelNorm = 0;
        tr.lightsOn = false;
        tr.doorOpen = Math.min(1, tr.phaseTime / 1.35);
      } else if (tr.phase === 'pre_depart') {
        tr.speed = 0;
        tr.accelNorm = 0;
        tr.lightsOn = true; // Lights stay on for exact 10s warmup before departure!
        tr.doorOpen = getDoorOpenForPreDepart(tr.phaseTime);

        if (tr.phaseTime >= GREEN_YARD_PRE_DEPART_SEC) {
          tr.phase = 'departing';
          tr.phaseTime = 0;
          tr.doorOpen = 0;
          tr.lightsOn = true;
          tr.releasedSlot = false;
          tr.releasedThroat = false;
          tr.stationStopTime = 0;
        }
      } else {
        // Departing along directional East (Track 0) or West (Track 1) exit route
        const prevSpeed = tr.speed;
        const distOut = tr.s - tr.route.parkS;
        tr.lightsOn = true;
        tr.doorOpen = 0;

        if (!tr.releasedSlot && distOut >= 50.0) {
          tr.releasedSlot = true;
          if (slotOwner[tr.slot] === tr.uid) {
            slotOwner[tr.slot] = null;
          }
        }
        if (!tr.releasedThroat && tr.s >= tr.route.throatClearS) {
          tr.releasedThroat = true;
          clearThroatLocksFor(tr.uid);
        }

        if (tr.hasRider && tr.stationStopTime < 10.0) {
          const remStation = Math.max(0, tr.route.stationStopS - tr.s);
          if (remStation <= 0.03) {
            tr.s = tr.route.stationStopS;
            tr.speed = 0;
            tr.accelNorm = 0;
            tr.platformOnlyDoors = true;
            tr.stationStopTime += dt;
            if (tr.stationStopTime <= 1.2) tr.doorOpen = tr.stationStopTime / 1.2;
            else if (tr.stationStopTime <= 8.4) tr.doorOpen = 1;
            else tr.doorOpen = Math.max(0, (9.8 - tr.stationStopTime) / 1.4);
          } else {
            const targetCruise = distOut < 108.0 ? 7.5 : 12.2;
            const vBrake = Math.sqrt(2 * 1.45 * remStation);
            const vGoal = Math.min(targetCruise, vBrake);
            if (tr.speed < vGoal) tr.speed = Math.min(vGoal, tr.speed + 1.55 * dt);
            else tr.speed = Math.max(vGoal, tr.speed - 1.65 * dt);
            tr.accelNorm = Math.max(-1, Math.min(1, (tr.speed - prevSpeed) / Math.max(1e-4, 2.2 * dt)));
            tr.s = Math.min(tr.route.stationStopS, tr.s + tr.speed * dt);
          }
        } else {
          const targetCruise = distOut < 108.0 ? 7.5 : 12.2;
          if (tr.speed < targetCruise) {
            tr.speed = Math.min(targetCruise, tr.speed + 1.55 * dt);
          } else {
            tr.speed = Math.max(targetCruise, tr.speed - 1.45 * dt);
          }
          tr.accelNorm = Math.max(-1, Math.min(1, (tr.speed - prevSpeed) / Math.max(1e-4, 2.2 * dt)));
          tr.s += tr.speed * dt;

          const limitS = tr.hasRider ? tr.route.stationStopS + 45.0 : tr.route.exitTunnelS;
          if (tr.s >= limitS) {
            if (slotOwner[tr.slot] === tr.uid) slotOwner[tr.slot] = null;
            clearThroatLocksFor(tr.uid);
            trains.splice(i, 1);
            continue;
          }
        }
      }
    }

    // 2. Dispatch a parked train into 10s lights-on pre-departure when ready
    const preDepartCount = trains.reduce((acc, t) => acc + (t.phase === 'pre_depart' ? 1 : 0), 0);
    const parkedCount = trains.reduce((acc, t) => acc + (t.phase === 'parked' ? 1 : 0), 0);
    const occupiedCount = countOccupiedSlots();
    const hasReadyRider = trains.some(
      (t) =>
        t.phase === 'parked' &&
        t.hasRider &&
        t.phaseTime >= Math.min(t.parkDuration, 12.0) &&
        (t.facingDir === -1 ? westThroatOwner === null : eastThroatOwner === null)
    );

    if (preDepartCount < 2 && (hasReadyRider || occupiedCount >= 8 || parkedCount >= 8)) {
      const readyCandidates = trains.filter((t) => {
        if (t.phase !== 'parked') return false;
        const reqPark = t.hasRider ? Math.min(t.parkDuration, 12.0) : t.parkDuration;
        if (t.phaseTime < reqPark && occupiedCount < GREEN_YARD_SLOT_COUNT) return false;
        const needWest = t.facingDir === -1;
        return needWest ? westThroatOwner === null : eastThroatOwner === null;
      });
      if (readyCandidates.length > 0) {
        readyCandidates.sort((a, b) => {
          if (a.hasRider !== b.hasRider) return a.hasRider ? -1 : 1;
          return (b.phaseTime - b.parkDuration) - (a.phaseTime - a.parkDuration);
        });
        const chosen = readyCandidates[0];
        chosen.phase = 'pre_depart';
        chosen.phaseTime = 0;
        chosen.lightsOn = true;
        chosen.doorOpen = 1;
        if (chosen.facingDir === 1) eastThroatOwner = chosen.uid;
        else westThroatOwner = chosen.uid;
      }
    }

    // 3. Dispatch incoming train into a randomly picked empty slot
    const emptySlots = getEmptySlots();
    if (emptySlots.length > 0) {
      arrivalCooldown -= dt;
      if (arrivalCooldown <= 0) {
        const eastOpen = eastThroatOwner === null;
        const westOpen = westThroatOwner === null;
        if (westOpen || eastOpen) {
          let chosenEnd: 'west' | 'east';
          if (westOpen && eastOpen) {
            const eastFacingCount = trains.filter((t) => t.facingDir === 1).length;
            const westFacingCount = trains.filter((t) => t.facingDir === -1).length;
            if (eastFacingCount < westFacingCount) chosenEnd = 'west';
            else if (westFacingCount < eastFacingCount) chosenEnd = 'east';
            else chosenEnd = rng() < 0.5 ? 'west' : 'east';
          } else {
            chosenEnd = westOpen ? 'west' : 'east';
          }
          const randomSlot = emptySlots[Math.floor(rng() * emptySlots.length)];
          spawnArrival(chosenEnd, randomSlot, false);
          arrivalCooldown = emptySlots.length >= 3 ? 2.8 + rng() * 1.6 : 6.0 + rng() * 5.0;
        } else {
          arrivalCooldown = 1.0;
        }
      }
    }
  };

  const update = (dt: number): void => {
    const clampedDt = Math.max(0, Math.min(0.25, dt));
    if (clampedDt <= 0) return;
    const subSteps = Math.max(1, Math.ceil(clampedDt / 0.05));
    const subDt = clampedDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      stepOneTick(subDt);
    }
  };

  const getTrains = (): readonly GreenYardTrain[] => trains;

  const getTrainByUid = (uid: number): GreenYardTrain | null => {
    for (let i = 0; i < trains.length; i++) {
      if (trains[i].uid === uid) return trains[i];
    }
    return null;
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
    const lockUid = end === 'west' ? westThroatOwner : eastThroatOwner;
    if (lockUid === null) return 'red';
    const tr = getTrainByUid(lockUid);
    if (!tr || (tr.phase !== 'arriving' && tr.phase !== 'departing')) return 'red';
    return tr.route.mainlineTrack === track ? 'green' : 'red';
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
    update,
    getTrains,
    getTrainByUid,
    adoptMainlineRider,
    getGantrySignalAspect,
    getPortalSignalAspect,
    getSlotMimicState,
    getSlotMimicFacing,
  };
}
