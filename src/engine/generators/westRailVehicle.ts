import * as THREE from 'three';
import { ConeLightData } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  UNIT_BOX_OCCLUDER,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  WEST_RAIL_CAR_SPECS,
  WEST_RAIL_FLOOR_Y,
  WEST_RAIL_HEAD_Y,
  WestRailTrainState,
  evalWestRailTrackX,
  evalWestRailTrainById,
  findActiveWestRailTrainIds,
} from './westRailNetwork';

/**
 * Luxury 1930s Silver Streamliner Diesel Train System ("Silver Zephyr · West Express").
 *
 * Pool of 3 reusable 3-car articulated consists:
 *   Car 0 (North): Fluted stainless shovel-nose diesel locomotive + twin-beam headlight
 *   Car 1 (Center): Luxury silver parlor & dining coach (walkable, glowing brass table lamps)
 *   Car 2 (South): Rounded beavertail observation lounge coach with glowing drumhead
 */

export interface WestRailCarPose {
  trainId: number;
  carIdx: number; // 0 = loco, 1 = parlor, 2 = obs
  centerX: number;
  centerY: number;
  centerZ: number;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  yaw: number;
  length: number;
  halfWidth: number;
  doorOpen: number;
  dir: 1 | -1;
  terminalTrack: 0 | 1;
  atStationIdx: number;
  statusLabel: string;
}

