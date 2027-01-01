import * as THREE from 'three';
import { CityBlockRecord, CollisionBox } from '../../types/world';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  MIDTOWN_RADIUS_BLOCKS,
  OCEAN_START_BZ,
  applyBoxWorldUVs,
  bakeGroupToParts,
  classifyBlockKind,
  getLowriseRotSteps,
  isInsideOppositeUnionPlatform,
  localBoxToWorldAABB,
  pushLightAnchor,
  worldToLocalXZ,
} from './shared';
import { isLocalInRomanGardenBasin } from './romanGarden';
import {
  STREETCAR_POLE_WIRE_Y,
  STREETCAR_QUAY_WORLD_Z,
  STREETCAR_TRACK_HALF_SEP,
  STREETCAR_WIRE_HEIGHT,
  StreetcarNetwork,
  StreetcarTrackData,
  StreetcarTrackSegment,
} from './streetcarNetwork';
import { CarParkingBay, getBrownstoneCarBays } from './truckYards';
import { isPointInWestRailClearance } from './westRailNetwork';
import {
  evalRiverBridgeDeckAt,
  isPointInRiverChannel,
  isRiverBlock,
  isRiverBlockingNSStreet,
} from './riverNetwork';

export interface StreetcarTrackGenerator {
  attachStreetcarInfrastructure: (rec: CityBlockRecord) => void;
}

/**
 * Generates surface streetcar grooved rails, overhead trolley contact wires,
 * transverse span wires anchored to nearby buildings or fluted cast-iron poles,
 * curve pull-off wires, and illuminated 2-block "STREETCAR STOP" signposts.
 */
