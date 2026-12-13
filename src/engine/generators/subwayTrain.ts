import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConeLightData, SubwayStationZone } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  UNIT_BOX_OCCLUDER,
  appendBoxToRaw,
  buildOccluderTemplate,
  extrudePerspectiveIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';

export interface SubwayAudioStatus {
  nearestTrainDist: number;
  pan: number;
  trainIntensity: number;
  clackIntensity: number;
}

export interface RideableTrainState {
  lineZ: number;
  track: 0 | 1;
  dirSign: 1 | -1;
  trainId: number;
  worldX: number;
  worldZ: number;
  doorOpen: number;
  speedNorm: number;
}

export interface SubwayTrainWind {
  x: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  speedNorm: number;
}

export interface SubwayTrainSystem {
  group: THREE.Group;
  update: (
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    stations: SubwayStationZone[]
  ) => SubwayAudioStatus;
  getActiveTrainWinds: () => readonly SubwayTrainWind[];
  getHeadlights: (out: ConeLightData[]) => void;
  getLocalTrainStateById: (
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    elapsed: number,
    out?: RideableTrainState
  ) => RideableTrainState;
  getLocalTrainDeltaX: (
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    prevElapsed: number,
    currElapsed: number
  ) => number;
  findStopOrBoardingTrainNear: (
    px: number,
    pz: number,
    elapsed: number,
    stations: SubwayStationZone[],
    out?: RideableTrainState
  ) => RideableTrainState | null;
  isTrainOpenDoorAt: (trainRelX: number, doorOpen: number) => number | null;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  dispose: () => void;
}

export const SUBWAY_CAR_LEN = 10.5;
export const SUBWAY_CAR_GAP = 0.62;
export const SUBWAY_CAR_PITCH = SUBWAY_CAR_LEN + SUBWAY_CAR_GAP; // 11.12m
export const SUBWAY_CAR_OFFSETS = [
  -1.5 * SUBWAY_CAR_PITCH,
  -0.5 * SUBWAY_CAR_PITCH,
  0.5 * SUBWAY_CAR_PITCH,
  1.5 * SUBWAY_CAR_PITCH,
];
export const SUBWAY_DOOR_XS = [-3.05, 0, 3.05];
export const SUBWAY_TRACK_LOCAL_Z = 6.7;
export const SUBWAY_SOUTH_TRACK_LOCAL_Z = 12.1;
export const SUBWAY_TRAIN_FLOOR_WORLD_Y = -6.0;

const TRAIN_DELAY_SEC = 10.0;
const LOCAL_RUN_DUR = 22.0;
const LOCAL_HEADWAY = LOCAL_RUN_DUR + TRAIN_DELAY_SEC; // 32.0s
const NORTH_TRACK_PHASE_OFFSET = 2.0;
const SOUTH_TRACK_PHASE_OFFSET = 14.5;
const STATION_SPACING = 140.0;

interface TrainPoolSlot {
  group: THREE.Group;
  nearDoorInst: THREE.InstancedMesh;
  nearDoorWinInst: THREE.InstancedMesh;
  farDoorInst: THREE.InstancedMesh;
  farDoorWinInst: THREE.InstancedMesh;
  nearDoorLocalXs: number[];
  lastDoorOpen: number;
  lastPlatformOnPlusZ: boolean;
  beamOriginLocalX: number;
}

const _stationFwd = new THREE.Vector3();
const _stationSide = new THREE.Vector3();
const _trainPos = new THREE.Vector3();
const _closestPt = new THREE.Vector3();
const _trainSphere = new THREE.Sphere();
const _dummy = new THREE.Object3D();
const _occCarOffset = new THREE.Matrix4();
const _occWorldMat = new THREE.Matrix4();
const _occScaleMat = new THREE.Matrix4();

