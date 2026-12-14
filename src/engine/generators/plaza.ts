import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  StaticOccluderRecord,
  SubwayStationZone,
  WorldArtifact,
} from '../../types/world';
import { generatePlazaName, hashCoords } from '../../utils/prng';
import { StaticShadowCaster, buildStaticOccluderRecord } from '../shadowVolumes';
import { CommonsArchLibrary, createCommonsArchLibrary } from './commonsArches';
import {
  CityBuilderContext,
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

    const plazaLuggageInfos: Array<{ x: number; z: number; rotY: number }> = [];
    for (let i = 0; i < 3; i++) {
      const ang = i * 2.1 + 0.9;
      const dist = 12.5 + rng() * 3.5;
      const lx = Math.cos(ang) * dist;
      const lz = Math.sin(ang) * dist;
      const rotY = rng() * Math.PI;
      const stack = buildLuggageStack(mats);
      stack.position.set(lx, 0.14, lz);
      stack.rotation.y = rotY;
      localRotGroup.add(stack);
      plazaLuggageInfos.push({ x: lx, z: lz, rotY });
    }

    const corners: [number, number][] = [
      [-21, -21],
      [21, -21],
      [-21, 21],
      [21, 21],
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
    const [wax, waz] = localToWorldXZ(-9.5, 9.5, cx, cz, rotSteps);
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
    builtArt.group.position.set(-9.5, 0.14, 9.5);
    localRotGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);

    const plazaArches: Array<{
      style: 'greek' | 'italianate';
      x: number;
      z: number;
      rotY: number;
    }> = [
      { style: 'greek', x: 0, z: -21.4, rotY: 0 },
      { style: 'greek', x: 0, z: 21.4, rotY: Math.PI },
      { style: 'italianate', x: 21.4, z: 0, rotY: -Math.PI / 2 },
      { style: 'italianate', x: -21.4, z: 0, rotY: Math.PI / 2 },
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

    const staticCasters: StaticShadowCaster[] = [];
    const plazaCrowd = [
      { x: -12.8, z: -13.4, y: 0.14, rotY: 0.7 + rng() * 0.7, withLetter: true },
      { x: 11.6, z: 14.2, y: 0.14, rotY: -0.9 + rng() * 0.6, withLetter: false },
      { x: -18.8, z: 1.4, y: 0.14, rotY: 2.1 + rng() * 0.6, withLetter: rng() > 0.4 },
      { x: 4.6, z: 31.8, y: 0.0, rotY: 1.6 + rng() * 0.7, withLetter: true },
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

    commonsArches.pushFountainShadowCasters(
      staticCasters,
      cx,
      cz,
      rotSteps,
      0.14,
      pushStaticPrismCaster
    );
    pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, rotSteps, -9.5, 0.14 + 0.43, 9.5);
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
