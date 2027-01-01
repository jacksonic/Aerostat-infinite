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
        eyeAz: 0.43,
        eyeYN: 0.506,
        eyeHalfAz: 0.205,
        eyeHalfYN: 0.0305,
        browPeakAz: 0.485,
        browBaseYN: 0.598,
        browArchLift: 0.036,
        noseTipYN: 0.352,
        alarAz: 0.196,
        alarYN: 0.33,
        nostrilAz: 0.116,
        nostrilYN: 0.312,
        mouthYN: 0.208,
        mouthHalfAz: 0.405,
        upperLipH: 0.0305,
        lowerLipH: 0.0355,
        cheekAz: 0.71,
        cheekYN: 0.402,
        chinBossYN: 0.064,
      }
    : {
        headH: 0.226,
        chinY: -0.02,
        eyeAz: 0.422,
        eyeYN: 0.502,
        eyeHalfAz: 0.194,
        eyeHalfYN: 0.0265,
        browPeakAz: 0.46,
        browBaseYN: 0.586,
        browArchLift: 0.02,
        noseTipYN: 0.345,
        alarAz: 0.218,
        alarYN: 0.325,
        nostrilAz: 0.13,
        nostrilYN: 0.305,
        mouthYN: 0.204,
        mouthHalfAz: 0.375,
        upperLipH: 0.0245,
        lowerLipH: 0.0305,
        cheekAz: 0.73,
        cheekYN: 0.394,
        chinBossYN: 0.063,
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
  const arch = gaussian(absAz, lm.browPeakAz, 0.21) * lm.browArchLift;
  const tailDrop = smoothstep(lm.browPeakAz, lm.browPeakAz + 0.26, absAz) * 0.019;
  const innerDrop = gaussian(absAz, 0.1, 0.13) * 0.007;
  return lm.browBaseYN + arch - tailDrop - innerDrop;
}

function evalMouthLineYN(absAz: number, lm: FaceLandmarks): number {
  const t = Math.min(1, absAz / lm.mouthHalfAz);
  // Subtle serene smile curl lifting the oral corners gently instead of drooping
  const centerDip = Math.cos(t * Math.PI) * 0.002;
  const cornerSmileLift = Math.pow(t, 2.2) * 0.0042;
  return lm.mouthYN - 0.001 + centerDip + cornerSmileLift;
}

function evalUpperLipTopYN(absAz: number, lm: FaceLandmarks): number {
  const t = Math.min(1, absAz / lm.mouthHalfAz);
  const env = Math.pow(Math.max(0, 1 - t * t), 0.74);
  const bowDip = gaussian(absAz, 0, lm.mouthHalfAz * 0.17) * lm.upperLipH * 0.26;
  const bowPeak = gaussian(absAz, lm.mouthHalfAz * 0.27, lm.mouthHalfAz * 0.24) * lm.upperLipH * 0.22;
  return evalMouthLineYN(absAz, lm) + lm.upperLipH * env + bowPeak - bowDip;
}

