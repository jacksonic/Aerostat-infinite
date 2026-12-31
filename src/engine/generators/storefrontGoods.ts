import * as THREE from 'three';
import {
  HouseholdPropMaterials,
  HouseholdPropPlacer,
  addBookStack,
  addCandelabrum,
  addCandlestick,
  addCeramicVase,
  addDeskGlobe,
  addFramedArtwork,
  addMantelClock,
  addOpenBook,
  addTeaService,
} from './householdProps';
import { MaterialLibrary } from '../materials';

/**
 * Shared procedural CanvasTexture materials and sculpted repeated-model merchandise builders
 * for all 16 unique 1930s Metropolis storefront shops in `storefront.ts`.
 *
 * Every material is registered once per generator via `regMat` and disposes its owned
 * `CanvasTexture` automatically on material disposal. Zero extra scene lights are added.
 */
export interface StorefrontGoodsMaterials {
  // Fabrics, tailoring, millinery & leather
  tweedHerringbone: THREE.MeshLambertMaterial;
  woolPinstripe: THREE.MeshLambertMaterial;
  fabricBurgundyRoll: THREE.MeshLambertMaterial;
  hatboxStriped: THREE.MeshLambertMaterial;
  leatherOxblood: THREE.MeshStandardMaterial;
  leatherTan: THREE.MeshStandardMaterial;
  leatherBlack: THREE.MeshStandardMaterial;
  // Paper, books, newspapers, records, cigars & coffee
  newsprintSheet: THREE.MeshLambertMaterial;
  bookCoverDeco: THREE.MeshLambertMaterial;
  cigarBoxLabel: THREE.MeshLambertMaterial;
  vinylDiscBlack: THREE.MeshStandardMaterial;
  vinylSleeveA: THREE.MeshLambertMaterial;
  vinylSleeveB: THREE.MeshLambertMaterial;
  coffeeBurlap: THREE.MeshLambertMaterial;
  cafeMenuBoard: THREE.MeshLambertMaterial;
  // Bakery, pastries & cafe
  cakeBerryFrosting: THREE.MeshLambertMaterial;
  cakeChocolate: THREE.MeshLambertMaterial;
  pastryBoxPink: THREE.MeshLambertMaterial;
  // Hardware, tins, nautical & barber
  paintCanRed: THREE.MeshStandardMaterial;
  paintCanGreen: THREE.MeshStandardMaterial;
  paintCanBlue: THREE.MeshStandardMaterial;
  paintCanGold: THREE.MeshStandardMaterial;
  hempRope: THREE.MeshLambertMaterial;
  lifebuoyStripe: THREE.MeshLambertMaterial;
  barberPoleStripe: THREE.MeshStandardMaterial;
  // Apothecary, optics, metals & cash register
  apothecaryLabel: THREE.MeshLambertMaterial;
  tonicRuby: THREE.MeshStandardMaterial;
  tonicAmber: THREE.MeshStandardMaterial;
  tonicEmerald: THREE.MeshStandardMaterial;
  tonicCobalt: THREE.MeshStandardMaterial;
  chromeSteel: THREE.MeshStandardMaterial;
  castIronDark: THREE.MeshStandardMaterial;
  cameraLensGlass: THREE.MeshStandardMaterial;
  cashRegisterFace: THREE.MeshStandardMaterial;
  velvetJewelTray: THREE.MeshLambertMaterial;
  lanternGlowGlass: THREE.MeshStandardMaterial;
  brassKeyBoard: THREE.MeshLambertMaterial;
  shoeBoxCream: THREE.MeshLambertMaterial;
  wickerBasket: THREE.MeshLambertMaterial;
}

function makeTex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeat = false
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function attachTex<T extends THREE.Material & { map: THREE.Texture | null }>(
  mat: T,
  tex: THREE.CanvasTexture | null,
  regMat: <M extends THREE.Material>(m: M) => M
): T {
  if (tex) {
    mat.map = tex;
    mat.addEventListener('dispose', () => tex.dispose());
  }
  return regMat(mat);
}

// --- PROCEDURAL STOREFRONT TEXTURES ---

function drawTweedTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#6c5c48';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(225,210,185,0.28)';
  ctx.lineWidth = 2;
  for (let y = 0; y < h; y += 8) {
    for (let x = 0; x < w; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 8, y + 4);
      ctx.lineTo(x + 16, y);
      ctx.stroke();
    }
  }
  ctx.fillStyle = 'rgba(42,32,22,0.24)';
  for (let x = 0; x < w; x += 8) ctx.fillRect(x, 0, 1, h);
}

function drawPinstripeTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#222e42';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(215,220,228,0.34)';
  for (let x = 6; x < w; x += 12) ctx.fillRect(x, 0, 1.5, h);
  ctx.fillStyle = 'rgba(12,18,28,0.22)';
  for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
}

function drawHatboxStripedTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#efe5cf';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#8b2e34';
  for (let x = 0; x < w; x += 16) ctx.fillRect(x, 0, 7, h);
  ctx.fillStyle = '#c9a14e';
  ctx.fillRect(0, h * 0.14, w, 5);
  ctx.fillRect(0, h * 0.82, w, 5);
}

function drawNewsprintTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#e5dcc5';
  ctx.fillRect(0, 0, w, h);
  // Masthead banner
  ctx.fillStyle = '#23201b';
  ctx.fillRect(8, 8, w - 16, 16);
  ctx.fillStyle = '#e5dcc5';
  ctx.fillRect(14, 13, w - 28, 6);
  // 3-column print text blocks + halftone photo rectangle
  ctx.fillStyle = '#3a352c';
  ctx.fillRect(8, 30, w * 0.42, 34);
  for (let c = 0; c < 3; c++) {
    const cx = 8 + c * ((w - 16) / 3);
    const cw = (w - 28) / 3;
    for (let y = c === 0 ? 70 : 32; y < h - 8; y += 5) {
      ctx.fillStyle = y % 10 === 0 ? '#4d463a' : '#736a5a';
      ctx.fillRect(cx, y, cw * (y % 15 === 0 ? 0.72 : 0.96), 2);
    }
  }
}

function drawBookCoverDecoTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#263f54';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#d4aa52';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.lineWidth = 2;
  ctx.strokeRect(15, 15, w - 30, h - 30);
  // Art Deco sunburst emblem
  ctx.fillStyle = '#d4aa52';
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.46, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8b2f2a';
  ctx.fillRect(24, h * 0.70, w - 48, 16);
}

function drawCigarBoxTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#8d572d';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#7e2022';
  ctx.fillRect(10, 10, w - 20, h - 20);
  ctx.strokeStyle = '#e0b756';
  ctx.lineWidth = 4;
  ctx.strokeRect(12, 12, w - 24, h - 24);
  ctx.fillStyle = '#f2e4c2';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.5, w * 0.28, h * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#b88b2e';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#7e2022';
  ctx.fillRect(w * 0.34, h * 0.46, w * 0.32, 6);
}

function drawVinylDiscTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#151517';
  ctx.fillRect(0, 0, w, h);
  const cx = w * 0.5;
  const cy = h * 0.5;
  for (let r = w * 0.46; r > w * 0.19; r -= 3.5) {
    ctx.strokeStyle = r % 7 < 3.5 ? 'rgba(90,92,102,0.28)' : 'rgba(25,25,28,0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Crimson-and-gold jazz record center label
  ctx.fillStyle = '#a82c26';
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e2be64';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#111111';
  ctx.beginPath();
  ctx.arc(cx, cy, w * 0.03, 0, Math.PI * 2);
  ctx.fill();
}

function drawVinylSleeveTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  bg: string,
  accentA: string,
  accentB: string
) {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // Bold 1930s modernist jazz geometry
  ctx.fillStyle = accentA;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.35);
  ctx.lineTo(w, h * 0.15);
  ctx.lineTo(w, h * 0.62);
  ctx.lineTo(0, h * 0.82);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = accentB;
  ctx.beginPath();
  ctx.arc(w * 0.62, h * 0.56, w * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2e8cf';
  ctx.fillRect(12, 12, w * 0.56, 10);
  ctx.fillRect(12, 26, w * 0.36, 6);
}

function drawCoffeeBurlapTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#9c7d56';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(72,52,28,0.22)';
  for (let i = 0; i < w; i += 4) ctx.fillRect(i, 0, 1.5, h);
  for (let j = 0; j < h; j += 4) ctx.fillRect(0, j, w, 1.5);
  // Stenciled red-and-black coffee roaster bands
  ctx.fillStyle = '#7c241e';
  ctx.fillRect(0, h * 0.34, w, 8);
  ctx.fillStyle = '#241a14';
  ctx.fillRect(w * 0.18, h * 0.48, w * 0.64, 14);
}

function drawCafeMenuTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#1e2420';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#d4b46c';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, w - 12, h - 12);
  ctx.fillStyle = '#efe7d2';
  ctx.fillRect(24, 18, w - 48, 8);
  for (let y = 38; y < h - 16; y += 14) {
    ctx.fillStyle = '#dcd4be';
    ctx.fillRect(16, y, w * 0.48, 4);
    ctx.fillStyle = '#d4b46c';
    ctx.fillRect(w - 36, y, 20, 4);
  }
}

function drawCakeFrostingTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  sponge: string,
  frost: string,
  drip: string
) {
  ctx.fillStyle = frost;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = sponge;
  ctx.fillRect(0, h * 0.42, w, h * 0.16);
  ctx.fillStyle = drip;
  ctx.fillRect(0, 0, w, h * 0.24);
  for (let x = 8; x < w; x += 18) {
    ctx.beginPath();
    ctx.arc(x, h * 0.24, 7, 0, Math.PI);
    ctx.fill();
  }
}

function drawPaintCanLabelTex(ctx: CanvasRenderingContext2D, w: number, h: number, band: string) {
  ctx.fillStyle = '#dcd9d0';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = band;
  ctx.fillRect(0, h * 0.16, w, h * 0.68);
  ctx.fillStyle = '#f5ecd4';
  ctx.fillRect(10, h * 0.30, w - 20, h * 0.40);
  ctx.fillStyle = band;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.5, h * 0.12, 0, Math.PI * 2);
  ctx.fill();
}

function drawHempRopeTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#b49769';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#735834';
  ctx.lineWidth = 3;
  for (let y = -h; y < h * 2; y += 9) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y + 18);
    ctx.stroke();
  }
}

function drawLifebuoyTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#ece6d8';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#b42c24';
  for (let x = 0; x < w; x += w * 0.25) {
    ctx.fillRect(x, 0, w * 0.10, h);
  }
}

function drawBarberPoleTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(0, 0, w, h);
  ctx.lineWidth = 14;
  for (let i = -h; i < w + h; i += 44) {
    ctx.strokeStyle = '#ba2628';
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.stroke();
    ctx.strokeStyle = '#20457e';
    ctx.beginPath();
    ctx.moveTo(i + 22, 0);
    ctx.lineTo(i + 22 + h, h);
    ctx.stroke();
  }
}

function drawApothecaryLabelTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#f0e7d0';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#2d453a';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 12, w - 16, h - 24);
  ctx.fillStyle = '#7e2524';
  ctx.fillRect(18, h * 0.34, w - 36, 7);
  ctx.fillStyle = '#2d453a';
  ctx.fillRect(24, h * 0.54, w - 48, 4);
  ctx.fillRect(28, h * 0.66, w - 56, 3);
}

function drawCashRegisterFaceTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#b98f3f';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#6f511b';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  // 3 rows of ivory price keys
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 5; c++) {
      ctx.fillStyle = '#f2ead4';
      ctx.beginPath();
      ctx.arc(18 + c * 22, 24 + r * 22, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#473412';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  // Display window strip at bottom
  ctx.fillStyle = '#181410';
  ctx.fillRect(14, h - 24, w - 28, 14);
  ctx.fillStyle = '#f4d984';
  ctx.fillRect(22, h - 20, 26, 6);
  ctx.fillRect(58, h - 20, 34, 6);
}

function drawWickerTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#b78b4c';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#8b632e';
  for (let y = 0; y < h; y += 8) {
    for (let x = 0; x < w; x += 16) {
      ctx.fillRect(x + ((y / 8) % 2) * 8, y, 7, 4);
    }
  }
}

export function createStorefrontGoodsMaterials(
  regMat: <T extends THREE.Material>(m: T) => T
): StorefrontGoodsMaterials {
  const tweedTex = makeTex(128, 128, drawTweedTex, true);
  const pinstripeTex = makeTex(128, 128, drawPinstripeTex, true);
  const hatboxTex = makeTex(128, 128, drawHatboxStripedTex, true);
  const newsTex = makeTex(128, 128, drawNewsprintTex);
  const bookCoverTex = makeTex(128, 160, drawBookCoverDecoTex);
  const cigarTex = makeTex(128, 96, drawCigarBoxTex);
  const vinylDiscTex = makeTex(128, 128, drawVinylDiscTex);
  const sleeveATex = makeTex(128, 128, (ctx, w, h) =>
    drawVinylSleeveTex(ctx, w, h, '#1d2d44', '#c95c2d', '#e4bf5c')
  );
  const sleeveBTex = makeTex(128, 128, (ctx, w, h) =>
    drawVinylSleeveTex(ctx, w, h, '#2c1e2f', '#3d7c6b', '#d9a44b')
  );
  const burlapTex = makeTex(128, 128, drawCoffeeBurlapTex, true);
  const menuTex = makeTex(128, 160, drawCafeMenuTex);
  const cakeBerryTex = makeTex(128, 96, (ctx, w, h) =>
    drawCakeFrostingTex(ctx, w, h, '#d7aa6b', '#f6efe0', '#a92c3e')
  );
  const cakeChocTex = makeTex(128, 96, (ctx, w, h) =>
    drawCakeFrostingTex(ctx, w, h, '#7a4b2a', '#4a2919', '#2b160d')
  );
  const paintRedTex = makeTex(128, 96, (ctx, w, h) => drawPaintCanLabelTex(ctx, w, h, '#a62d28'));
  const paintGreenTex = makeTex(128, 96, (ctx, w, h) => drawPaintCanLabelTex(ctx, w, h, '#2b613f'));
  const paintBlueTex = makeTex(128, 96, (ctx, w, h) => drawPaintCanLabelTex(ctx, w, h, '#2c4f78'));
  const paintGoldTex = makeTex(128, 96, (ctx, w, h) => drawPaintCanLabelTex(ctx, w, h, '#c99330'));
  const ropeTex = makeTex(128, 128, drawHempRopeTex, true);
  const buoyTex = makeTex(128, 64, drawLifebuoyTex, true);
  const barberTex = makeTex(128, 128, drawBarberPoleTex, true);
  const apothTex = makeTex(128, 96, drawApothecaryLabelTex);
  const regFaceTex = makeTex(128, 112, drawCashRegisterFaceTex);
  const wickerTex = makeTex(128, 128, drawWickerTex, true);

  return {
    tweedHerringbone: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), tweedTex, regMat),
    woolPinstripe: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), pinstripeTex, regMat),
    fabricBurgundyRoll: regMat(new THREE.MeshLambertMaterial({ color: 0x76262c })),
    hatboxStriped: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), hatboxTex, regMat),
    leatherOxblood: regMat(new THREE.MeshStandardMaterial({ color: 0x5c201e, roughness: 0.34, metalness: 0.08 })),
    leatherTan: regMat(new THREE.MeshStandardMaterial({ color: 0x9b6232, roughness: 0.42, metalness: 0.06 })),
    leatherBlack: regMat(new THREE.MeshStandardMaterial({ color: 0x1e1d20, roughness: 0.32, metalness: 0.12 })),
    newsprintSheet: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), newsTex, regMat),
    bookCoverDeco: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), bookCoverTex, regMat),
    cigarBoxLabel: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), cigarTex, regMat),
    vinylDiscBlack: attachTex(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24, metalness: 0.22 }),
      vinylDiscTex,
      regMat
    ),
    vinylSleeveA: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), sleeveATex, regMat),
    vinylSleeveB: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), sleeveBTex, regMat),
    coffeeBurlap: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), burlapTex, regMat),
    cafeMenuBoard: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), menuTex, regMat),
    cakeBerryFrosting: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), cakeBerryTex, regMat),
    cakeChocolate: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), cakeChocTex, regMat),
    pastryBoxPink: regMat(new THREE.MeshLambertMaterial({ color: 0xdfb7b4 })),
    paintCanRed: attachTex(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.32 }),
      paintRedTex,
      regMat
    ),
    paintCanGreen: attachTex(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.32 }),
      paintGreenTex,
      regMat
    ),
    paintCanBlue: attachTex(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.32 }),
      paintBlueTex,
      regMat
    ),
    paintCanGold: attachTex(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.32 }),
      paintGoldTex,
      regMat
    ),
    hempRope: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), ropeTex, regMat),
    lifebuoyStripe: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), buoyTex, regMat),
    barberPoleStripe: attachTex(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0.08 }),
      barberTex,
      regMat
    ),
    apothecaryLabel: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), apothTex, regMat),
    tonicRuby: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xa8202c,
        roughness: 0.14,
        metalness: 0.08,
        emissive: 0x4a0b12,
        emissiveIntensity: 0.26,
      })
    ),
    tonicAmber: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xc97b22,
        roughness: 0.14,
        metalness: 0.08,
        emissive: 0x4d2c08,
        emissiveIntensity: 0.26,
      })
    ),
    tonicEmerald: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x208556,
        roughness: 0.14,
        metalness: 0.08,
        emissive: 0x0c3e26,
        emissiveIntensity: 0.26,
      })
    ),
    tonicCobalt: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x26589c,
        roughness: 0.14,
        metalness: 0.08,
        emissive: 0x0d2248,
        emissiveIntensity: 0.24,
      })
    ),
    chromeSteel: regMat(new THREE.MeshStandardMaterial({ color: 0xcad0d6, roughness: 0.22, metalness: 0.78 })),
    castIronDark: regMat(new THREE.MeshStandardMaterial({ color: 0x2a2d32, roughness: 0.56, metalness: 0.55 })),
    cameraLensGlass: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b6e8a,
        roughness: 0.08,
        metalness: 0.40,
        emissive: 0x0d202e,
        emissiveIntensity: 0.25,
      })
    ),
    cashRegisterFace: attachTex(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.30, metalness: 0.58 }),
      regFaceTex,
      regMat
    ),
    velvetJewelTray: regMat(new THREE.MeshLambertMaterial({ color: 0x4f1924 })),
    lanternGlowGlass: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe2a2,
        roughness: 0.20,
        emissive: 0xc98324,
        emissiveIntensity: 0.55,
      })
    ),
    brassKeyBoard: regMat(new THREE.MeshLambertMaterial({ color: 0x252e3a })),
    shoeBoxCream: regMat(new THREE.MeshLambertMaterial({ color: 0xdccdb3 })),
    wickerBasket: attachTex(new THREE.MeshLambertMaterial({ color: 0xffffff }), wickerTex, regMat),
  };
}

// =========================================================================
// REUSABLE SCULPTED MERCHANDISE MODEL BUILDERS (LOW-POLY, REPEATED CLEANLY!)
// =========================================================================

function addCashRegister(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  outZ: -1 | 1
) {
  const rotY = outZ > 0 ? 0 : Math.PI;
  const s = outZ;
  // Heavy wooden/brass drawer base + arched ornate brass body
  p.addMesh(new THREE.BoxGeometry(0.46, 0.11, 0.38), x, yBase + 0.056, z, pm.polishedBrass, 0, rotY, 0);
  p.addMesh(new THREE.BoxGeometry(0.42, 0.24, 0.30), x, yBase + 0.23, z - s * 0.02, pm.polishedBrass, 0, rotY, 0);
  // Sloped keybed faceplate with procedural ivory key rows & price display (baked tilt -> works at any rotY!)
  const keyGeo = new THREE.BoxGeometry(0.38, 0.20, 0.06);
  keyGeo.rotateX(-0.38);
  p.addMesh(keyGeo, x, yBase + 0.21, z + s * 0.135, gm.cashRegisterFace, 0, rotY, 0);
  // Drawer handle + side crank + top brass marquee hood
  p.addMesh(new THREE.BoxGeometry(0.14, 0.026, 0.026), x, yBase + 0.056, z + s * 0.20, gm.chromeSteel, 0, rotY, 0);
  p.addMesh(new THREE.BoxGeometry(0.28, 0.07, 0.14), x, yBase + 0.385, z - s * 0.04, pm.polishedBrass, 0, rotY, 0);
}

function addTailorMannequin(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  coatMat: THREE.Material,
  scale = 1.0
) {
  // Turned wood tripod pedestal + pole
  p.addMesh(new THREE.CylinderGeometry(0.10 * scale, 0.15 * scale, 0.04 * scale, 8), x, yBase + 0.02 * scale, z, pm.polishedBrass);
  p.addMesh(new THREE.CylinderGeometry(0.018 * scale, 0.022 * scale, 0.34 * scale, 6), x, yBase + 0.20 * scale, z, pm.polishedBrass);
  // Sculpted tailored torso (hips, waist, broad shoulders + neck finial)
  p.addMesh(new THREE.CylinderGeometry(0.10 * scale, 0.135 * scale, 0.20 * scale, 8), x, yBase + 0.44 * scale, z, coatMat);
  p.addMesh(new THREE.CylinderGeometry(0.165 * scale, 0.105 * scale, 0.28 * scale, 8), x, yBase + 0.68 * scale, z, coatMat);
  p.addMesh(new THREE.CylinderGeometry(0.048 * scale, 0.055 * scale, 0.08 * scale, 7), x, yBase + 0.85 * scale, z, pm.pillowLinen);
  p.addMesh(new THREE.SphereGeometry(0.042 * scale, 7, 5), x, yBase + 0.91 * scale, z, pm.polishedBrass);
}

