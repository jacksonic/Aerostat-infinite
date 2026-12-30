import * as THREE from 'three';
import {
  CollisionBox,
  ConeLightData,
  LightAnchor,
  RainShelterBox,
  StaticOccluderRecord,
  WorldLadder,
} from '../../types/world';
import { mulberry32 } from '../../utils/prng';
import { MaterialLibrary } from '../materials';
import {
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  buildStaticShadowVolumeGeometry,
  createTriangularPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  applyBoxWorldUVs,
  bakeGroupToParts,
  localRotatedBoxToWorldOBB,
} from './shared';
import { paintGeometryVertexColor } from './streamlinerVan';
import { bakeVintageCarGroup } from './vintageCar';
import {
  MAZE_PAD_MAX_DZ,
  MAZE_PAD_MAX_X,
  MAZE_PAD_MIN_DZ,
  MAZE_PAD_MIN_X,
  buildScrapCarMaze,
} from './scrapCarMaze';

/**
 * Sector 80 Salvage Barn, Wide Market Outbuildings, Broken Vintage Cars & Junk Bazaar
 * ("METROPOLIS SALVAGE BARN · SECTOR 80 MOTOR & JUNK EMPORIUM")
 *
 * Situated on both sides of the second-last Silver Line stop (Sector 80 Passing Siding,
 * x = -105.0, z = -5600.0), sitting squarely on the guaranteed-flat West Rail corridor
 * plateau (y = 0 across x in [-175, -35]) while remaining strictly clear of the siding
 * tracks and platforms (x in [-115.0, -95.0]):
 * - East Main Complex (x in [-94.8, -36.5], z in [-5646, -5554]):
 *   - Grand walkable gambrel-roof red timber Salvage Barn with cupola, wide open rolling
 *     doors, exposed post-and-beam trusses, east parts hayloft, central A-frame engine
 *     hoist over a cribbed broken 1930s sedan, and a rustic salvage parts counter.
 *   - North Wide Market Outbuilding (47m wide open-front timber & corrugated-tin Auto Shed)
 *     housing 4 detailed broken vintage cars & an engine/parts display bay.
 *   - South Wide Market Outbuilding (47m wide Junk & Curiosity Bazaar) housing a battered
 *     1930s delivery van, tire & wheel racks, scrap-iron machinery, and market stalls.
 *   - Central dusty courtyard with rustic entry arch, featured broken yard cars on cinder
 *     blocks, hand-painted price stakes, towering multi-layered scrap mounds, and flood poles.
 * - West Overflow Salvage Annex (x in [-166.0, -116.5], z in [-5633, -5567]):
 *   - Rustic entrance gate directly facing the Southbound West Platform, 52m wide open-sided
 *     carport shelter housing 4 more broken cars & an A-frame chain hoist, plus scrap mounds.
 * - South-West Scrap Car Maze (x in [-173.0, -116.5], z in [-5568, -5496]):
 *   - Large 9×11 walkable labyrinth of 2-to-3-car-high stacked vintage scrap cars immediately
 *     south of the West Auto Wrecking Lot, with portal archways, overhead walk-under car
 *     bridges, dead-end salvage alcoves, and a central timber derrick clearing.
 * - Animated breeze-fluttering multi-color dusty canvas pennant strings, festoon Edison
 *   string bulbs, rusted gooseneck barn lamps, pre-baked perspective-shadowed ConeLightData
 *   spotlights, watertight moonlight stencil shadow volumes, and drifting golden dust motes.
 * - Strictly obeys standard block fog & distance culling (<= 285m visual, <= 225m shadow).
 */

export const SALVAGE_CENTER_X = -105.0;
export const SALVAGE_CENTER_Z = -5600.0;

// Exclusion footprint used by zoneBlocks.ts so wilderness boulders/scrub stay outside the market yards, north homestead, east back lot & scrap car maze
export const SALVAGE_CLEAR_MIN_X = -176.0;
export const SALVAGE_CLEAR_MAX_X = -16.0;
export const SALVAGE_CLEAR_MIN_Z = -5680.0;
export const SALVAGE_CLEAR_MAX_Z = -5490.0;

const MAX_VISIBLE_DIST = 285.0;
const MAX_SHADOW_DIST = 225.0;
const BARN_FLOOR_Y = 0.16;
const SHED_FLOOR_Y = 0.08;
const YARD_FLOOR_Y = 0.025;
const HOUSE_PORCH_Y = 0.50;
const HOUSE_FLOOR1_Y = 0.54;
const HOUSE_FLOOR2_Y = 3.94;

export interface SalvageMarketSystem {
  group: THREE.Group;
  shadowVolumeGroup: THREE.Group;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  lightAnchors: LightAnchor[];
  coneLights: ConeLightData[];
  surfaceOccluders: StaticOccluderRecord[];
  rainShelters: RainShelterBox[];
  ladders: WorldLadder[];
  update: (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    visibleOnSurface: boolean
  ) => void;
  isNearRegion: () => boolean;
  getGroundHeightAt: (x: number, z: number, currentFootY: number) => number | null;
  dispose: () => void;
}

interface SpatialChunk {
  group: THREE.Group;
  shadowMesh: THREE.Mesh | null;
  centerX: number;
  centerZ: number;
  radiusPad: number;
  maxVisibleDist?: number;
}

type BrokenCarArchetype = 'sedan' | 'taxi' | 'pickup' | 'coupe' | 'van';

interface BrokenCarSpec {
  wx: number;
  wz: number;
  baseY: number;
  yaw: number;
  archetype: BrokenCarArchetype;
  paintHex: number;
  mismatchDoorHex?: number;
  rustTintHex: number;
  seatHex: number;
  /** 0=FL, 1=FR, 2=RL, 3=RR: false -> missing wheel resting on cinder blocks/cribbing with exposed brake drum */
  wheelsPresent: [boolean, boolean, boolean, boolean];
  hoodMode: 'closed' | 'propped' | 'missing';
  hasEngine: boolean;
  openDriverDoorRad: number;
  openPassDoorRad: number;
  brokenWindshield: boolean;
  tiltedBumper: boolean;
  missingHeadlampSide: -1 | 0 | 1;
  rollRad: number;
  pitchRad: number;
  onCribbing: boolean;
  spareWheelOnGroundSide: -1 | 0 | 1;
  priceText?: string;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function makeRepeatTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repX = 1,
  repY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural corrugated rusted galvanized tin texture + bump map. */
function createCorrugatedTinTextures(
  regTex: <T extends THREE.Texture>(t: T) => T
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = 256;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  const [bc, bctx] = makeCanvas(w, h);
  const rng = mulberry32(80411);

  // Base dusty galvanized zinc-grey
  ctx.fillStyle = '#6f6e69';
  ctx.fillRect(0, 0, w, h);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);

  // Vertical corrugation ribs
  const ribs = 16;
  const ribW = w / ribs;
  for (let i = 0; i < ribs; i++) {
    const x = i * ribW;
    const g = ctx.createLinearGradient(x, 0, x + ribW, 0);
    g.addColorStop(0.0, 'rgba(32, 30, 28, 0.42)');
    g.addColorStop(0.32, 'rgba(185, 182, 174, 0.24)');
    g.addColorStop(0.55, 'rgba(215, 210, 200, 0.28)');
    g.addColorStop(0.85, 'rgba(40, 36, 32, 0.36)');
    g.addColorStop(1.0, 'rgba(24, 22, 20, 0.45)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, ribW, h);

    const bg = bctx.createLinearGradient(x, 0, x + ribW, 0);
    bg.addColorStop(0.0, '#2a2a2a');
    bg.addColorStop(0.48, '#e8e8e8');
    bg.addColorStop(1.0, '#2a2a2a');
    bctx.fillStyle = bg;
    bctx.fillRect(x, 0, ribW, h);
  }

  // Horizontal sheet overlap seams
  for (const sy of [64, 192]) {
    ctx.fillStyle = 'rgba(26, 18, 12, 0.48)';
    ctx.fillRect(0, sy, w, 3);
    bctx.fillStyle = '#181818';
    bctx.fillRect(0, sy, w, 3);
  }

  // Mottled orange-brown rust patches & rain-streak stains
  for (let i = 0; i < 65; i++) {
    const rx = rng() * w;
    const ry = rng() * h;
    const rw = 10 + rng() * 36;
    const rh = 12 + rng() * 52;
    const tone = rng();
    ctx.fillStyle =
      tone < 0.45
        ? `rgba(116, 56, 28, ${0.22 + rng() * 0.32})`
        : tone < 0.78
          ? `rgba(88, 44, 24, ${0.20 + rng() * 0.28})`
          : `rgba(148, 118, 84, ${0.14 + rng() * 0.20})`;
    ctx.fillRect(rx, ry, rw, rh);
  }

  // Fine dusty grit
  for (let i = 0; i < 420; i++) {
    const gx = rng() * w;
    const gy = rng() * h;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(170, 146, 114, 0.14)' : 'rgba(54, 34, 20, 0.16)';
    ctx.fillRect(gx, gy, 2 + rng() * 3, 2 + rng() * 6);
  }

  return {
    map: regTex(makeRepeatTex(c, true, 1, 1)),
    bumpMap: regTex(makeRepeatTex(bc, false, 1, 1)),
  };
}

/** Procedural dusty sun-bleached barn red planks with peeling paint & weathered grain. */
function createDustyBarnWoodTextures(
  regTex: <T extends THREE.Texture>(t: T) => T,
  baseHex: string,
  grainHex: string,
  dustAlpha: number,
  seedOffset: number
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = 256;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  const [bc, bctx] = makeCanvas(w, h);
  const rng = mulberry32(80900 + seedOffset);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);
  bctx.fillStyle = '#909090';
  bctx.fillRect(0, 0, w, h);

  const planks = 8;
  const pw = w / planks;
  for (let i = 0; i < planks; i++) {
    const x = i * pw;
    const shade = (rng() - 0.5) * 28;
    ctx.fillStyle =
      shade > 0 ? `rgba(220, 195, 165, ${shade / 255})` : `rgba(24, 16, 12, ${-shade / 255})`;
    ctx.fillRect(x, 0, pw, h);

    // Plank seam groove
    ctx.fillStyle = 'rgba(20, 14, 10, 0.65)';
    ctx.fillRect(x, 0, 2, h);
    bctx.fillStyle = '#1e1e1e';
    bctx.fillRect(x, 0, 2, h);

    // Wood grain streaks
    for (let g = 0; g < 16; g++) {
      const gx = x + 2 + rng() * (pw - 4);
      ctx.fillStyle = grainHex;
      ctx.fillRect(gx, 0, 1 + rng() * 1.4, h);
      bctx.fillStyle = rng() > 0.5 ? '#b4b4b4' : '#646464';
      bctx.fillRect(gx, rng() * h, 1, 28 + rng() * 70);
    }

    // Weathered peeling patches revealing dry grey wood beneath
    for (let p = 0; p < 5; p++) {
      if (rng() < 0.55) {
        const px = x + 3 + rng() * (pw - 8);
        const py = rng() * h;
        ctx.fillStyle = `rgba(116, 104, 90, ${0.22 + rng() * 0.25})`;
        ctx.fillRect(px, py, 3 + rng() * 8, 8 + rng() * 26);
      }
    }
  }

  // Dusty windblown silt wash near plank bottoms & across grain
  const dustGrad = ctx.createLinearGradient(0, h * 0.45, 0, h);
  dustGrad.addColorStop(0, 'rgba(156, 128, 92, 0.0)');
  dustGrad.addColorStop(1, `rgba(156, 128, 92, ${dustAlpha})`);
  ctx.fillStyle = dustGrad;
  ctx.fillRect(0, 0, w, h);

  return {
    map: regTex(makeRepeatTex(c, true, 1, 1)),
    bumpMap: regTex(makeRepeatTex(bc, false, 1, 1)),
  };
}

/** Procedural dusty oil-stained salvage yard packed earth & gravel texture. */
function createDustyYardDirtTextures(
  regTex: <T extends THREE.Texture>(t: T) => T
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = 256;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  const [bc, bctx] = makeCanvas(w, h);
  const rng = mulberry32(81234);

  ctx.fillStyle = '#6c5a45';
  ctx.fillRect(0, 0, w, h);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);

  // Subtle dusty ochre/tan patches & packed wheel tracks
  for (let i = 0; i < 90; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 8 + rng() * 34;
    const tone = rng();
    ctx.fillStyle =
      tone < 0.42
        ? `rgba(136, 110, 78, ${0.14 + rng() * 0.16})`
        : tone < 0.78
          ? `rgba(74, 58, 42, ${0.14 + rng() * 0.18})`
          : `rgba(34, 28, 24, ${0.14 + rng() * 0.16})`; // occasional oil-stained earth
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Pebbles, dust flecks & gravel grit
  for (let i = 0; i < 950; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const s = 1 + rng() * 2.8;
    const light = rng() > 0.45;
    ctx.fillStyle = light ? 'rgba(168, 146, 114, 0.25)' : 'rgba(46, 36, 28, 0.28)';
    ctx.fillRect(x, y, s, s);
    bctx.fillStyle = light ? '#c0c0c0' : '#4a4a4a';
    bctx.fillRect(x, y, s, s);
  }

  return {
    map: regTex(makeRepeatTex(c, true, 1, 1)),
    bumpMap: regTex(makeRepeatTex(bc, false, 1, 1)),
  };
}

