import * as THREE from 'three';

/**
 * Shared G2-continuous clothoid turn geometry and Ackermann steering / bump-recovery
 * kinematics for driving cars, taxis, freight trucks, and cargo vans.
 *
 * Coordinate convention (matching Three.js vehicle models in drivingCars/drivingTrucks):
 * - Forward heading: fwd = (sin(yaw), cos(yaw))  [local +Z]
 * - Vehicle LEFT:    left = (fwdZ, -fwdX)         [local +X]
 * - Vehicle RIGHT:   right = (-fwdZ, fwdX)        [local -X]
 * - Positive curvature & positive steerAngle turn LEFT (+yaw).
 * - Positive lateral acceleration toward LEFT throws the roof outward to the RIGHT (+rotation.z).
 */

export type BumpRecoverStage = 'none' | 'stun' | 'backup' | 'pause' | 'forward';

// ============================================================================
// 1. G2-CONTINUOUS CLOTHOID-EASED 90-DEGREE TURN LOOKUP TABLE
// ============================================================================
// Curvature profile f(u) on normalized arc length u in [0, 1]:
//   - Entry ramp [0, ALPHA]:      0.5 * (1 - cos(pi * u / ALPHA))
//   - Constant apex [ALPHA, 1-A]: 1.0
//   - Exit ramp [1-ALPHA, 1]:     0.5 * (1 - cos(pi * (1 - u) / ALPHA))
// Properties: f(0) = f'(0) = f(1) = f'(1) = 0 -> zero lateral acceleration AND
// zero lateral jerk at both turn entry and turn exit!

const CLOTHOID_ALPHA = 0.35;
const CLOTHOID_FBAR = 1.0 - CLOTHOID_ALPHA; // 0.65
const CLOTHOID_SAMPLES = 128;

function clothoidCurvatureShape(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < CLOTHOID_ALPHA) {
    return 0.5 * (1 - Math.cos((Math.PI * u) / CLOTHOID_ALPHA));
  }
  if (u > 1 - CLOTHOID_ALPHA) {
    return 0.5 * (1 - Math.cos((Math.PI * (1 - u)) / CLOTHOID_ALPHA));
  }
  return 1.0;
}

function clothoidHeadingAngle(u: number): number {
  const uc = THREE.MathUtils.clamp(u, 0, 1);
  let F: number;
  if (uc < CLOTHOID_ALPHA) {
    F = 0.5 * uc - (CLOTHOID_ALPHA / (2 * Math.PI)) * Math.sin((Math.PI * uc) / CLOTHOID_ALPHA);
  } else if (uc <= 1 - CLOTHOID_ALPHA) {
    F = uc - 0.5 * CLOTHOID_ALPHA;
  } else {
    const w = 1 - uc;
    F =
      CLOTHOID_FBAR -
      (0.5 * w - (CLOTHOID_ALPHA / (2 * Math.PI)) * Math.sin((Math.PI * w) / CLOTHOID_ALPHA));
  }
  return (Math.PI * 0.5 * F) / CLOTHOID_FBAR;
}

const CLOTHOID_UX = new Float64Array(CLOTHOID_SAMPLES + 1);
const CLOTHOID_UY = new Float64Array(CLOTHOID_SAMPLES + 1);

// Integrate unit displacement with Simpson's rule (sub-millimeter precision)
(() => {
  const subSteps = 16;
  const du = 1 / CLOTHOID_SAMPLES;
  const h = du / subSteps;
  let accX = 0;
  let accY = 0;
  CLOTHOID_UX[0] = 0;
  CLOTHOID_UY[0] = 0;
  for (let i = 0; i < CLOTHOID_SAMPLES; i++) {
    const uBase = i * du;
    let segX = 0;
    let segY = 0;
    for (let s = 0; s < subSteps; s++) {
      const u0 = uBase + s * h;
      const uMid = u0 + 0.5 * h;
      const u1 = u0 + h;
      const th0 = clothoidHeadingAngle(u0);
      const thM = clothoidHeadingAngle(uMid);
      const th1 = clothoidHeadingAngle(u1);
      segX += (h / 6) * (Math.cos(th0) + 4 * Math.cos(thM) + Math.cos(th1));
      segY += (h / 6) * (Math.sin(th0) + 4 * Math.sin(thM) + Math.sin(th1));
    }
    accX += segX;
    accY += segY;
    CLOTHOID_UX[i + 1] = accX;
    CLOTHOID_UY[i + 1] = accY;
  }
  // Normalize by exact symmetry integral c = accX (= accY) so endpoint is strictly (1, 1)
  const c = 0.5 * (accX + accY);
  for (let i = 0; i <= CLOTHOID_SAMPLES; i++) {
    CLOTHOID_UX[i] /= c;
    CLOTHOID_UY[i] /= c;
  }
  CLOTHOID_UX[CLOTHOID_SAMPLES] = 1.0;
  CLOTHOID_UY[CLOTHOID_SAMPLES] = 1.0;
})();