export interface WestRailSystem {
  group: THREE.Group;
  update: (elapsed: number, focusPos: THREE.Vector3, frustum?: THREE.Frustum) => void;
  getTrainStateById: (trainId: number, elapsed: number, out?: WestRailTrainState) => WestRailTrainState;
  getCarPoseById: (trainId: number, carIdx: number, elapsed: number, out?: WestRailCarPose) => WestRailCarPose;
  findBoardableCarNear: (
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist?: number
  ) => WestRailCarPose | null;
  isOpenDoorAt: (carIdx: number, relAlong: number, doorOpen: number) => number | null;
  resolveExteriorCollision: (
    wx: number,
    wy: number,
    wz: number,
    playerRadius: number,
    elapsed: number
  ) => { x: number; z: number } | null;
  getHeadlights: (out: ConeLightData[]) => void;
  getInteriorLights: (out: ConeLightData[]) => void;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

function makeFlutedSilverTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#d8dee6';
  ctx.fillRect(0, 0, 128, 128);
  // Crisp horizontal stainless steel streamliner fluting ribs
  for (let y = 0; y < 128; y += 8) {
    ctx.fillStyle = '#f2f5f9';
    ctx.fillRect(0, y, 128, 2);
    ctx.fillStyle = '#9aa5b4';
    ctx.fillRect(0, y + 4, 128, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  return tex;
}

function makeDrumheadTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(128, 128, 16, 128, 128, 122);
  grad.addColorStop(0, '#fff4d1');
  grad.addColorStop(0.7, '#d4af5a');
  grad.addColorStop(1, '#6e231e');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(128, 128, 122, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f0f4f8';
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.fillStyle = '#241510';
  ctx.font = 'bold 34px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SILVER', 128, 108);
  ctx.fillText('ZEPHYR', 128, 148);
  return new THREE.CanvasTexture(c);
}

// Vestibule door longitudinal offsets in car-local coordinates (+Z = north / front of car)
export function getWestRailDoorOffsets(carIdx: number): readonly number[] {
  if (carIdx === 1) return [-4.2, 4.2];
  if (carIdx === 2) return [4.4];
  return [];
}

export function createWestRailSystem(mats: MaterialLibrary): WestRailSystem {
  const group = new THREE.Group();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  const fluteTex = makeFlutedSilverTexture();
  if (fluteTex) ownedTexs.push(fluteTex);
  const drumTex = makeDrumheadTexture();
  if (drumTex) ownedTexs.push(drumTex);

  // Luxury brushed stainless silver materials
  const flutedSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8dee6,
      map: fluteTex ?? undefined,
      metalness: 0.80,
      roughness: 0.25,
    })
  );
  const smoothSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6ebf0,
      metalness: 0.78,
      roughness: 0.22,
    })
  );
  const crimsonStripeMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x8f1f24, metalness: 0.28, roughness: 0.36 })
  );
  const chromeTrimMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xf4f7fa, metalness: 0.90, roughness: 0.16 })
  );
  const bogieMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x20242a, metalness: 0.55, roughness: 0.62 })
  );
  const glassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc2d8e4,
      metalness: 0.25,
      roughness: 0.14,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const carpetMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x6b1d24, roughness: 0.88, metalness: 0.02 })
  );
  const interiorWoodMat = mats.mahoganyWood;
  const lampGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffe4aa }));
  const headlightGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff5d6 }));
  const markerRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f }));
  const drumheadMat = regMat(
    new THREE.MeshBasicMaterial({ map: drumTex ?? undefined, color: 0xffecc0 })
  );

  // Reusable shared geometries
  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.42, 0.42, 0.16, 10));
  wheelGeo.rotateZ(Math.PI / 2);
  const bogieFrameGeo = regGeo(new THREE.BoxGeometry(1.9, 0.36, 3.2));
  const tableTopGeo = regGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.05, 8));
  const tablePedGeo = regGeo(new THREE.CylinderGeometry(0.05, 0.08, 0.68, 6));
  const lampShadeGeo = regGeo(new THREE.ConeGeometry(0.14, 0.14, 8));
  const chairSeatGeo = regGeo(new THREE.BoxGeometry(0.56, 0.14, 0.52));
  const chairBackGeo = regGeo(new THREE.BoxGeometry(0.56, 0.58, 0.12));

  const addBogie = (parent: THREE.Group, localZ: number, threeAxle: boolean) => {
    const bg = new THREE.Group();
    bg.position.set(0, 0.42, localZ);
    const frame = new THREE.Mesh(bogieFrameGeo, bogieMat);
    frame.position.y = 0.08;
    bg.add(frame);
    const axles = threeAxle ? [-1.15, 0, 1.15] : [-0.95, 0.95];
    for (const az of axles) {
      for (const sgn of [-1, 1] as const) {
        const w = new THREE.Mesh(wheelGeo, bogieMat);
        w.position.set(sgn * 0.72, 0, az);
        bg.add(w);
      }
    }
    parent.add(bg);
  };

  interface BuiltCar {
    root: THREE.Group;
    doors: Array<{ mesh: THREE.Mesh; baseZ: number; dir: number; side: -1 | 1 }>;
  }

  function buildLocomotive(): BuiltCar {
    const root = new THREE.Group();
    const len = 12.6;
    const w = 3.06;
    // Lower skirted fluted stainless body
    const body = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w, 2.55, len - 2.6)), flutedSilverMat);
    body.position.set(0, 2.15, -1.3);
    root.add(body);
    // Streamlined arched roof
    const roof = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(w * 0.5, w * 0.5, len - 2.2, 12, 1, false, 0, Math.PI)), smoothSilverMat);
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.scale.set(1, 0.56, 1);
    roof.position.set(0, 3.42, -1.2);
    root.add(roof);
    // 1930s Sloped shovel-nose cowl (+Z = north front)
    const noseLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.14, 1.85, 2.9)), flutedSilverMat);
    noseLower.position.set(0, 1.72, len * 0.5 - 1.55);
    noseLower.rotation.x = 0.18;
    root.add(noseLower);
    const noseTip = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.95, 1.48, 1.9, 10, 1, false, 0, Math.PI)), smoothSilverMat);
    noseTip.position.set(0, 1.68, len * 0.5 - 0.65);
    noseTip.scale.set(1.0, 1.0, 0.62);
    noseTip.rotation.y = -Math.PI / 2;
    root.add(noseTip);
    // Crimson & chrome Art Deco speed stripes wrapping both sides
    for (const sgn of [-1, 1] as const) {
      const stripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.24, len - 1.0)), crimsonStripeMat);
      stripe.position.set(sgn * (w * 0.5 + 0.01), 2.02, -0.4);
      const chromeRib = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.08, len - 0.8)), chromeTrimMat);
      chromeRib.position.set(sgn * (w * 0.5 + 0.02), 2.18, -0.35);
      root.add(stripe, chromeRib);
    }
    // Chrome V-grille slats on nose
    for (let i = 0; i < 4; i++) {
      const slat = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.5 - i * 0.14, 0.07, 0.18)), chromeTrimMat);
      slat.position.set(0, 1.25 + i * 0.26, len * 0.5 + 0.02 - i * 0.08);
      root.add(slat);
    }
    // Swept wraparound cab windshield
    const cabWindshield = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.35, 0.72, 1.35)), glassMat);
    cabWindshield.position.set(0, 3.05, len * 0.5 - 2.35);
    cabWindshield.rotation.x = 0.26;
    root.add(cabWindshield);
    // Art Deco twin-beam headlight nacelle
    const nacelle = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.30, 0.36, 0.9, 10)), chromeTrimMat);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(0, 3.12, len * 0.5 - 0.65);
    const lens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.24, 8, 6)), headlightGlowMat);
    lens.position.set(0, 3.12, len * 0.5 - 0.16);
    root.add(nacelle, lens);
    // Roof radiator grilles & twin exhaust stacks
    for (const zOff of [-2.0, -4.4]) {
      const stack = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.20, 0.22, 0.34, 8)), bogieMat);
      stack.position.set(0, 4.18, zOff);
      root.add(stack);
    }
    addBogie(root, 3.8, true);
    addBogie(root, -4.1, true);
    return { root, doors: [] };
  }

  function buildCoach(isObs: boolean): BuiltCar {
    const root = new THREE.Group();
    const len = isObs ? 11.8 : 11.6;
    const w = 3.04;
    const floorRelY = WEST_RAIL_FLOOR_Y - WEST_RAIL_HEAD_Y; // 0.73m above railhead
    const doors: BuiltCar['doors'] = [];

    // Floor slab + burgundy luxury carpet aisle
    const floor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w, 0.26, len)), smoothSilverMat);
    floor.position.y = floorRelY - 0.13;
    const carpet = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.18, 0.03, len - 0.4)), carpetMat);
    carpet.position.y = floorRelY + 0.015;
    root.add(floor, carpet);

    // Roof shell
    const roof = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(w * 0.5, w * 0.5, len, 12, 1, false, 0, Math.PI)), smoothSilverMat);
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.scale.set(1, 0.52, 1);
    roof.position.set(0, 3.16, 0);
    // Warm cream glowing interior ceiling strip
    const coveLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.65, 0.06, len - 1.4)), lampGlowMat);
    coveLight.position.set(0, 3.35, 0);
    root.add(roof, coveLight);

    // Fluted lower side skirts, crimson stripe & panoramic glass windows
    const doorOffsets = getWestRailDoorOffsets(isObs ? 2 : 1);
    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (w * 0.5 - 0.04);
      const lower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.10, 1.05, len)), flutedSilverMat);
      lower.position.set(sx, floorRelY + 0.525, 0);
      const stripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.18, len)), crimsonStripeMat);
      stripe.position.set(sx + sgn * 0.01, floorRelY + 0.88, 0);
      const winBand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.98, len - 2.6)), glassMat);
      winBand.position.set(sx, floorRelY + 1.54, isObs ? 0.5 : 0);
      const upper = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.10, 0.42, len)), smoothSilverMat);
      upper.position.set(sx, floorRelY + 2.24, 0);
      root.add(lower, stripe, winBand, upper);

      // Animated sliding vestibule doors
      for (const dz of doorOffsets) {
        const doorMesh = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 2.02, 0.92)), chromeTrimMat);
        doorMesh.position.set(sx + sgn * 0.02, floorRelY + 1.01, dz);
        root.add(doorMesh);
        doors.push({ mesh: doorMesh, baseZ: dz, dir: dz >= 0 ? -1 : 1, side: sgn });
      }
    }

    // Luxury interior mahogany armchairs & glowing brass dining lamps
    for (const lz of [-2.4, 0.0, 2.4]) {
      for (const sgn of [-1, 1] as const) {
        const seat = new THREE.Mesh(chairSeatGeo, interiorWoodMat);
        seat.position.set(sgn * 1.02, floorRelY + 0.44, lz - 0.55);
        const back = new THREE.Mesh(chairBackGeo, interiorWoodMat);
        back.position.set(sgn * 1.02, floorRelY + 0.72, lz - 0.78);
        root.add(seat, back);
        if (!isObs && Math.abs(lz) < 2.5) {
          const ped = new THREE.Mesh(tablePedGeo, chromeTrimMat);
          ped.position.set(sgn * 1.02, floorRelY + 0.34, lz + 0.12);
          const top = new THREE.Mesh(tableTopGeo, smoothSilverMat);
          top.position.set(sgn * 1.02, floorRelY + 0.70, lz + 0.12);
          const lamp = new THREE.Mesh(lampShadeGeo, lampGlowMat);
          lamp.position.set(sgn * 1.02, floorRelY + 0.92, lz + 0.12);
          root.add(ped, top, lamp);
        }
      }
    }

    // Rounded streamlined Art Deco beavertail rear on Observation Coach
    if (isObs) {
      const tail = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(w * 0.49, w * 0.49, 2.15, 12, 1, false, Math.PI * 0.5, Math.PI)), flutedSilverMat);
      tail.position.set(0, floorRelY + 1.075, -len * 0.5);
      tail.rotation.y = Math.PI / 2;
      const tailGlass = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(w * 0.48, w * 0.48, 0.95, 12, 1, true, Math.PI * 0.5, Math.PI)), glassMat);
      tailGlass.position.set(0, floorRelY + 1.54, -len * 0.5);
      tailGlass.rotation.y = Math.PI / 2;
      const drumhead = new THREE.Mesh(regGeo(new THREE.CircleGeometry(0.46, 16)), drumheadMat);
      drumhead.position.set(0, floorRelY + 1.05, -len * 0.5 - 1.52);
      drumhead.rotation.y = Math.PI;
      root.add(tail, tailGlass, drumhead);
      for (const sgn of [-1, 1] as const) {
        const marker = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.11, 8, 6)), markerRedMat);
        marker.position.set(sgn * 0.95, floorRelY + 2.15, -len * 0.5 - 0.95);
        root.add(marker);
      }
    }

    addBogie(root, 3.85, false);
    addBogie(root, -3.85, false);
    return { root, doors };
  }

  // Pool of 3 reusable 3-car train consists
  interface TrainPoolSlot {
    activeTrainId: number | null;
    cars: [BuiltCar, BuiltCar, BuiltCar];
    carPoses: [WestRailCarPose, WestRailCarPose, WestRailCarPose];
    headlight: ConeLightData;
  }

  const makeEmptyPose = (carIdx: number): WestRailCarPose => ({
    trainId: 0,
    carIdx,
    centerX: 0,
    centerY: WEST_RAIL_HEAD_Y,
    centerZ: 0,
    fwdX: 0,
    fwdZ: -1,
    sideX: 1,
    sideZ: 0,
    yaw: 0,
    length: WEST_RAIL_CAR_SPECS[carIdx].length,
    halfWidth: WEST_RAIL_CAR_SPECS[carIdx].halfWidth,
    doorOpen: 0,
    dir: 1,
    terminalTrack: 0,
    atStationIdx: -1,
    statusLabel: 'SILVER ZEPHYR',
  });

  const pool: TrainPoolSlot[] = [];
  for (let i = 0; i < 3; i++) {
    const cars: [BuiltCar, BuiltCar, BuiltCar] = [
      buildLocomotive(),
      buildCoach(false),
      buildCoach(true),
    ];
    for (const c of cars) {
      c.root.visible = false;
      group.add(c.root);
    }
    pool.push({
      activeTrainId: null,
      cars,
      carPoses: [makeEmptyPose(0), makeEmptyPose(1), makeEmptyPose(2)],
      headlight: {
        id: `west_rail_hl_${i}`,
        origin: new THREE.Vector3(),
        direction: new THREE.Vector3(0, -0.06, -1),
        cosInner: Math.cos(0.20),
        cosOuter: Math.cos(0.36),
        sinOuter: Math.sin(0.36),
        range: 48,
        color: 0xfff0c8,
        intensity: 1.4,
        isUnderground: false,
        includeDynamicVehicles: true,
      },
    });
  }

  const _stateScratch = evalWestRailTrainById(0, 0);
  const _occluderMat = new THREE.Matrix4();
  const _occluderPos = new THREE.Vector3();
  const _occluderQuat = new THREE.Quaternion();
  const _occluderScale = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _sphereScratch = new THREE.Sphere();

  const getTrainStateById = (
    trainId: number,
    elapsed: number,
    out?: WestRailTrainState
  ): WestRailTrainState => evalWestRailTrainById(trainId, elapsed, out);

  const getCarPoseById = (
    trainId: number,
    carIdx: number,
    elapsed: number,
    out: WestRailCarPose = makeEmptyPose(carIdx)
  ): WestRailCarPose => {
    const st = evalWestRailTrainById(trainId, elapsed, _stateScratch);
    const spec = WEST_RAIL_CAR_SPECS[carIdx];
    const qCenter = st.q + spec.sOffset;
    const qFront = qCenter + spec.bogieHalf;
    const qRear = qCenter - spec.bogieHalf;
    const xFront = evalWestRailTrackX(qFront, st.dir, st.terminalTrack).x;
    const xRear = evalWestRailTrackX(qRear, st.dir, st.terminalTrack).x;
    const cx = (xFront + xRear) * 0.5;
    const cz = -qCenter;
    const dx = xFront - xRear;
    const dz = -(qFront - qRear);
    const len = Math.max(1e-4, Math.hypot(dx, dz));
    const fwdX = dx / len;
    const fwdZ = dz / len;

    out.trainId = trainId;
    out.carIdx = carIdx;
    out.centerX = cx;
    out.centerY = WEST_RAIL_HEAD_Y;
    out.centerZ = cz;
    out.fwdX = fwdX;
    out.fwdZ = fwdZ;
    out.sideX = -fwdZ; // Right-hand (+X when facing north -Z)
    out.sideZ = fwdX;
    out.yaw = Math.atan2(fwdX, fwdZ);
    out.length = spec.length;
    out.halfWidth = spec.halfWidth;
    out.doorOpen = st.doorOpen;
    out.dir = st.dir;
    out.terminalTrack = st.terminalTrack;
    out.atStationIdx = st.atStationIdx;
    out.statusLabel = st.statusLabel;
    return out;
  };

  const update = (elapsed: number, focusPos: THREE.Vector3, frustum?: THREE.Frustum) => {
    const activeIds = findActiveWestRailTrainIds(focusPos.z, elapsed, 460);
    for (const s of pool) {
      s.activeTrainId = null;
      for (const c of s.cars) c.root.visible = false;
    }

    const used = Math.min(pool.length, activeIds.length);
    for (let i = 0; i < used; i++) {
      const slot = pool[i];
      const trainId = activeIds[i];
      slot.activeTrainId = trainId;

      for (let ci = 0; ci < 3; ci++) {
        const pose = getCarPoseById(trainId, ci, elapsed, slot.carPoses[ci]);
        const car = slot.cars[ci];
        car.root.position.set(pose.centerX, pose.centerY, pose.centerZ);
        car.root.rotation.y = pose.yaw;

        // Subtle sway while rolling
        const sway = Math.sin(elapsed * 2.2 + trainId * 1.7 + ci * 0.9) * 0.008;
        car.root.rotation.z = sway;

        for (const d of car.doors) {
          d.mesh.position.z = d.baseZ + d.dir * pose.doorOpen * 0.86;
        }

        let vis = true;
        if (frustum) {
          _sphereScratch.set(new THREE.Vector3(pose.centerX, 2.2, pose.centerZ), 9.5);
          vis = frustum.intersectsSphere(_sphereScratch);
        }
        car.root.visible = vis;
      }

      // Forward headlight points north from shovel-nose locomotive
      const lead = slot.carPoses[0];
      slot.headlight.origin.set(
        lead.centerX + lead.fwdX * 5.8,
        3.12,
        lead.centerZ + lead.fwdZ * 5.8
      );
      slot.headlight.direction.set(lead.fwdX, -0.06, lead.fwdZ).normalize();
    }
  };

  const isOpenDoorAt = (carIdx: number, relAlong: number, doorOpen: number): number | null => {
    if (doorOpen < 0.45) return null;
    const offs = getWestRailDoorOffsets(carIdx);
    for (const d of offs) {
      if (Math.abs(relAlong - d) <= 0.65) return d;
    }
    return null;
  };

  const findBoardableCarNear = (
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist = 2.6
  ): WestRailCarPose | null => {
    if (wy < -0.5 || wy > 4.2) return null;
    const activeIds = findActiveWestRailTrainIds(wz, elapsed, 80);
    for (const trainId of activeIds) {
      for (const ci of [1, 2]) {
        const pose = getCarPoseById(trainId, ci, elapsed);
        if (pose.doorOpen < 0.45) continue;
        const dx = wx - pose.centerX;
        const dz = wz - pose.centerZ;
        const along = dx * pose.fwdX + dz * pose.fwdZ;
        const lat = dx * pose.sideX + dz * pose.sideZ;
        if (Math.abs(lat) > pose.halfWidth + maxDist) continue;
        if (isOpenDoorAt(ci, along, pose.doorOpen) !== null) return pose;
      }
    }
    return null;
  };

  const resolveExteriorCollision = (
    wx: number,
    wy: number,
    wz: number,
    playerRadius: number,
    elapsed: number
  ): { x: number; z: number } | null => {
    if (wy > 4.6 || wy < -0.5) return null;
    const activeIds = findActiveWestRailTrainIds(wz, elapsed, 60);
    for (const trainId of activeIds) {
      for (let ci = 0; ci < 3; ci++) {
        const pose = getCarPoseById(trainId, ci, elapsed);
        const dx = wx - pose.centerX;
        const dz = wz - pose.centerZ;
        const along = dx * pose.fwdX + dz * pose.fwdZ;
        const lat = dx * pose.sideX + dz * pose.sideZ;
        const hLen = pose.length * 0.5 + playerRadius;
        const hWid = pose.halfWidth + playerRadius;
        if (Math.abs(along) < hLen && Math.abs(lat) < hWid) {
          // Allow walking into open vestibule doorways on passenger coaches
          if (ci > 0 && isOpenDoorAt(ci, along, pose.doorOpen) !== null) continue;
          const penLat = hWid - Math.abs(lat);
          const penAlong = hLen - Math.abs(along);
          if (penLat < penAlong) {
            const push = (lat >= 0 ? 1 : -1) * penLat;
            return { x: wx + pose.sideX * push, z: wz + pose.sideZ * push };
          }
          const push = (along >= 0 ? 1 : -1) * penAlong;
          return { x: wx + pose.fwdX * push, z: wz + pose.fwdZ * push };
        }
      }
    }
    return null;
  };

  const getHeadlights = (out: ConeLightData[]) => {
    out.length = 0;
    for (const s of pool) {
      if (s.activeTrainId !== null && s.cars[0].root.visible) {
        out.push(s.headlight);
      }
    }
  };

  const getInteriorLights = (out: ConeLightData[]) => {
    out.length = 0;
    for (let si = 0; si < pool.length; si++) {
      const s = pool[si];
      if (s.activeTrainId === null) continue;
      for (const ci of [1, 2]) {
        if (!s.cars[ci].root.visible) continue;
        const pose = s.carPoses[ci];
        out.push({
          id: `west_rail_int_${si}_${ci}`,
          origin: new THREE.Vector3(pose.centerX, 3.05, pose.centerZ),
          direction: new THREE.Vector3(0, -1, 0),
          cosInner: Math.cos(0.75),
          cosOuter: Math.cos(1.18),
          sinOuter: Math.sin(1.18),
          range: 8.5,
          color: 0xffdea0,
          intensity: 1.0,
          isUnderground: false,
        });
      }
    }
  };

  const boxMaxFloats = UNIT_BOX_OCCLUDER.maxOutputTriangles * 9 * 2;

  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    let cur = ptr;
    for (const s of pool) {
      if (s.activeTrainId === null) continue;
      if (cone.id === s.headlight.id) continue;
      for (let ci = 0; ci < 3; ci++) {
        if (!s.cars[ci].root.visible) continue;
        const pose = s.carPoses[ci];
        if (!sphereIntersectsCone(pose.centerX, 2.2, pose.centerZ, 8.5, cone)) continue;
        _occluderPos.set(pose.centerX, 2.2, pose.centerZ);
        _occluderQuat.setFromAxisAngle(_up, pose.yaw);
        _occluderScale.set(pose.halfWidth * 2, 3.2, pose.length);
        _occluderMat.compose(_occluderPos, _occluderQuat, _occluderScale);
        const buf = getBuffer(cur + boxMaxFloats);
        cur = extrudePerspectiveIntoBuffer(
          UNIT_BOX_OCCLUDER,
          _occluderMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          cur
        );
      }
    }
    return cur;
  };

  const appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender = (
    lightDir,
    extrudeDist,
    bias,
    cameraPos,
    getBuffer,
    ptr
  ) => {
    let cur = ptr;
    const maxDistSq = 180 * 180;
    for (const s of pool) {
      if (s.activeTrainId === null) continue;
      for (let ci = 0; ci < 3; ci++) {
        if (!s.cars[ci].root.visible) continue;
        const pose = s.carPoses[ci];
        const dx = pose.centerX - cameraPos.x;
        const dz = pose.centerZ - cameraPos.z;
        if (dx * dx + dz * dz > maxDistSq) continue;
        _occluderPos.set(pose.centerX, 2.2, pose.centerZ);
        _occluderQuat.setFromAxisAngle(_up, pose.yaw);
        _occluderScale.set(pose.halfWidth * 2, 3.2, pose.length);
        _occluderMat.compose(_occluderPos, _occluderQuat, _occluderScale);
        const buf = getBuffer(cur + boxMaxFloats);
        cur = extrudeTemplateIntoBuffer(
          UNIT_BOX_OCCLUDER,
          _occluderMat,
          lightDir,
          extrudeDist,
          bias,
          buf,
          cur
        );
      }
    }
    return cur;
  };

  const dispose = () => {
    for (const g of ownedGeos) g.dispose();
    for (const m of ownedMats) m.dispose();
    for (const t of ownedTexs) t.dispose();
  };

  return {
    group,
    update,
    getTrainStateById,
    getCarPoseById,
    findBoardableCarNear,
    isOpenDoorAt,
    resolveExteriorCollision,
    getHeadlights,
    getInteriorLights,
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose,
  };
}
