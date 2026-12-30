import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  LightAnchor,
  StaticOccluderRecord,
  SubwayStationZone,
  WorldArtifact,
} from '../../types/world';
import {
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildStaticOccluderRecord,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  BOTANICAL_CENTER_X,
  BOTANICAL_CENTER_Z,
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  buildInstancedMeshFromMatrices,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';

const _instDummy = new THREE.Object3D();

// Crystal Palace Architectural Constants (Palace coords centered at world (175, -175))
const PALACE_HALF = 54.0; // Outer glass walls at px = ±54, pz = ±54 (108m × 108m)
const PALACE_CHAMFER = 12.0; // 45° chamfer cutting |px| + |pz| <= 96 (16.97m flat monorail portal face)
const PALACE_CHAMFER_SUM = PALACE_HALF * 2 - PALACE_CHAMFER; // 96.0
const WALL_EAVE_Y = 20.0; // Above Yellow Monorail envelope (10.75..17.75m) -> trains glide inside!
const DOME_RADIUS = 24.5; // Central Glass Dome radius (49m diameter column-free rotunda)
const DOME_DRUM_TOP_Y = 27.5; // Glazed clerestory drum top
const DOME_HEIGHT = DOME_RADIUS * 0.90; // 22.05m ellipsoidal dome rise above drum
const DOME_PEAK_Y = DOME_DRUM_TOP_Y + DOME_HEIGHT; // 49.55m dome crown (57.5m w/ cupola finial)
const WING_HALF_Z = 18.0; // East & West arched barrel-vault wings span pz ∈ [-18, +18] (36m wide)
const WING_ARCH_RISE = 17.5; // Semicircular barrel vault rises to y = 37.5m
const WING_BASE_MEET_X = Math.sqrt(DOME_RADIUS * DOME_RADIUS - WING_HALF_Z * WING_HALF_Z); // 16.621m eave join on drum
const WING_SPRING_ALPHA = Math.asin(WING_HALF_Z / DOME_RADIUS); // 47.28° azimuth where E-W wing eave meets drum
const WING_DRUM_TOP_ANGLE = Math.asin((DOME_DRUM_TOP_Y - WALL_EAVE_Y) / WING_ARCH_RISE); // 25.38° arch angle at drum top
const WING_DRUM_TOP_ALPHA = Math.asin((WING_HALF_Z * Math.cos(WING_DRUM_TOP_ANGLE)) / DOME_RADIUS); // 41.59° azimuth at drum top
const NAVE_HALF_X = 6.6; // Central N-S streetcar boulevard colonnade at px = ±6.6 (13.2m wide)
const NAVE_VAULT_RISE = 6.2; // N-S glazed entrance nave rises to y = 26.2m
const NAVE_BASE_MEET_Z = Math.sqrt(DOME_RADIUS * DOME_RADIUS - NAVE_HALF_X * NAVE_HALF_X); // 23.594m eave join on drum
const NAVE_SPRING_ALPHA = Math.acos(NAVE_HALF_X / DOME_RADIUS); // 74.37° azimuth where N-S nave eave meets drum
const FLOOR_Y = 0.14; // Matches standard city sidewalk height

/** Radius of the central Crystal Palace drum/dome shell at elevation y. */
function domeRadiusAtY(y: number): number {
  if (y <= DOME_DRUM_TOP_Y) return DOME_RADIUS;
  const sinTh = Math.min(1, (y - DOME_DRUM_TOP_Y) / DOME_HEIGHT);
  return DOME_RADIUS * Math.sqrt(Math.max(0, 1 - sinTh * sinTh));
}

/** Exact first-quadrant intersection point where the E-W barrel vault meets the central drum/dome at arch angle a ∈ [0, π/2]. */
function wingMeetAtAngle(a: number): { xAbs: number; y: number; zAbs: number; alpha: number } {
  const zAbs = WING_HALF_Z * Math.cos(a);
  const y = WALL_EAVE_Y + WING_ARCH_RISE * Math.sin(a);
  const r = domeRadiusAtY(y);
  const xAbs = Math.sqrt(Math.max(0, r * r - zAbs * zAbs));
  return { xAbs, y, zAbs, alpha: Math.atan2(zAbs, xAbs) };
}

/** Exact first-quadrant intersection point where the N-S streetcar nave vault meets the central drum at arch angle a ∈ [0, π/2]. */
function naveMeetAtAngle(a: number): { xAbs: number; y: number; zAbs: number; alpha: number } {
  const xAbs = NAVE_HALF_X * Math.cos(a);
  const y = WALL_EAVE_Y + NAVE_VAULT_RISE * Math.sin(a);
  const r = domeRadiusAtY(y);
  const zAbs = Math.sqrt(Math.max(0, r * r - xAbs * xAbs));
  return { xAbs, y, zAbs, alpha: Math.atan2(zAbs, xAbs) };
}

/**
 * Exact lower trim elevation of the central drum/dome shell at quadrant azimuth alpha ∈ [0, π/2]
 * (alpha = 0 along ±X E-W wing centerline; alpha = π/2 along ±Z N-S nave centerline).
 */
function domeTrimYAtAlpha(alpha: number): number {
  if (alpha < WING_SPRING_ALPHA - 1e-6) {
    const sinA = Math.sin(alpha);
    const zDrum = DOME_RADIUS * sinA;
    if (zDrum < WING_HALF_Z) {
      const yDrum = WALL_EAVE_Y + WING_ARCH_RISE * Math.sqrt(1 - (zDrum / WING_HALF_Z) ** 2);
      if (yDrum <= DOME_DRUM_TOP_Y) return yDrum;
    }
    let lo = DOME_DRUM_TOP_Y;
    let hi = WALL_EAVE_Y + WING_ARCH_RISE;
    for (let iter = 0; iter < 24; iter++) {
      const mid = (lo + hi) * 0.5;
      const r = domeRadiusAtY(mid);
      const zNorm = (r * sinA) / WING_HALF_Z;
      const yNorm = (mid - WALL_EAVE_Y) / WING_ARCH_RISE;
      if (zNorm * zNorm + yNorm * yNorm < 1) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return (lo + hi) * 0.5;
  }
  if (alpha > NAVE_SPRING_ALPHA + 1e-6) {
    const xDrum = DOME_RADIUS * Math.cos(alpha);
    if (xDrum < NAVE_HALF_X) {
      return WALL_EAVE_Y + NAVE_VAULT_RISE * Math.sqrt(1 - (xDrum / NAVE_HALF_X) ** 2);
    }
  }
  return WALL_EAVE_Y;
}


const DOME_BEACON_Y = DOME_PEAK_Y - 0.35 + 2.4; // 51.60m — exact center of the existing cupola lantern core
const LIGHTHOUSE_ROT_SPEED = (Math.PI * 2) / 14.0; // Full 360° sweep every 14 seconds
const LIGHTHOUSE_DOWN_PITCH = 0.115; // ~6.6° downward tilt: clears cupola glass and sweeps city skyline & gardens
const LIGHTHOUSE_BEAM_START = 1.24; // Starts flush at the convex Fresnel projector lens face
const LIGHTHOUSE_BEAM_LENGTH = 175.0; // Long volumetric lighthouse shaft across downtown Metropolis

export interface BotanicalGardensGenerator {
  buildBotanicalBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry: boolean
  ) => CityBlockRecord;
  lighthouseGroup: THREE.Group;
  updateLighthouse: (elapsed: number, showDistantSurface: boolean, playerPos: THREE.Vector3) => void;
  getLighthouseSearchlight: (camPos: THREE.Vector3, out: ConeLightData[]) => void;
}

/**
 * Generates a crisp procedural Victorian square-glass-pane canvas texture with delicate
 * white-iron sub-mullions, subtle sky-aqua conservatory glass tint, and beveled pane highlights.
 */
function createSquareGlassPaneTextures(): {
  map: THREE.CanvasTexture;
  alphaMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');

  const alphaCanvas = document.createElement('canvas');
  alphaCanvas.width = size;
  alphaCanvas.height = size;
  const actx = alphaCanvas.getContext('2d');

  if (ctx && actx) {
    // 2×2 fine Victorian square sub-panes per 3m structural bay (giving crisp 1.5m×1.5m panes)
    const cells = 2;
    const step = size / cells;

    // Luminous sky-aqua conservatory glass base
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#dff5fa');
    grad.addColorStop(0.45, '#c6ebf2');
    grad.addColorStop(1, '#e8f9fc');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Translucent glass alpha base (bright airy clarity so lush palms & trains read clearly inside)
    actx.fillStyle = 'rgb(76,76,76)';
    actx.fillRect(0, 0, size, size);

    // Subtle specular sheen inside each square glass pane
    for (let gy = 0; gy < cells; gy++) {
      for (let gx = 0; gx < cells; gx++) {
        const x0 = gx * step;
        const y0 = gy * step;
        const pGrad = ctx.createLinearGradient(x0, y0, x0 + step, y0 + step);
        pGrad.addColorStop(0, 'rgba(255,255,255,0.42)');
        pGrad.addColorStop(0.35, 'rgba(215,244,250,0.14)');
        pGrad.addColorStop(1, 'rgba(180,226,238,0.22)');
        ctx.fillStyle = pGrad;
        ctx.fillRect(x0 + 8, y0 + 8, step - 16, step - 16);

        // Soft edge-frosted bevel highlight around each pane
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x0 + 9, y0 + 9, step - 18, step - 18);
      }
    }

    // Crisp white painted wrought-iron square pane muntins (opaque in alphaMap!)
    ctx.fillStyle = '#f6f7f2';
    actx.fillStyle = 'rgb(245,245,245)';
    const outerBar = 10;
    const innerBar = 8;
    // Perimeter border bars
    ctx.fillRect(0, 0, size, outerBar);
    ctx.fillRect(0, size - outerBar, size, outerBar);
    ctx.fillRect(0, 0, outerBar, size);
    ctx.fillRect(size - outerBar, 0, outerBar, size);
    actx.fillRect(0, 0, size, outerBar);
    actx.fillRect(0, size - outerBar, size, outerBar);
    actx.fillRect(0, 0, outerBar, size);
    actx.fillRect(size - outerBar, 0, outerBar, size);

    // Center cross muntins dividing into 4 square glass panes
    const mid = size * 0.5 - innerBar * 0.5;
    ctx.fillRect(mid, 0, innerBar, size);
    ctx.fillRect(0, mid, size, innerBar);
    actx.fillRect(mid, 0, innerBar, size);
    actx.fillRect(0, mid, size, innerBar);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;

  const alphaMap = new THREE.CanvasTexture(alphaCanvas);
  alphaMap.wrapS = THREE.RepeatWrapping;
  alphaMap.wrapT = THREE.RepeatWrapping;
  alphaMap.needsUpdate = true;

  return { map, alphaMap };
}

/**
 * Generates an illuminated emerald-and-ivory Victorian Crystal Palace entrance plaque texture.
 */
function createCrystalPalaceSignMaterial(
  regMat: <T extends THREE.Material>(m: T) => T,
  regTex: <T extends THREE.Texture>(t: T) => T,
  title: string,
  subtitle: string
): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#153a2a';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#efe8d0';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.strokeStyle = '#d4b46a';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 480, 96);

    ctx.fillStyle = '#f8f5ea';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillText(title, 256, 50, 456);
    ctx.fillStyle = '#dfca8a';
    ctx.font = '600 20px Georgia, serif';
    ctx.fillText(subtitle, 256, 90, 456);
  }
  const tex = regTex(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return regMat(
    new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0x554c32),
      emissiveIntensity: 0.45,
      roughness: 0.45,
      metalness: 0.15,
    })
  );
}

/**
 * Builds a single gracefully arching feathered tropical palm frond geometry (used via InstancedMesh).
 */
