import * as THREE from 'three';

/**
 * Shared procedural materials and sculpted 3D knick-knack builders for residential interiors
 * (Midtown detached houses, coastal cottages, country village cottages, and brownstones).
 *
 * All geometries are lightweight, non-coplanar, and merged cleanly by `bakeGroupToParts`.
 */

export interface HouseholdPropMaterials {
  pillowLinen: THREE.MeshLambertMaterial;
  pillowDamaskBurgundy: THREE.MeshLambertMaterial;
  pillowDamaskForest: THREE.MeshLambertMaterial;
  pillowTartanOchre: THREE.MeshLambertMaterial;
  quiltPatchwork: THREE.MeshLambertMaterial;
  rugPersianCrimson: THREE.MeshLambertMaterial;
  rugPersianEmerald: THREE.MeshLambertMaterial;
  laceDoily: THREE.MeshLambertMaterial;
  candleWax: THREE.MeshStandardMaterial;
  candleWaxRed: THREE.MeshStandardMaterial;
  candleWick: THREE.MeshLambertMaterial;
  candleFlame: THREE.MeshBasicMaterial;
  porcelainFloral: THREE.MeshStandardMaterial;
  ceramicCobalt: THREE.MeshStandardMaterial;
  ceramicTerracotta: THREE.MeshStandardMaterial;
  polishedBrass: THREE.MeshStandardMaterial;
  burnishedCopper: THREE.MeshStandardMaterial;
  perfumeAmber: THREE.MeshStandardMaterial;
  perfumeEmerald: THREE.MeshStandardMaterial;
  bookSpinesA: THREE.MeshLambertMaterial;
  bookSpinesB: THREE.MeshLambertMaterial;
  bookPages: THREE.MeshLambertMaterial;
  clockFace: THREE.MeshLambertMaterial;
  paintingMetropolis: THREE.MeshLambertMaterial;
  paintingPastoral: THREE.MeshLambertMaterial;
  paintingStillLife: THREE.MeshLambertMaterial;
  lampShadePleated: THREE.MeshStandardMaterial;
  lampShadeBanker: THREE.MeshStandardMaterial;
  plantFoliage: THREE.MeshLambertMaterial;
  soilDark: THREE.MeshLambertMaterial;
  breadCrust: THREE.MeshLambertMaterial;
  fruitApple: THREE.MeshStandardMaterial;
  fruitLemon: THREE.MeshStandardMaterial;
  radioDial: THREE.MeshStandardMaterial;
  pianoKeys: THREE.MeshLambertMaterial;
  globeOcean: THREE.MeshStandardMaterial;
}

/** Places an arbitrary geometry into the owning interior group in house/room-local (u, y, v) space. */
export interface HouseholdPropPlacer {
  addMesh: (
    geo: THREE.BufferGeometry,
    u: number,
    y: number,
    v: number,
    mat: THREE.Material,
    rotX?: number,
    rotY?: number,
    rotZ?: number
  ) => void;
}

function makeCanvasTex(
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

function attachTexDispose<T extends THREE.Material & { map: THREE.Texture | null }>(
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

function drawLinenPillowTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#e5dfd0';
  ctx.fillRect(0, 0, w, h);
  // Subtle cross-weave cotton threads
  ctx.fillStyle = 'rgba(130,115,92,0.08)';
  for (let i = 0; i < w; i += 4) ctx.fillRect(i, 0, 1, h);
  for (let j = 0; j < h; j += 4) ctx.fillRect(0, j, w, 1);
  // Soft corner puff shading
  const g = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.14, w * 0.5, h * 0.5, w * 0.65);
  g.addColorStop(0, 'rgba(255,252,244,0.22)');
  g.addColorStop(1, 'rgba(115,102,84,0.28)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Embroidered hem border
  ctx.strokeStyle = 'rgba(176,158,128,0.65)';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, w - 16, h - 16);
}

function drawDamaskPillowTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseHex: string,
  motifHex: string,
  borderHex: string
) {
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);
  // Fine fabric twill
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = 0; i < w; i += 3) ctx.fillRect(i, 0, 1, h);
  // Repeating woven diamond floral damask
  ctx.strokeStyle = motifHex;
  ctx.fillStyle = motifHex;
  ctx.lineWidth = 1.6;
  const step = 24;
  for (let y = 0; y <= h; y += step) {
    for (let x = 0; x <= w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, y - 9);
      ctx.lineTo(x + 9, y);
      ctx.lineTo(x, y + 9);
      ctx.lineTo(x - 9, y);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Cushion depth shading & piped gold edge
  const g = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.12, w * 0.5, h * 0.5, w * 0.65);
  g.addColorStop(0, 'rgba(255,245,220,0.16)');
  g.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);
}

function drawTartanPillowTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#9c6e34';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(116,40,34,0.48)';
  for (let x = 8; x < w; x += 28) ctx.fillRect(x, 0, 10, h);
  for (let y = 8; y < h; y += 28) ctx.fillRect(0, y, w, 10);
  ctx.fillStyle = 'rgba(42,68,54,0.42)';
  for (let x = 22; x < w; x += 28) ctx.fillRect(x, 0, 5, h);
  for (let y = 22; y < h; y += 28) ctx.fillRect(0, y, w, 5);
  ctx.fillStyle = 'rgba(235,214,168,0.45)';
  for (let x = 13; x < w; x += 28) ctx.fillRect(x, 0, 1.5, h);
  for (let y = 13; y < h; y += 28) ctx.fillRect(0, y, w, 1.5);
  ctx.strokeStyle = '#d4b472';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, w - 8, h - 8);
}

function drawQuiltTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const cols = ['#a8584b', '#d9ccb2', '#4c6d75', '#c99b56'];
  const tile = 32;
  for (let y = 0; y < h; y += tile) {
    for (let x = 0; x < w; x += tile) {
      const idx = ((x / tile) + (y / tile)) % cols.length;
      ctx.fillStyle = cols[idx];
      ctx.fillRect(x, y, tile, tile);
      // Inner quilted diamond stitch
      ctx.strokeStyle = 'rgba(248,240,224,0.34)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + tile * 0.5, y + 3);
      ctx.lineTo(x + tile - 3, y + tile * 0.5);
      ctx.lineTo(x + tile * 0.5, y + tile - 3);
      ctx.lineTo(x + 3, y + tile * 0.5);
      ctx.closePath();
      ctx.stroke();
    }
  }
  ctx.strokeStyle = 'rgba(60,36,28,0.22)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += tile) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += tile) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

function drawPersianRugTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  fieldHex: string,
  borderHex: string,
  goldHex: string,
  accentHex: string
) {
  ctx.fillStyle = borderHex;
  ctx.fillRect(0, 0, w, h);
  // Fringe stripes along top/bottom
  ctx.fillStyle = '#d8cfb8';
  for (let x = 2; x < w; x += 5) {
    ctx.fillRect(x, 0, 2, 5);
    ctx.fillRect(x, h - 5, 2, 5);
  }
  // Outer geometric border
  ctx.strokeStyle = goldHex;
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.fillStyle = fieldHex;
  ctx.fillRect(26, 26, w - 52, h - 52);
  ctx.strokeStyle = goldHex;
  ctx.lineWidth = 2;
  ctx.strokeRect(26, 26, w - 52, h - 52);

  // Border floral diamonds
  ctx.fillStyle = goldHex;
  for (let x = 18; x < w - 14; x += 16) {
    ctx.fillRect(x - 3, 15, 6, 6);
    ctx.fillRect(x - 3, h - 21, 6, 6);
  }
  for (let y = 18; y < h - 14; y += 16) {
    ctx.fillRect(15, y - 3, 6, 6);
    ctx.fillRect(w - 21, y - 3, 6, 6);
  }

  // Corner spandrels
  ctx.fillStyle = accentHex;
  for (const [cx, cy] of [
    [28, 28],
    [w - 28, 28],
    [28, h - 28],
    [w - 28, h - 28],
  ]) {
    ctx.beginPath();
    ctx.arc(cx, cy, 20, 0, Math.PI * 2);
    ctx.fill();
  }

  // Central Persian medallion
  ctx.fillStyle = borderHex;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, 42);
  ctx.lineTo(w - 42, h * 0.5);
  ctx.lineTo(w * 0.5, h - 42);
  ctx.lineTo(42, h * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = goldHex;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, 68);
  ctx.lineTo(w - 68, h * 0.5);
  ctx.lineTo(w * 0.5, h - 68);
  ctx.lineTo(68, h * 0.5);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = goldHex;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.5, 11, 0, Math.PI * 2);
  ctx.fill();

  // Subtle woven wool grain
  ctx.fillStyle = 'rgba(0,0,0,0.06)';
  for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
}

function drawLaceDoilyTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#e7e0cf';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(155,140,115,0.42)';
  ctx.lineWidth = 1.5;
  for (let y = 8; y < h; y += 16) {
    for (let x = 8; x < w; x += 16) {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = '#c5b798';
  ctx.lineWidth = 3;
  ctx.strokeRect(5, 5, w - 10, h - 10);
}

function drawPorcelainFloralTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#efeae0';
  ctx.fillRect(0, 0, w, h);
  // Delft cobalt rim bands
  ctx.fillStyle = '#2d537a';
  ctx.fillRect(0, 6, w, 6);
  ctx.fillRect(0, h - 12, w, 4);
  ctx.fillStyle = '#b9964e';
  ctx.fillRect(0, 2, w, 2.5);
  // Delicate blue floral sprigs around body
  ctx.fillStyle = '#3c6894';
  for (let x = 16; x < w; x += 32) {
    ctx.beginPath();
    ctx.arc(x, h * 0.5, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - 7, h * 0.5 + 5, 3.5, 0, Math.PI * 2);
    ctx.arc(x + 7, h * 0.5 - 5, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawCandleWaxTex(ctx: CanvasRenderingContext2D, w: number, h: number, baseHex: string, dripHex: string) {
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);
  // Soft top-to-bottom warm glow gradient near flame
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(255,220,145,0.42)');
  g.addColorStop(0.28, 'rgba(255,235,190,0.08)');
  g.addColorStop(1, 'rgba(90,65,40,0.16)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Melted vertical wax drips down upper rim
  ctx.fillStyle = dripHex;
  const drips = [
    [10, 26],
    [26, 44],
    [48, 22],
    [68, 52],
    [88, 30],
    [108, 40],
  ];
  for (const [dx, len] of drips) {
    ctx.beginPath();
    ctx.roundRect(dx, 0, 7, len, 4);
    ctx.fill();
  }
}

function drawBookSpinesTex(ctx: CanvasRenderingContext2D, w: number, h: number, seedOff: number) {
  ctx.fillStyle = '#241812';
  ctx.fillRect(0, 0, w, h);
  const palette = ['#7a2b25', '#2a465c', '#2e543a', '#a37733', '#5c384e', '#4f3a28', '#8c4a2b'];
  let x = 2;
  let i = seedOff;
  while (x < w - 4) {
    const bw = 12 + ((i * 7) % 10);
    const topDrop = (i * 5) % 16;
    const col = palette[i % palette.length];
    ctx.fillStyle = col;
    ctx.fillRect(x, topDrop, bw - 1, h - topDrop);
    // Spine shadow & highlight
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(x, topDrop, 2, h - topDrop);
    ctx.fillStyle = 'rgba(255,245,225,0.14)';
    ctx.fillRect(x + 2, topDrop, 2, h - topDrop);
    // Gold-leaf embossed spine bands & title plate
    ctx.fillStyle = '#cfa95c';
    ctx.fillRect(x + 2, topDrop + 10, bw - 5, 2.5);
    ctx.fillRect(x + 2, topDrop + 18, bw - 5, 2);
    ctx.fillRect(x + 2, h - 18, bw - 5, 2.5);
    if (i % 2 === 0) {
      ctx.fillStyle = 'rgba(232,216,178,0.68)';
      ctx.fillRect(x + 3, topDrop + 26, bw - 7, 14);
    }
    x += bw;
    i++;
  }
}

function drawBookPagesTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#ece3cc';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(92,76,58,0.22)';
  for (let y = 10; y < h - 8; y += 7) {
    ctx.fillRect(8, y, w - 16, 2);
  }
  ctx.strokeStyle = 'rgba(120,102,78,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, w - 8, h - 8);
}

function drawClockFaceTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#ebe2cc';
  ctx.fillRect(0, 0, w, h);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.44;
  // Brass bezel ring
  ctx.strokeStyle = '#9c7838';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  // Inner hairline chapter ring
  ctx.strokeStyle = '#2d261e';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
  ctx.stroke();
  // Hour ticks
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI * 0.5;
    const inner = i % 3 === 0 ? r * 0.68 : r * 0.76;
    ctx.lineWidth = i % 3 === 0 ? 3.2 : 1.8;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * (r * 0.87), cy + Math.sin(a) * (r * 0.87));
    ctx.stroke();
  }
  // Ornate hands (10:10 classic display)
  ctx.strokeStyle = '#1b1714';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx - r * 0.42, cy - r * 0.24);
  ctx.stroke();
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + r * 0.52, cy - r * 0.34);
  ctx.stroke();
  ctx.fillStyle = '#9c7838';
  ctx.beginPath();
  ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
  ctx.fill();
}

function drawPaintingMetropolis(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Nocturnal 1930s Metropolis skyline over moonlight harbor + airship silhouette
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.68);
  sky.addColorStop(0, '#162033');
  sky.addColorStop(0.55, '#2c3d59');
  sky.addColorStop(1, '#58667a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  // Full moon
  ctx.fillStyle = '#f2e6c2';
  ctx.beginPath();
  ctx.arc(w * 0.72, h * 0.24, 16, 0, Math.PI * 2);
  ctx.fill();
  // Distant zeppelin silhouette
  ctx.fillStyle = '#1d2638';
  ctx.beginPath();
  ctx.ellipse(w * 0.36, h * 0.28, 22, 6, -0.06, 0, Math.PI * 2);
  ctx.fill();
  // Art Deco Metropolis skyscraper silhouettes
  const towers = [
    [10, 52, 20],
    [32, 68, 22],
    [56, 86, 24],
    [84, 104, 22],
    [110, 74, 26],
    [140, 58, 24],
    [168, 44, 22],
  ];
  ctx.fillStyle = '#151c29';
  for (const [tx, th, tw] of towers) {
    ctx.fillRect(tx, h * 0.70 - th, tw, th);
    // Warm golden lit window dots
    ctx.fillStyle = '#e5b864';
    for (let wy = h * 0.70 - th + 8; wy < h * 0.68; wy += 9) {
      for (let wx = tx + 4; wx < tx + tw - 4; wx += 6) {
        if (((wx + wy) & 3) !== 0) ctx.fillRect(wx, wy, 2.5, 3.5);
      }
    }
    ctx.fillStyle = '#151c29';
  }
  // Spire atop tallest tower
  ctx.fillRect(94, h * 0.70 - 122, 2.5, 20);
  // Moonlight harbor water + shimmer
  ctx.fillStyle = '#1c2a3d';
  ctx.fillRect(0, h * 0.70, w, h * 0.30);
  ctx.fillStyle = 'rgba(242,226,184,0.45)';
  for (let y = h * 0.73; y < h - 4; y += 6) {
    ctx.fillRect(w * 0.64, y, 28, 2);
  }
}

