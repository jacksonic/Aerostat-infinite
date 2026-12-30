import * as THREE from 'three';
import { CityBuilderContext, applyBoxWorldUVs } from './shared';

/**
 * Egyptian Revival ("1930s Art Deco Luxor") architectural kit for all Blue Line stations:
 * - Procedural sandstone ashlar, hieroglyphic lotus frieze, and vertical cartouche stele textures
 * - Sculpted statues: Standing Anubis, Seated Pharaoh, Recumbent Sphinx, Granite Obelisks
 * - Architectural elements: Fluted Papyrus/Lotus Columns, Winged Sun Disks, Lotus Pendant Lanterns,
 *   Wall Lotus Torch Sconces, Offering Braziers, and Egyptian-Revival Benches
 * - Floor-to-ceiling animated Tunnel Entrance Water Features with basalt basins, battered Egyptian
 *   pylon framing, gilded ceiling weirs, downward-flowing water curtains, splash foam, and mist.
 */

export interface TunnelWaterFeatureOptions {
  parent: THREE.Object3D;
  fxParent: THREE.Object3D;
  regTmp: <T extends THREE.BufferGeometry>(g: T) => T;
  x: number;
  yFloor: number;
  yCeil: number;
  z: number;
  rotY?: number;
  waterWidth: number;
  basinDepth?: number;
  doubleSided?: boolean;
  includeWingedCrown?: boolean;
}

export interface BlueLineEgyptianKit {
  sandstoneMat: THREE.MeshStandardMaterial;
  basaltMat: THREE.MeshStandardMaterial;
  goldMat: THREE.MeshStandardMaterial;
  lapisMat: THREE.MeshStandardMaterial;
  turquoiseMat: THREE.MeshStandardMaterial;
  friezeMat: THREE.MeshStandardMaterial;
  cartoucheMat: THREE.MeshStandardMaterial;
  brazierGlowMat: THREE.MeshStandardMaterial;
  waterWeirGlowMat: THREE.MeshStandardMaterial;
  addFriezeBand: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    faceAxis?: 'z' | 'x',
    repeatMeters?: number
  ) => void;
  addCartoucheStele: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rotY?: number
  ) => void;
  addPapyrusColumn: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    yCeil: number,
    z: number,
    radius?: number
  ) => void;
  addWallPilaster: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    yCeil: number,
    z: number,
    rotY?: number,
    width?: number,
    depth?: number,
    withCartouche?: boolean
  ) => void;
  addWingedSunDisk: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    y: number,
    z: number,
    spanW: number,
    rotY?: number,
    scaleY?: number
  ) => void;
  addAnubisStatue: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    rotY?: number,
    scale?: number
  ) => void;
  addPharaohStatue: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    rotY?: number,
    scale?: number
  ) => void;
  addSphinxStatue: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    rotY?: number,
    scale?: number
  ) => void;
  addEgyptianObelisk: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    totalHeight?: number,
    rotY?: number,
    baseScale?: number
  ) => void;
  addEgyptianBench: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    len?: number,
    backOffsetZ?: number,
    rotY?: number
  ) => void;
  addLotusPendantLamp: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yCeil: number,
    z: number,
    dropLen?: number
  ) => void;
  addLotusWallSconce: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    y: number,
    z: number,
    rotY?: number
  ) => void;
  addEgyptianBrazier: (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    scale?: number
  ) => void;
  addTunnelWaterFeature: (opts: TunnelWaterFeatureOptions) => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function buildSandstoneTextures(regTex: <T extends THREE.Texture>(t: T) => T) {
  const [c, ctx] = makeCanvas(256, 256);
  const [bc, bctx] = makeCanvas(256, 256);

  ctx.fillStyle = '#c9a673';
  ctx.fillRect(0, 0, 256, 256);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 256, 256);

  // Subtle horizontal sedimentary sandstone strata + warm ochre variation
  for (let y = 0; y < 256; y += 2) {
    const tone = Math.sin(y * 0.17) * 7 + Math.cos(y * 0.43) * 4;
    const r = Math.min(255, Math.max(0, Math.round(201 + tone)));
    const g = Math.min(255, Math.max(0, Math.round(166 + tone * 0.85)));
    const b = Math.min(255, Math.max(0, Math.round(115 + tone * 0.65)));
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, y, 256, 2);
  }

  // Carved ashlar stone courses with slight mortar bevels
  const rows = 4;
  const rowH = 256 / rows;
  ctx.strokeStyle = 'rgba(84, 62, 36, 0.55)';
  ctx.lineWidth = 2;
  bctx.strokeStyle = '#383838';
  bctx.lineWidth = 3;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
    bctx.beginPath();
    bctx.moveTo(0, y);
    bctx.lineTo(256, y);
    bctx.stroke();

    const off = (r % 2) * 64;
    for (let x = off; x < 256; x += 128) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rowH);
      ctx.stroke();
      bctx.beginPath();
      bctx.moveTo(x, y);
      bctx.lineTo(x, y + rowH);
      bctx.stroke();
    }
  }

  // Fine stone grain
  let seed = 1922;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 900; i++) {
    const gx = Math.floor(rand() * 256);
    const gy = Math.floor(rand() * 256);
    const bright = rand() > 0.5;
    ctx.fillStyle = bright ? 'rgba(235,212,172,0.18)' : 'rgba(92,68,40,0.18)';
    ctx.fillRect(gx, gy, 2, 2);
    bctx.fillStyle = bright ? 'rgba(185,185,185,0.28)' : 'rgba(65,65,65,0.28)';
    bctx.fillRect(gx, gy, 2, 2);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  regTex(map);

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;
  regTex(bumpMap);

  return { map, bumpMap };
}

function drawAnkh(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  h: number,
  color: string
) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, h * 0.11);
  ctx.beginPath();
  ctx.ellipse(cx, cy - h * 0.24, h * 0.16, h * 0.22, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - h * 0.02);
  ctx.lineTo(cx, cy + h * 0.44);
  ctx.moveTo(cx - h * 0.26, cy + h * 0.04);
  ctx.lineTo(cx + h * 0.26, cy + h * 0.04);
  ctx.stroke();
}

function drawEyeOfHorus(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  color: string,
  accent: string
) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, w * 0.06);
  // Brow
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.44, cy - w * 0.18);
  ctx.quadraticCurveTo(cx, cy - w * 0.36, cx + w * 0.44, cy - w * 0.14);
  ctx.stroke();
  // Almond eye
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.36, cy);
  ctx.quadraticCurveTo(cx, cy - w * 0.20, cx + w * 0.38, cy);
  ctx.quadraticCurveTo(cx, cy + w * 0.16, cx - w * 0.36, cy);
  ctx.stroke();
  // Pupil
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(cx, cy - w * 0.01, w * 0.10, 0, Math.PI * 2);
  ctx.fill();
  // Characteristic tear & spiral markings
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.02, cy + w * 0.12);
  ctx.lineTo(cx - w * 0.06, cy + w * 0.36);
  ctx.moveTo(cx + w * 0.08, cy + w * 0.12);
  ctx.quadraticCurveTo(cx + w * 0.22, cy + w * 0.34, cx + w * 0.34, cy + w * 0.24);
  ctx.stroke();
}

function drawLotusGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  h: number,
  gold: string,
  turq: string
) {
  ctx.fillStyle = gold;
  ctx.fillRect(cx - h * 0.06, cy + h * 0.16, h * 0.12, h * 0.28);
  ctx.fillStyle = turq;
  ctx.beginPath();
  ctx.moveTo(cx, cy - h * 0.38);
  ctx.lineTo(cx - h * 0.34, cy + h * 0.18);
  ctx.lineTo(cx + h * 0.34, cy + h * 0.18);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.moveTo(cx, cy - h * 0.42);
  ctx.lineTo(cx - h * 0.16, cy + h * 0.18);
  ctx.lineTo(cx + h * 0.16, cy + h * 0.18);
  ctx.closePath();
  ctx.fill();
}

function drawDjedPillar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  h: number,
  gold: string,
  turq: string
) {
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.moveTo(cx - h * 0.18, cy + h * 0.42);
  ctx.lineTo(cx - h * 0.10, cy - h * 0.36);
  ctx.lineTo(cx + h * 0.10, cy - h * 0.36);
  ctx.lineTo(cx + h * 0.18, cy + h * 0.42);
  ctx.closePath();
  ctx.fill();
  for (let i = 0; i < 4; i++) {
    const ry = cy - h * 0.32 + i * h * 0.11;
    ctx.fillStyle = i % 2 === 0 ? turq : gold;
    ctx.fillRect(cx - h * 0.26, ry, h * 0.52, h * 0.065);
  }
}

function drawScarabGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  h: number,
  gold: string,
  turq: string
) {
  // Solar orb held above scarab
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.arc(cx, cy - h * 0.32, h * 0.11, 0, Math.PI * 2);
  ctx.fill();
  // Wings
  ctx.fillStyle = turq;
  ctx.beginPath();
  ctx.moveTo(cx - h * 0.12, cy - h * 0.06);
  ctx.lineTo(cx - h * 0.44, cy - h * 0.16);
  ctx.lineTo(cx - h * 0.38, cy + h * 0.14);
  ctx.lineTo(cx - h * 0.12, cy + h * 0.10);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx + h * 0.12, cy - h * 0.06);
  ctx.lineTo(cx + h * 0.44, cy - h * 0.16);
  ctx.lineTo(cx + h * 0.38, cy + h * 0.14);
  ctx.lineTo(cx + h * 0.12, cy + h * 0.10);
  ctx.closePath();
  ctx.fill();
  // Oval body
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.ellipse(cx, cy + h * 0.08, h * 0.15, h * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
}

function buildFriezeTextures(regTex: <T extends THREE.Texture>(t: T) => T) {
  const [c, ctx] = makeCanvas(512, 128);
  const [bc, bctx] = makeCanvas(512, 128);

  // Deep lapis-sandstone frieze background
  ctx.fillStyle = '#122c58';
  ctx.fillRect(0, 0, 512, 128);
  bctx.fillStyle = '#505050';
  bctx.fillRect(0, 0, 512, 128);

  // Top & bottom gold rail bars
  ctx.fillStyle = '#d9a94c';
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillRect(0, 118, 512, 10);
  ctx.fillRect(0, 22, 512, 4);
  ctx.fillRect(0, 102, 512, 4);
  bctx.fillStyle = '#e0e0e0';
  bctx.fillRect(0, 0, 512, 10);
  bctx.fillRect(0, 118, 512, 10);

  // Classic Egyptian alternating polychrome block border (turquoise, ochre-red, gold, lapis)
  const blockCols = ['#1e918d', '#a6422b', '#e2b75c', '#184e9c'];
  for (let x = 0; x < 512; x += 16) {
    const col = blockCols[(x / 16) % blockCols.length];
    ctx.fillStyle = col;
    ctx.fillRect(x + 1, 11, 14, 10);
    ctx.fillRect(x + 1, 107, 14, 10);
    bctx.fillStyle = '#b4b4b4';
    bctx.fillRect(x + 1, 11, 14, 10);
    bctx.fillRect(x + 1, 107, 14, 10);
  }

  // Central sandstone-tinted carved register
  ctx.fillStyle = '#193561';
  ctx.fillRect(0, 26, 512, 76);

  // Draw repeating golden & turquoise hieroglyphic register across 512px
  const drawRegister = (gCtx: CanvasRenderingContext2D, goldCol: string, turqCol: string) => {
    // 1. Ankh
    drawAnkh(gCtx, 36, 64, 54, goldCol);
    // Vertical reed divider
    gCtx.fillStyle = goldCol;
    gCtx.fillRect(72, 34, 3, 60);
    // 2. Eye of Horus
    drawEyeOfHorus(gCtx, 124, 62, 68, goldCol, turqCol);
    gCtx.fillStyle = goldCol;
    gCtx.fillRect(172, 34, 3, 60);
    // 3. Lotus blossom
    drawLotusGlyph(gCtx, 214, 64, 56, goldCol, turqCol);
    gCtx.fillStyle = goldCol;
    gCtx.fillRect(254, 34, 3, 60);
    // 4. Winged Scarab
    drawScarabGlyph(gCtx, 306, 64, 58, goldCol, turqCol);
    gCtx.fillStyle = goldCol;
    gCtx.fillRect(356, 34, 3, 60);
    // 5. Djed Pillar
    drawDjedPillar(gCtx, 394, 64, 54, goldCol, turqCol);
    gCtx.fillStyle = goldCol;
    gCtx.fillRect(430, 34, 3, 60);
    // 6. Nile water zigzag glyphs (triple wave lines)
    gCtx.strokeStyle = turqCol;
    gCtx.lineWidth = 3.2;
    for (let row = 0; row < 3; row++) {
      const wy = 46 + row * 18;
      gCtx.beginPath();
      for (let wx = 442; wx <= 502; wx += 10) {
        const dy = ((wx - 442) / 10) % 2 === 0 ? -4 : 4;
        if (wx === 442) gCtx.moveTo(wx, wy + dy);
        else gCtx.lineTo(wx, wy + dy);
      }
      gCtx.stroke();
    }
  };

  drawRegister(ctx, '#e2b55a', '#24a39d');
  drawRegister(bctx, '#eaeaea', '#c8c8c8');

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  regTex(map);

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.anisotropy = 4;
  regTex(bumpMap);

  return { map, bumpMap };
}

function buildCartoucheTextures(regTex: <T extends THREE.Texture>(t: T) => T) {
  const [c, ctx] = makeCanvas(256, 512);
  const [bc, bctx] = makeCanvas(256, 512);

  // Carved sandstone & deep lapis vertical stele
  ctx.fillStyle = '#b9935e';
  ctx.fillRect(0, 0, 256, 512);
  bctx.fillStyle = '#606060';
  bctx.fillRect(0, 0, 256, 512);

  // Recessed lapis stele tablet
  ctx.fillStyle = '#112a54';
  ctx.fillRect(18, 18, 220, 476);
  ctx.strokeStyle = '#dca94a';
  ctx.lineWidth = 6;
  ctx.strokeRect(18, 18, 220, 476);
  bctx.strokeStyle = '#ececec';
  bctx.lineWidth = 8;
  bctx.strokeRect(18, 18, 220, 476);

  const drawSteleContent = (gCtx: CanvasRenderingContext2D, gold: string, turq: string) => {
    // Top royal oval cartouche rope border
    gCtx.strokeStyle = gold;
    gCtx.lineWidth = 7;
    gCtx.beginPath();
    gCtx.roundRect(48, 52, 160, 380, 78);
    gCtx.stroke();
    // Base tie knot under cartouche
    gCtx.fillStyle = gold;
    gCtx.fillRect(62, 440, 132, 12);

    // Stacked vertical hieroglyphs inside cartouche
    // Sun disk at top
    gCtx.fillStyle = gold;
    gCtx.beginPath();
    gCtx.arc(128, 96, 20, 0, Math.PI * 2);
    gCtx.fill();
    // Eye of Horus
    drawEyeOfHorus(gCtx, 128, 164, 96, gold, turq);
    // Scarab
    drawScarabGlyph(gCtx, 128, 240, 68, gold, turq);
    // Ankh
    drawAnkh(gCtx, 128, 318, 66, gold);
    // Lotus
    drawLotusGlyph(gCtx, 128, 388, 54, gold, turq);
  };

  drawSteleContent(ctx, '#e4b758', '#22a29d');
  drawSteleContent(bctx, '#f0f0f0', '#c8c8c8');

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  regTex(map);

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.anisotropy = 4;
  regTex(bumpMap);

  return { map, bumpMap };
}

