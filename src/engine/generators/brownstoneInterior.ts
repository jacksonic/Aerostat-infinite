import * as THREE from 'three';
import {
  CollisionBox,
  HotelFloorSlab,
  HotelStairFlight,
} from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import { MaterialLibrary } from '../materials';
import { applyBoxWorldUVs, localBoxToWorldAABB } from './shared';

export const BS_BASEMENT_SLAB_BOT = -0.62; // Strictly above subway ceiling top (-0.65)
export const BS_BASEMENT_FLOOR_Y = -0.56;
export const BS_BASEMENT_CEIL_Y = 1.66;
export const BS_F1_SLAB_TOP = 1.82;
export const BS_F1_FLOOR_Y = 1.84;
export const BS_F1_CEIL_Y = 4.66;
export const BS_F2_SLAB_TOP = 4.82;
export const BS_F2_FLOOR_Y = 4.84;
export const BS_F2_CEIL_2F = 7.56;
export const BS_F2_CEIL_3F = 7.46;
export const BS_F3_SLAB_TOP = 7.62;
export const BS_F3_FLOOR_Y = 7.64;
export const BS_F3_CEIL_Y = 10.22;

export const BS_TUNNEL_FLOOR_Y = -2.28;
export const BS_TUNNEL_CEIL_Y = -0.14;
export const BS_WALL_T = 0.28;
export const BS_HOUSE_W = 7.14;
export const BS_HOUSE_D = 13.2;
export const BS_INNER_W = BS_HOUSE_W - BS_WALL_T * 2; // 6.58 (u in [-3.29, +3.29])
export const BS_INNER_D = BS_HOUSE_D - BS_WALL_T * 2; // 12.64 (v in [-6.32, +6.32])

export const BS_ARCH_V_CENTER = -1.10;
export const BS_ARCH_HALF_W = 0.85; // 1.70m wide arched doorway between neighboring basements
export const BS_ARCH_TOP_Y = 1.52;

