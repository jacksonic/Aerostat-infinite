import * as THREE from 'three';
import {
  BlueStationZone,
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
  RotatedFloorSlab,
  RotatedStairFlight,
  StaticOccluderRecord,
} from '../../types/world';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import {
  BLUE_CEIL_Y,
  BLUE_CENTER_SEG_BREAKS,
  BLUE_FLOOR_Y,
  BLUE_ISLAND_HALF_V,
  BLUE_MEZZ_Y,
  BLUE_PLAT_HALF_U,
  BLUE_RAIL_Y,
  BLUE_SIDE_BRIDGE_Y,
  BLUE_SIDE_PLAT_INNER_V,
  BLUE_SIDE_PLAT_OUTER_V,
  BLUE_TRACK_HALF_SEP,
  BLUE_TUNNEL_HALF_V,
  BLUE_UNION_ARC_CX,
  BLUE_UNION_ARC_CZ,
  BLUE_UNION_ARC_R,
  BLUE_UNION_INNER_GALLERY_R_MAX,
  BLUE_UNION_INNER_GALLERY_R_MIN,
  BLUE_UNION_ISLAND_R_MAX,
  BLUE_UNION_ISLAND_R_MIN,
  BLUE_UNION_OUTER_GALLERY_R_MAX,
  BLUE_UNION_OUTER_GALLERY_R_MIN,
  BLUE_UNION_PLAT_HALF_ANG,
  BLUE_UNION_VAULT_HALF_ANG,
  BlueTrackPoint,
  evalBlueCenterlinePoint,
  getBlueLineStationAtBlock,
  getBlueTunnelSlicesForBlock,
} from './blueLinePath';
import { createBlueLineEgyptianKit } from './blueLineEgyptian';
import {
  CityBuilderContext,
  DIAG_FLOOR_Y,
  DIAG_ROT_Y,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  localRotatedBoxToWorldOBB,
  localRotatedDirToWorld,
  localRotatedToWorldXZ,
  pushLightAnchor,
} from './shared';

// Union Station Red Island (-16.0) <-> Curved Blue Island (-24.0) Transfer Stair Coordinates
// Flight 1 sits cleanly inside Union's 45° Red Island (u ∈ [3.2..10.4], v ∈ [-1.75..+1.75])
export const UNION_BLUE_PIT_U_MIN = 3.2;
export const UNION_BLUE_PIT_U_MAX = 10.4;
export const UNION_BLUE_PIT_HALF_V = 1.78;
const UNION_BLUE_F1_U_TOP = 10.2;
const UNION_BLUE_F1_U_BOT = 3.4;
const UNION_BLUE_MID_Y = -20.0;
const UNION_BLUE_LANDING = { minX: -1.4, maxX: 4.0, minZ: 1.0, maxZ: 4.8 } as const;
// Narrowed to 2.20m width (z ∈ [2.2, 4.4]) so riders can easily walk around the stairs on Union's curved Blue Island
const UNION_BLUE_F2 = { minX: -7.8, maxX: -1.4, minZ: 2.2, maxZ: 4.4 } as const;

/**
 * Resolves exact walkable elevation inside Union Station's Curved Blue Line Vault (-24.0)
 * and the two-flight transfer staircase connecting Union's Red Island (-16.0) to it.
 */
export function getUnionBlueVaultGroundHeightAt(
  x: number,
  z: number,
  currentFootY: number
): number | null {
  if (currentFootY > -14.8) return null;

  const u = (x + z) * Math.SQRT1_2;
  const v = (-x + z) * Math.SQRT1_2;
  const minY = currentFootY - 3.2;
  const cutoff = currentFootY + 0.95;
  let bestY: number | null = null;
  const consider = (y: number) => {
    if (y >= minY && y <= cutoff && (bestY === null || y > bestY)) {
      bestY = y;
    }
  };

  // 1. Flight 1 (45° Red Island u = 10.2 -> 3.4, -16.0 -> -20.0)
  if (
    Math.abs(v) <= UNION_BLUE_PIT_HALF_V + 0.12 &&
    u >= UNION_BLUE_F1_U_BOT - 0.18 &&
    u <= UNION_BLUE_F1_U_TOP + 0.18
  ) {
    const t = THREE.MathUtils.clamp(
      (u - UNION_BLUE_F1_U_BOT) / (UNION_BLUE_F1_U_TOP - UNION_BLUE_F1_U_BOT),
      0,
      1
    );
    consider(THREE.MathUtils.lerp(UNION_BLUE_MID_Y, DIAG_FLOOR_Y, t));
  }

  // 2. Mid-Landing at y = -20.0 (encompasses full bottom width of Flight 1 and top of Flight 2)
  if (
    x >= UNION_BLUE_LANDING.minX - 0.18 &&
    x <= UNION_BLUE_LANDING.maxX + 0.18 &&
    z >= UNION_BLUE_LANDING.minZ - 0.18 &&
    z <= UNION_BLUE_LANDING.maxZ + 0.18
  ) {
    consider(UNION_BLUE_MID_Y);
  }

  // 3. Flight 2 (due West x = -1.4 -> -7.8, -20.0 -> -24.0)
  if (
    x >= UNION_BLUE_F2.minX - 0.18 &&
    x <= UNION_BLUE_F2.maxX + 0.18 &&
    z >= UNION_BLUE_F2.minZ - 0.02 &&
    z <= UNION_BLUE_F2.maxZ + 0.02
  ) {
    const t = THREE.MathUtils.clamp(
      (x - UNION_BLUE_F2.minX) / (UNION_BLUE_F2.maxX - UNION_BLUE_F2.minX),
      0,
      1
    );
    consider(THREE.MathUtils.lerp(BLUE_FLOOR_Y, UNION_BLUE_MID_Y, t));
  }

  // 4. Curved Blue Vault Platforms, Outside-Platform Service Stairs & Trackbed (polar coords around (0, -29.5))
  const dx = x - BLUE_UNION_ARC_CX;
  const dz = z - BLUE_UNION_ARC_CZ;
  const r = Math.hypot(dx, dz);
  const ang = Math.atan2(dx, dz); // 0 at south apex (0, +4.5), + east, - west
  const absAng = Math.abs(ang);
  if (absAng <= 1.08) {
    const inInnerGallery =
      r >= BLUE_UNION_INNER_GALLERY_R_MIN - 0.16 && r <= BLUE_UNION_INNER_GALLERY_R_MAX + 0.16;
    const inOuterGallery =
      r >= BLUE_UNION_OUTER_GALLERY_R_MIN - 0.16 && r <= BLUE_UNION_OUTER_GALLERY_R_MAX + 0.16;
    if (
      absAng <= BLUE_UNION_PLAT_HALF_ANG + 0.005 &&
      ((r >= BLUE_UNION_ISLAND_R_MIN - 0.16 && r <= BLUE_UNION_ISLAND_R_MAX + 0.16) ||
        inInnerGallery ||
        inOuterGallery)
    ) {
      consider(BLUE_FLOOR_Y);
    } else if (
      absAng > BLUE_UNION_PLAT_HALF_ANG + 0.005 &&
      absAng <= BLUE_UNION_VAULT_HALF_ANG + 0.01 &&
      ((r >= 25.25 && r <= BLUE_UNION_INNER_GALLERY_R_MAX + 0.12) ||
        (r >= BLUE_UNION_OUTER_GALLERY_R_MIN - 0.12 && r <= 42.75))
    ) {
      // Smooth 3-step tunnel service stairs stepping down from outside gallery platforms into NE/NW tunnels
      const stairEndAng = BLUE_UNION_PLAT_HALF_ANG + (BLUE_UNION_VAULT_HALF_ANG - BLUE_UNION_PLAT_HALF_ANG) * 0.80;
      const tStep = THREE.MathUtils.clamp(
        (absAng - BLUE_UNION_PLAT_HALF_ANG) / (stairEndAng - BLUE_UNION_PLAT_HALF_ANG),
        0,
        1
      );
      consider(THREE.MathUtils.lerp(BLUE_FLOOR_Y, BLUE_RAIL_Y - 0.16, tStep));
    } else if (r >= BLUE_UNION_INNER_GALLERY_R_MIN - 0.2 && r <= BLUE_UNION_OUTER_GALLERY_R_MAX + 0.2) {
      consider(BLUE_RAIL_Y - 0.16);
    }
  }

  return bestY;
}

/**
 * Resolves exact walkable elevation inside any intermediate Blue Line station (-24.0)
 * and its transfer stairwell connecting the Green Line north platform (-6.0).
 * Uses a strict vertical proximity band so lower Blue Line levels NEVER create holes
 * in the Green Line platform above (-6.0).
 */
export function getBlueStationGroundHeightAt(
  bs: BlueStationZone,
  x: number,
  z: number,
  currentFootY: number
): number | null {
  if (currentFootY > -4.8) return null;
  const lx = x - bs.worldX;
  const lz = z - bs.worldZ;
  if (Math.abs(lx) > 36 || Math.abs(lz) > 36) return null;

  const minY = currentFootY - 3.2;
  const cutoff = currentFootY + 0.95;
  let bestY: number | null = null;
  const consider = (y: number) => {
    if (y >= minY && y <= cutoff && (bestY === null || y > bestY)) {
      bestY = y;
    }
  };

  // On Green Line platform level (-6.0), ONLY Flight 1 pit (lx ∈ [-16.6, -9.6], lz ∈ [-10.5, -7.1])
  // should engage; everywhere else returns null so Green Line floor stays 100% solid.
  if (currentFootY >= -7.8) {
    const f1 = bs.transferStairs[0];
    if (
      f1 &&
      lx >= f1.minX - 0.15 &&
      lx <= f1.maxX + 0.15 &&
      lz >= f1.minZ - 0.15 &&
      lz <= f1.maxZ + 0.15
    ) {
      const span = f1.maxX - f1.minX;
      const rawT = THREE.MathUtils.clamp((lx - f1.minX) / span, 0, 1);
      const t = f1.dir === 1 ? rawT : 1 - rawT;
      consider(THREE.MathUtils.lerp(f1.yLow, f1.yHigh, t));
    }
    return bestY;
  }

  // Block-local transfer stairs & Landing 1 (-6.0 -> -10.5 -> -15.0)
  for (let i = 0; i < bs.transferStairs.length; i++) {
    const st = bs.transferStairs[i];
    if (
      lx >= st.minX - 0.18 &&
      lx <= st.maxX + 0.18 &&
      lz >= st.minZ - 0.18 &&
      lz <= st.maxZ + 0.18
    ) {
      const span = st.axis === 'x' ? st.maxX - st.minX : st.maxZ - st.minZ;
      const coord = st.axis === 'x' ? lx - st.minX : lz - st.minZ;
      const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
      const t = st.dir === 1 ? rawT : 1 - rawT;
      consider(THREE.MathUtils.lerp(st.yLow, st.yHigh, t));
    }
  }
  for (let i = 0; i < bs.transferFloors.length; i++) {
    const fl = bs.transferFloors[i];
    if (
      lx >= fl.minX - 0.18 &&
      lx <= fl.maxX + 0.18 &&
      lz >= fl.minZ - 0.18 &&
      lz <= fl.maxZ + 0.18
    ) {
      consider(fl.y);
    }
  }

  // Station-rotated (u, v) coordinates (local +X rotated by trackYaw aligns with (cos, -sin))
  const cos = Math.cos(bs.trackYaw);
  const sin = Math.sin(bs.trackYaw);
  const u = lx * cos - lz * sin;
  const v = lx * sin + lz * cos;

  for (let i = 0; i < bs.stairs.length; i++) {
    const st = bs.stairs[i];
    const padU = st.axis === 'u' ? 0.18 : 0.02;
    const padV = st.axis === 'v' ? 0.18 : 0.02;
    if (
      u >= st.minU - padU &&
      u <= st.maxU + padU &&
      v >= st.minV - padV &&
      v <= st.maxV + padV
    ) {
      const span = st.axis === 'u' ? st.maxU - st.minU : st.maxV - st.minV;
      const coord = st.axis === 'u' ? u - st.minU : v - st.minV;
      const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
      const t = st.dir === 1 ? rawT : 1 - rawT;
      consider(THREE.MathUtils.lerp(st.yLow, st.yHigh, t));
    }
  }
  for (let i = 0; i < bs.floors.length; i++) {
    const fl = bs.floors[i];
    if (
      u >= fl.minU - 0.18 &&
      u <= fl.maxU + 0.18 &&
      v >= fl.minV - 0.18 &&
      v <= fl.maxV + 0.18
    ) {
      consider(fl.y);
    }
  }

  // Trackbed fallback inside station hall & tunnel service-door exits (-25.18)
  if (
    currentFootY < -21.5 &&
    Math.abs(u) <= BLUE_PLAT_HALF_U + 4.5 &&
    Math.abs(v) <= BLUE_SIDE_PLAT_OUTER_V
  ) {
    consider(BLUE_RAIL_Y - 0.16);
  }

  return bestY;
}

export interface BlueLineBuilder {
  attachBlueLineTunnel: (rec: CityBlockRecord, rng: () => number) => void;
  attachBlueLineStation: (rec: CityBlockRecord, rng: () => number) => void;
  buildUnionBlueVault: (
    cx: number,
    cz: number,
    undergroundGroup: THREE.Group,
    colliders: CollisionBox[],
    lightAnchors: LightAnchor[],
    undergroundLights: ConeLightData[],
    undergroundOccluders?: StaticOccluderRecord[]
  ) => void;
}

