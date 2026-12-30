import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelStairFlight,
} from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainOccluderAppender,
  KEY_LIGHT_DIR,
  OccluderTemplate,
  UNIT_BOX_OCCLUDER,
  appendBoxToRaw,
  buildOccluderTemplate,
  extrudePerspectiveIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';

import type { RainShelterObb } from '../rainSystem';
import { WEST_RAIL_MAX_SPEED } from './westRailNetwork';

export interface ZeppelinActor {
  group: THREE.Group;
  propellers: THREE.Object3D[];
  searchlightGroup: THREE.Group;
  navBeacon: THREE.Mesh;
  center: THREE.Vector2;
  radiusX: number;
  radiusZ: number;
  altitude: number;
  angularSpeed: number;
  phase: number;
  bobPhase: number;
  scaleFactor: number;
  isFlagship: boolean;
  isColossusShuttle?: boolean;
}

export interface FlagshipRideState {
  zoneLabel: string;
  deltaYaw: number;
}

export type ZeppelinRelocationPhase = 'idle' | 'fading_out' | 'fading_in';

export interface ZeppelinFleet {
  group: THREE.Group;
  actors: ZeppelinActor[];
  update: (
    elapsed: number,
    delta: number,
    playerPos: THREE.Vector3,
    frustum: THREE.Frustum,
    skyObstacles?: CollisionBox[],
    openPlazas?: Array<{ x: number; z: number }>,
    playerInsideFlagship?: boolean,
    shadowVolumesOn?: boolean,
    renderEnabled?: boolean,
    openAirFactor?: number
  ) => { nearestDistance: number; pan: number; elevationFactor: number };
  setRenderEnabled: (enabled: boolean) => void;
  setAtmosphereSun: (sunAmount: number) => void;
  getRelocationState: () => {
    phase: ZeppelinRelocationPhase;
    opacity: number;
    timer: number;
    anchorX: number;
    anchorZ: number;
  };
  getSearchlights: (out: ConeLightData[]) => void;
  getAirshipLights: (out: ConeLightData[]) => void;
  appendGondolaShadowOccluders: DynamicTrainOccluderAppender;
  getFlagshipYaw: () => number;
  getFlagshipWorldPosition: (out: THREE.Vector3) => void;
  getFlagshipBoardingLocalPos: (out: THREE.Vector3) => void;
  resolveFlagshipMovement: (
    localFootPos: THREE.Vector3,
    worldVx: number,
    worldVz: number,
    delta: number,
    outEyeWorld: THREE.Vector3
  ) => FlagshipRideState;
  computeFlagshipEyeWorld: (
    localFootPos: THREE.Vector3,
    bobX: number,
    bobY: number,
    outEyeWorld: THREE.Vector3
  ) => void;
  getFlagshipLocalY: () => number;
  getFlagshipRainShelterObb: (out: RainShelterObb) => boolean;
  getFlagshipInteriorTemplate: () => OccluderTemplate | null;
  getShadowGroups: () => THREE.Group[];
  dispose: () => void;
}

const _nextPos = new THREE.Vector3();
const _currPos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _zeppSphere = new THREE.Sphere();
const _localTemp = new THREE.Vector3();
const _gondolaWorldMat = new THREE.Matrix4();

const FLAGSHIP_HALF_LEN = 38;
const FLAGSHIP_MAX_RADIUS = 8.4;
const PLAYER_EYE_WORLD = 1.72;
const PLAYER_RADIUS_WORLD = 0.55;

function hullProfileRadius(z: number): number {
  const t = THREE.MathUtils.clamp(z / (FLAGSHIP_HALF_LEN * 2) + 0.5, 0.0, 1.0);
  if (t <= 0.0001 || t >= 0.9999) return 0.05;
  const profile = Math.pow(Math.sin(t * Math.PI), 0.72) * (0.82 + 0.34 * t);
  return Math.max(0.05, profile * FLAGSHIP_MAX_RADIUS);
}

function buildAirbagMembraneTexture(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  // Warm doped goldbeater's skin & rubberized linen membrane
  const baseGrad = ctx.createLinearGradient(0, 0, size, size);
  baseGrad.addColorStop(0, '#cbb486');
  baseGrad.addColorStop(0.5, '#dcc799');
  baseGrad.addColorStop(1, '#b89f72');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const ch = size / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      const y = r * ch;
      // Billowing pressurized cell pillow
      const pGrad = bCtx.createRadialGradient(
        x + cw * 0.5,
        y + ch * 0.5,
        4,
        x + cw * 0.5,
        y + ch * 0.5,
        cw * 0.65
      );
      pGrad.addColorStop(0, '#ececec');
      pGrad.addColorStop(0.75, '#a8a8a8');
      pGrad.addColorStop(1, '#343434');
      bCtx.fillStyle = pGrad;
      bCtx.fillRect(x + 2, y + 2, cw - 4, ch - 4);

      ctx.strokeStyle = 'rgba(78, 58, 34, 0.42)';
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, cw, ch);

      // Stitched rigging tape cross-straps
      ctx.strokeStyle = 'rgba(110, 84, 48, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + cw, y + ch);
      ctx.moveTo(x + cw, y);
      ctx.lineTo(x, y + ch);
      ctx.stroke();
    }
  }

  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(4, 3);
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(4, 3);
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

function buildHelmGaugeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#17191d';
  ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = '#b48a46';
  ctx.lineWidth = 6;
  ctx.strokeRect(5, 5, 502, 182);

  const dials = [
    { x: 96, label: 'ALTITUDE', val: '140 FT', needle: -0.6 },
    { x: 256, label: 'HEADING', val: 'NNE', needle: 0.35 },
    { x: 416, label: 'HYDROGEN', val: '98% PSI', needle: 0.75 },
  ];
  for (const d of dials) {
    ctx.fillStyle = '#efe2c2';
    ctx.beginPath();
    ctx.arc(d.x, 90, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9a7234';
    ctx.lineWidth = 5;
    ctx.stroke();

    for (let t = 0; t < 12; t++) {
      const a = (t / 12) * Math.PI * 2;
      ctx.strokeStyle = '#241c14';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(d.x + Math.cos(a) * 40, 90 + Math.sin(a) * 40);
      ctx.lineTo(d.x + Math.cos(a) * 47, 90 + Math.sin(a) * 47);
      ctx.stroke();
    }

    ctx.strokeStyle = '#a8281c';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(d.x, 90);
    ctx.lineTo(d.x + Math.cos(d.needle) * 38, 90 + Math.sin(d.needle) * 38);
    ctx.stroke();

    ctx.fillStyle = '#d4aa60';
    ctx.font = 'bold 15px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(d.label, d.x, 162);
    ctx.fillStyle = '#261e16';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(d.val, d.x, 114);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildArtDecoCarpetTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#5a131c';
  ctx.fillRect(0, 0, size, size);

  // Outer brass-gold & midnight borders
  ctx.fillStyle = '#182230';
  ctx.fillRect(14, 0, 26, size);
  ctx.fillRect(size - 40, 0, 26, size);

  ctx.strokeStyle = '#c89b48';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(46, 0);
  ctx.lineTo(46, size);
  ctx.moveTo(size - 46, 0);
  ctx.lineTo(size - 46, size);
  ctx.moveTo(58, 0);
  ctx.lineTo(58, size);
  ctx.moveTo(size - 58, 0);
  ctx.lineTo(size - 58, size);
  ctx.stroke();

  // Art Deco interlocking gold chevrons & emerald medallions
  const step = 128;
  for (let y = 0; y < size; y += step) {
    const cy = y + step * 0.5;
    const cx = size * 0.5;

    ctx.strokeStyle = 'rgba(214, 170, 86, 0.72)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 52);
    ctx.lineTo(cx + 96, cy);
    ctx.lineTo(cx, cy + 52);
    ctx.lineTo(cx - 96, cy);
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = '#1c4d3e';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 28);
    ctx.lineTo(cx + 50, cy);
    ctx.lineTo(cx, cy + 28);
    ctx.lineTo(cx - 50, cy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Sunburst rays
    ctx.strokeStyle = 'rgba(232, 198, 122, 0.55)';
    ctx.lineWidth = 2;
    for (let r = 0; r < 8; r++) {
      const a = (r / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10);
      ctx.lineTo(cx + Math.cos(a) * 42, cy + Math.sin(a) * 24);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 5);
  tex.needsUpdate = true;
  return tex;
}

function buildSkyRouteMapTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#141e2b';
  ctx.fillRect(0, 0, 512, 256);

  // Subtle brass grid
  ctx.strokeStyle = 'rgba(198, 158, 84, 0.18)';
  ctx.lineWidth = 1;
  for (let gx = 32; gx < 512; gx += 32) {
    ctx.beginPath();
    ctx.moveTo(gx, 16);
    ctx.lineTo(gx, 240);
    ctx.stroke();
  }
  for (let gy = 32; gy < 256; gy += 32) {
    ctx.beginPath();
    ctx.moveTo(16, gy);
    ctx.lineTo(496, gy);
    ctx.stroke();
  }

  // Stylized Manhattan Island silhouette & waterways
  ctx.fillStyle = '#25384c';
  ctx.beginPath();
  ctx.moveTo(145, 220);
  ctx.lineTo(175, 130);
  ctx.lineTo(220, 62);
  ctx.lineTo(260, 56);
  ctx.lineTo(295, 118);
  ctx.lineTo(265, 214);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#c89b48';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Airship cruise arc & compass rose
  ctx.setLineDash([7, 5]);
  ctx.strokeStyle = '#48f0d0';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(78, 185);
  ctx.quadraticCurveTo(240, 74, 424, 156);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#e5be72';
  ctx.beginPath();
  ctx.arc(232, 128, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#d4aa5a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(416, 86, 26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(416, 54);
  ctx.lineTo(416, 118);
  ctx.moveTo(384, 86);
  ctx.lineTo(448, 86);
  ctx.stroke();

  ctx.fillStyle = '#e8c980';
  ctx.font = 'bold 17px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('EASTERN AEROSTAT LINES · METROPOLIS 1934', 256, 32);
  ctx.font = '11px Georgia, serif';
  ctx.fillStyle = '#9fd8cd';
  ctx.fillText('MIDTOWN SKYWAY PATROL CIRCUIT', 256, 238);

  ctx.strokeStyle = '#b48a46';
  ctx.lineWidth = 5;
  ctx.strokeRect(8, 8, 496, 240);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildCafeMenuTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#151418';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#c89b48';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 236, 236);
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, 216, 216);

  ctx.fillStyle = '#ecc87c';
  ctx.font = 'bold 24px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('SKY CAFÉ', 128, 60);
  ctx.font = '14px Georgia, serif';
  ctx.fillStyle = '#b6985e';
  ctx.fillText('AEROSTAT CLUB · 1934', 128, 84);

  ctx.strokeStyle = '#c89b48';
  ctx.beginPath();
  ctx.moveTo(48, 98);
  ctx.lineTo(208, 98);
  ctx.stroke();

  const items = [
    ['ESPRESSO', '15¢'],
    ['CAPPUCCINO', '25¢'],
    ['CAFÉ ROYAL', '35¢'],
    ['BRIOCHE', '20¢'],
  ];
  ctx.font = 'bold 16px Georgia, serif';
  items.forEach(([name, price], i) => {
    const y = 132 + i * 26;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f2e6cc';
    ctx.fillText(name, 36, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e4b760';
    ctx.fillText(price, 220, y);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface FlagshipWalkLayout {
  floors: HotelFloorSlab[];
  stairs: HotelStairFlight[];
  colliders: CollisionBox[];
  gondolaLamp: THREE.PointLight;
  airbagUtilityLamp: THREE.PointLight;
  gondolaOccluderMatrices: THREE.Matrix4[];
  interiorExtraOccluderMatrices: THREE.Matrix4[];
  interiorOccluderTemplate: OccluderTemplate;
  interiorDetailGroup: THREE.Group;
  basicLoungeGroup: THREE.Group;
}

function bakeGroupByMaterial(
  group: THREE.Group,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): void {
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const relMat = new THREE.Matrix4();

  type Bucket = {
    mat: THREE.Material;
    renderOrder: number;
    receiveShadow: boolean;
    geos: THREE.BufferGeometry[];
  };
  const buckets = new Map<string, Bucket>();
  const matIds = new WeakMap<THREE.Material, number>();
  let nextMatId = 1;

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!mat) return;
    let mid = matIds.get(mat);
    if (mid === undefined) {
      mid = nextMatId++;
      matIds.set(mat, mid);
    }
    const key = `${mid}_${obj.renderOrder}_${obj.receiveShadow ? 1 : 0}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        mat,
        renderOrder: obj.renderOrder,
        receiveShadow: obj.receiveShadow,
        geos: [],
      };
      buckets.set(key, bucket);
    }

    const src = obj.geometry;
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        g.deleteAttribute(attrName);
      }
    }
    relMat.multiplyMatrices(invRoot, obj.matrixWorld);
    g.applyMatrix4(relMat);
    bucket.geos.push(g);
  });

  group.clear();

  for (const bucket of buckets.values()) {
    if (bucket.geos.length === 0) continue;
    let finalGeo: THREE.BufferGeometry;
    if (bucket.geos.length === 1) {
      finalGeo = regGeo(bucket.geos[0]);
    } else {
      const merged = mergeGeometries(bucket.geos, false);
      for (const tempGeo of bucket.geos) {
        tempGeo.dispose();
      }
      if (!merged) continue;
      finalGeo = regGeo(merged);
    }
    finalGeo.computeBoundingSphere();
    const mesh = new THREE.Mesh(finalGeo, bucket.mat);
    mesh.renderOrder = bucket.renderOrder;
    mesh.receiveShadow = bucket.receiveShadow;
    group.add(mesh);
  }
}

function buildFlagshipWalkableAirship(
  root: THREE.Group,
  mats: MaterialLibrary,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[],
  sharedTexs: THREE.Texture[]
): FlagshipWalkLayout {
  const halfLen = FLAGSHIP_HALF_LEN;
  const maxRadius = FLAGSHIP_MAX_RADIUS;

  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    sharedMats.push(m);
    return m;
  };

  const regTex = <T extends THREE.Texture>(t: T): T => {
    sharedTexs.push(t);
    return t;
  };

  // Dedicated interior materials (clear glass, inner doped canvas, velvet upholstery, porcelain, coffee)
  const glassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa2c8e0,
      roughness: 0.12,
      metalness: 0.16,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const innerCanvasMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7b8088,
      roughness: 0.84,
      metalness: 0.08,
    })
  );
  const flagshipHullMat = regMat(
    new THREE.MeshStandardMaterial({
      map: mats.zeppelinHull.map,
      bumpMap: mats.zeppelinHull.bumpMap,
      bumpScale: 3.2,
      roughness: 0.64,
      metalness: 0.28,
    })
  );
  const girderMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8a929a,
      roughness: 0.42,
      metalness: 0.68,
    })
  );
  const airbagTex = buildAirbagMembraneTexture();
  sharedTexs.push(airbagTex.map, airbagTex.bumpMap);
  const airbagMat = regMat(
    new THREE.MeshStandardMaterial({
      map: airbagTex.map,
      bumpMap: airbagTex.bumpMap,
      bumpScale: 1.6,
      color: 0xdcc79c,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      roughness: 0.66,
      metalness: 0.04,
      side: THREE.DoubleSide,
    })
  );
  const helmTex = regTex(buildHelmGaugeTexture());
  const helmDialMat = regMat(
    new THREE.MeshStandardMaterial({
      map: helmTex,
      emissiveMap: helmTex,
      emissive: new THREE.Color(0xffdda2),
      emissiveIntensity: 0.55,
      roughness: 0.35,
      metalness: 0.15,
    })
  );
  const controlsFunLampMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x268878,
      emissive: new THREE.Color(0x34f5d6),
      emissiveIntensity: 0.95,
      roughness: 0.2,
      metalness: 0.12,
    })
  );
  const carpetTex = regTex(buildArtDecoCarpetTexture());
  const carpetDetailMat = regMat(
    new THREE.MeshStandardMaterial({
      map: carpetTex,
      roughness: 0.9,
      metalness: 0.02,
    })
  );
  const skyMapTex = regTex(buildSkyRouteMapTexture());
  const skyMapMat = regMat(
    new THREE.MeshStandardMaterial({
      map: skyMapTex,
      emissiveMap: skyMapTex,
      emissive: new THREE.Color(0x6c8898),
      emissiveIntensity: 0.2,
      roughness: 0.42,
      metalness: 0.08,
    })
  );
  const cafeMenuTex = regTex(buildCafeMenuTexture());
  const cafeMenuMat = regMat(
    new THREE.MeshStandardMaterial({
      map: cafeMenuTex,
      emissiveMap: cafeMenuTex,
      emissive: new THREE.Color(0xd4a448),
      emissiveIntensity: 0.22,
      roughness: 0.35,
      metalness: 0.05,
    })
  );
  const tuftedVelvetMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7a1724,
      roughness: 0.88,
      metalness: 0.0,
    })
  );
  const goldBrocadeMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd4a246,
      roughness: 0.56,
      metalness: 0.16,
    })
  );
  const emeraldVelvetMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x165242,
      roughness: 0.86,
      metalness: 0.0,
    })
  );
  const porcelainMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4eee2,
      roughness: 0.16,
      metalness: 0.04,
    })
  );
  const coffeeDarkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x261209,
      roughness: 0.1,
      metalness: 0.05,
    })
  );
  const pastryGoldMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd18a3a,
      roughness: 0.72,
      metalness: 0.0,
    })
  );
  const palmLeafMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x255436,
      roughness: 0.62,
      metalness: 0.02,
      side: THREE.DoubleSide,
    })
  );

  // 1. Custom Double-Walled Flagship Hull Skin with Real Window & Belly Hatch Cutouts
  const zRings = [
    -38, -35.5, -32, -28, -23.5, -18.5, -14.8, -11.6, -8.4, -5.2, -2.0,
    1.2, 4.4, 7.6, 10.8, 14.0, 17.2, 20.4, 24.0, 28.0, 32.5, 36.0, 38.0,
  ];
  const nTheta = 36;
  const colsPerRing = nTheta + 1;
  const ringCount = zRings.length;
  const vertTotal = ringCount * colsPerRing;

  const outerPos = new Float32Array(vertTotal * 3);
  const outerUv = new Float32Array(vertTotal * 2);
  const innerPos = new Float32Array(vertTotal * 3);
  const innerUv = new Float32Array(vertTotal * 2);

  for (let i = 0; i < ringCount; i++) {
    const z = zRings[i];
    const r = hullProfileRadius(z);
    const rIn = Math.max(0.03, r - 0.18);
    const vCoord = (z + halfLen) / (halfLen * 2);
    for (let j = 0; j < colsPerRing; j++) {
      const idx = i * colsPerRing + j;
      const theta = ((j % nTheta) / nTheta) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      outerPos[idx * 3] = r * sinT;
      outerPos[idx * 3 + 1] = r * cosT;
      outerPos[idx * 3 + 2] = z;
      outerUv[idx * 2] = j / nTheta;
      outerUv[idx * 2 + 1] = vCoord;

      innerPos[idx * 3] = rIn * sinT;
      innerPos[idx * 3 + 1] = rIn * cosT;
      innerPos[idx * 3 + 2] = z;
      innerUv[idx * 2] = j / nTheta;
      innerUv[idx * 2 + 1] = vCoord;
    }
  }

  const outerIndices: number[] = [];
  const innerIndices: number[] = [];
  const cheekPos: number[] = [];
  const cheekIdx: number[] = [];

  const hullGlassStaticGroup = new THREE.Group();
  root.add(hullGlassStaticGroup);

  const addWindowQuadAndCheeks = (
    i00: number,
    i10: number,
    i11: number,
    i01: number
  ) => {
    const getP = (arr: Float32Array, idx: number): THREE.Vector3 =>
      new THREE.Vector3(arr[idx * 3], arr[idx * 3 + 1], arr[idx * 3 + 2]);

    const o00 = getP(outerPos, i00);
    const o10 = getP(outerPos, i10);
    const o11 = getP(outerPos, i11);
    const o01 = getP(outerPos, i01);

    const n00 = getP(innerPos, i00);
    const n10 = getP(innerPos, i10);
    const n11 = getP(innerPos, i11);
    const n01 = getP(innerPos, i01);

    // 4 solid brass window reveal/cheek quads bridging outer skin to inner canvas liner
    const edges: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
      [o00, o10, n10, n00],
      [o10, o11, n11, n10],
      [o11, o01, n01, n11],
      [o01, o00, n00, n01],
    ];
    for (const [a, b, c, d] of edges) {
      const base = cheekPos.length / 3;
      cheekPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      cheekIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    // Center clear glass pane across the window opening
    const m00 = o00.clone().lerp(n00, 0.5);
    const m10 = o10.clone().lerp(n10, 0.5);
    const m11 = o11.clone().lerp(n11, 0.5);
    const m01 = o01.clone().lerp(n01, 0.5);

    const gGeo = regGeo(new THREE.BufferGeometry());
    gGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(
        new Float32Array([
          m00.x, m00.y, m00.z,
          m10.x, m10.y, m10.z,
          m11.x, m11.y, m11.z,
          m01.x, m01.y, m01.z,
        ]),
        3
      )
    );
    gGeo.setIndex([0, 1, 2, 0, 2, 3]);
    gGeo.computeVertexNormals();
    const gMesh = new THREE.Mesh(gGeo, glassMat);
    gMesh.renderOrder = 2;
    hullGlassStaticGroup.add(gMesh);
  };

  const hullIsHole: boolean[][] = Array.from({ length: ringCount - 1 }, () =>
    Array<boolean>(nTheta).fill(false)
  );

  for (let i = 0; i < ringCount - 1; i++) {
    const z0 = zRings[i];
    const z1 = zRings[i + 1];
    const inBellyHatch = z0 >= -2.05 && z1 <= 4.45;
    const inPromenadeWin = z0 >= -11.65 && z1 <= 17.25;
    const inAirbagWin =
      (z0 >= -5.25 && z1 <= -1.95) || (z0 >= 1.15 && z1 <= 4.45);

    for (let j = 0; j < nTheta; j++) {
      const i00 = i * colsPerRing + j;
      const i10 = (i + 1) * colsPerRing + j;
      const i11 = (i + 1) * colsPerRing + (j + 1);
      const i01 = i * colsPerRing + (j + 1);

      // Belly hatch cutout over Gondola companionway staircase
      if (inBellyHatch && (j === 17 || j === 18)) {
        hullIsHole[i][j] = true;
        continue;
      }

      // Lower-Hull Promenade real window cutouts (y ~ -2.87..-5.40 on Deck 2)
      if (inPromenadeWin && (j === 11 || j === 12 || j === 23 || j === 24)) {
        hullIsHole[i][j] = true;
        addWindowQuadAndCheeks(i00, i10, i11, i01);
        continue;
      }

      // Airbag Chamber wing observation ports (y ~ -1.46..+1.46 on Deck 3)
      if (inAirbagWin && (j === 8 || j === 9 || j === 26 || j === 27)) {
        hullIsHole[i][j] = true;
        addWindowQuadAndCheeks(i00, i10, i11, i01);
        continue;
      }

      outerIndices.push(i00, i10, i11, i00, i11, i01);
      innerIndices.push(i00, i11, i10, i00, i01, i11);
    }
  }

  const outerHullGeo = regGeo(new THREE.BufferGeometry());
  outerHullGeo.setAttribute('position', new THREE.BufferAttribute(outerPos, 3));
  outerHullGeo.setAttribute('uv', new THREE.BufferAttribute(outerUv, 2));
  outerHullGeo.setIndex(outerIndices);
  outerHullGeo.computeVertexNormals();
  const outerHullMesh = new THREE.Mesh(outerHullGeo, flagshipHullMat);
  outerHullMesh.receiveShadow = true;
  root.add(outerHullMesh);

  const innerHullGeo = regGeo(new THREE.BufferGeometry());
  innerHullGeo.setAttribute('position', new THREE.BufferAttribute(innerPos, 3));
  innerHullGeo.setAttribute('uv', new THREE.BufferAttribute(innerUv, 2));
  innerHullGeo.setIndex(innerIndices);
  innerHullGeo.computeVertexNormals();
  const innerHullMesh = new THREE.Mesh(innerHullGeo, innerCanvasMat);
  innerHullMesh.receiveShadow = true;
  root.add(innerHullMesh);

  if (cheekPos.length > 0) {
    const cheekGeo = regGeo(new THREE.BufferGeometry());
    cheekGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(cheekPos), 3)
    );
    cheekGeo.setIndex(cheekIdx);
    cheekGeo.computeVertexNormals();
    const cheekMesh = new THREE.Mesh(cheekGeo, mats.agedBrass);
    root.add(cheekMesh);
  }

  const decksStaticGroup = new THREE.Group();
  root.add(decksStaticGroup);

  // 2. Duralumin Structural Ring-Girders & Longitudinal Framing inside Hull
  const ringZs = [
    -28, -23.5, -18.5, -14.8, -11.6, -8.4, -5.2, -2.0, 1.2, 4.4, 7.6, 10.8, 14.0,
    17.2, 20.4, 24.0, 28.0,
  ];
  for (const rz of ringZs) {
    const rr = hullProfileRadius(rz) - 0.25;
    if (rr < 2.4) continue;
    // Open-bottom arched ring frame spanning 270 deg around upper hull & promenade flanks
    const arcGeo = regGeo(new THREE.TorusGeometry(rr, 0.11, 6, 24, Math.PI * 1.44));
    const arcMesh = new THREE.Mesh(arcGeo, girderMat);
    arcMesh.position.set(0, 0, rz);
    arcMesh.rotation.z = -Math.PI * 0.22;
    decksStaticGroup.add(arcMesh);
  }

  // Longitudinal keel & dorsal aluminum spine girders
  for (const ang of [-0.95, -0.48, 0, 0.48, 0.95]) {
    const girderPts: THREE.Vector3[] = [];
    for (let z = -30; z <= 30; z += 4) {
      const rr = hullProfileRadius(z) - 0.28;
      girderPts.push(new THREE.Vector3(rr * Math.sin(ang), rr * Math.cos(ang), z));
    }
    const gCurve = new THREE.CatmullRomCurve3(girderPts);
    const gTube = regGeo(new THREE.TubeGeometry(gCurve, 24, 0.08, 6, false));
    decksStaticGroup.add(new THREE.Mesh(gTube, girderMat));
  }

  // 3. Underslung Hollow Walkable Control & Observation Gondola (y = -11.00 .. -8.25)
  const gondolaGroup = new THREE.Group();
  root.add(gondolaGroup);

  const gondolaStaticGroup = new THREE.Group();
  gondolaGroup.add(gondolaStaticGroup);

  const G_FLOOR = -11.00;
  const G_CEIL = -8.25;

  // Gondola Floor Deck & Brass Underbody Trim
  const gFloorGeo = regGeo(new THREE.BoxGeometry(4.48, 0.24, 21.8));
  const gFloorMesh = new THREE.Mesh(gFloorGeo, mats.mahoganyWood);
  gFloorMesh.position.set(0, G_FLOOR - 0.12, 8.9);
  gondolaStaticGroup.add(gFloorMesh);

  // Lightweight exterior silhouette furniture/carpet (hidden when inside cabin)
  const basicLoungeGroup = new THREE.Group();
  gondolaGroup.add(basicLoungeGroup);

  // Fancy Art Deco interior furniture, coffee bar, and trim (ONLY rendered when inside cabin)
  const interiorDetailGroup = new THREE.Group();
  interiorDetailGroup.visible = false;
  gondolaGroup.add(interiorDetailGroup);

  const gCarpetGeo = regGeo(new THREE.BoxGeometry(1.75, 0.024, 15.8));
  const gCarpetMesh = new THREE.Mesh(gCarpetGeo, mats.hotelCarpet);
  gCarpetMesh.position.set(0, G_FLOOR + 0.012, 11.4);
  basicLoungeGroup.add(gCarpetMesh);

  const gTopTrimGeo = regGeo(new THREE.BoxGeometry(4.62, 0.22, 22.0));
  const gTopTrim = new THREE.Mesh(gTopTrimGeo, mats.agedBrass);
  gTopTrim.position.set(0, G_CEIL + 0.08, 8.9);
  // Only decorative rim outside hatch? Keep perimeter brass trim beams on Port/Stbd
  gTopTrim.scale.set(0.12, 1, 1);
  gTopTrim.position.set(-2.18, G_CEIL + 0.06, 8.9);
  const gTopTrimR = gTopTrim.clone();
  gTopTrimR.position.x = 2.18;
  gondolaStaticGroup.add(gTopTrim, gTopTrimR);

  // Gondola Side Lower Skirts (y = -11.12..-10.30) & Upper Headers (y = -8.80..-8.22)
  const gSkirtGeo = regGeo(new THREE.BoxGeometry(0.18, 0.84, 20.6));
  const gHeaderGeo = regGeo(new THREE.BoxGeometry(0.18, 0.58, 20.6));
  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(gSkirtGeo, mats.sootConcrete);
    skirt.position.set(side * 2.16, -10.72, 8.3);
    const header = new THREE.Mesh(gHeaderGeo, mats.sootConcrete);
    header.position.set(side * 2.16, -8.51, 8.3);
    const sillBrass = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.24, 0.07, 17.0)),
      mats.agedBrass
    );
    sillBrass.position.set(side * 2.14, -10.28, 9.6);
    gondolaStaticGroup.add(skirt, header, sillBrass);

    // Solid aft flank panel beside stairwell (z = -2.0 .. +1.6)
    const aftSide = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.18, 1.56, 3.6)),
      mats.sootConcrete
    );
    aftSide.position.set(side * 2.16, -9.55, -0.2);
    gondolaStaticGroup.add(aftSide);

    // Panoramic transparent side windows (z = +1.6 .. +17.8) with brass mullions
    const mullionZs = [1.7, 4.3, 6.9, 9.5, 12.1, 14.7, 17.3];
    const mullionGeo = regGeo(new THREE.BoxGeometry(0.20, 1.54, 0.24));
    for (const mz of mullionZs) {
      const mull = new THREE.Mesh(mullionGeo, mats.agedBrass);
      mull.position.set(side * 2.16, -9.55, mz);
      gondolaStaticGroup.add(mull);
    }

    const sideGlass = new THREE.Mesh(
      regGeo(new THREE.PlaneGeometry(15.6, 1.48)),
      glassMat
    );
    sideGlass.position.set(side * 2.16, -9.55, 9.5);
    sideGlass.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    sideGlass.renderOrder = 2;
    gondolaStaticGroup.add(sideGlass);
  }

  // Gondola Aft Bulkhead (z = -2.0)
  const aftWall = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(4.48, 2.95, 0.18)),
    mats.sootConcrete
  );
  aftWall.position.set(0, -9.62, -2.0);
  gondolaStaticGroup.add(aftWall);

  // Gondola Forward Observation Bridge Glass & Trim (z = +17.3 .. +19.8)
  const bowSkirt = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(4.48, 0.84, 2.2)),
    mats.sootConcrete
  );
  bowSkirt.position.set(0, -10.72, 18.7);
  const bowHeader = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(4.48, 0.58, 2.2)),
    mats.sootConcrete
  );
  bowHeader.position.set(0, -8.51, 18.7);
  gondolaStaticGroup.add(bowSkirt, bowHeader);

  for (const bx of [-2.12, -1.06, 1.06, 2.12]) {
    const bMull = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.20, 1.54, 0.20)),
      mats.agedBrass
    );
    bMull.position.set(bx, -9.55, 19.72);
    gondolaStaticGroup.add(bMull);
  }
  const bowGlass = new THREE.Mesh(
    regGeo(new THREE.PlaneGeometry(4.2, 1.48)),
    glassMat
  );
  bowGlass.position.set(0, -9.55, 19.72);
  bowGlass.renderOrder = 2;
  gondolaStaticGroup.add(bowGlass);

  // Side corner bow windows (z = 17.3 .. 19.7)
  for (const side of [-1, 1]) {
    const cornerGlass = new THREE.Mesh(
      regGeo(new THREE.PlaneGeometry(2.36, 1.48)),
      glassMat
    );
    cornerGlass.position.set(side * 2.16, -9.55, 18.5);
    cornerGlass.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    cornerGlass.renderOrder = 2;
    gondolaStaticGroup.add(cornerGlass);
  }

  // Gondola Ceiling Slabs (4 slabs leaving Stair 1 Hatch x:[-1.12,1.12], z:[-1.5,3.7] open!)
  const gCeilF = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(4.42, 0.16, 16.2)),
    mats.hotelPlasterGilt
  );
  gCeilF.position.set(0, G_CEIL, 11.8);
  const gCeilA = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(4.42, 0.16, 0.5)),
    mats.hotelPlasterGilt
  );
  gCeilA.position.set(0, G_CEIL, -1.75);
  const gCeilL = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(1.10, 0.16, 5.2)),
    mats.hotelPlasterGilt
  );
  gCeilL.position.set(-1.66, G_CEIL, 1.1);
  const gCeilR = gCeilL.clone();
  gCeilR.position.x = 1.66;
  gondolaStaticGroup.add(gCeilF, gCeilA, gCeilL, gCeilR);

  // Gondola Interior Art Deco Bridge Helm, Gauges, Telegraphs & Center Lounge Settees
  const helmBase = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(1.15, 0.92, 0.65)),
    mats.mahoganyWood
  );
  helmBase.position.set(0, G_FLOOR + 0.46, 18.2);
  const helmDial = new THREE.Mesh(
    regGeo(new THREE.PlaneGeometry(1.06, 0.40)),
    helmDialMat
  );
  helmDial.position.set(0, G_FLOOR + 0.94, 17.98);
  helmDial.rotation.x = -0.58;
  helmDial.rotation.y = Math.PI;
  const wheelRim = new THREE.Mesh(
    regGeo(new THREE.TorusGeometry(0.32, 0.035, 8, 16)),
    mats.agedBrass
  );
  wheelRim.position.set(0, G_FLOOR + 1.08, 17.78);
  const telegraphL = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.95, 10)),
    mats.agedBrass
  );
  telegraphL.position.set(-0.78, G_FLOOR + 0.48, 18.1);
  const telegraphR = telegraphL.clone();
  telegraphR.position.x = 0.78;
  gondolaStaticGroup.add(helmBase, helmDial, wheelRim, telegraphL, telegraphR);

  // Lightweight centerline settee silhouettes for exterior view only
  for (const sz of [8.7, 13.3]) {
    const base = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.96, 0.42, 2.0)),
      mats.velvetCrimson
    );
    base.position.set(0, G_FLOOR + 0.21, sz);
    const back = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.14, 0.56, 1.94)),
      mats.mahoganyWood
    );
    back.position.set(0, G_FLOOR + 0.62, sz);
    basicLoungeGroup.add(base, back);
  }

  // Playful Art Deco turquoise-prism pendant lamp centered over the front bridge controls
  const ctrlPendantStem = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.035, 0.045, 0.56, 8)),
    mats.agedBrass
  );
  ctrlPendantStem.position.set(0, G_CEIL - 0.34, 17.48);
  const ctrlPendantCrown = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.24, 0.14, 0.12, 8)),
    mats.agedBrass
  );
  ctrlPendantCrown.position.set(0, G_CEIL - 0.54, 17.48);
  const ctrlFunOrb = new THREE.Mesh(
    regGeo(new THREE.OctahedronGeometry(0.18, 1)),
    controlsFunLampMat
  );
  ctrlFunOrb.position.set(0, G_CEIL - 0.65, 17.48);
  const ctrlBrassRing = new THREE.Mesh(
    regGeo(new THREE.TorusGeometry(0.23, 0.025, 6, 12)),
    mats.agedBrass
  );
  ctrlBrassRing.rotation.x = Math.PI / 2;
  ctrlBrassRing.position.set(0, G_CEIL - 0.62, 17.48);
  gondolaStaticGroup.add(ctrlPendantStem, ctrlPendantCrown, ctrlFunOrb, ctrlBrassRing);

  // ============================================================================
  // FANCY CABIN DETAIL GROUP (only rendered while player is inside airship cabin)
  // ============================================================================

  // (a) Ornate Art Deco Patterned Carpet Runner & Brass Threshold Rods
  const detailCarpetMesh = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(1.86, 0.022, 15.2)),
    carpetDetailMat
  );
  detailCarpetMesh.position.set(0, G_FLOOR + 0.011, 11.4);
  interiorDetailGroup.add(detailCarpetMesh);
  for (const rodZ of [3.82, 17.68]) {
    const rod = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.02, 0.02, 1.88, 8)),
      mats.agedBrass
    );
    rod.rotation.z = Math.PI / 2;
    rod.position.set(0, G_FLOOR + 0.022, rodZ);
    interiorDetailGroup.add(rod);
  }

  // (b) Coffered Mahogany Ceiling Beams, Side Cornices & Bridge Sunburst Rosette
  const ceilBeamGeo = regGeo(new THREE.BoxGeometry(4.06, 0.12, 0.18));
  const ceilBeamBrassGeo = regGeo(new THREE.BoxGeometry(4.02, 0.025, 0.06));
  for (const bz of [4.3, 6.9, 9.5, 12.1, 14.7, 17.3]) {
    const beam = new THREE.Mesh(ceilBeamGeo, mats.mahoganyWood);
    beam.position.set(0, G_CEIL - 0.13, bz);
    const inlay = new THREE.Mesh(ceilBeamBrassGeo, mats.agedBrass);
    inlay.position.set(0, G_CEIL - 0.195, bz);
    interiorDetailGroup.add(beam, inlay);
  }
  const ceilRailGeo = regGeo(new THREE.BoxGeometry(0.14, 0.09, 15.4));
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(ceilRailGeo, mats.mahoganyWood);
    rail.position.set(side * 1.98, G_CEIL - 0.12, 11.6);
    interiorDetailGroup.add(rail);
  }
  const bridgeRosette = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.42, 0.48, 0.05, 8)),
    mats.agedBrass
  );
  bridgeRosette.position.set(0, G_CEIL - 0.095, 17.48);
  interiorDetailGroup.add(bridgeRosette);

  // (c) Fluted Mahogany Wainscoting Panels, Brass Dado Rails & Velvet Window Valances
  const wainscotPanelGeo = regGeo(new THREE.BoxGeometry(0.045, 0.52, 2.15));
  const dadoRailGeo = regGeo(new THREE.BoxGeometry(0.06, 0.045, 15.4));
  const innerPilasterGeo = regGeo(new THREE.BoxGeometry(0.06, 1.50, 0.12));
  const valanceGeo = regGeo(new THREE.BoxGeometry(0.08, 0.14, 2.34));
  const valanceTrimGeo = regGeo(new THREE.BoxGeometry(0.09, 0.025, 2.34));
  for (const side of [-1, 1]) {
    const dado = new THREE.Mesh(dadoRailGeo, mats.agedBrass);
    dado.position.set(side * 2.04, -10.33, 9.6);
    interiorDetailGroup.add(dado);

    for (const mz of [1.7, 4.3, 6.9, 9.5, 12.1, 14.7, 17.3]) {
      const pilaster = new THREE.Mesh(innerPilasterGeo, mats.mahoganyWood);
      pilaster.position.set(side * 2.04, -9.55, mz);
      interiorDetailGroup.add(pilaster);
    }
    for (const wz of [3.0, 5.6, 8.2, 10.8, 13.4, 16.0]) {
      // Skip port lower wainscoting directly behind the coffee bar body (z=5.6) to avoid overlap
      if (!(side === -1 && wz === 5.6)) {
        const panel = new THREE.Mesh(wainscotPanelGeo, mats.mahoganyWood);
        panel.position.set(side * 2.05, -10.66, wz);
        interiorDetailGroup.add(panel);
      }
      const valance = new THREE.Mesh(valanceGeo, tuftedVelvetMat);
      valance.position.set(side * 2.02, -8.84, wz);
      const vTrim = new THREE.Mesh(valanceTrimGeo, goldBrocadeMat);
      vTrim.position.set(side * 2.02, -8.91, wz);
      interiorDetailGroup.add(valance, vTrim);
    }
  }

  // (d) Framed Sky-Route Map & Brass Archway on Aft Bulkhead (z = -1.89)
  const mapFrame = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(1.52, 0.84, 0.06)),
    mats.mahoganyWood
  );
  mapFrame.position.set(0, -9.38, -1.88);
  const mapBrassTrim = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(1.42, 0.74, 0.075)),
    mats.agedBrass
  );
  mapBrassTrim.position.set(0, -9.38, -1.875);
  const mapFace = new THREE.Mesh(
    regGeo(new THREE.PlaneGeometry(1.34, 0.67)),
    skyMapMat
  );
  mapFace.position.set(0, -9.38, -1.835);
  interiorDetailGroup.add(mapFrame, mapBrassTrim, mapFace);

  // (e) Upgraded Forward Bridge Controls: Wheel Spokes, Steering Column, Gyro-Compass & Telegraphs
  const wheelHub = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 10)),
    mats.agedBrass
  );
  wheelHub.rotation.x = Math.PI / 2;
  wheelHub.position.set(0, G_FLOOR + 1.08, 17.78);
  interiorDetailGroup.add(wheelHub);
  const spokeGeo = regGeo(new THREE.CylinderGeometry(0.014, 0.018, 0.62, 6));
  for (let sp = 0; sp < 4; sp++) {
    const spoke = new THREE.Mesh(spokeGeo, mats.mahoganyWood);
    spoke.position.set(0, G_FLOOR + 1.08, 17.78);
    spoke.rotation.z = (sp / 4) * Math.PI;
    interiorDetailGroup.add(spoke);
  }
  const steerCol = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.045, 0.055, 0.42, 8)),
    mats.agedBrass
  );
  steerCol.rotation.x = Math.PI / 2 - 0.25;
  steerCol.position.set(0, G_FLOOR + 1.01, 17.95);
  interiorDetailGroup.add(steerCol);

  // Illuminated Gyro-Compass Binnacle ahead of the helm (z = 18.78)
  const binnacleCol = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.11, 0.16, 0.92, 10)),
    mats.mahoganyWood
  );
  binnacleCol.position.set(0, G_FLOOR + 0.46, 18.78);
  const binnacleBowl = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.18, 0.13, 0.18, 10)),
    mats.agedBrass
  );
  binnacleBowl.position.set(0, G_FLOOR + 0.98, 18.78);
  const binnacleDome = new THREE.Mesh(
    regGeo(new THREE.SphereGeometry(0.15, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5)),
    glassMat
  );
  binnacleDome.position.set(0, G_FLOOR + 1.07, 18.78);
  interiorDetailGroup.add(binnacleCol, binnacleBowl, binnacleDome);

  // Engine Order Telegraph Heads & Levers
  const teleHeadGeo = regGeo(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 10));
  teleHeadGeo.rotateZ(Math.PI / 2);
  const teleFaceGeo = regGeo(new THREE.CircleGeometry(0.115, 10));
  const teleLeverGeo = regGeo(new THREE.CylinderGeometry(0.012, 0.014, 0.24, 6));
  const teleKnobGeo = regGeo(new THREE.SphereGeometry(0.028, 6, 6));
  for (const side of [-1, 1]) {
    const tx = side * 0.78;
    const head = new THREE.Mesh(teleHeadGeo, mats.agedBrass);
    head.position.set(tx, G_FLOOR + 1.03, 18.1);
    const face = new THREE.Mesh(teleFaceGeo, porcelainMat);
    face.position.set(tx, G_FLOOR + 1.03, 18.145);
    const faceBack = new THREE.Mesh(teleFaceGeo, porcelainMat);
    faceBack.rotation.y = Math.PI;
    faceBack.position.set(tx, G_FLOOR + 1.03, 18.055);
    const lever = new THREE.Mesh(teleLeverGeo, mats.agedBrass);
    lever.position.set(tx + side * 0.06, G_FLOOR + 1.12, 18.13);
    lever.rotation.x = 0.42;
    const knob = new THREE.Mesh(teleKnobGeo, tuftedVelvetMat);
    knob.position.set(tx + side * 0.06, G_FLOOR + 1.22, 18.18);
    interiorDetailGroup.add(head, face, faceBack, lever, knob);
  }

  // (f) Sky-Café Coffee Bar (Port Side: x = -2.00 .. -1.00, z = 4.45 .. 6.55)
  const coffeeBarGroup = new THREE.Group();
  interiorDetailGroup.add(coffeeBarGroup);

  const barKick = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(0.88, 0.09, 2.02)),
    mats.agedBrass
  );
  barKick.position.set(-1.55, G_FLOOR + 0.045, 5.50);
  const barCabinet = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(0.94, 0.87, 2.08)),
    mats.mahoganyWood
  );
  barCabinet.position.set(-1.53, G_FLOOR + 0.525, 5.50);
  coffeeBarGroup.add(barKick, barCabinet);

  // Fluted Art Deco front pilasters & brass chevrons on cabin-facing bar apron
  const pilasterFrontGeo = regGeo(new THREE.BoxGeometry(0.05, 0.82, 0.14));
  const brassRibGeo = regGeo(new THREE.BoxGeometry(0.025, 0.78, 0.04));
  for (const pz of [4.62, 5.06, 5.50, 5.94, 6.38]) {
    const pWood = new THREE.Mesh(pilasterFrontGeo, mats.mahoganyWood);
    pWood.position.set(-1.045, G_FLOOR + 0.53, pz);
    const pBrass = new THREE.Mesh(brassRibGeo, mats.agedBrass);
    pBrass.position.set(-1.015, G_FLOOR + 0.53, pz);
    coffeeBarGroup.add(pWood, pBrass);
  }

  // Marble Bar Countertop & Brass Bullnose Rim
  const barCounterTop = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(1.06, 0.065, 2.18)),
    mats.lobbyMarble
  );
  barCounterTop.position.set(-1.48, G_FLOOR + 0.992, 5.50);
  barCounterTop.receiveShadow = true;
  const barCounterTrim = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(1.09, 0.04, 2.21)),
    mats.agedBrass
  );
  barCounterTrim.position.set(-1.48, G_FLOOR + 0.955, 5.50);
  coffeeBarGroup.add(barCounterTop, barCounterTrim);

  // Brass Footrail along Cabin Side of Coffee Bar
  const footRail = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.024, 0.024, 2.06, 10)),
    mats.agedBrass
  );
  footRail.rotation.x = Math.PI / 2;
  footRail.position.set(-0.92, G_FLOOR + 0.16, 5.50);
  coffeeBarGroup.add(footRail);
  for (const fz of [4.68, 5.50, 6.32]) {
    const fPost = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.02, 0.028, 0.16, 8)),
      mats.agedBrass
    );
    fPost.position.set(-0.92, G_FLOOR + 0.08, fz);
    const fArm = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.18, 8)),
      mats.agedBrass
    );
    fArm.rotation.z = Math.PI / 2;
    fArm.position.set(-1.00, G_FLOOR + 0.16, fz);
    coffeeBarGroup.add(fPost, fArm);
  }

  // 1934 Brass Espresso Machine on Coffee Bar (z = 5.52, x = -1.56)
  const barTopY = G_FLOOR + 1.025;
  const espGroup = new THREE.Group();
  espGroup.position.set(-1.56, barTopY, 5.52);
  coffeeBarGroup.add(espGroup);

  const espBase = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(0.36, 0.07, 0.44)),
    mats.agedBrass
  );
  espBase.position.set(0, 0.035, 0);
  const espBoiler = new THREE.Mesh(
    regGeo(
      new THREE.LatheGeometry(
        [
          new THREE.Vector2(0.01, 0),
          new THREE.Vector2(0.16, 0),
          new THREE.Vector2(0.16, 0.34),
          new THREE.Vector2(0.14, 0.41),
          new THREE.Vector2(0.08, 0.46),
          new THREE.Vector2(0.025, 0.49),
          new THREE.Vector2(0.045, 0.53),
          new THREE.Vector2(0.0, 0.56),
        ],
        10
      )
    ),
    mats.agedBrass
  );
  espBoiler.position.set(-0.02, 0.07, 0);
  const espBoilerRing = new THREE.Mesh(
    regGeo(new THREE.TorusGeometry(0.165, 0.015, 5, 10)),
    mats.mahoganyWood
  );
  espBoilerRing.rotation.x = Math.PI / 2;
  espBoilerRing.position.set(-0.02, 0.25, 0);
  espGroup.add(espBase, espBoiler, espBoilerRing);

  // Group heads, portafilters, steam wand & boiler pressure gauge
  for (const gz of [-0.09, 0.09]) {
    const gHead = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.04, 0.035, 0.10, 8)),
      mats.agedBrass
    );
    gHead.position.set(0.13, 0.22, gz);
    const handle = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(0.014, 0.018, 0.14, 6)),
      mats.mahoganyWood
    );
    handle.rotation.z = Math.PI / 2;
    handle.position.set(0.20, 0.19, gz);
    espGroup.add(gHead, handle);
  }
  const steamWand = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.008, 0.008, 0.18, 6)),
    mats.agedBrass
  );
  steamWand.rotation.z = -0.35;
  steamWand.position.set(0.13, 0.24, 0.18);
  const boilerGauge = new THREE.Mesh(
    regGeo(new THREE.CircleGeometry(0.042, 8)),
    porcelainMat
  );
  boilerGauge.rotation.y = Math.PI / 2;
  boilerGauge.position.set(0.145, 0.36, 0);
  espGroup.add(steamWand, boilerGauge);

  // Glass Pastry Cloche Stand & Golden Brioches (z = 4.86, x = -1.46)
  const clocheGroup = new THREE.Group();
  clocheGroup.position.set(-1.46, barTopY, 4.86);
  coffeeBarGroup.add(clocheGroup);

  const cakeFoot = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.04, 0.10, 0.09, 8)),
    mats.agedBrass
  );
  cakeFoot.position.y = 0.045;
  const cakePlate = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.18, 0.16, 0.025, 10)),
    porcelainMat
  );
  cakePlate.position.y = 0.10;
  clocheGroup.add(cakeFoot, cakePlate);

  const pastryGeo = regGeo(new THREE.TorusGeometry(0.038, 0.02, 5, 8, Math.PI * 1.35));
  for (let k = 0; k < 3; k++) {
    const ang = (k / 3) * Math.PI * 2;
    const pastry = new THREE.Mesh(pastryGeo, pastryGoldMat);
    pastry.rotation.x = Math.PI / 2;
    pastry.rotation.z = ang;
    pastry.position.set(Math.cos(ang) * 0.065, 0.125, Math.sin(ang) * 0.065);
    clocheGroup.add(pastry);
  }
  const clocheDome = new THREE.Mesh(
    regGeo(new THREE.SphereGeometry(0.165, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5)),
    glassMat
  );
  clocheDome.position.y = 0.11;
  clocheDome.renderOrder = 3;
  const clocheKnob = new THREE.Mesh(
    regGeo(new THREE.SphereGeometry(0.022, 6, 6)),
    mats.agedBrass
  );
  clocheKnob.position.y = 0.285;
  clocheGroup.add(clocheDome, clocheKnob);

  // Demitasse Cups, Saucers, Silver Sugar Pot & Easel Menu Board (z = 6.08 .. 6.38)
  const saucerGeo = regGeo(new THREE.CylinderGeometry(0.058, 0.036, 0.014, 8));
  const cupBodyGeo = regGeo(new THREE.CylinderGeometry(0.038, 0.028, 0.048, 8));
  const espressoDiscGeo = regGeo(new THREE.CircleGeometry(0.032, 8));
  espressoDiscGeo.rotateX(-Math.PI / 2);

  for (const [cx, cz] of [
    [-1.24, 6.02],
    [-1.40, 6.18],
  ]) {
    const s = new THREE.Mesh(saucerGeo, porcelainMat);
    s.position.set(cx, barTopY + 0.007, cz);
    const c = new THREE.Mesh(cupBodyGeo, porcelainMat);
    c.position.set(cx, barTopY + 0.036, cz);
    const e = new THREE.Mesh(espressoDiscGeo, coffeeDarkMat);
    e.position.set(cx, barTopY + 0.056, cz);
    coffeeBarGroup.add(s, c, e);
  }
  const menuBoard = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(0.025, 0.28, 0.24)),
    mats.agedBrass
  );
  menuBoard.position.set(-1.58, barTopY + 0.135, 6.34);
  menuBoard.rotation.z = -0.22;
  menuBoard.rotation.y = 0.28;
  const menuFace = new THREE.Mesh(
    regGeo(new THREE.PlaneGeometry(0.20, 0.24)),
    cafeMenuMat
  );
  menuFace.rotation.y = Math.PI / 2;
  menuFace.position.set(0.015, 0, 0);
  menuBoard.add(menuFace);
  coffeeBarGroup.add(menuBoard);

  // Two Velvet Swivel Barstools (x = -0.76, z = 5.02 & 5.98)
  const stoolFootGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.18, 0.07, 10));
  const stoolStemGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.04, 0.62, 8));
  const stoolRingGeo = regGeo(new THREE.TorusGeometry(0.15, 0.016, 5, 10));
  stoolRingGeo.rotateX(Math.PI / 2);
  const stoolRimGeo = regGeo(new THREE.CylinderGeometry(0.205, 0.195, 0.045, 10));
  const stoolSeatGeo = regGeo(new THREE.CylinderGeometry(0.195, 0.20, 0.095, 10));
  for (const stz of [5.02, 5.98]) {
    const stGroup = new THREE.Group();
    stGroup.position.set(-0.76, G_FLOOR, stz);
    const f = new THREE.Mesh(stoolFootGeo, mats.agedBrass);
    f.position.y = 0.035;
    const stem = new THREE.Mesh(stoolStemGeo, mats.agedBrass);
    stem.position.y = 0.38;
    const ring = new THREE.Mesh(stoolRingGeo, mats.agedBrass);
    ring.position.y = 0.24;
    const rim = new THREE.Mesh(stoolRimGeo, mats.mahoganyWood);
    rim.position.y = 0.69;
    const seat = new THREE.Mesh(stoolSeatGeo, tuftedVelvetMat);
    seat.position.y = 0.76;
    stGroup.add(f, stem, ring, rim, seat);
    coffeeBarGroup.add(stGroup);
  }

  // (g) Two Fancy Art Deco Double-Sided Salon Sofas (z = 8.7 & z = 13.3)
  const sofaFootGeo = regGeo(new THREE.CylinderGeometry(0.042, 0.024, 0.12, 6));
  const sofaPlinthGeo = regGeo(new THREE.BoxGeometry(0.98, 0.15, 2.02));
  const sofaPlinthTrimGeo = regGeo(new THREE.BoxGeometry(1.01, 0.03, 2.05));
  const sofaCushionGeo = regGeo(new THREE.BoxGeometry(0.42, 0.16, 0.58));
  const sofaBackSpineGeo = regGeo(new THREE.BoxGeometry(0.15, 0.66, 1.98));
  const sofaBackCrestGeo = regGeo(new THREE.BoxGeometry(0.17, 0.11, 1.32));
  const sofaBackRailGeo = regGeo(new THREE.BoxGeometry(0.18, 0.03, 1.96));
  const sofaBackTuftGeo = regGeo(new THREE.BoxGeometry(0.11, 0.44, 0.41));
  const sofaArmPanelGeo = regGeo(new THREE.BoxGeometry(0.98, 0.46, 0.14));
  const sofaArmRollGeo = regGeo(new THREE.CylinderGeometry(0.095, 0.095, 0.98, 8));
  sofaArmRollGeo.rotateZ(Math.PI / 2);
  const sofaArmInlayGeo = regGeo(new THREE.BoxGeometry(0.86, 0.30, 0.155));
  const pillowGeo = regGeo(new THREE.BoxGeometry(0.18, 0.22, 0.24));

  for (const sz of [8.7, 13.3]) {
    const sofa = new THREE.Group();
    sofa.position.set(0, G_FLOOR, sz);
    interiorDetailGroup.add(sofa);

    // 6 Turned Brass Flared Feet grounded flush at y = 0
    for (const fx of [-0.42, 0.42]) {
      for (const fz of [-0.90, 0, 0.90]) {
        const foot = new THREE.Mesh(sofaFootGeo, mats.agedBrass);
        foot.position.set(fx, 0.06, fz);
        sofa.add(foot);
      }
    }

    // Carved Mahogany Plinth & Gold Apron Trim
    const plinth = new THREE.Mesh(sofaPlinthGeo, mats.mahoganyWood);
    plinth.position.y = 0.19;
    const pTrim = new THREE.Mesh(sofaPlinthTrimGeo, mats.agedBrass);
    pTrim.position.y = 0.135;
    sofa.add(plinth, pTrim);

    // 6 Channel-Tufted Velvet Seat Cushions (3 Port, 3 Starboard)
    for (const cx of [-0.26, 0.26]) {
      for (const cz of [-0.61, 0, 0.61]) {
        const cushion = new THREE.Mesh(sofaCushionGeo, tuftedVelvetMat);
        cushion.position.set(cx, 0.345, cz);
        sofa.add(cushion);
      }
    }

    // Stepped Art Deco Backrest Spine + Sunburst Crest + Brass Rail
    const spine = new THREE.Mesh(sofaBackSpineGeo, mats.mahoganyWood);
    spine.position.y = 0.60;
    const crest = new THREE.Mesh(sofaBackCrestGeo, mats.mahoganyWood);
    crest.position.y = 0.96;
    const crestCap = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.19, 0.035, 0.68)),
      mats.agedBrass
    );
    crestCap.position.y = 1.025;
    const backRail = new THREE.Mesh(sofaBackRailGeo, mats.agedBrass);
    backRail.position.y = 0.89;
    sofa.add(spine, crest, crestCap, backRail);

    // Quilted Velvet Backrest Bolsters (4 per side)
    for (const bx of [-0.125, 0.125]) {
      for (const bz of [-0.675, -0.225, 0.225, 0.675]) {
        const tuft = new THREE.Mesh(sofaBackTuftGeo, tuftedVelvetMat);
        tuft.position.set(bx, 0.61, bz);
        sofa.add(tuft);
      }
    }

    // Rolled Wing Armrests & Brass Cheek Inlays at North & South Ends
    for (const az of [-0.94, 0.94]) {
      const armPanel = new THREE.Mesh(sofaArmPanelGeo, mats.mahoganyWood);
      armPanel.position.set(0, 0.36, az);
      const armInlay = new THREE.Mesh(sofaArmInlayGeo, mats.agedBrass);
      armInlay.position.set(0, 0.36, az);
      const armRoll = new THREE.Mesh(sofaArmRollGeo, tuftedVelvetMat);
      armRoll.position.set(0, 0.60, az);
      sofa.add(armPanel, armInlay, armRoll);
    }

    // Angled Silk Throw Pillows (Emerald Velvet & Gold Brocade)
    const pillowConfigs = [
      { x: -0.27, z: -0.73, rz: 0.28, rx: 0.32, mat: goldBrocadeMat },
      { x: 0.27, z: 0.73, rz: -0.28, rx: -0.32, mat: goldBrocadeMat },
      { x: -0.27, z: 0.73, rz: 0.24, rx: -0.28, mat: emeraldVelvetMat },
      { x: 0.27, z: -0.73, rz: -0.24, rx: 0.28, mat: emeraldVelvetMat },
    ];
    for (const pc of pillowConfigs) {
      const pil = new THREE.Mesh(pillowGeo, pc.mat);
      pil.position.set(pc.x, 0.51, pc.z);
      pil.rotation.set(pc.rx, 0, pc.rz);
      sofa.add(pil);
    }
  }

  // (h) Center Octagonal Inlaid Cocktail Salon Table (x = 0, z = 11.00)
  const tableGroup = new THREE.Group();
  tableGroup.position.set(0, G_FLOOR, 11.0);
  interiorDetailGroup.add(tableGroup);

  const tblFoot = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.10, 0.28, 0.08, 8)),
    mats.agedBrass
  );
  tblFoot.position.y = 0.04;
  const tblCol = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.085, 0.11, 0.44, 8)),
    mats.mahoganyWood
  );
  tblCol.position.y = 0.29;
  const tblApron = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.45, 0.41, 0.055, 8)),
    mats.mahoganyWood
  );
  tblApron.position.y = 0.52;
  const tblTop = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.44, 0.44, 0.035, 8)),
    mats.lobbyMarble
  );
  tblTop.position.y = 0.565;
  const tblTray = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.18, 0.16, 0.015, 10)),
    mats.agedBrass
  );
  tblTray.position.y = 0.59;
  tableGroup.add(tblFoot, tblCol, tblApron, tblTop, tblTray);

  for (const [tcx, tcz] of [
    [-0.07, -0.05],
    [0.07, 0.06],
  ]) {
    const tSaucer = new THREE.Mesh(saucerGeo, porcelainMat);
    tSaucer.position.set(tcx, 0.605, tcz);
    const tCup = new THREE.Mesh(cupBodyGeo, porcelainMat);
    tCup.position.set(tcx, 0.634, tcz);
    const tCoffee = new THREE.Mesh(espressoDiscGeo, coffeeDarkMat);
    tCoffee.position.set(tcx, 0.654, tcz);
    tableGroup.add(tSaucer, tCup, tCoffee);
  }
  const decanter = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.028, 0.065, 0.16, 8)),
    glassMat
  );
  decanter.position.set(0.16, 0.66, -0.14);
  decanter.renderOrder = 3;
  tableGroup.add(decanter);

  // (i) Three Fluted Brass Parlour Palm Planters in Cabin Corners
  const urnFootGeo = regGeo(new THREE.CylinderGeometry(0.09, 0.13, 0.12, 8));
  const urnBodyGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.11, 0.34, 10));
  const palmFrondGeo = regGeo(new THREE.PlaneGeometry(0.13, 0.52, 1, 1));
  palmFrondGeo.translate(0, 0.26, 0);
  for (const [px, pz] of [
    [1.76, 4.22],
    [-1.76, 19.15],
    [1.76, 19.15],
  ]) {
    const planter = new THREE.Group();
    planter.position.set(px, G_FLOOR, pz);
    const uf = new THREE.Mesh(urnFootGeo, mats.agedBrass);
    uf.position.y = 0.06;
    const ub = new THREE.Mesh(urnBodyGeo, mats.agedBrass);
    ub.position.y = 0.29;
    planter.add(uf, ub);
    for (let f = 0; f < 6; f++) {
      const ang = (f / 6) * Math.PI * 2;
      const frond = new THREE.Mesh(palmFrondGeo, palmLeafMat);
      frond.position.y = 0.44;
      frond.rotation.y = ang;
      frond.rotation.x = 0.55 + (f % 2) * 0.18;
      planter.add(frond);
    }
    interiorDetailGroup.add(planter);
  }

  // 4. Stair 1 (Gondola y=-11.00 at z=+3.6 -> Keel Promenade y=-6.00 at z=-1.4)
  const D2_Y = -6.00;
  const stair1Steps = 14;
  for (let s = 0; s < stair1Steps; s++) {
    const t = (s + 0.5) / stair1Steps;
    const sz = THREE.MathUtils.lerp(3.6, -1.4, t);
    const sy = THREE.MathUtils.lerp(G_FLOOR, D2_Y, (s + 1) / stair1Steps);
    const tread = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(1.92, 0.16, 0.44)),
      mats.mahoganyWood
    );
    tread.position.set(0, sy - 0.08, sz);
    const runner = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(1.25, 0.025, 0.40)),
      mats.hotelCarpet
    );
    runner.position.set(0, sy + 0.012, sz);
    decksStaticGroup.add(tread, runner);
  }
  const s1Len = Math.hypot(5.0, 5.0);
  const s1Angle = Math.atan2(5.0, 5.0);
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.08, 0.08, s1Len)),
      mats.agedBrass
    );
    rail.position.set(side * 1.02, (G_FLOOR + D2_Y) * 0.5 + 0.96, 1.1);
    rail.rotation.x = s1Angle;
    decksStaticGroup.add(rail);
  }

  // 5. Deck 2: Lower-Hull Promenade & Keel Catwalk (y = -6.00)
  const addDeckSlab = (
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    yTop: number,
    mat: THREE.Material
  ) => {
    const w = maxX - minX;
    const d = maxZ - minZ;
    const m = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w, 0.18, d)), mat);
    m.position.set((minX + maxX) * 0.5, yTop - 0.09, (minZ + maxZ) * 0.5);
    decksStaticGroup.add(m);
  };

  // Deck 2 Floor Slabs (open over Stair 1 well x:[-1.08,1.08], z:[-1.4,3.6], trimmed inside hull curve)
  addDeckSlab(-3.15, 3.15, -11.6, -1.4, D2_Y, mats.mahoganyWood);
  addDeckSlab(-4.18, -1.08, -1.4, 14.0, D2_Y, mats.mahoganyWood);
  addDeckSlab(1.08, 4.18, -1.4, 14.0, D2_Y, mats.mahoganyWood);
  addDeckSlab(-1.08, 1.08, 3.6, 14.0, D2_Y, mats.mahoganyWood);

  // Lateral Promenade Observation Wings trimmed cleanly inside the Lower-Hull inner liner
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.50, 0.16, 12.8)),
      mats.rustedIron
    );
    wing.position.set(side * 4.40, D2_Y - 0.08, 5.0);
    decksStaticGroup.add(wing);

    // Outer brass safety handrail along trimmed promenade edge
    const outerRail = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.07, 0.07, 12.7)),
      mats.agedBrass
    );
    outerRail.position.set(side * 4.48, D2_Y + 0.94, 5.0);
    decksStaticGroup.add(outerRail);
    for (const pz of [-1.2, 1.3, 3.8, 6.3, 8.8, 11.3]) {
      const post = new THREE.Mesh(
        regGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.94, 6)),
        mats.agedBrass
      );
      post.position.set(side * 4.48, D2_Y + 0.47, pz);
      decksStaticGroup.add(post);
    }
  }

  // Stair 1 Top Well Guardrails on Deck 2
  const addRailSegment = (x0: number, z0: number, x1: number, z1: number, y: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
    const bar = new THREE.Mesh(
      regGeo(
        new THREE.BoxGeometry(
          alongX ? len + 0.06 : 0.07,
          0.07,
          alongX ? 0.07 : len + 0.06
        )
      ),
      mats.agedBrass
    );
    bar.position.set((x0 + x1) * 0.5, y + 0.94, (z0 + z1) * 0.5);
    decksStaticGroup.add(bar);
    const steps = Math.max(2, Math.round(len / 1.2));
    for (let k = 0; k <= steps; k++) {
      const pt = k / steps;
      const p = new THREE.Mesh(
        regGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.94, 6)),
        mats.agedBrass
      );
      p.position.set(
        THREE.MathUtils.lerp(x0, x1, pt),
        y + 0.47,
        THREE.MathUtils.lerp(z0, z1, pt)
      );
      decksStaticGroup.add(p);
    }
  };
  addRailSegment(-1.08, -1.4, -1.08, 3.6, D2_Y);
  addRailSegment(1.08, -1.4, 1.08, 3.6, D2_Y);
  addRailSegment(-1.08, 3.6, 1.08, 3.6, D2_Y);
  // Aft & forward Deck 2 perimeter guardrails anchored cleanly on trimmed deck edges
  addRailSegment(-3.10, -11.5, 3.10, -11.5, D2_Y);
  addRailSegment(-4.12, 13.9, 4.12, 13.9, D2_Y);
  for (const side of [-1, 1]) {
    addRailSegment(side * 3.10, -11.5, side * 3.10, -1.4, D2_Y);
    addRailSegment(side * 3.10, -1.4, side * 4.48, -1.4, D2_Y);
    addRailSegment(side * 4.12, 11.35, side * 4.48, 11.35, D2_Y);
    addRailSegment(side * 4.12, 11.35, side * 4.12, 13.9, D2_Y);
  }

  // 6. Stair 2 (Deck 2 y=-6.00 at z=+12.2 -> Airbag Chamber y=-2.20 at z=+7.2)
  const D3_Y = -2.20;
  const stair2Steps = 12;
  for (let s = 0; s < stair2Steps; s++) {
    const t = (s + 0.5) / stair2Steps;
    const sz = THREE.MathUtils.lerp(12.2, 7.2, t);
    const sy = THREE.MathUtils.lerp(D2_Y, D3_Y, (s + 1) / stair2Steps);
    const tread = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(2.1, 0.14, 0.48)),
      mats.rustedIron
    );
    tread.position.set(0, sy - 0.07, sz);
    const edgeBrass = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(2.1, 0.03, 0.05)),
      mats.agedBrass
    );
    edgeBrass.position.set(0, sy + 0.01, sz + 0.21);
    decksStaticGroup.add(tread, edgeBrass);
  }
  const s2Len = Math.hypot(5.0, D3_Y - D2_Y);
  const s2Angle = Math.atan2(D3_Y - D2_Y, 5.0);
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(
      regGeo(new THREE.BoxGeometry(0.08, 0.08, s2Len)),
      mats.agedBrass
    );
    rail.position.set(side * 1.08, (D2_Y + D3_Y) * 0.5 + 0.94, 9.7);
    rail.rotation.x = s2Angle;
    decksStaticGroup.add(rail);
  }

  // 7. Deck 3: Accessible Hydrogen Airbag Chamber (y = -2.20, z = -7.6 .. +7.2)
  addDeckSlab(-3.3, 3.3, -7.6, 7.2, D3_Y, mats.rustedIron);
  // Central brass inspection grating runner
  const catwalkRunner = new THREE.Mesh(
    regGeo(new THREE.BoxGeometry(2.0, 0.025, 14.4)),
    mats.agedBrass
  );
  catwalkRunner.position.set(0, D3_Y + 0.012, -0.2);
  decksStaticGroup.add(catwalkRunner);

  // Wing observation catwalks extending out to the Mid-Hull Airbag Observation Ports!
  for (const wz of [-3.6, 2.8]) {
    addDeckSlab(-6.6, -3.3, wz - 1.25, wz + 1.25, D3_Y, mats.rustedIron);
    addDeckSlab(3.3, 6.6, wz - 1.25, wz + 1.25, D3_Y, mats.rustedIron);
    // Wing handrails
    for (const side of [-1, 1]) {
      addRailSegment(side * 3.3, wz - 1.2, side * 6.5, wz - 1.2, D3_Y);
      addRailSegment(side * 3.3, wz + 1.2, side * 6.5, wz + 1.2, D3_Y);
    }
  }
  // Airbag main catwalk guardrails (leaving wing portals open at z in [-4.8,-2.4] and [1.6,4.0], and stair at z=7.2)
  for (const side of [-1, 1]) {
    addRailSegment(side * 3.25, -7.5, side * 3.25, -4.8, D3_Y);
    addRailSegment(side * 3.25, -2.4, side * 3.25, 1.6, D3_Y);
    addRailSegment(side * 3.25, 4.0, side * 3.25, 7.1, D3_Y);
  }
  addRailSegment(-3.25, -7.5, 3.25, -7.5, D3_Y);
  addRailSegment(-3.25, 7.1, -1.1, 7.1, D3_Y);
  addRailSegment(1.1, 7.1, 3.25, 7.1, D3_Y);

  // Monumental Pressurized Hydrogen Airbag Gas Cells:
  // (a) Forward Gas Cell (z = +7.6 .. +34.5)
  const fwdBagPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const z = THREE.MathUtils.lerp(7.8, 34.5, t);
    const hullR = hullProfileRadius(z) - 0.55;
    const capFade = i === 0 ? 0.85 : i === 14 ? 0.1 : 1.0;
    fwdBagPts.push(new THREE.Vector2(Math.max(0.1, hullR * capFade), z));
  }
  const fwdBagGeo = regGeo(new THREE.LatheGeometry(fwdBagPts, 22));
  fwdBagGeo.rotateX(Math.PI / 2);
  const fwdBagMesh = new THREE.Mesh(fwdBagGeo, airbagMat);
  root.add(fwdBagMesh);

  // (b) Aft Gas Cell (z = -34.5 .. -7.8)
  const aftBagPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const z = THREE.MathUtils.lerp(-34.5, -7.8, t);
    const hullR = hullProfileRadius(z) - 0.55;
    const capFade = i === 0 ? 0.1 : i === 14 ? 0.85 : 1.0;
    aftBagPts.push(new THREE.Vector2(Math.max(0.1, hullR * capFade), z));
  }
  const aftBagGeo = regGeo(new THREE.LatheGeometry(aftBagPts, 22));
  aftBagGeo.rotateX(Math.PI / 2);
  const aftBagMesh = new THREE.Mesh(aftBagGeo, airbagMat);
  root.add(aftBagMesh);

  // (c) Walk-In Central Pressurized Airbag Canopy Vault (curving over & around Deck 3 at z = -7.6 .. +7.4)
  // Upper vaulted pressurized membrane arch suspended above the Airbag catwalk
  const vaultGeo = regGeo(
    new THREE.CylinderGeometry(5.6, 5.6, 15.0, 20, 4, true, Math.PI * 0.44, Math.PI * 1.12)
  );
  vaultGeo.rotateX(Math.PI / 2);
  const vaultMesh = new THREE.Mesh(vaultGeo, airbagMat);
  vaultMesh.position.set(0, 1.45, -0.1);
  root.add(vaultMesh);

  // Brass Gas-Cell Airlock Entrance Ring at top of Stair 2 (z = +7.3)
  const airlockArch = new THREE.Mesh(
    regGeo(new THREE.TorusGeometry(2.2, 0.16, 8, 20, Math.PI * 1.2)),
    mats.agedBrass
  );
  airlockArch.position.set(0, D3_Y + 0.9, 7.25);
  airlockArch.rotation.z = -Math.PI * 0.1;
  decksStaticGroup.add(airlockArch);

  // Pressure Gauge Manifolds & Valve Wheels inside the Airbag Chamber
  for (const gz of [-5.8, -0.4, 5.0]) {
    for (const side of [-1, 1]) {
      const stand = new THREE.Mesh(
        regGeo(new THREE.CylinderGeometry(0.14, 0.22, 1.25, 8)),
        mats.rustedIron
      );
      stand.position.set(side * 2.85, D3_Y + 0.625, gz);
      const wheel = new THREE.Mesh(
        regGeo(new THREE.TorusGeometry(0.22, 0.035, 6, 12)),
        mats.agedBrass
      );
      wheel.position.set(side * 2.68, D3_Y + 1.05, gz);
      wheel.rotation.y = Math.PI / 2;
      const pipe = new THREE.Mesh(
        regGeo(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6)),
        mats.agedBrass
      );
      pipe.position.set(side * 2.85, D3_Y + 2.1, gz);
      decksStaticGroup.add(stand, wheel, pipe);
    }
  }

  // Single dim industrial cage utility pendant hanging from the overhead airbag vault (0.65, 3.35, 0.40)
  const airbagUtilityBulbMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c3e1e,
      emissive: new THREE.Color(0xffb866),
      emissiveIntensity: 0.72,
      roughness: 0.35,
      metalness: 0.05,
    })
  );
  const utilityFlange = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.08, 8)),
    mats.rustedIron
  );
  utilityFlange.position.set(0.65, 6.98, 0.40);
  const utilityConduit = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.032, 0.032, 3.55, 6)),
    mats.rustedIron
  );
  utilityConduit.position.set(0.65, 5.22, 0.40);
  const utilityShade = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.10, 0.34, 0.20, 10)),
    mats.rustedIron
  );
  utilityShade.position.set(0.65, 3.46, 0.40);
  const utilityCageRing = new THREE.Mesh(
    regGeo(new THREE.TorusGeometry(0.16, 0.018, 5, 10)),
    mats.agedBrass
  );
  utilityCageRing.rotation.x = Math.PI / 2;
  utilityCageRing.position.set(0.65, 3.32, 0.40);
  const utilityBulb = new THREE.Mesh(
    regGeo(new THREE.SphereGeometry(0.11, 8, 8)),
    airbagUtilityBulbMat
  );
  utilityBulb.position.set(0.65, 3.34, 0.40);
  decksStaticGroup.add(utilityFlange, utilityConduit, utilityShade, utilityCageRing, utilityBulb);

  // Batch-merge static flagship meshes by material so cabin & hull render with minimal draw calls
  bakeGroupByMaterial(hullGlassStaticGroup, regGeo);
  bakeGroupByMaterial(gondolaStaticGroup, regGeo);
  bakeGroupByMaterial(basicLoungeGroup, regGeo);
  bakeGroupByMaterial(interiorDetailGroup, regGeo);
  bakeGroupByMaterial(decksStaticGroup, regGeo);

  // Reduced-brightness fill at front controls (only active when shadow volumes are disabled)
  const gondolaLamp = new THREE.PointLight(0x34f5d6, 0, 9.5, 1.85);
  gondolaLamp.position.set(0, -8.95, 17.48);
  root.add(gondolaLamp);

  // Fallback dim utility fill in airbag chamber (only active when shadow volumes are disabled)
  const airbagUtilityLamp = new THREE.PointLight(0xffc076, 0, 17.0, 1.85);
  airbagUtilityLamp.position.set(0.65, 3.30, 0.40);
  root.add(airbagUtilityLamp);

  // Gondola local shadow-casting boxes (used ONLY for lights on board the airship)
  const gondolaOccluderMatrices: THREE.Matrix4[] = [];
  const pushGondolaCaster = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) => {
    const m = new THREE.Matrix4();
    m.makeScale(sx, sy, sz);
    m.setPosition(cx, cy, cz);
    gondolaOccluderMatrices.push(m);
  };
  // Floor & Ceiling Slabs (leaving Stair 1 hatch x:[-1.11,1.11], z:[-1.5,3.7] open)
  pushGondolaCaster(0, G_FLOOR - 0.12, 8.9, 4.48, 0.24, 21.8);
  pushGondolaCaster(0, G_CEIL, 11.8, 4.42, 0.16, 16.2);
  pushGondolaCaster(0, G_CEIL, -1.75, 4.42, 0.16, 0.5);
  pushGondolaCaster(-1.66, G_CEIL, 1.1, 1.10, 0.16, 5.2);
  pushGondolaCaster(1.66, G_CEIL, 1.1, 1.10, 0.16, 5.2);
  // Port & Starboard Skirts, Headers, Aft Flanks, and Brass Window Mullions
  for (const side of [-1, 1]) {
    pushGondolaCaster(side * 2.16, -10.72, 8.3, 0.18, 0.84, 20.6);
    pushGondolaCaster(side * 2.16, -8.51, 8.3, 0.18, 0.58, 20.6);
    pushGondolaCaster(side * 2.16, -9.55, -0.2, 0.18, 1.56, 3.6);
    for (const mz of [1.7, 4.3, 6.9, 9.5, 12.1, 14.7, 17.3]) {
      pushGondolaCaster(side * 2.16, -9.55, mz, 0.20, 1.54, 0.24);
    }
  }
  // Aft Bulkhead, Bow Skirt/Header & Bow Mullions
  pushGondolaCaster(0, -9.62, -2.0, 4.48, 2.95, 0.18);
  pushGondolaCaster(0, -10.72, 18.7, 4.48, 0.84, 2.2);
  pushGondolaCaster(0, -8.51, 18.7, 4.48, 0.58, 2.2);
  for (const bx of [-2.12, -1.06, 1.06, 2.12]) {
    pushGondolaCaster(bx, -9.55, 19.72, 0.20, 1.54, 0.20);
  }
  // Gondola Interior Helm, Telegraphs, Binnacle, Planters, Coffee Bar, Table & Sofas
  pushGondolaCaster(0, G_FLOOR + 0.46, 18.2, 1.15, 0.92, 0.65);
  pushGondolaCaster(-0.78, G_FLOOR + 0.48, 18.1, 0.24, 0.95, 0.24);
  pushGondolaCaster(0.78, G_FLOOR + 0.48, 18.1, 0.24, 0.95, 0.24);
  pushGondolaCaster(0, G_FLOOR + 0.55, 18.78, 0.32, 1.10, 0.32);
  for (const [px, pz] of [
    [1.76, 4.22],
    [-1.76, 19.15],
    [1.76, 19.15],
  ]) {
    pushGondolaCaster(px, G_FLOOR + 0.32, pz, 0.34, 0.64, 0.34);
  }
  pushGondolaCaster(-1.53, G_FLOOR + 0.48, 5.50, 0.94, 0.96, 2.08);
  pushGondolaCaster(-1.48, G_FLOOR + 0.986, 5.50, 1.02, 0.056, 2.14);
  pushGondolaCaster(-0.92, G_FLOOR + 0.16, 5.50, 0.06, 0.06, 2.06);
  for (const fz of [4.68, 5.50, 6.32]) {
    pushGondolaCaster(-0.92, G_FLOOR + 0.08, fz, 0.06, 0.16, 0.06);
  }
  pushGondolaCaster(-1.56, G_FLOOR + 1.30, 5.52, 0.36, 0.56, 0.44);
  pushGondolaCaster(-1.46, barTopY + 0.14, 4.86, 0.28, 0.29, 0.28);
  pushGondolaCaster(-1.24, barTopY + 0.03, 6.02, 0.09, 0.07, 0.09);
  pushGondolaCaster(-1.40, barTopY + 0.03, 6.18, 0.09, 0.07, 0.09);
  pushGondolaCaster(-1.58, barTopY + 0.13, 6.34, 0.10, 0.27, 0.24);
  pushGondolaCaster(-0.76, G_FLOOR + 0.40, 5.02, 0.38, 0.80, 0.38);
  pushGondolaCaster(-0.76, G_FLOOR + 0.40, 5.98, 0.38, 0.80, 0.38);
  pushGondolaCaster(0, G_FLOOR + 0.29, 11.0, 0.72, 0.58, 0.72);
  for (const sz of [8.7, 13.3]) {
    pushGondolaCaster(0, G_FLOOR + 0.21, sz, 0.96, 0.42, 2.0);
    pushGondolaCaster(0, G_FLOOR + 0.62, sz, 0.14, 0.56, 1.94);
  }

  // Upper Airship Interior Shadows (Stair 1, Promenade Deck 2, Stair 2, Airbag Chamber Deck 3) for player flashlight
  const interiorExtraOccluderMatrices: THREE.Matrix4[] = [];
  const pushInteriorCaster = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) => {
    const m = new THREE.Matrix4();
    m.makeScale(sx, sy, sz);
    m.setPosition(cx, cy, cz);
    interiorExtraOccluderMatrices.push(m);
  };
  // Stair 1 stepped blocks
  for (let s = 0; s < 5; s++) {
    const t = (s + 0.5) / 5;
    const sz = THREE.MathUtils.lerp(3.6, -1.4, t);
    const sy = THREE.MathUtils.lerp(G_FLOOR, D2_Y, (s + 1) / 5);
    pushInteriorCaster(0, sy - 0.32, sz, 1.92, 0.64, 1.05);
  }
  // Deck 2 Promenade floor slabs & observation wings (trimmed inside hull curve)
  pushInteriorCaster(0, D2_Y - 0.09, -6.5, 6.3, 0.18, 10.2);
  pushInteriorCaster(-2.63, D2_Y - 0.09, 6.3, 3.10, 0.18, 15.4);
  pushInteriorCaster(2.63, D2_Y - 0.09, 6.3, 3.10, 0.18, 15.4);
  pushInteriorCaster(0, D2_Y - 0.09, 8.8, 2.16, 0.18, 10.4);
  for (const side of [-1, 1]) {
    pushInteriorCaster(side * 4.40, D2_Y - 0.08, 5.0, 0.50, 0.16, 12.8);
    pushInteriorCaster(side * 4.48, D2_Y + 0.94, 5.0, 0.08, 0.08, 12.7);
    for (const pz of [-1.2, 1.3, 3.8, 6.3, 8.8, 11.3]) {
      pushInteriorCaster(side * 4.48, D2_Y + 0.47, pz, 0.08, 0.94, 0.08);
    }
    pushInteriorCaster(side * 1.08, D2_Y + 0.94, 1.1, 0.08, 0.08, 5.0);
    for (const pz of [-1.4, 0.25, 1.95, 3.6]) {
      pushInteriorCaster(side * 1.08, D2_Y + 0.47, pz, 0.08, 0.94, 0.08);
    }
  }
  pushInteriorCaster(0, D2_Y + 0.94, 3.6, 2.22, 0.08, 0.08);
  // Stair 2 stepped blocks
  for (let s = 0; s < 4; s++) {
    const t = (s + 0.5) / 4;
    const sz = THREE.MathUtils.lerp(12.2, 7.2, t);
    const sy = THREE.MathUtils.lerp(D2_Y, D3_Y, (s + 1) / 4);
    pushInteriorCaster(0, sy - 0.30, sz, 2.1, 0.60, 1.28);
  }
  // Deck 3 Airbag Chamber catwalk, observation alcoves & pressure manifolds
  pushInteriorCaster(0, D3_Y - 0.09, -0.2, 6.6, 0.18, 14.8);
  for (const wz of [-3.6, 2.8]) {
    pushInteriorCaster(-4.95, D3_Y - 0.09, wz, 3.3, 0.18, 2.5);
    pushInteriorCaster(4.95, D3_Y - 0.09, wz, 3.3, 0.18, 2.5);
  }
  for (const gz of [-5.8, -0.4, 5.0]) {
    for (const side of [-1, 1]) {
      pushInteriorCaster(side * 2.85, D3_Y + 0.625, gz, 0.40, 1.25, 0.40);
      pushInteriorCaster(side * 2.85, D3_Y + 1.65, gz, 0.28, 1.10, 0.36);
    }
  }

  // Exact Walkable Floors, Stairs & Collision Boxes (in ship-local coords before scaleFactor)
  const floors: HotelFloorSlab[] = [
    // Deck 1: Gondola
    { minX: -2.05, maxX: 2.05, minZ: -1.85, maxZ: 19.6, y: G_FLOOR },
    // Deck 2: Lower-Hull Promenade & Keel (leaving Stair 1 well x:[-1.08,1.08], z:[-1.4,3.6] open)
    { minX: -3.12, maxX: 3.12, minZ: -11.5, maxZ: -1.4, y: D2_Y },
    { minX: -4.60, maxX: -1.08, minZ: -1.4, maxZ: 11.4, y: D2_Y },
    { minX: 1.08, maxX: 4.60, minZ: -1.4, maxZ: 11.4, y: D2_Y },
    { minX: -4.15, maxX: -1.08, minZ: 11.4, maxZ: 14.0, y: D2_Y },
    { minX: 1.08, maxX: 4.15, minZ: 11.4, maxZ: 14.0, y: D2_Y },
    { minX: -1.08, maxX: 1.08, minZ: 3.6, maxZ: 14.0, y: D2_Y },
    // Deck 3: Airbag Chamber Axial Catwalk & Wing Observation Alcoves
    { minX: -3.25, maxX: 3.25, minZ: -7.5, maxZ: 7.2, y: D3_Y },
    { minX: -6.5, maxX: -3.25, minZ: -4.8, maxZ: -2.4, y: D3_Y },
    { minX: 3.25, maxX: 6.5, minZ: -4.8, maxZ: -2.4, y: D3_Y },
    { minX: -6.5, maxX: -3.25, minZ: 1.6, maxZ: 4.0, y: D3_Y },
    { minX: 3.25, maxX: 6.5, minZ: 1.6, maxZ: 4.0, y: D3_Y },
  ];

  const stairs: HotelStairFlight[] = [
    // Stair 1: Gondola (+3.6) -> Deck 2 (-1.4)
    {
      minX: -0.96,
      maxX: 0.96,
      minZ: -1.4,
      maxZ: 3.6,
      axis: 'z',
      dir: -1,
      yLow: G_FLOOR,
      yHigh: D2_Y,
    },
    // Stair 2: Deck 2 (+12.2) -> Airbag Chamber (+7.2)
    {
      minX: -1.05,
      maxX: 1.05,
      minZ: 7.2,
      maxZ: 12.2,
      axis: 'z',
      dir: -1,
      yLow: D2_Y,
      yHigh: D3_Y,
    },
  ];

  const colliders: CollisionBox[] = [
    // Gondola perimeter walls
    { minX: -2.4, maxX: -2.02, minZ: -2.2, maxZ: 20.0, minY: G_FLOOR, maxY: G_CEIL },
    { minX: 2.02, maxX: 2.4, minZ: -2.2, maxZ: 20.0, minY: G_FLOOR, maxY: G_CEIL },
    { minX: -2.4, maxX: 2.4, minZ: 19.55, maxZ: 20.1, minY: G_FLOOR, maxY: G_CEIL },
    { minX: -2.4, maxX: 2.4, minZ: -2.2, maxZ: -1.85, minY: G_FLOOR, maxY: G_CEIL },
    // Gondola interior helm, coffee bar & barstools, fancy sofas, cocktail table, binnacle & planters
    { minX: -0.92, maxX: 0.92, minZ: 17.7, maxZ: 18.95, minY: G_FLOOR, maxY: G_FLOOR + 1.5 },
    { minX: -2.08, maxX: -0.56, minZ: 4.40, maxZ: 6.60, minY: G_FLOOR, maxY: G_FLOOR + 1.4 },
    { minX: -0.52, maxX: 0.52, minZ: 7.65, maxZ: 9.75, minY: G_FLOOR, maxY: G_FLOOR + 1.2 },
    { minX: -0.45, maxX: 0.45, minZ: 10.55, maxZ: 11.45, minY: G_FLOOR, maxY: G_FLOOR + 1.1 },
    { minX: -0.52, maxX: 0.52, minZ: 12.25, maxZ: 14.35, minY: G_FLOOR, maxY: G_FLOOR + 1.2 },
    { minX: 1.54, maxX: 2.02, minZ: 4.00, maxZ: 4.46, minY: G_FLOOR, maxY: G_FLOOR + 1.2 },
    { minX: -2.02, maxX: -1.52, minZ: 18.92, maxZ: 19.55, minY: G_FLOOR, maxY: G_FLOOR + 1.2 },
    { minX: 1.52, maxX: 2.02, minZ: 18.92, maxZ: 19.55, minY: G_FLOOR, maxY: G_FLOOR + 1.2 },
    // Stair 1 side walls (keeps player entering cleanly at z=+3.6)
    { minX: -1.16, maxX: -0.98, minZ: -1.45, maxZ: 3.6, minY: G_FLOOR, maxY: D2_Y + 1.1 },
    { minX: 0.98, maxX: 1.16, minZ: -1.45, maxZ: 3.6, minY: G_FLOOR, maxY: D2_Y + 1.1 },
    { minX: -1.08, maxX: 1.08, minZ: 3.55, maxZ: 3.72, minY: D2_Y, maxY: D2_Y + 1.1 },
    // Deck 2 perimeter rails & end bounds
    { minX: -4.85, maxX: -4.42, minZ: -1.45, maxZ: 11.45, minY: D2_Y, maxY: D2_Y + 1.4 },
    { minX: 4.42, maxX: 4.85, minZ: -1.45, maxZ: 11.45, minY: D2_Y, maxY: D2_Y + 1.4 },
    { minX: -4.4, maxX: -4.08, minZ: 11.35, maxZ: 14.4, minY: D2_Y, maxY: D2_Y + 1.4 },
    { minX: 4.08, maxX: 4.4, minZ: 11.35, maxZ: 14.4, minY: D2_Y, maxY: D2_Y + 1.4 },
    { minX: -4.5, maxX: 4.5, minZ: -12.0, maxZ: -11.4, minY: D2_Y, maxY: D2_Y + 2.5 },
    { minX: -4.5, maxX: 4.5, minZ: 13.85, maxZ: 14.4, minY: D2_Y, maxY: D2_Y + 2.5 },
    { minX: -4.5, maxX: -3.08, minZ: -12.0, maxZ: -1.4, minY: D2_Y, maxY: D2_Y + 2.5 },
    { minX: 3.08, maxX: 4.5, minZ: -12.0, maxZ: -1.4, minY: D2_Y, maxY: D2_Y + 2.5 },
    // Stair 2 rails & well guard
    { minX: -1.22, maxX: -1.05, minZ: 7.2, maxZ: 12.2, minY: D2_Y, maxY: D3_Y + 1.1 },
    { minX: 1.05, maxX: 1.22, minZ: 7.2, maxZ: 12.2, minY: D2_Y, maxY: D3_Y + 1.1 },
    // Deck 3 (Airbag Chamber) end bulkheads & catwalk rails
    { minX: -6.8, maxX: 6.8, minZ: -7.8, maxZ: -7.45, minY: D3_Y, maxY: D3_Y + 2.5 },
    { minX: -6.8, maxX: -1.1, minZ: 7.05, maxZ: 7.45, minY: D3_Y, maxY: D3_Y + 2.5 },
    { minX: 1.1, maxX: 6.8, minZ: 7.05, maxZ: 7.45, minY: D3_Y, maxY: D3_Y + 2.5 },
    { minX: -3.45, maxX: -3.22, minZ: -7.6, maxZ: -4.8, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: -3.45, maxX: -3.22, minZ: -2.4, maxZ: 1.6, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: -3.45, maxX: -3.22, minZ: 4.0, maxZ: 7.2, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: 3.22, maxX: 3.45, minZ: -7.6, maxZ: -4.8, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: 3.22, maxX: 3.45, minZ: -2.4, maxZ: 1.6, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: 3.22, maxX: 3.45, minZ: 4.0, maxZ: 7.2, minY: D3_Y, maxY: D3_Y + 1.2 },
    // Airbag wing observation bay rails & hull glass boundary
    { minX: -6.8, maxX: -6.38, minZ: -5.0, maxZ: 4.2, minY: D3_Y, maxY: D3_Y + 2.5 },
    { minX: 6.38, maxX: 6.8, minZ: -5.0, maxZ: 4.2, minY: D3_Y, maxY: D3_Y + 2.5 },
    { minX: -6.6, maxX: -3.25, minZ: -5.0, maxZ: -4.78, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: -6.6, maxX: -3.25, minZ: -2.42, maxZ: -2.2, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: -6.6, maxX: -3.25, minZ: 1.4, maxZ: 1.62, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: -6.6, maxX: -3.25, minZ: 3.98, maxZ: 4.2, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: 3.25, maxX: 6.6, minZ: -5.0, maxZ: -4.78, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: 3.25, maxX: 6.6, minZ: -2.42, maxZ: -2.2, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: 3.25, maxX: 6.6, minZ: 1.4, maxZ: 1.62, minY: D3_Y, maxY: D3_Y + 1.2 },
    { minX: 3.25, maxX: 6.6, minZ: 3.98, maxZ: 4.2, minY: D3_Y, maxY: D3_Y + 1.2 },
  ];

  // Build closed 2-manifold Flagship Interior Shadow Volume Template (hull with window cutouts + gondola + decks + gas cells)
  const occPos: number[] = [];
  const occIdx: number[] = [];
  const hullVertsPerShell = ringCount * nTheta;
  for (let pass = 0; pass < 2; pass++) {
    const srcArr = pass === 0 ? outerPos : innerPos;
    for (let i = 0; i < ringCount; i++) {
      for (let j = 0; j < nTheta; j++) {
        const srcIdx = (i * colsPerRing + j) * 3;
        occPos.push(srcArr[srcIdx], srcArr[srcIdx + 1], srcArr[srcIdx + 2]);
      }
    }
  }
  const outerV = (i: number, j: number) => i * nTheta + (j % nTheta);
  const innerV = (i: number, j: number) => hullVertsPerShell + i * nTheta + (j % nTheta);

  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < nTheta; j++) {
      const jNext = (j + 1) % nTheta;
      const o00 = outerV(i, j);
      const o10 = outerV(i + 1, j);
      const o11 = outerV(i + 1, jNext);
      const o01 = outerV(i, jNext);
      const n00 = innerV(i, j);
      const n10 = innerV(i + 1, j);
      const n11 = innerV(i + 1, jNext);
      const n01 = innerV(i, jNext);

      if (!hullIsHole[i][j]) {
        occIdx.push(o00, o10, o11, o00, o11, o01);
        occIdx.push(n00, n11, n10, n00, n01, n11);
      } else {
        const jPrev = (j - 1 + nTheta) % nTheta;
        if (!hullIsHole[i][jPrev]) {
          occIdx.push(o00, o10, n10, o00, n10, n00);
        }
        if (i + 1 >= ringCount - 1 || !hullIsHole[i + 1][j]) {
          occIdx.push(o10, o11, n11, o10, n11, n10);
        }
        if (!hullIsHole[i][jNext]) {
          occIdx.push(o11, o01, n01, o11, n01, n11);
        }
        if (i - 1 < 0 || !hullIsHole[i - 1][j]) {
          occIdx.push(o01, o00, n00, o01, n00, n01);
        }
      }
    }
  }
  const lastHullRing = ringCount - 1;
  for (let j = 0; j < nTheta; j++) {
    const jNext = (j + 1) % nTheta;
    // Tail cap (-Z)
    occIdx.push(
      outerV(0, j), outerV(0, jNext), innerV(0, jNext),
      outerV(0, j), innerV(0, jNext), innerV(0, j)
    );
    // Nose cap (+Z)
    occIdx.push(
      outerV(lastHullRing, jNext), outerV(lastHullRing, j), innerV(lastHullRing, j),
      outerV(lastHullRing, jNext), innerV(lastHullRing, j), innerV(lastHullRing, jNext)
    );
  }

  // Closed Z-axis prisms for Forward & Aft Pressurized Hydrogen Gas Cells
  const appendLatheZClosed = (zList: number[], rList: number[], radialSegs = 10) => {
    const backPole = occPos.length / 3;
    occPos.push(0, 0, zList[0]);
    const ringBase = occPos.length / 3;
    for (let k = 0; k < zList.length; k++) {
      const z = zList[k];
      const rad = rList[k];
      for (let s = 0; s < radialSegs; s++) {
        const ang = (s / radialSegs) * Math.PI * 2;
        occPos.push(Math.sin(ang) * rad, Math.cos(ang) * rad, z);
      }
    }
    const frontPole = occPos.length / 3;
    occPos.push(0, 0, zList[zList.length - 1]);

    for (let s = 0; s < radialSegs; s++) {
      const sNext = (s + 1) % radialSegs;
      occIdx.push(backPole, ringBase + s, ringBase + sNext);
    }
    for (let k = 0; k < zList.length - 1; k++) {
      const r0 = ringBase + k * radialSegs;
      const r1 = ringBase + (k + 1) * radialSegs;
      for (let s = 0; s < radialSegs; s++) {
        const sNext = (s + 1) % radialSegs;
        const a0 = r0 + s;
        const a1 = r1 + s;
        const b1 = r1 + sNext;
        const b0 = r0 + sNext;
        occIdx.push(a0, a1, b1, a0, b1, b0);
      }
    }
    const lastR = ringBase + (zList.length - 1) * radialSegs;
    for (let s = 0; s < radialSegs; s++) {
      const sNext = (s + 1) % radialSegs;
      occIdx.push(frontPole, lastR + sNext, lastR + s);
    }
  };
  appendLatheZClosed(
    [7.8, 13.0, 20.0, 27.5, 34.0],
    [
      (hullProfileRadius(7.8) - 0.55) * 0.85,
      hullProfileRadius(13.0) - 0.55,
      hullProfileRadius(20.0) - 0.55,
      hullProfileRadius(27.5) - 0.55,
      (hullProfileRadius(34.0) - 0.55) * 0.45,
    ]
  );
  appendLatheZClosed(
    [-34.0, -27.5, -20.0, -13.0, -7.8],
    [
      (hullProfileRadius(-34.0) - 0.55) * 0.45,
      hullProfileRadius(-27.5) - 0.55,
      hullProfileRadius(-20.0) - 0.55,
      hullProfileRadius(-13.0) - 0.55,
      (hullProfileRadius(-7.8) - 0.55) * 0.85,
    ]
  );

  // Gondola, Promenade, Airbag Decks & Railings from exact local caster matrices
  for (const list of [gondolaOccluderMatrices, interiorExtraOccluderMatrices]) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i].elements;
      appendBoxToRaw(occPos, occIdx, e[0], e[5], e[10], e[12], e[13], e[14]);
    }
  }
  // Vertical brass window mullions along Lower-Hull Promenade bays
  for (const side of [-1, 1]) {
    for (const mz of [-8.4, -5.2, -2.0, 1.2, 4.4]) {
      appendBoxToRaw(occPos, occIdx, 0.45, 2.35, 0.16, side * 7.18, -4.15, mz);
    }
  }
  // Cruciform tail fins, aft keel & nose cap
  appendBoxToRaw(occPos, occIdx, 0.45, 7.2, 10.5, 0, 7.2, -halfLen + 11.5);
  appendBoxToRaw(occPos, occIdx, 0.45, 7.2, 10.5, 0, -7.2, -halfLen + 11.5);
  appendBoxToRaw(occPos, occIdx, 7.2, 0.45, 10.5, 7.2, 0, -halfLen + 11.5);
  appendBoxToRaw(occPos, occIdx, 7.2, 0.45, 10.5, -7.2, 0, -halfLen + 11.5);
  appendBoxToRaw(occPos, occIdx, 1.5, 0.95, 18.0, 0, -maxRadius * 0.91, -13.0);

  const interiorOccluderTemplate = buildOccluderTemplate(occPos, occIdx);

  return {
    floors,
    stairs,
    colliders,
    gondolaLamp,
    airbagUtilityLamp,
    gondolaOccluderMatrices,
    interiorExtraOccluderMatrices,
    interiorOccluderTemplate,
    interiorDetailGroup,
    basicLoungeGroup,
  };
}

function buildZeppelinModel(
  mats: MaterialLibrary,
  scaleFactor: number,
  isFlagship: boolean,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[],
  sharedTexs: THREE.Texture[]
): {
  group: THREE.Group;
  propellers: THREE.Object3D[];
  searchlightGroup: THREE.Group;
  navBeacon: THREE.Mesh;
  walkLayout?: FlagshipWalkLayout;
} {
  const root = new THREE.Group();
  const propellers: THREE.Object3D[] = [];
  const halfLen = FLAGSHIP_HALF_LEN;
  const maxRadius = FLAGSHIP_MAX_RADIUS;
  let walkLayout: FlagshipWalkLayout | undefined;

  if (isFlagship) {
    walkLayout = buildFlagshipWalkableAirship(
      root,
      mats,
      sharedGeos,
      sharedMats,
      sharedTexs
    );
  } else {
    // Upper-altitude fleet ships keep lightweight solid Lathe hull + glowing windows
    const pts: THREE.Vector2[] = [];
    const steps = 22;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const y = (t - 0.5) * halfLen * 2;
      const profile =
        t === 0 || t === 1
          ? 0.001
          : Math.pow(Math.sin(t * Math.PI), 0.72) * (0.82 + 0.34 * t);
      pts.push(new THREE.Vector2(Math.max(0.05, profile * maxRadius), y));
    }
    const hullGeo = new THREE.LatheGeometry(pts, 28);
    hullGeo.rotateX(Math.PI / 2);
    sharedGeos.push(hullGeo);

    const hullMesh = new THREE.Mesh(hullGeo, mats.zeppelinHull);
    hullMesh.castShadow = false;
    hullMesh.receiveShadow = true;
    root.add(hullMesh);

    const gondolaGroup = new THREE.Group();
    gondolaGroup.position.set(0, -maxRadius - 1.35, 9);

    const gondolaBodyGeo = new THREE.BoxGeometry(3.8, 2.7, 17);
    sharedGeos.push(gondolaBodyGeo);
    gondolaGroup.add(new THREE.Mesh(gondolaBodyGeo, mats.sootConcrete));

    const trimGeo = new THREE.BoxGeometry(4.05, 0.25, 17.3);
    sharedGeos.push(trimGeo);
    const topTrim = new THREE.Mesh(trimGeo, mats.agedBrass);
    topTrim.position.y = 1.25;
    gondolaGroup.add(topTrim);

    const winGeo = new THREE.PlaneGeometry(1.55, 0.98);
    const winFrameGeo = new THREE.BoxGeometry(0.14, 1.16, 1.73);
    sharedGeos.push(winGeo, winFrameGeo);
    for (let i = -3; i <= 3; i++) {
      const wz = i * 2.25;
      const frameL = new THREE.Mesh(winFrameGeo, mats.agedBrass);
      frameL.position.set(-1.91, 0.16, wz);
      const wLeft = new THREE.Mesh(winGeo, mats.airshipWindowLit);
      wLeft.position.set(-1.99, 0.16, wz);
      wLeft.rotation.y = -Math.PI / 2;
      gondolaGroup.add(frameL, wLeft);

      const frameR = new THREE.Mesh(winFrameGeo, mats.agedBrass);
      frameR.position.set(1.91, 0.16, wz);
      const wRight = new THREE.Mesh(winGeo, mats.airshipWindowLit);
      wRight.position.set(1.99, 0.16, wz);
      wRight.rotation.y = Math.PI / 2;
      gondolaGroup.add(frameR, wRight);
    }

    const bowWinFrameGeo = new THREE.BoxGeometry(3.15, 1.24, 0.24);
    const bowWinGeo = new THREE.PlaneGeometry(2.9, 1.02);
    sharedGeos.push(bowWinFrameGeo, bowWinGeo);
    const bowFrame = new THREE.Mesh(bowWinFrameGeo, mats.agedBrass);
    bowFrame.position.set(0, 0.22, 8.48);
    const bowWin = new THREE.Mesh(bowWinGeo, mats.airshipWindowLit);
    bowWin.position.set(0, 0.22, 8.61);
    gondolaGroup.add(bowFrame, bowWin);

    root.add(gondolaGroup);

    const hullWinGeo = new THREE.PlaneGeometry(2.1, 0.92);
    const hullBezelGeo = new THREE.BoxGeometry(2.34, 1.14, 0.22);
    sharedGeos.push(hullWinGeo, hullBezelGeo);
    for (let i = 0; i < 8; i++) {
      const wz = 4.0 + (i - 3.5) * 3.5;
      const rAtZ = hullProfileRadius(wz);
      for (const side of [-1, 1]) {
        const bayHolder = new THREE.Group();
        bayHolder.position.set(side * rAtZ * 0.8, -rAtZ * 0.54, wz);
        bayHolder.rotation.y = side * (Math.PI / 2);
        const bezel = new THREE.Mesh(hullBezelGeo, mats.agedBrass);
        bezel.rotation.x = 0.52;
        const pane = new THREE.Mesh(hullWinGeo, mats.airshipWindowLit);
        pane.rotation.x = 0.52;
        pane.position.set(0, -0.06, 0.12);
        bayHolder.add(bezel, pane);
        root.add(bayHolder);
      }
    }
  }

  // 2. Mooring Nose Cone & Brass Bow Cap
  const noseGeo = new THREE.ConeGeometry(1.6, 4.2, 16);
  noseGeo.rotateX(Math.PI / 2);
  sharedGeos.push(noseGeo);
  const noseCone = new THREE.Mesh(noseGeo, mats.agedBrass);
  noseCone.position.set(0, 0, halfLen + 0.9);
  root.add(noseCone);

  // 3. Structural Belly Keel Spine (aft/forward segments outside flagship gondola)
  const keelGeo = new THREE.BoxGeometry(1.5, 0.95, isFlagship ? 18 : 46);
  sharedGeos.push(keelGeo);
  if (isFlagship) {
    const aftKeel = new THREE.Mesh(keelGeo, mats.rustedIron);
    aftKeel.position.set(0, -maxRadius * 0.91, -13);
    root.add(aftKeel);
  } else {
    const keel = new THREE.Mesh(keelGeo, mats.rustedIron);
    keel.position.set(0, -maxRadius * 0.88, 0);
    root.add(keel);
  }

  // 4. Cruciform Tail Stabilizers
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(13, 0);
  finShape.lineTo(11, 7.2);
  finShape.lineTo(3, 7.2);
  finShape.closePath();

  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.36,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.1,
    bevelSegments: 2,
  });
  finGeo.translate(-6.5, 0, -0.18);
  sharedGeos.push(finGeo);

  const finAngles = [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2];
  for (const ang of finAngles) {
    const fin = new THREE.Mesh(finGeo, mats.zeppelinFin);
    fin.rotation.y = Math.PI / 2;
    const holder = new THREE.Group();
    holder.rotation.z = ang;
    fin.position.set(0, 3.6, -halfLen + 11.5);
    holder.add(fin);
    root.add(holder);
  }

  // 5. Outrigger Engine Nacelles + Spinning Propellers
  const strutGeo = new THREE.CylinderGeometry(0.18, 0.24, 1.0, 8);
  strutGeo.rotateZ(Math.PI / 2);
  const nacelleGeo = new THREE.CapsuleGeometry(0.9, 2.6, 6, 12);
  nacelleGeo.rotateX(Math.PI / 2);
  const bladeGeo = new THREE.BoxGeometry(0.28, 3.6, 0.08);
  const hubGeo = new THREE.SphereGeometry(0.32, 10, 10);
  const nacellePortGeo = new THREE.PlaneGeometry(1.15, 0.38);
  sharedGeos.push(strutGeo, nacelleGeo, bladeGeo, hubGeo, nacellePortGeo);

  let floodStanchionGeo: THREE.BufferGeometry | null = null;
  let floodCowlGeo: THREE.BufferGeometry | null = null;
  let floodLensGeo: THREE.BufferGeometry | null = null;
  let floodLensMat: THREE.MeshStandardMaterial | null = null;
  if (isFlagship) {
    floodStanchionGeo = new THREE.CylinderGeometry(0.05, 0.06, 0.94, 8);
    floodCowlGeo = new THREE.CylinderGeometry(0.29, 0.18, 0.36, 12);
    floodCowlGeo.rotateX(Math.PI / 2);
    floodLensGeo = new THREE.CircleGeometry(0.24, 12);
    floodLensMat = new THREE.MeshStandardMaterial({
      color: 0x5c4222,
      emissive: new THREE.Color(0xffb866),
      emissiveIntensity: 0.85,
      roughness: 0.3,
      metalness: 0.1,
    });
    sharedGeos.push(floodStanchionGeo, floodCowlGeo, floodLensGeo);
    sharedMats.push(floodLensMat);
  }

  const engineStations = isFlagship ? [6, -12] : [-3];
  for (const ez of engineStations) {
    const isFrontEngine = ez > 0;
    const engineOutX = isFrontEngine ? 9.4 : 6.8;
    const engineY = -maxRadius * 0.72;
    for (const side of [-1, 1]) {
      const enginePos = new THREE.Vector3(side * engineOutX, engineY, ez);
      const innerX = side * 2.0;
      const innerY = -maxRadius * 0.56;
      const dx = enginePos.x - innerX;
      const dy = enginePos.y - innerY;
      const strut = new THREE.Mesh(strutGeo, mats.rustedIron);
      strut.position.set((innerX + enginePos.x) * 0.5, (innerY + enginePos.y) * 0.5, ez);
      strut.scale.set(Math.hypot(dx, dy), 1, 1);
      strut.rotation.z = Math.atan2(dy, dx);
      root.add(strut);

      const nacelle = new THREE.Mesh(nacelleGeo, mats.agedBrass);
      nacelle.position.copy(enginePos);
      root.add(nacelle);

      if (!isFlagship || isFrontEngine) {
        const portWin = new THREE.Mesh(nacellePortGeo, mats.airshipWindowLit);
        portWin.position.set(enginePos.x + side * 0.92, enginePos.y + 0.06, enginePos.z);
        portWin.rotation.y = side * (Math.PI / 2);
        root.add(portWin);
      }

      const propGroup = new THREE.Group();
      propGroup.position.set(enginePos.x, enginePos.y, enginePos.z - 2.1);
      propGroup.add(new THREE.Mesh(hubGeo, mats.agedBrass));

      const b1 = new THREE.Mesh(bladeGeo, mats.mahoganyWood);
      const b2 = new THREE.Mesh(bladeGeo, mats.mahoganyWood);
      b2.rotation.z = Math.PI / 2;
      propGroup.add(b1, b2);

      root.add(propGroup);
      propellers.push(propGroup);

      // On flagship forward nacelles (ez === 6), suspend cabin floodlamps beneath the engine pods
      if (isFlagship && ez > 0 && floodStanchionGeo && floodCowlGeo && floodLensGeo && floodLensMat) {
        const floodStanchion = new THREE.Mesh(floodStanchionGeo, mats.agedBrass);
        floodStanchion.position.set(enginePos.x, enginePos.y - 1.38, enginePos.z);

        const floodPod = new THREE.Group();
        floodPod.position.set(enginePos.x, -7.85, enginePos.z);
        const aimTarget = new THREE.Vector3(0, -10.70, 6.90);
        floodPod.lookAt(aimTarget);

        const cowl = new THREE.Mesh(floodCowlGeo, mats.agedBrass);
        const lens = new THREE.Mesh(floodLensGeo, floodLensMat);
        lens.position.z = 0.185;
        floodPod.add(cowl, lens);
        root.add(floodStanchion, floodPod);
      }
    }
  }

  // 6. Sweeping Volumetric Searchlight Cone beneath forward gondola
  const searchlightGroup = new THREE.Group();
  searchlightGroup.position.set(0, -maxRadius - 3.0, isFlagship ? 16 : 13.5);

  const beamLength = isFlagship ? 88 : 105;
  const beamGeo = new THREE.CylinderGeometry(
    0.45,
    isFlagship ? 18 : 16,
    beamLength,
    28,
    12,
    true
  );
  beamGeo.translate(0, -beamLength / 2, 0);
  sharedGeos.push(beamGeo);

  searchlightGroup.add(new THREE.Mesh(beamGeo, mats.searchlightBeam));
  root.add(searchlightGroup);

  // 7. Navigation Beacon Lights & Belly Running Lights
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff5a3c, fog: false });
  const greenMat = new THREE.MeshBasicMaterial({ color: 0x4de094, fog: false });
  const amberRunningMat = new THREE.MeshBasicMaterial({ color: 0xffcc70, fog: false });
  sharedMats.push(beaconMat, greenMat, amberRunningMat);

  const beaconGeo = new THREE.SphereGeometry(0.56, 8, 8);
  const floodLampGeo = new THREE.SphereGeometry(0.32, 8, 8);
  sharedGeos.push(beaconGeo, floodLampGeo);

  const navBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  navBeacon.position.set(0, maxRadius + 0.5, 2);
  if (isFlagship) {
    navBeacon.visible = false;
  } else {
    root.add(navBeacon);

    const portLamp = new THREE.Mesh(beaconGeo, beaconMat);
    portLamp.position.set(-maxRadius - 0.2, 0, 8);
    const stbdLamp = new THREE.Mesh(beaconGeo, greenMat);
    stbdLamp.position.set(maxRadius + 0.2, 0, 8);
    root.add(portLamp, stbdLamp);

    for (let lz = -16; lz <= 18; lz += 8.5) {
      const kl = new THREE.Mesh(floodLampGeo, amberRunningMat);
      kl.position.set(0, -maxRadius * 0.94, lz);
      root.add(kl);
    }
  }

  root.scale.setScalar(scaleFactor);

  return { group: root, propellers, searchlightGroup, navBeacon, walkLayout };
}

interface DistantOceanColossus {
  group: THREE.Group;
  shadowProxy: THREE.Group;
  halfLen: number;
  dockClamps: Array<{ z: number; y: number }>;
  spotUniforms: {
    uColSpotPos0: { value: THREE.Vector3 };
    uColSpotDir0: { value: THREE.Vector3 };
    uColSpotPos1: { value: THREE.Vector3 };
    uColSpotDir1: { value: THREE.Vector3 };
    uColCenterPos: { value: THREE.Vector3 };
    uColRightAxis: { value: THREE.Vector3 };
    uColInvMatrix: { value: THREE.Matrix4 };
    uColSpotColor: { value: THREE.Color };
    uBeamStrength: { value: number };
  };
  applySpotLightingToShuttle: (shuttleGroup: THREE.Group) => void;
  escorts: Array<{
    group: THREE.Group;
    beamMesh: THREE.Mesh;
    baseX: number;
    baseY: number;
    baseZ: number;
    sideSign: number;
    phase: number;
    currZ: number;
    currY: number;
    velZ: number;
    velY: number;
    goalZ: number;
    goalY: number;
    retargetTimer: number;
    sweepStiffness: number;
  }>;
}

const _colossusLampPos = new THREE.Vector3();
const _colossusTargetPos = new THREE.Vector3();
const _colossusShuttleLocal = new THREE.Vector3();
const _colossusBeamDir = new THREE.Vector3();
const _colossusZAxis = new THREE.Vector3(0, 0, 1);
const _shuttleDockWorld = new THREE.Vector3();
const _shuttleStageWorld = new THREE.Vector3();
const _shuttleAlignWorld = new THREE.Vector3();
const _shuttleUndockWorld = new THREE.Vector3();
const _shuttleColFwd = new THREE.Vector3();

function buildDistantOceanColossus(
  mats: MaterialLibrary,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[]
): DistantOceanColossus {
  const root = new THREE.Group();
  root.frustumCulled = false;

  const spotBeamLength = 600;
  const spotEndRadius = 99;
  const spotCosOuter = Math.cos(Math.atan2(spotEndRadius, spotBeamLength));
  const spotCosInner = Math.cos(Math.atan2(42, spotBeamLength));

  const spotOccMins: THREE.Vector3[] = Array.from({ length: 12 }, () => new THREE.Vector3(1e5, 1e5, 1e5));
  const spotOccMaxs: THREE.Vector3[] = Array.from({ length: 12 }, () => new THREE.Vector3(1e5, 1e5, 1e5));

  const spotUniforms = {
    uColSpotPos0: { value: new THREE.Vector3() },
    uColSpotDir0: { value: new THREE.Vector3(1, 0, 0) },
    uColSpotPos1: { value: new THREE.Vector3() },
    uColSpotDir1: { value: new THREE.Vector3(-1, 0, 0) },
    uColCenterPos: { value: new THREE.Vector3() },
    uColRightAxis: { value: new THREE.Vector3(1, 0, 0) },
    uColInvMatrix: { value: new THREE.Matrix4() },
    uColSpotColor: { value: new THREE.Color(0xfff0cc) },
    uBeamStrength: { value: 1.0 },
    uColSpotCosOuter: { value: spotCosOuter },
    uColSpotCosInner: { value: spotCosInner },
    uColSpotOccMin: { value: spotOccMins },
    uColSpotOccMax: { value: spotOccMaxs },
    uColMoonDir: { value: KEY_LIGHT_DIR },
  };

  // Inject real per-pixel physical spotlight illumination (N·L diffuse + satin sheen +
  // angular cone, distance attenuation, and analytic crane/gantry spotlight shadows)
  // plus stronger physical moonlight contrast (with subdued ambient fill) into cloned
  // core zeppelin MeshStandardMaterials without adding global Scene SpotLights.
  const applyColossusSpotLighting = (
    mat: THREE.MeshStandardMaterial,
    enforceCenterlineClip: boolean
  ): void => {
    const cacheKey = enforceCenterlineClip
      ? 'colossus_escort_spot_std_v5'
      : 'colossus_shuttle_spot_std_v5';
    mat.customProgramCacheKey = () => cacheKey;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uColSpotPos0 = spotUniforms.uColSpotPos0;
      shader.uniforms.uColSpotDir0 = spotUniforms.uColSpotDir0;
      shader.uniforms.uColSpotPos1 = spotUniforms.uColSpotPos1;
      shader.uniforms.uColSpotDir1 = spotUniforms.uColSpotDir1;
      shader.uniforms.uColCenterPos = spotUniforms.uColCenterPos;
      shader.uniforms.uColRightAxis = spotUniforms.uColRightAxis;
      shader.uniforms.uColInvMatrix = spotUniforms.uColInvMatrix;
      shader.uniforms.uColSpotColor = spotUniforms.uColSpotColor;
      shader.uniforms.uColSpotCosOuter = spotUniforms.uColSpotCosOuter;
      shader.uniforms.uColSpotCosInner = spotUniforms.uColSpotCosInner;
      shader.uniforms.uColSpotOccMin = spotUniforms.uColSpotOccMin;
      shader.uniforms.uColSpotOccMax = spotUniforms.uColSpotOccMax;
      shader.uniforms.uColMoonDir = spotUniforms.uColMoonDir;
      shader.uniforms.uColClipCenter = { value: enforceCenterlineClip ? 1.0 : 0.0 };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vColWorldPos;
          varying vec3 vColWorldNormal;`
        )
        .replace(
          '#include <fog_vertex>',
          `vec4 colWPos = modelMatrix * vec4( transformed, 1.0 );
          vColWorldPos = colWPos.xyz;
          vColWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
          #include <fog_vertex>`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uColSpotPos0;
          uniform vec3 uColSpotDir0;
          uniform vec3 uColSpotPos1;
          uniform vec3 uColSpotDir1;
          uniform vec3 uColCenterPos;
          uniform vec3 uColRightAxis;
          uniform mat4 uColInvMatrix;
          uniform vec3 uColSpotColor;
          uniform float uColSpotCosOuter;
          uniform float uColSpotCosInner;
          uniform vec3 uColSpotOccMin[12];
          uniform vec3 uColSpotOccMax[12];
          uniform vec3 uColMoonDir;
          uniform float uColClipCenter;
          varying vec3 vColWorldPos;
          varying vec3 vColWorldNormal;

          float colossusSpotShadow(vec3 wPos, vec3 spotPos) {
            vec3 ro = (uColInvMatrix * vec4(wPos, 1.0)).xyz;
            vec3 rl = (uColInvMatrix * vec4(spotPos, 1.0)).xyz;
            vec3 ray = rl - ro;
            float rayLen = length(ray);
            if (rayLen < 4.0) return 1.0;
            vec3 dir = ray / rayLen;
            vec3 invDir = 1.0 / (dir + vec3(
              abs(dir.x) < 1e-4 ? 1e-4 : 0.0,
              abs(dir.y) < 1e-4 ? 1e-4 : 0.0,
              abs(dir.z) < 1e-4 ? 1e-4 : 0.0
            ));
            for (int i = 0; i < 12; i++) {
              vec3 t1 = (uColSpotOccMin[i] - ro) * invDir;
              vec3 t2 = (uColSpotOccMax[i] - ro) * invDir;
              vec3 tMinV = min(t1, t2);
              vec3 tMaxV = max(t1, t2);
              float tNear = max(max(tMinV.x, tMinV.y), tMinV.z);
              float tFar = min(min(tMaxV.x, tMaxV.y), tMaxV.z);
              if (tFar > max(tNear, 2.2) && tNear < rayLen - 2.0) {
                return 0.16;
              }
            }
            return 1.0;
          }

          void addColossusSpot(
            vec3 spotPos,
            vec3 spotDir,
            float sideSign,
            vec3 wPos,
            vec3 wNorm,
            vec3 viewDirW,
            inout vec3 outDiff,
            inout vec3 outSpec
          ) {
            float centerFade = 1.0;
            if (uColClipCenter > 0.5) {
              // Cut off strictly at the Colossus centerline plane so light never projects through
              float signedSide = dot(wPos - uColCenterPos, uColRightAxis) * sideSign;
              if (signedSide <= 0.0) return;
              centerFade = smoothstep(0.0, 6.0, signedSide);
            }
            vec3 toLight = spotPos - wPos;
            float dist = length(toLight);
            float maxDist = uColClipCenter > 0.5 ? 660.0 : 880.0;
            // Skip self-illumination on the emitting escort and fade out past beam range
            if (dist < 22.0 || dist > maxDist) return;
            vec3 L = toLight / dist;
            float ndl = max(dot(wNorm, L), 0.0);
            if (ndl <= 0.0) return;
            float cosTheta = dot(-L, spotDir);
            float cone = smoothstep(uColSpotCosOuter, uColSpotCosInner, cosTheta);
            if (cone <= 0.0) return;
            float spotVis = uColClipCenter > 0.5 ? colossusSpotShadow(wPos, spotPos) : 1.0;
            float distK = uColClipCenter > 0.5 ? 0.000014 : 0.0000075;
            float distAtten = 1.0 / (1.0 + distK * dist * dist);
            float rangeFade = smoothstep(maxDist, maxDist * 0.72, dist);
            float atten = cone * centerFade * distAtten * rangeFade * spotVis;
            outDiff += uColSpotColor * (ndl * 3.8) * atten;
            vec3 H = normalize(L + viewDirW);
            float spec = pow(max(dot(wNorm, H), 0.0), 18.0);
            outSpec += uColSpotColor * (spec * 0.36 * ndl) * atten;
          }`
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          // Keep shadowed flanks/bellies deeply unlit by suppressing flat ambient fill,
          // and strengthen physical moonlight response along KEY_LIGHT_DIR.
          reflectedLight.indirectDiffuse *= 0.45;
          #if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
          vec3 colMoonViewDir = normalize( ( viewMatrix * vec4( uColMoonDir, 0.0 ) ).xyz );
          IncidentLight colMoonBoost;
          float colMoonAlign;
          #pragma unroll_loop_start
          for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
            colMoonAlign = step( 0.9, dot( directionalLights[ i ].direction, colMoonViewDir ) );
            getDirectionalLightInfo( directionalLights[ i ], colMoonBoost );
            colMoonBoost.color *= 1.25 * colMoonAlign;
            RE_Direct( colMoonBoost, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
          }
          #pragma unroll_loop_end
          #endif
          vec3 colN = normalize(vColWorldNormal);
          vec3 colV = normalize(cameraPosition - vColWorldPos);
          vec3 colSpotDiff = vec3(0.0);
          vec3 colSpotSpec = vec3(0.0);
          addColossusSpot(uColSpotPos0, uColSpotDir0, -1.0, vColWorldPos, colN, colV, colSpotDiff, colSpotSpec);
          addColossusSpot(uColSpotPos1, uColSpotDir1, 1.0, vColWorldPos, colN, colV, colSpotDiff, colSpotSpec);
          reflectedLight.directDiffuse += diffuseColor.rgb * colSpotDiff;
          reflectedLight.directSpecular += colSpotSpec;`
        );
    };
  };

  // Clone the core zeppelin materials (zeppelinHull, zeppelinFin, sootConcrete, rustedIron, agedBrass)
  // with fog: false, zero self-emissive glow, and minimal RoomEnvironment IBL so only moonlight
  // and the escort spotlights light the Colossus and its escorts.
  const cloneCoreZeppelinMat = (baseMat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    const cloned = baseMat.clone();
    cloned.fog = false;
    cloned.emissive.setHex(0x000000);
    cloned.emissiveMap = null;
    cloned.emissiveIntensity = 0;
    cloned.envMapIntensity = 0.04;
    applyColossusSpotLighting(cloned, true);
    sharedMats.push(cloned);
    return cloned;
  };
  const hullMat = cloneCoreZeppelinMat(mats.zeppelinHull);
  const finMat = cloneCoreZeppelinMat(mats.zeppelinFin);
  const gondolaMat = cloneCoreZeppelinMat(mats.sootConcrete);
  const ironMat = cloneCoreZeppelinMat(mats.rustedIron);
  const brassMat = cloneCoreZeppelinMat(mats.agedBrass);
  const gantryMat = new THREE.MeshStandardMaterial({
    color: 0x383e47,
    roughness: 0.74,
    metalness: 0.52,
    envMapIntensity: 0.04,
    fog: false,
  });
  applyColossusSpotLighting(gantryMat, true);
  sharedMats.push(gantryMat);

  // Allow the approaching shuttle airship's skin to receive moonlight & escort spotlights cleanly
  // all the way out to the Colossus without self-lighting or being washed out by city FogExp2.
  const applySpotLightingToShuttle = (shuttleGroup: THREE.Group): void => {
    const clonedMap = new Map<THREE.Material, THREE.Material>();
    shuttleGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const processMat = (m: THREE.Material): THREE.Material => {
        if (!(m instanceof THREE.MeshStandardMaterial)) {
          if ('fog' in m && (m as THREE.MeshBasicMaterial).fog === true) {
            let c = clonedMap.get(m);
            if (!c) {
              const otherClone = m.clone();
              (otherClone as THREE.MeshBasicMaterial).fog = false;
              sharedMats.push(otherClone);
              clonedMap.set(m, otherClone);
              c = otherClone;
            }
            return c;
          }
          return m;
        }
        let c = clonedMap.get(m);
        if (!c) {
          const stdClone = m.clone();
          stdClone.fog = false;
          if (m !== mats.airshipWindowLit) {
            stdClone.emissive.setHex(0x000000);
            stdClone.emissiveMap = null;
            stdClone.emissiveIntensity = 0;
            stdClone.envMapIntensity = 0.04;
            applyColossusSpotLighting(stdClone, false);
          }
          sharedMats.push(stdClone);
          clonedMap.set(m, stdClone);
          c = stdClone;
        }
        return c;
      };
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(processMat);
      } else {
        mesh.material = processMat(mesh.material);
      }
    });
  };

  const escortSpotLampMat = new THREE.MeshBasicMaterial({
    color: 0xffe8b0,
    fog: false,
  });
  const createSpotBeamMat = (sideSign: number): THREE.ShaderMaterial => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColInvMatrix: spotUniforms.uColInvMatrix,
        uSideSign: { value: sideSign },
        uBeamLength: { value: spotBeamLength },
        uBeamStrength: spotUniforms.uBeamStrength,
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = wPos.xyz;
          vec4 mvPos = viewMatrix * wPos;
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform mat4 uColInvMatrix;
        uniform float uSideSign;
        uniform float uBeamLength;
        uniform float uBeamStrength;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec3 vWorldPos;
        void main() {
          if (uBeamStrength <= 0.002) discard;
          // Cut off volumetric beam strictly at the Colossus centerline plane (x = 0) along the Colossus's hull span
          // so beams never project through the Colossus, while still reaching forward to track the shuttle airship.
          vec3 colLocal = (uColInvMatrix * vec4(vWorldPos, 1.0)).xyz;
          float signedSide = colLocal.x * uSideSign;
          float inHullSpan =
            smoothstep(410.0, 365.0, abs(colLocal.z)) *
            smoothstep(74.0, 48.0, abs(colLocal.y));
          if (inHullSpan > 0.5 && signedSide <= 0.0) discard;
          float centerFade = mix(1.0, smoothstep(0.0, 18.0, signedSide), inHullSpan);
          vec3 n = normalize(vNormalView);
          vec3 v = normalize(vViewPos);
          float edge = pow(abs(dot(n, v)), 1.9);
          // CylinderGeometry uv.y = 1 at lamp end (z=0), 0 at far end (z=uBeamLength)
          float distFromLamp = (1.0 - vUv.y) * uBeamLength;
          // Attenuate twice as fast in distance (2x effective range falloff) so the haze beam dissolves naturally in mid-air
          float distFade = 1.0 / (1.0 + 0.000072 * distFromLamp * distFromLamp);
          float airExtinction = smoothstep(260.0, 40.0, distFromLamp);
          float lampFade = smoothstep(1.0, 0.988, vUv.y);
          float alpha = edge * centerFade * distFade * airExtinction * lampFade * 0.14 * uBeamStrength;
          if (alpha <= 0.002) discard;
          vec3 col = vec3(0.95, 0.90, 0.74);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });
    sharedMats.push(mat);
    return mat;
  };
  sharedMats.push(escortSpotLampMat);

  const registerMesh = (mesh: THREE.Mesh): THREE.Mesh => {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    return mesh;
  };

  const scaleGeoUV = (geo: THREE.BufferGeometry, repeatU: number, repeatV: number): void => {
    const uvAttr = geo.attributes.uv as THREE.BufferAttribute | undefined;
    if (!uvAttr) return;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, uvAttr.getX(i) * repeatU, uvAttr.getY(i) * repeatV);
    }
    uvAttr.needsUpdate = true;
  };

  // Enormous Zeppelin: 5x diameter (maxRadius = 8.4 * 5 = 42m) & 10x length (halfLen = 38 * 10 = 380m)
  const colossusHalfLen = 38 * 10;
  const colossusMaxR = 8.4 * 5;
  const colossusRadialSegs = 24;
  const colossusRings = 22;

  const evalColossusRadius = (t: number): number => {
    if (t <= 0 || t >= 1) return 0.05;
    const profile = Math.pow(Math.sin(t * Math.PI), 0.72) * (0.82 + 0.34 * t);
    return Math.max(0.25, profile * colossusMaxR);
  };

  const hullPts: THREE.Vector2[] = [];
  for (let i = 0; i <= colossusRings; i++) {
    const t = i / colossusRings; // 0 = stern (-Z), 1 = nose (+Z)
    const z = (t - 0.5) * colossusHalfLen * 2;
    hullPts.push(new THREE.Vector2(evalColossusRadius(t), z));
  }
  const colossusHullGeo = new THREE.LatheGeometry(hullPts, colossusRadialSegs);
  colossusHullGeo.rotateX(Math.PI / 2); // local +Z is nose
  // Cut texture size in half (2x repeat in U and V) for finer panel detail across the 760m envelope
  scaleGeoUV(colossusHullGeo, 2, 2);
  sharedGeos.push(colossusHullGeo);
  root.add(registerMesh(new THREE.Mesh(colossusHullGeo, hullMat)));

  // Subtle structural iron ring around the widest mid-hull section
  const ringZ = colossusHalfLen * 0.14;
  const ringR = evalColossusRadius((ringZ / colossusHalfLen + 1) * 0.5);
  const ringGeo = new THREE.TorusGeometry(ringR * 1.004, 1.4, 6, colossusRadialSegs);
  scaleGeoUV(ringGeo, 2, 2);
  sharedGeos.push(ringGeo);
  const ringMesh = registerMesh(new THREE.Mesh(ringGeo, ironMat));
  ringMesh.position.set(0, 0, ringZ);
  root.add(ringMesh);

  // Compact aged brass nose cap & mooring cone at +Z
  const noseCapGeo = new THREE.ConeGeometry(colossusMaxR * 0.16, 14, 12);
  noseCapGeo.rotateX(Math.PI / 2);
  scaleGeoUV(noseCapGeo, 2, 2);
  sharedGeos.push(noseCapGeo);
  const noseCap = registerMesh(new THREE.Mesh(noseCapGeo, brassMat));
  noseCap.position.set(0, 0, colossusHalfLen - 3);
  root.add(noseCap);

  // Monumental brass Art Deco Trident protruding forward from the Colossus nose tip (single merged draw call)
  const tridentParts: THREE.BufferGeometry[] = [];
  const tridentMat4 = new THREE.Matrix4();
  const tridentQuat = new THREE.Quaternion();
  const tridentPos = new THREE.Vector3();
  const tridentScale = new THREE.Vector3(1, 1, 1);
  const tridentUp = new THREE.Vector3(0, 1, 0);
  const tridentDir = new THREE.Vector3();

  const pushTridentGeo = (
    raw: THREE.BufferGeometry,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (raw.index) raw.dispose();
    tridentQuat.setFromEuler(new THREE.Euler(rx, ry, rz));
    tridentPos.set(px, py, pz);
    tridentMat4.compose(tridentPos, tridentQuat, tridentScale);
    g.applyMatrix4(tridentMat4);
    tridentParts.push(g);
  };

  const pushTridentSeg = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    rBot: number,
    rTop: number,
    radialSegs = 8
  ) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return;
    tridentDir.set(dx / len, dy / len, dz / len);
    tridentQuat.setFromUnitVectors(tridentUp, tridentDir);
    tridentPos.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    tridentMat4.compose(tridentPos, tridentQuat, tridentScale);
    const raw = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs);
    const g = raw.toNonIndexed();
    raw.dispose();
    g.applyMatrix4(tridentMat4);
    tridentParts.push(g);
  };

  const tridentBaseZ = colossusHalfLen + 1;
  const tridentForkZ = colossusHalfLen + 24;
  const tridentOuterX = 11.5;
  const tridentOuterStartZ = tridentForkZ + 10;
  const tridentCenterTipZ = colossusHalfLen + 58;
  const tridentOuterTipZ = colossusHalfLen + 50;

  // Main central shaft + base & fork collars
  pushTridentSeg(0, 0, tridentBaseZ, 0, 0, tridentCenterTipZ - 11, 1.35, 0.9, 8);
  pushTridentGeo(new THREE.CylinderGeometry(2.1, 2.3, 2.2, 10), 0, 0, tridentBaseZ + 4, Math.PI / 2);
  pushTridentGeo(new THREE.CylinderGeometry(2.0, 2.0, 2.6, 10), 0, 0, tridentForkZ, Math.PI / 2);
  // Central spearhead + twin swept barbs
  pushTridentSeg(0, 0, tridentCenterTipZ - 11, 0, 0, tridentCenterTipZ, 1.95, 0.08, 8);
  for (const sgn of [-1, 1] as const) {
    pushTridentSeg(sgn * 0.9, 0, tridentCenterTipZ - 9.5, sgn * 3.1, 0, tridentCenterTipZ - 14.5, 0.55, 0.14, 6);
  }
  // Swept Art Deco fork arms + outer barbed prongs
  for (const sgn of [-1, 1] as const) {
    // Swept shoulder from central fork collar out to outer prong base
    pushTridentSeg(0, 0, tridentForkZ, sgn * 7.2, 0, tridentForkZ + 3.2, 1.15, 0.95, 8);
    pushTridentSeg(sgn * 7.2, 0, tridentForkZ + 3.2, sgn * tridentOuterX, 0, tridentOuterStartZ, 0.95, 0.82, 8);
    // Outer prong shaft
    pushTridentSeg(sgn * tridentOuterX, 0, tridentOuterStartZ, sgn * tridentOuterX, 0, tridentOuterTipZ - 9.5, 0.82, 0.68, 8);
    // Outer spearhead + outward barb
    pushTridentSeg(sgn * tridentOuterX, 0, tridentOuterTipZ - 9.5, sgn * tridentOuterX, 0, tridentOuterTipZ, 1.55, 0.08, 8);
    pushTridentSeg(
      sgn * (tridentOuterX + 0.6),
      0,
      tridentOuterTipZ - 8.2,
      sgn * (tridentOuterX + 2.6),
      0,
      tridentOuterTipZ - 12.6,
      0.46,
      0.12,
      6
    );
  }

  const mergedTridentGeo = mergeGeometries(tridentParts, false);
  for (let i = 0; i < tridentParts.length; i++) tridentParts[i].dispose();
  if (mergedTridentGeo) {
    scaleGeoUV(mergedTridentGeo, 2, 2);
    sharedGeos.push(mergedTridentGeo);
    root.add(registerMesh(new THREE.Mesh(mergedTridentGeo, brassMat)));
  }

  // 4 low-detail swept cruciform tail fins near stern (matching core zeppelinFin material)
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(105, 0);
  finShape.lineTo(72, 46);
  finShape.lineTo(6, 42);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 3.2,
    bevelEnabled: false,
    steps: 1,
  });
  finGeo.translate(0, 0, -1.6);
  // Orient shape's +X along +Z (forward) and +Y radially outward
  finGeo.rotateY(-Math.PI / 2);
  scaleGeoUV(finGeo, 0.04, 0.04);
  sharedGeos.push(finGeo);

  const finAngles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  for (let i = 0; i < finAngles.length; i++) {
    const fin = registerMesh(new THREE.Mesh(finGeo, finMat));
    fin.position.set(0, 0, -colossusHalfLen + 28);
    fin.rotation.z = finAngles[i];
    root.add(fin);
  }

  // Row of normal-sized airship gondolas (3.8 x 2.7 x 17, matching buildZeppelinModel) slung along the belly
  const gondolaGeo = new THREE.BoxGeometry(3.8, 2.7, 17);
  const gondolaTrimGeo = new THREE.BoxGeometry(4.05, 0.25, 17.3);
  sharedGeos.push(gondolaGeo, gondolaTrimGeo);
  const colossusGondolaSlots: Array<{ y: number; z: number }> = [];
  for (let gz = -180; gz <= 220; gz += 50) {
    const t = (gz / colossusHalfLen + 1) * 0.5;
    const rAtZ = evalColossusRadius(t);
    const gy = -rAtZ - 1.1;
    colossusGondolaSlots.push({ y: gy, z: gz });

    const gond = registerMesh(new THREE.Mesh(gondolaGeo, gondolaMat));
    gond.position.set(0, gy, gz);
    root.add(gond);

    const gTrim = registerMesh(new THREE.Mesh(gondolaTrimGeo, brassMat));
    gTrim.position.set(0, gy + 1.25, gz);
    root.add(gTrim);
  }

  // 4 simple low-detail flanking engine nacelles
  const nacelleGeo = new THREE.CylinderGeometry(4.2, 3.4, 28, 8);
  nacelleGeo.rotateX(Math.PI / 2);
  scaleGeoUV(nacelleGeo, 2, 2);
  sharedGeos.push(nacelleGeo);
  const nacellePositions: Array<[number, number, number]> = [
    [-colossusMaxR * 0.88, -18, 85],
    [colossusMaxR * 0.88, -18, 85],
    [-colossusMaxR * 0.82, -16, -95],
    [colossusMaxR * 0.82, -16, -95],
  ];
  for (let i = 0; i < nacellePositions.length; i++) {
    const [nx, ny, nz] = nacellePositions[i];
    const nac = registerMesh(new THREE.Mesh(nacelleGeo, ironMat));
    nac.position.set(nx, ny, nz);
    root.add(nac);
  }

  // Frugal merged dark-gray steel truss gantries & cargo cranes along the lower flanks and gondolas
  // (single draw call via mergeGeometries, ~1,900 tris total, casting both moonlight & spotlight shadows)
  const gantryParts: THREE.BufferGeometry[] = [];
  const gantryMat4 = new THREE.Matrix4();
  const gantryQuat = new THREE.Quaternion();
  const gantryPos = new THREE.Vector3();
  const gantryScale = new THREE.Vector3();
  const gantryDir = new THREE.Vector3();
  const gantryUp = new THREE.Vector3(0, 1, 0);

  const pushGantryBox = (
    w: number,
    h: number,
    d: number,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0 || ry !== 0 || rz !== 0) {
      gantryQuat.setFromEuler(new THREE.Euler(rx, ry, rz));
    } else {
      gantryQuat.identity();
    }
    gantryPos.set(px, py, pz);
    gantryScale.set(1, 1, 1);
    gantryMat4.compose(gantryPos, gantryQuat, gantryScale);
    g.applyMatrix4(gantryMat4);
    gantryParts.push(g);
  };

  const pushGantryStrut = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    thickX: number,
    thickZ: number
  ) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.1) return;
    gantryDir.set(dx / len, dy / len, dz / len);
    gantryQuat.setFromUnitVectors(gantryUp, gantryDir);
    gantryPos.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    gantryScale.set(1, 1, 1);
    gantryMat4.compose(gantryPos, gantryQuat, gantryScale);
    const g = new THREE.BoxGeometry(thickX, len, thickZ);
    g.applyMatrix4(gantryMat4);
    gantryParts.push(g);
  };

  const gantryShadowBoxes: Array<{
    w: number;
    h: number;
    d: number;
    x: number;
    y: number;
    z: number;
    rx?: number;
    rz?: number;
  }> = [];

  let spotOccIdx = 0;
  const registerSpotOcc = (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) => {
    if (spotOccIdx >= spotOccMins.length) return;
    spotOccMins[spotOccIdx].set(minX, minY, minZ);
    spotOccMaxs[spotOccIdx].set(maxX, maxY, maxZ);
    spotOccIdx++;
  };

  // Helper: lower-flank gantry deck coordinate at longitudinal station gz
  const getSideGantryPos = (side: -1 | 1, gz: number): [number, number] => {
    const r = evalColossusRadius((gz / colossusHalfLen + 1) * 0.5);
    return [side * (r * 0.86 + 3.8), -r * 0.62];
  };

  // 1. Port & Starboard lower-flank truss gantries (8 bays spanning z = -180..+220)
  for (const side of [-1, 1] as const) {
    let gMinX = Infinity, gMaxX = -Infinity, gMinY = Infinity, gMaxY = -Infinity;
    for (let i = 0; i < colossusGondolaSlots.length; i++) {
      const gz = colossusGondolaSlots[i].z;
      const [gx, gy] = getSideGantryPos(side, gz);
      const r = evalColossusRadius((gz / colossusHalfLen + 1) * 0.5);
      // Outrigger bracket tying gantry deck into the lower hull flank + vertical hanger
      pushGantryStrut(side * (r * 0.72), gy + 1.5, gz, gx, gy, gz, 1.2, 1.4);
      pushGantryStrut(gx, gy + 0.5, gz, gx - side * 2.5, gy + 11.0, gz, 1.1, 1.1);
      gMinX = Math.min(gMinX, gx - 2.0);
      gMaxX = Math.max(gMaxX, gx + 2.0);
      gMinY = Math.min(gMinY, gy - 3.6);
      gMaxY = Math.max(gMaxY, gy + 2.2);

      if (i + 1 < colossusGondolaSlots.length) {
        const gzNext = colossusGondolaSlots[i + 1].z;
        const [gxNext, gyNext] = getSideGantryPos(side, gzNext);
        // Upper & lower truss chords + alternating diagonal Warren brace
        pushGantryStrut(gx, gy, gz, gxNext, gyNext, gzNext, 1.4, 1.2);
        pushGantryStrut(gx, gy - 3.4, gz, gxNext, gyNext - 3.4, gzNext, 1.2, 1.1);
        if (i % 2 === 0) {
          pushGantryStrut(gx, gy, gz, gxNext, gyNext - 3.4, gzNext, 0.9, 0.9);
        } else {
          pushGantryStrut(gx, gy - 3.4, gz, gxNext, gyNext, gzNext, 0.9, 0.9);
        }
        // Moonlight shadow-volume box for every 2nd bay (compact 2-bay spans)
        if (i % 2 === 0) {
          gantryShadowBoxes.push({
            w: 3.4,
            h: 4.0,
            d: 96,
            x: (gx + gxNext) * 0.5,
            y: (gy + gyNext) * 0.5 - 1.7,
            z: (gz + gzNext) * 0.5 + 25,
          });
        }
      }
    }
    // Register full lower-side gantry girder as a spotlight shadow occluder (slots 0 & 1)
    registerSpotOcc(gMinX, gMinY, -182, gMaxX, gMaxY, 222);
  }

  // 2. Belly gondola keel truss spine + transverse trusses linking gondolas to side gantries
  for (let i = 0; i < colossusGondolaSlots.length; i++) {
    const slot = colossusGondolaSlots[i];
    // Gondola gantry saddle frame
    pushGantryBox(5.6, 1.1, 18.2, 0, slot.y + 1.55, slot.z);
    if (i + 1 < colossusGondolaSlots.length) {
      const next = colossusGondolaSlots[i + 1];
      // Twin longitudinal keel truss rails linking consecutive gondolas
      pushGantryStrut(-1.6, slot.y + 1.2, slot.z, -1.6, next.y + 1.2, next.z, 0.85, 0.85);
      pushGantryStrut(1.6, slot.y + 1.2, slot.z, 1.6, next.y + 1.2, next.z, 0.85, 0.85);
    }
    // Every other gondola gets transverse truss struts out to BOTH lower-side gantries
    if (i % 2 === 0) {
      for (const side of [-1, 1] as const) {
        const [gx, gy] = getSideGantryPos(side, slot.z);
        pushGantryStrut(side * 2.2, slot.y + 1.0, slot.z, gx, gy - 3.2, slot.z, 1.1, 1.1);
      }
    }
  }
  // Moonlight + spotlight occluder for the belly keel truss spine (slot 2)
  gantryShadowBoxes.push({ w: 4.4, h: 2.2, d: 400, x: 0, y: -colossusMaxR - 0.2, z: 20 });
  registerSpotOcc(-2.6, -colossusMaxR - 3.2, -185, 2.6, -colossusMaxR + 1.8, 225);

  // 3. Dark-gray cargo cranes along the lower-side gantries (4 port + 4 starboard)
  const craneZs = [-130, -30, 70, 170];
  for (const side of [-1, 1] as const) {
    for (let c = 0; c < craneZs.length; c++) {
      const czCrane = craneZs[c];
      const [gx, gy] = getSideGantryPos(side, czCrane);
      // Machinery house / pedestal on the gantry
      pushGantryBox(4.0, 3.4, 5.2, gx, gy + 1.7, czCrane);
      // Vertical crane mast tower
      const mastTopY = gy + 16.0;
      pushGantryBox(1.5, 14.5, 1.5, gx, gy + 8.8, czCrane);
      // Swept outward angled jib boom (slight alternating fore/aft slew for natural industrial silhouette)
      const slewZ = (c % 2 === 0 ? 1 : -1) * 7.5;
      const tipX = gx + side * 24.0;
      const tipY = gy + 18.5 + (c % 2) * 3.5;
      const tipZ = czCrane + slewZ;
      pushGantryStrut(gx, gy + 3.0, czCrane, tipX, tipY, tipZ, 1.3, 1.3);
      // Diagonal tie-back stay from mast peak to boom tip
      pushGantryStrut(gx, mastTopY, czCrane, tipX, tipY, tipZ, 0.65, 0.65);
      // Hanging hoist cable + heavy hook block
      const hookDrop = 14.5 + (c % 2) * 4.5;
      pushGantryStrut(tipX, tipY, tipZ, tipX, tipY - hookDrop, tipZ, 0.45, 0.45);
      pushGantryBox(2.2, 2.2, 2.2, tipX, tipY - hookDrop - 1.0, tipZ);

      // Moonlight shadow occluder boxes for crane mast + boom
      gantryShadowBoxes.push(
        { w: 4.0, h: 16.5, d: 5.2, x: gx, y: gy + 8.0, z: czCrane },
        { w: 22.0, h: 2.6, d: 3.2, x: (gx + tipX) * 0.5, y: (gy + 3.0 + tipY) * 0.5, z: (czCrane + tipZ) * 0.5, rz: side * 0.52 }
      );
      // Spotlight shadow AABB covering each crane mast + boom (slots 3..10)
      registerSpotOcc(
        Math.min(gx, tipX) - 2.0,
        gy - 1.5,
        Math.min(czCrane, tipZ) - 3.0,
        Math.max(gx, tipX) + 2.0,
        Math.max(mastTopY, tipY) + 1.5,
        Math.max(czCrane, tipZ) + 3.0
      );
    }
  }

  // 4. Compact dark-gray hoist davits / underbelly docking clamps slung beside alternating gondolas
  const dockClamps: Array<{ z: number; y: number }> = [];
  for (let c = 0; c < craneZs.length; c++) {
    const czDav = craneZs[c];
    const r = evalColossusRadius((czDav / colossusHalfLen + 1) * 0.5);
    const gy = -r - 1.1;
    // Cradle center for a docked shuttle (clears crossbeam at gy - 2.2 while framed by twin hanging clamp blocks at gy - 14.1)
    dockClamps.push({ z: czDav, y: gy - 15.0 });
    // Transverse hoist crossbeam under gondola + twin angled davit booms with hanging blocks
    pushGantryBox(14.5, 1.0, 1.2, 0, gy - 1.7, czDav);
    for (const side of [-1, 1] as const) {
      const tipX = side * 12.5;
      const tipY = gy - 7.5;
      pushGantryStrut(side * 6.5, gy - 1.7, czDav, tipX, tipY, czDav, 0.85, 0.85);
      pushGantryStrut(tipX, tipY, czDav, tipX, tipY - 6.0, czDav, 0.38, 0.38);
      pushGantryBox(1.4, 1.4, 1.4, tipX, tipY - 6.6, czDav);
    }
    gantryShadowBoxes.push({ w: 24.0, h: 2.2, d: 2.0, x: 0, y: gy - 3.8, z: czDav });
  }

  const mergedGantryGeo = mergeGeometries(gantryParts, false);
  for (let i = 0; i < gantryParts.length; i++) gantryParts[i].dispose();
  if (mergedGantryGeo) {
    sharedGeos.push(mergedGantryGeo);
    root.add(registerMesh(new THREE.Mesh(mergedGantryGeo, gantryMat)));
  }

  // Exact watertight shadow-volume occluder matching the Colossus hull, gondolas, fins, nacelles, gantries & cranes
  // so moonlight stencil shadow volumes accurately self-shade the Colossus.
  const colOccPos: number[] = [];
  const colOccIdx: number[] = [];
  const occRadial = 18;
  const occRings = 14;
  colOccPos.push(0, 0, -colossusHalfLen);
  for (let r = 1; r < occRings; r++) {
    const t = r / occRings;
    const z = (t - 0.5) * colossusHalfLen * 2;
    const rad = evalColossusRadius(t) * 0.992;
    for (let s = 0; s < occRadial; s++) {
      const ang = (s / occRadial) * Math.PI * 2;
      colOccPos.push(Math.cos(ang) * rad, Math.sin(ang) * rad, z);
    }
  }
  const occNosePole = colOccPos.length / 3;
  colOccPos.push(0, 0, colossusHalfLen + 4);
  for (let s = 0; s < occRadial; s++) {
    const next = (s + 1) % occRadial;
    colOccIdx.push(0, 1 + next, 1 + s);
  }
  for (let r = 0; r < occRings - 2; r++) {
    const r0 = 1 + r * occRadial;
    const r1 = 1 + (r + 1) * occRadial;
    for (let s = 0; s < occRadial; s++) {
      const next = (s + 1) % occRadial;
      const a0 = r0 + s;
      const b0 = r0 + next;
      const a1 = r1 + s;
      const b1 = r1 + next;
      colOccIdx.push(a0, b0, b1, a0, b1, a1);
    }
  }
  const occLastRing = 1 + (occRings - 2) * occRadial;
  for (let s = 0; s < occRadial; s++) {
    const next = (s + 1) % occRadial;
    colOccIdx.push(occLastRing + s, occLastRing + next, occNosePole);
  }
  // Watertight shadow occluders for the nose Trident (central shaft, fork crossbar, and outer prongs)
  appendBoxToRaw(
    colOccPos,
    colOccIdx,
    2.2,
    2.2,
    tridentCenterTipZ - tridentBaseZ,
    0,
    0,
    (tridentBaseZ + tridentCenterTipZ) * 0.5
  );
  appendBoxToRaw(colOccPos, colOccIdx, tridentOuterX * 2 + 1.6, 1.8, 3.0, 0, 0, tridentForkZ + 4.5);
  for (const sgn of [-1, 1] as const) {
    appendBoxToRaw(
      colOccPos,
      colOccIdx,
      1.6,
      1.6,
      tridentOuterTipZ - tridentOuterStartZ,
      sgn * tridentOuterX,
      0,
      (tridentOuterStartZ + tridentOuterTipZ) * 0.5
    );
  }
  for (let i = 0; i < colossusGondolaSlots.length; i++) {
    const slot = colossusGondolaSlots[i];
    appendBoxToRaw(colOccPos, colOccIdx, 3.8, 2.7, 17, 0, slot.y, slot.z);
  }
  appendBoxToRaw(colOccPos, colOccIdx, 3.2, 42, 86, 0, 22, -colossusHalfLen + 74);
  appendBoxToRaw(colOccPos, colOccIdx, 3.2, 42, 86, 0, -22, -colossusHalfLen + 74);
  appendBoxToRaw(colOccPos, colOccIdx, 42, 3.2, 86, 22, 0, -colossusHalfLen + 74);
  appendBoxToRaw(colOccPos, colOccIdx, 42, 3.2, 86, -22, 0, -colossusHalfLen + 74);
  for (let i = 0; i < nacellePositions.length; i++) {
    const [nx, ny, nz] = nacellePositions[i];
    appendBoxToRaw(colOccPos, colOccIdx, 7.6, 7.6, 28, nx, ny, nz);
  }
  for (let i = 0; i < gantryShadowBoxes.length; i++) {
    const b = gantryShadowBoxes[i];
    appendBoxToRaw(colOccPos, colOccIdx, b.w, b.h, b.d, b.x, b.y, b.z, b.rx ?? 0, b.rz ?? 0);
  }
  const colossusOccluderTemplate = buildOccluderTemplate(colOccPos, colOccIdx);

  const shadowProxy = new THREE.Group();
  shadowProxy.userData.fleetOpacity = 1.0;
  shadowProxy.userData.airshipEnabled = true;
  shadowProxy.userData.customTemplate = colossusOccluderTemplate;
  shadowProxy.userData.shadowExtrudeDist = 680;
  shadowProxy.userData.shadowSurfaceBias = 0.55;
  root.add(shadowProxy);

  // Two normal-sized, low-detail escort airships (halfLen = 38m, maxRadius = 8.4m)
  const escortHalfLen = 38;
  const escortMaxR = 8.4;
  const escortPts: THREE.Vector2[] = [];
  const escortSteps = 12;
  for (let i = 0; i <= escortSteps; i++) {
    const t = i / escortSteps;
    const u = t * 2 - 1;
    const rFactor =
      t < 0.55
        ? Math.pow(Math.sin((t / 0.55) * (Math.PI * 0.5)), 0.78)
        : Math.pow(Math.sin(((1 - t) / 0.45) * (Math.PI * 0.5)), 0.62);
    escortPts.push(new THREE.Vector2(Math.max(0.01, escortMaxR * rFactor), u * escortHalfLen));
  }
  const escortHullGeo = new THREE.LatheGeometry(escortPts, 12);
  escortHullGeo.rotateX(Math.PI / 2);
  const escortFinGeo = new THREE.BoxGeometry(0.8, 8.5, 13);
  const escortGondolaGeo = new THREE.BoxGeometry(3.4, 3.0, 19);
  const escortLampGeo = new THREE.SphereGeometry(0.85, 6, 6);
  // Volumetric spotlight cone along +Z (uv.y = 1 at lamp z=0, uv.y = 0 at z=600), matching real skin cone angle
  const spotBeamGeo = new THREE.CylinderGeometry(0.65, spotEndRadius, spotBeamLength, 16, 1, true);
  spotBeamGeo.rotateX(-Math.PI / 2);
  spotBeamGeo.translate(0, 0, spotBeamLength * 0.5);
  sharedGeos.push(
    escortHullGeo,
    escortFinGeo,
    escortGondolaGeo,
    escortLampGeo,
    spotBeamGeo
  );

  const escortSpecs = [
    {
      baseX: -145,
      baseY: -22,
      baseZ: 120,
      sideSign: -1,
      phase: 0.4,
      initZ: 90,
      initY: 12,
    },
    {
      baseX: 155,
      baseY: 26,
      baseZ: -85,
      sideSign: 1,
      phase: 3.1,
      initZ: -110,
      initY: -10,
    },
  ];
  const escorts: DistantOceanColossus['escorts'] = [];

  for (let i = 0; i < escortSpecs.length; i++) {
    const spec = escortSpecs[i];
    const eg = new THREE.Group();
    eg.frustumCulled = false;
    eg.position.set(spec.baseX, spec.baseY, spec.baseZ);
    eg.userData.fleetOpacity = 1.0;
    eg.userData.airshipEnabled = true;
    eg.userData.shadowExtrudeDist = 680;
    eg.userData.shadowSurfaceBias = 0.16;

    eg.add(registerMesh(new THREE.Mesh(escortHullGeo, hullMat)));

    for (let f = 0; f < 4; f++) {
      const eFin = registerMesh(new THREE.Mesh(escortFinGeo, finMat));
      const ang = (f * Math.PI) / 2;
      eFin.position.set(Math.sin(ang) * 4.5, Math.cos(ang) * 4.5, -escortHalfLen + 10);
      eFin.rotation.z = -ang;
      eg.add(eFin);
    }

    const eGond = registerMesh(new THREE.Mesh(escortGondolaGeo, gondolaMat));
    eGond.position.set(0, -escortMaxR - 1.1, 4);
    eg.add(eGond);

    const eLamp = registerMesh(new THREE.Mesh(escortLampGeo, escortSpotLampMat));
    eLamp.position.set(-spec.sideSign * 1.6, -escortMaxR - 1.4, 5.0);
    eg.add(eLamp);

    const beamMesh = registerMesh(new THREE.Mesh(spotBeamGeo, createSpotBeamMat(spec.sideSign)));
    beamMesh.renderOrder = 2;
    root.add(beamMesh);

    root.add(eg);
    escorts.push({
      group: eg,
      beamMesh,
      baseX: spec.baseX,
      baseY: spec.baseY,
      baseZ: spec.baseZ,
      sideSign: spec.sideSign,
      phase: spec.phase,
      currZ: spec.initZ,
      currY: spec.initY,
      velZ: 0,
      velY: 0,
      goalZ: spec.initZ,
      goalY: spec.initY,
      retargetTimer: 0.5 + i * 2.1,
      sweepStiffness: 0.75,
    });
  }

  return {
    group: root,
    shadowProxy,
    halfLen: colossusHalfLen,
    dockClamps,
    spotUniforms: {
      uColSpotPos0: spotUniforms.uColSpotPos0,
      uColSpotDir0: spotUniforms.uColSpotDir0,
      uColSpotPos1: spotUniforms.uColSpotPos1,
      uColSpotDir1: spotUniforms.uColSpotDir1,
      uColCenterPos: spotUniforms.uColCenterPos,
      uColRightAxis: spotUniforms.uColRightAxis,
      uColInvMatrix: spotUniforms.uColInvMatrix,
      uColSpotColor: spotUniforms.uColSpotColor,
      uBeamStrength: spotUniforms.uBeamStrength,
    },
    applySpotLightingToShuttle,
    escorts,
  };
}

