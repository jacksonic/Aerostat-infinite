import * as THREE from 'three';
import {
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
  StaticOccluderRecord,
  WorldLadder,
} from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  buildStaticShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
  createExtrudedPolygonOccluderTemplate,
  createTriangularPrismOccluderTemplate,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  INDUSTRIAL_PIER_CENTER_X,
  INDUSTRIAL_PIER_DECK_Y,
  INDUSTRIAL_PIER_MAX_X,
  INDUSTRIAL_PIER_MAX_Z,
  INDUSTRIAL_PIER_MIN_X,
  INDUSTRIAL_PIER_MIN_Z,
  INDUSTRIAL_RAIL_WORLD_X,
  INDUSTRIAL_SHIP_CENTER_X,
  INDUSTRIAL_SHIP_CENTER_Z,
  INDUSTRIAL_SHIP_HALF_BEAM,
  INDUSTRIAL_SHIP_HALF_LEN,
  INDUSTRIAL_YARD_MIN_BZ,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
} from './shared';
import { WATER_LEVEL_Y } from './titanic';

export const INDUSTRIAL_VIADUCT_NORTH_Z = -594.0; // Ground-level coal siding north buffer inside bz = -8
export const INDUSTRIAL_VIADUCT_SOUTH_Z = INDUSTRIAL_PIER_MAX_Z - 3.5; // 441.5 (Pierhead buffer stop)
export const INDUSTRIAL_COAL_GROUND_Y = 0.25; // Ground-level coal heap loading siding
export const INDUSTRIAL_VIADUCT_COMPLEX_Y = 10.6; // Elevated steel viaduct across foundry & warehouses
export const INDUSTRIAL_VIADUCT_PIER_Y = 13.8; // Pier 84 ore-dumping high-line above ship holds
export const INDUSTRIAL_COAL_LOADER_Z = -540.0; // Overhead conveyor tipple center in bz = -8

export const INDUSTRIAL_SHIP_DECK_Y = 9.2;
export const INDUSTRIAL_SHIP_HOLD_FLOOR_Y = 3.2;
export const INDUSTRIAL_SHIP_FORECASTLE_Y = 11.4;
export const INDUSTRIAL_SHIP_BRIDGE_Y = 21.0;

// 8 bulk cargo holds spaced every 24m along the Titanic-sized bulk hauler & matching pier dumping chutes
export const INDUSTRIAL_HOLD_ZS: readonly number[] = [166, 190, 214, 238, 262, 286, 310, 334];

const Z_SHUNT_RAMP_START = -534.0;
const Z_SHUNT_RAMP_END = -394.0; // 140m smooth C1 shunting ramp climbing 0.25m -> 10.6m
const Z_PIER_RAMP_START = -35.0;
const Z_PIER_RAMP_END = INDUSTRIAL_PIER_MIN_Z; // 105.0

/** Smooth C1 rail-top Y elevation from the ground-level Coal Heap siding up the shunting ramp and out along Pier 84. */
export function evalIndustrialRailY(wz: number): number {
  if (wz <= Z_SHUNT_RAMP_START) return INDUSTRIAL_COAL_GROUND_Y;
  if (wz < Z_SHUNT_RAMP_END) {
    const t = (wz - Z_SHUNT_RAMP_START) / (Z_SHUNT_RAMP_END - Z_SHUNT_RAMP_START);
    const s = 0.5 - 0.5 * Math.cos(Math.PI * t);
    return INDUSTRIAL_COAL_GROUND_Y + (INDUSTRIAL_VIADUCT_COMPLEX_Y - INDUSTRIAL_COAL_GROUND_Y) * s;
  }
  if (wz <= Z_PIER_RAMP_START) return INDUSTRIAL_VIADUCT_COMPLEX_Y;
  if (wz < Z_PIER_RAMP_END) {
    const t = (wz - Z_PIER_RAMP_START) / (Z_PIER_RAMP_END - Z_PIER_RAMP_START);
    const s = 0.5 - 0.5 * Math.cos(Math.PI * t);
    return INDUSTRIAL_VIADUCT_COMPLEX_Y + (INDUSTRIAL_VIADUCT_PIER_Y - INDUSTRIAL_VIADUCT_COMPLEX_Y) * s;
  }
  return INDUSTRIAL_VIADUCT_PIER_Y;
}

/** Rail slope dy/dz at world Z for pitching coal hoppers & switcher smoothly up both grades. */
export function evalIndustrialRailSlope(wz: number): number {
  if (wz > Z_SHUNT_RAMP_START && wz < Z_SHUNT_RAMP_END) {
    const span = Z_SHUNT_RAMP_END - Z_SHUNT_RAMP_START;
    const t = (wz - Z_SHUNT_RAMP_START) / span;
    return ((INDUSTRIAL_VIADUCT_COMPLEX_Y - INDUSTRIAL_COAL_GROUND_Y) * 0.5 * Math.PI * Math.sin(Math.PI * t)) / span;
  }
  if (wz > Z_PIER_RAMP_START && wz < Z_PIER_RAMP_END) {
    const span = Z_PIER_RAMP_END - Z_PIER_RAMP_START;
    const t = (wz - Z_PIER_RAMP_START) / span;
    return ((INDUSTRIAL_VIADUCT_PIER_Y - INDUSTRIAL_VIADUCT_COMPLEX_Y) * 0.5 * Math.PI * Math.sin(Math.PI * t)) / span;
  }
  return 0;
}

export type IndustrialTrainPhase =
  | 'CONVEYOR_LOADING'
  | 'SHUNT_TO_PIER'
  | 'DUMPING_INTO_SHIP'
  | 'RETURN_TO_COAL_HEAP';

export interface IndustrialHopperCandidate {
  hopperIdx: number;
  distance: number;
  carZ: number;
  carY: number;
}

export interface IndustrialHopperRiderState {
  hopperIdx: number;
  phase: IndustrialTrainPhase;
  statusLabel: string;
  carZ: number;
  carY: number;
  loadFrac: number;
  /** Non-null the moment this hopper car opens its bottom gate over a Bulk Hauler hold chute! */
  dumpHoldIdx: number | null;
  canExitSafely: boolean;
}

export interface IndustrialPierSystem {
  group: THREE.Group;
  shadowVolumeMesh: THREE.Mesh;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  lightAnchors: LightAnchor[];
  surfaceOccluders: StaticOccluderRecord[];
  shoreLights: ConeLightData[];
  ladders: WorldLadder[];
  isNearComplex: () => boolean;
  getGroundHeightAt: (x: number, z: number, currentFootY?: number) => number | null;
  getLocationLabel: (x: number, y: number, z: number) => string | null;
  findBoardableHopperNear: (
    px: number,
    footY: number,
    pz: number,
    maxDist?: number
  ) => IndustrialHopperCandidate | null;
  isWalkInBoardable: (
    px: number,
    footY: number,
    pz: number
  ) => IndustrialHopperCandidate | null;
  getLoadingStationPrompt: (px: number, footY: number, pz: number) => string | null;
  getHopperRiderState: (
    hopperIdx: number,
    relX: number,
    relZ: number,
    outEyePos: THREE.Vector3
  ) => IndustrialHopperRiderState | null;
  getHopperExitWorldPos: (hopperIdx: number, outPos: THREE.Vector3) => boolean;
  evalDumpChutePosition: (
    holdIdx: number,
    t: number,
    startEyePos: THREE.Vector3,
    outPos: THREE.Vector3
  ) => { landX: number; landY: number; landZ: number };
  setSpecularEnabled: (enabled: boolean) => void;
  update: (
    playerPos: THREE.Vector3,
    shadowVolumesEnabled: boolean,
    elapsed: number,
    flightMode?: boolean
  ) => void;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  appendDynamicShadowOccluders: DynamicTrainOccluderAppender;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

export function createIndustrialPierSystem(mats: MaterialLibrary): IndustrialPierSystem {
  const rootGroup = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const localMats: THREE.Material[] = [];
  const localTexs: THREE.Texture[] = [];

  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    localMats.push(m);
    return m;
  };
  const regTex = <T extends THREE.Texture>(t: T): T => {
    localTexs.push(t);
    return t;
  };

