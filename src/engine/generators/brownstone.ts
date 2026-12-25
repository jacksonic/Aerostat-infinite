import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  RainSpoutPoint,
  StaticOccluderRecord,
  SubwayStationZone,
  TrafficVehicleObstacle,
  WorldArtifact,
} from '../../types/world';
import { formatStreetAddress, hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  WATERFRONT_BZ,
  WindowBatch,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getLowriseRotSteps,
  isInsideOppositeUnionPlatform,
  isYellowMonorailBlock,
  localBoxToWorldAABB,
  localDirToWorld,
  localToWorldXZ,
  pushLightAnchor,
  pushRainSpout,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { isPointInWestRailClearance } from './westRailNetwork';
import { isNearMonorailColumnFoot } from './monorailPath';
import { isTruckEWRoadOpen, isTruckNSRoadOpen } from './truckYards';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';

export interface BrownstoneGenerator {
  buildBrownstoneBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry?: boolean
  ) => CityBlockRecord;
}

export function createBrownstoneGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): BrownstoneGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    streetPlaneGeo,
    sidewalkGeo,
    lampPoleOccluder,
    pedestalOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    flushWindowBatch,
    isPointInStreetcarClearance,
  } = ctx;
  const {
    buildStreetlamp,
    buildVintageCar,
    pushVintageCarCasters,
    buildArtifactProp,
    placeStreetCrowdAndLetters,
  } = streetProps;
  const {
    addGroundWithSubwayCutout,
    buildSubwayStation,
    pushSubwaySurfaceCasters,
    pushSouthSubwaySurfaceCasters,
  } = subway;

  const hydrantOccluder = createClosedPrismOccluderTemplate(0.2, 0.22, 0.96, 8);
  const yardTreeOccluder = createClosedPrismOccluderTemplate(0.55, 0.72, 3.2, 8);
  const hydrantBodyGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 8));
  const hydrantCapGeo = regGeo(new THREE.SphereGeometry(0.2, 8, 8));

  function buildBrownstoneBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry = false
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainSpouts: RainSpoutPoint[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };
    const staticCasters: StaticShadowCaster[] = [];

    const rotSteps = getLowriseRotSteps(seed, bx, bz);
    const localRotGroup = new THREE.Group();
    localRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    surfaceGroup.add(localRotGroup);

    let undergroundGroup: THREE.Group | undefined;
    let subwayStation: SubwayStationZone | undefined;
    const undergroundOccluders: StaticOccluderRecord[] = [];

    if (hasSubway) {
      addGroundWithSubwayCutout(
        localRotGroup,
        MAIN_STAIR_MIN_X,
        MAIN_STAIR_MAX_X,
        MAIN_STAIR_TOP_Z,
        MAIN_STAIR_BOT_Z
      );
      undergroundGroup = new THREE.Group();
      blockGroup.add(undergroundGroup);
      const undergroundRotGroup = new THREE.Group();
      undergroundRotGroup.rotation.y = rotSteps * (Math.PI / 2);
      undergroundGroup.add(undergroundRotGroup);

      subwayStation = buildSubwayStation(
        bx,
        bz,
        cx,
        cz,
        rotSteps,
        localRotGroup,
        undergroundRotGroup,
        rng,
        key,
        colliders,
        artifacts,
        lightAnchors,
        undergroundOccluders
      );
    } else if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    const { district } = formatStreetAddress(bx, bz);
    const isMonorail = isYellowMonorailBlock(bx, bz);

    const extGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const winDummy = new THREE.Object3D();

    const pushBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      refU = 8,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) m.rotation.set(rotX, rotY, rotZ);
      extGroup.add(m);
    };

    const pushCylinder = (
      rTop: number,
      rBot: number,
      bh: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = new THREE.CylinderGeometry(rTop, rBot, bh, segs);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) m.rotation.set(rotX, rotY, rotZ);
      extGroup.add(m);
    };

    const pushCone = (
      radius: number,
      bh: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const geo = new THREE.ConeGeometry(radius, bh, segs);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      extGroup.add(m);
    };

    const pushWin = (
      px: number,
      py: number,
      pz: number,
      rotY: number,
      scaleX = 1.0,
      scaleY = 1.0,
      forceDark = false
    ) => {
      winDummy.position.set(px, py, pz);
      winDummy.rotation.set(0, rotY, 0);
      winDummy.scale.set(scaleX, scaleY, 1);
      winDummy.updateMatrix();
      const mat4 = winDummy.matrix.clone();
      const r = rng();
      if (!forceDark && r < 0.18) windowBatch.lit.push(mat4);
      else if (!forceDark && r < 0.28) windowBatch.boarded.push(mat4);
      else windowBatch.dark.push(mat4);
    };

    const houseW = 7.14;
    const houseD = 13.2;
    const rowSpecs: ReadonlyArray<{ zCenter: number; outZ: -1 | 1 }> = [
      { zCenter: -12.4, outZ: -1 },
      { zCenter: 12.4, outZ: 1 },
    ];
    const houseXs = [-18.0, -10.8, -3.6, 3.6, 10.8, 18.0];
    const baseEmbedY = 0.06;
    let stoopLanternLights = 0;

    for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
      const row = rowSpecs[rowIdx];
      const outZ = row.outZ;
      const inZ = -outZ as -1 | 1;
      const frontWallZ = row.zCenter + outZ * (houseD * 0.5); // ±19.0
      const rearWallZ = row.zCenter + inZ * (houseD * 0.5); // ±5.8
      const streetWinRotY = outZ > 0 ? 0 : Math.PI;
      const rearWinRotY = inZ > 0 ? 0 : Math.PI;

      for (let houseIdx = 0; houseIdx < houseXs.length; houseIdx++) {
        const hx = houseXs[houseIdx];
        if (hasSubway && outZ < 0 && hx > 0) {
          continue;
        }

        // Strict <= 10.10m on monorail blocks so cornice/parapet/chimneys remain <= 10.55m (well below cars at 11.2m)
        const isTallBrownstone = !isMonorail && rng() < 0.35;
        const bodyTopY = isMonorail
          ? 9.52 + rng() * 0.52
          : isTallBrownstone
            ? 11.15 + rng() * 0.85
            : 9.65 + rng() * 0.65;

        const useDark = (houseIdx + rowIdx + (bx & 1)) % 2 === 1;
        const wallMat = useDark ? mats.brownstoneDark : mats.brownstone;
        const accentMat = useDark ? mats.brownstone : mats.brownstoneDark;

        const pushFrontBox = (
          bw: number,
          bh: number,
          px: number,
          py: number,
          frontOut: number,
          backEmbed: number,
          mat: THREE.Material,
          refU = 8,
          rotX = 0
        ) => {
          const bd = frontOut + backEmbed;
          const pz = frontWallZ + outZ * (frontOut - bd * 0.5);
          pushBox(bw, bh, bd, px, py, pz, mat, refU, rotX);
        };

        // Alternate paired entrance stoop vs bay sides (classic brownstone street rhythm)
        const doorSide = houseIdx % 2 === 0 ? 1 : -1;
        const stoopX = hx + doorSide * 1.78;
        const bayX = hx - doorSide * 1.44;
        const hasBay = rng() < 0.72;

        // 1. Main Townhouse Masonry Core (y = 0.06 .. bodyTopY - 0.18)
        const mainTopY = bodyTopY - 0.18;
        const mainH = mainTopY - baseEmbedY;
        pushBox(houseW, mainH, houseD, hx, baseEmbedY + mainH * 0.5, row.zCenter, wallMat, 14);

        // 2. Rusticated Raised Basement (y = 0.08 .. 1.88) & Carved Water-Table Belt Course (y = 1.85 .. 2.01)
        pushFrontBox(houseW - 0.18, 1.80, hx, 0.08 + 0.90, 0.11, 0.090, mats.brownstoneDark, 8);
        pushFrontBox(houseW - 0.10, 0.16, hx, 1.93, 0.13, 0.115, accentMat, 8);

        // 3. Projecting Carved Brownstone Bay Window (on bayX side, y = 1.82 .. bodyTopY - 0.54)
        const bayTopY = bodyTopY - 0.54;
        const bayBaseY = 1.82;
        const bayProj = 0.76;
        if (hasBay) {
          pushFrontBox(2.82, bayTopY - bayBaseY, bayX, (bayBaseY + bayTopY) * 0.5, bayProj, 0.130, wallMat, 10);
          pushFrontBox(3.04, 0.22, bayX, bayTopY + 0.05, bayProj + 0.12, 0.150, accentMat, 8);
        }

        // Garden-level basement window under bayX behind wrought-iron security bars
        const baseWinY = 1.02;
        pushWin(bayX, baseWinY, frontWallZ + outZ * 0.125, streetWinRotY, 0.85, 0.44);
        pushFrontBox(1.46, 0.10, bayX, 0.44, 0.155, -0.020, accentMat, 4);
        for (const barOff of [-0.46, 0.0, 0.46]) {
          pushBox(
            0.05,
            0.96,
            0.05,
            bayX + barOff,
            1.02,
            frontWallZ + outZ * 0.155,
            mats.rustedIron,
            2
          );
        }

        // 4. Exterior 6-Step Carved Brownstone Front Stoop & Forecourt (strictly skipped over south subway stairs)
        const overlapsSouthSubway =
          hasSouthSubwayEntry &&
          outZ < 0 &&
          stoopX + 1.38 >= 7.1 &&
          stoopX - 1.38 <= 19.1;
        const fenceOverlapsSouthSubway =
          hasSouthSubwayEntry &&
          outZ < 0 &&
          bayX + 1.48 >= 7.1 &&
          bayX - 1.48 <= 19.1;

        if (!overlapsSouthSubway) {
          const landingTopY = 1.82;
          // Upper stoop landing platform (halfW = 0.920 embedded inside pier inner 0.895, distinct from treads)
          pushFrontBox(
            1.84,
            landingTopY - 0.09,
            stoopX,
            0.09 + (landingTopY - 0.09) * 0.5,
            0.94,
            0.075,
            wallMat,
            6
          );
          // 6 carved ascending brownstone stair treads stepping inward (staggered widths inside cheek walls -> zero X coplanars)
          for (let step = 0; step < 6; step++) {
            const stepTopY = 0.36 + step * 0.24;
            const stepMinY = 0.07 + step * 0.12;
            const treadFrontOff = 2.46 - step * 0.25;
            const treadDepth = 0.34;
            const treadW = step % 2 === 0 ? 1.87 : 1.90;
            pushBox(
              treadW,
              stepTopY - stepMinY,
              treadDepth,
              stoopX,
              (stepMinY + stepTopY) * 0.5,
              frontWallZ + outZ * (treadFrontOff - treadDepth * 0.5),
              step % 2 === 0 ? mats.brownstoneDark : mats.brownstone,
              4
            );
          }

          // Flanking carved cheek walls, ramped stringers, and front newel posts (distinct X widths & Y/Z offsets)
          for (const cheekSide of [-1, 1]) {
            const cxOff = stoopX + cheekSide * 1.02;
            // Upper landing cheek pier (inner 0.895, outer 1.145)
            pushFrontBox(0.25, 1.94, cxOff, 0.05 + 0.97, 1.11, 0.030, mats.brownstoneDark, 6);
            // Mid sloped stair balustrade cheek wall (inner 0.910, outer 1.130)
            pushBox(
              0.22,
              1.18,
              1.38,
              cxOff,
              0.86,
              frontWallZ + outZ * 1.62,
              mats.brownstoneDark,
              6,
              outZ * 0.58
            );
            // Front carved newel pier with cap & brass finial (inner 0.865, outer 1.175)
            pushBox(
              0.31,
              1.02,
              0.36,
              cxOff,
              0.04 + 0.51,
              frontWallZ + outZ * 2.40,
              mats.brownstoneDark,
              4
            );
            pushBox(
              0.36,
              0.12,
              0.42,
              cxOff,
              1.11,
              frontWallZ + outZ * 2.40,
              accentMat,
              4
            );
            pushBox(
              0.14,
              0.14,
              0.14,
              cxOff,
              1.22,
              frontWallZ + outZ * 2.40,
              mats.agedBrass,
              2
            );
            // Wrought-iron stair handrail sloping down cheek wall (wider than 0.05 stanchions)
            pushBox(
              0.07,
              0.06,
              1.68,
              cxOff,
              1.82,
              frontWallZ + outZ * 1.66,
              mats.rustedIron,
              4,
              outZ * 0.64
            );
            // Iron newel stanchions connecting handrail to stone cheek wall
            pushBox(
              0.05,
              0.44,
              0.05,
              cxOff,
              2.16,
              frontWallZ + outZ * 0.96,
              mats.rustedIron,
              2
            );
            pushBox(
              0.05,
              0.38,
              0.05,
              cxOff,
              1.36,
              frontWallZ + outZ * 2.34,
              mats.rustedIron,
              2
            );
          }

          // Parlor Entrance Door Surround, Mahogany Double Doors, Warm Transom & Pediment Hood
          pushFrontBox(1.74, 2.84, stoopX, 1.80 + 1.42, 0.16, 0.045, accentMat, 6);
          for (const leaf of [-1, 1]) {
            pushFrontBox(0.60, 2.32, stoopX + leaf * 0.34, 1.83 + 1.16, 0.185, -0.075, mats.mahoganyWood, 4);
          }
          // Warm leaded parlor transom & carved stone pediment cap
          pushFrontBox(1.36, 0.34, stoopX, 4.38, 0.198, -0.095, mats.windowWarmLit, 4);
          pushFrontBox(2.12, 0.24, stoopX, 4.75, 0.30, 0.060, mats.brownstoneDark, 6);

          // Brass parlor coach lantern beside doorway
          const lanternX = stoopX - doorSide * 1.02;
          pushFrontBox(0.10, 0.10, lanternX, 3.45, 0.215, 0.015, mats.agedBrass, 2);
          pushBox(0.16, 0.26, 0.16, lanternX, 3.60, frontWallZ + outZ * 0.17, mats.windowWarmLit, 2);
          pushBox(0.20, 0.08, 0.20, lanternX, 3.76, frontWallZ + outZ * 0.17, mats.agedBrass, 2);

          if (stoopLanternLights < 2 && rng() < 0.38) {
            stoopLanternLights++;
            pushLightAnchor(
              lightAnchors,
              cx,
              cz,
              rotSteps,
              lanternX,
              3.55,
              frontWallZ + outZ * 0.72,
              0xffbc68,
              4.8,
              11.0,
              2.0,
              (houseIdx + rowIdx * 6) * 0.73,
              false
            );
          }

          colliders.push(
            localBoxToWorldAABB(
              cx,
              cz,
              rotSteps,
              stoopX,
              frontWallZ + outZ * 1.24,
              1.18,
              1.32,
              2.0
            )
          );
        } else {
          // Flush garden-level alternate entry when facing south subway stairwell
          pushFrontBox(1.52, 2.46, stoopX, 0.09 + 1.23, 0.16, 0.045, mats.mahoganyWood, 4);
          pushFrontBox(1.78, 0.20, stoopX, 2.60, 0.23, 0.060, accentMat, 4);
        }

        // Low wrought-iron front areaway fence protecting the garden-level forecourt next to the stoop
        if (!fenceOverlapsSouthSubway) {
          pushBox(
            2.88,
            0.18,
            0.24,
            bayX,
            0.075 + 0.09,
            frontWallZ + outZ * 2.34,
            mats.brownstoneDark,
            4
          );
          pushBox(
            2.82,
            0.06,
            0.07,
            bayX,
            1.14,
            frontWallZ + outZ * 2.34,
            mats.rustedIron,
            2
          );
          pushBox(
            2.82,
            0.05,
            0.07,
            bayX,
            0.34,
            frontWallZ + outZ * 2.34,
            mats.rustedIron,
            2
          );
          for (let p = -1.26; p <= 1.27; p += 0.28) {
            pushBox(
              0.045,
              0.88,
              0.045,
              bayX + p,
              0.68,
              frontWallZ + outZ * 2.34,
              mats.rustedIron,
              2
            );
          }
        }

        // 5. Parlor & Upper Floor Sash Windows with Carved Lintels & Sills
        const bayWinZ = hasBay ? frontWallZ + outZ * (bayProj + 0.05) : frontWallZ + outZ * 0.05;
        // Parlor floor window inside projecting bay
        pushWin(bayX, 3.35, bayWinZ, streetWinRotY, 0.96, 0.92);
        pushFrontBox(1.74, 0.11, bayX, 2.21, hasBay ? bayProj + 0.13 : 0.145, hasBay ? 0.09 - bayProj : 0.05, accentMat, 4);
        pushFrontBox(1.82, 0.18, bayX, 4.52, hasBay ? bayProj + 0.15 : 0.175, hasBay ? 0.11 - bayProj : 0.035, accentMat, 4);

        const upperFloors = isTallBrownstone ? [6.08, 8.20, 10.35] : [6.08, 8.15];
        for (let fi = 0; fi < upperFloors.length; fi++) {
          const wy = upperFloors[fi];
          if (wy + 1.35 > bodyTopY - 0.30) continue;
          const sy = fi === 0 ? 0.88 : 0.80;
          const halfH = 1.15 * sy;

          // Bay-column upper window (or flat front if !hasBay)
          const useBayZ = hasBay && wy + halfH + 0.14 < bayTopY;
          const bzWin = useBayZ ? bayWinZ : frontWallZ + outZ * 0.05;
          pushWin(bayX, wy, bzWin, streetWinRotY, 0.92, sy);
          pushFrontBox(1.66, 0.11, bayX, wy - halfH - 0.075, useBayZ ? bayProj + 0.13 : 0.145, useBayZ ? 0.09 - bayProj : 0.05, accentMat, 4);
          pushFrontBox(1.76, 0.16, bayX, wy + halfH + 0.10, useBayZ ? bayProj + 0.15 : 0.175, useBayZ ? 0.11 - bayProj : 0.035, accentMat, 4);

          // Stoop-column upper window on front facade
          pushWin(stoopX, wy, frontWallZ + outZ * 0.05, streetWinRotY, 0.88, sy);
          pushFrontBox(1.58, 0.11, stoopX, wy - halfH - 0.075, 0.145, 0.05, accentMat, 4);
          pushFrontBox(1.68, 0.16, stoopX, wy + halfH + 0.10, 0.175, 0.035, accentMat, 4);

          // Rear alley sash windows (facing central mews)
          pushWin(bayX, wy, rearWallZ + inZ * 0.05, rearWinRotY, 0.86, sy);
          pushWin(stoopX, wy, rearWallZ + inZ * 0.05, rearWinRotY, 0.84, sy);
        }

        // 6. Bracketed Brownstone Roof Cornice, Inset Tar-Paper Roof & Chimneys
        const corniceCenterY = bodyTopY - 0.12;
        pushBox(
          houseW + 0.04,
          0.34,
          houseD + 0.28,
          hx,
          corniceCenterY,
          row.zCenter,
          mats.brownstoneDark,
          10
        );
        // Proud street-side overhanging crown cornice & carved corbel brackets
        pushBox(
          houseW + 0.02,
          0.20,
          0.54,
          hx,
          bodyTopY + 0.12,
          frontWallZ + outZ * 0.20,
          mats.brownstoneDark,
          8
        );
        // Street-facing crown cornice runoff spouts on outer/alternating brownstone corners
        if (houseIdx === 0 || houseIdx === 4 || houseIdx % 2 === 0) {
          const cSide = houseIdx === 0 ? -1 : 1;
          pushRainSpout(
            rainSpouts,
            cx,
            cz,
            rotSteps,
            hx + cSide * (houseW * 0.49),
            bodyTopY + 0.04,
            frontWallZ + outZ * 0.45,
            0.14,
            cSide * 0.55,
            outZ,
            'overhang'
          );
        }
        // Entrance doorway hood overhang drip beside stoop
        pushRainSpout(
          rainSpouts,
          cx,
          cz,
          rotSteps,
          stoopX + doorSide * 1.04,
          4.64,
          frontWallZ + outZ * 0.32,
          0.14,
          doorSide * 0.6,
          outZ,
          'porch'
        );
        for (const brX of [-2.8, -1.0, 1.0, 2.8]) {
          pushBox(
            0.22,
            0.34,
            0.40,
            hx + brX,
            bodyTopY - 0.14,
            frontWallZ + outZ * 0.16,
            mats.brownstoneDark,
            4
          );
        }

        // Inset built-up tar-paper roof slab & discrete non-coplanar parapet curbs
        const roofTopY = bodyTopY + 0.14;
        pushBox(
          houseW - 0.44,
          0.16,
          houseD - 0.44,
          hx,
          roofTopY - 0.08,
          row.zCenter,
          mats.tarPaperRoof,
          8
        );
        const curbTopY = bodyTopY + 0.28;
        const curbH = 0.24;
        const curbW = 0.22;
        pushBox(
          houseW - 0.06,
          curbH,
          curbW,
          hx,
          curbTopY - curbH * 0.5,
          row.zCenter - houseD * 0.5 + curbW * 0.5 + 0.03,
          wallMat,
          6
        );
        pushBox(
          houseW - 0.06,
          curbH,
          curbW,
          hx,
          curbTopY - curbH * 0.5,
          row.zCenter + houseD * 0.5 - curbW * 0.5 - 0.03,
          wallMat,
          6
        );
        pushBox(
          curbW,
          curbH,
          houseD - curbW * 2 - 0.14,
          hx - houseW * 0.5 + curbW * 0.5 + 0.03,
          curbTopY - curbH * 0.5,
          row.zCenter,
          wallMat,
          6
        );
        pushBox(
          curbW,
          curbH,
          houseD - curbW * 2 - 0.14,
          hx + houseW * 0.5 - curbW * 0.5 - 0.03,
          curbTopY - curbH * 0.5,
          row.zCenter,
          wallMat,
          6
        );

        // Rooftop chimney stack (strictly <= 10.52m on monorail blocks)
        let chimTopY = roofTopY;
        const chimX = hx + (houseIdx % 2 === 0 ? -2.2 : 2.2);
        const chimZ = row.zCenter + inZ * 3.1;
        const maxAllowChimH = isMonorail ? Math.max(0.26, 10.50 - roofTopY) : 0.92;
        const chimH = Math.min(0.88, maxAllowChimH);
        chimTopY = roofTopY + chimH;
        pushBox(0.88, chimH + 0.08, 0.88, chimX, roofTopY + chimH * 0.5 - 0.04, chimZ, mats.darkBrick, 6);
        pushBox(1.02, 0.08, 1.02, chimX, chimTopY + 0.02, chimZ, mats.sootConcrete, 6);

        // 7. Rear Alley / Mews Service Entrance & Fire Escapes (kept clear of |x| < 6.8 for central u=0 monorail bent)
        pushBox(
          1.12,
          2.28,
          0.14,
          stoopX,
          0.09 + 1.14,
          rearWallZ + inZ * 0.03,
          mats.storefrontWoodDark,
          4
        );
        if (Math.abs(hx) >= 7.2) {
          // Compact rear wrought-iron fire escape balconies & diagonal ladder
          if (rng() < 0.72) {
            const feCenterZ = rearWallZ + inZ * 0.30;
            for (const balY of [4.85, 7.15]) {
              if (balY > bodyTopY - 1.2) continue;
              pushBox(2.4, 0.08, 0.66, bayX, balY, feCenterZ, mats.rustedIron, 4);
              pushBox(2.44, 0.06, 0.07, bayX, balY + 0.74, rearWallZ + inZ * 0.56, mats.rustedIron, 2);
              for (const pOff of [-1.14, -0.38, 0.38, 1.14]) {
                pushBox(0.045, 0.70, 0.04, bayX + pOff, balY + 0.38, rearWallZ + inZ * 0.56, mats.rustedIron, 2);
              }
            }
            pushBox(0.42, 2.45, 0.06, bayX + 0.45, 6.02, rearWallZ + inZ * 0.36, mats.rustedIron, 2, inZ * 0.24);
          }
        }

        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, hx, row.zCenter, houseW * 0.5 + 0.16, houseD * 0.5 + 0.16, bodyTopY + 0.3)
        );
        skyObstacles.push(
          localBoxToWorldAABB(cx, cz, rotSteps, hx, row.zCenter, houseW * 0.5 + 0.4, houseD * 0.5 + 0.4, chimTopY + 0.6)
        );
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          rotSteps,
          hx,
          0.14 + (bodyTopY - 0.14) * 0.5,
          row.zCenter,
          houseW,
          bodyTopY - 0.14,
          houseD
        );
        if (hasBay) {
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            rotSteps,
            bayX,
            (bayBaseY + bayTopY) * 0.5,
            frontWallZ + outZ * (bayProj * 0.5),
            2.82,
            bayTopY - bayBaseY,
            bayProj
          );
        }
        if (!overlapsSouthSubway) {
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            rotSteps,
            stoopX,
            0.96,
            frontWallZ + outZ * 1.15,
            2.12,
            1.65,
            2.25
          );
        }
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          rotSteps,
          chimX,
          (roofTopY + chimTopY) * 0.5,
          chimZ,
          0.92,
          chimTopY - roofTopY,
          0.92
        );
      }
    }

    // End-wall upper windows on outer row ends & subway recess end
    for (const row of rowSpecs) {
      const eastEnd = hasSubway && row.outZ < 0 ? -0.03 : 21.57;
      for (const endX of [-21.57, eastEnd]) {
        const endNormSign = endX < 0 ? -1 : 1;
        const rotY = endNormSign > 0 ? Math.PI / 2 : -Math.PI / 2;
        for (const wzOffset of [-2.8, 2.8]) {
          for (const wy of [5.95, 8.15]) {
            pushWin(endX + endNormSign * 0.05, wy, row.zCenter + wzOffset, rotY, 0.88, 0.82, true);
          }
        }
      }
    }

    // 8. Private Fenced Backyards (Wood & Brick Fences, Mews Walkway & Walkable Gates)
    const YARD_TOP_Y = 0.168;
    const MEWS_HALF_W = 1.35;
    const isNearMonoLeg = (px: number, pz: number, padX = 1.75, padZ = 1.75): boolean => {
      if (!isMonorail) return false;
      return (
        (Math.abs(px + 4.42) < padX && Math.abs(pz + 4.42) < padZ) ||
        (Math.abs(px - 4.42) < padX && Math.abs(pz - 4.42) < padZ)
      );
    };

    type FenceNodeKind = 'wood' | 'brick' | 'wall';
    const pushWoodPost = (px: number, pz: number) => {
      pushBox(0.14, 1.94, 0.14, px, 0.12 + 0.97, pz, mats.storefrontWoodDark, 4);
      pushBox(0.18, 0.05, 0.18, px, 2.05 + 0.025, pz, mats.mahoganyWood, 4);
    };
    const pushBrickPier = (px: number, pz: number, stoneMat: THREE.Material) => {
      pushBox(0.38, 1.9, 0.38, px, 0.15 + 0.95, pz, mats.darkBrick, 6);
      pushBox(0.46, 0.1, 0.46, px, 2.04 + 0.05, pz, stoneMat, 6);
    };

    const buildWoodFenceSpan = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      startNode: FenceNodeKind,
      endNode: FenceNodeKind,
      normSign: -1 | 1,
      addCollider = true
    ) => {
      const alongX = Math.abs(z1 - z0) < 1e-4;
      const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
      if (len < 0.25) return;
      const dir = alongX ? (x1 >= x0 ? 1 : -1) : z1 >= z0 ? 1 : -1;
      const nSub = len > 2.35 ? Math.max(2, Math.round(len / 2.15)) : 1;
      const subPts: Array<{ x: number; z: number; kind: FenceNodeKind }> = [];
      for (let i = 0; i <= nSub; i++) {
        const t = i / nSub;
        const kind: FenceNodeKind = i === 0 ? startNode : i === nSub ? endNode : 'wood';
        subPts.push({
          x: THREE.MathUtils.lerp(x0, x1, t),
          z: THREE.MathUtils.lerp(z0, z1, t),
          kind,
        });
        if (i > 0 && i < nSub) {
          pushWoodPost(subPts[i].x, subPts[i].z);
        }
      }

      for (let i = 0; i < nSub; i++) {
        const a = subPts[i];
        const b = subPts[i + 1];
        const bayLen = alongX ? Math.abs(b.x - a.x) : Math.abs(b.z - a.z);
        const railInA = a.kind === 'brick' ? 0.155 : a.kind === 'wall' ? 0.04 : 0.05;
        const railInB = b.kind === 'brick' ? 0.155 : b.kind === 'wall' ? 0.04 : 0.05;
        const railLen = bayLen - railInA - railInB;
        if (railLen > 0.08) {
          const midS =
            (alongX ? (a.x + b.x) * 0.5 : (a.z + b.z) * 0.5) +
            dir * ((railInA - railInB) * 0.5);
          const railNormOff = normSign * 0.012;
          const rx = alongX ? midS : a.x + railNormOff;
          const rz = alongX ? a.z + railNormOff : midS;
          const trimX = alongX ? midS : a.x;
          const trimZ = alongX ? a.z : midS;
          for (const railY of [YARD_TOP_Y + 0.44, YARD_TOP_Y + 1.44]) {
            pushBox(
              alongX ? railLen : 0.044,
              0.09,
              alongX ? 0.044 : railLen,
              rx,
              railY,
              rz,
              mats.storefrontWoodDark,
              4
            );
          }
          pushBox(
            alongX ? railLen : 0.095,
            0.045,
            alongX ? 0.095 : railLen,
            trimX,
            YARD_TOP_Y + 1.835,
            trimZ,
            mats.mahoganyWood,
            4
          );
        }

        const pickInA = a.kind === 'brick' ? 0.215 : a.kind === 'wall' ? 0.045 : 0.092;
        const pickInB = b.kind === 'brick' ? 0.215 : b.kind === 'wall' ? 0.045 : 0.092;
        const clearLen = bayLen - pickInA - pickInB;
        if (clearLen >= 0.18) {
          const pw = Math.min(0.2, clearLen * 0.92);
          const nPickets = Math.max(1, Math.floor((clearLen + 0.025) / 0.23));
          const p0S = (alongX ? a.x : a.z) + dir * (pickInA + pw * 0.5);
          const p1S = (alongX ? b.x : b.z) - dir * (pickInB + pw * 0.5);
          const picNormOff = -normSign * 0.036;
          for (let k = 0; k < nPickets; k++) {
            const pS = nPickets === 1 ? (p0S + p1S) * 0.5 : THREE.MathUtils.lerp(p0S, p1S, k / (nPickets - 1));
            const pH = 1.66 + (k % 4) * 0.028;
            const px = alongX ? pS : a.x + picNormOff;
            const pz = alongX ? a.z + picNormOff : pS;
            pushBox(
              alongX ? pw : 0.032,
              pH,
              alongX ? 0.032 : pw,
              px,
              YARD_TOP_Y + 0.02 + pH * 0.5,
              pz,
              mats.weatheredWood,
              4
            );
          }
        }
      }

      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const casterW = alongX ? len : 0.16;
      const casterD = alongX ? 0.16 : len;
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        rotSteps,
        midX,
        YARD_TOP_Y + 0.94,
        midZ,
        casterW,
        1.88,
        casterD
      );
      if (addCollider) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            midX,
            midZ,
            alongX ? len * 0.5 + 0.08 : 0.18,
            alongX ? 0.18 : len * 0.5 + 0.08,
            YARD_TOP_Y + 2.05
          )
        );
      }
    };

    const buildBrickFenceSpan = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      startNode: FenceNodeKind,
      endNode: FenceNodeKind,
      stoneMat: THREE.Material,
      addCollider = true
    ) => {
      const alongX = Math.abs(z1 - z0) < 1e-4;
      const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
      if (len < 0.35) return;
      const dir = alongX ? (x1 >= x0 ? 1 : -1) : z1 >= z0 ? 1 : -1;
      const nSub = len > 3.6 ? 2 : 1;
      const subPts: Array<{ x: number; z: number; kind: FenceNodeKind }> = [];
      for (let i = 0; i <= nSub; i++) {
        const t = i / nSub;
        const kind: FenceNodeKind = i === 0 ? startNode : i === nSub ? endNode : 'brick';
        subPts.push({
          x: THREE.MathUtils.lerp(x0, x1, t),
          z: THREE.MathUtils.lerp(z0, z1, t),
          kind,
        });
        if (i > 0 && i < nSub) {
          pushBrickPier(subPts[i].x, subPts[i].z, stoneMat);
        }
      }

      for (let i = 0; i < nSub; i++) {
        const a = subPts[i];
        const b = subPts[i + 1];
        const bayLen = alongX ? Math.abs(b.x - a.x) : Math.abs(b.z - a.z);
        const inA = a.kind === 'brick' ? 0.155 : a.kind === 'wall' ? 0.04 : 0.055;
        const inB = b.kind === 'brick' ? 0.155 : b.kind === 'wall' ? 0.04 : 0.055;
        const wallLen = bayLen - inA - inB;
        if (wallLen > 0.12) {
          const midS = (alongX ? (a.x + b.x) * 0.5 : (a.z + b.z) * 0.5) + dir * ((inA - inB) * 0.5);
          const wx = alongX ? midS : a.x;
          const wz = alongX ? a.z : midS;
          pushBox(
            alongX ? wallLen : 0.22,
            1.69,
            alongX ? 0.22 : wallLen,
            wx,
            0.13 + 0.845,
            wz,
            mats.darkBrick,
            8
          );
        }

        const copInA = a.kind === 'brick' ? 0.175 : a.kind === 'wall' ? 0.055 : 0.068;
        const copInB = b.kind === 'brick' ? 0.175 : b.kind === 'wall' ? 0.055 : 0.068;
        const copLen = bayLen - copInA - copInB;
        if (copLen > 0.12) {
          const midS = (alongX ? (a.x + b.x) * 0.5 : (a.z + b.z) * 0.5) + dir * ((copInA - copInB) * 0.5);
          const wx = alongX ? midS : a.x;
          const wz = alongX ? a.z : midS;
          pushBox(
            alongX ? copLen : 0.28,
            0.1,
            alongX ? 0.28 : copLen,
            wx,
            1.8 + 0.05,
            wz,
            stoneMat,
            6
          );
        }
      }

      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const casterW = alongX ? len : 0.28;
      const casterD = alongX ? 0.28 : len;
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        rotSteps,
        midX,
        0.14 + 0.9,
        midZ,
        casterW,
        1.8,
        casterD
      );
      if (addCollider) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            midX,
            midZ,
            alongX ? len * 0.5 + 0.1 : 0.22,
            alongX ? 0.22 : len * 0.5 + 0.1,
            2.15
          )
        );
      }
    };

    for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
      const row = rowSpecs[rowIdx];
      const outZ = row.outZ;
      const inZ = -outZ as -1 | 1;
      const rearWallZ = row.zCenter + inZ * (houseD * 0.5);
      const mewsZ = -inZ * MEWS_HALF_W;
      const activeHouses = hasSubway && outZ < 0 ? [0, 1, 2] : [0, 1, 2, 3, 4, 5];
      const activeSet = new Set(activeHouses);

      const rowFenceMode = hashCoords(seed, bx, bz, 811 + rowIdx * 31) % 3;
      const lotFenceKind = (hIdx: number): 'wood' | 'brick' =>
        rowFenceMode === 0
          ? 'wood'
          : rowFenceMode === 1
            ? 'brick'
            : (hIdx + rowIdx) % 2 === 0
              ? 'wood'
              : 'brick';
      const stoneTrimMat = (bx + rowIdx) % 2 === 0 ? mats.limestone : mats.brownstoneDark;

      const boundaryKinds: FenceNodeKind[] = new Array(7).fill('wood');
      for (let bIdx = 0; bIdx <= 6; bIdx++) {
        const leftActive = bIdx > 0 && activeSet.has(bIdx - 1);
        const rightActive = bIdx < 6 && activeSet.has(bIdx);
        if (!leftActive && !rightActive) continue;
        const bxPos = -21.6 + bIdx * 7.2;
        const leftK = leftActive ? lotFenceKind(bIdx - 1) : null;
        const rightK = rightActive ? lotFenceKind(bIdx) : null;
        const bKind: 'wood' | 'brick' = leftK === 'brick' || rightK === 'brick' ? 'brick' : 'wood';
        boundaryKinds[bIdx] = bKind;
        if (bKind === 'brick') {
          pushBrickPier(bxPos, mewsZ, stoneTrimMat);
        } else {
          pushWoodPost(bxPos, mewsZ);
        }
        if (bKind === 'brick') {
          buildBrickFenceSpan(bxPos, rearWallZ, bxPos, mewsZ, 'wall', bKind, stoneTrimMat, true);
        } else {
          buildWoodFenceSpan(bxPos, rearWallZ, bxPos, mewsZ, 'wall', bKind, bIdx % 2 === 0 ? 1 : -1, true);
        }
      }

      for (const hIdx of activeHouses) {
        const hx = houseXs[hIdx];
        const doorSide = hIdx % 2 === 0 ? 1 : -1;
        const stoopX = hx + doorSide * 1.78;
        const lotKind = lotFenceKind(hIdx);
        const leftX = hx - 3.6;
        const rightX = hx + 3.6;
        const leftCorner = boundaryKinds[hIdx];
        const rightCorner = boundaryKinds[hIdx + 1];

        // Grass / soil backyard ground pad (0.028m above sidewalk)
        const yardMat = (hashCoords(seed, bx, bz, 841 + rowIdx * 17 + hIdx) % 4) === 0 ? mats.yardDirt : mats.gardenGrass;
        pushBox(6.72, 0.044, 4.14, hx, YARD_TOP_Y - 0.022, (rearWallZ + mewsZ) * 0.5, yardMat, 6);

        // Rear stone patio & door threshold step
        const patioZ = rearWallZ + inZ * 0.9;
        if (!isNearMonoLeg(stoopX, patioZ, 2.25, 1.95)) {
          pushBox(2.52, 0.044, 1.44, stoopX, YARD_TOP_Y + 0.004, patioZ, stoneTrimMat, 4);
        }
        const backStepZ = rearWallZ + inZ * 0.28;
        if (!isNearMonoLeg(stoopX, backStepZ, 1.9, 1.8)) {
          pushBox(1.38, 0.14, 0.44, stoopX, 0.17 + 0.07, backStepZ, mats.brownstone, 4);
        }

        // Mews back fence with centered rear gate aligned to stoopX
        const gateHalfW = 0.88;
        const gL = stoopX - gateHalfW;
        const gR = stoopX + gateHalfW;
        if (lotKind === 'brick') {
          pushBrickPier(gL, mewsZ, stoneTrimMat);
          pushBrickPier(gR, mewsZ, stoneTrimMat);
          buildBrickFenceSpan(leftX, mewsZ, gL, mewsZ, leftCorner, 'brick', stoneTrimMat, true);
          buildBrickFenceSpan(gR, mewsZ, rightX, mewsZ, 'brick', rightCorner, stoneTrimMat, true);
        } else {
          pushWoodPost(gL, mewsZ);
          pushWoodPost(gR, mewsZ);
          buildWoodFenceSpan(leftX, mewsZ, gL, mewsZ, leftCorner, 'wood', inZ, true);
          buildWoodFenceSpan(gR, mewsZ, rightX, mewsZ, 'wood', rightCorner, inZ, true);
        }

        const gateRoll = hashCoords(seed, bx, bz, 887 + rowIdx * 23 + hIdx * 7) % 100;
        const isGateOpen = (hIdx === 0 && rowIdx === 0) || (hIdx === 1 && rowIdx === 1) || gateRoll < 60;
        const clearGateW = lotKind === 'brick' ? 1.32 : 1.56;
        const leafW = Math.min(1.24, clearGateW - 0.08);
        const yardInDir = -inZ;
        if (isGateOpen) {
          const gateYaw = -yardInDir * 1.02;
          const ux = Math.cos(gateYaw);
          const uz = -Math.sin(gateYaw);
          const hingeX = gL + (lotKind === 'brick' ? 0.23 : 0.1);
          const lx = hingeX + ux * (leafW * 0.5);
          const lz = mewsZ + uz * (leafW * 0.5);
          if (!isNearMonoLeg(lx, lz, 1.5, 1.5)) {
            if (lotKind === 'brick') {
              pushBox(leafW, 0.06, 0.056, lx, YARD_TOP_Y + 0.28, lz, mats.rustedIron, 2, 0, gateYaw);
              pushBox(leafW, 0.06, 0.056, lx, YARD_TOP_Y + 1.32, lz, mats.rustedIron, 2, 0, gateYaw);
              for (let bp = -2; bp <= 2; bp++) {
                const dist = leafW * (0.5 + bp * 0.18);
                const bpx = hingeX + ux * dist;
                const bpz = mewsZ + uz * dist;
                pushBox(0.028, 1.24, 0.028, bpx, YARD_TOP_Y + 0.8, bpz, mats.rustedIron, 2, 0, gateYaw);
              }
            } else {
              pushBox(leafW, 1.44, 0.04, lx, YARD_TOP_Y + 0.78, lz, mats.weatheredWood, 4, 0, gateYaw);
              pushBox(leafW - 0.04, 0.08, 0.065, lx, YARD_TOP_Y + 0.36, lz, mats.mahoganyWood, 2, 0, gateYaw);
            }
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, lx, YARD_TOP_Y + 0.75, lz, leafW, 1.44, 0.12, 0, gateYaw, 0);
          }
        } else {
          if (lotKind === 'brick') {
            pushBox(leafW, 0.06, 0.056, stoopX, YARD_TOP_Y + 0.28, mewsZ, mats.rustedIron, 2);
            pushBox(leafW, 0.06, 0.056, stoopX, YARD_TOP_Y + 1.32, mewsZ, mats.rustedIron, 2);
            for (let bp = -3; bp <= 3; bp++) {
              pushBox(0.028, 1.28, 0.028, stoopX + bp * 0.18, YARD_TOP_Y + 0.8, mewsZ, mats.rustedIron, 2);
            }
          } else {
            pushBox(leafW, 1.46, 0.04, stoopX, YARD_TOP_Y + 0.79, mewsZ, mats.weatheredWood, 4);
            pushBox(leafW - 0.06, 0.08, 0.068, stoopX, YARD_TOP_Y + 0.36, mewsZ, mats.mahoganyWood, 2);
            pushBox(leafW - 0.06, 0.08, 0.068, stoopX, YARD_TOP_Y + 1.22, mewsZ, mats.mahoganyWood, 2);
          }
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, stoopX, mewsZ, leafW * 0.5 + 0.06, 0.16, YARD_TOP_Y + 1.75)
          );
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, stoopX, YARD_TOP_Y + 0.75, mewsZ, leafW, 1.44, 0.12);
        }

        // Backyard interior feature opposite patio (strictly clear of u=0 monorail bent legs)
        const propX = hx - doorSide * 1.55;
        const propZ = rearWallZ + inZ * 2.45;
        if (!isNearMonoLeg(propX, propZ, 1.95, 1.95)) {
          const propStyle = hashCoords(seed, bx, bz, 911 + rowIdx * 29 + hIdx * 13) % 4;
          if (propStyle === 0) {
            // Backyard cypress tree
            pushCylinder(0.14, 0.19, 1.45, 8, propX, YARD_TOP_Y + 0.715, propZ, mats.mahoganyWood);
            pushCone(0.84, 1.95, 8, propX, YARD_TOP_Y + 2.08, propZ, mats.cypressFoliage);
            pushCone(0.58, 1.45, 8, propX, YARD_TOP_Y + 3.05, propZ, mats.cypressFoliage);
            pushStaticPrismCaster(staticCasters, yardTreeOccluder, cx, cz, rotSteps, propX, YARD_TOP_Y + 1.6, propZ);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, propX, propZ, 0.34, 0.34, YARD_TOP_Y + 2.4));
          } else if (propStyle === 1) {
            // Garden bench + brick shrub planter
            pushBox(0.14, 0.42, 0.42, propX - 0.56, YARD_TOP_Y + 0.2, propZ, stoneTrimMat, 2);
            pushBox(0.14, 0.42, 0.42, propX + 0.56, YARD_TOP_Y + 0.2, propZ, stoneTrimMat, 2);
            pushBox(1.42, 0.07, 0.48, propX, YARD_TOP_Y + 0.44, propZ, mats.mahoganyWood, 4);
            pushBox(1.36, 0.34, 0.06, propX, YARD_TOP_Y + 0.68, propZ - inZ * 0.2, mats.mahoganyWood, 4, inZ * 0.14);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, propX, YARD_TOP_Y + 0.44, propZ, 1.42, 0.88, 0.54);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, propX, propZ, 0.76, 0.32, YARD_TOP_Y + 1.1));
          } else if (propStyle === 2) {
            // Raised brick planter bed & shrubs
            pushBox(2.04, 0.44, 1.12, propX, YARD_TOP_Y + 0.21, propZ, mats.darkBrick, 6);
            pushBox(1.76, 0.1, 0.86, propX, YARD_TOP_Y + 0.42, propZ, mats.yardDirt, 4);
            pushCone(0.42, 0.78, 7, propX - 0.48, YARD_TOP_Y + 0.82, propZ, mats.cypressFoliage);
            pushCone(0.36, 0.68, 7, propX + 0.46, YARD_TOP_Y + 0.77, propZ + 0.06, mats.cypressFoliage);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, propX, YARD_TOP_Y + 0.24, propZ, 2.04, 0.48, 1.12);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, propX, propZ, 1.06, 0.6, YARD_TOP_Y + 1.1));
          } else {
            // Sloped timber coal bin & clothesline T-post
            pushBox(1.22, 0.78, 0.68, propX - 0.35, YARD_TOP_Y + 0.38, propZ, mats.weatheredWood, 4);
            pushBox(1.32, 0.06, 0.76, propX - 0.35, YARD_TOP_Y + 0.82, propZ, mats.mahoganyWood, 4, -inZ * 0.1);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, propX - 0.35, YARD_TOP_Y + 0.42, propZ, 1.26, 0.86, 0.72);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, propX - 0.35, propZ, 0.68, 0.42, YARD_TOP_Y + 1.1));
            pushBox(0.11, 2.28, 0.11, propX + 0.78, YARD_TOP_Y + 1.13, propZ, mats.storefrontWoodDark, 4);
            pushBox(0.92, 0.09, 0.14, propX + 0.78, YARD_TOP_Y + 2.29, propZ, mats.mahoganyWood, 4);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, propX + 0.78, YARD_TOP_Y + 1.14, propZ, 0.14, 2.28, 0.14);
          }
        }
      }
    }

    const bakedParts = bakeGroupToParts(extGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.castShadow = !isSoftwareGl;
      m.receiveShadow = true;
      localRotGroup.add(m);
    }

    flushWindowBatch(localRotGroup, windowBatch);

    const pickClearLocal = (x0: number, z0: number, xAlt: number, zAlt: number): [number, number] | null => {
      const [wx0, wz0] = localToWorldXZ(x0, z0, cx, cz, rotSteps);
      if (
        !isPointInStreetcarClearance(wx0, wz0, 0.65) &&
        !isPointInWestRailClearance(wx0, wz0, 0.85) &&
        !isInsideOppositeUnionPlatform(wx0, wz0, 0.35)
      ) {
        return [x0, z0];
      }
      const [wx1, wz1] = localToWorldXZ(xAlt, zAlt, cx, cz, rotSteps);
      if (
        !isPointInStreetcarClearance(wx1, wz1, 0.65) &&
        !isPointInWestRailClearance(wx1, wz1, 0.85) &&
        !isInsideOppositeUnionPlatform(wx1, wz1, 0.35)
      ) {
        return [xAlt, zAlt];
      }
      return null;
    };

    const lampSpots: Array<[number, number, number, number]> = [
      [-26.8, -26.8, -24.2, -24.2],
      [26.8, 26.8, 24.2, 24.2],
    ];
    for (let li = 0; li < lampSpots.length; li++) {
      const [x0, z0, xAlt, zAlt] = lampSpots[li];
      const lampPos = pickClearLocal(x0, z0, xAlt, zAlt);
      const hasLampLight = rng() > 0.25;
      if (lampPos) {
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lampPos[0], 0.14, lampPos[1]);
        localRotGroup.add(lamp);
        pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lampPos[0], 2.94, lampPos[1]);
        if (hasLampLight) {
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            rotSteps,
            lampPos[0],
            5.64,
            lampPos[1],
            0xffb866,
            16 + rng() * 10,
            24,
            1.8,
            rng() * Math.PI * 2,
            false
          );
        }
      } else if (hasLampLight) {
        rng();
        rng();
      }
    }

    const hydrantPos = pickClearLocal(26.8, 19.6, 24.4, 19.6);
    if (hydrantPos) {
      const hydrant = new THREE.Group();
      hydrant.position.set(hydrantPos[0], 0.14, hydrantPos[1]);
      const hb = new THREE.Mesh(hydrantBodyGeo, mats.velvetCrimson);
      hb.position.y = 0.425;
      const hc = new THREE.Mesh(hydrantCapGeo, mats.agedBrass);
      hc.position.y = 0.85;
      hydrant.add(hb, hc);
      localRotGroup.add(hydrant);
      pushStaticPrismCaster(staticCasters, hydrantOccluder, cx, cz, rotSteps, hydrantPos[0], 0.14 + 0.48, hydrantPos[1]);
    }

    // Optional alley artifact far from u=0 monorail bent (±4.42, ±4.42)
    if (rng() > 0.48) {
      const artifactPosX = -15.5;
      const artIndex = hashCoords(seed, bx, bz, 67) % HISTORICAL_ARTIFACTS.length;
      const template = HISTORICAL_ARTIFACTS[artIndex];
      const [wax, waz] = localToWorldXZ(artifactPosX, 0, cx, cz, rotSteps);
      const builtArt = buildArtifactProp(
        template,
        `${key}_art0`,
        key,
        `${district} Brownstones`,
        new THREE.Vector3(wax, 0.14, waz),
        true,
        false,
        lightAnchors
      );
      builtArt.group.position.set(artifactPosX, 0.14, 0);
      localRotGroup.add(builtArt.group);
      artifacts.push(builtArt.artifact);
      pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, rotSteps, artifactPosX, 0.14 + 0.43, 0);
    }

    // 3 evening strollers on outer sidewalks (clear of front stoops at |z| <= 21.6 and south subway cutout)
    const rawCrowd = [
      { x: -12.0, z: 22.7, y: 0.14, rotY: 0.4 + rng() * 0.8, withLetter: true },
      { x: 11.5, z: 22.6, y: 0.14, rotY: -2.1 + rng() * 0.6, withLetter: false },
      { x: -14.0, z: -22.7, y: 0.14, rotY: 1.8 + rng() * 0.6, withLetter: rng() > 0.45 },
    ];
    const filteredCrowd = hasSouthSubwayEntry
      ? rawCrowd.filter((spot) => {
          const [wlx, wlz] = localToWorldXZ(spot.x, spot.z, 0, 0, rotSteps);
          return !(wlx >= 6.8 && wlx <= 19.6 && wlz >= -25.4 && wlz <= -19.4);
        })
      : rawCrowd;
    placeStreetCrowdAndLetters(
      localRotGroup,
      filteredCrowd,
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      key,
      district,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    const parkedCars: TrafficVehicleObstacle[] = [];
    if (bz < WATERFRONT_BZ) {
      for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
        const outZ = rowSpecs[rowIdx].outZ;
        const effRot = outZ > 0 ? rotSteps : (rotSteps + 2) % 4;
        let streetOpen = false;
        if (effRot === 0) {
          streetOpen = isTruckEWRoadOpen(seed, bx, bz + 1);
        } else if (effRot === 1) {
          streetOpen = isTruckNSRoadOpen(seed, bx + 1, bz);
        } else if (effRot === 2) {
          streetOpen = isTruckEWRoadOpen(seed, bx, bz);
        } else {
          streetOpen = isTruckNSRoadOpen(seed, bx, bz);
        }
        if (!streetOpen) continue;

        const ch = hashCoords(seed, bx, bz, 1733 + rowIdx * 53);
        if ((ch % 100) >= 65) continue;

        const xJitter = (((ch >>> 10) & 0xff) / 255) * 4.0;
        const carX = outZ > 0 ? -15.4 + xJitter : 11.4 + xJitter;
        const carZ = outZ * 27.0;
        const rotJitter = ((((ch >>> 18) & 0xff) / 255) - 0.5) * 0.14;
        const carRotY = (outZ > 0 ? -Math.PI / 2 : Math.PI / 2) + rotJitter;

        const sinR = Math.sin(carRotY);
        const cosR = Math.cos(carRotY);
        const carPts: Array<[number, number]> = [[carX, carZ]];
        for (const along of [-2.3, 2.3]) {
          for (const lat of [-1.05, 1.05]) {
            carPts.push([carX + sinR * along + cosR * lat, carZ + cosR * along - sinR * lat]);
          }
        }
        const carClear = carPts.every(([lx, lz]) => {
          const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
          return (
            !isPointInStreetcarClearance(wx, wz, 0.55) &&
            !isPointInWestRailClearance(wx, wz, 0.85) &&
            !isInsideOppositeUnionPlatform(wx, wz, 0.45) &&
            !isNearMonorailColumnFoot(seed, wx, wz, 1.35)
          );
        });
        if (!carClear) continue;

        const isTaxi = ((ch >>> 7) % 100) < 20;
        const colorSeed = (ch >>> 20) & 0xff;
        const car = buildVintageCar(mats, isTaxi, colorSeed, false);
        car.position.set(carX, 0.14, carZ);
        car.rotation.y = carRotY;
        localRotGroup.add(car);
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, carX, carZ, 2.25, 1.02, 1.94, 0.14)
        );
        pushVintageCarCasters(staticCasters, cx, cz, rotSteps, carX, carZ, carRotY, 0.14);

        const [carWx, carWz] = localToWorldXZ(carX, carZ, cx, cz, rotSteps);
        const carFwd = localDirToWorld(sinR, 0, cosR, rotSteps);
        parkedCars.push({
          id: `${key}_bs_car_${rowIdx}`,
          kind: 'car',
          x: carWx,
          z: carWz,
          fwdX: carFwd.x,
          fwdZ: carFwd.z,
          halfLen: 2.25,
          halfWidth: 1.0,
          speedMps: 0,
          priority: 0,
        });
      }
    }

    if (hasSubway) {
      pushSubwaySurfaceCasters(staticCasters, cx, cz, rotSteps);
    } else if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }
    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const extX = hasSubway ? 72 : 38;
    const extZ = hasSubway ? 40 : 38;
    const minY = hasSubway ? -12 : -1;
    const maxY = isMonorail ? 32 : 26;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extX, minY, cz - extZ),
      new THREE.Vector3(cx + extX, maxY, cz + extZ)
    );

    return {
      key,
      bx,
      bz,
      kind: 'brownstone',
      name: `${district} Brownstones`,
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders,
      parkedCars: parkedCars.length > 0 ? parkedCars : undefined,
      rainSpouts,
      lightAnchors,
    };
  }

  return {
    buildBrownstoneBlock,
  };
}