// Exact integral c = int_0^1 cos(theta(u)) du for CLOTHOID_ALPHA = 0.35
const CLOTHOID_UNIT_C = (() => {
  const N = 2048;
  const du = 1 / N;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const u0 = i * du;
    const uM = u0 + 0.5 * du;
    const u1 = u0 + du;
    sum +=
      (du / 6) *
      (Math.cos(clothoidHeadingAngle(u0)) +
        4 * Math.cos(clothoidHeadingAngle(uM)) +
        Math.cos(clothoidHeadingAngle(u1)));
  }
  return sum;
})();

/** Ratio of total clothoid arc length L to corner tangent offset D (~1.6798). */
export const CLOTHOID_LEN_PER_OFFSET = 1.0 / CLOTHOID_UNIT_C;

/** Ratio of peak apex curvature kappa_max to (1 / D) (~1.4387). */
export const CLOTHOID_PEAK_CURV_TIMES_OFFSET =
  (Math.PI * 0.5 * CLOTHOID_UNIT_C) / CLOTHOID_FBAR;

/** Ratio of minimum apex radius R_min to corner tangent offset D (~0.6951). */
export const CLOTHOID_RMIN_OVER_OFFSET = 1.0 / CLOTHOID_PEAK_CURV_TIMES_OFFSET;

/**
 * Computes comfortable cornering speed limit (m/s) for a G2 clothoid 90-degree turn
 * with corner tangent offset `turnOffset` and peak lateral acceleration `maxLatAccel` (m/s^2).
 */
export function computeClothoidTurnSpeedLimit(
  turnOffset: number,
  maxLatAccel: number
): number {
  const rMin = Math.max(0.5, turnOffset * CLOTHOID_RMIN_OVER_OFFSET);
  return Math.sqrt(Math.max(0.1, maxLatAccel * rMin));
}

export interface ClothoidTurnSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  curvature: number;
}

/**
 * Evaluates a G2-continuous 90-degree clothoid turn starting at (x0, z0) with unit
 * tangent (t0x, t0z) and ending at (x0 + D*t0x + D*t1x, z0 + D*t0z + D*t1z) with
 * orthogonal unit tangent (t1x, t1z), at normalized arc-length parameter u in [0, 1].
 */
export function sampleClothoidQuarterTurn(
  x0: number,
  z0: number,
  t0x: number,
  t0z: number,
  t1x: number,
  t1z: number,
  turnOffset: number,
  peakSignedCurvature: number,
  uRaw: number,
  out: ClothoidTurnSample
): ClothoidTurnSample {
  const u = THREE.MathUtils.clamp(uRaw, 0, 1);
  const fIdx = u * CLOTHOID_SAMPLES;
  const i0 = Math.min(CLOTHOID_SAMPLES - 1, Math.floor(fIdx));
  const frac = fIdx - i0;

  // Cubic Hermite interpolation on the unit table using exact analytic tangents
  const h = 1 / CLOTHOID_SAMPLES;
  const th0 = clothoidHeadingAngle(i0 * h);
  const th1 = clothoidHeadingAngle((i0 + 1) * h);
  const dScale = h / CLOTHOID_UNIT_C;
  const m0x = Math.cos(th0) * dScale;
  const m1x = Math.cos(th1) * dScale;
  const m0y = Math.sin(th0) * dScale;
  const m1y = Math.sin(th1) * dScale;

  const t2 = frac * frac;
  const t3 = t2 * frac;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + frac;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const ux =
    h00 * CLOTHOID_UX[i0] + h10 * m0x + h01 * CLOTHOID_UX[i0 + 1] + h11 * m1x;
  const uy =
    h00 * CLOTHOID_UY[i0] + h10 * m0y + h01 * CLOTHOID_UY[i0 + 1] + h11 * m1y;

  const th = clothoidHeadingAngle(u);
  const cosTh = Math.cos(th);
  const sinTh = Math.sin(th);

  out.x = x0 + turnOffset * (ux * t0x + uy * t1x);
  out.z = z0 + turnOffset * (ux * t0z + uy * t1z);
  out.tx = cosTh * t0x + sinTh * t1x;
  out.tz = cosTh * t0z + sinTh * t1z;
  out.curvature = peakSignedCurvature * clothoidCurvatureShape(u);
  return out;
}