export interface Rect2D {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Subtracts a list of axis-aligned holes from a list of base 2D rectangles with zero overlaps. */
export function subtractRects2D(base: Rect2D[], holes: Rect2D[]): Rect2D[] {
  let rects = base.slice();
  const eps = 1e-4;
  for (let hi = 0; hi < holes.length; hi++) {
    const h = holes[hi];
    const next: Rect2D[] = [];
    for (let ri = 0; ri < rects.length; ri++) {
      const r = rects[ri];
      if (h.x1 <= r.x0 + eps || h.x0 >= r.x1 - eps || h.z1 <= r.z0 + eps || h.z0 >= r.z1 - eps) {
        next.push(r);
        continue;
      }
      const ix0 = Math.max(r.x0, h.x0);
      const ix1 = Math.min(r.x1, h.x1);
      const iz0 = Math.max(r.z0, h.z0);
      const iz1 = Math.min(r.z1, h.z1);
      if (ix0 - r.x0 > eps) next.push({ x0: r.x0, x1: ix0, z0: r.z0, z1: r.z1 });
      if (r.x1 - ix1 > eps) next.push({ x0: ix1, x1: r.x1, z0: r.z0, z1: r.z1 });
      if (iz0 - r.z0 > eps) next.push({ x0: ix0, x1: ix1, z0: r.z0, z1: iz0 });
      if (r.z1 - iz1 > eps) next.push({ x0: ix0, x1: ix1, z0: iz1, z1: r.z1 });
    }
    rects = next;
  }
  return rects;
}

export interface BrownstoneInteriorMaterials {
  hardwood: THREE.MeshLambertMaterial;
  wainscot: THREE.MeshLambertMaterial;
  plasterCream: THREE.MeshLambertMaterial;
  plasterSage: THREE.MeshLambertMaterial;
  plasterRose: THREE.MeshLambertMaterial;
  basementFloor: THREE.MeshLambertMaterial;
  basementStone: THREE.MeshLambertMaterial;
  velvetCrimson: THREE.MeshLambertMaterial;
  velvetEmerald: THREE.MeshLambertMaterial;
  velvetNavy: THREE.MeshLambertMaterial;
  marbleHearth: THREE.MeshLambertMaterial;
  linen: THREE.MeshLambertMaterial;
  bookGold: THREE.MeshLambertMaterial;
  bookBlue: THREE.MeshLambertMaterial;
  bookRed: THREE.MeshLambertMaterial;
  lampShadeGreen: THREE.MeshLambertMaterial;
  glass: THREE.MeshStandardMaterial;
  transomGlass: THREE.MeshStandardMaterial;
  dimBulb: THREE.MeshBasicMaterial;
}

export function createBrownstoneInteriorMaterials(
  mats: MaterialLibrary,
  regMat: <T extends THREE.Material>(m: T) => T
): BrownstoneInteriorMaterials {
  return {
    hardwood: regMat(
      new THREE.MeshLambertMaterial({
        color: 0x7b563a,
        map: mats.countryTextures.churchWoodFloor.map,
      })
    ),
    wainscot: regMat(
      new THREE.MeshLambertMaterial({
        color: 0x452a1b,
      })
    ),
    plasterCream: regMat(
      new THREE.MeshLambertMaterial({
        color: 0xc2b69f,
        map: mats.countryTextures.churchPlaster.map,
      })
    ),
    plasterSage: regMat(
      new THREE.MeshLambertMaterial({
        color: 0x919c8e,
        map: mats.countryTextures.churchPlaster.map,
      })
    ),
    plasterRose: regMat(
      new THREE.MeshLambertMaterial({
        color: 0xa28882,
        map: mats.countryTextures.churchPlaster.map,
      })
    ),
    basementFloor: regMat(
      new THREE.MeshLambertMaterial({
        color: 0x565450,
        map: mats.countryTextures.fieldStone.map,
      })
    ),
    basementStone: regMat(
      new THREE.MeshLambertMaterial({
        color: 0x625d56,
        map: mats.countryTextures.fieldStone.map,
      })
    ),
    velvetCrimson: regMat(new THREE.MeshLambertMaterial({ color: 0x642126 })),
    velvetEmerald: regMat(new THREE.MeshLambertMaterial({ color: 0x224638 })),
    velvetNavy: regMat(new THREE.MeshLambertMaterial({ color: 0x24344c })),
    marbleHearth: regMat(new THREE.MeshLambertMaterial({ color: 0xd0c9bc })),
    linen: regMat(new THREE.MeshLambertMaterial({ color: 0xd4ccbc })),
    bookGold: regMat(new THREE.MeshLambertMaterial({ color: 0xb68b44 })),
    bookBlue: regMat(new THREE.MeshLambertMaterial({ color: 0x354f64 })),
    bookRed: regMat(new THREE.MeshLambertMaterial({ color: 0x7d2d28 })),
    lampShadeGreen: regMat(new THREE.MeshLambertMaterial({ color: 0x27623d })),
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
    dimBulb: regMat(new THREE.MeshBasicMaterial({ color: 0xd99b52 })),
  };
}

export interface BrownstoneLightSpec {
  x: number;
  y: number;
  z: number;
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

export interface BrownstoneInteriorBuilderCtx {
  cx: number;
  cz: number;
  rotSteps: number;
  mats: MaterialLibrary;
  imats: BrownstoneInteriorMaterials;
  extGroup: THREE.Group;
  tmpExtGeos: THREE.BufferGeometry[];
  intGroup: THREE.Group;
  tmpIntGeos: THREE.BufferGeometry[];
  colliders: CollisionBox[];
  staticCasters: StaticShadowCaster[];
  interiorCasters: StaticShadowCaster[];
  floors: HotelFloorSlab[];
  stairs: HotelStairFlight[];
  lightSpecs: BrownstoneLightSpec[];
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
}

export function createIntBoxPusher(bctx: BrownstoneInteriorBuilderCtx) {
  return (
    bw: number,
    bh: number,
    bd: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    refU = 4,
    rotX = 0,
    rotY = 0,
    rotZ = 0,
    castShadow = false
  ) => {
    const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU);
    bctx.tmpIntGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    if (rotX !== 0 || rotY !== 0 || rotZ !== 0) m.rotation.set(rotX, rotY, rotZ);
    bctx.intGroup.add(m);
    if (castShadow) {
      bctx.pushStaticBoxCaster(
        bctx.interiorCasters,
        bctx.cx,
        bctx.cz,
        bctx.rotSteps,
        px,
        py,
        pz,
        bw,
        bh,
        bd,
        rotX,
        rotY,
        rotZ
      );
    }
  };
}

export interface HouseInteriorParams {
  hx: number;
  zCenter: number;
  outZ: -1 | 1;
  inZ: -1 | 1;
  doorSide: -1 | 1;
  numFloors: 2 | 3;
  hasBay: boolean;
  bayProj: number;
  bayTopY: number;
  overlapsSouthSubway: boolean;
  houseHash: number;
  isTunnelHouse: boolean;
  tunnelStartZ?: number;
  tunnelEndZ?: number;
  hasWestGalleryEntry: boolean;
  hasBasementLamp: boolean;
}

export function buildSingleBrownstoneInterior(
  bctx: BrownstoneInteriorBuilderCtx,
  p: HouseInteriorParams
): void {
  const { cx, cz, rotSteps, mats, imats, colliders, floors, stairs, lightSpecs } = bctx;
  const pushIntBox = createIntBoxPusher(bctx);

  const { hx, zCenter, inZ, doorSide, numFloors, houseHash } = p;
  const uToX = (u: number) => hx + doorSide * u;
  const vToZ = (v: number) => zCenter + inZ * v;

  const pushUVBox = (
    u0: number,
    u1: number,
    y0: number,
    y1: number,
    v0: number,
    v1: number,
    mat: THREE.Material,
    refU = 4,
    castShadow = false
  ) => {
    const x0 = uToX(u0);
    const x1 = uToX(u1);
    const z0 = vToZ(v0);
    const z1 = vToZ(v1);
    const bw = Math.abs(x1 - x0);
    const bh = Math.abs(y1 - y0);
    const bd = Math.abs(z1 - z0);
    if (bw < 0.005 || bh < 0.005 || bd < 0.005) return;
    pushIntBox(bw, bh, bd, (x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5, mat, refU, 0, 0, 0, castShadow);
  };

  const pushUVCollider = (
    u0: number,
    u1: number,
    v0: number,
    v1: number,
    minY: number,
    maxY: number
  ) => {
    const x0 = uToX(u0);
    const x1 = uToX(u1);
    const z0 = vToZ(v0);
    const z1 = vToZ(v1);
    colliders.push(
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        (x0 + x1) * 0.5,
        (z0 + z1) * 0.5,
        Math.abs(x1 - x0) * 0.5,
        Math.abs(z1 - z0) * 0.5,
        maxY,
        minY
      )
    );
  };

  const pushUVFloor = (u0: number, u1: number, v0: number, v1: number, y: number) => {
    const x0 = uToX(u0);
    const x1 = uToX(u1);
    const z0 = vToZ(v0);
    const z1 = vToZ(v1);
    floors.push({
      minX: Math.min(x0, x1),
      maxX: Math.max(x0, x1),
      minZ: Math.min(z0, z1),
      maxZ: Math.max(z0, z1),
      y,
    });
  };

  const plasterMat =
    houseHash % 3 === 0
      ? imats.plasterCream
      : houseHash % 3 === 1
        ? imats.plasterSage
        : imats.plasterRose;
  const velvetPrimary =
    houseHash % 3 === 0
      ? imats.velvetCrimson
      : houseHash % 3 === 1
        ? imats.velvetEmerald
        : imats.velvetNavy;
  const velvetAccent =
    houseHash % 3 === 0
      ? imats.velvetEmerald
      : houseHash % 3 === 1
        ? imats.velvetNavy
        : imats.velvetCrimson;

  const f2CeilY = numFloors === 3 ? BS_F2_CEIL_3F : BS_F2_CEIL_2F;

  // =========================================================================
  // 1. BASEMENT INTERIOR (y = -0.56 .. 1.66)
  // =========================================================================
  // Basement flagstone floor (cut around cross-block tunnel stairs if this is the tunnel house)
  if (p.isTunnelHouse) {
    // Tunnel stair pit sits at u in [-0.90, +0.90], v in [+3.80, +6.32] (z = ±8.40 .. ±5.80 -> v = +4.00 .. +6.60)
    pushUVBox(-3.32, -0.90, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_FLOOR_Y, -6.34, 6.34, imats.basementFloor, 5);
    pushUVBox(0.90, 3.32, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_FLOOR_Y, -6.34, 6.34, imats.basementFloor, 5);
    pushUVBox(-0.90, 0.90, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_FLOOR_Y, -6.34, 4.00, imats.basementFloor, 5);
    pushUVFloor(-3.32, -0.92, -6.30, 6.30, BS_BASEMENT_FLOOR_Y);
    pushUVFloor(0.92, 3.32, -6.30, 6.30, BS_BASEMENT_FLOOR_Y);
    pushUVFloor(-0.92, 0.92, -6.30, 4.02, BS_BASEMENT_FLOOR_Y);
  } else {
    pushUVBox(-3.32, 3.32, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_FLOOR_Y, -6.34, 6.34, imats.basementFloor, 5);
    pushUVFloor(-3.32, 3.32, -6.30, 6.30, BS_BASEMENT_FLOOR_Y);
  }

  // Exposed dark timber ceiling joists across cellar ceiling (y = 1.54 .. 1.66)
  for (const jv of [-4.6, -2.4, -0.2, 2.0, 4.2]) {
    // Keep joists clear of basement stairwell cutout (u > 1.72, v in [1.70, 5.00])
    const maxU = jv >= 1.5 && jv <= 5.2 ? 1.72 : 3.28;
    pushUVBox(-3.28, maxU, BS_BASEMENT_CEIL_Y - 0.13, BS_BASEMENT_CEIL_Y, jv - 0.08, jv + 0.08, imats.wainscot, 4, true);
  }
  // Brick support column near center-front of cellar (strictly clear of archway corridor v in [-1.95, -0.25] & tunnel!)
  const pierU = -1.60;
  const pierV = 1.15;
  pushUVBox(pierU - 0.22, pierU + 0.22, BS_BASEMENT_FLOOR_Y, BS_BASEMENT_CEIL_Y, pierV - 0.22, pierV + 0.22, mats.darkBrick, 4, true);
  pushUVCollider(pierU - 0.25, pierU + 0.25, pierV - 0.25, pierV + 0.25, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_CEIL_Y);

  // Cast-iron steam boiler & copper pipes (alternating houses, tucked in front-left corner clear of archway & bay window)
  if (houseHash % 2 === 0) {
    const bU = -2.42;
    const bV = -4.55;
    pushUVBox(bU - 0.56, bU + 0.56, BS_BASEMENT_FLOOR_Y, BS_BASEMENT_FLOOR_Y + 1.38, bV - 0.56, bV + 0.56, mats.rustedIron, 4, true);
    // Brass pressure dial & firebox door trim
    pushUVBox(bU + 0.55, bU + 0.62, BS_BASEMENT_FLOOR_Y + 0.24, BS_BASEMENT_FLOOR_Y + 0.72, bV - 0.24, bV + 0.24, mats.agedBrass, 2);
    pushUVBox(bU - 0.14, bU + 0.14, BS_BASEMENT_FLOOR_Y + 1.38, BS_BASEMENT_CEIL_Y, bV - 0.14, bV + 0.14, mats.rustedIron, 2, true);
    // Horizontal overhead steam header pipe
    pushUVBox(bU - 0.06, 1.50, BS_BASEMENT_CEIL_Y - 0.24, BS_BASEMENT_CEIL_Y - 0.14, bV - 0.06, bV + 0.06, mats.agedBrass, 3);
    pushUVCollider(bU - 0.62, bU + 0.62, bV - 0.62, bV + 0.62, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_CEIL_Y);
  } else {
    // Oak wine rack & stacked vintage crates tucked cleanly in front-left corner
    const wU = -2.68;
    const wV = -4.50;
    pushUVBox(wU - 0.42, wU + 0.42, BS_BASEMENT_FLOOR_Y, BS_BASEMENT_FLOOR_Y + 1.56, wV - 1.05, wV + 1.05, imats.wainscot, 4, true);
    for (let s = 0; s < 3; s++) {
      const sy = BS_BASEMENT_FLOOR_Y + 0.34 + s * 0.44;
      pushUVBox(wU - 0.28, wU + 0.32, sy, sy + 0.18, wV - 0.90, wV + 0.90, imats.velvetEmerald, 3);
    }
    pushUVCollider(wU - 0.48, wU + 0.48, wV - 1.12, wV + 1.12, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_CEIL_Y);
  }

  // Stacked storage shelves / steamer trunk along rear-left basement wall (clear of west gallery if present)
  if (!p.hasWestGalleryEntry) {
    const trU = -2.55;
    const trV = 4.65;
    pushUVBox(trU - 0.46, trU + 0.46, BS_BASEMENT_FLOOR_Y, BS_BASEMENT_FLOOR_Y + 0.66, trV - 0.78, trV + 0.78, mats.mahoganyWood, 3, true);
    pushUVBox(trU - 0.48, trU + 0.48, BS_BASEMENT_FLOOR_Y + 0.66, BS_BASEMENT_FLOOR_Y + 0.72, trV - 0.80, trV + 0.80, mats.agedBrass, 2);
    pushUVCollider(trU - 0.52, trU + 0.52, trV - 0.84, trV + 0.84, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_FLOOR_Y + 0.9);
  }

  // Swung-open rear garden basement door tucked inside +u jamb (+2cm floor undercut, clear of opening u in [1.10, 2.46])
  pushIntBox(
    0.07,
    2.02,
    1.04,
    uToX(2.48),
    BS_BASEMENT_FLOOR_Y + 1.03,
    vToZ(5.76),
    mats.storefrontWoodDark,
    3,
    0,
    -doorSide * inZ * 0.18,
    0,
    true
  );

  // Dim caged cellar bulb (every second house so neighboring basements share moody overlapping pools of shadow)
  if (p.hasBasementLamp) {
    const lampX = uToX(-0.35);
    const lampZ = vToZ(-1.05);
    pushIntBox(0.04, 0.18, 0.04, lampX, BS_BASEMENT_CEIL_Y - 0.09, lampZ, mats.rustedIron, 2);
    pushIntBox(0.16, 0.16, 0.16, lampX, BS_BASEMENT_CEIL_Y - 0.24, lampZ, imats.dimBulb, 2);
    lightSpecs.push({
      x: lampX,
      y: BS_BASEMENT_CEIL_Y - 0.28,
      z: lampZ,
      dx: doorSide * 0.16,
      dy: -0.97,
      dz: inZ * 0.14,
      innerDeg: 36,
      outerDeg: 78,
      range: 11.2,
      color: 0xff943b,
      intensity: 0.12,
      floorMinY: BS_BASEMENT_SLAB_BOT,
      floorMaxY: BS_BASEMENT_CEIL_Y + 0.2,
    });
  }

  // =========================================================================
  // 2. STRUCTURAL FLOOR SLABS WITH STAIRWELL CUTOUTS + HARDWOOD FINISH
  // =========================================================================
  const buildFloorSlabWithCutout = (
    slabBotY: number,
    slabTopY: number,
    floorY: number,
    cutV0: number,
    cutV1: number
  ) => {
    const cutU0 = 1.74;
    const rects: Array<[number, number, number, number]> = [
      [-3.30, cutU0, -6.32, 6.32],
      [cutU0, 3.30, -6.32, cutV0],
      [cutU0, 3.30, cutV1, 6.32],
    ];
    for (let i = 0; i < rects.length; i++) {
      const [ru0, ru1, rv0, rv1] = rects[i];
      if (rv1 - rv0 < 0.04) continue;
      // Structural floor slab in extGroup + staticCasters (blocks moonlight & cone light between floors!)
      const x0 = uToX(ru0);
      const x1 = uToX(ru1);
      const z0 = vToZ(rv0);
      const z1 = vToZ(rv1);
      const bw = Math.abs(x1 - x0);
      const bh = slabTopY - slabBotY;
      const bd = Math.abs(z1 - z0);
      const mx = (x0 + x1) * 0.5;
      const my = (slabBotY + slabTopY) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const sGeo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 6);
      bctx.tmpExtGeos.push(sGeo);
      const sMesh = new THREE.Mesh(sGeo, imats.plasterCream);
      sMesh.position.set(mx, my, mz);
      bctx.extGroup.add(sMesh);
      bctx.pushStaticBoxCaster(bctx.staticCasters, cx, cz, rotSteps, mx, my, mz, bw, bh, bd);
      // Warm walnut hardwood flooring finish (+2cm above slab, zero coplanar!)
      pushUVBox(ru0 + 0.01, ru1 - 0.01, slabTopY, floorY, rv0 + 0.01, rv1 - 0.01, imats.hardwood, 5);
      pushUVFloor(ru0, ru1, rv0, rv1, floorY);
    }
  };