function drawPaintingPastoral(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.56);
  sky.addColorStop(0, '#4f6d82');
  sky.addColorStop(0.6, '#b89468');
  sky.addColorStop(1, '#dfc08a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  // Distant hills
  ctx.fillStyle = '#536b52';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.62);
  ctx.quadraticCurveTo(w * 0.35, h * 0.44, w * 0.72, h * 0.58);
  ctx.quadraticCurveTo(w * 0.88, h * 0.64, w, h * 0.52);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  // Foreground golden wheat meadow
  ctx.fillStyle = '#8b7a42';
  ctx.fillRect(0, h * 0.66, w, h * 0.34);
  // Red country barn & silo
  ctx.fillStyle = '#853229';
  ctx.fillRect(w * 0.56, h * 0.52, 34, 24);
  ctx.beginPath();
  ctx.moveTo(w * 0.53, h * 0.52);
  ctx.lineTo(w * 0.56 + 17, h * 0.42);
  ctx.lineTo(w * 0.56 + 38, h * 0.52);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#a89f8d';
  ctx.fillRect(w * 0.56 + 36, h * 0.46, 10, 30);
  // Tall dark cypress trees on left
  ctx.fillStyle = '#253d2b';
  for (const [tx, th] of [
    [28, 56],
    [46, 46],
  ]) {
    ctx.beginPath();
    ctx.ellipse(tx, h * 0.66 - th * 0.5, 9, th * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawPaintingStillLife(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#2c221b';
  ctx.fillRect(0, 0, w, h);
  // Draped curtain & tabletop
  ctx.fillStyle = '#522925';
  ctx.fillRect(0, 0, w * 0.36, h * 0.74);
  ctx.fillStyle = '#6b4d32';
  ctx.fillRect(0, h * 0.70, w, h * 0.30);
  // Cobalt ceramic vase
  ctx.fillStyle = '#335d82';
  ctx.beginPath();
  ctx.ellipse(w * 0.48, h * 0.58, 22, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(w * 0.48 - 10, h * 0.36, 20, 14);
  // Wildflowers in vase
  const blooms = [
    [w * 0.42, h * 0.28, '#e3be58'],
    [w * 0.54, h * 0.25, '#c95140'],
    [w * 0.48, h * 0.20, '#ece2c8'],
    [w * 0.60, h * 0.32, '#d89b44'],
  ] as const;
  for (const [bx, by, col] of blooms) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(bx, by, 9, 0, Math.PI * 2);
    ctx.fill();
  }
  // Fruit on tabletop
  ctx.fillStyle = '#b33829';
  ctx.beginPath();
  ctx.arc(w * 0.72, h * 0.72, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#dfb548';
  ctx.beginPath();
  ctx.arc(w * 0.80, h * 0.75, 9, 0, Math.PI * 2);
  ctx.fill();
}

function drawPleatedShadeTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#e0bd82';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 8) {
    ctx.fillStyle = 'rgba(130,86,36,0.22)';
    ctx.fillRect(x, 0, 3, h);
    ctx.fillStyle = 'rgba(255,244,214,0.25)';
    ctx.fillRect(x + 3, 0, 2, h);
  }
  // Gold silk trim bands top & bottom
  ctx.fillStyle = '#9c7030';
  ctx.fillRect(0, 0, w, 7);
  ctx.fillRect(0, h - 8, w, 8);
}

function drawRadioDialTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#472c1a';
  ctx.fillRect(0, 0, w, h);
  // Woven gold speaker grille in upper half
  ctx.fillStyle = '#b59258';
  ctx.beginPath();
  ctx.roundRect(14, 10, w - 28, h * 0.54, 14);
  ctx.fill();
  ctx.strokeStyle = '#634322';
  ctx.lineWidth = 2;
  for (let x = 18; x < w - 18; x += 6) {
    ctx.beginPath();
    ctx.moveTo(x, 12);
    ctx.lineTo(x, 10 + h * 0.52);
    ctx.stroke();
  }
  for (let y = 14; y < 10 + h * 0.52; y += 6) {
    ctx.beginPath();
    ctx.moveTo(16, y);
    ctx.lineTo(w - 16, y);
    ctx.stroke();
  }
  // Glowing amber frequency tuning dial in lower half
  ctx.fillStyle = '#f2b857';
  ctx.fillRect(24, h * 0.70, w - 48, 22);
  ctx.strokeStyle = '#332011';
  ctx.lineWidth = 2;
  ctx.strokeRect(24, h * 0.70, w - 48, 22);
  ctx.fillStyle = '#8f2418';
  ctx.fillRect(w * 0.56, h * 0.70, 3, 22);
}

function drawPianoKeysTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#f0e9d8';
  ctx.fillRect(0, 0, w, h);
  const numWhite = 14;
  const kw = w / numWhite;
  ctx.strokeStyle = '#4a4338';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < numWhite; i++) {
    ctx.strokeRect(i * kw, 0, kw, h);
  }
  // Ebony black keys in classic 2-3 pattern
  const blackAfter = new Set([0, 1, 3, 4, 5, 7, 8, 10, 11, 12]);
  ctx.fillStyle = '#181616';
  for (let i = 0; i < numWhite - 1; i++) {
    if (blackAfter.has(i)) {
      ctx.fillRect((i + 0.68) * kw, 0, kw * 0.62, h * 0.62);
    }
  }
}

function drawPlantFoliageTex(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#325a36';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#53824c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, 0);
  ctx.lineTo(w * 0.5, h);
  ctx.stroke();
  for (let y = 8; y < h; y += 12) {
    ctx.beginPath();
    ctx.moveTo(w * 0.5, y);
    ctx.lineTo(10, y - 6);
    ctx.moveTo(w * 0.5, y);
    ctx.lineTo(w - 10, y - 6);
    ctx.stroke();
  }
}

