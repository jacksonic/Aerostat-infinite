import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HISTORICAL_ARTIFACTS, STREET_LETTERS } from '../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelInteriorZone,
  HotelStairFlight,
  LightAnchor,
  StaticCarHeadlightRig,
  StaticOccluderRecord,
  StoryArtifactTemplate,
  SubwayStationZone,
  WorldArtifact,
} from '../types/world';
import {
  formatStreetAddress,
  generateHotelName,
  generatePlazaName,
  hashCoords,
  mulberry32,
} from '../utils/prng';
import { createCommonsArchLibrary } from './commonsArches';
import { MaterialLibrary } from './materials';
import {
  DynamicHotelDoorState,
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  buildStaticShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
} from './shadowVolumes';
import {
  OCEAN_START_BZ,
  PIER_MAX_X,
  PIER_MIN_X,
  SEAWALL_Z,
  WATERFRONT_BZ,
  createTitanicHarborSystem,
} from './titanicHarbor';

export const BLOCK_SIZE = 58;
export const STREET_WIDTH = 12;
export const GRID_STEP = BLOCK_SIZE + STREET_WIDTH; // 70m center-to-center

const SUBWAY_STATIONS = [
  '34th St · Penn Terminal',
  'Times Sq · 42nd St',
  '50th St · Radio City',
  '14th St · Union Sq',
  'Canal St · Broadway',
  'Fulton St · Exchange',
  'Lexington · 59th St',
  'Columbus Cir · 59th',
  'Wall St · Trinity',
  'Grand Central · 42nd',
  '23rd St · Flatiron',
  'Astor Pl · Cooper Sq',
];

export interface CityGenerator {
  rootGroup: THREE.Group;
  shadowVolumeRoot: THREE.Group;
  activeBlocks: Map<string, CityBlockRecord>;
  updateAroundPlayer: (playerX: number, playerZ: number) => void;
  cullBlocks: (frustum: THREE.Frustum, playerPos: THREE.Vector3, elapsed?: number) => void;
  updateHotelDoors: (playerPos: THREE.Vector3, delta: number) => void;
  getVisibleHotelDoors: () => DynamicHotelDoorState[];
  getSurfaceOccluders: () => StaticOccluderRecord[];
  getUndergroundOccluders: () => StaticOccluderRecord[];
  getVisibleHotelInteriorOccluders: () => StaticOccluderRecord[];
  getVisibleHotelInteriorLights: (out: ConeLightData[]) => void;
  getVisibleShoreLights: (
    camPos: THREE.Vector3,
    frustum: THREE.Frustum,
    out: ConeLightData[]
  ) => void;
  getVisibleCarHeadlights: (
    playerPos: THREE.Vector3,
    frustum: THREE.Frustum,
    out: StaticCarHeadlightRig[]
  ) => void;
  getCollidersNear: (x: number, z: number) => CollisionBox[];
  getGroundHeightAt: (x: number, z: number, currentFootY: number) => number;
  getActiveSubwayZones: () => SubwayStationZone[];
  getAllArtifacts: () => WorldArtifact[];
  getAllLightAnchors: () => LightAnchor[];
  getSkyObstacles: () => CollisionBox[];
  getOpenPlazas: () => Array<{ x: number; z: number }>;
  isHotelInteriorVisible: (hotelKey: string) => boolean;
  getBlockAt: (x: number, z: number) => CityBlockRecord | undefined;
  findNearestHotelEntrance: (x: number, z: number) => THREE.Vector3 | null;
  findNearestSubwayEntrance: (
    x: number,
    z: number
  ) => { position: THREE.Vector3; yaw: number } | null;
  dispose: () => void;
}

interface WindowBatch {
  dark: THREE.Matrix4[];
  lit: THREE.Matrix4[];
  boarded: THREE.Matrix4[];
}

interface BakedStaticPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  renderOrder: number;
  receiveShadow: boolean;
}

