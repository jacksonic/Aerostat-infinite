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
import { createRealRedLineYardKit } from './subwayTrain';

/**
 * Red Line NW Curved Climbing Tunnel & Axis-Aligned Surface Switching Yard.
 *
 * Block layout:
 * - (-29, -29): Normal country farm/village surface with the 45° curved climbing underground
 *   double-track concrete tunnel attached beneath it (matching (-28, -28)'s diagonal mouth
 *   at (-1995, -1995) and turning smoothly onto orthogonal row bz = -29, z = -2030.0).
 * - (-30, -29): Axis-aligned Single Tunnel Portal & Open-Cut Ramp (rotY = 0).
 * - (-31, -29): Axis-aligned Switching Yard Throat, Smooth Turnouts, Signal Gantry & Control Tower (rotY = 0).
 * - (-32, -29): Axis-aligned Storage Yard, Inspection Catwalks, Real Red Line Consists & Carhouse Workshop (rotY = 0).
 * - (-33, -29): Axis-aligned 180° Surface Turnaround Balloon Loop & Traction Substation (rotY = 0) so Red Line trains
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
 * Builds a watertight swept prism (or trapezoidal ballast prism when topInset > 0) along curve slices.
 * `r0 < r1` are lateral offsets along `(nx, nz)` (+North/NE); `y0Fn`/`y1Fn` give vertical bounds per slice.
 * Basis `(T, U, N)` is right-handed (`T × U = +N`, `N × T = +U`).
 */
