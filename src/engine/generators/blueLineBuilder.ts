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
} from '../../types/world';
import {
  BLUE_CEIL_Y,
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
const UNION_BLUE_F2 = { minX: -7.8, maxX: -1.4, minZ: 1.8, maxZ: 4.8 } as const;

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
    z >= UNION_BLUE_F2.minZ - 0.18 &&
    z <= UNION_BLUE_F2.maxZ + 0.18
  ) {
    const t = THREE.MathUtils.clamp(
      (x - UNION_BLUE_F2.minX) / (UNION_BLUE_F2.maxX - UNION_BLUE_F2.minX),
      0,
      1
    );
    consider(THREE.MathUtils.lerp(BLUE_FLOOR_Y, UNION_BLUE_MID_Y, t));
  }

  // 4. Curved Blue Vault Platforms & Trackbed (polar coords around (0, -29.5))
  const dx = x - BLUE_UNION_ARC_CX;
  const dz = z - BLUE_UNION_ARC_CZ;
  const r = Math.hypot(dx, dz);
  const ang = Math.atan2(dx, dz); // 0 at south apex (0, +4.5), + east, - west
  if (Math.abs(ang) <= BLUE_UNION_VAULT_HALF_ANG + 0.08) {
    if (
      Math.abs(ang) <= BLUE_UNION_PLAT_HALF_ANG + 0.04 &&
      ((r >= BLUE_UNION_ISLAND_R_MIN - 0.12 && r <= BLUE_UNION_ISLAND_R_MAX + 0.12) ||
        (r >= BLUE_UNION_INNER_GALLERY_R_MIN - 0.12 && r <= BLUE_UNION_INNER_GALLERY_R_MAX + 0.12) ||
        (r >= BLUE_UNION_OUTER_GALLERY_R_MIN - 0.12 && r <= BLUE_UNION_OUTER_GALLERY_R_MAX + 0.12))
    ) {
      consider(BLUE_FLOOR_Y);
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
    if (
      u >= st.minU - 0.18 &&
      u <= st.maxU + 0.18 &&
      v >= st.minV - 0.18 &&
      v <= st.maxV + 0.18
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

  // Trackbed fallback inside station hall (-25.18) — only when near platform/trackbed level
  if (
    currentFootY < -21.5 &&
    Math.abs(u) <= BLUE_PLAT_HALF_U + 0.5 &&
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
    undergroundLights: ConeLightData[]
  ) => void;
}

export function createBlueLineBuilder(ctx: CityBuilderContext): BlueLineBuilder {
  const { mats, regMat, blueSigMat } = ctx;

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
  // 1. CURVED / STRAIGHT BLUE LINE SUBTERRANEAN TUNNELS (any block on the loop)
  // ===========================================================================
  const _pt0: BlueTrackPoint = { x: 0, z: 0, tx: 0, tz: 0, nx: 0, nz: 0, curvature: 0 };
  const _pt1: BlueTrackPoint = { x: 0, z: 0, tx: 0, tz: 0, nx: 0, nz: 0, curvature: 0 };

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

    const addChordBox = (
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

    if (!rec.tunnelLights) rec.tunnelLights = [];
    const wallH = BLUE_CEIL_Y - (BLUE_RAIL_Y - 0.3); // ~6.47m
    const wallMidY = (BLUE_CEIL_Y + (BLUE_RAIL_Y - 0.3)) * 0.5;
    let sconceAccum = 0;

    for (let si = 0; si < slices.length; si++) {
      const { s0, s1 } = slices[si];
      const totalSpan = s1 - s0;
      evalBlueCenterlinePoint((s0 + s1) * 0.5, _pt0);
      const isCurved = Math.abs(_pt0.curvature) > 1e-4;
      const stepLen = isCurved ? 5.2 : 12.0;
      const numChords = Math.max(1, Math.ceil(totalSpan / stepLen));
      const ds = totalSpan / numChords;

      for (let ci = 0; ci < numChords; ci++) {
        const sa = s0 + ci * ds;
        const sb = sa + ds;
        evalBlueCenterlinePoint(sa, _pt0);
        evalBlueCenterlinePoint(sb, _pt1);

        const mx = (_pt0.x + _pt1.x) * 0.5;
        const mz = (_pt0.z + _pt1.z) * 0.5;
        const dx = _pt1.x - _pt0.x;
        const dz = _pt1.z - _pt0.z;
        const chordLen = Math.max(0.5, Math.hypot(dx, dz));
        const tx = dx / chordLen;
        const tz = dz / chordLen;
        const yaw = Math.atan2(-tz, tx);
        const padLen = chordLen + (isCurved ? 0.85 : 0.25);

        const segGrp = new THREE.Group();
        segGrp.position.set(mx - cx, 0, mz - cz);
        segGrp.rotation.y = yaw;
        bakeGroup.add(segGrp);

        // Floor slab, ceiling slab, outer subway tile walls + royal-blue stripe band
        addChordBox(segGrp, mats.sootConcrete, padLen, 0.36, BLUE_TUNNEL_HALF_V * 2 + 0.8, 0, BLUE_RAIL_Y - 0.34, 0, 12);
        addChordBox(segGrp, mats.sootConcrete, padLen, 0.45, BLUE_TUNNEL_HALF_V * 2 + 0.8, 0, BLUE_CEIL_Y + 0.225, 0, 12);

        for (const side of [-1, 1] as const) {
          addChordBox(segGrp, mats.subwayTileWall, padLen, wallH, 0.44, 0, wallMidY, side * BLUE_TUNNEL_HALF_V, 14);
          addChordBox(segGrp, blueMosaicMat, padLen, 0.42, 0.08, 0, BLUE_FLOOR_Y + 2.35, side * (BLUE_TUNNEL_HALF_V - 0.24), 10);

          // Ballast bed, steel rails & cross-ties on Track 0 (v=-5.2) & Track 1 (v=+5.2)
          const tv = side * BLUE_TRACK_HALF_SEP;
          addChordBox(segGrp, mats.gravelBallast, padLen, 0.24, 3.8, 0, BLUE_RAIL_Y - 0.14, tv, 8);
          addChordBox(segGrp, mats.streetcarRailSteel, padLen, 0.14, 0.11, 0, BLUE_RAIL_Y - 0.02, tv - 0.72, 4);
          addChordBox(segGrp, mats.streetcarRailSteel, padLen, 0.14, 0.11, 0, BLUE_RAIL_Y - 0.02, tv + 0.72, 4);

          const tieCount = Math.max(2, Math.round(chordLen / 1.55));
          for (let ti = 0; ti < tieCount; ti++) {
            const tu = -chordLen * 0.5 + ((ti + 0.5) / tieCount) * chordLen;
            addChordBox(segGrp, mats.weatheredWood, 0.24, 0.10, 2.45, tu, BLUE_RAIL_Y - 0.08, tv, 4);
          }

          // Tunnel wall OBB colliders
          const [wxW, wzW] = localRotatedToWorldXZ(0, side * BLUE_TUNNEL_HALF_V, mx, mz, yaw);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(wxW, wzW, yaw, 0, 0, padLen * 0.5, 0.34, BLUE_CEIL_Y, BLUE_RAIL_Y - 0.5)
          );
        }

        // Central riveted steel support columns between tracks (v = 0)
        addChordBox(segGrp, mats.rustedIron, 0.36, wallH - 0.2, 0.36, 0, wallMidY, 0, 6);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(mx, mz, yaw, 0, 0, 0.24, 0.24, BLUE_CEIL_Y, BLUE_RAIL_Y - 0.4)
        );

        // Periodic warm/sapphire tunnel wall sconces & cone lights
        sconceAccum += chordLen;
        if (sconceAccum >= 16.0 || ci === 0) {
          sconceAccum = 0;
          for (const side of [-1, 1] as const) {
            const sv = side * (BLUE_TUNNEL_HALF_V - 0.38);
            addChordBox(segGrp, mats.agedBrass, 0.32, 0.16, 0.22, 0, BLUE_FLOOR_Y + 3.25, sv, 4);
            const bulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.14, 7, 6)), mats.windowWarmLit);
            bulb.position.set(0, BLUE_FLOOR_Y + 3.10, sv);
            segGrp.add(bulb);
          }
          // Subtle glowing blue tunnel marker beacon on central column
          const beacon = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.10, 6, 6)), blueSigMat);
          beacon.position.set(0, BLUE_FLOOR_Y + 2.6, 0.24);
          segGrp.add(beacon);

          pushLightAnchor(
            rec.lightAnchors,
            mx,
            mz,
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
              `blue_tun_${rec.key}_${si}_${ci}`,
              mx,
              BLUE_FLOOR_Y + 4.4,
              mz,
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
      }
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
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 44);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 44);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 44);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 44);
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
        if (axis === 'x') {
          addLocalBox(parent, mats.romanTravertine, runStep + 0.04, riseStep + 0.24, width, sx, sy, sz, 8);
          addLocalBox(parent, mats.agedBrass, 0.09, 0.04, width - 0.06, sx, sy + riseStep * 0.5 + 0.13, sz, 4);
        } else {
          addLocalBox(parent, mats.romanTravertine, width, riseStep + 0.24, runStep + 0.04, sx, sy, sz, 8);
          addLocalBox(parent, mats.agedBrass, width - 0.06, 0.04, 0.09, sx, sy + riseStep * 0.5 + 0.13, sz, 4);
        }
      }
    };

    const transferFloors: HotelFloorSlab[] = [];
    const transferStairs: HotelStairFlight[] = [];
    const rotFloors: RotatedFloorSlab[] = [];
    const rotStairs: RotatedStairFlight[] = [];
    const ugLights: ConeLightData[] = [];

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

    // Pit guardrails on Green Level (-6.0)
    addLocalBox(bakeGroup, mats.agedBrass, 7.2, 0.10, 0.14, -13.1, -4.95, -10.56, 6);
    addLocalBox(bakeGroup, mats.agedBrass, 7.2, 0.10, 0.14, -13.1, -4.95, -7.04, 6);
    addLocalBox(bakeGroup, mats.agedBrass, 0.14, 0.10, 3.66, -9.55, -4.95, -8.8, 6);
    addLocalBox(bakeGroup, blueMosaicMat, 7.2, 0.95, 0.12, -13.1, -5.52, -10.56, 8);
    addLocalBox(bakeGroup, blueMosaicMat, 7.2, 0.95, 0.12, -13.1, -5.52, -7.04, 8);
    addLocalBox(bakeGroup, blueMosaicMat, 0.12, 0.95, 3.66, -9.55, -5.52, -8.8, 8);

    rec.colliders.push(
      localBoxToWorldAABB(cx, cz, 0, -13.1, -10.56, 3.6, 0.18, -4.2, -11.0),
      localBoxToWorldAABB(cx, cz, 0, -13.15, -7.04, 3.45, 0.18, -4.2, -11.0),
      localBoxToWorldAABB(cx, cz, 0, -9.55, -8.8, 0.18, 1.82, -4.2, -6.25)
    );

    // Flight 1 (-6.0 -> -10.5 along +X, x = -16.6 -> -9.6, z ∈ [-10.5, -7.1])
    addStairSteps(bakeGroup, -16.6, -8.8, -6.0, -9.6, -8.8, -10.5, 3.25, 18, 'x');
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
    // Shaft walls enclosing Flight 1 & Landing 1 — ceiling ONLY covers Landing 1 (x ∈ [-9.6, -5.8]), leaving Flight 1 open!
    addLocalBox(bakeGroup, mats.subwayTileWall, 10.9, 5.2, 0.36, -11.2, -8.4, -10.68, 10);
    addLocalBox(bakeGroup, mats.subwayTileWall, 7.0, 5.2, 0.36, -13.15, -8.4, -6.92, 10);
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, 9.6, 10.7, -5.82, -11.1, -5.45, 10);
    addLocalBox(bakeGroup, mats.sootConcrete, 3.9, 0.32, 3.9, -7.75, -6.28, -8.8, 10);

    // Landing 1 (x ∈ [-9.6, -6.0], z ∈ [-10.5, -7.1], y = -10.5)
    addLocalBox(bakeGroup, mats.subwayFloor, 3.7, 0.28, 3.5, -7.8, -10.64, -8.8, 8);
    transferFloors.push({ minX: -9.6, maxX: -6.0, minZ: -10.5, maxZ: -7.1, y: -10.5 });

    // Flight 2 (-10.5 -> -15.0 along +Z, x ∈ [-9.6, -6.0], z = -7.1 -> 0.0)
    addStairSteps(bakeGroup, -7.8, -7.1, -10.5, -7.8, 0.0, BLUE_MEZZ_Y, 3.4, 18, 'z');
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
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, 7.2, 7.2, -9.78, -12.1, -3.65, 10);
    addLocalBox(bakeGroup, mats.sootConcrete, 4.0, 0.36, 7.4, -7.8, -8.2, -3.65, 10);

    // Central Sapphire Transfer Mezzanine (y = -15.0, spacious x ∈ [-11.2, +11.2], z ∈ [-11.2, +11.2])
    // Ceiling at y = -11.35 split cleanly into 4 non-overlapping slabs around Flight 2 (x ∈ [-9.6, -6.0], z ∈ [-7.2, 0.0])!
    const mezzHalf = 11.2;
    const mezzCeilY = BLUE_MEZZ_Y + 3.65; // -11.35
    addLocalBox(bakeGroup, mats.sootConcrete, 1.6, 0.34, mezzHalf * 2, -10.4, mezzCeilY, 0, 10); // West of F2: [-11.2, -9.6]
    addLocalBox(bakeGroup, mats.sootConcrete, 17.2, 0.34, mezzHalf * 2, 2.6, mezzCeilY, 0, 12); // East of F2: [-6.0, +11.2]
    addLocalBox(bakeGroup, mats.sootConcrete, 3.6, 0.34, 4.0, -7.8, mezzCeilY, -9.2, 8); // North of F2: z ∈ [-11.2, -7.2]
    addLocalBox(bakeGroup, mats.sootConcrete, 3.6, 0.34, 11.2, -7.8, mezzCeilY, 5.6, 10); // South of F2: z ∈ [0.0, +11.2]

    // Mezzanine perimeter walls at x = ±11.2, z = ±11.2 (y = -15.0 .. -11.3)
    const mezzWallH = 3.7;
    const mezzWallMidY = BLUE_MEZZ_Y + mezzWallH * 0.5;
    addLocalBox(bakeGroup, mats.subwayTileWall, mezzHalf * 2 + 0.4, mezzWallH, 0.36, 0, mezzWallMidY, mezzHalf, 12);
    addLocalBox(bakeGroup, mats.subwayTileWall, mezzHalf * 2 + 0.4, mezzWallH, 0.36, 0, mezzWallMidY, -mezzHalf, 12);
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, mezzWallH, mezzHalf * 2 + 0.4, mezzHalf, mezzWallMidY, 0, 12);
    addLocalBox(bakeGroup, mats.subwayTileWall, 0.36, mezzWallH, mezzHalf * 2 + 0.4, -mezzHalf, mezzWallMidY, 0, 12);
    addLocalBox(bakeGroup, blueMosaicMat, mezzHalf * 2 - 0.4, 0.38, 0.08, 0, BLUE_MEZZ_Y + 2.35, mezzHalf - 0.22, 10);
    addLocalBox(bakeGroup, blueMosaicMat, 0.08, 0.38, mezzHalf * 2 - 0.4, mezzHalf - 0.22, BLUE_MEZZ_Y + 2.35, 0, 10);

    // Mezzanine & Flight 2 wall colliders (strictly between y = -15.3 and -11.3 so lower -24.0 hall is completely clear!)
    rec.colliders.push(
      localBoxToWorldAABB(cx, cz, 0, 0, mezzHalf, mezzHalf + 0.2, 0.25, BLUE_MEZZ_Y + 3.6, BLUE_MEZZ_Y - 0.3),
      localBoxToWorldAABB(cx, cz, 0, 0, -mezzHalf, mezzHalf + 0.2, 0.25, BLUE_MEZZ_Y + 3.6, BLUE_MEZZ_Y - 0.3),
      localBoxToWorldAABB(cx, cz, 0, mezzHalf, 0, 0.25, mezzHalf + 0.2, BLUE_MEZZ_Y + 3.6, BLUE_MEZZ_Y - 0.3),
      localBoxToWorldAABB(cx, cz, 0, -mezzHalf, 0, 0.25, mezzHalf + 0.2, BLUE_MEZZ_Y + 3.6, BLUE_MEZZ_Y - 0.3),
      // Flight 2 side walls (stopping cleanly at z = -0.1 so bottom opens wide into the Mezzanine!)
      localBoxToWorldAABB(cx, cz, 0, -9.78, -3.65, 0.22, 3.55, -8.5, BLUE_MEZZ_Y - 0.2),
      localBoxToWorldAABB(cx, cz, 0, -5.82, -5.45, 0.22, 5.25, -6.2, BLUE_MEZZ_Y - 0.2)
    );

    // Dim Mezzanine ceiling Edison lamps (west landing & center)
    for (const [mxL, mzL] of [[-7.8, 1.8], [0.0, 0.0]] as Array<[number, number]>) {
      addLocalBox(bakeGroup, mats.agedBrass, 0.34, 0.12, 0.34, mxL, BLUE_MEZZ_Y + 3.42, mzL, 4);
      const mezzBulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.18, 8, 8)), mats.windowWarmLit);
      mezzBulb.position.set(mxL, BLUE_MEZZ_Y + 3.18, mzL);
      bakeGroup.add(mezzBulb);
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
    const ceilY = isIsland ? BLUE_CEIL_Y : -15.3; // Extra high vault over Side-Platform crosswalk bridge!
    const wallH = ceilY - (BLUE_RAIL_Y - 0.3);
    const wallMidY = (ceilY + (BLUE_RAIL_Y - 0.3)) * 0.5;

    // Concrete sub-floor across full station footprint + Track 0 & Track 1 ballast, sleepers, steel rails
    addLocalBox(stGrp, mats.sootConcrete, hallLen + 0.6, 0.36, hallHalfV * 2 + 0.8, 0, BLUE_RAIL_Y - 0.34, 0, 14);
    for (const side of [-1, 1] as const) {
      const tv = side * BLUE_TRACK_HALF_SEP;
      addLocalBox(stGrp, mats.gravelBallast, hallLen + 0.6, 0.24, 3.6, 0, BLUE_RAIL_Y - 0.14, tv, 12);
      addLocalBox(stGrp, mats.streetcarRailSteel, hallLen + 0.6, 0.14, 0.11, 0, BLUE_RAIL_Y - 0.02, tv - 0.72, 6);
      addLocalBox(stGrp, mats.streetcarRailSteel, hallLen + 0.6, 0.14, 0.11, 0, BLUE_RAIL_Y - 0.02, tv + 0.72, 6);
      for (let tu = -hallHalfU + 0.75; tu <= hallHalfU - 0.5; tu += 1.5) {
        addLocalBox(stGrp, mats.weatheredWood, 0.24, 0.10, 2.45, tu, BLUE_RAIL_Y - 0.08, tv, 4);
      }

      // Outer tiled station walls + Royal Sapphire Mosaic band & dark navy dado
      addLocalBox(stGrp, mats.subwayTileWall, hallLen + 0.6, wallH, 0.45, 0, wallMidY, side * hallHalfV, 16);
      addLocalBox(stGrp, blueMosaicMat, hallLen + 0.2, 0.52, 0.08, 0, BLUE_FLOOR_Y + 2.55, side * (hallHalfV - 0.25), 12);
      addLocalBox(stGrp, blueDarkTrimMat, hallLen + 0.2, 0.95, 0.08, 0, BLUE_FLOOR_Y + 0.48, side * (hallHalfV - 0.25), 10);

      // Outer station wall OBB colliders
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, 0, side * hallHalfV, hallHalfU + 0.4, 0.35, ceilY, BLUE_RAIL_Y - 0.5)
      );
    }

    // End portal headwalls sealing wider station hall back down to standard ±8.75 tunnel mouth at u = ±24.5
    for (const endSgn of [-1, 1] as const) {
      const eu = endSgn * (hallHalfU + 0.18);
      if (!isIsland) {
        // Side cheeks sealing |v| ∈ [8.75, 11.1] on side-platform stations
        for (const side of [-1, 1] as const) {
          addLocalBox(stGrp, mats.subwayTileWall, 0.44, wallH, 2.55, eu, wallMidY, side * 9.95, 8);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, yaw, eu, side * 9.95, 0.32, 1.3, ceilY, BLUE_FLOOR_Y - 0.5)
          );
        }
        // Upper lintel sealing high side-platform vault (-15.3) down to tunnel roof (-18.85)
        addLocalBox(stGrp, mats.limestone, 0.48, ceilY - BLUE_CEIL_Y + 0.3, BLUE_TUNNEL_HALF_V * 2 + 0.4, eu, (ceilY + BLUE_CEIL_Y) * 0.5, 0, 12);
      }
      // Ornate aged-brass tunnel portal arch bar
      addLocalBox(stGrp, mats.agedBrass, 0.54, 0.22, BLUE_TUNNEL_HALF_V * 2, eu, BLUE_CEIL_Y - 0.06, 0, 10);
    }

    // Helper: add a rotated Mezzanine floor slab piece (visual + walkable rotFloors at y = BLUE_MEZZ_Y)
    const addMezzSlabUV = (u0: number, u1: number, v0: number, v1: number) => {
      const w = u1 - u0;
      const d = v1 - v0;
      addLocalBox(stGrp, mats.subwayFloor, w, 0.28, d, (u0 + u1) * 0.5, BLUE_MEZZ_Y - 0.14, (v0 + v1) * 0.5, 12);
      rotFloors.push({ minU: u0, maxU: u1, minV: v0, maxV: v1, y: BLUE_MEZZ_Y });
    };

    // Station signage materials
    const blueStationPlaqueMat = mats.createBlueLineSignMaterial(spec.name);
    const blueTrack0DirMat = mats.createBlueLineSignMaterial('BLUE LOOP · NW / OUTER →');
    const blueTrack1DirMat = mats.createBlueLineSignMaterial('← BLUE LOOP · NE / UNION');
    const blueExitUpMat = mats.createBlueLineSignMaterial('↑ GREEN LINE & STREET');
    const blueDownPlatMat = mats.createBlueLineSignMaterial('BLUE LINE PLATFORMS ↓');
    const plaqueGeo = regTmp(new THREE.PlaneGeometry(4.2, 1.05));
    const dirGeo = regTmp(new THREE.PlaneGeometry(4.0, 0.68));
    const mezzSpan = 16.6; // Covers full rotated ±11.2 mezzanine square at any yaw!

    if (isIsland) {
      // =======================================================================
      // STYLE 1: SINGLE CENTER ISLAND PLATFORM (v ∈ [-3.45, +3.45])
      // =======================================================================
      const platW = (BLUE_ISLAND_HALF_V - 0.26) * 2; // 6.38m tiled deck
      addLocalBox(stGrp, mats.subwayFloor, hallLen, 0.28, platW, 0, BLUE_FLOOR_Y - 0.14, 0, 14);
      addLocalBox(stGrp, mats.sootConcrete, hallLen, 0.96, BLUE_ISLAND_HALF_V * 2 - 0.06, 0, BLUE_FLOOR_Y - 0.76, 0, 12);
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, mats.subwaySafetyYellow, hallLen, 0.28, 0.26, 0, BLUE_FLOOR_Y - 0.14, side * (BLUE_ISLAND_HALF_V - 0.13), 8);
        addLocalBox(stGrp, mats.agedBrass, hallLen, 0.08, 0.10, 0, BLUE_FLOOR_Y - 0.04, side * (BLUE_ISLAND_HALF_V + 0.05), 8);
      }
      rotFloors.push({
        minU: -hallHalfU,
        maxU: hallHalfU,
        minV: -BLUE_ISLAND_HALF_V,
        maxV: BLUE_ISLAND_HALF_V,
        y: BLUE_FLOOR_Y,
      });

      // Rotated Mezzanine floor cut cleanly around the Grand Center Staircase opening (u ∈ [+1.5, +12.5], v ∈ [-1.85, +1.85])!
      addMezzSlabUV(-mezzSpan, 1.5, -mezzSpan, mezzSpan);
      addMezzSlabUV(12.5, mezzSpan, -mezzSpan, mezzSpan);
      addMezzSlabUV(1.5, 12.5, -mezzSpan, -1.85);
      addMezzSlabUV(1.5, 12.5, 1.85, mezzSpan);

      // Station ceiling at BLUE_CEIL_Y with clean open stairwell atrium for u ∈ [1.2, 13.0], v ∈ [-2.0, +2.0]
      addLocalBox(stGrp, mats.sootConcrete, 25.8, 0.42, hallHalfV * 2 + 0.6, -11.7, ceilY + 0.21, 0, 12);
      addLocalBox(stGrp, mats.sootConcrete, 11.8, 0.42, hallHalfV * 2 + 0.6, 18.9, ceilY + 0.21, 0, 12);
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, mats.sootConcrete, 12.0, 0.42, hallHalfV - 1.9, 7.1, ceilY + 0.21, side * ((hallHalfV + 1.9) * 0.5), 12);
      }

      // Grand Center Staircase descending from Mezzanine (-15.0) onto Island Platform (-24.0)
      // u = +1.5 -> +15.0 (13.5m run, 9.0m drop), v ∈ [-1.72, +1.72]
      addStairSteps(stGrp, 1.5, 0, BLUE_MEZZ_Y, 15.0, 0, BLUE_FLOOR_Y, 3.4, 34, 'x');
      // Brass railings flanking the pit on Mezzanine & descending staircase (open at u = +1.5!)
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, blueMosaicMat, 11.0, 0.96, 0.14, 7.0, BLUE_MEZZ_Y + 0.48, side * 1.85, 8);
        addLocalBox(stGrp, mats.agedBrass, 11.1, 0.10, 0.20, 7.0, BLUE_MEZZ_Y + 1.00, side * 1.85, 6);
        addLocalBox(stGrp, blueDarkTrimMat, 13.8, 0.28, 0.18, 8.25, (BLUE_MEZZ_Y + BLUE_FLOOR_Y) * 0.5 + 0.6, side * 1.80, 6);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, yaw, 7.0, side * 1.86, 5.5, 0.16, BLUE_MEZZ_Y + 1.15, BLUE_FLOOR_Y + 0.1)
        );
      }
      // Glowing sapphire portal sign right at the Mezzanine head of the stairs (u = +1.5)
      const mezzPortalSign = new THREE.Mesh(regTmp(new THREE.BoxGeometry(0.18, 0.68, 3.7)), blueDownPlatMat);
      mezzPortalSign.position.set(1.5, BLUE_MEZZ_Y + 2.85, 0);
      signGrp.add(mezzPortalSign);
      rotStairs.push({
        minU: 1.5,
        maxU: 15.0,
        minV: -1.75,
        maxV: 1.75,
        axis: 'u',
        dir: -1,
        yLow: BLUE_FLOOR_Y,
        yHigh: BLUE_MEZZ_Y,
      });

      // Art Deco cast-iron columns, mahogany benches, hanging lights & royal-blue enamel plaques
      for (const cu of [-20, -12, -4, 18]) {
        for (const cv of [-2.35, 2.35]) {
          addLocalBox(stGrp, blueDarkTrimMat, 0.34, ceilY - BLUE_FLOOR_Y, 0.34, cu, (ceilY + BLUE_FLOOR_Y) * 0.5, cv, 6);
          addLocalBox(stGrp, mats.agedBrass, 0.44, 0.18, 0.44, cu, BLUE_FLOOR_Y + 0.1, cv, 4);
          addLocalBox(stGrp, mats.agedBrass, 0.44, 0.18, 0.44, cu, ceilY - 0.12, cv, 4);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, yaw, cu, cv, 0.22, 0.22, ceilY, BLUE_FLOOR_Y)
          );
        }
      }
      for (const bu of [-16, -8, 20]) {
        addLocalBox(stGrp, mats.mahoganyWood, 2.8, 0.12, 0.65, bu, BLUE_FLOOR_Y + 0.48, 0, 4);
        addLocalBox(stGrp, mats.mahoganyWood, 2.8, 0.52, 0.10, bu, BLUE_FLOOR_Y + 0.78, 0, 4);
        addLocalBox(stGrp, mats.rustedIron, 0.14, 0.46, 0.58, bu - 1.1, BLUE_FLOOR_Y + 0.23, 0, 4);
        addLocalBox(stGrp, mats.rustedIron, 0.14, 0.46, 0.58, bu + 1.1, BLUE_FLOOR_Y + 0.23, 0, 4);
      }

      // Station wall & directional plaques
      for (const pu of [-16, 0, 16]) {
        const pN = new THREE.Mesh(plaqueGeo, blueStationPlaqueMat);
        pN.position.set(pu, BLUE_FLOOR_Y + 2.55, -(hallHalfV - 0.27));
        const pS = new THREE.Mesh(plaqueGeo, blueStationPlaqueMat);
        pS.position.set(pu, BLUE_FLOOR_Y + 2.55, hallHalfV - 0.27);
        pS.rotation.y = Math.PI;
        signGrp.add(pN, pS);
      }
      const d0 = new THREE.Mesh(dirGeo, blueTrack0DirMat);
      d0.position.set(-8.0, BLUE_FLOOR_Y + 3.85, -2.5);
      const d1 = new THREE.Mesh(dirGeo, blueTrack1DirMat);
      d1.position.set(-8.0, BLUE_FLOOR_Y + 3.85, 2.5);
      d1.rotation.y = Math.PI;
      const dUp = new THREE.Mesh(dirGeo, blueExitUpMat);
      dUp.position.set(15.2, BLUE_FLOOR_Y + 3.55, 0);
      dUp.rotation.y = Math.PI / 2;
      signGrp.add(d0, d1, dUp);

      // Dim overhead pendant lamps & shadow cones (matching Union/Red Line mood)
      for (const lu of [-18, -9, 0, 18]) {
        addLocalBox(stGrp, mats.agedBrass, 0.24, 0.12, 0.24, lu, ceilY - 0.08, 0, 4);
        const bulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.18, 8, 8)), mats.windowWarmLit);
        bulb.position.set(lu, ceilY - 0.30, 0);
        stGrp.add(bulb);
        const [wxL, wzL] = localRotatedToWorldXZ(lu, 0, cx, cz, yaw);
        pushLightAnchor(rec.lightAnchors, wxL, wzL, 0, 0, ceilY - 0.55, 0, 0xffe2be, 0.65, 18, 1.6, rng() * 6, true, undefined, true);
        ugLights.push(makeBlueConeLight(`blue_st_${rec.key}_${lu}`, wxL, ceilY - 0.35, wzL, 0, -1, 0, 0.68, 1.32, 18, 0xffe2be, 0.20));
      }
    } else {
      // =======================================================================
      // STYLE 2: DUAL OUTSIDE SIDE PLATFORMS (v ∈ [-10.75,-6.95] & [+6.95,+10.75])
      //          with Central Riveted Iron Colonnade & Over-Track Crosswalk Bridge!
      // =======================================================================
      const sidePlatW = BLUE_SIDE_PLAT_OUTER_V - BLUE_SIDE_PLAT_INNER_V; // 3.80m
      const sidePlatMidV = (BLUE_SIDE_PLAT_INNER_V + BLUE_SIDE_PLAT_OUTER_V) * 0.5; // 8.85m
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, mats.subwayFloor, hallLen, 0.28, sidePlatW - 0.26, 0, BLUE_FLOOR_Y - 0.14, side * (sidePlatMidV + 0.13), 12);
        addLocalBox(stGrp, mats.sootConcrete, hallLen, 0.96, sidePlatW - 0.04, 0, BLUE_FLOOR_Y - 0.76, side * sidePlatMidV, 12);
        addLocalBox(stGrp, mats.subwaySafetyYellow, hallLen, 0.28, 0.26, 0, BLUE_FLOOR_Y - 0.14, side * (BLUE_SIDE_PLAT_INNER_V + 0.13), 8);
        addLocalBox(stGrp, mats.agedBrass, hallLen, 0.08, 0.10, 0, BLUE_FLOOR_Y - 0.04, side * (BLUE_SIDE_PLAT_INNER_V - 0.05), 8);

        rotFloors.push({
          minU: -hallHalfU,
          maxU: hallHalfU,
          minV: side < 0 ? -BLUE_SIDE_PLAT_OUTER_V : BLUE_SIDE_PLAT_INNER_V,
          maxV: side < 0 ? -BLUE_SIDE_PLAT_INNER_V : BLUE_SIDE_PLAT_OUTER_V,
          y: BLUE_FLOOR_Y,
        });

        // Side platform mahogany benches & wall plaques
        for (const bu of [-17, -11, 10, 18]) {
          addLocalBox(stGrp, mats.mahoganyWood, 2.8, 0.12, 0.56, bu, BLUE_FLOOR_Y + 0.48, side * (BLUE_SIDE_PLAT_OUTER_V - 0.48), 4);
          addLocalBox(stGrp, mats.mahoganyWood, 2.8, 0.50, 0.10, bu, BLUE_FLOOR_Y + 0.76, side * (BLUE_SIDE_PLAT_OUTER_V - 0.24), 4);
        }
        for (const pu of [-16, 4, 16]) {
          const p = new THREE.Mesh(plaqueGeo, blueStationPlaqueMat);
          p.position.set(pu, BLUE_FLOOR_Y + 2.55, side * (hallHalfV - 0.27));
          if (side > 0) p.rotation.y = Math.PI;
          signGrp.add(p);
        }
      }

      // Rotated Mezzanine floor at y = -15.0 (which doubles as the station vault ceiling!)
      // Cut cleanly around the Upper-Bridge Stair pit (u ∈ [+1.2, +6.5], v ∈ [-1.85, +1.85])!
      addMezzSlabUV(-mezzSpan, 1.2, -mezzSpan, mezzSpan);
      addMezzSlabUV(6.5, mezzSpan, -mezzSpan, mezzSpan);
      addMezzSlabUV(1.2, 6.5, -mezzSpan, -1.85);
      addMezzSlabUV(1.2, 6.5, 1.85, mezzSpan);
      // Outer ceiling bands extending from ±mezzSpan (±16.6) out to ±hallHalfU (±24.8)
      addLocalBox(stGrp, mats.sootConcrete, 8.2, 0.28, hallHalfV * 2 + 0.6, -20.7, BLUE_MEZZ_Y - 0.14, 0, 12);
      addLocalBox(stGrp, mats.sootConcrete, 8.2, 0.28, hallHalfV * 2 + 0.6, 20.7, BLUE_MEZZ_Y - 0.14, 0, 12);

      // Mezzanine guardrails around the Upper-Bridge Stair pit (open at u = +1.2!)
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, blueMosaicMat, 5.4, 0.96, 0.14, 3.85, BLUE_MEZZ_Y + 0.48, side * 1.85, 6);
        addLocalBox(stGrp, mats.agedBrass, 5.5, 0.10, 0.20, 3.85, BLUE_MEZZ_Y + 1.00, side * 1.85, 6);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, yaw, 3.85, side * 1.86, 2.7, 0.16, BLUE_MEZZ_Y + 1.15, BLUE_SIDE_BRIDGE_Y + 0.1)
        );
      }
      // Closed far end balustrade at u = +6.5 on Mezzanine (only above -15.2 so bridge walkers below pass under!)
      addLocalBox(stGrp, blueMosaicMat, 0.14, 0.96, 3.8, 6.55, BLUE_MEZZ_Y + 0.48, 0, 6);
      addLocalBox(stGrp, mats.agedBrass, 0.20, 0.10, 3.9, 6.55, BLUE_MEZZ_Y + 1.00, 0, 6);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, 6.55, 0, 0.16, 1.9, BLUE_MEZZ_Y + 1.15, BLUE_MEZZ_Y - 0.2)
      );
      const mezzPortalSign = new THREE.Mesh(regTmp(new THREE.BoxGeometry(0.18, 0.68, 3.7)), blueDownPlatMat);
      mezzPortalSign.position.set(1.2, BLUE_MEZZ_Y + 2.85, 0);
      signGrp.add(mezzPortalSign);

      // Ornate Central Riveted Iron & Sapphire-Trimmed Track Divider Colonnade (v = 0, every 6m!)
      addLocalBox(stGrp, blueDarkTrimMat, hallLen, 0.52, 0.42, 0, BLUE_CEIL_Y - 0.2, 0, 12);
      for (let cu = -21; cu <= 21; cu += 6) {
        addLocalBox(stGrp, mats.rustedIron, 0.36, BLUE_CEIL_Y - BLUE_RAIL_Y, 0.36, cu, (BLUE_CEIL_Y + BLUE_RAIL_Y) * 0.5, 0, 6);
        addLocalBox(stGrp, mats.agedBrass, 0.46, 0.20, 0.46, cu, BLUE_CEIL_Y - 0.56, 0, 4);
      }

      // Short Upper-Bridge Stair (-15.0 -> -18.2 along +u, u = +1.2 -> +6.2, v ∈ [-1.75, +1.75])
      addStairSteps(stGrp, 1.2, 0, BLUE_MEZZ_Y, 6.2, 0, BLUE_SIDE_BRIDGE_Y, 3.4, 12, 'x');
      rotStairs.push({
        minU: 1.2,
        maxU: 6.2,
        minV: -1.75,
        maxV: 1.75,
        axis: 'u',
        dir: -1,
        yLow: BLUE_SIDE_BRIDGE_Y,
        yHigh: BLUE_MEZZ_Y,
      });

      // Over-Track Crosswalk Bridge Deck (u ∈ [+6.2, +9.6], v ∈ [-10.55, +10.55], y = -18.2 — 2.1m clear above Blue trains!)
      addLocalBox(stGrp, mats.romanTravertine, 3.5, 0.34, 21.3, 7.9, BLUE_SIDE_BRIDGE_Y - 0.17, 0, 12);
      addLocalBox(stGrp, blueMosaicMat, 0.16, 1.05, 21.2, 9.62, BLUE_SIDE_BRIDGE_Y + 0.52, 0, 10);
      addLocalBox(stGrp, mats.agedBrass, 0.22, 0.10, 21.3, 9.62, BLUE_SIDE_BRIDGE_Y + 1.08, 0, 10);
      // Inner bridge railing between the two side stair openings (v ∈ [-7.25, +7.25], leaving v ∈ [-1.75,+1.75] open for upper stair!)
      for (const side of [-1, 1] as const) {
        addLocalBox(stGrp, blueMosaicMat, 0.16, 1.05, 5.5, 6.18, BLUE_SIDE_BRIDGE_Y + 0.52, side * 4.5, 8);
        addLocalBox(stGrp, mats.agedBrass, 0.22, 0.10, 5.6, 6.18, BLUE_SIDE_BRIDGE_Y + 1.08, side * 4.5, 8);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, yaw, 6.18, side * 4.5, 0.18, 2.75, BLUE_SIDE_BRIDGE_Y + 1.2, BLUE_SIDE_BRIDGE_Y - 0.2)
        );
      }
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, yaw, 9.62, 0, 0.18, 10.6, BLUE_SIDE_BRIDGE_Y + 1.2, BLUE_SIDE_BRIDGE_Y - 0.2)
      );
      rotFloors.push({
        minU: 6.2,
        maxU: 9.6,
        minV: -10.55,
        maxV: 10.55,
        y: BLUE_SIDE_BRIDGE_Y,
      });

      // Twin Symmetric Side Platform Staircases descending from Crosswalk Bridge (-18.2 -> -24.0 along -u, u = +6.2 -> -2.8)
      for (const side of [-1, 1] as const) {
        const svMid = side * 8.9;
        addStairSteps(stGrp, 6.2, svMid, BLUE_SIDE_BRIDGE_Y, -2.8, svMid, BLUE_FLOOR_Y, 3.2, 22, 'x');
        // Inner trackside brass guardrail along descending stair
        addLocalBox(stGrp, blueDarkTrimMat, 9.2, 0.26, 0.16, 1.7, (BLUE_SIDE_BRIDGE_Y + BLUE_FLOOR_Y) * 0.5 + 0.65, side * 7.22, 8);
        rotStairs.push({
          minU: -2.8,
          maxU: 6.2,
          minV: side < 0 ? -10.55 : 7.25,
          maxV: side < 0 ? -7.25 : 10.55,
          axis: 'u',
          dir: 1,
          yLow: BLUE_FLOOR_Y,
          yHigh: BLUE_SIDE_BRIDGE_Y,
        });
      }

      // Directional track signs hanging from Crosswalk Bridge & side platforms
      const d0 = new THREE.Mesh(dirGeo, blueTrack0DirMat);
      d0.position.set(7.9, BLUE_SIDE_BRIDGE_Y + 2.45, -8.8);
      d0.rotation.y = -Math.PI / 2;
      const d1 = new THREE.Mesh(dirGeo, blueTrack1DirMat);
      d1.position.set(7.9, BLUE_SIDE_BRIDGE_Y + 2.45, 8.8);
      d1.rotation.y = -Math.PI / 2;
      const dUp = new THREE.Mesh(dirGeo, blueExitUpMat);
      dUp.position.set(6.3, BLUE_SIDE_BRIDGE_Y + 2.45, 0);
      dUp.rotation.y = Math.PI / 2;
      signGrp.add(d0, d1, dUp);

      // Dim platform & bridge pendant lights
      for (const lu of [-17, -6, 6, 16]) {
        for (const side of [-1, 1] as const) {
          const lv = side * 8.6;
          addLocalBox(stGrp, mats.agedBrass, 0.22, 0.12, 0.22, lu, ceilY - 0.08, lv, 4);
          const bulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.17, 8, 8)), mats.windowWarmLit);
          bulb.position.set(lu, ceilY - 0.30, lv);
          stGrp.add(bulb);
          const [wxL, wzL] = localRotatedToWorldXZ(lu, lv, cx, cz, yaw);
          pushLightAnchor(rec.lightAnchors, wxL, wzL, 0, 0, ceilY - 0.65, 0, 0xffe2be, 0.55, 18, 1.6, rng() * 6, true, undefined, true);
          if (lu === -6 || lu === 16) {
            ugLights.push(makeBlueConeLight(`blue_sst_${rec.key}_${lu}_${side}`, wxL, ceilY - 0.4, wzL, 0, -1, 0, 0.72, 1.35, 18, 0xffe2be, 0.18));
          }
        }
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
    undergroundLights: ConeLightData[]
  ): void {
    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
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
      BLUE_UNION_ISLAND_R_MIN + 0.3,
      BLUE_UNION_ISLAND_R_MAX - 0.3,
      vaultCeilY,
      vaultCeilY + 0.42,
      -vaultHalfA,
      -0.32,
      12,
      mats.sootConcrete
    );
    addCurvedArcSlab(
      BLUE_UNION_ISLAND_R_MIN + 0.3,
      BLUE_UNION_ISLAND_R_MAX - 0.3,
      vaultCeilY,
      vaultCeilY + 0.42,
      0.22,
      vaultHalfA,
      12,
      mats.sootConcrete
    );

    // 2. Curved Center Island Platform (R ∈ [30.75, 37.25]) with curved yellow safety edges & brass coping!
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
    // Curved Yellow Safety Strips + Curved Aged-Brass Coping on BOTH inner & outer island edges
    addCurvedArcSlab(BLUE_UNION_ISLAND_R_MIN, BLUE_UNION_ISLAND_R_MIN + 0.26, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 28, mats.subwaySafetyYellow);
    addCurvedArcSlab(BLUE_UNION_ISLAND_R_MAX - 0.26, BLUE_UNION_ISLAND_R_MAX, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 28, mats.subwaySafetyYellow);
    addCurvedArcSlab(BLUE_UNION_ISLAND_R_MIN - 0.08, BLUE_UNION_ISLAND_R_MIN, BLUE_FLOOR_Y - 0.09, BLUE_FLOOR_Y, -platHalfA, platHalfA, 28, mats.agedBrass);
    addCurvedArcSlab(BLUE_UNION_ISLAND_R_MAX, BLUE_UNION_ISLAND_R_MAX + 0.08, BLUE_FLOOR_Y - 0.09, BLUE_FLOOR_Y, -platHalfA, platHalfA, 28, mats.agedBrass);

    // 3. Curved Outer Gallery Side Platforms hugging BOTH curved vault walls!
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN, BLUE_UNION_INNER_GALLERY_R_MAX - 0.26, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 24, mats.subwayFloor);
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MAX - 0.26, BLUE_UNION_INNER_GALLERY_R_MAX, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 24, mats.subwaySafetyYellow);
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN, BLUE_UNION_INNER_GALLERY_R_MAX - 0.04, BLUE_RAIL_Y - 0.16, BLUE_FLOOR_Y - 0.26, -platHalfA, platHalfA, 20, mats.sootConcrete);

    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MIN + 0.26, BLUE_UNION_OUTER_GALLERY_R_MAX, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 24, mats.subwayFloor);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MIN, BLUE_UNION_OUTER_GALLERY_R_MIN + 0.26, BLUE_FLOOR_Y - 0.26, BLUE_FLOOR_Y, -platHalfA, platHalfA, 24, mats.subwaySafetyYellow);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MIN + 0.04, BLUE_UNION_OUTER_GALLERY_R_MAX, BLUE_RAIL_Y - 0.16, BLUE_FLOOR_Y - 0.26, -platHalfA, platHalfA, 20, mats.sootConcrete);

    // 4. Curved Vault Outer Walls (R = 23.35 & R = 44.65) with Royal Sapphire Mosaic Bands & Wall Colliders
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN - 0.45, BLUE_UNION_INNER_GALLERY_R_MIN, BLUE_RAIL_Y - 0.35, vaultCeilY, -vaultHalfA, vaultHalfA, 28, mats.subwayTileWall);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MAX, BLUE_UNION_OUTER_GALLERY_R_MAX + 0.45, BLUE_RAIL_Y - 0.35, vaultCeilY, -vaultHalfA, vaultHalfA, 28, mats.subwayTileWall);
    addCurvedArcSlab(BLUE_UNION_INNER_GALLERY_R_MIN, BLUE_UNION_INNER_GALLERY_R_MIN + 0.08, BLUE_FLOOR_Y + 2.35, BLUE_FLOOR_Y + 2.90, -vaultHalfA, vaultHalfA, 28, blueMosaicMat);
    addCurvedArcSlab(BLUE_UNION_OUTER_GALLERY_R_MAX - 0.08, BLUE_UNION_OUTER_GALLERY_R_MAX, BLUE_FLOOR_Y + 2.35, BLUE_FLOOR_Y + 2.90, -vaultHalfA, vaultHalfA, 28, blueMosaicMat);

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
    for (const rTrack of [BLUE_UNION_ARC_R - BLUE_TRACK_HALF_SEP, BLUE_UNION_ARC_R + BLUE_TRACK_HALF_SEP]) {
      addCurvedArcSlab(rTrack - 1.75, rTrack + 1.75, BLUE_RAIL_Y - 0.24, BLUE_RAIL_Y - 0.04, -vaultHalfA - 0.05, vaultHalfA + 0.05, 32, mats.gravelBallast);
      addCurvedArcSlab(rTrack - 0.77, rTrack - 0.66, BLUE_RAIL_Y - 0.08, BLUE_RAIL_Y + 0.04, -vaultHalfA - 0.05, vaultHalfA + 0.05, 36, mats.streetcarRailSteel);
      addCurvedArcSlab(rTrack + 0.66, rTrack + 0.77, BLUE_RAIL_Y - 0.08, BLUE_RAIL_Y + 0.04, -vaultHalfA - 0.05, vaultHalfA + 0.05, 36, mats.streetcarRailSteel);

      const tieCount = Math.round((rTrack * (vaultHalfA * 2 + 0.1)) / 1.45);
      for (let i = 0; i < tieCount; i++) {
        const a = -vaultHalfA - 0.04 + ((vaultHalfA * 2 + 0.08) * (i + 0.5)) / tieCount;
        const tGrp = new THREE.Group();
        tGrp.position.set(BLUE_UNION_ARC_CX + rTrack * Math.sin(a), BLUE_RAIL_Y - 0.08, BLUE_UNION_ARC_CZ + rTrack * Math.cos(a));
        tGrp.rotation.y = a;
        addBox(tGrp, mats.weatheredWood, 0.24, 0.10, 2.45, 0, 0, 0, 4);
        bakeGroup.add(tGrp);
      }
    }

    // 6. Radial Art Deco Vault Ribs, Fluted Sapphire Columns, Curved Benches, Plaques & Chandeliers!
    const unionBluePlaqueMat = mats.createBlueLineSignMaterial('Union Station', 'BLUE LINE · CURVED VAULT');
    const unionNwDirMat = mats.createBlueLineSignMaterial('BLUE LOOP · 30° NW →');
    const unionNeDirMat = mats.createBlueLineSignMaterial('← BLUE LOOP · 30° NE');
    const unionUpMat = mats.createBlueLineSignMaterial('↑ RED / GREEN / UNION HALL');
    const uPlaqueGeo = regTmp(new THREE.PlaneGeometry(4.6, 1.15));
    const uDirGeo = regTmp(new THREE.PlaneGeometry(3.8, 0.68));

    const ribCount = 9;
    for (let i = 0; i < ribCount; i++) {
      const a = -platHalfA + ((platHalfA * 2) * i) / (ribCount - 1);
      const rGrp = new THREE.Group();
      rGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      rGrp.rotation.y = a;
      bakeGroup.add(rGrp);

      // Overhead radial coffered sapphire & brass ceiling arch rib spanning full curved vault width!
      const isStairGap = a > -0.32 && a < 0.22;
      if (!isStairGap) {
        addBox(rGrp, blueDarkTrimMat, 0.42, 0.36, 20.8, 0, vaultCeilY - 0.18, BLUE_UNION_ARC_R, 10);
        addBox(rGrp, mats.agedBrass, 0.18, 0.08, 20.6, 0, vaultCeilY - 0.38, BLUE_UNION_ARC_R, 8);
      }

      // Fluted Art Deco columns along the curved island center (skip stair landing zone!)
      if (!isStairGap) {
        for (const cr of [BLUE_UNION_ISLAND_R_MIN + 1.0, BLUE_UNION_ISLAND_R_MAX - 1.0]) {
          addBox(rGrp, blueDarkTrimMat, 0.36, vaultCeilY - BLUE_FLOOR_Y, 0.36, 0, (vaultCeilY + BLUE_FLOOR_Y) * 0.5, cr, 6);
          addBox(rGrp, mats.agedBrass, 0.48, 0.20, 0.48, 0, BLUE_FLOOR_Y + 0.10, cr, 4);
          addBox(rGrp, mats.agedBrass, 0.48, 0.20, 0.48, 0, vaultCeilY - 0.44, cr, 4);
          const colWx = cx + BLUE_UNION_ARC_CX + cr * Math.sin(a);
          const colWz = cz + BLUE_UNION_ARC_CZ + cr * Math.cos(a);
          colliders.push(localBoxToWorldAABB(colWx, colWz, 0, 0, 0, 0.24, 0.24, vaultCeilY, BLUE_FLOOR_Y));
        }
        // Curved-aligned mahogany island bench between columns
        if (i % 2 === 1) {
          addBox(rGrp, mats.mahoganyWood, 2.6, 0.12, 0.68, 0, BLUE_FLOOR_Y + 0.48, BLUE_UNION_ARC_R, 4);
          addBox(rGrp, mats.mahoganyWood, 2.6, 0.50, 0.10, 0, BLUE_FLOOR_Y + 0.76, BLUE_UNION_ARC_R, 4);
        }
        // Dim Art Deco pendant lantern on every rib
        addBox(rGrp, mats.agedBrass, 0.28, 0.14, 0.28, 0, vaultCeilY - 0.46, BLUE_UNION_ARC_R, 4);
        const globe = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.20, 8, 8)), mats.windowWarmLit);
        globe.position.set(0, vaultCeilY - 0.70, BLUE_UNION_ARC_R);
        rGrp.add(globe);

        const lxW = cx + BLUE_UNION_ARC_CX + BLUE_UNION_ARC_R * Math.sin(a);
        const lzW = cz + BLUE_UNION_ARC_CZ + BLUE_UNION_ARC_R * Math.cos(a);
        pushLightAnchor(lightAnchors, lxW, lzW, 0, 0, vaultCeilY - 0.9, 0, 0xffe2be, 0.75, 20, 1.55, i * 0.7, true, undefined, true);
        if (i % 2 === 0) {
          undergroundLights.push(
            makeBlueConeLight(`union_blue_vault_${i}`, lxW, vaultCeilY - 0.6, lzW, 0, -1, 0, 0.72, 1.36, 20, 0xffe2be, 0.20)
          );
        }
      }

      // Curved Union Station sapphire wall plaques on every alternate rib
      if (i % 2 === 0) {
        const sGrp = new THREE.Group();
        sGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
        sGrp.rotation.y = a;
        const pIn = new THREE.Mesh(uPlaqueGeo, unionBluePlaqueMat);
        pIn.position.set(0, BLUE_FLOOR_Y + 2.62, BLUE_UNION_INNER_GALLERY_R_MIN + 0.12);
        const pOut = new THREE.Mesh(uPlaqueGeo, unionBluePlaqueMat);
        pOut.position.set(0, BLUE_FLOOR_Y + 2.62, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.12);
        pOut.rotation.y = Math.PI;
        sGrp.add(pIn, pOut);
        undergroundGroup.add(sGrp);
      }
    }

    // End-of-vault arched stone & brass portal headwalls at ±vaultHalfA (joining the 31.68° NE & NW tunnels)
    for (const sgn of [-1, 1] as const) {
      const a = sgn * vaultHalfA;
      const pGrp = new THREE.Group();
      pGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      pGrp.rotation.y = a;
      // Seal outer gallery ends beyond ±8.75m track envelope so tunnel mouths frame cleanly
      addBox(pGrp, mats.subwayTileWall, 0.48, wallH, 1.75, 0, (vaultCeilY + BLUE_RAIL_Y - 0.3) * 0.5, BLUE_UNION_INNER_GALLERY_R_MIN + 0.85, 8);
      addBox(pGrp, mats.subwayTileWall, 0.48, wallH, 1.75, 0, (vaultCeilY + BLUE_RAIL_Y - 0.3) * 0.5, BLUE_UNION_OUTER_GALLERY_R_MAX - 0.85, 8);
      addBox(pGrp, mats.agedBrass, 0.54, 0.24, 17.6, 0, vaultCeilY - 0.12, BLUE_UNION_ARC_R, 10);
      bakeGroup.add(pGrp);

      // Directional portal signs facing into the curved vault
      const dGrp = new THREE.Group();
      dGrp.position.set(BLUE_UNION_ARC_CX, 0, BLUE_UNION_ARC_CZ);
      dGrp.rotation.y = a * 0.65;
      const dSign = new THREE.Mesh(uDirGeo, sgn < 0 ? unionNwDirMat : unionNeDirMat);
      dSign.position.set(0, BLUE_FLOOR_Y + 3.85, sgn < 0 ? BLUE_UNION_ISLAND_R_MAX - 0.8 : BLUE_UNION_ISLAND_R_MIN + 0.8);
      if (sgn < 0) dSign.rotation.y = Math.PI;
      dGrp.add(dSign);
      undergroundGroup.add(dGrp);
    }

    // 7. Grand Two-Flight Sapphire & Brass Transfer Staircase: Union Red Island (-16.0) <-> Curved Blue Island (-24.0)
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
      addBox(diagF1Grp, mats.romanTravertine, f1StepU + 0.04, f1Rise + 0.24, 3.36, su, sy, 0, 8);
      addBox(diagF1Grp, mats.agedBrass, 0.09, 0.04, 3.30, su, sy + f1Rise * 0.5 + 0.13, 0, 4);
    }
    // Red Island pit surround balustrades & glowing sapphire `BLUE LINE · CURVED VAULT ↓` portal gantry!
    // Side colliders stop at u = 3.8 so the bottom opens cleanly onto the Mid-Landing turn!
    for (const side of [-1, 1] as const) {
      addBox(diagF1Grp, blueMosaicMat, f1Run + 0.4, 0.96, 0.14, (UNION_BLUE_F1_U_TOP + UNION_BLUE_F1_U_BOT) * 0.5, DIAG_FLOOR_Y + 0.48, side * 1.82, 8);
      addBox(diagF1Grp, mats.agedBrass, f1Run + 0.5, 0.10, 0.20, (UNION_BLUE_F1_U_TOP + UNION_BLUE_F1_U_BOT) * 0.5, DIAG_FLOOR_Y + 1.00, side * 1.82, 6);
      colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, 7.1, side * 1.86, 3.3, 0.16, DIAG_FLOOR_Y + 1.15, UNION_BLUE_MID_Y + 0.6)
      );
    }
    // Closed NW pit end balustrade at u = 3.2 (ONLY above Red Island -16.25 so Flight 1 walkers pass freely beneath!)
    addBox(diagF1Grp, blueMosaicMat, 0.14, 0.96, 3.76, UNION_BLUE_PIT_U_MIN - 0.04, DIAG_FLOOR_Y + 0.48, 0, 6);
    addBox(diagF1Grp, mats.agedBrass, 0.20, 0.10, 3.84, UNION_BLUE_PIT_U_MIN - 0.04, DIAG_FLOOR_Y + 1.00, 0, 6);
    colliders.push(
      localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, UNION_BLUE_PIT_U_MIN - 0.04, 0, 0.18, 1.92, DIAG_FLOOR_Y + 1.15, DIAG_FLOOR_Y - 0.25)
    );
    // Twin brass gantry posts & glowing sapphire-blue arch marquee on Red Island welcoming passengers down to Blue Line!
    for (const side of [-1, 1] as const) {
      addBox(diagF1Grp, mats.agedBrass, 0.20, 3.4, 0.20, UNION_BLUE_PIT_U_MAX + 0.1, DIAG_FLOOR_Y + 1.7, side * 1.82, 4);
      const bGlobe = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.18, 8, 8)), blueSigMat);
      bGlobe.position.set(UNION_BLUE_PIT_U_MAX + 0.1, DIAG_FLOOR_Y + 3.55, side * 1.82);
      diagF1Grp.add(bGlobe);
    }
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

    // Mid-Landing at y = -20.0 (x ∈ [-1.4, 4.0], z ∈ [1.0, 4.8]) — completely open on SE for Flight 1 arrival & West for Flight 2!
    const landW = UNION_BLUE_LANDING.maxX - UNION_BLUE_LANDING.minX;
    const landD = UNION_BLUE_LANDING.maxZ - UNION_BLUE_LANDING.minZ;
    const landCx = (UNION_BLUE_LANDING.minX + UNION_BLUE_LANDING.maxX) * 0.5;
    const landCz = (UNION_BLUE_LANDING.minZ + UNION_BLUE_LANDING.maxZ) * 0.5;
    addBox(bakeGroup, mats.romanTravertine, landW, 0.30, landD, landCx, UNION_BLUE_MID_Y - 0.15, landCz, 8);
    // North guardrail along z = 1.0 (clear of Flight 1 bottom corners at z >= 1.19!) & SW corner guardrail x ∈ [-1.4, 1.4], z = 4.8
    addBox(bakeGroup, blueMosaicMat, landW, 0.96, 0.14, landCx, UNION_BLUE_MID_Y + 0.48, UNION_BLUE_LANDING.minZ + 0.04, 6);
    addBox(bakeGroup, mats.agedBrass, landW + 0.1, 0.10, 0.20, landCx, UNION_BLUE_MID_Y + 1.00, UNION_BLUE_LANDING.minZ + 0.04, 6);
    addBox(bakeGroup, blueMosaicMat, 2.8, 0.96, 0.14, 0.0, UNION_BLUE_MID_Y + 0.48, UNION_BLUE_LANDING.maxZ - 0.04, 6);
    addBox(bakeGroup, mats.agedBrass, 2.9, 0.10, 0.20, 0.0, UNION_BLUE_MID_Y + 1.00, UNION_BLUE_LANDING.maxZ - 0.04, 6);
    colliders.push(
      localBoxToWorldAABB(cx, cz, 0, landCx, UNION_BLUE_LANDING.minZ + 0.04, landW * 0.5, 0.14, UNION_BLUE_MID_Y + 1.15, UNION_BLUE_MID_Y - 0.2),
      localBoxToWorldAABB(cx, cz, 0, 0.0, UNION_BLUE_LANDING.maxZ - 0.04, 1.4, 0.14, UNION_BLUE_MID_Y + 1.15, UNION_BLUE_MID_Y - 0.2)
    );

    // Flight 2 (due West -X along curved island tangent: x = -1.4 -> -7.8, z ∈ [1.8, 4.8], -20.0 -> -24.0)
    const f2Steps = 16;
    const f2Run = UNION_BLUE_F2.maxX - UNION_BLUE_F2.minX;
    const f2StepX = f2Run / f2Steps;
    const f2Rise = (UNION_BLUE_MID_Y - BLUE_FLOOR_Y) / f2Steps;
    const f2MidZ = (UNION_BLUE_F2.minZ + UNION_BLUE_F2.maxZ) * 0.5;
    const f2W = UNION_BLUE_F2.maxZ - UNION_BLUE_F2.minZ;
    for (let i = 0; i < f2Steps; i++) {
      const t = (i + 0.5) / f2Steps;
      const sx = UNION_BLUE_F2.maxX - t * f2Run;
      const sy = UNION_BLUE_MID_Y - t * (UNION_BLUE_MID_Y - BLUE_FLOOR_Y) - f2Rise * 0.5;
      addBox(bakeGroup, mats.romanTravertine, f2StepX + 0.04, f2Rise + 0.24, f2W, sx, sy, f2MidZ, 8);
      addBox(bakeGroup, mats.agedBrass, 0.09, 0.04, f2W - 0.06, sx, sy + f2Rise * 0.5 + 0.13, f2MidZ, 4);
    }
    // Exit sign over bottom of Flight 2 guiding Blue Line riders up to Union Station
    const exitSign = new THREE.Mesh(uDirGeo, unionUpMat);
    exitSign.position.set(UNION_BLUE_F2.minX - 0.1, BLUE_FLOOR_Y + 3.65, f2MidZ);
    exitSign.rotation.y = -Math.PI / 2;
    undergroundGroup.add(exitSign);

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
