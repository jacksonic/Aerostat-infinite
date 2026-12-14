import * as THREE from 'three';
import { HotelFloorSlab, HotelStairFlight } from '../../types/world';
import { bakeGroupToParts } from './shared';

export const ENGINE_FORE_S = 4.1;
export const ENGINE_AFT_S = 82.0;
export const ENGINE_FLOOR_Y = -1.40;
export const ENGINE_GALLERY_Y = 3.25;
export const ENGINE_CEIL_Y = 10.60;

export interface TitanicEngineRoomContext {
  hullHalfBeamAt: (s: number, y: number) => number;
  applyBoxWorldUVs: (
    geo: THREE.BoxGeometry,
    w: number,
    h: number,
    d: number,
    scaleU: number,
    scaleV?: number,
    ox?: number,
    oy?: number,
    oz?: number
  ) => THREE.BoxGeometry;
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T;
  regMat: <T extends THREE.Material>(m: T) => T;
  regTex: <T extends THREE.Texture>(t: T) => T;
  maxAniso: number;
  titanicCenterX: number;
  titanicCenterZ: number;
  interiorGroup: THREE.Group;
  shipFloors: HotelFloorSlab[];
  shipStairs: HotelStairFlight[];
  brassMat: THREE.Material;
  ironMat: THREE.Material;
  addShipCol: (
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    minY: number,
    maxY: number
  ) => void;
  pushInteriorOccluder: (
    cx: number,
    cy: number,
    cz: number,
    hw: number,
    hh: number,
    hd: number,
    rx?: number,
    ry?: number,
    rz?: number,
    addInteriorMoonlight?: boolean
  ) => void;
  addInteriorConeLight: (
    id: string,
    wx: number,
    wy: number,
    wz: number,
    dx: number,
    dy: number,
    dz: number,
    innerDeg: number,
    outerDeg: number,
    range: number,
    intensity: number,
    pointIntensity: number,
    color?: number,
    phase?: number
  ) => void;
}

export interface TitanicEngineRoomResult {
  utilityBulbMat: THREE.MeshStandardMaterial;
  utilityWallLightsCount: number;
  transverseRibCount: number;
}

