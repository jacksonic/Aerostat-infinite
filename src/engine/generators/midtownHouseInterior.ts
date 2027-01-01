import * as THREE from 'three';
import {
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelStairFlight,
  StaticOccluderRecord,
} from '../../types/world';
import {
  StaticShadowCaster,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import { MaterialLibrary } from '../materials';
import {
  bakeGroupToParts,
  localBoxToWorldAABB,
  localDirToWorld,
  localToWorldXZ,
  pushBakedBox,
} from './shared';
import {
  HouseholdPropMaterials,
  HouseholdPropPlacer,
  addAlarmClock,
  addBankersLamp,
  addBookStack,
  addBreadBoard,
  addCandelabrum,
  addCandlestick,
  addCathedralRadio,
  addCeramicVase,
  addCopperKettle,
  addDeskGlobe,
  addFloorLamp,
  addFramedArtwork,
  addFruitBowl,
  addKitchenCanisters,
  addMantelClock,
  addOpenBook,
  addPlaceSetting,
  addPottedPlant,
  addSculptedPillow,
  addTableLamp,
  addTeaService,
  addVanitySet,
  createHouseholdPropMaterials,
} from './householdProps';

export interface MidtownHouseInteriorMaterials {
  hardwood: THREE.MeshLambertMaterial;
  kitchenTileA: THREE.MeshLambertMaterial;
  kitchenTileB: THREE.MeshLambertMaterial;
  bathTile: THREE.MeshLambertMaterial;
  wainscot: THREE.MeshLambertMaterial;
  whiteWood: THREE.MeshLambertMaterial;
  plasterCream: THREE.MeshLambertMaterial;
  plasterSage: THREE.MeshLambertMaterial;
  plasterBlue: THREE.MeshLambertMaterial;
  plasterButter: THREE.MeshLambertMaterial;
  fabricBurgundy: THREE.MeshLambertMaterial;
  fabricForest: THREE.MeshLambertMaterial;
  fabricNavy: THREE.MeshLambertMaterial;
  fabricOchre: THREE.MeshLambertMaterial;
  quiltCoral: THREE.MeshLambertMaterial;
  linen: THREE.MeshLambertMaterial;
  enamelWhite: THREE.MeshLambertMaterial;
  castIron: THREE.MeshLambertMaterial;
  copper: THREE.MeshLambertMaterial;
  ceramicBlue: THREE.MeshLambertMaterial;
  bookRed: THREE.MeshLambertMaterial;
  bookBlue: THREE.MeshLambertMaterial;
  bookGold: THREE.MeshLambertMaterial;
  bookGreen: THREE.MeshLambertMaterial;
  lampShadeWarm: THREE.MeshLambertMaterial;
  lampShadeGreen: THREE.MeshLambertMaterial;
  pictureArtA: THREE.MeshLambertMaterial;
  pictureArtB: THREE.MeshLambertMaterial;
  hearthStone: THREE.MeshLambertMaterial;
  glass: THREE.MeshStandardMaterial;
  transomGlass: THREE.MeshStandardMaterial;
  dimBulb: THREE.MeshBasicMaterial;
  props: HouseholdPropMaterials;
}

export function createMidtownHouseInteriorMaterials(
  mats: MaterialLibrary,
  regMat: <T extends THREE.Material>(m: T) => T
): MidtownHouseInteriorMaterials {
  return {
    hardwood: regMat(
      new THREE.MeshLambertMaterial({
        color: 0x87603e,
        map: mats.countryTextures.churchWoodFloor.map,
      })
    ),
    kitchenTileA: regMat(new THREE.MeshLambertMaterial({ color: 0xd4ccb8 })),
    kitchenTileB: regMat(new THREE.MeshLambertMaterial({ color: 0x566e6c })),
    bathTile: regMat(new THREE.MeshLambertMaterial({ color: 0xc8d2d4 })),
    wainscot: regMat(new THREE.MeshLambertMaterial({ color: 0x573b26 })),
    whiteWood: regMat(new THREE.MeshLambertMaterial({ color: 0xdad4c6 })),
    plasterCream: regMat(
      new THREE.MeshLambertMaterial({
        color: 0xc8bca6,
        map: mats.countryTextures.churchPlaster.map,
      })
    ),
    plasterSage: regMat(
      new THREE.MeshLambertMaterial({
        color: 0x9aa696,
        map: mats.countryTextures.churchPlaster.map,
      })
    ),
    plasterBlue: regMat(
      new THREE.MeshLambertMaterial({
        color: 0x8e9da9,
        map: mats.countryTextures.churchPlaster.map,
      })
    ),
    plasterButter: regMat(
      new THREE.MeshLambertMaterial({
        color: 0xcab98c,
        map: mats.countryTextures.churchPlaster.map,
      })
    ),
    fabricBurgundy: regMat(new THREE.MeshLambertMaterial({ color: 0x6b282c })),
    fabricForest: regMat(new THREE.MeshLambertMaterial({ color: 0x2b4d3e })),
    fabricNavy: regMat(new THREE.MeshLambertMaterial({ color: 0x293b52 })),
    fabricOchre: regMat(new THREE.MeshLambertMaterial({ color: 0x9e7438 })),
    quiltCoral: regMat(new THREE.MeshLambertMaterial({ color: 0x9d534a })),
    linen: regMat(new THREE.MeshLambertMaterial({ color: 0xdcd5c5 })),
    enamelWhite: regMat(new THREE.MeshLambertMaterial({ color: 0xdfd9cc })),
    castIron: regMat(new THREE.MeshLambertMaterial({ color: 0x2b2c30 })),
    copper: regMat(new THREE.MeshLambertMaterial({ color: 0xa8643c })),
    ceramicBlue: regMat(new THREE.MeshLambertMaterial({ color: 0x466d85 })),
    bookRed: regMat(new THREE.MeshLambertMaterial({ color: 0x802e28 })),
    bookBlue: regMat(new THREE.MeshLambertMaterial({ color: 0x314c63 })),
    bookGold: regMat(new THREE.MeshLambertMaterial({ color: 0xb58a42 })),
    bookGreen: regMat(new THREE.MeshLambertMaterial({ color: 0x365b3f })),
    lampShadeWarm: regMat(new THREE.MeshLambertMaterial({ color: 0xcfa96c })),
    lampShadeGreen: regMat(new THREE.MeshLambertMaterial({ color: 0x28643f })),
    pictureArtA: regMat(new THREE.MeshLambertMaterial({ color: 0x546b5c })),
    pictureArtB: regMat(new THREE.MeshLambertMaterial({ color: 0x785642 })),
    hearthStone: regMat(new THREE.MeshLambertMaterial({ color: 0x9a8f82 })),
    glass: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xaec5cf,
        transparent: true,
        opacity: 0.16,
        roughness: 0.12,
        metalness: 0.15,
        depthWrite: false,
      })
    ),
    transomGlass: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6b974,
        emissive: 0x6e4314,
        emissiveIntensity: 0.35,
        transparent: true,
        opacity: 0.42,
        roughness: 0.25,
        depthWrite: false,
      })
    ),
    dimBulb: regMat(new THREE.MeshBasicMaterial({ color: 0xdca158 })),
    props: createHouseholdPropMaterials(regMat),
  };
}

export interface MidtownHouseLightSpec {
  /** Block-local (rotGroup space) coordinates */
  x: number;
  y: number;
  z: number;
  /** Block-local direction vector */
  dx: number;
  dy: number;
  dz: number;
  innerDeg: number;
  outerDeg: number;
  range: number;
  color: number;
  intensity: number;
  floorMinY: number;
  floorMaxY: number;
}

export interface MidtownHouseInteriorCtx {
  cx: number;
  cz: number;
  rotSteps: number;
  mats: MaterialLibrary;
  imats: MidtownHouseInteriorMaterials;
  extGroup: THREE.Group;
  tmpExtGeos: THREE.BufferGeometry[];
  intGroup: THREE.Group;
  tmpIntGeos: THREE.BufferGeometry[];
  colliders: CollisionBox[];
  staticCasters: StaticShadowCaster[];
  interiorCasters: StaticShadowCaster[];
  floors: HotelFloorSlab[];
  stairs: HotelStairFlight[];
  lightSpecs: MidtownHouseLightSpec[];
  pushStaticBoxCaster: (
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
    rotX?: number,
    rotY?: number,
    rotZ?: number
  ) => void;
  /** Optional list to queue per-house deferred interior geometry baking onto. */
  deferredInteriorSteps?: Array<() => void>;
  /** Target parent group for deferred baked house interior meshes. */
  deferredIntParent?: THREE.Group;
  /** Optional vertical world offset (e.g., country block elevation) applied to deferred colliders, floors, stairs, casters, and lights. */
  deferredYOffset?: number;
}

export interface MidtownHouseShellParams {
  /** House center in block-local (rotGroup) space */
  lx: number;
  lz: number;
  /** Cardinal yaw (0, Math.PI, ±Math.PI/2); front porch faces house-local +Z */
  yaw: number;
  baseY: number;
  width: number;
  depth: number;
  foundH: number;
  wallH: number;
  stories: 1 | 2;
  sidingMat: THREE.Material;
  whiteTrimMat: THREE.Material;
  shutterMat: THREE.Material;
  brickMat: THREE.Material;
  porchW: number;
  porchD: number;
  porchStartZ: number;
  houseHash: number;
  hasBackDoor?: boolean;
}

interface WallOpening {
  a0: number;
  a1: number;
  y0: number;
  y1: number;
  isDoor?: boolean;
}

export interface MidtownHouseShellResult {
  mirror: 1 | -1;
  chimX: number;
  chimZ: number;
  f1FloorY: number;
  f2FloorY: number;
  topCeilY: number;
}

/**
 * Builds pierced exterior clapboard walls, transparent multi-pane windows with cross-mullions,
 * wide open front & back doorways (zero player blockage), structural floor slabs with stairwell
 * cutout, front/back porch steps & floor registrations, and rich 1930s multi-room furnished
 * interiors (living room, dining room, kitchen, bedrooms, upstairs bathroom, staircase, and
 * personal effects).
 */
