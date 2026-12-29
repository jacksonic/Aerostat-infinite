import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CollisionBox,
  ConeLightData,
  LightAnchor,
  StaticOccluderRecord,
  SubwayStationZone,
  WorldArtifact,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import {
  BakedStaticPart,
  CityBuilderContext,
  DIAG_FLOOR_Y,
  DIAG_HALF_SPAN_U,
  DIAG_PLAT_HALF_V,
  DIAG_ROT_Y,
  DIAG_TRACK_V,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getGreenLineConnectionInfo,
  localBoxToWorldAABB,
  localDirToWorld,
  localRotatedBoxToWorldOBB,
  localRotatedDirToWorld,
  localRotatedToWorldXZ,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  BlueLineBuilder,
  UNION_BLUE_PIT_HALF_V,
  UNION_BLUE_PIT_U_MAX,
  UNION_BLUE_PIT_U_MIN,
  getUnionBlueVaultGroundHeightAt,
} from './blueLineBuilder';

export const UNION_VAULT_HALF = 24.5;
export const UNION_GALLERY_Y = 0.18;
export const UNION_GREEN_Y = -6.0;
export const UNION_MID_Y = -10.8;
export const UNION_RED_Y = DIAG_FLOOR_Y; // -16.0

export const UNION_NW_STAIR = { minX: -15.2, maxX: -5.2, minZ: -23.4, maxZ: -19.2 } as const;
export const UNION_NE_STAIR = { minX: 5.2, maxX: 15.2, minZ: -23.4, maxZ: -19.2 } as const;
export const UNION_SW_STAIR = { minX: -15.2, maxX: -5.2, minZ: 19.2, maxZ: 23.4 } as const;

const VAULT_CROWN_Y = -0.22;
const VAULT_DROP = 1.70; // yVault(±24.5) = -1.92
const VAULT_FLOOR_THICK = 0.24;

// Upper / Hub / Lower 45° Diagonal Transfer (aligned along U = (x+z)/SQRT2, V = (-x+z)/SQRT2)
const DIAG_UPPER_START_U = -21.5;
const DIAG_UPPER_END_U = -12.8;
const DIAG_HUB_END_U = -9.6;
const DIAG_LOWER_END_U = -1.6;
const DIAG_STAIR_HALF_V = 2.1;

// West Under-Viaduct Promenade & West-South Transfer Stair
const WS_PROM_MIN_X = -23.4;
const WS_PROM_MAX_X = -19.4;
const WS_PROM_MIN_Z = 1.298;
const WS_STAIR_BOT_Z = 15.40;
const WS_STAIR_TOP_Z = 22.40;

const DIAG_PORTAL_U = 25.47; // Exact plane where v = ±9.18 meets x = ±24.5, z = ±24.5 corners

// NW Terrace convex diagonal apron polygon connecting NW Terrace, North Cross-Bridge, West Balcony, and Upper 45° Stair threshold
const NW_APRON_POLY: Array<[number, number]> = [
  [-18.5, -18.5],
  [-15.2, -18.5],
  [-13.718, -16.688],
  [-16.688, -13.718],
  [-18.5, -13.718],
];

// Mid-Vault Skybridge polygon in XZ extending SW from Mid-Vault Hub (v = +2.1) across Red Track 1 to West Promenade (x = -19.4)
const SKYBRIDGE_POLY: Array<[number, number]> = [
  [-10.5359, -7.5660], // (u = -12.8, v = +2.1)
  [-8.2731, -5.3033], // (u = -9.6, v = +2.1)
  [-19.4, 5.8235], // (u = -9.6, x = -19.4)
  [-19.4, 1.2981], // (u = -12.8, x = -19.4)
];

function pointInConvexPolyXZ(x: number, z: number, poly: Array<[number, number]>): boolean {
  let sign = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % n];
    const cross = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    if (Math.abs(cross) > 1e-6) {
      if (sign === 0) sign = cross > 0 ? 1 : -1;
      else if ((cross > 0 ? 1 : -1) !== sign) return false;
    }
  }
  return true;
}

export function unionVaultCeilingY(x: number): number {
  const nx = Math.min(1, Math.abs(x) / UNION_VAULT_HALF);
  return VAULT_CROWN_Y - VAULT_DROP * nx * nx;
}

/**
 * Resolves exact walkable surface elevation inside Union Station (0, 0)'s vaulted hall,
 * 3 gallery stairwells, terraces, diagonal 45° stair/skybridge, and dual subway track levels.
 * Returns null if (x, z, currentFootY) should fall through to regular surface/gallery slabs.
 */
export function getUnionVaultGroundHeightAt(
  x: number,
  z: number,
  currentFootY: number
): number | null {
  if (Math.abs(x) > 42.5 || Math.abs(z) > 42.5 || currentFootY > 2.2) return null;
  if ((Math.abs(x) > 35.6 || Math.abs(z) > 35.6) && currentFootY >= -10.5) return null;

  const u = (x + z) * Math.SQRT1_2;
  const v = (-x + z) * Math.SQRT1_2;

  // Check if standing inside any of the 3 Gallery Stairwell footprints (top x -> bottom x)
  const inNWStair =
    x >= UNION_NW_STAIR.minX - 0.05 &&
    x <= UNION_NW_STAIR.maxX + 0.05 &&
    z >= UNION_NW_STAIR.minZ &&
    z <= UNION_NW_STAIR.maxZ;
  const inNEStair =
    x >= UNION_NE_STAIR.minX - 0.05 &&
    x <= UNION_NE_STAIR.maxX + 0.05 &&
    z >= UNION_NE_STAIR.minZ &&
    z <= UNION_NE_STAIR.maxZ;
  const inSWStair =
    x >= UNION_SW_STAIR.minX - 0.05 &&
    x <= UNION_SW_STAIR.maxX + 0.05 &&
    z >= UNION_SW_STAIR.minZ &&
    z <= UNION_SW_STAIR.maxZ;

  // On surface/gallery (currentFootY >= -1.0), ONLY intercept inside the 3 stairwell openings!
  if (currentFootY >= -1.0 && !inNWStair && !inNEStair && !inSWStair) {
    return null;
  }

  const cutoff = currentFootY + 0.95;
  let bestY: number | null = null;
  const consider = (y: number) => {
    if (y <= cutoff && (bestY === null || y > bestY)) {
      bestY = y;
    }
  };

  // 1. Gallery Stairwells (0.18 <-> -6.0)
  if (inNWStair) {
    const t = THREE.MathUtils.clamp(
      (UNION_NW_STAIR.maxX - x) / (UNION_NW_STAIR.maxX - UNION_NW_STAIR.minX),
      0,
      1
    );
    consider(THREE.MathUtils.lerp(UNION_GALLERY_Y, UNION_GREEN_Y, t));
  }
  if (inNEStair) {
    const t = THREE.MathUtils.clamp(
      (x - UNION_NE_STAIR.minX) / (UNION_NE_STAIR.maxX - UNION_NE_STAIR.minX),
      0,
      1
    );
    consider(THREE.MathUtils.lerp(UNION_GALLERY_Y, UNION_GREEN_Y, t));
  }
  if (inSWStair) {
    const t = THREE.MathUtils.clamp(
      (UNION_SW_STAIR.maxX - x) / (UNION_SW_STAIR.maxX - UNION_SW_STAIR.minX),
      0,
      1
    );
    consider(THREE.MathUtils.lerp(UNION_GALLERY_Y, UNION_GREEN_Y, t));
  }

  // 2. Green Level (-6.0): Terraces, Cross-Bridge, Balconies, Platforms & Corridors
  const onGreenLevel =
    // NW Terrace
    (x >= -UNION_VAULT_HALF &&
      x <= -15.2 &&
      z >= -UNION_VAULT_HALF &&
      z <= -18.5) ||
    // NE Terrace
    (x >= 15.2 &&
      x <= UNION_VAULT_HALF &&
      z >= -UNION_VAULT_HALF &&
      z <= -18.5) ||
    // North Belvedere Transfer Corridor (z = -35.4 .. -24.5)
    (x >= -23.0 && x <= -19.0 && z >= -35.4 && z <= -UNION_VAULT_HALF) ||
    // North Cross-Bridge linking NW Apron & NE Terrace cleanly into East Balcony (z = -19.2 .. -16.688)
    (x >= -15.25 && x <= 18.5 && z >= -19.2 && z <= -16.688) ||
    // NW Apron to Upper 45° Diagonal Stair
    pointInConvexPolyXZ(x, z, NW_APRON_POLY) ||
    // West Balcony
    (x >= -UNION_VAULT_HALF && x <= -18.5 && z >= -18.5 && z <= -0.5) ||
    // East Balcony
    (x >= 18.5 && x <= UNION_VAULT_HALF && z >= -18.5 && z <= -0.5) ||
    // Green North Platform
    (x >= -UNION_VAULT_HALF && x <= UNION_VAULT_HALF && z >= -0.5 && z <= 4.95) ||
    // Green South Platform (minus W-S Stair pit & SW Gallery Stairwell enclosure)
    (x >= -UNION_VAULT_HALF &&
      x <= UNION_VAULT_HALF &&
      z >= 13.85 &&
      z <= UNION_VAULT_HALF &&
      !(x >= WS_PROM_MIN_X && x <= WS_PROM_MAX_X && z >= WS_STAIR_BOT_Z && z <= WS_STAIR_TOP_Z) &&
      !(
        x >= UNION_SW_STAIR.minX &&
        x <= UNION_SW_STAIR.maxX &&
        z >= UNION_SW_STAIR.minZ &&
        z <= UNION_SW_STAIR.maxZ
      )) ||
    // South (0, 1) Entry Corridor (z = 24.5 .. 35.4)
    (x >= 3.1 && x <= 7.7 && z >= UNION_VAULT_HALF && z <= 35.4);

  if (onGreenLevel) {
    consider(UNION_GREEN_Y);
  }

  // Green Viaduct Track Bed (-7.25 fallback if stepping onto viaduct rails)
  if (x >= -35.4 && x <= 35.4 && z > 4.95 && z < 13.85) {
    consider(-7.25);
  }

  // 3. Upper 45° Flight (-6.0 -> -10.8), Mid-Vault Hub / Skybridge / West Promenade (-10.8), Lower 45° Flight (-10.8 -> -16.0), W-S Stair (-10.8 -> -6.0)
  if (Math.abs(v) <= DIAG_STAIR_HALF_V + 0.08) {
    if (u >= DIAG_UPPER_START_U - 0.05 && u <= DIAG_UPPER_END_U + 0.05) {
      const t = THREE.MathUtils.clamp(
        (u - DIAG_UPPER_START_U) / (DIAG_UPPER_END_U - DIAG_UPPER_START_U),
        0,
        1
      );
      consider(THREE.MathUtils.lerp(UNION_GREEN_Y, UNION_MID_Y, t));
    } else if (u > DIAG_UPPER_END_U && u < DIAG_HUB_END_U) {
      consider(UNION_MID_Y);
    } else if (u >= DIAG_HUB_END_U - 0.05 && u <= DIAG_LOWER_END_U + 0.05) {
      const t = THREE.MathUtils.clamp(
        (u - DIAG_HUB_END_U) / (DIAG_LOWER_END_U - DIAG_HUB_END_U),
        0,
        1
      );
      consider(THREE.MathUtils.lerp(UNION_MID_Y, UNION_RED_Y, t));
    }
  }

  // Mid-Vault Skybridge (-10.8)
  if (pointInConvexPolyXZ(x, z, SKYBRIDGE_POLY)) {
    consider(UNION_MID_Y);
  }

  // West Under-Viaduct Promenade (-10.8)
  if (
    x >= WS_PROM_MIN_X - 0.05 &&
    x <= WS_PROM_MAX_X + 0.05 &&
    z >= WS_PROM_MIN_Z - 0.05 &&
    z <= WS_STAIR_BOT_Z + 0.05
  ) {
    consider(UNION_MID_Y);
  }

  // West-South Transfer Stair (-10.8 -> -6.0)
  if (
    x >= WS_PROM_MIN_X - 0.05 &&
    x <= WS_PROM_MAX_X + 0.05 &&
    z >= WS_STAIR_BOT_Z &&
    z <= WS_STAIR_TOP_Z
  ) {
    const t = THREE.MathUtils.clamp(
      (z - WS_STAIR_BOT_Z) / (WS_STAIR_TOP_Z - WS_STAIR_BOT_Z),
      0,
      1
    );
    consider(THREE.MathUtils.lerp(UNION_MID_Y, UNION_GREEN_Y, t));
  }

  // 4. Lower Level (-16.0): 45° Diagonal Red Island + Travertine Sub-Vault Chamber Courts
  const inBlueTransferPit =
    u > UNION_BLUE_PIT_U_MIN + 0.05 &&
    u < UNION_BLUE_PIT_U_MAX - 0.05 &&
    Math.abs(v) < UNION_BLUE_PIT_HALF_V - 0.05;
  if (!inBlueTransferPit && Math.abs(u) <= DIAG_HALF_SPAN_U + 0.5 && Math.abs(v) <= DIAG_PLAT_HALF_V + 0.08) {
    consider(UNION_RED_Y);
  }
  if (
    Math.abs(x) <= UNION_VAULT_HALF &&
    Math.abs(z) <= UNION_VAULT_HALF &&
    Math.abs(v) >= 8.95
  ) {
    consider(UNION_RED_Y);
  }

  // Red Track Ballast (-17.25 fallback)
  if (
    Math.abs(u) <= DIAG_HALF_SPAN_U + 0.5 &&
    Math.abs(v) > DIAG_PLAT_HALF_V &&
    Math.abs(v) <= 8.95
  ) {
    consider(-17.25);
  }

  // 5. Deep Curved Blue Line Vault (-24.0) and Red->Blue two-flight transfer staircase
  const blueVaultY = getUnionBlueVaultGroundHeightAt(x, z, currentFootY);
  if (blueVaultY !== null) {
    consider(blueVaultY);
  }

  return bestY;
}

export interface UnionSubwayVaultGenerator {
  buildUnionVaultSubway: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    undergroundRotGroup: THREE.Group,
    rng: () => number,
    key: string,
    colliders: CollisionBox[],
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    undergroundOccluders: StaticOccluderRecord[]
  ) => SubwayStationZone;
}

