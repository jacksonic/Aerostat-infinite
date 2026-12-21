import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  LightAnchor,
} from '../../types/world';
import {
  CityBuilderContext,
  DIAG_FLOOR_Y,
  DIAG_PLAT_HALF_U,
  DIAG_PLAT_HALF_V,
  DIAG_ROT_Y,
  DIAG_TRACK_V,
  GRID_STEP,
  MONO_FLOOR_Y,
  MONO_RAIL_Y,
  MONO_TRUSS_TOP_Y,
  MONO_WEST_BZ,
  MONO_WEST_TERMINUS_BX,
  MONO_YARD_EAST_BX,
  MONO_YARD_WEST_BX,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  localRotatedBoxToWorldOBB,
  localRotatedToWorldXZ,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';

const YARD_STORAGE_ZS = [-16, -8, 0, 8, 16] as const;

// Inspection catwalk & street stair on (-29, -28)
const YARD_CATWALK_LX_MIN = -34.0;
const YARD_CATWALK_LX_MAX = 32.0;
const YARD_CATWALK_LZ_MIN = 19.6;
const YARD_CATWALK_LZ_MAX = 22.8;
const YARD_STAIR_LX_MIN = 10.0;
const YARD_STAIR_LX_MAX = 32.0;
const YARD_STAIR_LZ_MIN = 22.8;
const YARD_STAIR_LZ_MAX = 25.6;

/**
 * Walkable ground height for the elevated inspection catwalk & access stair on (-29, -28).
 */
export function getMonoYardGroundHeightAt(
  x: number,
  z: number,
  currentFootY: number
): number | null {
  if (currentFootY < -1.0) return null;
  const cx = MONO_YARD_EAST_BX * GRID_STEP; // -2030
  const cz = MONO_WEST_BZ * GRID_STEP; // -1960
  const lx = x - cx;
  const lz = z - cz;
  if (lx < -36 || lx > 36 || lz < -36 || lz > 36) return null;

  // Street-to-catwalk stair along south edge: lx=32 (0.14) -> lx=10 (11.6)
  if (
    lx >= YARD_STAIR_LX_MIN - 0.15 &&
    lx <= YARD_STAIR_LX_MAX + 0.15 &&
    lz >= YARD_STAIR_LZ_MIN - 0.15 &&
    lz <= YARD_STAIR_LZ_MAX + 0.15
  ) {
    const t = THREE.MathUtils.clamp(
      (YARD_STAIR_LX_MAX - lx) / (YARD_STAIR_LX_MAX - YARD_STAIR_LX_MIN),
      0,
      1
    );
    const sy = THREE.MathUtils.lerp(0.14, MONO_FLOOR_Y, t);
    if (Math.abs(sy - currentFootY) <= 1.85) {
      return sy;
    }
  }

  // Elevated catwalk deck running east-west at MONO_FLOOR_Y (11.6)
  if (
    currentFootY >= MONO_FLOOR_Y - 1.5 &&
    lx >= YARD_CATWALK_LX_MIN - 0.15 &&
    lx <= YARD_CATWALK_LX_MAX + 0.15 &&
    lz >= YARD_CATWALK_LZ_MIN - 0.15 &&
    lz <= YARD_CATWALK_LZ_MAX + 0.15
  ) {
    return MONO_FLOOR_Y;
  }

  return null;
}

/**
 * Walkable ground height for the standalone Red Line terminus at (-28, -28)
 * (direct street entrance kiosk -> mid-landing -> 45° Red Line island, NO Green Line E-W).
 */
export function getRedMonoTerminusGroundHeightAt(
  x: number,
  z: number,
  currentFootY: number
): number | null {
  if (currentFootY > 1.8) return null;
  const cx = MONO_WEST_TERMINUS_BX * GRID_STEP; // -1960
  const cz = MONO_WEST_BZ * GRID_STEP; // -1960
  const lx = x - cx;
  const lz = z - cz;
  if (Math.abs(lx) > 38 || Math.abs(lz) > 38) return null;

  const cutoff = currentFootY + 1.55;
  let bestY: number | null = null;
  const consider = (y: number) => {
    if (y <= cutoff && (bestY === null || y > bestY)) {
      bestY = y;
    }
  };

  // Flight 1 (surface kiosk): lx ∈ [5.5, 9.5], lz ∈ [-22.0, -10.0] (0.14 -> -8.0)
  if (lx >= 5.35 && lx <= 9.65 && lz >= -22.15 && lz <= -9.85) {
    const t = THREE.MathUtils.clamp((lz - -22.0) / 12.0, 0, 1);
    consider(THREE.MathUtils.lerp(0.14, -8.0, t));
  }
  // Mid-landing: lx ∈ [5.5, 9.5], lz ∈ [-10.0, -6.0] (-8.0)
  if (lx >= 5.35 && lx <= 9.65 && lz >= -10.15 && lz <= -5.85) {
    consider(-8.0);
  }
  // Flight 2 (down to Red island): lx ∈ [-0.5, 5.5], lz ∈ [-9.5, -6.5] (-8.0 -> -16.0)
  if (lx >= -0.65 && lx <= 5.65 && lz >= -9.65 && lz <= -6.35) {
    const t = THREE.MathUtils.clamp((5.5 - lx) / 6.0, 0, 1);
    consider(THREE.MathUtils.lerp(-8.0, DIAG_FLOOR_Y, t));
  }
  // 45° Red Line island platform (-16.0)
  if (currentFootY < -13.0) {
    const u = (lx + lz) * Math.SQRT1_2;
    const v = (-lx + lz) * Math.SQRT1_2;
    if (Math.abs(u) <= DIAG_PLAT_HALF_U + 0.2 && Math.abs(v) <= DIAG_PLAT_HALF_V + 0.2) {
      consider(DIAG_FLOOR_Y);
    }
  }
  return bestY;
}

export interface MonoYardGenerator {
  buildMonoYardBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  attachStandaloneRedLineTerminus: (rec: CityBlockRecord, rng: () => number) => void;
}

export function createMonoYardGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
): MonoYardGenerator {
  const { mats, regGeo, regMat, streetPlaneGeo, finalizeBlockShadowMesh } = ctx;
  const { buildStreetlamp } = streetProps;

  const steelMat = mats.monorailSteel;
  const darkIronMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.56, metalness: 0.62 })
  );
  const shedCorrugatedMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x4b535b, roughness: 0.72, metalness: 0.42 })
  );
  const carYellowMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xd9a632, roughness: 0.36, metalness: 0.35 })
  );
  const carCreamMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xeee4ca, roughness: 0.42, metalness: 0.15 })
  );
  const carWinMat = regMat(new THREE.MeshBasicMaterial({ color: 0x263240 }));
  const bufferRedMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xa62626, roughness: 0.55 })
  );
  const sigGreenMat = regMat(new THREE.MeshBasicMaterial({ color: 0x33ee66 }));
  const sigAmberMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffaa22 }));
  const sigRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3333 }));
  const tileWallMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xded9ce, roughness: 0.56 })
  );
  const redStripeMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x99202b, roughness: 0.38 })
  );
  const platFloorMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x96918a, roughness: 0.65 })
  );
  const bulbMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffe4aa }));
  void MONO_YARD_WEST_BX;

  function addBox(
    target: THREE.Group,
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
      applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, 18),
      mat
    );
    m.position.set(x, y, z);
    if (ry !== 0) m.rotation.y = ry;
    target.add(m);
    return m;
  }

  function addBeamBetween(
    target: THREE.Group,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    y: number,
    h: number,
    d: number,
    mat: THREE.Material
  ): void {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz) + 0.12;
    const ry = Math.atan2(-dz, dx);
    addBox(target, mat, len, h, d, (x0 + x1) * 0.5, y, (z0 + z1) * 0.5, ry);
  }

  function addPortalBent(target: THREE.Group, lx: number, halfZ: number): void {
    for (const sgn of [-1, 1] as const) {
      addBox(target, darkIronMat, 0.72, MONO_TRUSS_TOP_Y + 0.2, 0.72, lx, (MONO_TRUSS_TOP_Y + 0.2) * 0.5, sgn * halfZ);
      addBox(target, mats.sootConcrete, 1.35, 1.1, 1.35, lx, 0.55, sgn * halfZ);
    }
    addBox(target, steelMat, 0.85, 1.25, halfZ * 2 + 1.0, lx, MONO_TRUSS_TOP_Y - 0.55, 0);
  }

  function addParkedMonoCar(target: THREE.Group, lx: number, lz: number): void {
    const carLen = 11.4;
    // Overhead running bogies clamped to MONO_RAIL_Y (15.65)
    for (const bx of [-3.3, 3.3]) {
      addBox(target, darkIronMat, 1.4, 0.72, 0.65, lx + bx, MONO_RAIL_Y - 0.1, lz);
      addBox(target, darkIronMat, 0.26, 1.25, 0.36, lx + bx, MONO_RAIL_Y - 0.95, lz);
    }
    // Suspended car body (cream upper, ochre-yellow lower skirt, windows)
    addBox(target, carYellowMat, carLen, 1.35, 2.45, lx, MONO_FLOOR_Y + 0.65, lz);
    addBox(target, carCreamMat, carLen, 1.15, 2.42, lx, MONO_FLOOR_Y + 1.88, lz);
    addBox(target, darkIronMat, carLen + 0.12, 0.32, 2.25, lx, MONO_FLOOR_Y + 2.62, lz);
    for (const wx of [-4.0, -1.6, 1.6, 4.0]) {
      addBox(target, carWinMat, 1.8, 0.72, 2.48, lx + wx, MONO_FLOOR_Y + 1.78, lz);
    }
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

  function buildMonoYardBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const lightAnchors: LightAnchor[] = [];

    const ground = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
    ground.receiveShadow = true;
    surfaceGroup.add(ground);

    const proto = new THREE.Group();

    // Perimeter low concrete curb + steel fence along north & south edges
    for (const sgn of [-1, 1] as const) {
      addBox(proto, mats.sootConcrete, 56.0, 0.45, 0.55, 0, 0.22, sgn * 28.0);
      addBox(proto, darkIronMat, 56.0, 1.85, 0.12, 0, 1.35, sgn * 28.0);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 0, sgn * 28.0, 28.0, 0.35, 2.6, 0));
    }

    // Floodlight poles around yard apron
    for (const lx of [-20, 20]) {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, 26.2);
      surfaceGroup.add(lamp);
      pushLightAnchor(lightAnchors, cx, cz, 0, lx, 5.5, 26.2, 0xffd796, 16, 28, 1.0, rng() * Math.PI * 2, false);
    }

    const railY = MONO_RAIL_Y;
    const beamY = MONO_TRUSS_TOP_Y - 0.55;

    if (bx === MONO_YARD_EAST_BX) {
      // (-29, -28): Elevated Switching Throat fanning 2 mainline tracks (±2.55) into 5 storage tracks
      // Mainline stub on east side (lx = 22..35)
      for (const mz of [-2.55, 2.55]) {
        addBox(proto, steelMat, 14.0, 1.15, 0.55, 28.0, beamY, mz);
        addBox(proto, darkIronMat, 14.0, 0.25, 0.28, 28.0, railY, mz);
      }
      // Smooth fan turnout girders across lx = -18..+22
      addBeamBetween(proto, 22, -2.55, -18, -16, beamY, 1.05, 0.52, steelMat);
      addBeamBetween(proto, 22, -2.55, -18, -8, beamY, 1.05, 0.52, steelMat);
      addBeamBetween(proto, 22, 2.55, -18, 0, beamY, 1.05, 0.52, steelMat);
      addBeamBetween(proto, 22, 2.55, -18, 8, beamY, 1.05, 0.52, steelMat);
      addBeamBetween(proto, 22, 2.55, -18, 16, beamY, 1.05, 0.52, steelMat);

      addBeamBetween(proto, 22, -2.55, -18, -16, railY, 0.24, 0.28, darkIronMat);
      addBeamBetween(proto, 22, -2.55, -18, -8, railY, 0.24, 0.28, darkIronMat);
      addBeamBetween(proto, 22, 2.55, -18, 0, railY, 0.24, 0.28, darkIronMat);
      addBeamBetween(proto, 22, 2.55, -18, 8, railY, 0.24, 0.28, darkIronMat);
      addBeamBetween(proto, 22, 2.55, -18, 16, railY, 0.24, 0.28, darkIronMat);

      // Parallel storage lead stubs on west side (lx = -35..-18)
      for (const sz of YARD_STORAGE_ZS) {
        addBox(proto, steelMat, 17.5, 1.15, 0.55, -26.25, beamY, sz);
        addBox(proto, darkIronMat, 17.5, 0.25, 0.28, -26.25, railY, sz);
      }

      // Elevated portal support bents
      for (const bxPos of [-28, -10, 8, 26]) {
        addPortalBent(proto, bxPos, 18.8);
      }

      // Overhead yard signal gantry at lx = 24
      for (const [sz, mat] of [
        [-2.55, sigGreenMat],
        [0, sigAmberMat],
        [2.55, sigRedMat],
      ] as const) {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), mat);
        lamp.position.set(24.0, MONO_TRUSS_TOP_Y + 0.55, sz);
        proto.add(lamp);
      }
      pushLightAnchor(lightAnchors, cx, cz, 0, 24.0, MONO_TRUSS_TOP_Y + 0.6, 0, 0xffaa22, 18, 32, 1.0, 0, false);

      // Walkable elevated inspection catwalk (y = MONO_FLOOR_Y = 11.6) + steel street access stair
      addBox(
        proto,
        darkIronMat,
        YARD_CATWALK_LX_MAX - YARD_CATWALK_LX_MIN,
        0.26,
        YARD_CATWALK_LZ_MAX - YARD_CATWALK_LZ_MIN,
        (YARD_CATWALK_LX_MIN + YARD_CATWALK_LX_MAX) * 0.5,
        MONO_FLOOR_Y - 0.13,
        (YARD_CATWALK_LZ_MIN + YARD_CATWALK_LZ_MAX) * 0.5
      );
      addBox(proto, darkIronMat, YARD_CATWALK_LX_MAX - YARD_CATWALK_LX_MIN, 1.0, 0.12, (YARD_CATWALK_LX_MIN + YARD_CATWALK_LX_MAX) * 0.5, MONO_FLOOR_Y + 0.5, YARD_CATWALK_LZ_MIN);
      const stairSteps = 26;
      for (let i = 0; i < stairSteps; i++) {
        const t = (i + 0.5) / stairSteps;
        const sx = YARD_STAIR_LX_MAX - t * (YARD_STAIR_LX_MAX - YARD_STAIR_LX_MIN);
        const sy = THREE.MathUtils.lerp(0.14, MONO_FLOOR_Y, t);
        addBox(proto, darkIronMat, 22.0 / stairSteps + 0.06, 0.24, 2.8, sx, sy - 0.12, (YARD_STAIR_LZ_MIN + YARD_STAIR_LZ_MAX) * 0.5);
      }
    } else {
      // (-30, -28) and (-31, -28): 5 parallel elevated storage tracks
      const isWestEnd = bx === MONO_YARD_WEST_BX;
      const trackLen = isWestEnd ? 67.0 : 70.0;
      const trackMidX = isWestEnd ? 1.5 : 0.0;
      for (const sz of YARD_STORAGE_ZS) {
        addBox(proto, steelMat, trackLen, 1.15, 0.55, trackMidX, beamY, sz);
        addBox(proto, darkIronMat, trackLen, 0.25, 0.28, trackMidX, railY, sz);
        if (isWestEnd) {
          // Heavy riveted red/yellow buffer stop
          addBox(proto, bufferRedMat, 1.2, 2.2, 1.8, -31.5, MONO_RAIL_Y - 0.35, sz);
        }
      }
      for (const bxPos of [-26, -8, 10, 28]) {
        addPortalBent(proto, bxPos, 18.8);
      }

      if (!isWestEnd) {
        // (-30, -28): Parked vintage Yellow Monorail consists on tracks 0, 2, 3
        for (const sz of [-16, 0, 8]) {
          addParkedMonoCar(proto, -14, sz);
          addParkedMonoCar(proto, 14, sz);
        }
      } else {
        // (-31, -28): Parked cars + open-ended Elevated Maintenance Car Barn spanning north 3 tracks
        for (const sz of [-8, 16]) {
          addParkedMonoCar(proto, -10, sz);
          addParkedMonoCar(proto, 8, sz);
        }
        // Car Barn enclosure (lz ∈ [-20.5, +4.5], lx ∈ [-29, +23], y = 10.6..21.5)
        addBox(proto, shedCorrugatedMat, 52.0, 0.45, 25.0, -3.0, 21.4, -8.0); // roof
        addBox(proto, shedCorrugatedMat, 52.0, 10.8, 0.45, -3.0, 16.0, -20.5); // north wall
        addBox(proto, shedCorrugatedMat, 52.0, 10.8, 0.45, -3.0, 16.0, 4.5); // south wall
        addBox(proto, shedCorrugatedMat, 0.45, 10.8, 25.0, -29.0, 16.0, -8.0); // west rear wall
        // Warm overhead shop lamps inside open-ended barn
        for (const lx of [-18, -2, 14]) {
          const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 5), bulbMat);
          bulb.position.set(lx, 20.6, -8.0);
          proto.add(bulb);
          pushLightAnchor(lightAnchors, cx, cz, 0, lx, 20.4, -8.0, 0xffd58a, 18, 30, 1.0, rng() * Math.PI * 2, false);
        }
        skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, -3.0, -8.0, 26.0, 12.5, 22.0, 10.0));
      }
    }

    addBakedParts(surfaceGroup, proto);

    const staticShadow = finalizeBlockShadowMesh([]);
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 40, -4, cz - 40),
      new THREE.Vector3(cx + 40, 26, cz + 40)
    );

    return {
      key,
      bx,
      bz,
      kind: 'mono_yard',
      name:
        bx === MONO_YARD_EAST_BX
          ? 'Monorail Elevated Switching Throat'
          : bx === MONO_YARD_WEST_BX
          ? 'Monorail Elevated Car Barn'
          : 'Monorail Elevated Storage Yard',
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      hasMonorail: true,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      lightAnchors,
    };
  }

  /**
   * Builds the northernmost Red Line station at (-28, -28) as a standalone station
   * with a direct street entrance kiosk (NO Green Line E-W subway on bz = -28).
   */
  function attachStandaloneRedLineTerminus(rec: CityBlockRecord, rng: () => number): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }

    const surfProto = new THREE.Group();
    const ugProto = new THREE.Group();

    // 1. Direct Street Entrance Kiosk on north park edge: lx ∈ [5.5, 9.5], lz ∈ [-22.0, -10.0]
    const redSignMat = mats.createRedLineSignMaterial('RED LINE EXPRESS', 'MONORAIL TRANSFER');
    const kioskSign = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.72, 0.24), redSignMat);
    kioskSign.position.set(7.5, 3.65, -22.2);
    rec.surfaceGroup.add(kioskSign);
    addBox(surfProto, mats.agedBrass, 0.24, 3.6, 0.24, 5.4, 1.8, -22.2);
    addBox(surfProto, mats.agedBrass, 0.24, 3.6, 0.24, 9.6, 1.8, -22.2);
    addBox(surfProto, mats.sootConcrete, 4.8, 0.35, 3.2, 7.5, 3.9, -20.8);
    // Low guardrails along stair opening
    addBox(surfProto, mats.rustedIron, 0.18, 1.05, 12.2, 5.38, 0.65, -16.0);
    addBox(surfProto, mats.rustedIron, 0.18, 1.05, 12.2, 9.62, 0.65, -16.0);
    addBox(surfProto, mats.rustedIron, 4.4, 1.05, 0.18, 7.5, 0.65, -9.92);

    // 2-flight staircase descending straight to Red Line island (-16.0)
    const f1Steps = 22;
    for (let i = 0; i < f1Steps; i++) {
      const t = (i + 0.5) / f1Steps;
      const sz = -22.0 + t * 12.0;
      const sy = THREE.MathUtils.lerp(0.14, -8.0, t);
      addBox(ugProto, mats.limestone, 4.0, 0.36, 12.0 / f1Steps + 0.05, 7.5, sy - 0.18, sz);
    }
    addBox(ugProto, platFloorMat, 4.2, 0.36, 4.2, 7.5, -8.18, -8.0);
    const f2Steps = 16;
    for (let i = 0; i < f2Steps; i++) {
      const t = (i + 0.5) / f2Steps;
      const sx = 5.5 - t * 6.0;
      const sy = THREE.MathUtils.lerp(-8.0, DIAG_FLOOR_Y, t);
      addBox(ugProto, mats.limestone, 6.0 / f2Steps + 0.05, 0.36, 3.0, sx, sy - 0.18, -8.0);
    }

    // 2. 45° Diagonal Red Line Island Platform & Tracks at DIAG_FLOOR_Y (-16.0)
    const rotChamber = new THREE.Group();
    rotChamber.rotation.y = DIAG_ROT_Y;
    const len = DIAG_PLAT_HALF_U * 2;
    addBox(rotChamber, platFloorMat, len, 1.5, DIAG_PLAT_HALF_V * 2, 0, DIAG_FLOOR_Y - 0.75, 0);
    addBox(rotChamber, mats.gravelBallast, 98.0, 0.4, 18.6, 0, -17.45, 0);
    addBox(rotChamber, mats.sootConcrete, 98.0, 0.45, 19.2, 0, -11.0, 0);
    for (const sgn of [-1, 1] as const) {
      addBox(rotChamber, tileWallMat, 98.0, 6.6, 0.42, 0, -14.2, sgn * 9.15);
      addBox(rotChamber, redStripeMat, 98.0, 0.5, 0.46, 0, -13.6, sgn * 9.1);
      addBox(rotChamber, mats.agedBrass, len, 0.05, 0.28, 0, DIAG_FLOOR_Y + 0.02, sgn * (DIAG_PLAT_HALF_V - 0.2));
      for (const go of [-0.717, 0.717]) {
        addBox(rotChamber, mats.agedBrass, 98.0, 0.16, 0.10, 0, -17.12, sgn * DIAG_TRACK_V + go);
      }
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, 0, sgn * 9.15, 49.0, 0.3, -10.8, -17.6)
      );
    }
    const nameSign = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.78, 0.16),
      mats.createRedLineSignMaterial('WEST END · MONORAIL', 'RED LINE TERMINUS')
    );
    nameSign.position.set(-10.0, DIAG_FLOOR_Y + 3.4, 0);
    rotChamber.add(nameSign);

    addBakedParts(rec.surfaceGroup, surfProto);
    addBakedParts(rec.undergroundGroup, ugProto);
    addBakedParts(rec.undergroundGroup, rotChamber);

    if (!rec.tunnelLights) rec.tunnelLights = [];
    for (const lu of [-16, 0, 16]) {
      const [wx, wz] = localRotatedToWorldXZ(lu, 0, 0, 0, DIAG_ROT_Y);
      pushLightAnchor(rec.lightAnchors, cx, cz, 0, wx, -12.0, wz, 0xffd58a, 12, 24, 1.35, rng() * Math.PI * 2, true, undefined, true);
      const cone: ConeLightData = {
        id: `${rec.key}_red_mono_term_${lu}`,
        origin: new THREE.Vector3(cx + wx, -12.0, cz + wz),
        direction: new THREE.Vector3(0, -1, 0),
        cosInner: Math.cos(0.45),
        cosOuter: Math.cos(1.22),
        sinOuter: Math.sin(1.22),
        range: 20,
        color: 0xffd58a,
        intensity: 0.72,
        isUnderground: true,
      };
      rec.tunnelLights.push(cone);
    }

    rec.hasDiagonalTunnel = true;
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -20);
  }

  return {
    buildMonoYardBlock,
    attachStandaloneRedLineTerminus,
  };
}