export function createHouseholdPropMaterials(
  regMat: <T extends THREE.Material>(m: T) => T
): HouseholdPropMaterials {
  const pillowLinenTex = makeCanvasTex(128, 128, drawLinenPillowTex);
  const pillowBurgTex = makeCanvasTex(128, 128, (ctx, w, h) =>
    drawDamaskPillowTex(ctx, w, h, '#6e262c', 'rgba(218,180,104,0.48)', '#bfa05a')
  );
  const pillowForestTex = makeCanvasTex(128, 128, (ctx, w, h) =>
    drawDamaskPillowTex(ctx, w, h, '#284a3c', 'rgba(222,214,186,0.42)', '#a89f7c')
  );
  const pillowTartanTex = makeCanvasTex(128, 128, drawTartanPillowTex);
  const quiltTex = makeCanvasTex(128, 128, drawQuiltTex, true);
  const rugCrimTex = makeCanvasTex(256, 256, (ctx, w, h) =>
    drawPersianRugTex(ctx, w, h, '#70262a', '#26364c', '#cfa455', '#3d5e4c')
  );
  const rugEmerTex = makeCanvasTex(256, 256, (ctx, w, h) =>
    drawPersianRugTex(ctx, w, h, '#274d3e', '#63292a', '#d4ae60', '#2b4059')
  );
  const laceTex = makeCanvasTex(128, 128, drawLaceDoilyTex, true);
  const waxCreamTex = makeCanvasTex(128, 128, (ctx, w, h) =>
    drawCandleWaxTex(ctx, w, h, '#f0e4c6', '#fcf4de')
  );
  const waxRedTex = makeCanvasTex(128, 128, (ctx, w, h) =>
    drawCandleWaxTex(ctx, w, h, '#8a2a2e', '#a83c3e')
  );
  const porcFloralTex = makeCanvasTex(128, 128, drawPorcelainFloralTex, true);
  const bookSpinesATex = makeCanvasTex(256, 128, (ctx, w, h) => drawBookSpinesTex(ctx, w, h, 0), true);
  const bookSpinesBTex = makeCanvasTex(256, 128, (ctx, w, h) => drawBookSpinesTex(ctx, w, h, 3), true);
  const bookPagesTex = makeCanvasTex(128, 128, drawBookPagesTex);
  const clockFaceTex = makeCanvasTex(128, 128, drawClockFaceTex);
  const paintMetTex = makeCanvasTex(200, 140, drawPaintingMetropolis);
  const paintPastTex = makeCanvasTex(200, 140, drawPaintingPastoral);
  const paintStillTex = makeCanvasTex(200, 140, drawPaintingStillLife);
  const shadePleatedTex = makeCanvasTex(128, 64, drawPleatedShadeTex, true);
  const radioDialTex = makeCanvasTex(128, 128, drawRadioDialTex);
  const pianoKeysTex = makeCanvasTex(256, 64, drawPianoKeysTex);
  const foliageTex = makeCanvasTex(64, 64, drawPlantFoliageTex);

  return {
    pillowLinen: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xf4efe4 }),
      pillowLinenTex,
      regMat
    ),
    pillowDamaskBurgundy: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      pillowBurgTex,
      regMat
    ),
    pillowDamaskForest: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      pillowForestTex,
      regMat
    ),
    pillowTartanOchre: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      pillowTartanTex,
      regMat
    ),
    quiltPatchwork: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      quiltTex,
      regMat
    ),
    rugPersianCrimson: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      rugCrimTex,
      regMat
    ),
    rugPersianEmerald: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      rugEmerTex,
      regMat
    ),
    laceDoily: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      laceTex,
      regMat
    ),
    candleWax: attachTexDispose(
      new THREE.MeshStandardMaterial({
        color: 0xf6ebd2,
        roughness: 0.42,
        metalness: 0.02,
        emissive: 0x3b220a,
        emissiveIntensity: 0.25,
      }),
      waxCreamTex,
      regMat
    ),
    candleWaxRed: attachTexDispose(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.38,
        metalness: 0.02,
        emissive: 0x2c0d08,
        emissiveIntensity: 0.22,
      }),
      waxRedTex,
      regMat
    ),
    candleWick: regMat(new THREE.MeshLambertMaterial({ color: 0x1b1715 })),
    candleFlame: regMat(new THREE.MeshBasicMaterial({ color: 0xffd16b })),
    porcelainFloral: attachTexDispose(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.20,
        metalness: 0.06,
      }),
      porcFloralTex,
      regMat
    ),
    ceramicCobalt: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c567d,
        roughness: 0.22,
        metalness: 0.08,
      })
    ),
    ceramicTerracotta: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xa4573a,
        roughness: 0.56,
        metalness: 0.04,
      })
    ),
    polishedBrass: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xc9a14e,
        roughness: 0.28,
        metalness: 0.74,
      })
    ),
    burnishedCopper: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xb86a3f,
        roughness: 0.30,
        metalness: 0.70,
      })
    ),
    perfumeAmber: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xc97b28,
        roughness: 0.14,
        metalness: 0.10,
      })
    ),
    perfumeEmerald: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x267552,
        roughness: 0.14,
        metalness: 0.10,
      })
    ),
    bookSpinesA: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      bookSpinesATex,
      regMat
    ),
    bookSpinesB: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      bookSpinesBTex,
      regMat
    ),
    bookPages: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      bookPagesTex,
      regMat
    ),
    clockFace: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      clockFaceTex,
      regMat
    ),
    paintingMetropolis: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      paintMetTex,
      regMat
    ),
    paintingPastoral: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      paintPastTex,
      regMat
    ),
    paintingStillLife: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      paintStillTex,
      regMat
    ),
    lampShadePleated: attachTexDispose(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.65,
        emissive: 0x7a4b1a,
        emissiveIntensity: 0.36,
      }),
      shadePleatedTex,
      regMat
    ),
    lampShadeBanker: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x226e3f,
        roughness: 0.18,
        metalness: 0.08,
        emissive: 0x164a28,
        emissiveIntensity: 0.38,
      })
    ),
    plantFoliage: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      foliageTex,
      regMat
    ),
    soilDark: regMat(new THREE.MeshLambertMaterial({ color: 0x2f231a })),
    breadCrust: regMat(new THREE.MeshLambertMaterial({ color: 0xa66b32 })),
    fruitApple: regMat(
      new THREE.MeshStandardMaterial({ color: 0xa62a24, roughness: 0.30, metalness: 0.04 })
    ),
    fruitLemon: regMat(
      new THREE.MeshStandardMaterial({ color: 0xd9b836, roughness: 0.38, metalness: 0.02 })
    ),
    radioDial: attachTexDispose(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.48,
        emissive: 0x6e4314,
        emissiveIntensity: 0.24,
      }),
      radioDialTex,
      regMat
    ),
    pianoKeys: attachTexDispose(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      pianoKeysTex,
      regMat
    ),
    globeOcean: regMat(
      new THREE.MeshStandardMaterial({ color: 0x3b6c80, roughness: 0.36, metalness: 0.06 })
    ),
  };
}

// =========================================================================
// SCULPTED 3D HOUSEHOLD KNICK-KNACK BUILDERS (LOW-POLY, NON-COPLANAR!)
// =========================================================================