function buildSweptPrismGeometry(
  slices: SweptSlice[],
  r0: number,
  r1: number,
  y0Fn: (s: SweptSlice) => number,
  y1Fn: (s: SweptSlice) => number,
  uvScale = 8.0,
  topInset = 0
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
  const r0Top = r0 + topInset;
  const r1Top = r1 - topInset;
  const rW = Math.abs(r1 - r0);
  const rWTop = Math.abs(r1Top - r0Top);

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
    const a0tx = a.x + a.nx * r0Top;
    const a0tz = a.z + a.nz * r0Top;
    const a1tx = a.x + a.nx * r1Top;
    const a1tz = a.z + a.nz * r1Top;

    const b0x = b.x + b.nx * r0;
    const b0z = b.z + b.nz * r0;
    const b1x = b.x + b.nx * r1;
    const b1z = b.z + b.nz * r1;
    const b0tx = b.x + b.nx * r0Top;
    const b0tz = b.z + b.nz * r0Top;
    const b1tx = b.x + b.nx * r1Top;
    const b1tz = b.z + b.nz * r1Top;

    const vW = rW / uvScale;
    const vWTop = rWTop / uvScale;
    const vhA = Math.hypot(ay1 - ay0, topInset) / uvScale;
    const vhB = Math.hypot(by1 - by0, topInset) / uvScale;

    // Top face (+U)
    pushQuad(a0tx, ay1, a0tz, a1tx, ay1, a1tz, b1tx, by1, b1tz, b0tx, by1, b0tz, u0, 0, u0, vWTop, u1, vWTop, u1, 0);
    // Bottom face (-U)
    pushQuad(a0x, ay0, a0z, b0x, by0, b0z, b1x, by0, b1z, a1x, ay0, a1z, u0, 0, u1, 0, u1, vW, u0, vW);
    // Outer face (+N at r1)
    pushQuad(a1x, ay0, a1z, b1x, by0, b1z, b1tx, by1, b1tz, a1tx, ay1, a1tz, u0, 0, u1, 0, u1, vhB, u0, vhA);
    // Inner face (-N at r0)
    pushQuad(a0x, ay0, a0z, a0tx, ay1, a0tz, b0tx, by1, b0tz, b0x, by0, b0z, u0, 0, u0, vhA, u1, vhB, u1, 0);
  }

  // Start cap (-T) & End cap (+T)
  if (slices.length >= 2) {
    const first = slices[0];
    const fy0 = y0Fn(first);
    const fy1 = y1Fn(first);
    pushQuad(
      first.x + first.nx * r0, fy0, first.z + first.nz * r0,
      first.x + first.nx * r1, fy0, first.z + first.nz * r1,
      first.x + first.nx * r1Top, fy1, first.z + first.nz * r1Top,
      first.x + first.nx * r0Top, fy1, first.z + first.nz * r0Top,
      0, 0, rW / uvScale, 0, rW / uvScale, Math.abs(fy1 - fy0) / uvScale, 0, Math.abs(fy1 - fy0) / uvScale
    );
    const last = slices[slices.length - 1];
    const ly0 = y0Fn(last);
    const ly1 = y1Fn(last);
    pushQuad(
      last.x + last.nx * r0, ly0, last.z + last.nz * r0,
      last.x + last.nx * r0Top, ly1, last.z + last.nz * r0Top,
      last.x + last.nx * r1Top, ly1, last.z + last.nz * r1Top,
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
    regTex,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;

  // Shared real Red Line subway model + hollow windowed shadow caster kit
  const realRedTrainKit = createRealRedLineYardKit(mats, regGeo, regMat, regTex, isSoftwareGl);

  const ct = mats.countryTextures;
  const ballastMat = mats.gravelBallast;
  const tieMat = mats.mahoganyWood;
  const railMat = mats.streetcarRailSteel;
  const railBaseMat = mats.rustedIron;
  const thirdRailCoverMat = mats.weatheredWood;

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
  const steelMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.48, metalness: 0.68 })
  );
  const ceramicInsulatorMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.35, metalness: 0.05 })
  );
  const drumBlueMat = regMat(new THREE.MeshLambertMaterial({ color: 0x24405e }));
  const toolRedMat = regMat(new THREE.MeshLambertMaterial({ color: 0x7c2119 }));
  const pitDarkMat = regMat(new THREE.MeshLambertMaterial({ color: 0x0d0e10 }));
  const targetWhiteMat = regMat(new THREE.MeshLambertMaterial({ color: 0xe6e1d5 }));
  const shopSignMat = mats.createSubwaySignMaterial('IRT RED LINE · CAR REPAIR SHOP');
  const sigGreenMat = regMat(new THREE.MeshBasicMaterial({ color: 0x4aff78 }));
  const sigRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  const sigAmberMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffbe3b }));

  const tieGeo = regGeo(new THREE.BoxGeometry(0.26, 0.09, 2.30));
  const dirtPlaneGeo = regGeo(new THREE.PlaneGeometry(GRID_STEP, GRID_STEP));
  dirtPlaneGeo.rotateX(-Math.PI / 2);
  const centerColGeo = regGeo(new THREE.BoxGeometry(0.42, 5.8, 0.42));
  const sconceShadeGeo = regGeo(new THREE.BoxGeometry(0.32, 0.16, 0.24));
  const sconceBulbGeo = regGeo(new THREE.BoxGeometry(0.18, 0.14, 0.16));
  const drumGeo = regGeo(new THREE.CylinderGeometry(0.30, 0.30, 0.92, 10));
  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.36, 0.36, 0.13, 14).rotateX(Math.PI / 2));
  const axleGeo = regGeo(new THREE.CylinderGeometry(0.075, 0.075, 1.66, 8).rotateX(Math.PI / 2));

  /**
   * Builds curved double-track underground tunnel geometry (walls, ceiling, trackbed, rails,
   * covered third rails, creosote ties, center columns, and warm wall sconces) over a slice array.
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

    // Dual track steel running rails + authentic rusted-iron third rail with timber protection coverboard
    for (const trackOffset of [DIAG_TRACK_V, -DIAG_TRACK_V] as const) {
      for (const railHalf of [-0.72, 0.72] as const) {
        const baseGeo = buildSweptPrismGeometry(
          slices,
          trackOffset + railHalf - 0.08,
          trackOffset + railHalf + 0.08,
          (s) => s.yRail - 0.115,
          (s) => s.yRail - 0.085,
          8
        );
        targetGroup.add(new THREE.Mesh(baseGeo, railBaseMat));
        const rGeo = buildSweptPrismGeometry(
          slices,
          trackOffset + railHalf - 0.05,
          trackOffset + railHalf + 0.05,
          (s) => s.yRail - 0.095,
          (s) => s.yRail,
          8
        );
        targetGroup.add(new THREE.Mesh(rGeo, railMat));
      }
      // Covered third rail on center-facing side of each track (iron conductor + timber coverboard)
      const thirdR = trackOffset + (trackOffset > 0 ? -1.18 : 1.18);
      const thirdRailGeo = buildSweptPrismGeometry(
        slices,
        thirdR - 0.045,
        thirdR + 0.045,
        (s) => s.yRail - 0.08,
        (s) => s.yRail + 0.03,
        8
      );
      targetGroup.add(new THREE.Mesh(thirdRailGeo, railBaseMat));
      const coverGeo = buildSweptPrismGeometry(
        slices,
        thirdR - 0.09,
        thirdR + 0.09,
        (s) => s.yRail + 0.06,
        (s) => s.yRail + 0.105,
        8
      );
      targetGroup.add(new THREE.Mesh(coverGeo, thirdRailCoverMat));
    }

    // Creosote wooden sleepers, center rusted-iron I-beam columns, and brass wall sconces along the curve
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

      const tieStep = 0.95;
      let d = tieStep - distSinceTie;
      while (d <= segLen) {
        const f = d / segLen;
        const mx = THREE.MathUtils.lerp(a.x, b.x, f);
        const mz = THREE.MathUtils.lerp(a.z, b.z, f);
        const mnx = THREE.MathUtils.lerp(a.nx, b.nx, f);
        const mnz = THREE.MathUtils.lerp(a.nz, b.nz, f);
        const my = THREE.MathUtils.lerp(a.yRail, b.yRail, f) - 0.135;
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
      const tieInst = buildInstancedMeshFromMatrices(tieGeo, tieMat, tieMats);
      tieInst.receiveShadow = true;
      targetGroup.add(tieInst);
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
   * - (-32, -29): Storage Yard, Real Red Line Consists & Carhouse Repair Workshop
   * - (-33, -29): 180° Surface Turnaround Balloon Loop & Traction Substation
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
    const pushTie = (lx: number, y: number, lz: number, pitch = 0, yaw = 0, scaleZ = 1) => {
      _yardDummy.position.set(lx, y, lz);
      _yardDummy.rotation.set(0, yaw, pitch);
      _yardDummy.scale.set(1, 1, scaleZ);
      _yardDummy.updateMatrix();
      tieMatrices.push(_yardDummy.matrix.clone());
    };

    /** Adds a straight horizontal track run (iron base flanges + steel rail heads + creosote ties). */
    const addStraightTrack = (
      xMin: number,
      xMax: number,
      tz: number,
      railY: number,
      tieStep = 0.88
    ) => {
      const len = xMax - xMin;
      if (len <= 0.05) return;
      const midX = 0.5 * (xMin + xMax);
      for (const railOff of [-0.72, 0.72] as const) {
        // Dark rusted-iron rail base / continuous tie plate flange
        addBox(len, 0.03, 0.16, midX, railY - 0.10, tz + railOff, railBaseMat, 8, false);
        // Steel running rail head resting squarely on top of the ties (top at exact railY)
        addBox(len, 0.095, 0.095, midX, railY - 0.0475, tz + railOff, railMat, 8, false);
      }
      for (let tx = xMin + tieStep * 0.5; tx <= xMax - tieStep * 0.35; tx += tieStep) {
        pushTie(tx, railY - 0.135, tz);
      }
    };

    /**
     * Adds authentic 1930s IRT/subway covered third rail: rusted-iron conductor rail, porcelain
     * insulator blocks & iron support brackets, wooden protection coverboard, and optional yellow end-ramps.
     */
    const addCoveredThirdRail = (
      xMin: number,
      xMax: number,
      railZ: number,
      railY: number,
      rampWest = false,
      rampEast = false
    ) => {
      const len = xMax - xMin;
      if (len <= 0.4) return;
      const midX = 0.5 * (xMin + xMax);
      // Steel/iron live conductor rail
      addBox(len, 0.10, 0.08, midX, railY - 0.02, railZ, railBaseMat, 8, false);
      // Elevated weathered timber protection coverboard
      addBox(len, 0.045, 0.18, midX, railY + 0.085, railZ, thirdRailCoverMat, 8, false);
      // Periodic insulator pots & coverboard support brackets
      const bracketStep = 3.6;
      for (let bxPos = xMin + 1.2; bxPos <= xMax - 1.0; bxPos += bracketStep) {
        addBox(0.14, 0.09, 0.14, bxPos, railY - 0.105, railZ, ceramicInsulatorMat, 2, false);
        addBox(0.08, 0.16, 0.06, bxPos, railY + 0.01, railZ + 0.08, railBaseMat, 2, false);
      }
      // Small safety-yellow tapered end-ramps ONLY at switch gaps
      if (rampWest) {
        addBox(0.48, 0.055, 0.14, xMin - 0.20, railY + 0.04, railZ, mats.subwaySafetyYellow, 2, false, 0, 0.22);
      }
      if (rampEast) {
        addBox(0.48, 0.055, 0.14, xMax + 0.20, railY + 0.04, railZ, mats.subwaySafetyYellow, 2, false, 0, -0.22);
      }
    };

    /** Adds a detailed cast-iron harp switch stand with target vane, throw lever, and switch lamp. */
    const addHarpSwitchStand = (lx: number, lz: number, baseY: number, greenAspect = false) => {
      addBox(0.44, 0.14, 0.44, lx, baseY + 0.07, lz, mats.sootConcrete, 2, false);
      addBox(0.28, 0.24, 0.28, lx, baseY + 0.24, lz, steelMat, 2, true);
      addBox(0.075, 1.08, 0.075, lx, baseY + 0.80, lz, steelMat, 2, true);
      // Weighted throw lever arm
      addBox(0.06, 0.48, 0.06, lx + 0.14, baseY + 0.42, lz, mats.rustedIron, 2, false, 0, -0.52);
      // Painted red/white diamond target vanes
      addBox(0.04, 0.28, 0.30, lx, baseY + 1.02, lz, toolRedMat, 2, false);
      addBox(0.28, 0.28, 0.04, lx, baseY + 1.02, lz, targetWhiteMat, 2, false);
      // Top switch lantern
      addBox(0.16, 0.18, 0.16, lx, baseY + 1.38, lz, steelMat, 2, false);
      addBox(0.18, 0.10, 0.10, lx, baseY + 1.38, lz, greenAspect ? sigGreenMat : sigAmberMat, 2, false);
    };

    /** Adds a hooded double-faced signal head mounted on a mast or gantry. */
    const addSignalHead = (
      lx: number,
      y: number,
      lz: number,
      topMat: THREE.Material,
      botMat: THREE.Material,
      castShadow = false
    ) => {
      addBox(0.44, 1.12, 0.46, lx, y, lz, steelMat, 4, castShadow);
      addBox(0.48, 0.24, 0.24, lx, y + 0.24, lz, topMat, 2, false);
      addBox(0.48, 0.24, 0.24, lx, y - 0.24, lz, botMat, 2, false);
      // Metal hood visors on both east and west faces
      for (const sgn of [-1, 1] as const) {
        addBox(0.26, 0.04, 0.30, lx + sgn * 0.32, y + 0.38, lz, steelMat, 2, false);
        addBox(0.26, 0.04, 0.30, lx + sgn * 0.32, y - 0.10, lz, steelMat, 2, false);
      }
    };

    /** Adds a wayside cast-iron electrical relay cabinet with concrete pad & shadow caster. */
    const addRelayCabinet = (lx: number, lz: number, baseY = 0.10) => {
      addBox(1.18, 0.16, 0.78, lx, baseY + 0.08, lz, mats.sootConcrete, 4, false);
      addBox(1.02, 1.56, 0.62, lx, baseY + 0.94, lz, steelMat, 4, true);
      addBox(1.10, 0.08, 0.70, lx, baseY + 1.74, lz, mats.rustedIron, 4, false);
      addBox(0.06, 0.42, 0.06, lx, baseY + 0.96, lz + 0.33, mats.agedBrass, 2, false);
      pushCollider(lx, lz, 0.62, 0.42, baseY + 1.8, baseY);
    };

    /** Adds a stack of weathered spare railroad ties with shadow caster. */
    const addTieStack = (lx: number, lz: number, baseY = 0.06, tiers = 4) => {
      for (let k = 0; k < tiers; k++) {
        for (let r = 0; r < 3; r++) {
          addBox(2.35, 0.14, 0.24, lx, baseY + 0.07 + k * 0.145, lz + (r - 1) * 0.29, tieMat, 4, false);
        }
      }
      pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, baseY + tiers * 0.072, lz, 2.35, tiers * 0.145, 0.90);
      pushCollider(lx, lz, 1.22, 0.48, baseY + tiers * 0.15, baseY);
    };

    /** Adds an authentic real Red Line subway consist using the exact running Red Line model + windowed shadow casters. */
    const addRealParkedRedConsist = (
      lxCenter: number,
      lzTrack: number,
      carCount: 1 | 2 | 3 | 4,
      baseY = RED_YARD_SURFACE_RAIL_Y,
      lit = true,
      yaw = 0,
      openDoorSide: -1 | 0 | 1 = 0
    ) => {
      const consist = realRedTrainKit.createParkedConsist(carCount, lit, openDoorSide);
      consist.position.set(lxCenter, baseY, lzTrack);
      consist.rotation.y = yaw;
      surfaceGroup.add(consist);

      realRedTrainKit.pushConsistCasters(
        staticCasters,
        cx,
        cz,
        lxCenter,
        baseY,
        lzTrack,
        carCount,
        yaw,
        openDoorSide
      );

      const halfLen = realRedTrainKit.getConsistLength(carCount) * 0.5;
      pushCollider(lxCenter, lzTrack, halfLen, 1.52, baseY + 4.15, baseY);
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
      addBox(GRID_STEP, 0.08, 6.0, 0, -0.04, -32.0, dirtRoadMat, 12, false);
      addBox(GRID_STEP, 0.08, 6.0, 0, -0.04, 32.0, dirtRoadMat, 12, false);
      addBox(6.0, 0.08, 58.0, 32.0, -0.04, 0, dirtRoadMat, 12, false);
      addBox(64.0, 0.09, 18.8, -3.0, 0.0, -19.6, yardGrassMat, 14, false);
      addBox(64.0, 0.09, 18.8, -3.0, 0.0, 19.6, yardGrassMat, 14, false);
      const coverW = 29.0 - portalLocalX;
      addBox(coverW, 0.09, 20.4, portalLocalX + coverW * 0.5, 0.0, 0, yardGrassMat, 14, false);
    }

    if (isPortal) {
      // 1. Subterranean curved-to-straight tunnel east of the single portal headwall (lx in [+19, +35])
      const subSlices = sampleCurvedTunnelSlices(
        RED_NW_CURVE_SEAM_THETA - 0.004,
        Math.PI / 4,
        10,
        cx,
        cz
      );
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
      const headwallTopY = 2.35;
      const lintelH = headwallTopY - lintelBotY;
      // Overhead lintel spanning full double-track opening (lz in [-10.6, +10.6])
      addBox(2.2, lintelH, 21.4, portalLocalX + 0.6, lintelBotY + lintelH * 0.5, 0, mats.sootConcrete, 10, true);
      addBox(2.6, 0.36, 22.0, portalLocalX + 0.6, headwallTopY + 0.18, 0, mats.limestone, 10, true);
      // Stepped Art Deco parapet crown above the center keystone
      addBox(2.3, 0.72, 9.2, portalLocalX + 0.6, headwallTopY + 0.52, 0, mats.sootConcrete, 8, true);
      addBox(2.55, 0.24, 9.6, portalLocalX + 0.6, headwallTopY + 0.94, 0, mats.limestone, 8, true);
      // Side portal pilasters & wing buttresses
      const pilasterH = headwallTopY - (portalRailY - 0.4);
      for (const sgn of [-1, 1] as const) {
        addBox(2.5, pilasterH, 1.5, portalLocalX + 0.6, portalRailY - 0.4 + pilasterH * 0.5, sgn * 9.95, mats.sootConcrete, 8, true);
        addBox(2.75, 0.36, 1.8, portalLocalX + 0.6, headwallTopY + 0.36, sgn * 9.95, mats.limestone, 6, true);
        // Sloped concrete wing buttress flanking the portal into the grass embankment
        addBox(3.4, 2.2, 0.85, portalLocalX + 0.8, 1.15, sgn * 11.4, mats.sootConcrete, 8, true);
        addBox(3.6, 0.22, 1.02, portalLocalX + 0.8, 2.32, sgn * 11.4, mats.limestone, 6, false);
      }
      // Art Deco crimson & brass Red Line portal keystone plaque
      addBox(0.28, 0.78, 6.8, portalLocalX - 0.58, headwallTopY - 0.62, 0, mats.velvetCrimson, 6, false);
      addBox(0.32, 0.12, 7.0, portalLocalX - 0.58, headwallTopY - 0.20, 0, mats.agedBrass, 6, false);
      addBox(0.32, 0.12, 7.0, portalLocalX - 0.58, headwallTopY - 1.04, 0, mats.agedBrass, 6, false);
      // Hooded portal aspect signals over outbound north track (lz = -6) & inbound south track (lz = +6)
      addSignalHead(portalLocalX - 0.72, lintelBotY + 0.62, -DIAG_TRACK_V, sigGreenMat, sigAmberMat, true);
      addSignalHead(portalLocalX - 0.72, lintelBotY + 0.62, DIAG_TRACK_V, sigAmberMat, sigRedMat, true);
      pushLight(portalLocalX - 2.5, lintelBotY + 0.25, 0, 0xffd284, 15, 30);

      // 3. Smooth 24-Segment Axis-Aligned Open-Cut Concrete Ramp Trench (lx from +19.0 down to -35.0)
      //    NO horizontal cross-beams across the ramp — open cleanly to the sky!
      const segs = 24;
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
        const pitch = Math.atan2(yRailA - yRailB, segLenX);
        const slopeLen = Math.hypot(segLenX, yRailA - yRailB);

        // Sloped crushed-stone railway ballast trackbed
        addBox(slopeLen + 0.14, 0.34, 19.6, xm, yRailM - 0.33, 0, ballastMat, 12, false, 0, pitch);

        // Dual running tracks (lz = -6.0 Outbound West, lz = +6.0 Inbound East)
        for (const tz of [-DIAG_TRACK_V, DIAG_TRACK_V] as const) {
          for (const railOff of [-0.72, 0.72] as const) {
            addBox(slopeLen + 0.10, 0.03, 0.16, xm, yRailM - 0.10, tz + railOff, railBaseMat, 8, false, 0, pitch);
            addBox(slopeLen + 0.10, 0.095, 0.095, xm, yRailM - 0.0475, tz + railOff, railMat, 8, false, 0, pitch);
          }
          // Authentic covered third rail (iron conductor rail + weathered wood coverboard)
          const thirdZ = tz + (tz < 0 ? 1.18 : -1.18);
          addBox(slopeLen + 0.08, 0.10, 0.08, xm, yRailM - 0.02, thirdZ, railBaseMat, 8, false, 0, pitch);
          addBox(slopeLen + 0.08, 0.045, 0.18, xm, yRailM + 0.085, thirdZ, thirdRailCoverMat, 8, false, 0, pitch);

          // Dense creosote wooden ties (~0.90m spacing)
          const subTies = 3;
          for (let s = 0; s < subTies; s++) {
            const frac = (s + 0.5) / subTies;
            pushTie(
              THREE.MathUtils.lerp(xa, xb, frac),
              THREE.MathUtils.lerp(yRailA, yRailB, frac) - 0.135,
              tz,
              pitch
            );
          }
        }

        // Stepped concrete retaining walls & riveted guardrails along trench rim (cast shadows down into the ramp!)
        const minTrackY = Math.min(yRailA, yRailB) - 0.25;
        if (minTrackY < -0.05) {
          const wallH = Math.max(0.55, 0.42 - minTrackY);
          const castWallShadow = i % 2 === 0;
          for (const sgn of [-1, 1] as const) {
            addBox(segLenX + 0.10, wallH, 0.74, xm, 0.42 - wallH * 0.5, sgn * 10.0, mats.sootConcrete, 10, castWallShadow);
            addBox(segLenX + 0.10, 0.18, 0.96, xm, 0.50, sgn * 10.0, mats.limestone, 10, false);
            addBox(segLenX + 0.10, 0.075, 0.075, xm, 1.38, sgn * 10.0, steelMat, 6, false);
            addBox(segLenX + 0.10, 0.06, 0.06, xm, 0.94, sgn * 10.0, steelMat, 6, false);
            if (i % 2 === 0) {
              addBox(0.10, 0.88, 0.10, xa, 0.94, sgn * 10.0, steelMat, 4, false);
            }
          }
        }
      }

      // Smooth ballast widening apron where the ramp exits west into the switching yard throat (lx in [-35, -24])
      addBox(11.2, 0.11, 25.0, -29.4, 0.055, 0, ballastMat, 12, false);

      // Wayside details along ramp embankments: concrete cable trough, relay cabinet, & twin gooseneck yard lamps
      addBox(46.0, 0.22, 0.42, -5.0, 0.15, -11.4, mats.sootConcrete, 10, false);
      addRelayCabinet(-10.0, -13.2, 0.04);
      addTieStack(-22.0, 14.5, 0.04, 3);
      for (const [lxLamp, lzLamp] of [[-12.0, -11.6], [8.0, 11.6], [-24.0, 11.6]] as const) {
        addBox(0.20, 5.2, 0.20, lxLamp, 2.6, lzLamp, steelMat, 4, true);
        addBox(0.14, 0.14, 1.4, lxLamp, 5.15, lzLamp - Math.sign(lzLamp) * 0.65, steelMat, 2, false);
        addBox(0.42, 0.20, 0.42, lxLamp, 5.02, lzLamp - Math.sign(lzLamp) * 1.25, mats.windowWarmLit, 2, false);
      }
      pushLight(-12.0, 4.9, -10.5, 0xffd284, 12, 26);
      pushLight(8.0, 4.9, 10.5, 0xffd284, 12, 26);

      // Retaining wall rim colliders along the deep ramp cut
      pushCollider(-3.0, -10.05, 22.0, 0.45, 2.0, -1.0);
      pushCollider(-3.0, 10.05, 22.0, 0.45, 2.0, -1.0);
      pushCollider(portalLocalX + 0.6, 0, 1.3, 10.6, headwallTopY + 1.1, lintelBotY);
    } else if (isThroat || isStorage) {
      // AXIS-ALIGNED SURFACE SWITCHING YARD (-31, -29) & (-32, -29)
      const railY = RED_YARD_SURFACE_RAIL_Y;
      // Wide crushed-stone railway ballast bed with gentle outer gravel shoulders
      addBox(GRID_STEP, 0.11, 32.8, 0, 0.055, 0, ballastMat, 14, false);
      for (const sgn of [-1, 1] as const) {
        addBox(GRID_STEP, 0.06, 1.4, 0, 0.03, sgn * 17.0, ballastMat, 10, false);
      }

      // 1. Live Mainline Loop Leads (lz = -6.0 Outbound West, lz = +6.0 Inbound East):
      //    ALWAYS 100% continuous and obstacle-free across the entire yard!
      for (const tz of [-DIAG_TRACK_V, DIAG_TRACK_V] as const) {
        addStraightTrack(-35.0, 35.0, tz, railY, 0.88);
        const thirdZ = tz + (tz < 0 ? 1.18 : -1.18);
        if (isThroat) {
          // Gap third rail cleanly across the switch turnout ladder (x in [+1.5, +32.5]) so it never clips turnouts!
          addCoveredThirdRail(-35.0, 1.2, thirdZ, railY, false, true);
          addCoveredThirdRail(32.8, 35.0, thirdZ, railY, true, false);
        } else {
          addCoveredThirdRail(-35.0, 35.0, thirdZ, railY);
        }
      }

      if (isThroat) {
        // 2. Storage Sidings on Throat Block (-31, -29):
        //    Each siding starts EXACTLY where its smooth curved turnout joins — ZERO protruding dead stubs!
        addStraightTrack(-35.0, 6.0, -12.0, railY, 0.88);
        addCoveredThirdRail(-35.0, 4.4, -12.0 + 1.18, railY, false, true);

        addStraightTrack(-35.0, 2.0, 0.0, railY, 0.88);
        addCoveredThirdRail(-35.0, 0.4, 0.0 + 1.18, railY, false, true);

        addStraightTrack(-35.0, 6.0, 12.0, railY, 0.88);
        addCoveredThirdRail(-35.0, 4.4, 12.0 - 1.18, railY, false, true);

        // 3. Smooth Cosine S-Curve Turnout Switches (with curved steel rails, iron bases, ties, guard rails & harp stands!)
        const addSmoothTurnout = (
          xStartT: number,
          zStartT: number,
          xEndT: number,
          zEndT: number,
          greenStand: boolean
        ) => {
          const steps = 16;
          const pts: Array<{ x: number; z: number }> = [];
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const x = THREE.MathUtils.lerp(xStartT, xEndT, t);
            const s = 0.5 - 0.5 * Math.cos(Math.PI * t);
            const z = THREE.MathUtils.lerp(zStartT, zEndT, s);
            pts.push({ x, z });
          }

          let tieAccum = 0.45;
          for (let i = 0; i < steps; i++) {
            const a = pts[i];
            const b = pts[i + 1];
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const segLen = Math.hypot(dx, dz);
            if (segLen < 0.02) continue;
            const yaw = Math.atan2(-dz, dx);
            const nx = -dz / segLen;
            const nz = dx / segLen;
            const xm = 0.5 * (a.x + b.x);
            const zm = 0.5 * (a.z + b.z);

            for (const railOff of [-0.72, 0.72] as const) {
              addBox(segLen + 0.08, 0.03, 0.16, xm + nx * railOff, railY - 0.10, zm + nz * railOff, railBaseMat, 6, false, yaw);
              addBox(segLen + 0.08, 0.095, 0.095, xm + nx * railOff, railY - 0.0475, zm + nz * railOff, railMat, 6, false, yaw);
            }

            // Wooden switch ties along the curve (wider frog ties near start & end!)
            tieAccum += segLen;
            while (tieAccum >= 0.90) {
              tieAccum -= 0.90;
              const frac = THREE.MathUtils.clamp(1 - tieAccum / segLen, 0, 1);
              const px = a.x + dx * frac;
              const pz = a.z + dz * frac;
              const nearFrog = i < 3 || i > steps - 4;
              pushTie(px, railY - 0.135, pz, 0, yaw, nearFrog ? 1.18 : 1.0);
            }
          }

          // Steel guard rail opposite the switch frog on the mainline side
          const dirSign = Math.sign(zEndT - zStartT);
          const guardX = xStartT - 4.2;
          const guardZ = zStartT - dirSign * 0.56;
          addBox(3.4, 0.09, 0.065, guardX, railY - 0.045, guardZ, railBaseMat, 4, false);

          // Cast-iron harp switch stand beside the switch points (clear of track gauge!)
          const standZ = zStartT + dirSign * 2.15;
          addHarpSwitchStand(xStartT - 1.2, standZ, 0.11, greenStand);
        };

        addSmoothTurnout(32.0, -6.0, 6.0, -12.0, true);
        addSmoothTurnout(26.0, -6.0, 2.0, 0.0, false);
        addSmoothTurnout(26.0, 6.0, 2.0, 0.0, false);
        addSmoothTurnout(32.0, 6.0, 6.0, 12.0, true);

        // 4. Riveted Steel Lattice Overhead Signal Gantry spanning all 5 tracks at lx = +14.0 (clear height 6.1m)
        for (const gz of [-16.4, 16.4] as const) {
          // Concrete footing + twin steel leg columns with diagonal cross-bracing
          addBox(1.5, 0.65, 1.5, 14.0, 0.325, gz, mats.sootConcrete, 4, true);
          addBox(0.32, 7.2, 0.32, 13.6, 3.8, gz, steelMat, 6, true);
          addBox(0.32, 7.2, 0.32, 14.4, 3.8, gz, steelMat, 6, true);
          for (let hy = 1.4; hy <= 6.2; hy += 1.6) {
            addBox(0.95, 0.14, 0.18, 14.0, hy, gz, steelMat, 4, false);
          }
        }
        // Overhead box-truss bridge chords, cross-struts & upper maintenance catwalk with railing
        addBox(1.15, 0.28, 33.8, 14.0, 6.55, 0, steelMat, 12, true);
        addBox(1.15, 0.24, 33.8, 14.0, 7.55, 0, steelMat, 12, true);
        addBox(0.95, 0.08, 32.8, 14.0, 6.72, 0, mats.weatheredWood, 12, false);
        for (let bzPos = -15.0; bzPos <= 15.0; bzPos += 3.0) {
          addBox(0.18, 1.05, 0.18, 13.52, 7.05, bzPos, steelMat, 4, false);
          addBox(0.18, 1.05, 0.18, 14.48, 7.05, bzPos, steelMat, 4, false);
        }
        for (let i = 0; i < RED_YARD_TRACK_ZS.length; i++) {
          const sz = RED_YARD_TRACK_ZS[i];
          const isLive = Math.abs(sz) === DIAG_TRACK_V;
          addSignalHead(14.0, 5.75, sz, isLive ? sigGreenMat : sigRedMat, sigAmberMat, true);
        }
        pushLight(14.0, 6.3, 0, 0xffd284, 16, 36);

        // 5. Detailed 2-Story Brick & Copper Yardmaster Control Tower (north side, lx=+18, lz=-22.5)
        const twX = 18.0;
        const twZ = -22.5;
        // Concrete foundation & brick lower story with recessed ground windows
        addBox(7.2, 0.45, 5.8, twX, 0.225, twZ, mats.sootConcrete, 8, true);
        addBox(6.8, 4.4, 5.4, twX, 2.60, twZ, mats.darkBrick, 8, true);
        addBox(7.25, 0.30, 5.85, twX, 4.92, twZ, mats.limestone, 8, true);
        // Ground-floor dark brick pilasters & warm office windows
        for (const wxOff of [-1.8, 1.8]) {
          addBox(1.25, 1.65, 5.50, twX + wxOff, 2.65, twZ, mats.windowWarmLit, 4, false);
          addBox(1.42, 0.16, 5.58, twX + wxOff, 1.76, twZ, mats.limestone, 4, false);
        }
        // Upper glazed interlocking bay with corner steel mullions, sill & interior lever-frame silhouette
        addBox(6.6, 0.28, 5.2, twX, 5.20, twZ, steelMat, 8, true);
        addBox(6.2, 2.35, 4.8, twX, 6.45, twZ, mats.windowWarmLit, 8, false);
        // Steel corner & center mullions (casting solid upper-cab shadows!)
        for (const sx of [-3.18, 0, 3.18]) {
          for (const sz of [-2.48, 2.48]) {
            addBox(0.28, 2.48, 0.28, twX + sx, 6.46, twZ + sz, steelMat, 4, true);
          }
        }
        addBox(0.28, 2.48, 0.28, twX - 3.18, 6.46, twZ, steelMat, 4, true);
        addBox(0.28, 2.48, 0.28, twX + 3.18, 6.46, twZ, steelMat, 4, true);
        // Interior interlocking lever bank silhouette
        addBox(3.6, 1.15, 0.72, twX, 5.85, twZ + 0.9, steelMat, 4, false);
        // Overhanging verdigris copper hipped roof + upper cap + lightning finial
        addBox(8.2, 0.36, 6.8, twX, 7.82, twZ, mats.verdigrisCopper, 8, true);
        addBox(6.8, 0.68, 5.4, twX, 8.32, twZ, mats.verdigrisCopper, 8, true);
        addBox(4.8, 0.56, 3.4, twX, 8.90, twZ, mats.verdigrisCopper, 6, true);
        addBox(0.14, 1.2, 0.14, twX, 9.65, twZ, mats.agedBrass, 2, false);
        // Exterior steel staircase & landing on the west side of the control tower (ascending East onto landing)
        addBox(1.5, 0.18, 2.4, twX - 4.15, 4.85, twZ, steelMat, 4, true);
        addBox(0.18, 4.8, 0.18, twX - 4.82, 2.4, twZ - 1.1, steelMat, 4, true);
        addBox(0.18, 4.8, 0.18, twX - 4.82, 2.4, twZ + 1.1, steelMat, 4, true);
        for (let st = 0; st < 9; st++) {
          const frac = (st + 0.5) / 9;
          addBox(0.46, 0.12, 1.12, twX - 7.85 + frac * 3.1, 0.25 + frac * 4.50, twZ + 0.55, steelMat, 2, false);
        }
        pushStaticBoxCaster(staticCasters, cx, cz, 0, twX - 6.3, 2.5, twZ + 0.55, 3.6, 0.34, 1.12, 0, 0, 0.96);
        pushCollider(twX, twZ, 3.8, 3.0, 9.4, 0);
        pushLight(twX, 6.4, twZ + 3.4, 0xffd07a, 14, 30);

        // 6. Real Parked 2-Car Red Line Consist stabled on west half of south throat siding (lz = +12.0)
        addRealParkedRedConsist(-18.5, 12.0, 2, railY, false, 0);

        // Wayside relay boxes & tie storage flanking the throat
        addRelayCabinet(-4.0, -18.8, 0.06);
        addRelayCabinet(25.0, 18.4, 0.06);
        addTieStack(-18.0, -21.0, 0.04, 4);
      }

      if (isStorage) {
        // 2. Parallel Dead-End Storage Sidings (-12.0, 0.0, +12.0) running from buffer stops at x=-26.5 to +35.0
        for (const sz of [-12.0, 0.0, 12.0] as const) {
          addStraightTrack(-26.5, 35.0, sz, railY, 0.88);
          if (sz === -12.0) {
            // Workshop track: gap third rail cleanly inside the repair shop bay (-23..+11) for crew safety!
            addCoveredThirdRail(11.6, 35.0, sz + 1.18, railY, true, false);
          } else {
            const thirdOff = sz === 12.0 ? -1.18 : 1.18;
            addCoveredThirdRail(-25.4, 35.0, sz + thirdOff, railY, true, false);
          }
        }

        // 3. Heavy Steel & Timber Buffer Stops ONLY on dead-end storage sidings (-12, 0, +12) at lx = -26.2
        for (const sz of [-12.0, 0.0, 12.0] as const) {
          addBox(1.2, 1.28, 2.28, -26.2, 0.74, sz, steelMat, 4, true);
          addBox(1.5, 0.24, 0.24, -26.8, 0.65, sz - 0.82, steelMat, 4, false, 0, 0.62);
          addBox(1.5, 0.24, 0.24, -26.8, 0.65, sz + 0.82, steelMat, 4, false, 0, 0.62);
          addBox(0.36, 0.44, 2.45, -25.55, 1.04, sz, tieMat, 4, true);
          addBox(0.22, 0.30, 0.22, -25.5, 1.50, sz, steelMat, 2, false);
          addBox(0.26, 0.16, 0.16, -25.48, 1.54, sz, sigRedMat, 2, false);
          pushCollider(-26.2, sz, 0.85, 1.25, 1.65, 0);
        }

        // 4. Elevated Timber Inspection Catwalks strictly clear of live tracks (±6.0) + end access stairs + shadows
        for (const pz of [-3.0, 3.0, 9.0] as const) {
          addBox(40.0, 0.16, 1.12, 0, 0.87, pz, mats.weatheredWood, 12, true);
          // Safety-yellow edge stripes along both edges of the catwalk
          addBox(40.0, 0.03, 0.08, 0, 0.96, pz - 0.50, mats.subwaySafetyYellow, 8, false);
          addBox(40.0, 0.03, 0.08, 0, 0.96, pz + 0.50, mats.subwaySafetyYellow, 8, false);
          for (let px = -18.0; px <= 18.0; px += 6.0) {
            addBox(0.20, 0.82, 0.96, px, 0.44, pz, steelMat, 4, true);
          }
          // Timber access steps at west & east ends of each catwalk
          for (const endSgn of [-1, 1] as const) {
            for (let st = 0; st < 3; st++) {
              addBox(0.36, 0.14, 1.08, endSgn * (20.22 + st * 0.34), 0.72 - st * 0.24, pz, mats.weatheredWood, 4, false);
            }
          }
        }

        // 5. Detailed Brick & Steel Red Line Carhouse Repair Workshop straddling north storage track (lz = -12.0)
        //    South outer wall at lz = -8.8 leaves 1.35m clear space from passing trains on live track lz = -6.0!
        const shopMidX = -6.0;
        const shopLen = 34.0;
        const shopMidZ = -13.0;
        const shopW = 8.4;
        const shopH = 7.4;
        // Dark concrete inspection pit recessed between the rails inside the workshop
        addBox(shopLen - 4.0, 0.04, 1.32, shopMidX, 0.12, -12.0, pitDarkMat, 8, false);
        // Concrete workshop floor aprons flanking the track inside the shed
        addBox(shopLen - 0.8, 0.12, 2.2, shopMidX, 0.14, shopMidZ - 2.9, mats.sootConcrete, 10, false);
        addBox(shopLen - 0.8, 0.12, 1.7, shopMidX, 0.14, shopMidZ + 3.05, mats.sootConcrete, 10, false);

        // Closed West back wall & North/South side brick walls with exterior brick pilasters & limestone coping
        addBox(0.85, shopH, shopW, shopMidX - shopLen * 0.5, shopH * 0.5, shopMidZ, mats.darkBrick, 10, true);
        addBox(shopLen, shopH, 0.72, shopMidX, shopH * 0.5, shopMidZ - shopW * 0.5, mats.darkBrick, 12, true);
        addBox(shopLen, shopH, 0.72, shopMidX, shopH * 0.5, shopMidZ + shopW * 0.5, mats.darkBrick, 12, true);
        // Limestone parapet coping around roof perimeter
        addBox(shopLen + 0.4, 0.24, 0.92, shopMidX, shopH + 0.52, shopMidZ - shopW * 0.5, mats.limestone, 10, false);
        addBox(shopLen + 0.4, 0.24, 0.92, shopMidX, shopH + 0.52, shopMidZ + shopW * 0.5, mats.limestone, 10, false);
        addBox(1.05, 0.24, shopW + 0.4, shopMidX - shopLen * 0.5, shopH + 0.52, shopMidZ, mats.limestone, 10, false);
        addBox(1.05, 0.24, shopW + 0.4, shopMidX + shopLen * 0.5, shopH + 0.52, shopMidZ, mats.limestone, 10, false);
        // Exterior brick buttress pilasters along north & south walls
        for (let px = shopMidX - 16.5; px <= shopMidX + 16.5; px += 6.6) {
          addBox(0.68, shopH + 0.25, 0.34, px, shopH * 0.5, shopMidZ - shopW * 0.5 - 0.35, mats.darkBrick, 6, true);
          addBox(0.68, shopH + 0.25, 0.34, px, shopH * 0.5, shopMidZ + shopW * 0.5 + 0.35, mats.darkBrick, 6, true);
        }
        // Industrial roof + glowing clerestory skylight monitor (all casting crisp shadows!)
        addBox(shopLen + 0.6, 0.45, shopW + 0.8, shopMidX, shopH + 0.2, shopMidZ, mats.tarPaperRoof, 14, true);
        addBox(shopLen - 4.0, 1.35, 3.8, shopMidX, shopH + 1.0, shopMidZ, mats.windowWarmLit, 10, true);
        addBox(shopLen - 3.4, 0.34, 4.4, shopMidX, shopH + 1.78, shopMidZ, steelMat, 10, true);
        // Open East doorway lintel, steel jambs, rolled-up shutter drum & overhead CAR REPAIR SHOP fascia sign
        addBox(0.85, 2.5, shopW, shopMidX + shopLen * 0.5, shopH - 1.25, shopMidZ, mats.darkBrick, 10, true);
        addBox(0.95, 0.46, shopW - 0.8, shopMidX + shopLen * 0.5 - 0.25, shopH - 2.35, shopMidZ, steelMat, 8, false);
        addBox(0.12, 0.98, 6.72, shopMidX + shopLen * 0.5 + 0.46, shopH - 0.95, shopMidZ, steelMat, 4, false);
        const shopSignPlane = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(6.6, 0.9)), shopSignMat);
        shopSignPlane.position.set(shopMidX + shopLen * 0.5 + 0.53, shopH - 0.95, shopMidZ);
        shopSignPlane.rotation.y = Math.PI / 2;
        surfaceGroup.add(shopSignPlane);
        // Interior steel overhead roof trusses & hanging pendant lights
        for (let tx = shopMidX - 12.0; tx <= shopMidX + 8.0; tx += 6.5) {
          addBox(0.24, 0.42, shopW - 0.8, tx, shopH - 0.32, shopMidZ, steelMat, 6, false);
          addBox(0.08, 0.72, 0.08, tx, shopH - 0.86, shopMidZ, steelMat, 2, false);
          addBox(0.55, 0.24, 0.55, tx, shopH - 1.25, shopMidZ, mats.windowWarmLit, 2, false);
        }
        // Side industrial multi-pane window bays with limestone sills
        for (let wx = -18.5; wx <= 6.5; wx += 6.6) {
          addBox(4.2, 2.55, 0.82, wx, 4.15, shopMidZ - shopW * 0.5, mats.windowWarmLit, 6, false);
          addBox(4.4, 0.16, 0.96, wx, 2.82, shopMidZ - shopW * 0.5, mats.limestone, 6, false);
          addBox(4.2, 2.55, 0.82, wx, 4.15, shopMidZ + shopW * 0.5, mats.windowWarmLit, 6, false);
          addBox(4.4, 0.16, 0.96, wx, 2.82, shopMidZ + shopW * 0.5, mats.limestone, 6, false);
        }

        // 6. REAL RED LINE SUBWAY CONSISTS (instances of the actual running Red Line model + windowed shadows!)
        //    - Inside Workshop (lz = -12.0): 2-car powered consist with south-side sliding doors open for inspection!
        addRealParkedRedConsist(-7.0, -12.0, 2, railY, true, 0, 1);
        //    - Center storage siding (lz = 0.0): 3-car unpowered dark consist stabled for the night
        addRealParkedRedConsist(-6.0, 0.0, 3, railY, false, 0);
        //    - South storage siding (lz = +12.0): 3-car powered consist warming up for service
        addRealParkedRedConsist(-6.0, 12.0, 3, railY, true, 0);

        // 7. Real Loose Spare Red Line Bogie Truck + Workshop Apron Props (oil drums, wheelsets, workbench, crates!)
        const spareBogie = realRedTrainKit.createLooseBogie();
        spareBogie.position.set(17.5, railY, -12.0);
        surfaceGroup.add(spareBogie);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 17.5, railY + 0.42, -12.0, 2.25, 0.65, 2.35);
        pushCollider(17.5, -12.0, 1.2, 1.25, railY + 0.95, railY);

        // Spare steel wheelset rack beside workshop apron
        for (const wx of [15.0, 16.5, 18.0]) {
          const ax = new THREE.Mesh(axleGeo, railBaseMat);
          ax.position.set(wx, 0.46, -15.6);
          surfaceGroup.add(ax);
          for (const side of [-1, 1] as const) {
            const wh = new THREE.Mesh(wheelGeo, steelMat);
            wh.position.set(wx, 0.46, -15.6 + side * 0.76);
            surfaceGroup.add(wh);
          }
        }
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 16.5, 0.46, -15.6, 3.6, 0.72, 1.75);

        // Wooden parts crates, red tool workbench & steel oil drums outside the open workshop bay
        addBox(1.5, 1.12, 1.4, 20.5, 0.66, -15.2, mats.crateWood, 4, true);
        addBox(1.2, 0.92, 1.2, 22.2, 0.56, -15.0, mats.crateWood, 4, true);
        addBox(0.95, 0.85, 0.95, 21.1, 1.60, -15.1, mats.crateWood, 4, true);
        // Red workshop tool bench & vice beside east doorway
        addBox(2.4, 0.92, 0.88, 13.5, 0.56, -16.0, toolRedMat, 4, true);
        addBox(2.5, 0.08, 0.96, 13.5, 1.04, -16.0, mats.weatheredWood, 4, false);
        // Cluster of oil drums
        for (const [dx, dz, matDrum] of [
          [19.2, -16.8, drumBlueMat],
          [20.0, -17.2, mats.rustedIron],
          [20.7, -16.6, drumBlueMat],
        ] as const) {
          const dm = new THREE.Mesh(drumGeo, matDrum);
          dm.position.set(dx, 0.56, dz);
          dm.receiveShadow = true;
          surfaceGroup.add(dm);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, dx, 0.56, dz, 0.58, 0.92, 0.58);
        }
        addRelayCabinet(26.5, -16.5, 0.06);
        addTieStack(25.5, 18.8, 0.04, 4);

        pushLight(shopMidX + 7.5, 6.2, shopMidZ, 0xffd280, 16, 34);
        pushLight(shopMidX - 6.0, 6.2, shopMidZ, 0xffd280, 14, 30);

        pushCollider(shopMidX - shopLen * 0.5, shopMidZ, 0.5, shopW * 0.5, shopH, 0);
        pushCollider(shopMidX, shopMidZ - shopW * 0.5, shopLen * 0.5, 0.45, shopH, 0);
        pushCollider(shopMidX, shopMidZ + shopW * 0.5, shopLen * 0.5, 0.45, shopH, 0);

        // 8. Tall Riveted Yard Floodlight Towers flanking storage yard (with concrete bases, cross-arms & shadow casters)
        for (const fz of [-21.0, 19.8] as const) {
          addBox(1.3, 0.55, 1.3, 0, 0.275, fz, mats.sootConcrete, 4, true);
          addBox(0.52, 11.8, 0.52, 0, 6.1, fz, steelMat, 8, true);
          addBox(0.45, 0.35, 3.0, 0, 11.95, fz, steelMat, 4, true);
          addBox(0.58, 0.65, 2.5, 0, 11.7, fz - Math.sign(fz) * 0.22, mats.windowWarmLit, 4, false);
          pushCollider(0, fz, 0.7, 0.7, 12.0, 0);
          pushLight(0, 11.4, fz * 0.84, 0xffe2a8, 18, 42);
        }
      }

      // Steel perimeter fencing neatly inside the yard (with shadow-casting fence posts!)
      for (const fz of [-18.2, 17.5] as const) {
        if (isThroat && fz < 0) continue;
        if (isStorage && fz < 0) continue;
        addBox(GRID_STEP - 4.0, 0.1, 0.1, 0, 1.85, fz, steelMat, 12, false);
        addBox(GRID_STEP - 4.0, 0.1, 0.1, 0, 0.95, fz, steelMat, 12, false);
        for (let px = -32.0; px <= 32.0; px += 6.4) {
          addBox(0.14, 2.0, 0.14, px, 1.0, fz, steelMat, 4, true);
        }
      }
    } else if (isLoop) {
      // (-33, -29): AXIS-ALIGNED 180° SURFACE TURNAROUND BALLOON LOOP BLOCK
      const railY = RED_YARD_SURFACE_RAIL_Y;

      // 1. Straight lead-in tracks from east seam (lx = +35) to balloon loop join (lx = +24)
      const leadLen = 35.0 - RED_YARD_LOOP_JOIN_LOCAL_X; // 11.0m
      const leadMidX = RED_YARD_LOOP_JOIN_LOCAL_X + leadLen * 0.5; // +29.5m
      addBox(leadLen + 0.1, 0.11, 17.6, leadMidX, 0.055, 0, ballastMat, 10, false);
      for (const tz of [-DIAG_TRACK_V, DIAG_TRACK_V] as const) {
        addStraightTrack(RED_YARD_LOOP_JOIN_LOCAL_X, 35.0, tz, railY, 0.88);
        addCoveredThirdRail(RED_YARD_LOOP_JOIN_LOCAL_X, 35.0, tz + (tz < 0 ? 1.18 : -1.18), railY);
      }

      // 2. Continuous C1-continuous 180° surface balloon loop swept directly from evalRedTrackPoint!
      const loopSteps = 72;
      const loopSlices: SweptSlice[] = [];
      const ptScratch = evalRedTrackPoint(0);
      for (let i = 0; i <= loopSteps; i++) {
        const q = RED_NW_Q3 + (i / loopSteps) * RED_YARD_LOOP_LEN;
        evalRedTrackPoint(q, ptScratch);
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

      // Trapezoidal crushed-stone railway ballast prism around the 180° loop (sloped shoulders!)
      const loopBallastGeo = buildSweptPrismGeometry(
        loopSlices,
        -2.55,
        2.55,
        () => 0.01,
        () => 0.11,
        8,
        0.52
      );
      const loopBallastMesh = new THREE.Mesh(loopBallastGeo, ballastMat);
      loopBallastMesh.receiveShadow = true;
      surfaceGroup.add(loopBallastMesh);

      // Dual curved steel running rails + dark iron rail bases
      for (const railOff of [-0.72, 0.72] as const) {
        const bGeo = buildSweptPrismGeometry(
          loopSlices,
          railOff - 0.08,
          railOff + 0.08,
          () => railY - 0.115,
          () => railY - 0.085,
          8
        );
        surfaceGroup.add(new THREE.Mesh(bGeo, railBaseMat));
        const rGeo = buildSweptPrismGeometry(
          loopSlices,
          railOff - 0.05,
          railOff + 0.05,
          () => railY - 0.095,
          () => railY,
          8
        );
        surfaceGroup.add(new THREE.Mesh(rGeo, railMat));
      }
      // Authentic covered third rail (iron conductor + wooden coverboard) along inner loop radius (-1.18m)
      const loopThirdRailGeo = buildSweptPrismGeometry(
        loopSlices,
        -1.22,
        -1.14,
        () => railY - 0.07,
        () => railY + 0.03,
        8
      );
      surfaceGroup.add(new THREE.Mesh(loopThirdRailGeo, railBaseMat));
      const loopCoverGeo = buildSweptPrismGeometry(
        loopSlices,
        -1.27,
        -1.09,
        () => railY + 0.06,
        () => railY + 0.105,
        8
      );
      surfaceGroup.add(new THREE.Mesh(loopCoverGeo, thirdRailCoverMat));

      // Dense instanced creosote sleepers spaced evenly (~0.88m) along the entire 180° balloon loop
      const tieCount = Math.floor(RED_YARD_LOOP_LEN / 0.88);
      for (let i = 0; i <= tieCount; i++) {
        const q = RED_NW_Q3 + (i / tieCount) * RED_YARD_LOOP_LEN;
        evalRedTrackPoint(q, ptScratch);
        pushTie(
          ptScratch.x - cx,
          railY - 0.135,
          ptScratch.z - cz,
          0,
          Math.atan2(-ptScratch.tz, ptScratch.tx)
        );
      }

      // 3. Detailed Brick Traction Substation & Relay House inside the grassy loop meadow
      const loopCenterLocalX = RED_YARD_LOOP_CENTER_WORLD_X - cx; // ~ -3.5m
      addBox(6.2, 0.35, 5.0, loopCenterLocalX, 0.175, 0, mats.sootConcrete, 6, true);
      addBox(5.8, 3.3, 4.6, loopCenterLocalX, 1.95, 0, mats.darkBrick, 6, true);
      addBox(6.05, 0.22, 4.85, loopCenterLocalX, 3.66, 0, mats.limestone, 6, false);
      addBox(6.5, 0.38, 5.3, loopCenterLocalX, 3.92, 0, mats.verdigrisCopper, 6, true);
      addBox(4.8, 0.45, 3.6, loopCenterLocalX, 4.30, 0, mats.verdigrisCopper, 6, true);
      // Warm glazed substation windows with limestone sills
      addBox(5.90, 1.15, 1.65, loopCenterLocalX, 2.25, 0, mats.windowWarmLit, 4, false);
      addBox(1.85, 1.15, 4.70, loopCenterLocalX, 2.25, 0, mats.windowWarmLit, 4, false);
      // Side traction transformer cabinet + rooftop ceramic high-voltage insulator bushings
      addBox(1.5, 2.2, 2.4, loopCenterLocalX + 3.65, 1.25, 0, steelMat, 4, true);
      for (const bzOff of [-0.72, 0, 0.72]) {
        addBox(0.24, 0.65, 0.24, loopCenterLocalX + 3.65, 2.68, bzOff, ceramicInsulatorMat, 2, false);
      }
      pushCollider(loopCenterLocalX + 0.6, 0, 3.9, 2.6, 4.6, 0);

      // Spare sleeper stack, spare rail rack & relay cabinet inside the loop meadow
      addTieStack(loopCenterLocalX + 6.4, -4.2, 0.04, 4);
      addRelayCabinet(loopCenterLocalX + 1.2, 5.6, 0.04);
      // Loop entrance & exit hooded aspect signals on steel masts beside east leads
      for (const sgn of [-1, 1] as const) {
        const sz = sgn * 9.3;
        addBox(0.65, 0.35, 0.65, 27.0, 0.175, sz, mats.sootConcrete, 2, true);
        addBox(0.24, 4.4, 0.24, 27.0, 2.35, sz, steelMat, 4, true);
        addSignalHead(27.0, 4.25, sz, sgn < 0 ? sigAmberMat : sigGreenMat, sigRedMat, true);
      }
      // Tall loop floodlight tower with concrete base & cross-arm (casting crisp shadow!)
      addBox(1.2, 0.48, 1.2, loopCenterLocalX - 5.8, 0.24, 0, mats.sootConcrete, 4, true);
      addBox(0.42, 10.6, 0.42, loopCenterLocalX - 5.8, 5.5, 0, steelMat, 8, true);
      addBox(0.42, 0.32, 2.4, loopCenterLocalX - 5.8, 10.75, 0, steelMat, 4, true);
      addBox(0.55, 0.55, 1.9, loopCenterLocalX - 5.55, 10.55, 0, mats.windowWarmLit, 4, false);
      pushCollider(loopCenterLocalX - 5.8, 0, 0.65, 0.65, 10.9, 0);
      pushLight(loopCenterLocalX, 10.4, 0, 0xffe2a8, 18, 44);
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
      const tieInst = buildInstancedMeshFromMatrices(tieGeo, tieMat, tieMatrices);
      tieInst.receiveShadow = true;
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
      rainShelters:
        bx === RED_YARD_STORAGE_BX
          ? [
              // Red Line Carhouse Repair Workshop (shopMidX=-6, shopLen=34, shopMidZ=-13, shopW=8.4, shopH=7.4 + monitor)
              {
                minX: cx - 6.0 - 17.2,
                maxX: cx - 6.0 + 17.2,
                minY: -0.5,
                maxY: 9.6,
                minZ: cz - 13.0 - 4.4,
                maxZ: cz - 13.0 + 4.4,
              },
            ]
          : undefined,
      lightAnchors,
    };
  }

  return {
    attachRedLineCurvedTunnel,
    buildRedLineYardBlock,
  };
}