  // --- Materials (dimmed atmospheric industrial emissives) ---
  const createSignMat = (
    text: string,
    sub: string,
    bgHex = '#1f2329',
    fgHex = '#e6dec8',
    w = 512,
    h = 128
  ): THREE.MeshStandardMaterial => {
    const [canvas, c] = makeCanvas(w, h);
    c.fillStyle = bgHex;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#8a4226';
    c.lineWidth = 6;
    c.strokeRect(5, 5, w - 10, h - 10);
    c.strokeStyle = 'rgba(232,223,200,0.35)';
    c.lineWidth = 1.5;
    c.strokeRect(12, 12, w - 24, h - 24);
    c.fillStyle = fgHex;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `bold ${Math.round(h * 0.34)}px "Cinzel", Georgia, serif`;
    c.fillText(text, w * 0.5, sub ? h * 0.38 : h * 0.52, w - 40);
    if (sub) {
      c.fillStyle = '#d0c4ab';
      c.font = `600 ${Math.round(h * 0.17)}px sans-serif`;
      c.fillText(sub, w * 0.5, h * 0.74, w - 40);
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return regMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.68,
        metalness: 0.14,
        emissive: 0x453928,
        emissiveMap: tex,
        emissiveIntensity: 0.3,
      })
    );
  };

  const pierDeckMat = regMat(mats.sootConcrete.clone());
  const pierTimberMat = regMat(mats.weatheredWood.clone());
  const steelDarkMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x2d333b, roughness: 0.7, metalness: 0.54 })
  );
  const steelRustMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x58372a, roughness: 0.8, metalness: 0.42 })
  );
  const railSteelMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x868f99, roughness: 0.44, metalness: 0.76 })
  );
  const shipHullBlackMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.74, metalness: 0.36 })
  );
  const shipHullRedMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x66201a, roughness: 0.78, metalness: 0.24 })
  );
  const shipDeckMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x42464b, roughness: 0.86, metalness: 0.26 })
  );
  const shipHoldFloorMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x26292d, roughness: 0.88, metalness: 0.38 })
  );
  const shipSuperMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xbdb6a6, roughness: 0.76, metalness: 0.12 })
  );
  const shipFunnelBandMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x862b1f, roughness: 0.7, metalness: 0.22 })
  );
  const shipCoamingMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x373c43, roughness: 0.76, metalness: 0.42 })
  );
  const coalMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: 0.96, metalness: 0.08 })
  );
  const ironOreMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x632e1e, roughness: 0.94, metalness: 0.14 })
  );
  const safetyYellowMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xb88928, roughness: 0.68, metalness: 0.25 })
  );
  const warmWinMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9b87a,
      emissive: 0xd99236,
      emissiveIntensity: 0.56,
      roughness: 0.36,
      metalness: 0.0,
    })
  );
  const navRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xd92a20 }));
  const navGreenMat = regMat(new THREE.MeshBasicMaterial({ color: 0x24c45c }));
  const amberBeaconMat = regMat(new THREE.MeshBasicMaterial({ color: 0xd98a1e }));
  const locoBodyMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x24272c, roughness: 0.64, metalness: 0.52 })
  );
  const locoTrimMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x822f20, roughness: 0.7, metalness: 0.34 })
  );
  const hopperBodyMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x483128, roughness: 0.8, metalness: 0.38 })
  );
  const beltRubberMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.92, metalness: 0.06 })
  );
  const oreStreamMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x241d19, roughness: 0.94, metalness: 0.08 })
  );
  const dustPlumeMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x524a42,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    })
  );

  const shipNameMat = createSignMat('SS METROPOLIS TITAN', 'METROPOLIS ORE LINE', '#1a1e24', '#e8dfc8', 512, 128);
  const pierSignMat = createSignMat('PIER 84 · ORE TERMINAL', 'METROPOLIS IRON & STEEL', '#22262d', '#e8dfc8', 512, 128);
  const coalSignMat = createSignMat('COAL HEAP · LOADER', 'PRESS E TO RIDE COAL TRAIN', '#23201d', '#e8dfc8', 512, 128);

  // Marine cabin, wheelhouse bridge & ship exterior detail materials
  const brassMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xc9a34c, roughness: 0.28, metalness: 0.8 })
  );
  const mahoganyMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x4d2616, roughness: 0.46, metalness: 0.08 })
  );
  const cabinFloorMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.62, metalness: 0.06 })
  );
  const cabinWallMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xc7c0b0, roughness: 0.78, metalness: 0.08 })
  );
  const bunkWoolMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x24364a, roughness: 0.92, metalness: 0.02 })
  );
  const pillowMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.88, metalness: 0.02 })
  );
  const lifeRingMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xc43b24, roughness: 0.72, metalness: 0.05 })
  );
  const ventThroatMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x8f241c, roughness: 0.74, metalness: 0.1 })
  );
  const bridgeGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8db3c8,
      roughness: 0.15,
      metalness: 0.25,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    })
  );
  const galleyFireMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9561a,
      emissive: new THREE.Color(0xc9420e),
      emissiveIntensity: 1.3,
      roughness: 0.5,
    })
  );
  const gaugeGlowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x90d084,
      emissive: new THREE.Color(0x5da858),
      emissiveIntensity: 0.75,
      roughness: 0.4,
    })
  );

  // Nautical Harbor Chart canvas texture for the Navigation Bridge chart table
  const chartMat = (() => {
    const [c, ctx] = makeCanvas(512, 256);
    ctx.fillStyle = '#ddd2b4';
    ctx.fillRect(0, 0, 512, 256);
    // Faint latitude/longitude chart grid
    ctx.strokeStyle = 'rgba(72, 62, 46, 0.28)';
    ctx.lineWidth = 1;
    for (let x = 32; x < 512; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 12);
      ctx.lineTo(x, 244);
      ctx.stroke();
    }
    for (let y = 32; y < 256; y += 44) {
      ctx.beginPath();
      ctx.moveTo(12, y);
      ctx.lineTo(500, y);
      ctx.stroke();
    }
    // Coastline & Pier 84 contour
    ctx.fillStyle = '#c5b894';
    ctx.fillRect(14, 14, 484, 72);
    ctx.fillStyle = '#a89c7c';
    ctx.fillRect(216, 86, 22, 68);
    ctx.strokeStyle = '#33485c';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(14, 86);
    ctx.lineTo(498, 86);
    ctx.stroke();
    // Dashed shipping channel route
    ctx.strokeStyle = '#9c2d24';
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(192, 124);
    ctx.lineTo(192, 210);
    ctx.lineTo(395, 228);
    ctx.stroke();
    ctx.setLineDash([]);
    // Compass rose
    ctx.strokeStyle = '#2d3a46';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(412, 148, 34, 0, Math.PI * 2);
    ctx.stroke();
    for (let a = 0; a < 8; a++) {
      const ang = (a * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(412, 148);
      ctx.lineTo(412 + Math.cos(ang) * 32, 148 + Math.sin(ang) * 32);
      ctx.stroke();
    }
    ctx.fillStyle = '#25211c';
    ctx.font = 'bold 18px Georgia, serif';
    ctx.fillText('METROPOLIS HARBOR · PIER 84', 28, 44);
    ctx.font = '13px monospace';
    ctx.fillText('BULK ORE CHANNEL · SOUNDINGS IN FATHOMS', 28, 66);
    ctx.strokeStyle = '#4a3d2a';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, 496, 240);
    const tex = regTex(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.04 }));
  })();

  // Brass Chadburn Engine-Order Telegraph Dial canvas texture
  const telegraphDialMat = (() => {
    const [c, ctx] = makeCanvas(128, 128);
    ctx.fillStyle = '#1e1a14';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#ebe2c6';
    ctx.beginPath();
    ctx.arc(64, 64, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#b48d3c';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = '#2a241c';
    ctx.lineWidth = 2;
    for (let a = 0; a < 8; a++) {
      const ang = (a * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(64, 64);
      ctx.lineTo(64 + Math.cos(ang) * 48, 64 + Math.sin(ang) * 48);
      ctx.stroke();
    }
    ctx.fillStyle = '#8b1e16';
    ctx.beginPath();
    ctx.arc(64, 64, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1c1814';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('FULL', 64, 24);
    ctx.fillText('STOP', 64, 110);
    const tex = regTex(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissive: new THREE.Color(0x524228),
        emissiveIntensity: 0.35,
        roughness: 0.45,
        metalness: 0.2,
      })
    );
  })();

  const colliders: CollisionBox[] = [];
  const skyObstacles: CollisionBox[] = [];
  const lightAnchors: LightAnchor[] = [];
  const staticCasters: StaticShadowCaster[] = [];
  const floors: HotelFloorSlab[] = [];
  const stairs: HotelStairFlight[] = [];
  const ladders: WorldLadder[] = [];

  const bakeGroup = new THREE.Group();
  const tmpGeos: THREE.BufferGeometry[] = [];
  const shadowDummy = new THREE.Object3D();
  shadowDummy.rotation.order = 'YXZ';

  const pushBoxCaster = (
    wx: number,
    wy: number,
    wz: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    shadowDummy.position.set(wx, wy, wz);
    shadowDummy.rotation.set(rx, ry, rz);
    shadowDummy.scale.set(w, h, d);
    shadowDummy.updateMatrix();
    staticCasters.push({ template: UNIT_BOX_OCCLUDER, matrix: shadowDummy.matrix.clone() });
  };

  const pushTemplateCaster = (
    template: ReturnType<typeof createClosedPrismOccluderTemplate>,
    wx: number,
    wy: number,
    wz: number,
    sx = 1,
    sy = 1,
    sz = 1,
    ry = 0
  ) => {
    shadowDummy.position.set(wx, wy, wz);
    shadowDummy.rotation.set(0, ry, 0);
    shadowDummy.scale.set(sx, sy, sz);
    shadowDummy.updateMatrix();
    staticCasters.push({ template, matrix: shadowDummy.matrix.clone() });
  };

  const addBox = (
    w: number,
    h: number,
    d: number,
    wx: number,
    wy: number,
    wz: number,
    mat: THREE.Material,
    refU = 14,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, refU);
    tmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(wx, wy, wz);
    m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    bakeGroup.add(m);
  };

  // Unit-UV box helper (0..1 per face) for non-tiling pier/ship signage, charts & instrument dials
  const addSignBox = (
    w: number,
    h: number,
    d: number,
    wx: number,
    wy: number,
    wz: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    tmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(wx, wy, wz);
    m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    bakeGroup.add(m);
  };

  const addCyl = (
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    wx: number,
    wy: number,
    wz: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    tmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(wx, wy, wz);
    m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    bakeGroup.add(m);
  };

  /** Builds detailed flat or sloped industrial/maritime railings with top rail, mid-rail, toe-board, stanchion posts & optional stepped colliders. */
  const addDetailedRailing = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    opts?: {
      railH?: number;
      postStep?: number;
      postMat?: THREE.Material;
      topMat?: THREE.Material;
      midMat?: THREE.Material;
      toeBoard?: boolean;
      addCollider?: boolean;
      colliderHalfThick?: number;
      colliderMinYOffset?: number;
      finialMat?: THREE.Material;
    }
  ) => {
    const isAlongZ = Math.abs(bz - az) >= Math.abs(bx - ax);
    // Normalize endpoint order so z1 >= z0 (when along Z) or x1 >= x0 (when along X) for exact Three.js pitch sign!
    let x0 = ax;
    let y0 = ay;
    let z0 = az;
    let x1 = bx;
    let y1 = by;
    let z1 = bz;
    if ((isAlongZ && z1 < z0) || (!isAlongZ && x1 < x0)) {
      x0 = bx;
      y0 = by;
      z0 = bz;
      x1 = ax;
      y1 = ay;
      z1 = az;
    }
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const horizLen = Math.hypot(dx, dz);
    if (horizLen < 0.25) return;
    const totalLen = Math.hypot(horizLen, dy);
    const railH = opts?.railH ?? 1.04;
    const postStep = opts?.postStep ?? 2.1;
    const postMat = opts?.postMat ?? steelDarkMat;
    const topMat = opts?.topMat ?? safetyYellowMat;
    const midMat = opts?.midMat ?? postMat;
    const rx = isAlongZ ? -Math.atan2(dy, dz) : 0;
    const rz = isAlongZ ? 0 : Math.atan2(dy, dx);
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const mz = (z0 + z1) * 0.5;

    const emitBar = (thick: number, height: number, yOff: number, mat: THREE.Material) => {
      addBox(
        isAlongZ ? thick : totalLen,
        height,
        isAlongZ ? totalLen : thick,
        mx,
        my + yOff,
        mz,
        mat,
        8,
        rx,
        0,
        rz
      );
    };
    emitBar(0.09, 0.08, railH, topMat);
    emitBar(0.065, 0.06, railH * 0.52, midMat);
    if (opts?.toeBoard !== false) {
      emitBar(0.055, 0.14, 0.09, postMat);
    }

    const postCount = Math.max(2, Math.ceil(horizLen / postStep) + 1);
    for (let pi = 0; pi < postCount; pi++) {
      const t = postCount === 1 ? 0 : pi / (postCount - 1);
      const px = THREE.MathUtils.lerp(x0, x1, t);
      const py = THREE.MathUtils.lerp(y0, y1, t);
      const pz = THREE.MathUtils.lerp(z0, z1, t);
      const isEnd = pi === 0 || pi === postCount - 1;
      const pSize = isEnd && opts?.finialMat ? 0.11 : 0.08;
      addBox(pSize, railH, pSize, px, py + railH * 0.5, pz, postMat, 4);
      if (isEnd && opts?.finialMat) {
        addCyl(0.065, 0.065, 0.11, 8, px, py + railH + 0.07, pz, opts.finialMat);
      }
    }

    if (opts?.addCollider) {
      const halfT = opts.colliderHalfThick ?? 0.14;
      const minYOff = opts.colliderMinYOffset ?? -0.2;
      const segs = Math.max(1, Math.ceil(horizLen / 5.5));
      for (let si = 0; si < segs; si++) {
        const t0 = si / segs;
        const t1 = (si + 1) / segs;
        const sx0 = THREE.MathUtils.lerp(x0, x1, t0);
        const sy0 = THREE.MathUtils.lerp(y0, y1, t0);
        const sz0 = THREE.MathUtils.lerp(z0, z1, t0);
        const sx1 = THREE.MathUtils.lerp(x0, x1, t1);
        const sy1 = THREE.MathUtils.lerp(y0, y1, t1);
        const sz1 = THREE.MathUtils.lerp(z0, z1, t1);
        colliders.push({
          minX: Math.min(sx0, sx1) - (isAlongZ ? halfT : 0.04),
          maxX: Math.max(sx0, sx1) + (isAlongZ ? halfT : 0.04),
          minZ: Math.min(sz0, sz1) - (isAlongZ ? 0.04 : halfT),
          maxZ: Math.max(sz0, sz1) + (isAlongZ ? 0.04 : halfT),
          minY: Math.min(sy0, sy1) + minYOff,
          maxY: Math.max(sy0, sy1) + railH + 0.35,
        });
      }
    }
  };

  /**
   * Builds a properly oriented stepped ship companionway flight with sloped carriage soffit,
   * twin side stringers, individual horizontal treads with anti-slip nosing, matched handrails,
   * and exact `stairs` walkability registration.
   */
  const addShipStairFlight = (spec: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    axis: 'x' | 'z';
    dir: 1 | -1;
    yLow: number;
    yHigh: number;
    isInterior?: boolean;
    steps?: number;
    leftRail?: boolean;
    rightRail?: boolean;
  }) => {
    const { minX, maxX, minZ, maxZ, axis, dir, yLow, yHigh } = spec;
    const isInt = spec.isInterior ?? false;
    const cxSt = (minX + maxX) * 0.5;
    const czSt = (minZ + maxZ) * 0.5;
    const rise = yHigh - yLow;
    const run = axis === 'z' ? maxZ - minZ : maxX - minX;
    const width = axis === 'z' ? maxX - minX : maxZ - minZ;
    const hyp = Math.hypot(run, rise);
    const angle = Math.atan2(rise, run);
    // Exact right-handed Three.js pitch:
    //   axis === 'z', dir === 1 (+Z rises) -> rx = -angle
    //   axis === 'z', dir === -1 (-Z rises) -> rx = +angle
    //   axis === 'x', dir === 1 (+X rises) -> rz = +angle
    //   axis === 'x', dir === -1 (-X rises) -> rz = -angle
    const rx = axis === 'z' ? (dir === 1 ? -angle : angle) : 0;
    const rz = axis === 'x' ? (dir === 1 ? angle : -angle) : 0;

    const carriageMat = isInt ? mahoganyMat : steelDarkMat;
    const treadMat = isInt ? cabinFloorMat : steelDarkMat;
    const nosingMat = isInt ? brassMat : safetyYellowMat;
    const postMat = isInt ? mahoganyMat : shipSuperMat;
    const topMat = isInt ? brassMat : mahoganyMat;
    const midMat = isInt ? mahoganyMat : shipSuperMat;

    // Solid carriage soffit + twin side stringer beams
    const midY = (yLow + yHigh) * 0.5;
    addBox(
      axis === 'z' ? width - 0.14 : hyp,
      0.18,
      axis === 'z' ? hyp : width - 0.14,
      cxSt,
      midY - 0.14,
      czSt,
      carriageMat,
      6,
      rx,
      0,
      rz
    );
    const strOff = width * 0.5 - 0.06;
    for (const sgn of [-1, 1]) {
      addBox(
        axis === 'z' ? 0.11 : hyp,
        0.3,
        axis === 'z' ? hyp : 0.11,
        axis === 'z' ? cxSt + sgn * strOff : cxSt,
        midY - 0.05,
        axis === 'z' ? czSt : czSt + sgn * strOff,
        carriageMat,
        6,
        rx,
        0,
        rz
      );
    }

    // Individual horizontal stair treads + gleaming front anti-slip nosing strips
    const stepCount = spec.steps ?? Math.max(8, Math.min(18, Math.round(rise / 0.28)));
    const treadRun = run / stepCount;
    for (let si = 0; si < stepCount; si++) {
      const f = (si + 0.5) / stepCount;
      const ty = THREE.MathUtils.lerp(yLow, yHigh, (si + 1) / stepCount) - 0.04;
      const tPos = dir === 1 ? f : 1 - f;
      const tx = axis === 'x' ? THREE.MathUtils.lerp(minX, maxX, tPos) : cxSt;
      const tz = axis === 'z' ? THREE.MathUtils.lerp(minZ, maxZ, tPos) : czSt;
      addBox(
        axis === 'z' ? width - 0.16 : treadRun + 0.06,
        0.07,
        axis === 'z' ? treadRun + 0.06 : width - 0.16,
        tx,
        ty,
        tz,
        treadMat,
        4
      );
      const noseLead = -dir * (treadRun * 0.48);
      addBox(
        axis === 'z' ? width - 0.2 : 0.05,
        0.03,
        axis === 'z' ? 0.05 : width - 0.2,
        axis === 'x' ? tx + noseLead : tx,
        ty + 0.035,
        axis === 'z' ? tz + noseLead : tz,
        nosingMat,
        2
      );
    }

    // Organized paired handrails (visual guides along stringers, zero shoulder-snag colliders inside stair width)
    const railH = isInt ? 0.96 : 1.02;
    const yStart = dir === 1 ? yLow : yHigh;
    const yEnd = dir === 1 ? yHigh : yLow;
    if (spec.leftRail !== false) {
      if (axis === 'z') {
        addDetailedRailing(minX + 0.06, yStart, minZ, minX + 0.06, yEnd, maxZ, {
          railH,
          postStep: 1.6,
          postMat,
          topMat,
          midMat,
          toeBoard: false,
          finialMat: isInt ? brassMat : undefined,
        });
      } else {
        addDetailedRailing(minX, yStart, minZ + 0.06, maxX, yEnd, minZ + 0.06, {
          railH,
          postStep: 1.6,
          postMat,
          topMat,
          midMat,
          toeBoard: false,
          finialMat: isInt ? brassMat : undefined,
        });
      }
    }
    if (spec.rightRail !== false) {
      if (axis === 'z') {
        addDetailedRailing(maxX - 0.06, yStart, minZ, maxX - 0.06, yEnd, maxZ, {
          railH,
          postStep: 1.6,
          postMat,
          topMat,
          midMat,
          toeBoard: false,
          finialMat: isInt ? brassMat : undefined,
        });
      } else {
        addDetailedRailing(minX, yStart, maxZ - 0.06, maxX, yEnd, maxZ - 0.06, {
          railH,
          postStep: 1.6,
          postMat,
          topMat,
          midMat,
          toeBoard: false,
          finialMat: isInt ? brassMat : undefined,
        });
      }
    }

    stairs.push({ minX, maxX, minZ, maxZ, axis, dir, yLow, yHigh });
  };

  /** Builds a rectangular deck/ceiling slab with a clean rectangular stairwell opening cut out visually and in `floors`. */
  const addSlabWithOpening = (
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    topY: number,
    thick: number,
    hx0: number,
    hx1: number,
    hz0: number,
    hz1: number,
    mat: THREE.Material,
    registerFloorY?: number,
    castShadow = false
  ) => {
    const emitStrip = (sx0: number, sx1: number, sz0: number, sz1: number) => {
      const w = sx1 - sx0;
      const d = sz1 - sz0;
      if (w <= 0.15 || d <= 0.15) return;
      const mx = (sx0 + sx1) * 0.5;
      const mz = (sz0 + sz1) * 0.5;
      addBox(w, thick, d, mx, topY - thick * 0.5, mz, mat, 10);
      if (castShadow) pushBoxCaster(mx, topY - thick * 0.5, mz, w, thick, d);
      if (registerFloorY !== undefined) {
        floors.push({ minX: sx0, maxX: sx1, minZ: sz0, maxZ: sz1, y: registerFloorY });
      }
    };
    // North strip, South strip, West flanking strip, East flanking strip
    emitStrip(minX, maxX, minZ, hz0);
    emitStrip(minX, maxX, hz1, maxZ);
    emitStrip(minX, hx0, hz0, hz1);
    emitStrip(hx1, maxX, hz0, hz1);
  };

  const cyl8Occluder = createClosedPrismOccluderTemplate(1.0, 1.0, 1.0, 8);
  const cyl10Occluder = createClosedPrismOccluderTemplate(1.0, 1.0, 1.0, 10);
  const triPrismOccluder = createTriangularPrismOccluderTemplate();

  const unitTriGeo = (() => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.5, -0.5);
    shape.lineTo(0.5, -0.5);
    shape.lineTo(0.0, 0.5);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false });
    g.translate(0, 0, -0.5);
    g.computeVertexNormals();
    return regGeo(g);
  })();

  const railX = INDUSTRIAL_RAIL_WORLD_X; // -2035.5
  const railHalfGauge = 0.72;
  const girderHalfSep = 1.65;

  // ===========================================================================
  // 1. GROUND-LEVEL COAL HEAP, ANIMATED BELT CONVEYOR LOADER & BOARDING PLATFORM
  //    Located in North Storage Yard (bz = -8, z ∈ [-594, -530])!
  // ===========================================================================
  const loaderZ = INDUSTRIAL_COAL_LOADER_Z; // -540.0
  // Colossal Coal Heap immediately west of the ground-level siding (x ∈ [-2058.5, -2041.5], z ∈ [-580, -536])
  const heapX = -2050.2;
  const heapZ = -558.0;
  const heapW = 16.5;
  const heapH = 9.4;
  const heapD = 40.0;
  const coalHeapMesh = new THREE.Mesh(unitTriGeo, coalMat);
  coalHeapMesh.position.set(heapX, 0.14 + heapH * 0.5, heapZ);
  coalHeapMesh.scale.set(heapW, heapH, heapD);
  coalHeapMesh.receiveShadow = true;
  bakeGroup.add(coalHeapMesh);
  pushTemplateCaster(triPrismOccluder, heapX, 0.14 + heapH * 0.5, heapZ, heapW, heapH, heapD);
  colliders.push({
    minX: heapX - heapW * 0.45,
    maxX: heapX + heapW * 0.45,
    minZ: heapZ - heapD * 0.48,
    maxZ: heapZ + heapD * 0.48,
    minY: 0,
    maxY: heapH + 0.4,
  });

  // Ground-level Coal Reclaimer Pit & Inclined Steel Belt Conveyor climbing from Coal Heap up into Overhead Tipple!
  // Spans x = -2044.8 (y = 1.2m) -> x = -2035.5 (y = 7.4m) at z = loaderZ (-540.0)
  addBox(4.2, 2.2, 5.2, -2044.8, 1.24, loaderZ, steelRustMat, 6);
  pushBoxCaster(-2044.8, 1.24, loaderZ, 4.2, 2.2, 5.2);
  const convStartX = -2044.6;
  const convStartY = 1.6;
  const convEndX = railX; // -2035.5
  const convEndY = 7.5;
  const convDx = convEndX - convStartX; // +9.1
  const convDy = convEndY - convStartY; // +5.9
  const convLen = Math.hypot(convDx, convDy);
  const convAngleZ = Math.atan2(convDy, convDx);
  const convMidX = (convStartX + convEndX) * 0.5;
  const convMidY = (convStartY + convEndY) * 0.5;
  // Steel conveyor trough frame, dark rubber belt, side guards & support bents
  addBox(convLen + 0.8, 0.55, 2.3, convMidX, convMidY - 0.15, loaderZ, steelDarkMat, 8, 0, 0, convAngleZ);
  addBox(convLen + 0.4, 0.16, 1.65, convMidX, convMidY + 0.18, loaderZ, beltRubberMat, 6, 0, 0, convAngleZ);
  addBox(convLen + 0.8, 0.72, 0.18, convMidX, convMidY + 0.32, loaderZ - 1.08, safetyYellowMat, 6, 0, 0, convAngleZ);
  addBox(convLen + 0.8, 0.72, 0.18, convMidX, convMidY + 0.32, loaderZ + 1.08, safetyYellowMat, 6, 0, 0, convAngleZ);
  pushBoxCaster(convMidX, convMidY, loaderZ, convLen, 0.9, 2.3, 0, 0, convAngleZ);
  // Support bents under conveyor
  addBox(0.45, 4.6, 2.2, -2040.2, 2.4, loaderZ, steelDarkMat, 4);

  // Overhead Steel Coal-Loading Tipple / Surge Hopper straddling the ground-level tracks & boarding platform at z = loaderZ (-540.0)
  // Leaves generous vertical clearance y < 5.2m for the 4.2m locomotive & 3.4m coal hoppers, and keeps the platform edge 100% open!
  addBox(5.6, 3.6, 7.6, railX, 7.6, loaderZ, steelRustMat, 8);
  addBox(9.8, 1.1, 7.4, railX + 1.8, 8.65, loaderZ, steelDarkMat, 8);
  addBox(2.6, 1.35, 3.2, railX, 5.45, loaderZ, steelDarkMat, 4); // Tapered discharge nozzle at y = 4.78..6.12m
  pushBoxCaster(railX, 7.4, loaderZ, 5.6, 3.9, 7.6);
  // 4 Steel portal legs flanking tracks (west at railX - 2.95) & boarding platform (east at railX + 6.45)
  for (const sx of [-2.95, 6.45]) {
    for (const sz of [-3.4, 3.4]) {
      addBox(0.55, 9.1, 0.55, railX + sx, 4.69, loaderZ + sz, steelDarkMat, 4);
      pushBoxCaster(railX + sx, 4.69, loaderZ + sz, 0.55, 9.1, 0.55);
      colliders.push({
        minX: railX + sx - 0.35,
        maxX: railX + sx + 0.35,
        minZ: loaderZ + sz - 0.35,
        maxZ: loaderZ + sz + 0.35,
        minY: 0,
        maxY: 9.2,
      });
    }
  }
  // Bold Coal Loader Sign facing East toward the yard
  addSignBox(0.18, 1.9, 7.2, railX + 6.72, 7.8, loaderZ, coalSignMat);
  // Dim overhead loading lamp under tipple
  lightAnchors.push({
    worldPos: new THREE.Vector3(railX + 2.2, 5.5, loaderZ),
    color: 0xd9a868,
    baseIntensity: 0.42,
    distance: 20,
    decay: 1.9,
    phase: 0.4,
    isUnderground: false,
  });

  // Walkable Ground-Level Coal Train Boarding Platform on East side of siding (x ∈ [-2032.8, -2029.6], z ∈ [-584, -534], y = 1.05m)
  const coalPlatY = 1.05;
  addBox(3.2, coalPlatY - 0.14, 50.0, -2031.2, 0.14 + (coalPlatY - 0.14) * 0.5, -559.0, pierTimberMat, 10);
  addBox(0.18, 0.08, 50.0, -2032.71, coalPlatY + 0.03, -559.0, safetyYellowMat, 8); // Yellow platform edge strip
  pushBoxCaster(-2031.2, 0.6, -559.0, 3.2, 0.92, 50.0);
  floors.push({ minX: -2032.8, maxX: -2029.6, minZ: -584.0, maxZ: -534.0, y: coalPlatY });
  // North & South access ramps down to yard ground (y = 0.14m)
  addBox(3.2, 0.22, 4.6, -2031.2, 0.55, -586.25, pierTimberMat, 6, -0.2, 0, 0);
  stairs.push({ minX: -2032.8, maxX: -2029.6, minZ: -588.5, maxZ: -584.0, axis: 'z', dir: 1, yLow: 0.14, yHigh: coalPlatY });
  addBox(3.2, 0.22, 4.6, -2031.2, 0.55, -531.75, pierTimberMat, 6, 0.2, 0, 0);
  stairs.push({ minX: -2032.8, maxX: -2029.6, minZ: -534.0, maxZ: -529.5, axis: 'z', dir: -1, yLow: 0.14, yHigh: coalPlatY });

  // Heavy North Buffer Stop at ground siding end (z = -593.5)
  addBox(3.2, 1.4, 1.2, railX, INDUSTRIAL_COAL_GROUND_Y + 0.7, -593.5, safetyYellowMat, 4);
  pushBoxCaster(railX, INDUSTRIAL_COAL_GROUND_Y + 0.7, -593.5, 3.2, 1.4, 1.2);
  colliders.push({
    minX: railX - 1.7,
    maxX: railX + 1.7,
    minZ: -594.2,
    maxZ: -592.8,
    minY: 0,
    maxY: 1.9,
  });

  // Animated Moving Coal Lumps riding up the inclined conveyor belt + Vertical Loading Cascade!
  const convChunkGeo = regGeo(new THREE.DodecahedronGeometry(0.46, 0));
  const convChunks: THREE.Mesh[] = [];
  const NUM_CONV_CHUNKS = 14;
  for (let i = 0; i < NUM_CONV_CHUNKS; i++) {
    const cm = new THREE.Mesh(convChunkGeo, coalMat);
    rootGroup.add(cm);
    convChunks.push(cm);
  }
  const coalPourStream = new THREE.Mesh(
    regGeo(new THREE.CylinderGeometry(0.55, 0.92, 3.1, 7)),
    coalMat
  );
  coalPourStream.position.set(railX, 3.55, loaderZ);
  coalPourStream.visible = false;
  rootGroup.add(coalPourStream);

  // ===========================================================================
  // 2. LONG INDUSTRIAL PIER (340m long × 24m wide: x ∈ [-2042, -2018], z ∈ [105, 445])
  //    Clean concrete + steel-plate seawall entrance ramp (z = 104.8..107.8), zero Z-fighting!
  // ===========================================================================
  const pierRampEndZ = INDUSTRIAL_PIER_MIN_Z + 2.8; // 107.8
  const pierFlatLen = INDUSTRIAL_PIER_MAX_Z - pierRampEndZ; // 337.2m
  const pierFlatMidZ = (pierRampEndZ + INDUSTRIAL_PIER_MAX_Z) * 0.5;
  const pierLen = INDUSTRIAL_PIER_MAX_Z - INDUSTRIAL_PIER_MIN_Z; // 340.0m
  const pierMidZ = (INDUSTRIAL_PIER_MIN_Z + INDUSTRIAL_PIER_MAX_Z) * 0.5; // 275.0
  const pierW = INDUSTRIAL_PIER_MAX_X - INDUSTRIAL_PIER_MIN_X; // 24.0m

  // Main flat reinforced-concrete pier deck starting cleanly at z = 107.8 (no overlap with entrance ramp!)
  addBox(pierW, 1.35, pierFlatLen, INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y - 0.675, pierFlatMidZ, pierDeckMat, 18);
  pushBoxCaster(INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y - 0.675, pierFlatMidZ, pierW, 1.35, pierFlatLen);

  // Solid seawall entrance ramp apron (z = 104.8 -> 107.8, rising smoothly 0.14m -> 0.25m!)
  const entLen = 3.0;
  const entRise = INDUSTRIAL_PIER_DECK_Y - 0.14;
  const entPitch = -Math.atan2(entRise, entLen);
  addBox(pierW, 1.24, entLen, INDUSTRIAL_PIER_CENTER_X, -0.48, INDUSTRIAL_PIER_MIN_Z + 1.3, pierDeckMat, 12);
  addBox(pierW - 0.4, 0.14, Math.hypot(entLen, entRise) + 0.08, INDUSTRIAL_PIER_CENTER_X, 0.125, INDUSTRIAL_PIER_MIN_Z + 1.3, pierTimberMat, 8, entPitch, 0, 0);
  // Heavy concrete seawall wing abutments & yellow/black entrance wheel-guard curbs flanking the ramp!
  for (const sgn of [-1, 1]) {
    const wxAbut = INDUSTRIAL_PIER_CENTER_X + sgn * (pierW * 0.5 - 0.35);
    addBox(0.75, 0.48, 3.2, wxAbut, 0.38, INDUSTRIAL_PIER_MIN_Z + 1.4, safetyYellowMat, 6);
    addCyl(0.28, 0.32, 1.15, 8, wxAbut, 0.72, INDUSTRIAL_PIER_MIN_Z + 0.2, steelDarkMat);
    addCyl(0.3, 0.3, 0.14, 8, wxAbut, 1.26, INDUSTRIAL_PIER_MIN_Z + 0.2, safetyYellowMat);
  }
  pushBoxCaster(INDUSTRIAL_PIER_CENTER_X, -0.42, INDUSTRIAL_PIER_MIN_Z + 1.3, pierW, 1.35, entLen);
  floors.push({
    minX: INDUSTRIAL_PIER_MIN_X + 0.35,
    maxX: INDUSTRIAL_PIER_MAX_X - 0.35,
    minZ: INDUSTRIAL_PIER_MIN_Z - 0.6,
    maxZ: INDUSTRIAL_PIER_MAX_Z - 0.35,
    y: INDUSTRIAL_PIER_DECK_Y,
  });

  // Heavy timber fender pilings, diagonal sway-bracing & cross-caps under Pier 84
  for (let pz = INDUSTRIAL_PIER_MIN_Z + 4; pz <= INDUSTRIAL_PIER_MAX_Z - 2; pz += 12.0) {
    for (const px of [
      INDUSTRIAL_PIER_MIN_X + 1.2,
      INDUSTRIAL_PIER_CENTER_X - 4.5,
      INDUSTRIAL_PIER_CENTER_X + 4.5,
      INDUSTRIAL_PIER_MAX_X - 1.2,
    ]) {
      addCyl(0.42, 0.48, 5.4, 6, px, -3.1, pz, pierTimberMat);
    }
    addBox(pierW - 1.4, 0.36, 0.42, INDUSTRIAL_PIER_CENTER_X, -1.25, pz, pierTimberMat, 8);
    addBox(0.45, 3.6, 0.65, INDUSTRIAL_PIER_MIN_X - 0.22, -1.3, pz, pierTimberMat, 4);
  }

  // East-side & South-end detailed pier guardrails (curb + top/mid rails + stanchions + life rings)
  addBox(0.55, 0.38, pierLen, INDUSTRIAL_PIER_MAX_X - 0.28, INDUSTRIAL_PIER_DECK_Y + 0.19, pierMidZ, safetyYellowMat, 8);
  addDetailedRailing(
    INDUSTRIAL_PIER_MAX_X - 0.28,
    INDUSTRIAL_PIER_DECK_Y + 0.18,
    INDUSTRIAL_PIER_MIN_Z + 2.8,
    INDUSTRIAL_PIER_MAX_X - 0.28,
    INDUSTRIAL_PIER_DECK_Y + 0.18,
    INDUSTRIAL_PIER_MAX_Z - 0.3,
    { railH: 1.02, postStep: 3.6, postMat: steelDarkMat, topMat: steelDarkMat, toeBoard: false, addCollider: true }
  );
  addBox(pierW, 0.42, 0.55, INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y + 0.21, INDUSTRIAL_PIER_MAX_Z - 0.28, safetyYellowMat, 8);
  addDetailedRailing(
    INDUSTRIAL_PIER_MIN_X + 0.3,
    INDUSTRIAL_PIER_DECK_Y + 0.2,
    INDUSTRIAL_PIER_MAX_Z - 0.28,
    INDUSTRIAL_PIER_MAX_X - 0.3,
    INDUSTRIAL_PIER_DECK_Y + 0.2,
    INDUSTRIAL_PIER_MAX_Z - 0.28,
    { railH: 1.02, postStep: 3.0, postMat: steelDarkMat, topMat: safetyYellowMat, toeBoard: false, addCollider: true }
  );
  // Industrial steam/water utility pipes running neatly along east pier curb + maritime life-ring stations
  addCyl(0.14, 0.14, pierFlatLen - 8.0, 6, INDUSTRIAL_PIER_MAX_X - 0.88, INDUSTRIAL_PIER_DECK_Y + 0.26, pierFlatMidZ, steelRustMat, Math.PI * 0.5, 0, 0);
  addCyl(0.09, 0.09, pierFlatLen - 8.0, 6, INDUSTRIAL_PIER_MAX_X - 1.18, INDUSTRIAL_PIER_DECK_Y + 0.18, pierFlatMidZ, steelDarkMat, Math.PI * 0.5, 0, 0);
  for (let lrz = 140; lrz <= 410; lrz += 54) {
    addCyl(0.42, 0.42, 0.14, 10, INDUSTRIAL_PIER_MAX_X - 0.46, INDUSTRIAL_PIER_DECK_Y + 0.85, lrz, lifeRingMat, 0, 0, Math.PI * 0.5);
  }

  // Continuous west-side pier mooring curb & detailed safety rail at deck level (gangways cross cleanly overhead at y = 8.5m!)
  addBox(0.5, 0.36, pierLen, INDUSTRIAL_PIER_MIN_X + 0.25, INDUSTRIAL_PIER_DECK_Y + 0.18, pierMidZ, safetyYellowMat, 8);
  addDetailedRailing(
    INDUSTRIAL_PIER_MIN_X + 0.25,
    INDUSTRIAL_PIER_DECK_Y + 0.18,
    INDUSTRIAL_PIER_MIN_Z + 2.8,
    INDUSTRIAL_PIER_MIN_X + 0.25,
    INDUSTRIAL_PIER_DECK_Y + 0.18,
    INDUSTRIAL_PIER_MAX_Z - 0.3,
    { railH: 0.96, postStep: 4.0, postMat: steelDarkMat, topMat: steelDarkMat, toeBoard: false, addCollider: true }
  );
  // Heavy twin mooring bollards along Pier 84 west apron + taut hemp mooring hawsers climbing up to SS Metropolis Titan!
  for (let pz = 122; pz <= 430; pz += 26) {
    if (Math.abs(pz - 162) < 5.5 || Math.abs(pz - 354) < 5.5) continue;
    addBox(0.95, 0.22, 1.85, INDUSTRIAL_PIER_MIN_X + 1.15, INDUSTRIAL_PIER_DECK_Y + 0.11, pz, steelDarkMat, 4);
    addCyl(0.24, 0.28, 0.72, 8, INDUSTRIAL_PIER_MIN_X + 1.15, INDUSTRIAL_PIER_DECK_Y + 0.54, pz - 0.46, steelDarkMat);
    addCyl(0.24, 0.28, 0.72, 8, INDUSTRIAL_PIER_MIN_X + 1.15, INDUSTRIAL_PIER_DECK_Y + 0.54, pz + 0.46, steelDarkMat);
    // Taut angled mooring hawser cable linking pier bollard directly to ship starboard deck chock along the ship hull!
    if (pz >= 148 && pz <= 390) {
      const hx0 = INDUSTRIAL_PIER_MIN_X + 1.15;
      const hy0 = INDUSTRIAL_PIER_DECK_Y + 0.55;
      const hz0 = pz;
      const hx1 = INDUSTRIAL_SHIP_CENTER_X + INDUSTRIAL_SHIP_HALF_BEAM - 0.3;
      const hy1 = INDUSTRIAL_SHIP_DECK_Y + 0.45;
      const hz1 = pz + 2.6;
      const hLen = Math.hypot(hx1 - hx0, hy1 - hy0, hz1 - hz0);
      const hg = applyBoxWorldUVs(new THREE.BoxGeometry(0.09, 0.09, hLen), 0.09, 0.09, hLen, 4);
      tmpGeos.push(hg);
      const hm = new THREE.Mesh(hg, pierTimberMat);
      hm.position.set((hx0 + hx1) * 0.5, (hy0 + hy1) * 0.5, (hz0 + hz1) * 0.5);
      hm.lookAt(hx1, hy1, hz1);
      hm.receiveShadow = true;
      bakeGroup.add(hm);
    }
  }

  // Pierhead Entry Portal Truss Arch, Clearance Beacons & Pier Security Gatehouse Booth (z = 109..114)
  addBox(0.8, 8.4, 0.8, INDUSTRIAL_PIER_MIN_X + 1.0, INDUSTRIAL_PIER_DECK_Y + 4.2, 109.0, steelDarkMat, 6);
  addBox(0.8, 8.4, 0.8, INDUSTRIAL_PIER_MAX_X - 1.0, INDUSTRIAL_PIER_DECK_Y + 4.2, 109.0, steelDarkMat, 6);
  addBox(pierW - 1.2, 1.3, 0.85, INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y + 7.9, 109.0, steelDarkMat, 10);
  addBox(pierW - 1.2, 0.25, 0.88, INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y + 7.25, 109.0, safetyYellowMat, 10);
  addSignBox(12.5, 2.5, 0.24, INDUSTRIAL_PIER_CENTER_X + 3.2, INDUSTRIAL_PIER_DECK_Y + 8.0, 108.52, pierSignMat);
  addBox(0.45, 0.45, 0.45, INDUSTRIAL_PIER_MIN_X + 1.0, INDUSTRIAL_PIER_DECK_Y + 8.65, 109.0, amberBeaconMat, 2);
  addBox(0.45, 0.45, 0.45, INDUSTRIAL_PIER_MAX_X - 1.0, INDUSTRIAL_PIER_DECK_Y + 8.65, 109.0, amberBeaconMat, 2);
  pushBoxCaster(INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y + 7.9, 109.0, pierW - 1.2, 1.5, 0.85);
  // Pier Security / Weighbridge Gatehouse tucked neatly on East root (x = -2020.4, z = 113.5)
  addBox(3.4, 3.1, 4.2, INDUSTRIAL_PIER_MAX_X - 2.6, INDUSTRIAL_PIER_DECK_Y + 1.55, 113.5, steelRustMat, 6);
  addBox(3.8, 0.24, 4.6, INDUSTRIAL_PIER_MAX_X - 2.6, INDUSTRIAL_PIER_DECK_Y + 3.22, 113.5, steelDarkMat, 6);
  addBox(0.14, 1.1, 2.6, INDUSTRIAL_PIER_MAX_X - 4.32, INDUSTRIAL_PIER_DECK_Y + 2.0, 113.5, warmWinMat, 4);
  pushBoxCaster(INDUSTRIAL_PIER_MAX_X - 2.6, INDUSTRIAL_PIER_DECK_Y + 1.6, 113.5, 3.5, 3.3, 4.3);
  colliders.push({ minX: INDUSTRIAL_PIER_MAX_X - 4.4, maxX: INDUSTRIAL_PIER_MAX_X - 0.8, minZ: 111.3, maxZ: 115.7, minY: 0, maxY: 3.6 });

  // Pier Cargo Staging Details along East margin (x = -2020.6, strictly clear of ramps & roadway!)
  for (const [czCargo, isDrums] of [
    [192.0, false],
    [248.0, true],
    [298.0, false],
    [384.0, true],
  ] as const) {
    if (isDrums) {
      for (let di = 0; di < 6; di++) {
        const dxD = (di % 2) * 0.95 - 0.48;
        const dzD = Math.floor(di / 2) * 0.95 - 0.95;
        addCyl(0.36, 0.36, 0.98, 8, INDUSTRIAL_PIER_MAX_X - 2.8 + dxD, INDUSTRIAL_PIER_DECK_Y + 0.49, czCargo + dzD, di % 2 === 0 ? lifeRingMat : steelDarkMat);
      }
      colliders.push({ minX: INDUSTRIAL_PIER_MAX_X - 3.8, maxX: INDUSTRIAL_PIER_MAX_X - 1.8, minZ: czCargo - 1.5, maxZ: czCargo + 1.5, minY: 0, maxY: 1.4 });
    } else {
      addBox(2.6, 1.8, 3.8, INDUSTRIAL_PIER_MAX_X - 2.8, INDUSTRIAL_PIER_DECK_Y + 0.9, czCargo, pierTimberMat, 6);
      addBox(1.8, 1.4, 2.2, INDUSTRIAL_PIER_MAX_X - 2.8, INDUSTRIAL_PIER_DECK_Y + 2.5, czCargo - 0.3, pierTimberMat, 4);
      pushBoxCaster(INDUSTRIAL_PIER_MAX_X - 2.8, INDUSTRIAL_PIER_DECK_Y + 1.4, czCargo, 2.6, 2.8, 3.8);
      colliders.push({ minX: INDUSTRIAL_PIER_MAX_X - 4.1, maxX: INDUSTRIAL_PIER_MAX_X - 1.5, minZ: czCargo - 2.0, maxZ: czCargo + 2.0, minY: 0, maxY: 3.4 });
    }
  }

  // Dockside Rail-Mounted Traveling Portal Crane near South Pier Apron (z = 406.0, straddling East pier apron!)
  const craneZ = 406.0;
  const craneX = INDUSTRIAL_PIER_MAX_X - 5.4; // -2023.4
  for (const sx of [-2.8, 2.8]) {
    for (const sz of [-2.8, 2.8]) {
      addBox(0.55, 6.2, 0.55, craneX + sx, INDUSTRIAL_PIER_DECK_Y + 3.1, craneZ + sz, steelDarkMat, 4);
      colliders.push({ minX: craneX + sx - 0.4, maxX: craneX + sx + 0.4, minZ: craneZ + sz - 0.4, maxZ: craneZ + sz + 0.4, minY: 0, maxY: 6.6 });
    }
  }
  addBox(6.4, 0.95, 6.4, craneX, INDUSTRIAL_PIER_DECK_Y + 6.4, craneZ, safetyYellowMat, 6);
  addBox(3.4, 2.8, 4.2, craneX, INDUSTRIAL_PIER_DECK_Y + 8.3, craneZ, steelRustMat, 6); // Slew machinery cab
  addBox(2.2, 1.1, 0.14, craneX, INDUSTRIAL_PIER_DECK_Y + 8.6, craneZ - 2.12, warmWinMat, 4);
  // Angled steel crane lattice boom extending upward & west toward the stern!
  addBox(1.1, 1.1, 19.5, craneX - 3.6, INDUSTRIAL_PIER_DECK_Y + 14.2, craneZ - 5.2, safetyYellowMat, 8, -0.58, 0.52, 0);
  pushBoxCaster(craneX, INDUSTRIAL_PIER_DECK_Y + 8.2, craneZ, 6.0, 3.8, 6.0);
  pushBoxCaster(craneX - 3.6, INDUSTRIAL_PIER_DECK_Y + 14.2, craneZ - 5.2, 1.2, 1.2, 19.0, -0.58, 0.52, 0);

  // Pierhead Control Cabin (z = 428.0) with overhanging roof, exterior beacon & Southern Harbor Foghorn Tower (z = 443.2)!
  addBox(6.8, 4.6, 8.2, INDUSTRIAL_PIER_MAX_X - 5.2, INDUSTRIAL_PIER_DECK_Y + 2.3, 428.0, steelRustMat, 8);
  addBox(7.6, 0.35, 9.0, INDUSTRIAL_PIER_MAX_X - 5.2, INDUSTRIAL_PIER_DECK_Y + 4.78, 428.0, steelDarkMat, 8);
  addBox(5.6, 1.4, 0.18, INDUSTRIAL_PIER_MAX_X - 5.2, INDUSTRIAL_PIER_DECK_Y + 3.2, 423.85, warmWinMat, 6);
  addBox(0.18, 1.4, 4.6, INDUSTRIAL_PIER_MAX_X - 8.65, INDUSTRIAL_PIER_DECK_Y + 3.2, 428.0, warmWinMat, 6);
  pushBoxCaster(INDUSTRIAL_PIER_MAX_X - 5.2, INDUSTRIAL_PIER_DECK_Y + 2.3, 428.0, 6.8, 4.6, 8.2);
  colliders.push({
    minX: INDUSTRIAL_PIER_MAX_X - 8.6,
    maxX: INDUSTRIAL_PIER_MAX_X - 1.8,
    minZ: 423.9,
    maxZ: 432.1,
    minY: 0,
    maxY: 5.0,
  });
  // Pierhead Maritime Navigation Beacon & Foghorn Lattice Tower at southern tip (z = 443.0)
  addCyl(0.45, 0.9, 9.5, 8, INDUSTRIAL_PIER_CENTER_X + 6.5, INDUSTRIAL_PIER_DECK_Y + 4.75, 442.8, safetyYellowMat);
  addCyl(1.15, 1.15, 0.25, 8, INDUSTRIAL_PIER_CENTER_X + 6.5, INDUSTRIAL_PIER_DECK_Y + 9.5, 442.8, steelDarkMat);
  addCyl(0.55, 0.55, 0.95, 8, INDUSTRIAL_PIER_CENTER_X + 6.5, INDUSTRIAL_PIER_DECK_Y + 10.1, 442.8, amberBeaconMat);
  addCyl(0.28, 0.12, 1.1, 8, INDUSTRIAL_PIER_CENTER_X + 6.5, INDUSTRIAL_PIER_DECK_Y + 8.6, 443.5, brassMat, Math.PI * 0.5, 0, 0); // Brass harbor foghorn!
  pushTemplateCaster(cyl8Occluder, INDUSTRIAL_PIER_CENTER_X + 6.5, INDUSTRIAL_PIER_DECK_Y + 5.0, 442.8, 0.9, 10.0, 0.9);
  colliders.push({ minX: INDUSTRIAL_PIER_CENTER_X + 5.4, maxX: INDUSTRIAL_PIER_CENTER_X + 7.6, minZ: 441.7, maxZ: 443.9, minY: 0, maxY: 10.5 });

  // Dimmed Atmospheric Pier Floodlight Towers
  interface ShoreLightSpec {
    id: string;
    x: number;
    y: number;
    z: number;
    dx: number;
    dy: number;
    dz: number;
    range: number;
    intensity: number;
  }
  const shoreLightSpecs: ShoreLightSpec[] = [];
  const pierLampZs = [125, 175, 225, 275, 325, 375, 425];
  for (let i = 0; i < pierLampZs.length; i++) {
    const lz = pierLampZs[i];
    const lx = INDUSTRIAL_PIER_MAX_X - 1.6;
    const towerH = 14.5;
    addCyl(0.18, 0.34, towerH, 6, lx, INDUSTRIAL_PIER_DECK_Y + towerH * 0.5, lz, steelDarkMat);
    addBox(1.8, 0.35, 2.2, lx - 0.5, INDUSTRIAL_PIER_DECK_Y + towerH, lz, steelDarkMat, 4);
    addBox(0.35, 0.55, 1.6, lx - 1.35, INDUSTRIAL_PIER_DECK_Y + towerH - 0.25, lz, warmWinMat, 2);
    pushTemplateCaster(cyl8Occluder, lx, INDUSTRIAL_PIER_DECK_Y + towerH * 0.5, lz, 0.28, towerH, 0.28);
    colliders.push({ minX: lx - 0.45, maxX: lx + 0.45, minZ: lz - 0.45, maxZ: lz + 0.45, minY: 0, maxY: towerH });
    lightAnchors.push({
      worldPos: new THREE.Vector3(lx - 1.6, INDUSTRIAL_PIER_DECK_Y + towerH - 0.5, lz),
      color: 0xd9a868,
      baseIntensity: 0.48,
      distance: 28,
      decay: 1.85,
      phase: i * 1.1,
      isUnderground: false,
      isShoreLight: true,
    });
    if (i % 2 === 1) {
      shoreLightSpecs.push({
        id: `ind_pier_lamp_${i}`,
        x: lx - 1.6,
        y: INDUSTRIAL_PIER_DECK_Y + towerH - 0.4,
        z: lz,
        dx: -0.58,
        dy: -0.81,
        dz: 0,
        range: 36,
        intensity: 0.45,
      });
    }
  }

  // ===========================================================================
  // 3. CONTINUOUS WALKABLE COAL-SHUNTING RAIL LINE: GROUND SIDING -> SHUNTING RAMP ->
  //    ELEVATED FOUNDRY VIADUCT -> PIER 84 ORE-DUMPING HIGH-LINE
  //    Uses smooth 7m steps on curved grades, solid concrete ramp embankments,
  //    flush walkable steel checker-plate decking, timber ties & full stanchion railings!
  // ===========================================================================
  const catX = railX + 3.25; // Pier elevated catwalk centerline (x ∈ [railX + 2.15, railX + 4.35])
  let curZRail = INDUSTRIAL_VIADUCT_NORTH_Z;
  while (curZRail < INDUSTRIAL_VIADUCT_SOUTH_Z - 0.25) {
    const onCurvedGrade =
      (curZRail >= Z_SHUNT_RAMP_START - 4.0 && curZRail <= Z_SHUNT_RAMP_END + 4.0) ||
      (curZRail >= Z_PIER_RAMP_START - 4.0 && curZRail <= Z_PIER_RAMP_END + 4.0);
    const step = onCurvedGrade ? 7.0 : 14.0;
    const z0 = curZRail;
    const z1 = Math.min(INDUSTRIAL_VIADUCT_SOUTH_Z, z0 + step);
    curZRail = z1;
    const len = z1 - z0;
    const zm = (z0 + z1) * 0.5;
    const y0 = evalIndustrialRailY(z0);
    const y1 = evalIndustrialRailY(z1);
    const ym = (y0 + y1) * 0.5;
    const pitchX = -Math.atan2(y1 - y0, len);
    const segLen = Math.hypot(len, y1 - y0) + 0.08;

    if (ym > 1.8) {
      // Elevated plate girders + wide 4.2m continuous walkable steel track deck + shadow caster
      for (const gx of [-girderHalfSep, girderHalfSep]) {
        addBox(0.52, 1.38, segLen, railX + gx, ym - 0.88, zm, steelDarkMat, 10, pitchX, 0, 0);
      }
      addBox(4.2, 0.34, segLen, railX, ym - 0.32, zm, steelRustMat, 8, pitchX, 0, 0);
      pushBoxCaster(railX, ym - 0.82, zm, 4.1, 1.45, segLen, pitchX, 0, 0);
      // Detailed steel safety railings with stanchions & stepped colliders along west edge (and east edge inland!)
      addDetailedRailing(railX - 2.08, y0 - 0.16, z0, railX - 2.08, y1 - 0.16, z1, {
        railH: 1.02,
        postStep: 3.5,
        postMat: steelDarkMat,
        topMat: steelDarkMat,
        toeBoard: true,
        addCollider: true,
      });
      if (z1 <= INDUSTRIAL_PIER_MIN_Z + 0.5) {
        addDetailedRailing(railX + 2.08, y0 - 0.16, z0, railX + 2.08, y1 - 0.16, z1, {
          railH: 1.02,
          postStep: 3.5,
          postMat: steelDarkMat,
          topMat: steelDarkMat,
          toeBoard: true,
          addCollider: true,
        });
      }
    } else if (ym > 0.28) {
      // Solid continuous concrete retaining embankment + sloped ballast ramp (zero floating gaps!)
      const embTopY = ym - 0.22;
      const embH = Math.max(0.18, embTopY - 0.14);
      addBox(4.3, embH, len + 0.14, railX, 0.14 + embH * 0.5, zm, pierDeckMat, 8);
      addBox(4.2, 0.22, segLen, railX, ym - 0.25, zm, mats.gravelBallast, 8, pitchX, 0, 0);
      pushBoxCaster(railX, 0.14 + embH * 0.5, zm, 4.3, embH, len + 0.1);
    } else {
      // Ground-level ballast bed inside the Coal Heap loading siding
      addBox(4.2, 0.16, segLen, railX, 0.18, zm, mats.gravelBallast, 8, pitchX, 0, 0);
    }

    // Timber railroad cross-ties every 2.0m flush under the steel running rails
    const tieCount = Math.max(2, Math.floor(len / 2.2));
    for (let ti = 0; ti < tieCount; ti++) {
      const tz = z0 + ((ti + 0.5) / tieCount) * len;
      const ty = evalIndustrialRailY(tz);
      addBox(2.45, 0.1, 0.22, railX, ty - 0.16, tz, pierTimberMat, 4, pitchX, 0, 0);
    }

    // Twin gleaming steel running rails
    addBox(0.14, 0.16, segLen, railX - railHalfGauge, ym - 0.08, zm, railSteelMat, 8, pitchX, 0, 0);
    addBox(0.14, 0.16, segLen, railX + railHalfGauge, ym - 0.08, zm, railSteelMat, 8, pitchX, 0, 0);

    // Walkable east-side elevated catwalk along the entire pier section (z >= 105)
    if (z1 > INDUSTRIAL_PIER_MIN_Z) {
      addBox(2.3, 0.18, segLen, catX, ym - 0.24, zm, pierTimberMat, 8, pitchX, 0, 0);
      // Low yellow hazard striping curb between catwalk and elevated tracks so stepping across is seamless!
      addBox(0.14, 0.12, segLen, catX - 1.1, ym - 0.1, zm, safetyYellowMat, 8, pitchX, 0, 0);
    }
  }
  // East catwalk detailed outer handrail with stanchions — split cleanly around switchback Top Landing gate (z ∈ [110.4, 114.2])!
  for (const [rz0, rz1] of [
    [INDUSTRIAL_PIER_MIN_Z, 110.4],
    [114.2, INDUSTRIAL_VIADUCT_SOUTH_Z],
  ] as const) {
    addDetailedRailing(catX + 1.06, INDUSTRIAL_VIADUCT_PIER_Y - 0.15, rz0, catX + 1.06, INDUSTRIAL_VIADUCT_PIER_Y - 0.15, rz1, {
      railH: 1.06,
      postStep: 3.6,
      postMat: steelDarkMat,
      topMat: safetyYellowMat,
      toeBoard: true,
      addCollider: true,
    });
  }
  // Chute operator control pedestals & lever consoles along the Pier 84 elevated catwalk every second hold!
  for (let hi = 0; hi < INDUSTRIAL_HOLD_ZS.length; hi += 2) {
    const hz = INDUSTRIAL_HOLD_ZS[hi];
    addBox(0.55, 1.05, 1.15, catX + 0.62, INDUSTRIAL_VIADUCT_PIER_Y + 0.36, hz, steelDarkMat, 4);
    addBox(0.08, 0.45, 0.08, catX + 0.56, INDUSTRIAL_VIADUCT_PIER_Y + 1.05, hz - 0.22, safetyYellowMat, 2, 0.25, 0, 0);
    addBox(0.08, 0.45, 0.08, catX + 0.56, INDUSTRIAL_VIADUCT_PIER_Y + 1.05, hz + 0.22, lifeRingMat, 2, -0.25, 0, 0);
  }
  floors.push({
    minX: railX + 2.0,
    maxX: railX + 4.4,
    minZ: INDUSTRIAL_PIER_MIN_Z + 0.2,
    maxZ: INDUSTRIAL_VIADUCT_SOUTH_Z - 0.5,
    y: INDUSTRIAL_VIADUCT_PIER_Y - 0.15,
  });
  // Pierhead buffer stop + collider
  addBox(3.4, 1.65, 1.4, railX, INDUSTRIAL_VIADUCT_PIER_Y + 0.72, INDUSTRIAL_VIADUCT_SOUTH_Z - 0.6, safetyYellowMat, 4);
  pushBoxCaster(railX, INDUSTRIAL_VIADUCT_PIER_Y + 0.72, INDUSTRIAL_VIADUCT_SOUTH_Z - 0.6, 3.4, 1.65, 1.4);
  colliders.push({
    minX: railX - 2.2,
    maxX: railX + 4.4,
    minZ: INDUSTRIAL_VIADUCT_SOUTH_Z - 1.3,
    maxZ: INDUSTRIAL_VIADUCT_SOUTH_Z + 0.4,
    minY: INDUSTRIAL_VIADUCT_PIER_Y - 0.4,
    maxY: INDUSTRIAL_VIADUCT_PIER_Y + 1.9,
  });

  // Shunting ramp solid concrete abutment piers (z ∈ [-496, -400]) — strictly capped below track deck!
  for (let rz = -496.0; rz <= -400.0; rz += 16.0) {
    const ry = evalIndustrialRailY(rz);
    if (ry <= 2.0) continue;
    const hPier = ry - 1.45 - 0.14;
    if (hPier > 0.3) {
      addBox(4.2, hPier, 1.1, railX, 0.14 + hPier * 0.5, rz, pierDeckMat, 8);
      pushBoxCaster(railX, 0.14 + hPier * 0.5, rz, 4.2, hPier, 1.1);
      colliders.push({
        minX: railX - 2.2,
        maxX: railX + 2.2,
        minZ: rz - 0.6,
        maxZ: rz + 0.6,
        minY: 0,
        maxY: ry - 1.35,
      });
    }
  }

  // Viaduct Support Bents strictly inside block interiors on land (bz = -5..0, waterfront bz = 1) + pier bents
  const bentZs: number[] = [];
  for (let bz = -5; bz <= 0; bz++) {
    const cz = bz * GRID_STEP;
    bentZs.push(cz - 18.0, cz + 18.0);
  }
  bentZs.push(54.0, 84.0); // Cleanly north of streetcar quay tracks z = 94.3..100.1
  for (let pz = 108.0; pz <= 440.0; pz += 12.0) {
    bentZs.push(pz);
  }
  for (let i = 0; i < bentZs.length; i++) {
    const bzPos = bentZs[i];
    const railY = evalIndustrialRailY(bzPos);
    const baseY = bzPos >= INDUSTRIAL_PIER_MIN_Z ? INDUSTRIAL_PIER_DECK_Y : 0.14;
    const colH = railY - 1.5 - baseY;
    if (colH <= 0.6) continue;
    const colCy = baseY + colH * 0.5;
    // Keep pier bent columns cleanly under the steel plate girders (colOff = 2.0) so catwalk & stairs stay 100% clear!
    const colOff = bzPos >= INDUSTRIAL_PIER_MIN_Z ? 2.0 : 2.15;

    for (const sgn of [-1, 1]) {
      const bxCol = railX + sgn * colOff;
      addBox(0.68, colH, 0.68, bxCol, colCy, bzPos, steelDarkMat, 6);
      addBox(1.25, 0.9, 1.25, bxCol, baseY + 0.45, bzPos, pierDeckMat, 4);
      pushBoxCaster(bxCol, colCy, bzPos, 0.72, colH, 0.72);
      colliders.push({
        minX: bxCol - 0.52,
        maxX: bxCol + 0.52,
        minZ: bzPos - 0.52,
        maxZ: bzPos + 0.52,
        minY: baseY,
        maxY: railY - 1.4,
      });
    }
    addBox(colOff * 2 + 1.4, 0.78, 0.78, railX, railY - 1.45, bzPos, steelDarkMat, 6);
    if (bzPos >= INDUSTRIAL_PIER_MIN_Z) {
      addBox(colOff * 2, 0.36, 0.36, railX, baseY + colH * 0.48, bzPos, steelDarkMat, 6);
      addBox(2.8, 0.42, 0.42, railX + colOff + 1.2, railY - 0.58, bzPos, steelDarkMat, 4);
    }
  }
  skyObstacles.push({
    minX: railX - 3.6,
    maxX: railX + 4.4,
    minZ: Z_SHUNT_RAMP_END,
    maxZ: INDUSTRIAL_VIADUCT_SOUTH_Z,
    minY: 8.5,
    maxY: INDUSTRIAL_VIADUCT_PIER_Y + 8.5,
  });

  // Walkable 2-flight industrial steel switchback stairs climbing Pier Deck (0.25m) -> Elevated Catwalk (13.65m)
  // Positioned cleanly EAST of the elevated catwalk (railX + 4.35..8.15) with full stanchion railings & colliders!
  const catDeckY = INDUSTRIAL_VIADUCT_PIER_Y - 0.15; // 13.65
  const midLandingY = 6.95;
  const stairX1 = railX + 7.15; // Flight 1: Pier Deck (114) -> Mid Landing (130)
  const stairX2 = railX + 5.25; // Flight 2: Mid Landing (130) -> Top Landing (114)
  const fl1Pitch = -Math.atan2(midLandingY - INDUSTRIAL_PIER_DECK_Y, 16.0);
  const fl2Pitch = Math.atan2(catDeckY - midLandingY, 16.0);
  const flLen = Math.hypot(16.0, midLandingY - INDUSTRIAL_PIER_DECK_Y);
  addBox(1.8, 0.28, flLen, stairX1, (INDUSTRIAL_PIER_DECK_Y + midLandingY) * 0.5, 122.0, steelDarkMat, 6, fl1Pitch, 0, 0);
  addDetailedRailing(stairX1 + 0.86, INDUSTRIAL_PIER_DECK_Y, 114.0, stairX1 + 0.86, midLandingY, 130.0, {
    railH: 1.02,
    postStep: 2.2,
    addCollider: true,
  });
  addDetailedRailing(stairX1 - 0.86, INDUSTRIAL_PIER_DECK_Y, 114.0, stairX1 - 0.86, midLandingY, 130.0, {
    railH: 1.02,
    postStep: 2.2,
    addCollider: true,
  });
  stairs.push({
    minX: stairX1 - 0.9,
    maxX: stairX1 + 0.9,
    minZ: 114.0,
    maxZ: 130.0,
    axis: 'z',
    dir: 1,
    yLow: INDUSTRIAL_PIER_DECK_Y,
    yHigh: midLandingY,
  });
  // Mid Landing (z ∈ [130.0, 133.8], x ∈ [railX + 4.35, railX + 8.05])
  addBox(3.8, 0.28, 3.8, railX + 6.2, midLandingY - 0.14, 131.9, pierTimberMat, 6);
  addDetailedRailing(railX + 4.35, midLandingY, 133.72, railX + 8.05, midLandingY, 133.72, { railH: 1.02, postStep: 1.8, addCollider: true });
  addDetailedRailing(railX + 8.05, midLandingY, 130.0, railX + 8.05, midLandingY, 133.72, { railH: 1.02, postStep: 1.8, addCollider: true });
  addDetailedRailing(railX + 4.35, midLandingY, 130.0, railX + 4.35, midLandingY, 133.72, { railH: 1.02, postStep: 1.8, addCollider: true });
  floors.push({ minX: railX + 4.3, maxX: railX + 8.1, minZ: 130.0, maxZ: 133.8, y: midLandingY });
  // Flight 2 (Mid Landing 130 -> Top Landing 114)
  addBox(1.8, 0.28, flLen, stairX2, (midLandingY + catDeckY) * 0.5, 122.0, steelDarkMat, 6, fl2Pitch, 0, 0);
  addDetailedRailing(stairX2 - 0.86, catDeckY, 114.0, stairX2 - 0.86, midLandingY, 130.0, {
    railH: 1.02,
    postStep: 2.2,
    addCollider: true,
  });
  addDetailedRailing(stairX2 + 0.86, catDeckY, 114.0, stairX2 + 0.86, midLandingY, 130.0, {
    railH: 1.02,
    postStep: 2.2,
    addCollider: true,
  });
  stairs.push({
    minX: stairX2 - 0.9,
    maxX: stairX2 + 0.9,
    minZ: 114.0,
    maxZ: 130.0,
    axis: 'z',
    dir: -1,
    yLow: midLandingY,
    yHigh: catDeckY,
  });
  // Top Landing connecting Flight 2 seamlessly west into the open Elevated Catwalk gate (z ∈ [110.4, 114.2])
  addBox(2.2, 0.28, 3.8, railX + 5.25, catDeckY - 0.14, 112.3, pierTimberMat, 6);
  addDetailedRailing(railX + 4.32, catDeckY, 110.48, railX + 6.28, catDeckY, 110.48, { railH: 1.02, postStep: 1.5, addCollider: true });
  addDetailedRailing(railX + 6.28, catDeckY, 110.48, railX + 6.28, catDeckY, 114.1, { railH: 1.02, postStep: 1.8, addCollider: true });
  floors.push({ minX: railX + 4.1, maxX: railX + 6.3, minZ: 110.4, maxZ: 114.2, y: catDeckY });
  for (const sx of [railX + 4.5, railX + 7.9]) {
    addBox(0.36, midLandingY, 0.36, sx, midLandingY * 0.5, 133.4, steelDarkMat, 4);
  }
  addBox(0.36, catDeckY - INDUSTRIAL_PIER_DECK_Y, 0.36, railX + 6.15, (INDUSTRIAL_PIER_DECK_Y + catDeckY) * 0.5, 110.7, steelDarkMat, 4);
  pushBoxCaster(railX + 6.2, midLandingY * 0.5, 123.5, 4.0, midLandingY, 22.0);

  // 8 Giant Gravity Ore-Dumping Pocket Hoppers & Hinged Steel Chutes overhanging the Bulk Hauler's holds
  const chuteBeaconMeshes: THREE.Mesh[] = [];
  for (let hi = 0; hi < INDUSTRIAL_HOLD_ZS.length; hi++) {
    const hz = INDUSTRIAL_HOLD_ZS[hi];
    addBox(4.2, 2.6, 11.4, railX - 0.6, 12.1, hz, steelRustMat, 8);
    pushBoxCaster(railX - 0.6, 12.1, hz, 4.2, 2.6, 11.4);

    const chuteMidX = -2045.2;
    const chuteMidY = 11.55;
    const chuteLen = 16.4;
    const chuteAngleZ = 0.11;
    addBox(chuteLen, 0.34, 3.6, chuteMidX, chuteMidY - 0.45, hz, steelRustMat, 8, 0, 0, chuteAngleZ);
    addBox(chuteLen, 1.05, 0.24, chuteMidX, chuteMidY + 0.12, hz - 1.72, steelDarkMat, 8, 0, 0, chuteAngleZ);
    addBox(chuteLen, 1.05, 0.24, chuteMidX, chuteMidY + 0.12, hz + 1.72, steelDarkMat, 8, 0, 0, chuteAngleZ);
    addBox(1.8, 1.4, 3.2, -2053.4, 10.2, hz, steelDarkMat, 4, 0, 0, 0.55);
    pushBoxCaster(chuteMidX, chuteMidY, hz, chuteLen, 1.25, 3.6, 0, 0, chuteAngleZ);

    const towerH = 7.8;
    for (const sz of [-2.2, 2.2]) {
      addBox(0.44, towerH, 0.44, railX - 2.4, INDUSTRIAL_VIADUCT_PIER_Y + towerH * 0.5, hz + sz, steelDarkMat, 4);
      addBox(15.2, 0.14, 0.14, -2045.2, 16.2, hz + sz * 0.72, railSteelMat, 8, 0, 0, 0.62);
    }
    addBox(0.65, 0.65, 5.2, railX - 2.4, INDUSTRIAL_VIADUCT_PIER_Y + towerH, hz, safetyYellowMat, 4);
    pushBoxCaster(railX - 2.4, INDUSTRIAL_VIADUCT_PIER_Y + towerH * 0.5, hz, 0.65, towerH, 5.0);

    const bMesh = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.45, 0.45, 0.45)), amberBeaconMat);
    bMesh.position.set(railX - 2.4, INDUSTRIAL_VIADUCT_PIER_Y + towerH + 0.55, hz);
    rootGroup.add(bMesh);
    chuteBeaconMeshes.push(bMesh);
  }

  // ===========================================================================
  // 4. TITANIC-SIZED BULK HAULER SHIP ("SS METROPOLIS TITAN") WITH CAVERNOUS
  //    RECESSED WALKABLE CARGO HOLDS & VERTICAL STEEL ESCAPE LADDERS OUT!
  // ===========================================================================
  const shipCx = INDUSTRIAL_SHIP_CENTER_X; // -2059.0
  const shipCz = INDUSTRIAL_SHIP_CENTER_Z; // 272.0
  const halfLen = INDUSTRIAL_SHIP_HALF_LEN; // 136.0
  const halfBeam = INDUSTRIAL_SHIP_HALF_BEAM; // 16.0
  const deckY = INDUSTRIAL_SHIP_DECK_Y; // 9.2
  const holdFloorY = INDUSTRIAL_SHIP_HOLD_FLOOR_Y; // 3.2 (6.0m deep cavernous holds!)
  const bowZ = shipCz - halfLen; // 136.0
  const sternZ = shipCz + halfLen; // 408.0

  // Watertight lower hull (below cargo hold floor y = -3.0..3.2m) + upper sculpted bow & stern sections
  // Reaches full beam ±16.0m cleanly at z = 154.0 (-118) and tapers smoothly past z = 386.0 (+114)!
  const fullHullPolyXZ: Array<[number, number]> = [
    [0.0, -halfLen],
    [7.5, -halfLen + 7.0],
    [13.5, -halfLen + 13.0],
    [halfBeam, -halfLen + 18.0],
    [halfBeam, halfLen - 22.0],
    [13.0, halfLen - 12.0],
    [6.5, halfLen - 4.0],
    [0.0, halfLen],
    [-6.5, halfLen - 4.0],
    [-13.0, halfLen - 12.0],
    [-halfBeam, halfLen - 22.0],
    [-halfBeam, -halfLen + 18.0],
    [-13.5, -halfLen + 13.0],
    [-7.5, -halfLen + 7.0],
  ];
  const bowUpperPolyXZ: Array<[number, number]> = [
    [0.0, -halfLen],
    [7.5, -halfLen + 7.0],
    [13.5, -halfLen + 13.0],
    [halfBeam, 154.0 - shipCz],
    [halfBeam, 158.0 - shipCz],
    [-halfBeam, 158.0 - shipCz],
    [-halfBeam, 154.0 - shipCz],
    [-13.5, -halfLen + 13.0],
    [-7.5, -halfLen + 7.0],
  ];
  const sternUpperPolyXZ: Array<[number, number]> = [
    [halfBeam, 342.0 - shipCz],
    [halfBeam, halfLen - 22.0],
    [13.0, halfLen - 12.0],
    [6.5, halfLen - 4.0],
    [0.0, halfLen],
    [-6.5, halfLen - 4.0],
    [-13.0, halfLen - 12.0],
    [-halfBeam, halfLen - 22.0],
    [-halfBeam, 342.0 - shipCz],
  ];

  const addExtrudedPolyBand = (
    poly: Array<[number, number]>,
    yBot: number,
    yTop: number,
    scaleXZ: number,
    mat: THREE.Material,
    registerOccluder: boolean
  ) => {
    const shape = new THREE.Shape();
    for (let i = 0; i < poly.length; i++) {
      const [px, pz] = poly[i];
      const sx = px * scaleXZ;
      const sy = -pz * scaleXZ;
      if (i === 0) shape.moveTo(sx, sy);
      else shape.lineTo(sx, sy);
    }
    shape.closePath();
    const h = yTop - yBot;
    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(shipCx, yBot, shipCz);
    g.computeVertexNormals();
    tmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    bakeGroup.add(m);

    if (registerOccluder) {
      const contourUV = poly.map(([px, pz]) => ({ x: px * scaleXZ, y: -pz * scaleXZ }));
      const occ = createExtrudedPolygonOccluderTemplate(contourUV, yBot, yTop);
      pushTemplateCaster(occ, shipCx, 0, shipCz);
    }
  };

  // Lower red boot-topping (-3.0..+1.35) + lower black hull up to hold floor (+1.35..3.2m)
  addExtrudedPolyBand(fullHullPolyXZ, WATER_LEVEL_Y - 0.8, 1.35, 0.985, shipHullRedMat, false);
  addExtrudedPolyBand(fullHullPolyXZ, 1.35, holdFloorY, 1.0, shipHullBlackMat, false);
  // Upper solid Bow (z=136..158) & Aft/Stern (z=342..408) from holdFloorY (3.2m) up to deckY (9.2m)
  addExtrudedPolyBand(bowUpperPolyXZ, holdFloorY, deckY, 1.0, shipHullBlackMat, true);
  addExtrudedPolyBand(sternUpperPolyXZ, holdFloorY, deckY, 1.0, shipHullBlackMat, true);
  // Main deck planking over fore apron (z = 153.5..158.2) & aft/stern fantail (z = 342..404)
  addBox(halfBeam * 2 - 0.4, 0.12, 4.9, shipCx, deckY - 0.04, 155.8, shipDeckMat, 12);
  addBox(halfBeam * 2 - 0.4, 0.12, 44.0, shipCx, deckY - 0.04, 364.0, shipDeckMat, 14);
  addBox(22.0, 0.12, 16.0, shipCx, deckY - 0.04, 394.0, shipDeckMat, 10);

  // Midship Port & Starboard Hollow Hull Wing Tanks (x ∈ [-2075, -2067.8] and [-2050.2, -2043], y = 3.2..9.2m)
  // This leaves all 8 cargo holds genuinely 6.0m DEEP & OPEN inside the ship!
  const midStartZ = 158.0;
  const midEndZ = 342.0;
  const midLen = midEndZ - midStartZ;
  const midCenterZ = (midStartZ + midEndZ) * 0.5;
  const wingW = 7.2; // Side deck width on port & starboard flanks
  const wingH = deckY - holdFloorY; // 6.0m
  addBox(wingW, wingH, midLen, shipCx - halfBeam + wingW * 0.5, holdFloorY + wingH * 0.5, midCenterZ, shipHullBlackMat, 16);
  addBox(wingW, wingH, midLen, shipCx + halfBeam - wingW * 0.5, holdFloorY + wingH * 0.5, midCenterZ, shipHullBlackMat, 16);
  addBox(wingW - 0.1, 0.12, midLen, shipCx - halfBeam + wingW * 0.5, deckY - 0.04, midCenterZ, shipDeckMat, 14);
  addBox(wingW - 0.1, 0.12, midLen, shipCx + halfBeam - wingW * 0.5, deckY - 0.04, midCenterZ, shipDeckMat, 14);
  pushBoxCaster(shipCx - halfBeam + wingW * 0.5, holdFloorY + wingH * 0.5, midCenterZ, wingW, wingH, midLen);
  pushBoxCaster(shipCx + halfBeam - wingW * 0.5, holdFloorY + wingH * 0.5, midCenterZ, wingW, wingH, midLen);
  // Watertight lower midship hull shadow box (y = -2.4..3.2m)
  pushBoxCaster(shipCx, 0.4, midCenterZ, halfBeam * 2, 5.6, midLen);

  // Sheer trim & painted ship nameplates
  addBox(0.18, 0.36, 224.0, shipCx + halfBeam + 0.08, deckY - 0.5, 268.0, shipSuperMat, 10);
  addBox(0.18, 0.36, 224.0, shipCx - halfBeam - 0.08, deckY - 0.5, 268.0, shipSuperMat, 10);
  addSignBox(0.18, 2.2, 14.0, shipCx + halfBeam + 0.12, deckY - 2.4, 188.0, shipNameMat);
  addSignBox(0.18, 2.2, 14.0, shipCx - halfBeam - 0.12, deckY - 2.4, 188.0, shipNameMat);
  addSignBox(0.18, 2.2, 14.0, shipCx + halfBeam + 0.12, deckY - 2.4, 362.0, shipNameMat);
  for (const sgn of [-1, 1]) {
    addBox(0.85, 2.8, 1.8, shipCx + sgn * 10.6, 5.8, bowZ + 20.0, steelRustMat, 4);
  }

  // Main Cargo Deck Side Walkways, Wide Fore/Aft Aprons & Stern Fantail
  floors.push(
    { minX: shipCx - halfBeam + 0.4, maxX: shipCx - 8.6, minZ: 153.5, maxZ: 392.0, y: deckY },
    { minX: shipCx + 8.6, maxX: shipCx + halfBeam - 0.4, minZ: 153.5, maxZ: 392.0, y: deckY },
    { minX: shipCx - halfBeam + 0.4, maxX: shipCx + halfBeam - 0.4, minZ: 153.5, maxZ: 158.6, y: deckY },
    { minX: shipCx - halfBeam + 0.4, maxX: shipCx + halfBeam - 0.4, minZ: 341.4, maxZ: 362.0, y: deckY },
    { minX: shipCx - 12.2, maxX: shipCx + 12.2, minZ: 391.2, maxZ: 403.5, y: deckY }
  );

  // Outer Deck Bulwarks & Safety Rails (cleanly OPEN at the 2 starboard East->West gangway gates z = 160.2..163.8 and 352.2..355.8!)
  addBox(0.32, 1.15, 238.5, shipCx - halfBeam + 0.2, deckY + 0.58, 272.75, shipSuperMat, 10);
  colliders.push({
    minX: shipCx - halfBeam - 0.2,
    maxX: shipCx - halfBeam + 0.55,
    minZ: 153.5,
    maxZ: 392.5,
    minY: deckY - 0.4,
    maxY: deckY + 1.6,
  });
  for (const [z0, z1] of [
    [153.5, 160.2],
    [163.8, 352.2],
    [355.8, 392.5],
  ] as const) {
    const len = z1 - z0;
    addBox(0.32, 1.15, len, shipCx + halfBeam - 0.2, deckY + 0.58, (z0 + z1) * 0.5, shipSuperMat, 10);
    colliders.push({
      minX: shipCx + halfBeam - 0.55,
      maxX: shipCx + halfBeam + 0.2,
      minZ: z0,
      maxZ: z1,
      minY: deckY - 0.4,
      maxY: deckY + 1.6,
    });
  }
  // Stern fantail perimeter safety bulwark & colliders
  addBox(24.4, 1.15, 0.32, shipCx, deckY + 0.58, 403.4, shipSuperMat, 8);
  colliders.push(
    { minX: shipCx - 12.6, maxX: shipCx + 12.6, minZ: 403.1, maxZ: 403.8, minY: deckY - 0.4, maxY: deckY + 1.6 },
    { minX: shipCx - 12.6, maxX: shipCx - 12.0, minZ: 392.0, maxZ: 403.5, minY: deckY - 0.4, maxY: deckY + 1.6 },
    { minX: shipCx + 12.0, maxX: shipCx + 12.6, minZ: 392.0, maxZ: 403.5, minY: deckY - 0.4, maxY: deckY + 1.6 }
  );

  // 8 Cavernous Open Walkable Bulk Cargo Holds + Sculpted Coal/Ore Piles + North-Bulkhead Escape Ladders (clear of East Chutes!)
  interface CargoHoldSpec {
    hz: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    pileCx: number;
    pileCz: number;
    pileHalfW: number;
    pileHalfD: number;
    pileH: number;
  }
  const holdSpecs: CargoHoldSpec[] = [];

  for (let hi = 0; hi < INDUSTRIAL_HOLD_ZS.length; hi++) {
    const hz = INDUSTRIAL_HOLD_ZS[hi];
    const hW = 17.6; // interior x ∈ [-2067.8, -2050.2]
    const hD = 15.6; // interior z ∈ [hz - 7.8, hz + 7.8]
    const coamH = 1.45;
    const minX = shipCx - hW * 0.5;
    const maxX = shipCx + hW * 0.5;
    const minZ = hz - hD * 0.5;
    const maxZ = hz + hD * 0.5;

    // Steel hold floor slab at y = holdFloorY (3.2m) — walkable!
    addBox(hW, 0.24, hD, shipCx, holdFloorY - 0.12, hz, shipHoldFloorMat, 12);

    // 4-sided raised hatch coamings above deckY (East coaming is solid under chutes; North coaming splits for the escape ladder!)
    const northSegLen = (hW - 1.9) * 0.5;
    addBox(northSegLen + 0.4, coamH, 0.52, minX + northSegLen * 0.5 - 0.2, deckY + coamH * 0.5, minZ, shipCoamingMat, 8);
    addBox(northSegLen + 0.4, coamH, 0.52, maxX - northSegLen * 0.5 + 0.2, deckY + coamH * 0.5, minZ, shipCoamingMat, 8);
    addBox(hW + 0.8, coamH, 0.52, shipCx, deckY + coamH * 0.5, maxZ, shipCoamingMat, 8);
    addBox(0.52, coamH, hD, minX, deckY + coamH * 0.5, hz, shipCoamingMat, 8);
    addBox(0.52, coamH, hD, maxX, deckY + coamH * 0.5, hz, shipCoamingMat, 8);
    pushBoxCaster(minX + northSegLen * 0.5 - 0.2, deckY + coamH * 0.5, minZ, northSegLen + 0.4, coamH, 0.52);
    pushBoxCaster(maxX - northSegLen * 0.5 + 0.2, deckY + coamH * 0.5, minZ, northSegLen + 0.4, coamH, 0.52);
    pushBoxCaster(shipCx, deckY + coamH * 0.5, maxZ, hW + 0.8, coamH, 0.52);
    pushBoxCaster(minX, deckY + coamH * 0.5, hz, 0.52, coamH, hD);
    pushBoxCaster(maxX, deckY + coamH * 0.5, hz, 0.52, coamH, hD);

    // 4 Perimeter bulkhead + coaming wall colliders (North bulkhead split cleanly around ladder gate x ∈ [shipCx - 0.95, shipCx + 0.95])
    colliders.push(
      { minX: minX - 0.4, maxX: shipCx - 0.95, minZ: minZ - 0.35, maxZ: minZ + 0.35, minY: holdFloorY - 0.2, maxY: deckY + coamH + 0.2 },
      { minX: shipCx + 0.95, maxX: maxX + 0.4, minZ: minZ - 0.35, maxZ: minZ + 0.35, minY: holdFloorY - 0.2, maxY: deckY + coamH + 0.2 },
      // Lower steel bulkhead wall right behind the North ladder rungs (up to deckY - 0.15m)
      { minX: shipCx - 0.95, maxX: shipCx + 0.95, minZ: minZ - 0.35, maxZ: minZ + 0.25, minY: holdFloorY - 0.2, maxY: deckY - 0.15 },
      { minX: minX - 0.4, maxX: maxX + 0.4, minZ: maxZ - 0.35, maxZ: maxZ + 0.35, minY: holdFloorY - 0.2, maxY: deckY + coamH + 0.2 },
      { minX: minX - 0.35, maxX: minX + 0.35, minZ: minZ - 0.35, maxZ: maxZ + 0.35, minY: holdFloorY - 0.2, maxY: deckY + coamH + 0.2 },
      { minX: maxX - 0.35, maxX: maxX + 0.35, minZ: minZ - 0.35, maxZ: maxZ + 0.35, minY: holdFloorY - 0.2, maxY: deckY + coamH + 0.2 }
    );

    // Sculpted Walkable Coal / Iron Ore Cargo Mound inside the recessed hold (shifted slightly south so North ladder apron is wide open!)
    const isIronOre = hi % 2 === 1;
    const cargoMat = isIronOre ? ironOreMat : coalMat;
    const pileCx = shipCx - 1.2;
    const pileCz = hz + 0.85; // leaves 3.0m flat steel apron along North bulkhead right in front of the escape ladder!
    const pileW = 12.6;
    const pileD = 10.8;
    const pileH = 2.6 + (hi % 3) * 0.35; // Rises from holdFloorY 3.2m up to 5.8..6.5m!
    const pileMesh = new THREE.Mesh(unitTriGeo, cargoMat);
    pileMesh.position.set(pileCx, holdFloorY + pileH * 0.5, pileCz);
    pileMesh.scale.set(pileW, pileH, pileD);
    pileMesh.receiveShadow = true;
    bakeGroup.add(pileMesh);
    pushTemplateCaster(triPrismOccluder, pileCx, holdFloorY + pileH * 0.5, pileCz, pileW, pileH, pileD);

    holdSpecs.push({
      hz,
      minX: minX + 0.35,
      maxX: maxX - 0.35,
      minZ: minZ + 0.35,
      maxZ: maxZ - 0.35,
      pileCx,
      pileCz,
      pileHalfW: pileW * 0.5,
      pileHalfD: pileD * 0.5,
      pileH,
    });

    // --- VERTICAL STEEL CARGO-HOLD ESCAPE LADDER mounted on NORTH interior bulkhead (7.8m clear of East ore chute!) ---
    const ladZ = minZ + 0.32; // proud of North interior bulkhead
    const ladBotY = holdFloorY; // 3.2m
    const ladTopY = deckY + 1.05; // Handrails rise 1.05m above main deck (10.25m) for easy grab!
    const ladH = ladTopY - ladBotY;
    // Twin vertical steel side rails
    addBox(0.1, ladH, 0.1, shipCx - 0.34, ladBotY + ladH * 0.5, ladZ, safetyYellowMat, 4);
    addBox(0.1, ladH, 0.1, shipCx + 0.34, ladBotY + ladH * 0.5, ladZ, safetyYellowMat, 4);
    // Bright yellow industrial steel rungs every 0.35m from hold floor up to main deck!
    for (let ry = ladBotY + 0.32; ry <= deckY - 0.08; ry += 0.35) {
      addBox(0.68, 0.06, 0.08, shipCx, ry, ladZ, safetyYellowMat, 2);
    }
    // Top step-over grab-rail loops extending NORTH (-Z) onto fore-deck apron / cross-deck bridge
    addBox(0.09, 0.09, 0.95, shipCx - 0.34, ladTopY, ladZ - 0.48, safetyYellowMat, 4);
    addBox(0.09, 0.09, 0.95, shipCx + 0.34, ladTopY, ladZ - 0.48, safetyYellowMat, 4);
    addBox(0.09, 1.08, 0.09, shipCx - 0.34, deckY + 0.54, ladZ - 0.92, safetyYellowMat, 4);
    addBox(0.09, 1.08, 0.09, shipCx + 0.34, deckY + 0.54, ladZ - 0.92, safetyYellowMat, 4);

    // Register native WorldLadder on North bulkhead so pressing E climbs cleanly out of the hold away from chutes!
    ladders.push({
      id: `titan_hold_ladder_${hi + 1}`,
      label: `SS Metropolis Titan · Hold ${hi + 1} Escape Ladder`,
      bottomX: shipCx,
      bottomY: holdFloorY,
      bottomZ: minZ + 1.55,
      topX: shipCx,
      topY: deckY,
      topZ: minZ - 1.55,
      climbX: shipCx,
      climbZ: ladZ + 0.45,
      climbSpeed: 3.1,
      faceYaw: 0, // Facing North (-Z) directly into the yellow rungs!
    });

    // Slid-back stacked corrugated steel hatch covers resting neatly on port side deck
    addBox(3.2, 0.85, 14.0, shipCx - halfBeam + 2.4, deckY + 0.45, hz, steelRustMat, 6);

    // Deck mooring bollards & orange/white maritime life rings along outer deck bulwarks (clear of gangway gates!)
    if (hi % 2 === 0) {
      addBox(0.62, 0.16, 1.25, shipCx + halfBeam - 1.05, deckY + 0.08, hz, steelDarkMat, 4);
      addCyl(0.16, 0.18, 0.55, 6, shipCx + halfBeam - 1.05, deckY + 0.38, hz - 0.34, steelDarkMat);
      addCyl(0.16, 0.18, 0.55, 6, shipCx + halfBeam - 1.05, deckY + 0.38, hz + 0.34, steelDarkMat);
      // Orange life rings mounted on outer starboard & port bulwarks
      addCyl(0.42, 0.42, 0.14, 10, shipCx + halfBeam - 0.44, deckY + 0.72, hz + 5.0, lifeRingMat, 0, 0, Math.PI * 0.5);
      addCyl(0.42, 0.42, 0.14, 10, shipCx - halfBeam + 0.44, deckY + 0.72, hz + 5.0, lifeRingMat, 0, 0, Math.PI * 0.5);
    }

    // Solid transverse bulkhead & walkable cross-deck bridge between consecutive holds
    if (hi < INDUSTRIAL_HOLD_ZS.length - 1) {
      const bridgeZ = hz + 12.0;
      const bulkD = 8.4; // fills gap between holds (hz + 7.8 .. hz + 16.2)
      addBox(hW + 0.4, wingH, bulkD, shipCx, holdFloorY + wingH * 0.5, bridgeZ, shipHullBlackMat, 12);
      addBox(hW + 0.2, 0.14, bulkD, shipCx, deckY - 0.04, bridgeZ, shipDeckMat, 10);
      pushBoxCaster(shipCx, holdFloorY + wingH * 0.5, bridgeZ, hW + 0.4, wingH, bulkD);
      floors.push({
        minX: shipCx - halfBeam + 0.4,
        maxX: shipCx + halfBeam - 0.4,
        minZ: bridgeZ - 4.2,
        maxZ: bridgeZ + 4.2,
        y: deckY,
      });
    }
  }

  // Raised Forecastle Bow Deck (z = 139..153.5, y = 11.4m) — leaves a clean 4.7m fore-deck apron clear of Hold 1 (z = 158.2)!
  const fcY = INDUSTRIAL_SHIP_FORECASTLE_Y;
  addBox(16.0, fcY - deckY, 14.5, shipCx, (deckY + fcY) * 0.5, 146.25, shipHullBlackMat, 10);
  addBox(16.4, 0.25, 14.9, shipCx, fcY - 0.12, 146.25, shipDeckMat, 10);
  pushBoxCaster(shipCx, (deckY + fcY) * 0.5, 146.25, 16.0, fcY - deckY, 14.5);
  colliders.push(
    // Solid forecastle bulkhead below fcY
    { minX: shipCx - 8.2, maxX: shipCx + 8.2, minZ: 139.0, maxZ: 153.5, minY: deckY - 0.2, maxY: fcY - 0.15 },
    // Bow perimeter safety rail colliders up on forecastle deck
    { minX: shipCx - 8.4, maxX: shipCx + 8.4, minZ: 138.8, maxZ: 139.4, minY: fcY - 0.2, maxY: fcY + 1.4 },
    { minX: shipCx - 8.4, maxX: shipCx - 7.8, minZ: 139.0, maxZ: 153.6, minY: fcY - 0.2, maxY: fcY + 1.4 },
    { minX: shipCx + 7.8, maxX: shipCx + 8.4, minZ: 139.0, maxZ: 153.6, minY: fcY - 0.2, maxY: fcY + 1.4 }
  );
  // Forecastle detailed maritime safety railings (open at starboard access stairs x ∈ [shipCx + 5.0, shipCx + 7.2])
  addDetailedRailing(shipCx - 8.05, fcY, 139.05, shipCx + 8.05, fcY, 139.05, { railH: 1.02, postStep: 2.0, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: false });
  addDetailedRailing(shipCx - 8.05, fcY, 139.05, shipCx - 8.05, fcY, 153.5, { railH: 1.02, postStep: 2.0, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: false });
  addDetailedRailing(shipCx + 8.05, fcY, 139.05, shipCx + 8.05, fcY, 153.5, { railH: 1.02, postStep: 2.0, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: false });
  addDetailedRailing(shipCx - 8.05, fcY, 153.5, shipCx + 4.9, fcY, 153.5, { railH: 1.02, postStep: 2.2, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  floors.push({ minX: shipCx - 8.0, maxX: shipCx + 8.0, minZ: 139.2, maxZ: 153.6, y: fcY });
  // Forecastle Access Stairs cleanly on the fore-deck apron (z ∈ [153.4, 157.8], completely clear of Hold 1 & North ladder!)
  addShipStairFlight({
    minX: shipCx + 5.0,
    maxX: shipCx + 7.2,
    minZ: 153.4,
    maxZ: 157.8,
    axis: 'z',
    dir: -1,
    yLow: deckY,
    yHigh: fcY,
    steps: 9,
  });
  // Coiled hemp mooring hawsers resting neatly on port & starboard forecastle deck
  for (const sgn of [-1, 1]) {
    addCyl(0.58, 0.62, 0.22, 10, shipCx + sgn * 5.4, fcY + 0.11, 148.0, pierTimberMat);
    addCyl(0.28, 0.28, 0.24, 8, shipCx + sgn * 5.4, fcY + 0.12, 148.0, steelDarkMat);
  }
  // Detailed Steam Anchor Windlass, Twin Anchor Chains, Hawsepipes, Brass Ship's Bell & Forward Derrick Mast with Crow's Nest!
  addBox(5.2, 1.15, 2.2, shipCx, fcY + 0.58, 144.2, steelDarkMat, 4);
  addCyl(0.68, 0.68, 6.2, 10, shipCx, fcY + 1.05, 144.2, steelRustMat, 0, 0, Math.PI * 0.5);
  addCyl(0.32, 0.36, 1.05, 8, shipCx - 5.4, fcY + 0.52, 144.2, steelDarkMat); // Port capstan
  addCyl(0.32, 0.36, 1.05, 8, shipCx + 5.4, fcY + 0.52, 144.2, steelDarkMat); // Starboard capstan
  // Heavy iron anchor chains running forward from windlass into twin bow hawsepipes
  for (const sgn of [-1, 1]) {
    addBox(0.32, 0.2, 3.6, shipCx + sgn * 1.8, fcY + 0.22, 141.6, steelRustMat, 4);
    addCyl(0.45, 0.45, 0.25, 8, shipCx + sgn * 1.8, fcY + 0.14, 139.8, steelDarkMat);
    // Stowed heavy cast-iron bow anchors in outer hull pockets
    addBox(0.35, 2.2, 0.9, shipCx + sgn * 8.2, 6.2, 144.5, steelDarkMat, 4);
    addBox(0.45, 0.65, 1.85, shipCx + sgn * 8.25, 5.1, 144.5, steelDarkMat, 4);
  }
  // Brass Ship's Bell on bow gallows stand (z = 140.4)
  addBox(0.12, 1.45, 0.12, shipCx - 0.52, fcY + 0.72, 140.4, steelDarkMat, 2);
  addBox(0.12, 1.45, 0.12, shipCx + 0.52, fcY + 0.72, 140.4, steelDarkMat, 2);
  addBox(1.18, 0.12, 0.14, shipCx, fcY + 1.45, 140.4, steelDarkMat, 2);
  addCyl(0.14, 0.32, 0.38, 10, shipCx, fcY + 1.18, 140.4, brassMat);
  // Forward Mast, Crow's Nest Lookout Platform & Yardarm
  addCyl(0.28, 0.52, 22.0, 8, shipCx, fcY + 11.0, 149.5, shipSuperMat);
  addCyl(1.15, 0.95, 1.1, 10, shipCx, fcY + 11.8, 148.6, shipSuperMat); // Crow's nest tub
  addBox(12.0, 0.26, 0.26, shipCx, fcY + 17.5, 149.5, shipSuperMat, 6);
  addBox(0.55, 0.55, 0.55, shipCx, fcY + 22.3, 149.5, amberBeaconMat, 2);
  pushTemplateCaster(cyl8Occluder, shipCx, fcY + 11.0, 149.5, 0.48, 22.0, 0.48);

  // ===========================================================================
  // 4B. WALKABLE AFT DECKHOUSE CABIN INTERIOR, PANORAMIC NAVIGATION BRIDGE &
  //     MARITIME SUPERSTRUCTURE DETAILS (Lifeboats, Davits, Cowl Vents, Funnel)
  // ===========================================================================
  const aftZ = 376.0;
  const cabFloorY = deckY + 0.04; // 9.24m (proud of 9.20m exterior deck, zero coplanar!)
  const cabH = 4.0;
  const cabTopY = deckY + cabH; // 13.20m
  const cwT = 0.42; // Marine steel bulkhead thickness

  const addCabinWallSeg = (
    bw: number,
    bh: number,
    bd: number,
    wx: number,
    y0: number,
    wz: number,
    mat: THREE.Material = shipSuperMat
  ) => {
    const ym = y0 + bh * 0.5;
    addBox(bw, bh, bd, wx, ym, wz, mat, 10);
    pushBoxCaster(wx, ym, wz, bw, bh, bd);
    colliders.push({
      minX: wx - bw * 0.5,
      maxX: wx + bw * 0.5,
      minZ: wz - bd * 0.5,
      maxZ: wz + bd * 0.5,
      minY: y0,
      maxY: y0 + bh,
    });
  };

  // --- TIER 1 HOLLOW WALKABLE SHIP CABIN (x ∈ [shipCx - 13, shipCx + 13], z ∈ [360, 392], y = 9.2..13.2m) ---
  // Warm varnished teak cabin floor slab + walkable registration
  addBox(25.6, 0.08, 31.6, shipCx, deckY + 0.02, aftZ, cabinFloorMat, 14);
  floors.push({ minX: shipCx - 12.8, maxX: shipCx + 12.8, minZ: aftZ - 15.8, maxZ: aftZ + 15.8, y: cabFloorY });

  // North cabin bulkhead (z = 360.21) with wide 3.2m × 2.8m central entrance doorway + slid-open marine steel door!
  addCabinWallSeg(11.4, cabH, cwT, shipCx - 7.3, deckY, aftZ - 15.79);
  addCabinWallSeg(11.4, cabH, cwT, shipCx + 7.3, deckY, aftZ - 15.79);
  addCabinWallSeg(3.2, cabH - 2.8, cwT, shipCx, deckY + 2.8, aftZ - 15.79);
  addBox(3.5, 0.22, cwT + 0.12, shipCx, deckY + 2.88, aftZ - 15.79, steelDarkMat, 4);
  addBox(1.5, 2.65, 0.14, shipCx - 2.45, cabFloorY + 1.32, aftZ - 16.08, steelRustMat, 4); // Slid-open steel watertight door
  addCyl(0.24, 0.24, 0.18, 10, shipCx - 2.45, cabFloorY + 1.85, aftZ - 16.12, brassMat, Math.PI * 0.5, 0, 0);

  // South cabin bulkhead (z = 391.79) with 2.6m × 2.6m aft fantail doorway!
  addCabinWallSeg(11.7, cabH, cwT, shipCx - 7.15, deckY, aftZ + 15.79);
  addCabinWallSeg(11.7, cabH, cwT, shipCx + 7.15, deckY, aftZ + 15.79);
  addCabinWallSeg(2.6, cabH - 2.6, cwT, shipCx, deckY + 2.6, aftZ + 15.79);
  addBox(2.9, 0.22, cwT + 0.12, shipCx, deckY + 2.68, aftZ + 15.79, steelDarkMat, 4);

  // Port (West) & Starboard (East) outer cabin bulkheads with open 2.4m × 2.6m side-deck doorways at z = 368.0!
  for (const sgn of [-1, 1]) {
    const wxWall = shipCx + sgn * 12.79;
    addCabinWallSeg(cwT, cabH, 6.4, wxWall, deckY, aftZ - 12.4); // z = 360.4..366.8
    addCabinWallSeg(cwT, cabH, 22.4, wxWall, deckY, aftZ + 4.4); // z = 369.2..391.6
    addCabinWallSeg(cwT, cabH - 2.6, 2.4, wxWall, deckY + 2.6, aftZ - 8.0); // Header over z = 368 doorway
    addBox(cwT + 0.12, 0.22, 2.7, wxWall, deckY + 2.68, aftZ - 8.0, steelDarkMat, 4);
    // Brass-rimmed portholes along exterior cabin sides (strictly clear of z = 368 doorway!)
    for (const pzPort of [363.2, 372.5, 377.5, 382.5, 387.5]) {
      addCyl(0.36, 0.36, 0.14, 10, shipCx + sgn * 13.04, deckY + 2.15, pzPort, brassMat, 0, 0, Math.PI * 0.5);
      addCyl(0.26, 0.26, 0.18, 10, shipCx + sgn * 13.06, deckY + 2.15, pzPort, warmWinMat, 0, 0, Math.PI * 0.5);
    }
  }
  // Tier 1 ceiling / Boat Deck roof slab (topY = 13.30m — cleanly below Tier 2's 13.34m teak floor!) with stairwell opening aligned beneath Stair #3!
  const st1Hx0 = shipCx - 0.9;
  const st1Hx1 = shipCx + 2.8;
  const st1Hz0 = 371.95;
  const st1Hz1 = 374.1;
  addSlabWithOpening(shipCx - 13.3, shipCx + 13.3, aftZ - 16.3, aftZ + 16.3, 13.3, 0.24, st1Hx0, st1Hx1, st1Hz0, st1Hz1, shipDeckMat, 13.3, true);
  // Interior Staircase #1 (Tier 1 9.24m -> Tier 2 13.34m, climbing EAST directly aligned below Stair #2 & Bridge Stair #3!)
  addShipStairFlight({
    minX: shipCx - 2.6,
    maxX: shipCx + 2.8,
    minZ: 372.05,
    maxZ: 373.95,
    axis: 'x',
    dir: 1,
    yLow: cabFloorY,
    yHigh: 13.34,
    isInterior: true,
    steps: 15,
  });
  // Exposed white-painted marine steel deckhead ceiling beams & brass wall sconces flanking North entrance!
  for (const bzBeam of [363.8, 368.8, 375.0, 381.0, 387.2]) {
    addBox(25.2, 0.22, 0.26, shipCx, cabTopY - 0.22, bzBeam, shipSuperMat, 8);
  }
  for (const sgn of [-1, 1]) {
    addBox(0.18, 0.32, 0.14, shipCx + sgn * 2.15, cabFloorY + 2.1, aftZ - 15.5, brassMat, 2);
    addCyl(0.08, 0.08, 0.16, 6, shipCx + sgn * 2.15, cabFloorY + 2.28, aftZ - 15.44, warmWinMat);
  }
  // Interior cream wainscoting trim & mahogany dado rail along forward interior walls
  addBox(11.0, 1.05, 0.08, shipCx - 7.3, cabFloorY + 0.52, aftZ - 15.52, mahoganyMat, 8);
  addBox(11.0, 1.05, 0.08, shipCx + 7.3, cabFloorY + 0.52, aftZ - 15.52, mahoganyMat, 8);

  // --- ROOM 1 (Port-Forward): CREW MESS HALL & COAL-FIRED SHIP'S GALLEY (x ∈ [shipCx - 12, shipCx - 2.8], z ∈ [361.5, 374.5]) ---
  // Two bolted mahogany crew mess tables with wooden bench seating on both sides
  for (const tzMess of [364.8, 371.2]) {
    addBox(4.4, 0.12, 1.05, shipCx - 6.6, cabFloorY + 0.78, tzMess, mahoganyMat, 6);
    addBox(0.24, 0.74, 0.85, shipCx - 8.2, cabFloorY + 0.37, tzMess, steelDarkMat, 4);
    addBox(0.24, 0.74, 0.85, shipCx - 5.0, cabFloorY + 0.37, tzMess, steelDarkMat, 4);
    // Wooden benches flanking each mess table
    addBox(4.2, 0.09, 0.4, shipCx - 6.6, cabFloorY + 0.44, tzMess - 0.82, pierTimberMat, 4);
    addBox(4.2, 0.09, 0.4, shipCx - 6.6, cabFloorY + 0.44, tzMess + 0.82, pierTimberMat, 4);
    // Brass mugs & enamel plates set on table
    addCyl(0.08, 0.08, 0.14, 6, shipCx - 7.4, cabFloorY + 0.91, tzMess - 0.2, brassMat);
    addCyl(0.08, 0.08, 0.14, 6, shipCx - 5.8, cabFloorY + 0.91, tzMess + 0.2, brassMat);
    colliders.push({
      minX: shipCx - 8.9,
      maxX: shipCx - 4.3,
      minZ: tzMess - 1.05,
      maxZ: tzMess + 1.05,
      minY: cabFloorY,
      maxY: cabFloorY + 1.2,
    });
  }
  // Ship's Galley Cast-Iron Coal Range, Glowing Firebox, Overhead Copper Pot Rack & Prep Counter along Port bulkhead (z = 363.2)
  addBox(1.5, 0.95, 4.4, shipCx - 11.7, cabFloorY + 0.48, 363.2, steelDarkMat, 6);
  addBox(0.14, 0.42, 1.3, shipCx - 10.92, cabFloorY + 0.46, 363.2, galleyFireMat, 2); // Warm glowing coal stove firebox!
  addCyl(0.24, 0.28, 3.0, 8, shipCx - 11.8, cabFloorY + 2.4, 363.2, steelDarkMat); // Stove exhaust chimney
  addCyl(0.26, 0.24, 0.34, 8, shipCx - 11.5, cabFloorY + 1.12, 362.2, brassMat); // Copper galley stockpot
  addCyl(0.2, 0.22, 0.26, 8, shipCx - 11.5, cabFloorY + 1.08, 364.1, brassMat); // Copper kettle
  // Overhead hanging copper saucepan rack & oak butcher prep block
  addBox(0.12, 0.1, 3.2, shipCx - 11.2, cabFloorY + 2.75, 363.2, steelDarkMat, 2);
  for (const pzPan of [362.1, 362.8, 363.5, 364.2]) {
    addCyl(0.16, 0.16, 0.08, 8, shipCx - 11.2, cabFloorY + 2.45, pzPan, brassMat, 0, 0, Math.PI * 0.5);
  }
  addBox(1.1, 0.88, 1.4, shipCx - 11.7, cabFloorY + 0.44, 372.4, pierTimberMat, 4);
  colliders.push({ minX: shipCx - 12.6, maxX: shipCx - 10.8, minZ: 360.9, maxZ: 365.6, minY: cabFloorY, maxY: cabFloorY + 1.6 });

  // --- ROOM 2 (Starboard-Forward): OFFICERS' WARDROOM & LOUNGE (x ∈ [shipCx + 3.2, shipCx + 12.0], z ∈ [361.5, 374.5]) ---
  addBox(4.6, 0.14, 1.65, shipCx + 7.2, cabFloorY + 0.8, 368.0, mahoganyMat, 6);
  addBox(0.32, 0.76, 1.1, shipCx + 5.6, cabFloorY + 0.38, 368.0, mahoganyMat, 4);
  addBox(0.32, 0.76, 1.1, shipCx + 8.8, cabFloorY + 0.38, 368.0, mahoganyMat, 4);
  // Nautical table runner & brass ship's candelabra centerpiece
  addBox(3.4, 0.03, 0.52, shipCx + 7.2, cabFloorY + 0.88, 368.0, bunkWoolMat, 4);
  addCyl(0.14, 0.18, 0.28, 8, shipCx + 7.2, cabFloorY + 1.02, 368.0, brassMat);
  // Officers' chairs tucked neatly around wardroom table
  for (const cxCh of [shipCx + 5.6, shipCx + 7.2, shipCx + 8.8]) {
    for (const czOff of [-1.05, 1.05]) {
      addBox(0.54, 0.48, 0.54, cxCh, cabFloorY + 0.24, 368.0 + czOff, mahoganyMat, 2);
      addBox(0.54, 0.52, 0.1, cxCh, cabFloorY + 0.72, 368.0 + czOff + Math.sign(czOff) * 0.22, mahoganyMat, 2);
    }
  }
  colliders.push({ minX: shipCx + 4.8, maxX: shipCx + 9.6, minZ: 366.6, maxZ: 369.4, minY: cabFloorY, maxY: cabFloorY + 1.3 });
  // Starboard-forward built-in Ship's Log Bookcase, Brass Clock/Barometer & Sideboard Cabinet
  addBox(1.1, 2.2, 3.6, shipCx + 11.9, cabFloorY + 1.1, 363.2, mahoganyMat, 6);
  addBox(3.2, 0.96, 0.85, shipCx + 7.2, cabFloorY + 0.48, aftZ - 15.1, mahoganyMat, 4); // Mahogany sideboard credenza
  addCyl(0.28, 0.28, 0.12, 10, shipCx + 7.2, cabFloorY + 2.25, aftZ - 15.5, brassMat, Math.PI * 0.5, 0, 0); // Ship's clock
  addCyl(0.22, 0.22, 0.12, 10, shipCx + 8.3, cabFloorY + 2.25, aftZ - 15.5, brassMat, Math.PI * 0.5, 0, 0); // Aneroid barometer
  colliders.push({ minX: shipCx + 11.3, maxX: shipCx + 12.6, minZ: 361.3, maxZ: 365.1, minY: cabFloorY, maxY: cabFloorY + 2.3 });

  // --- ROOM 3 (Aft-Port & Aft-Starboard): CREW BERTHING BUNK CABINS (z ∈ [376.0, 390.0]) ---
  // Interior transverse divider walls separating forward lounges from aft crew berths (leaving wide open central corridor!)
  addCabinWallSeg(6.6, cabH, 0.26, shipCx - 9.2, deckY, 375.5, cabinWallMat);
  addCabinWallSeg(6.6, cabH, 0.26, shipCx + 9.2, deckY, 375.5, cabinWallMat);
  // 4 Double-Tier Marine Crew Bunk Beds & Wooden Sea Chests along port & starboard outer walls!
  for (const sgn of [-1, 1]) {
    const bxBunk = shipCx + sgn * 11.2;
    for (const bzBunk of [379.0, 385.5]) {
      for (const pxOff of [-0.65, 0.65]) {
        for (const pzOff of [-1.25, 1.25]) {
          addBox(0.08, 2.3, 0.08, bxBunk + pxOff, cabFloorY + 1.15, bzBunk + pzOff, steelDarkMat, 2);
        }
      }
      for (const byTier of [0.55, 1.65]) {
        addBox(1.28, 0.18, 2.45, bxBunk, cabFloorY + byTier, bzBunk, bunkWoolMat, 4);
        addBox(0.95, 0.14, 0.48, bxBunk, cabFloorY + byTier + 0.14, bzBunk - 0.88, pillowMat, 2);
      }
      addBox(0.75, 0.52, 1.15, shipCx + sgn * 9.5, cabFloorY + 0.26, bzBunk, pierTimberMat, 4);
      colliders.push({
        minX: bxBunk - 0.85,
        maxX: bxBunk + 0.85,
        minZ: bzBunk - 1.35,
        maxZ: bzBunk + 1.35,
        minY: cabFloorY,
        maxY: cabFloorY + 2.4,
      });
    }
  }

  // --- CENTRAL-AFT ENGINE ROOM UPPER CASING & STEAM MANIFOLD TRUNK (x ∈ [shipCx - 3.0, shipCx + 3.0], z ∈ [378.0, 386.5]) ---
  addBox(6.0, cabH, 8.2, shipCx, deckY + cabH * 0.5, 382.2, steelDarkMat, 10);
  colliders.push({ minX: shipCx - 3.1, maxX: shipCx + 3.1, minZ: 378.0, maxZ: 386.4, minY: cabFloorY, maxY: cabTopY });
  for (const sgn of [-1, 1]) {
    addCyl(0.32, 0.32, cabH - 0.2, 8, shipCx + sgn * 1.9, deckY + cabH * 0.5, 377.85, steelRustMat);
    addCyl(0.28, 0.28, 0.08, 8, shipCx + sgn * 1.9, cabFloorY + 1.45, 377.52, brassMat, Math.PI * 0.5, 0, 0);
  }
  addBox(2.4, 1.1, 0.16, shipCx, cabFloorY + 1.85, 378.02, steelDarkMat, 4);
  for (const gx of [-0.75, 0.0, 0.75]) {
    addCyl(0.18, 0.18, 0.08, 8, shipCx + gx, cabFloorY + 1.9, 377.9, brassMat, Math.PI * 0.5, 0, 0);
    addCyl(0.14, 0.14, 0.1, 8, shipCx + gx, cabFloorY + 1.9, 377.88, gaugeGlowMat, Math.PI * 0.5, 0, 0);
  }
  // Brass Builder's Plaque & Red Fire-Hose Reel mounted on Engine Trunk casing!
  addBox(1.85, 0.44, 0.08, shipCx, cabFloorY + 2.85, 377.98, brassMat, 4);
  addCyl(0.36, 0.36, 0.22, 10, shipCx - 3.14, cabFloorY + 1.55, 380.2, lifeRingMat, 0, 0, Math.PI * 0.5);
  addCyl(0.16, 0.2, 0.34, 8, shipCx - 3.24, cabFloorY + 0.42, 381.4, lifeRingMat); // Red fire bucket

  // Dim atmospheric warm brass bulkhead/ceiling cage lamps inside the Tier 1 ship cabin
  for (const [lxCab, lzCab] of [
    [shipCx, 364.5],
    [shipCx - 7.0, 368.0],
    [shipCx + 7.0, 368.0],
    [shipCx - 6.2, 382.5],
    [shipCx + 6.2, 382.5],
  ] as const) {
    addCyl(0.16, 0.22, 0.18, 8, lxCab, cabTopY - 0.22, lzCab, brassMat);
    addCyl(0.1, 0.1, 0.12, 6, lxCab, cabTopY - 0.34, lzCab, warmWinMat);
  }
  lightAnchors.push(
    { worldPos: new THREE.Vector3(shipCx - 6.6, cabTopY - 0.6, 367.5), color: 0xe0b472, baseIntensity: 0.34, distance: 15, decay: 1.95, phase: 1.2, isUnderground: false },
    { worldPos: new THREE.Vector3(shipCx + 6.6, cabTopY - 0.6, 367.5), color: 0xe0b472, baseIntensity: 0.34, distance: 15, decay: 1.95, phase: 2.3, isUnderground: false },
    { worldPos: new THREE.Vector3(shipCx, cabTopY - 0.6, 375.8), color: 0xdfb06c, baseIntensity: 0.32, distance: 16, decay: 1.95, phase: 3.1, isUnderground: false }
  );

  // ===========================================================================
  // TIER 2 HOLLOW WALKABLE OFFICERS' QUARTERS & CAPTAIN'S SALOON (y = 13.34..17.1m)
  // x ∈ [shipCx - 10.5, shipCx + 10.5], z ∈ [365.0, 389.0]
  // ===========================================================================
  const t2Y = 13.34;
  const t2H = 3.76;
  const t2MinX = shipCx - 10.5;
  const t2MaxX = shipCx + 10.5;
  const t2MinZ = aftZ - 11.0; // 365.0
  const t2MaxZ = aftZ + 13.0; // 389.0
  const t2T = 0.38;

  // Tier 2 warm teak interior floor (topY = 13.34m sits 4cm proud of 13.30m Boat Deck, cut cleanly around aligned Stair #1!)
  addSlabWithOpening(t2MinX + 0.25, t2MaxX - 0.25, t2MinZ + 0.25, t2MaxZ - 0.25, t2Y, 0.06, st1Hx0, st1Hx1, st1Hz0, st1Hz1, cabinFloorMat, t2Y);
  // Organized Stair #1 stairwell guardrails placed 10cm OUTSIDE opening (North & South sides; East top exit x = st1Hx1 open; West tucked under Stair #2!)
  addDetailedRailing(st1Hx0, t2Y, st1Hz0 - 0.1, st1Hx1, t2Y, st1Hz0 - 0.1, { railH: 0.96, postStep: 1.4, postMat: mahoganyMat, topMat: brassMat, midMat: mahoganyMat, toeBoard: false, addCollider: true, colliderHalfThick: 0.08, colliderMinYOffset: 0.08, finialMat: brassMat });
  addDetailedRailing(st1Hx0, t2Y, st1Hz1 + 0.1, st1Hx1, t2Y, st1Hz1 + 0.1, { railH: 0.96, postStep: 1.4, postMat: mahoganyMat, topMat: brassMat, midMat: mahoganyMat, toeBoard: false, addCollider: true, colliderHalfThick: 0.08, colliderMinYOffset: 0.08, finialMat: brassMat });

  // Tier 2 Pierced Exterior Walls: North promenade door (x=shipCx), Port & Starboard boat-deck doors (z=372.1), solid South wall
  addCabinWallSeg(9.1, t2H, t2T, shipCx - 5.95, 13.3, t2MinZ + t2T * 0.5);
  addCabinWallSeg(9.1, t2H, t2T, shipCx + 5.95, 13.3, t2MinZ + t2T * 0.5);
  addCabinWallSeg(2.8, t2H - 2.6, t2T, shipCx, 13.3 + 2.6, t2MinZ + t2T * 0.5);
  addCabinWallSeg(21.0, t2H, t2T, shipCx, 13.3, t2MaxZ - t2T * 0.5);
  // Mahogany interior wainscoting & white ceiling deck beams inside Tier 2 (clear of aligned Stair #2 opening z ∈ [371.95, 374.1]!)
  addBox(8.6, 0.98, 0.08, shipCx - 5.95, t2Y + 0.49, t2MinZ + t2T + 0.04, mahoganyMat, 6);
  addBox(8.6, 0.98, 0.08, shipCx + 5.95, t2Y + 0.49, t2MinZ + t2T + 0.04, mahoganyMat, 6);
  for (const bzT2 of [367.8, 371.4, 374.8, 379.5, 384.5]) {
    addBox(20.2, 0.2, 0.24, shipCx, 16.86, bzT2, shipSuperMat, 8);
  }
  for (const sgn of [-1, 1]) {
    const wxT2 = shipCx + sgn * (10.5 - t2T * 0.5);
    addCabinWallSeg(t2T, t2H, 5.8, wxT2, 13.3, 368.1); // z = 365.2..371.0
    addCabinWallSeg(t2T, t2H, 15.6, wxT2, 13.3, 381.0); // z = 373.2..388.8
    addCabinWallSeg(t2T, t2H - 2.5, 2.2, wxT2, 13.3 + 2.5, 372.1); // Door header z = 372.1
    for (const pzP2 of [367.8, 376.5, 381.5, 386.0]) {
      addCyl(0.32, 0.32, 0.14, 10, shipCx + sgn * 10.54, 15.35, pzP2, brassMat, 0, 0, Math.PI * 0.5);
      addCyl(0.22, 0.22, 0.18, 10, shipCx + sgn * 10.56, 15.35, pzP2, warmWinMat, 0, 0, Math.PI * 0.5);
    }
  }
  // Tier 2 Interior Furnishings: Captain's Saloon (Port), Officers' Staterooms (Starboard) & Engine Uptake Casing (Aft)
  // Crimson woven saloon rug, Captain's Mahogany Writing Desk, Coffee Table, Brass Globe & Lounge Settee (Port)
  addBox(4.2, 0.02, 7.6, shipCx - 7.6, t2Y + 0.015, 372.0, bunkWoolMat, 6);
  addBox(2.4, 0.84, 1.15, shipCx - 7.8, t2Y + 0.42, 368.2, mahoganyMat, 6);
  addSignBox(1.4, 0.03, 0.85, shipCx - 7.8, t2Y + 0.86, 368.2, chartMat);
  addCyl(0.06, 0.1, 0.38, 6, shipCx - 8.6, t2Y + 1.03, 368.0, brassMat);
  addCyl(0.12, 0.2, 0.14, 8, shipCx - 8.6, t2Y + 1.24, 368.0, gaugeGlowMat);
  // Mahogany coffee table & brass ship's globe in front of Captain's settee
  addBox(1.6, 0.48, 0.78, shipCx - 7.4, t2Y + 0.24, 373.8, mahoganyMat, 4);
  addCyl(0.18, 0.18, 0.32, 8, shipCx - 7.4, t2Y + 0.64, 373.8, brassMat);
  addBox(3.2, 0.46, 1.0, shipCx - 7.4, t2Y + 0.23, 375.6, bunkWoolMat, 4); // Captain's leather/wool settee
  addBox(3.2, 0.58, 0.24, shipCx - 7.4, t2Y + 0.68, 376.0, bunkWoolMat, 4);
  // Port-aft mahogany wardrobe cabinet & nautical wall chart
  addBox(1.2, 2.25, 2.6, shipCx - 9.4, t2Y + 1.12, 383.5, mahoganyMat, 4);
  colliders.push(
    { minX: shipCx - 9.2, maxX: shipCx - 6.4, minZ: 367.5, maxZ: 368.9, minY: t2Y, maxY: t2Y + 1.4 },
    { minX: shipCx - 9.1, maxX: shipCx - 5.7, minZ: 375.0, maxZ: 376.2, minY: t2Y, maxY: t2Y + 1.1 },
    { minX: shipCx - 10.1, maxX: shipCx - 8.7, minZ: 382.1, maxZ: 384.9, minY: t2Y, maxY: t2Y + 2.3 }
  );
  // First Mate & Chief Engineer Single Berths & Desks (Starboard: x ∈ [shipCx + 5.2, shipCx + 9.8], z ∈ [367..386])
  for (const bzOff of [368.2, 377.5, 383.8]) {
    addBox(1.35, 0.58, 2.35, shipCx + 9.0, t2Y + 0.29, bzOff, mahoganyMat, 4);
    addBox(1.26, 0.16, 2.25, shipCx + 9.0, t2Y + 0.66, bzOff, bunkWoolMat, 4);
    addBox(0.9, 0.12, 0.45, shipCx + 9.0, t2Y + 0.78, bzOff - 0.8, pillowMat, 2);
    colliders.push({ minX: shipCx + 8.2, maxX: shipCx + 9.8, minZ: bzOff - 1.25, maxZ: bzOff + 1.25, minY: t2Y, maxY: t2Y + 1.2 });
  }
  // Tier 2 Aft Engine Uptake Trunk (z = 378.5..386.0) + Hanging Brass Ceiling Lamps
  addBox(5.6, t2H, 7.4, shipCx, 13.3 + t2H * 0.5, 382.2, steelDarkMat, 10);
  colliders.push({ minX: shipCx - 2.9, maxX: shipCx + 2.9, minZ: 378.4, maxZ: 386.0, minY: t2Y, maxY: 17.1 });
  for (const [lxT2, lzT2] of [
    [shipCx - 6.8, 371.5],
    [shipCx + 5.6, 372.5],
    [shipCx - 5.8, 382.5],
    [shipCx + 5.6, 382.5],
  ] as const) {
    addCyl(0.14, 0.2, 0.16, 8, lxT2, 16.82, lzT2, brassMat);
    addCyl(0.09, 0.09, 0.12, 6, lxT2, 16.7, lzT2, warmWinMat);
  }
  lightAnchors.push(
    { worldPos: new THREE.Vector3(shipCx - 5.2, 16.5, 371.5), color: 0xe2b878, baseIntensity: 0.32, distance: 15, decay: 1.95, phase: 1.8, isUnderground: false },
    { worldPos: new THREE.Vector3(shipCx + 5.2, 16.5, 373.0), color: 0xe2b878, baseIntensity: 0.32, distance: 15, decay: 1.95, phase: 2.9, isUnderground: false }
  );

  // Tier 2 Ceiling / Tier 3 Deck Roof Slab (topY = 17.10m — cleanly below Tier 3's 17.14m teak floor!) with stairwell opening aligned beneath Stair #3!
  const st2Hx0 = shipCx - 0.9;
  const st2Hx1 = shipCx + 2.8;
  const st2Hz0 = 371.95;
  const st2Hz1 = 374.1;
  addSlabWithOpening(shipCx - 10.8, shipCx + 10.8, aftZ - 11.3, aftZ + 13.3, 17.1, 0.24, st2Hx0, st2Hx1, st2Hz0, st2Hz1, shipDeckMat, 17.1, true);
  // Interior Staircase #2 (Tier 2 13.34m -> Tier 3 17.14m, climbing EAST directly aligned below Bridge Stair #3 & above Stair #1!)
  addShipStairFlight({
    minX: shipCx - 2.6,
    maxX: shipCx + 2.8,
    minZ: 372.05,
    maxZ: 373.95,
    axis: 'x',
    dir: 1,
    yLow: t2Y,
    yHigh: 17.14,
    isInterior: true,
    steps: 14,
  });

  // ===========================================================================
  // TIER 3 HOLLOW WALKABLE CAPTAIN'S SEA CABIN & RADIO/CHART ROOM (y = 17.14..21.0m)
  // x ∈ [shipCx - 8.25, shipCx + 8.25], z ∈ [367.4, 383.0] (front aligned with Bridge ceiling!)
  // ===========================================================================
  const t3Y = 17.14;
  const t3H = 3.86;
  const t3NorthH = INDUSTRIAL_SHIP_BRIDGE_Y - 0.34 - 17.1; // 3.56m: meets underside of Bridge Wing Deck (20.66m) cleanly with zero coplanar!
  const t3MinX = shipCx - 8.25;
  const t3MaxX = shipCx + 8.25;
  const t3MinZ = aftZ - 8.6; // 367.4 — flush with Bridge Wing Deck ceiling front edge & expands Tier 2 forward walkway!
  const t3MaxZ = aftZ + 7.0; // 383.0
  const t3T = 0.36;

  addSlabWithOpening(t3MinX + 0.25, t3MaxX - 0.25, t3MinZ + 0.25, t3MaxZ - 0.25, t3Y, 0.06, st2Hx0, st2Hx1, st2Hz0, st2Hz1, cabinFloorMat, t3Y);
  // Organized Stair #2 stairwell guardrails placed 10cm OUTSIDE opening (North & South sides; East top exit x = st2Hx1 open; West tucked under Stair #3!)
  addDetailedRailing(st2Hx0, t3Y, st2Hz0 - 0.1, st2Hx1, t3Y, st2Hz0 - 0.1, { railH: 0.96, postStep: 1.4, postMat: mahoganyMat, topMat: brassMat, midMat: mahoganyMat, toeBoard: false, addCollider: true, colliderHalfThick: 0.08, colliderMinYOffset: 0.08, finialMat: brassMat });
  addDetailedRailing(st2Hx0, t3Y, st2Hz1 + 0.1, st2Hx1, t3Y, st2Hz1 + 0.1, { railH: 0.96, postStep: 1.4, postMat: mahoganyMat, topMat: brassMat, midMat: mahoganyMat, toeBoard: false, addCollider: true, colliderHalfThick: 0.08, colliderMinYOffset: 0.08, finialMat: brassMat });

  // Tier 3 Pierced Exterior Walls: North door (x=shipCx, flush under Bridge ceiling), Starboard door (z=370.5), Port & South walls
  addCabinWallSeg(6.95, t3NorthH, t3T, shipCx - 4.78, 17.1, t3MinZ + t3T * 0.5);
  addCabinWallSeg(6.95, t3NorthH, t3T, shipCx + 4.78, 17.1, t3MinZ + t3T * 0.5);
  addCabinWallSeg(2.6, t3NorthH - 2.6, t3T, shipCx, 17.1 + 2.6, t3MinZ + t3T * 0.5);
  addCabinWallSeg(16.5, t3H, t3T, shipCx, 17.1, t3MaxZ - t3T * 0.5);
  addCabinWallSeg(t3T, t3H, 14.88, t3MinX + t3T * 0.5, 17.1, 375.2); // z = 367.76..382.64
  addCabinWallSeg(t3T, t3H, 1.64, t3MaxX - t3T * 0.5, 17.1, 368.58); // z = 367.76..369.40
  addCabinWallSeg(t3T, t3H, 11.04, t3MaxX - t3T * 0.5, 17.1, 377.12); // z = 371.60..382.64
  addCabinWallSeg(t3T, t3H - 2.5, 2.2, t3MaxX - t3T * 0.5, 17.1 + 2.5, 370.5);
  // Tier 3 Interior Wainscoting, Ceiling Beams, Brass Voice-Tube Pipe & Wall Chart!
  for (const bzT3 of [369.0, 374.5, 379.5]) {
    addBox(15.6, 0.2, 0.22, shipCx, 20.68, bzT3, shipSuperMat, 8);
  }
  addBox(15.5, 0.92, 0.08, shipCx, t3Y + 0.46, t3MaxZ - t3T - 0.04, mahoganyMat, 8);
  addSignBox(3.4, 1.6, 0.08, shipCx - 0.5, t3Y + 1.85, t3MaxZ - t3T - 0.06, chartMat); // Framed Atlantic wall chart
  addCyl(0.08, 0.08, 3.6, 8, shipCx + 3.0, t3Y + 1.8, 369.15, brassMat); // Brass voice-tube pipe aligned up to Wheelhouse!
  addCyl(0.14, 0.2, 0.16, 8, shipCx, 20.65, 370.2, brassMat);
  addCyl(0.09, 0.09, 0.12, 6, shipCx, 20.53, 370.2, warmWinMat);
  // Tier 3 Furnishings: Captain's Night Sea Berth (Aft-Port) + Large Chart/Plotting Table & Shortwave Radio Racks (Starboard)
  addBox(1.4, 0.58, 2.4, shipCx - 6.8, t3Y + 0.29, 378.5, mahoganyMat, 4);
  addBox(1.3, 0.16, 2.3, shipCx - 6.8, t3Y + 0.66, 378.5, bunkWoolMat, 4);
  addBox(0.95, 0.12, 0.45, shipCx - 6.8, t3Y + 0.78, 377.7, pillowMat, 2);
  addBox(0.62, 0.68, 0.62, shipCx - 6.8, t3Y + 0.34, 380.4, mahoganyMat, 2); // Sea nightstand
  colliders.push({ minX: shipCx - 7.6, maxX: shipCx - 6.0, minZ: 377.2, maxZ: 380.8, minY: t3Y, maxY: t3Y + 1.2 });
  // Starboard Radio & Weather Plotting Room (plotting table aft-starboard, clear of North & Starboard doorways!)
  addBox(2.8, 0.92, 1.5, shipCx + 5.2, t3Y + 0.46, 379.5, mahoganyMat, 6);
  addSignBox(2.3, 0.03, 1.15, shipCx + 5.2, t3Y + 0.94, 379.5, chartMat);
  addBox(2.6, 2.0, 0.85, shipCx + 5.2, t3Y + 1.0, 376.4, steelDarkMat, 6); // Shortwave radio rack
  addBox(0.6, 0.35, 0.08, shipCx + 4.6, t3Y + 1.45, 375.94, gaugeGlowMat, 2);
  addBox(0.6, 0.35, 0.08, shipCx + 5.8, t3Y + 1.45, 375.94, warmWinMat, 2);
  addBox(2.4, 0.08, 0.55, shipCx + 5.2, t3Y + 0.82, 375.7, mahoganyMat, 4); // Radio operator key desk ledge
  addBox(0.24, 0.08, 0.14, shipCx + 5.2, t3Y + 0.9, 375.65, brassMat, 2); // Brass Morse telegraph key
  addCyl(0.24, 0.24, 0.54, 8, shipCx + 5.2, t3Y + 0.27, 374.8, steelDarkMat); // Radio operator swivel stool
  colliders.push(
    { minX: shipCx + 3.7, maxX: shipCx + 6.7, minZ: 378.7, maxZ: 380.3, minY: t3Y, maxY: t3Y + 1.3 },
    { minX: shipCx + 3.8, maxX: shipCx + 6.6, minZ: 375.4, maxZ: 377.0, minY: t3Y, maxY: t3Y + 2.1 }
  );
  lightAnchors.push(
    { worldPos: new THREE.Vector3(shipCx, 20.3, 370.2), color: 0xe2b878, baseIntensity: 0.3, distance: 14, decay: 1.95, phase: 0.9, isUnderground: false }
  );

  // Exterior deckhouse brass portholes & windows (strictly clear of open Tier 1, Tier 2, Tier 3 central doorways!)
  for (let wx = -10.5; wx <= 10.5; wx += 3.5) {
    if (Math.abs(wx) > 2.2) {
      addCyl(0.42, 0.42, 0.14, 10, shipCx + wx, deckY + 2.25, aftZ - 16.06, brassMat, Math.PI * 0.5, 0, 0);
      addCyl(0.3, 0.3, 0.18, 10, shipCx + wx, deckY + 2.25, aftZ - 16.08, warmWinMat, Math.PI * 0.5, 0, 0);
    }
    if (Math.abs(wx) > 2.0 && Math.abs(wx) <= 8.0) addBox(1.2, 0.9, 0.16, shipCx + wx, 15.3, aftZ - 11.08, warmWinMat, 4);
    if (Math.abs(wx) > 2.0 && Math.abs(wx) <= 6.0) addBox(1.2, 0.9, 0.16, shipCx + wx, 19.2, t3MinZ - 0.08, warmWinMat, 4);
  }

  // Organized Tier 1 Boat Deck Perimeter Railings (cleanly open at Exterior Flight 1 top x ∈ [shipCx + 10.45, shipCx + 12.55]!)
  addDetailedRailing(shipCx - 13.1, 13.3, aftZ - 16.1, shipCx + 10.42, 13.3, aftZ - 16.1, { railH: 1.04, postStep: 2.2, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx + 12.58, 13.3, aftZ - 16.1, shipCx + 13.1, 13.3, aftZ - 16.1, { railH: 1.04, postStep: 1.0, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx - 13.1, 13.3, aftZ - 16.1, shipCx - 13.1, 13.3, aftZ + 16.0, { railH: 1.04, postStep: 2.4, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx + 13.1, 13.3, aftZ - 16.1, shipCx + 13.1, 13.3, aftZ + 16.0, { railH: 1.04, postStep: 2.4, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx - 13.1, 13.3, aftZ + 16.0, shipCx + 13.1, 13.3, aftZ + 16.0, { railH: 1.04, postStep: 2.4, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });

  // Tier 2 NE Balcony Landing (grounded on structural steel column!) connecting Exterior Flight 2 -> Tier 2 Promenade!
  addBox(1.6, 0.24, 3.0, shipCx + 10.0, 17.0, 363.5, shipDeckMat, 6);
  addBox(0.28, 3.7, 0.28, shipCx + 10.6, 15.15, 362.18, shipSuperMat, 4); // Structural corner stanchion down to Boat Deck!
  floors.push({ minX: shipCx + 9.2, maxX: shipCx + 10.8, minZ: 362.0, maxZ: 365.2, y: 17.1 });
  // Organized Tier 2 Promenade & NE Balcony Railings (closed continuously along Starboard; open on Port z ∈ [365.0, 367.25] for Bridge Flight 3!)
  addDetailedRailing(shipCx - 10.6, 17.1, 364.85, shipCx + 9.15, 17.1, 364.85, { railH: 1.04, postStep: 2.2, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx + 9.3, 17.1, 362.05, shipCx + 10.6, 17.1, 362.05, { railH: 1.04, postStep: 1.5, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx + 10.6, 17.1, 362.05, shipCx + 10.6, 17.1, 389.0, { railH: 1.04, postStep: 2.4, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx - 10.6, 17.1, 367.25, shipCx - 10.6, 17.1, 389.0, { railH: 1.04, postStep: 2.4, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx - 10.6, 17.1, 389.0, shipCx + 10.6, 17.1, 389.0, { railH: 1.04, postStep: 2.4, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });

  // --- WALKABLE PANORAMIC NAVIGATION BRIDGE & WHEELHOUSE INTERIOR (y = 21.0..24.3m) ---
  const brY = INDUSTRIAL_SHIP_BRIDGE_Y; // 21.0
  const whFloorY = brY + 0.04; // 21.04m teak wheelhouse floor
  const whH = 3.3;
  const whMinX = shipCx - 7.25;
  const whMaxX = shipCx + 7.25;
  const whMinZ = aftZ - 8.1; // 367.9
  const whMaxZ = aftZ - 1.5; // 374.5 (generous 6.6m depth for spacious Interior Stair #3 & helm!)
  const whMidZ = (whMinZ + whMaxZ) * 0.5; // 371.2
  const whT = 0.32;

  // Interior Staircase #3 (Tier 3 17.14m -> Navigation Bridge Wheelhouse 21.04m, climbing EAST flush along aft mahogany wall!)
  const st3Hx0 = shipCx - 2.7;
  const st3Hx1 = shipCx + 2.8;
  const st3Hz0 = 371.95;
  const st3Hz1 = 374.1;
  addShipStairFlight({
    minX: shipCx - 2.6,
    maxX: shipCx + 2.8,
    minZ: 372.05,
    maxZ: 373.95,
    axis: 'x',
    dir: 1,
    yLow: t3Y,
    yHigh: whFloorY,
    isInterior: true,
    steps: 14,
    rightRail: false, // South edge sits cleanly flush against the solid Aft Wheelhouse mahogany bulkhead!
  });

  // Full 32m Bridge Wing Deck + Port Flight 3 Landing Apron + Teak Wheelhouse Floor (cut cleanly around Interior Stair #3!)
  addSlabWithOpening(shipCx - halfBeam, shipCx + halfBeam, aftZ - 8.6, whMaxZ + 0.1, brY - 0.02, 0.32, st3Hx0, st3Hx1, st3Hz0, st3Hz1, shipDeckMat, undefined, true);
  addBox(2.4, 0.32, 2.7, shipCx - 14.8, brY - 0.16, 366.15, shipDeckMat, 6);
  addSlabWithOpening(whMinX + 0.2, whMaxX - 0.2, whMinZ + 0.2, whMaxZ - 0.2, whFloorY, 0.06, st3Hx0, st3Hx1, st3Hz0, st3Hz1, cabinFloorMat, whFloorY);
  // Organized Stair #3 brass guardrails inside Wheelhouse placed 10cm OUTSIDE opening (open on East top exit x = st3Hx1!)
  addDetailedRailing(st3Hx0 - 0.1, whFloorY, st3Hz0 - 0.1, st3Hx1, whFloorY, st3Hz0 - 0.1, { railH: 0.96, postStep: 1.4, postMat: mahoganyMat, topMat: brassMat, midMat: mahoganyMat, toeBoard: false, addCollider: true, colliderHalfThick: 0.08, colliderMinYOffset: 0.08, finialMat: brassMat });
  addDetailedRailing(st3Hx0 - 0.1, whFloorY, st3Hz0 - 0.1, st3Hx0 - 0.1, whFloorY, st3Hz1, { railH: 0.96, postStep: 1.0, postMat: mahoganyMat, topMat: brassMat, midMat: mahoganyMat, toeBoard: false, addCollider: true, colliderHalfThick: 0.08, colliderMinYOffset: 0.08, finialMat: brassMat });

  // Forward Panoramic Pilothouse Wall (z = 368.06): Waist bulkhead + Upper header + 6 teak window mullions + clear glass!
  addCabinWallSeg(14.5, 1.15, whT, shipCx, brY, whMinZ + whT * 0.5, shipSuperMat); // Lower waist (21.0..22.15)
  addBox(13.8, 1.12, 0.08, shipCx, brY + 0.56, whMinZ + whT + 0.04, mahoganyMat, 8); // Interior mahogany wainscot
  addCabinWallSeg(14.5, 0.72, whT, shipCx, brY + 2.58, whMinZ + whT * 0.5, shipSuperMat); // Upper cornice header (23.58..24.3)
  for (const mxWin of [-7.09, -4.6, -2.3, 0.0, 2.3, 4.6, 7.09]) {
    const mw = Math.abs(mxWin) > 6.5 ? 0.34 : 0.14;
    addBox(mw, 1.44, whT, shipCx + mxWin, brY + 1.86, whMinZ + whT * 0.5, Math.abs(mxWin) > 6.5 ? shipSuperMat : mahoganyMat, 4);
  }
  addBox(13.8, 1.4, 0.05, shipCx, brY + 1.86, whMinZ + whT * 0.5, bridgeGlassMat, 8);

  // Aft Wheelhouse Wall (z = 374.34) — solid mahogany-lined bulkhead with brass barometer & deckhead ceiling beams
  addCabinWallSeg(14.5, whH, whT, shipCx, brY, whMaxZ - whT * 0.5, shipSuperMat);
  addBox(13.8, whH - 0.15, 0.08, shipCx, brY + whH * 0.5, whMaxZ - whT - 0.04, mahoganyMat, 10);
  addCyl(0.24, 0.24, 0.1, 10, shipCx + 3.4, whFloorY + 2.05, whMaxZ - whT - 0.1, brassMat, Math.PI * 0.5, 0, 0);
  for (const bxWh of [-4.4, -1.5, 1.5, 4.4]) {
    addBox(0.18, 0.18, 6.0, shipCx + bxWh, brY + whH - 0.18, whMidZ, mahoganyMat, 4);
  }
  addCyl(0.14, 0.2, 0.16, 8, shipCx, brY + whH - 0.26, whMinZ + 2.2, brassMat);
  addCyl(0.08, 0.08, 0.12, 6, shipCx, brY + whH - 0.38, whMinZ + 2.2, warmWinMat);

  // Port & Starboard Wheelhouse Side Walls with OPEN 2.0m × 2.5m Wing Doors (z ∈ [369.8, 371.8])!
  for (const sgn of [-1, 1]) {
    const wxWh = shipCx + sgn * (7.25 - whT * 0.5);
    addCabinWallSeg(whT, whH, 1.9, wxWh, brY, whMinZ + 0.95, shipSuperMat);
    addCabinWallSeg(whT, whH, 2.7, wxWh, brY, whMaxZ - 1.35, shipSuperMat);
    addCabinWallSeg(whT, whH - 2.5, 2.0, wxWh, brY + 2.5, 370.8, shipSuperMat);
    addBox(whT + 0.1, 0.14, 2.15, wxWh, brY + 2.54, 370.8, mahoganyMat, 4);
  }

  // Wheelhouse Roof Slab ("Monkey Island") + Watertight Shadow Casters + Rooftop Harbor Searchlight!
  addBox(15.2, 0.35, 7.2, shipCx, brY + whH + 0.12, whMidZ, shipDeckMat, 10);
  pushBoxCaster(shipCx, brY + whH + 0.12, whMidZ, 15.0, 0.4, 7.0);
  addCyl(0.22, 0.32, 0.95, 8, shipCx, brY + whH + 0.78, whMinZ + 1.2, brassMat);
  addCyl(0.36, 0.36, 0.82, 10, shipCx, brY + whH + 1.38, whMinZ + 1.2, brassMat, Math.PI * 0.5, 0, 0);
  addCyl(0.3, 0.3, 0.08, 10, shipCx, brY + whH + 1.38, whMinZ + 0.78, warmWinMat, Math.PI * 0.5, 0, 0);
  addCyl(0.18, 0.24, 1.15, 8, shipCx + 3.2, brY + whH + 0.86, whMidZ, brassMat);

  // --- DETAILED 1930s NAVIGATION BRIDGE INSTRUMENTS & FURNISHINGS (Inside Wheelhouse!) ---
  const helmZ = whMinZ + 1.35; // 369.25
  addCyl(0.26, 0.36, 1.12, 10, shipCx, whFloorY + 0.56, helmZ - 0.18, mahoganyMat);
  addCyl(0.24, 0.26, 0.36, 10, shipCx, whFloorY + 1.26, helmZ - 0.18, brassMat);
  addCyl(0.14, 0.14, 0.06, 8, shipCx, whFloorY + 1.34, helmZ - 0.04, gaugeGlowMat, Math.PI * 0.35, 0, 0);
  addBox(0.95, 0.08, 0.08, shipCx, whFloorY + 1.14, helmZ - 0.18, brassMat, 2);
  addCyl(0.13, 0.13, 0.22, 8, shipCx - 0.48, whFloorY + 1.18, helmZ - 0.18, navRedMat);
  addCyl(0.13, 0.13, 0.22, 8, shipCx + 0.48, whFloorY + 1.18, helmZ - 0.18, navGreenMat);
  addCyl(0.11, 0.11, 0.32, 8, shipCx, whFloorY + 1.08, helmZ + 0.18, brassMat, Math.PI * 0.5, 0, 0);
  for (let sp = 0; sp < 4; sp++) {
    const ang = (sp * Math.PI) / 4;
    addBox(1.08, 0.055, 0.055, shipCx, whFloorY + 1.08, helmZ + 0.28, mahoganyMat, 2, 0, 0, ang);
  }
  for (let rim = 0; rim < 8; rim++) {
    const ang = (rim * Math.PI) / 4;
    addBox(0.32, 0.075, 0.075, shipCx + Math.cos(ang) * 0.38, whFloorY + 1.08 + Math.sin(ang) * 0.38, helmZ + 0.28, brassMat, 2, 0, 0, ang + Math.PI * 0.5);
  }
  colliders.push({ minX: shipCx - 0.65, maxX: shipCx + 0.65, minZ: helmZ - 0.45, maxZ: helmZ + 0.45, minY: whFloorY, maxY: whFloorY + 1.5 });

  for (const sgn of [-1, 1]) {
    const tx = shipCx + sgn * 1.65;
    addCyl(0.11, 0.22, 1.08, 8, tx, whFloorY + 0.54, helmZ, brassMat);
    addCyl(0.3, 0.3, 0.22, 12, tx, whFloorY + 1.24, helmZ, brassMat, 0, 0, Math.PI * 0.5);
    addSignBox(0.26, 0.44, 0.44, tx, whFloorY + 1.24, helmZ, telegraphDialMat);
    addBox(0.06, 0.42, 0.05, tx + sgn * 0.16, whFloorY + 1.46, helmZ - 0.08, brassMat, 2, 0.35, 0, 0);
  }
  // Captain's helmsman chair, brass speaking tube & mahogany binocular box
  addCyl(0.08, 0.22, 0.72, 8, shipCx - 3.2, whFloorY + 0.36, helmZ + 0.25, steelDarkMat);
  addBox(0.62, 0.12, 0.58, shipCx - 3.2, whFloorY + 0.74, helmZ + 0.25, mahoganyMat, 2);
  addBox(0.62, 0.56, 0.12, shipCx - 3.2, whFloorY + 1.06, helmZ + 0.52, mahoganyMat, 2);
  addCyl(0.07, 0.07, 1.38, 8, shipCx + 3.0, whFloorY + 0.69, helmZ - 0.1, brassMat);
  addCyl(0.14, 0.06, 0.18, 8, shipCx + 3.0, whFloorY + 1.42, helmZ - 0.02, brassMat, 0.45, 0, 0);
  addBox(0.45, 0.34, 0.24, shipCx + 3.9, whFloorY + 0.92, whMinZ + whT + 0.16, mahoganyMat, 2); // Binocular box
  addBox(1.3, 0.28, 0.14, shipCx, brY + 2.75, whMinZ + whT + 0.08, brassMat, 2);
  addBox(0.95, 0.14, 0.08, shipCx, brY + 2.75, whMinZ + whT + 0.14, gaugeGlowMat, 2);

  // Aft-Starboard Nautical Chart Table & Aft-Port Wireless Radio Desk (flanking Interior Stair #3 cleanly with generous landing!)
  const chartX = shipCx + 5.2;
  const chartZ = whMaxZ - 1.1;
  addBox(2.3, 0.96, 1.25, chartX, whFloorY + 0.48, chartZ, mahoganyMat, 6);
  addSignBox(1.95, 0.03, 1.02, chartX, whFloorY + 0.98, chartZ, chartMat);
  addBox(0.55, 0.02, 0.08, chartX - 0.4, whFloorY + 1.0, chartZ + 0.2, brassMat, 2, 0, 0.28, 0);
  addCyl(0.04, 0.08, 0.42, 6, chartX + 0.85, whFloorY + 1.18, chartZ - 0.32, brassMat);
  addCyl(0.12, 0.2, 0.14, 8, chartX + 0.85, whFloorY + 1.4, chartZ - 0.32, gaugeGlowMat);
  colliders.push({ minX: chartX - 1.2, maxX: chartX + 1.2, minZ: chartZ - 0.65, maxZ: chartZ + 0.65, minY: whFloorY, maxY: whFloorY + 1.4 });

  const radX = shipCx - 5.2;
  const radZ = whMaxZ - 1.1;
  addBox(2.3, 0.86, 1.15, radX, whFloorY + 0.43, radZ, mahoganyMat, 6);
  addBox(1.6, 0.82, 0.55, radX, whFloorY + 1.27, radZ + 0.22, steelDarkMat, 4);
  addBox(0.36, 0.26, 0.08, radX - 0.4, whFloorY + 1.32, radZ - 0.06, gaugeGlowMat, 2);
  addBox(0.36, 0.26, 0.08, radX + 0.38, whFloorY + 1.32, radZ - 0.06, warmWinMat, 2);
  addBox(0.24, 0.08, 0.14, radX + 0.1, whFloorY + 0.9, radZ - 0.28, brassMat, 2);
  colliders.push({ minX: radX - 1.2, maxX: radX + 1.2, minZ: radZ - 0.62, maxZ: radZ + 0.62, minY: whFloorY, maxY: whFloorY + 1.7 });

  // Organized Front Bridge Dodger & Bridge-Wing Perimeter Railings (split cleanly around Wheelhouse & open at PORT Flight 3 landing!)
  addBox(29.8, 1.15, 0.24, shipCx + 1.1, brY + 0.58, aftZ - 8.55, shipSuperMat, 10);
  addBox(29.8, 0.08, 0.3, shipCx + 1.1, brY + 1.18, aftZ - 8.55, mahoganyMat, 10);
  addDetailedRailing(shipCx - halfBeam + 0.2, brY, 364.85, shipCx - halfBeam + 0.2, brY, whMaxZ + 0.05, { railH: 1.06, postStep: 1.8, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx - halfBeam + 0.2, brY, 364.85, shipCx - 14.0, brY, 364.85, { railH: 1.06, postStep: 1.2, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(shipCx + halfBeam - 0.2, brY, aftZ - 8.55, shipCx + halfBeam - 0.2, brY, whMaxZ + 0.05, { railH: 1.06, postStep: 1.6, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  // South Bridge-Wing railings cleanly split on Port & Starboard wings (never clipping through Aft Wheelhouse wall!)
  addDetailedRailing(shipCx - halfBeam + 0.2, brY, whMaxZ + 0.05, whMinX - 0.05, brY, whMaxZ + 0.05, { railH: 1.06, postStep: 2.0, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  addDetailedRailing(whMaxX + 0.05, brY, whMaxZ + 0.05, shipCx + halfBeam - 0.2, brY, whMaxZ + 0.05, { railH: 1.06, postStep: 2.0, postMat: shipSuperMat, topMat: mahoganyMat, midMat: shipSuperMat, addCollider: true });
  for (const sgn of [-1, 1]) {
    const wxWing = shipCx + sgn * 13.4;
    addCyl(0.11, 0.18, 1.1, 8, wxWing, brY + 0.55, aftZ - 7.3, brassMat);
    addCyl(0.24, 0.24, 0.18, 10, wxWing, brY + 1.18, aftZ - 7.3, brassMat);
    addCyl(0.42, 0.42, 0.14, 10, shipCx + sgn * 10.6, brY + 0.68, aftZ - 8.38, lifeRingMat, Math.PI * 0.5, 0, 0);
  }
  colliders.push({ minX: shipCx - 13.8, maxX: shipCx + halfBeam, minZ: aftZ - 8.75, maxZ: aftZ - 8.35, minY: brY - 0.2, maxY: brY + 1.4 });
  addBox(0.55, 0.55, 0.55, shipCx - halfBeam + 0.3, brY + 1.35, aftZ - 8.4, navRedMat, 2);
  addBox(0.55, 0.55, 0.55, shipCx + halfBeam - 0.3, brY + 1.35, aftZ - 8.4, navGreenMat, 2);

  // Port & Starboard Navigation Bridge Wings & Port Flight 3 Top Landing floors
  floors.push(
    { minX: shipCx - halfBeam + 0.3, maxX: whMinX + 0.35, minZ: aftZ - 8.6, maxZ: whMaxZ + 0.1, y: brY },
    { minX: whMaxX - 0.35, maxX: shipCx + halfBeam - 0.3, minZ: aftZ - 8.6, maxZ: whMaxZ + 0.1, y: brY },
    { minX: shipCx - halfBeam + 0.3, maxX: shipCx - 13.8, minZ: 364.8, maxZ: aftZ - 8.4, y: brY }
  );

  // Reoriented, Zero-Collision Exterior Companionway Stairs (Flights 1 & 2 Starboard, Flight 3 moved to Port side!)
  // Flight 1: Main Deck (9.2m) -> Tier 1 Boat Deck (13.3m), climbing South (+Z) into NE Boat Deck opening
  addShipStairFlight({
    minX: shipCx + 10.5,
    maxX: shipCx + 12.5,
    minZ: aftZ - 23.0,
    maxZ: aftZ - 16.0,
    axis: 'z',
    dir: 1,
    yLow: deckY,
    yHigh: 13.3,
    steps: 15,
  });
  // Flight 2: Tier 1 Boat Deck (13.3m) -> Tier 2 NE Balcony Landing (17.1m), climbing EAST (+X) parallel to & 0.9m clear of Tier 2 North Wall!
  addShipStairFlight({
    minX: shipCx + 3.4,
    maxX: shipCx + 9.4,
    minZ: 362.1,
    maxZ: 364.1,
    axis: 'x',
    dir: 1,
    yLow: 13.3,
    yHigh: 17.1,
    steps: 14,
  });
  // Flight 3: Tier 2 Port Promenade (17.1m) -> Port Bridge Wing Landing (21.0m), climbing WEST (-X) completely clear of starboard stairs & pier!
  addShipStairFlight({
    minX: shipCx - 14.2,
    maxX: shipCx - 9.2,
    minZ: 365.1,
    maxZ: 367.1,
    axis: 'x',
    dir: -1,
    yLow: 17.1,
    yHigh: brY,
    steps: 14,
  });

  // Aft Fantail Deck Details: Steam Docking Capstan, Mooring Bitts & Coiled Hemp Lines (z = 396..401, clear of aft cabin doorway!)
  addCyl(0.42, 0.5, 1.05, 10, shipCx, deckY + 0.52, 398.8, steelDarkMat);
  addCyl(0.56, 0.56, 0.14, 10, shipCx, deckY + 1.08, 398.8, brassMat);
  colliders.push({ minX: shipCx - 0.6, maxX: shipCx + 0.6, minZ: 398.2, maxZ: 399.4, minY: deckY, maxY: deckY + 1.3 });
  for (const sgn of [-1, 1]) {
    addBox(1.3, 0.18, 0.65, shipCx + sgn * 7.4, deckY + 0.09, 401.6, steelDarkMat, 4);
    addCyl(0.18, 0.2, 0.58, 8, shipCx + sgn * 7.05, deckY + 0.42, 401.6, steelDarkMat);
    addCyl(0.18, 0.2, 0.58, 8, shipCx + sgn * 7.75, deckY + 0.42, 401.6, steelDarkMat);
    addCyl(0.55, 0.58, 0.2, 10, shipCx + sgn * 5.2, deckY + 0.1, 400.4, pierTimberMat); // Coiled mooring hawser
  }

  // Giant Smokestack Funnel with Twin Gleaming Brass Steam Whistles & Top Exhaust Rim!
  const funZ = aftZ + 6.5;
  addCyl(2.6, 3.1, 13.5, 12, shipCx, 23.8, funZ, shipHullBlackMat, 0.14, 0, 0);
  addCyl(2.74, 2.9, 3.6, 12, shipCx, 26.8, funZ + 0.4, shipFunnelBandMat, 0.14, 0, 0);
  addCyl(2.68, 2.68, 2.8, 12, shipCx, 31.6, funZ + 1.1, shipHullBlackMat, 0.14, 0, 0);
  addCyl(2.78, 2.78, 0.35, 12, shipCx, 33.0, funZ + 1.3, steelDarkMat, 0.14, 0, 0);
  for (const sgn of [-0.65, 0.65]) {
    addCyl(0.16, 0.16, 3.6, 8, shipCx + sgn, 27.2, funZ - 2.4, brassMat, 0.14, 0, 0);
    addCyl(0.24, 0.16, 0.45, 8, shipCx + sgn, 29.1, funZ - 2.15, brassMat, 0.14, 0, 0);
  }
  pushTemplateCaster(cyl10Occluder, shipCx, 24.8, funZ + 0.4, 3.0, 16.5, 3.0);

  // Aft Radio Mast + Yardarm
  addCyl(0.24, 0.44, 16.5, 8, shipCx, brY + 11.4, aftZ - 2.5, shipSuperMat);
  addBox(8.5, 0.2, 0.2, shipCx, brY + 15.8, aftZ - 2.5, shipSuperMat, 6);
  addBox(0.55, 0.55, 0.55, shipCx, brY + 19.9, aftZ - 2.5, amberBeaconMat, 2);

  // Sculpted White Maritime Lifeboats Suspended on Curved Steel Gravity Davits (Port & Starboard Boat Deck!)
  for (const sgn of [-1, 1]) {
    const lbX = shipCx + sgn * 11.9;
    const lbZ = aftZ + 3.0;
    addBox(2.2, 1.25, 6.2, lbX, 15.05, lbZ, shipSuperMat, 6);
    addBox(1.5, 1.15, 1.3, lbX, 15.05, lbZ - 3.6, shipSuperMat, 4);
    addBox(1.5, 1.15, 1.3, lbX, 15.05, lbZ + 3.6, shipSuperMat, 4);
    addBox(2.34, 0.16, 6.4, lbX, 15.72, lbZ, mahoganyMat, 6);
    addBox(2.0, 0.36, 5.8, lbX, 15.92, lbZ, cabinWallMat, 6);
    for (const dzDav of [-3.6, 3.6]) {
      addBox(0.28, 3.4, 0.28, lbX - sgn * 0.9, 15.0, lbZ + dzDav, steelDarkMat, 4);
      addBox(1.85, 0.24, 0.24, lbX, 16.65, lbZ + dzDav, steelDarkMat, 4, 0, 0, sgn * -0.18);
    }
    colliders.push({ minX: lbX - 1.2, maxX: lbX + 1.2, minZ: lbZ - 4.3, maxZ: lbZ + 4.3, minY: 13.3, maxY: 16.5 });
    pushBoxCaster(lbX, 15.1, lbZ, 2.3, 1.8, 8.2);
  }

  // Iconic 1930s Cowl Deck Ventilators (White Shafts + Crimson Red Throats) flanking Aft Superstructure!
  for (const sgn of [-1, 1]) {
    for (const vz of [aftZ + 5.5, aftZ + 10.5]) {
      const vx = shipCx + sgn * 9.0;
      addCyl(0.42, 0.48, 2.6, 10, vx, 18.4, vz, shipSuperMat);
      addCyl(0.75, 0.44, 0.95, 10, vx, 20.0, vz - 0.22, shipSuperMat, Math.PI * 0.42, 0, 0);
      addCyl(0.64, 0.35, 0.2, 10, vx, 20.06, vz - 0.65, ventThroatMat, Math.PI * 0.42, 0, 0);
    }
  }

  // Dim atmospheric Navigation Bridge & Pilothouse lamp anchors
  lightAnchors.push(
    {
      worldPos: new THREE.Vector3(shipCx, whFloorY + 2.75, whMidZ),
      color: 0xe2b878,
      baseIntensity: 0.32,
      distance: 14,
      decay: 1.95,
      phase: 0.4,
      isUnderground: false,
    },
    {
      worldPos: new THREE.Vector3(shipCx, brY + 1.8, aftZ - 9.2),
      color: 0xd9a868,
      baseIntensity: 0.42,
      distance: 24,
      decay: 1.85,
      phase: 0.7,
      isUnderground: false,
      isShoreLight: true,
    }
  );

  skyObstacles.push({
    minX: shipCx - halfBeam - 1.5,
    maxX: shipCx + halfBeam + 1.5,
    minZ: bowZ - 2.0,
    maxZ: sternZ + 2.0,
    minY: 0,
    maxY: 41.0,
  });

  // ===========================================================================
  // 5. TWO REORIENTED EAST->WEST STEEL TRUSS BOARDING GANGWAYS (Pier Deck 0.25m -> Ship Main Deck 9.2m)
  //    Climb straight WEST from Pier 84 east promenade (-2022.5) cleanly under the 12.3m elevated viaduct
  //    directly into SS Metropolis Titan's starboard gates at z = 162.0 and z = 354.0!
  // ===========================================================================
  const gangwayZs: readonly number[] = [162.0, 354.0];
  const gEastX = -2022.5; // Leaves 4.5m open promenade along East Pier 84!
  const gWestX = -2043.2; // Lands flush onto SS Metropolis Titan starboard main deck (-2043.0)!
  const gSpanX = gEastX - gWestX; // 20.7m run -> gentle 23.4° climb!
  const gMidX = (gEastX + gWestX) * 0.5;
  const gRiseY = deckY - INDUSTRIAL_PIER_DECK_Y;
  const gHyp = Math.hypot(gSpanX, gRiseY);
  const gPitchZ = -Math.atan2(gRiseY, gSpanX); // Negative Z-rotation rises smoothly as X decreases (-2022.5 -> -2043.2)!

  for (let gi = 0; gi < gangwayZs.length; gi++) {
    const gz = gangwayZs[gi];
    // Wide 2.8m steel ramp deck + anti-slip wooden cleat treads every 1.1m
    addBox(gHyp, 0.28, 2.8, gMidX, (INDUSTRIAL_PIER_DECK_Y + deckY) * 0.5, gz, steelDarkMat, 10, 0, 0, gPitchZ);
    const treadCount = 18;
    for (let ti = 1; ti < treadCount; ti++) {
      const f = ti / treadCount;
      const tx = THREE.MathUtils.lerp(gEastX, gWestX, f);
      const ty = THREE.MathUtils.lerp(INDUSTRIAL_PIER_DECK_Y, deckY, f);
      addBox(0.18, 0.06, 2.6, tx, ty + 0.06, gz, pierTimberMat, 2, 0, 0, gPitchZ);
    }
    // Detailed side safety railings (top yellow rail, mid rail, toe-board, stanchions every 1.8m & stepped colliders!)
    addDetailedRailing(gEastX, INDUSTRIAL_PIER_DECK_Y, gz - 1.38, gWestX, deckY, gz - 1.38, {
      railH: 1.08,
      postStep: 1.8,
      postMat: steelDarkMat,
      topMat: safetyYellowMat,
      toeBoard: true,
      addCollider: true,
    });
    addDetailedRailing(gEastX, INDUSTRIAL_PIER_DECK_Y, gz + 1.38, gWestX, deckY, gz + 1.38, {
      railH: 1.08,
      postStep: 1.8,
      postMat: steelDarkMat,
      topMat: safetyYellowMat,
      toeBoard: true,
      addCollider: true,
    });
    // Cross-braced steel support trestle bents (cleanly flanking railX = -2035.5 and solidly grounded on Pier 84 deck!)
    for (const t of [0.24, 0.5, 0.76]) {
      const bxSup = THREE.MathUtils.lerp(gEastX, gWestX, t);
      const bySup = THREE.MathUtils.lerp(INDUSTRIAL_PIER_DECK_Y, deckY, t);
      const hSup = bySup - INDUSTRIAL_PIER_DECK_Y;
      addBox(0.32, hSup, 0.32, bxSup, INDUSTRIAL_PIER_DECK_Y + hSup * 0.5, gz - 1.24, steelDarkMat, 4);
      addBox(0.32, hSup, 0.32, bxSup, INDUSTRIAL_PIER_DECK_Y + hSup * 0.5, gz + 1.24, steelDarkMat, 4);
      addBox(0.24, 0.26, 2.7, bxSup, INDUSTRIAL_PIER_DECK_Y + hSup * 0.55, gz, steelDarkMat, 4);
    }
    // Steel boarding portal arch at the ship starboard gate + warm boarding lamp
    addBox(0.28, 3.1, 0.28, gWestX + 0.4, deckY + 1.55, gz - 1.38, steelDarkMat, 4);
    addBox(0.28, 3.1, 0.28, gWestX + 0.4, deckY + 1.55, gz + 1.38, steelDarkMat, 4);
    addBox(0.36, 0.36, 3.1, gWestX + 0.4, deckY + 3.1, gz, safetyYellowMat, 4);
    lightAnchors.push({
      worldPos: new THREE.Vector3(gWestX + 0.4, deckY + 2.7, gz),
      color: 0xe0b472,
      baseIntensity: 0.34,
      distance: 15,
      decay: 1.95,
      phase: gi * 1.7,
      isUnderground: false,
    });
    // Short flush transition apron onto starboard ship main deck
    addBox(2.2, 0.26, 2.9, gWestX - 0.7, deckY - 0.13, gz, pierTimberMat, 4);
    pushBoxCaster(gMidX, (INDUSTRIAL_PIER_DECK_Y + deckY) * 0.5 - 0.2, gz, gHyp, 0.45, 2.8, 0, 0, gPitchZ);
    stairs.push({
      minX: gWestX,
      maxX: gEastX,
      minZ: gz - 1.45,
      maxZ: gz + 1.45,
      axis: 'x',
      dir: -1,
      yLow: INDUSTRIAL_PIER_DECK_Y,
      yHigh: deckY,
    });
    floors.push({ minX: gWestX - 1.6, maxX: gWestX + 0.35, minZ: gz - 1.5, maxZ: gz + 1.5, y: deckY });
  }

  // Bake static geometry
  const bakedParts = bakeGroupToParts(bakeGroup, regGeo);
  for (let i = 0; i < bakedParts.length; i++) {
    const p = bakedParts[i];
    const m = new THREE.Mesh(p.geo, p.mat);
    m.renderOrder = p.renderOrder;
    m.receiveShadow = p.receiveShadow;
    rootGroup.add(m);
  }
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

  const shadowGeo = regGeo(buildStaticShadowVolumeGeometry(staticCasters, undefined, 165));
  const shadowPlaceholderMat = regMat(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  const shadowVolumeMesh = new THREE.Mesh(shadowGeo, shadowPlaceholderMat);
  shadowVolumeMesh.frustumCulled = false;

  const surfaceOccluders: StaticOccluderRecord[] = staticCasters.map(buildStaticOccluderRecord);

  // Pre-baked dimmed Pier 84 cone spotlights
  const shoreLights: ConeLightData[] = [];
  for (let i = 0; i < shoreLightSpecs.length; i++) {
    const sp = shoreLightSpecs[i];
    const origin = new THREE.Vector3(sp.x, sp.y, sp.z);
    const direction = new THREE.Vector3(sp.dx, sp.dy, sp.dz).normalize();
    const cosOuter = Math.cos(0.76);
    const cosInner = Math.cos(0.42);
    const sinOuter = Math.sin(0.76);
    const cone: ConeLightData = {
      id: sp.id,
      origin,
      direction,
      cosInner,
      cosOuter,
      sinOuter,
      range: sp.range,
      color: 0xd9a868,
      intensity: sp.intensity,
      isUnderground: false,
      isOutdoorSpotlight: true,
    };
    const nearbyOccluders = surfaceOccluders.filter((o) =>
      sphereIntersectsCone(o.sphereCenter.x, o.sphereCenter.y, o.sphereCenter.z, o.sphereRadius, cone)
    );
    cone.staticShadowGeometry = regGeo(
      buildStaticPerspectiveShadowVolumeGeometry(nearbyOccluders, cone, sp.range + 6, -1, -1, 0.035)
    );
    shoreLights.push(cone);
  }

  // ===========================================================================
  // 6. RIDEABLE SHUNTING COAL TRAIN (4 Open-Top Bottom-Dump Coal Hoppers +
  //    North-End Industrial Switcher Locomotive Shunting Them Up the Pier!)
  // ===========================================================================
  const trainGroup = new THREE.Group();
  rootGroup.add(trainGroup);

  const NUM_HOPPERS = 4;
  const HOPPER_PITCH = 12.0; // Exact half-spacing of ship holds (24m) so every hopper hits a chute dead-center!
  const LOCO_OFFSET_Z = -NUM_HOPPERS * HOPPER_PITCH + 1.2; // -46.8m behind Hopper 0 (stays inside bz = -8 during loading!)

  interface FreightCarRig {
    group: THREE.Group;
    hopperIdx: number; // 0..3 for hoppers, -1 for switcher locomotive
    offsetZ: number;
    halfLen: number;
    boxW: number;
    boxH: number;
    boxY: number;
    loadMesh?: THREE.Mesh;
    loadFrac: number;
    curZ: number;
    curY: number;
    worldMatrix: THREE.Matrix4;
    shadowCenter: THREE.Vector3;
    shadowRadius: number;
  }
  const freightCars: FreightCarRig[] = [];
  const hopperRigs: FreightCarRig[] = [];

  // Shared baked geometries for the 4 Open-Top Bottom-Dump Coal Hopper Cars
  const hopperBodyParts = (() => {
    const lg = new THREE.Group();
    const lt: THREE.BufferGeometry[] = [];
    const lb = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      lt.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      lg.add(m);
    };
    lb(2.8, 0.4, 11.0, 0, 0.85, 0, steelDarkMat);
    lb(2.4, 0.55, 2.2, 0, 0.42, 3.6, steelDarkMat);
    lb(2.4, 0.55, 2.2, 0, 0.42, -3.6, steelDarkMat);
    // Open-top steel hopper walls (walkable/rideable inside!)
    lb(0.22, 2.15, 10.2, -1.36, 2.12, 0, hopperBodyMat);
    lb(0.22, 2.15, 10.2, 1.36, 2.12, 0, hopperBodyMat);
    lb(2.94, 2.15, 0.24, 0, 2.12, 5.0, hopperBodyMat);
    lb(2.94, 2.15, 0.24, 0, 2.12, -5.0, hopperBodyMat);
    lb(2.55, 0.45, 9.6, 0, 1.12, 0, steelDarkMat);
    for (let rz = -4.0; rz <= 4.0; rz += 2.0) {
      lb(3.06, 2.1, 0.16, 0, 2.12, rz, steelDarkMat);
    }
    const parts = bakeGroupToParts(lg, regGeo);
    for (let i = 0; i < lt.length; i++) lt[i].dispose();
    return parts;
  })();

  const hopperLoadGeo = regGeo(new THREE.BoxGeometry(2.48, 1.45, 9.5));

  for (let i = 0; i < NUM_HOPPERS; i++) {
    const g = new THREE.Group();
    for (let p = 0; p < hopperBodyParts.length; p++) {
      g.add(new THREE.Mesh(hopperBodyParts[p].geo, hopperBodyParts[p].mat));
    }
    const loadMesh = new THREE.Mesh(hopperLoadGeo, coalMat);
    loadMesh.position.set(0, 2.1, 0);
    g.add(loadMesh);
    trainGroup.add(g);
    const rig: FreightCarRig = {
      group: g,
      hopperIdx: i,
      offsetZ: -i * HOPPER_PITCH,
      halfLen: 5.5,
      boxW: 2.95,
      boxH: 3.0,
      boxY: 1.85,
      loadMesh,
      loadFrac: 0.15,
      curZ: loaderZ - i * HOPPER_PITCH,
      curY: INDUSTRIAL_COAL_GROUND_Y,
      worldMatrix: new THREE.Matrix4(),
      shadowCenter: new THREE.Vector3(),
      shadowRadius: 6.4,
    };
    freightCars.push(rig);
    hopperRigs.push(rig);
  }

  // Heavy North-End Industrial Switcher Locomotive (shunts the 4 coal hoppers southward up the pier ramp!)
  const switcherRig: FreightCarRig = (() => {
    const g = new THREE.Group();
    const lg = new THREE.Group();
    const lt: THREE.BufferGeometry[] = [];
    const lb = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      lt.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      lg.add(m);
    };
    lb(2.9, 0.5, 10.2, 0, 0.9, 0, steelDarkMat);
    lb(2.45, 0.62, 2.8, 0, 0.42, 3.0, steelDarkMat);
    lb(2.45, 0.62, 2.8, 0, 0.42, -3.0, steelDarkMat);
    lb(2.35, 2.15, 5.8, 0, 2.22, 1.8, locoBodyMat);
    lb(2.44, 0.36, 5.9, 0, 1.78, 1.8, locoTrimMat);
    lb(2.9, 2.95, 3.2, 0, 2.65, -2.9, locoTrimMat);
    lb(3.08, 0.22, 3.6, 0, 4.2, -2.9, locoBodyMat);
    lb(2.4, 0.85, 0.14, 0, 3.2, -1.26, warmWinMat);
    lb(0.14, 0.85, 2.0, -1.48, 3.2, -2.9, warmWinMat);
    lb(0.14, 0.85, 2.0, 1.48, 3.2, -2.9, warmWinMat);
    lb(0.5, 0.85, 0.5, 0, 3.7, 3.2, steelDarkMat);
    lb(0.45, 0.45, 0.2, 0, 2.95, 4.75, warmWinMat);
    const parts = bakeGroupToParts(lg, regGeo);
    for (let i = 0; i < parts.length; i++) g.add(new THREE.Mesh(parts[i].geo, parts[i].mat));
    for (let i = 0; i < lt.length; i++) lt[i].dispose();
    trainGroup.add(g);
    return {
      group: g,
      hopperIdx: -1,
      offsetZ: LOCO_OFFSET_Z,
      halfLen: 5.2,
      boxW: 2.9,
      boxH: 3.8,
      boxY: 2.2,
      loadFrac: 1,
      curZ: loaderZ + LOCO_OFFSET_Z,
      curY: INDUSTRIAL_COAL_GROUND_Y,
      worldMatrix: new THREE.Matrix4(),
      shadowCenter: new THREE.Vector3(),
      shadowRadius: 6.8,
    };
  })();
  freightCars.push(switcherRig);

  // Animated Pier Ore-Dumping Streams & Billowing Coal-Dust Plumes at Active Chutes
  interface ChuteDumpFx {
    holdIdx: number;
    group: THREE.Group;
    streamMesh: THREE.Mesh;
    spoutMesh: THREE.Mesh;
    plumes: THREE.Mesh[];
  }
  const chuteFxList: ChuteDumpFx[] = [];
  const streamGeo = regGeo(new THREE.BoxGeometry(15.6, 0.55, 2.4));
  const spoutGeo = regGeo(new THREE.CylinderGeometry(0.95, 1.65, 6.2, 7));
  const plumeGeo = regGeo(new THREE.DodecahedronGeometry(1.45, 0));

  for (let hi = 0; hi < INDUSTRIAL_HOLD_ZS.length; hi++) {
    const hz = INDUSTRIAL_HOLD_ZS[hi];
    const g = new THREE.Group();
    g.visible = false;
    const streamMesh = new THREE.Mesh(streamGeo, oreStreamMat);
    streamMesh.position.set(-2045.2, 11.45, hz);
    streamMesh.rotation.z = 0.11;
    g.add(streamMesh);
    const spoutMesh = new THREE.Mesh(spoutGeo, oreStreamMat);
    spoutMesh.position.set(-2054.2, 7.6, hz);
    g.add(spoutMesh);
    const plumes: THREE.Mesh[] = [];
    for (let pi = 0; pi < 4; pi++) {
      const pm = new THREE.Mesh(plumeGeo, dustPlumeMat);
      pm.position.set(-2054.5 + (pi - 1.5) * 1.1, 8.8 + pi * 1.4, hz + ((pi % 2) - 0.5) * 2.0);
      g.add(pm);
      plumes.push(pm);
    }
    rootGroup.add(g);
    chuteFxList.push({ holdIdx: hi, group: g, streamMesh, spoutMesh, plumes });
  }

  // --- Ground height resolution: Full Rail Corridor (Coal Siding -> Shunting Ramp -> Viaduct -> Pier 84), Gangways, Catwalk, Ship Decks & Holds! ---
  const getGroundHeightAt = (x: number, z: number, currentFootY = 0): number | null => {
    const inRailCorridor =
      x >= railX - 2.35 &&
      x <= railX + 8.5 &&
      z >= INDUSTRIAL_VIADUCT_NORTH_Z - 1.5 &&
      z <= INDUSTRIAL_VIADUCT_SOUTH_Z + 1.5;
    const inPierShipZone =
      x >= INDUSTRIAL_SHIP_CENTER_X - INDUSTRIAL_SHIP_HALF_BEAM - 3.0 &&
      x <= INDUSTRIAL_PIER_MAX_X + 2.0 &&
      z >= INDUSTRIAL_PIER_MIN_Z - 2.0 &&
      z <= INDUSTRIAL_PIER_MAX_Z + 2.0;
    if (!inRailCorridor && !inPierShipZone) return null;

    // 1. Check Recessed Walkable Cargo Holds (floor at y = 3.2m + walkable coal mound up to ~6.5m!)
    if (inPierShipZone && x >= shipCx - 9.0 && x <= shipCx + 9.0 && z >= 157.0 && z <= 343.0) {
      for (let hi = 0; hi < holdSpecs.length; hi++) {
        const hs = holdSpecs[hi];
        if (x >= hs.minX && x <= hs.maxX && z >= hs.minZ && z <= hs.maxZ) {
          let y = holdFloorY;
          const dxPile = Math.abs(x - hs.pileCx);
          const dzPile = Math.abs(z - hs.pileCz);
          if (dxPile < hs.pileHalfW && dzPile < hs.pileHalfD) {
            const slopeFrac = Math.max(0, 1.0 - dxPile / hs.pileHalfW);
            const endTaper = dzPile > hs.pileHalfD - 1.2 ? Math.max(0, (hs.pileHalfD - dzPile) / 1.2) : 1.0;
            y = holdFloorY + hs.pileH * slopeFrac * endTaper;
          }
          return y;
        }
      }
    }

    // 2. Continuous Walkable Coal Rail Track Deck (Coal Siding -> Shunting Ramp -> Elevated Foundry Viaduct -> Pier 84 High-Line!)
    if (
      x >= railX - 2.15 &&
      x <= railX + 2.15 &&
      z >= INDUSTRIAL_VIADUCT_NORTH_Z &&
      z <= INDUSTRIAL_VIADUCT_SOUTH_Z
    ) {
      const trackDeckY = Math.max(0.16, evalIndustrialRailY(z) - 0.16);
      const trackDiff = Math.abs(trackDeckY - currentFootY);
      if (trackDiff <= 1.85 || (trackDeckY <= 1.15 && currentFootY <= 1.55)) {
        return trackDeckY;
      }
    }

    // 3. Stairs / Ramps (strictly within ±1.65m of currentFootY so upper catwalks/decks never snap to lower stairs!)
    let bestStairY: number | null = null;
    let bestStairDiff = Infinity;
    for (let i = 0; i < stairs.length; i++) {
      const st = stairs[i];
      if (x >= st.minX - 0.25 && x <= st.maxX + 0.25 && z >= st.minZ - 0.25 && z <= st.maxZ + 0.25) {
        const tRaw =
          st.axis === 'z'
            ? (z - st.minZ) / Math.max(0.01, st.maxZ - st.minZ)
            : (x - st.minX) / Math.max(0.01, st.maxX - st.minX);
        const t = THREE.MathUtils.clamp(st.dir === 1 ? tRaw : 1 - tRaw, 0, 1);
        const y = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
        const diff = Math.abs(y - currentFootY);
        if (diff <= 1.65 && diff < bestStairDiff) {
          bestStairDiff = diff;
          bestStairY = y;
        }
      }
    }
    if (bestStairY !== null) return bestStairY;

    // 4. Floors / Platforms / Ship Decks (nearest floor at or within +1.5m above currentFootY)
    let bestFloorY: number | null = null;
    let bestFloorDiff = Infinity;
    for (let i = 0; i < floors.length; i++) {
      const fl = floors[i];
      if (x >= fl.minX - 0.35 && x <= fl.maxX + 0.35 && z >= fl.minZ - 0.35 && z <= fl.maxZ + 0.35) {
        const delta = fl.y - currentFootY;
        if (delta <= 1.5 && Math.abs(delta) < bestFloorDiff) {
          bestFloorDiff = Math.abs(delta);
          bestFloorY = fl.y;
        }
      }
    }
    if (bestFloorY !== null) {
      // Smooth seawall entry ramp at Pier 84 root (z ∈ [105, 107.8])
      if (
        Math.abs(bestFloorY - INDUSTRIAL_PIER_DECK_Y) < 0.05 &&
        z >= INDUSTRIAL_PIER_MIN_Z - 0.6 &&
        z <= INDUSTRIAL_PIER_MIN_Z + 2.8
      ) {
        const t = THREE.MathUtils.clamp((z - INDUSTRIAL_PIER_MIN_Z) / 2.8, 0, 1);
        return THREE.MathUtils.lerp(0.14, INDUSTRIAL_PIER_DECK_Y, t);
      }
      return bestFloorY;
    }
    return null;
  };

  const getLocationLabel = (x: number, y: number, z: number): string | null => {
    if (z >= -594 && z <= -526 && x >= -2062 && x <= -2024) {
      return 'Metropolis Coal Heap · Conveyor Loading Station';
    }
    if (z > -526 && z < INDUSTRIAL_PIER_MIN_Z && Math.abs(x - railX) <= 3.5 && y > 2.2) {
      return 'Metropolis Steel · Elevated Coal Shunting Viaduct';
    }
    if (z >= INDUSTRIAL_PIER_MIN_Z - 1 && z <= INDUSTRIAL_PIER_MAX_Z + 2) {
      if (x >= shipCx - halfBeam - 2 && x <= shipCx + halfBeam + 1.5 && z >= bowZ - 2 && z <= sternZ + 2) {
        if (y >= brY - 0.8) {
          if (x >= whMinX && x <= whMaxX && z >= whMinZ && z <= whMaxZ) {
            return 'SS Metropolis Titan · Wheelhouse & Navigation Bridge';
          }
          return 'SS Metropolis Titan · Navigation Bridge Wing';
        }
        if (z >= aftZ - 16) {
          if (y >= 17.0 && x >= t3MinX && x <= t3MaxX && z >= t3MinZ && z <= t3MaxZ) {
            return 'SS Metropolis Titan · Sea Cabin & Radio Room';
          }
          if (y >= 13.2 && y < 17.0 && x >= t2MinX && x <= t2MaxX && z >= t2MinZ && z <= t2MaxZ) {
            return 'SS Metropolis Titan · Captain’s Saloon & Officers’ Quarters';
          }
          if (y < 13.0 && Math.abs(x - shipCx) <= 12.8 && z <= aftZ + 15.8) {
            return 'SS Metropolis Titan · Crew Mess & Officers’ Cabin';
          }
          return 'SS Metropolis Titan · Aft Deckhouse';
        }
        if (z <= 155) return 'SS Metropolis Titan · Forecastle Bow';
        if (y < deckY - 0.5) return 'SS Metropolis Titan · Inside Bulk Cargo Hold';
        return 'SS Metropolis Titan · Bulk Cargo Deck';
      }
      if (x >= INDUSTRIAL_PIER_MIN_X - 1 && x <= INDUSTRIAL_PIER_MAX_X + 1) {
        if (y >= INDUSTRIAL_VIADUCT_PIER_Y - 1.5) return 'Pier 84 · Elevated Coal-Dumping High-Line';
        return 'Pier 84 · Metropolis Iron & Bulk Terminal';
      }
    }
    return null;
  };

  // --- Specular toggle hygiene ---
  interface HighlightBase {
    roughness: number;
    metalness: number;
    envMapIntensity: number;
  }
  const highlightBases = new Map<THREE.Material, HighlightBase>();
  const setSpecularEnabled = (enabled: boolean): void => {
    for (let i = 0; i < localMats.length; i++) {
      const m = localMats[i];
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      let base = highlightBases.get(m);
      if (!base) {
        base = { roughness: m.roughness, metalness: m.metalness, envMapIntensity: m.envMapIntensity };
        highlightBases.set(m, base);
      }
      if (enabled) {
        m.roughness = base.roughness;
        m.metalness = base.metalness;
        m.envMapIntensity = base.envMapIntensity;
      } else {
        m.roughness = 1.0;
        m.metalness = 0.0;
        m.envMapIntensity = 0.0;
      }
    }
  };

  // ===========================================================================
  // 7. COAL HEAP CONVEYOR LOADING -> SHUNT UP RAMP -> PIER DUMP STATE MACHINE
  // ===========================================================================
  // Full loop duration = 108s:
  //   0..28s  : CONVEYOR_LOADING — step Hoppers 0, 1, 2, 3 under Coal Conveyor (4 × 6s + 4s All-Aboard dwell!)
  //   28..60s : SHUNT_TO_PIER — switcher shunts loaded hoppers south up shunting ramp & out onto Pier 84!
  //   60..84s : DUMPING_INTO_SHIP — Dump Step 1 (Hoppers 0 & 2 over Holds 7 & 6), then Dump Step 2 (Hoppers 1 & 3)!
  //   84..108s: RETURN_TO_COAL_HEAP — reverse empty hoppers back down ramp to Coal Heap!
  const CYCLE_DUR = 108.0;
  const Z_LOAD_BASE = loaderZ; // -540.0
  const Z_DUMP_STEP_1 = INDUSTRIAL_HOLD_ZS[6]; // 310.0 (Hopper 0 -> Hold 7 [idx 6], Hopper 2 -> Hold 6 [idx 5])
  const Z_DUMP_STEP_2 = INDUSTRIAL_HOLD_ZS[6] + HOPPER_PITCH; // 322.0 (Hopper 1 -> Hold 7 [idx 6], Hopper 3 -> Hold 6 [idx 5])

  const smooth01 = (t: number): number => {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
  };

  let curPhase: IndustrialTrainPhase = 'CONVEYOR_LOADING';
  let curTrainSpeed = 0;
  let lastCycleSec = 0;
  let activeDumpingHoldByHopper: [number | null, number | null, number | null, number | null] = [
    null,
    null,
    null,
    null,
  ];

  const trainBoxMatrixScratch = new THREE.Matrix4();
  const trainDummyScratch = new THREE.Object3D();
  let nearComplex = false;

  const update = (
    playerPos: THREE.Vector3,
    shadowVolumesEnabled: boolean,
    elapsed: number,
    flightMode = false
  ): void => {
    // Visible from anywhere near the West Midtown industrial complex, coal heap, or Pier 84!
    const dx = playerPos.x - INDUSTRIAL_PIER_CENTER_X;
    const dz = playerPos.z - -60.0; // Midpoint between Coal Heap (-560) and Pier Tip (+445)
    const distSq = dx * dx + dz * dz;
    const maxVis = flightMode ? 2600 : 1400;
    nearComplex = playerPos.y > -2.5 && distSq < maxVis * maxVis;
    rootGroup.visible = nearComplex;
    shadowVolumeMesh.visible = !flightMode && shadowVolumesEnabled && nearComplex && distSq < 920 * 920;

    if (!nearComplex) return;

    const cyc = ((elapsed % CYCLE_DUR) + CYCLE_DUR) % CYCLE_DUR;
    lastCycleSec = cyc;
    let leadZ = Z_LOAD_BASE;
    let conveyorPouring = false;
    activeDumpingHoldByHopper = [null, null, null, null];

    const prevLeadZ = hopperRigs[0].curZ;

    if (cyc < 28.0) {
      // Phase 1: CONVEYOR_LOADING (4 slots × 6.0s [4.4s pour + 1.6s step] + 4.0s final boarding dwell!)
      curPhase = 'CONVEYOR_LOADING';
      if (cyc < 24.0) {
        const slot = Math.min(NUM_HOPPERS - 1, Math.floor(cyc / 6.0));
        const inSlot = cyc - slot * 6.0;
        const fillFrac = Math.min(1.0, inSlot / 4.4);
        const stepFrac = inSlot > 4.4 && slot < NUM_HOPPERS - 1 ? smooth01((inSlot - 4.4) / 1.6) : 0;
        leadZ = Z_LOAD_BASE + (slot + stepFrac) * HOPPER_PITCH;
        conveyorPouring = inSlot <= 4.4;

        for (let i = 0; i < NUM_HOPPERS; i++) {
          if (i < slot) hopperRigs[i].loadFrac = 1.0;
          else if (i === slot) hopperRigs[i].loadFrac = THREE.MathUtils.lerp(0.12, 1.0, fillFrac);
          else hopperRigs[i].loadFrac = 0.12;
        }
      } else {
        // 4s final dwell with Hopper 3 parked dead-center beside the boarding platform before departure!
        leadZ = Z_LOAD_BASE + (NUM_HOPPERS - 1) * HOPPER_PITCH;
        conveyorPouring = false;
        for (let i = 0; i < NUM_HOPPERS; i++) hopperRigs[i].loadFrac = 1.0;
      }
    } else if (cyc < 60.0) {
      // Phase 2: SHUNT_TO_PIER — Switcher shunts all 4 loaded hoppers up the ramp & out along Pier 84!
      curPhase = 'SHUNT_TO_PIER';
      const t = smooth01((cyc - 28.0) / 32.0);
      leadZ = THREE.MathUtils.lerp(Z_LOAD_BASE + (NUM_HOPPERS - 1) * HOPPER_PITCH, Z_DUMP_STEP_1, t);
      for (let i = 0; i < NUM_HOPPERS; i++) hopperRigs[i].loadFrac = 1.0;
    } else if (cyc < 84.0) {
      // Phase 3: DUMPING_INTO_SHIP
      curPhase = 'DUMPING_INTO_SHIP';
      const dtDump = cyc - 60.0;
      if (dtDump < 10.0) {
        // Dump Step 1: Hopper 0 over Hold 7 (idx 6, z=310), Hopper 2 over Hold 6 (idx 5, z=286)
        leadZ = Z_DUMP_STEP_1;
        const f = THREE.MathUtils.clamp(dtDump / 8.5, 0, 1);
        hopperRigs[0].loadFrac = THREE.MathUtils.lerp(1.0, 0.12, f);
        hopperRigs[2].loadFrac = THREE.MathUtils.lerp(1.0, 0.12, f);
        hopperRigs[1].loadFrac = 1.0;
        hopperRigs[3].loadFrac = 1.0;
        if (dtDump >= 0.7 && dtDump <= 9.2) {
          activeDumpingHoldByHopper[0] = 6; // Hold 7 (z=310)
          activeDumpingHoldByHopper[2] = 5; // Hold 6 (z=286)
        }
      } else if (dtDump < 13.5) {
        // Step forward +12m to align Hoppers 1 & 3 over Holds 7 & 6
        const s = smooth01((dtDump - 10.0) / 3.5);
        leadZ = THREE.MathUtils.lerp(Z_DUMP_STEP_1, Z_DUMP_STEP_2, s);
        hopperRigs[0].loadFrac = 0.12;
        hopperRigs[2].loadFrac = 0.12;
        hopperRigs[1].loadFrac = 1.0;
        hopperRigs[3].loadFrac = 1.0;
      } else {
        // Dump Step 2: Hopper 1 over Hold 7 (idx 6, z=310), Hopper 3 over Hold 6 (idx 5, z=286)
        leadZ = Z_DUMP_STEP_2;
        const f = THREE.MathUtils.clamp((dtDump - 13.5) / 8.5, 0, 1);
        hopperRigs[0].loadFrac = 0.12;
        hopperRigs[2].loadFrac = 0.12;
        hopperRigs[1].loadFrac = THREE.MathUtils.lerp(1.0, 0.12, f);
        hopperRigs[3].loadFrac = THREE.MathUtils.lerp(1.0, 0.12, f);
        if (dtDump >= 14.2 && dtDump <= 22.8) {
          activeDumpingHoldByHopper[1] = 6; // Hold 7 (z=310)
          activeDumpingHoldByHopper[3] = 5; // Hold 6 (z=286)
        }
      }
    } else {
      // Phase 4: RETURN_TO_COAL_HEAP — Switcher pulls empty hoppers back down the ramp to the Coal Heap
      curPhase = 'RETURN_TO_COAL_HEAP';
      const t = smooth01((cyc - 84.0) / 24.0);
      leadZ = THREE.MathUtils.lerp(Z_DUMP_STEP_2, Z_LOAD_BASE, t);
      for (let i = 0; i < NUM_HOPPERS; i++) hopperRigs[i].loadFrac = 0.12;
    }

    curTrainSpeed = Math.abs(leadZ - prevLeadZ) * 60.0;

    // Animate Coal Heap Conveyor Belt chunks & vertical loading cascade
    const beltSpeed = conveyorPouring ? 0.55 : 0.18;
    for (let i = 0; i < NUM_CONV_CHUNKS; i++) {
      const u = (elapsed * beltSpeed + i / NUM_CONV_CHUNKS) % 1.0;
      const cm = convChunks[i];
      cm.position.set(
        THREE.MathUtils.lerp(convStartX, convEndX - 0.5, u),
        THREE.MathUtils.lerp(convStartY + 0.45, convEndY + 0.25, u),
        loaderZ + Math.sin(i * 2.3) * 0.42
      );
      cm.rotation.set(elapsed * 1.4 + i, i * 0.7, 0);
    }
    coalPourStream.visible = conveyorPouring;
    if (conveyorPouring) {
      const p = 0.88 + 0.16 * Math.sin(elapsed * 15.0);
      coalPourStream.scale.set(p, 1.0, p);
    }

    // Update all 5 rail cars (4 Coal Hoppers + North Switcher Locomotive)
    for (let i = 0; i < freightCars.length; i++) {
      const car = freightCars[i];
      const czCar = leadZ + car.offsetZ;
      const cyCar = evalIndustrialRailY(czCar);
      const slope = evalIndustrialRailSlope(czCar);
      car.curZ = czCar;
      car.curY = cyCar;
      car.group.position.set(railX, cyCar, czCar);
      car.group.rotation.set(-Math.atan(slope), 0, 0);
      if (car.loadMesh) {
        const lf = Math.max(0.12, car.loadFrac);
        car.loadMesh.scale.y = lf;
        car.loadMesh.position.y = 1.4 + 0.72 * lf;
      }

      trainDummyScratch.position.set(railX, cyCar + car.boxY, czCar);
      trainDummyScratch.rotation.set(-Math.atan(slope), 0, 0);
      trainDummyScratch.scale.set(car.boxW, car.boxH, car.halfLen * 2);
      trainDummyScratch.updateMatrix();
      car.worldMatrix.copy(trainDummyScratch.matrix);
      car.shadowCenter.set(railX, cyCar + car.boxY, czCar);
    }

    // Update Pier 84 Active Dumping Chutes & Dust Plumes
    const blinkOn = Math.sin(elapsed * 7.5) > 0;
    for (let i = 0; i < chuteFxList.length; i++) {
      const fx = chuteFxList[i];
      const holdActive =
        activeDumpingHoldByHopper[0] === fx.holdIdx ||
        activeDumpingHoldByHopper[1] === fx.holdIdx ||
        activeDumpingHoldByHopper[2] === fx.holdIdx ||
        activeDumpingHoldByHopper[3] === fx.holdIdx;

      fx.group.visible = holdActive;
      chuteBeaconMeshes[i].visible = !holdActive || blinkOn;

      if (holdActive) {
        const hz = INDUSTRIAL_HOLD_ZS[fx.holdIdx];
        const pulse = 0.86 + 0.18 * Math.sin(elapsed * 14.0 + i * 1.7);
        fx.streamMesh.scale.set(1, pulse, 0.92 + 0.1 * Math.cos(elapsed * 11.0 + i));
        fx.spoutMesh.scale.set(pulse, 1.0, pulse);
        for (let pi = 0; pi < fx.plumes.length; pi++) {
          const ph = (elapsed * 0.42 + pi * 0.25 + i * 0.13) % 1.0;
          const pm = fx.plumes[pi];
          pm.position.set(
            -2054.5 - ph * 3.2 + Math.sin(elapsed * 1.8 + pi) * 0.9,
            6.8 + ph * 6.8,
            hz + Math.cos(elapsed * 1.3 + pi * 2.1) * 2.4
          );
          const sc = 0.65 + Math.sin(ph * Math.PI) * 1.45;
          pm.scale.setScalar(sc);
        }
      }
    }
  };

  // ===========================================================================
  // 8. PLAYER RIDING & SHIP-DUMP CHUTE TRAJECTORY API
  // ===========================================================================
  const findBoardableHopperNear = (
    px: number,
    footY: number,
    pz: number,
    maxDist = 6.8
  ): IndustrialHopperCandidate | null => {
    if (!nearComplex) return null;
    let best: IndustrialHopperCandidate | null = null;
    for (let i = 0; i < hopperRigs.length; i++) {
      const h = hopperRigs[i];
      if (Math.abs(footY - h.curY) > 3.5) continue;
      const dx = px - railX;
      const dz = Math.max(0, Math.abs(pz - h.curZ) - 5.3);
      const dist = Math.hypot(dx, dz);
      if (dist <= maxDist && (!best || dist < best.distance)) {
        best = { hopperIdx: i, distance: dist, carZ: h.curZ, carY: h.curY };
      }
    }
    // Also allow boarding Hopper 4 if player presses E beside the Switcher Locomotive at the loading end!
    if (!best && Math.abs(footY - switcherRig.curY) <= 3.5 && switcherRig.curZ <= -510.0) {
      const dx = px - railX;
      const dz = Math.max(0, Math.abs(pz - switcherRig.curZ) - 5.2);
      const dist = Math.hypot(dx, dz);
      if (dist <= 6.0) {
        const lastHopper = hopperRigs[NUM_HOPPERS - 1];
        best = { hopperIdx: NUM_HOPPERS - 1, distance: dist, carZ: lastHopper.curZ, carY: lastHopper.curY };
      }
    }
    return best;
  };

  const isWalkInBoardable = (
    px: number,
    footY: number,
    pz: number
  ): IndustrialHopperCandidate | null => {
    if (!nearComplex || curTrainSpeed > 8.0) return null;
    for (let i = 0; i < hopperRigs.length; i++) {
      const h = hopperRigs[i];
      if (Math.abs(footY - h.curY) > 3.2) continue;
      if (Math.abs(px - railX) <= 2.3 && Math.abs(pz - h.curZ) <= 5.1) {
        return {
          hopperIdx: i,
          distance: Math.abs(px - railX),
          carZ: h.curZ,
          carY: h.curY,
        };
      }
    }
    return null;
  };

  const getLoadingStationPrompt = (px: number, footY: number, pz: number): string | null => {
    if (!nearComplex) return null;
    if (px < -2042.0 || px > -2026.0 || pz < -592.0 || pz > -526.0 || footY > 4.2) return null;
    if (curPhase === 'CONVEYOR_LOADING') {
      return 'Coal Train Loading · Walk In or Press E Beside Any Hopper Car';
    }
    const secsLeft = Math.max(1, Math.ceil(CYCLE_DUR - lastCycleSec));
    const mm = Math.floor(secsLeft / 60);
    const ss = String(secsLeft % 60).padStart(2, '0');
    if (curPhase === 'SHUNT_TO_PIER') {
      return `Coal Train Shunting to Pier 84 · Next Loading in ${mm}:${ss}`;
    }
    if (curPhase === 'DUMPING_INTO_SHIP') {
      return `Coal Train Dumping into Ship · Next Loading in ${mm}:${ss}`;
    }
    return `Coal Train Returning to Loading Station · Arrives in ${mm}:${ss}`;
  };

  const getHopperRiderState = (
    hopperIdx: number,
    relX: number,
    relZ: number,
    outEyePos: THREE.Vector3
  ): IndustrialHopperRiderState | null => {
    const h = hopperRigs[hopperIdx];
    if (!h) return null;
    const clampedX = THREE.MathUtils.clamp(relX, -0.82, 0.82);
    const clampedZ = THREE.MathUtils.clamp(relZ, -4.1, 4.1);
    const wz = h.curZ + clampedZ;
    const wyRail = evalIndustrialRailY(wz);
    // Stand atop the rising/falling coal pile inside the open hopper car!
    const coalFootY = wyRail + 1.42 + 1.42 * Math.max(0.12, h.loadFrac);
    outEyePos.set(railX + clampedX, coalFootY + 1.72, wz);

    const onCoalSiding = h.curZ >= -590.0 && h.curZ <= -498.0;
    const onPierCatwalk = h.curZ >= INDUSTRIAL_PIER_MIN_Z + 1.0 && h.curZ <= INDUSTRIAL_VIADUCT_SOUTH_Z - 2.0;
    const canExitSafely = (onCoalSiding || onPierCatwalk) && curTrainSpeed < 6.0;

    let statusLabel: string;
    if (curPhase === 'CONVEYOR_LOADING') {
      statusLabel = canExitSafely
        ? `Coal Hopper ${hopperIdx + 1} · Loading from Conveyor · Press E to Step Off`
        : `Coal Hopper ${hopperIdx + 1} · Loading from Conveyor`;
    } else if (curPhase === 'SHUNT_TO_PIER') {
      statusLabel = `Coal Hopper ${hopperIdx + 1} · Shunting Up to Pier 84`;
    } else if (curPhase === 'DUMPING_INTO_SHIP') {
      statusLabel = `Coal Hopper ${hopperIdx + 1} · Dumping into SS Metropolis Titan!`;
    } else {
      statusLabel = canExitSafely
        ? `Coal Hopper ${hopperIdx + 1} · Returning to Coal Heap · Press E to Step Off`
        : `Coal Hopper ${hopperIdx + 1} · Returning to Coal Heap`;
    }

    return {
      hopperIdx,
      phase: curPhase,
      statusLabel,
      carZ: h.curZ,
      carY: h.curY,
      loadFrac: h.loadFrac,
      dumpHoldIdx: activeDumpingHoldByHopper[hopperIdx],
      canExitSafely,
    };
  };

  const getHopperExitWorldPos = (hopperIdx: number, outPos: THREE.Vector3): boolean => {
    const h = hopperRigs[hopperIdx];
    if (!h) return false;
    if (h.curZ >= -590.0 && h.curZ <= -528.0) {
      outPos.set(-2031.2, coalPlatY + 1.72, THREE.MathUtils.clamp(h.curZ, -583.0, -535.0));
      return true;
    }
    if (h.curZ > -528.0 && h.curZ <= -498.0) {
      outPos.set(railX + 3.2, 0.14 + 1.72, h.curZ);
      return true;
    }
    if (h.curZ >= INDUSTRIAL_PIER_MIN_Z + 1.0 && h.curZ <= INDUSTRIAL_VIADUCT_SOUTH_Z - 2.0) {
      outPos.set(catX, INDUSTRIAL_VIADUCT_PIER_Y - 0.15 + 1.72, h.curZ);
      return true;
    }
    return false;
  };

  /**
   * Evaluates the thrilling 3-stage slide & drop trajectory when a coal hopper dumps the player
   * down a Pier 84 steel ore chute directly onto the coal mound inside SS Metropolis Titan's cargo hold!
   */
  const evalDumpChutePosition = (
    holdIdx: number,
    tRaw: number,
    startEyePos: THREE.Vector3,
    outPos: THREE.Vector3
  ): { landX: number; landY: number; landZ: number } => {
    const hz = INDUSTRIAL_HOLD_ZS[Math.max(0, Math.min(INDUSTRIAL_HOLD_ZS.length - 1, holdIdx))];
    const hs = holdSpecs[Math.max(0, Math.min(holdSpecs.length - 1, holdIdx))];
    const landX = -2055.8; // Safely inside hold right on the east slope of the coal mound!
    const landZ = hz;
    const dxPile = Math.abs(landX - hs.pileCx);
    const dzPile = Math.abs(landZ - hs.pileCz);
    const slopeFrac = Math.max(0, 1.0 - dxPile / hs.pileHalfW);
    const endTaper = dzPile > hs.pileHalfD - 1.2 ? Math.max(0, (hs.pileHalfD - dzPile) / 1.2) : 1.0;
    const landFootY = holdFloorY + (dzPile < hs.pileHalfD ? hs.pileH * slopeFrac * endTaper : 0);

    const t = THREE.MathUtils.clamp(tRaw, 0, 1);
    if (t < 0.24) {
      // Stage 1: Drop out of hopper bottom into steel pocket chute mouth
      const u = smooth01(t / 0.24);
      outPos.set(
        THREE.MathUtils.lerp(startEyePos.x, -2037.4, u),
        THREE.MathUtils.lerp(startEyePos.y, 13.6, u),
        THREE.MathUtils.lerp(startEyePos.z, hz, u)
      );
    } else if (t < 0.68) {
      // Stage 2: Slide fast down the angled steel pier ore chute toward the ship!
      const u = (t - 0.24) / 0.44;
      const eased = u * u * 0.35 + u * 0.65;
      outPos.set(
        THREE.MathUtils.lerp(-2037.4, -2053.6, eased),
        THREE.MathUtils.lerp(13.6, 11.75, eased),
        hz + Math.sin(u * Math.PI * 3.0) * 0.14
      );
    } else {
      // Stage 3: Tumble out of chute spout down into the cavernous cargo hold onto the coal heap!
      const u = (t - 0.68) / 0.32;
      const fallY = THREE.MathUtils.lerp(11.75, landFootY + 1.72, u * u);
      outPos.set(
        THREE.MathUtils.lerp(-2053.6, landX, u),
        fallY,
        hz
      );
    }
    return { landX, landY: landFootY + 1.72, landZ };
  };

  // Dynamic moonlight & spotlight stencil shadow extruders for the moving coal train
  const appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender = (
    lightDir,
    extrudeDist,
    bias,
    cameraPos,
    getBuffer,
    startPtr
  ) => {
    if (!nearComplex) return startPtr;
    let ptr = startPtr;
    for (let i = 0; i < freightCars.length; i++) {
      const car = freightCars[i];
      if (cameraPos.distanceToSquared(car.shadowCenter) > 260 * 260) continue;
      trainBoxMatrixScratch.copy(car.worldMatrix);
      const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
      ptr = extrudeTemplateIntoBuffer(
        UNIT_BOX_OCCLUDER,
        trainBoxMatrixScratch,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  const appendDynamicShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    startPtr
  ) => {
    if (!nearComplex) return startPtr;
    let ptr = startPtr;
    for (let i = 0; i < freightCars.length; i++) {
      const car = freightCars[i];
      if (
        !sphereIntersectsCone(
          car.shadowCenter.x,
          car.shadowCenter.y,
          car.shadowCenter.z,
          car.shadowRadius,
          cone
        )
      ) {
        continue;
      }
      const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        UNIT_BOX_OCCLUDER,
        car.worldMatrix,
        cone.origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  void INDUSTRIAL_YARD_MIN_BZ;

  return {
    group: rootGroup,
    shadowVolumeMesh,
    colliders,
    skyObstacles,
    lightAnchors,
    surfaceOccluders,
    shoreLights,
    ladders,
    isNearComplex: () => nearComplex,
    getGroundHeightAt,
    getLocationLabel,
    findBoardableHopperNear,
    isWalkInBoardable,
    getLoadingStationPrompt,
    getHopperRiderState,
    getHopperExitWorldPos,
    evalDumpChutePosition,
    setSpecularEnabled,
    update,
    appendDirectionalShadowOccluders,
    appendDynamicShadowOccluders,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      localMats.forEach((m) => m.dispose());
      localTexs.forEach((t) => t.dispose());
    },
  };
}
