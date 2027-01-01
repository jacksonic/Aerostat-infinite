import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  UNIT_BOX_OCCLUDER,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import { BakedStaticPart, bakeGroupToParts } from './shared';
import {
  createPosedMannequinHeadGeo,
  createSculptedEarGeo,
  createSculptedMannequinHeadGeo,
} from './peopleFace';

export type PersonStyle =
  | 'gown'
  | 'tuxedo'
  | 'midtown_woman'
  | 'midtown_man'
  | 'country_woman'
  | 'country_man'
  | 'industrial_woman'
  | 'industrial_man';

export type PersonZone = 'downtown' | 'midtown' | 'country' | 'industrial';

export type PersonPieceKind =
  | 'head'
  | 'torso'
  | 'lower'
  | 'armL'
  | 'armR'
  | 'legL'
  | 'legR'
  | 'prop';

export interface PersonShatterPieceTemplate {
  kind: PersonPieceKind;
  parts: BakedStaticPart[];
  /** Piece center of mass in standing person-root local space. */
  localOrigin: THREE.Vector3;
  /** Half-extents around localOrigin in piece-local space. */
  halfExtents: THREE.Vector3;
  /** Relative mass used for impact velocity, upward lift, and bounce tuning. */
  mass: number;
  /** Closed, watertight CCW-outward occluder centered at piece local origin. */
  occluder: OccluderTemplate;
  /** Non-uniform scale applied to occluder to match piece dimensions. */
  occluderScale: THREE.Vector3;
}

export interface PersonShadowSpec {
  parent: THREE.Object3D;
  template: OccluderTemplate;
  offset: THREE.Vector3;
  rot?: THREE.Euler;
  scale?: THREE.Vector3;
  /** Pre-baked transform in person-root local space (used by cached baked mannequins). */
  localMatrix?: THREE.Matrix4;
  /** True when this occluder belongs to the rotatable head/hat hierarchy. */
  isHead?: boolean;
}

export interface BuiltPerson {
  group: THREE.Group;
  highDetailGroup: THREE.Group;
  midLodGroup: THREE.Group;
  lodGroup: THREE.Group;
  letterOffset: THREE.Vector3;
  /** Local-space neck/head pivot position for subtle interactive head rotation. */
  headPivotPos: THREE.Vector3;
  /** Resting face-forward yaw offset (radians) in person-root local space. */
  restHeadLocalYaw: number;
  shadowSpecs: PersonShadowSpec[];
}

