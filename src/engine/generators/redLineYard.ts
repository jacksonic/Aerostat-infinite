import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
} from '../../types/world';
import { StaticShadowCaster, buildStaticOccluderRecord } from '../shadowVolumes';
import {
  CityBuilderContext,
  DIAG_TRACK_V,
  GRID_STEP,
  RED_NW_CURVE_CENTER_LEN,
  RED_NW_CURVE_CX,
  RED_NW_CURVE_CZ,
  RED_NW_CURVE_RADIUS,
  RED_NW_CURVE_SEAM_THETA,
  RED_NW_Q3,
  RED_YARD_CURVE_BX,
  RED_YARD_LOOP_BX,
  RED_YARD_LOOP_CENTER_WORLD_X,
  RED_YARD_LOOP_JOIN_LOCAL_X,
  RED_YARD_LOOP_LEN,
  RED_YARD_PORTAL_BX,
  RED_YARD_PORTAL_WORLD_X,
  RED_YARD_ROW_BZ,
  RED_YARD_ROW_Z,
  RED_YARD_STORAGE_BX,
  RED_YARD_SURFACE_RAIL_Y,
  RED_YARD_THROAT_BX,
  applyBoxWorldUVs,
  bakeGroupToParts,
  buildInstancedMeshFromMatrices,
  evalRedRailYAtCenterS,
  evalRedTrackPoint,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';

/**
 * Red Line NW Curved Climbing Tunnel & Axis-Aligned Surface Switching Yard.
 *
 * Block layout:
 * - (-29, -29): Normal country farm/village surface with the 45° curved climbing underground
 *   double-track concrete tunnel attached beneath it (matching (-28, -28)'s diagonal mouth
 *   at (-1995, -1995) and turning smoothly onto orthogonal row bz = -29, z = -2030.0).
 * - (-30, -29): Axis-aligned Single Tunnel Portal & Open-Cut Ramp (rotY = 0).
 * - (-31, -29): Axis-aligned Switching Yard Throat, Signal Gantry & Control Tower (rotY = 0).
 * - (-32, -29): Axis-aligned Storage Yard, Catwalks & Carhouse Repair Workshop (rotY = 0).
 * - (-33, -29): Axis-aligned 180° Surface Turnaround Balloon Loop (rotY = 0) so Red Line trains
 *   only enter and leave the single tunnel portal.
 */

const _yardDummy = new THREE.Object3D();
export const RED_YARD_TRACK_ZS = [-12.0, -6.0, 0.0, 6.0, 12.0] as const;

/** Tunnel interior clear height above rail top: matches main diagonal tunnel (5.87m) and tapers gently to 4.95m at the portal. */
function evalCurvedTunnelClearHeight(sCenter: number): number {
  const seamS = RED_NW_CURVE_RADIUS * RED_NW_CURVE_SEAM_THETA;
  const portalS = RED_NW_CURVE_CENTER_LEN + (RED_NW_CURVE_CX - RED_YARD_PORTAL_WORLD_X);
  if (sCenter <= seamS) return 5.87;
  const t = THREE.MathUtils.clamp((sCenter - seamS) / Math.max(0.01, portalS - seamS), 0, 1);
  return THREE.MathUtils.lerp(5.87, 4.95, t);
}

/**
 * Walkable ground height for the Red Line curved underground tunnel, open-cut surface ramp,
 * and axis-aligned switching yard / turnaround loop blocks.
 */
export function getRedYardGroundHeightAt(
  x: number,
  z: number,
  currentFootY = 0
): number | null {
  const bx = Math.round(x / GRID_STEP);
  const bz = Math.round(z / GRID_STEP);
  if (bz !== RED_YARD_ROW_BZ) return null;

  // Underground curved climbing tunnel beneath normal country block (-29, -29)
  if (bx === RED_YARD_CURVE_BX) {
    if (currentFootY >= -2.2) return null;
    const dx = x - RED_NW_CURVE_CX;
    const dz = z - RED_NW_CURVE_CZ;
    const r = Math.hypot(dx, dz);
    if (Math.abs(r - RED_NW_CURVE_RADIUS) > 9.3) return null;
    const phi = Math.atan2(-dz, dx);
    const theta = phi - Math.PI / 4;
    if (theta < -0.06 || theta > Math.PI / 4 + 0.06) return null;
    const sCenter = RED_NW_CURVE_RADIUS * THREE.MathUtils.clamp(theta, 0, Math.PI / 4);
    return evalRedRailYAtCenterS(sCenter) - 0.18;
  }

  if (bx > RED_YARD_PORTAL_BX || bx < RED_YARD_LOOP_BX) return null;

  const cx = bx * GRID_STEP;
  const lx = x - cx;
  const lz = z - RED_YARD_ROW_Z;

  // (-30, -29): Covered curved-to-straight tunnel east of portal + open-cut ramp west of portal
  if (bx === RED_YARD_PORTAL_BX) {
    if (x >= RED_YARD_PORTAL_WORLD_X) {
      if (currentFootY < -1.5 && Math.abs(lz) <= 9.6) {
        const sCenter =
          x > RED_NW_CURVE_CX
            ? RED_NW_CURVE_RADIUS *
              THREE.MathUtils.clamp(
                Math.atan2(-(z - RED_NW_CURVE_CZ), x - RED_NW_CURVE_CX) - Math.PI / 4,
                0,
                Math.PI / 4
              )
            : RED_NW_CURVE_CENTER_LEN + (RED_NW_CURVE_CX - x);
        return evalRedRailYAtCenterS(sCenter) - 0.18;
      }
      return 0.0;
    }
    if (Math.abs(lz) <= 9.6) {
      const sCenter = RED_NW_CURVE_CENTER_LEN + Math.max(0, RED_NW_CURVE_CX - x);
      return Math.min(0.0, evalRedRailYAtCenterS(sCenter) - 0.18);
    }
    return 0.0;
  }

  // (-32, -29): Elevated timber inspection walkways between tracks
  if (bx === RED_YARD_STORAGE_BX && Math.abs(lx) <= 20.5) {
    for (const pz of [-3.0, 3.0, 9.0]) {
      if (Math.abs(lz - pz) <= 0.62) return 0.95;
    }
  }
  return 0.0;
}

/** True when standing inside the open-air ramp trench on (-30, -29) west of the single tunnel portal. */
export function isRedYardRampOpenAirAt(x: number, y: number, z: number): boolean {
  const bx = Math.round(x / GRID_STEP);
  const bz = Math.round(z / GRID_STEP);
  if (bx !== RED_YARD_PORTAL_BX || bz !== RED_YARD_ROW_BZ) return false;
  const lz = z - RED_YARD_ROW_Z;
  return x < RED_YARD_PORTAL_WORLD_X - 0.2 && Math.abs(lz) <= 10.2 && y >= -8.0;
}

interface SweptSlice {
  x: number;
  z: number;
  nx: number; // unit normal pointing +North/NE (right of outbound heading, i.e., -v side)
  nz: number;
  yRail: number;
  sCenter: number;
  clearH: number;
}

/**
 * Builds a watertight swept prism BufferGeometry along an array of curve slices.
 * `r0 < r1` are lateral offsets along `(nx, nz)` (+North/NE); `y0Fn`/`y1Fn` give vertical bounds per slice.
 * Basis `(T, U, N)` is right-handed (`T × U = +N`, `N × T = +U`).
 */
function buildSweptPrismGeometry(
  slices: SweptSlice[],
  r0: number,
  r1: number,
  y0Fn: (s: SweptSlice) => number,
  y1Fn: (s: SweptSlice) => number,
  uvScale = 8.0
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];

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
    ua: number,
    va: number,
    ub: number,
    vb: number,
    uc: number,
    vc: number,
    ud: number,
    vd: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    positions.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
    uvs.push(ua, va, ub, vb, uc, vc, ua, va, uc, vc, ud, vd);
  };

  let accumS = 0;
  const rW = Math.abs(r1 - r0);

  for (let i = 0; i < slices.length - 1; i++) {
    const a = slices[i];
    const b = slices[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    const u0 = accumS / uvScale;
    const u1 = (accumS + segLen) / uvScale;
    accumS += segLen;

    const ay0 = y0Fn(a);
    const ay1 = y1Fn(a);
    const by0 = y0Fn(b);
    const by1 = y1Fn(b);

    const a0x = a.x + a.nx * r0;
    const a0z = a.z + a.nz * r0;
    const a1x = a.x + a.nx * r1;
    const a1z = a.z + a.nz * r1;

    const b0x = b.x + b.nx * r0;
    const b0z = b.z + b.nz * r0;
    const b1x = b.x + b.nx * r1;
    const b1z = b.z + b.nz * r1;

    const vW = rW / uvScale;
    const vhA = Math.abs(ay1 - ay0) / uvScale;
    const vhB = Math.abs(by1 - by0) / uvScale;

    // Top face (+U): (a0, a1, b1, b0)
    pushQuad(a0x, ay1, a0z, a1x, ay1, a1z, b1x, by1, b1z, b0x, by1, b0z, u0, 0, u0, vW, u1, vW, u1, 0);
    // Bottom face (-U): (a0, b0, b1, a1)
    pushQuad(a0x, ay0, a0z, b0x, by0, b0z, b1x, by0, b1z, a1x, ay0, a1z, u0, 0, u1, 0, u1, vW, u0, vW);
    // Outer face (+N at r1): (a1_y0, b1_y0, b1_y1, a1_y1)
    pushQuad(a1x, ay0, a1z, b1x, by0, b1z, b1x, by1, b1z, a1x, ay1, a1z, u0, 0, u1, 0, u1, vhB, u0, vhA);
    // Inner face (-N at r0): (a0_y0, a0_y1, b0_y1, b0_y0)
    pushQuad(a0x, ay0, a0z, a0x, ay1, a0z, b0x, by1, b0z, b0x, by0, b0z, u0, 0, u0, vhA, u1, vhB, u1, 0);
  }

  // Start cap (-T) & End cap (+T)
  if (slices.length >= 2) {
    const first = slices[0];
    const fy0 = y0Fn(first);
    const fy1 = y1Fn(first);
    pushQuad(
      first.x + first.nx * r0, fy0, first.z + first.nz * r0,
      first.x + first.nx * r1, fy0, first.z + first.nz * r1,
      first.x + first.nx * r1, fy1, first.z + first.nz * r1,
      first.x + first.nx * r0, fy1, first.z + first.nz * r0,
      0, 0, rW / uvScale, 0, rW / uvScale, Math.abs(fy1 - fy0) / uvScale, 0, Math.abs(fy1 - fy0) / uvScale
    );
    const last = slices[slices.length - 1];
    const ly0 = y0Fn(last);
    const ly1 = y1Fn(last);
    pushQuad(
      last.x + last.nx * r0, ly0, last.z + last.nz * r0,
      last.x + last.nx * r0, ly1, last.z + last.nz * r0,
      last.x + last.nx * r1, ly1, last.z + last.nz * r1,
      last.x + last.nx * r1, ly0, last.z + last.nz * r1,
      0, 0, 0, Math.abs(ly1 - ly0) / uvScale, rW / uvScale, Math.abs(ly1 - ly0) / uvScale, rW / uvScale, 0
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

export function createRedLineYardGenerator(
  ctx: CityBuilderContext,
  _streetProps: StreetPropsGenerator
) {
  const {
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;

  const ct = mats.countryTextures;
  const ballastMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x625c53,
      map: ct.gravelPath.map,
      bumpMap: ct.gravelPath.bumpMap,
      bumpScale: 0.06,
      roughness: 0.96,
    })
  );
  const yardGrassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c7c40,
      map: ct.grassTurf.map,
      bumpMap: ct.grassTurf.bumpMap,
      bumpScale: 0.045,
      roughness: 0.93,
    })
  );
  const dirtRoadMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.dirtRoad.map,
      bumpMap: ct.dirtRoad.bumpMap,
      bumpScale: 0.065,
      roughness: 0.96,
    })
  );
  const redCarMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x912523, roughness: 0.44, metalness: 0.34 })
  );
  const silverStripeMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xbcc4cc, roughness: 0.35, metalness: 0.7 })
  );
  const steelMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.48, metalness: 0.68 })
  );
  const sigGreenMat = regMat(new THREE.MeshBasicMaterial({ color: 0x4aff78 }));
  const sigRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  const sigAmberMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffbe3b }));
  const railMat = mats.streetcarRailSteel;

  const tieGeo = regGeo(new THREE.BoxGeometry(0.24, 0.12, 2.35));
  const dirtPlaneGeo = regGeo(new THREE.PlaneGeometry(GRID_STEP, GRID_STEP));
  dirtPlaneGeo.rotateX(-Math.PI / 2);
  const centerColGeo = regGeo(new THREE.BoxGeometry(0.42, 5.8, 0.42));
  const sconceShadeGeo = regGeo(new THREE.BoxGeometry(0.32, 0.16, 0.24));
  const sconceBulbGeo = regGeo(new THREE.BoxGeometry(0.18, 0.14, 0.16));

  /**
   * Builds curved double-track underground tunnel geometry (walls, ceiling, trackbed, rails,
   * third rails, ties, center columns, and warm wall sconces) over a slice array in block-local space.
   */
  function populateCurvedTunnelIntoGroup(
    targetGroup: THREE.Group,
    slices: SweptSlice[],
    cx: number,
    cz: number,
    lightAnchors: LightAnchor[],
    rng: () => number,
    includeRoofAndWalls = true
  ): void {
    const trackbedGeo = buildSweptPrismGeometry(
      slices,
      -9.18,
      9.18,
      (s) => s.yRail - 0.56,
      (s) => s.yRail - 0.16,
      10
    );
    const trackbedMesh = new THREE.Mesh(trackbedGeo, ballastMat);
    trackbedMesh.receiveShadow = true;
    targetGroup.add(trackbedMesh);

    if (includeRoofAndWalls) {
      // Outer (North/NE) & Inner (South/SW) concrete tunnel walls matching main diagonal tunnel ±8.95m
      for (const side of [-1, 1] as const) {
        const wallGeo = buildSweptPrismGeometry(
          slices,
          side * 8.95 - 0.225,
          side * 8.95 + 0.225,
          (s) => s.yRail - 0.36,
          (s) => s.yRail + s.clearH + 0.12,
          12
        );
        const wallMesh = new THREE.Mesh(wallGeo, mats.sootConcrete);
        wallMesh.receiveShadow = true;
        targetGroup.add(wallMesh);
      }
      // Concrete tunnel ceiling slab
      const ceilGeo = buildSweptPrismGeometry(
        slices,
        -9.18,
        9.18,
        (s) => s.yRail + s.clearH,
        (s) => s.yRail + s.clearH + 0.4,
        12
      );
      const ceilMesh = new THREE.Mesh(ceilGeo, mats.sootConcrete);
      ceilMesh.receiveShadow = true;
      targetGroup.add(ceilMesh);
    }

    // Dual track running rails + safety-yellow live third rail (inner side of each track)
    for (const trackOffset of [DIAG_TRACK_V, -DIAG_TRACK_V] as const) {
      for (const railHalf of [-0.72, 0.72] as const) {
        const rGeo = buildSweptPrismGeometry(
          slices,
          trackOffset + railHalf - 0.05,
          trackOffset + railHalf + 0.05,
          (s) => s.yRail - 0.14,
          (s) => s.yRail,
          8
        );
        targetGroup.add(new THREE.Mesh(rGeo, railMat));
      }
      // Live third rail on the center-facing side of each track
      const thirdR = trackOffset + (trackOffset > 0 ? -1.2 : 1.2);
      const thirdGeo = buildSweptPrismGeometry(
        slices,
        thirdR - 0.08,
        thirdR + 0.08,
        (s) => s.yRail - 0.14,
        (s) => s.yRail + 0.05,
        8
      );
      targetGroup.add(new THREE.Mesh(thirdGeo, mats.subwaySafetyYellow));
    }

    // Wooden sleepers, center rusted-iron I-beam columns, and brass wall sconces along the curve
    const tieMats: THREE.Matrix4[] = [];
    const colMats: THREE.Matrix4[] = [];
    const shadeMats: THREE.Matrix4[] = [];
    const bulbMats: THREE.Matrix4[] = [];

    let distSinceTie = 0;
    let distSinceCol = 2.0;
    let distSinceLamp = 4.0;

    for (let i = 0; i < slices.length - 1; i++) {
      const a = slices[i];
      const b = slices[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dy = b.yRail - a.yRail;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1e-4) continue;
      const yaw = Math.atan2(-dz, dx);
      const pitch = Math.atan2(dy, segLen);

      const tieStep = 1.45;
      let d = tieStep - distSinceTie;
      while (d <= segLen) {
        const f = d / segLen;
        const mx = THREE.MathUtils.lerp(a.x, b.x, f);
        const mz = THREE.MathUtils.lerp(a.z, b.z, f);
        const mnx = THREE.MathUtils.lerp(a.nx, b.nx, f);
        const mnz = THREE.MathUtils.lerp(a.nz, b.nz, f);
        const my = THREE.MathUtils.lerp(a.yRail, b.yRail, f) - 0.14;
        for (const tr of [DIAG_TRACK_V, -DIAG_TRACK_V] as const) {
          _yardDummy.position.set(mx + mnx * tr, my, mz + mnz * tr);
          _yardDummy.rotation.set(0, yaw, pitch);
          _yardDummy.scale.set(1, 1, 1);
          _yardDummy.updateMatrix();
          tieMats.push(_yardDummy.matrix.clone());
        }
        d += tieStep;
      }
      distSinceTie = segLen - (d - tieStep);

      if (includeRoofAndWalls) {
        const colStep = 7.0;
        let dc = colStep - distSinceCol;
        while (dc <= segLen) {
          const f = dc / segLen;
          const mx = THREE.MathUtils.lerp(a.x, b.x, f);
          const mz = THREE.MathUtils.lerp(a.z, b.z, f);
          const my = THREE.MathUtils.lerp(a.yRail, b.yRail, f);
          const mClear = THREE.MathUtils.lerp(a.clearH, b.clearH, f);
          _yardDummy.position.set(mx, my + mClear * 0.5 - 0.1, mz);
          _yardDummy.rotation.set(0, yaw, 0);
          _yardDummy.scale.set(1, (mClear + 0.15) / 5.8, 1);
          _yardDummy.updateMatrix();
          colMats.push(_yardDummy.matrix.clone());
          dc += colStep;
        }
        distSinceCol = segLen - (dc - colStep);

        const lampStep = 14.0;
        let dl = lampStep - distSinceLamp;
        while (dl <= segLen) {
          const f = dl / segLen;
          const mx = THREE.MathUtils.lerp(a.x, b.x, f);
          const mz = THREE.MathUtils.lerp(a.z, b.z, f);
          const mnx = THREE.MathUtils.lerp(a.nx, b.nx, f);
          const mnz = THREE.MathUtils.lerp(a.nz, b.nz, f);
          const my = THREE.MathUtils.lerp(a.yRail, b.yRail, f);
          const mClear = THREE.MathUtils.lerp(a.clearH, b.clearH, f);
          const ly = my + Math.min(4.3, mClear - 0.9);
          for (const side of [-1, 1] as const) {
            const lx = mx + mnx * (side * 8.62);
            const lz = mz + mnz * (side * 8.62);
            _yardDummy.position.set(lx, ly + 0.14, lz);
            _yardDummy.rotation.set(0, yaw, 0);
            _yardDummy.scale.set(1, 1, 1);
            _yardDummy.updateMatrix();
            shadeMats.push(_yardDummy.matrix.clone());
            _yardDummy.position.set(lx, ly, lz);
            _yardDummy.updateMatrix();
            bulbMats.push(_yardDummy.matrix.clone());
          }
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            0,
            mx,
            ly - 0.35,
            mz,
            0xffd084,
            13,
            26,
            1.4,
            rng() * Math.PI * 2,
            false
          );
          dl += lampStep;
        }
        distSinceLamp = segLen - (dl - lampStep);
      }
    }

    if (tieMats.length > 0) {
      targetGroup.add(buildInstancedMeshFromMatrices(tieGeo, mats.weatheredWood, tieMats));
    }
    if (colMats.length > 0) {
      targetGroup.add(buildInstancedMeshFromMatrices(centerColGeo, mats.rustedIron, colMats));
    }
    if (shadeMats.length > 0) {
      targetGroup.add(buildInstancedMeshFromMatrices(sconceShadeGeo, mats.agedBrass, shadeMats));
      targetGroup.add(buildInstancedMeshFromMatrices(sconceBulbGeo, mats.windowWarmLit, bulbMats));
    }
  }

  function sampleCurvedTunnelSlices(
    thetaStart: number,
    thetaEnd: number,
    steps: number,
    cx: number,
    cz: number
  ): SweptSlice[] {
    const slices: SweptSlice[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = THREE.MathUtils.lerp(thetaStart, thetaEnd, t);
      const phi = Math.PI / 4 + theta;
      const nx = Math.cos(phi);
      const nz = -Math.sin(phi);
      const wx = RED_NW_CURVE_CX + RED_NW_CURVE_RADIUS * nx;
      const wz = RED_NW_CURVE_CZ + RED_NW_CURVE_RADIUS * nz;
      const sCenter = RED_NW_CURVE_RADIUS * Math.max(0, theta);
      slices.push({
        x: wx - cx,
        z: wz - cz,
        nx,
        nz,
        yRail: evalRedRailYAtCenterS(sCenter),
        sCenter,
        clearH: evalCurvedTunnelClearHeight(sCenter),
      });
    }
    return slices;
  }

  /**
   * Attaches the 45° curved climbing underground tunnel beneath normal country block (-29, -29),
   * connecting (-28, -28)'s diagonal mouth at (-1995, -1995) cleanly to (-30, -29)'s east seam (x = -2065).
   */
  function attachRedLineCurvedTunnel(rec: CityBlockRecord, rng: () => number): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      ug.visible = false;
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }
    const lightAnchors: LightAnchor[] = rec.lightAnchors ?? [];
    const slices = sampleCurvedTunnelSlices(-0.005, RED_NW_CURVE_SEAM_THETA + 0.004, 24, cx, cz);
    populateCurvedTunnelIntoGroup(rec.undergroundGroup, slices, cx, cz, lightAnchors, rng, true);
    rec.lightAnchors = lightAnchors;
    rec.hasDiagonalTunnel = true;
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -20);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 48);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 48);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 48);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 48);
  }

  /**
   * Builds one of the 4 axis-aligned Red Line yard blocks on row bz = -29 (rotY = 0):
   * - (-30, -29): Single Tunnel Portal & Open-Cut Ramp
   * - (-31, -29): Switching Yard Throat & Yardmaster Control Tower
   * - (-32, -29): Storage Yard & Carhouse Repair Workshop
   * - (-33, -29): 180° Surface Turnaround Balloon Loop
   */
  function buildRedLineYardBlock(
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
    const staticCasters: StaticShadowCaster[] = [];
    const lightAnchors: LightAnchor[] = [];

    const yardGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addBox = (
      w: number,
      h: number,
      d: number,
      lx: number,
      y: number,
      lz: number,
      mat: THREE.Material,
      uvScale = 10,
      castShadow = false,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, y, lz);
      m.rotation.set(0, rotY, rotZ);
      m.receiveShadow = true;
      yardGroup.add(m);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, y, lz, w, h, d, 0, rotY, rotZ);
      }
      return m;
    };

    const pushCollider = (
      lx: number,
      lz: number,
      halfX: number,
      halfZ: number,
      maxY: number,
      minY = -0.5
    ) => {
      colliders.push({
        minX: cx + lx - halfX,
        maxX: cx + lx + halfX,
        minZ: cz + lz - halfZ,
        maxZ: cz + lz + halfZ,
        maxY,
        minY,
      });
    };

    const pushLight = (
      lx: number,
      y: number,
      lz: number,
      color: number,
      intensity: number,
      dist: number
    ) => {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        lx,
        y,
        lz,
        color,
        intensity,
        dist,
        1.4,
        rng() * Math.PI * 2,
        false
      );
    };

    const tieMatrices: THREE.Matrix4[] = [];
    const pushTie = (lx: number, y: number, lz: number, pitch = 0, yaw = 0) => {
      _yardDummy.position.set(lx, y, lz);
      _yardDummy.rotation.set(0, yaw, pitch);
      _yardDummy.scale.set(1, 1, 1);
      _yardDummy.updateMatrix();
      tieMatrices.push(_yardDummy.matrix.clone());
    };

    // Detailed 1930s Art Deco crimson Red Line subway car parked on yard storage track (axis-aligned along X)
    const addParkedRedCar = (lxCenter: number, lzTrack: number, baseY = 0.26, lit = true) => {
      const carLen = 14.4;
      addBox(carLen - 0.6, 0.36, 2.55, lxCenter, baseY + 0.56, lzTrack, steelMat, 6, false);
      for (const bOff of [-4.2, 4.2]) {
        addBox(2.2, 0.44, 1.95, lxCenter + bOff, baseY + 0.32, lzTrack, mats.rustedIron, 4, false);
      }
      addBox(carLen, 2.52, 2.86, lxCenter, baseY + 1.96, lzTrack, redCarMat, 8, true);
      addBox(carLen + 0.04, 0.22, 2.9, lxCenter, baseY + 1.56, lzTrack, silverStripeMat, 8, false);
      addBox(carLen - 0.3, 0.32, 2.66, lxCenter, baseY + 3.32, lzTrack, steelMat, 8, false);
      addBox(carLen - 1.8, 0.24, 1.55, lxCenter, baseY + 3.56, lzTrack, mats.sootConcrete, 8, false);
      for (const wOff of [-4.8, -2.4, 0, 2.4, 4.8]) {
        addBox(
          1.5,
          0.92,
          2.9,
          lxCenter + wOff,
          baseY + 2.32,
          lzTrack,
          lit ? mats.windowWarmLit : mats.windowDark,
          4,
          false
        );
      }
      addBox(carLen + 0.08, 0.34, 0.42, lxCenter, baseY + 1.24, lzTrack, sigAmberMat, 2, false);
      pushCollider(lxCenter, lzTrack, carLen * 0.5, 1.5, baseY + 3.7, baseY);
    };

    const isPortal = bx === RED_YARD_PORTAL_BX; // -30
    const isThroat = bx === RED_YARD_THROAT_BX; // -31
    const isStorage = bx === RED_YARD_STORAGE_BX; // -32
    const isLoop = bx === RED_YARD_LOOP_BX; // -33

    const portalLocalX = RED_YARD_PORTAL_WORLD_X - cx; // +19.0 on (-30, -29)

    // Country dirt road base (omitted over the open-cut ramp trench on (-30, -29))
    if (!isPortal) {
      const roadBase = new THREE.Mesh(dirtPlaneGeo, dirtRoadMat);
      roadBase.receiveShadow = true;
      surfaceGroup.add(roadBase);

      // Continuous grass yard turf inset cleanly from north/south (and west on loop block) dirt perimeter roads
      const turfMinX = isLoop ? -29.0 : -35.0;
      const turfMaxX = 35.0;
      const turfW = turfMaxX - turfMinX;
      const turfMidX = (turfMinX + turfMaxX) * 0.5;
      addBox(turfW, 0.09, 58.0, turfMidX, 0.0, 0, yardGrassMat, 14, false);
    } else {
      // (-30, -29): Flanking perimeter dirt roads + grass embankments around the open-cut trench
      // North & South country dirt roads (lz in [-35, -29] and [+29, +35])
      addBox(GRID_STEP, 0.08, 6.0, 0, -0.04, -32.0, dirtRoadMat, 12, false);
      addBox(GRID_STEP, 0.08, 6.0, 0, -0.04, 32.0, dirtRoadMat, 12, false);
      // East country dirt road (lx in [+29, +35], lz in [-29, +29]) above covered curved tunnel
      addBox(6.0, 0.08, 58.0, 32.0, -0.04, 0, dirtRoadMat, 12, false);
      // North & South grass embankments flanking the open-cut trench (lz in [-29, -10.2] & [+10.2, +29])
      addBox(64.0, 0.09, 18.8, -3.0, 0.0, -19.6, yardGrassMat, 14, false);
      addBox(64.0, 0.09, 18.8, -3.0, 0.0, 19.6, yardGrassMat, 14, false);
      // Grass turf roof deck covering the subterranean tunnel east of portal (lx in [portalLocalX, +29])
      const coverW = 29.0 - portalLocalX;
      addBox(coverW, 0.09, 20.4, portalLocalX + coverW * 0.5, 0.0, 0, yardGrassMat, 14, false);
    }

    if (isPortal) {
      // 1. Subterranean curved-to-straight tunnel east of the single portal headwall (lx in [+19, +35])
      // Kept inside surfaceGroup so players approaching from the yard see right into the lit curved tunnel!
      const subSlices = sampleCurvedTunnelSlices(
        RED_NW_CURVE_SEAM_THETA - 0.004,
        Math.PI / 4,
        10,
        cx,
        cz
      );
      // Append final short straight underground approach from x = RED_NW_CURVE_CX (-2079.5) to portal (-2081.0)
      const portalS = RED_NW_CURVE_CENTER_LEN + (RED_NW_CURVE_CX - RED_YARD_PORTAL_WORLD_X);
      subSlices.push({
        x: portalLocalX,
        z: 0,
        nx: 0,
        nz: -1,
        yRail: evalRedRailYAtCenterS(portalS),
        sCenter: portalS,
        clearH: evalCurvedTunnelClearHeight(portalS),
      });
      populateCurvedTunnelIntoGroup(surfaceGroup, subSlices, cx, cz, lightAnchors, rng, true);

      // 2. Monumental Axis-Aligned Single Tunnel Portal Headwall at lx = +19.0 (x = -2081.0)
      const portalRailY = evalRedRailYAtCenterS(portalS);
      const portalClearH = evalCurvedTunnelClearHeight(portalS);
      const lintelBotY = portalRailY + portalClearH; // ~ -0.44m
      const headwallTopY = 2.15;
      const lintelH = headwallTopY - lintelBotY;
      // Overhead lintel spanning full double-track opening (lz in [-10.6, +10.6])
      addBox(
        2.2,
        lintelH,
        21.2,
        portalLocalX + 0.6,
        lintelBotY + lintelH * 0.5,
        0,
        mats.sootConcrete,
        10,
        true
      );
      addBox(2.55, 0.36, 21.8, portalLocalX + 0.6, headwallTopY + 0.18, 0, mats.limestone, 10, false);
      // Side portal pilasters
      const pilasterH = headwallTopY - (portalRailY - 0.4);
      for (const sgn of [-1, 1] as const) {
        addBox(
          2.4,
          pilasterH,
          1.4,
          portalLocalX + 0.6,
          portalRailY - 0.4 + pilasterH * 0.5,
          sgn * 9.9,
          mats.sootConcrete,
          8,
          true
        );
        addBox(2.6, 0.35, 1.7, portalLocalX + 0.6, headwallTopY + 0.35, sgn * 9.9, mats.limestone, 6, false);
      }
      // Art Deco crimson & brass Red Line portal keystone plaque
      addBox(0.28, 0.72, 6.4, portalLocalX - 0.58, headwallTopY - 0.65, 0, mats.velvetCrimson, 6, false);
      addBox(0.32, 0.12, 6.6, portalLocalX - 0.58, headwallTopY - 0.25, 0, mats.agedBrass, 6, false);
      addBox(0.32, 0.12, 6.6, portalLocalX - 0.58, headwallTopY - 1.05, 0, mats.agedBrass, 6, false);
      // Portal aspect signals (Green over outbound north track lz=-6, Amber over inbound south track lz=+6)
      addBox(0.36, 0.95, 0.42, portalLocalX - 0.65, lintelBotY + 0.55, -DIAG_TRACK_V, steelMat, 2, false);
      addBox(0.4, 0.26, 0.26, portalLocalX - 0.68, lintelBotY + 0.72, -DIAG_TRACK_V, sigGreenMat, 2, false);
      addBox(0.36, 0.95, 0.42, portalLocalX - 0.65, lintelBotY + 0.55, DIAG_TRACK_V, steelMat, 2, false);
      addBox(0.4, 0.26, 0.26, portalLocalX - 0.68, lintelBotY + 0.72, DIAG_TRACK_V, sigAmberMat, 2, false);
      pushLight(portalLocalX - 2.5, lintelBotY + 0.15, 0, 0xffd284, 15, 30);

      // 3. Axis-Aligned Open-Cut Concrete Ramp Trench (lx from +19.0 down to -35.0)
      const segs = 16;
      const xStart = portalLocalX; // +19.0
      const xEnd = -35.0;
      const segDx = (xEnd - xStart) / segs; // negative (going West)
      const segLenX = Math.abs(segDx);

      for (let i = 0; i < segs; i++) {
        const xa = xStart + i * segDx;
        const xb = xa + segDx;
        const xm = (xa + xb) * 0.5;
        const sA = RED_NW_CURVE_CENTER_LEN + (RED_NW_CURVE_CX - (cx + xa));
        const sB = RED_NW_CURVE_CENTER_LEN + (RED_NW_CURVE_CX - (cx + xb));
        const yRailA = evalRedRailYAtCenterS(sA);
        const yRailB = evalRedRailYAtCenterS(sB);
        const yRailM = (yRailA + yRailB) * 0.5;
        // BoxGeometry extends along +X, so moving from xb (west, higher) to xa (east, lower): dy/dx = (yRailA - yRailB) / segLenX
        const pitch = Math.atan2(yRailA - yRailB, segLenX);
        const slopeLen = Math.hypot(segLenX, yRailA - yRailB);

        // Sloped crushed-stone ballast trackbed
        addBox(slopeLen + 0.14, 0.34, 19.6, xm, yRailM - 0.31, 0, ballastMat, 12, false, 0, pitch);

        // Dual running tracks (lz = -6.0 Outbound West, lz = +6.0 Inbound East)
        for (const tz of [-DIAG_TRACK_V, DIAG_TRACK_V] as const) {
          addBox(slopeLen + 0.12, 0.14, 0.1, xm, yRailM - 0.07, tz - 0.72, railMat, 8, false, 0, pitch);
          addBox(slopeLen + 0.12, 0.14, 0.1, xm, yRailM - 0.07, tz + 0.72, railMat, 8, false, 0, pitch);
          addBox(
            slopeLen + 0.1,
            0.16,
            0.15,
            xm,
            yRailM - 0.03,
            tz + (tz < 0 ? 1.2 : -1.2),
            mats.subwaySafetyYellow,
            8,
            false,
            0,
            pitch
          );
          for (let s = 0; s < 3; s++) {
            const frac = (s + 0.5) / 3;
            pushTie(
              THREE.MathUtils.lerp(xa, xb, frac),
              THREE.MathUtils.lerp(yRailA, yRailB, frac) - 0.14,
              tz,
              pitch
            );
          }
        }

        // Stepped concrete retaining walls & steel railings along trench rim where cut is below ground
        const minTrackY = Math.min(yRailA, yRailB) - 0.25;
        if (minTrackY < -0.15) {
          const wallH = Math.max(0.6, 0.38 - minTrackY);
          for (const sgn of [-1, 1] as const) {
            addBox(segLenX + 0.12, wallH, 0.72, xm, 0.38 - wallH * 0.5, sgn * 10.0, mats.sootConcrete, 10, false);
            addBox(segLenX + 0.12, 0.2, 0.94, xm, 0.44, sgn * 10.0, mats.limestone, 10, false);
            addBox(segLenX + 0.12, 0.09, 0.09, xm, 1.32, sgn * 10.0, steelMat, 6, false);
            addBox(0.11, 0.85, 0.11, xa, 0.9, sgn * 10.0, steelMat, 4, false);
          }
        }

        // Overhead riveted steel trench cross-struts where the trench is deep (cleared well above train roofs!)
        if (i < 6 && i % 2 === 1 && yRailM < -2.8) {
          addBox(0.5, 0.55, 20.4, xm, 0.12, 0, steelMat, 8, true);
        }
      }

      // Retaining wall rim colliders along the deep ramp cut
      pushCollider(-3.0, -10.05, 22.0, 0.45, 2.0, -1.0);
      pushCollider(-3.0, 10.05, 22.0, 0.45, 2.0, -1.0);
      pushCollider(portalLocalX + 0.6, 0, 1.2, 10.6, headwallTopY + 0.4, lintelBotY);
      pushLight(-14.0, 4.6, -11.0, 0xffd284, 12, 26);
    } else if (isThroat || isStorage) {
      // AXIS-ALIGNED SURFACE SWITCHING YARD (-31, -29) & (-32, -29)
      const railY = RED_YARD_SURFACE_RAIL_Y;
      // Wide crushed-stone yard ballast bed (continuous across block seams, inside north/south dirt roads)
      addBox(GRID_STEP, 0.14, 32.4, 0, 0.07, 0, ballastMat, 14, false);

      // 1. Live Mainline Loop Leads (lz = -6.0 Outbound West, lz = +6.0 Inbound East):
      //    ALWAYS 100% continuous and obstacle-free across the entire yard!
      for (const tz of [-DIAG_TRACK_V, DIAG_TRACK_V] as const) {
        addBox(GRID_STEP, 0.14, 0.1, 0, railY - 0.07, tz - 0.72, railMat, 10, false);
        addBox(GRID_STEP, 0.14, 0.1, 0, railY - 0.07, tz + 0.72, railMat, 10, false);
        addBox(
          GRID_STEP,
          0.16,
          0.15,
          0,
          railY - 0.03,
          tz + (tz < 0 ? 1.2 : -1.2),
          mats.subwaySafetyYellow,
          10,
          false
        );
        for (let tx = -34.2; tx <= 34.2; tx += 1.45) {
          pushTie(tx, railY - 0.14, tz);
        }
      }

      // 2. Parallel Storage Sidings (lz = -12.0, 0.0, +12.0)
      const sidingMinX = isStorage ? -26.5 : -35.0;
      const sidingMaxX = isThroat ? 12.0 : 35.0;
      const sidingLen = sidingMaxX - sidingMinX;
      const sidingMidX = (sidingMinX + sidingMaxX) * 0.5;
      for (const sz of [-12.0, 0.0, 12.0] as const) {
        addBox(sidingLen, 0.14, 0.1, sidingMidX, railY - 0.07, sz - 0.72, railMat, 10, false);
        addBox(sidingLen, 0.14, 0.1, sidingMidX, railY - 0.07, sz + 0.72, railMat, 10, false);
        addBox(sidingLen, 0.15, 0.14, sidingMidX, railY - 0.03, sz + 1.2, mats.subwaySafetyYellow, 10, false);
        for (let tx = sidingMinX + 0.7; tx <= sidingMaxX - 0.7; tx += 1.45) {
          pushTie(tx, railY - 0.14, sz);
        }
      }

      if (isThroat) {
        // Turnout ladder switch leads fanning from live tracks (lz = ±6) into storage sidings (-12, 0, +12)
        const switchLeads: Array<[number, number, number, number]> = [
          [32.0, -6.0, 10.0, -12.0],
          [28.0, -6.0, 6.0, 0.0],
          [28.0, 6.0, 6.0, 0.0],
          [32.0, 6.0, 10.0, 12.0],
        ];
        for (const [x0, z0, x1, z1] of switchLeads) {
          const dx = x1 - x0;
          const dz = z1 - z0;
          const sLen = Math.hypot(dx, dz);
          const sYaw = Math.atan2(-dz, dx);
          const xm = (x0 + x1) * 0.5;
          const zm = (z0 + z1) * 0.5;
          const nx = -dz / sLen;
          const nz = dx / sLen;
          addBox(sLen, 0.14, 0.1, xm + nx * 0.72, railY - 0.07, zm + nz * 0.72, railMat, 8, false, sYaw);
          addBox(sLen, 0.14, 0.1, xm - nx * 0.72, railY - 0.07, zm - nz * 0.72, railMat, 8, false, sYaw);
          // Manual switch throw stand beside turnout frog
          const standZ = z0 + Math.sign(z1 - z0) * 2.05;
          addBox(0.32, 0.95, 0.32, x0 - 2.8, 0.56, standZ, steelMat, 2, false);
          addBox(0.12, 0.34, 0.34, x0 - 2.8, 1.05, standZ, sigAmberMat, 2, false);
        }

        // Riveted Steel Overhead Signal Gantry spanning all 5 tracks at lx = +14.0 (clear height 6.1m)
        addBox(0.75, 6.9, 0.75, 14.0, 3.45, -16.2, steelMat, 6, true);
        addBox(0.75, 6.9, 0.75, 14.0, 3.45, 16.2, steelMat, 6, true);
        addBox(0.85, 0.85, 33.4, 14.0, 6.75, 0, steelMat, 12, true);
        for (let i = 0; i < RED_YARD_TRACK_ZS.length; i++) {
          const sz = RED_YARD_TRACK_ZS[i];
          const isLive = Math.abs(sz) === DIAG_TRACK_V;
          addBox(0.45, 1.2, 0.52, 14.45, 5.85, sz, steelMat, 4, false);
          addBox(0.5, 0.28, 0.28, 14.48, 6.12, sz, isLive ? sigGreenMat : sigRedMat, 2, false);
          addBox(0.5, 0.24, 0.24, 14.48, 5.66, sz, sigAmberMat, 2, false);
        }
        pushLight(14.0, 6.3, 0, 0xffd284, 16, 36);

        // Brick & Glass Yardmaster Control Tower overlooking the switch throat (north side, lx=+18, lz=-22)
        const twX = 18.0;
        const twZ = -22.0;
        addBox(6.8, 4.6, 5.4, twX, 2.3, twZ, mats.darkBrick, 8, true);
        addBox(7.2, 0.28, 5.8, twX, 4.72, twZ, mats.limestone, 8, false);
        addBox(6.4, 2.5, 5.0, twX, 6.05, twZ, mats.windowWarmLit, 8, false);
        addBox(6.6, 0.22, 5.2, twX, 5.05, twZ, steelMat, 8, false);
        addBox(7.6, 0.36, 6.2, twX, 7.45, twZ, mats.verdigrisCopper, 8, true);
        pushCollider(twX, twZ, 3.6, 2.9, 7.6, 0);
        pushLight(twX, 6.1, twZ + 3.4, 0xffd07a, 14, 28);
      }

      if (isStorage) {
        // Heavy Steel & Timber Buffer Stops ONLY on dead-end storage sidings (-12, 0, +12) at lx = -26.2
        for (const sz of [-12.0, 0.0, 12.0] as const) {
          addBox(1.1, 1.25, 2.25, -26.2, 0.72, sz, steelMat, 4, true);
          addBox(0.32, 0.42, 2.4, -25.6, 1.02, sz, mats.weatheredWood, 4, false);
          addBox(0.26, 0.26, 0.26, -25.5, 1.48, sz, sigRedMat, 2, false);
          pushCollider(-26.2, sz, 0.8, 1.2, 1.6, 0);
        }

        // Elevated timber inspection catwalks strictly clear of live tracks (±6.0)
        for (const pz of [-3.0, 3.0, 9.0] as const) {
          addBox(40.0, 0.16, 1.12, 0, 0.88, pz, mats.weatheredWood, 12, false);
          for (let px = -18.0; px <= 18.0; px += 9.0) {
            addBox(0.22, 0.86, 1.0, px, 0.44, pz, steelMat, 4, false);
          }
        }

        // Brick & Steel Red Line Carhouse Repair Workshop straddling ONLY north storage track (lz = -12.0)
        // South outer wall at lz = -8.8 leaves 1.35m clear space from passing trains on live track lz = -6.0!
        const shopMidX = -6.0;
        const shopLen = 34.0;
        const shopMidZ = -13.0;
        const shopW = 8.4;
        const shopH = 7.4;
        // Closed West back wall & North/South side walls
        addBox(0.85, shopH, shopW, shopMidX - shopLen * 0.5, shopH * 0.5, shopMidZ, mats.darkBrick, 10, true);
        addBox(shopLen, shopH, 0.72, shopMidX, shopH * 0.5, shopMidZ - shopW * 0.5, mats.darkBrick, 12, true);
        addBox(shopLen, shopH, 0.72, shopMidX, shopH * 0.5, shopMidZ + shopW * 0.5, mats.darkBrick, 12, true);
        // Industrial roof + glowing clerestory skylight monitor
        addBox(shopLen + 0.6, 0.45, shopW + 0.8, shopMidX, shopH + 0.2, shopMidZ, mats.tarPaperRoof, 14, true);
        addBox(shopLen - 4.0, 1.35, 3.8, shopMidX, shopH + 1.0, shopMidZ, mats.windowWarmLit, 10, false);
        addBox(shopLen - 3.6, 0.3, 4.2, shopMidX, shopH + 1.75, shopMidZ, steelMat, 10, false);
        // Open East doorway lintel over north storage track lz = -12.0
        addBox(0.85, 2.5, shopW, shopMidX + shopLen * 0.5, shopH - 1.25, shopMidZ, mats.darkBrick, 10, true);
        // Side industrial window bays
        for (let wx = -17.0; wx <= 5.0; wx += 7.5) {
          addBox(4.0, 2.5, 0.84, wx, 4.1, shopMidZ - shopW * 0.5, mats.windowWarmLit, 6, false);
          addBox(4.0, 2.5, 0.84, wx, 4.1, shopMidZ + shopW * 0.5, mats.windowWarmLit, 6, false);
        }
        // Service car inside workshop + spare bogie & wooden parts crates outside open bay
        addParkedRedCar(-8.0, -12.0, railY, true);
        addBox(2.2, 0.55, 1.9, 17.0, 0.44, -12.0, mats.rustedIron, 4, false);
        addBox(1.4, 1.1, 1.4, 19.5, 0.65, -14.8, mats.crateWood, 4, false);
        addBox(1.2, 0.9, 1.2, 21.2, 0.55, -14.6, mats.crateWood, 4, false);
        pushLight(shopMidX + 7.0, 6.2, shopMidZ, 0xffd280, 16, 32);

        pushCollider(shopMidX - shopLen * 0.5, shopMidZ, 0.5, shopW * 0.5, shopH, 0);
        pushCollider(shopMidX, shopMidZ - shopW * 0.5, shopLen * 0.5, 0.42, shopH, 0);
        pushCollider(shopMidX, shopMidZ + shopW * 0.5, shopLen * 0.5, 0.42, shopH, 0);

        // Parked Red Line consists ONLY on storage tracks lz = 0.0 and lz = +12.0 (never blocking ±6.0!)
        addParkedRedCar(-12.0, 0.0, railY, false);
        addParkedRedCar(5.5, 0.0, railY, false);
        addParkedRedCar(-13.0, 12.0, railY, true);
        addParkedRedCar(4.5, 12.0, railY, true);

        // Yard floodlight towers flanking storage yard
        for (const fz of [-21.0, 19.5] as const) {
          addBox(0.48, 11.5, 0.48, 0, 5.75, fz, steelMat, 8, true);
          addBox(0.6, 0.65, 2.4, 0, 11.5, fz, mats.windowWarmLit, 4, false);
          pushLight(0, 11.2, fz * 0.85, 0xffe2a8, 18, 42);
        }
      }

      // Steel perimeter fencing neatly inside the yard (clear of dirt roads & Control Tower)
      for (const fz of [-18.2, 17.5] as const) {
        if (isThroat && fz < 0) continue;
        if (isStorage && fz < 0) continue;
        addBox(GRID_STEP - 4.0, 0.1, 0.1, 0, 1.85, fz, steelMat, 12, false);
        addBox(GRID_STEP - 4.0, 0.1, 0.1, 0, 0.95, fz, steelMat, 12, false);
        for (let px = -32.0; px <= 32.0; px += 6.4) {
          addBox(0.14, 2.0, 0.14, px, 1.0, fz, steelMat, 4, false);
        }
      }
    } else if (isLoop) {
      // (-33, -29): AXIS-ALIGNED 180° SURFACE TURNAROUND BALLOON LOOP BLOCK
      const railY = RED_YARD_SURFACE_RAIL_Y;

      // 1. Short straight lead-in tracks from east seam (lx = +35) to balloon loop join (lx = +24)
      const leadLen = 35.0 - RED_YARD_LOOP_JOIN_LOCAL_X; // 11.0m
      const leadMidX = RED_YARD_LOOP_JOIN_LOCAL_X + leadLen * 0.5; // +29.5m
      addBox(leadLen + 0.1, 0.14, 17.2, leadMidX, 0.07, 0, ballastMat, 10, false);
      for (const tz of [-DIAG_TRACK_V, DIAG_TRACK_V] as const) {
        addBox(leadLen + 0.08, 0.14, 0.1, leadMidX, railY - 0.07, tz - 0.72, railMat, 8, false);
        addBox(leadLen + 0.08, 0.14, 0.1, leadMidX, railY - 0.07, tz + 0.72, railMat, 8, false);
        addBox(
          leadLen + 0.08,
          0.16,
          0.15,
          leadMidX,
          railY - 0.03,
          tz + (tz < 0 ? 1.2 : -1.2),
          mats.subwaySafetyYellow,
          8,
          false
        );
        for (let tx = RED_YARD_LOOP_JOIN_LOCAL_X + 0.7; tx <= 34.4; tx += 1.45) {
          pushTie(tx, railY - 0.14, tz);
        }
      }

      // 2. Continuous C1-continuous 180° surface balloon loop swept directly from evalRedTrackPoint!
      const loopSteps = 64;
      const loopSlices: SweptSlice[] = [];
      const ptScratch = evalRedTrackPoint(0);
      for (let i = 0; i <= loopSteps; i++) {
        const q = RED_NW_Q3 + (i / loopSteps) * RED_YARD_LOOP_LEN;
        evalRedTrackPoint(q, ptScratch);
        // Right-hand normal of heading (tx, tz) is (-tz, tx); note T × U = (-tz, tx) = +N!
        loopSlices.push({
          x: ptScratch.x - cx,
          z: ptScratch.z - cz,
          nx: -ptScratch.tz,
          nz: ptScratch.tx,
          yRail: railY,
          sCenter: 999,
          clearH: 5.0,
        });
      }

      // Curved crushed-stone ballast bed around the 180° loop
      const loopBallastGeo = buildSweptPrismGeometry(
        loopSlices,
        -2.25,
        2.25,
        () => 0.01,
        () => 0.14,
        8
      );
      const loopBallastMesh = new THREE.Mesh(loopBallastGeo, ballastMat);
      loopBallastMesh.receiveShadow = true;
      surfaceGroup.add(loopBallastMesh);

      // Dual curved steel running rails + inner-side safety-yellow live third rail
      for (const railOff of [-0.72, 0.72] as const) {
        const rGeo = buildSweptPrismGeometry(
          loopSlices,
          railOff - 0.05,
          railOff + 0.05,
          () => railY - 0.14,
          () => railY,
          8
        );
        surfaceGroup.add(new THREE.Mesh(rGeo, railMat));
      }
      // Inner side of the balloon loop is always -N (offset -1.20) matching straight leads!
      const thirdGeo = buildSweptPrismGeometry(
        loopSlices,
        -1.28,
        -1.12,
        () => railY - 0.14,
        () => railY + 0.05,
        8
      );
      surfaceGroup.add(new THREE.Mesh(thirdGeo, mats.subwaySafetyYellow));

      // Instanced wooden sleepers spaced evenly along the entire 180° balloon loop
      const tieCount = Math.floor(RED_YARD_LOOP_LEN / 1.35);
      for (let i = 0; i <= tieCount; i++) {
        const q = RED_NW_Q3 + (i / tieCount) * RED_YARD_LOOP_LEN;
        evalRedTrackPoint(q, ptScratch);
        pushTie(
          ptScratch.x - cx,
          railY - 0.14,
          ptScratch.z - cz,
          0,
          Math.atan2(-ptScratch.tz, ptScratch.tx)
        );
      }

      // 3. Loop-center maintenance & relay house inside the grassy loop meadow (well clear of 20m track radius!)
      const loopCenterLocalX = RED_YARD_LOOP_CENTER_WORLD_X - cx; // ~ -3.5m
      addBox(5.6, 3.2, 4.4, loopCenterLocalX, 1.65, 0, mats.darkBrick, 6, true);
      addBox(6.1, 0.34, 4.9, loopCenterLocalX, 3.38, 0, mats.verdigrisCopper, 6, true);
      addBox(5.72, 1.1, 1.6, loopCenterLocalX, 2.0, 0, mats.windowWarmLit, 4, false);
      addBox(1.8, 1.1, 4.52, loopCenterLocalX, 2.0, 0, mats.windowWarmLit, 4, false);
      pushCollider(loopCenterLocalX, 0, 3.0, 2.4, 3.6, 0);

      // Stack of spare timber sleepers & yard signal lamp at loop center
      for (let k = 0; k < 4; k++) {
        addBox(2.4, 0.18, 0.24, loopCenterLocalX + 5.2, 0.14 + k * 0.18, -3.5, mats.weatheredWood, 4, false);
        addBox(2.4, 0.18, 0.24, loopCenterLocalX + 5.2, 0.14 + k * 0.18, -3.15, mats.weatheredWood, 4, false);
      }
      // Loop entrance & exit aspect signals beside east leads
      for (const sgn of [-1, 1] as const) {
        const sz = sgn * 9.2;
        addBox(0.24, 4.2, 0.24, 27.0, 2.1, sz, steelMat, 4, true);
        addBox(0.42, 0.9, 0.42, 27.0, 4.0, sz, steelMat, 2, false);
        addBox(0.46, 0.24, 0.24, 27.0, 4.18, sz, sgn < 0 ? sigAmberMat : sigGreenMat, 2, false);
      }
      // Tall loop floodlight pole in loop center
      addBox(0.38, 10.5, 0.38, loopCenterLocalX - 5.5, 5.25, 0, steelMat, 8, true);
      addBox(0.55, 0.55, 1.8, loopCenterLocalX - 5.5, 10.5, 0, mats.windowWarmLit, 4, false);
      pushLight(loopCenterLocalX, 10.2, 0, 0xffe2a8, 18, 44);
    }

    const bakedParts = bakeGroupToParts(yardGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const bakedGroup = new THREE.Group();
    for (let i = 0; i < bakedParts.length; i++) {
      const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      bakedGroup.add(mesh);
    }
    surfaceGroup.add(bakedGroup);

    if (tieMatrices.length > 0) {
      const tieInst = buildInstancedMeshFromMatrices(tieGeo, mats.weatheredWood, tieMatrices);
      surfaceGroup.add(tieInst);
    }

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, isPortal ? -14 : -2, cz - 38),
      new THREE.Vector3(cx + 38, 16, cz + 38)
    );

    const blockName = isPortal
      ? 'Red Line Tunnel Portal & Ramp'
      : isLoop
      ? 'Red Line Turnaround Loop'
      : 'Red Line Switching Yard';

    return {
      key,
      bx,
      bz,
      kind: 'red_yard',
      name: blockName,
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      hasDiagonalTunnel: isPortal,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      lightAnchors,
    };
  }

  return {
    attachRedLineCurvedTunnel,
    buildRedLineYardBlock,
  };
}
