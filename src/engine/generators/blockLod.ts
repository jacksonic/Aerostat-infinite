import * as THREE from 'three';
import { generateHotelName, hashCoords, mulberry32 } from '../../utils/prng';
import { MaterialLibrary } from '../materials';
import {
  GREEN_YARD_SHOP_MAX_Z,
  GREEN_YARD_SHOP_MIN_Z,
  GREEN_YARD_WORKSHOPS,
  isGreenYardBlock,
} from './greenYardPath';
import { getHarborPierLayout } from './harborPiers';
import { HOTEL_FLOOR_H, HOTEL_LOBBY_H, HOTEL_LOBBY_Y } from './hotel';
import { selectPlazaVariant } from './plaza';
import {
  BLOCK_SIZE,
  BOTANICAL_CENTER_X,
  BOTANICAL_CENTER_Z,
  COUNTRY_WILDERNESS_BLOCKS,
  CityBlockKind,
  GRID_STEP,
  INDUSTRIAL_MIN_BX,
  INDUSTRIAL_MIN_BZ,
  INDUSTRIAL_PIER_BX,
  MONO_ROT_Y,
  MONO_TUNNEL_MAX_Y,
  RED_YARD_STORAGE_BX,
  RED_YARD_THROAT_BX,
  SCIENCE_BASE_BX,
  SCIENCE_BASE_BZ,
  SCIENCE_BASE_CLEAR_MAX_X,
  SCIENCE_BASE_CLEAR_MAX_Z,
  SCIENCE_BASE_CLEAR_MIN_X,
  SCIENCE_BASE_CLEAR_MIN_Z,
  classifyBlockKind,
  getChatsworthRole,
  getCityZone,
  getCountryBlockElevation,
  getCountryTerrainHeightAt,
  getIndustrialRole,
  getLowriseRotSteps,
  getScienceBasePlateauY,
  getSignedMountainDistM,
  isBotanicalBlock,
  isChatsworthComplexBlock,
  isEmpireBlock,
  isGardenBlock,
  isGreenLineSubwayBlock,
  isIndustrialWaterfrontBlock,
  isPlazaBlock,
  isPointNearScienceJeepTrail,
  isYellowMonorailBlock,
  isYellowMonorailNorthLoop,
  sampleWildernessBiomeWeights,
} from './shared';
import { getMountainHeightAt } from './mountains';
import { doesBoxIntersectMonorailTunnel } from './yellowMonorail';
import {
  RIVER_CANAL_CENTER_X,
  RIVER_CANAL_WATER_HALF_W,
  RIVER_CANAL_WEST_BX,
  RIVER_WATER_BASE_Y,
  evalRiverFieldAt,
  evalRiverWaterSurfaceYAt,
  getOwnedRiverBridgesForBlock,
  isRiverCanalBlock,
  isRiverWaterfrontMouthBlock,
} from './riverNetwork';

/**
 * Dynamic Level-of-Detail (LOD1) generator for city blocks.
 *
 * Emits ONLY large-scale architectural & terrain geometry (building masses,
 * towers, roofs, domes, glasshouse, warehouses, piers, barns, church spires,
 * elevated monorail viaducts, and rolling country terrain) baked into a single
 * non-indexed vertex-colored BufferGeometry (1 draw call per LOD block, zero
 * shadow volumes, zero colliders, zero lights, zero small props/interiors).
 *
 * Renders for four blocks beyond the high-detail fog cutoff (206m -> 486m),
 * cross-fading seamlessly with high-detail blocks at the current fog distance.
 */

export interface BlockLodRecord {
  key: string;
  bx: number;
  bz: number;
  kind: CityBlockKind;
  mesh: THREE.Mesh;
  boundingBox: THREE.Box3;
}

export interface LodSuperChunkRecord {
  key: string;
  chunkX: number;
  chunkZ: number;
  mesh: THREE.Mesh;
  boundingBox: THREE.Box3;
}

export interface BlockLodGenerator {
  buildLodBlock: (bx: number, bz: number) => BlockLodRecord | null;
  buildLodSuperChunk: (chunkX: number, chunkZ: number, chunkSize: number) => LodSuperChunkRecord | null;
  dispose: () => void;
}

// Representative sRGB base tones matched to the high-detail procedural materials
const COL_ASPHALT = 0x1c1e23;
const COL_SIDEWALK = 0x56595f;
const COL_LIMESTONE = 0x9b9283;
const COL_UNION_LIMESTONE = 0xa99f8c;
const COL_TERRACOTTA = 0x7c4a38;
const COL_DARK_BRICK = 0x4b2f2a;
const COL_BROWNSTONE = 0x5f4236;
const COL_BROWNSTONE_DARK = 0x453028;
const COL_STOREFRONT_CHARCOAL = 0x2d3138;
const COL_COPPER = 0x456b60;
const COL_BRASS = 0x8f7443;
const COL_SLATE_ROOF = 0x2e353f;
const COL_STEEL = 0x4a5360;
const COL_WOOD_WEATH = 0x5a4738;
const COL_BARN_RED = 0x6e2b25;
const COL_HOUSE_CREAM = 0xa89f8d;
const COL_HOUSE_SAGE = 0x6f7c6e;
const COL_HOUSE_BLUE = 0x5d6e80;
const COL_LAWN = 0x2a4028;
const COL_MEADOW = 0x324729;
const COL_PLOWED = 0x4a3b2c;
const COL_WHEAT = 0x8f7b45;
const COL_TREE_FOLIAGE = 0x233b24;
const COL_SAND = 0x8a7d63;
const COL_CRYSTAL_GLASS = 0x8faea9;
const COL_CRYSTAL_IRON = 0xbec5c2;
const COL_STONE_WALL = 0x6c6b66;
const COL_BALLAST = 0x3b3835;
const COL_SCRUB_GRASS = 0x565e3d;
const COL_ROCKY_DIRT = 0x6b6050;
const COL_ROCK_GRANITE = 0x7a818b;
const COL_ROCK_SANDSTONE = 0x8d7b64;
const COL_ROCK_SLATE = 0x565d67;
const COL_SCRUB_JUNIPER = 0x33442e;
const COL_RIVER_WATER = 0x123244;
const COL_RIVER_FOAM = 0x628094;

const HOUSE_COLORS = [COL_HOUSE_CREAM, COL_HOUSE_SAGE, COL_HOUSE_BLUE, COL_LIMESTONE];

const _tmpColor = new THREE.Color();

interface LodMeshBuilder {
  pushTri: (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    nx: number,
    ny: number,
    nz: number,
    hex: number
  ) => void;
  pushQuad: (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    nx: number,
    ny: number,
    nz: number,
    hex: number
  ) => void;
  pushSmoothQuad: (
    ax: number,
    ay: number,
    az: number,
    anx: number,
    any: number,
    anz: number,
    ar: number,
    ag: number,
    ab: number,
    bx: number,
    by: number,
    bz: number,
    bnx: number,
    bny: number,
    bnz: number,
    br: number,
    bg: number,
    bb: number,
    cx: number,
    cy: number,
    cz: number,
    cnx: number,
    cny: number,
    cnz: number,
    cr: number,
    cg: number,
    cb: number,
    dx: number,
    dy: number,
    dz: number,
    dnx: number,
    dny: number,
    dnz: number,
    dr: number,
    dg: number,
    db: number
  ) => void;
  pushGroundQuad: (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y: number,
    hex: number
  ) => void;
  pushBox: (
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    hex: number,
    rotY?: number,
    includeBottom?: boolean
  ) => void;
  pushGableRoof: (
    w: number,
    rise: number,
    d: number,
    lx: number,
    baseY: number,
    lz: number,
    hex: number,
    rotY?: number
  ) => void;
  pushCylinder: (
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    lx: number,
    ly: number,
    lz: number,
    hex: number,
    includeBottom?: boolean
  ) => void;
  pushBarrelVault: (
    rx: number,
    ry: number,
    len: number,
    segs: number,
    lx: number,
    baseY: number,
    lz: number,
    hex: number,
    axis: 'z' | 'x'
  ) => void;
  pushQuarterDome: (
    radius: number,
    baseY: number,
    peakY: number,
    qX: -1 | 1,
    qZ: -1 | 1,
    lx: number,
    lz: number,
    hex: number
  ) => void;
  setRotSteps: (steps: number) => void;
  setOffset: (ox: number, oz: number) => void;
  finalize: (cx: number, cz: number) => {
    geometry: THREE.BufferGeometry;
    boundingBox: THREE.Box3;
  } | null;
}

