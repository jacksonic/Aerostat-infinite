import * as THREE from 'three';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  UNIT_BOX_OCCLUDER,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import { BakedStaticPart, bakeGroupToParts } from './shared';

export type PersonStyle =
  | 'gown'
  | 'tuxedo'
  | 'midtown_woman'
  | 'midtown_man'
  | 'country_woman'
  | 'country_man';

export type PersonZone = 'downtown' | 'midtown' | 'country';

export interface PersonShadowSpec {
  parent: THREE.Object3D;
  template: OccluderTemplate;
  offset: THREE.Vector3;
  rot?: THREE.Euler;
  scale?: THREE.Vector3;
  /** Pre-baked transform in person-root local space (used by cached baked mannequins). */
  localMatrix?: THREE.Matrix4;
}

export interface BuiltPerson {
  group: THREE.Group;
  letterOffset: THREE.Vector3;
  shadowSpecs: PersonShadowSpec[];
}

interface CachedPersonTemplate {
  parts: BakedStaticPart[];
  shadowSpecs: Array<{ template: OccluderTemplate; localMatrix: THREE.Matrix4 }>;
  letterOffset: THREE.Vector3;
}

interface PoseConfig {
  bodyTiltX: number;
  bodyTiltZ: number;
  torsoTwistY: number;
  headRot: [number, number, number];
  armLRot: [number, number, number];
  forearmLRot: [number, number, number];
  handLRot: [number, number, number];
  armRRot: [number, number, number];
  forearmRRot: [number, number, number];
  handRRot: [number, number, number];
  thighLRot: [number, number, number];
  shinLRot: [number, number, number];
  thighRRot: [number, number, number];
  shinRRot: [number, number, number];
  letterOffset: [number, number, number];
}

const POSES: readonly PoseConfig[] = [
  // 0: Skyward gaze toward overhead airships — contrapposto stance, left forearm softly raised
  {
    bodyTiltX: -0.02,
    bodyTiltZ: 0.025,
    torsoTwistY: 0.08,
    headRot: [-0.24, 0.18, 0.04],
    armLRot: [-0.34, 0.08, 0.16],
    forearmLRot: [-0.62, 0.12, -0.14],
    handLRot: [-0.12, 0.25, 0.1],
    armRRot: [0.1, -0.06, -0.14],
    forearmRRot: [-0.28, 0.0, 0.08],
    handRRot: [0.06, 0.0, -0.08],
    thighLRot: [-0.1, 0, 0.04],
    shinLRot: [0.14, 0, 0],
    thighRRot: [0.08, 0, -0.04],
    shinRRot: [0.04, 0, 0],
    letterOffset: [0.46, 0, 0.42],
  },
  // 1: Poised window-mannequin stance — left hand gracefully resting toward hip, slight contrapposto
  {
    bodyTiltX: 0.015,
    bodyTiltZ: -0.032,
    torsoTwistY: -0.1,
    headRot: [0.03, -0.26, -0.05],
    armLRot: [0.12, 0.05, 0.36],
    forearmLRot: [-0.52, -0.15, -0.56],
    handLRot: [0.08, -0.2, -0.18],
    armRRot: [-0.14, 0.04, -0.13],
    forearmRRot: [-0.32, 0.06, 0.1],
    handRRot: [0.05, 0.1, -0.06],
    thighLRot: [0.04, 0, 0.06],
    shinLRot: [0.03, 0, 0],
    thighRRot: [-0.08, 0, -0.06],
    shinRRot: [0.12, 0, 0],
    letterOffset: [-0.48, 0, 0.36],
  },
  // 2: Checking pocket watch / inspecting gloved wrist or letter
  {
    bodyTiltX: 0.03,
    bodyTiltZ: 0.01,
    torsoTwistY: 0.06,
    headRot: [0.22, 0.15, -0.02],
    armLRot: [-0.48, -0.18, 0.14],
    forearmLRot: [-1.05, -0.32, -0.18],
    handLRot: [0.14, 0.38, 0.08],
    armRRot: [0.08, 0.0, -0.12],
    forearmRRot: [-0.26, 0.0, 0.08],
    handRRot: [0.04, 0.0, -0.05],
    thighLRot: [0.06, 0, 0.05],
    shinLRot: [0.04, 0, 0],
    thighRRot: [-0.06, 0, -0.05],
    shinRRot: [0.08, 0, 0],
    letterOffset: [0.34, 0, 0.56],
  },
  // 3: Natural mid-stride evening stroll with opposite arm swing & bent knees
  {
    bodyTiltX: 0.025,
    bodyTiltZ: 0.015,
    torsoTwistY: -0.08,
    headRot: [-0.05, -0.16, 0.03],
    armLRot: [-0.24, 0.04, 0.12],
    forearmLRot: [-0.36, 0.0, -0.05],
    handLRot: [0.04, 0.08, 0.04],
    armRRot: [0.2, 0.0, -0.12],
    forearmRRot: [-0.22, 0.0, 0.05],
    handRRot: [0.05, 0.0, -0.04],
    thighLRot: [0.18, 0, 0.035],
    shinLRot: [0.1, 0, 0],
    thighRRot: [-0.18, 0, -0.035],
    shinRRot: [0.22, 0, 0],
    letterOffset: [-0.38, 0, 0.52],
  },
  // 4: Conversational poise — right forearm lifted gently forward in dialogue
  {
    bodyTiltX: -0.01,
    bodyTiltZ: 0.02,
    torsoTwistY: 0.11,
    headRot: [-0.04, -0.22, 0.05],
    armLRot: [0.06, 0.0, 0.13],
    forearmLRot: [-0.26, 0.0, -0.08],
    handLRot: [0.05, 0.0, 0.05],
    armRRot: [-0.34, 0.14, -0.18],
    forearmRRot: [-0.74, 0.22, 0.16],
    handRRot: [-0.14, -0.28, -0.1],
    thighLRot: [-0.06, 0, 0.05],
    shinLRot: [0.09, 0, 0],
    thighRRot: [0.05, 0, -0.05],
    shinRRot: [0.03, 0, 0],
    letterOffset: [0.42, 0, 0.48],
  },
  // 5: Quiet reflective repose — gentle head turn, relaxed folded-forward wrist
  {
    bodyTiltX: 0.01,
    bodyTiltZ: -0.022,
    torsoTwistY: -0.06,
    headRot: [0.06, 0.24, -0.04],
    armLRot: [-0.22, -0.16, 0.18],
    forearmLRot: [-0.88, -0.44, -0.28],
    handLRot: [0.08, 0.18, 0.06],
    armRRot: [-0.12, 0.06, -0.12],
    forearmRRot: [-0.46, 0.18, 0.14],
    handRRot: [0.04, -0.12, -0.04],
    thighLRot: [0.05, 0, 0.045],
    shinLRot: [0.04, 0, 0],
    thighRRot: [-0.05, 0, -0.045],
    shinRRot: [0.08, 0, 0],
    letterOffset: [-0.42, 0, 0.44],
  },
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function gaussian(x: number, center: number, width: number): number {
  const d = (x - center) / width;
  return Math.exp(-d * d);
}

/**
 * Procedurally sculpts an anatomically contoured mannequin head facing +Z:
 * tapered jawline & chin, subtle cheekbones, brow ridge, recessed orbital sockets,
 * sculpted nose bridge & tip, subtle lips, and full occipital cranium.
 */
function createSculptedHeadGeo(feminine: boolean): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 22, 16);
  const pos = geo.attributes.position;
  const rx = feminine ? 0.082 : 0.089;
  const ry = feminine ? 0.111 : 0.117;
  const rz = feminine ? 0.096 : 0.103;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    let x = ux * rx;
    let y = uy * ry;
    let z = uz * rz;

    // 1. Jaw & chin taper (lower half narrows gracefully into sculpted chin)
    if (uy < 0.08) {
      const jawT = smoothstep(0.08, -0.96, uy);
      const frontBias = smoothstep(-0.25, 0.55, uz);
      const taper = feminine ? 0.36 : 0.24;
      x *= 1.0 - taper * jawT * (0.45 + 0.55 * frontBias);

      // Subtle masculine mandibular jaw corner
      if (!feminine) {
        const jawAngle =
          gaussian(uy, -0.42, 0.22) * gaussian(Math.abs(ux), 0.66, 0.2) * smoothstep(-0.2, 0.35, uz);
        x += Math.sign(ux) * 0.0045 * jawAngle;
      }

      // Chin projection & slightly tapered vertical apex
      const chin = gaussian(uy, -0.76, 0.2) * gaussian(ux, 0, 0.28) * smoothstep(0.25, 0.72, uz);
      z += (feminine ? 0.01 : 0.013) * chin;
      y -= (feminine ? 0.004 : 0.005) * chin;
    }

    // 2. Back of skull (occipital fullness) & slender nape transition
    if (uz < 0) {
      const occ = gaussian(uy, 0.12, 0.45) * smoothstep(0, -0.65, uz);
      z -= 0.0075 * occ;
      const nape = smoothstep(-0.35, -0.9, uy) * smoothstep(-0.1, -0.6, uz);
      z += 0.014 * nape;
    }

    // 3. Temple planes & sculpted facial features (+Z hemisphere)
    if (uz > 0.15) {
      const frontMask = smoothstep(0.15, 0.55, uz);

      // Subtle temple flattening
      const temple =
        gaussian(uy, 0.22, 0.24) * gaussian(Math.abs(ux), 0.78, 0.18) * frontMask;
      x -= Math.sign(ux) * 0.004 * temple;

      // Forehead slope
      const forehead = smoothstep(0.28, 0.78, uy) * smoothstep(0.3, 0.85, uz);
      z -= (feminine ? 0.0035 : 0.005) * forehead;

      // Brow ridge
      const brow =
        gaussian(uy, 0.23, 0.095) * gaussian(ux, 0, 0.52) * smoothstep(0.45, 0.85, uz);
      z += (feminine ? 0.0035 : 0.0062) * brow;

      // Recessed orbital eye sockets (creates natural chiaroscuro under moonlight & lamps)
      const eyeSocket =
        gaussian(uy, 0.08, 0.115) *
        gaussian(Math.abs(ux), 0.33, 0.15) *
        smoothstep(0.5, 0.88, uz);
      z -= 0.0085 * eyeSocket;

      // Cheekbones (zygomatic prominence)
      const cheek =
        gaussian(uy, -0.07, 0.15) *
        gaussian(Math.abs(ux), 0.52, 0.19) *
        smoothstep(0.3, 0.75, uz);
      z += (feminine ? 0.006 : 0.0052) * cheek;
      x += Math.sign(ux) * 0.0035 * cheek;

      // Sculpted nose bridge & tip
      const noseCenter = gaussian(ux, 0, 0.13) * smoothstep(0.62, 0.92, uz);
      const noseBridge =
        smoothstep(0.2, 0.08, uy) * smoothstep(-0.22, -0.1, uy) * noseCenter;
      const noseTip = gaussian(uy, -0.12, 0.085) * gaussian(ux, 0, 0.11) * smoothstep(0.65, 0.94, uz);
      const noseWings =
        gaussian(uy, -0.155, 0.055) *
        gaussian(Math.abs(ux), 0.12, 0.075) *
        smoothstep(0.65, 0.92, uz);
      z += 0.011 * noseBridge + (feminine ? 0.0155 : 0.018) * noseTip + 0.0055 * noseWings;
      y -= 0.003 * noseTip;

      // Sculpted upper & lower lips with delicate horizontal mouth line
      const lipMask = gaussian(ux, 0, 0.24) * smoothstep(0.6, 0.9, uz);
      const upperLip = gaussian(uy, -0.35, 0.052) * lipMask;
      const lowerLip = gaussian(uy, -0.45, 0.058) * lipMask;
      const mouthCrease = gaussian(uy, -0.4, 0.028) * lipMask;
      const chinCrease = gaussian(uy, -0.57, 0.065) * gaussian(ux, 0, 0.25) * smoothstep(0.55, 0.88, uz);
      z += (feminine ? 0.0068 : 0.0058) * (upperLip + 0.95 * lowerLip) - 0.0045 * mouthCrease - 0.0042 * chinCrease;
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/** Smooth anatomically contoured neck widening softly into trapezius/clavicle base. */
function createAnatomicalNeckGeo(feminine: boolean): THREE.BufferGeometry {
  const s = feminine ? 1.0 : 1.18;
  const pts = [
    new THREE.Vector2(0.001, -0.05),
    new THREE.Vector2(0.078 * s, -0.05),
    new THREE.Vector2(0.062 * s, -0.02),
    new THREE.Vector2(0.047 * s, 0.018),
    new THREE.Vector2(0.045 * s, 0.058),
    new THREE.Vector2(0.049 * s, 0.095),
    new THREE.Vector2(0.001, 0.095),
  ];
  return new THREE.LatheGeometry(pts, 12);
}

/** Sculpted ear shell (positive winding for both sides — rotated, never negatively scaled). */
function createSculptedEarGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.021, 8, 6);
  geo.scale(0.45, 1.18, 0.72);
  return geo;
}