export function createBlueLineBuilder(ctx: CityBuilderContext): BlueLineBuilder {
  const { mats, regGeo, regMat, blueSigMat, pushStaticBoxCaster } = ctx;
  const egypt = createBlueLineEgyptianKit(ctx);

  // Shared bulb geometries reused across all Blue Line tunnel columns
  const tunnelSconceBulbGeo = regGeo(new THREE.SphereGeometry(0.14, 7, 6));
  const tunnelBeaconBulbGeo = regGeo(new THREE.SphereGeometry(0.10, 6, 6));

  // Royal sapphire-blue ceramic mosaic accent material for Blue Line walls, ribs & trim
  const blueMosaicMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x164a94,
      roughness: 0.36,
      metalness: 0.18,
    })
  );
  const blueDarkTrimMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b2144,
      roughness: 0.44,
      metalness: 0.28,
    })
  );
  const serviceDoorMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x263340,
      roughness: 0.50,
      metalness: 0.62,
    })
  );
  const serviceSignMat = mats.createBlueLineSignMaterial('SERVICE · TUNNEL');

  /**
   * Adds authentic sloped Art Deco aged-brass handrails, dark-navy mid-rails, sloped stringers,
   * vertical top/bottom newel posts, and evenly spaced baluster spindles along any straight flight.
   */
  const addSlopedStairRailings = (
    parent: THREE.Object3D,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    x0: number,
    z0: number,
    y0: number,
    x1: number,
    z1: number,
    y1: number,
    width: number,
    axis: 'x' | 'z',
    sides: readonly (-1 | 1)[] = [-1, 1]
  ) => {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const dy = y1 - y0;
    const run = axis === 'x' ? Math.abs(dx) : Math.abs(dz);
    const slopeLen = Math.hypot(run, dy) + 0.16;
    const midX = (x0 + x1) * 0.5;
    const midZ = (z0 + z1) * 0.5;
    const midY = (y0 + y1) * 0.5;
    const halfOff = width * 0.5 + 0.065;
    const balCount = Math.max(3, Math.round(run / 0.85));

    const sgnX = dx >= 0 ? 1 : -1;
    const angZ = Math.atan2(dy * sgnX, Math.max(0.01, Math.abs(dx)));
    const sgnZ = dz >= 0 ? 1 : -1;
    const angX = Math.atan2(-dy * sgnZ, Math.max(0.01, Math.abs(dz)));

    const railGeo = regTmp(
      axis === 'x'
        ? new THREE.BoxGeometry(slopeLen, 0.08, 0.10)
        : new THREE.BoxGeometry(0.10, 0.08, slopeLen)
    );
    const midBarGeo = regTmp(
      axis === 'x'
        ? new THREE.BoxGeometry(slopeLen, 0.05, 0.07)
        : new THREE.BoxGeometry(0.07, 0.05, slopeLen)
    );
    const stringerGeo = regTmp(
      axis === 'x'
        ? new THREE.BoxGeometry(slopeLen, 0.24, 0.10)
        : new THREE.BoxGeometry(0.10, 0.24, slopeLen)
    );
    const postGeo = regTmp(new THREE.BoxGeometry(0.12, 1.06, 0.12));
    const capGeo = regTmp(new THREE.BoxGeometry(0.16, 0.07, 0.16));
    const balGeo = regTmp(new THREE.BoxGeometry(0.05, 0.96, 0.05));

    for (let si = 0; si < sides.length; si++) {
      const side = sides[si];
      const rx = axis === 'x' ? midX : midX + side * halfOff;
      const rz = axis === 'x' ? midZ + side * halfOff : midZ;

      const handrail = new THREE.Mesh(railGeo, mats.agedBrass);
      handrail.position.set(rx, midY + 1.00, rz);
      if (axis === 'x') handrail.rotation.z = angZ;
      else handrail.rotation.x = angX;

      const midBar = new THREE.Mesh(midBarGeo, blueDarkTrimMat);
      midBar.position.set(rx, midY + 0.56, rz);
      if (axis === 'x') midBar.rotation.z = angZ;
      else midBar.rotation.x = angX;

      const stringer = new THREE.Mesh(stringerGeo, blueDarkTrimMat);
      stringer.position.set(rx, midY - 0.02, rz);
      if (axis === 'x') stringer.rotation.z = angZ;
      else stringer.rotation.x = angX;

      parent.add(handrail, midBar, stringer);

      // Top & bottom square Art Deco newel posts + brass caps
      for (const endT of [0, 1]) {
        const px = axis === 'x' ? x0 + dx * endT : x0 + side * halfOff;
        const pz = axis === 'x' ? z0 + side * halfOff : z0 + dz * endT;
        const py = y0 + dy * endT;
        const post = new THREE.Mesh(postGeo, blueDarkTrimMat);
        post.position.set(px, py + 0.52, pz);
        const cap = new THREE.Mesh(capGeo, mats.agedBrass);
        cap.position.set(px, py + 1.06, pz);
        parent.add(post, cap);
      }

      // Evenly spaced vertical baluster spindles along the flight
      for (let bi = 1; bi < balCount; bi++) {
        const bt = bi / balCount;
        const bx = axis === 'x' ? x0 + dx * bt : x0 + side * halfOff;
        const bz = axis === 'x' ? z0 + side * halfOff : z0 + dz * bt;
        const by = y0 + dy * bt;
        const bal = new THREE.Mesh(balGeo, mats.rustedIron);
        bal.position.set(bx, by + 0.50, bz);
        parent.add(bal);
      }
    }
  };

  /**
   * Builds sloped stepped side-rail colliders (keeping platform headroom completely open under
   * the upper span while sealing the full stair down to the bottom step) plus a solid carved
   * Egyptian basalt under-stair bulkhead & stepped colliders where headroom drops below 2.25m,
   * preventing riders from passing through the steps or becoming trapped underneath.
   */
  const addPlatformStairEnclosureAndColliders = (opts: {
    parent: THREE.Object3D;
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T;
    colliders: CollisionBox[];
    casters: StaticShadowCaster[];
    cx: number;
    cz: number;
    yaw: number;
    uTop: number;
    uBot: number;
    vCenter: number;
    yHigh: number;
    yLow: number;
    stairW: number;
    railSides: readonly (-1 | 1)[];
  }) => {
    const {
      parent,
      regTmp,
      colliders,
      casters,
      cx,
      cz,
      yaw,
      uTop,
      uBot,
      vCenter,
      yHigh,
      yLow,
      stairW,
      railSides,
    } = opts;

    const runLen = Math.abs(uBot - uTop);
    const rise = yHigh - yLow;
    if (runLen <= 0.1 || rise <= 0.1) return;

    const uAtT = (t: number) => THREE.MathUtils.lerp(uTop, uBot, t);
    const yAtT = (t: number) => THREE.MathUtils.lerp(yHigh, yLow, t);
    const pushCol = (u: number, v: number, halfU: number, halfV: number, maxY: number, minY: number) => {
      if (Math.abs(yaw) < 1e-6) {
        colliders.push(localBoxToWorldAABB(cx, cz, 0, u, v, halfU, halfV, maxY, minY));
      } else {
        colliders.push(localRotatedBoxToWorldOBB(cx, cz, yaw, u, v, halfU, halfV, maxY, minY));
      }
    };
    const pushCaster = (u: number, ly: number, v: number, w: number, h: number, d: number) => {
      const [wx, wz] = Math.abs(yaw) < 1e-6 ? [cx + u, cz + v] : localRotatedToWorldXZ(u, v, cx, cz, yaw);
      pushStaticBoxCaster(casters, wx, wz, 0, 0, ly, 0, w, h, d, 0, yaw, 0);
    };

    // 1. Stepped sloped side-rail colliders spanning 100% of [uTop, uBot], split cleanly at tHead
    //    so overhead headroom stays 100% open up to the exact rear face of the basalt bulkhead,
    //    while the lower span seals flush to the floor all the way down to uBot.
    const tHead = THREE.MathUtils.clamp((yHigh - (yLow + 2.25)) / rise, 0, 1);
    const addRailSpan = (tStart: number, tEnd: number, sealToFloor: boolean) => {
      const spanLen = Math.abs(uAtT(tEnd) - uAtT(tStart));
      if (spanLen <= 0.05) return;
      const segs = Math.max(2, Math.ceil(spanLen / 1.4));
      for (let k = 0; k < segs; k++) {
        const t0 = THREE.MathUtils.lerp(tStart, tEnd, k / segs);
        const t1 = THREE.MathUtils.lerp(tStart, tEnd, (k + 1) / segs);
        const u0 = uAtT(t0);
        const u1 = uAtT(t1);
        const segMidU = (u0 + u1) * 0.5;
        const segHalfU = Math.abs(u1 - u0) * 0.5 + 0.04;
        const segYHigh = yAtT(t0);
        const segYLow = yAtT(t1);
        const segMinY = sealToFloor ? yLow - 0.10 : segYLow - 0.10;
        const segMaxY = segYHigh + 1.15;
        for (let ri = 0; ri < railSides.length; ri++) {
          const s = railSides[ri];
          const vRail = vCenter + s * (stairW * 0.5 + 0.10);
          pushCol(segMidU, vRail, segHalfU, 0.10, segMaxY, segMinY);
        }
      }
    };
    addRailSpan(0, tHead, false);
    addRailSpan(tHead, 1, true);

    // 2. Carved Egyptian basalt under-stair enclosure & stepped solid colliders where headroom < 2.25m
    const tToe = THREE.MathUtils.clamp((yHigh - (yLow + 0.18)) / rise, tHead, 1);
    if (tToe > tHead + 0.01) {
      const bulkW = Math.max(0.4, stairW - 0.08); // slightly recessed inside side rails (zero coplanars)
      const bulkSteps = 7;
      for (let bi = 0; bi < bulkSteps; bi++) {
        const ta = THREE.MathUtils.lerp(tHead, tToe, bi / bulkSteps);
        const tb = THREE.MathUtils.lerp(tHead, tToe, (bi + 1) / bulkSteps);
        const ua = uAtT(ta);
        const ub = uAtT(tb);
        const topY = yAtT(tb) - 0.12;
        const h = topY - (yLow - 0.02);
        if (h <= 0.10) continue;
        const lenU = Math.abs(ub - ua) + 0.02;
        const midU = (ua + ub) * 0.5;
        const sliceW = bulkW - (bi % 2) * 0.012;
        const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(lenU, h, sliceW), lenU, h, sliceW, 6));
        const m = new THREE.Mesh(geo, egypt.basaltMat);
        m.position.set(midU, yLow - 0.02 + h * 0.5, vCenter);
        m.receiveShadow = true;
        parent.add(m);
        if (bi < 4) {
          pushCaster(midU, yLow - 0.02 + h * 0.5, vCenter, lenU, h, sliceW);
        }
      }

      // Gilded Egyptian plinth trim framing the vertical rear face of the under-stair bulkhead
      const uBack = uAtT(tHead);
      const backDir = uTop < uBot ? -1 : 1;
      const backH = Math.max(0.4, yAtT(tHead) - 0.16 - yLow);
      const trimGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.06, 0.10, bulkW + 0.06), 0.06, 0.10, bulkW + 0.06, 4));
      const trimTop = new THREE.Mesh(trimGeo, egypt.goldMat);
      trimTop.position.set(uBack + backDir * 0.03, yLow + backH - 0.05, vCenter);
      trimTop.receiveShadow = true;
      const trimBase = new THREE.Mesh(trimGeo, egypt.goldMat);
      trimBase.position.set(uBack + backDir * 0.03, yLow + 0.06, vCenter);
      trimBase.receiveShadow = true;
      parent.add(trimTop, trimBase);

      // Stepped solid under-stair colliders: maxY = yb - 0.18 clears uphill stair walkers (r*slope <= 0.38)
      // while remaining strictly > yLow + 0.38 to block platform players from walking under the low steps.
      const tColStop = THREE.MathUtils.clamp((yHigh - (yLow + 0.65)) / rise, tHead, 1);
      if (tColStop > tHead + 0.005) {
        const colSlices = 6;
        const halfV = stairW * 0.5 + 0.04;
        for (let ci = 0; ci < colSlices; ci++) {
          const ta = THREE.MathUtils.lerp(tHead, tColStop, ci / colSlices);
          const tb = THREE.MathUtils.lerp(tHead, tColStop, (ci + 1) / colSlices);
          const ua = uAtT(ta);
          const ub = uAtT(tb);
          const midU = (ua + ub) * 0.5;
          const halfU = Math.abs(ub - ua) * 0.5 + 0.04;
          const maxY = yAtT(tb) - 0.18;
          if (maxY > yLow + 0.40) {
            pushCol(midU, vCenter, halfU, halfV, maxY, yLow - 0.10);
          }
        }
      }
    }
  };

  const ensureUndergroundGroup = (rec: CityBlockRecord): THREE.Group => {
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      ug.visible = false;
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }
    return rec.undergroundGroup;
  };

  const makeBlueConeLight = (
    id: string,
    wx: number,
    wy: number,
    wz: number,
    dx: number,
    dy: number,
    dz: number,
    innerAng: number,
    outerAng: number,
    range: number,
    color = 0xc8deff,
    intensity = 0.85
  ): ConeLightData => ({
    id,
    origin: new THREE.Vector3(wx, wy, wz),
    direction: new THREE.Vector3(dx, dy, dz).normalize(),
    cosInner: Math.cos(innerAng),
    cosOuter: Math.cos(outerAng),
    sinOuter: Math.sin(outerAng),
    range,
    color,
    intensity,
    isUnderground: true,
  });

  // ===========================================================================
  // 1. CURVED / STRAIGHT BLUE LINE SUBTERRANEAN TUNNELS (watertight swept prisms!)
  // ===========================================================================
  const _pt0: BlueTrackPoint = { x: 0, z: 0, tx: 0, tz: 0, nx: 0, nz: 0, curvature: 0 };

  interface BlueSweptRing {
    x: number; // block-local X (pt.x - cx)
    z: number; // block-local Z (pt.z - cz)
    nx: number;
    nz: number;
    s: number; // world arc length for seamless cross-block UVs
  }

  /**
   * Builds a smooth watertight swept prism along Blue Line centerline rings.
   * Basis (T, U, N) is right-handed (T x U = +N, N x T = +U), so every quad has exact outward CCW normals.
   * Internal start/end caps are omitted so adjacent tunnel blocks meet edge-to-edge with zero seams or z-fighting.
   */
  const buildBlueSweptPrism = (
    rings: readonly BlueSweptRing[],
    v0: number,
    v1: number,
    y0: number,
    y1: number,
    uvScale = 10
  ): THREE.BufferGeometry => {
    const segCount = rings.length - 1;
    const positions: number[] = [];
    const uvs: number[] = [];
    const vW = Math.abs(v1 - v0) / uvScale;
    const vH = Math.abs(y1 - y0) / uvScale;

    const pushQuad = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cxQ: number,
      cyQ: number,
      czQ: number,
      dx: number,
      dy: number,
      dz: number,
      ua: number,
      va: number,
      ub: number,
      vb: number,
      uc: number,
      vc: number,
      ud: number,
      vd: number
    ) => {
      positions.push(ax, ay, az, bx, by, bz, cxQ, cyQ, czQ);
      positions.push(ax, ay, az, cxQ, cyQ, czQ, dx, dy, dz);
      uvs.push(ua, va, ub, vb, uc, vc, ua, va, uc, vc, ud, vd);
    };

    for (let i = 0; i < segCount; i++) {
      const a = rings[i];
      const b = rings[i + 1];
      const u0 = a.s / uvScale;
      const u1 = b.s / uvScale;

      const a0x = a.x + a.nx * v0;
      const a0z = a.z + a.nz * v0;
      const a1x = a.x + a.nx * v1;
      const a1z = a.z + a.nz * v1;
      const b0x = b.x + b.nx * v0;
      const b0z = b.z + b.nz * v0;
      const b1x = b.x + b.nx * v1;
      const b1z = b.z + b.nz * v1;

      // Top face (+Y)
      pushQuad(a0x, y1, a0z, a1x, y1, a1z, b1x, y1, b1z, b0x, y1, b0z, u0, 0, u0, vW, u1, vW, u1, 0);
      // Bottom face (-Y)
      pushQuad(a0x, y0, a0z, b0x, y0, b0z, b1x, y0, b1z, a1x, y0, a1z, u0, 0, u1, 0, u1, vW, u0, vW);
      // Outer face (+N at v1)
      pushQuad(a1x, y0, a1z, b1x, y0, b1z, b1x, y1, b1z, a1x, y1, a1z, u0, 0, u1, 0, u1, vH, u0, vH);
      // Inner face (-N at v0)
      pushQuad(a0x, y0, a0z, a0x, y1, a0z, b0x, y1, b0z, b0x, y0, b0z, u0, 0, u0, vH, u1, vH, u1, 0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  };

  interface BlueTiePlacement {
    x: number;
    y: number;
    z: number;
    cosYaw: number;
    sinYaw: number;
  }

  /**
   * Builds all wooden cross-ties (0.24 × 0.10 × 2.45m) directly into a single BufferGeometry
   * without creating per-tie THREE.Group/BoxGeometry/Mesh objects or running mergeGeometries.
   */
  const buildBlueTiesGeometry = (ties: readonly BlueTiePlacement[]): THREE.BufferGeometry => {
    const count = ties.length;
    const vertsPerTie = 36; // 6 faces * 2 triangles * 3 vertices
    const positions = new Float32Array(count * vertsPerTie * 3);
    const normals = new Float32Array(count * vertsPerTie * 3);
    const uvs = new Float32Array(count * vertsPerTie * 2);

    const hx = 0.12;
    const hy = 0.05;
    const hz = 1.225;
    const uW = 0.24 / 4;
    const uH = 0.10 / 4;
    const uD = 2.45 / 4;

    let vp = 0;
    let vu = 0;
    const pushTri = (
      ax: number, ay: number, az: number, au: number, av: number,
      bx: number, by: number, bz: number, bu: number, bv: number,
      cx: number, cy: number, cz: number, cu: number, cv: number,
      nx: number, ny: number, nz: number
    ) => {
      positions[vp] = ax; positions[vp + 1] = ay; positions[vp + 2] = az;
      normals[vp] = nx; normals[vp + 1] = ny; normals[vp + 2] = nz;
      positions[vp + 3] = bx; positions[vp + 4] = by; positions[vp + 5] = bz;
      normals[vp + 3] = nx; normals[vp + 4] = ny; normals[vp + 5] = nz;
      positions[vp + 6] = cx; positions[vp + 7] = cy; positions[vp + 8] = cz;
      normals[vp + 6] = nx; normals[vp + 7] = ny; normals[vp + 8] = nz;
      vp += 9;
      uvs[vu] = au; uvs[vu + 1] = av;
      uvs[vu + 2] = bu; uvs[vu + 3] = bv;
      uvs[vu + 4] = cu; uvs[vu + 5] = cv;
      vu += 6;
    };

    const pushQuad = (
      p0x: number, p0y: number, p0z: number, u0: number, v0: number,
      p1x: number, p1y: number, p1z: number, u1: number, v1: number,
      p2x: number, p2y: number, p2z: number, u2: number, v2: number,
      p3x: number, p3y: number, p3z: number, u3: number, v3: number,
      nx: number, ny: number, nz: number
    ) => {
      pushTri(p0x, p0y, p0z, u0, v0, p1x, p1y, p1z, u1, v1, p2x, p2y, p2z, u2, v2, nx, ny, nz);
      pushTri(p0x, p0y, p0z, u0, v0, p2x, p2y, p2z, u2, v2, p3x, p3y, p3z, u3, v3, nx, ny, nz);
    };

    for (let i = 0; i < count; i++) {
      const t = ties[i];
      const ux = t.cosYaw;
      const uz = -t.sinYaw;
      const wx = t.sinYaw;
      const wz = t.cosYaw;
      const dux = ux * hx;
      const duz = uz * hx;
      const dwx = wx * hz;
      const dwz = wz * hz;

      const y0 = t.y - hy;
      const y1 = t.y + hy;
      // 4 XZ corners: nn=(-u,-w), pn=(+u,-w), pp=(+u,+w), np=(-u,+w)
      const nnx = t.x - dux - dwx; const nnz = t.z - duz - dwz;
      const pnx = t.x + dux - dwx; const pnz = t.z + duz - dwz;
      const ppx = t.x + dux + dwx; const ppz = t.z + duz + dwz;
      const npx = t.x - dux + dwx; const npz = t.z - duz + dwz;

      // +Y top
      pushQuad(npx, y1, npz, 0, 0, ppx, y1, ppz, uW, 0, pnx, y1, pnz, uW, uD, nnx, y1, nnz, 0, uD, 0, 1, 0);
      // -Y bottom
      pushQuad(nnx, y0, nnz, 0, 0, pnx, y0, pnz, uW, 0, ppx, y0, ppz, uW, uD, npx, y0, npz, 0, uD, 0, -1, 0);
      // +X front
      pushQuad(ppx, y0, ppz, 0, 0, pnx, y0, pnz, uD, 0, pnx, y1, pnz, uD, uH, ppx, y1, ppz, 0, uH, ux, 0, uz);
      // -X back
      pushQuad(nnx, y0, nnz, 0, 0, npx, y0, npz, uD, 0, npx, y1, npz, uD, uH, nnx, y1, nnz, 0, uH, -ux, 0, -uz);
      // +Z right
      pushQuad(npx, y0, npz, 0, 0, ppx, y0, ppz, uW, 0, ppx, y1, ppz, uW, uH, npx, y1, npz, 0, uH, wx, 0, wz);
      // -Z left
      pushQuad(pnx, y0, pnz, 0, 0, nnx, y0, nnz, uW, 0, nnx, y1, nnz, uW, uH, pnx, y1, pnz, 0, uH, -wx, 0, -wz);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return geo;
  };

  function attachBlueLineTunnel(rec: CityBlockRecord, rng: () => number): void {
    const slices = getBlueTunnelSlicesForBlock(rec.bx, rec.bz);
    if (!slices || slices.length === 0) return;

    const ug = ensureUndergroundGroup(rec);
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addLocalBox = (
      parent: THREE.Object3D,
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      uvScale = 10
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, ly, lz);
      m.receiveShadow = true;
      parent.add(m);
    };

    const addSweptMesh = (
      rings: readonly BlueSweptRing[],
      mat: THREE.Material,
      v0: number,
      v1: number,
      y0: number,
      y1: number,
      uvScale = 10
    ) => {
      const geo = regTmp(buildBlueSweptPrism(rings, v0, v1, y0, y1, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = true;
      bakeGroup.add(m);
    };

    if (!rec.tunnelLights) rec.tunnelLights = [];
    const wallH = BLUE_CEIL_Y - (BLUE_RAIL_Y - 0.30); // ~6.47m
    const wallMidY = (BLUE_CEIL_Y + (BLUE_RAIL_Y - 0.30)) * 0.5;
    const slabHalfV = BLUE_TUNNEL_HALF_V + 0.40;
    const tiePlacements: BlueTiePlacement[] = [];

    for (let si = 0; si < slices.length; si++) {
      const { s0, s1 } = slices[si];
      if (s1 <= s0 + 0.01) continue;

      // 1. Build exact adaptive sample stations along [s0, s1], pinning every curve<->line tangent break!
      const breaks: number[] = [s0];
      for (let bi = 0; bi < BLUE_CENTER_SEG_BREAKS.length; bi++) {
        const sb = BLUE_CENTER_SEG_BREAKS[bi];
        if (sb > s0 + 0.05 && sb < s1 - 0.05) {
          breaks.push(sb);
        }
      }
      breaks.push(s1);

      const rings: BlueSweptRing[] = [];
      for (let bi = 0; bi < breaks.length - 1; bi++) {
        const sub0 = breaks[bi];
        const sub1 = breaks[bi + 1];
        const span = sub1 - sub0;
        if (span <= 0.005) continue;
        evalBlueCenterlinePoint((sub0 + sub1) * 0.5, _pt0);
        const absK = Math.abs(_pt0.curvature);
        // Dense smooth rings on Union's R=34m curves (~1.8m), medium curves (~3.5m), clean spans on straights (~14m)
        const maxStep = absK > 0.015 ? 1.8 : absK > 1e-4 ? 3.5 : 14.0;
        const nSteps = Math.max(1, Math.ceil(span / maxStep));
        const startIdx = rings.length === 0 ? 0 : 1;
        for (let k = startIdx; k <= nSteps; k++) {
          const sk = sub0 + (span * k) / nSteps;
          evalBlueCenterlinePoint(sk, _pt0);
          rings.push({
            x: _pt0.x - cx,
            z: _pt0.z - cz,
            nx: _pt0.nx,
            nz: _pt0.nz,
            s: sk,
          });
        }
      }
      if (rings.length < 2) continue;

      // 2. Smooth watertight swept floor, ceiling, walls, unified royal-blue mosaic stripes, ballast & steel rails!
      // All vertical elevations match Union Curved Vault & Intermediate Stations to the exact millimeter (ZERO vertical offsets!)
      addSweptMesh(rings, mats.sootConcrete, -slabHalfV, slabHalfV, BLUE_RAIL_Y - 0.52, BLUE_RAIL_Y - 0.16, 12);
      addSweptMesh(rings, mats.sootConcrete, -slabHalfV, slabHalfV, BLUE_CEIL_Y, BLUE_CEIL_Y + 0.45, 12);

      for (const side of [-1, 1] as const) {
        const wInner = BLUE_TUNNEL_HALF_V - 0.22;
        const wOuter = BLUE_TUNNEL_HALF_V + 0.22;
        if (side < 0) {
          addSweptMesh(rings, mats.subwayTileWall, -wOuter, -wInner, BLUE_RAIL_Y - 0.30, BLUE_CEIL_Y, 14);
          addSweptMesh(rings, blueMosaicMat, -wInner + 0.01, -wInner + 0.07, BLUE_FLOOR_Y + 2.35, BLUE_FLOOR_Y + 2.85, 10);
        } else {
          addSweptMesh(rings, mats.subwayTileWall, wInner, wOuter, BLUE_RAIL_Y - 0.30, BLUE_CEIL_Y, 14);
          addSweptMesh(rings, blueMosaicMat, wInner - 0.07, wInner - 0.01, BLUE_FLOOR_Y + 2.35, BLUE_FLOOR_Y + 2.85, 10);
        }

        // Track 0 (v=-5.2) & Track 1 (v=+5.2) continuous swept ballast bed & twin steel rails
        const tv = side * BLUE_TRACK_HALF_SEP;
        addSweptMesh(rings, mats.gravelBallast, tv - 1.75, tv + 1.75, BLUE_RAIL_Y - 0.24, BLUE_RAIL_Y - 0.04, 8);
        addSweptMesh(rings, mats.streetcarRailSteel, tv - 0.77, tv - 0.66, BLUE_RAIL_Y - 0.08, BLUE_RAIL_Y + 0.04, 4);
        addSweptMesh(rings, mats.streetcarRailSteel, tv + 0.66, tv + 0.77, BLUE_RAIL_Y - 0.08, BLUE_RAIL_Y + 0.04, 4);
      }

      // 3. Tight OBB colliders following every swept tunnel wall segment
      for (let ri = 0; ri < rings.length - 1; ri++) {
        const a = rings[ri];
        const b = rings[ri + 1];
        const mxW = cx + (a.x + b.x) * 0.5;
        const mzW = cz + (a.z + b.z) * 0.5;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const segLen = Math.max(0.25, Math.hypot(dx, dz));
        const yaw = Math.atan2(-dz, dx);
        for (const side of [-1, 1] as const) {
          const [wxW, wzW] = localRotatedToWorldXZ(0, side * BLUE_TUNNEL_HALF_V, mxW, mzW, yaw);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(wxW, wzW, yaw, 0, 0, segLen * 0.5 + 0.12, 0.34, BLUE_CEIL_Y, BLUE_RAIL_Y - 0.5)
          );
        }
      }

      // 4. World-phase-aligned wooden cross-ties along both tracks (seamless spacing across block boundaries!)
      const tieSpacing = 1.5;
      const firstTieS = Math.ceil(s0 / tieSpacing) * tieSpacing;
      const tieY = BLUE_RAIL_Y - 0.08;
      for (let ts = firstTieS; ts < s1 - 0.15; ts += tieSpacing) {
        evalBlueCenterlinePoint(ts, _pt0);
        const lx = _pt0.x - cx;
        const lz = _pt0.z - cz;
        const cosYaw = _pt0.tx;
        const sinYaw = -_pt0.tz;
        const offX = _pt0.nx * BLUE_TRACK_HALF_SEP;
        const offZ = _pt0.nz * BLUE_TRACK_HALF_SEP;
        tiePlacements.push(
          { x: lx - offX, y: tieY, z: lz - offZ, cosYaw, sinYaw },
          { x: lx + offX, y: tieY, z: lz + offZ, cosYaw, sinYaw }
        );
      }

      // 5. World-phase-aligned central support columns, warm wall sconces & cone lights
      const colSpacing = 12.0;
      const firstColS = Math.ceil((s0 + 1.5) / colSpacing) * colSpacing;
      let colIdx = 0;
      for (let cs = firstColS; cs < s1 - 1.5; cs += colSpacing) {
        evalBlueCenterlinePoint(cs, _pt0);
        const yaw = Math.atan2(-_pt0.tz, _pt0.tx);
        const cGrp = new THREE.Group();
        cGrp.position.set(_pt0.x - cx, 0, _pt0.z - cz);
        cGrp.rotation.y = yaw;
        addLocalBox(cGrp, mats.rustedIron, 0.36, wallH - 0.16, 0.36, 0, wallMidY, 0, 6);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(_pt0.x, _pt0.z, yaw, 0, 0, 0.24, 0.24, BLUE_CEIL_Y, BLUE_RAIL_Y - 0.4)
        );

        // Warm wall sconces & subtle sapphire beacon on every second column (~24m spacing)
        if (Math.round(cs / colSpacing) % 2 === 0) {
          for (const side of [-1, 1] as const) {
            const sv = side * (BLUE_TUNNEL_HALF_V - 0.38);
            addLocalBox(cGrp, mats.agedBrass, 0.32, 0.16, 0.22, 0, BLUE_FLOOR_Y + 3.25, sv, 4);
            const bulb = new THREE.Mesh(tunnelSconceBulbGeo, mats.windowWarmLit);
            bulb.position.set(0, BLUE_FLOOR_Y + 3.10, sv);
            cGrp.add(bulb);
          }
          const beacon = new THREE.Mesh(tunnelBeaconBulbGeo, blueSigMat);
          beacon.position.set(0, BLUE_FLOOR_Y + 2.6, 0.24);
          cGrp.add(beacon);

          pushLightAnchor(
            rec.lightAnchors,
            _pt0.x,
            _pt0.z,
            0,
            0,
            BLUE_FLOOR_Y + 3.2,
            0,
            0xffe2be,
            0.45,
            16,
            1.6,
            rng() * Math.PI * 2,
            true,
            undefined,
            true
          );
          rec.tunnelLights.push(
            makeBlueConeLight(
              `blue_tun_${rec.key}_${si}_${colIdx}`,
              _pt0.x,
              BLUE_FLOOR_Y + 4.4,
              _pt0.z,
              0,
              -1,
              0,
              0.68,
              1.32,
              16.0,
              0xffe0ba,
              0.16
            )
          );
        }
        bakeGroup.add(cGrp);
        colIdx++;
      }
    }

    if (tiePlacements.length > 0) {
      const tiesMesh = new THREE.Mesh(buildBlueTiesGeometry(tiePlacements), mats.weatheredWood);
      tiesMesh.receiveShadow = true;
      ug.add(tiesMesh);
    }

    const baked = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < baked.length; i++) {
      const m = new THREE.Mesh(baked[i].geo, baked[i].mat);
      m.receiveShadow = baked[i].receiveShadow;
      ug.add(m);
    }

    rec.hasBlueTunnel = true;
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, BLUE_RAIL_Y - 2.0);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 46);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 46);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 46);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 46);
  }

  // ===========================================================================
  // 2. INTERMEDIATE BLUE LINE STATIONS (Alternating Center Island & Outside Side Platforms!)
  // ===========================================================================
  function attachBlueLineStation(rec: CityBlockRecord, rng: () => number): void {
    const spec = getBlueLineStationAtBlock(rec.bx, rec.bz);
    if (!spec || spec.platformStyle === 'curved_vault') return;

    const ug = ensureUndergroundGroup(rec);
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const isIsland = spec.platformStyle === 'island';
    const yaw = spec.yaw;

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addLocalBox = (
      parent: THREE.Object3D,
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      uvScale = 10
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, ly, lz);
      m.receiveShadow = true;
      parent.add(m);
    };

    const addStairSteps = (
      parent: THREE.Object3D,
      x0: number,
      z0: number,
      y0: number,
      x1: number,
      z1: number,
      y1: number,
      width: number,
      steps: number,
      axis: 'x' | 'z'
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const dy = y1 - y0;
      const runStep = (axis === 'x' ? Math.abs(dx) : Math.abs(dz)) / steps;
      const riseStep = Math.abs(dy) / steps;
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const sx = x0 + dx * t;
        const sz = z0 + dz * t;
        const sy = y0 + dy * t - riseStep * 0.5;
        // Alternate step width slightly so overlapping adjacent steps never share coplanar side cheek faces
        const stepW = width - (i % 2) * 0.012;
        if (axis === 'x') {
          addLocalBox(parent, mats.romanTravertine, runStep + 0.04, riseStep + 0.24, stepW, sx, sy, sz, 8);
          addLocalBox(parent, mats.agedBrass, 0.09, 0.04, stepW - 0.06, sx, sy + riseStep * 0.5 + 0.13, sz, 4);
        } else {
          addLocalBox(parent, mats.romanTravertine, stepW, riseStep + 0.24, runStep + 0.04, sx, sy, sz, 8);
          addLocalBox(parent, mats.agedBrass, stepW - 0.06, 0.04, 0.09, sx, sy + riseStep * 0.5 + 0.13, sz, 4);
        }
      }
    };

    const transferFloors: HotelFloorSlab[] = [];
    const transferStairs: HotelStairFlight[] = [];
    const rotFloors: RotatedFloorSlab[] = [];
    const rotStairs: RotatedStairFlight[] = [];
    const ugLights: ConeLightData[] = [];
    const ugCasters: StaticShadowCaster[] = [];

    const pushRotCaster = (
      lu: number,
      ly: number,
      lv: number,
      w: number,
      h: number,
      d: number
    ) => {
      const [wx, wz] = localRotatedToWorldXZ(lu, lv, cx, cz, yaw);
      pushStaticBoxCaster(ugCasters, wx, wz, 0, 0, ly, 0, w, h, d, 0, yaw, 0);
    };

    // -------------------------------------------------------------------------
    // A. Upper Transfer Pit & Mezzanine (-6.0 Green Platform -> -10.5 -> -15.0)
    //    Reuses the exact north platform cutout x ∈ [-16.6, -9.6], z ∈ [-10.5, -7.1]!
    // -------------------------------------------------------------------------
    // Blue hanging gantry & trackside directional signs on Green Level (-6.0)
    const bluePitGantry = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(0.18, 0.72, 3.2)),
      mats.createBlueLineSignMaterial('BLUE LINE LOOP · LOWER LEVEL')
    );
    bluePitGantry.position.set(-16.6, -2.4, -8.8);
    const bluePitSide = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.8, 0.68, 0.16)),
      mats.createBlueLineSignMaterial('BLUE LINE · DOWN ↓')
    );
    bluePitSide.position.set(-13.1, -2.25, -7.15);
    ug.add(bluePitGantry, bluePitSide);

    // Egyptian Revival Pit Guardrails & Gilded Lotus Finials on Green Level (-6.0)
    // Trimmed strictly between the 4 corner basalt posts (x ∈ [-16.48, -9.67], z ∈ [-10.44, -7.16]) so ZERO corner coplanars occur!
    addLocalBox(bakeGroup, egypt.goldMat, 6.81, 0.10, 0.16, -13.075, -5.00, -10.56, 6);
    addLocalBox(bakeGroup, egypt.goldMat, 6.81, 0.10, 0.16, -13.075, -5.00, -7.04, 6);
    addLocalBox(bakeGroup, egypt.goldMat, 0.16, 0.10, 3.28, -9.55, -5.00, -8.8, 6);
    addLocalBox(bakeGroup, blueMosaicMat, 6.81, 0.98, 0.12, -13.075, -5.53, -10.56, 8);
    addLocalBox(bakeGroup, blueMosaicMat, 6.81, 0.98, 0.12, -13.075, -5.53, -7.04, 8);
    addLocalBox(bakeGroup, blueMosaicMat, 0.12, 0.98, 3.28, -9.55, -5.53, -8.8, 8);
    egypt.addFriezeBand(bakeGroup, regTmp, 6.76, 0.34, 0.04, -13.075, -5.36, -6.965, 'z', 2.2);
    egypt.addFriezeBand(bakeGroup, regTmp, 6.76, 0.34, 0.04, -13.075, -5.36, -10.635, 'z', 2.2);
    // Corner miniature gilded pyramidion finials marking the Egyptian Blue Line descent
    for (const [fx, fz] of [
      [-16.6, -10.56],
      [-16.6, -7.04],
      [-9.55, -10.56],
      [-9.55, -7.04],
    ] as Array<[number, number]>) {
      addLocalBox(bakeGroup, egypt.basaltMat, 0.24, 1.14, 0.24, fx, -5.45, fz, 4);
      const fin = new THREE.Mesh(regTmp(new THREE.ConeGeometry(0.16, 0.28, 4)), egypt.goldMat);
      fin.position.set(fx, -4.75, fz);
      fin.rotation.y = Math.PI / 4;
      bakeGroup.add(fin);
    }

    rec.colliders.push(
      // North pit guardrail & shaft wall flush at z = -10.50 across Flight 1 + Landing 1 (x ∈ [-16.6, -5.8])
      localBoxToWorldAABB(cx, cz, 0, -11.2, -10.66, 5.4, 0.16, -4.2, -11.0),
      // South pit guardrail & shaft wall flush at z = -7.10 along Flight 1 (x ∈ [-16.6, -9.6])
      localBoxToWorldAABB(cx, cz, 0, -13.1, -6.94, 3.5, 0.16, -4.2, -11.0),
      // East Green-level pit end rail (strictly above Flight 1 headroom at y >= -6.25)
      localBoxToWorldAABB(cx, cz, 0, -9.55, -8.8, 0.16, 1.82, -4.2, -6.25)
    );

    // Flight 1 (-6.0 -> -10.5 along +X, x = -16.6 -> -9.6, z ∈ [-10.5, -7.1]) + sloped brass handrails
    addStairSteps(bakeGroup, -16.6, -8.8, -6.0, -9.6, -8.8, -10.5, 3.10, 18, 'x');
    addSlopedStairRailings(bakeGroup, regTmp, -16.6, -8.8, -6.0, -9.6, -8.8, -10.5, 3.10, 'x');
    transferStairs.push({
      minX: -16.6,
      maxX: -9.6,
      minZ: -10.5,
      maxZ: -7.1,
      axis: 'x',
      dir: -1,
      yLow: -10.5,
      yHigh: -6.0,
    });
    // Watertight shaft walls enclosing Flight 1, Landing 1 & Flight 2 (ZERO void gaps, ZERO Green-platform coplanars!)
    // Top stays strictly at y = -6.04 (4cm below Green platform floor y = -6.00) and corners butt edge-to-edge!
    // West end wall closing under Flight 1 top step (x ∈ [-16.86, -16.50], y ∈ [-11.10, -6.04])
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, 5.06, 4.12, -16.68, -8.57, -8.8, 10);
    // North & South Flight 1 shaft walls cleanly trimmed between West wall (-16.50) and Flight 2 walls (-6.00 / -9.60)
    addLocalBox(bakeGroup, mats.subwayTileWall, 10.50, 4.96, 0.36, -11.25, -8.52, -10.68, 10);
    addLocalBox(bakeGroup, mats.subwayTileWall, 6.90, 4.96, 0.36, -13.05, -8.52, -6.92, 10);
    // Ceiling ONLY covers Landing 1 (x ∈ [-9.60, -6.00], z ∈ [-10.50, -7.10]), leaving Flight 1 open to Green platform
    addLocalBox(bakeGroup, mats.sootConcrete, 3.60, 0.32, 3.40, -7.8, -6.28, -8.80, 10);
    // Vertical fascia header sealing ceiling step from Landing 1 (-6.12) down to Flight 2 (-8.20) at z = -7.05
    addLocalBox(bakeGroup, mats.subwayTileWall, 3.60, 2.08, 0.32, -7.8, -7.16, -7.05, 8);

    // Landing 1 (x ∈ [-9.6, -6.0], z ∈ [-10.5, -7.1], y = -10.5)
    addLocalBox(bakeGroup, mats.subwayFloor, 3.60, 0.28, 3.40, -7.8, -10.64, -8.8, 8);
    transferFloors.push({ minX: -9.6, maxX: -6.0, minZ: -10.5, maxZ: -7.1, y: -10.5 });

    // Flight 2 (-10.5 -> -15.0 along +Z, x ∈ [-9.6, -6.0], z = -7.1 -> 0.0) + sloped brass handrails
    addStairSteps(bakeGroup, -7.8, -7.1, -10.5, -7.8, 0.0, BLUE_MEZZ_Y, 3.30, 18, 'z');
    addSlopedStairRailings(bakeGroup, regTmp, -7.8, -7.1, -10.5, -7.8, 0.0, BLUE_MEZZ_Y, 3.30, 'z');
    transferStairs.push({
      minX: -9.6,
      maxX: -6.0,
      minZ: -7.1,
      maxZ: 0.0,
      axis: 'z',
      dir: -1,
      yLow: BLUE_MEZZ_Y,
      yHigh: -10.5,
    });
    // Spacious Egyptian Revival Transfer Mezzanine (y = -15.0, x ∈ [-14.0, +14.0], z ∈ [-14.0, +14.0])
    const mezzHalf = 14.0;
    const mezzCeilY = BLUE_MEZZ_Y + 3.65; // -11.35

    // Flight 2 full-height West & East enclosure walls (split cleanly at z = -7.10 / -10.86 with ZERO overlap!)
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, 7.25, 7.15, -9.78, -11.62, -3.525, 10); // West of F2: z ∈ [-7.10, +0.05]
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, 4.70, 6.72, -9.78, -12.90, -10.46, 10); // West under Landing 1: z ∈ [-13.82, -7.10]
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, 9.20, 10.91, -5.82, -10.65, -5.405, 10); // East of Landing 1 + F2: z ∈ [-10.86, +0.05]
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, 4.10, 2.96, -5.82, -13.20, -12.34, 10); // East tie to Mezz North wall: z ∈ [-13.82, -10.86]
    // Flight 2 ceiling slab at y = -8.2 + vertical fascia wall at z = +0.08 sealing y ∈ [-11.52, -8.02]!
    addLocalBox(bakeGroup, mats.sootConcrete, 3.60, 0.36, 7.15, -7.8, -8.2, -3.525, 10);
    addLocalBox(bakeGroup, mats.subwayTileWall, 4.32, 3.50, 0.32, -7.8, -9.77, 0.08, 10);

    // Mezzanine ceiling at y = -11.35 split cleanly into 4 non-overlapping slabs around Flight 2 (x ∈ [-9.6, -6.0], z ∈ [-7.2, 0.0])!
    addLocalBox(bakeGroup, mats.sootConcrete, 4.4, 0.34, mezzHalf * 2, -11.8, mezzCeilY, 0, 10); // West of F2: [-14.0, -9.6]
    addLocalBox(bakeGroup, mats.sootConcrete, 20.0, 0.34, mezzHalf * 2, 4.0, mezzCeilY, 0, 12); // East of F2: [-6.0, +14.0]
    addLocalBox(bakeGroup, mats.sootConcrete, 3.6, 0.34, 6.8, -7.8, mezzCeilY, -10.6, 8); // North of F2: z ∈ [-14.0, -7.2]
    addLocalBox(bakeGroup, mats.sootConcrete, 3.6, 0.34, 14.0, -7.8, mezzCeilY, 7.0, 10); // South of F2: z ∈ [0.0, +14.0]

    // Mezzanine perimeter walls at x = ±14.0, z = ±14.0 (East/West trimmed between North/South inner faces -> ZERO corner overlap!)
    const mezzWallH = 3.7;
    const mezzWallMidY = BLUE_MEZZ_Y + mezzWallH * 0.5;
    addLocalBox(bakeGroup, mats.subwayTileWall, mezzHalf * 2 + 0.36, mezzWallH, 0.36, 0, mezzWallMidY, mezzHalf, 12);
    addLocalBox(bakeGroup, mats.subwayTileWall, mezzHalf * 2 + 0.36, mezzWallH, 0.36, 0, mezzWallMidY, -mezzHalf, 12);
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, mezzWallH, mezzHalf * 2 - 0.36, mezzHalf, mezzWallMidY, 0, 12);
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, mezzWallH, mezzHalf * 2 - 0.36, -mezzHalf, mezzWallMidY, 0, 12);
    // Offset cleanly proud of ±13.82 inner wall faces with mitered E/W lengths so zero corner or wall coplanars ever occur
    for (const sgn of [-1, 1] as const) {
      addLocalBox(bakeGroup, blueMosaicMat, mezzHalf * 2 - 0.44, 0.38, 0.06, 0, BLUE_MEZZ_Y + 2.25, sgn * (mezzHalf - 0.25), 10);
      addLocalBox(bakeGroup, blueMosaicMat, 0.06, 0.38, mezzHalf * 2 - 0.56, sgn * (mezzHalf - 0.25), BLUE_MEZZ_Y + 2.25, 0, 10);
      // Egyptian Hieroglyphic Frieze Band + Gold Cavetto Cornice around Mezzanine perimeter
      egypt.addFriezeBand(bakeGroup, regTmp, mezzHalf * 2 - 0.46, 0.46, 0.05, 0, BLUE_MEZZ_Y + 2.74, sgn * (mezzHalf - 0.255), 'z', 2.4);
      egypt.addFriezeBand(bakeGroup, regTmp, 0.05, 0.46, mezzHalf * 2 - 0.56, sgn * (mezzHalf - 0.255), BLUE_MEZZ_Y + 2.74, 0, 'x', 2.4);
      addLocalBox(bakeGroup, egypt.goldMat, mezzHalf * 2 - 0.36, 0.14, 0.18, 0, mezzCeilY - 0.24, sgn * (mezzHalf - 0.26), 8);
      addLocalBox(bakeGroup, egypt.goldMat, 0.18, 0.14, mezzHalf * 2 - 0.72, sgn * (mezzHalf - 0.26), mezzCeilY - 0.24, 0, 8);
      addLocalBox(bakeGroup, egypt.basaltMat, mezzHalf * 2 - 0.40, 0.72, 0.08, 0, BLUE_MEZZ_Y + 0.36, sgn * (mezzHalf - 0.24), 8);
      addLocalBox(bakeGroup, egypt.basaltMat, 0.08, 0.72, mezzHalf * 2 - 0.56, sgn * (mezzHalf - 0.24), BLUE_MEZZ_Y + 0.36, 0, 8);

      // Wall pilasters & glowing lotus torch sconces (sconces placed cleanly above pilaster cartouche top!)
      for (const mp of [-6.0, 0.0, 6.0]) {
        if (sgn < 0 && mp === -6.0) continue; // clear of Flight 2 north tie-in
        egypt.addWallPilaster(
          bakeGroup,
          regTmp,
          mp,
          BLUE_MEZZ_Y,
          mezzCeilY - 0.16,
          sgn * (mezzHalf - 0.18),
          sgn > 0 ? Math.PI : 0,
          0.54,
          0.20,
          true
        );
        egypt.addLotusWallSconce(
          bakeGroup,
          regTmp,
          mp,
          BLUE_MEZZ_Y + 2.48,
          sgn * (mezzHalf - 0.38),
          sgn > 0 ? Math.PI : 0
        );
      }
      for (const mp of [-6.0, 0.0, 6.0]) {
        egypt.addWallPilaster(
          bakeGroup,
          regTmp,
          sgn * (mezzHalf - 0.18),
          BLUE_MEZZ_Y,
          mezzCeilY - 0.16,
          mp,
          sgn > 0 ? -Math.PI / 2 : Math.PI / 2,
          0.54,
          0.20,
          true
        );
        egypt.addLotusWallSconce(
          bakeGroup,
          regTmp,
          sgn * (mezzHalf - 0.38),
          BLUE_MEZZ_Y + 2.48,
          mp,
          sgn > 0 ? -Math.PI / 2 : Math.PI / 2
        );
      }
    }

    // Grounded Egyptian Sandstone Arch Header + Winged Sun Disk crowning the Flight 2 Mezzanine Arrival Arch + twin flanking braziers
    addLocalBox(bakeGroup, egypt.sandstoneMat, 4.32, 0.38, 0.24, -7.8, mezzCeilY - 0.35, 0.14, 8);
    addLocalBox(bakeGroup, egypt.goldMat, 4.40, 0.07, 0.28, -7.8, mezzCeilY - 0.56, 0.14, 6);
    egypt.addWingedSunDisk(bakeGroup, regTmp, -7.8, mezzCeilY - 0.35, 0.275, 3.4, 0, 0.72);
    egypt.addEgyptianBrazier(bakeGroup, regTmp, -10.25, BLUE_MEZZ_Y, 0.45, 0.92);
    egypt.addEgyptianBrazier(bakeGroup, regTmp, -5.35, BLUE_MEZZ_Y, 0.45, 0.92);

    // 4 Corner Mezzanine Guardians (strictly at ±12.35, >5m clear of the rotated lower stairwell at every yaw!)
    egypt.addAnubisStatue(bakeGroup, regTmp, 12.35, BLUE_MEZZ_Y, -12.35, -Math.PI * 0.25, 0.90);
    egypt.addEgyptianObelisk(bakeGroup, regTmp, 12.35, BLUE_MEZZ_Y, 12.35, 3.05, Math.PI * 0.25, 0.86);
    egypt.addAnubisStatue(bakeGroup, regTmp, -12.35, BLUE_MEZZ_Y, 12.35, Math.PI * 0.75, 0.90);
    egypt.addEgyptianObelisk(bakeGroup, regTmp, -12.35, BLUE_MEZZ_Y, -12.35, 3.05, Math.PI * 0.25, 0.86);
    for (const [gx, gz] of [
      [12.35, -12.35],
      [12.35, 12.35],
      [-12.35, 12.35],
      [-12.35, -12.35],
    ] as Array<[number, number]>) {
      rec.colliders.push(
        localBoxToWorldAABB(cx, cz, 0, gx, gz, 0.52, 0.52, BLUE_MEZZ_Y + 3.0, BLUE_MEZZ_Y - 0.1)
      );
      pushStaticBoxCaster(ugCasters, cx, cz, 0, gx, BLUE_MEZZ_Y + 1.4, gz, 0.72, 2.8, 0.72);
    }

    // Mezzanine & Flight 2 wall colliders (strictly between y = -15.3 and -11.3 so lower -24.0 hall is completely clear!)
    rec.colliders.push(
      localBoxToWorldAABB(cx, cz, 0, 0, mezzHalf, mezzHalf + 0.2, 0.25, BLUE_MEZZ_Y + 3.6, BLUE_MEZZ_Y - 0.3),
      localBoxToWorldAABB(cx, cz, 0, 0, -mezzHalf, mezzHalf + 0.2, 0.25, BLUE_MEZZ_Y + 3.6, BLUE_MEZZ_Y - 0.3),
      localBoxToWorldAABB(cx, cz, 0, mezzHalf, 0, 0.25, mezzHalf + 0.2, BLUE_MEZZ_Y + 3.6, BLUE_MEZZ_Y - 0.3),
      localBoxToWorldAABB(cx, cz, 0, -mezzHalf, 0, 0.25, mezzHalf + 0.2, BLUE_MEZZ_Y + 3.6, BLUE_MEZZ_Y - 0.3),
      // Flight 2 west wall ONLY south of Landing 1 (z ∈ [-7.1, -0.1]) so Flight 1 -> Landing 1 stays 100% open!
      localBoxToWorldAABB(cx, cz, 0, -9.80, -3.6, 0.20, 3.5, -8.5, BLUE_MEZZ_Y - 0.2),
      // Under-Landing-1 west partition strictly below Landing 1 floor (maxY = -10.75 < -10.5)
      localBoxToWorldAABB(cx, cz, 0, -9.80, -10.55, 0.20, 3.45, -10.75, BLUE_MEZZ_Y - 0.2),
      // Flight 2 + Landing 1 east enclosure wall flush at x = -6.00 (opening wide into the Mezzanine at z = 0!)
      localBoxToWorldAABB(cx, cz, 0, -5.80, -7.05, 0.20, 6.95, -6.2, BLUE_MEZZ_Y - 0.2)
    );

    // Dim Mezzanine Egyptian Lotus-Chalice Pendant Lamps
    for (const [mxL, mzL] of [[-7.8, 2.2], [0.0, 0.0], [6.5, 0.0]] as Array<[number, number]>) {
      egypt.addLotusPendantLamp(bakeGroup, regTmp, mxL, mezzCeilY - 0.17, mzL, 0.44);
      pushLightAnchor(rec.lightAnchors, cx, cz, 0, mxL, BLUE_MEZZ_Y + 2.85, mzL, 0xffe4c2, 0.55, 16, 1.6, 0, true);
    }

    // -------------------------------------------------------------------------
    // B. Station-Rotated Lower Hall at y = -24.0 (aligned cleanly to spec.yaw!)
    // -------------------------------------------------------------------------
    const stGrp = new THREE.Group();
    stGrp.rotation.y = yaw;
    bakeGroup.add(stGrp);

    const signGrp = new THREE.Group();
    signGrp.rotation.y = yaw;
    ug.add(signGrp);

    const hallHalfU = BLUE_PLAT_HALF_U; // 24.5
    const hallLen = hallHalfU * 2; // 49.0
    const hallHalfV = isIsland ? BLUE_TUNNEL_HALF_V : BLUE_SIDE_PLAT_OUTER_V + 0.35; // 8.75 or 11.10
    const ceilY = isIsland ? BLUE_CEIL_Y : -15.26; // Flush with bottom of -15.0 Mezzanine floor slab (-15.28) on side stations!
    const wallH = ceilY - (BLUE_RAIL_Y - 0.3);
    const wallMidY = (ceilY + (BLUE_RAIL_Y - 0.3)) * 0.5;
    // Choose stair direction so the lower stairwell pit always opens away from Flight 2 in the NW quadrant (-X, -Z)
    const stairDir: 1 | -1 = spec.tx < -0.15 && spec.tz < -0.15 ? -1 : 1;

    // Concrete sub-floor across full station footprint + Track 0 & Track 1 ballast, sleepers, steel rails (flush with swept tunnels!)
    addLocalBox(stGrp, mats.sootConcrete, hallLen, 0.36, hallHalfV * 2 + 0.8, 0, BLUE_RAIL_Y - 0.34, 0, 14);
    for (const side of [-1, 1] as const) {
      const tv = side * BLUE_TRACK_HALF_SEP;
      addLocalBox(stGrp, mats.gravelBallast, hallLen, 0.20, 3.5, 0, BLUE_RAIL_Y - 0.14, tv, 12);
      addLocalBox(stGrp, mats.streetcarRailSteel, hallLen, 0.12, 0.11, 0, BLUE_RAIL_Y - 0.02, tv - 0.715, 6);
      addLocalBox(stGrp, mats.streetcarRailSteel, hallLen, 0.12, 0.11, 0, BLUE_RAIL_Y - 0.02, tv + 0.715, 6);
      for (let tu = -hallHalfU + 0.75; tu <= hallHalfU - 0.5; tu += 1.5) {
        addLocalBox(stGrp, mats.weatheredWood, 0.24, 0.10, 2.45, tu, BLUE_RAIL_Y - 0.08, tv, 4);
      }

      // Outer tiled station walls + Royal Sapphire Mosaic band, Egyptian Hieroglyphic Frieze, Cavetto Cornice & Basalt/Gold Dado!
      addLocalBox(stGrp, mats.subwayTileWall, hallLen, wallH, 0.45, 0, wallMidY, side * hallHalfV, 16);
      addLocalBox(stGrp, blueMosaicMat, hallLen, 0.50, 0.08, 0, BLUE_FLOOR_Y + 2.60, side * (hallHalfV - 0.25), 12);
      addLocalBox(stGrp, egypt.goldMat, hallLen, 0.06, 0.10, 0, BLUE_FLOOR_Y + 2.87, side * (hallHalfV - 0.255), 10);
      addLocalBox(stGrp, egypt.goldMat, hallLen, 0.06, 0.10, 0, BLUE_FLOOR_Y + 2.33, side * (hallHalfV - 0.255), 10);
      // Repeating Hieroglyphic & Lotus Frieze Band cleanly above the wall plaques (top of plaques is +3.125!)
      egypt.addFriezeBand(
        stGrp,
        regTmp,
        hallLen - 0.4,
        0.54,
        0.06,
        0,
        BLUE_FLOOR_Y + 3.50,
        side * (hallHalfV - 0.255),
        'z',
        2.4
      );
      // Basalt, turquoise & gold Egyptian dado base
      addLocalBox(stGrp, egypt.basaltMat, hallLen, 0.96, 0.08, 0, BLUE_FLOOR_Y + 0.48, side * (hallHalfV - 0.25), 10);
      addLocalBox(stGrp, egypt.turquoiseMat, hallLen, 0.10, 0.10, 0, BLUE_FLOOR_Y + 0.89, side * (hallHalfV - 0.255), 10);
      addLocalBox(stGrp, egypt.goldMat, hallLen, 0.08, 0.12, 0, BLUE_FLOOR_Y + 0.97, side * (hallHalfV - 0.265), 10);
      // Upper Sandstone & Gold Cavetto Ceiling Cornice along full station hall (embedded 2cm into ceiling)
      addLocalBox(stGrp, egypt.sandstoneMat, hallLen, 0.32, 0.26, 0, ceilY - 0.14, side * (hallHalfV - 0.32), 12);
      addLocalBox(stGrp, egypt.goldMat, hallLen, 0.08, 0.32, 0, ceilY - 0.33, side * (hallHalfV - 0.34), 10);

      // Battered Egyptian Wall Pilasters with Vertical Cartouches & Glowing Lotus Wall Sconces (clear of plaques at ±16, 0 & stairs!)
      const pilUs = [-20, -12, -4, 4, 12, 20];
      for (const pu of pilUs) {
        if (!isIsland && ((stairDir === 1 && pu >= -4 && pu <= 8) || (stairDir === -1 && pu >= -8 && pu <= 4))) {
          continue; // Keep narrowed outer side-platform staircases 100% flush and unobstructed
        }
        const pilY0 = isIsland ? BLUE_RAIL_Y - 0.16 : BLUE_FLOOR_Y;
        egypt.addWallPilaster(
          stGrp,
          regTmp,
          pu,
          pilY0,
          ceilY - 0.28,
          side * (hallHalfV - 0.22),
          side > 0 ? Math.PI : 0,
          0.66,
          0.22,
          true
        );
        egypt.addLotusWallSconce(
          stGrp,
          regTmp,
          pu,
          BLUE_FLOOR_Y + 3.22,
          side * (hallHalfV - 0.44),
          side > 0 ? Math.PI : 0
        );
      }
      // On tall side-platform vaults, add upper-clerestory Winged Sun Disk medallions high on the walls!
      if (!isIsland) {
        for (const mu of [-16, 0, 16]) {
          egypt.addWingedSunDisk(
            stGrp,
            regTmp,
            mu,
            -17.25,
            side * (hallHalfV - 0.23),
            3.2,
            side > 0 ? Math.PI : 0,
            0.85
          );
        }
      }

      // Outer station wall OBB colliders
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, 0, side * hallHalfV, hallHalfU + 0.4, 0.35, ceilY, BLUE_RAIL_Y - 0.5)
      );
    }

    // End portal headwalls sealing wider station hall back down to standard ±8.75 tunnel mouth at u = ±24.5
    // + Walkable steel-framed Tunnel Service Doors, Egyptian Winged Portal Headers & Floor-to-Ceiling Water Features!
    for (const endSgn of [-1, 1] as const) {
      const eu = endSgn * (hallHalfU + 0.18);
      const inwardRotY = -endSgn * (Math.PI / 2);

      if (!isIsland) {
        // Side cheeks sealing |v| ∈ [8.75, 11.1] on side-platform stations
        for (const side of [-1, 1] as const) {
          addLocalBox(stGrp, mats.subwayTileWall, 0.44, wallH, 2.55, eu, wallMidY, side * 9.95, 8);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, yaw, eu, side * 9.95, 0.32, 1.3, ceilY, BLUE_FLOOR_Y - 0.5)
          );

          // Floor-to-Ceiling Egyptian Cheek Water Feature (8.74m tall: BLUE_FLOOR_Y -> ceilY = -15.26!)
          // Mounted cleanly on |v| ∈ [8.80, 10.84], leaving service door |v| ∈ [7.32, 8.60] 100% open & walkable!
          const wfU = endSgn * (hallHalfU - 0.14);
          const wfV = side * 9.82;
          egypt.addTunnelWaterFeature({
            parent: stGrp,
            fxParent: signGrp,
            regTmp,
            x: wfU,
            yFloor: BLUE_FLOOR_Y,
            yCeil: ceilY,
            z: wfV,
            rotY: inwardRotY,
            waterWidth: 1.32,
            basinDepth: 0.54,
            doubleSided: false,
            includeWingedCrown: true,
          });
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, yaw, wfU - endSgn * 0.32, wfV, 0.38, 1.02, BLUE_FLOOR_Y + 0.72, BLUE_FLOOR_Y - 0.1)
          );
          pushRotCaster(wfU - endSgn * 0.25, (BLUE_FLOOR_Y + ceilY) * 0.5, wfV, 0.54, ceilY - BLUE_FLOOR_Y, 2.0);
          const [wfWx, wfWz] = localRotatedToWorldXZ(wfU - endSgn * 0.95, wfV, cx, cz, yaw);
          pushLightAnchor(rec.lightAnchors, wfWx, wfWz, 0, 0, BLUE_FLOOR_Y + 2.2, 0, 0x62dce8, 0.52, 13, 1.6, rng() * 6, true);

          // Steel-framed Tunnel Service Doorway at |v| ∈ [7.35, 8.55] leading directly into the tunnel!
          const doorU = endSgn * (hallHalfU - 0.06);
          const doorH = 2.38;
          const doorCenterV = side * 7.95;
          // Left & right steel jambs + header lintel + upper grille transoms
          addLocalBox(stGrp, mats.rustedIron, 0.20, doorH, 0.14, doorU, BLUE_FLOOR_Y + doorH * 0.5, side * 7.32, 4);
          addLocalBox(stGrp, mats.rustedIron, 0.20, doorH, 0.14, doorU, BLUE_FLOOR_Y + doorH * 0.5, side * 8.60, 4);
          addLocalBox(stGrp, mats.rustedIron, 0.22, 0.22, 1.44, doorU, BLUE_FLOOR_Y + doorH + 0.11, doorCenterV, 4);
          // Safety end barrier closing the narrow track-edge gap |v| ∈ [6.95, 7.32] beside the service door
          addLocalBox(stGrp, blueDarkTrimMat, 0.14, 1.05, 0.42, doorU, BLUE_FLOOR_Y + 0.525, side * 7.12, 4);
          addLocalBox(stGrp, mats.agedBrass, 0.18, 0.08, 0.44, doorU, BLUE_FLOOR_Y + 1.07, side * 7.12, 4);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, yaw, doorU, side * 7.12, 0.14, 0.22, BLUE_FLOOR_Y + 1.2, BLUE_FLOOR_Y - 0.2)
          );

          // Industrial riveted-steel service door leaf swung wide open (~72° outward into tunnel) so players walk cleanly through!
          const doorLeafGrp = new THREE.Group();
          doorLeafGrp.position.set(doorU, BLUE_FLOOR_Y, side * 8.52);
          doorLeafGrp.rotation.y = -endSgn * side * 1.25;
          const leafDirV = -side;
          addLocalBox(doorLeafGrp, serviceDoorMat, 0.08, doorH - 0.08, 1.12, 0, (doorH - 0.08) * 0.5, leafDirV * 0.56, 4);
          addLocalBox(doorLeafGrp, mats.subwaySafetyYellow, 0.10, 0.16, 1.08, 0, 0.20, leafDirV * 0.56, 4);
          addLocalBox(doorLeafGrp, mats.agedBrass, 0.14, 0.06, 0.16, 0, 1.06, leafDirV * 0.98, 4);
          stGrp.add(doorLeafGrp);

          // Overhead SERVICE · TUNNEL enamel sign cleanly offset proud of lintel (+0.07m)
          const svcSign = new THREE.Mesh(regTmp(new THREE.BoxGeometry(0.08, 0.34, 1.32)), serviceSignMat);
          svcSign.position.set(doorU - endSgn * 0.16, BLUE_FLOOR_Y + doorH + 0.12, doorCenterV);
          signGrp.add(svcSign);

          // 3-step concrete & brass service stairs descending cleanly from platform (-24.0) to tunnel floor (-25.18)
          const sU0 = endSgn * hallHalfU;
          const sU1 = endSgn * (hallHalfU + 1.55);
          addStairSteps(stGrp, sU0, doorCenterV, BLUE_FLOOR_Y, sU1, doorCenterV, BLUE_RAIL_Y - 0.16, 1.24, 4, 'x');
          rotStairs.push({
            minU: Math.min(sU0, sU1),
            maxU: Math.max(sU0, sU1),
            minV: Math.min(side * 7.30, side * 8.60),
            maxV: Math.max(side * 7.30, side * 8.60),
            axis: 'u',
            dir: endSgn === 1 ? -1 : 1,
            yLow: BLUE_RAIL_Y - 0.16,
            yHigh: BLUE_FLOOR_Y,
          });
        }
        // Central Track-Divider Double-Sided Floor-to-Ceiling Portal Water Feature (v = 0, trackbed -25.18 -> tunnel lintel -18.85!)
        // Clear of BOTH tracks (|v| <= 1.45 vs train envelope |v| >= 3.55!)
        const midWfU = endSgn * 23.70;
        egypt.addTunnelWaterFeature({
          parent: stGrp,
          fxParent: signGrp,
          regTmp,
          x: midWfU,
          yFloor: BLUE_RAIL_Y - 0.16,
          yCeil: BLUE_CEIL_Y,
          z: 0,
          rotY: inwardRotY,
          waterWidth: 2.20,
          basinDepth: 0.50,
          doubleSided: true,
          includeWingedCrown: true,
        });
        pushRotCaster(midWfU, (BLUE_RAIL_Y - 0.16 + BLUE_CEIL_Y) * 0.5, 0, 1.24, BLUE_CEIL_Y - (BLUE_RAIL_Y - 0.16), 2.86);

        // Upper lintel sealing high side-platform vault (-15.26) down to tunnel roof (-18.85) + Egyptian Spandrel Frieze & Winged Sun Disk!
        addLocalBox(stGrp, egypt.sandstoneMat, 0.48, ceilY - BLUE_CEIL_Y + 0.3, BLUE_TUNNEL_HALF_V * 2 + 0.4, eu, (ceilY + BLUE_CEIL_Y) * 0.5, 0, 12);
        egypt.addFriezeBand(
          stGrp,
          regTmp,
          0.06,
          0.56,
          BLUE_TUNNEL_HALF_V * 2 - 0.4,
          eu - endSgn * 0.27,
          BLUE_CEIL_Y + 0.58,
          0,
          'x',
          2.4
        );
        egypt.addWingedSunDisk(stGrp, regTmp, eu - endSgn * 0.28, -16.85, 0, 6.8, inwardRotY, 1.25);
      } else {
        // Island Station Tunnel Entrances:
        // 1. Centerpiece Double-Sided Floor-to-Ceiling Island-Tip Water Feature (BLUE_FLOOR_Y -> BLUE_CEIL_Y!)
        //    Spans |v| <= 1.82, leaving 1.63m clear walkway margins on BOTH sides of the 6.9m center island!
        const endWfU = endSgn * 23.62;
        egypt.addTunnelWaterFeature({
          parent: stGrp,
          fxParent: signGrp,
          regTmp,
          x: endWfU,
          yFloor: BLUE_FLOOR_Y,
          yCeil: ceilY,
          z: 0,
          rotY: inwardRotY,
          waterWidth: 2.75,
          basinDepth: 0.50,
          doubleSided: true,
          includeWingedCrown: true,
        });
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, yaw, endWfU, 0, 0.68, 1.82, ceilY, BLUE_FLOOR_Y - 0.1)
        );
        pushRotCaster(endWfU, (BLUE_FLOOR_Y + ceilY) * 0.5, 0, 1.26, ceilY - BLUE_FLOOR_Y, 3.55);
        const [wfWx, wfWz] = localRotatedToWorldXZ(endWfU - endSgn * 1.1, 0, cx, cz, yaw);
        pushLightAnchor(rec.lightAnchors, wfWx, wfWz, 0, 0, BLUE_FLOOR_Y + 2.1, 0, 0x62dce8, 0.58, 14, 1.6, rng() * 6, true);

        // 2. Twin Flanking Outer Track-Wall Floor-to-Ceiling Water Features right at BOTH sides of the tunnel mouth!
        //    Projects inward to |v| = 7.89, leaving > 1.04m clear of the ±6.85 train envelope!
        for (const side of [-1, 1] as const) {
          egypt.addTunnelWaterFeature({
            parent: stGrp,
            fxParent: signGrp,
            regTmp,
            x: endSgn * 22.85,
            yFloor: BLUE_RAIL_Y - 0.16,
            yCeil: ceilY,
            z: side * 8.42,
            rotY: side > 0 ? Math.PI : 0,
            waterWidth: 2.15,
            basinDepth: 0.42,
            doubleSided: false,
            includeWingedCrown: true,
          });
        }
      }

      // Ornate gold & sandstone tunnel portal arch bar crowned with a Winged Sun Disk
      addLocalBox(stGrp, egypt.goldMat, 0.54, 0.24, BLUE_TUNNEL_HALF_V * 2, eu, BLUE_CEIL_Y - 0.06, 0, 10);
      egypt.addWingedSunDisk(stGrp, regTmp, eu - endSgn * 0.28, BLUE_CEIL_Y - 0.18, 0, 5.2, inwardRotY, 0.78);
    }

    // Helper: add a rotated Mezzanine floor slab piece (visual + walkable rotFloors at y = BLUE_MEZZ_Y)
    const addMezzSlabUV = (u0: number, u1: number, v0: number, v1: number) => {
      const w = u1 - u0;
      const d = v1 - v0;
      addLocalBox(stGrp, mats.subwayFloor, w, 0.28, d, (u0 + u1) * 0.5, BLUE_MEZZ_Y - 0.14, (v0 + v1) * 0.5, 12);
      rotFloors.push({ minU: u0, maxU: u1, minV: v0, maxV: v1, y: BLUE_MEZZ_Y });
    };

    // Helper: wall-mounted station plaque cleanly proud of the wall & mosaic band (ZERO coplanars!)
    const addWallPlaque = (pu: number, side: -1 | 1, mat: THREE.Material) => {
      // Wall inner face = hallHalfV - 0.225; mosaic band front = hallHalfV - 0.29; plaque sits cleanly at hallHalfV - 0.380!
      addLocalBox(stGrp, egypt.goldMat, 4.38, 1.22, 0.04, pu, BLUE_FLOOR_Y + 2.55, side * (hallHalfV - 0.325), 4);
      addLocalBox(stGrp, blueDarkTrimMat, 4.30, 1.14, 0.04, pu, BLUE_FLOOR_Y + 2.55, side * (hallHalfV - 0.345), 4);
      const p = new THREE.Mesh(plaqueGeo, mat);
      p.position.set(pu, BLUE_FLOOR_Y + 2.55, side * (hallHalfV - 0.380));
      if (side > 0) p.rotation.y = Math.PI;
      signGrp.add(p);
    };

    // Station signage materials
    const blueStationPlaqueMat = mats.createBlueLineSignMaterial(spec.name);
    const blueTrack0DirMat = mats.createBlueLineSignMaterial('BLUE LOOP · NW / OUTER →');
    const blueTrack1DirMat = mats.createBlueLineSignMaterial('← BLUE LOOP · NE / UNION');
    const blueExitUpMat = mats.createBlueLineSignMaterial('↑ GREEN LINE & STREET');
    const blueDownPlatMat = mats.createBlueLineSignMaterial('BLUE LINE PLATFORMS ↓');
    const plaqueGeo = regTmp(new THREE.PlaneGeometry(4.2, 1.05));
    const dirBoxGeo = regTmp(new THREE.BoxGeometry(4.0, 0.68, 0.10));
    const mezzSpan = 20.2; // Covers full rotated ±14.0 mezzanine square (14*sqrt(2)=19.8 < 20.2) at any yaw!

    if (isIsland) {
      // =======================================================================
      // STYLE 1: SINGLE CENTER ISLAND PLATFORM (v ∈ [-3.45, +3.45])
      // =======================================================================
      const platW = (BLUE_ISLAND_HALF_V - 0.26) * 2; // 6.38m tiled deck
      addLocalBox(stGrp, mats.subwayFloor, hallLen, 0.28, platW, 0, BLUE_FLOOR_Y - 0.14, 0, 14);
      addLocalBox(stGrp, mats.sootConcrete, hallLen, 0.96, BLUE_ISLAND_HALF_V * 2 - 0.06, 0, BLUE_FLOOR_Y - 0.76, 0, 12);
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, mats.subwaySafetyYellow, hallLen, 0.28, 0.26, 0, BLUE_FLOOR_Y - 0.14, side * (BLUE_ISLAND_HALF_V - 0.13), 8);
        addLocalBox(stGrp, egypt.goldMat, hallLen, 0.08, 0.10, 0, BLUE_FLOOR_Y - 0.04, side * (BLUE_ISLAND_HALF_V + 0.05), 8);
      }
      rotFloors.push({
        minU: -hallHalfU,
        maxU: hallHalfU,
        minV: -BLUE_ISLAND_HALF_V,
        maxV: BLUE_ISLAND_HALF_V,
        y: BLUE_FLOOR_Y,
      });

      // Narrowed Grand Center Staircase (width 2.30m -> leaves generous 2.20m walkways on BOTH sides of island!)
      const uTop = stairDir * 1.2;
      const uPitFar = stairDir * 12.2;
      const uBot = stairDir * 14.2;
      const pitMinU = Math.min(uTop, uPitFar);
      const pitMaxU = Math.max(uTop, uPitFar);
      const pitMidU = (pitMinU + pitMaxU) * 0.5;
      const pitLenU = pitMaxU - pitMinU; // 11.0m
      const stairW = 2.30;
      const pitHalfV = 1.25;

      // Rotated Mezzanine floor cut cleanly around the narrowed stairwell opening
      addMezzSlabUV(-mezzSpan, pitMinU, -mezzSpan, mezzSpan);
      addMezzSlabUV(pitMaxU, mezzSpan, -mezzSpan, mezzSpan);
      addMezzSlabUV(pitMinU, pitMaxU, -mezzSpan, -pitHalfV);
      addMezzSlabUV(pitMinU, pitMaxU, pitHalfV, mezzSpan);

      // Station ceiling at BLUE_CEIL_Y cut cleanly around the stairwell opening (exact non-overlapping spans!)
      const ceilMinSpan = pitMinU + hallHalfU + 0.3;
      const ceilMaxSpan = hallHalfU + 0.3 - pitMaxU;
      addLocalBox(stGrp, mats.sootConcrete, ceilMinSpan, 0.42, hallHalfV * 2 + 0.6, -hallHalfU - 0.3 + ceilMinSpan * 0.5, ceilY + 0.21, 0, 12);
      addLocalBox(stGrp, mats.sootConcrete, ceilMaxSpan, 0.42, hallHalfV * 2 + 0.6, pitMaxU + ceilMaxSpan * 0.5, ceilY + 0.21, 0, 12);
      for (const side of [-1, 1] as const) {
        const flankW = hallHalfV + 0.3 - pitHalfV;
        addLocalBox(stGrp, mats.sootConcrete, pitLenU, 0.42, flankW, pitMidU, ceilY + 0.21, side * (pitHalfV + flankW * 0.5), 12);
      }

      // Watertight 4-wall vertical stairwell shaft sealing Mezzanine (-15.0) down to Island Vault ceiling (-18.85)!
      const shaftH = BLUE_MEZZ_Y - ceilY + 0.10; // 3.95m
      const shaftMidY = (BLUE_MEZZ_Y + ceilY) * 0.5;
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, mats.subwayTileWall, pitLenU + 0.56, shaftH, 0.28, pitMidU, shaftMidY, side * (pitHalfV + 0.14), 10);
        egypt.addFriezeBand(stGrp, regTmp, pitLenU - 0.04, 0.42, 0.04, pitMidU, BLUE_MEZZ_Y - 1.25, side * (pitHalfV - 0.015), 'z', 2.4);
      }
      // Head & foot vertical shaft walls trimmed strictly between side shaft inner faces (|v| <= pitHalfV -> ZERO corner overlap!)
      addLocalBox(stGrp, mats.subwayTileWall, 0.28, shaftH, pitHalfV * 2, uTop - stairDir * 0.14, shaftMidY, 0, 10);
      addLocalBox(stGrp, mats.subwayTileWall, 0.28, shaftH, pitHalfV * 2, uPitFar + stairDir * 0.14, shaftMidY, 0, 10);

      // Grand Center Staircase steps + sloped Art Deco brass handrails & balusters on BOTH sides!
      addStairSteps(stGrp, uTop, 0, BLUE_MEZZ_Y, uBot, 0, BLUE_FLOOR_Y, stairW, 34, 'x');
      addSlopedStairRailings(stGrp, regTmp, uTop, 0, BLUE_MEZZ_Y, uBot, 0, BLUE_FLOOR_Y, stairW, 'x');
      addPlatformStairEnclosureAndColliders({
        parent: stGrp,
        regTmp,
        colliders: rec.colliders,
        casters: ugCasters,
        cx,
        cz,
        yaw,
        uTop,
        uBot,
        vCenter: 0,
        yHigh: BLUE_MEZZ_Y,
        yLow: BLUE_FLOOR_Y,
        stairW,
        railSides: [-1, 1],
      });

      // Mezzanine pit guardrails with Egyptian frieze trim & Winged Sun Disk portal arch (open at uTop, zero corner overlap at uPitFar!)
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, blueMosaicMat, pitLenU - 0.02, 0.96, 0.14, pitMidU - stairDir * 0.01, BLUE_MEZZ_Y + 0.48, side * (pitHalfV + 0.05), 8);
        addLocalBox(stGrp, egypt.goldMat, pitLenU - 0.02, 0.10, 0.20, pitMidU - stairDir * 0.04, BLUE_MEZZ_Y + 1.00, side * (pitHalfV + 0.05), 6);
        egypt.addFriezeBand(stGrp, regTmp, pitLenU - 0.08, 0.34, 0.04, pitMidU - stairDir * 0.04, BLUE_MEZZ_Y + 0.54, side * (pitHalfV + 0.135), 'z', 2.2);
        // Mezzanine pit & vertical shaft side collider (strictly above vault ceiling ceilY so platform below stays 100% clear!)
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, yaw, pitMidU, side * (pitHalfV + 0.12), pitLenU * 0.5, 0.16, BLUE_MEZZ_Y + 1.15, ceilY)
        );
      }
      addLocalBox(stGrp, blueMosaicMat, 0.14, 0.96, pitHalfV * 2 + 0.24, uPitFar + stairDir * 0.05, BLUE_MEZZ_Y + 0.48, 0, 6);
      addLocalBox(stGrp, egypt.goldMat, 0.20, 0.10, pitHalfV * 2 + 0.30, uPitFar + stairDir * 0.05, BLUE_MEZZ_Y + 1.00, 0, 6);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, uPitFar + stairDir * 0.05, 0, 0.16, pitHalfV + 0.1, BLUE_MEZZ_Y + 1.15, BLUE_MEZZ_Y - 0.2)
      );
      // Egyptian Winged Sun Disk Portal Arch framing the Mezzanine stair head
      egypt.addWingedSunDisk(stGrp, regTmp, uTop, BLUE_MEZZ_Y + 3.30, 0, 2.8, -stairDir * (Math.PI / 2), 0.72);
      const mezzPortalSign = new THREE.Mesh(regTmp(new THREE.BoxGeometry(0.18, 0.68, 2.8)), blueDownPlatMat);
      mezzPortalSign.position.set(uTop, BLUE_MEZZ_Y + 2.75, 0);
      signGrp.add(mezzPortalSign);

      rotStairs.push({
        minU: Math.min(uTop, uBot),
        maxU: Math.max(uTop, uBot),
        minV: -stairW * 0.5,
        maxV: stairW * 0.5,
        axis: 'u',
        dir: stairDir === 1 ? -1 : 1,
        yLow: BLUE_FLOOR_Y,
        yHigh: BLUE_MEZZ_Y,
      });

      // Sculpted Egyptian Fluted Papyrus Columns + Transverse Sandstone & Gold Ceiling Beams + Occluders!
      const colUs = stairDir === 1 ? [-20, -12, -4, 19] : [-19, 4, 12, 20];
      for (const cu of colUs) {
        // Transverse gilded Egyptian temple beam spanning across ceiling above each column pair (embedded 2cm into ceiling)
        addLocalBox(stGrp, egypt.sandstoneMat, 0.44, 0.28, hallHalfV * 2 - 0.6, cu, ceilY - 0.12, 0, 10);
        addLocalBox(stGrp, egypt.goldMat, 0.20, 0.08, hallHalfV * 2 - 0.8, cu, ceilY - 0.29, 0, 8);
        for (const cv of [-2.45, 2.45]) {
          egypt.addPapyrusColumn(stGrp, regTmp, cu, BLUE_FLOOR_Y, ceilY - 0.26, cv, 0.23);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, yaw, cu, cv, 0.28, 0.28, ceilY, BLUE_FLOOR_Y)
          );
          pushRotCaster(cu, (ceilY + BLUE_FLOOR_Y) * 0.5, cv, 0.46, ceilY - BLUE_FLOOR_Y, 0.46);
        }
      }

      // Carved Egyptian Revival Platform Benches
      const benchUs = stairDir === 1 ? [-16, -8, 20.3] : [-20.3, 8, 16];
      for (const bu of benchUs) {
        egypt.addEgyptianBench(stGrp, regTmp, bu, BLUE_FLOOR_Y, 0, 2.75, 0, 0);
        pushRotCaster(bu, BLUE_FLOOR_Y + 0.45, 0, 2.75, 0.90, 0.66);
      }

      // Monumental Centerline Egyptian Statues & Obelisk (all strictly |v| <= 0.54, leaving 2.9m walkways on BOTH sides!)
      // 1. Recumbent Egyptian Sphinx at u = -stairDir * 2.0 (facing away from stair down the grand island colonnade)
      const sphinxU = -stairDir * 2.0;
      egypt.addSphinxStatue(stGrp, regTmp, sphinxU, BLUE_FLOOR_Y, 0, -stairDir * (Math.PI / 2), 1.0);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, sphinxU, 0, 1.08, 0.55, BLUE_FLOOR_Y + 1.85, BLUE_FLOOR_Y)
      );
      pushRotCaster(sphinxU, BLUE_FLOOR_Y + 0.88, 0, 2.08, 1.76, 1.02);

      // 2. Carved Granite Obelisk with Gold Pyramidion at u = -stairDir * 12.0 (between -16 and -8 benches!)
      const obeliskU = -stairDir * 12.0;
      egypt.addEgyptianObelisk(stGrp, regTmp, obeliskU, BLUE_FLOOR_Y, 0, 4.45, 0, 0.96);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, obeliskU, 0, 0.48, 0.48, BLUE_FLOOR_Y + 4.45, BLUE_FLOOR_Y)
      );
      pushRotCaster(obeliskU, BLUE_FLOOR_Y + 2.1, 0, 0.68, 4.2, 0.68);

      // 3. Standing Anubis Jackal Guardian at u = -stairDir * 20.0 (facing inward toward platform center!)
      const anubisU = -stairDir * 20.0;
      egypt.addAnubisStatue(stGrp, regTmp, anubisU, BLUE_FLOOR_Y, 0, stairDir * (Math.PI / 2), 1.02);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, anubisU, 0, 0.48, 0.48, BLUE_FLOOR_Y + 3.1, BLUE_FLOOR_Y)
      );
      pushRotCaster(anubisU, BLUE_FLOOR_Y + 1.52, 0, 0.78, 3.04, 0.78);

      // 4. Seated Pharaoh Guardian at u = stairDir * 16.6 (welcoming riders stepping off the grand stairs!)
      const pharaohU = stairDir * 16.6;
      egypt.addPharaohStatue(stGrp, regTmp, pharaohU, BLUE_FLOOR_Y, 0, -stairDir * (Math.PI / 2), 1.0);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, pharaohU, 0, 0.54, 0.48, BLUE_FLOOR_Y + 2.95, BLUE_FLOOR_Y)
      );
      pushRotCaster(pharaohU, BLUE_FLOOR_Y + 1.45, 0, 0.96, 2.90, 0.84);

      // Twin Glowing Offering Braziers flanking the grand stair arrival on the island
      for (const side of [-1, 1] as const) {
        egypt.addEgyptianBrazier(stGrp, regTmp, uBot + stairDir * 0.25, BLUE_FLOOR_Y, side * 1.45, 0.96);
      }

      // Station wall plaques cleanly proud of mosaic wall band + double-sided hanging directional signs
      for (const pu of [-16, 0, 16]) {
        addWallPlaque(pu, -1, blueStationPlaqueMat);
        addWallPlaque(pu, 1, blueStationPlaqueMat);
      }
      const dirSignU = -stairDir * 8.0;
      const d0 = new THREE.Mesh(dirBoxGeo, blueTrack0DirMat);
      d0.position.set(dirSignU, BLUE_FLOOR_Y + 3.85, -2.5);
      const d1 = new THREE.Mesh(dirBoxGeo, blueTrack1DirMat);
      d1.position.set(dirSignU, BLUE_FLOOR_Y + 3.85, 2.5);
      const dUp = new THREE.Mesh(dirBoxGeo, blueExitUpMat);
      dUp.position.set(uBot + stairDir * 0.4, BLUE_FLOOR_Y + 3.55, 0);
      dUp.rotation.y = Math.PI / 2;
      signGrp.add(d0, d1, dUp);

      // Dim Egyptian Lotus-Chalice Pendant Lamps & Shadow Cones
      const lampUs = stairDir === 1 ? [-18, -9, 0, 19] : [-19, 0, 9, 18];
      for (const lu of lampUs) {
        egypt.addLotusPendantLamp(stGrp, regTmp, lu, ceilY, 0, 0.48);
        const [wxL, wzL] = localRotatedToWorldXZ(lu, 0, cx, cz, yaw);
        pushLightAnchor(rec.lightAnchors, wxL, wzL, 0, 0, ceilY - 0.55, 0, 0xffe2be, 0.68, 18, 1.6, rng() * 6, true, undefined, true);
        ugLights.push(makeBlueConeLight(`blue_st_${rec.key}_${lu}`, wxL, ceilY - 0.35, wzL, 0, -1, 0, 0.68, 1.32, 18, 0xffe2be, 0.20));
      }
    } else {
      // =======================================================================
      // STYLE 2: DUAL OUTSIDE SIDE PLATFORMS (v ∈ [-10.75,-6.95] & [+6.95,+10.75])
      //          with Central Egyptian Papyrus Colonnade, Over-Track Crosswalk Bridge,
      //          Narrowed Outer Platform Stairs (1.90m wide -> 1.85m clear walk-around!),
      //          10 Wall-Flanking Egyptian Statues/Obelisks, and Walkable Tunnel Service Doors!
      // =======================================================================
      const sidePlatW = BLUE_SIDE_PLAT_OUTER_V - BLUE_SIDE_PLAT_INNER_V; // 3.80m
      const sidePlatMidV = (BLUE_SIDE_PLAT_INNER_V + BLUE_SIDE_PLAT_OUTER_V) * 0.5; // 8.85m
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, mats.subwayFloor, hallLen, 0.28, sidePlatW - 0.26, 0, BLUE_FLOOR_Y - 0.14, side * (sidePlatMidV + 0.13), 12);
        addLocalBox(stGrp, mats.sootConcrete, hallLen, 0.96, sidePlatW - 0.04, 0, BLUE_FLOOR_Y - 0.76, side * sidePlatMidV, 12);
        addLocalBox(stGrp, mats.subwaySafetyYellow, hallLen, 0.28, 0.26, 0, BLUE_FLOOR_Y - 0.14, side * (BLUE_SIDE_PLAT_INNER_V + 0.13), 8);
        addLocalBox(stGrp, egypt.goldMat, hallLen, 0.08, 0.10, 0, BLUE_FLOOR_Y - 0.04, side * (BLUE_SIDE_PLAT_INNER_V - 0.05), 8);

        rotFloors.push({
          minU: -hallHalfU,
          maxU: hallHalfU,
          minV: side < 0 ? -BLUE_SIDE_PLAT_OUTER_V : BLUE_SIDE_PLAT_INNER_V,
          maxV: side < 0 ? -BLUE_SIDE_PLAT_INNER_V : BLUE_SIDE_PLAT_OUTER_V,
          y: BLUE_FLOOR_Y,
        });

        // Side platform Egyptian Revival benches (placed clear of the narrowed stairs) & non-coplanar wall plaques
        const sideBenchUs = stairDir === 1 ? [-17, -11, 12, 18] : [-18, -12, 11, 17];
        for (const bu of sideBenchUs) {
          egypt.addEgyptianBench(
            stGrp,
            regTmp,
            bu,
            BLUE_FLOOR_Y,
            side * (BLUE_SIDE_PLAT_OUTER_V - 0.48),
            2.75,
            side * 0.24,
            0
          );
          pushRotCaster(bu, BLUE_FLOOR_Y + 0.45, side * (BLUE_SIDE_PLAT_OUTER_V - 0.48), 2.75, 0.90, 0.64);
        }
        for (const pu of [-16, 0, 16]) {
          addWallPlaque(pu, side, blueStationPlaqueMat);
        }

        // 5 Heroic Egyptian Statues & Tall Obelisks nestled against each side platform's outer wall
        // (|v| = 10.16, leaving > 2.75m unobstructed boarding & walking aisle along |v| ∈ [6.95, 9.70]!)
        const faceTracksYaw = side > 0 ? Math.PI : 0;
        const statueV = side * 10.16;

        // Anubis Guardians flanking BOTH approaches to the towering tunnel-entrance waterfalls
        for (const au of [-stairDir * 20.5, stairDir * 20.8]) {
          egypt.addAnubisStatue(stGrp, regTmp, au, BLUE_FLOOR_Y, statueV, faceTracksYaw, 1.0);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, yaw, au, statueV, 0.48, 0.48, BLUE_FLOOR_Y + 3.05, BLUE_FLOOR_Y)
          );
          pushRotCaster(au, BLUE_FLOOR_Y + 1.5, statueV, 0.78, 3.0, 0.78);
        }
        // Seated Pharaoh Guardians enthroned between the platform benches
        for (const phu of [-stairDir * 14.0, stairDir * 15.0]) {
          egypt.addPharaohStatue(stGrp, regTmp, phu, BLUE_FLOOR_Y, statueV, faceTracksYaw, 1.0);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, yaw, phu, statueV, 0.48, 0.54, BLUE_FLOOR_Y + 2.95, BLUE_FLOOR_Y)
          );
          pushRotCaster(phu, BLUE_FLOOR_Y + 1.45, statueV, 0.84, 2.9, 0.96);
        }
        // Towering 5.6m Carved Granite Obelisk rising into the high 8.74m side-platform cathedral vault!
        const sideObU = -stairDir * 6.5;
        egypt.addEgyptianObelisk(stGrp, regTmp, sideObU, BLUE_FLOOR_Y, statueV, 5.6, 0, 1.0);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, yaw, sideObU, statueV, 0.50, 0.50, BLUE_FLOOR_Y + 5.6, BLUE_FLOOR_Y)
        );
        pushRotCaster(sideObU, BLUE_FLOOR_Y + 2.6, statueV, 0.72, 5.2, 0.72);
      }

      // Upper-Bridge Stair pit coordinates (oriented away from Flight 2 via stairDir!)
      const uTop = stairDir * 1.2;
      const uBridgeNear = stairDir * 6.2;
      const uBridgeFar = stairDir * 9.6;
      const uPitFar = stairDir * 6.5;
      const pitMinU = Math.min(uTop, uPitFar);
      const pitMaxU = Math.max(uTop, uPitFar);
      const pitMidU = (pitMinU + pitMaxU) * 0.5;
      const pitLenU = pitMaxU - pitMinU; // 5.3m
      const upperStairW = 2.60;
      const upperPitHalfV = 1.42;

      // Rotated Mezzanine floor at y = -15.0 (doubles as the station vault ceiling, flush with ceilY = -15.26!)
      addMezzSlabUV(-mezzSpan, pitMinU, -mezzSpan, mezzSpan);
      addMezzSlabUV(pitMaxU, mezzSpan, -mezzSpan, mezzSpan);
      addMezzSlabUV(pitMinU, pitMaxU, -mezzSpan, -upperPitHalfV);
      addMezzSlabUV(pitMinU, pitMaxU, upperPitHalfV, mezzSpan);
      // Outer ceiling bands extending seamlessly from ±mezzSpan (±20.2) out to ±hallHalfU (±24.8)
      addLocalBox(stGrp, mats.sootConcrete, 4.6, 0.28, hallHalfV * 2 + 0.6, -22.5, BLUE_MEZZ_Y - 0.14, 0, 12);
      addLocalBox(stGrp, mats.sootConcrete, 4.6, 0.28, hallHalfV * 2 + 0.6, 22.5, BLUE_MEZZ_Y - 0.14, 0, 12);

      // Mezzanine guardrails around the Upper-Bridge Stair pit (open at u = uTop, zero corner overlap at uPitFar!) + Egyptian Frieze & Winged Sun Disk
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, blueMosaicMat, pitLenU - 0.02, 0.96, 0.14, pitMidU - stairDir * 0.01, BLUE_MEZZ_Y + 0.48, side * (upperPitHalfV + 0.05), 6);
        addLocalBox(stGrp, egypt.goldMat, pitLenU - 0.02, 0.10, 0.20, pitMidU - stairDir * 0.04, BLUE_MEZZ_Y + 1.00, side * (upperPitHalfV + 0.05), 6);
        egypt.addFriezeBand(stGrp, regTmp, pitLenU - 0.08, 0.34, 0.04, pitMidU - stairDir * 0.04, BLUE_MEZZ_Y + 0.54, side * (upperPitHalfV + 0.135), 'z', 2.2);
        const upperRailMidU = (uTop + uBridgeNear) * 0.5;
        const upperRailHalfU = Math.abs(uBridgeNear - uTop) * 0.5;
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, yaw, upperRailMidU, side * (upperPitHalfV + 0.08), upperRailHalfU, 0.16, BLUE_MEZZ_Y + 1.15, BLUE_SIDE_BRIDGE_Y + 0.1)
        );
      }
      addLocalBox(stGrp, blueMosaicMat, 0.14, 0.96, upperPitHalfV * 2 + 0.24, uPitFar + stairDir * 0.05, BLUE_MEZZ_Y + 0.48, 0, 6);
      addLocalBox(stGrp, egypt.goldMat, 0.20, 0.10, upperPitHalfV * 2 + 0.30, uPitFar + stairDir * 0.05, BLUE_MEZZ_Y + 1.00, 0, 6);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, uPitFar + stairDir * 0.05, 0, 0.16, upperPitHalfV + 0.1, BLUE_MEZZ_Y + 1.15, BLUE_MEZZ_Y - 0.2)
      );
      egypt.addWingedSunDisk(stGrp, regTmp, uTop, BLUE_MEZZ_Y + 3.30, 0, 3.0, -stairDir * (Math.PI / 2), 0.72);
      const mezzPortalSign = new THREE.Mesh(regTmp(new THREE.BoxGeometry(0.18, 0.68, 3.0)), blueDownPlatMat);
      mezzPortalSign.position.set(uTop, BLUE_MEZZ_Y + 2.75, 0);
      signGrp.add(mezzPortalSign);

      // Grand Central Egyptian Papyrus Track-Divider Colonnade & Hieroglyphic Architrave Beam (v = 0, every 6m!)
      addLocalBox(stGrp, egypt.sandstoneMat, hallLen - 2.0, 0.56, 0.50, 0, BLUE_CEIL_Y - 0.22, 0, 12);
      addLocalBox(stGrp, egypt.goldMat, hallLen - 2.0, 0.08, 0.58, 0, BLUE_CEIL_Y + 0.08, 0, 10);
      addLocalBox(stGrp, egypt.goldMat, hallLen - 2.0, 0.08, 0.58, 0, BLUE_CEIL_Y - 0.52, 0, 10);
      egypt.addFriezeBand(stGrp, regTmp, hallLen - 2.4, 0.42, 0.05, 0, BLUE_CEIL_Y - 0.22, 0.27, 'z', 2.4);
      egypt.addFriezeBand(stGrp, regTmp, hallLen - 2.4, 0.42, 0.05, 0, BLUE_CEIL_Y - 0.22, -0.27, 'z', 2.4);
      for (let cu = -21; cu <= 21; cu += 6) {
        egypt.addPapyrusColumn(stGrp, regTmp, cu, BLUE_RAIL_Y - 0.16, BLUE_CEIL_Y - 0.50, 0, 0.24);
        pushRotCaster(cu, (BLUE_CEIL_Y + BLUE_RAIL_Y) * 0.5, 0, 0.48, BLUE_CEIL_Y - BLUE_RAIL_Y, 0.48);
        // Decorative gilded pyramidion finial perched atop the architrave (clear of crosswalk bridge!)
        if (Math.abs(cu - (uBridgeNear + uBridgeFar) * 0.5) > 2.6) {
          const fin = new THREE.Mesh(regTmp(new THREE.ConeGeometry(0.24, 0.48, 4)), egypt.goldMat);
          fin.position.set(cu, BLUE_CEIL_Y + 0.36, 0);
          fin.rotation.y = Math.PI / 4;
          stGrp.add(fin);
        }
      }

      // Short Upper-Bridge Stair (-15.0 -> -18.2) + sloped brass handrails & balusters
      addStairSteps(stGrp, uTop, 0, BLUE_MEZZ_Y, uBridgeNear, 0, BLUE_SIDE_BRIDGE_Y, upperStairW, 12, 'x');
      addSlopedStairRailings(stGrp, regTmp, uTop, 0, BLUE_MEZZ_Y, uBridgeNear, 0, BLUE_SIDE_BRIDGE_Y, upperStairW, 'x');
      rotStairs.push({
        minU: Math.min(uTop, uBridgeNear),
        maxU: Math.max(uTop, uBridgeNear),
        minV: -upperStairW * 0.5 - 0.05,
        maxV: upperStairW * 0.5 + 0.05,
        axis: 'u',
        dir: stairDir === 1 ? -1 : 1,
        yLow: BLUE_SIDE_BRIDGE_Y,
        yHigh: BLUE_MEZZ_Y,
      });

      // Over-Track Crosswalk Bridge Deck (y = -18.2, 2.1m clear above Blue trains!) + Egyptian Frieze & Winged Sun Disk!
      const bridgeMidU = (uBridgeNear + uBridgeFar) * 0.5;
      addLocalBox(stGrp, mats.romanTravertine, 3.5, 0.34, 21.4, bridgeMidU, BLUE_SIDE_BRIDGE_Y - 0.17, 0, 12);
      addLocalBox(stGrp, blueMosaicMat, 0.16, 1.05, 21.3, uBridgeFar + stairDir * 0.02, BLUE_SIDE_BRIDGE_Y + 0.52, 0, 10);
      addLocalBox(stGrp, egypt.goldMat, 0.22, 0.10, 21.4, uBridgeFar + stairDir * 0.02, BLUE_SIDE_BRIDGE_Y + 1.08, 0, 10);
      egypt.addFriezeBand(
        stGrp,
        regTmp,
        0.05,
        0.48,
        21.0,
        uBridgeFar + stairDir * 0.12,
        BLUE_SIDE_BRIDGE_Y + 0.52,
        0,
        'x',
        2.4
      );
      egypt.addWingedSunDisk(
        stGrp,
        regTmp,
        uBridgeFar + stairDir * 0.15,
        BLUE_SIDE_BRIDGE_Y - 0.14,
        0,
        4.6,
        stairDir * (Math.PI / 2),
        0.78
      );
      // Inner bridge railings leaving center upper stair (|v| <= 1.42) & narrowed outer platform stairs (|v| >= 8.80) open!
      const innerRailMinV = upperPitHalfV; // 1.42
      const innerRailMaxV = 8.75; // leaves |v| ∈ [8.80, 10.70] open for outer platform stairs!
      const innerRailLen = innerRailMaxV - innerRailMinV; // 7.33m
      const innerRailMidV = (innerRailMinV + innerRailMaxV) * 0.5; // 5.085m
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, blueMosaicMat, 0.16, 1.05, innerRailLen, uBridgeNear - stairDir * 0.02, BLUE_SIDE_BRIDGE_Y + 0.52, side * innerRailMidV, 8);
        addLocalBox(stGrp, egypt.goldMat, 0.22, 0.10, innerRailLen + 0.1, uBridgeNear - stairDir * 0.02, BLUE_SIDE_BRIDGE_Y + 1.08, side * innerRailMidV, 8);
        egypt.addFriezeBand(
          stGrp,
          regTmp,
          0.05,
          0.46,
          innerRailLen - 0.1,
          uBridgeNear - stairDir * 0.12,
          BLUE_SIDE_BRIDGE_Y + 0.52,
          side * innerRailMidV,
          'x',
          2.2
        );
        // Glowing brass & alabaster lotus braziers seated atop the bridge stair-mouth balustrade coping
        egypt.addEgyptianBrazier(stGrp, regTmp, uBridgeNear - stairDir * 0.02, BLUE_SIDE_BRIDGE_Y + 1.13, side * 1.56, 0.56);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, yaw, uBridgeNear - stairDir * 0.02, side * innerRailMidV, 0.18, innerRailLen * 0.5, BLUE_SIDE_BRIDGE_Y + 1.2, BLUE_SIDE_BRIDGE_Y - 0.2)
        );
      }
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, uBridgeFar + stairDir * 0.02, 0, 0.18, 10.7, BLUE_SIDE_BRIDGE_Y + 1.2, BLUE_SIDE_BRIDGE_Y - 0.2)
      );
      rotFloors.push({
        minU: Math.min(uBridgeNear, uBridgeFar),
        maxU: Math.max(uBridgeNear, uBridgeFar),
        minV: -10.65,
        maxV: 10.65,
        y: BLUE_SIDE_BRIDGE_Y,
      });

      // Twin Narrowed Side Platform Staircases (1.90m wide flush against outer walls -> leaves 1.85m clear platform walkway around them!)
      const uSideBot = -stairDir * 2.8;
      const sideStairW = 1.90;
      for (const side of [-1, 1] as const) {
        const svMid = side * 9.75; // spans |v| ∈ [8.80, 10.70], leaving |v| ∈ [6.95, 8.80] = 1.85m wide walkable aisle!
        addStairSteps(stGrp, uBridgeNear, svMid, BLUE_SIDE_BRIDGE_Y, uSideBot, svMid, BLUE_FLOOR_Y, sideStairW, 22, 'x');
        addSlopedStairRailings(stGrp, regTmp, uBridgeNear, svMid, BLUE_SIDE_BRIDGE_Y, uSideBot, svMid, BLUE_FLOOR_Y, sideStairW, 'x');
        addPlatformStairEnclosureAndColliders({
          parent: stGrp,
          regTmp,
          colliders: rec.colliders,
          casters: ugCasters,
          cx,
          cz,
          yaw,
          uTop: uBridgeNear,
          uBot: uSideBot,
          vCenter: svMid,
          yHigh: BLUE_SIDE_BRIDGE_Y,
          yLow: BLUE_FLOOR_Y,
          stairW: sideStairW,
          railSides: [side > 0 ? -1 : 1],
        });
        rotStairs.push({
          minU: Math.min(uSideBot, uBridgeNear),
          maxU: Math.max(uSideBot, uBridgeNear),
          minV: side < 0 ? -10.70 : 8.80,
          maxV: side < 0 ? -8.80 : 10.70,
          axis: 'u',
          dir: stairDir === 1 ? 1 : -1,
          yLow: BLUE_FLOOR_Y,
          yHigh: BLUE_SIDE_BRIDGE_Y,
        });
      }

      // Double-sided directional track signs hanging cleanly from Crosswalk Bridge
      const d0 = new THREE.Mesh(dirBoxGeo, blueTrack0DirMat);
      d0.position.set(bridgeMidU, BLUE_SIDE_BRIDGE_Y + 2.45, -8.8);
      d0.rotation.y = Math.PI / 2;
      const d1 = new THREE.Mesh(dirBoxGeo, blueTrack1DirMat);
      d1.position.set(bridgeMidU, BLUE_SIDE_BRIDGE_Y + 2.45, 8.8);
      d1.rotation.y = Math.PI / 2;
      const dUp = new THREE.Mesh(dirBoxGeo, blueExitUpMat);
      dUp.position.set(uBridgeNear + stairDir * 0.2, BLUE_SIDE_BRIDGE_Y + 2.45, 0);
      dUp.rotation.y = Math.PI / 2;
      signGrp.add(d0, d1, dUp);

      // Dim Egyptian Lotus-Chalice Pendant Lights
      for (const lu of [-17, -6, 6, 16]) {
        for (const side of [-1, 1] as const) {
          const lv = side * 8.4;
          egypt.addLotusPendantLamp(stGrp, regTmp, lu, ceilY, lv, 0.72);
          const [wxL, wzL] = localRotatedToWorldXZ(lu, lv, cx, cz, yaw);
          pushLightAnchor(rec.lightAnchors, wxL, wzL, 0, 0, ceilY - 0.85, 0, 0xffe2be, 0.60, 18, 1.6, rng() * 6, true, undefined, true);
          if (lu === -6 || lu === 16) {
            ugLights.push(makeBlueConeLight(`blue_sst_${rec.key}_${lu}_${side}`, wxL, ceilY - 0.6, wzL, 0, -1, 0, 0.72, 1.35, 18, 0xffe2be, 0.18));
          }
        }
      }
    }

    // Build watertight shadow occluders for Egyptian statues, papyrus columns, benches & water feature pylons
    if (ugCasters.length > 0) {
      const ugOccs = ugCasters.map(buildStaticOccluderRecord);
      if (!rec.undergroundOccluders) rec.undergroundOccluders = [];
      for (let i = 0; i < ugOccs.length; i++) {
        rec.undergroundOccluders.push(ugOccs[i]);
      }
      for (let i = 0; i < ugLights.length; i++) {
        const cone = ugLights[i];
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          ugOccs,
          cone,
          cone.range + 4,
          -1,
          -1,
          0.04
        );
      }
    }

    const baked = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < baked.length; i++) {
      const m = new THREE.Mesh(baked[i].geo, baked[i].mat);
      m.receiveShadow = baked[i].receiveShadow;
      ug.add(m);
    }

    rec.blueStation = {
      worldX: cx,
      worldZ: cz,
      stationIdx: spec.idx,
      stationName: spec.name,
      platformStyle: spec.platformStyle,
      trackYaw: yaw,
      floors: rotFloors,
      stairs: rotStairs,
      transferFloors,
      transferStairs,
      undergroundLights: ugLights,
      isUndergroundVisible: false,
    };
    rec.hasBlueTunnel = true;
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, BLUE_RAIL_Y - 2.0);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 44);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 44);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 44);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 44);
  }

  // ===========================================================================
  // 3. UNION STATION GRAND CURVED BLUE LINE VAULT (-24.0 beneath Union (0, 0)!)
  // ===========================================================================
  function buildUnionBlueVault(
    cx: number,
    cz: number,
    undergroundGroup: THREE.Group,
    colliders: CollisionBox[],
    lightAnchors: LightAnchor[],
    undergroundLights: ConeLightData[],
    undergroundOccluders?: StaticOccluderRecord[]
  ): void {
    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const unionBlueCasters: StaticShadowCaster[] = [];
    const unionBlueCones: ConeLightData[] = [];

    const pushPolarCaster = (
      a: number,
      r: number,
      ly: number,
      w: number,
      h: number,
      d: number
    ) => {
      const wx = cx + BLUE_UNION_ARC_CX + r * Math.sin(a);
      const wz = cz + BLUE_UNION_ARC_CZ + r * Math.cos(a);
      pushStaticBoxCaster(unionBlueCasters, wx, wz, 0, 0, ly, 0, w, h, d, 0, a, 0);
    };

    const addBox = (
      parent: THREE.Object3D,
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      uvScale = 10
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      parent.add(m);
    };

    // Helper: creates a curved annular arc slab centered at (BLUE_UNION_ARC_CX, BLUE_UNION_ARC_CZ)
    // Angle `a` runs from -halfAng (west/NW) through 0 (south apex +4.5) to +halfAng (east/NE)
    // World point: x = cxArc + r * sin(a), z = czArc + r * cos(a)
    const addCurvedArcSlab = (
      rInner: number,
      rOuter: number,
      yBot: number,
      yTop: number,
      aStart: number,
      aEnd: number,
      segs: number,
      mat: THREE.Material
    ) => {
      const shape = new THREE.Shape();
      // Shape XY maps to (x, -z) after rotateX(-PI/2): so (x, y_shape) -> (x, 0, -y_shape)
      // Therefore y_shape = -z = -(czArc + r * cos(a)) -> let us construct centered at (0, 0) then translate!
      for (let i = 0; i <= segs; i++) {
        const a = aStart + ((aEnd - aStart) * i) / segs;
        const sx = rOuter * Math.sin(a);
        const sy = -rOuter * Math.cos(a);
        if (i === 0) shape.moveTo(sx, sy);
        else shape.lineTo(sx, sy);
      }
      for (let i = segs; i >= 0; i--) {
        const a = aStart + ((aEnd - aStart) * i) / segs;
        const sx = rInner * Math.sin(a);
        const sy = -rInner * Math.cos(a);
        shape.lineTo(sx, sy);
      }
      shape.closePath();

      const thick = yTop - yBot;
      const geo = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2); // Extrusion +Z becomes +Y, shape (sx, sy) becomes (sx, 0, -sy) = (r sin a, 0, r cos a)!
      // Apply crisp world-scale triplanar UVs so tile/travertine textures never stretch on the curve
      const pos = geo.attributes.position;
      const uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, pos.getX(i) / 10, pos.getZ(i) / 10);
      }
      regTmp(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(BLUE_UNION_ARC_CX, yBot, BLUE_UNION_ARC_CZ);
      mesh.receiveShadow = true;
      bakeGroup.add(mesh);
    };

    const vaultHalfA = BLUE_UNION_VAULT_HALF_ANG; // ±0.80 rad (±45.8°)
    const platHalfA = BLUE_UNION_PLAT_HALF_ANG; // ±0.72 rad (±41.3°)
    const vaultCeilY = -18.55;
    const wallH = vaultCeilY - (BLUE_RAIL_Y - 0.35);

    // 1. Curved Vault Sub-Floor & Coffered Curved Ceiling Slab (with stair opening cut above Flight 2)
    addCurvedArcSlab(
      BLUE_UNION_INNER_GALLERY_R_MIN - 0.4,
      BLUE_UNION_OUTER_GALLERY_R_MAX + 0.4,
      BLUE_RAIL_Y - 0.52,
      BLUE_RAIL_Y - 0.16,
      -vaultHalfA,
      vaultHalfA,
      28,
      mats.sootConcrete
    );
    // Split curved ceiling into 3 annular bands around the stair opening (leaving R ∈ [31.5..36.2], a ∈ [-0.26..+0.12] open for Flight 1/2!)
    addCurvedArcSlab(
      BLUE_UNION_INNER_GALLERY_R_MIN - 0.4,
      BLUE_UNION_ISLAND_R_MIN + 0.4,
      vaultCeilY,
      vaultCeilY + 0.42,
      -vaultHalfA,
      vaultHalfA,
      28,
      mats.sootConcrete
    );
    addCurvedArcSlab(
      BLUE_UNION_ISLAND_R_MAX - 0.4,
      BLUE_UNION_OUTER_GALLERY_R_MAX + 0.4,
      vaultCeilY,
      vaultCeilY + 0.42,
      -vaultHalfA,
      vaultHalfA,
      28,
      mats.sootConcrete
    );
    addCurvedArcSlab(
      BLUE_UNION_ISLAND_R_MIN + 0.4,
      BLUE_UNION_ISLAND_R_MAX - 0.4,
      vaultCeilY,
      vaultCeilY + 0.42,
      -vaultHalfA,
      -0.32,
      12,
      mats.sootConcrete
    );
    addCurvedArcSlab(
      BLUE_UNION_ISLAND_R_MIN + 0.4,
      BLUE_UNION_ISLAND_R_MAX - 0.4,
      vaultCeilY,
      vaultCeilY + 0.42,
      0.22,
      vaultHalfA,
      12,
      mats.sootConcrete
    );

    // 2. Curved Center Island Platform (R ∈ [30.75, 37.25]) with curved yellow safety edges & gilded coping!
    addCurvedArcSlab(
      BLUE_UNION_ISLAND_R_MIN + 0.26,
      BLUE_UNION_ISLAND_R_MAX - 0.26,
      BLUE_FLOOR_Y - 0.26,
      BLUE_FLOOR_Y,
      -platHalfA,
      platHalfA,
      28,
      mats.romanTravertine
    );
    addCurvedArcSlab(
      BLUE_UNION_ISLAND_R_MIN + 0.04,
      BLUE_UNION_ISLAND_R_MAX - 0.04,
      BLUE_RAIL_Y - 0.16,
      BLUE_FLOOR_Y - 0.26,
      -platHalfA,
      platHalfA,
      24,
      mats.sootConcrete
    );
    // Curved Yellow Safety Strips + Curved Pharaonic Gold Coping on BOTH inner & outer island edges
    addCurvedArcSlab(BLUE_UNION_ISLAND_R_MIN, BLUE_UNION_ISLAND_R_MIN + 0.26, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 28, mats.subwaySafetyYellow);
    addCurvedArcSlab(BLUE_UNION_ISLAND_R_MAX - 0.26, BLUE_UNION_ISLAND_R_MAX, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 28, mats.subwaySafetyYellow);
    addCurvedArcSlab(BLUE_UNION_ISLAND_R_MIN - 0.08, BLUE_UNION_ISLAND_R_MIN, BLUE_FLOOR_Y - 0.09, BLUE_FLOOR_Y, -platHalfA, platHalfA, 28, egypt.goldMat);
    addCurvedArcSlab(BLUE_UNION_ISLAND_R_MAX, BLUE_UNION_ISLAND_R_MAX + 0.08, BLUE_FLOOR_Y - 0.09, BLUE_FLOOR_Y, -platHalfA, platHalfA, 28, egypt.goldMat);

    // 3. Curved Outer Gallery Side Platforms hugging BOTH curved vault walls!
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN, BLUE_UNION_INNER_GALLERY_R_MAX - 0.26, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 24, mats.subwayFloor);
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MAX - 0.26, BLUE_UNION_INNER_GALLERY_R_MAX, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 24, mats.subwaySafetyYellow);
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN, BLUE_UNION_INNER_GALLERY_R_MAX - 0.04, BLUE_RAIL_Y - 0.16, BLUE_FLOOR_Y - 0.26, -platHalfA, platHalfA, 20, mats.sootConcrete);

    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MIN + 0.26, BLUE_UNION_OUTER_GALLERY_R_MAX, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 24, mats.subwayFloor);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MIN, BLUE_UNION_OUTER_GALLERY_R_MIN + 0.26, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 24, mats.subwaySafetyYellow);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MIN + 0.04, BLUE_UNION_OUTER_GALLERY_R_MAX, BLUE_RAIL_Y - 0.16, BLUE_FLOOR_Y - 0.26, -platHalfA, platHalfA, 20, mats.sootConcrete);

    // 4. Curved Vault Outer Walls (R = 23.35 & R = 44.65) with Royal Sapphire Mosaic, Egyptian Dado, Gold Cavetto Cornice & Curved Hieroglyphic Frieze!
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN - 0.45, BLUE_UNION_INNER_GALLERY_R_MIN, BLUE_RAIL_Y - 0.35, vaultCeilY, -vaultHalfA, vaultHalfA, 28, mats.subwayTileWall);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MAX, BLUE_UNION_OUTER_GALLERY_R_MAX + 0.45, BLUE_RAIL_Y - 0.35, vaultCeilY, -vaultHalfA, vaultHalfA, 28, mats.subwayTileWall);
    // Offset 0.01m proud of curved wall faces to prevent back-face coplanarity (exact vertical match with tunnels!)
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN + 0.01, BLUE_UNION_INNER_GALLERY_R_MIN + 0.09, BLUE_FLOOR_Y + 2.35, BLUE_FLOOR_Y + 2.85, -vaultHalfA, vaultHalfA, 28, blueMosaicMat);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MAX - 0.09, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.01, BLUE_FLOOR_Y + 2.35, BLUE_FLOOR_Y + 2.85, -vaultHalfA, vaultHalfA, 28, blueMosaicMat);
    // Curved gold & turquoise Egyptian wall moldings + basalt dado + sandstone/gold ceiling cornice (overlapped cleanly -> zero coplanars!)
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN + 0.01, BLUE_UNION_INNER_GALLERY_R_MIN + 0.10, BLUE_FLOOR_Y, BLUE_FLOOR_Y + 0.95, -platHalfA, platHalfA, 28, egypt.basaltMat);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MAX - 0.10, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.01, BLUE_FLOOR_Y, BLUE_FLOOR_Y + 0.95, -platHalfA, platHalfA, 28, egypt.basaltMat);
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN + 0.01, BLUE_UNION_INNER_GALLERY_R_MIN + 0.12, BLUE_FLOOR_Y + 0.93, BLUE_FLOOR_Y + 1.02, -platHalfA, platHalfA, 28, egypt.goldMat);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MAX - 0.12, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.01, BLUE_FLOOR_Y + 0.93, BLUE_FLOOR_Y + 1.02, -platHalfA, platHalfA, 28, egypt.goldMat);
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN + 0.01, BLUE_UNION_INNER_GALLERY_R_MIN + 0.24, vaultCeilY - 0.30, vaultCeilY + 0.02, -vaultHalfA, vaultHalfA, 28, egypt.sandstoneMat);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MAX - 0.24, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.01, vaultCeilY - 0.30, vaultCeilY + 0.02, -vaultHalfA, vaultHalfA, 28, egypt.sandstoneMat);
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN + 0.01, BLUE_UNION_INNER_GALLERY_R_MIN + 0.30, vaultCeilY - 0.38, vaultCeilY - 0.29, -vaultHalfA, vaultHalfA, 28, egypt.goldMat);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MAX - 0.30, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.01, vaultCeilY - 0.38, vaultCeilY - 0.29, -vaultHalfA, vaultHalfA, 28, egypt.goldMat);

    // Segmented Curved Hieroglyphic & Lotus Frieze Band cleanly above the curved plaques (ZERO concave chord clipping!)
    const friezeSegs = 16;
    for (let i = 0; i < friezeSegs; i++) {
      const a0 = -platHalfA + ((2 * platHalfA) * i) / friezeSegs;
      const a1 = -platHalfA + ((2 * platHalfA) * (i + 1)) / friezeSegs;
      const am = (a0 + a1) * 0.5;
      const da = a1 - a0;
      const fGrp = new THREE.Group();
      fGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      fGrp.rotation.y = am;
      bakeGroup.add(fGrp);

      const inChord = BLUE_UNION_INNER_GALLERY_R_MIN * da + 0.04;
      const outChord = BLUE_UNION_OUTER_GALLERY_R_MAX * da + 0.04;
      egypt.addFriezeBand(fGrp, regTmp, inChord, 0.54, 0.05, 0, BLUE_FLOOR_Y + 3.60, BLUE_UNION_INNER_GALLERY_R_MIN + 0.09, 'z', 2.2);
      egypt.addFriezeBand(fGrp, regTmp, outChord, 0.54, 0.05, 0, BLUE_FLOOR_Y + 3.60, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.14, 'z', 2.2);
    }

    // Segmented OBB colliders along curved vault walls
    const wallColSegs = 12;
    for (let i = 0; i < wallColSegs; i++) {
      const a0 = -vaultHalfA + ((2 * vaultHalfA) * i) / wallColSegs;
      const a1 = -vaultHalfA + ((2 * vaultHalfA) * (i + 1)) / wallColSegs;
      const am = (a0 + a1) * 0.5;
      const da = a1 - a0;
      const tangYaw = Math.atan2(Math.sin(am), Math.cos(am)); // aligns local +X with tangent (cos am, -sin am)
      for (const wr of [BLUE_UNION_INNER_GALLERY_R_MIN - 0.22, BLUE_UNION_OUTER_GALLERY_R_MAX + 0.22]) {
        const wxW = cx + BLUE_UNION_ARC_CX + wr * Math.sin(am);
        const wzW = cz + BLUE_UNION_ARC_CZ + wr * Math.cos(am);
        colliders.push(
          localRotatedBoxToWorldOBB(wxW, wzW, tangYaw, 0, 0, wr * da * 0.52, 0.34, vaultCeilY, BLUE_RAIL_Y - 0.4)
        );
      }
    }

    // 5. Curved Twin Steel Tracks (R_inner = 28.8m Track 1 & R_outer = 39.2m Track 0) + Radial Wooden Sleepers
    const unionTies: BlueTiePlacement[] = [];
    for (const rTrack of [BLUE_UNION_ARC_R - BLUE_TRACK_HALF_SEP, BLUE_UNION_ARC_R + BLUE_TRACK_HALF_SEP]) {
      addCurvedArcSlab(rTrack - 1.75, rTrack + 1.75, BLUE_RAIL_Y - 0.24, BLUE_RAIL_Y - 0.04, -vaultHalfA, vaultHalfA, 32, mats.gravelBallast);
      addCurvedArcSlab(rTrack - 0.77, rTrack - 0.66, BLUE_RAIL_Y - 0.08, BLUE_RAIL_Y + 0.04, -vaultHalfA, vaultHalfA, 36, mats.streetcarRailSteel);
      addCurvedArcSlab(rTrack + 0.66, rTrack + 0.77, BLUE_RAIL_Y - 0.08, BLUE_RAIL_Y + 0.04, -vaultHalfA, vaultHalfA, 36, mats.streetcarRailSteel);

      const tieCount = Math.round((rTrack * (vaultHalfA * 2)) / 1.45);
      for (let i = 0; i < tieCount; i++) {
        const a = -vaultHalfA + ((vaultHalfA * 2) * (i + 0.5)) / tieCount;
        const sa = Math.sin(a);
        const ca = Math.cos(a);
        unionTies.push({
          x: BLUE_UNION_ARC_CX + rTrack * sa,
          y: BLUE_RAIL_Y - 0.08,
          z: BLUE_UNION_ARC_CZ + rTrack * ca,
          cosYaw: ca,
          sinYaw: sa,
        });
      }
    }
    if (unionTies.length > 0) {
      const unionTiesMesh = new THREE.Mesh(buildBlueTiesGeometry(unionTies), mats.weatheredWood);
      unionTiesMesh.receiveShadow = true;
      undergroundGroup.add(unionTiesMesh);
    }

    // 6. Radial Egyptian Vault Ribs, Fluted Papyrus Columns, Twin Sphinxes, 8 Wall Statues, Curved Benches, Plaques & Lotus Lanterns!
    const unionBluePlaqueMat = mats.createBlueLineSignMaterial('Union Station', 'BLUE LINE · CURVED VAULT');
    const unionNwDirMat = mats.createBlueLineSignMaterial('BLUE LOOP · 30° NW →');
    const unionNeDirMat = mats.createBlueLineSignMaterial('← BLUE LOOP · 30° NE');
    const unionUpMat = mats.createBlueLineSignMaterial('↑ RED / GREEN / UNION HALL');
    const uPlaqueGeo = regTmp(new THREE.PlaneGeometry(4.6, 1.15));
    const uDirBoxGeo = regTmp(new THREE.BoxGeometry(3.8, 0.68, 0.10));

    const ribCount = 9;
    for (let i = 0; i < ribCount; i++) {
      const a = -platHalfA + ((platHalfA * 2) * i) / (ribCount - 1);
      const rGrp = new THREE.Group();
      rGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      rGrp.rotation.y = a;
      bakeGroup.add(rGrp);

      // Overhead radial Egyptian sandstone & gold coffered ceiling arch rib spanning full curved vault width (embedded 2cm into ceiling)!
      const isStairGap = a > -0.32 && a < 0.22;
      if (!isStairGap) {
        addBox(rGrp, egypt.sandstoneMat, 0.44, 0.36, 20.8, 0, vaultCeilY - 0.16, BLUE_UNION_ARC_R, 10);
        addBox(rGrp, egypt.goldMat, 0.22, 0.08, 20.6, 0, vaultCeilY - 0.37, BLUE_UNION_ARC_R, 8);
      }

      // Fluted Egyptian Papyrus Columns along the curved island (skip stair landing zone & waterfall end tips i=0, 8!)
      if (!isStairGap) {
        if (i !== 0 && i !== ribCount - 1) {
          for (const cr of [BLUE_UNION_ISLAND_R_MIN + 1.0, BLUE_UNION_ISLAND_R_MAX - 1.0]) {
            egypt.addPapyrusColumn(rGrp, regTmp, 0, BLUE_FLOOR_Y, vaultCeilY - 0.36, cr, 0.24);
            const colWx = cx + BLUE_UNION_ARC_CX + cr * Math.sin(a);
            const colWz = cz + BLUE_UNION_ARC_CZ + cr * Math.cos(a);
            colliders.push(localBoxToWorldAABB(colWx, colWz, 0, 0, 0, 0.28, 0.28, vaultCeilY, BLUE_FLOOR_Y));
            pushPolarCaster(a, cr, (vaultCeilY + BLUE_FLOOR_Y) * 0.5, 0.48, vaultCeilY - BLUE_FLOOR_Y, 0.48);
          }
        }
        // Curved-aligned Egyptian Revival island bench between columns at i=1, 7
        if (i === 1 || i === 7) {
          egypt.addEgyptianBench(rGrp, regTmp, 0, BLUE_FLOOR_Y, BLUE_UNION_ARC_R, 2.7, 0, 0);
          pushPolarCaster(a, BLUE_UNION_ARC_R, BLUE_FLOOR_Y + 0.45, 2.7, 0.90, 0.66);
        }
        // Twin Monumental Recumbent Egyptian Sphinxes welcoming riders onto the curved island at i=2 (-0.36) & i=6 (+0.36)!
        if (i === 2 || i === 6) {
          egypt.addSphinxStatue(rGrp, regTmp, 0, BLUE_FLOOR_Y, BLUE_UNION_ARC_R, i === 2 ? Math.PI / 2 : -Math.PI / 2, 1.05);
          const spWx = cx + BLUE_UNION_ARC_CX + BLUE_UNION_ARC_R * Math.sin(a);
          const spWz = cz + BLUE_UNION_ARC_CZ + BLUE_UNION_ARC_R * Math.cos(a);
          colliders.push(
            localRotatedBoxToWorldOBB(spWx, spWz, a, 0, 0, 1.12, 0.58, BLUE_FLOOR_Y + 1.9, BLUE_FLOOR_Y)
          );
          pushPolarCaster(a, BLUE_UNION_ARC_R, BLUE_FLOOR_Y + 0.90, 2.15, 1.80, 1.05);
        }

        // Dim Egyptian Lotus-Chalice Pendant Lantern on every rib
        egypt.addLotusPendantLamp(rGrp, regTmp, 0, vaultCeilY - 0.36, BLUE_UNION_ARC_R, 0.50);

        const lxW = cx + BLUE_UNION_ARC_CX + BLUE_UNION_ARC_R * Math.sin(a);
        const lzW = cz + BLUE_UNION_ARC_CZ + BLUE_UNION_ARC_R * Math.cos(a);
        pushLightAnchor(lightAnchors, lxW, lzW, 0, 0, vaultCeilY - 0.9, 0, 0xffe2be, 0.78, 20, 1.55, i * 0.7, true, undefined, true);
        if (i % 2 === 0) {
          const vCone = makeBlueConeLight(`union_blue_vault_${i}`, lxW, vaultCeilY - 0.6, lzW, 0, -1, 0, 0.72, 1.36, 20, 0xffe2be, 0.20);
          undergroundLights.push(vCone);
          unionBlueCones.push(vCone);
        }
      }

      // Curved Union Station sapphire & gold wall plaques (even i) alternating with Egyptian Wall Pilasters, Lotus Sconces & Guardian Statues (odd i)!
      if (i % 2 === 0) {
        addBox(rGrp, egypt.goldMat, 4.78, 1.30, 0.04, 0, BLUE_FLOOR_Y + 2.62, BLUE_UNION_INNER_GALLERY_R_MIN + 0.16, 4);
        addBox(rGrp, blueDarkTrimMat, 4.70, 1.22, 0.04, 0, BLUE_FLOOR_Y + 2.62, BLUE_UNION_INNER_GALLERY_R_MIN + 0.18, 4);
        addBox(rGrp, egypt.goldMat, 4.78, 1.30, 0.04, 0, BLUE_FLOOR_Y + 2.62, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.24, 4);
        addBox(rGrp, blueDarkTrimMat, 4.70, 1.22, 0.04, 0, BLUE_FLOOR_Y + 2.62, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.26, 4);
        const sGrp = new THREE.Group();
        sGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
        sGrp.rotation.y = a;
        const pIn = new THREE.Mesh(uPlaqueGeo, unionBluePlaqueMat);
        pIn.position.set(0, BLUE_FLOOR_Y + 2.62, BLUE_UNION_INNER_GALLERY_R_MIN + 0.215);
        const pOut = new THREE.Mesh(uPlaqueGeo, unionBluePlaqueMat);
        // 0.295m inward from outer wall clears the concave R=44.31m chord sagitta across full 4.6m width!
        pOut.position.set(0, BLUE_FLOOR_Y + 2.62, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.295);
        pOut.rotation.y = Math.PI;
        sGrp.add(pIn, pOut);
        undergroundGroup.add(sGrp);
      } else {
        // Wall pilasters + lotus torch sconces (sconces cleanly above pilaster cartouches!)
        egypt.addWallPilaster(rGrp, regTmp, 0, BLUE_FLOOR_Y, vaultCeilY - 0.34, BLUE_UNION_INNER_GALLERY_R_MIN + 0.02, 0, 0.68, 0.22, true);
        egypt.addLotusWallSconce(rGrp, regTmp, 0, BLUE_FLOOR_Y + 3.22, BLUE_UNION_INNER_GALLERY_R_MIN + 0.24, 0);
        egypt.addWallPilaster(rGrp, regTmp, 0, BLUE_FLOOR_Y, vaultCeilY - 0.34, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.02, Math.PI, 0.68, 0.22, true);
        egypt.addLotusWallSconce(rGrp, regTmp, 0, BLUE_FLOOR_Y + 3.22, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.24, Math.PI);

        // 8 Heroic Guardian Statues (Anubis at i=1,7; Seated Pharaoh at i=3,5) nestled cleanly along BOTH curved gallery walls!
        const isAnubis = i === 1 || i === 7;
        const rInStat = BLUE_UNION_INNER_GALLERY_R_MIN + 0.80;
        const rOutStat = BLUE_UNION_OUTER_GALLERY_R_MAX - 0.80;
        if (isAnubis) {
          egypt.addAnubisStatue(rGrp, regTmp, 0, BLUE_FLOOR_Y, rInStat, 0, 1.0);
          egypt.addAnubisStatue(rGrp, regTmp, 0, BLUE_FLOOR_Y, rOutStat, Math.PI, 1.0);
        } else {
          egypt.addPharaohStatue(rGrp, regTmp, 0, BLUE_FLOOR_Y, rInStat, 0, 1.0);
          egypt.addPharaohStatue(rGrp, regTmp, 0, BLUE_FLOOR_Y, rOutStat, Math.PI, 1.0);
        }
        for (const rStat of [rInStat, rOutStat]) {
          const swx = cx + BLUE_UNION_ARC_CX + rStat * Math.sin(a);
          const swz = cz + BLUE_UNION_ARC_CZ + rStat * Math.cos(a);
          colliders.push(localRotatedBoxToWorldOBB(swx, swz, a, 0, 0, 0.48, 0.50, BLUE_FLOOR_Y + 3.05, BLUE_FLOOR_Y));
          pushPolarCaster(a, rStat, BLUE_FLOOR_Y + 1.5, 0.82, 3.0, 0.88);
        }
      }
    }

    // End-of-vault arched stone & gold portal headwalls at ±vaultHalfA + 6 Floor-to-Ceiling Water Features + Tunnel Service Doors!
    for (const sgn of [-1, 1] as const) {
      const a = sgn * vaultHalfA;
      const inwardRotY = -sgn * (Math.PI / 2);

      const pGrp = new THREE.Group();
      pGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      pGrp.rotation.y = a;
      // Seal outer gallery ends beyond ±8.75m track envelope + ceiling step spandrel (-18.85..-18.55) so tunnel mouths frame cleanly
      addBox(pGrp, mats.subwayTileWall, 0.48, wallH, 1.75, 0, (vaultCeilY + BLUE_RAIL_Y - 0.3) * 0.5, BLUE_UNION_INNER_GALLERY_R_MIN + 0.85, 8);
      addBox(pGrp, mats.subwayTileWall, 0.48, wallH, 1.75, 0, (vaultCeilY + BLUE_RAIL_Y - 0.3) * 0.5, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.85, 8);
      addBox(pGrp, egypt.sandstoneMat, 0.48, vaultCeilY - BLUE_CEIL_Y + 0.10, 17.8, 0, (vaultCeilY + BLUE_CEIL_Y) * 0.5, BLUE_UNION_ARC_R, 10);
      addBox(pGrp, egypt.goldMat, 0.56, 0.22, 17.6, 0, BLUE_CEIL_Y - 0.06, BLUE_UNION_ARC_R, 10);
      // Gilded Winged Sun Disk Portal Header crowning each curved tunnel entrance!
      egypt.addWingedSunDisk(pGrp, regTmp, -sgn * 0.29, BLUE_CEIL_Y - 0.16, BLUE_UNION_ARC_R, 5.4, inwardRotY, 0.80);
      bakeGroup.add(pGrp);

      // Twin Monumental Double-Sided Floor-to-Ceiling Curved Island-End Water Features (a = ±0.688, R = 34.0)!
      // Spans R ∈ [32.20, 35.80] inside the R ∈ [30.75, 37.25] island (1.45m clear margins on BOTH sides!)
      const islWfAng = sgn * 0.688;
      const islWfGrp = new THREE.Group();
      islWfGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      islWfGrp.rotation.y = islWfAng;
      bakeGroup.add(islWfGrp);

      const islWfFxGrp = new THREE.Group();
      islWfFxGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      islWfFxGrp.rotation.y = islWfAng;
      undergroundGroup.add(islWfFxGrp);

      egypt.addTunnelWaterFeature({
        parent: islWfGrp,
        fxParent: islWfFxGrp,
        regTmp,
        x: 0,
        yFloor: BLUE_FLOOR_Y,
        yCeil: vaultCeilY,
        z: BLUE_UNION_ARC_R,
        rotY: inwardRotY,
        waterWidth: 2.75,
        basinDepth: 0.52,
        doubleSided: true,
        includeWingedCrown: true,
      });
      const islWfWx = cx + BLUE_UNION_ARC_CX + BLUE_UNION_ARC_R * Math.sin(islWfAng);
      const islWfWz = cz + BLUE_UNION_ARC_CZ + BLUE_UNION_ARC_R * Math.cos(islWfAng);
      colliders.push(
        localRotatedBoxToWorldOBB(islWfWx, islWfWz, islWfAng, 0, 0, 0.70, 1.80, vaultCeilY, BLUE_FLOOR_Y - 0.1)
      );
      pushPolarCaster(islWfAng, BLUE_UNION_ARC_R, (BLUE_FLOOR_Y + vaultCeilY) * 0.5, 1.28, vaultCeilY - BLUE_FLOOR_Y, 3.55);
      const islLitAng = sgn * 0.645;
      pushLightAnchor(
        lightAnchors,
        cx + BLUE_UNION_ARC_CX + BLUE_UNION_ARC_R * Math.sin(islLitAng),
        cz + BLUE_UNION_ARC_CZ + BLUE_UNION_ARC_R * Math.cos(islLitAng),
        0,
        0,
        BLUE_FLOOR_Y + 2.2,
        0,
        0x62dce8,
        0.62,
        14,
        1.6,
        sgn > 0 ? 1.2 : 3.8,
        true
      );

      // Walkable Steel-Framed Tunnel Service Doors + 4 Floor-to-Ceiling Gallery-Cheek Water Features at a = ±platHalfA!
      const doorAng = sgn * platHalfA;
      const doorH = 2.38;
      const dPortalGrp = new THREE.Group();
      dPortalGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      dPortalGrp.rotation.y = doorAng;
      bakeGroup.add(dPortalGrp);

      const dSignGrp = new THREE.Group();
      dSignGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      dSignGrp.rotation.y = doorAng;
      undergroundGroup.add(dSignGrp);

      const galleryDoors: Array<{
        rCenter: number;
        rTrackEdge: number;
        rWallEdge: number;
        cheekMidR: number;
        cheekW: number;
        edgeBarR: number;
        edgeBarW: number;
      }> = [
        {
          rCenter: 25.95,
          rTrackEdge: 26.55,
          rWallEdge: 25.35,
          cheekMidR: 24.475,
          cheekW: 1.75,
          edgeBarR: 26.70,
          edgeBarW: 0.30,
        }, // Inner gallery tunnel-aligned opening
        {
          rCenter: 42.05,
          rTrackEdge: 41.45,
          rWallEdge: 42.65,
          cheekMidR: 43.525,
          cheekW: 1.75,
          edgeBarR: 41.30,
          edgeBarW: 0.30,
        }, // Outer gallery tunnel-aligned opening
      ];
      for (const gd of galleryDoors) {
        // Side bulkhead cheek & track-edge safety barrier framing the service door cleanly onto the 3 curved steps
        const cheekH = vaultCeilY - BLUE_FLOOR_Y;
        addBox(dPortalGrp, mats.subwayTileWall, 0.26, cheekH, gd.cheekW, 0, BLUE_FLOOR_Y + cheekH * 0.5, gd.cheekMidR, 8);
        addBox(dPortalGrp, blueDarkTrimMat, 0.14, 1.05, gd.edgeBarW, 0, BLUE_FLOOR_Y + 0.525, gd.edgeBarR, 4);
        addBox(dPortalGrp, egypt.goldMat, 0.18, 0.08, gd.edgeBarW + 0.04, 0, BLUE_FLOOR_Y + 1.07, gd.edgeBarR, 4);
        const cheekWx = cx + BLUE_UNION_ARC_CX + gd.cheekMidR * Math.sin(doorAng);
        const cheekWz = cz + BLUE_UNION_ARC_CZ + gd.cheekMidR * Math.cos(doorAng);
        colliders.push(
          localRotatedBoxToWorldOBB(cheekWx, cheekWz, doorAng, 0, 0, 0.18, gd.cheekW * 0.5, vaultCeilY, BLUE_FLOOR_Y - 0.2)
        );

        // Floor-to-Ceiling Egyptian Cheek Water Feature mounted flush on the platform side of each gallery cheek
        // Fits cleanly within gd.cheekW (1.70m inside 1.75m), leaving the service door 100% open & walkable!
        egypt.addTunnelWaterFeature({
          parent: dPortalGrp,
          fxParent: dSignGrp,
          regTmp,
          x: -sgn * 0.24,
          yFloor: BLUE_FLOOR_Y,
          yCeil: vaultCeilY,
          z: gd.cheekMidR,
          rotY: inwardRotY,
          waterWidth: 1.04,
          basinDepth: 0.48,
          doubleSided: false,
          includeWingedCrown: true,
        });
        colliders.push(
          localRotatedBoxToWorldOBB(cheekWx, cheekWz, doorAng, -sgn * 0.46, 0, 0.34, 0.84, BLUE_FLOOR_Y + 0.72, BLUE_FLOOR_Y - 0.1)
        );
        pushPolarCaster(doorAng, gd.cheekMidR, (BLUE_FLOOR_Y + vaultCeilY) * 0.5, 0.62, vaultCeilY - BLUE_FLOOR_Y, 1.68);
        const chLitAng = doorAng - sgn * 0.03;
        pushLightAnchor(
          lightAnchors,
          cx + BLUE_UNION_ARC_CX + gd.cheekMidR * Math.sin(chLitAng),
          cz + BLUE_UNION_ARC_CZ + gd.cheekMidR * Math.cos(chLitAng),
          0,
          0,
          BLUE_FLOOR_Y + 2.1,
          0,
          0x62dce8,
          0.46,
          12,
          1.6,
          gd.cheekMidR * 0.1,
          true
        );

        // Steel jambs & lintel
        addBox(dPortalGrp, mats.rustedIron, 0.20, doorH, 0.14, 0, BLUE_FLOOR_Y + doorH * 0.5, gd.rTrackEdge, 4);
        addBox(dPortalGrp, mats.rustedIron, 0.20, doorH, 0.14, 0, BLUE_FLOOR_Y + doorH * 0.5, gd.rWallEdge, 4);
        addBox(dPortalGrp, mats.rustedIron, 0.22, 0.22, 1.38, 0, BLUE_FLOOR_Y + doorH + 0.11, gd.rCenter, 4);
        // Ajar steel door leaf swung wide open (~72° outward into the tunnel, away from platform)
        const leafGrp = new THREE.Group();
        leafGrp.position.set(0, BLUE_FLOOR_Y, gd.rWallEdge);
        const dirR = gd.rTrackEdge > gd.rWallEdge ? 1 : -1;
        leafGrp.rotation.y = sgn * dirR * 1.25;
        addBox(leafGrp, serviceDoorMat, 0.08, doorH - 0.08, 1.08, 0, (doorH - 0.08) * 0.5, dirR * 0.54, 4);
        addBox(leafGrp, mats.subwaySafetyYellow, 0.10, 0.16, 1.04, 0, 0.20, dirR * 0.54, 4);
        addBox(leafGrp, mats.agedBrass, 0.14, 0.06, 0.16, 0, 1.06, dirR * 0.94, 4);
        dPortalGrp.add(leafGrp);

        // Overhead SERVICE · TUNNEL sign cleanly offset proud of lintel toward the platform
        const uSvcSign = new THREE.Mesh(regTmp(new THREE.BoxGeometry(0.08, 0.34, 1.28)), serviceSignMat);
        uSvcSign.position.set(-sgn * 0.16, BLUE_FLOOR_Y + doorH + 0.12, gd.rCenter);
        dSignGrp.add(uSvcSign);

        // 3 solid curved service steps descending from platHalfA (BLUE_FLOOR_Y) smoothly onto tunnel sub-floor (BLUE_RAIL_Y - 0.16)
        const stepCount = 3;
        const aSpan = (vaultHalfA - platHalfA) * 0.80;
        const yDrop = BLUE_FLOOR_Y - (BLUE_RAIL_Y - 0.16);
        for (let si = 0; si < stepCount; si++) {
          const sa0 = sgn * (platHalfA + (aSpan * si) / stepCount);
          const sa1 = sgn * (platHalfA + (aSpan * (si + 1)) / stepCount);
          const syTop = BLUE_FLOOR_Y - (yDrop * (si + 1)) / (stepCount + 1);
          addCurvedArcSlab(
            Math.min(gd.rTrackEdge, gd.rWallEdge),
            Math.max(gd.rTrackEdge, gd.rWallEdge),
            BLUE_RAIL_Y - 0.16,
            syTop,
            Math.min(sa0, sa1),
            Math.max(sa0, sa1),
            4,
            mats.romanTravertine
          );
        }
      }

      // Double-sided directional portal signs facing into the curved vault
      const dGrp = new THREE.Group();
      dGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      dGrp.rotation.y = a * 0.65;
      const dSign = new THREE.Mesh(uDirBoxGeo, sgn < 0 ? unionNwDirMat : unionNeDirMat);
      dSign.position.set(0, BLUE_FLOOR_Y + 3.85, sgn < 0 ? BLUE_UNION_ISLAND_R_MAX - 0.8 : BLUE_UNION_ISLAND_R_MIN + 0.8);
      dGrp.add(dSign);
      undergroundGroup.add(dGrp);
    }

    // 7. Grand Two-Flight Egyptian Revival Transfer Staircase: Union Red Island (-16.0) <-> Curved Blue Island (-24.0)
    // Flight 1 in 45° diagonal frame (u = 10.2 -> 3.4, v ∈ [-1.72, +1.72], -16.0 -> -20.0)
    const diagF1Grp = new THREE.Group();
    diagF1Grp.rotation.y = DIAG_ROT_Y;
    bakeGroup.add(diagF1Grp);

    const f1Steps = 16;
    const f1Run = UNION_BLUE_F1_U_TOP - UNION_BLUE_F1_U_BOT;
    const f1StepU = f1Run / f1Steps;
    const f1Rise = (DIAG_FLOOR_Y - UNION_BLUE_MID_Y) / f1Steps;
    for (let i = 0; i < f1Steps; i++) {
      const t = (i + 0.5) / f1Steps;
      const su = UNION_BLUE_F1_U_TOP - t * f1Run;
      const sy = DIAG_FLOOR_Y - t * (DIAG_FLOOR_Y - UNION_BLUE_MID_Y) - f1Rise * 0.5;
      const f1StepW = 3.24 - (i % 2) * 0.012;
      addBox(diagF1Grp, mats.romanTravertine, f1StepU + 0.04, f1Rise + 0.24, f1StepW, su, sy, 0, 8);
      addBox(diagF1Grp, egypt.goldMat, 0.09, 0.04, f1StepW - 0.06, su, sy + f1Rise * 0.5 + 0.13, 0, 4);
    }
    // Sloped Art Deco brass handrails & balusters along Flight 1 + sealed pit cheek walls down to vault ceiling (-18.55)!
    addSlopedStairRailings(diagF1Grp, regTmp, UNION_BLUE_F1_U_TOP, 0, DIAG_FLOOR_Y, UNION_BLUE_F1_U_BOT, 0, UNION_BLUE_MID_Y, 3.24, 'x');
    const pitWallH = DIAG_FLOOR_Y - vaultCeilY; // 2.55m sealing Red Island (-16.0) to Blue Vault ceiling (-18.55)
    const pitWallMidY = (DIAG_FLOOR_Y + vaultCeilY) * 0.5;
    // Side pit guardrails start cleanly at the inner face of the NW end balustrade (u = UNION_BLUE_PIT_U_MIN + 0.03 / +0.06) -> ZERO corner overlap!
    const f1RailMinU = UNION_BLUE_PIT_U_MIN + 0.03;
    const f1RailMaxU = UNION_BLUE_F1_U_TOP + 0.20;
    const f1GoldMinU = UNION_BLUE_PIT_U_MIN + 0.06;
    const f1GoldMaxU = UNION_BLUE_F1_U_TOP + 0.25;
    for (const side of [-1, 1] as const) {
      addBox(diagF1Grp, mats.subwayTileWall, f1Run + 0.5, pitWallH, 0.22, (UNION_BLUE_F1_U_TOP + UNION_BLUE_F1_U_BOT) * 0.5, pitWallMidY, side * 1.88, 10);
      addBox(diagF1Grp, blueMosaicMat, f1RailMaxU - f1RailMinU, 0.96, 0.14, (f1RailMinU + f1RailMaxU) * 0.5, DIAG_FLOOR_Y + 0.48, side * 1.82, 8);
      addBox(diagF1Grp, egypt.goldMat, f1GoldMaxU - f1GoldMinU, 0.10, 0.20, (f1GoldMinU + f1GoldMaxU) * 0.5, DIAG_FLOOR_Y + 1.00, side * 1.82, 6);
      egypt.addFriezeBand(diagF1Grp, regTmp, f1RailMaxU - f1RailMinU - 0.06, 0.34, 0.04, (f1RailMinU + f1RailMaxU) * 0.5, DIAG_FLOOR_Y + 0.54, side * 1.905, 'z', 2.2);
      colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, 7.1, side * 1.86, 3.3, 0.16, DIAG_FLOOR_Y + 1.15, UNION_BLUE_MID_Y + 0.6)
      );
    }
    // Seal under the top SE end of Flight 1 (trimmed strictly between side cheek inner faces |v| <= 1.77 -> ZERO corner overlap!)
    addBox(diagF1Grp, mats.subwayTileWall, 0.24, pitWallH, 3.54, UNION_BLUE_PIT_U_MAX + 0.08, pitWallMidY, 0, 8);
    // Closed NW pit end balustrade at u = 3.2 (ONLY above Red Island -16.25 so Flight 1 walkers pass freely beneath!)
    addBox(diagF1Grp, blueMosaicMat, 0.14, 0.96, 3.78, UNION_BLUE_PIT_U_MIN - 0.04, DIAG_FLOOR_Y + 0.48, 0, 6);
    addBox(diagF1Grp, egypt.goldMat, 0.20, 0.10, 3.84, UNION_BLUE_PIT_U_MIN - 0.04, DIAG_FLOOR_Y + 1.00, 0, 6);
    colliders.push(
      localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, UNION_BLUE_PIT_U_MIN - 0.04, 0, 0.18, 1.92, DIAG_FLOOR_Y + 1.15, DIAG_FLOOR_Y - 0.25)
    );
    // Twin Egyptian Papyrus Gantry Columns & Winged Sun Disk Arch on Red Island welcoming passengers down to Blue Line!
    for (const side of [-1, 1] as const) {
      egypt.addPapyrusColumn(diagF1Grp, regTmp, UNION_BLUE_PIT_U_MAX + 0.1, DIAG_FLOOR_Y, DIAG_FLOOR_Y + 3.45, side * 1.84, 0.15);
      const bGlobe = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.18, 8, 8)), blueSigMat);
      bGlobe.position.set(UNION_BLUE_PIT_U_MAX + 0.1, DIAG_FLOOR_Y + 3.62, side * 1.84);
      diagF1Grp.add(bGlobe);
    }
    egypt.addWingedSunDisk(diagF1Grp, regTmp, UNION_BLUE_PIT_U_MAX + 0.12, DIAG_FLOOR_Y + 3.68, 0, 3.8, Math.PI / 2, 0.72);
    const unionRedToBlueSign = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(0.22, 0.78, 3.9)),
      mats.createBlueLineSignMaterial('BLUE LINE · CURVED VAULT', 'DOWN TO PLATFORMS ↓')
    );
    unionRedToBlueSign.position.set(UNION_BLUE_PIT_U_MAX + 0.1, DIAG_FLOOR_Y + 3.1, 0);
    const unionRedNwGuide = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(0.18, 0.62, 3.4)),
      mats.createBlueLineSignMaterial('BLUE LINE ENTRANCE', 'WALK AROUND TO STAIRS →')
    );
    unionRedNwGuide.position.set(UNION_BLUE_PIT_U_MIN - 0.06, DIAG_FLOOR_Y + 1.55, 0);
    const diagSignHolder = new THREE.Group();
    diagSignHolder.rotation.y = DIAG_ROT_Y;
    diagSignHolder.add(unionRedToBlueSign, unionRedNwGuide);
    undergroundGroup.add(diagSignHolder);

    // Mid-Landing at y = -20.0 (x ∈ [-1.4, 4.0], z ∈ [1.0, 4.8]) — completely open on SE for Flight 1 arrival & West for narrowed Flight 2!
    const landW = UNION_BLUE_LANDING.maxX - UNION_BLUE_LANDING.minX;
    const landD = UNION_BLUE_LANDING.maxZ - UNION_BLUE_LANDING.minZ;
    const landCx = (UNION_BLUE_LANDING.minX + UNION_BLUE_LANDING.maxX) * 0.5;
    const landCz = (UNION_BLUE_LANDING.minZ + UNION_BLUE_LANDING.maxZ) * 0.5;
    addBox(bakeGroup, mats.romanTravertine, landW, 0.30, landD, landCx, UNION_BLUE_MID_Y - 0.15, landCz, 8);
    // North guardrail along z = 1.0, SW corner guardrail x ∈ [-1.4, 1.4] at z = 4.8, and west-end wings trimmed strictly between N/S rails!
    addBox(bakeGroup, blueMosaicMat, landW, 0.96, 0.14, landCx, UNION_BLUE_MID_Y + 0.48, UNION_BLUE_LANDING.minZ + 0.04, 6);
    addBox(bakeGroup, egypt.goldMat, landW + 0.1, 0.10, 0.20, landCx, UNION_BLUE_MID_Y + 1.00, UNION_BLUE_LANDING.minZ + 0.04, 6);
    egypt.addFriezeBand(bakeGroup, regTmp, landW - 0.1, 0.34, 0.04, landCx, UNION_BLUE_MID_Y + 0.54, UNION_BLUE_LANDING.minZ - 0.045, 'z', 2.2);
    addBox(bakeGroup, blueMosaicMat, 2.8, 0.96, 0.14, 0.0, UNION_BLUE_MID_Y + 0.48, UNION_BLUE_LANDING.maxZ - 0.04, 6);
    addBox(bakeGroup, egypt.goldMat, 2.9, 0.10, 0.20, 0.0, UNION_BLUE_MID_Y + 1.00, UNION_BLUE_LANDING.maxZ - 0.04, 6);
    egypt.addFriezeBand(bakeGroup, regTmp, 2.7, 0.34, 0.04, 0.0, UNION_BLUE_MID_Y + 0.54, UNION_BLUE_LANDING.maxZ + 0.045, 'z', 2.2);
    // West-end landing balustrade wings trimmed strictly between North (z=1.11/1.14) and South (z=4.69/4.66) inner faces -> ZERO corner overlap!
    addBox(bakeGroup, blueMosaicMat, 0.14, 0.96, 1.09, UNION_BLUE_LANDING.minX + 0.04, UNION_BLUE_MID_Y + 0.48, 1.655, 4);
    addBox(bakeGroup, egypt.goldMat, 0.20, 0.10, 1.06, UNION_BLUE_LANDING.minX + 0.04, UNION_BLUE_MID_Y + 1.00, 1.67, 4);
    addBox(bakeGroup, blueMosaicMat, 0.14, 0.96, 0.29, UNION_BLUE_LANDING.minX + 0.04, UNION_BLUE_MID_Y + 0.48, 4.545, 4);
    addBox(bakeGroup, egypt.goldMat, 0.20, 0.10, 0.26, UNION_BLUE_LANDING.minX + 0.04, UNION_BLUE_MID_Y + 1.00, 4.53, 4);
    colliders.push(
      localBoxToWorldAABB(cx, cz, 0, landCx, UNION_BLUE_LANDING.minZ + 0.04, landW * 0.5, 0.14, UNION_BLUE_MID_Y + 1.15, UNION_BLUE_MID_Y - 0.2),
      localBoxToWorldAABB(cx, cz, 0, 0.0, UNION_BLUE_LANDING.maxZ - 0.04, 1.4, 0.14, UNION_BLUE_MID_Y + 1.15, UNION_BLUE_MID_Y - 0.2),
      localBoxToWorldAABB(cx, cz, 0, UNION_BLUE_LANDING.minX + 0.04, 1.6, 0.14, 0.6, UNION_BLUE_MID_Y + 1.15, UNION_BLUE_MID_Y - 0.2),
      localBoxToWorldAABB(cx, cz, 0, UNION_BLUE_LANDING.minX + 0.04, 4.6, 0.14, 0.2, UNION_BLUE_MID_Y + 1.15, UNION_BLUE_MID_Y - 0.2)
    );

    // Narrowed Flight 2 (2.20m wide: z ∈ [2.2, 4.4], x = -1.4 -> -7.8, -20.0 -> -24.0) + sloped brass handrails & balusters!
    const f2Steps = 16;
    const f2Run = UNION_BLUE_F2.maxX - UNION_BLUE_F2.minX;
    const f2StepX = f2Run / f2Steps;
    const f2Rise = (UNION_BLUE_MID_Y - BLUE_FLOOR_Y) / f2Steps;
    const f2MidZ = (UNION_BLUE_F2.minZ + UNION_BLUE_F2.maxZ) * 0.5;
    const f2W = UNION_BLUE_F2.maxZ - UNION_BLUE_F2.minZ; // 2.20m
    for (let i = 0; i < f2Steps; i++) {
      const t = (i + 0.5) / f2Steps;
      const sx = UNION_BLUE_F2.maxX - t * f2Run;
      const sy = UNION_BLUE_MID_Y - t * (UNION_BLUE_MID_Y - BLUE_FLOOR_Y) - f2Rise * 0.5;
      const stepW = f2W - (i % 2) * 0.012;
      addBox(bakeGroup, mats.romanTravertine, f2StepX + 0.04, f2Rise + 0.24, stepW, sx, sy, f2MidZ, 8);
      addBox(bakeGroup, egypt.goldMat, 0.09, 0.04, stepW - 0.06, sx, sy + f2Rise * 0.5 + 0.13, f2MidZ, 4);
    }
    addSlopedStairRailings(bakeGroup, regTmp, UNION_BLUE_F2.maxX, f2MidZ, UNION_BLUE_MID_Y, UNION_BLUE_F2.minX, f2MidZ, BLUE_FLOOR_Y, f2W, 'x');
    addPlatformStairEnclosureAndColliders({
      parent: bakeGroup,
      regTmp,
      colliders,
      casters: unionBlueCasters,
      cx,
      cz,
      yaw: 0,
      uTop: UNION_BLUE_F2.maxX,
      uBot: UNION_BLUE_F2.minX,
      vCenter: f2MidZ,
      yHigh: UNION_BLUE_MID_Y,
      yLow: BLUE_FLOOR_Y,
      stairW: f2W,
      railSides: [-1, 1],
    });
    // Twin Glowing Egyptian Offering Braziers welcoming riders stepping off Flight 2 onto the curved island!
    egypt.addEgyptianBrazier(bakeGroup, regTmp, UNION_BLUE_F2.minX - 0.25, BLUE_FLOOR_Y, UNION_BLUE_F2.minZ - 0.35, 0.96);
    egypt.addEgyptianBrazier(bakeGroup, regTmp, UNION_BLUE_F2.minX - 0.25, BLUE_FLOOR_Y, UNION_BLUE_F2.maxZ + 0.35, 0.96);

    // Double-sided exit sign over bottom of Flight 2 guiding Blue Line riders up to Union Station
    const exitSign = new THREE.Mesh(uDirBoxGeo, unionUpMat);
    exitSign.position.set(UNION_BLUE_F2.minX - 0.15, BLUE_FLOOR_Y + 3.65, f2MidZ);
    exitSign.rotation.y = Math.PI / 2;
    undergroundGroup.add(exitSign);

    // Register watertight shadow occluders for Union Curved Blue Vault statues, papyrus columns & tunnel water features
    if (unionBlueCasters.length > 0) {
      const unionBlueOccs = unionBlueCasters.map(buildStaticOccluderRecord);
      if (undergroundOccluders) {
        for (let i = 0; i < unionBlueOccs.length; i++) {
          undergroundOccluders.push(unionBlueOccs[i]);
        }
      }
      for (let i = 0; i < unionBlueCones.length; i++) {
        const cone = unionBlueCones[i];
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          unionBlueOccs,
          cone,
          cone.range + 4,
          -1,
          -1,
          0.04
        );
      }
    }

    const baked = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < baked.length; i++) {
      const m = new THREE.Mesh(baked[i].geo, baked[i].mat);
      m.receiveShadow = baked[i].receiveShadow;
      undergroundGroup.add(m);
    }

    // Subtle warm glow over the Union Blue Vault transfer staircase
    const [stWx, stWz] = localRotatedToWorldXZ(7.0, 0, cx, cz, DIAG_ROT_Y);
    const stDir = localRotatedDirToWorld(0, -1, 0, DIAG_ROT_Y);
    undergroundLights.push(
      makeBlueConeLight('union_blue_stair', stWx, DIAG_FLOOR_Y + 2.8, stWz, stDir.x, stDir.y, stDir.z, 0.65, 1.3, 14, 0xffe2be, 0.18)
    );
  }

  return {
    attachBlueLineTunnel,
    attachBlueLineStation,
    buildUnionBlueVault,
  };
}