  // Parlor slab (cutout v in [+1.60, +4.80] for Basement Stairwell, entered from open rear landing v >= +4.80!)
  buildFloorSlabWithCutout(BS_BASEMENT_CEIL_Y, BS_F1_SLAB_TOP, BS_F1_FLOOR_Y, 1.60, 4.80);
  // Floor 2 slab (cutout v in [-3.10, +1.65] for Flight 1 -> 2)
  buildFloorSlabWithCutout(BS_F1_CEIL_Y, BS_F2_SLAB_TOP, BS_F2_FLOOR_Y, -3.10, 1.65);
  // Floor 3 slab (only on tall 3-floor brownstones, cutout v in [-3.10, +1.45] for Flight 2 -> 3)
  if (numFloors === 3) {
    buildFloorSlabWithCutout(BS_F2_CEIL_3F, BS_F3_SLAB_TOP, BS_F3_FLOOR_Y, -3.10, 1.45);
  }

  // Ceiling plaster soffit on top floor
  const topCeilY = numFloors === 3 ? BS_F3_CEIL_Y : BS_F2_CEIL_2F;
  pushUVBox(-3.30, 3.30, topCeilY - 0.04, topCeilY, -6.32, 6.32, imats.plasterCream, 6);

  // =========================================================================
  // 3. INTERNAL WOODEN STAIRCASES & MAHOGANY BALUSTRADES
  // =========================================================================
  const buildInternalStairFlight = (
    vLow: number,
    vHigh: number,
    yLow: number,
    yHigh: number,
    stepCount: number,
    addInnerRail = true
  ) => {
    const uMin = 1.78;
    const uMax = 3.26;
    const uMid = (uMin + uMax) * 0.5;
    const stairW = uMax - uMin;
    const xMid = uToX(uMid);
    const zLow = vToZ(vLow);
    const zHigh = vToZ(vHigh);
    const run = Math.abs(vHigh - vLow);
    const rise = yHigh - yLow;
    const diagLen = Math.hypot(run, rise);
    const slopeAng = Math.atan2(rise, run);
    // Rotation around X: positive zHigh > zLow means tilting up toward +Z -> rotX = -slopeAng
    const zDir = zHigh > zLow ? 1 : -1;
    const rotX = -zDir * slopeAng;
    const zMid = (zLow + zHigh) * 0.5;
    const yMid = (yLow + yHigh) * 0.5;

    // Inclined walnut carriage stringers & under-carriage soffit (casts stair shadow!)
    pushIntBox(stairW, 0.16, diagLen, xMid, yMid - 0.10, zMid, imats.wainscot, 4, rotX, 0, 0, true);

    // Solid mahogany treads with slight nosing
    const treadD = run / stepCount;
    for (let si = 0; si < stepCount; si++) {
      const t = (si + 0.5) / stepCount;
      const tz = THREE.MathUtils.lerp(zLow, zHigh, t);
      const ty = THREE.MathUtils.lerp(yLow, yHigh, t);
      pushIntBox(stairW - 0.04, 0.055, treadD + 0.04, xMid, ty - 0.025, tz, imats.hardwood, 3);
      // Crimson stair runner carpet strip down center of wooden treads
      pushIntBox(0.76, 0.016, treadD + 0.02, xMid, ty + 0.008, tz, velvetPrimary, 3);
    }

    // Sloped mahogany handrail + turned balusters + carved newel post on inner side (u = 1.80)
    if (addInnerRail) {
      const railX = uToX(1.80);
      pushIntBox(0.075, 0.075, diagLen, railX, yMid + 0.90, zMid, mats.mahoganyWood, 3, rotX, 0, 0, true);
      const nPosts = 6;
      for (let pi = 0; pi <= nPosts; pi++) {
        const pt = pi / nPosts;
        const pz = THREE.MathUtils.lerp(zLow, zHigh, pt);
        const py = THREE.MathUtils.lerp(yLow, yHigh, pt);
        const pw = pi === 0 || pi === nPosts ? 0.10 : 0.04;
        pushIntBox(pw, 0.92, pw, railX, py + 0.45, pz, mats.mahoganyWood, 2, 0, 0, 0, pi === 0 || pi === nPosts);
      }
      // Slim handrail collider along inner edge so player stays cleanly on the steps
      const colMinZ = Math.min(zLow, zHigh) + 0.18;
      const colMaxZ = Math.max(zLow, zHigh) - 0.18;
      if (colMaxZ > colMinZ) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            railX,
            (colMinZ + colMaxZ) * 0.5,
            0.04,
            (colMaxZ - colMinZ) * 0.5,
            yHigh + 0.85,
            yLow + 0.05
          )
        );
      }
    }

    // Walkable stair ramp registration
    stairs.push({
      minX: Math.min(uToX(uMin), uToX(uMax)),
      maxX: Math.max(uToX(uMin), uToX(uMax)),
      minZ: Math.min(zLow, zHigh),
      maxZ: Math.max(zLow, zHigh),
      axis: 'z',
      dir: zHigh > zLow ? 1 : -1,
      yLow,
      yHigh,
    });
  };

  const buildBalustradeSpan = (
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    floorY: number
  ) => {
    const x0 = uToX(u0);
    const x1 = uToX(u1);
    const z0 = vToZ(v0);
    const z1 = vToZ(v1);
    const alongX = Math.abs(z1 - z0) < 0.02;
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    if (len < 0.12) return;
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    pushIntBox(
      alongX ? len : 0.075,
      0.07,
      alongX ? 0.075 : len,
      mx,
      floorY + 0.90,
      mz,
      mats.mahoganyWood,
      3,
      0,
      0,
      0,
      true
    );
    pushIntBox(
      alongX ? len : 0.055,
      0.05,
      alongX ? 0.055 : len,
      mx,
      floorY + 0.08,
      mz,
      imats.wainscot,
      3
    );
    const nBal = Math.max(2, Math.round(len / 0.34));
    for (let bi = 0; bi <= nBal; bi++) {
      const t = bi / nBal;
      const bxP = THREE.MathUtils.lerp(x0, x1, t);
      const bzP = THREE.MathUtils.lerp(z0, z1, t);
      const pw = bi === 0 || bi === nBal ? 0.095 : 0.036;
      pushIntBox(pw, 0.86, pw, bxP, floorY + 0.45, bzP, mats.mahoganyWood, 2, 0, 0, 0, bi === 0 || bi === nBal);
    }
    colliders.push(
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        mx,
        mz,
        alongX ? len * 0.5 : 0.04,
        alongX ? 0.04 : len * 0.5,
        floorY + 1.15,
        floorY - 0.06
      )
    );
  };

  // Basement Stair (reversed for unobstructed access!):
  // Top opens onto the spacious rear Parlor landing (v = +4.80, y = 1.84) and descends forward into the basement (v = +1.70, y = -0.56)
  buildInternalStairFlight(1.70, 4.80, BS_BASEMENT_FLOOR_Y, BS_F1_FLOOR_Y, 12, true);
  // Parlor-floor balustrade guarding the basement stairwell opening (left side u=1.76 + front cap v=1.60; rear v=4.80 open!)
  buildBalustradeSpan(1.76, 1.60, 1.76, 4.80, BS_F1_FLOOR_Y);
  buildBalustradeSpan(1.76, 1.60, 3.26, 1.60, BS_F1_FLOOR_Y);
  // Under-stair cellar backing panel under upper end of basement stairs (clears stair riders by >0.5m while guiding rear-door traffic into basement)
  pushUVBox(1.76, 3.28, BS_BASEMENT_FLOOR_Y, BS_BASEMENT_FLOOR_Y + 1.90, 4.45, 4.55, imats.wainscot, 4, true);
  pushUVCollider(1.76, 3.28, 4.43, 4.57, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_FLOOR_Y + 1.56);

  // Flight 1 -> 2: Parlor (v = -3.00, y = 1.84) ascending to Floor 2 (v = +1.60, y = 4.84)
  buildInternalStairFlight(-3.00, 1.60, BS_F1_FLOOR_Y, BS_F2_FLOOR_Y, 14, true);
  // Under-stair wainscoting side enclosure under lower portion of Flight 1->2 (strictly outside stair chute)
  pushUVBox(1.72, 1.80, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 1.48, -1.65, 0.25, imats.wainscot, 4, true);
  pushUVCollider(1.71, 1.81, -1.65, 0.25, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 1.55);

  if (numFloors === 3) {
    // Flight 2 -> 3: Floor 2 (v = -3.00, y = 4.84) ascending to Floor 3 (v = +1.40, y = 7.64)
    buildInternalStairFlight(-3.00, 1.40, BS_F2_FLOOR_Y, BS_F3_FLOOR_Y, 13, true);
    // Floor 3 top stairwell guard rail (left side u=1.76 + front cap v=-3.10; rear v=1.45 open!)
    buildBalustradeSpan(1.76, -3.10, 1.76, 1.45, BS_F3_FLOOR_Y);
    buildBalustradeSpan(1.76, -3.10, 3.26, -3.10, BS_F3_FLOOR_Y);
  } else {
    // 2-Floor house: Floor 2 stairwell guard rail (left side u=1.76 + front cap v=-3.10; rear v=1.65 open!)
    buildBalustradeSpan(1.76, -3.10, 1.76, 1.65, BS_F2_FLOOR_Y);
    buildBalustradeSpan(1.76, -3.10, 3.26, -3.10, BS_F2_FLOOR_Y);
  }

  // =========================================================================
  // 4. INTERIOR WALL LINERS, WAINSCOTING & FLOOR 1: GRAND PARLOR & DINING ROOM
  // =========================================================================
  const addRoomWallLiners = (floorY: number, ceilY: number, withWainscot: boolean) => {
    const wainH = 0.88;
    for (const sgn of [-1, 1] as const) {
      const uIn = sgn * 3.265;
      const uOut = sgn * 3.288;
      if (withWainscot) {
        pushUVBox(Math.min(uIn, uOut), Math.max(uIn, uOut), floorY, floorY + wainH, -6.28, 6.28, imats.wainscot, 5);
        pushUVBox(Math.min(uIn, uOut), Math.max(uIn, uOut), floorY + wainH, ceilY - 0.05, -6.28, 6.28, plasterMat, 6);
        // Chair rail & crown molding
        pushUVBox(
          sgn > 0 ? 3.23 : -3.285,
          sgn > 0 ? 3.285 : -3.23,
          floorY + wainH - 0.03,
          floorY + wainH + 0.04,
          -6.28,
          6.28,
          mats.mahoganyWood,
          4
        );
      } else {
        pushUVBox(Math.min(uIn, uOut), Math.max(uIn, uOut), floorY + 0.14, ceilY - 0.05, -6.28, 6.28, plasterMat, 6);
        pushUVBox(Math.min(uIn, uOut), Math.max(uIn, uOut), floorY, floorY + 0.14, -6.28, 6.28, imats.wainscot, 4);
      }
    }
  };

  addRoomWallLiners(BS_F1_FLOOR_Y, BS_F1_CEIL_Y, true);

  // Swung-open mahogany double parlor entrance doors tucked inside front foyer jambs (+2cm floor undercut, if front stoop exists)
  if (!p.overlapsSouthSubway) {
    pushIntBox(
      0.07,
      2.24,
      0.72,
      uToX(2.58),
      BS_F1_FLOOR_Y + 1.14,
      vToZ(-5.90),
      mats.mahoganyWood,
      3,
      0,
      doorSide * inZ * 0.22,
      0,
      true
    );
    pushIntBox(
      0.07,
      2.24,
      0.72,
      uToX(0.98),
      BS_F1_FLOOR_Y + 1.14,
      vToZ(-5.90),
      mats.mahoganyWood,
      3,
      0,
      -doorSide * inZ * 0.24,
      0,
      true
    );
  }

  // Carved Bay Window Seat inside Front Parlor bay alcove (when hasBay)
  if (p.hasBay) {
    pushUVBox(-2.52, -0.36, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.44, -6.34 - p.bayProj + 0.28, -6.30, imats.wainscot, 4, true);
    pushUVBox(-2.44, -0.44, BS_F1_FLOOR_Y + 0.44, BS_F1_FLOOR_Y + 0.50, -6.34 - p.bayProj + 0.32, -6.34, velvetPrimary, 3);
    pushUVCollider(-2.56, -0.32, -6.36 - p.bayProj + 0.26, -6.28, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 0.7);
  }

  // Decorative Parlor / Dining Room Arched Partition Piers at v = +0.55 (wide 4.0m open parlor arch!)
  pushUVBox(-3.28, -2.52, BS_F1_FLOOR_Y, BS_F1_CEIL_Y, 0.42, 0.68, imats.wainscot, 4, true);
  pushUVBox(1.48, 1.72, BS_F1_FLOOR_Y, BS_F1_CEIL_Y, 0.42, 0.68, imats.wainscot, 4, true);
  pushUVBox(-2.52, 1.48, BS_F1_CEIL_Y - 0.46, BS_F1_CEIL_Y, 0.42, 0.68, imats.wainscot, 4, true);
  pushUVCollider(-3.28, -2.50, 0.40, 0.70, BS_F1_FLOOR_Y - 0.05, BS_F1_CEIL_Y);
  pushUVCollider(1.46, 1.72, 0.40, 0.70, BS_F1_FLOOR_Y - 0.05, BS_F1_CEIL_Y);

  // Carved Marble Fireplace & Gilded Mirror on -doorSide parlor wall (u = -3.02, v = -2.35)
  const fpV = -2.35;
  pushUVBox(-3.26, -2.82, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 1.24, fpV - 0.96, fpV - 0.50, imats.marbleHearth, 3, true);
  pushUVBox(-3.26, -2.82, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 1.24, fpV + 0.50, fpV + 0.96, imats.marbleHearth, 3, true);
  pushUVBox(-3.26, -2.82, BS_F1_FLOOR_Y + 0.86, BS_F1_FLOOR_Y + 1.24, fpV - 0.50, fpV + 0.50, imats.marbleHearth, 3, true);
  pushUVBox(-3.26, -2.72, BS_F1_FLOOR_Y + 1.24, BS_F1_FLOOR_Y + 1.34, fpV - 1.08, fpV + 1.08, imats.marbleHearth, 4, true);
  // Hearth slab, dark firebox back, brass fender & framed gilded mirror above mantel
  pushUVBox(-3.26, -2.54, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.05, fpV - 1.06, fpV + 1.06, imats.marbleHearth, 3);
  pushUVBox(-3.26, -3.14, BS_F1_FLOOR_Y + 0.05, BS_F1_FLOOR_Y + 0.86, fpV - 0.50, fpV + 0.50, mats.sootConcrete, 2);
  pushUVBox(-2.90, -2.82, BS_F1_FLOOR_Y + 0.05, BS_F1_FLOOR_Y + 0.22, fpV - 0.54, fpV + 0.54, mats.agedBrass, 2);
  pushUVBox(-3.24, -3.14, BS_F1_FLOOR_Y + 1.46, BS_F1_FLOOR_Y + 2.48, fpV - 0.68, fpV + 0.68, mats.agedBrass, 3);
  pushUVBox(-3.16, -3.12, BS_F1_FLOOR_Y + 1.54, BS_F1_FLOOR_Y + 2.40, fpV - 0.58, fpV + 0.58, imats.glass, 2);
  // Chimney breast rising to ceiling
  pushUVBox(-3.28, -2.96, BS_F1_FLOOR_Y + 1.34, BS_F1_CEIL_Y, fpV - 0.92, fpV + 0.92, plasterMat, 4, true);
  pushUVCollider(-3.28, -2.72, fpV - 1.06, fpV + 1.06, BS_F1_FLOOR_Y - 0.05, BS_F1_CEIL_Y);

  // Parlor Oriental Rug
  pushUVBox(-2.45, 0.45, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.018, -4.15, -0.75, velvetPrimary, 4);

  // Chesterfield Velvet Sofa facing fireplace (u = -0.35, v = -2.35; leaves 1.65m wide hallway beside stairs!)
  const sofaU = -0.35;
  pushUVBox(sofaU - 0.42, sofaU + 0.42, BS_F1_FLOOR_Y + 0.14, BS_F1_FLOOR_Y + 0.46, fpV - 1.06, fpV + 1.06, velvetPrimary, 3, true);
  pushUVBox(sofaU + 0.22, sofaU + 0.44, BS_F1_FLOOR_Y + 0.46, BS_F1_FLOOR_Y + 0.90, fpV - 1.06, fpV + 1.06, velvetPrimary, 3, true);
  for (const aSgn of [-1, 1] as const) {
    pushUVBox(sofaU - 0.42, sofaU + 0.44, BS_F1_FLOOR_Y + 0.44, BS_F1_FLOOR_Y + 0.72, fpV + aSgn * 0.94 - 0.12, fpV + aSgn * 0.94 + 0.12, velvetPrimary, 2, true);
  }
  for (const lu of [-0.34, 0.34]) {
    for (const lv of [-0.94, 0.94]) {
      pushUVBox(sofaU + lu - 0.04, sofaU + lu + 0.04, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.14, fpV + lv - 0.04, fpV + lv + 0.04, mats.mahoganyWood, 2);
    }
  }
  pushUVCollider(sofaU - 0.46, sofaU + 0.46, fpV - 1.10, fpV + 1.10, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 1.05);

  // Carved Mahogany Coffee Table between sofa & fireplace (u = -1.45, v = -2.35)
  const cofU = -1.45;
  pushUVBox(cofU - 0.30, cofU + 0.30, BS_F1_FLOOR_Y + 0.42, BS_F1_FLOOR_Y + 0.48, fpV - 0.62, fpV + 0.62, mats.mahoganyWood, 3, true);
  for (const lu of [-0.24, 0.24]) {
    for (const lv of [-0.52, 0.52]) {
      pushUVBox(cofU + lu - 0.035, cofU + lu + 0.035, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.42, fpV + lv - 0.035, fpV + lv + 0.035, mats.mahoganyWood, 2, true);
    }
  }
  // Brass tea tray & candlesticks on coffee table
  pushUVBox(cofU - 0.15, cofU + 0.15, BS_F1_FLOOR_Y + 0.48, BS_F1_FLOOR_Y + 0.51, fpV - 0.24, fpV + 0.24, mats.agedBrass, 2);
  pushUVBox(cofU - 0.05, cofU + 0.05, BS_F1_FLOOR_Y + 0.51, BS_F1_FLOOR_Y + 0.68, fpV - 0.05, fpV + 0.05, mats.agedBrass, 2);
  pushUVCollider(cofU - 0.34, cofU + 0.34, fpV - 0.66, fpV + 0.66, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 0.72);

  // Wingback Reading Armchair near front bay (u = -1.55, v = -4.55)
  const armU = -1.55;
  const armV = -4.55;
  pushUVBox(armU - 0.40, armU + 0.40, BS_F1_FLOOR_Y + 0.12, BS_F1_FLOOR_Y + 0.44, armV - 0.38, armV + 0.38, velvetAccent, 3, true);
  pushUVBox(armU - 0.40, armU + 0.40, BS_F1_FLOOR_Y + 0.44, BS_F1_FLOOR_Y + 1.02, armV - 0.38, armV - 0.20, velvetAccent, 3, true);
  for (const aSgn of [-1, 1] as const) {
    pushUVBox(armU + aSgn * 0.32 - 0.08, armU + aSgn * 0.32 + 0.08, BS_F1_FLOOR_Y + 0.44, BS_F1_FLOOR_Y + 0.72, armV - 0.36, armV + 0.36, velvetAccent, 2, true);
  }
  pushUVCollider(armU - 0.44, armU + 0.44, armV - 0.42, armV + 0.42, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 1.1);

  // Tall Mahogany Grandfather Clock in Front Parlor (u = +0.52, v = -5.92, clear of front door!)
  const clkU = 0.52;
  const clkV = -5.92;
  pushUVBox(clkU - 0.24, clkU + 0.24, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 2.18, clkV - 0.20, clkV + 0.20, mats.mahoganyWood, 3, true);
  pushUVBox(clkU - 0.17, clkU + 0.17, BS_F1_FLOOR_Y + 1.68, BS_F1_FLOOR_Y + 2.02, clkV + 0.18, clkV + 0.22, imats.linen, 2);
  pushUVBox(clkU - 0.12, clkU + 0.12, BS_F1_FLOOR_Y + 0.62, BS_F1_FLOOR_Y + 1.50, clkV + 0.18, clkV + 0.22, mats.agedBrass, 2);
  pushUVCollider(clkU - 0.28, clkU + 0.28, clkV - 0.24, clkV + 0.24, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 2.25);

  // Upright Parlor Piano OR Glass-Fronted China Curio Cabinet against -doorSide wall (v = -0.35)
  if (houseHash % 2 === 0) {
    // Upright Mahogany Parlor Piano with ivory keybed & piano bench
    const pV = -0.38;
    pushUVBox(-3.24, -2.58, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 1.32, pV - 0.72, pV + 0.72, mats.mahoganyWood, 4, true);
    pushUVBox(-2.58, -2.26, BS_F1_FLOOR_Y + 0.68, BS_F1_FLOOR_Y + 0.78, pV - 0.68, pV + 0.68, mats.mahoganyWood, 3, true);
    pushUVBox(-2.54, -2.30, BS_F1_FLOOR_Y + 0.78, BS_F1_FLOOR_Y + 0.82, pV - 0.60, pV + 0.60, imats.linen, 2);
    // Piano bench
    pushUVBox(-2.06, -1.68, BS_F1_FLOOR_Y + 0.44, BS_F1_FLOOR_Y + 0.50, pV - 0.42, pV + 0.42, mats.mahoganyWood, 2, true);
    pushUVCollider(-3.26, -1.64, pV - 0.76, pV + 0.76, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 1.40);
  } else {
    // Mahogany Curio / Bookcase Cabinet
    const cV = -0.38;
    pushUVBox(-3.24, -2.74, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 2.15, cV - 0.76, cV + 0.76, imats.wainscot, 4, true);
    for (let s = 0; s < 4; s++) {
      const sy = BS_F1_FLOOR_Y + 0.36 + s * 0.44;
      pushUVBox(-3.04, -2.78, sy, sy + 0.24, cV - 0.64, cV + 0.64, s % 2 === 0 ? imats.bookGold : imats.bookRed, 2);
    }
    pushUVCollider(-3.26, -2.70, cV - 0.80, cV + 0.80, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 2.20);
  }

  // Formal Rear Dining Room (v in [+1.2, +5.8], u in [-3.2, +1.5])
  const dinU = -0.85;
  const dinV = 3.55;
  pushUVBox(-2.48, 0.92, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.018, 1.75, 5.35, velvetAccent, 4);
  // Long Mahogany Dining Table with twin carved pedestals & linen runner
  pushUVBox(dinU - 0.58, dinU + 0.58, BS_F1_FLOOR_Y + 0.74, BS_F1_FLOOR_Y + 0.81, dinV - 1.18, dinV + 1.18, mats.mahoganyWood, 4, true);
  pushUVBox(dinU - 0.22, dinU + 0.22, BS_F1_FLOOR_Y + 0.81, BS_F1_FLOOR_Y + 0.825, dinV - 1.06, dinV + 1.06, imats.linen, 3);
  // Twin brass candelabrum centerpiece
  pushUVBox(dinU - 0.06, dinU + 0.06, BS_F1_FLOOR_Y + 0.82, BS_F1_FLOOR_Y + 1.12, dinV - 0.06, dinV + 0.06, mats.agedBrass, 2, true);
  pushUVBox(dinU - 0.16, dinU + 0.16, BS_F1_FLOOR_Y + 1.02, BS_F1_FLOOR_Y + 1.06, dinV - 0.03, dinV + 0.03, mats.agedBrass, 2);
  for (const pv of [-0.66, 0.66]) {
    pushUVBox(dinU - 0.14, dinU + 0.14, BS_F1_FLOOR_Y + 0.08, BS_F1_FLOOR_Y + 0.74, dinV + pv - 0.14, dinV + pv + 0.14, mats.mahoganyWood, 2, true);
    pushUVBox(dinU - 0.34, dinU + 0.34, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.08, dinV + pv - 0.22, dinV + pv + 0.22, mats.mahoganyWood, 2);
  }
  // 4 High-Back Dining Chairs (2 each side, casting crisp chair-back shadows!)
  for (const sgn of [-1, 1] as const) {
    for (const cv of [-0.58, 0.58]) {
      const cu = dinU + sgn * 0.76;
      const czv = dinV + cv;
      pushUVBox(cu - 0.22, cu + 0.22, BS_F1_FLOOR_Y + 0.44, BS_F1_FLOOR_Y + 0.50, czv - 0.22, czv + 0.22, velvetPrimary, 2, true);
      pushUVBox(
        cu + sgn * 0.18 - 0.04,
        cu + sgn * 0.18 + 0.04,
        BS_F1_FLOOR_Y,
        BS_F1_FLOOR_Y + 1.02,
        czv - 0.22,
        czv + 0.22,
        mats.mahoganyWood,
        2,
        true
      );
      pushUVBox(cu - sgn * 0.18 - 0.03, cu - sgn * 0.18 + 0.03, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.44, czv - 0.19, czv - 0.13, mats.mahoganyWood, 2);
      pushUVBox(cu - sgn * 0.18 - 0.03, cu - sgn * 0.18 + 0.03, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.44, czv + 0.13, czv + 0.19, mats.mahoganyWood, 2);
    }
  }
  pushUVCollider(dinU - 1.00, dinU + 1.00, dinV - 1.22, dinV + 1.22, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 1.15);

  // Mahogany Sideboard / Credenza against -doorSide dining wall (u = -2.96, v = +3.55)
  pushUVBox(-3.24, -2.66, BS_F1_FLOOR_Y, BS_F1_FLOOR_Y + 0.92, dinV - 1.10, dinV + 1.10, imats.wainscot, 4, true);
  pushUVBox(-3.24, -2.62, BS_F1_FLOOR_Y + 0.92, BS_F1_FLOOR_Y + 0.97, dinV - 1.14, dinV + 1.14, imats.marbleHearth, 3);
  pushUVBox(-2.96, -2.84, BS_F1_FLOOR_Y + 0.97, BS_F1_FLOOR_Y + 1.26, dinV - 0.40, dinV - 0.28, mats.agedBrass, 2);
  pushUVCollider(-3.26, -2.62, dinV - 1.14, dinV + 1.14, BS_F1_FLOOR_Y - 0.05, BS_F1_FLOOR_Y + 1.30);

  // Brass Parlor Chandelier (very dim warm light casting shadows off sofa, coffee table, fireplace & dining table!)
  const f1LampX = uToX(-0.75);
  const f1LampZ = vToZ(-1.65);
  pushIntBox(0.04, 0.44, 0.04, f1LampX, BS_F1_CEIL_Y - 0.22, f1LampZ, mats.agedBrass, 2);
  pushIntBox(0.56, 0.05, 0.56, f1LampX, BS_F1_CEIL_Y - 0.46, f1LampZ, mats.agedBrass, 2, 0, Math.PI / 4, 0, true);
  pushIntBox(0.20, 0.16, 0.20, f1LampX, BS_F1_CEIL_Y - 0.54, f1LampZ, imats.dimBulb, 2);
  lightSpecs.push({
    x: f1LampX,
    y: BS_F1_CEIL_Y - 0.56,
    z: f1LampZ,
    dx: -doorSide * 0.10,
    dy: -0.96,
    dz: inZ * 0.26,
    innerDeg: 34,
    outerDeg: 76,
    range: 11.5,
    color: 0xffa64c,
    intensity: 0.15,
    floorMinY: BS_F1_SLAB_TOP - 0.1,
    floorMaxY: BS_F1_CEIL_Y + 0.2,
  });

  // =========================================================================
  // 5. FLOOR 2: MASTER BEDROOM SUITE & LIBRARY STUDY (y = 4.84 .. f2CeilY)
  // =========================================================================
  addRoomWallLiners(BS_F2_FLOOR_Y, f2CeilY, false);

  // Interior Bedroom/Study Partition Wall at v = +0.55 with wide 1.78m open doorway (u in [-0.25, +1.53])
  pushUVBox(-3.28, -0.28, BS_F2_FLOOR_Y, f2CeilY, 0.46, 0.64, plasterMat, 5, true);
  pushUVBox(-0.28, 1.54, BS_F2_FLOOR_Y + 2.18, f2CeilY, 0.46, 0.64, plasterMat, 4, true);
  pushUVBox(1.54, 1.74, BS_F2_FLOOR_Y, f2CeilY, 0.46, 0.64, plasterMat, 4, true);
  pushUVCollider(-3.28, -0.26, 0.44, 0.66, BS_F2_FLOOR_Y - 0.05, f2CeilY);

  // Front Master Bedroom: Four-Poster Mahogany Canopy Bed (u = -2.02, v = -2.60)
  const bedU = -2.02;
  const bedV = -2.60;
  pushUVBox(-2.95, 0.55, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 0.018, -4.35, -0.85, velvetPrimary, 4);
  // Mattress, mahogany base & velvet bedspread
  pushUVBox(bedU - 1.12, bedU + 1.02, BS_F2_FLOOR_Y + 0.16, BS_F2_FLOOR_Y + 0.42, bedV - 0.88, bedV + 0.88, mats.mahoganyWood, 3, true);
  pushUVBox(bedU - 1.06, bedU + 0.96, BS_F2_FLOOR_Y + 0.42, BS_F2_FLOOR_Y + 0.64, bedV - 0.82, bedV + 0.82, imats.linen, 3);
  pushUVBox(bedU - 0.46, bedU + 0.98, BS_F2_FLOOR_Y + 0.60, BS_F2_FLOOR_Y + 0.68, bedV - 0.84, bedV + 0.84, velvetPrimary, 3);
  // Pillows & tall headboard against -doorSide wall
  pushUVBox(bedU - 1.02, bedU - 0.56, BS_F2_FLOOR_Y + 0.64, BS_F2_FLOOR_Y + 0.78, bedV - 0.66, bedV - 0.08, imats.linen, 2);
  pushUVBox(bedU - 1.02, bedU - 0.56, BS_F2_FLOOR_Y + 0.64, BS_F2_FLOOR_Y + 0.78, bedV + 0.08, bedV + 0.66, imats.linen, 2);
  pushUVBox(bedU - 1.18, bedU - 1.08, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 1.48, bedV - 0.92, bedV + 0.92, mats.mahoganyWood, 3, true);
  // 4 Tall Carved Canopy Posts + Overhead Tester Frame (casts dramatic vertical shadows!)
  for (const pu of [-1.14, 1.00]) {
    for (const pv of [-0.88, 0.88]) {
      pushUVBox(bedU + pu - 0.045, bedU + pu + 0.045, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 2.02, bedV + pv - 0.045, bedV + pv + 0.045, mats.mahoganyWood, 2, true);
    }
  }
  pushUVBox(bedU - 1.18, bedU + 1.04, BS_F2_FLOOR_Y + 1.96, BS_F2_FLOOR_Y + 2.04, bedV - 0.92, bedV - 0.84, mats.mahoganyWood, 3, true);
  pushUVBox(bedU - 1.18, bedU + 1.04, BS_F2_FLOOR_Y + 1.96, BS_F2_FLOOR_Y + 2.04, bedV + 0.84, bedV + 0.92, mats.mahoganyWood, 3, true);
  pushUVBox(bedU + 0.96, bedU + 1.04, BS_F2_FLOOR_Y + 1.96, BS_F2_FLOOR_Y + 2.04, bedV - 0.84, bedV + 0.84, mats.mahoganyWood, 3, true);
  pushUVCollider(bedU - 1.20, bedU + 1.06, bedV - 0.94, bedV + 0.94, BS_F2_FLOOR_Y - 0.05, BS_F2_FLOOR_Y + 2.10);

  // Pair of Bedside Nightstands with small brass lamps
  for (const nsSgn of [-1, 1] as const) {
    const nsV = bedV + nsSgn * 1.24;
    pushUVBox(-3.22, -2.68, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 0.62, nsV - 0.24, nsV + 0.24, imats.wainscot, 2, true);
    pushUVBox(-3.00, -2.90, BS_F2_FLOOR_Y + 0.62, BS_F2_FLOOR_Y + 0.86, nsV - 0.05, nsV + 0.05, mats.agedBrass, 2);
    pushUVBox(-3.06, -2.84, BS_F2_FLOOR_Y + 0.86, BS_F2_FLOOR_Y + 1.02, nsV - 0.11, nsV + 0.11, imats.dimBulb, 2);
    pushUVCollider(-3.24, -2.66, nsV - 0.28, nsV + 0.28, BS_F2_FLOOR_Y - 0.05, BS_F2_FLOOR_Y + 1.05);
  }

  // Tall Mahogany Armoire / Wardrobe (u = -2.88, v = -5.25) + Vanity Dresser near front wall (u = -0.15, v = -5.88)
  pushUVBox(-3.24, -2.52, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 2.12, -5.92, -4.62, mats.mahoganyWood, 4, true);
  pushUVBox(-3.24, -2.48, BS_F2_FLOOR_Y + 2.08, BS_F2_FLOOR_Y + 2.18, -5.96, -4.58, imats.wainscot, 3);
  pushUVCollider(-3.26, -2.50, -5.96, -4.58, BS_F2_FLOOR_Y - 0.05, BS_F2_FLOOR_Y + 2.20);

  pushUVBox(-0.85, 0.55, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 0.78, -6.26, -5.70, mats.mahoganyWood, 3, true);
  pushUVBox(-0.55, 0.25, BS_F2_FLOOR_Y + 0.86, BS_F2_FLOOR_Y + 1.68, -6.26, -6.18, mats.agedBrass, 2);
  pushUVCollider(-0.88, 0.58, -6.28, -5.66, BS_F2_FLOOR_Y - 0.05, BS_F2_FLOOR_Y + 1.70);

  // Rear Library / Study (v in [+1.0, +6.2])
  // Floor-to-ceiling Mahogany Library Bookcase along -doorSide wall (v = +2.15 .. +4.85)
  pushUVBox(-3.24, -2.76, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 2.24, 2.15, 4.85, imats.wainscot, 4, true);
  for (let s = 0; s < 4; s++) {
    const sy = BS_F2_FLOOR_Y + 0.34 + s * 0.46;
    const bMat = s === 0 ? imats.bookRed : s === 1 ? imats.bookBlue : s === 2 ? imats.bookGold : imats.bookRed;
    pushUVBox(-3.04, -2.80, sy, sy + 0.26, 2.30, 4.70, bMat, 3);
  }
  pushUVCollider(-3.26, -2.72, 2.12, 4.88, BS_F2_FLOOR_Y - 0.05, BS_F2_FLOOR_Y + 2.28);

  // Executive Writing Desk with green banker's lamp & desk chair (u = -1.15, v = +4.65)
  const dskU = -1.15;
  const dskV = 4.65;
  pushUVBox(dskU - 0.82, dskU + 0.82, BS_F2_FLOOR_Y + 0.72, BS_F2_FLOOR_Y + 0.78, dskV - 0.44, dskV + 0.44, mats.mahoganyWood, 3, true);
  pushUVBox(dskU - 0.78, dskU - 0.40, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 0.72, dskV - 0.40, dskV + 0.40, imats.wainscot, 3, true);
  pushUVBox(dskU + 0.40, dskU + 0.78, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 0.72, dskV - 0.40, dskV + 0.40, imats.wainscot, 3, true);
  // Green banker's lamp on desk corner
  pushUVBox(dskU + 0.46, dskU + 0.56, BS_F2_FLOOR_Y + 0.78, BS_F2_FLOOR_Y + 1.06, dskV + 0.14, dskV + 0.24, mats.agedBrass, 2);
  pushUVBox(dskU + 0.38, dskU + 0.64, BS_F2_FLOOR_Y + 1.04, BS_F2_FLOOR_Y + 1.16, dskV + 0.10, dskV + 0.28, imats.lampShadeGreen, 2);
  // Desk chair behind desk
  pushUVBox(dskU - 0.26, dskU + 0.26, BS_F2_FLOOR_Y + 0.44, BS_F2_FLOOR_Y + 0.50, dskV - 0.88, dskV - 0.44, velvetAccent, 2, true);
  pushUVBox(dskU - 0.26, dskU + 0.26, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 0.96, dskV - 0.90, dskV - 0.82, mats.mahoganyWood, 2, true);
  pushUVCollider(dskU - 0.86, dskU + 0.86, dskV - 0.92, dskV + 0.48, BS_F2_FLOOR_Y - 0.05, BS_F2_FLOOR_Y + 1.18);

  // Reading Armchair & Brass Floor Lamp in study corner (u = +2.35, v = +4.85)
  pushUVBox(1.90, 2.74, BS_F2_FLOOR_Y + 0.14, BS_F2_FLOOR_Y + 0.46, 4.42, 5.24, velvetAccent, 3, true);
  pushUVBox(1.90, 2.74, BS_F2_FLOOR_Y + 0.46, BS_F2_FLOOR_Y + 0.96, 5.06, 5.24, velvetAccent, 3, true);
  pushUVBox(2.90, 2.98, BS_F2_FLOOR_Y, BS_F2_FLOOR_Y + 1.56, 5.10, 5.18, mats.agedBrass, 2, true);
  pushUVBox(2.80, 3.08, BS_F2_FLOOR_Y + 1.50, BS_F2_FLOOR_Y + 1.72, 5.00, 5.28, imats.dimBulb, 2);
  pushUVCollider(1.86, 3.10, 4.38, 5.30, BS_F2_FLOOR_Y - 0.05, BS_F2_FLOOR_Y + 1.75);

  // Dim Bedroom/Hall Ceiling Pendant (Floor 2)
  const f2LampX = uToX(-0.62);
  const f2LampZ = vToZ(-2.25);
  pushIntBox(0.035, 0.34, 0.035, f2LampX, f2CeilY - 0.17, f2LampZ, mats.agedBrass, 2);
  pushIntBox(0.22, 0.15, 0.22, f2LampX, f2CeilY - 0.40, f2LampZ, imats.dimBulb, 2);
  lightSpecs.push({
    x: f2LampX,
    y: f2CeilY - 0.44,
    z: f2LampZ,
    dx: -doorSide * 0.14,
    dy: -0.96,
    dz: inZ * 0.22,
    innerDeg: 32,
    outerDeg: 74,
    range: 10.2,
    color: 0xff9d46,
    intensity: 0.13,
    floorMinY: BS_F2_SLAB_TOP - 0.1,
    floorMaxY: f2CeilY + 0.2,
  });

  // =========================================================================
  // 6. FLOOR 3: UPPER GUEST SUITE & SITTING PARLOR (Tall 3-Floor Houses Only!)
  // =========================================================================
  if (numFloors === 3) {
    addRoomWallLiners(BS_F3_FLOOR_Y, BS_F3_CEIL_Y, false);

    // Guest Bedroom / Sitting Parlor partition wall at v = +0.55 with wide 1.78m open doorway
    pushUVBox(-3.28, -0.28, BS_F3_FLOOR_Y, BS_F3_CEIL_Y, 0.46, 0.64, plasterMat, 5, true);
    pushUVBox(-0.28, 1.54, BS_F3_FLOOR_Y + 2.16, BS_F3_CEIL_Y, 0.46, 0.64, plasterMat, 4, true);
    pushUVBox(1.54, 1.74, BS_F3_FLOOR_Y, BS_F3_CEIL_Y, 0.46, 0.64, plasterMat, 4, true);
    pushUVCollider(-3.28, -0.26, 0.44, 0.66, BS_F3_FLOOR_Y - 0.05, BS_F3_CEIL_Y);

    // Front Guest Room: Brass-Rail Double Bed (u = -2.02, v = -2.75)
    const gBedU = -2.02;
    const gBedV = -2.75;
    pushUVBox(-2.90, 0.45, BS_F3_FLOOR_Y, BS_F3_FLOOR_Y + 0.018, -4.25, -1.15, velvetAccent, 4);
    pushUVBox(gBedU - 1.06, gBedU + 0.96, BS_F3_FLOOR_Y + 0.14, BS_F3_FLOOR_Y + 0.40, gBedV - 0.80, gBedV + 0.80, mats.mahoganyWood, 3, true);
    pushUVBox(gBedU - 1.00, gBedU + 0.90, BS_F3_FLOOR_Y + 0.40, BS_F3_FLOOR_Y + 0.60, gBedV - 0.74, gBedV + 0.74, imats.linen, 3);
    pushUVBox(gBedU - 0.35, gBedU + 0.92, BS_F3_FLOOR_Y + 0.56, BS_F3_FLOOR_Y + 0.64, gBedV - 0.76, gBedV + 0.76, velvetAccent, 3);
    // Brass headboard & footboard rails
    pushUVBox(gBedU - 1.10, gBedU - 1.04, BS_F3_FLOOR_Y, BS_F3_FLOOR_Y + 1.24, gBedV - 0.82, gBedV + 0.82, mats.agedBrass, 2, true);
    pushUVBox(gBedU + 0.94, gBedU + 1.00, BS_F3_FLOOR_Y, BS_F3_FLOOR_Y + 0.86, gBedV - 0.82, gBedV + 0.82, mats.agedBrass, 2, true);
    pushUVCollider(gBedU - 1.14, gBedU + 1.02, gBedV - 0.86, gBedV + 0.86, BS_F3_FLOOR_Y - 0.05, BS_F3_FLOOR_Y + 1.30);

    // Highboy Chest of Drawers (u = -2.86, v = -5.15) & Upholstered Chaise Lounge near front windows
    pushUVBox(-3.24, -2.54, BS_F3_FLOOR_Y, BS_F3_FLOOR_Y + 1.44, -5.82, -4.68, mats.mahoganyWood, 3, true);
    pushUVCollider(-3.26, -2.52, -5.86, -4.64, BS_F3_FLOOR_Y - 0.05, BS_F3_FLOOR_Y + 1.48);

    pushUVBox(-0.98, 0.68, BS_F3_FLOOR_Y + 0.14, BS_F3_FLOOR_Y + 0.44, -5.98, -5.24, velvetPrimary, 3, true);
    pushUVBox(-0.98, -0.68, BS_F3_FLOOR_Y + 0.44, BS_F3_FLOOR_Y + 0.84, -5.98, -5.24, velvetPrimary, 3, true);
    pushUVCollider(-1.02, 0.72, -6.02, -5.20, BS_F3_FLOOR_Y - 0.05, BS_F3_FLOOR_Y + 0.90);

    // Rear Sitting Room: Card / Tea Table + 2 Carved Chairs + Secretary Desk + Steamer Trunk
    const tU = -1.10;
    const tV = 3.85;
    pushUVBox(tU - 0.56, tU + 0.56, BS_F3_FLOOR_Y + 0.72, BS_F3_FLOOR_Y + 0.78, tV - 0.56, tV + 0.56, mats.mahoganyWood, 3, true);
    pushUVBox(tU - 0.12, tU + 0.12, BS_F3_FLOOR_Y, BS_F3_FLOOR_Y + 0.72, tV - 0.12, tV + 0.12, mats.mahoganyWood, 2, true);
    for (const cSgn of [-1, 1] as const) {
      const cu = tU + cSgn * 0.76;
      pushUVBox(cu - 0.22, cu + 0.22, BS_F3_FLOOR_Y + 0.42, BS_F3_FLOOR_Y + 0.48, tV - 0.22, tV + 0.22, velvetPrimary, 2, true);
      pushUVBox(cu + cSgn * 0.18 - 0.04, cu + cSgn * 0.18 + 0.04, BS_F3_FLOOR_Y, BS_F3_FLOOR_Y + 0.92, tV - 0.22, tV + 0.22, mats.mahoganyWood, 2, true);
    }
    pushUVCollider(tU - 0.98, tU + 0.98, tV - 0.62, tV + 0.62, BS_F3_FLOOR_Y - 0.05, BS_F3_FLOOR_Y + 1.00);

    // Antique Secretary Desk against -doorSide wall & brass-bound steamer trunk in rear corner
    pushUVBox(-3.24, -2.66, BS_F3_FLOOR_Y, BS_F3_FLOOR_Y + 1.98, 2.35, 3.65, imats.wainscot, 3, true);
    pushUVCollider(-3.26, -2.64, 2.32, 3.68, BS_F3_FLOOR_Y - 0.05, BS_F3_FLOOR_Y + 2.02);
    pushUVBox(1.82, 2.86, BS_F3_FLOOR_Y, BS_F3_FLOOR_Y + 0.62, 5.16, 5.96, mats.mahoganyWood, 3, true);
    pushUVBox(1.80, 2.88, BS_F3_FLOOR_Y + 0.62, BS_F3_FLOOR_Y + 0.68, 5.14, 5.98, mats.agedBrass, 2);
    pushUVCollider(1.78, 2.90, 5.12, 6.00, BS_F3_FLOOR_Y - 0.05, BS_F3_FLOOR_Y + 0.75);

    // Very Dim Floor 3 Ceiling Pendant
    const f3LampX = uToX(-0.55);
    const f3LampZ = vToZ(-2.20);
    pushIntBox(0.035, 0.34, 0.035, f3LampX, BS_F3_CEIL_Y - 0.17, f3LampZ, mats.agedBrass, 2);
    pushIntBox(0.20, 0.14, 0.20, f3LampX, BS_F3_CEIL_Y - 0.38, f3LampZ, imats.dimBulb, 2);
    lightSpecs.push({
      x: f3LampX,
      y: BS_F3_CEIL_Y - 0.42,
      z: f3LampZ,
      dx: -doorSide * 0.10,
      dy: -0.97,
      dz: inZ * 0.22,
      innerDeg: 30,
      outerDeg: 74,
      range: 9.8,
      color: 0xff9842,
      intensity: 0.12,
      floorMinY: BS_F3_SLAB_TOP - 0.1,
      floorMaxY: BS_F3_CEIL_Y + 0.2,
    });
  }
}

