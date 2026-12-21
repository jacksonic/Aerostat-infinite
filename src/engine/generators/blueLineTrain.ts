import * as THREE from 'three';
import { ConeLightData } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  BLUE_FLOOR_Y,
  BLUE_STATIONS,
  BlueStationStyle,
  BlueTrackPose,
  evalBlueTrackPose,
} from './blueLinePath';

export const BLUE_CAR_LEN = 12.6;
export const BLUE_CAR_HALF_W = 1.38;
export const BLUE_CAR_PITCH = 13.4;
export const BLUE_BOGIE_HALF_BASE = 4.3;
export const BLUE_DOOR_XS = [-3.0, 3.0] as const;

export const BLUE_DWELL_SEC = 10.0;
export const BLUE_HEADWAY_SEC = 56.0;
export const BLUE_TRAIN_COUNT = 6; // 3 on Track 0 (NE->NW), 3 on Track 1 (NW->NE)

interface ScheduleLeg {
  sStart: number;
  sEnd: number;
  tArriveStart: number;
  tDepartStart: number;
  tArriveEnd: number;
  styleStart: BlueStationStyle;
  styleEnd: BlueStationStyle;
  stationNameStart: string;
}

interface BlueSchedule {
  legs: ScheduleLeg[];
  totalDur: number;
}

function buildTrackSchedule(track: 0 | 1): BlueSchedule {
  // Track 0 runs NE-8 (idx 0) -> NW-8 (idx 16); Track 1 runs NW-8 (idx 16) -> NE-8 (idx 0)
  const ordered = track === 0 ? [...BLUE_STATIONS] : [...BLUE_STATIONS].reverse();
  const legs: ScheduleLeg[] = [];
  let t = 0;
  for (let i = 0; i < ordered.length - 1; i++) {
    const a = ordered[i];
    const b = ordered[i + 1];
    const dist = Math.abs(b.sCenter - a.sCenter);
    const isUnionLeg = a.style === 'union_curved' || b.style === 'union_curved';
    const avgSpeed = isUnionLeg ? 12.5 : 17.5;
    const travelDur = Math.max(12.0, dist / avgSpeed);
    legs.push({
      sStart: a.sCenter,
      sEnd: b.sCenter,
      tArriveStart: t,
      tDepartStart: t + BLUE_DWELL_SEC,
      tArriveEnd: t + BLUE_DWELL_SEC + travelDur,
      styleStart: a.style,
      styleEnd: b.style,
      stationNameStart: a.name,
    });
    t += BLUE_DWELL_SEC + travelDur;
  }
  return { legs, totalDur: t };
}

const SCHED_T0 = buildTrackSchedule(0);
const SCHED_T1 = buildTrackSchedule(1);

export interface BlueTrainState {
  trainId: number;
  track: 0 | 1;
  sCenter: number;
  doorOpenL: number; // -side (faces center island at 'union_curved' and 'island' stations)
  doorOpenR: number; // +side (faces outside platforms at 'side' stations)
  speedNorm: number;
  stationStyle: BlueStationStyle | null;
  statusLabel: string;
}

export interface BlueCarPose {
  trainId: number;
  track: 0 | 1;
  carIdx: number; // 0 = front, 1 = middle, 2 = rear
  centerX: number;
  centerY: number;
  centerZ: number;
  fwdX: number;
  fwdZ: number;
  sideX: number; // (-fwdZ, fwdX): +side is right/outside, -side is left/island
  sideZ: number;
  yaw: number;
  length: number;
  halfWidth: number;
  doorOpenL: number;
  doorOpenR: number;
  speedNorm: number;
}

