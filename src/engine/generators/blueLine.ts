import * as THREE from 'three';
import {
  CityBlockRecord,
  ConeLightData,
  StaticOccluderRecord,
} from '../../types/world';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import {
  BLUE_CEIL_Y,
  BLUE_FLOOR_Y,
  BLUE_ISLAND_HALF_SEP,
  BLUE_MEZZ_Y,
  BLUE_PLAT_HALF_U,
  BLUE_STATIONS,
  BLUE_TUNNEL_HALF_SEP,
  BLUE_UNION_ARC_HALF_S,
  BLUE_UNION_CENTER_Z,
  BLUE_UNION_RADIUS,
  BlueStationSpec,
  evalBlueCenterPose,
  evalBlueTrackPose,
  getBlueLineSpansForBlock,
  getBlueStationAtBlock,
} from './blueLinePath';
import {
  CityBuilderContext,
  DIAG_ROT_Y,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localRotatedBoxToWorldOBB,
  localRotatedToWorldXZ,
  pushLightAnchor,
} from './shared';

// Union Red Line (-16.0) -> Blue Line Curved Vault (-23.5) stair cutout constants
// All 4 corners lie strictly inside the curved Blue Line island (r ∈ [24.25, 31.75] around (0, -24.0))
export const UNION_BLUE_STAIR_U_MIN = 1.8;
export const UNION_BLUE_STAIR_U_MAX = 8.4;
export const UNION_BLUE_STAIR_HALF_V = 1.4;

const BLUE_UNION_INNER_PLAT_R = 24.25;
const BLUE_UNION_OUTER_PLAT_R = 31.75;
const BLUE_UNION_PLAT_THETA_MAX = (42 * Math.PI) / 180;

const BLUE_MEZZ_MID_Y = -14.75;
const BLUE_TRACK_BALLAST_Y = -24.9;
const BLUE_RAIL_Y = -24.62;
const BLUE_TIE_Y = -24.7;

/**
 * Exact walkable ground height resolver for Union's curved Blue Line vault & transfer stair,
 * plus all 16 non-Union Blue Line stations (Green -> Mezzanine -> Island / Outside Platforms).
 */
export function getBlueLineGroundHeightAt(
  x: number,
  z: number,
  currentFootY: number
): number | null {
  if (currentFootY > -5.0 || z > 44.0) return null;

  // 1. Union Station (0, 0) curved Blue Line island & Red->Blue transfer stair
  if (Math.abs(x) <= 42.0 && Math.abs(z) <= 42.0 && currentFootY < -14.0) {
    const u = (x + z) * Math.SQRT1_2;
    const v = (-x + z) * Math.SQRT1_2;
    if (
      u >= UNION_BLUE_STAIR_U_MIN - 0.12 &&
      u <= UNION_BLUE_STAIR_U_MAX + 0.12 &&
      Math.abs(v) <= UNION_BLUE_STAIR_HALF_V + 0.12
    ) {
      const t = THREE.MathUtils.clamp(
        (u - UNION_BLUE_STAIR_U_MIN) / (UNION_BLUE_STAIR_U_MAX - UNION_BLUE_STAIR_U_MIN),
        0,
        1
      );
      const sy = THREE.MathUtils.lerp(-16.0, BLUE_FLOOR_Y, t);
      if (sy <= currentFootY + 1.55) {
        return sy;
      }
    }
    if (currentFootY < -20.5) {
      const dz = z - BLUE_UNION_CENTER_Z;
      const r = Math.hypot(x, dz);
      const theta = Math.atan2(x, dz);
      if (
        r >= BLUE_UNION_INNER_PLAT_R - 0.15 &&
        r <= BLUE_UNION_OUTER_PLAT_R + 0.15 &&
        Math.abs(theta) <= BLUE_UNION_PLAT_THETA_MAX + 0.03
      ) {
        return BLUE_FLOOR_Y;
      }
    }
  }

  // 2. Non-Union Blue Line station (Green North Platform -> 2-flight L-stair -> Mezzanine -> Blue platforms)
  const bx = Math.round(x / GRID_STEP);
  const bz = Math.round(z / GRID_STEP);
  const st = getBlueStationAtBlock(bx, bz);
  if (!st || st.style === 'union_curved') return null;

  const lx = x - st.cx;
  const lz = z - st.cz;
  const cutoff = currentFootY + 1.35;
  let bestY: number | null = null;
  const consider = (y: number) => {
    if (y <= cutoff && (bestY === null || y > bestY)) {
      bestY = y;
    }
  };

  // Transfer Flight 1: lx ∈ [-17.5, -7.0], lz ∈ [-10.3, -7.1] (-6.0 -> -14.75)
  if (lx >= -17.6 && lx <= -6.9 && lz >= -10.4 && lz <= -7.0) {
    const t = THREE.MathUtils.clamp((lx - -17.5) / 10.5, 0, 1);
    consider(THREE.MathUtils.lerp(-6.0, BLUE_MEZZ_MID_Y, t));
  }
  // Mid-landing: lx ∈ [-7.0, -3.0], lz ∈ [-10.3, -7.1] (-14.75)
  if (lx >= -7.1 && lx <= -2.9 && lz >= -10.4 && lz <= -7.0) {
    consider(BLUE_MEZZ_MID_Y);
  }
  // Transfer Flight 2: lx ∈ [-7.0, -3.0], lz ∈ [-7.1, -1.6] (-14.75 -> -19.2)
  if (lx >= -7.1 && lx <= -2.9 && lz >= -7.2 && lz <= -1.5) {
    const t = THREE.MathUtils.clamp((lz - -7.1) / 5.5, 0, 1);
    consider(THREE.MathUtils.lerp(BLUE_MEZZ_MID_Y, BLUE_MEZZ_Y, t));
  }
  // Mezzanine connector apron: lx ∈ [-7.2, +1.2], lz ∈ [-2.2, +2.2] (-19.2)
  if (lx >= -7.2 && lx <= 1.2 && lz >= -2.2 && lz <= 2.2) {
    consider(BLUE_MEZZ_Y);
  }

  // Station-rotated (u, v) coordinates
  const u = lx * st.dirX + lz * st.dirZ;
  const v = -lx * st.dirZ + lz * st.dirX;

  if (st.style === 'island') {
    // Mezzanine landing
    if (u >= -4.5 && u <= 4.5 && Math.abs(v) <= 4.0) {
      consider(BLUE_MEZZ_Y);
    }
    // Single center stair down onto island
    if (u >= 3.9 && u <= 10.1 && Math.abs(v) <= 1.65) {
      const t = THREE.MathUtils.clamp((u - 4.0) / 6.0, 0, 1);
      consider(THREE.MathUtils.lerp(BLUE_MEZZ_Y, BLUE_FLOOR_Y, t));
    }
    // Center island platform
    if (Math.abs(u) <= BLUE_PLAT_HALF_U + 0.15 && Math.abs(v) <= 3.85 && currentFootY < -20.5) {
      consider(BLUE_FLOOR_Y);
    }
  } else {
    // Overhead mezzanine crossover bridge spanning both outside platforms
    if (u >= -4.5 && u <= 4.5 && Math.abs(v) <= 8.5) {
      consider(BLUE_MEZZ_Y);
    }
    // Twin stairs down onto both outside platforms
    if (u >= 3.9 && u <= 10.1 && Math.abs(v) >= 4.7 && Math.abs(v) <= 7.7) {
      const t = THREE.MathUtils.clamp((u - 4.0) / 6.0, 0, 1);
      consider(THREE.MathUtils.lerp(BLUE_MEZZ_Y, BLUE_FLOOR_Y, t));
    }
    // Outside platforms
    if (
      Math.abs(u) <= BLUE_PLAT_HALF_U + 0.15 &&
      Math.abs(v) >= 4.1 &&
      Math.abs(v) <= 8.6 &&
      currentFootY < -20.5
    ) {
      consider(BLUE_FLOOR_Y);
    }
  }

  return bestY;
}