function buildEngineTextures(maxAniso: number): {
  plateColorTex: THREE.CanvasTexture;
  plateBumpTex: THREE.CanvasTexture;
  grateBumpTex: THREE.CanvasTexture;
  plaqueTex: THREE.CanvasTexture;
} {
  // 1. Dark Gunmetal Riveted Hull Steel & Seam Bump Texture
  const pCanvas = document.createElement('canvas');
  pCanvas.width = 256;
  pCanvas.height = 256;
  const pCtx = pCanvas.getContext('2d')!;
  pCtx.fillStyle = '#242c34';
  pCtx.fillRect(0, 0, 256, 256);

  const bCanvas = document.createElement('canvas');
  bCanvas.width = 256;
  bCanvas.height = 256;
  const bCtx = bCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 256, 256);

  for (let row = 0; row < 4; row++) {
    const y0 = row * 64;
    const tone = 30 + ((row * 17) % 10);
    pCtx.fillStyle = `rgb(${tone}, ${tone + 6}, ${tone + 12})`;
    pCtx.fillRect(0, y0, 256, 64);

    pCtx.fillStyle = '#12161b';
    pCtx.fillRect(0, y0, 256, 3);
    bCtx.fillStyle = '#383838';
    bCtx.fillRect(0, y0, 256, 3);

    const vSeam = (row * 64 + 32) % 256;
    pCtx.fillRect(vSeam, y0, 3, 64);
    bCtx.fillRect(vSeam, y0, 3, 64);

    for (let x = 8; x < 256; x += 16) {
      pCtx.fillStyle = '#323c46';
      pCtx.beginPath();
      pCtx.arc(x, y0 + 8, 2.1, 0, Math.PI * 2);
      pCtx.arc(x, y0 + 56, 2.1, 0, Math.PI * 2);
      pCtx.fill();

      bCtx.fillStyle = '#dcdcdc';
      bCtx.beginPath();
      bCtx.arc(x, y0 + 8, 2.1, 0, Math.PI * 2);
      bCtx.arc(x, y0 + 56, 2.1, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  const plateColorTex = new THREE.CanvasTexture(pCanvas);
  plateColorTex.wrapS = THREE.RepeatWrapping;
  plateColorTex.wrapT = THREE.RepeatWrapping;
  plateColorTex.repeat.set(3, 2);
  plateColorTex.colorSpace = THREE.SRGBColorSpace;
  plateColorTex.anisotropy = maxAniso;

  const plateBumpTex = new THREE.CanvasTexture(bCanvas);
  plateBumpTex.wrapS = THREE.RepeatWrapping;
  plateBumpTex.wrapT = THREE.RepeatWrapping;
  plateBumpTex.repeat.set(3, 2);
  plateBumpTex.anisotropy = maxAniso;

  // 2. Diamond-Plate Cast Iron Deck Grating Bump Texture
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 128;
  gCanvas.height = 128;
  const gCtx = gCanvas.getContext('2d')!;
  gCtx.fillStyle = '#6e6e6e';
  gCtx.fillRect(0, 0, 128, 128);
  gCtx.fillStyle = '#e0e0e0';
  for (let y = 8; y < 128; y += 16) {
    for (let x = 8; x < 128; x += 16) {
      gCtx.save();
      gCtx.translate(x, y);
      gCtx.rotate(((x + y) / 16) % 2 === 0 ? Math.PI * 0.25 : -Math.PI * 0.25);
      gCtx.fillRect(-4.5, -1.6, 9, 3.2);
      gCtx.restore();
    }
  }
  const grateBumpTex = new THREE.CanvasTexture(gCanvas);
  grateBumpTex.wrapS = THREE.RepeatWrapping;
  grateBumpTex.wrapT = THREE.RepeatWrapping;
  grateBumpTex.repeat.set(14, 48);
  grateBumpTex.anisotropy = maxAniso;

  // 3. Riveted Brass & Enamel Crew Plaque Texture
  const qCanvas = document.createElement('canvas');
  qCanvas.width = 512;
  qCanvas.height = 128;
  const qCtx = qCanvas.getContext('2d')!;
  qCtx.fillStyle = '#181a1c';
  qCtx.fillRect(0, 0, 512, 128);
  qCtx.strokeStyle = '#c89b44';
  qCtx.lineWidth = 6;
  qCtx.strokeRect(8, 8, 496, 112);
  qCtx.fillStyle = '#e8c474';
  qCtx.textAlign = 'center';
  qCtx.textBaseline = 'middle';
  qCtx.font = 'bold 28px Georgia, serif';
  qCtx.fillText('ENGINE & BOILER ROOM', 256, 48);
  qCtx.font = '18px monospace';
  qCtx.fillStyle = '#b9a67e';
  qCtx.fillText('AUTHORIZED CREW ONLY · STERN PLANT', 256, 88);
  const plaqueTex = new THREE.CanvasTexture(qCanvas);
  plaqueTex.colorSpace = THREE.SRGBColorSpace;
  plaqueTex.anisotropy = maxAniso;

  return { plateColorTex, plateBumpTex, grateBumpTex, plaqueTex };
}

function buildInwardSideHullGeo(
  sStations: number[],
  yLevels: number[],
  hullHalfBeamAt: (s: number, y: number) => number,
  side: -1 | 1,
  inset: number
): THREE.BufferGeometry {
  const cols = sStations.length;
  const rows = yLevels.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const s = sStations[i];
    const u = (s - sStations[0]) / Math.max(1, sStations[cols - 1] - sStations[0]);
    for (let j = 0; j < rows; j++) {
      const y = yLevels[j];
      const v = (y - yLevels[0]) / Math.max(1, yLevels[rows - 1] - yLevels[0]);
      const xAbs = Math.max(0.5, hullHalfBeamAt(s, y) - inset);
      positions.push(side * xAbs, y, s);
      uvs.push(u * 12, v * 3);
    }
  }

  for (let i = 0; i < cols - 1; i++) {
    for (let j = 0; j < rows - 1; j++) {
      const a = i * rows + j;
      const b = a + 1;
      const c = (i + 1) * rows + j;
      const d = c + 1;
      if (side > 0) {
        // Starboard (+X): normal must point inward (-X)
        indices.push(a, c, d, a, d, b);
      } else {
        // Port (-X): normal must point inward (+X)
        indices.push(a, d, c, a, b, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildConformingHorizontalSlabGeo(
  sStations: number[],
  yBot: number,
  yTop: number,
  hullHalfBeamAt: (s: number, y: number) => number,
  inset: number,
  uvScale: number
): THREE.BufferGeometry {
  const n = sStations.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const wTop = sStations.map((s) => Math.max(0.5, hullHalfBeamAt(s, yTop) - inset));
  const wBot = sStations.map((s) => Math.max(0.5, hullHalfBeamAt(s, yBot) - inset));

  const pushTriQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number]
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < n - 1; i++) {
    const s0 = sStations[i];
    const s1 = sStations[i + 1];
    const wt0 = wTop[i];
    const wt1 = wTop[i + 1];
    const wb0 = wBot[i];
    const wb1 = wBot[i + 1];

    // Top face (+Y)
    pushTriQuad(
      [-wt0, yTop, s0],
      [-wt1, yTop, s1],
      [wt1, yTop, s1],
      [wt0, yTop, s0],
      0, 1, 0,
      [-wt0 / uvScale, s0 / uvScale],
      [-wt1 / uvScale, s1 / uvScale],
      [wt1 / uvScale, s1 / uvScale],
      [wt0 / uvScale, s0 / uvScale]
    );

    // Bottom face (-Y)
    pushTriQuad(
      [-wb0, yBot, s0],
      [wb0, yBot, s0],
      [wb1, yBot, s1],
      [-wb1, yBot, s1],
      0, -1, 0,
      [-wb0 / uvScale, s0 / uvScale],
      [wb0 / uvScale, s0 / uvScale],
      [wb1 / uvScale, s1 / uvScale],
      [-wb1 / uvScale, s1 / uvScale]
    );

    // Port edge (-X)
    pushTriQuad(
      [-wt0, yTop, s0],
      [-wb0, yBot, s0],
      [-wb1, yBot, s1],
      [-wt1, yTop, s1],
      -1, 0, 0,
      [s0 / uvScale, yTop / uvScale],
      [s0 / uvScale, yBot / uvScale],
      [s1 / uvScale, yBot / uvScale],
      [s1 / uvScale, yTop / uvScale]
    );

    // Starboard edge (+X)
    pushTriQuad(
      [wt0, yTop, s0],
      [wt1, yTop, s1],
      [wb1, yBot, s1],
      [wb0, yBot, s0],
      1, 0, 0,
      [s0 / uvScale, yTop / uvScale],
      [s1 / uvScale, yTop / uvScale],
      [s1 / uvScale, yBot / uvScale],
      [s0 / uvScale, yBot / uvScale]
    );
  }

  // Fore cap (-Z)
  pushTriQuad(
    [-wTop[0], yTop, sStations[0]],
    [wTop[0], yTop, sStations[0]],
    [wBot[0], yBot, sStations[0]],
    [-wBot[0], yBot, sStations[0]],
    0, 0, -1,
    [-wTop[0] / uvScale, yTop / uvScale],
    [wTop[0] / uvScale, yTop / uvScale],
    [wBot[0] / uvScale, yBot / uvScale],
    [-wBot[0] / uvScale, yBot / uvScale]
  );

  // Aft cap (+Z)
  const last = n - 1;
  pushTriQuad(
    [-wTop[last], yTop, sStations[last]],
    [-wBot[last], yBot, sStations[last]],
    [wBot[last], yBot, sStations[last]],
    [wTop[last], yTop, sStations[last]],
    0, 0, 1,
    [-wTop[last] / uvScale, yTop / uvScale],
    [-wBot[last] / uvScale, yBot / uvScale],
    [wBot[last] / uvScale, yBot / uvScale],
    [wTop[last] / uvScale, yTop / uvScale]
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function buildConformingBulkheadBandGeo(
  sCenter: number,
  thickness: number,
  yVals: number[],
  xMinAtY: (y: number) => number,
  xMaxAtY: (y: number) => number,
  uvScale = 4.0
): THREE.BufferGeometry {
  const sF = sCenter - thickness * 0.5;
  const sB = sCenter + thickness * 0.5;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushTriQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number]
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let j = 0; j < yVals.length - 1; j++) {
    const y0 = yVals[j];
    const y1 = yVals[j + 1];
    const l0 = xMinAtY(y0);
    const r0 = Math.max(l0 + 0.05, xMaxAtY(y0));
    const l1 = xMinAtY(y1);
    const r1 = Math.max(l1 + 0.05, xMaxAtY(y1));

    // Aft-facing surface (+Z)
    pushTriQuad(
      [l1, y1, sB],
      [l0, y0, sB],
      [r0, y0, sB],
      [r1, y1, sB],
      0, 0, 1,
      [l1 / uvScale, y1 / uvScale],
      [l0 / uvScale, y0 / uvScale],
      [r0 / uvScale, y0 / uvScale],
      [r1 / uvScale, y1 / uvScale]
    );

    // Fore-facing surface (-Z)
    pushTriQuad(
      [l1, y1, sF],
      [r1, y1, sF],
      [r0, y0, sF],
      [l0, y0, sF],
      0, 0, -1,
      [l1 / uvScale, y1 / uvScale],
      [r1 / uvScale, y1 / uvScale],
      [r0 / uvScale, y0 / uvScale],
      [l0 / uvScale, y0 / uvScale]
    );

    // Left bevel edge (-X)
    pushTriQuad(
      [l1, y1, sF],
      [l0, y0, sF],
      [l0, y0, sB],
      [l1, y1, sB],
      -1, 0, 0,
      [sF / uvScale, y1 / uvScale],
      [sF / uvScale, y0 / uvScale],
      [sB / uvScale, y0 / uvScale],
      [sB / uvScale, y1 / uvScale]
    );

    // Right bevel edge (+X)
    pushTriQuad(
      [r1, y1, sB],
      [r0, y0, sB],
      [r0, y0, sF],
      [r1, y1, sF],
      1, 0, 0,
      [sB / uvScale, y1 / uvScale],
      [sB / uvScale, y0 / uvScale],
      [sF / uvScale, y0 / uvScale],
      [sF / uvScale, y1 / uvScale]
    );
  }

  // Bottom cap (-Y) and Top cap (+Y)
  const yBot = yVals[0];
  const lBot = xMinAtY(yBot);
  const rBot = Math.max(lBot + 0.05, xMaxAtY(yBot));
  pushTriQuad(
    [lBot, yBot, sF],
    [rBot, yBot, sF],
    [rBot, yBot, sB],
    [lBot, yBot, sB],
    0, -1, 0,
    [lBot / uvScale, sF / uvScale],
    [rBot / uvScale, sF / uvScale],
    [rBot / uvScale, sB / uvScale],
    [lBot / uvScale, sB / uvScale]
  );

  const yTop = yVals[yVals.length - 1];
  const lTop = xMinAtY(yTop);
  const rTop = Math.max(lTop + 0.05, xMaxAtY(yTop));
  pushTriQuad(
    [lTop, yTop, sF],
    [lTop, yTop, sB],
    [rTop, yTop, sB],
    [rTop, yTop, sF],
    0, 1, 0,
    [lTop / uvScale, sF / uvScale],
    [lTop / uvScale, sB / uvScale],
    [rTop / uvScale, sB / uvScale],
    [rTop / uvScale, sF / uvScale]
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function buildTitanicEngineRoom(
  ctx: TitanicEngineRoomContext
): TitanicEngineRoomResult {
  const {
    hullHalfBeamAt,
    applyBoxWorldUVs,
    regGeo,
    regMat,
    regTex,
    maxAniso,
    titanicCenterX,
    titanicCenterZ,
    interiorGroup,
    shipFloors,
    shipStairs,
    brassMat,
    ironMat,
    addShipCol,
    pushInteriorOccluder,
    addInteriorConeLight,
  } = ctx;

  const { plateColorTex, plateBumpTex, grateBumpTex, plaqueTex } =
    buildEngineTextures(maxAniso);
  regTex(plateColorTex);
  regTex(plateBumpTex);
  regTex(grateBumpTex);
  regTex(plaqueTex);

  const engineHullSteelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4652,
      map: plateColorTex,
      bumpMap: plateBumpTex,
      bumpScale: 1.65,
      roughness: 0.66,
      metalness: 0.64,
    })
  );

  const engineFloorMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x242b33,
      bumpMap: grateBumpTex,
      bumpScale: 1.35,
      roughness: 0.56,
      metalness: 0.62,
    })
  );

  const engineRibMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x181f26,
      roughness: 0.54,
      metalness: 0.76,
    })
  );

  const boilerShellMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d2228,
      bumpMap: plateBumpTex,
      bumpScale: 1.15,
      roughness: 0.70,
      metalness: 0.58,
    })
  );

  const engineGreenMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x263b34,
      roughness: 0.50,
      metalness: 0.48,
    })
  );

  const steelShaftMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa0aab4,
      roughness: 0.28,
      metalness: 0.90,
    })
  );

  const boilerEmberMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x451608,
      emissive: 0xc94212,
      emissiveIntensity: 0.85,
      roughness: 0.85,
      metalness: 0.05,
    })
  );

  const utilityBulbMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9a05b,
      emissive: 0xd98a36,
      emissiveIntensity: 0.92,
      roughness: 0.24,
      metalness: 0.1,
    })
  );

  const plaqueMat = regMat(
    new THREE.MeshStandardMaterial({
      map: plaqueTex,
      roughness: 0.42,
      metalness: 0.55,
    })
  );

  const protoGroup = new THREE.Group();
  const tmpGeos: THREE.BufferGeometry[] = [];
  const trackTmp = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };

  const addBox = (
    mat: THREE.Material,
    sx: number,
    y: number,
    s: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0,
    uvScale = 4.0
  ) => {
    const geo = trackTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale, uvScale, sx, y, s)
    );
    const m = new THREE.Mesh(geo, mat);
    m.position.set(sx, y, s);
    if (rx !== 0 || ry !== 0 || rz !== 0) {
      m.rotation.set(rx, ry, rz);
    }
    protoGroup.add(m);
    return m;
  };

  const addCyl = (
    mat: THREE.Material,
    sx: number,
    y: number,
    s: number,
    rTop: number,
    rBot: number,
    h: number,
    segs = 14,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const geo = trackTmp(new THREE.CylinderGeometry(rTop, rBot, h, segs));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(sx, y, s);
    if (rx !== 0 || ry !== 0 || rz !== 0) {
      m.rotation.set(rx, ry, rz);
    }
    protoGroup.add(m);
    return m;
  };

  // =========================================================================
  // 1. WATERPROOF CONFORMING RIBBED STEEL HULL SHELL & OVERHEAD DECKHEAD
  //    Span: s in [4.1 .. 82.0], y in [-1.40 .. 10.60]
  //    Note: floor underside (-1.68) stays safely above WATER_LEVEL_Y (-2.20) + 0.19 wave
  // =========================================================================
  const hullStations: number[] = [];
  for (let i = 0; i <= 16; i++) {
    hullStations.push(THREE.MathUtils.lerp(ENGINE_FORE_S, ENGINE_AFT_S, i / 16));
  }
  const hullYLevels = [-1.68, 3.15, 7.25, ENGINE_CEIL_Y + 0.04];

  for (const side of [-1, 1] as const) {
    const wallGeo = trackTmp(
      buildInwardSideHullGeo(hullStations, hullYLevels, hullHalfBeamAt, side, 0.45)
    );
    const wallMesh = new THREE.Mesh(wallGeo, engineHullSteelMat);
    protoGroup.add(wallMesh);
  }

  // Steel Tank-Top Lower Deck Floor (y = -1.40, thick 0.28 -> bottom -1.68 above ocean)
  protoGroup.add(
    new THREE.Mesh(
      trackTmp(
        buildConformingHorizontalSlabGeo(
          hullStations,
          ENGINE_FLOOR_Y - 0.28,
          ENGINE_FLOOR_Y,
          hullHalfBeamAt,
          0.43,
          2.5
        )
      ),
      engineFloorMat
    )
  );
  // Solid Riveted Overhead Ceiling Deckhead (y = 10.60, top 10.88 strictly below B_DECK_Y = 11.45)
  protoGroup.add(
    new THREE.Mesh(
      trackTmp(
        buildConformingHorizontalSlabGeo(
          hullStations,
          ENGINE_CEIL_Y,
          ENGINE_CEIL_Y + 0.28,
          hullHalfBeamAt,
          0.43,
          4.0
        )
      ),
      engineHullSteelMat
    )
  );
  for (const [sA, sB, hw] of [
    [4.1, 58.0, 13.4],
    [58.0, 82.0, 12.2],
  ] as Array<[number, number, number]>) {
    pushInteriorOccluder(
      titanicCenterX,
      ENGINE_CEIL_Y + 0.14,
      titanicCenterZ + (sA + sB) * 0.5,
      hw,
      0.16,
      (sB - sA) * 0.5 + 0.1,
      0,
      0,
      0,
      true
    );
  }

  // Fore Engine-Room Steel Bulkhead Liner (s = 4.28, splits around [-2.0, +2.0] D-Deck doorway & solid under y=3.25)
  protoGroup.add(
    new THREE.Mesh(
      trackTmp(
        buildConformingBulkheadBandGeo(
          4.28,
          0.22,
          [-1.68, 0.0, 1.6, ENGINE_GALLERY_Y - 0.04],
          (y) => -(hullHalfBeamAt(4.28, y) - 0.43),
          (y) => hullHalfBeamAt(4.28, y) - 0.43,
          4.0
        )
      ),
      engineHullSteelMat
    )
  );
  protoGroup.add(
    new THREE.Mesh(
      trackTmp(
        buildConformingBulkheadBandGeo(
          4.28,
          0.22,
          [ENGINE_GALLERY_Y - 0.04, 7.25, ENGINE_CEIL_Y + 0.28],
          (y) => -(hullHalfBeamAt(4.28, y) - 0.43),
          () => -2.0,
          4.0
        )
      ),
      engineHullSteelMat
    )
  );
  protoGroup.add(
    new THREE.Mesh(
      trackTmp(
        buildConformingBulkheadBandGeo(
          4.28,
          0.22,
          [ENGINE_GALLERY_Y - 0.04, 7.25, ENGINE_CEIL_Y + 0.28],
          () => 2.0,
          (y) => hullHalfBeamAt(4.28, y) - 0.43,
          4.0
        )
      ),
      engineHullSteelMat
    )
  );
  addBox(engineHullSteelMat, 0, (ENGINE_GALLERY_Y + 2.66 + ENGINE_CEIL_Y + 0.28) * 0.5, 4.28, 4.08, ENGINE_CEIL_Y + 0.28 - (ENGINE_GALLERY_Y + 2.66), 0.22);
  // Riveted watertight doorway frame & swung-open heavy steel dogged bulkhead doors + crew plaque
  addBox(engineRibMat, -2.14, ENGINE_GALLERY_Y + 1.38, 4.34, 0.28, 2.76, 0.34);
  addBox(engineRibMat, 2.14, ENGINE_GALLERY_Y + 1.38, 4.34, 0.28, 2.76, 0.34);
  addBox(engineRibMat, 0, ENGINE_GALLERY_Y + 2.74, 4.34, 4.56, 0.24, 0.34);
  for (const side of [-1, 1] as const) {
    addBox(engineRibMat, side * 2.08, ENGINE_GALLERY_Y + 1.32, 4.88, 0.10, 2.52, 0.96);
    addBox(brassMat, side * 2.02, ENGINE_GALLERY_Y + 1.32, 5.18, 0.14, 0.28, 0.12);
  }
  addBox(plaqueMat, 0, ENGINE_GALLERY_Y + 3.22, 4.44, 3.2, 0.78, 0.08);
  pushInteriorOccluder(titanicCenterX, 4.6, titanicCenterZ + 4.28, 12.2, 6.0, 0.14, 0, 0, 0, true);

  // Aft Watertight Stern Bulkhead (s = 82.0) with Twin + Center Propeller Shaft Stuffing Glands
  protoGroup.add(
    new THREE.Mesh(
      trackTmp(
        buildConformingBulkheadBandGeo(
          ENGINE_AFT_S,
          0.38,
          [-1.68, 0.0, 1.6, 3.15, 7.25, ENGINE_CEIL_Y + 0.28],
          (y) => -(hullHalfBeamAt(ENGINE_AFT_S, y) - 0.43),
          (y) => hullHalfBeamAt(ENGINE_AFT_S, y) - 0.43,
          4.0
        )
      ),
      engineHullSteelMat
    )
  );
  for (const glandX of [-4.8, 0.0, 4.8]) {
    addCyl(engineRibMat, glandX, ENGINE_FLOOR_Y + 1.25, ENGINE_AFT_S - 0.35, 0.92, 1.05, 0.65, 16, Math.PI * 0.5, 0, 0);
    addCyl(brassMat, glandX, ENGINE_FLOOR_Y + 1.25, ENGINE_AFT_S - 0.68, 0.74, 0.74, 0.18, 16, Math.PI * 0.5, 0, 0);
  }
  pushInteriorOccluder(titanicCenterX, 4.6, titanicCenterZ + ENGINE_AFT_S, 11.4, 6.0, 0.22, 0, 0, 0, true);

  // Hull Side Occluders segmented to trace Titanic's real aft curve cleanly
  for (const [sA, sB, hw] of [
    [4.1, 58.0, 13.65],
    [58.0, 70.0, 13.34],
    [70.0, 82.0, 12.40],
  ] as Array<[number, number, number]>) {
    const midS = (sA + sB) * 0.5;
    const hd = (sB - sA) * 0.5;
    for (const side of [-1, 1] as const) {
      pushInteriorOccluder(
        titanicCenterX + side * hw,
        4.6,
        titanicCenterZ + midS,
        0.25,
        6.0,
        hd,
        0,
        0,
        0,
        true
      );
    }
  }

  // 24 Heavy Transverse Steel Hull Ribs + Overhead Deckhead I-Beams + Gusset Knees (s = 6.0 .. 79.6)
  let transverseRibCount = 0;
  const upperRibH = ENGINE_CEIL_Y - 3.15;
  const lowerRibH = 3.15 - ENGINE_FLOOR_Y;
  for (let rs = 6.0; rs <= 80.2; rs += 3.2) {
    transverseRibCount++;
    const xCeil = Math.min(hullHalfBeamAt(rs, ENGINE_CEIL_Y), hullHalfBeamAt(rs, ENGINE_CEIL_Y - 0.5)) - 0.46;
    const spanBeam = xCeil * 2 - 0.04;
    const xWallUpper = Math.min(hullHalfBeamAt(rs, 3.15), hullHalfBeamAt(rs, ENGINE_CEIL_Y)) - 0.46;
    const xLowerSafe = Math.min(hullHalfBeamAt(rs, ENGINE_FLOOR_Y) - 0.46, xWallUpper);

    // Overhead transverse deckhead I-beam + lower web flange
    addBox(engineRibMat, 0, ENGINE_CEIL_Y - 0.22, rs, spanBeam, 0.44, 0.38);
    addBox(engineRibMat, 0, ENGINE_CEIL_Y - 0.46, rs, spanBeam - 0.3, 0.10, 0.54);

    for (const side of [-1, 1] as const) {
      // Upper vertical steel wall frame web + raised inner flange hugging the hull plate
      addBox(engineRibMat, side * (xWallUpper - 0.30), 3.15 + upperRibH * 0.5, rs, 0.60, upperRibH, 0.36);
      addBox(engineRibMat, side * (xWallUpper - 0.58), 3.15 + upperRibH * 0.5, rs, 0.12, upperRibH, 0.54);
      // Lower bilge wall frame web + flange inset inside the turn-of-bilge taper
      addBox(engineRibMat, side * (xLowerSafe - 0.30), ENGINE_FLOOR_Y + lowerRibH * 0.5, rs, 0.60, lowerRibH, 0.36);
      addBox(engineRibMat, side * (xLowerSafe - 0.58), ENGINE_FLOOR_Y + lowerRibH * 0.5, rs, 0.12, lowerRibH, 0.54);
      // Lower bilge gusset knee & upper deckhead haunch bracket
      addBox(engineRibMat, side * (xLowerSafe - 0.88), ENGINE_FLOOR_Y + 0.52, rs, 0.85, 1.05, 0.34, 0, 0, side * 0.42);
      addBox(engineRibMat, side * (xCeil - 0.92), ENGINE_CEIL_Y - 0.78, rs, 0.95, 0.95, 0.34, 0, 0, -side * 0.45);
    }
  }

  // Continuous Horizontal Hull Stringer Channels & 4 Longitudinal Ceiling Box Girders
  for (const sy of [ENGINE_FLOOR_Y + 2.2, 5.45, 8.85]) {
    for (const [sA, sB] of [
      [4.2, 58.0],
      [58.0, 70.0],
      [70.0, 81.9],
    ] as Array<[number, number]>) {
      const sMid = (sA + sB) * 0.5;
      const d = sB - sA;
      const xIn = Math.min(hullHalfBeamAt(sA, sy), hullHalfBeamAt(sB, sy)) - 0.58;
      for (const side of [-1, 1] as const) {
        addBox(engineRibMat, side * xIn, sy, sMid, 0.22, 0.28, d);
      }
    }
  }
  for (const gx of [-9.4, -3.6, 3.6, 9.4]) {
    addBox(
      engineRibMat,
      gx,
      ENGINE_CEIL_Y - 0.62,
      (ENGINE_FORE_S + ENGINE_AFT_S) * 0.5,
      0.34,
      0.42,
      ENGINE_AFT_S - ENGINE_FORE_S - 0.2
    );
  }

  // =========================================================================
  // 2. FRONT SECTION: SCOTCH MARINE BOILER ROOMS (s = 17.5 .. 42.5)
  //    6 Twin-Ended Fire-Tube Boilers + Glowing Furnace Doors + Overhead Steam Mains
  // =========================================================================
  const boilerBayCentersS = [20.5, 29.5, 38.5];
  const boilerRadius = 2.22;
  const boilerLength = 5.75;
  const boilerCenterY = ENGINE_FLOOR_Y + 3.45; // +2.05

  for (let bIdx = 0; bIdx < boilerBayCentersS.length; bIdx++) {
    const bs = boilerBayCentersS[bIdx];
    for (const side of [-1, 1] as const) {
      const bx = side * 6.2;

      // Cast-iron curved saddle cradles bolted to tank-top floor
      for (const ds of [-1.75, 0.0, 1.75]) {
        addBox(engineRibMat, bx, ENGINE_FLOOR_Y + 0.62, bs + ds, 3.3, 1.24, 0.52);
      }

      // Main cylindrical riveted Scotch Marine Boiler Drum (oriented along ship axis s)
      addCyl(boilerShellMat, bx, boilerCenterY, bs, boilerRadius, boilerRadius, boilerLength, 20, Math.PI * 0.5, 0, 0);
      // Heavy riveted girth bands & front/aft brass boiler plates
      for (const ds of [-2.4, -0.8, 0.8, 2.4]) {
        addCyl(engineRibMat, bx, boilerCenterY, bs + ds, boilerRadius + 0.05, boilerRadius + 0.05, 0.14, 20, Math.PI * 0.5, 0, 0);
      }
      addCyl(brassMat, bx, boilerCenterY, bs - boilerLength * 0.5 + 0.04, boilerRadius + 0.03, boilerRadius + 0.03, 0.08, 20, Math.PI * 0.5, 0, 0);
      addCyl(brassMat, bx, boilerCenterY, bs + boilerLength * 0.5 - 0.04, boilerRadius + 0.03, boilerRadius + 0.03, 0.08, 20, Math.PI * 0.5, 0, 0);

      // Top steam dome, stop valve, & brass pressure gauge cluster
      addCyl(boilerShellMat, bx, boilerCenterY + boilerRadius + 0.38, bs, 0.62, 0.68, 0.85, 12);
      addCyl(brassMat, bx, boilerCenterY + boilerRadius + 0.85, bs, 0.42, 0.42, 0.16, 12);

      // Three glowing furnace fireboxes on both fore & aft ends of each double-ended boiler
      for (const endDir of [-1, 1] as const) {
        const faceZ = bs + endDir * (boilerLength * 0.5 + 0.03);
        for (const [fxOff, fyOff] of [
          [-0.92, -0.82],
          [0.0, -1.06],
          [0.92, -0.82],
        ] as Array<[number, number]>) {
          addBox(engineRibMat, bx + fxOff, boilerCenterY + fyOff, faceZ + endDir * 0.04, 0.68, 0.68, 0.12);
          addBox(boilerEmberMat, bx + fxOff, boilerCenterY + fyOff, faceZ + endDir * 0.07, 0.48, 0.46, 0.06);
          addBox(ironMat, bx + fxOff, boilerCenterY + fyOff + 0.06, faceZ + endDir * 0.10, 0.50, 0.06, 0.05);
          addBox(ironMat, bx + fxOff, boilerCenterY + fyOff - 0.10, faceZ + endDir * 0.10, 0.50, 0.06, 0.05);
        }
        // Brass water-level sight gauge & pressure dial
        addCyl(brassMat, bx, boilerCenterY + 1.05, faceZ + endDir * 0.08, 0.24, 0.24, 0.08, 12, Math.PI * 0.5, 0, 0);
      }

      // Riveted diagonal smoke uptake breeching rising into ceiling trunks under Funnels #2 & #3
      addBox(engineRibMat, bx * 0.86, ENGINE_CEIL_Y - 3.05, bs, 1.95, 6.2, 3.2, 0, 0, -side * 0.22);

      // Heavy overhead high-pressure main steam header pipe feeding aft engines
      addBox(steelShaftMat, side * 5.2, 5.75, bs, 0.32, 1.25, 0.32);

      // Walkability collider & shadow occluder tightly bounding boiler drum (leaves center aisle & outer aisle clear)
      addShipCol(bx - 2.32, bx + 2.32, bs - 2.95, bs + 2.95, ENGINE_FLOOR_Y - 0.2, 4.65);
      pushInteriorOccluder(
        titanicCenterX + bx,
        boilerCenterY - 0.2,
        titanicCenterZ + bs,
        2.15,
        2.1,
        2.8,
        0,
        0,
        0,
        true
      );
    }

    // Centerline Stoking Grates / Feed Pump Island & Outer Bunker Ash Chutes
    addBox(ironMat, 0, ENGINE_FLOOR_Y + 0.18, bs, 0.95, 0.36, 1.35);
    addCyl(brassMat, 0, ENGINE_FLOOR_Y + 0.62, bs - 0.25, 0.20, 0.20, 0.55, 10);
    addShipCol(-0.55, 0.55, bs - 0.72, bs + 0.72, ENGINE_FLOOR_Y - 0.2, ENGINE_FLOOR_Y + 1.2);
  }

  // Overhead High-Pressure Main Steam Supply Piping running fore -> aft into the engines (y = 6.25)
  for (const side of [-1, 1] as const) {
    addCyl(boilerShellMat, side * 5.2, 6.25, 41.2, 0.28, 0.28, 43.0, 12, Math.PI * 0.5, 0, 0);
    for (let ps = 20.5; ps <= 61.5; ps += 4.5) {
      addCyl(brassMat, side * 5.2, 6.25, ps, 0.34, 0.34, 0.16, 12, Math.PI * 0.5, 0, 0);
    }
    // Coal Bunker Retaining Chutes lining the outer boiler hull knees (flush behind rib edge with collider)
    addBox(engineRibMat, side * 12.95, ENGINE_FLOOR_Y + 0.85, 29.5, 1.0, 1.70, 26.0);
    addShipCol(
      side < 0 ? -13.2 : 12.42,
      side < 0 ? -12.42 : 13.2,
      16.4,
      42.6,
      ENGINE_FLOOR_Y - 0.2,
      ENGINE_FLOOR_Y + 1.8
    );
  }

  // =========================================================================
  // 3. BACK SECTION: VAST RECIPROCATING STEAM ENGINE HALL (s = 50.5 .. 81.8)
  //    Twin 4-Cylinder Triple-Expansion Engines + Center Low-Pressure Parsons Turbine
  // =========================================================================
  const cylZs = [54.6, 59.6, 64.6, 69.6];
  const cylRadii = [1.52, 1.15, 1.36, 1.56];

  for (const side of [-1, 1] as const) {
    const ex = side * 5.6;

    // Massive cast-iron engine bedplate & crankshaft sump (y = -1.40 .. -0.35)
    addBox(engineGreenMat, ex, ENGINE_FLOOR_Y + 0.52, 62.2, 4.1, 1.05, 20.4);
    addBox(engineRibMat, ex, ENGINE_FLOOR_Y + 1.06, 62.2, 3.85, 0.12, 20.2);

    // Forged steel crankshaft running inside open bedplate crank pits + 4 counterweighted crank webs
    addCyl(steelShaftMat, ex, ENGINE_FLOOR_Y + 1.50, 62.5, 0.34, 0.34, 21.0, 14, Math.PI * 0.5, 0, 0);
    for (let ci = 0; ci < cylZs.length; ci++) {
      const cz = cylZs[ci];
      const rCyl = cylRadii[ci];

      // Crank web discs & brass bearing journals
      addBox(steelShaftMat, ex, ENGINE_FLOOR_Y + 1.50, cz - 0.65, 1.15, 0.85, 0.24);
      addBox(steelShaftMat, ex, ENGINE_FLOOR_Y + 1.50, cz + 0.65, 1.15, 0.85, 0.24);
      addBox(brassMat, ex, ENGINE_FLOOR_Y + 1.25, cz - 1.25, 0.85, 0.65, 0.42);

      // Twin Harland & Wolff Green Cast-Iron A-Frame Support Columns supporting cylinder entablature
      for (const legSide of [-1, 1] as const) {
        addBox(
          engineGreenMat,
          ex + legSide * 1.12,
          2.05,
          cz - 0.95,
          0.48,
          5.3,
          0.42,
          0,
          0,
          legSide * 0.17
        );
        addBox(
          engineGreenMat,
          ex + legSide * 1.12,
          2.05,
          cz + 0.95,
          0.48,
          5.3,
          0.42,
          0,
          0,
          legSide * 0.17
        );
      }

      // Exposed forged-steel connecting rod, crosshead guide slipper, piston rod & valve spindle
      addCyl(steelShaftMat, ex, 1.35, cz, 0.17, 0.20, 3.1, 10, 0, 0, (ci % 2 === 0 ? 1 : -1) * 0.14);
      addBox(engineRibMat, ex, 2.75, cz, 0.72, 0.56, 0.62);
      addCyl(steelShaftMat, ex, 3.65, cz, 0.15, 0.15, 1.9, 10);
      addCyl(brassMat, ex + (side < 0 ? 0.65 : -0.65), 2.55, cz + 0.45, 0.10, 0.10, 3.9, 8);

      // Towering Vertical Steam Cylinder drum + lagging bands + heavy flanged top cover & valve chest
      addCyl(boilerShellMat, ex, 6.00, cz, rCyl, rCyl, 3.25, 18);
      addCyl(brassMat, ex, 4.95, cz, rCyl + 0.05, rCyl + 0.05, 0.12, 18);
      addCyl(brassMat, ex, 7.05, cz, rCyl + 0.05, rCyl + 0.05, 0.12, 18);
      addCyl(engineGreenMat, ex, 7.72, cz, rCyl + 0.14, rCyl + 0.08, 0.26, 18);
      addCyl(engineGreenMat, ex, 4.35, cz, rCyl + 0.14, rCyl + 0.12, 0.26, 18);
      addBox(engineGreenMat, ex - side * 1.25, 6.00, cz, 0.85, 2.65, 1.15);
    }

    // Continuous Engine Entablature Deck Beam & Exhaust Trunk feeding Outer Surface Condenser
    addBox(engineGreenMat, ex, 4.38, 62.2, 3.45, 0.34, 20.6);
    addBox(boilerShellMat, ex + side * 1.65, 4.95, 62.2, 1.25, 0.95, 16.0);
    // Cylindrical Surface Condenser Drum tucked outboard (|sx| = 8.15, s = 55..70)
    addCyl(boilerShellMat, side * 8.15, 1.35, 62.2, 1.22, 1.22, 14.5, 16, Math.PI * 0.5, 0, 0);
    for (const cs of [57.0, 62.2, 67.4]) {
      addBox(engineRibMat, side * 8.15, 0.05, cs, 1.8, 2.9, 0.55);
    }

    // Tight engine + condenser floor collider (leaves center aisle |sx| <= 3.3 and outer lane clear)
    addShipCol(ex - 2.15, ex + 2.15, 51.8, 72.8, ENGINE_FLOOR_Y - 0.2, 8.2);
    addShipCol(
      side < 0 ? -9.4 : 6.9,
      side < 0 ? -6.9 : 9.4,
      54.6,
      69.8,
      ENGINE_FLOOR_Y - 0.2,
      3.1
    );
    pushInteriorOccluder(
      titanicCenterX + ex + side * 0.8,
      3.3,
      titanicCenterZ + 62.2,
      2.6,
      4.6,
      10.4,
      0,
      0,
      0,
      true
    );

    // Wing Propeller Line Shaft running aft into Horseshoe Thrust Block & Stern Gland (s = 72.5 -> 82.0)
    addCyl(steelShaftMat, side * 5.2, ENGINE_FLOOR_Y + 1.25, 77.2, 0.30, 0.30, 9.6, 12, Math.PI * 0.5, 0, -side * 0.08);
    for (const ts of [74.2, 77.8]) {
      addBox(engineGreenMat, side * 5.15, ENGINE_FLOOR_Y + 0.65, ts, 1.45, 1.30, 1.10);
      addCyl(brassMat, side * 5.15, ENGINE_FLOOR_Y + 1.25, ts, 0.58, 0.58, 0.82, 12, Math.PI * 0.5, 0, 0);
      addShipCol(side * 5.15 - 0.85, side * 5.15 + 0.85, ts - 0.75, ts + 0.75, ENGINE_FLOOR_Y - 0.2, ENGINE_FLOOR_Y + 1.6);
    }
  }

  // Center Aft Low-Pressure Parsons Steam Turbine & Center Propeller Shaft (s = 74.2 .. 82.0, leaves |sx| >= 1.85 open!)
  addBox(engineGreenMat, 0, ENGINE_FLOOR_Y + 0.45, 76.2, 3.15, 0.90, 4.4);
  addCyl(boilerShellMat, 0, ENGINE_FLOOR_Y + 1.75, 76.2, 1.52, 1.52, 3.8, 18, Math.PI * 0.5, 0, 0);
  addCyl(brassMat, 0, ENGINE_FLOOR_Y + 1.75, 74.3, 1.56, 1.56, 0.16, 18, Math.PI * 0.5, 0, 0);
  addCyl(brassMat, 0, ENGINE_FLOOR_Y + 1.75, 78.1, 1.56, 1.56, 0.16, 18, Math.PI * 0.5, 0, 0);
  addCyl(steelShaftMat, 0, ENGINE_FLOOR_Y + 1.25, 79.8, 0.32, 0.32, 4.5, 12, Math.PI * 0.5, 0, 0);
  addShipCol(-1.68, 1.68, 73.9, 81.9, ENGINE_FLOOR_Y - 0.2, ENGINE_FLOOR_Y + 3.4);

  // Central Starting Platform Telegraph Control Stand (sx = 0, s = 50.8)
  addBox(engineRibMat, 0, ENGINE_FLOOR_Y + 0.52, 50.8, 2.2, 1.04, 1.15);
  addBox(brassMat, 0, ENGINE_FLOOR_Y + 1.08, 50.8, 2.3, 0.08, 1.24);
  for (const txOff of [-0.65, 0.65]) {
    addCyl(brassMat, txOff, ENGINE_FLOOR_Y + 1.48, 50.8, 0.12, 0.16, 0.78, 10);
    addCyl(brassMat, txOff, ENGINE_FLOOR_Y + 1.94, 50.8, 0.28, 0.28, 0.16, 12, Math.PI * 0.5, 0, 0);
  }
  addShipCol(-1.22, 1.22, 50.15, 51.45, ENGINE_FLOOR_Y - 0.2, ENGINE_FLOOR_Y + 2.2);

  // Overhead Traveling Gantry Crane Bridge spanning aft engine hall at y = 9.25, s = 62.5
  addBox(engineRibMat, 0, 9.28, 62.0, 23.2, 0.45, 0.38);
  addBox(engineRibMat, 0, 9.28, 63.1, 23.2, 0.45, 0.38);
  addBox(engineRibMat, 0, 9.62, 62.55, 2.4, 0.52, 1.6);
  addCyl(steelShaftMat, 0, 8.75, 62.55, 0.07, 0.07, 1.4, 8);
  addBox(ironMat, 0, 7.98, 62.55, 0.48, 0.36, 0.48);

  // =========================================================================
  // 4. WALKABLE ELEVATED GALLERY, SIDE CATWALKS, STAIRS & FALL-PROOF RAILINGS
  // =========================================================================
  const platThick = 0.24;
  // Walkable slab definitions (matched verbatim between visual meshes & shipFloors)
  const balconySlabs: HotelFloorSlab[] = [
    // Lower Tank-Top Floor
    { minX: -12.6, maxX: 12.6, minZ: ENGINE_FORE_S, maxZ: ENGINE_AFT_S, y: ENGINE_FLOOR_Y },
    // Forward Observation Entry Balcony (connects cleanly through s=4.1 doorway to D-Deck Dining Saloon!)
    { minX: -12.1, maxX: 12.1, minZ: 4.0, maxZ: 9.2, y: ENGINE_GALLERY_Y },
    // Port & Starboard Elevated Inspection Catwalks (y = 3.25)
    { minX: -11.55, maxX: -9.55, minZ: 9.2, maxZ: 78.8, y: ENGINE_GALLERY_Y },
    { minX: 9.55, maxX: 11.55, minZ: 9.2, maxZ: 78.8, y: ENGINE_GALLERY_Y },
    // Aft Stern Control Overlook Bridge (y = 3.25)
    { minX: -11.55, maxX: 11.55, minZ: 78.8, maxZ: 81.8, y: ENGINE_GALLERY_Y },
  ];
  for (let i = 0; i < balconySlabs.length; i++) {
    shipFloors.push(balconySlabs[i]);
    if (i === 0) continue; // lower tank-top floor visual already placed above
    const fl = balconySlabs[i];
    const w = fl.maxX - fl.minX;
    const d = fl.maxZ - fl.minZ;
    const fx = (fl.minX + fl.maxX) * 0.5;
    const fz = (fl.minZ + fl.maxZ) * 0.5;
    addBox(engineFloorMat, fx, fl.y - platThick * 0.5, fz, Math.max(0.2, w - 0.01), platThick, Math.max(0.2, d - 0.01), 0, 0, 0, 2.0);
    // Steel support brackets tying elevated catwalks to vertical hull ribs
    if (i === 2 || i === 3) {
      const side = fx < 0 ? -1 : 1;
      for (let ks = 12.4; ks <= 76.5; ks += 6.4) {
        addBox(engineRibMat, fx + side * 1.15, fl.y - 0.52, ks, 2.6, 0.24, 0.22, 0, 0, side * 0.45);
      }
    }
  }

  // Three Industrial Diamond-Plate Steel Companionways (ENGINE_FLOOR_Y -1.40 <-> ENGINE_GALLERY_Y +3.25)
  const fwdStair: HotelStairFlight = {
    minX: -2.1,
    maxX: 2.1,
    minZ: 9.2,
    maxZ: 16.7,
    axis: 'z',
    dir: -1,
    yLow: ENGINE_FLOOR_Y,
    yHigh: ENGINE_GALLERY_Y,
  };
  const midPortStair: HotelStairFlight = {
    minX: -9.55,
    maxX: -3.55,
    minZ: 45.8,
    maxZ: 48.2,
    axis: 'x',
    dir: -1,
    yLow: ENGINE_FLOOR_Y,
    yHigh: ENGINE_GALLERY_Y,
  };
  const midStbdStair: HotelStairFlight = {
    minX: 3.55,
    maxX: 9.55,
    minZ: 45.8,
    maxZ: 48.2,
    axis: 'x',
    dir: 1,
    yLow: ENGINE_FLOOR_Y,
    yHigh: ENGINE_GALLERY_Y,
  };
  shipStairs.push(fwdStair, midPortStair, midStbdStair);

  const addPipeRailing = (x0: number, z0: number, x1: number, z1: number, yBase: number) => {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.08) return;
    const yaw = Math.atan2(dx, dz);
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;

    // Industrial steel toeboard, mid-rail, top handrail & tubular stanchions
    addBox(engineRibMat, mx, yBase + 0.07, mz, 0.04, 0.14, len, 0, yaw, 0);
    addBox(engineRibMat, mx, yBase + 0.52, mz, 0.045, 0.045, len, 0, yaw, 0);
    addBox(brassMat, mx, yBase + 0.96, mz, 0.07, 0.06, len, 0, yaw, 0);

    const pCount = Math.max(2, Math.round(len / 1.45) + 1);
    for (let i = 0; i < pCount; i++) {
      const t = i / (pCount - 1);
      addBox(engineRibMat, THREE.MathUtils.lerp(x0, x1, t), yBase + 0.50, THREE.MathUtils.lerp(z0, z1, t), 0.06, 0.96, 0.06);
    }
  };

  const addSlopedPipeStairRailing = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number
  ) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const horiz = Math.hypot(dx, dz);
    const slopeLen = Math.hypot(horiz, dy);
    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.atan2(dy, horiz);

    const railGroup = new THREE.Group();
    railGroup.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    railGroup.rotation.order = 'YXZ';
    railGroup.rotation.y = yaw;
    protoGroup.add(railGroup);

    const addBeam = (mat: THREE.Material, yOff: number, w: number, h: number) => {
      const geo = trackTmp(new THREE.BoxGeometry(w, h, slopeLen + 0.18));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(0, yOff, 0);
      m.rotation.x = pitch;
      railGroup.add(m);
    };

    addBeam(engineRibMat, -0.18, 0.12, 0.32); // Heavy steel stringer cheek
    addBeam(engineRibMat, 0.52, 0.045, 0.045); // Mid safety pipe
    addBeam(brassMat, 0.96, 0.07, 0.06); // Top brass grip rail

    const pCount = Math.max(4, Math.round(horiz / 1.15) + 1);
    for (let i = 0; i < pCount; i++) {
      const t = i / (pCount - 1);
      addBox(
        engineRibMat,
        THREE.MathUtils.lerp(x0, x1, t),
        THREE.MathUtils.lerp(y0, y1, t) + 0.48,
        THREE.MathUtils.lerp(z0, z1, t),
        0.055,
        0.96,
        0.055
      );
    }
  };

  const buildEngineStairMesh = (st: HotelStairFlight, steps: number) => {
    const isZ = st.axis === 'z';
    const span = isZ ? st.maxZ - st.minZ : st.maxX - st.minX;
    const width = isZ ? st.maxX - st.minX : st.maxZ - st.minZ;
    const run = span / steps;
    const stepGeo = trackTmp(
      new THREE.BoxGeometry(isZ ? width - 0.08 : run + 0.04, 0.20, isZ ? run + 0.04 : width - 0.08)
    );
    const treadGeo = trackTmp(
      new THREE.BoxGeometry(isZ ? width - 0.12 : 0.08, 0.035, isZ ? 0.08 : width - 0.12)
    );

    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const u = st.dir === 1 ? t : 1 - t;
      const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, u) - 0.10;
      const sx = isZ ? (st.minX + st.maxX) * 0.5 : THREE.MathUtils.lerp(st.minX, st.maxX, t);
      const sz = isZ ? THREE.MathUtils.lerp(st.minZ, st.maxZ, t) : (st.minZ + st.maxZ) * 0.5;

      const sMesh = new THREE.Mesh(stepGeo, engineFloorMat);
      sMesh.position.set(sx, sy, sz);
      const tMesh = new THREE.Mesh(treadGeo, brassMat);
      tMesh.position.set(
        isZ ? sx : sx + st.dir * run * 0.3,
        sy + 0.11,
        isZ ? sz + st.dir * run * 0.3 : sz
      );
      protoGroup.add(sMesh, tMesh);
    }

    if (isZ) {
      const z0 = st.dir === 1 ? st.minZ : st.maxZ;
      const z1 = st.dir === 1 ? st.maxZ : st.minZ;
      for (const sx of [st.minX + 0.05, st.maxX - 0.05]) {
        addSlopedPipeStairRailing(sx, st.yLow, z0, sx, st.yHigh, z1);
        addShipCol(
          sx - 0.15,
          sx + 0.15,
          st.minZ - 0.08,
          st.maxZ + 0.08,
          ENGINE_FLOOR_Y - 0.2,
          ENGINE_GALLERY_Y + 1.45
        );
      }
      // Stepped under-stair guard blocking lower tank-top entry without clipping treads on the stair
      const stairSpan = st.maxZ - st.minZ;
      for (let seg = 0; seg < 4; seg++) {
        const u0 = (seg / 4) * 0.65;
        const u1 = ((seg + 1) / 4) * 0.65;
        const zA = st.dir === -1 ? st.minZ + u0 * stairSpan : st.maxZ - u1 * stairSpan;
        const zB = st.dir === -1 ? st.minZ + u1 * stairSpan : st.maxZ - u0 * stairSpan;
        const treadAtEdge = THREE.MathUtils.lerp(st.yHigh, st.yLow, Math.min(1, u1 + 0.60 / stairSpan));
        const maxGuardY = Math.max(ENGINE_FLOOR_Y + 0.65, treadAtEdge + 0.08);
        addShipCol(st.minX - 0.1, st.maxX + 0.1, zA, zB, ENGINE_FLOOR_Y - 0.2, maxGuardY);
      }
    } else {
      const x0 = st.dir === 1 ? st.minX : st.maxX;
      const x1 = st.dir === 1 ? st.maxX : st.minX;
      for (const sz of [st.minZ + 0.05, st.maxZ - 0.05]) {
        addSlopedPipeStairRailing(x0, st.yLow, sz, x1, st.yHigh, sz);
        addShipCol(
          st.minX - 0.08,
          st.maxX + 0.08,
          sz - 0.15,
          sz + 0.15,
          ENGINE_FLOOR_Y - 0.2,
          ENGINE_GALLERY_Y + 1.45
        );
      }
      // Vertical steel stanchion panel strictly tucked under top landing lip (u <= 0.10) + stepped under-stair guard
      const topPostX = st.dir === -1 ? st.minX + 0.35 : st.maxX - 0.35;
      addBox(engineRibMat, topPostX, (ENGINE_FLOOR_Y + ENGINE_GALLERY_Y) * 0.5 - 0.22, (st.minZ + st.maxZ) * 0.5, 0.18, ENGINE_GALLERY_Y - ENGINE_FLOOR_Y - 0.44, st.maxZ - st.minZ - 0.12);
      const stairSpan = st.maxX - st.minX;
      for (let seg = 0; seg < 4; seg++) {
        const u0 = (seg / 4) * 0.65;
        const u1 = ((seg + 1) / 4) * 0.65;
        const xA = st.dir === -1 ? st.minX + u0 * stairSpan : st.maxX - u1 * stairSpan;
        const xB = st.dir === -1 ? st.minX + u1 * stairSpan : st.maxX - u0 * stairSpan;
        const treadAtEdge = THREE.MathUtils.lerp(st.yHigh, st.yLow, Math.min(1, u1 + 0.60 / stairSpan));
        const maxGuardY = Math.max(ENGINE_FLOOR_Y + 0.65, treadAtEdge + 0.08);
        addShipCol(xA, xB, st.minZ - 0.05, st.maxZ + 0.05, ENGINE_FLOOR_Y - 0.2, maxGuardY);
      }
    }
  };

  buildEngineStairMesh(fwdStair, 18);
  buildEngineStairMesh(midPortStair, 15);
  buildEngineStairMesh(midStbdStair, 15);

  // Seal every exposed upper balcony & catwalk edge with industrial pipe railings & fall-proof colliders
  const upperRailSpans: Array<[number, number, number, number]> = [
    // Forward Balcony Front Rim (s = 9.2): open onto Port Catwalk [-11.55..-9.55], Center Stair [-2.1..+2.1], Stbd Catwalk [9.55..11.55]
    [-12.1, 9.2, -11.55, 9.2],
    [-9.55, 9.2, -2.1, 9.2],
    [2.1, 9.2, 9.55, 9.2],
    [11.55, 9.2, 12.1, 9.2],
    // Forward Balcony Side Outer Rims (s = 4.2 .. 9.2)
    [-12.02, 4.2, -12.02, 9.2],
    [12.02, 4.2, 12.02, 9.2],
    // Port Catwalk Inner Rim (x = -9.55, split around Mid-Hall Stair s = 45.8..48.2) & Outer Rim (x = -11.55)
    [-9.55, 9.2, -9.55, 45.8],
    [-9.55, 48.2, -9.55, 78.8],
    [-11.52, 9.2, -11.52, 81.8],
    // Starboard Catwalk Inner Rim (x = 9.55, split around Mid-Hall Stair s = 45.8..48.2) & Outer Rim (x = 11.55)
    [9.55, 9.2, 9.55, 45.8],
    [9.55, 48.2, 9.55, 78.8],
    [11.52, 9.2, 11.52, 81.8],
    // Aft Stern Control Overlook Bridge Front Rim (s = 78.8) & Stern Wall Guard (s = 81.72)
    [-9.55, 78.8, 9.55, 78.8],
  ];
  for (const [rx0, rz0, rx1, rz1] of upperRailSpans) {
    addPipeRailing(rx0, rz0, rx1, rz1, ENGINE_GALLERY_Y);
    const rMinX = Math.min(rx0, rx1) - 0.14;
    const rMaxX = Math.max(rx0, rx1) + 0.14;
    const rMinZ = Math.min(rz0, rz1) - 0.14;
    const rMaxZ = Math.max(rz0, rz1) + 0.14;
    addShipCol(rMinX, rMaxX, rMinZ, rMaxZ, ENGINE_GALLERY_Y - 0.18, ENGINE_GALLERY_Y + 1.55);
  }

  // Lower-level watertight perimeter hull & fore/aft bulkhead colliders (keeps Tank-Top walking strictly inside)
  addShipCol(-12.6, 12.6, 3.85, 4.42, ENGINE_FLOOR_Y - 0.3, ENGINE_GALLERY_Y - 0.12); // Lower fore bulkhead
  addShipCol(-12.4, 12.4, ENGINE_AFT_S - 0.25, ENGINE_AFT_S + 0.45, ENGINE_FLOOR_Y - 0.3, ENGINE_CEIL_Y); // Aft bulkhead
  for (const side of [-1, 1] as const) {
    addShipCol(
      side < 0 ? -13.2 : 12.55,
      side < 0 ? -12.55 : 13.2,
      4.1,
      58.0,
      ENGINE_FLOOR_Y - 0.3,
      ENGINE_CEIL_Y
    );
    addShipCol(
      side < 0 ? -12.8 : 12.1,
      side < 0 ? -12.1 : 12.8,
      58.0,
      70.0,
      ENGINE_FLOOR_Y - 0.3,
      ENGINE_CEIL_Y
    );
    addShipCol(
      side < 0 ? -12.3 : 11.6,
      side < 0 ? -11.6 : 12.3,
      70.0,
      ENGINE_AFT_S,
      ENGINE_FLOOR_Y - 0.3,
      ENGINE_CEIL_Y
    );
  }

  // =========================================================================
  // 5. DIM UTILITY BULKHEAD LIGHTS LINING THE RIBBED HULL WALLS
  // =========================================================================
  // Caged marine bulkhead wall lamps at gallery head height (y = 5.15) & lower hull level (y = 1.65)
  for (let i = 0; i < 10; i++) {
    const ls = 9.2 + i * 7.5;
    const xWall = hullHalfBeamAt(ls, 5.15) - 0.56;
    for (const side of [-1, 1] as const) {
      addBox(engineRibMat, side * xWall, 5.15, ls, 0.24, 0.32, 0.24);
      addCyl(utilityBulbMat, side * (xWall - side * 0.14), 5.15, ls, 0.11, 0.11, 0.22, 10, 0, 0, Math.PI * 0.5);
      addBox(ironMat, side * (xWall - side * 0.15), 5.29, ls, 0.22, 0.04, 0.24);
    }
  }
  for (let i = 0; i < 5; i++) {
    const ls = 12.8 + i * 15.0;
    const xWall = hullHalfBeamAt(ls, 1.65) - 0.58;
    for (const side of [-1, 1] as const) {
      addBox(engineRibMat, side * xWall, 1.65, ls, 0.22, 0.28, 0.22);
      addCyl(utilityBulbMat, side * (xWall - side * 0.13), 1.65, ls, 0.10, 0.10, 0.20, 10, 0, 0, Math.PI * 0.5);
    }
  }

  // 12 Dim Shadow-Casting Wall Utility Cones + PointLight Anchors (6 Port, 6 Starboard)
  let utilityWallLightsCount = 0;
  const wallLightSs = [12.5, 25.5, 38.5, 51.5, 64.5, 76.5];
  for (let i = 0; i < wallLightSs.length; i++) {
    const ls = wallLightSs[i];
    const xWall = hullHalfBeamAt(ls, 5.15) - 1.05;
    for (const side of [-1, 1] as const) {
      utilityWallLightsCount++;
      addInteriorConeLight(
        `titanic_engine_wall_${side < 0 ? 'p' : 's'}_${i}`,
        titanicCenterX + side * xWall,
        5.15,
        titanicCenterZ + ls,
        -side * 0.68,
        -0.73,
        0,
        32,
        76,
        20.5,
        0.28,
        1.9,
        0xffb45a,
        i * 0.65 + (side > 0 ? 0.3 : 0)
      );
    }
  }

  // Merge all engine room geometry cleanly by material (~9 draw calls total!)
  const bakedParts = bakeGroupToParts(protoGroup, regGeo);
  for (let i = 0; i < bakedParts.length; i++) {
    const p = bakedParts[i];
    const mesh = new THREE.Mesh(p.geo, p.mat);
    mesh.name = `titanic_engine_room_baked_${i}`;
    mesh.renderOrder = p.renderOrder;
    mesh.receiveShadow = p.receiveShadow;
    interiorGroup.add(mesh);
  }
  for (let i = 0; i < tmpGeos.length; i++) {
    tmpGeos[i].dispose();
  }

  return {
    utilityBulbMat,
    utilityWallLightsCount,
    transverseRibCount,
  };
}