interface TrainOccluderTemplates {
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
    // Lower side wall bays (y = 0.96..1.52)
    for (const bx of [-4.45, 4.45]) {
      appendBoxToRaw(carPos, carIdx, 1.48, 0.56, 0.12, bx, 1.24, wallZ);
    }
    for (const bx of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 1.73, 0.56, 0.12, bx, 1.24, wallZ);
    }
    // Window belt pillars & mullions (y = 1.51..3.17, slightly thinner depth 0.11 to avoid coplanar overlap)
    for (const px of [-4.99, -3.91, 3.91, 4.99]) {
      appendBoxToRaw(carPos, carIdx, 0.40, 1.66, 0.11, px, 2.34, wallZ);
    }
    for (const px of [-2.31, -0.74, 0.74, 2.31]) {
      appendBoxToRaw(carPos, carIdx, 0.16, 1.66, 0.11, px, 2.34, wallZ);
    }
    for (const px of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 0.13, 1.66, 0.11, px, 2.34, wallZ);
    }
  }
  // Single watertight upper header & roof cap (y = 3.16..4.16)
  appendBoxToRaw(carPos, carIdx, carLen - 0.12, 1.00, 2.84, 0, 3.66, 0);

  // End bulkheads (open 1.24m center gangway portal, trimmed cleanly below roof cap)
  for (const endDir of [-1, 1]) {
    const endX = endDir * (carLen / 2 - 0.06);
    for (const side of [-1, 1]) {
      appendBoxToRaw(carPos, carIdx, 0.10, 2.16, 0.72, endX, 2.08, side * 0.99);
    }
  }
  const carShell = buildOccluderTemplate(carPos, carIdx);

  // 2. Front (+X) & Rear (-X) cab bulkhead framing around twin cab windshields
  const makeCabEnd = (dir: 1 | -1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const ex = dir * (carLen / 2 - 0.06);
    appendBoxToRaw(p, ix, 0.10, 0.66, 1.24, ex, 1.35, 0);
    appendBoxToRaw(p, ix, 0.10, 0.24, 1.24, ex, 3.06, 0);
    appendBoxToRaw(p, ix, 0.10, 1.26, 0.30, ex, 2.31, -0.47);
    appendBoxToRaw(p, ix, 0.10, 1.26, 0.30, ex, 2.31, 0.47);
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

  // 4. Closed doorway panels & center stiles on one car side (top meets roof cap at y = 3.16)
  const makeClosedDoorsSide = (side: -1 | 1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const dz = side * 1.48;
    for (const dx of SUBWAY_DOOR_XS) {
      appendBoxToRaw(p, ix, 1.30, 0.68, 0.05, dx, 1.35, dz);
      appendBoxToRaw(p, ix, 0.31, 1.48, 0.05, dx, 2.42, dz);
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
    if (u >= 0.335 && u < 0.38) {
      const t = (u - 0.335) / 0.045;
      doorOpen = t * t * (3 - 2 * t);
    } else if (u >= 0.38 && u <= 0.61) {
      doorOpen = 1;
    } else if (u > 0.61 && u <= 0.66) {
      const t = 1 - (u - 0.61) / 0.05;
      doorOpen = t * t * (3 - 2 * t);
    }
  } else {
    const p = (u - 0.68) / 0.32;
    s = 70 * (p * p);
    speedNorm = THREE.MathUtils.clamp(p, 0, 1);
  }

  return { s, speedNorm, doorOpen };
}

export function evalLocalTrainById(
  lineZ: number,
  track: 0 | 1,
  trainId: number,
  elapsed: number,
  out: RideableTrainState = {
    lineZ,
    track,
    dirSign: 1,
    trainId,
    worldX: 0,
    worldZ: lineZ + (track === 0 ? SUBWAY_TRACK_LOCAL_Z : SUBWAY_SOUTH_TRACK_LOCAL_Z),
    doorOpen: 0,
    speedNorm: 0,
  }
): RideableTrainState {
  const lineDir = getLineDirection(lineZ);
  const dirSign: 1 | -1 = track === 0 ? lineDir : (lineDir === 1 ? -1 : 1);
  const phaseOffset = track === 0 ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
  const seedPhase = getLineSeedPhase(lineZ);
  const tOrigin = elapsed + seedPhase + phaseOffset - trainId * LOCAL_HEADWAY;
  const g = Math.floor(tOrigin / LOCAL_RUN_DUR);
  const u = (tOrigin - g * LOCAL_RUN_DUR) / LOCAL_RUN_DUR;
  const { s, speedNorm, doorOpen } = evalLocalSAndSpeed(u);

  out.lineZ = lineZ;
  out.track = track;
  out.dirSign = dirSign;
  out.trainId = trainId;
  out.worldX = (g * STATION_SPACING + s) * dirSign;
  out.worldZ = lineZ + (track === 0 ? SUBWAY_TRACK_LOCAL_Z : SUBWAY_SOUTH_TRACK_LOCAL_Z);
  out.doorOpen = doorOpen;
  out.speedNorm = speedNorm;
  return out;
}

function createRouteSignMaterial(): {
  mat: THREE.MeshStandardMaterial;
  tex: THREE.CanvasTexture;
} {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#090b0e';
  ctx.fillRect(0, 0, 256, 64);

  ctx.strokeStyle = '#9e7d3b';
  ctx.lineWidth = 4;
  ctx.strokeRect(3, 3, 250, 58);

  ctx.fillStyle = '#1f7a4c';
  ctx.beginPath();
  ctx.arc(38, 32, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff3cf';
  ctx.font = '700 22px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('7', 38, 33);

  ctx.fillStyle = '#ffdf9a';
  ctx.font = '700 22px Georgia, serif';
  ctx.fillText('IRT · LOCAL', 152, 33);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: new THREE.Color(0xffdfa3),
    emissiveIntensity: 1.8,
    roughness: 0.35,
    metalness: 0.1,
  });
  return { mat, tex };
}

interface BakedTrainPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
}