function bakeGroupToParts(
  group: THREE.Group,
  regGeoFn: <T extends THREE.BufferGeometry>(g: T) => T
): BakedStaticPart[] {
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  type Bucket = {
    mat: THREE.Material;
    renderOrder: number;
    receiveShadow: boolean;
    geos: THREE.BufferGeometry[];
  };
  const buckets = new Map<string, Bucket>();
  const matIds = new WeakMap<THREE.Material, number>();
  let nextMatId = 1;

  const pushGeoForMat = (
    src: THREE.BufferGeometry,
    xform: THREE.Matrix4,
    mat: THREE.Material,
    renderOrder: number,
    receiveShadow: boolean
  ) => {
    let mid = matIds.get(mat);
    if (mid === undefined) {
      mid = nextMatId++;
      matIds.set(mat, mid);
    }
    const key = `${mid}_${renderOrder}_${receiveShadow ? 1 : 0}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { mat, renderOrder, receiveShadow, geos: [] };
      buckets.set(key, bucket);
    }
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
    g.applyMatrix4(xform);
    bucket.geos.push(g);
  };

  group.traverse((obj) => {
    if ((obj as THREE.InstancedMesh).isInstancedMesh) {
      const inst = obj as THREE.InstancedMesh;
      const mat = Array.isArray(inst.material) ? inst.material[0] : inst.material;
      if (!mat) return;
      worldMat.multiplyMatrices(invRoot, inst.matrixWorld);
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, instMat);
        relMat.multiplyMatrices(worldMat, instMat);
        pushGeoForMat(inst.geometry, relMat, mat, inst.renderOrder, inst.receiveShadow);
      }
      return;
    }
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!mat) return;
      relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
      pushGeoForMat(mesh.geometry, relMat, mat, mesh.renderOrder, mesh.receiveShadow);
    }
  });

  const parts: BakedStaticPart[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.geos.length === 0) continue;
    let finalGeo: THREE.BufferGeometry;
    if (bucket.geos.length === 1) {
      finalGeo = regGeoFn(bucket.geos[0]);
    } else {
      const merged = mergeGeometries(bucket.geos, false);
      for (let i = 0; i < bucket.geos.length; i++) {
        bucket.geos[i].dispose();
      }
      if (!merged) continue;
      finalGeo = regGeoFn(merged);
    }
    finalGeo.computeBoundingBox();
    finalGeo.computeBoundingSphere();
    parts.push({
      geo: finalGeo,
      mat: bucket.mat,
      renderOrder: bucket.renderOrder,
      receiveShadow: bucket.receiveShadow,
    });
  }
  return parts;
}

const _winDummy = new THREE.Object3D();
const _instDummy = new THREE.Object3D();

// Helper to transform local XZ box to world AABB given block center + 90deg rotation steps
function localBoxToWorldAABB(
  cx: number,
  cz: number,
  rotSteps: number,
  lx: number,
  lz: number,
  halfW: number,
  halfD: number,
  maxY: number,
  minY = -0.5
): CollisionBox {
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));

  const wx = cx + lx * cos + lz * sin;
  const wz = cz - lx * sin + lz * cos;

  const w = rotSteps % 2 === 0 ? halfW : halfD;
  const d = rotSteps % 2 === 0 ? halfD : halfW;

  return {
    minX: wx - w,
    maxX: wx + w,
    minZ: wz - d,
    maxZ: wz + d,
    minY,
    maxY,
  };
}

function worldToLocalXZ(
  wx: number,
  wz: number,
  cx: number,
  cz: number,
  rotSteps: number
): [number, number] {
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  const dx = wx - cx;
  const dz = wz - cz;
  return [dx * cos - dz * sin, dx * sin + dz * cos];
}

function localToWorldXZ(
  lx: number,
  lz: number,
  cx: number,
  cz: number,
  rotSteps: number
): [number, number] {
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  return [cx + lx * cos + lz * sin, cz - lx * sin + lz * cos];
}

function localDirToWorld(
  dlx: number,
  dly: number,
  dlz: number,
  rotSteps: number
): THREE.Vector3 {
  const angle = rotSteps * (Math.PI / 2);
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  return new THREE.Vector3(dlx * cos + dlz * sin, dly, -dlx * sin + dlz * cos).normalize();
}

function pushLightAnchor(
  anchors: LightAnchor[],
  cx: number,
  cz: number,
  rotSteps: number,
  lx: number,
  ly: number,
  lz: number,
  color: number,
  baseIntensity: number,
  distance: number,
  decay: number,
  phase: number,
  isUnderground: boolean,
  hotelKey?: string,
  hasConeShadow = false,
  isShoreLight = false
): LightAnchor {
  const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
  const anchor: LightAnchor = {
    worldPos: new THREE.Vector3(wx, ly, wz),
    color,
    baseIntensity,
    distance,
    decay,
    phase,
    isUnderground,
    hotelKey,
    hasConeShadow,
    isShoreLight,
  };
  anchors.push(anchor);
  return anchor;
}

function applyBoxWorldUVs(
  geo: THREE.BoxGeometry,
  w: number,
  h: number,
  d: number,
  refU: number,
  refV = refU,
  vOffset = 0
): THREE.BoxGeometry {
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    let u = uv.getX(i);
    let v = uv.getY(i);
    if (nx > 0.5) {
      u *= d / refU;
      v = v * (h / refV) + vOffset;
    } else if (ny > 0.5) {
      u *= w / refU;
      v *= d / refV;
    } else {
      u *= w / refU;
      v = v * (h / refV) + vOffset;
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  return geo;
}

interface BuildingExteriorDetailOpts {
  x: number;
  z: number;
  yBase: number;
  h: number;
  w: number;
  d: number;
  wallMat: THREE.Material;
  mats: MaterialLibrary;
  includeCorners?: boolean;
  includeBasePlinth?: boolean;
  includeQuoins?: boolean;
  includeCornice?: boolean;
  solidCornice?: boolean;
  includeRoof?: boolean;
}

function appendBuildingExteriorDetails(
  targetGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  opts: BuildingExteriorDetailOpts
): void {
  const {
    x,
    z,
    yBase,
    h,
    w,
    d,
    wallMat,
    mats,
    includeCorners = true,
    includeBasePlinth = false,
    includeQuoins = true,
    includeCornice = true,
    solidCornice = true,
    includeRoof = true,
  } = opts;

  const trimMat = wallMat === mats.limestone ? mats.sootConcrete : mats.limestone;
  const corniceMat = mats.limestone;
  const topY = yBase + h;

  const pushBox = (
    bw: number,
    bh: number,
    bd: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    refU = 20
  ) => {
    const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU);
    tmpGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(px, py, pz);
    targetGroup.add(mesh);
  };

  if (includeCorners) {
    const pilasterW = 0.84;
    const cornerOffX = w / 2 - 0.22;
    const cornerOffZ = d / 2 - 0.22;
    const pilasterH = Math.max(0.5, h - 0.28);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = x + sx * cornerOffX;
        const cz = z + sz * cornerOffZ;

        // Vertical projecting corner pilaster framing both adjacent walls
        pushBox(pilasterW, pilasterH, pilasterW, cx, yBase + pilasterH / 2, cz, mats.limestone);

        if (includeBasePlinth) {
          pushBox(1.06, 1.32, 1.06, cx, yBase + 0.66, cz, trimMat);
        }

        if (includeQuoins) {
          const qStart = yBase + (includeBasePlinth ? 1.85 : 0.75);
          const qEnd = Math.min(topY - 1.25, yBase + 7.2);
          for (let qy = qStart; qy <= qEnd; qy += 1.25) {
            pushBox(0.96, 0.44, 0.96, cx, qy, cz, trimMat);
          }
        }

        // Stepped capital block tucked directly beneath the cornice necking
        if (includeCornice && h > 2.2) {
          pushBox(1.00, 0.44, 1.00, cx, topY - 0.46, cz, trimMat);
        }
      }
    }
  }

  if (includeCornice) {
    if (solidCornice) {
      // Under-cornice necking molding + projecting stone cornice crown
      pushBox(w + 0.46, 0.30, d + 0.46, x, topY - 0.13, z, trimMat);
      pushBox(w + 0.90, 0.34, d + 0.90, x, topY + 0.19, z, corniceMat);
    } else {
      // Hollow 4-sided perimeter belt cornice (keeps interior spaces such as hotel atriums open)
      const beltW = 1.24;
      pushBox(beltW, 0.38, d + 0.88, x - (w / 2 - 0.18), topY - 0.02, z, corniceMat);
      pushBox(beltW, 0.38, d + 0.88, x + (w / 2 - 0.18), topY - 0.02, z, corniceMat);
      pushBox(w + 0.88, 0.38, beltW, x, topY - 0.02, z - (d / 2 - 0.18), corniceMat);
      pushBox(w + 0.88, 0.38, beltW, x, topY - 0.02, z + (d / 2 - 0.18), corniceMat);
    }
  }

  if (includeRoof) {
    // Built-up tar paper roof membrane inset cleanly inside the stone cornice rim
    pushBox(w + 0.12, 0.06, d + 0.12, x, topY + 0.39, z, mats.tarPaperRoof, 8);
  }
}

export function createCityGenerator(
  seed: number,
  mats: MaterialLibrary,
  isSoftwareGl: boolean
): CityGenerator {
  const rootGroup = new THREE.Group();
  const shadowVolumeRoot = new THREE.Group();
  const shadowPlaceholderMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
  });
  const shadowDummy = new THREE.Object3D();
  shadowDummy.rotation.order = 'YXZ';

  const lampPoleOccluder = createClosedPrismOccluderTemplate(0.14, 0.24, 5.6, 6);
  const hydrantOccluder = createClosedPrismOccluderTemplate(0.2, 0.22, 0.96, 8);
  const pedestalOccluder = createClosedPrismOccluderTemplate(0.32, 0.42, 0.86, 8);
  const urnOccluder = createClosedPrismOccluderTemplate(0.3, 0.2, 0.78, 8);
  const rubbleOccluder = createClosedPrismOccluderTemplate(0.45, 0.62, 0.92, 6);
  const hotelSpireOccluder = createClosedPrismOccluderTemplate(1.8, 3.2, 4.5, 8);
  const hotelAtriumColOccluder = createClosedPrismOccluderTemplate(0.42, 0.46, 21.8, 10);
  const hotelColCollarOccluder = createClosedPrismOccluderTemplate(0.56, 0.56, 0.34, 10);
  const balusterOccluder = createClosedPrismOccluderTemplate(0.036, 0.05, 0.96, 6);
  const sconceShadeOccluder = createClosedPrismOccluderTemplate(0.05, 0.12, 0.26, 6);
  const waterTankLegOccluder = createClosedPrismOccluderTemplate(1.5, 1.8, 1.8, 4);
  const waterTankOccluder = createClosedPrismOccluderTemplate(2.1, 2.1, 3.6, 10);
  const waterTankConeOccluder = createClosedPrismOccluderTemplate(0.0, 2.3, 1.5, 10);

  // Articulated standing-person occluder templates (heads, 1934 hats, gowns, tailored torsos, limbs, canes)
  const personHeadOccluder = createClosedPrismOccluderTemplate(0.092, 0.102, 0.21, 8);
  const clocheHatOccluder = createClosedPrismOccluderTemplate(0.165, 0.18, 0.085, 10);
  const topHatBrimOccluder = createClosedPrismOccluderTemplate(0.185, 0.185, 0.028, 10);
  const topHatCrownOccluder = createClosedPrismOccluderTemplate(0.122, 0.11, 0.19, 10);
  const gownSkirtOccluder = createClosedPrismOccluderTemplate(0.145, 0.305, 1.02, 10);
  const gownBodiceOccluder = createClosedPrismOccluderTemplate(0.185, 0.15, 0.42, 8);
  const tuxTorsoOccluder = createClosedPrismOccluderTemplate(0.2, 0.16, 0.6, 8);
  const tuxWaistOccluder = createClosedPrismOccluderTemplate(0.16, 0.18, 0.26, 8);
  const armPrismOccluder = createClosedPrismOccluderTemplate(0.048, 0.04, 0.52, 6);
  const legPrismOccluder = createClosedPrismOccluderTemplate(0.068, 0.056, 0.43, 6);
  const shinPrismOccluder = createClosedPrismOccluderTemplate(0.056, 0.046, 0.43, 6);
  const canePrismOccluder = createClosedPrismOccluderTemplate(0.022, 0.02, 0.88, 6);

  const _poseBlockObj = new THREE.Object3D();
  const _partOffsetMat = new THREE.Matrix4();
  const _partLocalMat = new THREE.Matrix4();
  const _partQuat = new THREE.Quaternion();
  const _partEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _partScale = new THREE.Vector3(1, 1, 1);

  const pushStaticBoxCaster = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    localRotX = 0,
    localRotY = 0,
    localRotZ = 0
  ) => {
    const rotAngle = rotSteps * (Math.PI / 2);
    const cos = Math.round(Math.cos(rotAngle));
    const sin = Math.round(Math.sin(rotAngle));
    const wx = cx + lx * cos + lz * sin;
    const wz = cz - lx * sin + lz * cos;
    shadowDummy.position.set(wx, ly, wz);
    shadowDummy.rotation.set(localRotX, rotAngle + localRotY, localRotZ);
    shadowDummy.scale.set(w, h, d);
    shadowDummy.updateMatrix();
    casters.push({ template: UNIT_BOX_OCCLUDER, matrix: shadowDummy.matrix.clone() });
  };

  const pushStaticPrismCaster = (
    casters: StaticShadowCaster[],
    template: OccluderTemplate,
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    scaleX = 1,
    scaleY = 1,
    scaleZ = 1,
    localRotY = 0
  ) => {
    const rotAngle = rotSteps * (Math.PI / 2);
    const cos = Math.round(Math.cos(rotAngle));
    const sin = Math.round(Math.sin(rotAngle));
    const wx = cx + lx * cos + lz * sin;
    const wz = cz - lx * sin + lz * cos;
    shadowDummy.position.set(wx, ly, wz);
    shadowDummy.rotation.set(0, rotAngle + localRotY, 0);
    shadowDummy.scale.set(scaleX, scaleY, scaleZ);
    shadowDummy.updateMatrix();
    casters.push({ template, matrix: shadowDummy.matrix.clone() });
  };

  const pushLuggageCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    rotY: number
  ) => {
    pushStaticBoxCaster(casters, cx, cz, rotSteps, lx, ly + 0.36, lz, 1.15, 0.72, 0.68, 0, rotY, 0);
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const topX = lx + 0.08 * cosR + 0.04 * sinR;
    const topZ = lz - 0.08 * sinR + 0.04 * cosR;
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      topX,
      ly + 0.99,
      topZ,
      0.87,
      0.55,
      0.52,
      0,
      rotY + 0.24,
      0
    );
  };

  const pushArmchairCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    rotY: number
  ) => {
    pushStaticBoxCaster(casters, cx, cz, rotSteps, lx, ly + 0.21, lz, 1.05, 0.42, 1.0, 0, rotY, 0);
    const sinR = Math.sin(rotY);
    const cosR = Math.cos(rotY);
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      lx - 0.38 * sinR,
      ly + 0.72,
      lz - 0.38 * cosR,
      1.05,
      0.78,
      0.24,
      0,
      rotY,
      0
    );
    for (const side of [-1, 1] as const) {
      const armOffsetX = side * 0.425;
      pushStaticBoxCaster(
        casters,
        cx,
        cz,
        rotSteps,
        lx + armOffsetX * cosR,
        ly + 0.52,
        lz - armOffsetX * sinR,
        0.2,
        0.56,
        0.96,
        0,
        rotY,
        0
      );
    }
  };

  const pushVintageCarCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    carX: number,
    carZ: number,
    carRotY: number
  ) => {
    pushStaticBoxCaster(casters, cx, cz, rotSteps, carX, 0.68, carZ, 1.92, 0.72, 4.32, 0, carRotY, 0);
    const sinR = Math.sin(carRotY);
    const cosR = Math.cos(carRotY);
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      carX - 0.22 * sinR,
      1.36,
      carZ - 0.22 * cosR,
      1.66,
      0.56,
      2.05,
      0,
      carRotY,
      0
    );
  };

  const pushSubwaySurfaceCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number
  ) => {
    // North Kiosk canopy, twin pillars, signboard & stair perimeter railings
    pushStaticBoxCaster(casters, cx, cz, rotSteps, 14.4, 4.0, -20.1, 5.5, 0.42, 3.0);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, 12.05, 1.965, -20.9, 0.42, 3.65, 0.42);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, 16.75, 1.965, -20.9, 0.42, 3.65, 0.42);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, 14.4, 3.29, -21.48, 4.9, 1.0, 0.24);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, 12.1, 0.75, -15.33, 0.24, 1.24, 10.72);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, 16.7, 0.75, -15.33, 0.24, 1.24, 10.72);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, 14.4, 0.75, -9.88, 4.84, 1.24, 0.24);
  };

  const pushSouthSubwaySurfaceCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number
  ) => {
    // South Kiosk (across street, x:7.6..18.6, z:-24.6..-20.2) canopy, pillars, signs & railings
    pushStaticBoxCaster(casters, cx, cz, 0, 17.7, 4.0, -22.4, 3.0, 0.42, 5.5);
    pushStaticBoxCaster(casters, cx, cz, 0, 18.5, 1.965, -24.75, 0.42, 3.65, 0.42);
    pushStaticBoxCaster(casters, cx, cz, 0, 18.5, 1.965, -20.05, 0.42, 3.65, 0.42);
    pushStaticBoxCaster(casters, cx, cz, 0, 19.05, 3.22, -22.4, 0.24, 1.0, 4.9);
    pushStaticBoxCaster(casters, cx, cz, 0, 17.6, 3.22, -25.12, 2.8, 0.9, 0.2);
    pushStaticBoxCaster(casters, cx, cz, 0, 12.93, 0.75, -24.7, 10.72, 1.24, 0.24);
    pushStaticBoxCaster(casters, cx, cz, 0, 12.93, 0.75, -20.1, 10.72, 1.24, 0.24);
    pushStaticBoxCaster(casters, cx, cz, 0, 7.48, 0.75, -22.4, 0.24, 1.24, 4.82);
  };

  const finalizeBlockShadowMesh = (
    casters: StaticShadowCaster[],
    extrudeDist?: number
  ) => {
    const geo = buildStaticShadowVolumeGeometry(casters, undefined, extrudeDist);
    const mesh = new THREE.Mesh(geo, shadowPlaceholderMat);
    mesh.frustumCulled = false;
    shadowVolumeRoot.add(mesh);
    return {
      mesh,
      bounds: geo.boundingBox ? geo.boundingBox.clone() : new THREE.Box3(),
    };
  };

  const titanicHarbor = createTitanicHarborSystem(mats);
  rootGroup.add(titanicHarbor.group);
  shadowVolumeRoot.add(titanicHarbor.shadowVolumeMesh);
  shadowVolumeRoot.add(titanicHarbor.interiorShadowVolumeMesh);

  const activeBlocks = new Map<string, CityBlockRecord>();

  // Pre-cached flat lists rebuilt only when blocks stream in/out (zero GC in tick)
  const cachedBlocks: CityBlockRecord[] = [];
  const cachedArtifacts: WorldArtifact[] = [];
  const cachedSubwayZones: SubwayStationZone[] = [];
  const cachedLightAnchors: LightAnchor[] = [];
  const cachedSkyObstacles: CollisionBox[] = [];
  const cachedOpenPlazas: Array<{ x: number; z: number }> = [];
  const cachedDoorStates: DynamicHotelDoorState[] = [];
  const cachedSurfaceOccluders: StaticOccluderRecord[] = [];
  const cachedUndergroundOccluders: StaticOccluderRecord[] = [];
  const cachedVisibleUgOccluders: StaticOccluderRecord[] = [];
  const cachedInteriorOccluders: StaticOccluderRecord[] = [];
  const cachedCarRigs: StaticCarHeadlightRig[] = [];
  const carSphereScratch = new THREE.Sphere();
  const carSortScratch: Array<{ rig: StaticCarHeadlightRig; distSq: number }> = [];

  const rebuildCaches = () => {
    cachedBlocks.length = 0;
    cachedArtifacts.length = 0;
    cachedSubwayZones.length = 0;
    cachedLightAnchors.length = 0;
    cachedSkyObstacles.length = 0;
    cachedOpenPlazas.length = 0;
    cachedSurfaceOccluders.length = 0;
    cachedUndergroundOccluders.length = 0;
    cachedCarRigs.length = 0;
    for (let i = 0; i < titanicHarbor.skyObstacles.length; i++) {
      cachedSkyObstacles.push(titanicHarbor.skyObstacles[i]);
    }
    for (let i = 0; i < titanicHarbor.lightAnchors.length; i++) {
      cachedLightAnchors.push(titanicHarbor.lightAnchors[i]);
    }
    for (let i = 0; i < titanicHarbor.surfaceOccluders.length; i++) {
      cachedSurfaceOccluders.push(titanicHarbor.surfaceOccluders[i]);
    }
    for (const rec of activeBlocks.values()) {
      cachedBlocks.push(rec);
      if (rec.kind === 'plaza') {
        cachedOpenPlazas.push({ x: rec.bx * GRID_STEP, z: rec.bz * GRID_STEP });
      }
      for (let i = 0; i < rec.skyObstacles.length; i++) {
        cachedSkyObstacles.push(rec.skyObstacles[i]);
      }
      for (let i = 0; i < rec.artifacts.length; i++) {
        cachedArtifacts.push(rec.artifacts[i]);
      }
      if (rec.subwayStation) {
        cachedSubwayZones.push(rec.subwayStation);
      }
      for (let i = 0; i < rec.lightAnchors.length; i++) {
        cachedLightAnchors.push(rec.lightAnchors[i]);
      }
      if (rec.surfaceOccluders) {
        for (let i = 0; i < rec.surfaceOccluders.length; i++) {
          cachedSurfaceOccluders.push(rec.surfaceOccluders[i]);
        }
      }
      if (rec.undergroundOccluders) {
        for (let i = 0; i < rec.undergroundOccluders.length; i++) {
          cachedUndergroundOccluders.push(rec.undergroundOccluders[i]);
        }
      }
      if (rec.carHeadlights) {
        for (let i = 0; i < rec.carHeadlights.length; i++) {
          cachedCarRigs.push(rec.carHeadlights[i]);
        }
      }
    }
  };

  // Shared reusable geometries, materials & textures to minimize allocations & draw-call overhead
  const sharedGeos: THREE.BufferGeometry[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const sharedMats: THREE.Material[] = [];
  const regMat = <T extends THREE.Material>(m: T): T => {
    sharedMats.push(m);
    return m;
  };
  const sharedTexs: THREE.Texture[] = [];
  const regTex = <T extends THREE.Texture>(t: T): T => {
    sharedTexs.push(t);
    return t;
  };
  const commonsArches = createCommonsArchLibrary(regGeo);

  const streetPlaneGeo = regGeo(new THREE.PlaneGeometry(GRID_STEP, GRID_STEP));
  streetPlaneGeo.rotateX(-Math.PI / 2);

  const sidewalkGeo = regGeo(
    applyBoxWorldUVs(
      new THREE.BoxGeometry(BLOCK_SIZE, 0.14, BLOCK_SIZE),
      BLOCK_SIZE,
      0.14,
      BLOCK_SIZE,
      BLOCK_SIZE
    )
  );
  const redSigMat = new THREE.MeshBasicMaterial({ color: 0xd93829 });
  const greenSigMat = new THREE.MeshBasicMaterial({ color: 0x3ea86b });
  const carLampMat = mats.applyDistanceFade(new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));

  // Subway Ticket Booth Interior Materials (Ticket Machine enamel, marquee/flag decals, clear teller glass)
  const subTicketGreenMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e4436,
      roughness: 0.34,
      metalness: 0.34,
      side: THREE.DoubleSide,
    })
  );
  const subBoothGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd6ebe4,
      transparent: true,
      opacity: 0.12,
      roughness: 0.08,
      metalness: 0.12,
      depthWrite: false,
    })
  );
  const subTicketFaceCanvas = document.createElement('canvas');
  subTicketFaceCanvas.width = 256;
  subTicketFaceCanvas.height = 128;
  const subTicketCtx = subTicketFaceCanvas.getContext('2d')!;
  subTicketCtx.fillStyle = '#141d19';
  subTicketCtx.fillRect(0, 0, 256, 128);
  subTicketCtx.strokeStyle = '#c89b54';
  subTicketCtx.lineWidth = 6;
  subTicketCtx.strokeRect(6, 6, 244, 116);
  subTicketCtx.fillStyle = '#f4ebd4';
  subTicketCtx.font = 'bold 28px Georgia, serif';
  subTicketCtx.textAlign = 'center';
  subTicketCtx.fillText('IRT TICKETS', 128, 54);
  subTicketCtx.fillStyle = '#e8ba68';
  subTicketCtx.font = 'bold 24px monospace';
  subTicketCtx.fillText('5¢ · TOKEN', 128, 94);
  const subTicketFaceTex = regTex(new THREE.CanvasTexture(subTicketFaceCanvas));
  subTicketFaceTex.colorSpace = THREE.SRGBColorSpace;
  const subTicketFaceMat = regMat(
    new THREE.MeshStandardMaterial({
      map: subTicketFaceTex,
      emissiveMap: subTicketFaceTex,
      emissive: new THREE.Color(0xd9a85a),
      emissiveIntensity: 0.55,
      roughness: 0.38,
      metalness: 0.15,
    })
  );

  const subCashFlagCanvas = document.createElement('canvas');
  subCashFlagCanvas.width = 256;
  subCashFlagCanvas.height = 128;
  const subCashCtx = subCashFlagCanvas.getContext('2d')!;
  subCashCtx.fillStyle = '#111111';
  subCashCtx.fillRect(0, 0, 256, 128);
  subCashCtx.strokeStyle = '#d4aa62';
  subCashCtx.lineWidth = 6;
  subCashCtx.strokeRect(8, 8, 240, 112);
  subCashCtx.fillStyle = '#fff1cf';
  subCashCtx.font = 'bold 52px Georgia, serif';
  subCashCtx.textAlign = 'center';
  subCashCtx.fillText('0.05', 128, 68);
  subCashCtx.fillStyle = '#d4aa62';
  subCashCtx.font = 'bold 20px monospace';
  subCashCtx.fillText('FARE PAID · 5¢', 128, 104);
  const subCashFlagTex = regTex(new THREE.CanvasTexture(subCashFlagCanvas));
  subCashFlagTex.colorSpace = THREE.SRGBColorSpace;
  const subCashFlagMat = regMat(
    new THREE.MeshStandardMaterial({
      map: subCashFlagTex,
      emissiveMap: subCashFlagTex,
      emissive: new THREE.Color(0xffe0a6),
      emissiveIntensity: 0.62,
      roughness: 0.3,
      metalness: 0.1,
    })
  );

  // Composite Streetlamp Parts (bottom-center pivot)
  const lampBaseGeo = regGeo(new THREE.CylinderGeometry(0.22, 0.34, 0.85, 8));
  const lampPoleGeo = regGeo(new THREE.CylinderGeometry(0.08, 0.12, 4.4, 8));
  const lampNeckGeo = regGeo(new THREE.CylinderGeometry(0.28, 0.12, 0.45, 8));
  const lampGlobeGeo = regGeo(new THREE.SphereGeometry(0.28, 10, 10));
  const lampCapGeo = regGeo(new THREE.ConeGeometry(0.34, 0.35, 8));

  // Composite 1930s Sculpted Vintage Sedan & Checker Cab Geometries
  const carBodyShape = new THREE.Shape();
  carBodyShape.moveTo(-2.12, 0.38);
  carBodyShape.lineTo(2.04, 0.38);
  carBodyShape.lineTo(2.08, 0.46);
  carBodyShape.lineTo(2.06, 1.04);
  carBodyShape.quadraticCurveTo(2.03, 1.15, 1.9, 1.17);
  carBodyShape.lineTo(0.86, 1.22);
  carBodyShape.lineTo(0.48, 1.66);
  carBodyShape.quadraticCurveTo(-0.22, 1.73, -1.02, 1.66);
  carBodyShape.quadraticCurveTo(-1.46, 1.38, -1.68, 1.16);
  carBodyShape.quadraticCurveTo(-2.1, 1.06, -2.16, 0.68);
  carBodyShape.closePath();

  const carBodyGeo = regGeo(
    new THREE.ExtrudeGeometry(carBodyShape, {
      depth: 1.56,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 3,
      curveSegments: 10,
    })
  );
  carBodyGeo.translate(0, 0, -0.78);
  carBodyGeo.rotateY(-Math.PI / 2);

  const carGlassShape = new THREE.Shape();
  carGlassShape.moveTo(-1.44, 1.25);
  carGlassShape.lineTo(0.81, 1.24);
  carGlassShape.lineTo(0.49, 1.61);
  carGlassShape.lineTo(-0.98, 1.61);
  carGlassShape.closePath();
  const carGlassGeo = regGeo(
    new THREE.ExtrudeGeometry(carGlassShape, {
      depth: 1.7,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.01,
      bevelSegments: 1,
    })
  );
  carGlassGeo.translate(0, 0, -0.85);
  carGlassGeo.rotateY(-Math.PI / 2);

  const carFenderShape = new THREE.Shape();
  carFenderShape.moveTo(2.08, 0.34);
  carFenderShape.lineTo(1.88, 0.26);
  carFenderShape.absarc(1.4, 0.37, 0.45, -0.16, Math.PI + 0.14, false);
  carFenderShape.lineTo(0.86, 0.25);
  carFenderShape.lineTo(-0.84, 0.25);
  carFenderShape.absarc(-1.38, 0.37, 0.45, -0.14, Math.PI + 0.16, false);
  carFenderShape.lineTo(-1.86, 0.26);
  carFenderShape.lineTo(-2.08, 0.33);
  carFenderShape.lineTo(-2.06, 0.5);
  carFenderShape.bezierCurveTo(-1.84, 1.12, -0.92, 1.12, -0.74, 0.38);
  carFenderShape.lineTo(0.76, 0.38);
  carFenderShape.bezierCurveTo(0.94, 1.12, 1.86, 1.12, 2.08, 0.48);
  carFenderShape.closePath();
  const carFenderGeo = regGeo(
    new THREE.ExtrudeGeometry(carFenderShape, {
      depth: 0.26,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.02,
      bevelSegments: 2,
      curveSegments: 16,
    })
  );
  carFenderGeo.translate(0, 0, -0.13);
  carFenderGeo.rotateY(-Math.PI / 2);

  const carPillarGeo = regGeo(new THREE.BoxGeometry(1.75, 0.38, 0.11));
  const carGrilleGeo = regGeo(new THREE.BoxGeometry(0.68, 0.68, 0.14));
  const carGrilleBarGeo = regGeo(new THREE.BoxGeometry(0.05, 0.72, 0.16));
  const carBeltTrimGeo = regGeo(new THREE.BoxGeometry(1.75, 0.05, 2.95));
  const carBumperGeo = regGeo(new THREE.BoxGeometry(1.98, 0.13, 0.1));
  const carOverriderGeo = regGeo(new THREE.BoxGeometry(0.07, 0.24, 0.12));

  const carTireGeo = regGeo(new THREE.TorusGeometry(0.275, 0.095, 10, 20));
  carTireGeo.rotateY(Math.PI / 2);
  const carWheelRimGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.15, 14));
  carWheelRimGeo.rotateZ(Math.PI / 2);
  const carHubcapGeo = regGeo(new THREE.SphereGeometry(0.13, 12, 8));
  carHubcapGeo.scale(0.45, 1, 1);

  const carSpareTireGeo = regGeo(new THREE.TorusGeometry(0.25, 0.085, 8, 18));
  const carSpareCapGeo = regGeo(new THREE.CylinderGeometry(0.23, 0.23, 0.14, 14));
  carSpareCapGeo.rotateX(Math.PI / 2);

  const carLampPodGeo = regGeo(new THREE.CylinderGeometry(0.12, 0.06, 0.24, 12));
  carLampPodGeo.rotateX(Math.PI / 2);
  const carLampLensGeo = regGeo(new THREE.SphereGeometry(0.11, 10, 8));
  const carHeadlightBeamGeo = regGeo(
    new THREE.CylinderGeometry(0.09, 1.75, 11.5, 20, 6, true)
  );
  carHeadlightBeamGeo.rotateX(-Math.PI / 2);
  carHeadlightBeamGeo.translate(0, 0, 5.75);
  const carTailLampGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 8));
  carTailLampGeo.rotateX(Math.PI / 2);
  const carTaxiSignGeo = regGeo(new THREE.BoxGeometry(0.56, 0.18, 0.24));

  // Composite Hotel Interior & Street Props
  const columnShaftGeo = regGeo(new THREE.CylinderGeometry(0.42, 0.48, 5.4, 12));
  const columnPlinthGeo = regGeo(new THREE.BoxGeometry(1.25, 0.45, 1.25));
  const chandelierRingGeo = regGeo(new THREE.TorusGeometry(1.4, 0.08, 8, 20));
  const chandelierDropGeo = regGeo(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6));
  const chairSeatGeo = regGeo(new THREE.BoxGeometry(1.05, 0.42, 1.0));
  const chairBackGeo = regGeo(new THREE.BoxGeometry(1.05, 0.78, 0.24));
  const chairArmGeo = regGeo(new THREE.BoxGeometry(0.2, 0.56, 0.96));
  const trunkBodyGeo = regGeo(new THREE.BoxGeometry(1.15, 0.72, 0.68));
  const trunkStrapGeo = regGeo(new THREE.BoxGeometry(1.18, 0.75, 0.1));
  const hydrantBodyGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 8));
  const hydrantCapGeo = regGeo(new THREE.SphereGeometry(0.2, 8, 8));
  const rubbleBlockGeo = regGeo(new THREE.DodecahedronGeometry(0.75, 0));
  const windowPaneGeo = regGeo(new THREE.PlaneGeometry(1.5, 2.3));
  const hitBoxGeo = regGeo(new THREE.BoxGeometry(1.7, 1.7, 1.7));

  // Artifact 3D Prop Geometries
  const pedestalGeo = regGeo(new THREE.CylinderGeometry(0.32, 0.42, 0.85, 10));
  const pedestalTrimGeo = regGeo(new THREE.CylinderGeometry(0.35, 0.35, 0.06, 10));
  const ledgerBookGeo = regGeo(new THREE.BoxGeometry(0.52, 0.09, 0.38));
  const ledgerClaspGeo = regGeo(new THREE.BoxGeometry(0.12, 0.1, 0.08));
  const ledgerPenGeo = regGeo(new THREE.CylinderGeometry(0.015, 0.008, 0.32, 6));
  const watchBodyGeo = regGeo(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 16));
  const radioBoxGeo = regGeo(new THREE.BoxGeometry(0.46, 0.34, 0.28));
  const radioDialGeo = regGeo(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 12));
  radioDialGeo.rotateX(Math.PI / 2);
  const blueprintRollGeo = regGeo(new THREE.CylinderGeometry(0.07, 0.07, 0.58, 10));
  blueprintRollGeo.rotateZ(Math.PI / 2);
  const keyringTorusGeo = regGeo(new THREE.TorusGeometry(0.16, 0.025, 8, 16));
  keyringTorusGeo.rotateX(Math.PI / 2);
  const brassTagGeo = regGeo(new THREE.BoxGeometry(0.18, 0.02, 0.12));
  const keyBladeGeo = regGeo(new THREE.BoxGeometry(0.18, 0.02, 0.05));
  const glintGeo = regGeo(new THREE.OctahedronGeometry(0.075, 0));

  // Street Letter 3D Prop Geometries
  const letterSheetGeo = regGeo(new THREE.BoxGeometry(0.28, 0.012, 0.36));
  const letterEnvelopeGeo = regGeo(new THREE.BoxGeometry(0.27, 0.016, 0.16));
  const letterWaxSealGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.036, 0.012, 12));

  // Glamorous 1934 Street Figure Shared Geometries
  const gownLathePoints = [
    new THREE.Vector2(0.31, 0.0),
    new THREE.Vector2(0.26, 0.22),
    new THREE.Vector2(0.21, 0.48),
    new THREE.Vector2(0.22, 0.8),
    new THREE.Vector2(0.145, 1.02),
    new THREE.Vector2(0.19, 1.24),
    new THREE.Vector2(0.17, 1.38),
    new THREE.Vector2(0.06, 1.41),
  ];
  const gownLatheGeo = regGeo(new THREE.LatheGeometry(gownLathePoints, 14));
  const furStoleGeo = regGeo(new THREE.TorusGeometry(0.175, 0.055, 8, 16, Math.PI * 1.42));
  const pearlCollarGeo = regGeo(new THREE.TorusGeometry(0.092, 0.017, 6, 14));
  const personNeckGeo = regGeo(new THREE.CylinderGeometry(0.045, 0.054, 0.12, 8));
  const personHeadGeo = regGeo(new THREE.SphereGeometry(0.104, 12, 10));
  personHeadGeo.scale(0.88, 1.08, 0.96);
  const personHairBobGeo = regGeo(new THREE.SphereGeometry(0.112, 12, 10));
  personHairBobGeo.scale(0.92, 0.96, 1.04);
  const personHairSlickGeo = regGeo(new THREE.SphereGeometry(0.106, 10, 8));
  personHairSlickGeo.scale(0.9, 0.92, 1.02);
  const clocheGeo = regGeo(
    new THREE.SphereGeometry(0.118, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56)
  );
  const clocheBrimGeo = regGeo(new THREE.CylinderGeometry(0.16, 0.175, 0.024, 12));
  const hairPinGeo = regGeo(new THREE.BoxGeometry(0.06, 0.016, 0.025));
  const personUpperArmGeo = regGeo(new THREE.CylinderGeometry(0.04, 0.035, 0.27, 8));
  const personForearmGeo = regGeo(new THREE.CylinderGeometry(0.035, 0.027, 0.28, 8));
  const personHandGeo = regGeo(new THREE.SphereGeometry(0.033, 8, 6));
  const clutchGeo = regGeo(new THREE.BoxGeometry(0.22, 0.055, 0.12));

  const tuxTorsoGeo = regGeo(new THREE.CylinderGeometry(0.2, 0.155, 0.56, 10));
  tuxTorsoGeo.scale(1.18, 1, 0.72);
  const tuxWaistGeo = regGeo(new THREE.CylinderGeometry(0.155, 0.18, 0.24, 10));
  tuxWaistGeo.scale(1.12, 1, 0.74);
  const shirtFrontGeo = regGeo(new THREE.BoxGeometry(0.125, 0.34, 0.035));
  const bowTieGeo = regGeo(new THREE.BoxGeometry(0.092, 0.03, 0.025));
  const pocketSquareGeo = regGeo(new THREE.BoxGeometry(0.05, 0.04, 0.02));
  const tuxSleeveGeo = regGeo(new THREE.CylinderGeometry(0.048, 0.038, 0.52, 8));
  const tuxThighGeo = regGeo(new THREE.CylinderGeometry(0.072, 0.058, 0.44, 8));
  const tuxShinGeo = regGeo(new THREE.CylinderGeometry(0.056, 0.044, 0.44, 8));
  const dressShoeGeo = regGeo(new THREE.BoxGeometry(0.088, 0.058, 0.22));
  const topHatBrimGeo = regGeo(new THREE.CylinderGeometry(0.185, 0.185, 0.02, 14));
  const topHatCrownGeo = regGeo(new THREE.CylinderGeometry(0.122, 0.11, 0.19, 14));
  const topHatBandGeo = regGeo(new THREE.CylinderGeometry(0.114, 0.112, 0.036, 14));
  const caneShaftGeo = regGeo(new THREE.CylinderGeometry(0.015, 0.012, 0.88, 6));
  const caneTipGeo = regGeo(new THREE.CylinderGeometry(0.017, 0.017, 0.11, 6));

  // Ornate Multi-Floor Hotel Interior Shared Geometries (instanced across floors)
  const hotelUnitBoxGeo = regGeo(new THREE.BoxGeometry(1, 1, 1));
  const hotelBalusterGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.048, 0.96, 8));
  const hotelSconceBracketGeo = regGeo(new THREE.BoxGeometry(0.14, 0.24, 0.12));
  const hotelSconceShadeGeo = regGeo(new THREE.ConeGeometry(0.12, 0.26, 8, 1, true));
  hotelSconceShadeGeo.rotateX(Math.PI);
  const hotelDoorPanelGeo = regGeo(new THREE.BoxGeometry(1.45, 2.7, 0.1));
  const hotelDoorFrameGeo = regGeo(new THREE.BoxGeometry(1.74, 2.86, 0.14));
  const hotelDoorTransomGeo = regGeo(new THREE.PlaneGeometry(1.4, 0.42));
  const hotelElevGrilleGeo = regGeo(new THREE.BoxGeometry(2.1, 3.2, 0.14));
  const hotelElevDialGeo = regGeo(
    new THREE.CylinderGeometry(0.55, 0.55, 0.1, 12, 1, false, 0, Math.PI)
  );
  hotelElevDialGeo.rotateX(Math.PI / 2);
  hotelElevDialGeo.rotateZ(-Math.PI / 2);
  const hotelColShaftGeo = regGeo(new THREE.CylinderGeometry(0.42, 0.46, 21.8, 14));
  const hotelColCollarGeo = regGeo(new THREE.CylinderGeometry(0.56, 0.56, 0.34, 14));
  const hotelChandRingLargeGeo = regGeo(new THREE.TorusGeometry(3.1, 0.11, 8, 28));
  const hotelChandRingMidGeo = regGeo(new THREE.TorusGeometry(2.05, 0.095, 8, 24));
  const hotelChandRingSmallGeo = regGeo(new THREE.TorusGeometry(1.05, 0.08, 8, 18));
  const hotelChandBulbGeo = regGeo(new THREE.SphereGeometry(0.13, 8, 6));
  const hotelChandStemGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.08, 9.6, 8));
  const hotelUrnGeo = regGeo(new THREE.CylinderGeometry(0.32, 0.18, 0.78, 10));

  // Ornate Art Deco Swinging Hotel Entrance Door Shared Geometries
  const hotelEntSillGeo = regGeo(new THREE.BoxGeometry(6.1, 0.1, 1.55));
  const hotelEntTransomFrameGeo = regGeo(new THREE.BoxGeometry(6.05, 1.88, 0.34));
  const hotelEntTransomGlassGeo = regGeo(new THREE.BoxGeometry(5.76, 1.56, 0.38));
  const hotelEntTransomBarVGeo = regGeo(new THREE.BoxGeometry(0.09, 1.62, 0.42));
  const hotelEntTransomBarHGeo = regGeo(new THREE.BoxGeometry(5.82, 0.09, 0.42));
  const hotelEntLeafBrassEdgeGeo = regGeo(new THREE.BoxGeometry(2.9, 3.36, 0.12));
  const hotelEntLeafMahogFrameGeo = regGeo(new THREE.BoxGeometry(2.74, 3.22, 0.15));
  const hotelEntLeafGlassGeo = regGeo(new THREE.BoxGeometry(2.14, 2.18, 0.18));
  const hotelEntLeafKickPlateGeo = regGeo(new THREE.BoxGeometry(2.58, 0.7, 0.19));
  const hotelEntLeafRailGeo = regGeo(new THREE.BoxGeometry(2.68, 0.12, 0.2));
  const hotelEntGrilleVGeo = regGeo(new THREE.BoxGeometry(0.075, 2.18, 0.21));
  const hotelEntGrilleHGeo = regGeo(new THREE.BoxGeometry(2.14, 0.065, 0.21));
  const hotelEntGrilleDiagGeo = regGeo(new THREE.BoxGeometry(0.065, 1.12, 0.21));
  const hotelEntAstragalGeo = regGeo(new THREE.BoxGeometry(0.08, 3.36, 0.17));
  const hotelEntHandlePlateGeo = regGeo(new THREE.BoxGeometry(0.15, 1.64, 0.22));
  const hotelEntHandleBarGeo = regGeo(new THREE.CylinderGeometry(0.04, 0.04, 1.46, 10));
  const hotelEntHandleBracketGeo = regGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.36, 8));
  hotelEntHandleBracketGeo.rotateX(Math.PI / 2);

  // Shared Subway Station Instanced Geometries
  const subStairW = 4.4;
  const subStairRun = 11.0;
  const subStepCount = 24;
  const subStepD = subStairRun / subStepCount;
  const subStepGeo = regGeo(
    applyBoxWorldUVs(
      new THREE.BoxGeometry(subStairW - 0.01, 0.34, subStepD + 0.004),
      subStairW - 0.01,
      0.34,
      subStepD + 0.004,
      12
    )
  );
  const subTreadGeo = regGeo(new THREE.BoxGeometry(subStairW - 0.06, 0.04, 0.09));
  const subPlaqueGeo = regGeo(new THREE.PlaneGeometry(3.8, 0.95));
  const subFrameGeo = regGeo(new THREE.BoxGeometry(1.4, 2.0, 0.08));
  const subPosterGeo = regGeo(new THREE.PlaneGeometry(1.25, 1.85));
  const subBoothPostGeo = regGeo(new THREE.BoxGeometry(0.14, 1.4, 0.14));
  const subTurnstilePedGeo = regGeo(new THREE.BoxGeometry(0.32, 1.05, 0.62));
  const subTurnstileCapGeo = regGeo(new THREE.BoxGeometry(0.36, 0.12, 0.66));
  const subTurnstileArmGeo = regGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6));
  const subColBaseGeo = regGeo(new THREE.BoxGeometry(0.58, 0.45, 0.58));
  const subColShaftGeo = regGeo(new THREE.BoxGeometry(0.36, 4.07, 0.36));
  const subGirderGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(0.45, 0.38, 36.95), 0.45, 0.38, 36.95, 12)
  );
  const subBenchSeatGeo = regGeo(new THREE.BoxGeometry(3.4, 0.14, 1.0));
  const subBenchBackGeo = regGeo(new THREE.BoxGeometry(3.4, 0.52, 0.12));
  const subBenchLegGeo = regGeo(new THREE.BoxGeometry(0.16, 0.46, 0.85));
  const subCordGeo = regGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 6));
  const subBulbGeo = regGeo(new THREE.SphereGeometry(0.18, 8, 8));
  const subRailGeo = regGeo(new THREE.BoxGeometry(140, 0.14, 0.12));
  const subTieGeo = regGeo(new THREE.BoxGeometry(0.32, 0.12, 2.35));
  const subMidColGeo = regGeo(new THREE.BoxGeometry(0.32, 6.15, 0.32));
  const subTunnelRoofGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(45.55, 0.45, 12.8), 45.55, 0.45, 12.8, 12)
  );
  const subTunnelSideGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(45.55, 6.25, 0.45), 45.55, 6.25, 0.45, 12)
  );
  const subSigGeo = regGeo(new THREE.SphereGeometry(0.2, 8, 8));
  const subWallLampShadeGeo = regGeo(new THREE.BoxGeometry(0.32, 0.16, 0.22));
  const subWallLampBulbGeo = regGeo(new THREE.SphereGeometry(0.14, 8, 8));
  const subUnderStepCount = 16;
  const subUnderStepRun = 6.0;
  const subUnderStepD = subUnderStepRun / subUnderStepCount;
  const subUnderStepGeo = regGeo(
    applyBoxWorldUVs(
      new THREE.BoxGeometry(3.59, 0.44, subUnderStepD + 0.004),
      3.59,
      0.44,
      subUnderStepD + 0.004,
      48.4,
      15.4
    )
  );
  const subUnderTreadGeo = regGeo(new THREE.BoxGeometry(3.54, 0.04, 0.09));
  const subConnFloorGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(4.0, 0.24, 70.0), 4.0, 0.24, 70.0, 48.4, 15.4)
  );
  const subConnWallGeo = regGeo(
    applyBoxWorldUVs(
      new THREE.BoxGeometry(0.35, 4.0, 70.0),
      0.35,
      4.0,
      70.0,
      16,
      5.2,
      1 - 4.0 / 5.2
    )
  );
  const subConnRoofGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.45, 70.0), 4.4, 0.45, 70.0, 12)
  );

  // Shared Subway Token Booth Interior Geometries (hollow booth, ticket machine, cash register, clerk desk & stool)
  const subBoothFloorMatGeo = regGeo(new THREE.BoxGeometry(2.82, 0.03, 1.72));
  const subBoothWallFBGeo = regGeo(new THREE.BoxGeometry(3.1, 1.14, 0.14));
  const subBoothWallLRGeo = regGeo(new THREE.BoxGeometry(0.14, 1.14, 1.72));
  const subBoothDoorPanelGeo = regGeo(new THREE.BoxGeometry(0.03, 0.96, 0.78));
  const subBoothDoorKnobGeo = regGeo(new THREE.SphereGeometry(0.035, 8, 6));
  const subBoothSillFBGeo = regGeo(new THREE.BoxGeometry(3.3, 0.12, 0.4));
  const subBoothSillLRGeo = regGeo(new THREE.BoxGeometry(0.4, 0.12, 1.4));
  const subBoothRoofGeo = regGeo(new THREE.BoxGeometry(3.4, 0.55, 2.3));
  const subBoothSignGeo = regGeo(new THREE.PlaneGeometry(2.4, 0.52));
  const subBoothTransomFBGeo = regGeo(new THREE.BoxGeometry(2.9, 0.055, 0.06));
  const subBoothTransomLRGeo = regGeo(new THREE.BoxGeometry(0.06, 0.055, 1.8));
  const subBoothBarFullGeo = regGeo(new THREE.BoxGeometry(0.024, 1.14, 0.024));
  const subBoothBarPassGeo = regGeo(new THREE.BoxGeometry(0.024, 0.88, 0.024));
  const subBoothGlassFBGeo = regGeo(new THREE.BoxGeometry(2.86, 0.2, 0.012));
  const subBoothGlassBayGeo = regGeo(new THREE.BoxGeometry(1.32, 0.92, 0.012));
  const subBoothGlassSideGeo = regGeo(new THREE.BoxGeometry(0.012, 1.12, 1.76));
  const subBoothLampCanopyGeo = regGeo(new THREE.CylinderGeometry(0.09, 0.12, 0.04, 10));
  const subBoothLampStemGeo = regGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 8));
  const subBoothLampShadeGeo = regGeo(new THREE.ConeGeometry(0.24, 0.14, 12, 1, true));
  const subBoothLampBulbGeo = regGeo(new THREE.SphereGeometry(0.065, 8, 8));

  // Clerk Desk, Coin Tray & Swivel Stool
  const subBoothDeskTopGeo = regGeo(new THREE.BoxGeometry(1.22, 0.08, 0.56));
  const subBoothDeskSideGeo = regGeo(new THREE.BoxGeometry(0.06, 1.13, 0.52));
  const subBoothDeskDrawerGeo = regGeo(new THREE.BoxGeometry(0.48, 0.18, 0.46));
  const subBoothCoinTrayGeo = regGeo(new THREE.BoxGeometry(0.22, 0.022, 0.15));
  const subBoothCoinStackGeo = regGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 8));
  const subBoothStoolPedGeo = regGeo(new THREE.CylinderGeometry(0.05, 0.22, 0.42, 8));
  const subBoothStoolRingGeo = regGeo(new THREE.TorusGeometry(0.18, 0.016, 6, 14));
  subBoothStoolRingGeo.rotateX(Math.PI / 2);
  const subBoothStoolSpindleGeo = regGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.34, 8));
  const subBoothStoolBaseGeo = regGeo(new THREE.CylinderGeometry(0.2, 0.19, 0.04, 12));
  const subBoothStoolCushionGeo = regGeo(new THREE.CylinderGeometry(0.19, 0.2, 0.07, 12));

  // Vintage 1930s IRT Mechanical Ticket Machine
  const subTmPlinthGeo = regGeo(new THREE.BoxGeometry(0.66, 0.12, 0.54));
  const subTmLowerCabGeo = regGeo(new THREE.BoxGeometry(0.56, 0.96, 0.46));
  const subTmVaultDoorGeo = regGeo(new THREE.BoxGeometry(0.38, 0.54, 0.035));
  const subTmDoorHandleGeo = regGeo(new THREE.BoxGeometry(0.09, 0.025, 0.04));
  const subTmWaistCollarGeo = regGeo(new THREE.BoxGeometry(0.62, 0.06, 0.52));
  const subTmUpperCabGeo = regGeo(new THREE.BoxGeometry(0.52, 0.42, 0.38));
  const subTmControlDeckGeo = regGeo(new THREE.BoxGeometry(0.48, 0.1, 0.2));
  const subTmButtonGeo = regGeo(new THREE.BoxGeometry(0.055, 0.035, 0.04));
  const subTmCoinSlotGeo = regGeo(new THREE.BoxGeometry(0.06, 0.08, 0.03));
  const subTmChuteGeo = regGeo(new THREE.BoxGeometry(0.13, 0.05, 0.08));
  const subTmTicketStripGeo = regGeo(new THREE.BoxGeometry(0.08, 0.012, 0.1));
  const subTmWindowFrameGeo = regGeo(new THREE.BoxGeometry(0.36, 0.22, 0.04));
  const subTmRollGeo = regGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.2, 12));
  subTmRollGeo.rotateZ(Math.PI / 2);
  const subTmCrestGeo = regGeo(new THREE.BoxGeometry(0.54, 0.14, 0.4));
  const subTmMarqueeGeo = regGeo(new THREE.BoxGeometry(0.42, 0.12, 0.02));
  const subTmTopGlobeGeo = regGeo(new THREE.SphereGeometry(0.065, 10, 8));
  const subTmCrankArmGeo = regGeo(new THREE.BoxGeometry(0.04, 0.22, 0.04));
  const subTmCrankGripGeo = regGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.1, 8));
  subTmCrankGripGeo.rotateZ(Math.PI / 2);

  // Vintage 1930s Brass Cash Register
  const subCashBaseGeo = regGeo(new THREE.BoxGeometry(0.46, 0.14, 0.36));
  const subCashDrawerGeo = regGeo(new THREE.BoxGeometry(0.4, 0.09, 0.14));
  const subCashHandleGeo = regGeo(new THREE.BoxGeometry(0.14, 0.025, 0.04));
  const subCashBodyGeo = regGeo(new THREE.BoxGeometry(0.42, 0.26, 0.26));
  const subCashTopCrestGeo = regGeo(new THREE.BoxGeometry(0.38, 0.06, 0.22));
  const subCashKeyDeckGeo = regGeo(new THREE.BoxGeometry(0.37, 0.16, 0.17));
  const subCashKeyRowGeo = regGeo(new THREE.BoxGeometry(0.33, 0.028, 0.032));
  const subCashFlagFrameGeo = regGeo(new THREE.BoxGeometry(0.3, 0.16, 0.06));
  const subCashFlagFaceGeo = regGeo(new THREE.BoxGeometry(0.25, 0.11, 0.07));
  const subCashReceiptDrumGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.1, 10));
  subCashReceiptDrumGeo.rotateZ(Math.PI / 2);
  const subCashReceiptPaperGeo = regGeo(new THREE.BoxGeometry(0.04, 0.08, 0.01));
  const subCashCrankArmGeo = regGeo(new THREE.BoxGeometry(0.028, 0.17, 0.03));
  const subCashCrankGripGeo = regGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.08, 8));
  subCashCrankGripGeo.rotateZ(Math.PI / 2);

  // Pre-bake static underground subway station & hollow token booth prototype once across all stations
  const SUB_STAIR_MIN_X = 12.2;
  const SUB_STAIR_MAX_X = 16.6;
  const SUB_STAIR_CENTER_X = (SUB_STAIR_MIN_X + SUB_STAIR_MAX_X) / 2; // 14.4
  const SUB_STAIR_TOP_Z = -21.0;
  const SUB_STAIR_BOT_Z = -10.0;
  const SUB_STAIR_RUN = SUB_STAIR_BOT_Z - SUB_STAIR_TOP_Z; // 11.0
  const SUB_TURNSTILE_XS = [-3.6, -1.8, 0.0, 1.8];
  const SUB_COL_XS = [-18, -9, 0, 9, 18];
  const SUB_BENCH_XS = [-13.5, -4.5, 13.5];
  const SUB_PLAT_LIGHTS_X = [-15, -4, 6, 16];
  const SUB_MID_COL_COUNT = 28;
  const SUB_TUNNEL_SCONCE_XS = [31, 47, 63];

  const bakedSubwayStationParts: BakedStaticPart[] = (() => {
    const protoGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    // Stepped Stairwell (descends +Z from z = -21.0, y = 0.14 down to z = -10.0, y = -6.0)
    const stepsInst = new THREE.InstancedMesh(subStepGeo, mats.sootConcrete, subStepCount);
    const treadsInst = new THREE.InstancedMesh(subTreadGeo, mats.agedBrass, subStepCount);
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < subStepCount; i++) {
      const t = (i + 0.5) / subStepCount;
      const sy = THREE.MathUtils.lerp(0.14, -6.0, t) - 0.17;
      const sz = THREE.MathUtils.lerp(SUB_STAIR_TOP_Z, SUB_STAIR_BOT_Z, t);
      _instDummy.position.set(SUB_STAIR_CENTER_X, sy, sz);
      _instDummy.updateMatrix();
      stepsInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(SUB_STAIR_CENTER_X, sy + 0.18, sz + subStepD * 0.36);
      _instDummy.updateMatrix();
      treadsInst.setMatrixAt(i, _instDummy.matrix);
    }
    stepsInst.receiveShadow = true;
    protoGroup.add(stepsInst, treadsInst);

    const stairWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.32, 6.0, 9.575), 0.32, 6.0, 9.575, 16, 6.0)
    );
    const sWallL = new THREE.Mesh(stairWallGeo, mats.subwayTileWall);
    sWallL.position.set(SUB_STAIR_MIN_X - 0.16, -3.0, -16.2125);
    const sWallR = new THREE.Mesh(stairWallGeo, mats.subwayTileWall);
    sWallR.position.set(SUB_STAIR_MAX_X + 0.16, -3.0, -16.2125);
    const stairRimGeo = regTmp(
      applyBoxWorldUVs(
        new THREE.BoxGeometry(0.32, 1.1, 1.425),
        0.32,
        1.1,
        1.425,
        16,
        5.2,
        1 - 1.1 / 5.2
      )
    );
    const sWallRimL = new THREE.Mesh(stairRimGeo, mats.subwayTileWall);
    sWallRimL.position.set(SUB_STAIR_MIN_X - 0.16, -0.55, -10.7125);
    const sWallRimR = new THREE.Mesh(stairRimGeo, mats.subwayTileWall);
    sWallRimR.position.set(SUB_STAIR_MAX_X + 0.16, -0.55, -10.7125);
    const sStairHeadCurb = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(5.04, 0.65, 0.32),
          5.04,
          0.65,
          0.32,
          16,
          5.2,
          1 - 0.65 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    sStairHeadCurb.position.set(SUB_STAIR_CENTER_X, -0.325, -9.84);
    protoGroup.add(sWallL, sWallR, sWallRimL, sWallRimR, sStairHeadCurb);

    // North & South Concourse/Platform Tiles (with underpass stair pit cutouts at x:-22.8..-19.2)
    const addPlatTileBox = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      const mesh = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, 0.24, d), w, 0.24, d, 48.4, 15.4)),
        mats.subwayFloor
      );
      mesh.position.set((x0 + x1) / 2, -6.12, (z0 + z1) / 2);
      mesh.receiveShadow = true;
      protoGroup.add(mesh);
    };
    // North platform tiles (z = -10.975 .. 4.95, x = -24.0 .. 24.0)
    addPlatTileBox(-24.0, 24.0, -10.975, -3.2);
    addPlatTileBox(-24.0, 24.0, 2.8, 4.95);
    addPlatTileBox(-24.0, -22.8, -3.2, 2.8);
    addPlatTileBox(-19.2, 24.0, -3.2, 2.8);
    // South platform tiles (z = 13.85 .. 25.975, x = -24.0 .. 24.0, pit cutout at z = 16.4 .. 22.4)
    addPlatTileBox(-24.0, 24.0, 13.85, 16.4);
    addPlatTileBox(-24.0, 24.0, 22.4, 25.975);
    addPlatTileBox(-24.0, -22.8, 16.4, 22.4);
    addPlatTileBox(-19.2, 24.0, 16.4, 22.4);

    const platApronGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(48.0, 1.01, 0.35), 48.0, 1.01, 0.35, 12)
    );
    const platApronNorth = new THREE.Mesh(platApronGeo, mats.sootConcrete);
    platApronNorth.position.set(0, -6.745, 4.725);
    const platApronSouth = new THREE.Mesh(platApronGeo, mats.sootConcrete);
    platApronSouth.position.set(0, -6.745, 14.075);
    protoGroup.add(platApronNorth, platApronSouth);

    const yellowStrip = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(47.98, 0.05, 0.52)),
      mats.subwaySafetyYellow
    );
    yellowStrip.position.set(0, -5.985, 4.66);
    const yellowStripSouth = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(47.98, 0.05, 0.52)),
      mats.subwaySafetyYellow
    );
    yellowStripSouth.position.set(0, -5.985, 14.14);
    protoGroup.add(yellowStrip, yellowStripSouth);

    const ceilingSlab = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(48.9, 0.45, 36.425), 48.9, 0.45, 36.425, 12)),
      mats.sootConcrete
    );
    ceilingSlab.position.set(0, -0.875, 8.2125);
    const ceilLeftStrip = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(36.33, 0.45, 1.425), 36.33, 0.45, 1.425, 12)),
      mats.sootConcrete
    );
    ceilLeftStrip.position.set(-6.285, -0.875, -10.7125);
    const ceilRightStrip = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(7.53, 0.45, 1.425), 7.53, 0.45, 1.425, 12)),
      mats.sootConcrete
    );
    ceilRightStrip.position.set(20.685, -0.875, -10.7125);
    protoGroup.add(ceilingSlab, ceilLeftStrip, ceilRightStrip);

    const nWallWest = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(1.2, 4.9, 0.45), 1.2, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    nWallWest.position.set(-23.4, -3.55, -11.2);
    const nTransferLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(3.6, 1.8, 0.45),
          3.6,
          1.8,
          0.45,
          16,
          4.9,
          1 - 1.8 / 4.9
        )
      ),
      mats.subwayTileWall
    );
    nTransferLintel.position.set(-21.0, -2.0, -11.2);
    const nWallMid = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(31.4, 4.9, 0.45), 31.4, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    nWallMid.position.set(-3.5, -3.55, -11.2);
    const nWallRight = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(7.4, 4.9, 0.45), 7.4, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    nWallRight.position.set(20.3, -3.55, -11.2);
    const nLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(4.4, 2.9, 0.45),
          4.4,
          2.9,
          0.45,
          16,
          4.9,
          1 - 2.9 / 4.9
        )
      ),
      mats.subwayTileWall
    );
    nLintel.position.set(SUB_STAIR_CENTER_X, -1.45, -11.2);

    const endWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.45, 4.9, 15.5), 0.45, 4.9, 15.5, 16, 4.9)
    );
    const wWall = new THREE.Mesh(endWallGeo, mats.subwayTileWall);
    wWall.position.set(-24.225, -3.55, -3.675);
    const eWall = new THREE.Mesh(endWallGeo, mats.subwayTileWall);
    eWall.position.set(24.225, -3.55, -3.675);
    const portalCornerGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.45, 6.25, 0.875), 0.45, 6.25, 0.875, 16, 5.2)
    );
    const nwCorner = new THREE.Mesh(portalCornerGeo, mats.subwayTileWall);
    nwCorner.position.set(-24.225, -4.225, 4.5125);
    const neCorner = new THREE.Mesh(portalCornerGeo, mats.subwayTileWall);
    neCorner.position.set(24.225, -4.225, 4.5125);
    protoGroup.add(
      nWallWest,
      nTransferLintel,
      nWallMid,
      nWallRight,
      nLintel,
      wWall,
      eWall,
      nwCorner,
      neCorner
    );

    // South Platform Back Wall (with N-S transfer portal at x=-21.0 and Under-Street Entry portal at x=5.4) & End Walls
    const sWallWest = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(1.2, 4.9, 0.45), 1.2, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    sWallWest.position.set(-23.4, -3.55, 26.2);
    const sTransferLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(3.6, 1.8, 0.45),
          3.6,
          1.8,
          0.45,
          16,
          4.9,
          1 - 1.8 / 4.9
        )
      ),
      mats.subwayTileWall
    );
    sTransferLintel.position.set(-21.0, -2.0, 26.2);
    const sWallMid = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(22.4, 4.9, 0.45), 22.4, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    sWallMid.position.set(-8.0, -3.55, 26.2);
    const sEntryLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(4.4, 1.8, 0.45),
          4.4,
          1.8,
          0.45,
          16,
          4.9,
          1 - 1.8 / 4.9
        )
      ),
      mats.subwayTileWall
    );
    sEntryLintel.position.set(5.4, -2.0, 26.2);
    const sWallEast = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(16.4, 4.9, 0.45), 16.4, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    sWallEast.position.set(15.8, -3.55, 26.2);

    const sEndWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.45, 4.9, 11.7), 0.45, 4.9, 11.7, 16, 4.9)
    );
    const swWall = new THREE.Mesh(sEndWallGeo, mats.subwayTileWall);
    swWall.position.set(-24.225, -3.55, 20.575);
    const seWall = new THREE.Mesh(sEndWallGeo, mats.subwayTileWall);
    seWall.position.set(24.225, -3.55, 20.575);
    const swCorner = new THREE.Mesh(portalCornerGeo, mats.subwayTileWall);
    swCorner.position.set(-24.225, -4.225, 14.2875);
    const seCorner = new THREE.Mesh(portalCornerGeo, mats.subwayTileWall);
    seCorner.position.set(24.225, -4.225, 14.2875);
    protoGroup.add(
      sWallWest,
      sTransferLintel,
      sWallMid,
      sEntryLintel,
      sWallEast,
      swWall,
      seWall,
      swCorner,
      seCorner
    );

    // North Transfer Stub (z = -35.0 .. -11.425 walls/roof, floor extends to -10.975)
    const nStubFloor = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(4.0, 0.24, 24.025), 4.0, 0.24, 24.025, 48.4, 15.4)
      ),
      mats.subwayFloor
    );
    nStubFloor.position.set(-21.0, -6.12, -22.9875);
    const nStubWallGeo = regTmp(
      applyBoxWorldUVs(
        new THREE.BoxGeometry(0.35, 4.0, 23.575),
        0.35,
        4.0,
        23.575,
        16,
        5.2,
        1 - 4.0 / 5.2
      )
    );
    const nStubWallL = new THREE.Mesh(nStubWallGeo, mats.subwayTileWall);
    nStubWallL.position.set(-22.975, -4.0, -23.2125);
    const nStubWallR = new THREE.Mesh(nStubWallGeo, mats.subwayTileWall);
    nStubWallR.position.set(-19.025, -4.0, -23.2125);
    const nStubRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.45, 23.575), 4.4, 0.45, 23.575, 12)),
      mats.sootConcrete
    );
    nStubRoof.position.set(-21.0, -1.775, -23.2125);
    const nTransferSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.2, 0.62)),
      mats.createSubwaySignMaterial('TRANSFER · LINE N')
    );
    nTransferSign.position.set(-21.0, -2.5, -10.935);
    protoGroup.add(nStubFloor, nStubWallL, nStubWallR, nStubRoof, nTransferSign);
    for (const tz of [-17.0, -29.0]) {
      const bulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
      bulb.position.set(-21.0, -2.14, tz);
      protoGroup.add(bulb);
    }

    // Platform Underpass Stair Pit Railings (North & South Pits)
    const pitRailSideGeo = regTmp(new THREE.BoxGeometry(0.14, 1.06, 5.97));
    const pitRailTopSideGeo = regTmp(new THREE.BoxGeometry(0.18, 0.08, 5.95));
    const pitRailL = new THREE.Mesh(pitRailSideGeo, mats.rustedIron);
    pitRailL.position.set(-22.88, -5.47, -0.215);
    const pitRailR = new THREE.Mesh(pitRailSideGeo, mats.rustedIron);
    pitRailR.position.set(-19.12, -5.47, -0.215);
    const pitTopL = new THREE.Mesh(pitRailTopSideGeo, mats.agedBrass);
    pitTopL.position.set(-22.88, -4.9, -0.225);
    const pitTopR = new THREE.Mesh(pitRailTopSideGeo, mats.agedBrass);
    pitTopR.position.set(-19.12, -4.9, -0.225);
    const pitEndBar = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.9, 1.06, 0.14)),
      mats.rustedIron
    );
    pitEndBar.position.set(-21.0, -5.47, 2.84);
    const pitEndCap = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.94, 0.08, 0.18)),
      mats.agedBrass
    );
    pitEndCap.position.set(-21.0, -4.9, 2.84);
    const sTransferSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.2, 0.62)),
      mats.createSubwaySignMaterial('CROSSOVER · OPPOSITE')
    );
    sTransferSign.position.set(-21.0, -2.5, -3.15);
    sTransferSign.rotation.y = Math.PI;
    protoGroup.add(pitRailL, pitRailR, pitTopL, pitTopR, pitEndBar, pitEndCap, sTransferSign);

    // South Pit Railings (trackside end at z = 16.36, open into concourse at z = 22.4)
    const sPitRailL = new THREE.Mesh(pitRailSideGeo, mats.rustedIron);
    sPitRailL.position.set(-22.88, -5.47, 19.415);
    const sPitRailR = new THREE.Mesh(pitRailSideGeo, mats.rustedIron);
    sPitRailR.position.set(-19.12, -5.47, 19.415);
    const sPitTopL = new THREE.Mesh(pitRailTopSideGeo, mats.agedBrass);
    sPitTopL.position.set(-22.88, -4.9, 19.425);
    const sPitTopR = new THREE.Mesh(pitRailTopSideGeo, mats.agedBrass);
    sPitTopR.position.set(-19.12, -4.9, 19.425);
    const sPitEndBar = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.9, 1.06, 0.14)),
      mats.rustedIron
    );
    sPitEndBar.position.set(-21.0, -5.47, 16.36);
    const sPitEndCap = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.94, 0.08, 0.18)),
      mats.agedBrass
    );
    sPitEndCap.position.set(-21.0, -4.9, 16.36);
    const nCrossoverSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.2, 0.62)),
      mats.createSubwaySignMaterial('CROSSOVER · OPPOSITE')
    );
    nCrossoverSign.position.set(-21.0, -2.5, 22.35);
    protoGroup.add(sPitRailL, sPitRailR, sPitTopL, sPitTopR, sPitEndBar, sPitEndCap, nCrossoverSign);

    const downStairWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.35, 3.96, 6.0), 0.35, 3.96, 6.0, 16, 4.3)
    );
    const downStairWallL = new THREE.Mesh(downStairWallGeo, mats.subwayTileWall);
    downStairWallL.position.set(-22.975, -8.22, -0.2);
    const downStairWallR = new THREE.Mesh(downStairWallGeo, mats.subwayTileWall);
    downStairWallR.position.set(-19.025, -8.22, -0.2);
    const upStairWallL = new THREE.Mesh(downStairWallGeo, mats.subwayTileWall);
    upStairWallL.position.set(-22.975, -8.22, 19.4);
    const upStairWallR = new THREE.Mesh(downStairWallGeo, mats.subwayTileWall);
    upStairWallR.position.set(-19.025, -8.22, 19.4);
    const soffitGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(3.6, 1.31, 0.35), 3.6, 1.31, 0.35, 16, 4.3)
    );
    const downStairSoffit = new THREE.Mesh(soffitGeo, mats.subwayTileWall);
    downStairSoffit.position.set(-21.0, -6.895, 2.975);
    const upStairSoffit = new THREE.Mesh(soffitGeo, mats.subwayTileWall);
    upStairSoffit.position.set(-21.0, -6.895, 16.225);
    const stairHeadCord = new THREE.Mesh(subCordGeo, mats.rustedIron);
    stairHeadCord.position.set(-21.0, -1.38, 0.2);
    const stairHeadBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    stairHeadBulb.position.set(-21.0, -1.68, 0.2);
    const sStairHeadCord = new THREE.Mesh(subCordGeo, mats.rustedIron);
    sStairHeadCord.position.set(-21.0, -1.38, 19.0);
    const sStairHeadBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    sStairHeadBulb.position.set(-21.0, -1.68, 19.0);
    protoGroup.add(
      downStairWallL,
      downStairWallR,
      upStairWallL,
      upStairWallR,
      downStairSoffit,
      upStairSoffit,
      stairHeadCord,
      stairHeadBulb,
      sStairHeadCord,
      sStairHeadBulb
    );

    // Underpass Steps & Treads
    const uStepsInst = new THREE.InstancedMesh(
      subUnderStepGeo,
      mats.subwayFloor,
      subUnderStepCount * 2
    );
    const uTreadsInst = new THREE.InstancedMesh(
      subUnderTreadGeo,
      mats.agedBrass,
      subUnderStepCount * 2
    );
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < subUnderStepCount; i++) {
      const t = (i + 0.5) / subUnderStepCount;
      const dTopY = THREE.MathUtils.lerp(-6.0, -10.2, t);
      const dSz = THREE.MathUtils.lerp(-3.2, 2.8, t);
      _instDummy.position.set(-21.0, dTopY - 0.22, dSz);
      _instDummy.updateMatrix();
      uStepsInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(-21.0, dTopY + 0.012, dSz + subUnderStepD * 0.36);
      _instDummy.updateMatrix();
      uTreadsInst.setMatrixAt(i, _instDummy.matrix);

      const uTopY = THREE.MathUtils.lerp(-10.2, -6.0, t);
      const uSz = THREE.MathUtils.lerp(16.4, 22.4, t);
      _instDummy.position.set(-21.0, uTopY - 0.22, uSz);
      _instDummy.updateMatrix();
      uStepsInst.setMatrixAt(subUnderStepCount + i, _instDummy.matrix);
      _instDummy.position.set(-21.0, uTopY + 0.012, uSz - subUnderStepD * 0.36);
      _instDummy.updateMatrix();
      uTreadsInst.setMatrixAt(subUnderStepCount + i, _instDummy.matrix);
    }
    uStepsInst.receiveShadow = true;
    protoGroup.add(uStepsInst, uTreadsInst);

    // Under-track Cross-Passage
    const underFloor = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(4.0, 0.24, 13.6), 4.0, 0.24, 13.6, 48.4, 15.4)
      ),
      mats.subwayFloor
    );
    underFloor.position.set(-21.0, -10.32, 9.6);
    const underWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.35, 2.43, 13.6), 0.35, 2.43, 13.6, 16, 2.8)
    );
    const underWallL = new THREE.Mesh(underWallGeo, mats.subwayTileWall);
    underWallL.position.set(-22.975, -8.985, 9.6);
    const underWallR = new THREE.Mesh(underWallGeo, mats.subwayTileWall);
    underWallR.position.set(-19.025, -8.985, 9.6);
    const underCeiling = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.3, 0.22, 13.6), 4.3, 0.22, 13.6, 12)),
      mats.sootConcrete
    );
    underCeiling.position.set(-21.0, -7.66, 9.6);
    protoGroup.add(underFloor, underWallL, underWallR, underCeiling);
    for (const uz of [5.8, 13.4]) {
      const bulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
      bulb.position.set(-21.0, -7.88, uz);
      protoGroup.add(bulb);
    }

    // South Transfer Stub (z = 26.425 .. 35.0 walls/roof, floor starts at 25.975)
    const sStubFloor = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(4.0, 0.24, 9.025), 4.0, 0.24, 9.025, 48.4, 15.4)
      ),
      mats.subwayFloor
    );
    sStubFloor.position.set(-21.0, -6.12, 30.4875);
    const sStubWallGeo = regTmp(
      applyBoxWorldUVs(
        new THREE.BoxGeometry(0.35, 4.0, 8.575),
        0.35,
        4.0,
        8.575,
        16,
        5.2,
        1 - 4.0 / 5.2
      )
    );
    const sStubWallL = new THREE.Mesh(sStubWallGeo, mats.subwayTileWall);
    sStubWallL.position.set(-22.975, -4.0, 30.7125);
    const sStubWallR = new THREE.Mesh(sStubWallGeo, mats.subwayTileWall);
    sStubWallR.position.set(-19.025, -4.0, 30.7125);
    const sStubRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.45, 8.575), 4.4, 0.45, 8.575, 12)),
      mats.sootConcrete
    );
    sStubRoof.position.set(-21.0, -1.775, 30.7125);
    const sStubBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    sStubBulb.position.set(-21.0, -2.14, 30.6);
    const sTransferPortalSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.2, 0.62)),
      mats.createSubwaySignMaterial('TRANSFER · LINE S')
    );
    sTransferPortalSign.position.set(-21.0, -2.5, 25.935);
    sTransferPortalSign.rotation.y = Math.PI;
    protoGroup.add(sStubFloor, sStubWallL, sStubWallR, sStubRoof, sStubBulb, sTransferPortalSign);

    // East Under-Street Entrance Connector (x = 5.4, x:3.2..7.6, z = 26.425 .. 35.0 walls/roof)
    const sEntryFloor = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.24, 9.025), 4.4, 0.24, 9.025, 48.4, 15.4)
      ),
      mats.subwayFloor
    );
    sEntryFloor.position.set(5.4, -6.12, 30.4875);
    const sEntryWallL = new THREE.Mesh(sStubWallGeo, mats.subwayTileWall);
    sEntryWallL.position.set(3.025, -4.0, 30.7125);
    const sEntryWallR = new THREE.Mesh(sStubWallGeo, mats.subwayTileWall);
    sEntryWallR.position.set(7.775, -4.0, 30.7125);
    const sEntryRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(5.1, 0.45, 8.575), 5.1, 0.45, 8.575, 12)),
      mats.sootConcrete
    );
    sEntryRoof.position.set(5.4, -1.775, 30.7125);
    const sEntryBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    sEntryBulb.position.set(5.4, -2.14, 30.6);
    const sEntryPortalSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.6, 0.62)),
      mats.createSubwaySignMaterial('STREET EXIT · ACROSS AVE')
    );
    sEntryPortalSign.position.set(5.4, -2.5, 25.935);
    sEntryPortalSign.rotation.y = Math.PI;
    protoGroup.add(
      sEntryFloor,
      sEntryWallL,
      sEntryWallR,
      sEntryRoof,
      sEntryBulb,
      sEntryPortalSign
    );

    // Posters & Brass Frames (North & South platforms)
    const posterXs = [-12.0, -9.5, 2.0, 20.2];
    const southPosterXs = [-11.5, 0.5, 10.0, 20.2];
    const frameInst = new THREE.InstancedMesh(
      subFrameGeo,
      mats.agedBrass,
      posterXs.length + southPosterXs.length
    );
    for (let i = 0; i < posterXs.length; i++) {
      const px = posterXs[i];
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.position.set(px, -3.45, -10.945);
      _instDummy.updateMatrix();
      frameInst.setMatrixAt(i, _instDummy.matrix);
      const poster = new THREE.Mesh(subPosterGeo, mats.createSubwayPosterMaterial(i));
      poster.position.set(px, -3.45, -10.885);
      protoGroup.add(poster);
    }
    for (let i = 0; i < southPosterXs.length; i++) {
      const px = southPosterXs[i];
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.position.set(px, -3.45, 25.945);
      _instDummy.updateMatrix();
      frameInst.setMatrixAt(posterXs.length + i, _instDummy.matrix);
      const poster = new THREE.Mesh(subPosterGeo, mats.createSubwayPosterMaterial(i + 1));
      poster.position.set(px, -3.45, 25.885);
      poster.rotation.y = Math.PI;
      protoGroup.add(poster);
    }
    protoGroup.add(frameInst);

    // Hollow Art Deco Token Booth with Detailed Interior
    const boothGroup = new THREE.Group();
    boothGroup.position.set(4.2, -6.0, -5.4);

    const boothMat = new THREE.Mesh(subBoothFloorMatGeo, mats.carTire);
    boothMat.position.set(0, 0.015, 0);
    boothMat.receiveShadow = true;

    const wallNorth = new THREE.Mesh(subBoothWallFBGeo, mats.mahoganyWood);
    wallNorth.position.set(0, 0.57, -0.93);
    const wallSouth = new THREE.Mesh(subBoothWallFBGeo, mats.mahoganyWood);
    wallSouth.position.set(0, 0.57, 0.93);
    const wallWest = new THREE.Mesh(subBoothWallLRGeo, mats.mahoganyWood);
    wallWest.position.set(-1.48, 0.57, 0);
    const wallEast = new THREE.Mesh(subBoothWallLRGeo, mats.mahoganyWood);
    wallEast.position.set(1.48, 0.57, 0);

    const doorPanel = new THREE.Mesh(subBoothDoorPanelGeo, mats.mahoganyWood);
    doorPanel.position.set(1.555, 0.52, 0.25);
    const doorKnob = new THREE.Mesh(subBoothDoorKnobGeo, mats.agedBrass);
    doorKnob.position.set(1.585, 0.96, -0.05);

    const sillNorth = new THREE.Mesh(subBoothSillFBGeo, mats.agedBrass);
    sillNorth.position.set(0, 1.18, -0.9);
    const sillSouth = new THREE.Mesh(subBoothSillFBGeo, mats.agedBrass);
    sillSouth.position.set(0, 1.18, 0.9);
    const sillWest = new THREE.Mesh(subBoothSillLRGeo, mats.agedBrass);
    sillWest.position.set(-1.46, 1.18, 0);
    const sillEast = new THREE.Mesh(subBoothSillLRGeo, mats.agedBrass);
    sillEast.position.set(1.46, 1.18, 0);

    const postInst = new THREE.InstancedMesh(subBoothPostGeo, mats.agedBrass, 6);
    let postIdx = 0;
    for (const bxOff of [-1.45, 0, 1.45]) {
      for (const bzOff of [-0.9, 0.9]) {
        _instDummy.position.set(bxOff, 1.9, bzOff);
        _instDummy.updateMatrix();
        postInst.setMatrixAt(postIdx++, _instDummy.matrix);
      }
    }

    const transomN = new THREE.Mesh(subBoothTransomFBGeo, mats.agedBrass);
    transomN.position.set(0, 2.18, -0.9);
    const transomS = new THREE.Mesh(subBoothTransomFBGeo, mats.agedBrass);
    transomS.position.set(0, 2.18, 0.9);
    const transomW = new THREE.Mesh(subBoothTransomLRGeo, mats.agedBrass);
    transomW.position.set(-1.45, 2.18, 0);
    const transomE = new THREE.Mesh(subBoothTransomLRGeo, mats.agedBrass);
    transomE.position.set(1.45, 2.18, 0);

    const barL1 = new THREE.Mesh(subBoothBarFullGeo, mats.agedBrass);
    barL1.position.set(-1.18, 1.81, -0.9);
    const barL2 = new THREE.Mesh(subBoothBarFullGeo, mats.agedBrass);
    barL2.position.set(-0.26, 1.81, -0.9);
    const barR1 = new THREE.Mesh(subBoothBarPassGeo, mats.agedBrass);
    barR1.position.set(0.34, 1.94, -0.9);
    const barR2 = new THREE.Mesh(subBoothBarPassGeo, mats.agedBrass);
    barR2.position.set(0.72, 1.94, -0.9);
    const barR3 = new THREE.Mesh(subBoothBarPassGeo, mats.agedBrass);
    barR3.position.set(1.1, 1.94, -0.9);

    const glassTransomN = new THREE.Mesh(subBoothGlassFBGeo, subBoothGlassMat);
    glassTransomN.position.set(0, 2.28, -0.9);
    const glassBayL = new THREE.Mesh(subBoothGlassBayGeo, subBoothGlassMat);
    glassBayL.position.set(-0.72, 1.71, -0.9);
    const glassS = new THREE.Mesh(subBoothGlassSideGeo, subBoothGlassMat);
    glassS.rotation.y = Math.PI / 2;
    glassS.scale.set(1, 1, 2.86 / 1.76);
    glassS.position.set(0, 1.81, 0.9);
    const glassW = new THREE.Mesh(subBoothGlassSideGeo, subBoothGlassMat);
    glassW.position.set(-1.45, 1.81, 0);
    const glassE = new THREE.Mesh(subBoothGlassSideGeo, subBoothGlassMat);
    glassE.position.set(1.45, 1.81, 0);

    const boothRoof = new THREE.Mesh(subBoothRoofGeo, mats.verdigrisCopper);
    boothRoof.position.set(0, 2.65, 0);
    const signMatToken = mats.createSubwaySignMaterial('TOKENS · 5¢');
    const tokenSignSouth = new THREE.Mesh(subBoothSignGeo, signMatToken);
    tokenSignSouth.position.set(0, 2.65, 1.17);
    const tokenSignNorth = new THREE.Mesh(subBoothSignGeo, signMatToken);
    tokenSignNorth.position.set(0, 2.65, -1.17);
    tokenSignNorth.rotation.y = Math.PI;

    const lampCanopy = new THREE.Mesh(subBoothLampCanopyGeo, mats.agedBrass);
    lampCanopy.position.set(0, 2.355, 0);
    const lampStem = new THREE.Mesh(subBoothLampStemGeo, mats.agedBrass);
    lampStem.position.set(0, 2.26, 0);
    const lampShade = new THREE.Mesh(subBoothLampShadeGeo, subTicketGreenMat);
    lampShade.position.set(0, 2.16, 0);
    const lampBulb = new THREE.Mesh(subBoothLampBulbGeo, mats.windowWarmLit);
    lampBulb.position.set(0, 2.11, 0);

    const deskTop = new THREE.Mesh(subBoothDeskTopGeo, mats.mahoganyWood);
    deskTop.position.set(0.72, 1.2, -0.45);
    const deskSideL = new THREE.Mesh(subBoothDeskSideGeo, mats.mahoganyWood);
    deskSideL.position.set(0.15, 0.595, -0.45);
    const deskSideR = new THREE.Mesh(subBoothDeskSideGeo, mats.mahoganyWood);
    deskSideR.position.set(1.29, 0.595, -0.45);
    const deskDrawer = new THREE.Mesh(subBoothDeskDrawerGeo, mats.mahoganyWood);
    deskDrawer.position.set(0.44, 1.07, -0.43);
    const deskKnob = new THREE.Mesh(subBoothDoorKnobGeo, mats.agedBrass);
    deskKnob.position.set(0.44, 1.07, -0.18);
    deskKnob.scale.setScalar(0.6);

    const coinTray = new THREE.Mesh(subBoothCoinTrayGeo, mats.agedBrass);
    coinTray.position.set(0.72, 1.251, -0.91);
    const tokenStackA = new THREE.Mesh(subBoothCoinStackGeo, mats.agedBrass);
    tokenStackA.position.set(0.67, 1.272, -0.91);
    const tokenStackB = new THREE.Mesh(subBoothCoinStackGeo, mats.chromeTrim);
    tokenStackB.position.set(0.75, 1.272, -0.9);
    const clerkLedger = new THREE.Mesh(ledgerBookGeo, mats.velvetCrimson);
    clerkLedger.position.set(0.32, 1.285, -0.42);
    clerkLedger.rotation.y = 0.22;
    const clerkPen = new THREE.Mesh(ledgerPenGeo, mats.agedBrass);
    clerkPen.position.set(0.35, 1.335, -0.34);
    clerkPen.rotation.z = Math.PI / 2;
    clerkPen.rotation.y = -0.35;

    const stoolGroup = new THREE.Group();
    stoolGroup.position.set(0.68, 0.03, 0.32);
    const stoolPed = new THREE.Mesh(subBoothStoolPedGeo, mats.rustedIron);
    stoolPed.position.set(0, 0.21, 0);
    const stoolRing = new THREE.Mesh(subBoothStoolRingGeo, mats.agedBrass);
    stoolRing.position.set(0, 0.26, 0);
    const stoolSpindle = new THREE.Mesh(subBoothStoolSpindleGeo, mats.agedBrass);
    stoolSpindle.position.set(0, 0.56, 0);
    const stoolBase = new THREE.Mesh(subBoothStoolBaseGeo, mats.mahoganyWood);
    stoolBase.position.set(0, 0.74, 0);
    const stoolCushion = new THREE.Mesh(subBoothStoolCushionGeo, mats.velvetCrimson);
    stoolCushion.position.set(0, 0.79, 0);
    stoolGroup.add(stoolPed, stoolRing, stoolSpindle, stoolBase, stoolCushion);

    const ticketMachineGroup = new THREE.Group();
    ticketMachineGroup.position.set(-0.74, 0.03, -0.1);
    ticketMachineGroup.rotation.y = Math.PI - 0.38;
    const tmPlinth = new THREE.Mesh(subTmPlinthGeo, mats.rustedIron);
    tmPlinth.position.set(0, 0.06, 0);
    const tmLowerCab = new THREE.Mesh(subTmLowerCabGeo, subTicketGreenMat);
    tmLowerCab.position.set(0, 0.6, 0);
    const tmVaultDoor = new THREE.Mesh(subTmVaultDoorGeo, mats.rustedIron);
    tmVaultDoor.position.set(0, 0.48, 0.235);
    const tmDoorHandle = new THREE.Mesh(subTmDoorHandleGeo, mats.agedBrass);
    tmDoorHandle.position.set(0.11, 0.52, 0.265);
    const tmWaistCollar = new THREE.Mesh(subTmWaistCollarGeo, mats.agedBrass);
    tmWaistCollar.position.set(0, 1.11, 0);
    const tmUpperCab = new THREE.Mesh(subTmUpperCabGeo, subTicketGreenMat);
    tmUpperCab.position.set(0, 1.35, -0.04);
    const tmControlDeck = new THREE.Mesh(subTmControlDeckGeo, mats.agedBrass);
    tmControlDeck.position.set(0, 1.17, 0.18);
    tmControlDeck.rotation.x = 0.42;
    const tmBtn1 = new THREE.Mesh(subTmButtonGeo, mats.silkIvory);
    tmBtn1.position.set(-0.13, 1.222, 0.2);
    tmBtn1.rotation.x = 0.42;
    const tmBtn2 = new THREE.Mesh(subTmButtonGeo, mats.silkIvory);
    tmBtn2.position.set(0, 1.222, 0.2);
    tmBtn2.rotation.x = 0.42;
    const tmBtn3 = new THREE.Mesh(subTmButtonGeo, mats.silkIvory);
    tmBtn3.position.set(0.13, 1.222, 0.2);
    tmBtn3.rotation.x = 0.42;
    const tmCoinSlot = new THREE.Mesh(subTmCoinSlotGeo, mats.chromeTrim);
    tmCoinSlot.position.set(0.19, 1.31, 0.155);
    const tmChute = new THREE.Mesh(subTmChuteGeo, mats.rustedIron);
    tmChute.position.set(0, 1.125, 0.255);
    const tmTicketStrip = new THREE.Mesh(subTmTicketStripGeo, mats.letterParchment);
    tmTicketStrip.position.set(0, 1.115, 0.295);
    const tmWinFrame = new THREE.Mesh(subTmWindowFrameGeo, mats.agedBrass);
    tmWinFrame.position.set(0, 1.38, 0.15);
    const tmRoll = new THREE.Mesh(subTmRollGeo, mats.letterParchment);
    tmRoll.position.set(0, 1.38, 0.14);
    const tmCrest = new THREE.Mesh(subTmCrestGeo, mats.agedBrass);
    tmCrest.position.set(0, 1.63, -0.04);
    const tmMarquee = new THREE.Mesh(subTmMarqueeGeo, subTicketFaceMat);
    tmMarquee.position.set(0, 1.63, 0.165);
    const tmTopGlobe = new THREE.Mesh(subTmTopGlobeGeo, mats.windowWarmLit);
    tmTopGlobe.position.set(0, 1.75, -0.04);
    const tmCrankArm = new THREE.Mesh(subTmCrankArmGeo, mats.chromeTrim);
    tmCrankArm.position.set(0.285, 1.32, 0.02);
    tmCrankArm.rotation.x = -0.38;
    const tmCrankGrip = new THREE.Mesh(subTmCrankGripGeo, mats.mahoganyWood);
    tmCrankGrip.position.set(0.335, 1.23, 0.055);
    ticketMachineGroup.add(
      tmPlinth,
      tmLowerCab,
      tmVaultDoor,
      tmDoorHandle,
      tmWaistCollar,
      tmUpperCab,
      tmControlDeck,
      tmBtn1,
      tmBtn2,
      tmBtn3,
      tmCoinSlot,
      tmChute,
      tmTicketStrip,
      tmWinFrame,
      tmRoll,
      tmCrest,
      tmMarquee,
      tmTopGlobe,
      tmCrankArm,
      tmCrankGrip
    );

    const cashRegisterGroup = new THREE.Group();
    cashRegisterGroup.position.set(0.84, 1.24, -0.44);
    cashRegisterGroup.rotation.y = 0.58;
    const cashBase = new THREE.Mesh(subCashBaseGeo, mats.mahoganyWood);
    cashBase.position.set(0, 0.07, 0);
    const cashDrawer = new THREE.Mesh(subCashDrawerGeo, mats.agedBrass);
    cashDrawer.position.set(0, 0.065, 0.19);
    const cashHandle = new THREE.Mesh(subCashHandleGeo, mats.chromeTrim);
    cashHandle.position.set(0, 0.065, 0.27);
    const cashCoinA = new THREE.Mesh(subBoothCoinStackGeo, mats.agedBrass);
    cashCoinA.position.set(-0.08, 0.105, 0.22);
    const cashCoinB = new THREE.Mesh(subBoothCoinStackGeo, mats.chromeTrim);
    cashCoinB.position.set(0.08, 0.105, 0.22);
    const cashBody = new THREE.Mesh(subCashBodyGeo, mats.agedBrass);
    cashBody.position.set(0, 0.27, -0.03);
    const cashTopCrest = new THREE.Mesh(subCashTopCrestGeo, mats.agedBrass);
    cashTopCrest.position.set(0, 0.43, -0.03);
    const cashKeyDeck = new THREE.Mesh(subCashKeyDeckGeo, mats.rustedIron);
    cashKeyDeck.position.set(0, 0.19, 0.1);
    cashKeyDeck.rotation.x = 0.52;
    const cashKeyRow1 = new THREE.Mesh(subCashKeyRowGeo, mats.silkIvory);
    cashKeyRow1.position.set(0, 0.235, 0.185);
    cashKeyRow1.rotation.x = 0.52;
    const cashKeyRow2 = new THREE.Mesh(subCashKeyRowGeo, mats.silkIvory);
    cashKeyRow2.position.set(0, 0.265, 0.145);
    cashKeyRow2.rotation.x = 0.52;
    const cashKeyRow3 = new THREE.Mesh(subCashKeyRowGeo, mats.silkIvory);
    cashKeyRow3.position.set(0, 0.295, 0.105);
    cashKeyRow3.rotation.x = 0.52;
    const cashFlagFrame = new THREE.Mesh(subCashFlagFrameGeo, mats.agedBrass);
    cashFlagFrame.position.set(0, 0.53, -0.02);
    const cashFlagFace = new THREE.Mesh(subCashFlagFaceGeo, subCashFlagMat);
    cashFlagFace.position.set(0, 0.53, -0.02);
    const cashReceiptDrum = new THREE.Mesh(subCashReceiptDrumGeo, mats.agedBrass);
    cashReceiptDrum.position.set(-0.22, 0.29, -0.02);
    const cashReceiptPaper = new THREE.Mesh(subCashReceiptPaperGeo, mats.letterParchment);
    cashReceiptPaper.position.set(-0.22, 0.35, 0.01);
    const cashCrankArm = new THREE.Mesh(subCashCrankArmGeo, mats.chromeTrim);
    cashCrankArm.position.set(0.225, 0.27, 0.02);
    cashCrankArm.rotation.x = 0.35;
    const cashCrankGrip = new THREE.Mesh(subCashCrankGripGeo, mats.mahoganyWood);
    cashCrankGrip.position.set(0.265, 0.33, 0.05);
    cashRegisterGroup.add(
      cashBase,
      cashDrawer,
      cashHandle,
      cashCoinA,
      cashCoinB,
      cashBody,
      cashTopCrest,
      cashKeyDeck,
      cashKeyRow1,
      cashKeyRow2,
      cashKeyRow3,
      cashFlagFrame,
      cashFlagFace,
      cashReceiptDrum,
      cashReceiptPaper,
      cashCrankArm,
      cashCrankGrip
    );

    boothGroup.add(
      boothMat,
      wallNorth,
      wallSouth,
      wallWest,
      wallEast,
      doorPanel,
      doorKnob,
      sillNorth,
      sillSouth,
      sillWest,
      sillEast,
      postInst,
      transomN,
      transomS,
      transomW,
      transomE,
      barL1,
      barL2,
      barR1,
      barR2,
      barR3,
      glassTransomN,
      glassBayL,
      glassS,
      glassW,
      glassE,
      boothRoof,
      tokenSignSouth,
      tokenSignNorth,
      lampCanopy,
      lampStem,
      lampShade,
      lampBulb,
      deskTop,
      deskSideL,
      deskSideR,
      deskDrawer,
      deskKnob,
      coinTray,
      tokenStackA,
      tokenStackB,
      clerkLedger,
      clerkPen,
      stoolGroup,
      ticketMachineGroup,
      cashRegisterGroup
    );
    protoGroup.add(boothGroup);

    // Turnstiles & Barrier Fences
    const pedInst = new THREE.InstancedMesh(subTurnstilePedGeo, mats.rustedIron, 4);
    const capInst = new THREE.InstancedMesh(subTurnstileCapGeo, mats.agedBrass, 4);
    const armInst = new THREE.InstancedMesh(subTurnstileArmGeo, mats.agedBrass, 4);
    for (let i = 0; i < SUB_TURNSTILE_XS.length; i++) {
      const tx = SUB_TURNSTILE_XS[i];
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.position.set(tx, -5.47, -5.4);
      _instDummy.updateMatrix();
      pedInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(tx, -4.92, -5.4);
      _instDummy.updateMatrix();
      capInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(tx + 0.28, -5.18, -5.4);
      _instDummy.rotation.set(0, 0, 0.7);
      _instDummy.updateMatrix();
      armInst.setMatrixAt(i, _instDummy.matrix);
    }
    _instDummy.rotation.set(0, 0, 0);
    protoGroup.add(pedInst, capInst, armInst);

    const fenceL = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.2, 1.15, 0.16)),
      mats.rustedIron
    );
    fenceL.position.set(-5.8, -5.42, -5.4);
    const fenceR = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.4, 1.15, 0.16)),
      mats.rustedIron
    );
    fenceR.position.set(7.6, -5.42, -5.4);
    protoGroup.add(fenceL, fenceR);

    // Cast-Iron Columns & Ceiling Girders (North & South platforms)
    const girderInst = new THREE.InstancedMesh(subGirderGeo, mats.rustedIron, 5);
    const colBaseInst = new THREE.InstancedMesh(subColBaseGeo, mats.rustedIron, 20);
    const colShaftInst = new THREE.InstancedMesh(subColShaftGeo, mats.verdigrisCopper, 20);
    let colIdx = 0;
    for (let gIdx = 0; gIdx < SUB_COL_XS.length; gIdx++) {
      const colX = SUB_COL_XS[gIdx];
      _instDummy.position.set(colX, -1.29, 7.5);
      _instDummy.updateMatrix();
      girderInst.setMatrixAt(gIdx, _instDummy.matrix);
      for (const colZ of [-0.8, 2.4, 16.4, 20.6]) {
        _instDummy.position.set(colX, -5.775, colZ);
        _instDummy.updateMatrix();
        colBaseInst.setMatrixAt(colIdx, _instDummy.matrix);
        _instDummy.position.set(colX, -3.515, colZ);
        _instDummy.updateMatrix();
        colShaftInst.setMatrixAt(colIdx, _instDummy.matrix);
        colIdx++;
      }
    }
    protoGroup.add(girderInst, colBaseInst, colShaftInst);

    // Mahogany Benches (North & South platforms)
    const benchSeatInst = new THREE.InstancedMesh(subBenchSeatGeo, mats.mahoganyWood, 6);
    const benchBackInst = new THREE.InstancedMesh(subBenchBackGeo, mats.mahoganyWood, 6);
    const benchLegInst = new THREE.InstancedMesh(subBenchLegGeo, mats.rustedIron, 12);
    for (let i = 0; i < SUB_BENCH_XS.length; i++) {
      const bxPos = SUB_BENCH_XS[i];
      for (let p = 0; p < 2; p++) {
        const bIdx = p * SUB_BENCH_XS.length + i;
        const bzPos = p === 0 ? 0.2 : 20.2;
        _instDummy.position.set(bxPos, -5.48, bzPos);
        _instDummy.updateMatrix();
        benchSeatInst.setMatrixAt(bIdx, _instDummy.matrix);
        _instDummy.position.set(bxPos, -5.18, bzPos);
        _instDummy.updateMatrix();
        benchBackInst.setMatrixAt(bIdx, _instDummy.matrix);
        _instDummy.position.set(bxPos - 1.35, -5.75, bzPos);
        _instDummy.updateMatrix();
        benchLegInst.setMatrixAt(bIdx * 2, _instDummy.matrix);
        _instDummy.position.set(bxPos + 1.35, -5.75, bzPos);
        _instDummy.updateMatrix();
        benchLegInst.setMatrixAt(bIdx * 2 + 1, _instDummy.matrix);
      }
    }
    protoGroup.add(benchSeatInst, benchBackInst, benchLegInst);

    // Overhead Platform Edison Lamps (North & South platforms)
    const cordInst = new THREE.InstancedMesh(
      subCordGeo,
      mats.rustedIron,
      SUB_PLAT_LIGHTS_X.length * 2
    );
    const bulbInst = new THREE.InstancedMesh(
      subBulbGeo,
      mats.windowWarmLit,
      SUB_PLAT_LIGHTS_X.length * 2
    );
    for (let i = 0; i < SUB_PLAT_LIGHTS_X.length; i++) {
      const lx = SUB_PLAT_LIGHTS_X[i];
      for (let p = 0; p < 2; p++) {
        const lIdx = p * SUB_PLAT_LIGHTS_X.length + i;
        const lz = p === 0 ? 0.9 : 18.2;
        _instDummy.position.set(lx, -1.35, lz);
        _instDummy.updateMatrix();
        cordInst.setMatrixAt(lIdx, _instDummy.matrix);
        _instDummy.position.set(lx, -1.68, lz);
        _instDummy.updateMatrix();
        bulbInst.setMatrixAt(lIdx, _instDummy.matrix);
      }
    }
    protoGroup.add(cordInst, bulbInst);

    // Track Pit, Ties, Rails, Center Columns & 140m Tunnels (open to South Platform in station!)
    const ballast = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(140, 0.3, 10.65), 140, 0.3, 10.65, 48, 10.65)),
      mats.gravelBallast
    );
    ballast.position.set(0, -7.4, 9.4);
    protoGroup.add(ballast);

    const railZs = [6.0, 7.4, 11.4, 12.8];
    const railInst = new THREE.InstancedMesh(subRailGeo, mats.agedBrass, railZs.length);
    for (let i = 0; i < railZs.length; i++) {
      _instDummy.position.set(0, -7.12, railZs[i]);
      _instDummy.updateMatrix();
      railInst.setMatrixAt(i, _instDummy.matrix);
    }
    protoGroup.add(railInst);

    const tieCountPerTrack = 100;
    const tiesMesh = new THREE.InstancedMesh(subTieGeo, mats.mahoganyWood, tieCountPerTrack * 2);
    let tieIdx = 0;
    for (let i = 0; i < tieCountPerTrack; i++) {
      const tx = -69.3 + i * 1.4;
      _instDummy.position.set(tx, -7.2, 6.7);
      _instDummy.updateMatrix();
      tiesMesh.setMatrixAt(tieIdx++, _instDummy.matrix);
      _instDummy.position.set(tx, -7.2, 12.1);
      _instDummy.updateMatrix();
      tiesMesh.setMatrixAt(tieIdx++, _instDummy.matrix);
    }
    protoGroup.add(tiesMesh);

    const midColInst = new THREE.InstancedMesh(subMidColGeo, mats.rustedIron, SUB_MID_COL_COUNT);
    for (let i = 0; i < SUB_MID_COL_COUNT; i++) {
      _instDummy.position.set(-67.5 + i * 5.0, -4.175, 9.4);
      _instDummy.updateMatrix();
      midColInst.setMatrixAt(i, _instDummy.matrix);
    }
    protoGroup.add(midColInst);

    const tunnelRoofInst = new THREE.InstancedMesh(subTunnelRoofGeo, mats.sootConcrete, 2);
    const tunnelSideInst = new THREE.InstancedMesh(subTunnelSideGeo, mats.sootConcrete, 4);
    const sigRedInst = new THREE.InstancedMesh(subSigGeo, redSigMat, 2);
    const sigGreenInst = new THREE.InstancedMesh(subSigGeo, greenSigMat, 2);
    const tunnelShadeInst = new THREE.InstancedMesh(
      subWallLampShadeGeo,
      mats.agedBrass,
      SUB_TUNNEL_SCONCE_XS.length * 4
    );
    const tunnelBulbInst = new THREE.InstancedMesh(
      subWallLampBulbGeo,
      mats.windowWarmLit,
      SUB_TUNNEL_SCONCE_XS.length * 4
    );
    let sconceIdx = 0;
    const sides = [-1, 1];
    for (let sIdx = 0; sIdx < sides.length; sIdx++) {
      const side = sides[sIdx];
      const tx = side * 47.225;
      _instDummy.position.set(tx, -0.875, 9.4);
      _instDummy.updateMatrix();
      tunnelRoofInst.setMatrixAt(sIdx, _instDummy.matrix);
      _instDummy.position.set(tx, -4.225, 3.85);
      _instDummy.updateMatrix();
      tunnelSideInst.setMatrixAt(sIdx * 2, _instDummy.matrix);
      _instDummy.position.set(tx, -4.225, 14.95);
      _instDummy.updateMatrix();
      tunnelSideInst.setMatrixAt(sIdx * 2 + 1, _instDummy.matrix);
      _instDummy.position.set(side * 34, -3.4, 9.4);
      _instDummy.updateMatrix();
      if (side < 0) sigRedInst.setMatrixAt(0, _instDummy.matrix);
      else sigGreenInst.setMatrixAt(0, _instDummy.matrix);
      _instDummy.position.set(side * 58, -3.4, 9.4);
      _instDummy.updateMatrix();
      if (side < 0) sigGreenInst.setMatrixAt(1, _instDummy.matrix);
      else sigRedInst.setMatrixAt(1, _instDummy.matrix);

      for (let tIdx = 0; tIdx < SUB_TUNNEL_SCONCE_XS.length; tIdx++) {
        const lx = side * SUB_TUNNEL_SCONCE_XS[tIdx];
        for (const wz of [4.16, 14.64]) {
          _instDummy.position.set(lx, -2.72, wz);
          _instDummy.updateMatrix();
          tunnelShadeInst.setMatrixAt(sconceIdx, _instDummy.matrix);
          _instDummy.position.set(lx, -2.86, wz);
          _instDummy.updateMatrix();
          tunnelBulbInst.setMatrixAt(sconceIdx++, _instDummy.matrix);
        }
      }
    }
    protoGroup.add(
      tunnelRoofInst,
      tunnelSideInst,
      sigRedInst,
      sigGreenInst,
      tunnelShadeInst,
      tunnelBulbInst
    );

    const baked = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    return baked;
  })();

  // Pre-bake Across-the-Street South Subway Entrance Stairwell + L-Turn Under-Street Connector
  const bakedSouthSubwayEntryParts: BakedStaticPart[] = (() => {
    const protoGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    // 24 Stepped stairs descending Westward from x = 18.6 (y = 0.14) down to x = 7.6 (y = -6.0)
    const sStepGeo = regTmp(
      applyBoxWorldUVs(
        new THREE.BoxGeometry(subStepD + 0.004, 0.34, subStairW - 0.01),
        subStepD + 0.004,
        0.34,
        subStairW - 0.01,
        12
      )
    );
    const sTreadGeo = regTmp(new THREE.BoxGeometry(0.09, 0.04, subStairW - 0.06));
    const stepsInst = new THREE.InstancedMesh(sStepGeo, mats.sootConcrete, subStepCount);
    const treadsInst = new THREE.InstancedMesh(sTreadGeo, mats.agedBrass, subStepCount);
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < subStepCount; i++) {
      const t = (i + 0.5) / subStepCount;
      const sy = THREE.MathUtils.lerp(0.14, -6.0, t) - 0.17;
      const sx = THREE.MathUtils.lerp(18.6, 7.6, t);
      _instDummy.position.set(sx, sy, -22.4);
      _instDummy.updateMatrix();
      stepsInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(sx - subStepD * 0.36, sy + 0.18, -22.4);
      _instDummy.updateMatrix();
      treadsInst.setMatrixAt(i, _instDummy.matrix);
    }
    stepsInst.receiveShadow = true;
    protoGroup.add(stepsInst, treadsInst);

    const stairSideGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(11.0, 6.0, 0.32), 11.0, 6.0, 0.32, 16, 6.0)
    );
    const wallN = new THREE.Mesh(stairSideGeo, mats.subwayTileWall);
    wallN.position.set(13.1, -3.0, -24.76);
    const wallS = new THREE.Mesh(stairSideGeo, mats.subwayTileWall);
    wallS.position.set(13.1, -3.0, -20.04);
    protoGroup.add(wallN, wallS);

    // Bottom L-turn landing (x: 3.2..7.6, z': -24.6..-20.2) + Under-street tunnel (z': -35.0..-24.6)
    const lowerFloor = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.24, 14.8), 4.4, 0.24, 14.8, 48.4, 15.4)),
      mats.subwayFloor
    );
    lowerFloor.position.set(5.4, -6.12, -27.6);
    lowerFloor.receiveShadow = true;
    const tunnelRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(5.1, 0.45, 10.08), 5.1, 0.45, 10.08, 12)),
      mats.sootConcrete
    );
    tunnelRoof.position.set(5.4, -1.775, -29.96);
    const cornerRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.75, 0.45, 0.32), 4.75, 0.45, 0.32, 12)),
      mats.sootConcrete
    );
    cornerRoof.position.set(5.225, -1.775, -24.76);
    const landingRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.45, 4.75), 4.4, 0.45, 4.75, 12)),
      mats.sootConcrete
    );
    landingRoof.position.set(5.05, -1.775, -22.225);
    const landingCornerRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.35, 0.45, 0.35), 0.35, 0.45, 0.35, 12)),
      mats.sootConcrete
    );
    landingCornerRoof.position.set(7.425, -1.775, -20.025);
    const westWall = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(0.35, 4.0, 14.8),
          0.35,
          4.0,
          14.8,
          16,
          5.2,
          1 - 4.0 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    westWall.position.set(3.025, -4.0, -27.6);
    const eastConnWall = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(0.35, 4.0, 10.08),
          0.35,
          4.0,
          10.08,
          16,
          5.2,
          1 - 4.0 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    eastConnWall.position.set(7.775, -4.0, -29.96);
    const southLandWall = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(4.75, 4.0, 0.35),
          4.75,
          4.0,
          0.35,
          16,
          5.2,
          1 - 4.0 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    southLandWall.position.set(5.225, -4.0, -20.025);
    const stairTurnLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(0.35, 2.9, 4.4),
          0.35,
          2.9,
          4.4,
          16,
          5.2,
          1 - 2.9 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    stairTurnLintel.position.set(7.425, -1.45, -22.4);

    const bulbLand = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    bulbLand.position.set(5.4, -2.18, -22.4);
    const bulbTun = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    bulbTun.position.set(5.4, -2.18, -29.8);
    const signToPlat = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.4, 0.62)),
      mats.createSubwaySignMaterial('TO TRAINS · SOUTHBOUND')
    );
    signToPlat.position.set(5.4, -2.5, -24.4);
    protoGroup.add(
      lowerFloor,
      tunnelRoof,
      cornerRoof,
      landingRoof,
      landingCornerRoof,
      westWall,
      eastConnWall,
      southLandWall,
      stairTurnLintel,
      bulbLand,
      bulbTun,
      signToPlat
    );

    const baked = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    return baked;
  })();

  function buildInstancedMeshFromMatrices(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[]
  ): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    return inst;
  }

  function flushWindowBatch(target: THREE.Group, batch: WindowBatch): void {
    if (batch.dark.length > 0) {
      target.add(buildInstancedMeshFromMatrices(windowPaneGeo, mats.windowDark, batch.dark));
    }
    if (batch.lit.length > 0) {
      target.add(buildInstancedMeshFromMatrices(windowPaneGeo, mats.windowWarmLit, batch.lit));
    }
    if (batch.boarded.length > 0) {
      target.add(buildInstancedMeshFromMatrices(windowPaneGeo, mats.windowBoarded, batch.boarded));
    }
  }

  function buildStreetlamp(matsLib: MaterialLibrary): THREE.Group {
    const g = new THREE.Group();
    const base = new THREE.Mesh(lampBaseGeo, matsLib.rustedIron);
    base.position.y = 0.425;
    const pole = new THREE.Mesh(lampPoleGeo, matsLib.rustedIron);
    pole.position.y = 3.0;
    const neck = new THREE.Mesh(lampNeckGeo, matsLib.agedBrass);
    neck.position.y = 5.35;
    const globe = new THREE.Mesh(lampGlobeGeo, matsLib.windowWarmLit);
    globe.position.y = 5.7;
    const cap = new THREE.Mesh(lampCapGeo, matsLib.verdigrisCopper);
    cap.position.y = 6.08;
    g.add(base, pole, neck, globe, cap);
    return g;
  }

  function buildVintageCar(
    matsLib: MaterialLibrary,
    isTaxi: boolean,
    variantIdx = 0
  ): THREE.Group {
    const g = new THREE.Group();
    const bodyMat = isTaxi
      ? matsLib.taxiYellow
      : variantIdx % 2 === 0
      ? matsLib.carSedanDark
      : matsLib.carSedanMaroon;

    // Sculpted fastback/notchback clearcoat body + window greenhouse + pillars
    const body = new THREE.Mesh(carBodyGeo, bodyMat);
    const glass = new THREE.Mesh(carGlassGeo, matsLib.carGlass);
    const bPillar = new THREE.Mesh(carPillarGeo, bodyMat);
    bPillar.position.set(0, 1.43, -0.22);
    const cPillar = new THREE.Mesh(carPillarGeo, bodyMat);
    cPillar.position.set(0, 1.43, -0.92);
    const belt = new THREE.Mesh(carBeltTrimGeo, matsLib.chromeTrim);
    belt.position.set(0, 1.08, 0.2);
    g.add(body, glass, bPillar, cPillar, belt);

    // Sweeping wheel-arch fenders & running boards
    for (const side of [-1, 1]) {
      const fender = new THREE.Mesh(carFenderGeo, bodyMat);
      fender.position.x = side * 0.86;
      g.add(fender);
    }

    // Chrome radiator grille + vertical center ornament strip
    const grille = new THREE.Mesh(carGrilleGeo, matsLib.chromeTrim);
    grille.position.set(0, 0.77, 2.09);
    const grilleBar = new THREE.Mesh(carGrilleBarGeo, matsLib.chromeTrim);
    grilleBar.position.set(0, 0.78, 2.12);
    g.add(grille, grilleBar);

    // Front & rear split chrome bumpers with vertical overrider guards
    for (const bz of [2.27, -2.28]) {
      const bumper = new THREE.Mesh(carBumperGeo, matsLib.chromeTrim);
      bumper.position.set(0, 0.36, bz);
      g.add(bumper);
      for (const ox of [-0.46, 0.46]) {
        const guard = new THREE.Mesh(carOverriderGeo, matsLib.chromeTrim);
        guard.position.set(ox, 0.38, bz);
        g.add(guard);
      }
    }

    // Bullet chrome headlamp pods, glowing warm lenses & forward headlight cones + ruby taillights
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(carLampPodGeo, matsLib.chromeTrim);
      pod.position.set(side * 0.66, 0.87, 1.98);
      const lens = new THREE.Mesh(carLampLensGeo, carLampMat);
      lens.position.set(side * 0.66, 0.87, 2.08);
      const beam = new THREE.Mesh(carHeadlightBeamGeo, matsLib.carHeadlightBeam);
      beam.position.set(side * 0.66, 0.87, 2.09);
      beam.rotation.x = 0.055;

      const tail = new THREE.Mesh(carTailLampGeo, redSigMat);
      tail.position.set(side * 0.68, 0.74, -2.14);
      g.add(pod, lens, beam, tail);
    }

    // Rear Continental spare wheel mounted on bustle trunk
    const spareTire = new THREE.Mesh(carSpareTireGeo, matsLib.carTire);
    spareTire.position.set(0, 0.81, -2.15);
    spareTire.rotation.x = -0.18;
    const spareCap = new THREE.Mesh(carSpareCapGeo, bodyMat);
    spareCap.position.set(0, 0.81, -2.16);
    spareCap.rotation.x = -0.18;
    g.add(spareTire, spareCap);

    // Illuminated Checker cab TAXI roof crest
    if (isTaxi) {
      const crest = new THREE.Mesh(carTaxiSignGeo, matsLib.taxiSignLit);
      crest.position.set(0, 1.79, 0.24);
      g.add(crest);
    }

    // 4 Realistic wheels: rubber tire + painted steel dish + gleaming chrome hubcap
    const wheelCoords: [number, number][] = [
      [-0.86, 1.4],
      [0.86, 1.4],
      [-0.86, -1.38],
      [0.86, -1.38],
    ];
    for (const [wx, wz] of wheelCoords) {
      const side = Math.sign(wx);
      const tire = new THREE.Mesh(carTireGeo, matsLib.carTire);
      tire.position.set(wx, 0.37, wz);
      const rim = new THREE.Mesh(carWheelRimGeo, bodyMat);
      rim.position.set(wx, 0.37, wz);
      const cap = new THREE.Mesh(carHubcapGeo, matsLib.chromeTrim);
      cap.position.set(wx + side * 0.08, 0.37, wz);
      g.add(tire, rim, cap);
    }
    return g;
  }

  function buildArmchair(matsLib: MaterialLibrary): THREE.Group {
    const g = new THREE.Group();
    const seat = new THREE.Mesh(chairSeatGeo, matsLib.velvetCrimson);
    seat.position.y = 0.25;
    const back = new THREE.Mesh(chairBackGeo, matsLib.velvetCrimson);
    back.position.set(0, 0.72, -0.38);
    const armL = new THREE.Mesh(chairArmGeo, matsLib.mahoganyWood);
    armL.position.set(-0.48, 0.44, 0);
    const armR = new THREE.Mesh(chairArmGeo, matsLib.mahoganyWood);
    armR.position.set(0.48, 0.44, 0);
    g.add(seat, back, armL, armR);
    return g;
  }

  function buildLuggageStack(matsLib: MaterialLibrary): THREE.Group {
    const g = new THREE.Group();
    const t1 = new THREE.Mesh(trunkBodyGeo, matsLib.mahoganyWood);
    t1.position.y = 0.36;
    const s1a = new THREE.Mesh(trunkStrapGeo, matsLib.agedBrass);
    s1a.position.set(0, 0.36, -0.2);
    const s1b = new THREE.Mesh(trunkStrapGeo, matsLib.agedBrass);
    s1b.position.set(0, 0.36, 0.2);

    const t2 = new THREE.Mesh(trunkBodyGeo, matsLib.sootConcrete);
    t2.scale.set(0.76, 0.76, 0.76);
    t2.position.set(0.08, 0.99, 0.04);
    t2.rotation.y = 0.24;

    g.add(t1, s1a, s1b, t2);
    return g;
  }

  interface PersonShadowSpec {
    parent: THREE.Object3D;
    template: OccluderTemplate;
    offset: THREE.Vector3;
    rot?: THREE.Euler;
    scale?: THREE.Vector3;
  }

  function buildGlamorousPerson(
    style: 'gown' | 'tuxedo',
    poseIdx: number,
    variantSeed: number
  ): {
    group: THREE.Group;
    letterOffset: THREE.Vector3;
    shadowSpecs: PersonShadowSpec[];
  } {
    const g = new THREE.Group();
    const bodyRoot = new THREE.Group();
    g.add(bodyRoot);

    const headPivot = new THREE.Group();
    const armLPivot = new THREE.Group();
    const armRPivot = new THREE.Group();
    const shadowSpecs: PersonShadowSpec[] = [];

    let thighLPivot: THREE.Group | null = null;
    let thighRPivot: THREE.Group | null = null;
    let shinLPivot: THREE.Group | null = null;
    let shinRPivot: THREE.Group | null = null;

    if (style === 'gown') {
      const gownMats = [
        mats.gownEmerald,
        mats.gownGold,
        mats.gownSapphire,
        mats.velvetCrimson,
      ];
      const gownMat = gownMats[variantSeed % gownMats.length];
      const gloveMat = variantSeed % 3 === 0 ? mats.tuxedoWool : mats.silkIvory;
      const hairMat = variantSeed % 3 === 1 ? mats.gownGold : mats.mahoganyWood;

      const gown = new THREE.Mesh(gownLatheGeo, gownMat);
      bodyRoot.add(gown);

      const stole = new THREE.Mesh(furStoleGeo, mats.furStole);
      stole.position.set(0, 1.32, -0.01);
      stole.rotation.set(Math.PI / 2 - 0.15, 0, Math.PI * 0.29);
      bodyRoot.add(stole);

      const pearls = new THREE.Mesh(pearlCollarGeo, mats.silkIvory);
      pearls.position.set(0, 1.39, 0.01);
      pearls.rotation.x = Math.PI / 2;
      bodyRoot.add(pearls);

      const neck = new THREE.Mesh(personNeckGeo, mats.porcelainSkin);
      neck.position.set(0, 1.44, 0);
      bodyRoot.add(neck);

      headPivot.position.set(0, 1.5, 0);
      const head = new THREE.Mesh(personHeadGeo, mats.porcelainSkin);
      head.position.y = 0.06;
      const hair = new THREE.Mesh(personHairBobGeo, hairMat);
      hair.position.set(0, 0.075, -0.022);
      headPivot.add(head, hair);

      shadowSpecs.push(
        { parent: bodyRoot, template: gownSkirtOccluder, offset: new THREE.Vector3(0, 0.51, 0) },
        { parent: bodyRoot, template: gownBodiceOccluder, offset: new THREE.Vector3(0, 1.23, 0) },
        { parent: headPivot, template: personHeadOccluder, offset: new THREE.Vector3(0, 0.065, 0) }
      );

      if (variantSeed % 2 === 0) {
        const cloche = new THREE.Mesh(clocheGeo, gownMat);
        cloche.position.set(0.01, 0.1, -0.01);
        cloche.rotation.set(-0.18, 0, 0.22);
        const brim = new THREE.Mesh(clocheBrimGeo, gownMat);
        brim.position.set(0.01, 0.095, 0);
        brim.rotation.set(-0.18, 0, 0.22);
        headPivot.add(cloche, brim);

        shadowSpecs.push({
          parent: headPivot,
          template: clocheHatOccluder,
          offset: new THREE.Vector3(0.01, 0.11, -0.005),
          rot: new THREE.Euler(-0.18, 0, 0.22),
        });
      } else {
        const pin = new THREE.Mesh(hairPinGeo, mats.agedBrass);
        pin.position.set(0.095, 0.11, 0.02);
        pin.rotation.z = -0.35;
        headPivot.add(pin);
      }
      bodyRoot.add(headPivot);

      for (const [side, pivot] of [
        [1, armLPivot],
        [-1, armRPivot],
      ] as const) {
        pivot.position.set(side * 0.19, 1.32, 0);
        const upper = new THREE.Mesh(personUpperArmGeo, mats.porcelainSkin);
        upper.position.y = -0.13;
        const fore = new THREE.Mesh(personForearmGeo, gloveMat);
        fore.position.y = -0.36;
        const hand = new THREE.Mesh(personHandGeo, gloveMat);
        hand.position.y = -0.51;
        pivot.add(upper, fore, hand);
        bodyRoot.add(pivot);

        shadowSpecs.push({
          parent: pivot,
          template: armPrismOccluder,
          offset: new THREE.Vector3(0, -0.26, 0),
        });
      }

      // Evening clutch resting neatly at her side
      const clutch = new THREE.Mesh(
        clutchGeo,
        variantSeed % 2 === 0 ? mats.agedBrass : mats.gownGold
      );
      clutch.position.set(-0.34, 0.03, 0.18);
      clutch.rotation.y = 0.62;
      g.add(clutch);
    } else {
      const jacketMat = variantSeed % 2 === 0 ? mats.tuxedoWool : mats.carSedanDark;
      const hairMat = variantSeed % 3 === 0 ? mats.mahoganyWood : mats.tuxedoWool;

      thighLPivot = new THREE.Group();
      thighRPivot = new THREE.Group();
      shinLPivot = new THREE.Group();
      shinRPivot = new THREE.Group();

      for (const [side, tPivot, sPivot] of [
        [1, thighLPivot, shinLPivot],
        [-1, thighRPivot, shinRPivot],
      ] as const) {
        tPivot.position.set(side * 0.1, 0.84, 0);
        const thigh = new THREE.Mesh(tuxThighGeo, jacketMat);
        thigh.position.y = -0.21;
        sPivot.position.set(0, -0.42, 0);
        const shin = new THREE.Mesh(tuxShinGeo, jacketMat);
        shin.position.y = -0.21;
        const shoe = new THREE.Mesh(dressShoeGeo, mats.carTire);
        shoe.position.set(0, -0.41, 0.055);
        sPivot.add(shin, shoe);
        tPivot.add(thigh, sPivot);
        bodyRoot.add(tPivot);

        shadowSpecs.push(
          { parent: tPivot, template: legPrismOccluder, offset: new THREE.Vector3(0, -0.21, 0) },
          { parent: sPivot, template: shinPrismOccluder, offset: new THREE.Vector3(0, -0.21, 0) },
          {
            parent: sPivot,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.41, 0.055),
            scale: new THREE.Vector3(0.095, 0.065, 0.22),
          }
        );
      }

      const waist = new THREE.Mesh(tuxWaistGeo, jacketMat);
      waist.position.y = 0.88;
      const torso = new THREE.Mesh(tuxTorsoGeo, jacketMat);
      torso.position.y = 1.18;
      const shirt = new THREE.Mesh(shirtFrontGeo, mats.silkIvory);
      shirt.position.set(0, 1.21, 0.125);
      const bow = new THREE.Mesh(
        bowTieGeo,
        variantSeed % 2 === 0 ? mats.silkIvory : mats.velvetCrimson
      );
      bow.position.set(0, 1.39, 0.145);
      const pocketSq = new THREE.Mesh(pocketSquareGeo, mats.silkIvory);
      pocketSq.position.set(0.11, 1.29, 0.132);
      const neck = new THREE.Mesh(personNeckGeo, mats.porcelainSkin);
      neck.position.y = 1.47;
      bodyRoot.add(waist, torso, shirt, bow, pocketSq, neck);

      headPivot.position.set(0, 1.53, 0);
      const head = new THREE.Mesh(personHeadGeo, mats.porcelainSkin);
      head.position.y = 0.06;
      const hair = new THREE.Mesh(personHairSlickGeo, hairMat);
      hair.position.set(0, 0.08, -0.015);
      headPivot.add(head, hair);

      shadowSpecs.push(
        {
          parent: bodyRoot,
          template: tuxWaistOccluder,
          offset: new THREE.Vector3(0, 0.87, 0),
          scale: new THREE.Vector3(1.12, 1, 0.74),
        },
        {
          parent: bodyRoot,
          template: tuxTorsoOccluder,
          offset: new THREE.Vector3(0, 1.16, 0),
          scale: new THREE.Vector3(1.18, 1, 0.74),
        },
        { parent: headPivot, template: personHeadOccluder, offset: new THREE.Vector3(0, 0.065, 0) }
      );

      // Worn silk top hat on upright gentleman
      if (variantSeed % 2 === 0) {
        const hatGroup = new THREE.Group();
        const brim = new THREE.Mesh(topHatBrimGeo, mats.tuxedoWool);
        const crown = new THREE.Mesh(topHatCrownGeo, mats.tuxedoWool);
        crown.position.y = 0.1;
        const band = new THREE.Mesh(topHatBandGeo, mats.velvetCrimson);
        band.position.y = 0.03;
        hatGroup.add(brim, crown, band);
        hatGroup.position.set(0, 0.135, -0.01);
        hatGroup.rotation.set(-0.04, 0, 0.05);
        headPivot.add(hatGroup);

        shadowSpecs.push(
          { parent: hatGroup, template: topHatBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
          { parent: hatGroup, template: topHatCrownOccluder, offset: new THREE.Vector3(0, 0.1, 0) }
        );
      }
      bodyRoot.add(headPivot);

      for (const [side, pivot] of [
        [1, armLPivot],
        [-1, armRPivot],
      ] as const) {
        pivot.position.set(side * 0.23, 1.36, 0);
        const sleeve = new THREE.Mesh(tuxSleeveGeo, jacketMat);
        sleeve.position.y = -0.25;
        const hand = new THREE.Mesh(personHandGeo, mats.porcelainSkin);
        hand.position.y = -0.52;
        pivot.add(sleeve, hand);
        bodyRoot.add(pivot);

        shadowSpecs.push({
          parent: pivot,
          template: armPrismOccluder,
          offset: new THREE.Vector3(0, -0.26, 0),
        });
      }

      // Standing brass-tipped cane planted vertically beside right hand
      const caneGroup = new THREE.Group();
      const shaft = new THREE.Mesh(caneShaftGeo, mats.mahoganyWood);
      const tip = new THREE.Mesh(caneTipGeo, mats.agedBrass);
      tip.position.y = 0.44;
      caneGroup.add(shaft, tip);
      caneGroup.position.set(-0.28, 0.44, 0.18);
      caneGroup.rotation.set(0.08, 0, 0.05);
      g.add(caneGroup);

      shadowSpecs.push({
        parent: caneGroup,
        template: canePrismOccluder,
        offset: new THREE.Vector3(0, 0, 0),
      });
    }

    // Apply one of 4 natural upright standing 1934 street poses
    const pose = poseIdx % 4;
    const letterOffset = new THREE.Vector3(0.45, 0, 0.42);
    bodyRoot.position.set(0, style === 'gown' ? 0.0 : 0.02, 0);
    bodyRoot.rotation.set(0, 0, 0);

    if (pose === 0) {
      // Skyward gaze toward overhead airships
      headPivot.rotation.set(-0.26, 0.2, 0.04);
      armLPivot.rotation.set(-0.34, 0, 0.15);
      armRPivot.rotation.set(0.16, 0, -0.18);
      if (thighLPivot && thighRPivot && shinLPivot && shinRPivot) {
        thighLPivot.rotation.set(-0.14, 0, 0.06);
        shinLPivot.rotation.set(0.18, 0, 0);
        thighRPivot.rotation.set(0.16, 0, -0.06);
        shinRPivot.rotation.set(0.06, 0, 0);
      }
      letterOffset.set(0.45, 0, 0.42);
    } else if (pose === 1) {
      // Hand on hip / poise
      bodyRoot.rotation.set(0.02, 0, -0.03);
      headPivot.rotation.set(0.04, -0.28, -0.05);
      armLPivot.rotation.set(0.14, 0, 0.44);
      armRPivot.rotation.set(-0.22, 0, -0.16);
      if (thighLPivot && thighRPivot && shinLPivot && shinRPivot) {
        thighLPivot.rotation.set(0.06, 0, 0.09);
        thighRPivot.rotation.set(-0.08, 0, -0.09);
      }
      letterOffset.set(-0.48, 0, 0.36);
    } else if (pose === 2) {
      // Checking pocket watch / reading telegram
      bodyRoot.rotation.set(0.04, 0, 0);
      headPivot.rotation.set(0.24, 0.16, 0);
      armLPivot.rotation.set(-0.92, -0.35, 0.22);
      armRPivot.rotation.set(0.14, 0, -0.15);
      if (thighLPivot && thighRPivot && shinLPivot && shinRPivot) {
        thighLPivot.rotation.set(0.1, 0, 0.07);
        thighRPivot.rotation.set(-0.1, 0, -0.07);
      }
      letterOffset.set(0.32, 0, 0.56);
    } else {
      // Mid-stride conversational gesture
      bodyRoot.rotation.set(-0.02, 0, 0.02);
      headPivot.rotation.set(-0.08, -0.22, 0.06);
      armLPivot.rotation.set(-0.18, 0, 0.28);
      armRPivot.rotation.set(-0.55, 0.25, -0.32);
      if (thighLPivot && thighRPivot && shinLPivot && shinRPivot) {
        thighLPivot.rotation.set(0.22, 0, 0.05);
        shinLPivot.rotation.set(0.12, 0, 0);
        thighRPivot.rotation.set(-0.2, 0, -0.05);
        shinRPivot.rotation.set(0.24, 0, 0);
      }
      letterOffset.set(-0.36, 0, 0.52);
    }

    return {
      group: g,
      letterOffset,
      shadowSpecs,
    };
  }

  function buildArtifactProp(
    template: StoryArtifactTemplate,
    instanceId: string,
    blockKey: string,
    locationName: string,
    worldPosition: THREE.Vector3,
    withPedestal: boolean,
    isUnderground: boolean,
    lightAnchors: LightAnchor[],
    hotelKey?: string
  ): { group: THREE.Group; artifact: WorldArtifact } {
    const g = new THREE.Group();
    const baseHeight = withPedestal ? 0.85 : 0.0;

    if (withPedestal) {
      const ped = new THREE.Mesh(pedestalGeo, mats.mahoganyWood);
      ped.position.y = 0.425;
      const trim = new THREE.Mesh(pedestalTrimGeo, mats.agedBrass);
      trim.position.y = 0.85;
      g.add(ped, trim);
    }

    const propGroup = new THREE.Group();
    propGroup.position.y = withPedestal ? baseHeight + 0.04 : 0.008;

    if (template.propType === 'ledger') {
      const cover = new THREE.Mesh(ledgerBookGeo, mats.velvetCrimson);
      cover.position.y = 0.045;
      const clasp = new THREE.Mesh(ledgerClaspGeo, mats.agedBrass);
      clasp.position.set(0.24, 0.05, 0);
      const pen = new THREE.Mesh(ledgerPenGeo, mats.agedBrass);
      pen.rotation.z = Math.PI / 2;
      pen.rotation.y = 0.4;
      pen.position.set(-0.04, 0.1, 0.05);
      propGroup.add(cover, clasp, pen);
    } else if (template.propType === 'watch') {
      const body = new THREE.Mesh(watchBodyGeo, mats.relicGlow);
      body.position.y = 0.04;
      const lid = new THREE.Mesh(watchBodyGeo, mats.agedBrass);
      lid.position.set(-0.18, 0.18, 0);
      lid.rotation.z = 1.1;
      const fob = new THREE.Mesh(keyringTorusGeo, mats.agedBrass);
      fob.scale.setScalar(0.55);
      fob.position.set(0.22, 0.02, 0.08);
      propGroup.add(body, lid, fob);
    } else if (template.propType === 'radio') {
      const box = new THREE.Mesh(radioBoxGeo, mats.mahoganyWood);
      box.position.y = 0.17;
      const dial = new THREE.Mesh(radioDialGeo, mats.relicGlow);
      dial.position.set(0, 0.18, 0.145);
      const knobL = new THREE.Mesh(radioDialGeo, mats.agedBrass);
      knobL.scale.setScalar(0.45);
      knobL.position.set(-0.14, 0.1, 0.145);
      const knobR = knobL.clone();
      knobR.position.x = 0.14;
      propGroup.add(box, dial, knobL, knobR);
    } else if (template.propType === 'blueprint') {
      const roll = new THREE.Mesh(blueprintRollGeo, mats.verdigrisCopper);
      roll.position.set(0, 0.08, 0);
      roll.rotation.y = 0.3;
      const ringA = new THREE.Mesh(keyringTorusGeo, mats.agedBrass);
      ringA.scale.setScalar(0.55);
      ringA.rotation.z = Math.PI / 2;
      ringA.position.set(-0.14, 0.08, 0);
      const ringB = ringA.clone();
      ringB.position.set(0.14, 0.08, 0);
      propGroup.add(roll, ringA, ringB);
    } else if (template.propType === 'luggage') {
      const miniTrunk = new THREE.Mesh(trunkBodyGeo, mats.mahoganyWood);
      miniTrunk.scale.setScalar(0.55);
      miniTrunk.position.y = 0.2;
      const brassTag = new THREE.Mesh(brassTagGeo, mats.relicGlow);
      brassTag.position.set(0.1, 0.41, 0.06);
      propGroup.add(miniTrunk, brassTag);
    } else if (template.propType === 'letter') {
      const env = new THREE.Mesh(letterEnvelopeGeo, mats.letterParchment);
      env.position.set(-0.07, 0.008, -0.05);
      env.rotation.y = 0.42;
      const seal = new THREE.Mesh(letterWaxSealGeo, mats.waxSealCrimson);
      seal.position.set(-0.07, 0.02, -0.04);
      const sheet = new THREE.Mesh(letterSheetGeo, mats.letterParchment);
      sheet.position.set(0.11, 0.014, 0.08);
      sheet.rotation.y = -0.28;
      propGroup.add(env, seal, sheet);
    } else {
      const ring = new THREE.Mesh(keyringTorusGeo, mats.relicGlow);
      ring.position.y = 0.03;
      for (let k = 0; k < 4; k++) {
        const key = new THREE.Mesh(keyBladeGeo, mats.agedBrass);
        const a = (k / 4) * Math.PI * 2;
        key.position.set(Math.cos(a) * 0.22, 0.03, Math.sin(a) * 0.22);
        key.rotation.y = -a;
        propGroup.add(key);
      }
      propGroup.add(ring);
    }

    const glint = new THREE.Mesh(glintGeo, mats.relicGlow);
    glint.position.y = template.propType === 'letter' ? 0.24 : 0.55;
    propGroup.add(glint);
    g.add(propGroup);

    const lightAnchor: LightAnchor = {
      worldPos: new THREE.Vector3(
        worldPosition.x,
        worldPosition.y + baseHeight + (template.propType === 'letter' ? 0.45 : 0.7),
        worldPosition.z
      ),
      color: 0xf2b563,
      baseIntensity: template.propType === 'letter' ? 3.2 : 4.2,
      distance: template.propType === 'letter' ? 6.5 : 7.5,
      decay: 1.8,
      phase: Math.abs(worldPosition.x * 0.27 + worldPosition.z * 0.19) % (Math.PI * 2),
      isUnderground,
      hotelKey,
    };
    lightAnchors.push(lightAnchor);

    // Layer 1 invisible simplified hit box for high-performance raycasting
    const hitMesh = new THREE.Mesh(hitBoxGeo, mats.hitInvisible);
    hitMesh.position.set(0, baseHeight + 0.3, 0);
    hitMesh.layers.set(1);
    g.add(hitMesh);

    const artifact: WorldArtifact = {
      instanceId,
      template,
      blockKey,
      locationName,
      worldPosition: worldPosition.clone().add(new THREE.Vector3(0, baseHeight + 0.3, 0)),
      hitMesh,
      lightAnchor,
      group: g,
      discovered: false,
    };

    hitMesh.userData.artifact = artifact;
    return { group: g, artifact };
  }

  function placeStreetCrowdAndLetters(
    targetGroup: THREE.Group,
    spots: Array<{ x: number; z: number; y: number; rotY: number; withLetter: boolean }>,
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rotSteps: number,
    key: string,
    locationName: string,
    rng: () => number,
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    crowdCasters?: StaticShadowCaster[]
  ): void {
    spots.forEach((spot, idx) => {
      const style: 'gown' | 'tuxedo' = (bx + bz + idx) % 2 === 0 ? 'gown' : 'tuxedo';
      const poseIdx = Math.floor(rng() * 4);
      const variantSeed = Math.abs(hashCoords(seed, bx + idx, bz - idx, 61 + idx));
      const built = buildGlamorousPerson(style, poseIdx, variantSeed);
      built.group.position.set(spot.x, spot.y, spot.z);
      built.group.rotation.y = spot.rotY;

      if (crowdCasters) {
        _poseBlockObj.position.set(cx, 0, cz);
        _poseBlockObj.rotation.set(0, rotSteps * (Math.PI / 2), 0);
        _poseBlockObj.updateMatrixWorld(true);
        built.group.updateMatrixWorld(true);

        for (let s = 0; s < built.shadowSpecs.length; s++) {
          const spec = built.shadowSpecs[s];
          if (spec.rot) {
            _partEuler.copy(spec.rot);
            _partQuat.setFromEuler(_partEuler);
          } else {
            _partQuat.identity();
          }
          if (spec.scale) {
            _partScale.copy(spec.scale);
          } else {
            _partScale.set(1, 1, 1);
          }
          _partOffsetMat.compose(spec.offset, _partQuat, _partScale);
          _partLocalMat.multiplyMatrices(spec.parent.matrixWorld, _partOffsetMat);
          const worldMat = new THREE.Matrix4().multiplyMatrices(
            _poseBlockObj.matrixWorld,
            _partLocalMat
          );
          crowdCasters.push({
            template: spec.template,
            matrix: worldMat,
          });
        }
      }

      targetGroup.add(built.group);

      if (spot.withLetter) {
        const cosR = Math.cos(spot.rotY);
        const sinR = Math.sin(spot.rotY);
        const lx = spot.x + built.letterOffset.x * cosR + built.letterOffset.z * sinR;
        const lz = spot.z - built.letterOffset.x * sinR + built.letterOffset.z * cosR;
        const [wax, waz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
        const worldPos = new THREE.Vector3(wax, spot.y, waz);
        const letterTpl =
          STREET_LETTERS[hashCoords(seed, bx, bz, 303 + idx) % STREET_LETTERS.length];
        const builtLetter = buildArtifactProp(
          letterTpl,
          `${key}_letter${idx}`,
          key,
          `${locationName} · Street`,
          worldPos,
          false,
          false,
          lightAnchors
        );
        builtLetter.group.position.set(lx, spot.y, lz);
        builtLetter.group.rotation.y = rng() * Math.PI * 2;
        targetGroup.add(builtLetter.group);
        artifacts.push(builtLetter.artifact);
      }
    });
  }

  function addWindowsGrid(
    batch: WindowBatch,
    width: number,
    height: number,
    depth: number,
    yBase: number,
    rng: () => number,
    skipFrontGround = false,
    xOffset = 0,
    zOffset = 0
  ): void {
    const colsX = Math.max(2, Math.floor((width - 4) / 3.8));
    const colsZ = Math.max(2, Math.floor((depth - 4) / 3.8));
    const floors = Math.max(1, Math.floor((height - 2) / 4.2));
    const spacingX = (width - 4) / colsX;
    const spacingZ = (depth - 4) / colsZ;

    const pushWin = (px: number, py: number, pz: number, rotY: number) => {
      _winDummy.position.set(px, py, pz);
      _winDummy.rotation.set(0, rotY, 0);
      _winDummy.scale.set(1, 1, 1);
      _winDummy.updateMatrix();
      const r = rng();
      const mat4 = _winDummy.matrix.clone();
      if (r < 0.16) batch.lit.push(mat4);
      else if (r < 0.38) batch.boarded.push(mat4);
      else batch.dark.push(mat4);
    };

    for (let f = 0; f < floors; f++) {
      const wy = yBase + 2.4 + f * 4.2;
      if (wy > yBase + height - 1.6) continue;

      for (let c = 0; c < colsX; c++) {
        const wx = -((colsX - 1) * spacingX) / 2 + c * spacingX;
        if (!(skipFrontGround && f === 0 && Math.abs(wx) < 6.2)) {
          pushWin(xOffset + wx, wy, zOffset + depth / 2 + 0.05, 0);
        }
        pushWin(xOffset + wx, wy, zOffset - depth / 2 - 0.05, Math.PI);
      }

      for (let c = 0; c < colsZ; c++) {
        const wz = -((colsZ - 1) * spacingZ) / 2 + c * spacingZ;
        pushWin(xOffset + width / 2 + 0.05, wy, zOffset + wz, Math.PI / 2);
        pushWin(xOffset - width / 2 - 0.05, wy, zOffset + wz, -Math.PI / 2);
      }
    }
  }

  function buildHotelInterior(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rotSteps: number,
    hotelName: string,
    key: string,
    localInteriorGroup: THREE.Group,
    rng: () => number,
    colliders: CollisionBox[],
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    interiorCasters: StaticShadowCaster[]
  ): HotelInteriorZone {
    const F1 = 0.18;
    const MID = 2.78;
    const F2 = 5.38;
    const F3 = 10.58;
    const F4 = 15.78;
    const CEIL = 21.8;

    const floors: HotelFloorSlab[] = [
      // Ground Lobby
      { minX: -11.8, maxX: 11.8, minZ: -12.2, maxZ: 17.6, y: F1 },
      // Imperial Stair Mid Landing
      { minX: -4.2, maxX: 4.2, minZ: -9.6, maxZ: -4.6, y: MID },
      // Floor 2 Mezzanine Gallery (leaving stairwells X:[-9,-6.2] & [6.2,9], Z:[-8.4,-5.2] open)
      { minX: -11.8, maxX: -6.2, minZ: -12.2, maxZ: -8.4, y: F2 },
      { minX: -11.8, maxX: -9.0, minZ: -8.4, maxZ: -5.2, y: F2 },
      { minX: -11.8, maxX: -6.2, minZ: -5.2, maxZ: 15.6, y: F2 },
      { minX: 6.2, maxX: 11.8, minZ: -12.2, maxZ: -8.4, y: F2 },
      { minX: 9.0, maxX: 11.8, minZ: -8.4, maxZ: -5.2, y: F2 },
      { minX: 6.2, maxX: 11.8, minZ: -5.2, maxZ: 15.6, y: F2 },
      { minX: -6.2, maxX: 6.2, minZ: -12.2, maxZ: -9.6, y: F2 },
      { minX: -6.2, maxX: 6.2, minZ: 11.2, maxZ: 15.6, y: F2 },
      // Floor 3 Ballroom Promenade (leaving wing stairwells X:[-11.8,-8.4] & [8.4,11.8], Z:[-2.0,8.8] open)
      { minX: -11.8, maxX: -6.2, minZ: -12.2, maxZ: -2.0, y: F3 },
      { minX: -8.4, maxX: -6.2, minZ: -2.0, maxZ: 8.8, y: F3 },
      { minX: -11.8, maxX: -6.2, minZ: 8.8, maxZ: 15.6, y: F3 },
      { minX: 6.2, maxX: 11.8, minZ: -12.2, maxZ: -2.0, y: F3 },
      { minX: 6.2, maxX: 8.4, minZ: -2.0, maxZ: 8.8, y: F3 },
      { minX: 6.2, maxX: 11.8, minZ: 8.8, maxZ: 15.6, y: F3 },
      { minX: -6.2, maxX: 6.2, minZ: -12.2, maxZ: -7.2, y: F3 },
      { minX: -6.2, maxX: 6.2, minZ: 11.2, maxZ: 15.6, y: F3 },
      // Floor 4 Penthouse Gallery (leaving Rear Stair 3 X:[-5.4,11.8], Z:[-12.2,-8.0] open)
      { minX: -11.8, maxX: -5.4, minZ: -12.2, maxZ: -8.0, y: F4 },
      { minX: -11.8, maxX: -6.2, minZ: -8.0, maxZ: 15.6, y: F4 },
      { minX: 6.2, maxX: 11.8, minZ: -8.0, maxZ: 15.6, y: F4 },
      { minX: -6.2, maxX: 6.2, minZ: 11.2, maxZ: 15.6, y: F4 },
    ];

    const stairs: HotelStairFlight[] = [
      // 1A: Grand Imperial Center Flight (F1 -> MID)
      { minX: -2.6, maxX: 2.6, minZ: -4.6, maxZ: 1.6, axis: 'z', dir: -1, yLow: F1, yHigh: MID },
      // 1L & 1R: Twin Upper Imperial Flights (MID -> F2)
      { minX: -9.0, maxX: -4.2, minZ: -8.4, maxZ: -5.2, axis: 'x', dir: -1, yLow: MID, yHigh: F2 },
      { minX: 4.2, maxX: 9.0, minZ: -8.4, maxZ: -5.2, axis: 'x', dir: 1, yLow: MID, yHigh: F2 },
      // 2L & 2R: Grand Gallery Wing Flights (F2 -> F3)
      { minX: -11.6, maxX: -8.4, minZ: -2.0, maxZ: 8.8, axis: 'z', dir: 1, yLow: F2, yHigh: F3 },
      { minX: 8.4, maxX: 11.6, minZ: -2.0, maxZ: 8.8, axis: 'z', dir: 1, yLow: F2, yHigh: F3 },
      // 3: Grand Rear Penthouse Flight (F3 -> F4)
      { minX: -5.4, maxX: 5.4, minZ: -11.6, maxZ: -8.4, axis: 'x', dir: -1, yLow: F3, yHigh: F4 },
    ];

    const marbleBoxes: THREE.Matrix4[] = [];
    const carpetBoxes: THREE.Matrix4[] = [];
    const giltBoxes: THREE.Matrix4[] = [];
    const brassBoxes: THREE.Matrix4[] = [];
    const mahoganyBoxes: THREE.Matrix4[] = [];
    const balusterMats: THREE.Matrix4[] = [];
    const sconceBrkMats: THREE.Matrix4[] = [];
    const sconceShdMats: THREE.Matrix4[] = [];
    const doorPanelMats: THREE.Matrix4[] = [];
    const doorFrameMats: THREE.Matrix4[] = [];
    const doorTransomMats: THREE.Matrix4[] = [];
    const elevGrilleMats: THREE.Matrix4[] = [];
    const elevDialMats: THREE.Matrix4[] = [];
    const bulbMats: THREE.Matrix4[] = [];

    const pushBox = (
      arr: THREE.Matrix4[],
      px: number,
      py: number,
      pz: number,
      sx: number,
      sy: number,
      sz: number,
      ry = 0
    ) => {
      _instDummy.position.set(px, py, pz);
      _instDummy.rotation.set(0, ry, 0);
      _instDummy.scale.set(sx, sy, sz);
      _instDummy.updateMatrix();
      arr.push(_instDummy.matrix.clone());
    };

    // 1. Walkable upper floor slabs (marble top + coffered gilt soffit underside + velvet runner)
    for (let i = 1; i < floors.length; i++) {
      const fl = floors[i];
      const w = fl.maxX - fl.minX;
      const d = fl.maxZ - fl.minZ;
      const fx = (fl.minX + fl.maxX) * 0.5;
      const fz = (fl.minZ + fl.maxZ) * 0.5;
      // Marble walking deck (top exactly at fl.y)
      pushBox(marbleBoxes, fx, fl.y - 0.11, fz, w, 0.22, d);
      // Gilded coffered plaster ceiling soffit underneath
      pushBox(giltBoxes, fx, fl.y - 0.31, fz, w, 0.18, d);
      // Ornate crimson-gold Art Deco runner along broad galleries
      if (w >= 4.0 && d >= 4.0) {
        pushBox(carpetBoxes, fx, fl.y + 0.012, fz, Math.max(1.8, w - 1.6), 0.024, Math.max(1.8, d - 1.6));
      }
    }

    // Lobby Grand Carpet Runner from brass entrance doors to foot of Imperial Staircase
    pushBox(carpetBoxes, 0, F1 + 0.012, 9.2, 3.6, 0.024, 15.2);
    // Solid marble plinth wall beneath Imperial Stair & Mid Landing
    pushBox(marbleBoxes, 0, (F1 + MID) * 0.5 - 0.2, -7.1, 8.3, MID - F1 - 0.2, 4.9);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, -7.1, 4.15, 2.45, MID, F1));

    // 2. Sculpted Grand Stair Flights (marble treads + crimson carpet runner + brass stair rods + rails)
    const addStairFlight = (st: HotelStairFlight, stepCount: number) => {
      const wX = st.maxX - st.minX;
      const dZ = st.maxZ - st.minZ;
      const span = st.axis === 'z' ? dZ : wX;
      const treadRun = span / stepCount;
      const risePerStep = (st.yHigh - st.yLow) / stepCount;

      for (let s = 0; s < stepCount; s++) {
        const t = (s + 0.5) / stepCount;
        const stepTop = st.yLow + (s + 1) * risePerStep;
        const stepH = risePerStep + 0.18;
        const cy = stepTop - stepH * 0.5;
        const offsetAlong = (st.dir === 1 ? t : 1 - t) * span;

        if (st.axis === 'z') {
          const sz = st.minZ + offsetAlong;
          const cxStep = (st.minX + st.maxX) * 0.5;
          pushBox(marbleBoxes, cxStep, cy, sz, wX, stepH, treadRun + 0.06);
          pushBox(carpetBoxes, cxStep, stepTop + 0.012, sz, wX * 0.64, 0.024, treadRun + 0.04);
          pushBox(brassBoxes, cxStep, stepTop + 0.02, sz + (st.dir === 1 ? -treadRun * 0.45 : treadRun * 0.45), wX * 0.68, 0.024, 0.028);
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            cxStep,
            cy,
            sz,
            wX,
            stepH,
            treadRun + 0.06
          );
        } else {
          const sx = st.minX + offsetAlong;
          const czStep = (st.minZ + st.maxZ) * 0.5;
          pushBox(marbleBoxes, sx, cy, czStep, treadRun + 0.06, stepH, dZ);
          pushBox(carpetBoxes, sx, stepTop + 0.012, czStep, treadRun + 0.04, 0.024, dZ * 0.64);
          pushBox(brassBoxes, sx + (st.dir === 1 ? -treadRun * 0.45 : treadRun * 0.45), stepTop + 0.02, czStep, 0.028, 0.024, dZ * 0.68);
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            sx,
            cy,
            czStep,
            treadRun + 0.06,
            stepH,
            dZ
          );
        }
      }

      // Swept side balustrades & sloped mahogany handrails along stair edges
      const railSpan = Math.hypot(span, st.yHigh - st.yLow);
      const slopeAngle = Math.atan2(st.yHigh - st.yLow, span);
      const midY = (st.yLow + st.yHigh) * 0.5 + 0.98;
      const postCount = Math.max(4, Math.floor(stepCount * 0.25));

      for (const side of [-1, 1] as const) {
        if (st.axis === 'z') {
          const rx = side < 0 ? st.minX + 0.08 : st.maxX - 0.08;
          const czMid = (st.minZ + st.maxZ) * 0.5;
          const railRotX = st.dir === 1 ? -slopeAngle : slopeAngle;
          _instDummy.position.set(rx, midY, czMid);
          _instDummy.rotation.set(railRotX, 0, 0);
          _instDummy.scale.set(0.11, 0.08, railSpan);
          _instDummy.updateMatrix();
          mahoganyBoxes.push(_instDummy.matrix.clone());
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            rx,
            midY,
            czMid,
            0.11,
            0.08,
            railSpan,
            railRotX,
            0,
            0
          );

          for (let p = 0; p <= postCount; p++) {
            const pt = p / postCount;
            const pz = st.minZ + (st.dir === 1 ? pt : 1 - pt) * dZ;
            const py = THREE.MathUtils.lerp(st.yLow, st.yHigh, pt);
            _instDummy.position.set(rx, py + 0.48, pz);
            _instDummy.rotation.set(0, 0, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            balusterMats.push(_instDummy.matrix.clone());
            pushStaticPrismCaster(
              interiorCasters,
              balusterOccluder,
              cx,
              cz,
              rotSteps,
              rx,
              py + 0.48,
              pz
            );
          }
        } else {
          const rz = side < 0 ? st.minZ + 0.08 : st.maxZ - 0.08;
          const cxMid = (st.minX + st.maxX) * 0.5;
          const railRotZ = st.dir === 1 ? slopeAngle : -slopeAngle;
          _instDummy.position.set(cxMid, midY, rz);
          _instDummy.rotation.set(0, 0, railRotZ);
          _instDummy.scale.set(railSpan, 0.08, 0.11);
          _instDummy.updateMatrix();
          mahoganyBoxes.push(_instDummy.matrix.clone());
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            cxMid,
            midY,
            rz,
            railSpan,
            0.08,
            0.11,
            0,
            0,
            railRotZ
          );

          for (let p = 0; p <= postCount; p++) {
            const pt = p / postCount;
            const px = st.minX + (st.dir === 1 ? pt : 1 - pt) * wX;
            const py = THREE.MathUtils.lerp(st.yLow, st.yHigh, pt);
            _instDummy.position.set(px, py + 0.48, rz);
            _instDummy.rotation.set(0, 0, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            balusterMats.push(_instDummy.matrix.clone());
            pushStaticPrismCaster(
              interiorCasters,
              balusterOccluder,
              cx,
              cz,
              rotSteps,
              px,
              py + 0.48,
              rz
            );
          }
        }
      }
    };

    addStairFlight(stairs[0], 14);
    addStairFlight(stairs[1], 13);
    addStairFlight(stairs[2], 13);
    addStairFlight(stairs[3], 22);
    addStairFlight(stairs[4], 22);
    addStairFlight(stairs[5], 22);

    // Stair side-wall colliders so player stays cleanly inside stair flights
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -2.72, -1.5, 0.14, 3.1, MID + 1.2, F1));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 2.72, -1.5, 0.14, 3.1, MID + 1.2, F1));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -6.6, -8.52, 2.4, 0.14, F2 + 1.2, MID));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -6.6, -5.08, 2.4, 0.14, F2 + 1.2, MID));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 6.6, -8.52, 2.4, 0.14, F2 + 1.2, MID));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 6.6, -5.08, 2.4, 0.14, F2 + 1.2, MID));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -8.28, 3.4, 0.14, 5.4, F3 + 1.2, F2));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 8.28, 3.4, 0.14, 5.4, F3 + 1.2, F2));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, -8.28, 5.4, 0.14, F4 + 1.2, F3));

    // 3. Balustrades & Safety Colliders around every Atrium Balcony & Stairwell Edge
    const addBalustrade = (x0: number, z0: number, x1: number, z1: number, floorY: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
      const sx = alongX ? len : 0.14;
      const sz = alongX ? 0.14 : len;

      // Marble base plinth + mahogany rail cap
      pushBox(marbleBoxes, midX, floorY + 0.08, midZ, sx, 0.16, sz);
      pushBox(mahoganyBoxes, midX, floorY + 1.04, midZ, alongX ? len + 0.08 : 0.18, 0.09, alongX ? 0.18 : len + 0.08);
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, midX, floorY + 0.08, midZ, sx, 0.16, sz);
      pushStaticBoxCaster(
        interiorCasters,
        cx,
        cz,
        rotSteps,
        midX,
        floorY + 1.04,
        midZ,
        alongX ? len + 0.08 : 0.18,
        0.09,
        alongX ? 0.18 : len + 0.08
      );

      const count = Math.max(2, Math.floor(len / 1.2));
      for (let b = 0; b <= count; b++) {
        const t = b / count;
        const bxPos = THREE.MathUtils.lerp(x0, x1, t);
        const byPos = floorY + 0.56;
        const bzPos = THREE.MathUtils.lerp(z0, z1, t);
        _instDummy.position.set(bxPos, byPos, bzPos);
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        balusterMats.push(_instDummy.matrix.clone());
        pushStaticPrismCaster(
          interiorCasters,
          balusterOccluder,
          cx,
          cz,
          rotSteps,
          bxPos,
          byPos,
          bzPos
        );
      }

      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          rotSteps,
          midX,
          midZ,
          Math.max(0.14, sx * 0.5),
          Math.max(0.14, sz * 0.5),
          floorY + 1.25,
          floorY
        )
      );
    };

    // Mid Landing balustrades
    addBalustrade(-4.2, -4.65, -2.6, -4.65, MID);
    addBalustrade(2.6, -4.65, 4.2, -4.65, MID);
    addBalustrade(-4.2, -9.55, 4.2, -9.55, MID);

    // Floor 2 Mezzanine balustrades
    addBalustrade(-6.2, -12.1, -6.2, -8.4, F2);
    addBalustrade(-6.2, -5.2, -6.2, 11.2, F2);
    addBalustrade(6.2, -12.1, 6.2, -8.4, F2);
    addBalustrade(6.2, -5.2, 6.2, 11.2, F2);
    addBalustrade(-6.2, -9.6, 6.2, -9.6, F2);
    addBalustrade(-6.2, 11.2, 6.2, 11.2, F2);
    // Floor 2 stairwell well-edge guards around Flight 1L/1R
    addBalustrade(-9.0, -8.4, -6.2, -8.4, F2);
    addBalustrade(-9.0, -5.2, -6.2, -5.2, F2);
    addBalustrade(6.2, -8.4, 9.0, -8.4, F2);
    addBalustrade(6.2, -5.2, 9.0, -5.2, F2);

    // Floor 3 Ballroom balustrades
    addBalustrade(-6.2, -7.2, -6.2, 11.2, F3);
    addBalustrade(6.2, -7.2, 6.2, 11.2, F3);
    addBalustrade(-6.2, -7.2, 6.2, -7.2, F3);
    addBalustrade(-6.2, 11.2, 6.2, 11.2, F3);
    // Floor 3 stairwell well-edge guards around Flight 2L/2R
    addBalustrade(-8.4, -2.0, -8.4, 8.8, F3);
    addBalustrade(8.4, -2.0, 8.4, 8.8, F3);
    addBalustrade(-11.7, -2.0, -8.4, -2.0, F3);
    addBalustrade(8.4, -2.0, 11.7, -2.0, F3);

    // Floor 4 Penthouse balustrades
    addBalustrade(-6.2, -8.0, -6.2, 11.2, F4);
    addBalustrade(6.2, -8.0, 6.2, 11.2, F4);
    addBalustrade(-6.2, 11.2, 6.2, 11.2, F4);
    //addBalustrade(-5.4, -8.0, 6.2, -8.0, F4);
    //addBalustrade(-5.4, -12.1, -5.4, -8.0, F4);

    // 4. Towering 4-Story Atrium Columns & Gilded Art Deco Rings
    for (const colX of [-6.2, 6.2]) {
      for (const colZ of [-7.4, 1.0, 11.2]) {
        const shaft = new THREE.Mesh(hotelColShaftGeo, mats.limestone);
        shaft.position.set(colX, CEIL * 0.5, colZ);
        localInteriorGroup.add(shaft);
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, colX, colZ, 0.56, 0.56, CEIL, F1));
        for (const ringY of [0.38, F2, F3, F4, CEIL - 0.35]) {
          const collar = new THREE.Mesh(hotelColCollarGeo, mats.agedBrass);
          collar.position.set(colX, ringY, colZ);
          localInteriorGroup.add(collar);
        }
      }
    }

    // 5. Ornate Wall Paneling, Suite Doors, Brass Elevator Bays & Glowing Sconces across all 4 floors
    const floorYs = [F1, F2, F3, F4];
    for (let fi = 0; fi < floorYs.length; fi++) {
      const fy = floorYs[fi];
      // Side walls: pilasters, wall sconces & arched suite doors
      for (const side of [-1, 1] as const) {
        const wallX = side * 11.72;
        const faceSign = -side;
        const rotY = side < 0 ? Math.PI / 2 : -Math.PI / 2;

        // Mahogany wainscot band & protruding brass cap rail along wall
        pushBox(mahoganyBoxes, wallX, fy + 0.65, 1.6, 0.14, 1.3, 27.2);
        pushBox(brassBoxes, wallX, fy + 1.34, 1.6, 0.16, 0.08, 27.2);
        pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 0.65, 1.6, 0.14, 1.3, 27.2);
        pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 1.34, 1.6, 0.18, 0.08, 27.2);

        for (const dz of [-9.8, -4.0, 2.0, 8.0, 13.4]) {
          // Vertical gilded pilaster & glowing Art Deco sconce
          pushBox(giltBoxes, wallX, fy + 2.55, dz - 1.75, 0.18, 4.9, 0.38);
          pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 2.55, dz - 1.75, 0.18, 4.9, 0.38);

          _instDummy.position.set(wallX + faceSign * 0.12, fy + 2.5, dz - 1.75);
          _instDummy.rotation.set(0, rotY, 0);
          _instDummy.scale.set(1, 1, 1);
          _instDummy.updateMatrix();
          sconceBrkMats.push(_instDummy.matrix.clone());
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            wallX + faceSign * 0.12,
            fy + 2.5,
            dz - 1.75,
            0.14,
            0.24,
            0.12,
            0,
            rotY,
            0
          );

          _instDummy.position.set(wallX + faceSign * 0.22, fy + 2.66, dz - 1.75);
          _instDummy.rotation.set(Math.PI, rotY, 0);
          _instDummy.scale.set(1, 1, 1);
          _instDummy.updateMatrix();
          sconceShdMats.push(_instDummy.matrix.clone());
          pushStaticPrismCaster(
            interiorCasters,
            sconceShadeOccluder,
            cx,
            cz,
            rotSteps,
            wallX + faceSign * 0.22,
            fy + 2.66,
            dz - 1.75,
            1,
            1,
            1,
            rotY
          );

          // East wall z=2 & z=8 are Gilded Art Deco Elevator Banks; others are Suite Doors
          if (side === 1 && (dz === 2.0 || dz === 8.0)) {
            _instDummy.position.set(wallX + faceSign * 0.06, fy + 1.65, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            elevGrilleMats.push(_instDummy.matrix.clone());
            pushStaticBoxCaster(
              interiorCasters,
              cx,
              cz,
              rotSteps,
              wallX + faceSign * 0.06,
              fy + 1.65,
              dz,
              2.1,
              3.2,
              0.14,
              0,
              rotY,
              0
            );

            _instDummy.position.set(wallX + faceSign * 0.1, fy + 3.5, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            elevDialMats.push(_instDummy.matrix.clone());
          } else {
            _instDummy.position.set(wallX + faceSign * 0.05, fy + 1.44, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            doorFrameMats.push(_instDummy.matrix.clone());
            pushStaticBoxCaster(
              interiorCasters,
              cx,
              cz,
              rotSteps,
              wallX + faceSign * 0.05,
              fy + 1.44,
              dz,
              1.74,
              2.86,
              0.14,
              0,
              rotY,
              0
            );

            _instDummy.position.set(wallX + faceSign * 0.08, fy + 1.38, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            doorPanelMats.push(_instDummy.matrix.clone());

            _instDummy.position.set(wallX + faceSign * 0.15, fy + 3.12, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            doorTransomMats.push(_instDummy.matrix.clone());
          }
        }
      }

      // Rear wall pilasters & sconces
      for (const rx of [-8.8, -3.4, 3.4, 8.8]) {
        pushBox(giltBoxes, rx, fy + 2.55, -12.12, 0.42, 4.9, 0.18);
        pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, rx, fy + 2.55, -12.12, 0.42, 4.9, 0.18);
        _instDummy.position.set(rx, fy + 2.5, -12.0);
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        sconceBrkMats.push(_instDummy.matrix.clone());
        pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, rx, fy + 2.5, -12.0, 0.14, 0.24, 0.12);

        _instDummy.position.set(rx, fy + 2.66, -11.9);
        _instDummy.rotation.set(Math.PI, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        sconceShdMats.push(_instDummy.matrix.clone());
        pushStaticPrismCaster(
          interiorCasters,
          sconceShadeOccluder,
          cx,
          cz,
          rotSteps,
          rx,
          fy + 2.66,
          -11.9
        );
      }
    }

    // Grand Arched Silvered Mirror & Twin Brass Urns at the Imperial Stair Central Landing
    const mirrorFrame = new THREE.Mesh(new THREE.BoxGeometry(3.8, 4.6, 0.16), mats.agedBrass);
    mirrorFrame.position.set(0, MID + 2.55, -12.1);
    const mirrorGlass = new THREE.Mesh(new THREE.BoxGeometry(3.3, 4.1, 0.19), mats.hotelMirror);
    mirrorGlass.position.set(0, MID + 2.55, -12.08);
    localInteriorGroup.add(mirrorFrame, mirrorGlass);

    for (const ux of [-3.4, 3.4]) {
      const urn = new THREE.Mesh(hotelUrnGeo, mats.agedBrass);
      urn.position.set(ux, MID + 0.39, -9.0);
      localInteriorGroup.add(urn);
    }

    // 6. Towering 3-Tier Crystal & Brass Central Atrium Chandelier + Foyer Chandeliers
    const mainChandStem = new THREE.Mesh(hotelChandStemGeo, mats.agedBrass);
    mainChandStem.position.set(0, CEIL - 4.8, 1.5);
    localInteriorGroup.add(mainChandStem);

    const tiers: Array<{ y: number; r: number; geo: THREE.TorusGeometry; bulbs: number }> = [
      { y: CEIL - 4.2, r: 3.1, geo: hotelChandRingLargeGeo, bulbs: 16 },
      { y: CEIL - 6.8, r: 2.05, geo: hotelChandRingMidGeo, bulbs: 12 },
      { y: CEIL - 9.2, r: 1.05, geo: hotelChandRingSmallGeo, bulbs: 8 },
    ];
    for (const tier of tiers) {
      const rMesh = new THREE.Mesh(tier.geo, mats.agedBrass);
      rMesh.rotation.x = Math.PI / 2;
      rMesh.position.set(0, tier.y, 1.5);
      localInteriorGroup.add(rMesh);
      for (let b = 0; b < tier.bulbs; b++) {
        const ang = (b / tier.bulbs) * Math.PI * 2;
        _instDummy.position.set(
          Math.cos(ang) * tier.r,
          tier.y - 0.16,
          1.5 + Math.sin(ang) * tier.r
        );
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        bulbMats.push(_instDummy.matrix.clone());
      }
    }

    // Foyer & Mezzanine Accent Chandeliers
    for (const [cxCh, cyCh, czCh] of [
      [0, F2 - 0.75, 8.2],
      [-9.0, F3 - 0.85, 11.8],
      [9.0, F3 - 0.85, 11.8],
    ] as const) {
      const ring = new THREE.Mesh(hotelChandRingSmallGeo, mats.agedBrass);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(cxCh, cyCh, czCh);
      localInteriorGroup.add(ring);
      for (let b = 0; b < 6; b++) {
        const ang = (b / 6) * Math.PI * 2;
        _instDummy.position.set(
          cxCh + Math.cos(ang) * 1.05,
          cyCh - 0.14,
          czCh + Math.sin(ang) * 1.05
        );
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        bulbMats.push(_instDummy.matrix.clone());
      }
    }

    // 7. Coffered Atrium Ceiling & Illuminated Stained-Glass Skylight Dome at y = CEIL
    pushBox(giltBoxes, -8.8, CEIL + 0.15, 1.7, 6.0, 0.35, 28.0);
    pushBox(giltBoxes, 8.8, CEIL + 0.15, 1.7, 6.0, 0.35, 28.0);
    pushBox(giltBoxes, 0, CEIL + 0.15, -9.6, 12.0, 0.35, 5.2);
    pushBox(giltBoxes, 0, CEIL + 0.15, 13.0, 12.0, 0.35, 5.2);

    const skylight = new THREE.Mesh(new THREE.PlaneGeometry(11.6, 17.6), mats.windowWarmLit);
    skylight.rotation.x = Math.PI / 2;
    skylight.position.set(0, CEIL + 0.25, 1.7);
    localInteriorGroup.add(skylight);

    for (let mx = -4; mx <= 4; mx += 4) {
      pushBox(brassBoxes, mx, CEIL + 0.18, 1.7, 0.24, 0.2, 17.8);
    }
    for (let mz = -5; mz <= 8; mz += 4.3) {
      pushBox(brassBoxes, 0, CEIL + 0.18, mz, 11.8, 0.2, 0.24);
    }

    // Flush batched ornate interior InstancedMeshes
    if (marbleBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.lobbyMarble, marbleBoxes));
    if (carpetBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.hotelCarpet, carpetBoxes));
    if (giltBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.hotelPlasterGilt, giltBoxes));
    if (brassBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.agedBrass, brassBoxes));
    if (mahoganyBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.mahoganyWood, mahoganyBoxes));
    if (balusterMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelBalusterGeo, mats.agedBrass, balusterMats));
    if (sconceBrkMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelSconceBracketGeo, mats.agedBrass, sconceBrkMats));
    if (sconceShdMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelSconceShadeGeo, mats.chandelierCrystal, sconceShdMats));
    if (doorPanelMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelDoorPanelGeo, mats.mahoganyWood, doorPanelMats));
    if (doorFrameMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelDoorFrameGeo, mats.agedBrass, doorFrameMats));
    if (doorTransomMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelDoorTransomGeo, mats.windowWarmLit, doorTransomMats));
    if (elevGrilleMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelElevGrilleGeo, mats.agedBrass, elevGrilleMats));
    if (elevDialMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelElevDialGeo, mats.relicGlow, elevDialMats));
    if (bulbMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelChandBulbGeo, mats.chandelierCrystal, bulbMats));

    // 8. Upper-Floor Parlor Lounge Furniture & Penthouse Artifact / Letter
    const f2Chair = buildArmchair(mats);
    f2Chair.position.set(-9.5, F2, 13.0);
    f2Chair.rotation.y = 0.6;
    const f3Chair = buildArmchair(mats);
    f3Chair.position.set(9.2, F3, -5.0);
    f3Chair.rotation.y = -2.2;
    const f4Luggage = buildLuggageStack(mats);
    f4Luggage.position.set(-8.8, F4, 12.6);
    f4Luggage.rotation.y = 0.4;
    localInteriorGroup.add(f2Chair, f3Chair, f4Luggage);

    // Penthouse Floor 4 Exclusive Discovery
    const upperArtPool = (bx + bz) % 2 === 0 ? HISTORICAL_ARTIFACTS : STREET_LETTERS;
    const upperTpl = upperArtPool[hashCoords(seed, bx, bz, 505) % upperArtPool.length];
    const [uwax, uwaz] = localToWorldXZ(0, 13.4, cx, cz, rotSteps);
    const upperBuilt = buildArtifactProp(
      upperTpl,
      `${key}_penthouse`,
      key,
      `${hotelName} · Penthouse`,
      new THREE.Vector3(uwax, F4, uwaz),
      upperTpl.propType !== 'letter',
      false,
      lightAnchors,
      key
    );
    upperBuilt.group.position.set(0, F4, 13.4);
    localInteriorGroup.add(upperBuilt.group);
    artifacts.push(upperBuilt.artifact);

    // Hotel Atrium Interior Lighting Anchors (only active while inside this hotel!)
    pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, MID + 2.0, -5.0, 0xffbe6b, 20, 26, 1.5, 0.4, false, key);
    pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, F2 + 2.8, 1.5, 0xffbe6b, 24, 30, 1.4, 1.2, false, key);
    pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, F3 + 3.0, 1.5, 0xffc87a, 24, 30, 1.4, 2.1, false, key);
    pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, F4 + 3.2, 1.5, 0xffcf88, 22, 28, 1.4, 3.0, false, key);

    for (let i = 1; i < floors.length; i++) {
      const fl = floors[i];
      const w = fl.maxX - fl.minX;
      const d = fl.maxZ - fl.minZ;
      const fx = (fl.minX + fl.maxX) * 0.5;
      const fz = (fl.minZ + fl.maxZ) * 0.5;
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, fx, fl.y - 0.19, fz, w, 0.36, d);
    }
    pushStaticBoxCaster(
      interiorCasters,
      cx,
      cz,
      rotSteps,
      0,
      (F1 + MID) * 0.5 - 0.2,
      -7.1,
      8.3,
      MID - F1 - 0.2,
      4.9
    );
    // Atrium Columns + Protruding Gilded Brass Collars
    for (const colX of [-6.2, 6.2]) {
      for (const colZ of [-7.4, 1.0, 11.2]) {
        pushStaticPrismCaster(
          interiorCasters,
          hotelAtriumColOccluder,
          cx,
          cz,
          rotSteps,
          colX,
          CEIL * 0.5,
          colZ
        );
        for (const ringY of [0.38, F2, F3, F4, CEIL - 0.35]) {
          pushStaticPrismCaster(
            interiorCasters,
            hotelColCollarOccluder,
            cx,
            cz,
            rotSteps,
            colX,
            ringY,
            colZ
          );
        }
      }
    }
    // Molded Grand Arched Mirror Frame, Twin Urns, Skylight Coffer Beams & Ornate Chandeliers
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, MID + 2.55, -12.1, 3.8, 4.6, 0.16);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -1.78, MID + 2.55, -12.04, 0.26, 4.6, 0.22);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 1.78, MID + 2.55, -12.04, 0.26, 4.6, 0.22);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, MID + 4.72, -12.04, 3.84, 0.26, 0.24);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, MID + 0.38, -12.04, 3.84, 0.26, 0.24);
    for (const ux of [-3.4, 3.4]) {
      pushStaticPrismCaster(interiorCasters, urnOccluder, cx, cz, rotSteps, ux, MID + 0.39, -9.0);
    }
    // Coffered ceiling perimeter soffit slabs around skylight
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -8.8, CEIL + 0.15, 1.7, 6.0, 0.35, 28.0);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 8.8, CEIL + 0.15, 1.7, 6.0, 0.35, 28.0);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, CEIL + 0.15, -9.6, 12.0, 0.35, 5.2);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, CEIL + 0.15, 13.0, 12.0, 0.35, 5.2);
    for (let mx = -4; mx <= 4; mx += 4) {
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, mx, CEIL + 0.18, 1.7, 0.24, 0.2, 17.8);
    }
    for (let mz = -5; mz <= 8; mz += 4.3) {
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, CEIL + 0.18, mz, 11.8, 0.2, 0.24);
    }
    // Upper-Floor Lounge Furniture & Penthouse Pedestal
    pushArmchairCasters(interiorCasters, cx, cz, rotSteps, -9.5, F2, 13.0, 0.6);
    pushArmchairCasters(interiorCasters, cx, cz, rotSteps, 9.2, F3, -5.0, -2.2);
    pushLuggageCasters(interiorCasters, cx, cz, rotSteps, -8.8, F4, 12.6, 0.4);
    if (upperTpl.propType !== 'letter') {
      pushStaticPrismCaster(interiorCasters, pedestalOccluder, cx, cz, rotSteps, 0, F4 + 0.43, 13.4);
    }

    return {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      floors,
      stairs,
      isVisible: false,
      doorOpenAmount: 0,
      interiorOccluders: [],
    };
  }

  function buildHotelEntranceDoors(localRotGroup: THREE.Group): {
    leftDoorPivot: THREE.Group;
    rightDoorPivot: THREE.Group;
  } {
    const sill = new THREE.Mesh(hotelEntSillGeo, mats.agedBrass);
    sill.position.set(0, 0.19, 17.3);
    localRotGroup.add(sill);

    // Ornate Art Deco Transom Window sealing the arch above the swinging doors (y = 3.50..5.38)
    const transomFrame = new THREE.Mesh(hotelEntTransomFrameGeo, mats.agedBrass);
    transomFrame.position.set(0, 4.44, 17.3);
    const transomGlass = new THREE.Mesh(hotelEntTransomGlassGeo, mats.hotelDoorFrostedGlass);
    transomGlass.position.set(0, 4.44, 17.3);
    const transomH = new THREE.Mesh(hotelEntTransomBarHGeo, mats.agedBrass);
    transomH.position.set(0, 4.44, 17.3);
    localRotGroup.add(transomFrame, transomGlass, transomH);

    for (const bx of [-1.92, -0.96, 0, 0.96, 1.92]) {
      const barV = new THREE.Mesh(hotelEntTransomBarVGeo, mats.agedBrass);
      barV.position.set(bx, 4.44, 17.3);
      localRotGroup.add(barV);
    }

    const buildLeaf = (dir: 1 | -1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(-dir * 2.88, 0, 17.3);

      const leafCenter = dir * 1.45;

      const brassEdge = new THREE.Mesh(hotelEntLeafBrassEdgeGeo, mats.agedBrass);
      brassEdge.position.set(leafCenter, 1.86, 0);
      brassEdge.castShadow = !isSoftwareGl;

      const mahogFrame = new THREE.Mesh(hotelEntLeafMahogFrameGeo, mats.mahoganyWood);
      mahogFrame.position.set(leafCenter, 1.86, 0);

      const frostedGlass = new THREE.Mesh(hotelEntLeafGlassGeo, mats.hotelDoorFrostedGlass);
      frostedGlass.position.set(leafCenter, 2.18, 0);

      const kickPlate = new THREE.Mesh(hotelEntLeafKickPlateGeo, mats.agedBrass);
      kickPlate.position.set(leafCenter, 0.59, 0);

      const midRail = new THREE.Mesh(hotelEntLeafRailGeo, mats.agedBrass);
      midRail.position.set(leafCenter, 1.0, 0);

      const grilleV = new THREE.Mesh(hotelEntGrilleVGeo, mats.agedBrass);
      grilleV.position.set(leafCenter, 2.18, 0);

      const grilleH1 = new THREE.Mesh(hotelEntGrilleHGeo, mats.agedBrass);
      grilleH1.position.set(leafCenter, 1.66, 0);
      const grilleH2 = new THREE.Mesh(hotelEntGrilleHGeo, mats.agedBrass);
      grilleH2.position.set(leafCenter, 2.7, 0);

      const diagA = new THREE.Mesh(hotelEntGrilleDiagGeo, mats.agedBrass);
      diagA.position.set(leafCenter, 2.18, 0);
      diagA.rotation.z = Math.PI / 4;

      const diagB = new THREE.Mesh(hotelEntGrilleDiagGeo, mats.agedBrass);
      diagB.position.set(leafCenter, 2.18, 0);
      diagB.rotation.z = -Math.PI / 4;

      // Vertical brushed-brass pull handles on both street & lobby faces
      const handleX = dir * 2.46;
      const handlePlate = new THREE.Mesh(hotelEntHandlePlateGeo, mats.agedBrass);
      handlePlate.position.set(handleX, 1.56, 0);
      const bracketTop = new THREE.Mesh(hotelEntHandleBracketGeo, mats.agedBrass);
      bracketTop.position.set(handleX, 2.16, 0);
      const bracketBot = new THREE.Mesh(hotelEntHandleBracketGeo, mats.agedBrass);
      bracketBot.position.set(handleX, 0.96, 0);
      const handleFront = new THREE.Mesh(hotelEntHandleBarGeo, mats.agedBrass);
      handleFront.position.set(handleX, 1.56, 0.18);
      const handleBack = new THREE.Mesh(hotelEntHandleBarGeo, mats.agedBrass);
      handleBack.position.set(handleX, 1.56, -0.18);

      pivot.add(
        brassEdge,
        mahogFrame,
        frostedGlass,
        kickPlate,
        midRail,
        grilleV,
        grilleH1,
        grilleH2,
        diagA,
        diagB,
        handlePlate,
        bracketTop,
        bracketBot,
        handleFront,
        handleBack
      );

      if (dir === 1) {
        // Center overlapping brass astragal strip sealing the meeting seam when closed
        const astragal = new THREE.Mesh(hotelEntAstragalGeo, mats.agedBrass);
        astragal.position.set(2.9, 1.86, 0);
        pivot.add(astragal);
      }

      localRotGroup.add(pivot);
      return pivot;
    };

    return {
      leftDoorPivot: buildLeaf(1),
      rightDoorPivot: buildLeaf(-1),
    };
  }

  function buildHotelBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSouthSubwayEntry = false
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const hotelInteriorGroup = new THREE.Group();
    hotelInteriorGroup.visible = false;
    blockGroup.add(hotelInteriorGroup);

    const hotelName = generateHotelName(rng);
    const colliders: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };

    const rotSteps = bx === 0 && bz === -1 ? 0 : Math.floor(rng() * 4);
    const localRotGroup = new THREE.Group();
    localRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    surfaceGroup.add(localRotGroup);

    const localInteriorRotGroup = new THREE.Group();
    localInteriorRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    hotelInteriorGroup.add(localInteriorRotGroup);

    if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    const facadeMat =
      rng() > 0.5 ? mats.limestone : rng() > 0.35 ? mats.terracotta : mats.darkBrick;

    const groundH = 7.6;

    const lobbyFloor = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(24, 0.06, 29.8), 24, 0.06, 29.8, 24),
      mats.lobbyMarble
    );
    lobbyFloor.position.set(0, 0.18, 2.7);
    lobbyFloor.receiveShadow = true;
    localRotGroup.add(lobbyFloor);

    const hotelExtGroup = new THREE.Group();
    const hotelExtTmpGeos: THREE.BufferGeometry[] = [];
    const addExtBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 20);
      hotelExtTmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(px, py, pz);
      hotelExtGroup.add(mesh);
    };

    addExtBox(7.2, groundH, 36, -15.4, groundH / 2, 0, facadeMat);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -15.4, 0, 3.6, 18, 26));

    addExtBox(7.2, groundH, 36, 15.4, groundH / 2, 0, facadeMat);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 15.4, 0, 3.6, 18, 26));

    addExtBox(24, groundH, 5.8, 0, groundH / 2, -15.1, facadeMat);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, -15.1, 12, 2.9, 26));

    addExtBox(8.8, groundH, 1.4, -7.6, groundH / 2, 17.3, facadeMat);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -7.6, 17.3, 4.4, 0.75, 26));

    addExtBox(8.8, groundH, 1.4, 7.6, groundH / 2, 17.3, facadeMat);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 7.6, 17.3, 4.4, 0.75, 26));

    // Upper facade seal across front atrium wall above Floor 1 lintel (for Floors 2-4)
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, 16.0, 12.0, 0.85, 26, 5.0));

    addExtBox(6.6, 2.2, 1.5, 0, 6.4, 17.3, facadeMat);

    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: 0,
      z: 0,
      yBase: 0.14,
      h: groundH - 0.14,
      w: 38,
      d: 36,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: true,
      includeQuoins: true,
      includeCornice: true,
      solidCornice: false,
      includeRoof: false,
    });

    const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.4, 1.7), mats.agedBrass);
    jambL.position.set(-3.1, 2.7, 17.3);
    const jambR = jambL.clone();
    jambR.position.x = 3.1;
    localRotGroup.add(jambL, jambR);

    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 0.55, 4.8),
      mats.verdigrisCopper
    );
    canopy.position.set(0, 5.25, 20.1);
    canopy.rotation.x = 0.04;
    canopy.castShadow = !isSoftwareGl;
    localRotGroup.add(canopy);

    const marqueeMat = mats.createMarqueeMaterial(hotelName);
    const marqueeBoard = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.55, 0.4), marqueeMat);
    marqueeBoard.position.set(0, 6.1, 22.3);
    localRotGroup.add(marqueeBoard);

    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      0,
      5.8,
      12,
      0xffb45c,
      22,
      24,
      1.5,
      rng() * Math.PI * 2,
      false,
      key
    );

    // Concierge desk positioned along the West lobby arcade so the central aisle opens onto the Grand Stairs
    const deskBase = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.15, 6.6), mats.mahoganyWood);
    deskBase.position.set(-8.8, 0.72, 6.2);
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.14, 6.9), mats.agedBrass);
    deskTop.position.set(-8.8, 1.34, 6.2);
    localRotGroup.add(deskBase, deskTop);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -8.8, 6.2, 0.8, 3.45, 1.5));

    const lobbyLuggage = buildLuggageStack(mats);
    lobbyLuggage.position.set(4.8, 0.21, 14.6);
    lobbyLuggage.rotation.y = -0.45;
    localRotGroup.add(lobbyLuggage);

    const lobbyRubbleInfos: Array<{
      x: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      ry: number;
    }> = [];
    for (let r = 0; r < 2; r++) {
      const sx = 0.55 + rng() * 0.5;
      const sy = 0.3 + rng() * 0.25;
      const sz = 0.55 + rng() * 0.45;
      const rx = 8.6 + rng() * 2.0;
      const rz = 12.0 + rng() * 2.5;
      const rotX = rng();
      const ry = rng();
      const rotZ = rng();
      const rub = new THREE.Mesh(rubbleBlockGeo, mats.rubbleStone);
      rub.scale.set(sx, sy, sz);
      rub.position.set(rx, 0.3, rz);
      rub.rotation.set(rotX, ry, rotZ);
      localRotGroup.add(rub);
      lobbyRubbleInfos.push({ x: rx, z: rz, sx, sy, sz, ry });
    }

    const tier1H = 18 + Math.floor(rng() * 9);
    // Hollow 4-wall exterior shell for tier1 so the 4-story Grand Atrium inside is completely open!
    addExtBox(6.2, tier1H + 0.8, 34, -14.9, groundH + tier1H / 2, 0, facadeMat);
    addExtBox(6.2, tier1H + 0.8, 34, 14.9, groundH + tier1H / 2, 0, facadeMat);
    addExtBox(23.6, tier1H + 0.8, 4.8, 0, groundH + tier1H / 2, -14.6, facadeMat);
    addExtBox(23.6, tier1H + 0.8, 1.4, 0, groundH + tier1H / 2, 16.3, facadeMat);
    addExtBox(36, 1.0, 34, 0, groundH + tier1H + 0.1, 0, facadeMat);

    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: 0,
      z: 0,
      yBase: groundH + 0.18,
      h: tier1H + 0.22,
      w: 36,
      d: 34,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: false,
      includeQuoins: false,
      includeCornice: true,
      solidCornice: true,
      includeRoof: true,
    });
    addWindowsGrid(windowBatch, 36, tier1H, 34, groundH + 0.4, rng, false, 0, 0);

    const tier2H = 14 + Math.floor(rng() * 8);
    addExtBox(26, tier2H, 24, 0, groundH + tier1H + tier2H / 2 + 0.4, -2, facadeMat);
    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: 0,
      z: -2,
      yBase: groundH + tier1H + 0.4,
      h: tier2H,
      w: 26,
      d: 24,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: false,
      includeQuoins: false,
      includeCornice: true,
      solidCornice: true,
      includeRoof: true,
    });
    addWindowsGrid(
      windowBatch,
      26,
      tier2H,
      24,
      groundH + tier1H + 0.4,
      rng,
      false,
      0,
      -2
    );

    const crownH = 8 + Math.floor(rng() * 5);
    const crownX = rng() > 0.5 ? -1.5 : 1.5;
    addExtBox(15, crownH, 15, crownX, groundH + tier1H + tier2H + crownH / 2 + 0.4, -2, facadeMat);
    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: crownX,
      z: -2,
      yBase: groundH + tier1H + tier2H + 0.4,
      h: crownH,
      w: 15,
      d: 15,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: false,
      includeQuoins: true,
      includeCornice: true,
      solidCornice: true,
      includeRoof: true,
    });

    const hotelExtParts = bakeGroupToParts(hotelExtGroup, (g) => g);
    for (let i = 0; i < hotelExtTmpGeos.length; i++) {
      hotelExtTmpGeos[i].dispose();
    }
    for (let i = 0; i < hotelExtParts.length; i++) {
      const part = hotelExtParts[i];
      const extMesh = new THREE.Mesh(part.geo, part.mat);
      extMesh.castShadow = !isSoftwareGl;
      extMesh.receiveShadow = true;
      localRotGroup.add(extMesh);
    }

    const spireBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.8, 3.2, 4.5, 8),
      mats.verdigrisCopper
    );
    spireBase.position.set(crownX, groundH + tier1H + tier2H + crownH + 3.0, -2);
    const mastPole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.44, 7.5, 8),
      mats.agedBrass
    );
    mastPole.position.set(crownX, groundH + tier1H + tier2H + crownH + 8.4, -2);
    localRotGroup.add(spireBase, mastPole);

    const skyObstacles: CollisionBox[] = [
      localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 19.2, 18.2, groundH + tier1H + 0.8),
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        0,
        -2,
        13.6,
        12.6,
        groundH + tier1H + tier2H + 0.8
      ),
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        crownX,
        -2,
        8.0,
        8.0,
        groundH + tier1H + tier2H + crownH + 12.8
      ),
    ];

    addWindowsGrid(windowBatch, 38, groundH, 36, 0, rng, true);
    flushWindowBatch(localRotGroup, windowBatch);

    const lamp1X = -13.5;
    const lamp1 = buildStreetlamp(mats);
    lamp1.position.set(lamp1X, 0.14, 27.2);
    localRotGroup.add(lamp1);
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      lamp1X,
      5.64,
      27.2,
      0xffb866,
      16 + rng() * 10,
      24,
      1.8,
      rng() * Math.PI * 2,
      false
    );

    const lamp2 = buildStreetlamp(mats);
    lamp2.position.set(14.5, 0.14, 27.2);
    lamp2.rotation.z = 0.08;
    localRotGroup.add(lamp2);

    let parkedCarInfo: { x: number; z: number; rotY: number } | null = null;
    if (rng() > 0.3) {
      const car = buildVintageCar(mats, rng() > 0.4, Math.abs(bx + bz));
      car.position.set(-8.5 + rng() * 5, 0, 31.2);
      car.rotation.y = Math.PI / 2 + (rng() - 0.5) * 0.25;
      localRotGroup.add(car);
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, car.position.x, car.position.z, 2.2, 1.2, 1.8)
      );
      parkedCarInfo = { x: car.position.x, z: car.position.z, rotY: car.rotation.y };
    }

    const signMat = mats.createEvacuationWallSignMaterial(
      `SEC-${Math.abs(bx) + 1}${String.fromCharCode(65 + (Math.abs(bz) % 6))}`
    );
    const wallSign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), signMat);
    wallSign.position.set(-7.6, 2.5, 18.08);
    localRotGroup.add(wallSign);

    const artIndex = hashCoords(seed, bx, bz, 77) % HISTORICAL_ARTIFACTS.length;
    const template = HISTORICAL_ARTIFACTS[artIndex];
    const onDesk = rng() > 0.4;
    const localArtPos = onDesk
      ? new THREE.Vector3(-8.8, 1.41, 6.2)
      : new THREE.Vector3(2.8, 0.18, 11.2);

    const [wax, waz] = localToWorldXZ(localArtPos.x, localArtPos.z, cx, cz, rotSteps);
    const worldArtPos = new THREE.Vector3(wax, localArtPos.y, waz);

    const builtArt = buildArtifactProp(
      template,
      `${key}_art0`,
      key,
      hotelName,
      worldArtPos,
      !onDesk,
      false,
      lightAnchors
    );
    builtArt.group.position.copy(localArtPos);
    localRotGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);

    const doors = buildHotelEntranceDoors(localRotGroup);
    const doorCollider = localBoxToWorldAABB(cx, cz, rotSteps, 0, 17.3, 3.05, 0.38, 5.0, 0.0);
    colliders.push(doorCollider);

    const interiorCasters: StaticShadowCaster[] = [];
    const hotelInterior = buildHotelInterior(
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      hotelName,
      key,
      localInteriorRotGroup,
      rng,
      colliders,
      artifacts,
      lightAnchors,
      interiorCasters
    );
    hotelInterior.leftDoorPivot = doors.leftDoorPivot;
    hotelInterior.rightDoorPivot = doors.rightDoorPivot;
    hotelInterior.doorCollider = doorCollider;

    // Lobby interior furniture, 2-part desk, luggage, rubble, artifact pedestal & entrance jamb framing
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -8.8, 0.72, 6.2, 1.3, 1.15, 6.6);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -8.8, 1.34, 6.2, 1.55, 0.14, 6.9);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -7.6, groundH / 2, 17.3, 8.8, groundH, 1.4);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 7.6, groundH / 2, 17.3, 8.8, groundH, 1.4);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 4.44, 17.3, 6.05, 1.88, 0.34);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 6.4, 17.3, 6.6, 2.2, 1.5);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 0.19, 17.3, 6.1, 0.1, 1.55);
    pushLuggageCasters(interiorCasters, cx, cz, rotSteps, 4.8, 0.21, 14.6, -0.45);
    for (let r = 0; r < lobbyRubbleInfos.length; r++) {
      const rb = lobbyRubbleInfos[r];
      pushStaticPrismCaster(
        interiorCasters,
        rubbleOccluder,
        cx,
        cz,
        rotSteps,
        rb.x,
        0.34,
        rb.z,
        rb.sx,
        rb.sy,
        rb.sz,
        rb.ry
      );
    }
    if (!onDesk) {
      pushStaticPrismCaster(interiorCasters, pedestalOccluder, cx, cz, rotSteps, 2.8, 0.18 + 0.43, 11.2);
    }
    const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
    hotelInterior.interiorOccluders = interiorOccs;

    // Pre-bake shadow-casting hotel interior light sources (skylight/atrium, foyer chandelier, Imperial landing)
    const bakeInteriorLight = (
      suffix: string,
      lx: number,
      ly: number,
      lz: number,
      dlx: number,
      dly: number,
      dlz: number,
      innerAng: number,
      outerAng: number,
      range: number,
      color: number,
      intensity: number,
      includeDynamicDoors = false
    ): ConeLightData => {
      const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
      const cone: ConeLightData = {
        id: `${key}_${suffix}`,
        origin: new THREE.Vector3(wx, ly, wz),
        direction: localDirToWorld(dlx, dly, dlz, rotSteps),
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color,
        intensity,
        isUnderground: false,
        includeDynamicDoors,
      };
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        interiorOccs,
        cone,
        range + 8,
        -1,
        -1,
        0.025
      );
      return cone;
    };

    hotelInterior.interiorLights = [
      bakeInteriorLight(
        'int_atrium',
        0,
        21.4,
        2.2,
        0,
        -0.996,
        -0.087,
        0.52,
        1.18,
        34,
        0xffcf88,
        2.1
      ),
      bakeInteriorLight(
        'int_foyer',
        0,
        4.93,
        8.2,
        0,
        -0.97,
        0.24,
        0.58,
        1.24,
        20,
        0xffbe6b,
        1.1,
        true
      ),
      bakeInteriorLight(
        'int_stair',
        0,
        4.93,
        -5.2,
        0,
        -0.92,
        -0.39,
        0.55,
        1.22,
        19,
        0xffbe6b,
        0.85
      ),
    ];

    const interiorShadow = finalizeBlockShadowMesh(interiorCasters, 44);
    interiorShadow.mesh.visible = false;

    const staticCasters: StaticShadowCaster[] = [];

    const hotelCrowd = [
      { x: 5.4, z: 21.8, y: 0.18, rotY: 0.45 + rng() * 0.6, withLetter: true },
      {
        x: hasSouthSubwayEntry && rotSteps === 2 ? -20.5 : -9.8,
        z: hasSouthSubwayEntry && rotSteps === 2 ? 19.6 : 22.4,
        y: 0.18,
        rotY: -1.1 + rng() * 0.5,
        withLetter: false,
      },
      { x: 2.2, z: 31.8, y: 0.0, rotY: 2.2 + rng() * 0.5, withLetter: rng() > 0.35 },
      { x: -21.8, z: 11.5, y: 0.18, rotY: 1.4 + rng() * 0.6, withLetter: rng() > 0.45 },
    ];
    placeStreetCrowdAndLetters(
      localRotGroup,
      hotelCrowd,
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      key,
      hotelName,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    // Ground-floor wings, piers, entrance jambs & transom (doorway gap left open for dynamic door shadow volumes)
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -15.4, groundH / 2, 0, 7.2, groundH, 36);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 15.4, groundH / 2, 0, 7.2, groundH, 36);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH / 2, -15.1, 24, groundH, 5.8);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -7.6, groundH / 2, 17.3, 8.8, groundH, 1.4);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 7.6, groundH / 2, 17.3, 8.8, groundH, 1.4);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 4.44, 17.3, 6.05, 1.88, 0.34);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 0.19, 17.3, 6.1, 0.1, 1.55);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 6.4, 17.3, 6.6, 2.2, 1.5);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 5.25, 20.1, 11.6, 0.55, 4.8, 0.04);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 6.1, 22.3, 9.6, 1.55, 0.4);
    // Tier 1 shell & roof
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -14.9, groundH + tier1H / 2, 0, 6.2, tier1H + 0.8, 34);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 14.9, groundH + tier1H / 2, 0, 6.2, tier1H + 0.8, 34);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + tier1H / 2, -14.6, 23.6, tier1H + 0.8, 4.8);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + tier1H / 2, 16.3, 23.6, tier1H + 0.8, 1.4);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + tier1H + 0.1, 0, 36, 1.0, 34);
    // Tier 2, Crown & Spire
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + tier1H + tier2H / 2 + 0.4, -2, 26, tier2H, 24);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, crownX, groundH + tier1H + tier2H + crownH / 2 + 0.4, -2, 15, crownH, 15);
    pushStaticPrismCaster(staticCasters, hotelSpireOccluder, cx, cz, rotSteps, crownX, groundH + tier1H + tier2H + crownH + 3.0, -2);
    // Streetlamps
    pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lamp1X, 2.94, 27.2);
    pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, 14.5, 2.94, 27.2);
    if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }

    let carCasterStart = -1;
    let carCasterEnd = -1;
    if (parkedCarInfo) {
      carCasterStart = staticCasters.length;
      pushVintageCarCasters(
        staticCasters,
        cx,
        cz,
        rotSteps,
        parkedCarInfo.x,
        parkedCarInfo.z,
        parkedCarInfo.rotY
      );
      carCasterEnd = staticCasters.length - 1;
    }

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    // Pre-bake parked car headlight perspective shadow volume ONCE at block load
    const carHeadlights: StaticCarHeadlightRig[] = [];
    if (parkedCarInfo) {
      const pitchDown = 0.055;
      const totalYaw = rotSteps * (Math.PI / 2) + parkedCarInfo.rotY;
      const horiz = Math.cos(pitchDown);
      const dirVec = new THREE.Vector3(
        Math.sin(totalYaw) * horiz,
        -Math.sin(pitchDown),
        Math.cos(totalYaw) * horiz
      ).normalize();
      const localHeadX = parkedCarInfo.x + Math.sin(parkedCarInfo.rotY) * 2.18;
      const localHeadZ = parkedCarInfo.z + Math.cos(parkedCarInfo.rotY) * 2.18;
      const [worldOx, worldOz] = localToWorldXZ(localHeadX, localHeadZ, cx, cz, rotSteps);
      const originVec = new THREE.Vector3(worldOx, 0.87, worldOz);

      const outerAng = 0.29;
      const innerAng = 0.13;
      const range = 28;
      const coneData: ConeLightData = {
        id: `${key}_car_hl`,
        origin: originVec,
        direction: dirVec,
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color: 0xffe4ad,
        intensity: 2.8,
        isUnderground: false,
      };
      coneData.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        surfaceOccluders,
        coneData,
        range + 10,
        carCasterStart,
        carCasterEnd
      );
      const boundsCenter = originVec.clone().addScaledVector(dirVec, range * 0.5);
      carHeadlights.push({
        light: coneData,
        boundsCenter,
        boundsRadius: range * 0.58,
      });
    }

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, -1, cz - 38),
      new THREE.Vector3(cx + 38, 78, cz + 38)
    );

    return {
      key,
      bx,
      bz,
      kind: 'hotel',
      name: hotelName,
      group: blockGroup,
      surfaceGroup,
      hotelInteriorGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      hotelInterior,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      hotelInteriorShadowMesh: interiorShadow.mesh,
      surfaceOccluders,
      carHeadlights,
      lightAnchors,
    };
  }

  function addGroundWithSubwayCutout(
    targetGroup: THREE.Group,
    hMinX: number,
    hMaxX: number,
    hMinZ: number,
    hMaxZ: number
  ): void {
    const addPlaneStrip = (
      x0: number,
      x1: number,
      z0: number,
      z1: number,
      y: number,
      totalSpan: number,
      mat: THREE.Material
    ) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (w / totalSpan), uv.getY(i) * (d / totalSpan));
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      mesh.receiveShadow = true;
      targetGroup.add(mesh);
    };

    const addSidewalkStrip = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      const geo = applyBoxWorldUVs(
        new THREE.BoxGeometry(w, 0.14, d),
        w,
        0.14,
        d,
        BLOCK_SIZE
      );
      const mesh = new THREE.Mesh(geo, mats.sidewalk);
      mesh.position.set((x0 + x1) / 2, 0.07, (z0 + z1) / 2);
      mesh.receiveShadow = true;
      targetGroup.add(mesh);
    };

    const sHalf = GRID_STEP / 2;
    addPlaneStrip(-sHalf, hMinX, -sHalf, sHalf, 0, GRID_STEP, mats.asphalt);
    addPlaneStrip(hMaxX, sHalf, -sHalf, sHalf, 0, GRID_STEP, mats.asphalt);
    addPlaneStrip(hMinX, hMaxX, -sHalf, hMinZ, 0, GRID_STEP, mats.asphalt);
    addPlaneStrip(hMinX, hMaxX, hMaxZ, sHalf, 0, GRID_STEP, mats.asphalt);

    const bHalf = BLOCK_SIZE / 2;
    addSidewalkStrip(-bHalf, hMinX, -bHalf, bHalf);
    addSidewalkStrip(hMaxX, bHalf, -bHalf, bHalf);
    addSidewalkStrip(hMinX, hMaxX, -bHalf, hMinZ);
    addSidewalkStrip(hMinX, hMaxX, hMaxZ, bHalf);
  }

  function buildSubwayStation(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rotSteps: number,
    surfaceRotGroup: THREE.Group,
    undergroundRotGroup: THREE.Group,
    rng: () => number,
    key: string,
    colliders: CollisionBox[],
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    undergroundOccluders: StaticOccluderRecord[]
  ): SubwayStationZone {
    const stationName =
      bx === 0 && bz === 0
        ? '42nd St · Herald Sq'
        : SUBWAY_STATIONS[hashCoords(seed, bx, bz, 303) % SUBWAY_STATIONS.length];

    const stairMinX = 12.2;
    const stairMaxX = 16.6;
    const stairCenterX = (stairMinX + stairMaxX) / 2; // 14.4
    const stairW = stairMaxX - stairMinX; // 4.4
    const stairTopZ = -21.0;
    const stairBotZ = -10.0;
    const stairRun = stairBotZ - stairTopZ; // 11.0

    // 1. Surface Art Deco Wrought-Iron Kiosk & Railings (inside surfaceRotGroup)
    const railSideGeo = new THREE.BoxGeometry(0.18, 1.15, 10.72);
    const railBackGeo = new THREE.BoxGeometry(4.78, 1.15, 0.18);
    const railTopSideGeo = new THREE.BoxGeometry(0.24, 0.12, 10.7);
    const railTopBackGeo = new THREE.BoxGeometry(4.84, 0.12, 0.24);

    const railL = new THREE.Mesh(railSideGeo, mats.rustedIron);
    railL.position.set(stairMinX - 0.1, 0.715, -15.33);
    const railR = new THREE.Mesh(railSideGeo, mats.rustedIron);
    railR.position.set(stairMaxX + 0.1, 0.715, -15.33);
    const railBack = new THREE.Mesh(railBackGeo, mats.rustedIron);
    railBack.position.set(stairCenterX, 0.715, -9.88);

    const topL = new THREE.Mesh(railTopSideGeo, mats.agedBrass);
    topL.position.set(stairMinX - 0.1, 1.35, -15.34);
    const topR = new THREE.Mesh(railTopSideGeo, mats.agedBrass);
    topR.position.set(stairMaxX + 0.1, 1.35, -15.34);
    const topBack = new THREE.Mesh(railTopBackGeo, mats.agedBrass);
    topBack.position.set(stairCenterX, 1.35, -9.87);
    surfaceRotGroup.add(railL, railR, railBack, topL, topR, topBack);

    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, stairMinX - 0.12, -15.5, 0.28, 5.7, 2.0, -0.2),
      localBoxToWorldAABB(cx, cz, rotSteps, stairMaxX + 0.12, -15.5, 0.28, 5.7, 2.0, -0.2),
      localBoxToWorldAABB(cx, cz, rotSteps, stairCenterX, stairBotZ + 0.15, 2.5, 0.28, 2.0, -0.2)
    );

    const pillarGeo = new THREE.BoxGeometry(0.42, 3.65, 0.42);
    const pLeft = new THREE.Mesh(pillarGeo, mats.verdigrisCopper);
    pLeft.position.set(stairMinX - 0.15, 1.965, stairTopZ + 0.1);
    const pRight = new THREE.Mesh(pillarGeo, mats.verdigrisCopper);
    pRight.position.set(stairMaxX + 0.15, 1.965, stairTopZ + 0.1);

    const hood = new THREE.Mesh(
      new THREE.BoxGeometry(stairW + 1.1, 0.42, 3.0),
      mats.verdigrisCopper
    );
    hood.position.set(stairCenterX, 4.0, stairTopZ + 0.9);
    hood.castShadow = !isSoftwareGl;

    const signMat = mats.createSubwaySignMaterial(stationName);
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(stairW + 0.5, 1.0, 0.24), signMat);
    signBoard.position.set(stairCenterX, 3.29, stairTopZ - 0.48);

    const kioskGlobe = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
    kioskGlobe.position.set(stairCenterX, 3.54, stairTopZ + 0.9);
    surfaceRotGroup.add(pLeft, pRight, hood, signBoard, kioskGlobe);

    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      stairCenterX,
      3.3,
      stairTopZ + 0.9,
      0xffca7a,
      18,
      20,
      1.5,
      rng() * Math.PI * 2,
      false
    );

    // 2. Shared pre-baked Underground Station & Token Booth meshes (merged by material)
    for (let i = 0; i < bakedSubwayStationParts.length; i++) {
      const part = bakedSubwayStationParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.renderOrder = part.renderOrder;
      m.receiveShadow = part.receiveShadow;
      undergroundRotGroup.add(m);
    }

    // Coastal boundary station (bz === 0): seal the south N-S transfer stub cleanly so tunnels don't open into ocean
    if (bz === 0) {
      const sealWall = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(3.6, 3.1, 0.45), 3.6, 3.1, 0.45, 16, 4.9),
        mats.subwayTileWall
      );
      sealWall.position.set(-21.0, -4.45, 26.2);
      const sealSign = new THREE.Mesh(
        new THREE.PlaneGeometry(3.35, 0.68),
        mats.createSubwaySignMaterial('HARBOR LINE · TERMINUS')
      );
      sealSign.position.set(-21.0, -2.5, 25.915);
      sealSign.rotation.y = Math.PI;
      const sealGate = new THREE.Mesh(new THREE.BoxGeometry(3.55, 2.9, 0.14), mats.rustedIron);
      sealGate.position.set(-21.0, -4.55, 25.92);
      undergroundRotGroup.add(sealWall, sealSign, sealGate);

      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, -21.0, 26.2, 2.0, 0.45, -0.8, -7.5)
      );
    }

    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, stairMinX - 0.2, -15.5, 0.25, 5.6, -0.2, -6.8),
      localBoxToWorldAABB(cx, cz, rotSteps, stairMaxX + 0.2, -15.5, 0.25, 5.6, -0.2, -6.8),
      localBoxToWorldAABB(cx, cz, rotSteps, -23.5, -11.2, 0.7, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -3.5, -11.2, 15.7, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 20.5, -11.2, 3.9, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -24.2, -3.2, 0.35, 8.2, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 24.2, -3.2, 0.35, 8.2, -0.8, -7.5),
      // South platform back walls, end walls, transfer stub & under-street entry corridor
      localBoxToWorldAABB(cx, cz, rotSteps, -23.5, 26.2, 0.7, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -8.0, 26.2, 11.2, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 15.9, 26.2, 8.3, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -24.2, 20.1, 0.35, 6.2, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 24.2, 20.1, 0.35, 6.2, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -23.0, -23.1, 0.25, 11.9, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.0, -23.1, 0.25, 11.9, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -22.92, -0.175, 0.2, 3.05, -4.2, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.08, -0.175, 0.2, 3.05, -4.2, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -21.0, 2.84, 1.9, 0.2, -4.2, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, -23.0, 9.6, 0.25, 6.8, -6.4, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.0, 9.6, 0.25, 6.8, -6.4, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -22.92, 19.375, 0.2, 3.05, -4.2, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.08, 19.375, 0.2, 3.05, -4.2, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -21.0, 16.36, 1.9, 0.2, -4.2, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, -23.0, 30.6, 0.25, 4.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.0, 30.6, 0.25, 4.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 3.0, 30.6, 0.25, 4.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 7.8, 30.6, 0.25, 4.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 4.2, -5.4, 1.7, 1.15, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -5.8, -5.4, 1.6, 0.25, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 7.6, -5.4, 1.7, 0.25, -0.8, -7.5)
    );

    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      stairCenterX,
      -1.6,
      -15.5,
      0xffc978,
      12,
      14,
      1.6,
      rng() * Math.PI * 2,
      true
    );
    for (const tz of [-17.0, -29.0]) {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -21.0,
        -2.25,
        tz,
        0xffc978,
        14,
        16,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      -21.0,
      -5.6,
      0.0,
      0xffca7a,
      14,
      15,
      1.5,
      rng() * Math.PI * 2,
      true
    );
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      -21.0,
      -5.6,
      19.2,
      0xffca7a,
      14,
      15,
      1.5,
      rng() * Math.PI * 2,
      true
    );
    for (const uz of [5.8, 13.4]) {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -21.0,
        -8.05,
        uz,
        0xffc978,
        13,
        14,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }
    if (bz !== 0) {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -21.0,
        -2.25,
        30.6,
        0xffc978,
        14,
        16,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      5.4,
      -2.25,
      30.6,
      0xffc978,
      14,
      16,
      1.5,
      rng() * Math.PI * 2,
      true
    );
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      4.2,
      -3.9,
      -5.4,
      0xffcb78,
      12,
      14,
      1.6,
      rng() * Math.PI * 2,
      true
    );

    // Per-Station Instanced Mosaic Name Plaques (North & South back walls)
    const plaqueXs = [-15, -2, 6.5];
    const southPlaqueXs = [-15, -2, 13];
    const plaqueInst = new THREE.InstancedMesh(
      subPlaqueGeo,
      signMat,
      plaqueXs.length + southPlaqueXs.length
    );
    for (let i = 0; i < plaqueXs.length; i++) {
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.scale.set(1, 1, 1);
      _instDummy.position.set(plaqueXs[i], -2.75, -10.935);
      _instDummy.updateMatrix();
      plaqueInst.setMatrixAt(i, _instDummy.matrix);
    }
    for (let i = 0; i < southPlaqueXs.length; i++) {
      _instDummy.rotation.set(0, Math.PI, 0);
      _instDummy.scale.set(1, 1, 1);
      _instDummy.position.set(southPlaqueXs[i], -2.75, 25.935);
      _instDummy.updateMatrix();
      plaqueInst.setMatrixAt(plaqueXs.length + i, _instDummy.matrix);
    }
    _instDummy.rotation.set(0, 0, 0);
    plaqueInst.instanceMatrix.needsUpdate = true;
    plaqueInst.computeBoundingSphere();
    undergroundRotGroup.add(plaqueInst);

    // Directional track signs hanging above North & South platform edges
    const lineIdx = Math.round(cz / 140);
    const northTrackIsEast = Math.abs(lineIdx) % 2 === 0;
    const nDirMat = mats.createSubwaySignMaterial(
      northTrackIsEast ? 'NORTH PLAT · EASTBOUND ->' : 'NORTH PLAT · <- WESTBOUND'
    );
    const sDirMat = mats.createSubwaySignMaterial(
      northTrackIsEast ? 'SOUTH PLAT · <- WESTBOUND' : 'SOUTH PLAT · EASTBOUND ->'
    );
    const dirSignGeo = new THREE.PlaneGeometry(3.8, 0.64);
    const nDirSign = new THREE.Mesh(dirSignGeo, nDirMat);
    nDirSign.position.set(-4.0, -2.05, 3.85);
    const sDirSign = new THREE.Mesh(dirSignGeo, sDirMat);
    sDirSign.position.set(-4.0, -2.05, 14.95);
    sDirSign.rotation.y = Math.PI;
    undergroundRotGroup.add(nDirSign, sDirSign);

    const turnstileXs = SUB_TURNSTILE_XS;
    const colXs = SUB_COL_XS;
    for (let gIdx = 0; gIdx < colXs.length; gIdx++) {
      const colX = colXs[gIdx];
      for (const colZ of [-0.8, 2.4, 16.4, 20.6]) {
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, colX, colZ, 0.34, 0.34, -0.8, -7.5)
        );
      }
    }

    const benchXs = SUB_BENCH_XS;
    const platLightsX = SUB_PLAT_LIGHTS_X;
    for (let i = 0; i < platLightsX.length; i++) {
      for (const lz of [0.9, 18.2]) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          rotSteps,
          platLightsX[i],
          -1.85,
          lz,
          0xffcb82,
          22,
          22,
          1.45,
          rng() * Math.PI * 2,
          true
        );
      }
    }

    // Underground Platform Archival Artifact
    const artIndex = hashCoords(seed, bx, bz, 404) % HISTORICAL_ARTIFACTS.length;
    const template = HISTORICAL_ARTIFACTS[artIndex];
    const [wax, waz] = localToWorldXZ(-6.8, -0.5, cx, cz, rotSteps);
    const worldArtPos = new THREE.Vector3(wax, -6.0, waz);
    const builtArt = buildArtifactProp(
      template,
      `${key}_sub_art`,
      key,
      stationName,
      worldArtPos,
      true,
      true,
      lightAnchors
    );
    builtArt.group.position.set(-6.8, -6.0, -0.5);
    undergroundRotGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);

    const midColCount = SUB_MID_COL_COUNT;
    const tunnelSconceXs = SUB_TUNNEL_SCONCE_XS;
    const sides = [-1, 1];
    for (let sIdx = 0; sIdx < sides.length; sIdx++) {
      const side = sides[sIdx];
      for (let tIdx = 0; tIdx < tunnelSconceXs.length; tIdx++) {
        const lx = side * tunnelSconceXs[tIdx];
        for (const wz of [4.24, 14.56]) {
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            rotSteps,
            lx,
            -2.86,
            wz,
            0xffb866,
            10,
            20,
            1.45,
            rng() * Math.PI * 2,
            true,
            undefined,
            true
          );
        }
      }
    }

    const [trackWorldX, trackWorldZ] = localToWorldXZ(0, 9.4, cx, cz, rotSteps);
    const [stairEntX, stairEntZ] = localToWorldXZ(stairCenterX, stairTopZ, cx, cz, rotSteps);
    const [sStairEntX, sStairEntZ] = localToWorldXZ(18.6, 70 - 22.4, cx, cz, rotSteps);

    // Record underground shadow occluders (columns, benches, booth, tunnel walls) for train headlights
    const ugCasters: StaticShadowCaster[] = [];
    // North platform back walls, doorway lintel, stair walls & end walls
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -23.5, -3.5, -11.2, 1.4, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -21.0, -1.9, -11.2, 3.8, 2.0, 0.5);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -3.5, -3.5, -11.2, 31.4, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 20.5, -3.5, -11.2, 7.8, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, stairCenterX, -1.9, -11.2, 4.6, 2.0, 0.5);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, stairMinX - 0.16, -2.9, (stairTopZ + stairBotZ) / 2, 0.32, 6.4, stairRun + 0.6);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, stairMaxX + 0.16, -2.9, (stairTopZ + stairBotZ) / 2, 0.32, 6.4, stairRun + 0.6);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -24.2, -3.5, -3.2, 0.45, 5.2, 16.4);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 24.2, -3.5, -3.2, 0.45, 5.2, 16.4);
    // South platform back walls, portal lintels, end walls & corners
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -23.5, -3.5, 26.2, 1.4, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -21.0, -1.9, 26.2, 3.8, 2.0, 0.5);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -8.0, -3.5, 26.2, 22.4, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 5.4, -1.9, 26.2, 4.6, 2.0, 0.5);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 15.9, -3.5, 26.2, 16.6, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -24.2, -3.5, 20.55, 0.45, 5.2, 11.7);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 24.2, -3.5, 20.55, 0.45, 5.2, 11.7);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -24.2, -4.1, 14.35, 0.45, 6.4, 1.3);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 24.2, -4.1, 14.35, 0.45, 6.4, 1.3);
    // Hollow token booth walls, ticket machine, desk & cash register, roof, turnstile pedestals & barrier fences
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 4.2, -5.43, -6.33, 3.1, 1.14, 0.14);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 4.2, -5.43, -4.47, 3.1, 1.14, 0.14);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 2.72, -5.43, -5.4, 0.14, 1.14, 1.72);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 5.68, -5.43, -5.4, 0.14, 1.14, 1.72);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 3.46, -5.12, -5.5, 0.58, 1.66, 0.48);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 4.92, -5.36, -5.85, 1.22, 1.22, 0.56);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 5.04, -4.52, -5.84, 0.44, 0.48, 0.36);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 4.2, -3.35, -5.4, 3.4, 0.55, 2.3);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -5.8, -5.42, -5.4, 3.2, 1.15, 0.16);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 7.6, -5.42, -5.4, 3.4, 1.15, 0.16);
    for (let i = 0; i < turnstileXs.length; i++) {
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, turnstileXs[i], -5.42, -5.4, 0.36, 1.12, 0.66);
    }
    pushStaticPrismCaster(ugCasters, pedestalOccluder, cx, cz, rotSteps, -6.8, -6.0 + 0.43, -0.5);
    // Cast-iron platform columns (North & South platforms)
    for (let gIdx = 0; gIdx < colXs.length; gIdx++) {
      const colX = colXs[gIdx];
      for (const colZ of [-0.8, 2.4, 16.4, 20.6]) {
        pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, colX, -3.55, colZ, 0.42, 4.6, 0.42);
      }
    }
    // Mahogany benches (North & South platforms)
    for (let bIdx = 0; bIdx < benchXs.length; bIdx++) {
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, benchXs[bIdx], -5.45, 0.2, 3.4, 0.72, 1.0);
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, benchXs[bIdx], -5.45, 20.2, 3.4, 0.72, 1.0);
    }
    // Platform retaining aprons & center track-divider iron columns
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 0, -6.745, 4.725, 48.0, 1.01, 0.35);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 0, -6.745, 14.075, 48.0, 1.01, 0.35);
    for (let i = 0; i < midColCount; i++) {
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -67.5 + i * 5.0, -4.175, 9.4, 0.34, 6.15, 0.34);
    }
    const sconceOccCount = ugCasters.length;
    for (const side of [-1, 1]) {
      const tx = side * 47;
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, tx, -4.1, 3.85, 46, 6.5, 0.45);
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, tx, -4.1, 14.95, 46, 6.5, 0.45);
    }
    const stationOccs: StaticOccluderRecord[] = [];
    for (let i = 0; i < ugCasters.length; i++) {
      const occRec = buildStaticOccluderRecord(ugCasters[i]);
      stationOccs.push(occRec);
      undergroundOccluders.push(occRec);
    }
    const sconceOccs = stationOccs.slice(0, sconceOccCount);

    const undergroundLights: ConeLightData[] = [];
    const makeUgCone = (
      suffix: string,
      lx: number,
      ly: number,
      lz: number,
      dlx: number,
      dly: number,
      dlz: number,
      innerAng: number,
      outerAng: number,
      range: number,
      color: number,
      intensity: number
    ): ConeLightData => {
      const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
      const cone: ConeLightData = {
        id: `${key}_${suffix}`,
        origin: new THREE.Vector3(wx, ly, wz),
        direction: localDirToWorld(dlx, dly, dlz, rotSteps),
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color,
        intensity,
        isUnderground: true,
      };
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        sconceOccs,
        cone,
        range + 4,
        -1,
        -1,
        0.035
      );
      return cone;
    };

    for (let sIdx = 0; sIdx < sides.length; sIdx++) {
      const side = sides[sIdx];
      for (let tIdx = 0; tIdx < tunnelSconceXs.length; tIdx++) {
        const lx = side * tunnelSconceXs[tIdx];
        undergroundLights.push(
          makeUgCone(
            `nsconce_${sIdx}_${tIdx}`,
            lx,
            -2.86,
            4.24,
            0,
            -0.46,
            0.888,
            0.45,
            1.22,
            18.5,
            0xffb866,
            0.30
          ),
          makeUgCone(
            `ssconce_${sIdx}_${tIdx}`,
            lx,
            -2.86,
            14.56,
            0,
            -0.46,
            -0.888,
            0.45,
            1.22,
            18.5,
            0xffb866,
            0.30
          )
        );
      }
    }

    return {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      stationName,
      stairMinX,
      stairMaxX,
      stairTopZ,
      stairBotZ,
      platMinX: -24.0,
      platMaxX: 24.0,
      platMinZ: -11.0,
      platMaxZ: 4.95,
      southPlatMinZ: 13.85,
      southPlatMaxZ: 26.2,
      trackWorldCenter: new THREE.Vector3(trackWorldX, -7.0, trackWorldZ),
      stairWorldEntrance: new THREE.Vector3(stairEntX, 0.14, stairEntZ),
      southStairWorldEntrance: new THREE.Vector3(sStairEntX, 0.14, sStairEntZ),
      runsAlongX: rotSteps % 2 === 0,
      isUndergroundVisible: false,
      undergroundLights,
    };
  }

  function buildPlazaBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry = false
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const plazaName = generatePlazaName(rng);
    const colliders: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];

    // Keep subway stations consistently aligned East-West so tunnels join seamlessly across blocks
    const rotSteps = hasSubway || (bx === 0 && bz === 0) ? 0 : Math.floor(rng() * 4);
    const localRotGroup = new THREE.Group();
    localRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    surfaceGroup.add(localRotGroup);

    let undergroundGroup: THREE.Group | undefined;
    let subwayStation: SubwayStationZone | undefined;
    const undergroundOccluders: StaticOccluderRecord[] = [];

    if (hasSubway) {
      addGroundWithSubwayCutout(localRotGroup, 12.2, 16.6, -21.0, -10.0);
      undergroundGroup = new THREE.Group();
      blockGroup.add(undergroundGroup);
      const undergroundRotGroup = new THREE.Group();
      undergroundRotGroup.rotation.y = rotSteps * (Math.PI / 2);
      undergroundGroup.add(undergroundRotGroup);

      subwayStation = buildSubwayStation(
        bx,
        bz,
        cx,
        cz,
        rotSteps,
        localRotGroup,
        undergroundRotGroup,
        rng,
        key,
        colliders,
        artifacts,
        lightAnchors,
        undergroundOccluders
      );
    } else if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    const fountain = commonsArches.instantiateFountain(mats, !isSoftwareGl);
    fountain.position.set(0, 0.14, 0);
    localRotGroup.add(fountain);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 8.9, 8.9, 1.8));
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      0,
      2.65,
      0,
      0xffd288,
      16,
      20,
      1.6,
      rng() * Math.PI * 2,
      false
    );

    const plazaLuggageInfos: Array<{ x: number; z: number; rotY: number }> = [];
    for (let i = 0; i < 3; i++) {
      const ang = i * 2.1 + 0.9;
      const dist = 12.5 + rng() * 3.5;
      const lx = Math.cos(ang) * dist;
      const lz = Math.sin(ang) * dist;
      const rotY = rng() * Math.PI;
      const stack = buildLuggageStack(mats);
      stack.position.set(lx, 0.14, lz);
      stack.rotation.y = rotY;
      localRotGroup.add(stack);
      plazaLuggageInfos.push({ x: lx, z: lz, rotY });
    }

    const corners: [number, number][] = [
      [-21, -21],
      [21, -21],
      [-21, 21],
      [21, 21],
    ];
    corners.forEach(([lx, lz], idx) => {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      localRotGroup.add(lamp);
      if (idx % 2 === 0) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          rotSteps,
          lx,
          5.64,
          lz,
          0xffb866,
          16 + rng() * 10,
          24,
          1.8,
          rng() * Math.PI * 2,
          false
        );
      }
    });

    const artIndex = hashCoords(seed, bx, bz, 99) % HISTORICAL_ARTIFACTS.length;
    const template = HISTORICAL_ARTIFACTS[artIndex];
    const [wax, waz] = localToWorldXZ(-9.5, 9.5, cx, cz, rotSteps);
    const worldArtPos = new THREE.Vector3(wax, 0.14, waz);
    const builtArt = buildArtifactProp(
      template,
      `${key}_art0`,
      key,
      plazaName,
      worldArtPos,
      true,
      false,
      lightAnchors
    );
    builtArt.group.position.set(-9.5, 0.14, 9.5);
    localRotGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);

    const plazaArches: Array<{
      style: 'greek' | 'italianate';
      x: number;
      z: number;
      rotY: number;
    }> = [
      { style: 'greek', x: 0, z: -21.4, rotY: 0 },
      { style: 'greek', x: 0, z: 21.4, rotY: Math.PI },
      { style: 'italianate', x: 21.4, z: 0, rotY: -Math.PI / 2 },
      { style: 'italianate', x: -21.4, z: 0, rotY: Math.PI / 2 },
    ];
    for (let i = 0; i < plazaArches.length; i++) {
      const a = plazaArches[i];
      const archGroup = commonsArches.instantiateArch(a.style, mats, !isSoftwareGl);
      archGroup.position.set(a.x, 0.14, a.z);
      archGroup.rotation.y = a.rotY;
      localRotGroup.add(archGroup);
      commonsArches.pushArchColliders(
        a.style,
        colliders,
        cx,
        cz,
        rotSteps,
        a.x,
        a.z,
        a.rotY,
        localBoxToWorldAABB
      );
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        a.x,
        4.75,
        a.z,
        0xffc16e,
        12,
        15,
        1.7,
        rng() * Math.PI * 2,
        false
      );
    }

    const staticCasters: StaticShadowCaster[] = [];
    const plazaCrowd = [
      { x: -12.8, z: -13.4, y: 0.14, rotY: 0.7 + rng() * 0.7, withLetter: true },
      { x: 11.6, z: 14.2, y: 0.14, rotY: -0.9 + rng() * 0.6, withLetter: false },
      { x: -18.8, z: 1.4, y: 0.14, rotY: 2.1 + rng() * 0.6, withLetter: rng() > 0.4 },
      { x: 4.6, z: 31.8, y: 0.0, rotY: 1.6 + rng() * 0.7, withLetter: true },
    ];
    placeStreetCrowdAndLetters(
      localRotGroup,
      plazaCrowd,
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      key,
      plazaName,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    commonsArches.pushFountainShadowCasters(
      staticCasters,
      cx,
      cz,
      rotSteps,
      0.14,
      pushStaticPrismCaster
    );
    pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, rotSteps, -9.5, 0.14 + 0.43, 9.5);
    for (let i = 0; i < plazaLuggageInfos.length; i++) {
      const lg = plazaLuggageInfos[i];
      pushLuggageCasters(staticCasters, cx, cz, rotSteps, lg.x, 0.14, lg.z, lg.rotY);
    }
    corners.forEach(([lx, lz]) => {
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lx, 2.94, lz);
    });
    for (let i = 0; i < plazaArches.length; i++) {
      const a = plazaArches[i];
      commonsArches.pushArchShadowCasters(
        a.style,
        staticCasters,
        cx,
        cz,
        rotSteps,
        a.x,
        0.14,
        a.z,
        a.rotY,
        pushStaticBoxCaster,
        pushStaticPrismCaster
      );
    }
    if (hasSubway) {
      pushSubwaySurfaceCasters(staticCasters, cx, cz, rotSteps);
    } else if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }
    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const extX = hasSubway ? 72 : 38;
    const extZ = hasSubway ? 40 : 38;
    const minY = hasSubway ? -12 : -1;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extX, minY, cz - extZ),
      new THREE.Vector3(cx + extX, 20, cz + extZ)
    );

    return {
      key,
      bx,
      bz,
      kind: 'plaza',
      name: plazaName,
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles: [],
      artifacts,
      subwayStation,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders,
      lightAnchors,
    };
  }

  function buildDistrictBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry = false
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };

    // Keep subway stations consistently aligned East-West so tunnels join seamlessly across blocks
    const rotSteps = 0;
    const localRotGroup = new THREE.Group();
    localRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    surfaceGroup.add(localRotGroup);

    let undergroundGroup: THREE.Group | undefined;
    let subwayStation: SubwayStationZone | undefined;
    const undergroundOccluders: StaticOccluderRecord[] = [];

    if (hasSubway) {
      addGroundWithSubwayCutout(localRotGroup, 12.2, 16.6, -21.0, -10.0);
      undergroundGroup = new THREE.Group();
      blockGroup.add(undergroundGroup);
      const undergroundRotGroup = new THREE.Group();
      undergroundRotGroup.rotation.y = rotSteps * (Math.PI / 2);
      undergroundGroup.add(undergroundRotGroup);

      subwayStation = buildSubwayStation(
        bx,
        bz,
        cx,
        cz,
        rotSteps,
        localRotGroup,
        undergroundRotGroup,
        rng,
        key,
        colliders,
        artifacts,
        lightAnchors,
        undergroundOccluders
      );
    } else if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    const { district } = formatStreetAddress(bx, bz);

    const subOffsets: Array<{ x: number; z: number; w: number; d: number; h: number }> = [
      { x: -11, z: -10, w: 18, d: 18, h: 24 + Math.floor(rng() * 26) },
      ...(hasSubway
        ? []
        : [{ x: 11, z: -10, w: 17, d: 19, h: 18 + Math.floor(rng() * 22) }]),
      { x: -10, z: 11, w: 19, d: 16, h: 20 + Math.floor(rng() * 18) },
      { x: 11, z: 11, w: 17, d: 17, h: 16 + Math.floor(rng() * 28) },
    ];

    const distExtGroup = new THREE.Group();
    const distExtTmpGeos: THREE.BufferGeometry[] = [];

    subOffsets.forEach((b, idx) => {
      const mat =
        idx % 3 === 0 ? mats.darkBrick : idx % 3 === 1 ? mats.terracotta : mats.limestone;
      const bodyGeo = applyBoxWorldUVs(new THREE.BoxGeometry(b.w, b.h, b.d), b.w, b.h, b.d, 20);
      distExtTmpGeos.push(bodyGeo);
      const mesh = new THREE.Mesh(bodyGeo, mat);
      mesh.position.set(b.x, b.h / 2 + 0.14, b.z);
      distExtGroup.add(mesh);

      appendBuildingExteriorDetails(distExtGroup, distExtTmpGeos, {
        x: b.x,
        z: b.z,
        yBase: 0.14,
        h: b.h,
        w: b.w,
        d: b.d,
        wallMat: mat,
        mats,
        includeCorners: true,
        includeBasePlinth: true,
        includeQuoins: true,
        includeCornice: true,
        solidCornice: true,
        includeRoof: true,
      });

      if (idx === 0) {
        const tank = new THREE.Mesh(
          new THREE.CylinderGeometry(2.1, 2.1, 3.6, 12),
          mats.mahoganyWood
        );
        tank.position.set(b.x, b.h + 3.80, b.z);
        const roof = new THREE.Mesh(
          new THREE.ConeGeometry(2.3, 1.5, 12),
          mats.verdigrisCopper
        );
        roof.position.set(b.x, b.h + 6.35, b.z);
        const leg = new THREE.Mesh(
          new THREE.CylinderGeometry(1.5, 1.8, 1.8, 4),
          mats.rustedIron
        );
        leg.position.set(b.x, b.h + 1.40, b.z);
        localRotGroup.add(leg, tank, roof);
      }

      addWindowsGrid(windowBatch, b.w, b.h, b.d, 0.14, rng, false, b.x, b.z);

      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, b.x, b.z, b.w / 2 + 0.14, b.d / 2 + 0.14, b.h)
      );
      skyObstacles.push(
        localBoxToWorldAABB(
          cx,
          cz,
          rotSteps,
          b.x,
          b.z,
          b.w / 2 + 0.45,
          b.d / 2 + 0.45,
          b.h + (idx === 0 ? 7.2 : 0.7)
        )
      );
    });

    const distExtParts = bakeGroupToParts(distExtGroup, (g) => g);
    for (let i = 0; i < distExtTmpGeos.length; i++) {
      distExtTmpGeos[i].dispose();
    }
    for (let i = 0; i < distExtParts.length; i++) {
      const part = distExtParts[i];
      const extMesh = new THREE.Mesh(part.geo, part.mat);
      extMesh.castShadow = !isSoftwareGl;
      extMesh.receiveShadow = true;
      localRotGroup.add(extMesh);
    }

    flushWindowBatch(localRotGroup, windowBatch);

    const hydrant = new THREE.Group();
    hydrant.position.set(27.2, 0.14, 18.5);
    const hb = new THREE.Mesh(hydrantBodyGeo, mats.velvetCrimson);
    hb.position.y = 0.425;
    const hc = new THREE.Mesh(hydrantCapGeo, mats.agedBrass);
    hc.position.y = 0.85;
    hydrant.add(hb, hc);
    localRotGroup.add(hydrant);

    const lamp = buildStreetlamp(mats);
    lamp.position.set(-27.0, 0.14, 27.0);
    localRotGroup.add(lamp);
    if (rng() > 0.35) {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -27.0,
        5.64,
        27.0,
        0xffb866,
        16 + rng() * 10,
        24,
        1.8,
        rng() * Math.PI * 2,
        false
      );
    }

    let hasDistrictArtifact = false;
    if (rng() > 0.45) {
      hasDistrictArtifact = true;
      const artIndex = hashCoords(seed, bx, bz, 51) % HISTORICAL_ARTIFACTS.length;
      const template = HISTORICAL_ARTIFACTS[artIndex];
      const [wax, waz] = localToWorldXZ(0, 0, cx, cz, rotSteps);
      const worldArtPos = new THREE.Vector3(wax, 0.14, waz);
      const builtArt = buildArtifactProp(
        template,
        `${key}_art0`,
        key,
        `${district} Alley`,
        worldArtPos,
        true,
        false,
        lightAnchors
      );
      builtArt.group.position.set(0, 0.14, 0);
      localRotGroup.add(builtArt.group);
      artifacts.push(builtArt.artifact);
    }

    const staticCasters: StaticShadowCaster[] = [];
    const districtCrowd = [
      { x: -12.4, z: 22.6, y: 0.14, rotY: 0.35 + rng() * 0.8, withLetter: true },
      { x: 22.4, z: 7.5, y: 0.14, rotY: -1.5 + rng() * 0.6, withLetter: false },
      { x: -22.4, z: -8.5, y: 0.14, rotY: 1.9 + rng() * 0.6, withLetter: rng() > 0.45 },
      { x: 6.5, z: -31.8, y: 0.0, rotY: -2.6 + rng() * 0.7, withLetter: rng() > 0.4 },
    ];
    const filteredDistrictCrowd = hasSouthSubwayEntry
      ? districtCrowd.filter((spot) => {
          const [wlx, wlz] = localToWorldXZ(spot.x, spot.z, 0, 0, rotSteps);
          return !(wlx >= 6.8 && wlx <= 19.6 && wlz >= -25.4 && wlz <= -19.4);
        })
      : districtCrowd;
    placeStreetCrowdAndLetters(
      localRotGroup,
      filteredDistrictCrowd,
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      key,
      district,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    subOffsets.forEach((b, idx) => {
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, b.x, b.h / 2 + 0.14, b.z, b.w, b.h, b.d);
      if (idx === 0) {
        pushStaticPrismCaster(staticCasters, waterTankLegOccluder, cx, cz, rotSteps, b.x, b.h + 1.40, b.z);
        pushStaticPrismCaster(staticCasters, waterTankOccluder, cx, cz, rotSteps, b.x, b.h + 3.80, b.z);
        pushStaticPrismCaster(staticCasters, waterTankConeOccluder, cx, cz, rotSteps, b.x, b.h + 6.35, b.z);
      }
    });
    pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, -27.0, 2.94, 27.0);
    pushStaticPrismCaster(staticCasters, hydrantOccluder, cx, cz, rotSteps, 27.2, 0.14 + 0.48, 18.5);
    if (hasDistrictArtifact) {
      pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, rotSteps, 0, 0.14 + 0.43, 0);
    }
    if (hasSubway) {
      pushSubwaySurfaceCasters(staticCasters, cx, cz, rotSteps);
    } else if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }
    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const extX = hasSubway ? 72 : 38;
    const extZ = hasSubway ? 40 : 38;
    const minY = hasSubway ? -12 : -1;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extX, minY, cz - extZ),
      new THREE.Vector3(cx + extX, 68, cz + extZ)
    );

    return {
      key,
      bx,
      bz,
      kind: 'district',
      name: district,
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders,
      lightAnchors,
    };
  }

  function buildWaterfrontTerminalBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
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
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };
    const staticCasters: StaticShadowCaster[] = [];

    if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    // Continuous Harbor Quay Esplanade (z_local = +29 .. +35) & Vertical Seawall Bulkhead down to seabed
    const quayDeck = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(GRID_STEP, 0.14, 6.0), GRID_STEP, 0.14, 6.0, BLOCK_SIZE),
      mats.sidewalk
    );
    quayDeck.position.set(0, 0.07, 32.0);
    quayDeck.receiveShadow = true;
    surfaceGroup.add(quayDeck);

    const seawallFace = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(GRID_STEP, 5.2, 1.25), GRID_STEP, 5.2, 1.25, 24),
      mats.sootConcrete
    );
    seawallFace.position.set(0, -2.55, 34.42);
    const coping = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(GRID_STEP, 0.22, 0.68), GRID_STEP, 0.22, 0.68, 20),
      mats.limestone
    );
    coping.position.set(0, 0.16, 34.72);
    surfaceGroup.add(seawallFace, coping);

    // Seawall Balustrades (leave Pier 54 entrance open at bx===0, x in [PIER_MIN_X, PIER_MAX_X])
    const balustradeSegments: Array<[number, number]> =
      bx === 0
        ? [
            [-GRID_STEP / 2, PIER_MIN_X],
            [PIER_MAX_X, GRID_STEP / 2],
          ]
        : [[-GRID_STEP / 2, GRID_STEP / 2]];

    for (const [x0, x1] of balustradeSegments) {
      const span = x1 - x0;
      if (span <= 0.4) continue;
      const midX = (x0 + x1) * 0.5;
      const railWall = new THREE.Mesh(new THREE.BoxGeometry(span, 0.86, 0.24), mats.rustedIron);
      railWall.position.set(midX, 0.57, 34.62);
      const railCap = new THREE.Mesh(new THREE.BoxGeometry(span, 0.16, 0.36), mats.limestone);
      railCap.position.set(midX, 1.06, 34.62);
      surfaceGroup.add(railWall, railCap);

      // Periodic stone piers along balustrade
      for (let px = x0 + 2; px <= x1 - 1; px += 12) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.26, 0.56), mats.limestone);
        pier.position.set(px, 0.77, 34.62);
        surfaceGroup.add(pier);
      }

      colliders.push({
        minX: cx + x0 - 0.15,
        maxX: cx + x1 + 0.15,
        minZ: cz + 34.25,
        maxZ: cz + 35.15,
        minY: -0.5,
        maxY: 2.4,
      });
    }

    // Coastal Bollards & Maritime Quay Lamps along Promenade
    for (const lx of [-28, -4, 26]) {
      if (bx === 0 && lx > PIER_MIN_X - 1 && lx < PIER_MAX_X + 1) continue;
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, 33.4);
      surfaceGroup.add(lamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, 33.4);
      const isNearTitanicShore = bx === 0 || (bx === -1 && lx === 26);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        lx,
        5.64,
        33.4,
        0xffc670,
        22,
        28,
        1.5,
        rng() * Math.PI * 2,
        false,
        undefined,
        isNearTitanicShore,
        isNearTitanicShore
      );
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.65, 8), mats.rustedIron);
      bollard.position.set(lx + 2.2, 0.46, 33.9);
      surfaceGroup.add(bollard);
    }

    const extGroup = new THREE.Group();
    const extTmpGeos: THREE.BufferGeometry[] = [];
    const terminalNames = [
      'Cunard Line · Pier 56',
      'French Line · Pier 52',
      'Red Star Line · Pier 50',
      'Atlantic Transport · Pier 58',
      'Holland-America · Pier 60',
      'White Star · Pier 48',
    ];
    const pierLabel =
      bx === 0
        ? 'Pier 54 · White Star Terminal'
        : terminalNames[Math.abs(bx) % terminalNames.length];

    if (bx === 0) {
      // Landmark Pier 54 Grand Headhouse (x: -27..+4, z: -8..+16 -> preserves North plaza + East Pier Approach + South Quay!)
      const hx = -11.5;
      const hz = 4.0;
      const hw = 31.0;
      const hd = 24.0;

      const lowerBody = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(hw, 7.2, hd), hw, 7.2, hd, 20),
        mats.limestone
      );
      lowerBody.position.set(hx, 3.74, hz);
      const upperBody = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(hw - 0.8, 6.4, hd - 0.8), hw - 0.8, 6.4, hd - 0.8, 20),
        mats.darkBrick
      );
      upperBody.position.set(hx, 10.54, hz);
      extGroup.add(lowerBody, upperBody);

      appendBuildingExteriorDetails(extGroup, extTmpGeos, {
        x: hx,
        z: hz,
        yBase: 7.34,
        h: 6.4,
        w: hw - 0.8,
        d: hd - 0.8,
        wallMat: mats.darkBrick,
        mats,
        includeCorners: true,
        includeBasePlinth: true,
        includeQuoins: true,
        includeCornice: true,
        solidCornice: true,
        includeRoof: true,
      });

      // Vaulted Copper-Patina Beaux-Arts Barrel Roof over Terminal Concourse
      const barrelGeo = new THREE.CylinderGeometry(9.6, 9.6, 28.0, 16, 1, false, 0, Math.PI);
      const barrelVault = new THREE.Mesh(barrelGeo, mats.verdigrisCopper);
      barrelVault.rotation.z = Math.PI * 0.5;
      barrelVault.scale.set(0.42, 1, 1);
      barrelVault.position.set(hx, 14.1, hz);
      surfaceGroup.add(barrelVault);

      // Twin Corner Clock Cupolas rising to 23.5m
      for (const tx of [-24.5, 1.5]) {
        const tower = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(4.6, 6.4, 4.6), 4.6, 6.4, 4.6, 14),
          mats.limestone
        );
        tower.position.set(tx, 17.0, 13.4);
        const cupola = new THREE.Mesh(new THREE.ConeGeometry(2.7, 3.4, 8), mats.verdigrisCopper);
        cupola.position.set(tx, 21.8, 13.4);
        const clockFace = new THREE.Mesh(new THREE.CircleGeometry(1.1, 14), mats.windowWarmLit);
        clockFace.position.set(tx, 18.2, 15.74);
        surfaceGroup.add(tower, cupola, clockFace);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, tx, 18.2, 13.4, 4.6, 8.8, 4.6);
      }

      // Arched Embarkation Portals facing East (Pier 54 Approach) & South (Titanic Bow Quay)
      for (const az of [-2.5, 4.0, 10.5]) {
        const portal = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.6, 4.0), mats.windowWarmLit);
        portal.position.set(hx + hw * 0.5 + 0.04, 2.45, az);
        surfaceGroup.add(portal);
      }
      for (const ax of [-21, -11.5, -2]) {
        const portal = new THREE.Mesh(new THREE.BoxGeometry(4.4, 4.6, 0.32), mats.windowWarmLit);
        portal.position.set(ax, 2.45, hz + hd * 0.5 + 0.04);
        surfaceGroup.add(portal);
      }

      const marqueeMat = mats.createMarqueeMaterial('PIER 54 · WHITE STAR');
      const eastMarquee = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.45, 12.5), marqueeMat);
      eastMarquee.position.set(hx + hw * 0.5 + 0.35, 6.45, hz);
      const southMarquee = new THREE.Mesh(new THREE.BoxGeometry(13.5, 1.45, 0.45), marqueeMat);
      southMarquee.position.set(hx, 6.45, hz + hd * 0.5 + 0.35);
      surfaceGroup.add(eastMarquee, southMarquee);

      addWindowsGrid(windowBatch, hw - 0.8, 6.4, hd - 0.8, 7.34, rng, false, hx, hz);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, hx, hz, hw * 0.5 + 0.2, hd * 0.5 + 0.2, 24)
      );
      skyObstacles.push(
        localBoxToWorldAABB(cx, cz, 0, hx, hz, hw * 0.5 + 1.0, hd * 0.5 + 1.0, 25.0)
      );
      pushStaticBoxCaster(staticCasters, cx, cz, 0, hx, 7.1, hz, hw, 13.8, hd);

      // Luggage steamer trunks & Pier 54 entrance lamps
      const trunkSpot = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 1.1), mats.mahoganyWood);
      trunkSpot.position.set(6.5, 0.59, 12.5);
      surfaceGroup.add(trunkSpot);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 6.5, 12.5, 0.85, 0.6, 1.5));

      const approachLamp = buildStreetlamp(mats);
      approachLamp.position.set(3.2, 0.14, 24.0);
      surfaceGroup.add(approachLamp);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        3.2,
        5.64,
        24.0,
        0xffc670,
        22,
        26,
        1.5,
        0.9,
        false,
        undefined,
        true,
        true
      );
    } else {
      // Neighboring Transatlantic Shipping Headhouses & Customs Sheds
      const shedSpecs = [
        { x: -15.0, z: 6.5, w: 23.0, d: 24.0, h: 12.0 + Math.floor(rng() * 5) },
        { x: 14.0, z: 7.5, w: 21.0, d: 22.0, h: 10.0 + Math.floor(rng() * 4) },
      ];
      shedSpecs.forEach((b, idx) => {
        const wallMat = idx === 0 ? mats.darkBrick : mats.terracotta;
        const bodyGeo = applyBoxWorldUVs(new THREE.BoxGeometry(b.w, b.h, b.d), b.w, b.h, b.d, 20);
        extTmpGeos.push(bodyGeo);
        const body = new THREE.Mesh(bodyGeo, wallMat);
        body.position.set(b.x, b.h * 0.5 + 0.14, b.z);
        extGroup.add(body);

        appendBuildingExteriorDetails(extGroup, extTmpGeos, {
          x: b.x,
          z: b.z,
          yBase: 0.14,
          h: b.h,
          w: b.w,
          d: b.d,
          wallMat,
          mats,
          includeCorners: true,
          includeBasePlinth: true,
          includeQuoins: true,
          includeCornice: true,
          solidCornice: true,
          includeRoof: true,
        });

        const gable = new THREE.Mesh(
          new THREE.BoxGeometry(b.w * 0.55, 2.2, b.d * 0.88),
          mats.verdigrisCopper
        );
        gable.position.set(b.x, b.h + 1.4, b.z);
        surfaceGroup.add(gable);

        if (idx === 0) {
          const mMat = mats.createMarqueeMaterial(pierLabel.toUpperCase());
          const mSign = new THREE.Mesh(new THREE.BoxGeometry(11.0, 1.25, 0.35), mMat);
          mSign.position.set(b.x, 5.8, b.z + b.d * 0.5 + 0.25);
          surfaceGroup.add(mSign);
        }

        // Warm lit ground cargo doors
        const cargoDoor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.2, 0.28), mats.windowWarmLit);
        cargoDoor.position.set(b.x, 2.24, b.z + b.d * 0.5 + 0.04);
        surfaceGroup.add(cargoDoor);

        addWindowsGrid(windowBatch, b.w, b.h, b.d, 0.14, rng, false, b.x, b.z);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, b.x, b.z, b.w * 0.5 + 0.15, b.d * 0.5 + 0.15, b.h + 2)
        );
        skyObstacles.push(
          localBoxToWorldAABB(cx, cz, 0, b.x, b.z, b.w * 0.5 + 0.5, b.d * 0.5 + 0.5, b.h + 3)
        );
        pushStaticBoxCaster(staticCasters, cx, cz, 0, b.x, b.h * 0.5 + 0.14, b.z, b.w, b.h, b.d);
      });

      // Decorative neighboring short stub pier jetty jutting into harbor (visual Chelsea Piers horizon silhouette!)
      const stubDeck = new THREE.Mesh(new THREE.BoxGeometry(14.0, 0.38, 18.0), mats.mahoganyWood);
      stubDeck.position.set(-14.0, -0.05, 44.0);
      const stubShed = new THREE.Mesh(new THREE.BoxGeometry(10.5, 5.8, 13.0), mats.darkBrick);
      stubShed.position.set(-14.0, 2.95, 43.0);
      const stubCap = new THREE.Mesh(new THREE.BoxGeometry(11.0, 1.6, 13.4), mats.verdigrisCopper);
      stubCap.position.set(-14.0, 6.45, 43.0);
      const stubBeacon = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
      stubBeacon.position.set(-14.0, 7.6, 49.0);
      surfaceGroup.add(stubDeck, stubShed, stubCap, stubBeacon);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, -14.0, 3.6, 43.0, 10.5, 7.2, 13.0);
    }

    const bakedParts = bakeGroupToParts(extGroup, (g) => g);
    for (let i = 0; i < extTmpGeos.length; i++) {
      extTmpGeos[i].dispose();
    }
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.castShadow = !isSoftwareGl;
      m.receiveShadow = true;
      surfaceGroup.add(m);
    }

    flushWindowBatch(surfaceGroup, windowBatch);

    const wfCrowd = [
      { x: -16.0, z: 31.8, y: 0.14, rotY: 0.15, withLetter: bx === 0 },
      { x: 25.0, z: 31.2, y: 0.14, rotY: -0.45, withLetter: false },
    ];
    placeStreetCrowdAndLetters(
      surfaceGroup,
      wfCrowd,
      bx,
      bz,
      cx,
      cz,
      0,
      key,
      pierLabel,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 40, -6, cz - 40),
      new THREE.Vector3(cx + 40, 32, cz + 56)
    );

    return {
      key,
      bx,
      bz,
      kind: 'district',
      name: pierLabel,
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      lightAnchors,
    };
  }

  function buildOceanBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    key: string
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);
    return {
      key,
      bx,
      bz,
      kind: 'district',
      name: 'North River Harbor',
      group: blockGroup,
      surfaceGroup,
      boundingBox: new THREE.Box3(
        new THREE.Vector3(cx - 35, -4, cz - 35),
        new THREE.Vector3(cx + 35, 4, cz + 35)
      ),
      colliders: [],
      skyObstacles: [],
      artifacts: [],
      lightAnchors: [],
    };
  }

  function attachNorthSouthTransferCorridor(
    rec: CityBlockRecord,
    rng: () => number
  ): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const ug = new THREE.Group();
    rec.group.add(ug);
    rec.undergroundGroup = ug;

    const floor = new THREE.Mesh(subConnFloorGeo, mats.subwayFloor);
    floor.position.set(-21.0, -6.12, 0);
    floor.receiveShadow = true;

    const wallL = new THREE.Mesh(subConnWallGeo, mats.subwayTileWall);
    wallL.position.set(-22.975, -4.0, 0);
    const wallR = new THREE.Mesh(subConnWallGeo, mats.subwayTileWall);
    wallR.position.set(-19.025, -4.0, 0);

    const roof = new THREE.Mesh(subConnRoofGeo, mats.sootConcrete);
    roof.position.set(-21.0, -1.775, 0);
    ug.add(floor, wallL, wallR, roof);

    const lampZs = [-25, -8, 8, 25];
    const bulbInst = new THREE.InstancedMesh(subBulbGeo, mats.windowWarmLit, lampZs.length);
    for (let i = 0; i < lampZs.length; i++) {
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.scale.set(1, 1, 1);
      _instDummy.position.set(-21.0, -2.14, lampZs[i]);
      _instDummy.updateMatrix();
      bulbInst.setMatrixAt(i, _instDummy.matrix);
    }
    bulbInst.instanceMatrix.needsUpdate = true;
    bulbInst.computeBoundingSphere();
    ug.add(bulbInst);

    for (const az of [-18, 18]) {
      pushLightAnchor(
        rec.lightAnchors,
        cx,
        cz,
        0,
        -21.0,
        -2.25,
        az,
        0xffc978,
        15,
        18,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }

    rec.colliders.push(
      localBoxToWorldAABB(cx, cz, 0, -23.0, 0, 0.25, 35.0, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, 0, -19.0, 0, 0.25, 35.0, -1.5, -7.5)
    );
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -12);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 38);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 38);
  }

  function attachSouthSubwayEntrance(
    rec: CityBlockRecord,
    rng: () => number
  ): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const stationBz = rec.bz - 1;
    const stationName =
      rec.bx === 0 && stationBz === 0
        ? '42nd St · Herald Sq'
        : SUBWAY_STATIONS[hashCoords(seed, rec.bx, stationBz, 303) % SUBWAY_STATIONS.length];

    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }

    // 1. Pre-baked underground stairwell, L-turn landing & under-street tunnel
    for (let i = 0; i < bakedSouthSubwayEntryParts.length; i++) {
      const part = bakedSouthSubwayEntryParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.renderOrder = part.renderOrder;
      m.receiveShadow = part.receiveShadow;
      rec.undergroundGroup.add(m);
    }

    // 2. Surface wrought-iron railings & verdigris copper Art Deco entrance kiosk (unrotated)
    const railSideGeo = new THREE.BoxGeometry(10.72, 1.15, 0.18);
    const railBackGeo = new THREE.BoxGeometry(0.18, 1.15, 4.78);
    const railTopSideGeo = new THREE.BoxGeometry(10.69, 0.12, 0.24);
    const railTopBackGeo = new THREE.BoxGeometry(0.24, 0.12, 4.82);

    const railN = new THREE.Mesh(railSideGeo, mats.rustedIron);
    railN.position.set(12.93, 0.715, -24.7);
    const railS = new THREE.Mesh(railSideGeo, mats.rustedIron);
    railS.position.set(12.93, 0.715, -20.1);
    const railW = new THREE.Mesh(railBackGeo, mats.rustedIron);
    railW.position.set(7.48, 0.715, -22.4);

    const topN = new THREE.Mesh(railTopSideGeo, mats.agedBrass);
    topN.position.set(12.945, 1.32, -24.7);
    const topS = new THREE.Mesh(railTopSideGeo, mats.agedBrass);
    topS.position.set(12.945, 1.32, -20.1);
    const topW = new THREE.Mesh(railTopBackGeo, mats.agedBrass);
    topW.position.set(7.48, 1.32, -22.4);

    const pillarGeo = new THREE.BoxGeometry(0.42, 3.65, 0.42);
    const pNorth = new THREE.Mesh(pillarGeo, mats.verdigrisCopper);
    pNorth.position.set(18.5, 1.965, -24.75);
    const pSouth = new THREE.Mesh(pillarGeo, mats.verdigrisCopper);
    pSouth.position.set(18.5, 1.965, -20.05);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.42, 5.5), mats.verdigrisCopper);
    hood.position.set(17.7, 4.0, -22.4);
    hood.castShadow = !isSoftwareGl;

    const signMat = mats.createSubwaySignMaterial(stationName);
    const signEast = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.0, 4.9), signMat);
    signEast.position.set(19.05, 3.22, -22.4);
    const signStreet = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.9, 0.2), signMat);
    signStreet.position.set(17.6, 3.22, -25.12);

    const kioskGlobe = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
    kioskGlobe.position.set(18.15, 3.54, -22.4);
    rec.surfaceGroup.add(
      railN,
      railS,
      railW,
      topN,
      topS,
      topW,
      pNorth,
      pSouth,
      hood,
      signEast,
      signStreet,
      kioskGlobe
    );

    pushLightAnchor(
      rec.lightAnchors,
      cx,
      cz,
      0,
      18.15,
      3.3,
      -22.4,
      0xffca7a,
      18,
      20,
      1.5,
      rng() * Math.PI * 2,
      false
    );
    for (const lz of [-22.4, -29.8]) {
      pushLightAnchor(
        rec.lightAnchors,
        cx,
        cz,
        0,
        5.4,
        -2.35,
        lz,
        0xffc978,
        14,
        16,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }

    rec.colliders.push(
      // Surface stair railings
      localBoxToWorldAABB(cx, cz, 0, 13.1, -24.7, 5.7, 0.28, 2.0, -0.2),
      localBoxToWorldAABB(cx, cz, 0, 13.1, -20.1, 5.7, 0.28, 2.0, -0.2),
      localBoxToWorldAABB(cx, cz, 0, 7.48, -22.4, 0.28, 2.5, 2.0, -0.2),
      // Underground stairwell & under-street entry walls
      localBoxToWorldAABB(cx, cz, 0, 13.1, -24.76, 5.6, 0.25, -0.2, -6.8),
      localBoxToWorldAABB(cx, cz, 0, 13.1, -20.04, 5.6, 0.25, -0.2, -6.8),
      localBoxToWorldAABB(cx, cz, 0, 3.0, -27.6, 0.25, 7.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, 0, 7.8, -29.8, 0.25, 5.2, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, 0, 5.4, -20.0, 2.5, 0.25, -1.5, -7.5)
    );
    rec.southSubwayEntrance = new THREE.Vector3(cx + 18.6, 0.14, cz - 22.4);
  }

  function createBlock(bx: number, bz: number): CityBlockRecord {
    const key = `${bx},${bz}`;
    const rng = mulberry32(hashCoords(seed, bx, bz));
    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;

    if (bz >= OCEAN_START_BZ) {
      return buildOceanBlock(bx, bz, cx, cz, key);
    }

    if (bz === WATERFRONT_BZ) {
      const hasSouthSubwayEntry = bx % 2 === 0;
      const rec = buildWaterfrontTerminalBlock(
        bx,
        bz,
        cx,
        cz,
        rng,
        key,
        hasSouthSubwayEntry
      );
      if (hasSouthSubwayEntry) {
        attachSouthSubwayEntrance(rec, rng);
      }
      return rec;
    }

    const isSubwayGrid = bx % 2 === 0 && bz % 2 === 0;
    const isNSConnector = bx % 2 === 0 && bz % 2 !== 0;
    const hasSouthSubwayEntry = bx % 2 === 0 && (bz - 1) % 2 === 0;
    let kind: 'hotel' | 'district' | 'plaza';
    if (bx === 0 && bz === -1) {
      kind = 'hotel';
    } else if (bx === 0 && bz === 0) {
      kind = 'plaza';
    } else if (isSubwayGrid) {
      kind = rng() < 0.55 ? 'plaza' : 'district';
    } else {
      const roll = rng();
      if (roll < 0.48) kind = 'hotel';
      else if (roll < 0.6) kind = 'plaza';
      else kind = 'district';
    }

    const rec =
      kind === 'hotel'
        ? buildHotelBlock(bx, bz, cx, cz, rng, key, hasSouthSubwayEntry)
        : kind === 'plaza'
        ? buildPlazaBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry)
        : buildDistrictBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry);

    if (isNSConnector) {
      attachNorthSouthTransferCorridor(rec, rng);
    }
    if (hasSouthSubwayEntry) {
      attachSouthSubwayEntrance(rec, rng);
    }
    return rec;
  }

  function disposeBlockRecord(record: CityBlockRecord): void {
    rootGroup.remove(record.group);
    if (record.shadowVolumeMesh) {
      shadowVolumeRoot.remove(record.shadowVolumeMesh);
      record.shadowVolumeMesh.geometry.dispose();
    }
    if (record.hotelInteriorShadowMesh) {
      shadowVolumeRoot.remove(record.hotelInteriorShadowMesh);
      record.hotelInteriorShadowMesh.geometry.dispose();
    }
    if (record.hotelInterior?.interiorLights) {
      for (let i = 0; i < record.hotelInterior.interiorLights.length; i++) {
        record.hotelInterior.interiorLights[i].staticShadowGeometry?.dispose();
      }
    }
    if (record.carHeadlights) {
      for (let i = 0; i < record.carHeadlights.length; i++) {
        record.carHeadlights[i].light.staticShadowGeometry?.dispose();
      }
    }
    if (record.subwayStation?.undergroundLights) {
      for (let i = 0; i < record.subwayStation.undergroundLights.length; i++) {
        record.subwayStation.undergroundLights[i].staticShadowGeometry?.dispose();
      }
    }
    record.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (!sharedGeos.includes(mesh.geometry)) {
          mesh.geometry.dispose();
        }
      }
    });
  }

  const RADIUS = 3; // 7x7 = 49 blocks (490m x 490m active world, streaming beyond 206m fade rim)

  const updateAroundPlayer = (playerX: number, playerZ: number) => {
    const centerBx = Math.round(playerX / GRID_STEP);
    const centerBz = Math.round(playerZ / GRID_STEP);
    const needed = new Set<string>();
    let changed = false;

    for (let dz = -RADIUS; dz <= RADIUS; dz++) {
      for (let dx = -RADIUS; dx <= RADIUS; dx++) {
        const bx = centerBx + dx;
        const bz = centerBz + dz;
        const key = `${bx},${bz}`;
        needed.add(key);
        if (!activeBlocks.has(key)) {
          const rec = createBlock(bx, bz);
          activeBlocks.set(key, rec);
          rootGroup.add(rec.group);
          changed = true;
        }
      }
    }

    for (const [key, rec] of activeBlocks.entries()) {
      if (!needed.has(key)) {
        disposeBlockRecord(rec);
        activeBlocks.delete(key);
        changed = true;
      }
    }

    if (changed) {
      rebuildCaches();
    }
  };

  const cullBlocks = (frustum: THREE.Frustum, playerPos: THREE.Vector3, elapsed = 0) => {
    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    titanicHarbor.update(playerPos, true, elapsed);
    const maxDistSq = 285 * 285;
    const shadowMaxDistSq = 225 * 225;

    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      const dx = rec.bx * GRID_STEP - px;
      const dz = rec.bz * GRID_STEP - pz;
      const distSq = dx * dx + dz * dz;

      const inView =
        distSq < 42 * 42 ||
        (py < 0.15 && distSq < 88 * 88) ||
        (distSq <= maxDistSq && frustum.intersectsBox(rec.boundingBox));
      rec.group.visible = inView;

      let surfaceVisible = py >= -2.4;
      if (!surfaceVisible && rec.subwayStation) {
        const sdx = rec.subwayStation.stairWorldEntrance.x - px;
        const sdz = rec.subwayStation.stairWorldEntrance.z - pz;
        surfaceVisible = sdx * sdx + sdz * sdz < 28 * 28;
      }
      if (!surfaceVisible && rec.southSubwayEntrance) {
        const sdx = rec.southSubwayEntrance.x - px;
        const sdz = rec.southSubwayEntrance.z - pz;
        surfaceVisible = sdx * sdx + sdz * sdz < 28 * 28;
      }
      if (rec.shadowVolumeMesh && rec.shadowVolumeBounds) {
        rec.shadowVolumeMesh.visible =
          surfaceVisible &&
          (distSq < 48 * 48 ||
            (distSq <= shadowMaxDistSq && frustum.intersectsBox(rec.shadowVolumeBounds)));
      }

      if (inView) {
        rec.surfaceGroup.visible = surfaceVisible;
        if (rec.hotelInteriorGroup && rec.hotelInterior) {
          let showInterior = false;
          if (py >= -1.5 && distSq < 46 * 46) {
            const [lx, lz] = worldToLocalXZ(
              px,
              pz,
              rec.hotelInterior.worldX,
              rec.hotelInterior.worldZ,
              rec.hotelInterior.rotSteps
            );
            const insideHotel = lx >= -13.0 && lx <= 13.0 && lz >= -13.5 && lz <= 18.2;
            const approachingDoor = py <= 6.2 && Math.hypot(lx, lz - 17.3) <= 8.8;
            const doorStillOpen = rec.hotelInterior.doorOpenAmount > 0.015;
            showInterior = insideHotel || approachingDoor || doorStillOpen;
          }
          rec.hotelInteriorGroup.visible = showInterior;
          rec.hotelInterior.isVisible = showInterior;
          if (rec.hotelInteriorShadowMesh) {
            rec.hotelInteriorShadowMesh.visible = showInterior;
          }
        }
        if (rec.undergroundGroup && rec.subwayStation) {
          let showUg = false;
          if (py < 0.15) {
            // Keep current station and immediate neighboring stations along E-W and N-S lines visible
            const sameEWLine =
              Math.abs(rec.subwayStation.trackWorldCenter.z - pz) < 48 &&
              Math.abs(rec.subwayStation.worldX - px) < 155;
            const sameNSLine =
              Math.abs(rec.subwayStation.worldX - px) < 48 &&
              Math.abs(rec.subwayStation.worldZ - pz) < 155;
            showUg = sameEWLine || sameNSLine || distSq < 68 * 68;
          } else {
            const sdx = rec.subwayStation.stairWorldEntrance.x - px;
            const sdz = rec.subwayStation.stairWorldEntrance.z - pz;
            const ndx = rec.subwayStation.southStairWorldEntrance.x - px;
            const ndz = rec.subwayStation.southStairWorldEntrance.z - pz;
            showUg = sdx * sdx + sdz * sdz < 78 * 78 || ndx * ndx + ndz * ndz < 78 * 78;
          }
          rec.undergroundGroup.visible = showUg;
          rec.subwayStation.isUndergroundVisible = showUg;
        } else if (rec.undergroundGroup) {
          // N-S transfer connector corridor & across-street south entrance stairwell
          const nearSouthEntry =
            rec.southSubwayEntrance !== undefined &&
            Math.hypot(rec.southSubwayEntrance.x - px, rec.southSubwayEntrance.z - pz) < 78;
          rec.undergroundGroup.visible =
            nearSouthEntry || (py < 0.15 && Math.abs(dx) < 52 && Math.abs(dz) < 125);
        }
      } else {
        if (rec.subwayStation) {
          rec.subwayStation.isUndergroundVisible = false;
        }
        if (rec.undergroundGroup && !rec.subwayStation) {
          rec.undergroundGroup.visible = false;
        }
        if (rec.hotelInteriorGroup && rec.hotelInterior) {
          rec.hotelInteriorGroup.visible = false;
          rec.hotelInterior.isVisible = false;
        }
        if (rec.hotelInteriorShadowMesh) {
          rec.hotelInteriorShadowMesh.visible = false;
        }
      }
    }
  };

  const updateHotelDoors = (playerPos: THREE.Vector3, delta: number) => {
    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const onLobbyLevel = py >= -1.5 && py <= 6.2;

    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      const hi = rec.hotelInterior;
      if (!hi || !hi.leftDoorPivot || !hi.rightDoorPivot) continue;

      const dx = hi.worldX - px;
      const dz = hi.worldZ - pz;
      const distSq = dx * dx + dz * dz;

      let targetOpen = 0;
      if (onLobbyLevel && distSq < 44 * 44) {
        const [lx, lz] = worldToLocalXZ(px, pz, hi.worldX, hi.worldZ, hi.rotSteps);
        if (Math.hypot(lx, lz - 17.3) <= 8.2) {
          targetOpen = 1;
        }
      }

      if (distSq >= 46 * 46) {
        hi.doorOpenAmount = 0;
      } else {
        hi.doorOpenAmount = THREE.MathUtils.damp(hi.doorOpenAmount, targetOpen, 8.2, delta);
        if (targetOpen === 0 && hi.doorOpenAmount < 0.004) {
          hi.doorOpenAmount = 0;
        }
      }

      const swingAngle = hi.doorOpenAmount * 1.48;
      hi.leftDoorPivot.rotation.y = swingAngle;
      hi.rightDoorPivot.rotation.y = -swingAngle;

      if (hi.doorCollider) {
        hi.doorCollider.maxY = hi.doorOpenAmount < 0.48 ? 5.0 : -10;
      }
    }
  };

  const getCollidersNear = (x: number, z: number): CollisionBox[] => {
    const bx = Math.round(x / GRID_STEP);
    const bz = Math.round(z / GRID_STEP);
    const out: CollisionBox[] = [];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const rec = activeBlocks.get(`${bx + dx},${bz + dz}`);
        if (rec) {
          for (let i = 0; i < rec.colliders.length; i++) {
            out.push(rec.colliders[i]);
          }
        }
      }
    }
    if (z >= SEAWALL_Z - 8.0) {
      for (let i = 0; i < titanicHarbor.colliders.length; i++) {
        out.push(titanicHarbor.colliders[i]);
      }
    }
    return out;
  };

  const getGroundHeightAt = (x: number, z: number, currentFootY: number): number => {
    const harborGroundY = titanicHarbor.getGroundHeightAt(x, z, currentFootY);
    if (harborGroundY !== null) {
      return harborGroundY;
    }

    const bx = Math.round(x / GRID_STEP);
    const bz = Math.round(z / GRID_STEP);
    const rec = activeBlocks.get(`${bx},${bz}`);
    if (!rec) return 0.0;

    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;

    if (rec.subwayStation) {
      const st = rec.subwayStation;
      const [lx, lz] = worldToLocalXZ(x, z, cx, cz, st.rotSteps);

      if (
        lx >= st.stairMinX - 0.1 &&
        lx <= st.stairMaxX + 0.1 &&
        lz >= st.stairTopZ &&
        lz <= st.stairBotZ
      ) {
        const t = THREE.MathUtils.clamp(
          (lz - st.stairTopZ) / (st.stairBotZ - st.stairTopZ),
          0,
          1
        );
        return THREE.MathUtils.lerp(0.14, -6.0, t);
      }

      if (currentFootY < -1.1) {
        const inTransferX = lx >= -22.95 && lx <= -19.05;
        if (inTransferX) {
          if (lz >= -35.4 && lz < -11.0) return -6.0;
          if (lz >= -3.2 && lz <= 2.8 && currentFootY < -5.4) {
            const t = THREE.MathUtils.clamp((lz - -3.2) / 6.0, 0, 1);
            return THREE.MathUtils.lerp(-6.0, -10.2, t);
          }
          if (lz > 2.8 && lz < 16.4 && currentFootY <= -8.1) {
            return -10.2;
          }
          if (lz >= 16.4 && lz <= 22.4 && currentFootY < -5.4) {
            const t = THREE.MathUtils.clamp((lz - 16.4) / 6.0, 0, 1);
            return THREE.MathUtils.lerp(-10.2, -6.0, t);
          }
          if (lz > 22.4 && lz <= 35.4) {
            return -6.0;
          }
        }

        // East under-street entry corridor (x: 3.2..7.6, z: 26.2..35.0)
        if (lx >= 3.05 && lx <= 7.75 && lz >= 25.8 && lz <= 35.4) {
          return -6.0;
        }

        if (
          lx >= st.platMinX - 0.5 &&
          lx <= st.platMaxX + 0.5 &&
          ((lz >= st.platMinZ - 0.5 && lz <= st.platMaxZ + 0.5) ||
            (lz >= st.southPlatMinZ - 0.5 && lz <= st.southPlatMaxZ + 0.5))
        ) {
          return -6.0;
        }
      }
    } else {
      const lx = x - cx;
      const lz = z - cz;
      if (
        rec.southSubwayEntrance &&
        lx >= 7.5 &&
        lx <= 18.7 &&
        lz >= -24.7 &&
        lz <= -20.1
      ) {
        const t = THREE.MathUtils.clamp((18.6 - lx) / 11.0, 0, 1);
        return THREE.MathUtils.lerp(0.14, -6.0, t);
      }
      if (currentFootY < -1.1) {
        if (
          rec.southSubwayEntrance &&
          lx >= 3.05 &&
          lx <= 7.75 &&
          lz >= -35.4 &&
          lz <= -20.1
        ) {
          return -6.0;
        }
        if (
          bz <= -1 &&
          Math.abs(bx) % 2 === 0 &&
          Math.abs(bz) % 2 === 1 &&
          lx >= -22.95 &&
          lx <= -19.05 &&
          lz >= -35.4 &&
          lz <= 35.4
        ) {
          return -6.0;
        }
      }
    }

    if (rec.hotelInterior) {
      const hi = rec.hotelInterior;
      const [lx, lz] = worldToLocalXZ(x, z, cx, cz, hi.rotSteps);

      // Prefer any stair ramp whose elevation smoothly matches player's current foot height
      let stairY: number | null = null;
      let stairDiff = Infinity;
      for (let i = 0; i < hi.stairs.length; i++) {
        const st = hi.stairs[i];
        if (
          lx >= st.minX - 0.12 &&
          lx <= st.maxX + 0.12 &&
          lz >= st.minZ - 0.12 &&
          lz <= st.maxZ + 0.12
        ) {
          const span = st.axis === 'z' ? st.maxZ - st.minZ : st.maxX - st.minX;
          const coord = st.axis === 'z' ? lz - st.minZ : lx - st.minX;
          const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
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
      for (let i = 0; i < hi.floors.length; i++) {
        const fl = hi.floors[i];
        if (
          lx >= fl.minX - 0.12 &&
          lx <= fl.maxX + 0.12 &&
          lz >= fl.minZ - 0.12 &&
          lz <= fl.maxZ + 0.12
        ) {
          const deltaY = fl.y - currentFootY;
          if (deltaY <= 1.45 && Math.abs(deltaY) < floorDiff) {
            floorDiff = Math.abs(deltaY);
            floorY = fl.y;
          }
        }
      }
      if (floorY !== null) return floorY;
    }

    const localDx = Math.abs(x - cx);
    const localDz = z - cz;
    if (bz === WATERFRONT_BZ && localDx <= GRID_STEP / 2 && localDz >= 29 && localDz <= 35.05) {
      return 0.14;
    }
    if (localDx <= BLOCK_SIZE / 2 && Math.abs(localDz) <= BLOCK_SIZE / 2) {
      return rec.kind === 'hotel' ? 0.18 : 0.14;
    }
    return 0.0;
  };

  const getActiveSubwayZones = (): SubwayStationZone[] => cachedSubwayZones;
  const getAllArtifacts = (): WorldArtifact[] => cachedArtifacts;
  const getAllLightAnchors = (): LightAnchor[] => cachedLightAnchors;
  const getSkyObstacles = (): CollisionBox[] => cachedSkyObstacles;
  const getOpenPlazas = (): Array<{ x: number; z: number }> => cachedOpenPlazas;
  const isHotelInteriorVisible = (hotelKey: string): boolean => {
    if (hotelKey === 'titanic_interior') {
      return titanicHarbor.isInteriorVisible();
    }
    const rec = activeBlocks.get(hotelKey);
    return Boolean(rec?.hotelInterior?.isVisible);
  };

  const getBlockAt = (x: number, z: number): CityBlockRecord | undefined => {
    const bx = Math.round(x / GRID_STEP);
    const bz = Math.round(z / GRID_STEP);
    return activeBlocks.get(`${bx},${bz}`);
  };

  const findNearestHotelEntrance = (x: number, z: number): THREE.Vector3 | null => {
    let best: THREE.Vector3 | null = null;
    let bestDist = Infinity;
    for (const rec of activeBlocks.values()) {
      if (rec.kind !== 'hotel') continue;
      const cx = rec.bx * GRID_STEP;
      const cz = rec.bz * GRID_STEP;
      const dist = Math.hypot(cx - x, cz - z);
      if (dist < bestDist) {
        bestDist = dist;
        const rotSteps =
          rec.bx === 0 && rec.bz === -1
            ? 0
            : Math.floor(mulberry32(hashCoords(seed, rec.bx, rec.bz))() * 4);
        const angle = rotSteps * (Math.PI / 2);
        const cos = Math.round(Math.cos(angle));
        const sin = Math.round(Math.sin(angle));
        best = new THREE.Vector3(cx + 28 * sin, 1.72, cz + 28 * cos);
      }
    }
    return best;
  };

  const findNearestSubwayEntrance = (
    x: number,
    z: number
  ): { position: THREE.Vector3; yaw: number } | null => {
    let best: { position: THREE.Vector3; yaw: number } | null = null;
    let bestDist = Infinity;
    for (const rec of activeBlocks.values()) {
      const st = rec.subwayStation;
      if (st) {
        const [wx, wz] = localToWorldXZ(14.4, -23.5, st.worldX, st.worldZ, st.rotSteps);
        const dist = Math.hypot(wx - x, wz - z);
        if (dist < bestDist) {
          bestDist = dist;
          const angle = st.rotSteps * (Math.PI / 2);
          const yaw = Math.PI + angle;
          best = {
            position: new THREE.Vector3(wx, 1.86, wz),
            yaw,
          };
        }
      }
      if (rec.southSubwayEntrance) {
        const sx = rec.southSubwayEntrance.x + 2.5;
        const sz = rec.southSubwayEntrance.z;
        const dist = Math.hypot(sx - x, sz - z);
        if (dist < bestDist) {
          bestDist = dist;
          best = {
            position: new THREE.Vector3(sx, 1.86, sz),
            yaw: Math.PI / 2,
          };
        }
      }
    }
    return best;
  };

  const getVisibleHotelDoors = (): DynamicHotelDoorState[] => {
    let idx = 0;
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      const hi = rec.hotelInterior;
      if (!hi || !hi.leftDoorPivot || !hi.rightDoorPivot) continue;
      const visible = Boolean(rec.group.visible && rec.surfaceGroup.visible);
      if (idx < cachedDoorStates.length) {
        const entry = cachedDoorStates[idx];
        entry.key = rec.key;
        entry.visible = visible;
        entry.doorOpenAmount = hi.doorOpenAmount;
        entry.leftDoorPivot = hi.leftDoorPivot;
        entry.rightDoorPivot = hi.rightDoorPivot;
      } else {
        cachedDoorStates.push({
          key: rec.key,
          visible,
          doorOpenAmount: hi.doorOpenAmount,
          leftDoorPivot: hi.leftDoorPivot,
          rightDoorPivot: hi.rightDoorPivot,
        });
      }
      idx++;
    }
    cachedDoorStates.length = idx;
    return cachedDoorStates;
  };

  const getSurfaceOccluders = (): StaticOccluderRecord[] => cachedSurfaceOccluders;
  const getUndergroundOccluders = (): StaticOccluderRecord[] => {
    cachedVisibleUgOccluders.length = 0;
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      if (!rec.subwayStation?.isUndergroundVisible || !rec.undergroundOccluders) continue;
      const occs = rec.undergroundOccluders;
      for (let j = 0; j < occs.length; j++) {
        cachedVisibleUgOccluders.push(occs[j]);
      }
    }
    return cachedVisibleUgOccluders;
  };
  const getVisibleHotelInteriorOccluders = (): StaticOccluderRecord[] => {
    cachedInteriorOccluders.length = 0;
    if (titanicHarbor.isInteriorVisible()) {
      for (let j = 0; j < titanicHarbor.interiorOccluders.length; j++) {
        cachedInteriorOccluders.push(titanicHarbor.interiorOccluders[j]);
      }
    }
    for (let i = 0; i < cachedBlocks.length; i++) {
      const hi = cachedBlocks[i].hotelInterior;
      if (!hi || !hi.isVisible || !hi.interiorOccluders) continue;
      for (let j = 0; j < hi.interiorOccluders.length; j++) {
        cachedInteriorOccluders.push(hi.interiorOccluders[j]);
      }
    }
    return cachedInteriorOccluders;
  };

  const getVisibleHotelInteriorLights = (out: ConeLightData[]): void => {
    out.length = 0;
    if (titanicHarbor.isInteriorVisible()) {
      for (let j = 0; j < titanicHarbor.interiorLights.length; j++) {
        if (titanicHarbor.interiorLights[j].intensity > 0.005) {
          out.push(titanicHarbor.interiorLights[j]);
        }
      }
    }
    for (let i = 0; i < cachedBlocks.length; i++) {
      const hi = cachedBlocks[i].hotelInterior;
      if (!hi || !hi.isVisible || !hi.interiorLights) continue;
      for (let j = 0; j < hi.interiorLights.length; j++) {
        out.push(hi.interiorLights[j]);
      }
    }
  };

  const getVisibleShoreLights = (
    camPos: THREE.Vector3,
    frustum: THREE.Frustum,
    out: ConeLightData[]
  ): void => {
    out.length = 0;
    if (!titanicHarbor.isNearHarbor()) return;
    const maxDistSq = 78 * 78;
    for (let i = 0; i < titanicHarbor.shoreLights.length; i++) {
      const sl = titanicHarbor.shoreLights[i];
      if (sl.intensity <= 0.005) continue;
      if (sl.origin.distanceToSquared(camPos) > maxDistSq) continue;
      carSphereScratch.set(sl.origin, sl.range);
      if (!frustum.intersectsSphere(carSphereScratch)) continue;
      out.push(sl);
    }
    if (out.length > 1) {
      out.sort(
        (a, b) => a.origin.distanceToSquared(camPos) - b.origin.distanceToSquared(camPos)
      );
    }
  };

  const getVisibleCarHeadlights = (
    playerPos: THREE.Vector3,
    frustum: THREE.Frustum,
    out: StaticCarHeadlightRig[]
  ): void => {
    out.length = 0;
    carSortScratch.length = 0;
    const maxDistSq = 72 * 72;

    for (let i = 0; i < cachedCarRigs.length; i++) {
      const rig = cachedCarRigs[i];
      const dx = rig.boundsCenter.x - playerPos.x;
      const dz = rig.boundsCenter.z - playerPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > maxDistSq) continue;

      carSphereScratch.set(rig.boundsCenter, rig.boundsRadius);
      if (!frustum.intersectsSphere(carSphereScratch)) continue;

      carSortScratch.push({ rig, distSq });
    }

    carSortScratch.sort((a, b) => a.distSq - b.distSq);
    const limit = Math.min(4, carSortScratch.length);
    for (let i = 0; i < limit; i++) {
      out.push(carSortScratch[i].rig);
    }
  };

  return {
    rootGroup,
    shadowVolumeRoot,
    activeBlocks,
    updateAroundPlayer,
    cullBlocks,
    updateHotelDoors,
    getVisibleHotelDoors,
    getSurfaceOccluders,
    getUndergroundOccluders,
    getVisibleHotelInteriorOccluders,
    getVisibleHotelInteriorLights,
    getVisibleShoreLights,
    getVisibleCarHeadlights,
    getCollidersNear,
    getGroundHeightAt,
    getActiveSubwayZones,
    getAllArtifacts,
    getAllLightAnchors,
    getSkyObstacles,
    getOpenPlazas,
    isHotelInteriorVisible,
    getBlockAt,
    findNearestHotelEntrance,
    findNearestSubwayEntrance,
    dispose: () => {
      for (const rec of activeBlocks.values()) {
        disposeBlockRecord(rec);
      }
      activeBlocks.clear();
      rebuildCaches();
      titanicHarbor.dispose();
      sharedGeos.forEach((g) => g.dispose());
      sharedMats.forEach((m) => m.dispose());
      sharedTexs.forEach((t) => t.dispose());
      redSigMat.dispose();
      greenSigMat.dispose();
      carLampMat.dispose();
      shadowPlaceholderMat.dispose();
    },
  };
}
