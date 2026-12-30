import * as THREE from 'three';

/**
 * High-fidelity non-primitive sculpted mannequin head, anatomical ear, and 1:1 UV-aligned
 * 1024x1024 procedural porcelain face texture generator (albedo + bump + roughness).
 *
 * Uses true classical portrait proportions (eyes at 50% head height, vertical facial plane
 * where forehead, lips, and chin align cleanly without spherical chin recession or oversized nose),
 * a single monotonic neck-to-crown parameterization (zero throat fold-back), and shared
 * `(az, yNorm) -> (u, v)` landmark coordinates so 3D sculpting and 2D painted details lock 1:1.
 */

export const PORCELAIN_SKIN_HEX = 0xd8bea7;
export const PORCELAIN_SKIN_CSS = '#d8bea7';

// Shared vertical parameterization domain:
// yNorm = -0.46 (clavicle & trapezius base merging seamlessly into torso shoulders)
// yNorm =  0.00 (bottom of chin)
// yNorm =  0.50 (exact eye centerline!)
// yNorm =  1.00 (crown of skull)
export const FACE_YNORM_MIN = -0.46;
export const FACE_YNORM_MAX = 1.0;
export const FACE_YNORM_SPAN = FACE_YNORM_MAX - FACE_YNORM_MIN; // 1.46

export interface FaceLandmarks {
  headH: number; // total chin-to-crown height in meters (0.216 fem / 0.226 masc)
  chinY: number; // local Y of chin bottom relative to headPivot
  eyeAz: number;
  eyeYN: number; // ~0.50 (exact midpoint chin -> crown)
  eyeHalfAz: number;
  eyeHalfYN: number;
  browPeakAz: number;
  browBaseYN: number;
  browArchLift: number;
  noseTipYN: number;
  alarAz: number;
  alarYN: number;
  nostrilAz: number;
  nostrilYN: number;
  mouthYN: number;
  mouthHalfAz: number;
  upperLipH: number;
  lowerLipH: number;
  cheekAz: number;
  cheekYN: number;
  chinBossYN: number;
}

export function getFaceLandmarks(feminine: boolean): FaceLandmarks {
  return feminine
    ? {
        headH: 0.216,
        chinY: -0.022,
        eyeAz: 0.425,
        eyeYN: 0.505,
        eyeHalfAz: 0.195,
        eyeHalfYN: 0.027,
        browPeakAz: 0.47,
        browBaseYN: 0.59,
        browArchLift: 0.036,
        noseTipYN: 0.348,
        alarAz: 0.215,
        alarYN: 0.326,
        nostrilAz: 0.128,
        nostrilYN: 0.306,
        mouthYN: 0.205,
        mouthHalfAz: 0.42,
        upperLipH: 0.029,
        lowerLipH: 0.034,
        cheekAz: 0.72,
        cheekYN: 0.39,
        chinBossYN: 0.062,
      }
    : {
        headH: 0.226,
        chinY: -0.02,
        eyeAz: 0.42,
        eyeYN: 0.5,
        eyeHalfAz: 0.188,
        eyeHalfYN: 0.024,
        browPeakAz: 0.45,
        browBaseYN: 0.582,
        browArchLift: 0.022,
        noseTipYN: 0.342,
        alarAz: 0.23,
        alarYN: 0.322,
        nostrilAz: 0.14,
        nostrilYN: 0.3,
        mouthYN: 0.202,
        mouthHalfAz: 0.38,
        upperLipH: 0.025,
        lowerLipH: 0.031,
        cheekAz: 0.74,
        cheekYN: 0.385,
        chinBossYN: 0.062,
      };
}