function bakeStaticInstancedParts(
  insts: THREE.InstancedMesh[],
  regGeoFn: <T extends THREE.BufferGeometry>(g: T) => T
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

interface TrainPrototype {
  staticParts: BakedTrainPart[];
  doorLeafGeo: THREE.BufferGeometry;
  doorLeafGlassGeo: THREE.BufferGeometry;
  beamGeo: THREE.BufferGeometry;
  doorMat: THREE.Material;
  glassMat: THREE.Material;
  beamMat: THREE.Material;
  nearDoorLocalXs: number[];
  beamOriginLocalX: number;
}

function createTrainPrototype(
  mats: MaterialLibrary,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[],
  sharedTexs: THREE.Texture[]
): TrainPrototype {
  const carLen = SUBWAY_CAR_LEN;
  const carGap = SUBWAY_CAR_GAP;
  const carOffsets = SUBWAY_CAR_OFFSETS;
  const carCount = carOffsets.length;

  const reg = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const tmpGeos: THREE.BufferGeometry[] = [];
  const tmpReg = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };

  // Materials local to subway car details (transparent glass, cream roof liner, rattan cushion)
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x9ac0d8,
    roughness: 0.12,
    metalness: 0.15,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const creamInteriorMat = new THREE.MeshStandardMaterial({
    color: 0xd9cfb8,
    roughness: 0.62,
    metalness: 0.05,
  });
  const rattanSeatMat = new THREE.MeshStandardMaterial({
    color: 0x8f6b3a,
    roughness: 0.68,
    metalness: 0.04,
  });
  const unlitDomeMat = new THREE.MeshStandardMaterial({
    color: 0x35383c,
    roughness: 0.45,
    metalness: 0.14,
  });
  const headlampMat = new THREE.MeshBasicMaterial({ color: 0xfff0c4 });
  const tailLampMat = new THREE.MeshBasicMaterial({ color: 0xe03224 });
  const { mat: routeSignMat, tex: routeSignTex } = createRouteSignMaterial();
  sharedMats.push(
    glassMat,
    creamInteriorMat,
    rattanSeatMat,
    unlitDomeMat,
    headlampMat,
    tailLampMat,
    routeSignMat
  );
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
  const strapDropGeo = tmpReg(new THREE.CylinderGeometry(0.014, 0.014, 0.32, 6));
  const strapHandleGeo = tmpReg(new THREE.TorusGeometry(0.055, 0.013, 6, 12));
  const ceilingDomeGeo = tmpReg(new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55));
  ceilingDomeGeo.rotateX(Math.PI);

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

  // Animated 2-leaf sliding door leaf + double-sided glass glazing (clear of exterior belt trim)
  const doorLeafGeo = reg(new THREE.BoxGeometry(0.65, 2.26, 0.04));
  const doorLeafGlassGeo = reg(new THREE.BoxGeometry(0.34, 1.38, 0.064));

  // Exterior Front/Rear Cab Hardware & Headlight Beam
  const antiClimberGeo = tmpReg(new THREE.BoxGeometry(0.18, 0.22, 2.45));
  const couplerGeo = tmpReg(new THREE.BoxGeometry(0.55, 0.2, 0.36));
  const grabRailGeo = tmpReg(new THREE.CylinderGeometry(0.022, 0.022, 1.80, 6));
  const signGeo = tmpReg(new THREE.PlaneGeometry(1.16, 0.3));
  const lampHousingGeo = tmpReg(new THREE.CylinderGeometry(0.17, 0.2, 0.22, 10));
  lampHousingGeo.rotateZ(Math.PI / 2);
  const lampLensGeo = tmpReg(new THREE.SphereGeometry(0.15, 8, 8));
  const beamGeo = reg(new THREE.CylinderGeometry(0.32, 5.2, 28, 24, 8, true));
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(14, 0, 0);

  // Build static InstancedMeshes to bake down into material-bucketed meshes
  const floorInst = new THREE.InstancedMesh(floorGeo, mats.mahoganyWood, carCount);
  const runnerInst = new THREE.InstancedMesh(aisleRunnerGeo, mats.sootConcrete, carCount);
  const chassisInst = new THREE.InstancedMesh(chassisGeo, mats.rustedIron, carCount);
  const skirtSillInst = new THREE.InstancedMesh(skirtSillGeo, mats.agedBrass, carCount);
  const underBoxInst = new THREE.InstancedMesh(underBoxGeo, mats.rustedIron, carCount * 2);
  const tankInst = new THREE.InstancedMesh(tankGeo, mats.sootConcrete, carCount * 2);

  const bogieCount = carCount * 2;
  const bogieSideInst = new THREE.InstancedMesh(bogieSideGeo, mats.rustedIron, bogieCount * 2);
  const bogieBolsterInst = new THREE.InstancedMesh(bogieBolsterGeo, mats.rustedIron, bogieCount);
  const springInst = new THREE.InstancedMesh(springGeo, mats.agedBrass, bogieCount * 4);
  const shoeInst = new THREE.InstancedMesh(shoeBeamGeo, mats.mahoganyWood, bogieCount * 2);
  const axleCount = bogieCount * 2;
  const axleInst = new THREE.InstancedMesh(axleGeo, mats.rustedIron, axleCount);
  const wheelTreadInst = new THREE.InstancedMesh(wheelTreadGeo, mats.chromeTrim, axleCount * 2);
  const wheelFlangeInst = new THREE.InstancedMesh(wheelFlangeGeo, mats.rustedIron, axleCount * 2);

  // Wall piers: 4 bays x 2 sides x 4 cars
  const lowerLongInst = new THREE.InstancedMesh(lowerLongGeo, mats.subwayTrainBody, carCount * 4);
  const lowerEndInst = new THREE.InstancedMesh(lowerEndGeo, mats.subwayTrainBody, carCount * 4);
  const beltLongInst = new THREE.InstancedMesh(beltBayLongGeo, mats.agedBrass, carCount * 4);
  const beltEndInst = new THREE.InstancedMesh(beltBayEndGeo, mats.agedBrass, carCount * 4);

  // Window belt pillars & panes: per car side: 4 corner posts, 4 wide jambs, 2 mullions, 6 windows -> x2 sides x4 cars
  const cornerPostInst = new THREE.InstancedMesh(cornerPostGeo, mats.subwayTrainBody, carCount * 8);
  const wideJambInst = new THREE.InstancedMesh(wideJambGeo, mats.subwayTrainBody, carCount * 8);
  const mullionInst = new THREE.InstancedMesh(narrowMullionGeo, mats.subwayTrainBody, carCount * 4);
  const sideWinGlassInst = new THREE.InstancedMesh(sideWinGlassGeo, glassMat, carCount * 12);

  // Roof & upper headers
  const upperHeaderInst = new THREE.InstancedMesh(upperHeaderGeo, mats.subwayTrainBody, carCount * 2);
  const eaveTrimInst = new THREE.InstancedMesh(eaveTrimGeo, mats.agedBrass, carCount * 2);
  const eaveSlopeInst = new THREE.InstancedMesh(eaveSlopeGeo, creamInteriorMat, carCount * 2);
  const monitorWallInst = new THREE.InstancedMesh(monitorWallGeo, creamInteriorMat, carCount * 2);
  const roofDeckInst = new THREE.InstancedMesh(roofDeckGeo, mats.sootConcrete, carCount);
  const roofLinerInst = new THREE.InstancedMesh(roofLinerGeo, creamInteriorMat, carCount);

  // Interior furniture & lights
  const benchEndSeatInst = new THREE.InstancedMesh(benchEndSeatGeo, rattanSeatMat, carCount * 4);
  const benchMidSeatInst = new THREE.InstancedMesh(benchMidSeatGeo, rattanSeatMat, carCount * 4);
  const benchEndBackInst = new THREE.InstancedMesh(benchEndBackGeo, mats.mahoganyWood, carCount * 4);
  const benchMidBackInst = new THREE.InstancedMesh(benchMidBackGeo, mats.mahoganyWood, carCount * 4);
  const poleInst = new THREE.InstancedMesh(poleGeo, mats.agedBrass, carCount * 12);
  const strapRailInst = new THREE.InstancedMesh(strapRailGeo, mats.agedBrass, carCount * 2);
  const strapDropInst = new THREE.InstancedMesh(strapDropGeo, mats.rustedIron, carCount * 12);
  const strapHandleInst = new THREE.InstancedMesh(strapHandleGeo, mats.agedBrass, carCount * 12);
  const domeInst = new THREE.InstancedMesh(ceilingDomeGeo, unlitDomeMat, carCount * 4);

  // End bulkheads & gangways
  const endCornerInst = new THREE.InstancedMesh(endCornerGeo, mats.subwayTrainBody, carCount * 4);
  const endHeaderInst = new THREE.InstancedMesh(endHeaderGeo, mats.subwayTrainBody, carCount * 2);
  const endMonitorHeaderInst = new THREE.InstancedMesh(endMonitorHeaderGeo, mats.subwayTrainBody, carCount * 2);
  const cabLowerInst = new THREE.InstancedMesh(cabLowerCenterGeo, mats.subwayTrainBody, 2);
  const cabUpperInst = new THREE.InstancedMesh(cabUpperCenterGeo, mats.subwayTrainBody, 2);
  const cabMullionInst = new THREE.InstancedMesh(cabMullionGeo, mats.subwayTrainBody, 4);
  const cabWinGlassInst = new THREE.InstancedMesh(cabWinGlassGeo, glassMat, 2);
  const consoleInst = new THREE.InstancedMesh(consoleGeo, mats.rustedIron, 2);

  const gangFloorInst = new THREE.InstancedMesh(gangFloorGeo, mats.sootConcrete, carCount - 1);
  const gangWallInst = new THREE.InstancedMesh(gangWallGeo, mats.rustedIron, (carCount - 1) * 2);
  const gangRoofInst = new THREE.InstancedMesh(gangRoofGeo, mats.rustedIron, carCount - 1);

  // Cab exterior noses
  const antiClimberInst = new THREE.InstancedMesh(antiClimberGeo, mats.rustedIron, 2);
  const couplerInst = new THREE.InstancedMesh(couplerGeo, mats.rustedIron, 2);
  const grabRailInst = new THREE.InstancedMesh(grabRailGeo, mats.agedBrass, 8);
  const signInst = new THREE.InstancedMesh(signGeo, routeSignMat, 2);
  const lampHousingInst = new THREE.InstancedMesh(lampHousingGeo, mats.agedBrass, 5);
  const headlampInst = new THREE.InstancedMesh(lampLensGeo, headlampMat, 3);
  const tailLampInst = new THREE.InstancedMesh(lampLensGeo, tailLampMat, 2);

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
  let strapIdx = 0;
  let domeIdx = 0;
  let endCornerIdx = 0;
  let endHeaderIdx = 0;
  let gangWallIdx = 0;
  const nearDoorLocalXs: number[] = [];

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

      // Overhead brass strap-hanger rail + 6 dangling hand straps per side
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.24, side * 0.66);
      _dummy.updateMatrix();
      strapRailInst.setMatrixAt(strapRailIdx++, _dummy.matrix);

      for (const sx of [-4.2, -2.5, -1.2, 1.2, 2.5, 4.2]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + sx, 3.08, side * 0.66);
        _dummy.updateMatrix();
        strapDropInst.setMatrixAt(strapIdx, _dummy.matrix);

        _dummy.rotation.set(0, Math.PI / 2, 0);
        _dummy.position.set(cx + sx, 2.88, side * 0.66);
        _dummy.updateMatrix();
        strapHandleInst.setMatrixAt(strapIdx++, _dummy.matrix);
      }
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
      domeInst.setMatrixAt(domeIdx++, _dummy.matrix);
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
      for (const leafSign of [-1, 1]) {
        nearDoorLocalXs.push(doorBaseX + leafSign * 0.33);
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
    _dummy.position.set(tx - 0.08, ty, tz);
    _dummy.updateMatrix();
    tailLampInst.setMatrixAt(i, _dummy.matrix);
  });

  const staticInsts = [
    floorInst,
    runnerInst,
    chassisInst,
    skirtSillInst,
    underBoxInst,
    tankInst,
    bogieSideInst,
    bogieBolsterInst,
    springInst,
    shoeInst,
    axleInst,
    wheelTreadInst,
    wheelFlangeInst,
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
    strapDropInst,
    strapHandleInst,
    domeInst,
    endCornerInst,
    endHeaderInst,
    endMonitorHeaderInst,
    cabLowerInst,
    cabUpperInst,
    cabMullionInst,
    cabWinGlassInst,
    consoleInst,
    gangFloorInst,
    gangWallInst,
    gangRoofInst,
    antiClimberInst,
    couplerInst,
    grabRailInst,
    signInst,
    lampHousingInst,
    headlampInst,
    tailLampInst,
  ];

  const staticParts = bakeStaticInstancedParts(staticInsts, reg);
  for (let i = 0; i < staticInsts.length; i++) {
    staticInsts[i].dispose();
  }
  for (let i = 0; i < tmpGeos.length; i++) {
    tmpGeos[i].dispose();
  }

  return {
    staticParts,
    doorLeafGeo,
    doorLeafGlassGeo,
    beamGeo,
    doorMat: mats.carSedanDark,
    glassMat,
    beamMat: mats.trainHeadlightBeam,
    nearDoorLocalXs,
    beamOriginLocalX: noseX + 0.16,
  };
}

