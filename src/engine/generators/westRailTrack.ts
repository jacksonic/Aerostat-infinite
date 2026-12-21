import * as THREE from 'three';
import { CityBlockRecord } from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  WEST_RAIL_BRIDGE_DECK_Y,
  WEST_RAIL_GAUGE,
  WEST_RAIL_HEAD_Y,
  WEST_RAIL_PLATFORM_Y,
  WEST_RAIL_SIDING_FLAT_HALF,
  WEST_RAIL_SIDING_HALF_SEP,
  WEST_RAIL_SIDING_INTERVAL_BLOCKS,
  WEST_RAIL_TERMINAL_BUMPER_Z,
  WEST_RAIL_TRACK2_MERGE_Q,
  WEST_RAIL_X,
  WestRailCutoutRect,
  evalWestRailRoadCrossingY,
  evalWestRailTrackX,
  getWestRailCrossingBounds,
  getWestRailUnderpassCutoutsForBlock,
  isWestRailCorridorBlock,
  isWestRailSidingBz,
  isWestRailViaductAtBz,
} from './westRailNetwork';

/**
 * Creates a stone spandrel wall with a true semicircular arch cutout for
 * the Roman Garden West Rail viaduct. Lies in the YZ plane (span along Z, height along Y, extruded along X).
 */
function createViaductArchWallGeo(
  spanZ: number,
  wallBotY: number,
  wallTopY: number,
  archRadius: number,
  springY: number,
  thicknessX: number
): THREE.ExtrudeGeometry {
  const hz = spanZ * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hz, wallBotY);
  shape.lineTo(-archRadius, wallBotY);
  shape.lineTo(-archRadius, springY);
  shape.absarc(0, springY, archRadius, Math.PI, 0, true);
  shape.lineTo(archRadius, wallBotY);
  shape.lineTo(hz, wallBotY);
  shape.lineTo(hz, wallTopY);
  shape.lineTo(-hz, wallTopY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessX,
    bevelEnabled: false,
    curveSegments: 14,
  });
  // Extrusion is in XY with depth +Z -> translate Z center, then rotate Y so span runs along Z and depth along X
  geo.translate(0, 0, -thicknessX * 0.5);
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Attaches West Rail tracks, sleepers, buffer stops, wayside signals,
 * true-arch Roman Garden stone viaducts, split E-W road bridges & carved
 * underpasses (contained cleanly inside the 12m road right-of-way), and
 * 52m 20-block passing-siding stations.
 */