export function faceAzYNToUV(az: number, yNorm: number): [number, number] {
  const u = Math.max(0.001, Math.min(0.999, 0.5 + az / (Math.PI * 2)));
  const v = Math.max(0.001, Math.min(0.999, (yNorm - FACE_YNORM_MIN) / FACE_YNORM_SPAN));
  return [u, v];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function gaussian(x: number, center: number, width: number): number {
  const d = (x - center) / width;
  return Math.exp(-d * d);
}

function evalBrowYN(absAz: number, lm: FaceLandmarks): number {
  const arch = gaussian(absAz, lm.browPeakAz, 0.19) * lm.browArchLift;
  const tailDrop = smoothstep(lm.browPeakAz, lm.browPeakAz + 0.25, absAz) * 0.024;
  const innerDrop = gaussian(absAz, 0.1, 0.12) * 0.01;
  return lm.browBaseYN + arch - tailDrop - innerDrop;
}

function evalUpperLipTopYN(absAz: number, lm: FaceLandmarks): number {
  const t = Math.min(1, absAz / lm.mouthHalfAz);
  const env = Math.pow(Math.max(0, 1 - t * t), 0.78);
  const bowDip = gaussian(absAz, 0, lm.mouthHalfAz * 0.16) * lm.upperLipH * 0.3;
  const bowPeak = gaussian(absAz, lm.mouthHalfAz * 0.28, lm.mouthHalfAz * 0.22) * lm.upperLipH * 0.24;
  return lm.mouthYN + lm.upperLipH * env + bowPeak - bowDip;
}

function evalLowerLipBotYN(absAz: number, lm: FaceLandmarks): number {
  const t = Math.min(1, absAz / lm.mouthHalfAz);
  const env = Math.pow(Math.max(0, 1 - t * t), 0.72);
  return lm.mouthYN - lm.lowerLipH * env;
}

/**
 * Generates high-resolution 1024x1024 albedo, 512x512 bump, and 512x512 roughness
 * CanvasTextures for sculpted porcelain mannequin faces.
 * Locked 1:1 to `createSculptedMannequinHeadGeo(feminine)` via `faceAzYNToUV`.
 */
export function createMannequinFaceTextures(feminine: boolean): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
  roughnessMap: THREE.CanvasTexture | null;
} {
  if (typeof document === 'undefined') {
    return { map: null, bumpMap: null, roughnessMap: null };
  }

  const size = 1024;
  const auxSize = 512;
  const lm = getFaceLandmarks(feminine);

  const toXY = (az: number, yN: number, s = size): [number, number] => {
    const [u, v] = faceAzYNToUV(az, yN);
    return [u * s, (1 - v) * s];
  };

  // --- 1. 1024x1024 ALBEDO CANVAS ---
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;

  // Exact base satin bisque porcelain tone (seamless match with mats.porcelainSkin)
  ctx.fillStyle = PORCELAIN_SKIN_CSS;
  ctx.fillRect(0, 0, size, size);

  const drawRadial = (
    targetCtx: CanvasRenderingContext2D,
    s: number,
    az: number,
    yN: number,
    rxAz: number,
    ryYN: number,
    innerCss: string,
    outerCss: string
  ) => {
    const [cx, cy] = toXY(az, yN, s);
    const rx = (rxAz / (Math.PI * 2)) * s;
    const ry = (ryYN / FACE_YNORM_SPAN) * s;
    targetCtx.save();
    targetCtx.translate(cx, cy);
    targetCtx.scale(1, ry / Math.max(0.5, rx));
    const grad = targetCtx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grad.addColorStop(0, innerCss);
    grad.addColorStop(1, outerCss);
    targetCtx.fillStyle = grad;
    targetCtx.beginPath();
    targetCtx.arc(0, 0, rx, 0, Math.PI * 2);
    targetCtx.fill();
    targetCtx.restore();
  };

  // Soft anatomical porcelain warmth, cheek blush, orbital AO, and nostril depth
  for (const side of [-1, 1] as const) {
    // Rosy bisque cheekbone blush + subtle zygomatic specular lift
    drawRadial(
      ctx,
      size,
      side * lm.cheekAz,
      lm.cheekYN,
      0.28,
      0.095,
      feminine ? 'rgba(186, 102, 92, 0.22)' : 'rgba(174, 114, 96, 0.095)',
      'rgba(186, 102, 92, 0.0)'
    );
    drawRadial(
      ctx,
      size,
      side * (lm.cheekAz + 0.06),
      lm.cheekYN + 0.036,
      0.16,
      0.048,
      'rgba(255, 246, 236, 0.14)',
      'rgba(255, 246, 236, 0.0)'
    );
    // Subtle soft eyeshadow & upper orbital crease depth
    drawRadial(
      ctx,
      size,
      side * lm.eyeAz,
      lm.eyeYN + 0.026,
      0.23,
      0.056,
      feminine ? 'rgba(98, 70, 62, 0.28)' : 'rgba(104, 78, 66, 0.22)',
      'rgba(98, 70, 62, 0.0)'
    );
    // Inner orbital / nasion-bridge shadow (sculptural portrait depth beside nasal bridge)
    drawRadial(
      ctx,
      size,
      side * (lm.eyeAz - lm.eyeHalfAz * 0.94),
      lm.eyeYN + 0.008,
      0.092,
      0.048,
      'rgba(96, 68, 56, 0.26)',
      'rgba(96, 68, 56, 0.0)'
    );
    // Subtle brow-bone highlight arch directly beneath outer eyebrow
    drawRadial(
      ctx,
      size,
      side * (lm.browPeakAz + 0.04),
      lm.browBaseYN - 0.012,
      0.14,
      0.024,
      'rgba(255, 246, 236, 0.16)',
      'rgba(255, 246, 236, 0.0)'
    );
    // Subtle lower-lid tear trough & palpebromalar groove shading
    drawRadial(
      ctx,
      size,
      side * lm.eyeAz,
      lm.eyeYN - lm.eyeHalfYN * 1.5,
      0.17,
      0.026,
      'rgba(110, 80, 68, 0.16)',
      'rgba(110, 80, 68, 0.0)'
    );
    // Delicate warm subsurface shadow along nasal sidewalls & alar wings
    drawRadial(
      ctx,
      size,
      side * 0.14,
      0.41,
      0.068,
      0.092,
      'rgba(136, 94, 78, 0.16)',
      'rgba(136, 94, 78, 0.0)'
    );
    // Sculpted nostril openings (tucked precisely into 3D recessed nostrils!)
    drawRadial(
      ctx,
      size,
      side * lm.nostrilAz,
      lm.nostrilYN,
      0.056,
      0.018,
      'rgba(56, 34, 28, 0.70)',
      'rgba(56, 34, 28, 0.0)'
    );
    // Delicate alar crease around nasal wings + faint nasolabial transition
    drawRadial(
      ctx,
      size,
      side * (lm.alarAz + 0.036),
      lm.alarYN - 0.008,
      0.06,
      0.026,
      'rgba(100, 70, 58, 0.22)',
      'rgba(100, 70, 58, 0.0)'
    );
    // Subtle oral commissure shadow pockets at mouth corners
    drawRadial(
      ctx,
      size,
      side * (lm.mouthHalfAz * 1.02),
      lm.mouthYN - 0.003,
      0.052,
      0.02,
      'rgba(86, 54, 46, 0.24)',
      'rgba(86, 54, 46, 0.0)'
    );
    // Subtle temple & mandibular jaw plane shading separating front face from side planes
    drawRadial(
      ctx,
      size,
      side * 0.88,
      0.62,
      0.2,
      0.11,
      'rgba(116, 88, 74, 0.13)',
      'rgba(116, 88, 74, 0.0)'
    );
    drawRadial(
      ctx,
      size,
      side * 0.84,
      0.22,
      0.24,
      0.125,
      'rgba(110, 82, 68, 0.14)',
      'rgba(110, 82, 68, 0.0)'
    );
  }

  // Subtle classical portrait three-color-zone porcelain warmth (forehead ivory, mid-face rosy warmth, jaw plane)
  drawRadial(ctx, size, 0, 0.73, 0.44, 0.14, 'rgba(255, 246, 232, 0.12)', 'rgba(255, 246, 232, 0.0)');
  drawRadial(ctx, size, 0, lm.noseTipYN, 0.125, 0.05, feminine ? 'rgba(198, 118, 106, 0.16)' : 'rgba(184, 116, 100, 0.13)', 'rgba(196, 118, 106, 0.0)');
  if (!feminine) {
    // Very delicate cool-taupe jaw & lower-cheek shadow lending sculpted masculine structure
    drawRadial(ctx, size, 0, 0.115, 0.56, 0.115, 'rgba(112, 102, 98, 0.105)', 'rgba(112, 102, 98, 0.0)');
  }
  // Subtle specular bridge highlight, philtrum ridge & chin boss; clean shadow under nose & lower lip
  drawRadial(ctx, size, 0, 0.415, 0.056, 0.105, 'rgba(255, 247, 238, 0.21)', 'rgba(255, 247, 238, 0.0)');
  drawRadial(ctx, size, 0, lm.noseTipYN + 0.008, 0.052, 0.022, 'rgba(255, 248, 240, 0.22)', 'rgba(255, 248, 240, 0.0)');
  drawRadial(ctx, size, 0, lm.noseTipYN - 0.052, 0.12, 0.025, 'rgba(92, 64, 52, 0.23)', 'rgba(92, 64, 52, 0.0)');
  drawRadial(ctx, size, 0, lm.chinBossYN, 0.135, 0.044, 'rgba(255, 246, 236, 0.16)', 'rgba(255, 246, 236, 0.0)');
  drawRadial(ctx, size, 0, lm.mouthYN - lm.lowerLipH - 0.026, 0.165, 0.026, 'rgba(96, 66, 54, 0.26)', 'rgba(96, 66, 54, 0.0)');
  // Subtle under-chin submental shadow transitioning smoothly down into neck (fades out cleanly before yN = -0.18)
  drawRadial(ctx, size, 0, -0.042, 0.64, 0.064, 'rgba(90, 62, 50, 0.22)', 'rgba(90, 62, 50, 0.0)');

  // --- 2. HIGH-DETAIL PAINTED-PORCELAIN EYES ---
  for (const side of [-1, 1] as const) {
    const [ex, ey] = toXY(side * lm.eyeAz, lm.eyeYN);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * size;
    const ry = (lm.eyeHalfYN / FACE_YNORM_SPAN) * size;

    const traceAlmondEye = (padY = 0) => {
      const innerX = ex - side * rx;
      const outerX = ex + side * rx;
      const ryP = ry + padY;
      ctx.beginPath();
      ctx.moveTo(innerX, ey + ry * 0.18);
      ctx.bezierCurveTo(
        ex - side * rx * 0.36,
        ey - ryP * 1.18,
        ex + side * rx * 0.44,
        ey - ryP * 1.18,
        outerX,
        ey - ry * 0.12
      );
      ctx.bezierCurveTo(
        ex + side * rx * 0.42,
        ey + ryP * 0.96,
        ex - side * rx * 0.36,
        ey + ryP * 0.98,
        innerX,
        ey + ry * 0.18
      );
      ctx.closePath();
    };

    ctx.save();
    traceAlmondEye(0);
    ctx.clip();

    // Warm realistic sclera with soft corner ambient occlusion & delicate rosy inner/outer warmth
    const scleraGrad = ctx.createRadialGradient(ex, ey, rx * 0.14, ex, ey, rx * 1.16);
    scleraGrad.addColorStop(0, '#f3ede5');
    scleraGrad.addColorStop(0.68, '#e3d8cb');
    scleraGrad.addColorStop(0.92, '#c8afa0');
    scleraGrad.addColorStop(1, '#ae9486');
    ctx.fillStyle = scleraGrad;
    ctx.fillRect(ex - rx * 1.25, ey - ry * 1.4, rx * 2.5, ry * 2.8);

    // Subtle warm lacrimal caruncle pink at inner canthus
    ctx.fillStyle = 'rgba(188, 112, 104, 0.64)';
    ctx.beginPath();
    ctx.arc(ex - side * rx * 0.88, ey + ry * 0.14, ry * 0.36, 0, Math.PI * 2);
    ctx.fill();

    // Multi-layered realistic iris (dark limbal ring, organic stromal crypts, caustic bounce, warm collarette, deep pupil)
    const irisR = ry * 0.95;
    const irisY = ey - ry * 0.03;
    const irisGrad = ctx.createRadialGradient(ex, irisY, irisR * 0.18, ex, irisY, irisR);
    if (feminine) {
      irisGrad.addColorStop(0, '#7297aa');
      irisGrad.addColorStop(0.4, '#47697c');
      irisGrad.addColorStop(0.72, '#253c4c');
      irisGrad.addColorStop(0.89, '#121d26');
      irisGrad.addColorStop(1, '#0b1016');
    } else {
      irisGrad.addColorStop(0, '#7d6e58');
      irisGrad.addColorStop(0.42, '#534739');
      irisGrad.addColorStop(0.74, '#2d251d');
      irisGrad.addColorStop(0.89, '#171310');
      irisGrad.addColorStop(1, '#0d0b09');
    }
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle lower-iris caustic refraction crescent (light entering cornea & illuminating opposite lower iris!)
    const causticGrad = ctx.createRadialGradient(
      ex - irisR * 0.18,
      irisY + irisR * 0.42,
      irisR * 0.05,
      ex - irisR * 0.18,
      irisY + irisR * 0.42,
      irisR * 0.62
    );
    causticGrad.addColorStop(0, feminine ? 'rgba(170, 214, 232, 0.42)' : 'rgba(206, 174, 126, 0.36)');
    causticGrad.addColorStop(1, 'rgba(170, 214, 232, 0.0)');
    ctx.fillStyle = causticGrad;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.88, 0, Math.PI * 2);
    ctx.fill();

    // Warm inner collarette ring around pupil
    ctx.strokeStyle = feminine ? 'rgba(184, 206, 198, 0.38)' : 'rgba(198, 160, 108, 0.40)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.55, 0, Math.PI * 2);
    ctx.stroke();

    // Fine irregular radial iris stromal fibers & dark crypt flecks
    for (let s = 0; s < 32; s++) {
      const a = (s / 32) * Math.PI * 2 + Math.sin(s * 2.7) * 0.04;
      const isDarkCrypt = s % 4 === 0;
      ctx.strokeStyle = isDarkCrypt
        ? 'rgba(12, 14, 18, 0.28)'
        : feminine
          ? 'rgba(162, 202, 220, 0.28)'
          : 'rgba(182, 160, 128, 0.26)';
      ctx.lineWidth = isDarkCrypt ? 1.1 : 0.85;
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(a) * irisR * 0.4, irisY + Math.sin(a) * irisR * 0.4);
      ctx.lineTo(ex + Math.cos(a) * irisR * 0.87, irisY + Math.sin(a) * irisR * 0.87);
      ctx.stroke();
    }

    // Deep crisp pupil
    ctx.fillStyle = '#07080b';
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.4, 0, Math.PI * 2);
    ctx.fill();

    // Soft upper eyelid cast shadow across top of eyeball & iris
    const lidShadow = ctx.createLinearGradient(ex, ey - ry * 1.15, ex, ey + ry * 0.3);
    lidShadow.addColorStop(0, 'rgba(12, 8, 6, 0.72)');
    lidShadow.addColorStop(0.45, 'rgba(12, 8, 6, 0.22)');
    lidShadow.addColorStop(1, 'rgba(12, 8, 6, 0.0)');
    ctx.fillStyle = lidShadow;
    ctx.fillRect(ex - rx * 1.25, ey - ry * 1.35, rx * 2.5, ry * 1.75);

    // Crisp glossy studio catchlights (curved window highlight + soft secondary reflection)
    ctx.fillStyle = 'rgba(255, 254, 250, 0.94)';
    ctx.beginPath();
    ctx.ellipse(ex + irisR * 0.28, irisY - irisR * 0.25, irisR * 0.19, irisR * 0.14, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 248, 238, 0.42)';
    ctx.beginPath();
    ctx.arc(ex - irisR * 0.28, irisY + irisR * 0.26, irisR * 0.095, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Crisp supratarsal upper eyelid crease + subtle upper tarsal lid sheen
    ctx.strokeStyle = feminine ? 'rgba(88, 58, 48, 0.56)' : 'rgba(88, 60, 48, 0.45)';
    ctx.lineWidth = feminine ? 2.3 : 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.86, ey - ry * 0.86);
    ctx.quadraticCurveTo(ex + side * rx * 0.08, ey - ry * 1.74, ex + side * rx * 1.08, ey - ry * 0.64);
    ctx.stroke();

    // Sculpted upper lash line + fine 1930s fanned lashes
    ctx.strokeStyle = '#18110f';
    ctx.lineWidth = feminine ? 4.2 : 2.9;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.96, ey + ry * 0.14);
    ctx.bezierCurveTo(
      ex - side * rx * 0.36,
      ey - ry * 1.18,
      ex + side * rx * 0.46,
      ey - ry * 1.18,
      ex + side * rx * (feminine ? 1.1 : 1.0),
      ey - ry * (feminine ? 0.18 : 0.1)
    );
    ctx.stroke();

    if (feminine) {
      ctx.lineWidth = 1.5;
      for (let li = 0; li < 11; li++) {
        const lt = 0.14 + (li / 10) * 0.84;
        const lx = ex + side * rx * (-0.42 + lt * 1.42);
        const ly = ey - ry * (0.98 * Math.sin(lt * Math.PI * 0.84));
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx + side * (3.0 + li * 0.65), ly - (3.8 + li * 0.38));
        ctx.stroke();
      }
    }

    // Subtle wet lower-lid waterline highlight & delicate lower lash ticks
    ctx.strokeStyle = 'rgba(246, 224, 212, 0.46)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.78, ey + ry * 0.24);
    ctx.quadraticCurveTo(ex, ey + ry * 0.88, ex + side * rx * 0.86, ey + ry * 0.04);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(54, 36, 30, 0.42)';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.86, ey + ry * 0.28);
    ctx.quadraticCurveTo(ex, ey + ry * 1.0, ex + side * rx * 0.94, ey + ry * 0.06);
    ctx.stroke();

    // Subtle lower-lid fine lash strokes
    ctx.strokeStyle = 'rgba(42, 28, 22, 0.32)';
    ctx.lineWidth = 0.95;
    for (let li = 0; li < 7; li++) {
      const lt = 0.22 + (li / 6) * 0.64;
      const lx = ex + side * rx * (-0.45 + lt * 1.32);
      const ly = ey + ry * (0.86 * Math.sin(lt * Math.PI));
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + side * 1.6, ly + (feminine ? 3.2 : 2.1));
      ctx.stroke();
    }

    // Multi-layered directional feathered 1930s eyebrows matching evalBrowYN
    const browStartAz = lm.eyeAz - lm.eyeHalfAz * 1.02;
    const browSpanAz = lm.eyeHalfAz * 2.28;
    ctx.strokeStyle = feminine ? 'rgba(64, 44, 34, 0.24)' : 'rgba(58, 42, 34, 0.30)';
    ctx.lineWidth = feminine ? 4.8 : 8.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let bi = 0; bi <= 12; bi++) {
      const absAz = browStartAz + (bi / 12) * browSpanAz;
      const [bx, by] = toXY(side * absAz, evalBrowYN(absAz, lm));
      if (bi === 0) ctx.moveTo(bx, by);
      else ctx.lineTo(bx, by);
    }
    ctx.stroke();

    const browStrokes = feminine ? 44 : 56;
    ctx.strokeStyle = feminine ? 'rgba(36, 24, 19, 0.88)' : 'rgba(40, 28, 22, 0.82)';
    for (let bi = 0; bi < browStrokes; bi++) {
      const bt = bi / (browStrokes - 1);
      const absAz = browStartAz + bt * browSpanAz;
      const bYN = evalBrowYN(absAz, lm);
      const [bx, by] = toXY(side * absAz, bYN);
      const taper = Math.sin(bt * Math.PI);
      const thick = (feminine ? 4.0 : 7.2) * (0.3 + 0.7 * taper);
      // Natural hair flow: nearly upright at inner brow head, sweeping outward toward tail
      const horizReach = THREE.MathUtils.lerp(1.4, 4.4, bt);
      const vertLift = THREE.MathUtils.lerp(0.65, 0.28, bt) * thick;
      ctx.lineWidth = Math.max(1.0, thick * 0.36);
      ctx.beginPath();
      ctx.moveTo(bx - side * horizReach * 0.45, by + vertLift * 0.55);
      ctx.lineTo(bx + side * horizReach * 0.75, by - vertLift * 0.55);
      ctx.stroke();
    }
  }

  // --- 3. SCULPTED CUPID'S-BOW LIPS ---
  const lipSamples = 32;
  const traceLipPath = (targetCtx: CanvasRenderingContext2D, s: number) => {
    targetCtx.beginPath();
    for (let i = 0; i <= lipSamples; i++) {
      const az = THREE.MathUtils.lerp(-lm.mouthHalfAz, lm.mouthHalfAz, i / lipSamples);
      const [lx, ly] = toXY(az, evalUpperLipTopYN(Math.abs(az), lm), s);
      if (i === 0) targetCtx.moveTo(lx, ly);
      else targetCtx.lineTo(lx, ly);
    }
    for (let i = lipSamples; i >= 0; i--) {
      const az = THREE.MathUtils.lerp(-lm.mouthHalfAz, lm.mouthHalfAz, i / lipSamples);
      const [lx, ly] = toXY(az, evalLowerLipBotYN(Math.abs(az), lm), s);
      targetCtx.lineTo(lx, ly);
    }
    targetCtx.closePath();
  };

  ctx.save();
  traceLipPath(ctx, size);
  const [mx, my] = toXY(0, lm.mouthYN);
  const lipRad = (lm.mouthHalfAz / (Math.PI * 2)) * size;
  const lipGrad = ctx.createRadialGradient(mx, my + 3, lipRad * 0.1, mx, my, lipRad * 1.15);
  if (feminine) {
    lipGrad.addColorStop(0, 'rgba(178, 76, 80, 0.92)');
    lipGrad.addColorStop(0.62, 'rgba(148, 55, 60, 0.88)');
    lipGrad.addColorStop(1, 'rgba(124, 48, 52, 0.50)');
  } else {
    lipGrad.addColorStop(0, 'rgba(174, 118, 102, 0.42)');
    lipGrad.addColorStop(0.66, 'rgba(162, 110, 95, 0.28)');
    lipGrad.addColorStop(1, 'rgba(162, 110, 95, 0.04)');
  }
  ctx.fillStyle = lipGrad;
  ctx.fill();

  // Subtle shade on upper lip plane (tilts slightly downward in studio moonlight!)
  ctx.clip();
  const upperLipShade = ctx.createLinearGradient(mx, my - 18, mx, my + 4);
  upperLipShade.addColorStop(0, 'rgba(48, 22, 20, 0.16)');
  upperLipShade.addColorStop(1, 'rgba(48, 22, 20, 0.02)');
  ctx.fillStyle = upperLipShade;
  ctx.fillRect(mx - lipRad * 1.2, my - 22, lipRad * 2.4, 24);

  // Satin sheen highlight on central lower lip pillows & Cupid's bow ridge
  for (const side of [-1, 1] as const) {
    drawRadial(
      ctx,
      size,
      side * lm.mouthHalfAz * 0.22,
      lm.mouthYN - lm.lowerLipH * 0.46,
      0.082,
      0.012,
      feminine ? 'rgba(255, 228, 224, 0.34)' : 'rgba(255, 234, 224, 0.16)',
      'rgba(255, 228, 224, 0.0)'
    );
  }
  drawRadial(
    ctx,
    size,
    0,
    lm.mouthYN + lm.upperLipH * 1.04,
    0.085,
    0.008,
    'rgba(255, 246, 238, 0.24)',
    'rgba(255, 246, 238, 0.0)'
  );

  // Crisp mouth parting line & subtle corner depth
  ctx.strokeStyle = feminine ? 'rgba(72, 20, 24, 0.80)' : 'rgba(98, 62, 52, 0.58)';
  ctx.lineWidth = feminine ? 2.6 : 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= 22; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz * 0.98, lm.mouthHalfAz * 0.98, i / 22);
    const wave = Math.cos((az / lm.mouthHalfAz) * Math.PI) * 0.0028;
    const [lx, ly] = toXY(az, lm.mouthYN - 0.001 + wave);
    if (i === 0) ctx.moveTo(lx, ly);
    else ctx.lineTo(lx, ly);
  }
  ctx.stroke();
  ctx.restore();

  // --- 4. 512x512 MICRO-BUMP MAP (subtle porcelain skin micro-grain, eyelid margins, alar crease, philtrum, lip lines) ---
  const bCanvas = document.createElement('canvas');
  bCanvas.width = auxSize;
  bCanvas.height = auxSize;
  const bCtx = bCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, auxSize, auxSize);

  // Ultra-subtle deterministic skin/porcelain micro-grain across facial plane
  for (let gi = 0; gi < 420; gi++) {
    const h1 = ((gi * 2654435761) >>> 0) / 4294967296;
    const h2 = (((gi * 2246822519 + 137) >>> 0) / 4294967296);
    const gx = (0.32 + h1 * 0.36) * auxSize;
    const gy = (0.22 + h2 * 0.58) * auxSize;
    const lum = gi % 2 === 0 ? 134 : 122;
    bCtx.fillStyle = `rgb(${lum},${lum},${lum})`;
    bCtx.fillRect(gx, gy, 1.5, 1.5);
  }

  for (const side of [-1, 1] as const) {
    const [ex, ey] = toXY(side * lm.eyeAz, lm.eyeYN, auxSize);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * auxSize;
    const ry = (lm.eyeHalfYN / FACE_YNORM_SPAN) * auxSize;
    // Recessed supratarsal crease
    bCtx.strokeStyle = '#464646';
    bCtx.lineWidth = 2.1;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.84, ey - ry * 0.86);
    bCtx.quadraticCurveTo(ex + side * rx * 0.08, ey - ry * 1.72, ex + side * rx * 1.06, ey - ry * 0.62);
    bCtx.stroke();
    // Raised upper & lower eyelid margin rims
    bCtx.strokeStyle = '#b4b4b4';
    bCtx.lineWidth = 2.3;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.92, ey + ry * 0.14);
    bCtx.quadraticCurveTo(ex, ey - ry * 1.16, ex + side * rx * 0.98, ey - ry * 0.12);
    bCtx.stroke();
    bCtx.strokeStyle = '#9e9e9e';
    bCtx.lineWidth = 1.5;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.82, ey + ry * 0.24);
    bCtx.quadraticCurveTo(ex, ey + ry * 0.96, ex + side * rx * 0.9, ey + ry * 0.06);
    bCtx.stroke();
    // Recessed nostril pits & alar nasal wing crease
    drawRadial(bCtx, auxSize, side * lm.nostrilAz, lm.nostrilYN, 0.056, 0.018, 'rgba(22,22,22,0.94)', 'rgba(128,128,128,0)');
    drawRadial(bCtx, auxSize, side * (lm.alarAz + 0.036), lm.alarYN - 0.005, 0.05, 0.023, 'rgba(68,68,68,0.76)', 'rgba(128,128,128,0)');
    // Subtle raised philtrum columns
    drawRadial(bCtx, auxSize, side * 0.075, 0.255, 0.032, 0.028, 'rgba(160,160,160,0.60)', 'rgba(128,128,128,0)');
    // Fine raised brow hair micro-bump
    bCtx.strokeStyle = 'rgba(154, 154, 154, 0.45)';
    bCtx.lineWidth = feminine ? 2.4 : 4.2;
    bCtx.beginPath();
    const bStart = lm.eyeAz - lm.eyeHalfAz * 1.0;
    const bSpan = lm.eyeHalfAz * 2.24;
    for (let i = 0; i <= 10; i++) {
      const absAz = bStart + (i / 10) * bSpan;
      const [bx, by] = toXY(side * absAz, evalBrowYN(absAz, lm), auxSize);
      if (i === 0) bCtx.moveTo(bx, by);
      else bCtx.lineTo(bx, by);
    }
    bCtx.stroke();
  }
  // Raised vermilion lip border, delicate vertical lip texture lines & recessed mouth parting crease
  bCtx.save();
  traceLipPath(bCtx, auxSize);
  bCtx.fillStyle = '#9e9e9e';
  bCtx.fill();
  bCtx.clip();
  bCtx.strokeStyle = 'rgba(100, 100, 100, 0.48)';
  bCtx.lineWidth = 0.85;
  for (let li = -8; li <= 8; li++) {
    const az = (li / 9) * lm.mouthHalfAz * 0.9;
    const [lx1, ly1] = toXY(az, lm.mouthYN + lm.upperLipH * 0.85, auxSize);
    const [lx2, ly2] = toXY(az * 1.04, lm.mouthYN - lm.lowerLipH * 0.88, auxSize);
    bCtx.beginPath();
    bCtx.moveTo(lx1, ly1);
    bCtx.lineTo(lx2, ly2);
    bCtx.stroke();
  }
  bCtx.restore();
  bCtx.strokeStyle = '#3e3e3e';
  bCtx.lineWidth = 1.7;
  bCtx.beginPath();
  for (let i = 0; i <= 16; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz * 0.96, lm.mouthHalfAz * 0.96, i / 16);
    const [lx, ly] = toXY(az, lm.mouthYN, auxSize);
    if (i === 0) bCtx.moveTo(lx, ly);
    else bCtx.lineTo(lx, ly);
  }
  bCtx.stroke();

  // --- 5. 512x512 ROUGHNESS MAP (glossy wet eyes, T-zone natural sheen, satin lips, matte brows) ---
  const rCanvas = document.createElement('canvas');
  rCanvas.width = auxSize;
  rCanvas.height = auxSize;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#787878'; // ~0.47 soft bisque porcelain base
  rCtx.fillRect(0, 0, auxSize, auxSize);

  // Subtle realistic T-zone & cheekbone specular variation (nose tip, forehead center & cheekbones catch moonlight crisply!)
  drawRadial(rCtx, auxSize, 0, 0.72, 0.34, 0.12, 'rgba(92,92,92,0.55)', 'rgba(120,120,120,0)');
  drawRadial(rCtx, auxSize, 0, 0.41, 0.08, 0.12, 'rgba(84,84,84,0.62)', 'rgba(120,120,120,0)');
  drawRadial(rCtx, auxSize, 0, lm.chinBossYN, 0.14, 0.05, 'rgba(94,94,94,0.45)', 'rgba(120,120,120,0)');

  for (const side of [-1, 1] as const) {
    drawRadial(rCtx, auxSize, side * lm.cheekAz, lm.cheekYN + 0.03, 0.18, 0.06, 'rgba(90,90,90,0.48)', 'rgba(120,120,120,0)');
    const [ex, ey] = toXY(side * lm.eyeAz, lm.eyeYN, auxSize);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * auxSize;
    const ry = (lm.eyeHalfYN / FACE_YNORM_SPAN) * auxSize;
    rCtx.fillStyle = '#121212'; // glossy wet eyeball specular glint
    rCtx.beginPath();
    rCtx.ellipse(ex, ey, rx * 0.94, ry * 0.95, 0, 0, Math.PI * 2);
    rCtx.fill();

    // Matte eyebrows
    rCtx.strokeStyle = '#c4c4c4';
    rCtx.lineWidth = feminine ? 3 : 5;
    rCtx.beginPath();
    const rBrowStart = lm.eyeAz - lm.eyeHalfAz * 1.02;
    const rBrowSpan = lm.eyeHalfAz * 2.28;
    for (let i = 0; i <= 12; i++) {
      const absAz = rBrowStart + (i / 12) * rBrowSpan;
      const [bx, by] = toXY(side * absAz, evalBrowYN(absAz, lm), auxSize);
      if (i === 0) rCtx.moveTo(bx, by);
      else rCtx.lineTo(bx, by);
    }
    rCtx.stroke();
  }

  traceLipPath(rCtx, auxSize);
  rCtx.fillStyle = feminine ? '#383838' : '#626262';
  rCtx.fill();

  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;

  return { map, bumpMap, roughnessMap };
}

