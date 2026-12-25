import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  EmpireSiteZone,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
  StaticCarHeadlightRig,
  TrafficVehicleObstacle,
  WorldArtifact,
} from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  StaticShadowCaster,
  appendBoxToRaw,
  buildOccluderTemplate,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  EMPIRE_CENTER_X,
  EMPIRE_CENTER_Z,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  localDirToWorld,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  VAN_COLOR_DASH_GLOW,
  VAN_COLOR_HEADLAMP,
  VAN_COLOR_IRON,
  VAN_COLOR_LEATHER,
  VAN_COLOR_MAHOGANY,
  VAN_COLOR_MARKER,
  VAN_COLOR_RIM,
  VAN_COLOR_TAIL_LAMP,
  VAN_COLOR_TIRE,
  VAN_COLOR_WHITEWALL,
  VAN_COLOR_WOOD,
  bakeStreamlinerVanGroup,
  paintGeometryVertexColor,
  resolveVanColors,
} from './streamlinerVan';

// 80-story elevation table (Floor 1 ground at y = 0.18 m, 79 additional 3.75 m stories -> summit at y = 300.75 m)
export const EMPIRE_TOTAL_FLOORS = 80;
export const EMPIRE_CLAD_FLOORS = 20;
export const EMPIRE_PLANK_LEVELS = 20;
export const EMPIRE_FLOOR_STEP = 3.75;
export const EMPIRE_GROUND_FLOOR_Y = 0.18;

export function getEmpireFloorY(levelIdx: number): number {
  if (levelIdx <= 0) return EMPIRE_GROUND_FLOOR_Y;
  return 4.5 + (levelIdx - 1) * EMPIRE_FLOOR_STEP;
}

export const EMPIRE_PODIUM_TOP_Y = getEmpireFloorY(5); // 19.50 m
export const EMPIRE_EXPOSED_START_Y = getEmpireFloorY(20); // 75.75 m (Floor 21 deck / exposed girders start)
export const EMPIRE_TIER2_START_Y = getEmpireFloorY(25); // 94.50 m
export const EMPIRE_TIER3_START_Y = getEmpireFloorY(65); // 244.50 m
export const EMPIRE_SUMMIT_Y = getEmpireFloorY(80); // 300.75 m

// Exterior South hoistway centerline & platform dimensions
const CRANE_PLAT_CX = 0.0;
const CRANE_PLAT_CZ = 21.5;
const CRANE_PLAT_HALF_X = 2.3;
const CRANE_PLAT_HALF_Z = 2.1;
const CRANE_DECK_OFFSET_Y = 0.16;
const CRANE_BOTTOM_Y = EMPIRE_GROUND_FLOOR_Y - CRANE_DECK_OFFSET_Y; // deck top = 0.18 m
const CRANE_MID_Y = EMPIRE_EXPOSED_START_Y - CRANE_DECK_OFFSET_Y; // deck top = 75.75 m
const CRANE_TOP_Y = EMPIRE_SUMMIT_Y - CRANE_DECK_OFFSET_Y; // deck top = 300.75 m
const CRANE_CABLE_TOP_Y = EMPIRE_SUMMIT_Y + 19.6; // 320.35 m boom sheave head
const CRANE_MAX_SPEED = 15.0;
const CRANE_ACCEL = 4.6;

// Landmark ring heights (rendered exclusively by the persistent distant landmark to avoid coplanar overlap)
const LANDMARK_RING_LEVELS = new Set<number>([20, 25, 35, 45, 55, 65, 73, 80]);

const SEMI_COLOR_STEEL_BEAM = 0x454d58;
const SEMI_COLOR_STEEL_PRIMER = 0x6b3a2e;
const SEMI_COLOR_FLAG_RED = 0xc62d26;
const SEMI_COLOR_TIMBER = 0x7b5c3c;

export interface EmpireLandmarkSystem {
  group: THREE.Group;
  skyObstacles: CollisionBox[];
  update: (visible: boolean) => void;
  dispose: () => void;
}

export interface EmpireLocationInfo {
  label: string;
  onCrane: boolean;
  craneMoving: boolean;
  floorNum: number;
}

export interface EmpireStateGenerator {
  buildEmpireBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  updateEmpireDistanceFade: (camX: number, camZ: number) => void;
  updateEmpireCrane: (
    zone: EmpireSiteZone,
    playerPos: THREE.Vector3,
    delta: number,
    elapsed: number
  ) => void;
  getEmpireGroundHeightAt: (
    zone: EmpireSiteZone,
    x: number,
    z: number,
    currentFootY: number
  ) => number | null;
  isPlayerOnEmpireCrane: (zone: EmpireSiteZone, x: number, y: number, z: number) => boolean;
  getEmpireLocationInfo: (
    zone: EmpireSiteZone,
    x: number,
    y: number,
    z: number
  ) => EmpireLocationInfo | null;
  appendDynamicCraneOccluders: (
    zone: EmpireSiteZone,
    cone: ConeLightData,
    extrudeDist: number,
    bias: number,
    getBuffer: Parameters<DynamicTrainOccluderAppender>[3],
    ptr: number
  ) => number;
  appendDirectionalCraneOccluders: (
    zone: EmpireSiteZone,
    lightDir: THREE.Vector3,
    extrudeDist: number,
    bias: number,
    cameraPos: THREE.Vector3,
    getBuffer: Parameters<DynamicTrainDirectionalOccluderAppender>[4],
    ptr: number
  ) => number;
}

function createConstructionSignMaterial(
  headline: string,
  subline: string,
  footer: string
): { mat: THREE.MeshStandardMaterial; tex: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Weathered painted wood hoarding board background
  ctx.fillStyle = '#1b2028';
  ctx.fillRect(0, 0, 512, 256);

  // Subtle horizontal plank seams
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.36)';
  ctx.lineWidth = 2;
  for (let y = 32; y < 256; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Art Deco double cream/ochre border
  ctx.strokeStyle = '#d4b375';
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, 488, 232);
  ctx.strokeStyle = '#8b6e3c';
  ctx.lineWidth = 2;
  ctx.strokeRect(22, 22, 468, 212);

  // Top amber hazard bar
  ctx.fillStyle = '#c88c2e';
  ctx.fillRect(28, 30, 456, 32);
  ctx.fillStyle = '#12151a';
  ctx.font = 'bold 19px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('METROPOLIS STRUCTURAL STEEL CO. · 1930', 256, 46);

  // Main headline
  ctx.fillStyle = '#efe5cf';
  ctx.font = 'bold 34px Georgia, serif';
  ctx.fillText(headline, 256, 108);

  // Subline
  ctx.fillStyle = '#d9bf82';
  ctx.font = 'bold 21px Georgia, serif';
  ctx.fillText(subline, 256, 156);

  // Footer warning
  ctx.fillStyle = '#c94a38';
  ctx.font = 'bold 18px Georgia, serif';
  ctx.fillText(footer, 256, 206);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.86,
    metalness: 0.08,
  });
  return { mat, tex };
}

function createEmpireGraniteMaterial(): {
  mat: THREE.MeshStandardMaterial;
  mapTex: THREE.CanvasTexture;
  bumpTex: THREE.CanvasTexture;
} {
  const size = 512;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  // Dark recessed ashlar granite mortar base
  cCtx.fillStyle = '#383c42';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#181818';
  bCtx.fillRect(0, 0, size, size);

  let s = 918273;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  // Dressed grey-silver granite ashlar courses
  const rows = 8;
  const cols = 4;
  const cellW = size / cols;
  const cellH = size / rows;
  const joint = 5;

  for (let r = 0; r < rows; r++) {
    const offX = (r % 2) * (cellW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const bx = c * cellW + offX + joint * 0.5;
      const by = r * cellH + joint * 0.5;
      const bw = cellW - joint;
      const bh = cellH - joint;

      const tone = Math.round(126 + (rand() - 0.5) * 26);
      const cool = Math.round((rand() - 0.35) * 10);
      cCtx.fillStyle = `rgb(${tone - cool},${tone},${tone + cool + 4})`;
      cCtx.fillRect(bx, by, bw, bh);

      // Subtle top highlight & lower bevel shadow per stone block
      cCtx.fillStyle = 'rgba(232, 238, 246, 0.14)';
      cCtx.fillRect(bx, by, bw, 3);
      cCtx.fillStyle = 'rgba(18, 20, 26, 0.30)';
      cCtx.fillRect(bx, by + bh - 4, bw, 4);

      const hVal = Math.round(165 + rand() * 55);
      bCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
      bCtx.fillRect(bx + 2, by + 2, bw - 4, bh - 4);
    }
  }

  // Crystalline granite mineral speckle (quartz flecks + dark biotite mica + warm feldspar)
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const sz = 1 + rand() * 2.2;
    const kind = rand();
    if (kind < 0.42) {
      cCtx.fillStyle = 'rgba(42, 46, 54, 0.46)'; // dark biotite grain
      bCtx.fillStyle = 'rgba(70, 70, 70, 0.42)';
    } else if (kind < 0.78) {
      cCtx.fillStyle = 'rgba(210, 216, 224, 0.40)'; // bright quartz fleck
      bCtx.fillStyle = 'rgba(245, 245, 245, 0.38)';
    } else {
      cCtx.fillStyle = 'rgba(164, 158, 152, 0.32)'; // pale feldspar grain
      bCtx.fillStyle = 'rgba(190, 190, 190, 0.30)';
    }
    cCtx.fillRect(x, y, sz, sz);
    bCtx.fillRect(x, y, sz, sz);
  }

  // Subtle vertical Art Deco stone fluting & rain-streak shading
  for (let i = 0; i < 24; i++) {
    const x = rand() * size;
    const w = 6 + rand() * 20;
    const grad = cCtx.createLinearGradient(x, 0, x, size);
    grad.addColorStop(0, 'rgba(14, 16, 22, 0.18)');
    grad.addColorStop(1, 'rgba(14, 16, 22, 0.0)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(x, 0, w, size);
  }

  const mapTex = new THREE.CanvasTexture(cCanvas);
  mapTex.colorSpace = THREE.SRGBColorSpace;
  mapTex.wrapS = THREE.RepeatWrapping;
  mapTex.wrapT = THREE.RepeatWrapping;
  mapTex.needsUpdate = true;

  const bumpTex = new THREE.CanvasTexture(bCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: mapTex,
    bumpMap: bumpTex,
    bumpScale: 0.04,
    roughness: 0.74,
    metalness: 0.12,
    fog: false,
  });
  return { mat, mapTex, bumpTex };
}

/**
 * Replaces the standard 206 m city distance-fade and FogExp2 washout on Empire State Building
 * materials so the full 80-story structure remains clearly visible for 20 blocks (1400 m),
 * with a gentle night-sky depth tint and smooth dissolve right at 18.4..20.2 blocks into
 * the persistent distant landmark corner/edge girders.
 */
function applyEmpire20BlockFade<T extends THREE.Material>(
  mat: T,
  fadeUniform: { value: THREE.Vector4 },
  cacheKey: string
): T {
  if ('fog' in mat) {
    (mat as { fog: boolean }).fog = false;
  }
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uEmpireFade = fadeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vEmpireWorldXZ;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 empWorldPos = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          empWorldPos = instanceMatrix * empWorldPos;
        #endif
        empWorldPos = modelMatrix * empWorldPos;
        vEmpireWorldXZ = empWorldPos.xz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec4 uEmpireFade;
        varying vec2 vEmpireWorldXZ;`
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
        float empDist = length( vEmpireWorldXZ - uEmpireFade.xy );
        if ( empDist > 220.0 ) {
          float hazeT = smoothstep( 220.0, uEmpireFade.z, empDist ) * 0.32;
          gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 0.018, 0.032, 0.062 ), hazeT );
        }
        if ( empDist > uEmpireFade.z ) {
          float dissT = smoothstep( uEmpireFade.z, uEmpireFade.w, empDist );
          if ( dissT > 0.0 ) {
            float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
            if ( dissT >= ign ) discard;
          }
        }`
      );
  };
  mat.customProgramCacheKey = () => `empire_20block_${cacheKey}`;
  return mat;
}

/**
 * Persistent distant-landmark skeleton of the 80-story Empire State Building.
 * Uses a single merged BufferGeometry (~650 triangles, 1 draw call) with `fog: false`
 * and zero city distance-fade so the iconic corner & milestone edge girders remain
 * visible from any distance across Metropolis (as per the Ocean Colossus).
 */
export function createEmpireLandmarkSystem(mats: MaterialLibrary): EmpireLandmarkSystem {
  const group = new THREE.Group();
  group.position.set(EMPIRE_CENTER_X, 0, EMPIRE_CENTER_Z);

  // Dedicated fog-free dark structural steel material (never mutates shared mats.*)
  const girderMat = new THREE.MeshStandardMaterial({
    color: 0x5c687a,
    roughness: 0.68,
    metalness: 0.42,
    envMapIntensity: 0.14,
    fog: false,
  });
  if (mats.monorailSteel.bumpMap) {
    girderMat.bumpMap = mats.monorailSteel.bumpMap;
    girderMat.bumpScale = 0.03;
  }

  const geos: THREE.BufferGeometry[] = [];
  const pushBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) {
      g.rotateX(rx);
    }
    g.translate(x, y, z);
    geos.push(g);
  };

  // Helper for an open rectangular horizontal perimeter ring sitting cleanly between corner columns
  const pushPerimeterRing = (
    halfX: number,
    halfZ: number,
    y: number,
    beamH: number,
    beamThick: number,
    cornerInset: number
  ) => {
    const spanX = Math.max(0.4, halfX * 2 - cornerInset * 2);
    const spanZ = Math.max(0.4, halfZ * 2 - cornerInset * 2);
    pushBox(spanX, beamH, beamThick, 0, y, -halfZ);
    pushBox(spanX, beamH, beamThick, 0, y, halfZ);
    pushBox(beamThick, beamH, spanZ, -halfX, y, 0);
    pushBox(beamThick, beamH, spanZ, halfX, y, 0);
  };

  // 1. Lower anchor corner piers (y = 0 .. 75.75 m), tucked slightly inside the limestone facade (±15, ±13)
  // so they are completely hidden by stone walls up close yet ground the skeleton solidly from kilometers away.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushBox(0.76, EMPIRE_EXPOSED_START_Y, 0.76, sx * 14.35, EMPIRE_EXPOSED_START_Y * 0.5, sz * 12.35);
    }
  }

  // 2. Tier 1 exposed corner columns (Floors 21–25: y = 75.75 .. 94.50 m, ±15 x ±13)
  const tier1H = EMPIRE_TIER2_START_Y - EMPIRE_EXPOSED_START_Y;
  const tier1MidY = EMPIRE_EXPOSED_START_Y + tier1H * 0.5;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushBox(0.84, tier1H, 0.84, sx * 15.0, tier1MidY, sz * 13.0);
    }
  }
  pushPerimeterRing(15.0, 13.0, EMPIRE_EXPOSED_START_Y + 0.30, 0.60, 0.64, 0.44);
  pushPerimeterRing(15.0, 13.0, EMPIRE_TIER2_START_Y - 0.30, 0.60, 0.64, 0.44);

  // 3. Tier 2 main exposed shaft (Floors 26–65: y = 94.50 .. 244.50 m, ±12 x ±10)
  // Base perimeter & transfer girders at Floor 25 seating Tier 2 (±12 x ±10) solidly onto Tier 1 (±15 x ±13)
  const tier2BaseY = EMPIRE_TIER2_START_Y - 0.30;
  for (const sz of [-10.0, 10.0]) {
    pushBox(29.44, 0.64, 0.62, 0, tier2BaseY, sz);
  }
  for (const sx of [-12.0, 12.0]) {
    pushBox(0.58, 0.58, 25.44, sx, tier2BaseY, 0);
  }
  // 4 corner columns + 4 mid-edge columns + 4 sparse milestone horizontal perimeter rings
  const tier2H = EMPIRE_TIER3_START_Y - EMPIRE_TIER2_START_Y;
  const tier2MidY = EMPIRE_TIER2_START_Y + tier2H * 0.5;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushBox(0.82, tier2H, 0.82, sx * 12.0, tier2MidY, sz * 10.0);
    }
  }
  for (const sx of [-1, 1]) {
    pushBox(0.62, tier2H, 0.62, sx * 12.0, tier2MidY, 0);
  }
  for (const sz of [-1, 1]) {
    pushBox(0.62, tier2H, 0.62, 0, tier2MidY, sz * 10.0);
  }
  for (const lvl of [35, 45, 55, 65]) {
    const ry = getEmpireFloorY(lvl) - 0.28;
    pushPerimeterRing(12.0, 10.0, ry, 0.58, 0.54, 0.43);
  }

  // 4. Tier 3 upper exposed shaft (Floors 66–80: y = 244.50 .. 300.75 m, ±9 x ±7)
  // Base perimeter & transfer girders at Floor 65 seating Tier 3 (±9 x ±7) solidly onto Tier 2 (±12 x ±10)
  const tier3BaseY = EMPIRE_TIER3_START_Y - 0.29;
  for (const sz of [-7.0, 7.0]) {
    pushBox(23.50, 0.62, 0.60, 0, tier3BaseY, sz);
  }
  for (const sx of [-9.0, 9.0]) {
    pushBox(0.56, 0.58, 19.50, sx, tier3BaseY, 0);
  }
  const tier3H = EMPIRE_SUMMIT_Y - EMPIRE_TIER3_START_Y;
  const tier3MidY = EMPIRE_TIER3_START_Y + tier3H * 0.5;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushBox(0.76, tier3H, 0.76, sx * 9.0, tier3MidY, sz * 7.0);
    }
  }
  for (const lvl of [73, 80]) {
    const ry = getEmpireFloorY(lvl) - 0.26;
    pushPerimeterRing(9.0, 7.0, ry, 0.54, 0.50, 0.40);
  }

  // 5. Summit stiff-leg derrick crane silhouette (mast + angled boom visible on the distant skyline)
  const mastH = 18.8;
  pushBox(0.66, mastH, 0.66, 0, EMPIRE_SUMMIT_Y + mastH * 0.5, 5.5);
  const boomDy = 18.2;
  const boomDz = 16.0;
  const boomLen = Math.hypot(boomDy, boomDz);
  const boomPitch = -Math.atan2(boomDy, boomDz);
  pushBox(
    0.58,
    0.58,
    boomLen,
    0,
    EMPIRE_SUMMIT_Y + 2.15 + boomDy * 0.5,
    5.5 + boomDz * 0.5,
    boomPitch
  );

  const mergedGeo = mergeGeometries(geos, false);
  for (let i = 0; i < geos.length; i++) geos[i].dispose();

  const landmarkMesh = new THREE.Mesh(mergedGeo ?? new THREE.BufferGeometry(), girderMat);
  landmarkMesh.frustumCulled = false;
  landmarkMesh.castShadow = false;
  landmarkMesh.receiveShadow = false;
  group.add(landmarkMesh);

  // Persistent sky obstacle so airships (including shuttle & high circler) always clear the 80-story tower
  const skyObstacles: CollisionBox[] = [
    {
      minX: EMPIRE_CENTER_X - 21.0,
      maxX: EMPIRE_CENTER_X + 21.0,
      minZ: EMPIRE_CENTER_Z - 21.0,
      maxZ: EMPIRE_CENTER_Z + 25.0,
      maxY: EMPIRE_SUMMIT_Y + 28.0,
    },
  ];

  return {
    group,
    skyObstacles,
    update: (visible: boolean) => {
      group.visible = visible;
    },
    dispose: () => {
      landmarkMesh.geometry.dispose();
      girderMat.dispose();
    },
  };
}