export function createZeppelinFleet(mats: MaterialLibrary): ZeppelinFleet {
  const fleetGroup = new THREE.Group();
  const sharedGeos: THREE.BufferGeometry[] = [];
  const sharedMats: THREE.Material[] = [];
  const sharedTexs: THREE.Texture[] = [];

  const flightConfigs = [
    // Low-Altitude Flagship patrolling slowly & diagonally over open plaza squares
    {
      center: new THREE.Vector2(0, 0),
      radiusX: 12.5,
      radiusZ: 7.5,
      altitude: 41,
      angularSpeed: 0.021,
      phase: 0.35,
      scale: 1.18,
      isFlagship: true,
    },
    {
      center: new THREE.Vector2(-24, 18),
      radiusX: 142,
      radiusZ: 110,
      altitude: 118,
      angularSpeed: -0.031,
      phase: 2.4,
      scale: 1.24,
      isFlagship: false,
    },
  ];

  let flagshipLayout: FlagshipWalkLayout | null = null;

  const actors: ZeppelinActor[] = flightConfigs.map((cfg, idx) => {
    const model = buildZeppelinModel(
      mats,
      cfg.scale,
      cfg.isFlagship,
      sharedGeos,
      sharedMats,
      sharedTexs
    );
    if (model.walkLayout) {
      flagshipLayout = model.walkLayout;
    }
    fleetGroup.add(model.group);
    return {
      group: model.group,
      propellers: model.propellers,
      searchlightGroup: model.searchlightGroup,
      navBeacon: model.navBeacon,
      center: cfg.center,
      radiusX: cfg.radiusX,
      radiusZ: cfg.radiusZ,
      altitude: cfg.altitude,
      angularSpeed: cfg.angularSpeed,
      phase: cfg.phase,
      bobPhase: idx * 1.9,
      scaleFactor: cfg.scale,
      isFlagship: cfg.isFlagship,
    };
  });

  const ownedMatSet = new Set<THREE.Material>(sharedMats);
  const clonedGlobalMats = new Map<THREE.Material, THREE.Material>();
  const fleetUniqueMats = new Set<THREE.Material>();
  const disableMaterialFog = (mat: THREE.Material): void => {
    if ('fog' in mat && typeof (mat as THREE.MeshStandardMaterial).fog === 'boolean') {
      (mat as THREE.MeshStandardMaterial).fog = false;
    }
  };
  const ensureOwnedMat = (mat: THREE.Material): THREE.Material => {
    if (ownedMatSet.has(mat)) {
      disableMaterialFog(mat);
      fleetUniqueMats.add(mat);
      return mat;
    }
    let cloned = clonedGlobalMats.get(mat);
    if (!cloned) {
      cloned = mat.clone();
      disableMaterialFog(cloned);
      clonedGlobalMats.set(mat, cloned);
      ownedMatSet.add(cloned);
      sharedMats.push(cloned);
    }
    fleetUniqueMats.add(cloned);
    return cloned;
  };
  fleetGroup.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(ensureOwnedMat);
    } else {
      mesh.material = ensureOwnedMat(mesh.material);
    }
  });
  for (let i = 0; i < actors.length; i++) {
    actors[i].group.userData.fleetOpacity = 1.0;
  }

  type FleetFadeEntry =
    | {
        kind: 'shaderOpacity';
        mat: THREE.ShaderMaterial;
        baseOpacity: number;
      }
    | {
        kind: 'standard';
        mat: THREE.Material;
        baseOpacity: number;
        baseTransparent: boolean;
        baseEmissiveIntensity: number;
      };
  const fadeEntries: FleetFadeEntry[] = [];
  fleetUniqueMats.forEach((mat) => {
    if (
      mat instanceof THREE.ShaderMaterial &&
      mat.uniforms &&
      'uOpacity' in mat.uniforms
    ) {
      fadeEntries.push({
        kind: 'shaderOpacity',
        mat,
        baseOpacity: Number(mat.uniforms.uOpacity.value) || 0.14,
      });
    } else {
      const hasEmissive =
        'emissiveIntensity' in mat &&
        typeof (mat as THREE.MeshStandardMaterial).emissiveIntensity === 'number';
      fadeEntries.push({
        kind: 'standard',
        mat,
        baseOpacity: mat.opacity,
        baseTransparent: mat.transparent,
        baseEmissiveIntensity: hasEmissive
          ? (mat as THREE.MeshStandardMaterial).emissiveIntensity
          : -1,
      });
    }
  });

  // Courier airship flying back and forth between the ocean Colossus and the player's position.
  // Built after fadeEntries so its materials never fade out or disappear during fleet catch-up.
  const shuttleScale = 1.15;
  const shuttleModel = buildZeppelinModel(
    mats,
    shuttleScale,
    false,
    sharedGeos,
    sharedMats,
    sharedTexs
  );
  shuttleModel.group.userData.fleetOpacity = 1.0;
  shuttleModel.group.userData.shadowExtrudeDist = 480;
  fleetGroup.add(shuttleModel.group);
  actors.push({
    group: shuttleModel.group,
    propellers: shuttleModel.propellers,
    searchlightGroup: shuttleModel.searchlightGroup,
    navBeacon: shuttleModel.navBeacon,
    center: new THREE.Vector2(0, 0),
    radiusX: 0,
    radiusZ: 0,
    altitude: 96,
    angularSpeed: 0,
    phase: 0,
    bobPhase: 4.2,
    scaleFactor: shuttleScale,
    isFlagship: false,
    isColossusShuttle: true,
  });

  // Distant enormous ocean Zeppelin + 2 normal-sized low-detail escorts:
  // Added after fadeEntries so they are unaffected by local fleet catch-up fades.
  const oceanColossus = buildDistantOceanColossus(mats, sharedGeos, sharedMats);
  oceanColossus.applySpotLightingToShuttle(shuttleModel.group);
  fleetGroup.add(oceanColossus.group);

  let lastAppliedOpacity = 1.0;
  const applyFleetOpacity = (alpha: number): void => {
    const clamped = THREE.MathUtils.clamp(alpha, 0, 1);
    if (Math.abs(clamped - lastAppliedOpacity) <= 1e-4) return;
    lastAppliedOpacity = clamped;
    for (let i = 0; i < actors.length; i++) {
      if (actors[i].isColossusShuttle) continue;
      actors[i].group.userData.fleetOpacity = clamped;
    }
    for (let i = 0; i < fadeEntries.length; i++) {
      const entry = fadeEntries[i];
      if (entry.kind === 'shaderOpacity') {
        entry.mat.uniforms.uOpacity.value = entry.baseOpacity * clamped;
      } else {
        entry.mat.opacity = entry.baseOpacity * clamped;
        const nextTransparent = entry.baseTransparent || clamped < 0.999;
        if (entry.mat.transparent !== nextTransparent) {
          entry.mat.transparent = nextTransparent;
          entry.mat.needsUpdate = true;
        }
        if (entry.baseEmissiveIntensity > 0) {
          (entry.mat as THREE.MeshStandardMaterial).emissiveIntensity =
            entry.baseEmissiveIntensity * clamped;
        }
      }
    }
  };

  const baseSearchlightIntensities = actors.map((a) => (a.isFlagship ? 3.2 : 2.35));
  const searchlightPool: ConeLightData[] = actors.map((a, idx) => {
    const outerAng = a.isFlagship ? 0.235 : 0.185;
    const innerAng = a.isFlagship ? 0.105 : 0.075;
    return {
      id: `zepp_sl_${idx}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, -1, 0),
      cosInner: Math.cos(innerAng),
      cosOuter: Math.cos(outerAng),
      sinOuter: Math.sin(outerAng),
      range: a.isFlagship ? 112 : 165,
      color: 0xffe2a8,
      intensity: baseSearchlightIntensities[idx],
      isUnderground: false,
    };
  });

  const gondolaLightConfigs = [
    {
      id: 'zepp_controls_fun',
      localPos: new THREE.Vector3(0, -8.90, 17.48),
      localDir: new THREE.Vector3(0, -0.78, 0.625).normalize(),
      innerAng: 0.42,
      outerAng: 1.04,
      range: 9.0,
      color: 0x34f5d6,
      intensity: 0.34,
    },
    {
      id: 'zepp_engine_port',
      localPos: new THREE.Vector3(-9.4, -7.85, 6.0),
      localDir: new THREE.Vector3(9.4, -2.85, 0.90).normalize(),
      innerAng: 0.12,
      outerAng: 0.255,
      range: 17.5,
      color: 0xffb866,
      intensity: 0.56,
    },
    {
      id: 'zepp_engine_stbd',
      localPos: new THREE.Vector3(9.4, -7.85, 6.0),
      localDir: new THREE.Vector3(-9.4, -2.85, 0.90).normalize(),
      innerAng: 0.12,
      outerAng: 0.255,
      range: 17.5,
      color: 0xffb866,
      intensity: 0.56,
    },
    {
      id: 'zepp_airbag_utility',
      localPos: new THREE.Vector3(0.65, 3.35, 0.40),
      localDir: new THREE.Vector3(-0.06, -1.0, -0.02).normalize(),
      innerAng: 0.34,
      outerAng: 1.02,
      range: 17.0,
      color: 0xffc076,
      intensity: 0.26,
    },
  ];
  const baseGondolaLightIntensities = gondolaLightConfigs.map((cfg) => cfg.intensity);
  const gondolaLightPool: ConeLightData[] = gondolaLightConfigs.map((cfg) => ({
    id: cfg.id,
    origin: new THREE.Vector3(),
    direction: new THREE.Vector3(0, -1, 0),
    cosInner: Math.cos(cfg.innerAng),
    cosOuter: Math.cos(cfg.outerAng),
    sinOuter: Math.sin(cfg.outerAng),
    range: cfg.range,
    color: cfg.color,
    intensity: cfg.intensity,
    isUnderground: false,
    isAirshipLight: true,
  }));

  const FLEET_FADE_OUT_DUR = 5.0;
  const FLEET_FADE_IN_DUR = 5.0;
  const FLEET_CATCHUP_ANCHOR_DIST = 525;
  const FLEET_CATCHUP_FLAGSHIP_DIST = 630;
  const FLEET_FAST_PLAYER_SPEED = 10.5;
  const FLEET_FAST_CATCHUP_DIST = 405;
  const FLEET_CATCHUP_WAIT_DUR = 30.0;

  let fleetInitialized = false;
  let fleetAnchorX = 0;
  let fleetAnchorZ = 0;
  let relocPhase: ZeppelinRelocationPhase = 'idle';
  let relocTimer = 0;
  let catchupWaitTimer = 0;
  let fleetOpacity = 1.0;
  let prevPlayerX = 0;
  let prevPlayerZ = 0;
  let playerSpeedXZ = 0;
  let playerMoveDirX = 0;
  let playerMoveDirZ = 1;

  let lowSquareInit = false;
  let lowKinematicsInit = false;
  let lowTargetSqX = 0;
  let lowTargetSqZ = 0;
  let lowPosX = 0;
  let lowPosY = 41;
  let lowPosZ = 0;
  let lowVelX = 0;
  let lowVelY = 0;
  let lowVelZ = 0;
  let lowAccX = 0;
  let lowAccY = 0;
  let lowAccZ = 0;
  let lowFwdX = Math.SQRT1_2;
  let lowFwdZ = Math.SQRT1_2;
  let lowYaw = Math.atan2(lowFwdX, lowFwdZ);
  let prevLowYaw = lowYaw;
  let lowYawVel = 0;
  let lowYawAcc = 0;
  let lowRoll = 0;
  let lowRollVel = 0;
  let lowRollAcc = 0;

  let highKinematicsInit = false;
  let highPosX = 0;
  let highPosZ = 0;
  let highVelX = 0;
  let highVelZ = 0;
  let highAccX = 0;
  let highAccZ = 0;
  let highFwdX = 1;
  let highFwdZ = 0;
  let highYaw = Math.PI * 0.5;
  let highYawVel = 0;
  let highRoll = 0;

  const SHUTTLE_MAX_SPEED = WEST_RAIL_MAX_SPEED; // Matches Silver Zephyr (17.5 m/s)

  const MAX_ACC_XZ = 0.08;
  const MAX_ACC_Y = 0.1;
  const MAX_JERK_XZ = 0.075;
  const MAX_JERK_Y = 0.095;
  const MAX_SPEED_XZ = SHUTTLE_MAX_SPEED;
  const MAX_SPEED_Y = 1.15;
  const KP_XZ = 0.0484;
  const KD_XZ = 0.405;
  const KJ_XZ = 1.4;
  const KP_Y = 0.075;
  const KD_Y = 0.55;
  const KJ_Y = 1.5;

  const MAX_YAW_ACC = 0.012;
  const MAX_YAW_JERK = 0.014;
  const MAX_YAW_VEL = 0.065;
  const KP_YAW = 0.032;
  const KD_YAW = 0.34;
  const KJ_YAW = 1.2;
  const MAX_ROLL_ACC = 0.018;
  const MAX_ROLL_JERK = 0.025;

  const HIGH_MAX_SPEED_XZ = SHUTTLE_MAX_SPEED;
  const HIGH_MAX_ACC_XZ = 0.26;
  const HIGH_BRAKE_ACC_XZ = 0.12;
  const HIGH_MAX_JERK_XZ = 0.24;
  const HIGH_KP_XZ = 0.08;
  const HIGH_KD_XZ = 0.52;
  const HIGH_KJ_XZ = 1.6;
  const HIGH_MAX_YAW_VEL = 0.16;
  const HIGH_MAX_YAW_ACC = 0.055;

  // Colossus-to-player courier airship state (never teleports or fades out; slow turn & accel, Silver Zephyr max speed)
  let shuttleInit = false;
  let shuttlePosX = 55;
  let shuttlePosY = 118;
  let shuttlePosZ = 420;
  let shuttleYaw = Math.PI;
  let shuttleYawVel = 0;
  let shuttleSpeed = 12.0;
  let shuttleVelY = 0;
  let shuttleRoll = 0;
  let shuttleLeg:
    | 'toPlayer'
    | 'toColossusApproach'
    | 'alignDock'
    | 'approachDock'
    | 'docked'
    | 'undocking' = 'toPlayer';
  let shuttleDockTimer = 0;
  let shuttleDockClampIdx = 2; // Central forward belly docking clamp (z = 70), alternates with index 1 (z = -30)
  const SHUTTLE_DOCK_DURATION = 10.0; // Seconds clamped beneath Colossus before departing

  const SHUTTLE_TURN_SPEED = 7.5;
  const SHUTTLE_MAX_ACCEL = 0.48; // Slow stately acceleration / deceleration (m/s^2)
  const SHUTTLE_MAX_YAW_RATE = 0.085; // Slow wide turning (~4.9 deg/s)
  const SHUTTLE_MAX_YAW_ACC = 0.038; // Heavy rudder inertia (rad/s^2)
  const SHUTTLE_PLAYER_ALT = 155; // Above the circling fleet airships (highest circles at 118m)
  const SHUTTLE_COLOSSUS_ALT = 228;
  const SHUTTLE_MAX_VY = 2.6;
  const SHUTTLE_MAX_AY = 0.32;

  let lastFlagshipLocalY = -11.0;
  let renderEnabled = true;

  const TALL_TOWER_MIN_Y = 90;

  const isPointClearOfTallTowers = (
    px: number,
    pz: number,
    clearMargin: number,
    skyObstacles: CollisionBox[]
  ): boolean => {
    for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
      const b = skyObstacles[bIdx];
      if (b.maxY < TALL_TOWER_MIN_Y) continue;
      const obCx = (b.minX + b.maxX) * 0.5;
      const obCz = (b.minZ + b.maxZ) * 0.5;
      const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
      const minR = obR + clearMargin;
      const dx = px - obCx;
      const dz = pz - obCz;
      if (dx * dx + dz * dz < minR * minR) return false;
    }
    return true;
  };

  const pushOutsideTallTowers = (
    px: number,
    pz: number,
    clearMargin: number,
    skyObstacles: CollisionBox[],
    biasX = 0,
    biasZ = 1,
    minObstacleY = 0
  ): { x: number; z: number } => {
    let outX = px;
    let outZ = pz;
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
        const b = skyObstacles[bIdx];
        if (b.maxY < TALL_TOWER_MIN_Y || (minObstacleY > 0 && b.maxY <= minObstacleY)) continue;
        const obCx = (b.minX + b.maxX) * 0.5;
        const obCz = (b.minZ + b.maxZ) * 0.5;
        const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
        const minR = obR + clearMargin;
        const dx = outX - obCx;
        const dz = outZ - obCz;
        const dist = Math.hypot(dx, dz);
        if (dist < minR) {
          let nx = dx;
          let nz = dz;
          if (dist < 1e-3) {
            const bLen = Math.max(1e-4, Math.hypot(biasX, biasZ));
            nx = biasX / bLen;
            nz = biasZ / bLen;
          } else {
            nx /= dist;
            nz /= dist;
          }
          outX = obCx + nx * minR;
          outZ = obCz + nz * minR;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return { x: outX, z: outZ };
  };

  const deflectAroundTallTowers = (
    px: number,
    pz: number,
    altitude: number,
    gondolaDrop: number,
    clearMargin: number,
    skyObstacles: CollisionBox[],
    fallbackDirX = 0,
    fallbackDirZ = 1
  ): { x: number; z: number } => {
    let outX = px;
    let outZ = pz;
    for (let pass = 0; pass < 2; pass++) {
      for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
        const b = skyObstacles[bIdx];
        if (b.maxY < TALL_TOWER_MIN_Y || b.maxY + gondolaDrop + 8.0 <= altitude) continue;
        const obCx = (b.minX + b.maxX) * 0.5;
        const obCz = (b.minZ + b.maxZ) * 0.5;
        const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
        const hardR = obR + clearMargin;
        const blendR = hardR * 2.0;
        const dx = outX - obCx;
        const dz = outZ - obCz;
        const dist = Math.hypot(dx, dz);
        if (dist < blendR) {
          const u = 1.0 - dist / blendR;
          // Strictly monotone C1-smooth mapping: d=0 -> hardR, d=blendR -> blendR, slope=1 at blendR
          const targetDist = Math.max(hardR, dist + hardR * u * u);
          let nx = dx;
          let nz = dz;
          if (dist < 1e-3) {
            const fLen = Math.max(1e-4, Math.hypot(fallbackDirX, fallbackDirZ));
            nx = -fallbackDirZ / fLen;
            nz = fallbackDirX / fLen;
          } else {
            nx /= dist;
            nz /= dist;
          }
          outX = obCx + nx * targetDist;
          outZ = obCz + nz * targetDist;
        }
      }
    }
    // Final hard radial safety clamp in case multiple tall towers overlap blend zones
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
        const b = skyObstacles[bIdx];
        if (b.maxY < TALL_TOWER_MIN_Y || b.maxY + gondolaDrop + 8.0 <= altitude) continue;
        const obCx = (b.minX + b.maxX) * 0.5;
        const obCz = (b.minZ + b.maxZ) * 0.5;
        const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
        const hardR = obR + clearMargin;
        const dx = outX - obCx;
        const dz = outZ - obCz;
        const dist = Math.hypot(dx, dz);
        if (dist < hardR) {
          const nx = dist > 1e-3 ? dx / dist : 0;
          const nz = dist > 1e-3 ? dz / dist : 1;
          outX = obCx + nx * hardR;
          outZ = obCz + nz * hardR;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return { x: outX, z: outZ };
  };

  const pickPlazaNear = (
    tx: number,
    tz: number,
    openPlazas: Array<{ x: number; z: number }>,
    maxDist = 110,
    skyObstacles: CollisionBox[] = []
  ): { x: number; z: number } => {
    const flagshipClearMargin = 38 * 1.18 + 26.0;
    let found = false;
    let bestX = tx;
    let bestZ = tz;
    let bestDist = maxDist;
    for (let p = 0; p < openPlazas.length; p++) {
      const px = openPlazas[p].x;
      const pz = openPlazas[p].z;
      if (!isPointClearOfTallTowers(px, pz, flagshipClearMargin, skyObstacles)) continue;
      const d = Math.hypot(px - tx, pz - tz);
      if (d < bestDist) {
        bestDist = d;
        bestX = px;
        bestZ = pz;
        found = true;
      }
    }
    if (found) return { x: bestX, z: bestZ };
    return pushOutsideTallTowers(tx, tz, flagshipClearMargin, skyObstacles);
  };

  const snapFlagshipToTarget = (elapsed: number, skyObstacles: CollisionBox[]): void => {
    const a0 = actors[0];
    if (!a0) return;
    const theta = a0.phase + elapsed * a0.angularSpeed;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const sin2T = Math.sin(theta * 2.0);
    const cos2T = Math.cos(theta * 2.0);

    const u = a0.radiusX * sinT;
    const v = a0.radiusZ * sin2T;
    const halfLen = 38 * a0.scaleFactor;
    const safeTarget = pushOutsideTallTowers(
      lowTargetSqX + (u - v) * Math.SQRT1_2,
      lowTargetSqZ + (u + v) * Math.SQRT1_2,
      halfLen + 14.0,
      skyObstacles
    );
    const targetX = safeTarget.x;
    const targetZ = safeTarget.z;

    const du = a0.radiusX * cosT * a0.angularSpeed;
    const dv = 2.0 * a0.radiusZ * cos2T * a0.angularSpeed;
    const targetVx = (du - dv) * Math.SQRT1_2;
    const targetVz = (du + dv) * Math.SQRT1_2;

    const hullClearRadius = 8.4 * a0.scaleFactor + 3.4;
    const hullClearSq = hullClearRadius * hullClearRadius;
    const gondolaDrop = 11.4 * a0.scaleFactor;
    const vLen0 = Math.max(0.0001, Math.hypot(targetVx, targetVz));
    const dirX = targetVx / vLen0;
    const dirZ = targetVz / vLen0;

    let maxNeededAlt = 0;
    for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
      const b = skyObstacles[bIdx];
      if (b.maxY >= TALL_TOWER_MIN_Y) continue;
      let hit = false;
      for (let s = 0; s <= 5; s++) {
        const offset = -halfLen + (s / 5) * (halfLen * 2.0 + 18.0);
        const sx = targetX + dirX * offset;
        const sz = targetZ + dirZ * offset;
        const cxBox = sx < b.minX ? b.minX : sx > b.maxX ? b.maxX : sx;
        const czBox = sz < b.minZ ? b.minZ : sz > b.maxZ ? b.maxZ : sz;
        const dxBox = sx - cxBox;
        const dzBox = sz - czBox;
        if (dxBox * dxBox + dzBox * dzBox < hullClearSq) {
          hit = true;
          break;
        }
      }
      if (hit) {
        const needed = b.maxY + gondolaDrop + 7.0;
        if (needed > maxNeededAlt) maxNeededAlt = needed;
      }
    }

    lowKinematicsInit = true;
    lowPosX = targetX;
    lowPosZ = targetZ;
    lowPosY = Math.max(a0.altitude, maxNeededAlt) + Math.sin(elapsed * 0.25 + a0.bobPhase) * 1.1;
    lowVelX = targetVx;
    lowVelZ = targetVz;
    lowVelY = 0;
    lowAccX = 0;
    lowAccZ = 0;
    lowAccY = 0;
    lowFwdX = dirX;
    lowFwdZ = dirZ;
    lowYaw = Math.atan2(lowFwdX, lowFwdZ);
    prevLowYaw = lowYaw;
    lowYawVel = 0;
    lowYawAcc = 0;
    lowRoll = 0;
    lowRollVel = 0;
    lowRollAcc = 0;
  };

  const snapHighCirclerToTarget = (elapsed: number, skyObstacles: CollisionBox[]): void => {
    const a1 = actors[1];
    if (!a1 || a1.isColossusShuttle) return;
    const ang = a1.phase + elapsed * a1.angularSpeed;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const rawX = fleetAnchorX + a1.center.x + cosA * a1.radiusX;
    const rawZ = fleetAnchorZ + a1.center.y + sinA * a1.radiusZ;
    const targetVx = -sinA * a1.radiusX * a1.angularSpeed;
    const targetVz = cosA * a1.radiusZ * a1.angularSpeed;
    const y = a1.altitude + Math.sin(elapsed * 0.35 + a1.bobPhase) * 2.4;
    const highHalfLen = 38 * a1.scaleFactor;
    const highDrop = 11.4 * a1.scaleFactor;
    const safe = deflectAroundTallTowers(
      rawX,
      rawZ,
      y,
      highDrop,
      highHalfLen + 14.0,
      skyObstacles,
      targetVx,
      targetVz
    );
    highKinematicsInit = true;
    highPosX = safe.x;
    highPosZ = safe.z;
    highVelX = targetVx;
    highVelZ = targetVz;
    highAccX = -cosA * a1.radiusX * a1.angularSpeed * a1.angularSpeed;
    highAccZ = -sinA * a1.radiusZ * a1.angularSpeed * a1.angularSpeed;
    const vLen = Math.max(0.0001, Math.hypot(targetVx, targetVz));
    highFwdX = targetVx / vLen;
    highFwdZ = targetVz / vLen;
    highYaw = Math.atan2(highFwdX, highFwdZ);
    highYawVel = 0;
    highRoll = a1.angularSpeed > 0 ? -0.028 : 0.028;
  };

  const relocateFleetToPlayerArea = (
    elapsed: number,
    playerPos: THREE.Vector3,
    openPlazas: Array<{ x: number; z: number }>,
    skyObstacles: CollisionBox[]
  ): void => {
    let targetX = playerPos.x;
    let targetZ = playerPos.z;
    if (playerSpeedXZ >= 4.0 && playerSpeedXZ <= 40.0) {
      const leadDist = Math.min(playerSpeedXZ * 2.5, 55);
      targetX += playerMoveDirX * leadDist;
      targetZ += playerMoveDirZ * leadDist;
    }
    fleetAnchorX = targetX;
    fleetAnchorZ = targetZ;
    const sq = pickPlazaNear(targetX, targetZ, openPlazas, 110, skyObstacles);
    lowTargetSqX = sq.x;
    lowTargetSqZ = sq.z;
    snapFlagshipToTarget(elapsed, skyObstacles);
    snapHighCirclerToTarget(elapsed, skyObstacles);
  };

  const setRenderEnabled = (enabled: boolean): void => {
    renderEnabled = enabled;
    fleetGroup.visible = enabled;
    if (!enabled) {
      for (let i = 0; i < actors.length; i++) {
        actors[i].group.visible = false;
      }
      if (flagshipLayout) {
        flagshipLayout.gondolaLamp.intensity = 0;
        flagshipLayout.airbagUtilityLamp.intensity = 0;
      }
    }
  };

  const update = (
    elapsed: number,
    delta: number,
    playerPos: THREE.Vector3,
    frustum: THREE.Frustum,
    skyObstacles: CollisionBox[] = [],
    openPlazas: Array<{ x: number; z: number }> = [],
    playerInsideFlagship = false,
    shadowVolumesOn = true,
    renderEnabledParam?: boolean,
    openAirFactor?: number
  ) => {
    if (renderEnabledParam !== undefined) {
      renderEnabled = renderEnabledParam;
    }
    fleetGroup.visible = renderEnabled;
    let nearestDistance = Infinity;
    let nearestActor: ZeppelinActor | null = null;
    const hideAllSky =
      !playerInsideFlagship &&
      (openAirFactor !== undefined ? openAirFactor < 0.05 : playerPos.y < -2.2);
    const fadeDt = Math.min(Math.max(delta, 0), 0.1);
    const dt = Math.min(Math.max(delta, 0.001), 0.05);
    prevLowYaw = lowYaw;

    if (!fleetInitialized) {
      fleetAnchorX = playerPos.x;
      fleetAnchorZ = playerPos.z;
      prevPlayerX = playerPos.x;
      prevPlayerZ = playerPos.z;
      playerSpeedXZ = 0;
      fleetInitialized = true;
    } else {
      const stepDx = playerPos.x - prevPlayerX;
      const stepDz = playerPos.z - prevPlayerZ;
      const stepDist = Math.hypot(stepDx, stepDz);
      prevPlayerX = playerPos.x;
      prevPlayerZ = playerPos.z;
      if (stepDist > 40) {
        playerSpeedXZ = 0;
      } else {
        const instSpeed = fadeDt > 1e-4 ? stepDist / fadeDt : 0;
        playerSpeedXZ = THREE.MathUtils.damp(playerSpeedXZ, instSpeed, 6, fadeDt);
        if (stepDist > 0.05) {
          playerMoveDirX = stepDx / stepDist;
          playerMoveDirZ = stepDz / stepDist;
        }
      }
    }

    if (!lowSquareInit) {
      lowSquareInit = true;
      const chosen = pickPlazaNear(playerPos.x, playerPos.z, openPlazas, Infinity, skyObstacles);
      lowTargetSqX = chosen.x;
      lowTargetSqZ = chosen.z;
    }

    if (playerInsideFlagship) {
      relocPhase = 'idle';
      relocTimer = 0;
      catchupWaitTimer = 0;
      fleetOpacity = 1.0;
    } else {
      const anchorDist = Math.hypot(playerPos.x - fleetAnchorX, playerPos.z - fleetAnchorZ);
      const flagshipDist = lowKinematicsInit
        ? Math.hypot(playerPos.x - lowPosX, playerPos.z - lowPosZ)
        : Math.hypot(playerPos.x - lowTargetSqX, playerPos.z - lowTargetSqZ);

      const needsCatchup =
        anchorDist > FLEET_CATCHUP_ANCHOR_DIST ||
        flagshipDist > FLEET_CATCHUP_FLAGSHIP_DIST ||
        (playerSpeedXZ > FLEET_FAST_PLAYER_SPEED &&
          (anchorDist > FLEET_FAST_CATCHUP_DIST || flagshipDist > FLEET_FAST_CATCHUP_DIST));

      if (relocPhase === 'idle') {
        const distToCurrSq = Math.hypot(lowTargetSqX - playerPos.x, lowTargetSqZ - playerPos.z);
        if (distToCurrSq > 105) {
          const sq = pickPlazaNear(playerPos.x, playerPos.z, openPlazas, 110, skyObstacles);
          lowTargetSqX = sq.x;
          lowTargetSqZ = sq.z;
        }
        if (needsCatchup) {
          catchupWaitTimer += fadeDt;
          if (catchupWaitTimer >= FLEET_CATCHUP_WAIT_DUR) {
            relocPhase = 'fading_out';
            relocTimer = 0;
            catchupWaitTimer = 0;
          }
        } else {
          catchupWaitTimer = 0;
        }
      } else if (relocPhase === 'fading_out') {
        relocTimer += fadeDt;
        if (relocTimer >= FLEET_FADE_OUT_DUR - 1e-5) {
          fleetOpacity = 0;
          relocateFleetToPlayerArea(elapsed, playerPos, openPlazas, skyObstacles);
          relocPhase = 'fading_in';
          relocTimer = 0;
          catchupWaitTimer = 0;
        } else {
          fleetOpacity = THREE.MathUtils.clamp(1 - relocTimer / FLEET_FADE_OUT_DUR, 0, 1);
        }
      } else if (relocPhase === 'fading_in') {
        const distToCurrSq = Math.hypot(lowTargetSqX - playerPos.x, lowTargetSqZ - playerPos.z);
        if (distToCurrSq > 105) {
          const sq = pickPlazaNear(playerPos.x, playerPos.z, openPlazas, 110, skyObstacles);
          lowTargetSqX = sq.x;
          lowTargetSqZ = sq.z;
        }
        relocTimer += fadeDt;
        if (relocTimer >= FLEET_FADE_IN_DUR - 1e-5) {
          fleetOpacity = 1.0;
          relocPhase = 'idle';
          relocTimer = 0;
          catchupWaitTimer = 0;
        } else {
          fleetOpacity = THREE.MathUtils.clamp(relocTimer / FLEET_FADE_IN_DUR, 0, 1);
        }
      }
    }

    applyFleetOpacity(fleetOpacity);

    if (flagshipLayout) {
      const showCabinDetail = renderEnabled && playerInsideFlagship && lastFlagshipLocalY < -4.0;
      flagshipLayout.interiorDetailGroup.visible = showCabinDetail;
      flagshipLayout.basicLoungeGroup.visible = renderEnabled && !showCabinDetail;
      const lampFade = renderEnabled ? fleetOpacity : 0;
      flagshipLayout.gondolaLamp.intensity = !shadowVolumesOn ? 2.2 * lampFade : 0;
      flagshipLayout.airbagUtilityLamp.intensity = !shadowVolumesOn ? 1.0 * lampFade : 0;
    }

    // Compute the distant ocean Colossus anchor before updating actors so the shuttle airship
    // always tracks the live Colossus position even when underground or indoors.
    const baseOceanX = 0;
    const baseOceanZ = 1650;
    let colossusX = baseOceanX;
    let colossusZ = baseOceanZ;
    const dxColPlayer = colossusX - playerPos.x;
    const dzColPlayer = colossusZ - playerPos.z;
    const colHorizDist = Math.hypot(dxColPlayer, dzColPlayer);
    if (colHorizDist > 2800) {
      const pull = 2800 / colHorizDist;
      colossusX = playerPos.x + dxColPlayer * pull;
      colossusZ = Math.max(1500, playerPos.z + dzColPlayer * pull);
    }
    const colossusY = 300 + Math.sin(elapsed * 0.14) * 3.5;

    // Update Colossus world transform before actors so the shuttle tracks the exact Frame-N docking clamp pose.
    // Pointing toward the city (-Z = Math.PI) and turning slowly from +25 deg to -25 deg over 3 minutes (180s).
    const turnOffset = ((25 * Math.PI) / 180) * Math.cos((elapsed / 180) * Math.PI);
    oceanColossus.group.position.set(colossusX, colossusY, colossusZ);
    oceanColossus.group.rotation.set(
      Math.sin(elapsed * 0.09) * 0.008,
      Math.PI + turnOffset,
      Math.sin(elapsed * 0.11) * 0.012
    );
    oceanColossus.group.updateMatrixWorld(false);
    const colossusWorldMatrix = oceanColossus.group.matrixWorld;
    _shuttleColFwd.set(0, 0, 1).transformDirection(colossusWorldMatrix).normalize();
    const colossusFwdYaw = Math.atan2(_shuttleColFwd.x, _shuttleColFwd.z);

    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      let x = 0;
      let y = a.altitude;
      let z = 0;
      let nx = 0;
      let ny = a.altitude;
      let nz = 0;
      let bankAngle = a.angularSpeed > 0 ? -0.028 : 0.028;

      if (i === 0) {
        const theta = a.phase + elapsed * a.angularSpeed;
        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);
        const sin2T = Math.sin(theta * 2.0);
        const cos2T = Math.cos(theta * 2.0);

        const halfLen = 38 * a.scaleFactor;
        const hullClearRadius = 8.4 * a.scaleFactor + 3.4;
        const hullClearSq = hullClearRadius * hullClearRadius;
        const gondolaDrop = 11.4 * a.scaleFactor;

        const u = a.radiusX * sinT;
        const v = a.radiusZ * sin2T;
        const safeTarget = pushOutsideTallTowers(
          lowTargetSqX + (u - v) * Math.SQRT1_2,
          lowTargetSqZ + (u + v) * Math.SQRT1_2,
          halfLen + 14.0,
          skyObstacles
        );
        const targetX = safeTarget.x;
        const targetZ = safeTarget.z;

        const du = a.radiusX * cosT * a.angularSpeed;
        const dv = 2.0 * a.radiusZ * cos2T * a.angularSpeed;
        const targetVx = (du - dv) * Math.SQRT1_2;
        const targetVz = (du + dv) * Math.SQRT1_2;

        if (!lowKinematicsInit) {
          lowKinematicsInit = true;
          lowPosX = targetX;
          lowPosZ = targetZ;
          lowPosY = a.altitude;
          lowVelX = targetVx;
          lowVelZ = targetVz;
          lowVelY = 0;
          const ddu = -a.radiusX * sinT * a.angularSpeed * a.angularSpeed;
          const ddv = -4.0 * a.radiusZ * sin2T * a.angularSpeed * a.angularSpeed;
          lowAccX = (ddu - ddv) * Math.SQRT1_2;
          lowAccZ = (ddu + ddv) * Math.SQRT1_2;
          lowAccY = 0;
          const vLen0 = Math.max(0.0001, Math.hypot(targetVx, targetVz));
          lowFwdX = targetVx / vLen0;
          lowFwdZ = targetVz / vLen0;
          lowYaw = Math.atan2(lowFwdX, lowFwdZ);
          prevLowYaw = lowYaw;
          lowYawVel = 0;
          lowYawAcc = 0;
          lowRoll = 0;
          lowRollVel = 0;
          lowRollAcc = 0;
        }

        const errX = targetX - lowPosX;
        const errZ = targetZ - lowPosZ;
        const errDist = Math.hypot(errX, errZ);
        let desAx: number;
        let desAz: number;
        if (errDist > 1e-4) {
          const linSpeed = (KP_XZ / KD_XZ) * errDist;
          const brakeSpeed = Math.sqrt(2.0 * (MAX_ACC_XZ * 0.8) * errDist);
          const approachSpeed = Math.min(linSpeed, brakeSpeed, MAX_SPEED_XZ);
          let desVx = targetVx + (errX / errDist) * approachSpeed;
          let desVz = targetVz + (errZ / errDist) * approachSpeed;
          const desVLen = Math.hypot(desVx, desVz);
          if (desVLen > MAX_SPEED_XZ) {
            const vScale = MAX_SPEED_XZ / desVLen;
            desVx *= vScale;
            desVz *= vScale;
          }
          desAx = KD_XZ * (desVx - lowVelX);
          desAz = KD_XZ * (desVz - lowVelZ);
        } else {
          desAx = KD_XZ * (targetVx - lowVelX);
          desAz = KD_XZ * (targetVz - lowVelZ);
        }
        const trackAccMag = Math.hypot(desAx, desAz);
        if (trackAccMag > MAX_ACC_XZ) {
          const scaleTrack = MAX_ACC_XZ / trackAccMag;
          desAx *= scaleTrack;
          desAz *= scaleTrack;
        }

        const spdNow = Math.hypot(lowVelX, lowVelZ);
        const lookFwdX = spdNow > 0.08 ? lowVelX / spdNow : lowFwdX;
        const lookFwdZ = spdNow > 0.08 ? lowVelZ / spdNow : lowFwdZ;
        const lookAheadDist = Math.min(180, spdNow * 14.0);
        const lookSteps = Math.max(5, Math.ceil((halfLen * 2.0 + lookAheadDist) / 22.0));

        let maxNeededAlt = 0;
        let avoidAx = 0;
        let avoidAz = 0;

        for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
          const b = skyObstacles[bIdx];
          if (b.maxY + 7.0 <= lowPosY - gondolaDrop) continue;

          if (b.maxY >= TALL_TOWER_MIN_Y) {
            // Steer horizontally around supertall towers (e.g. Empire State Building) instead of climbing over them
            const obCx = (b.minX + b.maxX) * 0.5;
            const obCz = (b.minZ + b.maxZ) * 0.5;
            const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
            const softR = obR + halfLen + 28.0 + spdNow * 3.5;
            const vx = lowPosX - obCx;
            const vz = lowPosZ - obCz;
            const dist = Math.hypot(vx, vz);
            if (dist < softR) {
              const nx = dist > 1e-3 ? vx / dist : 0;
              const nz = dist > 1e-3 ? vz / dist : 1;
              const proximity = 1.0 - dist / softR;
              const repulse = MAX_ACC_XZ * (0.45 + 1.15 * proximity);
              // Slight tangential swirl helps glide smoothly around the tower rather than stalling head-on
              const tangSign = nx * lookFwdZ - nz * lookFwdX >= 0 ? -1 : 1;
              avoidAx += nx * repulse - nz * tangSign * repulse * 0.35;
              avoidAz += nz * repulse + nx * tangSign * repulse * 0.35;
            }
            continue;
          }

          let minDistSq = Infinity;
          let hit = false;
          for (let s = 0; s <= lookSteps; s++) {
            const offset = -halfLen + (s / lookSteps) * (halfLen * 2.0 + lookAheadDist);
            const sx = lowPosX + lookFwdX * offset;
            const sz = lowPosZ + lookFwdZ * offset;
            const cxBox = sx < b.minX ? b.minX : sx > b.maxX ? b.maxX : sx;
            const czBox = sz < b.minZ ? b.minZ : sz > b.maxZ ? b.maxZ : sz;
            const dxBox = sx - cxBox;
            const dzBox = sz - czBox;
            const dSq = dxBox * dxBox + dzBox * dzBox;
            if (dSq < hullClearSq) {
              hit = true;
              if (dSq < minDistSq) minDistSq = dSq;
            }
          }

          if (hit) {
            const needed = b.maxY + gondolaDrop + 7.0;
            if (needed > maxNeededAlt) maxNeededAlt = needed;
            const obCx = (b.minX + b.maxX) * 0.5;
            const obCz = (b.minZ + b.maxZ) * 0.5;
            const vx = lowPosX - obCx;
            const vz = lowPosZ - obCz;
            const vLen = Math.max(1, Math.hypot(vx, vz));
            const proximity = 1.0 - Math.sqrt(minDistSq) / hullClearRadius;
            const repulse = 0.06 * (0.35 + proximity);
            avoidAx += (vx / vLen) * repulse;
            avoidAz += (vz / vLen) * repulse;
          }
        }

        desAx += avoidAx;
        desAz += avoidAz;

        const desAccMag = Math.hypot(desAx, desAz);
        if (desAccMag > MAX_ACC_XZ) {
          const scaleAcc = MAX_ACC_XZ / desAccMag;
          desAx *= scaleAcc;
          desAz *= scaleAcc;
        }

        const targetAlt =
          Math.max(a.altitude, maxNeededAlt) + Math.sin(elapsed * 0.25 + a.bobPhase) * 1.1;
        const desAy = THREE.MathUtils.clamp(
          KP_Y * (targetAlt - lowPosY) + KD_Y * (0 - lowVelY),
          -MAX_ACC_Y,
          MAX_ACC_Y
        );

        const jerkX = THREE.MathUtils.clamp((desAx - lowAccX) * KJ_XZ, -MAX_JERK_XZ, MAX_JERK_XZ);
        const jerkZ = THREE.MathUtils.clamp((desAz - lowAccZ) * KJ_XZ, -MAX_JERK_XZ, MAX_JERK_XZ);
        const jerkY = THREE.MathUtils.clamp((desAy - lowAccY) * KJ_Y, -MAX_JERK_Y, MAX_JERK_Y);

        lowAccX += jerkX * dt;
        lowAccZ += jerkZ * dt;
        lowAccY += jerkY * dt;

        const accMag = Math.hypot(lowAccX, lowAccZ);
        if (accMag > MAX_ACC_XZ) {
          const scaleAcc = MAX_ACC_XZ / accMag;
          lowAccX *= scaleAcc;
          lowAccZ *= scaleAcc;
        }
        lowAccY = THREE.MathUtils.clamp(lowAccY, -MAX_ACC_Y, MAX_ACC_Y);

        lowVelX += lowAccX * dt;
        lowVelZ += lowAccZ * dt;
        lowVelY += lowAccY * dt;

        const velMag = Math.hypot(lowVelX, lowVelZ);
        if (velMag > MAX_SPEED_XZ) {
          const scaleVel = MAX_SPEED_XZ / velMag;
          lowVelX *= scaleVel;
          lowVelZ *= scaleVel;
        }
        lowVelY = THREE.MathUtils.clamp(lowVelY, -MAX_SPEED_Y, MAX_SPEED_Y);

        lowPosX += lowVelX * dt;
        lowPosZ += lowVelZ * dt;
        lowPosY += lowVelY * dt;

        // Hard horizontal safety envelope around supertall towers so Flagship never clips them
        for (let pass = 0; pass < 3; pass++) {
          let moved = false;
          for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
            const b = skyObstacles[bIdx];
            if (b.maxY < TALL_TOWER_MIN_Y || b.maxY + gondolaDrop + 6.0 <= lowPosY) continue;
            const obCx = (b.minX + b.maxX) * 0.5;
            const obCz = (b.minZ + b.maxZ) * 0.5;
            const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
            const hardR = obR + halfLen + 14.0;
            const vx = lowPosX - obCx;
            const vz = lowPosZ - obCz;
            const dist = Math.hypot(vx, vz);
            if (dist < hardR) {
              const nx = dist > 1e-3 ? vx / dist : 0;
              const nz = dist > 1e-3 ? vz / dist : 1;
              lowPosX = obCx + nx * hardR;
              lowPosZ = obCz + nz * hardR;
              const inward = lowVelX * nx + lowVelZ * nz;
              if (inward < 0) {
                lowVelX -= nx * inward;
                lowVelZ -= nz * inward;
              }
              moved = true;
            }
          }
          if (!moved) break;
        }

        if (velMag > 0.05) {
          const targetYaw = Math.atan2(lowVelX, lowVelZ);
          const yawErr = Math.atan2(Math.sin(targetYaw - lowYaw), Math.cos(targetYaw - lowYaw));
          const desYawAcc = THREE.MathUtils.clamp(
            KP_YAW * yawErr - KD_YAW * lowYawVel,
            -MAX_YAW_ACC,
            MAX_YAW_ACC
          );
          const yawJerk = THREE.MathUtils.clamp(
            (desYawAcc - lowYawAcc) * KJ_YAW,
            -MAX_YAW_JERK,
            MAX_YAW_JERK
          );
          lowYawAcc = THREE.MathUtils.clamp(lowYawAcc + yawJerk * dt, -MAX_YAW_ACC, MAX_YAW_ACC);
          lowYawVel = THREE.MathUtils.clamp(lowYawVel + lowYawAcc * dt, -MAX_YAW_VEL, MAX_YAW_VEL);
          lowYaw += lowYawVel * dt;
          lowFwdX = Math.sin(lowYaw);
          lowFwdZ = Math.cos(lowYaw);
        }

        const latAcc = lowFwdZ * lowAccX - lowFwdX * lowAccZ;
        const targetRoll = THREE.MathUtils.clamp(
          -lowYawVel * 0.65 - latAcc * 0.25,
          -0.035,
          0.035
        );
        const desRollAcc = THREE.MathUtils.clamp(
          0.08 * (targetRoll - lowRoll) - 0.55 * lowRollVel,
          -MAX_ROLL_ACC,
          MAX_ROLL_ACC
        );
        const rollJerk = THREE.MathUtils.clamp(
          (desRollAcc - lowRollAcc) * 1.2,
          -MAX_ROLL_JERK,
          MAX_ROLL_JERK
        );
        lowRollAcc = THREE.MathUtils.clamp(lowRollAcc + rollJerk * dt, -MAX_ROLL_ACC, MAX_ROLL_ACC);
        lowRollVel += lowRollAcc * dt;
        lowRoll += lowRollVel * dt;
        bankAngle = lowRoll;

        x = lowPosX;
        y = lowPosY;
        z = lowPosZ;
        nx = x + lowFwdX * 4.0;
        ny = y;
        nz = z + lowFwdZ * 4.0;
      } else if (a.isColossusShuttle) {
        // Compute live world-space docking clamp and approach/departure waypoints in Colossus local space
        const clamp =
          oceanColossus.dockClamps[shuttleDockClampIdx % oceanColossus.dockClamps.length];
        const bellyClearY = clamp.y - 14.0; // Clears lower tail fin (-46m) and hull by >12m
        _shuttleDockWorld.set(0, clamp.y, clamp.z).applyMatrix4(colossusWorldMatrix);
        _shuttleStageWorld
          .set(165, bellyClearY, -oceanColossus.halfLen - 220)
          .applyMatrix4(colossusWorldMatrix);
        _shuttleAlignWorld
          .set(0, bellyClearY, -oceanColossus.halfLen - 125)
          .applyMatrix4(colossusWorldMatrix);
        _shuttleUndockWorld
          .set(0, bellyClearY, oceanColossus.halfLen + 110)
          .applyMatrix4(colossusWorldMatrix);

        const shuttleHalfLen = 38 * a.scaleFactor;
        const shuttleClearR = 8.4 * a.scaleFactor + 5.0;
        const shuttleClearSq = shuttleClearR * shuttleClearR;
        const shuttleDrop = 11.4 * a.scaleFactor;

        if (!shuttleInit) {
          shuttleInit = true;
          const toColX = _shuttleStageWorld.x - playerPos.x;
          const toColZ = _shuttleStageWorld.z - playerPos.z;
          const toColLen = Math.max(1, Math.hypot(toColX, toColZ));
          const startDist = Math.min(440, toColLen * 0.45);
          const safeStart = pushOutsideTallTowers(
            playerPos.x + (toColX / toColLen) * startDist,
            playerPos.z + (toColZ / toColLen) * startDist,
            shuttleHalfLen + 20.0,
            skyObstacles,
            0,
            1,
            168 - shuttleDrop - 12.0
          );
          shuttlePosX = safeStart.x;
          shuttlePosZ = safeStart.z;
          shuttlePosY = 168;
          shuttleYaw = Math.atan2(playerPos.x - shuttlePosX, playerPos.z - shuttlePosZ);
          shuttleYawVel = 0;
          shuttleSpeed = 12.0;
          shuttleVelY = 0;
          shuttleRoll = 0;
          shuttleLeg = 'toPlayer';
          shuttleDockTimer = 0;
        }

        // Keep the player rendezvous waypoint outside supertall towers reaching shuttle altitude
        const safePlayerGoal = pushOutsideTallTowers(
          playerPos.x,
          playerPos.z,
          shuttleHalfLen + 24.0,
          skyObstacles,
          shuttlePosX - playerPos.x,
          shuttlePosZ - playerPos.z,
          shuttlePosY - shuttleDrop - 12.0
        );

        const distToPlayer = Math.hypot(playerPos.x - shuttlePosX, playerPos.z - shuttlePosZ);
        const distToSafePlayer = Math.hypot(
          safePlayerGoal.x - shuttlePosX,
          safePlayerGoal.z - shuttlePosZ
        );
        const distToStage = Math.hypot(
          _shuttleStageWorld.x - shuttlePosX,
          _shuttleStageWorld.z - shuttlePosZ
        );
        const distToAlign = Math.hypot(
          _shuttleAlignWorld.x - shuttlePosX,
          _shuttleAlignWorld.z - shuttlePosZ
        );
        const distToDock = Math.hypot(
          _shuttleDockWorld.x - shuttlePosX,
          _shuttleDockWorld.z - shuttlePosZ
        );
        const distToUndock = Math.hypot(
          _shuttleUndockWorld.x - shuttlePosX,
          _shuttleUndockWorld.z - shuttlePosZ
        );
        const distToColossus = Math.hypot(colossusX - shuttlePosX, colossusZ - shuttlePosZ);

        if (shuttleLeg === 'toPlayer' && (distToPlayer < 85 || distToSafePlayer < 85)) {
          shuttleLeg = 'toColossusApproach';
        } else if (shuttleLeg === 'toColossusApproach' && distToStage < 135) {
          shuttleLeg = 'alignDock';
        } else if (shuttleLeg === 'alignDock' && distToAlign < 95) {
          shuttleLeg = 'approachDock';
        } else if (
          shuttleLeg === 'approachDock' &&
          distToDock < 8.5 &&
          Math.abs(_shuttleDockWorld.y - shuttlePosY) < 5.5
        ) {
          shuttleLeg = 'docked';
          shuttleDockTimer = SHUTTLE_DOCK_DURATION;
        } else if (shuttleLeg === 'docked') {
          shuttleDockTimer -= dt;
          if (shuttleDockTimer <= 0) {
            shuttleLeg = 'undocking';
            shuttleDockClampIdx = shuttleDockClampIdx === 2 ? 1 : 2;
          }
        } else if (shuttleLeg === 'undocking' && distToUndock < 105) {
          shuttleLeg = 'toPlayer';
        }

        if (shuttleLeg === 'docked') {
          // Ride rigidly in the Colossus's underbelly docking clamp (smoothly settling on entry)
          shuttlePosX = THREE.MathUtils.damp(shuttlePosX, _shuttleDockWorld.x, 4.5, dt);
          shuttlePosY = THREE.MathUtils.damp(shuttlePosY, _shuttleDockWorld.y, 4.5, dt);
          shuttlePosZ = THREE.MathUtils.damp(shuttlePosZ, _shuttleDockWorld.z, 4.5, dt);
          const dockYawErr = Math.atan2(
            Math.sin(colossusFwdYaw - shuttleYaw),
            Math.cos(colossusFwdYaw - shuttleYaw)
          );
          shuttleYaw += dockYawErr * (1 - Math.exp(-4.5 * dt));
          shuttleYawVel = 0;
          shuttleSpeed = THREE.MathUtils.damp(shuttleSpeed, 0, 4.0, dt);
          shuttleVelY = THREE.MathUtils.damp(shuttleVelY, 0, 4.0, dt);
          shuttleRoll = THREE.MathUtils.damp(shuttleRoll, 0, 4.0, dt);
          bankAngle = shuttleRoll;

          const fwdX = Math.sin(shuttleYaw);
          const fwdZ = Math.cos(shuttleYaw);
          x = shuttlePosX;
          y = shuttlePosY;
          z = shuttlePosZ;
          nx = x + fwdX * 8.0;
          ny = y;
          nz = z + fwdZ * 8.0;
        } else {
          const goalX =
            shuttleLeg === 'toPlayer'
              ? safePlayerGoal.x
              : shuttleLeg === 'toColossusApproach'
                ? _shuttleStageWorld.x
                : shuttleLeg === 'alignDock'
                  ? _shuttleAlignWorld.x
                  : shuttleLeg === 'approachDock'
                    ? _shuttleDockWorld.x
                    : _shuttleUndockWorld.x;
          const goalZ =
            shuttleLeg === 'toPlayer'
              ? safePlayerGoal.z
              : shuttleLeg === 'toColossusApproach'
                ? _shuttleStageWorld.z
                : shuttleLeg === 'alignDock'
                  ? _shuttleAlignWorld.z
                  : shuttleLeg === 'approachDock'
                    ? _shuttleDockWorld.z
                    : _shuttleUndockWorld.z;

          const toGoalX = goalX - shuttlePosX;
          const toGoalZ = goalZ - shuttlePosZ;
          const distToGoal = Math.max(1, Math.hypot(toGoalX, toGoalZ));
          const goalDirX = toGoalX / distToGoal;
          const goalDirZ = toGoalZ / distToGoal;
          let desiredYaw = Math.atan2(toGoalX, toGoalZ);

          if (shuttleLeg === 'approachDock' && distToDock < 48) {
            // Smoothly square up with the Colossus centerline as the shuttle enters the clamp cradle
            const alignT = THREE.MathUtils.clamp(1 - distToDock / 48, 0, 1);
            const deltaToCol = Math.atan2(
              Math.sin(colossusFwdYaw - desiredYaw),
              Math.cos(colossusFwdYaw - desiredYaw)
            );
            desiredYaw += deltaToCol * alignT * 0.75;
          }

          // Predictive horizontal steering around supertall towers (wide turn radius requires ~220 m lookahead)
          const curFwdX = Math.sin(shuttleYaw);
          const curFwdZ = Math.cos(shuttleYaw);
          let avoidingTower = false;
          let bestBlockDist = Infinity;
          let bestAvoidYaw = desiredYaw;
          for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
            const b = skyObstacles[bIdx];
            if (b.maxY < TALL_TOWER_MIN_Y || b.maxY + shuttleDrop + 12.0 <= shuttlePosY) continue;
            const obCx = (b.minX + b.maxX) * 0.5;
            const obCz = (b.minZ + b.maxZ) * 0.5;
            const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
            const avoidR = obR + shuttleHalfLen + 30.0;
            const toObX = obCx - shuttlePosX;
            const toObZ = obCz - shuttlePosZ;
            const distToOb = Math.hypot(toObX, toObZ);
            if (distToOb > avoidR + 220.0) continue;

            // Check whether either our current heading or the direct line to goal intersects the clearance cylinder
            const projGoal = toObX * goalDirX + toObZ * goalDirZ;
            const perpGoal = Math.abs(toObX * goalDirZ - toObZ * goalDirX);
            const projFwd = toObX * curFwdX + toObZ * curFwdZ;
            const perpFwd = Math.abs(toObX * curFwdZ - toObZ * curFwdX);
            const blocksGoal = projGoal > -shuttleHalfLen && projGoal < distToGoal + avoidR && perpGoal < avoidR;
            const blocksFwd = projFwd > -shuttleHalfLen && projFwd < 220.0 && perpFwd < avoidR;

            if (blocksGoal || blocksFwd || distToOb < avoidR * 1.15) {
              const clearanceDist = distToOb - avoidR;
              if (clearanceDist < bestBlockDist) {
                bestBlockDist = clearanceDist;
                avoidingTower = true;
                const obBearing = Math.atan2(toObX, toObZ);
                // Commit to the side our current nose (when close) or goal direction already favors
                const refYaw = distToOb < avoidR * 1.6 ? shuttleYaw : desiredYaw;
                const signedAng = Math.atan2(
                  Math.sin(refYaw - obBearing),
                  Math.cos(refYaw - obBearing)
                );
                const side = signedAng >= 0 ? 1 : -1;
                const alpha =
                  distToOb <= avoidR
                    ? Math.PI * 0.58
                    : Math.asin(Math.min(0.99, avoidR / distToOb)) + 0.08;
                bestAvoidYaw = obBearing + side * alpha;
              }
            }
          }
          if (avoidingTower) {
            desiredYaw = bestAvoidYaw;
          }

          const yawErr = Math.atan2(
            Math.sin(desiredYaw - shuttleYaw),
            Math.cos(desiredYaw - shuttleYaw)
          );

          // Slow rudder response & gradual wide turning
          const yawGain = shuttleLeg === 'approachDock' ? 0.58 : 0.48;
          const desYawVel = THREE.MathUtils.clamp(
            yawErr * yawGain,
            -SHUTTLE_MAX_YAW_RATE,
            SHUTTLE_MAX_YAW_RATE
          );
          shuttleYawVel += THREE.MathUtils.clamp(
            desYawVel - shuttleYawVel,
            -SHUTTLE_MAX_YAW_ACC * dt,
            SHUTTLE_MAX_YAW_ACC * dt
          );
          shuttleYaw += shuttleYawVel * dt;

          // Slow acceleration up to Silver Zephyr top speed (17.5 m/s) on straight runs; eases gently for turns & docking
          const align = Math.max(0, Math.cos(yawErr));
          const rawTargetSpeed =
            SHUTTLE_TURN_SPEED + (SHUTTLE_MAX_SPEED - SHUTTLE_TURN_SPEED) * (align * align);
          let targetSpeed = avoidingTower
            ? Math.min(rawTargetSpeed, SHUTTLE_TURN_SPEED + 2.5)
            : rawTargetSpeed;
          if (shuttleLeg === 'approachDock') {
            const dockCap = THREE.MathUtils.clamp(distToDock * 0.145, 2.2, SHUTTLE_MAX_SPEED);
            targetSpeed = Math.min(targetSpeed, dockCap);
          }
          const accelLimit = shuttleLeg === 'approachDock' ? SHUTTLE_MAX_ACCEL * 1.45 : SHUTTLE_MAX_ACCEL;
          shuttleSpeed += THREE.MathUtils.clamp(
            targetSpeed - shuttleSpeed,
            -accelLimit * dt,
            accelLimit * dt
          );

          const fwdX = Math.sin(shuttleYaw);
          const fwdZ = Math.cos(shuttleYaw);
          shuttlePosX += fwdX * shuttleSpeed * dt;
          shuttlePosZ += fwdZ * shuttleSpeed * dt;

          // Hard horizontal safety envelope around supertall towers so shuttle can never clip into them
          for (let pass = 0; pass < 3; pass++) {
            let moved = false;
            for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
              const b = skyObstacles[bIdx];
              if (b.maxY < TALL_TOWER_MIN_Y || b.maxY + shuttleDrop + 6.0 <= shuttlePosY) continue;
              const obCx = (b.minX + b.maxX) * 0.5;
              const obCz = (b.minZ + b.maxZ) * 0.5;
              const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
              const hardR = obR + shuttleHalfLen + 12.0;
              const vx = shuttlePosX - obCx;
              const vz = shuttlePosZ - obCz;
              const dist = Math.hypot(vx, vz);
              if (dist < hardR) {
                const nx = dist > 1e-3 ? vx / dist : 0;
                const nz = dist > 1e-3 ? vz / dist : 1;
                shuttlePosX = obCx + nx * hardR;
                shuttlePosZ = obCz + nz * hardR;
                moved = true;
              }
            }
            if (!moved) break;
          }

          // Altitude profile: 155m over the city/player, climbing to Colossus underbelly altitude and rising cleanly into the clamp
          let desiredAlt: number;
          if (shuttleLeg === 'approachDock') {
            const liftT = THREE.MathUtils.clamp((185 - distToDock) / 160, 0, 1);
            const smoothLift = liftT * liftT * (3 - 2 * liftT);
            desiredAlt = THREE.MathUtils.lerp(_shuttleAlignWorld.y, _shuttleDockWorld.y, smoothLift);
          } else if (shuttleLeg === 'alignDock') {
            desiredAlt = _shuttleAlignWorld.y;
          } else if (shuttleLeg === 'undocking') {
            desiredAlt = _shuttleUndockWorld.y;
          } else {
            const tCol = THREE.MathUtils.clamp(
              distToPlayer / Math.max(200, distToPlayer + distToColossus),
              0,
              1
            );
            const smoothCol = tCol * tCol * (3 - 2 * tCol);
            desiredAlt = THREE.MathUtils.lerp(
              SHUTTLE_PLAYER_ALT,
              Math.min(SHUTTLE_COLOSSUS_ALT, _shuttleStageWorld.y),
              smoothCol
            );
          }

          // Ensure clearance above normal city spires along the shuttle's track (supertall towers are steered around horizontally)
          for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
            const b = skyObstacles[bIdx];
            if (b.maxY >= TALL_TOWER_MIN_Y || b.maxY + shuttleDrop + 8.0 <= desiredAlt) continue;
            const cxBox =
              shuttlePosX < b.minX ? b.minX : shuttlePosX > b.maxX ? b.maxX : shuttlePosX;
            const czBox =
              shuttlePosZ < b.minZ ? b.minZ : shuttlePosZ > b.maxZ ? b.maxZ : shuttlePosZ;
            const dSq =
              (shuttlePosX - cxBox) * (shuttlePosX - cxBox) +
              (shuttlePosZ - czBox) * (shuttlePosZ - czBox);
            if (dSq < (shuttleHalfLen + shuttleClearR) * (shuttleHalfLen + shuttleClearR)) {
              const needed = b.maxY + shuttleDrop + 10.0;
              if (needed > desiredAlt && dSq < shuttleClearSq * 9.0) {
                desiredAlt = needed;
              }
            }
          }

          const bobScale = shuttleLeg === 'approachDock' ? THREE.MathUtils.clamp(distToDock / 120, 0, 1) : 1.0;
          const targetAlt = desiredAlt + Math.sin(elapsed * 0.27 + a.bobPhase) * 2.1 * bobScale;
          const desVy = THREE.MathUtils.clamp(
            (targetAlt - shuttlePosY) * 0.26,
            -SHUTTLE_MAX_VY,
            SHUTTLE_MAX_VY
          );
          shuttleVelY += THREE.MathUtils.clamp(
            desVy - shuttleVelY,
            -SHUTTLE_MAX_AY * dt,
            SHUTTLE_MAX_AY * dt
          );
          shuttlePosY += shuttleVelY * dt;

          const targetRoll = THREE.MathUtils.clamp(-shuttleYawVel * 1.35, -0.11, 0.11);
          shuttleRoll = THREE.MathUtils.damp(shuttleRoll, targetRoll, 1.8, dt);
          bankAngle = shuttleRoll;

          x = shuttlePosX;
          y = shuttlePosY;
          z = shuttlePosZ;
          const pitchSlope = THREE.MathUtils.clamp(
            shuttleVelY / Math.max(shuttleSpeed, 4.0),
            -0.14,
            0.14
          );
          nx = x + fwdX * 8.0;
          ny = y + pitchSlope * 8.0;
          nz = z + fwdZ * 8.0;
        }
      } else {
        const ang = a.phase + elapsed * a.angularSpeed;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const orbitOffX = a.center.x + cosA * a.radiusX;
        const orbitOffZ = a.center.y + sinA * a.radiusZ;
        const orbitCenterX = playerInsideFlagship ? lowTargetSqX : playerPos.x;
        const orbitCenterZ = playerInsideFlagship ? lowTargetSqZ : playerPos.z;

        const rawX = orbitCenterX + orbitOffX;
        const rawZ = orbitCenterZ + orbitOffZ;
        const targetVx = -sinA * a.radiusX * a.angularSpeed;
        const targetVz = cosA * a.radiusZ * a.angularSpeed;
        const orbitAx = -cosA * a.radiusX * a.angularSpeed * a.angularSpeed;
        const orbitAz = -sinA * a.radiusZ * a.angularSpeed * a.angularSpeed;
        y = a.altitude + Math.sin(elapsed * 0.35 + a.bobPhase) * 2.4;

        const highHalfLen = 38 * a.scaleFactor;
        const highDrop = 11.4 * a.scaleFactor;
        const targetSafe = deflectAroundTallTowers(
          rawX,
          rawZ,
          y,
          highDrop,
          highHalfLen + 14.0,
          skyObstacles,
          targetVx,
          targetVz
        );

        if (!highKinematicsInit) {
          highKinematicsInit = true;
          highPosX = targetSafe.x;
          highPosZ = targetSafe.z;
          highVelX = targetVx;
          highVelZ = targetVz;
          highAccX = orbitAx;
          highAccZ = orbitAz;
          const vLen0 = Math.max(0.0001, Math.hypot(targetVx, targetVz));
          highFwdX = targetVx / vLen0;
          highFwdZ = targetVz / vLen0;
          highYaw = Math.atan2(highFwdX, highFwdZ);
          highYawVel = 0;
          highRoll = a.angularSpeed > 0 ? -0.028 : 0.028;
        }

        const errX = targetSafe.x - highPosX;
        const errZ = targetSafe.z - highPosZ;
        const errDist = Math.hypot(errX, errZ);
        let desAx: number;
        let desAz: number;
        if (errDist > 1e-4) {
          const linSpeed = (HIGH_KP_XZ / HIGH_KD_XZ) * errDist;
          const brakeSpeed = Math.sqrt(2.0 * HIGH_BRAKE_ACC_XZ * errDist);
          const approachSpeed = Math.min(linSpeed, brakeSpeed, HIGH_MAX_SPEED_XZ);
          let desVx = targetVx + (errX / errDist) * approachSpeed;
          let desVz = targetVz + (errZ / errDist) * approachSpeed;
          const desVLen = Math.hypot(desVx, desVz);
          if (desVLen > HIGH_MAX_SPEED_XZ) {
            const vScale = HIGH_MAX_SPEED_XZ / desVLen;
            desVx *= vScale;
            desVz *= vScale;
          }
          desAx = orbitAx + HIGH_KD_XZ * (desVx - highVelX);
          desAz = orbitAz + HIGH_KD_XZ * (desVz - highVelZ);
        } else {
          desAx = orbitAx + HIGH_KD_XZ * (targetVx - highVelX);
          desAz = orbitAz + HIGH_KD_XZ * (targetVz - highVelZ);
        }
        const trackAccMag = Math.hypot(desAx, desAz);
        if (trackAccMag > HIGH_MAX_ACC_XZ) {
          const scaleTrack = HIGH_MAX_ACC_XZ / trackAccMag;
          desAx *= scaleTrack;
          desAz *= scaleTrack;
        }

        const highSpdNow = Math.hypot(highVelX, highVelZ);
        const lookFwdX = highSpdNow > 0.08 ? highVelX / highSpdNow : highFwdX;
        const lookFwdZ = highSpdNow > 0.08 ? highVelZ / highSpdNow : highFwdZ;
        let avoidAx = 0;
        let avoidAz = 0;
        for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
          const b = skyObstacles[bIdx];
          if (b.maxY < TALL_TOWER_MIN_Y || b.maxY + highDrop + 8.0 <= y) continue;
          const obCx = (b.minX + b.maxX) * 0.5;
          const obCz = (b.minZ + b.maxZ) * 0.5;
          const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
          const softR = obR + highHalfLen + 28.0 + highSpdNow * 3.5;
          const vx = highPosX - obCx;
          const vz = highPosZ - obCz;
          const dist = Math.hypot(vx, vz);
          if (dist < softR) {
            const nxOb = dist > 1e-3 ? vx / dist : 0;
            const nzOb = dist > 1e-3 ? vz / dist : 1;
            const proximity = 1.0 - dist / softR;
            const repulse = HIGH_MAX_ACC_XZ * (0.45 + 1.15 * proximity);
            const tangSign = nxOb * lookFwdZ - nzOb * lookFwdX >= 0 ? -1 : 1;
            avoidAx += nxOb * repulse - nzOb * tangSign * repulse * 0.35;
            avoidAz += nzOb * repulse + nxOb * tangSign * repulse * 0.35;
          }
        }

        desAx += avoidAx;
        desAz += avoidAz;
        const desAccMag = Math.hypot(desAx, desAz);
        if (desAccMag > HIGH_MAX_ACC_XZ) {
          const scaleAcc = HIGH_MAX_ACC_XZ / desAccMag;
          desAx *= scaleAcc;
          desAz *= scaleAcc;
        }

        const jerkX = THREE.MathUtils.clamp(
          (desAx - highAccX) * HIGH_KJ_XZ,
          -HIGH_MAX_JERK_XZ,
          HIGH_MAX_JERK_XZ
        );
        const jerkZ = THREE.MathUtils.clamp(
          (desAz - highAccZ) * HIGH_KJ_XZ,
          -HIGH_MAX_JERK_XZ,
          HIGH_MAX_JERK_XZ
        );
        highAccX += jerkX * dt;
        highAccZ += jerkZ * dt;
        const accMag = Math.hypot(highAccX, highAccZ);
        if (accMag > HIGH_MAX_ACC_XZ) {
          const scaleAcc = HIGH_MAX_ACC_XZ / accMag;
          highAccX *= scaleAcc;
          highAccZ *= scaleAcc;
        }

        highVelX += highAccX * dt;
        highVelZ += highAccZ * dt;
        const velMag = Math.hypot(highVelX, highVelZ);
        if (velMag > HIGH_MAX_SPEED_XZ) {
          const scaleVel = HIGH_MAX_SPEED_XZ / velMag;
          highVelX *= scaleVel;
          highVelZ *= scaleVel;
        }

        highPosX += highVelX * dt;
        highPosZ += highVelZ * dt;

        // Hard horizontal safety envelope around supertall towers reaching high-circler altitude
        for (let pass = 0; pass < 3; pass++) {
          let moved = false;
          for (let bIdx = 0; bIdx < skyObstacles.length; bIdx++) {
            const b = skyObstacles[bIdx];
            if (b.maxY < TALL_TOWER_MIN_Y || b.maxY + highDrop + 6.0 <= y) continue;
            const obCx = (b.minX + b.maxX) * 0.5;
            const obCz = (b.minZ + b.maxZ) * 0.5;
            const obR = Math.hypot((b.maxX - b.minX) * 0.5, (b.maxZ - b.minZ) * 0.5);
            const hardR = obR + highHalfLen + 14.0;
            const vx = highPosX - obCx;
            const vz = highPosZ - obCz;
            const dist = Math.hypot(vx, vz);
            if (dist < hardR) {
              const nxOb = dist > 1e-3 ? vx / dist : 0;
              const nzOb = dist > 1e-3 ? vz / dist : 1;
              highPosX = obCx + nxOb * hardR;
              highPosZ = obCz + nzOb * hardR;
              const inward = highVelX * nxOb + highVelZ * nzOb;
              if (inward < 0) {
                highVelX -= nxOb * inward;
                highVelZ -= nzOb * inward;
              }
              moved = true;
            }
          }
          if (!moved) break;
        }

        if (velMag > 0.05) {
          const targetYaw = Math.atan2(highVelX, highVelZ);
          const yawErr = Math.atan2(
            Math.sin(targetYaw - highYaw),
            Math.cos(targetYaw - highYaw)
          );
          const desYawVel = THREE.MathUtils.clamp(
            yawErr * 0.72,
            -HIGH_MAX_YAW_VEL,
            HIGH_MAX_YAW_VEL
          );
          highYawVel += THREE.MathUtils.clamp(
            desYawVel - highYawVel,
            -HIGH_MAX_YAW_ACC * dt,
            HIGH_MAX_YAW_ACC * dt
          );
          highYaw += highYawVel * dt;
          highFwdX = Math.sin(highYaw);
          highFwdZ = Math.cos(highYaw);
        }

        const latAcc = highFwdZ * highAccX - highFwdX * highAccZ;
        const targetRoll = THREE.MathUtils.clamp(
          -highYawVel * 0.55 - latAcc * 0.18,
          -0.075,
          0.075
        );
        highRoll = THREE.MathUtils.damp(highRoll, targetRoll, 2.2, dt);
        bankAngle = highRoll;

        fleetAnchorX = highPosX - orbitOffX;
        fleetAnchorZ = highPosZ - orbitOffZ;

        x = highPosX;
        z = highPosZ;
        nx = x + highFwdX * 6.0;
        ny = y;
        nz = z + highFwdZ * 6.0;
      }

      _currPos.set(x, y, z);
      _nextPos.set(nx, ny, nz);
      _dir.subVectors(_nextPos, _currPos).normalize();

      a.group.position.copy(_currPos);

      _zeppSphere.center.set(_currPos.x, _currPos.y - 24 * a.scaleFactor, _currPos.z);
      _zeppSphere.radius = 78 * a.scaleFactor;
      const actorOpacity = a.isColossusShuttle ? 1.0 : fleetOpacity;
      const visibleInView =
        renderEnabled &&
        actorOpacity > 0.001 &&
        ((i === 0 && playerInsideFlagship) ||
          (!hideAllSky && frustum.intersectsSphere(_zeppSphere)));
      a.group.visible = visibleInView;
      a.group.userData.airshipEnabled = renderEnabled;

      if (visibleInView) {
        a.group.lookAt(_nextPos);
        a.group.rotateZ(bankAngle);

        const propSpinRate = a.isColossusShuttle
          ? shuttleLeg === 'docked'
            ? 2.5
            : 10 + shuttleSpeed * 0.85
          : 18;
        for (let p = 0; p < a.propellers.length; p++) {
          a.propellers[p].rotation.z += delta * propSpinRate;
        }

        a.searchlightGroup.rotation.x = Math.sin(elapsed * 0.42 + a.bobPhase) * 0.22 + 0.14;
        a.searchlightGroup.rotation.z = Math.cos(elapsed * 0.31 + a.bobPhase) * 0.26;
        a.navBeacon.visible = !a.isFlagship && Math.sin(elapsed * 2.6 + a.bobPhase) > -0.35;

        a.group.updateWorldMatrix(true, true);
      } else if ((i === 0 && playerInsideFlagship) || (renderEnabled && actorOpacity > 0.001 && !hideAllSky)) {
        // Keep transform fresh for ground shadow projection even when the airship itself is frustum-culled
        a.group.lookAt(_nextPos);
        a.group.rotateZ(bankAngle);
        a.group.updateWorldMatrix(true, false);
      }

      if (actorOpacity > 0.001) {
        const dist = _currPos.distanceTo(playerPos);
        if (dist < nearestDistance) {
          nearestDistance = dist;
          nearestActor = a;
        }
      }
    }

    // Distant enormous ocean Zeppelin + 2 normal-sized low-detail escorts:
    // Always rendered when on the surface (no frustum culling, unaffected by fleet fade).
    const showOceanColossus = renderEnabled && !hideAllSky;
    oceanColossus.group.visible = showOceanColossus;
    oceanColossus.shadowProxy.userData.airshipEnabled = showOceanColossus;
    for (let e = 0; e < oceanColossus.escorts.length; e++) {
      oceanColossus.escorts[e].group.userData.airshipEnabled = showOceanColossus;
    }
    if (showOceanColossus) {
      const cm = colossusWorldMatrix.elements;
      oceanColossus.spotUniforms.uColCenterPos.value.set(cm[12], cm[13], cm[14]);
      oceanColossus.spotUniforms.uColRightAxis.value.set(cm[0], cm[1], cm[2]).normalize();
      oceanColossus.spotUniforms.uColInvMatrix.value.copy(colossusWorldMatrix).invert();

      // Smoothly switch escort spotlights to track the shuttle airship when it approaches the Colossus
      const shuttleDistToCol = Math.hypot(shuttlePosX - colossusX, shuttlePosZ - colossusZ);
      const rawTrack = shuttleInit ? THREE.MathUtils.clamp((660 - shuttleDistToCol) / 140, 0, 1) : 0;
      const trackBlend = rawTrack * rawTrack * (3 - 2 * rawTrack);
      if (trackBlend > 0.001) {
        _colossusShuttleLocal
          .set(shuttlePosX, shuttlePosY, shuttlePosZ)
          .applyMatrix4(oceanColossus.spotUniforms.uColInvMatrix.value);
      }

      for (let e = 0; e < oceanColossus.escorts.length; e++) {
        const esc = oceanColossus.escorts[e];
        const ex = esc.baseX + Math.sin(elapsed * 0.17 + esc.phase) * 6.0;
        const ey = esc.baseY + Math.sin(elapsed * 0.28 + esc.phase) * 3.2;
        const ez = esc.baseZ + Math.cos(elapsed * 0.15 + esc.phase) * 8.0;
        esc.group.position.set(ex, ey, ez);
        esc.group.rotation.set(
          Math.sin(elapsed * 0.22 + esc.phase) * 0.018,
          Math.sin(elapsed * 0.13 + esc.phase) * 0.04,
          Math.cos(elapsed * 0.25 + esc.phase) * 0.025
        );

        // Randomized smooth sideways and up/down spotlight sweep across (and occasionally past) the Colossus
        esc.retargetTimer -= fadeDt;
        if (esc.retargetTimer <= 0) {
          esc.retargetTimer = 2.6 + Math.random() * 4.4;
          esc.goalZ = (Math.random() * 2 - 1) * 410;
          // Range -95..+95m exceeds the +/-42m hull radius so beams naturally sweep above/below and sometimes miss
          esc.goalY = (Math.random() * 2 - 1) * 95;
          esc.sweepStiffness = 0.42 + Math.random() * 0.65;
        }
        const omega = esc.sweepStiffness;
        const accelZ = (esc.goalZ - esc.currZ) * (omega * omega) - esc.velZ * (1.85 * omega);
        const accelY = (esc.goalY - esc.currY) * (omega * omega) - esc.velY * (1.85 * omega);
        esc.velZ += accelZ * fadeDt;
        esc.velY += accelY * fadeDt;
        esc.currZ += esc.velZ * fadeDt;
        esc.currY += esc.velY * fadeDt;

        const targetZ = esc.currZ + Math.sin(elapsed * 0.37 + esc.phase) * 14;
        const targetY = esc.currY + Math.cos(elapsed * 0.53 + esc.phase * 1.9) * 8;
        _colossusTargetPos.set(0, targetY, targetZ);
        if (trackBlend > 0.001) {
          _colossusTargetPos.lerp(_colossusShuttleLocal, trackBlend);
        }

        // Spotlight originates from the escort's ventral searchlight mount
        _colossusLampPos.set(ex - esc.sideSign * 1.6, ey - 9.8, ez + 5.0);
        _colossusBeamDir.subVectors(_colossusTargetPos, _colossusLampPos).normalize();

        esc.beamMesh.position.copy(_colossusLampPos);
        esc.beamMesh.quaternion.setFromUnitVectors(_colossusZAxis, _colossusBeamDir);

        // Update real skin-lighting shader uniforms in world space
        const spotPosOut =
          e === 0
            ? oceanColossus.spotUniforms.uColSpotPos0.value
            : oceanColossus.spotUniforms.uColSpotPos1.value;
        const spotDirOut =
          e === 0
            ? oceanColossus.spotUniforms.uColSpotDir0.value
            : oceanColossus.spotUniforms.uColSpotDir1.value;
        spotPosOut.copy(_colossusLampPos).applyMatrix4(colossusWorldMatrix);
        spotDirOut.copy(_colossusBeamDir).transformDirection(colossusWorldMatrix).normalize();
      }

      oceanColossus.group.updateWorldMatrix(true, true);
    }

    let pan = 0;
    let elevationFactor = 0;
    if (nearestActor) {
      const dx = nearestActor.group.position.x - playerPos.x;
      const dz = nearestActor.group.position.z - playerPos.z;
      const horiz = Math.max(1, Math.hypot(dx, dz));
      pan = THREE.MathUtils.clamp(dx / horiz, -1, 1);
      const nearestOpacity = nearestActor.isColossusShuttle ? 1.0 : fleetOpacity;
      elevationFactor = THREE.MathUtils.clamp(1 - nearestDistance / 320, 0, 1) * nearestOpacity;
    }

    return { nearestDistance, pan, elevationFactor };
  };

  const _colossusBaseSpotColor = new THREE.Color(0xfff0cc);
  let surfaceSpotlightFactor = 1.0;

  const setAtmosphereSun = (sunAmount: number): void => {
    const nightFactor = THREE.MathUtils.clamp(1.0 - sunAmount * 2.2, 0, 1);
    if (Math.abs(nightFactor - surfaceSpotlightFactor) < 0.0005) return;
    surfaceSpotlightFactor = nightFactor;
    const showSpots = nightFactor > 0.005;
    for (let i = 0; i < actors.length; i++) {
      actors[i].searchlightGroup.visible = showSpots;
    }
    oceanColossus.spotUniforms.uBeamStrength.value = nightFactor;
    oceanColossus.spotUniforms.uColSpotColor.value
      .copy(_colossusBaseSpotColor)
      .multiplyScalar(nightFactor);
    for (let i = 0; i < oceanColossus.escorts.length; i++) {
      oceanColossus.escorts[i].beamMesh.visible = showSpots;
    }
  };

  const getSearchlights = (out: ConeLightData[]): void => {
    out.length = 0;
    if (!renderEnabled || surfaceSpotlightFactor <= 0.005) return;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (!a.group.visible) continue;
      const actorOpacity = a.isColossusShuttle ? 1.0 : fleetOpacity;
      if (actorOpacity <= 0.001) continue;
      const m = a.searchlightGroup.matrixWorld.elements;
      const sl = searchlightPool[i];
      sl.origin.set(m[12], m[13], m[14]);
      sl.direction.set(-m[4], -m[5], -m[6]).normalize();
      sl.intensity = baseSearchlightIntensities[i] * actorOpacity * surfaceSpotlightFactor;
      out.push(sl);
    }
  };

  const getAirshipLights = (out: ConeLightData[]): void => {
    out.length = 0;
    if (!renderEnabled || fleetOpacity <= 0.001) return;
    const flagship = actors[0];
    if (!flagship || !flagship.group.visible) return;
    const mw = flagship.group.matrixWorld;
    for (let i = 0; i < gondolaLightConfigs.length; i++) {
      const cfg = gondolaLightConfigs[i];
      const l = gondolaLightPool[i];
      l.origin.copy(cfg.localPos).applyMatrix4(mw);
      _localTemp.copy(cfg.localDir).transformDirection(mw).normalize();
      l.direction.copy(_localTemp);
      l.intensity = baseGondolaLightIntensities[i] * fleetOpacity;
    }
    if (lastFlagshipLocalY > -7.8) {
      out.push(gondolaLightPool[3], gondolaLightPool[1], gondolaLightPool[2], gondolaLightPool[0]);
    } else {
      out.push(gondolaLightPool[0], gondolaLightPool[1], gondolaLightPool[2], gondolaLightPool[3]);
    }
  };

  const _invFlagshipWorld = new THREE.Matrix4();
  const _localConeOrigin = new THREE.Vector3();
  const _localConeDir = new THREE.Vector3();
  const _localConeScratch: ConeLightData = {
    id: '',
    origin: _localConeOrigin,
    direction: _localConeDir,
    cosInner: 0,
    cosOuter: 0,
    sinOuter: 0,
    range: 0,
    color: 0,
    intensity: 0,
    isUnderground: false,
  };

  const appendGondolaShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    if (!renderEnabled) return ptr;
    const flagship = actors[0];
    if (!flagship || !flagship.group.visible || !flagshipLayout) return ptr;
    const mw = flagship.group.matrixWorld;
    const isFlashlight = cone.id === 'player_flashlight';
    const isAirbagUtility = cone.id === 'zepp_airbag_utility';
    const cullToLocalCone = isFlashlight || isAirbagUtility;

    if (cullToLocalCone) {
      _invFlagshipWorld.copy(mw).invert();
      _localConeOrigin.copy(cone.origin).applyMatrix4(_invFlagshipWorld);
      _localConeDir.copy(cone.direction).transformDirection(_invFlagshipWorld).normalize();
      _localConeScratch.cosInner = cone.cosInner;
      _localConeScratch.cosOuter = cone.cosOuter;
      _localConeScratch.sinOuter = cone.sinOuter;
      _localConeScratch.range = cone.range / flagship.scaleFactor;
    }

    const appendMatrices = (matsList: THREE.Matrix4[]): void => {
      for (let i = 0; i < matsList.length; i++) {
        const m = matsList[i];
        if (cullToLocalCone) {
          const e = m.elements;
          const cx = e[12];
          const cy = e[13];
          const cz = e[14];
          const hx = e[0] * 0.5;
          const hy = e[5] * 0.5;
          const hz = e[10] * 0.5;
          if (isAirbagUtility && cy - hy > _localConeOrigin.y) {
            continue;
          }
          if (
            Math.abs(_localConeOrigin.x - cx) <= hx + 0.05 &&
            Math.abs(_localConeOrigin.y - cy) <= hy + 0.05 &&
            Math.abs(_localConeOrigin.z - cz) <= hz + 0.05
          ) {
            continue;
          }
          const radius = Math.hypot(hx, hy, hz);
          if (!sphereIntersectsCone(cx, cy, cz, radius, _localConeScratch)) {
            continue;
          }
        }
        _gondolaWorldMat.multiplyMatrices(mw, m);
        const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          UNIT_BOX_OCCLUDER,
          _gondolaWorldMat,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );
      }
    };

    appendMatrices(flagshipLayout.gondolaOccluderMatrices);
    if (isFlashlight || isAirbagUtility) {
      appendMatrices(flagshipLayout.interiorExtraOccluderMatrices);
    }
    return ptr;
  };

  const collidesFlagshipXZ = (
    lx: number,
    lz: number,
    r: number,
    footY: number,
    headY: number
  ): boolean => {
    if (!flagshipLayout) return false;
    const boxes = flagshipLayout.colliders;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const minY = b.minY ?? -20;
      if (b.maxY < footY + 0.32 || minY > headY) continue;
      if (lx + r > b.minX && lx - r < b.maxX && lz + r > b.minZ && lz - r < b.maxZ) {
        return true;
      }
    }
    return false;
  };

  const getFlagshipLocalGroundY = (lx: number, lz: number, currentFootY: number): number => {
    if (!flagshipLayout) return -11.0;

    let stairY: number | null = null;
    let stairDiff = Infinity;
    for (let i = 0; i < flagshipLayout.stairs.length; i++) {
      const st = flagshipLayout.stairs[i];
      if (
        lx >= st.minX - 0.14 &&
        lx <= st.maxX + 0.14 &&
        lz >= st.minZ - 0.14 &&
        lz <= st.maxZ + 0.14
      ) {
        const span = st.maxZ - st.minZ;
        const rawT = THREE.MathUtils.clamp((lz - st.minZ) / span, 0, 1);
        const t = st.dir === 1 ? rawT : 1 - rawT;
        const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
        const deltaY = sy - currentFootY;
        if (deltaY >= -0.95 && deltaY <= 0.95 && Math.abs(deltaY) < stairDiff) {
          stairDiff = Math.abs(deltaY);
          stairY = sy;
        }
      }
    }
    if (stairY !== null) return stairY;

    let floorY: number | null = null;
    let floorDiff = Infinity;
    for (let i = 0; i < flagshipLayout.floors.length; i++) {
      const fl = flagshipLayout.floors[i];
      if (
        lx >= fl.minX - 0.12 &&
        lx <= fl.maxX + 0.12 &&
        lz >= fl.minZ - 0.12 &&
        lz <= fl.maxZ + 0.12
      ) {
        const deltaY = fl.y - currentFootY;
        if (deltaY <= 1.25 && Math.abs(deltaY) < floorDiff) {
          floorDiff = Math.abs(deltaY);
          floorY = fl.y;
        }
      }
    }
    return floorY !== null ? floorY : currentFootY;
  };

  const computeFlagshipEyeWorld = (
    localFootPos: THREE.Vector3,
    bobX: number,
    bobY: number,
    outEyeWorld: THREE.Vector3
  ): void => {
    const flagship = actors[0];
    const eyeLocal = (PLAYER_EYE_WORLD + bobY) / flagship.scaleFactor;
    const xOff = bobX / flagship.scaleFactor;
    _localTemp.set(localFootPos.x + xOff, localFootPos.y + eyeLocal, localFootPos.z);
    _localTemp.applyMatrix4(flagship.group.matrixWorld);
    outEyeWorld.copy(_localTemp);
  };

  const resolveFlagshipMovement = (
    localFootPos: THREE.Vector3,
    worldVx: number,
    worldVz: number,
    delta: number,
    outEyeWorld: THREE.Vector3
  ): FlagshipRideState => {
    const flagship = actors[0];
    const invScale = 1 / flagship.scaleFactor;
    // Flagship +Z forward in world is (lowFwdX, lowFwdZ); +X starboard is (lowFwdZ, -lowFwdX)
    const lvx = (worldVx * lowFwdZ - worldVz * lowFwdX) * invScale;
    const lvz = (worldVx * lowFwdX + worldVz * lowFwdZ) * invScale;

    const rLocal = PLAYER_RADIUS_WORLD * invScale;
    const footY = localFootPos.y;
    const headY = footY + 1.82 * invScale;

    const nextLx = localFootPos.x + lvx * delta;
    if (!collidesFlagshipXZ(nextLx, localFootPos.z, rLocal, footY, headY)) {
      localFootPos.x = nextLx;
    }

    const nextLz = localFootPos.z + lvz * delta;
    if (!collidesFlagshipXZ(localFootPos.x, nextLz, rLocal, footY, headY)) {
      localFootPos.z = nextLz;
    }

    const targetLocalY = getFlagshipLocalGroundY(localFootPos.x, localFootPos.z, localFootPos.y);
    localFootPos.y = THREE.MathUtils.damp(localFootPos.y, targetLocalY, 18, delta);
    lastFlagshipLocalY = localFootPos.y;

    computeFlagshipEyeWorld(localFootPos, 0, 0, outEyeWorld);

    let zoneLabel = 'Flagship Airship · Observation Gondola';
    if (localFootPos.y >= -3.1) {
      zoneLabel = 'Flagship Airship · Gas-Cell Airbag';
    } else if (localFootPos.y >= -7.8) {
      zoneLabel = 'Flagship Airship · Hull Promenade';
    } else if (localFootPos.z >= 15.2) {
      zoneLabel = 'Flagship Airship · Forward Bridge';
    }

    const deltaYaw = Math.atan2(
      Math.sin(lowYaw - prevLowYaw),
      Math.cos(lowYaw - prevLowYaw)
    );
    return { zoneLabel, deltaYaw };
  };

  return {
    group: fleetGroup,
    actors,
    update,
    setRenderEnabled,
    setAtmosphereSun,
    getRelocationState: () => ({
      phase: relocPhase,
      opacity: fleetOpacity,
      timer: relocTimer,
      anchorX: fleetAnchorX,
      anchorZ: fleetAnchorZ,
    }),
    getSearchlights,
    getAirshipLights,
    appendGondolaShadowOccluders,
    getFlagshipYaw: () => lowYaw,
    getFlagshipWorldPosition: (out: THREE.Vector3) => {
      out.set(lowPosX, lowPosY, lowPosZ);
    },
    getFlagshipBoardingLocalPos: (out: THREE.Vector3) => {
      lastFlagshipLocalY = -11.0;
      out.set(0, -11.0, 15.2);
    },
    resolveFlagshipMovement,
    computeFlagshipEyeWorld,
    getFlagshipLocalY: () => lastFlagshipLocalY,
    getFlagshipRainShelterObb: (out: RainShelterObb): boolean => {
      const flagship = actors[0];
      if (!flagship) return false;
      flagship.group.updateMatrixWorld();
      const mat = flagship.group.matrixWorld;
      const s = flagship.scaleFactor;

      mat.extractBasis(out.right, out.up, out.forward);
      out.right.normalize();
      out.up.normalize();
      out.forward.normalize();

      if (lastFlagshipLocalY < -7.8) {
        // Underslung observation gondola, forward bridge & Stair 1 well
        // Ship-local x ∈ [-2.24, 2.24], y ∈ [-11.0, -8.25] (stairwell to -6.0), z ∈ [-2.2, 20.0]
        out.center.set(0, -8.8, 8.9).applyMatrix4(mat);
        out.halfExtents.set(2.38 * s, 2.95 * s, 11.35 * s);
      } else {
        // Upper hull promenade (Deck 2, y=-6.0) & gas-cell airbag chamber (Deck 3, y=-2.2)
        out.center.set(0, 0, 0).applyMatrix4(mat);
        out.halfExtents.set(8.6 * s, 9.2 * s, 31.0 * s);
      }
      return true;
    },
    getFlagshipInteriorTemplate: () => flagshipLayout?.interiorOccluderTemplate ?? null,
    getShadowGroups: () => [
      ...actors.map((a) => a.group),
      oceanColossus.shadowProxy,
      ...oceanColossus.escorts.map((e) => e.group),
    ],
    dispose: () => {
      sharedGeos.forEach((g) => g.dispose());
      sharedMats.forEach((m) => m.dispose());
      sharedTexs.forEach((t) => t.dispose());
    },
  };
}