export function createStreetcarTrackGenerator(
  ctx: CityBuilderContext,
  network: StreetcarNetwork
): StreetcarTrackGenerator {
  const {
    seed,
    isSoftwareGl,
    mats,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;

  const UP = new THREE.Vector3(0, 1, 0);

  function blockOwnerAt(wx: number, wz: number): [number, number] {
    return [
      Math.floor((wx + GRID_STEP * 0.5 + 0.001) / GRID_STEP),
      Math.floor((wz + GRID_STEP * 0.5 + 0.001) / GRID_STEP),
    ];
  }

  function hasColliderNear(
    colliders: CollisionBox[],
    wx: number,
    wz: number,
    rad: number,
    yCheck = 1.0
  ): boolean {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.maxY < yCheck) continue;
      if (c.minY !== undefined && c.minY > yCheck + 1.5) continue;
      if (wx + rad > c.minX && wx - rad < c.maxX && wz + rad > c.minZ && wz - rad < c.maxZ) {
        if (c.obb) {
          const dx = wx - c.obb.cx;
          const dz = wz - c.obb.cz;
          const lu = dx * c.obb.cos - dz * c.obb.sin;
          const lv = dx * c.obb.sin + dz * c.obb.cos;
          if (Math.abs(lu) < c.obb.hx + rad && Math.abs(lv) < c.obb.hz + rad) return true;
          continue;
        }
        return true;
      }
    }
    return false;
  }

  function attachStreetcarInfrastructure(rec: CityBlockRecord): void {
    if (rec.bz >= OCEAN_START_BZ) return;

    const routes = network.getRoutesNearBlock(rec.bx, rec.bz);
    if (routes.length === 0) return;

    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const streetcarCasters: StaticShadowCaster[] = [];

    const ownsPoint = (wx: number, wz: number): boolean => {
      const [obx, obz] = blockOwnerAt(wx, wz);
      return obx === rec.bx && obz === rec.bz;
    };

    const addLocalCylinderBetween = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      radius: number,
      radialSegs: number,
      mat: THREE.Material
    ) => {
      const v0 = new THREE.Vector3(x0 - cx, y0, z0 - cz);
      const v1 = new THREE.Vector3(x1 - cx, y1, z1 - cz);
      const delta = new THREE.Vector3().subVectors(v1, v0);
      const len = delta.length();
      if (len < 0.02) return;
      const geo = regTmp(new THREE.CylinderGeometry(radius, radius, len, radialSegs));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(v0).addScaledVector(delta, 0.5);
      mesh.quaternion.setFromUnitVectors(UP, delta.divideScalar(len));
      bakeGroup.add(mesh);
    };

    const addLocalRailStrip = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      nx0: number,
      nz0: number,
      nx1: number,
      nz1: number,
      latOff: number,
      width: number,
      height: number,
      yCenterOff: number,
      mat: THREE.Material
    ) => {
      const ax = x0 + nx0 * latOff - cx;
      const az = z0 + nz0 * latOff - cz;
      const bx = x1 + nx1 * latOff - cx;
      const bz = z1 + nz1 * latOff - cz;
      const dx = bx - ax;
      const dy = y1 - y0;
      const dz = bz - az;
      const horiz = Math.hypot(dx, dz);
      const len = Math.hypot(horiz, dy);
      if (len < 0.02) return;

      // Curved rail segments use distinct endpoint normals: build an exact radial-mitered
      // hexahedral prism so both inner and outer rails match their true concentric radii
      // with zero outer-rail gaps and zero coplanar overlap at segment joints.
      if (Math.hypot(nx1 - nx0, nz1 - nz0) >= 1e-5) {
        const halfW = width * 0.5;
        const halfH = height * 0.5;
        const offL = latOff - halfW;
        const offR = latOff + halfW;

        const x0L = x0 + nx0 * offL - cx;
        const z0L = z0 + nz0 * offL - cz;
        const x0R = x0 + nx0 * offR - cx;
        const z0R = z0 + nz0 * offR - cz;

        const x1L = x1 + nx1 * offL - cx;
        const z1L = z1 + nz1 * offL - cz;
        const x1R = x1 + nx1 * offR - cx;
        const z1R = z1 + nz1 * offR - cz;

        const y0B = y0 + yCenterOff - halfH;
        const y0T = y0 + yCenterOff + halfH;
        const y1B = y1 + yCenterOff - halfH;
        const y1T = y1 + yCenterOff + halfH;

        const positions = new Float32Array(36 * 3);
        const uvs = new Float32Array(36 * 2);
        let pIdx = 0;
        let uIdx = 0;
        const pushQuad = (
          ax_: number, ay_: number, az_: number,
          bx_: number, by_: number, bz_: number,
          cx_: number, cy_: number, cz_: number,
          dx_: number, dy_: number, dz_: number
        ) => {
          positions[pIdx++] = ax_; positions[pIdx++] = ay_; positions[pIdx++] = az_;
          positions[pIdx++] = bx_; positions[pIdx++] = by_; positions[pIdx++] = bz_;
          positions[pIdx++] = cx_; positions[pIdx++] = cy_; positions[pIdx++] = cz_;
          positions[pIdx++] = ax_; positions[pIdx++] = ay_; positions[pIdx++] = az_;
          positions[pIdx++] = cx_; positions[pIdx++] = cy_; positions[pIdx++] = cz_;
          positions[pIdx++] = dx_; positions[pIdx++] = dy_; positions[pIdx++] = dz_;
          uvs[uIdx++] = 0; uvs[uIdx++] = 0;
          uvs[uIdx++] = 1; uvs[uIdx++] = 0;
          uvs[uIdx++] = 1; uvs[uIdx++] = 1;
          uvs[uIdx++] = 0; uvs[uIdx++] = 0;
          uvs[uIdx++] = 1; uvs[uIdx++] = 1;
          uvs[uIdx++] = 0; uvs[uIdx++] = 1;
        };

        // Top (+U)
        pushQuad(x0L, y0T, z0L, x0R, y0T, z0R, x1R, y1T, z1R, x1L, y1T, z1L);
        // Bottom (-U)
        pushQuad(x0L, y0B, z0L, x1L, y1B, z1L, x1R, y1B, z1R, x0R, y0B, z0R);
        // Right (+N)
        pushQuad(x0R, y0B, z0R, x1R, y1B, z1R, x1R, y1T, z1R, x0R, y0T, z0R);
        // Left (-N)
        pushQuad(x0L, y0B, z0L, x0L, y0T, z0L, x1L, y1T, z1L, x1L, y1B, z1L);
        // Start cap (-T)
        pushQuad(x0L, y0B, z0L, x0R, y0B, z0R, x0R, y0T, z0R, x0L, y0T, z0L);
        // End cap (+T)
        pushQuad(x1L, y1B, z1L, x1L, y1T, z1L, x1R, y1T, z1R, x1R, y1B, z1R);

        const geo = regTmp(new THREE.BufferGeometry());
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        geo.computeVertexNormals();

        const m = new THREE.Mesh(geo, mat);
        m.receiveShadow = true;
        bakeGroup.add(m);
        return;
      }

      const geo = regTmp(new THREE.BoxGeometry(width, height, len + 0.015));
      const m = new THREE.Mesh(geo, mat);
      m.position.set((ax + bx) * 0.5, (y0 + y1) * 0.5 + yCenterOff, (az + bz) * 0.5);
      const yaw = Math.atan2(dx, dz);
      const pitch = Math.atan2(dy, Math.max(1e-4, horiz));
      m.rotation.order = 'YXZ';
      m.rotation.y = yaw;
      m.rotation.x = -pitch;
      m.receiveShadow = true;
      bakeGroup.add(m);
    };

    const placedPolePositions: Array<{ x: number; z: number; wireY: number }> = [];
    const emittedLineIntervals = new Map<string, Array<[number, number]>>();
    const emittedArcKeys = new Set<string>();
    const emittedSpanKeys = new Set<string>();
    const emittedStopKeys = new Set<string>();

    const claimUncoveredIntervals = (
      key: string,
      a: number,
      b: number
    ): Array<[number, number]> => {
      if (b - a < 0.05) return [];
      const existing = emittedLineIntervals.get(key) ?? [];
      let uncovered: Array<[number, number]> = [[a, b]];
      for (let i = 0; i < existing.length; i++) {
        const [ea, eb] = existing[i];
        const next: Array<[number, number]> = [];
        for (let j = 0; j < uncovered.length; j++) {
          const [ua, ub] = uncovered[j];
          if (eb <= ua + 0.02 || ea >= ub - 0.02) {
            next.push([ua, ub]);
          } else {
            if (ea - ua > 0.05) next.push([ua, ea]);
            if (ub - eb > 0.05) next.push([eb, ub]);
          }
        }
        uncovered = next;
        if (uncovered.length === 0) break;
      }
      if (uncovered.length > 0) {
        existing.push(...uncovered);
        emittedLineIntervals.set(key, existing);
      }
      return uncovered;
    };

    const isInsideUnionPlatformFootprint = (wx: number, wz: number): boolean =>
      (Math.abs(wx) >= 26.2 && Math.abs(wx) <= 30.6 && Math.abs(wz) <= 16.8) ||
      isInsideOppositeUnionPlatform(wx, wz, 0.35);

    const brownstoneBayCache = new Map<string, CarParkingBay[]>();
    const isNearBrownstoneCarBay = (wx: number, wz: number): boolean => {
      const pbx = Math.round(wx / GRID_STEP);
      const pbz = Math.round(wz / GRID_STEP);
      const bKey = `${pbx},${pbz}`;
      let bays = brownstoneBayCache.get(bKey);
      if (!bays) {
        bays = getBrownstoneCarBays(seed, pbx, pbz, (tx, tz, pad) =>
          network.isPointNearTrack(tx, tz, pad)
        );
        brownstoneBayCache.set(bKey, bays);
      }
      for (let bi = 0; bi < bays.length; bi++) {
        const bay = bays[bi];
        const dx = wx - bay.parkX;
        const dz = wz - bay.parkZ;
        const along = dx * bay.parkFwdX + dz * bay.parkFwdZ;
        const lat = -dx * bay.parkFwdZ + dz * bay.parkFwdX;
        if (along > -13.5 && along < 11.5 && Math.abs(lat) < 2.6) {
          return true;
        }
      }
      return false;
    };

    // Sidewalk strips in front of alley mouths, in block-local coordinates. Storefront
    // service alleys and brownstone mews run along local X between the rear walls
    // (|z| < 5.8); district blocks have narrow cross alleys between their four towers.
    const ALLEY_MOUTH_PAD = 0.9;
    const ALLEY_SIDEWALK_MIN = 18.5;
    const isInFrontOfAlleyMouth = (wx: number, wz: number): boolean => {
      const abx = Math.round(wx / GRID_STEP);
      const abz = Math.round(wz / GRID_STEP);
      const kind = classifyBlockKind(seed, abx, abz);
      const acx = abx * GRID_STEP;
      const acz = abz * GRID_STEP;
      if (kind === 'storefront' || kind === 'brownstone') {
        const [lx, lz] = worldToLocalXZ(wx, wz, acx, acz, getLowriseRotSteps(seed, abx, abz));
        return Math.abs(lx) >= ALLEY_SIDEWALK_MIN && Math.abs(lz) < 5.8 + ALLEY_MOUTH_PAD;
      }
      if (kind === 'district') {
        const lx = wx - acx;
        const lz = wz - acz;
        const inSpan = (v: number, lo: number, hi: number) =>
          v > lo - ALLEY_MOUTH_PAD && v < hi + ALLEY_MOUTH_PAD;
        // North/south mouths of the N-S alley, west/east mouths of the E-W alley
        if (lz <= -ALLEY_SIDEWALK_MIN && inSpan(lx, -2.0, 2.5)) return true;
        if (lz >= ALLEY_SIDEWALK_MIN && inSpan(lx, -0.5, 2.5)) return true;
        if (lx <= -ALLEY_SIDEWALK_MIN && inSpan(lz, -1.0, 3.0)) return true;
        if (lx >= ALLEY_SIDEWALK_MIN && inSpan(lz, -0.5, 2.5)) return true;
      }
      return false;
    };

    const isPointOnSidewalkOrQuay = (wx: number, wz: number): boolean => {
      const mbx = Math.round(wx / GRID_STEP);
      const mbz = Math.round(wz / GRID_STEP);
      if (mbz >= OCEAN_START_BZ) return false;
      const lx = wx - mbx * GRID_STEP;
      const lz = wz - mbz * GRID_STEP;
      if (mbz === 1) {
        if (mbx === 0 && wx >= 3.5 && wx <= 22.5 && wz >= 98.0) {
          return false;
        }
        return (Math.abs(lx) <= 28.7 && lz >= -28.7 && lz <= 34.4) || (lz >= 29.2 && lz <= 34.4);
      }
      return Math.abs(lx) <= 28.7 && Math.abs(lz) <= 28.7;
    };

    const isPoleGeomClear = (wx: number, wz: number): boolean => {
      if (!isPointOnSidewalkOrQuay(wx, wz)) {
        return false;
      }
      if (isInsideUnionPlatformFootprint(wx, wz)) {
        return false;
      }
      if (
        network.isPointNearTrack(wx, wz, 2.35) ||
        network.isPointInStreetcarClearance(wx, wz, 0.75) ||
        isPointInWestRailClearance(wx, wz, 0.85)
      ) {
        return false;
      }
      if (isNearBrownstoneCarBay(wx, wz)) {
        return false;
      }
      if (isInFrontOfAlleyMouth(wx, wz)) {
        return false;
      }
      if (isPointInRiverChannel(wx, wz, 2.5)) {
        const brSide = evalRiverBridgeDeckAt(wx, wz, undefined, 0.25);
        const onRampSidewalk = brSide.onBridge && brSide.onSidewalk;
        const mbx = Math.round(wx / GRID_STEP);
        const mbz = Math.round(wz / GRID_STEP);
        const lx = wx - mbx * GRID_STEP;
        const lz = wz - mbz * GRID_STEP;
        const onRetainingSidewalk =
          Math.hypot(mbx, mbz) <= MIDTOWN_RADIUS_BLOCKS + 0.5 &&
          isRiverBlock(mbx, mbz) &&
          Math.abs(lz) <= 29.0 &&
          ((lx <= -26.6 && lx > -29.0 && !isRiverBlockingNSStreet(mbx, mbz)) ||
            (lx >= 26.6 && lx < 29.0 && !isRiverBlockingNSStreet(mbx + 1, mbz)));
        if (!onRampSidewalk && !onRetainingSidewalk) {
          return false;
        }
      }
      return true;
    };

    const isInsideRecPitOrYard = (wx: number, wz: number): boolean => {
      if (rec.romanGarden && isLocalInRomanGardenBasin(rec.romanGarden, wx - cx, wz - cz, 0.5)) {
        return true;
      }
      if (rec.plazaSunken) {
        const [lx, lz] = worldToLocalXZ(
          wx,
          wz,
          rec.plazaSunken.worldX,
          rec.plazaSunken.worldZ,
          rec.plazaSunken.rotSteps
        );
        if (
          Math.abs(lx) <= rec.plazaSunken.basinHalf + 0.5 &&
          Math.abs(lz) <= rec.plazaSunken.basinHalf + 0.5
        ) {
          return true;
        }
      }
      if (rec.kind === 'green_yard') {
        if (
          Math.abs(wz - cz) < 27.15 &&
          !(rec.bx === 8 && wx - cx < -27.15) &&
          !(rec.bx === 12 && wx - cx > 27.15)
        ) {
          return true;
        }
      }
      return false;
    };

    const findPlacedPoleNear = (
      wx: number,
      wz: number,
      maxDist: number
    ): [number, number, number] | null => {
      let bestDist = maxDist;
      let bestPole: { x: number; z: number; wireY: number } | null = null;
      for (const p of placedPolePositions) {
        const d = Math.hypot(p.x - wx, p.z - wz);
        if (d <= bestDist) {
          bestDist = d;
          bestPole = p;
        }
      }
      return bestPole ? [bestPole.x, bestPole.wireY, bestPole.z] : null;
    };

    const addTractionPole = (
      wx: number,
      groundY: number,
      wz: number,
      onBridge = false
    ): [number, number, number] | null => {
      if (!ownsPoint(wx, wz)) {
        return null;
      }
      for (const p of placedPolePositions) {
        if (Math.hypot(p.x - wx, p.z - wz) < 3.5) return null;
      }
      if (onBridge) {
        if (
          network.isPointNearTrack(wx, wz, 2.2) ||
          network.isPointInStreetcarClearance(wx, wz, 0.75) ||
          isPointInWestRailClearance(wx, wz, 0.85)
        ) {
          return null;
        }
      } else {
        if (!isPoleGeomClear(wx, wz)) {
          return null;
        }
        if (isInsideRecPitOrYard(wx, wz)) {
          return null;
        }
        if (hasColliderNear(rec.colliders, wx, wz, 0.45, 0.8)) {
          return null;
        }
      }

      const wireY = groundY + (STREETCAR_POLE_WIRE_Y - 0.14);
      placedPolePositions.push({ x: wx, z: wz, wireY });

      const lx = wx - cx;
      const lz = wz - cz;
      const baseTopY = groundY + 0.68;
      const baseMesh = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.18, 0.24, 0.68, 8)),
        mats.streetcarPoleIron
      );
      baseMesh.position.set(lx, groundY + 0.34, lz);

      const shaftH = 6.10;
      const shaftMesh = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.085, 0.135, shaftH, 8)),
        mats.streetcarPoleIron
      );
      shaftMesh.position.set(lx, baseTopY + shaftH * 0.5, lz);

      const capMesh = new THREE.Mesh(
        regTmp(new THREE.SphereGeometry(0.11, 8, 6)),
        mats.streetcarPoleIron
      );
      capMesh.position.set(lx, baseTopY + shaftH + 0.04, lz);

      const collarMesh = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.125, 0.125, 0.12, 8)),
        mats.agedBrass
      );
      collarMesh.position.set(lx, wireY, lz);

      bakeGroup.add(baseMesh, shaftMesh, capMesh, collarMesh);

      rec.colliders.push(
        localBoxToWorldAABB(cx, cz, 0, lx, lz, 0.24, 0.24, groundY + 6.8, groundY - 0.3)
      );
      pushStaticBoxCaster(
        streetcarCasters,
        cx,
        cz,
        0,
        lx,
        groundY + 3.35,
        lz,
        0.24,
        6.7,
        0.24
      );
      return [wx, wireY, wz];
    };

    const addWallRosette = (wx: number, wy: number, wz: number, nx: number, nz: number) => {
      const lx = wx - cx;
      const lz = wz - cz;
      const plate = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.15, 0.17, 0.07, 10)),
        mats.streetcarPoleIron
      );
      plate.position.set(lx, wy, lz);
      plate.quaternion.setFromUnitVectors(UP, new THREE.Vector3(nx, 0, nz));

      const ring = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.06, 0.06, 0.11, 8)),
        mats.agedBrass
      );
      ring.position.set(lx + nx * 0.04, wy, lz + nz * 0.04);
      ring.quaternion.setFromUnitVectors(UP, new THREE.Vector3(nx, 0, nz));
      bakeGroup.add(plate, ring);
    };

    const anchorSpanDirection = (
      wx: number,
      wy: number,
      wz: number,
      dirX: number,
      dirZ: number,
      tx: number,
      tz: number,
      curbOff: number
    ) => {
      // On river bridges, mount fluted traction wire poles strictly on the outer rim
      // (outside the 2.4 m pedestrian sidewalk) and keep clear of any open cross-street gap.
      const brHere = evalRiverBridgeDeckAt(wx, wz, undefined, 0.45);
      if (brHere.onBridge && brHere.bridge) {
        const b = brHere.bridge;
        const matchesBridgeDir =
          (b.axis === 'EW' && Math.abs(dirZ) > 0.5) ||
          (b.axis === 'NS' && Math.abs(dirX) > 0.5);
        if (matchesBridgeDir) {
          const side: -1 | 1 = b.axis === 'EW' ? (dirZ < 0 ? -1 : 1) : dirX < 0 ? -1 : 1;
          const rimPerp = b.centerPerp + side * (b.totalHalfW + 0.14);
          const gaps = side < 0 ? b.openMinusGaps : b.openPlusGaps;
          const isInGap = (alongVal: number): boolean => {
            for (let gi = 0; gi < gaps.length; gi++) {
              if (alongVal >= gaps[gi][0] - 0.8 && alongVal <= gaps[gi][1] + 0.8) {
                return true;
              }
            }
            return false;
          };
          const bridgeShifts = [0, 4.0, -4.0, 8.0, -8.0, 12.0, -12.0];
          for (const alongShift of bridgeShifts) {
            const px = b.axis === 'EW' ? wx + tx * alongShift : rimPerp;
            const pz = b.axis === 'EW' ? rimPerp : wz + tz * alongShift;
            const alongVal = b.axis === 'EW' ? px : pz;
            if (alongVal < b.spanMin + 0.8 || alongVal > b.spanMax - 0.8) continue;
            if (isInGap(alongVal)) continue;
            const brPole = evalRiverBridgeDeckAt(px, pz, undefined, 0.5);
            const poleGroundY = (brPole.onBridge ? brPole.deckY : wy) + 0.14;
            const poleTop = addTractionPole(px, poleGroundY, pz, true);
            if (poleTop) {
              addLocalCylinderBetween(
                wx,
                wy + STREETCAR_WIRE_HEIGHT,
                wz,
                poleTop[0],
                poleTop[1],
                poleTop[2],
                0.015,
                5,
                mats.streetcarWire
              );
              return;
            }
          }
          const nearBridgePole = findPlacedPoleNear(
            b.axis === 'EW' ? wx : rimPerp,
            b.axis === 'EW' ? rimPerp : wz,
            9.5
          );
          if (nearBridgePole) {
            addLocalCylinderBetween(
              wx,
              wy + STREETCAR_WIRE_HEIGHT,
              wz,
              nearBridgePole[0],
              nearBridgePole[1],
              nearBridgePole[2],
              0.015,
              5,
              mats.streetcarWire
            );
            return;
          }
        }
      }

      const probeX = wx + dirX * 16.0;
      const probeZ = wz + dirZ * 16.0;
      const targetBx = Math.round(probeX / GRID_STEP);
      const targetBz = Math.round(probeZ / GRID_STEP);

      // First try anchoring span wire directly to an adjacent brick/limestone/terracotta building facade
      const wallAnchor = network.getBuildingWallAnchor(targetBx, targetBz, wx, wz, dirX, dirZ);
      if (wallAnchor && wallAnchor.y >= wy + STREETCAR_WIRE_HEIGHT + 0.15) {
        addWallRosette(wallAnchor.x, wallAnchor.y, wallAnchor.z, wallAnchor.nx, wallAnchor.nz);
        addLocalCylinderBetween(
          wx,
          wy + STREETCAR_WIRE_HEIGHT,
          wz,
          wallAnchor.x + wallAnchor.nx * 0.05,
          wallAnchor.y,
          wallAnchor.z + wallAnchor.nz * 0.05,
          0.015,
          5,
          mats.streetcarWire
        );
        return;
      }

      // Otherwise erect a fluted cast-iron traction pole on the sidewalk/quay (skipping intersections, lamps & Union platforms)
      const curbOffsets = [curbOff, curbOff + 0.35];
      const tryOffsets = [0, 2.8, -2.8, 6.2, -6.2, 9.5, -9.5, 12.5, -12.5];
      for (const cOff of curbOffsets) {
        for (const alongShift of tryOffsets) {
          const px = wx + tx * alongShift + dirX * cOff;
          const pz = wz + tz * alongShift + dirZ * cOff;
          if (!isPointOnSidewalkOrQuay(px, pz)) continue;
          const brPoleCheck = evalRiverBridgeDeckAt(px, pz, undefined, 0.25);
          const poleGroundY = brPoleCheck.onBridge ? Math.max(0.14, brPoleCheck.deckY) : 0.14;
          const poleTop = addTractionPole(px, poleGroundY, pz);
          if (poleTop) {
            addLocalCylinderBetween(
              wx,
              wy + STREETCAR_WIRE_HEIGHT,
              wz,
              poleTop[0],
              poleTop[1],
              poleTop[2],
              0.015,
              5,
              mats.streetcarWire
            );
            return;
          }
        }
      }
      const fallbackPole = findPlacedPoleNear(wx + dirX * curbOff, wz + dirZ * curbOff, 4.5);
      if (fallbackPole) {
        addLocalCylinderBetween(
          wx,
          wy + STREETCAR_WIRE_HEIGHT,
          wz,
          fallbackPole[0],
          fallbackPole[1],
          fallbackPole[2],
          0.015,
          5,
          mats.streetcarWire
        );
      }
    };

    const addWireEarClamp = (wx: number, wy: number, wz: number, yaw: number) => {
      const ear = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.14, 0.06, 0.08)),
        mats.agedBrass
      );
      ear.position.set(wx - cx, wy + STREETCAR_WIRE_HEIGHT + 0.015, wz - cz);
      ear.rotation.y = yaw;
      bakeGroup.add(ear);
    };

    const emitStraightRailsAndWire = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      nx0: number,
      nz0: number,
      nx1 = nx0,
      nz1 = nz0
    ) => {
      for (const railSide of [-1, 1] as const) {
        addLocalRailStrip(
          x0,
          y0,
          z0,
          x1,
          y1,
          z1,
          nx0,
          nz0,
          nx1,
          nz1,
          railSide * 0.695,
          0.20,
          0.018,
          0.005,
          mats.streetcarRailGroove
        );
        addLocalRailStrip(
          x0,
          y0,
          z0,
          x1,
          y1,
          z1,
          nx0,
          nz0,
          nx1,
          nz1,
          railSide * 0.755,
          0.075,
          0.022,
          0.017,
          mats.streetcarRailSteel
        );
      }

      addLocalCylinderBetween(
        x0,
        y0 + STREETCAR_WIRE_HEIGHT,
        z0,
        x1,
        y1 + STREETCAR_WIRE_HEIGHT,
        z1,
        0.022,
        6,
        mats.streetcarWire
      );
    };

    const emitSegmentGeometry = (track: StreetcarTrackData, seg: StreetcarTrackSegment) => {
      const halfGrid = GRID_STEP * 0.5;
      const bMinX = cx - halfGrid;
      const bMaxX = cx + halfGrid;
      const bMinZ = cz - halfGrid;
      const bMaxZ = cz + halfGrid;

      if (seg.type === 'line') {
        const isAxisNS = Math.abs(seg.tz) > 0.99 && Math.abs(seg.y1 - seg.y0) < 1e-3;
        const isAxisEW = Math.abs(seg.tx) > 0.99 && Math.abs(seg.y1 - seg.y0) < 1e-3;
        const nx = -seg.tz;
        const nz = seg.tx;

        const sampleBridgeY = (wx: number, wz: number, baseY: number): number => {
          const br = evalRiverBridgeDeckAt(wx, wz);
          return br.onBridge ? Math.max(baseY, br.deckY) : baseY;
        };

        const hasBridgeAlongNS = (wx: number, za: number, zb: number): boolean => {
          const probes = Math.max(2, Math.ceil((zb - za) / 10.0));
          for (let p = 0; p <= probes; p++) {
            const z = za + ((zb - za) * p) / probes;
            if (evalRiverBridgeDeckAt(wx, z).onBridge) return true;
          }
          return false;
        };
        const hasBridgeAlongEW = (wz: number, xa: number, xb: number): boolean => {
          const probes = Math.max(2, Math.ceil((xb - xa) / 10.0));
          for (let p = 0; p <= probes; p++) {
            const x = xa + ((xb - xa) * p) / probes;
            if (evalRiverBridgeDeckAt(x, wz).onBridge) return true;
          }
          return false;
        };

        if (isAxisNS) {
          if (seg.x0 >= bMinX && seg.x0 < bMaxX) {
            const zLo = Math.max(bMinZ, Math.min(seg.z0, seg.z1));
            const zHi = Math.min(bMaxZ, Math.max(seg.z0, seg.z1));
            if (zHi > zLo + 0.05) {
              const key = `ns:${Math.round(seg.x0 * 100)}:${Math.round(seg.y0 * 100)}`;
              const uncovered = claimUncoveredIntervals(key, zLo, zHi);
              for (const [za, zb] of uncovered) {
                if (hasBridgeAlongNS(seg.x0, za, zb)) {
                  const steps = Math.max(2, Math.ceil((zb - za) / 2.5));
                  for (let si = 0; si < steps; si++) {
                    const zA = za + ((zb - za) * si) / steps;
                    const zB = za + ((zb - za) * (si + 1)) / steps;
                    emitStraightRailsAndWire(
                      seg.x0,
                      sampleBridgeY(seg.x0, zA, seg.y0),
                      zA,
                      seg.x0,
                      sampleBridgeY(seg.x0, zB, seg.y0),
                      zB,
                      nx,
                      nz
                    );
                  }
                } else {
                  emitStraightRailsAndWire(seg.x0, seg.y0, za, seg.x0, seg.y0, zb, nx, nz);
                }
              }
            }
          }
        } else if (isAxisEW) {
          if (seg.z0 >= bMinZ && seg.z0 < bMaxZ) {
            const xLo = Math.max(bMinX, Math.min(seg.x0, seg.x1));
            const xHi = Math.min(bMaxX, Math.max(seg.x0, seg.x1));
            if (xHi > xLo + 0.05) {
              const key = `ew:${Math.round(seg.z0 * 100)}:${Math.round(seg.y0 * 100)}`;
              const uncovered = claimUncoveredIntervals(key, xLo, xHi);
              for (const [xa, xb] of uncovered) {
                if (hasBridgeAlongEW(seg.z0, xa, xb)) {
                  const steps = Math.max(2, Math.ceil((xb - xa) / 2.5));
                  for (let si = 0; si < steps; si++) {
                    const xA = xa + ((xb - xa) * si) / steps;
                    const xB = xa + ((xb - xa) * (si + 1)) / steps;
                    emitStraightRailsAndWire(
                      xA,
                      sampleBridgeY(xA, seg.z0, seg.y0),
                      seg.z0,
                      xB,
                      sampleBridgeY(xB, seg.z0, seg.y0),
                      seg.z0,
                      nx,
                      nz
                    );
                  }
                } else {
                  emitStraightRailsAndWire(xa, seg.y0, seg.z0, xb, seg.y0, seg.z0, nx, nz);
                }
              }
            }
          }
        } else {
          const subCount = Math.max(1, Math.ceil(seg.len / 12.0));
          const dq = (seg.qEnd - seg.qStart) / subCount;
          let prevPt = { ...network.evalTrackPoint(track, seg.qStart) };
          for (let s = 1; s <= subCount; s++) {
            const nextPt = network.evalTrackPoint(track, seg.qStart + dq * s);
            const midX = (prevPt.x + nextPt.x) * 0.5;
            const midZ = (prevPt.z + nextPt.z) * 0.5;
            if (ownsPoint(midX, midZ)) {
              const avgTx = (prevPt.tx + nextPt.tx) * 0.5;
              const avgTz = (prevPt.tz + nextPt.tz) * 0.5;
              const tLen = Math.max(1e-4, Math.hypot(avgTx, avgTz));
              emitStraightRailsAndWire(
                prevPt.x,
                prevPt.y,
                prevPt.z,
                nextPt.x,
                nextPt.y,
                nextPt.z,
                -avgTz / tLen,
                avgTx / tLen
              );
            }
            prevPt = { ...nextPt };
          }
        }

        // Emit deterministic dual-track span wires anchored cleanly per owned block side
        if (seg.len >= 12.0) {
          const isWaterfrontStraight =
            Math.abs(seg.z0 - STREETCAR_QUAY_WORLD_Z) < 4.5 && Math.abs(seg.tx) > 0.5;
          const margin = 6.5;
          const rx = -seg.tz;
          const rz = seg.tx;

          if (Math.abs(seg.tz) > 0.5) {
            const zA = Math.max(bMinZ, Math.min(seg.z0, seg.z1) + margin);
            const zB = Math.min(bMaxZ, Math.max(seg.z0, seg.z1) - margin);
            if (zB > zA) {
              const isUnionCorridor = Math.abs(cz) < 1 && Math.abs(seg.x0) < 42;
              const offsets = isUnionCorridor ? [-22.0, -8.5, 8.5, 22.0] : [-22.0, 0.0, 22.0];
              for (const locZ of offsets) {
                const wz = cz + locZ;
                if (wz < zA || wz > zB) continue;
                const wx = seg.x0;
                const wy = sampleBridgeY(wx, wz, seg.y0);
                const tSign = seg.tz;
                const yaw = Math.atan2(-tSign, 0);
                const curbOff = 3.55;

                // Anchor outward sidewalk / facade on whichever track belongs to this block
                if (ownsPoint(wx, wz)) {
                  const ownKey = `out:${Math.round(wx * 2)}:${Math.round(wz * 2)}`;
                  if (!emittedSpanKeys.has(ownKey)) {
                    emittedSpanKeys.add(ownKey);
                    addWireEarClamp(wx, wy, wz, yaw);
                    anchorSpanDirection(wx, wy, wz, rx, rz, seg.tx, seg.tz, curbOff);
                  }
                }

                // Cross-wire spanning between Track 0 and Track 1 (once per track pair)
                if (track.trackDir === 0) {
                  const midX = wx - rx * STREETCAR_TRACK_HALF_SEP;
                  const sp1x = wx - rx * 2 * STREETCAR_TRACK_HALF_SEP;
                  if (ownsPoint(midX, wz)) {
                    const crossKey = `cross:${Math.round(midX * 2)}:${Math.round(wz * 2)}`;
                    if (!emittedSpanKeys.has(crossKey)) {
                      emittedSpanKeys.add(crossKey);
                      const wy1 = sampleBridgeY(sp1x, wz, seg.y0);
                      addLocalCylinderBetween(
                        wx,
                        wy + STREETCAR_WIRE_HEIGHT,
                        wz,
                        sp1x,
                        wy1 + STREETCAR_WIRE_HEIGHT,
                        wz,
                        0.015,
                        5,
                        mats.streetcarWire
                      );
                    }
                  }
                }
              }
            }
          } else if (Math.abs(seg.tx) > 0.5) {
            const xA = Math.max(bMinX, Math.min(seg.x0, seg.x1) + margin);
            const xB = Math.min(bMaxX, Math.max(seg.x0, seg.x1) - margin);
            if (xB > xA) {
              const offsets = isWaterfrontStraight
                ? [-18.0, 0.0, 18.0]
                : rec.kind === 'union'
                  ? [-22.0, -8.5, 8.5, 22.0]
                  : [-22.0, 0.0, 22.0];
              for (const locX of offsets) {
                const wx = cx + locX;
                if (wx < xA || wx > xB) continue;
                const wz = seg.z0;
                const wy = sampleBridgeY(wx, wz, seg.y0);
                const yaw = Math.atan2(0, seg.tx);
                const curbOff = isWaterfrontStraight ? 2.65 : 3.55;

                if (ownsPoint(wx, wz)) {
                  const ownKey = `out:${Math.round(wx * 2)}:${Math.round(wz * 2)}`;
                  if (!emittedSpanKeys.has(ownKey)) {
                    emittedSpanKeys.add(ownKey);
                    addWireEarClamp(wx, wy, wz, yaw);
                    anchorSpanDirection(wx, wy, wz, rx, rz, seg.tx, seg.tz, curbOff);
                  }
                }

                if (track.trackDir === 0) {
                  const midZ = wz - rz * STREETCAR_TRACK_HALF_SEP;
                  const sp1z = wz - rz * 2 * STREETCAR_TRACK_HALF_SEP;
                  if (ownsPoint(wx, midZ)) {
                    const crossKey = `cross:${Math.round(wx * 2)}:${Math.round(midZ * 2)}`;
                    if (!emittedSpanKeys.has(crossKey)) {
                      emittedSpanKeys.add(crossKey);
                      const wy1 = sampleBridgeY(wx, sp1z, seg.y0);
                      addLocalCylinderBetween(
                        wx,
                        wy + STREETCAR_WIRE_HEIGHT,
                        wz,
                        wx,
                        wy1 + STREETCAR_WIRE_HEIGHT,
                        sp1z,
                        0.015,
                        5,
                        mats.streetcarWire
                      );
                    }
                  }
                }
              }
            }
          }
        }
        return;
      }

      // Curved arc segment (deduplicate shared corners per sub-segment and pull-off fan)
      const arcKey = `${Math.round(seg.cx * 5)},${Math.round(seg.cz * 5)},${Math.round(seg.radius * 5)}`;
      const midPt = network.evalTrackPoint(track, (seg.qStart + seg.qEnd) * 0.5);

      const subCount = Math.max(12, Math.ceil(Math.abs(seg.sweepAngle) / (Math.PI / 24)));
      const dq = (seg.qEnd - seg.qStart) / subCount;
      let prevPt = { ...network.evalTrackPoint(track, seg.qStart) };

      for (let s = 1; s <= subCount; s++) {
        const qNext = s === subCount ? seg.qEnd : seg.qStart + dq * s;
        const nextPt = network.evalTrackPoint(track, qNext);
        const midX = (prevPt.x + nextPt.x) * 0.5;
        const midZ = (prevPt.z + nextPt.z) * 0.5;
        const subKey = `${arcKey}:${s}`;
        if (ownsPoint(midX, midZ) && !emittedArcKeys.has(subKey)) {
          emittedArcKeys.add(subKey);
          const prevTLen = Math.max(1e-4, Math.hypot(prevPt.tx, prevPt.tz));
          const nextTLen = Math.max(1e-4, Math.hypot(nextPt.tx, nextPt.tz));
          emitStraightRailsAndWire(
            prevPt.x,
            prevPt.y,
            prevPt.z,
            nextPt.x,
            nextPt.y,
            nextPt.z,
            -prevPt.tz / prevTLen,
            prevPt.tx / prevTLen,
            -nextPt.tz / nextTLen,
            nextPt.tx / nextTLen
          );
        }
        prevPt = { ...nextPt };
      }

      // Curve pull-off span fan from outer corner anchor (building rosette or corner pole outside BOTH tracks) to 3 curve ears
      const fanKey = `${arcKey}:fan`;
      if (
        Math.abs(midPt.x - cx) <= GRID_STEP * 1.15 &&
        Math.abs(midPt.z - cz) <= GRID_STEP * 1.15 &&
        !emittedArcKeys.has(fanKey)
      ) {
        const radDirX = (midPt.x - seg.cx) / seg.radius;
        const radDirZ = (midPt.z - seg.cz) / seg.radius;

        let outerEdgeX: number;
        let outerEdgeZ: number;
        let poleBaseRad: number;
        if (seg.rampElev === 'none') {
          const extraOut = seg.radius < 9.5 ? 7.6 : 0;
          outerEdgeX = midPt.x + radDirX * extraOut;
          outerEdgeZ = midPt.z + radDirZ * extraOut;
          poleBaseRad = seg.radius + extraOut;
        } else {
          const outerTrackRad =
            seg.radius < 15.0 ? seg.radius + 2 * STREETCAR_TRACK_HALF_SEP : seg.radius;
          outerEdgeX = seg.cx + radDirX * outerTrackRad;
          outerEdgeZ = seg.cz + radDirZ * outerTrackRad;
          poleBaseRad = outerTrackRad;
        }

        const targetBx = Math.round((outerEdgeX + radDirX * 14.0) / GRID_STEP);
        const targetBz = Math.round((outerEdgeZ + radDirZ * 14.0) / GRID_STEP);
        const outerWall = network.getBuildingWallAnchor(
          targetBx,
          targetBz,
          outerEdgeX,
          outerEdgeZ,
          radDirX,
          radDirZ
        );

        let anchorPos: [number, number, number] | null = null;
        if (outerWall) {
          const [anchorBx, anchorBz] = blockOwnerAt(outerWall.x, outerWall.z);
          if (anchorBx !== rec.bx || anchorBz !== rec.bz) return;
          emittedArcKeys.add(fanKey);
          addWallRosette(outerWall.x, outerWall.y, outerWall.z, outerWall.nx, outerWall.nz);
          anchorPos = [
            outerWall.x + outerWall.nx * 0.05,
            outerWall.y,
            outerWall.z + outerWall.nz * 0.05,
          ];
        } else {
          const tanX = -radDirZ;
          const tanZ = radDirX;
          const tanShifts = [0, 2.2, -2.2];
          const radSteps = [3.2, 4.5, 6.0, 7.8, 9.2, 10.6, 12.2, 13.8];

          let firstValid: { x: number; z: number } | null = null;
          outerSearch: for (const tanShift of tanShifts) {
            for (const radStep of radSteps) {
              const ox = seg.cx + radDirX * (poleBaseRad + radStep) + tanX * tanShift;
              const oz = seg.cz + radDirZ * (poleBaseRad + radStep) + tanZ * tanShift;
              if (isPoleGeomClear(ox, oz)) {
                firstValid = { x: ox, z: oz };
                break outerSearch;
              }
            }
          }
          if (!firstValid) return;

          const [anchorBx, anchorBz] = blockOwnerAt(firstValid.x, firstValid.z);
          if (anchorBx !== rec.bx || anchorBz !== rec.bz) return;
          emittedArcKeys.add(fanKey);

          anchorPos = findPlacedPoleNear(firstValid.x, firstValid.z, 4.2);
          if (!anchorPos) {
            outerPlace: for (const tanShift of tanShifts) {
              for (const radStep of radSteps) {
                const ox = seg.cx + radDirX * (poleBaseRad + radStep) + tanX * tanShift;
                const oz = seg.cz + radDirZ * (poleBaseRad + radStep) + tanZ * tanShift;
                const brCurvePole = evalRiverBridgeDeckAt(ox, oz, undefined, 0.25);
                const curveGroundY = brCurvePole.onBridge ? Math.max(0.14, brCurvePole.deckY) : 0.14;
                const pole = addTractionPole(ox, curveGroundY, oz);
                if (pole) {
                  anchorPos = pole;
                  break outerPlace;
                }
              }
            }
          }
          if (!anchorPos) {
            anchorPos = findPlacedPoleNear(firstValid.x, firstValid.z, 6.0);
          }
        }

        if (anchorPos) {
          const midYaw = Math.atan2(-midPt.tz, midPt.tx);
          for (const u of [3 / 12, 6 / 12, 9 / 12]) {
            const ear = network.evalTrackPoint(track, seg.qStart + (seg.qEnd - seg.qStart) * u);
            addWireEarClamp(ear.x, ear.y, ear.z, midYaw);
            addLocalCylinderBetween(
              ear.x,
              ear.y + STREETCAR_WIRE_HEIGHT,
              ear.z,
              anchorPos[0],
              anchorPos[1],
              anchorPos[2],
              0.014,
              5,
              mats.streetcarWire
            );
          }
        }
      }
    };

    const addStopSignpost = (track: StreetcarTrackData, stopIdx: number) => {
      const st = track.stops[stopIdx];
      if (st.isUnionPlatform) return;
      if (!ownsPoint(st.signX, st.signZ)) return;
      const stopKey = `${Math.round(st.signX * 0.5)},${Math.round(st.signZ * 0.5)}`;
      if (emittedStopKeys.has(stopKey)) return;
      emittedStopKeys.add(stopKey);

      const lx = st.signX - cx;
      const lz = st.signZ - cz;
      const sy = st.signY;
      const yaw = Math.atan2(-st.tz, st.tx);

      // Fluted cast-iron stop post (3.35m tall + illuminated top finial globe)
      const plinth = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.38, 0.42, 0.38)),
        mats.streetcarPoleIron
      );
      plinth.position.set(lx, sy + 0.21, lz);
      const post = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.065, 0.095, 2.95, 8)),
        mats.streetcarPoleIron
      );
      post.position.set(lx, sy + 0.42 + 1.475, lz);
      const collar = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 8)),
        mats.agedBrass
      );
      collar.position.set(lx, sy + 2.25, lz);

      const bladeCase = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(0.20, 0.54, 1.02)),
        mats.streetcarPoleIron
      );
      bladeCase.position.set(lx, sy + 2.66, lz);
      bladeCase.rotation.y = yaw;

      // Double-sided 2:1 (0.96m x 0.48m) illuminated STREETCAR STOP enamel sign facing along approaching line
      const signMat = mats.createStreetcarStopSignMaterial(`${track.label} · ${st.directionName}`);
      for (const side of [-1, 1] as const) {
        const faceGeo = regTmp(new THREE.PlaneGeometry(0.96, 0.48));
        const face = new THREE.Mesh(faceGeo, signMat);
        const normX = st.tx * side;
        const normZ = st.tz * side;
        face.position.set(lx + normX * 0.106, sy + 2.66, lz + normZ * 0.106);
        face.rotation.y = Math.atan2(normX, normZ);
        bakeGroup.add(face);
      }

      const capRing = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(0.12, 0.08, 0.1, 8)),
        mats.agedBrass
      );
      capRing.position.set(lx, sy + 3.4, lz);
      const globe = new THREE.Mesh(
        regTmp(new THREE.SphereGeometry(0.14, 10, 8)),
        mats.windowWarmLit
      );
      globe.position.set(lx, sy + 3.55, lz);

      bakeGroup.add(plinth, post, collar, bladeCase, capRing, globe);

      // Subtle purple-white curb boarding stripe beside the stop on road surface
      const rx = -st.tz;
      const rz = st.tx;
      const curbDist = Math.abs(
        (st.signX - (st.x + st.tx * 5.75)) * rx + (st.signZ - (st.z + st.tz * 5.75)) * rz
      );
      const stripOff = st.isWaterfront ? 1.95 : Math.max(1.95, curbDist - 1.10);
      const stripLen = 8.9;
      const strip = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(0.28, 0.016, stripLen), 0.28, 0.016, stripLen, 4),
        mats.streetcarPurple
      );
      strip.position.set(
        st.x + st.tx * 2.7 + rx * stripOff - cx,
        st.y + 0.01,
        st.z + st.tz * 2.7 + rz * stripOff - cz
      );
      strip.rotation.y = Math.atan2(st.tx, st.tz);
      bakeGroup.add(strip);

      rec.colliders.push(
        localBoxToWorldAABB(cx, cz, 0, lx, lz, 0.22, 0.22, sy + 3.6, sy - 0.3)
      );
      pushStaticBoxCaster(streetcarCasters, cx, cz, 0, lx, sy + 1.65, lz, 0.18, 3.3, 0.18);

      // Gentle warm corner beacon light at every streetcar stop
      pushLightAnchor(
        rec.lightAnchors,
        cx,
        cz,
        0,
        lx,
        sy + 3.7,
        lz,
        0xf2d9ff,
        7.5,
        16,
        1.55,
        Math.abs(st.q) * 0.13,
        false
      );
    };

    for (let rIdx = 0; rIdx < routes.length; rIdx++) {
      const route = routes[rIdx];
      for (let tIdx = 0; tIdx < route.tracks.length; tIdx++) {
        const track = route.tracks[tIdx];
        for (let sIdx = 0; sIdx < track.segments.length; sIdx++) {
          emitSegmentGeometry(track, track.segments[sIdx]);
        }
        for (let stIdx = 0; stIdx < track.stops.length; stIdx++) {
          addStopSignpost(track, stIdx);
        }
      }
    }

    // Across-the-street cantilevered Beaux-Arts covered platforms on (-1, 0) West Annex & (1, 0) East Annex
    if (rec.bz === 0 && (rec.bx === -1 || rec.bx === 1)) {
      const oppSign = -rec.bx; // +1 on (-1, 0) facing East toward Track 0, -1 on (1, 0) facing West toward Track 0
      const addOppPart = (
        geo: THREE.BufferGeometry,
        mat: THREE.Material,
        px: number,
        py: number,
        pz: number,
        sx = 1,
        sy = 1,
        sz = 1,
        ry = 0,
        rz = 0
      ) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(px, py, pz);
        m.scale.set(sx, sy, sz);
        if (ry !== 0) m.rotation.y = ry;
        if (rz !== 0) m.rotation.z = rz;
        bakeGroup.add(m);
        return m;
      };

      // Shared geometries registered once in tmpGeos for clean disposal after bake
      const oppColPlinthGeo = regTmp(new THREE.BoxGeometry(0.32, 0.40, 0.32));
      const oppColShaftGeo = regTmp(new THREE.CylinderGeometry(0.085, 0.115, 3.196, 10));
      const oppColCollarGeo = regTmp(new THREE.CylinderGeometry(0.125, 0.125, 0.08, 10));
      const oppColCapGeo = regTmp(new THREE.CylinderGeometry(0.155, 0.105, 0.176, 10));
      const oppTieGeo = regTmp(new THREE.BoxGeometry(2.84, 0.14, 0.12));
      const oppBraceGeo = regTmp(new THREE.BoxGeometry(1.46, 0.085, 0.084));
      const oppRibGeo = regTmp(
        new THREE.CylinderGeometry(1.0, 1.0, 0.12, 14, 1, false, -Math.PI * 0.5, Math.PI)
      );
      oppRibGeo.rotateX(-Math.PI * 0.5);
      const oppWindbreakPostGeo = regTmp(new THREE.BoxGeometry(0.09, 2.66, 0.12));
      const oppBenchSeatGeo = regTmp(new THREE.BoxGeometry(0.68, 0.10, 2.30));
      const oppBenchBackGeo = regTmp(new THREE.BoxGeometry(0.10, 0.478, 2.30));
      const oppBenchLegGeo = regTmp(new THREE.BoxGeometry(0.56, 0.385, 0.14));
      const oppLampStemGeo = regTmp(new THREE.CylinderGeometry(0.025, 0.025, 0.38, 6));
      const oppLampCapGeo = regTmp(new THREE.CylinderGeometry(0.07, 0.15, 0.09, 8));
      const oppLampGlobeGeo = regTmp(new THREE.SphereGeometry(0.13, 10, 8));

      // Main limestone deck slab (|lx| in [26.52, 29.84], y in [-0.04, 0.28], z in [-15.2, 15.2])
      addOppPart(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(3.32, 0.32, 30.4), 3.32, 0.32, 30.4, 12)),
        mats.limestone,
        oppSign * 28.18,
        0.12,
        0
      );
      // Travertine bullnose curb & proud aged-brass safety warning strip
      addOppPart(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.30, 0.30, 30.36), 0.30, 0.30, 30.36, 12)),
        mats.romanTravertine,
        oppSign * 30.00,
        0.11,
        0
      );
      addOppPart(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.30, 0.03, 30.34), 0.30, 0.03, 30.34, 8)),
        mats.agedBrass,
        oppSign * 29.995,
        0.277,
        0
      );
      // Rear sidewalk curb step (bridges sidewalk y=0.14 cleanly to platform deck y=0.28 with 0.01m seam clearance)
      addOppPart(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.36, 0.11, 30.36), 0.36, 0.11, 30.36, 10)),
        mats.limestone,
        oppSign * 26.33,
        0.155,
        0
      );

      // Two-step North & South end access ramps bridging 0.28 deck to 0.14 sidewalk
      const rampUpperGeo = regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(3.62, 0.255, 0.38), 3.62, 0.255, 0.38, 8)
      );
      const rampLowerGeo = regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(3.62, 0.192, 0.38), 3.62, 0.192, 0.38, 8)
      );
      for (const zSign of [-1, 1] as const) {
        addOppPart(rampUpperGeo, mats.limestone, oppSign * 28.33, 0.0875, zSign * 15.40);
        addOppPart(rampLowerGeo, mats.limestone, oppSign * 28.33, 0.056, zSign * 15.80);
      }

      // 8 Rear cast-iron & brass columns + cantilevered wrought-iron knee braces (ZERO front-side columns!)
      const oppInnerColZ = [-14.8, -10.8, -6.8, -2.4, 2.4, 6.8, 10.8, 14.8];
      for (const pz of oppInnerColZ) {
        const px = oppSign * 27.15;
        addOppPart(oppColPlinthGeo, mats.streetcarPoleIron, px, 0.482, pz);
        addOppPart(oppColShaftGeo, mats.streetcarPoleIron, px, 2.282, pz);
        addOppPart(oppColCollarGeo, mats.agedBrass, px, 3.12, pz);
        addOppPart(oppColCapGeo, mats.agedBrass, px, 3.970, pz);
        rec.colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 0.16, 0.16, 4.15, 0.2));
        pushStaticBoxCaster(streetcarCasters, cx, cz, 0, px, 2.18, pz, 0.22, 3.8, 0.22);
        addOppPart(oppTieGeo, mats.streetcarPoleIron, oppSign * 28.58, 4.18, pz);
        addOppPart(
          oppBraceGeo,
          mats.streetcarPoleIron,
          oppSign * 27.77,
          3.60,
          pz,
          1,
          1,
          1,
          0,
          oppSign * 0.72
        );
        addOppPart(oppRibGeo, mats.agedBrass, oppSign * 28.58, 4.338, pz, 1.65, 0.727, 1.0);
      }

      // Continuous fascias, travertine soffit & vaulted verdigris-copper roof (<= 5.04m, well under 5.85m overhead wires)
      addOppPart(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 0.26, 31.0), 0.14, 0.26, 31.0, 12)),
        mats.agedBrass,
        oppSign * 30.08,
        4.20,
        0
      );
      addOppPart(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 0.26, 31.0), 0.14, 0.26, 31.0, 12)),
        mats.agedBrass,
        oppSign * 27.08,
        4.20,
        0
      );
      addOppPart(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(2.84, 0.04, 30.92), 2.84, 0.04, 30.92, 12)),
        mats.romanTravertine,
        oppSign * 28.58,
        4.31,
        0
      );
      const oppVaultGeo = regTmp(
        new THREE.CylinderGeometry(1.0, 1.0, 30.96, 14, 1, false, -Math.PI * 0.5, Math.PI)
      );
      oppVaultGeo.rotateX(-Math.PI * 0.5);
      addOppPart(oppVaultGeo, mats.verdigrisCopper, oppSign * 28.58, 4.335, 0, 1.59, 0.70, 1.0);
      pushStaticBoxCaster(streetcarCasters, cx, cz, 0, oppSign * 28.58, 4.58, 0, 3.16, 0.48, 30.96);

      // Glazed wrought-iron end windbreak screens (with outer cantilevered stanchion posts)
      const wbBaseGeo = regTmp(new THREE.BoxGeometry(1.17, 0.88, 0.10));
      const wbSillGeo = regTmp(new THREE.BoxGeometry(1.19, 0.06, 0.13));
      const wbGlassGeo = regTmp(new THREE.BoxGeometry(1.15, 1.60, 0.05));
      const wbTopGeo = regTmp(new THREE.BoxGeometry(1.19, 0.08, 0.13));
      for (const zSign of [-1, 1] as const) {
        const wz = zSign * 14.8;
        const wx = oppSign * 27.915;
        addOppPart(wbBaseGeo, mats.streetcarPoleIron, wx, 0.725, wz);
        addOppPart(wbSillGeo, mats.agedBrass, wx, 1.205, wz);
        addOppPart(wbGlassGeo, mats.carGlass, wx, 2.04, wz);
        addOppPart(wbTopGeo, mats.agedBrass, wx, 2.89, wz);
        addOppPart(oppWindbreakPostGeo, mats.streetcarPoleIron, oppSign * 28.56, 1.605, wz);
        rec.colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, 0.62, 0.12, 3.0, 0.2));
      }

      // Mahogany & brass waiting benches along rear wall (leaving center zone clear for boarding circulation)
      for (const bzPos of [-12.8, -8.8, 8.8, 12.8]) {
        const bxPos = oppSign * 27.72;
        addOppPart(oppBenchSeatGeo, mats.mahoganyWood, bxPos, 0.72, bzPos);
        addOppPart(oppBenchBackGeo, mats.mahoganyWood, oppSign * 27.435, 1.011, bzPos);
        addOppPart(oppBenchLegGeo, mats.agedBrass, bxPos, 0.4745, bzPos - 0.92);
        addOppPart(oppBenchLegGeo, mats.agedBrass, bxPos, 0.4745, bzPos + 0.92);
        rec.colliders.push(localBoxToWorldAABB(cx, cz, 0, bxPos, bzPos, 0.36, 1.18, 1.35, 0.2));
        pushStaticBoxCaster(streetcarCasters, cx, cz, 0, bxPos, 0.65, bzPos, 0.68, 0.70, 2.30);
      }

      // Illuminated track-facing Beaux-Arts fascia name sign
      const oppSignMat = mats.createUnionSignMaterial(
        oppSign > 0 ? 'UNION STATION · WEST ANNEX' : 'UNION STATION · EAST ANNEX',
        oppSign > 0 ? 'LINE A STREETCAR · WATERFRONT' : 'LINE A STREETCAR · UPTOWN'
      );
      addOppPart(
        regTmp(new THREE.BoxGeometry(0.08, 0.60, 4.80)),
        mats.agedBrass,
        oppSign * 30.22,
        4.20,
        0
      );
      addOppPart(
        regTmp(new THREE.PlaneGeometry(4.60, 0.54)),
        oppSignMat,
        oppSign * 30.268,
        4.20,
        0,
        1,
        1,
        1,
        oppSign > 0 ? Math.PI / 2 : -Math.PI / 2
      );

      // Suspended purple-and-cream enamel STREETCAR STOP blade sign aligned above front boarding door
      const frontStopZ = oppSign * 5.5;
      const oppStopBladeMat = mats.createStreetcarStopSignMaterial(
        oppSign > 0 ? 'Line A · Waterfront' : 'Line A · Uptown'
      );
      const bladeFaceGeo = regTmp(new THREE.PlaneGeometry(0.92, 0.44));
      addOppPart(oppLampStemGeo, mats.agedBrass, oppSign * 29.40, 4.04, frontStopZ, 1, 1.4, 1);
      addOppPart(
        regTmp(new THREE.BoxGeometry(0.96, 0.48, 0.18)),
        mats.streetcarPoleIron,
        oppSign * 29.40,
        3.55,
        frontStopZ
      );
      addOppPart(bladeFaceGeo, oppStopBladeMat, oppSign * 29.40, 3.55, frontStopZ + 0.098, 1, 1, 1, 0);
      addOppPart(
        bladeFaceGeo,
        oppStopBladeMat,
        oppSign * 29.40,
        3.55,
        frontStopZ - 0.098,
        1,
        1,
        1,
        Math.PI
      );

      // Warm canopy pendant lanterns & platform light anchors
      for (const lzPos of [-12.8, -4.6, 4.6, 12.8]) {
        const lxPos = oppSign * 29.38;
        addOppPart(oppLampStemGeo, mats.agedBrass, lxPos, 4.115, lzPos);
        addOppPart(oppLampCapGeo, mats.agedBrass, lxPos, 3.92, lzPos);
        addOppPart(oppLampGlobeGeo, mats.windowWarmLit, lxPos, 3.78, lzPos);
      }
      for (const az of [-9.8, 9.8]) {
        pushLightAnchor(
          rec.lightAnchors,
          cx,
          cz,
          0,
          oppSign * 29.0,
          3.68,
          az,
          0xffd99c,
          15,
          20,
          1.25,
          Math.abs(rec.bx) * 0.7 + az * 0.05,
          false
        );
      }
    }

    if (bakeGroup.children.length === 0) {
      for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
      return;
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const partWorldBox = new THREE.Box3();
    const blockOriginVec = new THREE.Vector3(cx, 0, cz);
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      part.geo.computeBoundingBox();
      part.geo.computeBoundingSphere();
      if (part.geo.boundingBox) {
        partWorldBox.copy(part.geo.boundingBox).translate(blockOriginVec);
        rec.boundingBox.union(partWorldBox);
      }
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      rec.surfaceGroup.add(mesh);
    }

    if (streetcarCasters.length > 0) {
      const sh = finalizeBlockShadowMesh(streetcarCasters, 36);
      rec.streetcarShadowMesh = sh.mesh;
      rec.streetcarShadowBounds = sh.bounds;
      if (!rec.surfaceOccluders) rec.surfaceOccluders = [];
      for (let i = 0; i < streetcarCasters.length; i++) {
        rec.surfaceOccluders.push(buildStaticOccluderRecord(streetcarCasters[i]));
      }
    }
  }

  return {
    attachStreetcarInfrastructure,
  };
}