export function evalBlueTrainById(
  trainId: number,
  elapsed: number,
  out: BlueTrainState = {
    trainId: 0,
    track: 0,
    sCenter: 0,
    doorOpenL: 0,
    doorOpenR: 0,
    speedNorm: 0,
    stationStyle: null,
    statusLabel: '',
  }
): BlueTrainState {
  const track: 0 | 1 = trainId % 2 === 0 ? 0 : 1;
  const sched = track === 0 ? SCHED_T0 : SCHED_T1;
  const slot = Math.floor(trainId / 2);
  const rawT = (elapsed + slot * BLUE_HEADWAY_SEC) % sched.totalDur;
  const t = rawT < 0 ? rawT + sched.totalDur : rawT;

  let leg = sched.legs[0];
  for (let i = 0; i < sched.legs.length; i++) {
    if (t >= sched.legs[i].tArriveStart && t < sched.legs[i].tArriveEnd) {
      leg = sched.legs[i];
      break;
    }
  }

  let sCenter: number;
  let doorOpenL = 0;
  let doorOpenR = 0;
  let speedNorm = 0;
  let stationStyle: BlueStationStyle | null = null;
  let statusLabel: string;

  if (t <= leg.tDepartStart) {
    // Dwelling at leg.stationNameStart
    sCenter = leg.sStart;
    stationStyle = leg.styleStart;
    const d = t - leg.tArriveStart;
    let open = 1;
    if (d < 1.2) open = d / 1.2;
    else if (d > BLUE_DWELL_SEC - 1.2) open = Math.max(0, (BLUE_DWELL_SEC - d) / 1.2);
    // Single source of truth: -side (doorOpenL) ALWAYS faces island; +side (doorOpenR) ALWAYS faces outside platforms
    if (leg.styleStart === 'side') {
      doorOpenR = open;
    } else {
      doorOpenL = open;
    }
    statusLabel = `Boarding · ${leg.stationNameStart}`;
  } else {
    const travelDur = Math.max(1e-4, leg.tArriveEnd - leg.tDepartStart);
    const u = THREE.MathUtils.clamp((t - leg.tDepartStart) / travelDur, 0, 1);
    const smooth = u * u * (3 - 2 * u);
    sCenter = leg.sStart + (leg.sEnd - leg.sStart) * smooth;
    speedNorm = 4 * u * (1 - u);
    statusLabel = track === 0 ? 'Blue Line · To NW Highlands' : 'Blue Line · To NE Ridge';
  }

  out.trainId = trainId;
  out.track = track;
  out.sCenter = sCenter;
  out.doorOpenL = doorOpenL;
  out.doorOpenR = doorOpenR;
  out.speedNorm = speedNorm;
  out.stationStyle = stationStyle;
  out.statusLabel = statusLabel;
  return out;
}

const _poseFront: BlueTrackPose = { x: 0, z: 0, tx: -1, tz: 0, fwdX: -1, fwdZ: 0, nx: 0, nz: -1, halfSep: 5.2 };
const _poseRear: BlueTrackPose = { x: 0, z: 0, tx: -1, tz: 0, fwdX: -1, fwdZ: 0, nx: 0, nz: -1, halfSep: 5.2 };
const _stateScratch: BlueTrainState = {
  trainId: 0,
  track: 0,
  sCenter: 0,
  doorOpenL: 0,
  doorOpenR: 0,
  speedNorm: 0,
  stationStyle: null,
  statusLabel: '',
};