/**
 * Builds a single 1930s Art Deco Streamliner Tractor + Long Flatbed Semi-Trailer
 * loaded with stacked extra steel I-beams (15.2 m total rig length).
 * Uses `mats.vanBodyLambert`, `mats.vanGlassLambert`, and `mats.vanLampBasic` so
 * all semi trucks on the block merge into 3 ultra-fast draw calls.
 */
function populateStreamlinerSemiTruck(
  targetGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  mats: MaterialLibrary,
  variantIdx: number
): void {
  const { bodyHex, accentHex, chromeHex } = resolveVanColors(variantIdx, false);
  const opaqueMat = mats.vanBodyLambert;
  const glassMat = mats.vanGlassLambert;
  const lampMat = mats.vanLampBasic;

  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };
  const addBox = (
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
    mat: THREE.Material = opaqueMat
  ) => {
    const geo = track(new THREE.BoxGeometry(w, h, d));
    if (mat === opaqueMat || mat === lampMat) {
      paintGeometryVertexColor(geo, hex);
    }
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    targetGroup.add(m);
  };
  const addCyl = (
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
    rz = 0,
    mat: THREE.Material = opaqueMat
  ) => {
    const geo = track(new THREE.CylinderGeometry(rt, rb, h, segs));
    if (mat === opaqueMat || mat === lampMat) {
      paintGeometryVertexColor(geo, hex);
    }
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    targetGroup.add(m);
  };
  const addWheel = (x: number, y: number, z: number, radius: number, width: number, side: -1 | 1) => {
    // Heavy tire + whitewall + dark rim + chrome hub dome
    addCyl(radius, radius, width, 12, x, y, z, VAN_COLOR_TIRE, 0, 0, Math.PI * 0.5);
    addCyl(
      radius * 0.72,
      radius * 0.72,
      width + 0.014,
      12,
      x + side * 0.008,
      y,
      z,
      VAN_COLOR_WHITEWALL,
      0,
      0,
      Math.PI * 0.5
    );
    addCyl(
      radius * 0.52,
      radius * 0.52,
      width + 0.026,
      10,
      x + side * 0.012,
      y,
      z,
      VAN_COLOR_RIM,
      0,
      0,
      Math.PI * 0.5
    );
    addCyl(
      radius * 0.28,
      radius * 0.34,
      0.08,
      10,
      x + side * (width * 0.5 + 0.025),
      y,
      z,
      chromeHex,
      0,
      0,
      Math.PI * 0.5
    );
  };

  // Tractor local Z spans [+2.0 .. +7.6] (facing +Z); Flatbed trailer spans [-7.5 .. +3.3]
  const cabZ = 4.6; // center reference for tractor nose/cab

  // --- 1. Streamliner Tractor Chassis, Bumper, Sculpted Torpedo Nose & Waterfall Grille ---
  for (const s of [-1, 1] as const) {
    addBox(0.14, 0.20, 5.2, s * 0.56, 0.56, 4.75, VAN_COLOR_IRON);
  }
  addBox(2.24, 0.22, 0.14, 0, 0.48, cabZ + 2.94, chromeHex); // Art Deco wrap-around chrome front bumper
  for (const s of [-1, 1] as const) {
    addBox(0.16, 0.18, 0.34, s * 1.18, 0.48, cabZ + 2.82, chromeHex, 0, s * -0.45, 0);
    addBox(0.09, 0.36, 0.09, s * 0.58, 0.50, cabZ + 3.0, chromeHex);
  }

  // Sculpted streamlined torpedo engine hood (ExtrudeGeometry side silhouette)
  const noseShape = new THREE.Shape();
  noseShape.moveTo(cabZ + 0.65, 0.70);
  noseShape.lineTo(cabZ + 2.52, 0.70);
  noseShape.quadraticCurveTo(cabZ + 2.82, 0.74, cabZ + 2.84, 0.96);
  noseShape.lineTo(cabZ + 2.80, 1.48);
  noseShape.bezierCurveTo(cabZ + 2.72, 1.94, cabZ + 2.08, 2.12, cabZ + 0.65, 2.14);
  noseShape.closePath();
  const noseGeo = paintGeometryVertexColor(
    track(
      new THREE.ExtrudeGeometry(noseShape, {
        depth: 1.38,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.05,
        bevelSegments: 1,
        curveSegments: 10,
      })
    ),
    bodyHex
  );
  noseGeo.translate(0, 0, -0.69);
  noseGeo.rotateY(-Math.PI / 2);
  targetGroup.add(new THREE.Mesh(noseGeo, opaqueMat));

  // Waterfall Art Deco chrome grille + hood louvers + chrome center spine
  addBox(0.82, 0.92, 0.10, 0, 1.28, cabZ + 2.86, VAN_COLOR_IRON, -0.07, 0, 0);
  addBox(0.09, 1.06, 0.12, 0, 1.34, cabZ + 2.92, chromeHex, -0.07, 0, 0);
  for (const [w, y, z] of [
    [0.74, 0.90, cabZ + 2.89],
    [0.92, 1.08, cabZ + 2.92],
    [1.00, 1.26, cabZ + 2.93],
    [0.96, 1.44, cabZ + 2.90],
    [0.82, 1.62, cabZ + 2.84],
    [0.64, 1.78, cabZ + 2.76],
  ] as Array<[number, number, number]>) {
    addBox(w, 0.05, 0.08, 0, y, z, chromeHex);
  }
  for (const s of [-1, 1] as const) {
    for (const ly of [1.30, 1.46, 1.62]) {
      addBox(0.06, 0.04, 1.32, s * 0.76, ly, cabZ + 1.65, chromeHex);
    }
  }
  addBox(0.07, 0.06, 1.55, 0, 2.18, cabZ + 1.55, chromeHex);

  // Swept teardrop front fenders, bullet chrome headlamps & running boards
  const fenderShape = new THREE.Shape();
  fenderShape.moveTo(cabZ + 2.70, 0.44);
  fenderShape.lineTo(cabZ + 2.48, 0.44);
  fenderShape.absarc(cabZ + 1.66, 0.56, 0.64, -0.14, Math.PI + 0.14, false);
  fenderShape.lineTo(cabZ + 0.88, 0.38);
  fenderShape.lineTo(cabZ - 0.55, 0.38);
  fenderShape.lineTo(cabZ - 0.55, 0.52);
  fenderShape.lineTo(cabZ + 0.80, 0.52);
  fenderShape.bezierCurveTo(cabZ + 1.05, 1.52, cabZ + 2.34, 1.56, cabZ + 2.70, 0.62);
  fenderShape.closePath();
  const fenderGeo = paintGeometryVertexColor(
    track(
      new THREE.ExtrudeGeometry(fenderShape, {
        depth: 0.34,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.025,
        bevelSegments: 1,
        curveSegments: 10,
      })
    ),
    bodyHex
  );
  fenderGeo.translate(0, 0, -0.17);
  fenderGeo.rotateY(-Math.PI / 2);

  for (const s of [-1, 1] as const) {
    const fm = new THREE.Mesh(fenderGeo, opaqueMat);
    fm.position.x = s * 1.06;
    targetGroup.add(fm);

    // Chrome bullet headlamp & warm glowing lens
    addCyl(0.16, 0.06, 0.42, 10, s * 0.94, 1.32, cabZ + 2.52, chromeHex, Math.PI * 0.5, 0, 0);
    addCyl(0.14, 0.14, 0.06, 10, s * 0.94, 1.32, cabZ + 2.73, VAN_COLOR_HEADLAMP, Math.PI * 0.5, 0, 0, lampMat);

    // Running board chrome edge & side cylindrical fuel tank behind cab
    addBox(0.05, 0.05, 1.34, s * 1.24, 0.45, cabZ + 0.12, chromeHex);
    addCyl(0.28, 0.28, 1.15, 10, s * 0.98, 0.66, cabZ - 1.22, chromeHex, Math.PI * 0.5, 0, 0);
  }

  // --- 2. Streamliner Tractor Cab Enclosure (raked V-windshield, crowned roof, dual chrome stacks) ---
  addBox(2.26, 1.24, 1.64, 0, 1.34, cabZ - 0.12, bodyHex); // lower cab body
  addBox(2.32, 0.30, 1.66, 0, 1.72, cabZ - 0.12, accentHex); // Art Deco livery belt
  for (const s of [-1, 1] as const) {
    addBox(0.05, 0.045, 1.72, s * 1.18, 1.90, cabZ - 0.12, chromeHex);
    addBox(0.05, 0.045, 1.68, s * 1.18, 1.54, cabZ - 0.12, chromeHex);
    // Cab window surround & side glass
    addBox(0.14, 0.72, 0.14, s * 1.06, 2.32, cabZ - 0.86, bodyHex); // B-pillar
    addBox(0.12, 0.76, 0.12, s * 1.04, 2.32, cabZ + 0.58, bodyHex, -0.28, 0, 0); // A-pillar
    addBox(0.02, 0.54, 1.16, s * 1.05, 2.32, cabZ - 0.14, 0, 0, 0, 0, glassMat);
    // Raked V-windshield glass
    addBox(0.96, 0.62, 0.02, s * 0.52, 2.32, cabZ + 0.62, 0, -0.28, s * 0.10, 0, glassMat);
    // Twin vertical chrome exhaust stacks behind cab sleeper
    addCyl(0.068, 0.068, 2.65, 8, s * 1.10, 2.15, cabZ - 1.04, chromeHex);
    addCyl(0.09, 0.09, 0.92, 8, s * 1.10, 1.85, cabZ - 1.04, VAN_COLOR_IRON);
  }
  addBox(0.08, 0.72, 0.10, 0, 2.32, cabZ + 0.66, chromeHex, -0.28, 0, 0); // center mullion
  // Cab rear wall & interior silhouette (seat + dash glow)
  addBox(2.24, 0.76, 0.12, 0, 2.32, cabZ - 0.88, bodyHex);
  addBox(1.76, 0.56, 0.42, 0, 1.98, cabZ - 0.42, VAN_COLOR_LEATHER);
  addBox(1.86, 0.24, 0.22, 0, 2.02, cabZ + 0.42, VAN_COLOR_MAHOGANY);
  addBox(0.62, 0.10, 0.04, 0.34, 2.06, cabZ + 0.30, VAN_COLOR_DASH_GLOW, 0, 0, 0, lampMat);

  // Crowned aerodynamic cab roof + dorsal fin + 3 amber clearance marker lamps
  addBox(2.10, 0.22, 1.72, 0, 2.74, cabZ - 0.16, bodyHex);
  addBox(1.70, 0.12, 1.54, 0, 2.90, cabZ - 0.20, accentHex);
  addBox(0.10, 0.12, 1.44, 0, 3.00, cabZ - 0.24, chromeHex);
  for (const mx of [-0.46, 0, 0.46]) {
    addCyl(0.05, 0.05, 0.07, 6, mx, 2.86, cabZ + 0.64, VAN_COLOR_MARKER, Math.PI * 0.5, 0, 0, lampMat);
  }

  // Tractor front steer wheels + dual rear drive axle + fifth wheel hitch plate
  for (const s of [-1, 1] as const) {
    addWheel(s * 1.06, 0.54, cabZ + 1.66, 0.54, 0.26, s);
    // Dual drive wheels at z = +2.65
    addWheel(s * 0.82, 0.56, 2.65, 0.56, 0.24, -s as -1 | 1);
    addWheel(s * 1.12, 0.56, 2.65, 0.56, 0.24, s);
  }
  addCyl(0.07, 0.07, 2.15, 8, 0, 0.54, cabZ + 1.66, VAN_COLOR_IRON, 0, 0, Math.PI * 0.5);
  addCyl(0.08, 0.08, 2.25, 8, 0, 0.56, 2.65, VAN_COLOR_IRON, 0, 0, Math.PI * 0.5);
  addCyl(0.56, 0.62, 0.14, 12, 0, 1.02, 2.65, VAN_COLOR_IRON); // fifth-wheel turntable

  // --- 3. Long Flatbed Semi-Trailer (z = -7.5 .. +3.2, length = 10.7 m) ---
  // Heavy riveted I-beam longitudinal trailer chassis rails + outer rub rails + timber flatbed deck
  for (const s of [-1, 1] as const) {
    addBox(0.16, 0.34, 10.65, s * 0.58, 0.94, -2.15, VAN_COLOR_IRON);
    addBox(0.10, 0.18, 10.70, s * 1.20, 1.18, -2.15, bodyHex); // painted trailer rub rail
    addBox(0.05, 0.05, 10.60, s * 1.26, 1.18, -2.15, chromeHex); // chrome streamliner trim along trailer!
    // Side amber marker lamps along flatbed
    for (const mz of [-6.8, -2.2, 2.4]) {
      addBox(0.05, 0.08, 0.14, s * 1.26, 1.18, mz, VAN_COLOR_MARKER, 0, 0, 0, lampMat);
    }
    // Landing gear legs folded up under forward flatbed
    addBox(0.12, 0.58, 0.12, s * 0.72, 0.62, 0.85, VAN_COLOR_IRON);
    addBox(0.24, 0.06, 0.28, s * 0.72, 0.34, 0.85, VAN_COLOR_IRON);
  }
  addBox(2.38, 0.10, 10.68, 0, 1.22, -2.15, VAN_COLOR_WOOD); // heavy plank trailer deck (top y = 1.27)

  // Protective steel headache rack behind tractor cab (z = +3.10)
  for (const s of [-1, 1] as const) {
    addBox(0.14, 1.56, 0.14, s * 1.08, 2.02, 3.08, VAN_COLOR_IRON);
  }
  for (const hy of [1.65, 2.05, 2.45, 2.75]) {
    addBox(2.26, 0.10, 0.10, 0, hy, 3.08, VAN_COLOR_IRON);
  }

  // Tandem dual trailer rear axles (z = -5.15 and z = -6.45) + rear chrome bumper & red tail lamps
  for (const az of [-5.15, -6.45]) {
    addCyl(0.08, 0.08, 2.24, 8, 0, 0.56, az, VAN_COLOR_IRON, 0, 0, Math.PI * 0.5);
    for (const s of [-1, 1] as const) {
      addWheel(s * 0.82, 0.56, az, 0.56, 0.24, -s as -1 | 1);
      addWheel(s * 1.12, 0.56, az, 0.56, 0.24, s);
    }
  }
  // Streamlined trailer tandem wheel-skirt fairing + rear bumper + tail lights
  for (const s of [-1, 1] as const) {
    addBox(0.08, 0.38, 2.64, s * 1.24, 0.92, -5.80, bodyHex);
    addBox(0.05, 0.05, 2.50, s * 1.29, 0.92, -5.80, chromeHex);
    addBox(0.68, 0.18, 0.12, s * 0.80, 0.54, -7.52, chromeHex);
    addCyl(0.08, 0.08, 0.10, 8, s * 0.96, 1.16, -7.54, VAN_COLOR_TAIL_LAMP, Math.PI * 0.5, 0, 0, lampMat);
  }

  // --- 4. Extra Steel I-Beam Cargo Load on Timber Bolsters + Tie-Down Chains + Red Overhang Flags ---
  const beamLen = 11.15; // overhangs rear flatbed by ~0.75 m (z = -8.25 .. +2.90)
  const beamCenterZ = -2.675;
  // 3 timber cross-bolsters supporting lower steel tier
  for (const bz of [-6.0, -2.2, 1.6]) {
    addBox(2.20, 0.16, 0.22, 0, 1.35, bz, SEMI_COLOR_TIMBER);
  }
  // Helper to build a true cross-section I-beam (top flange + web + bottom flange)
  const addIBeam = (bx: number, botY: number, hex: number) => {
    const h = 0.44;
    const flangeW = 0.44;
    const flangeT = 0.065;
    const webT = 0.085;
    addBox(flangeW, flangeT, beamLen, bx, botY + flangeT * 0.5, beamCenterZ, hex);
    addBox(webT, h - flangeT * 2, beamLen, bx, botY + h * 0.5, beamCenterZ, hex);
    addBox(flangeW, flangeT, beamLen, bx, botY + h - flangeT * 0.5, beamCenterZ, hex);
  };
  // Lower tier: 3 massive steel I-beams
  addIBeam(-0.68, 1.43, SEMI_COLOR_STEEL_BEAM);
  addIBeam(0.0, 1.43, SEMI_COLOR_STEEL_PRIMER);
  addIBeam(0.68, 1.43, SEMI_COLOR_STEEL_BEAM);
  // Intermediate timber dunnage spacers between tiers
  for (const bz of [-5.8, -2.2, 1.4]) {
    addBox(1.88, 0.12, 0.18, 0, 1.93, bz, SEMI_COLOR_TIMBER);
  }
  // Upper tier: 2 massive steel I-beams
  addIBeam(-0.36, 1.99, SEMI_COLOR_STEEL_BEAM);
  addIBeam(0.36, 1.99, SEMI_COLOR_STEEL_PRIMER);

  // Heavy iron tie-down straps wrapping over the steel beam stack at 3 stations
  for (const bz of [-5.8, -2.2, 1.4]) {
    addBox(1.42, 0.045, 0.06, 0, 2.46, bz, VAN_COLOR_IRON);
    for (const s of [-1, 1] as const) {
      addBox(0.045, 1.24, 0.06, s * 0.96, 1.84, bz, VAN_COLOR_IRON, 0, 0, s * 0.30);
    }
  }

  // Red cloth warning flags hanging from overhanging rear steel I-beam tips
  for (const fx of [-0.68, 0.68]) {
    addBox(0.03, 0.42, 0.34, fx, 1.44, -8.32, SEMI_COLOR_FLAG_RED, 0.12, 0.18, 0);
  }
}