// ============================================================================
// 2. C2-CONTINUOUS S-CURVE & SWERVE KERNELS (ZERO ENTRY/EXIT CURVATURE JUMP)
// ============================================================================

/**
 * Quintic smootherstep ease(u) = u^3 * (10 - 15u + 6u^2) and its first two derivatives
 * with respect to u. Has e'(0) = e'(1) = 0 AND e''(0) = e''(1) = 0.
 */
export function evalQuinticSCurve(
  uRaw: number,
  out: { ease: number; dEase: number; d2Ease: number }
): void {
  const u = THREE.MathUtils.clamp(uRaw, 0, 1);
  const u2 = u * u;
  const u3 = u2 * u;
  const om = 1 - u;
  out.ease = u3 * (10 - 15 * u + 6 * u2);
  out.dEase = 30 * u2 * om * om;
  out.d2Ease = 60 * u * om * (1 - 2 * u);
}

/**
 * C2-continuous bell swerve kernel b(theta) = cos^4(theta / 2) for theta in (-pi, pi).
 * Has b(+-pi) = b'(+-pi) = b''(+-pi) = 0, eliminating lateral acceleration spikes
 * when entering or leaving monorail footing swerves.
 */
export function evalC2SwerveBump(
  ds: number,
  halfWidth: number,
  out: { val: number; dVal: number; d2Val: number }
): void {
  if (halfWidth <= 0.25 || Math.abs(ds) >= halfWidth) {
    out.val = 0;
    out.dVal = 0;
    out.d2Val = 0;
    return;
  }
  const k = Math.PI / halfWidth;
  const halfTheta = 0.5 * k * ds;
  const c = Math.cos(halfTheta);
  const s = Math.sin(halfTheta);
  const c2 = c * c;
  out.val = c2 * c2;
  out.dVal = -2 * c2 * c * s * k;
  out.d2Val = c2 * (3 * s * s - c2) * k * k;
}

// ============================================================================
// 3. ACKERMANN STEERING & BUMP-REPOSITIONING HELPERS
// ============================================================================

