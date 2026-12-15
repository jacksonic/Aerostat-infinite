import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  HotelStairFlight,
  LightAnchor,
  PlazaArchVariant,
  PlazaCenterpieceVariant,
  PlazaSunkenZone,
  PlazaVariantInfo,
  StaticOccluderRecord,
  SubwayStationZone,
  WorldArtifact,
} from '../../types/world';
import { generatePlazaName, hashCoords } from '../../utils/prng';
import { StaticShadowCaster, buildStaticOccluderRecord } from '../shadowVolumes';
import {
  ArtDecoInstallationStyle,
  CommonsArchLibrary,
  CommonsArchStyle,
  CommonsLowWallStyle,
  CommonsWallWingType,
  createCommonsArchLibrary,
} from './commonsArches';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  isYellowMonorailStation,
  localBoxToWorldAABB,
  localRotatedBoxToWorldOBB,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';

export function selectPlazaVariant(seed: number, bx: number, bz: number): PlazaVariantInfo {
  const archRoll = hashCoords(seed, bx, bz, 701) % 100;
  const centerRoll = hashCoords(seed, bx, bz, 733) % 100;
  const wallRoll = hashCoords(seed, bx, bz, 787) % 100;
  const artDecoStyle = (hashCoords(seed, bx, bz, 757) % 3) as ArtDecoInstallationStyle;

  const archVariant: PlazaArchVariant =
    archRoll < 45 ? 'art_nouveau' : archRoll < 65 ? 'mixed' : 'classical';

  const monorailCenterpieces: readonly PlazaCenterpieceVariant[] = [
    'art_deco_sculpture',
    'sunken_meeting',
    'fountain',
  ];
  const centerpiece: PlazaCenterpieceVariant = isYellowMonorailStation(bx, bz)
    ? monorailCenterpieces[
        (((Math.round(bx / 4) - 1 + (hashCoords(seed, 0, 0, 739) % 3)) % 3) + 3) % 3
      ]
    : centerRoll < 34
      ? 'fountain'
      : centerRoll < 67
        ? 'art_deco_sculpture'
        : 'sunken_meeting';

  return {
    archVariant,
    centerpiece,
    artDecoStyle,
    hasLowWalls: wallRoll < 55,
  };
}

export interface PlazaGenerator {
  buildPlazaBlock: (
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

export function createPlazaGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): PlazaGenerator {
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
  } = ctx;
  const {
    buildStreetlamp,
    buildLuggageStack,
    buildArtifactProp,
    placeStreetCrowdAndLetters,
    pushLuggageCasters,
  } = streetProps;
  const {
    addGroundWithSubwayCutout,
    buildSubwayStation,
    pushSubwaySurfaceCasters,
    pushSouthSubwaySurfaceCasters,
  } = subway;

  const commonsArches: CommonsArchLibrary = createCommonsArchLibrary(regGeo, ctx.fountainParticles);

  const SUNKEN_BASIN_HALF = 8.4;
  const SUNKEN_FLOOR_Y = -0.5;
  const SUNKEN_STAIRS: HotelStairFlight[] = [
    { minX: -2.2, maxX: 2.2, minZ: 7.2, maxZ: 8.4, yLow: -0.5, yHigh: 0.14, axis: 'z', dir: 1 },
    { minX: -2.2, maxX: 2.2, minZ: -8.4, maxZ: -7.2, yLow: -0.5, yHigh: 0.14, axis: 'z', dir: -1 },
    { minX: 7.2, maxX: 8.4, minZ: -2.2, maxZ: 2.2, yLow: -0.5, yHigh: 0.14, axis: 'x', dir: 1 },
    { minX: -8.4, maxX: -7.2, minZ: -2.2, maxZ: 2.2, yLow: -0.5, yHigh: 0.14, axis: 'x', dir: -1 },
  ];