/** Builds a soft, puffed 3D pillow (flattened low-poly ellipsoid) resting cleanly at `yBase`. */
export function addSculptedPillow(
  placer: HouseholdPropPlacer,
  u: number,
  yBase: number,
  v: number,
  wU: number,
  hY: number,
  dV: number,
  mat: THREE.Material,
  tiltX = 0,
  rotY = 0,
  tiltZ = 0
): void {
  const geo = new THREE.SphereGeometry(0.5, 10, 7);
  geo.scale(wU, hY, dV);
  // Subtle center pinch so pillow looks plush and tufted rather than a rigid egg
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const nx = px / (wU * 0.5 + 1e-5);
    const nz = pz / (dV * 0.5 + 1e-5);
    const edgeFactor = Math.min(1, nx * nx + nz * nz);
    // Flatten underside slightly and plump corners slightly
    const sqY = py < 0 ? py * 0.72 : py * (0.94 + 0.12 * (1 - edgeFactor));
    pos.setXYZ(i, px * (1 + 0.06 * Math.abs(nz)), sqY, pz * (1 + 0.06 * Math.abs(nx)));
  }
  geo.computeVertexNormals();
  placer.addMesh(geo, u, yBase + hY * 0.42, v, mat, tiltX, rotY, tiltZ);
}

/** Builds a turned brass candlestick with drip saucer, tapered wax candle, wick, and glowing flame. */
export function addCandlestick(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  opts?: { candleH?: number; redWax?: boolean; lit?: boolean; scale?: number }
): void {
  const sc = opts?.scale ?? 1.0;
  const candleH = (opts?.candleH ?? 0.16) * sc;
  const lit = opts?.lit ?? true;
  const waxMat = opts?.redWax ? pm.candleWaxRed : pm.candleWax;

  // Turned brass saucer base + stem + bobeche drip cup
  const baseH = 0.018 * sc;
  placer.addMesh(
    new THREE.CylinderGeometry(0.032 * sc, 0.052 * sc, baseH, 8),
    u,
    yBase + baseH * 0.5 + 0.001,
    v,
    pm.polishedBrass
  );
  const stemH = 0.082 * sc;
  placer.addMesh(
    new THREE.CylinderGeometry(0.012 * sc, 0.018 * sc, stemH, 7),
    u,
    yBase + baseH + stemH * 0.5,
    v,
    pm.polishedBrass
  );
  const cupH = 0.020 * sc;
  const cupY = yBase + baseH + stemH + cupH * 0.5;
  placer.addMesh(
    new THREE.CylinderGeometry(0.028 * sc, 0.014 * sc, cupH, 8),
    u,
    cupY,
    v,
    pm.polishedBrass
  );

  // Tapered wax candle resting cleanly inside bobeche cup
  const waxY0 = yBase + baseH + stemH + cupH;
  placer.addMesh(
    new THREE.CylinderGeometry(0.011 * sc, 0.014 * sc, candleH, 8),
    u,
    waxY0 + candleH * 0.5,
    v,
    waxMat
  );

  // Charred wick + warm teardrop flame
  const topY = waxY0 + candleH;
  placer.addMesh(
    new THREE.CylinderGeometry(0.002 * sc, 0.002 * sc, 0.014 * sc, 5),
    u,
    topY + 0.007 * sc,
    v,
    pm.candleWick
  );
  if (lit) {
    placer.addMesh(
      new THREE.ConeGeometry(0.010 * sc, 0.036 * sc, 6),
      u,
      topY + 0.028 * sc,
      v,
      pm.candleFlame
    );
  }
}

/** Builds a 3-branch brass dining candelabrum with three wax tapers and warm flames. */
export function addCandelabrum(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  alongU = true,
  redWax = true
): void {
  const waxMat = redWax ? pm.candleWaxRed : pm.candleWax;
  // Weighted pedestal & central stem
  placer.addMesh(new THREE.CylinderGeometry(0.038, 0.068, 0.024, 8), u, yBase + 0.013, v, pm.polishedBrass);
  placer.addMesh(new THREE.CylinderGeometry(0.014, 0.022, 0.16, 7), u, yBase + 0.104, v, pm.polishedBrass);
  // Horizontal curved crossbar spanning ±0.13m
  const barGeo = new THREE.BoxGeometry(alongU ? 0.27 : 0.016, 0.016, alongU ? 0.016 : 0.27);
  placer.addMesh(barGeo, u, yBase + 0.175, v, pm.polishedBrass);

  const offsets = [-0.125, 0, 0.125];
  for (let i = 0; i < offsets.length; i++) {
    const off = offsets[i];
    const cu = alongU ? u + off : u;
    const cv = alongU ? v : v + off;
    const cupY0 = i === 1 ? yBase + 0.195 : yBase + 0.183;
    const cH = i === 1 ? 0.17 : 0.14;
    placer.addMesh(new THREE.CylinderGeometry(0.025, 0.012, 0.018, 7), cu, cupY0 + 0.009, cv, pm.polishedBrass);
    placer.addMesh(new THREE.CylinderGeometry(0.010, 0.013, cH, 7), cu, cupY0 + 0.018 + cH * 0.5, cv, waxMat);
    const tipY = cupY0 + 0.018 + cH;
    placer.addMesh(new THREE.CylinderGeometry(0.002, 0.002, 0.012, 5), cu, tipY + 0.006, cv, pm.candleWick);
    placer.addMesh(new THREE.ConeGeometry(0.009, 0.032, 6), cu, tipY + 0.025, cv, pm.candleFlame);
  }
}

/** Builds a glazed ceramic vase with a sculpted baluster silhouette and optional indoor foliage stems. */
export function addCeramicVase(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  opts?: { mat?: THREE.Material; scale?: number; withFoliage?: boolean }
): void {
  const sc = opts?.scale ?? 1.0;
  const mat = opts?.mat ?? pm.ceramicCobalt;
  // Lower belly, shoulder, and flared neck
  placer.addMesh(new THREE.CylinderGeometry(0.068 * sc, 0.044 * sc, 0.10 * sc, 9), u, yBase + 0.051 * sc, v, mat);
  placer.addMesh(new THREE.CylinderGeometry(0.032 * sc, 0.068 * sc, 0.08 * sc, 9), u, yBase + 0.141 * sc, v, mat);
  placer.addMesh(new THREE.CylinderGeometry(0.044 * sc, 0.030 * sc, 0.045 * sc, 9), u, yBase + 0.203 * sc, v, mat);
  if (opts?.withFoliage) {
    for (let fi = 0; fi < 4; fi++) {
      const ang = (fi / 4) * Math.PI * 2 + 0.35;
      const fx = Math.cos(ang) * 0.045 * sc;
      const fz = Math.sin(ang) * 0.045 * sc;
      placer.addMesh(
        new THREE.ConeGeometry(0.032 * sc, 0.13 * sc, 5),
        u + fx,
        yBase + 0.26 * sc,
        v + fz,
        pm.plantFoliage,
        Math.sin(ang) * 0.42,
        ang,
        -Math.cos(ang) * 0.42
      );
    }
  }
}