function createLodMeshBuilder(): LodMeshBuilder {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];

  let rotCos = 1;
  let rotSin = 0;
  let offX = 0;
  let offZ = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const setRotSteps = (steps: number) => {
    const s = ((steps % 4) + 4) % 4;
    if (s === 0) {
      rotCos = 1;
      rotSin = 0;
    } else if (s === 1) {
      rotCos = 0;
      rotSin = 1;
    } else if (s === 2) {
      rotCos = -1;
      rotSin = 0;
    } else {
      rotCos = 0;
      rotSin = -1;
    }
  };

  const setOffset = (ox: number, oz: number) => {
    offX = ox;
    offZ = oz;
  };

  // Three.js rotation.y = theta transforms (x, z) -> (x*cos + z*sin, -x*sin + z*cos)
  const emitVert = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    r: number,
    g: number,
    b: number
  ) => {
    const rx = x * rotCos + z * rotSin + offX;
    const rz = -x * rotSin + z * rotCos + offZ;
    const rnx = nx * rotCos + nz * rotSin;
    const rnz = -nx * rotSin + nz * rotCos;
    pos.push(rx, y, rz);
    norm.push(rnx, ny, rnz);
    col.push(r, g, b);
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (rz < minZ) minZ = rz;
    if (rz > maxZ) maxZ = rz;
  };

  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    nx: number,
    ny: number,
    nz: number,
    hex: number
  ) => {
    _tmpColor.setHex(hex);
    const { r, g, b } = _tmpColor;
    emitVert(ax, ay, az, nx, ny, nz, r, g, b);
    emitVert(bx, by, bz, nx, ny, nz, r, g, b);
    emitVert(cx, cy, cz, nx, ny, nz, r, g, b);
  };

  const pushQuad = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    nx: number,
    ny: number,
    nz: number,
    hex: number
  ) => {
    _tmpColor.setHex(hex);
    const { r, g, b } = _tmpColor;
    emitVert(ax, ay, az, nx, ny, nz, r, g, b);
    emitVert(bx, by, bz, nx, ny, nz, r, g, b);
    emitVert(cx, cy, cz, nx, ny, nz, r, g, b);
    emitVert(ax, ay, az, nx, ny, nz, r, g, b);
    emitVert(cx, cy, cz, nx, ny, nz, r, g, b);
    emitVert(dx, dy, dz, nx, ny, nz, r, g, b);
  };

  const pushSmoothQuad: LodMeshBuilder['pushSmoothQuad'] = (
    ax,
    ay,
    az,
    anx,
    any,
    anz,
    ar,
    ag,
    ab,
    bx,
    by,
    bz,
    bnx,
    bny,
    bnz,
    br,
    bg,
    bb,
    cx,
    cy,
    cz,
    cnx,
    cny,
    cnz,
    cr,
    cg,
    cb,
    dx,
    dy,
    dz,
    dnx,
    dny,
    dnz,
    dr,
    dg,
    db
  ) => {
    emitVert(ax, ay, az, anx, any, anz, ar, ag, ab);
    emitVert(bx, by, bz, bnx, bny, bnz, br, bg, bb);
    emitVert(cx, cy, cz, cnx, cny, cnz, cr, cg, cb);
    emitVert(ax, ay, az, anx, any, anz, ar, ag, ab);
    emitVert(cx, cy, cz, cnx, cny, cnz, cr, cg, cb);
    emitVert(dx, dy, dz, dnx, dny, dnz, dr, dg, db);
  };

  const pushGroundQuad = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y: number,
    hex: number
  ) => {
    // CCW when viewed from +Y: (x0,z0) -> (x0,z1) -> (x1,z1) -> (x1,z0)
    pushQuad(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0, 0, 1, 0, hex);
  };

  const pushBox = (
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    hex: number,
    rotY = 0,
    includeBottom = false
  ) => {
    const hw = w * 0.5;
    const hh = h * 0.5;
    const hd = d * 0.5;
    const c = rotY === 0 ? 1 : Math.cos(rotY);
    const s = rotY === 0 ? 0 : Math.sin(rotY);

    const tx = (x: number, z: number) => lx + x * c + z * s;
    const tz = (x: number, z: number) => lz - x * s + z * c;
    const nx = (x: number, z: number) => x * c + z * s;
    const nz = (x: number, z: number) => -x * s + z * c;

    const y0 = ly - hh;
    const y1 = ly + hh;

    // +Y top (skip -Y bottom for grounded boxes unless includeBottom is set for elevated roofs/bridges)
    pushQuad(
      tx(-hw, -hd),
      y1,
      tz(-hw, -hd),
      tx(-hw, hd),
      y1,
      tz(-hw, hd),
      tx(hw, hd),
      y1,
      tz(hw, hd),
      tx(hw, -hd),
      y1,
      tz(hw, -hd),
      0,
      1,
      0,
      hex
    );
    if (includeBottom) {
      // -Y bottom (CCW when viewed from below looking up toward +Y)
      pushQuad(
        tx(-hw, -hd),
        y0,
        tz(-hw, -hd),
        tx(hw, -hd),
        y0,
        tz(hw, -hd),
        tx(hw, hd),
        y0,
        tz(hw, hd),
        tx(-hw, hd),
        y0,
        tz(-hw, hd),
        0,
        -1,
        0,
        hex
      );
    }
    // +Z front
    pushQuad(
      tx(-hw, hd),
      y0,
      tz(-hw, hd),
      tx(hw, hd),
      y0,
      tz(hw, hd),
      tx(hw, hd),
      y1,
      tz(hw, hd),
      tx(-hw, hd),
      y1,
      tz(-hw, hd),
      nx(0, 1),
      0,
      nz(0, 1),
      hex
    );
    // -Z back
    pushQuad(
      tx(hw, -hd),
      y0,
      tz(hw, -hd),
      tx(-hw, -hd),
      y0,
      tz(-hw, -hd),
      tx(-hw, -hd),
      y1,
      tz(-hw, -hd),
      tx(hw, -hd),
      y1,
      tz(hw, -hd),
      nx(0, -1),
      0,
      nz(0, -1),
      hex
    );
    // +X right
    pushQuad(
      tx(hw, hd),
      y0,
      tz(hw, hd),
      tx(hw, -hd),
      y0,
      tz(hw, -hd),
      tx(hw, -hd),
      y1,
      tz(hw, -hd),
      tx(hw, hd),
      y1,
      tz(hw, hd),
      nx(1, 0),
      0,
      nz(1, 0),
      hex
    );
    // -X left
    pushQuad(
      tx(-hw, -hd),
      y0,
      tz(-hw, -hd),
      tx(-hw, hd),
      y0,
      tz(-hw, hd),
      tx(-hw, hd),
      y1,
      tz(-hw, hd),
      tx(-hw, -hd),
      y1,
      tz(-hw, -hd),
      nx(-1, 0),
      0,
      nz(-1, 0),
      hex
    );
  };

  const pushGableRoof = (
    w: number,
    rise: number,
    d: number,
    lx: number,
    baseY: number,
    lz: number,
    hex: number,
    rotY = 0
  ) => {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const topY = baseY + rise;
    const c = rotY === 0 ? 1 : Math.cos(rotY);
    const s = rotY === 0 ? 0 : Math.sin(rotY);
    const tx = (x: number, z: number) => lx + x * c + z * s;
    const tz = (x: number, z: number) => lz - x * s + z * c;
    const rnx = (x: number, z: number) => x * c + z * s;
    const rnz = (x: number, z: number) => -x * s + z * c;

    const invLen = 1 / Math.hypot(rise, hw);
    const snx = rise * invLen;
    const sny = hw * invLen;

    // West slope (-X, +Y)
    pushQuad(
      tx(-hw, -hd),
      baseY,
      tz(-hw, -hd),
      tx(-hw, hd),
      baseY,
      tz(-hw, hd),
      tx(0, hd),
      topY,
      tz(0, hd),
      tx(0, -hd),
      topY,
      tz(0, -hd),
      rnx(-snx, 0),
      sny,
      rnz(-snx, 0),
      hex
    );
    // East slope (+X, +Y)
    pushQuad(
      tx(hw, hd),
      baseY,
      tz(hw, hd),
      tx(hw, -hd),
      baseY,
      tz(hw, -hd),
      tx(0, -hd),
      topY,
      tz(0, -hd),
      tx(0, hd),
      topY,
      tz(0, hd),
      rnx(snx, 0),
      sny,
      rnz(snx, 0),
      hex
    );
    // South gable (+Z)
    pushTri(
      tx(-hw, hd),
      baseY,
      tz(-hw, hd),
      tx(hw, hd),
      baseY,
      tz(hw, hd),
      tx(0, hd),
      topY,
      tz(0, hd),
      rnx(0, 1),
      0,
      rnz(0, 1),
      hex
    );
    // North gable (-Z)
    pushTri(
      tx(hw, -hd),
      baseY,
      tz(hw, -hd),
      tx(-hw, -hd),
      baseY,
      tz(-hw, -hd),
      tx(0, -hd),
      topY,
      tz(0, -hd),
      rnx(0, -1),
      0,
      rnz(0, -1),
      hex
    );
  };

  const pushCylinder = (
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    lx: number,
    ly: number,
    lz: number,
    hex: number,
    includeBottom = false
  ) => {
    const y0 = ly - h * 0.5;
    const y1 = ly + h * 0.5;
    const slopeY = (rBot - rTop) / Math.max(0.01, h);
    const nScale = 1 / Math.hypot(1, slopeY);
    const ny = slopeY * nScale;

    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const am = (a0 + a1) * 0.5;
      const nx = Math.cos(am) * nScale;
      const nz = Math.sin(am) * nScale;

      // CCW outward around +Y: angle increases clockwise from +X to +Z, so a1 -> a0 is CCW outward
      if (rTop > 0.001) {
        pushQuad(
          lx + c1 * rBot,
          y0,
          lz + s1 * rBot,
          lx + c0 * rBot,
          y0,
          lz + s0 * rBot,
          lx + c0 * rTop,
          y1,
          lz + s0 * rTop,
          lx + c1 * rTop,
          y1,
          lz + s1 * rTop,
          nx,
          ny,
          nz,
          hex
        );
        // Top cap
        pushTri(
          lx,
          y1,
          lz,
          lx + c1 * rTop,
          y1,
          lz + s1 * rTop,
          lx + c0 * rTop,
          y1,
          lz + s0 * rTop,
          0,
          1,
          0,
          hex
        );
      } else {
        pushTri(
          lx + c1 * rBot,
          y0,
          lz + s1 * rBot,
          lx + c0 * rBot,
          y0,
          lz + s0 * rBot,
          lx,
          y1,
          lz,
          nx,
          ny,
          nz,
          hex
        );
      }
      if (includeBottom && rBot > 0.001) {
        // Bottom cap (-Y outward normal, CCW when viewed from below)
        pushTri(
          lx,
          y0,
          lz,
          lx + c0 * rBot,
          y0,
          lz + s0 * rBot,
          lx + c1 * rBot,
          y0,
          lz + s1 * rBot,
          0,
          -1,
          0,
          hex
        );
      }
    }
  };

  const pushBarrelVault = (
    rx: number,
    ry: number,
    len: number,
    segs: number,
    lx: number,
    baseY: number,
    lz: number,
    hex: number,
    axis: 'z' | 'x'
  ) => {
    const hLen = len * 0.5;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI;
      const a1 = ((i + 1) / segs) * Math.PI;
      const am = (a0 + a1) * 0.5;
      const u0 = Math.cos(a0) * rx;
      const v0 = baseY + Math.sin(a0) * ry;
      const u1 = Math.cos(a1) * rx;
      const v1 = baseY + Math.sin(a1) * ry;
      const nLen = Math.hypot(Math.cos(am) / rx, Math.sin(am) / ry);
      const nu = (Math.cos(am) / rx) / nLen;
      const nv = (Math.sin(am) / ry) / nLen;

      if (axis === 'z') {
        pushQuad(
          lx + u0,
          v0,
          lz + hLen,
          lx + u0,
          v0,
          lz - hLen,
          lx + u1,
          v1,
          lz - hLen,
          lx + u1,
          v1,
          lz + hLen,
          nu,
          nv,
          0,
          hex
        );
        // End caps
        pushTri(
          lx,
          baseY,
          lz + hLen,
          lx + u0,
          v0,
          lz + hLen,
          lx + u1,
          v1,
          lz + hLen,
          0,
          0,
          1,
          hex
        );
        pushTri(
          lx,
          baseY,
          lz - hLen,
          lx + u1,
          v1,
          lz - hLen,
          lx + u0,
          v0,
          lz - hLen,
          0,
          0,
          -1,
          hex
        );
      } else {
        pushQuad(
          lx - hLen,
          v0,
          lz + u0,
          lx + hLen,
          v0,
          lz + u0,
          lx + hLen,
          v1,
          lz + u1,
          lx - hLen,
          v1,
          lz + u1,
          0,
          nv,
          nu,
          hex
        );
        pushTri(
          lx + hLen,
          baseY,
          lz,
          lx + hLen,
          v1,
          lz + u1,
          lx + hLen,
          v0,
          lz + u0,
          1,
          0,
          0,
          hex
        );
        pushTri(
          lx - hLen,
          baseY,
          lz,
          lx - hLen,
          v0,
          lz + u0,
          lx - hLen,
          v1,
          lz + u1,
          -1,
          0,
          0,
          hex
        );
      }
    }
  };

  const pushQuarterDome = (
    radius: number,
    baseY: number,
    peakY: number,
    qX: -1 | 1,
    qZ: -1 | 1,
    lx: number,
    lz: number,
    hex: number
  ) => {
    const rise = peakY - baseY;
    const rings = 3;
    const slices = 4;
    const startPhi =
      qX > 0 && qZ > 0
        ? 0
        : qX < 0 && qZ > 0
          ? Math.PI * 0.5
          : qX < 0 && qZ < 0
            ? Math.PI
            : Math.PI * 1.5;

    for (let r = 0; r < rings; r++) {
      const t0 = (r / rings) * (Math.PI * 0.5);
      const t1 = ((r + 1) / rings) * (Math.PI * 0.5);
      const rad0 = Math.cos(t0) * radius;
      const rad1 = Math.cos(t1) * radius;
      const y0 = baseY + Math.sin(t0) * rise;
      const y1 = baseY + Math.sin(t1) * rise;
      const tm = (t0 + t1) * 0.5;

      for (let s = 0; s < slices; s++) {
        const p0 = startPhi + (s / slices) * (Math.PI * 0.5);
        const p1 = startPhi + ((s + 1) / slices) * (Math.PI * 0.5);
        const pm = (p0 + p1) * 0.5;
        const nx = Math.cos(tm) * Math.cos(pm);
        const ny = Math.sin(tm);
        const nz = Math.cos(tm) * Math.sin(pm);

        const ax = lx + Math.cos(p1) * rad0;
        const az = lz + Math.sin(p1) * rad0;
        const bx = lx + Math.cos(p0) * rad0;
        const bz = lz + Math.sin(p0) * rad0;
        const cx = lx + Math.cos(p0) * rad1;
        const cz = lz + Math.sin(p0) * rad1;
        const dx = lx + Math.cos(p1) * rad1;
        const dz = lz + Math.sin(p1) * rad1;

        if (r === rings - 1) {
          pushTri(ax, y0, az, bx, y0, bz, lx, peakY, lz, nx, ny, nz, hex);
        } else {
          pushQuad(ax, y0, az, bx, y0, bz, cx, y1, cz, dx, y1, dz, nx, ny, nz, hex);
        }
      }
    }
  };

  const finalize = (cx: number, cz: number) => {
    if (pos.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geometry.computeBoundingSphere();

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx + minX - 0.5, minY - 0.5, cz + minZ - 0.5),
      new THREE.Vector3(cx + maxX + 0.5, maxY + 0.5, cz + maxZ + 0.5)
    );
    return { geometry, boundingBox };
  };

  return {
    pushTri,
    pushQuad,
    pushSmoothQuad,
    pushGroundQuad,
    pushBox,
    pushGableRoof,
    pushCylinder,
    pushBarrelVault,
    pushQuarterDome,
    setRotSteps,
    setOffset,
    finalize,
  };
}