export interface CrossBlockBasementConnectorParams {
  mode: 'underground_tunnel' | 'backyard_bulkhead' | 'west_gallery';
  tunnelX: number;
  extGroup: THREE.Group;
  tmpExtGeos: THREE.BufferGeometry[];
  staticCasters: StaticShadowCaster[];
}

/**
 * Connects Row 0's basement (z <= -5.8) and Row 1's basement (z >= +5.8) so every house on the
 * brownstone block forms one continuous underground network without colliding with any subway vault.
 */
export function buildCrossBlockBasementConnector(
  bctx: BrownstoneInteriorBuilderCtx,
  cp: CrossBlockBasementConnectorParams
): void {
  const { cx, cz, rotSteps, mats, imats, colliders, floors, stairs, lightSpecs } = bctx;
  const pushIntBox = createIntBoxPusher(bctx);

  const pushExtBox = (
    bw: number,
    bh: number,
    bd: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    refU = 6,
    castStatic = true
  ) => {
    const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU);
    cp.tmpExtGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    cp.extGroup.add(m);
    if (castStatic) {
      bctx.pushStaticBoxCaster(cp.staticCasters, cx, cz, rotSteps, px, py, pz, bw, bh, bd);
    }
  };

  if (cp.mode === 'west_gallery') {
    // Subway-safe brick cellar gallery running along the west edge (x in [-21.57, -19.45], z in [-5.80, +5.80])
    // Floor at -0.56 sits strictly above the subway station ceiling (-0.65)!
    const xMin = -21.57;
    const xMax = -19.45;
    const xMid = (xMin + xMax) * 0.5; // -20.51
    const galW = xMax - xMin; // 2.12
    const wallT = 0.24;
    const zMin = -5.82;
    const zMax = 5.82;
    const len = zMax - zMin;
    const h = BS_F1_SLAB_TOP - BS_BASEMENT_SLAB_BOT;

    // Exterior & interior gallery brick side walls + roof slab with stone coping
    pushExtBox(wallT, h, len, xMin + wallT * 0.5, BS_BASEMENT_SLAB_BOT + h * 0.5, 0, mats.darkBrick, 8);
    pushExtBox(wallT, h, len, xMax - wallT * 0.5, BS_BASEMENT_SLAB_BOT + h * 0.5, 0, mats.darkBrick, 8);
    pushExtBox(galW, 0.18, len, xMid, BS_BASEMENT_CEIL_Y + 0.09, 0, mats.brownstoneDark, 6);
    pushExtBox(galW + 0.14, 0.10, len + 0.06, xMid, BS_F1_SLAB_TOP + 0.05, 0, mats.limestone, 6);
    // Floor slab
    pushIntBox(galW - wallT * 2, 0.06, len + 0.2, xMid, BS_BASEMENT_FLOOR_Y - 0.03, 0, imats.basementFloor, 5);
    // Overhead ceiling timber joists
    for (const jz of [-4.0, -1.6, 1.6, 4.0]) {
      pushIntBox(galW - wallT * 2, 0.12, 0.14, xMid, BS_BASEMENT_CEIL_Y - 0.06, jz, imats.wainscot, 3, 0, 0, 0, true);
    }
    // Colliders on both sides (blocking exterior yard/sidewalk and interior gallery walls)
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, xMin + wallT * 0.5, 0, wallT * 0.5 + 0.04, len * 0.5, BS_F1_SLAB_TOP + 0.2, BS_BASEMENT_SLAB_BOT),
      localBoxToWorldAABB(cx, cz, rotSteps, xMax - wallT * 0.5, 0, wallT * 0.5 + 0.04, len * 0.5, BS_F1_SLAB_TOP + 0.2, BS_BASEMENT_SLAB_BOT)
    );
    floors.push({
      minX: xMin + wallT,
      maxX: xMax - wallT,
      minZ: zMin - 0.25,
      maxZ: zMax + 0.25,
      y: BS_BASEMENT_FLOOR_Y,
    });
    // Dim gallery ceiling bulb
    pushIntBox(0.16, 0.14, 0.16, xMid, BS_BASEMENT_CEIL_Y - 0.12, 0, imats.dimBulb, 2);
    lightSpecs.push({
      x: xMid,
      y: BS_BASEMENT_CEIL_Y - 0.18,
      z: 0,
      dx: 0,
      dy: -0.96,
      dz: 0.25,
      innerDeg: 38,
      outerDeg: 78,
      range: 11.5,
      color: 0xff943c,
      intensity: 0.11,
      floorMinY: BS_BASEMENT_SLAB_BOT,
      floorMaxY: BS_BASEMENT_CEIL_Y + 0.2,
    });
    return;
  }

  // Underground Brick-Vaulted Cross-Block Cellar Tunnel (connects Row 0 <-> Row 1 below the central mews!)
  const tx = cp.tunnelX;
  const clearHalfW = 0.88; // 1.76m clear corridor width (player diameter = 1.10m -> zero snagging!)
  const wallT = 0.24;
  const outerHalfW = clearHalfW + wallT; // 1.12

  // Row 0 descent stair: z = -8.40 (y = -0.56) -> z = -5.80 (y = -2.28)
  const r0TopZ = -8.40;
  const r0BotZ = -5.80;
  // Row 1 ascent stair: normally z = +5.80 -> +8.40; for backyard_bulkhead: z = +1.55 -> +3.75 (behind mews fence & clears E-W subway at z >= 3.85!)
  const isBulkhead = cp.mode === 'backyard_bulkhead';
  const r1BotZ = isBulkhead ? 1.55 : 5.80;
  const r1TopZ = isBulkhead ? 3.75 : 8.40;

  const buildTunnelStairs = (zLow: number, zHigh: number, addParapet = true) => {
    const run = Math.abs(zHigh - zLow);
    const rise = BS_BASEMENT_FLOOR_Y - BS_TUNNEL_FLOOR_Y; // 1.72m
    const steps = 10;
    const stepD = run / steps;
    const zMin = Math.min(zLow, zHigh);
    const zMax = Math.max(zLow, zHigh);
    const diagLen = Math.hypot(run, rise);
    const slopeAng = Math.atan2(rise, run);
    const zDir = zHigh > zLow ? 1 : -1;
    // Concrete ramp backing & stone steps
    pushIntBox(
      clearHalfW * 2,
      0.16,
      diagLen,
      tx,
      (BS_TUNNEL_FLOOR_Y + BS_BASEMENT_FLOOR_Y) * 0.5 - 0.10,
      (zLow + zHigh) * 0.5,
      imats.basementStone,
      4,
      -zDir * slopeAng,
      0,
      0,
      true
    );
    for (let si = 0; si < steps; si++) {
      const t = (si + 0.5) / steps;
      const sz = THREE.MathUtils.lerp(zLow, zHigh, t);
      const sy = THREE.MathUtils.lerp(BS_TUNNEL_FLOOR_Y, BS_BASEMENT_FLOOR_Y, t);
      pushIntBox(clearHalfW * 2 - 0.02, 0.16, stepD + 0.04, tx, sy - 0.08, sz, imats.basementFloor, 3);
    }
    // Brick stair-pit side walls + low protective basement curb walls along the pit edges inside the house
    for (const side of [-1, 1] as const) {
      const wx = tx + side * (clearHalfW + wallT * 0.5);
      // Sub-floor pit cheek wall (y = -2.36 .. -0.56)
      pushIntBox(wallT, rise + 0.08, run + 0.16, wx, BS_TUNNEL_FLOOR_Y + (rise + 0.08) * 0.5 - 0.04, (zMin + zMax) * 0.5, mats.darkBrick, 5, 0, 0, 0, true);
      if (addParapet) {
        // Low brick parapet above basement floor (-0.56 .. +0.34) guarding the stair pit
        pushIntBox(0.18, 0.90, run - 0.12, wx, BS_BASEMENT_FLOOR_Y + 0.45, (zMin + zMax) * 0.5, mats.darkBrick, 4, 0, 0, 0, true);
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            wx,
            (zMin + zMax) * 0.5,
            wallT * 0.5 + 0.02,
            run * 0.5,
            BS_BASEMENT_FLOOR_Y + 0.95,
            BS_TUNNEL_FLOOR_Y - 0.1
          )
        );
      }
    }
    stairs.push({
      minX: tx - clearHalfW,
      maxX: tx + clearHalfW,
      minZ: zMin,
      maxZ: zMax,
      axis: 'z',
      dir: zHigh > zLow ? 1 : -1,
      yLow: BS_TUNNEL_FLOOR_Y,
      yHigh: BS_BASEMENT_FLOOR_Y,
    });
  };

  buildTunnelStairs(r0BotZ, r0TopZ, true);
  buildTunnelStairs(r1BotZ, r1TopZ, !isBulkhead);

  // Level subterranean brick tunnel under backyards & central mews (z in [r0BotZ, r1BotZ])
  const tunLen = r1BotZ - r0BotZ;
  const tunMidZ = (r0BotZ + r1BotZ) * 0.5;
  const tunH = BS_TUNNEL_CEIL_Y - BS_TUNNEL_FLOOR_Y; // 2.14m

  // Floor, ceiling slab (strictly below y = 0.0!), and side brick walls
  pushIntBox(outerHalfW * 2, 0.10, tunLen + 0.24, tx, BS_TUNNEL_FLOOR_Y - 0.05, tunMidZ, imats.basementFloor, 5);
  pushIntBox(outerHalfW * 2, 0.12, tunLen + 0.24, tx, BS_TUNNEL_CEIL_Y + 0.06, tunMidZ, imats.basementStone, 5, 0, 0, 0, true);
  for (const side of [-1, 1] as const) {
    const wx = tx + side * (clearHalfW + wallT * 0.5);
    pushIntBox(wallT, tunH + 0.12, tunLen + 0.20, wx, BS_TUNNEL_FLOOR_Y + tunH * 0.5, tunMidZ, mats.darkBrick, 6, 0, 0, 0, true);
    colliders.push(
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        wx,
        tunMidZ,
        wallT * 0.5 + 0.02,
        tunLen * 0.5 + 0.1,
        BS_TUNNEL_CEIL_Y + 0.1,
        BS_TUNNEL_FLOOR_Y - 0.15
      )
    );
  }

  // Brick arch ribs & overhead cast-iron steam pipe running down the tunnel ceiling
  const nRibs = isBulkhead ? 3 : 4;
  for (let ri = 0; ri < nRibs; ri++) {
    const rz = THREE.MathUtils.lerp(r0BotZ + 1.0, r1BotZ - 1.0, ri / (nRibs - 1));
    pushIntBox(clearHalfW * 2, 0.16, 0.22, tx, BS_TUNNEL_CEIL_Y - 0.08, rz, mats.darkBrick, 3, 0, 0, 0, true);
    for (const side of [-1, 1] as const) {
      pushIntBox(0.14, tunH - 0.16, 0.22, tx + side * (clearHalfW - 0.07), BS_TUNNEL_FLOOR_Y + (tunH - 0.16) * 0.5, rz, mats.darkBrick, 3, 0, 0, 0, true);
    }
  }
  pushIntBox(0.08, 0.08, tunLen, tx + clearHalfW - 0.16, BS_TUNNEL_CEIL_Y - 0.22, tunMidZ, mats.rustedIron, 4);

  floors.push({
    minX: tx - clearHalfW,
    maxX: tx + clearHalfW,
    minZ: r0BotZ - 0.08,
    maxZ: r1BotZ + 0.08,
    y: BS_TUNNEL_FLOOR_Y,
  });

  // Backyard brick cellar bulkhead housing (only for E-W subway rotSteps===0 blocks: covers z in [1.55, 5.84] inside Row 1 backyard!)
  if (isBulkhead) {
    const bhZ0 = 1.55;
    const bhZ1 = 5.84;
    const bhLen = bhZ1 - bhZ0;
    const bhMidZ = (bhZ0 + bhZ1) * 0.5;
    const bhTopY = BS_F1_SLAB_TOP;
    const bhH = bhTopY - BS_BASEMENT_SLAB_BOT;
    for (const side of [-1, 1] as const) {
      const wx = tx + side * (clearHalfW + wallT * 0.5);
      pushExtBox(wallT, bhH, bhLen, wx, BS_BASEMENT_SLAB_BOT + bhH * 0.5, bhMidZ, mats.darkBrick, 6);
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, wx, bhMidZ, wallT * 0.5 + 0.04, bhLen * 0.5, bhTopY + 0.2, BS_BASEMENT_SLAB_BOT)
      );
    }
    // North end bulkhead wall above tunnel arch + stone-coped brick roof
    pushExtBox(outerHalfW * 2, bhTopY - BS_TUNNEL_CEIL_Y, wallT, tx, BS_TUNNEL_CEIL_Y + (bhTopY - BS_TUNNEL_CEIL_Y) * 0.5, bhZ0 + wallT * 0.5, mats.darkBrick, 6);
    pushExtBox(outerHalfW * 2 + 0.12, 0.16, bhLen + 0.10, tx, bhTopY - 0.06, bhMidZ, mats.limestone, 6);
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, tx, bhZ0 + wallT * 0.5, outerHalfW, wallT * 0.5 + 0.04, bhTopY + 0.2, BS_TUNNEL_CEIL_Y - 0.05)
    );
    // Level floor from top of bulkhead stairs (z = 3.75) straight into Row 1 basement (z = 5.84)
    pushIntBox(clearHalfW * 2, 0.06, bhZ1 - r1TopZ + 0.2, tx, BS_BASEMENT_FLOOR_Y - 0.03, (r1TopZ + bhZ1) * 0.5, imats.basementFloor, 4);
    floors.push({
      minX: tx - clearHalfW,
      maxX: tx + clearHalfW,
      minZ: r1TopZ - 0.06,
      maxZ: bhZ1 + 0.25,
      y: BS_BASEMENT_FLOOR_Y,
    });
  }

  // Two very dim warm bulkhead ceiling lamps inside the subterranean cross-block tunnel
  const lampZs = isBulkhead ? [-3.4, -0.4] : [-2.6, 2.6];
  for (let li = 0; li < lampZs.length; li++) {
    const lz = lampZs[li];
    pushIntBox(0.14, 0.10, 0.22, tx, BS_TUNNEL_CEIL_Y - 0.06, lz, imats.dimBulb, 2);
    lightSpecs.push({
      x: tx,
      y: BS_TUNNEL_CEIL_Y - 0.14,
      z: lz,
      dx: 0,
      dy: -0.94,
      dz: li === 0 ? -0.32 : 0.32,
      innerDeg: 38,
      outerDeg: 78,
      range: 10.5,
      color: 0xff9238,
      intensity: 0.11,
      floorMinY: BS_TUNNEL_FLOOR_Y - 0.2,
      floorMaxY: BS_TUNNEL_CEIL_Y + 0.2,
    });
  }
}