/** Builds a glazed porcelain teacup on saucer, plus an optional rounded teapot on a brass tray. */
export function addTeaService(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  withTeapot = false,
  alongV = true
): void {
  const trayTop = withTeapot ? yBase + 0.016 : yBase + 0.001;
  if (withTeapot) {
    // Oval/rectangular polished brass serving tray
    placer.addMesh(
      new THREE.BoxGeometry(alongV ? 0.28 : 0.44, 0.014, alongV ? 0.44 : 0.28),
      u,
      yBase + 0.008,
      v,
      pm.polishedBrass
    );
  }
  const cupU = withTeapot ? (alongV ? u + 0.03 : u + 0.11) : u;
  const cupV = withTeapot ? (alongV ? v + 0.11 : v + 0.03) : v;
  // Saucer + teacup
  placer.addMesh(new THREE.CylinderGeometry(0.068, 0.048, 0.012, 9), cupU, trayTop + 0.006, cupV, pm.porcelainFloral);
  placer.addMesh(new THREE.CylinderGeometry(0.044, 0.032, 0.058, 9), cupU, trayTop + 0.041, cupV, pm.porcelainFloral);
  placer.addMesh(new THREE.BoxGeometry(0.022, 0.032, 0.010), cupU + 0.045, trayTop + 0.044, cupV, pm.porcelainFloral);

  if (withTeapot) {
    const potU = alongV ? u - 0.02 : u - 0.10;
    const potV = alongV ? v - 0.09 : v - 0.02;
    const body = new THREE.SphereGeometry(0.072, 9, 7);
    body.scale(1.0, 0.86, 1.0);
    placer.addMesh(body, potU, trayTop + 0.062, potV, pm.porcelainFloral);
    // Lid finial + spout + handle
    placer.addMesh(new THREE.SphereGeometry(0.016, 6, 5), potU, trayTop + 0.128, potV, pm.polishedBrass);
    placer.addMesh(
      new THREE.CylinderGeometry(0.009, 0.015, 0.075, 6),
      potU + 0.072,
      trayTop + 0.078,
      potV,
      pm.porcelainFloral,
      0,
      0,
      -0.78
    );
    placer.addMesh(new THREE.BoxGeometry(0.034, 0.058, 0.014), potU - 0.072, trayTop + 0.068, potV, pm.porcelainFloral);
  }
}

/** Builds a turned ceramic bowl brimming with apples & lemons. */
export function addFruitBowl(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  scale = 1.0
): void {
  placer.addMesh(
    new THREE.CylinderGeometry(0.115 * scale, 0.064 * scale, 0.064 * scale, 10),
    u,
    yBase + 0.033 * scale,
    v,
    pm.porcelainFloral
  );
  const fruits: Array<[number, number, number, THREE.Material]> = [
    [-0.038, 0.072, -0.022, pm.fruitApple],
    [0.038, 0.072, -0.018, pm.fruitLemon],
    [0.0, 0.074, 0.040, pm.fruitApple],
    [0.004, 0.102, 0.0, pm.fruitLemon],
  ];
  for (const [fu, fy, fv, fMat] of fruits) {
    placer.addMesh(
      new THREE.SphereGeometry(0.034 * scale, 7, 6),
      u + fu * scale,
      yBase + fy * scale,
      v + fv * scale,
      fMat
    );
  }
}

/** Builds a formal glazed porcelain dinner place setting (plate, side plate, brass cutlery & goblet). */
export function addPlaceSetting(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number
): void {
  placer.addMesh(new THREE.CylinderGeometry(0.105, 0.078, 0.014, 10), u, yBase + 0.008, v, pm.porcelainFloral);
  placer.addMesh(new THREE.BoxGeometry(0.012, 0.006, 0.14), u - 0.13, yBase + 0.005, v, pm.polishedBrass);
  placer.addMesh(new THREE.BoxGeometry(0.012, 0.006, 0.14), u + 0.13, yBase + 0.005, v, pm.polishedBrass);
  placer.addMesh(new THREE.CylinderGeometry(0.022, 0.016, 0.062, 7), u + 0.12, yBase + 0.033, v - 0.09, pm.polishedBrass);
}

/** Builds a stack of 2–3 slightly skewed vintage hardcover books with distinct cover & cream page edges. */
export function addBookStack(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  coverMats: THREE.Material[],
  scale = 1.0
): void {
  let yCur = yBase + 0.001;
  const count = Math.min(3, coverMats.length);
  for (let i = 0; i < count; i++) {
    const bw = (0.18 - i * 0.018) * scale;
    const bd = (0.24 - i * 0.020) * scale;
    const bh = 0.032 * scale;
    const rotY = (i - 1) * 0.16;
    // Cream paper block cleanly separated inside hardcover boards (zero coplanar!)
    placer.addMesh(
      new THREE.BoxGeometry(bw - 0.012 * scale, bh - 0.014 * scale, bd - 0.012 * scale),
      u,
      yCur + bh * 0.5,
      v,
      pm.bookPages,
      0,
      rotY,
      0
    );
    // Top & bottom covers + spine
    placer.addMesh(new THREE.BoxGeometry(bw, 0.005 * scale, bd), u, yCur + 0.0025 * scale, v, coverMats[i], 0, rotY, 0);
    placer.addMesh(new THREE.BoxGeometry(bw, 0.005 * scale, bd), u, yCur + bh - 0.0025 * scale, v, coverMats[i], 0, rotY, 0);
    placer.addMesh(
      new THREE.BoxGeometry(0.012 * scale, bh, bd),
      u - Math.cos(rotY) * (bw * 0.5 - 0.006 * scale),
      yCur + bh * 0.5,
      v + Math.sin(rotY) * (bw * 0.5 - 0.006 * scale),
      coverMats[i],
      0,
      rotY,
      0
    );
    yCur += bh + 0.001;
  }
}

/** Builds an open hardcover book with angled cream pages resting on a table or desk. */
export function addOpenBook(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  coverMat: THREE.Material,
  rotY = 0
): void {
  placer.addMesh(new THREE.BoxGeometry(0.28, 0.008, 0.20), u, yBase + 0.005, v, coverMat, 0, rotY, 0);
  // Left & right slightly fanned page blocks
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  placer.addMesh(new THREE.BoxGeometry(0.125, 0.016, 0.18), u - c * 0.064, yBase + 0.018, v + s * 0.064, pm.bookPages, 0, rotY, 0.07);
  placer.addMesh(new THREE.BoxGeometry(0.125, 0.016, 0.18), u + c * 0.064, yBase + 0.018, v - s * 0.064, pm.bookPages, 0, rotY, -0.07);
}

/** Builds a vintage arched mahogany mantel clock with brass bezel & Roman-numeral dial. */
export function addMantelClock(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  woodMat: THREE.Material,
  facing: '+u' | '-u' | '+v' | '-v'
): void {
  const rotY = facing === '+v' ? 0 : facing === '-v' ? Math.PI : facing === '+u' ? Math.PI * 0.5 : -Math.PI * 0.5;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // Base plinth, arched body & brass feet
  placer.addMesh(new THREE.BoxGeometry(0.32, 0.036, 0.12), u, yBase + 0.020, v, woodMat, 0, rotY, 0);
  placer.addMesh(new THREE.BoxGeometry(0.24, 0.18, 0.10), u, yBase + 0.128, v, woodMat, 0, rotY, 0);
  const archGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.10, 10, 1, false, Math.PI * 0.5, Math.PI);
  archGeo.rotateX(Math.PI * 0.5);
  placer.addMesh(archGeo, u, yBase + 0.218, v, woodMat, 0, rotY, 0);
  // Brass bezel cylinder + upright Roman-numeral clock face slightly proud of front
  const bezelGeo = new THREE.CylinderGeometry(0.078, 0.078, 0.010, 12);
  bezelGeo.rotateX(Math.PI * 0.5);
  placer.addMesh(bezelGeo, u + s * 0.055, yBase + 0.155, v + c * 0.055, pm.polishedBrass, 0, rotY, 0);
  placer.addMesh(
    new THREE.CircleGeometry(0.070, 12),
    u + s * 0.062,
    yBase + 0.155,
    v + c * 0.062,
    pm.clockFace,
    0,
    rotY,
    0
  );
}