interface CachedPersonTemplate {
  parts: BakedStaticPart[] | null;
  headAccessoryParts: BakedStaticPart[] | null;
  headFacePart: BakedStaticPart | null;
  midLodParts: BakedStaticPart[] | null;
  lodParts: BakedStaticPart[];
  shadowSpecs: Array<{ template: OccluderTemplate; localMatrix: THREE.Matrix4; isHead: boolean }>;
  letterOffset: THREE.Vector3;
  headPivotPos: THREE.Vector3;
  restHeadLocalYaw: number;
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

// ============================================================================
// NON-PRIMITIVE ORGANIC MESH SCULPTING TOOLKIT
// ============================================================================

/**
 * Welds vertex normals across duplicated UV-seam vertices (e.g. theta = 0 and theta = 2π on
 * lofted tubes, deformed cylinders, and deformed spheres) when their face normals agree
 * (`dot >= minDot`), preserving sharp cap corners while eliminating cylindrical lighting seams.
 */
function stitchSmoothSeamNormals(geo: THREE.BufferGeometry, minDot = 0.35): void {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  if (!pos || !norm) return;

  const buckets = new Map<string, number[]>();
  const q = 5000; // 0.2 mm quantization
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * q)},${Math.round(pos.getY(i) * q)},${Math.round(pos.getZ(i) * q)}`;
    let list = buckets.get(key);
    if (!list) {
      list = [i];
      buckets.set(key, list);
    } else {
      list.push(i);
    }
  }

  const origX = new Float32Array(pos.count);
  const origY = new Float32Array(pos.count);
  const origZ = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    origX[i] = norm.getX(i);
    origY[i] = norm.getY(i);
    origZ[i] = norm.getZ(i);
  }

  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    for (let a = 0; a < list.length; a++) {
      const ia = list[a];
      const ax = origX[ia];
      const ay = origY[ia];
      const az = origZ[ia];
      let sx = ax;
      let sy = ay;
      let sz = az;
      let merged = false;
      for (let b = 0; b < list.length; b++) {
        if (a === b) continue;
        const ib = list[b];
        const bx = origX[ib];
        const by = origY[ib];
        const bz = origZ[ib];
        if (ax * bx + ay * by + az * bz >= minDot) {
          sx += bx;
          sy += by;
          sz += bz;
          merged = true;
        }
      }
      if (merged) {
        const len = Math.hypot(sx, sy, sz);
        if (len > 1e-6) {
          norm.setXYZ(ia, sx / len, sy / len, sz / len);
        }
      }
    }
  }
  norm.needsUpdate = true;
}

/**
 * Sweeps a closed, watertight, strictly CCW-outward sculpted tube along a 3D Catmull-Rom
 * spline using twist-free parallel-transport (Bishop) frames.
 *
 * Supports independent elliptical radii `(rx(t), rz(t))` and an optional angular profile
 * modulation `profileFn(t, theta)` for muscle contours, trouser creases, or fur tufts.
 */
function loftClosedSplineTube(
  controlPoints: THREE.Vector3[],
  lengthSegs: number,
  radialSegs: number,
  radiusFn: (t: number) => [number, number],
  options?: {
    refNormal?: THREE.Vector3;
    targetEndNormal?: THREE.Vector3;
    twistStartU?: number;
    profileFn?: (t: number, theta: number) => number;
    tStart?: number;
    tEnd?: number;
    capBulgeStart?: number;
    capBulgeEnd?: number;
  }
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(controlPoints, false, 'centripetal', 0.5);
  const tStart = options?.tStart ?? 0;
  const tEnd = options?.tEnd ?? 1;
  const profileFn = options?.profileFn;
  const capBulgeStart = options?.capBulgeStart ?? 0.35;
  const capBulgeEnd = options?.capBulgeEnd ?? 0.35;

  const centers: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];

  for (let j = 0; j <= lengthSegs; j++) {
    const u = j / lengthSegs;
    const t = THREE.MathUtils.lerp(tStart, tEnd, u);
    centers.push(curve.getPoint(t));
    tangents.push(curve.getTangent(t).normalize());
  }

  // Initial right-handed frame (N, B, T) with N × B = T
  const T0 = tangents[0];
  let ref = options?.refNormal ? options.refNormal.clone() : new THREE.Vector3(1, 0, 0);
  if (Math.abs(ref.dot(T0)) > 0.92) {
    ref = new THREE.Vector3(0, 0, 1);
  }
  const N0 = ref.clone().addScaledVector(T0, -ref.dot(T0)).normalize();
  const B0 = new THREE.Vector3().crossVectors(T0, N0).normalize();
  // Ensure N0 × B0 = T0
  if (new THREE.Vector3().crossVectors(N0, B0).dot(T0) < 0) {
    B0.negate();
  }
  normals.push(N0);
  binormals.push(B0);

  // Parallel-transport frame propagation along spline
  const qStep = new THREE.Quaternion();
  for (let j = 1; j <= lengthSegs; j++) {
    qStep.setFromUnitVectors(tangents[j - 1], tangents[j]);
    const nj = normals[j - 1].clone().applyQuaternion(qStep);
    // Re-orthonormalize strictly
    nj.addScaledVector(tangents[j], -nj.dot(tangents[j])).normalize();
    const bj = new THREE.Vector3().crossVectors(tangents[j], nj).normalize();
    if (new THREE.Vector3().crossVectors(nj, bj).dot(tangents[j]) < 0) {
      bj.negate();
    }
    normals.push(nj);
    binormals.push(bj);
  }

  // Optional smooth pronation/supination twist alignment to match a target end cross-section frame
  if (options?.targetEndNormal) {
    const TEnd = tangents[lengthSegs];
    const projEnd = options.targetEndNormal
      .clone()
      .addScaledVector(TEnd, -options.targetEndNormal.dot(TEnd));
    if (projEnd.lengthSq() > 1e-6) {
      projEnd.normalize();
      const twistTotal = Math.atan2(
        projEnd.dot(binormals[lengthSegs]),
        projEnd.dot(normals[lengthSegs])
      );
      const twistStart = options.twistStartU ?? 0.42;
      for (let j = 1; j <= lengthSegs; j++) {
        const tGlobal = THREE.MathUtils.lerp(tStart, tEnd, j / lengthSegs);
        const tw = smoothstep(twistStart, 1.0, tGlobal) * twistTotal;
        if (Math.abs(tw) > 1e-5) {
          const cTw = Math.cos(tw);
          const sTw = Math.sin(tw);
          const nOld = normals[j];
          const bOld = binormals[j];
          const nNew = nOld.clone().multiplyScalar(cTw).addScaledVector(bOld, sTw).normalize();
          const bNew = new THREE.Vector3().crossVectors(tangents[j], nNew).normalize();
          if (new THREE.Vector3().crossVectors(nNew, bNew).dot(tangents[j]) < 0) {
            bNew.negate();
          }
          normals[j] = nNew;
          binormals[j] = bNew;
        }
      }
    }
  }

  const ringCols = radialSegs + 1;
  const ringVerts = (lengthSegs + 1) * ringCols;
  const totalVerts = ringVerts + 2; // +2 cap centers
  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  for (let j = 0; j <= lengthSegs; j++) {
    const u = j / lengthSegs;
    const t = THREE.MathUtils.lerp(tStart, tEnd, u);
    const [rx, rz] = radiusFn(t);
    const c = centers[j];
    const n = normals[j];
    const b = binormals[j];

    for (let i = 0; i <= radialSegs; i++) {
      const s = i / radialSegs;
      const theta = s * Math.PI * 2;
      const mod = profileFn ? profileFn(t, theta) : 1.0;
      const ct = Math.cos(theta) * rx * mod;
      const st = Math.sin(theta) * rz * mod;

      const idx = j * ringCols + i;
      positions[idx * 3] = c.x + n.x * ct + b.x * st;
      positions[idx * 3 + 1] = c.y + n.y * ct + b.y * st;
      positions[idx * 3 + 2] = c.z + n.z * ct + b.z * st;
      uvs[idx * 2] = s;
      uvs[idx * 2 + 1] = u;
    }
  }

  // Softly domed closed start & end caps
  const [rx0, rz0] = radiusFn(tStart);
  const [rx1, rz1] = radiusFn(tEnd);
  const startCapIdx = ringVerts;
  const endCapIdx = ringVerts + 1;
  const r0Avg = (rx0 + rz0) * 0.5 * capBulgeStart;
  const r1Avg = (rx1 + rz1) * 0.5 * capBulgeEnd;
  positions[startCapIdx * 3] = centers[0].x - tangents[0].x * r0Avg;
  positions[startCapIdx * 3 + 1] = centers[0].y - tangents[0].y * r0Avg;
  positions[startCapIdx * 3 + 2] = centers[0].z - tangents[0].z * r0Avg;
  uvs[startCapIdx * 2] = 0.5;
  uvs[startCapIdx * 2 + 1] = 0;

  const last = lengthSegs;
  positions[endCapIdx * 3] = centers[last].x + tangents[last].x * r1Avg;
  positions[endCapIdx * 3 + 1] = centers[last].y + tangents[last].y * r1Avg;
  positions[endCapIdx * 3 + 2] = centers[last].z + tangents[last].z * r1Avg;
  uvs[endCapIdx * 2] = 0.5;
  uvs[endCapIdx * 2 + 1] = 1;

  // CCW outward triangles: (+dtheta) × (+dt) = +outward when N × B = T
  const indices: number[] = [];
  for (let j = 0; j < lengthSegs; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = j * ringCols + i;
      const b = j * ringCols + (i + 1);
      const c = (j + 1) * ringCols + (i + 1);
      const d = (j + 1) * ringCols + i;
      indices.push(a, b, c, a, c, d);
    }
  }
  for (let i = 0; i < radialSegs; i++) {
    // Start cap outward normal = -T
    indices.push(startCapIdx, i + 1, i);
    // End cap outward normal = +T
    const row = lengthSegs * ringCols;
    indices.push(endCapIdx, row + i, row + i + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Builds a seamless posed anatomical arm (or split sleeve + bare forearm / opera glove)
 * lofted directly along the posed 3D shoulder -> elbow -> wrist spline with smooth
 * forearm pronation/supination twist alignment directly into the posed hand wrist collar!
 */
function buildSculptedPosedArmMeshes(
  parent: THREE.Group,
  side: 1 | -1,
  shoulderPos: THREE.Vector3,
  elbowPos: THREE.Vector3,
  wristPos: THREE.Vector3,
  handDownDir: THREE.Vector3,
  handOutDir: THREE.Vector3,
  feminine: boolean,
  upperMat: THREE.Material,
  lowerMat: THREE.Material,
  splitT: number, // 0 = full lowerMat, 1 = full upperMat, e.g. 0.48 = elbow sleeve/glove transition
  cuffMat?: THREE.Material,
  isPuffSleeve = false,
  isTailoredSleeve = false,
  lowDetail = false
): THREE.BufferGeometry[] {
  const created: THREE.BufferGeometry[] = [];
  // Smooth low-curvature shoulder arch aligned with the posed upper-arm axis so the spline
  // radius of curvature always stays well above the arm tube radius (zero armpit ring fold-over!)
  const upperDir = elbowPos.clone().sub(shoulderPos).normalize();
  const shoulderCrest = shoulderPos.clone().addScaledVector(upperDir, -0.022);
  shoulderCrest.x -= side * (feminine ? 0.01 : 0.013);

  const shoulderInner = shoulderCrest.clone().addScaledVector(upperDir, -0.046);
  shoulderInner.x -= side * (feminine ? 0.024 : 0.032);
  shoulderInner.z -= 0.003;

  const deltoidDrop = shoulderPos.clone().lerp(elbowPos, 0.28);
  deltoidDrop.x += side * (feminine ? 0.008 : 0.011);
  deltoidDrop.z -= 0.002;

  // Steer forearm wrist collar along the posed hand axis (eliminates wrist kink & twist pinch!)
  const foreDir = wristPos.clone().sub(elbowPos).normalize();
  const wristBlendDir = foreDir.clone().lerp(handDownDir, 0.72).normalize();
  const wristAnchor = wristPos.clone().addScaledVector(wristBlendDir, 0.015);

  const upperMid = shoulderPos.clone().lerp(elbowPos, 0.58);
  const foreMid = elbowPos.clone().lerp(wristPos, 0.46);
  upperMid.x += side * (feminine ? 0.006 : 0.009);
  const pts = [shoulderInner, shoulderCrest, deltoidDrop, upperMid, elbowPos, foreMid, wristPos, wristAnchor];
  const refNormal = new THREE.Vector3(side, 0, 0);
  const handScale = feminine ? 0.92 : 1.05;

  const armRadius = (t: number): [number, number] => {
    const s = feminine ? 1.0 : 1.24;
    let rx: number;
    let rz: number;
    if (isTailoredSleeve) {
      rx = THREE.MathUtils.lerp(0.062, 0.036, Math.pow(t, 0.86)) * (feminine ? 0.84 : 1.05);
      rz = rx * (0.96 + 0.08 * gaussian(t, 0.52, 0.16));
      // Full, crisp 1930s roped tailored sleevehead seating cleanly into the jacket armhole
      const headCap = gaussian(t, 0.14, 0.095);
      rx += headCap * (feminine ? 0.007 : 0.011);
      rz += headCap * (feminine ? 0.008 : 0.012);
      if (t < 0.14) {
        const k = smoothstep(0, 0.14, t);
        rx *= 0.58 + 0.42 * k;
        rz *= 0.58 + 0.42 * k;
      }
      return [rx, rz];
    }

    // Anatomical arm muscle landmarks: broad 3-head deltoid dome -> V-insertion -> bicep/tricep -> elbow -> forearm -> wrist
    const deltoidDome = gaussian(t, 0.14, 0.095) * 0.018 * s;
    const deltoidTaper = gaussian(t, 0.25, 0.075) * 0.0055 * s;
    const puff = isPuffSleeve ? gaussian(t, 0.19, 0.125) * 0.026 : 0;
    const bicep = gaussian(t, 0.36, 0.12) * 0.0058 * s;
    const elbow = gaussian(t, 0.53, 0.068) * 0.0026 * s;
    const brachio = gaussian(t, 0.66, 0.115) * 0.0068 * s;

    const base = THREE.MathUtils.lerp(0.039, 0.021, Math.pow(t, 0.88)) * s;
    rx = base + deltoidDome * 0.94 + deltoidTaper + puff + bicep * 0.72 + elbow + brachio * 0.82;
    rz =
      base * (1.08 - 0.08 * smoothstep(0.68, 1.0, t)) +
      deltoidDome * 1.04 +
      deltoidTaper * 0.92 +
      puff +
      bicep +
      elbow +
      brachio;
    if (t < 0.14) {
      const k = smoothstep(0, 0.14, t);
      rx *= 0.58 + 0.42 * k;
      rz *= 0.58 + 0.42 * k;
    }
    // At the wrist end (t > 0.86), match the sculpted hand's exact oval wrist collar!
    if (t > 0.86) {
      const wk = smoothstep(0.86, 1.0, t);
      rx = THREE.MathUtils.lerp(rx, 0.0208 * handScale, wk);
      rz = THREE.MathUtils.lerp(rz, 0.0248 * handScale, wk);
    }
    return [rx, rz];
  };

  // Sculpted 3-head deltoid contour (anterior, lateral & posterior heads) or tailored sleevehead drape
  const profileFn = isTailoredSleeve
    ? (t: number, theta: number) =>
        1.0 +
        0.055 * Math.cos(theta) * gaussian(t, 0.1, 0.08) + // rounded outer tailored shoulder roping
        Math.sin(theta * 3 + t * 8) * 0.03 * gaussian(t, 0.54, 0.14)
    : (t: number, theta: number) =>
        1.0 +
        0.062 * Math.cos(theta) * gaussian(t, 0.12, 0.09) + // convex lateral deltoid cap
        0.03 * Math.cos(theta * 2) * gaussian(t, 0.14, 0.09) + // anterior & posterior deltoid fullness
        0.035 * Math.sin(theta) * gaussian(t, 0.35, 0.12); // anterior bicep peak

  const radialSegs = lowDetail ? 8 : 12;
  if (splitT <= 0.02 || splitT >= 0.98 || upperMat === lowerMat) {
    const mat = splitT >= 0.98 ? upperMat : lowerMat;
    const geo = loftClosedSplineTube(pts, lowDetail ? 9 : 20, radialSegs, armRadius, {
      refNormal,
      targetEndNormal: handOutDir,
      twistStartU: 0.48,
      profileFn,
      capBulgeStart: 0.38,
      capBulgeEnd: 0.16,
    });
    created.push(geo);
    parent.add(new THREE.Mesh(geo, mat));
  } else {
    const upperGeo = loftClosedSplineTube(pts, lowDetail ? 5 : 11, radialSegs, armRadius, {
      refNormal,
      profileFn,
      tStart: 0,
      tEnd: Math.min(0.98, splitT + 0.02),
      capBulgeStart: 0.38,
      capBulgeEnd: 0.12,
    });
    const lowerGeo = loftClosedSplineTube(pts, lowDetail ? 5 : 10, radialSegs, (t) => {
      const [rx, rz] = armRadius(t);
      const shrink = cuffMat === upperMat ? 0.89 : 0.97;
      // Preserve exact wrist radius at t -> 1 so bare/gloved forearm locks 1:1 with hand collar
      const endMatch = smoothstep(0.84, 1.0, t);
      const eff = THREE.MathUtils.lerp(shrink, 1.0, endMatch);
      return [rx * eff, rz * eff];
    }, {
      refNormal,
      targetEndNormal: handOutDir,
      twistStartU: Math.max(0.45, splitT),
      tStart: Math.max(0.02, splitT - 0.02),
      tEnd: 1.0,
      capBulgeStart: 0.12,
      capBulgeEnd: 0.16,
    });
    created.push(upperGeo, lowerGeo);
    parent.add(new THREE.Mesh(upperGeo, upperMat));
    parent.add(new THREE.Mesh(lowerGeo, lowerMat));

    if (cuffMat && !lowDetail) {
      const cuffGeo = loftClosedSplineTube(pts, 3, 12, (t) => {
        const [rx, rz] = armRadius(t);
        const swell = 1.08 + 0.08 * Math.sin(((t - (splitT - 0.035)) / 0.07) * Math.PI);
        return [rx * swell, rz * swell];
      }, {
        refNormal,
        tStart: Math.max(0.05, splitT - 0.035),
        tEnd: Math.min(0.95, splitT + 0.035),
        capBulgeStart: 0.08,
        capBulgeEnd: 0.08,
      });
      created.push(cuffGeo);
      parent.add(new THREE.Mesh(cuffGeo, cuffMat));
    }
  }

  // Optional crisp white French shirt cuff peeking cleanly out of tailored men's sleeve onto wrist
  if (!lowDetail && isTailoredSleeve && cuffMat && upperMat === lowerMat) {
    const cuffGeo = loftClosedSplineTube(pts, 3, 12, (t) => {
      const [rx, rz] = armRadius(t);
      return [rx * 0.88, rz * 0.88];
    }, {
      refNormal,
      targetEndNormal: handOutDir,
      twistStartU: 0.85,
      tStart: 0.9,
      tEnd: 0.995,
      capBulgeStart: 0.05,
      capBulgeEnd: 0.08,
    });
    created.push(cuffGeo);
    parent.add(new THREE.Mesh(cuffGeo, cuffMat));
  }

  return created;
}

/**
 * Builds a seamless posed anatomical leg (bare sculpted feminine calf/knee/ankle OR
 * pressed-crease tailored men's trousers) lofted smoothly along the posed hip -> knee -> ankle spline,
 * anchored cleanly inside the pelvis/skirt at top and descending seamlessly into the shoe at bottom.
 */
function buildSculptedPosedLegMesh(
  parent: THREE.Group,
  side: 1 | -1,
  hipPos: THREE.Vector3,
  kneePos: THREE.Vector3,
  anklePos: THREE.Vector3,
  feminine: boolean,
  mat: THREE.Material,
  trouserCuff = false,
  stripeMat?: THREE.Material,
  lowDetail = false
): THREE.BufferGeometry[] {
  const created: THREE.BufferGeometry[] = [];
  // Anchor top of thigh seamlessly inside sculpted pelvis/skirt (inward bias on men's trousers eliminates groin V-seam!)
  const hipAnchor = hipPos.clone();
  hipAnchor.y += feminine ? 0.048 : 0.058;
  if (!feminine) hipAnchor.x -= side * 0.018;
  const shinDir = anklePos.clone().sub(kneePos).normalize();
  // Seat ankle cleanly inside shoe heel cup (above sole at ~-0.020..-0.022 from anklePos)
  const ankleAnchor = anklePos.clone().addScaledVector(shinDir, feminine ? 0.008 : 0.011);

  const thighMid = hipPos.clone().lerp(kneePos, 0.5);
  const calfUpper = kneePos.clone().lerp(anklePos, 0.34);
  const calfLower = kneePos.clone().lerp(anklePos, 0.72);
  if (feminine) {
    thighMid.z += 0.009;
    calfUpper.z -= 0.015;
    calfLower.z -= 0.005;
  }
  const pts = [hipAnchor, hipPos, thighMid, kneePos, calfUpper, calfLower, ankleAnchor];
  const refNormal = new THREE.Vector3(side, 0, 0);

  const legRadius = (t: number): [number, number] => {
    if (feminine) {
      const thigh = THREE.MathUtils.lerp(0.073, 0.0435, smoothstep(0, 0.48, t));
      const kneeDip = -gaussian(t, 0.48, 0.08) * 0.0052;
      const calfSwell = gaussian(t, 0.64, 0.115) * 0.0145;
      const malleolus = gaussian(t, 0.93, 0.04) * 0.0022;
      const ankleTaper = THREE.MathUtils.lerp(0.0435, 0.0275, smoothstep(0.5, 0.96, t));
      const base = t < 0.48 ? thigh : ankleTaper;
      const rx = base + kneeDip + calfSwell * 0.82 + malleolus;
      const rz = base * (1.06 - 0.08 * smoothstep(0.75, 1.0, t)) + kneeDip + calfSwell * 1.18;
      return [rx, rz];
    }
    // Tailored trouser drape with subtle fullness at upper hip/thigh merging into pelvis seat
    const hipBlend = gaussian(t, 0.06, 0.1) * 0.007;
    const rx = THREE.MathUtils.lerp(0.085, 0.052, Math.pow(t, 0.88)) + hipBlend;
    const rz = rx * (1.06 + 0.05 * gaussian(t, 0.5, 0.16));
    return [rx, rz];
  };

  // Anatomical feminine knee patella + popliteal hollow + gastrocnemius calf vs crisp men's trouser front/back crease
  const profileFn = feminine
    ? (t: number, theta: number) => {
        // sin(theta) > 0 is anterior (+Z), < 0 is posterior (-Z)
        const st = Math.sin(theta);
        const patella = gaussian(t, 0.48, 0.045) * Math.max(0, st) * 0.065;
        const popliteal = gaussian(t, 0.49, 0.05) * Math.max(0, -st) * 0.055;
        const achilles = gaussian(t, 0.87, 0.07) * Math.max(0, -st) * 0.06;
        return 1.0 + patella - popliteal - achilles;
      }
    : (t: number, theta: number) =>
        1.0 + Math.cos(theta * 2) * (-0.045 * smoothstep(0.15, 0.85, t));

  const geo = loftClosedSplineTube(pts, lowDetail ? 8 : 18, lowDetail ? 8 : 12, legRadius, {
    refNormal,
    profileFn,
    capBulgeStart: 0.25,
    capBulgeEnd: 0.1,
  });
  created.push(geo);
  parent.add(new THREE.Mesh(geo, mat));

  if (trouserCuff && !lowDetail) {
    const cuffGeo = loftClosedSplineTube(pts, 3, 12, (t) => {
      const [rx, rz] = legRadius(t);
      return [rx * 1.08, rz * 1.08];
    }, {
      refNormal,
      tStart: 0.86,
      tEnd: 0.94,
      capBulgeStart: 0.06,
      capBulgeEnd: 0.06,
    });
    created.push(cuffGeo);
    parent.add(new THREE.Mesh(cuffGeo, mat));
  }

  // Authentic formal tuxedo satin side-braid stripe (galon) running down outer trouser seam
  if (!lowDetail && stripeMat && !feminine) {
    const legCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    const stripePts: THREE.Vector3[] = [];
    for (let k = 0; k <= 7; k++) {
      const t = THREE.MathUtils.lerp(0.1, 0.93, k / 7);
      const c = legCurve.getPoint(t);
      const [rx] = legRadius(t);
      // Offset flush along outer lateral trouser surface (proud by ~1.5mm, zero z-fighting)
      c.x += side * (rx * 0.97 + 0.0015);
      stripePts.push(c);
    }
    const stripeGeo = loftClosedSplineTube(
      stripePts,
      12,
      6,
      () => [0.0032, 0.0085],
      { refNormal, capBulgeStart: 0.1, capBulgeEnd: 0.1 }
    );
    created.push(stripeGeo);
    parent.add(new THREE.Mesh(stripeGeo, stripeMat));
  }

  return created;
}

/**
 * Non-primitive sculpted organic mannequin hand:
 * - Lofted anatomical palm with flush oval wrist collar seamlessly joining twist-aligned forearm
 * - Sculpted thenar eminence (fleshy thumb base mound) & dorsal metacarpal knuckle arch
 * - 4 individually spline-lofted 3-phalanx curved fingers with MCP/PIP/DIP joint swells & staggered arch
 * - Spline-lofted curved opposable thumb emerging organically from the thenar pad
 * Built cleanly with positive winding for both left (+1) and right (-1) hands.
 */
function createSculptedOrganicHandGeo(side: 1 | -1, scale = 1.0): THREE.BufferGeometry {
  const g = new THREE.Group();
  const s = scale;
  const mat = new THREE.MeshBasicMaterial();
  const tmpGeos: THREE.BufferGeometry[] = [];

  // 1. Lofted anatomical palm extending smoothly up into the wrist joint (y = +0.020*s -> -0.078*s)
  const palmPts = [
    new THREE.Vector3(0, 0.02 * s, 0),
    new THREE.Vector3(0, 0.0, 0.001 * s),
    new THREE.Vector3(-side * 0.002 * s, -0.026 * s, 0.004 * s),
    new THREE.Vector3(-side * 0.004 * s, -0.056 * s, 0.005 * s),
    new THREE.Vector3(-side * 0.007 * s, -0.077 * s, 0.003 * s),
  ];
  const palmGeo = loftClosedSplineTube(
    palmPts,
    8,
    12,
    (t) => {
      // Exact wrist oval matching arm end radius -> sculpted palm -> knuckle bridge
      const rx = THREE.MathUtils.lerp(0.0205, 0.0128, Math.pow(t, 0.78)) * s;
      const rz =
        (THREE.MathUtils.lerp(0.0245, 0.037, smoothstep(0.1, 0.76, t)) -
          0.0025 * smoothstep(0.78, 1.0, t)) *
        s;
      return [rx, rz];
    },
    {
      refNormal: new THREE.Vector3(side, 0, 0),
      // Subtle concave hollow in palm center & gentle dorsal convexity
      profileFn: (t, theta) => {
        const palmSide = Math.cos(theta) < 0 ? -1 : 1; // -side is inner palm
        const cup = palmSide < 0 ? -0.075 * gaussian(t, 0.56, 0.24) : 0.035 * gaussian(t, 0.58, 0.25);
        return 1.0 + cup;
      },
      capBulgeStart: 0.35,
      capBulgeEnd: 0.22,
    }
  );
  tmpGeos.push(palmGeo);
  g.add(new THREE.Mesh(palmGeo, mat));

  // 2. Sculpted fleshy thenar eminence (thumb muscle pad blending wrist/palm into thumb base!)
  const thenarPts = [
    new THREE.Vector3(-side * 0.004 * s, -0.008 * s, 0.014 * s),
    new THREE.Vector3(-side * 0.01 * s, -0.03 * s, 0.024 * s),
    new THREE.Vector3(-side * 0.013 * s, -0.052 * s, 0.032 * s),
  ];
  const thenarGeo = loftClosedSplineTube(
    thenarPts,
    4,
    8,
    (t) => {
      const env = 0.65 + 0.35 * Math.sin(t * Math.PI);
      return [0.0125 * env * s, 0.0155 * env * s];
    },
    { refNormal: new THREE.Vector3(side, 0, 0), capBulgeStart: 0.45, capBulgeEnd: 0.45 }
  );
  tmpGeos.push(thenarGeo);
  g.add(new THREE.Mesh(thenarGeo, mat));

  // 3. 4 individually lofted, tapered, naturally arched 3-phalanx fingers with anatomical MCP/PIP/DIP swells
  // [zPos, mcpY, length, baseRadius, curl, splayZ]
  const fingerSpecs: Array<[number, number, number, number, number, number]> = [
    [0.025, -0.068, 0.072, 0.0083, 0.26, 0.003],   // index (gracefully poised)
    [0.0085, -0.071, 0.08, 0.0086, 0.34, 0.0005],  // middle (longest, crown of knuckle arch)
    [-0.008, -0.068, 0.074, 0.0081, 0.42, -0.001], // ring
    [-0.0235, -0.061, 0.059, 0.0069, 0.5, -0.003], // pinky (shorter, naturally stepped higher & curled)
  ];
  for (let i = 0; i < fingerSpecs.length; i++) {
    const [fz, mcpY, len, rBase, curl, splayZ] = fingerSpecs[i];
    const p0 = new THREE.Vector3(-side * 0.005 * s, mcpY * s, fz * s);
    const p1 = new THREE.Vector3(
      -side * (0.008 + curl * 0.014) * s,
      (mcpY - len * 0.42) * s,
      (fz + splayZ * 0.45) * s
    );
    const p2 = new THREE.Vector3(
      -side * (0.015 + curl * 0.036) * s,
      (mcpY - len * 0.76) * s,
      (fz + splayZ * 0.85) * s
    );
    const p3 = new THREE.Vector3(
      -side * (0.022 + curl * 0.052) * s,
      (mcpY - len) * s,
      (fz + splayZ) * s
    );
    const fGeo = loftClosedSplineTube(
      [p0, p1, p2, p3],
      7,
      7,
      (t) => {
        // Subtle anatomical PIP & DIP knuckle joint swells + gentle distal fingertip pad
        const pip = gaussian(t, 0.42, 0.085) * 0.00095 * s;
        const dip = gaussian(t, 0.76, 0.075) * 0.00055 * s;
        const r = THREE.MathUtils.lerp(rBase, rBase * 0.54, Math.pow(t, 0.85)) * s + pip + dip;
        return [r * 0.9, r * 1.05];
      },
      { refNormal: new THREE.Vector3(side, 0, 0), capBulgeStart: 0.25, capBulgeEnd: 0.65 }
    );
    tmpGeos.push(fGeo);
    g.add(new THREE.Mesh(fGeo, mat));
  }

  // 4. Spline-lofted opposing thumb emerging smoothly out of the thenar eminence pad
  const thumbPts = [
    new THREE.Vector3(-side * 0.009 * s, -0.026 * s, 0.02 * s),
    new THREE.Vector3(-side * 0.014 * s, -0.052 * s, 0.035 * s),
    new THREE.Vector3(-side * 0.021 * s, -0.078 * s, 0.044 * s),
    new THREE.Vector3(-side * 0.027 * s, -0.098 * s, 0.043 * s),
  ];
  const thumbGeo = loftClosedSplineTube(
    thumbPts,
    6,
    7,
    (t) => {
      const ip = gaussian(t, 0.58, 0.1) * 0.0008 * s;
      const r = THREE.MathUtils.lerp(0.0118, 0.0064, Math.pow(t, 0.82)) * s + ip;
      return [r * 0.92, r * 1.08];
    },
    { refNormal: new THREE.Vector3(side, 0, 0), capBulgeStart: 0.25, capBulgeEnd: 0.65 }
  );
  tmpGeos.push(thumbGeo);
  g.add(new THREE.Mesh(thumbGeo, mat));

  const baked = bakeGroupToParts(g, (geo) => geo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
  mat.dispose();
  return baked[0].geo;
}

/**
 * Non-primitive lofted anatomical shoe last (sculpted heel counter, low-cut vamp throat for pumps,
 * raised lacing quarters for oxfords/boots, contoured toe box, stitched sole welt, and curved
 * French/kitten heel or stacked leather heel + rolled boot collar).
 */
function createSculptedShoeLastGeo(
  kind: 'heel' | 'pump' | 'oxford' | 'boot',
  lowDetail = false
): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const tmpGeos: THREE.BufferGeometry[] = [];

  const isFem = kind === 'heel' || kind === 'pump';
  const heelH = kind === 'heel' ? 0.064 : kind === 'pump' ? 0.038 : kind === 'oxford' ? 0.02 : 0.026;
  const lenZ = isFem ? 0.165 : kind === 'oxford' ? 0.188 : 0.196;

  // 1. Lofted anatomical shoe body from heel counter (-0.052) through arched instep to toe (+lenZ)
  const bodyPts = [
    new THREE.Vector3(0, heelH + (isFem ? 0.028 : 0.044), -0.052),
    new THREE.Vector3(0, heelH + (isFem ? 0.017 : 0.04), -0.012),
    new THREE.Vector3(0, heelH * 0.42 + (isFem ? 0.016 : 0.025), 0.035),
    new THREE.Vector3(0, isFem ? 0.024 : 0.029, lenZ * 0.56),
    new THREE.Vector3(0, 0.022, lenZ * 0.84),
    new THREE.Vector3(0, 0.014, lenZ),
  ];
  const lastGeo = loftClosedSplineTube(
    bodyPts,
    lowDetail ? 6 : 12,
    lowDetail ? 7 : 14,
    (t) => {
      const wScale = isFem ? 0.84 : kind === 'oxford' ? 0.98 : 1.1;
      const hScale = isFem ? 0.66 : kind === 'oxford' ? 0.95 : 1.12;
      // Heel cup -> narrow waist/arch -> ball of foot -> refined almond/pointed toe
      const width =
        (0.034 -
          0.006 * gaussian(t, 0.36, 0.16) +
          0.012 * gaussian(t, 0.64, 0.18) -
          0.028 * Math.pow(smoothstep(0.68, 1.0, t), 1.35)) *
        wScale;
      // Sculpt low-cut scooped vamp throat on women's pumps/heels so bare arched instep shows cleanly!
      const vampScoop = isFem ? -0.006 * gaussian(t, 0.34, 0.16) : 0;
      const height =
        (0.032 -
          0.004 * gaussian(t, 0.45, 0.2) -
          0.02 * Math.pow(smoothstep(0.55, 1.0, t), 1.15)) *
          hScale +
        vampScoop;
      return [Math.max(0.006, width), Math.max(0.005, height)];
    },
    {
      refNormal: new THREE.Vector3(1, 0, 0),
      // Flatten the bottom sole plane slightly while rounding the top vamp
      profileFn: (_t, theta) => (Math.sin(theta) < 0 ? 0.78 : 1.06),
      capBulgeStart: 0.25,
      capBulgeEnd: 0.55,
    }
  );
  tmpGeos.push(lastGeo);
  g.add(new THREE.Mesh(lastGeo, mat));

  // 2. Sculpted heel (curved French stiletto/kitten heel for women, stacked leather heel for men)
  if (isFem) {
    const heelPts = [
      new THREE.Vector3(0, heelH + 0.012, -0.036),
      new THREE.Vector3(0, heelH * 0.52, -0.044),
      new THREE.Vector3(0, 0.002, -0.046),
    ];
    const hGeo = loftClosedSplineTube(
      heelPts,
      lowDetail ? 2 : 5,
      lowDetail ? 6 : 8,
      (t) => {
        const topR = kind === 'heel' ? 0.017 : 0.022;
        const botR = kind === 'heel' ? 0.0085 : 0.015;
        const r = THREE.MathUtils.lerp(topR, botR, Math.pow(t, 0.75));
        return [r, r * 1.12];
      },
      { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.1, capBulgeEnd: 0.05 }
    );
    tmpGeos.push(hGeo);
    g.add(new THREE.Mesh(hGeo, mat));

    if (!lowDetail) {
      // Curved rear heel counter rim embracing the Achilles tendon smoothly
      const counterPts = [
        new THREE.Vector3(-0.026, heelH + 0.028, 0.006),
        new THREE.Vector3(-0.028, heelH + 0.042, -0.036),
        new THREE.Vector3(0, heelH + 0.048, -0.054),
        new THREE.Vector3(0.028, heelH + 0.042, -0.036),
        new THREE.Vector3(0.026, heelH + 0.028, 0.006),
      ];
      const counterGeo = loftClosedSplineTube(
        counterPts,
        8,
        6,
        (t) => {
          const m = 0.55 + 0.45 * Math.sin(t * Math.PI);
          return [0.0055 * m, 0.014 * m];
        },
        { refNormal: new THREE.Vector3(0, 1, 0), capBulgeStart: 0.3, capBulgeEnd: 0.3 }
      );
      tmpGeos.push(counterGeo);
      g.add(new THREE.Mesh(counterGeo, mat));
    }
  } else {
    // Stacked contoured leather heel + raised oxford/boot lacing vamp placket
    const heelPts = [
      new THREE.Vector3(0, heelH + 0.012, -0.03),
      new THREE.Vector3(0, 0.002, -0.032),
    ];
    const hGeo = loftClosedSplineTube(
      heelPts,
      lowDetail ? 2 : 3,
      lowDetail ? 6 : 10,
      () => [kind === 'boot' ? 0.044 : 0.039, kind === 'boot' ? 0.044 : 0.038],
      { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.05, capBulgeEnd: 0.05 }
    );
    tmpGeos.push(hGeo);
    g.add(new THREE.Mesh(hGeo, mat));

    if (!lowDetail) {
      // Sculpted raised vamp lacing ridge & tongue contour along upper instep
      const lacePts = [
        new THREE.Vector3(0, heelH + 0.068, 0.018),
        new THREE.Vector3(0, heelH + 0.046, 0.058),
        new THREE.Vector3(0, 0.038, 0.098),
      ];
      const laceGeo = loftClosedSplineTube(
        lacePts,
        5,
        8,
        (t) => [THREE.MathUtils.lerp(0.022, 0.014, t), THREE.MathUtils.lerp(0.011, 0.007, t)],
        { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.25, capBulgeEnd: 0.3 }
      );
      tmpGeos.push(laceGeo);
      g.add(new THREE.Mesh(laceGeo, mat));
    }
  }

  // 3. Contoured sole welt under forefoot (touches y = 0.0 cleanly)
  if (!lowDetail) {
    const solePts = [
      new THREE.Vector3(0, 0.007, 0.035),
      new THREE.Vector3(0, 0.007, lenZ * 0.65),
      new THREE.Vector3(0, 0.008, lenZ * 0.96),
    ];
    const soleGeo = loftClosedSplineTube(
      solePts,
      5,
      8,
      (t) => {
        const w = (isFem ? 0.032 : kind === 'boot' ? 0.048 : 0.042) * (1 - 0.55 * Math.pow(t, 1.8));
        return [w, kind === 'boot' ? 0.01 : 0.007];
      },
      { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.12, capBulgeEnd: 0.25 }
    );
    tmpGeos.push(soleGeo);
    g.add(new THREE.Mesh(soleGeo, mat));
  }

  // 4. Sculpted boot ankle shaft + rolled padded collar cuff for country leather boots
  if (kind === 'boot') {
    const shaftPts = [
      new THREE.Vector3(0, 0.035, -0.006),
      new THREE.Vector3(0, 0.095, -0.008),
      new THREE.Vector3(0, 0.155, -0.006),
    ];
    const shaftGeo = loftClosedSplineTube(
      shaftPts,
      lowDetail ? 3 : 6,
      lowDetail ? 7 : 10,
      (t) => {
        const collarRoll = gaussian(t, 0.95, 0.08) * 0.0045;
        return [
          THREE.MathUtils.lerp(0.048, 0.045, t) + collarRoll,
          THREE.MathUtils.lerp(0.055, 0.049, t) + collarRoll,
        ];
      },
      { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.1, capBulgeEnd: 0.1 }
    );
    tmpGeos.push(shaftGeo);
    g.add(new THREE.Mesh(shaftGeo, mat));
  }

  const baked = bakeGroupToParts(g, (geo) => geo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
  mat.dispose();
  return baked[0].geo;
}

/**
 * Sculpted anatomical bare feminine instep & arched foot dorsum rising cleanly out of a low-cut
 * pump or evening heel and bridging seamlessly into the bare sculpted ankle (zero ankle-into-block seam!).
 */
function createSculptedInstepGeo(kind: 'heel' | 'pump'): THREE.BufferGeometry {
  const heelH = kind === 'heel' ? 0.064 : 0.038;
  const pts = [
    new THREE.Vector3(0, heelH + 0.058, -0.006), // blends seamlessly up into lower bare ankle!
    new THREE.Vector3(0, heelH + 0.036, 0.006),  // anterior ankle / talus curve
    new THREE.Vector3(0, heelH * 0.62 + 0.028, 0.044), // graceful arched foot dorsum
    new THREE.Vector3(0, 0.028, 0.095),          // tucks smoothly inside the shoe vamp/toe box!
  ];
  return loftClosedSplineTube(
    pts,
    8,
    10,
    (t) => {
      const rx = THREE.MathUtils.lerp(0.0255, 0.022, t) + gaussian(t, 0.52, 0.22) * 0.003;
      const rz = THREE.MathUtils.lerp(0.027, 0.0155, Math.pow(t, 0.85));
      return [rx, rz];
    },
    { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.2, capBulgeEnd: 0.25 }
  );
}

/**
 * Non-primitive sculpted hair with flowing spline-swept 3D curls, Marcel finger-waves,
 * coiled chignon braid, or side-parted pomade waves.
 */
function createSculptedHairWithWavesGeo(
  style: 'marcel' | 'bun' | 'mens',
  lowDetail = false
): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const tmpGeos: THREE.BufferGeometry[] = [];

  // 1. Base contoured cranial hair shell (strictly clearing the sculpted face!)
  const base = new THREE.SphereGeometry(1, lowDetail ? 12 : 22, lowDetail ? 9 : 16);
  const pos = base.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    const scaleX = style === 'mens' ? 0.089 : style === 'marcel' ? 0.084 : 0.082;
    const scaleY = style === 'mens' ? 0.118 : 0.114;
    const scaleZ = style === 'mens' ? 0.117 : style === 'marcel' ? 0.111 : 0.109;

    let x = ux * scaleX;
    let y = uy * scaleY;
    let z = uz * scaleZ;

    // Carve natural lowered hairline (yN ≈ 0.72–0.74, ~20–29 mm above brows) framing forehead & temples
    const hairlineY = style === 'mens' ? 0.4 : style === 'marcel' ? 0.37 : 0.39;
    if (uz > 0.08 && uy < hairlineY + 0.12) {
      const poleClear = smoothstep(-0.82, -0.35, uy);
      const cut =
        smoothstep(0.08, 0.44, uz) * smoothstep(hairlineY + 0.12, hairlineY - 0.14, uy) * poleClear;
      z -= 0.052 * cut * uz;
      x *= 1.0 - 0.16 * cut;
    }

    if (style === 'marcel') {
      // Sculpted 1930s Marcel finger-wave ripples along temples and tucked chin-length bob
      const waveZone = smoothstep(0.42, -0.35, uy) * smoothstep(0.42, -0.25, uz);
      const ripple = Math.sin(uy * 28.0 + Math.abs(ux) * 5.0) * 0.0062 * waveZone;
      x += Math.sign(ux) * ripple;
      z += ripple * 0.55;
      if (uy < -0.15) {
        const poleFade = smoothstep(-1.0, -0.55, uy);
        const drop = smoothstep(-0.15, -0.65, uy) * smoothstep(0.38, -0.2, uz) * poleFade;
        y -= 0.015 * drop;
        const tuck = smoothstep(-0.55, -0.95, uy);
        x *= 1.0 + 0.08 * drop - 0.2 * tuck;
        z -= 0.009 * drop;
      }
      const partLift = gaussian(ux, -0.28, 0.34) * smoothstep(0.35, 0.9, uy);
      y += 0.009 * partLift;
    } else if (style === 'bun') {
      // Smoothly combed swept-back hair with subtle parting groove
      const partGroove = gaussian(ux, 0.0, 0.09) * smoothstep(0.32, 0.85, uy) * smoothstep(-0.2, 0.6, uz);
      y -= 0.004 * partGroove;
      if (uy < -0.25) {
        const taper = smoothstep(-0.25, -0.85, uy);
        x *= 1.0 - 0.26 * taper;
        z *= 1.0 - 0.16 * taper;
      }
    } else {
      // Gentleman's 1930s pomade sweep with crisp side-part line and tapered nape
      const partGroove = gaussian(ux, -0.38, 0.08) * smoothstep(0.28, 0.82, uy) * smoothstep(-0.1, 0.65, uz);
      const pomadeWave = gaussian(ux, 0.24, 0.34) * smoothstep(0.3, 0.86, uy) * smoothstep(-0.25, 0.55, uz);
      y += 0.0095 * pomadeWave - 0.0045 * partGroove;
      if (uy < -0.18) {
        const taper = smoothstep(-0.18, -0.78, uy);
        x *= 1.0 - 0.3 * taper;
        z *= 1.0 - 0.24 * taper;
        y += 0.016 * taper;
      }
    }

    pos.setXYZ(i, x, y, z);
  }
  base.computeVertexNormals();
  stitchSmoothSeamNormals(base);
  tmpGeos.push(base);
  g.add(new THREE.Mesh(base, mat));

  if (lowDetail) {
    if (style === 'bun') {
      const bunBall = new THREE.SphereGeometry(0.044, 8, 6);
      bunBall.scale(1.05, 0.92, 0.88);
      tmpGeos.push(bunBall);
      const bunMesh = new THREE.Mesh(bunBall, mat);
      bunMesh.position.set(0, -0.024, -0.112);
      g.add(bunMesh);
    }
    const baked = bakeGroupToParts(g, (geo) => geo);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    mat.dispose();
    return baked[0].geo;
  }

  // 2. Sculpted spline-swept 3D hair wave locks & curls!
  const addLock = (pts: THREE.Vector3[], rxMax: number, rzMax: number, segs = 8) => {
    const lockGeo = loftClosedSplineTube(
      pts,
      segs,
      6,
      (t) => {
        const env = Math.sin(t * Math.PI);
        const w = 0.25 + 0.75 * Math.pow(env, 0.65);
        return [rxMax * w, rzMax * w];
      },
      { capBulgeStart: 0.4, capBulgeEnd: 0.5 }
    );
    tmpGeos.push(lockGeo);
    g.add(new THREE.Mesh(lockGeo, mat));
  };

  if (style === 'marcel') {
    // Swept side-part bang wave draping gracefully across the lowered forehead hairline
    addLock(
      [
        new THREE.Vector3(-0.046, 0.084, 0.072),
        new THREE.Vector3(0.015, 0.072, 0.095),
        new THREE.Vector3(0.068, 0.048, 0.076),
        new THREE.Vector3(0.092, 0.006, 0.034),
      ],
      0.019,
      0.012
    );
    // Cascading Marcel S-wave side curls hugging cheeks & tucked under jaw
    for (const side of [-1, 1] as const) {
      addLock(
        [
          new THREE.Vector3(side * 0.072, 0.064, 0.052),
          new THREE.Vector3(side * 0.094, 0.018, 0.02),
          new THREE.Vector3(side * 0.088, -0.036, 0.028),
          new THREE.Vector3(side * 0.068, -0.084, -0.008),
          new THREE.Vector3(side * 0.032, -0.096, -0.058),
        ],
        0.021,
        0.015
      );
      addLock(
        [
          new THREE.Vector3(side * 0.064, 0.045, -0.045),
          new THREE.Vector3(side * 0.084, -0.015, -0.055),
          new THREE.Vector3(side * 0.062, -0.078, -0.078),
          new THREE.Vector3(side * 0.016, -0.095, -0.095),
        ],
        0.022,
        0.016
      );
    }
  } else if (style === 'bun') {
    // Swept side temple hair bands flowing cleanly from the lowered hairline into a coiled helical chignon bun!
    for (const side of [-1, 1] as const) {
      addLock(
        [
          new THREE.Vector3(side * 0.042, 0.07, 0.072),
          new THREE.Vector3(side * 0.085, 0.032, 0.024),
          new THREE.Vector3(side * 0.078, -0.012, -0.052),
          new THREE.Vector3(side * 0.028, -0.028, -0.104),
        ],
        0.018,
        0.013
      );
    }
    // Coiled helical braid spiral forming the sculpted chignon bun at the nape
    const coilPts: THREE.Vector3[] = [];
    for (let k = 0; k <= 12; k++) {
      const a = (k / 12) * Math.PI * 3.1;
      const r = THREE.MathUtils.lerp(0.042, 0.01, k / 12);
      coilPts.push(
        new THREE.Vector3(
          Math.cos(a) * r,
          -0.024 + Math.sin(a) * r * 0.88,
          -0.105 - (k / 12) * 0.026
        )
      );
    }
    addLock(coilPts, 0.019, 0.016, 14);
  } else {
    // Gentleman's sculpted pomade sweep wave framing the lowered hairline, right temple flow & natural sideburns
    addLock(
      [
        new THREE.Vector3(-0.034, 0.092, 0.068),
        new THREE.Vector3(0.024, 0.096, 0.084),
        new THREE.Vector3(0.074, 0.078, 0.05),
        new THREE.Vector3(0.088, 0.042, -0.022),
      ],
      0.019,
      0.013
    );
    addLock(
      [
        new THREE.Vector3(-0.054, 0.082, 0.052),
        new THREE.Vector3(-0.082, 0.054, 0.018),
        new THREE.Vector3(-0.084, 0.016, -0.04),
      ],
      0.015,
      0.011
    );
    // Crisp sculpted sideburns framing temples just ahead of ears
    for (const side of [-1, 1] as const) {
      addLock(
        [
          new THREE.Vector3(side * 0.076, 0.032, 0.018),
          new THREE.Vector3(side * 0.077, 0.002, 0.015),
          new THREE.Vector3(side * 0.072, -0.022, 0.01),
        ],
        0.0085,
        0.0065,
        5
      );
    }
  }

  const baked = bakeGroupToParts(g, (geo) => geo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
  mat.dispose();
  return baked[0].geo;
}

/**
 * Anatomically sculpted feminine bodice/torso with domed sloped shoulders (no flat cylinder top!),
 * distinct dual bust mounds, sternum valley, delto-pectoral groove, clavicles/collarbone contour,
 * narrow natural waist, back scapulae, and lumbar curve.
 */
function createSculptedFeminineBodiceGeo(
  yBot: number,
  yTop: number,
  waistR: number,
  bustR: number,
  shoulderR: number,
  sweetheartCut = false,
  segsR = 28,
  segsH = 20
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(1, 1, yTop - yBot, segsR, segsH, false);
  geo.translate(0, (yTop + yBot) * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    const t = Math.max(0, Math.min(1, (py - yBot) / (yTop - yBot)));
    if (r < 1e-4) {
      if (t > 0.99) pos.setXYZ(i, 0, py + (sweetheartCut ? -0.004 : 0.016), -0.004);
      continue;
    }
    const ux = px / r;
    const uz = pz / r;

    let rx: number;
    let rz: number;
    if (t < 0.28) {
      const k = smoothstep(0.0, 0.28, t);
      rx = THREE.MathUtils.lerp(waistR * 1.24, waistR, k);
      rz = THREE.MathUtils.lerp(waistR * 0.9, waistR * 0.7, k);
    } else if (t < 0.68) {
      const k = smoothstep(0.28, 0.68, t);
      rx = THREE.MathUtils.lerp(waistR, bustR, k);
      rz = THREE.MathUtils.lerp(waistR * 0.7, bustR * 0.74, k);
    } else if (t < 0.87) {
      // Broaden smoothly into full anatomical biacromial shoulder crest right at deltoid sockets
      const k = smoothstep(0.68, 0.87, t);
      rx = THREE.MathUtils.lerp(bustR, shoulderR * 1.05, k);
      rz = THREE.MathUtils.lerp(bustR * 0.74, shoulderR * 0.57, k);
    } else {
      // Convex trapezius-clavicle shoulder yoke arching smoothly inward into the neck base (no flat cylinder rim!)
      const u = (t - 0.87) / 0.13;
      const dome = Math.pow(Math.max(0.0, 1.0 - u * u), 0.58);
      const neckRx = sweetheartCut ? shoulderR * 0.72 : 0.068;
      const neckRz = sweetheartCut ? shoulderR * 0.44 : 0.056;
      rx = THREE.MathUtils.lerp(neckRx, shoulderR * 1.05, dome);
      rz = THREE.MathUtils.lerp(neckRz, shoulderR * 0.57, dome);
    }

    let x = ux * rx * r;
    let y = py;
    let z = uz * rz * r;

    // Anatomical shoulder slope: elevated trapezius near neck, sloping gracefully (~16 deg) to rounded acromion!
    if (t > 0.74) {
      const topMask = smoothstep(0.74, 1.0, t);
      const trapLift = gaussian(ux, 0, 0.42) * 0.015 * topMask;
      const acromionSlope = (0.032 * ux * ux + 0.01 * uz * uz) * topMask * r;
      y += trapLift - acromionSlope;
    }

    // Subtle anterior axillary fold (pectoral-to-shoulder bridge) & posterior scapular-deltoid tie-in
    const axillaEnv = gaussian(t, 0.82, 0.075) * gaussian(Math.abs(ux), 0.86, 0.18) * r;
    if (uz > 0.05) {
      z += 0.0065 * axillaEnv * smoothstep(0.05, 0.55, uz);
    } else if (uz < -0.05) {
      z -= 0.0055 * axillaEnv * smoothstep(-0.05, -0.55, uz);
    }

    // Anatomical dual-mound bust contour + sternum valley + delto-pectoral hollow (+Z)
    if (uz > 0.1) {
      const bustY = gaussian(t, 0.62, 0.15);
      const mound = gaussian(Math.abs(ux), 0.42, 0.28);
      const sternum = gaussian(ux, 0, 0.14) * bustY;
      const fMask = smoothstep(0.1, 0.65, uz);
      z += (0.044 * bustY * mound - 0.011 * sternum) * fMask * r;
      const underBust = gaussian(t, 0.36, 0.1) * fMask;
      z -= 0.0085 * underBust * r;

      // Sculpted collarbone (clavicle) ridge & delto-pectoral hollow near upper chest
      const clav = gaussian(t, 0.9, 0.05) * gaussian(Math.abs(ux), 0.46, 0.28) * fMask;
      const deltoPec = gaussian(t, 0.82, 0.07) * gaussian(Math.abs(ux), 0.76, 0.15) * fMask;
      z += (0.0075 * clav - 0.0045 * deltoPec) * r;

      // Curved sweetheart neckline dip on evening gown bodice
      if (sweetheartCut && t > 0.76) {
        const dip = smoothstep(0.76, 1.0, t) * fMask * (0.056 * gaussian(ux, 0, 0.35) + 0.024);
        y -= dip;
      }
    } else if (uz < -0.1) {
      const bMask = smoothstep(-0.1, -0.7, uz);
      const lumbar = gaussian(t, 0.3, 0.18) * bMask;
      const scap = gaussian(t, 0.74, 0.13) * gaussian(Math.abs(ux), 0.42, 0.24) * bMask;
      const spine = gaussian(ux, 0, 0.14) * smoothstep(0.15, 0.85, t) * bMask;
      z += (0.017 * lumbar - 0.0075 * scap + 0.0075 * spine) * r;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Anatomically sculpted bare upper chest / décolletage for strapless & sweetheart evening gowns.
 * Intentionally flat across the anterior sternum/manubrium (zero bust mounds — the bust belongs
 * strictly to the gown bodice below), with subtle clavicles, suprasternal hollow, delto-pectoral
 * transition, and smoothly domed sloped shoulders tapering seamlessly into the neck base.
 */
function createSculptedDecolletageGeo(
  yBot: number,
  yTop: number,
  shoulderR: number,
  segsR = 26,
  segsH = 14
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(1, 1, yTop - yBot, segsR, segsH, false);
  geo.translate(0, (yTop + yBot) * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    const t = Math.max(0, Math.min(1, (py - yBot) / (yTop - yBot)));
    if (r < 1e-4) {
      if (t > 0.99) pos.setXYZ(i, 0, py + 0.014, -0.004);
      continue;
    }
    const ux = px / r;
    const uz = pz / r;

    // Flat, slender upper-thorax profile that tucks cleanly inside the sweetheart bodice below
    // and arches smoothly across the clavicles & trapezius into the neck collar above.
    let rx: number;
    let rz: number;
    if (t < 0.54) {
      const k = smoothstep(0.0, 0.54, t);
      rx = THREE.MathUtils.lerp(shoulderR * 0.84, shoulderR * 1.04, k);
      rz = THREE.MathUtils.lerp(0.084, 0.078, k);
    } else {
      const u = (t - 0.54) / 0.46;
      const dome = Math.pow(Math.max(0.0, 1.0 - u * u), 0.58);
      rx = THREE.MathUtils.lerp(0.068, shoulderR * 1.04, dome);
      rz = THREE.MathUtils.lerp(0.056, 0.078, dome);
    }

    let x = ux * rx * r;
    let y = py;
    let z = uz * rz * r;

    // Anatomical shoulder slope: elevated trapezius near neck, sloping gracefully (~16 deg) to rounded acromion
    if (t > 0.42) {
      const topMask = smoothstep(0.42, 1.0, t);
      const trapLift = gaussian(ux, 0, 0.42) * 0.015 * topMask;
      const acromionSlope = (0.032 * ux * ux + 0.01 * uz * uz) * topMask * r;
      y += trapLift - acromionSlope;
    }

    // Subtle axillary tie-in at shoulder sockets
    const axillaEnv = gaussian(t, 0.56, 0.14) * gaussian(Math.abs(ux), 0.86, 0.18) * r;
    if (uz > 0.05) {
      z += 0.004 * axillaEnv * smoothstep(0.05, 0.55, uz);
    } else if (uz < -0.05) {
      z -= 0.004 * axillaEnv * smoothstep(-0.05, -0.55, uz);
    }

    if (uz > 0.1) {
      const fMask = smoothstep(0.1, 0.68, uz);
      // Planar upper chest wall (manubrium / flat décolletage) — strictly no breast protrusion!
      const flatPlane = gaussian(ux, 0, 0.52) * (1 - 0.45 * t) * fMask;
      z -= 0.0065 * flatPlane * r;

      // Delicate collarbone (clavicle) ridges, suprasternal hollow & subtle delto-pectoral groove
      const clav = gaussian(t, 0.72, 0.09) * gaussian(Math.abs(ux), 0.46, 0.26) * fMask;
      const sternalNotch = gaussian(t, 0.76, 0.09) * gaussian(ux, 0, 0.15) * fMask;
      const deltoPec = gaussian(t, 0.56, 0.13) * gaussian(Math.abs(ux), 0.76, 0.15) * fMask;
      z += (0.0045 * clav - 0.003 * sternalNotch - 0.0035 * deltoPec) * r;
    } else if (uz < -0.1) {
      const bMask = smoothstep(-0.1, -0.7, uz);
      const scap = gaussian(t, 0.46, 0.22) * gaussian(Math.abs(ux), 0.42, 0.24) * bMask;
      const spine = gaussian(ux, 0, 0.14) * smoothstep(0.05, 0.85, t) * bMask;
      z += (-0.006 * scap + 0.006 * spine) * r;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Sculpted pleated bias-cut or A-line skirt with 3-harmonic cloth drapery folds, weighted hem
 * fullness, and anatomical hip oval.
 */
function createSculptedSkirtGeo(
  yBot: number,
  yTop: number,
  hemRx: number,
  hipRx: number,
  waistRx: number,
  pleats: number,
  pleatDepth: number,
  hipT = 0.78,
  segsR = 30,
  segsH = 16
): THREE.BufferGeometry {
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
      const flare = Math.pow(1 - k, 1.38);
      rx = THREE.MathUtils.lerp(hipRx, hemRx, flare);
      zRatio = THREE.MathUtils.lerp(0.75, 0.92, flare);
    } else {
      const k = (t - hipT) / (1 - hipT);
      rx = THREE.MathUtils.lerp(hipRx, waistRx, smoothstep(0, 1, k));
      zRatio = THREE.MathUtils.lerp(0.75, 0.7, k);
    }

    // Three-harmonic natural bias-cut cloth gravity drapery folds + subtle hem flutter
    const pleatFade = smoothstep(0.95, 0.06, t);
    const pleat =
      1.0 +
      (Math.sin(ang * pleats) * 0.62 +
        Math.cos(ang * (pleats * 0.5 + 2) + 0.7) * 0.26 +
        Math.sin(ang * (pleats * 1.5 - 1) + 1.4) * 0.12) *
        pleatDepth *
        pleatFade;

    const hemWave = Math.sin(ang * pleats * 0.5 + 0.3) * 0.005 * smoothstep(0.18, 0.0, t);
    const x = (px / r) * rx * pleat * r;
    const z = (pz / r) * rx * zRatio * pleat * r;
    pos.setXYZ(i, x, py + hemWave, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Anatomically sculpted masculine tailored jacket/tuxedo/vest/overcoat torso with structured
 * biacromial shoulder yoke, natural trapezius slope, sculpted pectoral chest, sternum valley,
 * tapered waist, back scapulae, Savile Row dinner-jacket lapel-V recess & cutaway front hem.
 */
function createSculptedMensTorsoGeo(
  yBot: number,
  yTop: number,
  hemRx: number,
  waistRx: number,
  chestRx: number,
  isOvercoat: boolean,
  isTuxedo = false,
  segsR = 28,
  segsH = 22
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(1, 1, yTop - yBot, segsR, segsH, false);
  geo.translate(0, (yTop + yBot) * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    const t = Math.max(0, Math.min(1, (py - yBot) / (yTop - yBot)));
    if (r < 1e-4) {
      if (t > 0.99) pos.setXYZ(i, 0, py + 0.018, -0.005);
      continue;
    }
    const ux = px / r;
    const uz = pz / r;

    const waistT = isOvercoat ? 0.56 : 0.34;
    const shoulderPeakT = 0.87;
    const shoulderBroadRx = chestRx * (isTuxedo || isOvercoat ? 1.055 : 1.03);
    const shoulderBroadRz = chestRx * 0.65;
    let rx: number;
    let rz: number;
    if (t < waistT) {
      const k = smoothstep(0, waistT, t);
      rx = THREE.MathUtils.lerp(hemRx, waistRx, k);
      rz = THREE.MathUtils.lerp(hemRx * 0.78, waistRx * 0.71, k);
    } else if (t < shoulderPeakT) {
      const k = smoothstep(waistT, shoulderPeakT, t);
      // Slight lateral latissimus V-taper broadening solidly into structured acromion shoulder line
      rx = THREE.MathUtils.lerp(waistRx, shoulderBroadRx, Math.pow(k, 0.86));
      rz = THREE.MathUtils.lerp(waistRx * 0.71, shoulderBroadRz, k);
    } else {
      // Smooth convex Savile Row shoulder cap arching naturally along trapezius into collar root (no bottle-neck pinch!)
      const u = (t - shoulderPeakT) / (1.0 - shoulderPeakT);
      const dome = Math.pow(Math.max(0.0, 1.0 - u * u), 0.56);
      rx = THREE.MathUtils.lerp(0.084, shoulderBroadRx, dome);
      rz = THREE.MathUtils.lerp(0.068, shoulderBroadRz, dome);
    }

    let x = ux * rx * r;
    let y = py;
    let z = uz * rz * r;

    // Structured anatomical shoulder slope: strong trapezius near collar, gentle ~14 deg slope out to crisp acromion caps
    if (t > 0.76) {
      const topMask = smoothstep(0.76, 1.0, t);
      const trapLift = gaussian(ux, 0, 0.4) * 0.017 * topMask;
      const shoulderDrop = (0.032 * ux * ux + 0.011 * uz * uz) * topMask * r;
      // Subtle tailored shoulder pad elevation right at the lateral crest on jackets/tuxedos/overcoats
      const padCrest =
        (isTuxedo || isOvercoat ? 0.0085 : 0.005) *
        gaussian(Math.abs(ux), 0.86, 0.16) *
        gaussian(t, 0.88, 0.065) *
        r;
      y += trapLift - shoulderDrop + padCrest;
    }

    // Anterior pectoral-to-deltoid tie-in & posterior scapular-deltoid contour for seamless armhole transition
    const axillaEnv = gaussian(t, 0.84, 0.075) * gaussian(Math.abs(ux), 0.86, 0.18) * r;
    if (uz > 0.05) {
      z += 0.0075 * axillaEnv * smoothstep(0.05, 0.55, uz);
    } else if (uz < -0.05) {
      z -= 0.0065 * axillaEnv * smoothstep(-0.05, -0.55, uz);
    }

    if (uz > 0.15) {
      const fMask = smoothstep(0.15, 0.75, uz);
      const pec =
        gaussian(t, isOvercoat ? 0.76 : 0.7, 0.15) *
        gaussian(Math.abs(ux), 0.4, 0.32) *
        fMask;
      const sternum = gaussian(ux, 0, 0.14) * gaussian(t, isOvercoat ? 0.75 : 0.7, 0.14) * fMask;
      z += (0.019 * pec - 0.005 * sternum) * r;

      if (isTuxedo) {
        // Tailored dinner jacket upper V-opening recess so pleated dress shirt nests naturally inside lapels
        const vSpan = THREE.MathUtils.lerp(0.06, 0.34, smoothstep(0.42, 0.94, t));
        const vMask = smoothstep(0.42, 0.52, t) * smoothstep(vSpan + 0.12, vSpan * 0.4, Math.abs(ux)) * fMask;
        z -= 0.012 * vMask * r;

        // Crisp cutaway front quarters below the single waist button exposing evening cummerbund/trousers
        if (t < 0.38) {
          const cutT = smoothstep(0.38, 0.0, t);
          const cutW = THREE.MathUtils.lerp(0.04, 0.34, cutT);
          const cutMask = smoothstep(cutW + 0.1, cutW * 0.25, Math.abs(ux)) * smoothstep(0.3, 0.85, uz);
          y += 0.052 * cutMask * cutT * r;
          z -= 0.01 * cutMask * cutT * r;
        }
      }
    } else if (uz < -0.15) {
      const backMask = smoothstep(-0.15, -0.7, uz);
      const scap = gaussian(t, 0.74, 0.14) * gaussian(Math.abs(ux), 0.44, 0.26) * backMask;
      const spine = gaussian(ux, 0, 0.15) * smoothstep(waistT, 0.88, t) * backMask;
      const lumbar = gaussian(t, waistT, 0.15) * backMask;
      const vent = isTuxedo ? gaussian(ux, 0, 0.065) * smoothstep(0.32, 0.02, t) * backMask : 0;
      z += (-0.009 * scap + 0.005 * spine + 0.012 * lumbar + 0.0045 * vent) * r;
    }
    if (isOvercoat && t < 0.48) {
      const ang = Math.atan2(pz, px);
      const drape = 1.0 + Math.sin(ang * 8 + 0.4) * 0.03 * smoothstep(0.48, 0, t);
      x *= drape;
      z *= drape;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Anatomically sculpted masculine pelvis / tailored trouser hip & seat (replaces primitive cylinder!).
 * Features natural hip taper matching the torso waist, rounded posterior gluteal contour, tailored
 * flat front rise, and an arched saddle/crotch bridging seamlessly into both upper trouser legs.
 */
function createSculptedMensPelvisGeo(segsR = 22, segsH = 10): THREE.BufferGeometry {
  const h = 0.24;
  const geo = new THREE.CylinderGeometry(1, 1, h, segsR, segsH, false);
  geo.translate(0, 0.005, 0); // local y in [-0.115, +0.125]
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    const t = Math.max(0, Math.min(1, (py + 0.115) / h));
    if (r < 1e-4) {
      // Arch the central saddle bottom cap cleanly upward so no flat shelf hangs between legs
      if (t < 0.02) pos.setXYZ(i, 0, py + 0.026, -0.006);
      continue;
    }
    const ux = px / r;
    const uz = pz / r;

    // Smooth hip profile: rounded thigh-socket bottom -> full iliac hip -> tapered waist matching jacket
    const rx =
      t < 0.5
        ? THREE.MathUtils.lerp(0.168, 0.176, smoothstep(0, 0.5, t))
        : THREE.MathUtils.lerp(0.176, 0.158, smoothstep(0.5, 1.0, t));
    const rz =
      t < 0.5
        ? THREE.MathUtils.lerp(0.114, 0.126, smoothstep(0, 0.5, t))
        : THREE.MathUtils.lerp(0.126, 0.114, smoothstep(0.5, 1.0, t));

    let x = ux * rx * r;
    let y = py;
    let z = uz * rz * r;

    // Sculpted posterior gluteal fullness & subtle median cleft
    if (uz < -0.1) {
      const bMask = smoothstep(-0.1, -0.65, uz);
      const glute = gaussian(t, 0.42, 0.24) * gaussian(Math.abs(ux), 0.44, 0.32) * bMask;
      const cleft = gaussian(ux, 0, 0.14) * gaussian(t, 0.36, 0.22) * bMask;
      z += (-0.018 * glute + 0.007 * cleft) * r;
    }
    // Arched anatomical saddle curve rising between the legs at the bottom
    if (t < 0.32) {
      const botMask = smoothstep(0.32, 0.0, t);
      const centerArch = gaussian(ux, 0, 0.38);
      y += 0.024 * centerArch * botMask * r;
      // Gently taper front/back saddle thickness between thighs
      z *= 1.0 - 0.18 * centerArch * botMask;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Body-hugging sculpted leather belt or tailored satin waist sash (flat beveled strap conforming
 * smoothly to the torso/skirt waist oval — replaces round primitive TorusGeometry rings).
 */
function createBodyHuggingBandGeo(
  rx: number,
  rz: number,
  bandH: number,
  thickness: number
): THREE.BufferGeometry {
  const geo = new THREE.TorusGeometry(1, 1, 8, 24);
  geo.rotateX(Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz) || 1;
    const ux = px / r;
    const uz = pz / r;
    // Distance from major unit circle ring (in [-1, +1])
    const dr = r - 1;
    // Flatten outer/inner face slightly into a crisp tailored strap cross-section
    const flatR = Math.sign(dr) * Math.pow(Math.abs(dr), 0.72) * thickness;
    const flatY = Math.sign(py) * Math.pow(Math.abs(py), 0.72) * (bandH * 0.5);
    pos.setXYZ(i, ux * (rx + flatR), flatY, uz * (rz + flatR));
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Curved beveled chest panel (tuxedo shirt bib or tailored waistcoat front) bent seamlessly
 * to hug the pectoral chest cylinder and upper sternum slope with zero flat protruding corners.
 */
function createCurvedChestPanelGeo(
  w: number,
  h: number,
  thickness: number,
  bendX: number,
  topTiltBack: number
): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.min(0.016, hw * 0.35, hh * 0.25);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + cr, -hh);
  shape.lineTo(hw - cr, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  shape.lineTo(hw * 0.88, hh - cr);
  shape.quadraticCurveTo(hw * 0.88, hh, hw * 0.88 - cr, hh);
  shape.lineTo(-hw * 0.88 + cr, hh);
  shape.quadraticCurveTo(-hw * 0.88, hh, -hw * 0.88, hh - cr);
  shape.lineTo(-hw, -hh + cr);
  shape.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    curveSegments: 4,
    bevelEnabled: true,
    bevelThickness: 0.0035,
    bevelSize: 0.0035,
    bevelSegments: 1,
  });
  geo.center();
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const yn = (py + hh) / Math.max(0.01, h); // 0 bottom -> 1 top
    const curveBack = px * px * bendX + Math.max(0, yn - 0.45) * topTiltBack;
    pos.setXYZ(i, px, py, pz - curveBack);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Draped catenary pearl necklace composed of individual sculpted lustrous pearls hugging the
 * clavicle and décolletage curve (replaces floating rigid TorusGeometry rings!).
 */
function createDrapedPearlNecklaceGeo(
  neckRx: number,
  dropY: number,
  frontZ: number,
  backZ: number,
  beadCount: number,
  beadR: number
): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const beadGeo = new THREE.SphereGeometry(beadR, 7, 6);
  for (let i = 0; i < beadCount; i++) {
    const a = (i / beadCount) * Math.PI * 2; // 0 = front center (+Z), PI = back nape (-Z)
    const frontFactor = 0.5 + 0.5 * Math.cos(a); // 1 at front, 0 at back
    const x = Math.sin(a) * (neckRx * (0.92 + 0.14 * Math.sin(frontFactor * Math.PI)));
    const z = Math.cos(a) >= 0 ? Math.cos(a) * frontZ : Math.cos(a) * backZ;
    // Smooth catenary drape hanging naturally below collarbones in front & resting on nape behind
    const y = -dropY * Math.pow(frontFactor, 1.45);
    const bead = new THREE.Mesh(beadGeo, mat);
    bead.position.set(x, y, z);
    g.add(bead);
  }
  const baked = bakeGroupToParts(g, (geo) => geo);
  beadGeo.dispose();
  mat.dispose();
  return baked[0].geo;
}

/** Non-primitive beveled ExtrudeGeometry tailored lapel (peak or notched), curved smoothly to hug chest. */
function createExtrudedLapelGeo(side: 1 | -1, isPeak: boolean): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Local 2D: x grows outward along `side`, y from waist button (0) to shoulder collar (0.315)
  const s = side;
  shape.moveTo(0, 0);
  if (isPeak) {
    // Sweeping 1930s Art Deco Savile Row satin peak lapel framing the pleated dress shirt V
    shape.quadraticCurveTo(s * 0.012, 0.14, s * 0.036, 0.315);
    shape.lineTo(s * 0.068, 0.305);
    shape.lineTo(s * 0.098, 0.252); // dramatic upward peak point
    shape.lineTo(s * 0.064, 0.214); // sharp tailored gorge notch
    shape.lineTo(s * 0.076, 0.186);
    shape.quadraticCurveTo(s * 0.048, 0.088, 0, 0);
  } else {
    shape.lineTo(s * 0.014, 0.305);
    shape.lineTo(s * 0.056, 0.295);
    shape.lineTo(s * 0.068, 0.238);
    shape.lineTo(s * 0.048, 0.222); // classic suit notch
    shape.lineTo(s * 0.072, 0.205);
    shape.quadraticCurveTo(s * 0.046, 0.095, 0, 0);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.012,
    curveSegments: 5,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.0035,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -0.006);
  // Gently bend lapel inward around chest cylinder & up over collarbone
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const curveBack = px * px * 2.5 + Math.max(0, py - 0.16) * 0.14;
    pos.setXYZ(i, px, py, pz - curveBack);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted pleated silk bow tie (curved double wings + 3D raised central pinched knot). */
function createSculptedBowTieGeo(): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const tmpGeos: THREE.BufferGeometry[] = [];

  const shape = new THREE.Shape();
  shape.moveTo(-0.05, 0.02);
  shape.quadraticCurveTo(-0.016, 0.007, 0, 0.009);
  shape.quadraticCurveTo(0.016, 0.007, 0.05, 0.02);
  shape.quadraticCurveTo(0.057, 0, 0.05, -0.02);
  shape.quadraticCurveTo(0.016, -0.007, 0, -0.009);
  shape.quadraticCurveTo(-0.016, -0.007, -0.05, -0.02);
  shape.quadraticCurveTo(-0.057, 0, -0.05, 0.02);
  const wingGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.01,
    curveSegments: 5,
    bevelEnabled: true,
    bevelThickness: 0.0038,
    bevelSize: 0.0028,
    bevelSegments: 1,
  });
  wingGeo.translate(0, 0, -0.005);
  const pos = wingGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    // Curve wings smoothly back around neck & sculpt horizontal silk pinch dimple
    const dimple = gaussian(Math.abs(px), 0.022, 0.014) * gaussian(py, 0, 0.008) * 0.003;
    pos.setZ(i, pz - px * px * 3.1 - dimple);
  }
  wingGeo.computeVertexNormals();
  tmpGeos.push(wingGeo);
  g.add(new THREE.Mesh(wingGeo, mat));

  // Crisp sculpted central silk knot wrapping the pinch
  const knotGeo = createRoundedBagGeo(0.018, 0.023, 0.019, 0.005);
  tmpGeos.push(knotGeo);
  const knot = new THREE.Mesh(knotGeo, mat);
  knot.position.set(0, 0, 0.0025);
  g.add(knot);

  const baked = bakeGroupToParts(g, (geo) => geo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
  mat.dispose();
  return baked[0].geo;
}

/** Sculpted draped necktie with tapered diamond blade hugging the chest curve. */
function createSculptedNecktieGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.016, 0.015);
  shape.lineTo(0.016, 0.015);
  shape.lineTo(0.011, -0.018);
  shape.lineTo(0.026, -0.255);
  shape.lineTo(0, -0.295);
  shape.lineTo(-0.026, -0.255);
  shape.lineTo(-0.011, -0.018);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.008,
    curveSegments: 3,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.0025,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -0.004);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    // Subtle chest curve outward over sternum and tucking slightly at waist
    const chestCurve = Math.sin(Math.min(1, Math.max(0, -py / 0.29)) * Math.PI) * 0.011;
    pos.setZ(i, pos.getZ(i) + chestCurve);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted curved collar wrapping smoothly around the neck: high at back nape, dipping cleanly into front V. */
function createSculptedCollarGeo(feminine: boolean): THREE.BufferGeometry {
  const r = feminine ? 0.068 : 0.078;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const a = THREE.MathUtils.lerp(-Math.PI * 0.82, Math.PI * 0.82, i / 12);
    // a = 0 is BACK nape (-Z) -> high (+0.022); |a| -> 0.82*PI is FRONT V-opening (+Z) -> dips down (-0.018)
    const napeHeight = Math.cos(a) * 0.022;
    pts.push(new THREE.Vector3(Math.sin(a) * r, napeHeight, -Math.cos(a) * r * 0.94));
  }
  return loftClosedSplineTube(
    pts,
    14,
    6,
    (t) => {
      const tip = Math.sin(t * Math.PI);
      return [0.0085 + 0.0055 * tip, 0.02 + 0.007 * tip];
    },
    { refNormal: new THREE.Vector3(0, 1, 0), capBulgeStart: 0.3, capBulgeEnd: 0.3 }
  );
}

/**
 * Formal 1930s wing-tip tuxedo dress collar: crisp standing starched collar band around the neck
 * with two folded triangular wing points flaring neatly on either side of the silk bow tie.
 */
function createWingTipCollarGeo(): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const tmpGeos: THREE.BufferGeometry[] = [];

  // 1. High standing starched collar band hugging the upper neck smoothly
  const bandPts: THREE.Vector3[] = [];
  const r = 0.071;
  for (let i = 0; i <= 14; i++) {
    const a = THREE.MathUtils.lerp(-Math.PI * 0.88, Math.PI * 0.88, i / 14);
    const y = Math.cos(a) * 0.014;
    bandPts.push(new THREE.Vector3(Math.sin(a) * r, y, -Math.cos(a) * r * 0.94));
  }
  const bandGeo = loftClosedSplineTube(
    bandPts,
    16,
    6,
    () => [0.0065, 0.022],
    { refNormal: new THREE.Vector3(0, 1, 0), capBulgeStart: 0.2, capBulgeEnd: 0.2 }
  );
  tmpGeos.push(bandGeo);
  g.add(new THREE.Mesh(bandGeo, mat));

  // 2. Crisp folded triangular wing-collar tips turning out at front left & right of bow tie
  for (const side of [-1, 1] as const) {
    const s = side;
    const wing = new THREE.Shape();
    wing.moveTo(0, 0.015);
    wing.lineTo(s * 0.036, 0.012);
    wing.lineTo(s * 0.028, -0.014);
    wing.lineTo(0, -0.004);
    wing.closePath();
    const wGeo = new THREE.ExtrudeGeometry(wing, {
      depth: 0.004,
      curveSegments: 2,
      bevelEnabled: true,
      bevelThickness: 0.0018,
      bevelSize: 0.0015,
      bevelSegments: 1,
    });
    wGeo.translate(0, 0, -0.002);
    const mesh = new THREE.Mesh(wGeo, mat);
    mesh.position.set(s * 0.022, -0.004, 0.068);
    mesh.rotation.set(0.16, -s * 0.36, -s * 0.14);
    tmpGeos.push(wGeo);
    g.add(mesh);
  }

  const baked = bakeGroupToParts(g, (geo) => geo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
  mat.dispose();
  return baked[0].geo;
}

/**
 * Continuous lustrous silk-satin tuxedo jacket collar roll wrapping smoothly around the nape
 * behind the wing collar and flowing directly into the upper peak lapels.
 */
function createTuxedoSatinCollarRollGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const r = 0.085;
  for (let i = 0; i <= 12; i++) {
    const a = THREE.MathUtils.lerp(-Math.PI * 0.72, Math.PI * 0.72, i / 12);
    const y = Math.cos(a) * 0.022 - 0.006;
    pts.push(new THREE.Vector3(Math.sin(a) * r, y, -Math.cos(a) * r * 0.94));
  }
  return loftClosedSplineTube(
    pts,
    14,
    8,
    (t) => {
      const m = 0.68 + 0.32 * Math.sin(t * Math.PI);
      return [0.0095 * m, 0.02 * m];
    },
    { refNormal: new THREE.Vector3(0, 1, 0), capBulgeStart: 0.25, capBulgeEnd: 0.25 }
  );
}

/**
 * Sculpted vertically-pleated marcella evening dress shirt front tapered strictly inside the
 * tuxedo satin peak lapels, curved seamlessly around the sternum and upper chest.
 */
function createTuxedoShirtFrontGeo(): THREE.BufferGeometry {
  const Nu = 18;
  const Nv = 10;
  const thickness = 0.012;
  const cols = Nu + 1;
  const faceVerts = cols * (Nv + 1);
  const positions = new Float32Array(faceVerts * 2 * 3);
  const uvs = new Float32Array(faceVerts * 2 * 2);

  for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
    const zOff = sideIdx === 0 ? 0 : -thickness;
    for (let j = 0; j <= Nv; j++) {
      const v = j / Nv; // 0 = waist button, 1 = wing collar base
      const y = THREE.MathUtils.lerp(-0.155, 0.16, v);
      // Taper V-width smoothly from narrow waist tip (0.036) up to chest/collar (0.072)
      const halfW = THREE.MathUtils.lerp(0.034, 0.072, smoothstep(0.0, 0.85, v));
      for (let i = 0; i <= Nu; i++) {
        const u = i / Nu; // 0..1 across width
        const xNorm = u * 2 - 1;
        const x = xNorm * halfW;
        // 7 fine crisp vertical marcella dress-shirt pleats across the front face
        const pleat =
          sideIdx === 0
            ? Math.cos(xNorm * Math.PI * 7) * 0.0022 * smoothstep(1.0, 0.72, Math.abs(xNorm))
            : 0;
        // Hug the curved pectoral chest & upper sternum taper smoothly
        const chestCurve = -x * x * 2.4 - Math.max(0, v - 0.45) * 0.038;
        const idx = sideIdx * faceVerts + j * cols + i;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = chestCurve + pleat + zOff;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;
      }
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < Nv; j++) {
    for (let i = 0; i < Nu; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols + 1;
      const d = a + cols;
      indices.push(a, b, c, a, c, d);
      const ai = faceVerts + a;
      const bi = faceVerts + b;
      const ci = faceVerts + c;
      const di = faceVerts + d;
      indices.push(ai, ci, bi, ai, di, ci);
    }
  }
  for (let i = 0; i < Nu; i++) {
    const a = i;
    const b = i + 1;
    indices.push(a, faceVerts + b, b, a, faceVerts + a, faceVerts + b);
    const ta = Nv * cols + i;
    const tb = ta + 1;
    indices.push(ta, tb, faceVerts + tb, ta, faceVerts + tb, faceVerts + ta);
  }
  for (let j = 0; j < Nv; j++) {
    const la = j * cols;
    const lb = la + cols;
    indices.push(la, lb, faceVerts + lb, la, faceVerts + lb, faceVerts + la);
    const ra = j * cols + Nu;
    const rb = ra + cols;
    indices.push(ra, faceVerts + rb, rb, ra, faceVerts + ra, faceVerts + rb);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Sculpted 4-pleat silk satin cummerbund wrapping snugly around the gentleman's tuxedo waist.
 */
function createPleatedCummerbundGeo(): THREE.BufferGeometry {
  const segsR = 26;
  const segsH = 12;
  const h = 0.088;
  const geo = new THREE.CylinderGeometry(1, 1, h, segsR, segsH, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    if (r < 1e-4) continue;
    const ux = px / r;
    const uz = pz / r;
    const t = Math.max(0, Math.min(1, (py + h * 0.5) / h));
    // Match tailored tuxedo waist oval cleanly + 4 horizontal upward-facing silk pleats!
    const pleat = 0.0042 * Math.sin(t * Math.PI * 8);
    const rx = THREE.MathUtils.lerp(0.165, 0.159, t) + pleat;
    const rz = THREE.MathUtils.lerp(0.119, 0.115, t) + pleat;
    // Slight front dip in cummerbund height so it frames the cutaway jacket hem gracefully
    const frontFull = smoothstep(0.15, 0.85, uz);
    const y = py * (0.86 + 0.18 * frontFull);
    pos.setXYZ(i, ux * rx * r, y, uz * rz * r);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/**
 * Sculpted low-cut U-front evening waistcoat (white-tie or formal black-tie vest) curving around
 * the waist with classic double-pointed bottom hem peeking cleanly inside the dinner jacket cutaway.
 */
function createEveningWaistcoatGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.095, 0.01);
  shape.lineTo(-0.052, -0.052); // left vest bottom point
  shape.lineTo(0, -0.022);      // center bottom V-notch
  shape.lineTo(0.052, -0.052);  // right vest bottom point
  shape.lineTo(0.095, 0.01);
  shape.lineTo(0.09, 0.165);
  shape.lineTo(0.056, 0.175);
  // Classic deep low-cut U-scoop exposing pleated marcella dress shirt & studs
  shape.quadraticCurveTo(0.044, 0.082, 0, 0.072);
  shape.quadraticCurveTo(-0.044, 0.082, -0.056, 0.175);
  shape.lineTo(-0.09, 0.165);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.012,
    curveSegments: 5,
    bevelEnabled: true,
    bevelThickness: 0.0035,
    bevelSize: 0.003,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -0.006);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const curveBack = px * px * 2.5 + Math.max(0, py - 0.06) * 0.045;
    pos.setXYZ(i, px, py, pz - curveBack);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Crisp 3-point folded silk pocket square tucked cleanly inside a tailored breast welt pocket. */
function createFoldedPocketSquareGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.025, 0);
  shape.lineTo(-0.019, 0.018);
  shape.lineTo(-0.009, 0.011);
  shape.lineTo(0, 0.025);
  shape.lineTo(0.01, 0.012);
  shape.lineTo(0.02, 0.019);
  shape.lineTo(0.025, 0);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.005,
    curveSegments: 2,
    bevelEnabled: true,
    bevelThickness: 0.0015,
    bevelSize: 0.0015,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -0.0025);
  return geo;
}

/** Sculpted multi-petal crimson silk rosebud boutonniere for the left tuxedo peak lapel. */
function createBoutonniereGeo(): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const budGeo = new THREE.SphereGeometry(0.0095, 8, 6);
  const petalGeo = new THREE.SphereGeometry(0.0075, 7, 5);
  petalGeo.scale(1.15, 0.9, 0.65);

  const bud = new THREE.Mesh(budGeo, mat);
  bud.scale.set(0.95, 1.05, 0.78);
  g.add(bud);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const p = new THREE.Mesh(petalGeo, mat);
    p.position.set(Math.cos(a) * 0.0075, Math.sin(a) * 0.0075, 0.0015);
    p.rotation.z = a;
    g.add(p);
  }
  const baked = bakeGroupToParts(g, (geo) => geo);
  budGeo.dispose();
  petalGeo.dispose();
  mat.dispose();
  return baked[0].geo;
}

/**
 * Non-primitive sculpted curved waist apron hugging the front of the country skirt
 * with soft vertical fabric pleats + curved waistband & sculpted bow ribbons at the back.
 */
function createSculptedCountryApronGeo(): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const tmpGeos: THREE.BufferGeometry[] = [];

  // 1. Solid thin curved pleated apron cloth wrapping front half of skirt (y = 0.34..0.99)
  const Nu = 18;
  const Nv = 8;
  const thickness = 0.008;
  const cols = Nu + 1;
  const rows = Nv + 1;
  const faceVerts = cols * rows;
  const positions = new Float32Array(faceVerts * 2 * 3);
  const uvs = new Float32Array(faceVerts * 2 * 2);

  for (let j = 0; j <= Nv; j++) {
    const v = j / Nv; // 0 = hem (0.34), 1 = waist (0.99)
    const y = THREE.MathUtils.lerp(0.34, 0.99, v);
    // Match countrySkirtGeo radius profile + 1.5cm proud offset
    const flare = Math.pow(1 - Math.min(1, v / 0.78), 1.35);
    const rxBase = v <= 0.78 ? THREE.MathUtils.lerp(0.214, 0.302, flare) : THREE.MathUtils.lerp(0.214, 0.138, (v - 0.78) / 0.22);
    const zRatio = v <= 0.78 ? THREE.MathUtils.lerp(0.78, 0.94, flare) : 0.75;

    for (let i = 0; i <= Nu; i++) {
      const u = i / Nu;
      // Front arc around +Z: az in [-0.46*PI, +0.46*PI]
      const az = THREE.MathUtils.lerp(-Math.PI * 0.46, Math.PI * 0.46, u);
      const pleat = 1.0 + Math.sin(u * Math.PI * 9) * 0.028 * (1 - v * 0.85);
      const rx = rxBase * pleat;
      const rz = rxBase * zRatio * pleat;
      const ox = Math.sin(az) * rx;
      const oz = Math.cos(az) * rz;
      const nx = Math.sin(az);
      const nz = Math.cos(az);

      // Outer surface
      const idxOut = j * cols + i;
      positions[idxOut * 3] = ox + nx * thickness;
      positions[idxOut * 3 + 1] = y;
      positions[idxOut * 3 + 2] = oz + nz * thickness;
      uvs[idxOut * 2] = u;
      uvs[idxOut * 2 + 1] = v;

      // Inner surface
      const idxIn = faceVerts + idxOut;
      positions[idxIn * 3] = ox;
      positions[idxIn * 3 + 1] = y;
      positions[idxIn * 3 + 2] = oz;
      uvs[idxIn * 2] = u;
      uvs[idxIn * 2 + 1] = v;
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < Nv; j++) {
    for (let i = 0; i < Nu; i++) {
      const a = j * cols + i;
      const b = j * cols + (i + 1);
      const c = (j + 1) * cols + (i + 1);
      const d = (j + 1) * cols + i;
      // Outer shell (+az × +y = outward)
      indices.push(a, b, c, a, c, d);
      // Inner shell (reversed)
      const ai = faceVerts + a;
      const bi = faceVerts + b;
      const ci = faceVerts + c;
      const di = faceVerts + d;
      indices.push(ai, ci, bi, ai, di, ci);
    }
  }
  // Stitch perimeter edges watertight with dedicated rim vertices so front/back shell normals never bleed across the 8 mm edge
  const posArr: number[] = Array.from(positions);
  const uvArr: number[] = Array.from(uvs);
  const pushRimQuad = (i0: number, i1: number, i2: number, i3: number) => {
    const base = posArr.length / 3;
    for (const src of [i0, i1, i2, i3]) {
      posArr.push(positions[src * 3], positions[src * 3 + 1], positions[src * 3 + 2]);
      uvArr.push(uvs[src * 2], uvs[src * 2 + 1]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (let i = 0; i < Nu; i++) {
    // Bottom hem (j = 0)
    const a = i;
    const b = i + 1;
    pushRimQuad(a, faceVerts + a, faceVerts + b, b);
    // Top waist (j = Nv)
    const ta = Nv * cols + i;
    const tb = Nv * cols + i + 1;
    pushRimQuad(ta, tb, faceVerts + tb, faceVerts + ta);
  }
  for (let j = 0; j < Nv; j++) {
    // Left edge (i = 0)
    const la = j * cols;
    const lb = (j + 1) * cols;
    pushRimQuad(la, lb, faceVerts + lb, faceVerts + la);
    // Right edge (i = Nu)
    const ra = j * cols + Nu;
    const rb = (j + 1) * cols + Nu;
    pushRimQuad(ra, faceVerts + ra, faceVerts + rb, rb);
  }

  const clothGeo = new THREE.BufferGeometry();
  clothGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posArr), 3));
  clothGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvArr), 2));
  clothGeo.setIndex(indices);
  clothGeo.computeVertexNormals();
  tmpGeos.push(clothGeo);
  g.add(new THREE.Mesh(clothGeo, mat));

  // 2. Waist sash & sculpted back bow + curved fluttering tie tails
  const bandGeo = new THREE.TorusGeometry(0.132, 0.015, 6, 18);
  bandGeo.rotateX(Math.PI / 2);
  bandGeo.scale(1.04, 1.0, 0.78);
  const band = new THREE.Mesh(bandGeo, mat);
  band.position.y = 0.99;
  tmpGeos.push(bandGeo);
  g.add(band);

  for (const side of [-1, 1] as const) {
    // Curved ribbon bow loop at lower back (open loop arc & tapered ribbon cross-section to prevent self-folding)
    const loopPts = [
      new THREE.Vector3(side * 0.006, 0.992, -0.114),
      new THREE.Vector3(side * 0.052, 1.018, -0.148),
      new THREE.Vector3(side * 0.074, 0.982, -0.158),
      new THREE.Vector3(side * 0.044, 0.952, -0.136),
      new THREE.Vector3(side * 0.006, 0.976, -0.114),
    ];
    const loopGeo = loftClosedSplineTube(
      loopPts,
      10,
      6,
      (t) => {
        const taper = 0.55 + 0.45 * Math.sin(t * Math.PI);
        return [0.006 * taper, 0.011 * taper];
      },
      {
        refNormal: new THREE.Vector3(0, 0, 1),
        capBulgeStart: 0.1,
        capBulgeEnd: 0.1,
      }
    );
    tmpGeos.push(loopGeo);
    g.add(new THREE.Mesh(loopGeo, mat));

    // Gently fluttering ribbon tail draping down back of skirt
    const tailPts = [
      new THREE.Vector3(side * 0.008, 0.975, -0.115),
      new THREE.Vector3(side * 0.032, 0.88, -0.145),
      new THREE.Vector3(side * 0.052, 0.76, -0.168),
    ];
    const tailGeo = loftClosedSplineTube(
      tailPts,
      6,
      6,
      (t) => [0.006, THREE.MathUtils.lerp(0.016, 0.024, t)],
      { refNormal: new THREE.Vector3(0, 0, 1), capBulgeStart: 0.1, capBulgeEnd: 0.15 }
    );
    tmpGeos.push(tailGeo);
    g.add(new THREE.Mesh(tailGeo, mat));
  }

  const baked = bakeGroupToParts(g, (geo) => geo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
  mat.dispose();
  return baked[0].geo;
}

/**
 * Non-primitive sculpted plush fox-fur stole draped organically across the shoulders
 * and cascading down the front left bodice with tapered rounded boa ends.
 */
function createSculptedFurStoleGeo(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector3(0.145, 0.1, 0.135),
    new THREE.Vector3(0.175, 0.25, 0.118),
    new THREE.Vector3(0.205, 0.35, 0.025),
    new THREE.Vector3(0.145, 0.375, -0.125),
    new THREE.Vector3(0, 0.36, -0.165),
    new THREE.Vector3(-0.15, 0.368, -0.12),
    new THREE.Vector3(-0.205, 0.34, 0.02),
    new THREE.Vector3(-0.165, 0.26, 0.115),
    new THREE.Vector3(-0.085, 0.22, 0.145),
  ];
  return loftClosedSplineTube(
    pts,
    22,
    10,
    (t) => {
      const endTaper = smoothstep(0, 0.14, t) * smoothstep(1.0, 0.86, t);
      const r = 0.022 + 0.036 * Math.pow(endTaper, 0.65);
      return [r * 1.12, r * 0.92];
    },
    {
      refNormal: new THREE.Vector3(0, 1, 0),
      profileFn: (t, theta) =>
        1.0 + 0.06 * Math.sin(t * 28.0 + theta * 2.0) + 0.04 * Math.cos(theta * 3.0 - t * 18.0),
      capBulgeStart: 0.55,
      capBulgeEnd: 0.55,
    }
  );
}

/**
 * Non-primitive sculpted denim bib overalls front panel + curved shoulder straps hugging torso.
 */
function createSculptedOverallBibGeo(): THREE.BufferGeometry {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const tmpGeos: THREE.BufferGeometry[] = [];

  // Curved chest bib hugging the sculpted masculine torso
  const bibShape = new THREE.Shape();
  bibShape.moveTo(-0.115, 0.03);
  bibShape.lineTo(0.115, 0.03);
  bibShape.lineTo(0.095, 0.32);
  bibShape.quadraticCurveTo(0, 0.335, -0.095, 0.32);
  bibShape.closePath();
  const bibGeo = new THREE.ExtrudeGeometry(bibShape, {
    depth: 0.016,
    curveSegments: 4,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 1,
  });
  bibGeo.translate(0, 0, -0.008);
  const bPos = bibGeo.attributes.position;
  for (let i = 0; i < bPos.count; i++) {
    const bx = bPos.getX(i);
    const by = bPos.getY(i);
    const chestZ = 0.132 + Math.sin(Math.min(1, Math.max(0, by / 0.34)) * Math.PI) * 0.012 - bx * bx * 2.2;
    bPos.setZ(i, bPos.getZ(i) + chestZ);
  }
  bibGeo.computeVertexNormals();
  tmpGeos.push(bibGeo);
  g.add(new THREE.Mesh(bibGeo, mat));

  // Swept curved denim straps arcing over shoulders from front bib to back waist
  for (const side of [-1, 1] as const) {
    const strapPts = [
      new THREE.Vector3(side * 0.082, 0.31, 0.125),
      new THREE.Vector3(side * 0.095, 0.445, 0.065),
      new THREE.Vector3(side * 0.098, 0.482, -0.018),
      new THREE.Vector3(side * 0.082, 0.38, -0.118),
      new THREE.Vector3(side * 0.052, 0.18, -0.132),
      new THREE.Vector3(side * 0.032, 0.04, -0.125),
    ];
    const strapGeo = loftClosedSplineTube(
      strapPts,
      10,
      6,
      () => [0.02, 0.008],
      { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.1, capBulgeEnd: 0.1 }
    );
    tmpGeos.push(strapGeo);
    g.add(new THREE.Mesh(strapGeo, mat));
  }

  // Waistband
  const waistGeo = new THREE.TorusGeometry(0.168, 0.017, 6, 18);
  waistGeo.rotateX(Math.PI / 2);
  waistGeo.scale(1.03, 1.0, 0.75);
  const wb = new THREE.Mesh(waistGeo, mat);
  wb.position.y = 0.04;
  tmpGeos.push(waistGeo);
  g.add(wb);

  const baked = bakeGroupToParts(g, (geo) => geo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
  mat.dispose();
  return baked[0].geo;
}

/** Sculpted rounded beveled bag/clutch/briefcase shell (replaces sharp rectangular boxes). */
function createRoundedBagGeo(w: number, h: number, d: number, r = 0.022): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.min(r, hw * 0.45, hh * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + cr, -hh);
  shape.lineTo(hw - cr, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  shape.lineTo(hw, hh - cr);
  shape.quadraticCurveTo(hw, hh, hw - cr, hh);
  shape.lineTo(-hw + cr, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  shape.lineTo(-hw, -hh + cr);
  shape.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.008, d - cr * 0.6),
    curveSegments: 3,
    bevelEnabled: true,
    bevelThickness: cr * 0.35,
    bevelSize: cr * 0.25,
    bevelSegments: 1,
  });
  geo.center();
  return geo;
}

/**
 * Sleek reduced-circumference 1930s silk opera top hat crown: snug oval cranial fit
 * (27% smaller circumference than a circular stovepipe), subtle concave bell-crown waist,
 * and crisp beveled flat top.
 */
function createSculptedTopHatCrownGeo(): THREE.BufferGeometry {
  const h = 0.16;
  const geo = new THREE.CylinderGeometry(1, 1, h, 24, 8, false);
  geo.translate(0, h * 0.5, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    if (r < 1e-4) continue;
    const t = Math.max(0, Math.min(1, py / h));
    // Classic Lock & Co. concave bell-crown: snug oval base -> subtle mid-waist pinch -> graceful top flare
    const bell = 1.0 - 0.048 * Math.sin(t * Math.PI) + 0.09 * Math.pow(t, 1.55);
    const bevel = t > 0.96 ? 1.0 - 0.015 * smoothstep(0.96, 1.0, t) : 1.0;
    const rx = 0.078 * bell * bevel;
    const rz = 0.094 * bell * bevel;
    pos.setXYZ(i, (px / r) * rx * r, py, (pz / r) * rz * r);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted pinched-crown 1930s Fedora / Homburg crown geometry (snug oval cranial fit). */
function createPinchedHatCrownGeo(pinched: boolean): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.088, 0.098, 0.122, 20, 6, false);
  geo.translate(0, 0.061, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    z *= 1.13;
    x *= 0.92;
    if (y > 0.072) {
      const topT = smoothstep(0.072, 0.122, y);
      const crease = gaussian(x, 0, 0.036) * topT;
      y -= 0.023 * crease;
      if (pinched && z > 0.01) {
        const pinch = gaussian(z, 0.058, 0.04) * smoothstep(0.042, 0.118, y);
        x *= 1.0 - 0.25 * pinch;
      }
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted hat brim with gentle front snap-down & side curl. */
function createSculptedHatBrimGeo(
  innerR: number,
  outerR: number,
  frontDrop: number,
  sideCurl: number,
  waveAmp = 0
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(outerR, outerR, 0.011, 22, 3, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const edgeT = smoothstep(innerR, outerR, r);
    const ang = Math.atan2(z, x);
    z *= 1.1;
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
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted soft draped wool beret (organic asymmetric folded puff). */
function createSculptedBeretGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.132, 18, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i) * 0.36;
    let z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const r = Math.hypot(x, z);
    // Soft drape fold on side + subtle beret stem nub at crown
    const fold = Math.sin(ang * 3 + 0.8) * 0.008 * smoothstep(0.04, 0.12, r);
    const stem = gaussian(r, 0, 0.014) * smoothstep(0.02, 0.045, y) * 0.014;
    x *= 1.06;
    z *= 1.04;
    y += fold + stem;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted 1930s riveted Machine Age steel/bakelite safety hard hat with central crown rib & curved safety brim. */
function createSculptedHardHatGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.114, 24, 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const ang = Math.atan2(z, x);

    // Flatten underside cleanly into a snug hollow-edge rim while keeping the geometry 100% closed
    if (y < -0.012) {
      y = -0.012 + (y + 0.012) * 0.12;
    }

    // Elongate oval skull front-to-back & flare rolled safety brim around the lower edge
    x *= 0.96;
    z *= 1.09;
    const brimZone = smoothstep(0.032, -0.012, y);
    const frontPeak = smoothstep(-0.02, 0.11, z);
    const brimFlare = 1.0 + brimZone * (0.21 + frontPeak * 0.15);
    x *= brimFlare;
    z *= brimFlare;
    // Slight downward dip at the front visor lip and gentle upward curl along the sides
    y += brimZone * (-0.008 * frontPeak + 0.006 * Math.abs(Math.cos(ang)));

    // Iconic central structural crown rib running front-to-back + twin lateral ribs
    const crownMask = smoothstep(0.012, 0.068, y);
    const centerRib = gaussian(x, 0, 0.018) * 0.015 * crownMask;
    const sideRibs =
      (gaussian(x, 0.056, 0.011) + gaussian(x, -0.056, 0.011)) * 0.0055 * crownMask;
    y += centerRib + sideRibs;

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted dockworker/boilermaker ribbed knit watch cap with rolled folded cuff band. */
function createSculptedWatchCapGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.104, 22, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * 0.96;
    let y = pos.getY(i);
    let z = pos.getZ(i) * 1.06;
    const ang = Math.atan2(z, x);

    if (y < -0.022) {
      y = -0.022 + (y + 0.022) * 0.12;
    }
    const cuffMask = smoothstep(0.032, 0.006, y) * smoothstep(-0.032, -0.012, y);
    const rib = Math.sin(ang * 24) * 0.0022 * (0.35 + 0.65 * cuffMask);
    const cuffBulge = 1.0 + cuffMask * 0.095 + rib;
    x *= cuffBulge;
    z *= cuffBulge;
    // Slight slouchy crown height at top-back
    y += smoothstep(0.03, 0.104, y) * (0.016 - z * 0.06);

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted 1930s factory woman's knotted head-kerchief / bandana wrapping the crown. */
function createSculptedKerchiefWrapGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.106, 22, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * 0.97;
    let y = pos.getY(i);
    let z = pos.getZ(i) * 1.08;
    const ang = Math.atan2(z, x);

    if (y < -0.026) {
      y = -0.026 + (y + 0.026) * 0.1;
    }
    // Diagonal fabric gathering creases toward front-top knot
    const gather = Math.sin(ang * 6 + y * 28) * 0.003 * smoothstep(-0.02, 0.08, y);
    // Open slightly over brow & frame crown neatly
    const knotLift = gaussian(x, 0, 0.036) * gaussian(z, 0.075, 0.038) * 0.012;
    x *= 1.0 + gather;
    z *= 1.0 + gather;
    y += knotLift;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted heavy leather/canvas foundry & machinist work apron wrapping from chest bib to mid-thigh. */
function createSculptedFoundryApronGeo(feminine: boolean): THREE.BufferGeometry {
  const yBot = feminine ? 0.56 : 0.54;
  const yTop = feminine ? 1.3 : 1.36;
  const h = yTop - yBot;
  const geo = new THREE.CylinderGeometry(1, 1, h, 24, 16, false);
  geo.translate(0, yBot + h * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const r = Math.hypot(px, pz);
    if (r < 1e-4) continue;

    const u = (py - yBot) / h; // 0 = hem, 1 = chest bib top
    const ang = Math.atan2(pz, px);
    // Front arc spans roughly -72°..+72° around +Z (ang = π/2)
    const dFront = Math.atan2(Math.sin(ang - Math.PI * 0.5), Math.cos(ang - Math.PI * 0.5));
    const bibNarrow = THREE.MathUtils.lerp(1.0, 0.56, smoothstep(0.54, 0.96, u));
    const frontArc = Math.abs(dFront) <= Math.PI * 0.56 * bibNarrow;

    const baseRx = feminine
      ? THREE.MathUtils.lerp(0.205, 0.145, smoothstep(0.25, 0.95, u))
      : THREE.MathUtils.lerp(0.215, 0.175, smoothstep(0.25, 0.95, u));
    const baseRz = feminine
      ? THREE.MathUtils.lerp(0.162, 0.156, smoothstep(0.3, 0.9, u))
      : THREE.MathUtils.lerp(0.158, 0.166, smoothstep(0.3, 0.9, u));

    // Tuck back vertices cleanly inside torso so only the proud thick leather apron front is exposed
    const shellScale = frontArc ? 1.0 : 0.62;
    const drapeFold = frontArc
      ? Math.sin(dFront * 5.0) * 0.0045 * smoothstep(0.65, 0.05, u)
      : 0;
    const x = (px / r) * baseRx * shellScale * r;
    const z = (pz / r) * (baseRz + drapeFold) * shellScale * r + (frontArc ? 0.012 : -0.01);
    pos.setXYZ(i, x, py, z);
  }
  geo.computeVertexNormals();
  stitchSmoothSeamNormals(geo);
  return geo;
}

/** Sculpted heavy 1930s steel pipe/monkey wrench (forged handle + offset jaw head). */
function createSculptedWrenchGeo(): THREE.BufferGeometry {
  return loftClosedSplineTube(
    [
      new THREE.Vector3(0, 0.06, 0),
      new THREE.Vector3(0, -0.08, 0.005),
      new THREE.Vector3(0, -0.22, 0.008),
      new THREE.Vector3(0, -0.33, 0.014),
      new THREE.Vector3(0, -0.37, 0.036),
    ],
    12,
    8,
    (t) => {
      if (t > 0.76) {
        const jawT = smoothstep(0.76, 0.96, t);
        return [THREE.MathUtils.lerp(0.012, 0.022, jawT), THREE.MathUtils.lerp(0.018, 0.036, jawT)];
      }
      return [0.0095, 0.016];
    },
    { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.2, capBulgeEnd: 0.25 }
  );
}

/** Sculpted 1930s domed-top industrial worker's steel lunch pail dome lid. */
function createSculptedLunchboxDomeGeo(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.058, 0.058, 0.23, 14, 1, false, 0, Math.PI);
  geo.rotateZ(Math.PI * 0.5);
  geo.rotateY(Math.PI * 0.5);
  // Close flat bottom cleanly by using a full cylinder compressed on -Y
  geo.dispose();
  const closed = new THREE.CylinderGeometry(0.058, 0.058, 0.23, 14, 2, false);
  closed.rotateZ(Math.PI * 0.5);
  closed.rotateY(Math.PI * 0.5);
  const pos = closed.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < 0) pos.setY(i, y * 0.08);
  }
  closed.computeVertexNormals();
  stitchSmoothSeamNormals(closed);
  return closed;
}

export interface PeopleGenerator {
  buildPerson: (
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number,
    lazyLod?: boolean
  ) => BuiltPerson;
  isMidLodCached: (style: PersonStyle, poseIdx: number, variantSeed: number) => boolean;
  isHighDetailCached: (style: PersonStyle, poseIdx: number, variantSeed: number) => boolean;
  populateMidLodGroup: (
    targetGroup: THREE.Group,
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ) => void;
  populateHighDetailGroup: (
    targetGroup: THREE.Group,
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ) => void;
  getShatterPieces: (
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ) => readonly PersonShatterPieceTemplate[];
  pickStyleForZone: (zone: PersonZone, bx: number, bz: number, idx: number) => PersonStyle;
}

export function createPeopleGenerator(
  mats: MaterialLibrary,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): PeopleGenerator {
  // Watertight CCW outward shadow occluder templates inscribed strictly inside their visual parts
  // so every body part, garment, hat, and prop casts full shadows without self-shadowing its lit side!
  const unitOctPrismOccluder = createClosedPrismOccluderTemplate(0.5, 0.5, 1.0, 8);
  const personHeadOccluder = createClosedPrismOccluderTemplate(0.056, 0.044, 0.148, 8);
  const clocheHatOccluder = createClosedPrismOccluderTemplate(0.102, 0.135, 0.066, 10);
  const topHatBrimOccluder = createClosedPrismOccluderTemplate(0.106, 0.106, 0.01, 10);
  const topHatCrownOccluder = createClosedPrismOccluderTemplate(0.07, 0.066, 0.146, 10);
  const fedoraBrimOccluder = createClosedPrismOccluderTemplate(0.14, 0.14, 0.01, 10);
  const fedoraCrownOccluder = createClosedPrismOccluderTemplate(0.076, 0.082, 0.1, 10);
  const strawBrimOccluder = createClosedPrismOccluderTemplate(0.165, 0.165, 0.008, 10);
  const strawCrownOccluder = createClosedPrismOccluderTemplate(0.082, 0.094, 0.09, 10);
  const beretOccluder = createClosedPrismOccluderTemplate(0.102, 0.092, 0.042, 10);
  const hardHatOccluder = createClosedPrismOccluderTemplate(0.09, 0.115, 0.09, 10);
  const watchCapOccluder = createClosedPrismOccluderTemplate(0.08, 0.09, 0.08, 10);

  const gownSkirtOccluder = createClosedPrismOccluderTemplate(0.108, 0.24, 0.98, 10);
  const midtownSkirtOccluder = createClosedPrismOccluderTemplate(0.112, 0.205, 0.64, 10);
  const countrySkirtOccluder = createClosedPrismOccluderTemplate(0.116, 0.225, 0.74, 10);
  const overcoatSkirtOccluder = createClosedPrismOccluderTemplate(0.152, 0.208, 0.58, 10);
  const gownBodiceOccluder = createClosedPrismOccluderTemplate(0.136, 0.102, 0.36, 8);
  const tuxTorsoOccluder = createClosedPrismOccluderTemplate(0.172, 0.138, 0.5, 8);
  const tuxWaistOccluder = createClosedPrismOccluderTemplate(0.142, 0.148, 0.2, 8);

  const upperArmF_Occ = createClosedPrismOccluderTemplate(0.032, 0.026, 0.24, 6);
  const forearmF_Occ = createClosedPrismOccluderTemplate(0.024, 0.019, 0.23, 6);
  const upperArmM_Occ = createClosedPrismOccluderTemplate(0.04, 0.034, 0.26, 6);
  const forearmM_Occ = createClosedPrismOccluderTemplate(0.031, 0.025, 0.25, 6);
  const legPrismOccluder = createClosedPrismOccluderTemplate(0.055, 0.045, 0.4, 6);
  const shinPrismOccluder = createClosedPrismOccluderTemplate(0.043, 0.035, 0.4, 6);
  const calfFOccluder = createClosedPrismOccluderTemplate(0.032, 0.022, 0.39, 6);
  const canePrismOccluder = createClosedPrismOccluderTemplate(0.0075, 0.007, 0.78, 6);
  const staffPrismOccluder = createClosedPrismOccluderTemplate(0.013, 0.011, 1.28, 6);
  const basketOccluder = createClosedPrismOccluderTemplate(0.116, 0.084, 0.172, 8);

  // Non-primitive sculpted continuous Head + Face + Jaw + Neck/Trapezius/Clavicle & sculpted anatomical Ears
  const headFemGeo = regGeo(createSculptedMannequinHeadGeo(true));
  const headMascGeo = regGeo(createSculptedMannequinHeadGeo(false));
  const headFemLodGeo = regGeo(createSculptedMannequinHeadGeo(true, 'low'));
  const headMascLodGeo = regGeo(createSculptedMannequinHeadGeo(false, 'low'));
  const headFemMidGeo = regGeo(createSculptedMannequinHeadGeo(true, 'mid'));
  const headMascMidGeo = regGeo(createSculptedMannequinHeadGeo(false, 'mid'));
  const midMarcelBobGeo = regGeo(createSculptedHairWithWavesGeo('marcel', true));
  const midBunHairGeo = regGeo(createSculptedHairWithWavesGeo('bun', true));
  const midMensHairGeo = regGeo(createSculptedHairWithWavesGeo('mens', true));
  const midGownDecolletageGeo = regGeo(createSculptedDecolletageGeo(1.22, 1.435, 0.156, 16, 8));
  const midGownBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(0.98, 1.39, 0.115, 0.158, 0.152, true, 16, 10));
  const midGownSkirtGeo = regGeo(createSculptedSkirtGeo(0.005, 1.045, 0.33, 0.195, 0.118, 12, 0.04, 0.78, 18, 8));
  const midMidtownBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(0.955, 1.42, 0.122, 0.162, 0.17, false, 16, 10));
  const midMidtownSkirtGeo = regGeo(createSculptedSkirtGeo(0.35, 1.03, 0.26, 0.198, 0.124, 14, 0.034, 0.74, 16, 8));
  const midCountryBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(0.945, 1.42, 0.125, 0.164, 0.172, false, 16, 10));
  const midCountrySkirtGeo = regGeo(createSculptedSkirtGeo(0.24, 1.015, 0.3, 0.205, 0.128, 12, 0.042, 0.75, 16, 8));
  const midMensTuxedoTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.81, 1.455, 0.188, 0.155, 0.21, false, true, 16, 10));
  const midMensJacketTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.82, 1.455, 0.192, 0.162, 0.208, false, false, 16, 10));
  const midMensOvercoatTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.46, 1.465, 0.266, 0.178, 0.218, true, false, 16, 10));
  const midMensShirtTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.88, 1.445, 0.166, 0.156, 0.194, false, false, 16, 10));
  const midMensPelvisGeo = regGeo(createSculptedMensPelvisGeo(14, 5));
  const midHeelShoeGeo = regGeo(createSculptedShoeLastGeo('heel', true));
  const midPumpShoeGeo = regGeo(createSculptedShoeLastGeo('pump', true));
  const midOxfordShoeGeo = regGeo(createSculptedShoeLastGeo('oxford', true));
  const midWorkBootGeo = regGeo(createSculptedShoeLastGeo('boot', true));
  const midHandFGeo = regGeo(new THREE.SphereGeometry(0.032, 8, 6));
  midHandFGeo.scale(0.74, 2.2, 0.96);
  midHandFGeo.translate(0, -0.068, 0.006);
  const midHandMGeo = regGeo(new THREE.SphereGeometry(0.036, 8, 6));
  midHandMGeo.scale(0.78, 2.25, 0.98);
  midHandMGeo.translate(0, -0.075, 0.008);
  const lodHairCapGeo = regGeo(new THREE.SphereGeometry(0.088, 10, 7));
  const lodFemTorsoGeo = regGeo(new THREE.CylinderGeometry(0.145, 0.115, 0.42, 10, 1));
  const lodMascTorsoGeo = regGeo(new THREE.CylinderGeometry(0.195, 0.155, 0.56, 10, 1));
  const lodOvercoatTorsoGeo = regGeo(new THREE.CylinderGeometry(0.205, 0.245, 0.96, 10, 1));
  const lodGownSkirtGeo = regGeo(new THREE.CylinderGeometry(0.125, 0.31, 1.03, 10, 1));
  const lodDaySkirtGeo = regGeo(new THREE.CylinderGeometry(0.125, 0.26, 0.68, 10, 1));
  const lodPelvisGeo = regGeo(new THREE.CylinderGeometry(0.155, 0.165, 0.22, 10, 1));
  const lodShoeGeo = regGeo(new THREE.BoxGeometry(0.085, 0.065, 0.205));
  const lodTopHatCrownGeo = regGeo(new THREE.CylinderGeometry(0.084, 0.08, 0.15, 8));
  const lodTopHatBrimGeo = regGeo(new THREE.CylinderGeometry(0.125, 0.125, 0.018, 10));
  const lodFedoraCrownGeo = regGeo(new THREE.CylinderGeometry(0.09, 0.1, 0.11, 8));
  const lodFedoraBrimGeo = regGeo(new THREE.CylinderGeometry(0.16, 0.16, 0.018, 10));
  const lodStrawBrimGeo = regGeo(new THREE.CylinderGeometry(0.23, 0.23, 0.018, 10));
  const lodHardHatGeo = regGeo(new THREE.SphereGeometry(0.122, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.56));
  const lodHardHatBrimGeo = regGeo(new THREE.CylinderGeometry(0.138, 0.145, 0.016, 10));
  const lodCapGeo = regGeo(new THREE.SphereGeometry(0.105, 8, 6));
  const lodCaneGeo = regGeo(new THREE.CylinderGeometry(0.013, 0.011, 0.9, 5));
  const earLGeo = regGeo(createSculptedEarGeo(1));
  const earRGeo = regGeo(createSculptedEarGeo(-1));

  // Non-primitive sculpted flowing hairstyles
  const marcelBobGeo = regGeo(createSculptedHairWithWavesGeo('marcel'));
  const bunHairGeo = regGeo(createSculptedHairWithWavesGeo('bun'));
  const mensHairGeo = regGeo(createSculptedHairWithWavesGeo('mens'));

  // Non-primitive sculpted feminine torsos, décolletage & pleated skirts (deepened waist overlap -> zero twist seam!)
  const gownDecolletageGeo = regGeo(createSculptedDecolletageGeo(1.22, 1.435, 0.156, 26, 14));
  const gownBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(0.98, 1.39, 0.115, 0.158, 0.152, true));
  const gownSkirtGeo = regGeo(createSculptedSkirtGeo(0.005, 1.045, 0.33, 0.195, 0.118, 12, 0.04, 0.78));
  const gownSashGeo = regGeo(createBodyHuggingBandGeo(0.119, 0.088, 0.044, 0.013));

  const midtownBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(0.955, 1.42, 0.122, 0.162, 0.17, false));
  const midtownSkirtGeo = regGeo(createSculptedSkirtGeo(0.35, 1.03, 0.26, 0.198, 0.124, 14, 0.034, 0.74));
  const countryBodiceGeo = regGeo(createSculptedFeminineBodiceGeo(0.945, 1.42, 0.125, 0.164, 0.172, false));
  const countrySkirtGeo = regGeo(createSculptedSkirtGeo(0.24, 1.015, 0.3, 0.205, 0.128, 12, 0.042, 0.75));
  const countryApronGeo = regGeo(createSculptedCountryApronGeo());

  // Sculpted masculine torsos (bespoke tuxedo cutaway dinner jacket, suit, overcoat, work shirt) & pelvis
  const mensTuxedoTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.81, 1.455, 0.188, 0.155, 0.21, false, true));
  const mensJacketTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.82, 1.455, 0.192, 0.162, 0.208, false));
  const mensOvercoatTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.46, 1.465, 0.266, 0.178, 0.218, true));
  const mensShirtTorsoGeo = regGeo(createSculptedMensTorsoGeo(0.88, 1.445, 0.166, 0.156, 0.194, false));
  const mensPelvisGeo = regGeo(createSculptedMensPelvisGeo());

  // Non-primitive beveled extruded & lofted tailoring details
  const peakLapelLGeo = regGeo(createExtrudedLapelGeo(1, true));
  const peakLapelRGeo = regGeo(createExtrudedLapelGeo(-1, true));
  const notchLapelLGeo = regGeo(createExtrudedLapelGeo(1, false));
  const notchLapelRGeo = regGeo(createExtrudedLapelGeo(-1, false));
  const collarFemGeo = regGeo(createSculptedCollarGeo(true));
  const collarMascGeo = regGeo(createSculptedCollarGeo(false));
  const wingCollarGeo = regGeo(createWingTipCollarGeo());
  const tuxedoCollarRollGeo = regGeo(createTuxedoSatinCollarRollGeo());
  const tuxedoShirtFrontGeo = regGeo(createTuxedoShirtFrontGeo());
  const cummerbundGeo = regGeo(createPleatedCummerbundGeo());
  const eveningWaistcoatGeo = regGeo(createEveningWaistcoatGeo());
  const shirtBibGeo = regGeo(createCurvedChestPanelGeo(0.12, 0.33, 0.02, 2.2, 0.032));
  const bowTieGeo = regGeo(createSculptedBowTieGeo());
  const neckTieGeo = regGeo(createSculptedNecktieGeo());
  const pocketSquareGeo = regGeo(createFoldedPocketSquareGeo());
  const pocketWeltGeo = regGeo(createRoundedBagGeo(0.062, 0.011, 0.008, 0.003));
  const hipPocketWeltGeo = regGeo(createRoundedBagGeo(0.088, 0.012, 0.009, 0.003));
  const boutonniereGeo = regGeo(createBoutonniereGeo());
  const buttonGeo = regGeo(new THREE.SphereGeometry(0.0085, 8, 6));
  buttonGeo.scale(1, 1, 0.52);
  const shirtStudGeo = regGeo(new THREE.SphereGeometry(0.0052, 7, 5));
  shirtStudGeo.scale(1, 1, 0.58);
  const beltGeo = regGeo(createBodyHuggingBandGeo(0.164, 0.119, 0.036, 0.013));
  const femBeltGeo = regGeo(createBodyHuggingBandGeo(0.125, 0.093, 0.032, 0.012));
  const beltBuckleGeo = regGeo(createRoundedBagGeo(0.044, 0.034, 0.016, 0.006));
  const overallBibGeo = regGeo(createSculptedOverallBibGeo());
  const vestFrontGeo = regGeo(createCurvedChestPanelGeo(0.178, 0.37, 0.022, 2.0, 0.024));

  // Sculpted glamour accessories (catenary-draped multi-bead pearl strands hugging clavicles)
  const furStoleGeo = regGeo(createSculptedFurStoleGeo());
  const pearlStrandGeo = regGeo(createDrapedPearlNecklaceGeo(0.082, 0.048, 0.07, 0.068, 22, 0.0082));
  const pearlStrandLowerGeo = regGeo(createDrapedPearlNecklaceGeo(0.094, 0.084, 0.075, 0.072, 26, 0.0076));
  const earringGeo = regGeo(new THREE.SphereGeometry(0.008, 6, 5));
  earringGeo.scale(0.85, 1.3, 0.85);
  const hairPinGeo = regGeo(createRoundedBagGeo(0.068, 0.018, 0.014, 0.005));

  // Non-primitive sculpted organic multi-fingered mannequin hands
  const handFLGeo = regGeo(createSculptedOrganicHandGeo(1, 0.92));
  const handFRGeo = regGeo(createSculptedOrganicHandGeo(-1, 0.92));
  const handMLGeo = regGeo(createSculptedOrganicHandGeo(1, 1.05));
  const handMRGeo = regGeo(createSculptedOrganicHandGeo(-1, 1.05));

  // Non-primitive lofted anatomical footwear lasts & sculpted bare feminine foot insteps
  const heelShoeGeo = regGeo(createSculptedShoeLastGeo('heel'));
  const heelInstepGeo = regGeo(createSculptedInstepGeo('heel'));
  const pumpShoeGeo = regGeo(createSculptedShoeLastGeo('pump'));
  const pumpInstepGeo = regGeo(createSculptedInstepGeo('pump'));
  const oxfordShoeGeo = regGeo(createSculptedShoeLastGeo('oxford'));
  const workBootGeo = regGeo(createSculptedShoeLastGeo('boot'));

  // Sculpted period hats
  const clocheCrownGeo = regGeo(
    new THREE.SphereGeometry(0.114, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58)
  );
  const clocheBrimGeo = regGeo(createSculptedHatBrimGeo(0.102, 0.162, 0.028, -0.015, 0.006));
  const clocheBandGeo = regGeo(new THREE.CylinderGeometry(0.113, 0.115, 0.026, 16));

  // Sleek reduced-circumference oval silk opera top hat (27% slimmer circumference, curled D'Orsay brim)
  const topHatBrimGeo = regGeo(createSculptedHatBrimGeo(0.078, 0.124, -0.008, 0.026));
  topHatBrimGeo.scale(0.94, 1.0, 1.02);
  const topHatCrownGeo = regGeo(createSculptedTopHatCrownGeo());
  const topHatBandGeo = regGeo(new THREE.CylinderGeometry(0.0788, 0.0795, 0.032, 22));
  topHatBandGeo.scale(1.0, 1.0, 1.205);

  const homburgCrownGeo = regGeo(createPinchedHatCrownGeo(false));
  const homburgBrimGeo = regGeo(createSculptedHatBrimGeo(0.095, 0.156, -0.004, 0.024));

  const fedoraCrownGeo = regGeo(createPinchedHatCrownGeo(true));
  const fedoraBrimGeo = regGeo(createSculptedHatBrimGeo(0.095, 0.164, 0.025, 0.02));
  const fedoraBandGeo = regGeo(new THREE.CylinderGeometry(0.097, 0.099, 0.027, 20));
  fedoraBandGeo.scale(0.93, 1.0, 1.13);

  const flatCapCrownGeo = regGeo(new THREE.SphereGeometry(0.116, 14, 9));
  flatCapCrownGeo.scale(0.96, 0.44, 1.14);
  const flatCapPeakGeo = regGeo(
    new THREE.CylinderGeometry(0.086, 0.096, 0.012, 12, 1, false, -Math.PI * 0.45, Math.PI * 0.9)
  );

  const beretGeo = regGeo(createSculptedBeretGeo());
  const dayHatBrimGeo = regGeo(createSculptedHatBrimGeo(0.102, 0.188, 0.02, 0.028, 0.008));

  const strawSunBrimGeo = regGeo(createSculptedHatBrimGeo(0.104, 0.255, 0.022, -0.012, 0.016));
  const strawFarmBrimGeo = regGeo(createSculptedHatBrimGeo(0.106, 0.238, 0.014, 0.03, 0.007));
  const strawCrownGeo = regGeo(new THREE.CylinderGeometry(0.094, 0.108, 0.105, 16));

  // Sculpted rounded hand-held & standing props
  const clutchBodyGeo = regGeo(createRoundedBagGeo(0.19, 0.095, 0.036, 0.014));
  const clutchClaspGeo = regGeo(createRoundedBagGeo(0.044, 0.018, 0.042, 0.004));
  const handbagBodyGeo = regGeo(createRoundedBagGeo(0.24, 0.18, 0.082, 0.024));
  const handbagHandleGeo = regGeo(new THREE.TorusGeometry(0.068, 0.0095, 6, 14, Math.PI));
  const briefcaseBodyGeo = regGeo(createRoundedBagGeo(0.086, 0.28, 0.38, 0.02));
  const briefcaseHandleGeo = regGeo(new THREE.TorusGeometry(0.055, 0.0105, 6, 12, Math.PI));
  briefcaseHandleGeo.rotateY(Math.PI / 2);
  const briefcaseClaspGeo = regGeo(createRoundedBagGeo(0.092, 0.032, 0.026, 0.005));
  const newspaperGeo = regGeo(createRoundedBagGeo(0.032, 0.26, 0.19, 0.008));
  const caneCrookFullGeo = regGeo(
    loftClosedSplineTube(
      [
        new THREE.Vector3(0, 0.08, 0),
        new THREE.Vector3(0, 0.48, 0),
        new THREE.Vector3(0, 0.85, 0),
        new THREE.Vector3(0, 0.905, -0.02),
        new THREE.Vector3(0, 0.91, -0.062),
        new THREE.Vector3(0, 0.865, -0.086),
      ],
      14,
      8,
      (t) => {
        const r = THREE.MathUtils.lerp(0.01, 0.0135, smoothstep(0, 0.8, t));
        return [r, r];
      },
      { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.1, capBulgeEnd: 0.4 }
    )
  );
  const caneFerruleGeo = regGeo(new THREE.CylinderGeometry(0.0115, 0.01, 0.082, 8));
  const basketBodyGeo = regGeo(new THREE.CylinderGeometry(0.135, 0.095, 0.19, 14));
  const basketRimGeo = regGeo(new THREE.TorusGeometry(0.136, 0.014, 6, 16));
  basketRimGeo.rotateX(Math.PI / 2);
  const basketHandleGeo = regGeo(new THREE.TorusGeometry(0.128, 0.012, 6, 16, Math.PI));
  const staffShaftGeo = regGeo(
    loftClosedSplineTube(
      [
        new THREE.Vector3(0, 0.0, 0),
        new THREE.Vector3(0.006, 0.45, 0.004),
        new THREE.Vector3(-0.005, 0.9, -0.004),
        new THREE.Vector3(0.004, 1.32, 0.002),
      ],
      10,
      8,
      (t) => {
        const r = THREE.MathUtils.lerp(0.014, 0.019, t);
        return [r, r];
      },
      { refNormal: new THREE.Vector3(1, 0, 0), capBulgeStart: 0.1, capBulgeEnd: 0.35 }
    )
  );

  // Sculpted 1930s Industrial Zone headgear, leather foundry apron, utility belt pouches & work tools
  const hardHatGeo = regGeo(createSculptedHardHatGeo());
  const watchCapGeo = regGeo(createSculptedWatchCapGeo());
  const kerchiefWrapGeo = regGeo(createSculptedKerchiefWrapGeo());
  const kerchiefKnotGeo = regGeo(createRoundedBagGeo(0.056, 0.026, 0.026, 0.008));
  const goggleCupGeo = regGeo(new THREE.CylinderGeometry(0.021, 0.023, 0.018, 12));
  goggleCupGeo.rotateX(Math.PI * 0.5);
  const goggleLensGeo = regGeo(new THREE.CylinderGeometry(0.0165, 0.0165, 0.006, 12));
  goggleLensGeo.rotateX(Math.PI * 0.5);
  const goggleStrapGeo = regGeo(createBodyHuggingBandGeo(0.111, 0.123, 0.014, 0.004));
  const foundryApronFemGeo = regGeo(createSculptedFoundryApronGeo(true));
  const foundryApronMascGeo = regGeo(createSculptedFoundryApronGeo(false));
  const wrenchGeo = regGeo(createSculptedWrenchGeo());
  const toolboxBodyGeo = regGeo(createRoundedBagGeo(0.135, 0.185, 0.34, 0.016));
  const toolboxHandleGeo = regGeo(new THREE.TorusGeometry(0.055, 0.0085, 6, 14, Math.PI));
  toolboxHandleGeo.rotateY(Math.PI * 0.5);
  const lunchboxBodyGeo = regGeo(createRoundedBagGeo(0.115, 0.135, 0.23, 0.014));
  const lunchboxDomeGeo = regGeo(createSculptedLunchboxDomeGeo());
  const blueprintScrollGeo = regGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.34, 12));
  blueprintScrollGeo.rotateX(Math.PI * 0.5);
  const clipboardGeo = regGeo(createRoundedBagGeo(0.016, 0.28, 0.21, 0.004));
  const toolPouchGeo = regGeo(createRoundedBagGeo(0.052, 0.115, 0.088, 0.014));

  const cache = new Map<string, CachedPersonTemplate>();
  const pieceCache = new Map<string, PersonShatterPieceTemplate[]>();
  const _offsetMat = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _footVert = new THREE.Vector3();
  const _invTorsoMat = new THREE.Matrix4();
  const _invBodyMat = new THREE.Matrix4();

  /** Attaches brass-rimmed 1930s industrial safety goggles resting on a hard hat or machinist cap brow. */
  function attachSafetyGoggles(parent: THREE.Group, yOffset: number, zOffset: number): void {
    const gogG = new THREE.Group();
    const strap = new THREE.Mesh(goggleStrapGeo, mats.leatherBlack);
    strap.position.set(0, yOffset, -0.008);
    gogG.add(strap);
    for (const side of [-1, 1] as const) {
      const cup = new THREE.Mesh(goggleCupGeo, mats.agedBrass);
      cup.position.set(side * 0.031, yOffset, zOffset);
      cup.rotation.y = side * 0.22;
      const lens = new THREE.Mesh(goggleLensGeo, mats.tuxedoSatin);
      lens.position.set(side * 0.031, yOffset, zOffset + 0.007);
      lens.rotation.y = side * 0.22;
      gogG.add(cup, lens);
    }
    parent.add(gogG);
  }

  /** Attaches a sculpted 1930s industrial work prop (wrench, toolbox, blueprint/clipboard, or lunchbox) to a hand pivot. */
  function attachIndustrialHandProp(
    hPivot: THREE.Group,
    propIdx: number,
    rawSpecs: PersonShadowSpec[]
  ): void {
    if (propIdx === 0) {
      // Heavy forged steel pipe/monkey wrench
      const wrenchG = new THREE.Group();
      const body = new THREE.Mesh(wrenchGeo, mats.industrialHelmetSteel);
      const collar = new THREE.Mesh(shirtStudGeo, mats.agedBrass);
      collar.scale.set(2.4, 2.4, 2.4);
      collar.position.set(0, -0.31, 0.022);
      wrenchG.add(body, collar);
      wrenchG.position.set(-0.014, -0.045, 0.025);
      wrenchG.rotation.set(0.28, 0.12, -0.08);
      hPivot.add(wrenchG);
    } else if (propIdx === 1) {
      // Enamel mechanic's steel toolbox with brass clasps
      const boxG = new THREE.Group();
      const body = new THREE.Mesh(toolboxBodyGeo, mats.industrialSafetyRed);
      body.position.y = -0.17;
      const handle = new THREE.Mesh(toolboxHandleGeo, mats.industrialHelmetSteel);
      handle.position.y = -0.068;
      const clasp1 = new THREE.Mesh(briefcaseClaspGeo, mats.agedBrass);
      clasp1.position.set(0, -0.095, -0.09);
      const clasp2 = new THREE.Mesh(briefcaseClaspGeo, mats.agedBrass);
      clasp2.position.set(0, -0.095, 0.09);
      boxG.add(body, handle, clasp1, clasp2);
      boxG.position.set(-0.032, -0.045, 0.01);
      hPivot.add(boxG);
      rawSpecs.push({
        parent: boxG,
        template: UNIT_BOX_OCCLUDER,
        offset: new THREE.Vector3(0, -0.17, 0),
        scale: new THREE.Vector3(0.12, 0.165, 0.3),
      });
    } else if (propIdx === 2) {
      // Foreman/inspector clipboard + rolled blueprint scroll
      const clipG = new THREE.Group();
      const board = new THREE.Mesh(clipboardGeo, mats.mahoganyWood);
      const sheet = new THREE.Mesh(clipboardGeo, mats.letterParchment);
      sheet.scale.set(0.6, 0.88, 0.86);
      sheet.position.set(0.008, -0.01, 0);
      const clip = new THREE.Mesh(briefcaseClaspGeo, mats.agedBrass);
      clip.position.set(0.01, 0.12, 0);
      const scroll = new THREE.Mesh(blueprintScrollGeo, mats.countryChambray);
      scroll.position.set(-0.024, -0.02, 0.015);
      clipG.add(board, sheet, clip, scroll);
      clipG.position.set(-0.024, -0.08, 0.025);
      clipG.rotation.set(0.18, 0.1, -0.08);
      hPivot.add(clipG);
    } else {
      // Iconic 1930s domed-top industrial worker's steel lunch pail
      const lunchG = new THREE.Group();
      const body = new THREE.Mesh(lunchboxBodyGeo, mats.industrialCharcoal);
      body.position.y = -0.165;
      const dome = new THREE.Mesh(lunchboxDomeGeo, mats.industrialHelmetSteel);
      dome.position.y = -0.098;
      const handle = new THREE.Mesh(toolboxHandleGeo, mats.leatherBlack);
      handle.scale.set(0.85, 0.85, 0.85);
      handle.position.y = -0.048;
      const latch = new THREE.Mesh(briefcaseClaspGeo, mats.agedBrass);
      latch.scale.set(0.7, 0.7, 0.7);
      latch.position.set(-0.056, -0.105, 0);
      lunchG.add(body, dome, handle, latch);
      lunchG.position.set(-0.028, -0.04, 0.012);
      hPivot.add(lunchG);
      rawSpecs.push({
        parent: lunchG,
        template: UNIT_BOX_OCCLUDER,
        offset: new THREE.Vector3(0, -0.15, 0),
        scale: new THREE.Vector3(0.105, 0.165, 0.21),
      });
    }
  }

  /** Attaches sculpted anatomical ears and flowing hair to headPivot (head+neck+trapezius is SLERP-skinned in Step 2). */
  function populateSculptedMannequinHead(
    headPivot: THREE.Group,
    feminine: boolean,
    hairStyle: 'marcel' | 'bun' | 'mens',
    hairMat: THREE.Material
  ): void {
    // Sculpted anatomical ears aligned to classical canon (brow down to nose base)
    const earY = feminine ? 0.067 : 0.073;
    const earX = feminine ? 0.073 : 0.079;
    const earL = new THREE.Mesh(earLGeo, mats.porcelainSkin);
    earL.position.set(earX, earY, -0.014);
    const earR = new THREE.Mesh(earRGeo, mats.porcelainSkin);
    earR.position.set(-earX, earY, -0.014);
    headPivot.add(earL, earR);

    // Sculpted flowing hair with spline-swept locks/waves hugging the classical cranium
    const hairY = feminine ? 0.088 : 0.095;
    const hairGeo =
      hairStyle === 'marcel' ? marcelBobGeo : hairStyle === 'bun' ? bunHairGeo : mensHairGeo;
    const hair = new THREE.Mesh(hairGeo, hairMat);
    hair.position.set(0, hairY, -0.011);
    headPivot.add(hair);
  }

  /** Assembles the posed sculpted mannequin hierarchy with anatomical `pieceKind` tags for baking or shattering. */
  function assembleMannequin(
    style: PersonStyle,
    poseNum: number,
    vb: number
  ): {
    root: THREE.Group;
    headPivot: THREE.Group;
    posedHeadMesh: THREE.Mesh;
    pose: PoseConfig;
    rawSpecs: PersonShadowSpec[];
    tmpPoseGeos: THREE.BufferGeometry[];
  } {
    const pose = POSES[poseNum];
    const root = new THREE.Group();
    const bodyRoot = new THREE.Group();
    bodyRoot.userData.pieceKind = 'lower' as PersonPieceKind;
    root.add(bodyRoot);

    const torsoPivot = new THREE.Group();
    torsoPivot.userData.pieceKind = 'torso' as PersonPieceKind;
    const headPivot = new THREE.Group();
    headPivot.userData.pieceKind = 'head' as PersonPieceKind;
    const armLPivot = new THREE.Group();
    armLPivot.userData.pieceKind = 'armL' as PersonPieceKind;
    const forearmLPivot = new THREE.Group();
    const handLPivot = new THREE.Group();
    const armRPivot = new THREE.Group();
    armRPivot.userData.pieceKind = 'armR' as PersonPieceKind;
    const forearmRPivot = new THREE.Group();
    const handRPivot = new THREE.Group();

    const thighLPivot = new THREE.Group();
    thighLPivot.userData.pieceKind = 'legL' as PersonPieceKind;
    const shinLPivot = new THREE.Group();
    const ankleLPivot = new THREE.Group();
    const thighRPivot = new THREE.Group();
    thighRPivot.userData.pieceKind = 'legR' as PersonPieceKind;
    const shinRPivot = new THREE.Group();
    const ankleRPivot = new THREE.Group();

    const rawSpecs: PersonShadowSpec[] = [];
    const shoeMeshes: THREE.Mesh[] = [];
    const tmpPoseGeos: THREE.BufferGeometry[] = [];

    const hairPaletteFem = [mats.hairDark, mats.hairBlonde, mats.hairChestnut, mats.hairDark];
    const hairPaletteMasc = [mats.hairDark, mats.hairChestnut, mats.hairDark, mats.hairBlonde];
    const hairMatFem = hairPaletteFem[vb];
    const hairMatMasc = hairPaletteMasc[vb];

    const isFeminine =
      style === 'gown' ||
      style === 'midtown_woman' ||
      style === 'country_woman' ||
      style === 'industrial_woman';

    // Arm & leg material parameters (lofted seamlessly after skeleton pose transforms are evaluated!)
    let armUpperMat: THREE.Material = mats.porcelainSkin;
    let armLowerMat: THREE.Material = mats.porcelainSkin;
    let armSplitT = 0;
    let armCuffMat: THREE.Material | undefined;
    let armPuffSleeve = false;
    let armTailoredSleeve = false;
    let legMat: THREE.Material = mats.porcelainSkin;
    let legTrouserCuff = false;
    let legStripeMat: THREE.Material | undefined;

    if (style === 'gown') {
      const gownMats = [
        mats.gownEmerald,
        mats.gownGold,
        mats.gownSapphire,
        mats.velvetCrimson,
      ];
      const gownMat = gownMats[vb];
      const gloveMat = vb % 2 === 0 ? mats.silkIvory : mats.tuxedoWool;

      armUpperMat = mats.porcelainSkin;
      armLowerMat = gloveMat;
      armSplitT = 0.44;
      armCuffMat = gloveMat;

      // Sculpted pleated evening skirt + sweetheart-cut bodice over sculpted porcelain décolletage!
      const skirt = new THREE.Mesh(gownSkirtGeo, gownMat);
      bodyRoot.add(skirt);

      torsoPivot.position.set(0, 1.02, 0);
      const decolletage = new THREE.Mesh(gownDecolletageGeo, mats.porcelainSkin);
      decolletage.position.y = -1.02;
      const bodice = new THREE.Mesh(gownBodiceGeo, gownMat);
      bodice.position.y = -1.02;
      const sash = new THREE.Mesh(gownSashGeo, vb === 1 ? mats.velvetCrimson : mats.gownGold);
      sash.position.set(0, 0.012, 0);
      torsoPivot.add(decolletage, bodice, sash);
      bodyRoot.add(torsoPivot);

      // Sculpted satin evening heels with arched bare insteps peeking gracefully from gown hem
      for (const side of [-1, 1] as const) {
        const heel = new THREE.Mesh(heelShoeGeo, gownMat);
        heel.position.set(side * 0.082, 0, side > 0 ? 0.095 : -0.01);
        heel.rotation.y = side * 0.12;
        const instep = new THREE.Mesh(heelInstepGeo, mats.porcelainSkin);
        instep.position.copy(heel.position);
        instep.rotation.copy(heel.rotation);
        bodyRoot.add(heel, instep);
        shoeMeshes.push(heel);
      }

      // Sculpted plush fox-fur stole boa draped across shoulders & down left front
      const stole = new THREE.Mesh(furStoleGeo, mats.furStole);
      torsoPivot.add(stole);

      // Catenary-draped double-strand pearl necklace hugging clavicles & décolletage
      const pearls1 = new THREE.Mesh(pearlStrandGeo, mats.silkIvory);
      pearls1.position.set(0, 0.422, -0.002);
      const pearls2 = new THREE.Mesh(pearlStrandLowerGeo, mats.silkIvory);
      pearls2.position.set(0, 0.412, 0.002);
      torsoPivot.add(pearls1, pearls2);

      headPivot.position.set(0, 0.482, 0.012);
      populateSculptedMannequinHead(headPivot, true, 'marcel', hairMatFem);

      // Pearl drop earrings hanging cleanly from sculpted earlobes
      for (const side of [-1, 1] as const) {
        const drop = new THREE.Mesh(earringGeo, mats.silkIvory);
        drop.position.set(side * 0.077, 0.038, -0.01);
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
        brooch.scale.setScalar(0.62);
        brooch.position.set(0.11, 0.028, 0.03);
        brooch.rotation.y = 1.25;
        hatG.add(crown, brim, band, brooch);
        hatG.position.set(0.006, 0.12, -0.012);
        hatG.rotation.set(-0.14, 0, 0.18);
        headPivot.add(hatG);
        rawSpecs.push({
          parent: hatG,
          template: clocheHatOccluder,
          offset: new THREE.Vector3(0, 0.03, 0),
        });
      } else {
        const pin = new THREE.Mesh(hairPinGeo, mats.agedBrass);
        pin.position.set(0.08, 0.132, 0.016);
        pin.rotation.set(0.1, 0.4, -0.35);
        headPivot.add(pin);
      }
      torsoPivot.add(headPivot);

      // Articulated arm skeleton + sculpted mannequin hands + handheld Art Deco clutch
      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.172, 0.355, 0);
        fPivot.position.set(0, -0.265, 0);
        hPivot.position.set(0, -0.235, 0);
        const hand = new THREE.Mesh(side === 1 ? handFLGeo : handFRGeo, gloveMat);
        hPivot.add(hand);

        if (side === -1) {
          const clutch = new THREE.Mesh(
            clutchBodyGeo,
            vb % 2 === 0 ? mats.gownGold : mats.agedBrass
          );
          clutch.position.set(-0.022, -0.088, 0.028);
          clutch.rotation.set(0.18, 0.32, 0.12);
          const clasp = new THREE.Mesh(clutchClaspGeo, mats.silkIvory);
          clasp.position.set(-0.022, -0.04, 0.028);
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
        {
          parent: bodyRoot,
          template: gownSkirtOccluder,
          offset: new THREE.Vector3(0, 0.52, 0),
          scale: new THREE.Vector3(1.0, 1.0, 0.74),
        },
        {
          parent: torsoPivot,
          template: gownBodiceOccluder,
          offset: new THREE.Vector3(0, 0.19, 0),
          scale: new THREE.Vector3(1.0, 1.0, 0.66),
        },
        {
          parent: headPivot,
          template: personHeadOccluder,
          offset: new THREE.Vector3(0, 0.096, -0.015),
          scale: new THREE.Vector3(0.92, 1.0, 1.12),
        }
      );
    } else if (style === 'midtown_woman' || style === 'country_woman') {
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

      armUpperMat = blouseMat;
      armLowerMat = isMidtown ? blouseMat : mats.porcelainSkin;
      armSplitT = isMidtown ? 1.0 : 0.48;
      armCuffMat = isMidtown ? undefined : blouseMat;
      armPuffSleeve = !isMidtown;
      armTailoredSleeve = isMidtown;
      legMat = mats.porcelainSkin;

      // Leg skeleton (seamless sculpted calves lofted after pose!) + sculpted shoe lasts & bare pump insteps
      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        tPivot.position.set(side * 0.088, 0.87, 0);
        sPivot.position.set(0, -0.42, 0);
        ankPivot.position.set(0, -0.41, 0);
        const shoe = new THREE.Mesh(isMidtown ? pumpShoeGeo : workBootGeo, shoeMat);
        shoe.position.set(0, -0.02, 0);
        ankPivot.add(shoe);
        if (isMidtown) {
          const instep = new THREE.Mesh(pumpInstepGeo, mats.porcelainSkin);
          instep.position.copy(shoe.position);
          ankPivot.add(instep);
        }
        sPivot.add(ankPivot);
        tPivot.add(sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);

        rawSpecs.push(
          { parent: sPivot, template: calfFOccluder, offset: new THREE.Vector3(0, -0.21, 0) },
          {
            parent: sPivot,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.39, 0.045),
            scale: new THREE.Vector3(0.072, 0.058, 0.17),
          }
        );
      }

      const skirt = new THREE.Mesh(isMidtown ? midtownSkirtGeo : countrySkirtGeo, dressMat);
      bodyRoot.add(skirt);

      torsoPivot.position.set(0, 1.0, 0);
      const bodice = new THREE.Mesh(isMidtown ? midtownBodiceGeo : countryBodiceGeo, blouseMat);
      bodice.position.y = -1.0;
      torsoPivot.add(bodice);

      // Sculpted wrap-around collar & buttons
      const collar = new THREE.Mesh(collarFemGeo, isMidtown ? mats.silkIvory : mats.countryApron);
      collar.position.set(0, 0.415, -0.002);
      torsoPivot.add(collar);
      for (let bi = 0; bi < 3; bi++) {
        const btn = new THREE.Mesh(buttonGeo, isMidtown ? mats.agedBrass : mats.silkIvory);
        btn.position.set(0, 0.305 - bi * 0.085, 0.145 - bi * 0.012);
        torsoPivot.add(btn);
      }

      if (isMidtown) {
        const belt = new THREE.Mesh(femBeltGeo, shoeMat);
        belt.position.set(0, 0.018, 0);
        const buckle = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
        buckle.position.set(0, 0.018, 0.106);
        torsoPivot.add(belt, buckle);

        if (vb % 2 === 0) {
          const lapL = new THREE.Mesh(notchLapelLGeo, dressMat);
          lapL.scale.set(0.76, 0.76, 0.85);
          lapL.position.set(0.014, 0.16, 0.132);
          const lapR = new THREE.Mesh(notchLapelRGeo, dressMat);
          lapR.scale.set(0.76, 0.76, 0.85);
          lapR.position.set(-0.014, 0.16, 0.132);
          torsoPivot.add(lapL, lapR);
        }
      } else {
        // Non-primitive curved pleated waist apron + sculpted back bow & tie tails
        const apron = new THREE.Mesh(countryApronGeo, mats.countryApron);
        bodyRoot.add(apron);
      }

      headPivot.position.set(0, 0.488, 0.012);
      populateSculptedMannequinHead(
        headPivot,
        true,
        isMidtown ? (vb % 3 === 0 ? 'bun' : 'marcel') : 'bun',
        hairMatFem
      );

      if (isMidtown) {
        if (vb % 2 === 0) {
          const beret = new THREE.Mesh(beretGeo, dressMat);
          beret.position.set(0.016, 0.17, -0.016);
          beret.rotation.set(-0.14, 0, -0.28);
          headPivot.add(beret);
          rawSpecs.push({
            parent: headPivot,
            template: beretOccluder,
            offset: new THREE.Vector3(0.016, 0.17, -0.016),
            rot: new THREE.Euler(-0.14, 0, -0.28),
          });
        } else {
          const hatG = new THREE.Group();
          const crown = new THREE.Mesh(clocheCrownGeo, dressMat);
          const brim = new THREE.Mesh(dayHatBrimGeo, dressMat);
          brim.position.y = 0.014;
          const band = new THREE.Mesh(clocheBandGeo, mats.leatherBlack);
          band.position.y = 0.026;
          hatG.add(crown, brim, band);
          hatG.position.set(0.006, 0.128, -0.012);
          hatG.rotation.set(-0.1, 0, 0.16);
          headPivot.add(hatG);
          rawSpecs.push({
            parent: hatG,
            template: clocheHatOccluder,
            offset: new THREE.Vector3(0, 0.03, 0),
          });
        }
      } else if (vb !== 3) {
        const hatG = new THREE.Group();
        const brim = new THREE.Mesh(strawSunBrimGeo, mats.countryStraw);
        const crown = new THREE.Mesh(strawCrownGeo, mats.countryStraw);
        crown.position.y = 0.052;
        const ribbon = new THREE.Mesh(clocheBandGeo, dressMat);
        ribbon.scale.set(0.96, 0.82, 0.96);
        ribbon.position.y = 0.02;
        hatG.add(brim, crown, ribbon);
        hatG.position.set(0, 0.14, -0.014);
        hatG.rotation.set(-0.12, 0, 0.06);
        headPivot.add(hatG);
        rawSpecs.push(
          { parent: hatG, template: strawBrimOccluder, offset: new THREE.Vector3(0, 0.0, 0) },
          { parent: hatG, template: strawCrownOccluder, offset: new THREE.Vector3(0, 0.052, 0) }
        );
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.178, 0.365, 0);
        fPivot.position.set(0, -0.265, 0);
        hPivot.position.set(0, -0.235, 0);
        const hand = new THREE.Mesh(side === 1 ? handFLGeo : handFRGeo, mats.porcelainSkin);
        hPivot.add(hand);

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
            bagG.position.set(-0.022, -0.04, 0.02);
            bagG.rotation.y = Math.PI * 0.5;
            hPivot.add(bagG);
            rawSpecs.push({
              parent: bagG,
              template: UNIT_BOX_OCCLUDER,
              offset: new THREE.Vector3(0, -0.145, 0),
              scale: new THREE.Vector3(0.21, 0.155, 0.068),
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
          scale: new THREE.Vector3(1.0, 1.0, 0.7),
        },
        {
          parent: torsoPivot,
          template: gownBodiceOccluder,
          offset: new THREE.Vector3(0, 0.19, 0),
          scale: new THREE.Vector3(1.0, 1.0, 0.66),
        },
        {
          parent: headPivot,
          template: personHeadOccluder,
          offset: new THREE.Vector3(0, 0.096, -0.015),
          scale: new THREE.Vector3(0.92, 1.0, 1.12),
        }
      );
    } else if (style === 'industrial_woman') {
      // 1930s Metropolis Industrial Zone Woman: Factory Machinist, Assembly Inspector, Shop Drafter
      const coverallMats = [
        mats.industrialCoverall,
        mats.industrialOlive,
        mats.industrialCharcoal,
        mats.countryDenim,
      ];
      const workMat = coverallMats[vb];
      const shirtMats = [
        mats.countryChambray,
        mats.industrialOlive,
        mats.countryApron,
        mats.industrialCoverall,
      ];
      const topMat = shirtMats[vb];
      const shoeMat = vb % 2 === 0 ? mats.leatherBlack : mats.leatherBrown;
      const wearsTrousers = vb !== 2;
      const wearsGloves = vb === 1;

      armUpperMat = topMat;
      armLowerMat = wearsGloves ? mats.leatherBrown : mats.porcelainSkin;
      armSplitT = wearsGloves ? 0.62 : 0.44;
      armCuffMat = topMat;
      legMat = wearsTrousers ? workMat : mats.tuxedoWool;
      legTrouserCuff = wearsTrousers;

      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        tPivot.position.set(side * (wearsTrousers ? 0.094 : 0.088), wearsTrousers ? 0.88 : 0.87, 0);
        sPivot.position.set(0, -0.42, 0);
        ankPivot.position.set(0, -0.41, 0);
        const shoe = new THREE.Mesh(workBootGeo, shoeMat);
        shoe.position.set(0, -0.02, 0);
        ankPivot.add(shoe);
        sPivot.add(ankPivot);
        tPivot.add(sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);

        rawSpecs.push(
          {
            parent: tPivot,
            template: legPrismOccluder,
            offset: new THREE.Vector3(0, -0.21, 0),
          },
          {
            parent: sPivot,
            template: wearsTrousers ? shinPrismOccluder : calfFOccluder,
            offset: new THREE.Vector3(0, -0.21, 0),
          },
          {
            parent: sPivot,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.39, 0.048),
            scale: new THREE.Vector3(0.076, 0.058, 0.18),
          }
        );
      }

      if (wearsTrousers) {
        const pelvis = new THREE.Mesh(mensPelvisGeo, workMat);
        pelvis.scale.set(0.93, 0.96, 0.93);
        pelvis.position.y = 0.9;
        bodyRoot.add(pelvis);
      } else {
        const skirt = new THREE.Mesh(midtownSkirtGeo, workMat);
        bodyRoot.add(skirt);
        const shopApron = new THREE.Mesh(foundryApronFemGeo, mats.leatherBrown);
        bodyRoot.add(shopApron);
      }

      torsoPivot.position.set(0, 1.0, 0);
      const bodice = new THREE.Mesh(countryBodiceGeo, topMat);
      bodice.position.y = -1.0;
      torsoPivot.add(bodice);

      // Practical open-neck work collar + buttoned boiler-suit placket
      const collar = new THREE.Mesh(collarFemGeo, topMat);
      collar.position.set(0, 0.415, -0.002);
      torsoPivot.add(collar);
      for (let bi = 0; bi < 3; bi++) {
        const btn = new THREE.Mesh(buttonGeo, mats.agedBrass);
        btn.position.set(0, 0.305 - bi * 0.085, 0.145 - bi * 0.012);
        torsoPivot.add(btn);
      }

      // Utility leather shop belt with brass buckle & side leather tool pouch
      const belt = new THREE.Mesh(femBeltGeo, shoeMat);
      belt.position.set(0, 0.018, 0);
      const buckle = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
      buckle.position.set(0, 0.018, 0.106);
      const pouch = new THREE.Mesh(toolPouchGeo, mats.leatherBrown);
      pouch.position.set(0.132, -0.025, 0.025);
      pouch.rotation.y = 0.28;
      torsoPivot.add(belt, buckle, pouch);

      // Bib overalls with integrated shoulder straps & brass rivets on vb === 3
      if (vb === 3) {
        const bib = new THREE.Mesh(overallBibGeo, workMat);
        bib.scale.set(0.88, 0.92, 0.92);
        torsoPivot.add(bib);
        for (const side of [-1, 1] as const) {
          const stud = new THREE.Mesh(buttonGeo, mats.agedBrass);
          stud.position.set(side * 0.072, 0.29, 0.138);
          torsoPivot.add(stud);
        }
      }

      headPivot.position.set(0, 0.488, 0.012);
      populateSculptedMannequinHead(
        headPivot,
        true,
        vb === 0 || vb === 2 ? 'marcel' : 'bun',
        hairMatFem
      );

      if (vb === 0 || vb === 2) {
        // Iconic 1930s knotted factory head-kerchief with sculpted crown bow knot
        const kerchiefMat = vb === 0 ? mats.industrialSafetyRed : mats.industrialCoverall;
        const kerchiefG = new THREE.Group();
        const wrap = new THREE.Mesh(kerchiefWrapGeo, kerchiefMat);
        const knotL = new THREE.Mesh(kerchiefKnotGeo, kerchiefMat);
        knotL.position.set(0.022, 0.088, 0.068);
        knotL.rotation.set(-0.22, 0.3, 0.45);
        const knotR = new THREE.Mesh(kerchiefKnotGeo, kerchiefMat);
        knotR.position.set(-0.022, 0.088, 0.068);
        knotR.rotation.set(-0.22, -0.3, -0.45);
        kerchiefG.add(wrap, knotL, knotR);
        kerchiefG.position.set(0, 0.118, -0.014);
        headPivot.add(kerchiefG);
        rawSpecs.push({
          parent: kerchiefG,
          template: watchCapOccluder,
          offset: new THREE.Vector3(0, 0.04, 0),
        });
      } else if (vb === 1) {
        // Ribbed 1930s amber safety hard hat with pushed-up brass goggles
        const helmetG = new THREE.Group();
        const shell = new THREE.Mesh(hardHatGeo, mats.industrialHelmetAmber);
        helmetG.add(shell);
        attachSafetyGoggles(helmetG, 0.042, 0.118);
        helmetG.position.set(0, 0.128, -0.01);
        helmetG.rotation.set(-0.06, 0, 0.03);
        headPivot.add(helmetG);
        rawSpecs.push({
          parent: helmetG,
          template: hardHatOccluder,
          offset: new THREE.Vector3(0, 0.045, 0),
        });
      } else {
        // Machinist cloth visor cap with brass safety goggles
        const capG = new THREE.Group();
        const crown = new THREE.Mesh(flatCapCrownGeo, mats.industrialCoverall);
        const peak = new THREE.Mesh(flatCapPeakGeo, mats.industrialCharcoal);
        peak.position.set(0, -0.016, 0.088);
        peak.rotation.x = 0.18;
        capG.add(crown, peak);
        capG.position.set(0, 0.178, -0.012);
        capG.rotation.set(-0.04, 0, 0.05);
        headPivot.add(capG);
        rawSpecs.push({
          parent: capG,
          template: beretOccluder,
          offset: new THREE.Vector3(0, 0, 0.01),
        });
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.178, 0.365, 0);
        fPivot.position.set(0, -0.265, 0);
        hPivot.position.set(0, -0.235, 0);
        const hand = new THREE.Mesh(
          side === 1 ? handFLGeo : handFRGeo,
          wearsGloves ? mats.leatherBrown : mats.porcelainSkin
        );
        hPivot.add(hand);

        if (side === -1) {
          attachIndustrialHandProp(hPivot, vb, rawSpecs);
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
          template: wearsTrousers ? tuxWaistOccluder : midtownSkirtOccluder,
          offset: new THREE.Vector3(0, wearsTrousers ? 0.89 : 0.68, 0),
          scale: wearsTrousers
            ? new THREE.Vector3(0.9, 0.94, 0.62)
            : new THREE.Vector3(1.0, 1.0, 0.7),
        },
        {
          parent: torsoPivot,
          template: gownBodiceOccluder,
          offset: new THREE.Vector3(0, 0.19, 0),
          scale: new THREE.Vector3(1.0, 1.0, 0.66),
        },
        {
          parent: headPivot,
          template: personHeadOccluder,
          offset: new THREE.Vector3(0, 0.096, -0.015),
          scale: new THREE.Vector3(0.92, 1.0, 1.12),
        }
      );
    } else if (style === 'industrial_man') {
      // 1930s Metropolis Industrial Zone Man: Steelworker/Riveter, Machinist, Foreman, Dockworker
      const coverallMats = [
        mats.industrialCoverall,
        mats.industrialCharcoal,
        mats.industrialOlive,
        mats.countryDenim,
      ];
      const topMats = [
        mats.industrialCoverall,
        mats.countryChambray,
        mats.industrialOlive,
        mats.industrialCharcoal,
      ];
      const topMat = topMats[vb];
      const trouserMat = coverallMats[vb];
      const shoeMat = vb % 2 === 0 ? mats.leatherBlack : mats.leatherBrown;
      const wearsFoundryApron = vb === 0 || vb === 3;
      const wearsGloves = vb === 0 || vb === 2;
      const isForeman = vb === 2;

      armUpperMat = topMat;
      armLowerMat = wearsGloves
        ? mats.leatherBrown
        : isForeman
          ? topMat
          : mats.porcelainSkin;
      armSplitT = wearsGloves ? 0.64 : isForeman ? 1.0 : 0.44;
      armCuffMat = topMat;
      armTailoredSleeve = isForeman;
      legMat = trouserMat;
      legTrouserCuff = true;

      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        tPivot.position.set(side * 0.1, 0.89, 0);
        sPivot.position.set(0, -0.43, 0);
        ankPivot.position.set(0, -0.42, 0);
        const shoe = new THREE.Mesh(workBootGeo, shoeMat);
        shoe.position.set(0, -0.022, 0);
        ankPivot.add(shoe);
        sPivot.add(ankPivot);
        tPivot.add(sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);

        rawSpecs.push(
          { parent: tPivot, template: legPrismOccluder, offset: new THREE.Vector3(0, -0.215, 0) },
          { parent: sPivot, template: shinPrismOccluder, offset: new THREE.Vector3(0, -0.215, 0) },
          {
            parent: sPivot,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.405, 0.055),
            scale: new THREE.Vector3(0.082, 0.062, 0.2),
          }
        );
      }

      const pelvis = new THREE.Mesh(mensPelvisGeo, trouserMat);
      pelvis.position.y = 0.91;
      bodyRoot.add(pelvis);

      torsoPivot.position.set(0, 0.96, 0);
      const torso = new THREE.Mesh(
        isForeman ? mensJacketTorsoGeo : mensShirtTorsoGeo,
        topMat
      );
      torso.position.y = -0.96;
      torsoPivot.add(torso);

      // Work collar, brass buttons & foreman tie or machinist overalls
      const collar = new THREE.Mesh(
        collarMascGeo,
        isForeman ? mats.countryApron : topMat
      );
      collar.position.set(0, 0.478, -0.002);
      torsoPivot.add(collar);

      if (isForeman) {
        const tie = new THREE.Mesh(neckTieGeo, mats.industrialSafetyRed);
        tie.position.set(0, 0.445, 0.132);
        const lapL = new THREE.Mesh(notchLapelLGeo, topMat);
        lapL.position.set(0.012, 0.19, 0.145);
        const lapR = new THREE.Mesh(notchLapelRGeo, topMat);
        lapR.position.set(-0.012, 0.19, 0.145);
        torsoPivot.add(tie, lapL, lapR);
      } else {
        for (let bi = 0; bi < 4; bi++) {
          const btn = new THREE.Mesh(buttonGeo, mats.agedBrass);
          btn.position.set(0, 0.38 - bi * 0.088, 0.145 - bi * 0.008);
          torsoPivot.add(btn);
        }
      }

      if (wearsFoundryApron) {
        // Heavy scarred leather foundry / boilermaker work apron + brass bib rivets
        const apron = new THREE.Mesh(
          foundryApronMascGeo,
          vb === 0 ? mats.leatherBrown : mats.leatherBlack
        );
        bodyRoot.add(apron);
        for (const side of [-1, 1] as const) {
          const rivet = new THREE.Mesh(buttonGeo, mats.agedBrass);
          rivet.position.set(side * 0.072, 0.36, 0.168);
          torsoPivot.add(rivet);
        }
      } else if (vb === 1) {
        // Heavy canvas machinist bib overalls (integrated shoulder straps) + brass clasps
        const bib = new THREE.Mesh(overallBibGeo, trouserMat);
        torsoPivot.add(bib);
        for (const side of [-1, 1] as const) {
          const stud = new THREE.Mesh(buttonGeo, mats.agedBrass);
          stud.position.set(side * 0.082, 0.315, 0.144);
          torsoPivot.add(stud);
        }
      }

      // Heavy industrial leather tool belt with brass buckle & twin side utility pouches
      const belt = new THREE.Mesh(beltGeo, mats.leatherBlack);
      belt.position.set(0, 0.038, 0);
      const buckle = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
      buckle.position.set(0, 0.038, 0.134);
      const pouchL = new THREE.Mesh(toolPouchGeo, mats.leatherBrown);
      pouchL.position.set(0.168, 0.0, 0.02);
      pouchL.rotation.y = 0.22;
      const pouchR = new THREE.Mesh(toolPouchGeo, mats.leatherBrown);
      pouchR.position.set(-0.168, 0.0, 0.02);
      pouchR.rotation.y = -0.22;
      torsoPivot.add(belt, buckle, pouchL, pouchR);

      headPivot.position.set(0, 0.542, 0.012);
      populateSculptedMannequinHead(headPivot, false, 'mens', hairMatMasc);

      if (vb === 0 || vb === 2) {
        // Sculpted ribbed 1930s industrial hard hat (riveted steel for steelworker, amber bakelite for foreman)
        const helmetG = new THREE.Group();
        const shell = new THREE.Mesh(
          hardHatGeo,
          vb === 0 ? mats.industrialHelmetSteel : mats.industrialHelmetAmber
        );
        helmetG.add(shell);
        if (vb === 0) {
          attachSafetyGoggles(helmetG, 0.044, 0.12);
        }
        helmetG.position.set(0, 0.135, -0.01);
        helmetG.rotation.set(-0.05, 0, 0.04);
        headPivot.add(helmetG);
        rawSpecs.push({
          parent: helmetG,
          template: hardHatOccluder,
          offset: new THREE.Vector3(0, 0.045, 0),
        });
      } else if (vb === 1) {
        // Waxed-canvas machinist flat cap with pushed-up brass safety goggles
        const capG = new THREE.Group();
        const crown = new THREE.Mesh(flatCapCrownGeo, mats.industrialCharcoal);
        const peak = new THREE.Mesh(flatCapPeakGeo, mats.leatherBlack);
        peak.position.set(0, -0.016, 0.088);
        peak.rotation.x = 0.18;
        capG.add(crown, peak);
        attachSafetyGoggles(capG, -0.014, 0.112);
        capG.position.set(0, 0.184, -0.012);
        capG.rotation.set(-0.04, 0, 0.05);
        headPivot.add(capG);
        rawSpecs.push({
          parent: capG,
          template: beretOccluder,
          offset: new THREE.Vector3(0, 0, 0.01),
        });
      } else {
        // Dockworker / boilermaker ribbed knit watch cap
        const beanieG = new THREE.Group();
        const beanie = new THREE.Mesh(watchCapGeo, mats.industrialCoverall);
        beanieG.add(beanie);
        beanieG.position.set(0, 0.132, -0.012);
        beanieG.rotation.set(-0.1, 0, 0.04);
        headPivot.add(beanieG);
        rawSpecs.push({
          parent: beanieG,
          template: watchCapOccluder,
          offset: new THREE.Vector3(0, 0.04, 0),
        });
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.215, 0.425, 0);
        fPivot.position.set(0, -0.285, 0);
        hPivot.position.set(0, -0.255, 0);
        const hand = new THREE.Mesh(
          side === 1 ? handMLGeo : handMRGeo,
          wearsGloves ? mats.leatherBrown : mats.porcelainSkin
        );
        hPivot.add(hand);

        if (side === -1) {
          attachIndustrialHandProp(hPivot, vb, rawSpecs);
        }

        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);

        rawSpecs.push(
          { parent: aPivot, template: upperArmM_Occ, offset: new THREE.Vector3(0, -0.145, 0) },
          { parent: fPivot, template: forearmM_Occ, offset: new THREE.Vector3(0, -0.14, 0) }
        );
      }

      rawSpecs.push(
        {
          parent: bodyRoot,
          template: tuxWaistOccluder,
          offset: new THREE.Vector3(0, 0.9, 0),
          scale: new THREE.Vector3(1.0, 1.0, 0.66),
        },
        {
          parent: torsoPivot,
          template: tuxTorsoOccluder,
          offset: new THREE.Vector3(0, 0.22, 0),
          scale: new THREE.Vector3(1.0, 1.0, 0.64),
        },
        {
          parent: headPivot,
          template: personHeadOccluder,
          offset: new THREE.Vector3(0, 0.104, -0.015),
          scale: new THREE.Vector3(0.96, 1.04, 1.16),
        }
      );
    } else {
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

      armUpperMat = jacketMat;
      armLowerMat = isCountry ? mats.porcelainSkin : jacketMat;
      armSplitT = isCountry ? 0.48 : 1.0;
      armCuffMat = isCountry ? jacketMat : mats.silkIvory;
      armTailoredSleeve = !isCountry;
      legMat = trouserMat;
      // Formal tuxedo trousers have plain uncuffed hems + lustrous satin outer-seam galon braid!
      legTrouserCuff = (!isCountry && !isTux) || isOveralls;
      legStripeMat = isTux ? mats.tuxedoSatin : undefined;

      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        tPivot.position.set(side * 0.1, 0.89, 0);
        sPivot.position.set(0, -0.43, 0);
        ankPivot.position.set(0, -0.42, 0);
        const shoe = new THREE.Mesh(isCountry ? workBootGeo : oxfordShoeGeo, shoeMat);
        shoe.position.set(0, -0.022, 0);
        ankPivot.add(shoe);
        sPivot.add(ankPivot);
        tPivot.add(sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);

        rawSpecs.push(
          { parent: tPivot, template: legPrismOccluder, offset: new THREE.Vector3(0, -0.215, 0) },
          { parent: sPivot, template: shinPrismOccluder, offset: new THREE.Vector3(0, -0.215, 0) },
          {
            parent: sPivot,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.405, 0.055),
            scale: new THREE.Vector3(0.08, 0.058, 0.195),
          }
        );
      }

      const pelvis = new THREE.Mesh(mensPelvisGeo, trouserMat);
      pelvis.position.y = 0.91;
      bodyRoot.add(pelvis);

      torsoPivot.position.set(0, 0.96, 0);
      const torsoGeo = isTux
        ? mensTuxedoTorsoGeo
        : isOvercoat
          ? mensOvercoatTorsoGeo
          : isCountry
            ? mensShirtTorsoGeo
            : mensJacketTorsoGeo;
      const torso = new THREE.Mesh(torsoGeo, jacketMat);
      torso.position.y = -0.96;
      torsoPivot.add(torso);

      // Sculpted formal wing-tip dress collar (tuxedo) or wrap-around tailored shirt collar
      const collar = new THREE.Mesh(
        isTux ? wingCollarGeo : collarMascGeo,
        isCountry ? jacketMat : mats.silkIvory
      );
      collar.position.set(0, isTux ? 0.484 : 0.478, -0.002);
      torsoPivot.add(collar);

      if (isTux) {
        // Continuous lustrous silk-satin collar roll wrapping behind the wing collar into the peak lapels
        const collarRoll = new THREE.Mesh(tuxedoCollarRollGeo, mats.tuxedoSatin);
        collarRoll.position.set(0, 0.474, -0.004);
        torsoPivot.add(collarRoll);

        // Curved 7-pleat marcella evening dress shirt front nested inside the dinner jacket lapel V
        const shirtFront = new THREE.Mesh(tuxedoShirtFrontGeo, mats.silkIvory);
        shirtFront.position.set(0, 0.312, 0.141);
        torsoPivot.add(shirtFront);

        // 3 onyx-and-gold formal dress shirt studs down the pleated center placket
        const studYs = [0.376, 0.316, 0.256];
        const studZs = [0.136, 0.143, 0.145];
        for (let si = 0; si < studYs.length; si++) {
          const stud = new THREE.Mesh(
            shirtStudGeo,
            vb % 2 === 0 ? mats.tuxedoSatin : mats.agedBrass
          );
          stud.position.set(0, studYs[si], studZs[si]);
          torsoPivot.add(stud);
        }

        // Sweeping lustrous silk-satin peak lapels framing the pleated dress shirt
        const lapL = new THREE.Mesh(peakLapelLGeo, mats.tuxedoSatin);
        lapL.position.set(0.008, 0.155, 0.145);
        const lapR = new THREE.Mesh(peakLapelRGeo, mats.tuxedoSatin);
        lapR.position.set(-0.008, 0.155, 0.145);
        torsoPivot.add(lapL, lapR);

        // Authentic formal waist treatment: 4-pleat silk cummerbund (black-tie) OR low-cut evening waistcoat
        if (vb % 2 === 0) {
          const cummerbund = new THREE.Mesh(
            cummerbundGeo,
            vb === 0 ? mats.tuxedoSatin : mats.velvetCrimson
          );
          cummerbund.position.set(0, 0.088, 0.004);
          torsoPivot.add(cummerbund);

          // Delicate crimson silk rosebud boutonniere pinned to left satin peak lapel
          const flower = new THREE.Mesh(boutonniereGeo, mats.velvetCrimson);
          flower.position.set(0.068, 0.368, 0.123);
          flower.rotation.set(-0.18, 0.32, 0.14);
          torsoPivot.add(flower);
        } else {
          const vestMat = vb === 1 ? mats.silkIvory : mats.tuxedoSatin;
          const vest = new THREE.Mesh(eveningWaistcoatGeo, vestMat);
          vest.position.set(0, 0.095, 0.136);
          torsoPivot.add(vest);
          for (let vi = 0; vi < 3; vi++) {
            const vBtn = new THREE.Mesh(
              shirtStudGeo,
              vb === 1 ? mats.agedBrass : mats.tuxedoSatin
            );
            vBtn.position.set(0, 0.142 - vi * 0.028, 0.142);
            torsoPivot.add(vBtn);
          }
        }

        // Sculpted pleated silk bow tie nestled flush between the folded wing-collar tips
        const bowMat =
          vb === 1
            ? mats.silkIvory
            : vb === 3
              ? mats.velvetCrimson
              : mats.tuxedoSatin;
        const bow = new THREE.Mesh(bowTieGeo, bowMat);
        bow.position.set(0, 0.464, 0.084);
        torsoPivot.add(bow);

        // Single sleek satin-covered dinner jacket waist closure button
        const waistBtn = new THREE.Mesh(buttonGeo, mats.tuxedoSatin);
        waistBtn.position.set(0, 0.155, 0.14);
        torsoPivot.add(waistBtn);

        // Satin breast welt pocket + crisp 3-point folded ivory silk pocket square
        const welt = new THREE.Mesh(pocketWeltGeo, mats.tuxedoSatin);
        welt.position.set(0.108, 0.312, 0.128);
        welt.rotation.set(0, 0.34, 0.06);
        const pocketSq = new THREE.Mesh(pocketSquareGeo, mats.silkIvory);
        pocketSq.position.set(0.109, 0.314, 0.127);
        pocketSq.rotation.set(0, 0.34, 0.06);
        torsoPivot.add(welt, pocketSq);

        // Jetted satin hip pocket welts curving along both jacket quarters
        for (const side of [-1, 1] as const) {
          const hipWelt = new THREE.Mesh(hipPocketWeltGeo, mats.tuxedoSatin);
          hipWelt.position.set(side * 0.116, 0.015, 0.114);
          hipWelt.rotation.set(0, side * 0.48, 0);
          torsoPivot.add(hipWelt);
        }
      } else if (isMidtown) {
        const shirtBib = new THREE.Mesh(shirtBibGeo, mats.silkIvory);
        shirtBib.scale.set(0.92, 0.94, 0.92);
        shirtBib.position.set(0, 0.312, 0.132);
        const tieMat = vb % 2 === 0 ? mats.midtownClaret : mats.midtownNavy;
        const tie = new THREE.Mesh(neckTieGeo, tieMat);
        tie.position.set(0, 0.448, 0.124);
        tie.rotation.x = -0.07;
        torsoPivot.add(shirtBib, tie);

        const lapL = new THREE.Mesh(notchLapelLGeo, jacketMat);
        const lapR = new THREE.Mesh(notchLapelRGeo, jacketMat);
        const lScale = isOvercoat ? 1.12 : 0.96;
        lapL.scale.set(lScale, lScale, 1);
        lapR.scale.set(lScale, lScale, 1);
        lapL.position.set(0.015, 0.16, isOvercoat ? 0.148 : 0.14);
        lapR.position.set(-0.015, 0.16, isOvercoat ? 0.148 : 0.14);
        torsoPivot.add(lapL, lapR);

        const belt = new THREE.Mesh(beltGeo, isOvercoat ? jacketMat : shoeMat);
        belt.scale.set(isOvercoat ? 1.1 : 1.0, 1.0, isOvercoat ? 1.12 : 1.0);
        belt.position.set(0, 0.045, 0);
        const buckle = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
        buckle.position.set(0, 0.045, isOvercoat ? 0.144 : 0.13);
        torsoPivot.add(belt, buckle);

        if (isOvercoat) {
          for (const side of [-1, 1] as const) {
            for (let bi = 0; bi < 3; bi++) {
              const btn = new THREE.Mesh(buttonGeo, mats.leatherBrown);
              btn.position.set(side * 0.055, 0.18 - bi * 0.11, 0.146);
              torsoPivot.add(btn);
            }
          }
        } else {
          const welt = new THREE.Mesh(pocketWeltGeo, jacketMat);
          welt.position.set(0.11, 0.314, 0.13);
          welt.rotation.set(0, 0.34, 0.06);
          const pocketSq = new THREE.Mesh(pocketSquareGeo, mats.silkIvory);
          pocketSq.position.set(0.111, 0.316, 0.129);
          pocketSq.rotation.set(0, 0.34, 0.06);
          torsoPivot.add(welt, pocketSq);
        }
      } else {
        if (isOveralls) {
          const overalls = new THREE.Mesh(overallBibGeo, mats.countryDenim);
          torsoPivot.add(overalls);
          for (const side of [-1, 1] as const) {
            const rivet = new THREE.Mesh(buttonGeo, mats.agedBrass);
            rivet.position.set(side * 0.082, 0.315, 0.144);
            torsoPivot.add(rivet);
          }
        } else {
          const vestMat = vb === 1 ? mats.midtownTweed : mats.leatherBrown;
          const vest = new THREE.Mesh(vestFrontGeo, vestMat);
          vest.position.set(0, 0.22, 0.126);
          const belt = new THREE.Mesh(beltGeo, mats.leatherBrown);
          belt.position.set(0, 0.035, 0);
          const buckle = new THREE.Mesh(beltBuckleGeo, mats.agedBrass);
          buckle.position.set(0, 0.035, 0.132);
          torsoPivot.add(vest, belt, buckle);
          for (let bi = 0; bi < 3; bi++) {
            const btn = new THREE.Mesh(buttonGeo, mats.agedBrass);
            btn.position.set(0, 0.32 - bi * 0.095, 0.144);
            torsoPivot.add(btn);
          }
        }
      }

      headPivot.position.set(0, 0.548, 0.012);
      populateSculptedMannequinHead(headPivot, false, 'mens', hairMatMasc);

      if (isTux) {
        if (vb % 2 === 0) {
          // Sleek reduced-circumference oval silk opera top hat hugging the sculpted cranium
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(topHatBrimGeo, mats.tuxedoSatin);
          const crown = new THREE.Mesh(topHatCrownGeo, mats.tuxedoSatin);
          crown.position.y = 0.002;
          const band = new THREE.Mesh(
            topHatBandGeo,
            vb === 0 ? mats.tuxedoWool : mats.velvetCrimson
          );
          band.position.y = 0.019;
          hatG.add(brim, crown, band);
          hatG.position.set(0, 0.164, -0.011);
          hatG.rotation.set(-0.04, 0, 0.045);
          headPivot.add(hatG);
          rawSpecs.push(
            { parent: hatG, template: topHatBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
            { parent: hatG, template: topHatCrownOccluder, offset: new THREE.Vector3(0, 0.082, 0) }
          );
        } else {
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(homburgBrimGeo, mats.tuxedoWool);
          const crown = new THREE.Mesh(homburgCrownGeo, mats.tuxedoWool);
          const band = new THREE.Mesh(fedoraBandGeo, mats.tuxedoSatin);
          band.position.y = 0.018;
          hatG.add(brim, crown, band);
          hatG.position.set(0, 0.158, -0.01);
          hatG.rotation.set(-0.05, 0, 0.05);
          headPivot.add(hatG);
          rawSpecs.push(
            { parent: hatG, template: fedoraBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
            { parent: hatG, template: fedoraCrownOccluder, offset: new THREE.Vector3(0, 0.06, 0) }
          );
        }
      } else if (isMidtown) {
        if (vb !== 2) {
          const hatMat = vb === 1 ? mats.midtownTweed : jacketMat;
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(fedoraBrimGeo, hatMat);
          const crown = new THREE.Mesh(fedoraCrownGeo, hatMat);
          const band = new THREE.Mesh(fedoraBandGeo, mats.leatherBlack);
          band.position.y = 0.018;
          hatG.add(brim, crown, band);
          hatG.position.set(0, 0.156, -0.01);
          hatG.rotation.set(-0.06, 0, 0.07);
          headPivot.add(hatG);
          rawSpecs.push(
            { parent: hatG, template: fedoraBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
            { parent: hatG, template: fedoraCrownOccluder, offset: new THREE.Vector3(0, 0.06, 0) }
          );
        } else {
          const capG = new THREE.Group();
          const crown = new THREE.Mesh(flatCapCrownGeo, mats.midtownTweed);
          const peak = new THREE.Mesh(flatCapPeakGeo, mats.midtownTweed);
          peak.position.set(0, -0.016, 0.088);
          peak.rotation.x = 0.18;
          capG.add(crown, peak);
          capG.position.set(0, 0.184, -0.012);
          capG.rotation.set(-0.04, 0, 0.06);
          headPivot.add(capG);
          rawSpecs.push({
            parent: capG,
            template: beretOccluder,
            offset: new THREE.Vector3(0, 0, 0.01),
          });
        }
      } else {
        if (vb !== 3) {
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(strawFarmBrimGeo, mats.countryStraw);
          const crown = new THREE.Mesh(strawCrownGeo, mats.countryStraw);
          crown.position.y = 0.052;
          const band = new THREE.Mesh(fedoraBandGeo, mats.leatherBrown);
          band.position.y = 0.018;
          hatG.add(brim, crown, band);
          hatG.position.set(0, 0.156, -0.012);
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
          capG.position.set(0, 0.184, -0.012);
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

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.215, 0.425, 0);
        fPivot.position.set(0, -0.285, 0);
        hPivot.position.set(0, -0.255, 0);
        const hand = new THREE.Mesh(side === 1 ? handMLGeo : handMRGeo, mats.porcelainSkin);
        hPivot.add(hand);

        // Gleaming gold cufflinks on protruding white French shirt cuffs for formal tuxedo
        if (isTux) {
          const cufflink = new THREE.Mesh(shirtStudGeo, mats.agedBrass);
          cufflink.position.set(side * 0.025, 0.018, -0.012);
          cufflink.rotation.y = side * Math.PI * 0.5;
          hPivot.add(cufflink);
        }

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
            scale: new THREE.Vector3(0.078, 0.25, 0.34),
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

      if (isTux) {
        const caneG = new THREE.Group();
        caneG.userData.pieceKind = 'prop' as PersonPieceKind;
        const shaft = new THREE.Mesh(caneCrookFullGeo, mats.mahoganyWood);
        const ferrule = new THREE.Mesh(caneFerruleGeo, mats.agedBrass);
        ferrule.position.y = 0.041;
        caneG.add(shaft, ferrule);
        caneG.position.set(-0.295, 0, 0.16);
        caneG.rotation.set(0.05, 0, 0.04);
        root.add(caneG);
        rawSpecs.push({
          parent: caneG,
          template: canePrismOccluder,
          offset: new THREE.Vector3(0, 0.44, 0),
        });
      } else if (isCountry && vb === 1) {
        const staffG = new THREE.Group();
        staffG.userData.pieceKind = 'prop' as PersonPieceKind;
        const shaft = new THREE.Mesh(staffShaftGeo, mats.weatheredWood);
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
          scale: isOvercoat ? new THREE.Vector3(1.0, 1.0, 0.68) : new THREE.Vector3(1.0, 1.0, 0.66),
        },
        {
          parent: torsoPivot,
          template: tuxTorsoOccluder,
          offset: new THREE.Vector3(0, 0.22, 0),
          scale: new THREE.Vector3(1.0, 1.0, 0.64),
        },
        {
          parent: headPivot,
          template: personHeadOccluder,
          offset: new THREE.Vector3(0, 0.104, -0.015),
          scale: new THREE.Vector3(0.96, 1.04, 1.16),
        }
      );
    }

    // 1. Apply articulated pose to skeleton first so spline-lofted limbs match the exact posed joints!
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

    const usesTrouserLegs = !isFeminine || (style === 'industrial_woman' && vb !== 2);
    if (style !== 'gown') {
      const legScale = usesTrouserLegs ? 1.0 : 0.65;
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

    // 2. Skin continuous Head+Neck+Trapezius via cervical SLERP & loft twist-aligned posed arms & legs!
    const posedHeadGeo = createPosedMannequinHeadGeo(
      isFeminine ? headFemGeo : headMascGeo,
      headPivot.position,
      headPivot.rotation
    );
    tmpPoseGeos.push(posedHeadGeo);
    const posedHeadMesh = new THREE.Mesh(
      posedHeadGeo,
      isFeminine ? mats.porcelainFaceFem : mats.porcelainFaceMasc
    );
    posedHeadMesh.userData.pieceKind = 'head' as PersonPieceKind;
    torsoPivot.add(posedHeadMesh);

    root.updateMatrixWorld(true);
    _invTorsoMat.copy(torsoPivot.matrixWorld).invert();
    const _handInTorsoMat = new THREE.Matrix4();
    for (const [side, aPivot, fPivot, hPivot] of [
      [1, armLPivot, forearmLPivot, handLPivot],
      [-1, armRPivot, forearmRPivot, handRPivot],
    ] as const) {
      const pShoulder = new THREE.Vector3().setFromMatrixPosition(aPivot.matrixWorld).applyMatrix4(_invTorsoMat);
      const pElbow = new THREE.Vector3().setFromMatrixPosition(fPivot.matrixWorld).applyMatrix4(_invTorsoMat);
      const pWrist = new THREE.Vector3().setFromMatrixPosition(hPivot.matrixWorld).applyMatrix4(_invTorsoMat);
      _handInTorsoMat.multiplyMatrices(_invTorsoMat, hPivot.matrixWorld);
      const handDownDir = new THREE.Vector3(0, -1, 0).transformDirection(_handInTorsoMat).normalize();
      const handOutDir = new THREE.Vector3(side, 0, 0).transformDirection(_handInTorsoMat).normalize();
      const armPieceHolder = new THREE.Group();
      armPieceHolder.userData.pieceKind = (side > 0 ? 'armL' : 'armR') as PersonPieceKind;
      torsoPivot.add(armPieceHolder);
      tmpPoseGeos.push(
        ...buildSculptedPosedArmMeshes(
          armPieceHolder,
          side,
          pShoulder,
          pElbow,
          pWrist,
          handDownDir,
          handOutDir,
          isFeminine,
          armUpperMat,
          armLowerMat,
          armSplitT,
          armCuffMat,
          armPuffSleeve,
          armTailoredSleeve
        )
      );
    }

    if (style !== 'gown') {
      _invBodyMat.copy(bodyRoot.matrixWorld).invert();
      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        const pHip = new THREE.Vector3().setFromMatrixPosition(tPivot.matrixWorld).applyMatrix4(_invBodyMat);
        const pKnee = new THREE.Vector3().setFromMatrixPosition(sPivot.matrixWorld).applyMatrix4(_invBodyMat);
        const pAnkle = new THREE.Vector3().setFromMatrixPosition(ankPivot.matrixWorld).applyMatrix4(_invBodyMat);
        const legPieceHolder = new THREE.Group();
        legPieceHolder.userData.pieceKind = (side > 0 ? 'legL' : 'legR') as PersonPieceKind;
        bodyRoot.add(legPieceHolder);
        tmpPoseGeos.push(
          ...buildSculptedPosedLegMesh(
            legPieceHolder,
            side,
            pHip,
            pKnee,
            pAnkle,
            !usesTrouserLegs,
            legMat,
            legTrouserCuff,
            legStripeMat
          )
        );
      }
    }

    // 3. Precision foot grounding: shift bodyRoot.position.y so exact lowest shoe vertex sits cleanly at y = 0.0
    root.updateMatrixWorld(true);
    if (shoeMeshes.length > 0 && style !== 'gown') {
      let minFootY = Infinity;
      for (let i = 0; i < shoeMeshes.length; i++) {
        const mesh = shoeMeshes[i];
        const posAttr = mesh.geometry.attributes.position;
        if (!posAttr) continue;
        for (let vi = 0; vi < posAttr.count; vi++) {
          _footVert.fromBufferAttribute(posAttr, vi).applyMatrix4(mesh.matrixWorld);
          if (_footVert.y < minFootY) minFootY = _footVert.y;
        }
      }
      if (Number.isFinite(minFootY)) {
        bodyRoot.position.y -= minFootY;
        root.updateMatrixWorld(true);
      }
    }

    return { root, headPivot, posedHeadMesh, pose, rawSpecs, tmpPoseGeos };
  }

  function bakeShadowSpecsFromRaw(
    rawSpecs: PersonShadowSpec[]
  ): Array<{ template: OccluderTemplate; localMatrix: THREE.Matrix4; isHead: boolean }> {
    const bakedShadowSpecs: Array<{
      template: OccluderTemplate;
      localMatrix: THREE.Matrix4;
      isHead: boolean;
    }> = [];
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
      bakedShadowSpecs.push({
        template: spec.template,
        localMatrix,
        isHead: resolveMeshPieceKind(spec.parent) === 'head',
      });
    }
    return bakedShadowSpecs;
  }

  /**
   * Bakes a filtered subset of meshes into material-merged geometries in `root` space,
   * optionally recentering vertices around `originShift` (e.g., `headPivotPos`).
   */
  function bakeMeshListToParts(
    meshes: THREE.Mesh[],
    invRoot: THREE.Matrix4,
    originShift: THREE.Vector3 | null
  ): BakedStaticPart[] {
    if (meshes.length === 0) return [];
    const shiftMat = originShift
      ? new THREE.Matrix4().makeTranslation(-originShift.x, -originShift.y, -originShift.z)
      : null;
    const relMat = new THREE.Matrix4();
    const finalMat = new THREE.Matrix4();
    const matBuckets = new Map<
      THREE.Material,
      { mat: THREE.Material; renderOrder: number; geos: THREE.BufferGeometry[] }
    >();

    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!mat) continue;
      let bucket = matBuckets.get(mat);
      if (!bucket) {
        bucket = { mat, renderOrder: mesh.renderOrder, geos: [] };
        matBuckets.set(mat, bucket);
      }
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      if (!g.attributes.normal) {
        g.computeVertexNormals();
      }
      if (!g.attributes.uv) {
        g.setAttribute(
          'uv',
          new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)
        );
      }
      for (const attrName of Object.keys(g.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
          g.deleteAttribute(attrName);
        }
      }
      relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
      if (shiftMat) {
        finalMat.multiplyMatrices(shiftMat, relMat);
        g.applyMatrix4(finalMat);
      } else {
        g.applyMatrix4(relMat);
      }
      bucket.geos.push(g);
    }

    const parts: BakedStaticPart[] = [];
    for (const bucket of matBuckets.values()) {
      if (bucket.geos.length === 0) continue;
      let finalGeo: THREE.BufferGeometry;
      if (bucket.geos.length === 1) {
        finalGeo = regGeo(bucket.geos[0]);
      } else {
        const merged = mergeGeometries(bucket.geos, false);
        for (let j = 0; j < bucket.geos.length; j++) bucket.geos[j].dispose();
        if (!merged) continue;
        finalGeo = regGeo(merged);
      }
      finalGeo.computeBoundingBox();
      finalGeo.computeBoundingSphere();
      parts.push({
        geo: finalGeo,
        mat: bucket.mat,
        renderOrder: bucket.renderOrder,
        receiveShadow: true,
      });
    }
    return parts;
  }

  /**
   * Builds (or returns cached) lightweight LOD2 mannequin template + watertight shadow specs
   * for `(style, pose, variantBucket)`. Mid-detail (LOD1) and high-detail (LOD0) meshes are
   * built lazily on demand when the player approaches so block streaming never stalls on
   * high-poly mannequin construction.
   */
  function getOrBuildLodTemplate(
    style: PersonStyle,
    poseIdx: number,
    variantBucket: number
  ): CachedPersonTemplate {
    const poseNum = ((poseIdx % POSES.length) + POSES.length) % POSES.length;
    const vb = ((variantBucket % 4) + 4) % 4;
    const cacheKey = `${style}_${poseNum}_${vb}`;
    const existing = cache.get(cacheKey);
    if (existing) return existing;

    const { lodParts, shadowSpecs, headPivotPos } = buildLodParts(style, poseNum, vb);
    const pose = POSES[poseNum];
    const template: CachedPersonTemplate = {
      parts: null,
      headAccessoryParts: null,
      headFacePart: null,
      midLodParts: null,
      lodParts,
      shadowSpecs,
      letterOffset: new THREE.Vector3(...pose.letterOffset),
      headPivotPos,
      restHeadLocalYaw: pose.torsoTwistY + pose.headRot[1],
    };
    cache.set(cacheKey, template);
    return template;
  }

  function ensureMidLodParts(
    style: PersonStyle,
    poseIdx: number,
    variantBucket: number
  ): BakedStaticPart[] {
    const tpl = getOrBuildLodTemplate(style, poseIdx, variantBucket);
    if (tpl.midLodParts) return tpl.midLodParts;
    const poseNum = ((poseIdx % POSES.length) + POSES.length) % POSES.length;
    const vb = ((variantBucket % 4) + 4) % 4;
    tpl.midLodParts = buildMidLodParts(style, poseNum, vb);
    return tpl.midLodParts;
  }

  function ensureHighDetailParts(
    style: PersonStyle,
    poseIdx: number,
    variantBucket: number
  ): CachedPersonTemplate {
    const tpl = getOrBuildLodTemplate(style, poseIdx, variantBucket);
    if (tpl.parts) return tpl;
    const poseNum = ((poseIdx % POSES.length) + POSES.length) % POSES.length;
    const vb = ((variantBucket % 4) + 4) % 4;
    const { root, headPivot, posedHeadMesh, rawSpecs, tmpPoseGeos } = assembleMannequin(
      style,
      poseNum,
      vb
    );
    root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const headPivotPos = new THREE.Vector3()
      .setFromMatrixPosition(headPivot.matrixWorld)
      .applyMatrix4(invRoot);

    const bodyMeshes: THREE.Mesh[] = [];
    const headAccMeshes: THREE.Mesh[] = [];
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh === posedHeadMesh) return;
      if (resolveMeshPieceKind(mesh) === 'head') {
        headAccMeshes.push(mesh);
      } else {
        bodyMeshes.push(mesh);
      }
    });

    tpl.headPivotPos.copy(headPivotPos);
    tpl.parts = bakeMeshListToParts(bodyMeshes, invRoot, null);
    tpl.headAccessoryParts = bakeMeshListToParts(headAccMeshes, invRoot, headPivotPos);
    const faceBaked = bakeMeshListToParts([posedHeadMesh], invRoot, headPivotPos);
    tpl.headFacePart = faceBaked.length > 0 ? faceBaked[0] : null;
    tpl.shadowSpecs = bakeShadowSpecsFromRaw(rawSpecs);
    for (let i = 0; i < tmpPoseGeos.length; i++) tmpPoseGeos[i].dispose();
    return tpl;
  }

  /**
   * Builds a sculpted half-block medium-detail LOD (~3,000–4,600 triangles) used when a standing
   * person is between half a city block (35 m) and 1 city block (70 m) from the camera.
   * Preserves sculpted 3D Loomis face (`24×20`), curved shoulders, posed spline-lofted arms & legs,
   * tailored torsos/skirts, hats, lapels/aprons/stoles/belts, and major props while omitting
   * close-up micro-details (individual fingers, ears, buttons, studs, pearls, earrings, clasps).
   */
  function buildMidLodParts(
    style: PersonStyle,
    poseNum: number,
    vb: number
  ): BakedStaticPart[] {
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
    const ankleLPivot = new THREE.Group();
    const thighRPivot = new THREE.Group();
    const shinRPivot = new THREE.Group();
    const ankleRPivot = new THREE.Group();

    const shoeMeshes: THREE.Mesh[] = [];
    const tmpGeos: THREE.BufferGeometry[] = [];

    const hairPaletteFem = [mats.hairDark, mats.hairBlonde, mats.hairChestnut, mats.hairDark];
    const hairPaletteMasc = [mats.hairDark, mats.hairChestnut, mats.hairDark, mats.hairBlonde];
    const hairMatFem = hairPaletteFem[vb];
    const hairMatMasc = hairPaletteMasc[vb];

    const isFeminine =
      style === 'gown' ||
      style === 'midtown_woman' ||
      style === 'country_woman' ||
      style === 'industrial_woman';

    let armUpperMat: THREE.Material = mats.porcelainSkin;
    let armLowerMat: THREE.Material = mats.porcelainSkin;
    let armSplitT = 0;
    let armPuffSleeve = false;
    let armTailoredSleeve = false;
    let legMat: THREE.Material = mats.porcelainSkin;

    const addMidHair = (hairStyle: 'marcel' | 'bun' | 'mens', hairMat: THREE.Material) => {
      const hairY = isFeminine ? 0.088 : 0.095;
      const hairGeo =
        hairStyle === 'marcel'
          ? midMarcelBobGeo
          : hairStyle === 'bun'
            ? midBunHairGeo
            : midMensHairGeo;
      const hair = new THREE.Mesh(hairGeo, hairMat);
      hair.position.set(0, hairY, -0.011);
      headPivot.add(hair);
    };

    const addMidIndustrialProp = (hPivot: THREE.Group, propIdx: number) => {
      if (propIdx === 0) {
        const body = new THREE.Mesh(wrenchGeo, mats.industrialHelmetSteel);
        body.position.set(-0.014, -0.045, 0.025);
        body.rotation.set(0.28, 0.12, -0.08);
        hPivot.add(body);
      } else if (propIdx === 1) {
        const body = new THREE.Mesh(toolboxBodyGeo, mats.industrialSafetyRed);
        body.position.set(-0.032, -0.215, 0.01);
        hPivot.add(body);
      } else if (propIdx === 2) {
        const clipG = new THREE.Group();
        const board = new THREE.Mesh(clipboardGeo, mats.mahoganyWood);
        const scroll = new THREE.Mesh(blueprintScrollGeo, mats.countryChambray);
        scroll.position.set(-0.024, -0.02, 0.015);
        clipG.add(board, scroll);
        clipG.position.set(-0.024, -0.08, 0.025);
        clipG.rotation.set(0.18, 0.1, -0.08);
        hPivot.add(clipG);
      } else {
        const lunchG = new THREE.Group();
        const body = new THREE.Mesh(lunchboxBodyGeo, mats.industrialCharcoal);
        body.position.y = -0.165;
        const dome = new THREE.Mesh(lunchboxDomeGeo, mats.industrialHelmetSteel);
        dome.position.y = -0.098;
        lunchG.add(body, dome);
        lunchG.position.set(-0.028, -0.04, 0.012);
        hPivot.add(lunchG);
      }
    };

    if (style === 'gown') {
      const gownMats = [
        mats.gownEmerald,
        mats.gownGold,
        mats.gownSapphire,
        mats.velvetCrimson,
      ];
      const gownMat = gownMats[vb];
      const gloveMat = vb % 2 === 0 ? mats.silkIvory : mats.tuxedoWool;

      armUpperMat = mats.porcelainSkin;
      armLowerMat = gloveMat;
      armSplitT = 0.44;

      bodyRoot.add(new THREE.Mesh(midGownSkirtGeo, gownMat));

      torsoPivot.position.set(0, 1.02, 0);
      const decolletage = new THREE.Mesh(midGownDecolletageGeo, mats.porcelainSkin);
      decolletage.position.y = -1.02;
      const bodice = new THREE.Mesh(midGownBodiceGeo, gownMat);
      bodice.position.y = -1.02;
      const sash = new THREE.Mesh(gownSashGeo, vb === 1 ? mats.velvetCrimson : mats.gownGold);
      sash.position.set(0, 0.012, 0);
      const stole = new THREE.Mesh(furStoleGeo, mats.furStole);
      torsoPivot.add(decolletage, bodice, sash, stole);
      bodyRoot.add(torsoPivot);

      for (const side of [-1, 1] as const) {
        const heel = new THREE.Mesh(midHeelShoeGeo, gownMat);
        heel.position.set(side * 0.082, 0, side > 0 ? 0.095 : -0.01);
        heel.rotation.y = side * 0.12;
        bodyRoot.add(heel);
        shoeMeshes.push(heel);
      }

      headPivot.position.set(0, 0.482, 0.012);
      addMidHair('marcel', hairMatFem);

      if (vb % 2 === 0) {
        const hatG = new THREE.Group();
        const crown = new THREE.Mesh(clocheCrownGeo, gownMat);
        const brim = new THREE.Mesh(clocheBrimGeo, gownMat);
        brim.position.y = 0.016;
        hatG.add(crown, brim);
        hatG.position.set(0.006, 0.12, -0.012);
        hatG.rotation.set(-0.14, 0, 0.18);
        headPivot.add(hatG);
      }
      torsoPivot.add(headPivot);

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.172, 0.355, 0);
        fPivot.position.set(0, -0.265, 0);
        hPivot.position.set(0, -0.235, 0);
        hPivot.add(new THREE.Mesh(midHandFGeo, gloveMat));

        if (side === -1) {
          const clutch = new THREE.Mesh(
            clutchBodyGeo,
            vb % 2 === 0 ? mats.gownGold : mats.agedBrass
          );
          clutch.position.set(-0.022, -0.088, 0.028);
          clutch.rotation.set(0.18, 0.32, 0.12);
          hPivot.add(clutch);
        }

        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);
      }
    } else if (style === 'midtown_woman' || style === 'country_woman') {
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

      armUpperMat = blouseMat;
      armLowerMat = isMidtown ? blouseMat : mats.porcelainSkin;
      armSplitT = isMidtown ? 1.0 : 0.48;
      armPuffSleeve = !isMidtown;
      armTailoredSleeve = isMidtown;
      legMat = mats.porcelainSkin;

      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        tPivot.position.set(side * 0.088, 0.87, 0);
        sPivot.position.set(0, -0.42, 0);
        ankPivot.position.set(0, -0.41, 0);
        const shoe = new THREE.Mesh(isMidtown ? midPumpShoeGeo : midWorkBootGeo, shoeMat);
        shoe.position.set(0, -0.02, 0);
        ankPivot.add(shoe);
        sPivot.add(ankPivot);
        tPivot.add(sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);
      }

      bodyRoot.add(new THREE.Mesh(isMidtown ? midMidtownSkirtGeo : midCountrySkirtGeo, dressMat));

      torsoPivot.position.set(0, 1.0, 0);
      const bodice = new THREE.Mesh(isMidtown ? midMidtownBodiceGeo : midCountryBodiceGeo, blouseMat);
      bodice.position.y = -1.0;
      torsoPivot.add(bodice);

      if (isMidtown) {
        const belt = new THREE.Mesh(femBeltGeo, shoeMat);
        belt.position.set(0, 0.018, 0);
        torsoPivot.add(belt);
        if (vb % 2 === 0) {
          const lapL = new THREE.Mesh(notchLapelLGeo, dressMat);
          lapL.scale.set(0.76, 0.76, 0.85);
          lapL.position.set(0.014, 0.16, 0.132);
          const lapR = new THREE.Mesh(notchLapelRGeo, dressMat);
          lapR.scale.set(0.76, 0.76, 0.85);
          lapR.position.set(-0.014, 0.16, 0.132);
          torsoPivot.add(lapL, lapR);
        }
      } else {
        bodyRoot.add(new THREE.Mesh(countryApronGeo, mats.countryApron));
      }

      headPivot.position.set(0, 0.488, 0.012);
      addMidHair(isMidtown ? (vb % 3 === 0 ? 'bun' : 'marcel') : 'bun', hairMatFem);

      if (isMidtown) {
        if (vb % 2 === 0) {
          const beret = new THREE.Mesh(beretGeo, dressMat);
          beret.position.set(0.016, 0.17, -0.016);
          beret.rotation.set(-0.14, 0, -0.28);
          headPivot.add(beret);
        } else {
          const hatG = new THREE.Group();
          const crown = new THREE.Mesh(clocheCrownGeo, dressMat);
          const brim = new THREE.Mesh(dayHatBrimGeo, dressMat);
          brim.position.y = 0.014;
          hatG.add(crown, brim);
          hatG.position.set(0.006, 0.128, -0.012);
          hatG.rotation.set(-0.1, 0, 0.16);
          headPivot.add(hatG);
        }
      } else if (vb !== 3) {
        const hatG = new THREE.Group();
        const brim = new THREE.Mesh(strawSunBrimGeo, mats.countryStraw);
        const crown = new THREE.Mesh(strawCrownGeo, mats.countryStraw);
        crown.position.y = 0.052;
        hatG.add(brim, crown);
        hatG.position.set(0, 0.14, -0.014);
        hatG.rotation.set(-0.12, 0, 0.06);
        headPivot.add(hatG);
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.178, 0.365, 0);
        fPivot.position.set(0, -0.265, 0);
        hPivot.position.set(0, -0.235, 0);
        hPivot.add(new THREE.Mesh(midHandFGeo, mats.porcelainSkin));

        if (side === -1) {
          if (isMidtown) {
            const bagG = new THREE.Group();
            const body = new THREE.Mesh(handbagBodyGeo, shoeMat);
            body.position.y = -0.145;
            const handle = new THREE.Mesh(handbagHandleGeo, shoeMat);
            handle.position.y = -0.06;
            bagG.add(body, handle);
            bagG.position.set(-0.022, -0.04, 0.02);
            bagG.rotation.y = Math.PI * 0.5;
            hPivot.add(bagG);
          } else if (vb % 2 === 0) {
            const baskG = new THREE.Group();
            const bBody = new THREE.Mesh(basketBodyGeo, mats.countryStraw);
            bBody.position.y = -0.21;
            const bHandle = new THREE.Mesh(basketHandleGeo, mats.countryStraw);
            bHandle.position.y = -0.115;
            baskG.add(bBody, bHandle);
            baskG.position.set(-0.03, -0.02, 0.02);
            hPivot.add(baskG);
          }
        }

        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);
      }
    } else if (style === 'industrial_woman') {
      const coverallMats = [
        mats.industrialCoverall,
        mats.industrialOlive,
        mats.industrialCharcoal,
        mats.countryDenim,
      ];
      const workMat = coverallMats[vb];
      const shirtMats = [
        mats.countryChambray,
        mats.industrialOlive,
        mats.countryApron,
        mats.industrialCoverall,
      ];
      const topMat = shirtMats[vb];
      const shoeMat = vb % 2 === 0 ? mats.leatherBlack : mats.leatherBrown;
      const wearsTrousers = vb !== 2;
      const wearsGloves = vb === 1;

      armUpperMat = topMat;
      armLowerMat = wearsGloves ? mats.leatherBrown : mats.porcelainSkin;
      armSplitT = wearsGloves ? 0.62 : 0.44;
      legMat = wearsTrousers ? workMat : mats.tuxedoWool;

      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        tPivot.position.set(side * (wearsTrousers ? 0.094 : 0.088), wearsTrousers ? 0.88 : 0.87, 0);
        sPivot.position.set(0, -0.42, 0);
        ankPivot.position.set(0, -0.41, 0);
        const shoe = new THREE.Mesh(midWorkBootGeo, shoeMat);
        shoe.position.set(0, -0.02, 0);
        ankPivot.add(shoe);
        sPivot.add(ankPivot);
        tPivot.add(sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);
      }

      if (wearsTrousers) {
        const pelvis = new THREE.Mesh(midMensPelvisGeo, workMat);
        pelvis.scale.set(0.93, 0.96, 0.93);
        pelvis.position.y = 0.9;
        bodyRoot.add(pelvis);
      } else {
        bodyRoot.add(new THREE.Mesh(midMidtownSkirtGeo, workMat));
        bodyRoot.add(new THREE.Mesh(foundryApronFemGeo, mats.leatherBrown));
      }

      torsoPivot.position.set(0, 1.0, 0);
      const bodice = new THREE.Mesh(midCountryBodiceGeo, topMat);
      bodice.position.y = -1.0;
      const belt = new THREE.Mesh(femBeltGeo, shoeMat);
      belt.position.set(0, 0.018, 0);
      torsoPivot.add(bodice, belt);

      if (vb === 3) {
        const bib = new THREE.Mesh(overallBibGeo, workMat);
        bib.scale.set(0.88, 0.92, 0.92);
        torsoPivot.add(bib);
      }

      headPivot.position.set(0, 0.488, 0.012);
      addMidHair(vb === 0 || vb === 2 ? 'marcel' : 'bun', hairMatFem);

      if (vb === 0 || vb === 2) {
        const kerchiefMat = vb === 0 ? mats.industrialSafetyRed : mats.industrialCoverall;
        const wrap = new THREE.Mesh(kerchiefWrapGeo, kerchiefMat);
        wrap.position.set(0, 0.118, -0.014);
        headPivot.add(wrap);
      } else if (vb === 1) {
        const shell = new THREE.Mesh(hardHatGeo, mats.industrialHelmetAmber);
        shell.position.set(0, 0.128, -0.01);
        shell.rotation.set(-0.06, 0, 0.03);
        headPivot.add(shell);
      } else {
        const capG = new THREE.Group();
        const crown = new THREE.Mesh(flatCapCrownGeo, mats.industrialCoverall);
        const peak = new THREE.Mesh(flatCapPeakGeo, mats.industrialCharcoal);
        peak.position.set(0, -0.016, 0.088);
        peak.rotation.x = 0.18;
        capG.add(crown, peak);
        capG.position.set(0, 0.178, -0.012);
        capG.rotation.set(-0.04, 0, 0.05);
        headPivot.add(capG);
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.178, 0.365, 0);
        fPivot.position.set(0, -0.265, 0);
        hPivot.position.set(0, -0.235, 0);
        hPivot.add(new THREE.Mesh(midHandFGeo, wearsGloves ? mats.leatherBrown : mats.porcelainSkin));
        if (side === -1) addMidIndustrialProp(hPivot, vb);
        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);
      }
    } else if (style === 'industrial_man') {
      const coverallMats = [
        mats.industrialCoverall,
        mats.industrialCharcoal,
        mats.industrialOlive,
        mats.countryDenim,
      ];
      const topMats = [
        mats.industrialCoverall,
        mats.countryChambray,
        mats.industrialOlive,
        mats.industrialCharcoal,
      ];
      const topMat = topMats[vb];
      const trouserMat = coverallMats[vb];
      const shoeMat = vb % 2 === 0 ? mats.leatherBlack : mats.leatherBrown;
      const wearsFoundryApron = vb === 0 || vb === 3;
      const wearsGloves = vb === 0 || vb === 2;
      const isForeman = vb === 2;

      armUpperMat = topMat;
      armLowerMat = wearsGloves
        ? mats.leatherBrown
        : isForeman
          ? topMat
          : mats.porcelainSkin;
      armSplitT = wearsGloves ? 0.64 : isForeman ? 1.0 : 0.44;
      armTailoredSleeve = isForeman;
      legMat = trouserMat;

      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        tPivot.position.set(side * 0.1, 0.89, 0);
        sPivot.position.set(0, -0.43, 0);
        ankPivot.position.set(0, -0.42, 0);
        const shoe = new THREE.Mesh(midWorkBootGeo, shoeMat);
        shoe.position.set(0, -0.022, 0);
        ankPivot.add(shoe);
        sPivot.add(ankPivot);
        tPivot.add(sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);
      }

      const pelvis = new THREE.Mesh(midMensPelvisGeo, trouserMat);
      pelvis.position.y = 0.91;
      bodyRoot.add(pelvis);

      torsoPivot.position.set(0, 0.96, 0);
      const torso = new THREE.Mesh(
        isForeman ? midMensJacketTorsoGeo : midMensShirtTorsoGeo,
        topMat
      );
      torso.position.y = -0.96;
      const belt = new THREE.Mesh(beltGeo, mats.leatherBlack);
      belt.position.set(0, 0.038, 0);
      torsoPivot.add(torso, belt);

      if (isForeman) {
        const tie = new THREE.Mesh(neckTieGeo, mats.industrialSafetyRed);
        tie.position.set(0, 0.445, 0.132);
        const lapL = new THREE.Mesh(notchLapelLGeo, topMat);
        lapL.position.set(0.012, 0.19, 0.145);
        const lapR = new THREE.Mesh(notchLapelRGeo, topMat);
        lapR.position.set(-0.012, 0.19, 0.145);
        torsoPivot.add(tie, lapL, lapR);
      }
      if (wearsFoundryApron) {
        bodyRoot.add(
          new THREE.Mesh(foundryApronMascGeo, vb === 0 ? mats.leatherBrown : mats.leatherBlack)
        );
      } else if (vb === 1) {
        torsoPivot.add(new THREE.Mesh(overallBibGeo, trouserMat));
      }

      headPivot.position.set(0, 0.542, 0.012);
      addMidHair('mens', hairMatMasc);

      if (vb === 0 || vb === 2) {
        const shell = new THREE.Mesh(
          hardHatGeo,
          vb === 0 ? mats.industrialHelmetSteel : mats.industrialHelmetAmber
        );
        shell.position.set(0, 0.135, -0.01);
        shell.rotation.set(-0.05, 0, 0.04);
        headPivot.add(shell);
      } else if (vb === 1) {
        const capG = new THREE.Group();
        const crown = new THREE.Mesh(flatCapCrownGeo, mats.industrialCharcoal);
        const peak = new THREE.Mesh(flatCapPeakGeo, mats.leatherBlack);
        peak.position.set(0, -0.016, 0.088);
        peak.rotation.x = 0.18;
        capG.add(crown, peak);
        capG.position.set(0, 0.184, -0.012);
        capG.rotation.set(-0.04, 0, 0.05);
        headPivot.add(capG);
      } else {
        const beanie = new THREE.Mesh(watchCapGeo, mats.industrialCoverall);
        beanie.position.set(0, 0.132, -0.012);
        beanie.rotation.set(-0.1, 0, 0.04);
        headPivot.add(beanie);
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.215, 0.425, 0);
        fPivot.position.set(0, -0.285, 0);
        hPivot.position.set(0, -0.255, 0);
        hPivot.add(new THREE.Mesh(midHandMGeo, wearsGloves ? mats.leatherBrown : mats.porcelainSkin));
        if (side === -1) addMidIndustrialProp(hPivot, vb);
        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);
      }
    } else {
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

      armUpperMat = jacketMat;
      armLowerMat = isCountry ? mats.porcelainSkin : jacketMat;
      armSplitT = isCountry ? 0.48 : 1.0;
      armTailoredSleeve = !isCountry;
      legMat = trouserMat;

      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        tPivot.position.set(side * 0.1, 0.89, 0);
        sPivot.position.set(0, -0.43, 0);
        ankPivot.position.set(0, -0.42, 0);
        const shoe = new THREE.Mesh(isCountry ? midWorkBootGeo : midOxfordShoeGeo, shoeMat);
        shoe.position.set(0, -0.022, 0);
        ankPivot.add(shoe);
        sPivot.add(ankPivot);
        tPivot.add(sPivot);
        bodyRoot.add(tPivot);
        shoeMeshes.push(shoe);
      }

      const pelvis = new THREE.Mesh(midMensPelvisGeo, trouserMat);
      pelvis.position.y = 0.91;
      bodyRoot.add(pelvis);

      torsoPivot.position.set(0, 0.96, 0);
      const torsoGeo = isTux
        ? midMensTuxedoTorsoGeo
        : isOvercoat
          ? midMensOvercoatTorsoGeo
          : isCountry
            ? midMensShirtTorsoGeo
            : midMensJacketTorsoGeo;
      const torso = new THREE.Mesh(torsoGeo, jacketMat);
      torso.position.y = -0.96;
      torsoPivot.add(torso);

      if (isTux) {
        const shirtFront = new THREE.Mesh(shirtBibGeo, mats.silkIvory);
        shirtFront.scale.set(0.92, 0.94, 0.92);
        shirtFront.position.set(0, 0.312, 0.136);
        const lapL = new THREE.Mesh(peakLapelLGeo, mats.tuxedoSatin);
        lapL.position.set(0.008, 0.155, 0.145);
        const lapR = new THREE.Mesh(peakLapelRGeo, mats.tuxedoSatin);
        lapR.position.set(-0.008, 0.155, 0.145);
        const bowMat =
          vb === 1
            ? mats.silkIvory
            : vb === 3
              ? mats.velvetCrimson
              : mats.tuxedoSatin;
        const bow = new THREE.Mesh(bowTieGeo, bowMat);
        bow.position.set(0, 0.464, 0.084);
        torsoPivot.add(shirtFront, lapL, lapR, bow);

        if (vb % 2 === 0) {
          const cummer = new THREE.Mesh(beltGeo, vb === 0 ? mats.tuxedoSatin : mats.velvetCrimson);
          cummer.scale.set(1.01, 2.2, 1.01);
          cummer.position.set(0, 0.088, 0.004);
          torsoPivot.add(cummer);
        } else {
          const vest = new THREE.Mesh(eveningWaistcoatGeo, vb === 1 ? mats.silkIvory : mats.tuxedoSatin);
          vest.position.set(0, 0.095, 0.136);
          torsoPivot.add(vest);
        }
      } else if (isMidtown) {
        const shirtBib = new THREE.Mesh(shirtBibGeo, mats.silkIvory);
        shirtBib.scale.set(0.92, 0.94, 0.92);
        shirtBib.position.set(0, 0.312, 0.132);
        const tieMat = vb % 2 === 0 ? mats.midtownClaret : mats.midtownNavy;
        const tie = new THREE.Mesh(neckTieGeo, tieMat);
        tie.position.set(0, 0.448, 0.124);
        tie.rotation.x = -0.07;
        const lapL = new THREE.Mesh(notchLapelLGeo, jacketMat);
        const lapR = new THREE.Mesh(notchLapelRGeo, jacketMat);
        const lScale = isOvercoat ? 1.12 : 0.96;
        lapL.scale.set(lScale, lScale, 1);
        lapR.scale.set(lScale, lScale, 1);
        lapL.position.set(0.015, 0.16, isOvercoat ? 0.148 : 0.14);
        lapR.position.set(-0.015, 0.16, isOvercoat ? 0.148 : 0.14);
        const belt = new THREE.Mesh(beltGeo, isOvercoat ? jacketMat : shoeMat);
        belt.scale.set(isOvercoat ? 1.1 : 1.0, 1.0, isOvercoat ? 1.12 : 1.0);
        belt.position.set(0, 0.045, 0);
        torsoPivot.add(shirtBib, tie, lapL, lapR, belt);
      } else {
        if (isOveralls) {
          torsoPivot.add(new THREE.Mesh(overallBibGeo, mats.countryDenim));
        } else {
          const vestMat = vb === 1 ? mats.midtownTweed : mats.leatherBrown;
          const vest = new THREE.Mesh(vestFrontGeo, vestMat);
          vest.position.set(0, 0.22, 0.126);
          const belt = new THREE.Mesh(beltGeo, mats.leatherBrown);
          belt.position.set(0, 0.035, 0);
          torsoPivot.add(vest, belt);
        }
      }

      headPivot.position.set(0, 0.548, 0.012);
      addMidHair('mens', hairMatMasc);

      if (isTux) {
        if (vb % 2 === 0) {
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(topHatBrimGeo, mats.tuxedoSatin);
          const crown = new THREE.Mesh(topHatCrownGeo, mats.tuxedoSatin);
          crown.position.y = 0.002;
          hatG.add(brim, crown);
          hatG.position.set(0, 0.164, -0.011);
          hatG.rotation.set(-0.04, 0, 0.045);
          headPivot.add(hatG);
        } else {
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(homburgBrimGeo, mats.tuxedoWool);
          const crown = new THREE.Mesh(homburgCrownGeo, mats.tuxedoWool);
          hatG.add(brim, crown);
          hatG.position.set(0, 0.158, -0.01);
          hatG.rotation.set(-0.05, 0, 0.05);
          headPivot.add(hatG);
        }
      } else if (isMidtown) {
        if (vb !== 2) {
          const hatMat = vb === 1 ? mats.midtownTweed : jacketMat;
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(fedoraBrimGeo, hatMat);
          const crown = new THREE.Mesh(fedoraCrownGeo, hatMat);
          hatG.add(brim, crown);
          hatG.position.set(0, 0.156, -0.01);
          hatG.rotation.set(-0.06, 0, 0.07);
          headPivot.add(hatG);
        } else {
          const capG = new THREE.Group();
          const crown = new THREE.Mesh(flatCapCrownGeo, mats.midtownTweed);
          const peak = new THREE.Mesh(flatCapPeakGeo, mats.midtownTweed);
          peak.position.set(0, -0.016, 0.088);
          peak.rotation.x = 0.18;
          capG.add(crown, peak);
          capG.position.set(0, 0.184, -0.012);
          capG.rotation.set(-0.04, 0, 0.06);
          headPivot.add(capG);
        }
      } else {
        if (vb !== 3) {
          const hatG = new THREE.Group();
          const brim = new THREE.Mesh(strawFarmBrimGeo, mats.countryStraw);
          const crown = new THREE.Mesh(strawCrownGeo, mats.countryStraw);
          crown.position.y = 0.052;
          hatG.add(brim, crown);
          hatG.position.set(0, 0.156, -0.012);
          hatG.rotation.set(-0.08, 0, 0.05);
          headPivot.add(hatG);
        } else {
          const capG = new THREE.Group();
          const crown = new THREE.Mesh(flatCapCrownGeo, mats.countryDenim);
          const peak = new THREE.Mesh(flatCapPeakGeo, mats.countryDenim);
          peak.position.set(0, -0.016, 0.088);
          peak.rotation.x = 0.18;
          capG.add(crown, peak);
          capG.position.set(0, 0.184, -0.012);
          capG.rotation.set(-0.04, 0, 0.06);
          headPivot.add(capG);
        }
      }

      torsoPivot.add(headPivot);
      bodyRoot.add(torsoPivot);

      for (const [side, aPivot, fPivot, hPivot] of [
        [1, armLPivot, forearmLPivot, handLPivot],
        [-1, armRPivot, forearmRPivot, handRPivot],
      ] as const) {
        aPivot.position.set(side * 0.215, 0.425, 0);
        fPivot.position.set(0, -0.285, 0);
        hPivot.position.set(0, -0.255, 0);
        hPivot.add(new THREE.Mesh(midHandMGeo, mats.porcelainSkin));

        if (isMidtown && side === -1 && vb % 2 === 0) {
          const caseG = new THREE.Group();
          const cBody = new THREE.Mesh(briefcaseBodyGeo, mats.leatherBrown);
          cBody.position.y = -0.21;
          const cHandle = new THREE.Mesh(briefcaseHandleGeo, mats.leatherBrown);
          cHandle.position.y = -0.068;
          caseG.add(cBody, cHandle);
          caseG.position.set(-0.025, -0.045, 0.01);
          hPivot.add(caseG);
        } else if (isMidtown && side === 1 && vb === 3) {
          const paper = new THREE.Mesh(newspaperGeo, mats.letterParchment);
          paper.position.set(0.035, -0.08, 0.02);
          paper.rotation.set(0.25, 0.15, 0.18);
          hPivot.add(paper);
        }

        fPivot.add(hPivot);
        aPivot.add(fPivot);
        torsoPivot.add(aPivot);
      }

      if (isTux) {
        const cane = new THREE.Mesh(caneCrookFullGeo, mats.mahoganyWood);
        cane.position.set(-0.295, 0, 0.16);
        cane.rotation.set(0.05, 0, 0.04);
        root.add(cane);
      } else if (isCountry && vb === 1) {
        const staff = new THREE.Mesh(staffShaftGeo, mats.weatheredWood);
        staff.position.set(-0.3, 0, 0.14);
        staff.rotation.set(0.05, 0, 0.06);
        root.add(staff);
      }
    }

    // 1. Apply articulated pose matching LOD0 exactly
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

    const usesTrouserLegs = !isFeminine || (style === 'industrial_woman' && vb !== 2);
    if (style !== 'gown') {
      const legScale = usesTrouserLegs ? 1.0 : 0.65;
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

    // 2. Skin mid-poly 24x20 sculpted head & loft low-detail spline arms & legs
    const posedMidHead = createPosedMannequinHeadGeo(
      isFeminine ? headFemMidGeo : headMascMidGeo,
      headPivot.position,
      headPivot.rotation
    );
    tmpGeos.push(posedMidHead);
    torsoPivot.add(
      new THREE.Mesh(posedMidHead, isFeminine ? mats.porcelainFaceFem : mats.porcelainFaceMasc)
    );

    root.updateMatrixWorld(true);
    _invTorsoMat.copy(torsoPivot.matrixWorld).invert();
    const _handInTorsoMat = new THREE.Matrix4();
    for (const [side, aPivot, fPivot, hPivot] of [
      [1, armLPivot, forearmLPivot, handLPivot],
      [-1, armRPivot, forearmRPivot, handRPivot],
    ] as const) {
      const pShoulder = new THREE.Vector3().setFromMatrixPosition(aPivot.matrixWorld).applyMatrix4(_invTorsoMat);
      const pElbow = new THREE.Vector3().setFromMatrixPosition(fPivot.matrixWorld).applyMatrix4(_invTorsoMat);
      const pWrist = new THREE.Vector3().setFromMatrixPosition(hPivot.matrixWorld).applyMatrix4(_invTorsoMat);
      _handInTorsoMat.multiplyMatrices(_invTorsoMat, hPivot.matrixWorld);
      const handDownDir = new THREE.Vector3(0, -1, 0).transformDirection(_handInTorsoMat).normalize();
      const handOutDir = new THREE.Vector3(side, 0, 0).transformDirection(_handInTorsoMat).normalize();
      tmpGeos.push(
        ...buildSculptedPosedArmMeshes(
          torsoPivot,
          side,
          pShoulder,
          pElbow,
          pWrist,
          handDownDir,
          handOutDir,
          isFeminine,
          armUpperMat,
          armLowerMat,
          armSplitT,
          undefined,
          armPuffSleeve,
          armTailoredSleeve,
          true
        )
      );
    }

    if (style !== 'gown') {
      _invBodyMat.copy(bodyRoot.matrixWorld).invert();
      for (const [side, tPivot, sPivot, ankPivot] of [
        [1, thighLPivot, shinLPivot, ankleLPivot],
        [-1, thighRPivot, shinRPivot, ankleRPivot],
      ] as const) {
        const pHip = new THREE.Vector3().setFromMatrixPosition(tPivot.matrixWorld).applyMatrix4(_invBodyMat);
        const pKnee = new THREE.Vector3().setFromMatrixPosition(sPivot.matrixWorld).applyMatrix4(_invBodyMat);
        const pAnkle = new THREE.Vector3().setFromMatrixPosition(ankPivot.matrixWorld).applyMatrix4(_invBodyMat);
        tmpGeos.push(
          ...buildSculptedPosedLegMesh(
            bodyRoot,
            side,
            pHip,
            pKnee,
            pAnkle,
            !usesTrouserLegs,
            legMat,
            false,
            undefined,
            true
          )
        );
      }
    }

    // 3. Precision foot grounding identical to LOD0 so switching at 35 m never shifts vertical alignment
    root.updateMatrixWorld(true);
    if (shoeMeshes.length > 0 && style !== 'gown') {
      let minFootY = Infinity;
      for (let i = 0; i < shoeMeshes.length; i++) {
        const mesh = shoeMeshes[i];
        const posAttr = mesh.geometry.attributes.position;
        if (!posAttr) continue;
        for (let vi = 0; vi < posAttr.count; vi++) {
          _footVert.fromBufferAttribute(posAttr, vi).applyMatrix4(mesh.matrixWorld);
          if (_footVert.y < minFootY) minFootY = _footVert.y;
        }
      }
      if (Number.isFinite(minFootY)) {
        bodyRoot.position.y -= minFootY;
        root.updateMatrixWorld(true);
      }
    } else {
      const box = new THREE.Box3().setFromObject(root);
      if (Number.isFinite(box.min.y)) {
        bodyRoot.position.y -= box.min.y;
        root.updateMatrixWorld(true);
      }
    }

    const midLodParts = bakeGroupToParts(root, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    return midLodParts;
  }

  /**
   * Builds a frugal (~750-950 triangle) pose-accurate, color-matched distance LOD silhouette
   * used automatically when a standing person is >= 1 city block (70 m) from the camera.
   */
  function buildLodParts(
    style: PersonStyle,
    poseNum: number,
    vb: number
  ): {
    lodParts: BakedStaticPart[];
    shadowSpecs: Array<{ template: OccluderTemplate; localMatrix: THREE.Matrix4; isHead: boolean }>;
    headPivotPos: THREE.Vector3;
  } {
    const pose = POSES[poseNum];
    const root = new THREE.Group();
    const bodyRoot = new THREE.Group();
    root.add(bodyRoot);
    const torsoPivot = new THREE.Group();
    const headPivot = new THREE.Group();
    headPivot.userData.pieceKind = 'head' as PersonPieceKind;
    const tmpGeos: THREE.BufferGeometry[] = [];
    const rawSpecs: PersonShadowSpec[] = [];

    const isFeminine =
      style === 'gown' ||
      style === 'midtown_woman' ||
      style === 'country_woman' ||
      style === 'industrial_woman';
    const hairPaletteFem = [mats.hairDark, mats.hairBlonde, mats.hairChestnut, mats.hairDark];
    const hairPaletteMasc = [mats.hairDark, mats.hairChestnut, mats.hairDark, mats.hairBlonde];
    const hairMat = isFeminine ? hairPaletteFem[vb] : hairPaletteMasc[vb];

    let torsoMat: THREE.Material = mats.tuxedoWool;
    let lowerMat: THREE.Material = mats.tuxedoWool;
    let armMat: THREE.Material = mats.tuxedoWool;
    let legMat: THREE.Material = mats.tuxedoWool;
    let shoeMat: THREE.Material = mats.leatherBlack;
    let isOvercoat = false;
    let wearsSkirt = false;

    if (style === 'gown') {
      const gownMats = [mats.gownEmerald, mats.gownGold, mats.gownSapphire, mats.velvetCrimson];
      torsoMat = gownMats[vb];
      lowerMat = gownMats[vb];
      armMat = vb % 2 === 0 ? mats.silkIvory : mats.tuxedoWool;
      shoeMat = gownMats[vb];
      wearsSkirt = true;
    } else if (style === 'midtown_woman' || style === 'country_woman') {
      const isMid = style === 'midtown_woman';
      const dressMats = isMid
        ? [mats.midtownClaret, mats.midtownNavy, mats.midtownSage, mats.midtownCamel]
        : [mats.countryCalico, mats.countryDenim, mats.countryFlannel, mats.countryChambray];
      const blouseMats = isMid
        ? [mats.silkIvory, mats.midtownCamel, mats.silkIvory, mats.midtownClaret]
        : [mats.countryApron, mats.countryChambray, mats.countryApron, mats.countryFlannel];
      lowerMat = dressMats[vb];
      torsoMat = isMid && vb % 2 === 0 ? lowerMat : blouseMats[vb];
      armMat = isMid ? torsoMat : mats.porcelainSkin;
      legMat = isMid ? mats.porcelainSkin : mats.tuxedoWool;
      shoeMat = isMid ? (vb % 2 === 0 ? mats.leatherBlack : mats.leatherBrown) : mats.leatherBrown;
      wearsSkirt = true;
    } else if (style === 'industrial_woman') {
      const coverallMats = [
        mats.industrialCoverall,
        mats.industrialOlive,
        mats.industrialCharcoal,
        mats.countryDenim,
      ];
      const shirtMats = [
        mats.countryChambray,
        mats.industrialOlive,
        mats.countryApron,
        mats.industrialCoverall,
      ];
      lowerMat = coverallMats[vb];
      torsoMat = shirtMats[vb];
      armMat = vb === 1 ? mats.leatherBrown : torsoMat;
      legMat = vb === 2 ? mats.tuxedoWool : lowerMat;
      shoeMat = vb % 2 === 0 ? mats.leatherBlack : mats.leatherBrown;
      wearsSkirt = vb === 2;
    } else if (style === 'industrial_man') {
      const coverallMats = [
        mats.industrialCoverall,
        mats.industrialCharcoal,
        mats.industrialOlive,
        mats.countryDenim,
      ];
      const topMats = [
        mats.industrialCoverall,
        mats.countryChambray,
        mats.industrialOlive,
        mats.industrialCharcoal,
      ];
      torsoMat = vb === 0 ? mats.leatherBrown : topMats[vb];
      lowerMat = coverallMats[vb];
      armMat = topMats[vb];
      legMat = lowerMat;
      shoeMat = vb % 2 === 0 ? mats.leatherBlack : mats.leatherBrown;
    } else {
      const isTux = style === 'tuxedo';
      const isMid = style === 'midtown_man';
      const isCountry = style === 'country_man';
      isOvercoat = isMid && vb % 2 === 1;
      const midtownSuitMats = [mats.midtownTweed, mats.midtownCamel, mats.midtownNavy, mats.midtownTweed];
      const countryShirtMats = [mats.countryFlannel, mats.countryChambray, mats.countryApron, mats.countryFlannel];
      torsoMat = isTux
        ? vb % 2 === 0
          ? mats.tuxedoWool
          : mats.carSedanDark
        : isMid
          ? midtownSuitMats[vb]
          : countryShirtMats[vb];
      lowerMat = isTux
        ? torsoMat
        : isMid
          ? vb === 1
            ? mats.midtownTweed
            : torsoMat
          : isCountry && vb % 2 === 0
            ? mats.countryDenim
            : mats.midtownTweed;
      armMat = torsoMat;
      legMat = lowerMat;
      shoeMat = isTux || (isMid && vb % 2 === 0) ? mats.leatherBlack : mats.leatherBrown;
    }

    // Pose skeleton
    if (style === 'gown') {
      bodyRoot.rotation.set(0, 0, 0);
      torsoPivot.rotation.set(pose.bodyTiltX, pose.torsoTwistY, pose.bodyTiltZ);
      torsoPivot.position.set(0, 1.02, 0);
    } else {
      bodyRoot.rotation.set(pose.bodyTiltX, 0, pose.bodyTiltZ);
      torsoPivot.rotation.set(0, pose.torsoTwistY, 0);
      torsoPivot.position.set(0, isFeminine ? 1.0 : 0.96, 0);
    }
    bodyRoot.add(torsoPivot);

    // Lower body (skirt or pelvis + simplified legs/shoes)
    if (style === 'gown') {
      const sk = new THREE.Mesh(lodGownSkirtGeo, lowerMat);
      sk.position.set(0, 0.52, 0);
      sk.scale.set(1.0, 1.0, 0.82);
      bodyRoot.add(sk);
      rawSpecs.push({
        parent: bodyRoot,
        template: gownSkirtOccluder,
        offset: new THREE.Vector3(0, 0.52, 0),
        scale: new THREE.Vector3(1.0, 1.0, 0.74),
      });
    } else {
      if (wearsSkirt) {
        const sk = new THREE.Mesh(lodDaySkirtGeo, lowerMat);
        sk.position.set(0, 0.69, 0);
        sk.scale.set(1.0, 1.0, 0.78);
        bodyRoot.add(sk);
        rawSpecs.push({
          parent: bodyRoot,
          template: style === 'country_woman' ? countrySkirtOccluder : midtownSkirtOccluder,
          offset: new THREE.Vector3(0, 0.69, 0),
          scale: new THREE.Vector3(1.0, 1.0, 0.7),
        });
      } else {
        const pelv = new THREE.Mesh(lodPelvisGeo, lowerMat);
        pelv.position.set(0, 0.91, 0);
        pelv.scale.set(isFeminine ? 0.92 : 1.0, 1.0, 0.76);
        bodyRoot.add(pelv);
        rawSpecs.push({
          parent: bodyRoot,
          template: tuxWaistOccluder,
          offset: new THREE.Vector3(0, 0.91, 0),
          scale: new THREE.Vector3(isFeminine ? 0.9 : 1.0, 1.0, isFeminine ? 0.62 : 0.66),
        });
      }
      const legScale = !isFeminine || (style === 'industrial_woman' && vb !== 2) ? 1.0 : 0.65;
      const hipX = isFeminine ? 0.092 : 0.1;
      for (const side of [1, -1] as const) {
        const thRot = side === 1 ? pose.thighLRot : pose.thighRRot;
        const shRot = side === 1 ? pose.shinLRot : pose.shinRRot;
        const tG = new THREE.Group();
        tG.position.set(side * hipX, 0.88, 0);
        tG.rotation.set(thRot[0] * legScale, thRot[1], thRot[2] * legScale);
        const sG = new THREE.Group();
        sG.position.set(0, -0.43, 0);
        sG.rotation.set(shRot[0] * legScale, shRot[1], shRot[2]);
        const legGeo = new THREE.CylinderGeometry(
          isFeminine && wearsSkirt ? 0.048 : 0.068,
          isFeminine && wearsSkirt ? 0.036 : 0.052,
          0.44,
          6
        );
        const shinGeo = new THREE.CylinderGeometry(
          isFeminine && wearsSkirt ? 0.042 : 0.058,
          isFeminine && wearsSkirt ? 0.028 : 0.045,
          0.43,
          6
        );
        tmpGeos.push(legGeo, shinGeo);
        const legCyl = new THREE.Mesh(legGeo, legMat);
        legCyl.position.y = -0.21;
        const shinCyl = new THREE.Mesh(shinGeo, legMat);
        shinCyl.position.y = -0.21;
        const shoe = new THREE.Mesh(lodShoeGeo, shoeMat);
        shoe.position.set(0, -0.42, 0.045);
        tG.add(legCyl, sG);
        sG.add(shinCyl, shoe);
        bodyRoot.add(tG);
        if (!wearsSkirt) {
          rawSpecs.push({ parent: tG, template: legPrismOccluder, offset: new THREE.Vector3(0, -0.21, 0) });
        }
        rawSpecs.push({
          parent: sG,
          template: isFeminine && wearsSkirt ? calfFOccluder : shinPrismOccluder,
          offset: new THREE.Vector3(0, -0.21, 0),
        });
      }
    }

    // Torso
    const tMesh = new THREE.Mesh(
      isOvercoat ? lodOvercoatTorsoGeo : isFeminine ? lodFemTorsoGeo : lodMascTorsoGeo,
      torsoMat
    );
    tMesh.position.set(0, isOvercoat ? 0.08 : isFeminine ? 0.21 : 0.26, 0);
    tMesh.scale.set(1.0, 1.0, 0.68);
    torsoPivot.add(tMesh);
    rawSpecs.push({
      parent: torsoPivot,
      template: isOvercoat
        ? overcoatSkirtOccluder
        : isFeminine
          ? gownBodiceOccluder
          : tuxTorsoOccluder,
      offset: new THREE.Vector3(0, isOvercoat ? 0.16 : isFeminine ? 0.19 : 0.24, 0),
      scale: new THREE.Vector3(1.0, 1.0, isOvercoat ? 0.68 : isFeminine ? 0.66 : 0.64),
    });

    // Low-poly posed arms (6-sided, 2 segments per arm)
    const shX = isFeminine ? 0.175 : 0.21;
    const shY = isFeminine ? 0.365 : 0.425;
    for (const side of [1, -1] as const) {
      const aRot = side === 1 ? pose.armLRot : pose.armRRot;
      const fRot = side === 1 ? pose.forearmLRot : pose.forearmRRot;
      const aG = new THREE.Group();
      aG.position.set(side * shX, shY, 0);
      aG.rotation.set(...aRot);
      const fG = new THREE.Group();
      fG.position.set(0, isFeminine ? -0.26 : -0.28, 0);
      fG.rotation.set(...fRot);
      const uGeo = new THREE.CylinderGeometry(isFeminine ? 0.042 : 0.055, isFeminine ? 0.034 : 0.045, isFeminine ? 0.27 : 0.29, 6);
      const lGeo = new THREE.CylinderGeometry(isFeminine ? 0.034 : 0.044, isFeminine ? 0.025 : 0.034, isFeminine ? 0.27 : 0.29, 6);
      tmpGeos.push(uGeo, lGeo);
      const uMesh = new THREE.Mesh(uGeo, armMat);
      uMesh.position.y = -0.135;
      const lMesh = new THREE.Mesh(lGeo, armMat);
      lMesh.position.y = -0.135;
      aG.add(uMesh, fG);
      fG.add(lMesh);
      torsoPivot.add(aG);
      rawSpecs.push(
        {
          parent: aG,
          template: isFeminine ? upperArmF_Occ : upperArmM_Occ,
          offset: new THREE.Vector3(0, -0.135, 0),
        },
        {
          parent: fG,
          template: isFeminine ? forearmF_Occ : forearmM_Occ,
          offset: new THREE.Vector3(0, -0.135, 0),
        }
      );
    }

    // Low-poly UV-aligned head+neck + hair cap + hat silhouette
    headPivot.position.set(0, isFeminine ? 0.488 : 0.545, 0.012);
    headPivot.rotation.set(...pose.headRot);
    torsoPivot.add(headPivot);
    rawSpecs.push({
      parent: headPivot,
      template: personHeadOccluder,
      offset: new THREE.Vector3(0, isFeminine ? 0.096 : 0.104, -0.015),
      scale: isFeminine ? new THREE.Vector3(0.92, 1.0, 1.12) : new THREE.Vector3(0.96, 1.04, 1.16),
    });

    const posedLodHead = createPosedMannequinHeadGeo(
      isFeminine ? headFemLodGeo : headMascLodGeo,
      headPivot.position,
      headPivot.rotation
    );
    tmpGeos.push(posedLodHead);
    torsoPivot.add(
      new THREE.Mesh(posedLodHead, isFeminine ? mats.porcelainFaceFem : mats.porcelainFaceMasc)
    );

    const hairCap = new THREE.Mesh(lodHairCapGeo, hairMat);
    hairCap.position.set(0, isFeminine ? 0.094 : 0.1, -0.015);
    hairCap.scale.set(0.98, 1.04, 1.12);
    headPivot.add(hairCap);

    // Style-accurate hat silhouette
    if (style === 'tuxedo' && vb % 2 === 0) {
      const brim = new THREE.Mesh(lodTopHatBrimGeo, mats.tuxedoSatin);
      brim.position.set(0, 0.165, -0.01);
      const crown = new THREE.Mesh(lodTopHatCrownGeo, mats.tuxedoSatin);
      crown.position.set(0, 0.24, -0.01);
      headPivot.add(brim, crown);
      rawSpecs.push(
        { parent: headPivot, template: topHatBrimOccluder, offset: new THREE.Vector3(0, 0.165, -0.01) },
        { parent: headPivot, template: topHatCrownOccluder, offset: new THREE.Vector3(0, 0.24, -0.01) }
      );
    } else if ((style === 'tuxedo' && vb % 2 === 1) || (style === 'midtown_man' && vb !== 2)) {
      const hMat = style === 'tuxedo' ? mats.tuxedoWool : torsoMat;
      const brim = new THREE.Mesh(lodFedoraBrimGeo, hMat);
      brim.position.set(0, 0.158, -0.01);
      const crown = new THREE.Mesh(lodFedoraCrownGeo, hMat);
      crown.position.set(0, 0.21, -0.01);
      headPivot.add(brim, crown);
      rawSpecs.push(
        { parent: headPivot, template: fedoraBrimOccluder, offset: new THREE.Vector3(0, 0.158, -0.01) },
        { parent: headPivot, template: fedoraCrownOccluder, offset: new THREE.Vector3(0, 0.21, -0.01) }
      );
    } else if ((style === 'country_woman' || style === 'country_man') && vb !== 3) {
      const brim = new THREE.Mesh(lodStrawBrimGeo, mats.countryStraw);
      brim.position.set(0, 0.152, -0.012);
      const crown = new THREE.Mesh(lodFedoraCrownGeo, mats.countryStraw);
      crown.position.set(0, 0.205, -0.012);
      headPivot.add(brim, crown);
      rawSpecs.push(
        { parent: headPivot, template: strawBrimOccluder, offset: new THREE.Vector3(0, 0.152, -0.012) },
        { parent: headPivot, template: strawCrownOccluder, offset: new THREE.Vector3(0, 0.205, -0.012) }
      );
    } else if (
      (style === 'industrial_man' && (vb === 0 || vb === 2)) ||
      (style === 'industrial_woman' && vb === 1)
    ) {
      const hMat =
        style === 'industrial_man' && vb === 0
          ? mats.industrialHelmetSteel
          : mats.industrialHelmetAmber;
      const dome = new THREE.Mesh(lodHardHatGeo, hMat);
      dome.position.set(0, 0.135, -0.01);
      const brim = new THREE.Mesh(lodHardHatBrimGeo, hMat);
      brim.position.set(0, 0.135, -0.005);
      headPivot.add(dome, brim);
      rawSpecs.push({ parent: headPivot, template: hardHatOccluder, offset: new THREE.Vector3(0, 0.15, -0.01) });
    } else if (style === 'industrial_woman' && (vb === 0 || vb === 2)) {
      const kMat = vb === 0 ? mats.industrialSafetyRed : mats.industrialCoverall;
      const wrap = new THREE.Mesh(lodCapGeo, kMat);
      wrap.position.set(0, 0.125, -0.014);
      headPivot.add(wrap);
    } else if (style === 'industrial_man' && vb === 3) {
      const beanie = new THREE.Mesh(lodCapGeo, mats.industrialCoverall);
      beanie.position.set(0, 0.135, -0.012);
      headPivot.add(beanie);
      rawSpecs.push({ parent: headPivot, template: watchCapOccluder, offset: new THREE.Vector3(0, 0.14, -0.012) });
    } else if (style === 'midtown_woman') {
      const hat = new THREE.Mesh(lodCapGeo, lowerMat);
      hat.scale.set(1.22, 0.52, 1.18);
      hat.position.set(0.01, 0.162, -0.014);
      headPivot.add(hat);
      rawSpecs.push({ parent: headPivot, template: clocheHatOccluder, offset: new THREE.Vector3(0.01, 0.155, -0.014) });
    }

    if (style === 'tuxedo') {
      const cane = new THREE.Mesh(lodCaneGeo, mats.mahoganyWood);
      cane.position.set(-0.295, 0.45, 0.16);
      root.add(cane);
      rawSpecs.push({ parent: root, template: canePrismOccluder, offset: new THREE.Vector3(-0.295, 0.45, 0.16) });
    }

    // Ground cleanly to y = 0
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    if (Number.isFinite(box.min.y)) {
      bodyRoot.position.y -= box.min.y;
      root.updateMatrixWorld(true);
    }

    const headPivotPos = new THREE.Vector3().setFromMatrixPosition(headPivot.matrixWorld);
    const shadowSpecs = bakeShadowSpecsFromRaw(rawSpecs);
    const lodParts = bakeGroupToParts(root, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    return { lodParts, shadowSpecs, headPivotPos };
  }

  const PIECE_MASS: Record<PersonPieceKind, number> = {
    head: 2.2,
    torso: 5.5,
    lower: 6.4,
    armL: 1.6,
    armR: 1.75,
    legL: 2.8,
    legR: 2.8,
    prop: 0.9,
  };

  const PIECE_ORDER: readonly PersonPieceKind[] = [
    'head',
    'torso',
    'lower',
    'armL',
    'armR',
    'legL',
    'legR',
    'prop',
  ];

  /** Resolves the nearest ancestor anatomical `pieceKind` tag for a mesh inside `root`. */
  function resolveMeshPieceKind(obj: THREE.Object3D): PersonPieceKind {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      const kind = cur.userData?.pieceKind as PersonPieceKind | undefined;
      if (kind) return kind;
      cur = cur.parent;
    }
    return 'torso';
  }

  /**
   * Lazily builds and caches the exact sculpted mannequin partitioned into 5–8 large
   * anatomical rigid-body pieces, each recentered around its geometric center of mass
   * with original materials and a watertight CCW-outward shadow occluder.
   */
  function getOrBuildShatterPieces(
    style: PersonStyle,
    poseIdx: number,
    variantBucket: number
  ): readonly PersonShatterPieceTemplate[] {
    const poseNum = ((poseIdx % POSES.length) + POSES.length) % POSES.length;
    const vb = ((variantBucket % 4) + 4) % 4;
    const cacheKey = `${style}_${poseNum}_${vb}`;
    const existing = pieceCache.get(cacheKey);
    if (existing) return existing;

    const { root, tmpPoseGeos } = assembleMannequin(style, poseNum, vb);
    root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();

    const meshesByKind = new Map<PersonPieceKind, THREE.Mesh[]>();
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const kind = resolveMeshPieceKind(mesh);
        let list = meshesByKind.get(kind);
        if (!list) {
          list = [];
          meshesByKind.set(kind, list);
        }
        list.push(mesh);
      }
    });

    const relMat = new THREE.Matrix4();
    const shiftMat = new THREE.Matrix4();
    const centeredMat = new THREE.Matrix4();
    const vertScratch = new THREE.Vector3();
    const box = new THREE.Box3();
    const pieces: PersonShatterPieceTemplate[] = [];

    for (let k = 0; k < PIECE_ORDER.length; k++) {
      const kind = PIECE_ORDER[k];
      const meshes = meshesByKind.get(kind);
      if (!meshes || meshes.length === 0) continue;

      // 1. Compute exact piece bounding box in person-root local space
      box.makeEmpty();
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const posAttr = mesh.geometry.attributes.position;
        if (!posAttr) continue;
        relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
        for (let vi = 0; vi < posAttr.count; vi++) {
          vertScratch.fromBufferAttribute(posAttr, vi).applyMatrix4(relMat);
          box.expandByPoint(vertScratch);
        }
      }
      if (box.isEmpty()) continue;

      const localOrigin = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const halfExtents = size.clone().multiplyScalar(0.5);
      shiftMat.makeTranslation(-localOrigin.x, -localOrigin.y, -localOrigin.z);

      // 2. Bake meshes into material-merged geometries recentered around (0, 0, 0)
      const matBuckets = new Map<
        THREE.Material,
        { mat: THREE.Material; renderOrder: number; receiveShadow: boolean; geos: THREE.BufferGeometry[] }
      >();

      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (!mat) continue;
        let bucket = matBuckets.get(mat);
        if (!bucket) {
          bucket = {
            mat,
            renderOrder: mesh.renderOrder,
            receiveShadow: true,
            geos: [],
          };
          matBuckets.set(mat, bucket);
        }
        const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
        if (!g.attributes.normal) {
          g.computeVertexNormals();
        }
        if (!g.attributes.uv) {
          g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        }
        for (const attrName of Object.keys(g.attributes)) {
          if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
            g.deleteAttribute(attrName);
          }
        }
        relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
        centeredMat.multiplyMatrices(shiftMat, relMat);
        g.applyMatrix4(centeredMat);
        bucket.geos.push(g);
      }

      const parts: BakedStaticPart[] = [];
      for (const bucket of matBuckets.values()) {
        if (bucket.geos.length === 0) continue;
        let finalGeo: THREE.BufferGeometry;
        if (bucket.geos.length === 1) {
          finalGeo = regGeo(bucket.geos[0]);
        } else {
          const merged = mergeGeometries(bucket.geos, false);
          for (let j = 0; j < bucket.geos.length; j++) bucket.geos[j].dispose();
          if (!merged) continue;
          finalGeo = regGeo(merged);
        }
        finalGeo.computeBoundingBox();
        finalGeo.computeBoundingSphere();
        parts.push({
          geo: finalGeo,
          mat: bucket.mat,
          renderOrder: bucket.renderOrder,
          receiveShadow: true,
        });
      }
      if (parts.length === 0) continue;

      const isLimb = kind === 'armL' || kind === 'armR' || kind === 'legL' || kind === 'legR';
      const isProp = kind === 'prop';
      const xzScale = isProp ? 0.64 : isLimb ? 0.54 : 0.66;
      const yScale = isProp ? 0.86 : isLimb ? 0.8 : 0.8;
      const occluder = isProp ? UNIT_BOX_OCCLUDER : unitOctPrismOccluder;
      const occluderScale = new THREE.Vector3(
        Math.max(0.032, size.x * xzScale),
        Math.max(0.038, size.y * yScale),
        Math.max(0.032, size.z * xzScale)
      );

      pieces.push({
        kind,
        parts,
        localOrigin,
        halfExtents,
        mass: PIECE_MASS[kind],
        occluder,
        occluderScale,
      });
    }

    for (let i = 0; i < tmpPoseGeos.length; i++) tmpPoseGeos[i].dispose();
    pieceCache.set(cacheKey, pieces);
    return pieces;
  }

  function appendBakedPartsToGroup(target: THREE.Group, parts: BakedStaticPart[]): void {
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = true;
      target.add(mesh);
    }
  }

  function resolveCacheKey(style: PersonStyle, poseIdx: number, variantSeed: number): string {
    const poseNum = ((poseIdx % POSES.length) + POSES.length) % POSES.length;
    const vb = (((Math.abs(variantSeed) % 4) % 4) + 4) % 4;
    return `${style}_${poseNum}_${vb}`;
  }

  function isMidLodCached(style: PersonStyle, poseIdx: number, variantSeed: number): boolean {
    const existing = cache.get(resolveCacheKey(style, poseIdx, variantSeed));
    return existing !== undefined && existing.midLodParts !== null;
  }

  function isHighDetailCached(style: PersonStyle, poseIdx: number, variantSeed: number): boolean {
    const existing = cache.get(resolveCacheKey(style, poseIdx, variantSeed));
    return existing !== undefined && existing.parts !== null;
  }

  function populateMidLodGroup(
    targetGroup: THREE.Group,
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ): void {
    if (targetGroup.children.length > 0) return;
    const parts = ensureMidLodParts(style, poseIdx, Math.abs(variantSeed) % 4);
    appendBakedPartsToGroup(targetGroup, parts);
  }

  function populateHighDetailFromTemplate(
    targetGroup: THREE.Group,
    tpl: CachedPersonTemplate
  ): void {
    if (!tpl.parts) return;
    appendBakedPartsToGroup(targetGroup, tpl.parts);

    if (tpl.headAccessoryParts && tpl.headAccessoryParts.length > 0) {
      const headAccGroup = new THREE.Group();
      headAccGroup.name = 'PersonHeadAccessoryGroup';
      headAccGroup.position.copy(tpl.headPivotPos);
      appendBakedPartsToGroup(headAccGroup, tpl.headAccessoryParts);
      targetGroup.add(headAccGroup);
    }

    if (tpl.headFacePart) {
      const faceMesh = new THREE.Mesh(tpl.headFacePart.geo, tpl.headFacePart.mat);
      faceMesh.name = 'PersonHeadFaceMesh';
      faceMesh.receiveShadow = true;
      faceMesh.position.copy(tpl.headPivotPos);
      targetGroup.add(faceMesh);
    }
  }

  function populateHighDetailGroup(
    targetGroup: THREE.Group,
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ): void {
    if (targetGroup.children.length > 0) return;
    const tpl = ensureHighDetailParts(style, poseIdx, Math.abs(variantSeed) % 4);
    populateHighDetailFromTemplate(targetGroup, tpl);
  }

  function buildPerson(
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number,
    lazyLod = false
  ): BuiltPerson {
    const vb = Math.abs(variantSeed) % 4;
    const tpl = getOrBuildLodTemplate(style, poseIdx, vb);
    const group = new THREE.Group();

    const highDetailGroup = new THREE.Group();
    const midLodGroup = new THREE.Group();
    const lodGroup = new THREE.Group();
    appendBakedPartsToGroup(lodGroup, tpl.lodParts);

    if (!lazyLod) {
      populateHighDetailFromTemplate(highDetailGroup, ensureHighDetailParts(style, poseIdx, vb));
      appendBakedPartsToGroup(midLodGroup, ensureMidLodParts(style, poseIdx, vb));
      midLodGroup.visible = false;
      lodGroup.visible = false;
    } else {
      // Populate already-cached finer tiers for free; leave cold tiers empty for throttled upgrades
      if (tpl.parts) {
        populateHighDetailFromTemplate(highDetailGroup, tpl);
      }
      if (tpl.midLodParts) {
        appendBakedPartsToGroup(midLodGroup, tpl.midLodParts);
      }
      highDetailGroup.visible = false;
      midLodGroup.visible = false;
      lodGroup.visible = true;
    }

    group.add(highDetailGroup, midLodGroup, lodGroup);

    const shadowSpecs: PersonShadowSpec[] = tpl.shadowSpecs.map((s) => ({
      parent: group,
      template: s.template,
      offset: new THREE.Vector3(),
      localMatrix: s.localMatrix,
      isHead: s.isHead,
    }));

    return {
      group,
      highDetailGroup,
      midLodGroup,
      lodGroup,
      letterOffset: tpl.letterOffset.clone(),
      headPivotPos: tpl.headPivotPos.clone(),
      restHeadLocalYaw: tpl.restHeadLocalYaw,
      shadowSpecs,
    };
  }

  function getShatterPieces(
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ): readonly PersonShatterPieceTemplate[] {
    return getOrBuildShatterPieces(style, poseIdx, Math.abs(variantSeed) % 4);
  }

  function pickStyleForZone(
    zone: PersonZone,
    bx: number,
    bz: number,
    idx: number
  ): PersonStyle {
    const parity = Math.abs(bx + bz + idx) % 2;
    if (zone === 'industrial') {
      return Math.abs(bx * 3 + bz * 5 + idx) % 3 === 0 ? 'industrial_woman' : 'industrial_man';
    }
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
    isMidLodCached,
    isHighDetailCached,
    populateMidLodGroup,
    populateHighDetailGroup,
    getShatterPieces,
    pickStyleForZone,
  };
}