/** Hand-painted weathered wooden market sign texture (for fascia boards, gates & price stakes). */
function createRusticSignMaterial(
  mats: MaterialLibrary,
  regTex: <T extends THREE.Texture>(t: T) => T,
  regMat: <T extends THREE.Material>(m: T) => T,
  title: string,
  subtitle: string,
  bgHex: string,
  textHex: string,
  accentHex: string,
  seedOffset: number,
  compact = false
): THREE.MeshStandardMaterial {
  const w = compact ? 256 : 1024;
  const h = compact ? 128 : 224;
  const [c, ctx] = makeCanvas(w, h);
  const rng = mulberry32(82000 + seedOffset);

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, w, h);

  // Horizontal weathered plank grain & seams
  const plankCount = compact ? 3 : 4;
  const ph = h / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const y = i * ph;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 240, 210, 0.04)' : 'rgba(15, 10, 8, 0.08)';
    ctx.fillRect(0, y, w, ph);
    if (i > 0) {
      ctx.fillStyle = 'rgba(16, 11, 8, 0.55)';
      ctx.fillRect(0, y - 1, w, 2);
    }
  }

  // Painted border frame
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = compact ? 5 : 8;
  ctx.strokeRect(compact ? 8 : 14, compact ? 8 : 14, w - (compact ? 16 : 28), h - (compact ? 16 : 28));

  // Hand-lettered title & subtitle
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(18, 12, 8, 0.65)';
  ctx.font = compact ? 'bold 42px Georgia, serif' : 'bold 64px Georgia, serif';
  ctx.fillText(title, w * 0.5 + 2, subtitle ? h * 0.40 + 2 : h * 0.52 + 2, w - 44);
  ctx.fillStyle = textHex;
  ctx.fillText(title, w * 0.5, subtitle ? h * 0.40 : h * 0.52, w - 44);

  if (subtitle) {
    ctx.fillStyle = accentHex;
    ctx.font = compact ? 'bold 24px monospace' : 'bold 34px Georgia, serif';
    ctx.fillText(subtitle, w * 0.5, h * 0.74, w - 54);
  }

  // Dust grime, faded paint chips & rusted corner nail heads
  for (let i = 0; i < (compact ? 45 : 180); i++) {
    ctx.fillStyle = rng() > 0.45 ? 'rgba(154, 126, 92, 0.16)' : 'rgba(38, 24, 14, 0.18)';
    ctx.fillRect(rng() * w, rng() * h, 3 + rng() * 14, 2 + rng() * 5);
  }
  const nailOff = compact ? 16 : 28;
  ctx.fillStyle = '#3a2216';
  for (const nx of [nailOff, w - nailOff]) {
    for (const ny of [nailOff, h - nailOff]) {
      ctx.beginPath();
      ctx.arc(nx, ny, compact ? 4 : 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = regTex(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.88,
    metalness: 0.04,
    fog: true,
  });
  mats.applyDistanceFade(mat);
  return regMat(mat);
}

/** Creates the entire Sector 80 Salvage Barn, Wide Market Outbuildings, Broken Cars & Junk Bazaar. */
export function createSalvageMarketSystem(
  mats: MaterialLibrary,
  seed: number
): SalvageMarketSystem {
  const group = new THREE.Group();
  group.name = 'Sector80SalvageMarket';
  const shadowVolumeGroup = new THREE.Group();
  shadowVolumeGroup.name = 'Sector80SalvageMarketShadows';

  const colliders: CollisionBox[] = [];
  const skyObstacles: CollisionBox[] = [];
  const lightAnchors: LightAnchor[] = [];
  const coneLights: ConeLightData[] = [];
  const surfaceOccluders: StaticOccluderRecord[] = [];
  const rainShelters: RainShelterBox[] = [];
  const ladders: WorldLadder[] = [];

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const regTex = <T extends THREE.Texture>(t: T): T => {
    ownedTexs.push(t);
    return t;
  };
  const makeFadedMat = <T extends THREE.Material>(m: T): T => {
    mats.applyDistanceFade(m);
    return regMat(m);
  };

  const rng = mulberry32((seed ^ 0x5ec80) >>> 0);
  const gablePrismTemplate = createTriangularPrismOccluderTemplate();

  // =========================================================================
  // 1. Dusty Rustic Procedural Materials (ALL fog: true + applyDistanceFade)
  // =========================================================================
  const tinTex = createCorrugatedTinTextures(regTex);
  const barnRedTex = createDustyBarnWoodTextures(regTex, '#6f2c23', 'rgba(46, 16, 12, 0.24)', 0.34, 1);
  const agedWoodTex = createDustyBarnWoodTextures(regTex, '#6e5c4a', 'rgba(34, 24, 16, 0.28)', 0.30, 2);
  const darkTimberTex = createDustyBarnWoodTextures(regTex, '#473628', 'rgba(20, 12, 8, 0.32)', 0.24, 3);
  const yardDirtTex = createDustyYardDirtTextures(regTex);

  const barnRedMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      map: barnRedTex.map,
      bumpMap: barnRedTex.bumpMap,
      bumpScale: 0.05,
      roughness: 0.90,
      metalness: 0.03,
      fog: true,
    })
  );
  const fadedTrimMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0xb9aa92,
      map: agedWoodTex.map,
      bumpMap: agedWoodTex.bumpMap,
      bumpScale: 0.03,
      roughness: 0.88,
      metalness: 0.02,
      fog: true,
    })
  );
  const agedWoodMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      map: agedWoodTex.map,
      bumpMap: agedWoodTex.bumpMap,
      bumpScale: 0.05,
      roughness: 0.91,
      metalness: 0.02,
      fog: true,
    })
  );
  const darkTimberMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      map: darkTimberTex.map,
      bumpMap: darkTimberTex.bumpMap,
      bumpScale: 0.05,
      roughness: 0.92,
      metalness: 0.03,
      fog: true,
    })
  );
  const corrugatedTinMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      map: tinTex.map,
      bumpMap: tinTex.bumpMap,
      bumpScale: 0.06,
      roughness: 0.78,
      metalness: 0.34,
      fog: true,
    })
  );
  const rustedTinMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0xa66a4c,
      map: tinTex.map,
      bumpMap: tinTex.bumpMap,
      bumpScale: 0.06,
      roughness: 0.84,
      metalness: 0.28,
      fog: true,
    })
  );
  const dustyYardMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      map: yardDirtTex.map,
      bumpMap: yardDirtTex.bumpMap,
      bumpScale: 0.04,
      roughness: 0.96,
      metalness: 0.02,
      fog: true,
    })
  );
  const gravelFloorMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x7b6b56,
      map: mats.countryTextures.gravelPath.map,
      bumpMap: mats.countryTextures.gravelPath.bumpMap,
      bumpScale: 0.045,
      roughness: 0.95,
      metalness: 0.03,
      fog: true,
    })
  );
  const stonePlinthMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x787166,
      map: mats.countryTextures.fieldStone.map,
      bumpMap: mats.countryTextures.fieldStone.bumpMap,
      bumpScale: 0.06,
      roughness: 0.92,
      metalness: 0.04,
      fog: true,
    })
  );
  const hayBaleMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0xb69755,
      map: mats.countryTextures.hayStraw.map,
      bumpMap: mats.countryTextures.hayStraw.bumpMap,
      bumpScale: 0.05,
      roughness: 0.94,
      metalness: 0.01,
      fog: true,
    })
  );
  const rustedIronMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c3626,
      roughness: 0.86,
      metalness: 0.45,
      fog: true,
    })
  );
  const darkIronMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x2c2927,
      roughness: 0.72,
      metalness: 0.58,
      fog: true,
    })
  );
  const enamelShadeMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x264438,
      roughness: 0.48,
      metalness: 0.35,
      fog: true,
    })
  );
  const warmBulbMat = makeFadedMat(
    new THREE.MeshBasicMaterial({
      color: 0xffd286,
      fog: true,
    })
  );
  const lanternGlowMat = makeFadedMat(
    new THREE.MeshBasicMaterial({
      color: 0xffc66e,
      fog: true,
    })
  );
  const emberGlowMat = makeFadedMat(
    new THREE.MeshBasicMaterial({
      color: 0xff6e2a,
      fog: true,
    })
  );

  // Homestead two-story farmhouse, stone well & galvanized metal windmill materials
  const clapboardTex = createDustyBarnWoodTextures(regTex, '#cfc5b0', 'rgba(84, 74, 60, 0.18)', 0.24, 11);
  clapboardTex.map.rotation = Math.PI * 0.5;
  clapboardTex.map.center.set(0.5, 0.5);
  clapboardTex.bumpMap.rotation = Math.PI * 0.5;
  clapboardTex.bumpMap.center.set(0.5, 0.5);
  const houseSidingMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      map: clapboardTex.map,
      bumpMap: clapboardTex.bumpMap,
      bumpScale: 0.045,
      roughness: 0.86,
      metalness: 0.02,
      fog: true,
    })
  );
  const houseTrimMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0xdfd7c6,
      roughness: 0.82,
      metalness: 0.02,
      fog: true,
    })
  );
  const shutterGreenMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b5347,
      roughness: 0.85,
      metalness: 0.03,
      fog: true,
    })
  );
  const houseOakFloorTex = createDustyBarnWoodTextures(regTex, '#8b6540', 'rgba(52, 32, 16, 0.24)', 0.12, 12);
  // Lightweight Lambert interior materials (zero PBR/bump/IBL overhead -> fast 4-draw-call house interior!)
  const houseOakFloorMat = makeFadedMat(
    new THREE.MeshLambertMaterial({
      map: houseOakFloorTex.map,
      fog: true,
    })
  );
  const housePlasterMat = makeFadedMat(
    new THREE.MeshLambertMaterial({
      color: 0xd7ccb6,
      map: mats.countryTextures.churchPlaster.map,
      fog: true,
    })
  );
  const houseInteriorTimberMat = makeFadedMat(
    new THREE.MeshLambertMaterial({
      map: darkTimberTex.map,
      fog: true,
    })
  );
  const cedarShingleMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c4738,
      map: mats.countryTextures.roofShingle.map,
      bumpMap: mats.countryTextures.roofShingle.bumpMap,
      bumpScale: 0.055,
      roughness: 0.90,
      metalness: 0.04,
      fog: true,
    })
  );
  const galvSteelMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x9aa2a6,
      roughness: 0.44,
      metalness: 0.74,
      fog: true,
    })
  );
  const galvSteelDarkMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x6b7378,
      roughness: 0.56,
      metalness: 0.68,
      fog: true,
    })
  );
  const wellWaterMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x162b30,
      roughness: 0.14,
      metalness: 0.25,
      fog: true,
    })
  );

  // E.T.'s broken spaceship materials (dark weathered bronze-gunmetal hull, organic ribs, sputtering amber-red glow)
  const alienHullMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x43413d,
      map: tinTex.map,
      bumpMap: tinTex.bumpMap,
      bumpScale: 0.05,
      roughness: 0.54,
      metalness: 0.68,
      fog: true,
    })
  );
  const alienRibMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x2d2a27,
      roughness: 0.48,
      metalness: 0.78,
      fog: true,
    })
  );
  const alienCopperMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x7d4c32,
      roughness: 0.52,
      metalness: 0.66,
      fog: true,
    })
  );
  const alienDomeGlassMat = makeFadedMat(
    new THREE.MeshStandardMaterial({
      color: 0x6b4534,
      emissive: new THREE.Color(0x5a2310),
      emissiveIntensity: 0.55,
      roughness: 0.26,
      metalness: 0.20,
      transparent: true,
      opacity: 0.78,
      fog: true,
    })
  );
  const alienGlowSteadyMat = makeFadedMat(
    new THREE.MeshBasicMaterial({
      color: 0xff6e2b,
      fog: true,
    })
  );
  const alienGlowSputterMat = makeFadedMat(
    new THREE.MeshBasicMaterial({
      color: 0xff8a3d,
      fog: true,
    })
  );

  // Vertex-colored lightweight Lambert for detailed broken cars, junk piles & small props (1 draw call per chunk!)
  const salvagePropMat = makeFadedMat(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      fog: true,
    })
  );
  const crackedGlassMat = makeFadedMat(
    new THREE.MeshLambertMaterial({
      color: 0x7b9399,
      transparent: true,
      opacity: 0.42,
      fog: true,
    })
  );

  // Custom breeze-fluttering vertex-colored pennant material (1 draw call for all pennant strings!)
  const pennantTimeUniform = { value: 0 };
  const pennantMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: true,
  });
  pennantMat.customProgramCacheKey = () => 'salvage_pennant_flutter_v1';
  pennantMat.onBeforeCompile = (shader) => {
    shader.uniforms.uPennantTime = pennantTimeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aFlutter;
         uniform float uPennantTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float pPhase = position.x * 0.55 + position.z * 0.47;
         float pWave = sin(uPennantTime * 3.4 + pPhase) * 0.13 + sin(uPennantTime * 6.1 - pPhase * 1.6) * 0.045;
         transformed.x += pWave * aFlutter;
         transformed.z += cos(uPennantTime * 2.9 + pPhase * 0.9) * 0.08 * aFlutter;
         transformed.y += abs(pWave) * 0.16 * aFlutter;`
      );
  };
  mats.applyDistanceFade(pennantMat);
  regMat(pennantMat);

  const shadowPlaceholderMat = regMat(
    new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    })
  );

  // Hand-painted weathered rustic market signs
  const barnSignMat = createRusticSignMaterial(
    mats,
    regTex,
    regMat,
    'METROPOLIS SALVAGE BARN',
    'USED AUTOS · SCRAP IRON · PARTS & CURIOS · EST. 1919',
    '#43211a',
    '#ecdcc0',
    '#d99b44',
    1
  );
  const northShedSignMat = createRusticSignMaterial(
    mats,
    regTex,
    regMat,
    'BROKEN CARS & CHASSIS — AS-IS',
    'SEDANS · TRUCKS · CABS · CASH OR BARTER · SECTOR 80',
    '#2f2820',
    '#efe0c4',
    '#cf7c38',
    2
  );
  const southShedSignMat = createRusticSignMaterial(
    mats,
    regTex,
    regMat,
    'JUNK & CURIOSITY BAZAAR',
    'ENGINES · TIRES · WHEELS · TIN · RELICS & SCRAP',
    '#25332d',
    '#ebe0c9',
    '#d49d46',
    3
  );
  const eastGateSignMat = createRusticSignMaterial(
    mats,
    regTex,
    regMat,
    'SECTOR 80 SALVAGE MARKET',
    'OLD CARS · JUNK PILES · BARN EMPORIUM',
    '#3d271c',
    '#f2e3c8',
    '#d6963e',
    4
  );
  const westGateSignMat = createRusticSignMaterial(
    mats,
    regTex,
    regMat,
    'WEST AUTO WRECKING LOT',
    'PARTS · HOIST SHED · SCRAP METAL',
    '#33261d',
    '#eadbc0',
    '#cc7f3a',
    5
  );
  const mazePortalSignMat = createRusticSignMaterial(
    mats,
    regTex,
    regMat,
    'THE CAR STACKS · SCRAP MAZE',
    'PILED WRECKS · PARTS DEEP INSIDE · ENTER AT OWN RISK',
    '#3b231c',
    '#efe0c4',
    '#d98b3c',
    6
  );

  const priceSignCache = new Map<string, THREE.MeshStandardMaterial>();
  let priceSignSeed = 100;
  const getPriceSignMat = (label: string): THREE.MeshStandardMaterial => {
    const existing = priceSignCache.get(label);
    if (existing) return existing;
    const parts = label.split('|');
    const mat = createRusticSignMaterial(
      mats,
      regTex,
      regMat,
      parts[0],
      parts[1] ?? '',
      '#d8c8a8',
      '#3a1d14',
      '#7a3122',
      priceSignSeed++,
      true
    );
    priceSignCache.set(label, mat);
    return mat;
  };

  // =========================================================================
  // 2. Shared Geometry, Shadow Caster & Collider Registration Helpers
  // =========================================================================
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tmpQuat = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();

  const pushBoxShadow = (
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    wy: number,
    wz: number,
    w: number,
    h: number,
    d: number,
    rotX = 0,
    rotY = 0,
    rotZ = 0
  ) => {
    tmpEuler.set(rotX, rotY, rotZ, 'YXZ');
    tmpQuat.setFromEuler(tmpEuler);
    tmpPos.set(wx, wy, wz);
    tmpScale.set(w, h, d);
    const mat4 = new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale);
    const caster: StaticShadowCaster = { template: UNIT_BOX_OCCLUDER, matrix: mat4 };
    casters.push(caster);
    const rec = buildStaticOccluderRecord(caster);
    occList.push(rec);
    surfaceOccluders.push(rec);
  };

  const pushGableShadow = (
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    yBase: number,
    wz: number,
    width: number,
    height: number,
    depth: number,
    rotY = 0
  ) => {
    tmpEuler.set(0, rotY, 0, 'YXZ');
    tmpQuat.setFromEuler(tmpEuler);
    tmpPos.set(wx, yBase, wz);
    tmpScale.set(width, height, depth);
    const mat4 = new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale);
    const caster: StaticShadowCaster = { template: gablePrismTemplate, matrix: mat4 };
    casters.push(caster);
    const rec = buildStaticOccluderRecord(caster);
    occList.push(rec);
    surfaceOccluders.push(rec);
  };

  const addWorldBox = (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    wy: number,
    wz: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    uvScale = 6,
    castShadow = true,
    rotX = 0,
    rotY = 0,
    rotZ = 0
  ) => {
    const geo = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale);
    tmpGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(wx, wy, wz);
    if (rotX || rotY || rotZ) {
      mesh.rotation.order = 'YXZ';
      mesh.rotation.set(rotX, rotY, rotZ);
    }
    mesh.receiveShadow = true;
    bakeGroup.add(mesh);
    if (castShadow) {
      pushBoxShadow(casters, occList, wx, wy, wz, w, h, d, rotX, rotY, rotZ);
    }
  };

  const addWorldAabbCollider = (
    wx: number,
    wz: number,
    hx: number,
    hz: number,
    maxY: number,
    minY = -0.3
  ) => {
    colliders.push({
      minX: wx - hx,
      maxX: wx + hx,
      minZ: wz - hz,
      maxZ: wz + hz,
      minY,
      maxY,
    });
  };

  const addWorldCyl = (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    rt: number,
    rb: number,
    h: number,
    segs: number,
    mat: THREE.Material,
    rotX = 0,
    rotY = 0,
    rotZ = 0
  ) => {
    const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
    tmpGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(wx, wy, wz);
    if (rotX || rotY || rotZ) {
      m.rotation.order = 'YXZ';
      m.rotation.set(rotX, rotY, rotZ);
    }
    m.receiveShadow = true;
    bakeGroup.add(m);
  };

  /** Adds a rustic enameled gooseneck barn/gate lamp with glowing amber bulb + optional LightAnchor. */
  const addGooseneckLamp = (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    outDirX: number,
    outDirZ: number,
    withAnchor = true,
    anchorIntensity = 13,
    anchorRange = 20
  ) => {
    const len = Math.hypot(outDirX, outDirZ) || 1;
    const ux = outDirX / len;
    const uz = outDirZ / len;
    const yaw = Math.atan2(ux, uz);
    // Wall bracket & bent conduit arm
    const bGeo = new THREE.BoxGeometry(0.16, 0.24, 0.08);
    tmpGeos.push(bGeo);
    const bracket = new THREE.Mesh(bGeo, darkIronMat);
    bracket.position.set(wx, wy, wz);
    bracket.rotation.y = yaw;
    bakeGroup.add(bracket);

    const armLen = 0.72;
    const aGeo = new THREE.CylinderGeometry(0.025, 0.025, armLen, 6);
    tmpGeos.push(aGeo);
    const arm = new THREE.Mesh(aGeo, darkIronMat);
    arm.position.set(wx + ux * armLen * 0.5, wy + 0.14, wz + uz * armLen * 0.5);
    arm.rotation.order = 'YXZ';
    arm.rotation.set(Math.PI * 0.5 - 0.24, yaw, 0);
    bakeGroup.add(arm);

    const lx = wx + ux * (armLen + 0.02);
    const ly = wy + 0.06;
    const lz = wz + uz * (armLen + 0.02);

    // Conical enameled industrial shade
    const shadeGeo = new THREE.ConeGeometry(0.28, 0.22, 10, 1, false);
    tmpGeos.push(shadeGeo);
    const shade = new THREE.Mesh(shadeGeo, enamelShadeMat);
    shade.position.set(lx, ly + 0.06, lz);
    bakeGroup.add(shade);

    // Warm Edison bulb tucked beneath shade
    const bulbGeo = new THREE.SphereGeometry(0.095, 8, 6);
    tmpGeos.push(bulbGeo);
    const bulb = new THREE.Mesh(bulbGeo, lanternGlowMat);
    bulb.position.set(lx, ly - 0.06, lz);
    bakeGroup.add(bulb);

    if (withAnchor) {
      lightAnchors.push({
        worldPos: new THREE.Vector3(lx, ly - 0.14, lz),
        color: 0xffbf72,
        baseIntensity: anchorIntensity,
        distance: anchorRange,
        decay: 1.5,
        phase: (wx * 0.17 + wz * 0.13) % (Math.PI * 2),
        isUnderground: false,
      });
    }
  };

  /** Registers a warm pre-baked perspective-shadowed ConeLightData overhead fixture. */
  const addShadowedMarketConeLight = (
    occPool: StaticOccluderRecord[],
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    innerDeg: number,
    outerDeg: number,
    range: number,
    color: number,
    intensity: number,
    hangHeight = 0.65
  ) => {
    // Physical hanging industrial reflector + warm glowing bulb above the spotlight origin
    if (hangHeight > 0.05) {
      addWorldCyl(bakeGroup, tmpGeos, wx, wy + hangHeight * 0.5 + 0.12, wz, 0.025, 0.025, hangHeight, 6, darkIronMat);
    }
    const shadeGeo = new THREE.ConeGeometry(0.36, 0.26, 10, 1, false);
    tmpGeos.push(shadeGeo);
    const shade = new THREE.Mesh(shadeGeo, enamelShadeMat);
    shade.position.set(wx, wy + 0.14, wz);
    bakeGroup.add(shade);

    const bulbGeo = new THREE.SphereGeometry(0.11, 8, 6);
    tmpGeos.push(bulbGeo);
    const bulb = new THREE.Mesh(bulbGeo, warmBulbMat);
    bulb.position.set(wx, wy + 0.01, wz);
    bakeGroup.add(bulb);

    const dir = new THREE.Vector3(dirX, dirY, dirZ).normalize();
    const outerRad = THREE.MathUtils.degToRad(outerDeg);
    const cone: ConeLightData = {
      id: `salvage_market_cone_${coneLights.length}`,
      origin: new THREE.Vector3(wx, wy - 0.08, wz),
      direction: dir,
      cosInner: Math.cos(THREE.MathUtils.degToRad(innerDeg)),
      cosOuter: Math.cos(outerRad),
      sinOuter: Math.sin(outerRad),
      range,
      color,
      intensity,
      isUnderground: false,
      includeDynamicVehicles: false,
    };

    const filteredPool = occPool.filter((occ) => {
      if (occ.sphereRadius >= 3.2) return true;
      const dx = occ.sphereCenter.x - wx;
      const dy = occ.sphereCenter.y - (wy - 0.08);
      const dz = occ.sphereCenter.z - wz;
      return dx * dx + dy * dy + dz * dz > 0.55 * 0.55;
    });

    cone.staticShadowGeometry = regGeo(
      buildStaticPerspectiveShadowVolumeGeometry(filteredPool, cone, range + 4.0, -1, -1, 0.035)
    );
    coneLights.push(cone);
  };

  // =========================================================================
  // 3. Detailed Broken Vintage Car Builder (1930s Sedans, Cabs, Pickups, Coupes, Vans)
  // =========================================================================
  const COLOR_RUST_DARK = 0x5c3020;
  const COLOR_RUST_MID = 0x7a4228;
  const COLOR_RUST_LIGHT = 0x995833;
  const COLOR_PRIMER = 0x6f6860;
  const COLOR_IRON = 0x2a2524;
  const COLOR_STEEL_GREASY = 0x3b3836;
  const COLOR_CHROME_TARNISHED = 0xa8aeb5;
  const COLOR_TIRE = 0x1b1b1d;
  const COLOR_WHITEWALL_DIRTY = 0xb8ae99;
  const COLOR_CINDER = 0x77736c;
  const COLOR_TIMBER_BLOCK = 0x614830;
  const COLOR_COPPER = 0x9c5a34;
  const COLOR_BRASS = 0xb08a42;
  const COLOR_WOOD_SLAT = 0x6a4f36;
  const COLOR_SPRING = 0x6d4a34;

  const buildBrokenVintageCar = (
    targetParent: THREE.Group,
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    signBakeGroup: THREE.Group,
    signTmpGeos: THREE.BufferGeometry[],
    spec: BrokenCarSpec
  ) => {
    const carTemp = new THREE.Group();
    const carGeos: THREE.BufferGeometry[] = [];
    const track = <T extends THREE.BufferGeometry>(g: T): T => {
      carGeos.push(g);
      return g;
    };

    const addPartBox = (
      parent: THREE.Object3D,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      hex: number,
      rx = 0,
      ry = 0,
      rz = 0,
      mat: THREE.Material = salvagePropMat
    ) => {
      const g = track(new THREE.BoxGeometry(w, h, d));
      if (mat === salvagePropMat) paintGeometryVertexColor(g, hex);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      if (rx || ry || rz) {
        m.rotation.order = 'YXZ';
        m.rotation.set(rx, ry, rz);
      }
      parent.add(m);
    };

    const addPartCyl = (
      parent: THREE.Object3D,
      rt: number,
      rb: number,
      h: number,
      segs: number,
      x: number,
      y: number,
      z: number,
      hex: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = paintGeometryVertexColor(track(new THREE.CylinderGeometry(rt, rb, h, segs)), hex);
      const m = new THREE.Mesh(g, salvagePropMat);
      m.position.set(x, y, z);
      if (rx || ry || rz) {
        m.rotation.order = 'YXZ';
        m.rotation.set(rx, ry, rz);
      }
      parent.add(m);
    };

    const addPartTorus = (
      parent: THREE.Object3D,
      r: number,
      tube: number,
      rSegs: number,
      tSegs: number,
      x: number,
      y: number,
      z: number,
      hex: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = paintGeometryVertexColor(track(new THREE.TorusGeometry(r, tube, rSegs, tSegs)), hex);
      const m = new THREE.Mesh(g, salvagePropMat);
      m.position.set(x, y, z);
      if (rx || ry || rz) {
        m.rotation.order = 'YXZ';
        m.rotation.set(rx, ry, rz);
      }
      parent.add(m);
    };

    const addWheelMesh = (
      parent: THREE.Object3D,
      x: number,
      y: number,
      z: number,
      side: number,
      rimHex: number,
      missingHubcap: boolean,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const wg = new THREE.Group();
      wg.position.set(x, y, z);
      wg.rotation.set(rx, ry, rz);
      addPartTorus(wg, 0.275, 0.095, 7, 14, 0, 0, 0, COLOR_TIRE, 0, Math.PI * 0.5, 0);
      addPartTorus(wg, 0.23, 0.024, 5, 12, side * 0.052, 0, 0, COLOR_WHITEWALL_DIRTY, 0, Math.PI * 0.5, 0);
      addPartCyl(wg, 0.21, 0.21, 0.14, 10, 0, 0, 0, rimHex, 0, 0, Math.PI * 0.5);
      if (!missingHubcap) {
        addPartCyl(wg, 0.09, 0.11, 0.05, 8, side * 0.085, 0, 0, COLOR_CHROME_TARNISHED, 0, 0, Math.PI * 0.5);
      } else {
        // Exposed rusty lug-nut hub
        addPartCyl(wg, 0.06, 0.06, 0.07, 6, side * 0.08, 0, 0, COLOR_RUST_DARK, 0, 0, Math.PI * 0.5);
      }
      parent.add(wg);
    };

    const isPickup = spec.archetype === 'pickup';
    const isVan = spec.archetype === 'van';
    const isCoupe = spec.archetype === 'coupe';
    const isTaxi = spec.archetype === 'taxi';
    const bodyHex = spec.paintHex;
    const rustHex = spec.rustTintHex;

    // Ground-anchored root at car world (wx, baseY, wz) + yaw
    const root = new THREE.Group();
    root.position.set(spec.wx, spec.baseY, spec.wz);
    root.rotation.y = spec.yaw;
    carTemp.add(root);

    // Tilted body pivot (lifts slightly when on timber cribbing, lists when missing wheels)
    const bodyLift = spec.onCribbing ? 0.26 : 0.0;
    const bodyRoot = new THREE.Group();
    bodyRoot.position.set(0, bodyLift, 0);
    bodyRoot.rotation.set(spec.pitchRad, 0, spec.rollRad);
    root.add(bodyRoot);

    // --- A. Exposed Steel Ladder Chassis Frame, Axles, Leaf Springs & Hanging Exhaust ---
    const frameLen = isVan ? 5.1 : isPickup ? 4.85 : 4.35;
    for (const side of [-1, 1] as const) {
      addPartBox(bodyRoot, 0.09, 0.12, frameLen, side * 0.54, 0.36, 0.02, COLOR_IRON);
      // Curved leaf-spring packs fore & aft
      addPartBox(bodyRoot, 0.07, 0.05, 0.88, side * 0.58, 0.34, 1.38, COLOR_RUST_DARK);
      addPartBox(bodyRoot, 0.07, 0.06, 0.96, side * 0.58, 0.34, -1.38, COLOR_RUST_DARK);
    }
    for (const cz of [-1.85, -0.75, 0.55, 1.85]) {
      addPartBox(bodyRoot, 1.12, 0.08, 0.10, 0, 0.36, cz, COLOR_IRON);
    }
    // Front solid axle + rear differential axle + driveshaft
    addPartCyl(bodyRoot, 0.045, 0.045, 1.66, 6, 0, 0.35, 1.40, COLOR_RUST_DARK, 0, 0, Math.PI * 0.5);
    addPartCyl(bodyRoot, 0.055, 0.055, 1.66, 6, 0, 0.36, -1.38, COLOR_RUST_DARK, 0, 0, Math.PI * 0.5);
    addPartCyl(bodyRoot, 0.13, 0.13, 0.22, 8, 0, 0.36, -1.38, COLOR_IRON, Math.PI * 0.5, 0, 0);
    addPartCyl(bodyRoot, 0.04, 0.04, 2.35, 6, 0, 0.40, -0.20, COLOR_STEEL_GREASY, Math.PI * 0.5, 0, 0);
    // Sagging rusted muffler & tailpipe hanging awkwardly below chassis
    addPartCyl(bodyRoot, 0.085, 0.085, 0.68, 7, 0.32, 0.24, -0.72, COLOR_RUST_MID, Math.PI * 0.5 + 0.08, 0, 0);
    addPartCyl(bodyRoot, 0.032, 0.032, 1.35, 6, 0.36, 0.19, -1.62, COLOR_RUST_DARK, Math.PI * 0.5 + 0.12, 0.08, 0);

    // --- B. Wheels, Exposed Brake Drums, Cinder Blocks & Timber Cribbing ---
    const wheelSlots: Array<[number, number, number]> = [
      [-0.86, 1.40, -1], // 0: FL
      [0.86, 1.40, 1], // 1: FR
      [-0.86, -1.38, -1], // 2: RL
      [0.86, -1.38, 1], // 3: RR
    ];
    for (let wi = 0; wi < 4; wi++) {
      const [wx, wz, side] = wheelSlots[wi];
      if (spec.wheelsPresent[wi]) {
        addWheelMesh(bodyRoot, wx, 0.37, wz, side, wi === 1 ? COLOR_RUST_MID : bodyHex, wi % 2 === 1);
      } else {
        // Exposed cast-iron brake drum & rusty spindle
        addPartCyl(bodyRoot, 0.17, 0.17, 0.11, 10, wx - side * 0.06, 0.36, wz, COLOR_RUST_DARK, 0, 0, Math.PI * 0.5);
        addPartCyl(bodyRoot, 0.045, 0.045, 0.16, 6, wx, 0.36, wz, COLOR_STEEL_GREASY, 0, 0, Math.PI * 0.5);
        // Stacked concrete cinder blocks supporting the axle on the ground!
        addPartBox(root, 0.28, 0.19, 0.42, side * 0.56, 0.095, wz, COLOR_CINDER, 0, 0.12 * side, 0);
        addPartBox(root, 0.26, 0.18, 0.38, side * 0.56, 0.275, wz, COLOR_CINDER, 0, -0.08 * side, 0);
      }
    }

    if (spec.onCribbing) {
      // Heavy stacked railroad-tie timber cribbing piers under all 4 frame corners
      for (const cx of [-0.56, 0.56]) {
        for (const cz of [-1.15, 1.15]) {
          addPartBox(root, 0.44, 0.14, 0.22, cx, 0.07, cz - 0.12, COLOR_TIMBER_BLOCK);
          addPartBox(root, 0.44, 0.14, 0.22, cx, 0.07, cz + 0.12, COLOR_TIMBER_BLOCK);
          addPartBox(root, 0.22, 0.14, 0.44, cx - 0.11, 0.21, cz, COLOR_TIMBER_BLOCK);
          addPartBox(root, 0.22, 0.14, 0.44, cx + 0.11, 0.21, cz, COLOR_TIMBER_BLOCK);
          addPartBox(root, 0.44, 0.14, 0.24, cx, 0.35, cz, COLOR_TIMBER_BLOCK);
        }
      }
    }

    // Removed wheel leaning against the car or lying flat in the dust nearby!
    if (spec.spareWheelOnGroundSide !== 0) {
      const s = spec.spareWheelOnGroundSide;
      addWheelMesh(root, s * 1.38, 0.14, 1.32, s, COLOR_RUST_MID, true, 0, 0.25, Math.PI * 0.5 - 0.12);
    }

    // --- C. Detailed Engine Bay (visible when hood is propped or missing!) ---
    // Firewall + radiator core
    addPartBox(bodyRoot, 1.34, 0.72, 0.08, 0, 0.78, 0.68, COLOR_IRON);
    addPartBox(bodyRoot, 0.72, 0.68, 0.14, 0, 0.76, 1.98, COLOR_COPPER);
    addPartBox(bodyRoot, 0.76, 0.10, 0.18, 0, 1.12, 1.98, COLOR_IRON);
    // Fluted tarnished chrome radiator grille shell
    addPartBox(bodyRoot, 0.78, 0.74, 0.11, 0, 0.78, 2.13, COLOR_CHROME_TARNISHED);
    for (const gx of [-0.26, -0.13, 0, 0.13, 0.26]) {
      addPartBox(bodyRoot, 0.038, 0.66, 0.05, gx, 0.78, 2.19, COLOR_RUST_DARK);
    }

    if (spec.hasEngine) {
      // Cast-iron inline-6 engine block, ribbed valve cover, exhaust manifold, fan, air cleaner & battery
      addPartBox(bodyRoot, 0.42, 0.44, 0.92, 0, 0.70, 1.32, COLOR_STEEL_GREASY);
      addPartBox(bodyRoot, 0.32, 0.18, 0.88, 0, 1.00, 1.32, COLOR_RUST_MID);
      // 6 spark-plug/cylinder bosses & exhaust header pipe
      for (let ci = 0; ci < 6; ci++) {
        addPartCyl(bodyRoot, 0.025, 0.025, 0.09, 6, 0.08, 1.12, 0.96 + ci * 0.14, COLOR_WHITEWALL_DIRTY);
      }
      addPartCyl(bodyRoot, 0.055, 0.055, 0.86, 6, -0.26, 0.86, 1.32, COLOR_RUST_LIGHT, Math.PI * 0.5, 0, 0);
      // Round air cleaner drum & battery box
      addPartCyl(bodyRoot, 0.16, 0.16, 0.12, 10, 0.22, 1.06, 1.24, COLOR_IRON);
      addPartBox(bodyRoot, 0.24, 0.22, 0.28, -0.44, 0.76, 1.02, COLOR_IRON);
      // Cooling fan blades & radiator upper hose
      addPartBox(bodyRoot, 0.42, 0.07, 0.03, 0, 0.84, 1.84, COLOR_RUST_DARK, 0, 0, 0.35);
      addPartBox(bodyRoot, 0.42, 0.07, 0.03, 0, 0.84, 1.84, COLOR_RUST_DARK, 0, 0, -1.2);
      addPartCyl(bodyRoot, 0.035, 0.035, 0.28, 6, 0, 1.02, 1.84, COLOR_TIRE, Math.PI * 0.5, 0, 0);
    } else {
      // Hollowed-out empty engine bay with rusted motor mounts & dangling hose
      addPartBox(bodyRoot, 0.18, 0.10, 0.24, -0.36, 0.46, 1.32, COLOR_RUST_DARK);
      addPartBox(bodyRoot, 0.18, 0.10, 0.24, 0.36, 0.46, 1.32, COLOR_RUST_DARK);
      addPartCyl(bodyRoot, 0.03, 0.03, 0.55, 6, -0.22, 0.68, 1.10, COLOR_TIRE, 0.5, 0, 0.4);
    }

    // Hood side skirts & hinged top hood panel (closed, propped open at 42°, or completely removed!)
    if (spec.hoodMode !== 'missing') {
      for (const side of [-1, 1] as const) {
        addPartBox(bodyRoot, 0.05, 0.56, 1.32, side * 0.62, 0.74, 1.38, bodyHex);
        // Side louvered vent slots
        addPartBox(bodyRoot, 0.03, 0.04, 0.68, side * 0.65, 0.88, 1.40, COLOR_RUST_DARK);
        addPartBox(bodyRoot, 0.03, 0.04, 0.68, side * 0.65, 0.78, 1.40, COLOR_RUST_DARK);
      }
      const hoodPivot = new THREE.Group();
      hoodPivot.position.set(0, 1.08, 0.72);
      if (spec.hoodMode === 'propped') {
        hoodPivot.rotation.x = -0.74; // Propped wide open (~42°)
        // Rusty iron prop rod holding hood up!
        addPartCyl(bodyRoot, 0.018, 0.018, 0.92, 5, 0.46, 1.24, 1.66, COLOR_RUST_MID, -0.18, 0, 0.08);
      }
      addPartBox(hoodPivot, 1.26, 0.09, 1.36, 0, 0.03, 0.68, bodyHex);
      addPartBox(hoodPivot, 1.06, 0.07, 1.28, 0, 0.09, 0.66, rustHex); // sun-bleached rust roof of hood
      addPartBox(hoodPivot, 0.04, 0.06, 0.30, 0, 0.14, 1.24, COLOR_CHROME_TARNISHED);
      bodyRoot.add(hoodPivot);
    }

    // --- D. Sweeping Vintage Fenders, Running Boards, Bumpers & Headlamps ---
    const fenderShape = new THREE.Shape();
    fenderShape.moveTo(2.06, 0.34);
    fenderShape.lineTo(1.86, 0.26);
    fenderShape.absarc(1.40, 0.37, 0.45, -0.16, Math.PI + 0.14, false);
    fenderShape.lineTo(0.84, 0.25);
    fenderShape.lineTo(-0.84, 0.25);
    fenderShape.absarc(-1.38, 0.37, 0.45, -0.14, Math.PI + 0.16, false);
    fenderShape.lineTo(-1.86, 0.26);
    fenderShape.lineTo(-2.06, 0.33);
    fenderShape.lineTo(-2.04, 0.50);
    fenderShape.bezierCurveTo(-1.82, 1.12, -0.92, 1.12, -0.74, 0.38);
    fenderShape.lineTo(0.76, 0.38);
    fenderShape.bezierCurveTo(0.94, 1.12, 1.84, 1.12, 2.06, 0.48);
    fenderShape.closePath();

    const fenderGeoL = paintGeometryVertexColor(
      track(
        new THREE.ExtrudeGeometry(fenderShape, {
          depth: 0.20,
          bevelEnabled: false,
          curveSegments: 9,
        })
      ),
      bodyHex
    );
    fenderGeoL.translate(0, 0, -0.10);
    fenderGeoL.rotateY(-Math.PI / 2);

    const fenderGeoR = paintGeometryVertexColor(
      track(
        new THREE.ExtrudeGeometry(fenderShape, {
          depth: 0.20,
          bevelEnabled: false,
          curveSegments: 9,
        })
      ),
      spec.mismatchDoorHex ? COLOR_PRIMER : bodyHex
    );
    fenderGeoR.translate(0, 0, -0.10);
    fenderGeoR.rotateY(-Math.PI / 2);

    const fmL = new THREE.Mesh(fenderGeoL, salvagePropMat);
    fmL.position.set(-0.86, 0, 0);
    bodyRoot.add(fmL);
    const fmR = new THREE.Mesh(fenderGeoR, salvagePropMat);
    fmR.position.set(0.86, 0, 0);
    bodyRoot.add(fmR);

    // Bumpers (optionally bent & hanging down on one end!)
    const fBumpRoll = spec.tiltedBumper ? 0.16 : 0;
    const fBumpY = spec.tiltedBumper ? 0.31 : 0.36;
    addPartBox(bodyRoot, 1.94, 0.13, 0.09, 0, fBumpY, 2.28, COLOR_CHROME_TARNISHED, 0, 0, fBumpRoll);
    addPartBox(bodyRoot, 1.94, 0.13, 0.09, 0, 0.36, -2.26, COLOR_CHROME_TARNISHED, 0, 0, spec.tiltedBumper ? -0.07 : 0);

    // Bullet headlamps (one optionally missing/dangling!)
    for (const side of [-1, 1] as const) {
      if (spec.missingHeadlampSide === side) {
        // Dangling busted headlamp bucket on a twisted bracket
        addPartCyl(bodyRoot, 0.11, 0.06, 0.22, 8, side * 0.68, 0.72, 2.02, COLOR_RUST_MID, Math.PI * 0.5 + 0.55, 0, 0.3 * side);
      } else {
        addPartCyl(bodyRoot, 0.12, 0.06, 0.23, 8, side * 0.66, 0.87, 1.98, COLOR_CHROME_TARNISHED, Math.PI * 0.5, 0, 0);
        addPartCyl(bodyRoot, 0.10, 0.10, 0.04, 8, side * 0.66, 0.87, 2.10, 0x3b4448, Math.PI * 0.5, 0, 0);
      }
    }

    // --- E. Cabin Body Shell, Detailed Interior (Seats, Springs, Dashboard, Steering Wheel) & Doors ---
    const cabinBackZ = isPickup ? -0.45 : isCoupe ? -0.95 : isVan ? -2.22 : -1.24;
    const floorLen = 0.68 - cabinBackZ;
    const floorMidZ = (0.68 + cabinBackZ) * 0.5;
    addPartBox(bodyRoot, 1.34, 0.05, floorLen, 0, 0.42, floorMidZ, COLOR_RUST_DARK);

    // Walnut dashboard, broken instrument dials, steering column, wheel & gear shift lever
    addPartBox(bodyRoot, 1.24, 0.24, 0.20, 0, 1.07, 0.50, 0x4b2c1a);
    addPartCyl(bodyRoot, 0.022, 0.024, 0.50, 6, 0.35, 0.96, 0.39, COLOR_CHROME_TARNISHED, -0.74, 0, 0);
    addPartTorus(bodyRoot, 0.18, 0.02, 5, 10, 0.35, 1.16, 0.18, 0x3a2417, Math.PI * 0.5 - 0.74, 0, 0);
    addPartCyl(bodyRoot, 0.015, 0.015, 0.56, 5, 0.02, 0.74, 0.26, COLOR_IRON, -0.25, 0, 0.1);
    addPartCyl(bodyRoot, 0.036, 0.036, 0.04, 6, 0.04, 1.02, 0.19, 0x1e1b18);

    // Front bench seat + torn upholstery with exposed rusty coil springs!
    addPartBox(bodyRoot, 1.22, 0.18, 0.44, 0, 0.67, -0.02, spec.seatHex);
    addPartBox(bodyRoot, 1.18, 0.46, 0.12, 0, 0.96, -0.22, spec.seatHex, -0.14, 0, 0);
    for (const sx of [-0.34, -0.18, 0.24]) {
      addPartTorus(bodyRoot, 0.045, 0.012, 4, 7, sx, 0.78, 0.04, COLOR_SPRING, Math.PI * 0.4, 0, 0);
    }

    // Rear bench seat on sedans/taxis
    if (!isPickup && !isCoupe && !isVan) {
      addPartBox(bodyRoot, 1.22, 0.20, 0.46, 0, 0.68, -0.84, spec.seatHex);
      addPartBox(bodyRoot, 1.18, 0.50, 0.12, 0, 1.00, -1.06, spec.seatHex, -0.15, 0, 0);
    }

    // Hinged Front Doors (left = +X driver, right = -X passenger)
    const addHingedDoor = (side: -1 | 1, hingeZ: number, doorLen: number, openRad: number, doorColor: number) => {
      const dg = new THREE.Group();
      dg.position.set(side * 0.70, 0, hingeZ);
      dg.rotation.y = side * openRad;
      addPartBox(dg, 0.06, 0.70, doorLen, 0, 0.79, -doorLen * 0.5, doorColor);
      addPartBox(dg, 0.025, 0.56, doorLen - 0.08, -side * 0.035, 0.79, -doorLen * 0.5, spec.seatHex);
      addPartBox(dg, 0.035, 0.04, doorLen - 0.04, side * 0.032, 1.07, -doorLen * 0.5, COLOR_CHROME_TARNISHED);
      // Window frame surround
      addPartBox(dg, 0.04, 0.52, 0.06, 0, 1.40, -0.04, doorColor);
      addPartBox(dg, 0.04, 0.52, 0.06, 0, 1.40, -doorLen + 0.04, doorColor);
      addPartBox(dg, 0.05, 0.06, doorLen, 0, 1.66, -doorLen * 0.5, doorColor);
      if (openRad < 0.15) {
        addPartBox(dg, 0.018, 0.44, doorLen - 0.14, 0, 1.40, -doorLen * 0.5, 0, 0, 0, 0, crackedGlassMat);
      }
      bodyRoot.add(dg);
    };

    const driverDoorColor = spec.mismatchDoorHex ?? bodyHex;
    addHingedDoor(1, 0.60, 0.84, spec.openDriverDoorRad, driverDoorColor);
    addHingedDoor(-1, 0.60, 0.84, spec.openPassDoorRad, bodyHex);

    // Cabin rear walls, greenhouse, roof & archetype-specific rear structures
    if (isPickup) {
      // Pickup cab back wall + visor + roof
      addPartBox(bodyRoot, 1.44, 1.24, 0.08, 0, 1.06, -0.45, bodyHex);
      addPartBox(bodyRoot, 0.92, 0.38, 0.03, 0, 1.42, -0.45, 0, 0, 0, 0, crackedGlassMat);
      addPartBox(bodyRoot, 1.50, 0.08, 1.18, 0, 1.72, 0.08, bodyHex);
      addPartBox(bodyRoot, 1.26, 0.06, 0.96, 0, 1.78, 0.08, rustHex);
      addPartBox(bodyRoot, 1.46, 0.05, 0.26, 0, 1.66, 0.66, bodyHex, 0.25, 0, 0); // sun visor

      // Wooden stake-side pickup bed packed with salvage scrap, barrels & pipes!
      addPartBox(bodyRoot, 1.54, 0.08, 1.88, 0, 0.64, -1.44, COLOR_WOOD_SLAT);
      for (const side of [-1, 1] as const) {
        addPartBox(bodyRoot, 0.08, 0.42, 1.88, side * 0.74, 0.88, -1.44, bodyHex);
        // Wooden stake slats rising above bed sides
        for (const sz of [-0.62, -1.42, -2.22]) {
          addPartBox(bodyRoot, 0.06, 0.68, 0.07, side * 0.74, 1.30, sz, COLOR_WOOD_SLAT);
        }
        addPartBox(bodyRoot, 0.05, 0.11, 1.82, side * 0.74, 1.32, -1.44, COLOR_WOOD_SLAT);
        addPartBox(bodyRoot, 0.05, 0.11, 1.82, side * 0.74, 1.54, -1.44, COLOR_WOOD_SLAT);
      }
      // Sagging half-open tailgate
      addPartBox(bodyRoot, 1.48, 0.42, 0.07, 0, 0.76, -2.44, bodyHex, -0.82, 0, 0);
      // Cargo inside pickup bed: rusty barrel, wooden crate, spare tire, steel pipes!
      addPartCyl(bodyRoot, 0.26, 0.26, 0.78, 8, -0.32, 1.06, -1.04, COLOR_RUST_MID);
      addPartBox(bodyRoot, 0.56, 0.44, 0.56, 0.34, 0.90, -1.16, COLOR_WOOD_SLAT, 0, 0.18, 0);
      addPartTorus(bodyRoot, 0.26, 0.09, 6, 12, 0.18, 0.94, -1.86, COLOR_TIRE, 0.5, 0.2, 0.4);
      addPartCyl(bodyRoot, 0.04, 0.04, 2.05, 6, -0.36, 1.24, -1.62, COLOR_RUST_DARK, Math.PI * 0.5 - 0.16, 0.12, 0);
      addPartCyl(bodyRoot, 0.035, 0.035, 1.95, 6, -0.22, 1.28, -1.68, COLOR_STEEL_GREASY, Math.PI * 0.5 - 0.12, 0.06, 0);
    } else if (isVan) {
      // High-roof 1930s streamliner delivery van body with crooked open rear cargo doors!
      for (const side of [-1, 1] as const) {
        addPartBox(bodyRoot, 0.08, 1.56, 2.04, side * 0.78, 1.24, -1.24, bodyHex);
        addPartBox(bodyRoot, 0.06, 0.36, 1.92, side * 0.80, 0.62, -1.24, rustHex);
      }
      // Tall rounded van roof spanning cab & cargo bay
      addPartBox(bodyRoot, 1.62, 0.10, 2.86, 0, 2.04, -0.84, bodyHex);
      addPartBox(bodyRoot, 1.38, 0.12, 2.64, 0, 2.13, -0.84, rustHex);
      // Twin crooked rear cargo doors swung unevenly open!
      const doorL = new THREE.Group();
      doorL.position.set(-0.76, 1.22, -2.24);
      doorL.rotation.y = -1.75;
      addPartBox(doorL, 0.72, 1.46, 0.07, 0.36, 0, 0, bodyHex);
      bodyRoot.add(doorL);

      const doorR = new THREE.Group();
      doorR.position.set(0.76, 1.22, -2.24);
      doorR.rotation.y = 0.88;
      addPartBox(doorR, 0.72, 1.46, 0.07, -0.36, 0, 0, COLOR_PRIMER);
      bodyRoot.add(doorR);

      // Cargo spilling inside the dark van interior
      addPartBox(bodyRoot, 0.64, 0.52, 0.62, -0.28, 0.72, -1.55, COLOR_WOOD_SLAT, 0, 0.14, 0);
      addPartBox(bodyRoot, 0.54, 0.44, 0.52, 0.28, 0.68, -1.85, COLOR_WOOD_SLAT, 0, -0.22, 0.08);
      addPartCyl(bodyRoot, 0.22, 0.22, 0.64, 8, -0.18, 1.26, -1.48, COLOR_COPPER, 0, 0, 0.2);
      addPartTorus(bodyRoot, 0.26, 0.09, 6, 12, 0.24, 1.10, -1.32, COLOR_TIRE, 0.4, 0.5, 0);
    } else {
      // Sedan, Taxi, or Coupe upper greenhouse + rear bustle trunk
      const rearDoorZ = isCoupe ? -0.92 : -1.24;
      if (!isCoupe) {
        // Rear quarter panels / rear doors (leave left rear door missing on taxis for extra wreck detail!)
        addPartBox(bodyRoot, 0.06, 0.70, 0.84, 0.70, 0.79, -0.72, bodyHex);
        if (!isTaxi) {
          addPartBox(bodyRoot, 0.06, 0.70, 0.84, -0.70, 0.79, -0.72, bodyHex);
        }
        // B & C pillars
        for (const side of [-1, 1] as const) {
          addPartBox(bodyRoot, 0.045, 0.54, 0.08, side * 0.70, 1.42, -0.26, bodyHex);
          addPartBox(bodyRoot, 0.05, 0.56, 0.14, side * 0.70, 1.42, -1.16, bodyHex, 0.22, 0, 0);
        }
      } else {
        for (const side of [-1, 1] as const) {
          addPartBox(bodyRoot, 0.06, 0.68, 0.42, side * 0.70, 0.79, -0.68, bodyHex);
          addPartBox(bodyRoot, 0.05, 0.56, 0.14, side * 0.70, 1.42, -0.88, bodyHex, 0.22, 0, 0);
        }
      }

      // Rear bulkhead + bustle trunk deck
      addPartBox(bodyRoot, 1.38, 0.70, 0.09, 0, 0.79, rearDoorZ, bodyHex);
      const trunkLen = isCoupe ? 1.12 : 0.84;
      const trunkMidZ = rearDoorZ - trunkLen * 0.5;
      addPartBox(bodyRoot, 1.40, 0.64, trunkLen, 0, 0.74, trunkMidZ, bodyHex);
      addPartBox(bodyRoot, 1.32, 0.14, trunkLen - 0.08, 0, 1.12, trunkMidZ + 0.04, rustHex, -0.22, 0, 0);

      // Roof crown with dusty rust-burned top
      const roofLen = isCoupe ? 1.32 : 1.64;
      const roofMidZ = isCoupe ? -0.14 : -0.30;
      addPartBox(bodyRoot, 1.50, 0.07, roofLen, 0, 1.73, roofMidZ, bodyHex);
      addPartBox(bodyRoot, 1.24, 0.06, roofLen - 0.24, 0, 1.79, roofMidZ, rustHex);

      // Rear continental spare mount (sometimes bare bracket!)
      if (!isCoupe) {
        addPartTorus(bodyRoot, 0.24, 0.08, 6, 12, 0, 0.82, -2.14, COLOR_TIRE, -0.18, 0, 0);
      }

      // Busted crooked TAXI roof sign + faded checker belt stripe
      if (isTaxi) {
        addPartBox(bodyRoot, 0.54, 0.18, 0.22, 0.04, 1.88, 0.16, 0xd4a437, 0.12, 0.22, -0.18);
        for (const side of [-1, 1] as const) {
          for (let ci = 0; ci < 6; ci++) {
            addPartBox(
              bodyRoot,
              0.02,
              0.07,
              0.12,
              side * 0.735,
              1.02,
              0.42 - ci * 0.24,
              ci % 2 === 0 ? 0x1a1a1a : 0xdccbb0
            );
          }
        }
      }
    }

    // A-pillars & windshield (either dusty intact glass or broken/missing pane leaving jagged frame + wipers!)
    for (const side of [-1, 1] as const) {
      addPartBox(bodyRoot, 0.045, 0.56, 0.07, side * 0.70, 1.42, 0.56, bodyHex, -0.28, 0, 0);
    }
    addPartBox(bodyRoot, 0.035, 0.50, 0.04, 0, 1.42, 0.56, COLOR_CHROME_TARNISHED, -0.28, 0, 0);
    if (!spec.brokenWindshield) {
      addPartBox(bodyRoot, 1.28, 0.46, 0.02, 0, 1.42, 0.56, 0, -0.28, 0, 0, crackedGlassMat);
    } else {
      // Only half windshield glass remains; other half shattered away!
      addPartBox(bodyRoot, 0.58, 0.42, 0.02, -0.32, 1.42, 0.56, 0, -0.28, 0, 0, crackedGlassMat);
      // Twisted wiper blade sticking out
      addPartBox(bodyRoot, 0.02, 0.30, 0.02, 0.28, 1.26, 0.62, COLOR_RUST_DARK, -0.28, 0, 0.45);
    }

    // Bake the entire car into 1-2 ultra-fast Lambert draw calls
    const bakedParts = bakeVintageCarGroup(carTemp, carGeos, regGeo);
    for (const part of bakedParts) {
      const m = new THREE.Mesh(part.geo, part.mat);
      m.receiveShadow = true;
      targetParent.add(m);
    }

    // Register watertight box shadow casters (hull + upper cabin + propped hood)
    const carLen = isVan ? 5.1 : isPickup ? 4.85 : 4.55;
    const hullH = isVan ? 1.85 : 0.92;
    pushBoxShadow(casters, occList, spec.wx, spec.baseY + bodyLift + hullH * 0.5 + 0.16, spec.wz, 1.85, hullH, carLen, 0, spec.yaw, 0);
    if (!isVan) {
      const cabD = isPickup ? 1.25 : isCoupe ? 1.45 : 1.75;
      const cabOffZ = isPickup ? 0.08 : -0.28;
      const cwX = spec.wx + Math.sin(spec.yaw) * cabOffZ;
      const cwZ = spec.wz + Math.cos(spec.yaw) * cabOffZ;
      pushBoxShadow(casters, occList, cwX, spec.baseY + bodyLift + 1.44, cwZ, 1.46, 0.66, cabD, 0, spec.yaw, 0);
    }

    // Accurate rotated OBB collider (keeps walking tight & clean around the car!)
    colliders.push(
      localRotatedBoxToWorldOBB(
        spec.wx,
        spec.wz,
        spec.yaw,
        0,
        0,
        1.14,
        carLen * 0.5 + 0.12,
        spec.baseY + bodyLift + (isVan ? 2.25 : 1.95),
        spec.baseY - 0.2
      )
    );

    // Optional hand-painted rustic price stake pitched in the dirt right beside the car!
    if (spec.priceText) {
      const sOffX = 1.45;
      const sOffZ = 1.65;
      const cosY = Math.cos(spec.yaw);
      const sinY = Math.sin(spec.yaw);
      const sx = spec.wx + sOffX * cosY + sOffZ * sinY;
      const sz = spec.wz - sOffX * sinY + sOffZ * cosY;
      const postH = 1.18;
      addWorldBox(signBakeGroup, signTmpGeos, casters, occList, sx, spec.baseY + postH * 0.5, sz, 0.08, postH, 0.08, agedWoodMat, 3, true, 0, spec.yaw + 0.2, 0.06);
      const boardMat = getPriceSignMat(spec.priceText);
      const boardGeo = new THREE.BoxGeometry(0.92, 0.46, 0.045);
      signTmpGeos.push(boardGeo);
      const board = new THREE.Mesh(boardGeo, boardMat);
      board.position.set(sx, spec.baseY + postH + 0.04, sz);
      board.rotation.order = 'YXZ';
      board.rotation.set(-0.08, spec.yaw + 0.35, 0.05);
      board.receiveShadow = true;
      signBakeGroup.add(board);
    }
  };

  // =========================================================================
  // 4. Detailed Junk Pile, Engine Block, Hoist & Market Stall Prop Builders
  // =========================================================================
  const addPropBox = (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    w: number,
    h: number,
    d: number,
    hex: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = paintGeometryVertexColor(new THREE.BoxGeometry(w, h, d), hex);
    propGeos.push(g);
    const m = new THREE.Mesh(g, salvagePropMat);
    m.position.set(wx, wy, wz);
    if (rx || ry || rz) {
      m.rotation.order = 'YXZ';
      m.rotation.set(rx, ry, rz);
    }
    propGroup.add(m);
  };

  const addPropCyl = (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    rt: number,
    rb: number,
    h: number,
    segs: number,
    hex: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = paintGeometryVertexColor(new THREE.CylinderGeometry(rt, rb, h, segs), hex);
    propGeos.push(g);
    const m = new THREE.Mesh(g, salvagePropMat);
    m.position.set(wx, wy, wz);
    if (rx || ry || rz) {
      m.rotation.order = 'YXZ';
      m.rotation.set(rx, ry, rz);
    }
    propGroup.add(m);
  };

  const addPropTorus = (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    r: number,
    tube: number,
    rSegs: number,
    tSegs: number,
    hex: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = paintGeometryVertexColor(new THREE.TorusGeometry(r, tube, rSegs, tSegs), hex);
    propGeos.push(g);
    const m = new THREE.Mesh(g, salvagePropMat);
    m.position.set(wx, wy, wz);
    if (rx || ry || rz) {
      m.rotation.order = 'YXZ';
      m.rotation.set(rx, ry, rz);
    }
    propGroup.add(m);
  };

  /** Adds a detailed cast-iron engine block (with valve cover, headers, pulley, flywheel & oil pan). */
  const addDetailedEngineBlock = (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    yaw: number,
    onPallet: boolean
  ) => {
    const eg = new THREE.Group();
    eg.position.set(wx, wy, wz);
    eg.rotation.y = yaw;
    let y0 = 0;
    if (onPallet) {
      addPropBox(eg, propGeos, 0, 0.07, 0, 1.05, 0.14, 1.05, COLOR_WOOD_SLAT);
      y0 = 0.14;
    }
    // Oil pan + main cast block + cylinder head + valve cover
    addPropBox(eg, propGeos, 0, y0 + 0.12, 0, 0.36, 0.18, 0.72, COLOR_IRON);
    addPropBox(eg, propGeos, 0, y0 + 0.38, 0, 0.44, 0.38, 0.84, COLOR_STEEL_GREASY);
    addPropBox(eg, propGeos, 0, y0 + 0.64, 0, 0.34, 0.16, 0.80, COLOR_RUST_MID);
    // Exhaust manifold header & intake pipes
    addPropCyl(eg, propGeos, -0.26, y0 + 0.50, 0, 0.055, 0.055, 0.76, 6, COLOR_RUST_LIGHT, Math.PI * 0.5, 0, 0);
    // Front crank pulley + fan belt + rear toothed flywheel
    addPropCyl(eg, propGeos, 0, y0 + 0.30, 0.46, 0.12, 0.12, 0.07, 8, COLOR_IRON, Math.PI * 0.5, 0, 0);
    addPropCyl(eg, propGeos, 0, y0 + 0.54, 0.45, 0.07, 0.07, 0.06, 8, COLOR_CHROME_TARNISHED, Math.PI * 0.5, 0, 0);
    addPropCyl(eg, propGeos, 0, y0 + 0.32, -0.45, 0.22, 0.22, 0.08, 10, COLOR_RUST_DARK, Math.PI * 0.5, 0, 0);
    // Carburetor & round air filter
    addPropCyl(eg, propGeos, 0.16, y0 + 0.78, 0.04, 0.14, 0.14, 0.10, 8, COLOR_BRASS);
    propGroup.add(eg);
  };

  /** Adds a detailed ribbed 55-gallon steel oil drum (standing or tipped on its side). */
  const addOilDrum = (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    hex: number,
    tipped: boolean,
    yaw: number
  ) => {
    const dg = new THREE.Group();
    dg.position.set(wx, wy + (tipped ? 0.29 : 0.45), wz);
    dg.rotation.order = 'YXZ';
    dg.rotation.set(tipped ? Math.PI * 0.5 : 0, yaw, 0);
    addPropCyl(dg, propGeos, 0, 0, 0, 0.29, 0.29, 0.90, 10, hex);
    for (const ry of [-0.26, 0.26]) {
      addPropTorus(dg, propGeos, 0, ry, 0, 0.292, 0.018, 5, 10, COLOR_RUST_DARK, Math.PI * 0.5, 0, 0);
    }
    addPropCyl(dg, propGeos, 0.12, 0.46, 0.06, 0.035, 0.035, 0.04, 6, COLOR_IRON);
    propGroup.add(dg);
  };

  /** Adds a spoked vintage wooden wagon/artillery wheel or large iron flywheel. */
  const addSpokedWheel = (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    wx: number,
    wy: number,
    wz: number,
    radius: number,
    hex: number,
    rx: number,
    ry: number,
    rz: number
  ) => {
    const wg = new THREE.Group();
    wg.position.set(wx, wy, wz);
    wg.rotation.order = 'YXZ';
    wg.rotation.set(rx, ry, rz);
    addPropTorus(wg, propGeos, 0, 0, 0, radius, radius * 0.09, 6, 14, hex, 0, 0, 0);
    addPropCyl(wg, propGeos, 0, 0, 0, radius * 0.18, radius * 0.18, 0.12, 8, COLOR_IRON, Math.PI * 0.5, 0, 0);
    for (let s = 0; s < 4; s++) {
      addPropBox(wg, propGeos, 0, 0, 0, radius * 1.9, 0.04, 0.04, hex, 0, 0, (s * Math.PI) / 4);
    }
    propGroup.add(wg);
  };

  /** Adds a detailed multi-layered junk & scrap-iron mound (tires, corrugated sheets, I-beams, drums, salvaged car hoods/fenders, crates, gears, boilers!). */
  const addDetailedScrapHeap = (
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    baseY: number,
    wz: number,
    radius: number,
    height: number,
    localRng: () => number
  ) => {
    const scrapPalette = [
      COLOR_RUST_DARK,
      COLOR_RUST_MID,
      COLOR_RUST_LIGHT,
      COLOR_STEEL_GREASY,
      COLOR_PRIMER,
      0x4e5c58, // oxidized patina steel
      0x6b3a2c, // faded barn red scrap
      0x8b6e3c, // weathered ochre tin
    ];

    // 1. Irregular packed scrap-earth & rusted-plate core mound (ground-anchored, zero floating!)
    const coreLayers = 3;
    for (let l = 0; l < coreLayers; l++) {
      const f = 1 - l * 0.28;
      const lw = radius * 1.62 * f;
      const ld = radius * 1.54 * f;
      const lh = height * (0.34 - l * 0.04);
      const ly = baseY + lh * 0.5 + l * height * 0.25;
      addPropBox(
        propGroup,
        propGeos,
        wx + (localRng() - 0.5) * 0.35,
        ly,
        wz + (localRng() - 0.5) * 0.35,
        lw,
        lh,
        ld,
        l === 0 ? 0x4c4034 : COLOR_RUST_DARK,
        (localRng() - 0.5) * 0.12,
        localRng() * Math.PI,
        (localRng() - 0.5) * 0.12
      );
    }

    // 2. Tilted corrugated metal panels & salvaged car hoods/doors jutting out of the pile
    const sheetCount = 7;
    for (let i = 0; i < sheetCount; i++) {
      const ang = (i / sheetCount) * Math.PI * 2 + localRng() * 0.5;
      const dist = radius * (0.28 + localRng() * 0.52);
      const shW = 0.95 + localRng() * 1.15;
      const shD = 0.75 + localRng() * 0.85;
      const py = baseY + height * (0.28 + localRng() * 0.54);
      const col = scrapPalette[Math.floor(localRng() * scrapPalette.length)];
      addPropBox(
        propGroup,
        propGeos,
        wx + Math.cos(ang) * dist,
        py,
        wz + Math.sin(ang) * dist,
        shW,
        0.055,
        shD,
        col,
        0.35 + localRng() * 0.55,
        ang + localRng() * 0.8,
        (localRng() - 0.5) * 0.65
      );
    }

    // 3. Criss-crossed rusted I-beams, iron pipes & axle shafts poking dramatically out of the mound
    const beamCount = 7;
    for (let i = 0; i < beamCount; i++) {
      const ang = localRng() * Math.PI * 2;
      const dist = radius * (0.15 + localRng() * 0.45);
      const bLen = 1.8 + localRng() * 2.1;
      const py = baseY + height * (0.35 + localRng() * 0.52);
      if (i % 2 === 0) {
        addPropBox(
          propGroup,
          propGeos,
          wx + Math.cos(ang) * dist,
          py,
          wz + Math.sin(ang) * dist,
          0.14,
          0.14,
          bLen,
          COLOR_RUST_MID,
          0.25 + localRng() * 0.45,
          ang,
          (localRng() - 0.5) * 0.3
        );
      } else {
        addPropCyl(
          propGroup,
          propGeos,
          wx + Math.cos(ang) * dist,
          py,
          wz + Math.sin(ang) * dist,
          0.055,
          0.055,
          bLen,
          6,
          COLOR_STEEL_GREASY,
          Math.PI * 0.35 + localRng() * 0.3,
          ang,
          0
        );
      }
    }

    // 4. Half-buried & stacked bald tires + spoked wheels
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + localRng() * 0.4;
      const dist = radius * (0.48 + localRng() * 0.38);
      const ty = baseY + 0.22 + localRng() * height * 0.45;
      addPropTorus(
        propGroup,
        propGeos,
        wx + Math.cos(ang) * dist,
        ty,
        wz + Math.sin(ang) * dist,
        0.30,
        0.10,
        6,
        12,
        COLOR_TIRE,
        localRng() * Math.PI,
        ang,
        localRng() * 0.7
      );
    }
    addSpokedWheel(
      propGroup,
      propGeos,
      wx + radius * 0.52,
      baseY + 0.58,
      wz - radius * 0.35,
      0.54,
      COLOR_WOOD_SLAT,
      0.26,
      0.7,
      0.15
    );
    addSpokedWheel(
      propGroup,
      propGeos,
      wx - radius * 0.32,
      baseY + height * 0.72,
      wz + radius * 0.25,
      0.42,
      COLOR_RUST_DARK,
      1.15,
      -0.4,
      0.3
    );

    // 5. Dented oil drums, copper boiler tank, salvaged chrome radiator grille & smashed crates
    addOilDrum(propGroup, propGeos, wx - radius * 0.58, baseY, wz + radius * 0.42, 0x3b4d44, true, localRng() * Math.PI);
    addOilDrum(propGroup, propGeos, wx + radius * 0.46, baseY, wz + radius * 0.56, COLOR_RUST_MID, false, localRng() * Math.PI);
    // Oxidized copper boiler tank resting high on the heap
    addPropCyl(
      propGroup,
      propGeos,
      wx + 0.22,
      baseY + height * 0.72,
      wz - 0.18,
      0.32,
      0.32,
      1.15,
      10,
      COLOR_COPPER,
      Math.PI * 0.5 - 0.24,
      localRng() * Math.PI,
      0
    );
    // Salvaged fluted car grille leaning prominently against the side
    const grAng = localRng() * Math.PI * 2;
    addPropBox(
      propGroup,
      propGeos,
      wx + Math.cos(grAng) * radius * 0.68,
      baseY + 0.48,
      wz + Math.sin(grAng) * radius * 0.68,
      0.74,
      0.78,
      0.11,
      COLOR_CHROME_TARNISHED,
      -0.34,
      grAng,
      0.12
    );
    // Smashed wooden shipping crates & coil springs
    for (let c = 0; c < 3; c++) {
      const ca = localRng() * Math.PI * 2;
      const cd = radius * (0.45 + localRng() * 0.4);
      addPropBox(
        propGroup,
        propGeos,
        wx + Math.cos(ca) * cd,
        baseY + 0.34 + c * 0.26,
        wz + Math.sin(ca) * cd,
        0.64,
        0.48,
        0.58,
        COLOR_WOOD_SLAT,
        (localRng() - 0.5) * 0.35,
        ca,
        (localRng() - 0.5) * 0.35
      );
    }

    // Watertight moonlight shadow caster + tight collider matching heap silhouette
    pushBoxShadow(casters, occList, wx, baseY + height * 0.44, wz, radius * 1.55, height * 0.88, radius * 1.55);
    addWorldAabbCollider(wx, wz, radius * 0.88, radius * 0.88, baseY + height, baseY - 0.2);
  };

  /** Adds a weathered trestle market display table stocked with themed salvage curiosities. */
  const addMarketTable = (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    baseY: number,
    wz: number,
    len: number,
    yaw: number,
    theme: 'engines' | 'curios' | 'hardware' | 'wheels'
  ) => {
    const tblW = 1.25;
    const tblH = 0.86;
    // Table plank top & sturdy X-trestle legs (textured aged wood)
    addWorldBox(bakeGroup, tmpGeos, casters, occList, wx, baseY + tblH, wz, len, 0.08, tblW, agedWoodMat, 4, true, 0, yaw, 0);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (const end of [-1, 1] as const) {
      const lx = end * (len * 0.42);
      const px = wx + lx * cosY;
      const pz = wz - lx * sinY;
      addWorldBox(bakeGroup, tmpGeos, casters, occList, px, baseY + tblH * 0.5, pz, 0.14, tblH, tblW - 0.16, darkTimberMat, 3, true, 0, yaw, 0);
    }
    // Lower storage shelf
    addWorldBox(bakeGroup, tmpGeos, casters, occList, wx, baseY + 0.26, wz, len - 0.2, 0.06, tblW - 0.24, agedWoodMat, 4, false, 0, yaw, 0);

    // Rich themed junk goods arranged on top & lower shelf
    const tg = new THREE.Group();
    tg.position.set(wx, baseY + tblH + 0.04, wz);
    tg.rotation.y = yaw;
    const count = Math.max(3, Math.floor(len / 0.85));
    for (let i = 0; i < count; i++) {
      const lx = -len * 0.42 + (i + 0.5) * ((len * 0.84) / count);
      const lz = ((i % 2) - 0.5) * 0.28;
      if (theme === 'engines') {
        if (i % 2 === 0) {
          addPropBox(tg, propGeos, lx, 0.16, lz, 0.38, 0.30, 0.34, COLOR_STEEL_GREASY, 0, i * 0.4, 0);
          addPropCyl(tg, propGeos, lx + 0.06, 0.36, lz, 0.09, 0.09, 0.12, 8, COLOR_BRASS);
        } else {
          // Brass headlamp bucket + chrome radiator cap + gear
          addPropCyl(tg, propGeos, lx, 0.14, lz, 0.14, 0.08, 0.24, 8, COLOR_CHROME_TARNISHED, Math.PI * 0.5, 0.5, 0);
          addPropTorus(tg, propGeos, lx + 0.20, 0.05, -lz, 0.14, 0.035, 5, 10, COLOR_RUST_MID, Math.PI * 0.5, 0, 0);
        }
      } else if (theme === 'curios') {
        if (i % 3 === 0) {
          // Galvanized milk can
          addPropCyl(tg, propGeos, lx, 0.22, lz, 0.13, 0.16, 0.44, 8, COLOR_CHROME_TARNISHED);
          addPropCyl(tg, propGeos, lx, 0.48, lz, 0.08, 0.11, 0.12, 8, COLOR_RUST_LIGHT);
        } else if (i % 3 === 1) {
          // Vintage wooden radio cabinet / crate & brass oil lantern
          addPropBox(tg, propGeos, lx, 0.18, lz, 0.40, 0.34, 0.28, 0x5c3622, 0, 0.2, 0);
          addPropCyl(tg, propGeos, lx + 0.24, 0.14, -lz, 0.08, 0.10, 0.26, 7, COLOR_BRASS);
        } else {
          // Oxidized copper kettle / enamel washtub
          addPropCyl(tg, propGeos, lx, 0.14, lz, 0.24, 0.20, 0.24, 10, COLOR_COPPER);
        }
      } else if (theme === 'hardware') {
        // Wooden parts bin + coil springs + cast-iron gears + toolboxes
        addPropBox(tg, propGeos, lx, 0.12, lz, 0.44, 0.22, 0.36, i % 2 === 0 ? COLOR_WOOD_SLAT : 0x6b2f24, 0, (i - 1) * 0.15, 0);
        addPropCyl(tg, propGeos, lx + 0.04, 0.28, lz, 0.08, 0.08, 0.16, 7, COLOR_RUST_MID);
      } else {
        // Chrome hubcaps, steering wheels & gauges
        addPropCyl(tg, propGeos, lx, 0.06, lz, 0.18, 0.20, 0.08, 10, COLOR_CHROME_TARNISHED);
        addPropTorus(tg, propGeos, lx, 0.06, -lz, 0.20, 0.024, 5, 10, 0x452b1a, Math.PI * 0.5, 0, 0);
      }
      // Wooden crate tucked on lower shelf
      if (i % 2 === 0) {
        addPropBox(tg, propGeos, lx, -0.44, 0, 0.54, 0.36, 0.48, COLOR_WOOD_SLAT, 0, 0.1 * i, 0);
      }
    }
    propGroup.add(tg);

    colliders.push(
      localRotatedBoxToWorldOBB(wx, wz, yaw, 0, 0, len * 0.5 + 0.08, tblW * 0.5 + 0.08, baseY + 1.45, baseY - 0.1)
    );
  };

  /**
   * Adds a bustling rustic flea-market trestle table with a faded draped cloth runner,
   * stacked rummage crates underneath, and varied detailed antiques & curiosities on top.
   */
  const addFleaMarketTable = (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    baseY: number,
    wz: number,
    len: number,
    yaw: number,
    clothHex: number | null,
    style: 'antiques' | 'books_luggage' | 'glass_kitchen' | 'auto_bricabrac' | 'radios_music'
  ) => {
    const tblW = 1.18;
    const tblH = 0.84;
    // Weathered plank table top & folding sawhorse/trestle legs
    addWorldBox(bakeGroup, tmpGeos, casters, occList, wx, baseY + tblH, wz, len, 0.075, tblW, agedWoodMat, 4, true, 0, yaw, 0);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (const end of [-1, 1] as const) {
      const lx = end * (len * 0.41);
      const px = wx + lx * cosY;
      const pz = wz - lx * sinY;
      addWorldBox(bakeGroup, tmpGeos, casters, occList, px, baseY + tblH * 0.5, pz, 0.12, tblH, tblW - 0.16, darkTimberMat, 3, true, 0, yaw, 0);
    }

    const tg = new THREE.Group();
    tg.position.set(wx, baseY + tblH + 0.038, wz);
    tg.rotation.y = yaw;

    // Optional faded dusty cloth drape hanging over front/back edges (offset cleanly proud of tabletop!)
    if (clothHex !== null) {
      addPropBox(tg, propGeos, 0, 0.012, 0, len - 0.12, 0.024, tblW + 0.04, clothHex);
      addPropBox(tg, propGeos, 0, -0.17, tblW * 0.5 + 0.022, len - 0.14, 0.36, 0.025, clothHex);
      addPropBox(tg, propGeos, 0, -0.17, -(tblW * 0.5 + 0.022), len - 0.14, 0.36, 0.025, clothHex);
    }

    const yTop = clothHex !== null ? 0.024 : 0.0;
    const slots = Math.max(4, Math.floor(len / 0.72));
    for (let i = 0; i < slots; i++) {
      const lx = -len * 0.44 + (i + 0.5) * ((len * 0.88) / slots);
      const lz = ((i % 3) - 1) * 0.24;

      if (style === 'radios_music') {
        if (i % 3 === 0) {
          // Antique brass-horn gramophone / phonograph!
          addPropBox(tg, propGeos, lx, yTop + 0.11, lz, 0.34, 0.22, 0.34, 0x56311d, 0, 0.25, 0);
          addPropCyl(tg, propGeos, lx, yTop + 0.23, lz, 0.13, 0.13, 0.02, 10, 0x1a1a1d);
          addPropCyl(tg, propGeos, lx + 0.05, yTop + 0.42, lz - 0.04, 0.20, 0.035, 0.36, 10, COLOR_BRASS, -0.58, 0.35, 0.25);
        } else if (i % 3 === 1) {
          // 1930s cathedral wooden radio with glowing-amber dial bezel
          addPropBox(tg, propGeos, lx, yTop + 0.18, lz, 0.32, 0.36, 0.24, 0x4b2919, 0, -0.22, 0);
          addPropCyl(tg, propGeos, lx, yTop + 0.36, lz, 0.15, 0.15, 0.24, 10, 0x4b2919, Math.PI * 0.5, -0.22, 0);
          addPropBox(tg, propGeos, lx, yTop + 0.15, lz + 0.125, 0.14, 0.09, 0.02, 0xd8bd86);
        } else {
          // Stack of vinyl/shellac record sleeves + brass trumpet/bugle
          addPropBox(tg, propGeos, lx, yTop + 0.06, lz, 0.32, 0.12, 0.32, 0x7d6b52, 0, 0.18, 0);
          addPropCyl(tg, propGeos, lx, yTop + 0.17, lz, 0.09, 0.025, 0.42, 8, COLOR_BRASS, 0.1, 0.4, Math.PI * 0.48);
        }
      } else if (style === 'books_luggage') {
        if (i % 3 === 0) {
          // Vintage leather suitcase with brass latches
          addPropBox(tg, propGeos, lx, yTop + 0.12, lz, 0.52, 0.24, 0.36, 0x613a23, 0, 0.22, 0);
          addPropBox(tg, propGeos, lx - 0.14, yTop + 0.14, lz + 0.185, 0.06, 0.06, 0.02, COLOR_BRASS);
          addPropBox(tg, propGeos, lx + 0.14, yTop + 0.14, lz + 0.185, 0.06, 0.06, 0.02, COLOR_BRASS);
        } else if (i % 3 === 1) {
          // Messy stacked hardcover books in varied dusty bindings
          const bookCols = [0x6e2b22, 0x2c474e, 0x7b6334, 0x48382c];
          for (let b = 0; b < 4; b++) {
            addPropBox(tg, propGeos, lx + (b - 1.5) * 0.015, yTop + 0.03 + b * 0.062, lz, 0.26, 0.056, 0.20, bookCols[b], 0, (b - 1.5) * 0.24, 0);
          }
        } else {
          // Leaning gilded antique picture frame + brass oil lamp
          addPropBox(tg, propGeos, lx, yTop + 0.24, lz - 0.06, 0.36, 0.44, 0.04, COLOR_BRASS, -0.26, 0.15, 0);
          addPropBox(tg, propGeos, lx, yTop + 0.24, lz - 0.035, 0.28, 0.36, 0.02, 0x7d725e, -0.26, 0.15, 0);
        }
      } else if (style === 'glass_kitchen') {
        if (i % 3 === 0) {
          // Cluster of dusty green/amber/blue glass bottles & mason jars
          addPropCyl(tg, propGeos, lx - 0.10, yTop + 0.14, lz, 0.05, 0.055, 0.28, 7, 0x3b6852);
          addPropCyl(tg, propGeos, lx + 0.04, yTop + 0.11, lz + 0.08, 0.045, 0.05, 0.22, 7, 0x9b6428);
          addPropCyl(tg, propGeos, lx + 0.12, yTop + 0.16, lz - 0.05, 0.052, 0.056, 0.32, 7, 0x3d5c72);
        } else if (i % 3 === 1) {
          // Stacked enamel bowls & copper teapot
          addPropCyl(tg, propGeos, lx, yTop + 0.08, lz, 0.18, 0.13, 0.16, 10, 0xc9bca4);
          addPropCyl(tg, propGeos, lx + 0.18, yTop + 0.12, -lz * 0.5, 0.11, 0.14, 0.22, 8, COLOR_COPPER);
        } else {
          // Ceramic stoneware crock / milk jug & brass candlestick
          addPropCyl(tg, propGeos, lx, yTop + 0.18, lz, 0.12, 0.15, 0.36, 8, 0x9e8b70);
          addPropCyl(tg, propGeos, lx, yTop + 0.38, lz, 0.08, 0.10, 0.08, 8, 0x5c3824);
        }
      } else if (style === 'auto_bricabrac') {
        if (i % 3 === 0) {
          // Chrome hubcaps & vintage enamel license plates / tin signs
          addPropCyl(tg, propGeos, lx, yTop + 0.05, lz, 0.19, 0.20, 0.07, 10, COLOR_CHROME_TARNISHED, 0.12, 0.3, 0);
          addPropBox(tg, propGeos, lx + 0.16, yTop + 0.12, -lz, 0.32, 0.18, 0.025, 0xb68632, -0.32, -0.2, 0);
        } else if (i % 3 === 1) {
          // Rusted open red toolbox overflowing with wrenches & brass gauges
          addPropBox(tg, propGeos, lx, yTop + 0.11, lz, 0.44, 0.22, 0.24, 0x762d22, 0, 0.16, 0);
          addPropCyl(tg, propGeos, lx + 0.05, yTop + 0.24, lz, 0.07, 0.07, 0.06, 8, COLOR_BRASS);
        } else {
          // Vintage oil cans + brass klaxon horn + coil spring
          addPropCyl(tg, propGeos, lx - 0.10, yTop + 0.13, lz, 0.075, 0.075, 0.26, 8, 0x8e3b26);
          addPropCyl(tg, propGeos, lx + 0.10, yTop + 0.12, lz + 0.05, 0.07, 0.07, 0.24, 8, 0x355849);
          addPropTorus(tg, propGeos, lx + 0.06, yTop + 0.06, -lz, 0.12, 0.028, 5, 10, COLOR_RUST_MID, Math.PI * 0.5, 0, 0);
        }
      } else {
        // Mixed antiques: mantel clock, brass lantern, wooden trinket chest & ceramic vase
        if (i % 3 === 0) {
          addPropBox(tg, propGeos, lx, yTop + 0.16, lz, 0.36, 0.32, 0.20, 0x52301d, 0, 0.12, 0);
          addPropCyl(tg, propGeos, lx, yTop + 0.18, lz + 0.105, 0.09, 0.09, 0.02, 10, 0xe0d2b6, Math.PI * 0.5, 0, 0);
        } else if (i % 3 === 1) {
          addPropCyl(tg, propGeos, lx, yTop + 0.16, lz, 0.09, 0.11, 0.32, 8, COLOR_BRASS);
          addPropBox(tg, propGeos, lx + 0.20, yTop + 0.09, -lz * 0.6, 0.28, 0.18, 0.22, 0x6e472b, 0, -0.3, 0);
        } else {
          addPropCyl(tg, propGeos, lx, yTop + 0.17, lz, 0.07, 0.12, 0.34, 8, 0x456266);
          addPropBox(tg, propGeos, lx - 0.14, yTop + 0.06, lz + 0.14, 0.24, 0.12, 0.24, 0x8a6d48, 0, 0.28, 0);
        }
      }

      // Rummage crates & cardboard boxes tucked beneath the table!
      if (i % 2 === 0) {
        addPropBox(
          tg,
          propGeos,
          lx,
          -tblH + 0.22,
          (i % 4 === 0 ? 0.12 : -0.10),
          0.54,
          0.42,
          0.48,
          i % 4 === 0 ? COLOR_WOOD_SLAT : 0x8d724e,
          0,
          (i - 2) * 0.14,
          0
        );
      }
    }
    propGroup.add(tg);

    colliders.push(
      localRotatedBoxToWorldOBB(wx, wz, yaw, 0, 0, len * 0.5 + 0.08, tblW * 0.5 + 0.08, baseY + 1.40, baseY - 0.1)
    );
  };

  /** Adds a heavy timber A-frame chain hoist with iron beam & suspended cast-iron engine block! */
  const addTimberEngineHoist = (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    baseY: number,
    wz: number,
    spanW: number,
    hoistH: number,
    yaw: number,
    engineY: number
  ) => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toW = (lx: number, lz: number): [number, number] => [
      wx + lx * cosY + lz * sinY,
      wz - lx * sinY + lz * cosY,
    ];

    // Heavy overhead I-beam / timber girder
    addWorldBox(bakeGroup, tmpGeos, casters, occList, wx, baseY + hoistH, wz, spanW + 0.7, 0.28, 0.28, darkTimberMat, 5, true, 0, yaw, 0);
    // Twin A-frame leg pairs at ±spanW/2
    for (const side of [-1, 1] as const) {
      const lx = side * (spanW * 0.5);
      for (const legSgn of [-1, 1] as const) {
        const [px, pz] = toW(lx, legSgn * 0.62);
        addWorldBox(
          bakeGroup,
          tmpGeos,
          casters,
          occList,
          px,
          baseY + hoistH * 0.5,
          pz,
          0.20,
          hoistH + 0.15,
          0.20,
          darkTimberMat,
          4,
          true,
          legSgn * 0.26,
          yaw,
          0
        );
      }
      const [bx, bz] = toW(lx, 0);
      addWorldBox(bakeGroup, tmpGeos, casters, occList, bx, baseY + 0.12, bz, 0.24, 0.24, 2.55, darkTimberMat, 4, true, 0, yaw, 0);
      colliders.push(
        localRotatedBoxToWorldOBB(bx, bz, yaw, 0, 0, 0.28, 1.32, baseY + hoistH, baseY - 0.1)
      );
    }

    // Iron chain trolley, pulley block, hanging chain & suspended cast-iron engine block
    const chainLen = Math.max(0.4, baseY + hoistH - 0.25 - (engineY + 0.78));
    addPropBox(propGroup, propGeos, wx, baseY + hoistH - 0.24, wz, 0.34, 0.22, 0.36, COLOR_IRON, 0, yaw, 0);
    addPropCyl(propGroup, propGeos, wx, engineY + 0.78 + chainLen * 0.5, wz, 0.032, 0.032, chainLen, 6, COLOR_RUST_DARK);
    addDetailedEngineBlock(propGroup, propGeos, wx, engineY, wz, yaw + 0.3, false);
  };

  /** Adds a wooden tire rack lined with bald & dirty whitewall tires. */
  const addTireRack = (
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    occList: StaticOccluderRecord[],
    wx: number,
    baseY: number,
    wz: number,
    len: number,
    yaw: number
  ) => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const rackH = 2.05;
    for (const end of [-1, 1] as const) {
      const px = wx + end * (len * 0.48) * cosY;
      const pz = wz - end * (len * 0.48) * sinY;
      addWorldBox(bakeGroup, tmpGeos, casters, occList, px, baseY + rackH * 0.5, pz, 0.16, rackH, 0.78, darkTimberMat, 3, true, 0, yaw, 0);
    }
    for (const ty of [0.34, 1.24]) {
      for (const zOff of [-0.26, 0.26]) {
        const rx = wx + zOff * sinY;
        const rz = wz + zOff * cosY;
        addWorldBox(bakeGroup, tmpGeos, casters, occList, rx, baseY + ty, rz, len, 0.09, 0.09, agedWoodMat, 3, false, 0, yaw, 0);
      }
    }
    const rg = new THREE.Group();
    rg.position.set(wx, baseY, wz);
    rg.rotation.y = yaw;
    const tireCount = Math.floor((len - 0.5) / 0.29);
    for (const tierY of [0.64, 1.54]) {
      for (let ti = 0; ti < tireCount; ti++) {
        if ((ti + (tierY > 1 ? 2 : 0)) % 7 === 0) continue; // occasional empty gap for lived-in authenticity!
        const lx = -(len - 0.65) * 0.5 + ti * 0.29;
        addPropTorus(rg, propGeos, lx, tierY, 0, 0.29, 0.10, 6, 12, COLOR_TIRE, 0, Math.PI * 0.5, 0);
        if (ti % 3 === 0) {
          addPropTorus(rg, propGeos, lx + 0.055, tierY, 0, 0.24, 0.025, 4, 10, COLOR_WHITEWALL_DIRTY, 0, Math.PI * 0.5, 0);
        }
      }
    }
    propGroup.add(rg);
    colliders.push(
      localRotatedBoxToWorldOBB(wx, wz, yaw, 0, 0, len * 0.5 + 0.1, 0.48, baseY + rackH, baseY - 0.1)
    );
  };

  // =========================================================================
  // 5. Pennant & Festoon String-Light Catenary Collector (1 single draw call for all pennants!)
  // =========================================================================
  const pennantPos: number[] = [];
  const pennantNorm: number[] = [];
  const pennantCol: number[] = [];
  const pennantFlutter: number[] = [];
  const _pennantColor = new THREE.Color();
  const PENNANT_HEXES = [
    0x9d3b2c, // faded barn crimson
    0xc4953f, // dusty mustard ochre
    0x3b686b, // weathered turquoise
    0xc9bca1, // sun-bleached cream
    0xa95a2b, // burnt sienna orange
    0x4b5c43, // faded sage olive
  ];
  let pennantColorCursor = 0;

  const festoonGroup = new THREE.Group();
  const festoonGeos: THREE.BufferGeometry[] = [];

  const addPennantAndLightSpan = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    sag: number,
    withBulbs: boolean,
    withPennants = true
  ) => {
    const spanLen = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    const segs = Math.max(8, Math.round(spanLen / 1.4));

    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const droop = 4 * sag * t * (1 - t);
      pts.push(
        new THREE.Vector3(
          THREE.MathUtils.lerp(x0, x1, t),
          THREE.MathUtils.lerp(y0, y1, t) - droop,
          THREE.MathUtils.lerp(z0, z1, t)
        )
      );
    }

    // Dark braided rope line along the catenary
    const curve = new THREE.CatmullRomCurve3(pts);
    const ropeGeo = new THREE.TubeGeometry(curve, segs, 0.022, 4, false);
    festoonGeos.push(ropeGeo);
    festoonGroup.add(new THREE.Mesh(ropeGeo, darkIronMat));

    // Hanging weathered triangular cloth pennants
    if (withPennants) {
      const flagSpacing = 0.82;
      const flagCount = Math.max(4, Math.floor((spanLen - 0.8) / flagSpacing));
      const horizLen = Math.hypot(x1 - x0, z1 - z0) || 1;
      const tx = (x1 - x0) / horizLen;
      const tz = (z1 - z0) / horizLen;
      const nx = -tz;
      const nz = tx;

      for (let fi = 0; fi < flagCount; fi++) {
        const tMid = (fi + 0.5) / flagCount;
        const tL = Math.max(0.02, tMid - 0.28 / spanLen);
        const tR = Math.min(0.98, tMid + 0.28 / spanLen);
        const pL = curve.getPoint(tL);
        const pR = curve.getPoint(tR);
        const pMid = curve.getPoint(tMid);
        const dropH = 0.44 + (fi % 3) * 0.05;
        const pTipX = pMid.x;
        const pTipY = pMid.y - dropH;
        const pTipZ = pMid.z;

        const hex = PENNANT_HEXES[pennantColorCursor++ % PENNANT_HEXES.length];
        _pennantColor.setHex(hex);

        // Single triangle (DoubleSide material) with aFlutter = 0 along top rope, 1.0 at bottom tip!
        pennantPos.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z, pTipX, pTipY, pTipZ);
        pennantNorm.push(nx, 0.15, nz, nx, 0.15, nz, nx, 0.15, nz);
        pennantCol.push(
          _pennantColor.r,
          _pennantColor.g,
          _pennantColor.b,
          _pennantColor.r,
          _pennantColor.g,
          _pennantColor.b,
          _pennantColor.r * 0.86,
          _pennantColor.g * 0.86,
          _pennantColor.b * 0.86
        );
        pennantFlutter.push(0.0, 0.0, 1.0);
      }
    }

    // Warm Edison festoon string bulbs spaced along the span
    if (withBulbs) {
      const bulbCount = Math.max(3, Math.floor(spanLen / 3.2));
      for (let bi = 1; bi <= bulbCount; bi++) {
        const t = bi / (bulbCount + 1);
        const bp = curve.getPoint(t);
        const sockGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.08, 5);
        festoonGeos.push(sockGeo);
        const sock = new THREE.Mesh(sockGeo, darkIronMat);
        sock.position.set(bp.x, bp.y - 0.05, bp.z);
        festoonGroup.add(sock);

        const bGeo = new THREE.SphereGeometry(0.075, 6, 5);
        festoonGeos.push(bGeo);
        const bulb = new THREE.Mesh(bGeo, warmBulbMat);
        bulb.position.set(bp.x, bp.y - 0.14, bp.z);
        festoonGroup.add(bulb);
      }
    }
  };

  /** Helper: finalize a spatial chunk's baked meshes + static moonlight shadow volume. */
  const spatialChunks: SpatialChunk[] = [];
  const finalizeChunk = (
    name: string,
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    propGroup: THREE.Group,
    propGeos: THREE.BufferGeometry[],
    carGroup: THREE.Group,
    casters: StaticShadowCaster[],
    centerX: number,
    centerZ: number,
    radiusPad: number,
    maxVisibleDist?: number
  ) => {
    const chunkGroup = new THREE.Group();
    chunkGroup.name = name;

    const parts = bakeGroupToParts(bakeGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (const p of parts) {
      const m = new THREE.Mesh(p.geo, p.mat);
      m.receiveShadow = true;
      chunkGroup.add(m);
    }

    if (propGroup.children.length > 0) {
      const propParts = bakeVintageCarGroup(propGroup, propGeos, regGeo);
      for (const pp of propParts) {
        const m = new THREE.Mesh(pp.geo, pp.mat);
        m.receiveShadow = true;
        chunkGroup.add(m);
      }
    }

    if (carGroup.children.length > 0) {
      chunkGroup.add(carGroup);
    }

    group.add(chunkGroup);

    let shadowMesh: THREE.Mesh | null = null;
    if (casters.length > 0) {
      const sGeo = regGeo(buildStaticShadowVolumeGeometry(casters));
      shadowMesh = new THREE.Mesh(sGeo, shadowPlaceholderMat);
      shadowMesh.frustumCulled = false;
      shadowVolumeGroup.add(shadowMesh);
    }

    spatialChunks.push({
      group: chunkGroup,
      shadowMesh,
      centerX,
      centerZ,
      radiusPad,
      maxVisibleDist,
    });
  };

  // =========================================================================
  // 6. CHUNK A: GRAND SALVAGE BARN & CENTRAL EAST COURTYARD
  //    Barn: x in [-64, -40], dz in [-12, +12]
  //    East Courtyard & Gate: x in [-94.8, -64], dz in [-24.5, +24.5]
  // =========================================================================
  {
    const bake = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const props = new THREE.Group();
    const propGeos: THREE.BufferGeometry[] = [];
    const cars = new THREE.Group();
    const casters: StaticShadowCaster[] = [];
    const occs: StaticOccluderRecord[] = [];
    const Z0 = SALVAGE_CENTER_Z;

    // --- A1. Compacted Dusty Yard Apron across entire East Complex ---
    addWorldBox(bake, tmpGeos, casters, occs, -65.65, 0.0, Z0, 58.3, 0.05, 90.0, dustyYardMat, 12, false);

    // --- A2. Walkable Grand Salvage Barn (x in [-64, -40], dz in [-12, +12]) ---
    const bMinX = -64.0;
    const bMaxX = -40.0;
    const bMidX = -52.0; // 24m wide E-W
    const bHalfZ = 12.0; // 24m wide N-S
    const wallT = 0.36;
    const eaveY = 5.4;

    // Stone rubble foundation plinth + raised dusty wooden plank barn floor (top y = 0.16)
    addWorldBox(bake, tmpGeos, casters, occs, bMidX, 0.07, Z0, 24.4, 0.14, 24.4, stonePlinthMat, 8, false);
    addWorldBox(bake, tmpGeos, casters, occs, bMidX, BARN_FLOOR_Y - 0.05, Z0, 24.0, 0.10, 24.0, agedWoodMat, 6, false);

    // Gentle wooden threshold ramps into all 4 open barn doorways (West, East Back, North & South)
    // West main entrance ramp (x in [-65.6, -64.0], dz in [-3.5, +3.5])
    addWorldBox(bake, tmpGeos, casters, occs, -64.8, 0.085, Z0, 1.65, 0.08, 7.0, agedWoodMat, 4, false, 0, 0, 0.085);
    // East back doorway ramp leading straight out to E.T.'s broken spaceship (x in [-40.0, -38.4], dz in [-2.1, +2.1])
    addWorldBox(bake, tmpGeos, casters, occs, -39.2, 0.085, Z0, 1.65, 0.08, 4.2, agedWoodMat, 4, false, 0, 0, -0.085);
    // North & South passage ramps (x in [-56.2, -51.4], dz = ±12.8)
    addWorldBox(bake, tmpGeos, casters, occs, -53.8, 0.085, Z0 - 12.8, 4.8, 0.08, 1.65, agedWoodMat, 4, false, 0.085, 0, 0);
    addWorldBox(bake, tmpGeos, casters, occs, -53.8, 0.085, Z0 + 12.8, 4.8, 0.08, 1.65, agedWoodMat, 4, false, -0.085, 0, 0);

    // Barn West Wall (x = -64.0) with wide 6.8m x 4.6m open double doorway (dz in [-3.4, +3.4])
    const addBarnWallSeg = (wx: number, wy: number, wz: number, w: number, h: number, d: number, withCol = true) => {
      addWorldBox(bake, tmpGeos, casters, occs, wx, wy, wz, w, h, d, barnRedMat, 5, true);
      if (withCol) addWorldAabbCollider(wx, wz, w * 0.5 + 0.08, d * 0.5 + 0.08, wy + h * 0.5, BARN_FLOOR_Y - 0.1);
    };
    addBarnWallSeg(bMinX, BARN_FLOOR_Y + (eaveY - BARN_FLOOR_Y) * 0.5, Z0 - 7.7, wallT, eaveY - BARN_FLOOR_Y, 8.6);
    addBarnWallSeg(bMinX, BARN_FLOOR_Y + (eaveY - BARN_FLOOR_Y) * 0.5, Z0 + 7.7, wallT, eaveY - BARN_FLOOR_Y, 8.6);
    // Lintel above West doorway
    addBarnWallSeg(bMinX, 4.6 + (eaveY - 4.6) * 0.5, Z0, wallT, eaveY - 4.6, 6.8, false);
    // Faded cream trim framing the big open West barn doorway
    addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.21, 2.38, Z0 - 3.45, 0.10, 4.5, 0.24, fadedTrimMat, 4, false);
    addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.21, 2.38, Z0 + 3.45, 0.10, 4.5, 0.24, fadedTrimMat, 4, false);
    addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.21, 4.66, Z0, 0.12, 0.24, 7.2, fadedTrimMat, 4, false);

    // Overhead iron sliding-door rail & twin massive X-braced red barn doors rolled wide open!
    addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.34, 4.86, Z0, 0.12, 0.14, 15.6, darkIronMat, 4, true);
    for (const sgn of [-1, 1] as const) {
      const doorZ = Z0 + sgn * 5.6;
      addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.30, 2.40, doorZ, 0.14, 4.42, 3.55, barnRedMat, 4, true);
      // Cream X-bracing trim offset proudly off the sliding door face (zero coplanar!)
      addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.39, 2.40, doorZ - 1.66, 0.06, 4.42, 0.20, fadedTrimMat, 3, false);
      addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.39, 2.40, doorZ + 1.66, 0.06, 4.42, 0.20, fadedTrimMat, 3, false);
      addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.39, 4.50, doorZ, 0.06, 0.20, 3.52, fadedTrimMat, 3, false);
      addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.39, 0.30, doorZ, 0.06, 0.20, 3.52, fadedTrimMat, 3, false);
      addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.40, 2.40, doorZ, 0.05, 0.18, 4.65, fadedTrimMat, 3, false, 0.88, 0, 0);
      addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.40, 2.40, doorZ, 0.05, 0.18, 4.65, fadedTrimMat, 3, false, -0.88, 0, 0);
    }

    // Barn East Back Wall with a 4.0m x 3.4m open back doorway (dz in [-2.0, +2.0]) leading straight out back!
    addBarnWallSeg(bMaxX, BARN_FLOOR_Y + (eaveY - BARN_FLOOR_Y) * 0.5, Z0 - 7.0, wallT, eaveY - BARN_FLOOR_Y, 10.0);
    addBarnWallSeg(bMaxX, BARN_FLOOR_Y + (eaveY - BARN_FLOOR_Y) * 0.5, Z0 + 7.0, wallT, eaveY - BARN_FLOOR_Y, 10.0);
    addBarnWallSeg(bMaxX, 3.56 + (eaveY - 3.56) * 0.5, Z0, wallT, eaveY - 3.56, 4.0, false);
    addWorldBox(bake, tmpGeos, casters, occs, bMaxX + 0.21, 1.86, Z0 - 2.05, 0.08, 3.42, 0.20, fadedTrimMat, 3, false);
    addWorldBox(bake, tmpGeos, casters, occs, bMaxX + 0.21, 1.86, Z0 + 2.05, 0.08, 3.42, 0.20, fadedTrimMat, 3, false);
    addWorldBox(bake, tmpGeos, casters, occs, bMaxX + 0.21, 3.62, Z0, 0.10, 0.22, 4.4, fadedTrimMat, 3, false);
    addGooseneckLamp(bake, tmpGeos, bMaxX + 0.18, 3.85, Z0, 1, 0, true, 10, 16);

    // Barn North & South Side Walls with wide 4.8m x 3.8m walk-through doorways at x in [-56.2, -51.4]
    // Trimmed cleanly between inner faces of West (-63.82) & East (-40.18) walls for zero corner overlap!
    for (const sgn of [-1, 1] as const) {
      const wz = Z0 + sgn * bHalfZ;
      // West segment: x in [-63.82, -56.2] (len 7.62)
      addBarnWallSeg(-60.01, BARN_FLOOR_Y + (eaveY - BARN_FLOOR_Y) * 0.5, wz, 7.62, eaveY - BARN_FLOOR_Y, wallT);
      // East segment: x in [-51.4, -40.18] (len 11.22), with open barn window cutouts!
      addBarnWallSeg(-45.79, BARN_FLOOR_Y + 0.95, wz, 11.22, 1.90, wallT);
      addBarnWallSeg(-45.79, 3.70 + (eaveY - 3.70) * 0.5, wz, 11.22, eaveY - 3.70, wallT, false);
      for (const px of [-50.5, -45.79, -41.08]) {
        addBarnWallSeg(px, 2.88, wz, 1.80, 1.64, wallT);
      }
      // Door lintel above North/South passage
      addBarnWallSeg(-53.8, 3.96 + (eaveY - 3.96) * 0.5, wz, 4.8, eaveY - 3.96, wallT, false);
      // Trim posts
      addWorldBox(bake, tmpGeos, casters, occs, -56.25, 2.06, wz + sgn * 0.21, 0.22, 3.84, 0.08, fadedTrimMat, 3, false);
      addWorldBox(bake, tmpGeos, casters, occs, -51.35, 2.06, wz + sgn * 0.21, 0.22, 3.84, 0.08, fadedTrimMat, 3, false);
      addWorldBox(bake, tmpGeos, casters, occs, -53.8, 4.02, wz + sgn * 0.21, 5.2, 0.22, 0.10, fadedTrimMat, 3, false);
    }

    // Gambrel Roof Slopes (2 pitches each side, thick watertight slabs + matching rotated shadow casters!)
    const roofLenX = 25.4;
    // Lower steep slope: from (dz=±12.4, y=5.15) to (dz=±7.2, y=9.45)
    const lowSpanZ = 5.2;
    const lowRiseY = 4.30;
    const lowLen = Math.hypot(lowSpanZ, lowRiseY) + 0.35;
    const lowAng = Math.atan2(lowRiseY, lowSpanZ); // ~0.691 rad
    const lowMidZ = 9.8;
    const lowMidY = 7.30;

    // Upper gentler slope: from (dz=±7.2, y=9.45) to ridge (dz=0, y=11.85)
    const upSpanZ = 7.2;
    const upRiseY = 2.40;
    const upLen = Math.hypot(upSpanZ, upRiseY) + 0.32;
    const upAng = Math.atan2(upRiseY, upSpanZ); // ~0.322 rad
    const upMidZ = 3.6;
    const upMidY = 10.65;

    for (const sgn of [-1, 1] as const) {
      addWorldBox(bake, tmpGeos, casters, occs, bMidX, lowMidY, Z0 + sgn * lowMidZ, roofLenX, 0.24, lowLen, corrugatedTinMat, 8, true, sgn * lowAng, 0, 0);
      addWorldBox(bake, tmpGeos, casters, occs, bMidX, upMidY, Z0 + sgn * upMidZ, roofLenX, 0.24, upLen, rustedTinMat, 8, true, sgn * upAng, 0, 0);
    }
    // Ridge cap beam + projecting West hay-hood boom & rusty iron pulley!
    addWorldBox(bake, tmpGeos, casters, occs, bMidX, 11.96, Z0, roofLenX + 0.3, 0.30, 0.48, darkTimberMat, 6, true);
    addWorldBox(bake, tmpGeos, casters, occs, bMinX - 1.45, 11.55, Z0, 3.1, 0.26, 0.26, darkTimberMat, 4, true);
    addWorldBox(bake, tmpGeos, casters, occs, bMinX - 1.20, 11.85, Z0, 2.8, 0.22, 2.2, rustedTinMat, 4, true);
    addPropCyl(props, propGeos, bMinX - 2.65, 11.12, Z0, 0.16, 0.16, 0.08, 8, COLOR_RUST_DARK, 0, 0, Math.PI * 0.5);
    addPropCyl(props, propGeos, bMinX - 2.65, 9.75, Z0, 0.024, 0.024, 2.6, 5, 0x9b8662);

    // West & East Gambrel Gable End Walls (single exact pentagonal contour flush from eaveY = 5.40 -> ridge = 11.85)
    for (const wx of [bMinX, bMaxX]) {
      const gShape = new THREE.Shape();
      gShape.moveTo(-12.0, 0);
      gShape.lineTo(12.0, 0);
      gShape.lineTo(7.2, 4.05);
      gShape.lineTo(0, 6.45);
      gShape.lineTo(-7.2, 4.05);
      gShape.closePath();
      const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: wallT, bevelEnabled: false });
      gGeo.translate(0, 0, -wallT * 0.5);
      gGeo.rotateY(Math.PI * 0.5);
      // Scale world UVs cleanly to match plank spacing
      const uvAttr = gGeo.attributes.uv;
      for (let i = 0; i < uvAttr.count; i++) {
        uvAttr.setXY(i, uvAttr.getX(i) / 5.0, uvAttr.getY(i) / 5.0);
      }
      tmpGeos.push(gGeo);
      const gm = new THREE.Mesh(gGeo, barnRedMat);
      gm.position.set(wx, eaveY, Z0);
      gm.receiveShadow = true;
      bake.add(gm);
      // Watertight shadow casters matching the gambrel gable silhouette cleanly
      pushBoxShadow(casters, occs, wx, eaveY + 2.02, Z0, wallT, 4.04, 16.0);
      pushGableShadow(casters, occs, wx, eaveY + 4.04, Z0, 14.4, 2.41, wallT, Math.PI * 0.5);
    }

    // West Gable Hayloft Shuttered Door + Hand-Painted Marquee Signboard (proud of wall -> zero coplanar!)
    addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.24, 8.35, Z0, 0.14, 2.2, 2.2, darkTimberMat, 4, true);
    addWorldBox(bake, tmpGeos, casters, occs, bMinX - 0.34, 8.35, Z0, 0.06, 2.34, 2.34, fadedTrimMat, 4, false);
    const barnSignMesh = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.55, 8.6), barnSignMat);
    tmpGeos.push(barnSignMesh.geometry as THREE.BufferGeometry);
    barnSignMesh.position.set(bMinX - 0.28, 6.25, Z0);
    barnSignMesh.receiveShadow = true;
    bake.add(barnSignMesh);

    // Crowning Louvered Barn Roof Cupola & Rusted Iron Weathervane
    addWorldBox(bake, tmpGeos, casters, occs, bMidX, 12.65, Z0, 3.0, 1.9, 3.0, barnRedMat, 4, true);
    for (const sgn of [-1, 1] as const) {
      addWorldBox(bake, tmpGeos, casters, occs, bMidX + sgn * 1.54, 12.75, Z0, 0.08, 1.15, 1.6, darkTimberMat, 3, false);
      addWorldBox(bake, tmpGeos, casters, occs, bMidX, 12.75, Z0 + sgn * 1.54, 1.6, 1.15, 0.08, darkTimberMat, 3, false);
    }
    const cupRoof = new THREE.ConeGeometry(2.55, 1.45, 4);
    cupRoof.rotateY(Math.PI * 0.25);
    tmpGeos.push(cupRoof);
    const cupMesh = new THREE.Mesh(cupRoof, rustedTinMat);
    cupMesh.position.set(bMidX, 14.28, Z0);
    cupMesh.receiveShadow = true;
    bake.add(cupMesh);
    pushBoxShadow(casters, occs, bMidX, 14.1, Z0, 2.6, 1.1, 2.6);
    // Weathervane rod & arrow
    addPropCyl(props, propGeos, bMidX, 15.55, Z0, 0.03, 0.03, 1.6, 6, COLOR_IRON);
    addPropBox(props, propGeos, bMidX, 16.05, Z0, 1.35, 0.14, 0.04, COLOR_RUST_LIGHT, 0, 0.45, 0);

    // Rain shelter covering the entire walkable Barn interior
    rainShelters.push({
      minX: bMinX - 0.6,
      maxX: bMaxX + 0.6,
      minY: 0,
      maxY: 12.0,
      minZ: Z0 - bHalfZ - 0.6,
      maxZ: Z0 + bHalfZ + 0.6,
    });
    skyObstacles.push({
      minX: bMinX - 1.0,
      maxX: bMaxX + 1.0,
      minZ: Z0 - bHalfZ - 1.0,
      maxZ: Z0 + bHalfZ + 1.0,
      minY: 0,
      maxY: 16.2,
    });

    // --- A3. Barn Interior Framing, Walkable East Parts Hayloft, Ramp, Fixed Ladder, Hoist Car & Rustic Sales Counter ---
    const BARN_LOFT_Y = 3.76; // Loft deck top (3.40m clear ground headroom below, >5.7m headroom on loft!)
    for (const bx of [-59.5, -53.8, -46.8]) {
      for (const sgn of [-1, 1] as const) {
        const pz = Z0 + sgn * 7.2;
        const postTop = bx === -46.8 ? 6.15 : 5.40;
        const postH = postTop - BARN_FLOOR_Y;
        addWorldBox(bake, tmpGeos, casters, occs, bx, BARN_FLOOR_Y + postH * 0.5, pz, 0.34, postH, 0.34, darkTimberMat, 4, true);
        addWorldAabbCollider(bx, pz, 0.24, 0.24, postTop, BARN_FLOOR_Y);
        // Diagonal timber knee braces up to rafters (raised cleanly at x=-46.8 for full loft headroom)
        addWorldBox(bake, tmpGeos, casters, occs, bx, postTop - 0.55, pz - sgn * 0.95, 0.22, 0.22, 2.1, darkTimberMat, 3, true, sgn * 0.68, 0, 0);
      }
      // Overhead cross-tie timber beam spanning high above floor (raised to y=6.15 at loft edge for >2.2m loft headroom!)
      addWorldBox(bake, tmpGeos, casters, occs, bx, bx === -46.8 ? 6.15 : 5.45, Z0, 0.28, 0.32, 14.8, darkTimberMat, 5, true);
    }

    // East Mezzanine Parts Hayloft (x in [-46.63, -40.18], top y = 3.76 -> flush against east face of -46.8 posts, zero overlap!)
    const loftDeckW = 6.45; // -46.63 .. -40.18
    const loftDeckX = -43.405;
    addWorldBox(bake, tmpGeos, casters, occs, loftDeckX, BARN_LOFT_Y - 0.10, Z0, loftDeckW, 0.20, 23.60, agedWoodMat, 6, true);
    // Heavy front header girder under west loft edge + 9 transverse floor joists + 4 grounded support posts
    addWorldBox(bake, tmpGeos, casters, occs, -46.50, BARN_LOFT_Y - 0.34, Z0, 0.26, 0.28, 23.60, darkTimberMat, 6, true);
    for (const jz of [-9.6, -7.2, -4.8, -2.4, 0.0, 2.4, 4.8, 7.2, 9.6]) {
      addWorldBox(bake, tmpGeos, casters, occs, -43.28, BARN_LOFT_Y - 0.30, Z0 + jz, 6.20, 0.20, 0.18, darkTimberMat, 5, false);
    }
    for (const spZ of [-11.55, -2.45, 2.45, 11.55]) {
      const sh = BARN_LOFT_Y - 0.48 - BARN_FLOOR_Y;
      addWorldBox(bake, tmpGeos, casters, occs, -46.50, BARN_FLOOR_Y + sh * 0.5, Z0 + spZ, 0.26, sh, 0.26, darkTimberMat, 4, true);
      addWorldAabbCollider(-46.50, Z0 + spZ, 0.20, 0.20, BARN_LOFT_Y, BARN_FLOOR_Y - 0.1);
    }

    // Grounded Loft Guardrails along west edge (x = -46.52), leaving clean openings for the ladder (dz in [-4.40, -3.20]) & ramp landing (dz in [-1.62, +0.22])!
    const addLoftRailSpan = (z0: number, z1: number) => {
      const span = z1 - z0;
      const zMid = (z0 + z1) * 0.5;
      addWorldBox(bake, tmpGeos, casters, occs, -46.52, BARN_LOFT_Y + 0.94, Z0 + zMid, 0.11, 0.10, span, darkTimberMat, 4, true);
      addWorldBox(bake, tmpGeos, casters, occs, -46.52, BARN_LOFT_Y + 0.48, Z0 + zMid, 0.09, 0.08, span, darkTimberMat, 4, false);
      const posts = Math.max(2, Math.round(span / 2.1));
      for (let pi = 0; pi <= posts; pi++) {
        const pz = Z0 + THREE.MathUtils.lerp(z0 + 0.06, z1 - 0.06, pi / posts);
        addWorldBox(bake, tmpGeos, casters, occs, -46.52, BARN_LOFT_Y + 0.47, pz, 0.11, 0.94, 0.11, darkTimberMat, 3, true);
      }
      addWorldAabbCollider(-46.52, Z0 + zMid, 0.14, span * 0.5, BARN_LOFT_Y + 1.35, BARN_LOFT_Y - 0.1);
    };
    addLoftRailSpan(-11.68, -4.40);
    addLoftRailSpan(-3.20, -1.62);
    addLoftRailSpan(0.22, 11.68);

    // Walkable Wooden Hayloft Ramp & Top Landing (x in [-48.65, -47.00], climbing South dz=+7.60 -> North dz=+0.20, landing dz in [-1.60, +0.20])
    const rampX = -47.825;
    const rampW = 1.65;
    const rampBotZ = 7.60;
    const rampTopZ = 0.20;
    const rampRun = rampBotZ - rampTopZ; // 7.40m
    const rampRise = BARN_LOFT_Y - BARN_FLOOR_Y; // 3.60m
    const rampLen = Math.hypot(rampRun, rampRise);
    const rampAng = Math.atan2(rampRise, rampRun); // ~0.453 rad (25.9 deg)
    const rampMidZ = (rampBotZ + rampTopZ) * 0.5;
    const rampMidY = (BARN_FLOOR_Y + BARN_LOFT_Y) * 0.5;

    // Inclined plank deck (top surface passes cleanly from (dz=+7.60, y=0.16) to (dz=+0.20, y=3.76))
    addWorldBox(bake, tmpGeos, casters, occs, rampX, rampMidY - 0.09 / Math.cos(rampAng), Z0 + rampMidZ, rampW, 0.18, rampLen, agedWoodMat, 6, true, rampAng, 0, 0);
    // Wooden anti-slip cleats proud of inclined ramp deck
    for (let ci = 1; ci <= 16; ci++) {
      const ct = ci / 17;
      const cz = THREE.MathUtils.lerp(rampBotZ, rampTopZ, ct);
      const cy = THREE.MathUtils.lerp(BARN_FLOOR_Y, BARN_LOFT_Y, ct) + 0.014;
      addWorldBox(bake, tmpGeos, casters, occs, rampX, cy, Z0 + cz, rampW - 0.14, 0.028, 0.075, darkTimberMat, 2, false, rampAng, 0, 0);
    }
    // Side timber stringers & sloped handrails with grounded balusters + vertical trestle posts
    for (const sgn of [-1, 1] as const) {
      const sx = rampX + sgn * (rampW * 0.5 - 0.06);
      addWorldBox(bake, tmpGeos, casters, occs, sx, rampMidY - 0.18, Z0 + rampMidZ, 0.12, 0.22, rampLen, darkTimberMat, 5, true, rampAng, 0, 0);
      addWorldBox(bake, tmpGeos, casters, occs, sx, rampMidY + 0.92, Z0 + rampMidZ, 0.10, 0.09, rampLen, darkTimberMat, 5, true, rampAng, 0, 0);
      addWorldBox(bake, tmpGeos, casters, occs, sx, rampMidY + 0.48, Z0 + rampMidZ, 0.07, 0.07, rampLen, darkTimberMat, 4, false, rampAng, 0, 0);
      for (let pi = 0; pi <= 4; pi++) {
        const pt = pi / 4;
        const pz = THREE.MathUtils.lerp(rampBotZ - 0.08, rampTopZ + 0.08, pt);
        const py = THREE.MathUtils.lerp(BARN_FLOOR_Y, BARN_LOFT_Y, pt);
        addWorldBox(bake, tmpGeos, casters, occs, sx, py + 0.46, Z0 + pz, 0.10, 0.94, 0.10, darkTimberMat, 3, true);
        if (pi >= 1) {
          const legH = Math.max(0.2, py - 0.24 - BARN_FLOOR_Y);
          addWorldBox(bake, tmpGeos, casters, occs, sx, BARN_FLOOR_Y + legH * 0.5, Z0 + pz, 0.16, legH, 0.16, darkTimberMat, 3, true);
        }
      }
    }
    // Top landing platform bridging cleanly from ramp top (dz=+0.20) onto the East loft deck (x=-46.63)!
    addWorldBox(bake, tmpGeos, casters, occs, -47.64, BARN_LOFT_Y - 0.10, Z0 - 0.70, 2.02, 0.20, 1.82, agedWoodMat, 5, true);
    addWorldBox(bake, tmpGeos, casters, occs, -48.56, BARN_FLOOR_Y + (BARN_LOFT_Y - 0.20 - BARN_FLOOR_Y) * 0.5, Z0 - 1.54, 0.20, BARN_LOFT_Y - 0.20 - BARN_FLOOR_Y, 0.20, darkTimberMat, 4, true);
    addWorldBox(bake, tmpGeos, casters, occs, -48.56, BARN_FLOOR_Y + (BARN_LOFT_Y - 0.20 - BARN_FLOOR_Y) * 0.5, Z0 + 0.12, 0.20, BARN_LOFT_Y - 0.20 - BARN_FLOOR_Y, 0.20, darkTimberMat, 4, true);
    addWorldAabbCollider(-48.56, Z0 - 1.54, 0.11, 0.11, BARN_LOFT_Y + 1.2, BARN_FLOOR_Y - 0.1);
    addWorldAabbCollider(-48.56, Z0 + 0.12, 0.11, 0.11, BARN_LOFT_Y + 1.2, BARN_FLOOR_Y - 0.1);
    // Landing guardrails on West (x=-48.58) and North (dz=-1.58) edges (East face open onto loft!)
    addWorldBox(bake, tmpGeos, casters, occs, -48.58, BARN_LOFT_Y + 0.94, Z0 - 0.70, 0.10, 0.10, 1.80, darkTimberMat, 3, true);
    addWorldBox(bake, tmpGeos, casters, occs, -48.58, BARN_LOFT_Y + 0.48, Z0 - 0.70, 0.08, 0.08, 1.80, darkTimberMat, 3, false);
    addWorldBox(bake, tmpGeos, casters, occs, -48.58, BARN_LOFT_Y + 0.47, Z0 - 1.56, 0.11, 0.94, 0.11, darkTimberMat, 3, true);
    addWorldBox(bake, tmpGeos, casters, occs, -47.55, BARN_LOFT_Y + 0.94, Z0 - 1.58, 2.06, 0.10, 0.10, darkTimberMat, 3, true);
    addWorldBox(bake, tmpGeos, casters, occs, -47.55, BARN_LOFT_Y + 0.48, Z0 - 1.58, 2.06, 0.08, 0.08, darkTimberMat, 3, false);
    addWorldBox(bake, tmpGeos, casters, occs, -47.55, BARN_LOFT_Y + 0.47, Z0 - 1.58, 0.11, 0.94, 0.11, darkTimberMat, 3, false);
    // Ramp & landing handrail colliders (leaving the 1.65m ramp chute & East landing opening 100% clear!)
    addWorldAabbCollider(-48.66, Z0 + rampMidZ, 0.08, rampRun * 0.5, BARN_LOFT_Y + 1.35, BARN_FLOOR_Y - 0.1);
    addWorldAabbCollider(-46.99, Z0 + rampMidZ, 0.08, rampRun * 0.5, BARN_LOFT_Y + 1.35, BARN_FLOOR_Y - 0.1);
    addWorldAabbCollider(-48.62, Z0 - 0.70, 0.10, 0.92, BARN_LOFT_Y + 1.35, BARN_LOFT_Y - 0.1);
    addWorldAabbCollider(-47.55, Z0 - 1.60, 1.06, 0.10, BARN_LOFT_Y + 1.35, BARN_LOFT_Y - 0.1);

    // Exact-Alignment Climbable Leaning Wooden Access Ladder on North loft bay (dz = -3.8, clear of ramp & doorway!)
    const ladZ = Z0 - 3.8;
    const ladBotX = -47.58;
    const ladBotY = BARN_FLOOR_Y;
    const ladTopX = -46.63;
    const ladTopY = BARN_LOFT_Y + 0.08;
    const ladDx = ladTopX - ladBotX;
    const ladDy = ladTopY - ladBotY;
    const ladLen = Math.hypot(ladDx, ladDy);
    const ladRotZ = -Math.atan2(ladDx, ladDy); // exact +X lean matching rung trajectory!
    const ladRailExt = 0.44; // Side rails rise cleanly as handholds flush with the west loft guardrail line
    const ladRailLen = ladLen + ladRailExt;
    const ladUx = ladDx / ladLen;
    const ladUy = ladDy / ladLen;
    for (const lzOff of [-0.34, 0.34]) {
      addWorldBox(
        bake,
        tmpGeos,
        casters,
        occs,
        ladBotX + ladUx * (ladRailLen * 0.5),
        ladBotY + ladUy * (ladRailLen * 0.5),
        ladZ + lzOff,
        0.08,
        ladRailLen,
        0.08,
        agedWoodMat,
        3,
        true,
        0,
        0,
        ladRotZ
      );
    }
    const ladRungs = 11;
    for (let r = 0; r < ladRungs; r++) {
      const f = (r + 0.5) / ladRungs;
      addWorldBox(bake, tmpGeos, casters, occs, ladBotX + f * ladDx, ladBotY + f * ladDy, ladZ, 0.055, 0.055, 0.68, agedWoodMat, 2, false);
    }
    addWorldAabbCollider((ladBotX + ladTopX) * 0.5, ladZ, 0.42, 0.40, BARN_LOFT_Y - 0.16, BARN_FLOOR_Y - 0.1);
    ladders.push({
      id: 'salvage_barn_ladder',
      label: 'Salvage Barn Hayloft Ladder',
      bottomX: -48.35,
      bottomY: BARN_FLOOR_Y,
      bottomZ: ladZ,
      topX: -45.55,
      topY: BARN_LOFT_Y,
      topZ: ladZ,
      climbX: ladBotX - 0.42,
      climbZ: ladZ,
      climbTopX: ladTopX - 0.36,
      climbTopZ: ladZ,
      climbSpeed: 2.4,
      faceYaw: -Math.PI * 0.5,
    });

    // Grounded Hay Bales & Salvaged Tires neatly stacked along the East half of the loft (zero floating bales, wide walkable promenade!)
    const loftBales: Array<[number, number, number, number]> = [
      [-41.5, -8.8, 0, 0.12],
      [-43.1, -8.5, 0, -0.18],
      [-42.2, -8.6, 1, 0.06], // 2nd tier resting squarely on top of the two bottom bales!
      [-41.6, -4.6, 0, -0.08],
      [-41.8, 4.8, 0, 0.16],
      [-41.8, 4.8, 1, -0.14], // 2nd tier resting squarely on bottom bale!
      [-42.4, 8.6, 0, 0.22],
    ];
    for (let hb = 0; hb < loftBales.length; hb++) {
      const [bxB, bzOff, tier, bYaw] = loftBales[hb];
      const byB = BARN_LOFT_Y + 0.37 + tier * 0.74;
      addWorldBox(bake, tmpGeos, casters, occs, bxB, byB, Z0 + bzOff, 1.45, 0.74, 0.92, hayBaleMat, 3, true, 0, bYaw, 0);
      if (tier === 0) {
        addWorldAabbCollider(bxB, Z0 + bzOff, 0.78, 0.54, BARN_LOFT_Y + 1.5, BARN_LOFT_Y - 0.1);
      }
    }
    addPropTorus(props, propGeos, -42.4, BARN_LOFT_Y + 0.11, Z0 - 2.4, 0.34, 0.11, 6, 12, COLOR_TIRE, Math.PI * 0.5, 0, 0);
    addPropTorus(props, propGeos, -42.4, BARN_LOFT_Y + 0.33, Z0 - 2.4, 0.34, 0.11, 6, 12, COLOR_TIRE, Math.PI * 0.5, 0, 0);
    addPropTorus(props, propGeos, -42.2, BARN_LOFT_Y + 0.11, Z0 + 2.6, 0.34, 0.11, 6, 12, COLOR_TIRE, Math.PI * 0.5, 0, 0);

    // Centerpiece inside the Barn: Broken 1930s Sedan on Timber Cribbing under A-Frame Chain Hoist!
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -52.2,
      wz: Z0 + 1.4,
      baseY: BARN_FLOOR_Y,
      yaw: -0.24,
      archetype: 'sedan',
      paintHex: 0x3b4e54, // dusty slate blue-green
      mismatchDoorHex: 0x6f2f24, // barn-red salvage door
      rustTintHex: 0x6e432d,
      seatHex: 0x5c2e28,
      wheelsPresent: [false, true, true, false],
      hoodMode: 'propped',
      hasEngine: false, // engine is hanging right above it on the hoist!
      openDriverDoorRad: 0.75,
      openPassDoorRad: 0.22,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: -1,
      rollRad: 0.04,
      pitchRad: -0.02,
      onCribbing: true,
      spareWheelOnGroundSide: -1,
      priceText: '$22 PROJECT|HOIST ENGINE',
    });
    // Heavy Timber A-Frame Chain Hoist straddling the car's open engine bay!
    addTimberEngineHoist(
      bake,
      tmpGeos,
      props,
      propGeos,
      casters,
      occs,
      -52.5,
      BARN_FLOOR_Y,
      Z0 + 2.75,
      4.4,
      4.2,
      -0.24,
      BARN_FLOOR_Y + 1.88
    );

    // Mechanic's workbench & spare engine pallet along the Barn's East rear bay (clear of East back doorway!)
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -44.6, BARN_FLOOR_Y, Z0 - 4.0, 3.8, Math.PI * 0.5, 'engines');
    addDetailedEngineBlock(props, propGeos, -44.4, BARN_FLOOR_Y, Z0 + 4.8, 0.5, true);
    addOilDrum(props, propGeos, -43.5, BARN_FLOOR_Y, Z0 + 6.8, COLOR_RUST_MID, false, 0.4);
    addOilDrum(props, propGeos, -44.3, BARN_FLOOR_Y, Z0 + 7.5, 0x32463d, false, 1.2);

    // Rustic Barn Parts Counters & Bustling Interior Flea Market Tables (14 tables total, wide walkable aisles!)
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -59.4, BARN_FLOOR_Y, Z0 - 9.4, 4.8, 0, 'hardware');
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -59.4, BARN_FLOOR_Y, Z0 + 9.4, 4.8, 0, 'curios');

    // North flea-market browsing rows (radios/gramophones, glassware, books/suitcases, auto bric-a-brac, antiques)
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -60.4, BARN_FLOOR_Y, Z0 - 4.6, 3.8, 0.04, 0x7c342b, 'radios_music');
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -55.4, BARN_FLOOR_Y, Z0 - 5.0, 3.2, -0.05, 0x3c5d5c, 'glass_kitchen');
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -50.6, BARN_FLOOR_Y, Z0 - 5.0, 3.0, 0.05, null, 'auto_bricabrac');
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -49.4, BARN_FLOOR_Y, Z0 - 9.5, 4.2, 0.03, 0x9b793c, 'books_luggage');
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -43.6, BARN_FLOOR_Y, Z0 - 9.6, 4.4, -0.03, 0x5c4637, 'antiques');

    // South flea-market browsing rows
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -60.4, BARN_FLOOR_Y, Z0 + 4.8, 3.8, -0.04, 0x354759, 'antiques');
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -55.4, BARN_FLOOR_Y, Z0 + 5.6, 3.0, 0.06, 0x8e6b43, 'books_luggage');
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -49.6, BARN_FLOOR_Y, Z0 + 9.5, 4.0, -0.04, 0x75352c, 'glass_kitchen');
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -43.6, BARN_FLOOR_Y, Z0 + 9.8, 4.2, 0.03, null, 'auto_bricabrac');

    // East wall under-loft flea market stalls flanking the open back barn doorway (dz in [-2, +2])
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -41.5, BARN_FLOOR_Y, Z0 - 5.4, 4.2, Math.PI * 0.5, 0x455849, 'radios_music');
    addFleaMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -41.5, BARN_FLOOR_Y, Z0 + 5.6, 4.2, Math.PI * 0.5, 0x8a5b32, 'antiques');

    // West Front Barn Porch Props (flanking main rolling doorway)
    addOilDrum(props, propGeos, -65.4, YARD_FLOOR_Y, Z0 - 7.8, COLOR_RUST_DARK, false, 0.3);
    addOilDrum(props, propGeos, -65.5, YARD_FLOOR_Y, Z0 - 8.6, 0x7c5b2c, false, 1.1);
    addSpokedWheel(props, propGeos, -64.45, YARD_FLOOR_Y + 0.62, Z0 + 8.6, 0.60, COLOR_WOOD_SLAT, 0, Math.PI * 0.5, 0.16);
    addDetailedEngineBlock(props, propGeos, -65.8, YARD_FLOOR_Y, Z0 + 6.2, 0.4, true);

    // --- A4. East Rustic Timber Entrance Gate Arch & Split-Rail / Patched-Tin Perimeter Fence ---
    const gateX = -92.6;
    for (const sgn of [-1, 1] as const) {
      const gz = Z0 + sgn * 5.6;
      addWorldBox(bake, tmpGeos, casters, occs, gateX, 3.05, gz, 0.42, 6.1, 0.42, darkTimberMat, 4, true);
      addWorldBox(bake, tmpGeos, casters, occs, gateX, 3.05, gz + sgn * 1.1, 0.36, 5.5, 0.36, darkTimberMat, 4, true);
      // Cross bracing between twin gate posts
      addWorldBox(bake, tmpGeos, casters, occs, gateX, 4.65, gz - sgn * 0.75, 0.24, 0.24, 2.2, darkTimberMat, 3, true, sgn * 0.72, 0, 0);
      addWorldAabbCollider(gateX, gz + sgn * 0.55, 0.38, 0.85, 6.0, 0);
    }
    // Overhead heavy gate lintel & pitched corrugated roof cap
    addWorldBox(bake, tmpGeos, casters, occs, gateX, 5.85, Z0, 0.48, 0.44, 13.8, darkTimberMat, 6, true);
    addWorldBox(bake, tmpGeos, casters, occs, gateX, 6.16, Z0, 1.35, 0.18, 14.2, rustedTinMat, 5, true);
    // Double-sided hand-painted gate sign (facing West toward platform & East into yard!)
    for (const sgn of [-1, 1] as const) {
      const sg = new THREE.BoxGeometry(0.08, 1.25, 8.8);
      tmpGeos.push(sg);
      const sm = new THREE.Mesh(sg, eastGateSignMat);
      sm.position.set(gateX + sgn * 0.30, 5.85, Z0);
      if (sgn < 0) sm.rotation.y = Math.PI;
      sm.receiveShadow = true;
      bake.add(sm);
    }

    // Split-rail & patched-tin west perimeter fence (with wide open walkways at dz = ±30.5 for station ramps!)
    const addFenceSpan = (x0: number, z0: number, x1: number, z1: number, withTinPatches: boolean) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const yaw = Math.atan2(x1 - x0, z1 - z0);
      const posts = Math.max(2, Math.round(len / 3.4));
      for (let i = 0; i <= posts; i++) {
        const t = i / posts;
        addWorldBox(
          bake,
          tmpGeos,
          casters,
          occs,
          THREE.MathUtils.lerp(x0, x1, t),
          0.74,
          THREE.MathUtils.lerp(z0, z1, t),
          0.16,
          1.48,
          0.16,
          darkTimberMat,
          3,
          true
        );
      }
      addWorldBox(bake, tmpGeos, casters, occs, midX, 0.56, midZ, 0.09, 0.12, len, agedWoodMat, 4, true, 0, yaw, 0);
      addWorldBox(bake, tmpGeos, casters, occs, midX, 1.18, midZ, 0.09, 0.12, len, agedWoodMat, 4, true, 0, yaw, 0);
      if (withTinPatches && len > 4.5) {
        addWorldBox(bake, tmpGeos, casters, occs, midX, 0.72, midZ, 0.06, 1.18, Math.min(3.6, len * 0.42), rustedTinMat, 3, true, 0, yaw, 0);
      }
      colliders.push(
        localRotatedBoxToWorldOBB(midX, midZ, yaw, 0, 0, 0.18, len * 0.5, 1.65, -0.1)
      );
    };

    // East yard west boundary fence segments (leaving dz ∈ [-5.4, +5.4] main gate & dz ∈ ±[27.5, 33.5] ramp entries open!)
    addFenceSpan(-93.0, Z0 - 27.2, -93.0, Z0 - 7.0, true);
    addFenceSpan(-93.0, Z0 + 7.0, -93.0, Z0 + 27.2, true);
    addFenceSpan(-93.0, Z0 - 43.2, -93.0, Z0 - 33.8, false);
    addFenceSpan(-93.0, Z0 + 33.8, -93.0, Z0 + 43.2, false);

    // --- A5. Featured Broken Vintage Cars in the Central East Courtyard ---
    // 1. Derelict Midnight-Navy 1930s Sedan (popped hood, missing FR wheel on cinder blocks, ajar door!)
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -80.0,
      wz: Z0 - 11.2,
      baseY: YARD_FLOOR_Y,
      yaw: 0.62,
      archetype: 'sedan',
      paintHex: 0x1f3045,
      rustTintHex: 0x73452c,
      seatHex: 0x622b26,
      wheelsPresent: [true, false, true, true],
      hoodMode: 'propped',
      hasEngine: true,
      openDriverDoorRad: 0.85,
      openPassDoorRad: 0.0,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: 1,
      rollRad: -0.09,
      pitchRad: 0.04,
      onCribbing: false,
      spareWheelOnGroundSide: 1,
      priceText: '$15 AS-IS|RUNS? MAYBE',
    });

    // 2. Rusty Ochre 1930s Salvage Pickup Truck loaded with barrels & pipes
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -79.2,
      wz: Z0 + 11.4,
      baseY: YARD_FLOOR_Y,
      yaw: 2.38,
      archetype: 'pickup',
      paintHex: 0x9b7130,
      mismatchDoorHex: 0x6e2b22,
      rustTintHex: 0x7c4427,
      seatHex: 0x523424,
      wheelsPresent: [true, true, false, true],
      hoodMode: 'closed',
      hasEngine: true,
      openDriverDoorRad: 0.35,
      openPassDoorRad: 0.55,
      brokenWindshield: false,
      tiltedBumper: true,
      missingHeadlampSide: -1,
      rollRad: 0.07,
      pitchRad: -0.04,
      onCribbing: false,
      spareWheelOnGroundSide: -1,
      priceText: '$18 PICKUP|GOOD BED',
    });

    // 3. Stripped Bare-Metal & Rust-Primer Coupe Hulk on timber cribbing
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -70.6,
      wz: Z0 - 14.4,
      baseY: YARD_FLOOR_Y,
      yaw: -0.88,
      archetype: 'coupe',
      paintHex: 0x6b645c, // weathered primer grey
      rustTintHex: 0x844729,
      seatHex: 0x4e3223,
      wheelsPresent: [false, false, true, true],
      hoodMode: 'missing',
      hasEngine: true,
      openDriverDoorRad: 0.12,
      openPassDoorRad: 0.92,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: 1,
      rollRad: 0.05,
      pitchRad: 0.06,
      onCribbing: true,
      spareWheelOnGroundSide: 0,
      priceText: '$9 COUPE|PARTS ONLY',
    });

    // --- A6. Four Detailed Courtyard & Barn-Flank Scrap Mountains ---
    addDetailedScrapHeap(props, propGeos, casters, occs, -43.5, YARD_FLOOR_Y, Z0 - 18.2, 3.6, 2.85, rng);
    addDetailedScrapHeap(props, propGeos, casters, occs, -43.5, YARD_FLOOR_Y, Z0 + 18.2, 3.6, 2.75, rng);
    addDetailedScrapHeap(props, propGeos, casters, occs, -86.2, YARD_FLOOR_Y, Z0 - 18.2, 3.1, 2.35, rng);
    addDetailedScrapHeap(props, propGeos, casters, occs, -86.2, YARD_FLOOR_Y, Z0 + 18.2, 3.1, 2.30, rng);

    // --- A7. Tall Timber Yard Floodlight & Pennant Poles + Gooseneck Lamps + Shadowed Cone Lights ---
    const yardPoles: Array<[number, number]> = [
      [-89.5, Z0 - 19.5],
      [-89.5, Z0 + 19.5],
      [-68.0, Z0 - 19.5],
      [-68.0, Z0 + 19.5],
    ];
    for (const [px, pz] of yardPoles) {
      addWorldBox(bake, tmpGeos, casters, occs, px, 3.9, pz, 0.26, 7.8, 0.26, darkTimberMat, 4, true);
      addWorldBox(bake, tmpGeos, casters, occs, px, 7.35, pz, 1.15, 0.18, 0.18, darkTimberMat, 3, false);
      addWorldAabbCollider(px, pz, 0.22, 0.22, 7.8, 0);
      addGooseneckLamp(bake, tmpGeos, px, 7.05, pz, px < -78 ? 1 : -1, pz < Z0 ? 1 : -1, true, 14, 24);
    }

    // Barn West exterior doorway gooseneck lamps & gate gooseneck lamps
    addGooseneckLamp(bake, tmpGeos, bMinX - 0.18, 5.15, Z0 - 3.8, -1, 0, true, 12, 18);
    addGooseneckLamp(bake, tmpGeos, bMinX - 0.18, 5.15, Z0 + 3.8, -1, 0, true, 12, 18);
    addGooseneckLamp(bake, tmpGeos, gateX - 0.22, 5.35, Z0 - 4.4, -1, 0, true, 13, 20);
    addGooseneckLamp(bake, tmpGeos, gateX - 0.22, 5.35, Z0 + 4.4, -1, 0, true, 13, 20);

    // Barn interior warm ambient lights & 2 pre-baked perspective-shadowed overhead hanging barn lamps!
    addShadowedMarketConeLight(occs, bake, tmpGeos, -53.0, 5.10, Z0 + 1.2, 0.05, -1.0, 0.0, 32, 62, 16.5, 0xffc174, 0.52, 0.45);
    addShadowedMarketConeLight(occs, bake, tmpGeos, -58.8, 4.95, Z0 - 7.8, 0.0, -1.0, -0.08, 28, 56, 13.5, 0xffb968, 0.44, 0.55);
    // Courtyard pole spotlight illuminating the central broken cars & scrap piles with crisp shadows
    addShadowedMarketConeLight(occs, bake, tmpGeos, -76.5, 6.40, Z0 - 4.5, -0.15, -1.0, -0.25, 30, 62, 22.0, 0xffc87e, 0.42, 0.25);

    lightAnchors.push(
      {
        worldPos: new THREE.Vector3(-52.5, 4.5, Z0 + 0.5),
        color: 0xffbe70,
        baseIntensity: 13,
        distance: 20,
        decay: 1.5,
        phase: 0.4,
        isUnderground: false,
      },
      {
        worldPos: new THREE.Vector3(-58.8, 4.2, Z0 - 8.2),
        color: 0xffb866,
        baseIntensity: 10,
        distance: 15,
        decay: 1.6,
        phase: 1.9,
        isUnderground: false,
      }
    );

    finalizeChunk('SalvageBarnAndCourtyard', bake, tmpGeos, props, propGeos, cars, casters, -66.0, Z0, 52.0);
  }

  // =========================================================================
  // 7. CHUNK B: NORTH WIDE MARKET OUTBUILDING — "AUTO & CHASSIS SHED" (47m × 17m)
  //    x in [-87.0, -40.0], dz in [-41.5, -24.5]
  // =========================================================================
  {
    const bake = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const props = new THREE.Group();
    const propGeos: THREE.BufferGeometry[] = [];
    const cars = new THREE.Group();
    const casters: StaticShadowCaster[] = [];
    const occs: StaticOccluderRecord[] = [];
    const Z0 = SALVAGE_CENTER_Z;

    const sMinX = -87.0;
    const sMaxX = -40.0;
    const sMidX = (sMinX + sMaxX) * 0.5; // -63.5
    const sWidth = sMaxX - sMinX; // 47.0m wide!
    const sFrontZ = Z0 - 24.5;
    const sBackZ = Z0 - 41.5;
    const sMidZ = (sFrontZ + sBackZ) * 0.5; // Z0 - 33.0
    const sDepth = 17.0;

    // Raised compacted gravel market shed floor (top y = 0.08) + weathered timber front curb
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, SHED_FLOOR_Y * 0.5, sMidZ, sWidth, SHED_FLOOR_Y, sDepth, gravelFloorMat, 10, false);
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, SHED_FLOOR_Y + 0.04, sFrontZ, sWidth, 0.08, 0.22, darkTimberMat, 6, false);

    // Timber column bays along the 47m wide front & back (generous 9.4m drive-in car bay spacing!)
    const bayColsX = [-86.6, -77.2, -67.8, -58.4, -49.0, -40.4];
    const frontH = 5.35;
    const backH = 3.75;
    const frontColH = frontH + 0.12 - 0.16 - SHED_FLOOR_Y; // stops flush beneath front eave header (zero coplanar!)
    const backColH = backH + 0.12 - 0.14 - SHED_FLOOR_Y; // stops flush beneath back eave header (zero coplanar!)
    for (const cx of bayColsX) {
      // Front tall post + knee braces
      addWorldBox(bake, tmpGeos, casters, occs, cx, SHED_FLOOR_Y + frontColH * 0.5, sFrontZ + 0.35, 0.30, frontColH, 0.30, darkTimberMat, 4, true);
      addWorldAabbCollider(cx, sFrontZ + 0.35, 0.24, 0.24, frontH + 0.2, 0);
      addWorldBox(bake, tmpGeos, casters, occs, cx, frontH - 0.55, sFrontZ - 0.55, 0.18, 0.18, 1.75, darkTimberMat, 3, true, 0.72, 0, 0);
      // Back post
      addWorldBox(bake, tmpGeos, casters, occs, cx, SHED_FLOOR_Y + backColH * 0.5, sBackZ + 0.35, 0.28, backColH, 0.28, darkTimberMat, 4, true);
      addWorldAabbCollider(cx, sBackZ + 0.35, 0.22, 0.22, backH + 0.2, 0);
      // Sloping rafter truss tying front post to back post
      const rLen = Math.hypot(sDepth, frontH - backH);
      const rAng = Math.atan2(frontH - backH, sDepth);
      addWorldBox(bake, tmpGeos, casters, occs, cx, (frontH + backH) * 0.5 + 0.12, sMidZ, 0.24, 0.28, rLen, darkTimberMat, 5, true, -rAng, 0, 0);
    }

    // Continuous front & back timber eave headers
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, frontH + 0.12, sFrontZ + 0.35, sWidth + 0.6, 0.32, 0.30, darkTimberMat, 6, true);
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, backH + 0.12, sBackZ + 0.35, sWidth + 0.6, 0.28, 0.28, darkTimberMat, 6, true);

    // Wide pitched corrugated-tin & rusted-tin roof (abutting cleanly at sMidX + 0.2 with zero coplanar overlap!)
    const roofSpan = Math.hypot(sDepth + 2.2, frontH - backH + 0.22);
    const roofTilt = Math.atan2(frontH - backH, sDepth);
    addWorldBox(bake, tmpGeos, casters, occs, sMidX - 11.9, (frontH + backH) * 0.5 + 0.36, sMidZ, 24.2, 0.18, roofSpan, corrugatedTinMat, 8, true, -roofTilt, 0, 0);
    addWorldBox(bake, tmpGeos, casters, occs, sMidX + 12.2, (frontH + backH) * 0.5 + 0.36, sMidZ, 24.0, 0.18, roofSpan, rustedTinMat, 8, true, -roofTilt, 0, 0);

    // Rustic North back wall (alternating barn-red planks & corrugated tin patches with high vent gap!)
    for (let bi = 0; bi < bayColsX.length - 1; bi++) {
      const bx0 = bayColsX[bi];
      const bx1 = bayColsX[bi + 1];
      const bMid = (bx0 + bx1) * 0.5;
      const bW = bx1 - bx0 - 0.12;
      const wMat = bi % 2 === 0 ? agedWoodMat : rustedTinMat;
      addWorldBox(bake, tmpGeos, casters, occs, bMid, SHED_FLOOR_Y + 1.50, sBackZ + 0.18, bW, 3.00, 0.22, wMat, 5, true);
    }
    addWorldAabbCollider(sMidX, sBackZ + 0.18, sWidth * 0.5, 0.25, backH + 0.2, 0);

    // Partial West & East gable-sloped windbreak side walls (leaving generous open front 6m sightline!)
    for (const wx of [sMinX + 0.18, sMaxX - 0.18]) {
      addWorldBox(bake, tmpGeos, casters, occs, wx, SHED_FLOOR_Y + 1.80, sBackZ + 5.6, 0.24, 3.60, 10.8, barnRedMat, 5, true);
      addWorldAabbCollider(wx, sBackZ + 5.6, 0.25, 5.5, 4.0, 0);
    }

    // Raised false-front rustic wooden fascia + wide hand-painted signboard facing South!
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, frontH + 0.85, sFrontZ + 0.42, 22.0, 1.45, 0.22, agedWoodMat, 6, true);
    const nSignMesh = new THREE.Mesh(new THREE.BoxGeometry(14.5, 1.32, 0.10), northShedSignMat);
    tmpGeos.push(nSignMesh.geometry as THREE.BufferGeometry);
    nSignMesh.position.set(sMidX, frontH + 0.85, sFrontZ + 0.62);
    nSignMesh.receiveShadow = true;
    bake.add(nSignMesh);

    rainShelters.push({
      minX: sMinX - 0.8,
      maxX: sMaxX + 0.8,
      minY: 0,
      maxY: frontH + 0.8,
      minZ: sBackZ - 1.0,
      maxZ: sFrontZ + 1.2,
    });
    skyObstacles.push({
      minX: sMinX - 1.0,
      maxX: sMaxX + 1.0,
      minZ: sBackZ - 1.0,
      maxZ: sFrontZ + 1.2,
      minY: 0,
      maxY: frontH + 2.0,
    });

    // --- B2. Four Detailed Broken Vintage Cars Parked Across Bays 1–4 ---
    // Bay 1: Rusted Maroon 1930s Sedan (popped hood, missing FL wheel on cinder blocks, open door)
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -81.8,
      wz: Z0 - 32.8,
      baseY: SHED_FLOOR_Y,
      yaw: 0.16,
      archetype: 'sedan',
      paintHex: 0x542326,
      rustTintHex: 0x7a4228,
      seatHex: 0x5c3626,
      wheelsPresent: [false, true, true, true],
      hoodMode: 'propped',
      hasEngine: true,
      openDriverDoorRad: 0.0,
      openPassDoorRad: 0.72,
      brokenWindshield: false,
      tiltedBumper: true,
      missingHeadlampSide: -1,
      rollRad: 0.08,
      pitchRad: 0.03,
      onCribbing: false,
      spareWheelOnGroundSide: -1,
      priceText: '$14 SEDAN|NEEDS WHEEL',
    });

    // Bay 2: Beat-Up Checker Cab Taxi (smashed crest, missing rear door, flat FR tire)
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -72.4,
      wz: Z0 - 33.4,
      baseY: SHED_FLOOR_Y,
      yaw: -0.22,
      archetype: 'taxi',
      paintHex: 0xb0812e,
      mismatchDoorHex: 0x454a4d,
      rustTintHex: 0x7d4c26,
      seatHex: 0x4d3121,
      wheelsPresent: [true, false, true, false],
      hoodMode: 'closed',
      hasEngine: true,
      openDriverDoorRad: 0.58,
      openPassDoorRad: 0.0,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: 1,
      rollRad: -0.07,
      pitchRad: 0.02,
      onCribbing: false,
      spareWheelOnGroundSide: 1,
      priceText: '$11 EX-CAB|NO BRAKES',
    });

    // Bay 3: Weathered Forest-Green 1930s Farm Pickup loaded with scrap pipes & barrel
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -63.0,
      wz: Z0 - 32.6,
      baseY: SHED_FLOOR_Y,
      yaw: 0.10,
      archetype: 'pickup',
      paintHex: 0x263f33,
      rustTintHex: 0x754126,
      seatHex: 0x523424,
      wheelsPresent: [true, true, true, true],
      hoodMode: 'propped',
      hasEngine: true,
      openDriverDoorRad: 0.25,
      openPassDoorRad: 0.0,
      brokenWindshield: false,
      tiltedBumper: false,
      missingHeadlampSide: 0,
      rollRad: 0.0,
      pitchRad: 0.0,
      onCribbing: false,
      spareWheelOnGroundSide: 0,
      priceText: '$19 TRUCK|ENGINE GOOD',
    });

    // Bay 4: Stripped Dusty Teal Coupe Chassis on wooden cribbing (missing hood & empty bay!)
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -53.6,
      wz: Z0 - 33.2,
      baseY: SHED_FLOOR_Y,
      yaw: -0.14,
      archetype: 'coupe',
      paintHex: 0x2f535b,
      rustTintHex: 0x7e4629,
      seatHex: 0x5e2c26,
      wheelsPresent: [true, false, true, false],
      hoodMode: 'missing',
      hasEngine: false,
      openDriverDoorRad: 0.65,
      openPassDoorRad: 0.35,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: -1,
      rollRad: -0.05,
      pitchRad: -0.03,
      onCribbing: true,
      spareWheelOnGroundSide: 1,
      priceText: '$8 SHELL|NO MOTOR',
    });

    // --- B3. Bay 5 (East Bay): Engine Blocks, Parts Tables & Shelving ---
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -44.6, SHED_FLOOR_Y, Z0 - 35.8, 6.2, 0, 'engines');
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -44.6, SHED_FLOOR_Y, Z0 - 31.2, 5.4, 0, 'wheels');
    addDetailedEngineBlock(props, propGeos, -46.8, SHED_FLOOR_Y, Z0 - 38.6, 0.2, true);
    addDetailedEngineBlock(props, propGeos, -44.2, SHED_FLOOR_Y, Z0 - 38.6, -0.3, true);
    addDetailedEngineBlock(props, propGeos, -41.8, SHED_FLOOR_Y, Z0 - 38.6, 0.5, true);
    // Oil drums & spare tires tucked neatly along rear wall of Bays 1-4
    for (const dx of [-84.2, -74.8, -65.4, -56.2]) {
      addOilDrum(props, propGeos, dx, SHED_FLOOR_Y, sBackZ + 1.25, COLOR_RUST_MID, false, dx * 0.2);
      addPropTorus(props, propGeos, dx + 1.4, SHED_FLOOR_Y + 0.34, sBackZ + 1.15, 0.32, 0.10, 6, 12, COLOR_TIRE, 0.2, 0.1, 0);
      addPropTorus(props, propGeos, dx + 1.9, SHED_FLOOR_Y + 0.34, sBackZ + 1.15, 0.32, 0.10, 6, 12, COLOR_TIRE, 0.25, -0.2, 0);
    }

    // --- B4. Lighting for North Outbuilding ---
    for (const lx of [-81.5, -63.5, -45.5]) {
      addGooseneckLamp(bake, tmpGeos, lx, frontH - 0.15, sFrontZ + 0.45, 0, 1, true, 12, 18);
    }
    addShadowedMarketConeLight(occs, bake, tmpGeos, -76.5, 4.35, Z0 - 32.0, 0.0, -1.0, 0.08, 32, 64, 17.5, 0xffc478, 0.46, 0.35);
    addShadowedMarketConeLight(occs, bake, tmpGeos, -50.5, 4.35, Z0 - 32.5, 0.0, -1.0, 0.08, 32, 64, 17.5, 0xffbe70, 0.46, 0.35);

    finalizeChunk('NorthAutoMarketShed', bake, tmpGeos, props, propGeos, cars, casters, sMidX, sMidZ, 30.0);
  }

  // =========================================================================
  // 8. CHUNK C: SOUTH WIDE MARKET OUTBUILDING — "JUNK & CURIOSITY BAZAAR" (47m × 17m)
  //    x in [-87.0, -40.0], dz in [+24.5, +41.5]
  // =========================================================================
  {
    const bake = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const props = new THREE.Group();
    const propGeos: THREE.BufferGeometry[] = [];
    const cars = new THREE.Group();
    const casters: StaticShadowCaster[] = [];
    const occs: StaticOccluderRecord[] = [];
    const Z0 = SALVAGE_CENTER_Z;

    const sMinX = -87.0;
    const sMaxX = -40.0;
    const sMidX = (sMinX + sMaxX) * 0.5;
    const sWidth = sMaxX - sMinX;
    const sFrontZ = Z0 + 24.5;
    const sBackZ = Z0 + 41.5;
    const sMidZ = (sFrontZ + sBackZ) * 0.5;
    const sDepth = 17.0;

    // Raised gravel market hall floor + front timber edge
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, SHED_FLOOR_Y * 0.5, sMidZ, sWidth, SHED_FLOOR_Y, sDepth, gravelFloorMat, 10, false);
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, SHED_FLOOR_Y + 0.04, sFrontZ, sWidth, 0.08, 0.22, darkTimberMat, 6, false);

    const bayColsX = [-86.6, -77.2, -67.8, -58.4, -49.0, -40.4];
    const frontH = 5.35;
    const backH = 3.75;
    const frontColH = frontH + 0.12 - 0.16 - SHED_FLOOR_Y; // stops flush beneath front eave header (zero coplanar!)
    const backColH = backH + 0.12 - 0.14 - SHED_FLOOR_Y; // stops flush beneath back eave header (zero coplanar!)
    for (const cx of bayColsX) {
      addWorldBox(bake, tmpGeos, casters, occs, cx, SHED_FLOOR_Y + frontColH * 0.5, sFrontZ - 0.35, 0.30, frontColH, 0.30, darkTimberMat, 4, true);
      addWorldAabbCollider(cx, sFrontZ - 0.35, 0.24, 0.24, frontH + 0.2, 0);
      addWorldBox(bake, tmpGeos, casters, occs, cx, frontH - 0.55, sFrontZ + 0.55, 0.18, 0.18, 1.75, darkTimberMat, 3, true, -0.72, 0, 0);

      addWorldBox(bake, tmpGeos, casters, occs, cx, SHED_FLOOR_Y + backColH * 0.5, sBackZ - 0.35, 0.28, backColH, 0.28, darkTimberMat, 4, true);
      addWorldAabbCollider(cx, sBackZ - 0.35, 0.22, 0.22, backH + 0.2, 0);

      const rLen = Math.hypot(sDepth, frontH - backH);
      const rAng = Math.atan2(frontH - backH, sDepth);
      addWorldBox(bake, tmpGeos, casters, occs, cx, (frontH + backH) * 0.5 + 0.12, sMidZ, 0.24, 0.28, rLen, darkTimberMat, 5, true, rAng, 0, 0);
    }

    addWorldBox(bake, tmpGeos, casters, occs, sMidX, frontH + 0.12, sFrontZ - 0.35, sWidth + 0.6, 0.32, 0.30, darkTimberMat, 6, true);
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, backH + 0.12, sBackZ - 0.35, sWidth + 0.6, 0.28, 0.28, darkTimberMat, 6, true);

    const roofSpan = Math.hypot(sDepth + 2.2, frontH - backH + 0.22);
    const roofTilt = Math.atan2(frontH - backH, sDepth);
    // Abutting cleanly at sMidX + 0.2 with zero coplanar overlap!
    addWorldBox(bake, tmpGeos, casters, occs, sMidX - 11.9, (frontH + backH) * 0.5 + 0.36, sMidZ, 24.2, 0.18, roofSpan, rustedTinMat, 8, true, roofTilt, 0, 0);
    addWorldBox(bake, tmpGeos, casters, occs, sMidX + 12.2, (frontH + backH) * 0.5 + 0.36, sMidZ, 24.0, 0.18, roofSpan, corrugatedTinMat, 8, true, roofTilt, 0, 0);

    // Patched south back wall & partial side windbreaks
    for (let bi = 0; bi < bayColsX.length - 1; bi++) {
      const bx0 = bayColsX[bi];
      const bx1 = bayColsX[bi + 1];
      const bMid = (bx0 + bx1) * 0.5;
      const bW = bx1 - bx0 - 0.12;
      const wMat = bi % 2 === 0 ? barnRedMat : corrugatedTinMat;
      addWorldBox(bake, tmpGeos, casters, occs, bMid, SHED_FLOOR_Y + 1.50, sBackZ - 0.18, bW, 3.00, 0.22, wMat, 5, true);
    }
    addWorldAabbCollider(sMidX, sBackZ - 0.18, sWidth * 0.5, 0.25, backH + 0.2, 0);

    for (const wx of [sMinX + 0.18, sMaxX - 0.18]) {
      addWorldBox(bake, tmpGeos, casters, occs, wx, SHED_FLOOR_Y + 1.80, sBackZ - 5.6, 0.24, 3.60, 10.8, agedWoodMat, 5, true);
      addWorldAabbCollider(wx, sBackZ - 5.6, 0.25, 5.5, 4.0, 0);
    }

    // Raised false-front rustic wooden fascia + wide signboard facing North toward Barn!
    addWorldBox(bake, tmpGeos, casters, occs, sMidX, frontH + 0.85, sFrontZ - 0.42, 22.0, 1.45, 0.22, agedWoodMat, 6, true);
    const sSignMesh = new THREE.Mesh(new THREE.BoxGeometry(14.5, 1.32, 0.10), southShedSignMat);
    tmpGeos.push(sSignMesh.geometry as THREE.BufferGeometry);
    sSignMesh.position.set(sMidX, frontH + 0.85, sFrontZ - 0.62);
    sSignMesh.rotation.y = Math.PI;
    sSignMesh.receiveShadow = true;
    bake.add(sSignMesh);

    rainShelters.push({
      minX: sMinX - 0.8,
      maxX: sMaxX + 0.8,
      minY: 0,
      maxY: frontH + 0.8,
      minZ: sFrontZ - 1.2,
      maxZ: sBackZ + 1.0,
    });
    skyObstacles.push({
      minX: sMinX - 1.0,
      maxX: sMaxX + 1.0,
      minZ: sFrontZ - 1.2,
      maxZ: sBackZ + 1.0,
      minY: 0,
      maxY: frontH + 2.0,
    });

    // --- C2. West Bay: Battered 1930s Streamliner Delivery Van spilling salvage crates ---
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -81.2,
      wz: Z0 + 34.4,
      baseY: SHED_FLOOR_Y,
      yaw: Math.PI - 0.24,
      archetype: 'van',
      paintHex: 0x35535e,
      rustTintHex: 0x7e4628,
      seatHex: 0x543423,
      wheelsPresent: [true, true, false, true],
      hoodMode: 'closed',
      hasEngine: true,
      openDriverDoorRad: 0.42,
      openPassDoorRad: 0.0,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: 1,
      rollRad: 0.08,
      pitchRad: -0.02,
      onCribbing: false,
      spareWheelOnGroundSide: -1,
      priceText: '$24 VAN|CARGO INCL.',
    });

    // --- C3. Junk & Curiosity Market Stalls, Tire Racks & Salvage Piles ---
    // Scrap Iron & Machinery Bay
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -70.6, SHED_FLOOR_Y, Z0 + 34.0, 5.8, 0.05, 'engines');
    addDetailedEngineBlock(props, propGeos, -72.0, SHED_FLOOR_Y, Z0 + 38.2, 0.3, true);
    addSpokedWheel(props, propGeos, -68.4, SHED_FLOOR_Y + 0.56, Z0 + 38.6, 0.55, COLOR_RUST_DARK, 0.16, 0.2, 0);
    addOilDrum(props, propGeos, -74.6, SHED_FLOOR_Y, Z0 + 38.4, 0x6b2f24, false, 0.8);
    addOilDrum(props, propGeos, -73.8, SHED_FLOOR_Y, Z0 + 38.8, COLOR_RUST_MID, true, 0.3);

    // Tires, Wheels & Axles Bay
    addTireRack(bake, tmpGeos, props, propGeos, casters, occs, -60.2, SHED_FLOOR_Y, Z0 + 38.4, 7.6, 0);
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -60.2, SHED_FLOOR_Y, Z0 + 33.4, 5.4, -0.04, 'wheels');
    // Leaning salvaged car hood & spoked wagon wheels
    addPropBox(props, propGeos, -55.8, SHED_FLOOR_Y + 0.65, Z0 + 38.6, 1.32, 1.24, 0.12, 0x5c2624, -0.26, 0.15, 0);
    addSpokedWheel(props, propGeos, -64.4, SHED_FLOOR_Y + 0.62, Z0 + 38.4, 0.62, COLOR_WOOD_SLAT, -0.18, -0.1, 0);

    // Curiosities, Farm Relics & Hardware Bay
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -47.8, SHED_FLOOR_Y, Z0 + 33.6, 6.8, 0.04, 'curios');
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -47.8, SHED_FLOOR_Y, Z0 + 38.0, 6.8, 0, 'hardware');
    // Copper boiler & milk cans by east pillar
    addPropCyl(props, propGeos, -42.2, SHED_FLOOR_Y + 0.65, Z0 + 36.2, 0.34, 0.34, 1.30, 10, COLOR_COPPER);
    addPropCyl(props, propGeos, -41.5, SHED_FLOOR_Y + 0.34, Z0 + 35.0, 0.17, 0.20, 0.68, 8, COLOR_CHROME_TARNISHED);
    addPropCyl(props, propGeos, -41.9, SHED_FLOOR_Y + 0.34, Z0 + 34.4, 0.17, 0.20, 0.68, 8, COLOR_RUST_LIGHT);

    // --- C4. Lighting for South Bazaar ---
    for (const lx of [-81.5, -63.5, -45.5]) {
      addGooseneckLamp(bake, tmpGeos, lx, frontH - 0.15, sFrontZ - 0.45, 0, -1, true, 12, 18);
    }
    addShadowedMarketConeLight(occs, bake, tmpGeos, -72.0, 4.35, Z0 + 33.2, 0.0, -1.0, -0.08, 32, 64, 17.5, 0xffc174, 0.46, 0.35);
    addShadowedMarketConeLight(occs, bake, tmpGeos, -51.5, 4.35, Z0 + 33.2, 0.0, -1.0, -0.08, 32, 64, 17.5, 0xffb968, 0.46, 0.35);

    finalizeChunk('SouthJunkBazaarShed', bake, tmpGeos, props, propGeos, cars, casters, sMidX, sMidZ, 30.0);
  }

  // =========================================================================
  // 9. CHUNK D: WEST OVERFLOW AUTO WRECKING LOT & 52m CARPORT SHED
  //    x in [-165.0, -116.5], dz in [-32.0, +32.0] (directly facing West Platform!)
  // =========================================================================
  {
    const bake = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const props = new THREE.Group();
    const propGeos: THREE.BufferGeometry[] = [];
    const cars = new THREE.Group();
    const casters: StaticShadowCaster[] = [];
    const occs: StaticOccluderRecord[] = [];
    const Z0 = SALVAGE_CENTER_Z;

    // Dusty gravel West Annex yard pad
    addWorldBox(bake, tmpGeos, casters, occs, -140.75, 0.0, Z0, 48.5, 0.05, 64.0, dustyYardMat, 12, false);

    // West Rustic Timber Entry Arch facing the Southbound West Platform (x = -118.4, 9.6m clear entry!)
    const wGateX = -118.4;
    for (const sgn of [-1, 1] as const) {
      const gz = Z0 + sgn * 5.2;
      addWorldBox(bake, tmpGeos, casters, occs, wGateX, 2.9, gz, 0.38, 5.8, 0.38, darkTimberMat, 4, true);
      addWorldBox(bake, tmpGeos, casters, occs, wGateX, 4.45, gz - sgn * 0.7, 0.22, 0.22, 2.0, darkTimberMat, 3, true, sgn * 0.7, 0, 0);
      addWorldAabbCollider(wGateX, gz, 0.32, 0.32, 5.8, 0);
    }
    addWorldBox(bake, tmpGeos, casters, occs, wGateX, 5.55, Z0, 0.44, 0.40, 12.2, darkTimberMat, 6, true);
    addWorldBox(bake, tmpGeos, casters, occs, wGateX, 5.83, Z0, 1.20, 0.16, 12.6, rustedTinMat, 5, true);
    for (const sgn of [-1, 1] as const) {
      const wsg = new THREE.BoxGeometry(0.08, 1.18, 8.2);
      tmpGeos.push(wsg);
      const wsm = new THREE.Mesh(wsg, westGateSignMat);
      wsm.position.set(wGateX + sgn * 0.28, 5.55, Z0);
      if (sgn < 0) wsm.rotation.y = Math.PI;
      wsm.receiveShadow = true;
      bake.add(wsm);
    }
    addGooseneckLamp(bake, tmpGeos, wGateX + 0.22, 5.10, Z0 - 3.8, 1, 0, true, 12, 18);
    addGooseneckLamp(bake, tmpGeos, wGateX + 0.22, 5.10, Z0 + 3.8, 1, 0, true, 12, 18);

    // West Wide Open-Sided Carport & Parts Lean-To (x in [-161.0, -143.0], dz in [-26.0, +26.0], 18m × 52m!)
    const cFrontX = -143.0;
    const cBackX = -161.0;
    const cMidX = -152.0;
    const cLenZ = 52.0;
    const cFrontH = 5.10;
    const cBackH = 3.65;
    const cFrontColH = cFrontH + 0.12 - 0.15 - SHED_FLOOR_Y; // stops flush beneath front eave header (zero coplanar!)
    const cBackColH = cBackH + 0.12 - 0.14 - SHED_FLOOR_Y; // stops flush beneath back eave header (zero coplanar!)

    addWorldBox(bake, tmpGeos, casters, occs, cMidX, SHED_FLOOR_Y * 0.5, Z0, 18.0, SHED_FLOOR_Y, cLenZ, gravelFloorMat, 10, false);

    const cColsZ = [-25.5, -15.3, -5.1, 5.1, 15.3, 25.5];
    for (const dz of cColsZ) {
      const wz = Z0 + dz;
      addWorldBox(bake, tmpGeos, casters, occs, cFrontX - 0.35, SHED_FLOOR_Y + cFrontColH * 0.5, wz, 0.30, cFrontColH, 0.30, darkTimberMat, 4, true);
      addWorldAabbCollider(cFrontX - 0.35, wz, 0.24, 0.24, cFrontH + 0.2, 0);
      addWorldBox(bake, tmpGeos, casters, occs, cBackX + 0.35, SHED_FLOOR_Y + cBackColH * 0.5, wz, 0.28, cBackColH, 0.28, darkTimberMat, 4, true);
      addWorldAabbCollider(cBackX + 0.35, wz, 0.22, 0.22, cBackH + 0.2, 0);

      const rLen = Math.hypot(18.0, cFrontH - cBackH);
      const rAng = Math.atan2(cFrontH - cBackH, 18.0);
      addWorldBox(bake, tmpGeos, casters, occs, cMidX, (cFrontH + cBackH) * 0.5 + 0.12, wz, rLen, 0.26, 0.24, darkTimberMat, 5, true, 0, 0, rAng);
    }

    addWorldBox(bake, tmpGeos, casters, occs, cFrontX - 0.35, cFrontH + 0.12, Z0, 0.30, 0.30, cLenZ + 0.6, darkTimberMat, 6, true);
    addWorldBox(bake, tmpGeos, casters, occs, cBackX + 0.35, cBackH + 0.12, Z0, 0.28, 0.28, cLenZ + 0.6, darkTimberMat, 6, true);

    const wRoofSpan = Math.hypot(20.2, cFrontH - cBackH + 0.18);
    const wRoofTilt = Math.atan2(cFrontH - cBackH, 18.0);
    // Abutting cleanly at Z0 with zero coplanar overlap!
    addWorldBox(bake, tmpGeos, casters, occs, cMidX, (cFrontH + cBackH) * 0.5 + 0.36, Z0 - 13.15, wRoofSpan, 0.18, 26.3, corrugatedTinMat, 8, true, 0, 0, wRoofTilt);
    addWorldBox(bake, tmpGeos, casters, occs, cMidX, (cFrontH + cBackH) * 0.5 + 0.36, Z0 + 13.15, wRoofSpan, 0.18, 26.3, rustedTinMat, 8, true, 0, 0, wRoofTilt);

    // Patched west rear wall
    addWorldBox(bake, tmpGeos, casters, occs, cBackX + 0.18, SHED_FLOOR_Y + 1.50, Z0, 0.22, 3.00, cLenZ - 0.4, barnRedMat, 6, true);
    addWorldAabbCollider(cBackX + 0.18, Z0, 0.25, cLenZ * 0.5, cBackH + 0.2, 0);

    rainShelters.push({
      minX: cBackX - 1.0,
      maxX: cFrontX + 1.2,
      minY: 0,
      maxY: cFrontH + 0.8,
      minZ: Z0 - 26.8,
      maxZ: Z0 + 26.8,
    });
    skyObstacles.push({
      minX: cBackX - 1.0,
      maxX: cFrontX + 1.2,
      minZ: Z0 - 26.8,
      maxZ: Z0 + 26.8,
      minY: 0,
      maxY: cFrontH + 1.5,
    });

    // --- D2. Four Detailed Broken Cars & Timber Hoist under the West Carport ---
    // 1. Forest-Green Sedan (missing hood, FR on cinder blocks)
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -151.8,
      wz: Z0 - 19.5,
      baseY: SHED_FLOOR_Y,
      yaw: 1.42,
      archetype: 'sedan',
      paintHex: 0x223c31,
      rustTintHex: 0x794226,
      seatHex: 0x543423,
      wheelsPresent: [true, false, true, true],
      hoodMode: 'missing',
      hasEngine: true,
      openDriverDoorRad: 0.52,
      openPassDoorRad: 0.0,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: -1,
      rollRad: -0.08,
      pitchRad: 0.02,
      onCribbing: false,
      spareWheelOnGroundSide: 1,
      priceText: '$13 SEDAN|NO HOOD',
    });

    // 2. Battered Yellow Checker Cab
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -151.6,
      wz: Z0 - 8.2,
      baseY: SHED_FLOOR_Y,
      yaw: 1.72,
      archetype: 'taxi',
      paintHex: 0xb68632,
      rustTintHex: 0x7b4724,
      seatHex: 0x563222,
      wheelsPresent: [false, true, false, true],
      hoodMode: 'propped',
      hasEngine: true,
      openDriverDoorRad: 0.0,
      openPassDoorRad: 0.80,
      brokenWindshield: false,
      tiltedBumper: true,
      missingHeadlampSide: 1,
      rollRad: 0.07,
      pitchRad: 0.0,
      onCribbing: false,
      spareWheelOnGroundSide: -1,
      priceText: '$10 TAXI|AS-IS',
    });

    // 3. Rusty Barn-Red Pickup Truck under A-frame engine hoist!
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -151.8,
      wz: Z0 + 6.0,
      baseY: SHED_FLOOR_Y,
      yaw: 1.52,
      archetype: 'pickup',
      paintHex: 0x732d24,
      mismatchDoorHex: 0x726a5e,
      rustTintHex: 0x824426,
      seatHex: 0x563422,
      wheelsPresent: [true, true, true, false],
      hoodMode: 'missing',
      hasEngine: false,
      openDriverDoorRad: 0.35,
      openPassDoorRad: 0.0,
      brokenWindshield: true,
      tiltedBumper: false,
      missingHeadlampSide: 0,
      rollRad: -0.05,
      pitchRad: -0.02,
      onCribbing: true,
      spareWheelOnGroundSide: 0,
      priceText: '$16 TRUCK|ENGINE OUT',
    });
    addTimberEngineHoist(
      bake,
      tmpGeos,
      props,
      propGeos,
      casters,
      occs,
      -150.3,
      SHED_FLOOR_Y,
      Z0 + 6.0,
      4.1,
      3.85,
      1.52,
      SHED_FLOOR_Y + 1.80
    );

    // 4. Stripped Maroon Coupe Shell on timber blocks
    buildBrokenVintageCar(cars, casters, occs, bake, tmpGeos, {
      wx: -151.6,
      wz: Z0 + 19.2,
      baseY: SHED_FLOOR_Y,
      yaw: 1.76,
      archetype: 'coupe',
      paintHex: 0x4f2127,
      rustTintHex: 0x7d4428,
      seatHex: 0x5c2b26,
      wheelsPresent: [false, false, true, false],
      hoodMode: 'propped',
      hasEngine: true,
      openDriverDoorRad: 0.88,
      openPassDoorRad: 0.25,
      brokenWindshield: true,
      tiltedBumper: true,
      missingHeadlampSide: -1,
      rollRad: 0.09,
      pitchRad: 0.05,
      onCribbing: true,
      spareWheelOnGroundSide: 1,
      priceText: '$7 HULK|SCRAP IRON',
    });

    // --- D3. West Yard Scrap Mountains, Tire Rack & Parts Table ---
    addDetailedScrapHeap(props, propGeos, casters, occs, -129.0, YARD_FLOOR_Y, Z0 - 20.5, 3.6, 2.8, rng);
    addDetailedScrapHeap(props, propGeos, casters, occs, -129.0, YARD_FLOOR_Y, Z0 + 20.5, 3.5, 2.7, rng);
    addDetailedScrapHeap(props, propGeos, casters, occs, -135.5, YARD_FLOOR_Y, Z0 + 10.5, 2.8, 2.1, rng);
    addMarketTable(bake, tmpGeos, props, propGeos, casters, occs, -131.5, YARD_FLOOR_Y, Z0 - 9.2, 5.2, Math.PI * 0.5, 'hardware');
    addTireRack(bake, tmpGeos, props, propGeos, casters, occs, -137.8, YARD_FLOOR_Y, Z0 - 19.0, 6.2, Math.PI * 0.5);

    // West Yard Light Poles & Shadowed Spotlight
    for (const dz of [-16.0, 16.0]) {
      addWorldBox(bake, tmpGeos, casters, occs, -122.0, 3.8, Z0 + dz, 0.24, 7.6, 0.24, darkTimberMat, 4, true);
      addWorldAabbCollider(-122.0, Z0 + dz, 0.20, 0.20, 7.6, 0);
      addGooseneckLamp(bake, tmpGeos, -122.0, 6.95, Z0 + dz, -1, 0, true, 13, 22);
    }
    for (const dz of [-16.0, 0.0, 16.0]) {
      addGooseneckLamp(bake, tmpGeos, cFrontX - 0.15, cFrontH - 0.15, Z0 + dz, 1, 0, true, 11, 18);
    }
    addShadowedMarketConeLight(occs, bake, tmpGeos, -148.5, 4.30, Z0 - 6.0, -0.1, -1.0, 0.0, 32, 64, 19.0, 0xffc276, 0.44, 0.35);

    finalizeChunk('WestAutoWreckingAnnex', bake, tmpGeos, props, propGeos, cars, casters, -142.0, Z0, 38.0);
  }

  // =========================================================================
  // 9B. CHUNK E: HOMESTEAD BEHIND NORTH AUTO SCRAP SHED
  //     - Walkable Two-Story Farmhouse with Full Interior (x in [-72, -56], dz in [-64, -52])
  //     - Covered Front Porch (dz in [-52, -48.8]) & East Kitchen Stoop (x in [-56, -54.2])
  //     - Rustic Stone Water Well with Windlass & Bucket (x = -49.5, dz = -55.5)
  //     - Tall Animated 18-Blade Galvanized Metal Windmill & Cistern Tank (x = -46.0, dz = -63.5)
  // =========================================================================
  let windmillRotorGroup: THREE.Group | null = null;
  {
    const bake = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const props = new THREE.Group();
    const propGeos: THREE.BufferGeometry[] = [];
    const cars = new THREE.Group();
    const casters: StaticShadowCaster[] = [];
    const occs: StaticOccluderRecord[] = [];
    const Z0 = SALVAGE_CENTER_Z;

    // --- E1. Dusty Homestead Yard Apron extending seamlessly north of main East yard (dz in [-73, -45]) ---
    addWorldBox(bake, tmpGeos, casters, occs, -65.65, 0.0, Z0 - 59.0, 58.3, 0.05, 28.0, dustyYardMat, 12, false);
    // Packed gravel stepping paths cleanly proud (+16mm) of dusty yard apron (top 0.041 vs 0.025 -> zero Z-fighting!)
    addWorldBox(bake, tmpGeos, casters, occs, -76.5, 0.022, Z0 - 46.2, 26.0, 0.038, 2.8, gravelFloorMat, 6, false);
    addWorldBox(bake, tmpGeos, casters, occs, -49.5, 0.022, Z0 - 59.0, 9.2, 0.038, 13.0, gravelFloorMat, 6, false);

    // Separate lightweight proximity-culled chunk for the house interior (hidden beyond 56m -> zero distant draw calls!)
    const intBake = new THREE.Group();
    const intTmpGeos: THREE.BufferGeometry[] = [];
    const intProps = new THREE.Group();
    const intPropGeos: THREE.BufferGeometry[] = [];
    const intLightOccs: StaticOccluderRecord[] = [];
    const addIntBox = (
      wx: number,
      wy: number,
      wz: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      uvScale = 5,
      addToLightOcc = false,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale);
      intTmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(wx, wy, wz);
      if (rotX || rotY || rotZ) {
        mesh.rotation.order = 'YXZ';
        mesh.rotation.set(rotX, rotY, rotZ);
      }
      mesh.receiveShadow = true;
      intBake.add(mesh);
      if (addToLightOcc) {
        tmpEuler.set(rotX, rotY, rotZ, 'YXZ');
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(wx, wy, wz);
        tmpScale.set(w, h, d);
        const mat4 = new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale);
        intLightOccs.push(buildStaticOccluderRecord({ template: UNIT_BOX_OCCLUDER, matrix: mat4 }));
      }
    };

    // --- E2. Two-Story Farmhouse Exterior Shell, Porch, East Stoop & Roof (zero coplanar seams!) ---
    const hMinX = -72.0;
    const hMaxX = -56.0;
    const hMidX = -64.0; // 16m wide
    const hMinZ = Z0 - 64.0;
    const hMaxZ = Z0 - 52.0;
    const hMidZ = Z0 - 58.0; // 12m deep
    const wallT = 0.28;
    const f1Y = HOUSE_FLOOR1_Y; // 0.54
    const f2Y = HOUSE_FLOOR2_Y; // 3.94
    const eaveY = 7.24;
    const ridgeY = 10.64;

    // Stone rubble foundation plinth flush with exterior wall faces (16.28 x 12.28, y = 0..0.44)
    addWorldBox(bake, tmpGeos, casters, occs, hMidX, 0.22, hMidZ, 16.28, 0.44, 12.28, stonePlinthMat, 6, true);
    // Floor 1 warm oak floorboards strictly inside inner wall faces (zero overlap with exterior walls/porch!)
    addIntBox(hMidX, f1Y - 0.05, hMidZ, 15.72, 0.10, 11.72, houseOakFloorMat, 5, false);
    // Door threshold sill boards bridging cleanly across the open front & east doorways
    addWorldBox(bake, tmpGeos, casters, occs, hMidX, f1Y - 0.05, hMaxZ, 2.04, 0.10, wallT, darkTimberMat, 3, false);
    addWorldBox(bake, tmpGeos, casters, occs, hMaxX, f1Y - 0.05, Z0 - 55.7, wallT, 0.10, 1.84, darkTimberMat, 3, false);

    // Covered South Front Porch trimmed flush outside South outer wall (dz in [-51.86, -48.80] -> zero coplanar!)
    addWorldBox(bake, tmpGeos, casters, occs, hMidX, HOUSE_PORCH_Y - 0.06, Z0 - 50.33, 16.0, 0.12, 3.06, agedWoodMat, 5, true);
    // Stone porch piers grounding porch to y = 0 + porch columns (y = 0.50..3.60)
    for (const px of [-71.6, -68.6, -65.6, -62.4, -59.4, -56.4]) {
      addWorldBox(bake, tmpGeos, casters, occs, px, 0.19, Z0 - 49.05, 0.34, 0.38, 0.34, stonePlinthMat, 3, true);
      addWorldBox(bake, tmpGeos, casters, occs, px, HOUSE_PORCH_Y + 1.55, Z0 - 49.05, 0.20, 3.10, 0.20, houseTrimMat, 4, true);
      addWorldAabbCollider(px, Z0 - 49.05, 0.16, 0.16, 3.65, 0.2);
    }
    // Porch railings + balusters (leaving central 3.2m step opening x in [-65.6, -62.4] completely open!)
    const addPorchRailing = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
      const trimLen = Math.max(0.2, len - 0.20); // butt cleanly between porch columns (zero column overlap!)
      addWorldBox(bake, tmpGeos, casters, occs, mx, HOUSE_PORCH_Y + 0.90, mz, alongX ? trimLen : 0.11, 0.09, alongX ? 0.11 : trimLen, houseTrimMat, 4, true);
      addWorldBox(bake, tmpGeos, casters, occs, mx, HOUSE_PORCH_Y + 0.18, mz, alongX ? trimLen : 0.09, 0.08, alongX ? 0.09 : trimLen, houseTrimMat, 4, false);
      const spCount = Math.max(2, Math.floor(trimLen / 0.48));
      for (let i = 1; i < spCount; i++) {
        const t = i / spCount;
        addWorldBox(
          bake,
          tmpGeos,
          casters,
          occs,
          THREE.MathUtils.lerp(x0, x1, t),
          HOUSE_PORCH_Y + 0.54,
          THREE.MathUtils.lerp(z0, z1, t),
          0.055,
          0.64,
          0.055,
          houseTrimMat,
          2,
          false
        );
      }
      addWorldAabbCollider(mx, mz, (alongX ? len * 0.5 : 0.14), (alongX ? 0.14 : len * 0.5), HOUSE_PORCH_Y + 1.3, HOUSE_PORCH_Y - 0.1);
    };
    addPorchRailing(-71.6, Z0 - 49.05, -65.6, Z0 - 49.05);
    addPorchRailing(-62.4, Z0 - 49.05, -56.4, Z0 - 49.05);
    addPorchRailing(-71.6, Z0 - 51.85, -71.6, Z0 - 49.05);
    addPorchRailing(-56.4, Z0 - 51.85, -56.4, Z0 - 49.05);

    // Front Porch Steps (exact non-overlapping 0.40m treads -> zero coplanar side faces!)
    for (let si = 0; si < 4; si++) {
      const topY = THREE.MathUtils.lerp(0.14, HOUSE_PORCH_Y, si / 3);
      const sz = Z0 - 47.4 - si * 0.40;
      addWorldBox(bake, tmpGeos, casters, occs, hMidX, topY * 0.5, sz, 3.2, topY, 0.40, agedWoodMat, 4, true);
    }
    // Porch header beam & sloped corrugated-tin porch roof (tucked cleanly under 2nd-floor windows!)
    addWorldBox(bake, tmpGeos, casters, occs, hMidX, 3.62, Z0 - 49.05, 16.2, 0.24, 0.22, houseTrimMat, 5, true);
    const pRoofRun = 3.7;
    const pRoofRise = 0.62;
    const pRoofLen = Math.hypot(pRoofRun, pRoofRise);
    const pRoofAng = Math.atan2(pRoofRise, pRoofRun);
    addWorldBox(bake, tmpGeos, casters, occs, hMidX, 3.88, Z0 - 50.15, 16.6, 0.14, pRoofLen, corrugatedTinMat, 7, true, pRoofAng, 0, 0);

    // East Kitchen Side Stoop trimmed flush outside East outer wall (x in [-55.86, -54.20] -> zero coplanar!)
    addWorldBox(bake, tmpGeos, casters, occs, -55.03, HOUSE_PORCH_Y - 0.06, Z0 - 55.7, 1.66, 0.12, 3.4, agedWoodMat, 4, true);
    for (const sz of [Z0 - 57.2, Z0 - 54.2]) {
      addWorldBox(bake, tmpGeos, casters, occs, -54.35, 0.19, sz, 0.28, 0.38, 0.28, stonePlinthMat, 3, true);
      addWorldBox(bake, tmpGeos, casters, occs, -54.35, HOUSE_PORCH_Y + 1.45, sz, 0.16, 2.90, 0.16, houseTrimMat, 3, true);
      addWorldAabbCollider(-54.35, sz, 0.14, 0.14, 3.5, 0.2);
    }
    addWorldBox(bake, tmpGeos, casters, occs, -54.96, 3.52, Z0 - 55.7, 1.98, 0.14, 3.7, corrugatedTinMat, 5, true, 0, 0, -0.18);
    // Exact non-overlapping 0.35m east stoop steps -> zero coplanar side faces!
    for (let si = 0; si < 4; si++) {
      const topY = THREE.MathUtils.lerp(0.14, HOUSE_PORCH_Y, si / 3);
      const sx = -52.975 - si * 0.35;
      addWorldBox(bake, tmpGeos, casters, occs, sx, topY * 0.5, Z0 - 55.7, 0.35, topY, 2.2, agedWoodMat, 4, true);
    }

    // Helper: add framed window with non-coplanar sill, header, jambs, cross-mullions (casting crisp shadows!) & shutters
    const addFramedWindow = (
      wx: number,
      wyBottom: number,
      wz: number,
      winW: number,
      winH: number,
      axis: 'NS' | 'EW',
      outSign: -1 | 1
    ) => {
      const wyMid = wyBottom + winH * 0.5;
      if (axis === 'NS') {
        addWorldBox(bake, tmpGeos, casters, occs, wx, wyBottom - 0.05, wz + outSign * 0.16, winW + 0.26, 0.10, 0.16, houseTrimMat, 3, false);
        addWorldBox(bake, tmpGeos, casters, occs, wx, wyBottom + winH + 0.06, wz + outSign * 0.16, winW + 0.26, 0.12, 0.14, houseTrimMat, 3, false);
        addWorldBox(bake, tmpGeos, casters, occs, wx - winW * 0.5, wyMid, wz, 0.07, winH - 0.02, wallT + 0.04, houseTrimMat, 3, false);
        addWorldBox(bake, tmpGeos, casters, occs, wx + winW * 0.5, wyMid, wz, 0.07, winH - 0.02, wallT + 0.04, houseTrimMat, 3, false);
        // Stepped cross-mullion depths (0.068 vs 0.048) -> zero center-cross coplanar Z-fighting!
        addWorldBox(bake, tmpGeos, casters, occs, wx, wyMid, wz, 0.055, winH - 0.04, 0.068, houseTrimMat, 2, true);
        addWorldBox(bake, tmpGeos, casters, occs, wx, wyMid, wz, winW - 0.04, 0.055, 0.048, houseTrimMat, 2, true);
        const gp = new THREE.Mesh(new THREE.BoxGeometry(winW - 0.08, winH - 0.08, 0.016), crackedGlassMat);
        tmpGeos.push(gp.geometry as THREE.BufferGeometry);
        gp.position.set(wx, wyMid, wz);
        bake.add(gp);
        for (const sgn of [-1, 1] as const) {
          addWorldBox(bake, tmpGeos, casters, occs, wx + sgn * (winW * 0.5 + 0.26), wyMid, wz + outSign * 0.18, 0.42, winH, 0.055, shutterGreenMat, 3, false);
        }
      } else {
        addWorldBox(bake, tmpGeos, casters, occs, wx + outSign * 0.16, wyBottom - 0.05, wz, 0.16, 0.10, winW + 0.26, houseTrimMat, 3, false);
        addWorldBox(bake, tmpGeos, casters, occs, wx + outSign * 0.16, wyBottom + winH + 0.06, wz, 0.14, 0.12, winW + 0.26, houseTrimMat, 3, false);
        addWorldBox(bake, tmpGeos, casters, occs, wx, wyMid, wz - winW * 0.5, wallT + 0.04, winH - 0.02, 0.07, houseTrimMat, 3, false);
        addWorldBox(bake, tmpGeos, casters, occs, wx, wyMid, wz + winW * 0.5, wallT + 0.04, winH - 0.02, 0.07, houseTrimMat, 3, false);
        addWorldBox(bake, tmpGeos, casters, occs, wx, wyMid, wz, 0.068, winH - 0.04, 0.055, houseTrimMat, 2, true);
        addWorldBox(bake, tmpGeos, casters, occs, wx, wyMid, wz, 0.048, 0.055, winW - 0.04, houseTrimMat, 2, true);
        const gp = new THREE.Mesh(new THREE.BoxGeometry(0.016, winH - 0.08, winW - 0.08), crackedGlassMat);
        tmpGeos.push(gp.geometry as THREE.BufferGeometry);
        gp.position.set(wx, wyMid, wz);
        bake.add(gp);
        for (const sgn of [-1, 1] as const) {
          addWorldBox(bake, tmpGeos, casters, occs, wx + outSign * 0.18, wyMid, wz + sgn * (winW * 0.5 + 0.26), 0.055, winH, 0.42, shutterGreenMat, 3, false);
        }
      }
    };

    // Helper: build a clean 1-story exterior wall strip along X or Z with exact window/door openings (zero overlaps!)
    const addPiercedWall = (
      axis: 'NS' | 'EW',
      fixedCoord: number,
      spanStart: number,
      spanEnd: number,
      yBot: number,
      yTop: number,
      outSign: -1 | 1,
      openings: Array<{ s0: number; s1: number; y0: number; y1: number; isWindow: boolean }>
    ) => {
      const sorted = [...openings].sort((a, b) => a.s0 - b.s0);
      const emitRect = (a: number, b: number, lo: number, hi: number, withCol: boolean) => {
        const len = b - a;
        const h = hi - lo;
        if (len <= 0.02 || h <= 0.02) return;
        const mid = (a + b) * 0.5;
        const my = (lo + hi) * 0.5;
        const wx = axis === 'NS' ? mid : fixedCoord;
        const wz = axis === 'NS' ? fixedCoord : mid;
        const w = axis === 'NS' ? len : wallT;
        const d = axis === 'NS' ? wallT : len;
        addWorldBox(bake, tmpGeos, casters, occs, wx, my, wz, w, h, d, houseSidingMat, 5, true);
        if (withCol) {
          addWorldAabbCollider(wx, wz, w * 0.5 + 0.04, d * 0.5 + 0.04, hi, lo - 0.05);
        }
      };

      let cursor = spanStart;
      for (const op of sorted) {
        if (op.s0 > cursor + 0.02) {
          emitRect(cursor, op.s0, yBot, yTop, true);
        }
        if (op.y0 > yBot + 0.02) {
          emitRect(op.s0, op.s1, yBot, op.y0, true);
        }
        if (op.y1 < yTop - 0.02) {
          emitRect(op.s0, op.s1, op.y1, yTop, false);
        }
        if (op.isWindow) {
          const mid = (op.s0 + op.s1) * 0.5;
          const halfLen = (op.s1 - op.s0) * 0.5;
          addWorldAabbCollider(
            axis === 'NS' ? mid : fixedCoord,
            axis === 'NS' ? fixedCoord : mid,
            axis === 'NS' ? halfLen : wallT * 0.5 + 0.04,
            axis === 'NS' ? wallT * 0.5 + 0.04 : halfLen,
            op.y1,
            op.y0
          );
          addFramedWindow(
            axis === 'NS' ? mid : fixedCoord,
            op.y0,
            axis === 'NS' ? fixedCoord : mid,
            op.s1 - op.s0,
            op.y1 - op.y0,
            axis,
            outSign
          );
        }
        cursor = op.s1;
      }
      if (spanEnd > cursor + 0.02) {
        emitRect(cursor, spanEnd, yBot, yTop, true);
      }
    };

    // Floor 1 & Floor 2 Exterior Walls (N/S full 16m, E/W trimmed between ±0.14 inner faces -> zero corner overlap!)
    addPiercedWall('NS', hMaxZ, hMinX, hMaxX, f1Y, f2Y, 1, [
      { s0: -69.8, s1: -67.6, y0: f1Y + 0.84, y1: f1Y + 2.24, isWindow: true },
      { s0: -65.0, s1: -63.0, y0: f1Y, y1: f1Y + 2.50, isWindow: false },
      { s0: -60.4, s1: -58.2, y0: f1Y + 0.84, y1: f1Y + 2.24, isWindow: true },
    ]);
    addPiercedWall('NS', hMaxZ, hMinX, hMaxX, f2Y, eaveY, 1, [
      { s0: -69.8, s1: -67.6, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
      { s0: -65.0, s1: -63.0, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
      { s0: -60.4, s1: -58.2, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
    ]);

    addPiercedWall('NS', hMinZ, hMinX, hMaxX, f1Y, f2Y, -1, [
      { s0: -69.8, s1: -67.6, y0: f1Y + 0.84, y1: f1Y + 2.24, isWindow: true },
      { s0: -60.2, s1: -58.0, y0: f1Y + 0.96, y1: f1Y + 2.24, isWindow: true },
    ]);
    addPiercedWall('NS', hMinZ, hMinX, hMaxX, f2Y, eaveY, -1, [
      { s0: -69.8, s1: -67.6, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
      { s0: -65.4, s1: -63.6, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
      { s0: -59.6, s1: -57.6, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
    ]);

    addPiercedWall('EW', hMinX, hMinZ + 0.14, hMaxZ - 0.14, f1Y, f2Y, -1, [
      { s0: Z0 - 62.2, s1: Z0 - 60.4, y0: f1Y + 0.84, y1: f1Y + 2.24, isWindow: true },
      { s0: Z0 - 55.4, s1: Z0 - 53.6, y0: f1Y + 0.84, y1: f1Y + 2.24, isWindow: true },
    ]);
    addPiercedWall('EW', hMinX, hMinZ + 0.14, hMaxZ - 0.14, f2Y, eaveY, -1, [
      { s0: Z0 - 62.2, s1: Z0 - 60.4, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
      { s0: Z0 - 55.4, s1: Z0 - 53.6, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
    ]);

    addPiercedWall('EW', hMaxX, hMinZ + 0.14, hMaxZ - 0.14, f1Y, f2Y, 1, [
      { s0: Z0 - 61.8, s1: Z0 - 59.8, y0: f1Y + 0.96, y1: f1Y + 2.24, isWindow: true },
      { s0: Z0 - 56.6, s1: Z0 - 54.8, y0: f1Y, y1: f1Y + 2.46, isWindow: false },
    ]);
    addPiercedWall('EW', hMaxX, hMinZ + 0.14, hMaxZ - 0.14, f2Y, eaveY, 1, [
      { s0: Z0 - 61.8, s1: Z0 - 59.8, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
      { s0: Z0 - 56.6, s1: Z0 - 54.6, y0: f2Y + 0.84, y1: f2Y + 2.24, isWindow: true },
    ]);

    // White corner trim boards proudly framing exterior wall corners
    for (const cx of [hMinX - 0.16, hMaxX + 0.16]) {
      for (const cz of [hMinZ - 0.16, hMaxZ + 0.16]) {
        addWorldBox(bake, tmpGeos, casters, occs, cx, (f1Y + eaveY) * 0.5, cz, 0.16, eaveY - f1Y, 0.16, houseTrimMat, 4, false);
      }
    }

    // Swung-Open Paneled Oak Front Door & East Kitchen Door (casting crisp shadows in doorway!)
    addWorldBox(bake, tmpGeos, casters, occs, -64.86, f1Y + 1.24, hMaxZ - 0.96, 0.08, 2.44, 1.56, darkTimberMat, 4, true, 0, -0.22, 0);
    addWorldBox(bake, tmpGeos, casters, occs, hMaxX - 0.92, f1Y + 1.22, Z0 - 54.96, 1.48, 2.40, 0.08, darkTimberMat, 4, true, 0, -0.22, 0);

    // Tall Exterior Fieldstone Chimney Stack on West Wall (non-overlapping vertical stages y = 0..6.4, 6.4..11.5, 11.5..11.74!)
    addWorldBox(bake, tmpGeos, casters, occs, hMinX - 0.66, 3.20, hMidZ, 1.04, 6.40, 2.55, stonePlinthMat, 6, true);
    addWorldBox(bake, tmpGeos, casters, occs, hMinX - 0.58, 8.95, hMidZ, 0.86, 5.10, 1.72, stonePlinthMat, 6, true);
    addWorldBox(bake, tmpGeos, casters, occs, hMinX - 0.58, 11.62, hMidZ, 1.02, 0.24, 1.90, stonePlinthMat, 4, true);
    addPropCyl(props, propGeos, hMinX - 0.58, 12.02, hMidZ - 0.36, 0.16, 0.19, 0.56, 8, COLOR_RUST_LIGHT);
    addPropCyl(props, propGeos, hMinX - 0.58, 12.02, hMidZ + 0.36, 0.16, 0.19, 0.56, 8, COLOR_RUST_LIGHT);
    addWorldAabbCollider(hMinX - 0.66, hMidZ, 0.58, 1.35, 11.8, 0);

    // Pitched Cedar-Shingle Gable Roof + West/East Triangular Gables + South Front Dormer
    const roofHalfZ = 6.55;
    const roofRiseY = ridgeY - (eaveY - 0.30);
    const roofSlopeLen = Math.hypot(roofHalfZ, roofRiseY) + 0.25;
    const roofAng = Math.atan2(roofRiseY, roofHalfZ);
    for (const sgn of [-1, 1] as const) {
      addWorldBox(
        bake,
        tmpGeos,
        casters,
        occs,
        hMidX,
        (eaveY - 0.30 + ridgeY) * 0.5,
        hMidZ + sgn * (roofHalfZ * 0.5),
        17.6,
        0.24,
        roofSlopeLen,
        cedarShingleMat,
        7,
        true,
        sgn * roofAng,
        0,
        0
      );
    }
    addWorldBox(bake, tmpGeos, casters, occs, hMidX, ridgeY + 0.12, hMidZ, 17.8, 0.24, 0.34, darkTimberMat, 5, true);
    for (const wx of [hMinX, hMaxX]) {
      const gShape = new THREE.Shape();
      gShape.moveTo(-6.0, 0);
      gShape.lineTo(6.0, 0);
      gShape.lineTo(0, ridgeY - eaveY);
      gShape.closePath();
      const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: wallT, bevelEnabled: false });
      gGeo.translate(0, 0, -wallT * 0.5);
      gGeo.rotateY(Math.PI * 0.5);
      const uvA = gGeo.attributes.uv;
      for (let i = 0; i < uvA.count; i++) {
        uvA.setXY(i, uvA.getX(i) / 5.0, uvA.getY(i) / 5.0);
      }
      tmpGeos.push(gGeo);
      const gm = new THREE.Mesh(gGeo, houseSidingMat);
      gm.position.set(wx, eaveY, hMidZ);
      gm.receiveShadow = true;
      bake.add(gm);
      pushGableShadow(casters, occs, wx, eaveY, hMidZ, 12.0, ridgeY - eaveY, wallT, Math.PI * 0.5);
    }
    // South Roof Dormer Window
    addWorldBox(bake, tmpGeos, casters, occs, hMidX, 8.65, Z0 - 54.4, 2.6, 1.85, 2.4, houseSidingMat, 4, true);
    for (const sgn of [-1, 1] as const) {
      addWorldBox(bake, tmpGeos, casters, occs, hMidX + sgn * 0.78, 9.82, Z0 - 54.2, 1.85, 0.16, 2.85, cedarShingleMat, 4, true, 0, 0, -sgn * 0.54);
    }
    addWorldBox(bake, tmpGeos, casters, occs, hMidX, 8.65, Z0 - 53.15, 1.35, 1.15, 0.08, houseTrimMat, 3, false);

    // Porch Wooden Rocking Chairs (exterior chunk so visible from yard)
    for (const rx of [-68.8, -59.2]) {
      addPropBox(props, propGeos, rx, HOUSE_PORCH_Y + 0.44, Z0 - 50.55, 0.62, 0.07, 0.58, COLOR_WOOD_SLAT);
      addPropBox(props, propGeos, rx, HOUSE_PORCH_Y + 0.82, Z0 - 50.83, 0.62, 0.74, 0.07, COLOR_WOOD_SLAT, -0.14, 0, 0);
      addPropBox(props, propGeos, rx - 0.28, HOUSE_PORCH_Y + 0.22, Z0 - 50.55, 0.06, 0.44, 0.82, COLOR_TIMBER_BLOCK);
      addPropBox(props, propGeos, rx + 0.28, HOUSE_PORCH_Y + 0.22, Z0 - 50.55, 0.06, 0.44, 0.82, COLOR_TIMBER_BLOCK);
      addWorldAabbCollider(rx, Z0 - 50.55, 0.40, 0.45, HOUSE_PORCH_Y + 1.15, HOUSE_PORCH_Y - 0.1);
    }

    // Rain shelters & sky obstacle for entire two-story house + porch + east stoop
    rainShelters.push(
      { minX: hMinX - 0.6, maxX: hMaxX + 0.6, minY: 0, maxY: ridgeY, minZ: hMinZ - 0.6, maxZ: Z0 - 48.2 },
      { minX: hMaxX, maxX: -53.8, minY: 0, maxY: 3.8, minZ: Z0 - 57.6, maxZ: Z0 - 53.8 }
    );
    skyObstacles.push({
      minX: hMinX - 1.2,
      maxX: hMaxX + 1.2,
      minZ: hMinZ - 1.0,
      maxZ: Z0 - 48.0,
      minY: 0,
      maxY: 12.6,
    });

    // --- E3. OPTIMIZED HOUSE INTERIOR CHUNK: Second-Floor Slabs, UNBLOCKED Staircase & Exposed Beams ---
    // 3 non-overlapping rectangular floor slabs leaving stairwell x in [-67.2, -61.8], dz in [-63.86, -61.65] open!
    addIntBox(hMidX, f2Y - 0.11, Z0 - 56.90, 15.72, 0.22, 9.50, houseOakFloorMat, 5, true);
    addIntBox(-69.53, f2Y - 0.11, Z0 - 62.755, 4.66, 0.22, 2.21, houseOakFloorMat, 5, true);
    addIntBox(-58.97, f2Y - 0.11, Z0 - 62.755, 5.66, 0.22, 2.21, houseOakFloorMat, 5, true);

    // Exposed dark oak ceiling joists on Floor 1 & collar ties on Floor 2 (lightweight Lambert)
    for (const jx of [-69.6, -66.8, -64.0, -61.2, -58.4]) {
      addIntBox(jx, f2Y - 0.32, Z0 - 56.90, 0.18, 0.20, 9.40, houseInteriorTimberMat, 4, false);
      addIntBox(jx, eaveY + 0.12, hMidZ, 0.20, 0.22, 11.70, houseInteriorTimberMat, 4, false);
    }

    // UNBLOCKED Walkable Closed-Riser Oak Staircase (West -66.8 -> East -61.8 along North Wall, dz in [-63.74, -61.80])
    // Exact non-overlapping step widths (5.0 / 15) resting cleanly from Floor 1 up to each tread top -> ZERO coplanars & ZERO blockage!
    const stairSteps = 15;
    const stairRun = 5.0;
    const stairRise = f2Y - f1Y; // 3.40m
    const stepW = stairRun / stairSteps;
    for (let si = 0; si < stairSteps; si++) {
      const sx = -66.8 + (si + 0.5) * stepW;
      const topY = f1Y + ((si + 1) / stairSteps) * stairRise;
      const colH = topY - f1Y;
      addIntBox(sx, f1Y + colH * 0.5, Z0 - 62.77, stepW, colH, 1.92, houseOakFloorMat, 3, si % 3 === 2);
    }
    // Sloped stair stringer & handrail along South stair edge (dz = -61.73, cleanly proud of 1.92m treads -> zero coplanar!)
    const stLen = Math.hypot(stairRun, stairRise);
    const stAng = Math.atan2(stairRise, stairRun);
    addIntBox(-64.3, (f1Y + f2Y) * 0.5 - 0.14, Z0 - 61.73, stLen, 0.24, 0.10, houseInteriorTimberMat, 4, false, 0, 0, stAng);
    addIntBox(-64.3, (f1Y + f2Y) * 0.5 + 0.88, Z0 - 61.73, stLen, 0.08, 0.10, houseInteriorTimberMat, 4, false, 0, 0, stAng);
    addIntBox(-66.86, f1Y + 0.54, Z0 - 61.73, 0.14, 1.08, 0.14, houseInteriorTimberMat, 3, false);
    addIntBox(-61.78, f2Y + 0.52, Z0 - 61.68, 0.14, 1.04, 0.14, houseInteriorTimberMat, 3, false);
    // Low Floor-1 back-of-stair collider ONLY under the high east end (x in [-63.0, -61.8], maxY = 2.15 << stairY(-63.45) = 2.82 -> 100% UNBLOCKED climbing up or down!)
    addWorldAabbCollider(-62.4, Z0 - 62.77, 0.60, 0.96, 2.15, f1Y - 0.1);

    // Upstairs Stairwell Protective Balustrade Railing (Floor 2 ONLY along west opening; south handrail runs Floor 1 -> Floor 2 to guard solid stair stringer!)
    addIntBox(-64.5, f2Y + 0.96, Z0 - 61.65, 5.45, 0.09, 0.10, houseInteriorTimberMat, 4, false);
    addIntBox(-67.2, f2Y + 0.96, Z0 - 62.75, 0.10, 0.09, 2.25, houseInteriorTimberMat, 4, false);
    for (let bi = 0; bi <= 9; bi++) {
      const bx = -67.15 + bi * 0.58;
      addIntBox(bx, f2Y + 0.48, Z0 - 61.65, 0.055, 0.90, 0.055, houseInteriorTimberMat, 2, false);
    }
    for (let bi = 1; bi <= 3; bi++) {
      addIntBox(-67.2, f2Y + 0.48, Z0 - 61.65 - bi * 0.54, 0.055, 0.90, 0.055, houseInteriorTimberMat, 2, false);
    }
    // Slim south handrail/stringer collider along main stair run (x in [-66.5, -61.75], dz in [-61.73, -61.57] -> 2.09m clear chute to North wall!)
    addWorldAabbCollider(-64.125, Z0 - 61.65, 2.375, 0.08, f2Y + 1.5, f1Y - 0.1);
    // Floor-2-only balustrade colliders over the west bottom stair entrance (x in [-67.25, -66.5] & west rail at x = -67.2)
    addWorldAabbCollider(-66.875, Z0 - 61.65, 0.375, 0.10, f2Y + 1.5, f2Y - 0.1);
    addWorldAabbCollider(-67.2, Z0 - 62.75, 0.14, 1.15, f2Y + 1.5, f2Y - 0.1);

    // --- E4. Floor 1 Detailed Interior Furnishings (Zero Coplanars, Lightweight Vertex-Colored Props!) ---
    // West Parlor Fieldstone Fireplace cleanly stacked in 4 non-overlapping tiers flush against West inner wall (-71.86)
    addIntBox(-71.41, f1Y + 0.10, hMidZ, 0.90, 0.20, 2.46, stonePlinthMat, 4, true); // hearth: f1Y .. f1Y+0.20
    addIntBox(-71.50, f1Y + 0.75, hMidZ - 0.92, 0.72, 1.10, 0.58, stonePlinthMat, 4, true); // N jamb: f1Y+0.20 .. f1Y+1.30
    addIntBox(-71.50, f1Y + 0.75, hMidZ + 0.92, 0.72, 1.10, 0.58, stonePlinthMat, 4, true); // S jamb: f1Y+0.20 .. f1Y+1.30
    addIntBox(-71.39, f1Y + 1.37, hMidZ, 0.94, 0.14, 2.66, houseInteriorTimberMat, 4, true); // mantel: f1Y+1.30 .. f1Y+1.44
    addIntBox(-71.50, f1Y + 2.31, hMidZ, 0.72, 1.74, 2.42, stonePlinthMat, 5, true); // breast: f1Y+1.44 .. f1Y+3.18 (= f2Y - 0.22)
    addPropBox(intProps, intPropGeos, -71.24, f1Y + 1.60, hMidZ, 0.18, 0.32, 0.42, COLOR_BRASS);
    addPropCyl(intProps, intPropGeos, -71.34, f1Y + 0.30, hMidZ - 0.18, 0.09, 0.09, 0.85, 7, 0x3b2616, Math.PI * 0.5, 0.12, 0);
    addPropCyl(intProps, intPropGeos, -71.30, f1Y + 0.30, hMidZ + 0.16, 0.08, 0.08, 0.82, 7, 0x452c1a, Math.PI * 0.5, -0.15, 0);
    const emberMesh = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.10, 0.76), emberGlowMat);
    intTmpGeos.push(emberMesh.geometry as THREE.BufferGeometry);
    emberMesh.position.set(-71.36, f1Y + 0.25, hMidZ);
    intBake.add(emberMesh);
    addWorldAabbCollider(-71.45, hMidZ, 0.55, 1.28, f2Y - 0.15, f1Y - 0.1);

    // Braided Parlor Rug (clean +12mm tier separation -> zero Z-fighting!)
    addPropBox(intProps, intPropGeos, -68.6, f1Y + 0.012, hMidZ, 3.6, 0.020, 4.4, 0x763b2d);
    addPropBox(intProps, intPropGeos, -68.6, f1Y + 0.028, hMidZ, 2.9, 0.014, 3.7, 0x9b7a4c);

    // Tufted Vintage Parlor Sofa (clean non-overlapping armrests flanking 1.84m seat & backrest -> zero end coplanars!)
    addPropBox(intProps, intPropGeos, -67.14, f1Y + 0.22, hMidZ, 0.82, 0.34, 1.84, 0x5c3424);
    addPropBox(intProps, intPropGeos, -66.74, f1Y + 0.66, hMidZ, 0.22, 0.56, 1.84, 0x693c2a);
    addPropBox(intProps, intPropGeos, -67.10, f1Y + 0.42, hMidZ - 1.02, 0.92, 0.52, 0.20, 0x4d2a1c);
    addPropBox(intProps, intPropGeos, -67.10, f1Y + 0.42, hMidZ + 1.02, 0.92, 0.52, 0.20, 0x4d2a1c);
    addWorldAabbCollider(-67.1, hMidZ, 0.52, 1.15, f1Y + 1.1, f1Y - 0.1);

    // Oak Coffee Table + Brass Table Lamp (x = -68.9, dz = -58.0)
    addPropBox(intProps, intPropGeos, -68.9, f1Y + 0.46, hMidZ, 0.72, 0.07, 1.32, COLOR_WOOD_SLAT);
    for (const lx of [-0.30, 0.30]) {
      for (const lz of [-0.56, 0.56]) {
        addPropBox(intProps, intPropGeos, -68.9 + lx, f1Y + 0.215, hMidZ + lz, 0.07, 0.42, 0.07, COLOR_TIMBER_BLOCK);
      }
    }
    addPropCyl(intProps, intPropGeos, -68.9, f1Y + 0.64, hMidZ - 0.36, 0.06, 0.09, 0.28, 8, COLOR_BRASS);
    addPropCyl(intProps, intPropGeos, -68.9, f1Y + 0.84, hMidZ - 0.36, 0.12, 0.19, 0.22, 8, 0xd8c298);
    addWorldAabbCollider(-68.9, hMidZ, 0.42, 0.72, f1Y + 0.9, f1Y - 0.1);

    // Parlor Armchair & Real Open-Shelf Stocked Bookshelf (zero solid-box Z-fighting!)
    addPropBox(intProps, intPropGeos, -69.2, f1Y + 0.24, Z0 - 54.5, 0.82, 0.36, 0.84, 0x45584a, 0, 0.42, 0);
    addPropBox(intProps, intPropGeos, -69.42, f1Y + 0.64, Z0 - 54.22, 0.82, 0.50, 0.20, 0x3b4d40, 0, 0.42, 0);
    addWorldAabbCollider(-69.2, Z0 - 54.5, 0.52, 0.52, f1Y + 1.0, f1Y - 0.1);

    // Open-shelf oak bookcase (thin back board, 2 side cheeks, 5 shelves, books resting cleanly ON shelves!)
    addIntBox(-69.6, f1Y + 1.15, Z0 - 63.68, 2.20, 2.30, 0.06, houseInteriorTimberMat, 4, false);
    addIntBox(-70.66, f1Y + 1.15, Z0 - 63.44, 0.08, 2.30, 0.44, houseInteriorTimberMat, 3, false);
    addIntBox(-68.54, f1Y + 1.15, Z0 - 63.44, 0.08, 2.30, 0.44, houseInteriorTimberMat, 3, false);
    for (let row = 0; row < 5; row++) {
      const sy = f1Y + 0.24 + row * 0.48;
      addIntBox(-69.6, sy, Z0 - 63.44, 2.04, 0.05, 0.42, houseInteriorTimberMat, 3, false);
      if (row < 4) {
        for (let bk = 0; bk < 7; bk++) {
          addPropBox(
            intProps,
            intPropGeos,
            -70.44 + bk * 0.28,
            sy + 0.18,
            Z0 - 63.44,
            0.16,
            0.30,
            0.26,
            bk % 3 === 0 ? 0x6f2d24 : bk % 3 === 1 ? 0x2c4654 : 0x7d6034
          );
        }
      }
    }
    addWorldAabbCollider(-69.6, Z0 - 63.45, 1.15, 0.32, f1Y + 2.4, f1Y - 0.1);

    // East Farmhouse Dining Table & 4 Wooden Chairs
    addPropBox(intProps, intPropGeos, -59.6, f1Y + 0.78, Z0 - 54.0, 2.25, 0.08, 1.15, COLOR_WOOD_SLAT);
    for (const lx of [-0.95, 0.95]) {
      for (const lz of [-0.45, 0.45]) {
        addPropBox(intProps, intPropGeos, -59.6 + lx, f1Y + 0.37, Z0 - 54.0 + lz, 0.09, 0.74, 0.09, COLOR_TIMBER_BLOCK);
      }
    }
    for (const cx of [-60.15, -59.05]) {
      for (const sgn of [-1, 1] as const) {
        addPropBox(intProps, intPropGeos, cx, f1Y + 0.46, Z0 - 54.0 + sgn * 0.78, 0.44, 0.06, 0.44, COLOR_TIMBER_BLOCK);
        addPropBox(intProps, intPropGeos, cx, f1Y + 0.78, Z0 - 54.0 + sgn * 0.96, 0.44, 0.58, 0.06, COLOR_TIMBER_BLOCK);
        addPropBox(intProps, intPropGeos, cx, f1Y + 0.215, Z0 - 54.0 + sgn * 0.78, 0.36, 0.43, 0.36, COLOR_TIMBER_BLOCK);
      }
    }
    addWorldAabbCollider(-59.6, Z0 - 54.0, 1.25, 1.05, f1Y + 1.1, f1Y - 0.1);

    // Cast-Iron Wood Cookstove + Stovepipe + Oak Butcher Counter (NE Kitchen Bay)
    addPropBox(intProps, intPropGeos, -57.1, f1Y + 0.44, Z0 - 62.6, 1.25, 0.88, 0.88, COLOR_IRON);
    addPropCyl(intProps, intPropGeos, -57.4, f1Y + 0.90, Z0 - 62.5, 0.16, 0.16, 0.04, 8, COLOR_RUST_DARK);
    addPropCyl(intProps, intPropGeos, -56.9, f1Y + 0.90, Z0 - 62.5, 0.14, 0.14, 0.04, 8, COLOR_COPPER);
    addPropCyl(intProps, intPropGeos, -57.1, f1Y + 2.05, Z0 - 62.9, 0.09, 0.09, 2.34, 8, COLOR_IRON);
    addWorldAabbCollider(-57.1, Z0 - 62.6, 0.72, 0.56, f2Y - 0.15, f1Y - 0.1);

    addIntBox(-59.8, f1Y + 0.46, Z0 - 63.3, 3.0, 0.92, 0.78, houseOakFloorMat, 4, false);
    addPropBox(intProps, intPropGeos, -59.8, f1Y + 0.945, Z0 - 63.3, 0.72, 0.04, 0.52, COLOR_CHROME_TARNISHED);
    addPropCyl(intProps, intPropGeos, -58.9, f1Y + 1.08, Z0 - 63.2, 0.14, 0.14, 0.24, 8, COLOR_COPPER);
    addWorldAabbCollider(-59.8, Z0 - 63.3, 1.56, 0.46, f1Y + 1.15, f1Y - 0.1);

    // --- E5. Floor 2 Interior Partitions & Furnishings (Master Bedroom, Study Landing, Spare Room) ---
    // West Master Bedroom Partition (x = -65.2, open doorway dz in [-58.6, -56.4]) — Floor 2 ONLY!
    addIntBox(-65.2, f2Y + 1.65, Z0 - 60.12, 0.20, 3.30, 3.04, housePlasterMat, 4, true);
    addIntBox(-65.2, f2Y + 1.65, Z0 - 54.27, 0.20, 3.30, 4.24, housePlasterMat, 4, true);
    addIntBox(-65.2, f2Y + 2.86, Z0 - 57.50, 0.20, 0.88, 2.20, housePlasterMat, 4, false);
    addWorldAabbCollider(-65.2, Z0 - 60.12, 0.16, 1.54, eaveY, f2Y - 0.1);
    addWorldAabbCollider(-65.2, Z0 - 54.27, 0.16, 2.14, eaveY, f2Y - 0.1);

    // East Spare Room Partition (x = -60.0, open doorway dz in [-60.6, -58.4]) — Floor 2 ONLY!
    addIntBox(-60.0, f2Y + 1.65, Z0 - 55.27, 0.20, 3.30, 6.24, housePlasterMat, 4, true);
    addIntBox(-60.0, f2Y + 2.86, Z0 - 59.50, 0.20, 0.88, 2.20, housePlasterMat, 4, false);
    addWorldAabbCollider(-60.0, Z0 - 55.27, 0.16, 3.14, eaveY, f2Y - 0.1);

    // West Master Bedroom: Oak & Brass Four-Poster Bed, Quilt, Pillows, Nightstand, Lamp, Wardrobe & Rug!
    addPropBox(intProps, intPropGeos, -68.6, f2Y + 0.014, Z0 - 56.8, 3.4, 0.02, 3.8, 0x455a56);
    addPropBox(intProps, intPropGeos, -69.9, f2Y + 0.42, Z0 - 55.0, 2.15, 0.44, 1.75, 0x6b3a2e);
    addPropBox(intProps, intPropGeos, -70.6, f2Y + 0.72, Z0 - 54.55, 0.44, 0.16, 0.62, 0xd8cdb8);
    addPropBox(intProps, intPropGeos, -70.6, f2Y + 0.72, Z0 - 55.45, 0.44, 0.16, 0.62, 0xd8cdb8);
    for (const bx of [-70.98, -68.82]) {
      for (const bz of [Z0 - 55.88, Z0 - 54.12]) {
        addPropCyl(intProps, intPropGeos, bx, f2Y + 0.96, bz, 0.055, 0.055, 1.92, 7, COLOR_TIMBER_BLOCK);
        addPropCyl(intProps, intPropGeos, bx, f2Y + 1.96, bz, 0.075, 0.075, 0.10, 7, COLOR_BRASS);
      }
    }
    addWorldAabbCollider(-69.9, Z0 - 55.0, 1.15, 0.95, f2Y + 1.4, f2Y - 0.1);

    // Nightstand + glowing amber bedroom lamp + tall oak wardrobe
    addPropBox(intProps, intPropGeos, -71.0, f2Y + 0.34, Z0 - 56.8, 0.56, 0.68, 0.56, COLOR_TIMBER_BLOCK);
    addPropCyl(intProps, intPropGeos, -71.0, f2Y + 0.80, Z0 - 56.8, 0.07, 0.09, 0.24, 7, COLOR_BRASS);
    const bedBulb = new THREE.Mesh(new THREE.SphereGeometry(0.10, 7, 5), warmBulbMat);
    intTmpGeos.push(bedBulb.geometry as THREE.BufferGeometry);
    bedBulb.position.set(-71.0, f2Y + 0.96, Z0 - 56.8);
    intBake.add(bedBulb);
    addWorldAabbCollider(-71.0, Z0 - 56.8, 0.35, 0.35, f2Y + 1.1, f2Y - 0.1);

    addIntBox(-68.8, f2Y + 1.12, Z0 - 61.1, 1.85, 2.24, 0.68, houseInteriorTimberMat, 4, false);
    addWorldAabbCollider(-68.8, Z0 - 61.1, 0.98, 0.40, f2Y + 2.3, f2Y - 0.1);

    // Central Upper Hallway Writing Desk overlooking South Market Window
    addPropBox(intProps, intPropGeos, -62.7, f2Y + 0.78, Z0 - 53.0, 1.55, 0.07, 0.76, COLOR_WOOD_SLAT);
    for (const dx of [-0.68, 0.68]) {
      addPropBox(intProps, intPropGeos, -62.7 + dx, f2Y + 0.37, Z0 - 53.0, 0.14, 0.74, 0.68, COLOR_TIMBER_BLOCK);
    }
    addPropCyl(intProps, intPropGeos, -62.2, f2Y + 0.95, Z0 - 53.0, 0.06, 0.08, 0.26, 7, COLOR_BRASS);
    addWorldAabbCollider(-62.7, Z0 - 53.0, 0.85, 0.46, f2Y + 1.1, f2Y - 0.1);

    // East Spare Room: Iron-Frame Cot Bed + Stacked Steamer Trunks (Windmill View!)
    addPropBox(intProps, intPropGeos, -57.6, f2Y + 0.36, Z0 - 54.0, 1.95, 0.36, 1.05, 0x3b4d5a);
    addPropBox(intProps, intPropGeos, -58.3, f2Y + 0.60, Z0 - 54.0, 0.36, 0.14, 0.68, 0xd8ccb6);
    addPropBox(intProps, intPropGeos, -56.6, f2Y + 0.66, Z0 - 54.0, 0.06, 1.32, 1.08, COLOR_IRON);
    addWorldAabbCollider(-57.6, Z0 - 54.0, 1.05, 0.60, f2Y + 1.3, f2Y - 0.1);

    addPropBox(intProps, intPropGeos, -57.5, f2Y + 0.28, Z0 - 62.6, 1.15, 0.56, 0.66, 0x5c3622, 0, 0.12, 0);
    addPropBox(intProps, intPropGeos, -57.6, f2Y + 0.78, Z0 - 62.6, 0.88, 0.44, 0.54, 0x394b44, 0, -0.18, 0);
    addWorldAabbCollider(-57.5, Z0 - 62.6, 0.65, 0.42, f2Y + 1.1, f2Y - 0.1);

    // --- E6. Rustic Stone Water Well with Pitched Roof, Windlass & Hanging Bucket (x = -49.5, dz = -55.5) ---
    const wellX = -49.5;
    const wellZ = Z0 - 55.5;
    // Alternating ±8mm height on odd/even fieldstone segments & coping blocks -> zero coplanar overlapping ring tops!
    const wellSegs = 12;
    const wellR = 1.06;
    for (let wi = 0; wi < wellSegs; wi++) {
      const ang = (wi / wellSegs) * Math.PI * 2;
      const sx = wellX + Math.cos(ang) * wellR;
      const sz = wellZ + Math.sin(ang) * wellR;
      const hJit = (wi & 1) === 0 ? 0.008 : -0.008;
      const wallH = 0.95 + hJit;
      addWorldBox(bake, tmpGeos, casters, occs, sx, wallH * 0.5, sz, 0.34, wallH, 0.62, stonePlinthMat, 3, true, 0, -ang, 0);
      addWorldBox(bake, tmpGeos, casters, occs, sx, 1.00 + hJit, sz, 0.40, 0.11, 0.65, stonePlinthMat, 3, false, 0, -ang, 0);
    }
    // Deep recessed shimmering dark well water surface (y = 0.24)
    const waterGeo = new THREE.CylinderGeometry(0.88, 0.88, 0.08, 12);
    tmpGeos.push(waterGeo);
    const waterMesh = new THREE.Mesh(waterGeo, wellWaterMat);
    waterMesh.position.set(wellX, 0.24, wellZ);
    bake.add(waterMesh);

    // Twin weathered timber roof support posts rising from well rim + pitched cedar-shingle gable well hood!
    for (const sgn of [-1, 1] as const) {
      addWorldBox(bake, tmpGeos, casters, occs, wellX + sgn * 1.06, 1.92, wellZ, 0.18, 1.80, 0.18, darkTimberMat, 3, true);
      addWorldBox(bake, tmpGeos, casters, occs, wellX + sgn * 0.84, 2.52, wellZ, 0.56, 0.12, 0.12, darkTimberMat, 2, false, 0, 0, -sgn * 0.72);
    }
    for (const sgn of [-1, 1] as const) {
      addWorldBox(bake, tmpGeos, casters, occs, wellX, 3.08, wellZ + sgn * 0.62, 2.65, 0.14, 1.56, cedarShingleMat, 4, true, sgn * 0.62, 0, 0);
    }
    addWorldBox(bake, tmpGeos, casters, occs, wellX, 3.55, wellZ, 2.75, 0.14, 0.18, darkTimberMat, 3, true);
    addPropCyl(props, propGeos, wellX, 1.82, wellZ, 0.11, 0.11, 2.05, 8, COLOR_WOOD_SLAT, 0, 0, Math.PI * 0.5);
    addPropCyl(props, propGeos, wellX, 1.82, wellZ, 0.135, 0.135, 0.62, 8, 0x9b8662, 0, 0, Math.PI * 0.5);
    addPropCyl(props, propGeos, wellX + 1.24, 1.82, wellZ, 0.03, 0.03, 0.34, 6, COLOR_IRON, 0, 0, Math.PI * 0.5);
    addPropBox(props, propGeos, wellX + 1.38, 1.66, wellZ, 0.04, 0.34, 0.04, COLOR_IRON);
    addPropCyl(props, propGeos, wellX + 1.48, 1.50, wellZ, 0.032, 0.032, 0.22, 6, COLOR_WOOD_SLAT, 0, 0, Math.PI * 0.5);
    addPropCyl(props, propGeos, wellX, 1.46, wellZ, 0.018, 0.018, 0.72, 5, 0x9b8662);
    addPropCyl(props, propGeos, wellX, 0.96, wellZ, 0.22, 0.17, 0.36, 8, COLOR_WOOD_SLAT);
    addPropTorus(props, propGeos, wellX, 1.06, wellZ, 0.21, 0.015, 4, 10, COLOR_IRON, Math.PI * 0.5, 0, 0);
    addPropTorus(props, propGeos, wellX, 0.86, wellZ, 0.185, 0.015, 4, 10, COLOR_IRON, Math.PI * 0.5, 0, 0);
    addPropCyl(props, propGeos, wellX - 1.52, YARD_FLOOR_Y + 0.18, wellZ + 0.75, 0.21, 0.16, 0.36, 8, COLOR_WOOD_SLAT);
    addWorldBox(bake, tmpGeos, casters, occs, wellX + 2.15, YARD_FLOOR_Y + 0.32, wellZ + 0.4, 1.55, 0.64, 0.72, agedWoodMat, 3, true);
    addWorldAabbCollider(wellX, wellZ, 1.35, 1.35, 3.6, 0);
    addWorldAabbCollider(wellX + 2.15, wellZ + 0.4, 0.85, 0.42, 0.8, 0);

    // --- E7. Tall Animated Galvanized Metal Farm Windmill & Wooden Water Cistern (x = -46.0, dz = -63.5) ---
    const wmX = -46.0;
    const wmZ = Z0 - 63.5;
    const wmTopY = 13.6;
    const wmBaseHalf = 1.65;
    const wmTopHalf = 0.38;

    const legRise = wmTopY;
    const legRun = wmBaseHalf - wmTopHalf;
    const legDiagLen = Math.hypot(legRise, legRun * Math.SQRT2);
    const legTilt = Math.atan2(legRun, legRise);
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      addWorldBox(bake, tmpGeos, casters, occs, wmX + sx * wmBaseHalf, 0.24, wmZ + sz * wmBaseHalf, 0.48, 0.48, 0.48, stonePlinthMat, 3, true);
      const midR = (wmBaseHalf + wmTopHalf) * 0.5;
      addWorldBox(
        bake,
        tmpGeos,
        casters,
        occs,
        wmX + sx * midR,
        wmTopY * 0.5,
        wmZ + sz * midR,
        0.14,
        legDiagLen,
        0.14,
        galvSteelMat,
        4,
        true,
        -sz * legTilt,
        0,
        sx * legTilt
      );
    }

    const bayHeights = [2.2, 4.6, 7.0, 9.4, 11.8, 13.45];
    for (let bi = 0; bi < bayHeights.length; bi++) {
      const y = bayHeights[bi];
      const f = y / wmTopY;
      const hw = THREE.MathUtils.lerp(wmBaseHalf, wmTopHalf, f);
      const span = hw * 2;
      for (const sgn of [-1, 1] as const) {
        addWorldBox(bake, tmpGeos, casters, occs, wmX, y, wmZ + sgn * hw, span, 0.08, 0.08, galvSteelDarkMat, 3, false);
        addWorldBox(bake, tmpGeos, casters, occs, wmX + sgn * hw, y, wmZ, 0.08, 0.08, span, galvSteelDarkMat, 3, false);
      }
      if (bi > 0) {
        const yPrev = bayHeights[bi - 1];
        const yMid = (y + yPrev) * 0.5;
        const dy = y - yPrev;
        const hwMid = THREE.MathUtils.lerp(wmBaseHalf, wmTopHalf, yMid / wmTopY);
        const diagLen = Math.hypot(hwMid * 2, dy);
        const diagAng = Math.atan2(dy, hwMid * 2);
        for (const sgn of [-1, 1] as const) {
          addWorldBox(bake, tmpGeos, casters, occs, wmX, yMid, wmZ + sgn * hwMid, diagLen, 0.045, 0.045, galvSteelDarkMat, 2, false, 0, 0, diagAng);
          addWorldBox(bake, tmpGeos, casters, occs, wmX, yMid, wmZ + sgn * hwMid, diagLen, 0.045, 0.045, galvSteelDarkMat, 2, false, 0, 0, -diagAng);
          addWorldBox(bake, tmpGeos, casters, occs, wmX + sgn * hwMid, yMid, wmZ, 0.045, 0.045, diagLen, galvSteelDarkMat, 2, false, diagAng, 0, 0);
          addWorldBox(bake, tmpGeos, casters, occs, wmX + sgn * hwMid, yMid, wmZ, 0.045, 0.045, diagLen, galvSteelDarkMat, 2, false, -diagAng, 0, 0);
        }
      }
    }

    addWorldBox(bake, tmpGeos, casters, occs, wmX, 12.45, wmZ, 1.55, 0.12, 1.55, agedWoodMat, 4, true);
    addWorldCyl(bake, tmpGeos, wmX, 7.0, wmZ, 0.055, 0.055, 13.8, 7, galvSteelDarkMat);
    for (let lr = 0; lr < 22; lr++) {
      const ly = 0.65 + lr * 0.54;
      const lz = wmZ + THREE.MathUtils.lerp(wmBaseHalf, wmTopHalf, ly / wmTopY) + 0.08;
      addWorldBox(bake, tmpGeos, casters, occs, wmX, ly, lz, 0.46, 0.035, 0.035, galvSteelDarkMat, 2, false);
    }

    addPropCyl(props, propGeos, wmX, 0.65, wmZ, 0.12, 0.16, 1.25, 8, COLOR_RUST_DARK);
    addPropCyl(props, propGeos, wmX - 1.35, 1.15, wmZ, 0.05, 0.05, 2.6, 6, COLOR_IRON, 0, 0, Math.PI * 0.5);
    const cisX = wmX - 3.2;
    const cisZ = wmZ;
    addWorldCyl(bake, tmpGeos, cisX, 0.90, cisZ, 1.42, 1.46, 1.75, 14, agedWoodMat);
    for (const hy of [0.35, 0.92, 1.48]) {
      addPropTorus(props, propGeos, cisX, hy, cisZ, 1.45, 0.028, 5, 16, COLOR_IRON, Math.PI * 0.5, 0, 0);
    }
    const cisWater = new THREE.Mesh(new THREE.CylinderGeometry(1.34, 1.34, 0.06, 14), wellWaterMat);
    tmpGeos.push(cisWater.geometry as THREE.BufferGeometry);
    cisWater.position.set(cisX, 1.66, cisZ);
    bake.add(cisWater);
    pushBoxShadow(casters, occs, cisX, 0.90, cisZ, 2.75, 1.75, 2.75);
    addWorldAabbCollider(wmX, wmZ, 1.75, 1.75, 14.0, 0);
    addWorldAabbCollider(cisX, cisZ, 1.52, 1.52, 1.85, 0);

    const wmYaw = -0.52;
    const headY = 14.15;
    addWorldBox(bake, tmpGeos, casters, occs, wmX, headY, wmZ, 0.68, 0.62, 1.35, galvSteelDarkMat, 4, true, 0, wmYaw, 0);
    const tailDist = 2.65;
    const tailX = wmX - Math.sin(wmYaw) * tailDist;
    const tailZ = wmZ - Math.cos(wmYaw) * tailDist;
    addWorldBox(bake, tmpGeos, casters, occs, tailX * 0.5 + wmX * 0.5, headY + 0.06, tailZ * 0.5 + wmZ * 0.5, 0.10, 0.14, tailDist, galvSteelMat, 3, false, 0, wmYaw, 0);
    addWorldBox(bake, tmpGeos, casters, occs, tailX, headY + 0.16, tailZ, 0.06, 1.48, 2.05, galvSteelMat, 4, true, 0, wmYaw, 0);
    const tipDist = tailDist + 0.85;
    addWorldBox(bake, tmpGeos, casters, occs, wmX - Math.sin(wmYaw) * tipDist, headY + 0.16, wmZ - Math.cos(wmYaw) * tipDist, 0.075, 1.52, 0.42, barnRedMat, 3, false, 0, wmYaw, 0);

    const rotorHubOffset = 0.82;
    const rotorPivot = new THREE.Group();
    rotorPivot.position.set(wmX + Math.sin(wmYaw) * rotorHubOffset, headY, wmZ + Math.cos(wmYaw) * rotorHubOffset);
    rotorPivot.rotation.y = wmYaw;

    const rotorSpin = new THREE.Group();
    const rotorTemp = new THREE.Group();
    const rotorGeos: THREE.BufferGeometry[] = [];
    const rOuter = 2.25;
    const rInner = 0.72;

    const hubG = new THREE.CylinderGeometry(0.18, 0.24, 0.42, 10);
    hubG.rotateX(Math.PI * 0.5);
    rotorGeos.push(hubG);
    rotorTemp.add(new THREE.Mesh(hubG, galvSteelDarkMat));

    for (const ringR of [rInner, rOuter - 0.18, rOuter]) {
      const rg = new THREE.TorusGeometry(ringR, 0.036, 5, 24);
      rotorGeos.push(rg);
      rotorTemp.add(new THREE.Mesh(rg, galvSteelDarkMat));
    }
    for (let sp = 0; sp < 6; sp++) {
      const a = (sp / 6) * Math.PI * 2;
      const sg = new THREE.BoxGeometry(0.055, rOuter * 2, 0.055);
      sg.rotateZ(a);
      rotorGeos.push(sg);
      rotorTemp.add(new THREE.Mesh(sg, galvSteelDarkMat));
    }
    const bladeCount = 18;
    const bladeLen = rOuter - rInner;
    const bladeMidR = (rOuter + rInner) * 0.5;
    for (let bi = 0; bi < bladeCount; bi++) {
      const a = (bi / bladeCount) * Math.PI * 2;
      const bg = new THREE.BoxGeometry(0.38, bladeLen, 0.025);
      rotorGeos.push(bg);
      const bm = new THREE.Mesh(bg, bi % 6 === 0 ? rustedTinMat : galvSteelMat);
      bm.position.set(Math.cos(a) * bladeMidR, Math.sin(a) * bladeMidR, 0);
      bm.rotation.order = 'ZXY';
      bm.rotation.set(0, 0.52, a - Math.PI * 0.5);
      rotorTemp.add(bm);
    }
    const bakedRotorParts = bakeGroupToParts(rotorTemp, regGeo);
    for (let i = 0; i < rotorGeos.length; i++) rotorGeos[i].dispose();
    for (const rp of bakedRotorParts) {
      const rm = new THREE.Mesh(rp.geo, rp.mat);
      rm.receiveShadow = true;
      rotorSpin.add(rm);
    }
    rotorPivot.add(rotorSpin);
    group.add(rotorPivot);
    windmillRotorGroup = rotorSpin;
    pushBoxShadow(casters, occs, wmX + Math.sin(wmYaw) * rotorHubOffset, headY, wmZ + Math.cos(wmYaw) * rotorHubOffset, 4.1, 4.1, 0.35, 0, wmYaw, 0);
    skyObstacles.push({
      minX: wmX - 2.6,
      maxX: wmX + 2.6,
      minZ: wmZ - 3.6,
      maxZ: wmZ + 2.6,
      minY: 0,
      maxY: 16.8,
    });

    // --- E8. Cozy Yard Props + Dim, Warm Interior Lights Casting Crisp Window/Doorway Shadows Outside! ---
    addWorldBox(bake, tmpGeos, casters, occs, -74.0, YARD_FLOOR_Y + 0.56, Z0 - 52.8, 0.72, 1.12, 2.2, darkTimberMat, 3, true);
    addPropCyl(props, propGeos, -74.2, YARD_FLOOR_Y + 0.28, Z0 - 50.6, 0.30, 0.34, 0.56, 8, COLOR_TIMBER_BLOCK);
    addPropCyl(props, propGeos, -72.5, YARD_FLOOR_Y + 0.44, Z0 - 49.0, 0.30, 0.28, 0.88, 9, COLOR_WOOD_SLAT);
    addWorldAabbCollider(-74.0, Z0 - 52.8, 0.45, 1.18, 1.3, 0);

    // Subtle exterior porch & stoop gooseneck lamps (kept dim so interior window-shadow beams stand out crisply!)
    addGooseneckLamp(bake, tmpGeos, hMidX - 1.5, 3.05, hMaxZ + 0.16, 0, 1, true, 6, 14);
    addGooseneckLamp(bake, tmpGeos, hMidX + 1.5, 3.05, hMaxZ + 0.16, 0, 1, true, 6, 14);
    addGooseneckLamp(bake, tmpGeos, hMaxX + 0.16, 2.95, Z0 - 55.7, 1, 0, true, 6, 14);

    // Combined occluder pool for the house's interior shadow-casting lamps (exterior pierced walls, window mullions,
    // open doors, porch columns, well & windmill + interior floor slabs & partitions -> projects crisp shadows outside!)
    const houseLightOccs: StaticOccluderRecord[] = [...occs, ...intLightOccs];

    // 1. Floor 1 Foyer & Parlor dim warm lamp aimed South-Downward out through the open front door & front windows
    addShadowedMarketConeLight(houseLightOccs, intBake, intTmpGeos, -64.2, f1Y + 2.55, Z0 - 56.2, 0.0, -0.34, 0.94, 32, 72, 22.0, 0xffb362, 0.30, 0.52);
    // 2. Floor 1 Kitchen dim warm lamp aimed East-Downward out through the open East kitchen door & window toward the Well
    addShadowedMarketConeLight(houseLightOccs, intBake, intTmpGeos, -59.2, f1Y + 2.50, Z0 - 57.6, 0.94, -0.34, 0.04, 30, 70, 20.0, 0xffad5a, 0.28, 0.56);
    // 3. Floor 2 Landing & Bedroom dim warm lamp aimed South-Downward out through all 3 upstairs front windows onto porch roof & yard
    addShadowedMarketConeLight(houseLightOccs, intBake, intTmpGeos, -64.2, f2Y + 2.45, Z0 - 56.4, 0.0, -0.38, 0.92, 32, 72, 22.0, 0xffb05e, 0.26, 0.65);
    // 4. Floor 2 East Room dim warm lamp aimed East-Downward out through the East upstairs windows toward Well & Windmill
    addShadowedMarketConeLight(houseLightOccs, intBake, intTmpGeos, -58.2, f2Y + 2.40, Z0 - 58.2, 0.92, -0.40, -0.04, 30, 68, 22.0, 0xffaa56, 0.25, 0.68);

    // Dim, atmospheric warm interior ambient fill anchors (fireplace hearth, kitchen, bedroom & well)
    lightAnchors.push(
      {
        worldPos: new THREE.Vector3(-70.4, f1Y + 0.85, hMidZ),
        color: 0xff8d42,
        baseIntensity: 6.5,
        distance: 11,
        decay: 1.7,
        phase: 0.7,
        isUnderground: false,
      },
      {
        worldPos: new THREE.Vector3(-59.2, f1Y + 2.55, Z0 - 57.5),
        color: 0xffb566,
        baseIntensity: 5.0,
        distance: 11,
        decay: 1.7,
        phase: 2.1,
        isUnderground: false,
      },
      {
        worldPos: new THREE.Vector3(-69.8, f2Y + 1.55, Z0 - 56.5),
        color: 0xffae5c,
        baseIntensity: 4.8,
        distance: 10,
        decay: 1.7,
        phase: 3.4,
        isUnderground: false,
      },
      {
        worldPos: new THREE.Vector3(wellX, 2.55, wellZ),
        color: 0xffc074,
        baseIntensity: 6.0,
        distance: 13,
        decay: 1.7,
        phase: 4.2,
        isUnderground: false,
      }
    );

    // Bake Exterior Shell + Well + Windmill (standard 285m visibility) and Separate Proximity-Culled Interior (56m visibility!)
    finalizeChunk('HomesteadHouseWellWindmill', bake, tmpGeos, props, propGeos, cars, casters, -60.0, Z0 - 58.0, 34.0);
    finalizeChunk('HomesteadHouseInterior', intBake, intTmpGeos, intProps, intPropGeos, new THREE.Group(), [], hMidX, hMidZ, 12.0, 56.0);
  }

  // =========================================================================
  // 9C. CHUNK F: E.T.'S BROKEN SPACESHIP OUT BACK BEHIND THE SALVAGE BARN
  //     Centered at x = -28.5, dz = 0.0 (directly visible through the open East Back Barn Door!)
  // =========================================================================
  let alienHatchLightAnchor: LightAnchor | null = null;
  {
    const bake = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const props = new THREE.Group();
    const propGeos: THREE.BufferGeometry[] = [];
    const cars = new THREE.Group();
    const casters: StaticShadowCaster[] = [];
    const occs: StaticOccluderRecord[] = [];
    const Z0 = SALVAGE_CENTER_Z;

    const shipX = -28.5;
    const shipZ = Z0;

    // Short gravel transition apron outside the East Yard edge (x in [-36.5, -34.8] -> zero coplanar with East Yard pad or rising terrain east of -35!)
    addWorldBox(bake, tmpGeos, casters, occs, -35.65, 0.0, Z0, 1.7, 0.05, 8.0, gravelFloorMat, 6, false);

    // Plowed-up dirt impact berm & scorched crater ring cradling the tilted spaceship belly (embeds deeply to y = -0.35 -> zero floating!)
    const bermRng = mulberry32(821982);
    for (let bi = 0; bi < 14; bi++) {
      const ang = (bi / 14) * Math.PI * 2;
      const dist = 3.8 + bermRng() * 1.4;
      const bx = shipX + Math.cos(ang) * dist;
      const bz = shipZ + Math.sin(ang) * dist;
      const bh = 0.45 + bermRng() * 0.52;
      addPropBox(
        props,
        propGeos,
        bx,
        bh * 0.32 - 0.12,
        bz,
        1.7 + bermRng() * 1.1,
        bh + 0.35,
        1.5 + bermRng() * 1.0,
        bi % 3 === 0 ? 0x3b3128 : 0x564738,
        (bermRng() - 0.5) * 0.25,
        ang + bermRng() * 0.5,
        (bermRng() - 0.5) * 0.25
      );
    }

    // Tilted Broken E.T. Spaceship Assembly (iconic bulbous ribbed bell-dome, glowing red-orange waist chambers, bent crown spire!)
    const shipRoot = new THREE.Group();
    shipRoot.position.set(shipX, 2.72, shipZ);
    shipRoot.rotation.order = 'YXZ';
    shipRoot.rotation.set(0.15, 0.26, -0.28); // crashed & listing heavily into the back dirt!

    const addShipMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rx || ry || rz) {
        m.rotation.order = 'YXZ';
        m.rotation.set(rx, ry, rz);
      }
      m.receiveShadow = true;
      shipRoot.add(m);
    };

    // 1. Lower scalloped inverted engine belly dome & cracked sputtering central thruster ring
    const lowerBellyGeo = new THREE.SphereGeometry(4.15, 18, 10, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.44);
    lowerBellyGeo.scale(1.0, 0.68, 1.0);
    addShipMesh(lowerBellyGeo, alienHullMat, 0, 0.0, 0);
    addShipMesh(new THREE.CylinderGeometry(1.75, 1.35, 0.62, 16), alienRibMat, 0, -2.55, 0);
    addShipMesh(new THREE.CylinderGeometry(1.22, 1.10, 0.22, 14), alienGlowSputterMat, 0, -2.84, 0);
    addShipMesh(new THREE.TorusGeometry(2.65, 0.16, 6, 18), alienCopperMat, 0, -1.78, 0, Math.PI * 0.5, 0, 0);

    // 2. Main equatorial bulbous waist drum & twin stepped heavy bronze bumper rings
    addShipMesh(new THREE.CylinderGeometry(4.48, 4.32, 1.48, 20), alienHullMat, 0, 0.62, 0);
    addShipMesh(new THREE.TorusGeometry(4.46, 0.22, 7, 22), alienRibMat, 0, -0.06, 0, Math.PI * 0.5, 0, 0);
    addShipMesh(new THREE.TorusGeometry(4.56, 0.24, 7, 22), alienRibMat, 0, 1.32, 0, Math.PI * 0.5, 0, 0);
    addShipMesh(new THREE.TorusGeometry(4.12, 0.14, 6, 20), alienCopperMat, 0, 1.76, 0, Math.PI * 0.5, 0, 0);

    // 3. 16 Iconic Arched Organic Hull Ribs & Recessed Glowing / Shattered Red-Orange Porthole Chambers!
    const ribCount = 16;
    for (let ri = 0; ri < ribCount; ri++) {
      const a = (ri / ribCount) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Skip 1 rib on the barn-facing broken tear bay (ri === 8 -> -X side) so snapped hull cavity shows!
      if (ri !== 8) {
        // Vertical outer buttress rib sweeping from lower belly up over the waist
        addShipMesh(
          new THREE.BoxGeometry(0.32, 2.75, 0.58),
          alienRibMat,
          ca * 4.46,
          0.36,
          sa * 4.46,
          0,
          -a,
          0.14
        );
        // Upper curved conservatory rib hugging the upper dome
        addShipMesh(
          new THREE.BoxGeometry(0.24, 2.55, 0.42),
          alienRibMat,
          ca * 3.32,
          2.68,
          sa * 3.32,
          0,
          -a,
          0.46
        );
      }

      // Recessed equatorial chamber porthole between ribs (skip boarding hatch slot ri === 7)
      if (ri !== 7) {
        const pa = a + Math.PI / ribCount;
        const pca = Math.cos(pa);
        const psa = Math.sin(pa);
        const isDeadOrSmashed = ri === 2 || ri === 5 || ri === 8 || ri === 11 || ri === 14;
        const isSputtering = ri === 3 || ri === 6 || ri === 9 || ri === 12;
        const portMat = isDeadOrSmashed
          ? darkIronMat
          : isSputtering
            ? alienGlowSputterMat
            : alienGlowSteadyMat;

        // Ornate recessed bronze porthole frame bezel + glowing amber-red chamber window
        addShipMesh(
          new THREE.CylinderGeometry(0.46, 0.46, 0.24, 10),
          alienCopperMat,
          pca * 4.44,
          0.62,
          psa * 4.44,
          0,
          -pa,
          Math.PI * 0.5
        );
        addShipMesh(
          new THREE.CylinderGeometry(0.34, 0.34, 0.28, 10),
          portMat,
          pca * 4.47,
          0.62,
          psa * 4.47,
          0,
          -pa,
          Math.PI * 0.5
        );
      }
    }

    // 4. Torn-Open Hull Breach on the -X Side exposing sputtering copper coils & snapped wires!
    addShipMesh(new THREE.BoxGeometry(0.85, 1.35, 1.65), darkIronMat, -4.18, 0.62, -0.45, 0, 0.12, 0);
    addShipMesh(new THREE.TorusGeometry(0.36, 0.08, 6, 12), alienCopperMat, -4.40, 0.72, -0.55, 0, Math.PI * 0.5, 0.3);
    addShipMesh(new THREE.CylinderGeometry(0.14, 0.14, 0.95, 8), alienGlowSputterMat, -4.34, 0.56, -0.25, 0.4, 0, 0.6);
    addShipMesh(new THREE.BoxGeometry(0.12, 0.95, 1.15), rustedTinMat, -4.58, 0.42, -1.10, 0.15, 0.48, 0.22); // junkyard tin patch!

    // 5. Iconic Upper Bulbous Greenhouse / Conservatory Dome & Crooked Bent Crown Spire!
    const upperDomeGeo = new THREE.SphereGeometry(4.02, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
    upperDomeGeo.scale(1.0, 0.76, 1.0);
    addShipMesh(upperDomeGeo, alienDomeGlassMat, 0, 1.48, 0);
    // Upper bronze collar & stepped observatory lantern cap
    addShipMesh(new THREE.CylinderGeometry(1.92, 2.38, 0.74, 16), alienHullMat, 0, 4.22, 0);
    addShipMesh(new THREE.CylinderGeometry(1.52, 1.72, 0.58, 14), alienGlowSteadyMat, 0, 4.78, 0);
    addShipMesh(new THREE.CylinderGeometry(0.92, 1.66, 0.64, 16), alienRibMat, 0, 5.26, 0);
    // Bent top sensor spire mast (kinked from the crash!)
    addShipMesh(new THREE.CylinderGeometry(0.12, 0.34, 2.35, 10), alienRibMat, 0.38, 6.45, -0.18, -0.18, 0, -0.42);
    addShipMesh(new THREE.TorusGeometry(0.54, 0.07, 6, 12), alienCopperMat, 0.58, 6.95, -0.28, Math.PI * 0.5 - 0.18, 0, -0.42);
    addShipMesh(new THREE.SphereGeometry(0.22, 8, 6), alienGlowSputterMat, 0.82, 7.48, -0.40);

    // 6. Open Recessed Boarding Hatch & Bent Lowered Gangplank Ramp facing the Barn (-X)!
    addShipMesh(new THREE.BoxGeometry(0.92, 1.95, 1.55), darkIronMat, -4.10, 0.35, 0.85, 0, -0.2, 0);
    addShipMesh(new THREE.BoxGeometry(0.32, 1.55, 1.18), alienGlowSteadyMat, -3.72, 0.42, 0.85, 0, -0.2, 0);
    // Bent ridged alien boarding ramp lowered awkwardly toward the ground
    addShipMesh(new THREE.BoxGeometry(3.85, 0.18, 1.38), alienRibMat, -5.85, -1.25, 1.18, 0.08, -0.2, 0.44);
    for (let rs = 0; rs < 6; rs++) {
      addShipMesh(
        new THREE.BoxGeometry(0.16, 0.08, 1.32),
        alienCopperMat,
        -4.55 - rs * 0.52,
        -0.60 - rs * 0.25,
        0.92 + rs * 0.10,
        0.08,
        -0.2,
        0.44
      );
    }

    // 7. Two Extended Buckled Landing Struts & Footpads (3rd strut snapped off and lies in the dirt!)
    for (const [legAng, buckle] of [
      [-0.75, 0.18],
      [1.85, -0.22],
    ] as const) {
      const lx = Math.cos(legAng) * 3.85;
      const lz = Math.sin(legAng) * 3.85;
      addShipMesh(new THREE.CylinderGeometry(0.20, 0.16, 3.15, 8), alienRibMat, lx, -1.55, lz, buckle, -legAng, 0.32);
      addShipMesh(new THREE.CylinderGeometry(0.76, 0.86, 0.24, 10), alienHullMat, lx * 1.18, -2.95, lz * 1.18, 0, 0, 0.15);
    }

    bake.add(shipRoot);

    // 8. Ground Debris Around the Crash: Snapped Landing Leg, Broken Rib Fin, Timber Salvage Props & Price Sign!
    // Snapped 3rd landing leg + footpad lying broken in the dust on the North-West side
    addPropCyl(props, propGeos, shipX - 4.4, 0.20, shipZ - 3.6, 0.18, 0.15, 2.75, 8, 0x2d2a27, Math.PI * 0.5 - 0.1, 0.85, 0.12);
    addPropCyl(props, propGeos, shipX - 5.5, 0.16, shipZ - 4.5, 0.72, 0.80, 0.24, 10, 0x43413d, 0.22, 0.3, 0.18);
    // Detached curved alien hull rib & scorched bronze plates lying in the dirt
    addPropBox(props, propGeos, shipX - 2.2, 0.22, shipZ + 5.1, 2.45, 0.28, 0.52, 0x2d2a27, 0.15, 0.62, 0.12);
    addPropBox(props, propGeos, shipX + 4.8, 0.14, shipZ + 3.4, 1.55, 0.12, 1.15, COLOR_COPPER, 0.08, -0.45, 0.24);
    // Wooden salvage crates & rough timber brace struts wedged beneath the leaning rim & bent ramp!
    addWorldBox(bake, tmpGeos, casters, occs, shipX - 6.8, 0.44, shipZ + 1.45, 1.05, 0.88, 1.05, agedWoodMat, 3, true, 0, 0.18, 0);
    addWorldBox(bake, tmpGeos, casters, occs, shipX + 3.2, 1.35, shipZ - 2.6, 0.22, 2.85, 0.22, darkTimberMat, 3, true, 0.22, 0, 0.42);
    addWorldBox(bake, tmpGeos, casters, occs, shipX + 3.5, 1.15, shipZ + 2.2, 0.22, 2.45, 0.22, darkTimberMat, 3, true, -0.18, 0, 0.38);

    // Hand-painted rustic junkyard price stake pitched right in front of E.T.'s broken ramp!
    const etSignX = shipX - 6.6;
    const etSignZ = shipZ - 1.35;
    addWorldBox(bake, tmpGeos, casters, occs, etSignX, 0.65, etSignZ, 0.09, 1.30, 0.09, agedWoodMat, 3, true, 0, 0.3, -0.06);
    const etBoardGeo = new THREE.BoxGeometry(1.18, 0.56, 0.05);
    tmpGeos.push(etBoardGeo);
    const etBoard = new THREE.Mesh(etBoardGeo, getPriceSignMat('$450 AS-IS|STRANGE TANK'));
    etBoard.position.set(etSignX, 1.32, etSignZ);
    etBoard.rotation.order = 'YXZ';
    etBoard.rotation.set(-0.08, -Math.PI * 0.45, 0.04);
    etBoard.receiveShadow = true;
    bake.add(etBoard);

    // Watertight Moonlight Shadow Casters for the tilted bulbous hull, dome & bent spire + collider!
    pushBoxShadow(casters, occs, shipX, 2.85, shipZ, 8.2, 4.4, 8.2, 0.15, 0.26, -0.28);
    pushBoxShadow(casters, occs, shipX + 0.65, 6.25, shipZ - 0.35, 5.2, 3.2, 5.2, 0.15, 0.26, -0.28);
    pushBoxShadow(casters, occs, shipX + 1.85, 8.85, shipZ - 0.95, 0.75, 2.6, 0.75, -0.05, 0.26, -0.58);
    addWorldAabbCollider(shipX, shipZ, 4.65, 4.65, 9.5, -0.3);
    addWorldAabbCollider(shipX - 6.8, shipZ + 1.45, 0.62, 0.62, 1.0, 0);
    skyObstacles.push({
      minX: shipX - 5.5,
      maxX: shipX + 5.5,
      minZ: shipZ - 5.5,
      maxZ: shipZ + 5.5,
      minY: 0,
      maxY: 11.2,
    });

    // Warm eerie amber-red pre-baked shadowed spotlight spilling out of E.T.'s open hatch onto the bent ramp & dirt!
    addShadowedMarketConeLight(
      occs,
      bake,
      tmpGeos,
      shipX - 4.4,
      3.55,
      shipZ + 0.85,
      -0.68,
      -0.72,
      0.14,
      26,
      58,
      14.5,
      0xff7c38,
      0.48,
      0.0
    );

    alienHatchLightAnchor = {
      worldPos: new THREE.Vector3(shipX - 4.8, 2.65, shipZ + 0.65),
      color: 0xff7632,
      baseIntensity: 14,
      distance: 22,
      decay: 1.5,
      phase: 1.3,
      isUnderground: false,
    };
    lightAnchors.push(alienHatchLightAnchor);

    finalizeChunk('BrokenETSpaceshipOutBack', bake, tmpGeos, props, propGeos, cars, casters, shipX, shipZ, 18.0);
  }

  // =========================================================================
  // 9D. CHUNK G: LARGE SCRAP CAR MAZE BESIDE WEST AUTO WRECKING LOT
  //     (x in [-173.0, -116.5], dz in [+32.0, +104.0], 9×11 labyrinth of 2-3 high stacked cars!)
  // =========================================================================
  buildScrapCarMaze({
    Z0: SALVAGE_CENTER_Z,
    yardFloorY: YARD_FLOOR_Y,
    seed,
    dustyYardMat,
    gravelFloorMat,
    darkTimberMat,
    agedWoodMat,
    corrugatedTinMat,
    rustedTinMat,
    darkIronMat,
    salvagePropMat,
    crackedGlassMat,
    mazePortalSignMat,
    getPriceSignMat,
    colliders,
    skyObstacles,
    rainShelters,
    lightAnchors,
    surfaceOccluders,
    addWorldBox,
    addWorldCyl,
    addWorldAabbCollider,
    addGooseneckLamp,
    addShadowedMarketConeLight,
    pushBoxShadow,
    addPropBox,
    addPropCyl,
    addPropTorus,
    addDetailedScrapHeap,
    addDetailedEngineBlock,
    addOilDrum,
    buildBrokenVintageCar,
    finalizeChunk,
  });

  // =========================================================================
  // 10. Crisscrossing Breezy Dusty Pennant Strings & Edison Festoon Lights
  // =========================================================================
  {
    const Z0 = SALVAGE_CENTER_Z;
    // Cozy interior flea-market Edison string lights & mini pennants hanging beneath the Barn rafters!
    addPennantAndLightSpan(-63.4, 5.15, Z0 - 5.2, -47.0, 5.15, Z0 - 5.2, 0.55, true, true);
    addPennantAndLightSpan(-63.4, 5.15, Z0 + 5.2, -47.0, 5.15, Z0 + 5.2, 0.55, true, true);
    // East Courtyard crisscrossing pennants & warm Edison string lights!
    addPennantAndLightSpan(-92.6, 5.9, Z0 - 5.2, -89.5, 7.2, Z0 - 19.5, 0.85, true, true);
    addPennantAndLightSpan(-92.6, 5.9, Z0 + 5.2, -89.5, 7.2, Z0 + 19.5, 0.85, true, true);
    addPennantAndLightSpan(-89.5, 7.2, Z0 - 19.5, -68.0, 7.2, Z0 - 19.5, 1.15, true, true);
    addPennantAndLightSpan(-89.5, 7.2, Z0 + 19.5, -68.0, 7.2, Z0 + 19.5, 1.15, true, true);
    // Grand X-crisscross high over the Central East Trading Yard!
    addPennantAndLightSpan(-89.5, 7.1, Z0 - 19.5, -68.0, 7.1, Z0 + 19.5, 1.85, true, true);
    addPennantAndLightSpan(-89.5, 7.1, Z0 + 19.5, -68.0, 7.1, Z0 - 19.5, 1.85, true, true);
    // Gate straight to Barn front gable eaves
    addPennantAndLightSpan(-92.4, 5.9, Z0 - 4.2, -64.2, 6.2, Z0 - 10.5, 1.25, true, true);
    addPennantAndLightSpan(-92.4, 5.9, Z0 + 4.2, -64.2, 6.2, Z0 + 10.5, 1.25, true, true);
    // Poles tying into North & South Wide Outbuilding eaves
    addPennantAndLightSpan(-68.0, 7.1, Z0 - 19.5, -64.2, 5.6, Z0 - 11.8, 0.65, false, true);
    addPennantAndLightSpan(-68.0, 7.1, Z0 + 19.5, -64.2, 5.6, Z0 + 11.8, 0.65, false, true);
    // Along the wide front eaves of North & South Outbuildings
    addPennantAndLightSpan(-86.5, 5.45, Z0 - 24.1, -63.5, 5.45, Z0 - 24.1, 0.95, true, true);
    addPennantAndLightSpan(-63.5, 5.45, Z0 - 24.1, -40.5, 5.45, Z0 - 24.1, 0.95, true, true);
    addPennantAndLightSpan(-86.5, 5.45, Z0 + 24.1, -63.5, 5.45, Z0 + 24.1, 0.95, true, true);
    addPennantAndLightSpan(-63.5, 5.45, Z0 + 24.1, -40.5, 5.45, Z0 + 24.1, 0.95, true, true);
    // West Salvage Annex overhead crisscrossing pennants & bulbs!
    addPennantAndLightSpan(-118.4, 5.6, Z0 - 5.0, -143.0, 5.2, Z0 - 15.3, 1.15, true, true);
    addPennantAndLightSpan(-118.4, 5.6, Z0 + 5.0, -143.0, 5.2, Z0 + 15.3, 1.15, true, true);
    addPennantAndLightSpan(-122.0, 7.0, Z0 - 16.0, -143.0, 5.2, Z0 + 5.1, 1.35, true, true);
    addPennantAndLightSpan(-122.0, 7.0, Z0 + 16.0, -143.0, 5.2, Z0 - 5.1, 1.35, true, true);
    addPennantAndLightSpan(-143.0, 5.2, Z0 - 25.0, -143.0, 5.2, Z0 + 0.0, 0.95, false, true);
    addPennantAndLightSpan(-143.0, 5.2, Z0 + 0.0, -143.0, 5.2, Z0 + 25.0, 0.95, false, true);
    // Overhead pennant & warm bulb spans linking West Auto Wrecking Lot to the Scrap Car Maze Portal!
    addPennantAndLightSpan(-122.0, 7.0, Z0 + 16.0, -131.35, 5.85, Z0 + 35.5, 1.10, true, true);
    addPennantAndLightSpan(-143.0, 5.2, Z0 + 25.0, -136.25, 4.30, Z0 + 38.0, 0.85, true, true);

    // Bake rope & glowing festoon bulbs into minimal draw calls
    const festoonChunk = new THREE.Group();
    festoonChunk.name = 'SalvagePennantsAndLights';
    const festoonParts = bakeGroupToParts(festoonGroup, regGeo);
    for (let i = 0; i < festoonGeos.length; i++) festoonGeos[i].dispose();
    for (const fp of festoonParts) {
      festoonChunk.add(new THREE.Mesh(fp.geo, fp.mat));
    }

    // Build 1 single merged breeze-fluttering pennant mesh!
    const pennantGeo = regGeo(new THREE.BufferGeometry());
    pennantGeo.setAttribute('position', new THREE.Float32BufferAttribute(pennantPos, 3));
    pennantGeo.setAttribute('normal', new THREE.Float32BufferAttribute(pennantNorm, 3));
    pennantGeo.setAttribute('color', new THREE.Float32BufferAttribute(pennantCol, 3));
    pennantGeo.setAttribute('aFlutter', new THREE.Float32BufferAttribute(pennantFlutter, 1));
    const pennantMesh = new THREE.Mesh(pennantGeo, pennantMat);
    pennantMesh.receiveShadow = true;
    festoonChunk.add(pennantMesh);

    // Subtle drifting golden dust motes in the warm rustic air (1 lightweight GPU Points draw call!)
    const moteCount = 240;
    const motePos = new Float32Array(moteCount * 3);
    const moteSeed = new Float32Array(moteCount);
    const dustRng = mulberry32(83421);
    for (let i = 0; i < moteCount; i++) {
      const inWest = i >= 185;
      const mx = inWest ? -160 + dustRng() * 42 : -91 + dustRng() * 51;
      const my = 0.6 + dustRng() * 5.2;
      const mz = Z0 + (dustRng() - 0.5) * (inWest ? 54 : 78);
      motePos[i * 3] = mx;
      motePos[i * 3 + 1] = my;
      motePos[i * 3 + 2] = mz;
      moteSeed[i] = dustRng() * Math.PI * 2;
    }
    const moteGeo = regGeo(new THREE.BufferGeometry());
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeed, 1));

    const dustTimeUniform = { value: 0 };
    const dustMat = regMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: dustTimeUniform,
        },
        vertexShader: `
          attribute float aSeed;
          uniform float uTime;
          varying float vAlpha;
          void main() {
            vec3 p = position;
            p.x += sin(uTime * 0.42 + aSeed) * 0.95;
            p.y += sin(uTime * 0.31 + aSeed * 1.7) * 0.32;
            p.z += cos(uTime * 0.38 + aSeed * 1.3) * 0.95;
            vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
            float dist = max(1.0, -mvPos.z);
            gl_PointSize = clamp(24.0 / dist, 1.4, 4.8);
            float distFade = 1.0 - smoothstep(18.0, 72.0, dist);
            vAlpha = distFade * (0.28 + 0.18 * sin(uTime * 1.4 + aSeed * 3.0));
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: `
          varying float vAlpha;
          void main() {
            vec2 c = gl_PointCoord - vec2(0.5);
            float r2 = dot(c, c);
            if (r2 > 0.25) discard;
            float soft = exp(-r2 * 14.0);
            gl_FragColor = vec4(0.95, 0.78, 0.48, soft * vAlpha);
          }
        `,
      })
    );
    const dustPoints = new THREE.Points(moteGeo, dustMat);
    dustPoints.frustumCulled = false;
    festoonChunk.add(dustPoints);

    group.add(festoonChunk);
    spatialChunks.push({
      group: festoonChunk,
      shadowMesh: null,
      centerX: SALVAGE_CENTER_X,
      centerZ: SALVAGE_CENTER_Z,
      radiusPad: 96.0,
    });

    // Attach dustTimeUniform to update closure via a small closure variable below
    const _syncDustTime = (t: number) => {
      dustTimeUniform.value = t;
    };
    (group.userData as { syncDustTime?: (t: number) => void }).syncDustTime = _syncDustTime;
  }

  // =========================================================================
  // 11. Runtime Update (Fog-Distance Culling + Pennant, Windmill & Broken Ship Glow)
  // =========================================================================
  let nearRegionCached = false;
  const syncDustTime = (group.userData as { syncDustTime?: (t: number) => void }).syncDustTime;

  const update = (
    _delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    visibleOnSurface: boolean
  ) => {
    const px = playerPos.x;
    const pz = playerPos.z;
    const dx = px - SALVAGE_CENTER_X;
    const dz = pz - SALVAGE_CENTER_Z;
    const nearRegion = visibleOnSurface && dx * dx + dz * dz < 540 * 540;
    nearRegionCached = nearRegion;
    group.visible = nearRegion;
    shadowVolumeGroup.visible = nearRegion;
    if (!nearRegion) return;

    pennantTimeUniform.value = elapsed;
    if (syncDustTime) syncDustTime(elapsed);

    // Subtle sputtering damaged-circuit pulse on E.T.'s broken spaceship portholes & hatch light
    const rawFlicker =
      0.58 +
      0.24 * Math.sin(elapsed * 2.1) +
      0.18 * Math.sin(elapsed * 13.7) * Math.max(0, Math.sin(elapsed * 1.9));
    const sputter = THREE.MathUtils.clamp(rawFlicker, 0.14, 1.0);
    alienGlowSputterMat.color.setRGB(1.0 * sputter, 0.46 * sputter, 0.16 * sputter);
    alienDomeGlassMat.emissiveIntensity = 0.34 + 0.28 * sputter;
    if (alienHatchLightAnchor) {
      alienHatchLightAnchor.baseIntensity = 9.0 + 6.5 * sputter;
    }

    if (windmillRotorGroup) {
      windmillRotorGroup.rotation.z = -(elapsed * 0.74 + Math.sin(elapsed * 0.42) * 0.25);
      const rotorParent = windmillRotorGroup.parent;
      if (rotorParent) {
        const wdx = rotorParent.position.x - px;
        const wdz = rotorParent.position.z - pz;
        rotorParent.visible = Math.hypot(wdx, wdz) - 18.0 <= MAX_VISIBLE_DIST;
      }
    }

    for (let i = 0; i < spatialChunks.length; i++) {
      const ch = spatialChunks[i];
      const cdx = ch.centerX - px;
      const cdz = ch.centerZ - pz;
      const d = Math.hypot(cdx, cdz) - ch.radiusPad;
      const visCutoff = ch.maxVisibleDist ?? MAX_VISIBLE_DIST;
      ch.group.visible = d <= visCutoff;
      if (ch.shadowMesh) {
        ch.shadowMesh.visible = d <= MAX_SHADOW_DIST;
      }
    }
  };

  // =========================================================================
  // 12. Walkable Ground Heights (Barn, Outbuildings, Two-Story House, Stairs, Back Lot & Maze)
  // =========================================================================
  const getGroundHeightAt = (x: number, z: number, currentFootY: number): number | null => {
    if (currentFootY < -1.5 || currentFootY > 8.5) return null;
    if (x < -174.0 || x > -19.5 || z < SALVAGE_CENTER_Z - 74.5 || z > SALVAGE_CENTER_Z + 105.5) {
      return null;
    }
    const dz = z - SALVAGE_CENTER_Z;

    // 0. Two-Story Homestead Farmhouse (x in [-72, -56], dz in [-64, -52]) + Porch, East Stoop & Stairs
    if (x >= -72.0 && x <= -56.0 && dz >= -64.0 && dz <= -52.0) {
      // Walkable interior oak staircase climbing West (-66.8) -> East (-61.8) along North wall
      if (x >= -66.8 && x <= -61.8 && dz >= -63.85 && dz <= -61.65) {
        const t = THREE.MathUtils.clamp((x - -66.8) / 5.0, 0, 1);
        return THREE.MathUtils.lerp(HOUSE_FLOOR1_Y, HOUSE_FLOOR2_Y, t);
      }
      // Second floor slab (outside stairwell opening x in [-67.2, -61.8], dz in [-63.85, -61.65])
      if (currentFootY >= HOUSE_FLOOR2_Y - 1.05) {
        return HOUSE_FLOOR2_Y;
      }
      return HOUSE_FLOOR1_Y;
    }
    // South Front Porch Deck & Wide Entrance Steps
    if (x >= -72.0 && x <= -56.0 && dz > -52.0 && dz <= -48.8) {
      return HOUSE_PORCH_Y;
    }
    if (x >= -65.6 && x <= -62.4 && dz > -48.8 && dz <= -47.2) {
      const t = THREE.MathUtils.clamp((-47.2 - dz) / 1.6, 0, 1);
      return THREE.MathUtils.lerp(YARD_FLOOR_Y, HOUSE_PORCH_Y, t);
    }
    // East Kitchen Side Stoop & Steps facing the Stone Well & Metal Windmill
    if (x > -56.0 && x <= -54.2 && dz >= -57.4 && dz <= -54.0) {
      return HOUSE_PORCH_Y;
    }
    if (x > -54.2 && x <= -52.8 && dz >= -56.8 && dz <= -54.6) {
      const t = THREE.MathUtils.clamp((-52.8 - x) / 1.4, 0, 1);
      return THREE.MathUtils.lerp(YARD_FLOOR_Y, HOUSE_PORCH_Y, t);
    }

    // 1. Grand Salvage Barn plank floor, walkable hayloft ramp, top landing & East mezzanine loft
    if (x >= -64.0 && x <= -40.0 && dz >= -12.0 && dz <= 12.0) {
      const BARN_LOFT_Y = 3.76;
      // Walkable inclined wooden ramp climbing South (dz=+7.60) -> North (dz=+0.20) along x in [-48.65, -47.00]
      if (x >= -48.72 && x <= -46.92 && dz >= 0.12 && dz <= 7.72) {
        const t = THREE.MathUtils.clamp((7.60 - dz) / 7.40, 0, 1);
        const rampY = THREE.MathUtils.lerp(BARN_FLOOR_Y, BARN_LOFT_Y, t);
        if (Math.abs(rampY - currentFootY) <= 1.05) {
          return rampY;
        }
      }
      // Top landing platform bridging ramp top into East hayloft (x in [-48.65, -46.60], dz in [-1.62, +0.24])
      if (x >= -48.68 && x <= -46.55 && dz >= -1.65 && dz <= 0.25 && currentFootY >= BARN_LOFT_Y - 1.15) {
        return BARN_LOFT_Y;
      }
      // East mezzanine hayloft deck (x in [-46.65, -40.15], dz in [-11.82, +11.82])
      if (x >= -46.68 && x <= -40.12 && currentFootY >= BARN_LOFT_Y - 1.15) {
        return BARN_LOFT_Y;
      }
      return BARN_FLOOR_Y;
    }
    // West main entrance threshold ramp (x in [-65.6, -64.0], dz in [-3.5, +3.5])
    if (x >= -65.6 && x < -64.0 && dz >= -3.5 && dz <= 3.5) {
      const t = THREE.MathUtils.clamp((x - -65.6) / 1.6, 0, 1);
      return THREE.MathUtils.lerp(YARD_FLOOR_Y, BARN_FLOOR_Y, t);
    }
    // East back doorway threshold ramp leading out to E.T.'s broken spaceship (x in [-40.0, -38.4], dz in [-2.1, +2.1])
    if (x > -40.0 && x <= -38.4 && dz >= -2.1 && dz <= 2.1) {
      const t = THREE.MathUtils.clamp((-38.4 - x) / 1.6, 0, 1);
      return THREE.MathUtils.lerp(YARD_FLOOR_Y, BARN_FLOOR_Y, t);
    }
    // North & South barn doorway threshold ramps (x in [-56.2, -51.4], dz in ±[12.0, 13.6])
    if (x >= -56.2 && x <= -51.4 && Math.abs(dz) > 12.0 && Math.abs(dz) <= 13.6) {
      const t = THREE.MathUtils.clamp((13.6 - Math.abs(dz)) / 1.6, 0, 1);
      return THREE.MathUtils.lerp(YARD_FLOOR_Y, BARN_FLOOR_Y, t);
    }

    // 2. North & South Wide Market Outbuilding floors (x in [-87, -40], |dz| in [24.5, 41.5])
    if (x >= -87.0 && x <= -40.0 && Math.abs(dz) >= 24.5 && Math.abs(dz) <= 41.5) {
      return SHED_FLOOR_Y;
    }

    // 3. West Carport Shed floor (x in [-161, -143], |dz| <= 26.0)
    if (x >= -161.0 && x <= -143.0 && Math.abs(dz) <= 26.0) {
      return SHED_FLOOR_Y;
    }

    // 4. Compacted dusty yard, homestead & scrap car maze pads (strictly outside rail corridor x in [-115, -95])
    if (x >= -94.8 && x <= -36.5 && dz >= -73.0 && dz <= 45.0) {
      return YARD_FLOOR_Y;
    }
    if (x > -36.5 && x <= -34.8 && Math.abs(dz) <= 4.0) {
      return YARD_FLOOR_Y;
    }
    if (x >= -165.0 && x <= -116.5 && Math.abs(dz) <= 32.0) {
      return YARD_FLOOR_Y;
    }
    if (
      x >= MAZE_PAD_MIN_X &&
      x <= MAZE_PAD_MAX_X &&
      dz >= MAZE_PAD_MIN_DZ &&
      dz <= MAZE_PAD_MAX_DZ
    ) {
      return YARD_FLOOR_Y;
    }

    return null;
  };

  const dispose = () => {
    for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
    for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
    for (let i = 0; i < ownedTexs.length; i++) ownedTexs[i].dispose();
  };

  return {
    group,
    shadowVolumeGroup,
    colliders,
    skyObstacles,
    lightAnchors,
    coneLights,
    surfaceOccluders,
    rainShelters,
    ladders,
    update,
    isNearRegion: () => nearRegionCached,
    getGroundHeightAt,
    dispose,
  };
}
