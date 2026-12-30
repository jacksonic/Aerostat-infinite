import * as THREE from 'three';

/**
 * Shared non-primitive sculpted mannequin head, anatomical ear, and 1:1 UV-aligned
 * procedural porcelain face texture generator (albedo + roughness).
 *
 * Both the 3D vertex sculpting function and the 2D 512x512 face canvas painter share
 * the exact same `(az, el) -> (u, v)` landmark coordinate system so sculpted brows,
 * recessed eyelids, nostrils, cheekbones, and Cupid's-bow lips align millimeter-exact.
 */

export const PORCELAIN_SKIN_HEX = 0xd8bea7;
export const PORCELAIN_SKIN_CSS = '#d8bea7';

export const FACE_UV_EL_MIN = -1.18;
export const FACE_UV_EL_SPAN = 2.28;

export interface FaceLandmarks {
  eyeAz: number;
  eyeEl: number;
  eyeHalfAz: number;
  eyeHalfEl: number;
  browPeakAz: number;
  browBaseEl: number;
  browArchLift: number;
  noseTipEl: number;
  alarAz: number;
  alarEl: number;
  nostrilAz: number;
  nostrilEl: number;
  mouthEl: number;
  mouthHalfAz: number;
  upperLipHeight: number;
  lowerLipHeight: number;
  cheekAz: number;
  cheekEl: number;
  chinEl: number;
}

export function getFaceLandmarks(feminine: boolean): FaceLandmarks {
  return feminine
    ? {
        eyeAz: 0.34,
        eyeEl: 0.145,
        eyeHalfAz: 0.132,
        eyeHalfEl: 0.044,
        browPeakAz: 0.39,
        browBaseEl: 0.285,
        browArchLift: 0.056,
        noseTipEl: -0.095,
        alarAz: 0.128,
        alarEl: -0.125,
        nostrilAz: 0.076,
        nostrilEl: -0.162,
        mouthEl: -0.34,
        mouthHalfAz: 0.232,
        upperLipHeight: 0.048,
        lowerLipHeight: 0.056,
        cheekAz: 0.56,
        cheekEl: -0.05,
        chinEl: -0.635,
      }
    : {
        eyeAz: 0.335,
        eyeEl: 0.14,
        eyeHalfAz: 0.128,
        eyeHalfEl: 0.038,
        browPeakAz: 0.36,
        browBaseEl: 0.268,
        browArchLift: 0.032,
        noseTipEl: -0.105,
        alarAz: 0.144,
        alarEl: -0.132,
        nostrilAz: 0.086,
        nostrilEl: -0.172,
        mouthEl: -0.352,
        mouthHalfAz: 0.252,
        upperLipHeight: 0.04,
        lowerLipHeight: 0.048,
        cheekAz: 0.58,
        cheekEl: -0.06,
        chinEl: -0.65,
      };
}