function evalLowerLipBotYN(absAz: number, lm: FaceLandmarks): number {
  const t = Math.min(1, absAz / lm.mouthHalfAz);
  const env = Math.pow(Math.max(0, 1 - t * t), 0.68);
  return evalMouthLineYN(absAz, lm) - lm.lowerLipH * env;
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

  // Soft, luminous porcelain warmth, rose-petal cheek blush, velvety eye shading, and gentle facial planes
  for (const side of [-1, 1] as const) {
    // Broad soft rose-peach cheek blush + luminous cheekbone highlight
    drawRadial(
      ctx,
      size,
      side * (lm.cheekAz - 0.04),
      lm.cheekYN - 0.008,
      0.34,
      0.115,
      feminine ? 'rgba(208, 120, 114, 0.19)' : 'rgba(182, 122, 106, 0.085)',
      'rgba(208, 120, 114, 0.0)'
    );
    drawRadial(
      ctx,
      size,
      side * (lm.cheekAz + 0.02),
      lm.cheekYN + 0.038,
      0.2,
      0.058,
      'rgba(255, 249, 242, 0.19)',
      'rgba(255, 249, 242, 0.0)'
    );
    // Luminous under-eye brightening (soft youthful midface glow — no dark eye bags!)
    drawRadial(
      ctx,
      size,
      side * (lm.eyeAz + 0.02),
      lm.eyeYN - lm.eyeHalfYN * 2.15,
      0.22,
      0.048,
      feminine ? 'rgba(255, 247, 238, 0.15)' : 'rgba(255, 247, 238, 0.09)',
      'rgba(255, 247, 238, 0.0)'
    );
    // Soft velvety 1930s glamour eyeshadow & upper orbital blend (never harsh or muddy)
    drawRadial(
      ctx,
      size,
      side * (lm.eyeAz + 0.025),
      lm.eyeYN + 0.026,
      0.24,
      0.052,
      feminine ? 'rgba(128, 92, 88, 0.17)' : 'rgba(116, 88, 76, 0.12)',
      'rgba(128, 92, 88, 0.0)'
    );
    // Whisper-soft inner orbital depth beside nasal bridge
    drawRadial(
      ctx,
      size,
      side * (lm.eyeAz - lm.eyeHalfAz * 0.96),
      lm.eyeYN + 0.008,
      0.088,
      0.042,
      'rgba(116, 86, 74, 0.11)',
      'rgba(116, 86, 74, 0.0)'
    );
    // Soft pearl brow-bone highlight arch directly beneath outer eyebrow
    drawRadial(
      ctx,
      size,
      side * (lm.browPeakAz + 0.03),
      lm.browBaseYN - 0.014,
      0.16,
      0.026,
      feminine ? 'rgba(255, 249, 242, 0.21)' : 'rgba(255, 248, 240, 0.12)',
      'rgba(255, 249, 242, 0.0)'
    );
    // Delicate warm glow along nasal sidewalls (keeps nose slim & refined without harsh stripes)
    drawRadial(
      ctx,
      size,
      side * 0.132,
      0.415,
      0.064,
      0.086,
      'rgba(148, 108, 94, 0.09)',
      'rgba(148, 108, 94, 0.0)'
    );
    // Refined soft nostril openings (tucked gently into 3D nostrils without harsh black holes)
    drawRadial(
      ctx,
      size,
      side * lm.nostrilAz,
      lm.nostrilYN,
      0.046,
      0.015,
      'rgba(82, 54, 46, 0.44)',
      'rgba(82, 54, 46, 0.0)'
    );
    // Whisper-soft alar wing contour
    drawRadial(
      ctx,
      size,
      side * (lm.alarAz + 0.03),
      lm.alarYN - 0.006,
      0.052,
      0.022,
      'rgba(122, 88, 76, 0.10)',
      'rgba(122, 88, 76, 0.0)'
    );
    // Feather-soft oral corner shading (avoids stern frown pockets)
    drawRadial(
      ctx,
      size,
      side * (lm.mouthHalfAz * 1.02),
      evalMouthLineYN(lm.mouthHalfAz, lm),
      0.044,
      0.016,
      'rgba(116, 76, 68, 0.09)',
      'rgba(116, 76, 68, 0.0)'
    );
    // Gentle soft-focus side-plane blending on temples & jaw
    drawRadial(
      ctx,
      size,
      side * 0.9,
      0.62,
      0.22,
      0.11,
      'rgba(128, 98, 86, 0.06)',
      'rgba(128, 98, 86, 0.0)'
    );
    drawRadial(
      ctx,
      size,
      side * 0.86,
      0.21,
      0.26,
      0.125,
      feminine ? 'rgba(124, 96, 84, 0.06)' : 'rgba(118, 92, 80, 0.09)',
      'rgba(124, 96, 84, 0.0)'
    );
  }

  // Luminous soft-focus porcelain center glow (forehead ivory, soft rose nose tip, delicate chin sheen)
  drawRadial(ctx, size, 0, 0.68, 0.44, 0.11, 'rgba(255, 249, 240, 0.15)', 'rgba(255, 249, 240, 0.0)');
  drawRadial(ctx, size, 0, lm.noseTipYN, 0.115, 0.046, feminine ? 'rgba(212, 134, 126, 0.12)' : 'rgba(192, 128, 114, 0.09)', 'rgba(212, 134, 126, 0.0)');
  if (!feminine) {
    // Very subtle clean-shaven cool-warm balance along masculine lower jaw
    drawRadial(ctx, size, 0, 0.115, 0.56, 0.11, 'rgba(126, 112, 106, 0.065)', 'rgba(126, 112, 106, 0.0)');
  }
  // Delicate nasal bridge, tip & chin highlights; whisper-soft shadows under nose & lower lip
  drawRadial(ctx, size, 0, 0.42, 0.052, 0.105, 'rgba(255, 250, 244, 0.22)', 'rgba(255, 250, 244, 0.0)');
  drawRadial(ctx, size, 0, lm.noseTipYN + 0.008, 0.046, 0.02, 'rgba(255, 250, 245, 0.24)', 'rgba(255, 250, 245, 0.0)');
  drawRadial(ctx, size, 0, lm.noseTipYN - 0.048, 0.105, 0.021, 'rgba(116, 84, 72, 0.11)', 'rgba(116, 84, 72, 0.0)');
  drawRadial(ctx, size, 0, lm.chinBossYN, 0.145, 0.046, 'rgba(255, 249, 242, 0.18)', 'rgba(255, 249, 242, 0.0)');
  drawRadial(ctx, size, 0, lm.mouthYN - lm.lowerLipH - 0.024, 0.15, 0.022, 'rgba(118, 86, 74, 0.12)', 'rgba(118, 86, 74, 0.0)');
  // Soft under-chin transition into neck
  drawRadial(ctx, size, 0, -0.042, 0.64, 0.062, 'rgba(108, 78, 66, 0.13)', 'rgba(108, 78, 66, 0.0)');

  // --- 2. LUMINOUS, EXPRESSIVE PAINTED-PORCELAIN EYES ---
  for (const side of [-1, 1] as const) {
    const [ex, ey] = toXY(side * lm.eyeAz, lm.eyeYN);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * size;
    const ry = (lm.eyeHalfYN / FACE_YNORM_SPAN) * size;

    const traceAlmondEye = (padY = 0) => {
      const innerX = ex - side * rx;
      const outerX = ex + side * rx;
      const ryP = ry + padY;
      ctx.beginPath();
      ctx.moveTo(innerX, ey + ry * 0.2);
      ctx.bezierCurveTo(
        ex - side * rx * 0.34,
        ey - ryP * 1.2,
        ex + side * rx * 0.44,
        ey - ryP * 1.22,
        outerX,
        ey - ry * 0.18
      );
      ctx.bezierCurveTo(
        ex + side * rx * 0.42,
        ey + ryP * 0.96,
        ex - side * rx * 0.34,
        ey + ryP * 0.98,
        innerX,
        ey + ry * 0.2
      );
      ctx.closePath();
    };

    ctx.save();
    traceAlmondEye(0);
    ctx.clip();

    // Bright, clear pearl-ivory sclera with gentle rosy corner warmth
    const scleraGrad = ctx.createRadialGradient(ex, ey, rx * 0.16, ex, ey, rx * 1.18);
    scleraGrad.addColorStop(0, '#fbf8f3');
    scleraGrad.addColorStop(0.7, '#efe8df');
    scleraGrad.addColorStop(0.92, '#d8c2b6');
    scleraGrad.addColorStop(1, '#c4a89c');
    ctx.fillStyle = scleraGrad;
    ctx.fillRect(ex - rx * 1.25, ey - ry * 1.4, rx * 2.5, ry * 2.8);

    // Delicate warm rose lacrimal caruncle at inner corner + subtle inner tear-duct highlight
    ctx.fillStyle = 'rgba(206, 134, 128, 0.56)';
    ctx.beginPath();
    ctx.arc(ex - side * rx * 0.88, ey + ry * 0.15, ry * 0.32, 0, Math.PI * 2);
    ctx.fill();

    // Radiant multi-layered jewel iris (luminous cerulean-aquamarine fem / warm golden-hazel masc)
    const irisR = ry * 0.97;
    const irisY = ey - ry * 0.03;
    const irisGrad = ctx.createRadialGradient(ex, irisY, irisR * 0.16, ex, irisY, irisR);
    if (feminine) {
      irisGrad.addColorStop(0, '#96c8dc');
      irisGrad.addColorStop(0.38, '#5c93ad');
      irisGrad.addColorStop(0.72, '#2f556e');
      irisGrad.addColorStop(0.89, '#192e3d');
      irisGrad.addColorStop(1, '#101d28');
    } else {
      irisGrad.addColorStop(0, '#9d8766');
      irisGrad.addColorStop(0.4, '#6d5a42');
      irisGrad.addColorStop(0.74, '#3c3024');
      irisGrad.addColorStop(0.89, '#1f1913');
      irisGrad.addColorStop(1, '#130f0c');
    }
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR, 0, Math.PI * 2);
    ctx.fill();

    // Rich sunlit lower-iris caustic refraction glow (gives living luminosity to the gaze!)
    const causticGrad = ctx.createRadialGradient(
      ex - irisR * 0.16,
      irisY + irisR * 0.42,
      irisR * 0.04,
      ex - irisR * 0.16,
      irisY + irisR * 0.42,
      irisR * 0.66
    );
    causticGrad.addColorStop(0, feminine ? 'rgba(202, 238, 250, 0.54)' : 'rgba(232, 196, 142, 0.46)');
    causticGrad.addColorStop(1, 'rgba(202, 238, 250, 0.0)');
    ctx.fillStyle = causticGrad;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.9, 0, Math.PI * 2);
    ctx.fill();

    // Delicate luminous inner collarette halo around pupil
    ctx.strokeStyle = feminine ? 'rgba(210, 236, 234, 0.46)' : 'rgba(222, 184, 128, 0.44)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.54, 0, Math.PI * 2);
    ctx.stroke();

    // Fine silky radial iris stromal fibers
    for (let s = 0; s < 32; s++) {
      const a = (s / 32) * Math.PI * 2 + Math.sin(s * 2.7) * 0.04;
      const isDarkCrypt = s % 4 === 0;
      ctx.strokeStyle = isDarkCrypt
        ? 'rgba(18, 24, 32, 0.22)'
        : feminine
          ? 'rgba(196, 230, 244, 0.34)'
          : 'rgba(206, 182, 146, 0.30)';
      ctx.lineWidth = isDarkCrypt ? 1.0 : 0.85;
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(a) * irisR * 0.38, irisY + Math.sin(a) * irisR * 0.38);
      ctx.lineTo(ex + Math.cos(a) * irisR * 0.88, irisY + Math.sin(a) * irisR * 0.88);
      ctx.stroke();
    }

    // Crisp deep velvet pupil
    ctx.fillStyle = '#090b10';
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.37, 0, Math.PI * 2);
    ctx.fill();

    // Soft upper eyelid cast shadow (light enough to let jewel iris color shine cleanly!)
    const lidShadow = ctx.createLinearGradient(ex, ey - ry * 1.15, ex, ey + ry * 0.22);
    lidShadow.addColorStop(0, 'rgba(18, 12, 10, 0.46)');
    lidShadow.addColorStop(0.45, 'rgba(18, 12, 10, 0.14)');
    lidShadow.addColorStop(1, 'rgba(18, 12, 10, 0.0)');
    ctx.fillStyle = lidShadow;
    ctx.fillRect(ex - rx * 1.25, ey - ry * 1.35, rx * 2.5, ry * 1.65);

    // Sparkling studio catchlights (curved upper highlight + bright pinpoint + gentle lower glint)
    ctx.fillStyle = 'rgba(255, 255, 252, 0.96)';
    ctx.beginPath();
    ctx.ellipse(ex + irisR * 0.27, irisY - irisR * 0.24, irisR * 0.21, irisR * 0.15, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 252, 246, 0.56)';
    ctx.beginPath();
    ctx.arc(ex - irisR * 0.27, irisY + irisR * 0.27, irisR * 0.11, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Subtle pearl shimmer at inner corner of eye
    drawRadial(
      ctx,
      size,
      side * (lm.eyeAz - lm.eyeHalfAz * 1.02),
      lm.eyeYN - 0.004,
      0.036,
      0.013,
      feminine ? 'rgba(255, 250, 244, 0.28)' : 'rgba(255, 248, 240, 0.12)',
      'rgba(255, 250, 244, 0.0)'
    );

    // Whisper-soft supratarsal upper eyelid crease (blended rather than hard-drawn)
    ctx.strokeStyle = feminine ? 'rgba(118, 82, 72, 0.28)' : 'rgba(112, 82, 70, 0.26)';
    ctx.lineWidth = feminine ? 2.1 : 1.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.82, ey - ry * 0.86);
    ctx.quadraticCurveTo(ex + side * rx * 0.1, ey - ry * 1.72, ex + side * rx * 1.08, ey - ry * 0.68);
    ctx.stroke();

    // Sleek tapered upper lash line (delicate inner taper -> graceful winged outer fullness)
    ctx.strokeStyle = feminine ? '#241815' : '#2a1e1a';
    ctx.lineWidth = feminine ? 3.2 : 2.3;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.94, ey + ry * 0.16);
    ctx.bezierCurveTo(
      ex - side * rx * 0.34,
      ey - ry * 1.2,
      ex + side * rx * 0.46,
      ey - ry * 1.22,
      ex + side * rx * (feminine ? 1.12 : 1.0),
      ey - ry * (feminine ? 0.26 : 0.16)
    );
    ctx.stroke();

    if (feminine) {
      // Delicate, wispy 1930s fanned outer lashes
      ctx.strokeStyle = 'rgba(34, 22, 18, 0.78)';
      ctx.lineWidth = 1.25;
      for (let li = 0; li < 11; li++) {
        const lt = 0.18 + (li / 10) * 0.82;
        const lx = ex + side * rx * (-0.38 + lt * 1.4);
        const ly = ey - ry * (1.02 * Math.sin(lt * Math.PI * 0.82));
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.quadraticCurveTo(
          lx + side * (1.8 + li * 0.42),
          ly - (2.0 + li * 0.18),
          lx + side * (3.2 + li * 0.68),
          ly - (4.2 + li * 0.38)
        );
        ctx.stroke();
      }
    }

    // Bright wet lower-lid waterline highlight & whisper-soft lower lash rim
    ctx.strokeStyle = 'rgba(255, 238, 230, 0.56)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.78, ey + ry * 0.24);
    ctx.quadraticCurveTo(ex, ey + ry * 0.88, ex + side * rx * 0.86, ey + ry * 0.02);
    ctx.stroke();

    ctx.strokeStyle = feminine ? 'rgba(84, 58, 52, 0.24)' : 'rgba(78, 56, 48, 0.26)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.82, ey + ry * 0.28);
    ctx.quadraticCurveTo(ex, ey + ry * 0.98, ex + side * rx * 0.92, ey + ry * 0.04);
    ctx.stroke();

    // Very fine lower-lid lash strokes
    ctx.strokeStyle = 'rgba(64, 44, 38, 0.22)';
    ctx.lineWidth = 0.85;
    for (let li = 0; li < 7; li++) {
      const lt = 0.24 + (li / 6) * 0.62;
      const lx = ex + side * rx * (-0.42 + lt * 1.28);
      const ly = ey + ry * (0.86 * Math.sin(lt * Math.PI));
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + side * 1.5, ly + (feminine ? 2.8 : 1.9));
      ctx.stroke();
    }

    // Gracefully groomed, softly feathered eyebrows matching evalBrowYN
    const browStartAz = lm.eyeAz - lm.eyeHalfAz * 0.98;
    const browSpanAz = lm.eyeHalfAz * 2.24;
    ctx.strokeStyle = feminine ? 'rgba(86, 62, 50, 0.16)' : 'rgba(76, 56, 46, 0.20)';
    ctx.lineWidth = feminine ? 3.8 : 6.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let bi = 0; bi <= 12; bi++) {
      const absAz = browStartAz + (bi / 12) * browSpanAz;
      const [bx, by] = toXY(side * absAz, evalBrowYN(absAz, lm));
      if (bi === 0) ctx.moveTo(bx, by);
      else ctx.lineTo(bx, by);
    }
    ctx.stroke();

    const browStrokes = feminine ? 44 : 52;
    ctx.strokeStyle = feminine ? 'rgba(62, 44, 35, 0.72)' : 'rgba(56, 40, 32, 0.74)';
    for (let bi = 0; bi < browStrokes; bi++) {
      const bt = bi / (browStrokes - 1);
      const absAz = browStartAz + bt * browSpanAz;
      const bYN = evalBrowYN(absAz, lm);
      const [bx, by] = toXY(side * absAz, bYN);
      const taper = Math.sin(bt * Math.PI);
      const thick = (feminine ? 3.1 : 5.8) * (0.28 + 0.72 * taper);
      const horizReach = THREE.MathUtils.lerp(1.4, 4.2, bt);
      const vertLift = THREE.MathUtils.lerp(0.62, 0.25, bt) * thick;
      ctx.lineWidth = Math.max(0.85, thick * 0.32);
      ctx.beginPath();
      ctx.moveTo(bx - side * horizReach * 0.45, by + vertLift * 0.52);
      ctx.lineTo(bx + side * horizReach * 0.75, by - vertLift * 0.52);
      ctx.stroke();
    }
  }

  // --- 3. LUSH, SOFTLY SCULPTED CUPID'S-BOW LIPS ---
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
    // Classic warm velvet rose-petal / soft Hollywood coral-crimson
    lipGrad.addColorStop(0, 'rgba(196, 86, 94, 0.88)');
    lipGrad.addColorStop(0.62, 'rgba(170, 68, 78, 0.80)');
    lipGrad.addColorStop(1, 'rgba(154, 68, 74, 0.34)');
  } else {
    lipGrad.addColorStop(0, 'rgba(182, 122, 108, 0.36)');
    lipGrad.addColorStop(0.66, 'rgba(172, 118, 104, 0.22)');
    lipGrad.addColorStop(1, 'rgba(172, 118, 104, 0.03)');
  }
  ctx.fillStyle = lipGrad;
  ctx.fill();

  // Gentle upper-lip plane shading
  ctx.clip();
  const upperLipShade = ctx.createLinearGradient(mx, my - 18, mx, my + 4);
  upperLipShade.addColorStop(0, 'rgba(72, 28, 30, 0.10)');
  upperLipShade.addColorStop(1, 'rgba(72, 28, 30, 0.01)');
  ctx.fillStyle = upperLipShade;
  ctx.fillRect(mx - lipRad * 1.2, my - 22, lipRad * 2.4, 24);

  // Soft dewy satin highlight on lower lip pillows & Cupid's bow crest
  for (const side of [-1, 1] as const) {
    drawRadial(
      ctx,
      size,
      side * lm.mouthHalfAz * 0.21,
      lm.mouthYN - lm.lowerLipH * 0.44,
      0.088,
      0.014,
      feminine ? 'rgba(255, 236, 234, 0.42)' : 'rgba(255, 238, 230, 0.18)',
      'rgba(255, 236, 234, 0.0)'
    );
  }
  drawRadial(
    ctx,
    size,
    0,
    lm.mouthYN + lm.upperLipH * 1.04,
    0.09,
    0.009,
    'rgba(255, 250, 244, 0.28)',
    'rgba(255, 250, 244, 0.0)'
  );

  // Delicate, softly upturned serene mouth parting line
  ctx.strokeStyle = feminine ? 'rgba(104, 34, 42, 0.56)' : 'rgba(116, 76, 66, 0.40)';
  ctx.lineWidth = feminine ? 2.0 : 1.7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= 22; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz * 0.96, lm.mouthHalfAz * 0.96, i / 22);
    const [lx, ly] = toXY(az, evalMouthLineYN(Math.abs(az), lm));
    if (i === 0) ctx.moveTo(lx, ly);
    else ctx.lineTo(lx, ly);
  }
  ctx.stroke();
  ctx.restore();

  // --- 4. 512x512 SILKY PORCELAIN BUMP MAP (smooth subtle lid rims, soft nostrils, plump lips — zero harsh speckles/wrinkles) ---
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
    // Gentle supratarsal lid crease
    bCtx.strokeStyle = '#686868';
    bCtx.lineWidth = 1.8;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.82, ey - ry * 0.86);
    bCtx.quadraticCurveTo(ex + side * rx * 0.1, ey - ry * 1.7, ex + side * rx * 1.06, ey - ry * 0.66);
    bCtx.stroke();
    // Smooth raised upper & lower eyelid margins
    bCtx.strokeStyle = '#9e9e9e';
    bCtx.lineWidth = 2.0;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.92, ey + ry * 0.16);
    bCtx.quadraticCurveTo(ex, ey - ry * 1.18, ex + side * rx * 0.98, ey - ry * 0.16);
    bCtx.stroke();
    bCtx.strokeStyle = '#909090';
    bCtx.lineWidth = 1.3;
    bCtx.beginPath();
    bCtx.moveTo(ex - side * rx * 0.8, ey + ry * 0.24);
    bCtx.quadraticCurveTo(ex, ey + ry * 0.96, ex + side * rx * 0.9, ey + ry * 0.04);
    bCtx.stroke();
    // Softly recessed nostrils & whisper-soft alar contour
    drawRadial(bCtx, auxSize, side * lm.nostrilAz, lm.nostrilYN, 0.046, 0.015, 'rgba(54,54,54,0.72)', 'rgba(128,128,128,0)');
    drawRadial(bCtx, auxSize, side * (lm.alarAz + 0.03), lm.alarYN - 0.004, 0.044, 0.02, 'rgba(98,98,98,0.42)', 'rgba(128,128,128,0)');
    // Delicate philtrum columns
    drawRadial(bCtx, auxSize, side * 0.072, 0.258, 0.03, 0.025, 'rgba(144,144,144,0.40)', 'rgba(128,128,128,0)');
    // Soft subtle brow micro-relief
    bCtx.strokeStyle = 'rgba(142, 142, 142, 0.30)';
    bCtx.lineWidth = feminine ? 2.0 : 3.4;
    bCtx.beginPath();
    const bStart = lm.eyeAz - lm.eyeHalfAz * 0.98;
    const bSpan = lm.eyeHalfAz * 2.24;
    for (let i = 0; i <= 10; i++) {
      const absAz = bStart + (i / 10) * bSpan;
      const [bx, by] = toXY(side * absAz, evalBrowYN(absAz, lm), auxSize);
      if (i === 0) bCtx.moveTo(bx, by);
      else bCtx.lineTo(bx, by);
    }
    bCtx.stroke();
  }
  // Smooth, plush raised lips & delicate mouth parting line (no harsh vertical wrinkles!)
  bCtx.save();
  traceLipPath(bCtx, auxSize);
  bCtx.fillStyle = '#929292';
  bCtx.fill();
  bCtx.restore();
  bCtx.strokeStyle = '#626262';
  bCtx.lineWidth = 1.4;
  bCtx.beginPath();
  for (let i = 0; i <= 16; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz * 0.94, lm.mouthHalfAz * 0.94, i / 16);
    const [lx, ly] = toXY(az, evalMouthLineYN(Math.abs(az), lm), auxSize);
    if (i === 0) bCtx.moveTo(lx, ly);
    else bCtx.lineTo(lx, ly);
  }
  bCtx.stroke();

  // --- 5. 512x512 ROUGHNESS MAP (glossy wet eyes, luminous satin skin, velvety dewy lips, soft brows) ---
  const rCanvas = document.createElement('canvas');
  rCanvas.width = auxSize;
  rCanvas.height = auxSize;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#767676'; // ~0.46 silky satin bisque porcelain base
  rCtx.fillRect(0, 0, auxSize, auxSize);

  // Soft luminous T-zone & cheekbone specular sheen
  drawRadial(rCtx, auxSize, 0, 0.72, 0.36, 0.13, 'rgba(90,90,90,0.52)', 'rgba(118,118,118,0)');
  drawRadial(rCtx, auxSize, 0, 0.415, 0.075, 0.115, 'rgba(84,84,84,0.58)', 'rgba(118,118,118,0)');
  drawRadial(rCtx, auxSize, 0, lm.chinBossYN, 0.14, 0.05, 'rgba(92,92,92,0.44)', 'rgba(118,118,118,0)');

  for (const side of [-1, 1] as const) {
    drawRadial(rCtx, auxSize, side * lm.cheekAz, lm.cheekYN + 0.032, 0.2, 0.065, 'rgba(86,86,86,0.52)', 'rgba(118,118,118,0)');
    const [ex, ey] = toXY(side * lm.eyeAz, lm.eyeYN, auxSize);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * auxSize;
    const ry = (lm.eyeHalfYN / FACE_YNORM_SPAN) * auxSize;
    rCtx.fillStyle = '#101010'; // glossy luminous wet eyeball specular glint
    rCtx.beginPath();
    rCtx.ellipse(ex, ey, rx * 0.94, ry * 0.95, 0, 0, Math.PI * 2);
    rCtx.fill();

    // Soft matte eyebrows
    rCtx.strokeStyle = '#bcbcbc';
    rCtx.lineWidth = feminine ? 2.6 : 4.4;
    rCtx.beginPath();
    const rBrowStart = lm.eyeAz - lm.eyeHalfAz * 0.98;
    const rBrowSpan = lm.eyeHalfAz * 2.24;
    for (let i = 0; i <= 12; i++) {
      const absAz = rBrowStart + (i / 12) * rBrowSpan;
      const [bx, by] = toXY(side * absAz, evalBrowYN(absAz, lm), auxSize);
      if (i === 0) rCtx.moveTo(bx, by);
      else rCtx.lineTo(bx, by);
    }
    rCtx.stroke();
  }

  traceLipPath(rCtx, auxSize);
  rCtx.fillStyle = feminine ? '#343434' : '#606060';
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
            // Smooth, graceful mandibular contour (delicate oval feminine jaw, clean refined masculine jaw)
            if (yN > 0.04 && yN < 0.34 && cosAz > -0.25) {
              const jawLine =
                gaussian(yN, THREE.MathUtils.lerp(0.055, 0.21, smoothstep(0.25, 1.02, absAz)), 0.042) *
                smoothstep(0.18, 0.85, absAz) *
                smoothstep(-0.25, 0.35, cosAz);
              x += Math.sign(az) * (feminine ? 0.0012 : 0.0038) * jawLine;
              z += 0.0012 * jawLine;
              if (!feminine) {
                const gonial =
                  gaussian(yN, 0.2, 0.085) *
                  gaussian(absAz, 0.98, 0.26) *
                  smoothstep(-0.2, 0.4, cosAz);
                x += Math.sign(az) * 0.003 * gonial;
              }
            }

            // Softly rounded classical chin contour
            if (cosAz > 0.3 && yN > 0.005 && yN < 0.18) {
              const chin =
                gaussian(yN, lm.chinBossYN, 0.052) *
                gaussian(az, 0, feminine ? 0.28 : 0.36) *
                smoothstep(0.35, 0.88, cosAz);
              z += (feminine ? 0.0046 : 0.0064) * chin;
              yOut -= 0.0012 * chin;
              sw = Math.min(sw, 0.32);
            }

            // 3. Soft, Luminous Classical Facial Sculpting on Front Hemisphere (+Z)
            if (cosAz > 0.05 && yN > 0.03 && yN < 0.92) {
              const frontMask = smoothstep(0.05, 0.45, cosAz);

              // Smooth rounded classical forehead & gentle temple transition (no gaunt sunken temples!)
              if (yN > 0.56) {
                const fhPlane = gaussian(az, 0, 0.48) * gaussian(yN, 0.74, 0.13) * frontMask;
                const fhBoss = gaussian(absAz, 0.34, 0.2) * gaussian(yN, 0.72, 0.1) * frontMask;
                z += -0.0012 * fhPlane + 0.0015 * fhBoss;
              }
              const temple =
                gaussian(yN, 0.62, 0.13) * gaussian(absAz, 0.96, 0.24) * frontMask;
              const temporalCrest =
                gaussian(yN, 0.66, 0.11) * gaussian(absAz, 0.74, 0.12) * frontMask;
              x -= Math.sign(az) * (feminine ? 0.0022 : 0.0032) * temple;
              z += (feminine ? 0.0008 : 0.0012) * temporalCrest;

              // Gently arched supraorbital brow ridge & smooth glabella/nasion transition (no heavy overhanging brow!)
              const browCenter = evalBrowYN(absAz, lm);
              const browMask = smoothstep(0.84, 0.56, absAz) * smoothstep(0.42, 0.85, cosAz);
              const browRidge = gaussian(yN, browCenter, 0.04) * browMask;
              const glabella = gaussian(az, 0, 0.16) * gaussian(yN, lm.browBaseYN - 0.014, 0.04);
              const nasionDip = gaussian(az, 0, 0.13) * gaussian(yN, lm.eyeYN + 0.016, 0.032);
              z +=
                (feminine ? 0.0038 : 0.0064) * browRidge -
                0.0014 * glabella -
                0.0018 * nasionDip;

              // Softly nestled orbital sockets (avoids skull-like deep eye shadows under moonlight) + convex eyeball + smooth eyelids
              const dEyeAz = absAz - lm.eyeAz;
              const dEyeYN = yN - lm.eyeYN;
              const orbitDist = Math.hypot(dEyeAz / 0.265, dEyeYN / 0.072);
              const orbitHollow = Math.exp(-orbitDist * orbitDist * 1.35) * smoothstep(0.38, 0.85, cosAz);
              const latOrbRim =
                gaussian(absAz, lm.eyeAz + lm.eyeHalfAz * 1.24, 0.085) *
                gaussian(yN, lm.eyeYN + 0.008, 0.06) *
                frontMask;
              const innerCanthus =
                gaussian(absAz, lm.eyeAz - lm.eyeHalfAz * 1.02, 0.068) *
                gaussian(yN, lm.eyeYN - 0.005, 0.025) *
                smoothstep(0.45, 0.88, cosAz);
              z +=
                -(feminine ? 0.0046 : 0.0058) * orbitHollow +
                0.0016 * latOrbRim -
                0.0015 * innerCanthus;

              const ballDist = Math.hypot(dEyeAz / (lm.eyeHalfAz * 1.04), dEyeYN / (lm.eyeHalfYN * 1.32));
              if (ballDist < 1.35) {
                const ballBulge = Math.max(0, 1 - ballDist * ballDist) * 0.0054;
                z += ballBulge;
                sw = Math.min(sw, 0.22);
              }

              if (Math.abs(dEyeAz) < lm.eyeHalfAz * 1.28 && Math.abs(dEyeYN) < 0.085) {
                const eyeNorm = dEyeAz / (lm.eyeHalfAz * 1.15);
                const eyeCos = Math.cos(Math.min(Math.PI * 0.5, Math.abs(eyeNorm) * (Math.PI * 0.5)));
                // Graceful positive lateral canthal tilt
                const canthalTilt = eyeNorm * (feminine ? 0.0068 : 0.0048);
                const upperRim = lm.eyeYN + canthalTilt + lm.eyeHalfYN * (0.95 * eyeCos + 0.08);
                const lowerRim = lm.eyeYN + canthalTilt - lm.eyeHalfYN * (0.86 * eyeCos + 0.06);
                const crease = upperRim + 0.023;

                const upperLid = gaussian(yN, upperRim, 0.013) * eyeCos;
                const creaseDip = gaussian(yN, crease, 0.0115) * eyeCos;
                const lowerLid = gaussian(yN, lowerRim, 0.012) * eyeCos;
                const tearTrough = gaussian(yN, lowerRim - 0.025, 0.02) * eyeCos;

                z +=
                  0.0034 * upperLid -
                  0.0018 * creaseDip +
                  0.002 * lowerLid -
                  (feminine ? 0.0005 : 0.001) * tearTrough;
                sw = Math.min(sw, 0.2);
              }

              // Soft, youthful, high-set cheekbones with smooth malar fullness (no harsh gaunt buccal hollows!)
              const cheek =
                gaussian(yN, lm.cheekYN, 0.086) *
                gaussian(absAz, lm.cheekAz, 0.27) *
                smoothstep(0.18, 0.72, cosAz);
              const malarApple =
                gaussian(yN, lm.cheekYN - 0.012, 0.078) *
                gaussian(absAz, lm.cheekAz - 0.14, 0.24) *
                smoothstep(0.32, 0.8, cosAz);
              const zygoArch =
                gaussian(yN, lm.cheekYN + 0.02, 0.048) *
                gaussian(absAz, 0.92, 0.24) *
                smoothstep(0.05, 0.48, cosAz);
              const buccal =
                gaussian(yN, 0.245, 0.075) *
                gaussian(absAz, 0.68, 0.21) *
                smoothstep(0.22, 0.75, cosAz);
              z +=
                (feminine ? 0.0056 : 0.005) * cheek +
                (feminine ? 0.0024 : 0.001) * malarApple -
                (feminine ? 0.0008 : 0.0014) * buccal;
              x += Math.sign(az) * ((feminine ? 0.0032 : 0.0036) * cheek + 0.0018 * zygoArch);

              // Refined Classical Nose (slender soft dorsum, delicate tip with subtle graceful lift, soft alar wings)
              if (absAz < 0.42 && yN > 0.25 && yN < 0.56) {
                const bridgeSpan = smoothstep(0.535, 0.47, yN) * smoothstep(0.295, 0.348, yN);
                const bridgeWidth = THREE.MathUtils.lerp(
                  feminine ? 0.094 : 0.104,
                  feminine ? 0.068 : 0.074,
                  smoothstep(0.34, 0.51, yN)
                );
                const bridgeProf = gaussian(az, 0, bridgeWidth);
                const sidewallPinch =
                  gaussian(absAz, bridgeWidth * 1.52, 0.062) *
                  smoothstep(0.52, 0.46, yN) *
                  smoothstep(0.32, 0.37, yN);
                const dorsum =
                  (feminine ? 0.0068 : 0.008) *
                  THREE.MathUtils.lerp(1.12, 0.24, smoothstep(0.34, 0.53, yN));
                const supratip = feminine
                  ? gaussian(yN, lm.noseTipYN + 0.036, 0.02) * gaussian(az, 0, 0.088) * 0.001
                  : 0;
                const tip = gaussian(yN, lm.noseTipYN, 0.032) * gaussian(az, 0, feminine ? 0.092 : 0.102);
                const infratipSill =
                  gaussian(yN, lm.nostrilYN - 0.012, 0.017) * gaussian(az, 0, 0.155);
                const alar = gaussian(yN, lm.alarYN, 0.026) * gaussian(absAz, lm.alarAz, 0.066);
                const alarGroove =
                  gaussian(yN, lm.alarYN - 0.004, 0.024) * gaussian(absAz, lm.alarAz + 0.072, 0.048);
                const nostril =
                  gaussian(yN, lm.nostrilYN, 0.016) * gaussian(absAz, lm.nostrilAz, 0.046);
                const columella =
                  gaussian(yN, lm.nostrilYN + 0.007, 0.02) * gaussian(az, 0, 0.042);

                z +=
                  dorsum * bridgeSpan * bridgeProf -
                  0.0009 * sidewallPinch -
                  supratip +
                  (feminine ? 0.0074 : 0.0084) * tip -
                  0.002 * infratipSill +
                  (feminine ? 0.0044 : 0.0058) * alar -
                  0.0013 * alarGroove -
                  0.003 * nostril +
                  0.0022 * columella;
                // Gentle refined tip poise (avoids downward droop on feminine nose)
                yOut += (feminine ? 0.0006 : -0.0008) * tip;
                sw = Math.min(sw, 0.22);
              }

              // Soft, Full Cupid's-Bow Lips with Serene Upturned Corners & Gentle Philtrum/Chin Curve
              if (absAz < lm.mouthHalfAz * 1.48 && yN > 0.07 && yN < 0.31) {
                const philtrumDip =
                  gaussian(az, 0, 0.052) *
                  smoothstep(0.295, 0.27, yN) *
                  smoothstep(0.228, 0.252, yN);
                const philtrumCols =
                  gaussian(absAz, 0.076, 0.04) *
                  smoothstep(0.29, 0.265, yN) *
                  smoothstep(0.225, 0.248, yN);

                const mouthLine = evalMouthLineYN(absAz, lm);
                const upperTop = evalUpperLipTopYN(absAz, lm);
                const lowerBot = evalLowerLipBotYN(absAz, lm);
                const lipSpan = smoothstep(lm.mouthHalfAz * 1.08, lm.mouthHalfAz * 0.7, absAz);

                const upperMid = (upperTop + mouthLine) * 0.5;
                const upperHalf = Math.max(0.0095, (upperTop - mouthLine) * 0.54);
                const lowerMid = (mouthLine + lowerBot) * 0.5;
                const lowerHalf = Math.max(0.0105, (mouthLine - lowerBot) * 0.54);

                const upperMound = gaussian(yN, upperMid, upperHalf) * lipSpan;
                const vermilionRoll = gaussian(yN, upperTop, 0.0085) * lipSpan;
                const upperTubercle = gaussian(az, 0, 0.095) * gaussian(yN, mouthLine + 0.011, 0.011);
                const lowerMound = gaussian(yN, lowerMid, lowerHalf) * lipSpan;
                const lowerPillows =
                  gaussian(absAz, lm.mouthHalfAz * 0.26, lm.mouthHalfAz * 0.24) *
                  gaussian(yN, lowerMid, lowerHalf * 0.92);
                const mouthPart = gaussian(yN, mouthLine, 0.0085) * lipSpan;
                const cornerDimple =
                  gaussian(absAz, lm.mouthHalfAz * 1.01, 0.068) *
                  gaussian(yN, evalMouthLineYN(lm.mouthHalfAz, lm), 0.026);
                const labiomental =
                  gaussian(yN, lm.mouthYN - lm.lowerLipH - 0.036, 0.034) *
                  gaussian(az, 0, 0.32);

                z +=
                  -0.0012 * philtrumDip +
                  0.0011 * philtrumCols +
                  (feminine ? 0.0064 : 0.005) * upperMound +
                  (feminine ? 0.001 : 0.0007) * vermilionRoll +
                  (feminine ? 0.0013 : 0.0009) * upperTubercle +
                  (feminine ? 0.006 : 0.0046) * lowerMound +
                  (feminine ? 0.0013 : 0.0009) * lowerPillows -
                  0.0024 * mouthPart -
                  0.0013 * cornerDimple -
                  0.0026 * labiomental;
                sw = Math.min(sw, 0.22);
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

  // 3-pass volume-preserving Taubin (λ/μ) surface relaxation for silky-smooth porcelain skin gradients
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
    for (let pass = 0; pass < 3; pass++) {
      runLaplacianStep(0.32);
      runLaplacianStep(-0.332);
    }
  }

  // Strictly CCW outward indexed triangles (+az × +y = +Z outward on front face!),
  // with quad diagonals mirrored symmetrically across the vertical centerline (i = Nu / 2)
  // so left/right facial normals and lighting are 100% mirror-symmetric (N.x === 0 at x = 0)!
  const halfNu = Nu >> 1;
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
        if (i < halfNu) {
          indices.push(a, b, c, a, c, d);
        } else {
          indices.push(a, b, d, b, c, d);
        }
      } else {
        indices.push(a, b, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.userData.gridNu = Nu;
  geo.userData.gridNv = Nv;

  finalizeHeadNormals(geo, Nu, Nv);
  return geo;
}

/**
 * Computes unit vertex normals for the head grid, unifies pole cap normals (zero degenerate seam
 * normals), stitches the back-of-skull UV seam, and applies a gentle 1-pass normal relaxation
 * on medium/high detail heads so directional moonlight & flashlights glide smoothly over sculpted features.
 */
function finalizeHeadNormals(geo: THREE.BufferGeometry, Nu: number, Nv: number): void {
  geo.computeVertexNormals();
  const cols = Nu + 1;
  const norm = geo.attributes.normal as THREE.BufferAttribute | undefined;
  if (!norm || norm.count < cols * (Nv + 1)) return;

  // 1. Unify bottom (j = 0) and top (j = Nv) pole normals across all columns i = 0..Nu
  for (const poleRow of [0, Nv] as const) {
    let px = 0;
    let py = 0;
    let pz = 0;
    for (let i = 0; i < Nu; i++) {
      const idx = poleRow * cols + i;
      px += norm.getX(idx);
      py += norm.getY(idx);
      pz += norm.getZ(idx);
    }
    const len = Math.hypot(px, py, pz) || 1;
    px /= len;
    py /= len;
    pz /= len;
    for (let i = 0; i <= Nu; i++) {
      norm.setXYZ(poleRow * cols + i, px, py, pz);
    }
  }

  // 2. Stitch smooth normals across the back-of-skull UV seam (i = 0 and i = Nu)
  const stitchSeam = () => {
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
  };
  stitchSeam();

  // 3. Gentle 1-pass normal relaxation on high/mid detail grids to remove single-row shading bands
  if (Nu > 14) {
    const src = new Float32Array(norm.array as Float32Array);
    const blend = 0.28;
    for (let j = 1; j < Nv; j++) {
      for (let i = 0; i < Nu; i++) {
        const idx = j * cols + i;
        const iL = i === 0 ? Nu - 1 : i - 1;
        const iR = i === Nu - 1 ? 0 : i + 1;
        const n0 = j * cols + iL;
        const n1 = j * cols + iR;
        const n2 = (j - 1) * cols + i;
        const n3 = (j + 1) * cols + i;
        const ax = (src[n0 * 3] + src[n1 * 3] + src[n2 * 3] + src[n3 * 3]) * 0.25;
        const ay = (src[n0 * 3 + 1] + src[n1 * 3 + 1] + src[n2 * 3 + 1] + src[n3 * 3 + 1]) * 0.25;
        const az = (src[n0 * 3 + 2] + src[n1 * 3 + 2] + src[n2 * 3 + 2] + src[n3 * 3 + 2]) * 0.25;
        let nx = src[idx * 3] * (1 - blend) + ax * blend;
        let ny = src[idx * 3 + 1] * (1 - blend) + ay * blend;
        let nz = src[idx * 3 + 2] * (1 - blend) + az * blend;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;
        norm.setXYZ(idx, nx, ny, nz);
      }
      const s0 = j * cols;
      norm.setXYZ(j * cols + Nu, norm.getX(s0), norm.getY(s0), norm.getZ(s0));
    }
  }

  norm.needsUpdate = true;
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

  const Nu = (baseHeadGeo.userData.gridNu as number | undefined) ?? 58;
  const Nv = (baseHeadGeo.userData.gridNv as number | undefined) ?? 50;
  finalizeHeadNormals(geo, Nu, Nv);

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