export function createEmpireStateGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
): EmpireStateGenerator {
  const {
    mats,
    regGeo,
    regMat,
    regTex,
    streetPlaneGeo,
    sidewalkGeo,
    lampPoleOccluder,
    pedestalOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    isPointInStreetcarClearance,
  } = ctx;
  const { buildStreetlamp, buildArtifactProp } = streetProps;

  // Shared 20-block distance-fade uniform (camX, camZ, dissolveStart=1290m, dissolveEnd=1415m)
  const empireFadeUniform = {
    value: new THREE.Vector4(0, -32, 1290, 1415),
  };
  const updateEmpireDistanceFade = (camX: number, camZ: number): void => {
    empireFadeUniform.value.x = camX;
    empireFadeUniform.value.y = camZ;
  };

  // Dressed grey-silver granite material for the Empire State vertical outer wall strips (visible for 20 blocks)
  const graniteRes = createEmpireGraniteMaterial();
  const graniteMat = regMat(applyEmpire20BlockFade(graniteRes.mat, empireFadeUniform, 'granite'));
  regTex(graniteRes.mapTex);
  regTex(graniteRes.bumpTex);

  // Lazy fog-free 20-block material cloner for Empire building parts (never mutates shared mats.*)
  const bldgMatCache = new Map<THREE.Material, THREE.Material>();
  let nextBldgMatId = 1;
  const toEmpireBuildingMat = (mat: THREE.Material): THREE.Material => {
    if (mat === graniteMat) return graniteMat;
    const cached = bldgMatCache.get(mat);
    if (cached) return cached;
    const cloned = mat.clone();
    applyEmpire20BlockFade(cloned, empireFadeUniform, `m${nextBldgMatId++}`);
    regMat(cloned);
    bldgMatCache.set(mat, cloned);
    return cloned;
  };

  // Construction signage materials (registered for clean disposal)
  const mainSign = createConstructionSignMaterial(
    'EMPIRE STATE BUILDING',
    '80 FLOORS · STEEL ERECTION IN PROGRESS',
    'DANGER: OVERHEAD CRANE & RIVETING'
  );
  regMat(mainSign.mat);
  regTex(mainSign.tex);

  const gateSign = createConstructionSignMaterial(
    'DELIVERIES & HOIST WAY',
    'STEEL TRUCKS WAIT ALONG CURB APRON',
    'HARD HATS REQUIRED PAST THIS GATE'
  );
  regMat(gateSign.mat);
  regTex(gateSign.tex);

  // Dedicated dynamic occluder template for the moving crane lifting platform
  const cranePlatformOccluder: OccluderTemplate = (() => {
    const pos: number[] = [];
    const idx: number[] = [];
    // Deck slab (4.6 x 0.24 x 4.2)
    appendBoxToRaw(pos, idx, CRANE_PLAT_HALF_X * 2, 0.24, CRANE_PLAT_HALF_Z * 2, 0, 0.08, 0);
    // 4 corner uprights
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        appendBoxToRaw(
          pos,
          idx,
          0.18,
          3.25,
          0.18,
          sx * (CRANE_PLAT_HALF_X - 0.14),
          1.76,
          sz * (CRANE_PLAT_HALF_Z - 0.14)
        );
      }
    }
    // Overhead lifting spreader beam
    appendBoxToRaw(pos, idx, CRANE_PLAT_HALF_X * 2, 0.26, 0.34, 0, 3.38, 0);
    // West & East safety guardrails
    for (const sx of [-1, 1]) {
      appendBoxToRaw(pos, idx, 0.12, 0.96, CRANE_PLAT_HALF_Z * 2 - 0.3, sx * (CRANE_PLAT_HALF_X - 0.10), 0.72, 0);
    }
    return buildOccluderTemplate(pos, idx);
  })();

  const _craneOccMatrix = new THREE.Matrix4();
  const _craneOccCenter = new THREE.Vector3();

  function buildEmpireBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    void rng;
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    // Ground-level site layer (asphalt, sidewalk, fence, yard props, parked semi trucks) culled past 3 blocks
    const siteGroundGroup = new THREE.Group();
    surfaceGroup.add(siteGroundGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];
    const carHeadlights: StaticCarHeadlightRig[] = [];
    const parkedCars: TrafficVehicleObstacle[] = [];

    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];

    // 1. Base street plane + sidewalk slab (y = 0.0 & y = 0.14) + construction yard dirt/gravel apron inside fence
    const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
    street.receiveShadow = true;
    siteGroundGroup.add(street);

    const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
    sidewalkMesh.position.y = 0.07;
    sidewalkMesh.receiveShadow = true;
    siteGroundGroup.add(sidewalkMesh);

    const staticGroup = new THREE.Group();
    const siteStaticGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const addStaticBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      refU = 12,
      castShadow = false,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, refU);
      tmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo, toEmpireBuildingMat(mat));
      mesh.position.set(x, y, z);
      if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
      mesh.receiveShadow = true;
      staticGroup.add(mesh);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, x, y, z, w, h, d, rx, ry, rz);
      }
      return mesh;
    };

    const addSiteBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      refU = 12,
      castShadow = false,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, refU);
      tmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
      mesh.receiveShadow = true;
      siteStaticGroup.add(mesh);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, x, y, z, w, h, d, rx, ry, rz);
      }
      return mesh;
    };

    const addCollider = (
      lx: number,
      lz: number,
      halfW: number,
      halfD: number,
      maxY: number,
      minY = -0.5
    ) => {
      colliders.push(localBoxToWorldAABB(cx, cz, 0, lx, lz, halfW, halfD, maxY, minY));
    };

    // Construction site packed gravel/dirt staging pad inside wood fence (offset cleanly proud of sidewalk y=0.14)
    addSiteBox(48.4, 0.04, 48.4, 0, 0.155, 0, mats.yardDirt, 10, false);

    // =========================================================================
    // 2. FLOORS 1–5 ART DECO VERTICAL GRANITE STRIP PODIUM (y = 0.14 .. 19.50 m, ±18.0 m)
    //    Open grand 2-story construction entrance on ALL 4 sides (N, S, E, W) and no window glass!
    // =========================================================================
    const podiumH = EMPIRE_PODIUM_TOP_Y - 0.14; // 19.36 m
    const podiumMidY = 0.14 + podiumH * 0.5;
    const portalTopY = 7.6;
    const portalHalf = 5.2;

    // Ground floor slab (Floor 1, top at y = 0.18 m, full podium interior)
    addStaticBox(35.6, 0.10, 35.6, 0, 0.13, 0, mats.sootConcrete, 10, false);
    floors.push({ minX: -17.6, maxX: 17.6, minZ: -17.6, maxZ: 17.6, y: EMPIRE_GROUND_FLOOR_Y });

    // 4 heavy corner granite piers (±16.85, 2.30 m square, outer face flush at ±18.0 m)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addStaticBox(2.30, podiumH, 2.30, sx * 16.85, podiumMidY, sz * 16.85, graniteMat, 14, true);
      }
    }

    // Vertical granite strips flanking the grand 2-story open entrances on ALL 4 sides (N, S, E, W)
    const podiumStripW = 1.45;
    const podiumStripD = 1.04;
    const podiumPortalOuterPos = [-12.1, -8.7, -5.65, 5.65, 8.7, 12.1];
    for (const side of [-1, 1]) {
      const facePos = side * 17.45;
      for (const pos of podiumPortalOuterPos) {
        addStaticBox(podiumStripW, podiumH, podiumStripD, pos, podiumMidY, facePos, graniteMat, 14, true);
        addStaticBox(podiumStripD, podiumH, podiumStripW, facePos, podiumMidY, pos, graniteMat, 14, true);
      }
    }
    // Upper vertical granite strips above all 4 open entrances (y = 7.6 .. 19.50 m)
    const upperPortalH = EMPIRE_PODIUM_TOP_Y - portalTopY;
    const upperPortalMidY = portalTopY + upperPortalH * 0.5;
    for (const side of [-1, 1]) {
      const facePos = side * 17.45;
      for (const pos of [-1.95, 1.95]) {
        addStaticBox(podiumStripW, upperPortalH, podiumStripD, pos, upperPortalMidY, facePos, graniteMat, 14, true);
        addStaticBox(podiumStripD, upperPortalH, podiumStripW, facePos, upperPortalMidY, pos, graniteMat, 14, true);
      }
      // Heavy riveted steel lintel beams spanning all 4 open entrances
      addStaticBox(portalHalf * 2 + 0.6, 0.58, 1.24, 0, portalTopY + 0.14, facePos, mats.monorailSteel, 8, true);
      addStaticBox(1.24, 0.58, portalHalf * 2 + 0.6, facePos, portalTopY + 0.14, 0, mats.monorailSteel, 8, true);
    }

    // Recessed horizontal granite spandrel tie-bands on all 4 podium sides (leaving 2.91 m tall open window slots & 4 open portals)
    const podiumSpanSpan = 31.4; // between ±15.7 inner faces of corner piers
    const podiumWingSpan = 15.7 - portalHalf; // 10.5 m beside ground portals
    const podiumWingMid = portalHalf + podiumWingSpan * 0.5;
    // Ground-floor low granite sill walls (0.86 m tall) flanking the open entrance on each of the 4 sides
    for (const side of [-1, 1]) {
      const facePos = side * 17.45;
      for (const s of [-1, 1]) {
        addStaticBox(podiumWingSpan, 0.86, 0.66, s * podiumWingMid, 0.14 + 0.43, facePos, graniteMat, 14, true);
        addStaticBox(0.66, 0.86, podiumWingSpan, facePos, 0.14 + 0.43, s * podiumWingMid, graniteMat, 14, true);
      }
    }
    // Floor-level granite spandrel bands at Floors 2, 3, 4, 5 (f = 1..4)
    for (let fl = 1; fl <= 4; fl++) {
      const sy = getEmpireFloorY(fl) + 0.24;
      for (const side of [-1, 1]) {
        const facePos = side * 17.45;
        if (sy > portalTopY + 0.4) {
          addStaticBox(podiumSpanSpan, 0.84, 0.66, 0, sy, facePos, graniteMat, 14, true);
          addStaticBox(0.66, 0.84, podiumSpanSpan, facePos, sy, 0, graniteMat, 14, true);
        } else {
          for (const s of [-1, 1]) {
            addStaticBox(podiumWingSpan, 0.84, 0.66, s * podiumWingMid, sy, facePos, graniteMat, 14, true);
            addStaticBox(0.66, 0.84, podiumWingSpan, facePos, sy, s * podiumWingMid, graniteMat, 14, true);
          }
        }
      }
    }

    // Perimeter colliders enclosing ground floor wings while leaving ALL 4 entrances (N, S, E, W) wide open!
    const podiumColWingW = 18.0 - portalHalf;
    for (const side of [-1, 1]) {
      const facePos = side * 17.45;
      for (const s of [-1, 1]) {
        addCollider(s * (portalHalf + podiumColWingW * 0.5), facePos, podiumColWingW * 0.5, 0.65, EMPIRE_PODIUM_TOP_Y, 0);
        addCollider(facePos, s * (portalHalf + podiumColWingW * 0.5), 0.65, podiumColWingW * 0.5, EMPIRE_PODIUM_TOP_Y, 0);
      }
    }

    // Podium setback parapet rim (granite cornice framing the Floor 5 setback)
    addStaticBox(36.8, 0.78, 1.12, 0, EMPIRE_PODIUM_TOP_Y + 0.25, 17.55, graniteMat, 14, true);
    addStaticBox(36.8, 0.78, 1.12, 0, EMPIRE_PODIUM_TOP_Y + 0.25, -17.55, graniteMat, 14, true);
    addStaticBox(1.12, 0.78, 34.0, 17.55, EMPIRE_PODIUM_TOP_Y + 0.25, 0, graniteMat, 14, true);
    addStaticBox(1.12, 0.78, 34.0, -17.55, EMPIRE_PODIUM_TOP_Y + 0.25, 0, graniteMat, 14, true);
    // Podium setback terrace deck slabs (strictly outside ±15 x ±13 tower shaft, casting clean overhang shadows)
    addStaticBox(34.2, 0.30, 4.2, 0, EMPIRE_PODIUM_TOP_Y - 0.15, 15.1, mats.tarPaperRoof, 8, true);
    addStaticBox(34.2, 0.30, 4.2, 0, EMPIRE_PODIUM_TOP_Y - 0.15, -15.1, mats.tarPaperRoof, 8, true);
    addStaticBox(2.2, 0.30, 26.0, 16.1, EMPIRE_PODIUM_TOP_Y - 0.15, 0, mats.tarPaperRoof, 8, true);
    addStaticBox(2.2, 0.30, 26.0, -16.1, EMPIRE_PODIUM_TOP_Y - 0.15, 0, mats.tarPaperRoof, 8, true);

    // =========================================================================
    // 3. ART DECO VERTICAL GRANITE STRIP SHAFT (NO GLASS — MOON SHADOWS CAST INSIDE!)
    //    North & West walls: 20 floors (y = 19.50 .. 75.75 m)
    //    East wall: 40 floors (y = 19.50 .. 150.75 m, stepping in at Floor 25 setback)
    //    South wall: 60 floors (y = 19.50 .. 225.75 m, stepping in at Floor 25 setback)
    // =========================================================================
    const northWestTopY = EMPIRE_EXPOSED_START_Y; // Floor 20 top = 75.75 m
    const tier1TopY = EMPIRE_TIER2_START_Y; // Floor 25 setback = 94.50 m
    const eastWallTopY = getEmpireFloorY(40); // Floor 40 = 150.75 m
    const southWallTopY = getEmpireFloorY(60); // Floor 60 = 225.75 m

    const nwShaftH = northWestTopY - EMPIRE_PODIUM_TOP_Y; // 56.25 m (Floors 6–20)
    const nwShaftMidY = EMPIRE_PODIUM_TOP_Y + nwShaftH * 0.5;
    const t1FullH = tier1TopY - EMPIRE_PODIUM_TOP_Y; // 75.00 m (Floors 6–25)
    const t1FullMidY = EMPIRE_PODIUM_TOP_Y + t1FullH * 0.5;

    // Tier 1 heavy corner granite piers (2.0 m x 2.0 m at ±14.0, ±12.0; encloses distant landmark lower anchors!)
    // NW corner rises to Floor 20; NE, SW, and SE corners rise to the Floor 25 setback supporting East (40) & South (60) walls!
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cornerH = sx < 0 && sz < 0 ? nwShaftH : t1FullH;
        addStaticBox(2.0, cornerH, 2.0, sx * 14.0, EMPIRE_PODIUM_TOP_Y + cornerH * 0.5, sz * 12.0, graniteMat, 16, true);
      }
    }

    // Tier 1 vertical granite strip piers (1.45 m wide x 0.98 m deep, open unglazed window slots between strips!)
    const shaftStripW = 1.45;
    const shaftStripD = 0.98;
    const northStripXs = [-10.0, -6.0, -2.0, 2.0, 6.0, 10.0];
    // South Tier 1 strips clear the Floor 21 cantilevered crane catwalk (x ∈ [-2.3, +2.3]) cleanly!
    const southStripXs = [-10.0, -6.4, -3.1, 3.1, 6.4, 10.0];
    const ewStripZs = [-8.0, -4.0, 0.0, 4.0, 8.0];

    // North wall (20 floors, moon-facing)
    for (const px of northStripXs) {
      addStaticBox(shaftStripW, nwShaftH, shaftStripD, px, nwShaftMidY, -12.50, graniteMat, 16, true);
    }
    // South wall Tier 1 (Floors 6–25, rises cleanly to Floor 25 setback)
    for (const px of southStripXs) {
      addStaticBox(shaftStripW, t1FullH, shaftStripD, px, t1FullMidY, 12.50, graniteMat, 16, true);
    }
    // West wall (20 floors) & East wall Tier 1 (Floors 6–25, moon-facing)
    for (const pz of ewStripZs) {
      addStaticBox(shaftStripD, nwShaftH, shaftStripW, -14.50, nwShaftMidY, pz, graniteMat, 16, true);
      addStaticBox(shaftStripD, t1FullH, shaftStripW, 14.50, t1FullMidY, pz, graniteMat, 16, true);
    }

    // Tier 1 recessed horizontal granite spandrel tie-bands (0.82 m tall x 0.62 m deep, inset 0.18 m behind vertical granite strips)
    for (let fl = 6; fl <= 25; fl++) {
      const sy = getEmpireFloorY(fl) + 0.24;
      if (fl <= 20) {
        // North & West spandrels through Floor 20
        addStaticBox(26.0, 0.82, 0.62, 0, sy, -12.50, graniteMat, 16, true);
        addStaticBox(0.62, 0.82, 22.0, -14.50, sy, 0, graniteMat, 16, true);
      }
      // East spandrels through Floor 25 setback
      addStaticBox(0.62, 0.82, 22.0, 14.50, sy, 0, graniteMat, 16, true);
      // South spandrels through Floor 25 setback (split at Floor 21 / fl=20 to keep the Floor 21 crane catwalk doorway open!)
      if (fl === 20) {
        const sWingW = 13.0 - 2.38; // 10.62 m
        for (const s of [-1, 1]) {
          addStaticBox(sWingW, 0.82, 0.62, s * (2.38 + sWingW * 0.5), sy, 12.50, graniteMat, 16, true);
        }
      } else {
        addStaticBox(26.0, 0.82, 0.62, 0, sy, 12.50, graniteMat, 16, true);
      }
    }

    // Granite setback transition cap ledges at Floor 25 (y = 94.50 m) on East & South faces
    addStaticBox(3.08, 0.62, 26.12, 13.52, tier1TopY - 0.12, 0, graniteMat, 14, true);
    addStaticBox(27.04, 0.60, 3.08, -1.54, tier1TopY - 0.13, 11.52, graniteMat, 14, true);

    // Tier 2 Raised Granite Strip Walls (x = +11.50 East -> Floor 40, z = +9.50 South -> Floor 60)
    const eastT2H = eastWallTopY - tier1TopY; // 56.25 m (Floors 26–40)
    const eastT2MidY = tier1TopY + eastT2H * 0.5;
    const southT2H = southWallTopY - tier1TopY; // 131.25 m (Floors 26–60)
    const southT2MidY = tier1TopY + southT2H * 0.5;

    // Tier 2 corner granite piers (1.64 m x 1.64 m, non-coplanar with landmark steel columns at ±12.0, ±10.0)
    // NE corner rises to Floor 40; SW & SE corners rise to Floor 60!
    addStaticBox(1.64, eastT2H, 1.64, 11.18, eastT2MidY, -9.18, graniteMat, 16, true);
    addStaticBox(1.64, southT2H, 1.64, -11.18, southT2MidY, 9.18, graniteMat, 16, true);
    addStaticBox(1.64, southT2H, 1.64, 11.18, southT2MidY, 9.18, graniteMat, 16, true);

    // East Tier 2 vertical granite strips (Floors 26–40, moon-facing!)
    const t2StripW = 1.38;
    const t2StripD = 0.96;
    const eastT2StripZs = [-6.8, -3.4, 0.0, 3.4, 6.8];
    for (const pz of eastT2StripZs) {
      addStaticBox(t2StripD, eastT2H, t2StripW, 11.50, eastT2MidY, pz, graniteMat, 16, true);
    }
    // East Tier 2 recessed horizontal granite spandrels (Floors 26–40)
    for (let fl = 26; fl <= 40; fl++) {
      const sy = getEmpireFloorY(fl) + 0.24;
      addStaticBox(0.58, 0.80, 16.72, 11.50, sy, 0, graniteMat, 16, true);
    }

    // South Tier 2 vertical granite strips (Floors 26–60!)
    const southT2StripXs = [-7.6, -3.8, 0.0, 3.8, 7.6];
    for (const px of southT2StripXs) {
      addStaticBox(t2StripW, southT2H, t2StripD, px, southT2MidY, 9.50, graniteMat, 16, true);
    }
    // South Tier 2 recessed horizontal granite spandrels (Floors 26–60)
    for (let fl = 26; fl <= 60; fl++) {
      const sy = getEmpireFloorY(fl) + 0.24;
      addStaticBox(20.72, 0.80, 0.58, 0, sy, 9.50, graniteMat, 16, true);
    }

    // Hanging wood mason's scaffolding platforms clinging to active masonry rims (North Fl 19, East Fl 39, South Fl 59)
    for (const [sy, topAnchorY, sx, sz, sw, sd] of [
      [getEmpireFloorY(19) + 0.3, northWestTopY, -4.0, -13.7, 11.0, 1.25],
      [getEmpireFloorY(39) + 0.4, eastWallTopY + 3.75, 12.65, 0.0, 1.25, 11.5],
      [getEmpireFloorY(59) + 0.4, southWallTopY + 3.75, 0.0, 10.65, 12.5, 1.25],
    ] as Array<[number, number, number, number, number, number]>) {
      addStaticBox(sw, 0.12, sd, sx, sy, sz, mats.weatheredWood, 6, true);
      const ropeH = Math.max(1.5, topAnchorY - sy);
      if (sw > sd) {
        const railSign = sz > 0 ? 1 : -1;
        addStaticBox(sw, 0.08, 0.08, sx, sy + 0.95, sz + railSign * 0.56, mats.weatheredWood, 6, false);
        addStaticBox(0.06, ropeH, 0.06, sx - sw * 0.44, sy + ropeH * 0.5, sz + railSign * 0.45, mats.rustedIron, 6, false);
        addStaticBox(0.06, ropeH, 0.06, sx + sw * 0.44, sy + ropeH * 0.5, sz + railSign * 0.45, mats.rustedIron, 6, false);
      } else {
        addStaticBox(0.08, 0.08, sd, sx + 0.56, sy + 0.95, sz, mats.weatheredWood, 6, false);
        addStaticBox(0.06, ropeH, 0.06, sx + 0.45, sy + ropeH * 0.5, sz - sd * 0.44, mats.rustedIron, 6, false);
        addStaticBox(0.06, ropeH, 0.06, sx + 0.45, sy + ropeH * 0.5, sz + sd * 0.44, mats.rustedIron, 6, false);
      }
    }

    // Colliders enclosing the walkable shaft perimeter on Floors 2–20 (y = 4.5 .. 75.75 m)
    // Keeps players safely inside the open unglazed window bays!
    addCollider(0, -12.2, 14.5, 0.45, EMPIRE_EXPOSED_START_Y, 4.4);
    addCollider(0, 12.2, 14.5, 0.45, EMPIRE_EXPOSED_START_Y, 4.4);
    addCollider(-14.2, 0, 0.45, 12.5, EMPIRE_EXPOSED_START_Y, 4.4);
    addCollider(14.2, 0, 0.45, 12.5, EMPIRE_EXPOSED_START_Y, 4.4);

    // =========================================================================
    // 4. 20 LEVELS OF WALKABLE UNFINISHED FLOORS & SLOPED TIMBER PLANKS (Floors 1..21)
    // =========================================================================
    // Interior steel structural columns rising from Ground to Floor 21 (all casting moon shadows inside!)
    const intColXs = [-13.3, -7.65, 7.65, 13.3];
    const intColZs = [-11.3, -3.25, 3.65, 11.3];
    for (const icx of intColXs) {
      for (const icz of intColZs) {
        addStaticBox(0.52, EMPIRE_EXPOSED_START_Y, 0.52, icx, EMPIRE_EXPOSED_START_Y * 0.5, icz, mats.monorailSteel, 10, true);
        addCollider(icx, icz, 0.32, 0.32, EMPIRE_EXPOSED_START_Y, 0);
      }
    }

    // Floor slabs f = 1..20 (Floor 2 through Floor 21, each leaving the central ramp atrium [-7.2..+7.2, -2.6..+3.0] open!)
    const wellMinX = -7.2;
    const wellMaxX = 7.2;
    const wellMinZ = -2.6;
    const wellMaxZ = 3.0;
    const deckMinX = -13.9;
    const deckMaxX = 13.9;
    const deckMinZ = -11.9;
    const deckMaxZ = 11.9;

    for (let f = 1; f <= EMPIRE_PLANK_LEVELS; f++) {
      const fy = getEmpireFloorY(f);
      const slabT = 0.22;
      const slabY = fy - slabT * 0.5;
      const slabMat = f === EMPIRE_PLANK_LEVELS ? mats.weatheredWood : mats.sootConcrete;
      // Every floor slab casts shadows so moonlight enters crisply through each floor's own open granite window bays!
      const castSlab = true;

      // 4 non-overlapping panels around the open central plank well
      const westW = wellMinX - deckMinX; // 6.7 m
      const eastW = deckMaxX - wellMaxX; // 6.7 m
      const wellW = wellMaxX - wellMinX; // 14.4 m
      const northD = wellMinZ - deckMinZ; // 9.3 m
      const southD = deckMaxZ - wellMaxZ; // 8.9 m

      addStaticBox(westW, slabT, deckMaxZ - deckMinZ, deckMinX + westW * 0.5, slabY, 0, slabMat, 10, castSlab);
      addStaticBox(eastW, slabT, deckMaxZ - deckMinZ, wellMaxX + eastW * 0.5, slabY, 0, slabMat, 10, castSlab);
      addStaticBox(wellW, slabT, northD, 0, slabY, deckMinZ + northD * 0.5, slabMat, 10, castSlab);
      addStaticBox(wellW, slabT, southD, 0, slabY, wellMaxZ + southD * 0.5, slabMat, 10, castSlab);

      floors.push(
        { minX: deckMinX, maxX: wellMinX, minZ: deckMinZ, maxZ: deckMaxZ, y: fy },
        { minX: wellMaxX, maxX: deckMaxX, minZ: deckMinZ, maxZ: deckMaxZ, y: fy },
        { minX: wellMinX, maxX: wellMaxX, minZ: deckMinZ, maxZ: wellMinZ, y: fy },
        { minX: wellMinX, maxX: wellMaxX, minZ: wellMaxZ, maxZ: deckMaxZ, y: fy }
      );

      // Timber safety guardrails along the North & South lips of the open central plank well
      for (const rz of [wellMinZ - 0.08, wellMaxZ + 0.08]) {
        addStaticBox(wellW, 0.10, 0.10, 0, fy + 1.02, rz, mats.weatheredWood, 6, false);
        addStaticBox(wellW, 0.08, 0.08, 0, fy + 0.52, rz, mats.weatheredWood, 6, false);
        for (let px = -7.0; px <= 7.05; px += 3.5) {
          addStaticBox(0.11, 1.08, 0.11, px, fy + 0.54, rz, mats.crateWood, 6, false);
        }
        addCollider(0, rz, wellW * 0.5, 0.14, fy + 1.25, fy + 0.05);
      }

      if (f % 2 === 1) {
        // Close entire West well edge at x = -7.2
        addStaticBox(0.10, 0.10, wellMaxZ - wellMinZ, wellMinX - 0.08, fy + 1.02, 0.2, mats.weatheredWood, 6, false);
        addStaticBox(0.10, 0.08, wellMaxZ - wellMinZ, wellMinX - 0.08, fy + 0.52, 0.2, mats.weatheredWood, 6, false);
        addCollider(wellMinX - 0.08, 0.2, 0.14, (wellMaxZ - wellMinZ) * 0.5, fy + 1.25, fy + 0.05);
      } else {
        // Close entire East well edge at x = +7.2
        addStaticBox(0.10, 0.10, wellMaxZ - wellMinZ, wellMaxX + 0.08, fy + 1.02, 0.2, mats.weatheredWood, 6, false);
        addStaticBox(0.10, 0.08, wellMaxZ - wellMinZ, wellMaxX + 0.08, fy + 0.52, 0.2, mats.weatheredWood, 6, false);
        addCollider(wellMaxX + 0.08, 0.2, 0.14, (wellMaxZ - wellMinZ) * 0.5, fy + 1.25, fy + 0.05);
        if (f === EMPIRE_PLANK_LEVELS) {
          // Top of 20th level: no further ramp going East, so close West half z ∈ [-2.6, +0.3]
          addStaticBox(0.10, 0.10, 2.9, wellMinX - 0.08, fy + 1.02, -1.15, mats.weatheredWood, 6, false);
          addCollider(wellMinX - 0.08, -1.15, 0.14, 1.45, fy + 1.25, fy + 0.05);
        }
      }

      // Dim warm caged construction work-lamp every 2nd floor so moon shadows remain dramatic inside
      if (f % 2 === 0 || f === 1) {
        const lampX = f % 2 === 1 ? 9.6 : -9.6;
        const lampY = fy + 2.85;
        addStaticBox(0.24, 0.34, 0.24, lampX, lampY, 0.2, mats.windowWarmLit, 2, false);
        addStaticBox(0.05, 0.72, 0.05, lampX, lampY + 0.50, 0.2, mats.rustedIron, 4, false);
        pushLightAnchor(lightAnchors, cx, cz, 0, lampX, lampY - 0.15, 0.2, 0xffd28a, 8.5, 18, 1.45, f * 0.7, false);
      }
    }

    // Build all 20 sloped timber plank flights (f = 0..19) connecting floorY[f] -> floorY[f+1]
    const rampSpanX = wellMaxX - wellMinX; // 14.4 m
    for (let f = 0; f < EMPIRE_PLANK_LEVELS; f++) {
      const yLow = getEmpireFloorY(f);
      const yHigh = getEmpireFloorY(f + 1);
      const dy = yHigh - yLow;
      const isEven = f % 2 === 0;
      const rampCenterZ = isEven ? -1.2 : 1.6;
      const rampMinZ = isEven ? -2.4 : 0.4;
      const rampMaxZ = isEven ? 0.0 : 2.8;
      const rampLen = Math.hypot(rampSpanX, dy);
      const slopeAngle = Math.atan2(dy, rampSpanX) * (isEven ? 1 : -1);
      const midY = (yLow + yHigh) * 0.5;

      // 3 parallel heavy timber construction planks per ramp (with slight authentic gaps)
      for (let p = -1; p <= 1; p++) {
        const pz = rampCenterZ + p * 0.76;
        const plankMat = p === 0 ? mats.crateWood : mats.weatheredWood;
        addStaticBox(rampLen + 0.18, 0.11, 0.70, 0, midY - 0.055, pz, plankMat, 6, false, 0, 0, slopeAngle);
      }
      // Single clean watertight shadow caster per plank flight so every ramp casts crisp moon shadows inside
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, midY - 0.06, rampCenterZ, rampLen + 0.14, 0.12, 2.22, 0, 0, slopeAngle);
      // Twin timber stringers underneath the planks
      for (const s of [-0.92, 0.92]) {
        addStaticBox(rampLen, 0.20, 0.14, 0, midY - 0.20, rampCenterZ + s, mats.mahoganyWood, 6, false, 0, 0, slopeAngle);
      }
      // Anti-slip wooden cross-cleats along the sloped planks (every 1.8 m)
      for (let step = 1; step <= 7; step++) {
        const t = step / 8;
        const cxStep = isEven ? wellMinX + t * rampSpanX : wellMaxX - t * rampSpanX;
        const cyStep = THREE.MathUtils.lerp(yLow, yHigh, t);
        addStaticBox(0.10, 0.04, 2.24, cxStep, cyStep + 0.015, rampCenterZ, mats.crateWood, 4, false, 0, 0, slopeAngle);
      }
      // Sloped inner timber handrail along the center gap (z = 0.05 / z = 0.35) so flights feel sturdy & safe
      const innerRailZ = isEven ? 0.04 : 0.36;
      addStaticBox(rampLen, 0.09, 0.09, 0, midY + 0.98, innerRailZ, mats.weatheredWood, 6, false, 0, 0, slopeAngle);
      addStaticBox(rampLen, 0.07, 0.07, 0, midY + 0.50, innerRailZ, mats.weatheredWood, 6, false, 0, 0, slopeAngle);
      for (let post = 0; post <= 4; post++) {
        const t = post / 4;
        const pxPost = isEven ? wellMinX + t * rampSpanX : wellMaxX - t * rampSpanX;
        const pyPost = THREE.MathUtils.lerp(yLow, yHigh, t);
        addStaticBox(0.10, 1.04, 0.10, pxPost, pyPost + 0.52, innerRailZ, mats.crateWood, 6, false);
      }
      // Thin vertical divider collider between the two parallel plank flights
      addCollider(0, 0.20, rampSpanX * 0.5, 0.16, yHigh + 0.6, yLow + 0.05);

      stairs.push({
        minX: wellMinX,
        maxX: wellMaxX,
        minZ: rampMinZ,
        maxZ: rampMaxZ,
        axis: 'x',
        dir: isEven ? 1 : -1,
        yLow,
        yHigh,
      });
    }

    // Ground Floor construction entry lantern pointing to Flight 0 start at (-7.2, -1.2)
    addStaticBox(0.24, 0.34, 0.24, -7.8, 3.2, -1.2, mats.windowWarmLit, 2, false);
    pushLightAnchor(lightAnchors, cx, cz, 0, -7.8, 3.0, -1.2, 0xffd28a, 10, 20, 1.4, 0.2, false);

    // =========================================================================
    // 5. FLOOR 21 OPEN-AIR EXPOSED GIRDER OVERLOOK & MID-LEVEL CRANE CATWALK (y = 75.75 m)
    // =========================================================================
    const f21Y = EMPIRE_EXPOSED_START_Y;
    // Perimeter timber safety railings around Floor 21 (leaving South crane catwalk opening x ∈ [-2.2, +2.2])
    addStaticBox(27.8, 0.12, 0.12, 0, f21Y + 1.06, -11.82, mats.weatheredWood, 6, false);
    addStaticBox(27.8, 0.09, 0.09, 0, f21Y + 0.54, -11.82, mats.weatheredWood, 6, false);
    addCollider(0, -11.85, 14.0, 0.22, f21Y + 2.4, f21Y);

    for (const sx of [-1, 1]) {
      addStaticBox(0.12, 0.12, 23.6, sx * 13.82, f21Y + 1.06, 0, mats.weatheredWood, 6, false);
      addStaticBox(0.09, 0.09, 23.6, sx * 13.82, f21Y + 0.54, 0, mats.weatheredWood, 6, false);
      addCollider(sx * 13.85, 0, 0.22, 12.0, f21Y + 2.4, f21Y);

      // South railing wings flanking the crane catwalk entrance (x ∈ [-13.9, -2.3] and [+2.3, +13.9])
      const sRailW = 13.9 - CRANE_PLAT_HALF_X;
      const sRailX = sx * (CRANE_PLAT_HALF_X + sRailW * 0.5);
      addStaticBox(sRailW, 0.12, 0.12, sRailX, f21Y + 1.06, 11.82, mats.weatheredWood, 6, false);
      addStaticBox(sRailW, 0.09, 0.09, sRailX, f21Y + 0.54, 11.82, mats.weatheredWood, 6, false);
      addCollider(sRailX, 11.85, sRailW * 0.5, 0.22, f21Y + 2.4, f21Y);
    }

    // Cantilevered Floor 21 crane boarding catwalk (x ∈ [-2.3, +2.3], z ∈ [11.9, 19.4])
    const cat21MinZ = 11.9;
    const cat21MaxZ = CRANE_PLAT_CZ - CRANE_PLAT_HALF_Z; // 19.4
    const cat21Len = cat21MaxZ - cat21MinZ;
    const cat21MidZ = (cat21MinZ + cat21MaxZ) * 0.5;
    addStaticBox(CRANE_PLAT_HALF_X * 2, 0.22, cat21Len, 0, f21Y - 0.11, cat21MidZ, mats.weatheredWood, 6, true);
    floors.push({ minX: -CRANE_PLAT_HALF_X, maxX: CRANE_PLAT_HALF_X, minZ: cat21MinZ, maxZ: cat21MaxZ, y: f21Y });
    for (const sx of [-1, 1]) {
      // Steel cantilever support girders & angled knee-braces
      addStaticBox(0.28, 0.34, cat21Len + 1.4, sx * 1.95, f21Y - 0.36, cat21MidZ - 0.5, mats.monorailSteel, 8, false);
      addStaticBox(0.22, 0.22, 9.2, sx * 1.95, f21Y - 3.3, 15.6, mats.monorailSteel, 8, false, -0.66, 0, 0);
      // Catwalk side guardrails
      addStaticBox(0.12, 0.12, cat21Len, sx * (CRANE_PLAT_HALF_X - 0.08), f21Y + 1.06, cat21MidZ, mats.weatheredWood, 6, false);
      addStaticBox(0.09, 0.09, cat21Len, sx * (CRANE_PLAT_HALF_X - 0.08), f21Y + 0.54, cat21MidZ, mats.weatheredWood, 6, false);
      addCollider(sx * (CRANE_PLAT_HALF_X - 0.08), cat21MidZ, 0.16, cat21Len * 0.5, f21Y + 2.4, f21Y);
    }

    // =========================================================================
    // 6. DETAILED EXPOSED STEEL GIRDER SKELETON (Floors 21–80: y = 75.75 .. 300.75 m)
    //    Merged into minimal draw calls; skips persistent landmark columns/rings!
    // =========================================================================
    const girderGroup = new THREE.Group();
    const girderGeos: THREE.BufferGeometry[] = [];
    const addGirderBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      castShadow = false,
      rx = 0,
      rz = 0
    ) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rx !== 0) g.rotateX(rx);
      if (rz !== 0) g.rotateZ(rz);
      g.translate(x, y, z);
      girderGeos.push(g);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, x, y, z, w, h, d, rx, 0, rz);
      }
    };

    // Register static shadow casters for the persistent landmark's corner & edge columns (so moon shadows match 1:1!)
    const tier1H = EMPIRE_TIER2_START_Y - EMPIRE_EXPOSED_START_Y;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, sx * 15.0, EMPIRE_EXPOSED_START_Y + tier1H * 0.5, sz * 13.0, 0.84, tier1H, 0.84);
      }
    }
    const tier2H = EMPIRE_TIER3_START_Y - EMPIRE_TIER2_START_Y;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, sx * 12.0, EMPIRE_TIER2_START_Y + tier2H * 0.5, sz * 10.0, 0.82, tier2H, 0.82);
      }
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sx * 12.0, EMPIRE_TIER2_START_Y + tier2H * 0.5, 0, 0.62, tier2H, 0.62);
    }
    for (const sz of [-1, 1]) {
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, EMPIRE_TIER2_START_Y + tier2H * 0.5, sz * 10.0, 0.62, tier2H, 0.62);
    }
    const tier2BaseY = EMPIRE_TIER2_START_Y - 0.30;
    for (const sz of [-10.0, 10.0]) {
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, tier2BaseY, sz, 29.44, 0.64, 0.62);
    }
    for (const sx of [-12.0, 12.0]) {
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, tier2BaseY, 0, 0.58, 0.58, 25.44);
    }
    const tier3H = EMPIRE_SUMMIT_Y - EMPIRE_TIER3_START_Y;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, sx * 9.0, EMPIRE_TIER3_START_Y + tier3H * 0.5, sz * 7.0, 0.76, tier3H, 0.76);
      }
    }
    const tier3BaseY = EMPIRE_TIER3_START_Y - 0.29;
    for (const sz of [-7.0, 7.0]) {
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, tier3BaseY, sz, 23.50, 0.62, 0.60);
    }
    for (const sx of [-9.0, 9.0]) {
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, tier3BaseY, 0, 0.56, 0.58, 19.50);
    }

    // Tier 1 intermediate columns (Floors 21–25: ±15 x ±13)
    const tier1MidY = EMPIRE_EXPOSED_START_Y + tier1H * 0.5;
    for (const px of [-7.5, 0, 7.5]) {
      for (const sz of [-13.0, 13.0]) {
        addGirderBox(0.46, tier1H, 0.46, px, tier1MidY, sz, false);
      }
    }
    for (const pz of [-6.5, 0, 6.5]) {
      for (const sx of [-15.0, 15.0]) {
        addGirderBox(0.46, tier1H, 0.46, sx, tier1MidY, pz, false);
      }
    }

    // Tier 2 intermediate columns (Floors 26–65: ±12 x ±10; corners and 0-midpoints are in landmark)
    const tier2MidY = EMPIRE_TIER2_START_Y + tier2H * 0.5;
    for (const px of [-6.0, 6.0]) {
      for (const sz of [-10.0, 10.0]) {
        addGirderBox(0.46, tier2H, 0.46, px, tier2MidY, sz, false);
      }
    }
    for (const pz of [-5.0, 5.0]) {
      for (const sx of [-12.0, 12.0]) {
        addGirderBox(0.46, tier2H, 0.46, sx, tier2MidY, pz, false);
      }
    }

    // Tier 3 intermediate columns (Floors 66–80: ±9 x ±7)
    const tier3MidY = EMPIRE_TIER3_START_Y + tier3H * 0.5;
    for (const px of [-4.5, 0, 4.5]) {
      for (const sz of [-7.0, 7.0]) {
        addGirderBox(0.42, tier3H, 0.42, px, tier3MidY, sz, false);
      }
    }
    for (const sx of [-9.0, 9.0]) {
      addGirderBox(0.42, tier3H, 0.42, sx, tier3MidY, 0, false);
    }

    // Interior elevator-core vertical steel skeleton rising straight through the open center (Floors 21–80)
    const coreH = EMPIRE_SUMMIT_Y - EMPIRE_EXPOSED_START_Y;
    const coreMidY = EMPIRE_EXPOSED_START_Y + coreH * 0.5;
    for (const sx of [-4.2, 4.2]) {
      for (const sz of [-3.2, 3.2]) {
        addGirderBox(0.48, coreH, 0.48, sx, coreMidY, sz, false);
      }
    }

    // Per-floor horizontal perimeter spandrel girders, interior floor cross-beams & periodic wind X-braces (Floors 21–80)
    for (let fl = 21; fl <= EMPIRE_TOTAL_FLOORS; fl++) {
      const fy = getEmpireFloorY(fl) - 0.24;
      const halfX = fl <= 25 ? 15.0 : fl <= 65 ? 12.0 : 9.0;
      const halfZ = fl <= 25 ? 13.0 : fl <= 65 ? 10.0 : 7.0;
      const isLandmarkRing = LANDMARK_RING_LEVELS.has(fl);
      // Cast shadows on milestone floors + Floor 21–24 (near climb) + Floor 76–80 (near summit)
      const castRingShadow = isLandmarkRing || fl <= 23 || fl >= 77 || fl % 4 === 0;

      if (!isLandmarkRing) {
        const spanX = halfX * 2 - 0.90;
        const spanZ = halfZ * 2 - 0.90;
        addGirderBox(spanX, 0.44, 0.36, 0, fy, -halfZ, castRingShadow);
        addGirderBox(spanX, 0.44, 0.36, 0, fy, halfZ, castRingShadow);
        addGirderBox(0.36, 0.44, spanZ, -halfX, fy, 0, castRingShadow);
        addGirderBox(0.36, 0.44, spanZ, halfX, fy, 0, castRingShadow);
      } else if (castRingShadow) {
        // Still push static shadow casters for landmark rings so stencil shadows include them!
        const spanX = halfX * 2 - 0.90;
        const spanZ = halfZ * 2 - 0.90;
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, fy, -halfZ, spanX, 0.56, 0.52);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, fy, halfZ, spanX, 0.56, 0.52);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, -halfX, fy, 0, 0.52, 0.56, spanZ);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, halfX, fy, 0, 0.52, 0.56, spanZ);
      }

      // Interior cross-beams tying outer skeleton to the core every 3 floors (and on Floor 80)
      if (fl % 3 === 0 || fl === 21 || fl === 25 || fl === 65 || fl === 80) {
        addGirderBox(halfX * 2 - 0.9, 0.34, 0.28, 0, fy, -3.2, false);
        addGirderBox(halfX * 2 - 0.9, 0.34, 0.28, 0, fy, 3.2, false);
        addGirderBox(0.28, 0.34, halfZ * 2 - 0.9, -4.2, fy, 0, false);
        addGirderBox(0.28, 0.34, halfZ * 2 - 0.9, 4.2, fy, 0, false);
      }

      // Iconic diagonal steel wind-bracing X-struts every 10 floors on East/West/North/South bays
      if (fl % 10 === 0 && fl <= 70) {
        const bayH = EMPIRE_FLOOR_STEP * 2.0;
        const bayW = fl <= 25 ? 7.5 : fl <= 65 ? 6.0 : 4.5;
        const diagLen = Math.hypot(bayW, bayH);
        const diagAng = Math.atan2(bayH, bayW);
        const braceMidY = fy + bayH * 0.5;
        for (const sz of [-halfZ, halfZ]) {
          addGirderBox(diagLen, 0.22, 0.22, 0, braceMidY, sz, false, 0, diagAng);
          addGirderBox(diagLen, 0.22, 0.22, 0, braceMidY, sz, false, 0, -diagAng);
        }
      }
    }

    const mergedGirders = mergeGeometries(girderGeos, false);
    for (let i = 0; i < girderGeos.length; i++) girderGeos[i].dispose();
    if (mergedGirders) {
      const girderMesh = new THREE.Mesh(mergedGirders, toEmpireBuildingMat(mats.monorailSteel));
      girderMesh.receiveShadow = true;
      girderGroup.add(girderMesh);
      surfaceGroup.add(girderGroup);
    }

    // =========================================================================
    // 7. FLOOR 80 SUMMIT DECK, CANTILEVERED BRIDGE & STIFF-LEG DERRICK CRANE (y = 300.75 m)
    // =========================================================================
    const topY = EMPIRE_SUMMIT_Y; // 300.75 m
    // Heavy timber-planked Floor 80 work deck (18 m x 14 m)
    addStaticBox(18.0, 0.24, 14.0, 0, topY - 0.12, 0, mats.weatheredWood, 8, true);
    floors.push({ minX: -9.0, maxX: 9.0, minZ: -7.0, maxZ: 7.0, y: topY });

    // Overhead unfinished steel roof columns (rising 3.8 m above Floor 80 corners, awaiting Floor 81+!)
    for (const sx of [-9.0, 0, 9.0]) {
      for (const sz of [-7.0, 7.0]) {
        addStaticBox(0.56, 3.9, 0.56, sx, topY + 1.95, sz, mats.monorailSteel, 8, true);
      }
    }
    // Summit perimeter safety guardrails (North, West, East, and South flanking the unloading bridge)
    addStaticBox(17.8, 0.12, 0.12, 0, topY + 1.08, -6.92, mats.weatheredWood, 6, false);
    addStaticBox(17.8, 0.09, 0.09, 0, topY + 0.54, -6.92, mats.weatheredWood, 6, false);
    addCollider(0, -6.95, 9.1, 0.22, topY + 2.4, topY);
    for (const sx of [-1, 1]) {
      addStaticBox(0.12, 0.12, 13.8, sx * 8.92, topY + 1.08, 0, mats.weatheredWood, 6, false);
      addStaticBox(0.09, 0.09, 13.8, sx * 8.92, topY + 0.54, 0, mats.weatheredWood, 6, false);
      addCollider(sx * 8.95, 0, 0.22, 7.1, topY + 2.4, topY);

      const sWingW = 9.0 - CRANE_PLAT_HALF_X;
      const sWingX = sx * (CRANE_PLAT_HALF_X + sWingW * 0.5);
      addStaticBox(sWingW, 0.12, 0.12, sWingX, topY + 1.08, 6.92, mats.weatheredWood, 6, false);
      addStaticBox(sWingW, 0.09, 0.09, sWingX, topY + 0.54, 6.92, mats.weatheredWood, 6, false);
      addCollider(sWingX, 6.95, sWingW * 0.5, 0.22, topY + 2.4, topY);
    }

    // Cantilevered Floor 80 crane unloading bridge (x ∈ [-2.3, +2.3], z ∈ [7.0, 19.4])
    const br80MinZ = 7.0;
    const br80MaxZ = CRANE_PLAT_CZ - CRANE_PLAT_HALF_Z; // 19.4
    const br80Len = br80MaxZ - br80MinZ; // 12.4 m
    const br80MidZ = (br80MinZ + br80MaxZ) * 0.5;
    addStaticBox(CRANE_PLAT_HALF_X * 2, 0.24, br80Len, 0, topY - 0.12, br80MidZ, mats.weatheredWood, 6, true);
    floors.push({ minX: -CRANE_PLAT_HALF_X, maxX: CRANE_PLAT_HALF_X, minZ: br80MinZ, maxZ: br80MaxZ, y: topY });
    for (const sx of [-1, 1]) {
      // Twin cantilevered steel I-beams + angled knee-brace struts anchored to Floor 77
      addStaticBox(0.32, 0.42, br80Len + 2.2, sx * 2.02, topY - 0.42, br80MidZ - 0.8, mats.monorailSteel, 8, true);
      addStaticBox(0.28, 0.28, 14.5, sx * 2.02, topY - 4.8, 12.4, mats.monorailSteel, 8, false, -0.66, 0, 0);
      // Bridge side timber & steel safety railings
      addStaticBox(0.12, 0.12, br80Len, sx * (CRANE_PLAT_HALF_X - 0.08), topY + 1.08, br80MidZ, mats.weatheredWood, 6, false);
      addStaticBox(0.09, 0.09, br80Len, sx * (CRANE_PLAT_HALF_X - 0.08), topY + 0.54, br80MidZ, mats.weatheredWood, 6, false);
      for (let pz = br80MinZ + 0.4; pz <= br80MaxZ - 0.2; pz += 2.4) {
        addStaticBox(0.12, 1.12, 0.12, sx * (CRANE_PLAT_HALF_X - 0.08), topY + 0.56, pz, mats.crateWood, 6, false);
      }
      addCollider(sx * (CRANE_PLAT_HALF_X - 0.08), br80MidZ, 0.16, br80Len * 0.5, topY + 2.4, topY);
    }

    // Stiff-Leg Derrick Crane machinery on Floor 80 (mast & main boom live in landmark; here we add winch, backstays, sheave, beacon!)
    // Winch engine house & counterweight off to the west-rear of the mast (clear of the unloading bridge!)
    addStaticBox(3.4, 2.2, 2.8, -5.2, topY + 1.1, 2.2, mats.rustedIron, 8, true);
    addCollider(-5.2, 2.2, 1.8, 1.5, topY + 2.6, topY);
    addStaticBox(1.8, 1.4, 2.4, 5.4, topY + 0.7, -2.6, mats.monorailSteel, 6, true); // stacked girder spares on summit
    addCollider(5.4, -2.6, 1.0, 1.3, topY + 1.8, topY);

    // Derrick mast base pedestal + angled stiff-leg steel backstays + shadow casters matching landmark mast/boom
    addStaticBox(1.4, 0.8, 1.4, 0, topY + 0.4, 5.5, mats.rustedIron, 6, true);
    addCollider(0, 5.5, 0.85, 0.85, topY + 3.0, topY);
    pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, topY + 9.4, 5.5, 0.66, 18.8, 0.66);
    const boomDy = 18.2;
    const boomDz = 16.0;
    const boomLen = Math.hypot(boomDy, boomDz);
    const boomPitch = -Math.atan2(boomDy, boomDz);
    pushStaticBoxCaster(
      staticCasters,
      cx,
      cz,
      0,
      0,
      topY + 2.15 + boomDy * 0.5,
      5.5 + boomDz * 0.5,
      0.58,
      0.58,
      boomLen,
      boomPitch,
      0,
      0
    );
    // Two angled stiff-leg backstays from mast head (0, topY+18.4, 5.5) down to deck anchors (±6.8, topY, -5.2)
    for (const sx of [-1, 1]) {
      const stayDx = sx * 6.8;
      const stayDy = -18.2;
      const stayDz = -10.7;
      const stayLen = Math.hypot(stayDx, stayDy, stayDz);
      const stayGeo = new THREE.BoxGeometry(0.32, 0.32, stayLen);
      tmpGeos.push(stayGeo);
      const stayMesh = new THREE.Mesh(stayGeo, toEmpireBuildingMat(mats.monorailSteel));
      stayMesh.position.set(stayDx * 0.5, topY + 18.4 + stayDy * 0.5, 5.5 + stayDz * 0.5);
      stayMesh.lookAt(stayDx, topY + 0.2, -5.2);
      staticGroup.add(stayMesh);
    }
    // Overhead pulley sheave housing at boom tip (0, CRANE_CABLE_TOP_Y, CRANE_PLAT_CZ)
    addStaticBox(1.1, 1.0, 1.3, 0, CRANE_CABLE_TOP_Y + 0.25, CRANE_PLAT_CZ, mats.rustedIron, 6, true);

    // Rotating winch drum inside the derrick base
    const winchDrumGeo = regGeo(new THREE.CylinderGeometry(0.55, 0.55, 1.35, 12));
    winchDrumGeo.rotateZ(Math.PI * 0.5);
    const craneWinchDrum = new THREE.Mesh(winchDrumGeo, toEmpireBuildingMat(mats.agedBrass));
    craneWinchDrum.position.set(-2.9, topY + 1.05, 2.2);
    surfaceGroup.add(craneWinchDrum);

    // Pulsing red aviation warning beacon atop the derrick mast (y = 320.0 m)
    const beaconMat = regMat(
      new THREE.MeshStandardMaterial({
        color: 0xff3b2b,
        emissive: new THREE.Color(0xff2a1a),
        emissiveIntensity: 1.8,
        roughness: 0.35,
        metalness: 0.1,
        fog: false,
      })
    );
    const beaconGeo = regGeo(new THREE.SphereGeometry(0.36, 10, 8));
    const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
    beaconMesh.position.set(0, topY + 19.3, 5.5);
    surfaceGroup.add(beaconMesh);

    // Warm summit construction flood-lamps illuminating the Floor 80 deck
    for (const [lx, lz] of [
      [-6.5, -4.5],
      [6.5, 4.5],
    ] as Array<[number, number]>) {
      addStaticBox(0.14, 3.2, 0.14, lx, topY + 1.6, lz, mats.rustedIron, 6, false);
      addStaticBox(0.36, 0.32, 0.36, lx, topY + 3.25, lz, mats.windowWarmLit, 2, false);
      pushLightAnchor(lightAnchors, cx, cz, 0, lx, topY + 3.1, lz, 0xffd796, 18, 28, 1.25, lx, false);
    }

    // =========================================================================
    // 8. INTERACTIVE CRANE LIFTING PLATFORM & DYNAMIC HOIST CABLES
    // =========================================================================
    const cranePlatformGroup = new THREE.Group();
    cranePlatformGroup.position.set(CRANE_PLAT_CX, CRANE_BOTTOM_Y, CRANE_PLAT_CZ);
    surfaceGroup.add(cranePlatformGroup);

    const platStatic = new THREE.Group();
    const platTmpGeos: THREE.BufferGeometry[] = [];
    const addPlatBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      refU = 6
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, refU);
      platTmpGeos.push(g);
      const m = new THREE.Mesh(g, toEmpireBuildingMat(mat));
      m.position.set(x, y, z);
      m.receiveShadow = true;
      platStatic.add(m);
    };

    const pw = CRANE_PLAT_HALF_X * 2; // 4.6 m
    const pd = CRANE_PLAT_HALF_Z * 2; // 4.2 m
    // Heavy riveted steel undercarriage frame + rough timber plank deck (deck top at local y = 0.16)
    addPlatBox(pw + 0.12, 0.14, pd + 0.12, 0, 0.04, 0, mats.monorailSteel, 6);
    addPlatBox(pw - 0.10, 0.10, pd - 0.10, 0, 0.11, 0, mats.weatheredWood, 6);
    // Safety yellow bumper strips on North & South platform edges
    addPlatBox(pw - 0.24, 0.10, 0.10, 0, 0.10, CRANE_PLAT_HALF_Z + 0.04, mats.subwaySafetyYellow, 4);
    addPlatBox(pw - 0.24, 0.10, 0.10, 0, 0.10, -CRANE_PLAT_HALF_Z - 0.04, mats.subwaySafetyYellow, 4);
    // 4 corner steel uprights + overhead lifting spreader beam & hook block
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addPlatBox(0.16, 3.24, 0.16, sx * (CRANE_PLAT_HALF_X - 0.12), 1.74, sz * (CRANE_PLAT_HALF_Z - 0.12), mats.monorailSteel, 6);
      }
      // Permanent West & East guardrails + toe-boards
      addPlatBox(0.10, 0.12, pd - 0.24, sx * (CRANE_PLAT_HALF_X - 0.10), 1.12, 0, mats.weatheredWood, 6);
      addPlatBox(0.08, 0.09, pd - 0.24, sx * (CRANE_PLAT_HALF_X - 0.10), 0.62, 0, mats.weatheredWood, 6);
      addPlatBox(0.08, 0.18, pd - 0.24, sx * (CRANE_PLAT_HALF_X - 0.10), 0.24, 0, mats.subwaySafetyYellow, 4);
      // Overhead diagonal sling braces from uprights to central spreader beam
      addPlatBox(0.10, 0.10, pd - 0.24, sx * (CRANE_PLAT_HALF_X - 0.12), 3.30, 0, mats.monorailSteel, 6);
    }
    // Overhead heavy riveted spreader beam & twin pulley blocks
    addPlatBox(pw, 0.28, 0.34, 0, 3.36, 0, mats.monorailSteel, 6);
    addPlatBox(0.42, 0.44, 0.42, -1.15, 3.58, 0, mats.rustedIron, 4);
    addPlatBox(0.42, 0.44, 0.42, 1.15, 3.58, 0, mats.rustedIron, 4);
    // Overhead caged warm work lantern lighting the crane platform
    addPlatBox(0.26, 0.32, 0.26, 0, 3.06, 0, mats.windowWarmLit, 2);

    const bakedPlat = bakeGroupToParts(platStatic, regGeo);
    for (let i = 0; i < platTmpGeos.length; i++) platTmpGeos[i].dispose();
    for (let i = 0; i < bakedPlat.length; i++) {
      const m = new THREE.Mesh(bakedPlat[i].geo, bakedPlat[i].mat);
      m.receiveShadow = true;
      cranePlatformGroup.add(m);
    }

    // Animated North & South safety gate bars (raise up when docked, lower to waist height while moving!)
    const gateBarGeo = regGeo(new THREE.BoxGeometry(pw - 0.34, 0.14, 0.10));
    const gateBarMat = toEmpireBuildingMat(mats.subwaySafetyYellow);
    const craneNorthGateMesh = new THREE.Mesh(gateBarGeo, gateBarMat);
    craneNorthGateMesh.position.set(0, 2.55, -(CRANE_PLAT_HALF_Z - 0.10));
    cranePlatformGroup.add(craneNorthGateMesh);

    const craneSouthGateMesh = new THREE.Mesh(gateBarGeo, gateBarMat);
    craneSouthGateMesh.position.set(0, 2.55, CRANE_PLAT_HALF_Z - 0.10);
    cranePlatformGroup.add(craneSouthGateMesh);

    // Dynamic vertical steel hoist cables connecting platform spreader beam to Floor 80 derrick boom tip
    const cableGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.055, 1.0, 6));
    const cableMat = toEmpireBuildingMat(mats.rustedIron);
    const craneCableLeftMesh = new THREE.Mesh(cableGeo, cableMat);
    const craneCableRightMesh = new THREE.Mesh(cableGeo, cableMat);
    const initCableBot = CRANE_BOTTOM_Y + 3.65;
    const initCableH = Math.max(0.2, CRANE_CABLE_TOP_Y - initCableBot);
    craneCableLeftMesh.scale.set(1, initCableH, 1);
    craneCableLeftMesh.position.set(CRANE_PLAT_CX - 1.15, initCableBot + initCableH * 0.5, CRANE_PLAT_CZ);
    craneCableRightMesh.scale.set(1, initCableH, 1);
    craneCableRightMesh.position.set(CRANE_PLAT_CX + 1.15, initCableBot + initCableH * 0.5, CRANE_PLAT_CZ);
    surfaceGroup.add(craneCableLeftMesh, craneCableRightMesh);

    // Dynamic colliders for crane platform guardrails & gates (updated every frame in updateEmpireCrane)
    const craneWestRailCollider = localBoxToWorldAABB(
      cx,
      cz,
      0,
      CRANE_PLAT_CX - (CRANE_PLAT_HALF_X - 0.08),
      CRANE_PLAT_CZ,
      0.16,
      CRANE_PLAT_HALF_Z,
      CRANE_BOTTOM_Y + 2.2,
      CRANE_BOTTOM_Y + 0.1
    );
    const craneEastRailCollider = localBoxToWorldAABB(
      cx,
      cz,
      0,
      CRANE_PLAT_CX + (CRANE_PLAT_HALF_X - 0.08),
      CRANE_PLAT_CZ,
      0.16,
      CRANE_PLAT_HALF_Z,
      CRANE_BOTTOM_Y + 2.2,
      CRANE_BOTTOM_Y + 0.1
    );
    const craneNorthGateCollider = localBoxToWorldAABB(
      cx,
      cz,
      0,
      CRANE_PLAT_CX,
      CRANE_PLAT_CZ - (CRANE_PLAT_HALF_Z - 0.08),
      CRANE_PLAT_HALF_X,
      0.16,
      -10,
      CRANE_BOTTOM_Y + 0.1
    );
    const craneSouthGateCollider = localBoxToWorldAABB(
      cx,
      cz,
      0,
      CRANE_PLAT_CX,
      CRANE_PLAT_CZ + (CRANE_PLAT_HALF_Z - 0.08),
      CRANE_PLAT_HALF_X,
      0.16,
      -10,
      CRANE_BOTTOM_Y + 0.1
    );
    const craneMidBridgeGateCollider = localBoxToWorldAABB(
      cx,
      cz,
      0,
      CRANE_PLAT_CX,
      CRANE_PLAT_CZ - CRANE_PLAT_HALF_Z,
      CRANE_PLAT_HALF_X,
      0.16,
      EMPIRE_EXPOSED_START_Y + 2.4,
      EMPIRE_EXPOSED_START_Y
    );
    const craneTopBridgeGateCollider = localBoxToWorldAABB(
      cx,
      cz,
      0,
      CRANE_PLAT_CX,
      CRANE_PLAT_CZ - CRANE_PLAT_HALF_Z,
      CRANE_PLAT_HALF_X,
      0.16,
      EMPIRE_SUMMIT_Y + 2.4,
      EMPIRE_SUMMIT_Y
    );
    colliders.push(
      craneWestRailCollider,
      craneEastRailCollider,
      craneNorthGateCollider,
      craneSouthGateCollider,
      craneMidBridgeGateCollider,
      craneTopBridgeGateCollider
    );

    // Moving light anchor for crane platform lantern
    const craneLightAnchor: LightAnchor = {
      worldPos: new THREE.Vector3(cx + CRANE_PLAT_CX, CRANE_BOTTOM_Y + 2.95, cz + CRANE_PLAT_CZ),
      color: 0xffd58f,
      baseIntensity: 14,
      distance: 20,
      decay: 1.35,
      phase: 1.1,
      isUnderground: false,
    };
    lightAnchors.push(craneLightAnchor);

    // =========================================================================
    // 9. WOOD CONSTRUCTION FENCE & SITE SIGNAGE (x = ±24.4 m, z = ±24.4 m, h = 2.35 m)
    // =========================================================================
    const fenceR = 24.4;
    const fenceH = 2.35;
    const addFenceRun = (
      x0: number,
      z0: number,
      x1: number,
      z1: number
    ) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.2) return;
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
      const w = alongX ? len : 0.14;
      const d = alongX ? 0.14 : len;

      // Two-band rough horizontal wooden hoarding planks + top timber cap rail
      addSiteBox(w, fenceH * 0.52, d, mx, 0.14 + fenceH * 0.26, mz, mats.weatheredWood, 6, true);
      addSiteBox(w, fenceH * 0.44, d, mx, 0.14 + fenceH * 0.74, mz, mats.crateWood, 6, false);
      addSiteBox(alongX ? len + 0.1 : 0.22, 0.12, alongX ? 0.22 : len + 0.1, mx, 0.14 + fenceH + 0.04, mz, mats.weatheredWood, 6, false);

      // Vertical timber posts every ~3.4 m + interior timber kick-braces
      const steps = Math.max(1, Math.round(len / 3.4));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const px = THREE.MathUtils.lerp(x0, x1, t);
        const pz = THREE.MathUtils.lerp(z0, z1, t);
        addSiteBox(0.20, fenceH + 0.18, 0.20, px, 0.14 + (fenceH + 0.18) * 0.5, pz, mats.mahoganyWood, 6, false);
      }

      addCollider(mx, mz, (alongX ? len : 0.26) * 0.5, (alongX ? 0.26 : len) * 0.5, 0.14 + fenceH + 0.2, 0);
    };

    // North fence with wide open North Gate (x ∈ [-5.2, +5.2])
    addFenceRun(-fenceR, -fenceR, -5.2, -fenceR);
    addFenceRun(5.2, -fenceR, fenceR, -fenceR);
    // South fence with wide open Main Gate (x ∈ [-5.2, +5.2])
    addFenceRun(-fenceR, fenceR, -5.2, fenceR);
    addFenceRun(5.2, fenceR, fenceR, fenceR);
    // East fence with wide open Delivery Gate (z ∈ [-5.2, +5.2])
    addFenceRun(fenceR, -fenceR, fenceR, -5.2);
    addFenceRun(fenceR, 5.2, fenceR, fenceR);
    // West fence with wide open West Gate (z ∈ [-5.2, +5.2])
    addFenceRun(-fenceR, -fenceR, -fenceR, -5.2);
    addFenceRun(-fenceR, 5.2, -fenceR, fenceR);

    // Open double-swing wooden gate leaves on all 4 sides (swung inward clear of entryways!)
    for (const sx of [-1, 1]) {
      // North Gate leaves swung inward along +Z
      addSiteBox(0.14, fenceH, 3.6, sx * 5.28, 0.14 + fenceH * 0.5, -fenceR + 1.85, mats.crateWood, 6, true, 0, -sx * 0.12, 0);
      addCollider(sx * 5.35, -fenceR + 1.85, 0.24, 1.85, 0.14 + fenceH, 0);
      // South Main Gate leaves swung inward along -Z
      addSiteBox(0.14, fenceH, 3.6, sx * 5.28, 0.14 + fenceH * 0.5, fenceR - 1.85, mats.crateWood, 6, true, 0, sx * 0.12, 0);
      addCollider(sx * 5.35, fenceR - 1.85, 0.24, 1.85, 0.14 + fenceH, 0);
      // East Delivery Gate leaves swung inward along -X
      addSiteBox(3.4, fenceH, 0.14, fenceR - 1.75, 0.14 + fenceH * 0.5, sx * 5.28, mats.crateWood, 6, true, 0, sx * 0.12, 0);
      addCollider(fenceR - 1.75, sx * 5.35, 1.75, 0.24, 0.14 + fenceH, 0);
      // West Gate leaves swung inward along +X
      addSiteBox(3.4, fenceH, 0.14, -fenceR + 1.75, 0.14 + fenceH * 0.5, sx * 5.28, mats.crateWood, 6, true, 0, -sx * 0.12, 0);
      addCollider(-fenceR + 1.75, sx * 5.35, 1.75, 0.24, 0.14 + fenceH, 0);
    }

    // Painted 1930s Metropolis Empire State construction signage mounted proudly outside the wood fence
    const signGeo = regGeo(new THREE.PlaneGeometry(5.6, 2.8));
    const placeSign = (
      mat: THREE.MeshStandardMaterial,
      lx: number,
      ly: number,
      lz: number,
      rotY: number
    ) => {
      const m = new THREE.Mesh(signGeo, mat);
      m.position.set(lx, ly, lz);
      m.rotation.y = rotY;
      siteGroundGroup.add(m);
    };
    placeSign(mainSign.mat, -10.4, 1.75, fenceR + 0.14, 0);
    placeSign(gateSign.mat, 10.4, 1.75, fenceR + 0.14, 0);
    placeSign(mainSign.mat, fenceR + 0.14, 1.75, -10.2, Math.PI * 0.5);
    placeSign(gateSign.mat, -fenceR - 0.14, 1.75, 10.2, -Math.PI * 0.5);
    placeSign(mainSign.mat, 10.4, 1.75, -fenceR - 0.14, Math.PI);

    // =========================================================================
    // 10. CONSTRUCTION YARD PROPS: EXTRA STEEL BEAM STACKS, LUMBER PILES, SITE SHACK & BLUEPRINT
    // =========================================================================
    // Site foreman timber shack in the SE yard corner (x ∈ [18.8..23.2], z ∈ [15.0..21.2])
    addSiteBox(4.2, 2.9, 5.8, 21.0, 0.14 + 1.45, 18.2, mats.weatheredWood, 6, true);
    addSiteBox(4.6, 0.18, 6.2, 21.0, 0.14 + 2.96, 18.2, mats.tarPaperRoof, 6, false);
    addSiteBox(0.06, 0.95, 1.8, 18.86, 0.14 + 1.75, 18.2, mats.windowWarmLit, 2, false);
    addCollider(21.0, 18.2, 2.2, 3.0, 3.3, 0);
    pushLightAnchor(lightAnchors, cx, cz, 0, 18.4, 2.4, 18.2, 0xffd28a, 12, 18, 1.35, 0.5, false);

    // Extra structural steel I-beam staging piles inside SW & NE construction yard corners
    const addSteelBeamPile = (px: number, pz: number, alongX: boolean) => {
      const len = 9.4;
      for (const off of [-3.2, 0, 3.2]) {
        addSiteBox(
          alongX ? 0.24 : 2.3,
          0.18,
          alongX ? 2.3 : 0.24,
          alongX ? px + off : px,
          0.24,
          alongX ? pz : pz + off,
          mats.crateWood,
          4,
          false
        );
      }
      for (let row = 0; row < 2; row++) {
        const count = row === 0 ? 3 : 2;
        for (let b = 0; b < count; b++) {
          const lat = (b - (count - 1) * 0.5) * 0.66;
          const by = 0.54 + row * 0.48;
          addSiteBox(
            alongX ? len : 0.42,
            0.42,
            alongX ? 0.42 : len,
            alongX ? px : px + lat,
            by,
            alongX ? pz + lat : pz,
            mats.monorailSteel,
            6,
            row === 0 && b === 1
          );
        }
      }
      addCollider(px, pz, (alongX ? len : 2.2) * 0.5, (alongX ? 2.2 : len) * 0.5, 1.45, 0);
    };
    addSteelBeamPile(-14.0, 21.0, true);
    addSteelBeamPile(21.0, -14.5, false);

    // Timber lumber plank bundle stack in NW yard (x = -21.0, z = -13.0)
    addSiteBox(2.2, 1.25, 8.6, -21.0, 0.14 + 0.625, -13.0, mats.crateWood, 6, true);
    addCollider(-21.0, -13.0, 1.15, 4.35, 1.5, 0);

    // Warm yard gate floodlight poles flanking South Main Gate & crane bay
    for (const sx of [-6.0, 6.0]) {
      addSiteBox(0.18, 4.8, 0.18, sx, 0.14 + 2.4, 23.4, mats.rustedIron, 6, true);
      addSiteBox(0.40, 0.34, 0.40, sx, 0.14 + 4.88, 23.4, mats.windowWarmLit, 2, false);
      pushLightAnchor(lightAnchors, cx, cz, 0, sx, 4.8, 23.4, 0xffd796, 16, 26, 1.25, sx, false);
    }

    // Perimeter streetlamps (placed strictly clear of streetcar tracks on west side and waiting semi trucks)
    const lampSpots: Array<[number, number]> = [
      [-26.2, -26.2],
      [26.2, 26.2],
      [26.2, -26.2],
      [-26.2, 22.0],
    ];
    for (const [lx, lz] of lampSpots) {
      if (isPointInStreetcarClearance(cx + lx, cz + lz, 1.4)) continue;
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      siteGroundGroup.add(lamp);
      pushLightAnchor(lightAnchors, cx, cz, 0, lx, 5.64, lz, 0xffb866, 18, 24, 1.8, lx * 0.3, false);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, lz);
    }

    // Historical blueprint artifact displayed inside the South yard beside the foreman shack
    const blueprintTemplate =
      HISTORICAL_ARTIFACTS.find((a) => a.propType === 'blueprint') ?? HISTORICAL_ARTIFACTS[0];
    const artX = 14.0;
    const artZ = 20.6;
    const builtArt = buildArtifactProp(
      blueprintTemplate,
      `${key}_empire_blueprint`,
      key,
      'Empire State Construction Site',
      new THREE.Vector3(cx + artX, 0.16, cz + artZ),
      true,
      false,
      lightAnchors
    );
    builtArt.group.position.set(artX, 0.16, artZ);
    siteGroundGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);
    pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, 0, artX, 0.16 + 0.43, artZ);

    // =========================================================================
    // 11. 4 LONG 1930s STREAMLINER SEMI TRUCKS WITH EXTRA STEEL BEAMS WAITING AROUND SITE
    //     Parked cleanly on the ±26.9 m curb staging apron (inside ±29 m curb, clear of all streets!)
    // =========================================================================
    const semiConfigs: Array<{
      x: number;
      z: number;
      rotY: number;
      variantIdx: number;
      withHeadlightCone: boolean;
    }> = [
      // South-West truck facing East toward South Main Gate
      { x: -14.8, z: 26.85, rotY: Math.PI * 0.5, variantIdx: 0, withHeadlightCone: true },
      // South-East truck facing West toward South Main Gate
      { x: 14.8, z: 26.85, rotY: -Math.PI * 0.5, variantIdx: 1, withHeadlightCone: true },
      // East-North truck facing South toward East Delivery Gate
      { x: 26.85, z: -14.8, rotY: 0, variantIdx: 5, withHeadlightCone: true },
      // North-West truck facing East toward North Gate (clear of x ∈ [-5.2, +5.2])
      { x: -14.8, z: -26.85, rotY: Math.PI * 0.5, variantIdx: 2, withHeadlightCone: false },
    ];

    const semiBatchGroup = new THREE.Group();
    const semiTmpGeos: THREE.BufferGeometry[] = [];
    const semiCasterRanges: Array<{ start: number; end: number }> = [];

    for (let sIdx = 0; sIdx < semiConfigs.length; sIdx++) {
      const sc = semiConfigs[sIdx];
      const oneSemi = new THREE.Group();
      oneSemi.position.set(sc.x, 0.14, sc.z);
      oneSemi.rotation.y = sc.rotY;
      populateStreamlinerSemiTruck(oneSemi, semiTmpGeos, mats, sc.variantIdx);
      semiBatchGroup.add(oneSemi);

      const sinY = Math.sin(sc.rotY);
      const cosY = Math.cos(sc.rotY);
      const toBlockXZ = (tx: number, tz: number): [number, number] => [
        sc.x + tx * cosY + tz * sinY,
        sc.z - tx * sinY + tz * cosY,
      ];

      // Collider covering the full 15.8 m tractor + flatbed + overhanging steel beams
      const alignedX = Math.abs(sinY) > 0.5;
      addCollider(
        sc.x,
        sc.z,
        alignedX ? 8.15 : 1.32,
        alignedX ? 1.32 : 8.15,
        3.25,
        0
      );

      // Register in parkedCars for traffic awareness
      const fwd = localDirToWorld(sinY, 0, cosY, 0);
      const [wx, wz] = localToWorldXZ(sc.x, sc.z, cx, cz, 0);
      parkedCars.push({
        id: `${key}_semi_${sIdx}`,
        kind: 'truck',
        x: wx,
        z: wz,
        fwdX: fwd.x,
        fwdZ: fwd.z,
        halfLen: 8.1,
        halfWidth: 1.3,
        speedMps: 0,
        priority: 0,
      });

      // Exact watertight box shadow casters for tractor cab, trailer deck, axles & stacked steel I-beams
      const cStart = staticCasters.length;
      const pushSemiBox = (w: number, h: number, d: number, lx: number, ly: number, lz: number) => {
        const [bxLoc, bzLoc] = toBlockXZ(lx, lz);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, bxLoc, 0.14 + ly, bzLoc, w, h, d, 0, sc.rotY, 0);
      };
      // Tractor nose & cab
      pushSemiBox(2.20, 1.48, 2.35, 0, 1.40, 6.25);
      pushSemiBox(2.26, 2.18, 1.72, 0, 1.82, 4.46);
      // Tractor steer & drive wheel blocks
      pushSemiBox(2.28, 1.06, 1.10, 0, 0.54, 6.26);
      pushSemiBox(2.36, 1.10, 1.14, 0, 0.56, 2.65);
      // Flatbed trailer deck + tandem rear bogie
      pushSemiBox(2.38, 0.44, 10.68, 0, 1.04, -2.15);
      pushSemiBox(2.36, 1.10, 2.48, 0, 0.56, -5.80);
      // Stacked extra steel I-beams load (overhanging rear!)
      pushSemiBox(1.86, 0.52, 11.15, 0, 1.66, -2.675);
      pushSemiBox(1.20, 0.48, 11.15, 0, 2.20, -2.675);
      const cEnd = staticCasters.length - 1;
      semiCasterRanges.push({ start: cStart, end: cEnd });
    }

    const bakedSemis = bakeStreamlinerVanGroup(semiBatchGroup, semiTmpGeos, regGeo);
    for (let i = 0; i < bakedSemis.length; i++) {
      const m = new THREE.Mesh(bakedSemis[i].geo, bakedSemis[i].mat);
      m.receiveShadow = true;
      siteGroundGroup.add(m);
    }

    // Bake all static building & ground-site geometry separately into minimal draw calls
    const bakedStatic = bakeGroupToParts(staticGroup, regGeo);
    const bakedSiteStatic = bakeGroupToParts(siteStaticGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedStatic.length; i++) {
      const m = new THREE.Mesh(bakedStatic[i].geo, bakedStatic[i].mat);
      m.receiveShadow = bakedStatic[i].receiveShadow;
      m.renderOrder = bakedStatic[i].renderOrder;
      surfaceGroup.add(m);
    }
    for (let i = 0; i < bakedSiteStatic.length; i++) {
      const m = new THREE.Mesh(bakedSiteStatic[i].geo, bakedSiteStatic[i].mat);
      m.receiveShadow = bakedSiteStatic[i].receiveShadow;
      m.renderOrder = bakedSiteStatic[i].renderOrder;
      siteGroundGroup.add(m);
    }

    // =========================================================================
    // 12. SHADOW VOLUMES (extrudeDist = 560 m so 300 m girders cast full moon shadows!)
    // =========================================================================
    const staticShadow = finalizeBlockShadowMesh(staticCasters, 560);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    // Parked semi truck warm headlight cones casting real stencil shadows around the site
    for (let sIdx = 0; sIdx < semiConfigs.length; sIdx++) {
      const sc = semiConfigs[sIdx];
      if (!sc.withHeadlightCone) continue;
      const sinY = Math.sin(sc.rotY);
      const cosY = Math.cos(sc.rotY);
      const pitchDown = 0.065;
      const horiz = Math.cos(pitchDown);
      const dirVec = new THREE.Vector3(sinY * horiz, -Math.sin(pitchDown), cosY * horiz).normalize();
      const headLocalX = sc.x + sinY * 7.45;
      const headLocalZ = sc.z + cosY * 7.45;
      const originVec = new THREE.Vector3(cx + headLocalX, 1.44, cz + headLocalZ);
      const outerAng = 0.30;
      const innerAng = 0.14;
      const range = 26;
      const coneData: ConeLightData = {
        id: `${key}_semi_hl_${sIdx}`,
        origin: originVec,
        direction: dirVec,
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color: 0xffe4ad,
        intensity: 2.5,
        isUnderground: false,
        includeDynamicVehicles: true,
      };
      const rangeOcc = semiCasterRanges[sIdx];
      coneData.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        surfaceOccluders,
        coneData,
        range + 8,
        rangeOcc.start,
        rangeOcc.end
      );
      carHeadlights.push({
        light: coneData,
        boundsCenter: originVec.clone().addScaledVector(dirVec, range * 0.5),
        boundsRadius: range * 0.58,
        selfOccluderStart: rangeOcc.start,
        selfOccluderEnd: rangeOcc.end,
      });
    }

    const empireSite: EmpireSiteZone = {
      worldX: cx,
      worldZ: cz,
      floors,
      stairs,
      craneMinX: CRANE_PLAT_CX - CRANE_PLAT_HALF_X,
      craneMaxX: CRANE_PLAT_CX + CRANE_PLAT_HALF_X,
      craneMinZ: CRANE_PLAT_CZ - CRANE_PLAT_HALF_Z,
      craneMaxZ: CRANE_PLAT_CZ + CRANE_PLAT_HALF_Z,
      craneBottomY: CRANE_BOTTOM_Y,
      craneMidY: CRANE_MID_Y,
      craneTopY: CRANE_TOP_Y,
      craneCurrentY: CRANE_BOTTOM_Y,
      craneVelY: 0,
      craneDir: 1,
      craneTargetY: CRANE_MID_Y,
      cranePhase: 'AT_BOTTOM',
      craneTriggerTimer: 0,
      craneExitedBottom: true,
      craneExitedMid: true,
      craneExitedTop: false,
      craneGateClosed: 0,
      cranePlatformGroup,
      craneCableLeftMesh,
      craneCableRightMesh,
      craneCableTopY: CRANE_CABLE_TOP_Y,
      craneNorthGateMesh,
      craneSouthGateMesh,
      craneNorthGateCollider,
      craneSouthGateCollider,
      craneWestRailCollider,
      craneEastRailCollider,
      craneMidBridgeGateCollider,
      craneTopBridgeGateCollider,
      siteGroundGroup,
      craneWinchDrum,
      craneBeaconMat: beaconMat,
      craneLightAnchor,
    };

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, -1, cz - 38),
      new THREE.Vector3(cx + 38, EMPIRE_SUMMIT_Y + 34, cz + 38)
    );

    return {
      key,
      bx,
      bz,
      kind: 'empire',
      name: 'Empire State Building (Under Construction)',
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      empireSite,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      carHeadlights,
      parkedCars,
      rainShelters: [
        // Podium Floors 1–5 (y ∈ [0, 19.50m], ±18.0m × ±18.0m)
        {
          minX: cx - 18.0,
          maxX: cx + 18.0,
          minY: -0.5,
          maxY: EMPIRE_PODIUM_TOP_Y + 0.5,
          minZ: cz - 18.0,
          maxZ: cz + 18.0,
        },
        // Lower clad floors 1–20 beneath Floor 21 concrete/timber deck (y ∈ [0, 75.75m], ±14.3m × ±12.3m)
        {
          minX: cx - 14.3,
          maxX: cx + 14.3,
          minY: -0.5,
          maxY: EMPIRE_EXPOSED_START_Y + 0.5,
          minZ: cz - 12.3,
          maxZ: cz + 12.3,
        },
      ],
      lightAnchors,
    };
  }

  function isPlayerOnEmpireCrane(
    zone: EmpireSiteZone,
    x: number,
    y: number,
    z: number
  ): boolean {
    const lx = x - zone.worldX;
    const lz = z - zone.worldZ;
    const footY = y - 1.72;
    const deckY = zone.craneCurrentY + CRANE_DECK_OFFSET_Y;
    return (
      lx >= zone.craneMinX - 0.14 &&
      lx <= zone.craneMaxX + 0.14 &&
      lz >= zone.craneMinZ - 0.14 &&
      lz <= zone.craneMaxZ + 0.14 &&
      Math.abs(deckY - footY) <= 2.4
    );
  }

  function updateEmpireCrane(
    zone: EmpireSiteZone,
    playerPos: THREE.Vector3,
    delta: number,
    elapsed: number
  ): void {
    const dt = Math.min(Math.max(delta, 0), 0.1);
    const lx = playerPos.x - zone.worldX;
    const lz = playerPos.z - zone.worldZ;
    const footY = playerPos.y - 1.72;
    const deckY = zone.craneCurrentY + CRANE_DECK_OFFSET_Y;

    const onPlatformXZ =
      lx >= zone.craneMinX + 0.05 &&
      lx <= zone.craneMaxX - 0.05 &&
      lz >= zone.craneMinZ + 0.05 &&
      lz <= zone.craneMaxZ - 0.05;
    const onPlatform = onPlatformXZ && Math.abs(deckY - footY) <= 2.4;

    const inGroundCallZone =
      Math.abs(lx - CRANE_PLAT_CX) <= 3.6 &&
      lz >= zone.craneMinZ - 2.0 &&
      lz <= zone.craneMaxZ + 2.8 &&
      footY >= -0.5 &&
      footY <= 2.6;
    const inMidCallZone =
      Math.abs(lx - CRANE_PLAT_CX) <= 2.4 &&
      lz >= 15.8 &&
      lz <= zone.craneMinZ + 0.4 &&
      Math.abs(footY - EMPIRE_EXPOSED_START_Y) <= 1.8;
    const inTopCallZone =
      Math.abs(lx - CRANE_PLAT_CX) <= 2.4 &&
      lz >= 14.5 &&
      lz <= zone.craneMinZ + 0.4 &&
      Math.abs(footY - EMPIRE_SUMMIT_Y) <= 2.4;

    // Pulse the rooftop aviation warning beacon
    if (zone.craneBeaconMat) {
      const pulse = 0.5 - 0.5 * Math.cos(elapsed * 2.4);
      zone.craneBeaconMat.emissiveIntensity = 0.35 + 2.15 * pulse;
    }

    const completeArrival = (targetY: number, arrivalPhase: EmpireSiteZone['cranePhase']) => {
      zone.craneCurrentY = targetY;
      zone.craneVelY = 0;
      zone.cranePhase = arrivalPhase;
      zone.craneTriggerTimer = 0;
      if (arrivalPhase === 'AT_TOP') {
        zone.craneExitedTop = false;
      } else if (arrivalPhase === 'AT_MID') {
        zone.craneExitedMid = !onPlatform;
      } else if (arrivalPhase === 'AT_BOTTOM') {
        zone.craneExitedBottom = !onPlatform;
        zone.craneDir = 1;
      }
    };

    const moveToward = (targetY: number, arrivalPhase: EmpireSiteZone['cranePhase']): boolean => {
      const diff = targetY - zone.craneCurrentY;
      const dist = Math.abs(diff);
      if (dist <= 0.015) {
        completeArrival(targetY, arrivalPhase);
        return true;
      }
      const dir = diff > 0 ? 1 : -1;
      const stopDist = (zone.craneVelY * zone.craneVelY) / (2 * CRANE_ACCEL);
      const desiredSpeed =
        dist <= stopDist + 0.6
          ? Math.max(0.85, Math.sqrt(2 * CRANE_ACCEL * Math.max(0, dist)))
          : CRANE_MAX_SPEED;
      const targetVel = dir * Math.min(CRANE_MAX_SPEED, desiredSpeed);
      const maxDv = CRANE_ACCEL * dt;
      if (zone.craneVelY < targetVel) {
        zone.craneVelY = Math.min(targetVel, zone.craneVelY + maxDv);
      } else {
        zone.craneVelY = Math.max(targetVel, zone.craneVelY - maxDv);
      }
      const nextY = zone.craneCurrentY + zone.craneVelY * dt;
      if ((dir > 0 && nextY >= targetY) || (dir < 0 && nextY <= targetY)) {
        completeArrival(targetY, arrivalPhase);
        return true;
      } else {
        zone.craneCurrentY = nextY;
        return false;
      }
    };

    switch (zone.cranePhase) {
      case 'AT_BOTTOM': {
        zone.craneCurrentY = zone.craneBottomY;
        zone.craneVelY = 0;
        if (!onPlatform) {
          zone.craneExitedBottom = true;
          if (inMidCallZone) {
            zone.craneTriggerTimer += dt;
            if (zone.craneTriggerTimer >= 0.55) {
              zone.craneDir = 1;
              zone.cranePhase = 'CALLING_TO_MID';
              zone.craneTriggerTimer = 0;
            }
          } else if (inTopCallZone) {
            zone.craneTriggerTimer += dt;
            if (zone.craneTriggerTimer >= 0.75) {
              zone.craneDir = 1;
              zone.craneTargetY = zone.craneTopY;
              zone.cranePhase = 'LIFTING';
              zone.craneTriggerTimer = 0;
            }
          } else {
            zone.craneTriggerTimer = 0;
          }
        } else if (zone.craneExitedBottom) {
          zone.craneTriggerTimer += dt;
          if (zone.craneTriggerTimer >= 0.55) {
            zone.craneDir = 1;
            zone.craneTargetY = zone.craneMidY;
            zone.cranePhase = 'LIFTING';
            zone.craneTriggerTimer = 0;
          }
        } else {
          zone.craneTriggerTimer = 0;
        }
        break;
      }
      case 'CALLING_TO_MID': {
        if (moveToward(zone.craneMidY, 'AT_MID')) {
          zone.craneDir = 1;
          zone.craneExitedMid = true;
        }
        break;
      }
      case 'AT_MID': {
        zone.craneCurrentY = zone.craneMidY;
        zone.craneVelY = 0;
        if (!onPlatform) {
          zone.craneExitedMid = true;
          if (inGroundCallZone) {
            zone.craneTriggerTimer += dt;
            if (zone.craneTriggerTimer >= 0.75) {
              zone.craneDir = -1;
              zone.craneTargetY = zone.craneBottomY;
              zone.cranePhase = 'LOWERING';
              zone.craneTriggerTimer = 0;
            }
          } else if (inTopCallZone) {
            zone.craneTriggerTimer += dt;
            if (zone.craneTriggerTimer >= 0.75) {
              zone.craneDir = 1;
              zone.craneTargetY = zone.craneTopY;
              zone.cranePhase = 'LIFTING';
              zone.craneTriggerTimer = 0;
            }
          } else {
            zone.craneTriggerTimer = 0;
          }
        } else {
          zone.craneTriggerTimer += dt;
          const dwellTime = zone.craneExitedMid ? 0.55 : 3.5;
          if (zone.craneTriggerTimer >= dwellTime) {
            if (zone.craneDir > 0) {
              zone.craneTargetY = zone.craneTopY;
              zone.cranePhase = 'LIFTING';
            } else {
              zone.craneTargetY = zone.craneBottomY;
              zone.cranePhase = 'LOWERING';
            }
            zone.craneTriggerTimer = 0;
          }
        }
        break;
      }
      case 'LIFTING': {
        const arrivalPhase = zone.craneTargetY <= zone.craneMidY + 0.1 ? 'AT_MID' : 'AT_TOP';
        moveToward(zone.craneTargetY, arrivalPhase);
        break;
      }
      case 'AT_TOP': {
        zone.craneCurrentY = zone.craneTopY;
        zone.craneVelY = 0;
        if (!onPlatform) {
          if (Math.abs(footY - EMPIRE_SUMMIT_Y) <= 3.0) {
            zone.craneExitedTop = true;
          }
          if (inGroundCallZone) {
            zone.craneTriggerTimer += dt;
            if (zone.craneTriggerTimer >= 0.9) {
              zone.craneDir = -1;
              zone.craneTargetY = zone.craneBottomY;
              zone.cranePhase = 'LOWERING';
              zone.craneTriggerTimer = 0;
            }
          } else if (inMidCallZone) {
            zone.craneTriggerTimer += dt;
            if (zone.craneTriggerTimer >= 0.75) {
              zone.craneDir = 1;
              zone.cranePhase = 'CALLING_TO_MID';
              zone.craneTriggerTimer = 0;
            }
          } else {
            zone.craneTriggerTimer = 0;
          }
        } else if (zone.craneExitedTop) {
          zone.craneTriggerTimer += dt;
          if (zone.craneTriggerTimer >= 0.8) {
            zone.craneDir = -1;
            zone.craneTargetY = zone.craneMidY;
            zone.cranePhase = 'LOWERING';
            zone.craneTriggerTimer = 0;
          }
        } else {
          zone.craneTriggerTimer = 0;
        }
        break;
      }
      case 'LOWERING': {
        const arrivalPhase = zone.craneTargetY >= zone.craneMidY - 0.1 ? 'AT_MID' : 'AT_BOTTOM';
        moveToward(zone.craneTargetY, arrivalPhase);
        break;
      }
    }

    const isMoving =
      zone.cranePhase === 'LIFTING' ||
      zone.cranePhase === 'LOWERING' ||
      zone.cranePhase === 'CALLING_TO_MID';

    // Subtle mechanical steel cable sway while hoisting
    const swayX = isMoving ? Math.sin(elapsed * 2.8) * 0.014 : 0;
    zone.cranePlatformGroup.position.set(CRANE_PLAT_CX + swayX, zone.craneCurrentY, CRANE_PLAT_CZ);

    // Animate safety gate bars: open (raised) at boarding edges when docked, lowered when moving
    const targetNorthClosed = isMoving ? 1 : 0;
    const targetSouthClosed = isMoving || zone.cranePhase !== 'AT_BOTTOM' ? 1 : 0;
    zone.craneGateClosed = THREE.MathUtils.damp(
      zone.craneGateClosed,
      isMoving ? 1 : 0,
      10,
      dt
    );
    const northClosed = THREE.MathUtils.damp(
      zone.craneNorthGateMesh.userData.closed ?? 0,
      targetNorthClosed,
      10,
      dt
    );
    const southClosed = THREE.MathUtils.damp(
      zone.craneSouthGateMesh.userData.closed ?? 0,
      targetSouthClosed,
      10,
      dt
    );
    zone.craneNorthGateMesh.userData.closed = northClosed;
    zone.craneSouthGateMesh.userData.closed = southClosed;
    zone.craneNorthGateMesh.position.y = THREE.MathUtils.lerp(2.58, 1.06, northClosed);
    zone.craneSouthGateMesh.position.y = THREE.MathUtils.lerp(2.58, 1.06, southClosed);

    // Update platform safety colliders vertically to match live platform elevation
    const curMinY = zone.craneCurrentY + 0.08;
    const curMaxY = zone.craneCurrentY + 2.25;
    zone.craneWestRailCollider.minY = curMinY;
    zone.craneWestRailCollider.maxY = curMaxY;
    zone.craneEastRailCollider.minY = curMinY;
    zone.craneEastRailCollider.maxY = curMaxY;

    zone.craneNorthGateCollider.minY = curMinY;
    zone.craneNorthGateCollider.maxY = northClosed > 0.35 ? curMaxY : -10;
    zone.craneSouthGateCollider.minY = curMinY;
    zone.craneSouthGateCollider.maxY = southClosed > 0.35 ? curMaxY : -10;

    // Keep Floor 21 and Floor 80 unloading bridge ends safely gated whenever the crane is not docked there
    zone.craneMidBridgeGateCollider.maxY =
      zone.cranePhase === 'AT_MID' ? -10 : EMPIRE_EXPOSED_START_Y + 2.4;
    zone.craneTopBridgeGateCollider.maxY =
      zone.cranePhase === 'AT_TOP' ? -10 : EMPIRE_SUMMIT_Y + 2.4;

    // Scale twin vertical hoist cables smoothly from spreader beam to Floor 80 boom tip
    const cableBot = zone.craneCurrentY + 3.62;
    const cableH = Math.max(0.2, zone.craneCableTopY - cableBot);
    const cableMidY = cableBot + cableH * 0.5;
    zone.craneCableLeftMesh.scale.y = cableH;
    zone.craneCableLeftMesh.position.set(CRANE_PLAT_CX - 1.15 + swayX, cableMidY, CRANE_PLAT_CZ);
    zone.craneCableRightMesh.scale.y = cableH;
    zone.craneCableRightMesh.position.set(CRANE_PLAT_CX + 1.15 + swayX, cableMidY, CRANE_PLAT_CZ);

    // Rotate summit winch drum proportional to vertical speed
    if (zone.craneWinchDrum && Math.abs(zone.craneVelY) > 0.01) {
      zone.craneWinchDrum.rotation.x += zone.craneVelY * dt * 1.6;
    }

    // Move platform lantern light anchor along with platform
    if (zone.craneLightAnchor) {
      zone.craneLightAnchor.worldPos.set(
        zone.worldX + CRANE_PLAT_CX + swayX,
        zone.craneCurrentY + 2.95,
        zone.worldZ + CRANE_PLAT_CZ
      );
    }
  }

  function getEmpireGroundHeightAt(
    zone: EmpireSiteZone,
    x: number,
    z: number,
    currentFootY: number
  ): number | null {
    const lx = x - zone.worldX;
    const lz = z - zone.worldZ;

    // 1. Moving crane lifting platform (highest priority when foot is within vertical capture band)
    const platDeckY = zone.craneCurrentY + CRANE_DECK_OFFSET_Y;
    if (
      lx >= zone.craneMinX - 0.14 &&
      lx <= zone.craneMaxX + 0.14 &&
      lz >= zone.craneMinZ - 0.14 &&
      lz <= zone.craneMaxZ + 0.14 &&
      Math.abs(platDeckY - currentFootY) <= 2.4
    ) {
      return platDeckY;
    }

    // 2. Sloped timber plank ramps (20 levels connecting Floor 1..21)
    let stairY: number | null = null;
    let stairDiff = Infinity;
    for (let i = 0; i < zone.stairs.length; i++) {
      const st = zone.stairs[i];
      if (
        lx >= st.minX - 0.14 &&
        lx <= st.maxX + 0.14 &&
        lz >= st.minZ - 0.14 &&
        lz <= st.maxZ + 0.14
      ) {
        const span = st.axis === 'z' ? st.maxZ - st.minZ : st.maxX - st.minX;
        const coord = st.axis === 'z' ? lz - st.minZ : lx - st.minX;
        const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
        const t = st.dir === 1 ? rawT : 1 - rawT;
        const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
        const deltaY = sy - currentFootY;
        if (deltaY >= -1.15 && deltaY <= 1.15 && Math.abs(deltaY) < stairDiff) {
          stairDiff = Math.abs(deltaY);
          stairY = sy;
        }
      }
    }
    if (stairY !== null) return stairY;

    // 3. Unfinished floors (Floors 1..21), Floor 21 catwalk, Floor 80 summit deck & unloading bridge
    let floorY: number | null = null;
    let floorDiff = Infinity;
    for (let i = 0; i < zone.floors.length; i++) {
      const fl = zone.floors[i];
      if (
        lx >= fl.minX - 0.14 &&
        lx <= fl.maxX + 0.14 &&
        lz >= fl.minZ - 0.14 &&
        lz <= fl.maxZ + 0.14
      ) {
        const deltaY = fl.y - currentFootY;
        if (deltaY <= 1.45 && Math.abs(deltaY) < floorDiff) {
          floorDiff = Math.abs(deltaY);
          floorY = fl.y;
        }
      }
    }
    if (floorY !== null) return floorY;

    return null;
  }

  function getEmpireLocationInfo(
    zone: EmpireSiteZone,
    x: number,
    y: number,
    z: number
  ): EmpireLocationInfo | null {
    const footY = y - 1.72;
    const approxFloor =
      footY < 3.0
        ? 1
        : Math.min(EMPIRE_TOTAL_FLOORS, Math.max(1, Math.round((footY - 4.5) / EMPIRE_FLOOR_STEP) + 2));

    if (isPlayerOnEmpireCrane(zone, x, y, z)) {
      const moving =
        zone.cranePhase === 'LIFTING' ||
        zone.cranePhase === 'LOWERING' ||
        zone.cranePhase === 'CALLING_TO_MID';
      const dirTag =
        zone.cranePhase === 'LIFTING'
          ? 'Hoisting ↑'
          : zone.cranePhase === 'LOWERING'
            ? 'Lowering ↓'
            : approxFloor >= 79
              ? 'Floor 80 Summit'
              : approxFloor >= 20
                ? 'Floor 21 Overlook'
                : 'Ground Bay';
      return {
        label: `Empire State Crane · ${dirTag} (Fl. ${approxFloor}/80)`,
        onCrane: true,
        craneMoving: moving,
        floorNum: approxFloor,
      };
    }

    if (footY >= EMPIRE_SUMMIT_Y - 3.0) {
      return {
        label: 'Empire State Building · Floor 80 Summit Deck',
        onCrane: false,
        craneMoving: false,
        floorNum: 80,
      };
    }

    if (footY >= EMPIRE_EXPOSED_START_Y - 1.8) {
      return {
        label: 'Empire State Building · Floor 21 Exposed Girders',
        onCrane: false,
        craneMoving: false,
        floorNum: 21,
      };
    }

    const lx = x - zone.worldX;
    const lz = z - zone.worldZ;
    if (Math.abs(lx) <= 18.2 && Math.abs(lz) <= 18.2) {
      return {
        label:
          approxFloor === 1
            ? 'Empire State Building · Unfinished Ground Floor'
            : `Empire State Building · Unfinished Floor ${approxFloor}/80`,
        onCrane: false,
        craneMoving: false,
        floorNum: approxFloor,
      };
    }

    return {
      label: 'Empire State Building · Construction Site',
      onCrane: false,
      craneMoving: false,
      floorNum: 1,
    };
  }

  function appendDynamicCraneOccluders(
    zone: EmpireSiteZone,
    cone: ConeLightData,
    extrudeDist: number,
    bias: number,
    getBuffer: Parameters<DynamicTrainOccluderAppender>[3],
    ptr: number
  ): number {
    zone.cranePlatformGroup.updateWorldMatrix(true, false);
    _craneOccMatrix.copy(zone.cranePlatformGroup.matrixWorld);
    _craneOccCenter.set(
      zone.worldX + CRANE_PLAT_CX,
      zone.craneCurrentY + 1.75,
      zone.worldZ + CRANE_PLAT_CZ
    );
    if (!sphereIntersectsCone(_craneOccCenter.x, _craneOccCenter.y, _craneOccCenter.z, 3.6, cone)) {
      return ptr;
    }
    const buf = getBuffer(ptr + cranePlatformOccluder.maxOutputTriangles * 9);
    return extrudePerspectiveIntoBuffer(
      cranePlatformOccluder,
      _craneOccMatrix,
      cone.origin,
      extrudeDist,
      bias,
      buf,
      ptr
    );
  }

  function appendDirectionalCraneOccluders(
    zone: EmpireSiteZone,
    lightDir: THREE.Vector3,
    extrudeDist: number,
    bias: number,
    cameraPos: THREE.Vector3,
    getBuffer: Parameters<DynamicTrainDirectionalOccluderAppender>[4],
    ptr: number
  ): number {
    const dx = zone.worldX + CRANE_PLAT_CX - cameraPos.x;
    const dz = zone.worldZ + CRANE_PLAT_CZ - cameraPos.z;
    if (dx * dx + dz * dz > 240 * 240) return ptr;

    zone.cranePlatformGroup.updateWorldMatrix(true, false);
    _craneOccMatrix.copy(zone.cranePlatformGroup.matrixWorld);
    const buf = getBuffer(ptr + cranePlatformOccluder.maxOutputTriangles * 9);
    return extrudeTemplateIntoBuffer(
      cranePlatformOccluder,
      _craneOccMatrix,
      lightDir,
      Math.max(extrudeDist, 560),
      bias,
      buf,
      ptr
    );
  }

  return {
    buildEmpireBlock,
    updateEmpireDistanceFade,
    updateEmpireCrane,
    getEmpireGroundHeightAt,
    isPlayerOnEmpireCrane,
    getEmpireLocationInfo,
    appendDynamicCraneOccluders,
    appendDirectionalCraneOccluders,
  };
}
