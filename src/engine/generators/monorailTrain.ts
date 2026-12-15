import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  appendBoxToRaw,
  buildOccluderTemplate,
} from '../shadowVolumes';
import {
  MONO_BOGIE_HALF_BASE,
  MonoTrackPoint,
  evalMonoTrackPoint,
} from './shared';
import type {
  BakedTrainPart,
  TrainCommonMaterials,
  TrainOccluderTemplates,
} from './subwayTrain';

export const MONO_CAR_LEN = 10.5;
export const MONO_CAR_GAP = 0.62;
export const MONO_CAR_PITCH = MONO_CAR_LEN + MONO_CAR_GAP; // 11.12m
export const MONO_CAR_OFFSETS = [-MONO_CAR_PITCH, 0, MONO_CAR_PITCH];
export const MONO_DOOR_XS = [-3.05, 0, 3.05];
export const MONO_PIVOT_Y_OFFSET = 4.05; // MONO_RAIL_Y (15.65) - MONO_FLOOR_Y (11.60)
export const MONO_DOOR_Y_OFFSET = -5.07; // Shifts subway floor y=1.02 down to y=-4.05 (MONO_FLOOR_Y)
export const MONO_DOOR_Z = 1.44; // Flush inside car ±1.42 body skin and clear of ±1.47 platform curb
export const MONO_BEAM_LOCAL_Y = -3.62; // 15.65 - 3.62 = 12.03 world y (aligned with cyclops nose headlamp)

export interface MonorailTrainPrototype {
  carTailParts: BakedTrainPart[];
  carMidParts: BakedTrainPart[];
  carLeadParts: BakedTrainPart[];
  bogieStaticParts: BakedTrainPart[];
  gangwaySingleParts: BakedTrainPart[];
  doorLeafGeo: THREE.BufferGeometry;
  doorLeafGlassGeo: THREE.BufferGeometry;
  beamGeo: THREE.BufferGeometry;
  doorMat: THREE.Material;
  glassMat: THREE.Material;
  beamMat: THREE.Material;
  carDoorLocalXs: number[];
  beamOriginLocalX: number;
  beamOriginY: number;
  strapRailParts: BakedTrainPart[];
  strapPivotY: number;
}

export interface MonoCarPose {
  carX: number;
  carZ: number;
  fwdX: number;
  fwdZ: number;
  rightX: number;
  rightZ: number;
  yaw: number;
  rearBogieX: number;
  rearBogieZ: number;
  rearBogieYaw: number;
  frontBogieX: number;
  frontBogieZ: number;
  frontBogieYaw: number;
  curvature: number;
}

const _dummy = new THREE.Object3D();
const _rearBogiePt: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: 1,
  tz: 0,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};
const _frontBogiePt: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: 1,
  tz: 0,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};
const _midBogiePt: MonoTrackPoint = {
  x: 0,
  z: 0,
  tx: 1,
  tz: 0,
  u: 0,
  v: 0,
  tu: 1,
  tv: 0,
  curvature: 0,
};

/**
 * Evaluates a car's world pose by locking both overhead bogie pivots (carOffsetX ± MONO_BOGIE_HALF_BASE)
 * onto the monorail track curve and spanning the car body across those two articulation points.
 */
export function evalMonoCarPoseOnTrack(
  qCenter: number,
  carOffsetX: number,
  out: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  }
): MonoCarPose {
  const qCar = qCenter + carOffsetX;
  evalMonoTrackPoint(qCar - MONO_BOGIE_HALF_BASE, _rearBogiePt);
  evalMonoTrackPoint(qCar + MONO_BOGIE_HALF_BASE, _frontBogiePt);
  evalMonoTrackPoint(qCar, _midBogiePt);

  const carX = (_rearBogiePt.x + _frontBogiePt.x) * 0.5;
  const carZ = (_rearBogiePt.z + _frontBogiePt.z) * 0.5;
  const dx = _frontBogiePt.x - _rearBogiePt.x;
  const dz = _frontBogiePt.z - _rearBogiePt.z;
  const chordLen = Math.hypot(dx, dz) || 1;
  const fwdX = dx / chordLen;
  const fwdZ = dz / chordLen;

  out.carX = carX;
  out.carZ = carZ;
  out.fwdX = fwdX;
  out.fwdZ = fwdZ;
  out.rightX = -fwdZ;
  out.rightZ = fwdX;
  out.yaw = Math.atan2(-fwdZ, fwdX);
  out.rearBogieX = _rearBogiePt.x;
  out.rearBogieZ = _rearBogiePt.z;
  out.rearBogieYaw = Math.atan2(-_rearBogiePt.tz, _rearBogiePt.tx);
  out.frontBogieX = _frontBogiePt.x;
  out.frontBogieZ = _frontBogiePt.z;
  out.frontBogieYaw = Math.atan2(-_frontBogiePt.tz, _frontBogiePt.tx);
  out.curvature = _midBogiePt.curvature;
  return out;
}

export function getMonoCarRockSign(localCarX: number): number {
  const halfBlend = 0.55;
  const join = MONO_CAR_PITCH * 0.5; // ±5.56m
  if (localCarX <= -join - halfBlend) return 1;
  if (localCarX < -join + halfBlend) {
    const u = THREE.MathUtils.clamp((localCarX - (-join - halfBlend)) / (2 * halfBlend), 0, 1);
    const t = u * u * u * (10 + u * (-15 + 6 * u));
    return 1 - 2 * t;
  }
  if (localCarX <= join - halfBlend) return -1;
  if (localCarX < join + halfBlend) {
    const u = THREE.MathUtils.clamp((localCarX - (join - halfBlend)) / (2 * halfBlend), 0, 1);
    const t = u * u * u * (10 + u * (-15 + 6 * u));
    return -1 + 2 * t;
  }
  return 1;
}

function flipGeometryWinding(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo : geo.clone();
  if (g.index) {
    const idx = g.index;
    for (let i = 0; i < idx.count; i += 3) {
      const b = idx.getX(i + 1);
      const c = idx.getX(i + 2);
      idx.setX(i + 1, c);
      idx.setX(i + 2, b);
    }
    idx.needsUpdate = true;
  } else {
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        const tmp = pos.array[(i + 1) * 3 + k];
        (pos.array as Float32Array)[(i + 1) * 3 + k] = pos.array[(i + 2) * 3 + k];
        (pos.array as Float32Array)[(i + 2) * 3 + k] = tmp;
      }
    }
    pos.needsUpdate = true;
  }
  g.computeVertexNormals();
  return g;
}

function buildOrientedQuadGeo(
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  outwardDir: [number, number, number]
): THREE.BufferGeometry {
  const v0 = new THREE.Vector3(...p0);
  const v1 = new THREE.Vector3(...p1);
  const v2 = new THREE.Vector3(...p2);
  const v3 = new THREE.Vector3(...p3);
  const e1 = new THREE.Vector3().subVectors(v1, v0);
  const e2 = new THREE.Vector3().subVectors(v2, v0);
  const n = new THREE.Vector3().crossVectors(e1, e2);
  const want = new THREE.Vector3(...outwardDir);

  const verts: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    verts.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  if (n.dot(want) >= 0) {
    pushTri(v0, v1, v2);
    pushTri(v0, v2, v3);
  } else {
    pushTri(v0, v2, v1);
    pushTri(v0, v3, v2);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2)
  );
  g.computeVertexNormals();
  return g;
}

function createStrutTransform(
  a: [number, number, number],
  b: [number, number, number]
): { pos: THREE.Vector3; quat: THREE.Quaternion; len: number } {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = new THREE.Vector3().subVectors(vb, va);
  const len = dir.length();
  const pos = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize()
  );
  return { pos, quat, len };
}

function createMonoRouteSignMaterial(): {
  mat: THREE.MeshLambertMaterial;
  tex: THREE.CanvasTexture;
} {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#151922';
  ctx.fillRect(0, 0, 256, 64);

  ctx.strokeStyle = '#e5b83b';
  ctx.lineWidth = 3;
  ctx.strokeRect(3, 3, 250, 58);

  for (let b = 0; b < 3; b++) {
    ctx.fillStyle = b === 1 ? '#f0f5fa' : '#9aa8b8';
    const len = 26 - b * 5;
    ctx.fillRect(58, 22 + b * 7, len, 3);
    ctx.fillRect(246 - len, 22 + b * 7, len, 3);
  }

  ctx.fillStyle = '#e5a912';
  ctx.beginPath();
  ctx.arc(34, 32, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#eef4fa';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#141108';
  ctx.font = '700 20px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('M', 34, 33);

  ctx.fillStyle = '#fef3c7';
  ctx.font = '700 16px "Trebuchet MS", sans-serif';
  ctx.fillText('YELLOW · STREAMLINER', 148, 33);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshLambertMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: new THREE.Color(0xffe08a),
    emissiveIntensity: 1.55,
  });
  return { mat, tex };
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

