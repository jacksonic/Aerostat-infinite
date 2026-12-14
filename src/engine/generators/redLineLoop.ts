import * as THREE from 'three';
import {
  CityBlockRecord,
  ConeLightData,
  LightAnchor,
  StaticOccluderRecord,
} from '../../types/world';
import {
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildOccluderTemplate,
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
  GRID_STEP,
  RED_LOOP_ARC1_LEN,
  RED_LOOP_ARC2_LEN,
  RED_LOOP_CENTER_U,
  RED_LOOP_CENTER_X,
  RED_LOOP_CENTER_Z,
  RED_LOOP_JOIN_U,
  RED_LOOP_LEN,
  RED_LOOP_RADIUS,
  RED_LOOP_STAIR_CORE_R,
  RED_LOOP_STAIR_OUTER_R,
  RED_LOOP_STAIR_START_ANGLE,
  RED_LOOP_STAIR_TOP_ANGLE,
  RED_LOOP_STAIR_TURNS,
  applyBoxWorldUVs,
  bakeGroupToParts,
  evalRedTrackPoint,
  localBoxToWorldAABB,
  localRotatedBoxToWorldOBB,
  localRotatedToWorldXZ,
} from './shared';

const LOOP_HALL_R = 17.45;
const NECK_PINCH_START_LU = -40.0;
const NECK_PINCH_MID_LU = -28.0;
const NECK_END_LU = -15.0;
const NECK_END_V = Math.sqrt(LOOP_HALL_R * LOOP_HALL_R - NECK_END_LU * NECK_END_LU);
const FLOOR_START_LU = -DIAG_HALF_SPAN_U;
const THROAT_START_LU = -DIAG_HALF_SPAN_U - 0.1;
const LOOP_OUTER_R = 24.35;
const THROAT_WALL_V = 8.95;
const LOOP_WALL_TOP_Y = -11.0;
const LOOP_WALL_BOT_Y = -17.55;
const LOOP_FLOOR_THICK = 1.56;
const SHAFT_OCT_APOTHEM = 2.34;
const SHAFT_HOLE_APOTHEM = 2.26;
const HEADHOUSE_HALF = 2.42;

function createLoopCeilingSectorTemplate(): OccluderTemplate {
  const zIn = SHAFT_HOLE_APOTHEM;
  const zOut = LOOP_OUTER_R + 0.75;
  const hy = 0.225;
  const tanHalf = Math.tan(Math.PI / 8);
  const hxIn = zIn * tanHalf + 0.015;
  const hxOut = zOut * tanHalf + 0.015;
  const pos = [
    -hxIn, -hy, zIn,   // 0: Inner Bot L
    hxIn, -hy, zIn,    // 1: Inner Bot R
    hxIn, hy, zIn,     // 2: Inner Top R
    -hxIn, hy, zIn,    // 3: Inner Top L
    -hxOut, -hy, zOut, // 4: Outer Bot L
    hxOut, -hy, zOut,  // 5: Outer Bot R
    hxOut, hy, zOut,   // 6: Outer Top R
    -hxOut, hy, zOut,  // 7: Outer Top L
  ];
  const idx = [
    1, 0, 3, 1, 3, 2, // Inner (-Z)
    4, 5, 6, 4, 6, 7, // Outer (+Z)
    0, 1, 5, 0, 5, 4, // Bottom (-Y)
    3, 7, 6, 3, 6, 2, // Top (+Y)
    1, 2, 6, 1, 6, 5, // Right (+X)
    0, 4, 7, 0, 7, 3, // Left (-X)
  ];
  return buildOccluderTemplate(pos, idx);
}

export const LOOP_CEILING_SECTOR_OCCLUDER = createLoopCeilingSectorTemplate();

/**
 * Computes the walkable half-width (in local V around uWorld) of the central Red Line walkway
 * tapering gently past the Union Station seam to maintain clear train envelope margins around
 * the entry/exit fillets before flaring smoothly into the 17.45m radius circular loop hall.
 */
export function getRedLineLoopWalkwayHalfV(uWorld: number): number {
  const lu = uWorld - RED_LOOP_CENTER_U;
  if (lu <= NECK_PINCH_START_LU) {
    return DIAG_PLAT_HALF_V;
  }
  if (lu >= NECK_END_LU) {
    return Math.sqrt(Math.max(0, LOOP_HALL_R * LOOP_HALL_R - lu * lu));
  }
  if (lu <= NECK_PINCH_MID_LU) {
    const s = (lu - NECK_PINCH_START_LU) / (NECK_PINCH_MID_LU - NECK_PINCH_START_LU);
    return DIAG_PLAT_HALF_V - 0.55 * (s * s * (3 - 2 * s));
  }
  const s = (lu - NECK_PINCH_MID_LU) / (NECK_END_LU - NECK_PINCH_MID_LU);
  const flare = s * s * (0.45 + 0.55 * s);
  return 3.70 + (NECK_END_V - 3.70) * flare;
}

/**
 * Evaluates exact walkable ground/stair height inside the Harbourfront Loop cavern,
 * the central steel spiral staircase (-16.0 -> +0.14), and its South service vestibule.
 */
export function getRedLineLoopGroundHeightAt(
  x: number,
  z: number,
  currentFootY: number
): number | null {
  const lx = x - RED_LOOP_CENTER_X;
  const lz = z - RED_LOOP_CENTER_Z;
  const r = Math.hypot(lx, lz);
  const uWorld = (x + z) * Math.SQRT1_2;
  const vWorld = (-x + z) * Math.SQRT1_2;

  if (r > 26.5 && !(uWorld >= 44.5 && uWorld <= 75.0 && Math.abs(vWorld) <= 9.5)) {
    return null;
  }

  // Surface South doorway vestibule leading into spiral top landing
  if (Math.abs(lx) <= 1.2 && lz >= 1.75 && lz <= 2.95 && currentFootY >= -1.2) {
    return 0.14;
  }

  // Central steel spiral staircase shaft (center (70, 70), r <= 2.40m)
  if (r <= 2.4) {
    if (currentFootY >= -1.0 && r > 2.24 && !(Math.abs(lx) <= 1.15 && lz > 1.5)) {
      return null;
    }

    const phi = Math.atan2(lz, lx);
    if (
      currentFootY >= -1.25 &&
      phi >= RED_LOOP_STAIR_TOP_ANGLE - 0.04 &&
      phi <= 0.75 * Math.PI + 0.04
    ) {
      return 0.14;
    }
    if (
      currentFootY <= -14.6 &&
      phi >= -0.875 * Math.PI - 0.04 &&
      phi <= RED_LOOP_STAIR_START_ANGLE + 0.04
    ) {
      return DIAG_FLOOR_Y;
    }

    const totalAng = RED_LOOP_STAIR_TURNS * Math.PI * 2;
    let bestSy: number | null = null;
    let bestDiff = Infinity;
    for (let k = 0; k <= 4; k++) {
      const s = phi - RED_LOOP_STAIR_START_ANGLE + k * Math.PI * 2;
      if (s < -0.22 || s > totalAng + 0.22) continue;
      const sy = THREE.MathUtils.lerp(
        DIAG_FLOOR_Y,
        0.14,
        THREE.MathUtils.clamp(s / totalAng, 0, 1)
      );
      const diff = Math.abs(sy - currentFootY);
      if (diff <= 1.45 && diff < bestDiff) {
        bestDiff = diff;
        bestSy = sy;
      }
    }
    if (bestSy !== null) return bestSy;
    if (currentFootY < -14.5) return DIAG_FLOOR_Y;
    return null;
  }

  // Underground circular loop floor & flared walkway from Union Station
  if (currentFootY < -10.5) {
    if (
      r <= LOOP_HALL_R + 0.1 ||
      (uWorld >= 44.5 &&
        uWorld <= RED_LOOP_CENTER_U + NECK_END_LU + 0.25 &&
        Math.abs(vWorld) <= getRedLineLoopWalkwayHalfV(uWorld) + 0.12)
    ) {
      return DIAG_FLOOR_Y;
    }
    if (
      r <= LOOP_OUTER_R + 0.2 ||
      (uWorld >= 44.5 && uWorld <= 75.0 && Math.abs(vWorld) <= 9.0)
    ) {
      return -17.25;
    }
  }

  return null;
}

/**
 * Adds static shadow-casting boxes for the Harbourfront Loop surface service entrance headhouse.
 */
