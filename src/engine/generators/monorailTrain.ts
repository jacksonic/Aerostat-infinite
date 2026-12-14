import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  appendBoxToRaw,
  buildOccluderTemplate,
} from '../shadowVolumes';
import type {
  BakedTrainPart,
  TrainCommonMaterials,
  TrainOccluderTemplates,
  TrainPrototype,
} from './subwayTrain';

export const MONO_CAR_LEN = 10.5;
export const MONO_CAR_GAP = 0.62;
export const MONO_CAR_PITCH = MONO_CAR_LEN + MONO_CAR_GAP; // 11.12m
export const MONO_CAR_OFFSETS = [-MONO_CAR_PITCH, 0, MONO_CAR_PITCH];
export const MONO_DOOR_XS = [-3.05, 0, 3.05];
export const MONO_PIVOT_Y_OFFSET = 4.05; // MONO_RAIL_Y (15.65) - MONO_FLOOR_Y (11.60)
export const MONO_DOOR_Y_OFFSET = -5.07; // Shifts subway floor y=1.02 down to y=-4.05 (MONO_FLOOR_Y)
export const MONO_BEAM_LOCAL_Y = -3.62; // 15.65 - 3.62 = 12.03 world y (aligned with cyclops nose headlamp)

const _dummy = new THREE.Object3D();