export function wrapAngleRad(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * Moves current steering angle smoothly toward target angle at a bounded
 * steering wheel slew rate (rad/s) so front wheels never teleport.
 */
export function slewSteerAngle(
  current: number,
  target: number,
  maxRateRadPerSec: number,
  dt: number
): number {
  const maxStep = maxRateRadPerSec * dt;
  return current + THREE.MathUtils.clamp(target - current, -maxStep, maxStep);
}

/**
 * Computes pure-pursuit Ackermann front-wheel steering angle to smoothly track
 * lookahead point (targetX, targetZ) from vehicle pose (x, z, fwdX, fwdZ).
 * Works identically for both forward travel (target ahead) and reverse travel
 * (target behind, tail-first).
 */
export function computePurePursuitSteer(
  x: number,
  z: number,
  fwdX: number,
  fwdZ: number,
  targetX: number,
  targetZ: number,
  wheelbase: number,
  maxSteerRad: number
): number {
  const dx = targetX - x;
  const dz = targetZ - z;
  // Vehicle local LEFT unit vector is (fwdZ, -fwdX)
  const localLeft = dx * fwdZ - dz * fwdX;
  const distSq = Math.max(4.0, dx * dx + dz * dz);
  const kappa = (2.0 * localLeft) / distSq;
  return THREE.MathUtils.clamp(Math.atan(wheelbase * kappa), -maxSteerRad, maxSteerRad);
}

/**
 * Computes desired Ackermann steering angle during the backup phase of a bump
 * recovery maneuver so reversing swings the vehicle's nose back toward the lane.
 *
 * - `latErr`: signed displacement along path RIGHT normal (+ = right of lane, - = left of lane).
 * - `yawErr`: wrapAngle(vehicleYaw - pathYaw) (+ = nose pointing left of lane).
 * - `travelSign`: +1 for normal forward road travel (backing up uses v < 0),
 *                 -1 for reverse yard departure (pulling forward uses v > 0).
 * - `nearCurbLimit`: true if backing further outward would approach the curb edge.
 */
export function computeBackupRecoverySteer(
  latErr: number,
  yawErr: number,
  travelSign: 1 | -1,
  maxSteerRad: number,
  nearCurbLimit: boolean
): number {
  // When right of lane (latErr > 0), we want nose angled LEFT (+yawErr) so the subsequent
  // forward pull arcs cleanly into the lane. If near the curb edge, moderate the target angle
  // so the rear bumper doesn't swing onto the sidewalk.
  const absLat = Math.abs(latErr);
  const latSign = latErr >= 0 ? 1 : -1;
  const rawDesiredYaw =
    absLat > 0.25
      ? latSign * THREE.MathUtils.clamp(0.16 + absLat * 0.08, 0.18, nearCurbLimit ? 0.18 : 0.36)
      : 0;
  // For reverse yard departure (travelSign = -1), we simply want to straighten yawErr -> 0
  const desiredYawErr = travelSign > 0 ? rawDesiredYaw : 0;
  const hErr = wrapAngleRad(desiredYawErr - yawErr);
  // During backup, velocity sign is -travelSign, and dyaw/dt = (v / L) * tan(steer),
  // so steer sign must be -travelSign * sign(hErr) to drive yawErr -> desiredYawErr.
  return THREE.MathUtils.clamp(-travelSign * hErr * 2.1, -maxSteerRad, maxSteerRad);
}

/**
 * Advances a 2D vehicle pose using exact non-holonomic Ackermann bicycle kinematics
 * (strictly zero sideways tire slip).
 */
export function stepAckermannPose(
  pose: { x: number; z: number; yaw: number; fwdX: number; fwdZ: number },
  signedSpeed: number,
  steerAngle: number,
  wheelbase: number,
  dt: number
): number {
  const curvature = Math.tan(steerAngle) / wheelbase;
  const dist = signedSpeed * dt;
  const dYaw = dist * curvature;
  // Midpoint integration preserves arc accuracy on larger dt frames
  const midYaw = pose.yaw + 0.5 * dYaw;
  pose.x += Math.sin(midYaw) * dist;
  pose.z += Math.cos(midYaw) * dist;
  pose.yaw = wrapAngleRad(pose.yaw + dYaw);
  pose.fwdX = Math.sin(pose.yaw);
  pose.fwdZ = Math.cos(pose.yaw);
  return curvature;
}

/**
 * Projects world point (wx, wz) onto a parametric path in the search window [sMin, sMax]
 * using coarse scan + golden-section / local refinement.
 */
export function projectPointOntoPathWindow<TSample extends { x: number; z: number }>(
  wx: number,
  wz: number,
  sMin: number,
  sMax: number,
  sampleFn: (s: number, out: TSample) => TSample,
  scratch: TSample
): number {
  if (sMax <= sMin + 1e-4) return sMin;
  const steps = Math.max(8, Math.min(36, Math.ceil((sMax - sMin) / 0.8)));
  const ds = (sMax - sMin) / steps;
  let bestS = sMin;
  let bestD2 = Infinity;
  for (let i = 0; i <= steps; i++) {
    const s = sMin + i * ds;
    sampleFn(s, scratch);
    const dx = scratch.x - wx;
    const dz = scratch.z - wz;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestS = s;
    }
  }
  // Local ternary refinement around bestS (converges to < 1 cm)
  let lo = Math.max(sMin, bestS - ds);
  let hi = Math.min(sMax, bestS + ds);
  for (let iter = 0; iter < 8; iter++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    sampleFn(m1, scratch);
    const d1 = (scratch.x - wx) ** 2 + (scratch.z - wz) ** 2;
    sampleFn(m2, scratch);
    const d2 = (scratch.x - wx) ** 2 + (scratch.z - wz) ** 2;
    if (d1 < d2) hi = m2;
    else lo = m1;
  }
  return 0.5 * (lo + hi);
}