  function addPlazaGroundWithHoles(
    targetGroup: THREE.Group,
    holes: ReadonlyArray<{ minX: number; maxX: number; minZ: number; maxZ: number }>
  ): void {
    const tmpGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const sHalf = GRID_STEP * 0.5;
    const swHalf = BLOCK_SIZE * 0.5;

    const addAsphaltStrip = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (w / GRID_STEP), uv.getY(i) * (d / GRID_STEP));
      }
      uv.needsUpdate = true;
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mats.asphalt);
      m.position.set((x0 + x1) * 0.5, 0, (z0 + z1) * 0.5);
      tmpGroup.add(m);
    };

    addAsphaltStrip(-sHalf, -swHalf, -sHalf, sHalf);
    addAsphaltStrip(swHalf, sHalf, -sHalf, sHalf);
    addAsphaltStrip(-swHalf, swHalf, -sHalf, -swHalf);
    addAsphaltStrip(-swHalf, swHalf, swHalf, sHalf);

    const xSet = new Set<number>([-swHalf, swHalf]);
    const zSet = new Set<number>([-swHalf, swHalf]);
    for (const h of holes) {
      xSet.add(THREE.MathUtils.clamp(h.minX, -swHalf, swHalf));
      xSet.add(THREE.MathUtils.clamp(h.maxX, -swHalf, swHalf));
      zSet.add(THREE.MathUtils.clamp(h.minZ, -swHalf, swHalf));
      zSet.add(THREE.MathUtils.clamp(h.maxZ, -swHalf, swHalf));
    }
    const xs = Array.from(xSet).sort((a, b) => a - b);
    const zs = Array.from(zSet).sort((a, b) => a - b);

    for (let xi = 0; xi < xs.length - 1; xi++) {
      const x0 = xs[xi];
      const x1 = xs[xi + 1];
      if (x1 - x0 <= 0.02) continue;
      for (let zi = 0; zi < zs.length - 1; zi++) {
        const z0 = zs[zi];
        const z1 = zs[zi + 1];
        if (z1 - z0 <= 0.02) continue;
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        let insideHole = false;
        for (const h of holes) {
          if (mx > h.minX && mx < h.maxX && mz > h.minZ && mz < h.maxZ) {
            insideHole = true;
            break;
          }
        }
        if (insideHole) continue;
        const w = x1 - x0;
        const d = z1 - z0;
        const geo = applyBoxWorldUVs(new THREE.BoxGeometry(w, 0.14, d), w, 0.14, d, BLOCK_SIZE);
        tmpGeos.push(geo);
        const m = new THREE.Mesh(geo, mats.sidewalk);
        m.position.set(mx, 0.07, mz);
        tmpGroup.add(m);
      }
    }

    const baked = bakeGroupToParts(tmpGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < baked.length; i++) {
      const p = baked[i];
      const m = new THREE.Mesh(p.geo, p.mat);
      m.receiveShadow = true;
      targetGroup.add(m);
    }
  }

  function buildPlazaBlock(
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

    const plazaName = generatePlazaName(rng);
    const plazaVariant = selectPlazaVariant(seed, bx, bz);
    const colliders: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];

    // Keep subway stations consistently aligned East-West so tunnels join seamlessly across blocks
    const rotSteps = hasSubway || (bx === 0 && bz === 0) ? 0 : Math.floor(rng() * 4);
    const localRotGroup = new THREE.Group();
    localRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    surfaceGroup.add(localRotGroup);

    let undergroundGroup: THREE.Group | undefined;
    let subwayStation: SubwayStationZone | undefined;
    const undergroundOccluders: StaticOccluderRecord[] = [];
    const isSunken = plazaVariant.centerpiece === 'sunken_meeting';
    const sunkenHole = {
      minX: -SUNKEN_BASIN_HALF,
      maxX: SUNKEN_BASIN_HALF,
      minZ: -SUNKEN_BASIN_HALF,
      maxZ: SUNKEN_BASIN_HALF,
    };

    if (hasSubway) {
      if (isSunken) {
        addPlazaGroundWithHoles(localRotGroup, [
          sunkenHole,
          {
            minX: MAIN_STAIR_MIN_X,
            maxX: MAIN_STAIR_MAX_X,
            minZ: MAIN_STAIR_TOP_Z,
            maxZ: MAIN_STAIR_BOT_Z,
          },
        ]);
      } else {
        addGroundWithSubwayCutout(
          localRotGroup,
          MAIN_STAIR_MIN_X,
          MAIN_STAIR_MAX_X,
          MAIN_STAIR_TOP_Z,
          MAIN_STAIR_BOT_Z
        );
      }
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
      if (isSunken) {
        addPlazaGroundWithHoles(surfaceGroup, [
          sunkenHole,
          { minX: 7.6, maxX: 18.6, minZ: -24.6, maxZ: -20.2 },
        ]);
      } else {
        addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
      }
    } else if (isSunken) {
      addPlazaGroundWithHoles(surfaceGroup, [sunkenHole]);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    const staticCasters: StaticShadowCaster[] = [];
    let plazaSunken: PlazaSunkenZone | undefined;

    if (plazaVariant.centerpiece === 'fountain') {
      const fountain = commonsArches.instantiateFountain(mats, !isSoftwareGl);
      fountain.position.set(0, 0.14, 0);
      localRotGroup.add(fountain);
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 8.6, 3.6, 1.8),
        localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 3.6, 8.6, 1.8),
        localRotatedBoxToWorldOBB(cx, cz, Math.PI / 4, 0, 0, 8.6, 3.6, 1.8),
        localRotatedBoxToWorldOBB(cx, cz, Math.PI / 4, 0, 0, 3.6, 8.6, 1.8)
      );
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        0,
        2.65,
        0,
        0xffd288,
        16,
        20,
        1.6,
        rng() * Math.PI * 2,
        false
      );
      commonsArches.pushFountainShadowCasters(
        staticCasters,
        cx,
        cz,
        rotSteps,
        0.14,
        pushStaticPrismCaster
      );
    } else if (plazaVariant.centerpiece === 'art_deco_sculpture') {
      const artDeco = commonsArches.instantiateArtDeco(
        plazaVariant.artDecoStyle,
        mats,
        !isSoftwareGl
      );
      artDeco.position.set(0, 0.14, 0);
      localRotGroup.add(artDeco);
      commonsArches.pushArtDecoColliders(
        plazaVariant.artDecoStyle,
        colliders,
        cx,
        cz,
        rotSteps,
        localBoxToWorldAABB
      );
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        0,
        4.6,
        0,
        0xffd280,
        17,
        22,
        1.55,
        rng() * Math.PI * 2,
        false
      );
      commonsArches.pushArtDecoShadowCasters(
        plazaVariant.artDecoStyle,
        staticCasters,
        cx,
        cz,
        rotSteps,
        0.14,
        pushStaticBoxCaster,
        pushStaticPrismCaster
      );
    } else {
      // Slightly sunken meeting court with stepped cardinal stairs, mahogany benches, central brazier & 4 vintage lamp posts
      const sunken = commonsArches.instantiateSunkenMeeting(mats, !isSoftwareGl);
      sunken.position.set(0, 0, 0);
      localRotGroup.add(sunken);
      commonsArches.pushSunkenMeetingColliders(
        colliders,
        cx,
        cz,
        rotSteps,
        localBoxToWorldAABB
      );
      commonsArches.pushSunkenMeetingShadowCasters(
        staticCasters,
        cx,
        cz,
        rotSteps,
        pushStaticBoxCaster
      );
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        0,
        1.35,
        0,
        0xffcf80,
        13,
        16,
        1.6,
        rng() * Math.PI * 2,
        false
      );

      // 4 Vintage streetlamp posts standing inside the sunken meeting court corners
      const sunkenLamps: [number, number][] = [
        [-6.65, -6.65],
        [6.65, -6.65],
        [-6.65, 6.65],
        [6.65, 6.65],
      ];
      sunkenLamps.forEach(([lx, lz], idx) => {
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lx, SUNKEN_FLOOR_Y + 0.06, lz);
        localRotGroup.add(lamp);
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, lx, lz, 0.24, 0.24, 5.2, -0.55)
        );
        pushStaticPrismCaster(
          staticCasters,
          lampPoleOccluder,
          cx,
          cz,
          rotSteps,
          lx,
          SUNKEN_FLOOR_Y + 2.86,
          lz
        );
        if (idx === 0 || idx === 3) {
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            rotSteps,
            lx,
            SUNKEN_FLOOR_Y + 5.56,
            lz,
            0xffc272,
            15 + rng() * 6,
            20,
            1.65,
            rng() * Math.PI * 2,
            false
          );
        }
      });

      plazaSunken = {
        worldX: cx,
        worldZ: cz,
        rotSteps,
        basinHalf: SUNKEN_BASIN_HALF,
        floorY: SUNKEN_FLOOR_Y,
        stairs: SUNKEN_STAIRS,
      };
    }

    const plazaLuggageInfos: Array<{ x: number; z: number; rotY: number }> = [];
    for (let i = 0; i < 3; i++) {
      const ang = i * 2.1 + 0.9;
      const dist = (isSunken ? 14.2 : 12.5) + rng() * 3.2;
      const lx = Math.cos(ang) * dist;
      const lz = Math.sin(ang) * dist;
      if (hasSubway && lx >= 11.4 && lx <= 17.4 && lz >= -23.0 && lz <= -10.8) {
        continue;
      }
      const rotY = rng() * Math.PI;
      const stack = buildLuggageStack(mats);
      stack.position.set(lx, 0.14, lz);
      stack.rotation.y = rotY;
      localRotGroup.add(stack);
      plazaLuggageInfos.push({ x: lx, z: lz, rotY });
    }

    const cornerCoord = plazaVariant.hasLowWalls ? 19.6 : 21.0;
    const corners: [number, number][] = [
      [-cornerCoord, -cornerCoord],
      [cornerCoord, -cornerCoord],
      [-cornerCoord, cornerCoord],
      [cornerCoord, cornerCoord],
    ];
    corners.forEach(([lx, lz], idx) => {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      localRotGroup.add(lamp);
      if (idx % 2 === 0) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          rotSteps,
          lx,
          5.64,
          lz,
          0xffb866,
          16 + rng() * 10,
          24,
          1.8,
          rng() * Math.PI * 2,
          false
        );
      }
    });

    const artIndex = hashCoords(seed, bx, bz, 99) % HISTORICAL_ARTIFACTS.length;
    const template = HISTORICAL_ARTIFACTS[artIndex];
    const artLocalX = isSunken ? -10.6 : -9.5;
    const artLocalZ = isSunken ? 10.6 : 9.5;
    const [wax, waz] = localToWorldXZ(artLocalX, artLocalZ, cx, cz, rotSteps);
    const worldArtPos = new THREE.Vector3(wax, 0.14, waz);
    const builtArt = buildArtifactProp(
      template,
      `${key}_art0`,
      key,
      plazaName,
      worldArtPos,
      true,
      false,
      lightAnchors
    );
    builtArt.group.position.set(artLocalX, 0.14, artLocalZ);
    localRotGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);

    const mixedSideStyle: CommonsArchStyle =
      Math.abs(bx + bz) % 2 === 0 ? 'italianate' : 'greek';
    const nsStyle: CommonsArchStyle =
      plazaVariant.archVariant === 'art_nouveau' || plazaVariant.archVariant === 'mixed'
        ? 'art_nouveau'
        : 'greek';
    const ewStyle: CommonsArchStyle =
      plazaVariant.archVariant === 'art_nouveau'
        ? 'art_nouveau'
        : plazaVariant.archVariant === 'mixed'
          ? mixedSideStyle
          : 'italianate';

    const plazaArches: Array<{
      style: CommonsArchStyle;
      x: number;
      z: number;
      rotY: number;
    }> = [
      { style: nsStyle, x: 0, z: -21.4, rotY: 0 },
      { style: nsStyle, x: 0, z: 21.4, rotY: Math.PI },
      { style: ewStyle, x: 21.4, z: 0, rotY: -Math.PI / 2 },
      { style: ewStyle, x: -21.4, z: 0, rotY: Math.PI / 2 },
    ];
    for (let i = 0; i < plazaArches.length; i++) {
      const a = plazaArches[i];
      const archGroup = commonsArches.instantiateArch(a.style, mats, !isSoftwareGl);
      archGroup.position.set(a.x, 0.14, a.z);
      archGroup.rotation.y = a.rotY;
      localRotGroup.add(archGroup);
      commonsArches.pushArchColliders(
        a.style,
        colliders,
        cx,
        cz,
        rotSteps,
        a.x,
        a.z,
        a.rotY,
        localBoxToWorldAABB
      );
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        a.x,
        4.75,
        a.z,
        0xffc16e,
        12,
        15,
        1.7,
        rng() * Math.PI * 2,
        false
      );
    }

    // Optional low balustrade walls & corner piers bridging adjacent perimeter arches
    if (plazaVariant.hasLowWalls) {
      const wallStyle: CommonsLowWallStyle =
        plazaVariant.archVariant === 'art_nouveau' ? 'art_nouveau' : 'classical';
      const cosR = Math.round(Math.cos(rotSteps * (Math.PI / 2)));
      const sinR = Math.round(Math.sin(rotSteps * (Math.PI / 2)));
      const toSurfaceXZ = (lx: number, lz: number): [number, number] => [
        lx * cosR + lz * sinR,
        -lx * sinR + lz * cosR,
      ];

      const isBlockedBySubway = (
        lx: number,
        lz: number,
        hw: number,
        hd: number
      ): boolean => {
        if (!hasSubway && !hasSouthSubwayEntry) return false;
        const [sx, sz] = toSurfaceXZ(lx, lz);
        const uhw = sinR !== 0 ? hd : hw;
        const uhd = sinR !== 0 ? hw : hd;
        if (hasSubway) {
          if (sx + uhw >= 11.0 && sx - uhw <= 17.8 && sz + uhd >= -23.5 && sz - uhd <= -10.5) {
            return true;
          }
        }
        if (hasSouthSubwayEntry) {
          if (sx + uhw >= 6.6 && sx - uhw <= 19.6 && sz + uhd >= -25.5 && sz - uhd <= -19.5) {
            return true;
          }
        }
        return false;
      };

      const nsWingType: CommonsWallWingType = nsStyle === 'greek' ? 'greek' : 'triple';
      const ewWingType: CommonsWallWingType = ewStyle === 'greek' ? 'greek' : 'triple';
      const nsOffset = nsWingType === 'greek' ? 13.44 : 13.88;
      const ewOffset = ewWingType === 'greek' ? 13.44 : 13.88;

      const wingSpecs: Array<{
        wingType: CommonsWallWingType;
        x: number;
        z: number;
        rotY: number;
        hw: number;
        hd: number;
      }> = [
        { wingType: nsWingType, x: -nsOffset, z: -21.4, rotY: 0, hw: 7.26, hd: 0.4 },
        { wingType: nsWingType, x: nsOffset, z: -21.4, rotY: 0, hw: 7.26, hd: 0.4 },
        { wingType: nsWingType, x: -nsOffset, z: 21.4, rotY: Math.PI, hw: 7.26, hd: 0.4 },
        { wingType: nsWingType, x: nsOffset, z: 21.4, rotY: Math.PI, hw: 7.26, hd: 0.4 },
        { wingType: ewWingType, x: 21.4, z: -ewOffset, rotY: -Math.PI / 2, hw: 0.4, hd: 7.26 },
        { wingType: ewWingType, x: 21.4, z: ewOffset, rotY: -Math.PI / 2, hw: 0.4, hd: 7.26 },
        { wingType: ewWingType, x: -21.4, z: -ewOffset, rotY: Math.PI / 2, hw: 0.4, hd: 7.26 },
        { wingType: ewWingType, x: -21.4, z: ewOffset, rotY: Math.PI / 2, hw: 0.4, hd: 7.26 },
      ];

      for (const w of wingSpecs) {
        if (isBlockedBySubway(w.x, w.z, w.hw, w.hd)) continue;
        const wallGroup = commonsArches.instantiateLowWall(
          wallStyle,
          w.wingType,
          mats,
          !isSoftwareGl
        );
        wallGroup.position.set(w.x, 0.14, w.z);
        wallGroup.rotation.y = w.rotY;
        localRotGroup.add(wallGroup);
        commonsArches.pushLowWallColliders(
          w.wingType,
          colliders,
          cx,
          cz,
          rotSteps,
          w.x,
          w.z,
          w.rotY,
          localBoxToWorldAABB
        );
        commonsArches.pushLowWallShadowCasters(
          w.wingType,
          staticCasters,
          cx,
          cz,
          rotSteps,
          w.x,
          0.14,
          w.z,
          w.rotY,
          pushStaticBoxCaster
        );
      }

      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          const px = sx * 21.38;
          const pz = sz * 21.38;
          if (isBlockedBySubway(px, pz, 0.72, 0.72)) continue;
          const pierGroup = commonsArches.instantiateCornerPier(
            wallStyle,
            mats,
            !isSoftwareGl
          );
          pierGroup.position.set(px, 0.14, pz);
          localRotGroup.add(pierGroup);
          commonsArches.pushCornerPierColliders(
            colliders,
            cx,
            cz,
            rotSteps,
            px,
            pz,
            localBoxToWorldAABB
          );
          commonsArches.pushCornerPierShadowCasters(
            staticCasters,
            cx,
            cz,
            rotSteps,
            px,
            0.14,
            pz,
            pushStaticBoxCaster
          );
        }
      }
    }

    const plazaCrowd = [
      { x: -12.8, z: -13.4, y: 0.14, rotY: 0.7 + rng() * 0.7, withLetter: true },
      { x: 11.6, z: 14.2, y: 0.14, rotY: -0.9 + rng() * 0.6, withLetter: false },
      { x: -18.8, z: 1.4, y: 0.14, rotY: 2.1 + rng() * 0.6, withLetter: rng() > 0.4 },
      { x: 4.6, z: 31.8, y: 0.0, rotY: 1.6 + rng() * 0.7, withLetter: true },
      ...(isSunken
        ? [
            { x: -3.8, z: -3.6, y: SUNKEN_FLOOR_Y, rotY: 0.8 + rng() * 0.5, withLetter: false },
            { x: 3.6, z: 3.8, y: SUNKEN_FLOOR_Y, rotY: -2.2 + rng() * 0.5, withLetter: false },
          ]
        : []),
    ];
    placeStreetCrowdAndLetters(
      localRotGroup,
      plazaCrowd,
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      key,
      plazaName,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    pushStaticPrismCaster(
      staticCasters,
      pedestalOccluder,
      cx,
      cz,
      rotSteps,
      artLocalX,
      0.14 + 0.43,
      artLocalZ
    );
    for (let i = 0; i < plazaLuggageInfos.length; i++) {
      const lg = plazaLuggageInfos[i];
      pushLuggageCasters(staticCasters, cx, cz, rotSteps, lg.x, 0.14, lg.z, lg.rotY);
    }
    corners.forEach(([lx, lz]) => {
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lx, 2.94, lz);
    });
    for (let i = 0; i < plazaArches.length; i++) {
      const a = plazaArches[i];
      commonsArches.pushArchShadowCasters(
        a.style,
        staticCasters,
        cx,
        cz,
        rotSteps,
        a.x,
        0.14,
        a.z,
        a.rotY,
        pushStaticBoxCaster,
        pushStaticPrismCaster
      );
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
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extX, minY, cz - extZ),
      new THREE.Vector3(cx + extX, 20, cz + extZ)
    );

    return {
      key,
      bx,
      bz,
      kind: 'plaza',
      name: plazaName,
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles: [],
      artifacts,
      subwayStation,
      plazaSunken,
      plazaVariant,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders,
      lightAnchors,
    };
  }

  return {
    buildPlazaBlock,
  };
}