export function getMonoCarRockSign(localCarX: number): number {
  const halfBlend = 0.55;
  const join = MONO_CAR_PITCH * 0.5; // ±5.56m
  if (localCarX <= -join - halfBlend) return 1;
  if (localCarX < -join + halfBlend) {
    const t = THREE.MathUtils.smoothstep(localCarX, -join - halfBlend, -join + halfBlend);
    return 1 - 2 * t;
  }
  if (localCarX <= join - halfBlend) return -1;
  if (localCarX < join + halfBlend) {
    const t = THREE.MathUtils.smoothstep(localCarX, join - halfBlend, join + halfBlend);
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

/**
 * Builds a single-sided triangulated quad whose face normal matches `outwardDir`.
 */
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

/**
 * Builds an Art Deco strut oriented cleanly between world-car points a and b.
 */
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

  // Brushed chrome Art Deco speed wings flanking 'M' badge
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
  regGeoFn: <T extends THREE.BufferGeometry>(g: T) => T,
  keepInstanceX?: (x: number) => boolean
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
      if (keepInstanceX && !keepInstanceX(instMat.elements[12])) continue;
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
 * Builds the 3-car 1930s Streamline Moderne / Art Deco Yellow Line hanging monorail prototype.
 * Origin sits at the overhead running rail (y = 0 => world y = MONO_RAIL_Y = 15.65),
 * placing the oak passenger floor at local y = -4.05 (world y = MONO_FLOOR_Y = 11.60).
 */
export function createMonorailTrainPrototype(
  mats: MaterialLibrary,
  commonMats: TrainCommonMaterials,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[],
  sharedTexs: THREE.Texture[]
): TrainPrototype {
  const carLen = MONO_CAR_LEN;
  const carGap = MONO_CAR_GAP;
  const carOffsets = MONO_CAR_OFFSETS;
  const carCount = carOffsets.length;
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
    trainRoofMat,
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

  // 1. 1930s Streamlined Overhead Running Bogies, Teardrop Aluminum Shrouds & Swept Hanger Fairings
  const bogieInnerFrameGeo = tmpReg(new THREE.BoxGeometry(1.75, 0.22, 0.12));
  const bogieUnderYokeGeo = tmpReg(new THREE.BoxGeometry(0.54, 0.15, 0.86));
  // Teardrop tapered outer bullet shrouds at z = ±0.38 (|z| in [0.29, 0.47], clear of girder web/chord |z| <= 0.24)
  const shroudCoreGeo = tmpReg(new THREE.BoxGeometry(1.72, 0.36, 0.16));
  const shroudCapGeo = tmpReg(new THREE.ConeGeometry(0.18, 0.34, 8));
  shroudCapGeo.rotateZ(-Math.PI / 2); // cone tip points +X
  shroudCapGeo.scale(1, 1, 0.45); // scales Z width to 0.162 matching shroudCoreGeo while keeping full Y height
  const shroudChromeTrimGeo = tmpReg(new THREE.BoxGeometry(1.66, 0.045, 0.175));
  const hangerFairingVertGeo = tmpReg(new THREE.BoxGeometry(0.36, 0.68, 0.16));
  const hangerFairingDiagGeo = tmpReg(new THREE.BoxGeometry(0.36, 0.78, 0.16));
  const hangerChromeSpineGeo = tmpReg(new THREE.BoxGeometry(0.39, 0.72, 0.05));
  const roofBolsterGeo = tmpReg(new THREE.BoxGeometry(0.48, 0.16, 1.98));
  const bolsterSaddleGeo = tmpReg(new THREE.BoxGeometry(0.62, 0.12, 1.48));
  const bolsterSpringGeo = tmpReg(new THREE.CylinderGeometry(0.09, 0.09, 0.20, 8));
  const wheelTreadGeo = tmpReg(new THREE.CylinderGeometry(0.18, 0.18, 0.10, 12));
  wheelTreadGeo.rotateX(Math.PI / 2);
  const wheelFlangeGeo = tmpReg(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 12));
  wheelFlangeGeo.rotateX(Math.PI / 2);
  const bogieAxleGeo = tmpReg(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 8));
  bogieAxleGeo.rotateX(Math.PI / 2);

  // 2. Smooth 1930s Tapered Boat-Tail Underbelly Hull (NO bottom wheels, min y >= -4.45) & Oak Floor (top at y = -4.05)
  const floorGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.14, 0.10, 2.74));
  const aisleRunnerGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.18, 0.03, 1.26));
  const bellyUpperBeamGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.08, 0.20, 2.66));
  const bellyKeelGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.28, 0.18, 2.08));
  const skirtSillGeo = tmpReg(new THREE.BoxGeometry(carLen + 0.02, 0.12, 2.84));
  const skirtChromeRibGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.06, 0.045, 2.86));
  const endApronGeo = tmpReg(new THREE.BoxGeometry(0.14, 0.34, 2.38));

  // 3. Flush Golden-Yellow Streamliner Body Sides, Brushed-Chrome Speed Stripes & Deco Transom Windows
  const wallHalfZ = 1.37; // outer skin ±1.42 (strictly <= 1.44 platform clearance)
  const lowerLongGeo = tmpReg(new THREE.BoxGeometry(1.73, 0.50, 0.10));
  const lowerEndGeo = tmpReg(new THREE.BoxGeometry(1.48, 0.50, 0.10));
  const cornerPostGeo = tmpReg(new THREE.BoxGeometry(0.40, 1.64, 0.10));
  const wideJambGeo = tmpReg(new THREE.BoxGeometry(0.16, 1.64, 0.10));
  const narrowMullionGeo = tmpReg(new THREE.BoxGeometry(0.13, 1.64, 0.10));
  const chromeWindowTrimGeo = tmpReg(new THREE.BoxGeometry(1.78, 0.045, 0.115));
  const chromeEndTrimGeo = tmpReg(new THREE.BoxGeometry(1.52, 0.045, 0.115));
  const chromeTransomBarGeo = tmpReg(new THREE.BoxGeometry(0.68, 0.045, 0.095));
  const chromeBeltSpeedBarGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.06, 0.06, 0.03));
  const sideWinGlassGeo = tmpReg(new THREE.BoxGeometry(0.66, 1.56, 0.014));

  // 4. Smooth Curved 1930s "Turtleback" Barrel Roof (base y = -1.70, crown y = -1.07, NO boxy clerestory)
  const upperHeaderGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.08, 0.24, 0.10));
  const eaveChromeTrimGeo = tmpReg(new THREE.BoxGeometry(carLen + 0.02, 0.075, 0.13));

  const barrelOuterGeo = tmpReg(
    new THREE.CylinderGeometry(1.40, 1.40, carLen - 0.04, 12, 1, true, 0, Math.PI)
  );
  barrelOuterGeo.rotateZ(Math.PI / 2);
  barrelOuterGeo.scale(1, 0.45, 1); // y ∈ [0, 0.63], z ∈ [-1.40, +1.40]

  const barrelInnerRaw = new THREE.CylinderGeometry(
    1.32,
    1.32,
    carLen - 0.14,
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
  archShape.moveTo(1.40, 0);
  archShape.absellipse(0, 0, 1.40, 0.63, 0, Math.PI, false, 0);
  archShape.lineTo(1.40, 0);
  const archCapPlusGeo = tmpReg(new THREE.ShapeGeometry(archShape, 12));
  archCapPlusGeo.rotateY(Math.PI / 2); // normal +X
  const archCapMinusGeo = tmpReg(new THREE.ShapeGeometry(archShape, 12));
  archCapMinusGeo.rotateY(-Math.PI / 2); // normal -X

  const dorsalSpineGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.28, 0.11, 0.46));
  const dorsalChromeStripGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.22, 0.045, 0.10));
  const ceilingLightTroughGeo = tmpReg(new THREE.BoxGeometry(carLen - 1.25, 0.045, 0.30));
  const ceilingLightFinGeo = tmpReg(new THREE.BoxGeometry(carLen - 1.20, 0.06, 0.04));

  // 5. 1930s Art Deco Pullman Interior (Teal seating, chrome armrails, brushed chrome stanchions & light trough)
  const benchEndSeatGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.42, 0.44));
  const benchMidSeatGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.42, 0.44));
  const benchEndBackGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.50, 0.09));
  const benchMidBackGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.50, 0.09));
  const benchChromeCapGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.04, 0.10));
  const benchMidChromeCapGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.04, 0.10));
  const poleGeo = tmpReg(new THREE.CylinderGeometry(0.025, 0.025, 2.74, 8));
  const strapRailGeo = tmpReg(new THREE.CylinderGeometry(0.018, 0.018, carLen - 0.65, 8));
  strapRailGeo.rotateZ(Math.PI / 2);
  const strapDropGeo = tmpReg(new THREE.CylinderGeometry(0.014, 0.014, 0.30, 6));
  const strapHandleGeo = tmpReg(new THREE.TorusGeometry(0.055, 0.013, 6, 12));

  // 6. Car Bulkheads & Articulated Dark Accordion Inter-Car Gangways
  const endCornerGeo = tmpReg(new THREE.BoxGeometry(0.10, 2.28, 0.74));
  const endHeaderGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.32, 2.76));
  const gangFloorGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.18, 0.08, 1.48));
  const gangWallGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.18, 2.30, 0.08));
  const gangRoofGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.18, 0.12, 1.56));
  const gangRibGeo = tmpReg(new THREE.BoxGeometry(0.06, 2.38, 1.60));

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

  // 8. 1930s Streamlined Bullet Nose & Aerodynamic Tail Assemblies (protrude from end.x = ±16.25 to max ±17.41)
  const prowUpperGeo = tmpReg(
    new THREE.CylinderGeometry(1.38, 1.28, 0.68, 12, 1, false, 0, Math.PI)
  );
  prowUpperGeo.scale(0.74, 1, 1);

  const prowLowerSkirtGeo = tmpReg(
    new THREE.CylinderGeometry(1.28, 1.21, 0.40, 12, 1, false, 0, Math.PI)
  );
  prowLowerSkirtGeo.scale(0.74, 1, 1);

  const makeWhiskerGeo = (yVal: number, h: number) => {
    const t = (yVal - -4.40) / 1.08;
    const r = THREE.MathUtils.lerp(1.21, 1.38, THREE.MathUtils.clamp(t, 0, 1)) + 0.025;
    const g = tmpReg(new THREE.CylinderGeometry(r, r, h, 12, 1, false, 0, Math.PI));
    g.scale(0.75, 1, 1);
    return g;
  };
  const whiskerGeos = [
    { y: -3.38, h: 0.055, geo: makeWhiskerGeo(-3.38, 0.055) },
    { y: -3.57, h: 0.05, geo: makeWhiskerGeo(-3.57, 0.05) },
    { y: -3.87, h: 0.05, geo: makeWhiskerGeo(-3.87, 0.05) },
    { y: -4.11, h: 0.055, geo: makeWhiskerGeo(-4.11, 0.055) },
    { y: -4.35, h: 0.075, geo: makeWhiskerGeo(-4.35, 0.075) },
  ];

  // Quarter-ellipsoid nose dome: phi in [PI/2, 3PI/2] -> +X forward; theta in [0, PI/2] -> +Y upper arch
  const noseDomeGeo = tmpReg(
    new THREE.SphereGeometry(1.40, 12, 6, Math.PI / 2, Math.PI, 0, Math.PI / 2)
  );
  noseDomeGeo.scale(0.54, 0.45, 1.0); // matches barrel arch (0.63 height, 1.40 half-width), extends +0.756m forward

  // Curved brow visor fascia bridging roof dome base (y = -1.70) down to panoramic windshield top (y = -2.02)
  const noseBrowGeo = tmpReg(
    new THREE.CylinderGeometry(1.40, 1.38, 0.34, 12, 1, false, 0, Math.PI)
  );
  noseBrowGeo.scale(0.54, 1, 1);

  const noseSpineCrestGeo = tmpReg(new THREE.BoxGeometry(0.68, 0.12, 0.24));
  const prowCenterCrestGeo = tmpReg(new THREE.BoxGeometry(0.16, 1.04, 0.14));

  // Raked 3-pane panoramic wrap-around windshield geometries (defined in local cab coords: dx=0 at cab bulkhead)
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
  const cabGlassMerged = mergeGeometries([cabGlassCenterGeo, cabGlassSideLGeo, cabGlassSideRGeo], false);
  const cabWinGlassGeo = tmpReg(cabGlassMerged ?? cabGlassCenterGeo);

  // Raked brushed-chrome A-pillar mullions along exact corner vectors
  const pillarMidLen = createStrutTransform(pSillMidL, pBrowMidL).len;
  const cabAPillarGeo = tmpReg(new THREE.BoxGeometry(0.10, pillarMidLen + 0.06, 0.10));
  const cabOuterPillarGeo = tmpReg(new THREE.BoxGeometry(0.12, 1.34, 0.10));
  const cabBrowSideBarLen = createStrutTransform(pBrowOutL, pBrowMidL).len;
  const cabTrimSideBarGeo = tmpReg(new THREE.BoxGeometry(0.08, cabBrowSideBarLen + 0.06, 0.08));
  const cabSillSideBarLen = createStrutTransform(pSillOutL, pSillMidL).len;
  const cabSillTrimSideBarGeo = tmpReg(new THREE.BoxGeometry(0.09, cabSillSideBarLen + 0.06, 0.09));
  const cabTrimCenterBarGeo = tmpReg(new THREE.BoxGeometry(0.09, 0.09, 1.18));

  // Interior streamlined control desk
  const consoleGeo = tmpReg(new THREE.BoxGeometry(0.46, 0.92, 0.58));
  const consoleChromeGeo = tmpReg(new THREE.BoxGeometry(0.50, 0.08, 0.62));
  const signGeo = tmpReg(new THREE.PlaneGeometry(1.16, 0.28));

  // Iconic 1930s Cyclops Bullet Headlamp + Brow Beacon + Streamlined Rear Ruby Tail Pods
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

  // Build InstancedMeshes for baking cleanly into evenStaticParts / oddStaticParts / gangwayStaticParts
  const bogieCount = carCount * 2;
  const bogieInnerFrameInst = new THREE.InstancedMesh(bogieInnerFrameGeo, streamlineDarkMat, bogieCount * 2);
  const bogieUnderYokeInst = new THREE.InstancedMesh(bogieUnderYokeGeo, streamlineDarkMat, bogieCount * 2);
  const shroudCoreInst = new THREE.InstancedMesh(shroudCoreGeo, darkChromeMat, bogieCount * 2);
  const shroudCapInst = new THREE.InstancedMesh(shroudCapGeo, darkChromeMat, bogieCount * 4);
  const shroudChromeTrimInst = new THREE.InstancedMesh(shroudChromeTrimGeo, chromeMat, bogieCount * 2);
  const hangerVertInst = new THREE.InstancedMesh(hangerFairingVertGeo, darkChromeMat, bogieCount * 2);
  const hangerDiagInst = new THREE.InstancedMesh(hangerFairingDiagGeo, darkChromeMat, bogieCount * 2);
  const hangerSpineInst = new THREE.InstancedMesh(hangerChromeSpineGeo, chromeMat, bogieCount * 2);
  const roofBolsterInst = new THREE.InstancedMesh(roofBolsterGeo, streamlineDarkMat, bogieCount);
  const bolsterSaddleInst = new THREE.InstancedMesh(bolsterSaddleGeo, chromeMat, bogieCount);
  const bolsterSpringInst = new THREE.InstancedMesh(bolsterSpringGeo, chromeMat, bogieCount * 2);
  const bogieAxleInst = new THREE.InstancedMesh(bogieAxleGeo, trainIronMat, bogieCount * 2);
  const wheelTreadInst = new THREE.InstancedMesh(wheelTreadGeo, wheelSteelMat, bogieCount * 4);
  const wheelFlangeInst = new THREE.InstancedMesh(wheelFlangeGeo, trainIronMat, bogieCount * 4);

  const floorInst = new THREE.InstancedMesh(floorGeo, trainWoodMat, carCount);
  const runnerInst = new THREE.InstancedMesh(aisleRunnerGeo, decoTealSeatMat, carCount);
  const bellyBeamInst = new THREE.InstancedMesh(bellyUpperBeamGeo, streamlineDarkMat, carCount);
  const bellySkirtInst = new THREE.InstancedMesh(bellyKeelGeo, streamlineDarkMat, carCount);
  const skirtSillInst = new THREE.InstancedMesh(skirtSillGeo, darkChromeMat, carCount);
  const skirtChromeRibInst = new THREE.InstancedMesh(skirtChromeRibGeo, chromeMat, carCount);
  const endApronInst = new THREE.InstancedMesh(endApronGeo, streamlineDarkMat, carCount * 2);

  const lowerLongInst = new THREE.InstancedMesh(lowerLongGeo, bodyMat, carCount * 4);
  const lowerEndInst = new THREE.InstancedMesh(lowerEndGeo, bodyMat, carCount * 4);
  const cornerPostInst = new THREE.InstancedMesh(cornerPostGeo, bodyMat, carCount * 8);
  const wideJambInst = new THREE.InstancedMesh(wideJambGeo, bodyMat, carCount * 8);
  const mullionInst = new THREE.InstancedMesh(narrowMullionGeo, chromeMat, carCount * 4);
  const winTrimLongInst = new THREE.InstancedMesh(chromeWindowTrimGeo, chromeMat, carCount * 8);
  const winTrimEndInst = new THREE.InstancedMesh(chromeEndTrimGeo, chromeMat, carCount * 8);
  const transomBarInst = new THREE.InstancedMesh(chromeTransomBarGeo, chromeMat, carCount * 12);
  const beltSpeedBarInst = new THREE.InstancedMesh(chromeBeltSpeedBarGeo, chromeMat, carCount * 4);
  const sideWinGlassInst = new THREE.InstancedMesh(sideWinGlassGeo, glassMat, carCount * 12);

  const upperHeaderInst = new THREE.InstancedMesh(upperHeaderGeo, bodyMat, carCount * 2);
  const eaveChromeTrimInst = new THREE.InstancedMesh(eaveChromeTrimGeo, chromeMat, carCount * 2);
  const barrelOuterInst = new THREE.InstancedMesh(barrelOuterGeo, darkChromeMat, carCount);
  const barrelInnerInst = new THREE.InstancedMesh(barrelInnerGeo, creamInteriorMat, carCount);
  const archCapPlusInst = new THREE.InstancedMesh(archCapPlusGeo, darkChromeMat, carCount);
  const archCapMinusInst = new THREE.InstancedMesh(archCapMinusGeo, darkChromeMat, carCount);
  const dorsalSpineInst = new THREE.InstancedMesh(dorsalSpineGeo, darkChromeMat, carCount);
  const dorsalChromeInst = new THREE.InstancedMesh(dorsalChromeStripGeo, chromeMat, carCount * 2);
  const ceilingGlowInst = new THREE.InstancedMesh(ceilingLightTroughGeo, ceilingGlowMat, carCount);
  const ceilingFinInst = new THREE.InstancedMesh(ceilingLightFinGeo, chromeMat, carCount * 2);

  const benchEndSeatInst = new THREE.InstancedMesh(benchEndSeatGeo, decoTealSeatMat, carCount * 4);
  const benchMidSeatInst = new THREE.InstancedMesh(benchMidSeatGeo, decoTealSeatMat, carCount * 4);
  const benchEndBackInst = new THREE.InstancedMesh(benchEndBackGeo, decoTealSeatMat, carCount * 4);
  const benchMidBackInst = new THREE.InstancedMesh(benchMidBackGeo, decoTealSeatMat, carCount * 4);
  const benchEndCapInst = new THREE.InstancedMesh(benchChromeCapGeo, chromeMat, carCount * 4);
  const benchMidCapInst = new THREE.InstancedMesh(benchMidChromeCapGeo, chromeMat, carCount * 4);
  const poleInst = new THREE.InstancedMesh(poleGeo, chromeMat, carCount * 12);
  const strapRailInst = new THREE.InstancedMesh(strapRailGeo, chromeMat, carCount * 2);
  const strapDropInst = new THREE.InstancedMesh(strapDropGeo, chromeMat, carCount * 12);
  const strapHandleInst = new THREE.InstancedMesh(strapHandleGeo, chromeMat, carCount * 12);

  const endCornerInst = new THREE.InstancedMesh(endCornerGeo, bodyMat, carCount * 4);
  const endHeaderInst = new THREE.InstancedMesh(endHeaderGeo, darkChromeMat, carCount * 2);

  const gangFloorInst = new THREE.InstancedMesh(gangFloorGeo, streamlineDarkMat, carCount - 1);
  const gangWallInst = new THREE.InstancedMesh(gangWallGeo, streamlineDarkMat, (carCount - 1) * 2);
  const gangRoofInst = new THREE.InstancedMesh(gangRoofGeo, darkChromeMat, carCount - 1);
  const gangRibInst = new THREE.InstancedMesh(gangRibGeo, chromeMat, (carCount - 1) * 2);

  // Streamlined cab bullet nose & aerodynamic tail instanced meshes (2 ends)
  const prowUpperInst = new THREE.InstancedMesh(prowUpperGeo, bodyMat, 2);
  const prowLowerInst = new THREE.InstancedMesh(prowLowerSkirtGeo, streamlineDarkMat, 2);
  const whiskerInsts = whiskerGeos.map((w) => ({
    ...w,
    inst: new THREE.InstancedMesh(w.geo, chromeMat, 2),
  }));
  const noseDomeInst = new THREE.InstancedMesh(noseDomeGeo, darkChromeMat, 2);
  const noseBrowInst = new THREE.InstancedMesh(noseBrowGeo, bodyMat, 2);
  const noseSpineCrestInst = new THREE.InstancedMesh(noseSpineCrestGeo, chromeMat, 2);
  const prowCenterCrestInst = new THREE.InstancedMesh(prowCenterCrestGeo, chromeMat, 2);
  const cabWinGlassInst = new THREE.InstancedMesh(cabWinGlassGeo, glassMat, 2);
  const cabAPillarInst = new THREE.InstancedMesh(cabAPillarGeo, chromeMat, 4);
  const cabOuterPillarInst = new THREE.InstancedMesh(cabOuterPillarGeo, chromeMat, 4);
  const cabBrowSideBarInst = new THREE.InstancedMesh(cabTrimSideBarGeo, chromeMat, 4);
  const cabSillSideBarInst = new THREE.InstancedMesh(cabSillTrimSideBarGeo, chromeMat, 4);
  const cabTrimCenterBarInst = new THREE.InstancedMesh(cabTrimCenterBarGeo, chromeMat, 4);
  const consoleInst = new THREE.InstancedMesh(consoleGeo, streamlineDarkMat, 2);
  const consoleChromeInst = new THREE.InstancedMesh(consoleChromeGeo, chromeMat, 2);
  const signInst = new THREE.InstancedMesh(signGeo, routeSignMat, 2);

  const cyclopsHousingInst = new THREE.InstancedMesh(cyclopsHousingGeo, chromeMat, 1);
  const cyclopsRearCapInst = new THREE.InstancedMesh(cyclopsRearCapGeo, chromeMat, 1);
  const cyclopsLensInst = new THREE.InstancedMesh(cyclopsLensGeo, headlampMat, 1);
  const markerPodInst = new THREE.InstancedMesh(markerPodGeo, chromeMat, 4);
  const headMarkerLensInst = new THREE.InstancedMesh(markerLensGeo, headlampMat, 1);
  const tailMarkerLensInst = new THREE.InstancedMesh(markerLensGeo, tailLampMat, 3);

  let bogieFrameIdx = 0;
  let bogieYokeIdx = 0;
  let shroudCapIdx = 0;
  let hangerVertIdx = 0;
  let hangerDiagIdx = 0;
  let bolsterIdx = 0;
  let springIdx = 0;
  let axleIdx = 0;
  let wheelIdx = 0;
  let apronIdx = 0;

  let lowerLongIdx = 0;
  let lowerEndIdx = 0;
  let cornerPostIdx = 0;
  let wideJambIdx = 0;
  let mullionIdx = 0;
  let winTrimLongIdx = 0;
  let winTrimEndIdx = 0;
  let sideWinIdx = 0;
  let beltSpeedIdx = 0;
  let upperIdx = 0;
  let dorsalChromeIdx = 0;
  let ceilingFinIdx = 0;
  let benchEndIdx = 0;
  let benchMidIdx = 0;
  let poleIdx = 0;
  let strapRailIdx = 0;
  let strapIdx = 0;
  let endCornerIdx = 0;
  let endHeaderIdx = 0;
  let gangWallIdx = 0;
  let gangRibIdx = 0;

  const evenDoorLocalXs: number[] = [];
  const oddDoorLocalXs: number[] = [];

  for (let cIdx = 0; cIdx < carOffsets.length; cIdx++) {
    const cx = carOffsets[cIdx];
    _dummy.scale.set(1, 1, 1);
    _dummy.rotation.set(0, 0, 0);

    // 1. Overhead suspension bogies with 1930s teardrop aluminum cheek shrouds & swept C-hanger arms
    for (const bx of [-3.40, 3.40]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx + bx, -1.04, 0);
      _dummy.updateMatrix();
      roofBolsterInst.setMatrixAt(bolsterIdx, _dummy.matrix);

      _dummy.position.set(cx + bx, -1.11, 0);
      _dummy.updateMatrix();
      bolsterSaddleInst.setMatrixAt(bolsterIdx++, _dummy.matrix);

      for (const side of [-1, 1]) {
        // Inner dark steel frame + outer streamlined teardrop aluminum cheek shroud (|z| in [0.29..0.47])
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, 0.00, side * 0.34);
        _dummy.updateMatrix();
        bogieInnerFrameInst.setMatrixAt(bogieFrameIdx, _dummy.matrix);

        _dummy.position.set(cx + bx, 0.04, side * 0.38);
        _dummy.updateMatrix();
        shroudCoreInst.setMatrixAt(bogieFrameIdx, _dummy.matrix);

        _dummy.position.set(cx + bx, 0.06, side * 0.38);
        _dummy.updateMatrix();
        shroudChromeTrimInst.setMatrixAt(bogieFrameIdx++, _dummy.matrix);

        // Conical nose & tail bullet caps on both cheek shrouds
        for (const capDir of [-1, 1]) {
          _dummy.rotation.set(0, capDir > 0 ? 0 : Math.PI, 0);
          _dummy.position.set(cx + bx + capDir * 1.03, 0.04, side * 0.38);
          _dummy.updateMatrix();
          shroudCapInst.setMatrixAt(shroudCapIdx++, _dummy.matrix);
        }

        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, -0.92, side * 0.62);
        _dummy.updateMatrix();
        bolsterSpringInst.setMatrixAt(springIdx++, _dummy.matrix);
      }

      // Twin C-frame vertical/diagonal suspension yokes curving around guideway (open on -Z side above y = 0)
      for (const hOff of [-0.54, 0.54]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx + hOff, -0.16, 0);
        _dummy.updateMatrix();
        bogieUnderYokeInst.setMatrixAt(bogieYokeIdx++, _dummy.matrix);

        _dummy.position.set(cx + bx + hOff, -0.24, 0.37);
        _dummy.updateMatrix();
        hangerVertInst.setMatrixAt(hangerVertIdx++, _dummy.matrix);

        _dummy.rotation.set(0.46, 0, 0);
        _dummy.position.set(cx + bx + hOff, -0.74, 0.19);
        _dummy.updateMatrix();
        hangerDiagInst.setMatrixAt(hangerDiagIdx, _dummy.matrix);

        _dummy.position.set(cx + bx + hOff, -0.74, 0.25);
        _dummy.updateMatrix();
        hangerSpineInst.setMatrixAt(hangerDiagIdx++, _dummy.matrix);

        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx + hOff, 0.08, 0);
        _dummy.updateMatrix();
        bogieAxleInst.setMatrixAt(axleIdx++, _dummy.matrix);

        for (const side of [-1, 1]) {
          _dummy.position.set(cx + bx + hOff, 0.08, side * 0.14);
          _dummy.updateMatrix();
          wheelTreadInst.setMatrixAt(wheelIdx, _dummy.matrix);

          _dummy.position.set(cx + bx + hOff, 0.08, side * 0.10);
          _dummy.updateMatrix();
          wheelFlangeInst.setMatrixAt(wheelIdx, _dummy.matrix);
          wheelIdx++;
        }
      }
    }

    // 2. Oak floor & boat-tail streamlined underbelly pan (NO lower wheels; minY = -4.45 >= -4.48)
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(cx, 0.97 + yOff, 0); // top surface = -4.05 -> world y = 11.60
    _dummy.updateMatrix();
    floorInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, 1.025 + yOff, 0);
    _dummy.updateMatrix();
    runnerInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -4.18, 0);
    _dummy.updateMatrix();
    bellyBeamInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -4.36, 0); // bottom = -4.45
    _dummy.updateMatrix();
    bellySkirtInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -4.10, 0);
    _dummy.updateMatrix();
    skirtSillInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -4.12, 0);
    _dummy.updateMatrix();
    skirtChromeRibInst.setMatrixAt(cIdx, _dummy.matrix);

    for (const endDir of [-1, 1]) {
      _dummy.position.set(cx + endDir * (carLen / 2 - 0.12), -4.25, 0);
      _dummy.updateMatrix();
      endApronInst.setMatrixAt(apronIdx++, _dummy.matrix);
    }

    // 3. Flush golden-canary body sides, brushed-chrome speed-lines, transom bars & curved turtleback barrel roof
    for (const side of [-1, 1]) {
      const wallZ = side * wallHalfZ;

      for (const bx of [-4.45, 4.45]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, 1.27 + yOff, wallZ);
        _dummy.updateMatrix();
        lowerEndInst.setMatrixAt(lowerEndIdx, _dummy.matrix);

        _dummy.position.set(cx + bx, 1.24 + yOff, side * 1.09);
        _dummy.updateMatrix();
        benchEndSeatInst.setMatrixAt(benchEndIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.70 + yOff, side * 1.27);
        _dummy.updateMatrix();
        benchEndBackInst.setMatrixAt(benchEndIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.97 + yOff, side * 1.27);
        _dummy.updateMatrix();
        benchEndCapInst.setMatrixAt(benchEndIdx++, _dummy.matrix);
        lowerEndIdx++;

        // Top & bottom chrome window sash framing
        for (const ty of [1.53, 3.16]) {
          _dummy.position.set(cx + bx, ty + yOff, side * (wallHalfZ + 0.006));
          _dummy.updateMatrix();
          winTrimEndInst.setMatrixAt(winTrimEndIdx++, _dummy.matrix);
        }
      }

      for (const bx of [-1.525, 1.525]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, 1.27 + yOff, wallZ);
        _dummy.updateMatrix();
        lowerLongInst.setMatrixAt(lowerLongIdx, _dummy.matrix);

        _dummy.position.set(cx + bx, 1.24 + yOff, side * 1.09);
        _dummy.updateMatrix();
        benchMidSeatInst.setMatrixAt(benchMidIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.70 + yOff, side * 1.27);
        _dummy.updateMatrix();
        benchMidBackInst.setMatrixAt(benchMidIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.97 + yOff, side * 1.27);
        _dummy.updateMatrix();
        benchMidCapInst.setMatrixAt(benchMidIdx++, _dummy.matrix);
        lowerLongIdx++;

        for (const ty of [1.53, 3.16]) {
          _dummy.position.set(cx + bx, ty + yOff, side * (wallHalfZ + 0.006));
          _dummy.updateMatrix();
          winTrimLongInst.setMatrixAt(winTrimLongIdx++, _dummy.matrix);
        }
      }

      // Twin continuous brushed-chrome beltline & upper-waist speed-stripes along full car flank
      for (const sy of [1.14, 1.49]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx, sy + yOff, side * (wallHalfZ + 0.048));
        _dummy.updateMatrix();
        beltSpeedBarInst.setMatrixAt(beltSpeedIdx++, _dummy.matrix);
      }

      for (const px of [-4.99, -3.91, 3.91, 4.99]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34 + yOff, wallZ);
        _dummy.updateMatrix();
        cornerPostInst.setMatrixAt(cornerPostIdx++, _dummy.matrix);
      }
      for (const px of [-2.31, -0.74, 0.74, 2.31]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34 + yOff, wallZ);
        _dummy.updateMatrix();
        wideJambInst.setMatrixAt(wideJambIdx++, _dummy.matrix);
      }
      for (const px of [-1.525, 1.525]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34 + yOff, wallZ);
        _dummy.updateMatrix();
        mullionInst.setMatrixAt(mullionIdx++, _dummy.matrix);
      }
      for (const wx of [-4.45, -1.91, -1.14, 1.14, 1.91, 4.45]) {
        _dummy.rotation.set(0, side > 0 ? 0 : Math.PI, 0);
        _dummy.position.set(cx + wx, 2.34 + yOff, wallZ);
        _dummy.updateMatrix();
        sideWinGlassInst.setMatrixAt(sideWinIdx, _dummy.matrix);

        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + wx, 2.78 + yOff, wallZ);
        _dummy.updateMatrix();
        transomBarInst.setMatrixAt(sideWinIdx++, _dummy.matrix);
      }

      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.28 + yOff, wallZ);
      _dummy.updateMatrix();
      upperHeaderInst.setMatrixAt(upperIdx, _dummy.matrix);

      // Swept chrome roof eave gutter trim
      _dummy.position.set(cx, 3.38 + yOff, side * (wallHalfZ + 0.004));
      _dummy.updateMatrix();
      eaveChromeTrimInst.setMatrixAt(upperIdx++, _dummy.matrix);

      // Sleek Art Deco ceiling grab rail & hangers
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.30 + yOff, side * 0.66);
      _dummy.updateMatrix();
      strapRailInst.setMatrixAt(strapRailIdx++, _dummy.matrix);

      for (const sx of [-4.2, -2.5, -1.2, 1.2, 2.5, 4.2]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + sx, 3.15 + yOff, side * 0.66);
        _dummy.updateMatrix();
        strapDropInst.setMatrixAt(strapIdx, _dummy.matrix);

        _dummy.rotation.set(0, Math.PI / 2, 0);
        _dummy.position.set(cx + sx, 2.95 + yOff, side * 0.66);
        _dummy.updateMatrix();
        strapHandleInst.setMatrixAt(strapIdx++, _dummy.matrix);
      }
    }

    // Smooth curved 1930s "turtleback" barrel roof + vaulted cream ceiling + Art Deco light cove (y = -1.70 .. -1.07)
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(cx, -1.70, 0);
    _dummy.updateMatrix();
    barrelOuterInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -1.72, 0);
    _dummy.updateMatrix();
    barrelInnerInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx + carLen / 2 - 0.04, -1.70, 0);
    _dummy.updateMatrix();
    archCapPlusInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx - carLen / 2 + 0.04, -1.70, 0);
    _dummy.updateMatrix();
    archCapMinusInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -1.06, 0);
    _dummy.updateMatrix();
    dorsalSpineInst.setMatrixAt(cIdx, _dummy.matrix);

    for (const dz of [-0.25, 0.25]) {
      _dummy.position.set(cx, -1.03, dz);
      _dummy.updateMatrix();
      dorsalChromeInst.setMatrixAt(dorsalChromeIdx++, _dummy.matrix);
    }

    _dummy.position.set(cx, -1.19, 0);
    _dummy.updateMatrix();
    ceilingGlowInst.setMatrixAt(cIdx, _dummy.matrix);

    for (const fz of [-0.18, 0.18]) {
      _dummy.position.set(cx, -1.21, fz);
      _dummy.updateMatrix();
      ceilingFinInst.setMatrixAt(ceilingFinIdx++, _dummy.matrix);
    }

    for (const dx of MONO_DOOR_XS) {
      for (const pOff of [-0.72, 0.72]) {
        for (const side of [-1, 1]) {
          _dummy.rotation.set(0, 0, 0);
          _dummy.position.set(cx + dx + pOff, 2.38 + yOff, side * 0.86);
          _dummy.updateMatrix();
          poleInst.setMatrixAt(poleIdx++, _dummy.matrix);
        }
      }
      const doorBaseX = cx + dx;
      const targetDoorXs = cIdx % 2 === 0 ? evenDoorLocalXs : oddDoorLocalXs;
      for (const leafSign of [-1, 1]) {
        targetDoorXs.push(doorBaseX + leafSign * 0.33);
      }
    }

    for (const endDir of [-1, 1]) {
      const endX = cx + endDir * (carLen / 2 - 0.06);
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(endX, 3.30 + yOff, 0);
      _dummy.updateMatrix();
      endHeaderInst.setMatrixAt(endHeaderIdx++, _dummy.matrix);

      for (const side of [-1, 1]) {
        _dummy.position.set(endX, 2.13 + yOff, side * 0.99);
        _dummy.updateMatrix();
        endCornerInst.setMatrixAt(endCornerIdx++, _dummy.matrix);
      }
    }

    if (cIdx < carCount - 1) {
      const gx = cx + carLen / 2 + carGap / 2;
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(gx, 0.98 + yOff, 0);
      _dummy.updateMatrix();
      gangFloorInst.setMatrixAt(cIdx, _dummy.matrix);

      _dummy.position.set(gx, 3.24 + yOff, 0);
      _dummy.updateMatrix();
      gangRoofInst.setMatrixAt(cIdx, _dummy.matrix);

      for (const side of [-1, 1]) {
        _dummy.position.set(gx, 2.12 + yOff, side * 0.72);
        _dummy.updateMatrix();
        gangWallInst.setMatrixAt(gangWallIdx++, _dummy.matrix);

        _dummy.position.set(gx + side * 0.16, 2.14 + yOff, 0);
        _dummy.updateMatrix();
        gangRibInst.setMatrixAt(gangRibIdx++, _dummy.matrix);
      }
    }
  }

  // Front (+X, Car 2 = even parity) & Rear (-X, Car 0 = even parity) 1930s Bullet Nose & Tail Bulkheads
  const noseX = carOffsets[carCount - 1] + carLen / 2 - 0.12; // 16.25 (max tip <= 17.41 <= 17.48)
  const tailX = carOffsets[0] - carLen / 2 + 0.12; // -16.25
  let aPillarIdx = 0;
  let outerPillarIdx = 0;
  let browBarIdx = 0;
  let sillBarIdx = 0;
  let centerBarIdx = 0;
  let markerPodIdx = 0;
  let tailLensIdx = 0;

  [
    { x: noseX, dir: 1 as const, rotY: 0 },
    { x: tailX, dir: -1 as const, rotY: Math.PI },
  ].forEach((end, eIdx) => {
    const rotY = end.rotY;
    const endQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    const localToCabMat = (
      lx: number,
      ly: number,
      lz: number,
      lQuat?: THREE.Quaternion
    ): THREE.Matrix4 => {
      const m = new THREE.Matrix4();
      const pos = new THREE.Vector3(lx, ly, lz).applyQuaternion(endQuat);
      pos.x += end.x;
      const q = lQuat ? new THREE.Quaternion().multiplyQuaternions(endQuat, lQuat) : endQuat;
      m.compose(pos, q, new THREE.Vector3(1, 1, 1));
      return m;
    };

    // Lower curved bullet prow & dark charcoal chin valance (y = -4.40 .. -3.32)
    prowUpperInst.setMatrixAt(eIdx, localToCabMat(0, -3.66, 0));
    prowLowerInst.setMatrixAt(eIdx, localToCabMat(0, -4.20, 0));

    // Concentric horizontal brushed-chrome Art Deco speed-whisker grille bands & front crest
    for (let w = 0; w < whiskerInsts.length; w++) {
      whiskerInsts[w].inst.setMatrixAt(eIdx, localToCabMat(0, whiskerInsts[w].y, 0));
    }
    prowCenterCrestInst.setMatrixAt(eIdx, localToCabMat(0.99, -3.86, 0));

    // Quarter-ellipsoid bullet roof nose cap + curved visor brow fascia + dorsal nose crest
    noseDomeInst.setMatrixAt(eIdx, localToCabMat(0, -1.70, 0));
    noseBrowInst.setMatrixAt(eIdx, localToCabMat(0, -1.87, 0));
    noseSpineCrestInst.setMatrixAt(eIdx, localToCabMat(0.32, -1.16, 0));

    // Raked 3-pane panoramic windshield glass & brushed-chrome A-pillars/sill/brow trim
    cabWinGlassInst.setMatrixAt(eIdx, localToCabMat(0, 0, 0));

    for (const sgn of [-1, 1]) {
      const pSM = sgn < 0 ? pSillMidL : pSillMidR;
      const pBM = sgn < 0 ? pBrowMidL : pBrowMidR;
      const pSO = sgn < 0 ? pSillOutL : pSillOutR;
      const pBO = sgn < 0 ? pBrowOutL : pBrowOutR;

      const midStrut = createStrutTransform(pSM, pBM);
      cabAPillarInst.setMatrixAt(
        aPillarIdx++,
        localToCabMat(midStrut.pos.x, midStrut.pos.y, midStrut.pos.z, midStrut.quat)
      );

      cabOuterPillarInst.setMatrixAt(
        outerPillarIdx++,
        localToCabMat(0, -2.67, sgn * 1.36)
      );

      const browSide = createStrutTransform(pBO, pBM);
      cabBrowSideBarInst.setMatrixAt(
        browBarIdx++,
        localToCabMat(browSide.pos.x, browSide.pos.y, browSide.pos.z, browSide.quat)
      );

      const sillSide = createStrutTransform(pSO, pSM);
      cabSillSideBarInst.setMatrixAt(
        sillBarIdx++,
        localToCabMat(sillSide.pos.x, sillSide.pos.y, sillSide.pos.z, sillSide.quat)
      );
    }
    cabTrimCenterBarInst.setMatrixAt(centerBarIdx++, localToCabMat(0.94, -3.32, 0));
    cabTrimCenterBarInst.setMatrixAt(centerBarIdx++, localToCabMat(0.69, -2.02, 0));

    // Art Deco illuminated header plaque mounted proudly on the curved brow fascia (facing forward)
    const signQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    signInst.setMatrixAt(eIdx, localToCabMat(0.77, -1.87, 0, signQuat));

    // Interior rounded driver desk
    consoleInst.setMatrixAt(eIdx, localToCabMat(-0.18, -3.58, 0.36));
    consoleChromeInst.setMatrixAt(eIdx, localToCabMat(-0.18, -3.12, 0.36));

    if (end.dir > 0) {
      // Front (+X) iconic 1930s Cyclops Bullet Headlamp + Brow Marker Beacon
      cyclopsHousingInst.setMatrixAt(0, localToCabMat(0.94, MONO_BEAM_LOCAL_Y, 0));
      cyclopsRearCapInst.setMatrixAt(0, localToCabMat(0.80, MONO_BEAM_LOCAL_Y, 0));
      cyclopsLensInst.setMatrixAt(0, localToCabMat(1.08, MONO_BEAM_LOCAL_Y, 0));

      markerPodInst.setMatrixAt(markerPodIdx++, localToCabMat(0.60, -1.52, 0));
      headMarkerLensInst.setMatrixAt(0, localToCabMat(0.70, -1.52, 0));
    } else {
      // Rear (-X) streamlined twin brow ruby tail pods + lower center ruby marker pod
      for (const tz of [-0.82, 0.82]) {
        markerPodInst.setMatrixAt(markerPodIdx++, localToCabMat(0.54, -1.90, tz));
        tailMarkerLensInst.setMatrixAt(tailLensIdx++, localToCabMat(0.65, -1.90, tz));
      }
      markerPodInst.setMatrixAt(markerPodIdx++, localToCabMat(0.98, MONO_BEAM_LOCAL_Y, 0));
      tailMarkerLensInst.setMatrixAt(tailLensIdx++, localToCabMat(1.08, MONO_BEAM_LOCAL_Y, 0));
    }
  });

  const staticInsts = [
    bogieInnerFrameInst,
    bogieUnderYokeInst,
    shroudCoreInst,
    shroudCapInst,
    shroudChromeTrimInst,
    hangerVertInst,
    hangerDiagInst,
    hangerSpineInst,
    roofBolsterInst,
    bolsterSaddleInst,
    bolsterSpringInst,
    bogieAxleInst,
    wheelTreadInst,
    wheelFlangeInst,
    floorInst,
    runnerInst,
    bellyBeamInst,
    bellySkirtInst,
    skirtSillInst,
    skirtChromeRibInst,
    endApronInst,
    lowerLongInst,
    lowerEndInst,
    cornerPostInst,
    wideJambInst,
    mullionInst,
    winTrimLongInst,
    winTrimEndInst,
    transomBarInst,
    beltSpeedBarInst,
    sideWinGlassInst,
    upperHeaderInst,
    eaveChromeTrimInst,
    barrelOuterInst,
    barrelInnerInst,
    archCapPlusInst,
    archCapMinusInst,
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
    strapDropInst,
    strapHandleInst,
    endCornerInst,
    endHeaderInst,
    prowUpperInst,
    prowLowerInst,
    ...whiskerInsts.map((w) => w.inst),
    noseDomeInst,
    noseBrowInst,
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
    signInst,
    cyclopsHousingInst,
    cyclopsRearCapInst,
    cyclopsLensInst,
    markerPodInst,
    headMarkerLensInst,
    tailMarkerLensInst,
  ];
  const gangwayInsts = [gangFloorInst, gangWallInst, gangRoofInst, gangRibInst];

  // Car 0 (-11.12) & Car 2 (+11.12) => even parity; Car 1 (0) => odd parity
  const isEvenCarX = (x: number): boolean => Math.abs(x) > MONO_CAR_PITCH * 0.5;
  const evenStaticParts = bakeStaticInstancedParts(staticInsts, reg, isEvenCarX);
  const oddStaticParts = bakeStaticInstancedParts(staticInsts, reg, (x) => !isEvenCarX(x));
  const gangwayStaticParts = bakeStaticInstancedParts(gangwayInsts, reg);

  for (let i = 0; i < staticInsts.length; i++) staticInsts[i].dispose();
  for (let i = 0; i < gangwayInsts.length; i++) gangwayInsts[i].dispose();
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

  return {
    evenStaticParts,
    oddStaticParts,
    gangwayStaticParts,
    doorLeafGeo,
    doorLeafGlassGeo,
    beamGeo,
    doorMat,
    glassMat,
    beamMat: mats.trainHeadlightBeam,
    evenDoorLocalXs,
    oddDoorLocalXs,
    beamOriginLocalX: noseX + 1.15,
    beamOriginY: MONO_BEAM_LOCAL_Y,
    beamParentParity: 'even',
  };
}