/** Builds a vintage brass twin-bell bedside alarm clock with Roman-numeral face. */
export function addAlarmClock(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  facing: '+u' | '-u' | '+v' | '-v'
): void {
  const rotY = facing === '+v' ? 0 : facing === '-v' ? Math.PI : facing === '+u' ? Math.PI * 0.5 : -Math.PI * 0.5;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // Cylindrical brass drum case (axis baked to +Z so rotY points face cleanly in all 4 directions)
  const drumGeo = new THREE.CylinderGeometry(0.054, 0.054, 0.044, 10);
  drumGeo.rotateX(Math.PI * 0.5);
  placer.addMesh(drumGeo, u, yBase + 0.068, v, pm.polishedBrass, 0, rotY, 0);
  // Upright Roman-numeral clock face proud of brass drum front
  placer.addMesh(
    new THREE.CircleGeometry(0.046, 12),
    u + s * 0.024,
    yBase + 0.068,
    v + c * 0.024,
    pm.clockFace,
    0,
    rotY,
    0
  );
  // Twin brass bells atop case + feet
  for (const sgn of [-1, 1] as const) {
    const bx = sgn * 0.036;
    placer.addMesh(
      new THREE.SphereGeometry(0.022, 7, 5),
      u + c * bx,
      yBase + 0.125,
      v - s * bx,
      pm.polishedBrass
    );
    placer.addMesh(
      new THREE.CylinderGeometry(0.008, 0.010, 0.020, 6),
      u + c * (sgn * 0.032),
      yBase + 0.011,
      v - s * (sgn * 0.032),
      pm.polishedBrass
    );
  }
}

/** Builds a turned ceramic-or-brass table lamp with a flared pleated silk lampshade. */
export function addTableLamp(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  opts?: { ceramicBase?: boolean; scale?: number }
): void {
  const sc = opts?.scale ?? 1.0;
  const baseMat = opts?.ceramicBase ? pm.ceramicCobalt : pm.polishedBrass;
  // Weighted plinth + baluster base + brass stem
  placer.addMesh(new THREE.CylinderGeometry(0.052 * sc, 0.064 * sc, 0.022 * sc, 9), u, yBase + 0.012 * sc, v, pm.polishedBrass);
  placer.addMesh(new THREE.CylinderGeometry(0.034 * sc, 0.054 * sc, 0.145 * sc, 9), u, yBase + 0.095 * sc, v, baseMat);
  placer.addMesh(new THREE.CylinderGeometry(0.012 * sc, 0.014 * sc, 0.065 * sc, 7), u, yBase + 0.200 * sc, v, pm.polishedBrass);
  // Flared pleated silk shade + finial
  placer.addMesh(
    new THREE.CylinderGeometry(0.072 * sc, 0.132 * sc, 0.165 * sc, 10),
    u,
    yBase + 0.295 * sc,
    v,
    pm.lampShadePleated
  );
  placer.addMesh(new THREE.SphereGeometry(0.014 * sc, 6, 5), u, yBase + 0.390 * sc, v, pm.polishedBrass);
}

/** Builds a classic brass & emerald cased-glass banker's desk lamp. */
export function addBankersLamp(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  rotY = 0
): void {
  placer.addMesh(new THREE.CylinderGeometry(0.058, 0.072, 0.024, 9), u, yBase + 0.013, v, pm.polishedBrass);
  placer.addMesh(new THREE.CylinderGeometry(0.011, 0.014, 0.21, 7), u, yBase + 0.128, v, pm.polishedBrass);
  // Curved emerald cased-glass half-cylinder hood (domed upward in local space -> mirror-safe!)
  const hoodGeo = new THREE.CylinderGeometry(0.064, 0.064, 0.22, 8, 1, false, 0, Math.PI);
  hoodGeo.rotateZ(Math.PI * 0.5);
  placer.addMesh(hoodGeo, u, yBase + 0.245, v, pm.lampShadeBanker, 0, rotY, 0);
}

/** Builds a tall standing brass reading floor lamp with flared pleated shade. */
export function addFloorLamp(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number
): void {
  placer.addMesh(new THREE.CylinderGeometry(0.10, 0.145, 0.045, 10), u, yBase + 0.024, v, pm.polishedBrass);
  placer.addMesh(new THREE.CylinderGeometry(0.016, 0.022, 1.42, 8), u, yBase + 0.755, v, pm.polishedBrass);
  placer.addMesh(new THREE.CylinderGeometry(0.11, 0.21, 0.26, 12), u, yBase + 1.54, v, pm.lampShadePleated);
  placer.addMesh(new THREE.SphereGeometry(0.020, 7, 5), u, yBase + 1.69, v, pm.polishedBrass);
}

/** Builds an indoor potted parlor fern / houseplant in a glazed terracotta or cobalt pot. */
export function addPottedPlant(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  scale = 1.0,
  cobaltPot = false
): void {
  const potH = 0.22 * scale;
  const bodyH = 0.185 * scale;
  placer.addMesh(
    new THREE.CylinderGeometry(0.118 * scale, 0.088 * scale, bodyH, 9),
    u,
    yBase + bodyH * 0.5 + 0.002,
    v,
    cobaltPot ? pm.ceramicCobalt : pm.ceramicTerracotta
  );
  // Pot rim collar stacked cleanly above pot body + dark soil proud inside rim (zero coplanar!)
  const rimH = 0.036 * scale;
  placer.addMesh(
    new THREE.CylinderGeometry(0.138 * scale, 0.128 * scale, rimH, 9),
    u,
    yBase + bodyH + rimH * 0.5 + 0.002,
    v,
    cobaltPot ? pm.ceramicCobalt : pm.ceramicTerracotta
  );
  placer.addMesh(
    new THREE.CylinderGeometry(0.112 * scale, 0.112 * scale, 0.012 * scale, 8),
    u,
    yBase + bodyH + rimH + 0.008 * scale + 0.002,
    v,
    pm.soilDark
  );
  // Fanned parlor fern fronds
  const fronds = 6;
  for (let i = 0; i < fronds; i++) {
    const ang = (i / fronds) * Math.PI * 2;
    const rad = 0.075 * scale;
    placer.addMesh(
      new THREE.ConeGeometry(0.068 * scale, 0.28 * scale, 5),
      u + Math.cos(ang) * rad,
      yBase + potH + 0.13 * scale,
      v + Math.sin(ang) * rad,
      pm.plantFoliage,
      Math.sin(ang) * 0.55,
      ang,
      -Math.cos(ang) * 0.55
    );
  }
}