/**
 * High-fidelity non-primitive sculpted continuous Head + Face + Jaw + Anatomical Neck +
 * Trapezius/Clavicle Collar mesh (closed & strictly watertight at both crown and chest base).
 *
 * Uses a single strictly monotonic vertical parameterization (`yNorm ∈ [-0.46, +1.00]`,
 * zero throat fold-back!) on a face-concentrated `44×42` grid:
 * - Classical portrait proportions: eyes at exact 50% chin-to-crown height, vertical facial plane
 *   (forehead, lips, and chin cleanly aligned; natural 22-24mm nose projection; realistic mouth & eye widths).
 * - Multi-feature 3D sculpting: brow arch, recessed orbits, convex eyeballs, sculpted eyelids & creases,
 *   nose dorsum/tip/wings/nostrils/columella, philtrum, Cupid's-bow lips, zygomatic cheekbones,
 *   mandibular jaw contour, under-chin submental shelf, sternocleidomastoid tendons, suprasternal notch,
 *   clavicle ridges, and flared trapezius collar designed for smooth cervical SLERP pose skinning!
 * - 2-pass volume-preserving Taubin (λ/μ) smoothing + stitched back-seam normals.
 */
export type MannequinHeadDetail = 'high' | 'mid' | 'low';

export function createSculptedMannequinHeadGeo(
  feminine: boolean,
  detail: MannequinHeadDetail | boolean = 'high'
): THREE.BufferGeometry {
  const mode: MannequinHeadDetail =
    typeof detail === 'boolean' ? (detail ? 'low' : 'high') : detail;
  const lowPoly = mode === 'low';
  const midPoly = mode === 'mid';
  const lm = getFaceLandmarks(feminine);
  const Nu = lowPoly ? 14 : midPoly ? 24 : 58;
  const Nv = lowPoly ? 12 : midPoly ? 20 : 50;
  const neckRows = lowPoly ? 3 : midPoly ? 5 : 12; // j=0 closed chest pole; j=1..neckRows spans yNorm in [-0.46, 0.00]

  // Classical cranial half-dimensions
  const headH = lm.headH; // 0.216 fem, 0.226 masc
  const chinY = lm.chinY; // -0.022 fem, -0.020 masc
  const rxCranium = feminine ? 0.075 : 0.081;
  const rzFrontBase = feminine ? 0.091 : 0.097;
  const rzBackBase = feminine ? 0.104 : 0.111;
  const neckScale = feminine ? 1.0 : 1.18;

  // Non-uniform azimuth spacing packing ~68% of columns across the front face
  const azTable: number[] = [];
  for (let i = 0; i <= Nu; i++) {
    const s = (i / Nu) * 2 - 1;
    azTable.push(Math.PI * (lowPoly ? s : midPoly ? 0.62 * s + 0.38 * s * s * s : 0.50 * s + 0.50 * s * s * s));
  }

  // Strictly monotonic endpoint-anchored yNorm table giving dense rows across neck, chin, lips, nose, eyes & brows
  const yNormTable: number[] = [];
  for (let j = 0; j <= Nv; j++) {
    if (j === 0) {
      yNormTable.push(FACE_YNORM_MIN);
    } else if (j <= neckRows) {
      const nt = (j - 1) / (neckRows - 1);
      yNormTable.push(THREE.MathUtils.lerp(FACE_YNORM_MIN + 0.012, 0.0, nt));
    } else {
      const ht = (j - neckRows) / (Nv - neckRows); // (0..1]
      const warped = Math.pow(ht, 1.18) * 0.72 + ht * 0.28;
      yNormTable.push(Math.max(0.005, Math.min(1.0, warped)));
    }
  }
  yNormTable[Nv] = 1.0;

  for (let j = 2; j < Nv; j++) {
    if (yNormTable[j] <= yNormTable[j - 1] + 0.004) {
      yNormTable[j] = yNormTable[j - 1] + 0.004;
    }
  }

  const cols = Nu + 1;
  const rows = Nv + 1;
  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const smoothWeight = new Float32Array(vertCount);

  for (let j = 0; j <= Nv; j++) {
    const yN = yNormTable[j];
    const y = chinY + yN * headH;

    for (let i = 0; i <= Nu; i++) {
      const az = azTable[i];
      const idx = j * cols + i;
      const sinAz = Math.sin(az);
      const cosAz = Math.cos(az);
      const absAz = Math.abs(az);

      let x: number;
      let z: number;
      let yOut = y;
      let sw = lowPoly ? 0.2 : 0.65;

      if (j === 0) {
        x = 0;
        yOut = chinY + FACE_YNORM_MIN * headH;
        z = -0.015;
        sw = 0.0;
      } else if (j === Nv) {
        x = 0;
        yOut = chinY + headH;
        z = -0.012;
        sw = 0.0;
      } else {
        // 1. Smooth anatomical neck -> trapezius -> clavicle collar profile merging into sloped shoulder yoke
        const neckT = smoothstep(-0.34, 0.06, yN);
        const colFlare = Math.pow(1 - neckT, 1.45);
        const trapT = smoothstep(-0.14, FACE_YNORM_MIN + 0.012, yN);
        const trapFlare = Math.pow(trapT, 1.5);

        let rNeckX = (0.0445 + 0.014 * colFlare + 0.072 * trapFlare) * neckScale;
        let rNeckZ = (0.0465 + 0.01 * colFlare + 0.024 * trapFlare) * neckScale;

        if (!lowPoly) {
          const scmAz = THREE.MathUtils.lerp(0.26, 1.05, smoothstep(-0.36, 0.02, yN));
          const scmEnv = smoothstep(FACE_YNORM_MIN + 0.02, -0.34, yN) * smoothstep(0.06, -0.06, yN);
          const scm = gaussian(absAz, scmAz, 0.22) * scmEnv;
          rNeckZ += 0.004 * scm;

          if (cosAz > 0.35 && yN < -0.22) {
            const notch =
              gaussian(az, 0, 0.26) *
              gaussian(yN, -0.34, 0.075) *
              smoothstep(0.35, 0.85, cosAz);
            rNeckZ -= 0.009 * notch;
          }
          if (cosAz > 0.2 && yN < -0.24) {
            const clav =
              gaussian(yN, -0.36, 0.048) *
              gaussian(absAz, 0.72, 0.36) *
              smoothstep(0.2, 0.65, cosAz);
            rNeckZ += 0.006 * clav;
          }
          if (!feminine && cosAz > 0.5 && yN > -0.24 && yN < -0.06) {
            const larynx = gaussian(az, 0, 0.2) * gaussian(yN, -0.15, 0.048);
            rNeckZ += 0.0034 * larynx;
          }
        }

        const neckX = sinAz * rNeckX;
        const neckZCenter = THREE.MathUtils.lerp(-0.015, -0.006, trapFlare);
        const neckZ = cosAz * rNeckZ + neckZCenter;

        if (yN <= -0.045) {
          x = neckX;
          z = neckZ;
          sw = j <= 1 ? 0.0 : 0.55;
        } else {
          // 2. Classical Loomis Craniofacial Proportions & Vertical Facial Plane
          const yClamped = Math.max(0.0, yN);
          let widthFactor: number;
          let frontZFactor: number;
          let backZFactor: number;

          if (yClamped >= 0.52) {
            const up = (yClamped - 0.52) / 0.48;
            const dome = Math.sqrt(Math.max(0.0001, 1 - up * up));
            widthFactor = 1.0 * dome + 0.05 * Math.sin(up * Math.PI);
            frontZFactor = Math.pow(dome, 0.88);
            backZFactor = Math.pow(dome, 0.82);
          } else {
            const low = yClamped / 0.52;
            const chinRound = smoothstep(0.0, 0.12, yClamped);
            widthFactor =
              THREE.MathUtils.lerp(feminine ? 0.43 : 0.51, 1.0, Math.pow(low, 0.48)) *
              (0.68 + 0.32 * chinRound);
            frontZFactor =
              THREE.MathUtils.lerp(feminine ? 0.87 : 0.89, 1.0, low) *
              (0.88 + 0.12 * smoothstep(0.0, 0.08, yClamped));
            backZFactor = THREE.MathUtils.lerp(0.56, 1.0, Math.pow(low, 0.7));
          }

          const rx = rxCranium * widthFactor;
          const rz = cosAz >= 0 ? rzFrontBase * frontZFactor : rzBackBase * backZFactor;

          const zShift = -0.008 * smoothstep(0.35, 0.85, yClamped);
          x = sinAz * rx;
          z = cosAz * rz + zShift;

          // Crisp submental under-chin shelf separating jawline from throat
          const backThroatBlend = smoothstep(0.24, 0.02, yN) * smoothstep(0.3, -0.55, cosAz);
          const underChinBlend = smoothstep(0.012, -0.045, yN);
          const tb = Math.min(1, Math.max(backThroatBlend, underChinBlend));
          if (tb > 0.001) {
            x = THREE.MathUtils.lerp(x, neckX, tb);
            z = THREE.MathUtils.lerp(z, neckZ, tb);
          }

          if (!lowPoly) {
            // Subtle crisp inferior mandibular border (jawline shadow ledge) + masculine gonial corner
            if (yN > 0.04 && yN < 0.34 && cosAz > -0.25) {
              const jawLine =
                gaussian(yN, THREE.MathUtils.lerp(0.055, 0.21, smoothstep(0.25, 1.02, absAz)), 0.036) *
                smoothstep(0.18, 0.85, absAz) *
                smoothstep(-0.25, 0.35, cosAz);
              x += Math.sign(az) * (feminine ? 0.0022 : 0.0052) * jawLine;
              z += 0.0018 * jawLine;
              if (!feminine) {
                const gonial =
                  gaussian(yN, 0.2, 0.08) *
                  gaussian(absAz, 0.98, 0.24) *
                  smoothstep(-0.2, 0.4, cosAz);
                x += Math.sign(az) * 0.0042 * gonial;
              }
            }

            // Sculpted Chin Boss (graceful bony mental protuberance sitting cleanly beneath mentolabial sulcus)
            if (cosAz > 0.3 && yN > 0.005 && yN < 0.18) {
              const chin =
                gaussian(yN, lm.chinBossYN, 0.048) *
                gaussian(az, 0, feminine ? 0.26 : 0.35) *
                smoothstep(0.35, 0.88, cosAz);
              z += (feminine ? 0.0064 : 0.0084) * chin;
              yOut -= 0.002 * chin;
              sw = Math.min(sw, 0.22);
            }

            // 3. High-Detail Anatomical Facial Sculpting on Front Hemisphere (+Z)
            if (cosAz > 0.05 && yN > 0.03 && yN < 0.92) {
              const frontMask = smoothstep(0.05, 0.45, cosAz);

              // Subtle Loomis planar forehead: slight central plane flattening + frontal eminences + crisp temporal ridge
              if (yN > 0.56) {
                const fhPlane = gaussian(az, 0, 0.45) * gaussian(yN, 0.74, 0.12) * frontMask;
                const fhBoss = gaussian(absAz, 0.34, 0.18) * gaussian(yN, 0.72, 0.09) * frontMask;
                z += -0.0022 * fhPlane + 0.0022 * fhBoss;
              }
              const temple =
                gaussian(yN, 0.62, 0.12) * gaussian(absAz, 0.96, 0.22) * frontMask;
              const temporalCrest =
                gaussian(yN, 0.66, 0.1) * gaussian(absAz, 0.74, 0.1) * frontMask;
              x -= Math.sign(az) * 0.0046 * temple;
              z += 0.0018 * temporalCrest;

              // Arched supraorbital brow ridge + distinct glabella keystone & nasion root dip
              const browCenter = evalBrowYN(absAz, lm);
              const browMask = smoothstep(0.84, 0.56, absAz) * smoothstep(0.42, 0.85, cosAz);
              const browRidge = gaussian(yN, browCenter, 0.034) * browMask;
              const glabella = gaussian(az, 0, 0.14) * gaussian(yN, lm.browBaseYN - 0.014, 0.036);
              const nasionDip = gaussian(az, 0, 0.11) * gaussian(yN, lm.eyeYN + 0.016, 0.028);
              z +=
                (feminine ? 0.0066 : 0.0102) * browRidge -
                0.0028 * glabella -
                0.0032 * nasionDip;

              // Recessed orbital sockets + lateral orbital rim + inner canthus hollow + 3D eyeball + eyelids
              const dEyeAz = absAz - lm.eyeAz;
              const dEyeYN = yN - lm.eyeYN;
              const orbitDist = Math.hypot(dEyeAz / 0.255, dEyeYN / 0.066);
              const orbitHollow = Math.exp(-orbitDist * orbitDist * 1.45) * smoothstep(0.38, 0.85, cosAz);
              const latOrbRim =
                gaussian(absAz, lm.eyeAz + lm.eyeHalfAz * 1.24, 0.075) *
                gaussian(yN, lm.eyeYN + 0.008, 0.055) *
                frontMask;
              const innerCanthus =
                gaussian(absAz, lm.eyeAz - lm.eyeHalfAz * 1.02, 0.062) *
                gaussian(yN, lm.eyeYN - 0.005, 0.022) *
                smoothstep(0.45, 0.88, cosAz);
              z += -0.008 * orbitHollow + 0.0026 * latOrbRim - 0.0028 * innerCanthus;

              const ballDist = Math.hypot(dEyeAz / (lm.eyeHalfAz * 1.04), dEyeYN / (lm.eyeHalfYN * 1.32));
              if (ballDist < 1.35) {
                const ballBulge = Math.max(0, 1 - ballDist * ballDist) * 0.0062;
                z += ballBulge;
                sw = Math.min(sw, 0.12);
              }

              if (Math.abs(dEyeAz) < lm.eyeHalfAz * 1.28 && Math.abs(dEyeYN) < 0.085) {
                const eyeNorm = dEyeAz / (lm.eyeHalfAz * 1.15);
                const eyeCos = Math.cos(Math.min(Math.PI * 0.5, Math.abs(eyeNorm) * (Math.PI * 0.5)));
                // Graceful +3 deg positive lateral canthal tilt
                const canthalTilt = eyeNorm * 0.0055;
                const upperRim = lm.eyeYN + canthalTilt + lm.eyeHalfYN * (0.95 * eyeCos + 0.08);
                const lowerRim = lm.eyeYN + canthalTilt - lm.eyeHalfYN * (0.86 * eyeCos + 0.06);
                const crease = upperRim + 0.022;

                const upperLid = gaussian(yN, upperRim, 0.0115) * eyeCos;
                const creaseDip = gaussian(yN, crease, 0.0095) * eyeCos;
                const lowerLid = gaussian(yN, lowerRim, 0.0105) * eyeCos;
                const tearTrough = gaussian(yN, lowerRim - 0.024, 0.017) * eyeCos;

                z += 0.0046 * upperLid - 0.0032 * creaseDip + 0.0027 * lowerLid - 0.002 * tearTrough;
                sw = Math.min(sw, 0.1);
              }

              // Sweeping zygomatic arch, sculpted cheekbone crest, subtle nasolabial fullness & buccal plane
              const cheek =
                gaussian(yN, lm.cheekYN, 0.072) *
                gaussian(absAz, lm.cheekAz, 0.24) *
                smoothstep(0.18, 0.72, cosAz);
              const zygoArch =
                gaussian(yN, lm.cheekYN + 0.02, 0.042) *
                gaussian(absAz, 0.92, 0.22) *
                smoothstep(0.05, 0.48, cosAz);
              const nasolabialAz = THREE.MathUtils.lerp(
                lm.alarAz + 0.09,
                lm.mouthHalfAz + 0.14,
                smoothstep(0.33, 0.19, yN)
              );
              const nasolabial =
                gaussian(absAz, nasolabialAz, 0.082) *
                smoothstep(0.17, 0.24, yN) *
                smoothstep(0.36, 0.28, yN) *
                smoothstep(0.4, 0.85, cosAz);
              const buccal =
                gaussian(yN, 0.245, 0.068) *
                gaussian(absAz, 0.66, 0.19) *
                smoothstep(0.22, 0.75, cosAz);
              z +=
                (feminine ? 0.0074 : 0.0064) * cheek +
                0.0018 * nasolabial -
                (feminine ? 0.0032 : 0.0024) * buccal;
              x += Math.sign(az) * (0.0044 * cheek + 0.0028 * zygoArch);

              // Sculpted Classical Nose (crisp dorsum ridge, pinched sidewalls, supratip break, infratip sill, alar wings & nostrils)
              if (absAz < 0.42 && yN > 0.25 && yN < 0.56) {
                const bridgeSpan = smoothstep(0.535, 0.47, yN) * smoothstep(0.295, 0.348, yN);
                const bridgeWidth = THREE.MathUtils.lerp(0.106, 0.072, smoothstep(0.34, 0.51, yN));
                const bridgeProf = gaussian(az, 0, bridgeWidth);
                const sidewallPinch =
                  gaussian(absAz, bridgeWidth * 1.48, 0.055) *
                  smoothstep(0.52, 0.46, yN) *
                  smoothstep(0.32, 0.37, yN);
                const dorsum =
                  (feminine ? 0.008 : 0.0088) *
                  THREE.MathUtils.lerp(1.16, 0.24, smoothstep(0.34, 0.53, yN));
                const supratip = feminine
                  ? gaussian(yN, lm.noseTipYN + 0.036, 0.018) * gaussian(az, 0, 0.085) * 0.0012
                  : 0;
                const tip = gaussian(yN, lm.noseTipYN, 0.03) * gaussian(az, 0, 0.102);
                const infratipSill =
                  gaussian(yN, lm.nostrilYN - 0.012, 0.015) * gaussian(az, 0, 0.16);
                const alar = gaussian(yN, lm.alarYN, 0.024) * gaussian(absAz, lm.alarAz, 0.068);
                const alarGroove =
                  gaussian(yN, lm.alarYN - 0.004, 0.022) * gaussian(absAz, lm.alarAz + 0.072, 0.042);
                const nostril =
                  gaussian(yN, lm.nostrilYN, 0.015) * gaussian(absAz, lm.nostrilAz, 0.05);
                const columella =
                  gaussian(yN, lm.nostrilYN + 0.007, 0.019) * gaussian(az, 0, 0.044);

                z +=
                  dorsum * bridgeSpan * bridgeProf -
                  0.0018 * sidewallPinch -
                  supratip +
                  (feminine ? 0.0086 : 0.0094) * tip -
                  0.0032 * infratipSill +
                  (feminine ? 0.0062 : 0.0074) * alar -
                  0.0028 * alarGroove -
                  0.0048 * nostril +
                  0.0031 * columella;
                yOut -= 0.0018 * tip;
                sw = Math.min(sw, 0.1);
              }

              // Sculpted Philtrum, Cupid's-Bow Upper Lip (with white-roll rim & central tubercle), Modiolus Corners & Double-Pillow Lower Lip
              if (absAz < lm.mouthHalfAz * 1.48 && yN > 0.07 && yN < 0.31) {
                const philtrumDip =
                  gaussian(az, 0, 0.048) *
                  smoothstep(0.295, 0.27, yN) *
                  smoothstep(0.225, 0.25, yN);
                const philtrumCols =
                  gaussian(absAz, 0.078, 0.036) *
                  smoothstep(0.29, 0.265, yN) *
                  smoothstep(0.22, 0.245, yN);

                const upperTop = evalUpperLipTopYN(absAz, lm);
                const lowerBot = evalLowerLipBotYN(absAz, lm);
                const lipSpan = smoothstep(lm.mouthHalfAz * 1.08, lm.mouthHalfAz * 0.72, absAz);

                const upperMid = (upperTop + lm.mouthYN) * 0.5;
                const upperHalf = Math.max(0.0085, (upperTop - lm.mouthYN) * 0.5);
                const lowerMid = (lm.mouthYN + lowerBot) * 0.5;
                const lowerHalf = Math.max(0.0095, (lm.mouthYN - lowerBot) * 0.5);

                const upperMound = gaussian(yN, upperMid, upperHalf) * lipSpan;
                const vermilionRoll = gaussian(yN, upperTop, 0.007) * lipSpan;
                const upperTubercle = gaussian(az, 0, 0.09) * gaussian(yN, lm.mouthYN + 0.011, 0.01);
                const lowerMound = gaussian(yN, lowerMid, lowerHalf) * lipSpan;
                const lowerPillows =
                  gaussian(absAz, lm.mouthHalfAz * 0.27, lm.mouthHalfAz * 0.22) *
                  gaussian(yN, lowerMid, lowerHalf * 0.88);
                const mouthPart = gaussian(yN, lm.mouthYN - 0.001, 0.008) * lipSpan;
                const cornerDimple =
                  gaussian(absAz, lm.mouthHalfAz * 1.01, 0.064) * gaussian(yN, lm.mouthYN, 0.025);
                const modiolus =
                  gaussian(absAz, lm.mouthHalfAz * 1.18, 0.075) * gaussian(yN, lm.mouthYN - 0.006, 0.032);
                const labiomental =
                  gaussian(yN, lm.mouthYN - lm.lowerLipH - 0.036, 0.03) *
                  gaussian(az, 0, 0.31);

                z +=
                  -0.0022 * philtrumDip +
                  0.0019 * philtrumCols +
                  (feminine ? 0.0072 : 0.0058) * upperMound +
                  (feminine ? 0.0014 : 0.001) * vermilionRoll +
                  (feminine ? 0.0016 : 0.0011) * upperTubercle +
                  (feminine ? 0.0066 : 0.0054) * lowerMound +
                  (feminine ? 0.0015 : 0.0011) * lowerPillows -
                  0.0046 * mouthPart -
                  0.0032 * cornerDimple +
                  0.0014 * modiolus -
                  0.0048 * labiomental;
                sw = Math.min(sw, 0.1);
              }
            }
          }
        }
      }

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = yOut;
      positions[idx * 3 + 2] = z;
      smoothWeight[idx] = sw;

      const [u, v] = faceAzYNToUV(az, yN);
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  // 2-pass volume-preserving Taubin (λ/μ) surface relaxation for smooth porcelain skin contours
  if (!lowPoly) {
    const tmpPos = new Float32Array(positions.length);
    const runLaplacianStep = (factor: number) => {
      tmpPos.set(positions);
      for (let j = 1; j < Nv; j++) {
        for (let i = 0; i <= Nu; i++) {
          const idx = j * cols + i;
          const w = smoothWeight[idx];
          if (w <= 0.001) continue;
          const iL = i === 0 ? Nu - 1 : i - 1;
          const iR = i === Nu ? 1 : i + 1;
          const n0 = j * cols + iL;
          const n1 = j * cols + iR;
          const n2 = (j - 1) * cols + i;
          const n3 = (j + 1) * cols + i;
          for (let k = 0; k < 3; k++) {
            const avg =
              (positions[n0 * 3 + k] +
                positions[n1 * 3 + k] +
                positions[n2 * 3 + k] +
                positions[n3 * 3 + k]) *
              0.25;
            tmpPos[idx * 3 + k] = positions[idx * 3 + k] + (avg - positions[idx * 3 + k]) * (factor * w);
          }
        }
        const seam0 = j * cols;
        const seamN = j * cols + Nu;
        tmpPos[seamN * 3] = tmpPos[seam0 * 3];
        tmpPos[seamN * 3 + 1] = tmpPos[seam0 * 3 + 1];
        tmpPos[seamN * 3 + 2] = tmpPos[seam0 * 3 + 2];
      }
      positions.set(tmpPos);
    };
    for (let pass = 0; pass < 2; pass++) {
      runLaplacianStep(0.30);
      runLaplacianStep(-0.315);
    }
  }

  // Strictly CCW outward indexed triangles (+az × +y = +Z outward on front face!)
  const indices: number[] = [];
  for (let j = 0; j < Nv; j++) {
    for (let i = 0; i < Nu; i++) {
      const a = j * cols + i;
      const b = j * cols + (i + 1);
      const c = (j + 1) * cols + (i + 1);
      const d = (j + 1) * cols + i;
      if (j === 0) {
        indices.push(a, c, d);
      } else if (j < Nv - 1) {
        indices.push(a, b, c, a, c, d);
      } else {
        indices.push(a, b, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.userData.gridNu = Nu;
  geo.userData.gridNv = Nv;

  // Stitch smooth normals across the back-of-skull UV seam (i = 0 and i = Nu)
  const norm = geo.attributes.normal;
  for (let j = 1; j < Nv; j++) {
    const a = j * cols;
    const b = j * cols + Nu;
    let nx = norm.getX(a) + norm.getX(b);
    let ny = norm.getY(a) + norm.getY(b);
    let nz = norm.getZ(a) + norm.getZ(b);
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    norm.setXYZ(a, nx, ny, nz);
    norm.setXYZ(b, nx, ny, nz);
  }
  return geo;
}

/**
 * Pose-skins the continuous Head + Face + Neck + Trapezius/Clavicle mesh directly into
 * `torsoPivot` space via smooth quaternionic SLERP cervical spine blending:
 * - Skull/jaw/face (`yNorm >= -0.02`): 100% rigid `headPivot` rotation (locks 1:1 with ears, hair & hats).
 * - Cervical neck (`yNorm ∈ [-0.38, -0.02]`): smooth volume-preserving SLERP twist & pitch.
 * - Clavicle/trapezius base (`yNorm <= -0.38`): 100% stationary in `torsoPivot`, merging invisibly
 *   into the sculpted anatomical shoulders and collar with ZERO neck intersection seam!
 */
export function createPosedMannequinHeadGeo(
  baseHeadGeo: THREE.BufferGeometry,
  headPosInTorso: THREE.Vector3,
  headEuler: THREE.Euler
): THREE.BufferGeometry {
  const geo = baseHeadGeo.clone();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  const qHead = new THREE.Quaternion().setFromEuler(headEuler);
  const qId = new THREE.Quaternion();
  const qBlend = new THREE.Quaternion();
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    const yN = FACE_YNORM_MIN + uv.getY(i) * FACE_YNORM_SPAN;
    const w = smoothstep(-0.38, -0.02, yN);
    v.fromBufferAttribute(pos, i);
    if (w >= 0.9999) {
      v.applyQuaternion(qHead);
    } else if (w > 0.0001) {
      qBlend.copy(qId).slerp(qHead, w);
      v.applyQuaternion(qBlend);
    }
    v.add(headPosInTorso);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  // Re-stitch smooth normals across the back-of-skull UV seam after cervical twist
  const Nu = (baseHeadGeo.userData.gridNu as number | undefined) ?? 44;
  const Nv = (baseHeadGeo.userData.gridNv as number | undefined) ?? 42;
  const cols = Nu + 1;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  if (norm && norm.count >= cols * (Nv + 1)) {
    for (let j = 1; j < Nv; j++) {
      const a = j * cols;
      const b = j * cols + Nu;
      let nx = norm.getX(a) + norm.getX(b);
      let ny = norm.getY(a) + norm.getY(b);
      let nz = norm.getZ(a) + norm.getZ(b);
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      norm.setXYZ(a, nx, ny, nz);
      norm.setXYZ(b, nx, ny, nz);
    }
    norm.needsUpdate = true;
  }

  return geo;
}

/**
 * Non-primitive sculpted anatomical ear (rolled helix rim, Y-shaped antihelix fold, deep concha bowl,
 * tragus + antitragus, rounded earlobe, and recessed retroauricular attachment root) with strictly
 * CCW outward winding for both left (+1) and right (-1) sides.
 */
export function createSculptedEarGeo(side: 1 | -1): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 18, 14);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    const out = ux * side;
    let x = ux * 0.0085;
    let y = uy * 0.029;
    let z = uz * 0.0175;

    // Natural anatomical backward cant of upper pinna (~14 deg)
    const upperFlare = smoothstep(-0.25, 0.88, uy);
    z -= 0.0048 * upperFlare;

    // Fleshy pendulous earlobe tapering inward cleanly toward jaw
    if (uy < -0.22) {
      const lobeT = smoothstep(-0.22, -0.95, uy);
      z *= 1.0 - 0.3 * lobeT;
      x += side * 0.0016 * lobeT;
    }

    if (out > 0.08) {
      // Lateral sculpted auricle anatomy
      const rEdge = Math.hypot(uy * 0.9, uz * 1.12);
      const helix = gaussian(rEdge, 0.86, 0.19) * smoothstep(-0.48, 0.12, uy - uz * 0.25);
      const scapha = gaussian(rEdge, 0.66, 0.14) * smoothstep(-0.2, 0.45, uy);
      const antihelix = gaussian(rEdge, 0.5, 0.14) * smoothstep(-0.35, 0.55, uy) * smoothstep(0.38, -0.3, uz);
      const concha = gaussian(rEdge, 0.24, 0.34) * smoothstep(-0.55, 0.42, uy);
      const tragus = gaussian(uz, 0.62, 0.22) * gaussian(uy, -0.08, 0.24);
      const antitragus = gaussian(uz, -0.05, 0.22) * gaussian(uy, -0.42, 0.18);

      x +=
        side *
        (0.0052 * helix -
          0.0022 * scapha +
          0.003 * antihelix -
          0.0058 * concha +
          0.0042 * tragus +
          0.0022 * antitragus);
    } else {
      // Medial retroauricular attachment flange extending cleanly into the temporal skull (zero ear gap!)
      const rootMask = smoothstep(-0.08, -0.75, out) * smoothstep(-0.65, 0.55, uy);
      x -= side * 0.0055 * rootMask;
      y *= 1.0 - 0.12 * rootMask;
      z *= 1.0 - 0.14 * rootMask;
    }

    // Natural outward pinna cup toward posterior helix rim
    x += side * smoothstep(0.45, -0.82, uz) * 0.0058;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}