export function faceAzElToUV(az: number, el: number): [number, number] {
  const u = Math.max(0.002, Math.min(0.998, 0.5 + az / (Math.PI * 2)));
  const v = Math.max(0.002, Math.min(0.998, (el - FACE_UV_EL_MIN) / FACE_UV_EL_SPAN));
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

/** Shared brow arch elevation as a function of |az|. */
function evalBrowEl(absAz: number, lm: FaceLandmarks): number {
  const arch = gaussian(absAz, lm.browPeakAz, 0.18) * lm.browArchLift;
  const tailDrop = smoothstep(lm.browPeakAz, lm.browPeakAz + 0.24, absAz) * 0.032;
  const innerDrop = gaussian(absAz, 0.1, 0.12) * 0.014;
  return lm.browBaseEl + arch - tailDrop - innerDrop;
}

/** Shared Cupid's-bow upper lip top edge elevation as a function of |az|. */
function evalUpperLipTopEl(absAz: number, lm: FaceLandmarks): number {
  const t = Math.min(1, absAz / lm.mouthHalfAz);
  const env = Math.pow(Math.max(0, 1 - t * t), 0.78);
  // Subtle Cupid's bow double peak at |az| ≈ 0.30 * mouthHalfAz with a gentle philtrum dip at center
  const bowDip = gaussian(absAz, 0, lm.mouthHalfAz * 0.18) * lm.upperLipHeight * 0.28;
  const bowPeak = gaussian(absAz, lm.mouthHalfAz * 0.28, lm.mouthHalfAz * 0.22) * lm.upperLipHeight * 0.22;
  return lm.mouthEl + lm.upperLipHeight * env + bowPeak - bowDip;
}

/** Shared lower lip bottom edge elevation as a function of |az|. */
function evalLowerLipBotEl(absAz: number, lm: FaceLandmarks): number {
  const t = Math.min(1, absAz / lm.mouthHalfAz);
  const env = Math.pow(Math.max(0, 1 - t * t), 0.72);
  return lm.mouthEl - lm.lowerLipHeight * env;
}

/**
 * Generates 512x512 albedo + roughness CanvasTextures for sculpted porcelain mannequin faces.
 * Aligned 1:1 with `createSculptedMannequinHeadGeo(feminine)` via `faceAzElToUV`.
 */
export function createMannequinFaceTextures(feminine: boolean): {
  map: THREE.CanvasTexture | null;
  roughnessMap: THREE.CanvasTexture | null;
} {
  if (typeof document === 'undefined') {
    return { map: null, roughnessMap: null };
  }

  const size = 512;
  const lm = getFaceLandmarks(feminine);

  const toXY = (az: number, el: number): [number, number] => {
    const [u, v] = faceAzElToUV(az, el);
    return [u * size, (1 - v) * size];
  };

  // --- 1. ALBEDO CANVAS ---
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;

  // Exact base satin bisque porcelain tone (matches mats.porcelainSkin seamlessly!)
  ctx.fillStyle = PORCELAIN_SKIN_CSS;
  ctx.fillRect(0, 0, size, size);

  // Subtle porcelain cheek warmth & gentle sculptural AO in hollows
  const drawRadial = (
    az: number,
    el: number,
    rxAz: number,
    ryEl: number,
    innerCss: string,
    outerCss: string
  ) => {
    const [cx, cy] = toXY(az, el);
    const rx = (rxAz / (Math.PI * 2)) * size;
    const ry = (ryEl / FACE_UV_EL_SPAN) * size;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / Math.max(0.5, rx));
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grad.addColorStop(0, innerCss);
    grad.addColorStop(1, outerCss);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // Soft bisque cheek blush on cheekbones
  for (const side of [-1, 1] as const) {
    drawRadial(
      side * lm.cheekAz,
      lm.cheekEl,
      0.24,
      0.13,
      feminine ? 'rgba(188, 108, 96, 0.20)' : 'rgba(176, 118, 98, 0.08)',
      'rgba(188, 108, 96, 0.0)'
    );
    // Subtle orbital socket shadow under brow
    drawRadial(
      side * lm.eyeAz,
      lm.eyeEl + 0.035,
      0.19,
      0.085,
      feminine ? 'rgba(116, 86, 74, 0.22)' : 'rgba(112, 84, 70, 0.18)',
      'rgba(116, 86, 74, 0.0)'
    );
    // Subtle sculpted nostril depth shadow
    drawRadial(
      side * lm.nostrilAz,
      lm.nostrilEl,
      0.052,
      0.028,
      'rgba(72, 46, 38, 0.56)',
      'rgba(72, 46, 38, 0.0)'
    );
    // Delicate alar crease shading beside nose wings
    drawRadial(
      side * (lm.alarAz + 0.025),
      lm.alarEl - 0.015,
      0.055,
      0.04,
      'rgba(112, 82, 68, 0.16)',
      'rgba(112, 82, 68, 0.0)'
    );
  }

  // Subtle highlight along nasal bridge & chin boss, gentle shadow beneath lower lip & under jaw
  drawRadial(0, 0.02, 0.06, 0.15, 'rgba(255, 242, 230, 0.13)', 'rgba(255, 242, 230, 0.0)');
  drawRadial(0, lm.chinEl, 0.12, 0.075, 'rgba(255, 242, 230, 0.10)', 'rgba(255, 242, 230, 0.0)');
  drawRadial(0, lm.mouthEl - lm.lowerLipHeight - 0.038, 0.14, 0.042, 'rgba(104, 74, 62, 0.20)', 'rgba(104, 74, 62, 0.0)');
  drawRadial(0, -0.84, 0.55, 0.11, 'rgba(92, 66, 54, 0.18)', 'rgba(92, 66, 54, 0.0)');
  // Subtle suprasternal hollow at base of neck
  drawRadial(0, -1.04, 0.2, 0.08, 'rgba(100, 72, 58, 0.18)', 'rgba(100, 72, 58, 0.0)');

  // --- 2. REALISTIC PAINTED-PORCELAIN EYES (almond sclera, shaded iris, pupil, catchlight, lashes) ---
  for (const side of [-1, 1] as const) {
    const cxAz = side * lm.eyeAz;
    const cyEl = lm.eyeEl;
    const [ex, ey] = toXY(cxAz, cyEl);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * size;
    const ry = (lm.eyeHalfEl / FACE_UV_EL_SPAN) * size;

    // Almond eye aperture path
    const traceEyePath = (padY = 0) => {
      const innerX = ex - side * rx;
      const outerX = ex + side * rx;
      const ryP = ry + padY;
      ctx.beginPath();
      ctx.moveTo(innerX, ey + ry * 0.15);
      ctx.bezierCurveTo(
        ex - side * rx * 0.35,
        ey - ryP * 1.15,
        ex + side * rx * 0.45,
        ey - ryP * 1.12,
        outerX,
        ey - ry * 0.05
      );
      ctx.bezierCurveTo(
        ex + side * rx * 0.42,
        ey + ryP * 0.96,
        ex - side * rx * 0.38,
        ey + ryP * 0.96,
        innerX,
        ey + ry * 0.15
      );
      ctx.closePath();
    };

    // Clip to almond eye opening for sclera + iris + pupil + upper-lid shadow
    ctx.save();
    traceEyePath(0);
    ctx.clip();

    // Warm ivory sclera (subtle shading toward corners so eyes never look flat white)
    const scleraGrad = ctx.createRadialGradient(ex, ey, rx * 0.15, ex, ey, rx * 1.15);
    scleraGrad.addColorStop(0, '#eee8df');
    scleraGrad.addColorStop(0.75, '#dfd4c6');
    scleraGrad.addColorStop(1, '#baa697');
    ctx.fillStyle = scleraGrad;
    ctx.fillRect(ex - rx * 1.2, ey - ry * 1.4, rx * 2.4, ry * 2.8);

    // Iris + limbal ring + pupil
    const irisR = ry * 0.96;
    const irisY = ey - ry * 0.04;
    const irisGrad = ctx.createRadialGradient(ex, irisY, irisR * 0.25, ex, irisY, irisR);
    if (feminine) {
      irisGrad.addColorStop(0, '#4d6673');
      irisGrad.addColorStop(0.62, '#354b58');
      irisGrad.addColorStop(0.86, '#1f2d36');
      irisGrad.addColorStop(1, '#14191e');
    } else {
      irisGrad.addColorStop(0, '#5a5247');
      irisGrad.addColorStop(0.62, '#3f3830');
      irisGrad.addColorStop(0.86, '#231f1b');
      irisGrad.addColorStop(1, '#151210');
    }
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR, 0, Math.PI * 2);
    ctx.fill();

    // Crisp pupil
    ctx.fillStyle = '#0d0d10';
    ctx.beginPath();
    ctx.arc(ex, irisY, irisR * 0.44, 0, Math.PI * 2);
    ctx.fill();

    // Soft upper-eyelid shadow falling across top of sclera & iris
    const lidShadow = ctx.createLinearGradient(ex, ey - ry * 1.1, ex, ey + ry * 0.25);
    lidShadow.addColorStop(0, 'rgba(18, 12, 10, 0.55)');
    lidShadow.addColorStop(0.55, 'rgba(18, 12, 10, 0.14)');
    lidShadow.addColorStop(1, 'rgba(18, 12, 10, 0.0)');
    ctx.fillStyle = lidShadow;
    ctx.fillRect(ex - rx * 1.2, ey - ry * 1.3, rx * 2.4, ry * 1.6);

    // Subtle glossy porcelain catchlight glints on iris
    ctx.fillStyle = 'rgba(255, 250, 240, 0.82)';
    ctx.beginPath();
    ctx.arc(ex + irisR * 0.28, irisY - irisR * 0.26, irisR * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 250, 240, 0.35)';
    ctx.beginPath();
    ctx.arc(ex - irisR * 0.25, irisY + irisR * 0.24, irisR * 0.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Delicate supratarsal upper eyelid crease line
    ctx.strokeStyle = feminine ? 'rgba(96, 66, 56, 0.44)' : 'rgba(96, 68, 56, 0.36)';
    ctx.lineWidth = feminine ? 1.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.82, ey - ry * 0.92);
    ctx.quadraticCurveTo(ex + side * rx * 0.08, ey - ry * 1.72, ex + side * rx * 1.05, ey - ry * 0.62);
    ctx.stroke();

    // Curved upper lash line + fine 1930s fanned outer lashes
    ctx.strokeStyle = '#1b1412';
    ctx.lineWidth = feminine ? 2.4 : 1.7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.95, ey + ry * 0.12);
    ctx.bezierCurveTo(
      ex - side * rx * 0.35,
      ey - ry * 1.15,
      ex + side * rx * 0.48,
      ey - ry * 1.14,
      ex + side * rx * (feminine ? 1.12 : 1.0),
      ey - ry * (feminine ? 0.14 : 0.04)
    );
    ctx.stroke();

    if (feminine) {
      ctx.lineWidth = 1.05;
      for (let li = 0; li < 6; li++) {
        const lt = 0.25 + (li / 5) * 0.72;
        const lx = ex + side * rx * (-0.3 + lt * 1.28);
        const ly = ey - ry * (0.95 * Math.sin(lt * Math.PI * 0.82));
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx + side * (2.2 + li * 0.55), ly - (2.6 + li * 0.28));
        ctx.stroke();
      }
    }

    // Soft delicate lower lash rim
    ctx.strokeStyle = 'rgba(54, 38, 32, 0.36)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(ex - side * rx * 0.85, ey + ry * 0.2);
    ctx.quadraticCurveTo(ex, ey + ry * 0.96, ex + side * rx * 0.92, ey + ry * 0.08);
    ctx.stroke();

    // Feathered arched eyebrows matching evalBrowEl(absAz, lm)
    const browSteps = 22;
    ctx.strokeStyle = feminine ? 'rgba(42, 29, 24, 0.84)' : 'rgba(46, 33, 27, 0.78)';
    for (let bi = 0; bi < browSteps; bi++) {
      const bt = bi / (browSteps - 1);
      const absAz = 0.165 + bt * 0.37;
      const bEl = evalBrowEl(absAz, lm);
      const [bx, by] = toXY(side * absAz, bEl);
      const taper = Math.sin(bt * Math.PI);
      const thick = (feminine ? 2.1 : 3.7) * (0.35 + 0.65 * taper);
      ctx.lineWidth = Math.max(0.8, thick * 0.55);
      ctx.beginPath();
      ctx.moveTo(bx - side * 1.4, by + thick * 0.35);
      ctx.lineTo(bx + side * 2.2, by - thick * 0.35);
      ctx.stroke();
    }
  }

  // --- 3. SCULPTED CUPID'S-BOW LIPS (1:1 aligned with evalUpperLipTopEl / evalLowerLipBotEl) ---
  const lipSamples = 24;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= lipSamples; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz, lm.mouthHalfAz, i / lipSamples);
    const [lx, ly] = toXY(az, evalUpperLipTopEl(Math.abs(az), lm));
    if (i === 0) ctx.moveTo(lx, ly);
    else ctx.lineTo(lx, ly);
  }
  for (let i = lipSamples; i >= 0; i--) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz, lm.mouthHalfAz, i / lipSamples);
    const [lx, ly] = toXY(az, evalLowerLipBotEl(Math.abs(az), lm));
    ctx.lineTo(lx, ly);
  }
  ctx.closePath();

  const [mx, my] = toXY(0, lm.mouthEl);
  const lipRad = (lm.mouthHalfAz / (Math.PI * 2)) * size;
  const lipGrad = ctx.createRadialGradient(mx, my + 2, lipRad * 0.1, mx, my, lipRad * 1.15);
  if (feminine) {
    lipGrad.addColorStop(0, 'rgba(174, 78, 82, 0.90)');
    lipGrad.addColorStop(0.62, 'rgba(148, 58, 63, 0.86)');
    lipGrad.addColorStop(1, 'rgba(128, 52, 56, 0.55)');
  } else {
    lipGrad.addColorStop(0, 'rgba(176, 124, 108, 0.44)');
    lipGrad.addColorStop(0.68, 'rgba(164, 114, 98, 0.34)');
    lipGrad.addColorStop(1, 'rgba(164, 114, 98, 0.08)');
  }
  ctx.fillStyle = lipGrad;
  ctx.fill();

  // Subtle satin highlight on central lower lip cushion
  drawRadial(
    0,
    lm.mouthEl - lm.lowerLipHeight * 0.46,
    0.085,
    0.022,
    feminine ? 'rgba(255, 224, 220, 0.28)' : 'rgba(255, 232, 220, 0.12)',
    'rgba(255, 224, 220, 0.0)'
  );

  // Soft mouth parting line & subtle corner dimples
  ctx.strokeStyle = feminine ? 'rgba(84, 28, 32, 0.72)' : 'rgba(108, 72, 62, 0.52)';
  ctx.lineWidth = feminine ? 1.5 : 1.3;
  ctx.beginPath();
  for (let i = 0; i <= 16; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz * 0.96, lm.mouthHalfAz * 0.96, i / 16);
    const wave = Math.cos((az / lm.mouthHalfAz) * Math.PI) * 0.0045;
    const [lx, ly] = toXY(az, lm.mouthEl - 0.002 + wave);
    if (i === 0) ctx.moveTo(lx, ly);
    else ctx.lineTo(lx, ly);
  }
  ctx.stroke();
  ctx.restore();

  // --- 4. MATCHING ROUGHNESS MAP (glossy eyes, satin lips, soft bisque porcelain skin) ---
  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#747474'; // ~0.45 satin bisque porcelain
  rCtx.fillRect(0, 0, size, size);

  // Glossy eyeballs
  for (const side of [-1, 1] as const) {
    const [ex, ey] = toXY(side * lm.eyeAz, lm.eyeEl);
    const rx = (lm.eyeHalfAz / (Math.PI * 2)) * size;
    const ry = (lm.eyeHalfEl / FACE_UV_EL_SPAN) * size;
    rCtx.fillStyle = '#181818';
    rCtx.beginPath();
    rCtx.ellipse(ex, ey, rx * 0.92, ry * 0.95, 0, 0, Math.PI * 2);
    rCtx.fill();

    // Matte eyebrows
    rCtx.strokeStyle = '#bcbcbc';
    rCtx.lineWidth = feminine ? 3 : 5;
    rCtx.beginPath();
    for (let i = 0; i <= 10; i++) {
      const absAz = 0.165 + (i / 10) * 0.37;
      const [bx, by] = toXY(side * absAz, evalBrowEl(absAz, lm));
      if (i === 0) rCtx.moveTo(bx, by);
      else rCtx.lineTo(bx, by);
    }
    rCtx.stroke();
  }

  // Satin-sheen lips
  rCtx.fillStyle = feminine ? '#404040' : '#646464';
  rCtx.beginPath();
  for (let i = 0; i <= lipSamples; i++) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz, lm.mouthHalfAz, i / lipSamples);
    const [lx, ly] = toXY(az, evalUpperLipTopEl(Math.abs(az), lm));
    if (i === 0) rCtx.moveTo(lx, ly);
    else rCtx.lineTo(lx, ly);
  }
  for (let i = lipSamples; i >= 0; i--) {
    const az = THREE.MathUtils.lerp(-lm.mouthHalfAz, lm.mouthHalfAz, i / lipSamples);
    const [lx, ly] = toXY(az, evalLowerLipBotEl(Math.abs(az), lm));
    rCtx.lineTo(lx, ly);
  }
  rCtx.closePath();
  rCtx.fill();

  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;

  return { map, roughnessMap };
}