const _lodScrubCol = new THREE.Color(COL_SCRUB_GRASS);
const _lodDirtCol = new THREE.Color(COL_ROCKY_DIRT);
const _lodRockCol = new THREE.Color(COL_ROCK_SLATE);
const _lodMeadowTmp = new THREE.Color();
const _lodRoadTmp = new THREE.Color();

export function createBlockLodGenerator(
  seed: number,
  mats: MaterialLibrary
): BlockLodGenerator {
  // Single dedicated LOD material (never mutates mats.*, cleanly disposed)
  const lodMat = mats.applyLodDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.06,
      envMapIntensity: 0.14,
      fog: true,
    })
  );

  function pushStandardGround(b: LodMeshBuilder, innerHex = COL_SIDEWALK): void {
    const h = GRID_STEP * 0.5;
    const sw = BLOCK_SIZE * 0.5;
    b.pushGroundQuad(-h, h, -h, h, 0.0, COL_ASPHALT);
    b.pushGroundQuad(-sw, sw, -sw, sw, 0.14, innerHex);
  }

  function pushCountryHeightfield(
    b: LodMeshBuilder,
    cx: number,
    cz: number,
    meadowHex: number,
    roadHex: number,
    steps = 4
  ): void {
    const half = GRID_STEP * 0.5;
    const stepSize = GRID_STEP / steps;
    const isWildernessZone = Math.hypot(cx, cz) / GRID_STEP >= COUNTRY_WILDERNESS_BLOCKS - 0.5;
    _lodMeadowTmp.setHex(meadowHex);
    _lodRoadTmp.setHex(roadHex);

    const sampleRawH = (wx: number, wz: number) =>
      Math.max(getCountryTerrainHeightAt(seed, wx, wz), getMountainHeightAt(seed, wx, wz));

    const stride = steps + 1;
    const gridH = new Float32Array(stride * stride);
    const gridDr = new Float32Array(stride * stride);
    const gridN = new Float32Array(stride * stride * 3);
    const gridC = new Float32Array(stride * stride * 3);

    for (let iz = 0; iz <= steps; iz++) {
      const lz = -half + iz * stepSize;
      const wz = cz + lz;
      for (let ix = 0; ix <= steps; ix++) {
        const lx = -half + ix * stepSize;
        const wx = cx + lx;
        const drM = getSignedMountainDistM(wx, wz);
        let tuck = 0;
        if (drM > 1.0) {
          const tt = Math.min(1, (drM - 1.0) / 16.0);
          tuck = tt * tt * (3 - 2 * tt) * 2.8;
        }
        const h = sampleRawH(wx, wz) - tuck;

        // Continuous world-space analytic normal shared bit-for-bit across adjacent 70m block edges
        const eps = 2.0;
        const dYdX = (sampleRawH(wx + eps, wz) - sampleRawH(wx - eps, wz)) / (2 * eps);
        const dYdZ = (sampleRawH(wx, wz + eps) - sampleRawH(wx, wz - eps)) / (2 * eps);
        const inv = 1 / Math.hypot(-dYdX, 1, -dYdZ);
        const nx = -dYdX * inv;
        const ny = inv;
        const nz = -dYdZ * inv;

        const idx = iz * stride + ix;
        gridH[idx] = h;
        gridDr[idx] = drM;
        gridN[idx * 3] = nx;
        gridN[idx * 3 + 1] = ny;
        gridN[idx * 3 + 2] = nz;

        if (isWildernessZone) {
          // Continuous world-space biome vertex color matching zoneBlocks.ts (eliminates 70m checkerboard grid!)
          const [wS, wD, wR] = sampleWildernessBiomeWeights(seed, wx, wz, ny);
          gridC[idx * 3] = _lodScrubCol.r * wS + _lodDirtCol.r * wD + _lodRockCol.r * wR;
          gridC[idx * 3 + 1] = _lodScrubCol.g * wS + _lodDirtCol.g * wD + _lodRockCol.g * wR;
          gridC[idx * 3 + 2] = _lodScrubCol.b * wS + _lodDirtCol.b * wD + _lodRockCol.b * wR;
        } else {
          const isEdgeVert = ix === 0 || ix === steps || iz === 0 || iz === steps;
          const cRef = isEdgeVert ? _lodRoadTmp : _lodMeadowTmp;
          gridC[idx * 3] = cRef.r;
          gridC[idx * 3 + 1] = cRef.g;
          gridC[idx * 3 + 2] = cRef.b;
        }
      }
    }

    for (let iz = 0; iz < steps; iz++) {
      const z0 = -half + iz * stepSize;
      const z1 = z0 + stepSize;
      for (let ix = 0; ix < steps; ix++) {
        const i00 = iz * stride + ix;
        const i10 = iz * stride + (ix + 1);
        const i01 = (iz + 1) * stride + ix;
        const i11 = (iz + 1) * stride + (ix + 1);
        if (gridDr[i00] > 28.0 && gridDr[i10] > 28.0 && gridDr[i01] > 28.0 && gridDr[i11] > 28.0) {
          continue;
        }
        const x0 = -half + ix * stepSize;
        const x1 = x0 + stepSize;
        b.pushSmoothQuad(
          x0,
          gridH[i00],
          z0,
          gridN[i00 * 3],
          gridN[i00 * 3 + 1],
          gridN[i00 * 3 + 2],
          gridC[i00 * 3],
          gridC[i00 * 3 + 1],
          gridC[i00 * 3 + 2],
          x0,
          gridH[i01],
          z1,
          gridN[i01 * 3],
          gridN[i01 * 3 + 1],
          gridN[i01 * 3 + 2],
          gridC[i01 * 3],
          gridC[i01 * 3 + 1],
          gridC[i01 * 3 + 2],
          x1,
          gridH[i11],
          z1,
          gridN[i11 * 3],
          gridN[i11 * 3 + 1],
          gridN[i11 * 3 + 2],
          gridC[i11 * 3],
          gridC[i11 * 3 + 1],
          gridC[i11 * 3 + 2],
          x1,
          gridH[i10],
          z0,
          gridN[i10 * 3],
          gridN[i10 * 3 + 1],
          gridN[i10 * 3 + 2],
          gridC[i10 * 3],
          gridC[i10 * 3 + 1],
          gridC[i10 * 3 + 2]
        );
      }
    }
  }

  function pushMonorailViaductLod(b: LodMeshBuilder): void {
    b.setRotSteps(0);
    // Diagonal steel deck girder spanning the full block diagonal (~99m) at y = 10.6m
    b.pushBox(99.0, 1.1, 7.6, 0, 10.65, 0, COL_STEEL, MONO_ROT_Y);
    // 3 structural support piers along the block diagonal (center + both edges)
    const cosR = Math.cos(MONO_ROT_Y);
    const sinR = Math.sin(MONO_ROT_Y);
    for (const u of [-35.0, 0.0, 35.0]) {
      const px = u * cosR;
      const pz = -u * sinR;
      b.pushBox(1.5, 10.2, 5.2, px, 5.1, pz, COL_STEEL, MONO_ROT_Y);
    }
  }

  function emitBlockIntoBuilder(
    b: LodMeshBuilder,
    bx: number,
    bz: number,
    includeEmpireBase: boolean,
    terrainSteps = 4
  ): CityBlockKind | null {
    const kind = classifyBlockKind(seed, bx, bz);

    // Mountains use persistent distantMountains; Empire State Building is kept at full detail on the ground
    // but gets a limestone podium + lower shaft base in aerial super-chunks beneath the persistent steel skeleton.
    if (kind === 'mountain') {
      return null;
    }
    if (kind === 'empire' && !includeEmpireBase) {
      return null;
    }

    const hasMono = isYellowMonorailBlock(bx, bz);
    if (kind === 'ocean' && !hasMono) {
      return null;
    }

    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;
    const rng = mulberry32(hashCoords(seed, bx, bz));
    b.setRotSteps(0);

    if (kind === 'empire') {
      pushStandardGround(b, COL_SIDEWALK);
      // Floors 1-5 granite podium (±18m, y=0.14..19.50m) + Floors 6-20 limestone lower shaft (±15x±13m, y=19.50..75.75m)
      b.pushBox(36.0, 19.36, 36.0, 0, 0.14 + 19.36 * 0.5, 0, COL_LIMESTONE);
      b.pushBox(30.0, 56.25, 26.0, 0, 19.5 + 56.25 * 0.5, 0, COL_LIMESTONE);
      return kind;
    }

    if (kind === 'ocean') {
      pushMonorailViaductLod(b);
    } else if (kind === 'union') {
      pushStandardGround(b, COL_SIDEWALK);
      // Monumental Beaux-Arts hall + upper attic + barrel copper roof + 4 corner turrets
      b.pushBox(53.0, 20.0, 53.0, 0, 10.0, 0, COL_UNION_LIMESTONE);
      b.pushBox(48.0, 4.5, 48.0, 0, 22.25, 0, COL_UNION_LIMESTONE);
      b.pushBarrelVault(12.8, 8.19, 46.4, 8, 0, 24.2, 0, COL_COPPER, 'z');
      b.pushBox(5.2, 1.4, 38.5, 0, 32.55, 0, COL_COPPER);
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          b.pushBox(7.6, 8.8, 7.6, sx * 23.0, 24.4, sz * 23.0, COL_UNION_LIMESTONE);
          b.pushCylinder(0.2, 1.2, 3.4, 6, sx * 23.0, 30.5, sz * 23.0, COL_BRASS);
        }
      }
    } else if (kind === 'west_terminal') {
      pushStandardGround(b, COL_SIDEWALK);
      // Brick station headhouse + pitched dark-slate roof + clock pediment
      b.pushBox(14.0, 10.4, 51.0, 17.0, 5.2, 0, COL_DARK_BRICK);
      b.pushGableRoof(14.6, 3.1, 52.6, 17.0, 10.4, 0, COL_SLATE_ROOF);
      b.pushBox(1.8, 5.8, 11.4, 23.35, 13.3, 0, COL_DARK_BRICK);
      // 3 open-air platform canopies
      b.pushBox(3.4, 0.7, 48.0, -39.175, 6.8, 0, COL_SLATE_ROOF);
      b.pushBox(3.2, 0.7, 48.0, -31.0, 6.8, 0, COL_SLATE_ROOF);
      b.pushBox(6.4, 0.9, 48.0, -19.325, 7.0, 0, COL_SLATE_ROOF);
    } else if (kind === 'botanical') {
      pushStandardGround(b, COL_LIMESTONE);
      const qX: -1 | 1 = bx === 2 ? -1 : 1;
      const qZ: -1 | 1 = bz === -3 ? -1 : 1;
      const offX = BOTANICAL_CENTER_X - cx;
      const offZ = BOTANICAL_CENTER_Z - cz;
      const toLX = (px: number) => px + offX;
      const toLZ = (pz: number) => pz + offZ;

      // Main glasshouse quadrant volume (px: 6.6..54, pz: 0..54, height 20m)
      b.pushBox(47.0, 20.0, 48.0, toLX(qX * 30.2), 10.0, toLZ(qZ * 24.0), COL_CRYSTAL_GLASS);
      // East/West monumental arched barrel-vault conservatory wings (emitted once per X-side to avoid quadrant overlap)
      if (qZ === 1) {
        b.pushBarrelVault(
          18.0,
          17.5,
          37.4,
          6,
          toLX(qX * 35.3),
          20.0,
          toLZ(0),
          COL_CRYSTAL_GLASS,
          'x'
        );
      }
      // North/South streetcar entrance nave vaults (emitted once per Z-side to avoid quadrant overlap)
      if (qX === -1) {
        b.pushBarrelVault(
          6.6,
          6.2,
          30.5,
          6,
          toLX(0),
          20.0,
          toLZ(qZ * 38.75),
          COL_CRYSTAL_IRON,
          'z'
        );
      }
      // Central glass rotunda drum (r=24.5, y=20..27.5) & quarter dome (y=27.5..49.55)
      b.pushBox(24.5, 7.5, 24.5, toLX(qX * 12.25), 23.75, toLZ(qZ * 12.25), COL_CRYSTAL_IRON);
      b.pushQuarterDome(24.5, 27.5, 49.55, qX, qZ, toLX(0), toLZ(0), COL_CRYSTAL_GLASS);
      if (bx === 2 && bz === -2) {
        // Crown cupola & finial at palace center (emitted once on SW quadrant)
        b.pushCylinder(2.6, 3.2, 5.2, 8, toLX(0), 52.0, toLZ(0), COL_CRYSTAL_IRON);
        b.pushCylinder(0.2, 2.6, 3.2, 8, toLX(0), 56.2, toLZ(0), COL_COPPER);
      }
    } else if (kind === 'chatsworth') {
      pushStandardGround(b, COL_SIDEWALK);
      const role = getChatsworthRole(bx, bz) ?? 'center';
      const lowerBridgeY = 23.2;
      const upperBridgeY = 80.4;
      const bridgeDeckH = 2.4;
      const bridgeW = 5.3;
      const colGraniteWall = 0x6f737a;
      if (role === 'center') {
        // Center Art Deco Chatsworth Spire (36 floors): podium (0..23.2), mid shaft (23.2..80.4),
        // upper shaft (80.4..155.2), observation gallery (155.2..161.6), rounded 7-tier crown (161.6..205.5) & spire (230.3)
        b.pushBox(34.0, 23.2, 34.0, 0, 11.6, 0, colGraniteWall);
        b.pushBox(30.0, 57.2, 30.0, 0, 51.8, 0, colGraniteWall);
        b.pushBox(28.0, 74.8, 28.0, 0, 117.8, 0, colGraniteWall);
        // Observation platform waist-high parapet (155.2..156.42, trimmed cleanly between corner piers)
        b.pushBox(23.2, 1.22, 0.56, 0, 155.81, -13.72, colGraniteWall);
        b.pushBox(23.2, 1.22, 0.56, 0, 155.81, 13.72, colGraniteWall);
        b.pushBox(0.56, 1.22, 23.2, -13.72, 155.81, 0, colGraniteWall);
        b.pushBox(0.56, 1.22, 23.2, 13.72, 155.81, 0, colGraniteWall);
        // Observation deck corner piers (flush with 28x28 shaft, 155.2..160.5) & central elevator penthouse
        for (const sx of [-1, 1] as const) {
          for (const sz of [-1, 1] as const) {
            b.pushBox(2.4, 5.3, 2.4, sx * 12.8, 157.85, sz * 12.8, colGraniteWall);
          }
        }
        b.pushBox(10.9, 5.3, 9.3, 0, 157.85, -1.4, COL_STEEL);
        // Full-span sealed Observation Roof / Crown Base Ring Slab (160.5..161.6) WITH bottom face so zero sky/holes show from below!
        b.pushBox(28.0, 1.1, 28.0, 0, 161.05, 0, COL_CRYSTAL_IRON, 0, true);
        // Rounded crown base collar (161.54..162.9) seated cleanly into sealed roof slab
        b.pushCylinder(12.95, 13.55, 1.36, 16, 0, 162.22, 0, COL_CRYSTAL_IRON, true);
        // Rounded 7-tier terraced stainless-steel Chatsworth sunburst crown (161.6..205.5)
        const tiers: Array<[number, number, number]> = [
          [10.7, 12.6, 6.2],
          [8.8, 10.6, 6.4],
          [7.0, 8.7, 6.6],
          [5.3, 6.9, 6.8],
          [3.7, 5.2, 6.6],
          [2.3, 3.6, 6.4],
          [1.35, 2.25, 4.9],
        ];
        let cy = 161.6;
        for (let t = 0; t < tiers.length; t++) {
          const [rt, rb, th] = tiers[t];
          b.pushCylinder(rt, rb, th + 0.06, 16, 0, cy + th * 0.5 - 0.03, 0, COL_CRYSTAL_IRON, true);
          cy += th;
        }
        // Soaring needle spire (205.44..230.3, bottom-capped to seal lantern base overhang)
        b.pushCylinder(0.1, 1.85, 24.86, 10, 0, cy + 12.37, 0, COL_CRYSTAL_IRON, true);
        // 4 NESW Open-Air Walkways at Floor 6 (15..35m) & Floor 19 (14..35m) with sealed undersides
        for (const [by, span, mid] of [
          [lowerBridgeY, 20.0, 25.0],
          [upperBridgeY, 21.0, 24.5],
        ] as const) {
          b.pushBox(bridgeW, bridgeDeckH, span, 0, by, -mid, COL_CRYSTAL_IRON, 0, true);
          b.pushBox(bridgeW, bridgeDeckH, span, 0, by, mid, COL_CRYSTAL_IRON, 0, true);
          b.pushBox(span, bridgeDeckH, bridgeW, mid, by, 0, COL_CRYSTAL_IRON, 0, true);
          b.pushBox(span, bridgeDeckH, bridgeW, -mid, by, 0, COL_CRYSTAL_IRON, 0, true);
        }
      } else {
        // Flanking NESW Art Deco Annex Skyscraper (19 floors: 0..85.2) + crown (85.2..97.9) + finial (105.9)
        b.pushBox(28.0, 23.2, 28.0, 0, 11.6, 0, colGraniteWall);
        b.pushBox(24.8, 62.0, 24.8, 0, 54.2, 0, colGraniteWall);
        b.pushBox(20.4, 4.5, 20.4, 0, 87.45, 0, COL_UNION_LIMESTONE);
        b.pushBox(14.8, 4.2, 14.8, 0, 91.8, 0, COL_CRYSTAL_IRON);
        b.pushBox(9.2, 4.0, 9.2, 0, 95.9, 0, COL_CRYSTAL_IRON);
        b.pushCylinder(0.08, 0.95, 8.0, 6, 0, 101.9, 0, COL_CRYSTAL_IRON);
        for (const by of [lowerBridgeY, upperBridgeY] as const) {
          if (role === 'north') {
            b.pushBox(bridgeW, bridgeDeckH, 22.6, 0, by, 23.7, COL_CRYSTAL_IRON, 0, true);
          } else if (role === 'south') {
            b.pushBox(bridgeW, bridgeDeckH, 22.6, 0, by, -23.7, COL_CRYSTAL_IRON, 0, true);
          } else if (role === 'east') {
            b.pushBox(22.6, bridgeDeckH, bridgeW, -23.7, by, 0, COL_CRYSTAL_IRON, 0, true);
          } else {
            b.pushBox(22.6, bridgeDeckH, bridgeW, 23.7, by, 0, COL_CRYSTAL_IRON, 0, true);
          }
        }
      }
    } else if (kind === 'green_yard') {
      pushStandardGround(b, COL_BALLAST);
      // Car repair workshop sheds on West (bx=8) and East (bx=12) portal blocks
      for (const ws of GREEN_YARD_WORKSHOPS) {
        const wMinX = Math.min(ws.closedX, ws.doorX);
        const wMaxX = Math.max(ws.closedX, ws.doorX);
        const blockMinX = cx - GRID_STEP * 0.5;
        const blockMaxX = cx + GRID_STEP * 0.5;
        const clipMinX = Math.max(wMinX, blockMinX);
        const clipMaxX = Math.min(wMaxX, blockMaxX);
        if (clipMaxX - clipMinX > 2.0) {
          const shopW = clipMaxX - clipMinX;
          const shopD = GREEN_YARD_SHOP_MAX_Z - GREEN_YARD_SHOP_MIN_Z;
          const midX = (clipMinX + clipMaxX) * 0.5 - cx;
          const midZ = (GREEN_YARD_SHOP_MIN_Z + GREEN_YARD_SHOP_MAX_Z) * 0.5;
          b.pushBox(shopW, 7.6, shopD, midX, 3.8, midZ, COL_DARK_BRICK);
          b.pushGableRoof(shopD, 2.6, shopW, midX, 7.6, midZ, COL_SLATE_ROOF, Math.PI * 0.5);
        }
      }
      // Central yard office building at bx === 10
      if (bx === 10) {
        b.pushBox(16.0, 5.4, 10.0, 0, 2.7, -18.5, COL_DARK_BRICK);
        b.pushBox(16.8, 0.5, 10.8, 0, 5.65, -18.5, COL_SLATE_ROOF);
      }
    } else if (kind === 'red_yard') {
      pushStandardGround(b, COL_BALLAST);
      if (bx === RED_YARD_THROAT_BX) {
        // 2-story Yardmaster Control Tower
        b.pushBox(6.8, 7.6, 5.4, 18.0, 3.8, -22.5, COL_DARK_BRICK);
        b.pushBox(8.0, 1.4, 6.6, 18.0, 8.3, -22.5, COL_COPPER);
      } else if (bx === RED_YARD_STORAGE_BX) {
        // Red Line Carhouse Repair Workshop
        b.pushBox(34.0, 7.2, 8.8, -6.0, 3.6, -13.0, COL_DARK_BRICK);
        b.pushBox(34.8, 0.8, 9.4, -6.0, 7.6, -13.0, COL_SLATE_ROOF);
      }
    } else if (kind === 'industrial') {
      pushStandardGround(b, COL_SIDEWALK);
      const role = getIndustrialRole(bx, bz) ?? 'warehouse';
      const col = bx - INDUSTRIAL_MIN_BX;
      const row = bz - INDUSTRIAL_MIN_BZ;
      if (role === 'foundry') {
        if (bx === INDUSTRIAL_PIER_BX) {
          b.pushBox(12.2, 10.5, 38.0, -20.0, 5.4, 1.0, COL_DARK_BRICK);
          b.pushBox(17.5, 25.0, 44.0, 16.0, 12.6, 0.0, COL_LIMESTONE);
        } else if (col >= 1 && col <= 2 && row <= 1) {
          b.pushCylinder(3.8, 5.8, 38.0, 8, -9.0, 19.2, 6.5, COL_SLATE_ROOF);
          b.pushCylinder(2.9, 2.9, 24.5, 8, 14.0, 12.4, 13.5, COL_TERRACOTTA);
          b.pushCylinder(1.5, 2.4, 48.0, 8, 20.5, 24.1, 2.0, COL_DARK_BRICK);
          b.pushBox(18.0, 10.5, 16.0, -16.5, 5.4, -15.5, COL_DARK_BRICK);
        } else {
          b.pushBox(48.0, 16.0, 24.0, 0.0, 8.1, 12.0, COL_DARK_BRICK);
          b.pushBox(46.0, 3.8, 9.6, 0.0, 18.0, 12.0, COL_SLATE_ROOF);
          b.pushCylinder(1.3, 2.0, 42.0, 8, -24.5, 21.1, -23.0, COL_DARK_BRICK);
        }
      } else if (role === 'car_plant') {
        const isMain = col >= 5 && col <= 6 && row >= 1 && row <= 4;
        if (isMain) {
          b.pushBox(48.0, 13.6, 40.0, 0.0, 6.9, 2.0, COL_LIMESTONE);
          b.pushBox(48.0, 2.8, 38.0, 0.0, 15.1, 2.0, COL_SLATE_ROOF);
        } else {
          b.pushBox(14.0, 5.0, 38.0, -17.0, 2.6, 2.0, COL_SLATE_ROOF);
          b.pushBox(6.4, 3.6, 5.2, -23.0, 1.9, 24.5, COL_DARK_BRICK);
        }
      } else {
        if (bx === INDUSTRIAL_PIER_BX) {
          b.pushBox(12.5, 9.5, 42.0, -20.0, 4.9, 0.0, COL_DARK_BRICK);
          b.pushBox(19.0, 12.2, 42.0, 16.5, 6.2, 0.0, COL_SLATE_ROOF);
        } else {
          b.pushBox(48.0, 13.0, 21.0, 0.0, 6.6, 13.5, COL_DARK_BRICK);
          b.pushBox(24.0, 11.0, 18.0, -13.0, 5.6, -14.5, COL_DARK_BRICK);
        }
      }
    } else if (kind === 'industrial_yard') {
      pushStandardGround(b, COL_BALLAST);
      b.pushBox(18.0, 6.0, 14.0, -11.0, 3.1, -12.0, COL_SLATE_ROOF);
      b.pushBox(14.0, 4.5, 14.0, 12.0, 2.4, 12.0, COL_WOOD_WEATH);
      b.pushBox(6.2, 3.4, 4.8, -21.5, 1.8, 21.5, COL_DARK_BRICK);
    } else if (kind === 'waterfront') {
      const zone = getCityZone(bx, bz);
      if (isIndustrialWaterfrontBlock(bx, bz)) {
        pushStandardGround(b, COL_SIDEWALK);
        b.pushBox(GRID_STEP, 5.4, 1.4, 0, -2.55, 34.45, COL_LIMESTONE);
        if (bx !== INDUSTRIAL_PIER_BX) {
          b.pushBox(24.0, 9.0, 18.0, -11.0, 4.6, 2.5, COL_DARK_BRICK);
        } else {
          b.pushBox(9.5, 5.2, 16.0, 21.0, 2.7, -1.0, COL_DARK_BRICK);
        }
      } else if (zone === 'country') {
        // Sloping natural bluff & beach down to ocean level
        const h = GRID_STEP * 0.5;
        b.pushGroundQuad(-h, h, -h, -2.0, 0.18, COL_MEADOW);
        b.pushQuad(-h, 0.18, -2.0, -h, -2.2, h, h, -2.2, h, h, 0.18, -2.0, 0, 0.997, 0.064, COL_SAND);
      } else if (zone === 'midtown') {
        const hasSouthSubwayEntry =
          bx % 2 === 0 && !isGreenYardBlock(bx, bz - 1) && isGreenLineSubwayBlock(bx, bz - 1);
        pushStandardGround(b, COL_LAWN);
        // Seawall face along south edge
        b.pushBox(GRID_STEP, 5.4, 1.4, 0, -2.55, 34.45, COL_LIMESTONE);
        // 3 coastal clapboard cottages facing the ocean
        for (let hi = 0; hi < 3; hi++) {
          const lx = -19.5 + hi * 19.5;
          if (hasSouthSubwayEntry && lx > 0) continue;
          const houseHex = HOUSE_COLORS[(Math.abs(bx) + hi) % HOUSE_COLORS.length];
          b.pushBox(10.2, 5.8, 8.2, lx, 3.1, -9.5, houseHex);
          b.pushGableRoof(11.0, 2.6, 8.9, lx, 6.0, -9.5, COL_SLATE_ROOF);
        }
      } else {
        // Downtown harbor quay, seawall, terminal hall / customs sheds & pier deck
        pushStandardGround(b, COL_SIDEWALK);
        b.pushBox(GRID_STEP, 5.4, 1.4, 0, -2.55, 34.42, COL_LIMESTONE);
        if (bx === 0) {
          // Pier 54 White Star Terminal Hall
          const hx = -11.5;
          const hz = 4.0;
          b.pushBox(28.0, 13.8, 24.0, hx, 7.04, hz, COL_DARK_BRICK);
          b.pushBarrelVault(9.6, 4.0, 28.0, 8, hx, 14.1, hz, COL_COPPER, 'x');
          for (const tx of [-24.5, 1.5]) {
            b.pushBox(4.6, 6.4, 4.6, tx, 17.0, 13.4, COL_LIMESTONE);
            b.pushCylinder(0.2, 2.7, 3.4, 6, tx, 21.8, 13.4, COL_COPPER);
          }
        } else {
          // Match exact RNG sequence of downtown waterfront sheds
          const shedSpecs = [
            { x: -15.0, z: 6.5, w: 23.0, d: 24.0, h: 12.0 + Math.floor(rng() * 5) },
            { x: 14.0, z: 7.5, w: 21.0, d: 22.0, h: 10.0 + Math.floor(rng() * 4) },
          ];
          for (let idx = 0; idx < shedSpecs.length; idx++) {
            const s = shedSpecs[idx];
            let sh = s.h;
            if (hasMono && doesBoxIntersectMonorailTunnel(s.x, s.z, s.w, s.d, 0.14, sh)) {
              sh = Math.max(sh, Math.ceil(MONO_TUNNEL_MAX_Y + 3.0));
            }
            b.pushBox(s.w, sh, s.d, s.x, sh * 0.5 + 0.14, s.z, idx === 0 ? COL_DARK_BRICK : COL_TERRACOTTA);
          }
          // Harbor wooden pier extending south over the ocean
          const pier = getHarborPierLayout(seed, bx);
          b.pushBox(
            pier.pierWidth,
            1.4,
            pier.pierLength,
            pier.pierCenterX,
            -0.55,
            pier.pierStartZ + pier.pierLength * 0.5,
            COL_WOOD_WEATH
          );
        }
      }
      if (hasMono) {
        pushMonorailViaductLod(b);
      }
    } else {
      // Standard & zone blocks — consume first roll on random blocks to match createBlock RNG
      const isFixedBlock =
        (bx === 0 && bz === -1) ||
        (bx === 0 && bz === 0) ||
        (bx === -1 && bz === 0) ||
        (bx === 1 && bz === 0) ||
        (bx === 1 && bz === -1) ||
        (bx === 2 && bz === -1) ||
        (bx === 2 && bz === 0) ||
        isBotanicalBlock(bx, bz) ||
        isEmpireBlock(bx, bz) ||
        isChatsworthComplexBlock(bx, bz);
      if (!isFixedBlock) {
        rng();
      }
      const isSubwayGrid = bx % 2 === 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz);
      const hasSouthSubwayEntry =
        bx % 2 === 0 &&
        (bz - 1) % 2 === 0 &&
        !isGreenYardBlock(bx, bz - 1) &&
        isGreenLineSubwayBlock(bx, bz - 1);

      if (kind === 'district') {
        pushStandardGround(b, COL_SIDEWALK);
        const subOffsets: Array<{ x: number; z: number; w: number; d: number; h: number }> = [
          { x: -11, z: -10, w: 18, d: 18, h: 24 + Math.floor(rng() * 26) },
          ...(isSubwayGrid
            ? []
            : [{ x: 11, z: -10, w: 17, d: 19, h: 18 + Math.floor(rng() * 22) }]),
          { x: -10, z: 11, w: 19, d: 16, h: 20 + Math.floor(rng() * 18) },
          { x: 11, z: 11, w: 17, d: 17, h: 16 + Math.floor(rng() * 28) },
        ];
        for (let idx = 0; idx < subOffsets.length; idx++) {
          const sb = subOffsets[idx];
          let sh = sb.h;
          if (hasMono && doesBoxIntersectMonorailTunnel(sb.x, sb.z, sb.w, sb.d, 0.14, sh)) {
            sh = Math.max(sh, Math.ceil(MONO_TUNNEL_MAX_Y + 3.0));
          }
          const hex =
            idx % 3 === 0 ? COL_DARK_BRICK : idx % 3 === 1 ? COL_TERRACOTTA : COL_LIMESTONE;
          b.pushBox(sb.w, sh, sb.d, sb.x, sh * 0.5 + 0.14, sb.z, hex);
          if (idx === 0) {
            // Iconic rooftop water tower silhouette
            b.pushCylinder(2.1, 2.1, 4.8, 8, sb.x, sh + 3.2, sb.z, COL_WOOD_WEATH);
            b.pushCylinder(0.15, 2.3, 1.5, 8, sb.x, sh + 6.35, sb.z, COL_COPPER);
          }
        }
      } else if (kind === 'hotel') {
        pushStandardGround(b, COL_SIDEWALK);
        // Exact RNG order matching buildHotelBlock in hotel.ts
        generateHotelName(rng);
        const rotSteps = bx === 0 && bz === -1 ? 0 : Math.floor(rng() * 4);
        const numFloors =
          bx === 0 && bz === -1 ? 10 : 4 + (hashCoords(seed, bx, bz, 409) % 13);
        const topFloorY =
          numFloors === 1
            ? HOTEL_LOBBY_Y
            : HOTEL_LOBBY_Y + HOTEL_LOBBY_H + (numFloors - 1) * HOTEL_FLOOR_H;
        const ceilY = topFloorY + 4.8;
        const facadeHex =
          rng() > 0.5 ? COL_LIMESTONE : rng() > 0.35 ? COL_TERRACOTTA : COL_DARK_BRICK;

        const groundH = 6.2;
        const towerH = Math.max(12.2, ceilY + 0.6 - groundH);
        const towerTopY = groundH + towerH + 0.8;
        const crownH = numFloors >= 10 ? 9.0 : 5.5;
        const crownW = numFloors >= 10 ? 18.0 : 14.0;

        b.setRotSteps(rotSteps);
        b.pushBox(38.0, groundH, 36.0, 0, groundH * 0.5, 0, facadeHex);
        b.pushBox(36.0, towerH + 0.8, 34.0, 0, groundH + (towerH + 0.8) * 0.5, 0, facadeHex);
        b.pushBox(crownW, crownH, crownW, 0, towerTopY + crownH * 0.5, -2.0, facadeHex);
        b.pushCylinder(1.6, 3.2, 4.5, 8, 0, towerTopY + crownH + 2.4, -2.0, COL_COPPER);
        b.pushCylinder(0.2, 0.5, 7.5, 6, 0, towerTopY + crownH + 7.8, -2.0, COL_BRASS);
        b.setRotSteps(0);
      } else if (kind === 'storefront') {
        pushStandardGround(b, COL_SIDEWALK);
        const rotSteps = getLowriseRotSteps(seed, bx, bz);
        b.setRotSteps(rotSteps);
        const bayXs = [-16.2, -5.4, 5.4, 16.2];
        const rowSpecs: ReadonlyArray<{ zCenter: number; outZ: -1 | 1 }> = [
          { zCenter: -12.4, outZ: -1 },
          { zCenter: 12.4, outZ: 1 },
        ];
        for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
          const row = rowSpecs[rowIdx];
          for (let bayIdx = 0; bayIdx < bayXs.length; bayIdx++) {
            const sx = bayXs[bayIdx];
            if (isSubwayGrid && row.outZ < 0 && sx > 0) continue;
            const hHash = hashCoords(seed, bx * 7 + bayIdx, bz * 11 + rowIdx, 409);
            const wallChoice = hHash % 5;
            const wallHex =
              wallChoice <= 1
                ? COL_STOREFRONT_CHARCOAL
                : wallChoice <= 3
                  ? COL_DARK_BRICK
                  : COL_BROWNSTONE_DARK;
            const h = 7.8 + ((hHash >>> 4) % 18) * 0.1; // 7.8..9.5m
            b.pushBox(10.74, h, 13.2, sx, h * 0.5 + 0.06, row.zCenter, wallHex);
          }
        }
        b.setRotSteps(0);
      } else if (kind === 'brownstone') {
        pushStandardGround(b, COL_SIDEWALK);
        const rotSteps = getLowriseRotSteps(seed, bx, bz);
        b.setRotSteps(rotSteps);
        const houseXs = [-18.0, -10.8, -3.6, 3.6, 10.8, 18.0];
        const rowSpecs: ReadonlyArray<{ zCenter: number; outZ: -1 | 1 }> = [
          { zCenter: -12.4, outZ: -1 },
          { zCenter: 12.4, outZ: 1 },
        ];
        for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
          const row = rowSpecs[rowIdx];
          for (let houseIdx = 0; houseIdx < houseXs.length; houseIdx++) {
            const hx = houseXs[houseIdx];
            if (isSubwayGrid && row.outZ < 0 && hx > 0) continue;
            const useDark = (houseIdx + rowIdx + (bx & 1)) % 2 === 1;
            const wallHex = useDark ? COL_BROWNSTONE_DARK : COL_BROWNSTONE;
            const hHash = hashCoords(seed, bx * 13 + houseIdx, bz * 17 + rowIdx, 521);
            const h = hasMono ? 9.8 : (hHash % 10) < 3 ? 11.4 : 10.0;
            b.pushBox(7.14, h, 13.2, hx, h * 0.5 + 0.06, row.zCenter, wallHex);
          }
        }
        b.setRotSteps(0);
      } else if (kind === 'plaza') {
        pushStandardGround(b, COL_SIDEWALK);
        const variant = selectPlazaVariant(seed, bx, bz);
        // Monumental centerpiece silhouette
        if (variant.centerpiece === 'art_deco_sculpture') {
          b.pushBox(4.8, 2.2, 4.8, 0, 1.24, 0, COL_LIMESTONE);
          b.pushCylinder(0.8, 2.1, 10.5, 6, 0, 7.6, 0, COL_BRASS);
        } else if (variant.centerpiece === 'fountain') {
          b.pushCylinder(7.6, 8.0, 1.1, 10, 0, 0.7, 0, COL_LIMESTONE);
          b.pushCylinder(2.2, 3.2, 3.6, 8, 0, 3.0, 0, COL_COPPER);
        }
        // Gateway arches on open street-facing cardinal sides (skip shared plaza edges)
        const archHex = variant.archVariant === 'art_nouveau' ? COL_COPPER : COL_LIMESTONE;
        if (!isPlazaBlock(seed, bx, bz - 1)) {
          b.pushBox(10.5, 7.2, 2.2, 0, 3.74, -24.5, archHex);
        }
        if (!isPlazaBlock(seed, bx, bz + 1)) {
          b.pushBox(10.5, 7.2, 2.2, 0, 3.74, 24.5, archHex);
        }
        if (!isPlazaBlock(seed, bx - 1, bz)) {
          b.pushBox(2.2, 7.2, 10.5, -24.5, 3.74, 0, archHex);
        }
        if (!isPlazaBlock(seed, bx + 1, bz)) {
          b.pushBox(2.2, 7.2, 10.5, 24.5, 3.74, 0, archHex);
        }
      } else if (kind === 'garden') {
        pushStandardGround(b, COL_LAWN);
        // Perimeter stone balustrade walls & corner garden pavilions/cypresses on street edges
        const north = isGardenBlock(seed, bx, bz - 1);
        const south = isGardenBlock(seed, bx, bz + 1);
        const east = isGardenBlock(seed, bx + 1, bz);
        const west = isGardenBlock(seed, bx - 1, bz);
        if (!north) b.pushBox(50.0, 1.4, 1.2, 0, 0.84, -24.5, COL_LIMESTONE);
        if (!south) b.pushBox(50.0, 1.4, 1.2, 0, 0.84, 24.5, COL_LIMESTONE);
        if (!west) b.pushBox(1.2, 1.4, 50.0, -24.5, 0.84, 0, COL_LIMESTONE);
        if (!east) b.pushBox(1.2, 1.4, 50.0, 24.5, 0.84, 0, COL_LIMESTONE);
        // Tall Roman cypress tree silhouettes in the sunken garden
        for (const [tx, tz] of [
          [-16.0, -16.0],
          [16.0, -16.0],
          [-16.0, 16.0],
          [16.0, 16.0],
        ] as const) {
          b.pushCylinder(0.4, 2.2, 10.5, 6, tx, 4.5, tz, COL_TREE_FOLIAGE);
        }
      } else if (kind === 'small_house') {
        pushStandardGround(b, COL_LAWN);
        const rotSteps = getLowriseRotSteps(seed, bx, bz);
        b.setRotSteps(rotSteps);
        const lots: ReadonlyArray<{ x: number; z: number; yaw: number }> = [
          { x: -16.5, z: 14.5, yaw: 0 },
          { x: 0.0, z: 14.5, yaw: 0 },
          { x: 16.5, z: 14.5, yaw: 0 },
          { x: -16.5, z: -14.5, yaw: Math.PI },
          { x: 0.0, z: -14.5, yaw: Math.PI },
          { x: 16.5, z: -14.5, yaw: Math.PI },
        ];
        for (let i = 0; i < lots.length; i++) {
          const lot = lots[i];
          if ((isSubwayGrid || hasSouthSubwayEntry) && lot.x > 0 && lot.z < 0) continue;
          const hHash = hashCoords(seed, bx * 19 + i, bz * 23, 613);
          const houseHex = HOUSE_COLORS[hHash % HOUSE_COLORS.length];
          const w = 9.2;
          const h = 5.4;
          const d = 8.0;
          b.pushBox(w, h, d, lot.x, h * 0.5 + 0.2, lot.z, houseHex, lot.yaw);
          b.pushGableRoof(w + 0.6, 2.5, d + 0.6, lot.x, h + 0.2, lot.z, COL_SLATE_ROOF, lot.yaw);
        }
        b.setRotSteps(0);
      } else if (kind === 'park') {
        pushStandardGround(b, COL_LAWN);
        // Central neighborhood octagonal bandstand gazebo
        b.pushCylinder(4.6, 4.6, 0.9, 8, 0, 0.6, 0, COL_WOOD_WEATH);
        b.pushCylinder(0.4, 5.2, 2.6, 8, 0, 5.6, 0, COL_COPPER);
        // Large perimeter shade tree canopy masses
        for (const [tx, tz] of [
          [-19.0, -19.0],
          [0.0, -20.0],
          [19.0, -19.0],
          [-20.0, 0.0],
          [20.0, 0.0],
          [-19.0, 19.0],
          [0.0, 20.0],
          [19.0, 19.0],
        ] as const) {
          if ((isSubwayGrid || hasSouthSubwayEntry) && tx > 5 && tz < -5) continue;
          b.pushCylinder(1.2, 4.2, 6.2, 6, tx, 5.4, tz, COL_TREE_FOLIAGE);
        }
      } else if (kind === 'village') {
        const blockY = getCountryBlockElevation(seed, bx, bz);
        pushCountryHeightfield(b, cx, cz, COL_MEADOW, COL_BALLAST, terrainSteps);
        const centerVariant = hashCoords(seed, bx, bz, 743) % 3;

        if (centerVariant === 0) {
          // Country Parish Church with nave, gable roof, bell tower & copper spire (~22m)
          const cxp = -15.4;
          const czp = -15.5;
          const baseY = blockY + 0.68;
          b.pushBox(13.6, 6.6, 20.4, cxp, baseY + 3.3, czp, COL_STONE_WALL);
          b.pushGableRoof(14.0, 4.6, 20.8, cxp, baseY + 6.6, czp, COL_SLATE_ROOF);
          // Bell tower & spire on front end
          const twZ = czp + 10.2 - 2.3;
          b.pushBox(5.2, 13.8, 5.2, cxp, baseY + 6.9, twZ, COL_STONE_WALL);
          b.pushCylinder(0.18, 2.4, 8.4, 6, cxp, baseY + 18.0, twZ, COL_COPPER);
        } else if (centerVariant === 1) {
          // 1930s Country General Store with false front
          const sxp = -14.5;
          const szp = -14.5;
          b.pushBox(10.8, 4.4, 8.4, sxp, blockY + 2.24, szp, COL_WOOD_WEATH);
          b.pushBox(11.0, 1.9, 0.6, sxp, blockY + 5.2, szp + 4.1, COL_HOUSE_CREAM);
        }

        const activeLots =
          centerVariant === 2
            ? [
                { x: -15.5, z: -15.5, yaw: 0 },
                { x: 15.5, z: -15.5, yaw: 0 },
                { x: -15.5, z: 15.5, yaw: Math.PI },
                { x: 15.5, z: 15.5, yaw: Math.PI },
              ]
            : [
                { x: 15.0, z: -15.0, yaw: 0 },
                { x: -15.0, z: 15.0, yaw: Math.PI },
                { x: 15.0, z: 15.0, yaw: Math.PI },
              ];
        for (let i = 0; i < activeLots.length; i++) {
          const lot = activeLots[i];
          const cHash = hashCoords(seed, bx * 29 + i, bz * 31, 823);
          const houseHex = HOUSE_COLORS[cHash % HOUSE_COLORS.length];
          b.pushBox(8.6, 4.8, 7.6, lot.x, blockY + 2.5, lot.z, houseHex, lot.yaw);
          b.pushGableRoof(9.2, 2.4, 8.2, lot.x, blockY + 4.9, lot.z, COL_SLATE_ROOF, lot.yaw);
        }
      } else if (kind === 'farm') {
        const blockY = getCountryBlockElevation(seed, bx, bz);
        const isMonoLoopBlock = isYellowMonorailNorthLoop(bx, bz);
        const farmType = isMonoLoopBlock ? 3 : hashCoords(seed, bx, bz, 331) % 4;
        const groundHex =
          farmType === 0 ? COL_WHEAT : farmType === 1 ? COL_PLOWED : COL_MEADOW;
        pushCountryHeightfield(b, cx, cz, groundHex, COL_PLOWED, terrainSteps);

        const isRamshackleBarn = (hashCoords(seed, bx, bz, 991) & 1) === 1;
        const barnLodHex = isRamshackleBarn ? 0x6f4033 : COL_BARN_RED;
        if (farmType === 0) {
          // Junk-market red gambrel barn + tall cylindrical grain silo + steel windmill
          const bxp = -15.5;
          const bzp = -14.5;
          b.pushBox(16.0, 5.2, 18.0, bxp, blockY + 2.8, bzp, barnLodHex);
          b.pushGableRoof(16.4, 4.4, 18.4, bxp, blockY + 5.2, bzp, isRamshackleBarn ? COL_WOOD_WEATH : COL_BARN_RED);
          b.pushCylinder(2.5, 2.55, 13.8, 8, -4.4, blockY + 6.9, -17.5, COL_LIMESTONE);
          b.pushBox(1.8, 13.6, 1.8, -3.8, blockY + 6.8, -8.5, 0x8d959b);
        } else if (farmType === 1) {
          // Packing shed + water tank
          const shX = 16.5;
          const shZ = 14.5;
          b.pushBox(8.6, 3.4, 6.2, shX, blockY + 1.74, shZ, COL_WOOD_WEATH);
          b.pushGableRoof(9.0, 2.0, 6.6, shX, blockY + 3.44, shZ, COL_SLATE_ROOF);
          b.pushCylinder(1.45, 1.45, 2.4, 8, shX - 6.8, blockY + 4.12, shZ - 1.5, COL_WOOD_WEATH);
        } else if (farmType === 2) {
          // Junk-market red cider barn + cylindrical silo + steel windmill + orchard tree clusters
          const cbx = 16.0;
          const cbz = -16.5;
          b.pushBox(14.4, 5.2, 16.0, cbx, blockY + 2.8, cbz, barnLodHex);
          b.pushGableRoof(14.8, 4.1, 16.4, cbx, blockY + 5.2, cbz, isRamshackleBarn ? COL_WOOD_WEATH : COL_BARN_RED);
          b.pushCylinder(2.5, 2.55, 13.8, 8, 5.7, blockY + 6.9, -19.0, COL_LIMESTONE);
          b.pushBox(1.8, 13.6, 1.8, 5.4, blockY + 6.8, -10.5, 0x8d959b);
          for (const [ox, oz] of [
            [-16.0, -14.0],
            [-16.0, 12.0],
            [14.0, 12.0],
          ] as const) {
            b.pushBox(14.0, 3.2, 14.0, ox, blockY + 3.4, oz, COL_TREE_FOLIAGE);
          }
        } else if (!isMonoLoopBlock) {
          // Pasture horse stable
          const stx = -17.5;
          const stz = -17.5;
          b.pushBox(11.6, 3.5, 7.8, stx, blockY + 1.78, stz, COL_WOOD_WEATH);
          b.pushGableRoof(12.2, 2.4, 8.4, stx, blockY + 3.53, stz, COL_SLATE_ROOF);
        }
      } else if (kind === 'scrub_grass' || kind === 'rocky_dirt' || kind === 'rock_formation') {
        const isRoadless = Math.hypot(bx, bz) >= COUNTRY_WILDERNESS_BLOCKS;
        const groundHex =
          kind === 'scrub_grass'
            ? COL_SCRUB_GRASS
            : kind === 'rock_formation'
            ? COL_ROCK_SLATE
            : COL_ROCKY_DIRT;
        const edgeHex = isRoadless ? groundHex : COL_PLOWED;
        pushCountryHeightfield(b, cx, cz, groundHex, edgeHex, terrainSteps);

        const sampleY = (lx: number, lz: number) =>
          Math.max(
            getCountryTerrainHeightAt(seed, cx + lx, cz + lz),
            getMountainHeightAt(seed, cx + lx, cz + lz)
          );

        const isLodPropClear = (lx: number, lz: number, maxDr = 6.0): boolean => {
          const wx = cx + lx;
          const wz = cz + lz;
          if (wx >= -198.0 && wx <= -122.0 && wz >= -7080.0 && wz <= -6958.0) return false;
          if (
            wx >= SCIENCE_BASE_CLEAR_MIN_X &&
            wx <= SCIENCE_BASE_CLEAR_MAX_X &&
            wz >= SCIENCE_BASE_CLEAR_MIN_Z &&
            wz <= SCIENCE_BASE_CLEAR_MAX_Z
          ) {
            return false;
          }
          if (isPointNearScienceJeepTrail(wx, wz, 2.0)) {
            return false;
          }
          return getSignedMountainDistM(wx, wz) <= maxDr;
        };

        if (bx === SCIENCE_BASE_BX && bz === SCIENCE_BASE_BZ) {
          // Distant aerial/horizon LOD silhouette of Metropolis Proving Ground · Sector IX
          const py = getScienceBasePlateauY(seed);
          // Bunker Alpha, Bunker Beta, Bunker Gamma concrete masses
          b.pushBox(44.0, 5.2, 30.0, -34.0, py + 2.6, 3.0, 0x8e8c82);
          b.pushBox(36.0, 6.2, 30.0, 34.0, py + 3.1, -33.0, 0x7c8286);
          b.pushBox(28.0, 4.2, 20.0, 48.0, py + 2.1, 44.0, 0x8a887e);
          // Radar Pedestal Tower & 19m Dish silhouette
          b.pushCylinder(6.5, 8.0, 10.6, 8, -11.0, py + 5.3, -48.0, 0x8e8c82);
          b.pushCylinder(9.2, 4.5, 6.0, 10, -11.0, py + 18.0, -48.0, 0xa8b0b4);
          // Astronomical Observatory rotunda & silver dome
          b.pushCylinder(12.2, 12.2, 10.2, 12, -62.0, py + 5.1, -52.0, 0x94928a);
          b.pushCylinder(5.0, 12.2, 10.5, 12, -62.0, py + 15.2, -52.0, 0xc2c8cc);
          // Three towering red-and-ivory radio antenna masts (78m, 62m, 56m)
          for (const [mx, mz, mh, br] of [
            [72.0, -56.0, 78.0, 3.6],
            [24.0, -68.0, 62.0, 2.8],
            [76.0, -6.0, 56.0, 2.6],
          ] as const) {
            b.pushCylinder(br * 0.55, br, mh * 0.5, 4, mx, py + mh * 0.25, mz, 0x963c2d);
            b.pushCylinder(0.8, br * 0.55, mh * 0.5, 4, mx, py + mh * 0.75, mz, 0xc8c2b4);
            b.pushBox(16.0, 1.2, 1.2, mx, py + mh * 0.82, mz, 0xa8aeb2);
          }
          // Broken WW1 tank silhouettes in the South Proving Yard
          b.pushBox(4.4, 2.6, 7.8, -38.0, py + 1.3, 46.0, 0x5c6048);
          b.pushBox(4.4, 2.6, 7.8, 8.5, py + 1.3, 56.0, 0x746246);
          b.pushBox(4.4, 2.6, 7.8, 72.0, py + 1.3, 28.0, 0x746246);
        }

        if (kind === 'scrub_grass') {
          // Coarse windswept juniper & boulder silhouettes
          for (let i = 0; i < 3; i++) {
            const tx = ((hashCoords(seed, bx, bz, 610 + i * 7) % 44) - 22);
            const tz = ((hashCoords(seed, bx, bz, 640 + i * 11) % 44) - 22);
            if (!isLodPropClear(tx, tz, 4.0)) continue;
            const ty = sampleY(tx, tz);
            b.pushCylinder(1.2, 2.4, 4.2, 6, tx, ty + 2.1, tz, COL_SCRUB_JUNIPER);
          }
        } else if (kind === 'rocky_dirt') {
          // Scattered low boulder outcrop silhouettes
          for (let i = 0; i < 3; i++) {
            const rxp = ((hashCoords(seed, bx, bz, 670 + i * 13) % 46) - 23);
            const rzp = ((hashCoords(seed, bx, bz, 700 + i * 17) % 46) - 23);
            if (!isLodPropClear(rxp, rzp, 8.0)) continue;
            const ry = sampleY(rxp, rzp);
            b.pushCylinder(1.6, 2.8, 2.4, 6, rxp, ry + 1.0, rzp, COL_ROCK_SANDSTONE);
          }
        } else {
          // Hero rock formation silhouette matching high-detail variant (Spire / Mesa / Stone Arch)
          const formVariant = hashCoords(seed, bx, bz, 733) % 3;
          const formMatKind = hashCoords(seed, bx, bz, 757) % 3;
          const rockHex =
            formMatKind === 0
              ? COL_ROCK_GRANITE
              : formMatKind === 1
              ? COL_ROCK_SANDSTONE
              : COL_ROCK_SLATE;
          const fx = bx === -1 ? 15.0 : bx === -2 ? -15.0 : 0.0;
          if (isLodPropClear(fx, 0, 10.0)) {
            const fy = sampleY(fx, 0);
            if (formVariant === 0) {
              b.pushCylinder(1.8, 5.4, 15.5, 6, fx, fy + 7.2, 0, rockHex);
              b.pushCylinder(1.4, 3.2, 8.8, 6, fx + 5.0, fy + 4.0, 2.0, rockHex);
            } else if (formVariant === 1) {
              b.pushCylinder(7.6, 9.2, 5.0, 7, fx, fy + 2.1, 0, rockHex);
              b.pushCylinder(5.4, 6.4, 4.6, 7, fx, fy + 6.4, 0, rockHex);
            } else {
              b.pushCylinder(2.4, 3.6, 11.5, 6, fx - 6.2, fy + 5.2, 0, rockHex);
              b.pushCylinder(2.4, 3.6, 11.5, 6, fx + 6.2, fy + 5.2, 0, rockHex);
              b.pushBox(16.0, 3.2, 4.2, fx, fy + 10.6, 0, rockHex);
            }
          }
        }
      } else if (kind === 'river') {
        if (isRiverCanalBlock(bx, bz)) {
          // Downtown 2-block-wide stone canal: dark blue-teal water + stepped granite embankment & avenue
          const isWest = bx === RIVER_CANAL_WEST_BX;
          const bankSign = isWest ? -1 : 1;
          const wMinX = isWest ? -15.5 : -35.0;
          const wMaxX = isWest ? 35.0 : 15.5;
          b.pushGroundQuad(wMinX, wMaxX, -35, 35, RIVER_WATER_BASE_Y, COL_RIVER_WATER);
          b.pushBox(6.0, 0.3, GRID_STEP, bankSign * 32.0, -0.15, 0, COL_ASPHALT);
          b.pushBox(8.5, 2.4, GRID_STEP, bankSign * 24.75, -1.06, 0, COL_SIDEWALK);
          b.pushBox(5.5, 1.3, GRID_STEP, bankSign * 17.75, -1.8, 0, COL_LIMESTONE);

          if (isRiverWaterfrontMouthBlock(bx, bz)) {
            // Decorative ocean-jutting Art Deco pier, semicircular prow, monumental gateway tower & verdigris bronze statue
            const pierX = bankSign * 19.6;
            b.pushBox(9.2, 2.4, 18.5, pierX, -1.06, 44.25, COL_SIDEWALK);
            b.pushCylinder(4.6, 4.6, 2.4, 10, pierX, -1.06, 53.5, COL_SIDEWALK);
            b.pushBox(4.4, 3.0, 4.4, pierX, 1.64, 49.0, COL_STOREFRONT_CHARCOAL);
            b.pushCylinder(1.75, 2.05, 8.6, 8, pierX, 7.3, 49.0, COL_LIMESTONE);
            b.pushCylinder(1.5, 1.5, 2.0, 8, pierX, 12.6, 49.0, COL_BRASS);
            b.pushCylinder(0.85, 1.25, 5.2, 8, pierX, 16.9, 49.0, COL_COPPER);
          }
        } else {
          const rBlocks = Math.hypot(bx, bz);
          const bankHex =
            rBlocks <= 40.5
              ? COL_LAWN
              : rBlocks < COUNTRY_WILDERNESS_BLOCKS
                ? COL_MEADOW
                : COL_SCRUB_GRASS;
          pushCountryHeightfield(b, cx, cz, bankHex, bankHex, Math.max(4, terrainSteps));
          // Overlay river water quads across wet cells of this block (7m smooth cells tucked cleanly inside banks)
          const wSteps = 10;
          const step = GRID_STEP / wSteps;
          for (let iz = 0; iz < wSteps; iz++) {
            for (let ix = 0; ix < wSteps; ix++) {
              const x0 = -35 + ix * step;
              const x1 = x0 + step;
              const z0 = -35 + iz * step;
              const z1 = z0 + step;
              const midWx = cx + (x0 + x1) * 0.5;
              const midWz = cz + (z0 + z1) * 0.5;
              const s = evalRiverFieldAt(midWx, midWz);
              if (s.inInfluence && s.distFromCenter <= s.halfWidth + 0.8) {
                const wy = evalRiverWaterSurfaceYAt(midWx, midWz);
                b.pushGroundQuad(
                  x0,
                  x1,
                  z0,
                  z1,
                  wy,
                  s.rapids > 0.62 ? COL_RIVER_FOAM : COL_RIVER_WATER
                );
              }
            }
          }
        }
      }

      // Emit crisp LOD silhouettes for any fancy river bridge owned by this block
      const ownedBridges = getOwnedRiverBridgesForBlock(bx, bz);
      if (ownedBridges.length > 0) {
        for (let bi = 0; bi < ownedBridges.length; bi++) {
          const br = ownedBridges[bi];
          const spanLen = br.spanMax - br.spanMin;
          const midAlong = (br.spanMin + br.spanMax) * 0.5;
          const deckW = br.totalHalfW * 2.0;
          const deckY =
            Math.hypot(br.axis === 'EW' ? midAlong : br.centerPerp, br.axis === 'EW' ? br.centerPerp : midAlong) /
              GRID_STEP <=
            40.5
              ? br.archRise * 0.65
              : getCountryTerrainHeightAt(
                  seed,
                  br.axis === 'EW' ? br.spanMin : br.centerPerp,
                  br.axis === 'EW' ? br.centerPerp : br.spanMin
                ) +
                br.archRise * 0.65;
          const guardLen = Math.max(12.0, br.guardMax - br.guardMin);
          const guardMid = (br.guardMin + br.guardMax) * 0.5;
          const ribOff = br.totalHalfW + 0.24;
          const isRusticLod =
            br.style === 'country_wood' || br.style === 'country_wood_covered';
          const deckCol = isRusticLod ? COL_WOOD_WEATH : COL_LIMESTONE;
          if (br.axis === 'EW') {
            const lx = midAlong - cx;
            const lz = br.centerPerp - cz;
            b.pushBox(spanLen, 1.4, deckW, lx, deckY - 0.5, lz, deckCol);
            if (br.style === 'art_deco_canal') {
              const variant = Math.abs(br.streetIdx) % 4;
              const towerOff = br.totalHalfW + 0.90;
              for (const side of [-1, 1] as const) {
                const isOceanSide = br.streetIdx === 1 && side === 1;
                const tH = isOceanSide ? 7.8 : variant === 2 ? 7.4 : 6.6;
                const hasStatue = isOceanSide || variant === 1 || variant === 3;
                for (const tWorldX of [br.guardMin + 0.15, br.guardMax - 0.15]) {
                  const tLx = tWorldX - cx;
                  const tLz = lz + side * towerOff;
                  b.pushBox(1.75, tH, 1.75, tLx, deckY + tH * 0.5, tLz, COL_LIMESTONE);
                  if (hasStatue) {
                    b.pushBox(0.95, isOceanSide ? 2.8 : 2.2, 0.95, tLx, deckY + tH + (isOceanSide ? 1.4 : 1.1), tLz, COL_COPPER);
                  } else {
                    b.pushBox(0.75, 1.8, 0.75, tLx, deckY + tH + 0.9, tLz, COL_BRASS);
                  }
                }
              }
            } else if (br.style === 'tied_arch' || br.style === 'country_truss') {
              const gLx = guardMid - cx;
              b.pushBox(guardLen, 6.2, 0.9, gLx, deckY + 3.4, lz - ribOff, COL_STEEL);
              b.pushBox(guardLen, 6.2, 0.9, gLx, deckY + 3.4, lz + ribOff, COL_STEEL);
            } else if (br.style === 'country_wood_covered') {
              const gLx = guardMid - cx;
              b.pushBox(guardLen, 4.85, 0.55, gLx, deckY + 2.55, lz - ribOff, COL_BARN_RED);
              b.pushBox(guardLen, 4.85, 0.55, gLx, deckY + 2.55, lz + ribOff, COL_BARN_RED);
              b.pushBox(guardLen + 0.8, 1.95, deckW + 1.8, gLx, deckY + 5.95, lz, COL_SLATE_ROOF);
            }
          } else {
            const lx = br.centerPerp - cx;
            const lz = midAlong - cz;
            b.pushBox(deckW, 1.4, spanLen, lx, deckY - 0.5, lz, deckCol);
            if (br.style === 'tied_arch' || br.style === 'country_truss') {
              const gLz = guardMid - cz;
              b.pushBox(0.9, 6.2, guardLen, lx - ribOff, deckY + 3.4, gLz, COL_STEEL);
              b.pushBox(0.9, 6.2, guardLen, lx + ribOff, deckY + 3.4, gLz, COL_STEEL);
            } else if (br.style === 'country_wood_covered') {
              const gLz = guardMid - cz;
              b.pushBox(0.55, 4.85, guardLen, lx - ribOff, deckY + 2.55, gLz, COL_BARN_RED);
              b.pushBox(0.55, 4.85, guardLen, lx + ribOff, deckY + 2.55, gLz, COL_BARN_RED);
              b.pushBox(deckW + 1.8, 1.95, guardLen + 0.8, lx, deckY + 5.95, gLz, COL_SLATE_ROOF);
            }
          }
        }
      }

      void RIVER_CANAL_CENTER_X;
      void RIVER_CANAL_WATER_HALF_W;

      if (hasMono) {
        pushMonorailViaductLod(b);
      }
    }

    return kind;
  }

  function buildLodBlock(bx: number, bz: number): BlockLodRecord | null {
    const b = createLodMeshBuilder();
    const kind = emitBlockIntoBuilder(b, bx, bz, false);
    if (!kind) return null;

    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;
    const built = b.finalize(cx, cz);
    if (!built) return null;

    const mesh = new THREE.Mesh(built.geometry, lodMat);
    mesh.position.set(cx, 0, cz);
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    return {
      key: `${bx},${bz}`,
      bx,
      bz,
      kind,
      mesh,
      boundingBox: built.boundingBox,
    };
  }

  function buildLodSuperChunk(
    chunkX: number,
    chunkZ: number,
    chunkSize: number
  ): LodSuperChunkRecord | null {
    const baseBx = chunkX * chunkSize;
    const baseBz = chunkZ * chunkSize;
    const originX = baseBx * GRID_STEP;
    const originZ = baseBz * GRID_STEP;
    const b = createLodMeshBuilder();

    for (let lz = 0; lz < chunkSize; lz++) {
      const bz = baseBz + lz;
      const oz = lz * GRID_STEP;
      for (let lx = 0; lx < chunkSize; lx++) {
        const bx = baseBx + lx;
        b.setOffset(lx * GRID_STEP, oz);
        b.setRotSteps(0);
        emitBlockIntoBuilder(b, bx, bz, true, 2);
      }
    }

    const built = b.finalize(originX, originZ);
    if (!built) return null;

    const mesh = new THREE.Mesh(built.geometry, lodMat);
    mesh.position.set(originX, 0, originZ);
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    return {
      key: `${chunkX},${chunkZ}`,
      chunkX,
      chunkZ,
      mesh,
      boundingBox: built.boundingBox,
    };
  }

  return {
    buildLodBlock,
    buildLodSuperChunk,
    dispose: () => {
      lodMat.dispose();
    },
  };
}