function instantiateTrainSlot(proto: TrainPrototype): {
  train: THREE.Group;
  nearDoorInst: THREE.InstancedMesh;
  nearDoorWinInst: THREE.InstancedMesh;
  farDoorInst: THREE.InstancedMesh;
  farDoorWinInst: THREE.InstancedMesh;
  nearDoorLocalXs: number[];
  beamOriginLocalX: number;
} {
  const train = new THREE.Group();
  for (let i = 0; i < proto.staticParts.length; i++) {
    const part = proto.staticParts[i];
    train.add(new THREE.Mesh(part.geo, part.mat));
  }

  // Sliding doors: either side can open depending on station platform side
  const leafCountPerSide = proto.nearDoorLocalXs.length; // 24
  const farDoorInst = new THREE.InstancedMesh(proto.doorLeafGeo, proto.doorMat, leafCountPerSide);
  const farDoorWinInst = new THREE.InstancedMesh(proto.doorLeafGlassGeo, proto.glassMat, leafCountPerSide);
  const nearDoorInst = new THREE.InstancedMesh(proto.doorLeafGeo, proto.doorMat, leafCountPerSide);
  const nearDoorWinInst = new THREE.InstancedMesh(proto.doorLeafGlassGeo, proto.glassMat, leafCountPerSide);
  farDoorInst.frustumCulled = false;
  farDoorWinInst.frustumCulled = false;
  nearDoorInst.frustumCulled = false;
  nearDoorWinInst.frustumCulled = false;

  _dummy.scale.set(1, 1, 1);
  for (let i = 0; i < leafCountPerSide; i++) {
    const lx = proto.nearDoorLocalXs[i];

    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(lx, 2.15, 1.48);
    _dummy.updateMatrix();
    farDoorInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(lx, 2.38, 1.48);
    _dummy.updateMatrix();
    farDoorWinInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(lx, 2.15, -1.48);
    _dummy.updateMatrix();
    nearDoorInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(lx, 2.38, -1.48);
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

  train.add(farDoorInst, farDoorWinInst, nearDoorInst, nearDoorWinInst);

  const beam = new THREE.Mesh(proto.beamGeo, proto.beamMat);
  beam.position.set(proto.beamOriginLocalX, 1.32, 0);
  train.add(beam);

  return {
    train,
    nearDoorInst,
    nearDoorWinInst,
    farDoorInst,
    farDoorWinInst,
    nearDoorLocalXs: proto.nearDoorLocalXs,
    beamOriginLocalX: proto.beamOriginLocalX,
  };
}

function updateSlotDoors(
  slot: TrainPoolSlot,
  doorOpen: number,
  platformOnPlusZ: boolean
): void {
  if (
    Math.abs(slot.lastDoorOpen - doorOpen) < 0.002 &&
    slot.lastPlatformOnPlusZ === platformOnPlusZ
  ) {
    return;
  }
  slot.lastDoorOpen = doorOpen;
  slot.lastPlatformOnPlusZ = platformOnPlusZ;

  const nearSlide = (platformOnPlusZ ? 0 : doorOpen) * 0.64;
  const farSlide = (platformOnPlusZ ? doorOpen : 0) * 0.64;
  const xs = slot.nearDoorLocalXs;
  _dummy.scale.set(1, 1, 1);

  for (let i = 0; i < xs.length; i++) {
    const leafSign = i % 2 === 0 ? -1 : 1;

    const nearX = xs[i] + leafSign * nearSlide;
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(nearX, 2.15, -1.48);
    _dummy.updateMatrix();
    slot.nearDoorInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(nearX, 2.38, -1.48);
    _dummy.updateMatrix();
    slot.nearDoorWinInst.setMatrixAt(i, _dummy.matrix);

    const farX = xs[i] + leafSign * farSlide;
    _dummy.position.set(farX, 2.15, 1.48);
    _dummy.updateMatrix();
    slot.farDoorInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(farX, 2.38, 1.48);
    _dummy.updateMatrix();
    slot.farDoorWinInst.setMatrixAt(i, _dummy.matrix);
  }
  slot.nearDoorInst.instanceMatrix.needsUpdate = true;
  slot.nearDoorWinInst.instanceMatrix.needsUpdate = true;
  slot.farDoorInst.instanceMatrix.needsUpdate = true;
  slot.farDoorWinInst.instanceMatrix.needsUpdate = true;
}

export function createSubwayTrainSystem(mats: MaterialLibrary): SubwayTrainSystem {
  const rootGroup = new THREE.Group();
  const sharedGeos: THREE.BufferGeometry[] = [];
  const sharedMats: THREE.Material[] = [];
  const sharedTexs: THREE.Texture[] = [];

  // Pool of 8 instanced 4-car IRT trains (up to 4 visible stations x 2 bidirectional tracks)
  const POOL_SIZE = 8;
  const pool: TrainPoolSlot[] = [];
  const headlightPool: ConeLightData[] = [];
  const occluderTemplates = createTrainOccluderTemplates();
  const outerAng = 0.25;
  const innerAng = 0.11;
  const cosOuter = Math.cos(outerAng);
  const cosInner = Math.cos(innerAng);
  const sinOuter = Math.sin(outerAng);

  const trainProto = createTrainPrototype(mats, sharedGeos, sharedMats, sharedTexs);

  for (let i = 0; i < POOL_SIZE; i++) {
    const built = instantiateTrainSlot(trainProto);
    built.train.visible = false;
    rootGroup.add(built.train);
    pool.push({
      group: built.train,
      nearDoorInst: built.nearDoorInst,
      nearDoorWinInst: built.nearDoorWinInst,
      farDoorInst: built.farDoorInst,
      farDoorWinInst: built.farDoorWinInst,
      nearDoorLocalXs: built.nearDoorLocalXs,
      lastDoorOpen: 0,
      lastPlatformOnPlusZ: false,
      beamOriginLocalX: built.beamOriginLocalX,
    });
    headlightPool.push({
      id: `sub_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(1, 0, 0),
      cosInner,
      cosOuter,
      sinOuter,
      range: 38,
      color: 0xffe4ad,
      intensity: 2.65,
      isUnderground: true,
    });
  }

  const rankedStations: Array<{ zone: SubwayStationZone; distSq: number }> = [];
  const _prevStateScratch: RideableTrainState = {
    lineZ: 0,
    track: 0,
    dirSign: 1,
    trainId: 0,
    worldX: 0,
    worldZ: 0,
    doorOpen: 0,
    speedNorm: 0,
  };
  const _currStateScratch: RideableTrainState = {
    lineZ: 0,
    track: 0,
    dirSign: 1,
    trainId: 0,
    worldX: 0,
    worldZ: 0,
    doorOpen: 0,
    speedNorm: 0,
  };

  const activeTrainWinds: SubwayTrainWind[] = [];
  const trainWindPool: SubwayTrainWind[] = Array.from({ length: 16 }, () => ({
    x: 0,
    z: 0,
    fwdX: 1,
    fwdZ: 0,
    speedNorm: 0,
  }));

  const update = (
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    stations: SubwayStationZone[]
  ): SubwayAudioStatus => {
    activeTrainWinds.length = 0;
    for (let i = 0; i < POOL_SIZE; i++) {
      pool[i].group.visible = false;
    }

    if (stations.length === 0) {
      return {
        nearestTrainDist: 999,
        pan: 0,
        trainIntensity: 0,
        clackIntensity: 0,
      };
    }

    rankedStations.length = 0;
    for (let i = 0; i < stations.length; i++) {
      const z = stations[i];
      const dx = z.worldX - playerPos.x;
      const dz = z.worldZ - playerPos.z;
      rankedStations.push({ zone: z, distSq: dx * dx + dz * dz });
    }
    rankedStations.sort((a, b) => a.distSq - b.distSq);

    let slotIdx = 0;
    let nearestTrainDist = 999;
    let nearestIntensity = 0;
    let nearestPan = 0;
    let nearestClack = 0;

    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);

    for (let sIdx = 0; sIdx < rankedStations.length; sIdx++) {
      const st = rankedStations[sIdx].zone;
      const computeAudio = rankedStations[sIdx].distSq <= 185 * 185;
      if (!computeAudio && (!st.isUndergroundVisible || slotIdx >= POOL_SIZE)) continue;

      const angle = st.rotSteps * (Math.PI / 2);
      const cos = Math.round(Math.cos(angle));
      const sin = Math.round(Math.sin(angle));

      _stationFwd.set(cos, 0, -sin);
      _stationSide.set(sin, 0, cos);

      const lineDir = getLineDirection(st.worldZ);
      const stationSeedPhase = getLineSeedPhase(st.worldZ);
      const stationGridIdx = Math.round(st.worldX / STATION_SPACING);

      for (let track = 0; track < 2; track++) {
        const isNorthTrack = track === 0;
        const dirSign = isNorthTrack ? lineDir : -lineDir;
        const phaseOffset = isNorthTrack ? NORTH_TRACK_PHASE_OFFSET : SOUTH_TRACK_PHASE_OFFSET;
        const dirStationIdx = dirSign * stationGridIdx;
        const rawPhase =
          elapsed + stationSeedPhase + phaseOffset - dirStationIdx * LOCAL_RUN_DUR;
        const cyclePos = ((rawPhase % LOCAL_HEADWAY) + LOCAL_HEADWAY) % LOCAL_HEADWAY;
        if (cyclePos >= LOCAL_RUN_DUR) continue;

        const u = cyclePos / LOCAL_RUN_DUR;
        const evalRes = evalLocalSAndSpeed(u);
        const travelS = evalRes.s;
        const speedNorm = evalRes.speedNorm;
        const doorOpen = evalRes.doorOpen;
        const worldS = travelS * dirSign;

        const localZ = isNorthTrack ? SUBWAY_TRACK_LOCAL_Z : SUBWAY_SOUTH_TRACK_LOCAL_Z;
        _trainPos
          .set(st.worldX, -7.02, st.worldZ)
          .addScaledVector(_stationSide, localZ)
          .addScaledVector(_stationFwd, worldS);

        if (computeAudio) {
          const toPlayerX = playerPos.x - _trainPos.x;
          const toPlayerZ = playerPos.z - _trainPos.z;
          if (
            speedNorm > 0.01 &&
            toPlayerX * toPlayerX + toPlayerZ * toPlayerZ <= 95 * 95 &&
            activeTrainWinds.length < trainWindPool.length
          ) {
            const w = trainWindPool[activeTrainWinds.length];
            w.x = _trainPos.x;
            w.z = _trainPos.z;
            w.fwdX = _stationFwd.x * dirSign;
            w.fwdZ = _stationFwd.z * dirSign;
            w.speedNorm = speedNorm;
            activeTrainWinds.push(w);
          }
          const proj = THREE.MathUtils.clamp(
            toPlayerX * _stationFwd.x + toPlayerZ * _stationFwd.z,
            -21,
            21
          );
          _closestPt.copy(_trainPos).addScaledVector(_stationFwd, proj);

          const dist = _closestPt.distanceTo(playerPos);
          const motionScale = 0.14 + 0.72 * speedNorm;
          const rawInt = THREE.MathUtils.clamp(1 - (dist - 3) / 68, 0, 1) * motionScale;

          if (rawInt > nearestIntensity || dist < nearestTrainDist) {
            if (dist < nearestTrainDist) nearestTrainDist = dist;
            if (rawInt > nearestIntensity) {
              nearestIntensity = rawInt;
              const dx = _closestPt.x - playerPos.x;
              const dz = _closestPt.z - playerPos.z;
              const horiz = Math.max(1, Math.hypot(dx, dz));
              nearestPan = THREE.MathUtils.clamp((dx * rightX + dz * rightZ) / horiz, -1, 1);
              nearestClack =
                THREE.MathUtils.clamp(1 - (dist - 3) / 68, 0, 1) * (0.85 * speedNorm);
            }
          }
        }

        if (!st.isUndergroundVisible || slotIdx >= POOL_SIZE) continue;
        _trainSphere.center.set(_trainPos.x, -5.4, _trainPos.z);
        _trainSphere.radius = 52;
        if (!frustum.intersectsSphere(_trainSphere)) continue;

        const slot = pool[slotIdx++];
        slot.group.visible = true;
        slot.group.position.copy(_trainPos);
        slot.group.rotation.y = angle + (dirSign < 0 ? Math.PI : 0);
        // Open platform-facing doors: Track 0 faces north platform (-Z), Track 1 faces south platform (+Z)
        const platformOnPlusZ = isNorthTrack ? dirSign < 0 : dirSign > 0;
        updateSlotDoors(slot, doorOpen, platformOnPlusZ);
        slot.group.updateMatrixWorld();
      }
    }

    return {
      nearestTrainDist,
      pan: nearestPan,
      trainIntensity: nearestIntensity,
      clackIntensity: nearestClack,
    };
  };

  const getHeadlights = (out: ConeLightData[]): void => {
    out.length = 0;
    for (let i = 0; i < POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      const m = slot.group.matrixWorld.elements;
      const bx = slot.beamOriginLocalX;
      const hl = headlightPool[i];
      hl.origin.set(
        m[0] * bx + m[4] * 1.32 + m[12],
        m[1] * bx + m[5] * 1.32 + m[13],
        m[2] * bx + m[6] * 1.32 + m[14]
      );
      hl.direction.set(m[0], m[1], m[2]).normalize();
      out.push(hl);
    }
  };

  const getLocalTrainStateById = (
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    elapsed: number,
    out?: RideableTrainState
  ): RideableTrainState => {
    return evalLocalTrainById(lineZ, track, trainId, elapsed, out);
  };

  const getLocalTrainDeltaX = (
    lineZ: number,
    track: 0 | 1,
    trainId: number,
    prevElapsed: number,
    currElapsed: number
  ): number => {
    evalLocalTrainById(lineZ, track, trainId, prevElapsed, _prevStateScratch);
    evalLocalTrainById(lineZ, track, trainId, currElapsed, _currStateScratch);
    return _currStateScratch.worldX - _prevStateScratch.worldX;
  };

  const findStopOrBoardingTrainNear = (
    px: number,
    pz: number,
    elapsed: number,
    stations: SubwayStationZone[],
    out?: RideableTrainState
  ): RideableTrainState | null => {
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

      const state = evalLocalTrainById(st.worldZ, track, trainId, elapsed, out);
      if (Math.abs(px - state.worldX) <= 22.6) {
        return state;
      }
    }
    return null;
  };

  const isTrainOpenDoorAt = (trainRelX: number, doorOpen: number): number | null => {
    if (doorOpen < 0.58) return null;
    for (let c = 0; c < SUBWAY_CAR_OFFSETS.length; c++) {
      const carCx = SUBWAY_CAR_OFFSETS[c];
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
    for (let sIdx = 0; sIdx < POOL_SIZE; sIdx++) {
      const slot = pool[sIdx];
      if (!slot.group.visible) continue;
      if (cone.id === `sub_hl_${sIdx}`) continue;

      const gm = slot.group.matrixWorld.elements;
      const fwdX = gm[0];
      const fwdZ = gm[2];
      const sideX = gm[8];
      const sideZ = gm[10];
      const gx0 = gm[12];
      const gy0 = gm[13];
      const gz0 = gm[14];

      if (!sphereIntersectsCone(gx0, gy0 + 2.2, gz0, 24.5, cone)) continue;

      for (let cIdx = 0; cIdx < SUBWAY_CAR_OFFSETS.length; cIdx++) {
        const cx = SUBWAY_CAR_OFFSETS[cIdx];
        const carWx = gx0 + fwdX * cx;
        const carWz = gz0 + fwdZ * cx;
        if (!sphereIntersectsCone(carWx, gy0 + 2.4, carWz, 6.4, cone)) continue;

        _occCarOffset.makeTranslation(cx, 0, 0);
        _occWorldMat.multiplyMatrices(slot.group.matrixWorld, _occCarOffset);

        let buf = getBuffer(ptr + occluderTemplates.carShell.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          occluderTemplates.carShell,
          _occWorldMat,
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
            _occWorldMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        } else if (cIdx === SUBWAY_CAR_OFFSETS.length - 1) {
          buf = getBuffer(ptr + occluderTemplates.frontCab.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            occluderTemplates.frontCab,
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
          ? occluderTemplates.closedDoorsMinusZ
          : occluderTemplates.closedDoorsPlusZ;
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
            ? occluderTemplates.closedDoorsPlusZ
            : occluderTemplates.closedDoorsMinusZ;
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
                gy0 + 2.15,
                carWz + fwdZ * dx + sideZ * doorZ,
                1.85,
                cone
              )
            ) {
              continue;
            }
            for (const leafSign of [-1, 1]) {
              const lx = dx + leafSign * (0.33 + slide);

              // Lower solid door leaf
              _occScaleMat.makeScale(0.65, 0.68, 0.06);
              _occScaleMat.setPosition(cx + lx, 1.35, doorZ);
              _occWorldMat.multiplyMatrices(slot.group.matrixWorld, _occScaleMat);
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
              _occScaleMat.setPosition(cx + lx - leafSign * 0.245, 2.38, doorZ);
              _occWorldMat.multiplyMatrices(slot.group.matrixWorld, _occScaleMat);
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
              _occScaleMat.setPosition(cx + lx + leafSign * 0.245, 2.38, doorZ);
              _occWorldMat.multiplyMatrices(slot.group.matrixWorld, _occScaleMat);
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

      // Inter-car gangways (-11.12, 0, +11.12)
      for (let g = 0; g < SUBWAY_CAR_OFFSETS.length - 1; g++) {
        const gx = SUBWAY_CAR_OFFSETS[g] + SUBWAY_CAR_LEN / 2 + SUBWAY_CAR_GAP / 2;
        if (!sphereIntersectsCone(gx0 + fwdX * gx, gy0 + 2.1, gz0 + fwdZ * gx, 2.2, cone)) {
          continue;
        }
        _occCarOffset.makeTranslation(gx, 0, 0);
        _occWorldMat.multiplyMatrices(slot.group.matrixWorld, _occCarOffset);
        const buf = getBuffer(ptr + occluderTemplates.gangway.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          occluderTemplates.gangway,
          _occWorldMat,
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

  return {
    group: rootGroup,
    update,
    getActiveTrainWinds: () => activeTrainWinds,
    getHeadlights,
    getLocalTrainStateById,
    getLocalTrainDeltaX,
    findStopOrBoardingTrainNear,
    isTrainOpenDoorAt,
    appendShadowOccluders,
    dispose: () => {
      sharedGeos.forEach((g) => g.dispose());
      sharedMats.forEach((m) => m.dispose());
      sharedTexs.forEach((t) => t.dispose());
    },
  };
}