/**
 * Non-primitive sculpted continuous Head + Face + Jaw + Anatomical Neck/Collarbone mesh.
 *
 * Uses a concentrated non-uniform `(Nu = 40, Nv = 36)` parametric topology (highest vertex density
 * on the eyelids, nose/nostrils, philtrum, Cupid's-bow lips, and jawline), multi-feature anatomical
 * sculpting in shared `(az, el)` space, and volume-preserving Taubin (λ/μ) surface relaxation.
 *
 * Origin `(0, 0, 0)` is the head-neck articulation center (skull center at `y = 0.095`, neck base at `y = -0.065`).
 */
export function createSculptedMannequinHeadGeo(feminine: boolean): THREE.BufferGeometry {
  const lm = getFaceLandmarks(feminine);
  const Nu = 40;
  const Nv = 36;
  const neckRows = 6; // rows 0..5 form the seamless anatomical neck & clavicle collar base

  const rxBase = feminine ? 0.0815 : 0.0885;
  const ryBase = feminine ? 0.112 : 0.118;
  const rzBase = feminine ? 0.0965 : 0.1035;
  const headCenterY = feminine ? 0.094 : 0.102;

  // Non-uniform azimuth spacing concentrating vertices on the front face (az = 0)
  const azTable: number[] = [];
  for (let i = 0; i <= Nu; i++) {
    const s = (i / Nu) * 2 - 1; // [-1, +1]
    azTable.push(Math.PI * (0.56 * s + 0.44 * s * s * s));
  }

  // Non-uniform elevation spacing for rows neckRows..Nv concentrating vertices on eyes/nose/lips
  const headRows = Nv - neckRows;
  const elTable: number[] = [];
  for (let j = 0; j <= Nv; j++) {
    if (j < neckRows) {
      const nt = j / neckRows; // 0 = collarbone base, 1 = under-chin throat join
      elTable.push(THREE.MathUtils.lerp(-1.16, -0.84, nt));
    } else {
      const ht = (j - neckRows) / headRows; // 0..1 from under-chin to crown
      // Concentrate around ht ≈ 0.3..0.68 (lips -> eyes -> brow) via gentle smooth warp
      const s = ht * 2 - 1; // [-1, +1]
      const warped = 0.5 + 0.5 * (0.64 * s + 0.36 * s * s * s);
      elTable.push(THREE.MathUtils.lerp(-0.84, 1.0, warped));
    }
  }

  const cols = Nu + 1;
  const rows = Nv + 1;
  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const smoothWeight = new Float32Array(vertCount);

  for (let j = 0; j <= Nv; j++) {
    const el = elTable[j];
    for (let i = 0; i <= Nu; i++) {
      const az = azTable[i];
      const idx = j * cols + i;
      const sinAz = Math.sin(az); // +X = left, -X = right
      const cosAz = Math.cos(az); // +Z = front face, -Z = back of skull
      const absAz = Math.abs(az);

      let x: number;
      let y: number;
      let z: number;
      let sw = 0.7;

      if (j < neckRows) {
        // Seamless sculpted anatomical neck & clavicle/trapezius flare
        const nt = j / neckRows; // 0 = collar base, 1 = throat join
        const neckScale = feminine ? 1.0 : 1.18;
        const baseFlare = Math.pow(1 - nt, 1.65);
        let rNeckX = (0.0465 + 0.036 * baseFlare) * neckScale;
        let rNeckZ = (0.0485 + 0.024 * baseFlare) * neckScale;

        // Subtle sternocleidomastoid tendons angling from behind ears toward suprasternal notch
        const scmAz = THREE.MathUtils.lerp(0.24, 0.95, nt);
        const scm = gaussian(absAz, scmAz, 0.22) * (1 - 0.35 * nt);
        rNeckZ += 0.0038 * scm;
        rNeckX += 0.002 * scm;

        // Subtle suprasternal notch hollow between collarbones at front base
        const notch = gaussian(az, 0, 0.28) * Math.pow(1 - nt, 1.4);
        rNeckZ -= 0.0065 * notch;

        // Gentle trapezius flare at back-sides of lower neck
        const trap = gaussian(absAz, 1.95, 0.45) * baseFlare;
        rNeckX += 0.009 * trap;

        x = sinAz * rNeckX;
        z = cosAz * rNeckZ - 0.011 * (1 - nt * 0.45);
        y = headCenterY + THREE.MathUtils.lerp(-0.155, -0.095, nt);
        sw = j === 0 ? 0.0 : 0.65;
      } else if (j === Nv) {
        // Closed crown pole
        x = 0;
        y = headCenterY + ryBase * 1.005;
        z = -0.004;
        sw = 0.0;
      } else {
        // Sculpted anatomical cranium & face
        const phi = el * (Math.PI * 0.5); // -0.42*PI .. +0.5*PI
        const cosPhi = Math.cos(phi);
        const sinPhi = Math.sin(phi);

        const ux = sinAz * cosPhi;
        const uy = sinPhi;
        const uz = cosAz * cosPhi;

        x = ux * rxBase;
        y = headCenterY + uy * ryBase;
        z = uz * rzBase;

        // 1. Sub-chin neck blend & jaw/chin taper
        if (el < 0.08) {
          const jawT = smoothstep(0.08, -0.84, el);
          const frontBias = smoothstep(-0.3, 0.5, cosAz);
          const taper = feminine ? 0.38 : 0.25;
          x *= 1.0 - taper * jawT * (0.42 + 0.58 * frontBias);

          // Submental shelf tucking cleanly underneath chin into throat
          if (el < -0.68) {
            const subT = smoothstep(-0.68, -0.84, el);
            const neckScale = feminine ? 1.0 : 1.18;
            const targetX = sinAz * 0.047 * neckScale;
            const targetZ = cosAz * 0.049 * neckScale - 0.007;
            x = THREE.MathUtils.lerp(x, targetX, subT);
            z = THREE.MathUtils.lerp(z, targetZ, subT);
            y = THREE.MathUtils.lerp(y, headCenterY - 0.095, subT * 0.6);
          }

          // Masculine mandibular jaw angle
          if (!feminine) {
            const gonial =
              gaussian(el, -0.38, 0.2) *
              gaussian(absAz, 0.94, 0.26) *
              smoothstep(-0.2, 0.35, cosAz);
            x += Math.sign(az) * 0.0058 * gonial;
          }

          // Sculpted chin boss & slight vertical refinement
          const chin =
            gaussian(el, lm.chinEl, 0.14) *
            gaussian(az, 0, feminine ? 0.24 : 0.3) *
            smoothstep(0.4, 0.9, cosAz);
          z += (feminine ? 0.0115 : 0.0155) * chin;
          y -= (feminine ? 0.004 : 0.005) * chin;
        }

        // 2. Occipital cranium fullness & nape taper (back of skull)
        if (cosAz < 0) {
          const occ = gaussian(el, 0.15, 0.42) * smoothstep(0, -0.7, cosAz);
          z -= 0.009 * occ;
          const nape = smoothstep(-0.28, -0.8, el) * smoothstep(-0.08, -0.6, cosAz);
          z += 0.017 * nape;
        }

        // 3. Detailed facial sculpting (+Z front hemisphere)
        if (cosAz > 0.05) {
          const frontMask = smoothstep(0.05, 0.45, cosAz);

          // Temple plane flattening
          const temple =
            gaussian(el, 0.25, 0.22) * gaussian(absAz, 0.88, 0.22) * frontMask;
          x -= Math.sign(az) * 0.0045 * temple;

          // Forehead frontal bosses & gentle slope
          const forehead = smoothstep(0.32, 0.82, el) * smoothstep(0.35, 0.9, cosAz);
          z -= (feminine ? 0.003 : 0.0055) * forehead;

          // Sweeping supraorbital brow ridge + glabella dip
          const browCenterEl = evalBrowEl(absAz, lm);
          const browMask = smoothstep(0.65, 0.45, absAz) * smoothstep(0.45, 0.85, cosAz);
          const browRidge = gaussian(el, browCenterEl, 0.072) * browMask;
          const glabellaDip = gaussian(az, 0, 0.11) * gaussian(el, lm.browBaseEl - 0.015, 0.075);
          z += (feminine ? 0.0048 : 0.0085) * browRidge - 0.0032 * glabellaDip;

          // Recessed orbital sockets + real 3D convex eyeball + sculpted upper & lower eyelids!
          const dEyeAz = absAz - lm.eyeAz;
          const dEyeEl = el - lm.eyeEl;
          const orbitDist = Math.hypot(dEyeAz / 0.195, dEyeEl / 0.115);
          const orbitHollow = Math.exp(-orbitDist * orbitDist * 1.35) * smoothstep(0.45, 0.85, cosAz);
          z -= 0.0108 * orbitHollow;

          // Convex sculpted eyeball surface inside orbital socket
          const ballDist = Math.hypot(dEyeAz / (lm.eyeHalfAz * 1.02), dEyeEl / (lm.eyeHalfEl * 1.35));
          if (ballDist < 1.35) {
            const ballBulge = Math.max(0, 1 - ballDist * ballDist) * 0.0072;
            z += ballBulge;
            sw = Math.min(sw, 0.18); // keep eyelids crisp!
          }

          // Sculpted upper & lower eyelid rims framing the eye opening + supratarsal crease
          if (Math.abs(dEyeAz) < lm.eyeHalfAz * 1.25 && Math.abs(dEyeEl) < 0.13) {
            const eyeCos = Math.cos(Math.min(Math.PI * 0.5, (Math.abs(dEyeAz) / (lm.eyeHalfAz * 1.15)) * (Math.PI * 0.5)));
            const upperRimEl = lm.eyeEl + lm.eyeHalfEl * (0.95 * eyeCos + 0.08);
            const lowerRimEl = lm.eyeEl - lm.eyeHalfEl * (0.88 * eyeCos + 0.06);
            const creaseEl = upperRimEl + 0.036;

            const upperLid = gaussian(el, upperRimEl, 0.022) * eyeCos;
            const crease = gaussian(el, creaseEl, 0.018) * eyeCos;
            const lowerLid = gaussian(el, lowerRimEl, 0.02) * eyeCos;
            const tearTrough = gaussian(el, lowerRimEl - 0.042, 0.028) * eyeCos;

            z += 0.0044 * upperLid - 0.0028 * crease + 0.0028 * lowerLid - 0.0022 * tearTrough;
            sw = Math.min(sw, 0.15);
          }

          // High sculpted zygomatic cheekbones & subtle mannequin buccal hollow
          const cheek =
            gaussian(el, lm.cheekEl, 0.14) *
            gaussian(absAz, lm.cheekAz, 0.21) *
            smoothstep(0.25, 0.72, cosAz);
          const buccal =
            gaussian(el, -0.27, 0.12) *
            gaussian(absAz, 0.54, 0.18) *
            smoothstep(0.25, 0.75, cosAz);
          z += (feminine ? 0.0076 : 0.0066) * cheek - (feminine ? 0.0032 : 0.0024) * buccal;
          x += Math.sign(az) * 0.0045 * cheek;

          // Sculpted Nose: dorsum bridge, tip, alar wings, recessed nostrils & columella
          if (absAz < 0.34 && el > -0.26 && el < 0.3) {
            const bridgeSpan =
              smoothstep(0.25, 0.14, el) * smoothstep(-0.175, -0.08, el);
            const bridgeWidth = THREE.MathUtils.lerp(0.088, 0.062, smoothstep(-0.1, 0.18, el));
            const bridgeProfile = gaussian(az, 0, bridgeWidth);
            const bridgeHeight =
              (feminine ? 0.0145 : 0.0175) *
              THREE.MathUtils.lerp(1.12, 0.48, smoothstep(-0.09, 0.22, el));
            const noseTip =
              gaussian(el, lm.noseTipEl, 0.056) * gaussian(az, 0, 0.082);
            const alarWing =
              gaussian(el, lm.alarEl, 0.042) * gaussian(absAz, lm.alarAz, 0.052);
            const alarCrease =
              gaussian(el, lm.alarEl - 0.008, 0.04) * gaussian(absAz, lm.alarAz + 0.055, 0.032);
            const nostril =
              gaussian(el, lm.nostrilEl, 0.026) * gaussian(absAz, lm.nostrilAz, 0.036);
            const columella =
              gaussian(el, lm.nostrilEl + 0.008, 0.035) * gaussian(az, 0, 0.034);

            z +=
              bridgeHeight * bridgeSpan * bridgeProfile +
              (feminine ? 0.0125 : 0.0145) * noseTip +
              (feminine ? 0.0068 : 0.0082) * alarWing -
              0.0024 * alarCrease -
              0.0046 * nostril +
              0.0034 * columella;
            y -= 0.0028 * noseTip;
            sw = Math.min(sw, 0.16);
          }

          // Sculpted Philtrum, Cupid's-Bow Upper Lip, Mouth Parting Line & Lower Lip Cushion
          if (absAz < lm.mouthHalfAz * 1.45 && el > -0.58 && el < -0.15) {
            const philtrumDip =
              gaussian(az, 0, 0.038) *
              smoothstep(-0.17, -0.21, el) *
              smoothstep(-0.3, -0.25, el);
            const philtrumCols =
              gaussian(absAz, 0.058, 0.03) *
              smoothstep(-0.18, -0.22, el) *
              smoothstep(-0.31, -0.26, el);

            const upperTop = evalUpperLipTopEl(absAz, lm);
            const lowerBot = evalLowerLipBotEl(absAz, lm);
            const lipSpan = smoothstep(lm.mouthHalfAz * 1.08, lm.mouthHalfAz * 0.72, absAz);

            const upperMid = (upperTop + lm.mouthEl) * 0.5;
            const upperHalf = Math.max(0.014, (upperTop - lm.mouthEl) * 0.52);
            const lowerMid = (lm.mouthEl + lowerBot) * 0.5;
            const lowerHalf = Math.max(0.016, (lm.mouthEl - lowerBot) * 0.52);

            const upperMound = gaussian(el, upperMid, upperHalf) * lipSpan;
            const lowerMound = gaussian(el, lowerMid, lowerHalf) * lipSpan;
            const mouthPart = gaussian(el, lm.mouthEl - 0.002, 0.015) * lipSpan;
            const cornerDimple =
              gaussian(absAz, lm.mouthHalfAz * 1.02, 0.055) * gaussian(el, lm.mouthEl, 0.045);
            const labiomental =
              gaussian(el, lm.mouthEl - lm.lowerLipHeight - 0.068, 0.055) *
              gaussian(az, 0, 0.24);

            z +=
              -0.0022 * philtrumDip +
              0.0018 * philtrumCols +
              (feminine ? 0.0094 : 0.0076) * upperMound +
              (feminine ? 0.0092 : 0.0078) * lowerMound -
              0.0052 * mouthPart -
              0.0032 * cornerDimple -
              0.0054 * labiomental;
            sw = Math.min(sw, 0.14);
          }
        }
      }

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      smoothWeight[idx] = sw;

      const [u, v] = faceAzElToUV(az, el);
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  // Volume-preserving Taubin (λ/μ) surface relaxation (2 passes) for buttery organic skin contours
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
      // Keep back-seam column i=Nu bit-identical to i=0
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

  // Build strictly CCW outward indexed triangles
  // As i increases (az goes -PI -> +PI), tangent dP/di points in +theta (right-to-left across front face: -X -> +X).
  // As j increases (el goes bottom -> top), tangent dP/dj points in +Y.
  // Cross(dP/di, dP/dj) = (+X) × (+Y) = +Z (OUTWARD on front face!).
  // Therefore triangle (a = (i,j), b = (i+1,j), c = (i+1,j+1)) is strictly CCW outward!
  const indices: number[] = [];
  for (let j = 0; j < Nv; j++) {
    for (let i = 0; i < Nu; i++) {
      const a = j * cols + i;
      const b = j * cols + (i + 1);
      const c = (j + 1) * cols + (i + 1);
      const d = (j + 1) * cols + i;
      if (j < Nv - 1) {
        indices.push(a, b, c, a, c, d);
      } else {
        // Crown cap fan (single triangle per wedge)
        indices.push(a, b, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Stitch smooth normals across the back-of-skull UV seam (i = 0 and i = Nu)
  const norm = geo.attributes.normal;
  for (let j = 0; j < Nv; j++) {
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
 * Non-primitive sculpted anatomical ear (raised helix rim, antihelix fold, recessed concha bowl,
 * tragus, and rounded earlobe) with strictly CCW outward winding for both left (+1) and right (-1) sides.
 */
export function createSculptedEarGeo(side: 1 | -1): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 14, 12);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i); // radial out from skull = side * ux
    const uy = pos.getY(i); // vertical [-1, +1]
    const uz = pos.getZ(i); // front (+Z) to back (-Z)

    const out = ux * side; // +1 on lateral outer face of ear, -1 on medial inner face
    let x = ux * 0.0085;
    let y = uy * 0.029;
    let z = uz * 0.0175;

    // Anatomical C-curve: upper helix wider posteriorly, lower lobe softly tapered & rounded
    const upperFlare = smoothstep(-0.2, 0.85, uy);
    z -= 0.004 * upperFlare;
    if (uy < -0.25) {
      const lobeT = smoothstep(-0.25, -0.95, uy);
      z *= 1.0 - 0.28 * lobeT;
      x += side * 0.0018 * lobeT;
    }

    // Sculpt outer lateral ear anatomy (helix rim, concha depression, tragus)
    if (out > 0.1) {
      const rEdge = Math.hypot(uy * 0.92, uz * 1.15);
      // Raised curved outer helix rim
      const helix = gaussian(rEdge, 0.86, 0.22) * smoothstep(-0.45, 0.15, uy - uz * 0.3);
      // Recessed central concha hollow
      const concha = gaussian(rEdge, 0.25, 0.38) * smoothstep(-0.55, 0.45, uy);
      // Small anterior tragus nub
      const tragus = gaussian(uz, 0.58, 0.25) * gaussian(uy, -0.1, 0.26);

      x += side * (0.0048 * helix - 0.0052 * concha + 0.0038 * tragus);
    }

    // Flare ear slightly away from skull toward back edge
    x += side * smoothstep(0.4, -0.8, uz) * 0.0055;

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}