/**
 * Builds the articulated 1930s Streamline Moderne Yellow Line monorail prototype:
 * separated per-car hulls (tail/mid/lead centered at local 0), articulated single bogies
 * rotating with the overhead rail tangent as kingpin pivots, and articulated inter-car gangways.
 */
export function createMonorailTrainPrototype(
  mats: MaterialLibrary,
  commonMats: TrainCommonMaterials,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[],
  sharedTexs: THREE.Texture[]
): MonorailTrainPrototype {
  const carLen = MONO_CAR_LEN;
  const carGap = MONO_CAR_GAP;
  const yOff = MONO_DOOR_Y_OFFSET; // -5.07

  const reg = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const tmpGeos: THREE.BufferGeometry[] = [];
  const tmpReg = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };

  const {
    glassMat,
    creamInteriorMat,
    trainWoodMat,
    trainIronMat,
    wheelSteelMat,
    headlampMat,
    tailLampMat,
  } = commonMats;

  // 1930s Streamline Moderne & Art Deco Palette (all cheap Lambert/Basic materials)
  const bodyMat = mats.subwayTrainBodyYellow;
  const chromeMat = new THREE.MeshLambertMaterial({ color: 0xd0d9e4 });
  const darkChromeMat = new THREE.MeshLambertMaterial({ color: 0x4f5866 });
  const streamlineDarkMat = new THREE.MeshLambertMaterial({ color: 0x222730 });
  const decoTealSeatMat = new THREE.MeshLambertMaterial({ color: 0x2b5d56 });
  const doorMat = new THREE.MeshLambertMaterial({ color: 0x9c7216 });
  const ceilingGlowMat = new THREE.MeshBasicMaterial({ color: 0xfff3d4 });
  const { mat: routeSignMat, tex: routeSignTex } = createMonoRouteSignMaterial();
  sharedMats.push(
    chromeMat,
    darkChromeMat,
    streamlineDarkMat,
    decoTealSeatMat,
    doorMat,
    ceilingGlowMat,
    routeSignMat
  );
  sharedTexs.push(routeSignTex);

  // 1. Single Articulated Overhead Bogie Truck & C-Frame Suspension Yoke (origin at rail head y = 0)
  const bogieInnerFrameGeo = tmpReg(new THREE.BoxGeometry(1.75, 0.22, 0.12));
  const bogieUnderYokeGeo = tmpReg(new THREE.BoxGeometry(0.54, 0.15, 0.86));
  const shroudCoreGeo = tmpReg(new THREE.BoxGeometry(1.72, 0.36, 0.16));
  const shroudCapGeo = tmpReg(new THREE.ConeGeometry(0.18, 0.34, 8));
  shroudCapGeo.rotateZ(-Math.PI / 2);
  shroudCapGeo.scale(1, 1, 0.45);
  const shroudChromeTrimGeo = tmpReg(new THREE.BoxGeometry(1.66, 0.045, 0.14));
  const hangerFairingVertGeo = tmpReg(new THREE.BoxGeometry(0.36, 0.68, 0.16));
  const hangerFairingDiagGeo = tmpReg(new THREE.BoxGeometry(0.36, 0.78, 0.16));
  const hangerChromeSpineGeo = tmpReg(new THREE.BoxGeometry(0.39, 0.66, 0.04));
  const bogieLowerBeamGeo = tmpReg(new THREE.BoxGeometry(1.42, 0.14, 0.22));
  const bogieKingpinGeo = tmpReg(new THREE.CylinderGeometry(0.17, 0.19, 0.24, 12));
  const wheelTreadGeo = tmpReg(new THREE.CylinderGeometry(0.18, 0.18, 0.10, 12));
  wheelTreadGeo.rotateX(Math.PI / 2);
  const wheelFlangeGeo = tmpReg(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 12));
  wheelFlangeGeo.rotateX(Math.PI / 2);
  const bogieAxleGeo = tmpReg(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 8));
  bogieAxleGeo.rotateX(Math.PI / 2);

  // Car Roof Bolsters & Circular Kingpin Articulation Sockets (at bx = ±MONO_BOGIE_HALF_BASE)
  const roofBolsterGeo = tmpReg(new THREE.BoxGeometry(0.48, 0.16, 1.98));
  const bolsterSaddleGeo = tmpReg(new THREE.BoxGeometry(0.62, 0.12, 1.48));
  const bolsterSocketGeo = tmpReg(new THREE.CylinderGeometry(0.26, 0.28, 0.12, 12));
  const bolsterSpringGeo = tmpReg(new THREE.CylinderGeometry(0.09, 0.09, 0.20, 8));

  // 2. Smooth 1930s Tapered Boat-Tail Underbelly Hull & Oak Floor (flush at x = ±5.18)
  const carHalfEnd = carLen / 2 - 0.07; // 5.18
  const floorGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.02, 0.10, 2.74));
  const aisleRunnerGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.10, 0.024, 1.24));
  const bellyUpperBeamGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.06, 0.20, 2.66));
  const bellyKeelGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.18, 0.18, 2.08));
  const skirtSillGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.04, 0.11, 2.80));
  const skirtChromeRibGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.08, 0.045, 2.84));
  const endApronGeo = tmpReg(new THREE.BoxGeometry(0.11, 0.28, 2.34));

  // 3. Flush Golden-Yellow Streamliner Body Sides, Brushed-Chrome Speed Stripes & Deco Transom Windows
  const wallHalfZ = 1.37; // outer skin ±1.42 (<= 1.44 platform clearance)
  const lowerLongGeo = tmpReg(new THREE.BoxGeometry(1.73, 0.50, 0.10));
  const lowerEndGeo = tmpReg(new THREE.BoxGeometry(1.47, 0.50, 0.10));
  const cornerPostGeo = tmpReg(new THREE.BoxGeometry(0.38, 1.64, 0.10));
  const innerEndPostGeo = tmpReg(new THREE.BoxGeometry(0.40, 1.64, 0.10));
  const wideJambGeo = tmpReg(new THREE.BoxGeometry(0.16, 1.64, 0.10));
  const narrowMullionGeo = tmpReg(new THREE.BoxGeometry(0.13, 1.60, 0.116));
  const chromeWindowTrimGeo = tmpReg(new THREE.BoxGeometry(1.74, 0.045, 0.13));
  const chromeEndTrimGeo = tmpReg(new THREE.BoxGeometry(1.48, 0.045, 0.13));
  const chromeTransomBarGeo = tmpReg(new THREE.BoxGeometry(0.62, 0.045, 0.05));
  const beltSpeedEndGeo = tmpReg(new THREE.BoxGeometry(1.45, 0.055, 0.024));
  const beltSpeedMidGeo = tmpReg(new THREE.BoxGeometry(1.71, 0.055, 0.024));
  const sideWinGlassGeo = tmpReg(new THREE.BoxGeometry(0.68, 1.62, 0.014));

  // 4. Smooth Curved 1930s "Turtleback" Barrel Roof (base y = -1.70, crown y = -1.07, flush at ±5.18)
  const upperHeaderGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2, 0.24, 0.10));
  const eaveChromeTrimGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.06, 0.075, 0.13));

  const barrelOuterGeo = tmpReg(
    new THREE.CylinderGeometry(1.40, 1.40, carHalfEnd * 2, 12, 1, true, 0, Math.PI)
  );
  barrelOuterGeo.rotateZ(Math.PI / 2);
  barrelOuterGeo.scale(1, 0.45, 1);

  const barrelInnerRaw = new THREE.CylinderGeometry(
    1.32,
    1.32,
    carHalfEnd * 2,
    10,
    1,
    true,
    0,
    Math.PI
  );
  barrelInnerRaw.rotateZ(Math.PI / 2);
  barrelInnerRaw.scale(1, 0.43, 1);
  const barrelInnerGeo = tmpReg(flipGeometryWinding(barrelInnerRaw));
  if (barrelInnerGeo !== barrelInnerRaw) barrelInnerRaw.dispose();

  const archShape = new THREE.Shape();
  archShape.moveTo(1.39, 0);
  archShape.absellipse(0, 0, 1.39, 0.625, 0, Math.PI, false, 0);
  archShape.lineTo(1.39, 0);
  const archCapPlusGeo = tmpReg(new THREE.ShapeGeometry(archShape, 12));
  archCapPlusGeo.rotateY(Math.PI / 2);
  const archCapMinusGeo = tmpReg(new THREE.ShapeGeometry(archShape, 12));
  archCapMinusGeo.rotateY(-Math.PI / 2);

  const archInnerShape = new THREE.Shape();
  archInnerShape.moveTo(1.315, 0);
  archInnerShape.absellipse(0, 0, 1.315, 0.565, 0, Math.PI, false, 0);
  archInnerShape.lineTo(1.315, 0);
  const archCapInnerPlusGeo = tmpReg(new THREE.ShapeGeometry(archInnerShape, 12));
  archCapInnerPlusGeo.rotateY(-Math.PI / 2);
  const archCapInnerMinusGeo = tmpReg(new THREE.ShapeGeometry(archInnerShape, 12));
  archCapInnerMinusGeo.rotateY(Math.PI / 2);

  const dorsalSpineGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.14, 0.11, 0.46));
  const dorsalChromeStripGeo = tmpReg(new THREE.BoxGeometry(carHalfEnd * 2 - 0.10, 0.04, 0.10));
  const ceilingLightTroughGeo = tmpReg(new THREE.BoxGeometry(carLen - 1.25, 0.045, 0.30));
  const ceilingLightFinGeo = tmpReg(new THREE.BoxGeometry(carLen - 1.20, 0.06, 0.04));

  // 5. 1930s Art Deco Pullman Interior
  const benchEndSeatGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.425, 0.42));
  const benchMidSeatGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.425, 0.42));
  const benchEndBackGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.50, 0.09));
  const benchMidBackGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.50, 0.09));
  const benchChromeCapGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.04, 0.10));
  const benchMidChromeCapGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.04, 0.10));
  const poleGeo = tmpReg(new THREE.CylinderGeometry(0.025, 0.025, 2.86, 8));
  const strapRailGeo = tmpReg(new THREE.CylinderGeometry(0.018, 0.018, carLen - 0.65, 8));
  strapRailGeo.rotateZ(Math.PI / 2);
  const strapDropGeo = tmpReg(new THREE.CylinderGeometry(0.014, 0.014, 0.30, 6));
  const strapHandleGeo = tmpReg(new THREE.TorusGeometry(0.055, 0.013, 6, 12));

  // 6. Car Gangway Bulkheads & Extended Open-Passage Articulated Gangway (length 1.28m)
  const endCornerGeo = tmpReg(new THREE.BoxGeometry(0.09, 2.13, 0.69));
  const endHeaderGeo = tmpReg(new THREE.BoxGeometry(0.11, 0.28, 2.60));
  const gangLen = carGap + 0.66; // 1.28m keeps outer curve sealed across tight fillets
  const gangFloorGeo = tmpReg(new THREE.BoxGeometry(gangLen, 0.08, 1.44));
  const gangWallGeo = tmpReg(new THREE.BoxGeometry(gangLen, 2.16, 0.08));
  const gangRoofGeo = tmpReg(new THREE.BoxGeometry(gangLen + 0.02, 0.12, 1.56));
  const gangRibSideGeo = tmpReg(new THREE.BoxGeometry(0.06, 2.26, 0.08));
  const gangRibTopGeo = tmpReg(new THREE.BoxGeometry(0.06, 0.09, 1.60));

  // 7. Hollow sliding door leaves shifted down by MONO_DOOR_Y_OFFSET (-5.07) to match overhead-rail origin
  const doorBotPart = new THREE.BoxGeometry(0.65, 0.67, 0.04);
  doorBotPart.translate(0, -0.795 + yOff, 0);
  const doorTopPart = new THREE.BoxGeometry(0.65, 0.21, 0.04);
  doorTopPart.translate(0, 1.025 + yOff, 0);
  const doorLeftPart = new THREE.BoxGeometry(0.155, 1.38, 0.04);
  doorLeftPart.translate(-0.2475, 0.23 + yOff, 0);
  const doorRightPart = new THREE.BoxGeometry(0.155, 1.38, 0.04);
  doorRightPart.translate(0.2475, 0.23 + yOff, 0);
  const mergedDoorLeaf = mergeGeometries(
    [doorBotPart, doorTopPart, doorLeftPart, doorRightPart],
    false
  );
  doorBotPart.dispose();
  doorTopPart.dispose();
  doorLeftPart.dispose();
  doorRightPart.dispose();
  const doorLeafGeo = reg(mergedDoorLeaf ?? new THREE.BoxGeometry(0.65, 2.26, 0.04));
  const doorLeafGlassGeo = reg(new THREE.BoxGeometry(0.34, 1.38, 0.014));
  doorLeafGlassGeo.translate(0, yOff, 0);

  // 8. 1930s Streamlined Bullet Nose & Aerodynamic Tail Assemblies (local endX = ±5.18 on single car)
  const prowUpperGeo = tmpReg(
    new THREE.CylinderGeometry(1.40, 1.30, 0.67, 12, 1, true, 0, Math.PI)
  );
  prowUpperGeo.scale(0.72, 1, 1);

  const prowLowerSkirtGeo = tmpReg(
    new THREE.CylinderGeometry(1.30, 1.21, 0.40, 12, 1, false, 0, Math.PI)
  );
  prowLowerSkirtGeo.scale(0.72, 1, 1);

  const prowInnerRaw = new THREE.CylinderGeometry(
    1.30,
    1.22,
    0.74,
    12,
    1,
    true,
    0,
    Math.PI
  );
  prowInnerRaw.scale(0.68, 1, 1);
  const prowInnerGeo = tmpReg(flipGeometryWinding(prowInnerRaw));
  if (prowInnerGeo !== prowInnerRaw) prowInnerRaw.dispose();

  const cabFloorExtGeo = tmpReg(
    new THREE.CylinderGeometry(1.18, 1.18, 0.075, 12, 1, false, 0, Math.PI)
  );
  cabFloorExtGeo.scale(0.66, 1, 1);

  const makeWhiskerGeo = (yVal: number, h: number) => {
    const t = (yVal - -4.40) / 1.08;
    const r = THREE.MathUtils.lerp(1.21, 1.40, THREE.MathUtils.clamp(t, 0, 1)) + 0.025;
    const g = tmpReg(new THREE.CylinderGeometry(r, r, h, 12, 1, false, 0, Math.PI));
    g.scale(0.73, 1, 1);
    return g;
  };
  const whiskerSpecs = [
    { y: -3.38, h: 0.055, geo: makeWhiskerGeo(-3.38, 0.055) },
    { y: -3.57, h: 0.05, geo: makeWhiskerGeo(-3.57, 0.05) },
    { y: -3.87, h: 0.05, geo: makeWhiskerGeo(-3.87, 0.05) },
    { y: -4.12, h: 0.05, geo: makeWhiskerGeo(-4.12, 0.05) },
    { y: -4.35, h: 0.075, geo: makeWhiskerGeo(-4.35, 0.075) },
  ];

  const noseDomeGeo = tmpReg(
    new THREE.SphereGeometry(1.40, 12, 6, Math.PI / 2, Math.PI, 0, Math.PI / 2)
  );
  noseDomeGeo.scale(0.54, 0.45, 1.0);

  const noseDomeInnerRaw = new THREE.SphereGeometry(
    1.32,
    12,
    6,
    Math.PI / 2,
    Math.PI,
    0,
    Math.PI / 2
  );
  noseDomeInnerRaw.scale(0.50, 0.43, 1.0);
  const noseDomeInnerGeo = tmpReg(flipGeometryWinding(noseDomeInnerRaw));
  if (noseDomeInnerGeo !== noseDomeInnerRaw) noseDomeInnerRaw.dispose();

  const noseBrowGeo = tmpReg(
    new THREE.CylinderGeometry(1.40, 1.38, 0.34, 12, 1, true, 0, Math.PI)
  );
  noseBrowGeo.scale(0.54, 1, 1);

  const noseBrowInnerRaw = new THREE.CylinderGeometry(
    1.32,
    1.30,
    0.34,
    12,
    1,
    true,
    0,
    Math.PI
  );
  noseBrowInnerRaw.scale(0.50, 1, 1);
  const noseBrowInnerGeo = tmpReg(flipGeometryWinding(noseBrowInnerRaw));
  if (noseBrowInnerGeo !== noseBrowInnerRaw) noseBrowInnerRaw.dispose();

  const noseSpineCrestGeo = tmpReg(new THREE.BoxGeometry(0.68, 0.12, 0.24));
  const prowCenterCrestGeo = tmpReg(new THREE.BoxGeometry(0.16, 1.04, 0.14));

  const pSillOutL: [number, number, number] = [0.0, -3.32, -1.36];
  const pSillMidL: [number, number, number] = [0.93, -3.32, -0.56];
  const pSillMidR: [number, number, number] = [0.93, -3.32, 0.56];
  const pSillOutR: [number, number, number] = [0.0, -3.32, 1.36];
  const pBrowOutL: [number, number, number] = [0.0, -2.02, -1.36];
  const pBrowMidL: [number, number, number] = [0.68, -2.02, -0.56];
  const pBrowMidR: [number, number, number] = [0.68, -2.02, 0.56];
  const pBrowOutR: [number, number, number] = [0.0, -2.02, 1.36];

  const cabGlassCenterGeo = tmpReg(
    buildOrientedQuadGeo(pSillMidL, pSillMidR, pBrowMidR, pBrowMidL, [1, 0, 0])
  );
  const cabGlassSideLGeo = tmpReg(
    buildOrientedQuadGeo(pSillOutL, pSillMidL, pBrowMidL, pBrowOutL, [0.7, 0, -0.7])
  );
  const cabGlassSideRGeo = tmpReg(
    buildOrientedQuadGeo(pSillMidR, pSillOutR, pBrowOutR, pBrowMidR, [0.7, 0, 0.7])
  );
  const cabGlassMerged = mergeGeometries(
    [cabGlassCenterGeo, cabGlassSideLGeo, cabGlassSideRGeo],
    false
  );
  const cabWinGlassGeo = tmpReg(cabGlassMerged ?? cabGlassCenterGeo);

  const pillarMidLen = createStrutTransform(pSillMidL, pBrowMidL).len;
  const cabAPillarGeo = tmpReg(new THREE.BoxGeometry(0.10, pillarMidLen + 0.06, 0.10));
  const cabOuterPillarGeo = tmpReg(new THREE.BoxGeometry(0.10, 1.34, 0.10));
  const cabBrowSideBarLen = createStrutTransform(pBrowOutL, pBrowMidL).len;
  const cabTrimSideBarGeo = tmpReg(new THREE.BoxGeometry(0.08, cabBrowSideBarLen + 0.06, 0.08));
  const cabSillSideBarLen = createStrutTransform(pSillOutL, pSillMidL).len;
  const cabSillTrimSideBarGeo = tmpReg(
    new THREE.BoxGeometry(0.09, cabSillSideBarLen + 0.06, 0.09)
  );
  const cabTrimCenterBarGeo = tmpReg(new THREE.BoxGeometry(0.09, 0.09, 1.18));

  const consoleGeo = tmpReg(new THREE.BoxGeometry(0.46, 0.92, 0.58));
  const consoleChromeGeo = tmpReg(new THREE.BoxGeometry(0.50, 0.08, 0.62));
  const signBackGeo = tmpReg(new THREE.BoxGeometry(0.14, 0.32, 1.20));
  const signGeo = tmpReg(new THREE.PlaneGeometry(1.16, 0.28));

  const cyclopsHousingGeo = tmpReg(new THREE.CylinderGeometry(0.19, 0.22, 0.34, 12));
  cyclopsHousingGeo.rotateZ(Math.PI / 2);
  const cyclopsRearCapGeo = tmpReg(new THREE.SphereGeometry(0.22, 10, 8));
  cyclopsRearCapGeo.scale(0.9, 1, 1);
  const cyclopsLensGeo = tmpReg(new THREE.SphereGeometry(0.16, 10, 8));
  cyclopsLensGeo.scale(0.5, 1, 1);

  const markerPodGeo = tmpReg(new THREE.CylinderGeometry(0.09, 0.12, 0.24, 10));
  markerPodGeo.rotateZ(Math.PI / 2);
  const markerLensGeo = tmpReg(new THREE.SphereGeometry(0.085, 8, 8));
  markerLensGeo.scale(0.6, 1, 1);

  const beamGeo = reg(new THREE.CylinderGeometry(0.32, 5.2, 28, 16, 1, true));
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(14, 0, 0);

  // =========================================================================
  // A. Single Articulated Overhead Bogie Prototype (origin at rail head y = 0)
  // =========================================================================
  const bInnerFrameInst = new THREE.InstancedMesh(bogieInnerFrameGeo, streamlineDarkMat, 2);
  const bUnderYokeInst = new THREE.InstancedMesh(bogieUnderYokeGeo, streamlineDarkMat, 2);
  const bShroudCoreInst = new THREE.InstancedMesh(shroudCoreGeo, darkChromeMat, 2);
  const bShroudCapInst = new THREE.InstancedMesh(shroudCapGeo, darkChromeMat, 4);
  const bShroudTrimInst = new THREE.InstancedMesh(shroudChromeTrimGeo, chromeMat, 2);
  const bHangerVertInst = new THREE.InstancedMesh(hangerFairingVertGeo, darkChromeMat, 2);
  const bHangerDiagInst = new THREE.InstancedMesh(hangerFairingDiagGeo, darkChromeMat, 2);
  const bHangerSpineInst = new THREE.InstancedMesh(hangerChromeSpineGeo, chromeMat, 2);
  const bLowerBeamInst = new THREE.InstancedMesh(bogieLowerBeamGeo, streamlineDarkMat, 1);
  const bKingpinInst = new THREE.InstancedMesh(bogieKingpinGeo, chromeMat, 1);
  const bAxleInst = new THREE.InstancedMesh(bogieAxleGeo, trainIronMat, 2);
  const bWheelTreadInst = new THREE.InstancedMesh(wheelTreadGeo, wheelSteelMat, 4);
  const bWheelFlangeInst = new THREE.InstancedMesh(wheelFlangeGeo, trainIronMat, 4);

  _dummy.scale.set(1, 1, 1);
  _dummy.rotation.set(0, 0, 0);
  _dummy.position.set(0, -0.91, 0.04);
  _dummy.updateMatrix();
  bLowerBeamInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -0.94, 0);
  _dummy.updateMatrix();
  bKingpinInst.setMatrixAt(0, _dummy.matrix);

  let bCapIdx = 0;
  let bWheelIdx = 0;
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const side = sIdx === 0 ? -1 : 1;
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(0, 0.00, side * 0.34);
    _dummy.updateMatrix();
    bInnerFrameInst.setMatrixAt(sIdx, _dummy.matrix);

    _dummy.position.set(0, 0.04, side * 0.38);
    _dummy.updateMatrix();
    bShroudCoreInst.setMatrixAt(sIdx, _dummy.matrix);

    _dummy.position.set(0, 0.06, side * 0.40);
    _dummy.updateMatrix();
    bShroudTrimInst.setMatrixAt(sIdx, _dummy.matrix);

    for (const capDir of [-1, 1]) {
      _dummy.rotation.set(0, capDir > 0 ? 0 : Math.PI, 0);
      _dummy.position.set(capDir * 1.03, 0.04, side * 0.38);
      _dummy.updateMatrix();
      bShroudCapInst.setMatrixAt(bCapIdx++, _dummy.matrix);
    }

    const hOff = side * 0.54;
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(hOff, -0.16, 0);
    _dummy.updateMatrix();
    bUnderYokeInst.setMatrixAt(sIdx, _dummy.matrix);

    _dummy.position.set(hOff, -0.24, 0.37);
    _dummy.updateMatrix();
    bHangerVertInst.setMatrixAt(sIdx, _dummy.matrix);

    _dummy.rotation.set(0.46, 0, 0);
    _dummy.position.set(hOff, -0.74, 0.19);
    _dummy.updateMatrix();
    bHangerDiagInst.setMatrixAt(sIdx, _dummy.matrix);

    _dummy.position.set(hOff, -0.771, 0.253);
    _dummy.updateMatrix();
    bHangerSpineInst.setMatrixAt(sIdx, _dummy.matrix);

    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(hOff, 0.08, 0);
    _dummy.updateMatrix();
    bAxleInst.setMatrixAt(sIdx, _dummy.matrix);

    for (const wSide of [-1, 1]) {
      _dummy.position.set(hOff, 0.08, wSide * 0.14);
      _dummy.updateMatrix();
      bWheelTreadInst.setMatrixAt(bWheelIdx, _dummy.matrix);

      _dummy.position.set(hOff, 0.08, wSide * 0.10);
      _dummy.updateMatrix();
      bWheelFlangeInst.setMatrixAt(bWheelIdx, _dummy.matrix);
      bWheelIdx++;
    }
  }

  const bogieInsts = [
    bInnerFrameInst,
    bUnderYokeInst,
    bShroudCoreInst,
    bShroudCapInst,
    bShroudTrimInst,
    bHangerVertInst,
    bHangerDiagInst,
    bHangerSpineInst,
    bLowerBeamInst,
    bKingpinInst,
    bAxleInst,
    bWheelTreadInst,
    bWheelFlangeInst,
  ];
  const bogieStaticParts = bakeStaticInstancedParts(bogieInsts, reg);

  // =========================================================================
  // B. Single Articulated Car Body Base (centered at x = 0, roof bolsters at ±3.40)
  // =========================================================================
  const roofBolsterInst = new THREE.InstancedMesh(roofBolsterGeo, streamlineDarkMat, 2);
  const bolsterSaddleInst = new THREE.InstancedMesh(bolsterSaddleGeo, chromeMat, 2);
  const bolsterSocketInst = new THREE.InstancedMesh(bolsterSocketGeo, chromeMat, 2);
  const bolsterSpringInst = new THREE.InstancedMesh(bolsterSpringGeo, chromeMat, 4);

  const floorInst = new THREE.InstancedMesh(floorGeo, trainWoodMat, 1);
  const runnerInst = new THREE.InstancedMesh(aisleRunnerGeo, decoTealSeatMat, 1);
  const bellyBeamInst = new THREE.InstancedMesh(bellyUpperBeamGeo, streamlineDarkMat, 1);
  const bellySkirtInst = new THREE.InstancedMesh(bellyKeelGeo, streamlineDarkMat, 1);
  const skirtSillInst = new THREE.InstancedMesh(skirtSillGeo, darkChromeMat, 1);
  const skirtChromeRibInst = new THREE.InstancedMesh(skirtChromeRibGeo, chromeMat, 1);

  const lowerLongInst = new THREE.InstancedMesh(lowerLongGeo, bodyMat, 4);
  const lowerEndInst = new THREE.InstancedMesh(lowerEndGeo, bodyMat, 4);
  const cornerPostInst = new THREE.InstancedMesh(cornerPostGeo, bodyMat, 4);
  const innerEndPostInst = new THREE.InstancedMesh(innerEndPostGeo, bodyMat, 4);
  const wideJambInst = new THREE.InstancedMesh(wideJambGeo, bodyMat, 8);
  const mullionInst = new THREE.InstancedMesh(narrowMullionGeo, chromeMat, 4);
  const winTrimLongInst = new THREE.InstancedMesh(chromeWindowTrimGeo, chromeMat, 8);
  const winTrimEndInst = new THREE.InstancedMesh(chromeEndTrimGeo, chromeMat, 8);
  const transomBarInst = new THREE.InstancedMesh(chromeTransomBarGeo, chromeMat, 12);
  const beltSpeedEndInst = new THREE.InstancedMesh(beltSpeedEndGeo, chromeMat, 8);
  const beltSpeedMidInst = new THREE.InstancedMesh(beltSpeedMidGeo, chromeMat, 8);
  const sideWinGlassInst = new THREE.InstancedMesh(sideWinGlassGeo, glassMat, 12);

  const upperHeaderInst = new THREE.InstancedMesh(upperHeaderGeo, bodyMat, 2);
  const eaveChromeTrimInst = new THREE.InstancedMesh(eaveChromeTrimGeo, chromeMat, 2);
  const barrelOuterInst = new THREE.InstancedMesh(barrelOuterGeo, darkChromeMat, 1);
  const barrelInnerInst = new THREE.InstancedMesh(barrelInnerGeo, creamInteriorMat, 1);
  const dorsalSpineInst = new THREE.InstancedMesh(dorsalSpineGeo, darkChromeMat, 1);
  const dorsalChromeInst = new THREE.InstancedMesh(dorsalChromeStripGeo, chromeMat, 2);
  const ceilingGlowInst = new THREE.InstancedMesh(ceilingLightTroughGeo, ceilingGlowMat, 1);
  const ceilingFinInst = new THREE.InstancedMesh(ceilingLightFinGeo, chromeMat, 2);

  const benchEndSeatInst = new THREE.InstancedMesh(benchEndSeatGeo, decoTealSeatMat, 4);
  const benchMidSeatInst = new THREE.InstancedMesh(benchMidSeatGeo, decoTealSeatMat, 4);
  const benchEndBackInst = new THREE.InstancedMesh(benchEndBackGeo, decoTealSeatMat, 4);
  const benchMidBackInst = new THREE.InstancedMesh(benchMidBackGeo, decoTealSeatMat, 4);
  const benchEndCapInst = new THREE.InstancedMesh(benchChromeCapGeo, chromeMat, 4);
  const benchMidCapInst = new THREE.InstancedMesh(benchMidChromeCapGeo, chromeMat, 4);
  const poleInst = new THREE.InstancedMesh(poleGeo, chromeMat, 12);
  const strapRailInst = new THREE.InstancedMesh(strapRailGeo, chromeMat, 2);
  const strapDropInst = new THREE.InstancedMesh(strapDropGeo, chromeMat, 6);
  const strapHandleInst = new THREE.InstancedMesh(strapHandleGeo, chromeMat, 6);

  let bolsterIdx = 0;
  let springIdx = 0;
  for (const bx of [-MONO_BOGIE_HALF_BASE, MONO_BOGIE_HALF_BASE]) {
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(bx, -1.04, 0);
    _dummy.updateMatrix();
    roofBolsterInst.setMatrixAt(bolsterIdx, _dummy.matrix);

    _dummy.position.set(bx, -1.11, 0);
    _dummy.updateMatrix();
    bolsterSaddleInst.setMatrixAt(bolsterIdx, _dummy.matrix);

    _dummy.position.set(bx, -0.96, 0);
    _dummy.updateMatrix();
    bolsterSocketInst.setMatrixAt(bolsterIdx++, _dummy.matrix);

    for (const side of [-1, 1]) {
      _dummy.position.set(bx, -0.92, side * 0.62);
      _dummy.updateMatrix();
      bolsterSpringInst.setMatrixAt(springIdx++, _dummy.matrix);
    }
  }

  _dummy.rotation.set(0, 0, 0);
  _dummy.position.set(0, 0.97 + yOff, 0);
  _dummy.updateMatrix();
  floorInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, 1.025 + yOff, 0);
  _dummy.updateMatrix();
  runnerInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -4.18, 0);
  _dummy.updateMatrix();
  bellyBeamInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -4.36, 0);
  _dummy.updateMatrix();
  bellySkirtInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -4.115, 0);
  _dummy.updateMatrix();
  skirtSillInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -4.12, 0);
  _dummy.updateMatrix();
  skirtChromeRibInst.setMatrixAt(0, _dummy.matrix);

  let lowerLongIdx = 0;
  let lowerEndIdx = 0;
  let cornerPostIdx = 0;
  let innerEndPostIdx = 0;
  let wideJambIdx = 0;
  let mullionIdx = 0;
  let winTrimLongIdx = 0;
  let winTrimEndIdx = 0;
  let sideWinIdx = 0;
  let beltSpeedEndIdx = 0;
  let beltSpeedMidIdx = 0;
  let upperIdx = 0;
  let benchEndIdx = 0;
  let benchMidIdx = 0;
  let strapRailIdx = 0;
  let strapIdx = 0;

  for (const side of [-1, 1]) {
    const wallZ = side * wallHalfZ;

    for (const bx of [-4.445, 4.445]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(bx, 1.27 + yOff, wallZ);
      _dummy.updateMatrix();
      lowerEndInst.setMatrixAt(lowerEndIdx++, _dummy.matrix);

      _dummy.position.set(bx, 1.230 + yOff, side * 1.08);
      _dummy.updateMatrix();
      benchEndSeatInst.setMatrixAt(benchEndIdx, _dummy.matrix);
      _dummy.position.set(bx, 1.70 + yOff, side * 1.255);
      _dummy.updateMatrix();
      benchEndBackInst.setMatrixAt(benchEndIdx, _dummy.matrix);
      _dummy.position.set(bx, 1.97 + yOff, side * 1.255);
      _dummy.updateMatrix();
      benchEndCapInst.setMatrixAt(benchEndIdx++, _dummy.matrix);

      for (const ty of [1.53, 3.16]) {
        _dummy.position.set(bx, ty + yOff, wallZ);
        _dummy.updateMatrix();
        winTrimEndInst.setMatrixAt(winTrimEndIdx++, _dummy.matrix);
      }

      for (const sy of [1.14, 1.45]) {
        _dummy.position.set(bx, sy + yOff, side * (wallHalfZ + 0.056));
        _dummy.updateMatrix();
        beltSpeedEndInst.setMatrixAt(beltSpeedEndIdx++, _dummy.matrix);
      }
    }

    for (const bx of [-1.525, 1.525]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(bx, 1.27 + yOff, wallZ);
      _dummy.updateMatrix();
      lowerLongInst.setMatrixAt(lowerLongIdx++, _dummy.matrix);

      _dummy.position.set(bx, 1.230 + yOff, side * 1.08);
      _dummy.updateMatrix();
      benchMidSeatInst.setMatrixAt(benchMidIdx, _dummy.matrix);
      _dummy.position.set(bx, 1.70 + yOff, side * 1.255);
      _dummy.updateMatrix();
      benchMidBackInst.setMatrixAt(benchMidIdx, _dummy.matrix);
      _dummy.position.set(bx, 1.97 + yOff, side * 1.255);
      _dummy.updateMatrix();
      benchMidCapInst.setMatrixAt(benchMidIdx++, _dummy.matrix);

      for (const ty of [1.53, 3.16]) {
        _dummy.position.set(bx, ty + yOff, wallZ);
        _dummy.updateMatrix();
        winTrimLongInst.setMatrixAt(winTrimLongIdx++, _dummy.matrix);
      }

      for (const sy of [1.14, 1.45]) {
        _dummy.position.set(bx, sy + yOff, side * (wallHalfZ + 0.056));
        _dummy.updateMatrix();
        beltSpeedMidInst.setMatrixAt(beltSpeedMidIdx++, _dummy.matrix);
      }
    }

    for (const px of [-4.99, 4.99]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(px, 2.34 + yOff, wallZ);
      _dummy.updateMatrix();
      cornerPostInst.setMatrixAt(cornerPostIdx++, _dummy.matrix);
    }
    for (const px of [-3.91, 3.91]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(px, 2.34 + yOff, wallZ);
      _dummy.updateMatrix();
      innerEndPostInst.setMatrixAt(innerEndPostIdx++, _dummy.matrix);
    }
    for (const px of [-2.31, -0.74, 0.74, 2.31]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(px, 2.34 + yOff, wallZ);
      _dummy.updateMatrix();
      wideJambInst.setMatrixAt(wideJambIdx++, _dummy.matrix);
    }
    for (const px of [-1.525, 1.525]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(px, 2.34 + yOff, wallZ);
      _dummy.updateMatrix();
      mullionInst.setMatrixAt(mullionIdx++, _dummy.matrix);
    }
    for (const wx of [-4.45, -1.91, -1.14, 1.14, 1.91, 4.45]) {
      _dummy.rotation.set(0, side > 0 ? 0 : Math.PI, 0);
      _dummy.position.set(wx, 2.34 + yOff, wallZ);
      _dummy.updateMatrix();
      sideWinGlassInst.setMatrixAt(sideWinIdx, _dummy.matrix);

      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(wx, 2.78 + yOff, wallZ);
      _dummy.updateMatrix();
      transomBarInst.setMatrixAt(sideWinIdx++, _dummy.matrix);
    }

    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(0, 3.28 + yOff, wallZ);
    _dummy.updateMatrix();
    upperHeaderInst.setMatrixAt(upperIdx, _dummy.matrix);

    _dummy.position.set(0, 3.38 + yOff, side * (wallHalfZ + 0.004));
    _dummy.updateMatrix();
    eaveChromeTrimInst.setMatrixAt(upperIdx++, _dummy.matrix);

    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(0, 3.30 + yOff, side * 0.66);
    _dummy.updateMatrix();
    strapRailInst.setMatrixAt(strapRailIdx++, _dummy.matrix);
  }

  for (const sx of [-4.2, -2.5, -1.2, 1.2, 2.5, 4.2]) {
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(sx, -0.15, 0);
    _dummy.updateMatrix();
    strapDropInst.setMatrixAt(strapIdx, _dummy.matrix);

    _dummy.rotation.set(0, Math.PI / 2, 0);
    _dummy.position.set(sx, -0.35, 0);
    _dummy.updateMatrix();
    strapHandleInst.setMatrixAt(strapIdx++, _dummy.matrix);
  }

  _dummy.rotation.set(0, 0, 0);
  _dummy.position.set(0, -1.70, 0);
  _dummy.updateMatrix();
  barrelOuterInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -1.72, 0);
  _dummy.updateMatrix();
  barrelInnerInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -1.06, 0);
  _dummy.updateMatrix();
  dorsalSpineInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -1.01, -0.26);
  _dummy.updateMatrix();
  dorsalChromeInst.setMatrixAt(0, _dummy.matrix);
  _dummy.position.set(0, -1.01, 0.26);
  _dummy.updateMatrix();
  dorsalChromeInst.setMatrixAt(1, _dummy.matrix);

  _dummy.position.set(0, -1.19, 0);
  _dummy.updateMatrix();
  ceilingGlowInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -1.21, -0.18);
  _dummy.updateMatrix();
  ceilingFinInst.setMatrixAt(0, _dummy.matrix);
  _dummy.position.set(0, -1.21, 0.18);
  _dummy.updateMatrix();
  ceilingFinInst.setMatrixAt(1, _dummy.matrix);

  let poleIdx = 0;
  for (const dx of MONO_DOOR_XS) {
    for (const pOff of [-0.72, 0.72]) {
      for (const side of [-1, 1]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(dx + pOff, 2.43 + yOff, side * 0.86);
        _dummy.updateMatrix();
        poleInst.setMatrixAt(poleIdx++, _dummy.matrix);
      }
    }
  }

  const baseCarInsts = [
    roofBolsterInst,
    bolsterSaddleInst,
    bolsterSocketInst,
    bolsterSpringInst,
    floorInst,
    runnerInst,
    bellyBeamInst,
    bellySkirtInst,
    skirtSillInst,
    skirtChromeRibInst,
    lowerLongInst,
    lowerEndInst,
    cornerPostInst,
    innerEndPostInst,
    wideJambInst,
    mullionInst,
    winTrimLongInst,
    winTrimEndInst,
    transomBarInst,
    beltSpeedEndInst,
    beltSpeedMidInst,
    sideWinGlassInst,
    upperHeaderInst,
    eaveChromeTrimInst,
    barrelOuterInst,
    barrelInnerInst,
    dorsalSpineInst,
    dorsalChromeInst,
    ceilingGlowInst,
    ceilingFinInst,
    benchEndSeatInst,
    benchMidSeatInst,
    benchEndBackInst,
    benchMidBackInst,
    benchEndCapInst,
    benchMidCapInst,
    poleInst,
    strapRailInst,
  ];

  const buildGangwayEndInsts = (endDir: 1 | -1): THREE.InstancedMesh[] => {
    const endCorner = new THREE.InstancedMesh(endCornerGeo, bodyMat, 2);
    const endHeader = new THREE.InstancedMesh(endHeaderGeo, darkChromeMat, 1);
    const endApron = new THREE.InstancedMesh(endApronGeo, streamlineDarkMat, 1);
    const archCapOuter = new THREE.InstancedMesh(
      endDir > 0 ? archCapPlusGeo : archCapMinusGeo,
      darkChromeMat,
      1
    );
    const archCapInner = new THREE.InstancedMesh(
      endDir > 0 ? archCapInnerPlusGeo : archCapInnerMinusGeo,
      creamInteriorMat,
      1
    );

    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(endDir * 5.14, -1.79, 0);
    _dummy.updateMatrix();
    endHeader.setMatrixAt(0, _dummy.matrix);

    _dummy.position.set(endDir * 5.135, -4.26, 0);
    _dummy.updateMatrix();
    endApron.setMatrixAt(0, _dummy.matrix);

    _dummy.position.set(endDir * 5.185, -1.70, 0);
    _dummy.updateMatrix();
    archCapOuter.setMatrixAt(0, _dummy.matrix);

    _dummy.position.set(endDir * 5.145, -1.72, 0);
    _dummy.updateMatrix();
    archCapInner.setMatrixAt(0, _dummy.matrix);

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      _dummy.position.set(endDir * 5.12, -2.995, side * 0.965);
      _dummy.updateMatrix();
      endCorner.setMatrixAt(i, _dummy.matrix);
    }
    return [endCorner, endHeader, endApron, archCapOuter, archCapInner];
  };

  // =========================================================================
  // C. Build Single-Car Front Lead Nose (+5.18) & Rear Tail Nose (-5.18)
  // =========================================================================
  const buildCabEndInsts = (dir: 1 | -1): THREE.InstancedMesh[] => {
    const endX = dir * carHalfEnd; // ±5.18
    const rotY = dir > 0 ? 0 : Math.PI;
    const endQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    const localToCabMat = (
      lx: number,
      ly: number,
      lz: number,
      lQuat?: THREE.Quaternion
    ): THREE.Matrix4 => {
      const m = new THREE.Matrix4();
      const pos = new THREE.Vector3(lx, ly, lz).applyQuaternion(endQuat);
      pos.x += endX;
      const q = lQuat ? new THREE.Quaternion().multiplyQuaternions(endQuat, lQuat) : endQuat;
      m.compose(pos, q, new THREE.Vector3(1, 1, 1));
      return m;
    };

    const prowUpperInst = new THREE.InstancedMesh(prowUpperGeo, bodyMat, 1);
    const prowLowerInst = new THREE.InstancedMesh(prowLowerSkirtGeo, streamlineDarkMat, 1);
    const prowInnerInst = new THREE.InstancedMesh(prowInnerGeo, streamlineDarkMat, 1);
    const cabFloorExtInst = new THREE.InstancedMesh(cabFloorExtGeo, trainWoodMat, 1);
    const whiskerInsts = whiskerSpecs.map((w) => {
      const inst = new THREE.InstancedMesh(w.geo, chromeMat, 1);
      inst.setMatrixAt(0, localToCabMat(0, w.y, 0));
      return inst;
    });
    const noseDomeInst = new THREE.InstancedMesh(noseDomeGeo, darkChromeMat, 1);
    const noseDomeInnerInst = new THREE.InstancedMesh(noseDomeInnerGeo, creamInteriorMat, 1);
    const noseBrowInst = new THREE.InstancedMesh(noseBrowGeo, bodyMat, 1);
    const noseBrowInnerInst = new THREE.InstancedMesh(noseBrowInnerGeo, creamInteriorMat, 1);
    const noseSpineCrestInst = new THREE.InstancedMesh(noseSpineCrestGeo, chromeMat, 1);
    const prowCenterCrestInst = new THREE.InstancedMesh(prowCenterCrestGeo, chromeMat, 1);
    const cabWinGlassInst = new THREE.InstancedMesh(cabWinGlassGeo, glassMat, 1);
    const cabAPillarInst = new THREE.InstancedMesh(cabAPillarGeo, chromeMat, 2);
    const cabOuterPillarInst = new THREE.InstancedMesh(cabOuterPillarGeo, chromeMat, 2);
    const cabBrowSideBarInst = new THREE.InstancedMesh(cabTrimSideBarGeo, chromeMat, 2);
    const cabSillSideBarInst = new THREE.InstancedMesh(cabSillTrimSideBarGeo, chromeMat, 2);
    const cabTrimCenterBarInst = new THREE.InstancedMesh(cabTrimCenterBarGeo, chromeMat, 2);
    const consoleInst = new THREE.InstancedMesh(consoleGeo, streamlineDarkMat, 1);
    const consoleChromeInst = new THREE.InstancedMesh(consoleChromeGeo, chromeMat, 1);
    const signBackInst = new THREE.InstancedMesh(signBackGeo, darkChromeMat, 1);
    const signInst = new THREE.InstancedMesh(signGeo, routeSignMat, 1);

    prowUpperInst.setMatrixAt(0, localToCabMat(0, -3.655, 0));
    prowLowerInst.setMatrixAt(0, localToCabMat(0, -4.20, 0));
    prowInnerInst.setMatrixAt(0, localToCabMat(0, -3.69, 0));
    cabFloorExtInst.setMatrixAt(0, localToCabMat(0.015, -4.092, 0));
    prowCenterCrestInst.setMatrixAt(0, localToCabMat(0.99, -3.86, 0));
    noseDomeInst.setMatrixAt(0, localToCabMat(0, -1.70, 0));
    noseDomeInnerInst.setMatrixAt(0, localToCabMat(0, -1.72, 0));
    noseBrowInst.setMatrixAt(0, localToCabMat(0, -1.87, 0));
    noseBrowInnerInst.setMatrixAt(0, localToCabMat(0, -1.87, 0));
    noseSpineCrestInst.setMatrixAt(0, localToCabMat(0.32, -1.16, 0));
    cabWinGlassInst.setMatrixAt(0, localToCabMat(0, 0, 0));

    let pIdx = 0;
    for (const sgn of [-1, 1]) {
      const pSM = sgn < 0 ? pSillMidL : pSillMidR;
      const pBM = sgn < 0 ? pBrowMidL : pBrowMidR;
      const pSO = sgn < 0 ? pSillOutL : pSillOutR;
      const pBO = sgn < 0 ? pBrowOutL : pBrowOutR;

      const midStrut = createStrutTransform(pSM, pBM);
      cabAPillarInst.setMatrixAt(
        pIdx,
        localToCabMat(midStrut.pos.x, midStrut.pos.y, midStrut.pos.z, midStrut.quat)
      );
      cabOuterPillarInst.setMatrixAt(pIdx, localToCabMat(0.06, -2.67, sgn * 1.35));

      const browSide = createStrutTransform(pBO, pBM);
      cabBrowSideBarInst.setMatrixAt(
        pIdx,
        localToCabMat(browSide.pos.x, browSide.pos.y, browSide.pos.z, browSide.quat)
      );

      const sillSide = createStrutTransform(pSO, pSM);
      cabSillSideBarInst.setMatrixAt(
        pIdx,
        localToCabMat(sillSide.pos.x, sillSide.pos.y, sillSide.pos.z, sillSide.quat)
      );
      pIdx++;
    }
    cabTrimCenterBarInst.setMatrixAt(0, localToCabMat(0.94, -3.32, 0));
    cabTrimCenterBarInst.setMatrixAt(1, localToCabMat(0.69, -2.02, 0));

    const signQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    signBackInst.setMatrixAt(0, localToCabMat(0.69, -1.87, 0));
    signInst.setMatrixAt(0, localToCabMat(0.77, -1.87, 0, signQuat));
    consoleInst.setMatrixAt(0, localToCabMat(-0.18, -3.58, 0.36));
    consoleChromeInst.setMatrixAt(0, localToCabMat(-0.18, -3.12, 0.36));

    const out = [
      prowUpperInst,
      prowLowerInst,
      prowInnerInst,
      cabFloorExtInst,
      ...whiskerInsts,
      noseDomeInst,
      noseDomeInnerInst,
      noseBrowInst,
      noseBrowInnerInst,
      noseSpineCrestInst,
      prowCenterCrestInst,
      cabWinGlassInst,
      cabAPillarInst,
      cabOuterPillarInst,
      cabBrowSideBarInst,
      cabSillSideBarInst,
      cabTrimCenterBarInst,
      consoleInst,
      consoleChromeInst,
      signBackInst,
      signInst,
    ];

    if (dir > 0) {
      const cyclopsHousingInst = new THREE.InstancedMesh(cyclopsHousingGeo, chromeMat, 1);
      const cyclopsRearCapInst = new THREE.InstancedMesh(cyclopsRearCapGeo, chromeMat, 1);
      const cyclopsLensInst = new THREE.InstancedMesh(cyclopsLensGeo, headlampMat, 1);
      const markerPodInst = new THREE.InstancedMesh(markerPodGeo, chromeMat, 1);
      const headMarkerLensInst = new THREE.InstancedMesh(markerLensGeo, headlampMat, 1);

      cyclopsHousingInst.setMatrixAt(0, localToCabMat(0.94, MONO_BEAM_LOCAL_Y, 0));
      cyclopsRearCapInst.setMatrixAt(0, localToCabMat(0.80, MONO_BEAM_LOCAL_Y, 0));
      cyclopsLensInst.setMatrixAt(0, localToCabMat(1.08, MONO_BEAM_LOCAL_Y, 0));
      markerPodInst.setMatrixAt(0, localToCabMat(0.60, -1.52, 0));
      headMarkerLensInst.setMatrixAt(0, localToCabMat(0.70, -1.52, 0));

      out.push(
        cyclopsHousingInst,
        cyclopsRearCapInst,
        cyclopsLensInst,
        markerPodInst,
        headMarkerLensInst
      );
    } else {
      const markerPodInst = new THREE.InstancedMesh(markerPodGeo, chromeMat, 3);
      const tailMarkerLensInst = new THREE.InstancedMesh(markerLensGeo, tailLampMat, 3);
      markerPodInst.setMatrixAt(0, localToCabMat(0.54, -1.90, -0.82));
      tailMarkerLensInst.setMatrixAt(0, localToCabMat(0.65, -1.90, -0.82));
      markerPodInst.setMatrixAt(1, localToCabMat(0.54, -1.90, 0.82));
      tailMarkerLensInst.setMatrixAt(1, localToCabMat(0.65, -1.90, 0.82));
      markerPodInst.setMatrixAt(2, localToCabMat(0.98, MONO_BEAM_LOCAL_Y, 0));
      tailMarkerLensInst.setMatrixAt(2, localToCabMat(1.08, MONO_BEAM_LOCAL_Y, 0));
      out.push(markerPodInst, tailMarkerLensInst);
    }
    return out;
  };

  const leadCabInsts = buildCabEndInsts(1);
  const tailCabInsts = buildCabEndInsts(-1);
  const gangEndPosInsts = buildGangwayEndInsts(1);
  const gangEndNegInsts = buildGangwayEndInsts(-1);

  const carMidParts = bakeStaticInstancedParts(
    [...baseCarInsts, ...gangEndNegInsts, ...gangEndPosInsts],
    reg
  );
  const carLeadParts = bakeStaticInstancedParts(
    [...baseCarInsts, ...leadCabInsts, ...gangEndNegInsts],
    reg
  );
  const carTailParts = bakeStaticInstancedParts(
    [...baseCarInsts, ...tailCabInsts, ...gangEndPosInsts],
    reg
  );

  // =========================================================================
  // D. Single Articulated Open-Doorway Accordion Gangway Prototype (origin at (0, 0, 0))
  // =========================================================================
  const gangFloorInst = new THREE.InstancedMesh(gangFloorGeo, streamlineDarkMat, 1);
  const gangWallInst = new THREE.InstancedMesh(gangWallGeo, streamlineDarkMat, 2);
  const gangRoofInst = new THREE.InstancedMesh(gangRoofGeo, darkChromeMat, 1);
  const gangRibSideInst = new THREE.InstancedMesh(gangRibSideGeo, chromeMat, 4);
  const gangRibTopInst = new THREE.InstancedMesh(gangRibTopGeo, chromeMat, 2);

  _dummy.rotation.set(0, 0, 0);
  _dummy.position.set(0, -4.082, 0);
  _dummy.updateMatrix();
  gangFloorInst.setMatrixAt(0, _dummy.matrix);

  _dummy.position.set(0, -1.83, 0);
  _dummy.updateMatrix();
  gangRoofInst.setMatrixAt(0, _dummy.matrix);

  let gangRibSideIdx = 0;
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    _dummy.position.set(0, -2.97, side * 0.72);
    _dummy.updateMatrix();
    gangWallInst.setMatrixAt(i, _dummy.matrix);

    const xRib = side * 0.22;
    _dummy.position.set(xRib, -1.78, 0);
    _dummy.updateMatrix();
    gangRibTopInst.setMatrixAt(i, _dummy.matrix);

    for (const zSgn of [-1, 1]) {
      _dummy.position.set(xRib, -2.97, zSgn * 0.76);
      _dummy.updateMatrix();
      gangRibSideInst.setMatrixAt(gangRibSideIdx++, _dummy.matrix);
    }
  }

  const gangwayInsts = [
    gangFloorInst,
    gangWallInst,
    gangRoofInst,
    gangRibSideInst,
    gangRibTopInst,
  ];
  const gangwaySingleParts = bakeStaticInstancedParts(gangwayInsts, reg);
  const strapRailParts = bakeStaticInstancedParts([strapDropInst, strapHandleInst], reg);

  for (let i = 0; i < bogieInsts.length; i++) bogieInsts[i].dispose();
  for (let i = 0; i < baseCarInsts.length; i++) baseCarInsts[i].dispose();
  for (let i = 0; i < leadCabInsts.length; i++) leadCabInsts[i].dispose();
  for (let i = 0; i < tailCabInsts.length; i++) tailCabInsts[i].dispose();
  for (let i = 0; i < gangEndPosInsts.length; i++) gangEndPosInsts[i].dispose();
  for (let i = 0; i < gangEndNegInsts.length; i++) gangEndNegInsts[i].dispose();
  for (let i = 0; i < gangwayInsts.length; i++) gangwayInsts[i].dispose();
  strapDropInst.dispose();
  strapHandleInst.dispose();
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

  const carDoorLocalXs = MONO_DOOR_XS.flatMap((dx) => [dx - 0.33, dx + 0.33]);

  return {
    carTailParts,
    carMidParts,
    carLeadParts,
    bogieStaticParts,
    gangwaySingleParts,
    doorLeafGeo,
    doorLeafGlassGeo,
    beamGeo,
    doorMat,
    glassMat,
    beamMat: mats.trainHeadlightBeam,
    carDoorLocalXs,
    beamOriginLocalX: carHalfEnd + 1.12, // 6.30 relative to Car 2 center
    beamOriginY: MONO_BEAM_LOCAL_Y,
    strapRailParts,
    strapPivotY: 3.30 + yOff,
  };
}