export function pushRedLoopSurfaceCasters(
  staticCasters: StaticShadowCaster[],
  cx: number,
  cz: number
): void {
  const dummy = new THREE.Object3D();
  const pushBox = (lx: number, ly: number, lz: number, w: number, h: number, d: number) => {
    dummy.position.set(cx + lx, ly, cz + lz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    staticCasters.push({ template: UNIT_BOX_OCCLUDER, matrix: dummy.matrix.clone() });
  };

  pushBox(0, 1.72, -2.3, HEADHOUSE_HALF * 2, 3.16, 0.24);
  pushBox(-2.3, 1.72, 0, 0.24, 3.16, HEADHOUSE_HALF * 2);
  pushBox(2.3, 1.72, 0, 0.24, 3.16, HEADHOUSE_HALF * 2);
  pushBox(-1.74, 1.72, 2.3, 1.36, 3.16, 0.24);
  pushBox(1.74, 1.72, 2.3, 1.36, 3.16, 0.24);
  pushBox(0, 3.0, 2.3, 2.24, 0.68, 0.24);
  pushBox(0, 3.44, 0, 5.1, 0.28, 5.1);
  pushBox(0, 3.74, 0, 4.2, 0.34, 4.2);
}

export interface RedLineLoopGenerator {
  attachRedLineHarbourfrontLoop: (rec: CityBlockRecord, rng: () => number) => void;
}

export function createRedLineLoopGenerator(ctx: CityBuilderContext): RedLineLoopGenerator {
  const { mats, regGeo, redSigMat, pushStaticBoxCaster, pushStaticPrismCaster } = ctx;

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

  function attachRedLineHarbourfrontLoop(rec: CityBlockRecord, rng: () => number): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }

    const protoGroup = new THREE.Group();
    const diagGroup = new THREE.Group();
    diagGroup.rotation.y = DIAG_ROT_Y;
    const shaftGroup = new THREE.Group();
    protoGroup.add(diagGroup, shaftGroup);

    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const dummy = new THREE.Object3D();

    const ugCasters: StaticShadowCaster[] = [];
    const pushDiagBoxCaster = (
      lu: number,
      ly: number,
      lv: number,
      w: number,
      h: number,
      d: number,
      extraRotY = 0
    ) => {
      const [lx, lz] = localRotatedToWorldXZ(lu, lv, 0, 0, DIAG_ROT_Y);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, lx, ly, lz, w, h, d, 0, DIAG_ROT_Y + extraRotY, 0);
    };

    const addDiagBox = (
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      lu: number,
      ly: number,
      lv: number,
      rotY = 0,
      uvScaleU = 12,
      uvScaleV = 6
    ) => {
      const g = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScaleU, uvScaleV));
      const m = new THREE.Mesh(g, mat);
      m.position.set(lu, ly, lv);
      if (rotY !== 0) m.rotation.y = rotY;
      diagGroup.add(m);
    };

    const addWorldColliderAndCasterForDiagSeg = (
      u0: number,
      v0: number,
      u1: number,
      v1: number,
      yMid: number,
      h: number,
      thick: number,
      outwardOffset: number,
      minColY: number,
      maxColY: number,
      addCaster: boolean
    ) => {
      const du = u1 - u0;
      const dv = v1 - v0;
      const len = Math.hypot(du, dv);
      if (len < 0.02) return;
      const rotLocalY = Math.atan2(-dv, du);
      const nx = -dv / len;
      const nz = du / len;
      const mu = (u0 + u1) * 0.5 + nx * outwardOffset;
      const mv = (v0 + v1) * 0.5 + nz * outwardOffset;
      const [wx, wz] = localRotatedToWorldXZ(mu, mv, cx, cz, DIAG_ROT_Y);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(
          wx,
          wz,
          DIAG_ROT_Y + rotLocalY,
          0,
          0,
          len * 0.5 + 0.06,
          thick * 0.5 + 0.12,
          maxColY,
          minColY
        )
      );
      if (addCaster) {
        pushDiagBoxCaster(mu, yMid, mv, len + 0.08, h, thick, rotLocalY);
      }
      return { mu, mv, len, rotLocalY };
    };

    // -------------------------------------------------------------------------
    // 1. Walkable Central Circular Loop Hall & Flared Neck Floor (y = -16.0)
    // -------------------------------------------------------------------------
    const halfLoop = RED_LOOP_LEN * 0.5;
    const halfArc2 = RED_LOOP_ARC2_LEN * 0.5;

    const neckSampleUs: number[] = [];
    for (let i = 0; i <= 14; i++) {
      neckSampleUs.push(THREE.MathUtils.lerp(FLOOR_START_LU, NECK_END_LU, i / 14));
    }
    const hallThetaMax = Math.acos(NECK_END_LU / LOOP_HALL_R); // ~2.606 rad (~149.3°)
    const floorPts: Array<[number, number]> = [];
    for (let i = 0; i < neckSampleUs.length; i++) {
      const lu = neckSampleUs[i];
      floorPts.push([lu, getRedLineLoopWalkwayHalfV(RED_LOOP_CENTER_U + lu)]);
    }
    const hallSteps = 32;
    for (let i = 1; i < hallSteps; i++) {
      const a = THREE.MathUtils.lerp(hallThetaMax, -hallThetaMax, i / hallSteps);
      floorPts.push([Math.cos(a) * LOOP_HALL_R, Math.sin(a) * LOOP_HALL_R]);
    }
    for (let i = neckSampleUs.length - 1; i >= 0; i--) {
      const lu = neckSampleUs[i];
      floorPts.push([lu, -getRedLineLoopWalkwayHalfV(RED_LOOP_CENTER_U + lu)]);
    }

    const floorShape = new THREE.Shape();
    floorShape.moveTo(floorPts[0][0], -floorPts[0][1]);
    for (let i = 1; i < floorPts.length; i++) {
      floorShape.lineTo(floorPts[i][0], -floorPts[i][1]);
    }
    floorShape.closePath();

    const floorGeo = regTmp(
      new THREE.ExtrudeGeometry(floorShape, {
        depth: LOOP_FLOOR_THICK,
        bevelEnabled: false,
      })
    );
    floorGeo.rotateX(-Math.PI / 2);
    applyTriplanarWorldUVs(floorGeo, 14, 14);
    const floorMesh = new THREE.Mesh(floorGeo, mats.subwayFloor);
    floorMesh.position.set(0, DIAG_FLOOR_Y - LOOP_FLOOR_THICK, 0);
    floorMesh.receiveShadow = true;
    diagGroup.add(floorMesh);

    // Recessed concrete seam-sealing apron under the Union/Loop floor joint (zero coplanar overlap, seals sub-pixel cracks)
    addDiagBox(
      mats.sootConcrete,
      0.48,
      0.20,
      DIAG_PLAT_HALF_V * 2 - 0.04,
      FLOOR_START_LU,
      DIAG_FLOOR_Y - 0.11,
      0,
      0,
      4,
      4
    );

    // -------------------------------------------------------------------------
    // 2. Open Curved Safety Curbs, Brass Bullnose & Curb-Edge Safety Colliders
    // -------------------------------------------------------------------------
    for (let i = 0; i < floorPts.length - 1; i++) {
      const [u0, v0] = floorPts[i];
      const [u1, v1] = floorPts[i + 1];
      const du = u1 - u0;
      const dv = v1 - v0;
      const len = Math.hypot(du, dv);
      if (len < 0.05) continue;
      // Floor points run counterclockwise/clockwise around interior: check inward normal pointing toward (0,0)
      const midU = (u0 + u1) * 0.5;
      const midV = (v0 + v1) * 0.5;
      const rotLocalY = Math.atan2(-dv, du);
      let nx = -dv / len;
      let nz = du / len;
      // Orient normal inward toward central floor axis (u ~ 0, v ~ 0 or straight midline)
      const refU = midU < NECK_END_LU ? midU : 0;
      if (nx * (refU - midU) + nz * (0 - midV) < 0) {
        nx = -nx;
        nz = -nz;
      }

      // Proud 3cm chamfered tactile yellow curb + outer brass bullnose (zero coplanar overlap)
      addDiagBox(
        mats.subwaySafetyYellow,
        len + 0.04,
        0.04,
        0.26,
        midU + nx * 0.14,
        DIAG_FLOOR_Y - 0.004,
        midV + nz * 0.14,
        rotLocalY,
        6,
        2
      );
      addDiagBox(
        mats.agedBrass,
        len + 0.04,
        0.08,
        0.10,
        midU - nx * 0.04,
        DIAG_FLOOR_Y - 0.04,
        midV - nz * 0.04,
        rotLocalY,
        4,
        2
      );

      // Curb-edge safety OBB collider keeping pedestrians clear of moving trains
      const railU = midU + nx * 0.22;
      const railV = midV + nz * 0.22;
      const [wxR, wzR] = localRotatedToWorldXZ(railU, railV, cx, cz, DIAG_ROT_Y);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(
          wxR,
          wzR,
          DIAG_ROT_Y + rotLocalY,
          0,
          0,
          len * 0.5 + 0.04,
          0.16,
          DIAG_FLOOR_Y + 1.8,
          DIAG_FLOOR_Y - 0.2
        )
      );
    }

    // -------------------------------------------------------------------------
    // 3. Outer Curved Loop Tile Walls, Throat Walls & Cavern Ceiling w/ Center Aperture
    // -------------------------------------------------------------------------
    const wallPts: Array<[number, number]> = [];
    wallPts.push([THROAT_START_LU, THROAT_WALL_V]);
    const arcWallSamples = 44;
    const _pt = evalRedTrackPoint(0);
    for (let i = 0; i <= arcWallSamples; i++) {
      const q = THREE.MathUtils.lerp(-halfLoop, halfLoop, i / arcWallSamples);
      evalRedTrackPoint(q, _pt);
      const lu = _pt.u - RED_LOOP_CENTER_U;
      const lv = _pt.v;
      const tOffset =
        Math.abs(q) >= halfArc2
          ? THREE.MathUtils.smoothstep(
              (halfLoop - Math.abs(q)) / RED_LOOP_ARC1_LEN,
              0,
              1
            )
          : 1;
      const wallOff = THREE.MathUtils.lerp(
        THROAT_WALL_V - DIAG_TRACK_V,
        LOOP_OUTER_R - RED_LOOP_RADIUS,
        tOffset
      );
      // Outward normal away from center for evalRedTrackPoint tangent is (-tv, +tu)
      wallPts.push([lu - _pt.tv * wallOff, lv + _pt.tu * wallOff]);
    }
    wallPts.push([THROAT_START_LU, -THROAT_WALL_V]);

    const wallHeight = LOOP_WALL_TOP_Y - LOOP_WALL_BOT_Y; // 6.55
    const wallMidY = (LOOP_WALL_TOP_Y + LOOP_WALL_BOT_Y) * 0.5; // -14.275
    for (let i = 0; i < wallPts.length - 1; i++) {
      const [u0, v0] = wallPts[i];
      const [u1, v1] = wallPts[i + 1];
      const du = u1 - u0;
      const dv = v1 - v0;
      const len = Math.hypot(du, dv);
      if (len < 0.05) continue;
      const rotLocalY = Math.atan2(-dv, du);
      const nx = -dv / len;
      const nz = du / len;
      const mu = (u0 + u1) * 0.5 + nx * 0.225;
      const mv = (v0 + v1) * 0.5 + nz * 0.225;
      addDiagBox(mats.subwayTileWall, len + 0.16, wallHeight, 0.45, mu, wallMidY, mv, rotLocalY, 16, 6);
      addWorldColliderAndCasterForDiagSeg(
        u0,
        v0,
        u1,
        v1,
        wallMidY,
        wallHeight,
        0.45,
        0.225,
        -17.6,
        -11.0,
        true
      );
    }

    // Cavern Ceiling Slab (-11.00 .. -10.55) with Octagonal Aperture Around Central Spiral Shaft
    const ceilShape = new THREE.Shape();
    ceilShape.moveTo(wallPts[0][0], -wallPts[0][1]);
    for (let i = 1; i < wallPts.length; i++) {
      ceilShape.lineTo(wallPts[i][0], -wallPts[i][1]);
    }
    ceilShape.closePath();

    const holePath = new THREE.Path();
    const holeCornerR = SHAFT_HOLE_APOTHEM / Math.cos(Math.PI / 8);
    for (let k = 0; k < 8; k++) {
      const a = k * (Math.PI / 4) + Math.PI / 8;
      const hx = Math.cos(a) * holeCornerR;
      const hy = Math.sin(a) * holeCornerR;
      if (k === 0) holePath.moveTo(hx, hy);
      else holePath.lineTo(hx, hy);
    }
    holePath.closePath();
    ceilShape.holes.push(holePath);

    const ceilGeo = regTmp(
      new THREE.ExtrudeGeometry(ceilShape, {
        depth: 0.45,
        bevelEnabled: false,
      })
    );
    ceilGeo.rotateX(-Math.PI / 2);
    applyTriplanarWorldUVs(ceilGeo, 12, 12);
    const ceilMesh = new THREE.Mesh(ceilGeo, mats.sootConcrete);
    ceilMesh.position.set(0, LOOP_WALL_TOP_Y, 0);
    ceilMesh.receiveShadow = true;
    diagGroup.add(ceilMesh);

    // Loop Ceiling Shadow Casters (8 trapezoidal sectors ringing the spiral aperture + throat slab)
    for (let k = 0; k < 8; k++) {
      const ang = k * (Math.PI / 4);
      pushStaticPrismCaster(
        ugCasters,
        LOOP_CEILING_SECTOR_OCCLUDER,
        cx,
        cz,
        0,
        0,
        LOOP_WALL_TOP_Y + 0.225,
        0,
        1,
        1,
        1,
        Math.PI / 2 - ang
      );
    }
    {
      const throatCeilStart = THROAT_START_LU - 0.15;
      const throatCeilEnd = -14.0;
      pushDiagBoxCaster(
        (throatCeilStart + throatCeilEnd) * 0.5,
        LOOP_WALL_TOP_Y + 0.225,
        0,
        throatCeilEnd - throatCeilStart,
        0.45,
        (THROAT_WALL_V + 0.6) * 2
      );
    }

    // Continuous Full-Cavern Concrete Subfloor Slab (y = -17.91 .. -17.55) sealing all gaps between plinth, tracks & walls
    const subfloorPts: Array<[number, number]> = [];
    subfloorPts.push([THROAT_START_LU - 0.1, THROAT_WALL_V + 0.35]);
    for (let i = 0; i <= arcWallSamples; i++) {
      const q = THREE.MathUtils.lerp(-halfLoop, halfLoop, i / arcWallSamples);
      evalRedTrackPoint(q, _pt);
      const lu = _pt.u - RED_LOOP_CENTER_U;
      const lv = _pt.v;
      const tOffset =
        Math.abs(q) >= halfArc2
          ? THREE.MathUtils.smoothstep(
              (halfLoop - Math.abs(q)) / RED_LOOP_ARC1_LEN,
              0,
              1
            )
          : 1;
      const wallOff =
        THREE.MathUtils.lerp(
          THROAT_WALL_V - DIAG_TRACK_V,
          LOOP_OUTER_R - RED_LOOP_RADIUS,
          tOffset
        ) + 0.35;
      subfloorPts.push([lu - _pt.tv * wallOff, lv + _pt.tu * wallOff]);
    }
    subfloorPts.push([THROAT_START_LU - 0.1, -(THROAT_WALL_V + 0.35)]);

    const subfloorShape = new THREE.Shape();
    subfloorShape.moveTo(subfloorPts[0][0], -subfloorPts[0][1]);
    for (let i = 1; i < subfloorPts.length; i++) {
      subfloorShape.lineTo(subfloorPts[i][0], -subfloorPts[i][1]);
    }
    subfloorShape.closePath();

    const subfloorGeo = regTmp(
      new THREE.ExtrudeGeometry(subfloorShape, {
        depth: 0.36,
        bevelEnabled: false,
      })
    );
    subfloorGeo.rotateX(-Math.PI / 2);
    applyTriplanarWorldUVs(subfloorGeo, 14, 14);
    const subfloorMesh = new THREE.Mesh(subfloorGeo, mats.sootConcrete);
    subfloorMesh.position.set(0, LOOP_WALL_BOT_Y - 0.36, 0);
    subfloorMesh.receiveShadow = true;
    diagGroup.add(subfloorMesh);

    // Structural columns flanking throat & circling loop hall perimeter + radial steel ceiling girders
    for (const cu of [-44, -36]) {
      for (const cv of [-3.75, 3.75]) {
        addDiagBox(mats.rustedIron, 0.34, 5.15, 0.34, cu, -13.52, cv);
        const [wxC, wzC] = localRotatedToWorldXZ(cu, cv, cx, cz, DIAG_ROT_Y);
        rec.colliders.push(localRotatedBoxToWorldOBB(wxC, wzC, DIAG_ROT_Y, 0, 0, 0.22, 0.22, -11.0, -16.2));
        pushDiagBoxCaster(cu, -13.52, cv, 0.36, 5.15, 0.36);
      }
    }
    for (let i = 0; i < 10; i++) {
      const ang = THREE.MathUtils.lerp(-2.22, 2.22, i / 9);
      const colR = LOOP_HALL_R - 0.55;
      const colU = Math.cos(ang) * colR;
      const colV = Math.sin(ang) * colR;
      addDiagBox(mats.rustedIron, 0.34, 5.15, 0.34, colU, -13.52, colV, -ang);
      const [wxC, wzC] = localRotatedToWorldXZ(colU, colV, cx, cz, DIAG_ROT_Y);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(wxC, wzC, DIAG_ROT_Y - ang, 0, 0, 0.22, 0.22, -11.0, -16.2)
      );
      pushDiagBoxCaster(colU, -13.52, colV, 0.36, 5.15, 0.36, -ang);

      // Radial riveted steel ceiling beam from shaft collar out to column
      const gStart = holeCornerR + 0.1;
      const gLen = colR - gStart;
      const gMid = (gStart + colR) * 0.5;
      addDiagBox(mats.rustedIron, gLen, 0.32, 0.28, Math.cos(ang) * gMid, -11.16, Math.sin(ang) * gMid, -ang);
      pushDiagBoxCaster(Math.cos(ang) * gMid, -11.16, Math.sin(ang) * gMid, gLen, 0.32, 0.28, -ang);
    }

    // -------------------------------------------------------------------------
    // 4. Curved Ballast Bed, Mahogany Sleepers & Aged-Brass Twin Rails
    // -------------------------------------------------------------------------
    for (const tv of [-DIAG_TRACK_V, DIAG_TRACK_V]) {
      const straightLen = Math.max(0.2, RED_LOOP_JOIN_U - (RED_LOOP_CENTER_U + FLOOR_START_LU));
      const straightMidU = FLOOR_START_LU + straightLen * 0.5;
      addDiagBox(mats.gravelBallast, straightLen, 0.32, 4.6, straightMidU, -17.41, tv, 0, 24, 4.6);
      for (const rOff of [-0.7, 0.7]) {
        addDiagBox(mats.agedBrass, straightLen, 0.14, 0.12, straightMidU, -17.12, tv + rOff);
      }
      const nStTies = Math.floor(straightLen / 1.4);
      for (let t = 0; t < nStTies; t++) {
        addDiagBox(mats.mahoganyWood, 0.32, 0.12, 2.35, FLOOR_START_LU + 0.7 + t * 1.4, -17.2, tv);
      }
    }

    const trackSegs = 64;
    const railSegGeo = regTmp(new THREE.BoxGeometry(1, 0.14, 0.12));
    const tieGeo = regTmp(new THREE.BoxGeometry(0.32, 0.12, 2.35));

    const ballastShape = new THREE.Shape();
    for (let i = 0; i <= trackSegs; i++) {
      const q = THREE.MathUtils.lerp(-halfLoop, halfLoop, i / trackSegs);
      evalRedTrackPoint(q, _pt);
      const bx = _pt.u - RED_LOOP_CENTER_U - _pt.tv * 2.3;
      const bz = _pt.v + _pt.tu * 2.3;
      if (i === 0) ballastShape.moveTo(bx, -bz);
      else ballastShape.lineTo(bx, -bz);
    }
    for (let i = trackSegs; i >= 0; i--) {
      const q = THREE.MathUtils.lerp(-halfLoop, halfLoop, i / trackSegs);
      evalRedTrackPoint(q, _pt);
      const bx = _pt.u - RED_LOOP_CENTER_U + _pt.tv * 2.3;
      const bz = _pt.v - _pt.tu * 2.3;
      ballastShape.lineTo(bx, -bz);
    }
    ballastShape.closePath();
    const ballastGeo = regTmp(
      new THREE.ExtrudeGeometry(ballastShape, {
        depth: 0.32,
        bevelEnabled: false,
      })
    );
    ballastGeo.rotateX(-Math.PI / 2);
    applyTriplanarWorldUVs(ballastGeo, 12, 12);
    const ballastMesh = new THREE.Mesh(ballastGeo, mats.gravelBallast);
    ballastMesh.position.set(0, -17.57, 0);
    ballastMesh.receiveShadow = true;

    const railInst = new THREE.InstancedMesh(railSegGeo, mats.agedBrass, trackSegs * 2);
    const tieCount = Math.floor(RED_LOOP_LEN / 1.4);
    const tieInst = new THREE.InstancedMesh(tieGeo, mats.mahoganyWood, tieCount);

    const _p0 = evalRedTrackPoint(0);
    const _p1 = evalRedTrackPoint(0);
    for (let i = 0; i < trackSegs; i++) {
      const q0 = THREE.MathUtils.lerp(-halfLoop, halfLoop, i / trackSegs);
      const q1 = THREE.MathUtils.lerp(-halfLoop, halfLoop, (i + 1) / trackSegs);
      evalRedTrackPoint(q0, _p0);
      evalRedTrackPoint(q1, _p1);
      const u0 = _p0.u - RED_LOOP_CENTER_U;
      const v0 = _p0.v;
      const u1 = _p1.u - RED_LOOP_CENTER_U;
      const v1 = _p1.v;
      const segLen = Math.hypot(u1 - u0, v1 - v0);
      const segYaw = Math.atan2(-(v1 - v0), u1 - u0);
      const mu = (u0 + u1) * 0.5;
      const mv = (v0 + v1) * 0.5;
      const nu = -(v1 - v0) / segLen;
      const nv = (u1 - u0) / segLen;

      dummy.rotation.set(0, segYaw, 0);
      dummy.position.set(mu, -17.12, mv);
      dummy.scale.set(segLen + 0.14, 1, 1);
      for (let rIdx = 0; rIdx < 2; rIdx++) {
        const off = rIdx === 0 ? -0.7 : 0.7;
        dummy.position.set(mu + nu * off, -17.12, mv + nv * off);
        dummy.updateMatrix();
        railInst.setMatrixAt(i * 2 + rIdx, dummy.matrix);
      }
    }
    for (let i = 0; i < tieCount; i++) {
      const qt = -halfLoop + ((i + 0.5) / tieCount) * RED_LOOP_LEN;
      evalRedTrackPoint(qt, _p0);
      const lu = _p0.u - RED_LOOP_CENTER_U;
      const lv = _p0.v;
      dummy.rotation.set(0, Math.atan2(-_p0.tv, _p0.tu), 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(lu, -17.2, lv);
      dummy.updateMatrix();
      tieInst.setMatrixAt(i, dummy.matrix);
    }
    diagGroup.add(ballastMesh, railInst, tieInst);

    // -------------------------------------------------------------------------
    // 5. Steel Spiral Staircase & Octagonal Cage/Shaft (local (0, 0) -> world (70, 70))
    // -------------------------------------------------------------------------
    const addShaftBox = (
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      rotY = 0
    ) => {
      const g = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, 8, 8));
      const m = new THREE.Mesh(g, mat);
      m.position.set(lx, ly, lz);
      if (rotY !== 0) m.rotation.y = rotY;
      shaftGroup.add(m);
    };

    // Central riveted steel spine column (y = -16.0 .. +3.25)
    const coreH = 19.25;
    const coreMesh = new THREE.Mesh(
      regTmp(new THREE.CylinderGeometry(RED_LOOP_STAIR_CORE_R, RED_LOOP_STAIR_CORE_R, coreH, 12)),
      mats.monorailSteel
    );
    coreMesh.position.set(0, DIAG_FLOOR_Y + coreH * 0.5, 0);
    shaftGroup.add(coreMesh);
    for (let fy = DIAG_FLOOR_Y + 0.12; fy <= 0.5; fy += 4.5) {
      const collar = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.56, 0.56, 0.14, 12)),
        mats.agedBrass
      );
      collar.position.set(0, fy, 0);
      shaftGroup.add(collar);
    }
    rec.colliders.push(
      localRotatedBoxToWorldOBB(cx, cz, 0, 0, 0, 0.48, 0.48, 3.3, -16.2),
      localRotatedBoxToWorldOBB(cx, cz, Math.PI / 4, 0, 0, 0.48, 0.48, 3.3, -16.2)
    );
    pushStaticBoxCaster(
      ugCasters,
      cx,
      cz,
      0,
      0,
      (DIAG_FLOOR_Y + 0.14) * 0.5,
      0,
      0.96,
      0.14 - DIAG_FLOOR_Y,
      0.96
    );

    // 86 helical steel stair treads + brass nosing + vertical stanchions + spiral handrail
    const treadCount = 86;
    const totalAng = RED_LOOP_STAIR_TURNS * Math.PI * 2;
    const stepAng = totalAng / treadCount;
    const treadLen = RED_LOOP_STAIR_OUTER_R - RED_LOOP_STAIR_CORE_R + 0.08; // 1.78
    const treadMidR = (RED_LOOP_STAIR_CORE_R + RED_LOOP_STAIR_OUTER_R) * 0.5; // 1.35

    const postGeo = regTmp(new THREE.BoxGeometry(0.05, 0.98, 0.05));
    const postInst = new THREE.InstancedMesh(postGeo, mats.rustedIron, treadCount);

    for (let i = 0; i < treadCount; i++) {
      const th0 = RED_LOOP_STAIR_START_ANGLE + i * stepAng;
      const th1 = th0 + stepAng;
      const thMid = (th0 + th1) * 0.5;
      const yTop = THREE.MathUtils.lerp(DIAG_FLOOR_Y, 0.14, (i + 1) / treadCount);
      const yPrev = THREE.MathUtils.lerp(DIAG_FLOOR_Y, 0.14, i / treadCount);

      const chordW = RED_LOOP_STAIR_OUTER_R * stepAng * 1.12;
      const tx = Math.cos(thMid) * treadMidR;
      const tz = Math.sin(thMid) * treadMidR;
      addShaftBox(mats.monorailSteel, treadLen, 0.07, chordW, tx, yTop - 0.035, tz, -thMid);

      // Leading-edge brass tread nosing strip
      addShaftBox(
        mats.agedBrass,
        treadLen - 0.06,
        0.025,
        0.07,
        Math.cos(th1) * treadMidR,
        yTop + 0.004,
        Math.sin(th1) * treadMidR,
        -th1
      );

      // Baluster post + diagonal helical handrail chord
      const postR = RED_LOOP_STAIR_OUTER_R - 0.08;
      dummy.rotation.set(0, -thMid, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(Math.cos(thMid) * postR, yTop + 0.49, Math.sin(thMid) * postR);
      dummy.updateMatrix();
      postInst.setMatrixAt(i, dummy.matrix);

      const p0x = Math.cos(th0) * postR;
      const p0z = Math.sin(th0) * postR;
      const p1x = Math.cos(th1) * postR;
      const p1z = Math.sin(th1) * postR;
      const hDx = p1x - p0x;
      const hDy = yTop - yPrev;
      const hDz = p1z - p0z;
      const hLen = Math.hypot(hDx, hDy, hDz);
      const railSeg = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.06, 0.06, hLen + 0.04)),
        mats.agedBrass
      );
      railSeg.position.set((p0x + p1x) * 0.5, (yPrev + yTop) * 0.5 + 0.98, (p0z + p1z) * 0.5);
      railSeg.lookAt(p1x, yTop + 0.98, p1z);
      shaftGroup.add(railSeg);
    }
    shaftGroup.add(postInst);

    // Top landing sector [+75° .. +135°] & South vestibule floor plate at y = +0.14
    const topLandingShape = new THREE.Shape();
    const landInnerR = RED_LOOP_STAIR_CORE_R - 0.02;
    const landOuterR = SHAFT_HOLE_APOTHEM / Math.cos(Math.PI / 8) - 0.04;
    topLandingShape.moveTo(Math.cos(RED_LOOP_STAIR_TOP_ANGLE) * landInnerR, -Math.sin(RED_LOOP_STAIR_TOP_ANGLE) * landInnerR);
    for (let k = 0; k <= 8; k++) {
      const a = THREE.MathUtils.lerp(RED_LOOP_STAIR_TOP_ANGLE, 0.75 * Math.PI, k / 8);
      topLandingShape.lineTo(Math.cos(a) * landOuterR, -Math.sin(a) * landOuterR);
    }
    for (let k = 8; k >= 0; k--) {
      const a = THREE.MathUtils.lerp(RED_LOOP_STAIR_TOP_ANGLE, 0.75 * Math.PI, k / 8);
      topLandingShape.lineTo(Math.cos(a) * landInnerR, -Math.sin(a) * landInnerR);
    }
    topLandingShape.closePath();
    const topLandingGeo = regTmp(
      new THREE.ExtrudeGeometry(topLandingShape, { depth: 0.16, bevelEnabled: false })
    );
    topLandingGeo.rotateX(-Math.PI / 2);
    applyTriplanarWorldUVs(topLandingGeo, 4, 4);
    const topLandingMesh = new THREE.Mesh(topLandingGeo, mats.monorailSteel);
    topLandingMesh.position.set(0, 0.14 - 0.16, 0);
    shaftGroup.add(topLandingMesh);

    // Top landing radial drop-off guardrail along +135°
    const guardAng = 0.75 * Math.PI;
    const guardMidR = (RED_LOOP_STAIR_CORE_R + RED_LOOP_STAIR_OUTER_R) * 0.5;
    const guardLen = RED_LOOP_STAIR_OUTER_R - RED_LOOP_STAIR_CORE_R;
    addShaftBox(
      mats.rustedIron,
      guardLen,
      0.98,
      0.08,
      Math.cos(guardAng) * guardMidR,
      0.63,
      Math.sin(guardAng) * guardMidR,
      -guardAng
    );
    addShaftBox(
      mats.agedBrass,
      guardLen + 0.06,
      0.08,
      0.13,
      Math.cos(guardAng) * guardMidR,
      1.15,
      Math.sin(guardAng) * guardMidR,
      -guardAng
    );
    rec.colliders.push(
      localRotatedBoxToWorldOBB(
        cx + Math.cos(guardAng) * guardMidR,
        cz + Math.sin(guardAng) * guardMidR,
        -guardAng,
        0,
        0,
        guardLen * 0.5,
        0.14,
        1.65,
        -0.1
      )
    );

    // 8-sided vertical steel shaft enclosure (open cage in bottom cavern, enclosed concrete/steel above -11.0)
    const facetW = 2 * SHAFT_OCT_APOTHEM * Math.tan(Math.PI / 8) + 0.08;
    const upperShaftH = 0.14 - LOOP_WALL_TOP_Y; // 11.14m
    const upperShaftMidY = (0.14 + LOOP_WALL_TOP_Y) * 0.5; // -5.43
    const cageH = LOOP_WALL_TOP_Y - DIAG_FLOOR_Y; // 5.0m
    const cageMidY = (LOOP_WALL_TOP_Y + DIAG_FLOOR_Y) * 0.5; // -13.5

    for (let k = 0; k < 8; k++) {
      const ang = (k <= 4 ? k : k - 8) * (Math.PI / 4); // [-135° .. +180°]
      const fx = Math.cos(ang) * SHAFT_OCT_APOTHEM;
      const fz = Math.sin(ang) * SHAFT_OCT_APOTHEM;
      const facetRotY = Math.PI / 2 - ang;
      const cornerA = ang + Math.PI / 8;
      const cornerR = (SHAFT_OCT_APOTHEM - 0.06) / Math.cos(Math.PI / 8);

      // Vertical corner cage pillar from floor -16.0 to ceiling -11.0
      addShaftBox(
        mats.monorailSteel,
        0.14,
        cageH,
        0.14,
        Math.cos(cornerA) * cornerR,
        cageMidY,
        Math.sin(cornerA) * cornerR,
        facetRotY
      );

      // Upper enclosed shaft wall (y = -11.00 .. +0.14)
      addShaftBox(mats.sootConcrete, facetW, upperShaftH, 0.18, fx, upperShaftMidY, fz, facetRotY);

      // Horizontal cage tie bands in loop hall (leave k === 5 -> -135° NW bottom entrance open up to -13.3!)
      const isBottomEntry = Math.abs(ang - RED_LOOP_STAIR_START_ANGLE) < 0.05;
      const isTopExit = Math.abs(ang - Math.PI / 2) < 0.05;
      const isSwTopOpen = Math.abs(ang - 0.75 * Math.PI) < 0.05;
      for (const bandY of [-14.8, -13.6, -12.4, -11.12]) {
        if (isBottomEntry && bandY < -13.4) continue;
        addShaftBox(mats.rustedIron, facetW, 0.12, 0.12, fx, bandY, fz, facetRotY);
      }

      const minColY = isBottomEntry ? -13.45 : -16.2;
      const maxColY = isTopExit || isSwTopOpen ? -0.15 : 3.4;
      rec.colliders.push(
        localRotatedBoxToWorldOBB(
          cx + fx,
          cz + fz,
          facetRotY,
          0,
          0,
          facetW * 0.5 - 0.05,
          0.14,
          maxColY,
          minColY
        )
      );
      const casterBotY = isBottomEntry ? -13.45 : DIAG_FLOOR_Y;
      const casterTopY = 0.14;
      pushStaticBoxCaster(
        ugCasters,
        cx,
        cz,
        0,
        fx,
        (casterBotY + casterTopY) * 0.5,
        fz,
        facetW + 0.08,
        casterTopY - casterBotY,
        0.22,
        0,
        facetRotY,
        0
      );
    }

    // -------------------------------------------------------------------------
    // 5b. Maintenance Staging: Crates, Track Debris & 1903 Work Tools
    // -------------------------------------------------------------------------
    {
      const diagWorldMat = new THREE.Matrix4()
        .makeTranslation(cx, 0, cz)
        .multiply(new THREE.Matrix4().makeRotationY(DIAG_ROT_Y));
      const rubbleGeo = regTmp(new THREE.DodecahedronGeometry(0.5, 0));

      const addPropBox = (
        mat: THREE.Material,
        w: number,
        h: number,
        d: number,
        lu: number,
        ly: number,
        lv: number,
        rotY = 0,
        rotX = 0,
        rotZ = 0,
        withCaster = false,
        withCollider = false
      ) => {
        const g = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, 4, 4));
        const m = new THREE.Mesh(g, mat);
        m.position.set(lu, ly, lv);
        m.rotation.set(rotX, rotY, rotZ);
        m.receiveShadow = true;
        diagGroup.add(m);
        if (withCaster) {
          dummy.position.set(lu, ly, lv);
          dummy.rotation.set(rotX, rotY, rotZ);
          dummy.scale.set(w, h, d);
          dummy.updateMatrix();
          ugCasters.push({
            template: UNIT_BOX_OCCLUDER,
            matrix: diagWorldMat.clone().multiply(dummy.matrix),
          });
        }
        if (withCollider) {
          const [wx, wz] = localRotatedToWorldXZ(lu, lv, cx, cz, DIAG_ROT_Y);
          const colRotY = rotX === 0 && rotZ === 0 ? rotY : 0;
          rec.colliders.push(
            localRotatedBoxToWorldOBB(
              wx,
              wz,
              DIAG_ROT_Y + colRotY,
              0,
              0,
              w * 0.5 + 0.04,
              d * 0.5 + 0.04,
              ly + h * 0.5 + 0.14,
              ly - h * 0.5 - 0.1
            )
          );
        }
      };

      const addPropCyl = (
        mat: THREE.Material,
        rTop: number,
        rBot: number,
        h: number,
        segs: number,
        lu: number,
        ly: number,
        lv: number,
        rotY = 0,
        rotX = 0,
        rotZ = 0
      ) => {
        const g = regTmp(new THREE.CylinderGeometry(rTop, rBot, h, segs));
        const m = new THREE.Mesh(g, mat);
        m.position.set(lu, ly, lv);
        m.rotation.set(rotX, rotY, rotZ);
        m.receiveShadow = true;
        diagGroup.add(m);
      };

      const addOilDrum = (lu: number, lv: number, yaw = 0) => {
        const r = 0.36;
        const h = 0.92;
        addPropCyl(mats.rustedIron, r, r, h, 10, lu, DIAG_FLOOR_Y + h * 0.5, lv, yaw);
        for (const ringY of [0.16, 0.46, 0.76]) {
          addPropCyl(mats.agedBrass, r + 0.02, r + 0.02, 0.05, 10, lu, DIAG_FLOOR_Y + ringY, lv, yaw);
        }
        const [wx, wz] = localRotatedToWorldXZ(lu, lv, cx, cz, DIAG_ROT_Y);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(wx, wz, DIAG_ROT_Y + yaw, 0, 0, r + 0.05, r + 0.05, DIAG_FLOOR_Y + h + 0.1, DIAG_FLOOR_Y - 0.1)
        );
        pushDiagBoxCaster(lu, DIAG_FLOOR_Y + h * 0.5, lv, r * 1.9, h, r * 1.9, yaw);
      };

      const addLeaningTool = (
        kind: 'shovel' | 'pickaxe' | 'crowbar',
        lu: number,
        lv: number,
        yaw: number,
        tiltX = 0.34
      ) => {
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        const pitch = tiltX;
        const placePart = (
          mat: THREE.Material,
          w: number,
          h: number,
          d: number,
          upOff: number
        ) => {
          const lz = Math.sin(pitch) * upOff;
          const ly = DIAG_FLOOR_Y + Math.cos(pitch) * upOff;
          addPropBox(
            mat,
            w,
            h,
            d,
            lu + lz * sinY,
            ly,
            lv + lz * cosY,
            yaw,
            pitch,
            0
          );
        };
        if (kind === 'shovel') {
          placePart(mats.weatheredWood, 0.05, 1.15, 0.05, 0.72);
          placePart(mats.monorailSteel, 0.24, 0.28, 0.03, 0.16);
          placePart(mats.mahoganyWood, 0.14, 0.04, 0.04, 1.31);
        } else if (kind === 'pickaxe') {
          placePart(mats.weatheredWood, 0.05, 0.96, 0.05, 0.52);
          placePart(mats.monorailSteel, 0.62, 0.07, 0.06, 0.98);
        } else {
          placePart(mats.rustedIron, 0.045, 1.24, 0.045, 0.62);
          placePart(mats.monorailSteel, 0.055, 0.14, 0.16, 1.22);
        }
      };

      const addToolbox = (lu: number, ly: number, lv: number, yaw: number) => {
        addPropBox(mats.shipHullRed, 0.54, 0.24, 0.26, lu, ly + 0.12, lv, yaw, 0, 0, true);
        addPropBox(mats.agedBrass, 0.56, 0.04, 0.28, lu, ly + 0.262, lv, yaw);
        addPropBox(mats.agedBrass, 0.18, 0.07, 0.03, lu, ly + 0.32, lv, yaw);
      };

      const addRubbleCluster = (lu: number, lv: number, seedTag: number, count = 4) => {
        for (let r = 0; r < count; r++) {
          const ang = (seedTag * 1.7 + r * 1.57) % (Math.PI * 2);
          const dist = 0.12 + (r % 3) * 0.26;
          const sx = 0.22 + ((seedTag + r * 3) % 5) * 0.06;
          const sy = 0.12 + ((seedTag + r * 2) % 4) * 0.05;
          const sz = 0.20 + ((seedTag + r) % 4) * 0.06;
          const rx = lu + Math.cos(ang) * dist;
          const rz = lv + Math.sin(ang) * dist;
          const m = new THREE.Mesh(
            rubbleGeo,
            r % 3 === 0 ? mats.rubbleStone : r % 3 === 1 ? mats.sootConcrete : mats.darkBrick
          );
          m.scale.set(sx, sy, sz);
          m.position.set(rx, DIAG_FLOOR_Y + sy * 0.38, rz);
          m.rotation.set(r * 0.6, seedTag + r * 1.1, r * 0.4);
          m.receiveShadow = true;
          diagGroup.add(m);
          if (sy >= 0.24) {
            pushDiagBoxCaster(rx, DIAG_FLOOR_Y + sy * 0.38, rz, sx, sy, sz, seedTag + r);
          }
        }
      };

      // Zone A — SE Freight Pallet, Crate Stack, Oil Drums & Leaning Tools (lu = +9.2, lv = -3.8)
      addPropBox(mats.weatheredWood, 2.5, 0.10, 2.0, 9.2, DIAG_FLOOR_Y + 0.05, -3.8, 0.18, 0, 0, true);
      const zoneABaseY = DIAG_FLOOR_Y + 0.104;
      addPropBox(mats.crateWood, 1.15, 0.98, 1.05, 8.65, zoneABaseY + 0.49, -4.15, 0.14, 0, 0, true, true);
      addPropBox(mats.mahoganyWood, 1.02, 1.16, 0.98, 9.85, zoneABaseY + 0.58, -3.95, -0.22, 0, 0, true, true);
      addPropBox(mats.crateWood, 0.96, 0.84, 0.92, 9.15, zoneABaseY + 0.42, -3.02, 0.34, 0, 0, true, true);
      addPropBox(mats.weatheredWood, 0.82, 0.72, 0.80, 8.70, zoneABaseY + 0.984 + 0.36, -4.12, -0.45, 0, 0, true);
      addPropBox(mats.crateWood, 0.74, 0.68, 0.74, 9.82, zoneABaseY + 1.164 + 0.34, -3.92, 0.42, 0, 0, true);
      addPropBox(mats.crateWood, 0.54, 0.50, 0.52, 8.68, zoneABaseY + 1.708 + 0.25, -4.10, 0.28, 0, 0, true);
      // Leaning freight crate + drums + pickaxe/shovel
      addPropBox(mats.crateWood, 0.72, 0.70, 0.72, 7.62, DIAG_FLOOR_Y + 0.41, -3.62, 0.22, 0.32, 0, true, true);
      addOilDrum(10.75, -3.25, 0.4);
      addOilDrum(10.55, -4.45, -0.3);
      addLeaningTool('pickaxe', 8.58, -2.52, -0.2, 0.36);
      addLeaningTool('shovel', 9.75, -2.52, 0.3, 0.34);

      // Zone B — East Mechanic's Workbench, Bench Vise, Tools & A-Frame Step Ladder (lu = +10.2, lv = +4.2)
      addPropBox(mats.mahoganyWood, 2.4, 0.10, 0.96, 10.2, DIAG_FLOOR_Y + 0.90, 4.2, -0.35, 0, 0, true, true);
      addPropBox(mats.weatheredWood, 2.1, 0.06, 0.74, 10.2, DIAG_FLOOR_Y + 0.30, 4.2, -0.35, 0, 0, true);
      for (const legU of [-0.98, 0.98]) {
        for (const legV of [-0.36, 0.36]) {
          const cosB = Math.cos(-0.35);
          const sinB = Math.sin(-0.35);
          addPropBox(
            mats.rustedIron,
            0.09,
            0.85,
            0.09,
            10.2 + legU * cosB + legV * sinB,
            DIAG_FLOOR_Y + 0.425,
            4.2 - legU * sinB + legV * cosB,
            -0.35
          );
        }
      }
      // Workbench top props & tools
      const benchTopY = DIAG_FLOOR_Y + 0.954;
      addPropBox(mats.monorailSteel, 0.22, 0.18, 0.26, 9.38, benchTopY + 0.09, 4.46, -0.35);
      addPropBox(mats.agedBrass, 0.30, 0.03, 0.03, 9.38, benchTopY + 0.12, 4.62, -0.35);
      addToolbox(10.15, benchTopY, 4.02, -0.18);
      // Sledgehammer & wrench spanners on bench
      addPropBox(mats.weatheredWood, 0.72, 0.045, 0.045, 10.88, benchTopY + 0.022, 4.42, -0.58);
      addPropBox(mats.monorailSteel, 0.10, 0.10, 0.22, 11.18, benchTopY + 0.05, 4.56, -0.58);
      addPropBox(mats.rustedIron, 0.36, 0.025, 0.05, 10.65, benchTopY + 0.015, 3.86, 0.32);
      addPropBox(mats.rustedIron, 0.28, 0.025, 0.04, 10.82, benchTopY + 0.015, 4.10, -0.92);
      // Unlit brass inspection lantern on bench corner
      addPropCyl(mats.agedBrass, 0.09, 0.11, 0.26, 8, 11.12, benchTopY + 0.13, 3.85);
      addPropBox(mats.monorailSteel, 0.14, 0.03, 0.14, 11.12, benchTopY + 0.28, 3.85);
      // Wooden A-Frame Step Ladder nearby (lu = +8.2, lv = +5.6)
      for (const side of [-1, 1]) {
        const legOff = side * 0.34;
        const cosL = Math.cos(0.45);
        const sinL = Math.sin(0.45);
        for (const st of [-0.26, 0.26]) {
          addPropBox(
            mats.weatheredWood,
            0.07,
            1.78,
            0.09,
            8.2 + st * cosL + legOff * sinL,
            DIAG_FLOOR_Y + 0.87,
            5.6 - st * sinL + legOff * cosL,
            0.45,
            side * 0.20,
            0,
            true
          );
        }
      }
      for (let r = 0; r < 5; r++) {
        const ry = DIAG_FLOOR_Y + 0.30 + r * 0.29;
        const rOff = -(1.55 - r * 0.29) * Math.sin(0.20);
        const cosL = Math.cos(0.45);
        const sinL = Math.sin(0.45);
        addPropBox(mats.mahoganyWood, 0.58, 0.04, 0.11, 8.2 + rOff * sinL, ry, 5.6 + rOff * cosL, 0.45);
      }
      addPropBox(mats.agedBrass, 0.04, 0.04, 0.62, 8.2, DIAG_FLOOR_Y + 0.92, 5.6, 0.45);
      {
        const [wxL, wzL] = localRotatedToWorldXZ(8.2, 5.6, cx, cz, DIAG_ROT_Y);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(wxL, wzL, DIAG_ROT_Y + 0.45, 0, 0, 0.38, 0.56, DIAG_FLOOR_Y + 1.8, DIAG_FLOOR_Y - 0.1)
        );
      }

      // Zone C — South Track Repair Yard: Spare Rails, Sawhorses, Hand Saw & Crowbar (lu = +1.8, lv = +10.2)
      for (const dOff of [-1.45, 1.45]) {
        addPropBox(mats.mahoganyWood, 0.26, 0.12, 1.35, 1.8 + dOff, DIAG_FLOOR_Y + 0.06, 10.2, 0.12, 0, 0, true);
      }
      for (const rOff of [-0.36, 0, 0.36]) {
        addPropBox(mats.agedBrass, 4.4, 0.14, 0.14, 1.8, DIAG_FLOOR_Y + 0.194, 10.2 + rOff, 0.12, 0, 0, true);
      }
      {
        const [wxR, wzR] = localRotatedToWorldXZ(1.8, 10.2, cx, cz, DIAG_ROT_Y);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(wxR, wzR, DIAG_ROT_Y + 0.12, 0, 0, 2.25, 0.72, DIAG_FLOOR_Y + 0.5, DIAG_FLOOR_Y - 0.1)
        );
      }
      // Two wooden sawhorses & plank with hand saw laid on top (lu = +4.2, lv = +9.4)
      for (const shU of [-0.85, 0.85]) {
        addPropBox(mats.weatheredWood, 0.12, 0.09, 0.92, 4.2 + shU, DIAG_FLOOR_Y + 0.72, 9.4, 0.08, 0, 0, true);
        for (const sgn of [-1, 1]) {
          addPropBox(mats.weatheredWood, 0.07, 0.76, 0.07, 4.2 + shU, DIAG_FLOOR_Y + 0.36, 9.4 + sgn * 0.26, 0.08, sgn * -0.22, 0);
        }
      }
      addPropBox(mats.weatheredWood, 2.55, 0.055, 0.32, 4.2, DIAG_FLOOR_Y + 0.795, 9.4, 0.08, 0, 0, true, true);
      addPropBox(mats.monorailSteel, 0.62, 0.02, 0.14, 4.15, DIAG_FLOOR_Y + 0.835, 9.42, 0.42);
      addPropBox(mats.mahoganyWood, 0.14, 0.04, 0.16, 4.46, DIAG_FLOOR_Y + 0.845, 9.30, 0.42);
      addToolbox(2.6, DIAG_FLOOR_Y, 9.25, -0.4);
      addLeaningTool('crowbar', 3.45, 9.35, 0.6, 0.42);

      // Zone D — North/NE Crate Bay & Wheelbarrow Loaded With Rubble (lu = -1.2, lv = -10.0)
      addPropBox(mats.crateWood, 1.05, 0.94, 0.98, -1.65, DIAG_FLOOR_Y + 0.47, -10.2, -0.18, 0, 0, true, true);
      addPropBox(mats.weatheredWood, 0.96, 0.82, 0.90, -0.45, DIAG_FLOOR_Y + 0.41, -9.95, 0.26, 0, 0, true, true);
      addPropBox(mats.crateWood, 0.76, 0.66, 0.74, -1.55, DIAG_FLOOR_Y + 0.944 + 0.33, -10.18, 0.38, 0, 0, true);
      addOilDrum(-2.65, -9.85, 0.2);
      // Maintenance Wheelbarrow (lu = +0.85, lv = -9.55, yaw = 0.75)
      {
        const wbU = 0.85;
        const wbV = -9.55;
        const wbYaw = 0.75;
        addPropBox(mats.weatheredWood, 0.92, 0.34, 0.64, wbU, DIAG_FLOOR_Y + 0.44, wbV, wbYaw, 0, 0, true, true);
        addPropBox(mats.weatheredWood, 1.56, 0.05, 0.05, wbU - 0.14 * Math.cos(wbYaw), DIAG_FLOOR_Y + 0.42, wbV + 0.14 * Math.sin(wbYaw) - 0.24, wbYaw);
        addPropBox(mats.weatheredWood, 1.56, 0.05, 0.05, wbU - 0.14 * Math.cos(wbYaw), DIAG_FLOOR_Y + 0.42, wbV + 0.14 * Math.sin(wbYaw) + 0.24, wbYaw);
        addPropBox(mats.rustedIron, 0.06, 0.26, 0.06, wbU - 0.32 * Math.cos(wbYaw) + 0.22 * Math.sin(wbYaw), DIAG_FLOOR_Y + 0.14, wbV + 0.32 * Math.sin(wbYaw) + 0.22 * Math.cos(wbYaw), wbYaw);
        addPropBox(mats.rustedIron, 0.06, 0.26, 0.06, wbU - 0.32 * Math.cos(wbYaw) - 0.22 * Math.sin(wbYaw), DIAG_FLOOR_Y + 0.14, wbV + 0.32 * Math.sin(wbYaw) - 0.22 * Math.cos(wbYaw), wbYaw);
        addPropCyl(mats.carTire, 0.22, 0.22, 0.10, 10, wbU + 0.66 * Math.cos(wbYaw), DIAG_FLOOR_Y + 0.22, wbV - 0.66 * Math.sin(wbYaw), wbYaw, Math.PI * 0.5, 0);
        // Rubble load inside wheelbarrow tray
        for (const [roU, roV] of [
          [-0.14, -0.08],
          [0.12, 0.06],
          [0.02, -0.10],
        ]) {
          const rMesh = new THREE.Mesh(rubbleGeo, mats.rubbleStone);
          rMesh.scale.set(0.28, 0.22, 0.26);
          rMesh.position.set(wbU + roU, DIAG_FLOOR_Y + 0.64, wbV + roV);
          rMesh.rotation.set(0.5, roU * 4, 0.3);
          diagGroup.add(rMesh);
        }
        addLeaningTool('shovel', -0.95, -9.2, 0.55, 0.35);
      }

      // Zone E — SW Conduit Pipe Stack & Repair Crates (lu = -6.8, lv = +8.6)
      addPropBox(mats.crateWood, 0.94, 0.88, 0.92, -7.25, DIAG_FLOOR_Y + 0.44, 8.95, 0.32, 0, 0, true, true);
      addPropBox(mats.weatheredWood, 0.78, 0.68, 0.78, -6.15, DIAG_FLOOR_Y + 0.34, 9.35, -0.15, 0, 0, true, true);
      for (const chU of [-7.0, -5.8]) {
        addPropBox(mats.mahoganyWood, 0.16, 0.08, 0.84, chU, DIAG_FLOOR_Y + 0.04, 7.85, -0.25);
      }
      for (const [pyOff, pzOff] of [
        [0.18, -0.20],
        [0.18, 0.20],
        [0.36, 0.0],
      ]) {
        addPropCyl(mats.monorailSteel, 0.11, 0.11, 2.35, 8, -6.4, DIAG_FLOOR_Y + pyOff, 7.85 + pzOff, -0.25, 0, Math.PI * 0.5);
      }
      {
        const [wxP, wzP] = localRotatedToWorldXZ(-6.4, 7.85, cx, cz, DIAG_ROT_Y);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(wxP, wzP, DIAG_ROT_Y - 0.25, 0, 0, 1.22, 0.42, DIAG_FLOOR_Y + 0.55, DIAG_FLOOR_Y - 0.1)
        );
      }
      addToolbox(-6.0, DIAG_FLOOR_Y, 8.65, 0.7);
      addPropBox(mats.weatheredWood, 0.76, 0.05, 0.05, -7.2, DIAG_FLOOR_Y + 0.025, 8.2, 0.85);
      addPropBox(mats.monorailSteel, 0.12, 0.11, 0.24, -7.42, DIAG_FLOOR_Y + 0.055, 7.94, 0.85);

      // Zone F — NW Hall Flank Maintenance Nooks (clear of central Union runway & r = 15.6m outer promenade)
      addPropBox(mats.crateWood, 0.86, 0.82, 0.84, -10.8, DIAG_FLOOR_Y + 0.41, 6.4, 0.24, 0, 0, true, true);
      addOilDrum(-10.0, 7.25, 0.1);
      addLeaningTool('crowbar', -10.35, 5.95, 0.2, 0.32);

      addPropBox(mats.weatheredWood, 0.88, 0.76, 0.84, -11.4, DIAG_FLOOR_Y + 0.38, -6.2, -0.28, 0, 0, true, true);
      addPropBox(mats.crateWood, 0.64, 0.58, 0.64, -11.38, DIAG_FLOOR_Y + 0.764 + 0.29, -6.18, 0.36, 0, 0, true);

      // Low-profile Floor Rubble & Scattered Cut Timber Planks (distinct y heights prevent plank-on-plank z-fighting)
      addRubbleCluster(7.8, -5.8, 11, 4);
      addRubbleCluster(6.5, 6.8, 23, 4);
      addRubbleCluster(-2.8, -11.4, 37, 5);
      addRubbleCluster(-5.4, 6.2, 41, 4);
      addRubbleCluster(-10.2, -7.2, 53, 3);
      addPropBox(mats.weatheredWood, 1.65, 0.045, 0.24, 7.2, DIAG_FLOOR_Y + 0.023, -1.9, 0.42);
      addPropBox(mats.mahoganyWood, 1.25, 0.05, 0.22, 6.9, DIAG_FLOOR_Y + 0.072, -1.6, -0.36);
      addPropBox(mats.weatheredWood, 1.48, 0.045, 0.22, 0.2, DIAG_FLOOR_Y + 0.023, 8.6, 0.65);
      addPropBox(mats.weatheredWood, 1.15, 0.045, 0.20, -10.5, DIAG_FLOOR_Y + 0.023, -5.4, 0.52);
    }

    // -------------------------------------------------------------------------
    // 6. Outer Wall Sconces & Strictly Wall-Only Shadow-Casting Lights (ZERO interior/ceiling lights)
    // -------------------------------------------------------------------------
    if (!rec.tunnelLights) rec.tunnelLights = [];
    const sconcePts: Array<{ lx: number; lz: number; dirX: number; dirZ: number }> = [];
    for (const lu of [-42, -32]) {
      for (const lv of [-THROAT_WALL_V + 0.4, THROAT_WALL_V - 0.4]) {
        const [sx, sz] = localRotatedToWorldXZ(lu, lv, 0, 0, DIAG_ROT_Y);
        const [dx, dz] = localRotatedToWorldXZ(0, lv > 0 ? -1 : 1, 0, 0, DIAG_ROT_Y);
        sconcePts.push({ lx: sx, lz: sz, dirX: dx, dirZ: dz });
      }
    }
    const loopWallSconceCount = 12;
    for (let i = 0; i < loopWallSconceCount; i++) {
      const q = THREE.MathUtils.lerp(-halfLoop + 8.5, halfLoop - 8.5, i / (loopWallSconceCount - 1));
      evalRedTrackPoint(q, _pt);
      const tOffset =
        Math.abs(q) >= halfArc2
          ? THREE.MathUtils.smoothstep(
              (halfLoop - Math.abs(q)) / RED_LOOP_ARC1_LEN,
              0,
              1
            )
          : 1;
      const wallOff = THREE.MathUtils.lerp(
        THROAT_WALL_V - DIAG_TRACK_V,
        LOOP_OUTER_R - RED_LOOP_RADIUS,
        tOffset
      );
      const lu = _pt.u - RED_LOOP_CENTER_U - _pt.tv * (wallOff - 0.4);
      const lv = _pt.v + _pt.tu * (wallOff - 0.4);
      const [sx, sz] = localRotatedToWorldXZ(lu, lv, 0, 0, DIAG_ROT_Y);
      const hLen = Math.hypot(-sx, -sz) || 1;
      sconcePts.push({ lx: sx, lz: sz, dirX: -sx / hLen, dirZ: -sz / hLen });
    }

    const shadeGeo = regTmp(new THREE.BoxGeometry(0.34, 0.16, 0.24));
    const bulbGeo = regTmp(new THREE.SphereGeometry(0.15, 8, 8));
    for (let i = 0; i < sconcePts.length; i++) {
      const { lx, lz } = sconcePts[i];
      const shade = new THREE.Mesh(shadeGeo, mats.agedBrass);
      shade.position.set(lx, -12.72, lz);
      const bulb = new THREE.Mesh(bulbGeo, mats.windowWarmLit);
      bulb.position.set(lx, -12.86, lz);
      protoGroup.add(shade, bulb);
    }

    // Bake underground group
    const bakedParts: BakedStaticPart[] = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < bakedParts.length; i++) {
      const p = bakedParts[i];
      const m = new THREE.Mesh(p.geo, p.mat);
      m.renderOrder = p.renderOrder;
      m.receiveShadow = p.receiveShadow;
      rec.undergroundGroup.add(m);
    }
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

    if (!rec.undergroundOccluders) rec.undergroundOccluders = [];
    const loopOccs: StaticOccluderRecord[] = [];
    for (let i = 0; i < ugCasters.length; i++) {
      const occ = buildStaticOccluderRecord(ugCasters[i]);
      loopOccs.push(occ);
      rec.undergroundOccluders.push(occ);
    }

    const cosInnerLoop = Math.cos(0.5);
    const cosOuterLoop = Math.cos(1.24);
    const sinOuterLoop = Math.sin(1.24);
    for (let i = 0; i < sconcePts.length; i++) {
      const { lx, lz, dirX, dirZ } = sconcePts[i];
      const wx = cx + lx;
      const wz = cz + lz;
      const anch: LightAnchor = {
        worldPos: new THREE.Vector3(wx, -12.86, wz),
        color: 0xffb866,
        baseIntensity: 1.35,
        distance: 34,
        decay: 1.4,
        phase: rng() * Math.PI * 2,
        isUnderground: true,
        hasConeShadow: true,
      };
      rec.lightAnchors.push(anch);

      const dir = new THREE.Vector3(dirX * 0.94, -0.34, dirZ * 0.94).normalize();
      const cone: ConeLightData = {
        id: `${rec.key}_red_loop_wall_${i}`,
        origin: new THREE.Vector3(wx, -12.86, wz),
        direction: dir,
        cosInner: cosInnerLoop,
        cosOuter: cosOuterLoop,
        sinOuter: sinOuterLoop,
        range: 34,
        color: 0xffb866,
        intensity: 0.062,
        isUnderground: true,
      };
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        loopOccs,
        cone,
        38,
        -1,
        -1,
        0.035
      );
      rec.tunnelLights.push(cone);
    }

    // -------------------------------------------------------------------------
    // 7. Surface Service Entrance Headhouse ("Redline Harbourfront Loop. Service Entrance Only.")
    // -------------------------------------------------------------------------
    const surfGroup = new THREE.Group();
    const surfTmp: THREE.BufferGeometry[] = [];
    const addSurfBox = (
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, 8, 8);
      surfTmp.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(lx, ly, lz);
      surfGroup.add(m);
    };

    // Corner spandrel plates sealing outside the octagon inside the 4.6x4.6 sidewalk cutout
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addSurfBox(mats.monorailSteel, 1.0, 0.14, 1.0, sx * 1.92, 0.066, sz * 1.92);
      }
    }
    // South threshold vestibule plate up to doorway cutout edge (z <= 2.30, zero coplanar overlap with sidewalk)
    addSurfBox(mats.monorailSteel, 2.2, 0.14, 0.6, 0, 0.07, 2.02);

    // Industrial riveted iron & concrete headhouse enclosure (North, West, East, South jambs + doorway lintel)
    addSurfBox(mats.sootConcrete, HEADHOUSE_HALF * 2, 3.16, 0.24, 0, 1.72, -2.3);
    addSurfBox(mats.sootConcrete, 0.24, 3.16, HEADHOUSE_HALF * 2, -2.3, 1.72, 0);
    addSurfBox(mats.sootConcrete, 0.24, 3.16, HEADHOUSE_HALF * 2, 2.3, 1.72, 0);
    addSurfBox(mats.sootConcrete, 1.36, 3.16, 0.24, -1.74, 1.72, 2.3);
    addSurfBox(mats.sootConcrete, 1.36, 3.16, 0.24, 1.74, 1.72, 2.3);
    addSurfBox(mats.monorailSteel, 2.24, 0.68, 0.28, 0, 2.98, 2.3);

    // Corner pilasters & copper roof pavilion
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addSurfBox(mats.monorailSteel, 0.36, 3.24, 0.36, sx * 2.32, 1.76, sz * 2.32);
      }
    }
    addSurfBox(mats.verdigrisCopper, 5.1, 0.28, 5.1, 0, 3.44, 0);
    addSurfBox(mats.verdigrisCopper, 4.2, 0.34, 4.2, 0, 3.74, 0);

    // Service Beacon Globe + Warm Doorway Sconce
    const beaconGeo = new THREE.SphereGeometry(0.18, 10, 8);
    surfTmp.push(beaconGeo);
    const beacon = new THREE.Mesh(beaconGeo, redSigMat);
    beacon.position.set(0, 4.02, 0);
    surfGroup.add(beacon);

    // Surface Colliders (walls + South jambs leaving x in [-1.06, 1.06] clear!)
    rec.colliders.push(
      localBoxToWorldAABB(cx, cz, 0, 0, -2.3, HEADHOUSE_HALF, 0.16, 3.5, -0.2),
      localBoxToWorldAABB(cx, cz, 0, -2.3, 0, 0.16, HEADHOUSE_HALF, 3.5, -0.2),
      localBoxToWorldAABB(cx, cz, 0, 2.3, 0, 0.16, HEADHOUSE_HALF, 3.5, -0.2),
      localBoxToWorldAABB(cx, cz, 0, -1.74, 2.3, 0.68, 0.16, 3.5, -0.2),
      localBoxToWorldAABB(cx, cz, 0, 1.74, 2.3, 0.68, 0.16, 3.5, -0.2)
    );

    const bakedSurf = bakeGroupToParts(surfGroup, regGeo);
    for (let i = 0; i < bakedSurf.length; i++) {
      const p = bakedSurf[i];
      const m = new THREE.Mesh(p.geo, p.mat);
      m.castShadow = !ctx.isSoftwareGl;
      m.receiveShadow = p.receiveShadow;
      rec.surfaceGroup.add(m);
    }
    for (let i = 0; i < surfTmp.length; i++) surfTmp[i].dispose();

    // Service Entrance Signs (South Harbor-facing doorway header & North street-facing plaque)
    const serviceSignMat = mats.createRedLineSignMaterial(
      'Redline Harbourfront Loop.',
      'Service Entrance Only.'
    );
    const signGeo = regGeo(new THREE.BoxGeometry(3.8, 0.98, 0.14));
    const southSign = new THREE.Mesh(signGeo, serviceSignMat);
    southSign.position.set(0, 2.98, 2.48);
    const northSign = new THREE.Mesh(signGeo, serviceSignMat);
    northSign.position.set(0, 2.98, -2.48);
    rec.surfaceGroup.add(southSign, northSign);

    rec.hasDiagonalTunnel = true;
    rec.redLoopEntrance = new THREE.Vector3(cx, 0.14, cz);
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -20);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 44);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 44);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 44);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 44);
  }

  return {
    attachRedLineHarbourfrontLoop,
  };
}