export function createUnionSubwayVaultGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  blueLineBuilder?: BlueLineBuilder
): UnionSubwayVaultGenerator {
  const {
    seed,
    mats,
    regGeo,
    redSigMat,
    greenSigMat,
    pedestalOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    fountainParticles,
  } = ctx;
  const { buildArtifactProp } = streetProps;
  const dummy = new THREE.Object3D();

  const applyTriplanarWorldUVs = (
    geo: THREE.BufferGeometry,
    scaleU = 12,
    scaleV = 12
  ): THREE.BufferGeometry => {
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    const uv = geo.attributes.uv;
    if (!uv || !norm) return geo;
    for (let i = 0; i < pos.count; i++) {
      const nx = Math.abs(norm.getX(i));
      const ny = Math.abs(norm.getY(i));
      if (ny > 0.55) {
        uv.setXY(i, pos.getX(i) / scaleU, pos.getZ(i) / scaleV);
      } else if (nx > 0.55) {
        uv.setXY(i, pos.getZ(i) / scaleU, pos.getY(i) / scaleV);
      } else {
        uv.setXY(i, pos.getX(i) / scaleU, pos.getY(i) / scaleV);
      }
    }
    uv.needsUpdate = true;
    return geo;
  };

  const makeExtrudedXZSlabGeo = (
    poly: Array<[number, number]>,
    thickness: number,
    uvScaleU = 14,
    uvScaleV = 14
  ): THREE.BufferGeometry => {
    const shape = new THREE.Shape();
    shape.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) {
      shape.lineTo(poly[i][0], poly[i][1]);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: false,
      curveSegments: 1,
    });
    geo.rotateX(Math.PI / 2);
    applyTriplanarWorldUVs(geo, uvScaleU, uvScaleV);
    return geo;
  };

  /**
   * Builds a solid curved parabolic Beaux-Arts barrel vault strip spanning [x0..x1] × [z0..z1]
   * with inward/downward facing soffit at unionVaultCeilingY(x) and flat top below -0.22.
   */
  const makeBarrelVaultStripGeo = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    segs: number,
    uvScale = 14
  ): THREE.BufferGeometry => {
    const positions: number[] = [];
    const uvs: number[] = [];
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
      topOrBot = true
    ) => {
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (topOrBot) {
        uvs.push(ax / uvScale, az / uvScale, bx / uvScale, bz / uvScale, cx / uvScale, cz / uvScale);
      } else {
        uvs.push((ax + az) / uvScale, ay / uvScale, (bx + bz) / uvScale, by / uvScale, (cx + cz) / uvScale, cy / uvScale);
      }
    };

    const yTopOf = (x: number) => Math.min(-0.11, unionVaultCeilingY(x) + VAULT_FLOOR_THICK);

    for (let i = 0; i < segs; i++) {
      const xa = THREE.MathUtils.lerp(x0, x1, i / segs);
      const xb = THREE.MathUtils.lerp(x0, x1, (i + 1) / segs);
      const ya = unionVaultCeilingY(xa);
      const yb = unionVaultCeilingY(xb);
      const ta = yTopOf(xa);
      const tb = yTopOf(xb);

      // Soffit (facing DOWN into the vaulted hall: normal.y < 0)
      pushTri(xa, ya, z0, xb, yb, z0, xb, yb, z1);
      pushTri(xa, ya, z0, xb, yb, z1, xa, ya, z1);

      // Top face (facing UP: normal.y > 0)
      pushTri(xa, ta, z0, xb, tb, z1, xb, tb, z0);
      pushTri(xa, ta, z0, xa, ta, z1, xb, tb, z1);

      // Front/Back rims (z = z0 faces -Z, z = z1 faces +Z)
      pushTri(xa, ya, z0, xa, ta, z0, xb, tb, z0, false);
      pushTri(xa, ya, z0, xb, tb, z0, xb, yb, z0, false);

      pushTri(xa, ya, z1, xb, tb, z1, xa, ta, z1, false);
      pushTri(xa, ya, z1, xb, yb, z1, xb, tb, z1, false);
    }

    // Left (x = x0 faces -X) & Right (x = x1 faces +X) end caps
    const y0 = unionVaultCeilingY(x0);
    const t0 = yTopOf(x0);
    if (t0 > y0 + 0.005) {
      pushTri(x0, y0, z0, x0, y0, z1, x0, t0, z1, false);
      pushTri(x0, y0, z0, x0, t0, z1, x0, t0, z0, false);
    }
    const y1 = unionVaultCeilingY(x1);
    const t1 = yTopOf(x1);
    if (t1 > y1 + 0.005) {
      pushTri(x1, y1, z0, x1, t1, z1, x1, y1, z1, false);
      pushTri(x1, y1, z0, x1, t1, z0, x1, t1, z1, false);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  };

  /**
   * Builds a solid parabolic-arched vertical panel spanning [x0..x1] x [z0..z1]
   * between per-x profile functions yBotFn(x) and yTopFn(x), with outward normals and triplanar UVs.
   */
  const makeParabolicWallSlabGeo = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    yBotFn: (x: number) => number,
    yTopFn: (x: number) => number,
    segs: number,
    uvScaleU: number,
    uvScaleV: number
  ): THREE.BufferGeometry => {
    const positions: number[] = [];
    const pushTri = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cx: number,
      cy: number,
      cz: number
    ) => {
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    };

    for (let i = 0; i < segs; i++) {
      const xa = THREE.MathUtils.lerp(x0, x1, i / segs);
      const xb = THREE.MathUtils.lerp(x0, x1, (i + 1) / segs);
      const ya = yBotFn(xa);
      const yb = yBotFn(xb);
      const ta = yTopFn(xa);
      const tb = yTopFn(xb);

      // Bottom (-Y) & Top (+Y)
      pushTri(xa, ya, z0, xb, yb, z0, xb, yb, z1);
      pushTri(xa, ya, z0, xb, yb, z1, xa, ya, z1);
      pushTri(xa, ta, z0, xb, tb, z1, xb, tb, z0);
      pushTri(xa, ta, z0, xa, ta, z1, xb, tb, z1);

      // North (-Z) & South (+Z) vertical faces
      pushTri(xa, ya, z0, xa, ta, z0, xb, tb, z0);
      pushTri(xa, ya, z0, xb, tb, z0, xb, yb, z0);
      pushTri(xa, ya, z1, xb, tb, z1, xa, ta, z1);
      pushTri(xa, ya, z1, xb, yb, z1, xb, tb, z1);
    }

    // West (-X) & East (+X) end caps
    const y0 = yBotFn(x0);
    const t0 = yTopFn(x0);
    if (t0 > y0 + 0.005) {
      pushTri(x0, y0, z0, x0, y0, z1, x0, t0, z1);
      pushTri(x0, y0, z0, x0, t0, z1, x0, t0, z0);
    }
    const y1 = yBotFn(x1);
    const t1 = yTopFn(x1);
    if (t1 > y1 + 0.005) {
      pushTri(x1, y1, z0, x1, t1, z1, x1, y1, z1);
      pushTri(x1, y1, z0, x1, t1, z0, x1, t1, z1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
    geo.computeVertexNormals();
    applyTriplanarWorldUVs(geo, uvScaleU, uvScaleV);
    return geo;
  };

  const makeVaultLunetteGeo = (
    x0: number,
    x1: number,
    zMin: number,
    zMax: number,
    yBot: number,
    yTopCap: number,
    segs: number
  ): THREE.BufferGeometry =>
    makeParabolicWallSlabGeo(
      x0,
      x1,
      zMin,
      zMax,
      () => yBot,
      (x) => Math.min(yTopCap, unionVaultCeilingY(x) + 0.16),
      segs,
      16,
      6
    );

  const makeCurvedCoamingPanelGeo = (
    x0: number,
    x1: number,
    zMin: number,
    zMax: number,
    yTop: number,
    segs: number
  ): THREE.BufferGeometry =>
    makeParabolicWallSlabGeo(
      x0,
      x1,
      zMin,
      zMax,
      (x) => unionVaultCeilingY(x) - 0.04,
      () => yTop,
      segs,
      10,
      4
    );

  /**
   * Builds a curved transverse Beaux-Arts stone rib & brass fascia hugging unionVaultCeilingY(x).
   */
  const makeArchRibGeo = (
    x0: number,
    x1: number,
    zc: number,
    widthZ: number,
    depthY: number,
    segs: number
  ): THREE.BufferGeometry => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const z0 = zc - widthZ * 0.5;
    const z1 = zc + widthZ * 0.5;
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
      horz = true
    ) => {
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (horz) {
        uvs.push(ax / 8, az / 8, bx / 8, bz / 8, cx / 8, cz / 8);
      } else {
        uvs.push((ax + az) / 8, ay / 8, (bx + bz) / 8, by / 8, (cx + cz) / 8, cy / 8);
      }
    };
    for (let i = 0; i < segs; i++) {
      const xa = THREE.MathUtils.lerp(x0, x1, i / segs);
      const xb = THREE.MathUtils.lerp(x0, x1, (i + 1) / segs);
      const ta = unionVaultCeilingY(xa) + 0.03;
      const tb = unionVaultCeilingY(xb) + 0.03;
      const ba = unionVaultCeilingY(xa) - depthY;
      const bb = unionVaultCeilingY(xb) - depthY;

      // Soffit (facing DOWN)
      pushTri(xa, ba, z0, xb, bb, z0, xb, bb, z1);
      pushTri(xa, ba, z0, xb, bb, z1, xa, ba, z1);
      // North side (-Z)
      pushTri(xa, ba, z0, xa, ta, z0, xb, tb, z0, false);
      pushTri(xa, ba, z0, xb, tb, z0, xb, bb, z0, false);
      // South side (+Z)
      pushTri(xa, ba, z1, xb, tb, z1, xa, ta, z1, false);
      pushTri(xa, ba, z1, xb, bb, z1, xb, tb, z1, false);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  };

  function buildUnionVaultSubway(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    undergroundRotGroup: THREE.Group,
    rng: () => number,
    key: string,
    colliders: CollisionBox[],
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    undergroundOccluders: StaticOccluderRecord[]
  ): SubwayStationZone {
    const rotSteps = 0;
    const protoGroup = new THREE.Group();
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
      lx: number,
      ly: number,
      lz: number,
      refU = 12,
      refV = refU,
      vOff = 0,
      receiveShadow = true
    ): THREE.Mesh => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, refU, refV, vOff));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, ly, lz);
      m.receiveShadow = receiveShadow;
      parent.add(m);
      return m;
    };

    const addRectSlab = (
      mat: THREE.Material,
      x0: number,
      x1: number,
      z0: number,
      z1: number,
      yTop: number,
      thick = VAULT_FLOOR_THICK,
      refU = 48.4,
      refV = 15.4
    ) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      addBox(
        protoGroup,
        mat,
        w,
        thick,
        d,
        (x0 + x1) * 0.5,
        yTop - thick * 0.5,
        (z0 + z1) * 0.5,
        refU,
        refV
      );
    };

    const addRailingSegment = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      yBase: number,
      parent: THREE.Object3D = protoGroup
    ) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) return;
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const ang = Math.atan2(x1 - x0, z1 - z0);
      const railGroup = new THREE.Group();
      railGroup.position.set(mx, yBase, mz);
      railGroup.rotation.y = ang;

      const curb = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.16, 0.10, len + 0.02), 0.16, 0.10, len + 0.02, 8)),
        mats.limestone
      );
      curb.position.set(0, 0.05, 0);
      const botRail = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.06, 0.055, len)),
        mats.rustedIron
      );
      botRail.position.set(0, 0.16, 0);
      const midRail = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.06, 0.055, len)),
        mats.rustedIron
      );
      midRail.position.set(0, 0.54, 0);
      const topSubRail = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.07, 0.05, len)),
        mats.rustedIron
      );
      topSubRail.position.set(0, 0.90, 0);
      const topCap = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.15, 0.08, len + 0.06)),
        mats.agedBrass
      );
      topCap.position.set(0, 0.98, 0);
      railGroup.add(curb, botRail, midRail, topSubRail, topCap);

      const balCount = Math.max(2, Math.floor(len / 0.48) + 1);
      const balGeo = regTmp(new THREE.BoxGeometry(0.045, 0.74, 0.045));
      for (let i = 0; i < balCount; i++) {
        const t = (i + 0.5) / balCount - 0.5;
        const bal = new THREE.Mesh(balGeo, mats.rustedIron);
        bal.position.set(0, 0.53, t * Math.max(0.05, len - 0.22));
        railGroup.add(bal);
      }

      const postCount = Math.max(2, Math.round(len / 3.2) + 1);
      const postGeo = regTmp(new THREE.BoxGeometry(0.14, 1.00, 0.14));
      const finGeo = regTmp(new THREE.BoxGeometry(0.17, 0.05, 0.17));
      for (let i = 0; i < postCount; i++) {
        const pz = -len * 0.5 + (len * i) / (postCount - 1);
        const post = new THREE.Mesh(postGeo, mats.agedBrass);
        post.position.set(0, 0.50, pz);
        const fin = new THREE.Mesh(finGeo, mats.agedBrass);
        fin.position.set(0, 1.025, pz);
        railGroup.add(post, fin);
      }
      parent.add(railGroup);
    };

    const addSlopedVaultRailing = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      opts?: { parent?: THREE.Object3D; stringerMat?: THREE.Material }
    ) => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dz = z1 - z0;
      const horizLen = Math.hypot(dx, dz);
      if (horizLen < 0.05) return;
      const slopeLen = Math.hypot(horizLen, dy);
      const parent = opts?.parent ?? protoGroup;
      const stringerMat = opts?.stringerMat ?? mats.rustedIron;

      const g = new THREE.Group();
      g.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
      g.rotation.y = Math.atan2(dx, dz);
      const pitch = -Math.atan2(dy, horizLen);

      const str = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.20, 0.36, slopeLen + 0.18), 0.20, 0.36, slopeLen + 0.18, 12)),
        stringerMat
      );
      str.position.set(0, -0.18, 0);
      str.rotation.x = pitch;
      g.add(str);

      const addBar = (w: number, h: number, yOff: number, mat: THREE.Material, extraLen = 0.10) => {
        const bar = new THREE.Mesh(regTmp(new THREE.BoxGeometry(w, h, slopeLen + extraLen)), mat);
        bar.position.set(0, yOff, 0);
        bar.rotation.x = pitch;
        g.add(bar);
      };
      addBar(0.06, 0.055, 0.16, mats.rustedIron);
      addBar(0.06, 0.055, 0.54, mats.rustedIron);
      addBar(0.07, 0.05, 0.90, mats.rustedIron);
      addBar(0.15, 0.08, 0.98, mats.agedBrass, 0.18);

      const balGeo = regTmp(new THREE.BoxGeometry(0.045, 0.82, 0.045));
      const balCount = Math.max(2, Math.floor(horizLen / 0.48));
      for (let i = 0; i < balCount; i++) {
        const t = (i + 0.5) / balCount - 0.5;
        const bal = new THREE.Mesh(balGeo, mats.rustedIron);
        bal.position.set(0, dy * t + 0.55, horizLen * t);
        g.add(bal);
      }

      const postGeo = regTmp(new THREE.BoxGeometry(0.14, 1.06, 0.14));
      const finGeo = regTmp(new THREE.BoxGeometry(0.17, 0.05, 0.17));
      const newelTs = horizLen > 6.0 ? [-0.5, 0, 0.5] : [-0.5, 0.5];
      for (const nt of newelTs) {
        const yAtT = dy * nt;
        const post = new THREE.Mesh(postGeo, mats.agedBrass);
        post.position.set(0, yAtT + 0.52, horizLen * nt);
        const fin = new THREE.Mesh(finGeo, mats.agedBrass);
        fin.position.set(0, yAtT + 1.07, horizLen * nt);
        g.add(post, fin);
      }

      parent.add(g);
    };

    // =========================================================================
    // 1. GRAND COFFERED BEAUX-ARTS BARREL VAULT CEILING (y = -0.22..-1.92)
    // Partitioned cleanly around NW, NE, and SW Gallery Stairwell apertures
    // =========================================================================
    const vaultBands: Array<{ x0: number; x1: number; z0: number; z1: number; segs: number }> = [
      // North cornice strip behind NW/NE stairs
      { x0: -24.5, x1: 24.5, z0: -24.5, z1: -23.4, segs: 24 },
      // North stairwell band (open [-15.2,-5.2] and [5.2,15.2])
      { x0: -24.5, x1: -15.2, z0: -23.4, z1: -19.2, segs: 6 },
      { x0: -5.2, x1: 5.2, z0: -23.4, z1: -19.2, segs: 6 },
      { x0: 15.2, x1: 24.5, z0: -23.4, z1: -19.2, segs: 6 },
      // Central Grand Nave Vault
      { x0: -24.5, x1: 24.5, z0: -19.2, z1: 19.2, segs: 24 },
      // South stairwell band (open [-15.2,-5.2])
      { x0: -24.5, x1: -15.2, z0: 19.2, z1: 23.4, segs: 6 },
      { x0: -5.2, x1: 24.5, z0: 19.2, z1: 23.4, segs: 16 },
      // South cornice strip behind SW stair
      { x0: -24.5, x1: 24.5, z0: 23.4, z1: 24.5, segs: 24 },
    ];
    for (const vb of vaultBands) {
      const m = new THREE.Mesh(
        regTmp(makeBarrelVaultStripGeo(vb.x0, vb.x1, vb.z0, vb.z1, vb.segs, 14)),
        mats.limestone
      );
      m.receiveShadow = true;
      protoGroup.add(m);
    }

    // Arched Beaux-Arts Limestone Lunettes & Framing Brass End Ribs sealing North & South ends of the barrel vault
    for (const [zMin, zMax, ribZ] of [
      [-24.77, -24.27, -24.20],
      [24.27, 24.77, 24.20],
    ] as const) {
      const lunette = new THREE.Mesh(
        regTmp(makeVaultLunetteGeo(-24.46, 24.46, zMin, zMax, -1.94, -0.13, 24)),
        mats.limestone
      );
      lunette.receiveShadow = true;
      const endRib = new THREE.Mesh(
        regTmp(makeArchRibGeo(-23.80, 23.80, ribZ, 0.20, 0.24, 24)),
        mats.agedBrass
      );
      protoGroup.add(lunette, endRib);
    }

    // Stairwell Ceiling Coamings: curved plaster & gilt surrounds sealing vault soffit cleanly up into Gallery slab (y = +0.02)
    for (const hole of [UNION_NW_STAIR, UNION_NE_STAIR, UNION_SW_STAIR]) {
      const yTop = 0.02;
      const holeZSpan = hole.maxZ - hole.minZ + 0.08;
      const midZ = (hole.minZ + hole.maxZ) * 0.5;

      const yWestBot = Math.min(unionVaultCeilingY(hole.minX), unionVaultCeilingY(hole.minX - 0.26)) - 0.03;
      const hWest = yTop - yWestBot;
      addBox(protoGroup, mats.hotelPlasterGilt, 0.24, hWest, holeZSpan, hole.minX - 0.14, (yTop + yWestBot) * 0.5, midZ, 10, 4);

      const yEastBot = Math.min(unionVaultCeilingY(hole.maxX), unionVaultCeilingY(hole.maxX + 0.26)) - 0.03;
      const hEast = yTop - yEastBot;
      addBox(protoGroup, mats.hotelPlasterGilt, 0.24, hEast, holeZSpan, hole.maxX + 0.14, (yTop + yEastBot) * 0.5, midZ, 10, 4);

      for (const [czMin, czMax] of [
        [hole.minZ - 0.26, hole.minZ - 0.04],
        [hole.maxZ + 0.04, hole.maxZ + 0.26],
      ] as const) {
        const coamMesh = new THREE.Mesh(
          regTmp(makeCurvedCoamingPanelGeo(hole.minX - 0.26, hole.maxX + 0.26, czMin, czMax, yTop, 8)),
          mats.hotelPlasterGilt
        );
        coamMesh.receiveShadow = true;
        protoGroup.add(coamMesh);
      }
    }

    // 7 Transverse Beaux-Arts Vault Ribs + Crown Brass Medallions + Vault Lanterns
    const ribZs = [-18.8, -12.8, -6.4, 0, 6.4, 12.8, 18.8];
    const crownLampGeo = regTmp(new THREE.CylinderGeometry(0.9, 0.65, 0.28, 12));
    const crownBulbGeo = regTmp(new THREE.SphereGeometry(0.42, 10, 8));
    for (const rz of ribZs) {
      protoGroup.add(
        new THREE.Mesh(regTmp(makeArchRibGeo(-24.45, 24.45, rz, 0.68, 0.34, 24)), mats.limestone),
        new THREE.Mesh(regTmp(makeArchRibGeo(-24.45, 24.45, rz, 0.20, 0.38, 24)), mats.agedBrass)
      );
      const collar = new THREE.Mesh(crownLampGeo, mats.agedBrass);
      collar.position.set(0, -0.58, rz);
      const globe = new THREE.Mesh(crownBulbGeo, mats.windowWarmLit);
      globe.position.set(0, -0.82, rz);
      protoGroup.add(collar, globe);
    }

    // Haunch Uplight Cove Beams along x = ±24.1 (split -5.82 cornice around E-W Viaduct Portals [4.075, 14.725])
    for (const sideX of [-24.1, 24.1]) {
      addBox(protoGroup, mats.agedBrass, 0.55, 0.28, 48.6, sideX, -1.96, 0, 12, 4);
      addBox(protoGroup, mats.limestone, 0.65, 0.38, 28.475, sideX, -5.82, -10.1625, 14, 4);
      addBox(protoGroup, mats.limestone, 0.65, 0.38, 9.675, sideX, -5.82, 19.5625, 14, 4);
    }

    // =========================================================================
    // 2. CHAMBER PERIMETER WALLS (Cleanly cut at 45° SE/NW, E-W, N-S, & South portals)
    // =========================================================================
    // North Wall (z = -24.5, upper open at Belvedere x in [-22.8, -19.2], lower stops at NW corner x = -11.52)
    addBox(protoGroup, mats.limestone, 1.7, 4.15, 0.55, -23.65, -3.925, -24.52, 16, 6);
    addBox(protoGroup, mats.limestone, 3.6, 0.15, 0.55, -21.0, -1.925, -24.52, 16, 4); // above Belvedere portal (-2.00..-1.85)
    addBox(protoGroup, mats.limestone, 43.7, 4.15, 0.55, 2.65, -3.925, -24.52, 16, 6);
    addBox(protoGroup, mats.limestone, 36.02, 11.16, 0.55, 6.49, -11.82, -24.52, 16, 8); // x = -11.52 .. +24.50 (top at -6.24)
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, -23.65, -24.52, 0.9, 0.34, -1.8, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, 2.65, -24.52, 21.9, 0.34, -1.8, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, 6.49, -24.52, 18.05, 0.34, -5.8, -17.4)
    );

    // South Wall (z = +24.5, upper open at South (0,1) Entry x in [3.15, 7.65], lower stops at SE corner x = +11.52)
    addBox(protoGroup, mats.limestone, 27.65, 4.15, 0.55, -10.675, -3.925, 24.52, 16, 6);
    addBox(protoGroup, mats.limestone, 4.5, 0.15, 0.55, 5.4, -1.925, 24.52, 16, 4); // above South entry portal (-2.00..-1.85)
    addBox(protoGroup, mats.limestone, 16.85, 4.15, 0.55, 16.075, -3.925, 24.52, 16, 6);
    addBox(protoGroup, mats.limestone, 36.02, 11.16, 0.55, -6.49, -11.82, 24.52, 16, 8); // x = -24.50 .. +11.52 (top at -6.24)
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, -10.675, 24.52, 13.85, 0.34, -1.8, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, 16.075, 24.52, 8.45, 0.34, -1.8, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, -6.49, 24.52, 18.05, 0.34, -5.8, -17.4)
    );

    // West Wall (x = -24.5, upper open at Viaduct portal z in [4.075, 14.725], lower stops at NW corner z = -11.52 and drops to -7.65 beneath viaduct)
    addBox(protoGroup, mats.limestone, 0.55, 4.15, 28.575, -24.52, -3.925, -10.2125, 16, 6);
    addBox(protoGroup, mats.limestone, 0.55, 4.15, 9.775, -24.52, -3.925, 19.6125, 16, 6);
    addBox(protoGroup, mats.limestone, 0.55, 11.16, 15.595, -24.52, -11.82, -3.7225, 16, 8); // z = -11.52 .. 4.075
    addBox(protoGroup, mats.limestone, 0.55, 9.75, 10.65, -24.52, -12.525, 9.4, 16, 8); // z = 4.075 .. 14.725 (stops at -7.65!)
    addBox(protoGroup, mats.limestone, 0.55, 11.16, 9.775, -24.52, -11.82, 19.6125, 16, 8); // z = 14.725 .. 24.50
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, -24.52, -9.775, 0.34, 14.74, -1.8, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, -24.52, 19.175, 0.34, 5.34, -1.8, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, -24.52, 6.49, 0.34, 18.05, -7.8, -17.4),
      localBoxToWorldAABB(cx, cz, rotSteps, -24.52, -3.7225, 0.34, 7.8, -5.8, -7.8),
      localBoxToWorldAABB(cx, cz, rotSteps, -24.52, 19.6125, 0.34, 4.9, -5.8, -7.8)
    );
    // Extra panel closing below Green viaduct portal bottom (-7.65) to -6.24 along West/East walls outside Viaduct [4.075..4.95 & 13.85..14.725]
    for (const px of [-24.52, 24.52]) {
      addBox(protoGroup, mats.limestone, 0.55, 1.61, 0.875, px, -7.045, 4.5125, 10, 4);
      addBox(protoGroup, mats.limestone, 0.55, 1.61, 0.875, px, -7.045, 14.2875, 10, 4);
    }

    // East Wall (x = +24.5, upper open at Viaduct portal z in [4.075, 14.725], lower stops at SE corner z = +11.52 and drops to -7.65 beneath viaduct)
    addBox(protoGroup, mats.limestone, 0.55, 4.15, 28.575, 24.52, -3.925, -10.2125, 16, 6);
    addBox(protoGroup, mats.limestone, 0.55, 4.15, 9.775, 24.52, -3.925, 19.6125, 16, 6);
    addBox(protoGroup, mats.limestone, 0.55, 11.16, 28.575, 24.52, -11.82, -10.2125, 16, 8); // z = -24.50 .. 4.075
    addBox(protoGroup, mats.limestone, 0.55, 9.75, 7.445, 24.52, -12.525, 7.7975, 16, 8); // z = 4.075 .. 11.52 (stops at -7.65!)
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, 24.52, -9.775, 0.34, 14.74, -1.8, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, 24.52, 19.175, 0.34, 5.34, -1.8, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, 24.52, -6.49, 0.34, 18.05, -7.8, -17.4),
      localBoxToWorldAABB(cx, cz, rotSteps, 24.52, -10.2125, 0.34, 14.3, -5.8, -7.8)
    );

    // Interior Beaux-Arts Wall Pilasters along Chamber Walls (West pilasters north of NW corner -11.5 stop at -5.82 above NW Red Tunnel)
    for (const pz of [-21, -15, -9, -3, 18, 22]) {
      if (pz < -11.5) {
        addBox(protoGroup, mats.romanTravertine, 0.5, 3.86, 0.72, -24.18, -3.89, pz, 8, 8);
      } else {
        addBox(protoGroup, mats.romanTravertine, 0.5, 15.2, 0.72, -24.18, -9.6, pz, 8, 8);
      }
      addBox(protoGroup, mats.agedBrass, 0.58, 0.34, 0.82, -24.16, -2.05, pz, 4, 2);
      if (pz <= 10) {
        addBox(protoGroup, mats.romanTravertine, 0.5, 15.2, 0.72, 24.18, -9.6, pz, 8, 8);
        addBox(protoGroup, mats.agedBrass, 0.58, 0.34, 0.82, 24.16, -2.05, pz, 4, 2);
      }
    }

    // =========================================================================
    // 3. PORTAL APPROACH TUNNELS OUTSIDE [-24.5, +24.5] + DIAGONAL HEADWALLS
    // =========================================================================
    // 3a. E-W Green Viaduct Approach Tunnel Stubs (x = ±24.5 .. ±35.0 matching adjacent blocks)
    for (const side of [-1, 1]) {
      const tx = side * 29.75; // spans ±24.50 .. ±35.00 (10.50m)
      addBox(protoGroup, mats.sootConcrete, 10.52, 0.45, 11.35, tx, -0.875, 9.4, 12, 12);
      addBox(protoGroup, mats.sootConcrete, 10.52, 6.45, 0.45, tx, -4.325, 3.85, 12, 6);
      addBox(protoGroup, mats.sootConcrete, 10.52, 6.45, 0.45, tx, -4.325, 14.95, 12, 6);
      addBox(protoGroup, mats.gravelBallast, 10.52, 0.3, 10.65, tx, -7.4, 9.4, 12, 10);

      // Decorative limestone & brass viaduct portal surround sealing E-W tunnel ceiling (-1.10) & walls (4.075 / 14.725)
      addBox(protoGroup, mats.romanTravertine, 0.44, 0.86, 10.76, side * 24.30, -1.49, 9.4, 8, 4);
      addBox(protoGroup, mats.agedBrass, 0.58, 0.14, 10.7, side * 24.20, -1.88, 9.4, 4, 2);

      // Portal signals & wall sconces
      const sigMat = side < 0 ? redSigMat : greenSigMat;
      const sig = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.2, 8, 8)), sigMat);
      sig.position.set(side * 31.5, -3.4, 9.4);
      protoGroup.add(sig);

      for (const wz of [4.16, 14.64]) {
        const shade = new THREE.Mesh(regTmp(new THREE.BoxGeometry(0.32, 0.16, 0.22)), mats.agedBrass);
        shade.position.set(side * 30.0, -2.72, wz);
        const bulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.14, 8, 8)), mats.windowWarmLit);
        bulb.position.set(side * 30.0, -2.86, wz);
        protoGroup.add(shade, bulb);
      }

      for (const mx of [27.5, 32.5]) {
        addBox(protoGroup, mats.rustedIron, 0.32, 6.15, 0.32, side * mx, -4.175, 9.4);
      }
    }

    // 3b. North Belvedere N-S Transfer Corridor Extension (z = -35.0 .. -24.5, x in [-23.0, -19.0])
    addBox(protoGroup, mats.subwayFloor, 4.0, 0.24, 10.5, -21.0, -6.12, -29.75, 48.4, 15.4);
    addBox(protoGroup, mats.subwayTileWall, 0.35, 4.0, 10.55, -22.975, -4.0, -29.725, 16, 5.2, 1 - 4.0 / 5.2);
    addBox(protoGroup, mats.subwayTileWall, 0.35, 4.0, 10.55, -19.025, -4.0, -29.725, 16, 5.2, 1 - 4.0 / 5.2);
    addBox(protoGroup, mats.sootConcrete, 4.4, 0.45, 10.55, -21.0, -1.775, -29.725, 12, 12);
    addBox(protoGroup, mats.romanTravertine, 4.5, 0.42, 0.48, -21.0, -2.05, -24.28, 8, 4);
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, -22.975, -29.725, 0.24, 5.3, -1.8, -6.4),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.025, -29.725, 0.24, 5.3, -1.8, -6.4)
    );
    const nPortalBulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.18, 8, 8)), mats.windowWarmLit);
    nPortalBulb.position.set(-21.0, -2.14, -29.0);
    protoGroup.add(nPortalBulb);
    const belvSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.4, 0.66)),
      mats.createSubwaySignMaterial('BELVEDERE CONCOURSE · N')
    );
    belvSign.position.set(-21.0, -2.55, -24.02);
    protoGroup.add(belvSign);

    // 3c. South (0, 1) Entry Corridor Extension (z = +24.5 .. +35.0, x in [3.15, 7.65])
    addBox(protoGroup, mats.subwayFloor, 4.5, 0.24, 10.5, 5.4, -6.12, 29.75, 48.4, 15.4);
    addBox(protoGroup, mats.subwayTileWall, 0.35, 4.0, 10.55, 3.025, -4.0, 29.725, 16, 5.2, 1 - 4.0 / 5.2);
    addBox(protoGroup, mats.subwayTileWall, 0.35, 4.0, 10.55, 7.775, -4.0, 29.725, 16, 5.2, 1 - 4.0 / 5.2);
    addBox(protoGroup, mats.sootConcrete, 5.1, 0.45, 10.55, 5.4, -1.775, 29.725, 12, 12);
    addBox(protoGroup, mats.romanTravertine, 5.2, 0.42, 0.48, 5.4, -2.05, 24.28, 8, 4);
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, 3.025, 29.725, 0.24, 5.3, -1.8, -6.4),
      localBoxToWorldAABB(cx, cz, rotSteps, 7.775, 29.725, 0.24, 5.3, -1.8, -6.4)
    );
    const sPortalBulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.18, 8, 8)), mats.windowWarmLit);
    sPortalBulb.position.set(5.4, -2.14, 29.8);
    protoGroup.add(sPortalBulb);
    const sExitSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.6, 0.66)),
      mats.createSubwaySignMaterial('STREET EXIT · SOUTH PLAZA')
    );
    sExitSign.position.set(5.4, -2.55, 24.02);
    sExitSign.rotation.y = Math.PI;
    protoGroup.add(sExitSign);

    // =========================================================================
    // 4. ELEVATED GREEN LINE VIADUCT (z in [4.95, 13.85]) & SUPPORT PIERS
    // =========================================================================
    // Track Ballast, Cross Ties, Brass Rails across full [-24.5, +24.5] + outer tunnels [-35, +35]
    addBox(protoGroup, mats.gravelBallast, 49.0, 0.40, 8.85, 0, -7.45, 9.4, 48, 10);
    // Steel Plate Girders along N (z=5.08), Center (z=9.40), S (z=13.72): y = -7.85 .. -7.25 (clear 5.0m over Red roofs -12.86 & 2.95m over West Promenade -10.80!)
    for (const gz of [5.08, 9.40, 13.72]) {
      addBox(protoGroup, mats.rustedIron, 49.0, 0.62, 0.36, 0, -7.54, gz, 12, 4);
      addBox(protoGroup, mats.agedBrass, 49.0, 0.10, 0.42, 0, -7.24, gz, 8, 2);
      if (gz !== 9.40) {
        addBox(protoGroup, mats.agedBrass, 49.0, 0.10, 0.40, 0, -7.82, gz, 8, 2);
      }
    }
    // Transverse Viaduct Cross-Beams every 4.9m
    for (let gx = -24.5; gx <= 24.5; gx += 4.9) {
      addBox(protoGroup, mats.rustedIron, 0.34, 0.56, 8.85, gx, -7.57, 9.4, 8, 4);
    }

    // Centerline Iron Spine & Brass Overhead Stanchions along z = 9.40
    addBox(protoGroup, mats.rustedIron, 49.0, 0.22, 0.28, 0, -7.02, 9.4, 12, 4);
    for (let sx = -19.6; sx <= 19.6; sx += 9.8) {
      addBox(protoGroup, mats.rustedIron, 0.30, 3.6, 0.30, sx, -5.2, 9.4);
      addBox(protoGroup, mats.agedBrass, 0.42, 0.14, 2.2, sx, -3.42, 9.4);
      for (const lz of [8.45, 10.35]) {
        const vBulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.18, 8, 8)), mats.windowWarmLit);
        vBulb.position.set(sx, -3.62, lz);
        protoGroup.add(vBulb);
      }
    }

    // Rails & Ties across full [-35.0, +35.0]
    const gRailGeo = regTmp(new THREE.BoxGeometry(70.0, 0.14, 0.12));
    const gRailInst = new THREE.InstancedMesh(gRailGeo, mats.agedBrass, 4);
    const gRailZs = [6.0, 7.4, 11.4, 12.8];
    for (let i = 0; i < gRailZs.length; i++) {
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(0, -7.12, gRailZs[i]);
      dummy.updateMatrix();
      gRailInst.setMatrixAt(i, dummy.matrix);
    }
    protoGroup.add(gRailInst);

    const gTieGeo = regTmp(new THREE.BoxGeometry(0.32, 0.12, 2.35));
    const gTieInst = new THREE.InstancedMesh(gTieGeo, mats.mahoganyWood, 100);
    let gTieIdx = 0;
    for (let i = 0; i < 50; i++) {
      const tx = -34.3 + i * 1.4;
      dummy.position.set(tx, -7.2, 6.7);
      dummy.updateMatrix();
      gTieInst.setMatrixAt(gTieIdx++, dummy.matrix);
      dummy.position.set(tx, -7.2, 12.1);
      dummy.updateMatrix();
      gTieInst.setMatrixAt(gTieIdx++, dummy.matrix);
    }
    protoGroup.add(gTieInst);

    // 10 Viaduct Support Piers + East Wall Corbel Bracket (strictly clear of Red tracks, Lower 45° Stair, Blue Line Transfer Stair, & West Promenade)
    const viaductPiers: Array<[number, number]> = [
      [-18.0, 5.15],
      [-18.0, 9.40],
      [-18.0, 13.65],
      [-8.5, 5.15],
      [-9.4, 9.40],
      [-8.5, 13.65],
      [9.40, 9.40],
      [13.65, 13.65],
      [18.5, 5.15],
      [22.5, 9.40],
    ];

    const addStructuralPier = (px: number, pz: number, yTop: number, yBot = -16.0) => {
      const h = yTop - yBot;
      addBox(protoGroup, mats.rustedIron, 0.44, h, 0.44, px, yBot + h * 0.5, pz, 8, 8);
      addBox(protoGroup, mats.romanTravertine, 0.84, 0.72, 0.84, px, yBot + 0.36, pz, 6, 4);
      addBox(protoGroup, mats.agedBrass, 0.68, 0.24, 0.68, px, yTop - 0.12, pz, 4, 2);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, px, pz, 0.32, 0.32, yTop - 0.1, yBot));
      pushStaticBoxCaster(
        undergroundCasters,
        cx,
        cz,
        rotSteps,
        px,
        yBot + h * 0.5,
        pz,
        0.48,
        h,
        0.48
      );
    };

    const undergroundCasters: StaticShadowCaster[] = [];
    for (const [px, pz] of viaductPiers) {
      addStructuralPier(px, pz, -7.85, -16.0);
    }
    // East Viaduct wall corbel bracket at (24.05, -8.35, 13.65) staying well above Red Line tunnel roof (-10.875)
    addBox(protoGroup, mats.rustedIron, 0.9, 1.0, 0.65, 24.05, -8.35, 13.65, 6, 4);

    // North Platform Support Piers (under y = -6.24, all clear of Red Tracks, Skybridge & West Promenade)
    const northPlatPiers: Array<[number, number]> = [
      [-22.0, -0.3],
      [-19.5, -0.3],
      [16.5, -0.3],
      [-14.0, 2.0],
      [1.8, 2.0],
      [18.0, 3.8],
    ];
    for (const [px, pz] of northPlatPiers) {
      addStructuralPier(px, pz, -6.24, -16.0);
    }

    // =========================================================================
    // 5. GREEN LEVEL (-6.0): TERRACES, CROSS-BRIDGE, BALCONIES & PLATFORMS
    // =========================================================================
    // NW Terrace, NE Terrace, West Balcony, East Balcony, Green North Platform (main slab stops at z=4.69 before yellow curb)
    addRectSlab(mats.subwayFloor, -24.5, -15.2, -24.5, -18.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, 15.2, 24.5, -24.5, -18.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -24.5, -18.5, -18.5, -0.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, 18.5, 24.5, -18.5, -0.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -24.5, 24.5, -0.5, 4.69, UNION_GREEN_Y);

    // North Cross-Bridge partitioned cleanly around NE Terrace (x >= 15.2, z <= -18.5) & NW Diagonal Apron (zero coplanar overlap)
    addRectSlab(mats.subwayFloor, -15.2, 15.2, -19.2, -18.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -13.718, 18.5, -18.5, -16.688, UNION_GREEN_Y);
    const crossBridgeTriPoly: Array<[number, number]> = [
      [-15.2, -18.5],
      [-13.718, -18.5],
      [-13.718, -16.688],
    ];
    const crossBridgeTriMesh = new THREE.Mesh(
      regTmp(makeExtrudedXZSlabGeo(crossBridgeTriPoly, VAULT_FLOOR_THICK, 48.4, 15.4)),
      mats.subwayFloor
    );
    crossBridgeTriMesh.position.y = UNION_GREEN_Y;
    crossBridgeTriMesh.receiveShadow = true;
    protoGroup.add(crossBridgeTriMesh);

    // NW Diagonal Apron Polygon bridging NW Terrace / Cross-Bridge / West Balcony cleanly into Upper 45° Stair threshold
    const apronMesh = new THREE.Mesh(
      regTmp(makeExtrudedXZSlabGeo(NW_APRON_POLY, VAULT_FLOOR_THICK, 48.4, 15.4)),
      mats.subwayFloor
    );
    apronMesh.position.y = UNION_GREEN_Y;
    apronMesh.receiveShadow = true;
    protoGroup.add(apronMesh);

    // East & West Balcony Masonry Wall Corbels + Sub-Vault Support Piers
    for (const [px, pz] of [
      [-18.8, -3.0],
      [18.8, -15.5],
      [18.8, -10.5],
      [18.8, -5.5],
    ] as Array<[number, number]>) {
      addStructuralPier(px, pz, -6.24, -16.0);
    }
    for (const bxSide of [-1, 1]) {
      for (const bzCorbel of [-14.5, -10.5, -6.5, -2.5]) {
        const corbel = new THREE.Mesh(
          regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(5.6, 0.52, 0.62), 5.6, 0.52, 0.62, 8)),
          mats.limestone
        );
        corbel.position.set(bxSide * 21.5, -6.5, bzCorbel);
        protoGroup.add(corbel);
      }
    }

    // Green South Platform (starts at z=14.11 behind yellow curb; partitioned cleanly around W-S Stairwell Pit & SW Gallery Stair)
    addRectSlab(mats.subwayFloor, -24.5, 24.5, 14.11, 15.40, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -24.5, -23.4, 15.40, 24.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -19.4, -15.2, 15.40, 24.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -23.4, -19.4, 22.40, 24.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -15.2, -5.2, 15.40, 19.2, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -15.2, -5.2, 23.4, 24.5, UNION_GREEN_Y);
    addRectSlab(mats.subwayFloor, -5.2, 24.5, 15.40, 24.5, UNION_GREEN_Y);

    // Yellow Safety Curb Slabs (z = 4.69..4.95 & 13.85..14.11) + External Brass Bullnose Coping (non-overlapping!)
    addBox(protoGroup, mats.subwaySafetyYellow, 48.48, VAULT_FLOOR_THICK, 0.26, 0, UNION_GREEN_Y - VAULT_FLOOR_THICK * 0.5, 4.82, 8, 2);
    addBox(protoGroup, mats.subwaySafetyYellow, 48.48, VAULT_FLOOR_THICK, 0.26, 0, UNION_GREEN_Y - VAULT_FLOOR_THICK * 0.5, 13.98, 8, 2);
    addBox(protoGroup, mats.agedBrass, 48.46, 0.08, 0.12, 0, UNION_GREEN_Y - 0.04, 5.01, 8, 2);
    addBox(protoGroup, mats.agedBrass, 48.46, 0.08, 0.12, 0, UNION_GREEN_Y - 0.04, 13.79, 8, 2);

    // Overlook Brass & Iron Balustrades along every Green-Level Vault Void Edge + Rail Colliders
    const greenRailings: Array<[number, number, number, number]> = [
      // West Balcony east edge & North Platform north edge
      [-18.5, -13.718, -18.5, -0.5],
      [-18.5, -0.5, 18.5, -0.5],
      // East Balcony west edge (meets North Cross-Bridge at z = -16.688)
      [18.5, -0.5, 18.5, -16.688],
      // North Cross-Bridge south edge (stopping flush at Upper 45° Stair threshold corner (-13.718, -16.688))
      [18.5, -16.688, -13.718, -16.688],
      // North Cross-Bridge north void edge between NW & NE Gallery Stairs (x in [-5.2, +5.2], z = -19.2)
      [-5.2, -19.2, 5.2, -19.2],
      // NW Diagonal Apron SW guardrail flanking the open Upper 45° Stair throat
      [-16.688, -13.718, -18.5, -13.718],
      // W-S Transfer Stair Pit Railings on South Platform (open ONLY at z = 22.40 Landing!)
      [-23.4, 22.40, -23.4, 15.40],
      [-23.4, 15.40, -19.4, 15.40],
      [-19.4, 15.40, -19.4, 22.40],
    ];
    for (const [rx0, rz0, rx1, rz1] of greenRailings) {
      addRailingSegment(rx0, rz0, rx1, rz1, UNION_GREEN_Y);
      const rCx = (rx0 + rx1) * 0.5;
      const rCz = (rz0 + rz1) * 0.5;
      const len = Math.hypot(rx1 - rx0, rz1 - rz0);
      const yaw = Math.atan2(rx1 - rx0, rz1 - rz0);
      if (Math.abs(rx1 - rx0) < 0.05 || Math.abs(rz1 - rz0) < 0.05) {
        const hw = Math.abs(rx1 - rx0) * 0.5 + 0.14;
        const hd = Math.abs(rz1 - rz0) * 0.5 + 0.14;
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, rCx, rCz, hw, hd, -4.6, -6.2));
      } else {
        colliders.push(
          localRotatedBoxToWorldOBB(cx + rCx, cz + rCz, yaw, 0, 0, 0.14, len * 0.5, -4.6, -6.2)
        );
      }
    }

    // Green Platform Mahogany Benches & Ornate Beaux-Arts Lamp Posts
    const gBenchSeat = regTmp(new THREE.BoxGeometry(3.4, 0.14, 1.0));
    const gBenchBack = regTmp(new THREE.BoxGeometry(3.4, 0.52, 0.12));
    const gBenchLeg = regTmp(new THREE.BoxGeometry(0.16, 0.46, 0.85));
    const gBenches: Array<[number, number]> = [
      [-14.0, 1.6],
      [0.0, 1.6],
      [14.0, 1.6],
      [-2.0, 19.0],
      [10.0, 19.0],
      [18.5, 19.0],
    ];
    for (const [bxp, bzp] of gBenches) {
      const seat = new THREE.Mesh(gBenchSeat, mats.mahoganyWood);
      seat.position.set(bxp, -5.55, bzp);
      const back = new THREE.Mesh(gBenchBack, mats.mahoganyWood);
      back.position.set(bxp, -5.24, bzp);
      const legL = new THREE.Mesh(gBenchLeg, mats.rustedIron);
      legL.position.set(bxp - 1.35, -5.75, bzp);
      const legR = new THREE.Mesh(gBenchLeg, mats.rustedIron);
      legR.position.set(bxp + 1.35, -5.75, bzp);
      protoGroup.add(seat, back, legL, legR);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, bxp, bzp, 1.72, 0.52, -4.9, -6.1));
    }

    // Green Line Directional Signs & Red/Yellow Connection Directory Plaques
    const unionConn = getGreenLineConnectionInfo(0, 0);
    const dirSignGeo = regTmp(new THREE.BoxGeometry(4.8, 0.72, 0.14));
    const gNorthSign = new THREE.Mesh(
      dirSignGeo,
      mats.createSubwaySignMaterial(`UNION · ${unionConn.northDirLabel}`)
    );
    gNorthSign.position.set(0, -3.15, 4.45);
    const gSouthSign = new THREE.Mesh(
      dirSignGeo,
      mats.createSubwaySignMaterial(`UNION · ${unionConn.southDirLabel}`)
    );
    gSouthSign.position.set(0, -3.15, 14.35);
    protoGroup.add(gNorthSign, gSouthSign);
    for (const sz of [4.45, 14.35]) {
      for (const rx of [-1.95, 1.95]) {
        const rodTop = unionVaultCeilingY(rx) + 0.04;
        const rodBot = -2.80;
        const rodLen = Math.max(0.2, rodTop - rodBot);
        const rod = new THREE.Mesh(
          regTmp(new THREE.CylinderGeometry(0.035, 0.035, rodLen, 6)),
          mats.agedBrass
        );
        rod.position.set(rx, (rodTop + rodBot) * 0.5, sz);
        protoGroup.add(rod);
      }
    }

    const unionConnMat = mats.createGreenTransferSignMaterial(
      unionConn.redText,
      unionConn.yellowText,
      'UNION STATION · LINE CONNECTIONS'
    );
    const unionConnGeo = regTmp(new THREE.BoxGeometry(4.8, 1.24, 0.16));
    for (const sz of [3.35, 15.45]) {
      for (const cxSign of [-10.5, 10.5]) {
        const signMesh = new THREE.Mesh(unionConnGeo, unionConnMat);
        signMesh.position.set(cxSign, -2.55, sz);
        protoGroup.add(signMesh);
        for (const rxOff of [-1.9, 1.9]) {
          const rx = cxSign + rxOff;
          const rodTop = unionVaultCeilingY(rx) + 0.04;
          const rodBot = -1.94;
          const rodLen = Math.max(0.2, rodTop - rodBot);
          const rod = new THREE.Mesh(
            regTmp(new THREE.CylinderGeometry(0.035, 0.035, rodLen, 6)),
            mats.agedBrass
          );
          rod.position.set(rx, (rodTop + rodBot) * 0.5, sz);
          protoGroup.add(rod);
        }
      }
    }

    // =========================================================================
    // 6. THREE GRAND GALLERY STAIRS (NW, NE, SW: 0.18 <-> -6.0)
    // =========================================================================
    const galleryStairSpecs = [
      { ...UNION_NW_STAIR, xTop: -5.2, xBot: -15.2, sealNorth: true, sealSouth: true, sealEast: true, sealWest: false },
      { ...UNION_NE_STAIR, xTop: 5.2, xBot: 15.2, sealNorth: true, sealSouth: true, sealEast: false, sealWest: true },
      { ...UNION_SW_STAIR, xTop: -5.2, xBot: -15.2, sealNorth: true, sealSouth: true, sealEast: true, sealWest: false },
    ];
    const gStepCount = 22;
    const gStepRun = 10.0 / gStepCount;
    const gStepGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(gStepRun + 0.02, 0.34, 4.06), gStepRun + 0.02, 0.34, 4.06, 12));
    const gTreadGeo = regTmp(new THREE.BoxGeometry(0.10, 0.045, 4.0));
    for (const st of galleryStairSpecs) {
      const dirX = st.xBot > st.xTop ? 1 : -1;
      const czSt = (st.minZ + st.maxZ) * 0.5;
      const stepInst = new THREE.InstancedMesh(gStepGeo, mats.romanTravertine, gStepCount);
      const treadInst = new THREE.InstancedMesh(gTreadGeo, mats.agedBrass, gStepCount);
      for (let i = 0; i < gStepCount; i++) {
        const t = (i + 0.5) / gStepCount;
        const sx = THREE.MathUtils.lerp(st.xTop, st.xBot, t);
        const sy = THREE.MathUtils.lerp(UNION_GALLERY_Y, UNION_GREEN_Y, t) - 0.17;
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(sx, sy, czSt);
        dummy.updateMatrix();
        stepInst.setMatrixAt(i, dummy.matrix);
        dummy.position.set(sx + dirX * (gStepRun * 0.34), sy + 0.18, czSt);
        dummy.updateMatrix();
        treadInst.setMatrixAt(i, dummy.matrix);
      }
      stepInst.receiveShadow = true;
      protoGroup.add(stepInst, treadInst);

      // Sloped structural stair soffit plate closing treads underneath from Vault Red level perspective
      const gSlopeLen = Math.hypot(10.0, UNION_GALLERY_Y - UNION_GREEN_Y);
      const gSlopeAng = Math.atan2(UNION_GALLERY_Y - UNION_GREEN_Y, 10.0) * dirX;
      const soffit = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(gSlopeLen + 0.2, 0.32, 4.18), gSlopeLen, 0.32, 4.18, 12)),
        mats.limestone
      );
      soffit.position.set((st.xTop + st.xBot) * 0.5, (UNION_GALLERY_Y + UNION_GREEN_Y) * 0.5 - 0.38, czSt);
      soffit.rotation.z = -gSlopeAng;
      protoGroup.add(soffit);

      // Open sloped balustrades climbing both sides of the Grand Gallery Stairs + Green-level pit railings & slim columns (replaces 6m bunker walls)
      const stairMidX = (st.minX + st.maxX) * 0.5;
      addSlopedVaultRailing(st.xTop, UNION_GALLERY_Y, st.minZ + 0.08, st.xBot, UNION_GREEN_Y, st.minZ + 0.08, {
        stringerMat: mats.limestone,
      });
      addSlopedVaultRailing(st.xTop, UNION_GALLERY_Y, st.maxZ - 0.08, st.xBot, UNION_GREEN_Y, st.maxZ - 0.08, {
        stringerMat: mats.limestone,
      });

      const highEndX = st.sealEast ? st.maxX + 0.14 : st.minX - 0.14;
      const colH = -0.35 - UNION_GREEN_Y;
      if (st.maxZ < 0) {
        // NW & NE Stairs border North Cross-Bridge on their South edge (st.maxZ); keep st.minZ clean above lower Red vault
        addRailingSegment(st.minX - 0.12, st.maxZ - 0.06, st.maxX + 0.12, st.maxZ - 0.06, UNION_GREEN_Y);
        addBox(protoGroup, mats.rustedIron, 0.22, colH, 0.22, highEndX, UNION_GREEN_Y + colH * 0.5, st.maxZ - 0.08);
        addBox(protoGroup, mats.agedBrass, 0.32, 0.18, 0.32, highEndX, UNION_GREEN_Y + 0.09, st.maxZ - 0.08);
      } else {
        // SW Stair sits cleanly on the Green South Platform: guard all 3 closed edges at -6.0 and support high end with slim iron posts
        addRailingSegment(st.minX - 0.12, st.minZ + 0.06, st.maxX + 0.12, st.minZ + 0.06, UNION_GREEN_Y);
        addRailingSegment(st.minX - 0.12, st.maxZ - 0.06, st.maxX + 0.12, st.maxZ - 0.06, UNION_GREEN_Y);
        addRailingSegment(highEndX, st.minZ + 0.06, highEndX, st.maxZ - 0.06, UNION_GREEN_Y);
        for (const colZ of [st.minZ + 0.08, st.maxZ - 0.08]) {
          addBox(protoGroup, mats.rustedIron, 0.22, colH, 0.22, highEndX, UNION_GREEN_Y + colH * 0.5, colZ);
          addBox(protoGroup, mats.agedBrass, 0.32, 0.18, 0.32, highEndX, UNION_GREEN_Y + 0.09, colZ);
        }
      }

      if (st.sealNorth) {
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, stairMidX, st.minZ, 5.15, 0.18, 0.8, -6.3));
      }
      if (st.sealSouth) {
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, stairMidX, st.maxZ, 5.15, 0.18, 0.8, -6.3));
      }
      if (st.sealEast) {
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, st.maxX + 0.14, czSt, 0.14, 2.2, -0.95, -6.3));
      }
      if (st.sealWest) {
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, st.minX - 0.14, czSt, 0.14, 2.2, -0.95, -6.3));
      }

      // Pier at the bottom nose supporting Gallery Slab above (extending down to -16.0 clear of Red tracks)
      const [noseX, noseZ] = [st.xBot, st.maxZ - 0.12];
      const noseV = (-noseX + noseZ) * Math.SQRT1_2;
      if (Math.abs(noseV) > 8.95) {
        addStructuralPier(noseX, noseZ, -6.24, -16.0);
      }
    }

    // =========================================================================
    // 7. GRAND 45° DIAGONAL STAIRCASE (-6.0 -> -10.8 -> -16.0) + MID-VAULT SKYBRIDGE
    // =========================================================================
    const diagGroup = new THREE.Group();
    diagGroup.rotation.y = DIAG_ROT_Y; // U along +X_local, V along +Z_local
    protoGroup.add(diagGroup);

    const buildDiagStairFlight = (
      u0: number,
      u1: number,
      y0: number,
      y1: number,
      steps: number
    ) => {
      const lenU = Math.abs(u1 - u0);
      const stepU = lenU / steps;
      const stepW = DIAG_STAIR_HALF_V * 2 - 0.18;
      const dStepGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(stepU + 0.03, 0.36, stepW), stepU + 0.03, 0.36, stepW, 12));
      const dTreadGeo = regTmp(new THREE.BoxGeometry(0.10, 0.045, stepW - 0.04));
      const sInst = new THREE.InstancedMesh(dStepGeo, mats.romanTravertine, steps);
      const tInst = new THREE.InstancedMesh(dTreadGeo, mats.agedBrass, steps);
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const su = THREE.MathUtils.lerp(u0, u1, t);
        const sy = THREE.MathUtils.lerp(y0, y1, t) - 0.18;
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(su, sy, 0);
        dummy.updateMatrix();
        sInst.setMatrixAt(i, dummy.matrix);
        dummy.position.set(su + stepU * 0.34, sy + 0.19, 0);
        dummy.updateMatrix();
        tInst.setMatrixAt(i, dummy.matrix);
      }
      sInst.receiveShadow = true;
      diagGroup.add(sInst, tInst);

      // Sloped steel stringers, intermediate rails, vertical balusters, and brass handrails along v = ±2.1
      const midU = (u0 + u1) * 0.5;
      const midY = (y0 + y1) * 0.5;
      const slopeLen = Math.hypot(u1 - u0, y1 - y0);
      const pitch = Math.atan2(y0 - y1, u1 - u0); // positive drops towards +U -> tilt -pitch around Z!
      const dBalGeo = regTmp(new THREE.BoxGeometry(0.045, 0.86, 0.045));
      const dNewelGeo = regTmp(new THREE.BoxGeometry(0.14, 1.08, 0.14));
      const dFinialGeo = regTmp(new THREE.BoxGeometry(0.17, 0.05, 0.17));
      const dBalCount = Math.max(2, Math.floor(lenU / 0.48));
      for (const sideV of [-DIAG_STAIR_HALF_V, DIAG_STAIR_HALF_V]) {
        const strMesh = new THREE.Mesh(
          regTmp(new THREE.BoxGeometry(slopeLen + 0.30, 0.40, 0.16)),
          mats.rustedIron
        );
        strMesh.position.set(midU, midY - 0.22, sideV);
        strMesh.rotation.z = -pitch;

        const botRail = new THREE.Mesh(
          regTmp(new THREE.BoxGeometry(slopeLen + 0.16, 0.055, 0.06)),
          mats.rustedIron
        );
        botRail.position.set(midU, midY + 0.16, sideV);
        botRail.rotation.z = -pitch;

        const midRail = new THREE.Mesh(
          regTmp(new THREE.BoxGeometry(slopeLen + 0.16, 0.055, 0.06)),
          mats.rustedIron
        );
        midRail.position.set(midU, midY + 0.54, sideV);
        midRail.rotation.z = -pitch;

        const railMesh = new THREE.Mesh(
          regTmp(new THREE.BoxGeometry(slopeLen + 0.24, 0.09, 0.15)),
          mats.agedBrass
        );
        railMesh.position.set(midU, midY + 0.96, sideV);
        railMesh.rotation.z = -pitch;
        diagGroup.add(strMesh, botRail, midRail, railMesh);

        for (let b = 0; b < dBalCount; b++) {
          const bt = (b + 0.5) / dBalCount - 0.5;
          const bal = new THREE.Mesh(dBalGeo, mats.rustedIron);
          bal.position.set(midU + lenU * bt, midY + (y1 - y0) * bt + 0.54, sideV);
          diagGroup.add(bal);
        }

        const nTs = lenU > 6.0 ? [-0.5, 0, 0.5] : [-0.5, 0.5];
        for (const nt of nTs) {
          const nu = midU + lenU * nt;
          const ny = midY + (y1 - y0) * nt;
          const post = new THREE.Mesh(dNewelGeo, mats.agedBrass);
          post.position.set(nu, ny + 0.52, sideV);
          const fin = new THREE.Mesh(dFinialGeo, mats.agedBrass);
          fin.position.set(nu, ny + 1.07, sideV);
          diagGroup.add(post, fin);
        }

        // OBB Collider keeping walkers safely inside stair flight (minY matches low y1 - 0.2 so ground Red Island walkers below aren't blocked by high flight!)
        colliders.push(
          localRotatedBoxToWorldOBB(
            cx,
            cz,
            DIAG_ROT_Y,
            midU,
            sideV,
            lenU * 0.5,
            0.14,
            y0 + 1.2,
            y1 - 0.1
          )
        );
      }
    };

    buildDiagStairFlight(DIAG_UPPER_START_U, DIAG_UPPER_END_U, UNION_GREEN_Y, UNION_MID_Y, 18);
    buildDiagStairFlight(DIAG_HUB_END_U, DIAG_LOWER_END_U, UNION_MID_Y, UNION_RED_Y, 18);
    addRailingSegment(-6.0, -2.05, -6.0, 2.05, UNION_RED_Y, diagGroup);
    colliders.push(
      localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, -6.0, 0, 0.2, 2.0, -13.5, -16.1)
    );

    // Mid-Vault Hub Platform (u in [-12.8, -9.6], v in [-2.18, +2.10] cleanly abutting Skybridge at v=+2.10, y = -10.8, underside -11.16)
    const hubW = DIAG_HUB_END_U - DIAG_UPPER_END_U;
    const hubMidU = (DIAG_UPPER_END_U + DIAG_HUB_END_U) * 0.5;
    addBox(diagGroup, mats.subwayFloor, hubW, 0.36, DIAG_STAIR_HALF_V * 2 + 0.08, hubMidU, UNION_MID_Y - 0.18, -0.04, 48.4, 15.4);
    addBox(diagGroup, mats.agedBrass, hubW - 0.04, 0.12, 0.16, hubMidU, UNION_MID_Y - 0.18, -DIAG_STAIR_HALF_V - 0.16, 8, 2);
    // Open railing only on NE edge (v = -2.1); SW edge (v = +2.1) opens onto Mid-Vault Skybridge!
    addRailingSegment(DIAG_UPPER_END_U, -DIAG_STAIR_HALF_V, DIAG_HUB_END_U, -DIAG_STAIR_HALF_V, UNION_MID_Y, diagGroup);
    colliders.push(
      localRotatedBoxToWorldOBB(
        cx,
        cz,
        DIAG_ROT_Y,
        hubMidU,
        -DIAG_STAIR_HALF_V,
        hubW * 0.5 + 0.1,
        0.14,
        UNION_MID_Y + 1.2,
        UNION_MID_Y - 0.4
      )
    );

    // 6 Slim Cast-Iron Support Columns along Stair & Hub centerline flanks (u = -19.0, -14.5, -10.0, v = ±1.75)
    for (const cu of [-19.0, -14.5, -10.0]) {
      const colTop = cu < DIAG_UPPER_END_U
        ? THREE.MathUtils.lerp(UNION_GREEN_Y, UNION_MID_Y, (cu - DIAG_UPPER_START_U) / (DIAG_UPPER_END_U - DIAG_UPPER_START_U)) - 0.34
        : UNION_MID_Y - 0.36;
      const colH = colTop - UNION_RED_Y;
      for (const cv of [-1.75, 1.75]) {
        addBox(diagGroup, mats.rustedIron, 0.32, colH, 0.32, cu, UNION_RED_Y + colH * 0.5, cv);
        addBox(diagGroup, mats.agedBrass, 0.52, 0.36, 0.52, cu, UNION_RED_Y + 0.18, cv);
        colliders.push(localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, cu, cv, 0.24, 0.24, colTop, UNION_RED_Y - 0.2));
        const [wx, wz] = localRotatedToWorldXZ(cu, cv, cx, cz, DIAG_ROT_Y);
        pushStaticBoxCaster(undergroundCasters, wx, wz, 0, 0, UNION_RED_Y + colH * 0.5, 0, 0.36, colH, 0.36, 0, DIAG_ROT_Y, 0);
      }
    }

    // Mid-Vault Skybridge (y = -10.8, 0.36m steel-framed deck above Red Track 1)
    const skyMesh = new THREE.Mesh(
      regTmp(makeExtrudedXZSlabGeo(SKYBRIDGE_POLY, 0.36, 48.4, 15.4)),
      mats.subwayFloor
    );
    skyMesh.position.y = UNION_MID_Y;
    skyMesh.receiveShadow = true;
    protoGroup.add(skyMesh);

    // Skybridge Side Girder Railings: (-10.5359,-7.5660)->(-19.4,1.2981) and (-8.2731,-5.3033)->(-19.4,5.8235)
    addRailingSegment(-10.5359, -7.5660, -19.4, 1.2981, UNION_MID_Y);
    addRailingSegment(-8.2731, -5.3033, -19.4, 5.8235, UNION_MID_Y);
    // Steel Plate Fascia Girders under Skybridge sides (u = -12.8 and -9.6, spanning v = +2.1 .. clip x=-19.4)
    for (const [gx0, gz0, gx1, gz1] of [
      [-10.5359, -7.5660, -19.4, 1.2981],
      [-8.2731, -5.3033, -19.4, 5.8235],
    ] as Array<[number, number, number, number]>) {
      const len = Math.hypot(gx1 - gx0, gz1 - gz0);
      const yaw = Math.atan2(gx1 - gx0, gz1 - gz0);
      const midX = (gx0 + gx1) * 0.5;
      const midZ = (gz0 + gz1) * 0.5;
      const girder = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.18, 0.36, len)),
        mats.rustedIron
      );
      girder.position.set(midX, UNION_MID_Y - 0.20, midZ);
      girder.rotation.y = yaw;
      protoGroup.add(girder);
      colliders.push(
        localRotatedBoxToWorldOBB(cx + midX, cz + midZ, yaw, 0, 0, 0.16, len * 0.5, UNION_MID_Y + 1.2, UNION_MID_Y - 0.4)
      );
    }

    // West Under-Viaduct Promenade (x in [-23.4,-19.4], z in [1.298, 15.40], y = -10.8, 0.36m thick)
    addRectSlab(mats.subwayFloor, WS_PROM_MIN_X, WS_PROM_MAX_X, WS_PROM_MIN_Z, WS_STAIR_BOT_Z, UNION_MID_Y, 0.36);
    addRailingSegment(WS_PROM_MIN_X + 0.08, 1.2981, WS_PROM_MIN_X + 0.08, WS_STAIR_BOT_Z, UNION_MID_Y);
    // East Promenade Edge: railing runs from z = 5.8235 (where Skybridge ends!) down to z = 15.40 (leaving z = 1.298..5.824 wide open onto Skybridge!)
    addRailingSegment(WS_PROM_MAX_X - 0.08, 5.8235, WS_PROM_MAX_X - 0.08, WS_STAIR_BOT_Z, UNION_MID_Y);
    addRailingSegment(WS_PROM_MIN_X, 1.2981, -19.4, 1.2981, UNION_MID_Y); // north end rail
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, WS_PROM_MIN_X + 0.08, 8.35, 0.14, 7.1, UNION_MID_Y + 1.2, UNION_MID_Y - 0.4),
      localBoxToWorldAABB(cx, cz, rotSteps, WS_PROM_MAX_X - 0.08, 10.61, 0.14, 4.82, UNION_MID_Y + 1.2, UNION_MID_Y - 0.4),
      localBoxToWorldAABB(cx, cz, rotSteps, -21.4, 1.30, 2.05, 0.14, UNION_MID_Y + 1.2, UNION_MID_Y - 0.4)
    );
    // Promenade Piers along x = -19.55, z = 1.6, 5.9, 10.6, 15.2 down to -16.0 (strictly outside Red Track 1!)
    for (const pz of [1.6, 5.9, 10.6, 15.2]) {
      addStructuralPier(-19.55, pz, UNION_MID_Y - 0.36, -16.0);
    }

    // West-South Transfer Stair (x in [-23.4, -19.4], z = 15.40 -> 22.40, -10.8 -> -6.0)
    const wsSteps = 18;
    const wsRun = WS_STAIR_TOP_Z - WS_STAIR_BOT_Z;
    const wsStepD = wsRun / wsSteps;
    const wsStepGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(3.86, 0.36, wsStepD + 0.02), 3.86, 0.36, wsStepD + 0.02, 12));
    const wsTreadGeo = regTmp(new THREE.BoxGeometry(3.82, 0.045, 0.10));
    const wsStepInst = new THREE.InstancedMesh(wsStepGeo, mats.romanTravertine, wsSteps);
    const wsTreadInst = new THREE.InstancedMesh(wsTreadGeo, mats.agedBrass, wsSteps);
    for (let i = 0; i < wsSteps; i++) {
      const t = (i + 0.5) / wsSteps;
      const sz = THREE.MathUtils.lerp(WS_STAIR_BOT_Z, WS_STAIR_TOP_Z, t);
      const sy = THREE.MathUtils.lerp(UNION_MID_Y, UNION_GREEN_Y, t) - 0.18;
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(-21.4, sy, sz);
      dummy.updateMatrix();
      wsStepInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(-21.4, sy + 0.19, sz - wsStepD * 0.34);
      dummy.updateMatrix();
      wsTreadInst.setMatrixAt(i, dummy.matrix);
    }
    wsStepInst.receiveShadow = true;
    protoGroup.add(wsStepInst, wsTreadInst);
    // Full sloped steel stringers, wrought-iron balusters & aged-brass handrails along both W-S Stair edges
    for (const sx of [WS_PROM_MIN_X + 0.08, WS_PROM_MAX_X - 0.08]) {
      addSlopedVaultRailing(sx, UNION_MID_Y, WS_STAIR_BOT_Z, sx, UNION_GREEN_Y, WS_STAIR_TOP_Z, {
        stringerMat: mats.rustedIron,
      });
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, sx, (WS_STAIR_BOT_Z + WS_STAIR_TOP_Z) * 0.5, 0.16, wsRun * 0.5 + 0.08, UNION_GREEN_Y + 1.2, UNION_MID_Y - 0.2)
      );
    }

    // Hanging Brass Signs for Red Line Transfer
    const diagSignUpper = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(0.18, 0.68, 3.8)),
      mats.createRedLineSignMaterial('RED LINE (45°) · DOWN')
    );
    diagSignUpper.position.set(-21.5, -2.5, 0);
    const skySign = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(0.18, 0.62, 3.6)),
      mats.createRedLineSignMaterial('SKYBRIDGE · GREEN LINE')
    );
    skySign.position.set(-9.6, UNION_MID_Y + 2.6, 2.8);
    diagGroup.add(diagSignUpper, skySign);

    // =========================================================================
    // 8. LOWER LEVEL (-16.0): 45° RED LINE ISLAND, TRACKS, TUNNELS & COURTS
    // =========================================================================
    // Continuous 45° Red Island Platform cut around the Blue Line transfer pit (u in [3.2, 10.4], |v| <= 1.78)
    const redFloorHalfV = DIAG_PLAT_HALF_V - 0.26; // 3.99
    const redPlinthHalfV = DIAG_PLAT_HALF_V - 0.01; // 4.24
    const redFloorY = UNION_RED_Y - VAULT_FLOOR_THICK * 0.5;
    const redPlinthY = UNION_RED_Y - VAULT_FLOOR_THICK - 0.66 - 0.002;
    const pitLenU = UNION_BLUE_PIT_U_MAX - UNION_BLUE_PIT_U_MIN;
    const pitMidU = (UNION_BLUE_PIT_U_MIN + UNION_BLUE_PIT_U_MAX) * 0.5;
    // NW segment: u in [-DIAG_HALF_SPAN_U, UNION_BLUE_PIT_U_MIN]
    const nwLenU = UNION_BLUE_PIT_U_MIN + DIAG_HALF_SPAN_U;
    const nwMidU = (-DIAG_HALF_SPAN_U + UNION_BLUE_PIT_U_MIN) * 0.5;
    addBox(diagGroup, mats.subwayFloor, nwLenU, VAULT_FLOOR_THICK, redFloorHalfV * 2, nwMidU, redFloorY, 0, 48.4, 15.4);
    addBox(diagGroup, mats.sootConcrete, nwLenU, 1.32, redPlinthHalfV * 2, nwMidU, redPlinthY, 0, 48, 8);
    // SE segment: u in [UNION_BLUE_PIT_U_MAX, +DIAG_HALF_SPAN_U]
    const seLenU = DIAG_HALF_SPAN_U - UNION_BLUE_PIT_U_MAX;
    const seMidU = (UNION_BLUE_PIT_U_MAX + DIAG_HALF_SPAN_U) * 0.5;
    addBox(diagGroup, mats.subwayFloor, seLenU, VAULT_FLOOR_THICK, redFloorHalfV * 2, seMidU, redFloorY, 0, 48.4, 15.4);
    addBox(diagGroup, mats.sootConcrete, seLenU, 1.32, redPlinthHalfV * 2, seMidU, redPlinthY, 0, 48, 8);
    // Flanking walkway strips beside pit: u in [UNION_BLUE_PIT_U_MIN, UNION_BLUE_PIT_U_MAX], |v| from UNION_BLUE_PIT_HALF_V to outer edge
    const flankFloorW = redFloorHalfV - UNION_BLUE_PIT_HALF_V;
    const flankFloorMidV = (UNION_BLUE_PIT_HALF_V + redFloorHalfV) * 0.5;
    const flankPlinthW = redPlinthHalfV - UNION_BLUE_PIT_HALF_V;
    const flankPlinthMidV = (UNION_BLUE_PIT_HALF_V + redPlinthHalfV) * 0.5;
    for (const sgn of [-1, 1]) {
      addBox(diagGroup, mats.subwayFloor, pitLenU, VAULT_FLOOR_THICK, flankFloorW, pitMidU, redFloorY, sgn * flankFloorMidV, 48.4, 15.4);
      addBox(diagGroup, mats.sootConcrete, pitLenU, 1.32, flankPlinthW, pitMidU, redPlinthY, sgn * flankPlinthMidV, 48, 8);
    }
    // Yellow Safety Curb Slabs (|v| = 3.99..4.25) + External Brass Bullnose Coping (|v| = 4.25..4.37, zero coplanar overlap!)
    for (const sgn of [-1, 1]) {
      addBox(diagGroup, mats.subwaySafetyYellow, DIAG_HALF_SPAN_U * 2, VAULT_FLOOR_THICK, 0.26, 0, UNION_RED_Y - VAULT_FLOOR_THICK * 0.5, sgn * 4.12, 8, 2);
      addBox(diagGroup, mats.agedBrass, DIAG_HALF_SPAN_U * 2, 0.08, 0.12, 0, UNION_RED_Y - 0.04, sgn * 4.31, 8, 2);
    }

    // Red Track Ballast, Ties & Rails across full [-DIAG_HALF_SPAN_U, +DIAG_HALF_SPAN_U]
    for (const sgn of [-1, 1]) {
      addBox(diagGroup, mats.gravelBallast, DIAG_HALF_SPAN_U * 2, 0.30, 4.70, 0, -17.40, sgn * 6.60, 48, 4.7);
    }
    const rRailGeo = regTmp(new THREE.BoxGeometry(DIAG_HALF_SPAN_U * 2, 0.14, 0.12));
    const rRailInst = new THREE.InstancedMesh(rRailGeo, mats.agedBrass, 4);
    const rRailVs = [-6.7, -5.3, 5.3, 6.7];
    for (let i = 0; i < rRailVs.length; i++) {
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(0, -17.12, rRailVs[i]);
      dummy.updateMatrix();
      rRailInst.setMatrixAt(i, dummy.matrix);
    }
    diagGroup.add(rRailInst);

    const rTieCount = Math.floor((DIAG_HALF_SPAN_U * 2) / 1.4);
    const rTieInst = new THREE.InstancedMesh(gTieGeo, mats.mahoganyWood, rTieCount * 2);
    let rtIdx = 0;
    for (let i = 0; i < rTieCount; i++) {
      const tu = -DIAG_HALF_SPAN_U + 0.7 + i * 1.4;
      for (const tv of [-DIAG_TRACK_V, DIAG_TRACK_V]) {
        dummy.position.set(tu, -17.20, tv);
        dummy.updateMatrix();
        rTieInst.setMatrixAt(rtIdx++, dummy.matrix);
      }
    }
    diagGroup.add(rTieInst);

    // 45° NW & SE Approach Tunnels (|u| in [DIAG_PORTAL_U, DIAG_HALF_SPAN_U]) + Sealed Portal Headwalls
    const diagApprLen = DIAG_HALF_SPAN_U - DIAG_PORTAL_U; // ~24.03m
    const diagApprMidU = DIAG_PORTAL_U + diagApprLen * 0.5;
    for (const endSign of [-1, 1]) {
      const mu = endSign * diagApprMidU;
      // Tunnel roof (y = -11.10 .. -10.65) & outer tunnel walls (v = ±8.95)
      addBox(diagGroup, mats.sootConcrete, diagApprLen + 0.4, 0.45, 18.4, mu, -10.875, 0, 12, 12);
      addBox(diagGroup, mats.subwayTileWall, diagApprLen + 0.4, 6.45, 0.45, mu, -14.325, -8.95, 16, 6);
      addBox(diagGroup, mats.subwayTileWall, diagApprLen + 0.4, 6.45, 0.45, mu, -14.325, 8.95, 16, 6);
      const [roofWx, roofWz] = localRotatedToWorldXZ(mu, 0, cx, cz, DIAG_ROT_Y);
      pushStaticBoxCaster(undergroundCasters, roofWx, roofWz, 0, 0, -10.875, 0, diagApprLen + 0.4, 0.45, 18.4, 0, DIAG_ROT_Y, 0);
      for (const wv of [-8.95, 8.95]) {
        const [wallWx, wallWz] = localRotatedToWorldXZ(mu, wv, cx, cz, DIAG_ROT_Y);
        pushStaticBoxCaster(undergroundCasters, wallWx, wallWz, 0, 0, -14.325, 0, diagApprLen + 0.4, 6.45, 0.45, 0, DIAG_ROT_Y, 0);
      }

      // Centerline columns inside NW approach tunnel; flanking walkway columns on SE Harbourfront Loop approach
      for (let cu = 28; cu <= 49; cu += 7) {
        if (endSign < 0) {
          addBox(diagGroup, mats.rustedIron, 0.34, 6.15, 0.34, endSign * cu, -14.225, 0);
          colliders.push(localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, endSign * cu, 0, 0.22, 0.22, -11.0, -17.6));
          const [colWx, colWz] = localRotatedToWorldXZ(endSign * cu, 0, cx, cz, DIAG_ROT_Y);
          pushStaticBoxCaster(undergroundCasters, colWx, colWz, 0, 0, -14.225, 0, 0.36, 6.15, 0.36, 0, DIAG_ROT_Y, 0);
        } else {
          for (const cv of [-3.85, 3.85]) {
            addBox(diagGroup, mats.rustedIron, 0.34, 6.15, 0.34, endSign * cu, -14.225, cv);
            colliders.push(localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, endSign * cu, cv, 0.22, 0.22, -11.0, -17.6));
            const [colWx, colWz] = localRotatedToWorldXZ(endSign * cu, cv, cx, cz, DIAG_ROT_Y);
            pushStaticBoxCaster(undergroundCasters, colWx, colWz, 0, 0, -14.225, 0, 0.36, 6.15, 0.36, 0, DIAG_ROT_Y, 0);
          }
        }
      }

      // 45° Tunnel Wall Colliders outside chamber
      colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, mu, -8.95, diagApprLen * 0.5, 0.34, -11.0, -17.6),
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, mu, 8.95, diagApprLen * 0.5, 0.34, -11.0, -17.6)
      );

      // Ornate Limestone & Brass 45° Portal Arch Headwall sealing triangle gap between -11.0 & -6.24!
      const pu = endSign * (DIAG_PORTAL_U + 0.24);
      if (endSign < 0) {
        // NW corner: under NW Terrace (y = -6.24 down to -11.05 across full v in [-9.2, +9.2])
        addBox(diagGroup, mats.limestone, 0.52, 4.92, 18.6, pu, -8.59, 0, 16, 6);
      } else {
        // SE corner: under Green Viaduct (-7.85) & South Platform (-6.24)!
        // Lower spandrel beam from -11.05 up to -7.85 across full v in [-9.2, +9.2] (leaves Green tracks clear!)
        addBox(diagGroup, mats.limestone, 0.52, 3.25, 18.6, pu, -9.45, 0, 16, 6);
        // Upper spandrel sealing -7.85 up to -6.24 ONLY south of Viaduct South Girder (z >= 13.96, v >= -5.70..+9.20)
        addBox(diagGroup, mats.limestone, 0.52, 1.66, 14.9, pu, -7.02, 1.75, 16, 4);
      }
      // Framed arch surround & Red Line Portal Badge
      addBox(diagGroup, mats.agedBrass, 0.62, 0.24, 18.6, endSign * DIAG_PORTAL_U, -11.02, 0, 8, 2);
      const redArchSign = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.18, 0.84, 6.2)),
        mats.createRedLineSignMaterial(endSign > 0 ? 'Harbourfront Loop' : 'RED LINE EXPRESS · 45°')
      );
      redArchSign.position.set(endSign * (DIAG_PORTAL_U - 0.16), -10.35, 0);
      diagGroup.add(redArchSign);

      // Tunnel Wall Sconce Geometry
      for (const su of [32, 44]) {
        for (const sv of [-8.55, 8.55]) {
          const tShade = new THREE.Mesh(regTmp(new THREE.BoxGeometry(0.32, 0.16, 0.22)), mats.agedBrass);
          tShade.position.set(endSign * su, -12.72, sv);
          const tBulb = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.14, 8, 8)), mats.windowWarmLit);
          tBulb.position.set(endSign * su, -12.86, sv);
          diagGroup.add(tShade, tBulb);
        }
      }
    }

    // Travertine Sub-Vault Chamber Side Floors (x in [-24.5, +24.5], z in [-24.5, +24.5] outside |v| < 8.95)
    // NE Side Court (v <= -8.95): triangle (-11.52,-24.5), (24.5,-24.5), (24.5, 11.52)
    const neCourtPoly: Array<[number, number]> = [
      [-11.52, -24.5],
      [24.5, -24.5],
      [24.5, 11.52],
    ];
    // SW Side Court (v >= +8.95): triangle (-24.5,-11.52), (11.52,24.5), (-24.5,24.5)
    const swCourtPoly: Array<[number, number]> = [
      [-24.5, -11.52],
      [11.52, 24.5],
      [-24.5, 24.5],
    ];
    for (const cPoly of [neCourtPoly, swCourtPoly]) {
      const cMesh = new THREE.Mesh(
        regTmp(makeExtrudedXZSlabGeo(cPoly, 0.34, 16, 16)),
        mats.romanTravertine
      );
      cMesh.position.y = UNION_RED_Y;
      cMesh.receiveShadow = true;
      protoGroup.add(cMesh);
    }

    // 8b. Decorative Tiered Gardens in Unused Concourse & Outer Red Line Sub-Vault Corners
    const gTrunkGeo = regTmp(new THREE.CylinderGeometry(0.11, 0.17, 1.0, 7));
    const gCypLowGeo = regTmp(new THREE.ConeGeometry(0.76, 1.9, 9));
    const gCypMidGeo = regTmp(new THREE.ConeGeometry(0.60, 2.0, 9));
    const gCypTopGeo = regTmp(new THREE.ConeGeometry(0.38, 1.6, 9));
    const gShrubGeo = regTmp(new THREE.DodecahedronGeometry(0.55, 1));
    const gUrnBaseGeo = regTmp(new THREE.CylinderGeometry(0.20, 0.28, 0.38, 10));
    const gUrnBodyGeo = regTmp(new THREE.CylinderGeometry(0.36, 0.17, 0.56, 10));
    const gLampPostGeo = regTmp(new THREE.CylinderGeometry(0.06, 0.09, 0.85, 8));
    const gLampGlobeGeo = regTmp(new THREE.SphereGeometry(0.16, 8, 8));

    const addGardenCypress = (gx: number, gy: number, gz: number, scale = 1.0) => {
      const trunk = new THREE.Mesh(gTrunkGeo, mats.mahoganyWood);
      trunk.scale.setScalar(scale);
      trunk.position.set(gx, gy + 0.5 * scale, gz);
      const low = new THREE.Mesh(gCypLowGeo, mats.cypressFoliage);
      low.scale.setScalar(scale);
      low.position.set(gx, gy + 1.55 * scale, gz);
      const mid = new THREE.Mesh(gCypMidGeo, mats.cypressFoliage);
      mid.scale.setScalar(scale);
      mid.position.set(gx, gy + 2.65 * scale, gz);
      const top = new THREE.Mesh(gCypTopGeo, mats.cypressFoliage);
      top.scale.setScalar(scale);
      top.position.set(gx, gy + 3.60 * scale, gz);
      protoGroup.add(trunk, low, mid, top);
    };

    const addGardenShrub = (gx: number, gy: number, gz: number, sx = 1.0, sy = 0.72, sz = sx) => {
      const shrub = new THREE.Mesh(gShrubGeo, mats.cypressFoliage);
      shrub.scale.set(sx, sy, sz);
      shrub.position.set(gx, gy + 0.36 * sy, gz);
      protoGroup.add(shrub);
    };

    const addGardenUrn = (gx: number, gy: number, gz: number) => {
      const base = new THREE.Mesh(gUrnBaseGeo, mats.romanTravertine);
      base.position.set(gx, gy + 0.19, gz);
      const body = new THREE.Mesh(gUrnBodyGeo, mats.agedBrass);
      body.position.set(gx, gy + 0.64, gz);
      const bush = new THREE.Mesh(gShrubGeo, mats.cypressFoliage);
      bush.scale.set(0.62, 0.52, 0.62);
      bush.position.set(gx, gy + 1.04, gz);
      protoGroup.add(base, body, bush);
    };

    const addGardenLamp = (gx: number, gy: number, gz: number) => {
      const post = new THREE.Mesh(gLampPostGeo, mats.agedBrass);
      post.position.set(gx, gy + 0.425, gz);
      const globe = new THREE.Mesh(gLampGlobeGeo, mats.windowWarmLit);
      globe.position.set(gx, gy + 0.94, gz);
      protoGroup.add(post, globe);
    };

    // Helper to build a triangular tiered terrace (stone base + slightly inset grass bed + brass trim strip along hypotenuse)
    const addTriGardenTier = (
      cornerSign: 1 | -1, // +1 = NE corner (+24.2, -24.2), -1 = SW corner (-24.2, +24.2)
      legSpan: number,
      yBot: number,
      height: number
    ) => {
      const cX = cornerSign * 24.2;
      const cZ = -cornerSign * 24.2;
      const pA: [number, number] = [cX - cornerSign * legSpan, cZ];
      const pB: [number, number] = [cX, cZ];
      const pC: [number, number] = [cX, cZ + cornerSign * legSpan];
      const stonePoly: Array<[number, number]> = cornerSign > 0 ? [pA, pB, pC] : [pA, pC, pB];
      const stoneMesh = new THREE.Mesh(
        regTmp(makeExtrudedXZSlabGeo(stonePoly, height, 12, 12)),
        mats.limestone
      );
      stoneMesh.position.y = yBot + height;
      stoneMesh.receiveShadow = true;
      protoGroup.add(stoneMesh);

      // Slightly inset lush grass lawn on top of stone terrace (prevents coplanar z-fighting)
      const inset = 0.55;
      const gSpan = Math.max(1.5, legSpan - inset * 2.414);
      const gX = cX - cornerSign * inset;
      const gZ = cZ + cornerSign * inset;
      const gA: [number, number] = [gX - cornerSign * gSpan, gZ];
      const gB: [number, number] = [gX, gZ];
      const gC: [number, number] = [gX, gZ + cornerSign * gSpan];
      const grassPoly: Array<[number, number]> = cornerSign > 0 ? [gA, gB, gC] : [gA, gC, gB];
      const grassMesh = new THREE.Mesh(
        regTmp(makeExtrudedXZSlabGeo(grassPoly, 0.08, 8, 8)),
        mats.gardenGrass
      );
      grassMesh.position.y = yBot + height + 0.04;
      grassMesh.receiveShadow = true;
      protoGroup.add(grassMesh);

      // Brass coping bar along the diagonal terrace edge facing the Red Line tracks
      const hypLen = legSpan * Math.SQRT2;
      const mx = (pA[0] + pC[0]) * 0.5;
      const mz = (pA[1] + pC[1]) * 0.5;
      const trim = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(hypLen, 0.12, 0.22)),
        mats.agedBrass
      );
      trim.position.set(mx, yBot + height + 0.04, mz);
      trim.rotation.y = DIAG_ROT_Y;
      protoGroup.add(trim);
    };

    // Build 3-Tier Cascading Gardens in both NE (+1) and SW (-1) outer Red Line Sub-Vault Courts
    const tierDefs = [
      { leg: 34.4, yBot: UNION_RED_Y, h: 0.95 }, // Tier 1 top: -15.05 (front v = ±9.85, clear of Red track wall ±8.95)
      { leg: 27.4, yBot: -15.05, h: 1.15 },      // Tier 2 top: -13.90
      { leg: 20.4, yBot: -13.90, h: 1.15 },      // Tier 3 top: -12.75
    ];
    for (const sgn of [1, -1] as Array<1 | -1>) {
      for (const td of tierDefs) {
        addTriGardenTier(sgn, td.leg, td.yBot, td.h);
      }

      // Reflecting water basin tucked into Tier 3 terrace (hollow sculpted stone rim with recessed floor — zero coplanar water overlap)
      const wx = sgn * 16.0;
      const wz = -sgn * 16.0;
      const basinProfile = [
        new THREE.Vector2(2.80, -0.22), // outer base at y = -12.76 (embedded 1cm below Tier 3 stone)
        new THREE.Vector2(2.62, 0.28),  // outer rim lip at y = -12.26
        new THREE.Vector2(2.24, 0.28),  // inner rim lip at y = -12.26
        new THREE.Vector2(2.20, 0.06),  // inner basin wall down to recessed floor y = -12.48
        new THREE.Vector2(0.0, 0.06),   // recessed inner floor center at y = -12.48
      ];
      const basinRim = new THREE.Mesh(
        regTmp(new THREE.LatheGeometry(basinProfile, 16)),
        mats.romanTravertine
      );
      basinRim.position.set(wx, -12.54, wz);
      const basinWater = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(2.22, 2.22, 0.06, 16)),
        mats.fountainWater
      );
      basinWater.position.set(wx, -12.37, wz); // water y in [-12.40, -12.34]: 8cm below rim lip, 8cm above inner floor
      const basinPed = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.32, 0.45, 0.95, 10)),
        mats.agedBrass
      );
      basinPed.position.set(wx, -12.1, wz);
      const basinBowl = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(1.15, 0.42, 0.28, 14)),
        mats.agedBrass
      );
      basinBowl.position.set(wx, -11.55, wz);
      protoGroup.add(basinRim, basinWater, basinPed, basinBowl);
    }

    // NE Sub-Vault Court Foliage, Urns & Warm Garden Lamps (strictly clear of piers & overhead -6.24 slabs)
    for (const [cxp, czp, sc] of [
      [-1.8, -21.2, 0.92],
      [6.8, -14.8, 1.05],
      [13.4, -8.2, 1.05],
      [21.2, 1.8, 0.88],
      [10.2, -20.8, 0.96],
      [16.4, -10.8, 0.96],
      [21.6, -21.6, 1.08],
      [21.6, -13.0, 0.92],
      [13.0, -21.6, 0.92],
    ] as Array<[number, number, number]>) {
      const vDist = Math.abs((-cxp + czp) * Math.SQRT1_2);
      const baseY = vDist > 19.6 ? -12.75 : vDist > 14.7 ? -13.90 : -15.05;
      addGardenCypress(cxp, baseY, czp, sc);
    }
    for (const [sxp, szp] of [
      [-5.6, -22.2],
      [1.8, -17.5],
      [9.8, -10.5],
      [17.5, -3.2],
      [22.4, 5.2],
      [6.5, -21.8],
      [14.0, -14.2],
      [21.2, -7.2],
      [18.8, -19.2],
    ] as Array<[number, number]>) {
      const vDist = Math.abs((-sxp + szp) * Math.SQRT1_2);
      const baseY = vDist > 19.6 ? -12.75 : vDist > 14.7 ? -13.90 : -15.05;
      addGardenShrub(sxp, baseY, szp, 1.25, 0.85, 1.25);
    }
    for (const [uxp, uzp] of [
      [-3.5, -21.8],
      [4.2, -16.2],
      [11.8, -9.2],
      [19.5, -1.5],
      [12.4, -18.6],
      [18.6, -12.4],
    ] as Array<[number, number]>) {
      const vDist = Math.abs((-uxp + uzp) * Math.SQRT1_2);
      const baseY = vDist > 19.6 ? -12.75 : vDist > 14.7 ? -13.90 : -15.05;
      addGardenUrn(uxp, baseY, uzp);
    }
    for (const [lxp, lzp] of [
      [0.0, -19.2],
      [8.5, -12.4],
      [15.6, -5.8],
      [13.8, -13.8],
      [20.2, -20.2],
    ] as Array<[number, number]>) {
      const vDist = Math.abs((-lxp + lzp) * Math.SQRT1_2);
      const baseY = vDist > 19.6 ? -12.75 : vDist > 14.7 ? -13.90 : -15.05;
      addGardenLamp(lxp, baseY, lzp);
    }

    // SW Sub-Vault Court Foliage, Urns & Lamps (low shrubs under West Promenade/Skybridge -11.16, tall cypresses in open SW bays)
    for (const [cxp, czp, sc] of [
      [-21.4, -4.5, 0.90],
      [-12.2, 5.2, 0.92],
      [-6.5, 11.2, 0.92],
      [-2.2, 16.5, 0.95],
      [4.5, 21.6, 0.90],
      [-14.5, 18.2, 1.02],
      [-21.2, 21.4, 1.05],
      [-10.2, 21.4, 0.94],
      [-15.6, 11.4, 0.90],
    ] as Array<[number, number, number]>) {
      const vDist = Math.abs((-cxp + czp) * Math.SQRT1_2);
      const baseY = vDist > 19.6 ? -12.75 : vDist > 14.7 ? -13.90 : -15.05;
      addGardenCypress(cxp, baseY, czp, sc);
    }
    for (const [sxp, szp] of [
      [-22.2, 5.5],
      [-21.6, 9.8],
      [-21.8, 13.4],
      [-16.2, 6.8],
      [-12.5, 9.5],
      [-11.2, 14.8],
      [-6.8, 18.8],
      [-18.2, 18.5],
      [1.2, 21.8],
    ] as Array<[number, number]>) {
      const vDist = Math.abs((-sxp + szp) * Math.SQRT1_2);
      const baseY = vDist > 19.6 ? -12.75 : vDist > 14.7 ? -13.90 : -15.05;
      addGardenShrub(sxp, baseY, szp, 1.2, 0.78, 1.2);
    }
    for (const [uxp, uzp] of [
      [-21.6, -1.8],
      [-11.5, 6.8],
      [-4.2, 14.2],
      [2.8, 20.6],
      [-13.0, 19.5],
    ] as Array<[number, number]>) {
      const vDist = Math.abs((-uxp + uzp) * Math.SQRT1_2);
      const baseY = vDist > 19.6 ? -12.75 : vDist > 14.7 ? -13.90 : -15.05;
      addGardenUrn(uxp, baseY, uzp);
    }
    for (const [lxp, lzp] of [
      [-17.2, -0.8],
      [-10.2, 10.2],
      [-3.0, 17.5],
      [-13.8, 13.8],
      [-20.2, 20.2],
    ] as Array<[number, number]>) {
      const vDist = Math.abs((-lxp + lzp) * Math.SQRT1_2);
      const baseY = vDist > 19.6 ? -12.75 : vDist > 14.7 ? -13.90 : -15.05;
      addGardenLamp(lxp, baseY, lzp);
    }

    // Upper Concourse Tiered Corner Planters in Unused NE Terrace & SE South Platform Corners (y = -6.0)
    const upperCornerGardens: Array<{ x0: number; x1: number; z0: number; z1: number; cxIn: number; czIn: number }> = [
      // NE Terrace outer corner (leaves 6.0m walkway from NE Stair & 4.5m south to Cross-Bridge)
      { x0: 21.2, x1: 24.2, z0: -24.2, z1: -21.2, cxIn: 23.1, czIn: -23.1 },
      // SE Green South Platform outer corner (clear of Track 2 doors, South Plaza exit, and East bench)
      { x0: 21.2, x1: 24.2, z0: 21.2, z1: 24.2, cxIn: 23.1, czIn: 23.1 },
    ];
    for (const ug of upperCornerGardens) {
      const w1 = ug.x1 - ug.x0;
      const d1 = ug.z1 - ug.z0;
      const mx1 = (ug.x0 + ug.x1) * 0.5;
      const mz1 = (ug.z0 + ug.z1) * 0.5;
      // Tier 1 limestone planter + brass coping + grass bed (clean vertical separation)
      addBox(protoGroup, mats.limestone, w1, 0.54, d1, mx1, UNION_GREEN_Y + 0.27, mz1, 8, 4);
      addBox(protoGroup, mats.agedBrass, w1 + 0.08, 0.07, d1 + 0.08, mx1, UNION_GREEN_Y + 0.56, mz1, 8, 2);
      addBox(protoGroup, mats.gardenGrass, w1 - 0.36, 0.05, d1 - 0.36, mx1, UNION_GREEN_Y + 0.595, mz1, 6, 6);

      // Tier 2 elevated corner stone bed
      addBox(protoGroup, mats.romanTravertine, 1.8, 0.52, 1.8, ug.cxIn, UNION_GREEN_Y + 0.80, ug.czIn, 6, 4);
      addBox(protoGroup, mats.agedBrass, 1.86, 0.06, 1.86, ug.cxIn, UNION_GREEN_Y + 1.07, ug.czIn, 6, 2);
      addBox(protoGroup, mats.gardenGrass, 1.54, 0.05, 1.54, ug.cxIn, UNION_GREEN_Y + 1.105, ug.czIn, 5, 5);

      // Compact cypress centerpiece (2.8m tall -> top -2.1, well clear of -1.92 vault haunch) + flanking shrubs & corner lamp
      addGardenCypress(ug.cxIn, UNION_GREEN_Y + 1.10, ug.czIn, 0.62);
      const sxOut = ug.x0 + 0.68;
      const szOut = ug.z0 < 0 ? ug.z1 - 0.68 : ug.z0 + 0.68;
      addGardenShrub(sxOut, UNION_GREEN_Y + 0.60, ug.czIn, 0.72, 0.62, 0.72);
      addGardenShrub(ug.cxIn, UNION_GREEN_Y + 0.60, szOut, 0.72, 0.62, 0.72);
      addGardenLamp(sxOut, UNION_GREEN_Y + 0.60, szOut);

      // Solid collider around upper corner planter
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, mx1, mz1, w1 * 0.5 + 0.08, d1 * 0.5 + 0.08, UNION_GREEN_Y + 2.2, UNION_GREEN_Y - 0.2)
      );
      pushStaticBoxCaster(undergroundCasters, cx, cz, rotSteps, mx1, UNION_GREEN_Y + 0.55, mz1, w1, 1.1, d1);
    }

    // Red Island NW Platform End Barrier (SE end at +24.25 stays open for the Harbourfront Loop walkway)
    {
      const endU = -24.25;
      addBox(diagGroup, mats.limestone, 0.24, 0.16, 8.44, endU, UNION_RED_Y + 0.08, 0, 8, 2);
      addBox(diagGroup, mats.rustedIron, 0.12, 1.05, 8.4, endU, UNION_RED_Y + 0.62, 0, 8, 2);
      addBox(diagGroup, mats.agedBrass, 0.18, 0.09, 8.56, endU, UNION_RED_Y + 1.18, 0, 8, 2);
      for (const pv of [-4.1, -2.05, 0, 2.05, 4.1]) {
        addBox(diagGroup, mats.agedBrass, 0.18, 1.24, 0.18, endU, UNION_RED_Y + 0.62, pv, 4, 2);
      }
      colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, endU, 0, 0.22, 4.35, -14.2, -16.2)
      );
    }

    // SE Harbourfront Loop approach walkway curb-edge safety colliders + overhead hanging platform sign
    {
      const walkStartU = 24.5;
      const walkEndU = DIAG_HALF_SPAN_U;
      const walkLen = walkEndU - walkStartU;
      const walkMidU = (walkStartU + walkEndU) * 0.5;
      for (const sgn of [-1, 1]) {
        const railV = sgn * 4.08;
        colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, walkMidU, railV, walkLen * 0.5 + 0.1, 0.16, -14.2, -16.2)
        );
      }

      const loopPlatSign = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.16, 0.68, 4.4)),
        mats.createRedLineSignMaterial('Harbourfront Loop')
      );
      loopPlatSign.position.set(24.0, -12.65, 0);
      diagGroup.add(loopPlatSign);
      for (const rv of [-1.75, 1.75]) {
        addBox(diagGroup, mats.rustedIron, 0.08, 1.65, 0.08, 24.0, -11.49, rv, 2, 2);
      }
    }

    // Red Line Island Benches centered clear of boarding lanes & Blue Line transfer pit
    const redBenchUs = [-21.0, 19.5];
    for (const bu of redBenchUs) {
      const bSeat = new THREE.Mesh(gBenchSeat, mats.mahoganyWood);
      bSeat.position.set(bu, -15.55, 0);
      const bBack = new THREE.Mesh(gBenchBack, mats.mahoganyWood);
      bBack.position.set(bu, -15.24, 0);
      const bLegL = new THREE.Mesh(gBenchLeg, mats.rustedIron);
      bLegL.position.set(bu - 1.35, -15.75, 0);
      const bLegR = new THREE.Mesh(gBenchLeg, mats.rustedIron);
      bLegR.position.set(bu + 1.35, -15.75, 0);
      diagGroup.add(bSeat, bBack, bLegL, bLegR);
      colliders.push(localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, bu, 0, 1.72, 0.52, -14.8, -16.1));
    }

    // =========================================================================
    // 9. BAKE STATIC GEOMETRY + COLLECT OCCLUDERS, ARTIFACTS, LIGHTS & CONES
    // =========================================================================
    const bakedParts: BakedStaticPart[] = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < bakedParts.length; i++) {
      const p = bakedParts[i];
      const m = new THREE.Mesh(p.geo, p.mat);
      m.renderOrder = p.renderOrder;
      m.receiveShadow = p.receiveShadow;
      undergroundRotGroup.add(m);
    }
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }

    // Sub-vault courtyard fountain ballistic particle plumes & cascades (apex well below -6.24 soffits)
    for (const sgn of [-1, 1] as const) {
      const vaultSpray = fountainParticles.createFountainPoints('vault');
      vaultSpray.position.set(sgn * 16.0, -12.37, -sgn * 16.0);
      undergroundRotGroup.add(vaultSpray);
    }

    // Historical Story Artifact on Lower Red Line Central Plaza (u = +14.5, v = 0, y = -16.0, clear of Blue stair entry)
    const artIdx = hashCoords(bx, bz, seed + 77) % HISTORICAL_ARTIFACTS.length;
    const [alx, alz] = localRotatedToWorldXZ(14.5, 0, 0, 0, DIAG_ROT_Y);
    const [ax, az] = [cx + alx, cz + alz];
    const artProp = buildArtifactProp(
      HISTORICAL_ARTIFACTS[artIdx],
      `union_vault_art_${key}`,
      key,
      'Union Station Vaulted Concourse · Red Line',
      new THREE.Vector3(ax, UNION_RED_Y, az),
      true,
      true,
      lightAnchors
    );
    artProp.group.position.set(alx, UNION_RED_Y, alz);
    undergroundRotGroup.add(artProp.group);
    artifacts.push(artProp.artifact);
    colliders.push(localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, 14.5, 0, 0.55, 0.55, -14.4, -16.1));
    pushStaticPrismCaster(undergroundCasters, pedestalOccluder, ax, az, 0, 0, -15.57, 0);

    // Additional Static Occluders for Dramatic Dual-Tier Vault Shadows
    pushStaticBoxCaster(undergroundCasters, cx, cz, rotSteps, 0, -7.54, 5.08, 49.0, 0.62, 0.42);
    pushStaticBoxCaster(undergroundCasters, cx, cz, rotSteps, 0, -7.54, 13.72, 49.0, 0.62, 0.42);
    for (const [bxp, bzp] of gBenches) {
      pushStaticBoxCaster(undergroundCasters, cx, cz, rotSteps, bxp, -5.5, bzp, 3.4, 0.85, 1.0);
    }
    for (const bu of redBenchUs) {
      const [bwx, bwz] = localRotatedToWorldXZ(bu, 0, cx, cz, DIAG_ROT_Y);
      pushStaticBoxCaster(undergroundCasters, bwx, bwz, 0, 0, -15.5, 0, 3.4, 0.85, 1.0, 0, DIAG_ROT_Y, 0);
    }

    const vaultOccs = undergroundCasters.map(buildStaticOccluderRecord);
    for (let i = 0; i < vaultOccs.length; i++) {
      undergroundOccluders.push(vaultOccs[i]);
    }

    // Light Anchors: Vault Crown Chandeliers, Green Platforms, Terraces, Skybridge/Promenade & Red Line Island
    for (const rz of [-18.8, -6.4, 6.4, 18.8]) {
      pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, -1.35, rz, 0xffd28a, 11.3, 34, 1.35, rng() * 6.28, true, undefined, true);
    }
    for (const [lx, ly, lz, dist, baseInt, hasCone] of [
      [-18.0, -3.4, -20.8, 22, 1.8, false], // NW Terrace
      [18.0, -3.4, -20.8, 22, 1.8, false],  // NE Terrace
      [-21.0, -2.14, -29.0, 18, 18, false],// North Belvedere Corridor
      [5.4, -2.14, 29.8, 18, 18, false],   // South Entry Corridor
      [-14.0, -3.0, 2.2, 22, 6.0, true],   // Green North W
      [12.0, -3.0, 2.2, 22, 6.0, true],    // Green North E
      [-14.0, -3.0, 17.5, 22, 6.0, true],  // Green South W
      [12.0, -3.0, 17.5, 22, 6.0, true],   // Green South E
      [-21.4, -8.2, 8.2, 18, 18, false],   // West Under-Viaduct Promenade
      [16.0, -10.4, -16.0, 22, 18, false], // NE Tiered Garden Basin
      [-16.0, -10.4, 16.0, 22, 18, false], // SW Tiered Garden Basin
    ] as Array<[number, number, number, number, number, boolean]>) {
      pushLightAnchor(lightAnchors, cx, cz, rotSteps, lx, ly, lz, 0xffca7a, baseInt, dist, 1.45, rng() * 6.28, true, undefined, hasCone);
    }

    // 45° Red Line Island & Mid-Vault Skybridge Light Anchors
    for (const [lu, ly, lv, baseInt, hasCone] of [
      [-17.2, -5.8, 0, 2.0, false], // Upper 45° stair
      [-11.2, -8.3, 0, 2.0, true],  // Mid-Vault Hub
      [-11.2, -8.3, 8.0, 20, false],// Skybridge
      [-22.0, -12.6, 0, 6.7, true], // Red NW Island
      [-2.0, -12.8, 0, 0.67, true], // Red Stair Foot
      [11.0, -12.6, 0, 6.7, true],  // Red Central Artifact Plaza
      [21.0, -12.6, 0, 6.7, false], // Red SE Island
    ] as Array<[number, number, number, number, boolean]>) {
      const [wx, wz] = localRotatedToWorldXZ(lu, lv, cx, cz, DIAG_ROT_Y);
      lightAnchors.push({
        worldPos: new THREE.Vector3(wx, ly, wz),
        color: 0xffcb7e,
        baseIntensity: baseInt,
        distance: 24,
        decay: 1.4,
        phase: rng() * Math.PI * 2,
        isUnderground: true,
        hasConeShadow: hasCone,
      });
    }

    // E-W & 45° Tunnel Sconce Light Anchors (paired with baked shadow cones below)
    for (const side of [-1, 1]) {
      for (const wz of [4.24, 14.56]) {
        pushLightAnchor(lightAnchors, cx, cz, rotSteps, side * 30.0, -2.86, wz, 0xffb866, 9.5, 22, 1.45, rng() * 6.28, true, undefined, true);
      }
      for (const su of [32, 44]) {
        for (const sv of [-8.55, 8.55]) {
          const [wx, wz] = localRotatedToWorldXZ(side * su, sv, cx, cz, DIAG_ROT_Y);
          lightAnchors.push({
            worldPos: new THREE.Vector3(wx, -12.86, wz),
            color: 0xffb866,
            baseIntensity: side > 0 ? 1.05 : 10.5,
            distance: 22,
            decay: 1.45,
            phase: rng() * Math.PI * 2,
            isUnderground: true,
            hasConeShadow: true,
          });
        }
      }
    }

    // Baked Perspective Shadow Cone Spotlights for Atmospheric Beaux-Arts Vault Drama
    const undergroundLights: ConeLightData[] = [];
    const makeVaultCone = (
      suffix: string,
      ox: number,
      oy: number,
      oz: number,
      dx: number,
      dy: number,
      dz: number,
      innerAng: number,
      outerAng: number,
      range: number,
      color: number,
      intensity: number
    ): ConeLightData => {
      const [wx, wz] = localToWorldXZ(ox, oz, cx, cz, rotSteps);
      const cone: ConeLightData = {
        id: `${key}_uv_${suffix}`,
        origin: new THREE.Vector3(wx, oy, wz),
        direction: localDirToWorld(dx, dy, dz, rotSteps),
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color,
        intensity,
        isUnderground: true,
      };
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        vaultOccs,
        cone,
        range + 4,
        -1,
        -1,
        0.045
      );
      return cone;
    };

    // 3 Vault Crown Downlights (cast Green Viaduct girder shadows down onto Red Island!)
    for (const rz of [-12.8, 0.0, 12.8]) {
      undergroundLights.push(
        makeVaultCone(`crown_${rz}`, 0, -1.1, rz, 0, -1, 0, 0.55, 1.25, 22.0, 0xffd28a, 0.17)
      );
    }
    // 4 Elevated Green Line Platform Overhead Spotlights (cast bench, planter & balustrade shadows)
    for (const [tag, gx, gz] of [
      ['gnw', -14.0, 2.2],
      ['gne', 12.0, 2.2],
      ['gsw', -14.0, 17.5],
      ['gse', 12.0, 17.5],
    ] as Array<[string, number, number]>) {
      undergroundLights.push(
        makeVaultCone(tag, gx, -2.85, gz, 0, -1, 0, 0.55, 1.24, 17.5, 0xffca7a, 0.18)
      );
    }
    // 2 Red Plaza Spotlights
    for (const [lu, lv] of [
      [-11.0, 0],
      [11.0, 0],
    ]) {
      const [wx, wz] = localRotatedToWorldXZ(lu, lv, cx, cz, DIAG_ROT_Y);
      const cone: ConeLightData = {
        id: `${key}_uv_red_${lu}`,
        origin: new THREE.Vector3(wx, -11.4, wz),
        direction: localRotatedDirToWorld(0, -1, 0, DIAG_ROT_Y),
        cosInner: Math.cos(0.45),
        cosOuter: Math.cos(1.18),
        sinOuter: Math.sin(1.18),
        range: 14.0,
        color: 0xffcb84,
        intensity: 0.17,
        isUnderground: true,
      };
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        vaultOccs,
        cone,
        18.0,
        -1,
        -1,
        0.04
      );
      undergroundLights.push(cone);
    }
    // E-W & 45° Approach Tunnel Wall Sconce Shadow Cones (cast moving window shadows into passing trains)
    for (const side of [-1, 1]) {
      const sideTag = side < 0 ? 'w' : 'e';
      undergroundLights.push(
        makeVaultCone(`ew_sconce_${sideTag}_n`, side * 30.0, -2.86, 4.24, 0, -0.46, 0.888, 0.45, 1.22, 19.5, 0xffb866, 0.48),
        makeVaultCone(`ew_sconce_${sideTag}_s`, side * 30.0, -2.86, 14.56, 0, -0.46, -0.888, 0.45, 1.22, 19.5, 0xffb866, 0.48)
      );
      for (const su of [32, 44]) {
        for (const sv of [-8.55, 8.55]) {
          const [wx, wz] = localRotatedToWorldXZ(side * su, sv, cx, cz, DIAG_ROT_Y);
          const isNE = sv < 0;
          const sCone: ConeLightData = {
            id: `${key}_uv_diag_sconce_${sideTag}_${su}_${isNE ? 'ne' : 'sw'}`,
            origin: new THREE.Vector3(wx, -12.86, wz),
            direction: localRotatedDirToWorld(0, -0.46, isNE ? 0.888 : -0.888, DIAG_ROT_Y),
            cosInner: Math.cos(0.45),
            cosOuter: Math.cos(1.22),
            sinOuter: Math.sin(1.22),
            range: 19.5,
            color: 0xffb866,
            intensity: side > 0 ? 0.048 : 0.48,
            isUnderground: true,
          };
          sCone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
            vaultOccs,
            sCone,
            23.5,
            -1,
            -1,
            0.035
          );
          undergroundLights.push(sCone);
        }
      }
    }

    // Deep Curved Blue Line Vault (-24.0) + Red->Blue Transfer Staircase
    if (blueLineBuilder) {
      blueLineBuilder.buildUnionBlueVault(
        cx,
        cz,
        undergroundRotGroup,
        colliders,
        lightAnchors,
        undergroundLights,
        undergroundOccluders
      );
    }

    return {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      stationName: 'Union Station · Grand Vault',
      stairMinX: UNION_NW_STAIR.minX,
      stairMaxX: UNION_NW_STAIR.maxX,
      stairTopZ: UNION_NW_STAIR.minZ,
      stairBotZ: UNION_NW_STAIR.maxZ,
      platMinX: -24.5,
      platMaxX: 24.5,
      platMinZ: -24.5,
      platMaxZ: 4.95,
      southPlatMinZ: 13.85,
      southPlatMaxZ: 24.5,
      trackWorldCenter: new THREE.Vector3(cx, -5.0, cz + 9.4),
      stairWorldEntrance: new THREE.Vector3(cx - 5.2, UNION_GALLERY_Y, cz - 21.3),
      southStairWorldEntrance: new THREE.Vector3(cx + 5.4, -6.0, cz + 24.5),
      runsAlongX: true,
      isUndergroundVisible: false,
      hasDiagonalLowerLevel: true,
      hasBlueLowerLevel: true,
      undergroundLights,
    };
  }

  return { buildUnionVaultSubway };
}
