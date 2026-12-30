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
    // Rosy bisque cheekbone blush
    drawRadial(
      ctx,
      size,
      side * lm.cheekAz,
      lm.cheekYN,
      0.28,
      0.095,
      feminine ? 'rgba(186, 102, 92, 0.21)' : 'rgba(174, 114, 96, 0.08)',
      'rgba(186, 102, 92, 0.0)'
    );
    // Subtle soft eyeshadow & upper orbital crease depth
    drawRadial(
      ctx,
      size,
      side * lm.eyeAz,
      lm.eyeYN + 0.025,
      0.22,
      0.055,
      feminine ? 'rgba(104, 76, 66, 0.25)' : 'rgba(108, 82, 70, 0.19)',
      'rgba(104, 76, 66, 0.0)'
    );
    // Inner orbital / bridge shadow (gives classical sculptural depth beside nasal bridge)
    drawRadial(
      ctx,
      size,
      side * (lm.eyeAz - lm.eyeHalfAz * 0.92),
      lm.eyeYN + 0.008,
      0.085,
      0.042,
      'rgba(104, 76, 64, 0.22)',
      'rgba(104, 76, 64, 0.0)'
    );
    // Subtle lower-lid tear trough shading
    drawRadial(
      ctx,
      size,
      side * lm.eyeAz,
      lm.eyeYN - lm.eyeHalfYN * 1.45,
      0.16,
      0.024,
      'rgba(116, 86, 74, 0.13)',
      'rgba(116, 86, 74, 0.0)'
    );
    // Sculpted nostril openings (tucked precisely into 3D recessed nostrils!)
    drawRadial(
      ctx,
      size,
      side * lm.nostrilAz,
      lm.nostrilYN,
      0.055,
      0.017,
      'rgba(66, 42, 34, 0.62)',
      'rgba(66, 42, 34, 0.0)'
    );
    // Delicate alar crease around nasal wings
    drawRadial(
      ctx,
      size,
      side * (lm.alarAz + 0.032),
      lm.alarYN - 0.008,
      0.058,
      0.024,
      'rgba(106, 76, 64, 0.18)',
      'rgba(106, 76, 64, 0.0)'
    );
    // Subtle jaw-to-neck contour shading along temples & sides
    drawRadial(
      ctx,
      size,
      side * 0.85,
      0.24,
      0.24,
      0.12,
      'rgba(118, 88, 74, 0.11)',
      'rgba(118, 88, 74, 0.0)'
    );
  }

  // Subtle classical portrait three-color-zone porcelain warmth (forehead ivory, mid-face rosy warmth, jaw plane)
  drawRadial(ctx, size, 0, 0.72, 0.42, 0.14, 'rgba(255, 246, 232, 0.10)', 'rgba(255, 246, 232, 0.0)');
  drawRadial(ctx, size, 0, lm.noseTipYN, 0.13, 0.052, feminine ? 'rgba(196, 118, 106, 0.14)' : 'rgba(182, 116, 102, 0.11)', 'rgba(196, 118, 106, 0.0)');
  if (!feminine) {
    // Very delicate cool-taupe jaw & lower-cheek shadow lending sculpted masculine structure
    drawRadial(ctx, size, 0, 0.11, 0.56, 0.115, 'rgba(116, 106, 102, 0.095)', 'rgba(116, 106, 102, 0.0)');
  }
  // Subtle highlight on nasal bridge, philtrum ridge, & chin boss; gentle shadow beneath nose & lower lip
  drawRadial(ctx, size, 0, 0.41, 0.062, 0.105, 'rgba(255, 245, 236, 0.18)', 'rgba(255, 245, 236, 0.0)');
  drawRadial(ctx, size, 0, lm.noseTipYN - 0.055, 0.11, 0.024, 'rgba(98, 70, 58, 0.18)', 'rgba(98, 70, 58, 0.0)');
  drawRadial(ctx, size, 0, lm.chinBossYN, 0.14, 0.045, 'rgba(255, 244, 234, 0.14)', 'rgba(255, 244, 234, 0.0)');
  drawRadial(ctx, size, 0, lm.mouthYN - lm.lowerLipH - 0.026, 0.16, 0.025, 'rgba(102, 72, 60, 0.23)', 'rgba(102, 72, 60, 0.0)');
  // Subtle under-chin submental shadow transitioning smoothly down into neck (fades out cleanly before yN = -0.18)
  drawRadial(ctx, size, 0, -0.045, 0.62, 0.062, 'rgba(96, 68, 56, 0.17)', 'rgba(96, 68, 56, 0.0)');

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
      ctx.moveTo(innerX, ey + ry * 0.16);
      ctx.bezierCurveTo(
        ex - side * rx * 0.36,
        ey - ryP * 1.18,
        ex + side * rx * 0.44,
        ey - ryP * 1.15,
        outerX,
        ey - ry * 0.06
      );
      ctx.bezierCurveTo(
        ex + side * rx * 0.42,
        ey + ryP * 0.98,
        ex - side * rx * 0.36,
        ey + ryP * 0.98,
        innerX,
        ey + ry * 0.16
      );
      ctx.closePath();
    };

    ctx.save();
    traceAlmondEye(0);
    ctx.clip();

    // Warm realistic porcelain sclera with subtle rosy inner corner & shaded outer edges
    const scleraGrad = ctx.createRadialGradient(ex, ey, rx * 0.15, ex, ey, rx * 1.18);
    scleraGrad.addColorStop(0, '#f2ece4');
    scleraGrad.addColorStop(0.72, '#e2d7ca');
    scleraGrad.addColorStop(1, '#b8a292');
    ctx.fillStyle = scleraGrad;
    ctx.fillRect(ex - rx * 1.25, ey - ry * 1.4, rx * 2.5, ry * 2.8);

    // Subtle warm lacrimal caruncle pink at inner canthus
    ctx.fillStyle = 'rgba(186, 114, 106, 0.58)';
    ctx.beginPath();
    ctx.arc(ex - side * rx * 0.88, ey + ry * 0.12, ry * 0.36, 0, Math.PI * 2);
    ctx.fill();

    // Multi-layered realistic iris (dark limbal ring, radial stromal fibers, warm inner collarette, deep pupil)
    const irisR = ry * 0.94;
    const irisY = ey - ry * 0.03;
    const irisGrad = ctx.createRadialGradient(ex, irisY, irisR * 0.2, ex, irisY, irisR);
    if (feminine) {
      irisGrad.addColorStop(0, '#6a8b9c');
      irisGrad.addColorStop(0.42, '#436274');
      irisGrad.addColorStop(0.74, '#243a48');
      irisGrad.addColorStop(0.9, '#131d25');
      irisGrad.addColorStop(1, '#0c1116');
    } else {
      irisGrad.addColorStop(0, '#746654');
      irisGrad.addColorStop(0.44, '#4e4437');
      irisGrad.addColorStop(0.75, '#2b241d');
      irisGrad.addColorStop(0.9, '#171310');
      irisGrad.addColorStop(1, '#0e0c0a');
    }
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR, 0, Math.PI * 2);
    ctx.fill();

    // Warm golden-amber inner collarette ring around pupil (gives lifelike depth to eyes)
    ctx.strokeStyle = feminine ? 'rgba(176, 198, 192, 0.32)' : 'rgba(188, 152, 104, 0.34)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.56, 0, Math.PI * 2);
    ctx.stroke();

    // Fine radial iris stromal striations
    ctx.strokeStyle = feminine ? 'rgba(154, 194, 212, 0.24)' : 'rgba(172, 152, 122, 0.22)';
    ctx.lineWidth = 0.9;
    for (let s = 0; s < 24; s++) {
      const a = (s / 24) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(a) * irisR * 0.42, irisY + Math.sin(a) * irisR * 0.42);
      ctx.lineTo(ex + Math.cos(a) * irisR * 0.86, irisY + Math.sin(a) * irisR * 0.86);
      ctx.stroke();
    }

    // Deep crisp pupil
    ctx.fillStyle = '#08090c';
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.41, 0, Math.PI * 2);
    ctx.fill();

    // Soft upper eyelid cast shadow across top of eyeball & iris
    const lidShadow = ctx.createLinearGradient(ex, ey - ry * 1.15, ex, ey + ry * 0.28);
    lidShadow.addColorStop(0, 'rgba(14, 9, 7, 0.65)');
    lidShadow.addColorStop(0.46, 'rgba(14, 9, 7, 0.20)');
    lidShadow.addColorStop(1, 'rgba(14, 9, 7, 0.0)');
    ctx.fillStyle = lidShadow;
    ctx.fillRect(ex - rx * 1.25, ey - ry * 1.35, rx * 2.5, ry * 1.7);

    // Crisp glossy studio catchlights (primary window reflection + delicate lower bounce)
    ctx.fillStyle = 'rgba(255, 253, 248, 0.92)';
    ctx.beginPath();
    ctx.arc(ex + irisR * 0.28, irisY - irisR * 0.25, irisR * 0.17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 248, 238, 0.40)';
    ctx.beginPath();
    ctx.arc(ex - irisR * 0.27, irisY + irisR * 0.26, irisR * 0.095, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Crisp supratarsal upper eyelid crease
    ctx.strokeStyle = feminine ? 'rgba(92, 62, 52, 0.50)' : 'rgba(92, 64, 52, 0.40)';
    ctx.lineWidth = feminine ? 2.2 : 1.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.86, ey - ry * 0.86);
    ctx.quadraticCurveTo(ex + side * rx * 0.08, ey - ry * 1.72, ex + side * rx * 1.06, ey - ry * 0.58);
    ctx.stroke();

    // Sculpted upper lash line + fine 1930s fanned lashes
    ctx.strokeStyle = '#18110f';
    ctx.lineWidth = feminine ? 4.2 : 2.9;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.96, ey + ry * 0.12);
    ctx.bezierCurveTo(
      ex - side * rx * 0.36,
      ey - ry * 1.18,
      ex + side * rx * 0.46,
      ey - ry * 1.16,
      ex + side * rx * (feminine ? 1.1 : 1.0),
      ey - ry * (feminine ? 0.14 : 0.05)
    );
    ctx.stroke();

    if (feminine) {
      ctx.lineWidth = 1.6;
      for (let li = 0; li < 9; li++) {
        const lt = 0.18 + (li / 8) * 0.8;
        const lx = ex + side * rx * (-0.38 + lt * 1.38);
        const ly = ey - ry * (0.98 * Math.sin(lt * Math.PI * 0.84));
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx + side * (3.2 + li * 0.72), ly - (4.0 + li * 0.42));
        ctx.stroke();
      }
    }

    // Subtle wet lower-lid waterline highlight & soft lower lash margin
    ctx.strokeStyle = 'rgba(246, 224, 212, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.78, ey + ry * 0.24);
    ctx.quadraticCurveTo(ex, ey + ry * 0.88, ex + side * rx * 0.86, ey + ry * 0.08);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(56, 38, 32, 0.38)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.86, ey + ry * 0.28);
    ctx.quadraticCurveTo(ex, ey + ry * 1.02, ex + side * rx * 0.94, ey + ry * 0.1);
    ctx.stroke();

    // Multi-stroke feathered 1930s eyebrows matching evalBrowYN and aligned to eye width
    const browStartAz = lm.eyeAz - lm.eyeHalfAz * 1.02;
    const browSpanAz = lm.eyeHalfAz * 2.28;
    // Soft brow bone under-tint so individual strokes sit naturally in porcelain skin
    ctx.strokeStyle = feminine ? 'rgba(64, 44, 34, 0.24)' : 'rgba(58, 42, 34, 0.28)';
    ctx.lineWidth = feminine ? 5.0 : 8.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let bi = 0; bi <= 12; bi++) {
      const absAz = browStartAz + (bi / 12) * browSpanAz;
      const [bx, by] = toXY(side * absAz, evalBrowYN(absAz, lm));
      if (bi === 0) ctx.moveTo(bx, by);
      else ctx.lineTo(bx, by);
    }
    ctx.stroke();

    const browStrokes = feminine ? 38 : 48;
    ctx.strokeStyle = feminine ? 'rgba(38, 25, 20, 0.86)' : 'rgba(42, 30, 24, 0.80)';
    for (let bi = 0; bi < browStrokes; bi++) {
      const bt = bi / (browStrokes - 1);
      const absAz = browStartAz + bt * browSpanAz;
      const bYN = evalBrowYN(absAz, lm);
      const [bx, by] = toXY(side * absAz, bYN);
      const taper = Math.sin(bt * Math.PI);
      const thick = (feminine ? 4.2 : 7.4) * (0.32 + 0.68 * taper);
      ctx.lineWidth = Math.max(1.1, thick * 0.4);
      ctx.beginPath();
      ctx.moveTo(bx - side * 2.2, by + thick * 0.42);
      ctx.lineTo(bx + side * 3.8, by - thick * 0.38);
      ctx.stroke();
    }
  }

  // --- 3. SCULPTED CUPID'S-BOW LIPS ---
  const lipSamples = 28;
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
  const lipGrad = ctx.createRadialGradient(mx, my + 3, lipRad * 0.12, mx, my, lipRad * 1.15);
  if (feminine) {
    lipGrad.addColorStop(0, 'rgba(176, 76, 80, 0.92)');
    lipGrad.addColorStop(0.62, 'rgba(148, 56, 61, 0.88)');
    lipGrad.addColorStop(1, 'rgba(126, 48, 52, 0.56)');
  } else {
    lipGrad.addColorStop(0, 'rgba(176, 122, 106, 0.44)');
    lipGrad.addColorStop(0.68, 'rgba(164, 112, 96, 0.32)');
    lipGrad.addColorStop(1, 'rgba(164, 112, 96, 0.06)');
  }
  ctx.fillStyle = lipGrad;
  ctx.fill();

  // Satin sheen highlight on central lower lip pillow & Cupid's bow ridge
  drawRadial(
    ctx,
    size,
    0,
    lm.mouthYN - lm.lowerLipH * 0.46,
    0.105,
    0.013,
    feminine ? 'rgba(255, 226, 222, 0.34)' : 'rgba(255, 232, 222, 0.15)',
    'rgba(255, 226, 222, 0.0)'
  );
  drawRadial(
    ctx,
    size,
    0,
    lm.mouthYN + lm.upperLipH * 1.05,
    0.08,
    0.008,
    'rgba(255, 244, 236, 0.22)',
    'rgba(255, 244, 236, 0.0)'
  );

  // Crisp mouth parting line & subtle corner shade
  ctx.strokeStyle = feminine ? 'rgba(78, 24, 28, 0.76)' : 'rgba(104, 68, 58, 0.54)';
  ctx.lineWidth = feminine ? 2.6 : 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= 20; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz * 0.97, lm.mouthHalfAz * 0.97, i / 20);
    const wave = Math.cos((az / lm.mouthHalfAz) * Math.PI) * 0.0028;
    const [lx, ly] = toXY(az, lm.mouthYN - 0.001 + wave);
    if (i === 0) ctx.moveTo(lx, ly);
    else ctx.lineTo(lx, ly);
  }
  ctx.stroke();
  ctx.restore();

  // --- 4. 512x512 MICRO-BUMP MAP (eyelid margins, alar crease, philtrum, lip vermilion micro-lines) ---
  const bCanvas = document.createElement('canvas');
  bCanvas.width = auxSize;
  bCanvas.height = auxSize;
  const bCtx = bCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, auxSize, auxSize);

  for (const side of [-1, 1] as const) {
    const [ex, ey] = toXY(side * lm.eyeAz, lm.eyeYN, auxSize);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * auxSize;
    const ry = (lm.eyeHalfYN / FACE_YNORM_SPAN) * auxSize;
    // Recessed supratarsal crease
    bCtx.strokeStyle = '#4c4c4c';
    bCtx.lineWidth = 2.0;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.84, ey - ry * 0.86);
    bCtx.quadraticCurveTo(ex + side * rx * 0.08, ey - ry * 1.7, ex + side * rx * 1.04, ey - ry * 0.58);
    bCtx.stroke();
    // Raised upper & lower eyelid margin rims
    bCtx.strokeStyle = '#acacac';
    bCtx.lineWidth = 2.2;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.92, ey + ry * 0.12);
    bCtx.quadraticCurveTo(ex, ey - ry * 1.15, ex + side * rx * 0.98, ey - ry * 0.08);
    bCtx.stroke();
    bCtx.strokeStyle = '#9a9a9a';
    bCtx.lineWidth = 1.4;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.82, ey + ry * 0.24);
    bCtx.quadraticCurveTo(ex, ey + ry * 0.96, ex + side * rx * 0.9, ey + ry * 0.08);
    bCtx.stroke();
    // Recessed nostril pits & alar nasal wing crease
    drawRadial(bCtx, auxSize, side * lm.nostrilAz, lm.nostrilYN, 0.055, 0.017, 'rgba(26,26,26,0.92)', 'rgba(128,128,128,0)');
    drawRadial(bCtx, auxSize, side * (lm.alarAz + 0.036), lm.alarYN - 0.005, 0.048, 0.022, 'rgba(72,72,72,0.72)', 'rgba(128,128,128,0)');
    // Subtle raised philtrum columns
    drawRadial(bCtx, auxSize, side * 0.075, 0.255, 0.032, 0.028, 'rgba(156,156,156,0.55)', 'rgba(128,128,128,0)');
  }
  // Raised vermilion lip border, delicate vertical lip texture lines & recessed mouth parting crease
  bCtx.save();
  traceLipPath(bCtx, auxSize);
  bCtx.fillStyle = '#9c9c9c';
  bCtx.fill();
  bCtx.clip();
  bCtx.strokeStyle = 'rgba(104, 104, 104, 0.45)';
  bCtx.lineWidth = 0.8;
  for (let li = -7; li <= 7; li++) {
    const az = (li / 8) * lm.mouthHalfAz * 0.9;
    const [lx1, ly1] = toXY(az, lm.mouthYN + lm.upperLipH * 0.85, auxSize);
    const [lx2, ly2] = toXY(az * 1.04, lm.mouthYN - lm.lowerLipH * 0.88, auxSize);
    bCtx.beginPath();
    bCtx.moveTo(lx1, ly1);
    bCtx.lineTo(lx2, ly2);
    bCtx.stroke();
  }
  bCtx.restore();
  bCtx.strokeStyle = '#444444';
  bCtx.lineWidth = 1.6;
  bCtx.beginPath();
  for (let i = 0; i <= 14; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz * 0.95, lm.mouthHalfAz * 0.95, i / 14);
    const [lx, ly] = toXY(az, lm.mouthYN, auxSize);
    if (i === 0) bCtx.moveTo(lx, ly);
    else bCtx.lineTo(lx, ly);
  }
  bCtx.stroke();

  // --- 5. 512x512 ROUGHNESS MAP (glossy eyes, satin lips, soft bisque porcelain skin) ---
  const rCanvas = document.createElement('canvas');
  rCanvas.width = auxSize;
  rCanvas.height = auxSize;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#747474'; // ~0.45 satin bisque porcelain
  rCtx.fillRect(0, 0, auxSize, auxSize);

  for (const side of [-1, 1] as const) {
    const [ex, ey] = toXY(side * lm.eyeAz, lm.eyeYN, auxSize);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * auxSize;
    const ry = (lm.eyeHalfYN / FACE_YNORM_SPAN) * auxSize;
    rCtx.fillStyle = '#141414'; // glossy wet eyeball specular glint
    rCtx.beginPath();
    rCtx.ellipse(ex, ey, rx * 0.94, ry * 0.95, 0, 0, Math.PI * 2);
    rCtx.fill();

    // Matte eyebrows
    rCtx.strokeStyle = '#bebebe';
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
  rCtx.fillStyle = feminine ? '#3c3c3c' : '#646464';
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
export function createSculptedMannequinHeadGeo(feminine: boolean): THREE.BufferGeometry {
  const lm = getFaceLandmarks(feminine);
  const Nu = 52;
  const Nv = 46;
  const neckRows = 12; // j=0 closed chest pole; j=1..12 spans yNorm in [-0.46, 0.00]

  // Classical cranial half-dimensions
  const headH = lm.headH; // 0.216 fem, 0.226 masc
  const chinY = lm.chinY; // -0.022 fem, -0.020 masc
  const rxCranium = feminine ? 0.075 : 0.081;
  const rzFrontBase = feminine ? 0.091 : 0.097;
  const rzBackBase = feminine ? 0.104 : 0.111;
  const neckScale = feminine ? 1.0 : 1.18;

  // Non-uniform azimuth spacing packing ~66% of columns across the front face
  const azTable: number[] = [];
  for (let i = 0; i <= Nu; i++) {
    const s = (i / Nu) * 2 - 1;
    azTable.push(Math.PI * (0.52 * s + 0.48 * s * s * s));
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
      // Smooth normalized density concentrating rows in lower-to-mid face (yN in [0.02, 0.65])
      const warped = Math.pow(ht, 1.18) * 0.72 + ht * 0.28;
      yNormTable.push(Math.max(0.005, Math.min(1.0, warped)));
    }
  }
  yNormTable[Nv] = 1.0;

  // Ensure strict monotonicity just in case (j >= 2; j=0 is closed bottom pole)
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
      let sw = 0.68;

      if (j === 0) {
        // Closed bottom chest-cavity pole (strictly watertight!)
        x = 0;
        yOut = chinY + FACE_YNORM_MIN * headH;
        z = -0.015;
        sw = 0.0;
      } else if (j === Nv) {
        // Closed crown pole
        x = 0;
        yOut = chinY + headH;
        z = -0.012;
        sw = 0.0;
      } else {
        // 1. Evaluate smooth anatomical neck -> trapezius -> clavicle collar profile
        const neckT = smoothstep(-0.34, 0.06, yN); // 0 = base of neck column, 1 = upper throat
        const colFlare = Math.pow(1 - neckT, 1.45);
        // Smooth outward trapezius & upper-chest flare below yN = -0.16 merging seamlessly into shoulders
        const trapT = smoothstep(-0.14, FACE_YNORM_MIN + 0.012, yN);
        const trapFlare = Math.pow(trapT, 1.55);

        let rNeckX = (0.0445 + 0.014 * colFlare + 0.068 * trapFlare) * neckScale;
        let rNeckZ = (0.0465 + 0.01 * colFlare + 0.021 * trapFlare) * neckScale;

        // Diagonal sternocleidomastoid (SCM) muscle tendons climbing from sternum to behind ears
        const scmAz = THREE.MathUtils.lerp(0.26, 1.05, smoothstep(-0.36, 0.02, yN));
        const scmEnv = smoothstep(FACE_YNORM_MIN + 0.02, -0.34, yN) * smoothstep(0.06, -0.06, yN);
        const scm = gaussian(absAz, scmAz, 0.22) * scmEnv;
        rNeckZ += 0.0038 * scm;

        // Subtle suprasternal (jugular) notch hollow between collarbones at front base of throat
        if (cosAz > 0.35 && yN < -0.22) {
          const notch =
            gaussian(az, 0, 0.26) *
            gaussian(yN, -0.34, 0.075) *
            smoothstep(0.35, 0.85, cosAz);
          rNeckZ -= 0.0085 * notch;
        }
        // Subtle collarbone (clavicle) ridges fanning laterally out from the sternum
        if (cosAz > 0.2 && yN < -0.24) {
          const clav =
            gaussian(yN, -0.36, 0.048) *
            gaussian(absAz, 0.72, 0.36) *
            smoothstep(0.2, 0.65, cosAz);
          rNeckZ += 0.0055 * clav;
        }
        // Subtle laryngeal prominence (Adam's apple) on masculine throat
        if (!feminine && cosAz > 0.5 && yN > -0.24 && yN < -0.06) {
          const larynx = gaussian(az, 0, 0.2) * gaussian(yN, -0.15, 0.048);
          rNeckZ += 0.0032 * larynx;
        }

        const neckX = sinAz * rNeckX;
        const neckZCenter = THREE.MathUtils.lerp(-0.015, -0.006, trapFlare);
        const neckZ = cosAz * rNeckZ + neckZCenter;

        if (yN <= -0.045) {
          x = neckX;
          z = neckZ;
          sw = j <= 1 ? 0.0 : 0.58;
        } else {
          // 2. True Classical Head & Vertical Facial Plane Profile (yN in (-0.045, 1))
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
              THREE.MathUtils.lerp(feminine ? 0.44 : 0.52, 1.0, Math.pow(low, 0.48)) *
              (0.68 + 0.32 * chinRound);
            // Natural classical facial plane (~7 deg gentle slope from brow down to sculpted chin)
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

          // Smooth submental under-chin shelf ONLY below chin (yN in [-0.045, +0.015]) and along back/sides of jaw
          const backThroatBlend = smoothstep(0.24, 0.02, yN) * smoothstep(0.3, -0.55, cosAz);
          const underChinBlend = smoothstep(0.015, -0.045, yN);
          const tb = Math.min(1, Math.max(backThroatBlend, underChinBlend));
          if (tb > 0.001) {
            x = THREE.MathUtils.lerp(x, neckX, tb);
            z = THREE.MathUtils.lerp(z, neckZ, tb);
          }

          // Masculine mandibular jaw angle (gonial corner)
          if (!feminine && yN > 0.08 && yN < 0.34) {
            const gonial =
              gaussian(yN, 0.2, 0.085) *
              gaussian(absAz, 0.98, 0.26) *
              smoothstep(-0.2, 0.4, cosAz);
            x += Math.sign(az) * 0.006 * gonial;
          }

          // Sculpted Chin Boss (classical graceful chin sitting softly behind the lips)
          if (cosAz > 0.3 && yN > 0.005 && yN < 0.18) {
            const chin =
              gaussian(yN, lm.chinBossYN, 0.05) *
              gaussian(az, 0, feminine ? 0.28 : 0.36) *
              smoothstep(0.35, 0.88, cosAz);
            z += (feminine ? 0.0058 : 0.0076) * chin;
            yOut -= 0.0018 * chin;
            sw = Math.min(sw, 0.25);
          }

          // 3. Detailed Facial Sculpting on Front Hemisphere (+Z)
          if (cosAz > 0.05 && yN > 0.03 && yN < 0.92) {
            const frontMask = smoothstep(0.05, 0.45, cosAz);

            // Subtle temple planes
            const temple =
              gaussian(yN, 0.62, 0.11) * gaussian(absAz, 0.96, 0.22) * frontMask;
            x -= Math.sign(az) * 0.004 * temple;

            // Arched supraorbital brow ridge + gentle glabella depression
            const browCenter = evalBrowYN(absAz, lm);
            const browMask = smoothstep(0.82, 0.56, absAz) * smoothstep(0.42, 0.85, cosAz);
            const browRidge = gaussian(yN, browCenter, 0.036) * browMask;
            const glabella = gaussian(az, 0, 0.14) * gaussian(yN, lm.browBaseYN - 0.014, 0.038);
            z += (feminine ? 0.0062 : 0.0095) * browRidge - 0.0026 * glabella;

            // Recessed orbital sockets + inner canthus lacrimal hollow + 3D eyeball + eyelids
            const dEyeAz = absAz - lm.eyeAz;
            const dEyeYN = yN - lm.eyeYN;
            const orbitDist = Math.hypot(dEyeAz / 0.26, dEyeYN / 0.068);
            const orbitHollow = Math.exp(-orbitDist * orbitDist * 1.4) * smoothstep(0.38, 0.85, cosAz);
            const innerCanthus =
              gaussian(absAz, lm.eyeAz - lm.eyeHalfAz * 1.02, 0.065) *
              gaussian(yN, lm.eyeYN - 0.005, 0.022) *
              smoothstep(0.45, 0.88, cosAz);
            z -= 0.0074 * orbitHollow + 0.0024 * innerCanthus;

            const ballDist = Math.hypot(dEyeAz / (lm.eyeHalfAz * 1.05), dEyeYN / (lm.eyeHalfYN * 1.35));
            if (ballDist < 1.35) {
              const ballBulge = Math.max(0, 1 - ballDist * ballDist) * 0.0058;
              z += ballBulge;
              sw = Math.min(sw, 0.14);
            }

            if (Math.abs(dEyeAz) < lm.eyeHalfAz * 1.25 && Math.abs(dEyeYN) < 0.08) {
              const eyeCos = Math.cos(
                Math.min(Math.PI * 0.5, (Math.abs(dEyeAz) / (lm.eyeHalfAz * 1.15)) * (Math.PI * 0.5))
              );
              const upperRim = lm.eyeYN + lm.eyeHalfYN * (0.95 * eyeCos + 0.08);
              const lowerRim = lm.eyeYN - lm.eyeHalfYN * (0.88 * eyeCos + 0.06);
              const crease = upperRim + 0.022;

              const upperLid = gaussian(yN, upperRim, 0.012) * eyeCos;
              const creaseDip = gaussian(yN, crease, 0.01) * eyeCos;
              const lowerLid = gaussian(yN, lowerRim, 0.011) * eyeCos;
              const tearTrough = gaussian(yN, lowerRim - 0.025, 0.018) * eyeCos;

              z += 0.004 * upperLid - 0.0026 * creaseDip + 0.0023 * lowerLid - 0.0018 * tearTrough;
              sw = Math.min(sw, 0.12);
            }

            // Zygomatic cheekbones, gentle nasolabial fullness & fashion-mannequin buccal cheek plane
            const cheek =
              gaussian(yN, lm.cheekYN, 0.078) *
              gaussian(absAz, lm.cheekAz, 0.25) *
              smoothstep(0.18, 0.72, cosAz);
            const nasolabialAz = THREE.MathUtils.lerp(lm.alarAz + 0.09, lm.mouthHalfAz + 0.14, smoothstep(0.33, 0.19, yN));
            const nasolabial =
              gaussian(absAz, nasolabialAz, 0.085) *
              smoothstep(0.17, 0.24, yN) *
              smoothstep(0.36, 0.28, yN) *
              smoothstep(0.4, 0.85, cosAz);
            const buccal =
              gaussian(yN, 0.25, 0.07) *
              gaussian(absAz, 0.65, 0.2) *
              smoothstep(0.22, 0.75, cosAz);
            z +=
              (feminine ? 0.0068 : 0.0058) * cheek +
              0.0016 * nasolabial -
              (feminine ? 0.0028 : 0.002) * buccal;
            x += Math.sign(az) * 0.004 * cheek;

            // Sculpted Classical Nose (calibrated to exact 22-25mm projection forward of cornea!)
            if (absAz < 0.4 && yN > 0.25 && yN < 0.58) {
              const bridgeSpan = smoothstep(0.55, 0.48, yN) * smoothstep(0.295, 0.348, yN);
              const bridgeWidth = THREE.MathUtils.lerp(0.115, 0.08, smoothstep(0.34, 0.52, yN));
              const bridgeProf = gaussian(az, 0, bridgeWidth);
              const dorsum =
                (feminine ? 0.0072 : 0.0078) *
                THREE.MathUtils.lerp(1.15, 0.28, smoothstep(0.34, 0.54, yN));
              const tip = gaussian(yN, lm.noseTipYN, 0.032) * gaussian(az, 0, 0.11);
              const alar = gaussian(yN, lm.alarYN, 0.025) * gaussian(absAz, lm.alarAz, 0.072);
              const alarGroove =
                gaussian(yN, lm.alarYN - 0.004, 0.024) * gaussian(absAz, lm.alarAz + 0.075, 0.044);
              const nostril =
                gaussian(yN, lm.nostrilYN, 0.016) * gaussian(absAz, lm.nostrilAz, 0.052);
              const columella =
                gaussian(yN, lm.nostrilYN + 0.006, 0.02) * gaussian(az, 0, 0.048);

              z +=
                dorsum * bridgeSpan * bridgeProf +
                (feminine ? 0.008 : 0.0086) * tip +
                (feminine ? 0.0056 : 0.0068) * alar -
                0.0024 * alarGroove -
                0.004 * nostril +
                0.0027 * columella;
              yOut -= 0.0016 * tip;
              sw = Math.min(sw, 0.12);
            }

            // Sculpted Philtrum, Cupid's-Bow Upper Lip (with central tubercle), Mouth Line & Double-Pillow Lower Lip
            if (absAz < lm.mouthHalfAz * 1.45 && yN > 0.07 && yN < 0.31) {
              const philtrumDip =
                gaussian(az, 0, 0.052) *
                smoothstep(0.295, 0.27, yN) *
                smoothstep(0.225, 0.25, yN);
              const philtrumCols =
                gaussian(absAz, 0.082, 0.04) *
                smoothstep(0.29, 0.265, yN) *
                smoothstep(0.22, 0.245, yN);

              const upperTop = evalUpperLipTopYN(absAz, lm);
              const lowerBot = evalLowerLipBotYN(absAz, lm);
              const lipSpan = smoothstep(lm.mouthHalfAz * 1.08, lm.mouthHalfAz * 0.72, absAz);

              const upperMid = (upperTop + lm.mouthYN) * 0.5;
              const upperHalf = Math.max(0.009, (upperTop - lm.mouthYN) * 0.52);
              const lowerMid = (lm.mouthYN + lowerBot) * 0.5;
              const lowerHalf = Math.max(0.01, (lm.mouthYN - lowerBot) * 0.52);

              const upperMound = gaussian(yN, upperMid, upperHalf) * lipSpan;
              const upperTubercle = gaussian(az, 0, 0.095) * gaussian(yN, lm.mouthYN + 0.011, 0.011);
              const lowerMound = gaussian(yN, lowerMid, lowerHalf) * lipSpan;
              const lowerPillows =
                gaussian(absAz, lm.mouthHalfAz * 0.28, lm.mouthHalfAz * 0.24) *
                gaussian(yN, lowerMid, lowerHalf * 0.9);
              const mouthPart = gaussian(yN, lm.mouthYN - 0.001, 0.0085) * lipSpan;
              const cornerDimple =
                gaussian(absAz, lm.mouthHalfAz * 1.02, 0.07) * gaussian(yN, lm.mouthYN, 0.028);
              const labiomental =
                gaussian(yN, lm.mouthYN - lm.lowerLipH - 0.038, 0.032) *
                gaussian(az, 0, 0.32);

              z +=
                -0.0019 * philtrumDip +
                0.0016 * philtrumCols +
                (feminine ? 0.0068 : 0.0056) * upperMound +
                (feminine ? 0.0014 : 0.001) * upperTubercle +
                (feminine ? 0.0062 : 0.0052) * lowerMound +
                (feminine ? 0.0013 : 0.001) * lowerPillows -
                0.0042 * mouthPart -
                0.0028 * cornerDimple -
                0.0045 * labiomental;
              sw = Math.min(sw, 0.12);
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
    runLaplacianStep(0.32);
    runLaplacianStep(-0.335);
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
        // Bottom cap fan pointing -Y outward
        indices.push(a, c, d);
      } else if (j < Nv - 1) {
        indices.push(a, b, c, a, c, d);
      } else {
        // Crown cap fan pointing +Y outward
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
