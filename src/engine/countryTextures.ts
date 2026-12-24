import * as THREE from 'three';

export interface TexturedPair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export interface CountryTextureSet {
  dirtRoad: TexturedPair;
  gravelPath: TexturedPair;
  houseSiding: TexturedPair;
  barnSiding: TexturedPair;
  roofShingle: TexturedPair;
  grassTurf: TexturedPair;
  plowedSoil: TexturedPair;
  wheatCrop: TexturedPair;
  cornCrop: TexturedPair;
  hayStraw: TexturedPair;
  pumpkinSkin: TexturedPair;
  treeBark: TexturedPair;
  treeFoliage: TexturedPair;
  fieldStone: TexturedPair;
  stainedGlass: TexturedPair;
  churchWoodFloor: TexturedPair;
  churchPlaster: TexturedPair;
  beachSand: TexturedPair;
  coastalRock: TexturedPair;
  dunePlant: TexturedPair;
  scrubGrass: TexturedPair;
  rockyDirt: TexturedPair;
  dispose: () => void;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function toColorTex(
  canvas: HTMLCanvasElement,
  maxAniso: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function toBumpTex(
  canvas: HTMLCanvasElement,
  maxAniso: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Draws a tile-wrapped rectangle across periodic canvas bounds [0..w, 0..h]
 * so every procedural pattern tiles seamlessly with zero visible seams.
 */
function fillWrappedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rw: number,
  rh: number,
  cw: number,
  ch: number
) {
  for (const ox of [-cw, 0, cw]) {
    const px = x + ox;
    if (px + rw < 0 || px > cw) continue;
    for (const oy of [-ch, 0, ch]) {
      const py = y + oy;
      if (py + rh < 0 || py > ch) continue;
      ctx.fillRect(px, py, rw, rh);
    }
  }
}

function fillWrappedEllipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  cw: number,
  ch: number
) {
  const bound = Math.max(rx, ry) + 2;
  for (const ox of [-cw, 0, cw]) {
    const px = cx + ox;
    if (px + bound < 0 || px - bound > cw) continue;
    for (const oy of [-ch, 0, ch]) {
      const py = cy + oy;
      if (py + bound < 0 || py - bound > ch) continue;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * Generates shared procedural color + bump textures for country & midtown roads,
 * clapboard house siding, barn boards, roof shingles, meadow/lawn grass, plowed
 * soil, wheat & corn crops, hay bales, pumpkins, tree bark, foliage canopies,
 * and dry-stacked fieldstone walls.
 */
export function createCountryTextures(maxAniso: number): CountryTextureSet {
  const allTexs: THREE.CanvasTexture[] = [];
  const regPair = (
    cCanvas: HTMLCanvasElement,
    bCanvas: HTMLCanvasElement,
    rx = 1,
    ry = 1
  ): TexturedPair => {
    const map = toColorTex(cCanvas, maxAniso, rx, ry);
    const bumpMap = toBumpTex(bCanvas, maxAniso, rx, ry);
    allTexs.push(map, bumpMap);
    return { map, bumpMap };
  };

  // 1. Country Packed Dirt Road (warm earthy clay/loam, subtle dusty ruts, pebbles & dry grass flecks)
  const buildDirtRoad = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(1041);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#9b8362';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#808080';
    btx.fillRect(0, 0, S, S);

    // Broad mottled earth patches (damp clay vs sun-baked dusty silt)
    for (let i = 0; i < 95; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 24 + rng() * 56;
      const light = rng() > 0.48;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, light ? 'rgba(182,158,120,0.28)' : 'rgba(98,76,52,0.28)');
      g.addColorStop(1, 'rgba(155,131,98,0)');
      ctx.fillStyle = g;
      fillWrappedRect(ctx, x - r, y - r, r * 2, r * 2, S, S);

      const bg = btx.createRadialGradient(x, y, 2, x, y, r);
      bg.addColorStop(0, light ? 'rgba(155,155,155,0.25)' : 'rgba(95,95,95,0.25)');
      bg.addColorStop(1, 'rgba(128,128,128,0)');
      btx.fillStyle = bg;
      fillWrappedRect(btx, x - r, y - r, r * 2, r * 2, S, S);
    }

    // Subtle wagon/car wheel track streaks & compacted dust bands
    for (let i = 0; i < 48; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const w = 4 + rng() * 14;
      const h = 40 + rng() * 120;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(116,94,68,0.16)' : 'rgba(196,174,136,0.14)';
      fillWrappedRect(ctx, x, y, w, h, S, S);
      btx.fillStyle = rng() > 0.5 ? 'rgba(102,102,102,0.18)' : 'rgba(154,154,154,0.15)';
      fillWrappedRect(btx, x, y, w, h, S, S);
    }

    // Fine grit, gravel pebbles & occasional dry grass wisps
    for (let i = 0; i < 2400; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const sz = 1.2 + rng() * 3.4;
      const pick = rng();
      if (pick < 0.34) ctx.fillStyle = 'rgba(72,56,40,0.42)';
      else if (pick < 0.68) ctx.fillStyle = 'rgba(204,186,154,0.40)';
      else if (pick < 0.90) ctx.fillStyle = 'rgba(136,124,104,0.38)';
      else ctx.fillStyle = 'rgba(128,136,78,0.35)'; // dry grass fleck
      ctx.fillRect(x, y, sz, sz * (0.7 + rng() * 0.6));
      btx.fillStyle = pick < 0.5 ? 'rgba(210,210,210,0.48)' : 'rgba(46,46,46,0.42)';
      btx.fillRect(x, y, sz, sz);
    }
    return regPair(cc, bc, 3, 3);
  };

  // 2. Country Village Gravel Road & Park Paths (crushed limestone aggregate & warm sandy binder)
  const buildGravelPath = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(2083);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#bfb096';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#7c7c7c';
    btx.fillRect(0, 0, S, S);

    for (let i = 0; i < 70; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 20 + rng() * 52;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, rng() > 0.5 ? 'rgba(218,208,186,0.28)' : 'rgba(148,134,110,0.24)');
      g.addColorStop(1, 'rgba(191,176,150,0)');
      ctx.fillStyle = g;
      fillWrappedRect(ctx, x - r, y - r, r * 2, r * 2, S, S);
    }

    // Crisp crushed gravel pebbles
    for (let i = 0; i < 3200; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 1.4 + rng() * 3.0;
      const ry = 1.1 + rng() * 2.4;
      const shade = rng();
      if (shade < 0.28) ctx.fillStyle = 'rgba(232,226,214,0.58)';
      else if (shade < 0.58) ctx.fillStyle = 'rgba(162,152,136,0.55)';
      else if (shade < 0.85) ctx.fillStyle = 'rgba(118,108,92,0.52)';
      else ctx.fillStyle = 'rgba(202,188,162,0.50)';
      ctx.fillRect(x, y, rx, ry);
      btx.fillStyle = shade < 0.5 ? 'rgba(222,222,222,0.58)' : 'rgba(54,54,54,0.50)';
      btx.fillRect(x, y, rx, ry);
    }
    return regPair(cc, bc, 3, 3);
  };