function addFabricBolt(
  p: HouseholdPropPlacer,
  x: number,
  yBase: number,
  z: number,
  mat: THREE.Material,
  rotY = 0,
  upright = false,
  scale = 1.0
) {
  if (upright) {
    p.addMesh(new THREE.CylinderGeometry(0.075 * scale, 0.075 * scale, 0.34 * scale, 9), x, yBase + 0.171 * scale, z, mat);
  } else {
    const g = new THREE.CylinderGeometry(0.068 * scale, 0.068 * scale, 0.34 * scale, 9);
    g.rotateZ(Math.PI * 0.5);
    p.addMesh(g, x, yBase + 0.070 * scale, z, mat, 0, rotY, 0);
  }
}

function addPocketWatchStand(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  facingRotY: number,
  scale = 1.0
) {
  const c = Math.cos(facingRotY);
  const s = Math.sin(facingRotY);
  p.addMesh(new THREE.BoxGeometry(0.16 * scale, 0.03 * scale, 0.12 * scale), x, yBase + 0.016 * scale, z, gm.velvetJewelTray, 0, facingRotY, 0);
  const caseGeo = new THREE.CylinderGeometry(0.055 * scale, 0.055 * scale, 0.022 * scale, 8);
  caseGeo.rotateX(Math.PI * 0.5);
  p.addMesh(caseGeo, x, yBase + 0.092 * scale, z, pm.polishedBrass, 0, facingRotY, 0);
  p.addMesh(
    new THREE.CircleGeometry(0.046 * scale, 8),
    x + s * 0.013 * scale,
    yBase + 0.092 * scale,
    z + c * 0.013 * scale,
    pm.clockFace,
    0,
    facingRotY,
    0
  );
  // Crown stem & loop atop watch
  p.addMesh(new THREE.TorusGeometry(0.016 * scale, 0.004 * scale, 4, 7), x, yBase + 0.158 * scale, z, pm.polishedBrass, 0, facingRotY, 0);
}

function addTonicBottle(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  glassMat: THREE.Material,
  scale = 1.0
) {
  const bh = 0.155 * scale;
  p.addMesh(new THREE.CylinderGeometry(0.036 * scale, 0.040 * scale, bh, 6), x, yBase + bh * 0.5 + 0.001, z, glassMat);
  // Open-ended parchment label band proud of bottle waist (zero hidden caps!)
  p.addMesh(new THREE.CylinderGeometry(0.039 * scale, 0.040 * scale, bh * 0.44, 6, 1, true), x, yBase + bh * 0.52, z, gm.apothecaryLabel);
  // Tapered bottle neck + brass stopper
  p.addMesh(new THREE.CylinderGeometry(0.014 * scale, 0.034 * scale, 0.068 * scale, 6), x, yBase + bh + 0.035 * scale, z, glassMat);
  p.addMesh(new THREE.CylinderGeometry(0.018 * scale, 0.013 * scale, 0.022 * scale, 6), x, yBase + bh + 0.080 * scale, z, pm.polishedBrass);
}

function addVintageCamera(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  facingRotY: number,
  scale = 1.0
) {
  const c = Math.cos(facingRotY);
  const s = Math.sin(facingRotY);
  // Leatherette box body + chrome top plate
  p.addMesh(new THREE.BoxGeometry(0.18 * scale, 0.13 * scale, 0.12 * scale), x, yBase + 0.066 * scale, z, gm.leatherBlack, 0, facingRotY, 0);
  p.addMesh(new THREE.BoxGeometry(0.184 * scale, 0.028 * scale, 0.124 * scale), x, yBase + 0.138 * scale, z, gm.chromeSteel, 0, facingRotY, 0);
  // Protruding metallic lens barrel & sapphire glass element
  const barrel = new THREE.CylinderGeometry(0.042 * scale, 0.048 * scale, 0.075 * scale, 8);
  barrel.rotateX(Math.PI * 0.5);
  p.addMesh(barrel, x + s * 0.085 * scale, yBase + 0.068 * scale, z + c * 0.085 * scale, gm.chromeSteel, 0, facingRotY, 0);
  const lens = new THREE.CylinderGeometry(0.034 * scale, 0.034 * scale, 0.012 * scale, 8);
  lens.rotateX(Math.PI * 0.5);
  p.addMesh(lens, x + s * 0.124 * scale, yBase + 0.068 * scale, z + c * 0.124 * scale, gm.cameraLensGlass, 0, facingRotY, 0);
  // Viewfinder knob
  p.addMesh(new THREE.CylinderGeometry(0.016 * scale, 0.016 * scale, 0.022 * scale, 6), x - c * 0.055 * scale, yBase + 0.162 * scale, z + s * 0.055 * scale, pm.polishedBrass);
}

function addPaintCan(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  x: number,
  yBase: number,
  z: number,
  labelMat: THREE.Material,
  scale = 1.0
) {
  const h = 0.21 * scale;
  const r = 0.082 * scale;
  p.addMesh(new THREE.CylinderGeometry(r, r, h, 7), x, yBase + h * 0.5 + 0.001, z, labelMat);
  p.addMesh(new THREE.CylinderGeometry(r * 1.04, r * 1.04, 0.018 * scale, 7), x, yBase + h + 0.009 * scale, z, gm.chromeSteel);
}

function addCigarBox(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  x: number,
  yBase: number,
  z: number,
  rotY = 0,
  openLid = false,
  scale = 1.0
) {
  p.addMesh(new THREE.BoxGeometry(0.24 * scale, 0.065 * scale, 0.17 * scale), x, yBase + 0.034 * scale, z, gm.cigarBoxLabel, 0, rotY, 0);
  if (openLid) {
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    // Hinged lid tilted open at rear (baked local tilt -> opens cleanly at all 4 facings!) + 4 rolled cigars nestled inside
    const lidGeo = new THREE.BoxGeometry(0.24 * scale, 0.014 * scale, 0.16 * scale);
    lidGeo.rotateX(-1.22);
    p.addMesh(
      lidGeo,
      x - s * 0.10 * scale,
      yBase + 0.135 * scale,
      z - c * 0.10 * scale,
      gm.cigarBoxLabel,
      0,
      rotY,
      0
    );
    for (let ci = -1.5; ci <= 1.5; ci += 1) {
      const cg = new THREE.CylinderGeometry(0.011 * scale, 0.011 * scale, 0.13 * scale, 6);
      cg.rotateX(Math.PI * 0.5);
      p.addMesh(cg, x + c * (ci * 0.036 * scale), yBase + 0.072 * scale, z - s * (ci * 0.036 * scale), gm.leatherTan, 0, rotY, 0);
    }
  }
}

function addSmokingPipe(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  rotY = 0,
  scale = 1.0
) {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // Stand base + carved briar bowl + brass ring + curved black vulcanite stem
  p.addMesh(new THREE.BoxGeometry(0.16 * scale, 0.018 * scale, 0.06 * scale), x, yBase + 0.010 * scale, z, gm.leatherTan, 0, rotY, 0);
  p.addMesh(new THREE.CylinderGeometry(0.028 * scale, 0.022 * scale, 0.062 * scale, 8), x - c * 0.045 * scale, yBase + 0.052 * scale, z + s * 0.045 * scale, gm.leatherOxblood);
  const stem = new THREE.CylinderGeometry(0.008 * scale, 0.012 * scale, 0.13 * scale, 6);
  stem.rotateZ(Math.PI * 0.5 + 0.18);
  p.addMesh(stem, x + c * 0.025 * scale, yBase + 0.046 * scale, z - s * 0.025 * scale, gm.leatherBlack, 0, rotY, 0);
  p.addMesh(new THREE.CylinderGeometry(0.015 * scale, 0.015 * scale, 0.014 * scale, 7), x - c * 0.012 * scale, yBase + 0.038 * scale, z + s * 0.012 * scale, pm.polishedBrass);
}

function addTieredCake(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  cakeMat: THREE.Material,
  twoTier = true,
  scale = 1.0
) {
  // Pedestal platter
  p.addMesh(new THREE.CylinderGeometry(0.05 * scale, 0.075 * scale, 0.05 * scale, 8), x, yBase + 0.026 * scale, z, pm.porcelainFloral);
  p.addMesh(new THREE.CylinderGeometry(0.16 * scale, 0.14 * scale, 0.018 * scale, 10), x, yBase + 0.060 * scale, z, pm.porcelainFloral);
  // Lower sponge/frosted tier
  p.addMesh(new THREE.CylinderGeometry(0.13 * scale, 0.135 * scale, 0.11 * scale, 10), x, yBase + 0.125 * scale, z, cakeMat);
  if (twoTier) {
    p.addMesh(new THREE.CylinderGeometry(0.088 * scale, 0.092 * scale, 0.09 * scale, 10), x, yBase + 0.226 * scale, z, cakeMat);
    p.addMesh(new THREE.SphereGeometry(0.022 * scale, 6, 5), x, yBase + 0.285 * scale, z, pm.fruitApple);
  }
}

function addBreadBasket(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  rotY = 0,
  scale = 1.0
) {
  p.addMesh(new THREE.CylinderGeometry(0.15 * scale, 0.11 * scale, 0.11 * scale, 9), x, yBase + 0.056 * scale, z, gm.wickerBasket);
  // Two golden sourdough boules nestled in the wicker basket
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  for (const off of [-0.05, 0.05]) {
    const loaf = new THREE.SphereGeometry(0.072 * scale, 8, 6);
    loaf.scale(1.25, 0.78, 0.92);
    p.addMesh(loaf, x + c * off * scale, yBase + 0.125 * scale, z - s * off * scale, pm.breadCrust, 0, rotY + off * 4, 0);
  }
}

function addShoePair(
  p: HouseholdPropPlacer,
  x: number,
  yBase: number,
  z: number,
  leatherMat: THREE.Material,
  soleMat: THREE.Material,
  facingRotY: number,
  boot = false,
  scale = 1.0
) {
  const c = Math.cos(facingRotY);
  const s = Math.sin(facingRotY);
  for (const side of [-1, 1] as const) {
    const sx = x + c * (side * 0.068 * scale);
    const sz = z - s * (side * 0.068 * scale);
    // Sole + sculpted upper vamp + rounded toe + optional laced boot shaft
    p.addMesh(new THREE.BoxGeometry(0.088 * scale, 0.022 * scale, 0.24 * scale), sx, yBase + 0.012 * scale, sz, soleMat, 0, facingRotY, 0);
    p.addMesh(new THREE.BoxGeometry(0.082 * scale, 0.062 * scale, 0.17 * scale), sx - s * 0.02 * scale, yBase + 0.054 * scale, sz - c * 0.02 * scale, leatherMat, 0, facingRotY, 0);
    const toe = new THREE.SphereGeometry(0.044 * scale, 7, 5);
    toe.scale(0.95, 0.68, 1.35);
    p.addMesh(toe, sx + s * 0.068 * scale, yBase + 0.046 * scale, sz + c * 0.068 * scale, leatherMat, 0, facingRotY, 0);
    if (boot) {
      p.addMesh(
        new THREE.CylinderGeometry(0.042 * scale, 0.046 * scale, 0.14 * scale, 7),
        sx - s * 0.052 * scale,
        yBase + 0.145 * scale,
        sz - c * 0.052 * scale,
        leatherMat
      );
    }
  }
}

