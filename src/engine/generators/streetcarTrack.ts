import * as THREE from 'three';
import { CityBlockRecord, CollisionBox } from '../../types/world';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  OCEAN_START_BZ,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import {
  STREETCAR_POLE_WIRE_Y,
  STREETCAR_QUAY_WORLD_Z,
  STREETCAR_TRACK_HALF_SEP,
  STREETCAR_WIRE_HEIGHT,
  StreetcarNetwork,
  StreetcarTrackData,
  StreetcarTrackSegment,
} from './streetcarNetwork';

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
      nx: number,
      nz: number,
      latOff: number,
      width: number,
      height: number,
      yCenterOff: number,
      mat: THREE.Material
    ) => {
      const ax = x0 + nx * latOff - cx;
      const az = z0 + nz * latOff - cz;
      const bx = x1 + nx * latOff - cx;
      const bz = z1 + nz * latOff - cz;
      const dx = bx - ax;
      const dy = y1 - y0;
      const dz = bz - az;
      const horiz = Math.hypot(dx, dz);
      const len = Math.hypot(horiz, dy);
      if (len < 0.02) return;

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

    const placedPolePositions: Array<{ x: number; z: number }> = [];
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
      Math.abs(wx) >= 26.2 && Math.abs(wx) <= 30.6 && Math.abs(wz) <= 16.8;

    const addTractionPole = (wx: number, groundY: number, wz: number): [number, number, number] | null => {
      for (const p of placedPolePositions) {
        if (Math.hypot(p.x - wx, p.z - wz) < 3.5) return null;
      }
      if (isInsideUnionPlatformFootprint(wx, wz)) {
        return null;
      }
      if (network.isPointNearTrack(wx, wz, 2.35) || network.isPointInStreetcarClearance(wx, wz, 0.75)) {
        return null;
      }
      if (hasColliderNear(rec.colliders, wx, wz, 0.45, 0.8)) {
        return null;
      }
      placedPolePositions.push({ x: wx, z: wz });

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
      collarMesh.position.set(lx, STREETCAR_POLE_WIRE_Y, lz);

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
      return [wx, STREETCAR_POLE_WIRE_Y, wz];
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

    const isPointOnSidewalkOrQuay = (wx: number, wz: number): boolean => {
      const mbx = Math.round(wx / GRID_STEP);
      const mbz = Math.round(wz / GRID_STEP);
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
      const probeX = wx + dirX * 16.0;
      const probeZ = wz + dirZ * 16.0;
      const targetBx = Math.round(probeX / GRID_STEP);
      const targetBz = Math.round(probeZ / GRID_STEP);

      // First try anchoring span wire directly to an adjacent brick/limestone/terracotta building facade
      const wallAnchor = network.getBuildingWallAnchor(targetBx, targetBz, wx, wz, dirX, dirZ);
      if (wallAnchor) {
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
      const poleGroundY = 0.14;
      const tryOffsets = [0, 2.8, -2.8, 6.2, -6.2, 9.5, -9.5];
      for (const alongShift of tryOffsets) {
        const px = wx + tx * alongShift + dirX * curbOff;
        const pz = wz + tz * alongShift + dirZ * curbOff;
        if (!isPointOnSidewalkOrQuay(px, pz)) continue;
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
      nx: number,
      nz: number
    ) => {
      for (const railSide of [-1, 1] as const) {
        addLocalRailStrip(
          x0,
          y0,
          z0,
          x1,
          y1,
          z1,
          nx,
          nz,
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
          nx,
          nz,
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

        if (isAxisNS) {
          if (seg.x0 >= bMinX && seg.x0 < bMaxX) {
            const zLo = Math.max(bMinZ, Math.min(seg.z0, seg.z1));
            const zHi = Math.min(bMaxZ, Math.max(seg.z0, seg.z1));
            if (zHi > zLo + 0.05) {
              const key = `ns:${Math.round(seg.x0 * 100)}:${Math.round(seg.y0 * 100)}`;
              const uncovered = claimUncoveredIntervals(key, zLo, zHi);
              for (const [za, zb] of uncovered) {
                emitStraightRailsAndWire(seg.x0, seg.y0, za, seg.x0, seg.y0, zb, nx, nz);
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
                emitStraightRailsAndWire(xa, seg.y0, seg.z0, xb, seg.y0, seg.z0, nx, nz);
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
                const wy = seg.y0;
                const tSign = seg.tz;
                const yaw = Math.atan2(-tSign, 0);
                const curbOff = 3.35;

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
                      addLocalCylinderBetween(
                        wx,
                        wy + STREETCAR_WIRE_HEIGHT,
                        wz,
                        sp1x,
                        wy + STREETCAR_WIRE_HEIGHT,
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
                const wy = seg.y0;
                const yaw = Math.atan2(0, seg.tx);
                const curbOff = isWaterfrontStraight ? 2.65 : 3.35;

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
                      addLocalCylinderBetween(
                        wx,
                        wy + STREETCAR_WIRE_HEIGHT,
                        wz,
                        wx,
                        wy + STREETCAR_WIRE_HEIGHT,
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
      const arcMidOwned = ownsPoint(midPt.x, midPt.z);

      const subCount = 12;
      const dq = (seg.qEnd - seg.qStart) / subCount;
      let prevPt = { ...network.evalTrackPoint(track, seg.qStart) };
      const curvePullEars: Array<{ x: number; y: number; z: number; yaw: number }> = [];

      for (let s = 1; s <= subCount; s++) {
        const nextPt = network.evalTrackPoint(track, seg.qStart + dq * s);
        const midX = (prevPt.x + nextPt.x) * 0.5;
        const midZ = (prevPt.z + nextPt.z) * 0.5;
        const subKey = `${arcKey}:${s}`;
        if (ownsPoint(midX, midZ) && !emittedArcKeys.has(subKey)) {
          emittedArcKeys.add(subKey);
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
        if (arcMidOwned && (s === 3 || s === 6 || s === 9)) {
          curvePullEars.push({
            x: prevPt.x,
            y: prevPt.y,
            z: prevPt.z,
            yaw: Math.atan2(-prevPt.tz, prevPt.tx),
          });
        }
        prevPt = { ...nextPt };
      }

      // Curve pull-off span fan from outer corner anchor (building rosette or corner pole outside BOTH tracks) to 3 curve ears
      const fanKey = `${arcKey}:fan`;
      if (arcMidOwned && curvePullEars.length > 0 && !emittedArcKeys.has(fanKey)) {
        emittedArcKeys.add(fanKey);
        const radDirX = (midPt.x - seg.cx) / seg.radius;
        const radDirZ = (midPt.z - seg.cz) / seg.radius;
        const midYaw = Math.atan2(-midPt.tz, midPt.tx);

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
          addWallRosette(outerWall.x, outerWall.y, outerWall.z, outerWall.nx, outerWall.nz);
          anchorPos = [
            outerWall.x + outerWall.nx * 0.05,
            outerWall.y,
            outerWall.z + outerWall.nz * 0.05,
          ];
        } else {
          for (const radStep of [3.2, 4.5, 6.0, 7.8, 9.2]) {
            const ox = seg.cx + radDirX * (poleBaseRad + radStep);
            const oz = seg.cz + radDirZ * (poleBaseRad + radStep);
            if (!isPointOnSidewalkOrQuay(ox, oz)) continue;
            anchorPos = addTractionPole(ox, 0.14, oz);
            if (anchorPos) break;
          }
        }

        if (anchorPos) {
          for (const ear of curvePullEars) {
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

    if (bakeGroup.children.length === 0) {
      for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
      return;
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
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