export function createBlueLineEgyptianKit(ctx: CityBuilderContext): BlueLineEgyptianKit {
  const { mats, regMat, regTex, fountainParticles } = ctx;

  const sandstoneTex = buildSandstoneTextures(regTex);
  const friezeTex = buildFriezeTextures(regTex);
  const cartoucheTex = buildCartoucheTextures(regTex);

  const sandstoneMat = regMat(
    new THREE.MeshStandardMaterial({
      map: sandstoneTex.map,
      bumpMap: sandstoneTex.bumpMap,
      bumpScale: 0.9,
      color: 0xd9bc8c,
      roughness: 0.78,
      metalness: 0.06,
    })
  );
  const basaltMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x181c26,
      roughness: 0.30,
      metalness: 0.24,
    })
  );
  const goldMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xdca946,
      roughness: 0.30,
      metalness: 0.80,
    })
  );
  const lapisMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x143e8a,
      roughness: 0.35,
      metalness: 0.22,
    })
  );
  const turquoiseMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d8d8a,
      roughness: 0.28,
      metalness: 0.20,
    })
  );
  const friezeMat = regMat(
    new THREE.MeshStandardMaterial({
      map: friezeTex.map,
      bumpMap: friezeTex.bumpMap,
      bumpScale: 1.2,
      roughness: 0.44,
      metalness: 0.28,
    })
  );
  const cartoucheMat = regMat(
    new THREE.MeshStandardMaterial({
      map: cartoucheTex.map,
      bumpMap: cartoucheTex.bumpMap,
      bumpScale: 1.3,
      roughness: 0.42,
      metalness: 0.30,
    })
  );
  const brazierGlowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe2a6,
      emissive: new THREE.Color(0xff9d2e),
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.05,
    })
  );
  const waterWeirGlowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x74e4ef,
      emissive: new THREE.Color(0x289fb0),
      emissiveIntensity: 0.78,
      roughness: 0.22,
      metalness: 0.12,
    })
  );

  // Internal mesh helpers
  const addBox = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    uvScale = 6,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    parent.add(m);
  };

  const addCyl = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    mat: THREE.Material,
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const geo = regTmp(new THREE.CylinderGeometry(rTop, rBot, h, segs));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    parent.add(m);
  };

  const addSphere = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    mat: THREE.Material,
    r: number,
    wSegs: number,
    hSegs: number,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1
  ) => {
    const geo = regTmp(new THREE.SphereGeometry(r, wSegs, hSegs));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
    m.receiveShadow = true;
    parent.add(m);
  };

  /**
   * Horizontal repeating Hieroglyphic & Lotus Frieze band with exact non-stretched UVs (v ∈ [0,1]).
   */
  const addFriezeBand = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    faceAxis: 'z' | 'x' = 'z',
    repeatMeters = 2.4
  ) => {
    const geo = regTmp(new THREE.BoxGeometry(w, h, d));
    const uv = geo.attributes.uv;
    const norm = geo.attributes.normal;
    const pos = geo.attributes.position;
    const span = faceAxis === 'z' ? w : d;
    const repU = Math.max(1, Math.round(span / repeatMeters));
    for (let i = 0; i < pos.count; i++) {
      const nx = Math.abs(norm.getX(i));
      const nz = Math.abs(norm.getZ(i));
      const py = (pos.getY(i) + h * 0.5) / Math.max(0.01, h);
      if (faceAxis === 'z' && nz > 0.5) {
        const px = (pos.getX(i) + w * 0.5) / Math.max(0.01, w);
        uv.setXY(i, px * repU, py);
      } else if (faceAxis === 'x' && nx > 0.5) {
        const pz = (pos.getZ(i) + d * 0.5) / Math.max(0.01, d);
        uv.setXY(i, pz * repU, py);
      } else {
        uv.setXY(i, 0.5, 0.04); // solid gold rail edge on top/bottom/ends
      }
    }
    const m = new THREE.Mesh(geo, friezeMat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    parent.add(m);
  };

  /**
   * Vertical carved Hieroglyphic Cartouche Stele plaque (front faces +Z after rotY).
   */
  const addCartoucheStele = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rotY = 0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = rotY;
    // Outer basalt & gold frame (staggered in Z so zero coplanars occur at medium/long range)
    addBox(grp, regTmp, basaltMat, w + 0.08, h + 0.08, d, 0, 0, 0, 4);
    addBox(grp, regTmp, goldMat, w + 0.14, 0.05, d + 0.05, 0, h * 0.5 + 0.055, 0.012, 4);
    addBox(grp, regTmp, goldMat, w + 0.14, 0.05, d + 0.05, 0, -h * 0.5 - 0.055, 0.012, 4);
    // Front cartouche face cleanly 10mm+ proud of basalt frame to avoid depth-buffer z-fighting
    const faceGeo = regTmp(new THREE.BoxGeometry(w, h, 0.02));
    const face = new THREE.Mesh(faceGeo, cartoucheMat);
    face.position.set(0, 0, d * 0.5 + 0.020);
    face.receiveShadow = true;
    grp.add(face);
    parent.add(grp);
  };

  /**
   * Sculpted Egyptian Fluted Papyrus Column with Bell-Shaped Lotus Capital & Gold/Turquoise Collar.
   */
  const addPapyrusColumn = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    yCeil: number,
    z: number,
    radius = 0.23
  ) => {
    const totalH = Math.max(2.2, yCeil - yFloor);
    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);

    // 1. Stepped basalt & sandstone plinth drum (embedded 1cm into floor to prevent floor coplanar)
    addCyl(grp, regTmp, basaltMat, radius * 1.48, radius * 1.56, 0.16, 12, 0, 0.07, 0);
    addCyl(grp, regTmp, sandstoneMat, radius * 1.24, radius * 1.40, 0.18, 12, 0, 0.22, 0);
    addCyl(grp, regTmp, goldMat, radius * 1.16, radius * 1.20, 0.07, 12, 0, 0.33, 0);

    // 2. Main tapered sandstone shaft
    const capH = Math.min(0.82, totalH * 0.18);
    const abacusH = 0.18;
    const neckH = 0.24;
    const shaftY0 = 0.36;
    const shaftY1 = totalH - abacusH - capH - neckH;
    const shaftH = Math.max(0.8, shaftY1 - shaftY0);
    const rTop = radius * 0.86;
    addCyl(grp, regTmp, sandstoneMat, rTop, radius * 1.04, shaftH + 0.04, 12, 0, shaftY0 + shaftH * 0.5, 0);

    // Lower lotus-leaf petal base wrap in turquoise & gold (generous radial clearance from shaft!)
    addCyl(grp, regTmp, turquoiseMat, radius * 1.12, radius * 1.18, 0.28, 12, 0, shaftY0 + 0.15, 0);
    addCyl(grp, regTmp, goldMat, radius * 1.15, radius * 1.15, 0.055, 12, 0, shaftY0 + 0.32, 0);

    // 3. 5-band Egyptian Necking Collar (gold / lapis / turquoise / gold) directly under capital
    addCyl(grp, regTmp, goldMat, rTop * 1.12, rTop * 1.12, 0.055, 12, 0, shaftY1 + 0.025, 0);
    addCyl(grp, regTmp, lapisMat, rTop * 1.09, rTop * 1.09, 0.075, 12, 0, shaftY1 + 0.085, 0);
    addCyl(grp, regTmp, turquoiseMat, rTop * 1.09, rTop * 1.09, 0.065, 12, 0, shaftY1 + 0.15, 0);
    addCyl(grp, regTmp, goldMat, rTop * 1.14, rTop * 1.11, 0.065, 12, 0, shaftY1 + 0.21, 0);

    // 4. Flared Open Papyrus / Lotus Bell Capital
    const capY0 = shaftY1 + neckH;
    const capRTop = radius * 1.72;
    addCyl(grp, regTmp, sandstoneMat, capRTop, rTop * 1.02, capH, 12, 0, capY0 + capH * 0.5, 0);
    // Decorative turquoise inner lotus collar + gold rim band (offset below cap top so zero coplanar with abacus!)
    addCyl(
      grp,
      regTmp,
      turquoiseMat,
      capRTop * 0.96,
      rTop * 1.18,
      capH * 0.62,
      12,
      0,
      capY0 + capH * 0.36,
      0
    );
    addCyl(grp, regTmp, goldMat, capRTop * 1.05, capRTop * 0.99, 0.08, 12, 0, capY0 + capH - 0.055, 0);
    // 6 sculpted gold lotus-rib brackets radiating up the flared bell
    const ribTilt = Math.atan2(capRTop - rTop, capH);
    const ribLen = Math.hypot(capRTop - rTop, capH) * 0.90;
    const ribMidR = (capRTop + rTop) * 0.5 + 0.022;
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2;
      const ribG = new THREE.Group();
      ribG.position.set(Math.sin(ang) * ribMidR, capY0 + capH * 0.48, Math.cos(ang) * ribMidR);
      ribG.rotation.y = ang;
      addBox(ribG, regTmp, goldMat, 0.045, ribLen, 0.045, 0, 0, 0, 4, ribTilt, 0, 0);
      grp.add(ribG);
    }

    // 5. Square Abacus Block embedded +2cm into ceiling beam/slab so top never z-fights with ceiling
    const abacusW = radius * 2.55;
    addBox(grp, regTmp, basaltMat, abacusW, abacusH * 0.58, abacusW, 0, totalH - abacusH + abacusH * 0.27, 0, 4);
    addBox(
      grp,
      regTmp,
      goldMat,
      abacusW + 0.08,
      abacusH * 0.48 + 0.02,
      abacusW + 0.08,
      0,
      totalH - abacusH * 0.21 + 0.01,
      0,
      4
    );

    parent.add(grp);
  };

  /**
   * Battered Egyptian Wall Pilaster Pier with Cavetto Capital & optional Vertical Cartouche Stele.
   * Front faces local +Z after rotY.
   */
  const addWallPilaster = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    yCeil: number,
    z: number,
    rotY = 0,
    width = 0.62,
    depth = 0.24,
    withCartouche = true
  ) => {
    const totalH = Math.max(2.0, yCeil - yFloor);
    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);
    grp.rotation.y = rotY;

    // Stepped basalt plinth (embedded 2cm back into wall and 1cm into floor -> zero back/bottom coplanars)
    addBox(grp, regTmp, basaltMat, width + 0.14, 0.47, depth + 0.10, 0, 0.225, depth * 0.5 + 0.01, 4);
    addBox(grp, regTmp, goldMat, width + 0.18, 0.07, depth + 0.13, 0, 0.495, depth * 0.5 + 0.015, 4);
    // Main sandstone pilaster pier (embedded 2cm back into wall)
    const pierH = totalH - 0.96;
    addBox(grp, regTmp, sandstoneMat, width, pierH + 0.02, depth + 0.02, 0, 0.53 + pierH * 0.5, depth * 0.5 - 0.01, 6);
    // Twin vertical gold edge fillets cleanly proud of BOTH side and front faces (zero coplanar!)
    for (const s of [-1, 1] as const) {
      addBox(
        grp,
        regTmp,
        goldMat,
        0.055,
        pierH - 0.06,
        0.045,
        s * (width * 0.5 - 0.012),
        0.53 + pierH * 0.5,
        depth + 0.016,
        4
      );
    }
    // Flared cavetto capital meeting ceiling cornice cleanly
    addBox(grp, regTmp, turquoiseMat, width + 0.08, 0.13, depth + 0.08, 0, totalH - 0.38, depth * 0.5 + 0.02, 4);
    addBox(grp, regTmp, goldMat, width + 0.16, 0.09, depth + 0.12, 0, totalH - 0.27, depth * 0.5 + 0.04, 4);
    addBox(grp, regTmp, lapisMat, width + 0.24, 0.24, depth + 0.16, 0, totalH - 0.10, depth * 0.5 + 0.06, 4);

    if (withCartouche && totalH >= 3.0) {
      // Positioned cleanly below upper lotus sconce height so cartouche and wall sconce never collide
      const cartH = totalH < 4.0 ? 0.92 : Math.min(1.28, totalH * 0.28);
      const cartY = totalH < 4.0 ? 1.46 : 1.72;
      addCartoucheStele(grp, regTmp, width * 0.66, cartH, 0.05, 0, cartY, depth + 0.035, 0);
    }

    parent.add(grp);
  };

  /**
   * Sculpted Egyptian Winged Sun Disk & Cavetto Cornice Emblem (front faces +Z after rotY).
   */
  const addWingedSunDisk = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    y: number,
    z: number,
    spanW: number,
    rotY = 0,
    scaleY = 1.0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = rotY;

    const wingHalf = spanW * 0.5;
    const h = 0.42 * scaleY;

    // Backing basalt & gold torus bar
    addBox(grp, regTmp, basaltMat, spanW + 0.22, h * 1.15, 0.12, 0, 0, 0.06, 6);
    addBox(grp, regTmp, goldMat, spanW + 0.32, h * 0.18, 0.18, 0, h * 0.63, 0.085, 6);
    addBox(grp, regTmp, goldMat, spanW + 0.28, h * 0.15, 0.16, 0, -h * 0.61, 0.085, 6);

    // 3 stepped outstretched falcon wing tiers (distinct Z depths so zero coplanars!)
    for (const side of [-1, 1] as const) {
      // Upper wing coverts (lapis blue)
      addBox(
        grp,
        regTmp,
        lapisMat,
        wingHalf * 0.88,
        h * 0.32,
        0.04,
        side * (wingHalf * 0.52),
        h * 0.24,
        0.145,
        4,
        0,
        0,
        -side * 0.05
      );
      // Middle secondary feathers (turquoise faience)
      addBox(
        grp,
        regTmp,
        turquoiseMat,
        wingHalf * 0.78,
        h * 0.28,
        0.04,
        side * (wingHalf * 0.47),
        0.0,
        0.175,
        4,
        0,
        0,
        -side * 0.08
      );
      // Lower primary feather tips (burnished gold)
      addBox(
        grp,
        regTmp,
        goldMat,
        wingHalf * 0.66,
        h * 0.24,
        0.04,
        side * (wingHalf * 0.42),
        -h * 0.24,
        0.205,
        4,
        0,
        0,
        -side * 0.11
      );
      // Tiny flanking Uraeus cobras curling beside solar disk
      addCyl(grp, regTmp, goldMat, 0.025, 0.045, h * 0.62, 7, side * (h * 0.72), -h * 0.02, 0.215, 0, 0, side * 0.28);
      addSphere(grp, regTmp, goldMat, h * 0.14, 7, 6, side * (h * 0.66), h * 0.28, 0.225, 1.1, 0.9, 1.3);
    }

    // Central gleaming Gold Solar Disk
    addSphere(grp, regTmp, goldMat, h * 0.46, 12, 10, 0, 0.02, 0.215, 1.0, 1.0, 0.55);

    parent.add(grp);
  };

  /**
   * Heroic Standing Anubis (Jackal-Headed Guardian) on a battered basalt & gold pedestal (~3.05m tall).
   * Faces local +Z after rotY.
   */
  const addAnubisStatue = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    rotY = 0,
    scale = 1.0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);
    grp.rotation.y = rotY;
    if (scale !== 1.0) grp.scale.setScalar(scale);

    // 1. Stepped basalt & sandstone pedestal (y: -0.01..0.90)
    addBox(grp, regTmp, basaltMat, 0.86, 0.16, 0.86, 0, 0.07, 0, 4);
    addBox(grp, regTmp, sandstoneMat, 0.72, 0.64, 0.72, 0, 0.46, 0, 4);
    addBox(grp, regTmp, turquoiseMat, 0.76, 0.09, 0.76, 0, 0.215, 0, 4);
    addBox(grp, regTmp, goldMat, 0.78, 0.06, 0.78, 0, 0.81, 0, 4);
    addBox(grp, regTmp, basaltMat, 0.68, 0.06, 0.68, 0, 0.87, 0, 4);
    // Cartouche stele strictly between turquoise band (top 0.26) and gold cap (bot 0.78), proud of sandstone (+0.36)
    addCartoucheStele(grp, regTmp, 0.34, 0.33, 0.03, 0, 0.525, 0.382, 0);

    const bY = 0.90;
    // 2. Striding black-basalt legs & gold anklets (left foot forward)
    addBox(grp, regTmp, basaltMat, 0.14, 0.09, 0.26, -0.13, bY + 0.04, 0.14, 4);
    addBox(grp, regTmp, basaltMat, 0.14, 0.09, 0.26, 0.13, bY + 0.04, -0.10, 4);
    addCyl(grp, regTmp, basaltMat, 0.08, 0.065, 0.78, 8, -0.13, bY + 0.46, 0.09, -0.12, 0, 0);
    addCyl(grp, regTmp, basaltMat, 0.08, 0.065, 0.78, 8, 0.13, bY + 0.46, -0.07, 0.10, 0, 0);
    addCyl(grp, regTmp, goldMat, 0.082, 0.082, 0.06, 8, -0.13, bY + 0.12, 0.12);
    addCyl(grp, regTmp, goldMat, 0.082, 0.082, 0.06, 8, 0.13, bY + 0.12, -0.10);

    // 3. Pleated Gold & Lapis Shendyt Kilt + central golden apron tab
    addCyl(grp, regTmp, goldMat, 0.21, 0.24, 0.34, 10, 0, bY + 0.92, 0.01);
    addBox(grp, regTmp, lapisMat, 0.14, 0.38, 0.05, 0, bY + 0.88, 0.23, 4);
    addBox(grp, regTmp, goldMat, 0.44, 0.07, 0.30, 0, bY + 1.11, 0.01, 4);

    // 4. Broad muscular basalt torso & Usekh gold/turquoise broad collar
    addCyl(grp, regTmp, basaltMat, 0.26, 0.17, 0.56, 10, 0, bY + 1.40, 0);
    addCyl(grp, regTmp, turquoiseMat, 0.275, 0.225, 0.12, 10, 0, bY + 1.60, 0.01);
    addCyl(grp, regTmp, goldMat, 0.288, 0.258, 0.06, 10, 0, bY + 1.67, 0.01);

    // 5. Arms + Vertical Golden Was Scepter (right hand) & Golden Ankh (left hand)
    // Right arm extended slightly forward holding scepter
    addCyl(grp, regTmp, basaltMat, 0.07, 0.06, 0.46, 8, -0.30, bY + 1.42, 0.04, -0.25, 0, 0.14);
    addCyl(grp, regTmp, basaltMat, 0.06, 0.05, 0.34, 8, -0.34, bY + 1.18, 0.20, -1.05, 0, 0);
    addCyl(grp, regTmp, goldMat, 0.076, 0.076, 0.05, 8, -0.30, bY + 1.46, 0.03);
    // Tall Golden Was Scepter grounded on plinth
    addCyl(grp, regTmp, goldMat, 0.028, 0.028, 1.98, 8, -0.35, bY + 1.00, 0.30);
    addBox(grp, regTmp, goldMat, 0.06, 0.12, 0.18, -0.35, bY + 2.02, 0.34, 4, 0.25, 0, 0);

    // Left arm at side gripping a crisp Golden Ankh (distinct crossbar thickness -> zero coplanar!)
    addCyl(grp, regTmp, basaltMat, 0.07, 0.055, 0.58, 8, 0.30, bY + 1.34, 0.0, 0, 0, -0.10);
    addCyl(grp, regTmp, goldMat, 0.076, 0.076, 0.05, 8, 0.29, bY + 1.46, 0.0);
    addBox(grp, regTmp, goldMat, 0.04, 0.26, 0.04, 0.34, bY + 0.88, 0.06, 4);
    addBox(grp, regTmp, goldMat, 0.054, 0.044, 0.16, 0.34, bY + 0.96, 0.06, 4);
    addCyl(grp, regTmp, goldMat, 0.06, 0.06, 0.048, 8, 0.34, bY + 1.05, 0.06, 0, 0, Math.PI / 2);

    // 6. Iconic Sculpted Jackal Head, Coaxial Lapis-Gold Nemes Lappets, Snout & Upright Twin Ears!
    const headY = bY + 1.84;
    addCyl(grp, regTmp, basaltMat, 0.09, 0.11, 0.14, 8, 0, headY - 0.12, 0); // neck
    addSphere(grp, regTmp, basaltMat, 0.15, 10, 8, 0, headY, 0.01, 0.92, 1.0, 1.15); // cranium
    // Elongated tapered jackal snout projecting forward along +Z
    addCyl(grp, regTmp, basaltMat, 0.048, 0.095, 0.30, 8, 0, headY - 0.04, 0.20, Math.PI / 2 + 0.08, 0, 0);
    // Glinting golden jackal eyes
    for (const s of [-1, 1] as const) {
      addSphere(grp, regTmp, goldMat, 0.022, 6, 6, s * 0.082, headY + 0.02, 0.12);
      // Tall sharp upright triangular jackal ears (gold inner ear offset cleanly forward!)
      addCyl(grp, regTmp, basaltMat, 0.012, 0.055, 0.34, 4, s * 0.085, headY + 0.27, -0.02, -0.06, 0, -s * 0.08);
      addCyl(grp, regTmp, goldMat, 0.008, 0.030, 0.22, 4, s * 0.085, headY + 0.24, 0.018, -0.06, 0, -s * 0.08);
      // Coaxial Striped Lapis & Gold Nemes headdress lappets (shared local frame -> ZERO coplanar drift!)
      const lappetGrp = new THREE.Group();
      lappetGrp.position.set(s * 0.165, headY - 0.14, 0.04);
      lappetGrp.rotation.set(0.08, 0, -s * 0.12);
      addBox(lappetGrp, regTmp, lapisMat, 0.09, 0.42, 0.14, 0, 0, 0, 4);
      addBox(lappetGrp, regTmp, goldMat, 0.108, 0.05, 0.158, 0, 0.10, 0, 4);
      addBox(lappetGrp, regTmp, goldMat, 0.108, 0.05, 0.158, 0, -0.04, 0, 4);
      grp.add(lappetGrp);
    }
    // Back Nemes crown & coaxial gold band
    addBox(grp, regTmp, lapisMat, 0.26, 0.28, 0.16, 0, headY - 0.04, -0.10, 4);
    addBox(grp, regTmp, goldMat, 0.285, 0.05, 0.185, 0, headY + 0.05, -0.10, 4);

    parent.add(grp);
  };

  /**
   * Monumental Seated Pharaoh Guardian Statue on a carved basalt & gold throne (~2.95m tall).
   * Faces local +Z after rotY.
   */
  const addPharaohStatue = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    rotY = 0,
    scale = 1.0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);
    grp.rotation.y = rotY;
    if (scale !== 1.0) grp.scale.setScalar(scale);

    // 1. Stepped sandstone & basalt throne plinth (y: -0.01..0.66)
    addBox(grp, regTmp, basaltMat, 0.90, 0.16, 1.02, 0, 0.07, 0, 4);
    addBox(grp, regTmp, sandstoneMat, 0.78, 0.44, 0.90, 0, 0.36, 0, 4);
    addBox(grp, regTmp, goldMat, 0.84, 0.08, 0.96, 0, 0.62, 0, 4);
    // Cartouche strictly inside sandstone band (y ∈ [0.16, 0.56]) & cleanly proud of z = +0.45
    addCartoucheStele(grp, regTmp, 0.36, 0.24, 0.03, 0, 0.36, 0.472, 0);

    const bY = 0.66;
    // 2. Carved Basalt Royal Throne seat + tall throne back with gold cavetto cornice
    addBox(grp, regTmp, basaltMat, 0.70, 0.62, 0.66, 0, bY + 0.31, -0.08, 4);
    addBox(grp, regTmp, goldMat, 0.74, 0.05, 0.70, 0, bY + 0.64, -0.08, 4);
    // Tall throne back slab behind shoulders
    addBox(grp, regTmp, basaltMat, 0.68, 1.62, 0.14, 0, bY + 1.15, -0.36, 4);
    addBox(grp, regTmp, lapisMat, 0.56, 1.44, 0.04, 0, bY + 1.18, -0.275, 4);
    addBox(grp, regTmp, goldMat, 0.76, 0.10, 0.22, 0, bY + 2.00, -0.34, 4);

    // 3. Seated Pharaoh legs, feet & pleated gold-and-lapis royal kilt
    addBox(grp, regTmp, sandstoneMat, 0.48, 0.09, 0.24, 0, bY + 0.045, 0.30, 4);
    for (const s of [-1, 1] as const) {
      addCyl(grp, regTmp, sandstoneMat, 0.085, 0.075, 0.58, 8, s * 0.14, bY + 0.34, 0.26);
      addCyl(grp, regTmp, sandstoneMat, 0.10, 0.09, 0.44, 8, s * 0.14, bY + 0.66, 0.08, Math.PI / 2, 0, 0);
    }
    addBox(grp, regTmp, goldMat, 0.52, 0.22, 0.46, 0, bY + 0.68, 0.06, 4);
    addBox(grp, regTmp, lapisMat, 0.16, 0.44, 0.06, 0, bY + 0.50, 0.31, 4);

    // 4. Broad sandstone/basalt torso, Usekh turquoise-gold collar & arms resting on knees
    addCyl(grp, regTmp, sandstoneMat, 0.27, 0.19, 0.62, 10, 0, bY + 1.06, -0.10);
    addCyl(grp, regTmp, turquoiseMat, 0.285, 0.235, 0.13, 10, 0, bY + 1.28, -0.09);
    addCyl(grp, regTmp, goldMat, 0.298, 0.268, 0.06, 10, 0, bY + 1.36, -0.09);
    for (const s of [-1, 1] as const) {
      addCyl(grp, regTmp, sandstoneMat, 0.072, 0.062, 0.42, 8, s * 0.30, bY + 1.08, -0.06, -0.18, 0, -s * 0.08);
      addCyl(grp, regTmp, sandstoneMat, 0.065, 0.055, 0.36, 8, s * 0.24, bY + 0.84, 0.12, Math.PI / 2 + 0.12, 0, s * 0.16);
      addCyl(grp, regTmp, goldMat, 0.078, 0.078, 0.05, 8, s * 0.30, bY + 1.15, -0.06);
    }
    // Crossed Golden Crook & Flail emblems across chest (staggered in Z -> zero coplanar!)
    addBox(grp, regTmp, goldMat, 0.04, 0.46, 0.04, 0, bY + 1.06, 0.135, 4, 0, 0, 0.58);
    addBox(grp, regTmp, goldMat, 0.04, 0.46, 0.04, 0, bY + 1.06, 0.165, 4, 0, 0, -0.58);

    // 5. Regal Pharaoh Head, Coaxial Striped Nemes Headdress, False Beard & Gold Uraeus Cobra!
    const headY = bY + 1.56;
    addSphere(grp, regTmp, sandstoneMat, 0.155, 10, 8, 0, headY, -0.06, 0.92, 1.08, 0.96);
    // Ceremonial tapered gold-banded Pharaoh beard
    addCyl(grp, regTmp, goldMat, 0.032, 0.022, 0.18, 6, 0, headY - 0.18, 0.05, -0.15, 0, 0);
    // Wide flared Nemes headdress crown & coaxial gold stripes (centered at z = -0.11, proud on all 4 sides!)
    addBox(grp, regTmp, lapisMat, 0.52, 0.30, 0.26, 0, headY + 0.05, -0.11, 4);
    addBox(grp, regTmp, goldMat, 0.545, 0.055, 0.285, 0, headY + 0.14, -0.11, 4);
    addBox(grp, regTmp, goldMat, 0.545, 0.055, 0.285, 0, headY + 0.02, -0.11, 4);
    for (const s of [-1, 1] as const) {
      const lappetGrp = new THREE.Group();
      lappetGrp.position.set(s * 0.21, headY - 0.14, -0.02);
      lappetGrp.rotation.set(0.10, 0, -s * 0.10);
      addBox(lappetGrp, regTmp, lapisMat, 0.12, 0.38, 0.14, 0, 0, 0, 4);
      addBox(lappetGrp, regTmp, goldMat, 0.138, 0.045, 0.158, 0, 0.06, 0, 4);
      addBox(lappetGrp, regTmp, goldMat, 0.138, 0.045, 0.158, 0, -0.08, 0, 4);
      grp.add(lappetGrp);
    }
    // Forehead Uraeus gold cobra hood & double crown finial
    addCyl(grp, regTmp, goldMat, 0.024, 0.038, 0.14, 6, 0, headY + 0.16, 0.07);
    addCyl(grp, regTmp, goldMat, 0.08, 0.13, 0.26, 10, 0, headY + 0.30, -0.10);
    addSphere(grp, regTmp, goldMat, 0.085, 8, 6, 0, headY + 0.44, -0.10);

    parent.add(grp);
  };

  /**
   * Monumental Recumbent Egyptian Sphinx Statue on a carved basalt & gold plinth (~1.82m tall, 2.1m long).
   * Faces local +Z after rotY.
   */
  const addSphinxStatue = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    rotY = 0,
    scale = 1.0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);
    grp.rotation.y = rotY;
    if (scale !== 1.0) grp.scale.setScalar(scale);

    // 1. Stepped rectangular basalt & sandstone plinth (y: -0.01..0.52, z ∈ [-1.05, +1.05])
    addBox(grp, regTmp, basaltMat, 1.06, 0.16, 2.16, 0, 0.07, 0, 6);
    addBox(grp, regTmp, sandstoneMat, 0.94, 0.30, 2.02, 0, 0.29, 0, 6);
    addFriezeBand(grp, regTmp, 0.98, 0.22, 1.94, 0, 0.29, 0, 'x', 1.8);
    addBox(grp, regTmp, goldMat, 1.00, 0.08, 2.08, 0, 0.48, 0, 6);

    const bY = 0.52;
    // 2. Sculpted crouching lion body (sandstone/basalt)
    // Hindquarters & back spine
    addBox(grp, regTmp, sandstoneMat, 0.62, 0.54, 1.06, 0, bY + 0.30, -0.34, 6);
    addSphere(grp, regTmp, sandstoneMat, 0.36, 10, 8, 0, bY + 0.32, -0.74, 0.92, 0.85, 1.0);
    // Muscular chest & shoulders
    addCyl(grp, regTmp, sandstoneMat, 0.32, 0.36, 0.64, 10, 0, bY + 0.42, 0.20, -0.18, 0, 0);
    // Outstretched twin front lion legs & sculpted paws reaching forward to +0.92
    for (const s of [-1, 1] as const) {
      addBox(grp, regTmp, sandstoneMat, 0.18, 0.18, 0.74, s * 0.22, bY + 0.10, 0.54, 4);
      addSphere(grp, regTmp, sandstoneMat, 0.12, 8, 6, s * 0.22, bY + 0.11, 0.90, 0.95, 0.72, 1.25);
      // Crouched hind haunches
      addSphere(grp, regTmp, sandstoneMat, 0.24, 8, 6, s * 0.26, bY + 0.24, -0.58, 0.68, 0.95, 1.35);
    }
    // Curled lion tail wrapping along right haunch
    addCyl(grp, regTmp, goldMat, 0.035, 0.04, 0.42, 6, 0.36, bY + 0.14, -0.70, Math.PI / 2, 0.35, 0);

    // 3. Gold & Turquoise Royal Broad Collar across chest
    addCyl(grp, regTmp, turquoiseMat, 0.305, 0.345, 0.14, 10, 0, bY + 0.68, 0.25, -0.15, 0, 0);
    addCyl(grp, regTmp, goldMat, 0.318, 0.328, 0.06, 10, 0, bY + 0.76, 0.26, -0.15, 0, 0);

    // 4. Regal Royal Head with Coaxial Striped Lapis & Gold Nemes Headdress & Uraeus!
    const headY = bY + 1.02;
    const headZ = 0.28;
    addSphere(grp, regTmp, sandstoneMat, 0.18, 10, 8, 0, headY, headZ + 0.04, 0.92, 1.05, 0.98);
    // Ceremonial gold Pharaoh beard
    addCyl(grp, regTmp, goldMat, 0.035, 0.024, 0.20, 6, 0, headY - 0.20, headZ + 0.17, -0.18, 0, 0);
    // Wide flared striped Nemes headdress crown & coaxial gold stripes (proud on all 4 sides!)
    addBox(grp, regTmp, lapisMat, 0.62, 0.34, 0.32, 0, headY + 0.05, headZ - 0.04, 4);
    addBox(grp, regTmp, goldMat, 0.648, 0.06, 0.348, 0, headY + 0.16, headZ - 0.04, 4);
    addBox(grp, regTmp, goldMat, 0.648, 0.06, 0.348, 0, headY + 0.02, headZ - 0.04, 4);
    for (const s of [-1, 1] as const) {
      const lappetGrp = new THREE.Group();
      lappetGrp.position.set(s * 0.25, headY - 0.18, headZ + 0.08);
      lappetGrp.rotation.set(0.14, 0, -s * 0.10);
      addBox(lappetGrp, regTmp, lapisMat, 0.14, 0.44, 0.16, 0, 0, 0, 4);
      addBox(lappetGrp, regTmp, goldMat, 0.160, 0.05, 0.180, 0, 0.08, 0, 4);
      addBox(lappetGrp, regTmp, goldMat, 0.160, 0.05, 0.180, 0, -0.08, 0, 4);
      grp.add(lappetGrp);
    }
    // Forehead gold Uraeus cobra
    addCyl(grp, regTmp, goldMat, 0.026, 0.042, 0.16, 6, 0, headY + 0.18, headZ + 0.17);

    parent.add(grp);
  };

  /**
   * Carved Tapered Granite/Sandstone Egyptian Obelisk crowned with a gleaming Gold Pyramidion.
   */
  const addEgyptianObelisk = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    totalHeight = 4.2,
    rotY = 0,
    baseScale = 1.0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);
    grp.rotation.y = rotY;

    const plinthH = Math.min(0.84, totalHeight * 0.20);
    const pyrH = Math.min(0.62, totalHeight * 0.14);
    const shaftH = Math.max(1.2, totalHeight - plinthH - pyrH);

    // 1. Stepped double basalt & sandstone plinth (embedded 1cm into floor)
    addBox(grp, regTmp, basaltMat, 0.92 * baseScale, 0.18, 0.92 * baseScale, 0, 0.08, 0, 4);
    addBox(
      grp,
      regTmp,
      sandstoneMat,
      0.74 * baseScale,
      plinthH - 0.24,
      0.74 * baseScale,
      0,
      0.16 + (plinthH - 0.24) * 0.5,
      0,
      4
    );
    addBox(grp, regTmp, goldMat, 0.80 * baseScale, 0.08, 0.80 * baseScale, 0, plinthH - 0.04, 0, 4);

    // 2. Tapered 4-sided shaft (4-seg cylinder rotated 45° so flat faces align with ±X / ±Z!)
    const botHalf = 0.27 * baseScale;
    const topHalf = 0.16 * baseScale;
    const botR = botHalf * Math.SQRT2;
    const topR = topHalf * Math.SQRT2;
    addCyl(grp, regTmp, sandstoneMat, topR, botR, shaftH, 4, 0, plinthH + shaftH * 0.5, 0, 0, Math.PI / 4, 0);

    // Sloped vertical cartouche inscription bands cleanly 13mm+ proud of shaft faces (zero z-fighting at distance!)
    const slopeAng = Math.atan2(botHalf - topHalf, shaftH);
    const midHalf = (botHalf + topHalf) * 0.5 + 0.022;
    const panelH = shaftH * 0.70;
    const panelW = topHalf * 1.42;
    for (let f = 0; f < 4; f++) {
      const fGrp = new THREE.Group();
      fGrp.rotation.y = (f * Math.PI) / 2;
      const faceGeo = regTmp(new THREE.BoxGeometry(panelW, panelH, 0.018));
      const faceMesh = new THREE.Mesh(faceGeo, cartoucheMat);
      faceMesh.position.set(0, plinthH + shaftH * 0.5, midHalf);
      faceMesh.rotation.x = -slopeAng;
      faceMesh.receiveShadow = true;
      fGrp.add(faceMesh);
      grp.add(fGrp);
    }

    // Gold collar band slightly below shaft top + Pyramidion embedded 1.5cm so no shared horizontal coplanar plane exists
    addBox(grp, regTmp, goldMat, topHalf * 2.20, 0.06, topHalf * 2.20, 0, plinthH + shaftH - 0.05, 0, 4);

    // 3. Burnished Gold Pyramidion apex
    const pyrGeo = regTmp(new THREE.ConeGeometry(topR * 1.03, pyrH + 0.015, 4));
    const pyr = new THREE.Mesh(pyrGeo, goldMat);
    pyr.position.set(0, plinthH + shaftH - 0.015 + (pyrH + 0.015) * 0.5, 0);
    pyr.rotation.y = Math.PI / 4;
    pyr.receiveShadow = true;
    grp.add(pyr);

    parent.add(grp);
  };

  /**
   * Carved Egyptian Revival Bench with basalt & gold lion-scroll end pedestals and turquoise inlay.
   */
  const addEgyptianBench = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    len = 2.8,
    backOffsetZ = 0,
    rotY = 0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);
    grp.rotation.y = rotY;

    // Mahogany & gilded sandstone seat slab
    addBox(grp, regTmp, mats.mahoganyWood, len, 0.10, 0.62, 0, 0.49, 0, 4);
    addBox(grp, regTmp, goldMat, len + 0.06, 0.04, 0.66, 0, 0.43, 0, 4);
    addBox(grp, regTmp, turquoiseMat, len - 0.36, 0.06, 0.54, 0, 0.38, 0, 4);

    // Carved basalt & gold stepped leg pedestals (stacked cleanly, zero bottom/side coplanar!)
    for (const s of [-1, 1] as const) {
      const lx = s * (len * 0.5 - 0.24);
      addBox(grp, regTmp, goldMat, 0.26, 0.08, 0.68, lx, 0.035, 0, 4);
      addBox(grp, regTmp, basaltMat, 0.22, 0.33, 0.62, lx, 0.24, 0, 4);
      addBox(grp, regTmp, goldMat, 0.14, 0.12, 0.64, lx, 0.58, 0, 4); // low gilded arm scroll
    }

    // Carved backrest with lapis inlay & gold lotus finials
    addBox(grp, regTmp, mats.mahoganyWood, len - 0.12, 0.46, 0.09, 0, 0.76, backOffsetZ, 4);
    addBox(grp, regTmp, lapisMat, len - 0.32, 0.26, 0.115, 0, 0.76, backOffsetZ, 4);
    addBox(grp, regTmp, goldMat, len - 0.04, 0.06, 0.135, 0, 1.01, backOffsetZ, 4);
    for (const s of [-1, 1] as const) {
      addSphere(grp, regTmp, goldMat, 0.065, 7, 6, s * (len * 0.5 - 0.10), 1.06, backOffsetZ);
    }

    parent.add(grp);
  };

  /**
   * Suspended Egyptian Lotus-Chalice Pendant Lantern hanging from ceiling rosette.
   */
  const addLotusPendantLamp = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yCeil: number,
    z: number,
    dropLen = 0.46
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, yCeil, z);

    // Ceiling gold rosette & lapis medallion
    addCyl(grp, regTmp, lapisMat, 0.26, 0.24, 0.05, 10, 0, -0.025, 0);
    addCyl(grp, regTmp, goldMat, 0.20, 0.16, 0.05, 10, 0, -0.06, 0);
    // Suspension brass rod
    const stemH = Math.max(0.10, dropLen - 0.26);
    addCyl(grp, regTmp, goldMat, 0.028, 0.028, stemH, 6, 0, -0.08 - stemH * 0.5, 0);
    // Inverted flared lotus chalice canopy
    const chaliceY = -0.08 - stemH;
    addCyl(grp, regTmp, goldMat, 0.07, 0.24, 0.16, 10, 0, chaliceY - 0.06, 0);
    addCyl(grp, regTmp, turquoiseMat, 0.10, 0.22, 0.07, 10, 0, chaliceY - 0.10, 0);
    // Warm glowing alabaster lotus globe + tiny gold finial
    addSphere(grp, regTmp, brazierGlowMat, 0.18, 10, 8, 0, chaliceY - 0.22, 0, 1.0, 1.08, 1.0);
    addCyl(grp, regTmp, goldMat, 0.04, 0.008, 0.08, 6, 0, chaliceY - 0.42, 0);

    parent.add(grp);
  };

  /**
   * Wall-Mounted Egyptian Lotus Torch Sconce (front projects along +Z after rotY).
   */
  const addLotusWallSconce = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    y: number,
    z: number,
    rotY = 0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = rotY;

    // Lapis & gold wall backplate (cleanly offset forward so zero coplanar with supporting pilaster!)
    addBox(grp, regTmp, goldMat, 0.22, 0.50, 0.04, 0, 0, 0.026, 4);
    addBox(grp, regTmp, lapisMat, 0.16, 0.42, 0.03, 0, 0, 0.056, 4);
    // Projecting torch bracket arm
    addBox(grp, regTmp, goldMat, 0.05, 0.05, 0.22, 0, -0.04, 0.16, 4);
    // Flared gold & turquoise lotus cup + warm alabaster flame globe
    addCyl(grp, regTmp, goldMat, 0.11, 0.04, 0.18, 8, 0, 0.04, 0.25);
    addCyl(grp, regTmp, turquoiseMat, 0.12, 0.075, 0.06, 8, 0, 0.08, 0.25);
    addSphere(grp, regTmp, brazierGlowMat, 0.10, 8, 8, 0, 0.20, 0.25, 0.88, 1.35, 0.88);

    parent.add(grp);
  };

  /**
   * Standing Carved Basalt & Gold Temple Brazier Pedestal with glowing amber-alabaster bowl.
   */
  const addEgyptianBrazier = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x: number,
    yFloor: number,
    z: number,
    scale = 1.0
  ) => {
    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);
    if (scale !== 1.0) grp.scale.setScalar(scale);

    addCyl(grp, regTmp, basaltMat, 0.22, 0.28, 0.15, 10, 0, 0.07, 0);
    addCyl(grp, regTmp, sandstoneMat, 0.11, 0.15, 0.78, 10, 0, 0.52, 0);
    addCyl(grp, regTmp, turquoiseMat, 0.14, 0.14, 0.09, 10, 0, 0.84, 0);
    addCyl(grp, regTmp, goldMat, 0.26, 0.12, 0.20, 10, 0, 0.99, 0);
    addSphere(grp, regTmp, brazierGlowMat, 0.17, 10, 8, 0, 1.13, 0, 1.0, 0.72, 1.0);

    parent.add(grp);
  };

  /**
   * Monumental Floor-to-Ceiling Egyptian Tunnel Entrance Water Feature!
   * Spans seamlessly from yFloor (carved basalt catch basin) all the way up to yCeil (cavetto
   * cornice, winged sun disk & bronze weir lip), with fluted wet basalt backing, stepped gold
   * cascade ribs, backlit turquoise side strips, shimmering pool surface, animated downward-flowing
   * water curtain shader, boiling basin foam strip, and rising ballistic mist particles!
   *
   * Local +Z faces the platform/viewer after rotY. If `doubleSided` is true, BOTH +Z and -Z faces
   * cascade from ceiling to floor (ideal for island-end and center-track-divider tunnel portals!).
   */
  const addTunnelWaterFeature = (opts: TunnelWaterFeatureOptions) => {
    const {
      parent,
      fxParent,
      regTmp,
      x,
      yFloor,
      yCeil,
      z,
      rotY = 0,
      waterWidth,
      basinDepth = 0.56,
      doubleSided = false,
      includeWingedCrown = true,
    } = opts;

    const totalH = Math.max(2.6, yCeil - yFloor);
    const basinH = 0.52;
    const poolY = 0.43; // animated fountainWater height above yFloor
    const weirY = totalH - 0.24; // bronze ceiling weir lip height above yFloor
    const curtainH = Math.max(1.4, weirY - poolY + 0.04); // slight 2cm overlap at both ends -> ZERO gaps!

    const pilasterW = Math.min(0.42, Math.max(0.26, waterWidth * 0.16));
    const totalW = waterWidth + pilasterW * 2;
    const coreThick = doubleSided ? 0.28 : 0.18;

    const grp = new THREE.Group();
    grp.position.set(x, yFloor, z);
    grp.rotation.y = rotY;
    parent.add(grp);

    const fxGrp = new THREE.Group();
    fxGrp.position.set(x, yFloor, z);
    fxGrp.rotation.y = rotY;
    fxParent.add(fxGrp);

    // 1. Dark fluted basalt core wet backwall spanning floor to ceiling (stopped below cornice to avoid top coplanar!)
    addBox(grp, regTmp, basaltMat, waterWidth + 0.06, totalH - 0.20, coreThick, 0, (totalH - 0.20) * 0.5, 0, 6);

    // 2. Flanking Battered Egyptian Pylon Pilasters rising cleanly from yFloor to yCeil
    const pilDepth = doubleSided ? coreThick + 0.24 : coreThick + 0.28;
    const pilZ = doubleSided ? 0 : 0.09;
    for (const side of [-1, 1] as const) {
      const px = side * (waterWidth * 0.5 + pilasterW * 0.5);
      // Basalt footing (embedded 1cm into floor)
      addBox(grp, regTmp, basaltMat, pilasterW + 0.10, basinH + 0.10, pilDepth + 0.10, px, (basinH + 0.08) * 0.5, pilZ, 4);
      // Warm sandstone pilaster body
      addBox(grp, regTmp, sandstoneMat, pilasterW, totalH - basinH - 0.34, pilDepth, px, basinH + (totalH - basinH - 0.34) * 0.5, pilZ, 6);
      // Repeating gold & turquoise Egyptian horizontal collar bands every ~1.8m (staggered vertically -> zero coplanar!)
      for (let by = 1.65; by < totalH - 0.75; by += 1.85) {
        addBox(grp, regTmp, goldMat, pilasterW + 0.07, 0.07, pilDepth + 0.06, px, by, pilZ, 4);
        addBox(grp, regTmp, turquoiseMat, pilasterW + 0.045, 0.09, pilDepth + 0.035, px, by + 0.09, pilZ, 4);
      }
      // Flared cavetto capital cleanly meeting ceiling cornice (lapis slightly shorter than cornice top -> zero coplanar!)
      addBox(grp, regTmp, goldMat, pilasterW + 0.10, 0.08, pilDepth + 0.08, px, totalH - 0.33, pilZ, 4);
      addBox(grp, regTmp, lapisMat, pilasterW + 0.16, 0.24, pilDepth + 0.14, px, totalH - 0.15, pilZ, 4);
    }

    // 3. Ceiling Cavetto Cornice Header spanning full width (embedded +2cm into ceiling -> zero coplanar with ceiling slab!)
    const corniceDepth = doubleSided ? coreThick + 0.44 : coreThick + 0.38;
    const corniceZ = doubleSided ? 0 : 0.14;
    addBox(grp, regTmp, sandstoneMat, totalW + 0.20, 0.24, corniceDepth, 0, totalH - 0.10, corniceZ, 6);
    addBox(grp, regTmp, goldMat, totalW + 0.28, 0.07, corniceDepth + 0.06, 0, totalH - 0.245, corniceZ, 6);

    // 4. Build cascade face(s): +1 (front/+Z) and optionally -1 (rear/-Z for double-sided portals)
    const faceDirs: readonly (-1 | 1)[] = doubleSided ? [1, -1] : [1];
    for (let fi = 0; fi < faceDirs.length; fi++) {
      const fDir = faceDirs[fi];
      const backFaceZ = fDir * (coreThick * 0.5);
      const curtainZ = backFaceZ + fDir * 0.15;
      const outerCurbZ = backFaceZ + fDir * basinDepth;
      const curbThick = 0.12;
      const innerDepth = Math.max(0.24, basinDepth - curbThick);
      const innerMidZ = backFaceZ + fDir * (innerDepth * 0.5);

      // Carved Basalt & Gold Catch Basin (grounded solidly at yFloor, non-overlapping front & side walls!)
      addBox(grp, regTmp, basaltMat, totalW + 0.14, 0.15, basinDepth + 0.06, 0, 0.065, backFaceZ + fDir * (basinDepth * 0.5), 4);
      // Front curb wall (starts at y = 0.14 cleanly atop the bottom plinth!)
      const wallOnlyH = basinH - 0.14;
      addBox(grp, regTmp, basaltMat, totalW + 0.08, wallOnlyH, curbThick, 0, 0.14 + wallOnlyH * 0.5, outerCurbZ - fDir * (curbThick * 0.5), 4);
      addBox(grp, regTmp, goldMat, totalW + 0.16, 0.07, curbThick + 0.06, 0, basinH + 0.035, outerCurbZ - fDir * (curbThick * 0.5), 4);
      // Decorative Egyptian turquoise & gold frieze strip cleanly proud of front curb face (zero coplanar!)
      addBox(
        grp,
        regTmp,
        turquoiseMat,
        waterWidth + 0.12,
        0.15,
        0.024,
        0,
        basinH * 0.54,
        outerCurbZ + fDir * 0.022,
        4
      );
      addBox(
        grp,
        regTmp,
        goldMat,
        waterWidth + 0.20,
        0.04,
        0.028,
        0,
        basinH * 0.54 + 0.105,
        outerCurbZ + fDir * 0.026,
        4
      );
      // Basin side cheek walls trimmed strictly to innerDepth behind the front curb (ZERO corner coplanar!)
      for (const side of [-1, 1] as const) {
        addBox(
          grp,
          regTmp,
          basaltMat,
          pilasterW + 0.04,
          wallOnlyH,
          innerDepth,
          side * (waterWidth * 0.5 + pilasterW * 0.5),
          0.14 + wallOnlyH * 0.5,
          innerMidZ,
          4
        );
        addBox(
          grp,
          regTmp,
          goldMat,
          pilasterW + 0.10,
          0.07,
          Math.max(0.10, innerDepth - 0.04),
          side * (waterWidth * 0.5 + pilasterW * 0.5),
          basinH + 0.035,
          backFaceZ + fDir * (Math.max(0.10, innerDepth - 0.04) * 0.5),
          4
        );
      }

      // Shimmering Animated Pool Surface inside the catch basin (mats.fountainWater, strictly non-coplanar!)
      addBox(
        grp,
        regTmp,
        mats.fountainWater,
        waterWidth + 0.02,
        0.06,
        innerDepth - 0.02,
        0,
        poolY - 0.03,
        innerMidZ,
        4
      );

      // Projecting Bronze Ceiling Water Weir Lip from which the curtain pours
      addBox(
        grp,
        regTmp,
        mats.agedBrass,
        waterWidth + 0.04,
        0.08,
        0.22,
        0,
        weirY + 0.02,
        backFaceZ + fDir * 0.12,
        4
      );

      // Stepped gleaming gold horizontal ripple weir ribs cleanly proud of wet backwall & clear of side cove strips!
      for (let ry = poolY + 0.85; ry < weirY - 0.45; ry += 1.12) {
        addBox(grp, regTmp, goldMat, waterWidth - 0.14, 0.045, 0.055, 0, ry, backFaceZ + fDir * 0.04, 4);
      }
      // Slender backlit turquoise-aqua recessed cove strips cleanly inset from pilasters & proud of backwall
      for (const side of [-1, 1] as const) {
        addBox(
          grp,
          regTmp,
          waterWeirGlowMat,
          0.042,
          curtainH - 0.12,
          0.032,
          side * (waterWidth * 0.5 - 0.045),
          poolY + curtainH * 0.5,
          backFaceZ + fDir * 0.045,
          4
        );
      }

      // Optional Sculpted Winged Sun Disk Crown mounted cleanly proud of the ceiling cornice front face!
      if (includeWingedCrown) {
        const corniceFrontZ = corniceZ + fDir * (corniceDepth * 0.5 + 0.035);
        addWingedSunDisk(
          grp,
          regTmp,
          0,
          totalH - 0.22,
          corniceFrontZ,
          Math.min(waterWidth * 0.92, 2.5),
          fDir > 0 ? 0 : Math.PI,
          0.72
        );
      }

      // Animated Floor-to-Ceiling Falling Water Curtain + Boiling Splash Foam Strip + Ballistic Mist Particles!
      const wfFx = fountainParticles.createBlueWaterwallEffects(waterWidth, curtainH, innerDepth * 0.88);
      wfFx.position.set(0, poolY - 0.01, curtainZ);
      if (fDir < 0) wfFx.rotation.y = Math.PI;
      fxGrp.add(wfFx);
    }
  };

  return {
    sandstoneMat,
    basaltMat,
    goldMat,
    lapisMat,
    turquoiseMat,
    friezeMat,
    cartoucheMat,
    brazierGlowMat,
    waterWeirGlowMat,
    addFriezeBand,
    addCartoucheStele,
    addPapyrusColumn,
    addWallPilaster,
    addWingedSunDisk,
    addAnubisStatue,
    addPharaohStatue,
    addSphinxStatue,
    addEgyptianObelisk,
    addEgyptianBench,
    addLotusPendantLamp,
    addLotusWallSconce,
    addEgyptianBrazier,
    addTunnelWaterFeature,
  };
}