function addHurricaneLantern(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  scale = 1.0
) {
  // Brass fuel reservoir base + glowing glass chimney + brass hood & bail loop
  p.addMesh(new THREE.CylinderGeometry(0.056 * scale, 0.072 * scale, 0.065 * scale, 6), x, yBase + 0.034 * scale, z, pm.polishedBrass);
  p.addMesh(new THREE.CylinderGeometry(0.044 * scale, 0.048 * scale, 0.135 * scale, 6), x, yBase + 0.134 * scale, z, gm.lanternGlowGlass);
  p.addMesh(new THREE.CylinderGeometry(0.028 * scale, 0.062 * scale, 0.048 * scale, 6), x, yBase + 0.226 * scale, z, pm.polishedBrass);
  p.addMesh(new THREE.TorusGeometry(0.032 * scale, 0.006 * scale, 4, 7), x, yBase + 0.272 * scale, z, pm.polishedBrass);
}

function addGramophone(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  woodMat: THREE.Material,
  x: number,
  yBase: number,
  z: number,
  facingRotY: number,
  scale = 1.0
) {
  const c = Math.cos(facingRotY);
  const s = Math.sin(facingRotY);
  // Mahogany turntable cabinet + spinning black grooved vinyl platter
  p.addMesh(new THREE.BoxGeometry(0.32 * scale, 0.14 * scale, 0.32 * scale), x, yBase + 0.071 * scale, z, woodMat, 0, facingRotY, 0);
  p.addMesh(new THREE.CylinderGeometry(0.13 * scale, 0.13 * scale, 0.012 * scale, 10), x, yBase + 0.150 * scale, z, gm.vinylDiscBlack);
  // Brass gooseneck + iconic flared morning-glory brass acoustic horn!
  p.addMesh(new THREE.CylinderGeometry(0.018 * scale, 0.024 * scale, 0.18 * scale, 6), x - s * 0.11 * scale, yBase + 0.23 * scale, z - c * 0.11 * scale, pm.polishedBrass);
  const horn = new THREE.CylinderGeometry(0.165 * scale, 0.024 * scale, 0.28 * scale, 9);
  horn.rotateX(Math.PI * 0.36);
  p.addMesh(horn, x + s * 0.01 * scale, yBase + 0.38 * scale, z + c * 0.01 * scale, pm.polishedBrass, 0, facingRotY, 0);
}

function addHatOnStand(
  p: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  feltMat: THREE.Material,
  bandMat: THREE.Material,
  withStand = true,
  scale = 1.0
) {
  let hatY = yBase + 0.002;
  if (withStand) {
    p.addMesh(new THREE.CylinderGeometry(0.042 * scale, 0.062 * scale, 0.022 * scale, 6), x, yBase + 0.012 * scale, z, pm.polishedBrass);
    p.addMesh(new THREE.CylinderGeometry(0.012 * scale, 0.016 * scale, 0.22 * scale, 5), x, yBase + 0.13 * scale, z, pm.polishedBrass);
    hatY = yBase + 0.235 * scale;
  }
  // Wide sculpted brim + ribbon band + domed fedora/cloche crown
  p.addMesh(new THREE.CylinderGeometry(0.165 * scale, 0.175 * scale, 0.016 * scale, 8), x, hatY + 0.008 * scale, z, feltMat);
  p.addMesh(new THREE.CylinderGeometry(0.100 * scale, 0.104 * scale, 0.032 * scale, 8), x, hatY + 0.032 * scale, z, bandMat);
  p.addMesh(new THREE.CylinderGeometry(0.088 * scale, 0.098 * scale, 0.095 * scale, 8), x, hatY + 0.095 * scale, z, feltMat);
}

function addBrassPadlock(
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  x: number,
  yBase: number,
  z: number,
  facingRotY: number,
  scale = 1.0
) {
  p.addMesh(new THREE.BoxGeometry(0.095 * scale, 0.105 * scale, 0.042 * scale), x, yBase + 0.054 * scale, z, pm.polishedBrass, 0, facingRotY, 0);
  p.addMesh(new THREE.TorusGeometry(0.034 * scale, 0.009 * scale, 4, 7, Math.PI), x, yBase + 0.108 * scale, z, gm.chromeSteel, 0, facingRotY, 0);
}

function addShipWheel(
  p: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  woodMat: THREE.Material,
  x: number,
  yBase: number,
  z: number,
  facingRotY: number,
  scale = 1.0
) {
  // Pedestal foot + spoked wooden ship's wheel facing outward
  p.addMesh(new THREE.BoxGeometry(0.28 * scale, 0.04 * scale, 0.16 * scale), x, yBase + 0.021 * scale, z, woodMat, 0, facingRotY, 0);
  const wheelY = yBase + 0.36 * scale;
  p.addMesh(new THREE.TorusGeometry(0.24 * scale, 0.024 * scale, 6, 12), x, wheelY, z, woodMat, 0, facingRotY, 0);
  const hub = new THREE.CylinderGeometry(0.055 * scale, 0.055 * scale, 0.06 * scale, 8);
  hub.rotateX(Math.PI * 0.5);
  p.addMesh(hub, x, wheelY, z, pm.polishedBrass, 0, facingRotY, 0);
  for (let i = 0; i < 4; i++) {
    const sp = new THREE.CylinderGeometry(0.014 * scale, 0.014 * scale, 0.64 * scale, 6);
    sp.rotateZ((i * Math.PI) / 4);
    p.addMesh(sp, x, wheelY, z, woodMat, 0, facingRotY, 0);
  }
}

// =========================================================================
// OPEN-BAY WOODEN DISPLAY SHELVING FRAMES (ZERO SOLID-BOX CLIPPING!)
// =========================================================================

export interface StorefrontShopParams {
  shopIdx: number; // 0..15 matching STOREFRONT_SHOPS
  sx: number;
  zCenter: number;
  frontWallZ: number;
  rearWallZ: number;
  wallT: number;
  shopW: number;
  shopFloorY: number;
  outZ: -1 | 1;
  inZ: -1 | 1;
  mats: MaterialLibrary;
  propMats: HouseholdPropMaterials;
  goodsMats: StorefrontGoodsMaterials;
  woodMat: THREE.Material;
  floorMat: THREE.Material;
  glassMat: THREE.Material;
  placer: HouseholdPropPlacer;
  pushIntBox: (
    bw: number,
    bh: number,
    bd: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    refU?: number,
    rotX?: number,
    rotY?: number,
    rotZ?: number,
    castLightShadow?: boolean
  ) => void;
}

/**
 * Populates a single repeated item slot on a shelf ledge at `(x, shelfTopY, z)` facing `facingRotY`
 * with store-specific detailed 3D models & procedural textures for each of the 16 shops.
 */
