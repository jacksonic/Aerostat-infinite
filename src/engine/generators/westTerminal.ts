import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  RainSpoutPoint,
} from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  pushLightAnchor,
  pushRectCornerSpouts,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { WEST_RAIL_PLATFORM_Y, WEST_RAIL_TERMINAL_BUMPER_Z } from './westRailNetwork';

/**
 * Builds Union West Terminal on block (-1, 0) as a Victorian brick train station
 * platform area (NO glass dome/vault — open sky above the tracks!).
 * - Preserves the east sidewalk strip (lx ∈ [25.5, 29.0], world x ∈ [-44.5, -41.0])
 *   completely flat at y = 0.14 for the Opposite Union Streetcar Platform.
 * - Victorian brick station house with limestone quoins, arched brick portals,
 *   gabled brick clock pediment, pitched slate roof, timber concourse, and ticket hall.
 * - Three 55.2m brick-edged high-level platforms (z ∈ [-27.6, +27.6], y = 1.15m)
 *   sheltered by individual Victorian cast-iron & timber pitched canopies with
 *   warm globe lanterns and open sky over Track 1 (-105.0) & Track 2 (-98.2).
 */
export function createWestTerminalGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
) {
  const {
    mats,
    isSoftwareGl,
    regGeo,
    streetPlaneGeo,
    sidewalkGeo,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;
  const { buildStreetlamp } = streetProps;

  // Terminal deck/platform local X bounds relative to cx = -70.0 (sized for +33% 4.48m Silver Zephyr)
  //   West Platform:       wx ∈ [-111.00, -107.35] -> lx ∈ [-41.00, -37.35]
  //   Track 1:             wx = -105.0             -> lx = -35.0
  //   Center Island Plat:  wx ∈ [-102.65, -99.35]  -> lx ∈ [-32.65, -29.35]
  //   Track 2:             wx = -97.0              -> lx = -27.0
  //   East Concourse Plat: wx ∈ [-94.65, -84.0]    -> lx ∈ [-24.65, -14.0]
  //   Concourse Ramp:      wx ∈ [-84.0, -78.0]     -> lx ∈ [-14.0, -8.0] (0.20 → 1.15)
  //   Victorian Station:   wx ∈ [-60.0, -46.0]     -> lx ∈ [10.0, 24.0]
  //   Streetcar strip:     wx ∈ [-44.5, -41.0]     -> lx ∈ [25.5, 29.0] (UNTOUCHED y = 0.14)

  const safetyStripMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9a834,
      roughness: 0.65,
      metalness: 0.05,
    })
  );

  const castIronMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0x22292d,
      roughness: 0.48,
      metalness: 0.68,
    })
  );

  const slateRoofMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2f3840,
      roughness: 0.72,
      metalness: 0.16,
    })
  );

  const lanternGlowMat = ctx.regMat(
    new THREE.MeshBasicMaterial({
      color: 0xffe4aa,
    })
  );

  const trackSign1Mat = mats.createUnionSignMaterial('PLATFORM 1 · WEST', 'SILVER ZEPHYR · NORTH');
  const trackSign2Mat = mats.createUnionSignMaterial('PLATFORM 2 · EAST', 'SILVER COMET · NORTH');
  const headhouseSignMat = mats.createUnionSignMaterial(
    'UNION WEST STATION',
    'VICTORIAN MAINLINE PLATFORMS'
  );
  const depBoardMat = mats.createUnionSignMaterial(
    'DEPARTURES · EVERY 4 MIN',
    'SECTOR 20 · 40 · 60 NORTH'
  );

  const ironColumnGeo = regGeo(new THREE.CylinderGeometry(0.14, 0.18, 5.30, 10));
  const ironColBaseGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.28, 0.55, 8));
  const lanternGlobeGeo = regGeo(new THREE.SphereGeometry(0.20, 10, 8));
  const benchSeatGeo = regGeo(new THREE.BoxGeometry(2.4, 0.12, 0.56));
  const benchBackGeo = regGeo(new THREE.BoxGeometry(2.4, 0.52, 0.09));
  const benchLegGeo = regGeo(new THREE.BoxGeometry(0.1, 0.44, 0.5));

  function buildWestTerminalBlock(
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
    const rainSpouts: RainSpoutPoint[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    // Base street asphalt & sidewalk (east strip stays completely flat at y = 0.14)
    const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
    street.receiveShadow = true;
    surfaceGroup.add(street);

    const sidewalk = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
    sidewalk.position.y = 0.07;
    sidewalk.receiveShadow = true;
    surfaceGroup.add(sidewalk);

    const bakeGroup = new THREE.Group();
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
      ly: number,
      lz: number,
      mat: THREE.Material,
      uvScale = 12,
      castShadow = false,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, ly, lz);
      if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (castShadow && rx === 0 && ry === 0 && rz === 0) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, ly, lz, w, h, d);
      }
      return m;
    };

    const addSolidBox = (
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      mat: THREE.Material,
      uvScale = 12
    ) => {
      addBox(w, h, d, lx, ly, lz, mat, uvScale, true);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, lx, lz, w * 0.5, d * 0.5, ly + h * 0.5, ly - h * 0.5)
      );
    };

    // -------------------------------------------------------------------------
    // 1. Brick-Edged Platforms, Flagstone Concourse, Cross-Platform & Ramps
    // -------------------------------------------------------------------------
    const platZMin = -WEST_RAIL_TERMINAL_BUMPER_Z; // -27.6
    const platZMax = WEST_RAIL_TERMINAL_BUMPER_Z;  // +27.6
    const platLen = platZMax - platZMin;           // 55.2m
    const platCenterZ = 0.0;

    // Main concourse flagstone/brick courtyard floor (lx ∈ [-8.0, 24.5], lz ∈ [-27.6, 27.6])
    addBox(32.5, 0.20, platLen, 8.25, 0.10, platCenterZ, mats.sidewalk, 16, false);

    // West Platform (lx ∈ [-41.00, -37.35], brick apron wall + limestone coping top)
    addBox(3.65, WEST_RAIL_PLATFORM_Y - 0.16, platLen, -39.175, (WEST_RAIL_PLATFORM_Y - 0.16) * 0.5, platCenterZ, mats.darkBrick, 10, true);
    addBox(3.70, 0.16, platLen, -39.175, WEST_RAIL_PLATFORM_Y - 0.08, platCenterZ, mats.limestone, 12, false);
    addBox(0.22, 0.03, platLen - 0.6, -37.51, WEST_RAIL_PLATFORM_Y + 0.015, platCenterZ, safetyStripMat, 8, false);

    // Center Island Platform (lx ∈ [-32.65, -29.35])
    addBox(3.30, WEST_RAIL_PLATFORM_Y - 0.16, platLen, -31.0, (WEST_RAIL_PLATFORM_Y - 0.16) * 0.5, platCenterZ, mats.darkBrick, 10, true);
    addBox(3.34, 0.16, platLen, -31.0, WEST_RAIL_PLATFORM_Y - 0.08, platCenterZ, mats.limestone, 12, false);
    addBox(0.22, 0.03, platLen - 0.6, -32.49, WEST_RAIL_PLATFORM_Y + 0.015, platCenterZ, safetyStripMat, 8, false);
    addBox(0.22, 0.03, platLen - 0.6, -29.51, WEST_RAIL_PLATFORM_Y + 0.015, platCenterZ, safetyStripMat, 8, false);

    // East Concourse Platform (lx ∈ [-24.65, -14.0])
    addBox(10.65, WEST_RAIL_PLATFORM_Y - 0.16, platLen, -19.325, (WEST_RAIL_PLATFORM_Y - 0.16) * 0.5, platCenterZ, mats.darkBrick, 12, true);
    addBox(10.69, 0.16, platLen, -19.325, WEST_RAIL_PLATFORM_Y - 0.08, platCenterZ, mats.limestone, 14, false);
    addBox(0.22, 0.03, platLen - 0.6, -24.49, WEST_RAIL_PLATFORM_Y + 0.015, platCenterZ, safetyStripMat, 8, false);

    // South cross-platform behind buffer stops (lz ∈ [27.6, 29.3], connecting all 3 platforms)
    const crossZMin = platZMax;
    const crossZMax = 29.3;
    const crossLen = crossZMax - crossZMin; // 1.7m
    const crossCenterZ = (crossZMin + crossZMax) * 0.5;
    addBox(23.35, WEST_RAIL_PLATFORM_Y - 0.16, crossLen, -25.675, (WEST_RAIL_PLATFORM_Y - 0.16) * 0.5, crossCenterZ, mats.darkBrick, 10, true);
    addBox(23.39, 0.16, crossLen, -25.675, WEST_RAIL_PLATFORM_Y - 0.08, crossCenterZ, mats.limestone, 12, false);

    // Grand concourse ramp descending smoothly eastwards (lx ∈ [-14.0, -8.0], y: 1.15 ↔ 0.20)
    const rampX0 = -14.0;
    const rampX1 = -8.0;
    const rampLen = Math.hypot(rampX1 - rampX0, WEST_RAIL_PLATFORM_Y - 0.20);
    const rampAngle = Math.atan2(WEST_RAIL_PLATFORM_Y - 0.20, rampX1 - rampX0);
    const rampGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(rampLen, 0.22, 42.0), rampLen, 0.22, 42.0, 12));
    const rampMesh = new THREE.Mesh(rampGeo, mats.limestone);
    rampMesh.position.set((rampX0 + rampX1) * 0.5, (WEST_RAIL_PLATFORM_Y + 0.20) * 0.5 - 0.11, 0.0);
    rampMesh.rotation.z = -rampAngle;
    rampMesh.receiveShadow = true;
    bakeGroup.add(rampMesh);
    // Victorian brick cheek walls with limestone coping flanking the concourse ramp
    const cheekH = WEST_RAIL_PLATFORM_Y - 0.20;
    addBox(6.0, cheekH, 0.48, -11.0, 0.20 + cheekH * 0.5, -21.25, mats.darkBrick, 8, true);
    addBox(6.1, 0.14, 0.56, -11.0, WEST_RAIL_PLATFORM_Y + 0.07, -21.25, mats.limestone, 8, false);
    addBox(6.0, cheekH, 0.48, -11.0, 0.20 + cheekH * 0.5, 21.25, mats.darkBrick, 8, true);
    addBox(6.1, 0.14, 0.56, -11.0, WEST_RAIL_PLATFORM_Y + 0.07, 21.25, mats.limestone, 8, false);
    colliders.push(localBoxToWorldAABB(cx, cz, 0, -11.0, -21.25, 3.0, 0.28, WEST_RAIL_PLATFORM_Y + 0.3, 0.1));
    colliders.push(localBoxToWorldAABB(cx, cz, 0, -11.0, 21.25, 3.0, 0.28, WEST_RAIL_PLATFORM_Y + 0.3, 0.1));

    // West Platform South Ramp down to sidewalk (lx ∈ [-41.00, -37.35], lz ∈ [27.6, 29.3])
    const wpRampLen = Math.hypot(crossLen, WEST_RAIL_PLATFORM_Y - 0.14);
    const wpRampAng = Math.atan2(WEST_RAIL_PLATFORM_Y - 0.14, crossLen);
    const wpRampGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(3.65, 0.20, wpRampLen), 3.65, 0.20, wpRampLen, 8));
    const wpRampMesh = new THREE.Mesh(wpRampGeo, mats.limestone);
    wpRampMesh.position.set(-39.175, (WEST_RAIL_PLATFORM_Y + 0.14) * 0.5 - 0.10, crossCenterZ);
    wpRampMesh.rotation.x = wpRampAng;
    wpRampMesh.receiveShadow = true;
    bakeGroup.add(wpRampMesh);

    // -------------------------------------------------------------------------
    // 2. Victorian Red-Brick Station House (lx ∈ [10.0, 24.0], facing Union Station)
    //    NO glass dome! Pitched dark slate roof, brick pilasters, limestone quoins & clock gable
    // -------------------------------------------------------------------------
    const wallH = 10.4;
    // Rusticated brownstone base plinth along east facade piers
    addSolidBox(1.35, wallH, 12.6, 23.35, wallH * 0.5, -19.8, mats.darkBrick, 12);
    addSolidBox(1.35, wallH, 12.6, 23.35, wallH * 0.5, 19.8, mats.darkBrick, 12);
    // Two Victorian brick piers separating the 3 tall open entry portals
    addSolidBox(1.4, wallH, 2.2, 23.35, wallH * 0.5, -5.0, mats.darkBrick, 10);
    addSolidBox(1.4, wallH, 2.2, 23.35, wallH * 0.5, 5.0, mats.darkBrick, 10);
    // Limestone plinth bands & keystones on brick facade
    for (const pz of [-19.8, 19.8]) {
      addBox(1.52, 1.35, 12.8, 23.35, 0.675, pz, mats.brownstoneDark, 10, false);
      addBox(1.52, 0.42, 12.8, 23.35, 6.8, pz, mats.limestone, 10, false);
    }
    for (const pz of [-13.5, -5.0, 5.0, 13.5]) {
      addBox(1.56, 1.35, 2.35, 23.35, 0.675, pz, mats.brownstoneDark, 8, false);
      addBox(1.58, 0.45, 2.4, 23.35, 6.8, pz, mats.limestone, 8, false);
    }
    // Brick entablature above portals (clear height = 6.8m) + limestone dentil cornice
    addBox(1.45, wallH - 6.8, 27.6, 23.35, 6.8 + (wallH - 6.8) * 0.5, 0.0, mats.darkBrick, 12, true);
    addBox(1.85, 0.52, 52.8, 23.35, wallH + 0.26, 0.0, mats.limestone, 12, false);

    // Victorian brick gable clock pediment centered above the main portals
    addBox(1.55, 3.6, 11.4, 23.35, wallH + 2.1, 0.0, mats.darkBrick, 10, true);
    addBox(1.75, 0.36, 12.0, 23.35, wallH + 4.0, 0.0, mats.limestone, 10, false);
    addBox(1.45, 1.8, 6.2, 23.35, wallH + 4.9, 0.0, mats.darkBrick, 8, true);
    addBox(1.65, 0.32, 6.8, 23.35, wallH + 5.9, 0.0, mats.limestone, 8, false);
    // Illuminated Victorian station clock on the brick pediment
    const clockRim = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(1.52, 1.52, 0.24, 20)), mats.agedBrass);
    clockRim.rotation.z = Math.PI / 2;
    clockRim.position.set(24.18, wallH + 2.35, 0.0);
    const clockFace = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(1.36, 1.36, 0.28, 20)), mats.unionClockFace);
    clockFace.rotation.z = Math.PI / 2;
    clockFace.position.set(24.22, wallH + 2.35, 0.0);
    bakeGroup.add(clockRim, clockFace);

    // North & south brick gable end walls
    addSolidBox(14.0, wallH, 1.2, 17.0, wallH * 0.5, -25.5, mats.darkBrick, 12);
    addSolidBox(14.0, wallH, 1.2, 17.0, wallH * 0.5, 25.5, mats.darkBrick, 12);
    // Brick parapet piers along the platform-facing west edge of the station house
    for (const colZ of [-24.0, -14.0, -5.0, 5.0, 14.0, 24.0]) {
      addSolidBox(1.0, wallH, 1.0, 10.4, wallH * 0.5, colZ, mats.darkBrick, 8);
      addBox(1.16, 1.2, 1.16, 10.4, 0.6, colZ, mats.brownstoneDark, 6, false);
    }

    // Pitched Victorian dark-slate roof over the brick station house (NO glass!)
    const roofPitch = 0.36;
    const roofSlopeW = 8.4;
    addBox(roofSlopeW, 0.38, 52.6, 13.6, wallH + 1.55, 0.0, slateRoofMat, 14, true, 0, 0, roofPitch);
    addBox(roofSlopeW, 0.38, 52.6, 20.4, wallH + 1.55, 0.0, slateRoofMat, 14, true, 0, 0, -roofPitch);
    addBox(0.55, 0.45, 52.8, 17.0, wallH + 3.05, 0.0, mats.agedBrass, 10, false);
    // Decorative Victorian brick chimneys rising above the slate ridge
    for (const chZ of [-18.0, 18.0]) {
      addBox(1.5, 4.2, 1.8, 17.0, wallH + 3.6, chZ, mats.darkBrick, 8, true);
      addBox(1.75, 0.3, 2.05, 17.0, wallH + 5.75, chZ, mats.limestone, 6, false);
    }

    // Station name plaque on brick facade facing Union Station
    const hhSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(14.0, 1.95)), headhouseSignMat);
    hhSign.position.set(24.16, 8.65, 0.0);
    hhSign.rotation.y = Math.PI / 2;
    bakeGroup.add(hhSign);

    // Victorian departure board inside brick station hall
    addBox(0.28, 3.1, 10.6, 10.9, 5.1, 0.0, mats.mahoganyWood, 6, false);
    const depSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(10.0, 2.6)), depBoardMat);
    depSign.position.set(11.12, 5.1, 0.0);
    depSign.rotation.y = Math.PI / 2;
    bakeGroup.add(depSign);

    // Victorian mahogany & brick ticket pavilion on the south side of the concourse
    addSolidBox(4.0, 2.9, 6.4, 15.8, 0.20 + 1.45, 14.2, mats.mahoganyWood, 6);
    addBox(4.28, 0.24, 6.68, 15.8, 0.20 + 3.02, 14.2, mats.agedBrass, 6, false);
    pushLightAnchor(lightAnchors, cx, cz, 0, 15.8, 4.0, 14.2, 0xffd796, 10, 16, 1.35, rng() * Math.PI * 2, false);

    // -------------------------------------------------------------------------
    // 3. Open-Air Victorian Platform Canopies (cast-iron columns, pitched timber/slate
    //    awnings over each platform — NO glass dome, open sky above tracks!)
    // -------------------------------------------------------------------------
    const buildVictorianCanopy = (centerX: number, canopyW: number, zMin: number, zMax: number) => {
      const cLen = zMax - zMin;
      const cMidZ = (zMin + zMax) * 0.5;
      const eaveY = WEST_RAIL_PLATFORM_Y + 5.30; // 6.45m (clears +33% enlarged 5.75m Silver Zephyr roof by +0.70m!)
      const halfW = canopyW * 0.5;
      const slopeAng = 0.24;
      const panelW = halfW / Math.cos(slopeAng) + 0.12;
      const ridgeRise = halfW * Math.tan(slopeAng);

      // Pitched dark-slate outer roof & warm timber underside soffit
      addBox(panelW, 0.16, cLen, centerX - halfW * 0.5, eaveY + ridgeRise * 0.5, cMidZ, slateRoofMat, 10, true, 0, 0, slopeAng);
      addBox(panelW, 0.16, cLen, centerX + halfW * 0.5, eaveY + ridgeRise * 0.5, cMidZ, slateRoofMat, 10, true, 0, 0, -slopeAng);
      addBox(panelW - 0.1, 0.08, cLen - 0.2, centerX - halfW * 0.5, eaveY + ridgeRise * 0.5 - 0.10, cMidZ, mats.weatheredWood, 10, false, 0, 0, slopeAng);
      addBox(panelW - 0.1, 0.08, cLen - 0.2, centerX + halfW * 0.5, eaveY + ridgeRise * 0.5 - 0.10, cMidZ, mats.weatheredWood, 10, false, 0, 0, -slopeAng);
      // Ridge crest & decorative Victorian iron valance skirts along both eaves
      addBox(0.24, 0.26, cLen + 0.1, centerX, eaveY + ridgeRise + 0.10, cMidZ, castIronMat, 8, false);
      addBox(0.10, 0.34, cLen, centerX - halfW, eaveY - 0.14, cMidZ, castIronMat, 8, false);
      addBox(0.10, 0.34, cLen, centerX + halfW, eaveY - 0.14, cMidZ, castIronMat, 8, false);

      // Fluted cast-iron columns with ornate bases, angled brackets & warm hanging lanterns
      const colStep = 9.0;
      for (let z = zMin + 3.0; z <= zMax - 2.5; z += colStep) {
        const col = new THREE.Mesh(ironColumnGeo, castIronMat);
        col.position.set(centerX, WEST_RAIL_PLATFORM_Y + 2.65, z);
        const base = new THREE.Mesh(ironColBaseGeo, castIronMat);
        base.position.set(centerX, WEST_RAIL_PLATFORM_Y + 0.275, z);
        bakeGroup.add(col, base);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, centerX, WEST_RAIL_PLATFORM_Y + 2.65, z, 0.36, 5.30, 0.36);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, centerX, z, 0.24, 0.24, eaveY, WEST_RAIL_PLATFORM_Y)
        );
        // Diagonal cast-iron Victorian scroll brackets
        for (const sgn of [-1, 1] as const) {
          addBox(0.95, 0.09, 0.09, centerX + sgn * 0.45, eaveY - 0.38, z, castIronMat, 4, false, 0, 0, sgn * 0.58);
        }
        // Hanging Victorian globe lantern midway between columns
        if (z + colStep * 0.5 < zMax - 1.5) {
          const lz = z + colStep * 0.5;
          addBox(0.06, 0.42, 0.06, centerX, eaveY + ridgeRise - 0.24, lz, castIronMat, 4, false);
          const globe = new THREE.Mesh(lanternGlobeGeo, lanternGlowMat);
          globe.position.set(centerX, eaveY + ridgeRise - 0.52, lz);
          bakeGroup.add(globe);
        }
      }
      pushRectCornerSpouts(
        rainSpouts,
        cx,
        cz,
        0,
        centerX,
        cMidZ,
        halfW + 0.06,
        cLen * 0.5,
        eaveY - 0.18,
        WEST_RAIL_PLATFORM_Y,
        'overhang'
      );
    };

    // Individual Victorian canopies over all 3 platforms (open sky above Track 1 & Track 2!)
    buildVictorianCanopy(-39.175, 3.25, -24.0, 24.0);
    buildVictorianCanopy(-31.0, 3.00, -24.0, 24.0);
    buildVictorianCanopy(-19.325, 6.2, -24.0, 24.0);

    // Victorian brick perimeter low wall & coping along west outer edge (lx = -40.90)
    addSolidBox(0.38, 1.15, 48.0, -40.88, WEST_RAIL_PLATFORM_Y + 0.575, 0.0, mats.darkBrick, 8);
    addBox(0.46, 0.14, 48.2, -40.88, WEST_RAIL_PLATFORM_Y + 1.22, 0.0, mats.limestone, 8, false);

    // -------------------------------------------------------------------------
    // 4. Platform Furniture, Victorian Track Signs & Warm Lighting
    // -------------------------------------------------------------------------
    const addBench = (lx: number, ly: number, lz: number, rotY = 0) => {
      const g = new THREE.Group();
      const seat = new THREE.Mesh(benchSeatGeo, mats.mahoganyWood);
      seat.position.y = 0.46;
      const back = new THREE.Mesh(benchBackGeo, mats.mahoganyWood);
      back.position.set(0, 0.74, -0.24);
      const legL = new THREE.Mesh(benchLegGeo, castIronMat);
      legL.position.set(-0.98, 0.22, 0);
      const legR = new THREE.Mesh(benchLegGeo, castIronMat);
      legR.position.set(0.98, 0.22, 0);
      g.add(seat, back, legL, legR);
      g.position.set(lx, ly, lz);
      g.rotation.y = rotY;
      bakeGroup.add(g);
    };

    for (const bzOff of [-16.0, -6.0, 6.0, 16.0]) {
      addBench(-18.2, WEST_RAIL_PLATFORM_Y, bzOff, Math.PI / 2);
      addBench(-31.0, WEST_RAIL_PLATFORM_Y, bzOff, Math.PI / 2);
    }
    addBench(2.0, 0.20, -14.0, Math.PI / 2);
    addBench(2.0, 0.20, -4.5, Math.PI / 2);
    addBench(2.0, 0.20, 4.5, Math.PI / 2);

    // Platform blade signs mounted neatly on the canopies (clear of trains)
    const addPlatformSign = (lx: number, lz: number, mat: THREE.Material) => {
      const faceF = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(2.7, 0.80)), mat);
      faceF.position.set(lx, WEST_RAIL_PLATFORM_Y + 4.45, lz + 0.08);
      const faceB = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(2.7, 0.80)), mat);
      faceB.position.set(lx, WEST_RAIL_PLATFORM_Y + 4.45, lz - 0.08);
      faceB.rotation.y = Math.PI;
      bakeGroup.add(faceF, faceB);
    };
    addPlatformSign(-31.0, -18.5, trackSign1Mat);
    addPlatformSign(-20.8, -18.5, trackSign2Mat);

    // Warm Victorian platform & concourse light anchors
    for (const lz of [-18.0, -6.0, 6.0, 18.0]) {
      pushLightAnchor(lightAnchors, cx, cz, 0, -19.3, 6.1, lz, 0xffd796, 14, 24, 1.25, rng() * Math.PI * 2, false);
      pushLightAnchor(lightAnchors, cx, cz, 0, -31.0, 5.9, lz, 0xffd796, 13, 22, 1.15, rng() * Math.PI * 2, false);
    }
    pushLightAnchor(lightAnchors, cx, cz, 0, 17.0, 8.6, -8.0, 0xffe0ad, 18, 28, 1.4, rng() * Math.PI * 2, false);
    pushLightAnchor(lightAnchors, cx, cz, 0, 17.0, 8.6, 8.0, 0xffe0ad, 18, 28, 1.4, rng() * Math.PI * 2, false);

    // Decorative corner streetlamps on the untouched outer sidewalks & concourse courtyard (clear of tracks & platforms!)
    for (const [lx, ly, lz] of [
      [26.5, 0.14, -26.5],
      [26.5, 0.14, 26.5],
      [-5.5, 0.20, -26.5],
    ] as const) {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, ly, lz);
      surfaceGroup.add(lamp);
      pushLightAnchor(lightAnchors, cx, cz, 0, lx, ly + 5.36, lz, 0xffd796, 14, 24, 1.0, rng() * Math.PI * 2, false);
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      surfaceGroup.add(mesh);
    }

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);

    skyObstacles.push({
      minX: cx + 9,
      maxX: cx + 26,
      minY: 0,
      maxY: 16.5,
      minZ: cz - 27,
      maxZ: cz + 27,
    });

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 44, -12, cz - 38),
      new THREE.Vector3(cx + 38, 20, cz + 38)
    );

    void BLOCK_SIZE;
    void GRID_STEP;

    return {
      key,
      bx,
      bz,
      kind: 'west_terminal',
      name: 'Union West · Victorian Station',
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      rainSpouts,
      rainShelters: [
        // Victorian brick station house & ticket hall
        {
          minX: cx + 9.0,
          maxX: cx + 25.5,
          minY: -0.5,
          maxY: 16.5,
          minZ: cz - 26.5,
          maxZ: cz + 26.5,
        },
        // 3 Victorian cast-iron & timber platform canopies
        {
          minX: cx - 39.175 - 1.68,
          maxX: cx - 39.175 + 1.68,
          minY: 0.5,
          maxY: 7.6,
          minZ: cz - 24.1,
          maxZ: cz + 24.1,
        },
        {
          minX: cx - 31.0 - 1.56,
          maxX: cx - 31.0 + 1.56,
          minY: 0.5,
          maxY: 7.6,
          minZ: cz - 24.1,
          maxZ: cz + 24.1,
        },
        {
          minX: cx - 19.325 - 3.16,
          maxX: cx - 19.325 + 3.16,
          minY: 0.5,
          maxY: 7.6,
          minZ: cz - 24.1,
          maxZ: cz + 24.1,
        },
      ],
      lightAnchors,
      shadowVolumeMesh,
      shadowVolumeBounds,
    };
  }

  return { buildWestTerminalBlock };
}