/** Builds a hammered burnished-copper tea kettle with domed lid, spout & arched handle. */
export function addCopperKettle(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number
): void {
  const body = new THREE.SphereGeometry(0.092, 9, 7);
  body.scale(1.0, 0.78, 1.0);
  placer.addMesh(body, u, yBase + 0.072, v, pm.burnishedCopper);
  placer.addMesh(new THREE.SphereGeometry(0.018, 6, 5), u, yBase + 0.152, v, pm.candleWick);
  // Spout + arched bail handle
  placer.addMesh(
    new THREE.CylinderGeometry(0.011, 0.018, 0.088, 6),
    u + 0.095,
    yBase + 0.098,
    v,
    pm.burnishedCopper,
    0,
    0,
    -0.74
  );
  placer.addMesh(new THREE.BoxGeometry(0.14, 0.014, 0.016), u, yBase + 0.195, v, pm.candleWick);
  placer.addMesh(new THREE.BoxGeometry(0.014, 0.09, 0.014), u - 0.068, yBase + 0.150, v, pm.burnishedCopper);
  placer.addMesh(new THREE.BoxGeometry(0.014, 0.09, 0.014), u + 0.068, yBase + 0.150, v, pm.burnishedCopper);
}

/** Builds a trio of graduated glazed ceramic kitchen canisters with knobbed lids. */
export function addKitchenCanisters(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number
): void {
  const specs: Array<[number, number, number, THREE.Material]> = [
    [0.0, 0.16, 0.056, pm.ceramicCobalt],
    [0.125, 0.135, 0.048, pm.porcelainFloral],
    [0.23, 0.11, 0.042, pm.ceramicTerracotta],
  ];
  for (const [du, ch, cr, mat] of specs) {
    placer.addMesh(new THREE.CylinderGeometry(cr, cr, ch, 8), u + du, yBase + ch * 0.5 + 0.001, v, mat);
    placer.addMesh(new THREE.CylinderGeometry(cr * 1.05, cr * 1.05, 0.018, 8), u + du, yBase + ch + 0.010, v, pm.polishedBrass);
    placer.addMesh(new THREE.SphereGeometry(0.012, 6, 5), u + du, yBase + ch + 0.026, v, pm.polishedBrass);
  }
}

/** Builds a wooden breadboard with a rounded sourdough loaf. */
export function addBreadBoard(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  boardMat: THREE.Material
): void {
  placer.addMesh(new THREE.BoxGeometry(0.32, 0.022, 0.22), u, yBase + 0.012, v, boardMat);
  const loaf = new THREE.SphereGeometry(0.5, 9, 6);
  loaf.scale(0.22, 0.12, 0.13);
  placer.addMesh(loaf, u - 0.02, yBase + 0.062, v, pm.breadCrust);
}

/** Builds vanity knick-knacks: carved jewelry box, faceted amber & emerald perfume bottles & brass tray. */
export function addVanitySet(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  boxMat: THREE.Material
): void {
  // Jewelry box with brass clasp
  placer.addMesh(new THREE.BoxGeometry(0.20, 0.095, 0.14), u - 0.24, yBase + 0.049, v, boxMat);
  placer.addMesh(new THREE.BoxGeometry(0.21, 0.022, 0.15), u - 0.24, yBase + 0.104, v, boxMat);
  placer.addMesh(new THREE.BoxGeometry(0.032, 0.024, 0.012), u - 0.24, yBase + 0.088, v + 0.072, pm.polishedBrass);
  // Amber & emerald faceted glass perfume bottles with brass caps
  placer.addMesh(new THREE.CylinderGeometry(0.032, 0.036, 0.088, 6), u + 0.20, yBase + 0.045, v - 0.02, pm.perfumeAmber);
  placer.addMesh(new THREE.SphereGeometry(0.018, 6, 5), u + 0.20, yBase + 0.105, v - 0.02, pm.polishedBrass);
  placer.addMesh(new THREE.CylinderGeometry(0.026, 0.030, 0.074, 6), u + 0.30, yBase + 0.038, v + 0.03, pm.perfumeEmerald);
  placer.addMesh(new THREE.SphereGeometry(0.015, 6, 5), u + 0.30, yBase + 0.088, v + 0.03, pm.polishedBrass);
}

/** Builds a vintage brass-mounted terrestrial study desk globe. */
export function addDeskGlobe(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number
): void {
  placer.addMesh(new THREE.CylinderGeometry(0.048, 0.068, 0.022, 9), u, yBase + 0.012, v, pm.polishedBrass);
  placer.addMesh(new THREE.CylinderGeometry(0.010, 0.012, 0.065, 7), u, yBase + 0.055, v, pm.polishedBrass);
  placer.addMesh(new THREE.SphereGeometry(0.088, 10, 8), u, yBase + 0.165, v, pm.globeOcean, 0.36, 0.4, 0);
  // Watertight brass meridian arc ring
  placer.addMesh(
    new THREE.TorusGeometry(0.098, 0.006, 5, 14),
    u,
    yBase + 0.165,
    v,
    pm.polishedBrass,
    0.36,
    0.4,
    0
  );
}

/** Builds a framed canvas artwork with mitered brass frame + painted canvas slightly proud of backing. */
export function addFramedArtwork(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yCenter: number,
  v: number,
  width: number,
  height: number,
  artMat: THREE.Material,
  facing: '+u' | '-u' | '+v' | '-v'
): void {
  const rotY = facing === '+v' ? 0 : facing === '-v' ? Math.PI : facing === '+u' ? Math.PI * 0.5 : -Math.PI * 0.5;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // Gilded brass outer frame
  placer.addMesh(new THREE.BoxGeometry(width, height, 0.032), u, yCenter, v, pm.polishedBrass, 0, rotY, 0);
  // Painted canvas proud of frame center (+12mm along facing normal -> zero coplanar!)
  placer.addMesh(
    new THREE.BoxGeometry(width - 0.10, height - 0.10, 0.016),
    u + s * 0.016,
    yCenter,
    v + c * 0.016,
    artMat,
    0,
    rotY,
    0
  );
}

/** Builds a 1930s arched mahogany cathedral tabletop radio with woven grille, glowing dial & brass knobs. */
export function addCathedralRadio(
  placer: HouseholdPropPlacer,
  pm: HouseholdPropMaterials,
  u: number,
  yBase: number,
  v: number,
  woodMat: THREE.Material,
  facing: '+u' | '-u' | '+v' | '-v'
): void {
  const rotY = facing === '+v' ? 0 : facing === '-v' ? Math.PI : facing === '+u' ? Math.PI * 0.5 : -Math.PI * 0.5;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  placer.addMesh(new THREE.BoxGeometry(0.32, 0.24, 0.24), u, yBase + 0.122, v, woodMat, 0, rotY, 0);
  const archGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.24, 10, 1, false, Math.PI * 0.5, Math.PI);
  archGeo.rotateX(Math.PI * 0.5);
  placer.addMesh(archGeo, u, yBase + 0.242, v, woodMat, 0, rotY, 0);
  // Front woven speaker grille & amber tuning dial proud of cabinet face
  placer.addMesh(
    new THREE.BoxGeometry(0.24, 0.26, 0.014),
    u + s * 0.124,
    yBase + 0.18,
    v + c * 0.124,
    pm.radioDial,
    0,
    rotY,
    0
  );
  // 3 brass rotary tuning knobs along bottom rail
  for (const kn of [-0.085, 0, 0.085]) {
    const knobGeo = new THREE.CylinderGeometry(0.014, 0.016, 0.020, 7);
    knobGeo.rotateX(Math.PI * 0.5);
    placer.addMesh(
      knobGeo,
      u + s * 0.132 + c * kn,
      yBase + 0.042,
      v + c * 0.132 - s * kn,
      pm.polishedBrass,
      0,
      rotY,
      0
    );
  }
}