export function buildWalkableMidtownHouse(
  bctx: MidtownHouseInteriorCtx,
  p: MidtownHouseShellParams
): MidtownHouseShellResult {
  const {
    cx,
    cz,
    rotSteps,
    mats,
    imats,
    extGroup,
    tmpExtGeos,
    colliders,
    staticCasters,
    interiorCasters,
    floors,
    stairs,
    lightSpecs,
    pushStaticBoxCaster,
  } = bctx;
  let activeIntGroup = bctx.intGroup;
  let activeTmpIntGeos = bctx.tmpIntGeos;

  const {
    lx,
    lz,
    yaw,
    baseY,
    width,
    depth,
    foundH,
    wallH,
    stories,
    sidingMat,
    whiteTrimMat,
    shutterMat,
    brickMat,
    porchW,
    porchD,
    porchStartZ,
    houseHash,
    hasBackDoor = true,
  } = p;

  // Cardinal yaw projection (exact integers for 0, ±π/2, π)
  const cosY = Math.round(Math.cos(yaw));
  const sinY = Math.round(Math.sin(yaw));
  const toBlkX = (hx: number, hz: number) => lx + hx * cosY + hz * sinY;
  const toBlkZ = (hx: number, hz: number) => lz - hx * sinY + hz * cosY;
  const isTurned = Math.abs(sinY) === 1;

  // Left/right interior mirror varies floor plan across neighboring houses
  const mirror: 1 | -1 = houseHash % 2 === 0 ? 1 : -1;
  const uToHx = (u: number) => mirror * u;

  // Wall & floor elevation constants (zero coplanar overlaps, generous >= 2.38m headroom!)
  const extWallT = 0.16;
  const intWallT = 0.06;
  const wallTotalT = 0.23; // exterior [half..half-0.16], 1cm gap, interior [half-0.17..half-0.23]
  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const halfIW = halfW - wallTotalT;
  const halfID = halfD - wallTotalT;

  const f1SlabTopRel = foundH;
  const f1FloorRel = foundH + 0.02;
  const f1FloorY = baseY + f1FloorRel;

  // Adapt floor-2 split cleanly to both 5.6m small_house and 5.2m coastal cottages
  const f1CeilRel = stories === 2 ? (wallH >= 5.4 ? foundH + 2.66 : foundH + 2.52) : foundH + wallH - 0.05;
  const f2SlabTopRel = f1CeilRel + 0.16;
  const f2FloorRel = f2SlabTopRel + 0.02;
  const f2FloorY = baseY + f2FloorRel;
  const f2CeilRel = foundH + wallH - 0.05;
  const topCeilRel = stories === 2 ? f2CeilRel : f1CeilRel;
  const f1CeilY = baseY + f1CeilRel;
  const f2CeilY = baseY + f2CeilRel;
  const topCeilY = baseY + topCeilRel;

  // Palette selection per house
  const livingWallMat =
    houseHash % 4 === 0
      ? imats.plasterCream
      : houseHash % 4 === 1
        ? imats.plasterSage
        : houseHash % 4 === 2
          ? imats.plasterButter
          : imats.plasterBlue;
  const upperWallMat =
    houseHash % 3 === 0
      ? imats.plasterBlue
      : houseHash % 3 === 1
        ? imats.plasterCream
        : imats.plasterSage;
  const primaryFabric =
    houseHash % 4 === 0
      ? imats.fabricBurgundy
      : houseHash % 4 === 1
        ? imats.fabricForest
        : houseHash % 4 === 2
          ? imats.fabricNavy
          : imats.fabricOchre;
  const accentFabric =
    houseHash % 4 === 0
      ? imats.fabricForest
      : houseHash % 4 === 1
        ? imats.fabricOchre
        : houseHash % 4 === 2
          ? imats.fabricBurgundy
          : imats.fabricNavy;
  const woodDarkMat = houseHash % 2 === 0 ? mats.mahoganyWood : imats.wainscot;

  const _qRot = new THREE.Quaternion();
  const _eTmp = new THREE.Euler(0, 0, 0, 'YXZ');
  const _eXyz = new THREE.Euler(0, 0, 0, 'XYZ');
  const rotAngleBlk = rotSteps * (Math.PI / 2);

  // Helper: place an axis-aligned box in house-local space into extGroup or intGroup
  const pushHouseBox = (
    target: 'ext' | 'int',
    bw: number,
    bh: number,
    bd: number,
    hx: number,
    hyRel: number,
    hz: number,
    mat: THREE.Material,
    refU = 4,
    rotX = 0,
    rotYLocal = 0,
    rotZ = 0,
    castTo: 'none' | 'static' | 'interior' = 'none'
  ) => {
    if (bw < 0.005 || bh < 0.005 || bd < 0.005) return;
    const blkX = toBlkX(hx, hz);
    const blkZ = toBlkZ(hx, hz);
    const blkY = baseY + hyRel;
    pushBakedBox(
      target === 'ext' ? extGroup : activeIntGroup,
      bw,
      bh,
      bd,
      blkX,
      blkY,
      blkZ,
      mat,
      refU,
      rotX,
      yaw + rotYLocal,
      rotZ,
      'YXZ'
    );
    if (castTo === 'static' || castTo === 'interior') {
      let cRx = rotX;
      let cRy = yaw + rotYLocal;
      let cRz = rotZ;
      if (rotX !== 0 || rotZ !== 0) {
        _eTmp.set(rotX, rotAngleBlk + yaw + rotYLocal, rotZ, 'YXZ');
        _qRot.setFromEuler(_eTmp);
        _eXyz.setFromQuaternion(_qRot, 'XYZ');
        cRx = _eXyz.x;
        cRy = _eXyz.y - rotAngleBlk;
        cRz = _eXyz.z;
      }
      pushStaticBoxCaster(
        castTo === 'static' ? staticCasters : interiorCasters,
        cx,
        cz,
        rotSteps,
        blkX,
        blkY,
        blkZ,
        bw,
        bh,
        bd,
        cRx,
        cRy,
        cRz
      );
    }
  };

  // Helper: place a box using (u0..u1, y0..y1 relative to baseY, v0..v1) in interior space
  const pushUVBox = (
    u0: number,
    u1: number,
    y0Rel: number,
    y1Rel: number,
    v0: number,
    v1: number,
    mat: THREE.Material,
    refU = 4,
    castShadow = false
  ) => {
    const hx0 = uToHx(u0);
    const hx1 = uToHx(u1);
    const bw = Math.abs(hx1 - hx0);
    const bh = Math.abs(y1Rel - y0Rel);
    const bd = Math.abs(v1 - v0);
    if (bw < 0.005 || bh < 0.005 || bd < 0.005) return;
    pushHouseBox(
      'int',
      bw,
      bh,
      bd,
      (hx0 + hx1) * 0.5,
      (y0Rel + y1Rel) * 0.5,
      (v0 + v1) * 0.5,
      mat,
      refU,
      0,
      0,
      0,
      castShadow ? 'interior' : 'none'
    );
  };

  // Sculpted 3D knick-knack placer in (u, yRel, v) interior space (handles mirror = ±1 & house yaw cleanly!)
  const pm = imats.props;
  const propPlacer: HouseholdPropPlacer = {
    addMesh: (geo, u, yRel, v, mat, rotX = 0, rotY = 0, rotZ = 0) => {
      activeTmpIntGeos.push(geo);
      const hx = uToHx(u);
      const blkX = toBlkX(hx, v);
      const blkZ = toBlkZ(hx, v);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(blkX, baseY + yRel, blkZ);
      m.rotation.order = 'YXZ';
      const mappedRotY = mirror === -1 ? Math.atan2(-Math.sin(rotY), Math.cos(rotY)) : rotY;
      const mappedRotZ = mirror === -1 ? -rotZ : rotZ;
      m.rotation.set(rotX, yaw + mappedRotY, mappedRotZ);
      activeIntGroup.add(m);
    },
  };
  const livingRugMat = houseHash % 2 === 0 ? pm.rugPersianCrimson : pm.rugPersianEmerald;
  const diningRugMat = houseHash % 2 === 0 ? pm.rugPersianEmerald : pm.rugPersianCrimson;
  const throwPillowA =
    houseHash % 3 === 0
      ? pm.pillowDamaskBurgundy
      : houseHash % 3 === 1
        ? pm.pillowDamaskForest
        : pm.pillowTartanOchre;
  const throwPillowB =
    houseHash % 3 === 0
      ? pm.pillowTartanOchre
      : houseHash % 3 === 1
        ? pm.pillowDamaskBurgundy
        : pm.pillowDamaskForest;

  // Helper: push world AABB collider from house-local (hx0..hx1, hz0..hz1, yMinRel..yMaxRel)
  const pushHouseCollider = (
    hx0: number,
    hx1: number,
    hz0: number,
    hz1: number,
    minYRel: number,
    maxYRel: number
  ) => {
    const cxH = (hx0 + hx1) * 0.5;
    const czH = (hz0 + hz1) * 0.5;
    const hwH = Math.abs(hx1 - hx0) * 0.5;
    const hdH = Math.abs(hz1 - hz0) * 0.5;
    if (hwH < 0.005 || hdH < 0.005 || maxYRel <= minYRel) return;
    const blkX = toBlkX(cxH, czH);
    const blkZ = toBlkZ(cxH, czH);
    colliders.push(
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        blkX,
        blkZ,
        isTurned ? hdH : hwH,
        isTurned ? hwH : hdH,
        baseY + maxYRel,
        baseY + minYRel
      )
    );
  };

  const pushUVCollider = (
    u0: number,
    u1: number,
    v0: number,
    v1: number,
    minYRel: number,
    maxYRel: number
  ) => {
    pushHouseCollider(uToHx(u0), uToHx(u1), v0, v1, minYRel, maxYRel);
  };

  // Helper: push walkable floor slab in block-local coordinates
  const pushHouseFloor = (hx0: number, hx1: number, hz0: number, hz1: number, yRel: number) => {
    const bx0 = toBlkX(hx0, hz0);
    const bz0 = toBlkZ(hx0, hz0);
    const bx1 = toBlkX(hx1, hz1);
    const bz1 = toBlkZ(hx1, hz1);
    floors.push({
      minX: Math.min(bx0, bx1),
      maxX: Math.max(bx0, bx1),
      minZ: Math.min(bz0, bz1),
      maxZ: Math.max(bz0, bz1),
      y: baseY + yRel,
    });
  };

  const pushUVFloor = (u0: number, u1: number, v0: number, v1: number, yRel: number) => {
    pushHouseFloor(uToHx(u0), uToHx(u1), v0, v1, yRel);
  };

  // Helper: push walkable stair flight running along house-local Z from hzLow to hzHigh
  const pushHouseStairZ = (
    hx0: number,
    hx1: number,
    hzLow: number,
    hzHigh: number,
    yLowRel: number,
    yHighRel: number
  ) => {
    const bx0 = toBlkX(hx0, hzLow);
    const bz0 = toBlkZ(hx0, hzLow);
    const bx1 = toBlkX(hx1, hzHigh);
    const bz1 = toBlkZ(hx1, hzHigh);
    const minX = Math.min(bx0, bx1);
    const maxX = Math.max(bx0, bx1);
    const minZ = Math.min(bz0, bz1);
    const maxZ = Math.max(bz0, bz1);
    if (!isTurned) {
      const zLowBlk = toBlkZ((hx0 + hx1) * 0.5, hzLow);
      const zHighBlk = toBlkZ((hx0 + hx1) * 0.5, hzHigh);
      stairs.push({
        minX,
        maxX,
        minZ,
        maxZ,
        axis: 'z',
        dir: zHighBlk > zLowBlk ? 1 : -1,
        yLow: baseY + yLowRel,
        yHigh: baseY + yHighRel,
      });
    } else {
      const xLowBlk = toBlkX((hx0 + hx1) * 0.5, hzLow);
      const xHighBlk = toBlkX((hx0 + hx1) * 0.5, hzHigh);
      stairs.push({
        minX,
        maxX,
        minZ,
        maxZ,
        axis: 'x',
        dir: xHighBlk > xLowBlk ? 1 : -1,
        yLow: baseY + yLowRel,
        yHigh: baseY + yHighRel,
      });
    }
  };

  // =========================================================================
  // 1. WINDOW & DOOR OPENING LAYOUT ON ALL 4 EXTERIOR WALLS
  // =========================================================================
  const frontWinX = Math.max(2.15, width * 0.32);
  const rearWinX = Math.max(1.92, frontWinX * 0.88);
  const f1WinY0 = f1FloorRel + 0.86;
  const f1WinY1 = Math.min(f1CeilRel - 0.18, f1FloorRel + 2.12);
  const f1KitchenWinY0 = f1FloorRel + 0.96; // Clears 0.88m kitchen countertop!
  const f2WinY0 = f2FloorRel + 0.78;
  const f2WinY1 = Math.min(f2CeilRel - 0.16, f2FloorRel + 1.98);

  const frontDoorHalfW = 0.78; // 1.56m clear width (player diameter = 1.10m -> zero snags!)
  const frontDoorTopRel = Math.min(f1CeilRel - 0.12, f1FloorRel + 2.28);
  const backDoorHalfW = 0.76; // 1.52m clear width
  const backDoorTopRel = Math.min(f1CeilRel - 0.12, f1FloorRel + 2.26);

  const frontOpenings: WallOpening[] = [
    { a0: -frontDoorHalfW, a1: frontDoorHalfW, y0: f1SlabTopRel, y1: frontDoorTopRel, isDoor: true },
    { a0: -frontWinX - 0.55, a1: -frontWinX + 0.55, y0: f1WinY0, y1: f1WinY1 },
    { a0: frontWinX - 0.55, a1: frontWinX + 0.55, y0: f1WinY0, y1: f1WinY1 },
  ];
  const rearOpenings: WallOpening[] = [
    ...(hasBackDoor
      ? [{ a0: -backDoorHalfW, a1: backDoorHalfW, y0: f1SlabTopRel, y1: backDoorTopRel, isDoor: true }]
      : []),
    { a0: -rearWinX - 0.52, a1: -rearWinX + 0.52, y0: f1KitchenWinY0, y1: f1WinY1 },
    { a0: rearWinX - 0.52, a1: rearWinX + 0.52, y0: f1KitchenWinY0, y1: f1WinY1 },
  ];

  // Side windows strictly clear of living-room fireplace (v = +1.45 on -u wall) & F2 partitions (v = +0.20)
  const negUOpenings: WallOpening[] = [
    { a0: -2.18, a1: -1.14, y0: f1WinY0, y1: f1WinY1 },
  ];
  const posUOpenings: WallOpening[] = [
    stories === 2
      ? { a0: -0.35, a1: 0.65, y0: f1WinY0 + 0.25, y1: Math.min(f1CeilRel + 0.35, f1WinY1 + 0.25) }
      : { a0: 0.92, a1: 1.96, y0: f1WinY0, y1: f1WinY1 },
  ];

  if (stories === 2) {
    frontOpenings.push(
      { a0: -frontWinX - 0.53, a1: -frontWinX + 0.53, y0: f2WinY0, y1: f2WinY1 },
      { a0: -0.53, a1: 0.53, y0: f2WinY0, y1: f2WinY1 },
      { a0: frontWinX - 0.53, a1: frontWinX + 0.53, y0: f2WinY0, y1: f2WinY1 }
    );
    rearOpenings.push(
      { a0: -rearWinX - 0.50, a1: -rearWinX + 0.50, y0: f2WinY0, y1: f2WinY1 },
      { a0: rearWinX - 0.50, a1: rearWinX + 0.50, y0: f2WinY0, y1: f2WinY1 }
    );
    negUOpenings.push(
      { a0: 1.32, a1: 2.34, y0: f2WinY0, y1: f2WinY1 },
      { a0: -2.20, a1: -1.18, y0: f2WinY0, y1: f2WinY1 }
    );
    posUOpenings.push(
      { a0: -2.35, a1: -1.35, y0: f2WinY0, y1: f2WinY1 },
      { a0: 1.95, a1: Math.min(2.85, halfID - 0.24), y0: f2WinY0 + 0.14, y1: f2WinY1 }
    );
  }

  // Helper: emit pierced wall along X (front/rear) for a single vertical band [bandY0, bandY1]
  const emitPiercedWallX = (
    target: 'ext' | 'int',
    zMid: number,
    thickness: number,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    allOpenings: WallOpening[],
    mat: THREE.Material,
    refU: number,
    addColliders: boolean,
    castTo: 'none' | 'static' | 'interior'
  ) => {
    const sorted = allOpenings
      .map((o) => ({
        a0: Math.max(x0, Math.min(o.a0, o.a1)),
        a1: Math.min(x1, Math.max(o.a0, o.a1)),
        y0: Math.max(y0, o.y0),
        y1: Math.min(y1, o.y1),
        isDoor: o.isDoor,
      }))
      .filter((o) => o.a1 - o.a0 > 0.02 && o.y1 - o.y0 > 0.02)
      .sort((a, b) => a.a0 - b.a0);

    const emitSeg = (sx0: number, sx1: number, sy0: number, sy1: number, colMode: 'full' | 'header' | 'none') => {
      const bw = sx1 - sx0;
      const bh = sy1 - sy0;
      if (bw < 0.015 || bh < 0.015) return;
      pushHouseBox(target, bw, bh, thickness, (sx0 + sx1) * 0.5, (sy0 + sy1) * 0.5, zMid, mat, refU, 0, 0, 0, castTo);
      if (colMode === 'full') {
        pushHouseCollider(sx0, sx1, zMid - thickness * 0.5 - 0.02, zMid + thickness * 0.5 + 0.02, sy0 - 0.12, sy1);
      } else if (colMode === 'header') {
        pushHouseCollider(sx0, sx1, zMid - thickness * 0.5 - 0.02, zMid + thickness * 0.5 + 0.02, sy0, sy1);
      }
    };

    let cursor = x0;
    for (let i = 0; i < sorted.length; i++) {
      const op = sorted[i];
      if (op.a0 > cursor + 0.015) {
        emitSeg(cursor, op.a0, y0, y1, addColliders ? 'full' : 'none');
      }
      // Below opening & above opening
      emitSeg(op.a0, op.a1, y0, op.y0, 'none');
      emitSeg(op.a0, op.a1, op.y1, y1, addColliders && op.isDoor ? 'header' : 'none');
      // Window blocks walking through, doorway stays 100% unobstructed!
      if (addColliders && !op.isDoor) {
        pushHouseCollider(
          op.a0,
          op.a1,
          zMid - thickness * 0.5 - 0.02,
          zMid + thickness * 0.5 + 0.02,
          y0 - 0.12,
          y1
        );
      }
      cursor = Math.max(cursor, op.a1);
    }
    if (x1 > cursor + 0.015) {
      emitSeg(cursor, x1, y0, y1, addColliders ? 'full' : 'none');
    }
  };

  // Helper: emit pierced wall along Z (left/right) for a single vertical band [bandY0, bandY1]
  const emitPiercedWallZ = (
    target: 'ext' | 'int',
    xMid: number,
    thickness: number,
    z0: number,
    z1: number,
    y0: number,
    y1: number,
    allOpenings: WallOpening[],
    mat: THREE.Material,
    refU: number,
    addColliders: boolean,
    castTo: 'none' | 'static' | 'interior'
  ) => {
    const sorted = allOpenings
      .map((o) => ({
        a0: Math.max(z0, Math.min(o.a0, o.a1)),
        a1: Math.min(z1, Math.max(o.a0, o.a1)),
        y0: Math.max(y0, o.y0),
        y1: Math.min(y1, o.y1),
        isDoor: o.isDoor,
      }))
      .filter((o) => o.a1 - o.a0 > 0.02 && o.y1 - o.y0 > 0.02)
      .sort((a, b) => a.a0 - b.a0);

    const emitSeg = (sz0: number, sz1: number, sy0: number, sy1: number, collide: boolean) => {
      const bd = sz1 - sz0;
      const bh = sy1 - sy0;
      if (bd < 0.015 || bh < 0.015) return;
      pushHouseBox(target, thickness, bh, bd, xMid, (sy0 + sy1) * 0.5, (sz0 + sz1) * 0.5, mat, refU, 0, 0, 0, castTo);
      if (collide) {
        pushHouseCollider(xMid - thickness * 0.5 - 0.02, xMid + thickness * 0.5 + 0.02, sz0, sz1, sy0 - 0.12, sy1);
      }
    };

    let cursor = z0;
    for (let i = 0; i < sorted.length; i++) {
      const op = sorted[i];
      if (op.a0 > cursor + 0.015) {
        emitSeg(cursor, op.a0, y0, y1, addColliders);
      }
      emitSeg(op.a0, op.a1, y0, op.y0, false);
      emitSeg(op.a0, op.a1, op.y1, y1, false);
      if (addColliders && !op.isDoor) {
        pushHouseCollider(
          xMid - thickness * 0.5 - 0.02,
          xMid + thickness * 0.5 + 0.02,
          op.a0,
          op.a1,
          y0 - 0.12,
          y1
        );
      }
      cursor = Math.max(cursor, op.a1);
    }
    if (z1 > cursor + 0.015) {
      emitSeg(cursor, z1, y0, y1, addColliders);
    }
  };

  // Emit exterior clapboard walls per floor band so vertically aligned F1/F2 windows stay crisp!
  const wallTopRel = foundH + wallH;
  const f1BandTop = stories === 2 ? f2SlabTopRel : wallTopRel;
  const wallBands: Array<{ y0: number; y1: number; intMat: THREE.Material }> =
    stories === 2
      ? [
          { y0: foundH, y1: f1BandTop, intMat: livingWallMat },
          { y0: f1BandTop, y1: wallTopRel, intMat: upperWallMat },
        ]
      : [{ y0: foundH, y1: wallTopRel, intMat: livingWallMat }];

  const leftWallOpenings = mirror === 1 ? negUOpenings : posUOpenings;
  const rightWallOpenings = mirror === 1 ? posUOpenings : negUOpenings;

  for (let bi = 0; bi < wallBands.length; bi++) {
    const b = wallBands[bi];
    // Exterior clapboard shell (strictly [half - extWallT .. half])
    emitPiercedWallX('ext', halfD - extWallT * 0.5, extWallT, -halfW, halfW, b.y0, b.y1, frontOpenings, sidingMat, 4, true, 'static');
    emitPiercedWallX('ext', -halfD + extWallT * 0.5, extWallT, -halfW, halfW, b.y0, b.y1, rearOpenings, sidingMat, 4, true, 'static');
    emitPiercedWallZ('ext', -halfW + extWallT * 0.5, extWallT, -halfD + extWallT, halfD - extWallT, b.y0, b.y1, leftWallOpenings, sidingMat, 4, true, 'static');
    emitPiercedWallZ('ext', halfW - extWallT * 0.5, extWallT, -halfD + extWallT, halfD - extWallT, b.y0, b.y1, rightWallOpenings, sidingMat, 4, true, 'static');

    // Interior plaster liner (strictly inside [half - wallTotalT .. half - extWallT - 0.01])
    const intY0 = bi === 0 ? f1FloorRel : f2FloorRel;
    const intY1 = bi === 0 ? f1CeilRel : f2CeilRel;
    const intZFront = halfID + intWallT * 0.5;
    const intZRear = -halfID - intWallT * 0.5;
    const intXLeft = -halfIW - intWallT * 0.5;
    const intXRight = halfIW + intWallT * 0.5;
    emitPiercedWallX('int', intZFront, intWallT, -halfIW, halfIW, intY0, intY1, frontOpenings, b.intMat, 5, false, 'none');
    emitPiercedWallX('int', intZRear, intWallT, -halfIW, halfIW, intY0, intY1, rearOpenings, b.intMat, 5, false, 'none');
    emitPiercedWallZ('int', intXLeft, intWallT, -halfID, halfID, intY0, intY1, leftWallOpenings, b.intMat, 5, false, 'none');
    emitPiercedWallZ('int', intXRight, intWallT, -halfID, halfID, intY0, intY1, rightWallOpenings, b.intMat, 5, false, 'none');
  }

  // Perimeter water-table limestone ledge & mid-story belt trim (strictly outside walls -> zero interior overlap!)
  const trimStrip = (bw: number, bh: number, bd: number, hx: number, hyRel: number, hz: number, mat: THREE.Material) => {
    pushHouseBox('ext', bw, bh, bd, hx, hyRel, hz, mat, 6, 0, 0, 0, 'none');
  };
  // Water-table ledge outside foundation (proud of foundation corners, clear of front/back doors & porch/stoop!)
  const wtYMid = foundH + 0.049; // y in [foundH + 0.004, foundH + 0.094] -> cleanly above foundation top!
  const wtH = 0.09;
  const wtD = 0.125; // outer face at halfD + 0.130 -> strictly inside porchStartZ (halfD + 0.14)!
  const wtZ = halfD + 0.0675;
  const wtOuterX = halfW + 0.145; // strictly proud of stone foundation (halfW + 0.12) -> zero side coplanar!
  const fDoorClear = frontDoorHalfW + 0.11;
  if (wtOuterX - fDoorClear > 0.05) {
    const segW = wtOuterX - fDoorClear;
    trimStrip(segW, wtH, wtD, -(fDoorClear + segW * 0.5), wtYMid, wtZ, mats.limestone);
    trimStrip(segW, wtH, wtD, fDoorClear + segW * 0.5, wtYMid, wtZ, mats.limestone);
  }
  if (hasBackDoor) {
    const bDoorClear = backDoorHalfW + 0.11;
    if (wtOuterX - bDoorClear > 0.05) {
      const segW = wtOuterX - bDoorClear;
      trimStrip(segW, wtH, wtD, -(bDoorClear + segW * 0.5), wtYMid, -wtZ, mats.limestone);
      trimStrip(segW, wtH, wtD, bDoorClear + segW * 0.5, wtYMid, -wtZ, mats.limestone);
    }
  } else {
    trimStrip(wtOuterX * 2, wtH, wtD, 0, wtYMid, -wtZ, mats.limestone);
  }
  trimStrip(0.14, wtH, depth + 0.01, -halfW - 0.075, wtYMid, 0, mats.limestone);
  trimStrip(0.14, wtH, depth + 0.01, halfW + 0.075, wtYMid, 0, mats.limestone);

  if (stories === 2) {
    const beltY = f2SlabTopRel - 0.06;
    trimStrip(width + 0.24, 0.14, 0.11, 0, beltY, halfD + 0.06, whiteTrimMat);
    trimStrip(width + 0.24, 0.14, 0.11, 0, beltY, -halfD - 0.06, whiteTrimMat);
    trimStrip(0.11, 0.14, depth, -halfW - 0.06, beltY, 0, whiteTrimMat);
    trimStrip(0.11, 0.14, depth, halfW + 0.06, beltY, 0, whiteTrimMat);
  }

  // =========================================================================
  // 2. PIERCED MULTI-PANE WINDOWS WITH MULLIONS, SHUTTERS & DRAPES
  // =========================================================================
  const addPiercedWindowX = (op: WallOpening, zFace: number, normSign: -1 | 1) => {
    const w = op.a1 - op.a0;
    const h = op.y1 - op.y0;
    const mx = (op.a0 + op.a1) * 0.5;
    const my = (op.y0 + op.y1) * 0.5;
    const zMid = zFace - normSign * (wallTotalT * 0.5);
    const zOut = zFace + normSign * 0.035;

    // Exterior casing jambs, head, limestone sill & flanking shutters (non-overlapping vertical/horizontal joints!)
    pushHouseBox('ext', 0.08, h, 0.06, op.a0 - 0.04, my, zOut, whiteTrimMat, 3);
    pushHouseBox('ext', 0.08, h, 0.06, op.a1 + 0.04, my, zOut, whiteTrimMat, 3);
    pushHouseBox('ext', w + 0.22, 0.09, 0.07, mx, op.y1 + 0.045, zOut, whiteTrimMat, 3);
    pushHouseBox('ext', w + 0.28, 0.11, 0.16, mx, op.y0 - 0.055, zFace + normSign * 0.08, mats.limestone, 3);
    pushHouseBox('ext', 0.34, h, 0.055, op.a0 - 0.25, my, zFace + normSign * 0.032, shutterMat, 3);
    pushHouseBox('ext', 0.34, h, 0.055, op.a1 + 0.25, my, zFace + normSign * 0.032, shutterMat, 3);

    // Full-depth sash jamb liner (horizontal rails trimmed strictly between jambs -> zero corner coplanars!)
    pushHouseBox('ext', 0.05, h, wallTotalT + 0.02, op.a0 + 0.025, my, zMid, whiteTrimMat, 2);
    pushHouseBox('ext', 0.05, h, wallTotalT + 0.02, op.a1 - 0.025, my, zMid, whiteTrimMat, 2);
    pushHouseBox('ext', w - 0.10, 0.05, wallTotalT + 0.02, mx, op.y0 + 0.025, zMid, whiteTrimMat, 2);
    pushHouseBox('ext', w - 0.10, 0.05, wallTotalT + 0.02, mx, op.y1 - 0.025, zMid, whiteTrimMat, 2);
    pushHouseBox('ext', 0.045, h - 0.10, 0.06, mx, my, zMid, whiteTrimMat, 2, 0, 0, 0, 'static');
    pushHouseBox('ext', w - 0.10, 0.05, 0.045, mx, my + 0.04, zMid, whiteTrimMat, 2, 0, 0, 0, 'static');
    pushHouseBox('ext', w - 0.11, h - 0.11, 0.016, mx, my, zMid, imats.glass, 2);

    // Interior curtain rod & tucked linen side curtains
    const zIn = zFace - normSign * (wallTotalT + 0.04);
    pushHouseBox('int', w + 0.34, 0.035, 0.035, mx, op.y1 + 0.08, zIn, mats.agedBrass, 2);
    pushHouseBox('int', 0.20, h + 0.12, 0.045, op.a0 - 0.04, my, zIn, imats.linen, 3);
    pushHouseBox('int', 0.20, h + 0.12, 0.045, op.a1 + 0.04, my, zIn, imats.linen, 3);
  };

  const addPiercedWindowZ = (op: WallOpening, xFace: number, normSign: -1 | 1) => {
    const w = op.a1 - op.a0;
    const h = op.y1 - op.y0;
    const mz = (op.a0 + op.a1) * 0.5;
    const my = (op.y0 + op.y1) * 0.5;
    const xMid = xFace - normSign * (wallTotalT * 0.5);
    const xOut = xFace + normSign * 0.035;

    pushHouseBox('ext', 0.06, h, 0.08, xOut, my, op.a0 - 0.04, whiteTrimMat, 3);
    pushHouseBox('ext', 0.06, h, 0.08, xOut, my, op.a1 + 0.04, whiteTrimMat, 3);
    pushHouseBox('ext', 0.07, 0.09, w + 0.22, xOut, op.y1 + 0.045, mz, whiteTrimMat, 3);
    pushHouseBox('ext', 0.16, 0.11, w + 0.28, xFace + normSign * 0.08, op.y0 - 0.055, mz, mats.limestone, 3);
    pushHouseBox('ext', 0.055, h, 0.34, xFace + normSign * 0.032, my, op.a0 - 0.25, shutterMat, 3);
    pushHouseBox('ext', 0.055, h, 0.34, xFace + normSign * 0.032, my, op.a1 + 0.25, shutterMat, 3);

    pushHouseBox('ext', wallTotalT + 0.02, h, 0.05, xMid, my, op.a0 + 0.025, whiteTrimMat, 2);
    pushHouseBox('ext', wallTotalT + 0.02, h, 0.05, xMid, my, op.a1 - 0.025, whiteTrimMat, 2);
    pushHouseBox('ext', wallTotalT + 0.02, 0.05, w - 0.10, xMid, op.y0 + 0.025, mz, whiteTrimMat, 2);
    pushHouseBox('ext', wallTotalT + 0.02, 0.05, w - 0.10, xMid, op.y1 - 0.025, mz, whiteTrimMat, 2);
    pushHouseBox('ext', 0.06, h - 0.10, 0.045, xMid, my, mz, whiteTrimMat, 2, 0, 0, 0, 'static');
    pushHouseBox('ext', 0.045, 0.05, w - 0.10, xMid, my + 0.04, mz, whiteTrimMat, 2, 0, 0, 0, 'static');
    pushHouseBox('ext', 0.016, h - 0.11, w - 0.11, xMid, my, mz, imats.glass, 2);

    const xIn = xFace - normSign * (wallTotalT + 0.032);
    pushHouseBox('int', 0.035, 0.035, w + 0.34, xIn, op.y1 + 0.08, mz, mats.agedBrass, 2);
    pushHouseBox('int', 0.040, h + 0.04, 0.18, xIn, my + 0.02, op.a0 - 0.04, imats.linen, 3);
    pushHouseBox('int', 0.040, h + 0.04, 0.18, xIn, my + 0.02, op.a1 + 0.04, imats.linen, 3);
  };

  for (const op of frontOpenings) if (!op.isDoor) addPiercedWindowX(op, halfD, 1);
  for (const op of rearOpenings) if (!op.isDoor) addPiercedWindowX(op, -halfD, -1);
  for (const op of leftWallOpenings) if (!op.isDoor) addPiercedWindowZ(op, -halfW, -1);
  for (const op of rightWallOpenings) if (!op.isDoor) addPiercedWindowZ(op, halfW, 1);

  // =========================================================================
  // 3. FRONT & BACK DOOR CASINGS, THRESHOLDS, SWUNG-OPEN DOORS & PORCH / STOOP
  // =========================================================================
  // Full-depth beveled limestone front doorway threshold bridging cleanly from interior floor (halfID) to porchStartZ!
  // Strictly between door jambs (width = frontDoorHalfW*2 - 0.01) & +2mm above foundation / +5mm above floor -> ZERO coplanars!
  const threshBotRel = f1SlabTopRel + 0.002;
  const threshTopRel = f1FloorRel + 0.005;
  const threshH = threshTopRel - threshBotRel;
  const threshYMid = (threshBotRel + threshTopRel) * 0.5;
  const frontThreshD = Math.max(0.10, porchStartZ - halfID - 0.004);
  pushHouseBox(
    'ext',
    frontDoorHalfW * 2 - 0.01,
    threshH,
    frontThreshD,
    0,
    threshYMid,
    (halfID + porchStartZ) * 0.5,
    mats.limestone,
    3
  );

  // Front door jamb liners (strictly inside opening, resting cleanly on threshold -> ZERO floor/wall/casing coplanars!)
  const fDoorY0 = threshTopRel + 0.001;
  const fDoorClearH = frontDoorTopRel - fDoorY0;
  const fDoorMidY = fDoorY0 + fDoorClearH * 0.5;
  const fWallMidZ = halfD - wallTotalT * 0.5;
  // Inner full-depth jamb liners inside opening [-frontDoorHalfW, +frontDoorHalfW]
  pushHouseBox('ext', 0.04, fDoorClearH, wallTotalT + 0.01, -frontDoorHalfW + 0.02, fDoorMidY, fWallMidZ, whiteTrimMat, 3);
  pushHouseBox('ext', 0.04, fDoorClearH, wallTotalT + 0.01, frontDoorHalfW - 0.02, fDoorMidY, fWallMidZ, whiteTrimMat, 3);
  // Exterior & interior decorative casing trim proud of wall faces (never penetrating siding/plaster!)
  pushHouseBox('ext', 0.09, fDoorClearH, 0.036, -frontDoorHalfW - 0.045, fDoorMidY, halfD + 0.020, whiteTrimMat, 3);
  pushHouseBox('ext', 0.09, fDoorClearH, 0.036, frontDoorHalfW + 0.045, fDoorMidY, halfD + 0.020, whiteTrimMat, 3);
  pushHouseBox('int', 0.08, fDoorClearH, 0.032, -frontDoorHalfW - 0.04, fDoorMidY, halfID - 0.018, whiteTrimMat, 3);
  pushHouseBox('int', 0.08, fDoorClearH, 0.032, frontDoorHalfW + 0.04, fDoorMidY, halfID - 0.018, whiteTrimMat, 3);
  // Top header casing resting cleanly atop jambs
  pushHouseBox('ext', frontDoorHalfW * 2 + 0.22, 0.09, wallTotalT + 0.075, 0, frontDoorTopRel + 0.046, fWallMidZ, whiteTrimMat, 3);
  // Warm backlit decorative transom bar above front door header (cleanly clear of 2nd-story belt course!)
  const fTransomY0 = frontDoorTopRel + 0.095;
  const fTransomMaxY1 = stories === 2 ? f2SlabTopRel - 0.14 : f1CeilRel - 0.02;
  const fTransomH = Math.min(0.20, fTransomMaxY1 - fTransomY0);
  if (fTransomH >= 0.06) {
    pushHouseBox('ext', 1.24, fTransomH, 0.05, 0, fTransomY0 + fTransomH * 0.5, halfD + 0.03, imats.transomGlass, 2);
  }
  // Brass porch lantern beside front door (clear of doorway!)
  pushHouseBox('ext', 0.16, 0.26, 0.16, frontDoorHalfW + 0.26, f1SlabTopRel + 1.92, halfD + 0.14, mats.windowWarmLit, 2);

  // Swung-open mahogany front door leaf tucked cleanly inside +u jamb (+18mm floor undercut -> ZERO floor/doormat/jamb coplanar!)
  const fLeafBotRel = f1FloorRel + 0.018;
  const fLeafH = frontDoorTopRel - fLeafBotRel - 0.04;
  const frontLeafX = uToHx(frontDoorHalfW - 0.11);
  pushHouseBox('int', 0.06, fLeafH, 0.84, frontLeafX, fLeafBotRel + fLeafH * 0.5, halfID - 0.49, woodDarkMat, 3, 0, mirror * 0.14, 0, 'interior');
  pushHouseBox('int', 0.09, 0.06, 0.08, frontLeafX - mirror * 0.04, f1FloorRel + 1.02, halfID - 0.80, mats.agedBrass, 2);

  // Porch walkable floor slab (seamlessly connects porch deck to interior doorway threshold)
  const porchFrontZ = porchStartZ + porchD;
  pushHouseFloor(-porchW * 0.5, porchW * 0.5, halfD - 0.30, porchFrontZ + 0.06, foundH + 0.01);
  // Front porch entry steps stair ramp (smooth climb from ground baseY up to porch deck!)
  pushHouseStairZ(-0.93, 0.93, porchFrontZ + 1.15, porchFrontZ, 0.0, foundH + 0.01);
  // Slim porch railing colliders starting strictly outside the 2.00m wide central step entry
  const frontRailOuter = porchW * 0.48;
  if (frontRailOuter > 1.04) {
    pushHouseCollider(-frontRailOuter, -1.02, porchFrontZ - 0.22, porchFrontZ - 0.06, foundH - 0.05, foundH + 1.15);
    pushHouseCollider(1.02, frontRailOuter, porchFrontZ - 0.22, porchFrontZ - 0.06, foundH - 0.05, foundH + 1.15);
  }
  pushHouseCollider(-porchW * 0.49, -porchW * 0.43, porchStartZ, porchFrontZ - 0.10, foundH - 0.05, foundH + 1.15);
  pushHouseCollider(porchW * 0.43, porchW * 0.49, porchStartZ, porchFrontZ - 0.10, foundH - 0.05, foundH + 1.15);

  // Back Kitchen/Garden Door + Threshold + Rear Stoop & Steps (-Z side)
  if (hasBackDoor) {
    const stoopD = 1.04;
    const stoopStartZ = -halfD - 0.14;
    const stoopMidZ = stoopStartZ - stoopD * 0.5;
    const stoopBackZ = stoopStartZ - stoopD;

    // Full-depth beveled limestone back doorway threshold bridging cleanly from stoopStartZ to interior floor (-halfID)!
    const backThreshD = Math.max(0.10, -halfID - stoopStartZ - 0.004);
    pushHouseBox(
      'ext',
      backDoorHalfW * 2 - 0.01,
      threshH,
      backThreshD,
      0,
      threshYMid,
      (stoopStartZ + -halfID) * 0.5,
      mats.limestone,
      3
    );

    const bDoorY0 = threshTopRel + 0.001;
    const bDoorClearH = backDoorTopRel - bDoorY0;
    const bDoorMidY = bDoorY0 + bDoorClearH * 0.5;
    const bWallMidZ = -halfD + wallTotalT * 0.5;
    pushHouseBox('ext', 0.04, bDoorClearH, wallTotalT + 0.01, -backDoorHalfW + 0.02, bDoorMidY, bWallMidZ, whiteTrimMat, 3);
    pushHouseBox('ext', 0.04, bDoorClearH, wallTotalT + 0.01, backDoorHalfW - 0.02, bDoorMidY, bWallMidZ, whiteTrimMat, 3);
    pushHouseBox('ext', 0.09, bDoorClearH, 0.036, -backDoorHalfW - 0.045, bDoorMidY, -halfD - 0.020, whiteTrimMat, 3);
    pushHouseBox('ext', 0.09, bDoorClearH, 0.036, backDoorHalfW + 0.045, bDoorMidY, -halfD - 0.020, whiteTrimMat, 3);
    pushHouseBox('int', 0.04, bDoorClearH, 0.030, -backDoorHalfW - 0.02, bDoorMidY, -halfID + 0.017, whiteTrimMat, 3);
    pushHouseBox('int', 0.04, bDoorClearH, 0.030, backDoorHalfW + 0.02, bDoorMidY, -halfID + 0.017, whiteTrimMat, 3);
    pushHouseBox('ext', backDoorHalfW * 2 + 0.22, 0.09, wallTotalT + 0.075, 0, backDoorTopRel + 0.046, bWallMidZ, whiteTrimMat, 3);

    // Swung-open back door tucked cleanly inside -u jamb (+18mm floor undercut, ZERO collider!)
    const bLeafBotRel = f1FloorRel + 0.018;
    const bLeafH = backDoorTopRel - bLeafBotRel - 0.04;
    const backLeafX = uToHx(-backDoorHalfW + 0.11);
    pushHouseBox('int', 0.06, bLeafH, 0.80, backLeafX, bLeafBotRel + bLeafH * 0.5, -halfID + 0.48, whiteTrimMat, 3, 0, -mirror * 0.14, 0, 'interior');
    pushHouseBox('int', 0.09, 0.06, 0.08, backLeafX + mirror * 0.04, f1FloorRel + 1.00, -halfID + 0.78, mats.agedBrass, 2);

    // Compact rear garden stoop deck (non-overlapping base + top cap stopping strictly at stoopStartZ!) + 3 limestone steps
    const stoopBaseH = foundH - 0.06;
    pushHouseBox('ext', 2.04, stoopBaseH, stoopD, 0, stoopBaseH * 0.5, stoopMidZ, mats.weatheredWood, 4, 0, 0, 0, 'static');
    pushHouseBox('ext', 2.16, 0.066, stoopD + 0.05, 0, foundH - 0.027, stoopMidZ - 0.025, whiteTrimMat, 4);
    for (let st = 0; st < 3; st++) {
      const stepH = (foundH / 3) * (3 - st);
      pushHouseBox(
        'ext',
        1.78 - st * 0.02,
        stepH,
        0.34,
        0,
        stepH * 0.5 + 0.002 * st,
        stoopBackZ - 0.19 - st * 0.35,
        mats.limestone,
        4
      );
    }
    // Small rear porch awning & warm bulb
    pushHouseBox('ext', 2.24, 0.12, 1.24, 0, backDoorTopRel + 0.36, stoopMidZ, mats.weatheredWood, 4, -0.18, 0, 0, 'static');
    pushHouseBox('ext', 0.14, 0.20, 0.14, backDoorHalfW + 0.22, f1SlabTopRel + 1.94, -halfD - 0.12, mats.windowWarmLit, 2);
    pushHouseFloor(-1.02, 1.02, stoopBackZ - 0.05, -halfD + 0.30, foundH + 0.01);
    pushHouseStairZ(-0.90, 0.90, stoopBackZ - 1.10, stoopBackZ, 0.0, foundH + 0.01);
  }

  // =========================================================================
  // 4. STRUCTURAL FLOOR SLABS, HARDWOOD / LINOLEUM FLOORS & CEILINGS
  // =========================================================================
  // Ground floor walkable finish (+2cm above foundation, zero coplanar!)
  pushUVFloor(-halfIW, halfIW, -halfID, halfID, f1FloorRel);

  // Stairwell constants for 2-story houses (generous 1.48m wide open chute along +u wall!)
  const stairW = 1.48;
  const stairU0 = halfIW - stairW; // >= +2.49m even in narrowest house!
  const stairVLow = 1.55; // Bottom step (leaves >= 1.92m open front entry landing!)
  const stairVHigh = -1.78; // Top step (leaves >= 1.69m open upstairs landing!)
  const cutU0 = stairU0 - 0.04;
  const cutV0 = stairVHigh;
  const cutV1 = stairVLow + 0.10;
  const fpV = 1.48;

  if (stories === 2) {
    // Floor 2 structural slab with clean stairwell cutout (u in [stairU0 - 0.04, halfIW], v in [stairVHigh, stairVLow + 0.10])
    const slabRects: Array<[number, number, number, number]> = [
      [-halfIW, cutU0, -halfID, halfID],
      [cutU0, halfIW, -halfID, cutV0],
      [cutU0, halfIW, cutV1, halfID],
    ];
    for (let i = 0; i < slabRects.length; i++) {
      const [ru0, ru1, rv0, rv1] = slabRects[i];
      const hx0 = uToHx(ru0);
      const hx1 = uToHx(ru1);
      const bw = Math.abs(hx1 - hx0);
      const bd = Math.abs(rv1 - rv0);
      if (bw < 0.02 || bd < 0.02) continue;
      // Structural ceiling/floor slab in extGroup + staticCasters (separates F1 & F2 lighting cleanly!)
      pushHouseBox(
        'ext',
        bw,
        f2SlabTopRel - f1CeilRel,
        bd,
        (hx0 + hx1) * 0.5,
        (f1CeilRel + f2SlabTopRel) * 0.5,
        (rv0 + rv1) * 0.5,
        imats.plasterCream,
        6,
        0,
        0,
        0,
        'static'
      );
      pushUVFloor(ru0, ru1, rv0, rv1, f2FloorRel);
    }
  }

  const buildFurnishedInterior = () => {
  // Living/Dining/Foyer hardwood + Checkered Linoleum Kitchen zone
  const kitU0 = stories === 2 ? 0.65 : 0.72;
  const kitV1 = stories === 2 ? -0.35 : 0.18;
  // Main hardwood floor rectangles disjoint from kitchen linoleum (zero coplanars!)
  pushUVBox(-halfIW, kitU0, f1SlabTopRel, f1FloorRel, -halfID, halfID, imats.hardwood, 5);
  pushUVBox(kitU0, halfIW, f1SlabTopRel, f1FloorRel, kitV1, halfID, imats.hardwood, 5);
  // Checkered kitchen linoleum tiles (strictly disjoint 4x4 grid -> crisp retro kitchen look!)
  const tileCols = 4;
  const tileRows = 4;
  const tW = (halfIW - kitU0) / tileCols;
  const tD = (kitV1 - -halfID) / tileRows;
  for (let tc = 0; tc < tileCols; tc++) {
    for (let tr = 0; tr < tileRows; tr++) {
      pushUVBox(
        kitU0 + tc * tW,
        kitU0 + (tc + 1) * tW,
        f1SlabTopRel,
        f1FloorRel,
        -halfID + tr * tD,
        -halfID + (tr + 1) * tD,
        (tc + tr) % 2 === 0 ? imats.kitchenTileA : imats.kitchenTileB,
        2
      );
    }
  }

  // Baseboards along Floor 1 walls (split cleanly clear of fireplace hearth & slightly above floor -> zero coplanars!)
  pushUVBox(-halfIW + 0.002, -halfIW + 0.028, f1FloorRel + 0.002, f1FloorRel + 0.12, -halfID + 0.02, 0.50, imats.wainscot, 3);
  pushUVBox(-halfIW + 0.002, -halfIW + 0.028, f1FloorRel + 0.002, f1FloorRel + 0.12, 2.46, halfID - 0.02, imats.wainscot, 3);
  pushUVBox(halfIW - 0.028, halfIW - 0.002, f1FloorRel + 0.002, f1FloorRel + 0.12, 0.10, halfID - 0.02, imats.wainscot, 3);

  if (stories === 2) {
    // Floor 2 flooring finish (hardwood in bedrooms/hallway + pale tile in front-right en-suite bath!)
    const bathU0 = halfIW - 2.02;
    const bathV0 = cutV1; // +1.65
    pushUVBox(-halfIW, bathU0, f2SlabTopRel, f2FloorRel, -halfID, halfID, imats.hardwood, 5);
    pushUVBox(bathU0, cutU0, f2SlabTopRel, f2FloorRel, -halfID, bathV0, imats.hardwood, 5);
    pushUVBox(cutU0, halfIW, f2SlabTopRel, f2FloorRel, -halfID, cutV0, imats.hardwood, 5);
    pushUVBox(bathU0, halfIW, f2SlabTopRel, f2FloorRel, bathV0, halfID, imats.bathTile, 3);

    // Top Floor 2 plaster ceiling
    pushUVBox(-halfIW, halfIW, f2CeilRel, f2CeilRel + 0.04, -halfID, halfID, imats.plasterCream, 6);
  } else {
    // 1-story bungalow ceiling + exposed Craftsman wood ceiling beams!
    pushUVBox(-halfIW, halfIW, f1CeilRel, f1CeilRel + 0.04, -halfID, halfID, imats.plasterCream, 6);
    for (const bv of [-1.8, 0.0, 1.8]) {
      pushUVBox(-halfIW + 0.02, halfIW - 0.02, f1CeilRel - 0.14, f1CeilRel - 0.002, bv - 0.08, bv + 0.08, imats.wainscot, 4, true);
    }
  }

  // =========================================================================
  // 5. FLOOR 1: ENTRY FOYER, LIVING ROOM, DINING ROOM, KITCHEN & PERSONAL EFFECTS
  // =========================================================================
  // Welcome doormat inside front door (+2mm clear of floor -> zero bottom coplanar!)
  pushUVBox(-0.56, 0.56, f1FloorRel + 0.002, f1FloorRel + 0.018, halfID - 0.68, halfID - 0.16, imats.fabricOchre, 2);

  // Entry Foyer Hall Tree / Coat Rack & Umbrella Stand (tucked right of front door, strictly clear of stairs & doorway!)
  const hallU = stories === 2 ? Math.min(stairU0 - 0.52, 1.58) : 1.52;
  const hallV = halfID - 0.28;
  // Slim mail console table with letters, keys & small table lamp
  pushUVBox(hallU - 0.42, hallU + 0.42, f1FloorRel + 0.72, f1FloorRel + 0.77, hallV - 0.18, hallV + 0.18, woodDarkMat, 3, true);
  for (const lu of [-0.36, 0.36]) {
    for (const lv of [-0.14, 0.14]) {
      pushUVBox(hallU + lu - 0.03, hallU + lu + 0.03, f1FloorRel, f1FloorRel + 0.72, hallV + lv - 0.03, hallV + lv + 0.03, woodDarkMat, 2);
    }
  }
  // Personal effects on foyer table: turned brass candlestick, ceramic vase with greenery, envelopes & framed hallway mirror
  pushUVBox(hallU - 0.30, hallU - 0.14, f1FloorRel + 0.771, f1FloorRel + 0.796, hallV - 0.06, hallV + 0.05, pm.bookPages, 2);
  addCandlestick(propPlacer, pm, hallU + 0.04, f1FloorRel + 0.77, hallV + 0.02, { candleH: 0.13, scale: 0.92 });
  addCeramicVase(propPlacer, pm, hallU + 0.24, f1FloorRel + 0.77, hallV - 0.02, {
    mat: pm.porcelainFloral,
    scale: 0.85,
    withFoliage: true,
  });
  pushUVBox(hallU - 0.32, hallU + 0.32, f1FloorRel + 1.15, f1FloorRel + 1.82, halfID - 0.05, halfID - 0.01, pm.polishedBrass, 2);
  pushUVBox(hallU - 0.25, hallU + 0.25, f1FloorRel + 1.22, f1FloorRel + 1.75, halfID - 0.07, halfID - 0.04, imats.glass, 2);
  // Brass umbrella stand with 2 umbrellas beside foyer console
  const umbU = hallU - 0.56;
  pushUVBox(umbU - 0.12, umbU + 0.12, f1FloorRel, f1FloorRel + 0.48, hallV - 0.12, hallV + 0.12, imats.castIron, 2, true);
  pushUVBox(umbU - 0.04, umbU + 0.01, f1FloorRel + 0.48, f1FloorRel + 0.82, hallV - 0.03, hallV + 0.03, primaryFabric, 2);
  pushUVBox(umbU + 0.02, umbU + 0.07, f1FloorRel + 0.48, f1FloorRel + 0.76, hallV - 0.04, hallV + 0.02, imats.fabricNavy, 2);
  pushUVCollider(umbU - 0.15, hallU + 0.45, hallV - 0.22, halfID, f1FloorRel - 0.05, f1FloorRel + 1.1);

  // --- LIVING ROOM (Front-Left: u in [-halfIW, -0.95], v in [0.0, +halfID]) ---
  // Brick Hearth & Carved Wood Fireplace Mantel on -u wall
  pushUVBox(-halfIW, -halfIW + 0.46, f1FloorRel, f1FloorRel + 1.22, fpV - 0.86, fpV - 0.44, brickMat, 3, true);
  pushUVBox(-halfIW, -halfIW + 0.46, f1FloorRel, f1FloorRel + 1.22, fpV + 0.44, fpV + 0.86, brickMat, 3, true);
  pushUVBox(-halfIW, -halfIW + 0.46, f1FloorRel + 0.82, f1FloorRel + 1.22, fpV - 0.44, fpV + 0.44, brickMat, 3, true);
  pushUVBox(-halfIW, -halfIW + 0.54, f1FloorRel + 1.22, f1FloorRel + 1.32, fpV - 0.98, fpV + 0.98, woodDarkMat, 3, true);
  // Hearth stone slab, dark firebox, firewood logs & brass grate
  pushUVBox(-halfIW, -halfIW + 0.68, f1FloorRel, f1FloorRel + 0.06, fpV - 0.96, fpV + 0.96, imats.hearthStone, 3);
  pushUVBox(-halfIW, -halfIW + 0.12, f1FloorRel + 0.06, f1FloorRel + 0.82, fpV - 0.44, fpV + 0.44, imats.castIron, 2);
  pushUVBox(-halfIW + 0.16, -halfIW + 0.36, f1FloorRel + 0.08, f1FloorRel + 0.22, fpV - 0.30, fpV + 0.30, mats.weatheredWood, 2);
  pushUVBox(-halfIW + 0.38, -halfIW + 0.44, f1FloorRel + 0.06, f1FloorRel + 0.24, fpV - 0.40, fpV + 0.40, pm.polishedBrass, 2);
  // Chimney breast above mantel rising to ceiling
  pushUVBox(-halfIW, -halfIW + 0.32, f1FloorRel + 1.32, f1CeilRel, fpV - 0.78, fpV + 0.78, livingWallMat, 4, true);
  // Personal effects on mantelpiece: arched Roman-numeral mantel clock, twin lit brass candlesticks, glazed cobalt vase & framed artwork!
  const mantelY = f1FloorRel + 1.32;
  addMantelClock(propPlacer, pm, -halfIW + 0.42, mantelY, fpV, woodDarkMat, '+u');
  addCandlestick(propPlacer, pm, -halfIW + 0.43, mantelY, fpV - 0.64, { candleH: 0.16 });
  addCandlestick(propPlacer, pm, -halfIW + 0.43, mantelY, fpV + 0.64, { candleH: 0.16 });
  addCeramicVase(propPlacer, pm, -halfIW + 0.42, mantelY, fpV + 0.38, {
    mat: pm.ceramicCobalt,
    scale: 0.95,
    withFoliage: true,
  });
  addPottedPlant(propPlacer, pm, -halfIW + 0.42, mantelY, fpV - 0.38, 0.56, false);
  // Framed living-room oil painting above mantel (Metropolis skyline or countryside pastoral!)
  addFramedArtwork(
    propPlacer,
    pm,
    -halfIW + 0.345,
    f1FloorRel + 1.99,
    fpV,
    1.04,
    0.66,
    houseHash % 3 === 0 ? pm.paintingMetropolis : houseHash % 3 === 1 ? pm.paintingPastoral : pm.paintingStillLife,
    '+u'
  );
  pushUVCollider(-halfIW, -halfIW + 0.56, fpV - 0.96, fpV + 0.96, f1FloorRel - 0.05, f1CeilRel);

  // Living Room Ornate Woven Persian Area Rug (+2mm clear of floor, exact [0..1] medallion UVs -> zero bottom coplanar!)
  propPlacer.addMesh(
    new THREE.BoxGeometry(2.18, 0.016, 2.37),
    -halfIW + 1.77,
    f1FloorRel + 0.010,
    fpV + 0.035,
    livingRugMat
  );

  // Carved Coffee Table with personal effects (open book, Delft floral teacup & saucer, lit candle & glazed ceramic vase)
  const cofU = -halfIW + 1.36;
  pushUVBox(cofU - 0.26, cofU + 0.26, f1FloorRel + 0.40, f1FloorRel + 0.46, fpV - 0.56, fpV + 0.56, woodDarkMat, 3, true);
  for (const lu of [-0.21, 0.21]) {
    for (const lv of [-0.48, 0.48]) {
      pushUVBox(cofU + lu - 0.03, cofU + lu + 0.03, f1FloorRel, f1FloorRel + 0.40, fpV + lv - 0.03, fpV + lv + 0.03, woodDarkMat, 2);
    }
  }
  addOpenBook(propPlacer, pm, cofU - 0.02, f1FloorRel + 0.46, fpV - 0.24, imats.bookBlue, 0.22);
  addTeaService(propPlacer, pm, cofU + 0.04, f1FloorRel + 0.46, fpV + 0.16, false);
  addCandlestick(propPlacer, pm, cofU - 0.08, f1FloorRel + 0.46, fpV + 0.38, { candleH: 0.11, scale: 0.82 });
  addCeramicVase(propPlacer, pm, cofU + 0.09, f1FloorRel + 0.46, fpV + 0.41, { mat: pm.ceramicCobalt, scale: 0.72 });
  pushUVCollider(cofU - 0.29, cofU + 0.29, fpV - 0.59, fpV + 0.59, f1FloorRel - 0.05, f1FloorRel + 0.68);

  // 1930s Upholstered Living Room Sofa facing fireplace with sculpted woven throw pillows (leaves wide central corridor!)
  const sofaU = -halfIW + 2.28; // <= -1.68 even at min width -> >= 3.2m wide open center!
  pushUVBox(sofaU - 0.38, sofaU + 0.38, f1FloorRel + 0.14, f1FloorRel + 0.44, fpV - 0.94, fpV + 0.94, primaryFabric, 3, true);
  pushUVBox(sofaU + 0.18, sofaU + 0.40, f1FloorRel + 0.44, f1FloorRel + 0.88, fpV - 0.94, fpV + 0.94, primaryFabric, 3, true);
  for (const aSgn of [-1, 1] as const) {
    pushUVBox(sofaU - 0.38, sofaU + 0.40, f1FloorRel + 0.44, f1FloorRel + 0.68, fpV + aSgn * 0.82 - 0.12, fpV + aSgn * 0.82 + 0.12, primaryFabric, 2, true);
  }
  // Sculpted plush woven damask & tartan throw pillows leaning comfortably against sofa back & corners!
  addSculptedPillow(propPlacer, sofaU + 0.04, f1FloorRel + 0.44, fpV - 0.56, 0.24, 0.30, 0.34, throwPillowA, 0.18, 0.24, 0.28);
  addSculptedPillow(propPlacer, sofaU + 0.06, f1FloorRel + 0.44, fpV + 0.04, 0.20, 0.26, 0.32, pm.pillowLinen, 0, -0.08, 0.32);
  addSculptedPillow(propPlacer, sofaU + 0.04, f1FloorRel + 0.44, fpV + 0.56, 0.24, 0.30, 0.34, throwPillowB, -0.18, -0.24, 0.28);
  pushUVCollider(sofaU - 0.42, sofaU + 0.44, fpV - 0.98, fpV + 0.98, f1FloorRel - 0.05, f1FloorRel + 0.95);

  // Front-Left Corner: Vintage 1930s Arched Cathedral Tabletop Radio on Side Table + Standing Brass Floor Lamp + Armchair
  const radU = -halfIW + 0.34;
  const radV = halfID - 0.34;
  pushUVBox(radU - 0.28, radU + 0.28, f1FloorRel, f1FloorRel + 0.68, radV - 0.28, radV + 0.28, woodDarkMat, 2, true);
  addCathedralRadio(propPlacer, pm, radU, f1FloorRel + 0.68, radV, mats.mahoganyWood, '+u');
  // Standing brass reading lamp with pleated silk lampshade next to radio table
  const flU = -halfIW + 0.92;
  const flV = halfID - 0.34;
  addFloorLamp(propPlacer, pm, flU, f1FloorRel, flV);
  pushUVCollider(-halfIW, flU + 0.20, radV - 0.34, halfID, f1FloorRel - 0.05, f1FloorRel + 1.75);

  // Reading Armchair angled subtly near front window with plush woven accent pillow!
  const chU = -halfIW + 1.78;
  const chV = halfID - 0.56;
  pushUVBox(chU - 0.36, chU + 0.36, f1FloorRel + 0.12, f1FloorRel + 0.42, chV - 0.36, chV + 0.36, accentFabric, 3, true);
  pushUVBox(chU - 0.36, chU + 0.36, f1FloorRel + 0.42, f1FloorRel + 0.94, chV + 0.18, chV + 0.36, accentFabric, 3, true);
  for (const aSgn of [-1, 1] as const) {
    pushUVBox(chU + aSgn * 0.28 - 0.08, chU + aSgn * 0.28 + 0.08, f1FloorRel + 0.42, f1FloorRel + 0.66, chV - 0.34, chV + 0.34, accentFabric, 2, true);
  }
  addSculptedPillow(propPlacer, chU, f1FloorRel + 0.42, chV + 0.04, 0.32, 0.26, 0.20, throwPillowA, -0.32, 0.08, 0);
  pushUVCollider(chU - 0.40, chU + 0.40, chV - 0.40, chV + 0.40, f1FloorRel - 0.05, f1FloorRel + 1.00);

  // --- DINING ROOM & KITCHEN (Layout adapts cleanly for 2-Story vs 1-Story) ---
  const buildDiningSet = (dinU: number, dinV: number, hutchSide: 'rear' | 'right') => {
    // Dining woven Persian rug (+2mm clear of floor, exact [0..1] medallion UVs -> zero bottom coplanar!)
    propPlacer.addMesh(
      new THREE.BoxGeometry(2.10, 0.016, 1.84),
      dinU,
      f1FloorRel + 0.010,
      dinV,
      diningRugMat
    );
    // Solid Oak/Mahogany Dining Table
    pushUVBox(dinU - 0.72, dinU + 0.72, f1FloorRel + 0.72, f1FloorRel + 0.78, dinV - 0.46, dinV + 0.46, woodDarkMat, 3, true);
    for (const lu of [-0.62, 0.62]) {
      for (const lv of [-0.38, 0.38]) {
        pushUVBox(dinU + lu - 0.04, dinU + lu + 0.04, f1FloorRel, f1FloorRel + 0.72, dinV + lv - 0.04, dinV + lv + 0.04, woodDarkMat, 2, true);
      }
    }
    // Embroidered lace runner, 4 Delft porcelain place settings, 3-branch brass candelabrum & ceramic fruit bowl!
    pushUVBox(dinU - 0.64, dinU + 0.64, f1FloorRel + 0.781, f1FloorRel + 0.795, dinV - 0.16, dinV + 0.16, pm.laceDoily, 2);
    for (const pu of [-0.42, 0.42]) {
      for (const pv of [-0.28, 0.28]) {
        addPlaceSetting(propPlacer, pm, dinU + pu, f1FloorRel + 0.78, dinV + pv);
      }
    }
    addCandelabrum(propPlacer, pm, dinU - 0.12, f1FloorRel + 0.795, dinV, true, true);
    addFruitBowl(propPlacer, pm, dinU + 0.24, f1FloorRel + 0.795, dinV, 0.88);

    // 4 Carved Dining Chairs (2 along north & south sides of table)
    for (const sgn of [-1, 1] as const) {
      for (const cuOff of [-0.40, 0.40]) {
        const cu = dinU + cuOff;
        const cv = dinV + sgn * 0.60;
        pushUVBox(cu - 0.19, cu + 0.19, f1FloorRel + 0.42, f1FloorRel + 0.47, cv - 0.19, cv + 0.19, primaryFabric, 2, true);
        pushUVBox(cu - 0.19, cu + 0.19, f1FloorRel, f1FloorRel + 0.94, cv + sgn * 0.16 - 0.035, cv + sgn * 0.16 + 0.035, woodDarkMat, 2, true);
        pushUVBox(cu - 0.16, cu - 0.11, f1FloorRel, f1FloorRel + 0.42, cv - sgn * 0.14 - 0.025, cv - sgn * 0.14 + 0.025, woodDarkMat, 2);
        pushUVBox(cu + 0.11, cu + 0.16, f1FloorRel, f1FloorRel + 0.42, cv - sgn * 0.14 - 0.025, cv - sgn * 0.14 + 0.025, woodDarkMat, 2);
      }
    }
    pushUVCollider(dinU - 0.78, dinU + 0.78, dinV - 0.82, dinV + 0.82, f1FloorRel - 0.05, f1FloorRel + 1.05);

    // China Hutch / Sideboard with Delft porcelain tea service, lit candlestick & potted parlor fern!
    if (hutchSide === 'rear') {
      const hU0 = dinU - 0.82;
      const hU1 = dinU + 0.82;
      pushUVBox(hU0, hU1, f1FloorRel, f1FloorRel + 0.88, -halfID, -halfID + 0.44, imats.wainscot, 3, true);
      addTeaService(propPlacer, pm, hU0 + 0.36, f1FloorRel + 0.88, -halfID + 0.22, true, false);
      addCandlestick(propPlacer, pm, hU0 + 0.88, f1FloorRel + 0.88, -halfID + 0.22, { candleH: 0.14, redWax: false });
      addPottedPlant(propPlacer, pm, hU1 - 0.24, f1FloorRel + 0.88, -halfID + 0.22, 0.78, true);
      pushUVCollider(hU0 - 0.04, hU1 + 0.04, -halfID, -halfID + 0.48, f1FloorRel - 0.05, f1FloorRel + 1.20);
    } else {
      const hV0 = dinV - 0.74;
      const hV1 = dinV + 0.74;
      pushUVBox(halfIW - 0.44, halfIW, f1FloorRel, f1FloorRel + 0.88, hV0, hV1, imats.wainscot, 3, true);
      addTeaService(propPlacer, pm, halfIW - 0.22, f1FloorRel + 0.88, hV0 + 0.34, true, true);
      addCandlestick(propPlacer, pm, halfIW - 0.22, f1FloorRel + 0.88, hV0 + 0.82, { candleH: 0.14 });
      addPottedPlant(propPlacer, pm, halfIW - 0.22, f1FloorRel + 0.88, hV1 - 0.24, 0.76, false);
      pushUVCollider(halfIW - 0.48, halfIW, hV0 - 0.04, hV1 + 0.04, f1FloorRel - 0.05, f1FloorRel + 1.20);
    }
  };

  // --- KITCHEN (Rear-Right on both 1-Story & 2-Story!) ---
  const buildKitchen = () => {
    // 1. Rear Countertop + Built-in Porcelain Farm Sink + Brass Faucet + Personal Effects
    const cntU0 = 1.16; // Strictly clear of back door [-0.76, +0.76]!
    const cntU1 = halfIW - 0.86;
    const cntV1 = -halfID + 0.62;
    if (cntU1 - cntU0 > 0.75) {
      // Base white cabinets + butcher-block countertop
      pushUVBox(cntU0, cntU1, f1FloorRel, f1FloorRel + 0.84, -halfID, cntV1 - 0.04, imats.whiteWood, 3, true);
      pushUVBox(cntU0 - 0.02, cntU1 + 0.02, f1FloorRel + 0.84, f1FloorRel + 0.89, -halfID, cntV1, imats.hardwood, 3, true);
      // Porcelain farm sink centered under rear window + curved brass faucet
      const sinkU = (cntU0 + cntU1) * 0.5;
      pushUVBox(sinkU - 0.34, sinkU + 0.34, f1FloorRel + 0.82, f1FloorRel + 0.93, -halfID + 0.08, cntV1 + 0.02, imats.enamelWhite, 2);
      pushUVBox(sinkU - 0.28, sinkU + 0.28, f1FloorRel + 0.91, f1FloorRel + 0.94, -halfID + 0.14, cntV1 - 0.06, imats.bathTile, 2);
      pushUVBox(sinkU - 0.03, sinkU + 0.03, f1FloorRel + 0.93, f1FloorRel + 1.14, -halfID + 0.08, -halfID + 0.14, pm.polishedBrass, 2);
      pushUVBox(sinkU - 0.03, sinkU + 0.03, f1FloorRel + 1.10, f1FloorRel + 1.15, -halfID + 0.12, -halfID + 0.24, pm.polishedBrass, 2);
      // Personal kitchen effects on counter: trio of glazed ceramic canisters, breadboard with sourdough loaf & spice shelf!
      addKitchenCanisters(propPlacer, pm, cntU0 + 0.10, f1FloorRel + 0.89, -halfID + 0.18);
      addBreadBoard(propPlacer, pm, cntU1 - 0.26, f1FloorRel + 0.89, -halfID + 0.38, mats.weatheredWood);
      // Wall-mounted dish/spice shelf beside rear window with glazed crock & floral pitcher
      pushUVBox(cntU0 + 0.04, cntU0 + 0.56, f1FloorRel + 1.54, f1FloorRel + 1.60, -halfID, -halfID + 0.24, imats.whiteWood, 2);
      addCeramicVase(propPlacer, pm, cntU0 + 0.18, f1FloorRel + 1.60, -halfID + 0.12, { mat: pm.ceramicTerracotta, scale: 0.72 });
      addCeramicVase(propPlacer, pm, cntU0 + 0.39, f1FloorRel + 1.60, -halfID + 0.12, { mat: pm.porcelainFloral, scale: 0.78 });
      pushUVCollider(cntU0 - 0.04, cntU1 + 0.04, -halfID, cntV1 + 0.04, f1FloorRel - 0.05, f1FloorRel + 1.25);
    }

    // 2. 1930s Enamel Gas Stove / Range in Rear-Right Corner + Hammered Copper Tea Kettle & Cast-Iron Skillet!
    const stvU0 = halfIW - 0.82;
    const stvU1 = halfIW;
    const stvV1 = -halfID + 0.72;
    pushUVBox(stvU0, stvU1, f1FloorRel + 0.14, f1FloorRel + 0.88, -halfID + 0.02, stvV1, imats.enamelWhite, 3, true);
    // Cast-iron legs & oven door handle + backsplash
    for (const lu of [stvU0 + 0.06, stvU1 - 0.08]) {
      for (const lv of [-halfID + 0.08, stvV1 - 0.08]) {
        pushUVBox(lu - 0.03, lu + 0.03, f1FloorRel, f1FloorRel + 0.14, lv - 0.03, lv + 0.03, imats.castIron, 2);
      }
    }
    pushUVBox(stvU0 + 0.06, stvU1 - 0.06, f1FloorRel + 0.88, f1FloorRel + 0.92, -halfID + 0.08, stvV1 - 0.06, imats.castIron, 2);
    pushUVBox(stvU0 + 0.10, stvU1 - 0.10, f1FloorRel + 0.68, f1FloorRel + 0.73, stvV1, stvV1 + 0.04, pm.polishedBrass, 2);
    pushUVBox(stvU0, stvU1, f1FloorRel + 0.88, f1FloorRel + 1.22, -halfID, -halfID + 0.10, imats.enamelWhite, 2);
    // Hammered copper tea kettle & cast-iron skillet simmering on stove burners!
    addCopperKettle(propPlacer, pm, stvU0 + 0.22, f1FloorRel + 0.92, -halfID + 0.34);
    propPlacer.addMesh(new THREE.CylinderGeometry(0.125, 0.115, 0.038, 10), stvU0 + 0.56, f1FloorRel + 0.94, -halfID + 0.46, imats.castIron);
    pushUVBox(stvU0 + 0.53, stvU0 + 0.59, f1FloorRel + 0.94, f1FloorRel + 0.965, -halfID + 0.58, -halfID + 0.74, imats.castIron, 2);
    pushUVCollider(stvU0 - 0.04, stvU1, -halfID, stvV1 + 0.04, f1FloorRel - 0.05, f1FloorRel + 1.28);

    // 3. 1930s Rounded White Monitor-Top Refrigerator / Icebox + Milk Bottles & Breadbox!
    if (stories === 2) {
      // Tucked neatly against the side of the under-stair wainscoting (clear of walkways!)
      const frU0 = stairU0 - 0.70;
      const frU1 = stairU0 - 0.04;
      const frV0 = -1.62;
      const frV1 = -0.92;
      pushUVBox(frU0, frU1, f1FloorRel, f1FloorRel + 1.62, frV0, frV1, imats.enamelWhite, 3, true);
      // Iconic 1930s GE Monitor-Top cooling coil drum on top
      pushUVBox(frU0 + 0.14, frU1 - 0.14, f1FloorRel + 1.62, f1FloorRel + 1.84, frV0 + 0.14, frV1 - 0.14, imats.enamelWhite, 2, true);
      pushUVBox(frU0 - 0.03, frU0 + 0.01, f1FloorRel + 0.96, f1FloorRel + 1.18, frV0 + 0.10, frV0 + 0.15, mats.agedBrass, 2);
      pushUVCollider(frU0 - 0.04, frU1 + 0.04, frV0 - 0.04, frV1 + 0.04, f1FloorRel - 0.05, f1FloorRel + 1.88);
    } else {
      // 1-Story: Refrigerator & tall pantry cabinet along +u kitchen wall
      const frU0 = halfIW - 0.68;
      const frU1 = halfIW;
      const frV0 = -1.62;
      const frV1 = -0.90;
      pushUVBox(frU0, frU1, f1FloorRel, f1FloorRel + 1.62, frV0, frV1, imats.enamelWhite, 3, true);
      pushUVBox(frU0 + 0.14, frU1 - 0.14, f1FloorRel + 1.62, f1FloorRel + 1.84, frV0 + 0.14, frV1 - 0.14, imats.enamelWhite, 2, true);
      pushUVBox(frU0 - 0.03, frU0 + 0.01, f1FloorRel + 0.96, f1FloorRel + 1.18, frV0 + 0.10, frV0 + 0.15, mats.agedBrass, 2);
      // Pantry wooden shelving unit with jars & breadbox next to refrigerator
      const panV0 = -0.78;
      const panV1 = 0.04;
      pushUVBox(halfIW - 0.44, halfIW, f1FloorRel, f1FloorRel + 1.78, panV0, panV1, imats.whiteWood, 3, true);
      pushUVBox(halfIW - 0.36, halfIW - 0.14, f1FloorRel + 0.92, f1FloorRel + 1.12, panV0 + 0.12, panV0 + 0.46, pm.burnishedCopper, 2);
      propPlacer.addMesh(new THREE.CylinderGeometry(0.052, 0.052, 0.16, 8), halfIW - 0.25, f1FloorRel + 1.40, panV0 + 0.52, pm.porcelainFloral);
      propPlacer.addMesh(new THREE.CylinderGeometry(0.044, 0.044, 0.14, 8), halfIW - 0.25, f1FloorRel + 1.39, panV1 - 0.14, pm.ceramicCobalt);
      pushUVCollider(frU0 - 0.04, halfIW, frV0 - 0.04, panV1 + 0.04, f1FloorRel - 0.05, f1FloorRel + 1.88);
    }
  };

  buildKitchen();

  if (stories === 2) {
    // Craftsman open archway pier separating Living Room & Rear-Left Dining Room (wide >= 2.6m opening!)
    pushUVBox(-halfIW, -halfIW + 0.56, f1FloorRel, f1CeilRel, -0.18, 0.02, imats.wainscot, 3, true);
    pushUVBox(-halfIW + 0.56, -0.85, f1CeilRel - 0.30, f1CeilRel, -0.18, 0.02, imats.wainscot, 3, true);
    pushUVCollider(-halfIW, -halfIW + 0.58, -0.20, 0.04, f1FloorRel - 0.05, f1CeilRel);

    // Formal Rear-Left Dining Room (table + 4 chairs + rear china hutch)
    buildDiningSet(-halfIW + 1.75, -halfID + 1.72, 'rear');

    // =========================================================================
    // 6. 2-STORY INTERNAL WOODEN STAIRCASE & BALUSTRADES (ZERO BLOCKAGE!)
    // =========================================================================
    const stepCount = 14;
    const stairUMid = (stairU0 + halfIW) * 0.5;
    const stairHxMid = uToHx(stairUMid);
    const stairRun = stairVLow - stairVHigh; // 3.50m
    const stairRise = f2FloorRel - f1FloorRel; // ~2.82m
    const diagLen = Math.hypot(stairRun, stairRise);
    const slopeAng = Math.atan2(stairRise, stairRun);
    // Ascending from +v (front) toward -v (rear): tilt up toward -Z -> rotX = +slopeAng
    const rotXStair = slopeAng;
    const stairVMid = (stairVLow + stairVHigh) * 0.5;
    const stairYMid = (f1FloorRel + f2FloorRel) * 0.5;

    // Inclined wooden carriage soffit (casts stair shadow)
    pushHouseBox('int', stairW - 0.04, 0.14, diagLen, stairHxMid, stairYMid - 0.10, stairVMid, imats.wainscot, 4, rotXStair, 0, 0, 'interior');

    // Individual hardwood treads + woven stair runner carpet
    const treadD = stairRun / stepCount;
    for (let si = 0; si < stepCount; si++) {
      const t = (si + 0.5) / stepCount;
      const tv = THREE.MathUtils.lerp(stairVLow, stairVHigh, t);
      const ty = THREE.MathUtils.lerp(f1FloorRel, f2FloorRel, t);
      pushHouseBox('int', stairW - 0.04, 0.055, treadD + 0.04, stairHxMid, ty - 0.025, tv, imats.hardwood, 3);
      pushHouseBox('int', 0.72, 0.015, treadD + 0.02, stairHxMid, ty + 0.008, tv, primaryFabric, 3);
    }

    // Sloped inner handrail + turned balusters + newel posts (at u = stairU0 + 0.02)
    const railHx = uToHx(stairU0 + 0.02);
    pushHouseBox('int', 0.075, 0.075, diagLen, railHx, stairYMid + 0.90, stairVMid, woodDarkMat, 3, rotXStair, 0, 0, 'interior');
    for (let pi = 0; pi <= 6; pi++) {
      const pt = pi / 6;
      const pv = THREE.MathUtils.lerp(stairVLow, stairVHigh, pt);
      const py = THREE.MathUtils.lerp(f1FloorRel, f2FloorRel, pt);
      const pw = pi === 0 || pi === 6 ? 0.10 : 0.04;
      pushHouseBox('int', pw, 0.90, pw, railHx, py + 0.45, pv, woodDarkMat, 2, 0, 0, 0, pi === 0 || pi === 6 ? 'interior' : 'none');
    }

    // Slim handrail collider strictly along exposed stair edge, trimmed 18cm at ends so entry/exit NEVER snags!
    pushUVCollider(stairU0 - 0.03, stairU0 + 0.04, stairVHigh + 0.18, stairVLow - 0.18, f1FloorRel + 0.05, f2FloorRel + 0.85);

    // Under-stair wainscoting coat closet strictly under the HIGH rear part (v in [stairVHigh, -1.00], maxY = f1FloorRel + 1.56)
    // At v = -1.00, stair floor is already at f1FloorRel + 2.16 -> ZERO foot interference on stairs!
    pushUVBox(stairU0, halfIW, f1FloorRel, f1FloorRel + 1.72, stairVHigh, -1.00, imats.wainscot, 4, true);
    pushUVBox(stairU0 - 0.02, stairU0 + 0.02, f1FloorRel + 0.72, f1FloorRel + 0.82, -1.44, -1.38, mats.agedBrass, 2);
    pushUVCollider(stairU0 - 0.02, halfIW, stairVHigh, -1.00, f1FloorRel - 0.05, f1FloorRel + 1.56);

    // Register smooth walkable stair ramp
    pushHouseStairZ(uToHx(stairU0 + 0.04), uToHx(halfIW), stairVLow, stairVHigh, f1FloorRel, f2FloorRel);

    // Floor 2 stairwell guard balustrade along u = stairU0 - 0.02 (from stairVHigh + 0.06 to +1.65 -> clears top stair newel!)
    const balV0 = stairVHigh + 0.06;
    const balLen = 1.65 - balV0;
    const balVMid = (balV0 + 1.65) * 0.5;
    const balHx = uToHx(stairU0 - 0.02);
    pushHouseBox('int', 0.075, 0.07, balLen, balHx, f2FloorRel + 0.90, balVMid, woodDarkMat, 3, 0, 0, 0, 'interior');
    pushHouseBox('int', 0.055, 0.05, balLen, balHx, f2FloorRel + 0.08, balVMid, imats.wainscot, 3);
    const nBal = Math.max(4, Math.round(balLen / 0.34));
    for (let bi = 0; bi <= nBal; bi++) {
      const bv = THREE.MathUtils.lerp(balV0, 1.65, bi / nBal);
      const pw = bi === 0 || bi === nBal ? 0.095 : 0.036;
      pushHouseBox('int', pw, 0.86, pw, balHx, f2FloorRel + 0.45, bv, woodDarkMat, 2, 0, 0, 0, bi === 0 || bi === nBal ? 'interior' : 'none');
    }
    pushUVCollider(stairU0 - 0.06, stairU0 + 0.02, stairVHigh + 0.14, 1.65, f2FloorRel - 0.05, f2FloorRel + 1.15);

    // =========================================================================
    // 7. FLOOR 2: MASTER BEDROOM, EN-SUITE BATHROOM & SECOND BEDROOM
    // =========================================================================
    const bathU0 = halfIW - 2.02;
    const bathV0 = 1.65;
    const f2PartV = 0.20;

    // Partition wall separating Front Master Bedroom (v > +0.20) from Rear Hall/Bedroom (wide 1.64m doorway at u in [+0.10, +1.74]!)
    const mbDoorU0 = 0.10;
    const mbDoorU1 = Math.min(stairU0 - 0.20, 1.74);
    const f2DoorTopRel = Math.min(f2CeilRel - 0.12, f2FloorRel + 2.18);
    pushUVBox(-halfIW, mbDoorU0, f2FloorRel, f2CeilRel, f2PartV - 0.07, f2PartV + 0.07, upperWallMat, 5, true);
    pushUVBox(mbDoorU0, mbDoorU1, f2DoorTopRel, f2CeilRel, f2PartV - 0.07, f2PartV + 0.07, upperWallMat, 4, true);
    pushUVBox(mbDoorU1, stairU0 - 0.04, f2FloorRel, f2CeilRel, f2PartV - 0.07, f2PartV + 0.07, upperWallMat, 4, true);
    // Wooden doorway casing strictly inside opening & +4mm above floor -> zero wall/floor coplanars!
    pushUVBox(mbDoorU0, mbDoorU0 + 0.04, f2FloorRel + 0.004, f2DoorTopRel, f2PartV - 0.088, f2PartV + 0.088, whiteTrimMat, 2);
    pushUVBox(mbDoorU1 - 0.04, mbDoorU1, f2FloorRel + 0.004, f2DoorTopRel, f2PartV - 0.088, f2PartV + 0.088, whiteTrimMat, 2);
    pushUVBox(mbDoorU0 + 0.04, mbDoorU1 - 0.04, f2DoorTopRel - 0.035, f2DoorTopRel, f2PartV - 0.088, f2PartV + 0.088, whiteTrimMat, 2);
    pushUVCollider(-halfIW, mbDoorU0, f2PartV - 0.09, f2PartV + 0.09, f2FloorRel - 0.05, f2CeilRel);
    pushUVCollider(mbDoorU1, stairU0 - 0.02, f2PartV - 0.09, f2PartV + 0.09, f2FloorRel - 0.05, f2CeilRel);

    // Solid privacy wall separating En-Suite Bathroom (v >= +1.65) from Stairwell head (v <= +1.65)
    pushUVBox(stairU0 - 0.04, halfIW, f2FloorRel, f2CeilRel, bathV0 - 0.07, bathV0 + 0.07, upperWallMat, 4, true);
    pushUVCollider(stairU0 - 0.06, halfIW, bathV0 - 0.09, bathV0 + 0.09, f2FloorRel - 0.05, f2CeilRel);

    // Partition wall separating Second Bedroom (u < -0.55) from Upstairs Hallway (wide 1.70m doorway!)
    const sbWallU = -0.55;
    const sbDoorV0 = Math.max(-halfID + 0.25, -3.00);
    const sbDoorV1 = sbDoorV0 + 1.70;
    pushUVBox(sbWallU - 0.07, sbWallU + 0.07, f2FloorRel, f2CeilRel, -halfID, sbDoorV0, upperWallMat, 4, true);
    pushUVBox(sbWallU - 0.07, sbWallU + 0.07, f2DoorTopRel, f2CeilRel, sbDoorV0, sbDoorV1, upperWallMat, 4, true);
    pushUVBox(sbWallU - 0.07, sbWallU + 0.07, f2FloorRel, f2CeilRel, sbDoorV1, f2PartV - 0.07, upperWallMat, 4, true);
    pushUVBox(sbWallU - 0.088, sbWallU + 0.088, f2FloorRel + 0.004, f2DoorTopRel, sbDoorV0, sbDoorV0 + 0.04, whiteTrimMat, 2);
    pushUVBox(sbWallU - 0.088, sbWallU + 0.088, f2FloorRel + 0.004, f2DoorTopRel, sbDoorV1 - 0.04, sbDoorV1, whiteTrimMat, 2);
    pushUVBox(sbWallU - 0.088, sbWallU + 0.088, f2DoorTopRel - 0.035, f2DoorTopRel, sbDoorV0 + 0.04, sbDoorV1 - 0.04, whiteTrimMat, 2);
    pushUVCollider(sbWallU - 0.09, sbWallU + 0.09, -halfID, sbDoorV0, f2FloorRel - 0.05, f2CeilRel);
    pushUVCollider(sbWallU - 0.09, sbWallU + 0.09, sbDoorV1, f2PartV, f2FloorRel - 0.05, f2CeilRel);

    // --- MASTER BEDROOM (Front-Left & Center) ---
    const mbBedU = -halfIW + 1.04;
    const mbBedV = 2.00;
    // Woven Persian Bedroom Area Rug (+2mm clear of floor, exact [0..1] UVs -> zero bottom coplanar!)
    const mbRugW = mbBedU + 1.45 - (-halfIW + 0.45);
    propPlacer.addMesh(
      new THREE.BoxGeometry(mbRugW, 0.016, 2.30),
      -halfIW + 0.45 + mbRugW * 0.5,
      f2FloorRel + 0.010,
      mbBedV,
      livingRugMat
    );
    // Double Bed (sleek 1930s Art Deco low headboard stays cleanly below side window sill!)
    pushUVBox(-halfIW + 0.06, mbBedU + 0.96, f2FloorRel + 0.14, f2FloorRel + 0.38, mbBedV - 0.78, mbBedV + 0.78, woodDarkMat, 3, true);
    pushUVBox(-halfIW + 0.12, mbBedU + 0.90, f2FloorRel + 0.38, f2FloorRel + 0.58, mbBedV - 0.73, mbBedV + 0.73, pm.pillowLinen, 3);
    // Patchwork quilted bedspread draped cleanly over lower bed
    pushUVBox(-halfIW + 0.68, mbBedU + 0.93, f2FloorRel + 0.56, f2FloorRel + 0.63, mbBedV - 0.75, mbBedV + 0.75, pm.quiltPatchwork, 2);
    // Sculpted puffed linen sleeping pillows + plush damask accent throw pillow!
    addSculptedPillow(propPlacer, -halfIW + 0.34, f2FloorRel + 0.58, mbBedV - 0.34, 0.36, 0.17, 0.54, pm.pillowLinen, 0, 0.05, 0.16);
    addSculptedPillow(propPlacer, -halfIW + 0.34, f2FloorRel + 0.58, mbBedV + 0.34, 0.36, 0.17, 0.54, pm.pillowLinen, 0, -0.05, 0.16);
    addSculptedPillow(propPlacer, -halfIW + 0.56, f2FloorRel + 0.59, mbBedV, 0.24, 0.22, 0.34, throwPillowA, 0, 0.04, 0.30);
    pushUVBox(-halfIW + 0.02, -halfIW + 0.12, f2FloorRel, f2FloorRel + 0.78, mbBedV - 0.82, mbBedV + 0.82, woodDarkMat, 3, true);
    pushUVBox(mbBedU + 0.92, mbBedU + 1.00, f2FloorRel, f2FloorRel + 0.68, mbBedV - 0.80, mbBedV + 0.80, woodDarkMat, 2, true);
    pushUVCollider(-halfIW, mbBedU + 1.04, mbBedV - 0.84, mbBedV + 0.84, f2FloorRel - 0.05, f2FloorRel + 0.92);

    // Pair of Bedside Nightstands with pleated table lamps, twin-bell brass alarm clock, bedtime books & lit candle
    for (const nsSgn of [-1, 1] as const) {
      const nsV = mbBedV + nsSgn * 1.08;
      if (nsV - 0.24 < f2PartV + 0.10 || nsV + 0.24 > halfID - 0.06) continue;
      pushUVBox(-halfIW + 0.04, -halfIW + 0.50, f2FloorRel, f2FloorRel + 0.58, nsV - 0.22, nsV + 0.22, imats.wainscot, 2, true);
      addTableLamp(propPlacer, pm, -halfIW + 0.22, f2FloorRel + 0.58, nsV - nsSgn * 0.05, {
        ceramicBase: houseHash % 2 === 0,
        scale: 0.92,
      });
      if (nsSgn < 0) {
        addAlarmClock(propPlacer, pm, -halfIW + 0.38, f2FloorRel + 0.58, nsV + 0.11, '+u');
      } else {
        addBookStack(propPlacer, pm, -halfIW + 0.35, f2FloorRel + 0.58, nsV - 0.11, [imats.bookRed, imats.bookGold], 0.72);
        addCandlestick(propPlacer, pm, -halfIW + 0.40, f2FloorRel + 0.58, nsV + 0.12, { candleH: 0.10, scale: 0.78 });
      }
      pushUVCollider(-halfIW, -halfIW + 0.54, nsV - 0.26, nsV + 0.26, f2FloorRel - 0.05, f2FloorRel + 0.98);
    }

    // Vanity Dresser with Brass-Framed Mirror, Carved Jewelry Box, Amber/Emerald Perfume Bottles & Lit Candlestick!
    const vanU = -1.36;
    pushUVBox(vanU - 0.56, vanU + 0.56, f2FloorRel, f2FloorRel + 0.80, halfID - 0.48, halfID - 0.02, woodDarkMat, 3, true);
    pushUVBox(vanU - 0.34, vanU + 0.34, f2FloorRel + 0.88, f2FloorRel + 1.60, halfID - 0.08, halfID - 0.02, pm.polishedBrass, 2);
    pushUVBox(vanU - 0.28, vanU + 0.28, f2FloorRel + 0.94, f2FloorRel + 1.54, halfID - 0.10, halfID - 0.06, imats.glass, 2);
    addVanitySet(propPlacer, pm, vanU, f2FloorRel + 0.80, halfID - 0.25, imats.bookRed);
    addCandlestick(propPlacer, pm, vanU + 0.02, f2FloorRel + 0.80, halfID - 0.24, { candleH: 0.12, scale: 0.82 });
    pushUVCollider(vanU - 0.60, vanU + 0.60, halfID - 0.52, halfID, f2FloorRel - 0.05, f2FloorRel + 1.64);

    // Tall Wardrobe / Armoire against Master Bedroom partition wall (strictly clear of doorway!)
    pushUVBox(-1.72, -0.52, f2FloorRel, f2FloorRel + 2.02, f2PartV + 0.09, f2PartV + 0.58, imats.wainscot, 4, true);
    pushUVBox(-1.76, -0.48, f2FloorRel + 1.98, f2FloorRel + 2.08, f2PartV + 0.07, f2PartV + 0.61, woodDarkMat, 3);
    pushUVCollider(-1.76, -0.48, f2PartV + 0.07, f2PartV + 0.62, f2FloorRel - 0.05, f2FloorRel + 2.12);

    // --- EN-SUITE BATHROOM (Front-Right Alcove: u in [bathU0, halfIW], v in [bathV0, halfID]) ---
    // Porcelain Clawfoot Bathtub tucked cleanly along +u wall (leaves >= 1.24m clear floor beside tub!)
    const tubV0 = bathV0 + 0.18;
    const tubV1 = Math.min(halfID - 0.14, tubV0 + 1.52);
    pushUVBox(halfIW - 0.74, halfIW - 0.04, f2FloorRel + 0.10, f2FloorRel + 0.62, tubV0, tubV1, imats.enamelWhite, 3, true);
    pushUVBox(halfIW - 0.64, halfIW - 0.14, f2FloorRel + 0.58, f2FloorRel + 0.64, tubV0 + 0.10, tubV1 - 0.10, imats.bathTile, 2);
    // Brass faucet & bath candle accent on tub ledge
    pushUVBox(halfIW - 0.44, halfIW - 0.34, f2FloorRel + 0.62, f2FloorRel + 0.78, tubV0 + 0.06, tubV0 + 0.16, pm.polishedBrass, 2);
    addCandlestick(propPlacer, pm, halfIW - 0.14, f2FloorRel + 0.62, tubV1 - 0.14, { candleH: 0.08, scale: 0.72 });
    pushUVCollider(halfIW - 0.78, halfIW, tubV0 - 0.04, tubV1 + 0.04, f2FloorRel - 0.05, f2FloorRel + 0.85);

    // Porcelain Pedestal Sink + Medicine Mirror Cabinet + Folded Linen Towels neatly on stair-head wall (leaves >= 1.35m entry!)
    const bSinkU = halfIW - 1.16;
    pushUVBox(bSinkU - 0.09, bSinkU + 0.09, f2FloorRel, f2FloorRel + 0.74, bathV0 + 0.10, bathV0 + 0.28, imats.enamelWhite, 2);
    pushUVBox(bSinkU - 0.24, bSinkU + 0.24, f2FloorRel + 0.74, f2FloorRel + 0.86, bathV0 + 0.08, bathV0 + 0.39, imats.enamelWhite, 2, true);
    pushUVBox(bSinkU - 0.03, bSinkU + 0.03, f2FloorRel + 0.86, f2FloorRel + 0.98, bathV0 + 0.10, bathV0 + 0.17, pm.polishedBrass, 2);
    // Small porcelain soap cup & emerald bath bottle on sink rim
    propPlacer.addMesh(new THREE.CylinderGeometry(0.026, 0.022, 0.055, 7), bSinkU + 0.15, f2FloorRel + 0.89, bathV0 + 0.20, pm.porcelainFloral);
    propPlacer.addMesh(new THREE.CylinderGeometry(0.020, 0.022, 0.068, 6), bSinkU - 0.15, f2FloorRel + 0.895, bathV0 + 0.18, pm.perfumeEmerald);
    // Mirror cabinet & folded bath towels
    pushUVBox(bSinkU - 0.22, bSinkU + 0.22, f2FloorRel + 1.18, f2FloorRel + 1.72, bathV0 + 0.08, bathV0 + 0.17, imats.whiteWood, 2);
    pushUVBox(bSinkU - 0.18, bSinkU + 0.18, f2FloorRel + 1.23, f2FloorRel + 1.67, bathV0 + 0.16, bathV0 + 0.19, imats.glass, 2);
    pushUVBox(bSinkU - 0.56, bSinkU - 0.28, f2FloorRel + 1.04, f2FloorRel + 1.18, bathV0 + 0.08, bathV0 + 0.21, pm.pillowLinen, 2);
    pushUVCollider(bSinkU - 0.26, bSinkU + 0.26, bathV0 + 0.06, bathV0 + 0.42, f2FloorRel - 0.05, f2FloorRel + 1.05);

    // --- SECOND / GUEST & STUDY BEDROOM (Rear-Left: u in [-halfIW, -0.55], v in [-halfID, +0.20]) ---
    const sbBedV = -halfID + 0.76;
    const sbBedLen = Math.min(1.94, halfIW - 2.04);
    const sbRugW = sbBedLen + 0.07;
    propPlacer.addMesh(
      new THREE.BoxGeometry(sbRugW, 0.016, 1.53),
      -halfIW + 0.24 + sbRugW * 0.5,
      f2FloorRel + 0.010,
      sbBedV + 0.185,
      diningRugMat
    );
    // Twin Brass-Rail Bed with sculpted linen & woven accent pillows
    pushUVBox(-halfIW + 0.08, -halfIW + sbBedLen, f2FloorRel + 0.14, f2FloorRel + 0.38, sbBedV - 0.52, sbBedV + 0.52, woodDarkMat, 3, true);
    pushUVBox(-halfIW + 0.14, -halfIW + sbBedLen - 0.06, f2FloorRel + 0.38, f2FloorRel + 0.56, sbBedV - 0.47, sbBedV + 0.47, pm.pillowLinen, 3);
    pushUVBox(-halfIW + 0.62, -halfIW + sbBedLen - 0.04, f2FloorRel + 0.54, f2FloorRel + 0.61, sbBedV - 0.49, sbBedV + 0.49, pm.quiltPatchwork, 2);
    addSculptedPillow(propPlacer, -halfIW + 0.34, f2FloorRel + 0.56, sbBedV, 0.34, 0.16, 0.62, pm.pillowLinen, 0, 0, 0.15);
    addSculptedPillow(propPlacer, -halfIW + 0.54, f2FloorRel + 0.57, sbBedV + 0.10, 0.22, 0.20, 0.30, throwPillowB, 0, -0.14, 0.28);
    pushUVBox(-halfIW + 0.04, -halfIW + 0.10, f2FloorRel, f2FloorRel + 1.16, sbBedV - 0.54, sbBedV + 0.54, pm.polishedBrass, 2, true);
    pushUVBox(-halfIW + sbBedLen - 0.02, -halfIW + sbBedLen + 0.04, f2FloorRel, f2FloorRel + 0.80, sbBedV - 0.54, sbBedV + 0.54, pm.polishedBrass, 2, true);
    pushUVCollider(-halfIW, -halfIW + sbBedLen + 0.08, -halfID, sbBedV + 0.58, f2FloorRel - 0.05, f2FloorRel + 1.22);

    // Writing Desk, Chair, Emerald Banker's Lamp, Open Journal, Stacked Books & Brass Terrestrial Globe!
    const dskU0 = -halfIW + 0.36;
    const dskU1 = -halfIW + 1.72;
    const dskU = (dskU0 + dskU1) * 0.5;
    pushUVBox(dskU0, dskU1, f2FloorRel + 0.70, f2FloorRel + 0.76, f2PartV - 0.62, f2PartV - 0.08, woodDarkMat, 3, true);
    pushUVBox(dskU0 + 0.04, dskU0 + 0.36, f2FloorRel, f2FloorRel + 0.70, f2PartV - 0.58, f2PartV - 0.10, imats.wainscot, 2, true);
    pushUVBox(dskU1 - 0.36, dskU1 - 0.04, f2FloorRel, f2FloorRel + 0.70, f2PartV - 0.58, f2PartV - 0.10, imats.wainscot, 2, true);
    addBankersLamp(propPlacer, pm, dskU1 - 0.24, f2FloorRel + 0.76, f2PartV - 0.26, 0.15);
    addOpenBook(propPlacer, pm, dskU - 0.04, f2FloorRel + 0.76, f2PartV - 0.38, imats.bookGreen, -0.08);
    addDeskGlobe(propPlacer, pm, dskU0 + 0.22, f2FloorRel + 0.76, f2PartV - 0.24);
    addBookStack(propPlacer, pm, dskU0 + 0.22, f2FloorRel + 0.76, f2PartV - 0.46, [imats.bookRed, imats.bookBlue, imats.bookGold], 0.74);
    // Desk chair tucked slightly out
    pushUVBox(dskU - 0.22, dskU + 0.22, f2FloorRel + 0.42, f2FloorRel + 0.47, f2PartV - 0.98, f2PartV - 0.58, accentFabric, 2, true);
    pushUVBox(dskU - 0.22, dskU + 0.22, f2FloorRel, f2FloorRel + 0.92, f2PartV - 1.00, f2PartV - 0.93, woodDarkMat, 2, true);
    pushUVCollider(dskU0 - 0.04, dskU1 + 0.04, f2PartV - 1.02, f2PartV - 0.06, f2FloorRel - 0.05, f2FloorRel + 1.12);

    // Bookcase with gold-stamped multi-spine vintage volumes & potted plant / ceramic vase on top!
    const bkU0 = -halfIW + 2.18;
    const bkU1 = Math.min(sbWallU - 0.18, bkU0 + 1.05);
    if (bkU1 - bkU0 > 0.55) {
      pushUVBox(bkU0, bkU1, f2FloorRel, f2FloorRel + 1.72, -halfID, -halfID + 0.36, imats.wainscot, 3, true);
      for (let s = 0; s < 3; s++) {
        const sy = f2FloorRel + 0.30 + s * 0.42;
        pushUVBox(bkU0 + 0.08, bkU1 - 0.08, sy, sy + 0.25, -halfID + 0.08, -halfID + 0.33, (s + houseHash) % 2 === 0 ? pm.bookSpinesA : pm.bookSpinesB, 1.2);
      }
      addPottedPlant(propPlacer, pm, (bkU0 + bkU1) * 0.5 - 0.16, f2FloorRel + 1.72, -halfID + 0.18, 0.58, false);
      addCeramicVase(propPlacer, pm, (bkU0 + bkU1) * 0.5 + 0.18, f2FloorRel + 1.72, -halfID + 0.18, { mat: pm.ceramicCobalt, scale: 0.80 });
      pushUVCollider(bkU0 - 0.04, bkU1 + 0.04, -halfID, -halfID + 0.40, f2FloorRel - 0.05, f2FloorRel + 1.76);
    }

    // Upstairs Hallway Framed Metropolis Painting & Woven Persian Runner along stair landing
    const hallRugW = stairU0 - 0.24 - (sbWallU + 0.18);
    if (hallRugW > 0.4) {
      propPlacer.addMesh(
        new THREE.BoxGeometry(hallRugW, 0.016, 0.75),
        sbWallU + 0.18 + hallRugW * 0.5,
        f2FloorRel + 0.010,
        -halfID + 0.775,
        livingRugMat
      );
    }
    addFramedArtwork(
      propPlacer,
      pm,
      0.0,
      f2FloorRel + 1.54,
      -halfID + 0.04,
      0.86,
      0.62,
      houseHash % 2 === 0 ? pm.paintingMetropolis : pm.paintingStillLife,
      '+v'
    );
  } else {
    // =========================================================================
    // 1-STORY BUNGALOW: FRONT-RIGHT DINING ROOM & REAR-LEFT MASTER BEDROOM
    // =========================================================================
    // Front-Right Dining Set (clear of front foyer walkway u in [-0.85, +0.95]!)
    buildDiningSet(halfIW - 1.56, 1.48, 'right');

    // Rear-Left Master Bedroom (u in [-halfIW, brWallU], v in [-halfID, -0.18])
    const brWallU = halfIW < 3.92 ? -0.88 : -0.90;
    const brWallV = -0.18;
    const brDoorV0 = Math.max(-halfID + 0.42, -2.55);
    const brDoorV1 = brDoorV0 + 1.60; // 1.60m wide open doorway!
    const brDoorTopRel = Math.min(f1CeilRel - 0.14, f1FloorRel + 2.22);

    // Partition walls around bungalow bedroom (cross-wall trimmed at brWallU - 0.07 -> zero T-junction corner overlap!)
    pushUVBox(-halfIW, brWallU - 0.07, f1FloorRel, f1CeilRel, brWallV - 0.07, brWallV + 0.07, livingWallMat, 5, true);
    pushUVCollider(-halfIW, brWallU, brWallV - 0.09, brWallV + 0.09, f1FloorRel - 0.05, f1CeilRel);

    pushUVBox(brWallU - 0.07, brWallU + 0.07, f1FloorRel, f1CeilRel, -halfID, brDoorV0, livingWallMat, 4, true);
    pushUVBox(brWallU - 0.07, brWallU + 0.07, brDoorTopRel, f1CeilRel, brDoorV0, brDoorV1, livingWallMat, 4, true);
    pushUVBox(brWallU - 0.07, brWallU + 0.07, f1FloorRel, f1CeilRel, brDoorV1, brWallV + 0.07, livingWallMat, 4, true);
    pushUVBox(brWallU - 0.088, brWallU + 0.088, f1FloorRel + 0.004, brDoorTopRel, brDoorV0, brDoorV0 + 0.04, whiteTrimMat, 2);
    pushUVBox(brWallU - 0.088, brWallU + 0.088, f1FloorRel + 0.004, brDoorTopRel, brDoorV1 - 0.04, brDoorV1, whiteTrimMat, 2);
    pushUVBox(brWallU - 0.088, brWallU + 0.088, brDoorTopRel - 0.035, brDoorTopRel, brDoorV0 + 0.04, brDoorV1 - 0.04, whiteTrimMat, 2);
    pushUVCollider(brWallU - 0.09, brWallU + 0.09, -halfID, brDoorV0, f1FloorRel - 0.05, f1CeilRel);
    pushUVCollider(brWallU - 0.09, brWallU + 0.09, brDoorV1, brWallV + 0.07, f1FloorRel - 0.05, f1CeilRel);

    // Bungalow Bedroom Persian Rug, Quilted Double Bed with Sculpted Pillows, Nightstand & Vanity Dresser!
    const bBedV = -halfID + 1.25;
    const bBedLen = Math.min(1.94, halfIW - 2.08);
    const bRugW = bBedLen - 0.01;
    propPlacer.addMesh(
      new THREE.BoxGeometry(bRugW, 0.016, 1.92),
      -halfIW + 0.45 + bRugW * 0.5,
      f1FloorRel + 0.010,
      bBedV,
      livingRugMat
    );
    pushUVBox(-halfIW + 0.06, -halfIW + bBedLen, f1FloorRel + 0.14, f1FloorRel + 0.38, bBedV - 0.72, bBedV + 0.72, woodDarkMat, 3, true);
    pushUVBox(-halfIW + 0.12, -halfIW + bBedLen - 0.06, f1FloorRel + 0.38, f1FloorRel + 0.58, bBedV - 0.67, bBedV + 0.67, pm.pillowLinen, 3);
    pushUVBox(-halfIW + 0.66, -halfIW + bBedLen - 0.03, f1FloorRel + 0.56, f1FloorRel + 0.63, bBedV - 0.69, bBedV + 0.69, pm.quiltPatchwork, 2);
    addSculptedPillow(propPlacer, -halfIW + 0.33, f1FloorRel + 0.58, bBedV - 0.30, 0.34, 0.16, 0.48, pm.pillowLinen, 0, 0.04, 0.16);
    addSculptedPillow(propPlacer, -halfIW + 0.33, f1FloorRel + 0.58, bBedV + 0.30, 0.34, 0.16, 0.48, pm.pillowLinen, 0, -0.04, 0.16);
    addSculptedPillow(propPlacer, -halfIW + 0.54, f1FloorRel + 0.59, bBedV, 0.22, 0.20, 0.32, throwPillowA, 0, 0.06, 0.28);
    pushUVBox(-halfIW + 0.02, -halfIW + 0.11, f1FloorRel, f1FloorRel + 1.24, bBedV - 0.76, bBedV + 0.76, woodDarkMat, 3, true);
    pushUVCollider(-halfIW, -halfIW + bBedLen + 0.04, bBedV - 0.76, bBedV + 0.76, f1FloorRel - 0.05, f1FloorRel + 1.28);

    // Bedside nightstand + pleated silk table lamp + brass twin-bell alarm clock
    const bNsV = bBedV + 1.02;
    if (bNsV + 0.24 < brWallV - 0.12) {
      pushUVBox(-halfIW + 0.04, -halfIW + 0.50, f1FloorRel, f1FloorRel + 0.58, bNsV - 0.22, bNsV + 0.22, imats.wainscot, 2, true);
      addTableLamp(propPlacer, pm, -halfIW + 0.22, f1FloorRel + 0.58, bNsV - 0.04, { ceramicBase: true, scale: 0.90 });
      addAlarmClock(propPlacer, pm, -halfIW + 0.38, f1FloorRel + 0.58, bNsV + 0.11, '+u');
      pushUVCollider(-halfIW, -halfIW + 0.54, bNsV - 0.26, bNsV + 0.26, f1FloorRel - 0.05, f1FloorRel + 0.98);
    }

    // Chest of Drawers with Brass-Framed Mirror, Vanity Jewelry Box, Perfume Bottles, Lit Candle & Books!
    const drU0 = -halfIW + 0.55;
    const drU1 = -halfIW + 1.75;
    const drU = (drU0 + drU1) * 0.5;
    pushUVBox(drU0, drU1, f1FloorRel, f1FloorRel + 0.84, brWallV - 0.52, brWallV - 0.08, woodDarkMat, 3, true);
    pushUVBox(drU - 0.34, drU + 0.34, f1FloorRel + 0.94, f1FloorRel + 1.62, brWallV - 0.14, brWallV - 0.08, pm.polishedBrass, 2);
    pushUVBox(drU - 0.28, drU + 0.28, f1FloorRel + 1.00, f1FloorRel + 1.56, brWallV - 0.16, brWallV - 0.12, imats.glass, 2);
    addVanitySet(propPlacer, pm, drU, f1FloorRel + 0.84, brWallV - 0.30, imats.bookRed);
    addCandlestick(propPlacer, pm, drU + 0.02, f1FloorRel + 0.84, brWallV - 0.30, { candleH: 0.12, scale: 0.80 });
    addBookStack(propPlacer, pm, drU1 - 0.14, f1FloorRel + 0.84, brWallV - 0.32, [imats.bookBlue, imats.bookGold], 0.72);
    pushUVCollider(drU0 - 0.04, drU1 + 0.04, brWallV - 0.56, brWallV - 0.06, f1FloorRel - 0.05, f1FloorRel + 1.66);
  }

  // =========================================================================
  // 8. DIM ATMOSPHERIC INTERIOR CEILING PENDANTS & CONE LIGHT SPECS
  // =========================================================================
  const pushHouseLight = (
    u: number,
    yRel: number,
    v: number,
    du: number,
    dy: number,
    dv: number,
    range: number,
    color: number,
    intensity: number,
    floorMinYRel: number,
    floorMaxYRel: number
  ) => {
    const hx = uToHx(u);
    const dxH = mirror * du;
    const dzH = dv;
    lightSpecs.push({
      x: toBlkX(hx, v),
      y: baseY + yRel,
      z: toBlkZ(hx, v),
      dx: dxH * cosY + dzH * sinY,
      dy,
      dz: -dxH * sinY + dzH * cosY,
      innerDeg: 34,
      outerDeg: 78,
      range,
      color,
      intensity,
      floorMinY: baseY + floorMinYRel,
      floorMaxY: baseY + floorMaxYRel,
    });
  };

  // Floor 1 Living/Dining warm brass pendant
  const f1LampU = -1.15;
  const f1LampV = 0.65;
  pushUVBox(f1LampU - 0.02, f1LampU + 0.02, f1CeilRel - 0.34, f1CeilRel, f1LampV - 0.02, f1LampV + 0.02, mats.agedBrass, 2);
  pushUVBox(f1LampU - 0.22, f1LampU + 0.22, f1CeilRel - 0.40, f1CeilRel - 0.34, f1LampV - 0.22, f1LampV + 0.22, mats.agedBrass, 2, true);
  pushUVBox(f1LampU - 0.11, f1LampU + 0.11, f1CeilRel - 0.48, f1CeilRel - 0.38, f1LampV - 0.11, f1LampV + 0.11, imats.dimBulb, 2);
  pushHouseLight(f1LampU, f1CeilRel - 0.50, f1LampV, 0.12, -0.96, -0.18, 9.8, 0xffa852, 0.14, f1SlabTopRel - 0.1, f1CeilRel + 0.2);

  // Floor 1 Kitchen milk-glass ceiling pendant
  const kitLampU = Math.min(halfIW - 1.35, 1.65);
  const kitLampV = -halfID + 1.35;
  pushUVBox(kitLampU - 0.02, kitLampU + 0.02, f1CeilRel - 0.28, f1CeilRel, kitLampV - 0.02, kitLampV + 0.02, mats.agedBrass, 2);
  pushUVBox(kitLampU - 0.12, kitLampU + 0.12, f1CeilRel - 0.38, f1CeilRel - 0.26, kitLampV - 0.12, kitLampV + 0.12, imats.dimBulb, 2);
  pushHouseLight(kitLampU, f1CeilRel - 0.40, kitLampV, -0.10, -0.97, 0.12, 7.8, 0xffbe74, 0.11, f1SlabTopRel - 0.1, f1CeilRel + 0.2);

  if (stories === 2) {
    // Floor 2 Master Bedroom / Upper Hallway warm ceiling pendant
    const f2LampU = -0.35;
    const f2LampV = 1.42;
    pushUVBox(f2LampU - 0.02, f2LampU + 0.02, f2CeilRel - 0.30, f2CeilRel, f2LampV - 0.02, f2LampV + 0.02, mats.agedBrass, 2);
    pushUVBox(f2LampU - 0.13, f2LampU + 0.13, f2CeilRel - 0.40, f2CeilRel - 0.28, f2LampV - 0.13, f2LampV + 0.13, imats.dimBulb, 2);
    pushHouseLight(f2LampU, f2CeilRel - 0.42, f2LampV, -0.14, -0.96, -0.16, 9.5, 0xff9e4a, 0.13, f2SlabTopRel - 0.1, f2CeilRel + 0.2);
  }
  };

  if (bctx.deferredInteriorSteps && bctx.deferredIntParent) {
    const targetParent = bctx.deferredIntParent;
    const yOff = bctx.deferredYOffset ?? 0;
    bctx.deferredInteriorSteps.push(() => {
      const houseIntGroup = new THREE.Group();
      const houseTmpGeos: THREE.BufferGeometry[] = [];
      activeIntGroup = houseIntGroup;
      activeTmpIntGeos = houseTmpGeos;
      const colStart = colliders.length;
      const casterStart = interiorCasters.length;
      const floorStart = floors.length;
      const stairStart = stairs.length;
      const lightStart = lightSpecs.length;
      buildFurnishedInterior();
      if (yOff !== 0) {
        for (let i = colStart; i < colliders.length; i++) {
          colliders[i].minY = (colliders[i].minY ?? 0) + yOff;
          colliders[i].maxY += yOff;
        }
        for (let i = casterStart; i < interiorCasters.length; i++) {
          interiorCasters[i].matrix.elements[13] += yOff;
        }
        for (let i = floorStart; i < floors.length; i++) {
          floors[i].y += yOff;
        }
        for (let i = stairStart; i < stairs.length; i++) {
          stairs[i].yLow += yOff;
          stairs[i].yHigh += yOff;
        }
        for (let i = lightStart; i < lightSpecs.length; i++) {
          lightSpecs[i].y += yOff;
          lightSpecs[i].floorMinY += yOff;
          lightSpecs[i].floorMaxY += yOff;
        }
      }
      const bakedParts = bakeGroupToParts(houseIntGroup, (g) => g);
      for (let gi = 0; gi < houseTmpGeos.length; gi++) houseTmpGeos[gi].dispose();
      for (let pi = 0; pi < bakedParts.length; pi++) {
        const mesh = new THREE.Mesh(bakedParts[pi].geo, bakedParts[pi].mat);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        targetParent.add(mesh);
      }
    });
  } else {
    buildFurnishedInterior();
  }

  return {
    mirror,
    chimX: uToHx(-halfW + 0.12),
    chimZ: fpV,
    f1FloorY,
    f2FloorY,
    topCeilY,
  };
}

