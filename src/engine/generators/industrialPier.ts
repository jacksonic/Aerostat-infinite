import * as THREE from 'three';
import {
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
  StaticOccluderRecord,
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
  INDUSTRIAL_MIN_BZ,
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

export const INDUSTRIAL_VIADUCT_NORTH_Z = (INDUSTRIAL_YARD_MIN_BZ - 0.35) * GRID_STEP; // -584.5 (North storage yard terminal)
export const INDUSTRIAL_VIADUCT_SOUTH_Z = INDUSTRIAL_PIER_MAX_Z - 3.5; // 441.5 (Pierhead buffer stop)
export const INDUSTRIAL_VIADUCT_COMPLEX_Y = 10.6; // Clears all streets & streetcar wires (6.5m) with generous headroom
export const INDUSTRIAL_VIADUCT_PIER_Y = 13.8; // High above bulk hauler hatch coamings (10.6m) for gravity ore chutes!
export const INDUSTRIAL_SHIP_DECK_Y = 9.2;
export const INDUSTRIAL_SHIP_FORECASTLE_Y = 11.4;
export const INDUSTRIAL_SHIP_BRIDGE_Y = 21.0;

// 8 bulk cargo holds spaced every 24m along the Titanic-sized bulk hauler & matching pier dumping chutes
export const INDUSTRIAL_HOLD_ZS: readonly number[] = [166, 190, 214, 238, 262, 286, 310, 334];

/** Smooth C1 rail-top Y elevation along the continuous 1 km elevated freight rail high-line. */
export function evalIndustrialRailY(wz: number): number {
  const zRampStart = -35.0;
  const zRampEnd = INDUSTRIAL_PIER_MIN_Z; // 105.0
  if (wz <= zRampStart) return INDUSTRIAL_VIADUCT_COMPLEX_Y;
  if (wz >= zRampEnd) return INDUSTRIAL_VIADUCT_PIER_Y;
  const t = (wz - zRampStart) / (zRampEnd - zRampStart);
  const s = 0.5 - 0.5 * Math.cos(Math.PI * t);
  return INDUSTRIAL_VIADUCT_COMPLEX_Y + (INDUSTRIAL_VIADUCT_PIER_Y - INDUSTRIAL_VIADUCT_COMPLEX_Y) * s;
}

/** Rail slope dy/dz at world Z for pitching freight cars smoothly up the waterfront grade. */
export function evalIndustrialRailSlope(wz: number): number {
  const zRampStart = -35.0;
  const zRampEnd = INDUSTRIAL_PIER_MIN_Z;
  if (wz <= zRampStart || wz >= zRampEnd) return 0;
  const span = zRampEnd - zRampStart;
  const t = (wz - zRampStart) / span;
  return ((INDUSTRIAL_VIADUCT_PIER_Y - INDUSTRIAL_VIADUCT_COMPLEX_Y) * 0.5 * Math.PI * Math.sin(Math.PI * t)) / span;
}

export interface IndustrialPierSystem {
  group: THREE.Group;
  shadowVolumeMesh: THREE.Mesh;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  lightAnchors: LightAnchor[];
  surfaceOccluders: StaticOccluderRecord[];
  shoreLights: ConeLightData[];
  isNearComplex: () => boolean;
  getGroundHeightAt: (x: number, z: number, currentFootY?: number) => number | null;
  getLocationLabel: (x: number, y: number, z: number) => string | null;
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

  // --- Materials (all distant-visible for the monumental pier & Titanic-sized bulk hauler!) ---
  const createSignMat = (
    text: string,
    sub: string,
    bgHex = '#1f2329',
    fgHex = '#ebe4d0',
    w = 512,
    h = 128
  ): THREE.MeshStandardMaterial => {
    const [canvas, c] = makeCanvas(w, h);
    c.fillStyle = bgHex;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#9c4b2b';
    c.lineWidth = 6;
    c.strokeRect(5, 5, w - 10, h - 10);
    c.fillStyle = fgHex;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `bold ${Math.round(h * 0.34)}px "Cinzel", Georgia, serif`;
    c.fillText(text, w * 0.5, sub ? h * 0.38 : h * 0.52);
    if (sub) {
      c.fillStyle = '#c8bca2';
      c.font = `600 ${Math.round(h * 0.17)}px sans-serif`;
      c.fillText(sub, w * 0.5, h * 0.74);
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.7,
        metalness: 0.14,
        emissive: 0x302618,
        emissiveMap: tex,
        emissiveIntensity: 0.3,
      })
    );
  };

  // Clone base materials so specular toggles never mutate shared mats.*
  const pierDeckMat = regMat(mats.sootConcrete.clone());
  const pierTimberMat = regMat(mats.weatheredWood.clone());
  const steelDarkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2f353d,
      roughness: 0.68,
      metalness: 0.56,
    })
  );
  const steelRustMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c3a2d,
      roughness: 0.78,
      metalness: 0.44,
    })
  );
  const railSteelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x89929c,
      roughness: 0.42,
      metalness: 0.78,
    })
  );
  const shipHullBlackMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b1f25,
      roughness: 0.72,
      metalness: 0.36,
    })
  );
  const shipHullRedMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6b221c,
      roughness: 0.76,
      metalness: 0.24,
    })
  );
  const shipDeckMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x45494e,
      roughness: 0.84,
      metalness: 0.26,
    })
  );
  const shipSuperMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc8c1b2,
      roughness: 0.74,
      metalness: 0.12,
    })
  );
  const shipFunnelBandMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8f2f22,
      roughness: 0.68,
      metalness: 0.22,
    })
  );
  const shipCoamingMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4047,
      roughness: 0.75,
      metalness: 0.42,
    })
  );
  const coalMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x181a1d,
      roughness: 0.95,
      metalness: 0.08,
    })
  );
  const ironOreMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6d3322,
      roughness: 0.92,
      metalness: 0.16,
    })
  );
  const safetyYellowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc2932e,
      roughness: 0.65,
      metalness: 0.25,
    })
  );
  const warmWinMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe2a8,
      emissive: 0xffb84d,
      emissiveIntensity: 1.45,
      roughness: 0.3,
      metalness: 0.0,
    })
  );
  const navRedMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0xff3024 })
  );
  const navGreenMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0x2ae86e })
  );
  const amberBeaconMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0xffa824 })
  );
  const locoBodyMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x26292e,
      roughness: 0.62,
      metalness: 0.54,
    })
  );
  const locoTrimMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8d3424,
      roughness: 0.68,
      metalness: 0.34,
    })
  );
  const hopperBodyMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4c342b,
      roughness: 0.78,
      metalness: 0.38,
    })
  );
  const oreStreamMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3c261e,
      roughness: 0.92,
      metalness: 0.1,
    })
  );
  const dustPlumeMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x5c534b,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    })
  );

  const shipNameMat = createSignMat('SS METROPOLIS TITAN', 'METROPOLIS ORE LINE', '#1b1f25', '#efe6ce', 512, 128);
  const pierSignMat = createSignMat('PIER 84 · ORE TERMINAL', 'METROPOLIS IRON & STEEL', '#23272e', '#ede4cd', 512, 128);

  const colliders: CollisionBox[] = [];
  const skyObstacles: CollisionBox[] = [];
  const lightAnchors: LightAnchor[] = [];
  const staticCasters: StaticShadowCaster[] = [];
  const floors: HotelFloorSlab[] = [];
  const stairs: HotelStairFlight[] = [];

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

  // ===========================================================================
  // 1. LONG INDUSTRIAL PIER (340m long × 24m wide: x ∈ [-2042, -2018], z ∈ [105, 445])
  // ===========================================================================
  const pierLen = INDUSTRIAL_PIER_MAX_Z - INDUSTRIAL_PIER_MIN_Z; // 340.0m
  const pierMidZ = (INDUSTRIAL_PIER_MIN_Z + INDUSTRIAL_PIER_MAX_Z) * 0.5; // 275.0
  const pierW = INDUSTRIAL_PIER_MAX_X - INDUSTRIAL_PIER_MIN_X; // 24.0m

  // Concrete & timber heavy deck slab (top flush at INDUSTRIAL_PIER_DECK_Y = 0.25)
  addBox(pierW, 1.35, pierLen, INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y - 0.675, pierMidZ, pierDeckMat, 18);
  pushBoxCaster(INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y - 0.675, pierMidZ, pierW, 1.35, pierLen);
  // Smooth entry apron joining seawall promenade (y=0.14 at z=105) to pier deck (y=0.25 at z=107.5)
  addBox(pierW, 0.22, 2.8, INDUSTRIAL_PIER_CENTER_X, 0.08, INDUSTRIAL_PIER_MIN_Z + 1.2, pierTimberMat, 8, -0.04, 0, 0);
  floors.push({
    minX: INDUSTRIAL_PIER_MIN_X + 0.35,
    maxX: INDUSTRIAL_PIER_MAX_X - 0.35,
    minZ: INDUSTRIAL_PIER_MIN_Z - 0.6,
    maxZ: INDUSTRIAL_PIER_MAX_Z - 0.35,
    y: INDUSTRIAL_PIER_DECK_Y,
  });

  // Heavy pier concrete/timber pilings descending into the harbor ocean
  for (let pz = INDUSTRIAL_PIER_MIN_Z + 4; pz <= INDUSTRIAL_PIER_MAX_Z - 2; pz += 12.0) {
    for (const px of [
      INDUSTRIAL_PIER_MIN_X + 1.2,
      INDUSTRIAL_PIER_CENTER_X - 4.5,
      INDUSTRIAL_PIER_CENTER_X + 4.5,
      INDUSTRIAL_PIER_MAX_X - 1.2,
    ]) {
      addCyl(0.42, 0.48, 5.4, 6, px, -3.1, pz, pierTimberMat);
    }
    // Timber fender rub-pilings along west shipside edge
    addBox(0.45, 3.6, 0.65, INDUSTRIAL_PIER_MIN_X - 0.22, -1.3, pz, pierTimberMat, 4);
  }

  // East-side pier safety curb + iron safety railing + south end guardrail (prevents falling into ocean!)
  addBox(0.55, 0.38, pierLen, INDUSTRIAL_PIER_MAX_X - 0.28, INDUSTRIAL_PIER_DECK_Y + 0.19, pierMidZ, safetyYellowMat, 8);
  addBox(0.12, 0.09, pierLen, INDUSTRIAL_PIER_MAX_X - 0.28, INDUSTRIAL_PIER_DECK_Y + 1.12, pierMidZ, steelDarkMat, 8);
  addBox(0.10, 0.07, pierLen, INDUSTRIAL_PIER_MAX_X - 0.28, INDUSTRIAL_PIER_DECK_Y + 0.68, pierMidZ, steelDarkMat, 8);
  for (let pz = INDUSTRIAL_PIER_MIN_Z + 2; pz <= INDUSTRIAL_PIER_MAX_Z - 1; pz += 4.5) {
    addBox(0.11, 0.96, 0.11, INDUSTRIAL_PIER_MAX_X - 0.28, INDUSTRIAL_PIER_DECK_Y + 0.68, pz, steelDarkMat, 4);
  }
  colliders.push({
    minX: INDUSTRIAL_PIER_MAX_X - 0.55,
    maxX: INDUSTRIAL_PIER_MAX_X + 0.2,
    minZ: INDUSTRIAL_PIER_MIN_Z,
    maxZ: INDUSTRIAL_PIER_MAX_Z,
    minY: 0,
    maxY: 1.6,
  });
  // South pierhead railing
  addBox(pierW, 0.42, 0.55, INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y + 0.21, INDUSTRIAL_PIER_MAX_Z - 0.28, safetyYellowMat, 8);
  addBox(pierW, 0.10, 0.12, INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y + 1.12, INDUSTRIAL_PIER_MAX_Z - 0.28, steelDarkMat, 8);
  colliders.push({
    minX: INDUSTRIAL_PIER_MIN_X,
    maxX: INDUSTRIAL_PIER_MAX_X,
    minZ: INDUSTRIAL_PIER_MAX_Z - 0.6,
    maxZ: INDUSTRIAL_PIER_MAX_Z + 0.2,
    minY: 0,
    maxY: 1.6,
  });

  // West-side pier mooring bollards & low safety curb (open at the 2 ship gangway roots z = 152..156 and 350..354!)
  const westRailSegments: ReadonlyArray<[number, number]> = [
    [INDUSTRIAL_PIER_MIN_Z, 151.0],
    [157.0, 349.0],
    [355.0, INDUSTRIAL_PIER_MAX_Z],
  ];
  for (const [z0, z1] of westRailSegments) {
    const len = z1 - z0;
    const zm = (z0 + z1) * 0.5;
    addBox(0.5, 0.36, len, INDUSTRIAL_PIER_MIN_X + 0.25, INDUSTRIAL_PIER_DECK_Y + 0.18, zm, safetyYellowMat, 8);
    addBox(0.11, 0.09, len, INDUSTRIAL_PIER_MIN_X + 0.25, INDUSTRIAL_PIER_DECK_Y + 1.05, zm, steelDarkMat, 8);
    colliders.push({
      minX: INDUSTRIAL_PIER_MIN_X - 0.2,
      maxX: INDUSTRIAL_PIER_MIN_X + 0.55,
      minZ: z0,
      maxZ: z1,
      minY: 0,
      maxY: 1.5,
    });
  }
  for (let pz = 122; pz <= 430; pz += 26) {
    // Heavy cast-iron twin mooring bollards
    addBox(0.95, 0.22, 1.85, INDUSTRIAL_PIER_MIN_X + 1.15, INDUSTRIAL_PIER_DECK_Y + 0.11, pz, steelDarkMat, 4);
    addCyl(0.24, 0.28, 0.72, 8, INDUSTRIAL_PIER_MIN_X + 1.15, INDUSTRIAL_PIER_DECK_Y + 0.54, pz - 0.46, steelDarkMat);
    addCyl(0.24, 0.28, 0.72, 8, INDUSTRIAL_PIER_MIN_X + 1.15, INDUSTRIAL_PIER_DECK_Y + 0.54, pz + 0.46, steelDarkMat);
  }

  // Pierhead entry portal gantry & bold Pier 84 sign spanning pier entrance at z = 109.0
  addBox(0.75, 8.2, 0.75, INDUSTRIAL_PIER_MIN_X + 1.0, INDUSTRIAL_PIER_DECK_Y + 4.1, 109.0, steelDarkMat, 6);
  addBox(0.75, 8.2, 0.75, INDUSTRIAL_PIER_MAX_X - 1.0, INDUSTRIAL_PIER_DECK_Y + 4.1, 109.0, steelDarkMat, 6);
  addBox(pierW - 1.2, 1.2, 0.8, INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y + 7.8, 109.0, steelDarkMat, 10);
  addBox(12.5, 2.5, 0.24, INDUSTRIAL_PIER_CENTER_X + 3.2, INDUSTRIAL_PIER_DECK_Y + 7.9, 108.55, pierSignMat, 12);
  pushBoxCaster(INDUSTRIAL_PIER_CENTER_X, INDUSTRIAL_PIER_DECK_Y + 7.8, 109.0, pierW - 1.2, 1.5, 0.8);

  // Pierhead Warehouse Control Cabin at southern end (z = 428)
  addBox(6.8, 4.6, 8.2, INDUSTRIAL_PIER_MAX_X - 5.2, INDUSTRIAL_PIER_DECK_Y + 2.3, 428.0, steelRustMat, 8);
  addBox(5.6, 1.4, 0.18, INDUSTRIAL_PIER_MAX_X - 5.2, INDUSTRIAL_PIER_DECK_Y + 3.2, 423.85, warmWinMat, 6);
  pushBoxCaster(INDUSTRIAL_PIER_MAX_X - 5.2, INDUSTRIAL_PIER_DECK_Y + 2.3, 428.0, 6.8, 4.6, 8.2);
  colliders.push({
    minX: INDUSTRIAL_PIER_MAX_X - 8.6,
    maxX: INDUSTRIAL_PIER_MAX_X - 1.8,
    minZ: 423.9,
    maxZ: 432.1,
    minY: 0,
    maxY: 5.0,
  });

  // Pier Floodlight Towers along east edge (casting crisp pools onto pier, chutes & bulk hauler!)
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
      color: 0xffd594,
      baseIntensity: 1.45,
      distance: 42,
      decay: 1.6,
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
        range: 46,
        intensity: 1.35,
      });
    }
  }

  // ===========================================================================
  // 2. CONTINUOUS ELEVATED FREIGHT RAIL VIADUCT & GRAVITY ORE-DUMPING CHUTES
  //    (x = -2035.5, z ∈ [-584.5, +441.5] — >1 km continuous heavy ore high-line!)
  // ===========================================================================
  const railX = INDUSTRIAL_RAIL_WORLD_X; // -2035.5
  const railHalfGauge = 0.72;
  const girderHalfSep = 1.65;

  // Deck girders, timber ties, rails & walkable pier-side catwalk in smooth 14m spans
  const spanStep = 14.0;
  for (let z0 = INDUSTRIAL_VIADUCT_NORTH_Z; z0 < INDUSTRIAL_VIADUCT_SOUTH_Z - 0.5; z0 += spanStep) {
    const z1 = Math.min(INDUSTRIAL_VIADUCT_SOUTH_Z, z0 + spanStep);
    const len = z1 - z0;
    const zm = (z0 + z1) * 0.5;
    const y0 = evalIndustrialRailY(z0);
    const y1 = evalIndustrialRailY(z1);
    const ym = (y0 + y1) * 0.5;
    const pitchX = -Math.atan2(y1 - y0, len);
    const segLen = Math.hypot(len, y1 - y0) + 0.08;

    // Twin heavy riveted steel plate girders beneath rails
    for (const gx of [-girderHalfSep, girderHalfSep]) {
      addBox(0.52, 1.38, segLen, railX + gx, ym - 0.88, zm, steelDarkMat, 10, pitchX, 0, 0);
    }
    // Deck ballast/tie pan + single combined shadow volume per viaduct span
    addBox(3.6, 0.36, segLen, railX, ym - 0.34, zm, steelRustMat, 8, pitchX, 0, 0);
    pushBoxCaster(railX, ym - 0.82, zm, 3.9, 1.45, segLen, pitchX, 0, 0);

    // Twin gleaming steel running rails
    addBox(0.14, 0.16, segLen, railX - railHalfGauge, ym - 0.08, zm, railSteelMat, 8, pitchX, 0, 0);
    addBox(0.14, 0.16, segLen, railX + railHalfGauge, ym - 0.08, zm, railSteelMat, 8, pitchX, 0, 0);

    // Walkable east-side elevated catwalk & handrail along the entire pier section (z >= 105)
    if (z1 > INDUSTRIAL_PIER_MIN_Z) {
      const catX = railX + 3.05; // -2032.45
      addBox(2.2, 0.18, segLen, catX, ym - 0.24, zm, pierTimberMat, 8, pitchX, 0, 0);
      addBox(0.10, 0.08, segLen, catX + 1.02, ym + 0.92, zm, steelDarkMat, 8, pitchX, 0, 0);
      addBox(0.08, 0.07, segLen, catX + 1.02, ym + 0.48, zm, steelDarkMat, 8, pitchX, 0, 0);
      addBox(0.10, 0.08, segLen, catX - 0.95, ym + 0.92, zm, safetyYellowMat, 8, pitchX, 0, 0);
    }
  }
  // Walkable elevated pier trestle catwalk floor & safety colliders
  floors.push({
    minX: railX + 1.95,
    maxX: railX + 4.15,
    minZ: INDUSTRIAL_PIER_MIN_Z + 1.0,
    maxZ: INDUSTRIAL_VIADUCT_SOUTH_Z - 1.0,
    y: INDUSTRIAL_VIADUCT_PIER_Y - 0.15,
  });
  colliders.push({
    minX: railX + 4.02,
    maxX: railX + 4.35,
    minZ: INDUSTRIAL_PIER_MIN_Z,
    maxZ: INDUSTRIAL_VIADUCT_SOUTH_Z,
    minY: INDUSTRIAL_VIADUCT_PIER_Y - 0.3,
    maxY: INDUSTRIAL_VIADUCT_PIER_Y + 1.4,
  });
  // Heavy steel buffer stop at south pierhead end of elevated rails (z = 441)
  addBox(3.4, 1.65, 1.4, railX, INDUSTRIAL_VIADUCT_PIER_Y + 0.72, INDUSTRIAL_VIADUCT_SOUTH_Z - 0.6, safetyYellowMat, 4);
  pushBoxCaster(railX, INDUSTRIAL_VIADUCT_PIER_Y + 0.72, INDUSTRIAL_VIADUCT_SOUTH_Z - 0.6, 3.4, 1.65, 1.4);

  // Viaduct Support Bents — strictly inside block interiors on land (NEVER in 12m streets or streetcar tracks!)
  const bentZs: number[] = [];
  for (let bz = INDUSTRIAL_YARD_MIN_BZ; bz <= 0; bz++) {
    const cz = bz * GRID_STEP;
    bentZs.push(cz - 18.0, cz + 18.0);
  }
  // Waterfront block bz = 1 (cz = 70): bents at z = 54 and z = 84 (cleanly north of streetcar tracks z = 94.3..100.1!)
  bentZs.push(54.0, 84.0);
  // Pier trestle bents every 12m from z = 108 to z = 440
  for (let pz = 108.0; pz <= 440.0; pz += 12.0) {
    bentZs.push(pz);
  }

  for (let i = 0; i < bentZs.length; i++) {
    const bzPos = bentZs[i];
    const railY = evalIndustrialRailY(bzPos);
    const baseY = bzPos >= INDUSTRIAL_PIER_MIN_Z ? INDUSTRIAL_PIER_DECK_Y : 0.14;
    const colH = railY - 1.5 - baseY;
    const colCy = baseY + colH * 0.5;
    const colOff = bzPos >= INDUSTRIAL_PIER_MIN_Z ? 2.85 : 2.35;

    for (const sgn of [-1, 1]) {
      const bxCol = railX + sgn * colOff;
      addBox(0.68, colH, 0.68, bxCol, colCy, bzPos, steelDarkMat, 6);
      // Concrete footing pedestal
      addBox(1.25, 0.9, 1.25, bxCol, baseY + 0.45, bzPos, pierDeckMat, 4);
      pushBoxCaster(bxCol, colCy, bzPos, 0.72, colH, 0.72);
      colliders.push({
        minX: bxCol - 0.62,
        maxX: bxCol + 0.62,
        minZ: bzPos - 0.62,
        maxZ: bzPos + 0.62,
        minY: baseY,
        maxY: railY,
      });
    }
    // Top crosshead girder & mid cross-brace
    addBox(colOff * 2 + 1.4, 0.78, 0.78, railX, railY - 1.45, bzPos, steelDarkMat, 6);
    if (bzPos >= INDUSTRIAL_PIER_MIN_Z) {
      addBox(colOff * 2, 0.36, 0.36, railX, baseY + colH * 0.48, bzPos, steelDarkMat, 6);
      // Support bracket under east catwalk
      addBox(2.4, 0.42, 0.42, railX + colOff + 1.1, railY - 0.62, bzPos, steelDarkMat, 4);
    }
  }
  skyObstacles.push({
    minX: railX - 3.6,
    maxX: railX + 4.4,
    minZ: INDUSTRIAL_VIADUCT_NORTH_Z,
    maxZ: INDUSTRIAL_VIADUCT_SOUTH_Z,
    minY: 8.5,
    maxY: INDUSTRIAL_VIADUCT_PIER_Y + 8.5,
  });

  // Walkable 2-flight industrial steel switchback stairs climbing from Pier Deck (0.25m) to Elevated Catwalk (13.65m)!
  const stairX1 = railX + 4.95; // Flight 1: z = 114 -> 130 (climbs 0.25 -> 6.95)
  const stairX2 = railX + 3.05; // Flight 2: z = 130 -> 114 (climbs 6.95 -> 13.65)
  const midLandingY = 6.95;
  // Flight 1 ramp/stairs
  addBox(1.8, 0.28, 17.5, stairX1, (INDUSTRIAL_PIER_DECK_Y + midLandingY) * 0.5, 122.0, steelDarkMat, 6, -0.39, 0, 0);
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
  // Mid landing platform at z = 130..133.5
  addBox(4.0, 0.28, 3.6, railX + 4.0, midLandingY - 0.14, 131.8, pierTimberMat, 6);
  floors.push({
    minX: railX + 2.0,
    maxX: railX + 6.0,
    minZ: 130.0,
    maxZ: 133.6,
    y: midLandingY,
  });
  // Flight 2 climbing back north onto upper trestle catwalk (y = 13.65)
  addBox(1.8, 0.28, 17.5, stairX2, (midLandingY + INDUSTRIAL_VIADUCT_PIER_Y - 0.15) * 0.5, 122.0, steelDarkMat, 6, 0.39, 0, 0);
  stairs.push({
    minX: stairX2 - 0.9,
    maxX: stairX2 + 0.9,
    minZ: 114.0,
    maxZ: 130.0,
    axis: 'z',
    dir: -1,
    yLow: midLandingY,
    yHigh: INDUSTRIAL_VIADUCT_PIER_Y - 0.15,
  });
  // Stair support columns
  for (const sx of [railX + 2.2, railX + 5.8]) {
    addBox(0.36, midLandingY, 0.36, sx, midLandingY * 0.5, 133.2, steelDarkMat, 4);
  }
  pushBoxCaster(railX + 4.0, midLandingY * 0.5, 123.5, 4.0, midLandingY, 19.0);

  // 8 Giant Gravity Ore-Dumping Pocket Hoppers & Hinged Steel Chutes overhanging the Bulk Hauler's holds!
  const chuteBeaconMeshes: THREE.Mesh[] = [];
  for (let hi = 0; hi < INDUSTRIAL_HOLD_ZS.length; hi++) {
    const hz = INDUSTRIAL_HOLD_ZS[hi];
    // Steel receiving pocket hopper directly beneath elevated tracks (y = 10.6..13.4m)
    addBox(4.2, 2.6, 11.4, railX - 0.6, 12.1, hz, steelRustMat, 8);
    pushBoxCaster(railX - 0.6, 12.1, hz, 4.2, 2.6, 11.4);

    // Inclined heavy steel ore-dumping chute extending from pier trestle straight over the Bulk Hauler's cargo hold!
    // Spans x = -2037.2 -> -2053.2 (16m reach!), sloping from y = 12.4m down to y = 10.7m
    const chuteMidX = -2045.2;
    const chuteMidY = 11.55;
    const chuteLen = 16.4;
    const chuteAngleZ = 0.11; // Slopes down toward -X (the ship!)
    // Chute floor & raised side walls (trough)
    addBox(chuteLen, 0.34, 3.6, chuteMidX, chuteMidY - 0.45, hz, steelRustMat, 8, 0, 0, chuteAngleZ);
    addBox(chuteLen, 1.05, 0.24, chuteMidX, chuteMidY + 0.12, hz - 1.72, steelDarkMat, 8, 0, 0, chuteAngleZ);
    addBox(chuteLen, 1.05, 0.24, chuteMidX, chuteMidY + 0.12, hz + 1.72, steelDarkMat, 8, 0, 0, chuteAngleZ);
    // Spout lip at ship end aiming down into the hold
    addBox(1.8, 1.4, 3.2, -2053.4, 10.2, hz, steelDarkMat, 4, 0, 0, 0.55);
    pushBoxCaster(chuteMidX, chuteMidY, hz, chuteLen, 1.25, 3.6, 0, 0, chuteAngleZ);

    // Overhead A-frame hoist tower & suspension cables supporting each chute
    const towerH = 7.8;
    for (const sz of [-2.2, 2.2]) {
      addBox(0.44, towerH, 0.44, railX - 2.4, INDUSTRIAL_VIADUCT_PIER_Y + towerH * 0.5, hz + sz, steelDarkMat, 4);
      // Angled tension cable from hoist crown to chute outer end
      addBox(15.2, 0.14, 0.14, -2045.2, 16.2, hz + sz * 0.72, railSteelMat, 8, 0, 0, 0.62);
    }
    addBox(0.65, 0.65, 5.2, railX - 2.4, INDUSTRIAL_VIADUCT_PIER_Y + towerH, hz, safetyYellowMat, 4);
    pushBoxCaster(railX - 2.4, INDUSTRIAL_VIADUCT_PIER_Y + towerH * 0.5, hz, 0.65, towerH, 5.0);

    // Animated amber chute-dumping beacon (toggled bright when active!)
    const bMesh = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.45, 0.45, 0.45)), amberBeaconMat);
    bMesh.position.set(railX - 2.4, INDUSTRIAL_VIADUCT_PIER_Y + towerH + 0.55, hz);
    rootGroup.add(bMesh);
    chuteBeaconMeshes.push(bMesh);
  }

  // ===========================================================================
  // 3. TITANIC-SIZED BULK HAULER SHIP ("SS METROPOLIS TITAN")
  //    272m LOA × 32m Beam, moored along west side of Pier 84!
  //    Center: (-2059.0, 272.0) -> x ∈ [-2075, -2043], z ∈ [136, 408]
  // ===========================================================================
  const shipCx = INDUSTRIAL_SHIP_CENTER_X; // -2059.0
  const shipCz = INDUSTRIAL_SHIP_CENTER_Z; // 272.0
  const halfLen = INDUSTRIAL_SHIP_HALF_LEN; // 136.0
  const halfBeam = INDUSTRIAL_SHIP_HALF_BEAM; // 16.0
  const deckY = INDUSTRIAL_SHIP_DECK_Y; // 9.2
  const bowZ = shipCz - halfLen; // 136.0
  const sternZ = shipCz + halfLen; // 408.0

  // Sculpted watertight 2D hull profile polygon (CCW in XZ plane, local to shipCx/shipCz)
  // Exact match between extruded visual hull and watertight stencil shadow occluder!
  const hullPolyXZ: Array<[number, number]> = [
    [0.0, -halfLen], // Sharp raked stem bow (z = 136)
    [6.8, -halfLen + 11.0],
    [13.2, -halfLen + 26.0],
    [halfBeam, -halfLen + 44.0], // Full 32m beam begins (z = 180)
    [halfBeam, halfLen - 34.0], // Full beam to stern quarter (z = 374)
    [13.0, halfLen - 16.0],
    [6.4, halfLen - 4.0],
    [0.0, halfLen], // Cruiser stern (z = 408)
    [-6.4, halfLen - 4.0],
    [-13.0, halfLen - 16.0],
    [-halfBeam, halfLen - 34.0],
    [-halfBeam, -halfLen + 44.0],
    [-13.2, -halfLen + 26.0],
    [-6.8, -halfLen + 11.0],
  ];

  const addExtrudedHullBand = (
    yBot: number,
    yTop: number,
    scaleXZ: number,
    mat: THREE.Material,
    registerOccluder: boolean
  ) => {
    const shape = new THREE.Shape();
    for (let i = 0; i < hullPolyXZ.length; i++) {
      const [px, pz] = hullPolyXZ[i];
      // Shape is in XY; rotateX(+PI/2) maps (x, y) -> (x, 0, y) and extrusion +Z -> -Y, so build from yTop down or rotateX(-PI/2)
      const sx = px * scaleXZ;
      const sy = -pz * scaleXZ; // rotateX(-PI/2) maps (sx, sy, z) -> (sx, z, -sy) = (px, z, pz)!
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
      const contourUV: Array<{ x: number; y: number }> = hullPolyXZ.map(([px, pz]) => ({
        x: px * scaleXZ,
        y: -pz * scaleXZ,
      }));
      const occ = createExtrudedPolygonOccluderTemplate(contourUV, yBot, yTop);
      pushTemplateCaster(occ, shipCx, 0, shipCz);
    }
  };

  // Lower red boot-topping (waterline -2.8..+1.3m) + towering charcoal riveted steel hull (+1.3..+9.2m)
  addExtrudedHullBand(WATER_LEVEL_Y - 0.8, 1.35, 0.985, shipHullRedMat, false);
  addExtrudedHullBand(1.35, deckY, 1.0, shipHullBlackMat, true);
  // Crisp white waterline / sheer trim band
  addBox(0.18, 0.36, 198.0, shipCx + halfBeam + 0.08, deckY - 0.5, shipCz + 4.0, shipSuperMat, 10);
  addBox(0.18, 0.36, 198.0, shipCx - halfBeam - 0.08, deckY - 0.5, shipCz + 4.0, shipSuperMat, 10);
  // Painted ship nameplates on both bow flanks & stern!
  addBox(0.18, 2.2, 14.0, shipCx + halfBeam + 0.12, deckY - 2.4, 188.0, shipNameMat, 14);
  addBox(0.18, 2.2, 14.0, shipCx - halfBeam - 0.12, deckY - 2.4, 188.0, shipNameMat, 14);
  addBox(0.18, 2.2, 14.0, shipCx + halfBeam + 0.12, deckY - 2.4, 362.0, shipNameMat, 14);

  // Heavy hanging bower anchors at bow hawsepipes
  for (const sgn of [-1, 1]) {
    addBox(0.85, 2.8, 1.8, shipCx + sgn * 10.6, 5.8, bowZ + 20.0, steelRustMat, 4);
  }

  // Main Cargo Deck Side Walkways & Transverse Cross-Bridges (walkable around all 8 open holds!)
  // Side decks: port [-2075, -2068], starboard [-2050, -2043]
  floors.push(
    { minX: shipCx - halfBeam + 0.5, maxX: shipCx - 8.8, minZ: 156.0, maxZ: 362.0, y: deckY },
    { minX: shipCx + 8.8, maxX: shipCx + halfBeam - 0.5, minZ: 156.0, maxZ: 362.0, y: deckY },
    // Fore & aft open deck aprons
    { minX: shipCx - 12.5, maxX: shipCx + 12.5, minZ: 154.0, maxZ: 159.0, y: deckY },
    { minX: shipCx - 14.8, maxX: shipCx + 14.8, minZ: 342.0, maxZ: 362.0, y: deckY }
  );

  // Deck bulwarks & perimeter safety rails (open at the 2 starboard gangway landing gates z = 152..156 and 350..354)
  addBox(0.32, 1.15, 206.0, shipCx - halfBeam + 0.2, deckY + 0.58, 259.0, shipSuperMat, 10);
  colliders.push({
    minX: shipCx - halfBeam - 0.2,
    maxX: shipCx - halfBeam + 0.55,
    minZ: 156.0,
    maxZ: 364.0,
    minY: deckY - 0.4,
    maxY: deckY + 1.6,
  });
  for (const [z0, z1] of [
    [157.0, 349.0],
    [355.0, 364.0],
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

  // 8 Cavernous Open Bulk Cargo Holds (with hatch coamings, slid-back corrugated covers & towering coal/ore piles!)
  for (let hi = 0; hi < INDUSTRIAL_HOLD_ZS.length; hi++) {
    const hz = INDUSTRIAL_HOLD_ZS[hi];
    const hW = 17.6; // x ∈ [-2067.8, -2050.2]
    const hD = 15.6; // z ∈ [hz - 7.8, hz + 7.8]
    const coamH = 1.45;

    // 4-sided raised steel hatch coaming walls around open hold
    addBox(hW + 0.8, coamH, 0.52, shipCx, deckY + coamH * 0.5, hz - hD * 0.5, shipCoamingMat, 8);
    addBox(hW + 0.8, coamH, 0.52, shipCx, deckY + coamH * 0.5, hz + hD * 0.5, shipCoamingMat, 8);
    addBox(0.52, coamH, hD, shipCx - hW * 0.5, deckY + coamH * 0.5, hz, shipCoamingMat, 8);
    addBox(0.52, coamH, hD, shipCx + hW * 0.5, deckY + coamH * 0.5, hz, shipCoamingMat, 8);
    pushBoxCaster(shipCx, deckY + coamH * 0.5, hz, hW + 0.6, coamH, hD + 0.6);

    // Colliders on coaming walls so player can peer into the massive holds without falling inside
    colliders.push({
      minX: shipCx - hW * 0.5 - 0.25,
      maxX: shipCx + hW * 0.5 + 0.25,
      minZ: hz - hD * 0.5 - 0.25,
      maxZ: hz + hD * 0.5 + 0.25,
      minY: deckY - 0.2,
      maxY: deckY + coamH + 0.25,
    });

    // Dark cargo hold interior base + massive heaped iron ore / coal cargo mound rising up out of the hold!
    const isIronOre = hi % 2 === 0;
    const cargoMat = isIronOre ? ironOreMat : coalMat;
    addBox(hW - 0.5, 0.35, hD - 0.5, shipCx, deckY + 0.16, hz, cargoMat, 10);
    const pileH = 2.6 + (hi % 3) * 0.45;
    const pileMesh = new THREE.Mesh(unitTriGeo, cargoMat);
    pileMesh.position.set(shipCx, deckY + 0.3 + pileH * 0.5, hz);
    pileMesh.scale.set(hW - 1.4, pileH, hD - 1.8);
    pileMesh.receiveShadow = true;
    bakeGroup.add(pileMesh);
    pushTemplateCaster(triPrismOccluder, shipCx, deckY + 0.3 + pileH * 0.5, hz, hW - 1.4, pileH, hD - 1.8);

    // Slid-back stacked corrugated steel hatch covers resting neatly on the port side deck
    addBox(3.2, 0.85, 14.0, shipCx - halfBeam + 2.4, deckY + 0.45, hz, steelRustMat, 6);

    // Walkable transverse deck bridge between consecutive holds
    if (hi < INDUSTRIAL_HOLD_ZS.length - 1) {
      const bridgeZ = hz + 12.0;
      floors.push({
        minX: shipCx - halfBeam + 0.5,
        maxX: shipCx + halfBeam - 0.5,
        minZ: bridgeZ - 3.9,
        maxZ: bridgeZ + 3.9,
        y: deckY,
      });
    }
  }

  // Raised Forecastle Bow Deck (z = 138..158, y = 11.4m) + Winches + Forward Mast + Access Stairs
  const fcY = INDUSTRIAL_SHIP_FORECASTLE_Y;
  addBox(16.0, fcY - deckY, 18.0, shipCx, (deckY + fcY) * 0.5, 149.0, shipHullBlackMat, 10);
  addBox(16.4, 0.25, 18.4, shipCx, fcY - 0.12, 149.0, shipDeckMat, 10);
  pushBoxCaster(shipCx, (deckY + fcY) * 0.5, 149.0, 16.0, fcY - deckY, 18.0);
  floors.push({ minX: shipCx - 7.8, maxX: shipCx + 7.8, minZ: 140.5, maxZ: 158.0, y: fcY });
  // Forecastle stair from main deck (9.2m) to forecastle (11.4m)
  addBox(2.2, 0.24, 4.6, shipCx + 5.0, (deckY + fcY) * 0.5, 159.8, steelDarkMat, 4, 0.48, 0, 0);
  stairs.push({
    minX: shipCx + 3.9,
    maxX: shipCx + 6.1,
    minZ: 157.8,
    maxZ: 162.0,
    axis: 'z',
    dir: -1,
    yLow: deckY,
    yHigh: fcY,
  });
  // Anchor windlasses + forward steel mast & crow's nest
  addBox(5.2, 1.4, 2.2, shipCx, fcY + 0.7, 147.0, steelDarkMat, 4);
  addCyl(0.28, 0.52, 22.0, 8, shipCx, fcY + 11.0, 153.5, shipSuperMat);
  addBox(12.0, 0.26, 0.26, shipCx, fcY + 17.5, 153.5, shipSuperMat, 6);
  addBox(0.55, 0.55, 0.55, shipCx, fcY + 22.3, 153.5, amberBeaconMat, 2);
  pushTemplateCaster(cyl8Occluder, shipCx, fcY + 11.0, 153.5, 0.48, 22.0, 0.48);

  // Towering Multi-Tier Aft Superstructure, Navigation Bridge & Giant Smokestack Funnel (z = 358..398)
  const aftZ = 376.0;
  // Tier 1: Poop & Crew Quarters Deckhouse (y = 9.2..13.2m)
  addBox(26.0, 4.0, 32.0, shipCx, deckY + 2.0, aftZ, shipSuperMat, 14);
  addBox(26.6, 0.25, 32.6, shipCx, 13.3, aftZ, shipDeckMat, 14);
  pushBoxCaster(shipCx, deckY + 2.0, aftZ, 26.0, 4.0, 32.0);
  colliders.push({ minX: shipCx - 13.0, maxX: shipCx + 13.0, minZ: aftZ - 16.0, maxZ: aftZ + 16.0, minY: deckY, maxY: 13.2 });
  // Tier 2: Officer Quarters Deckhouse (y = 13.2..17.0m)
  addBox(21.0, 3.8, 24.0, shipCx, 15.1, aftZ + 1.0, shipSuperMat, 12);
  addBox(21.6, 0.25, 24.6, shipCx, 17.1, aftZ + 1.0, shipDeckMat, 12);
  pushBoxCaster(shipCx, 15.1, aftZ + 1.0, 21.0, 3.8, 24.0);
  colliders.push({ minX: shipCx - 10.5, maxX: shipCx + 10.5, minZ: aftZ - 11.0, maxZ: aftZ + 13.0, minY: 13.2, maxY: 17.0 });
  // Tier 3: Captain's Deckhouse (y = 17.0..21.0m)
  addBox(16.5, 4.0, 17.0, shipCx, 19.0, aftZ - 1.5, shipSuperMat, 12);
  pushBoxCaster(shipCx, 19.0, aftZ - 1.5, 16.5, 4.0, 17.0);
  colliders.push({ minX: shipCx - 8.2, maxX: shipCx + 8.2, minZ: aftZ - 10.0, maxZ: aftZ + 7.0, minY: 17.0, maxY: 21.0 });
  // Tier 4: Panoramic Navigation Bridge & Full-Beam 32m Bridge Wings (y = 21.0..24.4m)!
  const brY = INDUSTRIAL_SHIP_BRIDGE_Y; // 21.0
  addBox(32.0, 0.35, 6.2, shipCx, brY - 0.15, aftZ - 5.5, shipDeckMat, 12);
  addBox(14.5, 3.2, 5.8, shipCx, brY + 1.6, aftZ - 5.2, shipSuperMat, 10);
  addBox(15.2, 0.35, 6.4, shipCx, brY + 3.35, aftZ - 5.2, shipDeckMat, 10);
  // Panoramic warm lit wheelhouse windows facing forward (-Z) over the 8 cargo holds!
  addBox(13.2, 1.35, 0.16, shipCx, brY + 1.9, aftZ - 8.16, warmWinMat, 10);
  // Bridge wing dodger screens + port RED & starboard GREEN maritime navigation lights!
  addBox(32.0, 1.15, 0.24, shipCx, brY + 0.58, aftZ - 8.55, shipSuperMat, 10);
  addBox(0.55, 0.55, 0.55, shipCx - halfBeam + 0.3, brY + 1.35, aftZ - 8.4, navRedMat, 2);
  addBox(0.55, 0.55, 0.55, shipCx + halfBeam - 0.3, brY + 1.35, aftZ - 8.4, navGreenMat, 2);
  pushBoxCaster(shipCx, brY + 1.6, aftZ - 5.2, 14.8, 3.4, 6.0);
  pushBoxCaster(shipCx, brY + 0.4, aftZ - 5.5, 32.0, 1.2, 6.2);

  // Warm lit cabin porthole/window bands across all 3 superstructure tiers
  for (let wx = -10.5; wx <= 10.5; wx += 3.5) {
    addBox(1.2, 0.9, 0.16, shipCx + wx, deckY + 2.3, aftZ - 16.08, warmWinMat, 4);
    if (Math.abs(wx) <= 8.0) {
      addBox(1.2, 0.9, 0.16, shipCx + wx, 15.3, aftZ - 11.08, warmWinMat, 4);
    }
    if (Math.abs(wx) <= 6.0) {
      addBox(1.2, 0.9, 0.16, shipCx + wx, 19.2, aftZ - 10.08, warmWinMat, 4);
    }
  }

  // Walkable Aft Exterior Deck Platforms & Steel Stairways climbing all the way to the Navigation Bridge!
  floors.push(
    { minX: shipCx - 13.2, maxX: shipCx + 13.2, minZ: aftZ - 16.2, maxZ: aftZ - 11.0, y: 13.3 },
    { minX: shipCx - 10.6, maxX: shipCx + 10.6, minZ: aftZ - 11.2, maxZ: aftZ - 9.2, y: 17.1 },
    { minX: shipCx - halfBeam + 0.3, maxX: shipCx + halfBeam - 0.3, minZ: aftZ - 8.4, maxZ: aftZ - 2.5, y: brY }
  );
  // Stair 1: Main Deck (9.2) -> Tier 1 (13.3)
  addBox(2.0, 0.24, 7.6, shipCx + 11.5, (deckY + 13.3) * 0.5, aftZ - 19.2, steelDarkMat, 4, -0.52, 0, 0);
  stairs.push({ minX: shipCx + 10.5, maxX: shipCx + 12.5, minZ: aftZ - 22.8, maxZ: aftZ - 15.8, axis: 'z', dir: 1, yLow: deckY, yHigh: 13.3 });
  // Stair 2: Tier 1 (13.3) -> Tier 2 (17.1)
  addBox(2.0, 0.24, 6.2, shipCx + 8.5, (13.3 + 17.1) * 0.5, aftZ - 13.6, steelDarkMat, 4, -0.58, 0, 0);
  stairs.push({ minX: shipCx + 7.5, maxX: shipCx + 9.5, minZ: aftZ - 16.0, maxZ: aftZ - 10.6, axis: 'z', dir: 1, yLow: 13.3, yHigh: 17.1 });
  // Stair 3: Tier 2 (17.1) -> Navigation Bridge Wing (21.0)
  addBox(5.6, 0.24, 2.0, shipCx + 11.5, (17.1 + brY) * 0.5, aftZ - 9.8, steelDarkMat, 4, 0, 0, 0.62);
  stairs.push({ minX: shipCx + 8.8, maxX: shipCx + 14.2, minZ: aftZ - 10.8, maxZ: aftZ - 8.6, axis: 'x', dir: 1, yLow: 17.1, yHigh: brY });

  // Massive Raked Industrial Smokestack Funnel behind the bridge (y = 17..35m!)
  const funZ = aftZ + 6.5;
  addCyl(2.6, 3.1, 13.5, 12, shipCx, 23.8, funZ, shipHullBlackMat, 0.14, 0, 0);
  addCyl(2.74, 2.9, 3.6, 12, shipCx, 26.8, funZ + 0.4, shipFunnelBandMat, 0.14, 0, 0);
  addCyl(2.68, 2.68, 2.8, 12, shipCx, 31.6, funZ + 1.1, shipHullBlackMat, 0.14, 0, 0);
  pushTemplateCaster(cyl10Occluder, shipCx, 24.8, funZ + 0.4, 3.0, 16.5, 3.0);

  // Aft Radio Mast & Lifeboats in Davits on both sides of deckhouse
  addCyl(0.24, 0.44, 16.5, 8, shipCx, brY + 11.4, aftZ - 2.5, shipSuperMat);
  addBox(0.55, 0.55, 0.55, shipCx, brY + 19.9, aftZ - 2.5, amberBeaconMat, 2);
  for (const sgn of [-1, 1]) {
    addBox(2.4, 1.8, 7.6, shipCx + sgn * 12.2, 14.8, aftZ + 3.0, shipSuperMat, 6);
    pushBoxCaster(shipCx + sgn * 12.2, 14.8, aftZ + 3.0, 2.4, 1.8, 7.6);
  }

  // Bridge warm ambient light anchor
  lightAnchors.push({
    worldPos: new THREE.Vector3(shipCx, brY + 1.8, aftZ - 9.2),
    color: 0xffd28c,
    baseIntensity: 1.4,
    distance: 38,
    decay: 1.6,
    phase: 0.7,
    isUnderground: false,
    isShoreLight: true,
  });

  // Sky obstacle covering entire Titanic-sized Bulk Hauler Ship + Funnel
  skyObstacles.push({
    minX: shipCx - halfBeam - 1.5,
    maxX: shipCx + halfBeam + 1.5,
    minZ: bowZ - 2.0,
    maxZ: sternZ + 2.0,
    minY: 0,
    maxY: 41.0,
  });

  // ===========================================================================
  // 4. TWO WALKABLE STEEL BOARDING GANGWAYS (Pier Deck 0.25m -> Ship Main Deck 9.2m)
  // ===========================================================================
  const gangwayZs: readonly number[] = [154.0, 352.0];
  for (let gi = 0; gi < gangwayZs.length; gi++) {
    const gz = gangwayZs[gi];
    // Steel pier-side 2-flight boarding tower climbing along Pier West edge (x ∈ [-2042.0, -2039.2])
    // Flight A: z = gz - 11.0 -> gz - 1.2 (climbs 0.25 -> 4.75)
    // Mid landing at z = gz - 1.2 .. gz + 1.2 (y = 4.75)
    // Flight B: z = gz + 1.2 -> gz + 11.0? Better: Straight wide steel ramp along pier edge climbing 0.25 -> 9.2 over 22m,
    // then a 3.2m cross-bridge directly onto the ship deck at z = gz!
    const rampStartZ = gi === 0 ? gz - 21.0 : gz + 21.0;
    const dirZ: 1 | -1 = gi === 0 ? 1 : -1;
    const rampMinZ = Math.min(rampStartZ, gz - dirZ * 1.5);
    const rampMaxZ = Math.max(rampStartZ, gz - dirZ * 1.5);
    const rampMidZ = (rampMinZ + rampMaxZ) * 0.5;
    const rampLen = rampMaxZ - rampMinZ;
    const rampPitch = Math.atan2(deckY - INDUSTRIAL_PIER_DECK_Y, rampLen) * -dirZ;
    const rampX = INDUSTRIAL_PIER_MIN_X + 1.55; // -2040.45

    addBox(2.4, 0.26, Math.hypot(rampLen, deckY - INDUSTRIAL_PIER_DECK_Y), rampX, (INDUSTRIAL_PIER_DECK_Y + deckY) * 0.5, rampMidZ, steelDarkMat, 8, rampPitch, 0, 0);
    // Steel stanchion legs under ramp
    for (let t = 0.25; t <= 0.95; t += 0.25) {
      const sz = rampStartZ + dirZ * rampLen * t;
      const sy = THREE.MathUtils.lerp(INDUSTRIAL_PIER_DECK_Y, deckY, t);
      addBox(0.32, sy - INDUSTRIAL_PIER_DECK_Y, 0.32, rampX - 1.0, (INDUSTRIAL_PIER_DECK_Y + sy) * 0.5, sz, steelDarkMat, 4);
      addBox(0.32, sy - INDUSTRIAL_PIER_DECK_Y, 0.32, rampX + 1.0, (INDUSTRIAL_PIER_DECK_Y + sy) * 0.5, sz, steelDarkMat, 4);
    }
    stairs.push({
      minX: rampX - 1.2,
      maxX: rampX + 1.2,
      minZ: rampMinZ,
      maxZ: rampMaxZ,
      axis: 'z',
      dir: dirZ,
      yLow: INDUSTRIAL_PIER_DECK_Y,
      yHigh: deckY,
    });
    // Cross-bridge from ramp top landing (-2039.2) straight across the 1m water gap onto ship deck (-2043.5)!
    addBox(5.2, 0.28, 3.4, -2041.6, deckY - 0.14, gz, pierTimberMat, 6);
    addBox(5.2, 1.05, 0.14, -2041.6, deckY + 0.52, gz - 1.65, safetyYellowMat, 4);
    addBox(5.2, 1.05, 0.14, -2041.6, deckY + 0.52, gz + 1.65, safetyYellowMat, 4);
    pushBoxCaster(-2041.6, deckY * 0.5, rampMidZ, 3.2, deckY, rampLen);
    floors.push({
      minX: -2044.2,
      maxX: -2039.0,
      minZ: gz - 1.7,
      maxZ: gz + 1.7,
      y: deckY,
    });
  }

  // Bake all static pier + viaduct + bulk hauler geometry cleanly into minimal draw calls
  const bakedParts = bakeGroupToParts(bakeGroup, regGeo);
  for (let i = 0; i < bakedParts.length; i++) {
    const p = bakedParts[i];
    const m = new THREE.Mesh(p.geo, p.mat);
    m.renderOrder = p.renderOrder;
    m.receiveShadow = p.receiveShadow;
    rootGroup.add(m);
  }
  for (let i = 0; i < tmpGeos.length; i++) {
    tmpGeos[i].dispose();
  }

  // Watertight static moonlight shadow volume for the entire Industrial Pier + Viaduct + Bulk Hauler!
  const shadowGeo = regGeo(buildStaticShadowVolumeGeometry(staticCasters, undefined, 165));
  const shadowPlaceholderMat = regMat(
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
  );
  const shadowVolumeMesh = new THREE.Mesh(shadowGeo, shadowPlaceholderMat);
  shadowVolumeMesh.frustumCulled = false;

  const surfaceOccluders: StaticOccluderRecord[] = staticCasters.map(buildStaticOccluderRecord);

  // Pre-baked perspective cone lights along Pier 84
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
      color: 0xffd594,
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
  // 5. ANIMATED HEAVY ELEVATED FREIGHT TRAIN & ACTIVE ORE-DUMPING FX
  //    (1 Industrial Locomotive + 7 Bottom-Dump Ore Hopper Cars + 1 Caboose)
  // ===========================================================================
  const trainGroup = new THREE.Group();
  rootGroup.add(trainGroup);

  const NUM_HOPPERS = 7;
  const HOPPER_PITCH = 12.2;
  const LOCO_OFFSET_Z = 14.0; // Lead locomotive south (forward) of Hopper 0
  const CABOOSE_OFFSET_Z = -NUM_HOPPERS * HOPPER_PITCH - 1.5;

  interface FreightCarRig {
    group: THREE.Group;
    offsetZ: number;
    halfLen: number;
    boxW: number;
    boxH: number;
    boxY: number;
    loadMesh?: THREE.Mesh;
    worldMatrix: THREE.Matrix4;
    shadowCenter: THREE.Vector3;
    shadowRadius: number;
  }
  const freightCars: FreightCarRig[] = [];

  // Build Heavy 1930s Industrial Locomotive (south-facing lead unit)
  const buildLocomotive = (): FreightCarRig => {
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
    // Heavy underframe chassis + twin 3-axle bogies
    lb(2.95, 0.55, 14.8, 0, 0.92, 0, steelDarkMat);
    lb(2.5, 0.65, 3.6, 0, 0.42, 4.4, steelDarkMat);
    lb(2.5, 0.65, 3.6, 0, 0.42, -4.4, steelDarkMat);
    // Armored diesel-electric / steam-switcher long hood + rust-red accent stripe
    lb(2.45, 2.35, 9.6, 0, 2.35, 1.8, locoBodyMat);
    lb(2.54, 0.42, 9.7, 0, 1.85, 1.8, locoTrimMat);
    // Elevated engineer cab at rear (-Z) with glowing warm windows
    lb(2.95, 3.1, 3.8, 0, 2.75, -4.9, locoTrimMat);
    lb(3.15, 0.24, 4.2, 0, 4.38, -4.9, locoBodyMat);
    lb(2.5, 0.95, 0.14, 0, 3.35, -2.96, warmWinMat);
    lb(0.14, 0.95, 2.4, -1.5, 3.35, -4.9, warmWinMat);
    lb(0.14, 0.95, 2.4, 1.5, 3.35, -4.9, warmWinMat);
    // Exhaust stacks, front cowcatcher & twin warm headlamps
    lb(0.55, 0.95, 0.55, 0, 3.95, 4.5, steelDarkMat);
    lb(0.45, 0.72, 0.45, 0, 3.82, 1.2, steelDarkMat);
    lb(2.7, 0.52, 0.75, 0, 0.55, 7.65, safetyYellowMat);
    lb(0.52, 0.52, 0.22, 0, 3.1, 6.65, warmWinMat);

    const parts = bakeGroupToParts(lg, regGeo);
    for (let i = 0; i < parts.length; i++) {
      g.add(new THREE.Mesh(parts[i].geo, parts[i].mat));
    }
    for (let i = 0; i < lt.length; i++) lt[i].dispose();
    trainGroup.add(g);
    return {
      group: g,
      offsetZ: LOCO_OFFSET_Z,
      halfLen: 7.5,
      boxW: 2.95,
      boxH: 3.9,
      boxY: 2.3,
      worldMatrix: new THREE.Matrix4(),
      shadowCenter: new THREE.Vector3(),
      shadowRadius: 8.6,
    };
  };

  // Shared baked geometries for the 7 Bottom-Dump Ore Hopper Cars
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
    // Frame + bogies
    lb(2.75, 0.42, 11.2, 0, 0.85, 0, steelDarkMat);
    lb(2.4, 0.55, 2.2, 0, 0.42, 3.7, steelDarkMat);
    lb(2.4, 0.55, 2.2, 0, 0.42, -3.7, steelDarkMat);
    // Open-top steel hopper walls with exterior vertical ribs
    lb(0.22, 2.35, 10.4, -1.35, 2.22, 0, hopperBodyMat);
    lb(0.22, 2.35, 10.4, 1.35, 2.22, 0, hopperBodyMat);
    lb(2.92, 2.35, 0.24, 0, 2.22, 5.1, hopperBodyMat);
    lb(2.92, 2.35, 0.24, 0, 2.22, -5.1, hopperBodyMat);
    lb(2.6, 0.55, 8.8, 0, 1.15, 0, steelDarkMat); // Bottom hopper bay
    for (let rz = -4.0; rz <= 4.0; rz += 2.0) {
      lb(3.04, 2.3, 0.16, 0, 2.22, rz, steelDarkMat);
    }
    const parts = bakeGroupToParts(lg, regGeo);
    for (let i = 0; i < lt.length; i++) lt[i].dispose();
    return parts;
  })();

  const hopperLoadGeo = regGeo(new THREE.BoxGeometry(2.45, 0.95, 9.6));

  freightCars.push(buildLocomotive());
  for (let i = 0; i < NUM_HOPPERS; i++) {
    const g = new THREE.Group();
    for (let p = 0; p < hopperBodyParts.length; p++) {
      g.add(new THREE.Mesh(hopperBodyParts[p].geo, hopperBodyParts[p].mat));
    }
    const loadMesh = new THREE.Mesh(hopperLoadGeo, i % 2 === 0 ? ironOreMat : coalMat);
    loadMesh.position.set(0, 3.05, 0);
    g.add(loadMesh);
    trainGroup.add(g);
    freightCars.push({
      group: g,
      offsetZ: -i * HOPPER_PITCH,
      halfLen: 5.6,
      boxW: 2.95,
      boxH: 3.1,
      boxY: 1.9,
      loadMesh,
      worldMatrix: new THREE.Matrix4(),
      shadowCenter: new THREE.Vector3(),
      shadowRadius: 6.4,
    });
  }

  // Industrial Caboose at tail end (-Z)
  const cabooseRig = (() => {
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
    lb(2.85, 0.45, 9.4, 0, 0.85, 0, steelDarkMat);
    lb(2.4, 0.55, 2.2, 0, 0.42, 3.0, steelDarkMat);
    lb(2.4, 0.55, 2.2, 0, 0.42, -3.0, steelDarkMat);
    lb(2.85, 2.65, 7.6, 0, 2.4, 0, locoTrimMat);
    lb(3.05, 0.22, 8.8, 0, 3.82, 0, locoBodyMat);
    lb(2.2, 1.05, 2.6, 0, 4.4, 0, locoTrimMat); // Raised cupola
    lb(2.3, 0.48, 0.14, 0, 4.45, 1.32, warmWinMat);
    lb(2.3, 0.48, 0.14, 0, 4.45, -1.32, warmWinMat);
    lb(0.32, 0.32, 0.16, -1.0, 3.2, -3.86, navRedMat);
    lb(0.32, 0.32, 0.16, 1.0, 3.2, -3.86, navRedMat);
    const parts = bakeGroupToParts(lg, regGeo);
    for (let i = 0; i < parts.length; i++) g.add(new THREE.Mesh(parts[i].geo, parts[i].mat));
    for (let i = 0; i < lt.length; i++) lt[i].dispose();
    trainGroup.add(g);
    return {
      group: g,
      offsetZ: CABOOSE_OFFSET_Z,
      halfLen: 4.7,
      boxW: 2.9,
      boxH: 3.9,
      boxY: 2.35,
      worldMatrix: new THREE.Matrix4(),
      shadowCenter: new THREE.Vector3(),
      shadowRadius: 5.8,
    };
  })();
  freightCars.push(cabooseRig);

  // Animated Cascading Bulk Ore Pouring Streams & Rising Coal-Dust Plumes at Active Chutes!
  interface ChuteDumpFx {
    holdIdx: number;
    group: THREE.Group;
    streamMesh: THREE.Mesh;
    spoutMesh: THREE.Mesh;
    plumes: THREE.Mesh[];
  }
  const chuteFxList: ChuteDumpFx[] = [];
  const streamGeo = regGeo(new THREE.BoxGeometry(15.6, 0.55, 2.4));
  const spoutGeo = regGeo(new THREE.CylinderGeometry(0.95, 1.65, 4.2, 7));
  const plumeGeo = regGeo(new THREE.DodecahedronGeometry(1.45, 0));

  for (let hi = 0; hi < INDUSTRIAL_HOLD_ZS.length; hi++) {
    const hz = INDUSTRIAL_HOLD_ZS[hi];
    const g = new THREE.Group();
    g.visible = false;
    // Cascading ore ribbon sliding down the inclined chute
    const streamMesh = new THREE.Mesh(streamGeo, hi % 2 === 0 ? oreStreamMat : coalMat);
    streamMesh.position.set(-2045.2, 11.45, hz);
    streamMesh.rotation.z = 0.11;
    g.add(streamMesh);
    // Vertical pouring waterfall of ore dropping from chute lip straight into the ship's hold!
    const spoutMesh = new THREE.Mesh(spoutGeo, hi % 2 === 0 ? oreStreamMat : coalMat);
    spoutMesh.position.set(-2054.2, 8.9, hz);
    g.add(spoutMesh);
    // Rising billowing dust clouds above the cargo hold
    const plumes: THREE.Mesh[] = [];
    for (let pi = 0; pi < 4; pi++) {
      const pm = new THREE.Mesh(plumeGeo, dustPlumeMat);
      pm.position.set(-2054.5 + (pi - 1.5) * 1.1, 10.0 + pi * 1.4, hz + ((pi % 2) - 0.5) * 2.0);
      g.add(pm);
      plumes.push(pm);
    }
    rootGroup.add(g);
    chuteFxList.push({ holdIdx: hi, group: g, streamMesh, spoutMesh, plumes });
  }

  // --- Ground height resolution for Pier, Gangways, Elevated Catwalk & Titanic-sized Bulk Hauler ---
  const getGroundHeightAt = (x: number, z: number, currentFootY = 0): number | null => {
    if (
      x < INDUSTRIAL_SHIP_CENTER_X - INDUSTRIAL_SHIP_HALF_BEAM - 3.0 ||
      x > INDUSTRIAL_PIER_MAX_X + 2.0 ||
      z < INDUSTRIAL_PIER_MIN_Z - 2.0 ||
      z > INDUSTRIAL_PIER_MAX_Z + 2.0
    ) {
      return null;
    }

    let bestStairY: number | null = null;
    let bestStairDiff = Infinity;
    for (let i = 0; i < stairs.length; i++) {
      const st = stairs[i];
      if (x >= st.minX - 0.22 && x <= st.maxX + 0.22 && z >= st.minZ - 0.22 && z <= st.maxZ + 0.22) {
        const tRaw =
          st.axis === 'z'
            ? (z - st.minZ) / Math.max(0.01, st.maxZ - st.minZ)
            : (x - st.minX) / Math.max(0.01, st.maxX - st.minX);
        const t = THREE.MathUtils.clamp(st.dir === 1 ? tRaw : 1 - tRaw, 0, 1);
        const y = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
        const diff = Math.abs(y - currentFootY);
        if (y - currentFootY <= 1.6 && diff < bestStairDiff) {
          bestStairDiff = diff;
          bestStairY = y;
        }
      }
    }
    if (bestStairY !== null) return bestStairY;

    let bestFloorY: number | null = null;
    let bestFloorDiff = Infinity;
    for (let i = 0; i < floors.length; i++) {
      const fl = floors[i];
      if (x >= fl.minX - 0.2 && x <= fl.maxX + 0.2 && z >= fl.minZ - 0.2 && z <= fl.maxZ + 0.2) {
        const delta = fl.y - currentFootY;
        if (delta <= 1.5 && Math.abs(delta) < bestFloorDiff) {
          bestFloorDiff = Math.abs(delta);
          bestFloorY = fl.y;
        }
      }
    }
    return bestFloorY;
  };

  const getLocationLabel = (x: number, y: number, z: number): string | null => {
    if (z >= INDUSTRIAL_PIER_MIN_Z - 1 && z <= INDUSTRIAL_PIER_MAX_Z + 2) {
      if (x >= shipCx - halfBeam - 2 && x <= shipCx + halfBeam + 1.5 && z >= bowZ - 2 && z <= sternZ + 2) {
        if (y >= brY - 0.8) return 'SS Metropolis Titan · Navigation Bridge';
        if (z >= aftZ - 16) return 'SS Metropolis Titan · Aft Deckhouse';
        if (z <= 159) return 'SS Metropolis Titan · Forecastle Bow';
        return 'SS Metropolis Titan · Bulk Cargo Holds';
      }
      if (x >= INDUSTRIAL_PIER_MIN_X - 1 && x <= INDUSTRIAL_PIER_MAX_X + 1) {
        if (y >= INDUSTRIAL_VIADUCT_PIER_Y - 1.5) return 'Pier 84 · Elevated Ore-Dumping High-Line';
        return 'Pier 84 · Metropolis Iron & Bulk Terminal';
      }
    }
    return null;
  };

  // --- Specular toggle hygiene (only touches local cloned/created materials) ---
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

  // --- Freight Train & Ore-Dumping State Machine ---
  const CYCLE_DUR = 110.0;
  const Z_FOUNDRY_START = -380.0; // Inside Steel Foundry & Ore Tipple
  const Z_DUMP_1 = 262.0; // Aligns hoppers over Holds 2..5
  const Z_DUMP_2 = 334.0; // Aligns hoppers over Holds 5..8
  const smooth01 = (t: number): number => {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
  };

  const trainBoxMatrixScratch = new THREE.Matrix4();
  const trainDummyScratch = new THREE.Object3D();
  let nearComplex = false;

  const update = (
    playerPos: THREE.Vector3,
    shadowVolumesEnabled: boolean,
    elapsed: number,
    flightMode = false
  ): void => {
    const dx = playerPos.x - INDUSTRIAL_PIER_CENTER_X;
    const dz = playerPos.z - 60.0;
    const distSq = dx * dx + dz * dz;
    const maxVis = flightMode ? 2400 : 1250;
    nearComplex = playerPos.y > -2.5 && distSq < maxVis * maxVis;
    rootGroup.visible = nearComplex;
    shadowVolumeMesh.visible = !flightMode && shadowVolumesEnabled && nearComplex && distSq < 680 * 680;

    if (!nearComplex) return;

    // Evaluate train head (Hopper 0) Z along the elevated high-line & active dumping phase
    const cyc = ((elapsed % CYCLE_DUR) + CYCLE_DUR) % CYCLE_DUR;
    let trainZ: number;
    let isDumping = false;
    let loadFrac = 1.0;

    if (cyc < 32.0) {
      trainZ = THREE.MathUtils.lerp(Z_FOUNDRY_START, Z_DUMP_1, smooth01(cyc / 32.0));
      loadFrac = 1.0;
    } else if (cyc < 56.0) {
      trainZ = Z_DUMP_1;
      isDumping = true;
      loadFrac = THREE.MathUtils.lerp(1.0, 0.52, (cyc - 32.0) / 24.0);
    } else if (cyc < 64.0) {
      trainZ = THREE.MathUtils.lerp(Z_DUMP_1, Z_DUMP_2, smooth01((cyc - 56.0) / 8.0));
      loadFrac = 0.52;
    } else if (cyc < 84.0) {
      trainZ = Z_DUMP_2;
      isDumping = true;
      loadFrac = THREE.MathUtils.lerp(0.52, 0.14, (cyc - 64.0) / 20.0);
    } else {
      trainZ = THREE.MathUtils.lerp(Z_DUMP_2, Z_FOUNDRY_START, smooth01((cyc - 84.0) / 26.0));
      loadFrac = 0.14;
    }

    // Update every car in the freight consist along the smooth vertical rail grade
    for (let i = 0; i < freightCars.length; i++) {
      const car = freightCars[i];
      const czCar = trainZ + car.offsetZ;
      const cyCar = evalIndustrialRailY(czCar);
      const slope = evalIndustrialRailSlope(czCar);
      car.group.position.set(railX, cyCar, czCar);
      car.group.rotation.set(-Math.atan(slope), 0, 0);
      if (car.loadMesh) {
        car.loadMesh.scale.y = Math.max(0.18, loadFrac);
        car.loadMesh.position.y = 2.62 + 0.45 * Math.max(0.18, loadFrac);
      }

      // Cache world shadow box matrix for real-time dynamic stencil shadows!
      trainDummyScratch.position.set(railX, cyCar + car.boxY, czCar);
      trainDummyScratch.rotation.set(-Math.atan(slope), 0, 0);
      trainDummyScratch.scale.set(car.boxW, car.boxH, car.halfLen * 2);
      trainDummyScratch.updateMatrix();
      car.worldMatrix.copy(trainDummyScratch.matrix);
      car.shadowCenter.set(railX, cyCar + car.boxY, czCar);
    }

    // Animate pouring ore streams, billowing coal dust & flashing amber chute beacons!
    const blinkOn = Math.sin(elapsed * 7.5) > 0;
    for (let i = 0; i < chuteFxList.length; i++) {
      const fx = chuteFxList[i];
      const hz = INDUSTRIAL_HOLD_ZS[fx.holdIdx];
      let hopperOverChute = false;
      if (isDumping) {
        // Check if any of the 7 hopper cars is currently aligned over this chute
        for (let hi = 1; hi <= NUM_HOPPERS; hi++) {
          const carZ = trainZ + freightCars[hi].offsetZ;
          if (Math.abs(carZ - hz) < 6.8) {
            hopperOverChute = true;
            break;
          }
        }
      }
      fx.group.visible = hopperOverChute;
      chuteBeaconMeshes[i].visible = !hopperOverChute || blinkOn;

      if (hopperOverChute) {
        const pulse = 0.86 + 0.18 * Math.sin(elapsed * 14.0 + i * 1.7);
        fx.streamMesh.scale.set(1, pulse, 0.92 + 0.1 * Math.cos(elapsed * 11.0 + i));
        fx.spoutMesh.scale.set(pulse, 1.0, pulse);
        for (let pi = 0; pi < fx.plumes.length; pi++) {
          const ph = (elapsed * 0.42 + pi * 0.25 + i * 0.13) % 1.0;
          const pm = fx.plumes[pi];
          pm.position.set(
            -2054.5 - ph * 3.2 + Math.sin(elapsed * 1.8 + pi) * 0.9,
            9.2 + ph * 6.8,
            hz + Math.cos(elapsed * 1.3 + pi * 2.1) * 2.4
          );
          const sc = 0.65 + Math.sin(ph * Math.PI) * 1.45;
          pm.scale.setScalar(sc);
        }
      }
    }
  };

  // Dynamic moonlight stencil shadow volume extruders for the moving elevated freight train!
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

  // Suppress unused import lint if INDUSTRIAL_MIN_BZ isn't referenced directly
  void INDUSTRIAL_MIN_BZ;

  return {
    group: rootGroup,
    shadowVolumeMesh,
    colliders,
    skyObstacles,
    lightAnchors,
    surfaceOccluders,
    shoreLights,
    isNearComplex: () => nearComplex,
    getGroundHeightAt,
    getLocationLabel,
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