  // 3. Painted Wooden Horizontal Clapboard Siding (neutral bright so material.color tints cleanly!)
  //    16 clapboard courses per 4m UV tile -> authentic 25cm (10-inch) overlapping wood clapboards
  const buildHouseSiding = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(3119);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    const planks = 16;
    const plankH = S / planks;

    for (let p = 0; p < planks; p++) {
      const y0 = p * plankH;
      // Subtle per-board paint tone variation
      const base = 236 + Math.floor((rng() - 0.5) * 16);
      // Beveled clapboard shading: sunlit upper face fading gently to deeper shadow at lower lap edge
      const grad = ctx.createLinearGradient(0, y0, 0, y0 + plankH);
      grad.addColorStop(0, `rgb(${Math.min(255, base + 12)},${Math.min(255, base + 11)},${Math.min(255, base + 9)})`);
      grad.addColorStop(0.76, `rgb(${base - 6},${base - 7},${base - 9})`);
      grad.addColorStop(0.90, `rgb(${base - 24},${base - 25},${base - 27})`);
      grad.addColorStop(1.0, `rgb(${base - 68},${base - 69},${base - 71})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, y0, S, plankH);

      // Bump gradient: lower thick butt edge proud (bright), recessed lap shadow just below (dark)
      const bGrad = btx.createLinearGradient(0, y0, 0, y0 + plankH);
      bGrad.addColorStop(0.0, '#444444');
      bGrad.addColorStop(0.10, '#a6a6a6');
      bGrad.addColorStop(0.88, '#e8e8e8');
      bGrad.addColorStop(0.96, '#282828');
      bGrad.addColorStop(1.0, '#202020');
      btx.fillStyle = bGrad;
      btx.fillRect(0, y0, S, plankH);

      // Fine horizontal wood grain streaks across each clapboard
      for (let g = 0; g < 16; g++) {
        const gy = y0 + 2 + rng() * (plankH - 6);
        const gx = rng() * S;
        const gw = 40 + rng() * 140;
        ctx.fillStyle = rng() > 0.5 ? 'rgba(130,122,110,0.10)' : 'rgba(255,255,250,0.11)';
        fillWrappedRect(ctx, gx, gy, gw, 1.2, S, S);
        btx.fillStyle = rng() > 0.5 ? 'rgba(180,180,180,0.16)' : 'rgba(90,90,90,0.16)';
        fillWrappedRect(btx, gx, gy, gw, 1.1, S, S);
      }

      // Occasional staggered vertical butt joint between boards
      const jointX = Math.floor(((p * 173 + 61) % S) + (rng() - 0.5) * 18);
      ctx.fillStyle = 'rgba(70,66,60,0.34)';
      ctx.fillRect((jointX + S) % S, y0 + 1, 2, plankH - 3);
      btx.fillStyle = '#383838';
      btx.fillRect((jointX + S) % S, y0 + 1, 2, plankH - 3);
    }
    return regPair(cc, bc, 1, 1);
  };

  // 4. Vertical Board-and-Batten Barn Siding (neutral wood base tinted by barnRedMat)
  const buildBarnSiding = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(4211);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    const boards = 12;
    const bw = S / boards;

    for (let i = 0; i < boards; i++) {
      const x0 = i * bw;
      const base = 228 + Math.floor((rng() - 0.5) * 26);
      ctx.fillStyle = `rgb(${base},${base - 3},${base - 6})`;
      ctx.fillRect(x0, 0, bw, S);
      btx.fillStyle = '#a8a8a8';
      btx.fillRect(x0, 0, bw, S);

      // Vertical wood grain streaks
      for (let g = 0; g < 22; g++) {
        const gx = x0 + 3 + rng() * (bw - 6);
        const gy = rng() * S;
        const gh = 50 + rng() * 160;
        ctx.fillStyle = rng() > 0.5 ? 'rgba(60,40,35,0.14)' : 'rgba(255,248,240,0.10)';
        fillWrappedRect(ctx, gx, gy, 1.5, gh, S, S);
        btx.fillStyle = rng() > 0.5 ? 'rgba(70,70,70,0.22)' : 'rgba(155,155,155,0.20)';
        fillWrappedRect(btx, gx, gy, 1.5, gh, S, S);
      }

      // Raised vertical batten strip & drop shadow at seam
      ctx.fillStyle = 'rgba(42,28,24,0.44)';
      ctx.fillRect(x0, 0, 3, S);
      ctx.fillStyle = `rgb(${Math.min(255, base + 14)},${Math.min(255, base + 10)},${Math.min(255, base + 7)})`;
      ctx.fillRect(x0 + 3, 0, 5, S);
      ctx.fillStyle = 'rgba(42,28,24,0.36)';
      ctx.fillRect(x0 + 8, 0, 2, S);

      btx.fillStyle = '#303030';
      btx.fillRect(x0, 0, 3, S);
      btx.fillStyle = '#efefef';
      btx.fillRect(x0 + 3, 0, 5, S);
      btx.fillStyle = '#383838';
      btx.fillRect(x0 + 8, 0, 2, S);
    }
    return regPair(cc, bc, 1, 1);
  };

  // 5. Overlapping Slate / Cedar Roof Shingles (neutral bright so each roofShingle color tints cleanly)
  const buildRoofShingle = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(5323);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    const rows = 16;
    const cols = 12;
    const rh = S / rows;
    const cw = S / cols;

    for (let r = 0; r < rows; r++) {
      const y0 = r * rh;
      const offset = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x0 = c * cw + offset;
        const v = 216 + Math.floor((rng() - 0.5) * 34);
        const g = ctx.createLinearGradient(0, y0, 0, y0 + rh);
        g.addColorStop(0, `rgb(${v + 8},${v + 8},${v + 8})`);
        g.addColorStop(0.84, `rgb(${v - 8},${v - 8},${v - 8})`);
        g.addColorStop(1, `rgb(${v - 48},${v - 48},${v - 48})`);
        ctx.fillStyle = g;
        ctx.fillRect(x0 + 1, y0, cw - 2, rh - 1);
        // Side seam shadow
        ctx.fillStyle = 'rgba(30,30,30,0.45)';
        ctx.fillRect(x0, y0, 1.5, rh);

        const bg = btx.createLinearGradient(0, y0, 0, y0 + rh);
        bg.addColorStop(0, '#666666');
        bg.addColorStop(0.86, '#dddddd');
        bg.addColorStop(1, '#222222');
        btx.fillStyle = bg;
        btx.fillRect(x0 + 1, y0, cw - 2, rh - 1);
        btx.fillStyle = '#282828';
        btx.fillRect(x0, y0, 1.5, rh);
      }
    }
    return regPair(cc, bc, 1, 1);
  };

  // 6. Lush Organic Meadow & Lawn Grass Turf (neutral bright green-friendly base + blade bump)
  const buildGrassTurf = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(6449);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#d4dfc8';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#787878';
    btx.fillRect(0, 0, S, S);

    // Broad organic meadow turf mottling (clover patches, sunlit grass, shaded soil under-layer)
    for (let i = 0; i < 85; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 22 + rng() * 56;
      const kind = rng();
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      if (kind < 0.42) g.addColorStop(0, 'rgba(248,255,222,0.34)');
      else if (kind < 0.80) g.addColorStop(0, 'rgba(136,162,118,0.34)');
      else g.addColorStop(0, 'rgba(184,178,128,0.24)'); // warm dry meadow patch
      g.addColorStop(1, 'rgba(212,223,200,0)');
      ctx.fillStyle = g;
      fillWrappedRect(ctx, x - r, y - r, r * 2, r * 2, S, S);
    }

    // Thousands of fine grass blades & tufts
    for (let i = 0; i < 5400; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const len = 4 + rng() * 9;
      const thick = 1.0 + rng() * 1.4;
      const pick = rng();
      if (pick < 0.34) ctx.fillStyle = 'rgba(246,255,216,0.46)';
      else if (pick < 0.68) ctx.fillStyle = 'rgba(126,154,108,0.46)';
      else if (pick < 0.92) ctx.fillStyle = 'rgba(182,196,144,0.42)';
      else ctx.fillStyle = 'rgba(222,208,148,0.36)'; // dry straw wisp
      const horiz = rng() > 0.5;
      ctx.fillRect(x, y, horiz ? len : thick, horiz ? thick : len);
      btx.fillStyle = pick < 0.5 ? 'rgba(212,212,212,0.46)' : 'rgba(56,56,56,0.44)';
      btx.fillRect(x, y, horiz ? len : thick, horiz ? thick : len);
    }
    return regPair(cc, bc, 4, 4);
  };

  // 7. Plowed Farm Soil (parallel tilled furrows, cloddy loam & moist dark earth troughs)
  const buildPlowedSoil = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(7573);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    const furrows = 16;
    const fw = S / furrows;

    for (let f = 0; f < furrows; f++) {
      const x0 = f * fw;
      const g = ctx.createLinearGradient(x0, 0, x0 + fw, 0);
      g.addColorStop(0.0, '#3a2b1e');
      g.addColorStop(0.28, '#5a4431');
      g.addColorStop(0.50, '#6a523b');
      g.addColorStop(0.75, '#4b3827');
      g.addColorStop(1.0, '#36271a');
      ctx.fillStyle = g;
      ctx.fillRect(x0, 0, fw, S);

      const bg = btx.createLinearGradient(x0, 0, x0 + fw, 0);
      bg.addColorStop(0.0, '#2a2a2a');
      bg.addColorStop(0.45, '#e2e2e2');
      bg.addColorStop(1.0, '#2a2a2a');
      btx.fillStyle = bg;
      btx.fillRect(x0, 0, fw, S);
    }

    // Soil clods, pebbles & organic mulch bits
    for (let i = 0; i < 2800; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const sz = 1.5 + rng() * 4.0;
      const pick = rng();
      if (pick < 0.45) ctx.fillStyle = 'rgba(42,30,20,0.52)';
      else if (pick < 0.85) ctx.fillStyle = 'rgba(116,90,64,0.44)';
      else ctx.fillStyle = 'rgba(156,136,102,0.36)';
      ctx.fillRect(x, y, sz, sz * (0.7 + rng() * 0.6));
      btx.fillStyle = pick < 0.5 ? 'rgba(215,215,215,0.48)' : 'rgba(35,35,35,0.48)';
      btx.fillRect(x, y, sz, sz);
    }
    return regPair(cc, bc, 4, 4);
  };

  // 8. Golden Wheat Crop Stalks & Grain Heads (dense vertical golden stalks + rich grain ears)
  const buildWheatCrop = (): TexturedPair => {
    const S = 256;
    const rng = makeRng(8689);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#9c7c30';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#585858';
    btx.fillRect(0, 0, S, S);

    // Dense vertical golden wheat stalks from base to crown
    for (let i = 0; i < 900; i++) {
      const x = rng() * S;
      const lean = (rng() - 0.5) * 8;
      const w = 1.2 + rng() * 2.2;
      const pick = rng();
      ctx.strokeStyle =
        pick < 0.32
          ? 'rgba(242,208,108,0.72)'
          : pick < 0.68
            ? 'rgba(202,162,64,0.68)'
            : 'rgba(122,94,32,0.62)';
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x, S);
      ctx.lineTo(x + lean, rng() * 34);
      ctx.stroke();

      btx.strokeStyle = pick < 0.5 ? 'rgba(214,214,214,0.65)' : 'rgba(54,54,54,0.55)';
      btx.lineWidth = w;
      btx.beginPath();
      btx.moveTo(x, S);
      btx.lineTo(x + lean, rng() * 34);
      btx.stroke();
    }

    // Sunlit golden wheat grain heads / ears clustered near top & mid canopy
    for (let i = 0; i < 420; i++) {
      const x = rng() * S;
      const y = 6 + rng() * (S * 0.65);
      const rx = 2.0 + rng() * 2.6;
      const ry = 5.0 + rng() * 7.0;
      ctx.fillStyle = rng() > 0.35 ? 'rgba(252,226,136,0.78)' : 'rgba(186,144,54,0.72)';
      fillWrappedEllipse(ctx, x, y, rx, ry, (rng() - 0.5) * 0.35, S, S);
      btx.fillStyle = 'rgba(240,240,240,0.68)';
      fillWrappedEllipse(btx, x, y, rx, ry, (rng() - 0.5) * 0.35, S, S);
    }
    return regPair(cc, bc, 2, 1);
  };

  // 9. Tall Green Cornstalks & Vegetable Leaves (layered stalks, broad arched leaves, golden tassels)
  const buildCornCrop = (): TexturedPair => {
    const S = 256;
    const rng = makeRng(9791);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#254a1b';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#505050';
    btx.fillRect(0, 0, S, S);

    // Vertical cornstalk canes
    for (let i = 0; i < 120; i++) {
      const x = rng() * S;
      const w = 2.5 + rng() * 3.5;
      ctx.fillStyle = rng() > 0.45 ? 'rgba(72,124,44,0.78)' : 'rgba(42,84,28,0.78)';
      ctx.fillRect(x, 0, w, S);
      btx.fillStyle = 'rgba(190,190,190,0.60)';
      btx.fillRect(x, 0, w, S);
    }

    // Broad overlapping arched corn leaves
    for (let i = 0; i < 360; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 10 + rng() * 18;
      const ry = 2.6 + rng() * 4.0;
      const rot = (rng() > 0.5 ? 1 : -1) * (0.25 + rng() * 0.55);
      const pick = rng();
      ctx.fillStyle =
        pick < 0.35
          ? 'rgba(116,174,66,0.72)'
          : pick < 0.72
            ? 'rgba(66,118,40,0.74)'
            : 'rgba(32,68,22,0.76)';
      fillWrappedEllipse(ctx, x, y, rx, ry, rot, S, S);
      btx.fillStyle = pick < 0.5 ? 'rgba(225,225,225,0.62)' : 'rgba(64,64,64,0.52)';
      fillWrappedEllipse(btx, x, y, rx, ry, rot, S, S);
    }

    // Subtle golden corn ears & top tassels
    for (let i = 0; i < 48; i++) {
      const x = rng() * S;
      const y = 4 + rng() * 44;
      ctx.fillStyle = 'rgba(222,196,104,0.66)';
      fillWrappedEllipse(ctx, x, y, 2.2, 5.5, (rng() - 0.5) * 0.4, S, S);
    }
    return regPair(cc, bc, 1, 1);
  };

  // 10. Woven Golden Hay Bale Straw & Twine
  const buildHayStraw = (): TexturedPair => {
    const S = 256;
    const rng = makeRng(10903);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#b49440';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#707070';
    btx.fillRect(0, 0, S, S);

    for (let i = 0; i < 1600; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const len = 10 + rng() * 26;
      const ang = (rng() - 0.5) * 0.45;
      const pick = rng();
      ctx.strokeStyle =
        pick < 0.35
          ? 'rgba(238,210,118,0.68)'
          : pick < 0.72
            ? 'rgba(184,148,60,0.66)'
            : 'rgba(118,88,32,0.62)';
      ctx.lineWidth = 1.2 + rng() * 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();

      btx.strokeStyle = pick < 0.5 ? 'rgba(220,220,220,0.58)' : 'rgba(48,48,48,0.55)';
      btx.lineWidth = 1.4;
      btx.beginPath();
      btx.moveTo(x, y);
      btx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      btx.stroke();
    }

    // Twin baling twine bindings
    for (const tx of [S * 0.28, S * 0.72]) {
      ctx.fillStyle = 'rgba(92,68,36,0.75)';
      ctx.fillRect(tx - 2, 0, 4, S);
      btx.fillStyle = '#242424';
      btx.fillRect(tx - 2, 0, 4, S);
    }
    return regPair(cc, bc, 1, 1);
  };

  // 11. Ribbed Pumpkin Gourd Skin
  const buildPumpkinSkin = (): TexturedPair => {
    const S = 128;
    const rng = makeRng(11939);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    const ribs = 10;
    const rw = S / ribs;
    for (let i = 0; i < ribs; i++) {
      const x0 = i * rw;
      const g = ctx.createLinearGradient(x0, 0, x0 + rw, 0);
      g.addColorStop(0.0, '#964714');
      g.addColorStop(0.25, '#d67424');
      g.addColorStop(0.55, '#e88a32');
      g.addColorStop(0.85, '#c6641d');
      g.addColorStop(1.0, '#904212');
      ctx.fillStyle = g;
      ctx.fillRect(x0, 0, rw, S);

      const bg = btx.createLinearGradient(x0, 0, x0 + rw, 0);
      bg.addColorStop(0.0, '#323232');
      bg.addColorStop(0.5, '#e6e6e6');
      bg.addColorStop(1.0, '#323232');
      btx.fillStyle = bg;
      btx.fillRect(x0, 0, rw, S);
    }
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(255,180,96,0.20)' : 'rgba(110,50,12,0.20)';
      ctx.fillRect(rng() * S, rng() * S, 2, 3);
    }
    return regPair(cc, bc, 1, 1);
  };

  // 12. Rugged Furrowed Tree Bark (deep vertical bark fissures, warm oak brown & lichen flecks)
  const buildTreeBark = (): TexturedPair => {
    const S = 256;
    const rng = makeRng(13007);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#5c4430';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#707070';
    btx.fillRect(0, 0, S, S);

    // Vertical bark plates & deep fissures
    for (let i = 0; i < 180; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const w = 2.5 + rng() * 8.5;
      const h = 36 + rng() * 110;
      const pick = rng();
      if (pick < 0.36) {
        ctx.fillStyle = 'rgba(42,29,19,0.68)'; // deep bark fissure
        btx.fillStyle = 'rgba(26,26,26,0.78)';
      } else if (pick < 0.78) {
        ctx.fillStyle = 'rgba(118,90,64,0.58)'; // raised bark ridge
        btx.fillStyle = 'rgba(224,224,224,0.72)';
      } else {
        ctx.fillStyle = 'rgba(138,128,104,0.40)'; // weathered bark / pale lichen
        btx.fillStyle = 'rgba(176,176,176,0.55)';
      }
      fillWrappedRect(ctx, x, y, w, h, S, S);
      fillWrappedRect(btx, x, y, w, h, S, S);
    }

    // Fine vertical bark grain & knots
    for (let i = 0; i < 700; i++) {
      const x = rng() * S;
      const y = rng() * S;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(34,22,14,0.45)' : 'rgba(148,118,86,0.34)';
      ctx.fillRect(x, y, 1.4, 8 + rng() * 18);
    }
    return regPair(cc, bc, 2, 2);
  };

  // 13. Lush Overlapping Tree Foliage Leaf Clusters (neutral bright so oak/light/autumn/hedge tint cleanly!)
  const buildTreeFoliage = (): TexturedPair => {
    const S = 256;
    const rng = makeRng(14107);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    // Deep shadowed canopy interior background
    ctx.fillStyle = '#5e6b58';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#282828';
    btx.fillRect(0, 0, S, S);

    // 3 depth layers of overlapping individual oval leaves (shadow -> mid -> sunlit tips)
    const layers = [
      { count: 520, minR: 7, maxR: 13, color: 'rgba(112,126,104,0.84)', bump: 'rgba(96,96,96,0.80)' },
      { count: 680, minR: 6, maxR: 11, color: 'rgba(178,194,166,0.84)', bump: 'rgba(168,168,168,0.82)' },
      { count: 580, minR: 4.5, maxR: 9.0, color: 'rgba(240,250,224,0.86)', bump: 'rgba(238,238,238,0.86)' },
    ];
    for (const layer of layers) {
      for (let i = 0; i < layer.count; i++) {
        const x = rng() * S;
        const y = rng() * S;
        const rx = layer.minR + rng() * (layer.maxR - layer.minR);
        const ry = rx * (0.48 + rng() * 0.24);
        const rot = rng() * Math.PI;
        ctx.fillStyle = layer.color;
        fillWrappedEllipse(ctx, x, y, rx, ry, rot, S, S);
        btx.fillStyle = layer.bump;
        fillWrappedEllipse(btx, x, y, rx, ry, rot, S, S);
      }
    }
    return regPair(cc, bc, 2, 2);
  };

  // 14. High-Detail Dry-Stacked New England Fieldstone Wall (512×512 smaller faceted stones + sculpted bump map)
  const buildFieldStone = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(15217);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);

    // Deep shadowed mortar & dry-stone crevices (near-black in bump map for crisp relief)
    ctx.fillStyle = '#262521';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#0c0c0c';
    btx.fillRect(0, 0, S, S);

    // Subtle mortar grit in crevices
    for (let i = 0; i < 1800; i++) {
      const gx = rng() * S;
      const gy = rng() * S;
      const mv = 32 + Math.floor(rng() * 26);
      ctx.fillStyle = `rgba(${mv},${mv - 1},${mv - 4},0.55)`;
      ctx.fillRect(gx, gy, 2, 2);
      const bv = 12 + Math.floor(rng() * 24);
      btx.fillStyle = `rgb(${bv},${bv},${bv})`;
      btx.fillRect(gx, gy, 2, 2);
    }

    const drawWrappedPoly = (
      target: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      pts: Array<[number, number]>,
      scale = 1.0,
      offX = 0,
      offY = 0
    ) => {
      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          const px = cx + ox + offX;
          const py = cy + oy + offY;
          if (px < -72 || px > S + 72 || py < -72 || py > S + 72) continue;
          target.beginPath();
          for (let k = 0; k < pts.length; k++) {
            const vx = px + pts[k][0] * scale;
            const vy = py + pts[k][1] * scale;
            if (k === 0) target.moveTo(vx, vy);
            else target.lineTo(vx, vy);
          }
          target.closePath();
          target.fill();
        }
      }
    };

    const makeStonePoly = (rx: number, ry: number, rot: number): Array<[number, number]> => {
      const n = 7 + Math.floor(rng() * 3); // 7..9 chiseled facets
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const pts: Array<[number, number]> = [];
      for (let k = 0; k < n; k++) {
        const ang = (k / n) * Math.PI * 2 + (rng() - 0.5) * 0.24;
        const radJitter = 0.84 + rng() * 0.26;
        const lx = Math.cos(ang) * rx * radJitter;
        const ly = Math.sin(ang) * ry * radJitter;
        pts.push([lx * cosR - ly * sinR, lx * sinR + ly * cosR]);
      }
      return pts;
    };

    // 16 tightly-packed courses of smaller irregular fieldstones
    const rows = 16;
    const rh = S / rows;
    for (let r = 0; r < rows; r++) {
      let x = ((r * 37) % 41) - 24;
      while (x < S + 28) {
        const sw = 20 + rng() * 26;
        const sh = rh * (0.74 + rng() * 0.24);
        const cx = x + sw * 0.5 + (rng() - 0.5) * 2.5;
        const cy = r * rh + rh * 0.5 + (rng() - 0.5) * 3.0;
        const rot = (rng() - 0.5) * 0.18;
        const pts = makeStonePoly(sw * 0.48, sh * 0.47, rot);

        // Varied natural stone geology: granite grey, warm buff, cool slate, occasional ironstone
        const toneRoll = rng();
        const baseV = 104 + Math.floor(rng() * 58);
        let cr = baseV;
        let cg = baseV;
        let cb = baseV;
        if (toneRoll < 0.34) {
          // Warm buff / sandstone
          cr += 10 + Math.floor(rng() * 10);
          cg += 4 + Math.floor(rng() * 6);
          cb -= 8 + Math.floor(rng() * 8);
        } else if (toneRoll < 0.66) {
          // Cool blue-slate granite
          cr -= 5 + Math.floor(rng() * 5);
          cg -= 1;
          cb += 6 + Math.floor(rng() * 8);
        } else if (toneRoll < 0.84) {
          // Rusty ochre / ironstone
          cr += 14 + Math.floor(rng() * 10);
          cg += 2;
          cb -= 12 + Math.floor(rng() * 8);
        } else {
          // Pale quartz / weathered limestone
          cr += 18;
          cg += 16;
          cb += 10;
        }
        const clamp = (v: number) => Math.max(40, Math.min(235, v));

        // 1. Stone outer beveled rim (darker diffuse + mid-low bump)
        ctx.fillStyle = `rgb(${clamp(cr - 28)},${clamp(cg - 28)},${clamp(cb - 26)})`;
        drawWrappedPoly(ctx, cx, cy, pts, 1.0);
        const bumpBase = 128 + Math.floor(rng() * 76); // per-stone protrusion depth
        btx.fillStyle = `rgb(${Math.floor(bumpBase * 0.62)},${Math.floor(bumpBase * 0.62)},${Math.floor(bumpBase * 0.62)})`;
        drawWrappedPoly(btx, cx, cy, pts, 0.98);

        // 2. Main raised stone face
        ctx.fillStyle = `rgb(${clamp(cr)},${clamp(cg)},${clamp(cb)})`;
        drawWrappedPoly(ctx, cx, cy, pts, 0.88, -0.6, -0.7);
        btx.fillStyle = `rgb(${bumpBase},${bumpBase},${bumpBase})`;
        drawWrappedPoly(btx, cx, cy, pts, 0.86);

        // 3. Upper-left chiseled crown highlight + peak bump plateau
        ctx.fillStyle = `rgba(${clamp(cr + 26)},${clamp(cg + 25)},${clamp(cb + 22)},0.58)`;
        drawWrappedPoly(ctx, cx, cy, pts, 0.56, -sw * 0.08, -sh * 0.10);
        const bumpPeak = Math.min(252, bumpBase + 46);
        btx.fillStyle = `rgba(${bumpPeak},${bumpPeak},${bumpPeak},0.85)`;
        drawWrappedPoly(btx, cx, cy, pts, 0.58, -0.6, -0.6);

        // 4. Fine rock grain, mineral speckles & micro-pits on the stone face
        const speckles = 5 + Math.floor(rng() * 6);
        for (let sp = 0; sp < speckles; sp++) {
          const sx = cx + (rng() - 0.5) * sw * 0.62;
          const sy = cy + (rng() - 0.5) * sh * 0.56;
          const darkSpeck = rng() > 0.45;
          ctx.fillStyle = darkSpeck ? 'rgba(28,26,22,0.34)' : 'rgba(232,228,216,0.28)';
          const rSp = 1.0 + rng() * 1.8;
          fillWrappedEllipse(ctx, sx, sy, rSp, rSp * 0.8, rng() * Math.PI, S, S);
          btx.fillStyle = darkSpeck ? 'rgba(60,60,60,0.45)' : 'rgba(245,245,245,0.42)';
          fillWrappedEllipse(btx, sx, sy, rSp, rSp * 0.8, rng() * Math.PI, S, S);
        }

        // Occasional subtle crevice moss / lichen speck along stone edge
        if (rng() < 0.22) {
          const mx = cx + (rng() - 0.5) * sw * 0.55;
          const my = cy + sh * (0.28 + rng() * 0.18);
          ctx.fillStyle = 'rgba(72,88,54,0.36)';
          fillWrappedEllipse(ctx, mx, my, 2.5 + rng() * 4.5, 1.5 + rng() * 2.4, rng() * Math.PI, S, S);
        }

        x += sw + 1.5;
      }
    }

    // Small dry-stone chinking pebbles wedged into mortar joints
    for (let p = 0; p < 140; p++) {
      const px = rng() * S;
      const py = rng() * S;
      const prx = 3.2 + rng() * 4.6;
      const pry = 2.2 + rng() * 3.0;
      const rot = (rng() - 0.5) * 0.6;
      const pv = 96 + Math.floor(rng() * 58);
      ctx.fillStyle = `rgb(${pv + 4},${pv},${pv - 4})`;
      fillWrappedEllipse(ctx, px, py, prx, pry, rot, S, S);
      const pb = 155 + Math.floor(rng() * 65);
      btx.fillStyle = `rgb(${pb},${pb},${pb})`;
      fillWrappedEllipse(btx, px, py, prx * 0.9, pry * 0.9, rot, S, S);
    }

    return regPair(cc, bc, 3, 3);
  };

  // 15. Gothic Leaded Stained Glass Window (luminous amber/sapphire/ruby/emerald panels with lead cames)
  const buildStainedGlass = (): TexturedPair => {
    const W = 256;
    const H = 512;
    const [cc, ctx] = makeCanvas(W, H);
    const [bc, btx] = makeCanvas(W, H);

    // Rich golden-amber cathedral background
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#f4c76a');
    grad.addColorStop(0.35, '#d99a3e');
    grad.addColorStop(0.7, '#e2b254');
    grad.addColorStop(1, '#c4842f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    btx.fillStyle = '#909090';
    btx.fillRect(0, 0, W, H);

    // Diamond-quarry colored panes in amber, sapphire, ruby, and emerald
    const palette = ['#f0c66c', '#e6a844', '#2e68b8', '#b8322c', '#2b8a5c', '#f5d888'];
    const rng = makeRng(19347);
    const cell = 32;
    for (let y = 0; y < H; y += cell) {
      for (let x = 0; x < W; x += cell) {
        const isBorder = x === 0 || x >= W - cell || y === 0 || y >= H - cell;
        const color = isBorder
          ? (Math.floor((x + y) / cell) % 2 === 0 ? '#2458a8' : '#b8322c')
          : palette[Math.floor(rng() * palette.length)];
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(x + cell * 0.5, y);
        ctx.lineTo(x + cell, y + cell * 0.5);
        ctx.lineTo(x + cell * 0.5, y + cell);
        ctx.lineTo(x, y + cell * 0.5);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Central rose medallion & golden cross motif
    const midX = W * 0.5;
    const midY = H * 0.34;
    ctx.fillStyle = '#1d4f9c';
    ctx.beginPath();
    ctx.arc(midX, midY, 64, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c4322a';
    ctx.beginPath();
    ctx.arc(midX, midY, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fae08a';
    ctx.beginPath();
    ctx.arc(midX, midY, 22, 0, Math.PI * 2);
    ctx.fill();

    // Vertical & horizontal gold lancet bars below medallion
    ctx.fillStyle = '#f5d276';
    ctx.fillRect(midX - 10, midY + 46, 20, H - (midY + 84));
    ctx.fillRect(46, midY + 120, W - 92, 18);

    // Dark lead cames & Gothic lancet arch framing (raised in bump map!)
    const drawLead = (c2d: CanvasRenderingContext2D, stroke: string, w: number) => {
      c2d.strokeStyle = stroke;
      c2d.lineWidth = w;
      for (let y = 0; y <= H; y += cell) {
        c2d.beginPath();
        c2d.moveTo(0, y);
        c2d.lineTo(W, y);
        c2d.stroke();
      }
      for (let x = 0; x <= W; x += cell) {
        c2d.beginPath();
        c2d.moveTo(x, 0);
        c2d.lineTo(x, H);
        c2d.stroke();
      }
      // Diagonal diamond cames
      for (let d = -H; d <= W + H; d += cell) {
        c2d.beginPath();
        c2d.moveTo(d, 0);
        c2d.lineTo(d + H, H);
        c2d.stroke();
        c2d.beginPath();
        c2d.moveTo(d, 0);
        c2d.lineTo(d - H, H);
        c2d.stroke();
      }
      // Medallion rings & outer lancet border
      c2d.lineWidth = w * 1.8;
      c2d.beginPath();
      c2d.arc(midX, midY, 64, 0, Math.PI * 2);
      c2d.stroke();
      c2d.beginPath();
      c2d.arc(midX, midY, 44, 0, Math.PI * 2);
      c2d.stroke();
      c2d.strokeRect(4, 4, W - 8, H - 8);
    };
    drawLead(ctx, '#1b1815', 3.5);
    drawLead(btx, '#e8e8e8', 4.5);

    return regPair(cc, bc, 1, 1);
  };

  // 16. Polished Oak Sanctuary Floorboards
  const buildChurchWoodFloor = (): TexturedPair => {
    const S = 256;
    const rng = makeRng(21489);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#5e3d22';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#828282';
    btx.fillRect(0, 0, S, S);

    const planks = 8;
    const pw = S / planks;
    for (let p = 0; p < planks; p++) {
      const x0 = p * pw;
      const shade = Math.floor((rng() - 0.5) * 20);
      ctx.fillStyle = `rgb(${102 + shade},${68 + Math.floor(shade * 0.7)},${38 + Math.floor(shade * 0.5)})`;
      ctx.fillRect(x0 + 1, 0, pw - 2, S);
      // Wood grain streaks
      for (let g = 0; g < 10; g++) {
        const gx = x0 + 2 + rng() * (pw - 4);
        ctx.fillStyle = rng() > 0.5 ? 'rgba(62,36,16,0.28)' : 'rgba(150,108,64,0.22)';
        ctx.fillRect(gx, 0, 1.5, S);
      }
      // Plank seam
      ctx.fillStyle = '#2b180b';
      ctx.fillRect(x0, 0, 2, S);
      btx.fillStyle = '#262626';
      btx.fillRect(x0, 0, 2, S);
      // Staggered butt joint
      const jy = ((p * 73) % S);
      ctx.fillRect(x0, jy, pw, 2);
      btx.fillRect(x0, jy, pw, 2);
    }
    return regPair(cc, bc, 2, 2);
  };

  // 17. Warm Cream Lime-Plaster Sanctuary Interior Wall
  const buildChurchPlaster = (): TexturedPair => {
    const S = 256;
    const rng = makeRng(25903);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#ebe3d2';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#808080';
    btx.fillRect(0, 0, S, S);

    for (let i = 0; i < 420; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 6 + rng() * 18;
      const d = Math.floor((rng() - 0.5) * 14);
      ctx.fillStyle = `rgba(${232 + d},${224 + d},${206 + d},0.28)`;
      fillWrappedEllipse(ctx, x, y, r, r * 0.65, rng() * Math.PI, S, S);
      const bv = 128 + d * 2;
      btx.fillStyle = `rgba(${bv},${bv},${bv},0.32)`;
      fillWrappedEllipse(btx, x, y, r, r * 0.65, rng() * Math.PI, S, S);
    }
    return regPair(cc, bc, 2, 2);
  };

  // 18. Coastal Beach Sand (neutral bright warm-cream base with wind ripples, quartz/shell grains & pebble bump)
  const buildBeachSand = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(27109);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#e6dfd0';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#808080';
    btx.fillRect(0, 0, S, S);

    // Soft wind-blown sand drift mottling
    for (let i = 0; i < 90; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 24 + rng() * 64;
      const light = rng() > 0.48;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, light ? 'rgba(255,248,232,0.28)' : 'rgba(182,168,142,0.24)');
      g.addColorStop(1, 'rgba(230,223,208,0)');
      ctx.fillStyle = g;
      fillWrappedRect(ctx, x - r, y - r, r * 2, r * 2, S, S);
    }

    // Subtle sinusoidal wind/tide sand ripples running roughly parallel to the shore
    const rippleRows = 22;
    for (let y = 0; y < S; y++) {
      const wave = Math.sin((y / S) * Math.PI * 2 * rippleRows);
      const shade = Math.round(wave * 11);
      if (shade > 0) {
        ctx.fillStyle = `rgba(255,250,238,${(shade / 90).toFixed(3)})`;
        btx.fillStyle = `rgba(210,210,210,${(shade / 42).toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(156,142,116,${(-shade / 85).toFixed(3)})`;
        btx.fillStyle = `rgba(54,54,54,${(-shade / 42).toFixed(3)})`;
      }
      ctx.fillRect(0, y, S, 1);
      btx.fillRect(0, y, S, 1);
    }

    // Fine quartz, shell, amber, and mica sand grains
    for (let i = 0; i < 4600; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const sz = 1.0 + rng() * 2.4;
      const pick = rng();
      if (pick < 0.34) ctx.fillStyle = 'rgba(255,252,242,0.52)';
      else if (pick < 0.66) ctx.fillStyle = 'rgba(176,160,132,0.44)';
      else if (pick < 0.90) ctx.fillStyle = 'rgba(142,126,102,0.40)';
      else ctx.fillStyle = 'rgba(235,216,184,0.48)'; // tiny shell fleck
      ctx.fillRect(x, y, sz, sz * (0.75 + rng() * 0.5));
      btx.fillStyle = pick < 0.5 ? 'rgba(218,218,218,0.46)' : 'rgba(52,52,52,0.42)';
      btx.fillRect(x, y, sz, sz);
    }
    return regPair(cc, bc, 3, 3);
  };

  // 19. Stratified Coastal Granite & Slate Rock (neutral mineral base with strata, fractures & lichen flecks)
  const buildCoastalRock = (): TexturedPair => {
    const S = 512;
    const rng = makeRng(29311);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#c4c7ca';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#848484';
    btx.fillRect(0, 0, S, S);

    // Broad weathered mineral & geological strata bands
    for (let i = 0; i < 42; i++) {
      const y = rng() * S;
      const h = 8 + rng() * 26;
      const light = rng() > 0.5;
      ctx.fillStyle = light ? 'rgba(232,235,238,0.22)' : 'rgba(104,108,114,0.24)';
      fillWrappedRect(ctx, 0, y, S, h, S, S);
      btx.fillStyle = light ? 'rgba(168,168,168,0.26)' : 'rgba(84,84,84,0.26)';
      fillWrappedRect(btx, 0, y, S, h, S, S);
    }

    // Mottled rock facets & coastal lichen/salt patches
    for (let i = 0; i < 110; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 14 + rng() * 44;
      const ry = 8 + rng() * 26;
      const rot = (rng() - 0.5) * 0.7;
      const pick = rng();
      if (pick < 0.42) ctx.fillStyle = 'rgba(228,232,235,0.26)';
      else if (pick < 0.84) ctx.fillStyle = 'rgba(92,98,105,0.28)';
      else ctx.fillStyle = 'rgba(156,168,132,0.18)'; // subtle coastal lichen
      fillWrappedEllipse(ctx, x, y, rx, ry, rot, S, S);
      btx.fillStyle = pick < 0.5 ? 'rgba(196,196,196,0.28)' : 'rgba(66,66,66,0.28)';
      fillWrappedEllipse(btx, x, y, rx, ry, rot, S, S);
    }

    // Craggy rock cleavage fissures & stratification veins
    for (let i = 0; i < 64; i++) {
      let x = rng() * S;
      let y = rng() * S;
      const steps = 6 + Math.floor(rng() * 8);
      const thick = 1.2 + rng() * 2.4;
      ctx.strokeStyle = 'rgba(54,58,64,0.52)';
      ctx.lineWidth = thick;
      btx.strokeStyle = 'rgba(24,24,24,0.72)';
      btx.lineWidth = thick + 0.8;
      ctx.beginPath();
      btx.beginPath();
      ctx.moveTo(x, y);
      btx.moveTo(x, y);
      for (let s = 0; s < steps; s++) {
        x += 10 + rng() * 22;
        y += (rng() - 0.5) * 14;
        ctx.lineTo(x, y);
        btx.lineTo(x, y);
      }
      ctx.stroke();
      btx.stroke();
    }

    // Fine crystalline granite speckles (quartz, feldspar, dark biotite)
    for (let i = 0; i < 3600; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const sz = 1.0 + rng() * 2.6;
      const pick = rng();
      if (pick < 0.35) ctx.fillStyle = 'rgba(246,248,250,0.46)';
      else if (pick < 0.72) ctx.fillStyle = 'rgba(72,76,82,0.48)';
      else ctx.fillStyle = 'rgba(168,162,152,0.36)';
      ctx.fillRect(x, y, sz, sz);
      btx.fillStyle = pick < 0.5 ? 'rgba(222,222,222,0.44)' : 'rgba(42,42,42,0.44)';
      btx.fillRect(x, y, sz, sz);
    }
    return regPair(cc, bc, 2, 2);
  };

  // 20. Coastal Dune Grass & Sea-Oat Plant Blades (vertical fibrous sage/olive blades + golden seed tips)
  const buildDunePlant = (): TexturedPair => {
    const S = 256;
    const rng = makeRng(31469);
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    ctx.fillStyle = '#5c7242';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#565656';
    btx.fillRect(0, 0, S, S);

    // Dense upward-sweeping marram grass blades
    for (let i = 0; i < 950; i++) {
      const x = rng() * S;
      const lean = (rng() - 0.5) * 18;
      const w = 1.2 + rng() * 2.4;
      const topY = rng() * 44;
      const pick = rng();
      if (pick < 0.32) ctx.strokeStyle = 'rgba(162,188,116,0.74)';
      else if (pick < 0.66) ctx.strokeStyle = 'rgba(110,140,78,0.72)';
      else if (pick < 0.88) ctx.strokeStyle = 'rgba(72,96,52,0.70)';
      else ctx.strokeStyle = 'rgba(206,192,126,0.68)'; // sun-dried golden dune tip
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x, S);
      ctx.quadraticCurveTo(x + lean * 0.4, S * 0.5, x + lean, topY);
      ctx.stroke();

      btx.strokeStyle = pick < 0.52 ? 'rgba(224,224,224,0.65)' : 'rgba(44,44,44,0.58)';
      btx.lineWidth = w;
      btx.beginPath();
      btx.moveTo(x, S);
      btx.quadraticCurveTo(x + lean * 0.4, S * 0.5, x + lean, topY);
      btx.stroke();
    }

    // Fine sea-oat seed heads near upper crown
    for (let i = 0; i < 180; i++) {
      const x = rng() * S;
      const y = 8 + rng() * (S * 0.42);
      ctx.fillStyle = rng() > 0.4 ? 'rgba(226,212,148,0.72)' : 'rgba(182,196,132,0.65)';
      fillWrappedEllipse(ctx, x, y, 1.8 + rng() * 1.8, 4.0 + rng() * 5.0, (rng() - 0.5) * 0.4, S, S);
      btx.fillStyle = 'rgba(242,242,242,0.62)';
      fillWrappedEllipse(btx, x, y, 1.8 + rng() * 1.8, 4.0 + rng() * 5.0, (rng() - 0.5) * 0.4, S, S);
    }
    return regPair(cc, bc, 2, 1);
  };

  // =========================================================================
  // 21. HIGHLAND SCRUB GRASS (arid sage-olive bunchgrass, dry golden tufts & exposed gravelly earth)
  // =========================================================================
  const buildScrubGrass = (): TexturedPair => {
    const S = 256;
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    const rng = makeRng(21081);

    ctx.fillStyle = '#606844';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#7e7e7e';
    btx.fillRect(0, 0, S, S);

    // Broad organic dry-soil & sage-olive scrubland mottling
    for (let i = 0; i < 64; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 18 + rng() * 44;
      const ry = 14 + rng() * 38;
      const pick = rng();
      if (pick < 0.36) ctx.fillStyle = 'rgba(128,118,86,0.34)'; // exposed dusty earth patch
      else if (pick < 0.68) ctx.fillStyle = 'rgba(76,92,52,0.32)'; // hardy sage scrub patch
      else ctx.fillStyle = 'rgba(156,144,90,0.28)'; // sun-cured dry grass patch
      fillWrappedEllipse(ctx, x, y, rx, ry, rng() * Math.PI, S, S);

      btx.fillStyle = pick < 0.36 ? 'rgba(92,92,92,0.28)' : 'rgba(154,154,154,0.26)';
      fillWrappedEllipse(btx, x, y, rx, ry, rng() * Math.PI, S, S);
    }

    // Coarse bunchgrass clumps & dry straw stalks
    for (let i = 0; i < 480; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const pick = rng();
      if (pick < 0.35) ctx.fillStyle = 'rgba(92,108,62,0.58)';
      else if (pick < 0.68) ctx.fillStyle = 'rgba(164,152,96,0.54)';
      else if (pick < 0.88) ctx.fillStyle = 'rgba(66,78,44,0.56)';
      else ctx.fillStyle = 'rgba(136,124,96,0.52)';
      const rx = 1.6 + rng() * 3.8;
      const ry = 0.8 + rng() * 2.0;
      const rot = rng() * Math.PI;
      fillWrappedEllipse(ctx, x, y, rx, ry, rot, S, S);
      btx.fillStyle = pick < 0.5 ? 'rgba(196,196,196,0.45)' : 'rgba(72,72,72,0.42)';
      fillWrappedEllipse(btx, x, y, rx, ry, rot, S, S);
    }

    // Scattered small gravel pebbles & dry stones peeking through the scrub
    for (let i = 0; i < 210; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 1.0 + rng() * 2.4;
      const g = 112 + Math.floor(rng() * 54);
      ctx.fillStyle = `rgba(${g},${Math.floor(g * 0.96)},${Math.floor(g * 0.88)},0.62)`;
      fillWrappedEllipse(ctx, x, y, r, r * (0.65 + rng() * 0.35), rng() * Math.PI, S, S);
      btx.fillStyle = 'rgba(225,225,225,0.62)';
      fillWrappedEllipse(btx, x, y, r, r * 0.78, rng() * Math.PI, S, S);
    }
    return regPair(cc, bc, 1, 1);
  };

  // =========================================================================
  // 22. ROCKY DIRT / ALPINE FOOTHILL SCREE (dusty hardpan ochre-grey earth & fractured gravel)
  // =========================================================================
  const buildRockyDirt = (): TexturedPair => {
    const S = 256;
    const [cc, ctx] = makeCanvas(S, S);
    const [bc, btx] = makeCanvas(S, S);
    const rng = makeRng(22097);

    ctx.fillStyle = '#736858';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#7c7c7c';
    btx.fillRect(0, 0, S, S);

    // Broad arid mineral clay, dusty silt & dark slate washes
    for (let i = 0; i < 58; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 20 + rng() * 48;
      const ry = 14 + rng() * 38;
      const pick = rng();
      if (pick < 0.36) ctx.fillStyle = 'rgba(136,118,92,0.34)'; // ochre dust
      else if (pick < 0.72) ctx.fillStyle = 'rgba(84,80,74,0.34)'; // dark slate grit
      else ctx.fillStyle = 'rgba(154,142,118,0.26)'; // dry caliche hardpan
      fillWrappedEllipse(ctx, x, y, rx, ry, rng() * Math.PI, S, S);

      btx.fillStyle = pick < 0.5 ? 'rgba(98,98,98,0.30)' : 'rgba(148,148,148,0.26)';
      fillWrappedEllipse(btx, x, y, rx, ry, rng() * Math.PI, S, S);
    }

    // Embedded angular scree chips & fractured rock stones
    for (let i = 0; i < 420; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 1.6 + rng() * 5.2;
      const ry = 1.1 + rng() * 3.4;
      const rot = rng() * Math.PI;
      const pick = rng();
      if (pick < 0.34) ctx.fillStyle = 'rgba(152,146,136,0.72)';
      else if (pick < 0.68) ctx.fillStyle = 'rgba(96,94,90,0.72)';
      else if (pick < 0.88) ctx.fillStyle = 'rgba(126,110,88,0.68)';
      else ctx.fillStyle = 'rgba(64,66,70,0.72)';
      fillWrappedEllipse(ctx, x, y, rx, ry, rot, S, S);

      btx.fillStyle = pick < 0.55 ? 'rgba(232,232,232,0.68)' : 'rgba(46,46,46,0.58)';
      fillWrappedEllipse(btx, x, y, rx, ry, rot, S, S);
    }

    // Fine grit & dry hairline soil cracks
    for (let i = 0; i < 520; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const s = 1 + rng() * 2;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(176,166,148,0.34)' : 'rgba(54,48,40,0.36)';
      fillWrappedRect(ctx, x, y, s, s, S, S);
      btx.fillStyle = rng() > 0.5 ? 'rgba(196,196,196,0.40)' : 'rgba(58,58,58,0.40)';
      fillWrappedRect(btx, x, y, s, s, S, S);
    }
    return regPair(cc, bc, 1, 1);
  };

  return {
    dirtRoad: buildDirtRoad(),
    gravelPath: buildGravelPath(),
    houseSiding: buildHouseSiding(),
    barnSiding: buildBarnSiding(),
    roofShingle: buildRoofShingle(),
    grassTurf: buildGrassTurf(),
    plowedSoil: buildPlowedSoil(),
    wheatCrop: buildWheatCrop(),
    cornCrop: buildCornCrop(),
    hayStraw: buildHayStraw(),
    pumpkinSkin: buildPumpkinSkin(),
    treeBark: buildTreeBark(),
    treeFoliage: buildTreeFoliage(),
    fieldStone: buildFieldStone(),
    stainedGlass: buildStainedGlass(),
    churchWoodFloor: buildChurchWoodFloor(),
    churchPlaster: buildChurchPlaster(),
    beachSand: buildBeachSand(),
    coastalRock: buildCoastalRock(),
    dunePlant: buildDunePlant(),
    scrubGrass: buildScrubGrass(),
    rockyDirt: buildRockyDirt(),
    dispose: () => {
      for (let i = 0; i < allTexs.length; i++) {
        allTexs[i].dispose();
      }
    },
  };
}