export function createWestRailTrackGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
) {
  const { seed, mats, isSoftwareGl, pushStaticBoxCaster, finalizeBlockShadowMesh } = ctx;
  const { buildStreetlamp } = streetProps;

  const railSteelMat = mats.streetcarRailSteel;
  const ballastMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x45423d, roughness: 0.94, metalness: 0.04 })
  );
  const sleeperMat = mats.weatheredWood;
  const viaductStoneMat = mats.romanTravertine;
  const parapetSteelMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.45, metalness: 0.72 })
  );
  const tileWallMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0xc2b9a7, roughness: 0.58, metalness: 0.04 })
  );
  const safetyStripMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0xd9a834, roughness: 0.65, metalness: 0.05 })
  );
  const signalGreenMat = ctx.regMat(new THREE.MeshBasicMaterial({ color: 0x3bd176 }));
  const signalAmberMat = ctx.regMat(new THREE.MeshBasicMaterial({ color: 0xffb84d }));

  interface Rect2D {
    x0: number;
    x1: number;
    z0: number;
    z1: number;
  }

  function subtractRect(src: Rect2D, cut: Rect2D): Rect2D[] {
    if (
      cut.x1 <= src.x0 + 0.01 ||
      cut.x0 >= src.x1 - 0.01 ||
      cut.z1 <= src.z0 + 0.01 ||
      cut.z0 >= src.z1 - 0.01
    ) {
      return [src];
    }
    const out: Rect2D[] = [];
    if (cut.x0 > src.x0 + 0.01) out.push({ x0: src.x0, x1: cut.x0, z0: src.z0, z1: src.z1 });
    if (cut.x1 < src.x1 - 0.01) out.push({ x0: cut.x1, x1: src.x1, z0: src.z0, z1: src.z1 });
    const midX0 = Math.max(src.x0, cut.x0);
    const midX1 = Math.min(src.x1, cut.x1);
    if (cut.z0 > src.z0 + 0.01) out.push({ x0: midX0, x1: midX1, z0: src.z0, z1: cut.z0 });
    if (cut.z1 < src.z1 - 0.01) out.push({ x0: midX0, x1: midX1, z0: cut.z1, z1: src.z1 });
    return out;
  }

  function carveUnderpassFromAsphalt(rec: CityBlockRecord, cutouts: WestRailCutoutRect[]) {
    if (cutouts.length === 0) return;
    rec.surfaceGroup.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(rec.surfaceGroup.matrixWorld).invert();
    const toReplace: Array<{ mesh: THREE.Mesh; rects: Rect2D[] }> = [];

    rec.surfaceGroup.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || m.material !== mats.asphalt) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox;
      if (!bb) return;
      const rel = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
      const localBox = bb.clone().applyMatrix4(rel);
      if (localBox.max.y > 0.05 || localBox.min.y < -0.05) return;

      let rects: Rect2D[] = [
        { x0: localBox.min.x, x1: localBox.max.x, z0: localBox.min.z, z1: localBox.max.z },
      ];
      let hit = false;
      for (const c of cutouts) {
        const next: Rect2D[] = [];
        for (const r of rects) {
          const split = subtractRect(r, { x0: c.minX, x1: c.maxX, z0: c.minZ, z1: c.maxZ });
          if (split.length !== 1 || split[0] !== r) hit = true;
          next.push(...split);
        }
        rects = next;
      }
      if (hit) toReplace.push({ mesh: m, rects });
    });

    for (const item of toReplace) {
      const parent = item.mesh.parent;
      if (parent) parent.remove(item.mesh);
      for (const r of item.rects) {
        const w = r.x1 - r.x0;
        const d = r.z1 - r.z0;
        if (w < 0.02 || d < 0.02) continue;
        const geo = new THREE.PlaneGeometry(w, d);
        geo.rotateX(-Math.PI / 2);
        const uv = geo.attributes.uv;
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, uv.getX(i) * (w / GRID_STEP), uv.getY(i) * (d / GRID_STEP));
        }
        const strip = new THREE.Mesh(geo, mats.asphalt);
        strip.position.set((r.x0 + r.x1) * 0.5, 0, (r.z0 + r.z1) * 0.5);
        strip.receiveShadow = true;
        rec.surfaceGroup.add(strip);
      }
    }
  }

  function attachWestRailInfrastructure(rec: CityBlockRecord) {
    const { bx, bz } = rec;
    if (!isWestRailCorridorBlock(bx, bz)) return;

    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;
    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const casters: StaticShadowCaster[] = [];
    const anchors = rec.lightAnchors;

    const addWorldBox = (
      w: number,
      h: number,
      d: number,
      wx: number,
      wy: number,
      wz: number,
      mat: THREE.Material,
      uvScale = 8,
      castShadow = false,
      yaw = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(wx - cx, wy, wz - cz);
      if (yaw !== 0) m.rotation.y = yaw;
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (castShadow && yaw === 0) {
        pushStaticBoxCaster(casters, cx, cz, 0, wx - cx, wy, wz - cz, w, h, d);
      }
      return m;
    };

    // Always carve depressed underpass cutouts on both bordering corridor blocks
    const cutouts = getWestRailUnderpassCutoutsForBlock(seed, bx, bz);
    if (cutouts.length > 0) {
      carveUnderpassFromAsphalt(rec, cutouts);
    }

    const addTrackSpan = (
      zStart: number,
      zEnd: number,
      dir: 1 | -1,
      terminalTrack: 0 | 1,
      skipCenterIfSame: boolean
    ) => {
      const steps = Math.max(4, Math.ceil(Math.abs(zEnd - zStart) / 2.2));
      const dz = (zEnd - zStart) / steps;
      const halfGauge = WEST_RAIL_GAUGE * 0.5;
      for (let i = 0; i < steps; i++) {
        const za = zStart + i * dz;
        const zb = za + dz;
        const x0 = evalWestRailTrackX(-za, dir, terminalTrack).x;
        const x1 = evalWestRailTrackX(-zb, dir, terminalTrack).x;
        if (skipCenterIfSame && Math.abs(x0 - WEST_RAIL_X) < 0.04 && Math.abs(x1 - WEST_RAIL_X) < 0.04) {
          continue;
        }
        const dx = x1 - x0;
        const segLen = Math.hypot(dx, dz);
        const yaw = Math.atan2(dx, dz);
        const mx = (x0 + x1) * 0.5;
        const mz = (za + zb) * 0.5;
        const nx = dz / segLen;
        const nz = -dx / segLen;

        addWorldBox(2.85, 0.08, segLen + 0.14, mx, 0.04, mz, ballastMat, 6, false, yaw);
        addWorldBox(0.11, 0.16, segLen + 0.06, mx + nx * halfGauge, WEST_RAIL_HEAD_Y - 0.08, mz + nz * halfGauge, railSteelMat, 4, false, yaw);
        addWorldBox(0.11, 0.16, segLen + 0.06, mx - nx * halfGauge, WEST_RAIL_HEAD_Y - 0.08, mz - nz * halfGauge, railSteelMat, 4, false, yaw);

        for (const t of [0.25, 0.75]) {
          addWorldBox(
            2.45,
            0.10,
            0.24,
            THREE.MathUtils.lerp(x0, x1, t),
            0.12,
            THREE.MathUtils.lerp(za, zb, t),
            sleeperMat,
            4,
            false,
            yaw
          );
        }
      }
    };

    const isSiding = isWestRailSidingBz(bz);
    const isViaduct = isWestRailViaductAtBz(seed, bz);

    // Helper: build a 52m 20-block siding high-level platform cleanly inside |lz| <= 28.8
    const buildSidingPlatform = (side: 'east' | 'west') => {
      const pX = side === 'east' ? -99.35 : -110.65;
      const pW = 3.4;
      const edgeX = side === 'east' ? pX - pW * 0.5 + 0.16 : pX + pW * 0.5 - 0.16;
      const pLen = 50.0;
      const topY = WEST_RAIL_PLATFORM_Y;
      addWorldBox(pW, topY, pLen, pX, topY * 0.5, cz, mats.limestone, 10, true);
      addWorldBox(0.22, 0.03, pLen - 0.6, edgeX, topY + 0.015, cz, safetyStripMat, 6, false);

      // Sloped end ramps down to y = 0.14 (z ∈ ±[25.0, 28.8])
      for (const sgn of [-1, 1] as const) {
        const rampSpan = 3.8;
        const rLen = Math.hypot(rampSpan, topY - 0.14);
        const rAng = Math.atan2(topY - 0.14, rampSpan);
        const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(pW, 0.18, rLen), pW, 0.18, rLen, 8));
        const m = new THREE.Mesh(geo, mats.limestone);
        m.position.set(pX - cx, (topY + 0.14) * 0.5 - 0.09, sgn * (pLen * 0.5 + rampSpan * 0.5));
        m.rotation.x = sgn * rAng;
        m.receiveShadow = true;
        bakeGroup.add(m);
      }

      if (rec.kind === 'garden') {
        for (const pzOff of [-18, 0, 18]) {
          addWorldBox(2.0, 6.4, 1.4, pX, -3.15, cz + pzOff, viaductStoneMat, 8, true);
          rec.colliders.push(localBoxToWorldAABB(cx, cz, 0, pX - cx, pzOff, 1.0, 0.7, 0.1, -6.4));
        }
      }

      // Art Deco canopy & columns
      const canopyH = 3.4;
      addWorldBox(pW + 0.4, 0.22, 38.0, pX, topY + canopyH, cz, parapetSteelMat, 10, true);
      for (const lz of [-17, -6, 6, 17]) {
        const colX = pX + (side === 'east' ? 0.92 : -0.92);
        addWorldBox(0.24, canopyH, 0.24, colX, topY + canopyH * 0.5, cz + lz, parapetSteelMat, 4, true);
        rec.colliders.push(
          localBoxToWorldAABB(cx, cz, 0, colX - cx, lz, 0.18, 0.18, topY + canopyH, topY)
        );
      }

      const sectorNum = Math.abs(bz);
      const signMat = mats.createUnionSignMaterial(
        `SECTOR ${sectorNum} · SIDING`,
        side === 'east' ? 'NORTHBOUND · SILVER ZEPHYR' : 'SOUTHBOUND · UNION WEST'
      );
      const signPlane = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(4.2, 0.9)), signMat);
      signPlane.position.set(pX - cx + (side === 'east' ? -0.35 : 0.35), topY + 2.65, 0);
      signPlane.rotation.y = side === 'east' ? -Math.PI / 2 : Math.PI / 2;
      bakeGroup.add(signPlane);

      for (const lz of [-12, 0, 12]) {
        pushLightAnchor(anchors, cx, cz, 0, pX - cx, topY + canopyH - 0.35, lz, 0xffdba0, 12, 20, 1.2, 0, false);
      }
      addWorldBox(0.18, 2.8, 0.18, edgeX, topY + 1.4, cz + 23.8, parapetSteelMat, 4, false);
      const sigLamp = new THREE.Mesh(
        regTmp(new THREE.SphereGeometry(0.14, 8, 6)),
        side === 'east' ? signalGreenMat : signalAmberMat
      );
      sigLamp.position.set(edgeX - cx, topY + 2.9, 23.8);
      bakeGroup.add(sigLamp);
    };

    // Helper: build one half (west or east of x = -105.0) of an E-W bridge or underpass
    // Entire width stays cleanly inside the 12m road right-of-way (z ∈ [szZ - 6.0, szZ + 6.0]).
    const buildCrossingHalf = (sz: number, side: 'west' | 'east') => {
      const crossing = getWestRailCrossingBounds(seed, sz);
      if (!crossing) return;
      const szZ = (sz - 0.5) * GRID_STEP;
      const xStart = side === 'west' ? crossing.rampWestMinX : WEST_RAIL_X;
      const xEnd = side === 'west' ? WEST_RAIL_X : crossing.rampEastMaxX;
      const segCount = 14;
      const segW = (xEnd - xStart) / segCount;

      const roadHalf = 4.4; // 8.8m 2-lane asphalt roadway
      const swCenterOff = roadHalf + 0.725; // 1.45m elevated sidewalk on each side
      const parOff = 5.85; // thin 0.30m parapet strictly inside ±6.0m road right-of-way

      if (crossing.kind === 'bridge') {
        const deckThick = 0.52;
        for (let i = 0; i < segCount; i++) {
          const xa = xStart + i * segW;
          const xb = xa + segW;
          const xm = (xa + xb) * 0.5;
          const ya = evalWestRailRoadCrossingY(seed, xa, szZ, 1.0)?.y ?? 0;
          const yb = evalWestRailRoadCrossingY(seed, xb, szZ, 1.0)?.y ?? 0;
          const ym = (ya + yb) * 0.5;
          const slopeLen = Math.hypot(segW, yb - ya);
          const pitchZ = Math.atan2(yb - ya, segW);

          const rGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(slopeLen + 0.08, deckThick, roadHalf * 2), slopeLen, deckThick, roadHalf * 2, 14));
          const rMesh = new THREE.Mesh(rGeo, mats.asphalt);
          rMesh.position.set(xm - cx, ym - deckThick * 0.5, szZ - cz);
          rMesh.rotation.z = pitchZ;
          rMesh.receiveShadow = true;
          bakeGroup.add(rMesh);

          const overTracks = xm >= crossing.flatMinX - 0.5 && xm <= crossing.flatMaxX + 0.5;
          for (const sgn of [-1, 1] as const) {
            const swGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(slopeLen + 0.08, 0.22, 1.45), slopeLen, 0.22, 1.45, 8));
            const swMesh = new THREE.Mesh(swGeo, mats.limestone);
            swMesh.position.set(xm - cx, ym + 0.02, szZ - cz + sgn * swCenterOff);
            swMesh.rotation.z = pitchZ;
            swMesh.receiveShadow = true;
            bakeGroup.add(swMesh);

            const pGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(slopeLen + 0.08, 1.0, 0.30), slopeLen, 1.0, 0.30, 8));
            const pMesh = new THREE.Mesh(pGeo, overTracks ? parapetSteelMat : mats.limestone);
            pMesh.position.set(xm - cx, ym + 0.62, szZ - cz + sgn * parOff);
            pMesh.rotation.z = pitchZ;
            bakeGroup.add(pMesh);

            if (ym > 0.4) {
              rec.colliders.push(
                localBoxToWorldAABB(
                  cx,
                  cz,
                  0,
                  xm - cx,
                  szZ - cz + sgn * parOff,
                  segW * 0.5 + 0.04,
                  0.18,
                  ym + 1.15,
                  ym - 0.2
                )
              );
            }
          }
        }

        // Steel deck girders & limestone abutment on this side (bottom at y = 5.35 -> 5.03m over railhead)
        const spanHalfX = side === 'west' ? WEST_RAIL_X - crossing.flatMinX : crossing.flatMaxX - WEST_RAIL_X;
        const gMidX = side === 'west' ? WEST_RAIL_X - spanHalfX * 0.5 : WEST_RAIL_X + spanHalfX * 0.5;
        for (const gOff of [-4.2, 0, 4.2]) {
          addWorldBox(spanHalfX + 1.4, 0.68, 0.40, gMidX, WEST_RAIL_BRIDGE_DECK_Y - 0.51, szZ + gOff, parapetSteelMat, 8, true);
        }
        const abutX = side === 'west' ? crossing.flatMinX - 1.15 : crossing.flatMaxX + 1.15;
        addWorldBox(2.3, WEST_RAIL_BRIDGE_DECK_Y, 12.0, abutX, WEST_RAIL_BRIDGE_DECK_Y * 0.5, szZ, mats.limestone, 12, true);
        rec.colliders.push(
          localBoxToWorldAABB(cx, cz, 0, abutX - cx, szZ - cz, 1.15, 6.0, WEST_RAIL_BRIDGE_DECK_Y - 0.2, -0.2)
        );
        // 2 bridge lampposts on this half
        const lampX = side === 'west' ? crossing.flatMinX - 0.5 : crossing.flatMaxX + 0.5;
        for (const sgn of [-1, 1] as const) {
          const lamp = buildStreetlamp(mats);
          lamp.position.set(lampX - cx, WEST_RAIL_BRIDGE_DECK_Y + 0.12, szZ - cz + sgn * 5.25);
          rec.surfaceGroup.add(lamp);
        }
      } else {
        // Underpass half: depressed road + tiled retaining walls + wrought-iron guardrails + colliders
        const fullRoadHalf = 5.65;
        for (let i = 0; i < segCount; i++) {
          const xa = xStart + i * segW;
          const xb = xa + segW;
          const xm = (xa + xb) * 0.5;
          const ya = evalWestRailRoadCrossingY(seed, xa, szZ, 1.0)?.y ?? 0;
          const yb = evalWestRailRoadCrossingY(seed, xb, szZ, 1.0)?.y ?? 0;
          const ym = (ya + yb) * 0.5;
          const slopeLen = Math.hypot(segW, yb - ya);
          const pitchZ = Math.atan2(yb - ya, segW);

          const rGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(slopeLen + 0.08, 0.22, fullRoadHalf * 2), slopeLen, 0.22, fullRoadHalf * 2, 14));
          const rMesh = new THREE.Mesh(rGeo, mats.asphalt);
          rMesh.position.set(xm - cx, ym - 0.11, szZ - cz);
          rMesh.rotation.z = pitchZ;
          rMesh.receiveShadow = true;
          bakeGroup.add(rMesh);

          const wallTop = 0.28;
          const wallBot = Math.min(ya, yb) - 0.18;
          const wallH = wallTop - wallBot;
          if (wallH > 0.2) {
            for (const sgn of [-1, 1] as const) {
              const wz = szZ + sgn * 5.82;
              addWorldBox(segW + 0.06, wallH, 0.36, xm, (wallTop + wallBot) * 0.5, wz, tileWallMat, 8, false);
              addWorldBox(segW + 0.06, 0.90, 0.14, xm, 0.59, wz, parapetSteelMat, 6, false);
              // Keep surface pedestrians from falling into the sunken road trench
              rec.colliders.push(
                localBoxToWorldAABB(cx, cz, 0, xm - cx, wz - cz, segW * 0.5 + 0.04, 0.22, 1.05, Math.min(ya, yb))
              );
            }
          }
        }
        // Overhead rail bridge slab owned by east half (-1, bz)
        if (side === 'east') {
          addWorldBox(6.8, 0.52, 12.0, WEST_RAIL_X, -0.26, szZ, parapetSteelMat, 10, true);
          for (const sgn of [-1, 1] as const) {
            addWorldBox(0.30, 1.38, 12.0, WEST_RAIL_X + sgn * 3.25, 0.42, szZ, parapetSteelMat, 8, true);
          }
          pushLightAnchor(anchors, cx, cz, 0, WEST_RAIL_X - cx, -0.68, szZ - cz, 0xffe2ad, 14, 20, 1.35, 0, false);
        }
      }
    };

    // -------------------------------------------------------------------------
    // Block (-1, bz) owns: tracks, viaducts, east crossing half, east siding platform
    // -------------------------------------------------------------------------
    if (bx === -1) {
      const zSouth = bz === 0 ? WEST_RAIL_TERMINAL_BUMPER_Z : cz + 35.0;
      const zNorth = cz - 35.0;

      addTrackSpan(zSouth, zNorth, -1, 0, false);
      if (bz === 0 || bz === -1 || bz === -2) {
        const t2South = Math.min(zSouth, WEST_RAIL_TERMINAL_BUMPER_Z);
        const t2North = Math.max(zNorth, -WEST_RAIL_TRACK2_MERGE_Q);
        if (t2North < t2South) {
          addTrackSpan(t2South, t2North, 1, 1, bz !== 0);
        }
      }
      if (isSiding || isWestRailSidingBz(bz - 1) || isWestRailSidingBz(bz + 1)) {
        addTrackSpan(zSouth, zNorth, 1, 0, true);
        if (isSiding) {
          addWorldBox(
            WEST_RAIL_SIDING_HALF_SEP * 2 + 2.8,
            0.09,
            WEST_RAIL_SIDING_FLAT_HALF * 2,
            WEST_RAIL_X,
            0.045,
            cz,
            ballastMat,
            10,
            false
          );
        }
      }

      if (bz === 0) {
        for (const bxW of [WEST_RAIL_X, -98.2]) {
          addWorldBox(2.2, 1.05, 0.72, bxW, 0.56, WEST_RAIL_TERMINAL_BUMPER_Z + 0.36, parapetSteelMat, 4, true);
          addWorldBox(2.35, 0.24, 0.24, bxW, 0.92, WEST_RAIL_TERMINAL_BUMPER_Z + 0.04, safetyStripMat, 4, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, bxW - cx, WEST_RAIL_TERMINAL_BUMPER_Z + 0.36, 1.15, 0.42, 1.3, 0.1)
          );
        }
      }

      if (!isViaduct && bz < 0 && !isSiding) {
        addWorldBox(0.30, 0.18, 58.0, WEST_RAIL_X - 3.05, 0.09, cz, mats.limestone, 10, false);
        addWorldBox(0.30, 0.18, 58.0, WEST_RAIL_X + 3.05, 0.09, cz, mats.limestone, 10, false);
      }

      if (bz < 0 && !isSiding && Math.abs(bz) % 5 === 0) {
        const sigX = WEST_RAIL_X + 3.55;
        addWorldBox(0.18, 3.8, 0.18, sigX, 1.9, cz, parapetSteelMat, 4, true);
        addWorldBox(0.46, 0.78, 0.36, sigX, 3.65, cz, parapetSteelMat, 4, false);
        const lamp = new THREE.Mesh(
          regTmp(new THREE.SphereGeometry(0.13, 8, 6)),
          Math.abs(bz) % 10 === 0 ? signalGreenMat : signalAmberMat
        );
        lamp.position.set(sigX - cx, 3.65, 0.2);
        bakeGroup.add(lamp);
      }

      // True-arch Roman Garden stone viaduct spanning bz ∈ [-35, +35]
      if (isViaduct) {
        const deckW = isSiding ? 9.6 : 6.0;
        addWorldBox(deckW, 0.72, GRID_STEP, WEST_RAIL_X, -0.36, cz, viaductStoneMat, 12, true);
        // Stone parapets & brass handrails flanking viaduct
        for (const sgn of [-1, 1] as const) {
          const px = WEST_RAIL_X + sgn * (deckW * 0.5 - 0.22);
          addWorldBox(0.38, 0.96, GRID_STEP, px, 0.48, cz, viaductStoneMat, 10, true);
          addWorldBox(0.14, 0.10, GRID_STEP, px, 1.02, cz, mats.agedBrass, 8, false);
        }
        // 5 semicircular stone arch bays across the 70m block (14m center-to-center piers)
        const bayArchGeo = regTmp(
          createViaductArchWallGeo(14.0, -6.3, -0.72, 5.2, -5.0, deckW - 0.6)
        );
        for (let iz = -28; iz <= 28; iz += 14) {
          const archMesh = new THREE.Mesh(bayArchGeo, viaductStoneMat);
          archMesh.position.set(WEST_RAIL_X - cx, 0, iz);
          archMesh.receiveShadow = true;
          bakeGroup.add(archMesh);
        }
        // Flared travertine pier plinths, capitals & colliders at bay edges
        for (const pzOff of [-21, -7, 7, 21]) {
          addWorldBox(deckW - 0.1, 0.46, 3.9, WEST_RAIL_X, -6.07, cz + pzOff, viaductStoneMat, 8, false);
          addWorldBox(deckW - 0.1, 0.36, 4.1, WEST_RAIL_X, -0.90, cz + pzOff, viaductStoneMat, 8, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, WEST_RAIL_X - cx, pzOff, (deckW - 0.6) * 0.5, 1.8, -0.6, -6.4)
          );
          pushLightAnchor(anchors, cx, cz, 0, WEST_RAIL_X - cx, 1.35, pzOff, 0xffdba0, 10, 16, 0.9, 0, false);
        }
      }

      buildCrossingHalf(bz, 'east');
      if (isSiding) {
        buildSidingPlatform('east');
      }
    }

    // -------------------------------------------------------------------------
    // Block (-2, bz) owns: west crossing half + west 20-block siding platform
    // -------------------------------------------------------------------------
    if (bx === -2) {
      buildCrossingHalf(bz, 'west');
      if (isSiding) {
        buildSidingPlatform('west');
      }
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const expandBox = new THREE.Box3();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      rec.surfaceGroup.add(mesh);
      if (!part.geo.boundingBox) part.geo.computeBoundingBox();
      if (part.geo.boundingBox) {
        expandBox.copy(part.geo.boundingBox).translate(new THREE.Vector3(cx, 0, cz));
        rec.boundingBox.union(expandBox);
      }
    }

    // Ensure bridge streetlamps & viaducts are covered by boundingBox
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 38);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 38);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 42);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 42);
    if (getWestRailCrossingBounds(seed, bz)?.kind === 'bridge') {
      rec.boundingBox.max.y = Math.max(rec.boundingBox.max.y, WEST_RAIL_BRIDGE_DECK_Y + 7.0);
    }

    if (casters.length > 0) {
      const { mesh, bounds } = finalizeBlockShadowMesh(casters);
      rec.westRailShadowMesh = mesh;
      rec.westRailShadowBounds = bounds;
    }

    void WEST_RAIL_SIDING_INTERVAL_BLOCKS;
  }

  return { attachWestRailInfrastructure };
}