function placeShopShelfItem(
  shopIdx: number,
  slotIdx: number,
  rowIdx: number,
  x: number,
  y: number,
  z: number,
  facingRotY: number,
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  woodMat: THREE.Material
) {
  const c = Math.cos(facingRotY);
  const s = Math.sin(facingRotY);
  const alt = (slotIdx + rowIdx) % 3;

  switch (shopIdx) {
    case 0: {
      // H. Vance & Sons — Clothiers · Tailors: rolled fabric bolts & folded tailored shirts
      const clothMats = [gm.tweedHerringbone, gm.woolPinstripe, gm.fabricBurgundyRoll, pm.pillowTartanOchre];
      const mat = clothMats[(slotIdx + rowIdx * 2) % clothMats.length];
      if (rowIdx % 2 === 0) {
        addFabricBolt(p, x, y, z, mat, facingRotY, false, 1.0);
        addFabricBolt(p, x, y + 0.138, z, clothMats[(slotIdx + rowIdx + 1) % clothMats.length], facingRotY, false, 0.92);
      } else {
        // Neat stacked folded shirts / collared boxes
        p.addMesh(new THREE.BoxGeometry(0.32, 0.065, 0.24), x, y + 0.034, z, pm.pillowLinen, 0, facingRotY, 0);
        p.addMesh(new THREE.BoxGeometry(0.30, 0.062, 0.23), x, y + 0.102, z, mat, 0, facingRotY + 0.06, 0);
        p.addMesh(new THREE.BoxGeometry(0.28, 0.058, 0.22), x, y + 0.166, z, pm.pillowLinen, 0, facingRotY - 0.05, 0);
      }
      break;
    }
    case 1: {
      // Blackwood Pawn — Loans · Watches · Jewelry: pocket watch stands, velvet ring boxes & brass curios
      if (alt === 0) {
        addPocketWatchStand(p, gm, pm, x, y, z, facingRotY, 1.05);
      } else if (alt === 1) {
        // Velvet ring box + gleaming brass goblet/trophy
        p.addMesh(new THREE.BoxGeometry(0.14, 0.075, 0.12), x - c * 0.09, y + 0.039, z + s * 0.09, gm.velvetJewelTray, 0, facingRotY, 0);
        p.addMesh(new THREE.SphereGeometry(0.022, 6, 5), x - c * 0.09, y + 0.092, z + s * 0.09, pm.polishedBrass);
        p.addMesh(new THREE.CylinderGeometry(0.052, 0.032, 0.14, 8), x + c * 0.09, y + 0.11, z - s * 0.09, pm.polishedBrass);
        p.addMesh(new THREE.CylinderGeometry(0.026, 0.044, 0.042, 8), x + c * 0.09, y + 0.022, z - s * 0.09, pm.polishedBrass);
      } else {
        addCandlestick(p, pm, x - c * 0.08, y, z + s * 0.08, { candleH: 0.10, scale: 0.78, lit: false });
        addPocketWatchStand(p, gm, pm, x + c * 0.10, y, z - s * 0.10, facingRotY, 0.88);
      }
      break;
    }
    case 2: {
      // Midnight Press — Books · Periodicals: multi-spine hardcover rows, featured Art Deco covers & newspaper bundles
      if (alt === 0) {
        p.addMesh(
          new THREE.BoxGeometry(0.42, 0.26, 0.22),
          x,
          y + 0.132,
          z,
          (slotIdx + rowIdx) % 2 === 0 ? pm.bookSpinesA : pm.bookSpinesB,
          0,
          facingRotY,
          0
        );
      } else if (alt === 1) {
        // Upright featured illustrated book cover (baked lean -> works on both rear and side shelves!) + stacked periodicals
        const cov = new THREE.BoxGeometry(0.18, 0.25, 0.032);
        cov.rotateX(-0.14);
        p.addMesh(cov, x - c * 0.08, y + 0.126, z + s * 0.08, gm.bookCoverDeco, 0, facingRotY, 0);
        p.addMesh(new THREE.BoxGeometry(0.20, 0.12, 0.22), x + c * 0.12, y + 0.062, z - s * 0.12, gm.newsprintSheet, 0, facingRotY, 0);
      } else {
        addBookStack(p, pm, x, y, z, [gm.bookCoverDeco, pm.ceramicCobalt, pm.ceramicTerracotta], 1.05);
      }
      break;
    }
    case 3: {
      // A. Korman — Apothecary · Tonics: glowing colored glass tonic bottles & porcelain ointment jars
      const glassMats = [gm.tonicEmerald, gm.tonicAmber, gm.tonicRuby, gm.tonicCobalt];
      addTonicBottle(p, gm, pm, x - c * 0.10, y, z + s * 0.10, glassMats[(slotIdx + rowIdx) % 4], 1.04);
      if (alt === 1) {
        // Porcelain apothecary ointment jar with brass lid
        p.addMesh(new THREE.CylinderGeometry(0.056, 0.056, 0.135, 7), x + c * 0.09, y + 0.069, z - s * 0.09, pm.porcelainFloral);
        p.addMesh(new THREE.CylinderGeometry(0.060, 0.060, 0.024, 7), x + c * 0.09, y + 0.148, z - s * 0.09, pm.polishedBrass);
      } else {
        addTonicBottle(p, gm, pm, x + c * 0.10, y, z - s * 0.10, glassMats[(slotIdx + rowIdx + 1) % 4], 0.92);
      }
      break;
    }
    case 4: {
      // Crescent Optics — Cameras · Lenses: vintage cameras, brass binoculars & yellow/red film canisters
      if (alt === 0 || alt === 2) {
        addVintageCamera(p, gm, pm, x - c * 0.06, y, z + s * 0.06, facingRotY, 0.95);
        p.addMesh(new THREE.CylinderGeometry(0.028, 0.028, 0.085, 8), x + c * 0.14, y + 0.044, z - s * 0.14, gm.paintCanGold);
      } else {
        // Twin-barrel brass & leather binoculars + stacked film boxes
        for (const bo of [-0.045, 0.045]) {
          const tube = new THREE.CylinderGeometry(0.032, 0.024, 0.15, 8);
          tube.rotateX(Math.PI * 0.5);
          p.addMesh(tube, x + c * bo, y + 0.044, z - s * bo, gm.leatherBlack, 0, facingRotY, 0);
          const rim = new THREE.CylinderGeometry(0.034, 0.034, 0.016, 8);
          rim.rotateX(Math.PI * 0.5);
          p.addMesh(rim, x + c * bo + s * 0.075, y + 0.044, z - s * bo + c * 0.075, pm.polishedBrass, 0, facingRotY, 0);
        }
        p.addMesh(new THREE.BoxGeometry(0.11, 0.07, 0.09), x + c * 0.16, y + 0.037, z - s * 0.16, gm.paintCanRed, 0, facingRotY, 0);
      }
      break;
    }
    case 5: {
      // Mercer Hardware — Tools · Ironmongery: labeled enamel paint cans, iron hammers & wooden bolt crates
      const canMats = [gm.paintCanRed, gm.paintCanGreen, gm.paintCanBlue, gm.paintCanGold];
      if (alt === 0 || alt === 1) {
        addPaintCan(p, gm, x - c * 0.11, y, z + s * 0.11, canMats[(slotIdx + rowIdx) % 4], 0.96);
        addPaintCan(p, gm, x + c * 0.11, y, z - s * 0.11, canMats[(slotIdx + rowIdx + 2) % 4], 0.90);
      } else {
        // Wooden bolt crate + cast-iron hammer resting atop
        p.addMesh(new THREE.BoxGeometry(0.32, 0.15, 0.22), x, y + 0.077, z, woodMat, 0, facingRotY, 0);
        const handle = new THREE.CylinderGeometry(0.013, 0.015, 0.28, 6);
        handle.rotateZ(Math.PI * 0.5);
        p.addMesh(handle, x, y + 0.172, z, gm.leatherTan, 0, facingRotY + 0.18, 0);
        p.addMesh(new THREE.BoxGeometry(0.048, 0.048, 0.10), x + c * 0.10, y + 0.178, z - s * 0.10, gm.castIronDark, 0, facingRotY + 0.18, 0);
      }
      break;
    }
    case 6: {
      // B. Aldrich — Tobacconist · Pipes: ornate cedar cigar boxes, tobacco tins & briar smoking pipes
      if (alt === 0) {
        addCigarBox(p, gm, x, y, z, facingRotY, false, 1.0);
        addCigarBox(p, gm, x, y + 0.068, z, facingRotY + 0.08, false, 0.94);
      } else if (alt === 1) {
        addSmokingPipe(p, gm, pm, x - c * 0.06, y, z + s * 0.06, facingRotY, 1.15);
        p.addMesh(new THREE.CylinderGeometry(0.056, 0.056, 0.145, 9), x + c * 0.14, y + 0.074, z - s * 0.14, gm.paintCanRed);
        p.addMesh(new THREE.CylinderGeometry(0.060, 0.060, 0.022, 9), x + c * 0.14, y + 0.158, z - s * 0.14, pm.polishedBrass);
      } else {
        addCigarBox(p, gm, x, y, z, facingRotY, true, 0.96);
      }
      break;
    }
    case 7: {
      // Delmonico Bakery — Bread · Pastry: crusted sourdough baskets, frosted cakes & pink-ribbon pastry boxes
      if (alt === 0) {
        addBreadBasket(p, gm, pm, x, y, z, facingRotY, 1.05);
      } else if (alt === 1) {
        addTieredCake(p, gm, pm, x, y, z, (slotIdx + rowIdx) % 2 === 0 ? gm.cakeBerryFrosting : gm.cakeChocolate, false, 0.92);
      } else {
        p.addMesh(new THREE.BoxGeometry(0.28, 0.11, 0.22), x, y + 0.057, z, gm.pastryBoxPink, 0, facingRotY, 0);
        p.addMesh(new THREE.BoxGeometry(0.29, 0.018, 0.032), x, y + 0.116, z, pm.polishedBrass, 0, facingRotY, 0);
        p.addMesh(new THREE.BoxGeometry(0.24, 0.095, 0.19), x, y + 0.168, z, gm.pastryBoxPink, 0, facingRotY - 0.10, 0);
      }
      break;
    }
    case 8: {
      // G. Ferrari — Cobbler · Leather: sculpted pairs of leather oxfords/boots & stacked cream shoeboxes
      const leathers = [gm.leatherOxblood, gm.leatherTan, gm.leatherBlack];
      if (rowIdx % 2 === 0) {
        addShoePair(p, x, y, z, leathers[(slotIdx + rowIdx) % 3], gm.castIronDark, facingRotY, slotIdx % 2 === 1, 0.98);
      } else {
        p.addMesh(new THREE.BoxGeometry(0.32, 0.12, 0.21), x, y + 0.062, z, gm.shoeBoxCream, 0, facingRotY, 0);
        p.addMesh(new THREE.BoxGeometry(0.33, 0.026, 0.22), x, y + 0.130, z, gm.shoeBoxCream, 0, facingRotY, 0);
        p.addMesh(new THREE.BoxGeometry(0.31, 0.11, 0.20), x, y + 0.198, z, gm.shoeBoxCream, 0, facingRotY + 0.05, 0);
      }
      break;
    }
    case 9: {
      // Harbour Chandlery — Rope · Brass · Lamps: glowing brass hurricane lanterns, coiled hemp ropes & lifebuoys
      if (alt === 0) {
        addHurricaneLantern(p, gm, pm, x - c * 0.09, y, z + s * 0.09, 0.95);
        addHurricaneLantern(p, gm, pm, x + c * 0.11, y, z - s * 0.11, 0.85);
      } else if (alt === 1) {
        // Coiled hemp rope stack
        p.addMesh(new THREE.TorusGeometry(0.11, 0.038, 5, 9), x, y + 0.040, z, gm.hempRope, Math.PI * 0.5, 0, 0);
        p.addMesh(new THREE.TorusGeometry(0.10, 0.036, 5, 9), x, y + 0.112, z, gm.hempRope, Math.PI * 0.5, 0, 0);
      } else {
        // Upright red-and-white maritime lifebuoy leaning back (baked local tilt!)
        const buoy = new THREE.TorusGeometry(0.145, 0.036, 5, 10);
        buoy.rotateX(-0.18);
        p.addMesh(buoy, x, y + 0.172, z, gm.lifebuoyStripe, 0, facingRotY, 0);
      }
      break;
    }
    case 10: {
      // Bellamy Records — Phonographs · Jazz: Art Deco jazz vinyl sleeves & black 78rpm discs
      if (alt === 0 || alt === 1) {
        const sleeveMat = (slotIdx + rowIdx) % 2 === 0 ? gm.vinylSleeveA : gm.vinylSleeveB;
        const slv = new THREE.BoxGeometry(0.30, 0.30, 0.022);
        slv.rotateX(-0.12);
        p.addMesh(slv, x - s * 0.02, y + 0.152, z - c * 0.02, sleeveMat, 0, facingRotY, 0);
        // Grooved black vinyl disc peeking slightly out the side of the jacket!
        const disc = new THREE.CylinderGeometry(0.138, 0.138, 0.008, 12);
        disc.rotateX(Math.PI * 0.5 - 0.12);
        p.addMesh(disc, x + c * 0.075 + s * 0.014, y + 0.152, z - s * 0.075 + c * 0.014, gm.vinylDiscBlack, 0, facingRotY, 0);
      } else {
        // Miniature brass horn / jazz trumpet resting horizontally on stand
        const bell = new THREE.CylinderGeometry(0.068, 0.014, 0.24, 9);
        bell.rotateZ(Math.PI * 0.5);
        p.addMesh(bell, x, y + 0.085, z, pm.polishedBrass, 0, facingRotY, 0);
        p.addMesh(new THREE.BoxGeometry(0.24, 0.02, 0.08), x, y + 0.012, z, woodMat, 0, facingRotY, 0);
      }
      break;
    }
    case 11: {
      // S. Weiss & Co. — Millinery · Hats: sculpted fedoras/cloches on stands & striped cylindrical hatboxes
      const felts = [gm.fabricBurgundyRoll, gm.woolPinstripe, gm.leatherTan, pm.pillowDamaskForest];
      if ((slotIdx + rowIdx) % 2 === 0) {
        addHatOnStand(p, pm, x, y, z, felts[(slotIdx + rowIdx) % 4], pm.polishedBrass, true, 0.86);
      } else {
        p.addMesh(new THREE.CylinderGeometry(0.135, 0.135, 0.19, 10), x, y + 0.097, z, gm.hatboxStriped);
        p.addMesh(new THREE.CylinderGeometry(0.144, 0.144, 0.032, 10), x, y + 0.198, z, gm.hatboxStriped);
      }
      break;
    }
    case 12: {
      // Linden Cafe — Coffee · Chop House: burlap coffee sacks, roast tins & stacked porcelain cups
      if (alt === 0) {
        // Plump burlap coffee sack
        const sack = new THREE.SphereGeometry(0.13, 8, 6);
        sack.scale(1.05, 1.25, 0.88);
        p.addMesh(sack, x, y + 0.148, z, gm.coffeeBurlap, 0, facingRotY, 0);
      } else if (alt === 1) {
        addPaintCan(p, gm, x - c * 0.10, y, z + s * 0.10, gm.paintCanRed, 0.88);
        addPaintCan(p, gm, x + c * 0.10, y, z - s * 0.10, gm.paintCanGold, 0.88);
      } else {
        addTeaService(p, pm, x - c * 0.08, y, z + s * 0.08, false);
        addTeaService(p, pm, x + c * 0.10, y, z - s * 0.10, false);
        addTonicBottle(p, gm, pm, x + c * 0.02, y, z - s * 0.02, gm.tonicEmerald, 0.90);
      }
      break;
    }
    case 13: {
      // Kestrel Locksmith — Safes · Keys: key display boards, heavy brass padlocks & iron lockboxes
      if (alt === 0) {
        // Dark felt key board studded with gleaming brass skeleton keys (baked lean!)
        const kb = new THREE.BoxGeometry(0.34, 0.28, 0.026);
        kb.rotateX(-0.14);
        p.addMesh(kb, x - s * 0.03, y + 0.144, z - c * 0.03, gm.brassKeyBoard, 0, facingRotY, 0);
        for (const ko of [-0.10, 0, 0.10]) {
          p.addMesh(new THREE.TorusGeometry(0.022, 0.006, 5, 8), x + c * ko + s * 0.005, y + 0.205, z - s * ko + c * 0.005, pm.polishedBrass, 0, facingRotY, 0);
          p.addMesh(new THREE.BoxGeometry(0.010, 0.095, 0.010), x + c * ko + s * 0.012, y + 0.135, z - s * ko + c * 0.012, pm.polishedBrass, 0, facingRotY, 0);
        }
      } else if (alt === 1) {
        addBrassPadlock(p, gm, pm, x - c * 0.10, y, z + s * 0.10, facingRotY, 1.10);
        addBrassPadlock(p, gm, pm, x + c * 0.10, y, z - s * 0.10, facingRotY, 0.92);
      } else {
        // Mini cast-iron strongbox with brass dial
        p.addMesh(new THREE.BoxGeometry(0.26, 0.22, 0.20), x, y + 0.112, z, gm.castIronDark, 0, facingRotY, 0);
        const dial = new THREE.CylinderGeometry(0.042, 0.042, 0.022, 10);
        dial.rotateX(Math.PI * 0.5);
        p.addMesh(dial, x + s * 0.105, y + 0.12, z + c * 0.105, pm.polishedBrass, 0, facingRotY, 0);
      }
      break;
    }
    case 14: {
      // Old Town Barber — Shaves · Tonics: barber tonic bottles, folded white towel stacks & porcelain lather mugs
      const tonics = [gm.tonicEmerald, gm.tonicAmber, gm.tonicRuby];
      if (alt === 0) {
        addTonicBottle(p, gm, pm, x - c * 0.10, y, z + s * 0.10, tonics[(slotIdx + rowIdx) % 3], 1.05);
        addTonicBottle(p, gm, pm, x + c * 0.10, y, z - s * 0.10, tonics[(slotIdx + rowIdx + 1) % 3], 0.92);
      } else if (alt === 1) {
        // Crisp folded hot white towel stack
        for (let t = 0; t < 3; t++) {
          p.addMesh(new THREE.BoxGeometry(0.30, 0.056, 0.22), x, y + 0.030 + t * 0.060, z, pm.pillowLinen, 0, facingRotY + (t - 1) * 0.04, 0);
        }
      } else {
        // Porcelain shaving mug + badger brush + bay-rum bottle
        p.addMesh(new THREE.CylinderGeometry(0.048, 0.044, 0.092, 8), x - c * 0.08, y + 0.048, z + s * 0.08, pm.porcelainFloral);
        p.addMesh(new THREE.SphereGeometry(0.038, 7, 5), x - c * 0.08, y + 0.112, z + s * 0.08, pm.pillowLinen);
        addTonicBottle(p, gm, pm, x + c * 0.10, y, z - s * 0.10, gm.tonicAmber, 1.0);
      }
      break;
    }
    default: {
      // 15: V. Moretti — Antiques · Curios: Delft & terracotta vases, antique mantel clocks, brass candlesticks & globes
      if (alt === 0) {
        addCeramicVase(p, pm, x - c * 0.08, y, z + s * 0.08, {
          mat: (slotIdx + rowIdx) % 2 === 0 ? pm.porcelainFloral : pm.ceramicCobalt,
          scale: 0.95,
          withFoliage: false,
        });
        addCandlestick(p, pm, x + c * 0.12, y, z - s * 0.12, { candleH: 0.11, scale: 0.82, lit: false });
      } else if (alt === 1) {
        const facing: '+u' | '-u' | '+v' | '-v' =
          Math.abs(s) > 0.5 ? (s > 0 ? '+u' : '-u') : c > 0 ? '+v' : '-v';
        addMantelClock(p, pm, x, y, z, woodMat, facing);
      } else {
        addDeskGlobe(p, pm, x, y, z);
      }
      break;
    }
  }
}

