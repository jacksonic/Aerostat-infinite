import * as THREE from 'three';
import {
  CollisionBox,
  HarborWalkableZone,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  OccluderTemplate,
  StaticShadowCaster,
  buildOccluderTemplate,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  applyBoxWorldUVs,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { WATER_LEVEL_Y } from './titanic';

export const HARBOR_PIER_START_Z = 35.0; // Local Z matching world SEAWALL_Z (105.0)
export const HARBOR_PIER_DECK_Y = 0.24;
export const SPRUCE_GOOSE_PIER_BX = 2;
export const SPRUCE_GOOSE_FINGER_MIN_X = 4.3;
export const SPRUCE_GOOSE_FINGER_MAX_X = 7.8;
export const SPRUCE_GOOSE_FINGER_START_Z = 157.0; // Local Z (world Z = 227.0)
export const SPRUCE_GOOSE_FINGER_END_Z = 175.5; // Local Z (world Z = 245.5)
export const SPRUCE_GOOSE_GATE_MIN_Z = 170.3; // Local Z (world Z = 240.3)
export const SPRUCE_GOOSE_GATE_MAX_Z = 174.1; // Local Z (world Z = 244.1)

export interface HarborPierLayout {
  pierCenterX: number;
  pierWidth: number;
  pierMinX: number;
  pierMaxX: number;
  pierStartZ: number;
  pierEndZ: number;
  pierLength: number;
  rowboatCount: 0 | 1 | 2;
  hasCargoShip: boolean;
  shipSide: -1 | 1;
  shipSizeT: number;
  shipLen: number;
  shipBeam: number;
  bowDir: -1 | 1;
}

export function getHarborPierLayout(seed: number, bx: number): HarborPierLayout {
  const h = hashCoords(seed, bx, 1, 881);
  const h2 = hashCoords(seed, bx, 1, 1453);

  // Showcase variety right beside Pier 54 (bx = -3, -1, +1, +2, +3); keep bx = -2 open for monorail loop & bx = 2 for Spruce Goose
  let hasCargoShip: boolean;
  if (bx === 1 || bx === -3 || bx === 3) {
    hasCargoShip = true;
  } else if (bx === -1 || bx === -2 || bx === SPRUCE_GOOSE_PIER_BX) {
    hasCargoShip = false;
  } else {
    hasCargoShip = h % 3 === 0;
  }

  let rowboatCount: 0 | 1 | 2;
  if (bx === -1) rowboatCount = 2;
  else if (bx === 1) rowboatCount = 1;
  else if (bx === SPRUCE_GOOSE_PIER_BX) rowboatCount = 0;
  else if (bx === -2) rowboatCount = 2;
  else rowboatCount = (((h >>> 3) % 3) as 0 | 1 | 2);

  // Keep cargo ships comfortably away from Titanic (west of bx=0), Pier 54 (east of bx=0), and ocean loop (west of bx=-3 pier)
  const shipSide: -1 | 1 =
    bx === -1 || bx === -3 ? -1 : bx === 1 ? 1 : ((h >>> 6) & 1) === 0 ? 1 : -1;

  // Ship size varies continuously from compact coastal freighter (56m x 13.4m) to heavy ocean freighter (94m x 17.6m)
  let shipSizeT: number;
  if (bx === 1) shipSizeT = 0.48; // Medium Atlantic freighter right beside Pier 54
  else if (bx === -3) shipSizeT = 0.92; // Large heavy ocean freighter safely west of loop
  else if (bx === 3) shipSizeT = 0.08; // Compact coastal tramp steamer
  else shipSizeT = ((h2 % 1000) / 1000);

  const shipLen = THREE.MathUtils.lerp(56.0, 94.0, shipSizeT);
  const shipBeam = THREE.MathUtils.lerp(13.4, 17.6, shipSizeT);
  const bowDir: -1 | 1 = ((h2 >>> 5) & 1) === 0 ? 1 : -1;

  const pierWidth =
    bx === SPRUCE_GOOSE_PIER_BX
      ? 15.6
      : hasCargoShip
        ? THREE.MathUtils.lerp(11.6, 13.0, shipSizeT)
        : bx === -2
          ? 10.6
          : 10.6 + ((h >>> 8) % 5) * 0.65;

  // Bias pier opposite the docked cargo ship so the combined pier+ship footprint stays well inside [-35, +35]
  let pierCenterX: number;
  if (bx === SPRUCE_GOOSE_PIER_BX) {
    pierCenterX = 0.0;
  } else if (hasCargoShip) {
    pierCenterX = -shipSide * 9.5;
  } else if (bx === -2) {
    // Low wooden rowboat pier extending neatly under NE arc into center of the 60m ocean loop
    pierCenterX = -12.0;
  } else {
    const offsets = [-10.0, -4.5, 4.5, 9.5];
    pierCenterX = offsets[(h >>> 10) % offsets.length];
    if (bx === -1) pierCenterX = -9.0;
  }

  // Varying pier length: 38m..94m for regular piers; scales with ship length (76m..125m) for cargo-ship piers
  let pierLength: number;
  if (bx === SPRUCE_GOOSE_PIER_BX) {
    pierLength = 122.0; // Extends cleanly past adjacent cargo piers so 97.5m Spruce Goose wingspan has wide harbor clearance
  } else if (hasCargoShip) {
    pierLength = Math.round(shipLen + 20.0 + ((h2 >>> 8) % 12));
  } else {
    if (bx === -1) pierLength = 64.0;
    else if (bx === -2) pierLength = 44.0;
    else pierLength = 38.0 + ((h >>> 12) % 57);
  }

  return {
    pierCenterX,
    pierWidth,
    pierMinX: pierCenterX - pierWidth * 0.5,
    pierMaxX: pierCenterX + pierWidth * 0.5,
    pierStartZ: HARBOR_PIER_START_Z,
    pierEndZ: HARBOR_PIER_START_Z + pierLength,
    pierLength,
    rowboatCount,
    hasCargoShip,
    shipSide,
    shipSizeT,
    shipLen,
    shipBeam,
    bowDir,
  };
}

/**
 * Watertight lofted cargo hull band with strictly outward CCW winding.
 * sStations must increase monotonically from aft (-Z) to bow (+Z).
 */
function buildLoftedCargoHullBand(
  sStations: number[],
  yLevelsFn: (s: number) => number[],
  halfBeamFn: (s: number, y: number) => number,
  uvScaleS = 9.5,
  uvScaleY = 4.2
): THREE.BufferGeometry {
  const cols = sStations.length;
  const rows = yLevelsFn(sStations[0]).length;
  const ringPts = rows * 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sOrigin = sStations[0];

  for (let i = 0; i < cols; i++) {
    const s = sStations[i];
    const u = (s - sOrigin) / uvScaleS;
    const ys = yLevelsFn(s);

    // Starboard (+X) bottom -> top
    for (let j = 0; j < rows; j++) {
      const y = ys[j];
      positions.push(halfBeamFn(s, y), y, s);
      uvs.push(u, y / uvScaleY);
    }
    // Port (-X) top -> bottom
    for (let j = rows - 1; j >= 0; j--) {
      const y = ys[j];
      positions.push(-halfBeamFn(s, y), y, s);
      uvs.push(u, y / uvScaleY);
    }
  }

  for (let i = 0; i < cols - 1; i++) {
    const baseA = i * ringPts;
    const baseB = (i + 1) * ringPts;
    for (let k = 0; k < ringPts; k++) {
      const kNext = (k + 1) % ringPts;
      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      indices.push(a, b, c, a, c, d);
    }
  }

  // Aft end cap (i = 0, normal -Z) & Bow end cap (i = cols - 1, normal +Z)
  for (let j = 0; j < rows - 1; j++) {
    const sb0 = j;
    const sb1 = j + 1;
    const pt1 = ringPts - 1 - (j + 1);
    const pt0 = ringPts - 1 - j;
    indices.push(sb0, pt0, pt1, sb0, pt1, sb1);
  }
  const endBase = (cols - 1) * ringPts;
  for (let j = 0; j < rows - 1; j++) {
    const sb0 = endBase + j;
    const sb1 = endBase + j + 1;
    const pt1 = endBase + ringPts - 1 - (j + 1);
    const pt0 = endBase + ringPts - 1 - j;
    indices.push(sb0, sb1, pt1, sb0, pt1, pt0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface SweptQuadStation {
  xRight: number;
  xLeft: number;
  yBot: number;
  yTop: number;
  s: number;
}

/**
 * Watertight swept rectangular strip following a smooth curved path along +s.
 * Emits dedicated per-face world-scale UVs so curved decks (top), curved steel
 * bulwarks (vertical sides), mahogany rails, and lifeboats all map cleanly with zero stretching.
 */
function buildSweptQuadStrip(
  stations: SweptQuadStation[],
  uvScaleS = 8.0,
  uvScaleCross = 4.0
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const sOrigin = stations[0].s;

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    ua: [number, number],
    ub: [number, number],
    uc: [number, number],
    ud: [number, number]
  ) => {
    const base = pos.length / 3;
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1], ud[0], ud[1]);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    const xr0 = Math.max(s0.xRight, s0.xLeft + 0.02);
    const xl0 = Math.min(s0.xLeft, xr0 - 0.02);
    const xr1 = Math.max(s1.xRight, s1.xLeft + 0.02);
    const xl1 = Math.min(s1.xLeft, xr1 - 0.02);

    const a0: [number, number, number] = [xr0, s0.yBot, s0.s];
    const a1: [number, number, number] = [xr0, s0.yTop, s0.s];
    const a2: [number, number, number] = [xl0, s0.yTop, s0.s];
    const a3: [number, number, number] = [xl0, s0.yBot, s0.s];

    const b0: [number, number, number] = [xr1, s1.yBot, s1.s];
    const b1: [number, number, number] = [xr1, s1.yTop, s1.s];
    const b2: [number, number, number] = [xl1, s1.yTop, s1.s];
    const b3: [number, number, number] = [xl1, s1.yBot, s1.s];

    const uS0 = (s0.s - sOrigin) / uvScaleS;
    const uS1 = (s1.s - sOrigin) / uvScaleS;
    const vBot0 = s0.yBot / uvScaleCross;
    const vTop0 = s0.yTop / uvScaleCross;
    const vBot1 = s1.yBot / uvScaleCross;
    const vTop1 = s1.yTop / uvScaleCross;

    // Starboard (+X) vertical face: a0 -> a1 -> b1 -> b0
    pushQuad(a0, a1, b1, b0, [uS0, vBot0], [uS0, vTop0], [uS1, vTop1], [uS1, vBot1]);
    // Top (+Y) face: a1 -> a2 -> b2 -> b1
    pushQuad(
      a1,
      a2,
      b2,
      b1,
      [xr0 / uvScaleCross, uS0],
      [xl0 / uvScaleCross, uS0],
      [xl1 / uvScaleCross, uS1],
      [xr1 / uvScaleCross, uS1]
    );
    // Port (-X) vertical face: a2 -> a3 -> b3 -> b2
    pushQuad(a2, a3, b3, b2, [uS0, vTop0], [uS0, vBot0], [uS1, vBot1], [uS1, vTop1]);
    // Bottom (-Y) face: a3 -> a0 -> b0 -> b3
    pushQuad(
      a3,
      a0,
      b0,
      b3,
      [xl0 / uvScaleCross, uS0],
      [xr0 / uvScaleCross, uS0],
      [xr1 / uvScaleCross, uS1],
      [xl1 / uvScaleCross, uS1]
    );
  }

  // Aft cap (-Z) and Bow cap (+Z)
  const first = stations[0];
  const fxr = Math.max(first.xRight, first.xLeft + 0.02);
  const fxl = Math.min(first.xLeft, fxr - 0.02);
  pushQuad(
    [fxr, first.yBot, first.s],
    [fxl, first.yBot, first.s],
    [fxl, first.yTop, first.s],
    [fxr, first.yTop, first.s],
    [fxr / uvScaleCross, first.yBot / uvScaleCross],
    [fxl / uvScaleCross, first.yBot / uvScaleCross],
    [fxl / uvScaleCross, first.yTop / uvScaleCross],
    [fxr / uvScaleCross, first.yTop / uvScaleCross]
  );

  const last = stations[stations.length - 1];
  const lxr = Math.max(last.xRight, last.xLeft + 0.02);
  const lxl = Math.min(last.xLeft, lxr - 0.02);
  pushQuad(
    [lxr, last.yBot, last.s],
    [lxr, last.yTop, last.s],
    [lxl, last.yTop, last.s],
    [lxl, last.yBot, last.s],
    [lxr / uvScaleCross, last.yBot / uvScaleCross],
    [lxr / uvScaleCross, last.yTop / uvScaleCross],
    [lxl / uvScaleCross, last.yTop / uvScaleCross],
    [lxl / uvScaleCross, last.yBot / uvScaleCross]
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Simple watertight 6-vertex-per-ring curved hull OccluderTemplate (strictly paired half-edges).
 */
function createCargoHullOccluder(
  sStations: number[],
  yBot: number,
  yTopFn: (s: number) => number,
  halfBeamFn: (s: number, y: number) => number
): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  const ringVerts = 6;

  for (let i = 0; i < sStations.length; i++) {
    const s = sStations[i];
    const yTop = yTopFn(s);
    const yMid = (yBot + yTop) * 0.5;
    const xb = Math.max(0.18, halfBeamFn(s, yBot) * 0.96);
    const xm = Math.max(0.2, halfBeamFn(s, yMid));
    const xt = Math.max(0.2, halfBeamFn(s, yTop));
    pos.push(
      xb, yBot, s,
      xm, yMid, s,
      xt, yTop, s,
      -xt, yTop, s,
      -xm, yMid, s,
      -xb, yBot, s
    );
  }

  const aftCenterIdx = pos.length / 3;
  pos.push(0, (yBot + yTopFn(sStations[0])) * 0.5, sStations[0]);
  const bowCenterIdx = pos.length / 3;
  pos.push(0, (yBot + yTopFn(sStations[sStations.length - 1])) * 0.5, sStations[sStations.length - 1]);

  for (let r = 0; r < sStations.length - 1; r++) {
    const baseA = r * ringVerts;
    const baseB = (r + 1) * ringVerts;
    for (let k = 0; k < ringVerts; k++) {
      const kNext = (k + 1) % ringVerts;
      const a = baseA + k;
      const b = baseA + kNext;
      const c = baseB + kNext;
      const d = baseB + k;
      idx.push(a, b, c, a, c, d);
    }
  }

  const endBase = (sStations.length - 1) * ringVerts;
  for (let k = 0; k < ringVerts; k++) {
    const kNext = (k + 1) % ringVerts;
    idx.push(aftCenterIdx, kNext, k);
    idx.push(bowCenterIdx, endBase + k, endBase + kNext);
  }

  return buildOccluderTemplate(pos, idx);
}

export interface HarborPiersGenerator {
  buildHarborPierAndVessels: (params: {
    bx: number;
    cx: number;
    cz: number;
    layout: HarborPierLayout;
    rng: () => number;
    extGroup: THREE.Group;
    extTmpGeos: THREE.BufferGeometry[];
    cargoExtGroup?: THREE.Group;
    cargoTmpGeos?: THREE.BufferGeometry[];
    colliders: CollisionBox[];
    skyObstacles: CollisionBox[];
    lightAnchors: LightAnchor[];
    staticCasters: StaticShadowCaster[];
    cargoStaticCasters?: StaticShadowCaster[];
  }) => HarborWalkableZone;
}

export function createHarborPiersGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
): HarborPiersGenerator {
  const {
    seed,
    mats,
    redSigMat,
    greenSigMat,
    lampPoleOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
  } = ctx;
  const { buildStreetlamp, lampGlobeGeo } = streetProps;

  const shipMastOccluder = createClosedPrismOccluderTemplate(0.24, 0.34, 15.0, 6);
  const shipFunnelOccluder = createClosedPrismOccluderTemplate(1.45, 1.55, 8.0, 8);

  function buildHarborPierAndVessels(params: {
    bx: number;
    cx: number;
    cz: number;
    layout: HarborPierLayout;
    rng: () => number;
    extGroup: THREE.Group;
    extTmpGeos: THREE.BufferGeometry[];
    cargoExtGroup?: THREE.Group;
    cargoTmpGeos?: THREE.BufferGeometry[];
    colliders: CollisionBox[];
    skyObstacles: CollisionBox[];
    lightAnchors: LightAnchor[];
    staticCasters: StaticShadowCaster[];
    cargoStaticCasters?: StaticShadowCaster[];
  }): HarborWalkableZone {
    const {
      bx,
      cx,
      cz,
      layout,
      rng,
      extGroup,
      extTmpGeos,
      cargoExtGroup,
      cargoTmpGeos,
      colliders,
      skyObstacles,
      lightAnchors,
      staticCasters,
      cargoStaticCasters,
    } = params;

    let activeGroup = extGroup;
    let activeTmpGeos = extTmpGeos;
    let activeStaticCasters = staticCasters;

    const {
      pierCenterX,
      pierWidth,
      pierMinX,
      pierMaxX,
      pierStartZ,
      pierEndZ,
      pierLength,
      rowboatCount,
      hasCargoShip,
      shipSide,
      shipSizeT,
      shipLen,
      shipBeam,
      bowDir,
    } = layout;

    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];
    let zoneMinX = pierMinX - 2.0;
    let zoneMaxX = pierMaxX + 2.0;
    let zoneMinZ = pierStartZ - 1.0;
    let zoneMaxZ = pierEndZ + 2.0;

    const addBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      uvRef = 0,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo =
        uvRef > 0
          ? applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvRef)
          : new THREE.BoxGeometry(w, h, d);
      activeTmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
        m.rotation.set(rotX, rotY, rotZ);
      }
      activeGroup.add(m);
    };

    const addCyl = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
      activeTmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
        m.rotation.set(rotX, rotY, rotZ);
      }
      activeGroup.add(m);
    };

    const pushCol = (
      x0: number,
      x1: number,
      z0: number,
      z1: number,
      minY: number,
      maxY: number
    ) => {
      const a0 = Math.min(x0, x1);
      const a1 = Math.max(x0, x1);
      const b0 = Math.min(z0, z1);
      const b1 = Math.max(z0, z1);
      if (a1 - a0 < 0.02 || b1 - b0 < 0.02) return;
      colliders.push({
        minX: cx + a0,
        maxX: cx + a1,
        minZ: cz + b0,
        maxZ: cz + b1,
        minY,
        maxY,
      });
    };

    // Build stepped exterior companionway staircase (or smooth single-slab boarding ramp when stepCount <= 1)
    const buildWalkableStair = (
      flight: HotelStairFlight,
      stepCount: number,
      stepMat: THREE.Material,
      railMat: THREE.Material,
      addLeftRail = true,
      addRightRail = true,
      castStaticShadow = true
    ) => {
      stairs.push(flight);
      const isZ = flight.axis === 'z';
      const w = flight.maxX - flight.minX;
      const d = flight.maxZ - flight.minZ;
      const run = isZ ? d : w;
      const rise = flight.yHigh - flight.yLow;
      const slopeLen = Math.hypot(run, rise);
      const pitch = Math.atan2(rise, run);
      const midX = (flight.minX + flight.maxX) * 0.5;
      const midZ = (flight.minZ + flight.maxZ) * 0.5;
      const midY = (flight.yLow + flight.yHigh) * 0.5;

      if (stepCount <= 1) {
        // Single low-poly sloped plank ramp slab instead of 16 step boxes
        if (isZ) {
          const rotX = flight.dir === 1 ? -pitch : pitch;
          addBox(w - 0.14, 0.18, slopeLen, midX, midY - 0.09, midZ, stepMat, 6, rotX, 0, 0);
        } else {
          const rotZ = flight.dir === 1 ? pitch : -pitch;
          addBox(slopeLen, 0.18, d - 0.14, midX, midY - 0.09, midZ, stepMat, 6, 0, 0, rotZ);
        }
      } else {
        const stepRun = run / stepCount;
        const stepThick = Math.max(0.11, (rise / stepCount) * 0.96);
        for (let i = 0; i < stepCount; i++) {
          const t = (i + 0.5) / stepCount;
          const u = flight.dir === 1 ? t : 1 - t;
          const topY = THREE.MathUtils.lerp(flight.yLow, flight.yHigh, t);
          if (isZ) {
            const sz = THREE.MathUtils.lerp(flight.minZ, flight.maxZ, u);
            addBox(w - 0.14, stepThick, stepRun, midX, topY - stepThick * 0.5, sz, stepMat, 4);
          } else {
            const sx = THREE.MathUtils.lerp(flight.minX, flight.maxX, u);
            addBox(stepRun, stepThick, d - 0.14, sx, topY - stepThick * 0.5, midZ, stepMat, 4);
          }
        }
      }

      // Simple sloped shadow volume slab tucked slightly beneath the step nosings (no self-shadow acne)
      if (castStaticShadow) {
        if (isZ) {
          const rotX = flight.dir === 1 ? -pitch : pitch;
          pushStaticBoxCaster(activeStaticCasters, cx, cz, 0, midX, midY - 0.16, midZ, w - 0.08, 0.22, slopeLen, rotX, 0, 0);
        } else {
          const rotZ = flight.dir === 1 ? pitch : -pitch;
          pushStaticBoxCaster(activeStaticCasters, cx, cz, 0, midX, midY - 0.16, midZ, slopeLen, 0.22, d - 0.08, 0, 0, rotZ);
        }
      }

      // Lightweight sloped stringer, top handrail & end stanchions
      const sides: Array<{ enabled: boolean; sign: -1 | 1 }> = [
        { enabled: addLeftRail, sign: -1 },
        { enabled: addRightRail, sign: 1 },
      ];
      for (const sd of sides) {
        if (!sd.enabled) continue;
        if (isZ) {
          const rx = midX + sd.sign * (w * 0.5 - 0.045);
          const rotX = flight.dir === 1 ? -pitch : pitch;
          addBox(0.08, 0.22, slopeLen, rx, midY - 0.05, midZ, railMat, 0, rotX, 0, 0);
          addBox(0.06, 0.06, slopeLen, rx, midY + 0.96, midZ, railMat, 0, rotX, 0, 0);
          for (const endT of [0.06, 0.94]) {
            const u = flight.dir === 1 ? endT : 1 - endT;
            const py = THREE.MathUtils.lerp(flight.yLow, flight.yHigh, endT);
            const pz = THREE.MathUtils.lerp(flight.minZ, flight.maxZ, u);
            addBox(0.06, 0.98, 0.06, rx, py + 0.48, pz, railMat);
          }
          pushCol(rx - 0.075, rx + 0.075, flight.minZ, flight.maxZ, flight.yLow - 0.2, flight.yHigh + 1.15);
        } else {
          const rz = midZ + sd.sign * (d * 0.5 - 0.045);
          const rotZ = flight.dir === 1 ? pitch : -pitch;
          addBox(slopeLen, 0.22, 0.08, midX, midY - 0.05, rz, railMat, 0, 0, 0, rotZ);
          addBox(slopeLen, 0.06, 0.06, midX, midY + 0.96, rz, railMat, 0, 0, 0, rotZ);
          for (const endT of [0.06, 0.94]) {
            const u = flight.dir === 1 ? endT : 1 - endT;
            const py = THREE.MathUtils.lerp(flight.yLow, flight.yHigh, endT);
            const px = THREE.MathUtils.lerp(flight.minX, flight.maxX, u);
            addBox(0.06, 0.98, 0.06, px, py + 0.48, rz, railMat);
          }
          pushCol(flight.minX, flight.maxX, rz - 0.075, rz + 0.075, flight.yLow - 0.2, flight.yHigh + 1.15);
        }
      }
    };

    // =========================================================================
    // 1. WALKABLE TIMBER HARBOR PIER (box piling legs, bollards & maritime lamps)
    // =========================================================================
    // Smooth entry ramp from quay promenade (y=0.14 at z=34.9) to pier deck (y=0.24 at z=37.4)
    addBox(pierWidth, 0.22, 2.5, pierCenterX, 0.08, pierStartZ + 1.25, mats.weatheredWood, 8, -0.04, 0, 0);
    stairs.push({
      minX: pierMinX + 0.2,
      maxX: pierMaxX - 0.2,
      minZ: pierStartZ - 0.1,
      maxZ: pierStartZ + 2.5,
      axis: 'z',
      dir: 1,
      yLow: 0.14,
      yHigh: HARBOR_PIER_DECK_Y,
    });

    // Main heavy planked pier deck slab (top flush at HARBOR_PIER_DECK_Y = 0.24)
    const mainDeckLen = pierLength - 2.4;
    const mainDeckMidZ = pierStartZ + 2.4 + mainDeckLen * 0.5;
    addBox(
      pierWidth,
      0.34,
      mainDeckLen,
      pierCenterX,
      HARBOR_PIER_DECK_Y - 0.17,
      mainDeckMidZ,
      mats.weatheredWood,
      10
    );
    // Simple static shadow volume for pier deck casting shade onto ocean & docked rowboats
    pushStaticBoxCaster(
      staticCasters,
      cx,
      cz,
      0,
      pierCenterX,
      HARBOR_PIER_DECK_Y - 0.22,
      mainDeckMidZ,
      pierWidth - 0.12,
      0.28,
      mainDeckLen - 0.12
    );
    floors.push({
      minX: pierMinX + 0.2,
      maxX: pierMaxX - 0.2,
      minZ: pierStartZ + 2.4,
      maxZ: pierEndZ - 0.2,
      y: HARBOR_PIER_DECK_Y,
    });

    // Heavy timber edge stringer curbs (mahoganyWood, sitting cleanly on deck y = 0.24..0.50)
    const curbH = 0.26;
    const curbY = HARBOR_PIER_DECK_Y + curbH * 0.5;
    addBox(0.32, curbH, pierLength - 0.4, pierMinX + 0.16, curbY, pierStartZ + pierLength * 0.5, mats.mahoganyWood, 6);
    addBox(0.32, curbH, pierLength - 0.4, pierMaxX - 0.16, curbY, pierStartZ + pierLength * 0.5, mats.mahoganyWood, 6);
    addBox(pierWidth - 0.66, curbH, 0.32, pierCenterX, curbY, pierEndZ - 0.16, mats.mahoganyWood, 6);

    // Simplified square heavy-timber piling bents (boxes instead of cylinders: 3 box legs + 1 cross-beam per bent!)
    for (let pz = pierStartZ + 3.5; pz <= pierEndZ - 0.8; pz += 9.0) {
      addBox(pierWidth - 0.3, 0.28, 0.28, pierCenterX, -0.24, pz, mats.mahoganyWood, 6);
      // Center structural box leg descending into water
      addBox(0.42, 4.9, 0.42, pierCenterX, -2.75, pz, mats.mahoganyWood);
      // Outer square timber piling/fender legs rising slightly proud of deck edge
      for (const fx of [pierMinX - 0.14, pierMaxX + 0.14]) {
        addBox(0.38, 5.5, 0.38, fx, -2.05, pz, mats.mahoganyWood);
      }
    }

    // Pierhead safety rail at seaward tip + side safety posts/rails (solid colliders prevent walking into water!)
    const addPierEdgeRail = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      gapRanges: Array<[number, number]> = []
    ) => {
      const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
      const start = alongX ? Math.min(x0, x1) : Math.min(z0, z1);
      const end = alongX ? Math.max(x0, x1) : Math.max(z0, z1);
      const fixed = alongX ? z0 : x0;
      const sortedGaps = [...gapRanges].sort((a, b) => a[0] - b[0]);
      const segs: Array<[number, number]> = [];
      let cur = start;
      for (const [g0, g1] of sortedGaps) {
        if (g1 <= cur || g0 >= end) continue;
        if (g0 > cur + 0.4) segs.push([cur, g0]);
        cur = Math.max(cur, g1);
      }
      if (end > cur + 0.4) segs.push([cur, end]);

      for (const [s0, s1] of segs) {
        const len = s1 - s0;
        const mid = (s0 + s1) * 0.5;
        const posts = Math.max(2, Math.round(len / 6.5) + 1);
        for (let p = 0; p < posts; p++) {
          const coord = s0 + (p / (posts - 1)) * len;
          const px = alongX ? coord : fixed;
          const pz = alongX ? fixed : coord;
          addBox(0.14, 0.86, 0.14, px, HARBOR_PIER_DECK_Y + 0.66, pz, mats.mahoganyWood);
        }
        if (alongX) {
          addBox(len, 0.08, 0.1, mid, HARBOR_PIER_DECK_Y + 1.06, fixed, mats.rustedIron);
          addBox(len, 0.06, 0.08, mid, HARBOR_PIER_DECK_Y + 0.68, fixed, mats.rustedIron);
          pushCol(s0 - 0.1, s1 + 0.1, fixed - 0.2, fixed + 0.2, HARBOR_PIER_DECK_Y - 0.2, HARBOR_PIER_DECK_Y + 1.8);
        } else {
          addBox(0.1, 0.08, len, fixed, HARBOR_PIER_DECK_Y + 1.06, mid, mats.rustedIron);
          addBox(0.08, 0.06, len, fixed, HARBOR_PIER_DECK_Y + 0.68, mid, mats.rustedIron);
          pushCol(fixed - 0.2, fixed + 0.2, s0 - 0.1, s1 + 0.1, HARBOR_PIER_DECK_Y - 0.2, HARBOR_PIER_DECK_Y + 1.8);
        }
      }
    };

    // Determine cargo ship gangway position ahead of time so pier rails leave a clean gap if needed
    const shipHalfLen = shipLen * 0.5;
    const shipHalfBeam = shipBeam * 0.5;
    const shipCenterX =
      shipSide > 0
        ? pierMaxX + 1.45 + shipHalfBeam
        : pierMinX - 1.45 - shipHalfBeam;
    const shipCenterZ = hasCargoShip
      ? Math.min(pierEndZ - shipHalfLen - 3.5, pierStartZ + 12.0 + shipHalfLen)
      : pierStartZ + pierLength * 0.5;

    const superHalfLen = Math.max(8.6, shipLen * 0.142);
    // Boarding gangway meets the ship's parallel midbody waist deck cleanly forward of Stair #1
    const gangShipS = superHalfLen + 3.8;
    const gangZ = shipCenterZ + bowDir * gangShipS;

    const isSpruceGoosePier = bx === SPRUCE_GOOSE_PIER_BX;

    // Pier edge guardrails (leave clean open gap along ship-side boarding ramp or Spruce Goose boarding finger!)
    const shipRampGap: Array<[number, number]> = hasCargoShip
      ? [[gangZ - 12.0, gangZ + 1.9]]
      : [];
    addPierEdgeRail(
      pierMinX + 0.22,
      pierStartZ + 0.8,
      pierMinX + 0.22,
      pierEndZ - 0.22,
      shipSide < 0 ? shipRampGap : []
    );
    addPierEdgeRail(
      pierMaxX - 0.22,
      pierStartZ + 0.8,
      pierMaxX - 0.22,
      pierEndZ - 0.22,
      shipSide > 0 ? shipRampGap : []
    );
    addPierEdgeRail(
      pierMinX + 0.22,
      pierEndZ - 0.22,
      pierMaxX - 0.22,
      pierEndZ - 0.22,
      isSpruceGoosePier ? [[SPRUCE_GOOSE_FINGER_MIN_X + 0.12, pierMaxX]] : []
    );

    // Cast-iron mooring bollards along both pier sides (lightweight square iron posts + caps)
    for (let bzPos = pierStartZ + 9.0; bzPos <= pierEndZ - 4.0; bzPos += 18.0) {
      for (const side of [-1, 1] as const) {
        const bxPos = side < 0 ? pierMinX + 0.82 : pierMaxX - 0.82;
        // Skip bollard if it falls inside cargo ship boarding ramp footprint
        if (
          hasCargoShip &&
          side === shipSide &&
          bzPos >= gangZ - 12.6 &&
          bzPos <= gangZ + 2.6
        ) {
          continue;
        }
        addBox(0.36, 0.56, 0.36, bxPos, HARBOR_PIER_DECK_Y + 0.28, bzPos, mats.rustedIron);
        addBox(0.46, 0.1, 0.46, bxPos, HARBOR_PIER_DECK_Y + 0.61, bzPos, mats.rustedIron);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, bxPos, HARBOR_PIER_DECK_Y + 0.32, bzPos, 0.4, 0.64, 0.4);
      }
    }

    // Maritime Pier Lamps lighting the length of the pier + Pierhead Navigation Beacon
    const lampSide = isSpruceGoosePier ? -1 : hasCargoShip ? -shipSide : (bx % 2 === 0 ? 1 : -1);
    const lampX = lampSide < 0 ? pierMinX + 1.05 : pierMaxX - 1.05;
    for (let lz = pierStartZ + 14.0; lz <= pierEndZ - 8.0; lz += 28.0) {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lampX, HARBOR_PIER_DECK_Y, lz);
      extGroup.add(lamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lampX, HARBOR_PIER_DECK_Y + 2.8, lz);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        lampX,
        HARBOR_PIER_DECK_Y + 5.5,
        lz,
        0xffc874,
        20,
        28,
        1.55,
        rng() * Math.PI * 2,
        false
      );
    }

    // Pierhead red/green navigation beacon post at seaward end (square iron post + brass lantern)
    const beaconX = isSpruceGoosePier ? pierMinX + 2.2 : pierCenterX;
    const beaconZ = pierEndZ - 1.0;
    addBox(0.28, 3.6, 0.28, beaconX, HARBOR_PIER_DECK_Y + 1.8, beaconZ, mats.rustedIron);
    addBox(0.54, 0.54, 0.54, beaconX, HARBOR_PIER_DECK_Y + 3.7, beaconZ, mats.agedBrass);
    const beaconGlobe = new THREE.Mesh(lampGlobeGeo, bx % 2 === 0 ? greenSigMat : redSigMat);
    beaconGlobe.position.set(beaconX, HARBOR_PIER_DECK_Y + 4.15, beaconZ);
    extGroup.add(beaconGlobe);
    pushStaticBoxCaster(staticCasters, cx, cz, 0, beaconX, HARBOR_PIER_DECK_Y + 2.0, beaconZ, 0.32, 4.0, 0.32);
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      0,
      beaconX,
      HARBOR_PIER_DECK_Y + 4.2,
      beaconZ,
      bx % 2 === 0 ? 0x52d68a : 0xff5440,
      14,
      20,
      1.6,
      rng() * Math.PI * 2,
      false
    );

    // Dedicated Hughes Flying Boat Boarding Finger Dock & Art Deco Berth Portal on Pier 58 (bx = 2)
    if (isSpruceGoosePier) {
      const fMinX = SPRUCE_GOOSE_FINGER_MIN_X;
      const fMaxX = SPRUCE_GOOSE_FINGER_MAX_X;
      const fW = fMaxX - fMinX;
      const fMidX = (fMinX + fMaxX) * 0.5;
      const fStartZ = SPRUCE_GOOSE_FINGER_START_Z;
      const fEndZ = SPRUCE_GOOSE_FINGER_END_Z;
      const fLen = fEndZ - fStartZ;
      const fMidZ = (fStartZ + fEndZ) * 0.5;

      // Planked finger dock deck flush with pier deck (y = 0.24)
      addBox(fW, 0.34, fLen, fMidX, HARBOR_PIER_DECK_Y - 0.17, fMidZ, mats.weatheredWood, 8);
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        0,
        fMidX,
        HARBOR_PIER_DECK_Y - 0.22,
        fMidZ,
        fW - 0.1,
        0.28,
        fLen - 0.1
      );
      floors.push({
        minX: fMinX - 0.15,
        maxX: fMaxX - 0.15,
        minZ: fStartZ - 0.3,
        maxZ: fEndZ - 0.15,
        y: HARBOR_PIER_DECK_Y,
      });
      zoneMaxZ = Math.max(zoneMaxZ, fEndZ + 3.0);

      // Timber edge curbs (leave west edge flush across the boarding gate opening)
      addBox(0.28, curbH, fLen - 0.2, fMaxX - 0.14, curbY, fMidZ, mats.mahoganyWood, 6);
      addBox(fW - 0.3, curbH, 0.28, fMidX, curbY, fEndZ - 0.14, mats.mahoganyWood, 6);
      addBox(
        0.28,
        curbH,
        SPRUCE_GOOSE_GATE_MIN_Z - fStartZ,
        fMinX + 0.14,
        curbY,
        (fStartZ + SPRUCE_GOOSE_GATE_MIN_Z) * 0.5,
        mats.mahoganyWood,
        6
      );
      addBox(
        0.28,
        curbH,
        fEndZ - SPRUCE_GOOSE_GATE_MAX_Z,
        fMinX + 0.14,
        curbY,
        (SPRUCE_GOOSE_GATE_MAX_Z + fEndZ) * 0.5,
        mats.mahoganyWood,
        6
      );

      // Support piling bents & rubberized wooden seaplane hull bumper fenders on west side
      for (let fpz = fStartZ + 3.0; fpz <= fEndZ - 0.5; fpz += 4.8) {
        addBox(fW - 0.25, 0.26, 0.26, fMidX, -0.24, fpz, mats.mahoganyWood, 6);
        addBox(0.34, 5.1, 0.34, fMinX + 0.18, -2.55, fpz, mats.mahoganyWood);
        addBox(0.34, 5.1, 0.34, fMaxX - 0.18, -2.55, fpz, mats.mahoganyWood);
        // Dark timber/rubber bumper pad protecting the birch flying boat hull
        addBox(0.18, 0.62, 0.52, fMinX - 0.09, HARBOR_PIER_DECK_Y - 0.14, fpz, mats.carTire);
      }

      // Guardrails along finger dock (open boarding gate at [SPRUCE_GOOSE_GATE_MIN_Z, SPRUCE_GOOSE_GATE_MAX_Z])
      addPierEdgeRail(fMaxX - 0.22, fStartZ, fMaxX - 0.22, fEndZ - 0.22);
      addPierEdgeRail(fMinX + 0.22, fEndZ - 0.22, fMaxX - 0.22, fEndZ - 0.22);
      addPierEdgeRail(fMinX + 0.22, fStartZ, fMinX + 0.22, fEndZ - 0.22, [
        [SPRUCE_GOOSE_GATE_MIN_Z, SPRUCE_GOOSE_GATE_MAX_Z],
      ]);

      // Brass-capped boarding gate entrance bollards + warm gate lanterns framing the boarding bridge
      for (const gz of [SPRUCE_GOOSE_GATE_MIN_Z - 0.15, SPRUCE_GOOSE_GATE_MAX_Z + 0.15]) {
        addBox(0.22, 2.35, 0.22, fMinX + 0.22, HARBOR_PIER_DECK_Y + 1.175, gz, mats.rustedIron);
        addBox(0.34, 0.14, 0.34, fMinX + 0.22, HARBOR_PIER_DECK_Y + 2.38, gz, mats.agedBrass);
        const gGlobe = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
        gGlobe.scale.setScalar(0.55);
        gGlobe.position.set(fMinX + 0.22, HARBOR_PIER_DECK_Y + 2.62, gz);
        extGroup.add(gGlobe);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, fMinX + 0.22, HARBOR_PIER_DECK_Y + 1.25, gz, 0.26, 2.5, 0.26);
      }
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        fMinX + 0.35,
        HARBOR_PIER_DECK_Y + 2.9,
        (SPRUCE_GOOSE_GATE_MIN_Z + SPRUCE_GOOSE_GATE_MAX_Z) * 0.5,
        0xffd284,
        18,
        24,
        1.7,
        0.4,
        false
      );

      // Art Deco Flying Boat Berth Portal Arch across Pier 58 near the pierhead (local z = 152.5)
      const archZ = pierEndZ - 4.5;
      const archHalfW = pierWidth * 0.5 - 1.1;
      for (const side of [-1, 1] as const) {
        const px = side * archHalfW;
        addBox(0.62, 5.8, 0.62, px, HARBOR_PIER_DECK_Y + 2.9, archZ, mats.rustedIron);
        addBox(0.76, 0.28, 0.76, px, HARBOR_PIER_DECK_Y + 5.9, archZ, mats.agedBrass);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px, HARBOR_PIER_DECK_Y + 3.0, archZ, 0.66, 6.0, 0.66);
        pushCol(px - 0.38, px + 0.38, archZ - 0.38, archZ + 0.38, HARBOR_PIER_DECK_Y, HARBOR_PIER_DECK_Y + 6.0);
      }
      const signW = archHalfW * 2 + 0.62;
      const signFaceW = archHalfW * 2 - 0.82;
      addBox(signW, 1.38, 0.34, 0, HARBOR_PIER_DECK_Y + 5.25, archZ, mats.rustedIron);
      addBox(signW + 0.16, 0.14, 0.44, 0, HARBOR_PIER_DECK_Y + 5.96, archZ, mats.agedBrass);
      addBox(signW + 0.16, 0.14, 0.44, 0, HARBOR_PIER_DECK_Y + 4.54, archZ, mats.agedBrass);
      // Keep static shadow caster strictly inside the iron header beam so sign faces never self-occlude
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, HARBOR_PIER_DECK_Y + 5.25, archZ, signW - 0.08, 1.32, 0.28);

      // Stand-off brass brackets & slim sign backing boards mounted proud of both portal faces
      for (const sideZ of [-1, 1] as const) {
        for (const bxOff of [-signFaceW * 0.38, 0, signFaceW * 0.38]) {
          addBox(0.14, 0.14, 0.18, bxOff, HARBOR_PIER_DECK_Y + 5.62, archZ + sideZ * 0.24, mats.agedBrass);
          addBox(0.14, 0.14, 0.18, bxOff, HARBOR_PIER_DECK_Y + 4.88, archZ + sideZ * 0.24, mats.agedBrass);
        }
        addBox(signFaceW + 0.16, 1.28, 0.06, 0, HARBOR_PIER_DECK_Y + 5.25, archZ + sideZ * 0.31, mats.rustedIron);
      }

      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = 1536;
        canvas.height = 160;
        const c2d = canvas.getContext('2d');
        if (c2d) {
          c2d.fillStyle = '#111923';
          c2d.fillRect(0, 0, 1536, 160);
          c2d.strokeStyle = '#d8b46a';
          c2d.lineWidth = 6;
          c2d.strokeRect(12, 10, 1512, 140);
          c2d.fillStyle = '#f2dca0';
          c2d.textAlign = 'center';
          c2d.textBaseline = 'middle';
          c2d.font = 'bold 36px Georgia, serif';
          c2d.fillText('PIER 58 · HUGHES FLYING BOAT BERTH', 768, 58, 1320);
          c2d.fillStyle = '#c9d7e4';
          c2d.font = '600 22px Georgia, serif';
          c2d.fillText('H-4 HERCULES "SPRUCE GOOSE" · DEPARTS EVERY 5 MINUTES', 768, 112, 1320);
        }
        const signTex = ctx.regTex(new THREE.CanvasTexture(canvas));
        signTex.colorSpace = THREE.SRGBColorSpace;
        const signMat = ctx.regMat(
          new THREE.MeshStandardMaterial({
            map: signTex,
            emissive: new THREE.Color(0xffe0a8),
            emissiveMap: signTex,
            emissiveIntensity: 0.65,
            roughness: 0.42,
            metalness: 0.18,
          })
        );
        const signFaceGeo = new THREE.PlaneGeometry(signFaceW, 1.18);
        extTmpGeos.push(signFaceGeo);
        // Push both sign faces cleanly proud of columns (+/-0.31) and standoff board (+/-0.34) to eliminate occlusion
        const northFace = new THREE.Mesh(signFaceGeo, signMat);
        northFace.position.set(0, HARBOR_PIER_DECK_Y + 5.25, archZ - 0.37);
        northFace.rotation.y = Math.PI;
        extGroup.add(northFace);
        const southFace = new THREE.Mesh(signFaceGeo, signMat);
        southFace.position.set(0, HARBOR_PIER_DECK_Y + 5.25, archZ + 0.37);
        extGroup.add(southFace);
      }

      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        0,
        HARBOR_PIER_DECK_Y + 4.4,
        archZ - 0.8,
        0xffd280,
        22,
        28,
        1.65,
        0.9,
        false
      );

      // Tip beacon on finger dock
      const tipLamp = buildStreetlamp(mats);
      tipLamp.position.set(fMaxX - 0.65, HARBOR_PIER_DECK_Y, fEndZ - 1.4);
      extGroup.add(tipLamp);
      pushStaticPrismCaster(
        staticCasters,
        lampPoleOccluder,
        cx,
        cz,
        0,
        fMaxX - 0.65,
        HARBOR_PIER_DECK_Y + 2.8,
        fEndZ - 1.4
      );
    }

    // Small dockside cargo stack near the landward third of the pier (kept clear of center walkway & boarding ramp)
    const propSide = -lampSide;
    const propX = propSide < 0 ? pierMinX + 1.65 : pierMaxX - 1.65;
    const propZ = pierStartZ + 9.5;
    if (!hasCargoShip || propSide !== shipSide || Math.abs(propZ - (gangZ - 5.0)) > 9.5) {
      addBox(1.25, 1.05, 1.15, propX, HARBOR_PIER_DECK_Y + 0.525, propZ, mats.crateWood, 0, 0, 0.14, 0);
      addBox(0.86, 0.78, 0.86, propX + propSide * -0.1, HARBOR_PIER_DECK_Y + 1.445, propZ + 0.05, mats.crateWood, 0, 0, -0.22, 0);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, propX, HARBOR_PIER_DECK_Y + 0.8, propZ, 1.25, 1.6, 1.15, 0, 0.14, 0);
      pushCol(propX - 0.72, propX + 0.72, propZ - 0.68, propZ + 0.68, HARBOR_PIER_DECK_Y, HARBOR_PIER_DECK_Y + 1.9);
    }

    // =========================================================================
    // 2. SMALL DOCKED WOODEN ROWBOATS (0 to 2 per pier, floating at water level)
    // =========================================================================
    const buildDockedRowboat = (
      side: -1 | 1,
      zPos: number,
      boatIdx: number
    ) => {
      const boatLen = 4.4 + (boatIdx % 2) * 0.45;
      const boatBeam = 1.56;
      const edgeX = side < 0 ? pierMinX : pierMaxX;
      const bxPos = edgeX + side * (boatBeam * 0.5 + 0.95);
      const yaw = (rng() - 0.5) * 0.24 + (boatIdx % 2 === 0 ? 0.05 : -0.06);
      const hullY = WATER_LEVEL_Y;

      const hullMats = [
        mats.silkIvory,
        mats.weatheredWood,
        ...(mats.truckPaints.length > 0 ? [mats.truckPaints[0], mats.truckPaints[1], mats.truckPaints[2]] : []),
      ];
      const hullMat = hullMats[hashCoords(seed, bx, boatIdx, 613) % hullMats.length];

      const boatGroup = new THREE.Group();
      boatGroup.position.set(bxPos, hullY, zPos);
      boatGroup.rotation.y = yaw;

      const addBoatPart = (
        w: number,
        h: number,
        d: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        const g = new THREE.BoxGeometry(w, h, d);
        extTmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
        boatGroup.add(m);
      };

      // Flat plank keel & hull bottom resting in water
      addBoatPart(boatBeam * 0.66, 0.14, boatLen * 0.72, 0, -0.12, -0.1, mats.weatheredWood);
      // Angled port & starboard clinker hull sides (open hollow interior!)
      for (const hs of [-1, 1] as const) {
        // Midship hull side planks
        addBoatPart(0.09, 0.58, boatLen * 0.56, hs * (boatBeam * 0.43), 0.16, -0.15, hullMat, 0, 0, -hs * 0.24);
        // Tapered bow sheer planking converging to stem
        addBoatPart(0.09, 0.6, boatLen * 0.34, hs * (boatBeam * 0.24), 0.2, boatLen * 0.27, hullMat, 0, -hs * 0.42, -hs * 0.22);
        // Gunwale wooden rub-rail
        addBoatPart(0.11, 0.08, boatLen * 0.58, hs * (boatBeam * 0.49), 0.46, -0.15, mats.mahoganyWood);
      }
      // Pointed bow stem post & small foredeck triangle
      addBoatPart(0.24, 0.68, 0.26, 0, 0.22, boatLen * 0.46, mats.mahoganyWood, 0.22, 0, 0);
      addBoatPart(boatBeam * 0.48, 0.08, 0.75, 0, 0.38, boatLen * 0.26, mats.weatheredWood);
      // Squared wooden transom stern
      addBoatPart(boatBeam * 0.78, 0.58, 0.12, 0, 0.16, -boatLen * 0.44, hullMat, -0.14, 0, 0);

      // 3 wooden cross-thwart benches inside the open cockpit
      for (const tz of [-boatLen * 0.32, -0.05, boatLen * 0.18]) {
        const bw = tz > 0 ? boatBeam * 0.72 : boatBeam * 0.84;
        addBoatPart(bw, 0.06, 0.34, 0, 0.22, tz, mats.weatheredWood);
      }

      // Pair of wooden oars resting diagonally inside the rowboat
      for (const os of [-1, 1] as const) {
        addBoatPart(0.06, 0.06, 2.35, os * 0.26, 0.3, -0.18, mats.mahoganyWood, 0.05, os * 0.12, 0);
        addBoatPart(0.16, 0.03, 0.55, os * 0.38, 0.35, -1.22, mats.weatheredWood, 0.05, os * 0.12, 0);
      }

      extGroup.add(boatGroup);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxPos, hullY + 0.22, zPos, boatBeam, 0.65, boatLen, 0, yaw, 0);

      // Taut mooring rope connecting rowboat bow up to pier edge bollard
      const bowWorldX = bxPos + Math.sin(yaw) * (boatLen * 0.45);
      const bowWorldZ = zPos + Math.cos(yaw) * (boatLen * 0.45);
      const tieX = edgeX - side * 0.35;
      const tieZ = zPos + 1.8;
      const tieY = HARBOR_PIER_DECK_Y + 0.35;
      const bowY = hullY + 0.46;
      const rdx = tieX - bowWorldX;
      const rdy = tieY - bowY;
      const rdz = tieZ - bowWorldZ;
      const ropeLen = Math.hypot(rdx, rdy, rdz);
      const ropeGeo = new THREE.BoxGeometry(0.045, ropeLen, 0.045);
      extTmpGeos.push(ropeGeo);
      const ropeMesh = new THREE.Mesh(ropeGeo, mats.weatheredWood);
      ropeMesh.position.set(
        (bowWorldX + tieX) * 0.5,
        (bowY + tieY) * 0.5,
        (bowWorldZ + tieZ) * 0.5
      );
      ropeMesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(rdx / ropeLen, rdy / ropeLen, rdz / ropeLen)
      );
      extGroup.add(ropeMesh);

      // Vertical wooden dock ladder descending the pier side beside the moored rowboat
      const ladX = edgeX + side * 0.06;
      for (const lzOff of [-0.32, 0.32]) {
        addBox(0.08, 2.7, 0.08, ladX, -1.0, zPos + lzOff, mats.mahoganyWood);
      }
      for (let ry = -2.0; ry <= 0.1; ry += 0.38) {
        addBox(0.06, 0.06, 0.64, ladX + side * 0.03, ry, zPos, mats.weatheredWood);
      }
    };

    for (let r = 0; r < rowboatCount; r++) {
      // Dock rowboats opposite the cargo ship (or on alternating sides if no cargo ship)
      const rSide: -1 | 1 = hasCargoShip ? ((-shipSide) as -1 | 1) : r % 2 === 0 ? -1 : 1;
      const zFrac = rowboatCount === 1 ? 0.38 : r === 0 ? 0.28 : 0.66;
      const rZ = THREE.MathUtils.clamp(
        pierStartZ + pierLength * zFrac + (rng() - 0.5) * 4.5,
        pierStartZ + 9.0,
        pierEndZ - 7.0
      );
      buildDockedRowboat(rSide, rZ, r);
    }

    // =========================================================================
    // 3. LARGE WALKABLE 1920s/1930s CARGO SHIP (on ~1/3 of piers, varying size)
    //    Smooth lofted riveted-steel hull, marine painted-steel superstructure,
    //    verified >=1.7m stair/catwalk/doorway clearances, and simple watertight
    //    static shadow volumes!
    // =========================================================================
    if (hasCargoShip) {
      if (cargoExtGroup) activeGroup = cargoExtGroup;
      if (cargoTmpGeos) activeTmpGeos = cargoTmpGeos;
      if (cargoStaticCasters) activeStaticCasters = cargoStaticCasters;

      const mainDeckY = THREE.MathUtils.lerp(2.65, 3.45, shipSizeT);
      const forecastleY = mainDeckY + 1.55;
      const poopDeckY = mainDeckY + 1.35;
      const boatDeckY = mainDeckY + 2.85;
      const bridgeDeckY = boatDeckY + 2.75;
      const wheelhouseRoofY = bridgeDeckY + 2.65;

      const shipHash = hashCoords(seed, bx, 77, 2903);
      const hullPaint =
        mats.shipHullPaints.length > 0
          ? mats.shipHullPaints[shipHash % mats.shipHullPaints.length]
          : mats.rustedIron;
      const superSteel = mats.shipSteelWhite;
      const deckSteel = mats.shipSteelDeck;
      const funnelLiveries = [
        mats.taxiYellow,
        mats.shipHullRed,
        mats.verdigrisCopper,
        mats.shipHullPaints[1] ?? mats.rustedIron,
        mats.shipHullPaints[3] ?? mats.rustedIron,
      ];
      const funnelMat = funnelLiveries[(shipHash >>> 4) % funnelLiveries.length];
      const funnelTopBandMat = mats.shipHullPaints[0] ?? mats.rustedIron;

      // Ship-local coordinate helpers: +s = toward Bow, -s = toward Stern
      const toZ = (s: number) => shipCenterZ + bowDir * s;
      const hullRotY = bowDir === 1 ? 0 : Math.PI;
      const pierFacingSign = -shipSide as -1 | 1;
      const pierFacingLocal = (pierFacingSign * bowDir) as -1 | 1;

      const addShipBox = (
        w: number,
        h: number,
        d: number,
        sx: number,
        y: number,
        s: number,
        mat: THREE.Material,
        uvRef = 0,
        rotX = 0,
        rotY = 0,
        rotZ = 0
      ) => {
        addBox(w, h, d, shipCenterX + sx, y, toZ(s), mat, uvRef, rotX * bowDir, rotY, rotZ);
      };
      const addShipFloor = (sx0: number, sx1: number, s0: number, s1: number, y: number) => {
        const z0 = toZ(s0);
        const z1 = toZ(s1);
        floors.push({
          minX: shipCenterX + Math.min(sx0, sx1),
          maxX: shipCenterX + Math.max(sx0, sx1),
          minZ: Math.min(z0, z1),
          maxZ: Math.max(z0, z1),
          y,
        });
      };
      const pushShipCol = (
        sx0: number,
        sx1: number,
        s0: number,
        s1: number,
        minY: number,
        maxY: number
      ) => {
        pushCol(shipCenterX + sx0, shipCenterX + sx1, toZ(s0), toZ(s1), minY, maxY);
      };
      const pushShipCaster = (
        sx: number,
        y: number,
        s: number,
        w: number,
        h: number,
        d: number,
        rotX = 0,
        rotY = 0,
        rotZ = 0
      ) => {
        pushStaticBoxCaster(
          activeStaticCasters,
          cx,
          cz,
          0,
          shipCenterX + sx,
          y,
          toZ(s),
          w,
          h,
          d,
          rotX * bowDir,
          rotY,
          rotZ
        );
      };

      // Longitudinal zones along ship centerline s in [-shipHalfLen, +shipHalfLen]
      const foreWellEnd = shipHalfLen * 0.74; // Forecastle begins here -> curved bow to +shipHalfLen
      const aftWellEnd = shipHalfLen * 0.72; // Poop deck begins at -aftWellEnd -> cruiser stern to -shipHalfLen
      // Keep midship hull strictly parallel right through the boarding gangway so it sits flush against the pier
      const foreCurveStart = Math.max(gangShipS + 2.2, foreWellEnd * 0.8);
      const aftCurveStart = -aftWellEnd * 0.78;
      // Wide >= 1.85m side catwalk clearance on Main Deck around deckhouse for ALL ship sizes
      const houseHalfW = shipHalfBeam - 2.25;

      // Smooth C1-continuous hull waterplane beam + nautical bow flare & cruiser stern undercut
      const cargoBeamFactor = (s: number): number => {
        if (s > foreCurveStart) {
          const u = THREE.MathUtils.clamp(
            (shipHalfLen - s) / Math.max(0.1, shipHalfLen - foreCurveStart),
            0,
            1
          );
          return Math.max(0.024, Math.pow(Math.sin(u * Math.PI * 0.5), 0.74));
        }
        if (s < aftCurveStart) {
          const u = THREE.MathUtils.clamp(
            (s + shipHalfLen) / Math.max(0.1, aftCurveStart + shipHalfLen),
            0,
            1
          );
          return Math.max(0.055, Math.pow(Math.sin(u * Math.PI * 0.5), 0.56));
        }
        return 1.0;
      };

      const cargoHalfBeamAt = (s: number, y: number): number => {
        const baseHalf = shipHalfBeam * cargoBeamFactor(s);
        const topRefY = s >= foreWellEnd ? forecastleY : s <= -aftWellEnd ? poopDeckY : mainDeckY;
        const vNorm = THREE.MathUtils.clamp((y + 2.8) / (topRefY + 2.8), 0, 1);

        let depthScale = 1.0;
        // Gentle bilge tuck below the waterline
        if (vNorm < 0.24) {
          depthScale = 0.58 + 0.42 * Math.sin((vNorm / 0.24) * Math.PI * 0.5);
        }
        // Flared bow topsides toward the forecastle
        if (s > foreCurveStart) {
          const bowU = THREE.MathUtils.clamp(
            (s - foreCurveStart) / Math.max(0.1, shipHalfLen - foreCurveStart),
            0,
            1
          );
          depthScale *= 1.0 - bowU * 0.16 * (1.0 - vNorm) + bowU * 0.05 * vNorm;
        } else if (s < aftCurveStart) {
          // Classic cruiser stern counter undercut beneath waterline
          const sternU = THREE.MathUtils.clamp(
            (aftCurveStart - s) / Math.max(0.1, aftCurveStart + shipHalfLen),
            0,
            1
          );
          const underCut = Math.max(0.32, 1.0 - sternU * Math.max(0, 1.0 - vNorm * 1.4) * 0.58);
          depthScale *= underCut;
        }
        return Math.max(0.14, baseHalf * depthScale);
      };

      const makeStationRange = (s0: number, s1: number, count: number): number[] => {
        const out: number[] = [];
        for (let i = 0; i <= count; i++) {
          out.push(THREE.MathUtils.lerp(s0, s1, i / count));
        }
        return out;
      };

      // Expand walkable bounding zone to cover the full cargo ship & cantilevered bridge wings
      zoneMinX = Math.min(zoneMinX, shipCenterX - shipHalfBeam - 1.8);
      zoneMaxX = Math.max(zoneMaxX, shipCenterX + shipHalfBeam + 1.8);
      zoneMinZ = Math.min(zoneMinZ, shipCenterZ - shipHalfLen - 1.8);
      zoneMaxZ = Math.max(zoneMaxZ, shipCenterZ + shipHalfLen + 1.8);

      // --- A. SMOOTH LOFTED RIVETED-STEEL HULL, BOOT-TOPPING, CURVED DECKS & BULWARKS ---
      const shipHullGroup = new THREE.Group();
      shipHullGroup.position.set(shipCenterX, 0, shipCenterZ);
      shipHullGroup.rotation.y = hullRotY;
      activeGroup.add(shipHullGroup);

      const addHullGeo = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
        activeTmpGeos.push(geo);
        shipHullGroup.add(new THREE.Mesh(geo, mat));
      };

      const bootTopY = -1.25;
      const hullKeelY = -2.85;

      // 1. Continuous smooth iron-oxide red antifouling boot-topping (sparse on straight midbody, curved at bow/stern)
      const poopStations = makeStationRange(-shipHalfLen, -aftWellEnd, 5);
      const midStations: number[] = [
        ...makeStationRange(-aftWellEnd, aftCurveStart, 2),
        foreCurveStart,
        ...makeStationRange(foreCurveStart, foreWellEnd, 2).slice(1),
      ];
      const foreStations = makeStationRange(foreWellEnd, shipHalfLen, 6);

      const fullBootStations: number[] = [
        ...poopStations,
        ...midStations.slice(1),
        ...foreStations.slice(1),
      ];
      addHullGeo(
        buildLoftedCargoHullBand(
          fullBootStations,
          () => [hullKeelY, bootTopY],
          cargoHalfBeamAt,
          9.0,
          3.4
        ),
        mats.shipHullRed
      );

      // 2. Smooth lofted painted riveted-steel topsides in 3 crisp watertight sections (2 vertical rows, flared bow & cruiser stern)
      // Each stops cleanly at deckY - 0.14 so the 0.14m wooden weather deck sits flush on top with zero z-fighting!
      addHullGeo(
        buildLoftedCargoHullBand(
          poopStations,
          () => [bootTopY, poopDeckY - 0.14],
          cargoHalfBeamAt,
          9.5,
          4.0
        ),
        hullPaint
      );

      addHullGeo(
        buildLoftedCargoHullBand(
          midStations,
          () => [bootTopY, mainDeckY - 0.14],
          cargoHalfBeamAt,
          9.5,
          4.0
        ),
        hullPaint
      );

      addHullGeo(
        buildLoftedCargoHullBand(
          foreStations,
          () => [bootTopY, forecastleY - 0.14],
          cargoHalfBeamAt,
          9.5,
          4.0
        ),
        hullPaint
      );

      // Simple, watertight curved hull static shadow volumes (compact low-poly sections matching real hull taper!)
      const poopHullOcc = createCargoHullOccluder(
        makeStationRange(-shipHalfLen, -aftWellEnd, 2),
        WATER_LEVEL_Y,
        () => poopDeckY - 0.12,
        cargoHalfBeamAt
      );
      const midHullOcc = createCargoHullOccluder(
        [-aftWellEnd, aftCurveStart, foreCurveStart, foreWellEnd],
        WATER_LEVEL_Y,
        () => mainDeckY - 0.12,
        cargoHalfBeamAt
      );
      const foreHullOcc = createCargoHullOccluder(
        makeStationRange(foreWellEnd, shipHalfLen, 3),
        WATER_LEVEL_Y,
        () => forecastleY - 0.12,
        cargoHalfBeamAt
      );
      pushStaticPrismCaster(activeStaticCasters, poopHullOcc, cx, cz, 0, shipCenterX, 0, shipCenterZ, 1, 1, 1, hullRotY);
      pushStaticPrismCaster(activeStaticCasters, midHullOcc, cx, cz, 0, shipCenterX, 0, shipCenterZ, 1, 1, 1, hullRotY);
      pushStaticPrismCaster(activeStaticCasters, foreHullOcc, cx, cz, 0, shipCenterX, 0, shipCenterZ, 1, 1, 1, hullRotY);

      // 3. Smooth hull-conforming walkable weather decks (reusing compact hull stations, sitting at deckY - 0.14 .. deckY)
      const buildCurvedDeck = (stations: number[], deckY: number, inset = 0.04) => {
        const quadStations: SweptQuadStation[] = stations.map((s) => {
          const hw = Math.max(0.24, cargoHalfBeamAt(s, deckY) - inset);
          return { xRight: hw, xLeft: -hw, yBot: deckY - 0.14, yTop: deckY, s };
        });
        addHullGeo(buildSweptQuadStrip(quadStations, 8.0, 8.0), mats.weatheredWood);
      };
      buildCurvedDeck(midStations, mainDeckY, 0.04);
      buildCurvedDeck(makeStationRange(foreWellEnd, shipHalfLen - 0.12, 6), forecastleY, 0.04);
      buildCurvedDeck(makeStationRange(-shipHalfLen + 0.12, -aftWellEnd, 5), poopDeckY, 0.04);

      // Clean vertical steel break bulkheads sitting proudly in front of the Forecastle & Poop step faces (zero z-fighting)
      const foreBreakW = cargoHalfBeamAt(foreWellEnd, forecastleY) * 2 - 0.44;
      const foreBreakH = forecastleY - 0.14 - mainDeckY;
      addShipBox(foreBreakW, foreBreakH, 0.1, 0, mainDeckY + foreBreakH * 0.5, foreWellEnd - 0.06, superSteel, 8);
      const poopBreakW = cargoHalfBeamAt(-aftWellEnd, poopDeckY) * 2 - 0.44;
      const poopBreakH = poopDeckY - 0.14 - mainDeckY;
      addShipBox(poopBreakW, poopBreakH, 0.1, 0, mainDeckY + poopBreakH * 0.5, -aftWellEnd + 0.06, superSteel, 8);

      // 4. Smooth curved steel bulwarks & mahogany cap rails (only subdividing curved ends, never straight midbody!)
      const buildCurvedBulwark = (
        stations: number[],
        side: -1 | 1,
        deckY: number,
        sheerBonusFn?: (s: number) => number
      ) => {
        const thick = 0.22;
        const wallStations: SweptQuadStation[] = [];
        const capStations: SweptQuadStation[] = [];
        for (let i = 0; i < stations.length; i++) {
          const s = stations[i];
          const outer = cargoHalfBeamAt(s, deckY + 0.5);
          const inner = Math.max(0.02, outer - thick);
          const xRight = side > 0 ? outer : -inner;
          const xLeft = side > 0 ? inner : -outer;
          const topY = deckY + 1.05 + (sheerBonusFn ? sheerBonusFn(s) : 0);
          wallStations.push({ xRight, xLeft, yBot: deckY, yTop: topY, s });
          capStations.push({
            xRight: xRight + 0.04,
            xLeft: xLeft - 0.04,
            yBot: topY,
            yTop: topY + 0.09,
            s,
          });
        }
        addHullGeo(buildSweptQuadStrip(wallStations, 8.0, 2.0), hullPaint);
        addHullGeo(buildSweptQuadStrip(capStations, 6.0, 1.0), mats.mahoganyWood);
      };

      // Build minimal stations for any [s0, s1] main-deck span: 1 segment across straight midbody, 2 on curved shoulders
      const makeMidBulwarkStations = (s0: number, s1: number): number[] => {
        const pts: number[] = [s0];
        const pushUnique = (v: number) => {
          if (v > pts[pts.length - 1] + 0.15 && v < s1 - 0.15) pts.push(v);
        };
        if (s0 < aftCurveStart) {
          const aEnd = Math.min(s1, aftCurveStart);
          pushUnique((s0 + aEnd) * 0.5);
          pushUnique(aEnd);
        }
        if (s1 > foreCurveStart) {
          const fStart = Math.max(s0, foreCurveStart);
          pushUnique(fStart);
          pushUnique((fStart + s1) * 0.5);
        }
        pts.push(s1);
        return pts;
      };

      // Main Deck curved port & starboard bulwarks (clean 3.2m open boarding gate on pier-facing side at gangShipS)
      for (const side of [-1, 1] as const) {
        const spans: Array<[number, number]> =
          side === pierFacingLocal
            ? [
                [-aftWellEnd, gangShipS - 1.6],
                [gangShipS + 1.6, foreWellEnd],
              ]
            : [[-aftWellEnd, foreWellEnd]];
        for (const [s0, s1] of spans) {
          if (s1 - s0 < 0.4) continue;
          buildCurvedBulwark(makeMidBulwarkStations(s0, s1), side, mainDeckY);
          // Simple static shadow caster along parallel midbody portion of main deck bulwark
          const c0 = Math.max(s0, aftCurveStart);
          const c1 = Math.min(s1, foreCurveStart);
          if (c1 - c0 > 0.6) {
            const worldSide = (side * bowDir) as -1 | 1;
            pushShipCaster(
              worldSide * (shipHalfBeam - 0.12),
              mainDeckY + 0.55,
              (c0 + c1) * 0.5,
              0.24,
              1.1,
              c1 - c0
            );
          }
        }
      }

      // Main Deck walkable floor + fitted perimeter bulwark colliders (smoothly tracking curved bow/stern shoulders!)
      addShipFloor(-shipHalfBeam + 0.25, shipHalfBeam - 0.25, aftCurveStart, foreCurveStart, mainDeckY);
      for (const side of [-1, 1] as const) {
        const spans: Array<[number, number]> =
          side === pierFacingSign
            ? [
                [aftCurveStart, gangShipS - 1.6],
                [gangShipS + 1.6, foreCurveStart],
              ]
            : [[aftCurveStart, foreCurveStart]];
        for (const [s0, s1] of spans) {
          if (s1 - s0 < 0.3) continue;
          const bxEdge = side * (shipHalfBeam - 0.14);
          pushShipCol(bxEdge - 0.14, bxEdge + 0.14, s0, s1, mainDeckY - 0.2, mainDeckY + 1.9);
        }
      }
      // Curved Main Deck shoulder floors & perimeter colliders (foreCurveStart..foreWellEnd & -aftWellEnd..aftCurveStart)
      const addCurvedDeckZone = (
        sStart: number,
        sEnd: number,
        segs: number,
        deckY: number,
        addSideCols = true
      ) => {
        for (let i = 0; i < segs; i++) {
          const sa = THREE.MathUtils.lerp(sStart, sEnd, i / segs);
          const sb = THREE.MathUtils.lerp(sStart, sEnd, (i + 1) / segs);
          const sMid = (sa + sb) * 0.5;
          const hw = Math.max(0.6, cargoHalfBeamAt(sMid, deckY) - 0.24);
          addShipFloor(-hw, hw, sa, sb, deckY);
          if (addSideCols) {
            for (const side of [-1, 1] as const) {
              const ex = side * (hw + 0.08);
              pushShipCol(ex - 0.14, ex + 0.14, sa, sb, deckY - 0.2, deckY + 1.9);
            }
          }
        }
      };
      addCurvedDeckZone(foreCurveStart, foreWellEnd, 4, mainDeckY, true);
      addCurvedDeckZone(-aftWellEnd, aftCurveStart, 4, mainDeckY, true);

      // Forecastle curved bulwarks (6 compact segments, gentle upward bow sheer toward stem) + walkable curved bow deck
      const bowSheerFn = (s: number) => {
        const t = THREE.MathUtils.clamp((s - foreWellEnd) / Math.max(0.1, shipHalfLen - foreWellEnd), 0, 1);
        return t * t * 0.32;
      };
      const foreBulwarkStations = makeStationRange(foreWellEnd, shipHalfLen - 0.08, 6);
      buildCurvedBulwark(foreBulwarkStations, -1, forecastleY, bowSheerFn);
      buildCurvedBulwark(foreBulwarkStations, 1, forecastleY, bowSheerFn);
      // Curved walkable forecastle floor & fitted bow perimeter colliders
      const foreWalkEnd = shipHalfLen - 1.35;
      addCurvedDeckZone(foreWellEnd, foreWalkEnd, 5, forecastleY, true);
      const bowTipHW = cargoHalfBeamAt(foreWalkEnd, forecastleY);
      pushShipCol(-bowTipHW, bowTipHW, foreWalkEnd - 0.1, foreWalkEnd + 0.35, forecastleY - 0.2, forecastleY + 1.9);

      // Anchor windlass machinery on Forecastle Deck (box housing & capstan bar + simple shadow caster)
      const windlassS = foreWellEnd + (shipHalfLen - foreWellEnd) * 0.36;
      addShipBox(1.9, 0.92, 1.15, 0, forecastleY + 0.46, windlassS, mats.rustedIron);
      addShipBox(2.35, 0.42, 0.42, 0, forecastleY + 0.62, windlassS, deckSteel);
      pushShipCol(-1.05, 1.05, windlassS - 0.65, windlassS + 0.65, forecastleY, forecastleY + 1.35);
      pushShipCaster(0, forecastleY + 0.46, windlassS, 1.9, 0.92, 1.15);

      // Poop Deck curved cruiser-stern bulwarks (5 compact segments) + walkable curved stern deck
      const poopBulwarkStations = makeStationRange(-shipHalfLen + 0.08, -aftWellEnd, 5);
      buildCurvedBulwark(poopBulwarkStations, -1, poopDeckY);
      buildCurvedBulwark(poopBulwarkStations, 1, poopDeckY);
      const sternWalkEnd = -shipHalfLen + 0.95;
      addCurvedDeckZone(sternWalkEnd, -aftWellEnd, 4, poopDeckY, true);
      const sternTipHW = cargoHalfBeamAt(sternWalkEnd, poopDeckY);
      pushShipCol(-sternTipHW, sternTipHW, sternWalkEnd - 0.35, sternWalkEnd + 0.1, poopDeckY - 0.2, poopDeckY + 1.9);
      // Aft ensign flagstaff at stern (lightweight square timber staff)
      addShipBox(0.12, 3.8, 0.12, 0, poopDeckY + 1.9, sternWalkEnd + 0.15, mats.mahoganyWood);

      // Forecastle & Poop Deck Companionway Stairs (wide 1.95m flights -> 1.73m clear inner width!)
      const fcStairX0 = 1.4;
      const fcStairX1 = 3.35;
      const fcStairMinS = foreWellEnd - 3.2;
      const fcStairZ0 = Math.min(toZ(fcStairMinS), toZ(foreWellEnd));
      const fcStairZ1 = Math.max(toZ(fcStairMinS), toZ(foreWellEnd));
      buildWalkableStair(
        {
          minX: shipCenterX + fcStairX0,
          maxX: shipCenterX + fcStairX1,
          minZ: fcStairZ0,
          maxZ: fcStairZ1,
          axis: 'z',
          dir: bowDir,
          yLow: mainDeckY,
          yHigh: forecastleY,
        },
        5,
        deckSteel,
        mats.rustedIron,
        true,
        true,
        true
      );
      // Forecastle aft edge guardrails (split cleanly around wide stair gate x = 1.35..3.40)
      const fcEdgeHW = cargoHalfBeamAt(foreWellEnd, forecastleY) - 0.22;
      const fcLeftSpan = fcStairX0 - (-fcEdgeHW);
      if (fcLeftSpan > 0.3) {
        addShipBox(fcLeftSpan, 0.98, 0.12, (-fcEdgeHW + fcStairX0) * 0.5, forecastleY + 0.49, foreWellEnd + 0.1, superSteel, 6);
        addShipBox(fcLeftSpan, 0.07, 0.18, (-fcEdgeHW + fcStairX0) * 0.5, forecastleY + 1.015, foreWellEnd + 0.1, mats.mahoganyWood);
        pushShipCol(-fcEdgeHW, fcStairX0 - 0.04, foreWellEnd - 0.06, foreWellEnd + 0.22, forecastleY - 0.2, forecastleY + 1.8);
      }
      const fcRightSpan = fcEdgeHW - fcStairX1;
      if (fcRightSpan > 0.3) {
        addShipBox(fcRightSpan, 0.98, 0.12, (fcStairX1 + fcEdgeHW) * 0.5, forecastleY + 0.49, foreWellEnd + 0.1, superSteel, 6);
        addShipBox(fcRightSpan, 0.07, 0.18, (fcStairX1 + fcEdgeHW) * 0.5, forecastleY + 1.015, foreWellEnd + 0.1, mats.mahoganyWood);
        pushShipCol(fcStairX1 + 0.04, fcEdgeHW, foreWellEnd - 0.06, foreWellEnd + 0.22, forecastleY - 0.2, forecastleY + 1.8);
      }

      const poopStairX0 = -3.35;
      const poopStairX1 = -1.4;
      const poopStairMaxS = -aftWellEnd + 2.9;
      const poopStairZ0 = Math.min(toZ(-aftWellEnd), toZ(poopStairMaxS));
      const poopStairZ1 = Math.max(toZ(-aftWellEnd), toZ(poopStairMaxS));
      buildWalkableStair(
        {
          minX: shipCenterX + poopStairX0,
          maxX: shipCenterX + poopStairX1,
          minZ: poopStairZ0,
          maxZ: poopStairZ1,
          axis: 'z',
          dir: bowDir === 1 ? -1 : 1,
          yLow: mainDeckY,
          yHigh: poopDeckY,
        },
        5,
        deckSteel,
        mats.rustedIron,
        true,
        true,
        true
      );
      // Poop deck forward edge guardrails (split cleanly around wide stair gate x = -3.40..-1.35)
      const poopEdgeHW = cargoHalfBeamAt(-aftWellEnd, poopDeckY) - 0.22;
      const poopRightSpan = poopEdgeHW - poopStairX1;
      if (poopRightSpan > 0.3) {
        addShipBox(poopRightSpan, 0.98, 0.12, (poopStairX1 + poopEdgeHW) * 0.5, poopDeckY + 0.49, -aftWellEnd - 0.1, superSteel, 6);
        addShipBox(poopRightSpan, 0.07, 0.18, (poopStairX1 + poopEdgeHW) * 0.5, poopDeckY + 1.015, -aftWellEnd - 0.1, mats.mahoganyWood);
        pushShipCol(poopStairX1 + 0.04, poopEdgeHW, -aftWellEnd - 0.22, -aftWellEnd + 0.06, poopDeckY - 0.2, poopDeckY + 1.8);
      }
      const poopLeftSpan = poopStairX0 - (-poopEdgeHW);
      if (poopLeftSpan > 0.3) {
        addShipBox(poopLeftSpan, 0.98, 0.12, (-poopEdgeHW + poopStairX0) * 0.5, poopDeckY + 0.49, -aftWellEnd - 0.1, superSteel, 6);
        addShipBox(poopLeftSpan, 0.07, 0.18, (-poopEdgeHW + poopStairX0) * 0.5, poopDeckY + 1.015, -aftWellEnd - 0.1, mats.mahoganyWood);
        pushShipCol(-poopEdgeHW, poopStairX0 - 0.04, -aftWellEnd - 0.22, -aftWellEnd + 0.06, poopDeckY - 0.2, poopDeckY + 1.8);
      }

      // --- B. WALKABLE PIER BOARDING RAMP + HORIZONTAL GANGWAY BRIDGE ---
      const pierEdgeX = shipSide > 0 ? pierMaxX : pierMinX;
      const rampX0 = shipSide > 0 ? pierEdgeX - 2.45 : pierEdgeX + 0.15;
      const rampX1 = shipSide > 0 ? pierEdgeX - 0.15 : pierEdgeX + 2.45;
      const rampW = rampX1 - rampX0; // 2.30m wide -> 2.06m clear between rail colliders!
      const rampStartZ = gangZ - 11.7;
      const rampEndZ = gangZ - 1.55;

      // Pier-side ascending boarding ramp (single smooth sloped wooden slab instead of 16 step boxes!)
      buildWalkableStair(
        {
          minX: rampX0,
          maxX: rampX1,
          minZ: rampStartZ,
          maxZ: rampEndZ,
          axis: 'z',
          dir: 1,
          yLow: HARBOR_PIER_DECK_Y,
          yHigh: mainDeckY,
        },
        1,
        mats.weatheredWood,
        mats.rustedIron,
        true,
        true,
        true
      );
      // Timber trestle legs supporting the boarding ramp & upper landing
      for (const tz of [rampStartZ + 5.2, rampEndZ + 0.2, gangZ + 1.45]) {
        const t = THREE.MathUtils.clamp((tz - rampStartZ) / (rampEndZ - rampStartZ), 0, 1);
        const legTop = THREE.MathUtils.lerp(HARBOR_PIER_DECK_Y, mainDeckY, t) - 0.16;
        const legH = legTop - HARBOR_PIER_DECK_Y;
        if (legH > 0.25) {
          addBox(0.18, legH, 0.18, rampX0 + 0.14, HARBOR_PIER_DECK_Y + legH * 0.5, tz, mats.mahoganyWood);
          addBox(0.18, legH, 0.18, rampX1 - 0.14, HARBOR_PIER_DECK_Y + legH * 0.5, tz, mats.mahoganyWood);
        }
      }
      // Solid pier-level safety collider under the upper landing so player cannot clip underneath the high trestle
      pushCol(rampX0 + 0.08, rampX1 - 0.08, gangZ - 1.55, gangZ + 1.55, HARBOR_PIER_DECK_Y - 0.1, mainDeckY - 0.55);

      // Upper boarding landing platform on pier edge (z: gangZ - 1.55 .. gangZ + 1.55, y = mainDeckY)
      const landMidX = (rampX0 + rampX1) * 0.5;
      addBox(rampW, 0.18, 3.1, landMidX, mainDeckY - 0.09, gangZ, mats.weatheredWood, 6);
      pushStaticBoxCaster(activeStaticCasters, cx, cz, 0, landMidX, mainDeckY - 0.14, gangZ, rampW, 0.2, 3.1);
      floors.push({ minX: rampX0, maxX: rampX1, minZ: gangZ - 1.55, maxZ: gangZ + 1.55, y: mainDeckY });
      // Back & outer guardrails on upper landing (open to ramp on north & open to gangway on ship side!)
      addBox(rampW - 0.16, 1.0, 0.1, landMidX, mainDeckY + 0.5, gangZ + 1.48, mats.rustedIron);
      pushCol(rampX0, rampX1, gangZ + 1.38, gangZ + 1.58, mainDeckY - 0.2, mainDeckY + 1.8);
      const outerLandX = shipSide > 0 ? rampX0 + 0.06 : rampX1 - 0.06;
      addBox(0.1, 1.0, 3.1, outerLandX, mainDeckY + 0.5, gangZ, mats.rustedIron);
      pushCol(outerLandX - 0.1, outerLandX + 0.1, gangZ - 1.55, gangZ + 1.55, mainDeckY - 0.2, mainDeckY + 1.8);

      // Horizontal Gangway Bridge crossing the water gap cleanly onto the cargo ship's parallel midbody deck!
      const gangX0 = Math.min(pierEdgeX - shipSide * 0.18, shipCenterX + pierFacingSign * (shipHalfBeam - 0.45));
      const gangX1 = Math.max(pierEdgeX - shipSide * 0.18, shipCenterX + pierFacingSign * (shipHalfBeam - 0.45));
      const gangW = gangX1 - gangX0;
      const gangMidX = (gangX0 + gangX1) * 0.5;
      addBox(gangW, 0.18, 2.8, gangMidX, mainDeckY - 0.09, gangZ, mats.weatheredWood, 6);
      pushStaticBoxCaster(activeStaticCasters, cx, cz, 0, gangMidX, mainDeckY - 0.14, gangZ, gangW, 0.2, 2.8);
      floors.push({ minX: gangX0 - 0.18, maxX: gangX1 + 0.18, minZ: gangZ - 1.4, maxZ: gangZ + 1.4, y: mainDeckY });
      for (const gs of [-1, 1] as const) {
        addBox(gangW, 1.0, 0.1, gangMidX, mainDeckY + 0.5, gangZ + gs * 1.36, mats.rustedIron);
        addBox(gangW, 0.07, 0.14, gangMidX, mainDeckY + 1.035, gangZ + gs * 1.36, mats.mahoganyWood);
        pushCol(gangX0, gangX1, gangZ + gs * 1.28, gangZ + gs * 1.46, mainDeckY - 0.2, mainDeckY + 1.9);
      }

      // --- C. STEEL CARGO HATCHES, DECK CARGO, TALL MASTS & BOOM DERRICKS ---
      const hatchHalfW = Math.min(houseHalfW - 0.35, shipHalfBeam - 2.55);
      const buildCargoHatch = (sCenter: number, hLen: number) => {
        const hw = hatchHalfW * 2;
        addShipBox(hw, 1.04, hLen, 0, mainDeckY + 0.52, sCenter, deckSteel, 8);
        addShipBox(hw - 0.22, 0.16, hLen - 0.22, 0, mainDeckY + 1.12, sCenter, mats.tarPaperRoof, 6);
        pushShipCol(-hatchHalfW - 0.1, hatchHalfW + 0.1, sCenter - hLen * 0.5 - 0.1, sCenter + hLen * 0.5 + 0.1, mainDeckY - 0.1, mainDeckY + 1.7);
        pushShipCaster(0, mainDeckY + 0.58, sCenter, hw, 1.16, hLen);

        // Lashed wooden crates sitting cleanly atop hatch cover (y = mainDeckY + 1.204+)
        if (rng() > 0.28) {
          addShipBox(1.35, 1.04, 1.25, -hatchHalfW * 0.42, mainDeckY + 1.724, sCenter - hLen * 0.15, mats.crateWood, 0, 0, 0.16, 0);
          addShipBox(1.05, 0.88, 1.05, hatchHalfW * 0.38, mainDeckY + 1.644, sCenter + hLen * 0.18, mats.crateWood, 0, 0, -0.24, 0);
        }
      };

      // Forward cargo well hatches (strictly >= 2.4m clear apron before Forecastle Stair & past Gangway!)
      const foreHatchStart = gangShipS + 2.3;
      const foreHatchEnd = foreWellEnd - 5.6;
      const foreAvail = foreHatchEnd - foreHatchStart;
      if (foreAvail >= 11.5) {
        buildCargoHatch(foreHatchStart + foreAvail * 0.27, Math.min(6.2, foreAvail * 0.36));
        buildCargoHatch(foreHatchStart + foreAvail * 0.74, Math.min(6.2, foreAvail * 0.36));
      } else if (foreAvail >= 3.2) {
        buildCargoHatch((foreHatchStart + foreHatchEnd) * 0.5, Math.min(5.8, foreAvail * 0.72));
      }

      // Aft cargo well hatch (strictly >= 2.4m clear apron before Poop Stair & aft of Deckhouse!)
      const aftHatchStart = -aftWellEnd + 5.4;
      const aftHatchEnd = -superHalfLen - 2.3;
      const aftAvail = aftHatchEnd - aftHatchStart;
      if (aftAvail >= 3.4) {
        buildCargoHatch((aftHatchStart + aftHatchEnd) * 0.5, Math.min(6.6, aftAvail * 0.68));
      }

      // Fore & Aft Tall Steel Cargo Masts + Yardarms + Angled Box Boom Derricks + Masthead Lamps
      const mastHeight = THREE.MathUtils.lerp(13.5, 18.5, shipSizeT);
      const foreMastS =
        foreAvail >= 3.2
          ? Math.min(foreWellEnd - 4.4, foreHatchStart + foreAvail * 0.5)
          : Math.min(foreWellEnd - 4.4, gangShipS + 2.5);
      const aftMastS = Math.max(-aftWellEnd + 4.4, -superHalfLen - 1.45);
      const mastSpots = [
        { s: foreMastS, boomDir: -1 },
        { s: aftMastS, boomDir: 1 },
      ];
      for (const ms of mastSpots) {
        const mz = toZ(ms.s);
        addCyl(0.24, 0.36, mastHeight, 6, shipCenterX, mainDeckY + mastHeight * 0.5, mz, deckSteel);
        // Steel cross-tree yardarm
        addBox(5.2, 0.18, 0.18, shipCenterX, mainDeckY + mastHeight * 0.68, mz, mats.rustedIron);
        // Twin angled steel box cargo boom derricks (12 tris each instead of 24-tri cylinders)
        for (const bs of [-1, 1] as const) {
          const boomLen = 9.2;
          const boomRotX = ms.boomDir * 0.72;
          const boomRotZ = -bs * 0.16;
          addShipBox(0.2, boomLen, 0.2, bs * 1.15, mainDeckY + 5.8, ms.s + ms.boomDir * 3.0, mats.rustedIron, 0, boomRotX, 0, boomRotZ);
        }
        // Glowing masthead lamp
        const mastLamp = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
        mastLamp.scale.setScalar(0.85);
        mastLamp.position.set(shipCenterX, mainDeckY + mastHeight + 0.3, mz);
        activeGroup.add(mastLamp);
        pushStaticPrismCaster(activeStaticCasters, shipMastOccluder, cx, cz, 0, shipCenterX, mainDeckY + mastHeight * 0.5, mz, 1, mastHeight / 15.0, 1);
        pushShipCol(-0.42, 0.42, ms.s - 0.42, ms.s + 0.42, mainDeckY, mainDeckY + 3.0);
        skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, shipCenterX, mz, 2.8, 2.8, mainDeckY + mastHeight + 2.0));
      }

      // --- D. RIVETED-STEEL MIDSHIPS DECKHOUSE, STAIR #1, BOAT DECK, FUNNEL & LIFEBOATS ---
      const houseW = houseHalfW * 2;
      const houseD = superHalfLen * 2;
      const boatDeckThick = 0.16;
      const houseWallH = boatDeckY - boatDeckThick - mainDeckY;
      // Deckhouse walls stop cleanly at boatDeckY - boatDeckThick (zero coplanar overlap with Boat Deck!)
      addShipBox(houseW, houseWallH, houseD, 0, mainDeckY + houseWallH * 0.5, 0, superSteel, 10);
      // Dark steel lower base rubbing-band along deckhouse perimeter
      addShipBox(houseW + 0.08, 0.32, houseD + 0.08, 0, mainDeckY + 0.16, 0, deckSteel, 8);
      // Warm lit brass-framed cabin windows along port & starboard riveted steel deckhouse walls (lightweight boxes!)
      for (const ps of [-1, 1] as const) {
        for (const frac of [-0.62, -0.21, 0.21, 0.62]) {
          const winS = superHalfLen * frac;
          addShipBox(0.06, 0.64, 0.64, ps * (houseHalfW + 0.03), mainDeckY + 1.55, winS, mats.agedBrass);
          addShipBox(0.08, 0.48, 0.48, ps * (houseHalfW + 0.05), mainDeckY + 1.55, winS, mats.windowWarmLit);
        }
      }
      pushShipCol(-houseHalfW - 0.08, houseHalfW + 0.08, -superHalfLen - 0.08, superHalfLen + 0.08, mainDeckY - 0.1, boatDeckY - 0.15);
      // Simple static shadow caster inset slightly below Boat Deck top (zero deck self-shadowing)
      pushShipCaster(0, mainDeckY + (boatDeckY - 0.12 - mainDeckY) * 0.5, 0, houseW, boatDeckY - 0.12 - mainDeckY, houseD);

      // Walkable Boat Deck slab (sitting cleanly atop deckhouse walls: boatDeckY - 0.16 .. boatDeckY)
      addShipBox(houseW + 0.24, boatDeckThick, houseD + 0.24, 0, boatDeckY - boatDeckThick * 0.5, 0, mats.weatheredWood, 10);
      addShipFloor(-houseHalfW, houseHalfW, -superHalfLen, superHalfLen, boatDeckY);

      // Exterior Companionway Stair #1: Main Deck -> Boat Deck (wide 1.92m flight along forward deckhouse wall!)
      const st1MinX = -2.4;
      const st1MaxX = 2.2;
      const st1S0 = superHalfLen + 0.06;
      const st1S1 = superHalfLen + 1.98; // 1.92m width -> >= 1.72m clear between deckhouse wall & outer rail!
      buildWalkableStair(
        {
          minX: shipCenterX + st1MinX,
          maxX: shipCenterX + st1MaxX,
          minZ: Math.min(toZ(st1S0), toZ(st1S1)),
          maxZ: Math.max(toZ(st1S0), toZ(st1S1)),
          axis: 'x',
          dir: 1, // climbs from -2.4 up to +2.2
          yLow: mainDeckY,
          yHigh: boatDeckY,
        },
        8,
        deckSteel,
        mats.rustedIron,
        bowDir === -1, // outer rail on forward side; inner side hugs deckhouse wall
        bowDir === 1,
        true
      );
      // Steel support frame under upper landing of Stair #1 + main-deck-only collider so player can't clip under high steps
      const st1LandX0 = st1MaxX;
      const st1LandX1 = Math.min(houseHalfW, st1MaxX + 2.05); // 2.05m wide arrival landing!
      const st1LandW = st1LandX1 - st1LandX0;
      const st1LandMidX = (st1LandX0 + st1LandX1) * 0.5;
      const st1MidS = (st1S0 + st1S1) * 0.5;
      const st1Depth = st1S1 - st1S0;
      addShipBox(st1LandW, 0.16, st1Depth, st1LandMidX, boatDeckY - 0.08, st1MidS, deckSteel, 4);
      pushShipCaster(st1LandMidX, boatDeckY - 0.12, st1MidS, st1LandW, 0.18, st1Depth);
      // Corner steel stanchion under arrival landing down to Main Deck
      addShipBox(0.14, boatDeckY - 0.16 - mainDeckY, 0.14, st1LandX1 - 0.1, (mainDeckY + boatDeckY - 0.16) * 0.5, st1S1 - 0.1, mats.rustedIron);
      // Main-deck-level collider under the upper half of Stair #1 (below y = mainDeckY + 1.45 so zero conflict on stairs!)
      pushShipCol(0.4, st1MaxX, st1S0, st1S1, mainDeckY - 0.1, mainDeckY + 1.45);
      addShipFloor(st1LandX0 - 0.12, st1LandX1, st1S0 - 0.25, st1S1, boatDeckY);
      // Guardrails on Stair #1 arrival landing (outer & starboard sides, completely open to Boat Deck on aft side!)
      addShipBox(st1LandW - 0.08, 1.0, 0.09, st1LandMidX, boatDeckY + 0.5, st1S1 - 0.05, mats.rustedIron);
      addShipBox(0.09, 1.0, st1Depth, st1LandX1 - 0.05, boatDeckY + 0.5, st1MidS, mats.rustedIron);
      pushShipCol(st1LandX0, st1LandX1 + 0.06, st1S1 - 0.12, st1S1 + 0.08, boatDeckY - 0.2, boatDeckY + 1.8);
      pushShipCol(st1LandX1 - 0.12, st1LandX1 + 0.08, st1S0, st1S1, boatDeckY - 0.2, boatDeckY + 1.8);

      // Boat Deck Perimeter Painted-Steel Bulwarks & Teak Railings (wide 1.95m open gate for Stair #1!)
      // Port & Starboard rails
      for (const bs of [-1, 1] as const) {
        addShipBox(0.12, 1.0, houseD, bs * (houseHalfW - 0.06), boatDeckY + 0.5, 0, superSteel, 8);
        addShipBox(0.18, 0.07, houseD, bs * (houseHalfW - 0.06), boatDeckY + 1.035, 0, mats.mahoganyWood);
        pushShipCol(bs * (houseHalfW - 0.14), bs * (houseHalfW + 0.08), -superHalfLen, superHalfLen, boatDeckY - 0.2, boatDeckY + 1.8);
      }
      // Aft rail (inset cleanly between port & starboard rails to prevent corner z-fighting)
      addShipBox(houseW - 0.28, 1.0, 0.12, 0, boatDeckY + 0.5, -superHalfLen + 0.06, superSteel, 8);
      addShipBox(houseW - 0.28, 0.07, 0.18, 0, boatDeckY + 1.035, -superHalfLen + 0.06, mats.mahoganyWood);
      pushShipCol(-houseHalfW, houseHalfW, -superHalfLen - 0.08, -superHalfLen + 0.14, boatDeckY - 0.2, boatDeckY + 1.8);
      // Forward rail (split cleanly around Stair #1 arrival gate st1LandX0 .. st1LandX1!)
      const fwdLeftStart = -houseHalfW + 0.14;
      const fwdLeftLen = st1LandX0 - fwdLeftStart;
      if (fwdLeftLen > 0.3) {
        addShipBox(fwdLeftLen, 1.0, 0.12, (fwdLeftStart + st1LandX0) * 0.5, boatDeckY + 0.5, superHalfLen - 0.06, superSteel, 8);
        addShipBox(fwdLeftLen, 0.07, 0.18, (fwdLeftStart + st1LandX0) * 0.5, boatDeckY + 1.035, superHalfLen - 0.06, mats.mahoganyWood);
        pushShipCol(-houseHalfW, st1LandX0 - 0.04, superHalfLen - 0.14, superHalfLen + 0.08, boatDeckY - 0.2, boatDeckY + 1.8);
      }
      const fwdRightEnd = houseHalfW - 0.14;
      if (fwdRightEnd - st1LandX1 > 0.3) {
        const fwdRightLen = fwdRightEnd - st1LandX1;
        addShipBox(fwdRightLen, 1.0, 0.12, (st1LandX1 + fwdRightEnd) * 0.5, boatDeckY + 0.5, superHalfLen - 0.06, superSteel, 8);
        addShipBox(fwdRightLen, 0.07, 0.18, (st1LandX1 + fwdRightEnd) * 0.5, boatDeckY + 1.035, superHalfLen - 0.06, mats.mahoganyWood);
        pushShipCol(st1LandX1 + 0.04, houseHalfW, superHalfLen - 0.14, superHalfLen + 0.08, boatDeckY - 0.2, boatDeckY + 1.8);
      }

      // Tall Raked Steel Smokestack Funnel (aft section of Boat Deck, >= 2.9m clear aft of Stair #2!)
      const funnelR = THREE.MathUtils.lerp(1.22, 1.68, shipSizeT);
      const funnelH = THREE.MathUtils.lerp(7.2, 9.8, shipSizeT);
      const funnelS = -superHalfLen * 0.64;
      const funnelZ = toZ(funnelS);
      // Riveted painted-steel boiler casing base (+ static shadow caster)
      addShipBox(funnelR * 2.15, 1.4, funnelR * 2.25, 0, boatDeckY + 0.7, funnelS, superSteel, 6);
      pushShipCaster(0, boatDeckY + 0.7, funnelS, funnelR * 2.15, 1.4, funnelR * 2.25);
      // Raked main steel funnel cylinder (10-seg) + black steel smoke-hood crown + box steam whistle pipe
      addCyl(funnelR * 0.94, funnelR, funnelH * 0.74, 10, shipCenterX, boatDeckY + 1.32 + funnelH * 0.37, funnelZ, funnelMat, -bowDir * 0.07, 0, 0);
      addCyl(funnelR * 0.91, funnelR * 0.94, funnelH * 0.26, 10, shipCenterX, boatDeckY + 1.32 + funnelH * 0.87, funnelZ - bowDir * 0.32, funnelTopBandMat, -bowDir * 0.07, 0, 0);
      addShipBox(0.18, funnelH * 0.82, 0.18, 0, boatDeckY + 1.32 + funnelH * 0.42, funnelS + funnelR + 0.14, mats.agedBrass, 0, -0.07, 0, 0);
      pushShipCol(-funnelR * 1.12, funnelR * 1.12, funnelS - funnelR * 1.18, funnelS + funnelR * 1.18, boatDeckY, boatDeckY + funnelH + 1.5);
      pushStaticPrismCaster(activeStaticCasters, shipFunnelOccluder, cx, cz, 0, shipCenterX, boatDeckY + 1.32 + funnelH * 0.5, funnelZ - bowDir * 0.16, funnelR / 1.5, funnelH / 8.0, funnelR / 1.5);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, shipCenterX, funnelZ, funnelR + 1.6, funnelR + 1.6, boatDeckY + funnelH + 2.5));

      // Pair of Compact 4-Station Tapered White Lifeboats suspended OUTBOARD on steel davits
      for (const ls of [-1, 1] as const) {
        const lbX = ls * (houseHalfW + 0.68);
        const lbLen = 4.6;
        const lbStations: SweptQuadStation[] = [-0.5, -0.2, 0.2, 0.5].map((f) => {
          const hw = Math.abs(f) > 0.3 ? 0.18 : 0.66;
          return {
            xRight: lbX * bowDir + hw,
            xLeft: lbX * bowDir - hw,
            yBot: boatDeckY + 1.06,
            yTop: boatDeckY + 1.84,
            s: funnelS + f * lbLen,
          };
        });
        addHullGeo(buildSweptQuadStrip(lbStations, 4.0, 2.0), superSteel);
        const coverStations: SweptQuadStation[] = lbStations.map((st) => ({
          xRight: st.xRight + 0.03,
          xLeft: st.xLeft - 0.03,
          yBot: boatDeckY + 1.84,
          yTop: boatDeckY + 1.98,
          s: st.s,
        }));
        addHullGeo(buildSweptQuadStrip(coverStations, 4.0, 2.0), mats.tarPaperRoof);
        for (const ds of [-1.85, 1.85]) {
          addShipBox(0.12, 2.1, 0.12, ls * (houseHalfW + 0.04), boatDeckY + 1.05, funnelS + ds, mats.rustedIron);
          addShipBox(0.76, 0.12, 0.12, ls * (houseHalfW + 0.36), boatDeckY + 2.08, funnelS + ds, mats.rustedIron);
        }
        pushShipCaster(lbX, boatDeckY + 1.52, funnelS, 1.32, 0.92, lbLen * 0.88);
      }

      // --- E. BRIDGE SUPPORT CABIN, STAIR #2 & WALKABLE NAVIGATING BRIDGE + WALK-IN WHEELHOUSE ---
      // Guaranteed >= 1.93m forward Boat Deck catwalk & >= 1.78m port/starboard Boat Deck catwalks on ALL ships!
      const bridgeMaxS = superHalfLen - 2.15;
      const bridgeD = Math.min(7.4, Math.max(5.5, superHalfLen * 0.65));
      const bridgeMinS = bridgeMaxS - bridgeD;
      const bridgeMidS = (bridgeMinS + bridgeMaxS) * 0.5;
      const bHouseHalfW = houseHalfW - 2.0;
      const bridgeDeckThick = 0.18;
      const bHouseWallH = bridgeDeckY - bridgeDeckThick - boatDeckY;

      // Riveted-steel Bridge Support Cabin on Boat Deck (stops cleanly below Bridge Deck slab!)
      addShipBox(bHouseHalfW * 2, bHouseWallH, bridgeD, 0, boatDeckY + bHouseWallH * 0.5, bridgeMidS, superSteel, 8);
      for (const ws of [-1, 1] as const) {
        addShipBox(0.08, 0.88, 1.1, ws * (bHouseHalfW + 0.04), boatDeckY + 1.58, bridgeMidS, mats.windowWarmLit);
        addShipBox(0.06, 0.98, 1.2, ws * (bHouseHalfW + 0.02), boatDeckY + 1.58, bridgeMidS, mats.agedBrass);
      }
      pushShipCol(-bHouseHalfW - 0.08, bHouseHalfW + 0.08, bridgeMinS - 0.08, bridgeMaxS + 0.08, boatDeckY - 0.1, bridgeDeckY - 0.15);
      pushShipCaster(0, boatDeckY + (bridgeDeckY - 0.12 - boatDeckY) * 0.5, bridgeMidS, bHouseHalfW * 2, bridgeDeckY - 0.12 - boatDeckY, bridgeD);

      // Exterior Companionway Stair #2: Boat Deck -> Navigating Bridge Deck (wide 1.88m flight along aft cabin wall!)
      // Compute wheelhouse half-width up front so Stair #2's 2.0m arrival gate ALWAYS clears the port wheelhouse wall!
      const whHalfW = Math.min(3.4, Math.max(2.12, bHouseHalfW * 0.88));
      const st2MinX = -(whHalfW + 0.15);
      const st2MaxX = st2MinX + 4.4;
      const st2S1 = bridgeMinS - 0.06;
      const st2S0 = bridgeMinS - 1.94; // 1.88m wide -> >= 1.70m clear inner width!
      buildWalkableStair(
        {
          minX: shipCenterX + st2MinX,
          maxX: shipCenterX + st2MaxX,
          minZ: Math.min(toZ(st2S0), toZ(st2S1)),
          maxZ: Math.max(toZ(st2S0), toZ(st2S1)),
          axis: 'x',
          dir: -1, // climbs from st2MaxX up to st2MinX (arriving directly onto open Port Bridge Wing!)
          yLow: boatDeckY,
          yHigh: bridgeDeckY,
        },
        8,
        deckSteel,
        mats.rustedIron,
        bowDir === 1,
        bowDir === -1,
        true
      );
      // Boat-deck-level safety collider under upper half of Stair #2 so player can't walk into sloped underside
      pushShipCol(st2MinX, st2MinX + 1.8, st2S0, st2S1, boatDeckY - 0.1, boatDeckY + 1.45);

      // Wide 2.0m Arrival Landing for Stair #2 onto open Port Bridge Wing (strictly outboard of Wheelhouse!)
      const st2LandX0 = st2MinX - 2.0;
      const st2LandX1 = st2MinX;
      const st2LandW = st2LandX1 - st2LandX0;
      const st2LandMidX = (st2LandX0 + st2LandX1) * 0.5;
      const st2MidS = (st2S0 + st2S1) * 0.5;
      const st2Depth = st2S1 - st2S0;
      addShipBox(st2LandW, 0.16, st2Depth, st2LandMidX, bridgeDeckY - 0.08, st2MidS, deckSteel, 4);
      pushShipCaster(st2LandMidX, bridgeDeckY - 0.12, st2MidS, st2LandW, 0.18, st2Depth);
      addShipFloor(st2LandX0, st2LandX1 + 0.12, st2S0, st2S1 + 0.25, bridgeDeckY);
      // Arrival landing guardrails (aft & port outer sides; completely open forward onto Port Bridge Wing!)
      addShipBox(st2LandW - 0.08, 1.0, 0.09, st2LandMidX, bridgeDeckY + 0.5, st2S0 + 0.05, mats.rustedIron);
      addShipBox(0.09, 1.0, st2Depth, st2LandX0 + 0.05, bridgeDeckY + 0.5, st2MidS, mats.rustedIron);
      pushShipCol(st2LandX0 - 0.06, st2LandX1, st2S0 - 0.08, st2S0 + 0.12, bridgeDeckY - 0.2, bridgeDeckY + 1.8);
      pushShipCol(st2LandX0 - 0.08, st2LandX0 + 0.12, st2S0, st2S1, bridgeDeckY - 0.2, bridgeDeckY + 1.8);

      // Full-Beam Walkable Navigating Bridge Deck & Open Bridge Wings!
      const bridgeWingHalfW = shipHalfBeam + 0.45;
      addShipBox(bridgeWingHalfW * 2, bridgeDeckThick, bridgeD + 0.2, 0, bridgeDeckY - bridgeDeckThick * 0.5, bridgeMidS, mats.weatheredWood, 8);
      addShipFloor(-bridgeWingHalfW + 0.2, bridgeWingHalfW - 0.2, bridgeMinS, bridgeMaxS, bridgeDeckY);
      pushShipCaster(0, bridgeDeckY - 0.14, bridgeMidS, bridgeWingHalfW * 2, 0.2, bridgeD + 0.2);

      // High steel support beams tucked cleanly ABOVE Boat Deck catwalk headroom (>= 2.15m clearance underneath!)
      const wingOverhang = bridgeWingHalfW - bHouseHalfW;
      for (const ws of [-1, 1] as const) {
        for (const ks of [bridgeMinS + 0.65, bridgeMaxS - 0.65]) {
          addShipBox(wingOverhang, 0.14, 0.18, ws * (bHouseHalfW + wingOverhang * 0.5), bridgeDeckY - 0.25, ks, mats.rustedIron);
        }
      }

      // Bridge Deck Painted-Steel Dodger Screens & Teak Railings (clean open 2.0m gate for Stair #2!)
      // Forward bridge dodger screen across full beam
      addShipBox(bridgeWingHalfW * 2, 1.04, 0.14, 0, bridgeDeckY + 0.52, bridgeMaxS, superSteel, 8);
      addShipBox(bridgeWingHalfW * 2 + 0.08, 0.08, 0.22, 0, bridgeDeckY + 1.08, bridgeMaxS, mats.mahoganyWood);
      pushShipCol(-bridgeWingHalfW, bridgeWingHalfW, bridgeMaxS - 0.14, bridgeMaxS + 0.14, bridgeDeckY - 0.2, bridgeDeckY + 1.9);
      pushShipCaster(0, bridgeDeckY + 0.52, bridgeMaxS, bridgeWingHalfW * 2, 1.06, 0.16);

      // Port & Starboard wing-end dodgers + red (port) & green (starboard) navigation sidelights + wing telegraphs
      for (const ws of [-1, 1] as const) {
        const wx = ws * (bridgeWingHalfW - 0.07);
        addShipBox(0.14, 1.04, bridgeD - 0.22, wx, bridgeDeckY + 0.52, bridgeMidS, superSteel, 6);
        addShipBox(0.22, 0.08, bridgeD - 0.16, wx, bridgeDeckY + 1.08, bridgeMidS, mats.mahoganyWood);
        pushShipCol(wx - 0.14, wx + 0.14, bridgeMinS, bridgeMaxS, bridgeDeckY - 0.2, bridgeDeckY + 1.9);
        pushShipCaster(wx, bridgeDeckY + 0.52, bridgeMidS, 0.16, 1.06, bridgeD - 0.2);

        // Navigation sidelight lamp box (port = red, starboard = green)
        const navMat = ws * bowDir < 0 ? redSigMat : greenSigMat;
        addShipBox(0.3, 0.4, 0.34, wx, bridgeDeckY + 1.32, bridgeMaxS - 0.25, mats.rustedIron);
        const navLamp = new THREE.Mesh(lampGlobeGeo, navMat);
        navLamp.scale.setScalar(0.55);
        navLamp.position.set(shipCenterX + wx, bridgeDeckY + 1.34, toZ(bridgeMaxS - 0.02));
        activeGroup.add(navLamp);

        // Lightweight brass wing engine-order telegraph stand (boxes instead of multi-seg cylinders)
        addShipBox(0.18, 1.02, 0.18, ws * (bridgeWingHalfW - 0.65), bridgeDeckY + 0.51, bridgeMaxS - 0.65, mats.agedBrass);
        addShipBox(0.28, 0.28, 0.12, ws * (bridgeWingHalfW - 0.65), bridgeDeckY + 1.12, bridgeMaxS - 0.65, mats.agedBrass);
      }

      // Aft Bridge Deck steel guardrail (split cleanly around Stair #2 arrival gate sx = st2LandX0 .. st2LandX1!)
      const aftLeftStart = -bridgeWingHalfW + 0.14;
      if (st2LandX0 - aftLeftStart > 0.3) {
        const len = st2LandX0 - aftLeftStart;
        addShipBox(len, 1.0, 0.12, (aftLeftStart + st2LandX0) * 0.5, bridgeDeckY + 0.5, bridgeMinS + 0.06, superSteel, 6);
        addShipBox(len, 0.07, 0.18, (aftLeftStart + st2LandX0) * 0.5, bridgeDeckY + 1.035, bridgeMinS + 0.06, mats.mahoganyWood);
        pushShipCol(-bridgeWingHalfW, st2LandX0 - 0.04, bridgeMinS - 0.1, bridgeMinS + 0.14, bridgeDeckY - 0.2, bridgeDeckY + 1.8);
      }
      const aftRightEnd = bridgeWingHalfW - 0.14;
      if (aftRightEnd - st2LandX1 > 0.3) {
        const len = aftRightEnd - st2LandX1;
        addShipBox(len, 1.0, 0.12, (st2LandX1 + aftRightEnd) * 0.5, bridgeDeckY + 0.5, bridgeMinS + 0.06, superSteel, 6);
        addShipBox(len, 0.07, 0.18, (st2LandX1 + aftRightEnd) * 0.5, bridgeDeckY + 1.035, bridgeMinS + 0.06, mats.mahoganyWood);
        pushShipCol(st2LandX1 + 0.04, bridgeWingHalfW, bridgeMinS - 0.1, bridgeMinS + 0.14, bridgeDeckY - 0.2, bridgeDeckY + 1.8);
      }

      // --- F. WALK-IN RIVETED-STEEL PILOTHOUSE / WHEELHOUSE ---
      // Positioned cleanly aft of a full-beam >= 1.72m open forward bridge catwalk, with wide 1.80m port/starboard doors!
      const whMinS = bridgeMinS + 0.32;
      const whMaxS = bridgeMaxS - 1.96; // Leaves >= 1.72m clear open forward bridge catwalk across entire beam!
      const whMidS = (whMinS + whMaxS) * 0.5;
      const whD = whMaxS - whMinS;
      const whH = wheelhouseRoofY - bridgeDeckY;
      const whWallT = 0.16;

      // 1. Solid riveted-steel aft wheelhouse wall (+ individual wall static shadow caster)
      addShipBox(whHalfW * 2, whH, whWallT, 0, bridgeDeckY + whH * 0.5, whMinS, superSteel, 8);
      pushShipCol(-whHalfW, whHalfW, whMinS - 0.1, whMinS + 0.1, bridgeDeckY - 0.1, wheelhouseRoofY);
      pushShipCaster(0, bridgeDeckY + whH * 0.5, whMinS, whHalfW * 2, whH, whWallT);

      // 2. Forward panoramic window sill wall + upper transom beam + teak window mullions (+ sill shadow caster)
      addShipBox(whHalfW * 2, 1.04, whWallT, 0, bridgeDeckY + 0.52, whMaxS, superSteel, 8);
      addShipBox(whHalfW * 2, 0.36, whWallT + 0.02, 0, wheelhouseRoofY - 0.18, whMaxS, superSteel, 8);
      pushShipCol(-whHalfW, whHalfW, whMaxS - 0.1, whMaxS + 0.1, bridgeDeckY - 0.1, wheelhouseRoofY);
      pushShipCaster(0, bridgeDeckY + 0.52, whMaxS, whHalfW * 2, 1.04, whWallT);
      const mullionH = whH - 1.4;
      for (const mx of [-whHalfW + 0.08, -whHalfW * 0.36, whHalfW * 0.36, whHalfW - 0.08]) {
        addShipBox(0.12, mullionH, 0.14, mx, bridgeDeckY + 1.04 + mullionH * 0.5, whMaxS, mats.mahoganyWood);
      }

      // 3. Port & Starboard riveted-steel side walls with wide 1.80m walk-in doorways (+ hollow wall casters!)
      const doorHalf = 0.9; // 1.80m clear doorway width!
      for (const ws of [-1, 1] as const) {
        const sxWall = ws * (whHalfW - whWallT * 0.5);
        const foreStart = whMidS + doorHalf;
        const foreEnd = whMaxS - whWallT * 0.5;
        const foreSeg = foreEnd - foreStart;
        if (foreSeg > 0.15) {
          addShipBox(whWallT, whH, foreSeg, sxWall, bridgeDeckY + whH * 0.5, foreStart + foreSeg * 0.5, superSteel, 6);
          pushShipCol(sxWall - 0.1, sxWall + 0.1, foreStart, whMaxS, bridgeDeckY - 0.1, wheelhouseRoofY);
          pushShipCaster(sxWall, bridgeDeckY + whH * 0.5, foreStart + foreSeg * 0.5, whWallT, whH, foreSeg);
        }
        const aftStart = whMinS + whWallT * 0.5;
        const aftEnd = whMidS - doorHalf;
        const aftSeg = aftEnd - aftStart;
        if (aftSeg > 0.15) {
          addShipBox(whWallT, whH, aftSeg, sxWall, bridgeDeckY + whH * 0.5, aftStart + aftSeg * 0.5, superSteel, 6);
          pushShipCol(sxWall - 0.1, sxWall + 0.1, whMinS, aftEnd, bridgeDeckY - 0.1, wheelhouseRoofY);
          pushShipCaster(sxWall, bridgeDeckY + whH * 0.5, aftStart + aftSeg * 0.5, whWallT, whH, aftSeg);
        }
        // Doorway transom header above walk-in entrance (bottom at bridgeDeckY + 2.27m -> generous headroom!)
        addShipBox(whWallT + 0.02, 0.38, doorHalf * 2, sxWall, wheelhouseRoofY - 0.19, whMidS, mats.mahoganyWood);
      }

      // 4. Overhanging steel wheelhouse roof + box signal mast (+ roof shadow caster so moonlight streams through windows!)
      addShipBox(whHalfW * 2 + 0.85, 0.2, whD + 0.95, 0, wheelhouseRoofY + 0.1, whMidS, deckSteel, 6);
      pushShipCaster(0, wheelhouseRoofY + 0.1, whMidS, whHalfW * 2 + 0.85, 0.22, whD + 0.95);
      addShipBox(0.14, 4.6, 0.14, 0, wheelhouseRoofY + 2.5, whMidS, mats.rustedIron);
      addShipBox(2.4, 0.08, 0.08, 0, wheelhouseRoofY + 3.7, whMidS, mats.rustedIron);

      // Walk-In Wheelhouse Interior Details (low-poly Helm Wheel, Compass Binnacle, Engine Telegraph & Chart Table!)
      const helmS = whMaxS - 0.82;
      addShipBox(0.32, 1.05, 0.34, 0, bridgeDeckY + 0.525, helmS, mats.mahoganyWood);
      const wheelRingGeo = new THREE.TorusGeometry(0.46, 0.045, 5, 10);
      activeTmpGeos.push(wheelRingGeo);
      const wheelRing = new THREE.Mesh(wheelRingGeo, mats.mahoganyWood);
      wheelRing.position.set(shipCenterX, bridgeDeckY + 1.18, toZ(helmS - 0.22));
      activeGroup.add(wheelRing);
      for (let sp = 0; sp < 2; sp++) {
        addShipBox(1.06, 0.04, 0.04, 0, bridgeDeckY + 1.18, helmS - 0.22, mats.agedBrass, 0, 0, 0, sp * Math.PI * 0.5);
      }
      // Brass compass binnacle right forward of helm (compact 6-sided brass column)
      addCyl(0.18, 0.22, 1.12, 6, shipCenterX, bridgeDeckY + 0.56, toZ(whMaxS - 0.4), mats.agedBrass);
      // Brass Engine-Order Telegraph beside the helm (box stand + lit dial)
      addShipBox(0.18, 1.06, 0.18, 0.82, bridgeDeckY + 0.53, helmS, mats.agedBrass);
      addShipBox(0.32, 0.32, 0.12, 0.82, bridgeDeckY + 1.18, helmS, mats.windowWarmLit);
      // Wooden Chart Table along aft wheelhouse wall with illuminated nautical chart
      addShipBox(1.85, 0.92, 0.68, -whHalfW * 0.32, bridgeDeckY + 0.46, whMinS + 0.44, mats.mahoganyWood);
      addShipBox(1.2, 0.02, 0.48, -whHalfW * 0.32, bridgeDeckY + 0.935, whMinS + 0.44, mats.letterParchment);
      const bridgeLamp = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
      bridgeLamp.scale.setScalar(0.5);
      bridgeLamp.position.set(shipCenterX, wheelhouseRoofY - 0.22, toZ(whMidS));
      activeGroup.add(bridgeLamp);

      // Warm interior wheelhouse light + main deck working light
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        shipCenterX,
        wheelhouseRoofY - 0.45,
        toZ(whMidS),
        0xffd288,
        16,
        18,
        1.5,
        rng() * Math.PI * 2,
        false
      );
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        shipCenterX,
        mainDeckY + 4.4,
        gangZ,
        0xffca7a,
        18,
        24,
        1.5,
        rng() * Math.PI * 2,
        false
      );
    }

    return {
      worldX: cx,
      worldZ: cz,
      minX: zoneMinX,
      maxX: zoneMaxX,
      minZ: zoneMinZ,
      maxZ: zoneMaxZ,
      floors,
      stairs,
    };
  }

  return {
    buildHarborPierAndVessels,
  };
}