/**
 * Bakes a contiguous slice `[startIdx, endIdx)` of MidtownHouseLightSpecs into ConeLightData entries
 * against a pre-combined occluder pool, pushing results directly onto `out`.
 */
export function bakeMidtownHouseInteriorLightRange(
  key: string,
  cx: number,
  cz: number,
  rotSteps: number,
  lightSpecs: MidtownHouseLightSpec[],
  lightOccPool: StaticOccluderRecord[],
  startIdx: number,
  endIdx: number,
  out: ConeLightData[]
): void {
  const stop = Math.min(lightSpecs.length, endIdx);
  for (let li = startIdx; li < stop; li++) {
    const ls = lightSpecs[li];
    const [ox, oz] = localToWorldXZ(ls.x, ls.z, cx, cz, rotSteps);
    const oy = ls.y;
    const dir = localDirToWorld(ls.dx, ls.dy, ls.dz, rotSteps).normalize();
    const outerRad = THREE.MathUtils.degToRad(ls.outerDeg);
    const cone: ConeLightData = {
      id: `${key}_mh_int_${li}`,
      origin: new THREE.Vector3(ox, oy, oz),
      direction: dir,
      cosInner: Math.cos(THREE.MathUtils.degToRad(ls.innerDeg)),
      cosOuter: Math.cos(outerRad),
      sinOuter: Math.sin(outerRad),
      range: ls.range,
      color: ls.color,
      intensity: ls.intensity,
      isUnderground: false,
      includeDynamicVehicles: false,
    };
    const maxRange = ls.range + 2.2;
    const filteredPool = lightOccPool.filter((occ) => {
      const r = occ.sphereRadius;
      if (occ.sphereCenter.y + r < ls.floorMinY - 0.5 || occ.sphereCenter.y - r > ls.floorMaxY + 0.5) {
        return false;
      }
      const dx = occ.sphereCenter.x - ox;
      const dy = occ.sphereCenter.y - oy;
      const dz = occ.sphereCenter.z - oz;
      const dSq = dx * dx + dy * dy + dz * dz;
      const lim = maxRange + r;
      if (dSq > lim * lim) return false;
      if (r < 1.6 && dSq < 0.35 * 0.35) return false;
      return true;
    });
    cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
      filteredPool,
      cone,
      ls.range + 2.2,
      -1,
      -1,
      0.03
    );
    out.push(cone);
  }
}

/**
 * Converts collected MidtownHouseLightSpecs into pre-baked shadow-casting ConeLightData entries
 * matching the exact pipeline used by brownstones & hotels.
 */
export function bakeMidtownHouseInteriorLights(
  key: string,
  cx: number,
  cz: number,
  rotSteps: number,
  lightSpecs: MidtownHouseLightSpec[],
  surfaceOccluders: StaticOccluderRecord[],
  interiorOccluders: StaticOccluderRecord[]
): ConeLightData[] {
  const lightOccPool: StaticOccluderRecord[] = [...surfaceOccluders, ...interiorOccluders];
  const out: ConeLightData[] = [];
  bakeMidtownHouseInteriorLightRange(
    key,
    cx,
    cz,
    rotSteps,
    lightSpecs,
    lightOccPool,
    0,
    lightSpecs.length,
    out
  );
  return out;
}