export function createMonorailOccluderTemplates(): TrainOccluderTemplates {
  const carLen = MONO_CAR_LEN;
  const carGap = MONO_CAR_GAP;
  const yOff = MONO_DOOR_Y_OFFSET;

  // 1. Hollow hanging single-car shell (bolsters + inset shrouded bogies + inset turtleback roof + pillars + floor)
  const carPos: number[] = [];
  const carIdx: number[] = [];

  appendBoxToRaw(carPos, carIdx, carLen - 0.18, 0.34, 2.58, 0, -4.25, 0);

  for (const bx of [-MONO_BOGIE_HALF_BASE, MONO_BOGIE_HALF_BASE]) {
    appendBoxToRaw(carPos, carIdx, 0.44, 0.16, 1.94, bx, -1.04, 0);
    appendBoxToRaw(carPos, carIdx, 1.66, 0.28, 0.78, bx, 0.04, 0);
    for (const hOff of [-0.54, 0.54]) {
      appendBoxToRaw(carPos, carIdx, 0.34, 0.86, 0.28, bx + hOff, -0.52, 0.28);
    }
  }

  for (const side of [-1, 1]) {
    const wallZ = side * 1.37;
    for (const bx of [-4.445, 4.445]) {
      appendBoxToRaw(carPos, carIdx, 1.47, 0.50, 0.08, bx, 1.27 + yOff, wallZ);
    }
    for (const bx of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 1.73, 0.50, 0.08, bx, 1.27 + yOff, wallZ);
    }
    for (const px of [-4.99, 4.99]) {
      appendBoxToRaw(carPos, carIdx, 0.38, 1.64, 0.08, px, 2.34 + yOff, wallZ);
    }
    for (const px of [-3.91, 3.91]) {
      appendBoxToRaw(carPos, carIdx, 0.40, 1.64, 0.08, px, 2.34 + yOff, wallZ);
    }
    for (const px of [-2.31, -0.74, 0.74, 2.31]) {
      appendBoxToRaw(carPos, carIdx, 0.16, 1.64, 0.08, px, 2.34 + yOff, wallZ);
    }
    for (const px of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 0.13, 1.60, 0.08, px, 2.34 + yOff, wallZ);
    }
  }

  // Strictly inset inside curved turtleback roof ellipse so moonlight never self-shadows outer roof
  appendBoxToRaw(carPos, carIdx, carLen - 0.24, 0.26, 2.38, 0, -1.57, 0);
  appendBoxToRaw(carPos, carIdx, carLen - 0.28, 0.24, 1.56, 0, -1.34, 0);

  const carShell = buildOccluderTemplate(carPos, carIdx);

  const makeCabEnd = (dir: 1 | -1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const baseEx = dir * (carLen / 2 - 0.07); // ±5.18, inset inside curved streamlined prow/brow/dome
    appendBoxToRaw(p, ix, 0.64, 0.94, 1.60, baseEx + dir * 0.34, -3.86, 0);
    appendBoxToRaw(p, ix, 0.44, 0.34, 1.56, baseEx + dir * 0.24, -1.87, 0);
    appendBoxToRaw(p, ix, 0.36, 0.28, 1.16, baseEx + dir * 0.20, -1.52, 0);
    appendBoxToRaw(p, ix, 0.10, 1.30, 0.10, baseEx + dir * 0.78, -2.67, -0.56);
    appendBoxToRaw(p, ix, 0.10, 1.30, 0.10, baseEx + dir * 0.78, -2.67, 0.56);
    return buildOccluderTemplate(p, ix);
  };
  const frontCab = makeCabEnd(1);
  const rearCab = makeCabEnd(-1);

  const gPos: number[] = [];
  const gIdx: number[] = [];
  const gangLen = carGap + 0.66;
  appendBoxToRaw(gPos, gIdx, gangLen, 0.08, 1.44, 0, -4.082, 0);
  appendBoxToRaw(gPos, gIdx, gangLen + 0.02, 0.12, 1.56, 0, -1.83, 0);
  appendBoxToRaw(gPos, gIdx, gangLen, 2.16, 0.08, 0, -2.97, -0.72);
  appendBoxToRaw(gPos, gIdx, gangLen, 2.16, 0.08, 0, -2.97, 0.72);
  const gangway = buildOccluderTemplate(gPos, gIdx);

  const makeClosedDoorsSide = (side: -1 | 1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const dz = side * MONO_DOOR_Z;
    for (const dx of MONO_DOOR_XS) {
      appendBoxToRaw(p, ix, 1.30, 0.67, 0.03, dx, 1.355 + yOff, dz);
      appendBoxToRaw(p, ix, 1.30, 0.21, 0.03, dx, 3.175 + yOff, dz);
      appendBoxToRaw(p, ix, 0.31, 1.38, 0.03, dx, 2.38 + yOff, dz);
      appendBoxToRaw(p, ix, 0.155, 1.38, 0.03, dx - 0.5775, 2.38 + yOff, dz);
      appendBoxToRaw(p, ix, 0.155, 1.38, 0.03, dx + 0.5775, 2.38 + yOff, dz);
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
