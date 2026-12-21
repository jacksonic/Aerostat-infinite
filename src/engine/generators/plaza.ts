import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  HotelStairFlight,
  LightAnchor,
  PlazaArchVariant,
  PlazaCenterpieceVariant,
  PlazaNeighbors,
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
  ConversationAreaStyle,
  ParkBenchStyle,
  createCommonsArchLibrary,
} from './commonsArches';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  isInsideOppositeUnionPlatform,
  isYellowMonorailStation,
  localBoxToWorldAABB,
  localRotatedBoxToWorldOBB,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
import { isNearMonorailColumnFoot } from './monorailPath';
import { StreetPropsGenerator } from './streetProps';
import { isPointInWestRailClearance, isWestRailSidingBz } from './westRailNetwork';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';

export const DEFAULT_PLAZA_NEIGHBORS: PlazaNeighbors = {
  north: false,
  south: false,
  east: false,
  west: false,
  nw: false,
  ne: false,
  sw: false,
  se: false,
};

/**
 * Returns surface elevation (0.14 plaza terrace vs 0.0 road asphalt) for a non-sunken point
 * on a plaza block, accounting for omitted roads seamlessly paved between abutting plazas.
 */
export function getPlazaSurfaceY(neighbors: PlazaNeighbors, lx: number, lz: number): number {
  const s = BLOCK_SIZE * 0.5;
  const ax = Math.abs(lx);
  const az = Math.abs(lz);
  if (ax <= s && az <= s) return 0.14;
  if (ax <= s) {
    if (lz < -s && neighbors.north) return 0.14;
    if (lz > s && neighbors.south) return 0.14;
    return 0.0;
  }
  if (az <= s) {
    if (lx < -s && neighbors.west) return 0.14;
    if (lx > s && neighbors.east) return 0.14;
    return 0.0;
  }
  if (lx < -s && lz < -s && neighbors.nw) return 0.14;
  if (lx > s && lz < -s && neighbors.ne) return 0.14;
  if (lx < -s && lz > s && neighbors.sw) return 0.14;
  if (lx > s && lz > s && neighbors.se) return 0.14;
  return 0.0;
}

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
    hasSouthSubwayEntry?: boolean,
    neighbors?: PlazaNeighbors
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
    isPointInStreetcarClearance,
  } = ctx;
  const {
    buildStreetlamp,
    buildLuggageStack,
    buildArtifactProp,
    placeStreetCrowdAndLetters,
    pushLuggageCasters,
  } = streetProps;
  const {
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
    holes: ReadonlyArray<{ minX: number; maxX: number; minZ: number; maxZ: number }>,
    neighbors: PlazaNeighbors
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

    const addPavingTopStrip = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (w / BLOCK_SIZE), uv.getY(i) * (d / BLOCK_SIZE));
      }
      uv.needsUpdate = true;
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mats.sidewalk);
      m.position.set((x0 + x1) * 0.5, 0.14, (z0 + z1) * 0.5);
      tmpGroup.add(m);
    };

    const addCurbFace = (
      x: number,
      z: number,
      len: number,
      rotY: number
    ) => {
      if (len <= 0.01) return;
      const geo = new THREE.PlaneGeometry(len, 0.14);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (len / BLOCK_SIZE), uv.getY(i) * (0.14 / BLOCK_SIZE));
      }
      uv.needsUpdate = true;
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mats.sidewalk);
      m.position.set(x, 0.07, z);
      m.rotation.y = rotY;
      tmpGroup.add(m);
    };

    // 4 Cardinal perimeter bands (omitted road becomes continuous y=0.14 plaza terrace!)
    if (neighbors.north) {
      addPavingTopStrip(-swHalf, swHalf, -sHalf, -swHalf);
      if (!neighbors.nw) addCurbFace(-swHalf, -(swHalf + sHalf) * 0.5, sHalf - swHalf, -Math.PI / 2);
      if (!neighbors.ne) addCurbFace(swHalf, -(swHalf + sHalf) * 0.5, sHalf - swHalf, Math.PI / 2);
    } else {
      addAsphaltStrip(-swHalf, swHalf, -sHalf, -swHalf);
    }

    if (neighbors.south) {
      addPavingTopStrip(-swHalf, swHalf, swHalf, sHalf);
      if (!neighbors.sw) addCurbFace(-swHalf, (swHalf + sHalf) * 0.5, sHalf - swHalf, -Math.PI / 2);
      if (!neighbors.se) addCurbFace(swHalf, (swHalf + sHalf) * 0.5, sHalf - swHalf, Math.PI / 2);
    } else {
      addAsphaltStrip(-swHalf, swHalf, swHalf, sHalf);
    }

    if (neighbors.west) {
      addPavingTopStrip(-sHalf, -swHalf, -swHalf, swHalf);
      if (!neighbors.nw) addCurbFace(-(swHalf + sHalf) * 0.5, -swHalf, sHalf - swHalf, Math.PI);
      if (!neighbors.sw) addCurbFace(-(swHalf + sHalf) * 0.5, swHalf, sHalf - swHalf, 0);
    } else {
      addAsphaltStrip(-sHalf, -swHalf, -swHalf, swHalf);
    }

    if (neighbors.east) {
      addPavingTopStrip(swHalf, sHalf, -swHalf, swHalf);
      if (!neighbors.ne) addCurbFace((swHalf + sHalf) * 0.5, -swHalf, sHalf - swHalf, Math.PI);
      if (!neighbors.se) addCurbFace((swHalf + sHalf) * 0.5, swHalf, sHalf - swHalf, 0);
    } else {
      addAsphaltStrip(swHalf, sHalf, -swHalf, swHalf);
    }

    // 4 Corner 6m x 6m cells (plaza terrace iff a 2x2 quad of plazas meets at that corner)
    if (neighbors.nw) addPavingTopStrip(-sHalf, -swHalf, -sHalf, -swHalf);
    else addAsphaltStrip(-sHalf, -swHalf, -sHalf, -swHalf);

    if (neighbors.ne) addPavingTopStrip(swHalf, sHalf, -sHalf, -swHalf);
    else addAsphaltStrip(swHalf, sHalf, -sHalf, -swHalf);

    if (neighbors.sw) addPavingTopStrip(-sHalf, -swHalf, swHalf, sHalf);
    else addAsphaltStrip(-sHalf, -swHalf, swHalf, sHalf);

    if (neighbors.se) addPavingTopStrip(swHalf, sHalf, swHalf, sHalf);
    else addAsphaltStrip(swHalf, sHalf, swHalf, sHalf);

    // Center block [-swHalf, swHalf] x [-swHalf, swHalf] with any sunken/subway cutouts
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
    hasSouthSubwayEntry = false,
    neighbors: PlazaNeighbors = DEFAULT_PLAZA_NEIGHBORS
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
    const hasAnyMerge = neighbors.north || neighbors.south || neighbors.east || neighbors.west;
    const sunkenHole = {
      minX: -SUNKEN_BASIN_HALF,
      maxX: SUNKEN_BASIN_HALF,
      minZ: -SUNKEN_BASIN_HALF,
      maxZ: SUNKEN_BASIN_HALF,
    };

    const groundHoles: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [];
    if (isSunken) groundHoles.push(sunkenHole);
    if (hasSubway) {
      groundHoles.push({
        minX: MAIN_STAIR_MIN_X,
        maxX: MAIN_STAIR_MAX_X,
        minZ: MAIN_STAIR_TOP_Z,
        maxZ: MAIN_STAIR_BOT_Z,
      });
    } else if (hasSouthSubwayEntry) {
      groundHoles.push({ minX: 7.6, maxX: 18.6, minZ: -24.6, maxZ: -20.2 });
    }

    if (hasAnyMerge || groundHoles.length > 0) {
      addPlazaGroundWithHoles(surfaceGroup, groundHoles, neighbors);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    if (hasSubway) {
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
    const corners: [number, number][] = [];
    const rawCorners: [number, number][] = [
      [-cornerCoord, -cornerCoord],
      [cornerCoord, -cornerCoord],
      [-cornerCoord, cornerCoord],
      [cornerCoord, cornerCoord],
    ];
    rawCorners.forEach(([lx, lz], idx) => {
      const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
      if (isPointInWestRailClearance(wx, wz, 1.0)) return;
      corners.push([lx, lz]);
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

    const cosR = Math.round(Math.cos(rotSteps * (Math.PI / 2)));
    const sinR = Math.round(Math.sin(rotSteps * (Math.PI / 2)));
    const toSurfaceXZ = (lx: number, lz: number): [number, number] => [
      lx * cosR + lz * sinR,
      -lx * sinR + lz * cosR,
    ];

    const isLocalSideMerged = (lx: number, lz: number): boolean => {
      const [sx, sz] = toSurfaceXZ(lx, lz);
      if (Math.abs(sx) >= Math.abs(sz)) {
        return sx > 0 ? neighbors.east : neighbors.west;
      }
      return sz > 0 ? neighbors.south : neighbors.north;
    };

    const isBlockedBySubwaySurface = (
      sx: number,
      sz: number,
      uhw: number,
      uhd: number
    ): boolean => {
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
      return isBlockedBySubwaySurface(sx, sz, uhw, uhd);
    };

    const isClearOfMonorailFeet = (sx: number, sz: number, minDist: number): boolean =>
      !isNearMonorailColumnFoot(seed, cx + sx, cz + sz, minDist);

    const isSurfacePropClear = (sx: number, sz: number, minDist = 1.6): boolean => {
      const wx = cx + sx;
      const wz = cz + sz;
      if (isPointInStreetcarClearance(wx, wz, minDist)) return false;
      if (isPointInWestRailClearance(wx, wz, minDist)) return false;
      if (isInsideOppositeUnionPlatform(wx, wz, 0.5)) return false;
      if (!isClearOfMonorailFeet(sx, sz, minDist + 1.4)) return false;
      return true;
    };

    const isLocalPropInWestRail = (lx: number, lz: number, pad = 0.8): boolean => {
      const [sx, sz] = toSurfaceXZ(lx, lz);
      return isPointInWestRailClearance(cx + sx, cz + sz, pad);
    };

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

    // Omit perimeter arches along any edge abutting another plaza or crossing West Rail tracks!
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
    ].filter((a) => !isLocalSideMerged(a.x, a.z) && !isLocalPropInWestRail(a.x, a.z, 2.2));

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

    // Optional low balustrade walls & corner piers bridging non-merged perimeter arches
    if (plazaVariant.hasLowWalls) {
      const wallStyle: CommonsLowWallStyle =
        plazaVariant.archVariant === 'art_nouveau' ? 'art_nouveau' : 'classical';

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
        edgeX: number;
        edgeZ: number;
      }> = [
        { wingType: nsWingType, x: -nsOffset, z: -21.4, rotY: 0, hw: 7.26, hd: 0.4, edgeX: 0, edgeZ: -21.4 },
        { wingType: nsWingType, x: nsOffset, z: -21.4, rotY: 0, hw: 7.26, hd: 0.4, edgeX: 0, edgeZ: -21.4 },
        { wingType: nsWingType, x: -nsOffset, z: 21.4, rotY: Math.PI, hw: 7.26, hd: 0.4, edgeX: 0, edgeZ: 21.4 },
        { wingType: nsWingType, x: nsOffset, z: 21.4, rotY: Math.PI, hw: 7.26, hd: 0.4, edgeX: 0, edgeZ: 21.4 },
        { wingType: ewWingType, x: 21.4, z: -ewOffset, rotY: -Math.PI / 2, hw: 0.4, hd: 7.26, edgeX: 21.4, edgeZ: 0 },
        { wingType: ewWingType, x: 21.4, z: ewOffset, rotY: -Math.PI / 2, hw: 0.4, hd: 7.26, edgeX: 21.4, edgeZ: 0 },
        { wingType: ewWingType, x: -21.4, z: -ewOffset, rotY: Math.PI / 2, hw: 0.4, hd: 7.26, edgeX: -21.4, edgeZ: 0 },
        { wingType: ewWingType, x: -21.4, z: ewOffset, rotY: Math.PI / 2, hw: 0.4, hd: 7.26, edgeX: -21.4, edgeZ: 0 },
      ];

      for (const w of wingSpecs) {
        if (isLocalSideMerged(w.edgeX, w.edgeZ)) continue;
        if (isBlockedBySubway(w.x, w.z, w.hw, w.hd)) continue;
        if (
          isLocalPropInWestRail(w.x, w.z, 1.0) ||
          isLocalPropInWestRail(w.x - w.hw, w.z - w.hd, 0.5) ||
          isLocalPropInWestRail(w.x + w.hw, w.z + w.hd, 0.5)
        ) {
          continue;
        }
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
          // Omit corner piers where both adjacent sides are open merged plaza transitions
          const [wsx, wsz] = toSurfaceXZ(sx, sz);
          const mergedX = wsx > 0 ? neighbors.east : neighbors.west;
          const mergedZ = wsz > 0 ? neighbors.south : neighbors.north;
          if (mergedX && mergedZ) continue;
          if (isBlockedBySubway(px, pz, 0.72, 0.72)) continue;
          if (isLocalPropInWestRail(px, pz, 0.9)) continue;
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

    // Extra pedestrian conversation areas, benches, lamps & chatting groups across merged plaza seams!
    const seamConversationCrowd: Array<{
      x: number;
      z: number;
      y: number;
      rotY: number;
      withLetter: boolean;
    }> = [];

    if (hasAnyMerge) {
      const addSurfaceLamp = (lx: number, lz: number, withLight: boolean, phaseSalt: number) => {
        if (!isSurfacePropClear(lx, lz, 0.85)) return;
        if (isBlockedBySubwaySurface(lx, lz, 0.45, 0.45)) return;
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lx, 0.14, lz);
        surfaceGroup.add(lamp);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, lx, lz, 0.28, 0.28, 5.2, 0.0));
        pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, lz);
        if (withLight) {
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            0,
            lx,
            5.64,
            lz,
            0xffbe6a,
            15,
            22,
            1.7,
            ((hashCoords(seed, bx, bz, phaseSalt) % 628) / 100),
            false
          );
        }
      };

      const addSurfaceBench = (
        style: ParkBenchStyle,
        lx: number,
        lz: number,
        rotY: number
      ) => {
        if (!isSurfacePropClear(lx, lz, style === 'classic' ? 1.0 : 1.4)) return;
        if (isBlockedBySubwaySurface(lx, lz, 1.5, 1.5)) return;
        const bench = commonsArches.instantiateParkBench(style, mats, !isSoftwareGl);
        bench.position.set(lx, 0.14, lz);
        bench.rotation.y = rotY;
        surfaceGroup.add(bench);
        commonsArches.pushParkBenchColliders(
          style,
          colliders,
          cx,
          cz,
          0,
          lx,
          lz,
          rotY,
          localBoxToWorldAABB
        );
        commonsArches.pushParkBenchShadowCasters(
          style,
          staticCasters,
          cx,
          cz,
          0,
          lx,
          0.14,
          lz,
          rotY,
          pushStaticBoxCaster
        );
      };

      // 1. Extra ornate perimeter benches framing each open omitted-arch transition edge
      const mergedEdges: Array<{
        active: boolean;
        spots: Array<{ x: number; z: number; rotY: number }>;
      }> = [
        {
          active: neighbors.north,
          spots: [
            { x: -10.4, z: -21.4, rotY: 0 },
            { x: 10.4, z: -21.4, rotY: 0 },
          ],
        },
        {
          active: neighbors.south,
          spots: [
            { x: -10.4, z: 21.4, rotY: Math.PI },
            { x: 10.4, z: 21.4, rotY: Math.PI },
          ],
        },
        {
          active: neighbors.east,
          spots: [
            { x: 21.4, z: -10.4, rotY: -Math.PI / 2 },
            { x: 21.4, z: 10.4, rotY: -Math.PI / 2 },
          ],
        },
        {
          active: neighbors.west,
          spots: [
            { x: -21.4, z: -10.4, rotY: Math.PI / 2 },
            { x: -21.4, z: 10.4, rotY: Math.PI / 2 },
          ],
        },
      ];
      for (let ei = 0; ei < mergedEdges.length; ei++) {
        if (!mergedEdges[ei].active) continue;
        for (const sp of mergedEdges[ei].spots) {
          addSurfaceBench('classic', sp.x, sp.z, sp.rotY);
        }
      }

      // 2. Omitted-road promenade conversation areas & flanking bench nooks (owned by West for east seam, North for south seam)
      const convStyles: readonly ConversationAreaStyle[] = ['pergola', 'exedra', 'bistro', 'alcove'];
      const nookStyles: readonly ParkBenchStyle[] = ['double_planter', 'paired_nook', 'l_corner'];

      const buildOmittedRoadPromenade = (axis: 'east' | 'south') => {
        const isEast = axis === 'east';
        const seamTag = isEast ? 911 : 947;
        const convStyle = convStyles[hashCoords(seed, bx, bz, seamTag) % convStyles.length];
        const nookA = nookStyles[hashCoords(seed, bx, bz, seamTag + 13) % nookStyles.length];
        const nookB = nookStyles[hashCoords(seed, bx, bz, seamTag + 29) % nookStyles.length];

        // When West Rail tracks run down the merged East seam (bx === -2, bz <= 0), shift promenade items
        // sideways onto the spacious merged terrace so tracks remain 100% clear!
        const isWrEastSeam = isEast && bx === -2 && bz <= 0;
        const wrSideShift = isWrEastSeam ? (isWestRailSidingBz(bz) ? -14.2 : -10.5) : 0;

        // Map seam-local (alongSeam u, acrossSeam v) to block surface (sx, sz)
        const toSeamXZ = (u: number, v: number): [number, number] =>
          isEast ? [35.0 + wrSideShift + v, u] : [u, 35.0 + v];

        // Orient centerpiece conversation area thoughtfully along/across the promenade
        const convRotY =
          convStyle === 'alcove'
            ? isEast
              ? 0
              : Math.PI / 2
            : isEast
              ? Math.PI / 2
              : 0;
        const [cxSeam, czSeam] = toSeamXZ(0, 0);
        if (isSurfacePropClear(cxSeam, czSeam, 2.2)) {
          const convGroup = commonsArches.instantiateConversationArea(
            convStyle,
            mats,
            !isSoftwareGl
          );
          convGroup.position.set(cxSeam, 0.14, czSeam);
          convGroup.rotation.y = convRotY;
          surfaceGroup.add(convGroup);
          commonsArches.pushConversationAreaColliders(
            convStyle,
            colliders,
            cx,
            cz,
            0,
            cxSeam,
            czSeam,
            convRotY,
            localBoxToWorldAABB
          );
          commonsArches.pushConversationAreaShadowCasters(
            convStyle,
            staticCasters,
            cx,
            cz,
            0,
            cxSeam,
            0.14,
            czSeam,
            convRotY,
            pushStaticBoxCaster,
            pushStaticPrismCaster
          );

          if (convStyle === 'pergola') {
            // Warm pendant lantern hanging inside the pergola arbor
            pushLightAnchor(
              lightAnchors,
              cx,
              cz,
              0,
              cxSeam,
              0.14 + 2.74,
              czSeam,
              0xffc876,
              16,
              21,
              1.6,
              (hashCoords(seed, bx, bz, seamTag + 3) % 628) / 100,
              false
            );
          } else {
            // Pair of warm vintage streetlamps flanking the conversation court
            const [laX, laZ] = toSeamXZ(-5.4, -3.4);
            const [lbX, lbZ] = toSeamXZ(5.4, 3.4);
            addSurfaceLamp(laX, laZ, true, seamTag + 5);
            addSurfaceLamp(lbX, lbZ, false, seamTag + 7);
          }

          // 3 pedestrians conversing naturally around the conversation area (well clear of tracks & benches)
          const chatOffsets: Array<[number, number, number]> =
            convStyle === 'bistro'
              ? [
                  [0, -2.55, 0.25],
                  [0, 2.55, Math.PI - 0.2],
                  [-4.95, 0.85, Math.PI * 0.45],
                ]
              : convStyle === 'exedra'
                ? [
                    [-4.65, -1.65, Math.PI * 0.35],
                    [-4.35, 1.55, Math.PI * 0.68],
                    [4.55, -0.35, -Math.PI * 0.5],
                  ]
                : [
                    [-4.65, -0.95, Math.PI * 0.42],
                    [-4.55, 0.95, Math.PI * 0.58],
                    [4.55, 0.25, -Math.PI * 0.52],
                  ];
          const cosC = Math.cos(convRotY);
          const sinC = Math.sin(convRotY);
          for (let ci = 0; ci < chatOffsets.length; ci++) {
            const [ox, oz, oRot] = chatOffsets[ci];
            const px = cxSeam + ox * cosC + oz * sinC;
            const pz = czSeam - ox * sinC + oz * cosC;
            if (!isSurfacePropClear(px, pz, 0.8)) continue;
            seamConversationCrowd.push({
              x: px,
              z: pz,
              y: 0.14,
              rotY: convRotY + oRot,
              withLetter: ci === 0,
            });
          }
        }

        // Flanking extra bench nooks at u = -16.5 and u = +16.5
        // On West Rail seams, place one flanking nook west and one east of the tracks to frame both sides!
        const flankingSpecs: Array<{ u: number; vOff: number; style: ParkBenchStyle; flip: number; tag: number }> = [
          { u: -16.5, vOff: 0, style: nookA, flip: 0, tag: seamTag + 41 },
          {
            u: 16.5,
            vOff: isWrEastSeam ? -wrSideShift * 2 : 0,
            style: nookB,
            flip: Math.PI,
            tag: seamTag + 59,
          },
        ];
        for (const fk of flankingSpecs) {
          const [nx, nz] = toSeamXZ(fk.u, fk.vOff);
          const nRotY = (isEast ? Math.PI / 2 : 0) + fk.flip;
          addSurfaceBench(fk.style, nx, nz, nRotY);
          const [lxLamp, lzLamp] = toSeamXZ(fk.u + (fk.u < 0 ? -3.8 : 3.8), fk.vOff + (fk.u < 0 ? 3.2 : -3.2));
          addSurfaceLamp(lxLamp, lzLamp, fk.u < 0, fk.tag);
          // Add an extra chatting pedestrian beside each bench nook
          const [px, pz] = toSeamXZ(fk.u + (fk.u < 0 ? 3.2 : -3.2), fk.vOff + (fk.u < 0 ? -2.2 : 2.2));
          if (isSurfacePropClear(px, pz, 0.8)) {
            seamConversationCrowd.push({
              x: px,
              z: pz,
              y: 0.14,
              rotY: Math.atan2(nx - px, nz - pz),
              withLetter: false,
            });
          }
        }
      };

      if (neighbors.east) buildOmittedRoadPromenade('east');
      if (neighbors.south) buildOmittedRoadPromenade('south');

      // 3. 2x2 Quad Plaza Center Rotunda Pavilion at omitted intersection (shifted sideways off West Rail tracks!)
      const isWrQuadSeam = bx === -2 && bz <= 0;
      const pavX = isWrQuadSeam ? (isWestRailSidingBz(bz) ? 20.5 : 23.5) : 35.0;
      const pavZ = 35.0;
      if (neighbors.se && isSurfacePropClear(pavX, pavZ, 2.5)) {
        const pav = commonsArches.instantiateQuadPavilion(mats, !isSoftwareGl);
        pav.position.set(pavX, 0.14, pavZ);
        surfaceGroup.add(pav);
        commonsArches.pushQuadPavilionColliders(
          colliders,
          cx,
          cz,
          pavX,
          pavZ,
          localBoxToWorldAABB
        );
        commonsArches.pushQuadPavilionShadowCasters(
          staticCasters,
          cx,
          cz,
          pavX,
          0.14,
          pavZ,
          pushStaticBoxCaster,
          pushStaticPrismCaster
        );
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          pavX,
          0.14 + 3.45,
          pavZ,
          0xffca78,
          18,
          24,
          1.55,
          (hashCoords(seed, bx, bz, 991) % 628) / 100,
          false
        );
        for (const [dxp, dzp, rotp, wl] of [
          [-1.9, 0, Math.PI / 2, true],
          [1.9, 0.4, -Math.PI / 2 - 0.15, false],
          [0, -2.1, 0.1, false],
        ] as const) {
          if (isSurfacePropClear(pavX + dxp, pavZ + dzp, 0.8)) {
            seamConversationCrowd.push({
              x: pavX + dxp,
              z: pavZ + dzp,
              y: 0.14 + 0.088,
              rotY: rotp,
              withLetter: wl,
            });
          }
        }
      }
    }

    const [crowdEdgeX, crowdEdgeZ] = toSurfaceXZ(4.6, 31.8);
    const crowdEdgeY = getPlazaSurfaceY(neighbors, crowdEdgeX, crowdEdgeZ);
    const isCrowdEdgeMerged =
      crowdEdgeY >= 0.14 && !isPointInWestRailClearance(cx + crowdEdgeX, cz + crowdEdgeZ, 1.0);
    const plazaCrowd = [
      { x: -12.8, z: -13.4, y: 0.14, rotY: 0.7 + rng() * 0.7, withLetter: true },
      { x: 11.6, z: 14.2, y: 0.14, rotY: -0.9 + rng() * 0.6, withLetter: false },
      { x: -18.8, z: 1.4, y: 0.14, rotY: 2.1 + rng() * 0.6, withLetter: rng() > 0.4 },
      {
        x: 4.6,
        z: isCrowdEdgeMerged ? 31.8 : 26.2,
        y: isCrowdEdgeMerged ? crowdEdgeY : 0.14,
        rotY: 1.6 + rng() * 0.7,
        withLetter: true,
      },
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
    if (seamConversationCrowd.length > 0) {
      placeStreetCrowdAndLetters(
        surfaceGroup,
        seamConversationCrowd,
        bx,
        bz,
        cx,
        cz,
        0,
        `${key}_prom`,
        `${plazaName} Promenade`,
        rng,
        artifacts,
        lightAnchors,
        staticCasters
      );
    }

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

    const extXNeg = hasSubway ? 72 : 38;
    const extXPos = hasSubway ? 72 : neighbors.east ? 44 : 38;
    const extZNeg = hasSubway ? 40 : 38;
    const extZPos = hasSubway ? 40 : neighbors.south ? 44 : 38;
    const minY = hasSubway ? -12 : -1;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extXNeg, minY, cz - extZNeg),
      new THREE.Vector3(cx + extXPos, 20, cz + extZPos)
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
      plazaNeighbors: hasAnyMerge ? neighbors : undefined,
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