/** Sculpted 1930s Marcel-wave bob hair helmet clearing the face cleanly. */
function createMarcelBobHairGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 20, 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    let x = ux * 0.096;
    let y = uy * 0.118;
    let z = uz * 0.108;

    // Pull front face area cleanly back inside the sculpted cranium so face is completely clear
    if (uz > 0.18 && uy < 0.48) {
      const faceCut = smoothstep(0.18, 0.52, uz) * smoothstep(0.55, 0.18, uy);
      z -= 0.042 * faceCut;
      x *= 1.0 - 0.16 * faceCut;
    }

    // Side-part wave & iconic 1930s Marcel finger-wave ripples along temples & lower bob
    const waveZone = smoothstep(0.35, -0.35, uy) * smoothstep(0.45, -0.25, uz);
    const ripple = Math.sin(uy * 26.0 + Math.abs(ux) * 4.5) * 0.0055 * waveZone;
    x += Math.sign(ux) * ripple;
    z += ripple * 0.5;

    // Chin-length tucked bob curl at the nape and jawline sides
    if (uy < -0.15) {
      const drop = smoothstep(-0.15, -0.82, uy) * smoothstep(0.42, -0.15, uz);
      y -= 0.022 * drop;
      const tuck = smoothstep(-0.55, -0.95, uy);
      x *= 1.0 + 0.08 * drop - 0.18 * tuck;
      z -= 0.012 * drop;
    }

    // Subtle crown sweep above side part
    const partLift = gaussian(ux, -0.28, 0.35) * smoothstep(0.35, 0.9, uy);
    y += 0.009 * partLift;

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted country/midtown swept-back hair crown (paired with a nape chignon bun). */
function createSweptHairGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 18, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    let x = ux * 0.091;
    let y = uy * 0.115;
    let z = uz * 0.103;
    if (uz > 0.12 && uy < 0.52) {
      const cut = smoothstep(0.12, 0.48, uz) * smoothstep(0.56, 0.18, uy);
      z -= 0.042 * cut;
      x *= 1.0 - 0.14 * cut;
    }
    if (uy < -0.25) {
      const napeTaper = smoothstep(-0.25, -0.85, uy);
      x *= 1.0 - 0.25 * napeTaper;
      z *= 1.0 - 0.15 * napeTaper;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted 1930s gentleman's side-parted slicked hair with crisp temple taper. */
function createMensHairGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 18, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    let x = ux * 0.096;
    let y = uy * 0.119;
    let z = uz * 0.108;

    // Clear forehead & full face cleanly
    if (uz > 0.08 && uy < 0.44) {
      const cut = smoothstep(0.08, 0.42, uz) * smoothstep(0.52, 0.16, uy);
      z -= 0.044 * cut;
      x *= 1.0 - 0.14 * cut;
    }
    // Taper short above collar at nape
    if (uy < -0.2) {
      const taper = smoothstep(-0.2, -0.78, uy);
      x *= 1.0 - 0.28 * taper;
      z *= 1.0 - 0.22 * taper;
      y += 0.015 * taper;
    }
    // Pomade side-part lift on left crown
    const wave = gaussian(ux, 0.26, 0.36) * smoothstep(0.3, 0.85, uy) * smoothstep(-0.3, 0.5, uz);
    y += 0.008 * wave;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Anatomically sculpted feminine bodice/torso (clavicles, bust projection, slender waist, upper hip),
 * centered vertically from waist-hip (y=0.92) to shoulder/collarbone (y=1.41).
 */
function createSculptedFeminineBodiceGeo(
  yBot: number,
  yTop: number,
  waistR: number,
  bustR: number,
  shoulderR: number
): THREE.BufferGeometry {
  const segsR = 16;
  const segsH = 10;
  const geo = new THREE.CylinderGeometry(1, 1, yTop - yBot, segsR, segsH, false);
  geo.translate(0, (yTop + yBot) * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    if (r < 1e-4) continue;
    const ux = px / r;
    const uz = pz / r;
    const t = Math.max(0, Math.min(1, (py - yBot) / (yTop - yBot)));

    // Width (X) and depth (Z) profiles along torso height
    let rx = waistR;
    let rz = waistR * 0.72;
    if (t < 0.28) {
      // Upper hip -> natural waist
      const k = smoothstep(0.0, 0.28, t);
      rx = THREE.MathUtils.lerp(waistR * 1.24, waistR, k);
      rz = THREE.MathUtils.lerp(waistR * 0.92, waistR * 0.72, k);
    } else if (t < 0.72) {
      // Waist -> bust/ribcage
      const k = smoothstep(0.28, 0.72, t);
      rx = THREE.MathUtils.lerp(waistR, bustR, k);
      rz = THREE.MathUtils.lerp(waistR * 0.72, bustR * 0.76, k);
    } else {
      // Bust -> shoulder slope / collarbone
      const k = smoothstep(0.72, 1.0, t);
      rx = THREE.MathUtils.lerp(bustR, shoulderR, k);
      rz = THREE.MathUtils.lerp(bustR * 0.76, shoulderR * 0.56, k);
    }

    let x = ux * rx * r;
    let z = uz * rz * r;

    // Anatomical bust contour (+Z) & slight lumbar lordosis curve (-Z)
    if (uz > 0.15) {
      const bustY = gaussian(t, 0.64, 0.17);
      const bustSide = gaussian(Math.abs(ux), 0.36, 0.34);
      z += 0.036 * bustY * bustSide * smoothstep(0.15, 0.65, uz) * r;
    } else if (uz < -0.15) {
      const spineIn = gaussian(t, 0.32, 0.18) * smoothstep(-0.15, -0.7, uz);
      z += 0.015 * spineIn * r;
    }

    pos.setXYZ(i, x, py, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted pleated bias-cut or A-line skirt with subtle vertical drapery folds & anatomical hip oval.
 */
function createSculptedSkirtGeo(
  yBot: number,
  yTop: number,
  hemRx: number,
  hipRx: number,
  waistRx: number,
  pleats: number,
  pleatDepth: number,
  hipT = 0.78
): THREE.BufferGeometry {
  const segsR = 22;
  const segsH = 12;
  const geo = new THREE.CylinderGeometry(1, 1, yTop - yBot, segsR, segsH, false);
  geo.translate(0, (yTop + yBot) * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    if (r < 1e-4) continue;
    const ang = Math.atan2(pz, px);
    const t = Math.max(0, Math.min(1, (py - yBot) / (yTop - yBot)));

    let rx: number;
    let zRatio: number;
    if (t <= hipT) {
      const k = t / hipT;
      // Graceful S-flare from hem up to contoured hip
      const flare = Math.pow(1 - k, 1.35);
      rx = THREE.MathUtils.lerp(hipRx, hemRx, flare);
      zRatio = THREE.MathUtils.lerp(0.76, 0.92, flare);
    } else {
      const k = (t - hipT) / (1 - hipT);
      rx = THREE.MathUtils.lerp(hipRx, waistRx, smoothstep(0, 1, k));
      zRatio = THREE.MathUtils.lerp(0.76, 0.72, k);
    }

    const pleatFade = smoothstep(0.95, 0.12, t);
    const pleat = 1.0 + Math.sin(ang * pleats) * pleatDepth * pleatFade;

    const x = (px / r) * rx * pleat * r;
    const z = (pz / r) * rx * zRatio * pleat * r;
    pos.setXYZ(i, x, py, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Anatomically sculpted masculine tailored jacket/vest/overcoat torso with broad shoulders,
 * pectoral chest depth, tapered waist, and flared coat skirt.
 */
function createSculptedMensTorsoGeo(
  yBot: number,
  yTop: number,
  hemRx: number,
  waistRx: number,
  chestRx: number,
  isOvercoat: boolean
): THREE.BufferGeometry {
  const segsR = 16;
  const segsH = 10;
  const geo = new THREE.CylinderGeometry(1, 1, yTop - yBot, segsR, segsH, false);
  geo.translate(0, (yTop + yBot) * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    if (r < 1e-4) continue;
    const ux = px / r;
    const uz = pz / r;
    const t = Math.max(0, Math.min(1, (py - yBot) / (yTop - yBot)));

    const waistT = isOvercoat ? 0.56 : 0.34;
    let rx: number;
    let rz: number;
    if (t < waistT) {
      const k = smoothstep(0, waistT, t);
      rx = THREE.MathUtils.lerp(hemRx, waistRx, k);
      rz = THREE.MathUtils.lerp(hemRx * 0.78, waistRx * 0.72, k);
    } else if (t < 0.86) {
      const k = smoothstep(waistT, 0.86, t);
      rx = THREE.MathUtils.lerp(waistRx, chestRx, k);
      rz = THREE.MathUtils.lerp(waistRx * 0.72, chestRx * 0.66, k);
    } else {
      // Shoulder slope into collar
      const k = smoothstep(0.86, 1.0, t);
      rx = THREE.MathUtils.lerp(chestRx, chestRx * 0.74, k);
      rz = THREE.MathUtils.lerp(chestRx * 0.66, chestRx * 0.48, k);
    }

    let x = ux * rx * r;
    let z = uz * rz * r;
    // Slight pectoral chest contour & coat drape pleat on overcoat hem
    if (uz > 0.2) {
      const pec = gaussian(t, isOvercoat ? 0.76 : 0.7, 0.16) * smoothstep(0.2, 0.75, uz);
      z += 0.014 * pec * r;
    }
    if (isOvercoat && t < 0.45) {
      const ang = Math.atan2(pz, px);
      const drape = 1.0 + Math.sin(ang * 8) * 0.025 * smoothstep(0.45, 0, t);
      x *= drape;
      z *= drape;
    }
    pos.setXYZ(i, x, py, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Tapered anatomical limb segment (bicep, forearm, thigh, or calf) aligned y in [-len, 0]. */
function createTaperedLimbGeo(
  topR: number,
  midR: number,
  botR: number,
  len: number,
  midFrac = 0.45,
  segs = 10
): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.001, -len),
    new THREE.Vector2(botR, -len),
    new THREE.Vector2(THREE.MathUtils.lerp(botR, midR, 0.55), -len * (midFrac + (1 - midFrac) * 0.45)),
    new THREE.Vector2(midR, -len * midFrac),
    new THREE.Vector2(THREE.MathUtils.lerp(topR, midR, 0.45), -len * (midFrac * 0.45)),
    new THREE.Vector2(topR, 0),
    new THREE.Vector2(0.001, 0),
  ];
  return new THREE.LatheGeometry(pts, segs);
}

/**
 * Sculpted mannequin hand (wrist at y=0, fingers extending to -len) with anatomical flattened palm,
 * gracefully curved fingers, and opposing thumb. Built with positive winding for both sides.
 */
function createSculptedHandGeo(side: 1 | -1, scale = 1.0): THREE.BufferGeometry {
  const g = new THREE.Group();
  const s = scale;
  const mat = new THREE.MeshBasicMaterial();

  // Tapered anatomical palm
  const palmGeo = new THREE.BoxGeometry(0.024 * s, 0.072 * s, 0.062 * s);
  const palm = new THREE.Mesh(palmGeo, mat);
  palm.position.set(0, -0.04 * s, 0.004 * s);
  g.add(palm);

  // 4 gracefully tapered & slightly curved mannequin fingers (staggered natural lengths)
  const fingerSpecs: Array<[number, number, number]> = [
    [0.021, 0.064, 0.0085],  // index
    [0.007, 0.072, 0.0088],  // middle
    [-0.007, 0.066, 0.0082], // ring
    [-0.02, 0.052, 0.0072],  // pinky
  ];
  for (let i = 0; i < fingerSpecs.length; i++) {
    const [fz, fLen, fR] = fingerSpecs[i];
    const prox = new THREE.Mesh(
      new THREE.CylinderGeometry(fR * s, fR * 0.86 * s, fLen * 0.56 * s, 6),
      mat
    );
    prox.position.set(-side * 0.004 * s, (-0.074 - fLen * 0.26) * s, fz * s);
    prox.rotation.z = -side * 0.14;
    g.add(prox);

    const dist = new THREE.Mesh(
      new THREE.CylinderGeometry(fR * 0.82 * s, fR * 0.54 * s, fLen * 0.48 * s, 6),
      mat
    );
    dist.position.set(-side * 0.014 * s, (-0.074 - fLen * 0.72) * s, fz * s);
    dist.rotation.z = -side * 0.34;
    g.add(dist);
  }

  // Opposing thumb angling softly forward & inward
  const thumb = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0095 * s, 0.0068 * s, 0.052 * s, 6),
    mat
  );
  thumb.position.set(-side * 0.01 * s, -0.056 * s, 0.036 * s);
  thumb.rotation.set(0.52, 0, -side * 0.24);
  g.add(thumb);

  const baked = bakeGroupToParts(g, (geo) => geo);
  g.traverse((ch) => {
    if ((ch as THREE.Mesh).isMesh) (ch as THREE.Mesh).geometry.dispose();
  });
  mat.dispose();
  return baked[0].geo;
}

/**
 * Sculpted period footwear (heel at y=0, facing +Z, ankle center at x=0, z=0).
 */
function createShoeGeo(kind: 'heel' | 'pump' | 'oxford' | 'boot'): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();

  if (kind === 'heel' || kind === 'pump') {
    const heelH = kind === 'heel' ? 0.062 : 0.038;
    // Tapered sculpted heel
    const heel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.009, heelH, 8),
      mat
    );
    heel.position.set(0, heelH * 0.5, -0.042);
    g.add(heel);

    // Forefoot sole
    const foreSole = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.014, 0.115), mat);
    foreSole.position.set(0, 0.007, 0.072);
    g.add(foreSole);

    // Arched instep shank connecting heel to forefoot
    const shank = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.016, 0.092), mat);
    shank.position.set(0, heelH * 0.52, 0.002);
    shank.rotation.x = Math.atan2(heelH - 0.012, 0.088);
    g.add(shank);

    // Pointed/almond toe vamp
    const vamp = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), mat);
    vamp.scale.set(0.84, 0.62, 1.55);
    vamp.position.set(0, 0.034, 0.072);
    g.add(vamp);

    // Heel cup around Achilles
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.028, 0.048, 8), mat);
    cup.position.set(0, heelH + 0.022, -0.028);
    g.add(cup);
  } else if (kind === 'oxford') {
    // Stacked heel + leather sole welt
    const heel = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.024, 0.076), mat);
    heel.position.set(0, 0.012, -0.034);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.015, 0.165), mat);
    sole.position.set(0, 0.0075, 0.072);
    // Rounded Oxford toe cap & raised vamp
    const toe = new THREE.Mesh(new THREE.SphereGeometry(0.046, 10, 8), mat);
    toe.scale.set(0.9, 0.68, 1.52);
    toe.position.set(0, 0.038, 0.085);
    const quarter = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.056, 0.115), mat);
    quarter.position.set(0, 0.046, 0.002);
    g.add(heel, sole, toe, quarter);
  } else {
    // Sturdy country lace-up leather work boot
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.094, 0.024, 0.255), mat);
    sole.position.set(0, 0.012, 0.052);
    const toe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), mat);
    toe.scale.set(0.94, 0.78, 1.45);
    toe.position.set(0, 0.048, 0.098);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.049, 0.052, 0.145, 10), mat);
    shaft.position.set(0, 0.092, -0.002);
    g.add(sole, toe, shaft);
  }

  const baked = bakeGroupToParts(g, (geo) => geo);
  g.traverse((ch) => {
    if ((ch as THREE.Mesh).isMesh) (ch as THREE.Mesh).geometry.dispose();
  });
  mat.dispose();
  return baked[0].geo;
}