export function createMonorailOccluderTemplates(): TrainOccluderTemplates {
  const carLen = MONO_CAR_LEN;
  const carGap = MONO_CAR_GAP;
  const yOff = MONO_DOOR_Y_OFFSET;

  // 1. Hollow hanging car shell (roof bolsters + shrouded bogies + curved turtleback roof + pillars + floor pan)
  const carPos: number[] = [];
  const carIdx: number[] = [];

  // Floor & steel boat-tail underbelly pan (top below floor surface -4.05 to avoid floor self-shadowing)
  appendBoxToRaw(carPos, carIdx, carLen - 0.14, 0.34, 2.58, 0, -4.25, 0);

  // Overhead shrouded bogie trucks & roof bolster cross-bars
  for (const bx of [-3.40, 3.40]) {
    appendBoxToRaw(carPos, carIdx, 0.44, 0.16, 1.98, bx, -1.04, 0);
    appendBoxToRaw(carPos, carIdx, 1.85, 0.28, 0.92, bx, 0.02, 0);
    for (const hOff of [-0.54, 0.54]) {
      appendBoxToRaw(carPos, carIdx, 0.34, 0.86, 0.28, bx + hOff, -0.52, 0.28);
    }
  }

  for (const side of [-1, 1]) {
    const wallZ = side * 1.37;
    for (const bx of [-4.45, 4.45]) {
      appendBoxToRaw(carPos, carIdx, 1.48, 0.56, 0.08, bx, 1.24 + yOff, wallZ);
    }
    for (const bx of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 1.73, 0.56, 0.08, bx, 1.24 + yOff, wallZ);
    }
    for (const px of [-4.99, -3.91, 3.91, 4.99]) {
      appendBoxToRaw(carPos, carIdx, 0.40, 1.67, 0.08, px, 2.345 + yOff, wallZ);
    }
    for (const px of [-2.31, -0.74, 0.74, 2.31]) {
      appendBoxToRaw(carPos, carIdx, 0.16, 1.67, 0.08, px, 2.345 + yOff, wallZ);
    }
    for (const px of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 0.13, 1.67, 0.08, px, 2.345 + yOff, wallZ);
    }
  }

  // Stepped 2-tier turtleback roof cap (y = -1.70 .. -1.09)
  appendBoxToRaw(carPos, carIdx, carLen - 0.12, 0.28, 2.66, 0, -1.56, 0);
  appendBoxToRaw(carPos, carIdx, carLen - 0.16, 0.36, 1.88, 0, -1.27, 0);

  for (const endDir of [-1, 1]) {
    const endX = endDir * (carLen / 2 - 0.06);
    for (const side of [-1, 1]) {
      appendBoxToRaw(carPos, carIdx, 0.08, 2.24, 0.72, endX, 2.12 + yOff, side * 0.99);
    }
  }
  const carShell = buildOccluderTemplate(carPos, carIdx);

  const makeCabEnd = (dir: 1 | -1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const baseEx = dir * (carLen / 2 - 0.12);
    // Streamlined lower bullet prow (keeps windshield band open for moonlight/headlights!)
    appendBoxToRaw(p, ix, 0.94, 0.98, 2.36, baseEx + dir * 0.46, -3.86, 0);
    // Curved brow fascia & turtleback nose dome
    appendBoxToRaw(p, ix, 0.68, 0.44, 2.40, baseEx + dir * 0.34, -1.76, 0);
    appendBoxToRaw(p, ix, 0.56, 0.36, 1.68, baseEx + dir * 0.28, -1.36, 0);
    // Raked center-pane A-pillars
    appendBoxToRaw(p, ix, 0.14, 1.30, 0.12, baseEx + dir * 0.80, -2.67, -0.56);
    appendBoxToRaw(p, ix, 0.14, 1.30, 0.12, baseEx + dir * 0.80, -2.67, 0.56);
    return buildOccluderTemplate(p, ix);
  };
  const frontCab = makeCabEnd(1);
  const rearCab = makeCabEnd(-1);

  const gPos: number[] = [];
  const gIdx: number[] = [];
  appendBoxToRaw(gPos, gIdx, carGap + 0.18, 0.08, 1.48, 0, 0.94 + yOff, 0);
  appendBoxToRaw(gPos, gIdx, carGap + 0.18, 0.12, 1.56, 0, 3.24 + yOff, 0);
  appendBoxToRaw(gPos, gIdx, carGap + 0.18, 2.30, 0.08, 0, 2.12 + yOff, -0.72);
  appendBoxToRaw(gPos, gIdx, carGap + 0.18, 2.30, 0.08, 0, 2.12 + yOff, 0.72);
  const gangway = buildOccluderTemplate(gPos, gIdx);

  const makeClosedDoorsSide = (side: -1 | 1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const dz = side * 1.48;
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