/**
 * Builds the hero street-facing front window display pedestal contents for each of the 16 shops,
 * so every shop is immediately recognizable from the sidewalk through the plate-glass bays!
 */
function populateWindowDisplay(
  shopIdx: number,
  side: -1 | 1,
  dispX: number,
  pedTopY: number,
  pedZ: number,
  outZ: -1 | 1,
  p: HouseholdPropPlacer,
  gm: StorefrontGoodsMaterials,
  pm: HouseholdPropMaterials,
  woodMat: THREE.Material
) {
  const faceStreet = outZ > 0 ? 0 : Math.PI;
  const streetDir: '+v' | '-v' = outZ > 0 ? '+v' : '-v';

  switch (shopIdx) {
    case 0: {
      // H. Vance & Sons — Tailoring mannequins + upright fabric bolts
      addTailorMannequin(p, gm, pm, dispX - 0.68, pedTopY, pedZ, side < 0 ? gm.tweedHerringbone : gm.woolPinstripe, 1.05);
      addTailorMannequin(p, gm, pm, dispX + 0.18, pedTopY, pedZ - outZ * 0.05, side < 0 ? gm.fabricBurgundyRoll : gm.tweedHerringbone, 0.96);
      addFabricBolt(p, dispX + 0.84, pedTopY, pedZ + outZ * 0.08, gm.woolPinstripe, 0, true, 1.25);
      addFabricBolt(p, dispX + 1.04, pedTopY, pedZ - outZ * 0.06, pm.pillowTartanOchre, 0, true, 1.08);
      break;
    }
    case 1: {
      // Blackwood Pawn — Tiered velvet jewelry risers, pocket watches, brass candelabra & gilded curios
      p.addMesh(new THREE.BoxGeometry(0.86, 0.16, 0.48), dispX - 0.52, pedTopY + 0.082, pedZ, gm.velvetJewelTray);
      addPocketWatchStand(p, gm, pm, dispX - 0.78, pedTopY + 0.162, pedZ, faceStreet, 1.35);
      addPocketWatchStand(p, gm, pm, dispX - 0.46, pedTopY + 0.162, pedZ + outZ * 0.06, faceStreet, 1.25);
      addPocketWatchStand(p, gm, pm, dispX - 0.20, pedTopY + 0.162, pedZ - outZ * 0.04, faceStreet, 1.15);
      addCandelabrum(p, pm, dispX + 0.42, pedTopY, pedZ, true, false);
      addCeramicVase(p, pm, dispX + 0.92, pedTopY, pedZ, { mat: pm.porcelainFloral, scale: 1.30 });
      break;
    }
    case 2: {
      // Midnight Press — Book display easels, stacked newspapers & vintage globe
      const easel = new THREE.BoxGeometry(0.46, 0.42, 0.05);
      easel.rotateX(-0.22);
      p.addMesh(easel, dispX - 0.72, pedTopY + 0.21, pedZ, gm.bookCoverDeco, 0, faceStreet, 0);
      addBookStack(p, pm, dispX - 0.05, pedTopY, pedZ, [gm.bookCoverDeco, pm.ceramicCobalt, pm.ceramicTerracotta], 1.45);
      addOpenBook(p, pm, dispX + 0.62, pedTopY, pedZ + outZ * 0.08, gm.bookCoverDeco, faceStreet + 0.15);
      p.addMesh(new THREE.BoxGeometry(0.38, 0.24, 0.30), dispX + 0.88, pedTopY + 0.122, pedZ - outZ * 0.12, gm.newsprintSheet, 0, 0.18, 0);
      break;
    }
    case 3: {
      // A. Korman — Giant iconic colored-liquid apothecary show globes + elixir bottle trio
      const globeMat = side < 0 ? gm.tonicEmerald : gm.tonicRuby;
      const globeMat2 = side < 0 ? gm.tonicAmber : gm.tonicCobalt;
      for (const [gx, gMat, gSc] of [
        [-0.72, globeMat, 1.15],
        [0.08, globeMat2, 1.32],
      ] as const) {
        p.addMesh(new THREE.CylinderGeometry(0.08 * gSc, 0.11 * gSc, 0.10 * gSc, 9), dispX + gx, pedTopY + 0.051 * gSc, pedZ, pm.polishedBrass);
        p.addMesh(new THREE.SphereGeometry(0.18 * gSc, 10, 8), dispX + gx, pedTopY + 0.25 * gSc, pedZ, gMat);
        p.addMesh(new THREE.CylinderGeometry(0.045 * gSc, 0.065 * gSc, 0.10 * gSc, 8), dispX + gx, pedTopY + 0.44 * gSc, pedZ, pm.polishedBrass);
      }
      addTonicBottle(p, gm, pm, dispX + 0.64, pedTopY, pedZ + outZ * 0.08, gm.tonicAmber, 1.35);
      addTonicBottle(p, gm, pm, dispX + 0.90, pedTopY, pedZ - outZ * 0.05, gm.tonicEmerald, 1.20);
      break;
    }
    case 4: {
      // Crescent Optics — Tripod bellows camera + brass spyglass telescope + lens display
      const camX = dispX - 0.54;
      for (let li = 0; li < 3; li++) {
        const ang = (li / 3) * Math.PI * 2 + 0.4;
        p.addMesh(
          new THREE.CylinderGeometry(0.014, 0.016, 0.66, 6),
          camX + Math.cos(ang) * 0.11,
          pedTopY + 0.31,
          pedZ + Math.sin(ang) * 0.11,
          woodMat,
          Math.sin(ang) * 0.28,
          0,
          -Math.cos(ang) * 0.28
        );
      }
      addVintageCamera(p, gm, pm, camX, pedTopY + 0.60, pedZ, faceStreet + side * 0.25, 1.45);
      addVintageCamera(p, gm, pm, dispX + 0.26, pedTopY, pedZ + outZ * 0.08, faceStreet - 0.18, 1.25);
      // Brass spyglass telescope angled upward on pedestal
      p.addMesh(new THREE.CylinderGeometry(0.018, 0.024, 0.28, 7), dispX + 0.82, pedTopY + 0.14, pedZ, pm.polishedBrass);
      const scope = new THREE.CylinderGeometry(0.042, 0.028, 0.54, 9);
      scope.rotateX(Math.PI * 0.38);
      p.addMesh(scope, dispX + 0.82, pedTopY + 0.34, pedZ, pm.polishedBrass, 0, faceStreet - 0.30, 0);
      break;
    }
    case 5: {
      // Mercer Hardware — Paint can pyramid, coiled hemp rope & wooden toolbox
      addPaintCan(p, gm, dispX - 0.86, pedTopY, pedZ, gm.paintCanRed, 1.22);
      addPaintCan(p, gm, dispX - 0.60, pedTopY, pedZ, gm.paintCanBlue, 1.22);
      addPaintCan(p, gm, dispX - 0.73, pedTopY + 0.275, pedZ, gm.paintCanGold, 1.18);
      p.addMesh(new THREE.BoxGeometry(0.56, 0.24, 0.30), dispX + 0.12, pedTopY + 0.122, pedZ, woodMat, 0, 0.14, 0);
      p.addMesh(new THREE.BoxGeometry(0.52, 0.026, 0.026), dispX + 0.12, pedTopY + 0.32, pedZ, gm.chromeSteel, 0, 0.14, 0);
      p.addMesh(new THREE.TorusGeometry(0.18, 0.055, 7, 12), dispX + 0.84, pedTopY + 0.06, pedZ, gm.hempRope, Math.PI * 0.5, 0, 0);
      p.addMesh(new THREE.TorusGeometry(0.16, 0.050, 7, 12), dispX + 0.84, pedTopY + 0.16, pedZ, gm.hempRope, Math.PI * 0.5, 0, 0);
      break;
    }
    case 6: {
      // B. Aldrich — Humidor cabinet, open cedar cigar boxes & sculpted briar pipe rack
      p.addMesh(new THREE.BoxGeometry(0.46, 0.34, 0.34), dispX - 0.68, pedTopY + 0.172, pedZ, gm.cigarBoxLabel, 0, 0.16, 0);
      addCigarBox(p, gm, dispX + 0.06, pedTopY, pedZ + outZ * 0.06, faceStreet, true, 1.35);
      addSmokingPipe(p, gm, pm, dispX + 0.76, pedTopY, pedZ, faceStreet - 0.24, 1.65);
      addSmokingPipe(p, gm, pm, dispX + 0.76, pedTopY + 0.16, pedZ - outZ * 0.14, faceStreet + 0.14, 1.45);
      break;
    }
    case 7: {
      // Delmonico Bakery — Tall two-tier frosted wedding/berry cakes & wicker bread baskets!
      addTieredCake(p, gm, pm, dispX - 0.64, pedTopY, pedZ, side < 0 ? gm.cakeBerryFrosting : gm.cakeChocolate, true, 1.45);
      addBreadBasket(p, gm, pm, dispX + 0.16, pedTopY, pedZ + outZ * 0.04, faceStreet, 1.40);
      addTieredCake(p, gm, pm, dispX + 0.84, pedTopY, pedZ, side < 0 ? gm.cakeChocolate : gm.cakeBerryFrosting, true, 1.18);
      break;
    }
    case 8: {
      // G. Ferrari — Polished oxblood/tan/black leather shoes & boots on tiered brass risers + leather rolls
      p.addMesh(new THREE.BoxGeometry(0.56, 0.18, 0.38), dispX - 0.64, pedTopY + 0.092, pedZ, woodMat);
      addShoePair(p, dispX - 0.64, pedTopY + 0.182, pedZ, gm.leatherOxblood, gm.castIronDark, faceStreet + 0.22, true, 1.30);
      addShoePair(p, dispX + 0.14, pedTopY, pedZ + outZ * 0.06, gm.leatherTan, gm.castIronDark, faceStreet - 0.18, false, 1.35);
      addFabricBolt(p, dispX + 0.84, pedTopY, pedZ, gm.leatherOxblood, 0, true, 1.30);
      addFabricBolt(p, dispX + 1.04, pedTopY, pedZ - outZ * 0.08, gm.leatherTan, 0, true, 1.12);
      break;
    }
    case 9: {
      // Harbour Chandlery — Iconic spoked mahogany ship's steering wheel, glowing hurricane lanterns & lifebuoy!
      addShipWheel(p, pm, woodMat, dispX - 0.56, pedTopY, pedZ, faceStreet + side * 0.18, 1.25);
      addHurricaneLantern(p, gm, pm, dispX + 0.24, pedTopY, pedZ + outZ * 0.08, 1.45);
      const winBuoy = new THREE.TorusGeometry(0.24, 0.058, 7, 14);
      winBuoy.rotateX(-0.22);
      p.addMesh(winBuoy, dispX + 0.84, pedTopY + 0.26, pedZ, gm.lifebuoyStripe, 0, faceStreet, 0);
      break;
    }
    case 10: {
      // Bellamy Records — Iconic brass-horn gramophone + standing Art Deco jazz LP covers!
      addGramophone(p, gm, pm, woodMat, dispX - 0.54, pedTopY, pedZ, faceStreet + side * 0.26, 1.35);
      const slvA = new THREE.BoxGeometry(0.42, 0.42, 0.032);
      slvA.rotateX(-0.18);
      p.addMesh(slvA, dispX + 0.28, pedTopY + 0.215, pedZ, gm.vinylSleeveA, 0, faceStreet + 0.14, 0);
      const slvB = new THREE.BoxGeometry(0.42, 0.42, 0.032);
      slvB.rotateX(-0.18);
      p.addMesh(slvB, dispX + 0.84, pedTopY + 0.215, pedZ - outZ * 0.05, gm.vinylSleeveB, 0, faceStreet - 0.20, 0);
      break;
    }
    case 11: {
      // S. Weiss & Co. — Tall sculptural fedoras & cloche hats on brass hat stands + stacked striped hatboxes!
      addHatOnStand(p, pm, dispX - 0.76, pedTopY, pedZ, gm.fabricBurgundyRoll, pm.polishedBrass, true, 1.25);
      addHatOnStand(p, pm, dispX - 0.10, pedTopY, pedZ - outZ * 0.06, gm.woolPinstripe, gm.pastryBoxPink, true, 1.38);
      p.addMesh(new THREE.CylinderGeometry(0.20, 0.20, 0.26, 12), dispX + 0.74, pedTopY + 0.132, pedZ, gm.hatboxStriped);
      p.addMesh(new THREE.CylinderGeometry(0.212, 0.212, 0.042, 12), dispX + 0.74, pedTopY + 0.275, pedZ, gm.hatboxStriped);
      addHatOnStand(p, pm, dispX + 0.74, pedTopY + 0.296, pedZ, gm.leatherTan, gm.fabricBurgundyRoll, false, 1.15);
      break;
    }
    case 12: {
      // Linden Cafe — Gleaming burnished-copper coffee urn, framed menu board & tiered frosted pie/cake!
      p.addMesh(new THREE.CylinderGeometry(0.08, 0.12, 0.08, 9), dispX - 0.68, pedTopY + 0.042, pedZ, pm.polishedBrass);
      p.addMesh(new THREE.CylinderGeometry(0.15, 0.14, 0.42, 10), dispX - 0.68, pedTopY + 0.29, pedZ, pm.burnishedCopper);
      p.addMesh(new THREE.SphereGeometry(0.145, 9, 6), dispX - 0.68, pedTopY + 0.50, pedZ, pm.burnishedCopper);
      p.addMesh(new THREE.SphereGeometry(0.028, 6, 5), dispX - 0.68, pedTopY + 0.66, pedZ, pm.polishedBrass);
      const menuGeo = new THREE.BoxGeometry(0.56, 0.64, 0.042);
      menuGeo.rotateX(-0.18);
      p.addMesh(menuGeo, dispX + 0.12, pedTopY + 0.32, pedZ - outZ * 0.04, gm.cafeMenuBoard, 0, faceStreet, 0);
      addTieredCake(p, gm, pm, dispX + 0.84, pedTopY, pedZ + outZ * 0.04, gm.cakeBerryFrosting, false, 1.28);
      break;
    }
    case 13: {
      // Kestrel Locksmith — Heavy riveted cast-iron floor safe with brass combination wheel + giant brass key!
      p.addMesh(new THREE.BoxGeometry(0.58, 0.62, 0.48), dispX - 0.56, pedTopY + 0.312, pedZ, gm.castIronDark, 0, faceStreet + side * 0.18, 0);
      const wheel = new THREE.TorusGeometry(0.095, 0.016, 6, 12);
      p.addMesh(wheel, dispX - 0.56, pedTopY + 0.36, pedZ + outZ * 0.255, pm.polishedBrass, 0, faceStreet + side * 0.18, 0);
      // Giant gilded display key on dark plaque
      const kPlaque = new THREE.BoxGeometry(0.76, 0.34, 0.04);
      kPlaque.rotateX(-0.16);
      p.addMesh(kPlaque, dispX + 0.48, pedTopY + 0.24, pedZ, gm.brassKeyBoard, 0, faceStreet, 0);
      p.addMesh(new THREE.TorusGeometry(0.095, 0.022, 6, 12), dispX + 0.24, pedTopY + 0.24, pedZ + outZ * 0.035, pm.polishedBrass, 0, faceStreet, 0);
      p.addMesh(new THREE.BoxGeometry(0.36, 0.036, 0.026), dispX + 0.52, pedTopY + 0.24, pedZ + outZ * 0.035, pm.polishedBrass, 0, faceStreet, 0);
      p.addMesh(new THREE.BoxGeometry(0.08, 0.09, 0.026), dispX + 0.64, pedTopY + 0.18, pedZ + outZ * 0.035, pm.polishedBrass, 0, faceStreet, 0);
      break;
    }
    case 14: {
      // Old Town Barber — Iconic red-white-blue striped glass barber pole + chrome & oxblood leather barber stool/chair!
      // Tall barber pole with brass top/bottom endcaps
      p.addMesh(new THREE.CylinderGeometry(0.095, 0.115, 0.07, 10), dispX - 0.68, pedTopY + 0.036, pedZ, gm.chromeSteel);
      p.addMesh(new THREE.CylinderGeometry(0.085, 0.085, 0.68, 12), dispX - 0.68, pedTopY + 0.41, pedZ, gm.barberPoleStripe);
      p.addMesh(new THREE.SphereGeometry(0.10, 9, 7), dispX - 0.68, pedTopY + 0.80, pedZ, pm.polishedBrass);
      // Mini showcase barber chair / chrome tonic stand
      p.addMesh(new THREE.CylinderGeometry(0.14, 0.18, 0.06, 10), dispX + 0.14, pedTopY + 0.032, pedZ, gm.chromeSteel);
      p.addMesh(new THREE.CylinderGeometry(0.045, 0.045, 0.24, 8), dispX + 0.14, pedTopY + 0.18, pedZ, gm.chromeSteel);
      p.addMesh(new THREE.BoxGeometry(0.42, 0.10, 0.38), dispX + 0.14, pedTopY + 0.34, pedZ, gm.leatherOxblood, 0, faceStreet, 0);
      p.addMesh(new THREE.BoxGeometry(0.42, 0.36, 0.10), dispX + 0.14, pedTopY + 0.56, pedZ - outZ * 0.15, gm.leatherOxblood, 0, faceStreet, 0);
      addTonicBottle(p, gm, pm, dispX + 0.78, pedTopY, pedZ, gm.tonicEmerald, 1.38);
      addTonicBottle(p, gm, pm, dispX + 1.00, pedTopY, pedZ - outZ * 0.06, gm.tonicRuby, 1.24);
      break;
    }
    default: {
      // 15: V. Moretti — Antiques · Curios: antique mantel clock, Delft ginger jar, framed oil painting & brass globe!
      addMantelClock(p, pm, dispX - 0.68, pedTopY, pedZ, woodMat, streetDir);
      addCeramicVase(p, pm, dispX - 0.04, pedTopY, pedZ, { mat: pm.porcelainFloral, scale: 1.55, withFoliage: true });
      addDeskGlobe(p, pm, dispX + 0.52, pedTopY, pedZ + outZ * 0.08);
      addFramedArtwork(p, pm, dispX + 0.94, pedTopY + 0.34, pedZ - outZ * 0.06, 0.54, 0.42, side < 0 ? pm.paintingMetropolis : pm.paintingStillLife, streetDir);
      break;
    }
  }
}