/** Sculpted pinched-crown 1930s Fedora / Homburg crown geometry. */
function createPinchedHatCrownGeo(pinched: boolean): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.095, 0.106, 0.125, 16, 6, false);
  geo.translate(0, 0.062, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    z *= 1.14;
    x *= 0.94;
    // Center crown crease along Z
    if (y > 0.075) {
      const topT = smoothstep(0.075, 0.125, y);
      const crease = gaussian(x, 0, 0.038) * topT;
      y -= 0.024 * crease;
      // Front crown pinches on fedora
      if (pinched && z > 0.01) {
        const pinch = gaussian(z, 0.062, 0.042) * smoothstep(0.045, 0.12, y);
        x *= 1.0 - 0.24 * pinch;
      }
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted hat brim with gentle front snap-down & side curl (fedora / straw / day hat). */
function createSculptedHatBrimGeo(
  innerR: number,
  outerR: number,
  frontDrop: number,
  sideCurl: number,
  waveAmp = 0
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(outerR, outerR, 0.012, 20, 2, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const edgeT = smoothstep(innerR, outerR, r);
    const ang = Math.atan2(z, x);
    // Elongate slightly fore-aft
    z *= 1.1;
    // Snap brim down in front (+Z), curl gently up on sides & rear
    const frontFactor = smoothstep(0.0, outerR * 0.85, z);
    const backFactor = smoothstep(0.0, -outerR * 0.85, z);
    const sideFactor = Math.abs(Math.cos(ang));
    y += edgeT * (-frontDrop * frontFactor + sideCurl * (0.65 * sideFactor + 0.55 * backFactor));
    if (waveAmp > 0) {
      y += edgeT * Math.sin(ang * 4 + 0.5) * waveAmp;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

export interface PeopleGenerator {
  buildPerson: (
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ) => BuiltPerson;
  pickStyleForZone: (zone: PersonZone, bx: number, bz: number, idx: number) => PersonStyle;
}

export function createPeopleGenerator(
  mats: MaterialLibrary,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): PeopleGenerator {
  // Watertight CCW outward shadow occluder templates matching all articulated parts & accessories
  const personHeadOccluder = createClosedPrismOccluderTemplate(0.092, 0.1, 0.22, 8);
  const clocheHatOccluder = createClosedPrismOccluderTemplate(0.165, 0.18, 0.085, 10);
  const topHatBrimOccluder = createClosedPrismOccluderTemplate(0.185, 0.185, 0.026, 10);
  const topHatCrownOccluder = createClosedPrismOccluderTemplate(0.122, 0.11, 0.19, 10);
  const fedoraBrimOccluder = createClosedPrismOccluderTemplate(0.185, 0.185, 0.024, 10);
  const fedoraCrownOccluder = createClosedPrismOccluderTemplate(0.108, 0.112, 0.12, 10);
  const strawBrimOccluder = createClosedPrismOccluderTemplate(0.245, 0.245, 0.024, 10);
  const strawCrownOccluder = createClosedPrismOccluderTemplate(0.11, 0.115, 0.11, 10);
  const beretOccluder = createClosedPrismOccluderTemplate(0.145, 0.125, 0.065, 10);

  const gownSkirtOccluder = createClosedPrismOccluderTemplate(0.145, 0.31, 1.03, 10);
  const midtownSkirtOccluder = createClosedPrismOccluderTemplate(0.138, 0.26, 0.68, 10);
  const countrySkirtOccluder = createClosedPrismOccluderTemplate(0.145, 0.29, 0.78, 10);
  const overcoatSkirtOccluder = createClosedPrismOccluderTemplate(0.175, 0.255, 0.64, 10);
  const gownBodiceOccluder = createClosedPrismOccluderTemplate(0.175, 0.145, 0.44, 8);
  const tuxTorsoOccluder = createClosedPrismOccluderTemplate(0.205, 0.165, 0.58, 8);
  const tuxWaistOccluder = createClosedPrismOccluderTemplate(0.165, 0.182, 0.24, 8);

  const upperArmF_Occ = createClosedPrismOccluderTemplate(0.042, 0.036, 0.27, 6);
  const forearmF_Occ = createClosedPrismOccluderTemplate(0.036, 0.028, 0.26, 6);
  const upperArmM_Occ = createClosedPrismOccluderTemplate(0.052, 0.044, 0.29, 6);
  const forearmM_Occ = createClosedPrismOccluderTemplate(0.044, 0.036, 0.28, 6);
  const legPrismOccluder = createClosedPrismOccluderTemplate(0.068, 0.056, 0.43, 6);
  const shinPrismOccluder = createClosedPrismOccluderTemplate(0.056, 0.042, 0.43, 6);
  const calfFOccluder = createClosedPrismOccluderTemplate(0.046, 0.034, 0.42, 6);
  const canePrismOccluder = createClosedPrismOccluderTemplate(0.02, 0.018, 0.88, 6);
  const staffPrismOccluder = createClosedPrismOccluderTemplate(0.022, 0.02, 1.32, 6);
  const basketOccluder = createClosedPrismOccluderTemplate(0.135, 0.105, 0.22, 8);

  // Shared sculpted anatomical & wardrobe geometries (constructed once, reused for baking)
  const headFemGeo = regGeo(createSculptedHeadGeo(true));
  const headMascGeo = regGeo(createSculptedHeadGeo(false));
  const earGeo = regGeo(createSculptedEarGeo());
  const neckFemGeo = regGeo(createAnatomicalNeckGeo(true));
  const neckMascGeo = regGeo(createAnatomicalNeckGeo(false));

  // Mannequin facial definition accents (delicate eyebrows, serene almond lashes/pupils, sculpted lips)
  const browGeo = regGeo(new THREE.BoxGeometry(0.026, 0.0042, 0.006));
  const lashGeo = regGeo(new THREE.BoxGeometry(0.021, 0.0045, 0.005));
  const irisGeo = regGeo(new THREE.SphereGeometry(0.0048, 6, 5));
  const lipUpperGeo = regGeo(new THREE.BoxGeometry(0.03, 0.0065, 0.008));
  const lipLowerGeo = regGeo(new THREE.BoxGeometry(0.026, 0.0065, 0.008));

  // Hairstyles
  const marcelBobGeo = regGeo(createMarcelBobHairGeo());
  const sweptHairGeo = regGeo(createSweptHairGeo());
  const bunGeo = regGeo(new THREE.SphereGeometry(0.048, 10, 8));
  bunGeo.scale(1.05, 0.92, 0.88);
  const mensHairGeo = regGeo(createMensHairGeo());

  // Sculpted feminine torsos & skirts
  const gownBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(1.01, 1.4, 0.114, 0.156, 0.155));
  const gownSkirtGeo = regGeo(createSculptedSkirtGeo(0.005, 1.04, 0.325, 0.195, 0.118, 10, 0.038, 0.78));
  const gownSashGeo = regGeo(new THREE.TorusGeometry(0.118, 0.017, 6, 16));
  gownSashGeo.rotateX(Math.PI / 2);
  gownSashGeo.scale(1.02, 1.0, 0.76);

  const midtownBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(0.99, 1.41, 0.122, 0.162, 0.168));
  const midtownSkirtGeo = regGeo(createSculptedSkirtGeo(0.35, 1.02, 0.255, 0.198, 0.124, 12, 0.032, 0.74));
  const countryBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(0.97, 1.41, 0.125, 0.164, 0.17));
  const countrySkirtGeo = regGeo(createSculptedSkirtGeo(0.24, 1.0, 0.295, 0.205, 0.128, 10, 0.04, 0.75));

  // Country waist apron (wraps cleanly proud of the front half of the country skirt!)
  const apronPanelCenterGeo = regGeo(new THREE.BoxGeometry(0.24, 0.6, 0.016));
  const apronPanelSideGeo = regGeo(new THREE.BoxGeometry(0.11, 0.58, 0.015));
  const apronWaistBandGeo = regGeo(new THREE.TorusGeometry(0.128, 0.014, 6, 16));
  apronWaistBandGeo.rotateX(Math.PI / 2);
  apronWaistBandGeo.scale(1.04, 1.0, 0.78);
  const apronBowLoopGeo = regGeo(new THREE.SphereGeometry(0.032, 8, 6));
  apronBowLoopGeo.scale(1.3, 0.7, 0.55);
  const apronTieTailGeo = regGeo(new THREE.BoxGeometry(0.036, 0.22, 0.01));

  // Sculpted masculine torsos (tuxedo jacket, lounge suit, overcoat, overalls/shirt)
  const mensJacketTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.82, 1.45, 0.192, 0.162, 0.208, false));
  const mensOvercoatTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.46, 1.46, 0.262, 0.178, 0.218, true));
  const mensShirtTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.88, 1.44, 0.166, 0.156, 0.194, false));
  const mensPelvisGeo = regGeo(new THREE.CylinderGeometry(0.162, 0.172, 0.2, 12));
  mensPelvisGeo.scale(1.06, 1.0, 0.74);

  // Tailoring details (lapels, collars, ties, buttons, belts, overall bib & straps)
  const lapelGeo = regGeo(new THREE.BoxGeometry(0.056, 0.29, 0.024));
  const collarWingGeo = regGeo(new THREE.BoxGeometry(0.062, 0.045, 0.022));
  const shirtBibGeo = regGeo(new THREE.BoxGeometry(0.118, 0.34, 0.026));
  const bowTieWingGeo = regGeo(new THREE.BoxGeometry(0.044, 0.026, 0.018));
  const bowTieKnotGeo = regGeo(new THREE.BoxGeometry(0.022, 0.022, 0.022));
  const neckTieKnotGeo = regGeo(new THREE.BoxGeometry(0.026, 0.028, 0.022));
  const neckTieBladeGeo = regGeo(new THREE.BoxGeometry(0.036, 0.28, 0.014));
  const pocketSquareGeo = regGeo(new THREE.BoxGeometry(0.048, 0.036, 0.014));
  const buttonGeo = regGeo(new THREE.CylinderGeometry(0.009, 0.009, 0.012, 8));
  buttonGeo.rotateX(Math.PI / 2);
  const beltGeo = regGeo(new THREE.TorusGeometry(0.168, 0.017, 6, 16));
  beltGeo.rotateX(Math.PI / 2);
  beltGeo.scale(1.02, 1.0, 0.75);
  const femBeltGeo = regGeo(new THREE.TorusGeometry(0.125, 0.015, 6, 16));
  femBeltGeo.rotateX(Math.PI / 2);
  femBeltGeo.scale(1.03, 1.0, 0.76);
  const beltBuckleGeo = regGeo(new THREE.BoxGeometry(0.044, 0.036, 0.018));
  const overallBibGeo = regGeo(new THREE.BoxGeometry(0.21, 0.27, 0.036));
  const overallStrapGeo = regGeo(new THREE.BoxGeometry(0.036, 0.32, 0.022));
  const vestFrontGeo = regGeo(new THREE.BoxGeometry(0.17, 0.38, 0.026));

  // Evening glamour accessories
  const furStoleMainGeo = regGeo(new THREE.TorusGeometry(0.172, 0.052, 8, 18, Math.PI * 1.48));
  const furStoleTailGeo = regGeo(new THREE.CylinderGeometry(0.044, 0.026, 0.28, 8));
  const pearlStrandGeo = regGeo(new THREE.TorusGeometry(0.088, 0.013, 6, 16));
  const pearlStrandLowerGeo = regGeo(new THREE.TorusGeometry(0.106, 0.011, 6, 16));
  const earringGeo = regGeo(new THREE.SphereGeometry(0.009, 6, 5));
  const hairPinGeo = regGeo(new THREE.BoxGeometry(0.068, 0.018, 0.02));

  // Articulated anatomical limbs & sculpted hands
  const shoulderCapFGeo = regGeo(new THREE.SphereGeometry(0.046, 10, 8));
  const elbowCapFGeo = regGeo(new THREE.SphereGeometry(0.033, 8, 6));
  const upperArmFGeo = regGeo(createTaperedLimbGeo(0.042, 0.038, 0.032, 0.265, 0.45, 10));
  const forearmFGeo = regGeo(createTaperedLimbGeo(0.034, 0.031, 0.022, 0.235, 0.32, 10));
  const puffSleeveGeo = regGeo(new THREE.SphereGeometry(0.066, 10, 8));
  puffSleeveGeo.scale(1.0, 1.28, 1.0);
  const gloveCuffGeo = regGeo(new THREE.TorusGeometry(0.036, 0.007, 6, 12));
  gloveCuffGeo.rotateX(Math.PI / 2);

  const shoulderCapMGeo = regGeo(new THREE.SphereGeometry(0.058, 10, 8));
  const elbowCapMGeo = regGeo(new THREE.SphereGeometry(0.044, 8, 6));
  const upperArmMGeo = regGeo(createTaperedLimbGeo(0.056, 0.049, 0.043, 0.285, 0.48, 10));
  const forearmMGeo = regGeo(createTaperedLimbGeo(0.045, 0.042, 0.034, 0.255, 0.38, 10));
  const bareForearmMGeo = regGeo(createTaperedLimbGeo(0.041, 0.038, 0.028, 0.255, 0.34, 10));
  const shirtCuffGeo = regGeo(new THREE.CylinderGeometry(0.036, 0.034, 0.032, 10));
  const rolledCuffGeo = regGeo(new THREE.TorusGeometry(0.044, 0.011, 6, 12));
  rolledCuffGeo.rotateX(Math.PI / 2);

  const handFLGeo = regGeo(createSculptedHandGeo(1, 0.92));
  const handFRGeo = regGeo(createSculptedHandGeo(-1, 0.92));
  const handMLGeo = regGeo(createSculptedHandGeo(1, 1.06));
  const handMRGeo = regGeo(createSculptedHandGeo(-1, 1.06));

  // Legs (feminine anatomical calf & masculine tailored trousers)
  const femThighGeo = regGeo(createTaperedLimbGeo(0.068, 0.056, 0.044, 0.42, 0.5, 10));
  const femKneeGeo = regGeo(new THREE.SphereGeometry(0.042, 8, 6));
  const femCalfGeo = regGeo(createTaperedLimbGeo(0.043, 0.048, 0.03, 0.4, 0.34, 10));

  const mensThighGeo = regGeo(createTaperedLimbGeo(0.078, 0.068, 0.058, 0.43, 0.5, 10));
  const mensKneeGeo = regGeo(new THREE.SphereGeometry(0.056, 8, 6));
  const mensShinGeo = regGeo(createTaperedLimbGeo(0.059, 0.054, 0.047, 0.42, 0.42, 10));
  const trouserCuffGeo = regGeo(new THREE.CylinderGeometry(0.051, 0.051, 0.038, 10));

  // Sculpted footwear
  const heelShoeGeo = regGeo(createShoeGeo('heel'));
  const pumpShoeGeo = regGeo(createShoeGeo('pump'));
  const oxfordShoeGeo = regGeo(createShoeGeo('oxford'));
  const workBootGeo = regGeo(createShoeGeo('boot'));

  // Period hats
  const clocheCrownGeo = regGeo(
    new THREE.SphereGeometry(0.114, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.58)
  );
  const clocheBrimGeo = regGeo(createSculptedHatBrimGeo(0.102, 0.162, 0.028, -0.015, 0.006));
  const clocheBandGeo = regGeo(new THREE.CylinderGeometry(0.113, 0.115, 0.026, 14));

  const topHatBrimGeo = regGeo(createSculptedHatBrimGeo(0.108, 0.178, -0.006, 0.022));
  const topHatCrownGeo = regGeo(new THREE.CylinderGeometry(0.118, 0.106, 0.185, 16));
  const topHatBandGeo = regGeo(new THREE.CylinderGeometry(0.109, 0.108, 0.036, 16));

  const homburgCrownGeo = regGeo(createPinchedHatCrownGeo(false));
  const homburgBrimGeo = regGeo(createSculptedHatBrimGeo(0.104, 0.168, -0.004, 0.024));

  const fedoraCrownGeo = regGeo(createPinchedHatCrownGeo(true));
  const fedoraBrimGeo = regGeo(createSculptedHatBrimGeo(0.104, 0.176, 0.024, 0.018));
  const fedoraBandGeo = regGeo(new THREE.CylinderGeometry(0.106, 0.108, 0.028, 16));
  fedoraBandGeo.scale(0.95, 1.0, 1.14);

  const flatCapCrownGeo = regGeo(new THREE.SphereGeometry(0.116, 12, 8));
  flatCapCrownGeo.scale(0.96, 0.44, 1.14);
  const flatCapPeakGeo = regGeo(new THREE.CylinderGeometry(0.085, 0.095, 0.014, 10, 1, false, -Math.PI * 0.45, Math.PI * 0.9));

  const beretGeo = regGeo(new THREE.SphereGeometry(0.132, 14, 8));
  beretGeo.scale(1.06, 0.36, 1.06);
  const dayHatBrimGeo = regGeo(createSculptedHatBrimGeo(0.102, 0.188, 0.02, 0.028, 0.008));

  const strawSunBrimGeo = regGeo(createSculptedHatBrimGeo(0.104, 0.255, 0.022, -0.012, 0.014));
  const strawFarmBrimGeo = regGeo(createSculptedHatBrimGeo(0.106, 0.238, 0.014, 0.028, 0.006));
  const strawCrownGeo = regGeo(new THREE.CylinderGeometry(0.094, 0.108, 0.105, 14));

  // Period hand-held & standing props
  const clutchBodyGeo = regGeo(new THREE.BoxGeometry(0.19, 0.095, 0.036));
  const clutchClaspGeo = regGeo(new THREE.BoxGeometry(0.044, 0.018, 0.042));
  const handbagBodyGeo = regGeo(new THREE.BoxGeometry(0.24, 0.18, 0.08));
  const handbagHandleGeo = regGeo(new THREE.TorusGeometry(0.068, 0.01, 6, 12, Math.PI));
  const briefcaseBodyGeo = regGeo(new THREE.BoxGeometry(0.085, 0.28, 0.38));
  const briefcaseHandleGeo = regGeo(new THREE.TorusGeometry(0.055, 0.011, 6, 10, Math.PI));
  briefcaseHandleGeo.rotateY(Math.PI / 2);
  const briefcaseClaspGeo = regGeo(new THREE.BoxGeometry(0.092, 0.032, 0.026));
  const newspaperGeo = regGeo(new THREE.BoxGeometry(0.032, 0.26, 0.19));
  const caneShaftGeo = regGeo(new THREE.CylinderGeometry(0.013, 0.01, 0.84, 8));
  const caneFerruleGeo = regGeo(new THREE.CylinderGeometry(0.012, 0.011, 0.08, 8));
  const caneCrookGeo = regGeo(new THREE.TorusGeometry(0.042, 0.0125, 6, 12, Math.PI));
  caneCrookGeo.rotateY(Math.PI / 2);
  const basketBodyGeo = regGeo(new THREE.CylinderGeometry(0.135, 0.095, 0.19, 12));
  const basketRimGeo = regGeo(new THREE.TorusGeometry(0.136, 0.014, 6, 14));
  basketRimGeo.rotateX(Math.PI / 2);
  const basketHandleGeo = regGeo(new THREE.TorusGeometry(0.128, 0.012, 6, 14, Math.PI));
  const staffShaftGeo = regGeo(new THREE.CylinderGeometry(0.018, 0.015, 1.32, 8));

  const cache = new Map<string, CachedPersonTemplate>();
  const _offsetMat = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _bbox = new THREE.Box3();

  /** Attaches sculpted head, ears, serene mannequin eyebrows/lashes/eyes/lips, and hair to headPivot. */
  function populateMannequinHead(
    headPivot: THREE.Group,
    feminine: boolean,
    hairStyle: 'marcel' | 'bun' | 'mens',
    hairMat: THREE.Material
  ): void {
    const headY = feminine ? 0.092 : 0.1;
    const head = new THREE.Mesh(feminine ? headFemGeo : headMascGeo, mats.porcelainSkin);
    head.position.y = headY;
    headPivot.add(head);

    // Sculpted ears
    const earX = feminine ? 0.08 : 0.087;
    for (const side of [-1, 1] as const) {
      const ear = new THREE.Mesh(earGeo, mats.porcelainSkin);
      ear.position.set(side * earX, headY - 0.004, -0.008);
      ear.rotation.set(-0.08, side * 0.25, side * -0.1);
      headPivot.add(ear);
    }

    // Mannequin facial definition calibrated to exact sculpted brow, orbital socket, and lip surface Z
    const eyeX = feminine ? 0.0275 : 0.0295;
    const browZ = feminine ? 0.0905 : 0.0992;
    const lashZ = feminine ? 0.0835 : 0.0902;
    const irisZ = feminine ? 0.0818 : 0.0885;
    const browY = headY + (feminine ? 0.0255 : 0.0268);
    const eyeY = headY + (feminine ? 0.0089 : 0.0094);
    for (const side of [-1, 1] as const) {
      // Gently arched eyebrow hugging the sculpted brow ridge
      const brow = new THREE.Mesh(browGeo, mats.mannequinBrow);
      brow.position.set(side * eyeX, browY, browZ);
      brow.rotation.set(-0.08, side * 0.24, side * -0.14);
      headPivot.add(brow);

      // Upper mannequin lash / eyelid arc inside orbital hollow
      const lash = new THREE.Mesh(lashGeo, mats.mannequinBrow);
      lash.position.set(side * eyeX, eyeY + 0.003, lashZ);
      lash.rotation.set(0.06, side * 0.24, side * -0.06);
      headPivot.add(lash);

      // Subtle serene dark iris bead recessed gently under upper lash
      const iris = new THREE.Mesh(irisGeo, mats.mannequinBrow);
      iris.position.set(side * eyeX, eyeY - 0.001, irisZ);
      headPivot.add(iris);
    }

    // Sculpted mannequin lips (warm dusty rose on women, subtle neutral bisque shadow on men)
    const upperLipZ = feminine ? 0.0942 : 0.0998;
    const lowerLipZ = feminine ? 0.0898 : 0.0952;
    const lipMat = feminine ? mats.mannequinLip : mats.mannequinBlush;
    const upperLip = new THREE.Mesh(lipUpperGeo, lipMat);
    upperLip.position.set(0, headY - (feminine ? 0.0388 : 0.041), upperLipZ);
    const lowerLip = new THREE.Mesh(lipLowerGeo, lipMat);
    lowerLip.position.set(0, headY - (feminine ? 0.0498 : 0.0525), lowerLipZ);
    headPivot.add(upperLip, lowerLip);

    // Sculpted hairstyle
    if (hairStyle === 'marcel') {
      const hair = new THREE.Mesh(marcelBobGeo, hairMat);
      hair.position.set(0, headY + 0.006, -0.01);
      headPivot.add(hair);
    } else if (hairStyle === 'bun') {
      const hair = new THREE.Mesh(sweptHairGeo, hairMat);
      hair.position.set(0, headY + 0.006, -0.008);
      const bun = new THREE.Mesh(bunGeo, hairMat);
      bun.position.set(0, headY - 0.018, -0.106);
      headPivot.add(hair, bun);
    } else {
      const hair = new THREE.Mesh(mensHairGeo, hairMat);
      hair.position.set(0, headY + 0.007, -0.008);
      headPivot.add(hair);
    }
  }

  /** Builds a cached baked mannequin template for `(style, pose, variantBucket)`. */
  function getOrBuildTemplate(
    style: PersonStyle,
    poseIdx: number,
    variantBucket: number
  ): CachedPersonTemplate {
    const poseNum = ((poseIdx % POSES.length) + POSES.length) % POSES.length;
    const vb = ((variantBucket % 4) + 4) % 4;
    const cacheKey = `${style}_${poseNum}_${vb}`;
    const existing = cache.get(cacheKey);
    if (existing) return existing;

    const pose = POSES[poseNum];
    const root = new THREE.Group();
    const bodyRoot = new THREE.Group();
    root.add(bodyRoot);

    const torsoPivot = new THREE.Group();
    const headPivot = new THREE.Group();
    const armLPivot = new THREE.Group();
    const forearmLPivot = new THREE.Group();
    const handLPivot = new THREE.Group();
    const armRPivot = new THREE.Group();
    const forearmRPivot = new THREE.Group();
    const handRPivot = new THREE.Group();

    const thighLPivot = new THREE.Group();
    const shinLPivot = new THREE.Group();
    const thighRPivot = new THREE.Group();
    const shinRPivot = new THREE.Group();

    const rawSpecs: PersonShadowSpec[] = [];
    const shoeMeshes: THREE.Mesh[] = [];

    const hairPaletteFem = [mats.hairDark, mats.hairBlonde, mats.hairChestnut, mats.hairDark];
    const hairPaletteMasc = [mats.hairDark, mats.hairChestnut, mats.hairDark, mats.hairBlonde];
    const hairMatFem = hairPaletteFem[vb];
    const hairMatMasc = hairPaletteMasc[vb];

    const isFeminine =
      style === 'gown' || style === 'midtown_woman' || style === 'country_woman';

    if (style === 'gown') {
      // ============================================================
      // DOWNTOWN EVENING LADY: Sculpted bias-cut satin gown, pearls,
      // fur stole, opera gloves, Marcel-wave bob, cloche hat & clutch
      // ============================================================
      const gownMats = [
        mats.gownEmerald,
        mats.gownGold,
        mats.gownSapphire,
        mats.velvetCrimson,
      ];
      const gownMat = gownMats[vb];
      const gloveMat = vb % 2 === 0 ? mats.silkIvory : mats.tuxedoWool;

      // Sculpted pleated evening skirt + fitted bodice + waist sash
      const skirt = new THREE.Mesh(gownSkirtGeo, gownMat);
      const bodice = new THREE.Mesh(gownBodiceGeo, gownMat);
      const sash = new THREE.Mesh(gownSashGeo, vb === 1 ? mats.velvetCrimson : mats.gownGold);
      sash.position.set(0, 1.03, 0);
      bodyRoot.add(skirt);
      torsoPivot.position.set(0, 1.02, 0);
      bodice.position.y = -1.02;
      sash.position.y = 0.01;
      torsoPivot.add(bodice, sash);
      bodyRoot.add(torsoPivot);

      // Pointed satin heels peeking cleanly at base of evening gown
      for (const side of [-1, 1] as const) {
        const heel = new THREE.Mesh(heelShoeGeo, gownMat);
        heel.position.set(side * 0.085, 0, side > 0 ? 0.06 : -0.02);
        heel.rotation.y = side * 0.1;
        bodyRoot.add(heel);
        shoeMeshes.push(heel);
      }

      // Draped fox-fur stole + draped front fur tail
      const stole = new THREE.Mesh(furStoleMainGeo, mats.furStole);
      stole.position.set(0, 0.34, -0.01);
      stole.rotation.set(Math.PI / 2 - 0.16, 0, Math.PI * 0.26);
      const stoleTail = new THREE.Mesh(furStoleTailGeo, mats.furStole);
      stoleTail.position.set(0.14, 0.22, 0.11);
      stoleTail.rotation.set(0.18, 0, -0.14);
      torsoPivot.add(stole, stoleTail);

      // Double-strand pearl necklace
      const pearls1 = new THREE.Mesh(pearlStrandGeo, mats.silkIvory);
      pearls1.position.set(0, 0.385, 0.012);
      pearls1.rotation.set(Math.PI / 2 + 0.14, 0, 0);
      const pearls2 = new THREE.Mesh(pearlStrandLowerGeo, mats.silkIvory);
      pearls2.position.set(0, 0.355, 0.022);
      pearls2.rotation.set(Math.PI / 2 + 0.26, 0, 0);
      torsoPivot.add(pearls1, pearls2);

      // Sculpted neck & mannequin head
      const neck = new THREE.Mesh(neckFemGeo, mats.porcelainSkin);
      neck.position.set(0, 0.43, 0);
      torsoPivot.add(neck);

      headPivot.position.set(0, 0.49, 0);
      populateMannequinHead(headPivot, true, 'marcel', hairMatFem);

      // Pearl drop earrings
      for (const side of [-1, 1] as const) {
        const drop = new THREE.Mesh(earringGeo, mats.silkIvory);
        drop.position.set(side * 0.084, 0.068, -0.005);
        headPivot.add(drop);
      }

      if (vb % 2 === 0) {
        const hatG = new THREE.Group();
        const crown = new THREE.Mesh(clocheCrownGeo, gownMat);
        const brim = new THREE.Mesh(clocheBrimGeo, gownMat);
        brim.position.y = 0.016;
        const band = new THREE.Mesh(clocheBandGeo, mats.silkIvory);
        band.position.y = 0.026;
        const brooch = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
        brooch.scale.setScalar(0.65);
        brooch.position.set(0.11, 0.028, 0.03);
        brooch.rotation.y = 1.25;
        hatG.add(crown, brim, band, brooch);
        hatG.position.set(0.008, 0.112, -0.008);
        hatG.rotation.set(-0.14, 0, 0.18);
        headPivot.add(hatG);
        rawSpecs.push({
          parent: hatG,
          template: clocheHatOccluder,
          offset: new THREE.Vector3(0, 0.03, 0),
        });
      } else {
        const pin = new THREE.Mesh(hairPinGeo, mats.agedBrass);
        pin.position.set(0.088, 0.135, 0.022);
        pin.rotation.set(0.1, 0.4, -0.35);
        headPivot.add(pin);
      }
      torsoPivot.add(headPivot);

      // Articulated bare upper arms + elbow joint + opera-gloved forearms + sculpted hands
      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.175, 0.35, 0);
        const cap = new THREE.Mesh(shoulderCapFGeo, mats.porcelainSkin);
        const upper = new THREE.Mesh(upperArmFGeo, mats.porcelainSkin);
        const cuff = new THREE.Mesh(gloveCuffGeo, gloveMat);
        cuff.position.y = -0.23;
        aPivot.add(cap, upper, cuff);

        fPivot.position.set(0, -0.265, 0);
        const elbow = new THREE.Mesh(elbowCapFGeo, gloveMat);
        const fore = new THREE.Mesh(forearmFGeo, gloveMat);
        fPivot.add(elbow, fore);

        hPivot.position.set(0, -0.235, 0);
        const hand = new THREE.Mesh(side === 1 ? handFLGeo : handFRGeo, gloveMat);
        hPivot.add(hand);

        // Hold Art Deco evening clutch neatly in her right hand!
        if (side === -1) {
          const clutch = new THREE.Mesh(
            clutchBodyGeo,
            vb % 2 === 0 ? mats.gownGold : mats.agedBrass
          );
          clutch.position.set(-0.02, -0.085, 0.03);
          clutch.rotation.set(0.18, 0.32, 0.12);
          const clasp = new THREE.Mesh(clutchClaspGeo, mats.silkIvory);
          clasp.position.set(-0.02, -0.038, 0.03);
          clasp.rotation.copy(clutch.rotation);
          hPivot.add(clutch, clasp);
        }

        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);

        rawSpecs.push(
          { parent: aPivot, template: upperArmF_Occ, offset: new THREE.Vector3(0, -0.135, 0) },
          { parent: fPivot, template: forearmF_Occ, offset: new THREE.Vector3(0, -0.13, 0) }
        );
      }

      rawSpecs.push(
        { parent: bodyRoot, template: gownSkirtOccluder, offset: new THREE.Vector3(0, 0.52, 0) },
        { parent: torsoPivot, template: gownBodiceOccluder, offset: new THREE.Vector3(0, 0.21, 0) },
        { parent: headPivot, template: personHeadOccluder, offset: new THREE.Vector3(0, 0.095, 0) }
      );
    } else if (style === 'midtown_woman' || style === 'country_woman') {
      // ============================================================
      // MIDTOWN WOMAN: Tailored 1930s pleated skirt-suit / day dress,
      // belted waist, sculpted calves & T-strap pumps, beret/day hat, leather handbag
      // COUNTRY WOMAN: Cotton prairie/calico house dress, white linen waist apron
      // with tied back bow, puffed sleeves, sculpted ankles & boots, straw sun hat, wicker basket
      // ============================================================
      const isMidtown = style === 'midtown_woman';
      const midtownDressMats = [
        mats.midtownClaret,
        mats.midtownSage,
        mats.midtownNavy,
        mats.midtownCamel,
      ];
      const countryDressMats = [
        mats.countryChambray,
        mats.countryCalico,
        mats.midtownClaret,
        mats.midtownSage,
      ];
      const dressMat = isMidtown ? midtownDressMats[vb] : countryDressMats[vb];
      const blouseMat = isMidtown
        ? vb % 2 === 0
          ? dressMat
          : mats.silkIvory
        : vb % 2 === 0
          ? dressMat
          : mats.countryApron;
      const shoeMat = isMidtown
        ? vb % 2 === 0
          ? mats.leatherBlack
          : mats.leatherBrown
        : mats.leatherBrown;

      // Articulated legs showing sculpted ankles & period shoes cleanly beneath mid-calf skirt!
      for (const [side, tPivot, sPivot] of [
        [1, thighLPivot, shinLPivot],
        [-1, thighRPivot, shinRPivot],
      ] as const) {
        tPivot.position.set(side * 0.088, 0.87, 0);
        const thigh = new THREE.Mesh(femThighGeo, mats.porcelainSkin);
        sPivot.position.set(0, -0.42, 0);
        const knee = new THREE.Mesh(femKneeGeo, mats.porcelainSkin);
        const calf = new THREE.Mesh(femCalfGeo, mats.porcelainSkin);
        const shoe = new THREE.Mesh(isMidtown ? pumpShoeGeo : workBootGeo, shoeMat);
        shoe.position.set(0, -0.42, 0);
        sPivot.add(knee, calf, shoe);
        tPivot.add(thigh, sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);

        rawSpecs.push(
          { parent: sPivot, template: calfFOccluder, offset: new THREE.Vector3(0, -0.21, 0) },
          {
            parent: sPivot,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.39, 0.045),
            scale: new THREE.Vector3(0.085, 0.068, 0.2),
          }
        );
      }

      // Sculpted mid-calf pleated skirt
      const skirt = new THREE.Mesh(isMidtown ? midtownSkirtGeo : countrySkirtGeo, dressMat);
      bodyRoot.add(skirt);

      // Torso pivot at waist (y = 1.0)
      torsoPivot.position.set(0, 1.0, 0);
      const bodice = new THREE.Mesh(isMidtown ? midtownBodiceGeo : countryBodiceGeo, blouseMat);
      bodice.position.y = -1.0;
      torsoPivot.add(bodice);

      // Crisp collar + front button placket
      for (const side of [-1, 1] as const) {
        const collar = new THREE.Mesh(collarWingGeo, isMidtown ? mats.silkIvory : mats.countryApron);
        collar.position.set(side * 0.048, 0.395, 0.068);
        collar.rotation.set(0.32, side * 0.42, side * -0.32);
        torsoPivot.add(collar);
      }
      for (let bi = 0; bi < 3; bi++) {
        const btn = new THREE.Mesh(buttonGeo, isMidtown ? mats.agedBrass : mats.silkIvory);
        btn.position.set(0, 0.31 - bi * 0.085, 0.138 - bi * 0.012);
        torsoPivot.add(btn);
      }

      if (isMidtown) {
        // Belted waist with brass buckle + notched jacket lapels when matching suit
        const belt = new THREE.Mesh(femBeltGeo, shoeMat);
        belt.position.set(0, 0.018, 0);
        const buckle = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
        buckle.position.set(0, 0.018, 0.105);
        torsoPivot.add(belt, buckle);

        if (vb % 2 === 0) {
          for (const side of [-1, 1] as const) {
            const lapel = new THREE.Mesh(lapelGeo, dressMat);
            lapel.scale.set(0.82, 0.78, 0.85);
            lapel.position.set(side * 0.056, 0.24, 0.12);
            lapel.rotation.set(0.08, side * 0.22, side * -0.2);
            torsoPivot.add(lapel);
          }
        }
      } else {
        // Country crisp white linen waist apron (proud of skirt front) + waistband + back bow & tails!
        const apronCenter = new THREE.Mesh(apronPanelCenterGeo, mats.countryApron);
        apronCenter.position.set(0, 0.67, 0.182);
        apronCenter.rotation.x = -0.17;
        const apronL = new THREE.Mesh(apronPanelSideGeo, mats.countryApron);
        apronL.position.set(0.145, 0.67, 0.138);
        apronL.rotation.set(-0.14, 0.56, -0.08);
        const apronR = new THREE.Mesh(apronPanelSideGeo, mats.countryApron);
        apronR.position.set(-0.145, 0.67, 0.138);
        apronR.rotation.set(-0.14, -0.56, 0.08);
        bodyRoot.add(apronCenter, apronL, apronR);

        const waistBand = new THREE.Mesh(apronWaistBandGeo, mats.countryApron);
        waistBand.position.set(0, 0.012, 0);
        const bowL = new THREE.Mesh(apronBowLoopGeo, mats.countryApron);
        bowL.position.set(0.036, 0.005, -0.118);
        bowL.rotation.y = 0.25;
        const bowR = new THREE.Mesh(apronBowLoopGeo, mats.countryApron);
        bowR.position.set(-0.036, 0.005, -0.118);
        bowR.rotation.y = -0.25;
        const tailL = new THREE.Mesh(apronTieTailGeo, mats.countryApron);
        tailL.position.set(0.025, -0.105, -0.128);
        tailL.rotation.set(0.15, 0, 0.12);
        const tailR = new THREE.Mesh(apronTieTailGeo, mats.countryApron);
        tailR.position.set(-0.025, -0.105, -0.128);
        tailR.rotation.set(0.15, 0, -0.12);
        torsoPivot.add(waistBand, bowL, bowR, tailL, tailR);
      }

      // Neck & sculpted mannequin head
      const neck = new THREE.Mesh(neckFemGeo, mats.porcelainSkin);
      neck.position.set(0, 0.435, 0);
      torsoPivot.add(neck);

      headPivot.position.set(0, 0.495, 0);
      populateMannequinHead(
        headPivot,
        true,
        isMidtown ? (vb % 3 === 0 ? 'bun' : 'marcel') : 'bun',
        hairMatFem
      );

      // Zone-authentic hats
      if (isMidtown) {
        if (vb % 2 === 0) {
          // Tilted 1930s wool beret
          const beret = new THREE.Mesh(beretGeo, dressMat);
          beret.position.set(0.018, 0.175, -0.012);
          beret.rotation.set(-0.14, 0, -0.28);
          headPivot.add(beret);
          rawSpecs.push({
            parent: headPivot,
            template: beretOccluder,
            offset: new THREE.Vector3(0.018, 0.175, -0.012),
            rot: new THREE.Euler(-0.14, 0, -0.28),
          });
        } else {
          // Brimmed 1930s felt day hat with grosgrain ribbon
          const hatG = new THREE.Group();
          const crown = new THREE.Mesh(clocheCrownGeo, dressMat);
          const brim = new THREE.Mesh(dayHatBrimGeo, dressMat);
          brim.position.y = 0.014;
          const band = new THREE.Mesh(clocheBandGeo, mats.leatherBlack);
          band.position.y = 0.026;
          hatG.add(crown, brim, band);
          hatG.position.set(0.008, 0.12, -0.008);
          hatG.rotation.set(-0.1, 0, 0.16);
          headPivot.add(hatG);
          rawSpecs.push({
            parent: hatG,
            template: clocheHatOccluder,
            offset: new THREE.Vector3(0, 0.03, 0),
          });
        }
      } else if (vb !== 3) {
        // Country wide-brimmed woven straw sun hat with cloth ribbon
        const hatG = new THREE.Group();
        const brim = new THREE.Mesh(strawSunBrimGeo, mats.countryStraw);
        const crown = new THREE.Mesh(strawCrownGeo, mats.countryStraw);
        crown.position.y = 0.052;
        const ribbon = new THREE.Mesh(clocheBandGeo, dressMat);
        ribbon.scale.set(0.96, 0.82, 0.96);
        ribbon.position.y = 0.02;
        hatG.add(brim, crown, ribbon);
        hatG.position.set(0, 0.135, -0.012);
        hatG.rotation.set(-0.14, 0, 0.06);
        headPivot.add(hatG);
        rawSpecs.push(
          { parent: hatG, template: strawBrimOccluder, offset: new THREE.Vector3(0, 0.0, 0) },
          { parent: hatG, template: strawCrownOccluder, offset: new THREE.Vector3(0, 0.052, 0) }
        );
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      // Articulated sleeves + bare mannequin forearms/hands + zone hand props
      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.18, 0.365, 0);
        if (!isMidtown) {
          // Soft puffed country blouse shoulder sleeve
          const puff = new THREE.Mesh(puffSleeveGeo, blouseMat);
          puff.position.y = -0.045;
          aPivot.add(puff);
        } else {
          const cap = new THREE.Mesh(shoulderCapFGeo, blouseMat);
          aPivot.add(cap);
        }
        const upper = new THREE.Mesh(upperArmFGeo, blouseMat);
        aPivot.add(upper);

        fPivot.position.set(0, -0.265, 0);
        const foreMat = isMidtown ? blouseMat : mats.porcelainSkin;
        const elbow = new THREE.Mesh(elbowCapFGeo, foreMat);
        const fore = new THREE.Mesh(forearmFGeo, foreMat);
        fPivot.add(elbow, fore);
        if (!isMidtown) {
          const cuff = new THREE.Mesh(gloveCuffGeo, blouseMat);
          cuff.position.y = -0.025;
          fPivot.add(cuff);
        }

        hPivot.position.set(0, -0.235, 0);
        const hand = new THREE.Mesh(side === 1 ? handFLGeo : handFRGeo, mats.porcelainSkin);
        hPivot.add(hand);

        // Structured leather handbag (Midtown) or woven wicker basket (Country) in right hand
        if (side === -1) {
          if (isMidtown) {
            const bagG = new THREE.Group();
            const body = new THREE.Mesh(handbagBodyGeo, shoeMat);
            body.position.y = -0.145;
            const handle = new THREE.Mesh(handbagHandleGeo, shoeMat);
            handle.position.y = -0.06;
            const clasp = new THREE.Mesh(clutchClaspGeo, mats.agedBrass);
            clasp.position.set(0, -0.06, 0.036);
            bagG.add(body, handle, clasp);
            bagG.position.set(-0.02, -0.04, 0.02);
            bagG.rotation.y = Math.PI * 0.5;
            hPivot.add(bagG);
            rawSpecs.push({
              parent: bagG,
              template: UNIT_BOX_OCCLUDER,
              offset: new THREE.Vector3(0, -0.145, 0),
              scale: new THREE.Vector3(0.24, 0.18, 0.08),
            });
          } else if (vb % 2 === 0) {
            const baskG = new THREE.Group();
            const bBody = new THREE.Mesh(basketBodyGeo, mats.countryStraw);
            bBody.position.y = -0.21;
            const bRim = new THREE.Mesh(basketRimGeo, mats.mahoganyWood);
            bRim.position.y = -0.115;
            const bHandle = new THREE.Mesh(basketHandleGeo, mats.countryStraw);
            bHandle.position.y = -0.115;
            baskG.add(bBody, bRim, bHandle);
            baskG.position.set(-0.03, -0.02, 0.02);
            hPivot.add(baskG);
            rawSpecs.push({
              parent: baskG,
              template: basketOccluder,
              offset: new THREE.Vector3(0, -0.21, 0),
            });
          }
        }

        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);

        rawSpecs.push(
          { parent: aPivot, template: upperArmF_Occ, offset: new THREE.Vector3(0, -0.135, 0) },
          { parent: fPivot, template: forearmF_Occ, offset: new THREE.Vector3(0, -0.13, 0) }
        );
      }

      rawSpecs.push(
        {
          parent: bodyRoot,
          template: isMidtown ? midtownSkirtOccluder : countrySkirtOccluder,
          offset: new THREE.Vector3(0, isMidtown ? 0.68 : 0.62, 0),
        },
        { parent: torsoPivot, template: gownBodiceOccluder, offset: new THREE.Vector3(0, 0.21, 0) },
        { parent: headPivot, template: personHeadOccluder, offset: new THREE.Vector3(0, 0.095, 0) }
      );
    } else {
      // ============================================================
      // MASCULINE ARCHETYPES:
      // 1. 'tuxedo'      (Downtown formal: peak lapels, bow tie, silk top hat / homburg, cane)
      // 2. 'midtown_man' (Midtown commuter: wool suit or belted trench coat, long tie, fedora/cap, briefcase)
      // 3. 'country_man' (Country farmer/villager: denim bib overalls or work vest, rolled sleeves, boots, straw hat)
      // ============================================================
      const isTux = style === 'tuxedo';
      const isMidtown = style === 'midtown_man';
      const isCountry = style === 'country_man';
      const isOvercoat = isMidtown && vb % 2 === 1;
      const isOveralls = isCountry && vb % 2 === 0;

      const midtownSuitMats = [mats.midtownTweed, mats.midtownCamel, mats.midtownNavy, mats.midtownTweed];
      const countryShirtMats = [mats.countryFlannel, mats.countryChambray, mats.countryApron, mats.countryFlannel];

      const jacketMat = isTux
        ? vb % 2 === 0
          ? mats.tuxedoWool
          : mats.carSedanDark
        : isMidtown
          ? midtownSuitMats[vb]
          : countryShirtMats[vb];

      const trouserMat = isTux
        ? jacketMat
        : isMidtown
          ? vb === 1
            ? mats.midtownTweed
            : jacketMat
          : isOveralls
            ? mats.countryDenim
            : mats.midtownTweed;

      const shoeMat = isTux
        ? mats.leatherBlack
        : isMidtown
          ? vb % 2 === 0
            ? mats.leatherBlack
            : mats.leatherBrown
          : mats.leatherBrown;

      // Articulated legs (thigh -> knee -> shin -> trouser cuff -> sculpted shoe/boot)
      for (const [side, tPivot, sPivot] of [
        [1, thighLPivot, shinLPivot],
        [-1, thighRPivot, shinRPivot],
      ] as const) {
        tPivot.position.set(side * 0.1, 0.89, 0);
        const thigh = new THREE.Mesh(mensThighGeo, trouserMat);
        sPivot.position.set(0, -0.43, 0);
        const knee = new THREE.Mesh(mensKneeGeo, trouserMat);
        const shin = new THREE.Mesh(mensShinGeo, trouserMat);
        const cuff = new THREE.Mesh(trouserCuffGeo, trouserMat);
        cuff.position.y = -0.37;
        const shoe = new THREE.Mesh(isCountry ? workBootGeo : oxfordShoeGeo, shoeMat);
        shoe.position.set(0, -0.44, 0);
        sPivot.add(knee, shin, cuff, shoe);
        tPivot.add(thigh, sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);

        rawSpecs.push(
          { parent: tPivot, template: legPrismOccluder, offset: new THREE.Vector3(0, -0.215, 0) },
          { parent: sPivot, template: shinPrismOccluder, offset: new THREE.Vector3(0, -0.215, 0) },
          {
            parent: sPivot,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.405, 0.055),
            scale: new THREE.Vector3(0.095, 0.068, 0.23),
          }
        );
      }

      // Pelvis block & sculpted torso
      const pelvis = new THREE.Mesh(mensPelvisGeo, trouserMat);
      pelvis.position.y = 0.91;
      bodyRoot.add(pelvis);

      torsoPivot.position.set(0, 0.96, 0);
      const torsoGeo = isOvercoat
        ? mensOvercoatTorsoGeo
        : isCountry
          ? mensShirtTorsoGeo
          : mensJacketTorsoGeo;
      const torso = new THREE.Mesh(torsoGeo, jacketMat);
      torso.position.y = -0.96;
      torsoPivot.add(torso);

      // Shirt front, collars, lapels, ties, overalls or vest tailoring
      if (isTux) {
        const shirtBib = new THREE.Mesh(shirtBibGeo, mats.silkIvory);
        shirtBib.position.set(0, 0.31, 0.128);
        torsoPivot.add(shirtBib);

        // Peak satin lapels framing the tuxedo shirt bib
        for (const side of [-1, 1] as const) {
          const lapel = new THREE.Mesh(lapelGeo, mats.tuxedoWool);
          lapel.position.set(side * 0.072, 0.31, 0.136);
          lapel.rotation.set(0.05, side * 0.24, side * -0.22);
          torsoPivot.add(lapel);
        }

        // Sculpted 3-part winged bow tie
        const bowMat = vb % 2 === 0 ? mats.silkIvory : mats.velvetCrimson;
        const bowKnot = new THREE.Mesh(bowTieKnotGeo, bowMat);
        bowKnot.position.set(0, 0.455, 0.146);
        const bowL = new THREE.Mesh(bowTieWingGeo, bowMat);
        bowL.position.set(0.03, 0.455, 0.142);
        bowL.rotation.set(0, 0.2, 0.12);
        const bowR = new THREE.Mesh(bowTieWingGeo, bowMat);
        bowR.position.set(-0.03, 0.455, 0.142);
        bowR.rotation.set(0, -0.2, -0.12);
        torsoPivot.add(bowKnot, bowL, bowR);

        // Folded white silk pocket square + jacket buttons
        const pocketSq = new THREE.Mesh(pocketSquareGeo, mats.silkIvory);
        pocketSq.position.set(0.115, 0.33, 0.134);
        pocketSq.rotation.set(0, 0.3, 0.08);
        torsoPivot.add(pocketSq);
        for (let bi = 0; bi < 2; bi++) {
          const btn = new THREE.Mesh(buttonGeo, mats.agedBrass);
          btn.position.set(0, 0.11 - bi * 0.08, 0.126);
          torsoPivot.add(btn);
        }
      } else if (isMidtown) {
        // Collared dress shirt + long knotted necktie + notched lapels + belt/buttons
        const shirtBib = new THREE.Mesh(shirtBibGeo, mats.silkIvory);
        shirtBib.scale.set(0.92, 0.94, 0.9);
        shirtBib.position.set(0, 0.32, 0.128);
        const tieMat = vb % 2 === 0 ? mats.midtownClaret : mats.midtownNavy;
        const tieKnot = new THREE.Mesh(neckTieKnotGeo, tieMat);
        tieKnot.position.set(0, 0.445, 0.145);
        const tieBlade = new THREE.Mesh(neckTieBladeGeo, tieMat);
        tieBlade.position.set(0, 0.295, 0.142);
        torsoPivot.add(shirtBib, tieKnot, tieBlade);

        for (const side of [-1, 1] as const) {
          const lapel = new THREE.Mesh(lapelGeo, jacketMat);
          lapel.scale.set(isOvercoat ? 1.15 : 0.95, isOvercoat ? 1.05 : 0.92, 1.0);
          lapel.position.set(side * 0.075, 0.31, 0.138);
          lapel.rotation.set(0.05, side * 0.22, side * -0.2);
          torsoPivot.add(lapel);
        }

        // Belted waist on trench overcoat or brass-buckled leather belt on suit
        const belt = new THREE.Mesh(beltGeo, isOvercoat ? jacketMat : shoeMat);
        belt.scale.set(isOvercoat ? 1.1 : 1.0, 1.0, isOvercoat ? 0.8 : 0.74);
        belt.position.set(0, 0.045, 0);
        const buckle = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
        buckle.position.set(0, 0.045, isOvercoat ? 0.142 : 0.132);
        torsoPivot.add(belt, buckle);

        if (isOvercoat) {
          // Double-breasted trench coat buttons
          for (const side of [-1, 1] as const) {
            for (let bi = 0; bi < 3; bi++) {
              const btn = new THREE.Mesh(buttonGeo, mats.leatherBrown);
              btn.position.set(side * 0.055, 0.18 - bi * 0.11, 0.144);
              torsoPivot.add(btn);
            }
          }
        } else {
          const pocketSq = new THREE.Mesh(pocketSquareGeo, mats.silkIvory);
          pocketSq.position.set(0.115, 0.33, 0.134);
          pocketSq.rotation.set(0, 0.3, 0.08);
          torsoPivot.add(pocketSq);
        }
      } else {
        // Country farmer/villager: shirt collar + either Indigo Denim Bib Overalls or Work Vest!
        for (const side of [-1, 1] as const) {
          const collar = new THREE.Mesh(collarWingGeo, jacketMat);
          collar.position.set(side * 0.056, 0.445, 0.078);
          collar.rotation.set(0.32, side * 0.45, side * -0.28);
          torsoPivot.add(collar);
        }
        if (isOveralls) {
          const bib = new THREE.Mesh(overallBibGeo, mats.countryDenim);
          bib.position.set(0, 0.22, 0.125);
          torsoPivot.add(bib);
          const waistBand = new THREE.Mesh(beltGeo, mats.countryDenim);
          waistBand.position.set(0, 0.04, 0);
          torsoPivot.add(waistBand);
          for (const side of [-1, 1] as const) {
            // Front & back shoulder straps + brass bib rivets
            const strapF = new THREE.Mesh(overallStrapGeo, mats.countryDenim);
            strapF.position.set(side * 0.082, 0.34, 0.102);
            strapF.rotation.x = -0.22;
            const strapB = new THREE.Mesh(overallStrapGeo, mats.countryDenim);
            strapB.position.set(side * 0.075, 0.28, -0.108);
            strapB.rotation.x = 0.16;
            const rivet = new THREE.Mesh(buttonGeo, mats.agedBrass);
            rivet.position.set(side * 0.082, 0.32, 0.144);
            torsoPivot.add(strapF, strapB, rivet);
          }
        } else {
          // Buttoned wool work vest + leather belt
          const vestMat = vb === 1 ? mats.midtownTweed : mats.leatherBrown;
          const vest = new THREE.Mesh(vestFrontGeo, vestMat);
          vest.position.set(0, 0.22, 0.125);
          const belt = new THREE.Mesh(beltGeo, mats.leatherBrown);
          belt.position.set(0, 0.035, 0);
          const buckle = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
          buckle.position.set(0, 0.035, 0.13);
          torsoPivot.add(vest, belt, buckle);
          for (let bi = 0; bi < 3; bi++) {
            const btn = new THREE.Mesh(buttonGeo, mats.agedBrass);
            btn.position.set(0, 0.32 - bi * 0.095, 0.14);
            torsoPivot.add(btn);
          }
        }
      }

      // Neck & sculpted masculine mannequin head
      const neck = new THREE.Mesh(neckMascGeo, mats.porcelainSkin);
      neck.position.set(0, 0.51, 0);
      torsoPivot.add(neck);

      headPivot.position.set(0, 0.57, 0);
      populateMannequinHead(headPivot, false, 'mens', hairMatMasc);

      // Zone-authentic men's headwear
      if (isTux) {
        if (vb % 2 === 0) {
          // Silk Top Hat with satin band
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(topHatBrimGeo, mats.tuxedoWool);
          const crown = new THREE.Mesh(topHatCrownGeo, mats.tuxedoWool);
          crown.position.y = 0.095;
          const band = new THREE.Mesh(topHatBandGeo, mats.velvetCrimson);
          band.position.y = 0.025;
          hatG.add(brim, crown, band);
          hatG.position.set(0, 0.175, -0.008);
          hatG.rotation.set(-0.04, 0, 0.05);
          headPivot.add(hatG);
          rawSpecs.push(
            { parent: hatG, template: topHatBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
            { parent: hatG, template: topHatCrownOccluder, offset: new THREE.Vector3(0, 0.095, 0) }
          );
        } else {
          // 1930s Formal Homburg hat
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(homburgBrimGeo, mats.tuxedoWool);
          const crown = new THREE.Mesh(homburgCrownGeo, mats.tuxedoWool);
          const band = new THREE.Mesh(fedoraBandGeo, mats.silkIvory);
          band.position.y = 0.018;
          hatG.add(brim, crown, band);
          hatG.position.set(0, 0.17, -0.006);
          hatG.rotation.set(-0.05, 0, 0.05);
          headPivot.add(hatG);
          rawSpecs.push(
            { parent: hatG, template: fedoraBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
            { parent: hatG, template: fedoraCrownOccluder, offset: new THREE.Vector3(0, 0.06, 0) }
          );
        }
      } else if (isMidtown) {
        if (vb !== 2) {
          // Iconic 1930s Pinched-Crown Fedora
          const hatMat = vb === 1 ? mats.midtownTweed : jacketMat;
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(fedoraBrimGeo, hatMat);
          const crown = new THREE.Mesh(fedoraCrownGeo, hatMat);
          const band = new THREE.Mesh(fedoraBandGeo, mats.leatherBlack);
          band.position.y = 0.018;
          hatG.add(brim, crown, band);
          hatG.position.set(0, 0.168, -0.005);
          hatG.rotation.set(-0.06, 0, 0.07);
          headPivot.add(hatG);
          rawSpecs.push(
            { parent: hatG, template: fedoraBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
            { parent: hatG, template: fedoraCrownOccluder, offset: new THREE.Vector3(0, 0.06, 0) }
          );
        } else {
          // 1930s Woolen Newsboy Flat Cap
          const capG = new THREE.Group();
          const crown = new THREE.Mesh(flatCapCrownGeo, mats.midtownTweed);
          const peak = new THREE.Mesh(flatCapPeakGeo, mats.midtownTweed);
          peak.position.set(0, -0.016, 0.088);
          peak.rotation.x = 0.18;
          capG.add(crown, peak);
          capG.position.set(0, 0.195, -0.008);
          capG.rotation.set(-0.04, 0, 0.06);
          headPivot.add(capG);
          rawSpecs.push({
            parent: capG,
            template: beretOccluder,
            offset: new THREE.Vector3(0, 0, 0.01),
          });
        }
      } else {
        // Country headwear: wide-brimmed straw farm hat or weathered cloth cap
        if (vb !== 3) {
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(strawFarmBrimGeo, mats.countryStraw);
          const crown = new THREE.Mesh(strawCrownGeo, mats.countryStraw);
          crown.position.y = 0.052;
          const band = new THREE.Mesh(fedoraBandGeo, mats.leatherBrown);
          band.position.y = 0.018;
          hatG.add(brim, crown, band);
          hatG.position.set(0, 0.168, -0.008);
          hatG.rotation.set(-0.08, 0, 0.05);
          headPivot.add(hatG);
          rawSpecs.push(
            { parent: hatG, template: strawBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
            { parent: hatG, template: strawCrownOccluder, offset: new THREE.Vector3(0, 0.055, 0) }
          );
        } else {
          const capG = new THREE.Group();
          const crown = new THREE.Mesh(flatCapCrownGeo, mats.countryDenim);
          const peak = new THREE.Mesh(flatCapPeakGeo, mats.countryDenim);
          peak.position.set(0, -0.016, 0.088);
          peak.rotation.x = 0.18;
          capG.add(crown, peak);
          capG.position.set(0, 0.195, -0.008);
          capG.rotation.set(-0.04, 0, 0.06);
          headPivot.add(capG);
          rawSpecs.push({
            parent: capG,
            template: beretOccluder,
            offset: new THREE.Vector3(0, 0, 0.01),
          });
        }
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      // Articulated arms (shoulder cap -> upper sleeve -> elbow -> forearm sleeve/rolled bare arm -> sculpted hand)
      const rolledSleeves = isCountry;
      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.22, 0.425, 0);
        const cap = new THREE.Mesh(shoulderCapMGeo, jacketMat);
        const upper = new THREE.Mesh(upperArmMGeo, jacketMat);
        aPivot.add(cap, upper);

        fPivot.position.set(0, -0.285, 0);
        if (rolledSleeves) {
          const roll = new THREE.Mesh(rolledCuffGeo, jacketMat);
          roll.position.y = -0.015;
          const elbow = new THREE.Mesh(elbowCapMGeo, mats.porcelainSkin);
          elbow.scale.setScalar(0.88);
          const fore = new THREE.Mesh(bareForearmMGeo, mats.porcelainSkin);
          fPivot.add(roll, elbow, fore);
        } else {
          const elbow = new THREE.Mesh(elbowCapMGeo, jacketMat);
          const fore = new THREE.Mesh(forearmMGeo, jacketMat);
          const cuff = new THREE.Mesh(shirtCuffGeo, mats.silkIvory);
          cuff.position.y = -0.245;
          fPivot.add(elbow, fore, cuff);
        }

        hPivot.position.set(0, -0.255, 0);
        const hand = new THREE.Mesh(side === 1 ? handMLGeo : handMRGeo, mats.porcelainSkin);
        hPivot.add(hand);

        // Midtown commuter briefcase (right hand) or folded newspaper (left hand)
        if (isMidtown && side === -1 && vb % 2 === 0) {
          const caseG = new THREE.Group();
          const cBody = new THREE.Mesh(briefcaseBodyGeo, mats.leatherBrown);
          cBody.position.y = -0.21;
          const cHandle = new THREE.Mesh(briefcaseHandleGeo, mats.leatherBrown);
          cHandle.position.y = -0.068;
          const clasp1 = new THREE.Mesh(briefcaseClaspGeo, mats.agedBrass);
          clasp1.position.set(0, -0.09, -0.1);
          const clasp2 = new THREE.Mesh(briefcaseClaspGeo, mats.agedBrass);
          clasp2.position.set(0, -0.09, 0.1);
          caseG.add(cBody, cHandle, clasp1, clasp2);
          caseG.position.set(-0.025, -0.045, 0.01);
          hPivot.add(caseG);
          rawSpecs.push({
            parent: caseG,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.21, 0),
            scale: new THREE.Vector3(0.09, 0.28, 0.38),
          });
        } else if (isMidtown && side === 1 && vb === 3) {
          const paper = new THREE.Mesh(newspaperGeo, mats.letterParchment);
          paper.position.set(0.035, -0.08, 0.02);
          paper.rotation.set(0.25, 0.15, 0.18);
          hPivot.add(paper);
        }

        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);

        rawSpecs.push(
          { parent: aPivot, template: upperArmM_Occ, offset: new THREE.Vector3(0, -0.145, 0) },
          { parent: fPivot, template: forearmM_Occ, offset: new THREE.Vector3(0, -0.14, 0) }
        );
      }

      // Standing cane (Downtown tuxedo) or rustic walking staff (Country variant 1)
      if (isTux) {
        const caneG = new THREE.Group();
        const shaft = new THREE.Mesh(caneShaftGeo, mats.mahoganyWood);
        shaft.position.y = 0.44;
        const ferrule = new THREE.Mesh(caneFerruleGeo, mats.agedBrass);
        ferrule.position.y = 0.04;
        const crook = new THREE.Mesh(caneCrookGeo, mats.agedBrass);
        crook.position.set(0, 0.86, -0.04);
        caneG.add(shaft, ferrule, crook);
        caneG.position.set(-0.29, 0, 0.16);
        caneG.rotation.set(0.06, 0, 0.05);
        root.add(caneG);
        rawSpecs.push({
          parent: caneG,
          template: canePrismOccluder,
          offset: new THREE.Vector3(0, 0.44, 0),
        });
      } else if (isCountry && vb === 1) {
        const staffG = new THREE.Group();
        const shaft = new THREE.Mesh(staffShaftGeo, mats.weatheredWood);
        shaft.position.y = 0.66;
        staffG.add(shaft);
        staffG.position.set(-0.3, 0, 0.14);
        staffG.rotation.set(0.05, 0, 0.06);
        root.add(staffG);
        rawSpecs.push({
          parent: staffG,
          template: staffPrismOccluder,
          offset: new THREE.Vector3(0, 0.66, 0),
        });
      }

      rawSpecs.push(
        {
          parent: bodyRoot,
          template: isOvercoat ? overcoatSkirtOccluder : tuxWaistOccluder,
          offset: new THREE.Vector3(0, isOvercoat ? 0.78 : 0.9, 0),
          scale: isOvercoat ? new THREE.Vector3(1.0, 1.0, 0.82) : new THREE.Vector3(1.08, 1.0, 0.74),
        },
        {
          parent: torsoPivot,
          template: tuxTorsoOccluder,
          offset: new THREE.Vector3(0, 0.22, 0),
          scale: new THREE.Vector3(1.06, 1.0, 0.72),
        },
        { parent: headPivot, template: personHeadOccluder, offset: new THREE.Vector3(0, 0.105, 0) }
      );
    }

    // Apply articulated pose to skeleton (keep floor-length gown hem level on sidewalk!)
    if (style === 'gown') {
      bodyRoot.rotation.set(0, 0, 0);
      torsoPivot.rotation.set(pose.bodyTiltX, pose.torsoTwistY, pose.bodyTiltZ);
    } else {
      bodyRoot.rotation.set(pose.bodyTiltX, 0, pose.bodyTiltZ);
      torsoPivot.rotation.set(0, pose.torsoTwistY, 0);
    }
    headPivot.rotation.set(...pose.headRot);
    armLPivot.rotation.set(...pose.armLRot);
    forearmLPivot.rotation.set(...pose.forearmLRot);
    handLPivot.rotation.set(...pose.handLRot);
    armRPivot.rotation.set(...pose.armRRot);
    forearmRPivot.rotation.set(...pose.forearmRRot);
    handRPivot.rotation.set(...pose.handRRot);

    if (style !== 'gown') {
      // Gently tone down stride leg spread slightly under narrow skirts so calves never poke through hems
      const legScale = isFeminine ? 0.65 : 1.0;
      thighLPivot.rotation.set(
        pose.thighLRot[0] * legScale,
        pose.thighLRot[1],
        pose.thighLRot[2] * legScale
      );
      shinLPivot.rotation.set(pose.shinLRot[0] * legScale, pose.shinLRot[1], pose.shinLRot[2]);
      thighRPivot.rotation.set(
        pose.thighRRot[0] * legScale,
        pose.thighRRot[1],
        pose.thighRRot[2] * legScale
      );
      shinRPivot.rotation.set(pose.shinRRot[0] * legScale, pose.shinRRot[1], pose.shinRRot[2]);
    }

    // Precision foot grounding: shift bodyRoot.position.y so the lowest shoe sole sits cleanly at y = 0.0
    root.updateMatrixWorld(true);
    if (shoeMeshes.length > 0 && style !== 'gown') {
      let minFootY = Infinity;
      for (let i = 0; i < shoeMeshes.length; i++) {
        _bbox.setFromObject(shoeMeshes[i]);
        if (_bbox.min.y < minFootY) minFootY = _bbox.min.y;
      }
      if (Number.isFinite(minFootY)) {
        bodyRoot.position.y -= minFootY;
        root.updateMatrixWorld(true);
      }
    }

    // Pre-compute watertight shadow occluder matrices in person-root local space
    const bakedShadowSpecs: Array<{ template: OccluderTemplate; localMatrix: THREE.Matrix4 }> = [];
    for (let s = 0; s < rawSpecs.length; s++) {
      const spec = rawSpecs[s];
      if (spec.rot) {
        _quat.setFromEuler(spec.rot);
      } else {
        _quat.identity();
      }
      if (spec.scale) {
        _scale.copy(spec.scale);
      } else {
        _scale.set(1, 1, 1);
      }
      _offsetMat.compose(spec.offset, _quat, _scale);
      const localMatrix = new THREE.Matrix4().multiplyMatrices(spec.parent.matrixWorld, _offsetMat);
      bakedShadowSpecs.push({ template: spec.template, localMatrix });
    }

    // Bake the entire 40+ part sculpted mannequin into ~4-6 draw-call-frugal merged meshes grouped by material
    // and register with regGeo so cached geometries live across block stream/unload cleanly!
    const parts = bakeGroupToParts(root, regGeo);

    const template: CachedPersonTemplate = {
      parts,
      shadowSpecs: bakedShadowSpecs,
      letterOffset: new THREE.Vector3(...pose.letterOffset),
    };
    cache.set(cacheKey, template);
    return template;
  }

  function buildPerson(
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ): BuiltPerson {
    const tpl = getOrBuildTemplate(style, poseIdx, Math.abs(variantSeed) % 4);
    const group = new THREE.Group();
    for (let i = 0; i < tpl.parts.length; i++) {
      const part = tpl.parts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    const shadowSpecs: PersonShadowSpec[] = tpl.shadowSpecs.map((s) => ({
      parent: group,
      template: s.template,
      offset: new THREE.Vector3(),
      localMatrix: s.localMatrix,
    }));

    return {
      group,
      letterOffset: tpl.letterOffset.clone(),
      shadowSpecs,
    };
  }

  function pickStyleForZone(
    zone: PersonZone,
    bx: number,
    bz: number,
    idx: number
  ): PersonStyle {
    const parity = Math.abs(bx + bz + idx) % 2;
    if (zone === 'midtown') {
      return parity === 0 ? 'midtown_woman' : 'midtown_man';
    }
    if (zone === 'country') {
      return parity === 0 ? 'country_woman' : 'country_man';
    }
    return parity === 0 ? 'gown' : 'tuxedo';
  }

  return {
    buildPerson,
    pickStyleForZone,
  };
}
