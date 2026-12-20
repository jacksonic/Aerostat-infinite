import * as THREE from 'three';
import { CityBlockRecord } from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  STREET_WIDTH,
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
  WEST_RAIL_UNDERPASS_FLOOR_Y,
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
 * Attaches West Rail tracks, sleepers, buffer stops, wayside signals,
 * Roman Garden stone viaducts, E-W road bridges & underpasses (carving out
 * flat asphalt over sunken roads), and 20-block passing-siding stations.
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
  const viaductStoneMat = mats.limestone;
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
    if (cut.x1 <= src.x0 + 0.01 || cut.x0 >= src.x1 - 0.01 || cut.z1 <= src.z0 + 0.01 || cut.z0 >= src.z1 - 0.01) {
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

  /**
   * Splits flat y≈0 asphalt meshes inside rec.surfaceGroup around depressed
   * underpass cutouts so the sunken road opens cleanly to the sky.
   */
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

      let rects: Rect2D[] = [{
        x0: localBox.min.x,
        x1: localBox.max.x,
        z0: localBox.min.z,
        z1: localBox.max.z,
      }];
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

  function attachWestRailInfrastructure(rec: CityBlockRecord): void {
    const { bx, bz } = rec;
    if (!isWestRailCorridorBlock(bx, bz)) return;

    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;

    const cutouts = getWestRailUnderpassCutoutsForBlock(seed, bx, bz);
    if (cutouts.length > 0) {
      carveUnderpassFromAsphalt(rec, cutouts);
    }

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const casters: StaticShadowCaster[] = [];
    const anchors = rec.lightAnchors ?? [];
    rec.lightAnchors = anchors;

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
      rotY = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(wx - cx, wy, wz - cz);
      if (rotY !== 0) m.rotation.y = rotY;
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (castShadow) {
        pushStaticBoxCaster(casters, cx, cz, 0, wx - cx, wy, wz - cz, w, h, d, 0, rotY, 0);
      }
    };

    const addWorldBeam = (
      ax: number,
      az: number,
      bxW: number,
      bzW: number,
      yCenter: number,
      width: number,
      height: number,
      mat: THREE.Material
    ) => {
      const dx = bxW - ax;
      const dz = bzW - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) return;
      const geo = regTmp(new THREE.BoxGeometry(width, height, len + 0.04));
      const m = new THREE.Mesh(geo, mat);
      m.position.set((ax + bxW) * 0.5 - cx, yCenter, (az + bzW) * 0.5 - cz);
      m.rotation.y = Math.atan2(dx, dz);
      m.receiveShadow = true;
      bakeGroup.add(m);
    };

    const addTrackSpan = (
      zStart: number,
      zEnd: number,
      dir: 1 | -1,
      terminalTrack: 0 | 1,
      emitBed: boolean,
      skipMainlineOverlap: boolean
    ) => {
      const zMin = Math.min(zStart, zEnd);
      const zMax = Math.max(zStart, zEnd);
      const step = 2.0;
      const halfG = WEST_RAIL_GAUGE * 0.5;
      for (let z0 = zMin; z0 < zMax - 0.01; z0 += step) {
        const z1 = Math.min(zMax, z0 + step);
        const q0 = -z0;
        const q1 = -z1;
        const x0 = evalWestRailTrackX(q0, dir, terminalTrack).x;
        const x1 = evalWestRailTrackX(q1, dir, terminalTrack).x;
        if (skipMainlineOverlap && Math.abs(x0 - WEST_RAIL_X) < 0.02 && Math.abs(x1 - WEST_RAIL_X) < 0.02) {
          continue;
        }
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        const nx = dz / len;
        const nz = -dx / len;

        if (emitBed) {
          addWorldBeam(x0, z0, x1, z1, 0.05, 3.0, 0.10, ballastMat);
        }
        addWorldBeam(x0 + nx * halfG, z0 + nz * halfG, x1 + nx * halfG, z1 + nz * halfG, WEST_RAIL_HEAD_Y - 0.07, 0.09, 0.14, railSteelMat);
        addWorldBeam(x0 - nx * halfG, z0 - nz * halfG, x1 - nx * halfG, z1 - nz * halfG, WEST_RAIL_HEAD_Y - 0.07, 0.09, 0.14, railSteelMat);

        // Timber sleepers every ~1.0m
        for (const t of [0.25, 0.75]) {
          const sx = THREE.MathUtils.lerp(x0, x1, t);
          const sz = THREE.MathUtils.lerp(z0, z1, t);
          const yaw = Math.atan2(dx, dz);
          addWorldBox(2.4, 0.10, 0.24, sx, 0.12, sz, sleeperMat, 4, false, yaw);
        }
      }
    };

    const isSiding = isWestRailSidingBz(bz);
    const isViaduct = isWestRailViaductAtBz(seed, bz);

    // Helper: build a 20-block siding high-level platform on one side
    const buildSidingPlatform = (side: 'east' | 'west') => {
      const pX = side === 'east' ? -99.2 : -110.8;
      const pW = 3.6;
      const edgeX = side === 'east' ? pX - pW * 0.5 + 0.16 : pX + pW * 0.5 - 0.16;
      const pLen = 44.0;
      const topY = WEST_RAIL_PLATFORM_Y;
      addWorldBox(pW, topY, pLen, pX, topY * 0.5, cz, viaductStoneMat, 10, true);
      addWorldBox(0.22, 0.03, pLen - 0.6, edgeX, topY + 0.015, cz, safetyStripMat, 6, false);

      // Sloped end ramps down to y = 0.14
      for (const sgn of [-1, 1] as const) {
        const rampSpan = 4.0;
        const rLen = Math.hypot(rampSpan, topY - 0.14);
        const rAng = Math.atan2(topY - 0.14, rampSpan);
        const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(pW, 0.18, rLen), pW, 0.18, rLen, 8));
        const m = new THREE.Mesh(geo, viaductStoneMat);
        m.position.set(pX - cx, (topY + 0.14) * 0.5 - 0.09, sgn * (pLen * 0.5 + rampSpan * 0.5));
        m.rotation.x = sgn * rAng;
        m.receiveShadow = true;
        bakeGroup.add(m);
      }

      // If sitting over a sunken Roman Garden, carry the platform on travertine piers to y = -6.3
      if (rec.kind === 'garden') {
        for (const pzOff of [-16, 0, 16]) {
          addWorldBox(2.0, 6.4, 1.4, pX, -3.15, cz + pzOff, viaductStoneMat, 8, true);
          rec.colliders.push(localBoxToWorldAABB(cx, cz, 0, pX - cx, pzOff, 1.0, 0.7, 0.1, -6.4));
        }
      }

      // Art Deco canopy & columns
      const canopyH = 3.25;
      addWorldBox(pW + 0.5, 0.22, 34.0, pX, topY + canopyH, cz, parapetSteelMat, 10, true);
      for (const lz of [-15, -5, 5, 15]) {
        const colX = pX + (side === 'east' ? 0.95 : -0.95);
        addWorldBox(0.24, canopyH, 0.24, colX, topY + canopyH * 0.5, cz + lz, parapetSteelMat, 4, true);
        rec.colliders.push(
          localBoxToWorldAABB(cx, cz, 0, colX - cx, lz, 0.18, 0.18, topY + canopyH, topY)
        );
      }

      // Station sign & warm lights
      const sectorNum = Math.abs(bz);
      const signMat = mats.createUnionSignMaterial(
        `SECTOR ${sectorNum} · SIDING`,
        side === 'east' ? 'NORTHBOUND · SILVER ZEPHYR' : 'SOUTHBOUND · UNION WEST'
      );
      const signPlane = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(4.2, 0.9)), signMat);
      signPlane.position.set(pX - cx + (side === 'east' ? -0.35 : 0.35), topY + 2.55, 0);
      signPlane.rotation.y = side === 'east' ? -Math.PI / 2 : Math.PI / 2;
      bakeGroup.add(signPlane);

      for (const lz of [-10, 0, 10]) {
        pushLightAnchor(anchors, cx, cz, 0, pX - cx, topY + canopyH - 0.35, lz, 0xffdba0, 12, 20, 1.2, 0, false);
      }
      // Subtle warning/approach beacon
      addWorldBox(0.18, 2.8, 0.18, edgeX, topY + 1.4, cz + 21.2, parapetSteelMat, 4, false);
      const sigLamp = new THREE.Mesh(
        regTmp(new THREE.SphereGeometry(0.14, 8, 6)),
        side === 'east' ? signalGreenMat : signalAmberMat
      );
      sigLamp.position.set(edgeX - cx, topY + 2.9, 21.2);
      bakeGroup.add(sigLamp);
    };

    // -------------------------------------------------------------------------
    // Block (-1, bz) owns: tracks, viaducts, road bridges/underpasses, east siding platform
    // -------------------------------------------------------------------------
    if (bx === -1) {
      const zSouth = bz === 0 ? WEST_RAIL_TERMINAL_BUMPER_Z : cz + 35.0;
      const zNorth = cz - 35.0;

      // Track 1 (Mainline & West Siding + turnout tails at 20-block stops)
      addTrackSpan(zSouth, zNorth, -1, 0, true, false);
      // Track 2 turnout leaving Union West Terminal
      if (bz === 0 || bz === -1) {
        const t2South = Math.min(zSouth, WEST_RAIL_TERMINAL_BUMPER_Z);
        const t2North = Math.max(zNorth, -WEST_RAIL_TRACK2_MERGE_Q);
        if (t2North < t2South) {
          addTrackSpan(t2South, t2North, 1, 1, true, bz === -1);
        }
      }
      // 20-block passing siding twin East track (and turnout tails on bz ± 1)
      if (isSiding || isWestRailSidingBz(bz - 1) || isWestRailSidingBz(bz + 1)) {
        addTrackSpan(zSouth, zNorth, 1, 0, true, true);
        if (isSiding) {
          // Straight west siding tail is already drawn by the first span; add east siding deck fill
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

      // Buffer stops at Union West Terminal (z = +24.8)
      if (bz === 0) {
        for (const bxW of [WEST_RAIL_X, -98.2]) {
          addWorldBox(2.2, 1.05, 0.72, bxW, 0.56, WEST_RAIL_TERMINAL_BUMPER_Z + 0.36, parapetSteelMat, 4, true);
          addWorldBox(2.35, 0.24, 0.24, bxW, 0.92, WEST_RAIL_TERMINAL_BUMPER_Z + 0.04, safetyStripMat, 4, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, bxW - cx, WEST_RAIL_TERMINAL_BUMPER_Z + 0.36, 1.15, 0.42, 1.3, 0.1)
          );
        }
      }

      // Street-level stone edging curbs flanking straight corridor track
      if (!isViaduct && bz < 0 && !isSiding) {
        addWorldBox(0.32, 0.18, 58.0, WEST_RAIL_X - 3.05, 0.09, cz, viaductStoneMat, 10, false);
        addWorldBox(0.32, 0.18, 58.0, WEST_RAIL_X + 3.05, 0.09, cz, viaductStoneMat, 10, false);
      }

      // Wayside Art Deco aspect signal on non-siding straight blocks every 5 blocks
      if (bz < 0 && !isSiding && Math.abs(bz) % 5 === 0) {
        const sigX = WEST_RAIL_X + 3.6;
        addWorldBox(0.18, 3.8, 0.18, sigX, 1.9, cz, parapetSteelMat, 4, true);
        addWorldBox(0.46, 0.78, 0.36, sigX, 3.65, cz, parapetSteelMat, 4, false);
        const lamp = new THREE.Mesh(
          regTmp(new THREE.SphereGeometry(0.13, 8, 6)),
          Math.abs(bz) % 10 === 0 ? signalGreenMat : signalAmberMat
        );
        lamp.position.set(sigX - cx, 3.65, 0.2);
        bakeGroup.add(lamp);
      }

      // Roman Garden Stone Viaduct (y = -0.75..0.0 deck, classical piers down to -6.3)
      if (isViaduct) {
        const deckW = isSiding ? 9.6 : 5.8;
        addWorldBox(deckW, 0.75, GRID_STEP, WEST_RAIL_X, -0.375, cz, viaductStoneMat, 12, true);
        // Low stone parapets & bronze top handrails flanking the viaduct deck
        for (const sgn of [-1, 1] as const) {
          const px = WEST_RAIL_X + sgn * (deckW * 0.5 - 0.22);
          addWorldBox(0.38, 0.98, GRID_STEP, px, 0.49, cz, viaductStoneMat, 10, true);
          addWorldBox(0.14, 0.10, GRID_STEP, px, 1.03, cz, mats.agedBrass, 8, false);
        }
        // Classical piers every 14m, arched spandrels keeping the garden floor below open & walkable
        for (const pzOff of [-28, -14, 0, 14, 28]) {
          addWorldBox(deckW - 0.8, 5.55, 1.35, WEST_RAIL_X, -3.525, cz + pzOff, viaductStoneMat, 10, true);
          addWorldBox(deckW - 0.3, 0.42, 1.8, WEST_RAIL_X, -0.96, cz + pzOff, viaductStoneMat, 8, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, WEST_RAIL_X - cx, pzOff, (deckW - 0.8) * 0.5, 0.72, -0.6, -6.4)
          );
        }
        // Arched spandrel ribs between piers
        for (let iz = -21; iz <= 21; iz += 14) {
          addWorldBox(deckW - 1.1, 1.05, 12.6, WEST_RAIL_X, -1.28, cz + iz, viaductStoneMat, 10, false);
          pushLightAnchor(anchors, cx, cz, 0, WEST_RAIL_X - cx, 1.35, iz, 0xffdba0, 10, 16, 0.9, 0, false);
        }
      }

      // E-W Road Crossing on north edge sz = bz (z = cz - 35.0)
      const crossing = getWestRailCrossingBounds(seed, bz);
      if (crossing) {
        const szZ = cz - 35.0;
        const sampleCount = 24;
        const xMin = crossing.rampWestMinX;
        const xMax = crossing.rampEastMaxX;
        const segW = (xMax - xMin) / sampleCount;

        if (crossing.kind === 'bridge') {
          const deckThick = 0.55;
          const roadHalf = STREET_WIDTH * 0.5;
          for (let i = 0; i < sampleCount; i++) {
            const xa = xMin + i * segW;
            const xb = xa + segW;
            const xm = (xa + xb) * 0.5;
            const ya = evalWestRailRoadCrossingY(seed, xa, szZ, 1.0)?.y ?? 0;
            const yb = evalWestRailRoadCrossingY(seed, xb, szZ, 1.0)?.y ?? 0;
            const ym = (ya + yb) * 0.5;
            const slopeLen = Math.hypot(segW, yb - ya);
            const pitchZ = Math.atan2(yb - ya, segW);

            // Asphalt roadway slab
            const rGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(slopeLen + 0.08, deckThick, roadHalf * 2), slopeLen, deckThick, roadHalf * 2, 14));
            const rMesh = new THREE.Mesh(rGeo, mats.asphalt);
            rMesh.position.set(xm - cx, ym - deckThick * 0.5, szZ - cz);
            rMesh.rotation.z = pitchZ;
            rMesh.receiveShadow = true;
            bakeGroup.add(rMesh);

            // Raised sidewalks + Art Deco steel/stone parapets on north & south edges
            for (const sgn of [-1, 1] as const) {
              const swZ = szZ + sgn * (roadHalf + 1.05);
              const swGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(slopeLen + 0.08, 0.24, 2.1), slopeLen, 0.24, 2.1, 8));
              const swMesh = new THREE.Mesh(swGeo, viaductStoneMat);
              swMesh.position.set(xm - cx, ym + 0.02, swZ - cz);
              swMesh.rotation.z = pitchZ;
              swMesh.receiveShadow = true;
              bakeGroup.add(swMesh);

              const parZ = szZ + sgn * (roadHalf + 1.98);
              const pGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(slopeLen + 0.08, 1.02, 0.34), slopeLen, 1.02, 0.34, 8));
              const pMesh = new THREE.Mesh(pGeo, i >= 7 && i <= 16 ? parapetSteelMat : viaductStoneMat);
              pMesh.position.set(xm - cx, ym + 0.65, parZ - cz);
              pMesh.rotation.z = pitchZ;
              bakeGroup.add(pMesh);
            }
          }

          // Deep steel deck girders across the center rail span + tapered limestone abutments
          const spanLen = crossing.flatMaxX - crossing.flatMinX;
          const spanMidX = (crossing.flatMinX + crossing.flatMaxX) * 0.5;
          for (const gOff of [-5.2, 0, 5.2]) {
            addWorldBox(spanLen + 2.4, 0.85, 0.42, spanMidX, WEST_RAIL_BRIDGE_DECK_Y - 0.72, szZ + gOff, parapetSteelMat, 10, true);
          }
          for (const abutX of [crossing.flatMinX - 1.2, crossing.flatMaxX + 1.2]) {
            addWorldBox(2.4, WEST_RAIL_BRIDGE_DECK_Y, STREET_WIDTH + 4.2, abutX, WEST_RAIL_BRIDGE_DECK_Y * 0.5, szZ, viaductStoneMat, 12, true);
            rec.colliders.push(
              localBoxToWorldAABB(cx, cz, 0, abutX - cx, szZ - cz, 1.2, STREET_WIDTH * 0.5 + 2.1, WEST_RAIL_BRIDGE_DECK_Y - 0.2, -0.2)
            );
          }
          // 4 bridge lampposts
          for (const lxW of [crossing.flatMinX - 0.5, crossing.flatMaxX + 0.5]) {
            for (const sgn of [-1, 1] as const) {
              const lamp = buildStreetlamp(mats);
              lamp.position.set(lxW - cx, WEST_RAIL_BRIDGE_DECK_Y + 0.14, szZ - cz + sgn * 7.1);
              rec.surfaceGroup.add(lamp);
            }
          }
        } else {
          // Underpass: depressed asphalt road + retaining walls + overhead steel rail bridge at y = 0
          const roadHalf = STREET_WIDTH * 0.5;
          for (let i = 0; i < sampleCount; i++) {
            const xa = xMin + i * segW;
            const xb = xa + segW;
            const xm = (xa + xb) * 0.5;
            const ya = evalWestRailRoadCrossingY(seed, xa, szZ, 1.0)?.y ?? 0;
            const yb = evalWestRailRoadCrossingY(seed, xb, szZ, 1.0)?.y ?? 0;
            const ym = (ya + yb) * 0.5;
            const slopeLen = Math.hypot(segW, yb - ya);
            const pitchZ = Math.atan2(yb - ya, segW);

            const rGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(slopeLen + 0.08, 0.22, roadHalf * 2), slopeLen, 0.22, roadHalf * 2, 14));
            const rMesh = new THREE.Mesh(rGeo, mats.asphalt);
            rMesh.position.set(xm - cx, ym - 0.11, szZ - cz);
            rMesh.rotation.z = pitchZ;
            rMesh.receiveShadow = true;
            bakeGroup.add(rMesh);

            // Side retaining walls rising cleanly from depressed floor up to y = 0.28 + wrought-iron guardrail
            const wallTop = 0.28;
            const wallBot = Math.min(ya, yb) - 0.18;
            const wallH = wallTop - wallBot;
            if (wallH > 0.2) {
              for (const sgn of [-1, 1] as const) {
                const wz = szZ + sgn * (roadHalf + 0.22);
                addWorldBox(segW + 0.06, wallH, 0.44, xm, (wallTop + wallBot) * 0.5, wz, tileWallMat, 8, false);
                addWorldBox(segW + 0.06, 0.92, 0.14, xm, 0.60, wz + sgn * 0.12, parapetSteelMat, 6, false);
              }
            }
          }
          // Overhead through-plate-girder rail bridge carrying tracks straight across at y = 0
          addWorldBox(6.8, 0.58, STREET_WIDTH + 0.8, WEST_RAIL_X, -0.29, szZ, parapetSteelMat, 10, true);
          for (const sgn of [-1, 1] as const) {
            addWorldBox(0.32, 1.45, STREET_WIDTH + 1.0, WEST_RAIL_X + sgn * 3.25, 0.42, szZ, parapetSteelMat, 8, true);
          }
          // Warm underpass ceiling lights under the rail bridge
          pushLightAnchor(anchors, cx, cz, 0, WEST_RAIL_X - cx, -0.75, szZ - cz, 0xffe2ad, 14, 20, 1.35, 0, false);
        }
      }

      if (isSiding) {
        buildSidingPlatform('east');
      }
    }

    // -------------------------------------------------------------------------
    // Block (-2, bz) owns: 20-block West Siding Station Platform
    // -------------------------------------------------------------------------
    if (bx === -2 && isSiding) {
      buildSidingPlatform('west');
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      rec.surfaceGroup.add(mesh);
    }

    if (casters.length > 0) {
      const { mesh, bounds } = finalizeBlockShadowMesh(casters);
      rec.westRailShadowMesh = mesh;
      rec.westRailShadowBounds = bounds;
    }

    // Keep unused imports clean
    void WEST_RAIL_SIDING_INTERVAL_BLOCKS;
    void WEST_RAIL_UNDERPASS_FLOOR_Y;
  }

  return { attachWestRailInfrastructure };
}