function createPalmFrondGeometry(): THREE.BufferGeometry {
  const segs = 6;
  const len = 3.2;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = t * len;
    // Graceful upward arch then tropical droop at tip
    const y = Math.sin(t * Math.PI * 0.85) * 0.72 - t * t * 0.58;
    // Leaflets widen smoothly then taper to a fine point
    const halfW = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.56;
    const droopEdge = -halfW * 0.24;

    // 3 vertices per cross-section: left edge, center spine, right edge
    positions.push(-halfW, y + droopEdge, z);
    positions.push(0, y + 0.05, z);
    positions.push(halfW, y + droopEdge, z);

    normals.push(-0.25, 0.94, 0.08);
    normals.push(0, 1, 0);
    normals.push(0.25, 0.94, 0.08);
  }

  for (let i = 0; i < segs; i++) {
    const r0 = i * 3;
    const r1 = (i + 1) * 3;
    // Left half quad
    indices.push(r0, r1, r0 + 1);
    indices.push(r0 + 1, r1, r1 + 1);
    // Right half quad
    indices.push(r0 + 1, r1 + 1, r0 + 2);
    indices.push(r0 + 2, r1 + 1, r1 + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a broad tropical banana / bird-of-paradise paddle leaf geometry.
 */
function createBroadLeafGeometry(): THREE.BufferGeometry {
  const segs = 5;
  const len = 1.9;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = t * len;
    const y = Math.sin(t * Math.PI * 0.78) * 0.88 - t * t * 0.35;
    const halfW = Math.sin(Math.pow(t, 0.65) * Math.PI) * 0.42;
    positions.push(-halfW, y - halfW * 0.14, z);
    positions.push(0, y + 0.04, z);
    positions.push(halfW, y - halfW * 0.14, z);
  }
  for (let i = 0; i < segs; i++) {
    const r0 = i * 3;
    const r1 = (i + 1) * 3;
    indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
    indices.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createBotanicalGardensGenerator(
  ctx: CityBuilderContext,
  subwayGen: SubwayStationGenerator
): BotanicalGardensGenerator {
  const {
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
    regTex,
    finalizeBlockShadowMesh,
    fountainParticles,
  } = ctx;
  const { buildSubwayStation, pushSubwaySurfaceCasters, pushSouthSubwaySurfaceCasters } =
    subwayGen;

  // --- Shared Crystal Palace White-Iron, Glass & Tropical Botanical Materials ---
  const whiteIronMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4f5ef,
      roughness: 0.38,
      metalness: 0.24,
    })
  );
  const ivoryStoneMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xeae5d8,
      roughness: 0.78,
      metalness: 0.04,
    })
  );
  const paverStoneMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9d4c6,
      roughness: 0.84,
      metalness: 0.03,
    })
  );
  const darkSoilMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b2c1f,
      roughness: 0.96,
      metalness: 0.0,
    })
  );
  const mossTurfMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2f6a34,
      roughness: 0.92,
      metalness: 0.0,
    })
  );

  // Translucent conservatory glass with crisp square white-iron glazing bars
  const glassTex = createSquareGlassPaneTextures();
  regTex(glassTex.map);
  regTex(glassTex.alphaMap);
  const crystalGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      map: glassTex.map,
      alphaMap: glassTex.alphaMap,
      transparent: true,
      opacity: 0.92,
      roughness: 0.14,
      metalness: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  // Entrance plaques
  const mainSignMat = createCrystalPalaceSignMaterial(
    regMat,
    regTex,
    'CRYSTAL PALACE',
    'GRAND BOTANICAL GARDENS'
  );
  const subwaySignMat = createCrystalPalaceSignMaterial(
    regMat,
    regTex,
    'SUBWAY · GREEN LINE',
    'BOTANICAL GARDENS STATION ↓'
  );

  // Lush multi-tone tropical foliage & vibrant floral materials
  const palmBarkMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x6f553c, roughness: 0.92, metalness: 0.0 })
  );
  const banyanBarkMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x54402d, roughness: 0.94, metalness: 0.0 })
  );
  const palmFrondDeepMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e6b32,
      roughness: 0.68,
      metalness: 0.02,
      side: THREE.DoubleSide,
    })
  );
  const palmFrondBrightMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3f8f38,
      roughness: 0.64,
      metalness: 0.02,
      side: THREE.DoubleSide,
    })
  );
  const canopyEmeraldMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x226a30, roughness: 0.82, metalness: 0.0 })
  );
  const canopyJadeMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x32813d, roughness: 0.78, metalness: 0.0 })
  );
  const canopyLimeMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x569c41, roughness: 0.76, metalness: 0.0 })
  );
  const fernLeafMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b8e36,
      roughness: 0.72,
      metalness: 0.0,
      side: THREE.DoubleSide,
    })
  );
  const hibiscusMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd92b4b,
      emissive: 0x33060f,
      emissiveIntensity: 0.25,
      roughness: 0.58,
    })
  );
  const orchidMagentaMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc93bb8,
      emissive: 0x2e0829,
      emissiveIntensity: 0.25,
      roughness: 0.54,
    })
  );
  const birdOfParadiseMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf49b1a,
      emissive: 0x3d2202,
      emissiveIntensity: 0.28,
      roughness: 0.55,
    })
  );
  const agapanthusBlueMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5168e0,
      emissive: 0x0f1538,
      emissiveIntensity: 0.22,
      roughness: 0.6,
    })
  );
  const lotusPinkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf59ab8,
      emissive: 0x361421,
      emissiveIntensity: 0.22,
      roughness: 0.5,
    })
  );
  const lilyPadMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2d7e39,
      roughness: 0.58,
      metalness: 0.04,
      side: THREE.DoubleSide,
    })
  );

  // Shared instanced botanical geometries
  const unitTrunkGeo = regGeo(new THREE.CylinderGeometry(0.28, 0.44, 1.0, 8));
  const foliageBlobGeo = regGeo(new THREE.DodecahedronGeometry(1.0, 1));
  const flowerClusterGeo = regGeo(new THREE.IcosahedronGeometry(0.45, 0));
  const palmFrondGeo = regGeo(createPalmFrondGeometry());
  const broadLeafGeo = regGeo(createBroadLeafGeometry());
  const lilyPadGeo = regGeo(new THREE.CircleGeometry(0.62, 16, 0.22, Math.PI * 2 - 0.44));
  lilyPadGeo.rotateX(-Math.PI / 2);

  // Closed-manifold stencil shadow occluder templates for structure columns, cupola, and tropical flora
  const unitCylOccluder = createClosedPrismOccluderTemplate(0.5, 0.5, 1.0, 6);
  const trunkOccluder = createClosedPrismOccluderTemplate(0.28, 0.44, 1.0, 6);
  const canopyOccluder = createClosedPrismOccluderTemplate(0.68, 0.86, 1.0, 6);
  const fernOccluder = createClosedPrismOccluderTemplate(0.88, 0.24, 0.56, 6);
  const _shadowDummy = new THREE.Object3D();

  const pushMatrix = (
    arr: THREE.Matrix4[],
    px: number,
    py: number,
    pz: number,
    sx: number,
    sy: number,
    sz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    rotOrder: THREE.EulerOrder = 'XYZ'
  ) => {
    _instDummy.position.set(px, py, pz);
    _instDummy.rotation.order = rotOrder;
    _instDummy.rotation.set(rx, ry, rz);
    _instDummy.scale.set(sx, sy, sz);
    _instDummy.updateMatrix();
    arr.push(_instDummy.matrix.clone());
  };

  /**
   * Builds a glazed rectangular panel with repeat UVs scaled so every 3.0m × 3.0m bay
   * renders a crisp 2×2 grid of Victorian square glass panes.
   */
  const createGlazedPlaneGeo = (w: number, h: number): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.getAttribute('uv');
    const repX = Math.max(0.5, w / 3.0);
    const repY = Math.max(0.5, h / 3.0);
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * repX, uv.getY(i) * repY);
    }
    uv.needsUpdate = true;
    return g;
  };

  /**
   * Helper: Returns true if Palace point (px, pz) lies inside the chamfered Crystal Palace envelope
   * (with optional inward margin).
   */
  const isInsidePalaceFootprint = (px: number, pz: number, margin = 0): boolean => {
    const lim = PALACE_HALF - margin;
    const sumLim = PALACE_CHAMFER_SUM - margin * Math.SQRT2;
    return Math.abs(px) <= lim && Math.abs(pz) <= lim && Math.abs(px) + Math.abs(pz) <= sumLim;
  };

  /**
   * Helper: Returns true if a tall object (topY > 9.6) at (px, pz) would encroach on the
   * 45° Yellow Monorail envelope (px + pz = 0, |v| <= 4.65m, y ∈ [10.75, 17.75m]).
   */
  const isInMonorailClearance = (px: number, pz: number, pad = 1.6): boolean => {
    const vDist = Math.abs(px + pz) * Math.SQRT1_2;
    return vDist < 4.65 + pad;
  };

  function buildBotanicalBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry: boolean
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];
    const undergroundOccluders: StaticOccluderRecord[] = [];
    let undergroundGroup: THREE.Group | undefined;
    let subwayStation: SubwayStationZone | undefined;

    // Quadrant signs & Palace-to-Block-Local translation
    // Palace center = (175, -175); block center = (cx, cz)
    const qX: -1 | 1 = bx === 2 ? -1 : 1;
    const qZ: -1 | 1 = bz === -3 ? -1 : 1;
    const offX = BOTANICAL_CENTER_X - cx; // +35 on bx=2, -35 on bx=3
    const offZ = BOTANICAL_CENTER_Z - cz; // +35 on bz=-3, -35 on bz=-2
    const toLX = (px: number) => px + offX;
    const toLZ = (pz: number) => pz + offZ;

    const bakeGroup = new THREE.Group();
    const glassGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 14));
      const m = new THREE.Mesh(g, mat);
      m.position.set(toLX(px), py, toLZ(pz));
      m.rotation.set(rx, ry, rz);
      bakeGroup.add(m);
    };

    // Unit-UV box helper (0..1 per face) for non-tiling canvas plaques & signage
    const addSignBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = regTmp(new THREE.BoxGeometry(bw, bh, bd));
      const m = new THREE.Mesh(g, mat);
      m.position.set(toLX(px), py, toLZ(pz));
      m.rotation.set(rx, ry, rz);
      bakeGroup.add(m);
    };

    const addCyl = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = regTmp(new THREE.CylinderGeometry(rt, rb, h, segs));
      const m = new THREE.Mesh(g, mat);
      m.position.set(toLX(px), py, toLZ(pz));
      m.rotation.set(rx, ry, rz);
      bakeGroup.add(m);
    };

    const addGlassPanel = (
      w: number,
      h: number,
      px: number,
      py: number,
      pz: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = regTmp(createGlazedPlaneGeo(w, h));
      const m = new THREE.Mesh(g, crystalGlassMat);
      m.position.set(toLX(px), py, toLZ(pz));
      m.rotation.set(rx, ry, rz);
      glassGroup.add(m);
    };

    const addPalaceCollider = (
      px: number,
      pz: number,
      hw: number,
      hd: number,
      maxY: number,
      minY = 0
    ) => {
      colliders.push(localBoxToWorldAABB(cx, cz, 0, toLX(px), toLZ(pz), hw, hd, maxY, minY));
    };

    const pushPalaceBoxCaster = (
      w: number,
      h: number,
      d: number,
      px: number,
      py: number,
      pz: number,
      rx = 0,
      ry = 0,
      rz = 0,
      rotOrder: THREE.EulerOrder = 'XYZ'
    ) => {
      _shadowDummy.position.set(cx + toLX(px), py, cz + toLZ(pz));
      _shadowDummy.rotation.order = rotOrder;
      _shadowDummy.rotation.set(rx, ry, rz);
      _shadowDummy.scale.set(w, h, d);
      _shadowDummy.updateMatrix();
      staticCasters.push({ template: UNIT_BOX_OCCLUDER, matrix: _shadowDummy.matrix.clone() });
    };

    const pushPalacePrismCaster = (
      template: OccluderTemplate,
      px: number,
      py: number,
      pz: number,
      sx: number,
      sy: number,
      sz: number,
      rx = 0,
      ry = 0,
      rz = 0,
      rotOrder: THREE.EulerOrder = 'XYZ'
    ) => {
      _shadowDummy.position.set(cx + toLX(px), py, cz + toLZ(pz));
      _shadowDummy.rotation.order = rotOrder;
      _shadowDummy.rotation.set(rx, ry, rz);
      _shadowDummy.scale.set(sx, sy, sz);
      _shadowDummy.updateMatrix();
      staticCasters.push({ template, matrix: _shadowDummy.matrix.clone() });
    };

    const addGlazedPolygon = (
      pts: [number, number, number][],
      uvs: [number, number][],
      flipWinding = false
    ) => {
      if (pts.length < 3) return;
      const posArr: number[] = [];
      const uvArr: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const idx = flipWinding ? pts.length - 1 - i : i;
        posArr.push(toLX(pts[idx][0]), pts[idx][1], toLZ(pts[idx][2]));
        uvArr.push(uvs[idx][0], uvs[idx][1]);
      }
      const indices: number[] = [];
      for (let i = 1; i + 1 < pts.length; i++) {
        indices.push(0, i, i + 1);
      }
      const g = regTmp(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
      g.setIndex(indices);
      g.computeVertexNormals();
      glassGroup.add(new THREE.Mesh(g, crystalGlassMat));
    };

    const _beamDir = new THREE.Vector3();
    const _beamRight = new THREE.Vector3();
    const _beamFwd = new THREE.Vector3();
    const _beamMat4 = new THREE.Matrix4();
    const _beamQuat = new THREE.Quaternion();
    const _beamScale = new THREE.Vector3();
    const _beamPos = new THREE.Vector3();

    const addOrientedBeam = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      outX: number,
      outY: number,
      outZ: number,
      width: number,
      depth: number,
      extend: number,
      mat: THREE.Material,
      castShadow: boolean
    ) => {
      _beamDir.set(x1 - x0, y1 - y0, z1 - z0);
      const len = _beamDir.length();
      if (len < 0.02) return;
      _beamDir.divideScalar(len);
      _beamFwd.set(outX, outY, outZ);
      if (_beamFwd.lengthSq() < 1e-6) _beamFwd.set(0, 0, 1);
      _beamRight.crossVectors(_beamDir, _beamFwd);
      if (_beamRight.lengthSq() < 1e-6) {
        _beamRight.set(1, 0, 0).cross(_beamDir);
      }
      _beamRight.normalize();
      _beamFwd.crossVectors(_beamRight, _beamDir).normalize();
      _beamMat4.makeBasis(_beamRight, _beamDir, _beamFwd);
      _beamQuat.setFromRotationMatrix(_beamMat4);

      const beamLen = len + extend;
      const mx = (x0 + x1) * 0.5;
      const my = (y0 + y1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const g = regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(width, beamLen, depth), width, beamLen, depth, 14)
      );
      const m = new THREE.Mesh(g, mat);
      m.position.set(toLX(mx), my, toLZ(mz));
      m.quaternion.copy(_beamQuat);
      bakeGroup.add(m);

      if (castShadow) {
        _beamPos.set(cx + toLX(mx), my, cz + toLZ(mz));
        _beamScale.set(width, beamLen, depth);
        _beamMat4.compose(_beamPos, _beamQuat, _beamScale);
        staticCasters.push({ template: UNIT_BOX_OCCLUDER, matrix: _beamMat4.clone() });
      }
    };

    const addCircularBand = (
      radius: number,
      y: number,
      alphaStart: number,
      alphaEnd: number,
      h: number,
      d: number,
      castShadow: boolean
    ) => {
      const span = alphaEnd - alphaStart;
      if (span < 0.015) return;
      const segs = Math.max(1, Math.ceil(span / (Math.PI / 24)));
      for (let k = 0; k < segs; k++) {
        const a0 = alphaStart + (k / segs) * span;
        const a1 = alphaStart + ((k + 1) / segs) * span;
        const x0 = qX * radius * Math.cos(a0);
        const z0 = qZ * radius * Math.sin(a0);
        const x1 = qX * radius * Math.cos(a1);
        const z1 = qZ * radius * Math.sin(a1);
        const segW = Math.hypot(x1 - x0, z1 - z0) + 0.03;
        const rotY = Math.atan2(-(z1 - z0), x1 - x0);
        const segH = k % 2 === 0 ? h : h - 0.014;
        const segD = k % 2 === 0 ? d : d - 0.016;
        addBox(segW, segH, segD, (x0 + x1) * 0.5, y, (z0 + z1) * 0.5, whiteIronMat, 0, rotY, 0);
        if (castShadow) {
          pushPalaceBoxCaster(segW, segH, segD, (x0 + x1) * 0.5, y, (z0 + z1) * 0.5, 0, rotY, 0);
        }
      }
    };

    // =========================================================================
    // 1. GROUND PLANE, STREETCAR BOULEVARD (y=0.000), AND CONSERVATORY FLOOR (y=0.14)
    // =========================================================================
    // Base asphalt street plane at y = 0.000 covering outer perimeter streets & streetcar track bed.
    // Carve clean cutouts around subway stairwells so the y=0 asphalt plane never obscures the stairs!
    const halfStep = GRID_STEP * 0.5;
    const addStreetRect = (lx0: number, lx1: number, lz0: number, lz1: number) => {
      const w = lx1 - lx0;
      const d = lz1 - lz0;
      if (w < 0.05 || d < 0.05) return;
      const geo = regTmp(new THREE.PlaneGeometry(w, d));
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mats.asphalt);
      mesh.position.set((lx0 + lx1) * 0.5, 0.0, (lz0 + lz1) * 0.5);
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
    };
    const addStreetWithCutout = (cutMinX: number, cutMaxX: number, cutMinZ: number, cutMaxZ: number) => {
      addStreetRect(-halfStep, halfStep, -halfStep, cutMinZ);
      addStreetRect(-halfStep, halfStep, cutMaxZ, halfStep);
      addStreetRect(-halfStep, cutMinX, cutMinZ, cutMaxZ);
      addStreetRect(cutMaxX, halfStep, cutMinZ, cutMaxZ);
    };
    if (hasSubway) {
      addStreetWithCutout(MAIN_STAIR_MIN_X, MAIN_STAIR_MAX_X, MAIN_STAIR_TOP_Z, MAIN_STAIR_BOT_Z);
    } else if (hasSouthSubwayEntry) {
      addStreetWithCutout(7.6, 18.6, -24.6, -20.2);
    } else {
      addStreetRect(-halfStep, halfStep, -halfStep, halfStep);
    }

    // Pale stone streetcar boulevard paving strictly inside the Crystal Palace at y = 0.002
    // (1.2cm strictly below streetcar groove top 0.014 and rail top 0.028 -> tracks 100% visible!)
    {
      const bMinX = qX < 0 ? -6.0 : 0.0;
      const bMaxX = qX < 0 ? 0.0 : 6.0;
      const bMinZ = qZ < 0 ? -PALACE_HALF : 0.0;
      const bMaxZ = qZ < 0 ? 0.0 : PALACE_HALF;
      const bw = bMaxX - bMinX;
      const bd = bMaxZ - bMinZ;
      const bvGeo = regTmp(new THREE.PlaneGeometry(bw, bd));
      bvGeo.rotateX(-Math.PI / 2);
      const bvMesh = new THREE.Mesh(bvGeo, paverStoneMat);
      bvMesh.position.set(toLX((bMinX + bMaxX) * 0.5), 0.005, toLZ((bMinZ + bMaxZ) * 0.5));
      bvMesh.receiveShadow = true;
      surfaceGroup.add(bvMesh);
    }

    // Raised conservatory floor + outdoor botanical promenade (y = 0.14) from |px| = 6.0..64.0, |pz| = 0.0..64.0
    // Carve exact clean rectangular cutouts around subway stairwells when present!
    const fMinX = qX < 0 ? -64.0 : 6.0;
    const fMaxX = qX < 0 ? -6.0 : 64.0;
    const fMinZ = qZ < 0 ? -64.0 : 0.0;
    const fMaxZ = qZ < 0 ? 0.0 : 64.0;

    const addFloorRect = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w < 0.05 || d < 0.05) return;
      addBox(w, FLOOR_Y, d, (x0 + x1) * 0.5, FLOOR_Y * 0.5, (z0 + z1) * 0.5, ivoryStoneMat);
    };

    const addFloorWithCutout = (cutMinX: number, cutMaxX: number, cutMinZ: number, cutMaxZ: number) => {
      // North strip
      addFloorRect(fMinX, fMaxX, fMinZ, cutMinZ);
      // South strip
      addFloorRect(fMinX, fMaxX, cutMaxZ, fMaxZ);
      // West strip beside cutout
      addFloorRect(fMinX, cutMinX, cutMinZ, cutMaxZ);
      // East strip beside cutout
      addFloorRect(cutMaxX, fMaxX, cutMinZ, cutMaxZ);
    };

    if (hasSubway) {
      // Main Green Line Subway Station stairwell inside SW Crystal Palace quadrant (2, -2):
      // block-local [12.2..16.6, -22.425..-11.425] -> Palace [-22.8..-18.4, +12.575..+23.575]
      const cutMinX = MAIN_STAIR_MIN_X - offX;
      const cutMaxX = MAIN_STAIR_MAX_X - offX;
      const cutMinZ = MAIN_STAIR_TOP_Z - offZ;
      const cutMaxZ = MAIN_STAIR_BOT_Z - offZ;
      addFloorWithCutout(cutMinX, cutMaxX, cutMinZ, cutMaxZ);

      undergroundGroup = new THREE.Group();
      blockGroup.add(undergroundGroup);
      const undergroundRotGroup = new THREE.Group();
      undergroundGroup.add(undergroundRotGroup);
      subwayStation = buildSubwayStation(
        bx,
        bz,
        cx,
        cz,
        0,
        surfaceGroup,
        undergroundRotGroup,
        rng,
        key,
        colliders,
        artifacts,
        lightAnchors,
        undergroundOccluders,
        { skipSurfaceKiosk: true }
      );
      pushSubwaySurfaceCasters(staticCasters, cx, cz, 0);

      // Ornate Victorian White-Iron & Glass Conservatory Subway Entrance Pavilion around the stairwell!
      const sCx = (cutMinX + cutMaxX) * 0.5;
      const sCz = (cutMinZ + cutMaxZ) * 0.5;
      const sW = cutMaxX - cutMinX; // 4.4
      const sL = cutMaxZ - cutMinZ; // 11.0
      // Raised white-iron filigree guardrails along West, East, and South edges (North end open for stair entry!)
      addBox(0.18, 1.12, sL + 0.24, cutMinX - 0.14, FLOOR_Y + 0.56, sCz, whiteIronMat);
      addBox(0.18, 1.12, sL + 0.24, cutMaxX + 0.14, FLOOR_Y + 0.56, sCz, whiteIronMat);
      addBox(sW + 0.08, 1.12, 0.18, sCx, FLOOR_Y + 0.56, cutMaxZ + 0.14, whiteIronMat);
      // Rail caps (South cap neatly inset between West/East caps -> zero corner coplanar!)
      addBox(0.28, 0.10, sL + 0.34, cutMinX - 0.14, FLOOR_Y + 1.17, sCz, mats.agedBrass);
      addBox(0.28, 0.10, sL + 0.34, cutMaxX + 0.14, FLOOR_Y + 1.17, sCz, mats.agedBrass);
      addBox(sW - 0.04, 0.10, 0.28, sCx, FLOOR_Y + 1.17, cutMaxZ + 0.14, mats.agedBrass);
      // Rail colliders
      addPalaceCollider(cutMinX - 0.14, sCz, 0.18, sL * 0.5 + 0.14, 1.35);
      addPalaceCollider(cutMaxX + 0.14, sCz, 0.18, sL * 0.5 + 0.14, 1.35);
      addPalaceCollider(sCx, cutMaxZ + 0.14, sW * 0.5 + 0.22, 0.18, 1.35);

      // Victorian white-iron open canopy over the stairwell (height 4.4m << monorail 10.75m overhead!)
      for (const sideX of [cutMinX - 0.14, cutMaxX + 0.14]) {
        for (const pzPost of [cutMinZ + 0.25, sCz, cutMaxZ - 0.25]) {
          addCyl(0.12, 0.16, 3.65, 8, sideX, FLOOR_Y + 1.825, pzPost, whiteIronMat);
          pushPalacePrismCaster(unitCylOccluder, sideX, FLOOR_Y + 1.825, pzPost, 0.28, 3.65, 0.28);
        }
        addBox(0.22, 0.24, sL + 0.5, sideX, FLOOR_Y + 3.74, sCz, whiteIronMat);
        pushPalaceBoxCaster(0.22, 0.24, sL + 0.5, sideX, FLOOR_Y + 3.74, sCz);
      }
      // Gently arched glazed canopy roof over subway stairs
      const canopySpan = sW + 0.7;
      for (const sgn of [-1, 1] as const) {
        addBox(
          canopySpan * 0.54,
          0.12,
          sgn > 0 ? sL + 0.60 : sL + 0.56,
          sCx + sgn * (canopySpan * 0.25),
          FLOOR_Y + 4.18,
          sCz,
          whiteIronMat,
          0,
          0,
          -sgn * 0.28
        );
        pushPalaceBoxCaster(
          canopySpan * 0.54,
          0.12,
          sL + 0.58,
          sCx + sgn * (canopySpan * 0.25),
          FLOOR_Y + 4.18,
          sCz,
          0,
          0,
          -sgn * 0.28
        );
      }
      addBox(0.24, 0.26, sL + 0.66, sCx, FLOOR_Y + 4.58, sCz, whiteIronMat);
      // Illuminated Botanical Gardens Subway sign facing North toward the entry steps & Dome!
      addBox(4.8, 1.18, 0.18, sCx, FLOOR_Y + 3.55, cutMinZ + 0.18, whiteIronMat);
      addSignBox(4.4, 1.05, 0.06, sCx, FLOOR_Y + 3.55, cutMinZ + 0.05, subwaySignMat);
      pushPalaceBoxCaster(4.8, 1.18, 0.22, sCx, FLOOR_Y + 3.55, cutMinZ + 0.16);
      // Warm twin brass globe lamps flanking the stair entrance
      for (const lxLamp of [cutMinX - 0.14, cutMaxX + 0.14]) {
        addCyl(0.22, 0.22, 0.34, 10, lxLamp, FLOOR_Y + 3.92, cutMinZ + 0.25, mats.windowWarmLit);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          toLX(lxLamp),
          FLOOR_Y + 3.95,
          toLZ(cutMinZ + 0.25),
          0xffd38c,
          14,
          26,
          1.4,
          0.4,
          false
        );
      }
    } else if (hasSouthSubwayEntry) {
      // North outer promenade south-entrance cutout on (2, -3):
      // block-local [7.6..18.6, -24.6..-20.2] -> Palace [-27.4..-16.4, -59.6..-55.2] (strictly outside north glass wall pz=-54!)
      addFloorWithCutout(7.6 - offX, 18.6 - offX, -24.6 - offZ, -20.2 - offZ);
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    } else {
      addFloorRect(fMinX, fMaxX, fMinZ, fMaxZ);
    }

    // =========================================================================
    // 2. CRYSTAL PALACE OUTER WHITE-IRON & SQUARE-GLASS-PANE WALLS
    // =========================================================================
    // Helper: builds a modular white-iron wall bay with square glass panes, dado plinth, and cornices.
    const buildGlazedWallRun = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      minY: number,
      maxY: number,
      addCollider = true,
      skipDoorRange?: { tMin: number; tMax: number; maxDoorY: number; skipJambMax?: boolean },
      skipStartPost = false
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) return;
      const rotY = Math.atan2(-dz, dx);
      const nx = -dz / len;
      const nz = dx / len;
      const h = maxY - minY;
      const isGroundLevel = minY < 1.2;
      const dadoTopY = 1.12;
      const glassMinY = isGroundLevel ? dadoTopY - 0.04 : minY;
      const glassH = maxY - glassMinY;
      const cols = Math.max(1, Math.round(len / 3.0));
      const rows = Math.max(1, Math.round(h / 3.15));
      const bayH = h / rows;

      // Vertical white-iron structural mullions & pilasters (anchored all the way down to y = 0.0!)
      for (let c = 0; c <= cols; c++) {
        if (skipStartPost && c === 0) continue;
        const t = c / cols;
        const wx = x0 + dx * t;
        const wz = z0 + dz * t;
        const isMajor = c % 2 === 0 || c === cols;
        const postW = isMajor ? 0.34 : 0.18;
        const postD = isMajor ? 0.38 : 0.22;
        const inDoor =
          skipDoorRange && t > skipDoorRange.tMin + 0.01 && t < skipDoorRange.tMax - 0.01;
        const postMinY = inDoor ? skipDoorRange.maxDoorY : isGroundLevel ? 0.0 : minY;
        const postMaxY = maxY - 0.22;
        const postH = postMaxY - postMinY;
        if (postH > 0.2) {
          addBox(postW, postH, postD, wx, postMinY + postH * 0.5, wz, whiteIronMat, 0, rotY, 0);
          if (isMajor) {
            pushPalaceBoxCaster(postW, postH, postD, wx, postMinY + postH * 0.5, wz, 0, rotY, 0);
          }
        }
      }

      // Dedicated full-height ground-touching white-iron doorway jamb piers framing skipDoorRange!
      if (skipDoorRange) {
        const jambMinY = isGroundLevel ? 0.0 : minY;
        const jambMaxY = maxY - 0.22;
        const jambH = jambMaxY - jambMinY;
        const jambTargets: number[] = [];
        if (skipDoorRange.tMin > 0.01) jambTargets.push(skipDoorRange.tMin);
        if (skipDoorRange.tMax < 0.99 && !skipDoorRange.skipJambMax) {
          jambTargets.push(skipDoorRange.tMax);
        }
        for (let ji = 0; ji < jambTargets.length; ji++) {
          const jt = jambTargets[ji];
          const jx = x0 + dx * jt;
          const jz = z0 + dz * jt;
          addBox(0.38, jambH, 0.44, jx, jambMinY + jambH * 0.5, jz, whiteIronMat, 0, rotY, 0);
          pushPalaceBoxCaster(0.38, jambH, 0.44, jx, jambMinY + jambH * 0.5, jz, 0, rotY, 0);
        }
      }

      // Horizontal white-iron transoms & cornice bands (skip r=0 when stone dado plinth already sits there!)
      for (let r = 0; r <= rows; r++) {
        if (r === 0 && isGroundLevel) continue;
        const y = minY + r * bayH;
        const isEave = r === rows;
        const isBase = r === 0;
        const barH = isEave ? 0.42 : isBase ? 0.28 : 0.16;
        const barD = isEave ? 0.46 : isBase ? 0.36 : 0.20;
        const castBarShadow = isEave || isBase || r % 2 === 0;
        if (skipDoorRange && y < skipDoorRange.maxDoorY - 0.05) {
          // Split horizontal bar around open doorway (inset 0.02m from doorway piers!)
          if (skipDoorRange.tMin > 0.01) {
            const subL = Math.max(0.1, len * skipDoorRange.tMin - 0.04);
            const mt = skipDoorRange.tMin * 0.5;
            addBox(subL, barH, barD, x0 + dx * mt, y, z0 + dz * mt, whiteIronMat, 0, rotY, 0);
            if (castBarShadow) {
              pushPalaceBoxCaster(subL, barH, barD, x0 + dx * mt, y, z0 + dz * mt, 0, rotY, 0);
            }
          }
          if (skipDoorRange.tMax < 0.99) {
            const subL = Math.max(0.1, len * (1 - skipDoorRange.tMax) - 0.04);
            const mt = (skipDoorRange.tMax + 1) * 0.5;
            addBox(subL, barH, barD, x0 + dx * mt, y, z0 + dz * mt, whiteIronMat, 0, rotY, 0);
            if (castBarShadow) {
              pushPalaceBoxCaster(subL, barH, barD, x0 + dx * mt, y, z0 + dz * mt, 0, rotY, 0);
            }
          }
        } else {
          addBox(len - 0.04, barH, barD, (x0 + x1) * 0.5, y, (z0 + z1) * 0.5, whiteIronMat, 0, rotY, 0);
          if (castBarShadow) {
            pushPalaceBoxCaster(
              len - 0.04,
              barH,
              barD,
              (x0 + x1) * 0.5,
              y,
              (z0 + z1) * 0.5,
              0,
              rotY,
              0
            );
          }
        }
      }

      // Translucent square-pane glass sheets & ground-touching stone dado plinth (strictly skipping doorways!)
      if (skipDoorRange) {
        const doorY = skipDoorRange.maxDoorY;
        // Left of doorway (full height above stone dado)
        if (skipDoorRange.tMin > 0.01) {
          const subL = Math.max(0.1, len * skipDoorRange.tMin - 0.04);
          const mt = skipDoorRange.tMin * 0.5;
          addGlassPanel(subL, glassH, x0 + dx * mt, glassMinY + glassH * 0.5, z0 + dz * mt, 0, rotY, 0);
          // Stone dado plinth rooted solidly down to y = 0.0!
          if (isGroundLevel) {
            addBox(subL, dadoTopY, 0.46, x0 + dx * mt, dadoTopY * 0.5, z0 + dz * mt, ivoryStoneMat, 0, rotY, 0);
            pushPalaceBoxCaster(subL, dadoTopY, 0.46, x0 + dx * mt, dadoTopY * 0.5, z0 + dz * mt, 0, rotY, 0);
          }
        }
        // Right of doorway (full height above stone dado)
        if (skipDoorRange.tMax < 0.99) {
          const subL = Math.max(0.1, len * (1 - skipDoorRange.tMax) - 0.04);
          const mt = (skipDoorRange.tMax + 1) * 0.5;
          addGlassPanel(subL, glassH, x0 + dx * mt, glassMinY + glassH * 0.5, z0 + dz * mt, 0, rotY, 0);
          if (isGroundLevel) {
            addBox(subL, dadoTopY, 0.46, x0 + dx * mt, dadoTopY * 0.5, z0 + dz * mt, ivoryStoneMat, 0, rotY, 0);
            pushPalaceBoxCaster(subL, dadoTopY, 0.46, x0 + dx * mt, dadoTopY * 0.5, z0 + dz * mt, 0, rotY, 0);
          }
        }
        // Glazed transom above doorway
        const aboveH = maxY - doorY;
        if (aboveH > 0.3) {
          const subL = Math.max(0.1, len * (skipDoorRange.tMax - skipDoorRange.tMin) - 0.04);
          const mt = (skipDoorRange.tMin + skipDoorRange.tMax) * 0.5;
          addGlassPanel(subL, aboveH, x0 + dx * mt, doorY + aboveH * 0.5, z0 + dz * mt, 0, rotY, 0);
          // Ornate white-iron lintel beam over doorway
          addBox(subL + 0.02, 0.34, 0.44, x0 + dx * mt, doorY, z0 + dz * mt, whiteIronMat, 0, rotY, 0);
          pushPalaceBoxCaster(subL + 0.02, 0.34, 0.44, x0 + dx * mt, doorY, z0 + dz * mt, 0, rotY, 0);
        }
      } else {
        addGlassPanel(len, glassH, (x0 + x1) * 0.5, glassMinY + glassH * 0.5, (z0 + z1) * 0.5, 0, rotY, 0);
        if (isGroundLevel) {
          addBox(len - 0.04, dadoTopY, 0.46, (x0 + x1) * 0.5, dadoTopY * 0.5, (z0 + z1) * 0.5, ivoryStoneMat, 0, rotY, 0);
          pushPalaceBoxCaster(len - 0.04, dadoTopY, 0.46, (x0 + x1) * 0.5, dadoTopY * 0.5, (z0 + z1) * 0.5, 0, rotY, 0);
        }
      }

      // Solid colliders for wall segments (only when ground-touching)
      if (addCollider && minY < 2.2) {
        const pushSegCol = (ta: number, tb: number) => {
          const segL = len * (tb - ta);
          if (segL < 0.4) return;
          const tm = (ta + tb) * 0.5;
          const mx = x0 + dx * tm;
          const mz = z0 + dz * tm;
          if (Math.abs(dx) < 0.1 || Math.abs(dz) < 0.1) {
            const hw = Math.abs(dx) > 0.1 ? segL * 0.5 : 0.35;
            const hd = Math.abs(dz) > 0.1 ? segL * 0.5 : 0.35;
            addPalaceCollider(mx, mz, hw, hd, maxY, minY);
          } else {
            const steps = Math.max(2, Math.ceil(segL / 2.2));
            for (let s = 0; s < steps; s++) {
              const st = ta + ((s + 0.5) / steps) * (tb - ta);
              addPalaceCollider(x0 + dx * st, z0 + dz * st, 0.95, 0.95, maxY, minY);
            }
          }
        };
        if (skipDoorRange) {
          if (skipDoorRange.tMin > 0.01) pushSegCol(0, skipDoorRange.tMin);
          if (skipDoorRange.tMax < 0.99) pushSegCol(skipDoorRange.tMax, 1);
        } else {
          pushSegCol(0, 1);
        }
      }

      // Decorative eaves cresting finial spikes along outer cornice
      const crestCount = Math.max(2, Math.floor(len / 4.5));
      for (let i = 1; i < crestCount; i++) {
        const t = i / crestCount;
        const cxP = x0 + dx * t + nx * 0.0;
        const czP = z0 + dz * t + nz * 0.0;
        addCyl(0.04, 0.12, 0.72, 6, cxP, maxY + 0.54, czP, whiteIronMat);
      }
    };

    // --- 2A. North / South Outer Glass Facade (pz = qZ * 54, px from ±6.6 to ±41.65) ---
    const nsXStart = qX * NAVE_HALF_X;
    const nsXEnd = qX * (PALACE_HALF - PALACE_CHAMFER - 0.35);
    const nsZ = qZ * PALACE_HALF;
    const doorT0 = (12.5 - NAVE_HALF_X) / (41.65 - NAVE_HALF_X);
    const doorT1 = (17.5 - NAVE_HALF_X) / (41.65 - NAVE_HALF_X);
    buildGlazedWallRun(nsXStart, nsZ, nsXEnd, nsZ, FLOOR_Y, WALL_EAVE_Y, true, {
      tMin: doorT0,
      tMax: doorT1,
      maxDoorY: 8.5,
    });

    // Grand Arched Streetcar Nave Entrance Portal (px ∈ [-6.6, +6.6] at pz = ±54):
    {
      const navePierH = WALL_EAVE_Y + 0.72;
      addBox(0.95, navePierH, 1.05, qX * NAVE_HALF_X, navePierH * 0.5, nsZ, whiteIronMat);
      pushPalaceBoxCaster(0.95, navePierH, 1.05, qX * NAVE_HALF_X, navePierH * 0.5, nsZ);
      addBox(1.22, 0.45, 1.32, qX * NAVE_HALF_X, WALL_EAVE_Y + 0.96, nsZ, whiteIronMat);
      addCyl(0.18, 0.34, 1.45, 8, qX * NAVE_HALF_X, WALL_EAVE_Y + 1.90, nsZ, mats.agedBrass);
      addPalaceCollider(qX * NAVE_HALF_X, nsZ, 0.55, 0.58, WALL_EAVE_Y);

      const halfSpan = NAVE_HALF_X - 0.50;
      addBox(halfSpan - 0.04, 0.38, 0.46, qX * (halfSpan * 0.5), 14.2, nsZ, whiteIronMat);
      pushPalaceBoxCaster(halfSpan - 0.04, 0.38, 0.46, qX * (halfSpan * 0.5), 14.2, nsZ);
      addBox(halfSpan - 0.04, 0.42, 0.48, qX * (halfSpan * 0.5), WALL_EAVE_Y, nsZ, whiteIronMat);
      pushPalaceBoxCaster(halfSpan - 0.04, 0.42, 0.48, qX * (halfSpan * 0.5), WALL_EAVE_Y, nsZ);
      addGlassPanel(halfSpan, WALL_EAVE_Y - 14.2, qX * (halfSpan * 0.5), (14.2 + WALL_EAVE_Y) * 0.5, nsZ, 0, 0, 0);
      addBox(0.18, WALL_EAVE_Y - 14.64, 0.22, qX * 3.3, (14.2 + WALL_EAVE_Y) * 0.5, nsZ, whiteIronMat);

      if (qX === -1) {
        addBox(9.8, 1.95, 0.28, 0, 15.6, nsZ + qZ * 0.36, whiteIronMat);
        addSignBox(9.3, 1.72, 0.08, 0, 15.6, nsZ + qZ * 0.55, mainSignMat);
        pushPalaceBoxCaster(9.8, 1.95, 0.32, 0, 15.6, nsZ + qZ * 0.38);
      }

      // Arched gable fanlight of the N-S Streetcar Nave Vault (y = 20.0..26.2m)
      const naveSegs = 6;
      for (let i = 0; i < naveSegs; i++) {
        const a0 = (i / naveSegs) * (Math.PI * 0.5);
        const a1 = ((i + 1) / naveSegs) * (Math.PI * 0.5);
        const am = (a0 + a1) * 0.5;
        const xA = qX * NAVE_HALF_X * Math.cos(a0);
        const yA = WALL_EAVE_Y + NAVE_VAULT_RISE * Math.sin(a0);
        const xB = qX * NAVE_HALF_X * Math.cos(a1);
        const yB = WALL_EAVE_Y + NAVE_VAULT_RISE * Math.sin(a1);
        const segLen = Math.hypot(xB - xA, yB - yA);
        const ang = Math.atan2(yB - yA, xB - xA);
        // Stagger depth per segment AND across qX crown join -> zero arch face overlap!
        const archD = i === naveSegs - 1 ? (qX > 0 ? 0.34 : 0.40) : i % 2 === 0 ? 0.44 : 0.38;
        addBox(segLen + 0.02, 0.34, archD, (xA + xB) * 0.5, (yA + yB) * 0.5, nsZ, whiteIronMat, 0, 0, ang);
        pushPalaceBoxCaster(segLen + 0.02, 0.34, archD, (xA + xB) * 0.5, (yA + yB) * 0.5, nsZ, 0, 0, ang);
        const mh = (yA + yB) * 0.5 - (WALL_EAVE_Y + 0.24);
        if (mh > 0.35) {
          const mx = (xA + xB) * 0.5;
          addBox(0.14, mh, 0.16, mx, WALL_EAVE_Y + 0.24 + mh * 0.5, nsZ, whiteIronMat);
          addGlassPanel(Math.abs(xB - xA), mh, mx, WALL_EAVE_Y + 0.24 + mh * 0.5, nsZ, 0, 0, 0);
        }
        if (i % 2 === 1) {
          const spLen = Math.hypot(NAVE_HALF_X * Math.cos(am), NAVE_VAULT_RISE * Math.sin(am)) - 0.5;
          const spAng = Math.atan2(NAVE_VAULT_RISE * Math.sin(am), qX * NAVE_HALF_X * Math.cos(am));
          addBox(spLen, 0.10, 0.12, qX * NAVE_HALF_X * 0.5 * Math.cos(am), WALL_EAVE_Y + NAVE_VAULT_RISE * 0.5 * Math.sin(am), nsZ + qZ * 0.14, whiteIronMat, 0, 0, spAng);
        }
      }
    }

    // --- 2B. East / West Outer Glass Facade (px = qX * 54, pz from 0 to qZ * 41.65) ---
    // Skip start post on qZ === 1 so North & South quadrants don't duplicate the center door divider at pz = 0!
    const ewX = qX * PALACE_HALF;
    const ewZEnd = qZ * (PALACE_HALF - PALACE_CHAMFER - 0.35);
    const ewDoorFrac = 6.0 / 41.65;
    buildGlazedWallRun(
      ewX,
      0,
      ewX,
      ewZEnd,
      FLOOR_Y,
      WALL_EAVE_Y,
      true,
      {
        tMin: 0.0,
        tMax: ewDoorFrac,
        maxDoorY: 11.0,
        skipJambMax: true,
      },
      qZ === 1
    );
    // Ground-touching stone plinth + collider on the East/West grand entrance center door divider at pz = 0
    if (qZ === -1) {
      addBox(0.56, 1.12, 0.56, ewX, 0.56, 0, ivoryStoneMat);
      pushPalaceBoxCaster(0.56, 1.12, 0.56, ewX, 0.56, 0);
      addPalaceCollider(ewX, 0, 0.32, 0.32, WALL_EAVE_Y);
    }
    // Monumental portal piers flanking the East & West arched wing entrances (grounded all the way to y = 0.0!)
    const ewPierH = WALL_EAVE_Y + 0.58;
    addBox(1.05, ewPierH, 0.95, ewX, ewPierH * 0.5, qZ * 6.0, whiteIronMat);
    pushPalaceBoxCaster(1.05, ewPierH, 0.95, ewX, ewPierH * 0.5, qZ * 6.0);
    addPalaceCollider(ewX, qZ * 6.0, 0.58, 0.55, WALL_EAVE_Y);
    if (qZ === -1) {
      addBox(0.28, 1.85, 9.2, ewX + qX * 0.36, 12.6, 0, whiteIronMat);
      addSignBox(0.08, 1.62, 8.7, ewX + qX * 0.55, 12.6, 0, mainSignMat);
      pushPalaceBoxCaster(0.32, 1.85, 9.2, ewX + qX * 0.38, 12.6, 0);
    }

    // --- 2C. 45° Chamfered Corner Facades (inset cleanly between corner towers -> zero corner overlap!) ---
    // Decorative corner pilaster towers sealing the junctions at (±54, ±42) and (±42, ±54), grounded to y = 0.0!
    const towerH = WALL_EAVE_Y + 0.73;
    addBox(0.76, towerH, 0.76, qX * PALACE_HALF, towerH * 0.5, qZ * (PALACE_HALF - PALACE_CHAMFER), whiteIronMat);
    pushPalaceBoxCaster(0.76, towerH, 0.76, qX * PALACE_HALF, towerH * 0.5, qZ * (PALACE_HALF - PALACE_CHAMFER));
    addBox(0.76, towerH, 0.76, qX * (PALACE_HALF - PALACE_CHAMFER), towerH * 0.5, qZ * PALACE_HALF, whiteIronMat);
    pushPalaceBoxCaster(0.76, towerH, 0.76, qX * (PALACE_HALF - PALACE_CHAMFER), towerH * 0.5, qZ * PALACE_HALF);

    const isMonorailCorner = qX * qZ < 0;
    const chInset = 0.42; // Strictly clear of the corner towers & adjacent orthogonal walls!
    const chX0 = qX * (PALACE_HALF - chInset);
    const chZ0 = qZ * (PALACE_HALF - PALACE_CHAMFER + chInset);
    const chX1 = qX * (PALACE_HALF - PALACE_CHAMFER + chInset);
    const chZ1 = qZ * (PALACE_HALF - chInset);
    const chMidX = (chX0 + chX1) * 0.5;
    const chMidZ = (chZ0 + chZ1) * 0.5;
    const chLen = Math.hypot(chX1 - chX0, chZ1 - chZ0);
    const chRotY = Math.atan2(-(chZ1 - chZ0), chX1 - chX0);

    if (isMonorailCorner) {
      buildGlazedWallRun(chX0, chZ0, chX1, chZ1, FLOOR_Y, 9.95, true, {
        tMin: 0.36,
        tMax: 0.64,
        maxDoorY: 6.2,
      });
      const portalHalfFrac = 5.8 / chLen;
      const leftFrac = Math.max(0.06, 0.5 - portalHalfFrac);
      const rightFrac = Math.min(0.94, 0.5 + portalHalfFrac);
      buildGlazedWallRun(
        chX0,
        chZ0,
        chX0 + (chX1 - chX0) * leftFrac,
        chZ0 + (chZ1 - chZ0) * leftFrac,
        10.35,
        18.50,
        false
      );
      buildGlazedWallRun(
        chX0 + (chX1 - chX0) * rightFrac,
        chZ0 + (chZ1 - chZ0) * rightFrac,
        chX1,
        chZ1,
        10.35,
        18.50,
        false
      );
      buildGlazedWallRun(chX0, chZ0, chX1, chZ1, 18.98, WALL_EAVE_Y, false);

      // Heavy sculpted white-iron & brass monorail portal frame piers & lintels (seated flush 10.14..18.76)!
      for (const fT of [leftFrac, rightFrac]) {
        const pxP = chX0 + (chX1 - chX0) * fT;
        const pzP = chZ0 + (chZ1 - chZ0) * fT;
        addBox(0.68, 8.62, 0.78, pxP, 14.45, pzP, whiteIronMat, 0, chRotY, 0);
        pushPalaceBoxCaster(0.68, 8.62, 0.78, pxP, 14.45, pzP, 0, chRotY, 0);
        addBox(0.84, 0.24, 0.92, pxP, 18.76, pzP, mats.agedBrass, 0, chRotY, 0);
      }
      addBox(12.2, 0.42, 0.84, chMidX, 18.72, chMidZ, whiteIronMat, 0, chRotY, 0);
      pushPalaceBoxCaster(12.2, 0.42, 0.84, chMidX, 18.72, chMidZ, 0, chRotY, 0);
      addBox(12.2, 0.36, 0.72, chMidX, 10.14, chMidZ, whiteIronMat, 0, chRotY, 0);
      pushPalaceBoxCaster(12.2, 0.36, 0.72, chMidX, 10.14, chMidZ, 0, chRotY, 0);
    } else {
      buildGlazedWallRun(chX0, chZ0, chX1, chZ1, FLOOR_Y, WALL_EAVE_Y, true, {
        tMin: 0.34,
        tMax: 0.66,
        maxDoorY: 7.4,
      });
    }

    // =========================================================================
    // 3–5 SHARED DOME–BARREL INTERSECTION CURVES (Exact Seam Vertex Sharing!)
    // =========================================================================
    const wingArchSegs = 12;
    const wingAngles: number[] = [];
    const wingAngleIsRegular: boolean[] = [];
    for (let s = 0; s <= wingArchSegs; s++) {
      const a = (s / wingArchSegs) * (Math.PI * 0.5);
      if (
        wingAngles.length > 0 &&
        wingAngles[wingAngles.length - 1] < WING_DRUM_TOP_ANGLE - 1e-5 &&
        a > WING_DRUM_TOP_ANGLE + 1e-5
      ) {
        wingAngles.push(WING_DRUM_TOP_ANGLE);
        wingAngleIsRegular.push(false);
      }
      wingAngles.push(a);
      wingAngleIsRegular.push(true);
    }
    const wingSeamPts = wingAngles.map(wingMeetAtAngle);

    const naveArchSegs = 8;
    const naveAngles: number[] = [];
    for (let s = 0; s <= naveArchSegs; s++) {
      naveAngles.push((s / naveArchSegs) * (Math.PI * 0.5));
    }
    const naveSeamPts = naveAngles.map(naveMeetAtAngle);

    const domeOutwardHint = (px: number, py: number, pz: number): [number, number, number] => {
      if (py <= DOME_DRUM_TOP_Y + 1e-4) return [px, 0, pz];
      const r2 = DOME_RADIUS * DOME_RADIUS;
      const h2 = DOME_HEIGHT * DOME_HEIGHT;
      return [px / r2, (py - DOME_DRUM_TOP_Y) / h2, pz / r2];
    };

    // =========================================================================
    // 3. TWO GRAND ARCHED BARREL-VAULT ROOF WINGS (Extended to Meet Dome Seam!)
    // =========================================================================
    {
      const ribPositions = [22.2, 27.0, 32.5, 38.0, 43.5, 49.0, 53.75];
      let wingArcAccum = 0;

      for (let s = 0; s < wingAngles.length - 1; s++) {
        const a0 = wingAngles[s];
        const a1 = wingAngles[s + 1];
        const p0 = wingSeamPts[s];
        const p1 = wingSeamPts[s + 1];
        const x0 = qX * p0.xAbs;
        const y0 = p0.y;
        const z0 = qZ * p0.zAbs;
        const x1 = qX * p1.xAbs;
        const y1 = p1.y;
        const z1 = qZ * p1.zAbs;
        const chord = Math.hypot(z1 - z0, y1 - y0);
        const arc0 = wingArcAccum;
        const arc1 = wingArcAccum + chord;
        wingArcAccum = arc1;

        // Exact trapezoidal barrel glass strip extending all the way to the curved dome/drum seam
        const u0 = (PALACE_HALF - p0.xAbs) / 3.0;
        const u1 = (PALACE_HALF - p1.xAbs) / 3.0;
        const v0 = arc0 / 3.0;
        const v1 = arc1 / 3.0;
        addGlazedPolygon(
          [
            [x0, y0, z0],
            [ewX, y0, z0],
            [ewX, y1, z1],
            [x1, y1, z1],
          ],
          [
            [u0, v0],
            [0, v0],
            [0, v1],
            [u1, v1],
          ],
          qX * qZ < 0
        );

        // Sculpted 3D white-iron saddle collar arch rib framing the barrel-to-dome intersection seam
        const [outX, outY, outZ] = domeOutwardHint((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
        const collarW = s % 2 === 0 ? 0.44 : 0.40;
        const collarD = s % 2 === 0 ? 0.48 : 0.44;
        addOrientedBeam(x0, y0, z0, x1, y1, z1, outX, outY, outZ, collarW, collarD, 0.08, whiteIronMat, true);

        // Longitudinal purlins at regular arch intervals, extended flush into the dome intersection seam
        if (s > 0 && wingAngleIsRegular[s]) {
          const purlinLen = PALACE_HALF - p0.xAbs - 0.04;
          const purlinMidX = qX * (p0.xAbs + purlinLen * 0.5);
          const purlinRotX = Math.atan2(-qZ * WING_HALF_Z * Math.sin(a0), WING_ARCH_RISE * Math.cos(a0));
          addBox(purlinLen, 0.22, 0.24, purlinMidX, y0, z0, whiteIronMat, purlinRotX, 0, 0);
          if (s % 2 === 0) {
            pushPalaceBoxCaster(purlinLen, 0.22, 0.24, purlinMidX, y0, z0, purlinRotX, 0, 0);
          }
        }
      }

      // Full transverse barrel arch ribs (strictly outside dome crown), outer lunette glass & rose-arch ironwork
      for (let s = 0; s < wingArchSegs; s++) {
        const a0 = (s / wingArchSegs) * (Math.PI * 0.5);
        const a1 = ((s + 1) / wingArchSegs) * (Math.PI * 0.5);
        const z0 = qZ * WING_HALF_Z * Math.cos(a0);
        const y0 = WALL_EAVE_Y + WING_ARCH_RISE * Math.sin(a0);
        const z1 = qZ * WING_HALF_Z * Math.cos(a1);
        const y1 = WALL_EAVE_Y + WING_ARCH_RISE * Math.sin(a1);
        const chord = Math.hypot(z1 - z0, y1 - y0);
        const mz = (z0 + z1) * 0.5;
        const my = (y0 + y1) * 0.5;
        const archRotX = Math.atan2(z1 - z0, y1 - y0);

        for (let r = 0; r < ribPositions.length; r++) {
          const rxPos = qX * ribPositions[r];
          const isOuterEndRib = r === ribPositions.length - 1;
          const baseRibW = isOuterEndRib ? 0.42 : 0.28;
          const ribW = s % 2 === 0 ? baseRibW : baseRibW - 0.04;
          const ribD = isOuterEndRib ? 0.46 : 0.34;
          addBox(ribW, chord + 0.02, ribD, rxPos, my, mz, whiteIronMat, archRotX, 0, 0);
          pushPalaceBoxCaster(ribW, chord + 0.02, ribD, rxPos, my, mz, archRotX, 0, 0);
        }

        const lunH = my - (WALL_EAVE_Y + 0.24);
        const lunW = Math.abs(z1 - z0);
        if (lunH > 0.3 && lunW > 0.15) {
          addGlassPanel(lunW, lunH, ewX, WALL_EAVE_Y + 0.24 + lunH * 0.5, mz, 0, Math.PI * 0.5, 0);
          if (s % 2 === 0 && s > 0) {
            const vH = y0 - (WALL_EAVE_Y + 0.24);
            if (vH > 0.3) {
              addBox(0.16, vH, 0.18, ewX, WALL_EAVE_Y + 0.24 + vH * 0.5, z0, whiteIronMat);
            }
          }
        }
        const rScale = 0.56;
        const iz0 = qZ * WING_HALF_Z * rScale * Math.cos(a0);
        const iy0 = WALL_EAVE_Y + WING_ARCH_RISE * rScale * Math.sin(a0);
        const iz1 = qZ * WING_HALF_Z * rScale * Math.cos(a1);
        const iy1 = WALL_EAVE_Y + WING_ARCH_RISE * rScale * Math.sin(a1);
        const iChord = Math.hypot(iz1 - iz0, iy1 - iy0);
        const iArchRotX = Math.atan2(iz1 - iz0, iy1 - iy0);
        addBox(
          s % 2 === 0 ? 0.22 : 0.18,
          iChord + 0.02,
          0.22,
          ewX + qX * 0.12,
          (iy0 + iy1) * 0.5,
          (iz0 + iz1) * 0.5,
          whiteIronMat,
          iArchRotX,
          0,
          0
        );
      }

      if (qZ === -1) {
        const crownY = WALL_EAVE_Y + WING_ARCH_RISE;
        const wingCrownX = wingSeamPts[wingSeamPts.length - 1].xAbs;
        const crownLen = PALACE_HALF + 0.1 - wingCrownX;
        const crownMidX = qX * (wingCrownX + crownLen * 0.5);
        addBox(crownLen, 0.48, 0.48, crownMidX, crownY + 0.16, 0, whiteIronMat);
        pushPalaceBoxCaster(crownLen, 0.48, 0.48, crownMidX, crownY + 0.16, 0);
        for (let fx = wingCrownX + 1.8; fx <= PALACE_HALF - 1.5; fx += 4.0) {
          addCyl(0.05, 0.14, 1.15, 6, qX * fx, crownY + 0.98, 0, whiteIronMat);
        }
        addCyl(0.16, 0.36, 2.4, 8, ewX, crownY + 1.62, 0, mats.agedBrass);
      }

      for (const cxCol of [27.0, 38.0, 49.0]) {
        const colPx = qX * cxCol;
        const colPz = qZ * WING_HALF_Z;
        if (!isInMonorailClearance(colPx, colPz, 1.4)) {
          const plinthTop = FLOOR_Y + 0.44;
          const shaftH = WALL_EAVE_Y - plinthTop - 0.26;
          addBox(0.84, plinthTop, 0.84, colPx, plinthTop * 0.5, colPz, ivoryStoneMat);
          addCyl(0.26, 0.34, shaftH, 10, colPx, plinthTop + shaftH * 0.5, colPz, whiteIronMat);
          pushPalacePrismCaster(unitCylOccluder, colPx, WALL_EAVE_Y * 0.5, colPz, 0.62, WALL_EAVE_Y, 0.62);
          addPalaceCollider(colPx, colPz, 0.42, 0.42, 6.0);
        }
      }

      // Wing eave longitudinal tie-beam extended cleanly from dome drum spring (WING_BASE_MEET_X) to outer facade!
      const beamLen = PALACE_HALF - 0.36 - WING_BASE_MEET_X;
      const beamMidX = qX * (WING_BASE_MEET_X + beamLen * 0.5);
      addBox(beamLen, 0.52, 0.52, beamMidX, WALL_EAVE_Y, qZ * WING_HALF_Z, whiteIronMat);
      pushPalaceBoxCaster(beamLen, 0.56, 0.56, beamMidX, WALL_EAVE_Y, qZ * WING_HALF_Z);
    }

    // =========================================================================
    // 4. NORTH–SOUTH STREETCAR NAVE ARCHED GLASS VAULT (Extended to Meet Dome Drum!)
    // =========================================================================
    {
      const naveRibZs = [25.0, 31.0, 37.0, 43.0, 49.0];
      let naveArcAccum = 0;

      for (let s = 0; s < naveArchSegs; s++) {
        const a0 = naveAngles[s];
        const a1 = naveAngles[s + 1];
        const p0 = naveSeamPts[s];
        const p1 = naveSeamPts[s + 1];
        const x0 = qX * p0.xAbs;
        const y0 = p0.y;
        const z0 = qZ * p0.zAbs;
        const x1 = qX * p1.xAbs;
        const y1 = p1.y;
        const z1 = qZ * p1.zAbs;
        const chord = Math.hypot(x1 - x0, y1 - y0);
        const mx = (x0 + x1) * 0.5;
        const my = (y0 + y1) * 0.5;
        const naveArchRotZ = Math.atan2(-(x1 - x0), y1 - y0);
        const navePurlinRotZ = Math.atan2(qX * NAVE_HALF_X * Math.sin(a0), NAVE_VAULT_RISE * Math.cos(a0));

        const arc0 = naveArcAccum;
        const arc1 = naveArcAccum + chord;
        naveArcAccum = arc1;

        // Exact trapezoidal nave glass strip extending all the way to the curved dome drum seam
        const u0 = (PALACE_HALF - p0.zAbs) / 3.0;
        const u1 = (PALACE_HALF - p1.zAbs) / 3.0;
        const v0 = arc0 / 3.0;
        const v1 = arc1 / 3.0;
        addGlazedPolygon(
          [
            [x0, y0, z0],
            [x0, y0, nsZ],
            [x1, y1, nsZ],
            [x1, y1, z1],
          ],
          [
            [u0, v0],
            [0, v0],
            [0, v1],
            [u1, v1],
          ],
          qX * qZ > 0
        );

        // Sculpted 3D white-iron saddle collar arch rib framing the N-S nave-to-drum intersection seam
        const [outX, outY, outZ] = domeOutwardHint(mx, my, (z0 + z1) * 0.5);
        const collarW = s % 2 === 0 ? 0.36 : 0.32;
        const collarD = s % 2 === 0 ? 0.42 : 0.38;
        addOrientedBeam(x0, y0, z0, x1, y1, z1, outX, outY, outZ, collarW, collarD, 0.06, whiteIronMat, true);

        if (s > 0) {
          const pLen = PALACE_HALF - 0.08 - p0.zAbs;
          const pMidZ = qZ * (p0.zAbs + pLen * 0.5);
          addBox(0.20, 0.20, pLen, x0, y0, pMidZ, whiteIronMat, 0, 0, navePurlinRotZ);
          if (s % 2 === 0) {
            pushPalaceBoxCaster(0.20, 0.20, pLen, x0, y0, pMidZ, 0, 0, navePurlinRotZ);
          }
        }

        for (const rzP of naveRibZs) {
          const ribD = s % 2 === 0 ? 0.26 : 0.22;
          addBox(0.28, chord + 0.02, ribD, mx, my, qZ * rzP, whiteIronMat, 0, 0, naveArchRotZ);
          pushPalaceBoxCaster(0.28, chord + 0.02, ribD, mx, my, qZ * rzP, 0, 0, naveArchRotZ);
        }
      }

      if (qX === -1) {
        const crownLen = PALACE_HALF - 0.12 - DOME_RADIUS;
        const crownMidZ = qZ * (DOME_RADIUS + crownLen * 0.5);
        addBox(0.36, 0.36, crownLen, 0, WALL_EAVE_Y + NAVE_VAULT_RISE + 0.16, crownMidZ, whiteIronMat);
        pushPalaceBoxCaster(0.36, 0.36, crownLen, 0, WALL_EAVE_Y + NAVE_VAULT_RISE + 0.16, crownMidZ);
      }

      // Graceful White-Iron Nave Colonnade flanking the Streetcar Boulevard (px = ±6.6), grounded to y = 0.0
      for (const czCol of [26.0, 35.0, 44.0]) {
        const colPx = qX * NAVE_HALF_X;
        const colPz = qZ * czCol;
        const plinthTop = FLOOR_Y + 0.56;
        const shaftH = WALL_EAVE_Y - plinthTop - 0.28;
        addBox(0.72, plinthTop, 0.72, colPx, plinthTop * 0.5, colPz, ivoryStoneMat);
        addCyl(0.20, 0.26, shaftH, 10, colPx, plinthTop + shaftH * 0.5, colPz, whiteIronMat);
        addBox(0.56, 0.24, 0.56, colPx, WALL_EAVE_Y - 0.38, colPz, whiteIronMat);
        pushPalacePrismCaster(unitCylOccluder, colPx, WALL_EAVE_Y * 0.5, colPz, 0.50, WALL_EAVE_Y, 0.50);
        addPalaceCollider(colPx, colPz, 0.38, 0.38, 6.0);
        // Warm Victorian conservatory globe lantern bracketed on each nave column facing the streetcar avenue
        const lampX = colPx - qX * 0.52;
        addBox(0.52, 0.08, 0.08, colPx - qX * 0.26, 4.4, colPz, whiteIronMat);
        addCyl(0.22, 0.18, 0.36, 8, lampX, 4.62, colPz, mats.windowWarmLit);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          toLX(lampX),
          4.65,
          toLZ(colPz),
          0xffd58e,
          13,
          24,
          1.35,
          czCol * 0.13,
          false
        );
      }
      // Longitudinal eaves arcade beam extended cleanly from dome drum spring (NAVE_BASE_MEET_Z) to outer facade!
      const naveBeamLen = PALACE_HALF - 0.56 - NAVE_BASE_MEET_Z;
      const naveBeamMidZ = qZ * (NAVE_BASE_MEET_Z + naveBeamLen * 0.5);
      addBox(0.42, 0.48, naveBeamLen, qX * NAVE_HALF_X, WALL_EAVE_Y, naveBeamMidZ, whiteIronMat);
      pushPalaceBoxCaster(0.42, 0.48, naveBeamLen, qX * NAVE_HALF_X, WALL_EAVE_Y, naveBeamMidZ);
      // Low ornate Victorian white-iron balustrade & catenary lamp stanchion at |pz| = 13 (grounded to y = 0.0!)
      {
        const sPx = qX * NAVE_HALF_X;
        const sPz = qZ * 13.0;
        const sPlinthTop = FLOOR_Y + 0.46;
        addBox(0.58, sPlinthTop, 0.58, sPx, sPlinthTop * 0.5, sPz, ivoryStoneMat);
        addCyl(0.14, 0.19, 5.75, 8, sPx, sPlinthTop + 2.875, sPz, whiteIronMat);
        addCyl(0.24, 0.20, 0.38, 8, sPx, FLOOR_Y + 6.40, sPz, mats.windowWarmLit);
        pushPalacePrismCaster(unitCylOccluder, sPx, 3.2, sPz, 0.36, 6.4, 0.36);
        addPalaceCollider(sPx, sPz, 0.32, 0.32, 6.0);
      }
    }

    // =========================================================================
    // 5. CENTRAL GLASS DOME (Trimmed Cleanly to Barrel Arches; R = 24.5m, Peak = 49.55m)
    // =========================================================================
    {
      const azSegs = 4;
      const latSegs = 7;
      const drumH = DOME_DRUM_TOP_Y - WALL_EAVE_Y; // 7.5m
      const latMax = Math.acos(4.6 / DOME_RADIUS);

      // 5A. Lower Drum Support Columns (strictly outside transit, grounded cleanly to y = 0.0!)
      for (let i = 0; i < azSegs; i++) {
        const alpha = ((i + 0.5) / azSegs) * (Math.PI * 0.5);
        const pxP = qX * DOME_RADIUS * Math.cos(alpha);
        const pzP = qZ * DOME_RADIUS * Math.sin(alpha);
        const clearStreetcar = Math.abs(pxP) > NAVE_HALF_X + 1.2;
        const clearMonorail = !isInMonorailClearance(pxP, pzP, 1.5);
        const clearWingOpening = Math.abs(pzP) > WING_HALF_Z - 1.0;
        if (clearStreetcar && clearMonorail && clearWingOpening) {
          const plinthTop = FLOOR_Y + 0.72;
          const shaftH = WALL_EAVE_Y - plinthTop - 0.12;
          addBox(1.15, plinthTop, 1.15, pxP, plinthTop * 0.5, pzP, ivoryStoneMat);
          addCyl(0.36, 0.44, shaftH, 10, pxP, plinthTop + shaftH * 0.5, pzP, whiteIronMat);
          pushPalacePrismCaster(unitCylOccluder, pxP, WALL_EAVE_Y * 0.5, pzP, 0.84, WALL_EAVE_Y, 0.84);
          addPalaceCollider(pxP, pzP, 0.58, 0.58, 6.0);
        }
      }

      // 5B. Trimmed Clerestory Drum Horizontal Rings & Structural Vertical Pilasters
      // Base compression ring spans only the untrimmed corner drum wall between the two barrel springs
      addCircularBand(
        DOME_RADIUS,
        WALL_EAVE_Y + 0.24,
        WING_SPRING_ALPHA,
        NAVE_SPRING_ALPHA,
        0.64,
        0.68,
        true
      );
      // Mid drum transom stops flush against both barrel arch collars
      const drumMidY = WALL_EAVE_Y + drumH * 0.5;
      const wingMidZ = WING_HALF_Z * Math.sqrt(1 - ((drumMidY - WALL_EAVE_Y) / WING_ARCH_RISE) ** 2);
      const wingMidAlpha = Math.asin(wingMidZ / DOME_RADIUS);
      const naveMidX = NAVE_HALF_X * Math.sqrt(1 - ((drumMidY - WALL_EAVE_Y) / NAVE_VAULT_RISE) ** 2);
      const naveMidAlpha = Math.acos(naveMidX / DOME_RADIUS);
      addCircularBand(DOME_RADIUS, drumMidY, wingMidAlpha, naveMidAlpha, 0.22, 0.30, false);
      // Upper drum cornice ring spans from the E-W arch drum-top crossing around to the N-S nave crown
      addCircularBand(DOME_RADIUS, DOME_DRUM_TOP_Y, WING_DRUM_TOP_ALPHA, Math.PI * 0.5, 0.56, 0.82, true);

      // Vertical drum pilasters & cresting finials (strictly trimmed to barrel arches, zero duplicates on shared axes!)
      const emitDrumPilaster = (alpha: number, w: number, d: number, withFinial: boolean, castShadow: boolean) => {
        const yTrim = domeTrimYAtAlpha(alpha);
        if (yTrim >= DOME_DRUM_TOP_Y - 0.15) return;
        const minY = Math.max(WALL_EAVE_Y - 0.10, yTrim);
        const maxY = DOME_DRUM_TOP_Y + 0.32;
        const h = maxY - minY;
        const pxP = qX * DOME_RADIUS * Math.cos(alpha);
        const pzP = qZ * DOME_RADIUS * Math.sin(alpha);
        const radialRotY = Math.atan2(qX * Math.cos(alpha), qZ * Math.sin(alpha));
        if (h > 0.25) {
          addBox(w, h, d, pxP, minY + h * 0.5, pzP, whiteIronMat, 0, radialRotY, 0);
          if (castShadow) {
            pushPalaceBoxCaster(w, h, d, pxP, minY + h * 0.5, pzP, 0, radialRotY, 0);
          }
        }
        if (withFinial) {
          addCyl(0.06, 0.16, 0.95, 6, pxP * 1.015, DOME_DRUM_TOP_Y + 0.92, pzP * 1.015, whiteIronMat);
        }
      };

      // Arch-springing structural jamb pilasters anchoring the E-W wing & N-S nave arch collars to the drum
      emitDrumPilaster(WING_SPRING_ALPHA, 0.48, 0.58, true, true);
      emitDrumPilaster(NAVE_SPRING_ALPHA, 0.48, 0.58, true, true);

      // Meridian-aligned drum pilasters (22.5° intervals) & corner drum wall sub-mullions
      const ribAlphas: number[] = [];
      for (let i = 0; i <= azSegs; i++) {
        const alpha = (i / azSegs) * (Math.PI * 0.5);
        if (i === 0 && qZ !== -1) continue;
        if (i === azSegs && qX !== -1) continue;
        ribAlphas.push(alpha);
        emitDrumPilaster(alpha, 0.46, 0.56, true, true);
      }

      const cornerSubDivs = 4;
      for (let k = 1; k < cornerSubDivs; k++) {
        const alpha = WING_SPRING_ALPHA + (k / cornerSubDivs) * (NAVE_SPRING_ALPHA - WING_SPRING_ALPHA);
        if (Math.abs(alpha - Math.PI * 0.375) < 0.04) continue; // avoid overlap with 67.5° pilaster
        emitDrumPilaster(alpha, 0.18, 0.24, false, false);
      }

      // 5C. Trimmed Dome Hemisphere Meridian Ribs & Concentric Purlin Rings
      for (let ri = 0; ri < ribAlphas.length; ri++) {
        const alpha = ribAlphas[ri];
        const cosA = Math.cos(alpha);
        const sinA = Math.sin(alpha);
        const yTrim = domeTrimYAtAlpha(alpha);
        for (let l = 0; l < latSegs; l++) {
          const th0 = (l / latSegs) * latMax;
          const th1 = ((l + 1) / latSegs) * latMax;
          const y0 = DOME_DRUM_TOP_Y + DOME_HEIGHT * Math.sin(th0);
          const y1 = DOME_DRUM_TOP_Y + DOME_HEIGHT * Math.sin(th1);
          if (y1 <= yTrim + 0.04) continue;
          const yStart = Math.max(y0, yTrim);
          const rStart = domeRadiusAtY(yStart);
          const r1 = DOME_RADIUS * Math.cos(th1);
          const xStart = qX * rStart * cosA;
          const zStart = qZ * rStart * sinA;
          const xEnd = qX * r1 * cosA;
          const zEnd = qZ * r1 * sinA;
          const [outX, outY, outZ] = domeOutwardHint(
            (xStart + xEnd) * 0.5,
            (yStart + y1) * 0.5,
            (zStart + zEnd) * 0.5
          );
          const ribThick = l % 2 === 0 ? 0.34 : 0.28;
          addOrientedBeam(xStart, yStart, zStart, xEnd, y1, zEnd, outX, outY, outZ, ribThick, 0.36, 0.04, whiteIronMat, true);
        }
      }

      for (let l = 0; l < latSegs; l++) {
        const th1 = ((l + 1) / latSegs) * latMax;
        const r1 = DOME_RADIUS * Math.cos(th1);
        const y1 = DOME_DRUM_TOP_Y + DOME_HEIGHT * Math.sin(th1);
        let alphaStart = 0;
        if (y1 < WALL_EAVE_Y + WING_ARCH_RISE - 1e-4) {
          const zCut = WING_HALF_Z * Math.sqrt(Math.max(0, 1 - ((y1 - WALL_EAVE_Y) / WING_ARCH_RISE) ** 2));
          if (zCut < r1) alphaStart = Math.asin(zCut / r1);
        }
        const purlinH = l === latSegs - 1 ? 0.44 : 0.22;
        addCircularBand(r1, y1, alphaStart, Math.PI * 0.5, purlinH, 0.28, l % 2 === 1 || l === latSegs - 1);
      }

      // 5D. Exact Seam-Matched Clerestory Drum & Dome Glass Panels (Zero Gap Along Barrel Arches!)
      const domeAlphas: number[] = [];
      for (let i = wingSeamPts.length - 1; i >= 0; i--) {
        domeAlphas.push(wingSeamPts[i].alpha);
      }
      for (let k = 1; k < cornerSubDivs; k++) {
        domeAlphas.push(WING_SPRING_ALPHA + (k / cornerSubDivs) * (NAVE_SPRING_ALPHA - WING_SPRING_ALPHA));
      }
      for (let i = 0; i < naveSeamPts.length; i++) {
        domeAlphas.push(naveSeamPts[i].alpha);
      }
      const domeTrimYs = domeAlphas.map(domeTrimYAtAlpha);
      const domeGlassFlip = qX * qZ > 0;

      const domePoint = (alpha: number, y: number): [number, number, number] => {
        const r = domeRadiusAtY(y);
        return [qX * r * Math.cos(alpha), y, qZ * r * Math.sin(alpha)];
      };

      // Drum glass strips (y ∈ [max(20, trimY), 27.5])
      for (let i = 0; i < domeAlphas.length - 1; i++) {
        const a0 = domeAlphas[i];
        const a1 = domeAlphas[i + 1];
        const t0 = domeTrimYs[i];
        const t1 = domeTrimYs[i + 1];
        if (t0 >= DOME_DRUM_TOP_Y - 1e-4 && t1 >= DOME_DRUM_TOP_Y - 1e-4) continue;
        const yB0 = Math.min(DOME_DRUM_TOP_Y, Math.max(WALL_EAVE_Y, t0));
        const yB1 = Math.min(DOME_DRUM_TOP_Y, Math.max(WALL_EAVE_Y, t1));
        const u0 = (a0 * DOME_RADIUS) / 3.0;
        const u1 = (a1 * DOME_RADIUS) / 3.0;
        const vTop = drumH / 3.0;
        const pts: [number, number, number][] = [];
        const uvs: [number, number][] = [];
        pts.push(domePoint(a0, yB0));
        uvs.push([u0, (yB0 - WALL_EAVE_Y) / 3.0]);
        pts.push(domePoint(a1, yB1));
        uvs.push([u1, (yB1 - WALL_EAVE_Y) / 3.0]);
        if (DOME_DRUM_TOP_Y - yB1 > 1e-4) {
          pts.push(domePoint(a1, DOME_DRUM_TOP_Y));
          uvs.push([u1, vTop]);
        }
        if (DOME_DRUM_TOP_Y - yB0 > 1e-4) {
          pts.push(domePoint(a0, DOME_DRUM_TOP_Y));
          uvs.push([u0, vTop]);
        }
        addGlazedPolygon(pts, uvs, domeGlassFlip);
      }

      // Dome hemisphere glass tiers clipped cleanly along the exact barrel-to-dome seam edges
      interface ClipVert {
        s: number;
        y: number;
        onSeam: boolean;
      }
      for (let l = 0; l < latSegs; l++) {
        const th0 = (l / latSegs) * latMax;
        const th1 = ((l + 1) / latSegs) * latMax;
        const r0 = DOME_RADIUS * Math.cos(th0);
        const y0 = DOME_DRUM_TOP_Y + DOME_HEIGHT * Math.sin(th0);
        const r1 = DOME_RADIUS * Math.cos(th1);
        const y1 = DOME_DRUM_TOP_Y + DOME_HEIGHT * Math.sin(th1);
        const rM = (r0 + r1) * 0.5;

        for (let i = 0; i < domeAlphas.length - 1; i++) {
          const a0 = domeAlphas[i];
          const a1 = domeAlphas[i + 1];
          const t0 = domeTrimYs[i];
          const t1 = domeTrimYs[i + 1];
          if (y1 <= Math.min(t0, t1) + 1e-4) continue;

          let poly: ClipVert[] = [
            { s: 0, y: y0, onSeam: false },
            { s: 1, y: y0, onSeam: false },
            { s: 1, y: y1, onSeam: false },
            { s: 0, y: y1, onSeam: false },
          ];

          if (y0 < Math.max(t0, t1) - 1e-4) {
            const fVal = (v: ClipVert) => v.y - (t0 + v.s * (t1 - t0));
            const clipped: ClipVert[] = [];
            for (let vi = 0; vi < poly.length; vi++) {
              const cur = poly[vi];
              const nxt = poly[(vi + 1) % poly.length];
              const fc = fVal(cur);
              const fn = fVal(nxt);
              const curIn = fc >= -1e-5;
              const nxtIn = fn >= -1e-5;
              if (curIn) {
                clipped.push({ s: cur.s, y: cur.y, onSeam: cur.onSeam || Math.abs(fc) <= 1e-4 });
              }
              if (curIn !== nxtIn) {
                const frac = fc / (fc - fn);
                clipped.push({
                  s: cur.s + frac * (nxt.s - cur.s),
                  y: cur.y + frac * (nxt.y - cur.y),
                  onSeam: true,
                });
              }
            }
            poly = clipped;
          }

          // Deduplicate any near-coincident clipped vertices
          const cleanPoly: ClipVert[] = [];
          for (let vi = 0; vi < poly.length; vi++) {
            const v = poly[vi];
            const prev = cleanPoly.length > 0 ? cleanPoly[cleanPoly.length - 1] : null;
            if (!prev || Math.hypot(v.s - prev.s, v.y - prev.y) > 1e-4) {
              cleanPoly.push(v);
            }
          }
          if (
            cleanPoly.length > 1 &&
            Math.hypot(
              cleanPoly[0].s - cleanPoly[cleanPoly.length - 1].s,
              cleanPoly[0].y - cleanPoly[cleanPoly.length - 1].y
            ) <= 1e-4
          ) {
            cleanPoly.pop();
          }
          if (cleanPoly.length < 3) continue;

          const pSeam0 = domePoint(a0, t0);
          const pSeam1 = domePoint(a1, t1);
          const pts: [number, number, number][] = [];
          const uvs: [number, number][] = [];
          for (let vi = 0; vi < cleanPoly.length; vi++) {
            const v = cleanPoly[vi];
            const alpha = a0 + v.s * (a1 - a0);
            if (v.onSeam) {
              pts.push([
                pSeam0[0] + v.s * (pSeam1[0] - pSeam0[0]),
                pSeam0[1] + v.s * (pSeam1[1] - pSeam0[1]),
                pSeam0[2] + v.s * (pSeam1[2] - pSeam0[2]),
              ]);
            } else {
              pts.push(domePoint(alpha, v.y));
            }
            const sinLat = Math.min(1, Math.max(0, (v.y - DOME_DRUM_TOP_Y) / DOME_HEIGHT));
            uvs.push([(alpha * rM) / 3.0, (DOME_RADIUS * Math.asin(sinLat)) / 3.0]);
          }
          addGlazedPolygon(pts, uvs, domeGlassFlip);
        }
      }

      // 5E. Crowning White-Iron Glass Cupola Lantern & Gilded Finial Spire (owned exclusively by SW block (2,-2)!)
      if (qX === -1 && qZ === 1) {
        const cupBaseY = DOME_PEAK_Y - 0.35;
        const cupR = 4.65;
        const cupH = 4.2;
        addCyl(cupR + 0.35, cupR + 0.45, 0.58, 16, 0, cupBaseY + 0.25, 0, whiteIronMat);
        pushPalacePrismCaster(unitCylOccluder, 0, cupBaseY + 0.25, 0, (cupR + 0.4) * 2, 0.58, (cupR + 0.4) * 2);
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          addCyl(0.14, 0.16, cupH - 0.08, 6, cupR * Math.cos(a), cupBaseY + 0.55 + (cupH - 0.08) * 0.5, cupR * Math.sin(a), whiteIronMat);
        }
        const cupGlassGeo = regTmp(new THREE.CylinderGeometry(cupR - 0.12, cupR - 0.12, cupH, 16, 1, true));
        const cupUv = cupGlassGeo.getAttribute('uv');
        for (let i = 0; i < cupUv.count; i++) cupUv.setXY(i, cupUv.getX(i) * 8, cupUv.getY(i) * 1.5);
        cupUv.needsUpdate = true;
        const cupGlassMesh = new THREE.Mesh(cupGlassGeo, crystalGlassMat);
        cupGlassMesh.position.set(toLX(0), cupBaseY + 0.5 + cupH * 0.5, toLZ(0));
        glassGroup.add(cupGlassMesh);

        const cupTopY = cupBaseY + 0.5 + cupH;
        addCyl(cupR + 0.42, cupR + 0.22, 0.44, 16, 0, cupTopY + 0.22, 0, whiteIronMat);
        const capGeo = regTmp(new THREE.SphereGeometry(cupR, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5));
        const capMesh = new THREE.Mesh(capGeo, whiteIronMat);
        capMesh.scale.set(1, 0.62, 1);
        capMesh.position.set(toLX(0), cupTopY + 0.45, toLZ(0));
        bakeGroup.add(capMesh);
        pushPalacePrismCaster(unitCylOccluder, 0, cupTopY + 1.55, 0, cupR * 1.85, 2.5, cupR * 1.85);
        addCyl(0.08, 0.32, 3.6, 8, 0, cupTopY + 4.4, 0, mats.agedBrass);
        pushPalacePrismCaster(unitCylOccluder, 0, cupTopY + 4.4, 0, 0.48, 3.6, 0.48);
        const orbGeo = regTmp(new THREE.SphereGeometry(0.56, 10, 8));
        const orbMesh = new THREE.Mesh(orbGeo, mats.agedBrass);
        orbMesh.position.set(toLX(0), cupTopY + 3.2, toLZ(0));
        bakeGroup.add(orbMesh);
        pushLightAnchor(lightAnchors, cx, cz, 0, toLX(0), cupBaseY + 2.4, toLZ(0), 0xffe2a3, 24, 52, 1.6, 0, false);
      }
    }

    // =========================================================================
    // 6. LOWER CONSERVATORY GLASS SKYLIGHT ROOF (y = 20.0..21.6m covering the 4 corner halls)
    // =========================================================================
    {
      const step = 6.0;
      const startX = qX < 0 ? -PALACE_HALF : 0.0;
      const endX = qX < 0 ? 0.0 : PALACE_HALF;
      const startZ = qZ < 0 ? -PALACE_HALF : 0.0;
      const endZ = qZ < 0 ? 0.0 : PALACE_HALF;

      for (let gx = startX; gx < endX - 0.1; gx += step) {
        for (let gz = startZ; gz < endZ - 0.1; gz += step) {
          const mx = gx + step * 0.5;
          const mz = gz + step * 0.5;
          if (Math.hypot(mx, mz) < DOME_RADIUS - 0.8) continue;
          if (Math.abs(mx) >= WING_BASE_MEET_X - 0.2 && Math.abs(mz) < WING_HALF_Z - 0.2) continue;
          if (Math.abs(mx) < NAVE_HALF_X - 0.2) continue;
          if (!isInsidePalaceFootprint(mx, mz, 0.5)) continue;

          const distToChamfer = PALACE_CHAMFER_SUM - (Math.abs(mx) + Math.abs(mz));
          const cellW = distToChamfer < 4.2 ? step * 0.72 : step;
          const cellD = distToChamfer < 4.2 ? step * 0.72 : step;

          const ridgeH = 0.85;
          const halfSlope = Math.hypot(cellD * 0.5, ridgeH);
          const slopeAng = Math.atan2(ridgeH, cellD * 0.5);
          for (const sgn of [-1, 1] as const) {
            addGlassPanel(
              cellW,
              halfSlope,
              mx,
              WALL_EAVE_Y + ridgeH * 0.5,
              mz + sgn * (cellD * 0.25),
              -Math.PI * 0.5 + sgn * slopeAng,
              0,
              0
            );
          }
          // Non-overlapping skylight ridge beam & staggered-height perimeter mullions!
          addBox(cellW - 0.04, 0.18, 0.18, mx, WALL_EAVE_Y + ridgeH + 0.04, mz, whiteIronMat);
          addBox(0.20, 0.26, cellD - 0.04, mx - cellW * 0.5, WALL_EAVE_Y + 0.04, mz, whiteIronMat);
          addBox(cellW - 0.04, 0.22, 0.20, mx, WALL_EAVE_Y + 0.04, mz - cellD * 0.5, whiteIronMat);
          pushPalaceBoxCaster(0.20, 0.26, cellD - 0.04, mx - cellW * 0.5, WALL_EAVE_Y + 0.04, mz);
          pushPalaceBoxCaster(cellW - 0.04, 0.22, 0.20, mx, WALL_EAVE_Y + 0.04, mz - cellD * 0.5);
        }
      }
    }

    // =========================================================================
    // 7. INTERIOR FOUNTAINS, KOI & LOTUS REFLECTING POOLS, AND RAISED BOTANICAL BEDS
    // =========================================================================
    const trunkMats: THREE.Matrix4[] = [];
    const banyanTrunkMats: THREE.Matrix4[] = [];
    const palmFrondDeepMats: THREE.Matrix4[] = [];
    const palmFrondBrightMats: THREE.Matrix4[] = [];
    const canopyEmeraldMats: THREE.Matrix4[] = [];
    const canopyJadeMats: THREE.Matrix4[] = [];
    const canopyLimeMats: THREE.Matrix4[] = [];
    const fernMats: THREE.Matrix4[] = [];
    const hibiscusMats: THREE.Matrix4[] = [];
    const orchidMats: THREE.Matrix4[] = [];
    const birdOfParadiseMats: THREE.Matrix4[] = [];
    const agapanthusMats: THREE.Matrix4[] = [];
    const lotusMats: THREE.Matrix4[] = [];
    const lilyPadMats: THREE.Matrix4[] = [];

    // Helper: ornate sculpted multi-tier Victorian conservatory fountain, lotus pool & animated water cascades
    const addConservatoryFountain = (fx: number, fz: number, radius: number, hasSpray: boolean) => {
      const isWing = radius >= 4.4;
      const rBowl1 = isWing ? 2.15 : 1.78;
      const rBowl2 = isWing ? 1.24 : 1.02;
      const yCrown = isWing ? 4.18 : 3.92;

      const addGeo = (
        geo: THREE.BufferGeometry,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx = 0,
        ry = 0,
        rz = 0,
        sx = 1,
        sy = 1,
        sz = 1
      ) => {
        regTmp(geo);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(toLX(px), py, toLZ(pz));
        m.rotation.set(rx, ry, rz);
        m.scale.set(sx, sy, sz);
        bakeGroup.add(m);
      };

      // 1. Stepped stone promenade plinth (bottom at FLOOR_Y + 0.01 -> zero coplanar with conservatory floor)
      addCyl(radius + 0.58, radius + 0.68, 0.15, 32, fx, FLOOR_Y + 0.085, fz, paverStoneMat);

      // 2. True hollow sculpted limestone basin wall & recessed pool bed (water genuinely sits inside the rim!)
      const basinPts = [
        new THREE.Vector2(radius + 0.02, 0.16),
        new THREE.Vector2(radius + 0.48, 0.16),
        new THREE.Vector2(radius + 0.40, 0.30),
        new THREE.Vector2(radius + 0.42, 0.54),
        new THREE.Vector2(radius + 0.56, 0.62),
        new THREE.Vector2(radius + 0.56, 0.72),
        new THREE.Vector2(radius - 0.03, 0.72),
        new THREE.Vector2(radius - 0.03, 0.64),
        new THREE.Vector2(radius + 0.02, 0.58),
        new THREE.Vector2(radius + 0.02, 0.22),
        new THREE.Vector2(0.0, 0.22),
      ];
      addGeo(new THREE.LatheGeometry(basinPts, 32), fx, FLOOR_Y, fz, ivoryStoneMat);

      // Molded white-iron torus coping crown & gilded brass inner waterline bead
      const copingGeo = new THREE.TorusGeometry(radius + 0.27, 0.11, 10, 36);
      copingGeo.rotateX(Math.PI / 2);
      addGeo(copingGeo, fx, FLOOR_Y + 0.74, fz, whiteIronMat, 0, 0, 0, 1, 0.54, 1);
      const innerBeadGeo = new THREE.TorusGeometry(radius - 0.02, 0.028, 8, 32);
      innerBeadGeo.rotateX(Math.PI / 2);
      addGeo(innerBeadGeo, fx, FLOOR_Y + 0.66, fz, mats.agedBrass);

      // Submerged dark slate pool floor & main shimmering animated water surface (CircleGeometry -> radial UV ripples!)
      const poolBedGeo = new THREE.CircleGeometry(radius + 0.01, 32);
      poolBedGeo.rotateX(-Math.PI / 2);
      addGeo(poolBedGeo, fx, FLOOR_Y + 0.24, fz, mats.sootConcrete);

      const mainWaterGeo = new THREE.CircleGeometry(radius - 0.01, 36);
      mainWaterGeo.rotateX(-Math.PI / 2);
      addGeo(mainWaterGeo, fx, FLOOR_Y + 0.58, fz, mats.fountainWater);

      // 3. Eight sculpted perimeter rim pier buttresses, verdigris lotus urns, brass finials & inward spout nozzles
      const urnPts = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.16, 0.0),
        new THREE.Vector2(0.09, 0.10),
        new THREE.Vector2(0.08, 0.20),
        new THREE.Vector2(0.22, 0.36),
        new THREE.Vector2(0.23, 0.48),
        new THREE.Vector2(0.14, 0.56),
        new THREE.Vector2(0.20, 0.63),
        new THREE.Vector2(0.13, 0.63),
      ];
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const sinA = Math.sin(ang);
        const cosA = Math.cos(ang);
        const pr = radius + 0.27;
        const px = fx + sinA * pr;
        const pz = fz + cosA * pr;

        // Carved stone pier straddling basin rim + white-iron cap
        addBox(0.52, 0.60, 0.52, px, FLOOR_Y + 0.46, pz, ivoryStoneMat, 0, ang, 0);
        addBox(0.60, 0.09, 0.60, px, FLOOR_Y + 0.80, pz, whiteIronMat, 0, ang, 0);

        if (i % 2 === 0) {
          // Even piers: sculpted verdigris-copper Victorian lotus amphora urns
          addGeo(new THREE.LatheGeometry(urnPts, 12), px, FLOOR_Y + 0.84, pz, mats.verdigrisCopper);
        } else {
          // Odd piers: white-iron collar plinth & gilded brass ball finials
          addCyl(0.12, 0.18, 0.12, 10, px, FLOOR_Y + 0.90, pz, whiteIronMat);
          addGeo(new THREE.SphereGeometry(0.16, 12, 10), px, FLOOR_Y + 1.08, pz, mats.agedBrass);
        }

        // Inward-facing aged-brass floral spout rosette & angled jet nozzle at r = radius - 0.12, y = 0.68
        const rxS = fx + sinA * (radius - 0.03);
        const rzS = fz + cosA * (radius - 0.03);
        addGeo(
          new THREE.CylinderGeometry(0.14, 0.14, 0.06, 10),
          rxS,
          FLOOR_Y + 0.68,
          rzS,
          mats.agedBrass,
          Math.PI / 2,
          ang,
          0
        );
        const nozGeo = new THREE.CylinderGeometry(0.042, 0.068, 0.24, 8);
        nozGeo.rotateX(Math.PI / 2);
        addGeo(
          nozGeo,
          fx + sinA * (radius - 0.12),
          FLOOR_Y + 0.69,
          fz + cosA * (radius - 0.12),
          mats.agedBrass,
          -0.32,
          ang,
          0
        );
      }

      // 4. Submerged octagonal plinth & fluted Victorian white-iron pedestal with scroll brackets & brass medallions
      addCyl(0.96, 1.18, 0.54, 8, fx, FLOOR_Y + 0.49, fz, ivoryStoneMat);
      addCyl(0.84, 0.98, 0.14, 12, fx, FLOOR_Y + 0.83, fz, whiteIronMat);
      const pedPts = [
        new THREE.Vector2(0.0, 0.88),
        new THREE.Vector2(0.76, 0.88),
        new THREE.Vector2(0.66, 1.02),
        new THREE.Vector2(0.50, 1.24),
        new THREE.Vector2(0.46, 1.56),
        new THREE.Vector2(0.58, 1.72),
        new THREE.Vector2(0.74, 1.88),
        new THREE.Vector2(0.0, 1.88),
      ];
      addGeo(new THREE.LatheGeometry(pedPts, 18), fx, FLOOR_Y, fz, whiteIronMat);
      const pedRingBot = new THREE.TorusGeometry(0.64, 0.045, 8, 20);
      pedRingBot.rotateX(Math.PI / 2);
      addGeo(pedRingBot, fx, FLOOR_Y + 1.02, fz, mats.agedBrass);
      const pedRingTop = new THREE.TorusGeometry(0.58, 0.042, 8, 20);
      pedRingTop.rotateX(Math.PI / 2);
      addGeo(pedRingTop, fx, FLOOR_Y + 1.72, fz, mats.agedBrass);

      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const bx = fx + Math.sin(a) * 0.66;
        const bz = fz + Math.cos(a) * 0.66;
        // Radial scroll-rib support struts under lower bowl
        addBox(0.14, 0.86, 0.28, bx, FLOOR_Y + 1.48, bz, whiteIronMat, 0.36, a, 0);
        // Aged-brass botanical medallion on intermediate faces
        const ma = a + Math.PI / 4;
        addGeo(
          new THREE.CylinderGeometry(0.14, 0.14, 0.06, 10),
          fx + Math.sin(ma) * 0.50,
          FLOOR_Y + 1.40,
          fz + Math.cos(ma) * 0.50,
          mats.agedBrass,
          Math.PI / 2,
          ma,
          0
        );
      }

      // 5. Lower sculpted Victorian tazza bowl with recessed animated water disc & 12 brass spillover lips
      const lowerBowlPts = [
        new THREE.Vector2(0.0, 1.76),
        new THREE.Vector2(0.62, 1.76),
        new THREE.Vector2(rBowl1 * 0.56, 1.84),
        new THREE.Vector2(rBowl1 * 0.84, 1.98),
        new THREE.Vector2(rBowl1, 2.16),
        new THREE.Vector2(rBowl1 + 0.04, 2.23),
        new THREE.Vector2(rBowl1 - 0.08, 2.24),
        new THREE.Vector2(rBowl1 - 0.12, 2.12),
        new THREE.Vector2(rBowl1 * 0.55, 2.00),
        new THREE.Vector2(0.0, 1.98),
      ];
      addGeo(new THREE.LatheGeometry(lowerBowlPts, 28), fx, FLOOR_Y, fz, whiteIronMat);
      const lowerLipTorus = new THREE.TorusGeometry(rBowl1, 0.062, 8, 28);
      lowerLipTorus.rotateX(Math.PI / 2);
      addGeo(lowerLipTorus, fx, FLOOR_Y + 2.22, fz, whiteIronMat);
      const lowerBrassBead = new THREE.TorusGeometry(rBowl1 - 0.05, 0.025, 8, 28);
      lowerBrassBead.rotateX(Math.PI / 2);
      addGeo(lowerBrassBead, fx, FLOOR_Y + 2.25, fz, mats.agedBrass);

      const lowerWaterGeo = new THREE.CircleGeometry(rBowl1 - 0.08, 28);
      lowerWaterGeo.rotateX(-Math.PI / 2);
      addGeo(lowerWaterGeo, fx, FLOOR_Y + 2.16, fz, mats.fountainWater);

      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + 0.09;
        addBox(
          0.09,
          0.05,
          0.18,
          fx + Math.sin(a) * (rBowl1 + 0.02),
          FLOOR_Y + 2.21,
          fz + Math.cos(a) * (rBowl1 + 0.02),
          mats.agedBrass,
          0.14,
          a,
          0
        );
      }

      // 6. Mid fluted stem, brass astragal rings & 4 leaf support brackets
      const stemPts = [
        new THREE.Vector2(0.0, 2.02),
        new THREE.Vector2(0.46, 2.02),
        new THREE.Vector2(0.38, 2.26),
        new THREE.Vector2(0.30, 2.60),
        new THREE.Vector2(0.34, 2.94),
        new THREE.Vector2(0.48, 3.12),
        new THREE.Vector2(0.0, 3.12),
      ];
      addGeo(new THREE.LatheGeometry(stemPts, 16), fx, FLOOR_Y, fz, whiteIronMat);
      const stemRingA = new THREE.TorusGeometry(0.37, 0.036, 8, 18);
      stemRingA.rotateX(Math.PI / 2);
      addGeo(stemRingA, fx, FLOOR_Y + 2.38, fz, mats.agedBrass);
      const stemRingB = new THREE.TorusGeometry(0.35, 0.034, 8, 18);
      stemRingB.rotateX(Math.PI / 2);
      addGeo(stemRingB, fx, FLOOR_Y + 2.94, fz, mats.agedBrass);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        addBox(
          0.09,
          0.56,
          0.18,
          fx + Math.sin(a) * 0.44,
          FLOOR_Y + 2.86,
          fz + Math.cos(a) * 0.44,
          whiteIronMat,
          0.38,
          a,
          0
        );
      }

      // 7. Upper sculpted tazza bowl with animated water disc & 8 brass spillover lips
      const upperBowlPts = [
        new THREE.Vector2(0.0, 3.04),
        new THREE.Vector2(0.40, 3.04),
        new THREE.Vector2(rBowl2 * 0.62, 3.12),
        new THREE.Vector2(rBowl2 * 0.88, 3.26),
        new THREE.Vector2(rBowl2, 3.41),
        new THREE.Vector2(rBowl2 + 0.03, 3.46),
        new THREE.Vector2(rBowl2 - 0.07, 3.46),
        new THREE.Vector2(rBowl2 - 0.10, 3.36),
        new THREE.Vector2(rBowl2 * 0.52, 3.26),
        new THREE.Vector2(0.0, 3.24),
      ];
      addGeo(new THREE.LatheGeometry(upperBowlPts, 24), fx, FLOOR_Y, fz, whiteIronMat);
      const upperLipTorus = new THREE.TorusGeometry(rBowl2, 0.048, 8, 24);
      upperLipTorus.rotateX(Math.PI / 2);
      addGeo(upperLipTorus, fx, FLOOR_Y + 3.44, fz, whiteIronMat);
      const upperBrassBead = new THREE.TorusGeometry(rBowl2 - 0.04, 0.02, 8, 24);
      upperBrassBead.rotateX(Math.PI / 2);
      addGeo(upperBrassBead, fx, FLOOR_Y + 3.47, fz, mats.agedBrass);

      const upperWaterGeo = new THREE.CircleGeometry(rBowl2 - 0.07, 24);
      upperWaterGeo.rotateX(-Math.PI / 2);
      addGeo(upperWaterGeo, fx, FLOOR_Y + 3.40, fz, mats.fountainWater);

      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.18;
        addBox(
          0.07,
          0.04,
          0.14,
          fx + Math.sin(a) * (rBowl2 + 0.01),
          FLOOR_Y + 3.43,
          fz + Math.cos(a) * (rBowl2 + 0.01),
          mats.agedBrass,
          0.14,
          a,
          0
        );
      }

      // 8. Victorian acanthus crown finial & multi-nozzle aged-brass jet spire
      const crownBaseY = 3.32;
      const crownH = yCrown - crownBaseY;
      const finialPts = [
        new THREE.Vector2(0.0, crownBaseY),
        new THREE.Vector2(0.28, crownBaseY),
        new THREE.Vector2(0.20, crownBaseY + crownH * 0.25),
        new THREE.Vector2(0.26, crownBaseY + crownH * 0.48),
        new THREE.Vector2(0.14, crownBaseY + crownH * 0.72),
        new THREE.Vector2(0.18, crownBaseY + crownH * 0.84),
        new THREE.Vector2(0.07, yCrown),
        new THREE.Vector2(0.0, yCrown),
      ];
      addGeo(new THREE.LatheGeometry(finialPts, 14), fx, FLOOR_Y, fz, mats.verdigrisCopper);
      addCyl(0.06, 0.13, 0.22, 10, fx, FLOOR_Y + yCrown - 0.08, fz, mats.agedBrass);
      const collarRing = new THREE.TorusGeometry(0.19, 0.028, 8, 16);
      collarRing.rotateX(Math.PI / 2);
      addGeo(collarRing, fx, FLOOR_Y + yCrown - 0.24, fz, mats.agedBrass);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        addCyl(
          0.022,
          0.032,
          0.14,
          6,
          fx + Math.sin(a) * 0.20,
          FLOOR_Y + yCrown - 0.24,
          fz + Math.cos(a) * 0.20,
          mats.agedBrass,
          0.52,
          a,
          0
        );
      }

      // 9. Floating V-notched emerald lily pads & multi-petal pink lotus blossoms on the visible reflecting pool!
      const lilyCount = isWing ? 13 : 10;
      const rPadMin = rBowl1 + 0.68;
      const rPadMax = radius - 0.68;
      for (let i = 0; i < lilyCount; i++) {
        const a = (i / lilyCount) * Math.PI * 2 + rng() * 0.32;
        const r = rPadMin + rng() * Math.max(0.35, rPadMax - rPadMin);
        const lpx = toLX(fx + Math.cos(a) * r);
        const lpz = toLZ(fz + Math.sin(a) * r);
        const sc = 0.62 + rng() * 0.52;
        pushMatrix(lilyPadMats, lpx, FLOOR_Y + 0.605, lpz, sc, 1, sc, 0, rng() * Math.PI * 2, 0);
        if (i % 2 === 0) {
          const rotL = rng() * Math.PI;
          pushMatrix(lotusMats, lpx, FLOOR_Y + 0.655, lpz, 0.44, 0.30, 0.44, 0, rotL, 0);
          pushMatrix(lotusMats, lpx, FLOOR_Y + 0.695, lpz, 0.26, 0.28, 0.26, 0, rotL + 0.78, 0);
        }
      }

      // 10. Calibrated multi-tier water spray particles + animated parabolic waterfall veils & splash ripples!
      if (hasSpray) {
        const spray = fountainParticles.createFountainPoints(
          isWing ? 'botanical_wing' : 'botanical_pond'
        );
        spray.position.set(toLX(fx), FLOOR_Y, toLZ(fz));
        const waterFx = fountainParticles.createBotanicalWaterEffects(isWing ? 'wing' : 'pond');
        waterFx.position.set(toLX(fx), FLOOR_Y, toLZ(fz));
        surfaceGroup.add(spray, waterFx);
      }

      // 11. Fountain basin, tiered bowls & finial shadow casters
      pushPalacePrismCaster(
        unitCylOccluder,
        fx,
        FLOOR_Y + 0.36,
        fz,
        (radius + 0.52) * 2,
        0.72,
        (radius + 0.52) * 2
      );
      pushPalacePrismCaster(unitCylOccluder, fx, FLOOR_Y + 2.02, fz, rBowl1 * 2, 0.48, rBowl1 * 2);
      pushPalacePrismCaster(unitCylOccluder, fx, FLOOR_Y + 3.25, fz, rBowl2 * 2, 0.42, rBowl2 * 2);
      pushPalacePrismCaster(
        unitCylOccluder,
        fx,
        FLOOR_Y + (yCrown + 0.4) * 0.5,
        fz,
        1.1,
        yCrown - 0.4,
        1.1
      );

      addPalaceCollider(fx, fz, radius + 0.42, radius + 0.42, 2.2);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        toLX(fx),
        FLOOR_Y + yCrown + 0.65,
        toLZ(fz),
        0xffe4aa,
        14,
        24,
        1.35,
        fx * 0.1,
        false
      );
    };

    // Grand tiered fountains centered in the West & East Arched Wings (owned exclusively by qZ === -1!)
    if (qZ === -1) {
      addConservatoryFountain(qX * 36.0, 0.0, 4.8, true);
    }
    // Tranquil Lotus & Water-Lily Reflecting Ponds in NW (-26, -26) & SE (+26, +26) corners (clear of monorail & subway!)
    if (qX * qZ > 0) {
      addConservatoryFountain(qX * 26.0, qZ * 26.0, 3.8, true);
    }

    // Raised curved/rectangular stone-edged tropical garden planting beds inside this quadrant
    interface BedSpec {
      px: number;
      pz: number;
      w: number;
      d: number;
    }
    const beds: BedSpec[] = [];
    // Quadrant-specific beds strictly clear of streetcar boulevard (|px| > 7.4), walkways, fountains, & SW subway stairwell!
    if (qX === -1 && qZ === -1) {
      // NW Quadrant
      beds.push(
        { px: -17.5, pz: -12.5, w: 13.5, d: 11.5 }, // NW Dome Jungle Grove
        { px: -42.5, pz: -12.5, w: 14.5, d: 10.5 }, // West Wing North Tropical Bed
        { px: -17.5, pz: -38.5, w: 14.5, d: 17.5 }, // North-West Rainforest Hall
        { px: -39.5, pz: -33.5, w: 13.5, d: 12.5 } // Far NW Orchid & Fern Garden
      );
    } else if (qX === 1 && qZ === -1) {
      // NE Quadrant (monorail passes through px + pz = 0 -> lush low palms & orchids right underneath!)
      beds.push(
        { px: 17.5, pz: -12.5, w: 13.5, d: 11.5 }, // NE Dome Jungle Grove
        { px: 42.5, pz: -12.5, w: 14.5, d: 10.5 }, // East Wing North Tropical Bed
        { px: 17.5, pz: -38.5, w: 14.5, d: 17.5 }, // North-East Palm Hall
        { px: 34.5, pz: -34.5, w: 14.5, d: 14.5 } // NE Monorail Under-Canopy Orchid & Fern Bed
      );
    } else if (qX === -1 && qZ === 1) {
      // SW Quadrant (contains "Botanical Gardens" Subway Station at px ∈ [-22.8,-18.4], pz ∈ [12.6,23.6]!)
      beds.push(
        { px: -12.5, pz: 15.5, w: 6.5, d: 14.0 }, // East of Subway Stairs (flanking streetcar nave!)
        { px: -38.5, pz: 12.5, w: 19.5, d: 10.5 }, // West Wing South Tropical Bed (west of subway!)
        { px: -17.5, pz: 38.5, w: 14.5, d: 16.5 }, // South-West Tropical Grove (south of subway!)
        { px: -36.5, pz: 33.5, w: 15.0, d: 14.5 } // SW Monorail Under-Canopy Tropical Bed
      );
    } else {
      // SE Quadrant
      beds.push(
        { px: 17.5, pz: 12.5, w: 13.5, d: 11.5 }, // SE Dome Jungle Grove
        { px: 42.5, pz: 12.5, w: 14.5, d: 10.5 }, // East Wing South Tropical Bed
        { px: 17.5, pz: 38.5, w: 14.5, d: 17.5 }, // South-East Rainforest Hall
        { px: 39.5, pz: 33.5, w: 13.5, d: 12.5 } // Far SE Orchid & Hibiscus Garden
      );
    }

    // Also add lush formal outdoor botanical flowerbeds along the exterior promenade (outside palace walls!)
    const outerBeds: BedSpec[] = [
      { px: qX * 30.0, pz: qZ * 59.2, w: 18.0, d: 4.2 },
      { px: qX * 59.2, pz: qZ * 24.0, w: 4.2, d: 24.0 },
    ];

    const isClearOfSubwayAndWalks = (px: number, pz: number, pad = 0.8): boolean => {
      if (Math.abs(px) < NAVE_HALF_X + 0.8 + pad) return false;
      // Clear of SW inside subway stairwell & entry landing
      if (px > -24.4 - pad && px < -16.8 + pad && pz > 9.6 - pad && pz < 25.0 + pad) return false;
      // Clear of (2,-3) outer north subway entry
      if (px > -28.6 - pad && px < -15.2 + pad && pz > -60.8 - pad && pz < -54.2 + pad) return false;
      // Clear of wing fountains at (±36, 0)
      if (Math.hypot(Math.abs(px) - 36.0, pz) < 5.8 + pad) return false;
      // Clear of corner lotus pools at (-26,-26) and (+26,+26)
      if (qX * qZ > 0 && Math.hypot(px - qX * 26.0, pz - qZ * 26.0) < 4.7 + pad) return false;
      return true;
    };

    // Helper: builds a towering lush tropical Palm Tree (ringed curved trunk + 12 arching fronds + shadows!)
    const placePalmTree = (px: number, pz: number, baseY: number, height: number) => {
      const segs = 4;
      const leanAngle = rng() * Math.PI * 2;
      const leanAmt = 0.45 + rng() * 0.85;
      let curX = px;
      let curZ = pz;
      let curY = baseY;
      const segH = height / segs;
      for (let s = 0; s < segs; s++) {
        const t = (s + 0.5) / segs;
        const stepLean = leanAmt * (t * 0.42);
        const nextX = curX + Math.cos(leanAngle) * stepLean;
        const nextZ = curZ + Math.sin(leanAngle) * stepLean;
        const radScale = 1.0 - t * 0.42;
        const tilt = Math.atan2(stepLean, segH);
        const midX = (curX + nextX) * 0.5;
        const midY = curY + segH * 0.5;
        const midZ = (curZ + nextZ) * 0.5;
        const rx = Math.sin(leanAngle) * tilt;
        const rz = -Math.cos(leanAngle) * tilt;
        pushMatrix(
          trunkMats,
          toLX(midX),
          midY,
          toLZ(midZ),
          radScale,
          segH * 1.06,
          radScale,
          rx,
          0,
          rz
        );
        // Cast crisp curved trunk shadows on alternating pairs (covers full trunk height smoothly!)
        if (s % 2 === 0) {
          pushPalacePrismCaster(
            trunkOccluder,
            midX,
            curY + segH,
            midZ,
            radScale * 0.95,
            segH * 2.05,
            radScale * 0.95,
            rx,
            0,
            rz
          );
        }
        curX = nextX;
        curZ = nextZ;
        curY += segH;
      }

      // Crown of 12 radiating two-tier feathery palm fronds (YXZ order -> symmetrical radial pitch!)
      const frondCount = 12;
      const crownScale = 0.85 + Math.min(0.65, height * 0.04);
      for (let f = 0; f < frondCount; f++) {
        const tier = f % 2;
        const yaw = (f / frondCount) * Math.PI * 2 + rng() * 0.25;
        const pitch = tier === 0 ? -0.28 - rng() * 0.18 : 0.14 + rng() * 0.22;
        const arr = tier === 0 ? palmFrondBrightMats : palmFrondDeepMats;
        pushMatrix(
          arr,
          toLX(curX),
          curY - 0.12,
          toLZ(curZ),
          crownScale * (0.9 + rng() * 0.25),
          crownScale,
          crownScale * (0.92 + rng() * 0.28),
          pitch,
          yaw,
          (rng() - 0.5) * 0.15,
          'YXZ'
        );
      }

      // Radiating starburst palm-frond shadow crown (4 crossed arched frond blades!)
      const frondSpan = 5.4 * crownScale;
      const frondW = 0.85 * crownScale;
      for (let b = 0; b < 4; b++) {
        const bYaw = (b / 4) * Math.PI + leanAngle * 0.5;
        pushPalaceBoxCaster(frondW, 0.22, frondSpan, curX, curY + 0.18, curZ, 0, bYaw, 0);
      }
    };

    // Helper: builds a dense multi-canopy tropical Rainforest Banyan / Fig Tree with lush canopy shadows
    const placeTropicalTree = (px: number, pz: number, baseY: number, height: number) => {
      const trunkH = height * 0.56;
      const trunkRad = 0.72 + (height / 14.0) * 0.55;
      pushMatrix(
        banyanTrunkMats,
        toLX(px),
        baseY + trunkH * 0.5,
        toLZ(pz),
        trunkRad,
        trunkH,
        trunkRad,
        (rng() - 0.5) * 0.08,
        rng() * Math.PI * 2,
        (rng() - 0.5) * 0.08
      );
      pushPalacePrismCaster(trunkOccluder, px, baseY + trunkH * 0.5, pz, trunkRad, trunkH, trunkRad);

      // 5–7 dense overlapping multi-tone emerald/jade/lime foliage crowns
      const crownR = 1.9 + height * 0.16;
      const topY = baseY + trunkH + crownR * 0.45;
      const clusters = 6;
      for (let c = 0; c < clusters; c++) {
        const a = (c / clusters) * Math.PI * 2 + rng() * 0.5;
        const offR = c === 0 ? 0 : crownR * (0.45 + rng() * 0.35);
        const cyOff = c === 0 ? crownR * 0.42 : (rng() - 0.25) * crownR * 0.55;
        const sc = (c === 0 ? 1.15 : 0.72 + rng() * 0.35) * crownR * 0.62;
        const cpx = px + Math.cos(a) * offR;
        const cpy = topY + cyOff;
        const cpz = pz + Math.sin(a) * offR;
        const target =
          c % 3 === 0 ? canopyEmeraldMats : c % 3 === 1 ? canopyJadeMats : canopyLimeMats;
        pushMatrix(
          target,
          toLX(cpx),
          cpy,
          toLZ(cpz),
          sc * 1.12,
          sc * 0.86,
          sc * 1.08,
          rng() * 0.5,
          rng() * Math.PI * 2,
          rng() * 0.5
        );
        // Cast lobed tree canopy shadow for central crown + 2 outer lobes
        if (c === 0 || c === 2 || c === 4) {
          pushPalacePrismCaster(canopyOccluder, cpx, cpy, cpz, sc * 1.18, sc * 1.35, sc * 1.18);
        }
      }
    };

    // Helper: lush dense fern & broad-leaf tropical rosette cluster (YXZ radial pitch + shadow!)
    const placeFernCluster = (px: number, pz: number, baseY: number, scale: number) => {
      const leaves = 6;
      for (let i = 0; i < leaves; i++) {
        const yaw = (i / leaves) * Math.PI * 2 + rng() * 0.35;
        const pitch = 0.08 + rng() * 0.25;
        pushMatrix(
          fernMats,
          toLX(px),
          baseY + 0.08,
          toLZ(pz),
          scale * (0.85 + rng() * 0.35),
          scale * (0.85 + rng() * 0.3),
          scale * (0.9 + rng() * 0.35),
          pitch,
          yaw,
          0,
          'YXZ'
        );
      }
      if (scale >= 0.78) {
        pushPalacePrismCaster(
          fernOccluder,
          px,
          baseY + 0.55 * scale,
          pz,
          scale * 1.45,
          scale * 1.35,
          scale * 1.45
        );
      }
    };

    // Helper: vibrant tropical flower bush (hibiscus, orchid, bird-of-paradise, or agapanthus)
    const placeFlowerPatch = (
      px: number,
      pz: number,
      baseY: number,
      paletteIdx: number,
      castBushShadow = false
    ) => {
      const flowerPools = [hibiscusMats, orchidMats, birdOfParadiseMats, agapanthusMats];
      const pool = flowerPools[paletteIdx % flowerPools.length];
      // Green foliage cushion beneath blooms
      const bushRad = 0.72 + rng() * 0.35;
      const bushH = 0.44 + rng() * 0.2;
      pushMatrix(
        canopyJadeMats,
        toLX(px),
        baseY + 0.32,
        toLZ(pz),
        bushRad,
        bushH,
        bushRad,
        0,
        rng() * Math.PI * 2,
        0
      );
      if (castBushShadow) {
        pushPalacePrismCaster(canopyOccluder, px, baseY + 0.38, pz, bushRad * 0.92, bushH * 1.35, bushRad * 0.92);
      }
      // 3–4 colorful blossom clusters crowning the bush
      for (let b = 0; b < 4; b++) {
        const ba = (b / 4) * Math.PI * 2 + rng() * 0.6;
        const br = 0.22 + rng() * 0.38;
        const bs = 0.52 + rng() * 0.36;
        pushMatrix(
          pool,
          toLX(px + Math.cos(ba) * br),
          baseY + 0.58 + rng() * 0.32,
          toLZ(pz + Math.sin(ba) * br),
          bs,
          bs * 0.85,
          bs,
          rng() * 0.8,
          rng() * Math.PI * 2,
          0
        );
      }
    };

    // Populate every interior Crystal Palace botanical bed with DENSE multi-layered tropical jungle!
    for (let bi = 0; bi < beds.length; bi++) {
      const bed = beds[bi];
      const bedH = 0.42;
      const bedTopY = FLOOR_Y + bedH;
      // Crisp white-stone border curb + rich dark soil mound (grounded cleanly to FLOOR_Y!)
      addBox(bed.w + 0.56, bedH, bed.d + 0.56, bed.px, FLOOR_Y + bedH * 0.5, bed.pz, ivoryStoneMat);
      pushPalaceBoxCaster(bed.w + 0.56, bedH, bed.d + 0.56, bed.px, FLOOR_Y + bedH * 0.5, bed.pz);
      addBox(bed.w, 0.08, bed.d, bed.px, bedTopY + 0.02, bed.pz, darkSoilMat);
      addBox(bed.w - 0.5, 0.05, bed.d - 0.5, bed.px, bedTopY + 0.07, bed.pz, mossTurfMat);

      // Determine max safe tree height at any point inside this bed (respects roof & monorail!)
      const getMaxTreeHeight = (tx: number, tz: number): number => {
        if (isInMonorailClearance(tx, tz, 1.8)) {
          // Under the monorail viaduct (bottom at 10.75m): lush lower palms & tropical shrubs up to 6.8m!
          return 6.8;
        }
        if (Math.hypot(tx, tz) < DOME_RADIUS - 3.5) {
          // Under the soaring 49.5m Central Glass Dome: monumental giant royal palms up to 17.5m!
          return 17.5;
        }
        if (Math.abs(tx) > WING_BASE_MEET_X && Math.abs(tz) < WING_HALF_Z - 3.5) {
          // Under the 37.5m Arched Barrel-Vault Wings: tall palms & banyans up to 15.5m!
          return 15.5;
        }
        // Under the 20m outer conservatory skylight hall: lush trees up to 12.5m!
        return 12.5;
      };

      // Dense grid of trees, palms, ferns & vibrant exotic flowers filling the entire bed!
      const stepX = 3.8;
      const stepZ = 3.8;
      const halfW = bed.w * 0.5 - 1.1;
      const halfD = bed.d * 0.5 - 1.1;
      for (let ox = -halfW; ox <= halfW + 0.1; ox += stepX) {
        for (let oz = -halfD; oz <= halfD + 0.1; oz += stepZ) {
          const tx = bed.px + ox + (rng() - 0.5) * 1.4;
          const tz = bed.pz + oz + (rng() - 0.5) * 1.4;
          if (!isInsidePalaceFootprint(tx, tz, 2.2)) continue;
          if (!isClearOfSubwayAndWalks(tx, tz, 0.4)) continue;

          const maxH = getMaxTreeHeight(tx, tz);
          const roll = rng();
          if (roll < 0.34) {
            // Towering or medium tropical palm tree
            const h = Math.min(maxH, 5.4 + rng() * 10.2);
            placePalmTree(tx, tz, bedTopY + 0.06, h);
          } else if (roll < 0.62) {
            // Lush broad-canopy rainforest banyan/fig tree
            const h = Math.min(maxH, 4.6 + rng() * 7.8);
            placeTropicalTree(tx, tz, bedTopY + 0.06, h);
          } else {
            // Giant tropical banana/fern thicket
            placeFernCluster(tx, tz, bedTopY + 0.08, 1.05 + rng() * 0.65);
          }
        }
      }

      // Lush dense fern & vibrant tropical flower border framing every bed!
      const perimStep = 2.15;
      let patchIdx = 0;
      for (let ox = -bed.w * 0.5 + 0.8; ox <= bed.w * 0.5 - 0.7; ox += perimStep) {
        for (const szSide of [-1, 1] as const) {
          const fx = bed.px + ox + (rng() - 0.5) * 0.5;
          const fz = bed.pz + szSide * (bed.d * 0.5 - 0.75);
          if (!isInsidePalaceFootprint(fx, fz, 1.6)) continue;
          if (!isClearOfSubwayAndWalks(fx, fz, 0.2)) continue;
          placeFernCluster(fx, fz, bedTopY + 0.08, 0.65 + rng() * 0.35);
          placeFlowerPatch(
            fx + (rng() - 0.5) * 0.4,
            fz,
            bedTopY + 0.06,
            bi + Math.floor(rng() * 4),
            patchIdx++ % 3 === 0
          );
        }
      }
      for (let oz = -bed.d * 0.5 + 1.6; oz <= bed.d * 0.5 - 1.5; oz += perimStep) {
        for (const sxSide of [-1, 1] as const) {
          const fx = bed.px + sxSide * (bed.w * 0.5 - 0.75);
          const fz = bed.pz + oz + (rng() - 0.5) * 0.5;
          if (!isInsidePalaceFootprint(fx, fz, 1.6)) continue;
          if (!isClearOfSubwayAndWalks(fx, fz, 0.2)) continue;
          placeFlowerPatch(
            fx,
            fz,
            bedTopY + 0.06,
            bi + 2 + Math.floor(rng() * 4),
            patchIdx++ % 3 === 0
          );
        }
      }

      // Warm garden pathway uplight nestled at bed corner illuminating the tropical palms at night!
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        toLX(bed.px),
        bedTopY + 3.2,
        toLZ(bed.pz),
        0xffdc9a,
        15,
        28,
        1.25,
        bi * 1.3,
        false
      );
    }

    // Lush outdoor promenade parterre beds flanking the exterior of the Crystal Palace
    for (let oi = 0; oi < outerBeds.length; oi++) {
      const ob = outerBeds[oi];
      if (!isClearOfSubwayAndWalks(ob.px, ob.pz, 0.6)) continue;
      addBox(ob.w + 0.4, 0.34, ob.d + 0.4, ob.px, FLOOR_Y + 0.17, ob.pz, ivoryStoneMat);
      pushPalaceBoxCaster(ob.w + 0.4, 0.34, ob.d + 0.4, ob.px, FLOOR_Y + 0.17, ob.pz);
      addBox(ob.w, 0.06, ob.d, ob.px, FLOOR_Y + 0.36, ob.pz, mossTurfMat);
      const count = Math.max(4, Math.floor(Math.max(ob.w, ob.d) / 2.6));
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) / count - 0.5;
        const fx = ob.px + (ob.w > ob.d ? t * (ob.w - 1.4) : (rng() - 0.5) * 1.4);
        const fz = ob.pz + (ob.d > ob.w ? t * (ob.d - 1.4) : (rng() - 0.5) * 1.4);
        if (!isClearOfSubwayAndWalks(fx, fz, 0.4)) continue;
        placeFlowerPatch(fx, fz, FLOOR_Y + 0.38, oi + k, k % 2 === 0);
        if (k % 3 === 1 && !isInMonorailClearance(fx, fz, 2.2)) {
          placePalmTree(fx, fz, FLOOR_Y + 0.38, 6.5 + rng() * 3.5);
        }
      }
    }

    // Victorian white-iron conservatory benches along the interior dome promenade!
    for (const [bpx, bpz, bRot] of [
      [qX * 19.5, qZ * 5.2, 0],
      [qX * 30.0, qZ * 5.8, 0],
      [qX * 10.5, qZ * 28.0, Math.PI * 0.5],
    ] as const) {
      if (!isClearOfSubwayAndWalks(bpx, bpz, 0.9)) continue;
      // White-iron & mahogany garden bench (proper local-to-world backrest & leg offsets!)
      addBox(2.2, 0.10, 0.56, bpx, FLOOR_Y + 0.48, bpz, mats.mahoganyWood, 0, bRot, 0);
      addBox(
        2.2,
        0.46,
        0.08,
        bpx + (bRot === 0 ? 0 : -0.24),
        FLOOR_Y + 0.78,
        bpz + (bRot === 0 ? -0.24 : 0),
        mats.mahoganyWood,
        0,
        bRot,
        0
      );
      addBox(0.10, 0.48, 0.54, bpx - (bRot === 0 ? 0.92 : 0), FLOOR_Y + 0.24, bpz - (bRot === 0 ? 0 : 0.92), whiteIronMat, 0, bRot, 0);
      addBox(0.10, 0.48, 0.54, bpx + (bRot === 0 ? 0.92 : 0), FLOOR_Y + 0.24, bpz + (bRot === 0 ? 0 : 0.92), whiteIronMat, 0, bRot, 0);
      pushPalaceBoxCaster(2.2, 0.78, 0.58, bpx, FLOOR_Y + 0.39, bpz, 0, bRot, 0);
    }

    // =========================================================================
    // 8. SKY OBSTACLES (Protects Airship from Dome, Arched Wings, & Conservatory Roof!)
    // =========================================================================
    // Outer conservatory glass roof (y <= 22.2m)
    skyObstacles.push(
      localBoxToWorldAABB(cx, cz, 0, toLX(qX * 27.0), toLZ(qZ * 27.0), 27.5, 27.5, WALL_EAVE_Y + 2.2, 0)
    );
    // East / West Arched Barrel-Vault Wing (y <= 38.5m)
    skyObstacles.push(
      localBoxToWorldAABB(
        cx,
        cz,
        0,
        toLX(qX * ((WING_BASE_MEET_X + PALACE_HALF) * 0.5)),
        toLZ(qZ * (WING_HALF_Z * 0.5)),
        (PALACE_HALF - WING_BASE_MEET_X) * 0.5 + 0.5,
        WING_HALF_Z * 0.5 + 0.5,
        WALL_EAVE_Y + WING_ARCH_RISE + 1.5,
        WALL_EAVE_Y
      )
    );
    // Central Glass Dome & Cupola Spire (y <= 58.0m)
    skyObstacles.push(
      localBoxToWorldAABB(
        cx,
        cz,
        0,
        toLX(qX * (DOME_RADIUS * 0.5)),
        toLZ(qZ * (DOME_RADIUS * 0.5)),
        DOME_RADIUS * 0.52,
        DOME_RADIUS * 0.52,
        58.0,
        WALL_EAVE_Y
      )
    );

    // =========================================================================
    // 9. BAKE STATIC WHITE-IRON & STONE GEOMETRY + ATTACH GLASS + INSTANCED FLORA
    // =========================================================================
    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < bakedParts.length; i++) {
      const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
      mesh.castShadow = !isSoftwareGl && bakedParts[i].mat !== mats.fountainWater;
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
    }

    // Bake all translucent square-pane glass into 1 single draw call per quadrant (depthWrite=false, no solid dark shadow!)
    const bakedGlass = bakeGroupToParts(glassGroup, (g) => g);
    for (let i = 0; i < bakedGlass.length; i++) {
      const gMesh = new THREE.Mesh(bakedGlass[i].geo, bakedGlass[i].mat);
      gMesh.castShadow = false;
      gMesh.receiveShadow = false;
      gMesh.renderOrder = 2;
      surfaceGroup.add(gMesh);
    }

    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

    // Attach all lush instanced tropical trees, palms, ferns, & exotic flowers!
    const attachInst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]) => {
      if (list.length === 0) return;
      const im = buildInstancedMeshFromMatrices(geo, mat, list);
      im.castShadow = !isSoftwareGl;
      im.receiveShadow = true;
      surfaceGroup.add(im);
    };
    attachInst(unitTrunkGeo, palmBarkMat, trunkMats);
    attachInst(unitTrunkGeo, banyanBarkMat, banyanTrunkMats);
    attachInst(palmFrondGeo, palmFrondDeepMat, palmFrondDeepMats);
    attachInst(palmFrondGeo, palmFrondBrightMat, palmFrondBrightMats);
    attachInst(foliageBlobGeo, canopyEmeraldMat, canopyEmeraldMats);
    attachInst(foliageBlobGeo, canopyJadeMat, canopyJadeMats);
    attachInst(foliageBlobGeo, canopyLimeMat, canopyLimeMats);
    attachInst(broadLeafGeo, fernLeafMat, fernMats);
    attachInst(flowerClusterGeo, hibiscusMat, hibiscusMats);
    attachInst(flowerClusterGeo, orchidMagentaMat, orchidMats);
    attachInst(flowerClusterGeo, birdOfParadiseMat, birdOfParadiseMats);
    attachInst(flowerClusterGeo, agapanthusBlueMat, agapanthusMats);
    attachInst(flowerClusterGeo, lotusPinkMat, lotusMats);
    attachInst(lilyPadGeo, lilyPadMat, lilyPadMats);

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    // Generous culling boundingBox covering dome cupola (58m) and shared fountain/plaque overhangs
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 42, hasSubway || hasSouthSubwayEntry ? -14 : -1, cz - 42),
      new THREE.Vector3(cx + 42, 60, cz + 42)
    );

    return {
      key,
      bx,
      bz,
      kind: 'botanical',
      name: 'Crystal Palace · Grand Botanical Gardens',
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      undergroundOccluders: undergroundOccluders.length > 0 ? undergroundOccluders : undefined,
      lightAnchors,
    };
  }

  // --- Rotating Illuminated Lighthouse Projector Lens & Sweeping Beam on the Dome Cupola ---
  const createFresnelLensTexture = (): THREE.CanvasTexture => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext('2d');
    if (c) {
      const half = size * 0.5;
      const grad = c.createRadialGradient(half, half, 4, half, half, half);
      grad.addColorStop(0.0, '#fffff6');
      grad.addColorStop(0.24, '#fff7d4');
      grad.addColorStop(0.55, '#ffe194');
      grad.addColorStop(0.84, '#f0b95a');
      grad.addColorStop(1.0, '#c2832e');
      c.fillStyle = grad;
      c.fillRect(0, 0, size, size);

      // Concentric Fresnel dioptric prism grooves and specular highlights
      const ringFracs = [0.22, 0.38, 0.54, 0.70, 0.85, 0.95];
      for (let i = 0; i < ringFracs.length; i++) {
        const r = ringFracs[i] * half;
        c.beginPath();
        c.arc(half, half, r, 0, Math.PI * 2);
        c.strokeStyle = 'rgba(135, 86, 24, 0.42)';
        c.lineWidth = 3.5;
        c.stroke();

        c.beginPath();
        c.arc(half, half, Math.max(2, r - 3), 0, Math.PI * 2);
        c.strokeStyle = 'rgba(255, 253, 238, 0.65)';
        c.lineWidth = 2.0;
        c.stroke();
      }
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const fresnelLensTex = createFresnelLensTexture();
  const projectorLensMat = regMat(
    new THREE.MeshStandardMaterial({
      map: fresnelLensTex,
      emissiveMap: fresnelLensTex,
      emissive: new THREE.Color(0xffe5a0),
      emissiveIntensity: 2.8,
      roughness: 0.14,
      metalness: 0.08,
      fog: false,
    })
  );

  const lighthouseGroup = new THREE.Group();
  lighthouseGroup.position.set(BOTANICAL_CENTER_X, DOME_BEACON_Y, BOTANICAL_CENTER_Z);

  // Stationary pedestal seated solidly on the cupola base ring (y = -1.86 relative to DOME_BEACON_Y)
  {
    const pedBake = new THREE.Group();
    const pedTmp: THREE.BufferGeometry[] = [];
    const addPedMesh = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      px: number,
      py: number,
      pz: number
    ) => {
      pedTmp.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      pedBake.add(m);
    };
    addPedMesh(new THREE.CylinderGeometry(0.92, 1.24, 0.80, 16), whiteIronMat, 0, -1.52, 0);
    addPedMesh(new THREE.CylinderGeometry(1.06, 1.06, 0.14, 20), mats.agedBrass, 0, -1.07, 0);
    const pedParts = bakeGroupToParts(pedBake, regGeo);
    for (let i = 0; i < pedParts.length; i++) {
      const m = new THREE.Mesh(pedParts[i].geo, pedParts[i].mat);
      m.receiveShadow = true;
      lighthouseGroup.add(m);
    }
    for (let i = 0; i < pedTmp.length; i++) pedTmp[i].dispose();
  }

  const lighthousePivot = new THREE.Group();
  lighthouseGroup.add(lighthousePivot);

  // Rotating carriage, trunnion yoke, pitched drum housing, brass glare hood, & illuminated Fresnel bullseye lens
  {
    const projBake = new THREE.Group();
    const projTmp: THREE.BufferGeometry[] = [];
    const addPart = (
      parent: THREE.Group,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      px: number,
      py: number,
      pz: number,
      rx = 0,
      ry = 0,
      rz = 0,
      sx = 1,
      sy = 1,
      sz = 1
    ) => {
      projTmp.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      m.scale.set(sx, sy, sz);
      parent.add(m);
    };

    // Turntable base carriage + twin trunnion yoke arms
    addPart(projBake, new THREE.CylinderGeometry(1.36, 1.36, 0.14, 20), mats.streetcarPoleIron, 0, -0.94, 0);
    for (const sgn of [-1, 1] as const) {
      addPart(projBake, new THREE.BoxGeometry(0.18, 0.96, 0.34), mats.streetcarPoleIron, sgn * 1.28, -0.44, 0);
      addPart(projBake, new THREE.BoxGeometry(0.16, 0.42, 0.24), mats.agedBrass, sgn * 1.14, -0.78, 0, 0, 0, sgn * 0.45);
      addPart(projBake, new THREE.CylinderGeometry(0.24, 0.24, 0.18, 12), mats.agedBrass, sgn * 1.38, 0, 0, 0, 0, Math.PI * 0.5);
    }

    // Pitched projector drum aligned identically with LIGHTHOUSE_DOWN_PITCH and the volumetric beam
    const projectorHead = new THREE.Group();
    projectorHead.rotation.x = LIGHTHOUSE_DOWN_PITCH;
    projBake.add(projectorHead);

    // Main cast-iron drum barrel, rear parabolic reflector dome, brass reinforcement bands & vent stack
    addPart(projectorHead, new THREE.CylinderGeometry(1.12, 1.04, 1.80, 20), mats.streetcarPoleIron, 0, 0, 0.08, Math.PI * 0.5);
    addPart(
      projectorHead,
      new THREE.SphereGeometry(1.04, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      mats.streetcarPoleIron,
      0,
      0,
      -0.82,
      -Math.PI * 0.5,
      0,
      0,
      1,
      0.52,
      1
    );
    addPart(projectorHead, new THREE.CylinderGeometry(0.28, 0.34, 0.22, 12), mats.agedBrass, 0, 0, -1.38, Math.PI * 0.5);
    addPart(projectorHead, new THREE.TorusGeometry(1.08, 0.065, 8, 24), mats.agedBrass, 0, 0, -0.52);
    addPart(projectorHead, new THREE.TorusGeometry(1.12, 0.065, 8, 24), mats.agedBrass, 0, 0, 0.52);
    addPart(projectorHead, new THREE.CylinderGeometry(0.22, 0.28, 0.42, 10), mats.agedBrass, 0, 1.18, -0.15);
    addPart(projectorHead, new THREE.CylinderGeometry(0.36, 0.36, 0.06, 12), mats.agedBrass, 0, 1.42, -0.15);

    // Stepped brass bezel & closed-profile flared front glare hood
    addPart(projectorHead, new THREE.TorusGeometry(1.13, 0.11, 10, 24), mats.agedBrass, 0, 0, 1.00);
    const hoodPts = [
      new THREE.Vector2(1.15, 0.96),
      new THREE.Vector2(1.22, 1.34),
      new THREE.Vector2(1.14, 1.34),
      new THREE.Vector2(1.06, 0.96),
      new THREE.Vector2(1.15, 0.96),
    ];
    addPart(projectorHead, new THREE.LatheGeometry(hoodPts, 24), mats.agedBrass, 0, 0, 0, Math.PI * 0.5);

    // Convex illuminated Fresnel bullseye projector lens with radial planar UVs facing +Z along the beam
    const lensRadius = 1.06;
    const lensThetaMax = Math.PI * 0.40;
    const lensEdgeR = lensRadius * Math.sin(lensThetaMax);
    const lensGeo = new THREE.SphereGeometry(lensRadius, 24, 12, 0, Math.PI * 2, 0, lensThetaMax);
    const lensPos = lensGeo.getAttribute('position');
    const lensUv = lensGeo.getAttribute('uv');
    for (let i = 0; i < lensPos.count; i++) {
      const u = 0.5 + lensPos.getX(i) / (2 * lensEdgeR);
      const v = 0.5 + lensPos.getZ(i) / (2 * lensEdgeR);
      lensUv.setXY(i, u, v);
    }
    lensUv.needsUpdate = true;
    lensGeo.scale(1, 0.45, 1);
    lensGeo.rotateX(Math.PI * 0.5);
    addPart(projectorHead, lensGeo, projectorLensMat, 0, 0, 0.76);

    // Concentric brass Fresnel prism retainer rings seated cleanly proud of the glowing lens face
    addPart(projectorHead, new THREE.TorusGeometry(0.52, 0.024, 8, 24), mats.agedBrass, 0, 0, 1.19);
    addPart(projectorHead, new THREE.TorusGeometry(0.84, 0.028, 8, 24), mats.agedBrass, 0, 0, 1.07);

    const projParts = bakeGroupToParts(projBake, regGeo);
    for (let i = 0; i < projParts.length; i++) {
      const m = new THREE.Mesh(projParts[i].geo, projParts[i].mat);
      m.receiveShadow = projParts[i].mat !== projectorLensMat;
      lighthousePivot.add(m);
    }
    for (let i = 0; i < projTmp.length; i++) projTmp[i].dispose();
  }

  const lighthouseBeamGeo = regGeo(
    new THREE.CylinderGeometry(0.98, 20.0, LIGHTHOUSE_BEAM_LENGTH, 28, 12, true)
  );
  // CylinderGeometry uv.y=1 is at +Y (near tip) and uv.y=0 at -Y (far end).
  // Translate along -Y then rotate -Y -> +Z so the beam projects forward along +Z.
  lighthouseBeamGeo.translate(0, -LIGHTHOUSE_BEAM_LENGTH * 0.5 - LIGHTHOUSE_BEAM_START, 0);
  lighthouseBeamGeo.rotateX(-Math.PI * 0.5);

  const lighthouseBeamMesh = new THREE.Mesh(lighthouseBeamGeo, mats.searchlightBeam);
  lighthouseBeamMesh.rotation.x = LIGHTHOUSE_DOWN_PITCH;
  lighthouseBeamMesh.renderOrder = 4;
  lighthouseBeamMesh.frustumCulled = false;
  lighthousePivot.add(lighthouseBeamMesh);

  const lighthouseOuterAng = 0.135;
  const lighthouseInnerAng = 0.055;
  const lighthouseCosP = Math.cos(LIGHTHOUSE_DOWN_PITCH);
  const lighthouseSinP = Math.sin(LIGHTHOUSE_DOWN_PITCH);
  const lighthouseCone: ConeLightData = {
    id: 'botanical_lighthouse',
    origin: new THREE.Vector3(
      BOTANICAL_CENTER_X,
      DOME_BEACON_Y,
      BOTANICAL_CENTER_Z + LIGHTHOUSE_BEAM_START
    ),
    direction: new THREE.Vector3(0, -lighthouseSinP, lighthouseCosP),
    cosInner: Math.cos(lighthouseInnerAng),
    cosOuter: Math.cos(lighthouseOuterAng),
    sinOuter: Math.sin(lighthouseOuterAng),
    range: 210,
    color: 0xffe4a8,
    intensity: 3.4,
    isUnderground: false,
  };

  const updateLighthouse = (
    elapsed: number,
    showDistantSurface: boolean,
    playerPos: THREE.Vector3
  ): void => {
    const dx = playerPos.x - BOTANICAL_CENTER_X;
    const dz = playerPos.z - BOTANICAL_CENTER_Z;
    const distSq = dx * dx + dz * dz;
    lighthouseGroup.visible = showDistantSurface && distSq < 680 * 680;
    if (!lighthouseGroup.visible) return;

    const yaw = elapsed * LIGHTHOUSE_ROT_SPEED;
    lighthousePivot.rotation.y = yaw;

    const dirX = Math.sin(yaw) * lighthouseCosP;
    const dirY = -lighthouseSinP;
    const dirZ = Math.cos(yaw) * lighthouseCosP;
    lighthouseCone.direction.set(dirX, dirY, dirZ);
    lighthouseCone.origin.set(
      BOTANICAL_CENTER_X + dirX * LIGHTHOUSE_BEAM_START,
      DOME_BEACON_Y + dirY * LIGHTHOUSE_BEAM_START,
      BOTANICAL_CENTER_Z + dirZ * LIGHTHOUSE_BEAM_START
    );
  };

  const getLighthouseSearchlight = (camPos: THREE.Vector3, out: ConeLightData[]): void => {
    if (!lighthouseGroup.visible) return;
    const dx = camPos.x - BOTANICAL_CENTER_X;
    const dy = camPos.y - DOME_BEACON_Y;
    const dz = camPos.z - BOTANICAL_CENTER_Z;
    if (dx * dx + dy * dy + dz * dz > 300 * 300) return;
    out.push(lighthouseCone);
  };

  return {
    buildBotanicalBlock,
    lighthouseGroup,
    updateLighthouse,
    getLighthouseSearchlight,
  };
}