export function evalBlueCarPose(
  trainId: number,
  carIdx: number,
  elapsed: number,
  out: BlueCarPose = {
    trainId: 0,
    track: 0,
    carIdx: 0,
    centerX: 0,
    centerY: BLUE_FLOOR_Y,
    centerZ: 0,
    fwdX: -1,
    fwdZ: 0,
    sideX: 0,
    sideZ: -1,
    yaw: 0,
    length: BLUE_CAR_LEN,
    halfWidth: BLUE_CAR_HALF_W,
    doorOpenL: 0,
    doorOpenR: 0,
    speedNorm: 0,
  }
): BlueCarPose {
  const st = evalBlueTrainById(trainId, elapsed, _stateScratch);
  const sSign = st.track === 0 ? 1 : -1;
  const sCar = st.sCenter + (1 - carIdx) * BLUE_CAR_PITCH * sSign;
  evalBlueTrackPose(sCar + BLUE_BOGIE_HALF_BASE * sSign, st.track, _poseFront);
  evalBlueTrackPose(sCar - BLUE_BOGIE_HALF_BASE * sSign, st.track, _poseRear);

  const cx = (_poseFront.x + _poseRear.x) * 0.5;
  const cz = (_poseFront.z + _poseRear.z) * 0.5;
  const dx = _poseFront.x - _poseRear.x;
  const dz = _poseFront.z - _poseRear.z;
  const len = Math.hypot(dx, dz) || 1;
  const fwdX = dx / len;
  const fwdZ = dz / len;

  out.trainId = trainId;
  out.track = st.track;
  out.carIdx = carIdx;
  out.centerX = cx;
  out.centerY = BLUE_FLOOR_Y;
  out.centerZ = cz;
  out.fwdX = fwdX;
  out.fwdZ = fwdZ;
  out.sideX = -fwdZ;
  out.sideZ = fwdX;
  out.yaw = Math.atan2(-fwdZ, fwdX);
  out.length = BLUE_CAR_LEN;
  out.halfWidth = BLUE_CAR_HALF_W;
  out.doorOpenL = st.doorOpenL;
  out.doorOpenR = st.doorOpenR;
  out.speedNorm = st.speedNorm;
  return out;
}

interface BlueDoorRig {
  leftLeaf: THREE.Mesh;
  rightLeaf: THREE.Mesh;
  baseX: number;
  side: -1 | 1;
}

interface BlueCarRig {
  root: THREE.Group;
  doorsL: BlueDoorRig[];
  doorsR: BlueDoorRig[];
}

interface BlueTrainRig {
  root: THREE.Group;
  cars: BlueCarRig[];
  headlightOrigin: THREE.Vector3;
  headlightDir: THREE.Vector3;
}

export interface BlueLineTrainSystem {
  group: THREE.Group;
  update: (elapsed: number, focusPos: THREE.Vector3, frustum?: THREE.Frustum) => void;
  getCarPoseById: (trainId: number, carIdx: number, elapsed: number, out?: BlueCarPose) => BlueCarPose;
  findBoardableCarNear: (
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist?: number
  ) => BlueCarPose | null;
  isOpenDoorAt: (relAlong: number, doorOpenL: number, doorOpenR: number) => -1 | 1 | null;
  resolveExteriorCollision: (
    wx: number,
    wy: number,
    wz: number,
    playerRadius: number,
    elapsed: number
  ) => { x: number; z: number } | null;
  getHeadlights: (out: ConeLightData[]) => void;
  dispose: () => void;
}