export interface BlueLineGenerator {
  attachUnionBlueLineVault: (rec: CityBlockRecord, rng: () => number) => void;
  attachBlueLineStation: (rec: CityBlockRecord, st: BlueStationSpec, rng: () => number) => void;
  attachBlueLineTunnel: (rec: CityBlockRecord, rng: () => number) => void;
}

export function createBlueLineGenerator(ctx: CityBuilderContext): BlueLineGenerator {
  const { mats, regGeo, regMat, pushStaticBoxCaster } = ctx;

  const blueStripeMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x1f5fb5, roughness: 0.35, metalness: 0.2 })
  );
  const blueTrimMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x0d2448, roughness: 0.42, metalness: 0.25 })
  );
  const blueTileWallMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xd5dce6, roughness: 0.55 })
  );
  const blueFloorMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x8b929c, roughness: 0.62 })
  );
  const blueColumnMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x1c3557, roughness: 0.45, metalness: 0.5 })
  );
  const lampBulbMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffe4aa }));
  const lampShadeGeo = regGeo(new THREE.BoxGeometry(0.28, 0.16, 0.28));
  const lampBulbGeo = regGeo(new THREE.SphereGeometry(0.09, 6, 5));

  function ensureUg(rec: CityBlockRecord): THREE.Group {
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }
    return rec.undergroundGroup;
  }

  function addBakedParts(target: THREE.Group, proto: THREE.Group): void {
    const parts = bakeGroupToParts(proto, regGeo);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const mesh = new THREE.Mesh(p.geo, p.mat);
      mesh.receiveShadow = p.receiveShadow;
      target.add(mesh);
    }
  }

  function addBox(
    parent: THREE.Group,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    ry = 0
  ): THREE.Mesh {
    const m = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, 16),
      mat
    );
    m.position.set(x, y, z);
    if (ry !== 0) m.rotation.y = ry;
    parent.add(m);
    return m;
  }

  function addBench(parent: THREE.Group, x: number, y: number, z: number, ry = 0): void {
    const bg = new THREE.Group();
    bg.position.set(x, y, z);
    bg.rotation.y = ry;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 0.56), mats.mahoganyWood);
    seat.position.set(0, 0.45, 0);
    const back = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.44, 0.10), mats.mahoganyWood);
    back.position.set(0, 0.76, -0.22);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.45, 0.48), mats.rustedIron);
    legL.position.set(-1.3, 0.225, 0);
    const legR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.45, 0.48), mats.rustedIron);
    legR.position.set(1.3, 0.225, 0);
    bg.add(seat, back, legL, legR);
    parent.add(bg);
  }

  function addLampAndCone(
    rec: CityBlockRecord,
    proto: THREE.Group,
    cx: number,
    cz: number,
    lx: number,
    ly: number,
    lz: number,
    occs: StaticOccluderRecord[],
    id: string,
    rng: () => number,
    range = 20.0,
    intensity = 0.65
  ): void {
    const shade = new THREE.Mesh(lampShadeGeo, mats.agedBrass);
    shade.position.set(lx, ly + 0.08, lz);
    const bulb = new THREE.Mesh(lampBulbGeo, lampBulbMat);
    bulb.position.set(lx, ly - 0.02, lz);
    proto.add(shade, bulb);
    pushLightAnchor(
      rec.lightAnchors,
      cx,
      cz,
      0,
      lx,
      ly - 0.05,
      lz,
      0xffe0a4,
      11.0,
      range,
      1.35,
      rng() * Math.PI * 2,
      true,
      undefined,
      true
    );
    if (!rec.tunnelLights) rec.tunnelLights = [];
    const cone: ConeLightData = {
      id,
      origin: new THREE.Vector3(cx + lx, ly - 0.05, cz + lz),
      direction: new THREE.Vector3(0, -1, 0),
      cosInner: Math.cos(0.45),
      cosOuter: Math.cos(1.22),
      sinOuter: Math.sin(1.22),
      range,
      color: 0xffe0a4,
      intensity,
      isUnderground: true,
    };
    if (occs.length > 0) {
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        occs,
        cone,
        range + 4,
        -1,
        -1,
        0.04
      );
    }
    rec.tunnelLights.push(cone);
  }

  function attachUnionBlueLineVault(rec: CityBlockRecord, rng: () => number): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const ug = ensureUg(rec);
    const proto = new THREE.Group();
    const ugCasters: StaticShadowCaster[] = [];
    if (!rec.undergroundOccluders) rec.undergroundOccluders = [];

    // 1. Curved Center Island Platform (r ∈ [24.25, 31.75], θ ∈ [-42°, +42°])
    const platSegs = 16;
    const platInner = BLUE_UNION_INNER_PLAT_R;
    const platOuter = BLUE_UNION_OUTER_PLAT_R;
    const platMidR = (platInner + platOuter) * 0.5;
    const platW = platOuter - platInner; // 7.5m
    for (let i = 0; i < platSegs; i++) {
      const a0 =
        -BLUE_UNION_PLAT_THETA_MAX + (i / platSegs) * (2 * BLUE_UNION_PLAT_THETA_MAX);
      const a1 =
        -BLUE_UNION_PLAT_THETA_MAX + ((i + 1) / platSegs) * (2 * BLUE_UNION_PLAT_THETA_MAX);
      const am = (a0 + a1) * 0.5;
      const arcLen = platMidR * (a1 - a0) + 0.14;
      const mx = Math.sin(am) * platMidR;
      const mz = BLUE_UNION_CENTER_Z + Math.cos(am) * platMidR;
      const ry = am; // local X runs tangent to circle when rotation.y = theta

      addBox(proto, blueFloorMat, arcLen, 1.5, platW, mx, BLUE_FLOOR_Y - 0.75, mz, ry);
      // Inner & outer brass safety edges
      for (const sr of [platInner + 0.22, platOuter - 0.22]) {
        const sx = Math.sin(am) * sr;
        const sz = BLUE_UNION_CENTER_Z + Math.cos(am) * sr;
        addBox(proto, mats.agedBrass, arcLen, 0.05, 0.28, sx, BLUE_FLOOR_Y + 0.02, sz, ry);
      }
      if (i % 3 === 1) {
        const colX = Math.sin(am) * platMidR;
        const colZ = BLUE_UNION_CENTER_Z + Math.cos(am) * platMidR;
        addBox(proto, blueColumnMat, 0.42, BLUE_CEIL_Y - BLUE_FLOOR_Y, 0.42, colX, (BLUE_CEIL_Y + BLUE_FLOOR_Y) * 0.5, colZ, ry);
        pushStaticBoxCaster(ugCasters, cx, cz, 0, colX, (BLUE_CEIL_Y + BLUE_FLOOR_Y) * 0.5, colZ, 0.42, BLUE_CEIL_Y - BLUE_FLOOR_Y, 0.42);
      }
      if (i === 2 || i === 13) {
        const bxPos = Math.sin(am) * platMidR;
        const bzPos = BLUE_UNION_CENTER_Z + Math.cos(am) * platMidR;
        addBench(proto, bxPos, BLUE_FLOOR_Y, bzPos, ry);
      }
    }

    // 2. Curved Vault Tracks (θ ∈ [-64°, +64°]), Outer Tiled Walls & Arched Ceiling
    const vaultSegs = 24;
    const thetaMax = (64 * Math.PI) / 180;
    const innerTrackR = BLUE_UNION_RADIUS - BLUE_ISLAND_HALF_SEP; // 22.8
    const outerTrackR = BLUE_UNION_RADIUS + BLUE_ISLAND_HALF_SEP; // 33.2
    const innerWallR = 20.5;
    const outerWallR = 35.5;
    const midVaultR = (innerWallR + outerWallR) * 0.5;
    const vaultW = outerWallR - innerWallR; // 15.0m
    const wallH = BLUE_CEIL_Y - BLUE_TRACK_BALLAST_Y + 0.4;

    for (let i = 0; i < vaultSegs; i++) {
      const a0 = -thetaMax + (i / vaultSegs) * (2 * thetaMax);
      const a1 = -thetaMax + ((i + 1) / vaultSegs) * (2 * thetaMax);
      const am = (a0 + a1) * 0.5;
      const dTheta = a1 - a0;
      const ry = am;

      // Ballast floor & vaulted ceiling slab
      const bLen = midVaultR * dTheta + 0.4;
      const bxM = Math.sin(am) * midVaultR;
      const bzM = BLUE_UNION_CENTER_Z + Math.cos(am) * midVaultR;
      addBox(proto, mats.gravelBallast, bLen, 0.4, vaultW, bxM, BLUE_TRACK_BALLAST_Y - 0.1, bzM, ry);
      addBox(proto, mats.sootConcrete, bLen, 0.45, vaultW + 0.8, bxM, BLUE_CEIL_Y + 0.22, bzM, ry);

      // Transverse blue enamel vault rib
      if (i % 2 === 0) {
        addBox(proto, blueTrimMat, 0.34, 0.26, vaultW, bxM, BLUE_CEIL_Y - 0.12, bzM, ry);
      }

      // Rails for Track 0 (inner) & Track 1 (outer)
      for (const trR of [innerTrackR, outerTrackR]) {
        const rLen = trR * dTheta + 0.2;
        for (const gaugeOff of [-0.717, 0.717]) {
          const rr = trR + gaugeOff;
          addBox(
            proto,
            mats.agedBrass,
            rLen,
            0.16,
            0.10,
            Math.sin(am) * rr,
            BLUE_RAIL_Y,
            BLUE_UNION_CENTER_Z + Math.cos(am) * rr,
            ry
          );
        }
        // Wooden ties
        for (let k = 0; k < 2; k++) {
          const ta = a0 + ((k + 0.5) / 2) * dTheta;
          addBox(
            proto,
            mats.mahoganyWood,
            0.24,
            0.14,
            2.2,
            Math.sin(ta) * trR,
            BLUE_TIE_Y,
            BLUE_UNION_CENTER_Z + Math.cos(ta) * trR,
            ta
          );
        }
      }

      // Outer & inner curved tiled walls + cobalt stripe
      for (const wr of [innerWallR, outerWallR]) {
        const wLen = wr * dTheta + 0.35;
        const wx = Math.sin(am) * wr;
        const wz = BLUE_UNION_CENTER_Z + Math.cos(am) * wr;
        addBox(proto, blueTileWallMat, wLen, wallH, 0.42, wx, BLUE_TRACK_BALLAST_Y + wallH * 0.5, wz, ry);
        addBox(proto, blueStripeMat, wLen + 0.02, 0.52, 0.48, wx, BLUE_FLOOR_Y + 2.35, wz, ry);
      }
    }

    // Platform end guardrails closing off track throats
    for (const endSgn of [-1, 1] as const) {
      const ea = endSgn * BLUE_UNION_PLAT_THETA_MAX;
      const ex = Math.sin(ea) * platMidR;
      const ez = BLUE_UNION_CENTER_Z + Math.cos(ea) * platMidR;
      addBox(proto, blueTrimMat, 0.18, 1.05, platW, ex, BLUE_FLOOR_Y + 0.52, ez, ea);
    }

    // Glowing curved-vault signs on Union Blue Line island
    const blueUnionSignMat = mats.createBlueLineSignMaterial('UNION STATION', 'BLUE LINE · 30° NE ↔ 30° NW');
    for (const deg of [-24, 0, 24]) {
      const a = (deg * Math.PI) / 180;
      const sx = Math.sin(a) * platMidR;
      const sz = BLUE_UNION_CENTER_Z + Math.cos(a) * platMidR;
      const sign = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.72, 0.16), blueUnionSignMat);
      sign.position.set(sx, BLUE_FLOOR_Y + 3.45, sz);
      sign.rotation.y = a;
      ug.add(sign);
    }

    // 3. Transfer Staircase from Union Red Line island (-16.0) down to Blue Line curved island (-23.5)
    const stairGroup = new THREE.Group();
    stairGroup.rotation.y = DIAG_ROT_Y;
    const u0 = UNION_BLUE_STAIR_U_MIN;
    const u1 = UNION_BLUE_STAIR_U_MAX;
    const stairRun = u1 - u0; // 6.6m
    const stairW = UNION_BLUE_STAIR_HALF_V * 2; // 2.8m
    const steps = 22;
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const su = u0 + t * stairRun;
      const syTop = THREE.MathUtils.lerp(-16.0, BLUE_FLOOR_Y, t);
      const stepH = Math.max(0.32, syTop - (BLUE_FLOOR_Y - 0.1));
      addBox(proto, mats.limestone, stairRun / steps + 0.04, 0.34, stairW, su, syTop - 0.17, 0);
      if (i % 5 === 0) {
        void stepH;
      }
    }
    // Wait: stair above was added unrotated to `proto` — move stair meshes into rotated `stairGroup`!
    // Clear those 22 mistakenly-unrotated step boxes and build properly inside `stairGroup`.
    proto.children.splice(proto.children.length - steps, steps);

    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const su = u0 + t * stairRun;
      const syTop = THREE.MathUtils.lerp(-16.0, BLUE_FLOOR_Y, t);
      addBox(stairGroup, mats.limestone, stairRun / steps + 0.05, 0.34, stairW, su, syTop - 0.17, 0);
    }
    // Cobalt & brass side walls / balustrades guarding stair opening on Red Line island (-16.0)
    const midU = (u0 + u1) * 0.5;
    for (const sgn of [-1, 1] as const) {
      const sv = sgn * (UNION_BLUE_STAIR_HALF_V + 0.16);
      addBox(stairGroup, blueTrimMat, stairRun + 0.4, 1.05, 0.24, midU, -16.0 + 0.52, sv);
      addBox(stairGroup, mats.agedBrass, stairRun + 0.48, 0.08, 0.30, midU, -16.0 + 1.06, sv);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, midU, sv, stairRun * 0.5 + 0.2, 0.18, -14.5, -16.2)
      );
    }
    // Back rail at top? No, open at u0 (entrance descending +u from Red island), close end behind u1 at -16
    // Hanging brass sign on Union Red Line island pointing DOWN to Blue Line Curved Vault
    const redToBlueSignMat = mats.createBlueLineSignMaterial('BLUE LINE · LOWER VAULT ↓', 'CURVED PLATFORM');
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 3.6), redToBlueSignMat);
    signBoard.position.set(u0 - 0.1, -13.15, 0);
    stairGroup.add(signBoard);
    for (const pv of [-1.5, 1.5]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.1, 0.14), mats.agedBrass);
      post.position.set(u0 - 0.1, -14.45, pv);
      stairGroup.add(post);
    }

    addBakedParts(ug, proto);
    ug.add(stairGroup);

    const occs: StaticOccluderRecord[] = [];
    for (let i = 0; i < ugCasters.length; i++) {
      const occ = buildStaticOccluderRecord(ugCasters[i]);
      occs.push(occ);
      rec.undergroundOccluders.push(occ);
    }
    for (const deg of [-34, -17, 0, 17, 34]) {
      const a = (deg * Math.PI) / 180;
      addLampAndCone(
        rec,
        ug,
        cx,
        cz,
        Math.sin(a) * platMidR,
        BLUE_CEIL_Y - 0.25,
        BLUE_UNION_CENTER_Z + Math.cos(a) * platMidR,
        occs,
        `${rec.key}_blue_union_lamp_${deg}`,
        rng,
        24.0,
        0.78
      );
    }

    rec.hasBlueStation = true;
    rec.hasBlueTunnel = true;
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -28);
  }

  function attachBlueLineStation(
    rec: CityBlockRecord,
    st: BlueStationSpec,
    rng: () => number
  ): void {
    const cx = st.cx;
    const cz = st.cz;
    const ug = ensureUg(rec);
    const proto = new THREE.Group();
    const rotChamber = new THREE.Group();
    rotChamber.rotation.y = st.headingRad;
    const ugCasters: StaticShadowCaster[] = [];
    if (!rec.undergroundOccluders) rec.undergroundOccluders = [];

    // 1. Unrotated 2-flight L-shaped transfer stair from Green Line North Platform (-6.0) -> Mezzanine (-19.2)
    // Flight 1: lx ∈ [-17.5, -7.0], lz ∈ [-10.3, -7.1] (-6.0 -> -14.75)
    const f1Steps = 22;
    for (let i = 0; i < f1Steps; i++) {
      const t = (i + 0.5) / f1Steps;
      const sx = -17.5 + t * 10.5;
      const sy = THREE.MathUtils.lerp(-6.0, BLUE_MEZZ_MID_Y, t);
      addBox(proto, mats.limestone, 10.5 / f1Steps + 0.05, 0.34, 3.2, sx, sy - 0.17, -8.7);
    }
    // Enclosing walls around Flight 1 stairwell (leaves west entry lx = -17.5 open on Green North Platform)
    addBox(proto, blueTileWallMat, 14.8, 13.8, 0.34, -10.1, -12.6, -10.48);
    addBox(proto, blueStripeMat, 14.8, 0.45, 0.38, -10.1, -4.6, -10.48);
    addBox(proto, blueTileWallMat, 10.5, 10.2, 0.34, -12.25, -10.8, -6.92);
    // Blue Line entrance portal header right on the Green Line North Platform
    const greenBluePortalMat = mats.createBlueLineSignMaterial('BLUE LINE · DOWN ↓', st.name);
    const portalSign = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 3.5), greenBluePortalMat);
    portalSign.position.set(-17.55, -3.35, -8.7);
    ug.add(portalSign);
    for (const pz of [-10.3, -7.1]) {
      addBox(proto, blueTrimMat, 0.22, 3.2, 0.22, -17.55, -4.5, pz);
    }

    // Mid-landing: lx ∈ [-7.0, -3.0], lz ∈ [-10.3, -7.1] (-14.75)
    addBox(proto, blueFloorMat, 4.2, 0.38, 3.4, -5.0, BLUE_MEZZ_MID_Y - 0.19, -8.7);
    // Flight 2: lx ∈ [-7.0, -3.0], lz ∈ [-7.1, -1.6] (-14.75 -> -19.2)
    const f2Steps = 12;
    for (let i = 0; i < f2Steps; i++) {
      const t = (i + 0.5) / f2Steps;
      const sz = -7.1 + t * 5.5;
      const sy = THREE.MathUtils.lerp(BLUE_MEZZ_MID_Y, BLUE_MEZZ_Y, t);
      addBox(proto, mats.limestone, 4.0, 0.32, 5.5 / f2Steps + 0.05, -5.0, sy - 0.16, sz);
    }
    // Mezzanine connector apron: lx ∈ [-7.2, +1.2], lz ∈ [-2.2, +2.2] (-19.2)
    addBox(proto, blueFloorMat, 8.4, 0.34, 4.4, -3.0, BLUE_MEZZ_Y - 0.17, 0);

    // 2. Rotated Blue Line Chamber (`island` OR `side` outside platforms)
    const halfU = BLUE_PLAT_HALF_U;
    const chamberLen = halfU * 2; // 48.0m
    const wallH = BLUE_CEIL_Y - BLUE_TRACK_BALLAST_Y + 0.4;
    const stSignMat = mats.createBlueLineSignMaterial(
      st.name,
      st.style === 'island' ? 'BLUE LINE · CENTER PLATFORM' : 'BLUE LINE · OUTSIDE PLATFORMS'
    );
    const toUnionMat = mats.createBlueLineSignMaterial('TO UNION STATION', 'BLUE LINE EXPRESS');
    const outboundMat = mats.createBlueLineSignMaterial(
      st.bx < 0 ? 'NW HIGHLANDS' : 'NE RIDGE',
      'BLUE LINE EXPRESS'
    );

    if (st.style === 'island') {
      const outerWallV = 7.9;
      const fullW = outerWallV * 2;
      // Ballast, ceiling & side walls
      addBox(rotChamber, mats.gravelBallast, chamberLen, 0.4, fullW, 0, BLUE_TRACK_BALLAST_Y - 0.1, 0);
      addBox(rotChamber, mats.sootConcrete, chamberLen, 0.45, fullW + 0.8, 0, BLUE_CEIL_Y + 0.22, 0);
      for (const sgn of [-1, 1] as const) {
        addBox(rotChamber, blueTileWallMat, chamberLen, wallH, 0.42, 0, BLUE_TRACK_BALLAST_Y + wallH * 0.5, sgn * outerWallV);
        addBox(rotChamber, blueStripeMat, chamberLen, 0.52, 0.48, 0, BLUE_FLOOR_Y + 2.35, sgn * (outerWallV - 0.04));
        // Track rails & ties at v = ±5.2
        const tv = sgn * BLUE_ISLAND_HALF_SEP;
        for (const go of [-0.717, 0.717]) {
          addBox(rotChamber, mats.agedBrass, chamberLen, 0.16, 0.10, 0, BLUE_RAIL_Y, tv + go);
        }
        for (let tu = -halfU + 1.0; tu <= halfU - 1.0; tu += 1.6) {
          addBox(rotChamber, mats.mahoganyWood, 0.24, 0.14, 2.2, tu, BLUE_TIE_Y, tv);
        }
      }
      // Single center island platform: u ∈ [-24, +24], v ∈ [-3.75, +3.75]
      addBox(rotChamber, blueFloorMat, chamberLen, 1.5, 7.5, 0, BLUE_FLOOR_Y - 0.75, 0);
      for (const sgn of [-1, 1] as const) {
        addBox(rotChamber, mats.agedBrass, chamberLen, 0.05, 0.28, 0, BLUE_FLOOR_Y + 0.02, sgn * 3.55);
      }
      // Columns & benches
      for (let cu = -18; cu <= 18; cu += 9) {
        addBox(rotChamber, blueColumnMat, 0.42, BLUE_CEIL_Y - BLUE_FLOOR_Y, 0.42, cu, (BLUE_CEIL_Y + BLUE_FLOOR_Y) * 0.5, 0);
      }
      for (const bu of [-13.5, 16.5]) {
        addBench(rotChamber, bu, BLUE_FLOOR_Y, 0, 0);
      }
      // Mezzanine landing + center stair flight down to island
      addBox(rotChamber, blueFloorMat, 9.0, 0.34, 8.0, 0, BLUE_MEZZ_Y - 0.17, 0);
      const lsSteps = 12;
      for (let i = 0; i < lsSteps; i++) {
        const t = (i + 0.5) / lsSteps;
        const su = 4.0 + t * 6.0;
        const sy = THREE.MathUtils.lerp(BLUE_MEZZ_Y, BLUE_FLOOR_Y, t);
        addBox(rotChamber, mats.limestone, 6.0 / lsSteps + 0.05, 0.30, 3.2, su, sy - 0.15, 0);
      }
      // Island signage
      for (const su of [-12, 14]) {
        const sign = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.72, 0.16), stSignMat);
        sign.position.set(su, BLUE_FLOOR_Y + 3.4, 0);
        rotChamber.add(sign);
      }
      // Outer wall colliders
      for (const sgn of [-1, 1] as const) {
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, st.headingRad, 0, sgn * outerWallV, halfU, 0.3, BLUE_CEIL_Y, BLUE_TRACK_BALLAST_Y)
        );
      }
    } else {
      // Side (Outside) Platforms: tracks at v = ±2.7, platforms at |v| ∈ [4.15, 8.5]
      const outerWallV = 8.7;
      const fullW = outerWallV * 2;
      addBox(rotChamber, mats.gravelBallast, chamberLen, 0.4, fullW, 0, BLUE_TRACK_BALLAST_Y - 0.1, 0);
      addBox(rotChamber, mats.sootConcrete, chamberLen, 0.45, fullW + 0.8, 0, BLUE_CEIL_Y + 0.22, 0);
      for (const sgn of [-1, 1] as const) {
        addBox(rotChamber, blueTileWallMat, chamberLen, wallH, 0.42, 0, BLUE_TRACK_BALLAST_Y + wallH * 0.5, sgn * outerWallV);
        addBox(rotChamber, blueStripeMat, chamberLen, 0.52, 0.48, 0, BLUE_FLOOR_Y + 2.35, sgn * (outerWallV - 0.04));
        // Outside platform: |v| ∈ [4.15, 8.5] (center 6.325, width 4.35)
        addBox(rotChamber, blueFloorMat, chamberLen, 1.5, 4.35, 0, BLUE_FLOOR_Y - 0.75, sgn * 6.325);
        addBox(rotChamber, mats.agedBrass, chamberLen, 0.05, 0.26, 0, BLUE_FLOOR_Y + 0.02, sgn * 4.32);
        // Track rails & ties at v = ±2.7
        const tv = sgn * BLUE_TUNNEL_HALF_SEP;
        for (const go of [-0.717, 0.717]) {
          addBox(rotChamber, mats.agedBrass, chamberLen, 0.16, 0.10, 0, BLUE_RAIL_Y, tv + go);
        }
        for (let tu = -halfU + 1.0; tu <= halfU - 1.0; tu += 1.6) {
          addBox(rotChamber, mats.mahoganyWood, 0.24, 0.14, 2.2, tu, BLUE_TIE_Y, tv);
        }
        addBench(rotChamber, -12, BLUE_FLOOR_Y, sgn * 7.6, sgn > 0 ? Math.PI : 0);
        addBench(rotChamber, 16, BLUE_FLOOR_Y, sgn * 7.6, sgn > 0 ? Math.PI : 0);

        const wallSign = new THREE.Mesh(
          new THREE.BoxGeometry(3.8, 0.72, 0.12),
          sgn > 0 ? (st.bx < 0 ? outboundMat : toUnionMat) : (st.bx < 0 ? toUnionMat : outboundMat)
        );
        wallSign.position.set(-10, BLUE_FLOOR_Y + 2.75, sgn * (outerWallV - 0.28));
        if (sgn > 0) wallSign.rotation.y = Math.PI;
        rotChamber.add(wallSign);

        const nameSign = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.72, 0.12), stSignMat);
        nameSign.position.set(14, BLUE_FLOOR_Y + 2.75, sgn * (outerWallV - 0.28));
        if (sgn > 0) nameSign.rotation.y = Math.PI;
        rotChamber.add(nameSign);

        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, st.headingRad, 0, sgn * outerWallV, halfU, 0.3, BLUE_CEIL_Y, BLUE_TRACK_BALLAST_Y)
        );
      }
      // Center iron column row separating tracks at v = 0
      for (let cu = -18; cu <= 18; cu += 6) {
        addBox(rotChamber, blueColumnMat, 0.32, BLUE_CEIL_Y - BLUE_TRACK_BALLAST_Y, 0.32, cu, (BLUE_CEIL_Y + BLUE_TRACK_BALLAST_Y) * 0.5, 0);
      }
      // Overhead Mezzanine crossover bridge + twin stairs onto both outside platforms
      addBox(rotChamber, blueFloorMat, 9.0, 0.34, 17.0, 0, BLUE_MEZZ_Y - 0.17, 0);
      for (const sgn of [-1, 1] as const) {
        const lsSteps = 12;
        for (let i = 0; i < lsSteps; i++) {
          const t = (i + 0.5) / lsSteps;
          const su = 4.0 + t * 6.0;
          const sy = THREE.MathUtils.lerp(BLUE_MEZZ_Y, BLUE_FLOOR_Y, t);
          addBox(rotChamber, mats.limestone, 6.0 / lsSteps + 0.05, 0.30, 2.8, su, sy - 0.15, sgn * 6.2);
        }
      }
    }

    addBakedParts(ug, proto);
    addBakedParts(ug, rotChamber);

    // Station lighting (no heavy per-pixel shadow casters needed at -23.5)
    for (const lu of [-16, 0, 16]) {
      const [wlx, wlz] = localRotatedToWorldXZ(lu, 0, 0, 0, st.headingRad);
      addLampAndCone(
        rec,
        ug,
        cx,
        cz,
        wlx,
        BLUE_CEIL_Y - 0.25,
        wlz,
        [],
        `${rec.key}_blue_st_lamp_${lu}`,
        rng,
        22.0,
        0.72
      );
    }

    void ugCasters;
    rec.hasBlueStation = true;
    rec.hasBlueTunnel = true;
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -28);
  }

  function isSInsideAnyStationChamber(s: number): boolean {
    for (let i = 0; i < BLUE_STATIONS.length; i++) {
      const st = BLUE_STATIONS[i];
      if (st.style === 'union_curved') {
        if (Math.abs(s) <= BLUE_UNION_ARC_HALF_S - 1.0) return true;
      } else {
        if (Math.abs(s - st.sCenter) <= BLUE_PLAT_HALF_U - 1.0) return true;
      }
    }
    return false;
  }

  function attachBlueLineTunnel(rec: CityBlockRecord, rng: () => number): void {
    const spans = getBlueLineSpansForBlock(rec.bx, rec.bz);
    if (spans.length === 0) return;

    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const ug = ensureUg(rec);
    const proto = new THREE.Group();
    const step = 6.0;
    const wallH = BLUE_CEIL_Y - BLUE_TRACK_BALLAST_Y + 0.4;
    let builtSegs = 0;

    for (let si = 0; si < spans.length; si++) {
      const sp = spans[si];
      for (let s0 = sp.sStart; s0 < sp.sEnd; s0 += step) {
        const s1 = Math.min(sp.sEnd, s0 + step);
        const sm = (s0 + s1) * 0.5;
        if (isSInsideAnyStationChamber(sm)) continue;

        const cA = evalBlueCenterPose(s0);
        const cB = evalBlueCenterPose(s1);
        const cM = evalBlueCenterPose(sm);
        const len = Math.hypot(cB.x - cA.x, cB.z - cA.z) + 0.45;
        const ry = Math.atan2(-(cB.z - cA.z), cB.x - cA.x);
        const lx = cM.x - cx;
        const lz = cM.z - cz;
        const wallOff = cM.halfSep + 2.4;
        const fullW = wallOff * 2;

        addBox(proto, mats.gravelBallast, len, 0.4, fullW, lx, BLUE_TRACK_BALLAST_Y - 0.1, lz, ry);
        addBox(proto, mats.sootConcrete, len, 0.45, fullW + 0.6, lx, BLUE_CEIL_Y + 0.22, lz, ry);

        for (const sgn of [-1, 1] as const) {
          const wx = cM.x + cM.nx * (wallOff * sgn) - cx;
          const wz = cM.z + cM.nz * (wallOff * sgn) - cz;
          addBox(proto, mats.sootConcrete, len, wallH, 0.4, wx, BLUE_TRACK_BALLAST_Y + wallH * 0.5, wz, ry);
          addBox(proto, blueStripeMat, len + 0.02, 0.34, 0.44, wx, BLUE_FLOOR_Y + 2.1, wz, ry);
          rec.colliders.push(
            localRotatedBoxToWorldOBB(cx, cz, ry, wx, wz, len * 0.5, 0.28, BLUE_CEIL_Y, BLUE_TRACK_BALLAST_Y)
          );
        }

        // Exact track rails & ties matching evalBlueTrackPose
        for (const tr of [0, 1] as const) {
          const p0 = evalBlueTrackPose(s0, tr);
          const p1 = evalBlueTrackPose(s1, tr);
          const pM = evalBlueTrackPose(sm, tr);
          const tLen = Math.hypot(p1.x - p0.x, p1.z - p0.z) + 0.2;
          const tRy = Math.atan2(-(p1.z - p0.z), p1.x - p0.x);
          const tx = pM.x - cx;
          const tz = pM.z - cz;
          const tnx = -(p1.z - p0.z) / Math.max(1e-4, Math.hypot(p1.x - p0.x, p1.z - p0.z));
          const tnz = (p1.x - p0.x) / Math.max(1e-4, Math.hypot(p1.x - p0.x, p1.z - p0.z));
          for (const go of [-0.717, 0.717]) {
            addBox(proto, mats.agedBrass, tLen, 0.16, 0.10, tx + tnx * go, BLUE_RAIL_Y, tz + tnz * go, tRy);
          }
          addBox(proto, mats.mahoganyWood, 0.24, 0.14, 2.2, tx, BLUE_TIE_Y, tz, tRy);
        }

        // Warm tunnel sconce every ~18m
        if (builtSegs % 3 === 0) {
          addLampAndCone(
            rec,
            ug,
            cx,
            cz,
            lx,
            BLUE_CEIL_Y - 0.25,
            lz,
            [],
            `${rec.key}_blue_tun_lamp_${builtSegs}`,
            rng,
            19.0,
            0.48
          );
        }
        builtSegs++;
      }
    }

    if (builtSegs > 0) {
      addBakedParts(ug, proto);
      rec.hasBlueTunnel = true;
      rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -28);
    }
  }

  return {
    attachUnionBlueLineVault,
    attachBlueLineStation,
    attachBlueLineTunnel,
  };
}