/**
 * Builds the storefront's rear mahogany counter showcase + brass cash register + open-bay rear & side
 * display shelving stocked with repeated rows of unique, textured, sculpted store-specific merchandise!
 */
export function populateUniqueStorefrontInterior(sp: StorefrontShopParams): void {
  const {
    shopIdx,
    sx,
    zCenter,
    frontWallZ,
    rearWallZ,
    wallT,
    shopW,
    shopFloorY,
    outZ,
    inZ,
    propMats: pm,
    goodsMats: gm,
    woodMat,
    floorMat,
    glassMat,
    placer: p,
    pushIntBox,
  } = sp;

  // 1. TWIN FRONT WINDOW DISPLAY PEDESTALS + UNIQUE HERO WINDOW MERCHANDISE
  for (const side of [-1, 1] as const) {
    const dispX = sx + side * 3.00;
    const pedZ = frontWallZ + inZ * 0.96;
    pushIntBox(2.55, 0.68, 0.88, dispX, shopFloorY + 0.34, pedZ, woodMat, 4, 0, 0, 0, true);
    // Brass-edged pedestal deck trim (+1mm proud on top!)
    p.addMesh(new THREE.BoxGeometry(2.60, 0.032, 0.92), dispX, shopFloorY + 0.672, pedZ, floorMat);
    populateWindowDisplay(shopIdx, side, dispX, shopFloorY + 0.688, pedZ, outZ, p, gm, pm, woodMat);
  }

  // 2. REAR MAHOGANY SALES COUNTER + SCULPTED BRASS CASH REGISTER + STORE-SPECIFIC SHOWCASE
  const counterZ = zCenter + inZ * 2.35;
  const counterTopY = shopFloorY + 1.02;
  pushIntBox(4.8, 0.96, 0.86, sx, shopFloorY + 0.48, counterZ, woodMat, 4, 0, 0, 0, true);
  pushIntBox(4.96, 0.06, 0.96, sx, shopFloorY + 0.99, counterZ, floorMat, 4);
  // Sculpted 1930s brass cash register facing the customer (outZ)!
  addCashRegister(p, gm, pm, sx - 1.55, counterTopY, counterZ, outZ);

  // Store-specific countertop showcase on the right half of the counter (x in [sx - 0.55 .. sx + 2.05])
  const faceCustomer = outZ > 0 ? 0 : Math.PI;
  if (shopIdx === 1 || shopIdx === 4 || shopIdx === 7) {
    // Glass-fronted countertop vitrine showcase (Pawn Jewelry / Optics Cameras / Bakery Pastries!)
    const vitX = sx + 0.82;
    p.addMesh(new THREE.BoxGeometry(1.76, 0.03, 0.62), vitX, counterTopY + 0.016, counterZ, pm.polishedBrass);
    p.addMesh(new THREE.BoxGeometry(1.74, 0.34, 0.60), vitX, counterTopY + 0.20, counterZ, glassMat);
    // Corner brass mullions on vitrine
    for (const vx of [-0.86, 0.86]) {
      for (const vz of [-0.29, 0.29]) {
        p.addMesh(new THREE.BoxGeometry(0.022, 0.36, 0.022), vitX + vx, counterTopY + 0.20, counterZ + vz, pm.polishedBrass);
      }
    }
    for (let i = 0; i < 4; i++) {
      placeShopShelfItem(shopIdx, i, 0, vitX - 0.58 + i * 0.39, counterTopY + 0.032, counterZ, faceCustomer, p, gm, pm, woodMat);
    }
  } else {
    // Open counter merchandise display tailored to the shop
    for (let i = 0; i < 4; i++) {
      placeShopShelfItem(shopIdx, i + 1, i % 2, sx - 0.30 + i * 0.64, counterTopY, counterZ, faceCustomer, p, gm, pm, woodMat);
    }
  }

  // 3. TWIN OPEN-BAY REAR WALL DISPLAY SHELVING UNITS (4 ledges × 5 repeated models per unit!)
  const rearShelfZ = rearWallZ - inZ * (wallT + 0.32);
  const shelfFaceOut = outZ > 0 ? 0 : Math.PI; // Faces streetward into the shop!
  for (const side of [-1, 1] as const) {
    const rsX = sx + side * 2.95;
    const shelfW = 3.30;
    const shelfH = 2.38;
    const shelfD = 0.48;
    // Open shelving carcass: thin back panel + 3 vertical dividers + base kick + top cornice + 4 shelf planks
    pushIntBox(shelfW, shelfH, 0.06, rsX, shopFloorY + shelfH * 0.5, rearShelfZ + inZ * (shelfD * 0.5 - 0.03), woodMat, 4, 0, 0, 0, true);
    for (const ux of [-shelfW * 0.5 + 0.04, 0, shelfW * 0.5 - 0.04]) {
      pushIntBox(0.07, shelfH, shelfD - 0.06, rsX + ux, shopFloorY + shelfH * 0.5, rearShelfZ - inZ * 0.03, woodMat, 3, 0, 0, 0, true);
    }
    pushIntBox(shelfW - 0.10, 0.14, shelfD - 0.08, rsX, shopFloorY + 0.07, rearShelfZ - inZ * 0.03, woodMat, 3);
    pushIntBox(shelfW + 0.06, 0.08, shelfD + 0.04, rsX, shopFloorY + shelfH + 0.04, rearShelfZ, woodMat, 3, 0, 0, 0, true);

    const itemZ = rearShelfZ - inZ * 0.04;
    for (let r = 0; r < 4; r++) {
      const plankY = shopFloorY + 0.38 + r * 0.48;
      pushIntBox(shelfW - 0.12, 0.036, shelfD - 0.08, rsX, plankY, rearShelfZ - inZ * 0.03, woodMat, 3);
      const itemY = plankY + 0.019;
      // 4 repeated sculpted items per shelf (2 in left bay, 2 in right bay — strictly clear of center divider!)
      for (const [slotIdx, xOff] of [
        [0, -1.14],
        [1, -0.44],
        [2, 0.44],
        [3, 1.14],
      ] as const) {
        placeShopShelfItem(shopIdx, slotIdx + (side > 0 ? 2 : 0), r, rsX + xOff, itemY, itemZ, shelfFaceOut, p, gm, pm, woodMat);
      }
    }
  }

  // 4. TWIN OPEN-BAY SIDE WALL DISPLAY SHELVING UNITS (3 ledges × 8 repeated models per unit!)
  for (const sgn of [-1, 1] as const) {
    const sideShelfX = sx + sgn * (shopW * 0.5 - wallT - 0.32);
    const shelfCenterZ = zCenter + outZ * 0.6;
    const shelfLen = 6.20;
    const shelfH = 2.25;
    const shelfD = 0.48;
    const faceInward = sgn > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
    // Open shelving carcass: thin back panel + 4 vertical uprights + kick base + top cap + 3 shelf planks
    pushIntBox(0.06, shelfH, shelfLen, sideShelfX + sgn * (shelfD * 0.5 - 0.03), shopFloorY + shelfH * 0.5, shelfCenterZ, woodMat, 4, 0, 0, 0, true);
    for (const uz of [-shelfLen * 0.5 + 0.04, -1.03, 1.03, shelfLen * 0.5 - 0.04]) {
      pushIntBox(shelfD - 0.06, shelfH, 0.07, sideShelfX - sgn * 0.03, shopFloorY + shelfH * 0.5, shelfCenterZ + uz, woodMat, 3, 0, 0, 0, true);
    }
    pushIntBox(shelfD - 0.08, 0.14, shelfLen - 0.10, sideShelfX - sgn * 0.03, shopFloorY + 0.07, shelfCenterZ, woodMat, 3);
    pushIntBox(shelfD + 0.04, 0.08, shelfLen + 0.06, sideShelfX, shopFloorY + shelfH + 0.04, shelfCenterZ, woodMat, 3, 0, 0, 0, true);

    const itemX = sideShelfX - sgn * 0.04;
    for (let r = 0; r < 3; r++) {
      const plankY = shopFloorY + 0.44 + r * 0.58;
      pushIntBox(shelfD - 0.08, 0.036, shelfLen - 0.12, sideShelfX - sgn * 0.03, plankY, shelfCenterZ, woodMat, 3);
      const itemY = plankY + 0.019;
      // 9 repeated items distributed across the 3 bays (3 per bay, cleanly avoiding dividers at ±1.03!)
      const zOffsets = [-2.68, -2.06, -1.44, -0.62, 0.0, 0.62, 1.44, 2.06, 2.68];
      for (let zi = 0; zi < zOffsets.length; zi++) {
        placeShopShelfItem(
          shopIdx,
          zi + (sgn > 0 ? 1 : 0),
          r,
          itemX,
          itemY,
          shelfCenterZ + zOffsets[zi],
          faceInward,
          p,
          gm,
          pm,
          woodMat
        );
      }
    }
  }
}