export function createBlueLineTrainSystem(mats: MaterialLibrary): BlueLineTrainSystem {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const bodyBlueMat = new THREE.MeshStandardMaterial({
    color: 0x164a94,
    roughness: 0.34,
    metalness: 0.45,
  });
  const silverBandMat = new THREE.MeshStandardMaterial({
    color: 0xd0d8e2,
    roughness: 0.28,
    metalness: 0.72,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x262e38,
    roughness: 0.65,
    metalness: 0.25,
  });
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x3b352d,
    roughness: 0.85,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: 0x6b4728,
    roughness: 0.78,
  });
  const winGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe4ae });
  const headlightMat = new THREE.MeshBasicMaterial({ color: 0xfff1cc });
  const doorMat = new THREE.MeshStandardMaterial({
    color: 0x1e5bb0,
    roughness: 0.38,
    metalness: 0.4,
  });
  disposables.push(bodyBlueMat, silverBandMat, roofMat, floorMat, seatMat, winGlowMat, headlightMat, doorMat);

  const floorGeo = new THREE.BoxGeometry(BLUE_CAR_LEN, 0.22, BLUE_CAR_HALF_W * 2);
  const roofGeo = new THREE.BoxGeometry(BLUE_CAR_LEN, 0.22, BLUE_CAR_HALF_W * 1.9);
  const clerestoryGeo = new THREE.BoxGeometry(BLUE_CAR_LEN - 0.8, 0.28, 1.55);
  const skirtGeo = new THREE.BoxGeometry(BLUE_CAR_LEN, 0.92, 0.14);
  const bandGeo = new THREE.BoxGeometry(BLUE_CAR_LEN + 0.04, 0.18, BLUE_CAR_HALF_W * 2 + 0.05);
  const headerGeo = new THREE.BoxGeometry(BLUE_CAR_LEN, 0.42, 0.14);
  const endWallGeo = new THREE.BoxGeometry(0.18, 2.75, BLUE_CAR_HALF_W * 2);
  const winStripGeo = new THREE.BoxGeometry(3.2, 0.85, 0.08);
  const doorLeafGeo = new THREE.BoxGeometry(0.68, 2.08, 0.10);
  const benchGeo = new THREE.BoxGeometry(2.6, 0.42, 0.44);
  const lampGeo = new THREE.SphereGeometry(0.16, 8, 6);
  const bogieGeo = new THREE.BoxGeometry(2.1, 0.65, 2.1);
  disposables.push(
    floorGeo,
    roofGeo,
    clerestoryGeo,
    skirtGeo,
    bandGeo,
    headerGeo,
    endWallGeo,
    winStripGeo,
    doorLeafGeo,
    benchGeo,
    lampGeo,
    bogieGeo
  );

  function buildCar(isLead: boolean): BlueCarRig {
    const root = new THREE.Group();
    const doorsL: BlueDoorRig[] = [];
    const doorsR: BlueDoorRig[] = [];

    // Floor sits at y = 0 in car space (= BLUE_FLOOR_Y in world)
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.set(0, -0.11, 0);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(0, 2.78, 0);
    const clerestory = new THREE.Mesh(clerestoryGeo, silverBandMat);
    clerestory.position.set(0, 3.00, 0);
    const silverBand = new THREE.Mesh(bandGeo, silverBandMat);
    silverBand.position.set(0, 1.05, 0);
    root.add(floor, roof, clerestory, silverBand);

    // Bogies below floor
    for (const bx of [-BLUE_BOGIE_HALF_BASE, BLUE_BOGIE_HALF_BASE]) {
      const bogie = new THREE.Mesh(bogieGeo, mats.rustedIron);
      bogie.position.set(bx, -0.62, 0);
      root.add(bogie);
    }

    // End bulkheads + front lead headlight
    for (const es of [-1, 1] as const) {
      const end = new THREE.Mesh(endWallGeo, bodyBlueMat);
      end.position.set(es * (BLUE_CAR_LEN * 0.5 - 0.09), 1.38, 0);
      root.add(end);
    }
    if (isLead) {
      for (const lz of [-0.55, 0.55]) {
        const hl = new THREE.Mesh(lampGeo, headlightMat);
        hl.position.set(BLUE_CAR_LEN * 0.5 + 0.04, 0.72, lz);
        root.add(hl);
      }
    }

    // Sides: lower skirt, upper header, glowing windows, wooden interior benches, sliding doors
    for (const side of [-1, 1] as const) {
      const sz = side * (BLUE_CAR_HALF_W - 0.07);
      const skirt = new THREE.Mesh(skirtGeo, bodyBlueMat);
      skirt.position.set(0, 0.46, sz);
      const header = new THREE.Mesh(headerGeo, bodyBlueMat);
      header.position.set(0, 2.48, sz);
      root.add(skirt, header);

      for (const wx of [-4.6, 0, 4.6]) {
        const win = new THREE.Mesh(winStripGeo, winGlowMat);
        win.position.set(wx, 1.72, side * (BLUE_CAR_HALF_W - 0.02));
        root.add(win);
      }
      const bench = new THREE.Mesh(benchGeo, seatMat);
      bench.position.set(0, 0.21, side * (BLUE_CAR_HALF_W - 0.34));
      root.add(bench);

      for (const dx of BLUE_DOOR_XS) {
        const leftLeaf = new THREE.Mesh(doorLeafGeo, doorMat);
        leftLeaf.position.set(dx - 0.34, 1.12, side * (BLUE_CAR_HALF_W - 0.05));
        const rightLeaf = new THREE.Mesh(doorLeafGeo, doorMat);
        rightLeaf.position.set(dx + 0.34, 1.12, side * (BLUE_CAR_HALF_W - 0.05));
        root.add(leftLeaf, rightLeaf);
        const rig: BlueDoorRig = { leftLeaf, rightLeaf, baseX: dx, side };
        if (side === -1) doorsL.push(rig);
        else doorsR.push(rig);
      }
    }

    return { root, doorsL, doorsR };
  }

  const trains: BlueTrainRig[] = [];
  for (let i = 0; i < BLUE_TRAIN_COUNT; i++) {
    const tRoot = new THREE.Group();
    const cars: BlueCarRig[] = [buildCar(true), buildCar(false), buildCar(false)];
    for (let c = 0; c < cars.length; c++) {
      tRoot.add(cars[c].root);
    }
    group.add(tRoot);
    trains.push({
      root: tRoot,
      cars,
      headlightOrigin: new THREE.Vector3(),
      headlightDir: new THREE.Vector3(-1, 0, 0),
    });
  }

  const _carPoseScratch: BlueCarPose = {
    trainId: 0,
    track: 0,
    carIdx: 0,
    centerX: 0,
    centerY: BLUE_FLOOR_Y,
    centerZ: 0,
    fwdX: -1,
    fwdZ: 0,
    sideX: 0,
    sideZ: -1,
    yaw: 0,
    length: BLUE_CAR_LEN,
    halfWidth: BLUE_CAR_HALF_W,
    doorOpenL: 0,
    doorOpenR: 0,
    speedNorm: 0,
  };
  const _activeHeadlights: ConeLightData[] = [];
  const _carSphere = new THREE.Sphere(new THREE.Vector3(), 9.0);

  function update(elapsed: number, focusPos: THREE.Vector3, frustum?: THREE.Frustum): void {
    _activeHeadlights.length = 0;
    const undergroundActive = focusPos.y < -12.0;
    group.visible = undergroundActive;
    if (!undergroundActive) return;

    for (let tid = 0; tid < BLUE_TRAIN_COUNT; tid++) {
      const rig = trains[tid];
      let anyVisible = false;
      for (let c = 0; c < 3; c++) {
        const pose = evalBlueCarPose(tid, c, elapsed, _carPoseScratch);
        const carRig = rig.cars[c];
        const dist = Math.hypot(pose.centerX - focusPos.x, pose.centerZ - focusPos.z);
        _carSphere.center.set(pose.centerX, pose.centerY + 1.4, pose.centerZ);
        const visible = dist < 320 && (!frustum || frustum.intersectsSphere(_carSphere));
        carRig.root.visible = visible;
        if (visible) anyVisible = true;
        if (!visible) continue;

        carRig.root.position.set(pose.centerX, pose.centerY, pose.centerZ);
        carRig.root.rotation.y = pose.yaw;

        for (let di = 0; di < carRig.doorsL.length; di++) {
          const d = carRig.doorsL[di];
          const slide = pose.doorOpenL * 0.56;
          d.leftLeaf.position.x = d.baseX - 0.34 - slide;
          d.rightLeaf.position.x = d.baseX + 0.34 + slide;
        }
        for (let di = 0; di < carRig.doorsR.length; di++) {
          const d = carRig.doorsR[di];
          const slide = pose.doorOpenR * 0.56;
          d.leftLeaf.position.x = d.baseX - 0.34 - slide;
          d.rightLeaf.position.x = d.baseX + 0.34 + slide;
        }

        if (c === 0 && dist < 240) {
          rig.headlightOrigin.set(
            pose.centerX + pose.fwdX * (BLUE_CAR_LEN * 0.5 + 0.25),
            pose.centerY + 0.85,
            pose.centerZ + pose.fwdZ * (BLUE_CAR_LEN * 0.5 + 0.25)
          );
          rig.headlightDir.set(pose.fwdX, -0.06, pose.fwdZ).normalize();
          _activeHeadlights.push({
            id: `blue_hl_${tid}`,
            origin: rig.headlightOrigin,
            direction: rig.headlightDir,
            cosInner: Math.cos(0.24),
            cosOuter: Math.cos(0.46),
            sinOuter: Math.sin(0.46),
            range: 46,
            color: 0xfff0cc,
            intensity: 2.2,
            isUnderground: true,
          });
        }
      }
      rig.root.visible = anyVisible;
    }
  }

  function findBoardableCarNear(
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist = 2.4
  ): BlueCarPose | null {
    if (wy < BLUE_FLOOR_Y - 1.2 || wy > BLUE_FLOOR_Y + 2.2) return null;
    for (let tid = 0; tid < BLUE_TRAIN_COUNT; tid++) {
      for (let c = 0; c < 3; c++) {
        const pose = evalBlueCarPose(tid, c, elapsed, _carPoseScratch);
        if (pose.doorOpenL < 0.35 && pose.doorOpenR < 0.35) continue;
        const dx = wx - pose.centerX;
        const dz = wz - pose.centerZ;
        const relAlong = dx * pose.fwdX + dz * pose.fwdZ;
        const relLat = dx * pose.sideX + dz * pose.sideZ;
        if (Math.abs(relAlong) > BLUE_CAR_LEN * 0.5 + 0.2) continue;
        if (Math.abs(relLat) > BLUE_CAR_HALF_W + maxDist) continue;
        if (relLat < 0 && pose.doorOpenL < 0.35) continue;
        if (relLat > 0 && pose.doorOpenR < 0.35) continue;
        for (let di = 0; di < BLUE_DOOR_XS.length; di++) {
          if (Math.abs(relAlong - BLUE_DOOR_XS[di]) < 1.15) {
            return { ...pose };
          }
        }
      }
    }
    return null;
  }

  function isOpenDoorAt(
    relAlong: number,
    doorOpenL: number,
    doorOpenR: number
  ): -1 | 1 | null {
    for (let di = 0; di < BLUE_DOOR_XS.length; di++) {
      if (Math.abs(relAlong - BLUE_DOOR_XS[di]) < 1.05) {
        if (doorOpenL > 0.35) return -1;
        if (doorOpenR > 0.35) return 1;
      }
    }
    return null;
  }

  function resolveExteriorCollision(
    wx: number,
    wy: number,
    wz: number,
    playerRadius: number,
    elapsed: number
  ): { x: number; z: number } | null {
    if (wy < BLUE_FLOOR_Y - 1.0 || wy > BLUE_FLOOR_Y + 3.1) return null;
    for (let tid = 0; tid < BLUE_TRAIN_COUNT; tid++) {
      for (let c = 0; c < 3; c++) {
        const pose = evalBlueCarPose(tid, c, elapsed, _carPoseScratch);
        const dx = wx - pose.centerX;
        const dz = wz - pose.centerZ;
        const along = dx * pose.fwdX + dz * pose.fwdZ;
        const lat = dx * pose.sideX + dz * pose.sideZ;
        const maxAlong = BLUE_CAR_LEN * 0.5 + playerRadius;
        const maxLat = BLUE_CAR_HALF_W + playerRadius;
        if (Math.abs(along) < maxAlong && Math.abs(lat) < maxLat) {
          const pushLat = (lat >= 0 ? maxLat : -maxLat) - lat;
          return { x: wx + pose.sideX * pushLat, z: wz + pose.sideZ * pushLat };
        }
      }
    }
    return null;
  }

  return {
    group,
    update,
    getCarPoseById: evalBlueCarPose,
    findBoardableCarNear,
    isOpenDoorAt,
    resolveExteriorCollision,
    getHeadlights: (out: ConeLightData[]) => {
      out.length = 0;
      for (let i = 0; i < _activeHeadlights.length; i++) {
        out.push(_activeHeadlights[i]);
      }
    },
    dispose: () => {
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
    },
  };
}
