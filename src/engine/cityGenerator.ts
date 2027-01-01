import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HotelInteriorZone,
  LightAnchor,
  PlazaNeighbors,
  RainShelterBox,
  RainSpoutPoint,
  RomanGardenZone,
  StaticCarHeadlightRig,
  StaticOccluderRecord,
  SubwayStationZone,
  TrafficVehicleObstacle,
  WaterShaderMode,
  WorldArtifact,
} from '../types/world';
import { hashCoords, mulberry32 } from '../utils/prng';
import {
  CITY_FADE_END,
  CITY_FADE_START,
  CITY_LOD_EXTRA_BLOCKS,
  CITY_LOD_FADE_END,
  FLIGHT_LOD_FADE_END,
  FLIGHT_LOD_RADIUS_BLOCKS,
  MaterialLibrary,
} from './materials';
import {
  DynamicHotelDoorState,
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  buildStaticPerspectiveShadowVolumeGeometry,
} from './shadowVolumes';
import {
  BlockLodRecord,
  LodSuperChunkRecord,
  createBlockLodGenerator,
} from './generators/blockLod';
import { createBotanicalGardensGenerator } from './generators/botanicalGardens';
import { createBrownstoneGenerator } from './generators/brownstone';
import {
  CHATSWORTH_SKY_OBSTACLES,
  createChatsworthComplexGenerator,
} from './generators/chatsworthComplex';
import { createDistrictGenerator } from './generators/district';
import {
  EmpireLocationInfo,
  createEmpireLandmarkSystem,
  createEmpireStateGenerator,
} from './generators/empireState';
import { createHotelGenerator, evalHotelElevatorState } from './generators/hotel';
import { createIndustrialComplexGenerator } from './generators/industrialComplex';
import {
  IndustrialPierSystem,
  createIndustrialPierSystem,
} from './generators/industrialPier';
import { createPlazaGenerator, getPlazaSurfaceY } from './generators/plaza';
import { createStorefrontGenerator } from './generators/storefront';
import {
  GARDEN_BASIN_HALF,
  RomanGardenNeighbors,
  createRomanGardenGenerator,
  getRomanGardenSurfaceY,
  isLocalInRomanGardenBasin,
} from './generators/romanGarden';
import {
  BLOCK_SIZE,
  BOTANICAL_CENTER_X,
  BOTANICAL_CENTER_Z,
  CHATSWORTH_COMPLEX_HOTEL_KEY,
  COUNTRY_WILDERNESS_BLOCKS,
  CityBlockKind,
  DIAG_FLOOR_Y,
  DIAG_MEZZ_Y,
  DIAG_STATION_SPACING,
  EMPIRE_BLOCK_KEY,
  EMPIRE_BX,
  EMPIRE_BZ,
  EMPIRE_CENTER_X,
  EMPIRE_CENTER_Z,
  EMPIRE_FULL_VISIBLE_BLOCKS,
  EMPIRE_FULL_VISIBLE_DIST,
  GRID_STEP,
  OCEAN_START_BZ,
  RED_YARD_CURVE_BX,
  RED_YARD_LOOP_BX,
  RED_YARD_PORTAL_BX,
  RED_YARD_PORTAL_WORLD_X,
  RED_YARD_ROW_BZ,
  RED_YARD_ROW_Z,
  SCIENCE_BASE_CLEAR_MAX_X,
  SCIENCE_BASE_CLEAR_MAX_Z,
  SCIENCE_BASE_CLEAR_MIN_X,
  SCIENCE_BASE_CLEAR_MIN_Z,
  STREET_WIDTH,
  WATERFRONT_BZ,
  WEST_RAIL_TUNNEL_PORTAL_Z,
  classifyBlockKind as classifyBlockKindShared,
  createCityBuilderContext,
  getCountryTerrainHeightAt,
  getHotelRotSteps,
  isBotanicalBlock,
  isChatsworthComplexBlock,
  isDiagonalRedLineTerminusStub,
  isDiagonalRedLineTunnel,
  isEmpireBlock,
  isGardenBlock as isGardenBlockShared,
  isGreenLineSubwayBlock,
  isGreenLineTerminusLoop,
  isIndustrialComplexBlock,
  isIndustrialYardBlock,
  isPlazaBlock as isPlazaBlockShared,
  isRedLineCurvedTunnelBlock,
  isWildernessBlockKind,
  isYellowMonorailBlock,
  localToWorldXZ,
  worldToLocalXZ,
} from './generators/shared';
import { getMountainHeightAt } from './generators/mountains';
import { PeopleShatterSystem } from './peopleShatter';
import { createStreetPropsGenerator } from './generators/streetProps';
import { StreetcarNetwork, createStreetcarNetwork } from './generators/streetcarNetwork';
import { createStreetcarTrackGenerator } from './generators/streetcarTrack';
import { createSubwayStationGenerator } from './generators/subwayStation';
import {
  BOAT_DECK_Y,
  SEAWALL_Z,
  TITANIC_CENTER_X,
  TITANIC_CENTER_Z,
  createTitanicHarborSystem,
} from './generators/titanic';
import { createUnionStationGenerator } from './generators/unionStation';
import { getUnionVaultGroundHeightAt } from './generators/unionSubwayVault';
import {
  createWaterfrontGenerator,
  getCountryBeachGroundHeightAt,
} from './generators/waterfront';
import { createYellowMonorailGenerator, localXZToMonoUV } from './generators/yellowMonorail';
import { setActiveMonoTrackSeed } from './generators/monorailPath';
import { FountainParticlePreset } from './generators/fountainParticles';
import {
  createRedLineLoopGenerator,
  getRedLineLoopGroundHeightAt,
} from './generators/redLineLoop';
import { createGreenYardGenerator } from './generators/greenYard';
import {
  GREEN_YARD_EAST_PORTAL_X,
  GREEN_YARD_MAX_X,
  GREEN_YARD_MIN_X,
  GREEN_YARD_OFFICE_BOUNDS,
  GREEN_YARD_SHOP_MAX_Z,
  GREEN_YARD_SHOP_MIN_Z,
  GREEN_YARD_WEST_PORTAL_X,
  GREEN_YARD_WORKSHOPS,
  getGreenYardGroundHeightAt,
  isGreenYardBlock,
} from './generators/greenYardPath';
import { GreenYardSimulation } from './generators/greenYardSimulation';
import { createWestTerminalGenerator } from './generators/westTerminal';
import { createWestRailTrackGenerator } from './generators/westRailTrack';
import {
  WEST_RAIL_FLOOR_Y,
  WEST_RAIL_PLATFORM_Y,
  WEST_RAIL_X,
  evalWestRailRoadCrossingY,
  isWestRailCorridorBlock,
  isWestRailSidingBz,
  isWestRailViaductAtBz,
} from './generators/westRailNetwork';
import { createZoneBlocksGenerator } from './generators/zoneBlocks';
import {
  createRedLineYardGenerator,
  getRedYardGroundHeightAt,
  isRedYardRampOpenAirAt,
} from './generators/redLineYard';
import {
  createBlueLineBuilder,
  getBlueStationGroundHeightAt,
} from './generators/blueLineBuilder';
import {
  BLUE_RAIL_Y,
  getBlueLineStationAtBlock,
  hasBlueTunnelAtBlock,
  hasBlueTunnelFootprintAtBlock,
  isBlueLineStationBlock,
} from './generators/blueLinePath';
import {
  SkiChaletCableCarSystem,
  createSkiChaletCableCarSystem,
} from './generators/skiChaletCableCar';
import {
  SALVAGE_CLEAR_MAX_X,
  SALVAGE_CLEAR_MAX_Z,
  SALVAGE_CLEAR_MIN_X,
  SALVAGE_CLEAR_MIN_Z,
  SalvageMarketSystem,
  createSalvageMarketSystem,
} from './generators/salvageMarket';
import {
  ScienceInstallationSystem,
  createScienceInstallationSystem,
} from './generators/scienceInstallation';
import {
  createRiverBlockGenerator,
  getRiverGroundHeightAt,
} from './generators/riverBlock';
import { evalGreenRiverTunnelDip, isRiverBlock } from './generators/riverNetwork';

export { BLOCK_SIZE, STREET_WIDTH, GRID_STEP };

export interface ChurchOrganAudioStatus {
  proximity: number;
  insideChurch: boolean;
  pan: number;
  lightsOut: boolean;
  lightLevel: number;
}

export interface CityGenerator {
  rootGroup: THREE.Group;
  shadowVolumeRoot: THREE.Group;
  activeBlocks: Map<string, CityBlockRecord>;
  updateAroundPlayer: (
    playerX: number,
    playerZ: number,
    budgetMs?: number,
    playerY?: number
  ) => void;
  isBlueTunnelOnlyMode: () => boolean;
  isBlueExitRamping: () => boolean;
  didStreamHeavyWorkThisFrame: () => boolean;
  cullBlocks: (
    frustum: THREE.Frustum,
    playerPos: THREE.Vector3,
    elapsed?: number,
    fadePos?: THREE.Vector3
  ) => void;
  updateHotelDoors: (playerPos: THREE.Vector3, delta: number, elapsed?: number) => void;
  getVisibleHotelDoors: () => DynamicHotelDoorState[];
  getSurfaceOccluders: () => StaticOccluderRecord[];
  getUndergroundOccluders: () => StaticOccluderRecord[];
  getVisibleHotelInteriorOccluders: () => StaticOccluderRecord[];
  getVisibleHotelInteriorLights: (out: ConeLightData[]) => void;
  getVisibleMonorailStationLights: (out: ConeLightData[]) => void;
  getVisibleYardLights: (out: ConeLightData[]) => void;
  updateGreenYardSignals: (sim: GreenYardSimulation) => void;
  getVisibleShoreLights: (
    camPos: THREE.Vector3,
    frustum: THREE.Frustum,
    out: ConeLightData[]
  ) => void;
  appendLandmarkSearchlights: (camPos: THREE.Vector3, out: ConeLightData[]) => void;
  getVisibleCarHeadlights: (
    playerPos: THREE.Vector3,
    frustum: THREE.Frustum,
    out: StaticCarHeadlightRig[]
  ) => void;
  getNearbyParkedCarObstacles: (
    px: number,
    pz: number,
    maxDist: number,
    out: TrafficVehicleObstacle[]
  ) => void;
  getCollidersNear: (x: number, z: number) => CollisionBox[];
  getGroundHeightAt: (x: number, z: number, currentFootY: number) => number;
  isOpenAirAt: (x: number, y: number, z: number) => boolean;
  getOpenAirFactor: (x: number, y: number, z: number) => number;
  isNearSubwayGarden: (x: number, z: number) => boolean;
  isNearMonorail: (x: number, z: number) => boolean;
  isNearGreenYard: (x: number, z: number) => boolean;
  isNearRedYard: (x: number, z: number) => boolean;
  isNearEmpire: (x: number, z: number) => boolean;
  isOnEmpireCrane: (x: number, y: number, z: number) => boolean;
  getEmpireLocationInfo: (x: number, y: number, z: number) => EmpireLocationInfo | null;
  appendDynamicEmpireOccluders: DynamicTrainOccluderAppender;
  appendDirectionalEmpireOccluders: DynamicTrainDirectionalOccluderAppender;
  getActiveSubwayZones: () => SubwayStationZone[];
  getVisibleTunnelLights: () => ConeLightData[];
  getAllArtifacts: () => WorldArtifact[];
  getAllLightAnchors: () => LightAnchor[];
  getSkyObstacles: () => CollisionBox[];
  getOpenPlazas: () => Array<{ x: number, z: number }>;
  isHotelInteriorVisible: (hotelKey: string) => boolean;
  isInsideHotelAt: (x: number, y: number, z: number) => boolean;
  getNearbyRainShelters: (x: number, y: number, z: number, out: RainShelterBox[]) => boolean;
  getNearbyRainSpouts: (x: number, z: number, out: RainSpoutPoint[]) => void;
  getActiveClosedHotelKey: () => string | null;
  getChurchOrganAudioStatus: (
    playerPos: THREE.Vector3,
    playerYaw: number,
    elapsed: number
  ) => ChurchOrganAudioStatus;
  getHotelLocationInfo: (
    x: number,
    y: number,
    z: number
  ) => {
    hotelName: string;
    floorNum: number;
    numFloors: number;
    inElevator: boolean;
    inGuestRoom: boolean;
    cabY: number;
  } | null;
  getStreetcarNetwork: () => StreetcarNetwork;
  getSkiChaletSystem: () => SkiChaletCableCarSystem;
  getSalvageMarketSystem: () => SalvageMarketSystem;
  getScienceInstallationSystem: () => ScienceInstallationSystem;
  getIndustrialPierSystem: () => IndustrialPierSystem;
  getPeopleShatterSystem: () => PeopleShatterSystem;
  getBlockAt: (x: number, z: number) => CityBlockRecord | undefined;
  findNearestHotelEntrance: (x: number, z: number) => THREE.Vector3 | null;
  findNearestSubwayEntrance: (
    x: number,
    z: number
  ) => { position: THREE.Vector3; yaw: number } | null;
  setCargoShipsVisible: (visible: boolean) => void;
  areCargoShipsVisible: () => boolean;
  setWaterShaderMode: (mode: WaterShaderMode) => void;
  setSpecularEnabled: (enabled: boolean) => void;
  setAtmosphereSun: (sunAmount: number) => void;
  setFountainParticleScale: (scale: number) => void;
  getFountainParticleStats: () => {
    scale: number;
    counts: Record<FountainParticlePreset, number>;
  };
  updateFountainParticles: (
    elapsed: number,
    pointScale: number,
    camPos: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number,
    highlightsEnabled: boolean
  ) => void;
  setFlightLodMode: (active: boolean) => void;
  isFlightLodMode: () => boolean;
  updateFlightLod: (playerX: number, playerZ: number, maxChunksPerFrame?: number) => void;
  dispose: () => void;
}

export function createCityGenerator(
  seed: number,
  mats: MaterialLibrary,
  isSoftwareGl: boolean
): CityGenerator {
  setActiveMonoTrackSeed(seed);
  const rootGroup = new THREE.Group();
  const shadowVolumeRoot = new THREE.Group();

  const streetcarNetwork = createStreetcarNetwork(seed);
  const builderCtx = createCityBuilderContext(seed, mats, isSoftwareGl, shadowVolumeRoot, {
    isPointNearTrack: (wx, wz, pad) => streetcarNetwork.isPointNearTrack(wx, wz, pad),
    isPointInStreetcarClearance: (wx, wz, extraPad) =>
      streetcarNetwork.isPointInStreetcarClearance(wx, wz, extraPad),
  });
  const streetcarTrack = createStreetcarTrackGenerator(builderCtx, streetcarNetwork);
  const streetProps = createStreetPropsGenerator(builderCtx);
  rootGroup.add(streetProps.peopleShatter.group);
  const westTerminal = createWestTerminalGenerator(builderCtx, streetProps);
  const westRailTrack = createWestRailTrackGenerator(builderCtx, streetProps);
  const subway = createSubwayStationGenerator(builderCtx, streetProps);
  const blueLineBuilder = createBlueLineBuilder(builderCtx);
  const unionStation = createUnionStationGenerator(builderCtx, streetProps, subway, blueLineBuilder);
  const hotel = createHotelGenerator(builderCtx, streetProps, subway);
  const plaza = createPlazaGenerator(builderCtx, streetProps, subway);
  const romanGarden = createRomanGardenGenerator(builderCtx, streetProps);
  const district = createDistrictGenerator(builderCtx, streetProps, subway);
  const storefront = createStorefrontGenerator(builderCtx, streetProps, subway);
  const brownstone = createBrownstoneGenerator(builderCtx, streetProps, subway);
  const waterfront = createWaterfrontGenerator(builderCtx, streetProps, subway);
  const yellowMonorail = createYellowMonorailGenerator(
    builderCtx,
    (wx, wz, pad) => streetcarNetwork.isPointNearTrack(wx, wz, pad)
  );
  const redLineLoop = createRedLineLoopGenerator(builderCtx);
  const greenYard = createGreenYardGenerator(builderCtx, streetProps);
  const zoneBlocks = createZoneBlocksGenerator(builderCtx, streetProps, subway);
  const redLineYard = createRedLineYardGenerator(builderCtx, streetProps);
  const botanicalGardens = createBotanicalGardensGenerator(builderCtx, subway);
  const empireState = createEmpireStateGenerator(builderCtx, streetProps);
  const chatsworthComplex = createChatsworthComplexGenerator(builderCtx, streetProps, subway);
  const industrialComplex = createIndustrialComplexGenerator(builderCtx, streetProps, subway);
  const riverBlock = createRiverBlockGenerator(builderCtx);

  const { buildUnionStationBlock } = unionStation;
  const { buildHotelBlock } = hotel;
  const { buildPlazaBlock } = plaza;
  const { buildRomanGardenBlock } = romanGarden;
  const { buildDistrictBlock } = district;
  const { buildStorefrontBlock } = storefront;
  const { buildBrownstoneBlock } = brownstone;
  const {
    buildSmallHouseBlock,
    buildParkBlock,
    buildVillageBlock,
    buildFarmBlock,
    buildScrubGrassBlock,
    buildRockyDirtBlock,
    buildRockFormationBlock,
  } = zoneBlocks;
  const { attachRedLineCurvedTunnel, buildRedLineYardBlock } = redLineYard;
  const { buildBotanicalBlock } = botanicalGardens;
  const { buildEmpireBlock } = empireState;
  const { buildChatsworthBlock } = chatsworthComplex;
  const { buildIndustrialBlock } = industrialComplex;
  const { buildWaterfrontTerminalBlock, buildOceanBlock } = waterfront;
  const {
    attachNorthSouthTransferCorridor,
    attachEastWestSubwayTunnel,
    attachEastWestTerminusLoop,
    attachSouthSubwayEntrance,
    attachDiagonalRedLineTunnel,
  } = subway;

  const titanicHarbor = createTitanicHarborSystem(mats);
  rootGroup.add(titanicHarbor.group);
  shadowVolumeRoot.add(titanicHarbor.shadowVolumeMesh);
  shadowVolumeRoot.add(titanicHarbor.interiorShadowVolumeMesh);

  const industrialPier = createIndustrialPierSystem(mats);
  rootGroup.add(industrialPier.group);
  shadowVolumeRoot.add(industrialPier.shadowVolumeMesh);

  const skiChalet = createSkiChaletCableCarSystem(mats, seed);
  rootGroup.add(skiChalet.group);
  shadowVolumeRoot.add(skiChalet.shadowVolumeGroup);

  const salvageMarket = createSalvageMarketSystem(mats, seed);
  rootGroup.add(salvageMarket.group);
  shadowVolumeRoot.add(salvageMarket.shadowVolumeGroup);

  const scienceInstallation = createScienceInstallationSystem(mats, seed);
  rootGroup.add(scienceInstallation.group);
  shadowVolumeRoot.add(scienceInstallation.shadowVolumeGroup);

  const empireLandmark = createEmpireLandmarkSystem(mats);
  rootGroup.add(empireLandmark.group);
  rootGroup.add(botanicalGardens.lighthouseGroup);

  const blockLod = createBlockLodGenerator(seed, mats);
  const lodRootGroup = new THREE.Group();
  rootGroup.add(lodRootGroup);
  const lodBlocks = new Map<string, BlockLodRecord | null>();
  const cachedLodBlocks: BlockLodRecord[] = [];
  let lastGroundStreamBx = Number.NaN;
  let lastGroundStreamBz = Number.NaN;
  let groundStreamComplete = false;
  const groundPendingFullScratch: Array<{ bx: number; bz: number; key: string; distSq: number }> = [];
  const groundPendingLodScratch: Array<{ bx: number; bz: number; key: string; distSq: number }> = [];
  const groundNeededFullScratch = new Set<string>();
  const groundNeededLodScratch = new Set<string>();

  // Dedicated 5x5 super-chunk low-LOD layer covering a 30-block radius when flying
  const flightLodRootGroup = new THREE.Group();
  flightLodRootGroup.visible = false;
  rootGroup.add(flightLodRootGroup);
  const flightLodChunks = new Map<
    string,
    { cx: number; cz: number; rec: LodSuperChunkRecord | null }
  >();
  const cachedFlightLodChunks: LodSuperChunkRecord[] = [];
  let flightLodMode = false;
  let lastFlightStreamBx = Number.NaN;
  let lastFlightStreamBz = Number.NaN;
  let flightChunksComplete = false;
  let blueTunnelOnlyMode = false;
  let blueExitRampActive = false;
  let blueExitCooldownFrames = 0;
  let blueExitNextWorkMs = 0;
  let blueExitStartBx = 0;
  let blueExitStartBz = 0;
  let surfaceOccludersDirty = false;
  let carHeadlightsDirty = false;
  let deferredInteriorsDirty = false;
  let surfaceCooldownFrames = 0;
  let lastStreamDidHeavyWork = false;
  const deferredInteriorScratch: Array<{ rec: CityBlockRecord; distSq: number }> = [];

  const activeBlocks = new Map<string, CityBlockRecord>();

  // Pre-cached flat lists rebuilt only when blocks stream in/out (zero GC in tick)
  const cachedBlocks: CityBlockRecord[] = [];
  const cachedArtifacts: WorldArtifact[] = [];
  const cachedSubwayZones: SubwayStationZone[] = [];
  const cachedGardens: RomanGardenZone[] = [];
  const cachedLightAnchors: LightAnchor[] = [];
  const cachedSkyObstacles: CollisionBox[] = [];
  const cachedOpenPlazas: Array<{ x: number; z: number }> = [];
  const cachedDoorStates: DynamicHotelDoorState[] = [];
  let cargoShipsVisible = true;
  let currentWaterMode: WaterShaderMode = 'waves';
  let specularLightingEnabled = true;
  const getActiveOceanMaterial = (): THREE.Material => {
    if (currentWaterMode === 'flat') return mats.oceanWaterFlat;
    return currentWaterMode === 'specular' && specularLightingEnabled
      ? mats.oceanWaterSpecular
      : mats.oceanWater;
  };
  const cachedSurfaceOccluders: StaticOccluderRecord[] = [];
  const cachedBlockOccStartMap = new Map<string, number>();
  const cachedUndergroundOccluders: StaticOccluderRecord[] = [];
  const cachedVisibleUgOccluders: StaticOccluderRecord[] = [];
  const cachedInteriorOccluders: StaticOccluderRecord[] = [];
  const cachedCarRigs: StaticCarHeadlightRig[] = [];
  const cachedParkedCars: TrafficVehicleObstacle[] = [];
  const carSphereScratch = new THREE.Sphere();
  const carSortScratch: Array<{ rig: StaticCarHeadlightRig; distSq: number }> = [];

  const rebuildSurfaceOccluders = (): Map<string, number> => {
    cachedSurfaceOccluders.length = 0;
    cachedBlockOccStartMap.clear();
    for (let i = 0; i < titanicHarbor.surfaceOccluders.length; i++) {
      cachedSurfaceOccluders.push(titanicHarbor.surfaceOccluders[i]);
    }
    for (let i = 0; i < industrialPier.surfaceOccluders.length; i++) {
      cachedSurfaceOccluders.push(industrialPier.surfaceOccluders[i]);
    }
    for (let i = 0; i < skiChalet.surfaceOccluders.length; i++) {
      cachedSurfaceOccluders.push(skiChalet.surfaceOccluders[i]);
    }
    for (let i = 0; i < salvageMarket.surfaceOccluders.length; i++) {
      cachedSurfaceOccluders.push(salvageMarket.surfaceOccluders[i]);
    }
    for (let i = 0; i < scienceInstallation.surfaceOccluders.length; i++) {
      cachedSurfaceOccluders.push(scienceInstallation.surfaceOccluders[i]);
    }
    for (const rec of activeBlocks.values()) {
      cachedBlockOccStartMap.set(rec.key, cachedSurfaceOccluders.length);
      if (rec.surfaceOccluders) {
        for (let i = 0; i < rec.surfaceOccluders.length; i++) {
          cachedSurfaceOccluders.push(rec.surfaceOccluders[i]);
        }
      }
      if (cargoShipsVisible && rec.cargoShipOccluders) {
        for (let i = 0; i < rec.cargoShipOccluders.length; i++) {
          cachedSurfaceOccluders.push(rec.cargoShipOccluders[i]);
        }
      }
    }
    surfaceOccludersDirty = false;
    return cachedBlockOccStartMap;
  };

  const carHeadlightOccScratch: StaticOccluderRecord[] = [];
  const appendNearbyLandmarkOccluders = (
    bx: number,
    bz: number,
    out: StaticOccluderRecord[]
  ): void => {
    const wx = bx * GRID_STEP;
    const wz = bz * GRID_STEP;
    // Titanic harbor & industrial pier live along the south waterfront (bz >= 0)
    if (bz >= 0) {
      for (let i = 0; i < titanicHarbor.surfaceOccluders.length; i++) {
        out.push(titanicHarbor.surfaceOccluders[i]);
      }
      for (let i = 0; i < industrialPier.surfaceOccluders.length; i++) {
        out.push(industrialPier.surfaceOccluders[i]);
      }
    }
    if (wz < -6860.0) {
      for (let i = 0; i < skiChalet.surfaceOccluders.length; i++) {
        out.push(skiChalet.surfaceOccluders[i]);
      }
    }
    if (
      wx >= SALVAGE_CLEAR_MIN_X - 80 &&
      wx <= SALVAGE_CLEAR_MAX_X + 80 &&
      wz >= SALVAGE_CLEAR_MIN_Z - 80 &&
      wz <= SALVAGE_CLEAR_MAX_Z + 80
    ) {
      for (let i = 0; i < salvageMarket.surfaceOccluders.length; i++) {
        out.push(salvageMarket.surfaceOccluders[i]);
      }
    }
    if (
      wx >= SCIENCE_BASE_CLEAR_MIN_X - 80 &&
      wx <= SCIENCE_BASE_CLEAR_MAX_X + 80 &&
      wz >= SCIENCE_BASE_CLEAR_MIN_Z - 80 &&
      wz <= SCIENCE_BASE_CLEAR_MAX_Z + 80
    ) {
      for (let i = 0; i < scienceInstallation.surfaceOccluders.length; i++) {
        out.push(scienceInstallation.surfaceOccluders[i]);
      }
    }
  };

  // Re-bake vehicle headlight shadow volumes against the local 3x3 neighborhood of loaded surface
  // occluders (headlight range is 24m, so blocks >= 2 steps away can never intersect) within a per-frame budget.
  const bakePendingCarHeadlights = (
    maxRigs = Infinity,
    budgetMs?: number,
    startMs = 0
  ): boolean => {
    if (surfaceOccludersDirty) return false;
    let bakedCount = 0;
    const isBudgeted = budgetMs !== undefined && budgetMs > 0;
    for (const rec of activeBlocks.values()) {
      if (!rec.carHeadlights || rec.carHeadlights.length === 0) continue;
      let neighborMask = 0;
      let bit = 1;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nb = activeBlocks.get(`${rec.bx + dx},${rec.bz + dz}`);
          if (nb && !nb.blueOnly) {
            neighborMask |= bit;
          }
          bit <<= 1;
        }
      }
      const neighborKey = String(neighborMask);

      let hasPendingRig = false;
      for (let i = 0; i < rec.carHeadlights.length; i++) {
        if (rec.carHeadlights[i].bakedNeighborKey !== neighborKey) {
          hasPendingRig = true;
          break;
        }
      }
      if (!hasPendingRig) continue;

      // Build compact 3x3 neighborhood occluder pool once for this block
      carHeadlightOccScratch.length = 0;
      let selfBlockStart = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nb = activeBlocks.get(`${rec.bx + dx},${rec.bz + dz}`);
          if (!nb || nb.blueOnly) continue;
          if (nb === rec) {
            selfBlockStart = carHeadlightOccScratch.length;
          }
          if (nb.surfaceOccluders) {
            for (let oi = 0; oi < nb.surfaceOccluders.length; oi++) {
              carHeadlightOccScratch.push(nb.surfaceOccluders[oi]);
            }
          }
          if (cargoShipsVisible && nb.cargoShipOccluders) {
            for (let oi = 0; oi < nb.cargoShipOccluders.length; oi++) {
              carHeadlightOccScratch.push(nb.cargoShipOccluders[oi]);
            }
          }
        }
      }
      appendNearbyLandmarkOccluders(rec.bx, rec.bz, carHeadlightOccScratch);

      for (let i = 0; i < rec.carHeadlights.length; i++) {
        const rig = rec.carHeadlights[i];
        if (rig.bakedNeighborKey === neighborKey) continue;
        if (
          bakedCount >= maxRigs ||
          (isBudgeted && bakedCount > 0 && performance.now() - startMs >= budgetMs!)
        ) {
          return false;
        }
        const exStart =
          rig.selfOccluderStart !== undefined ? selfBlockStart + rig.selfOccluderStart : -1;
        const exEnd =
          rig.selfOccluderEnd !== undefined ? selfBlockStart + rig.selfOccluderEnd : exStart;
        rig.light.staticShadowGeometry?.dispose();
        rig.light.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          carHeadlightOccScratch,
          rig.light,
          rig.light.range + 10,
          exStart,
          exEnd
        );
        rig.bakedNeighborKey = neighborKey;
        bakedCount++;
      }
    }
    return true;
  };

  const rebuildCaches = (deferSurfaceWork = blueTunnelOnlyMode) => {
    cachedBlocks.length = 0;
    cachedArtifacts.length = 0;
    cachedSubwayZones.length = 0;
    cachedGardens.length = 0;
    cachedLightAnchors.length = 0;
    cachedSkyObstacles.length = 0;
    cachedOpenPlazas.length = 0;
    cachedUndergroundOccluders.length = 0;
    cachedCarRigs.length = 0;
    cachedParkedCars.length = 0;
    if (!deferSurfaceWork) {
      for (let i = 0; i < titanicHarbor.skyObstacles.length; i++) {
        cachedSkyObstacles.push(titanicHarbor.skyObstacles[i]);
      }
      for (let i = 0; i < industrialPier.skyObstacles.length; i++) {
        cachedSkyObstacles.push(industrialPier.skyObstacles[i]);
      }
      for (let i = 0; i < skiChalet.skyObstacles.length; i++) {
        cachedSkyObstacles.push(skiChalet.skyObstacles[i]);
      }
      for (let i = 0; i < salvageMarket.skyObstacles.length; i++) {
        cachedSkyObstacles.push(salvageMarket.skyObstacles[i]);
      }
      for (let i = 0; i < scienceInstallation.skyObstacles.length; i++) {
        cachedSkyObstacles.push(scienceInstallation.skyObstacles[i]);
      }
      for (let i = 0; i < empireLandmark.skyObstacles.length; i++) {
        cachedSkyObstacles.push(empireLandmark.skyObstacles[i]);
      }
      for (let i = 0; i < CHATSWORTH_SKY_OBSTACLES.length; i++) {
        cachedSkyObstacles.push(CHATSWORTH_SKY_OBSTACLES[i]);
      }
      for (let i = 0; i < titanicHarbor.lightAnchors.length; i++) {
        cachedLightAnchors.push(titanicHarbor.lightAnchors[i]);
      }
      for (let i = 0; i < industrialPier.lightAnchors.length; i++) {
        cachedLightAnchors.push(industrialPier.lightAnchors[i]);
      }
      for (let i = 0; i < skiChalet.lightAnchors.length; i++) {
        cachedLightAnchors.push(skiChalet.lightAnchors[i]);
      }
      for (let i = 0; i < salvageMarket.lightAnchors.length; i++) {
        cachedLightAnchors.push(salvageMarket.lightAnchors[i]);
      }
      for (let i = 0; i < scienceInstallation.lightAnchors.length; i++) {
        cachedLightAnchors.push(scienceInstallation.lightAnchors[i]);
      }
    }
    if (deferSurfaceWork) {
      surfaceOccludersDirty = true;
    } else {
      rebuildSurfaceOccluders();
    }
    for (const rec of activeBlocks.values()) {
      cachedBlocks.push(rec);
      if (!deferSurfaceWork) {
        if (rec.kind === 'plaza' || rec.kind === 'garden') {
          cachedOpenPlazas.push({ x: rec.bx * GRID_STEP, z: rec.bz * GRID_STEP });
        }
        if (rec.romanGarden) {
          cachedGardens.push(rec.romanGarden);
        }
        for (let i = 0; i < rec.skyObstacles.length; i++) {
          cachedSkyObstacles.push(rec.skyObstacles[i]);
        }
        for (let i = 0; i < rec.artifacts.length; i++) {
          cachedArtifacts.push(rec.artifacts[i]);
        }
        if (rec.carHeadlights) {
          for (let i = 0; i < rec.carHeadlights.length; i++) {
            cachedCarRigs.push(rec.carHeadlights[i]);
          }
        }
        if (rec.parkedCar) {
          cachedParkedCars.push(rec.parkedCar);
        }
        if (rec.parkedCars) {
          for (let pi = 0; pi < rec.parkedCars.length; pi++) {
            cachedParkedCars.push(rec.parkedCars[pi]);
          }
        }
      }
      if (rec.subwayStation) {
        cachedSubwayZones.push(rec.subwayStation);
      }
      for (let i = 0; i < rec.lightAnchors.length; i++) {
        cachedLightAnchors.push(rec.lightAnchors[i]);
      }
      if (rec.undergroundOccluders) {
        for (let i = 0; i < rec.undergroundOccluders.length; i++) {
          cachedUndergroundOccluders.push(rec.undergroundOccluders[i]);
        }
      }
    }

    carHeadlightsDirty = true;
  };

  function classifyBlockKind(
    bx: number,
    bz: number
  ): CityBlockKind {
    return classifyBlockKindShared(seed, bx, bz);
  }

  function isGardenBlock(bx: number, bz: number): boolean {
    return isGardenBlockShared(seed, bx, bz);
  }

  function isPlazaBlock(bx: number, bz: number): boolean {
    return isPlazaBlockShared(seed, bx, bz);
  }

  const mountainValleyFloorMat = builderCtx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c5b55,
      map: mats.countryTextures.gravelPath.map,
      bumpMap: mats.countryTextures.gravelPath.bumpMap,
      bumpScale: 0.04,
      roughness: 0.94,
      metalness: 0.03,
    })
  );

  function buildMountainBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    key: string
  ): CityBlockRecord {
    const group = new THREE.Group();
    group.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    group.add(surfaceGroup);

    const isRailApproach = isWestRailCorridorBlock(bx, bz) && bz >= -102;
    if (isRailApproach) {
      // Flat crushed-gravel valley floor trimmed cleanly to the Silver Zephyr cutting, Sector 100 mountain foot,
      // and portal mouth (never extending behind the tunnel portal or poking through rising canyon flanks!)
      const addTrimmedFloor = (minWx: number, maxWx: number, minWz: number, maxWz: number) => {
        const w = maxWx - minWx;
        const d = maxWz - minWz;
        if (w <= 0.1 || d <= 0.1) return;
        const floorGeo = new THREE.PlaneGeometry(w, d);
        floorGeo.rotateX(-Math.PI / 2);
        const uv = floorGeo.attributes.uv;
        const uRep = w / 5.0;
        const vRep = d / 5.0;
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, uv.getX(i) * uRep, uv.getY(i) * vRep);
        }
        const floorMesh = new THREE.Mesh(floorGeo, mountainValleyFloorMat);
        floorMesh.position.set((minWx + maxWx) * 0.5 - cx, 0.0, (minWz + maxWz) * 0.5 - cz);
        floorMesh.receiveShadow = true;
        surfaceGroup.add(floorMesh);
      };

      const bMinX = cx - GRID_STEP * 0.5;
      const bMaxX = cx + GRID_STEP * 0.5;
      const bMinZ = cz - GRID_STEP * 0.5;
      const bMaxZ = cz + GRID_STEP * 0.5;

      if (bz === -102) {
        // Tunnel portal block (z in [-7175, -7105]): gravel floor covers only the open canyon south of portalZ (-7130)
        // plus a narrow trackbed floor strip strictly inside the lined dark tunnel bore
        const canyonMinX = Math.max(bMinX, WEST_RAIL_X - 24.0);
        const canyonMaxX = Math.min(bMaxX, WEST_RAIL_X + 24.0);
        addTrimmedFloor(canyonMinX, canyonMaxX, WEST_RAIL_TUNNEL_PORTAL_Z - 1.5, bMaxZ);
        const boreMinX = Math.max(bMinX, WEST_RAIL_X - 4.4);
        const boreMaxX = Math.min(bMaxX, WEST_RAIL_X + 4.4);
        addTrimmedFloor(boreMinX, boreMaxX, WEST_RAIL_TUNNEL_PORTAL_Z - 90.0, WEST_RAIL_TUNNEL_PORTAL_Z - 1.5);
      } else if (bz === -101) {
        // Canyon approach block (z in [-7105, -7035]): trim cleanly inside the rising canyon flanks
        const canyonMinX = Math.max(bMinX, WEST_RAIL_X - 25.0);
        const canyonMaxX = Math.min(bMaxX, WEST_RAIL_X + 25.0);
        addTrimmedFloor(canyonMinX, canyonMaxX, bMinZ, bMaxZ);
      } else {
        // Sector 100 mountain foot & cableway base station apron (bz === -100)
        addTrimmedFloor(bMinX, bMaxX, bMinZ, bMaxZ);
      }
    }

    const rec: CityBlockRecord = {
      key,
      bx,
      bz,
      kind: 'mountain',
      name: 'Northern Mountains',
      group,
      surfaceGroup,
      boundingBox: new THREE.Box3(
        new THREE.Vector3(cx - GRID_STEP * 0.5, -4, cz - GRID_STEP * 0.5),
        new THREE.Vector3(cx + GRID_STEP * 0.5, 16, cz + GRID_STEP * 0.5)
      ),
      colliders: [],
      skyObstacles: [],
      artifacts: [],
      lightAnchors: [],
      surfaceOccluders: [],
      undergroundOccluders: [],
    };
    if (isWestRailCorridorBlock(bx, bz)) {
      westRailTrack.attachWestRailInfrastructure(rec);
    }
    return rec;
  }

  function createBlock(bx: number, bz: number): CityBlockRecord {
    const key = `${bx},${bz}`;
    const rng = mulberry32(hashCoords(seed, bx, bz));
    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;

    const kind = classifyBlockKind(bx, bz);
    if (kind === 'ocean') {
      const rec = buildOceanBlock(bx, bz, cx, cz, key);
      if (isYellowMonorailBlock(bx, bz)) {
        yellowMonorail.attachYellowMonorailViaduct(rec, kind, rng);
      }
      return rec;
    }

    if (kind === 'mountain') {
      return buildMountainBlock(bx, bz, cx, cz, key);
    }

    if (kind === 'river') {
      const rec = riverBlock.buildRiverBlock(bx, bz, cx, cz, rng, key);
      if (isDiagonalRedLineTunnel(bx, bz)) {
        attachDiagonalRedLineTunnel(rec, rng, false);
      }
      if (hasBlueTunnelAtBlock(bx, bz)) {
        blueLineBuilder.attachBlueLineTunnel(rec, rng);
      }
      if (isYellowMonorailBlock(bx, bz)) {
        yellowMonorail.attachYellowMonorailViaduct(rec, kind, rng);
      }
      streetcarTrack.attachStreetcarInfrastructure(rec);
      return rec;
    }

    if (kind === 'waterfront') {
      const hasSouthSubwayEntry =
        bx % 2 === 0 &&
        !isGreenYardBlock(bx, bz - 1) &&
        !isRiverBlock(bx, bz - 1) &&
        isGreenLineSubwayBlock(bx, bz - 1);
      const rec = buildWaterfrontTerminalBlock(
        bx,
        bz,
        cx,
        cz,
        rng,
        key,
        hasSouthSubwayEntry
      );
      if (rec.beachWaterMesh) {
        rec.beachWaterMesh.material = getActiveOceanMaterial();
      }
      if (hasSouthSubwayEntry) {
        attachSouthSubwayEntrance(rec, rng);
      }
      if (isDiagonalRedLineTerminusStub(bx, bz)) {
        redLineLoop.attachRedLineHarbourfrontLoop(rec, rng);
      }
      if (isYellowMonorailBlock(bx, bz)) {
        yellowMonorail.attachYellowMonorailViaduct(rec, kind, rng);
      }
      streetcarTrack.attachStreetcarInfrastructure(rec);
      return rec;
    }

    if (kind === 'union') {
      const rec = buildUnionStationBlock(bx, bz, cx, cz, rng, key);
      if (hasBlueTunnelAtBlock(bx, bz)) {
        blueLineBuilder.attachBlueLineTunnel(rec, rng);
      }
      rec.hasBlueTunnel = true;
      rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -27);
      streetcarTrack.attachStreetcarInfrastructure(rec);
      return rec;
    }

    if (kind === 'west_terminal') {
      const rec = westTerminal.buildWestTerminalBlock(bx, bz, cx, cz, rng, key);
      attachEastWestSubwayTunnel(rec, rng);
      if (hasBlueTunnelAtBlock(bx, bz)) {
        blueLineBuilder.attachBlueLineTunnel(rec, rng);
      }
      westRailTrack.attachWestRailInfrastructure(rec);
      streetcarTrack.attachStreetcarInfrastructure(rec);
      return rec;
    }

    if (kind === 'green_yard') {
      const rec = greenYard.buildGreenYardBlock(bx, bz, cx, cz, rng, key);
      streetcarTrack.attachStreetcarInfrastructure(rec);
      return rec;
    }

    if (kind === 'red_yard') {
      const rec = buildRedLineYardBlock(bx, bz, cx, cz, rng, key);
      streetcarTrack.attachStreetcarInfrastructure(rec);
      return rec;
    }

    // Consume first roll on random blocks to keep downstream building RNG sequences consistent
    const isFixedBlock =
      (bx === 0 && bz === -1) ||
      (bx === 0 && bz === 0) ||
      (bx === -1 && bz === 0) ||
      (bx === 1 && bz === 0) ||
      (bx === 1 && bz === -1) ||
      (bx === 2 && bz === -1) ||
      (bx === 2 && bz === 0) ||
      isBotanicalBlock(bx, bz) ||
      isEmpireBlock(bx, bz) ||
      isChatsworthComplexBlock(bx, bz) ||
      isIndustrialComplexBlock(bx, bz) ||
      isIndustrialYardBlock(bx, bz);
    if (!isFixedBlock) {
      rng();
    }

    const isSubwayGrid = bx % 2 === 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz);
    const isEWTrackBlock = bx % 2 !== 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz);
    const isNSConnector =
      bx % 2 === 0 &&
      bz % 2 !== 0 &&
      !isRiverBlock(bx, bz - 1) &&
      !isRiverBlock(bx, bz + 1) &&
      isGreenLineSubwayBlock(bx, bz - 1) &&
      isGreenLineSubwayBlock(bx, bz + 1);
    const hasSouthSubwayEntry =
      bx % 2 === 0 &&
      (bz - 1) % 2 === 0 &&
      !isGreenYardBlock(bx, bz - 1) &&
      !isRiverBlock(bx, bz - 1) &&
      isGreenLineSubwayBlock(bx, bz - 1);

    if (kind === 'garden') {
      const north = isGardenBlock(bx, bz - 1);
      const south = isGardenBlock(bx, bz + 1);
      const east = isGardenBlock(bx + 1, bz);
      const west = isGardenBlock(bx - 1, bz);
      const neighbors: RomanGardenNeighbors = {
        north,
        south,
        east,
        west,
        nw: north && west && isGardenBlock(bx - 1, bz - 1),
        ne: north && east && isGardenBlock(bx + 1, bz - 1),
        sw: south && west && isGardenBlock(bx - 1, bz + 1),
        se: south && east && isGardenBlock(bx + 1, bz + 1),
      };
      const rec = buildRomanGardenBlock(
        bx,
        bz,
        cx,
        cz,
        rng,
        key,
        isEWTrackBlock || isSubwayGrid,
        isNSConnector,
        hasSouthSubwayEntry,
        neighbors,
        isSubwayGrid
      );
      if (isDiagonalRedLineTunnel(bx, bz)) {
        attachDiagonalRedLineTunnel(rec, rng, false);
      }
      if (isBlueLineStationBlock(bx, bz)) {
        blueLineBuilder.attachBlueLineStation(rec, rng);
      }
      if (hasBlueTunnelAtBlock(bx, bz)) {
        blueLineBuilder.attachBlueLineTunnel(rec, rng);
      }
      if (isYellowMonorailBlock(bx, bz)) {
        yellowMonorail.attachYellowMonorailViaduct(rec, kind, rng);
      }
      if (isWestRailCorridorBlock(bx, bz)) {
        westRailTrack.attachWestRailInfrastructure(rec);
      }
      streetcarTrack.attachStreetcarInfrastructure(rec);
      return rec;
    }

    const buildPlazaWithNeighbors = (): CityBlockRecord => {
      const north = isPlazaBlock(bx, bz - 1);
      const south = isPlazaBlock(bx, bz + 1);
      const east = isPlazaBlock(bx + 1, bz);
      const west = isPlazaBlock(bx - 1, bz);
      const plazaNeighbors: PlazaNeighbors = {
        north,
        south,
        east,
        west,
        nw: north && west && isPlazaBlock(bx - 1, bz - 1),
        ne: north && east && isPlazaBlock(bx + 1, bz - 1),
        sw: south && west && isPlazaBlock(bx - 1, bz + 1),
        se: south && east && isPlazaBlock(bx + 1, bz + 1),
      };
      return buildPlazaBlock(
        bx,
        bz,
        cx,
        cz,
        rng,
        key,
        isSubwayGrid,
        hasSouthSubwayEntry,
        plazaNeighbors
      );
    };

    const rec =
      kind === 'botanical'
        ? buildBotanicalBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry)
        : kind === 'empire'
        ? buildEmpireBlock(bx, bz, cx, cz, rng, key)
        : kind === 'chatsworth'
        ? buildChatsworthBlock(bx, bz, cx, cz, rng, key, hasSouthSubwayEntry)
        : kind === 'industrial' || kind === 'industrial_yard'
        ? buildIndustrialBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry)
        : kind === 'hotel'
        ? buildHotelBlock(bx, bz, cx, cz, rng, key, hasSouthSubwayEntry)
        : kind === 'plaza'
        ? buildPlazaWithNeighbors()
        : kind === 'storefront'
        ? buildStorefrontBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry)
        : kind === 'brownstone'
        ? buildBrownstoneBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry)
        : kind === 'small_house'
        ? buildSmallHouseBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry)
        : kind === 'park'
        ? buildParkBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry)
        : kind === 'village'
        ? buildVillageBlock(bx, bz, cx, cz, rng, key)
        : kind === 'farm'
        ? buildFarmBlock(bx, bz, cx, cz, rng, key)
        : kind === 'scrub_grass'
        ? buildScrubGrassBlock(bx, bz, cx, cz, rng, key)
        : kind === 'rocky_dirt'
        ? buildRockyDirtBlock(bx, bz, cx, cz, rng, key)
        : kind === 'rock_formation'
        ? buildRockFormationBlock(bx, bz, cx, cz, rng, key)
        : buildDistrictBlock(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry);

    if (isEWTrackBlock) {
      attachEastWestSubwayTunnel(rec, rng);
    }
    if (isGreenLineTerminusLoop(bx, bz)) {
      attachEastWestTerminusLoop(rec, rng);
    }
    if (isNSConnector) {
      attachNorthSouthTransferCorridor(rec, rng);
    }
    if (hasSouthSubwayEntry) {
      attachSouthSubwayEntrance(rec, rng);
    }
    if (isDiagonalRedLineTunnel(bx, bz)) {
      attachDiagonalRedLineTunnel(rec, rng, false);
    }
    if (isRedLineCurvedTunnelBlock(bx, bz)) {
      attachRedLineCurvedTunnel(rec, rng);
    }
    if (rec.subwayStation?.hasDiagonalLowerLevel) {
      rec.hasDiagonalTunnel = true;
      rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -20);
      rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 44);
      rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 44);
      rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 44);
      rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 44);
    }
    if (isBlueLineStationBlock(bx, bz)) {
      blueLineBuilder.attachBlueLineStation(rec, rng);
    }
    if (hasBlueTunnelAtBlock(bx, bz)) {
      blueLineBuilder.attachBlueLineTunnel(rec, rng);
    }
    if (isYellowMonorailBlock(bx, bz)) {
      yellowMonorail.attachYellowMonorailViaduct(rec, kind, rng);
    }
    if (isWestRailCorridorBlock(bx, bz)) {
      westRailTrack.attachWestRailInfrastructure(rec);
    }
    riverBlock.attachOwnedBridgesToBlock(rec, rng);
    streetcarTrack.attachStreetcarInfrastructure(rec);
    return rec;
  }

  function createBlueOnlyBlock(bx: number, bz: number): CityBlockRecord {
    const key = `${bx},${bz}`;
    const rng = mulberry32(hashCoords(seed, bx, bz));
    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;
    const isUnion = bx === 0 && bz === 0;
    const blueSpec = isUnion ? undefined : getBlueLineStationAtBlock(bx, bz);

    const group = new THREE.Group();
    group.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    surfaceGroup.visible = false;
    group.add(surfaceGroup);
    const undergroundGroup = new THREE.Group();
    undergroundGroup.visible = false;
    group.add(undergroundGroup);

    const rec: CityBlockRecord = {
      key,
      bx,
      bz,
      kind: isUnion ? 'union' : classifyBlockKind(bx, bz),
      name: isUnion ? 'Union Station' : (blueSpec?.name ?? 'Blue Line Tunnel'),
      group,
      surfaceGroup,
      undergroundGroup,
      boundingBox: new THREE.Box3(
        new THREE.Vector3(cx - 46, -27, cz - 46),
        new THREE.Vector3(cx + 46, -11, cz + 46)
      ),
      colliders: [],
      skyObstacles: [],
      artifacts: [],
      lightAnchors: [],
      surfaceOccluders: [],
      undergroundOccluders: [],
      tunnelLights: [],
      hasBlueTunnel: true,
      blueOnly: true,
    };

    if (isUnion) {
      blueLineBuilder.buildUnionBlueVault(
        0,
        0,
        undergroundGroup,
        rec.colliders,
        rec.lightAnchors,
        rec.tunnelLights!,
        rec.undergroundOccluders!
      );
      // Lightweight ceiling cap above the Red Island transfer pit so looking straight up from
      // Union's Blue platform never sees void before climbing Flight 2 upgrades (0,0) to full.
      const pitCap = new THREE.Mesh(
        new THREE.BoxGeometry(14, 0.3, 14),
        mats.sootConcrete
      );
      pitCap.position.set(5, -11.4, 5);
      pitCap.receiveShadow = true;
      undergroundGroup.add(pitCap);
    } else if (blueSpec) {
      blueLineBuilder.attachBlueLineStation(rec, rng);
    }

    if (hasBlueTunnelAtBlock(bx, bz)) {
      blueLineBuilder.attachBlueLineTunnel(rec, rng);
    }

    return rec;
  }

  function disposeBlockRecord(record: CityBlockRecord): void {
    record.deferredInteriorSteps = undefined;
    record.deferredInteriorCursor = undefined;
    streetProps.peopleShatter.unregisterBlock(record.bx, record.bz);
    rootGroup.remove(record.group);
    if (record.shadowVolumeMesh) {
      shadowVolumeRoot.remove(record.shadowVolumeMesh);
      record.shadowVolumeMesh.geometry.dispose();
    }
    if (record.monorailShadowMesh) {
      shadowVolumeRoot.remove(record.monorailShadowMesh);
      record.monorailShadowMesh.geometry.dispose();
    }
    if (record.streetcarShadowMesh) {
      shadowVolumeRoot.remove(record.streetcarShadowMesh);
      record.streetcarShadowMesh.geometry.dispose();
    }
    if (record.westRailShadowMesh) {
      shadowVolumeRoot.remove(record.westRailShadowMesh);
      record.westRailShadowMesh.geometry.dispose();
    }
    if (record.cargoShipShadowMesh) {
      shadowVolumeRoot.remove(record.cargoShipShadowMesh);
      record.cargoShipShadowMesh.geometry.dispose();
    }
    if (record.hotelInteriorShadowMesh) {
      shadowVolumeRoot.remove(record.hotelInteriorShadowMesh);
      record.hotelInteriorShadowMesh.geometry.dispose();
    }
    if (record.hotelInterior?.interiorLights) {
      for (let i = 0; i < record.hotelInterior.interiorLights.length; i++) {
        record.hotelInterior.interiorLights[i].staticShadowGeometry?.dispose();
      }
    }
    if (record.carHeadlights) {
      for (let i = 0; i < record.carHeadlights.length; i++) {
        record.carHeadlights[i].light.staticShadowGeometry?.dispose();
      }
    }
    if (record.subwayStation?.undergroundLights) {
      for (let i = 0; i < record.subwayStation.undergroundLights.length; i++) {
        record.subwayStation.undergroundLights[i].staticShadowGeometry?.dispose();
      }
    }
    if (record.blueStation?.undergroundLights) {
      for (let i = 0; i < record.blueStation.undergroundLights.length; i++) {
        record.blueStation.undergroundLights[i].staticShadowGeometry?.dispose();
      }
    }
    if (record.tunnelLights) {
      for (let i = 0; i < record.tunnelLights.length; i++) {
        record.tunnelLights[i].staticShadowGeometry?.dispose();
      }
    }
    if (record.monorailStation?.stationLights) {
      for (let i = 0; i < record.monorailStation.stationLights.length; i++) {
        record.monorailStation.stationLights[i].staticShadowGeometry?.dispose();
      }
    }
    if (record.greenYardLights) {
      for (let i = 0; i < record.greenYardLights.length; i++) {
        record.greenYardLights[i].staticShadowGeometry?.dispose();
      }
    }
    record.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh || (obj as THREE.Points).isPoints) {
        const renderable = obj as THREE.Mesh | THREE.Points;
        if (!builderCtx.sharedGeos.has(renderable.geometry)) {
          renderable.geometry.dispose();
        }
      }
    });
  }

  // Generators assign a nominal footprint box, but many blocks own geometry
  // that protrudes past it (streetcar wires and poles, monorail viaducts,
  // lampposts, awnings, piers). Frustum culling tests only this box, so union
  // the real content bounds in; otherwise such geometry vanishes when the
  // camera looks slightly away from the block's footprint.
  const contentBounds = new THREE.Box3();
  function expandBlockBoundsToContents(rec: CityBlockRecord) {
    // The group is not parented yet, so its world matrix is its local one.
    rec.group.updateMatrixWorld(true);
    contentBounds.makeEmpty();
    contentBounds.setFromObject(rec.group);
    if (!contentBounds.isEmpty()) {
      rec.boundingBox.union(contentBounds.expandByScalar(0.5));
    }
  }

  const RADIUS = 3; // 7x7 = 49 blocks (490m x 490m active world, streaming beyond 206m fade rim)
  const LOD_RADIUS = RADIUS + CITY_LOD_EXTRA_BLOCKS; // +4 blocks beyond the current fog cutoff (7-block radius, 486m)
  const LOD_IN_START = CITY_FADE_START + (CITY_FADE_END - CITY_FADE_START) * 0.58;
  const LOD_MIN_DIST_CUTOFF_SQ = (CITY_LOD_FADE_END + 16) * (CITY_LOD_FADE_END + 16);

  const FLIGHT_LOD_CHUNK_SIZE = 5; // 5x5 blocks = 350m x 350m per merged super-chunk draw call
  const FLIGHT_LOD_LOAD_RADIUS = FLIGHT_LOD_RADIUS_BLOCKS + 1; // 31 blocks guarantees full 30-block circle
  const FLIGHT_LOD_LOAD_RADIUS_SQ = FLIGHT_LOD_LOAD_RADIUS * FLIGHT_LOD_LOAD_RADIUS;
  const FLIGHT_LOD_KEEP_RADIUS = FLIGHT_LOD_RADIUS_BLOCKS + FLIGHT_LOD_CHUNK_SIZE; // 35-block eviction hysteresis
  const FLIGHT_LOD_KEEP_RADIUS_SQ = FLIGHT_LOD_KEEP_RADIUS * FLIGHT_LOD_KEEP_RADIUS;
  const flightPendingScratch: Array<{ cx: number; cz: number; key: string; sortDistSq: number }> = [];

  const disposeFlightLodChunks = () => {
    for (const entry of flightLodChunks.values()) {
      if (entry.rec) {
        flightLodRootGroup.remove(entry.rec.mesh);
        entry.rec.mesh.geometry.dispose();
      }
    }
    flightLodChunks.clear();
    cachedFlightLodChunks.length = 0;
    flightLodRootGroup.visible = false;
    lastFlightStreamBx = Number.NaN;
    lastFlightStreamBz = Number.NaN;
    flightChunksComplete = false;
  };

  const setFlightLodMode = (active: boolean) => {
    if (flightLodMode === active) return;
    flightLodMode = active;
    if (!active) {
      disposeFlightLodChunks();
      lastGroundStreamBx = Number.NaN;
      lastGroundStreamBz = Number.NaN;
      groundStreamComplete = false;
    } else {
      lastFlightStreamBx = Number.NaN;
      lastFlightStreamBz = Number.NaN;
      flightChunksComplete = false;
    }
  };

  const isFlightLodMode = (): boolean => flightLodMode;

  const updateFlightLod = (playerX: number, playerZ: number, maxChunksPerFrame = 6) => {
    if (!flightLodMode) return;
    const centerBx = Math.round(playerX / GRID_STEP);
    const centerBz = Math.round(playerZ / GRID_STEP);

    if (
      flightChunksComplete &&
      centerBx === lastFlightStreamBx &&
      centerBz === lastFlightStreamBz
    ) {
      return;
    }
    lastFlightStreamBx = centerBx;
    lastFlightStreamBz = centerBz;

    const minCx = Math.floor((centerBx - FLIGHT_LOD_LOAD_RADIUS) / FLIGHT_LOD_CHUNK_SIZE);
    const maxCx = Math.floor((centerBx + FLIGHT_LOD_LOAD_RADIUS) / FLIGHT_LOD_CHUNK_SIZE);
    const minCz = Math.floor((centerBz - FLIGHT_LOD_LOAD_RADIUS) / FLIGHT_LOD_CHUNK_SIZE);
    const maxCz = Math.floor((centerBz + FLIGHT_LOD_LOAD_RADIUS) / FLIGHT_LOD_CHUNK_SIZE);

    flightPendingScratch.length = 0;
    for (let cz = minCz; cz <= maxCz; cz++) {
      const minBz = cz * FLIGHT_LOD_CHUNK_SIZE;
      const maxBz = minBz + FLIGHT_LOD_CHUNK_SIZE - 1;
      const nearDz = centerBz < minBz ? minBz - centerBz : centerBz > maxBz ? centerBz - maxBz : 0;
      const nearDzSq = nearDz * nearDz;
      if (nearDzSq > FLIGHT_LOD_LOAD_RADIUS_SQ) continue;
      const midDz = minBz + FLIGHT_LOD_CHUNK_SIZE * 0.5 - centerBz;

      for (let cx = minCx; cx <= maxCx; cx++) {
        const minBx = cx * FLIGHT_LOD_CHUNK_SIZE;
        const maxBx = minBx + FLIGHT_LOD_CHUNK_SIZE - 1;
        const nearDx = centerBx < minBx ? minBx - centerBx : centerBx > maxBx ? centerBx - maxBx : 0;
        if (nearDx * nearDx + nearDzSq > FLIGHT_LOD_LOAD_RADIUS_SQ) continue;

        const key = `${cx},${cz}`;
        if (!flightLodChunks.has(key)) {
          const midDx = minBx + FLIGHT_LOD_CHUNK_SIZE * 0.5 - centerBx;
          flightPendingScratch.push({
            cx,
            cz,
            key,
            sortDistSq: midDx * midDx + midDz * midDz,
          });
        }
      }
    }

    let flightChanged = false;
    if (flightPendingScratch.length > 0) {
      flightPendingScratch.sort((a, b) => a.sortDistSq - b.sortDistSq);
      // Warm up the immediate core on the first frame entering flight, then keep per-frame CPU work <= ~5.5ms
      const isInitialWarmup = cachedFlightLodChunks.length === 0;
      const maxCount = Math.min(
        isInitialWarmup ? Math.max(maxChunksPerFrame, 8) : maxChunksPerFrame,
        flightPendingScratch.length
      );
      const budgetMs = isInitialWarmup ? 16.0 : 5.5;
      const startMs = performance.now();
      const wireOn = mats.isWireframeEnabled();

      let builtCount = 0;
      for (let i = 0; i < maxCount; i++) {
        if (builtCount > 0 && performance.now() - startMs >= budgetMs) {
          break;
        }
        const item = flightPendingScratch[i];
        const rec = blockLod.buildLodSuperChunk(item.cx, item.cz, FLIGHT_LOD_CHUNK_SIZE);
        if (rec) {
          if (wireOn) {
            mats.applyWireframeToObject(rec.mesh, true);
          }
          flightLodRootGroup.add(rec.mesh);
          flightChanged = true;
        }
        flightLodChunks.set(item.key, { cx: item.cx, cz: item.cz, rec });
        builtCount++;
      }
      flightChunksComplete = builtCount >= flightPendingScratch.length;
    } else {
      flightChunksComplete = true;
    }

    // Evict super-chunks well outside the 30-block radius (with 5-block hysteresis)
    for (const [key, entry] of flightLodChunks.entries()) {
      const minBx = entry.cx * FLIGHT_LOD_CHUNK_SIZE;
      const maxBx = minBx + FLIGHT_LOD_CHUNK_SIZE - 1;
      const minBz = entry.cz * FLIGHT_LOD_CHUNK_SIZE;
      const maxBz = minBz + FLIGHT_LOD_CHUNK_SIZE - 1;
      const nearDx = centerBx < minBx ? minBx - centerBx : centerBx > maxBx ? centerBx - maxBx : 0;
      const nearDz = centerBz < minBz ? minBz - centerBz : centerBz > maxBz ? centerBz - maxBz : 0;
      if (nearDx * nearDx + nearDz * nearDz > FLIGHT_LOD_KEEP_RADIUS_SQ) {
        if (entry.rec) {
          flightLodRootGroup.remove(entry.rec.mesh);
          entry.rec.mesh.geometry.dispose();
          flightChanged = true;
        }
        flightLodChunks.delete(key);
      }
    }

    if (flightChanged) {
      cachedFlightLodChunks.length = 0;
      for (const entry of flightLodChunks.values()) {
        if (entry.rec) {
          cachedFlightLodChunks.push(entry.rec);
        }
      }
    }
  };

  const computeBlueTunnelOnlyMode = (
    playerX: number,
    playerZ: number,
    playerY?: number
  ): boolean => {
    if (flightLodMode || mats.isWireframeEnabled() || playerY === undefined) {
      return false;
    }
    // Blue Line platforms/trains sit at eye Y = -22.28 (trackbed -23.46).
    // Exit as soon as the player starts climbing any Blue Line exit staircase (~2m above platform)
    // so full blocks trickle-load gently across the entire multi-flight climb.
    if (Math.abs(playerX) < 35 && Math.abs(playerZ) < 35) {
      return blueTunnelOnlyMode ? playerY < -20.5 : playerY < -21.2;
    }
    return blueTunnelOnlyMode ? playerY < -20.2 : playerY < -21.0;
  };

  const isBlueTunnelOnlyMode = (): boolean => blueTunnelOnlyMode;
  const isBlueExitRamping = (): boolean => blueExitRampActive;
  const didStreamHeavyWorkThisFrame = (): boolean => lastStreamDidHeavyWork;

  const hasUrgentSurfaceWork = (centerBx: number, centerBz: number): boolean => {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const existing = activeBlocks.get(`${centerBx + dx},${centerBz + dz}`);
        if (!existing || existing.blueOnly) return true;
      }
    }
    const curRec = activeBlocks.get(`${centerBx},${centerBz}`);
    if (
      curRec?.deferredInteriorSteps &&
      (curRec.deferredInteriorCursor ?? 0) < curRec.deferredInteriorSteps.length
    ) {
      return true;
    }
    return false;
  };

  /**
   * Drains incremental interior mesh & perspective-light shadow bake closures for nearby blocks:
   * - `distSq === 0` (player's current block) always completes synchronously so walking/teleporting
   *   into any building immediately has full floors, stairs, colliders, geometry, and lights.
   * - `0 < distSq <= 2` (~70–105 m, well before interiors become visible at 58 m) drains within the
   *   frame budget on frames where no full/LOD blocks were built.
   */
  const drainDeferredInteriors = (
    centerBx: number,
    centerBz: number,
    isBudgeted: boolean,
    allowNearby: boolean,
    budgetMs: number,
    startMs: number,
    wireOn: boolean,
    maxSteps: number
  ): { ranAny: boolean; allNearbyDone: boolean } => {
    deferredInteriorScratch.length = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const distSq = dx * dx + dz * dz;
        if (distSq > 0 && !allowNearby) continue;
        const rec = activeBlocks.get(`${centerBx + dx},${centerBz + dz}`);
        if (!rec?.deferredInteriorSteps) continue;
        const cur = rec.deferredInteriorCursor ?? 0;
        if (cur < rec.deferredInteriorSteps.length) {
          deferredInteriorScratch.push({ rec, distSq });
        }
      }
    }

    if (deferredInteriorScratch.length === 0) {
      let hasAnyRemaining = false;
      if (!allowNearby) {
        for (let dz = -1; dz <= 1 && !hasAnyRemaining; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0) continue;
            const rec = activeBlocks.get(`${centerBx + dx},${centerBz + dz}`);
            if (
              rec?.deferredInteriorSteps &&
              (rec.deferredInteriorCursor ?? 0) < rec.deferredInteriorSteps.length
            ) {
              hasAnyRemaining = true;
              break;
            }
          }
        }
      }
      return { ranAny: false, allNearbyDone: !hasAnyRemaining };
    }

    if (deferredInteriorScratch.length > 1) {
      deferredInteriorScratch.sort((a, b) => a.distSq - b.distSq);
    }

    let ranSteps = 0;
    let allNearbyDone = true;
    for (let i = 0; i < deferredInteriorScratch.length; i++) {
      const { rec, distSq } = deferredInteriorScratch[i];
      const steps = rec.deferredInteriorSteps;
      if (!steps) continue;
      let cursor = rec.deferredInteriorCursor ?? 0;
      let ranForRec = false;
      while (cursor < steps.length) {
        if (
          distSq > 0 &&
          isBudgeted &&
          (ranSteps >= maxSteps ||
            (ranSteps > 0 && performance.now() - startMs >= budgetMs * 0.5))
        ) {
          allNearbyDone = false;
          break;
        }
        const fn = steps[cursor];
        cursor++;
        rec.deferredInteriorCursor = cursor;
        fn();
        ranSteps++;
        ranForRec = true;
      }
      if (ranForRec && wireOn && rec.hotelInteriorGroup) {
        mats.applyWireframeToObject(rec.hotelInteriorGroup, true);
      }
      if (cursor >= steps.length) {
        rec.deferredInteriorSteps = undefined;
        rec.deferredInteriorCursor = undefined;
      } else {
        allNearbyDone = false;
      }
      if (!allNearbyDone && distSq > 0) {
        break;
      }
    }

    if (allNearbyDone && !allowNearby) {
      for (let dz = -1; dz <= 1 && allNearbyDone; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const rec = activeBlocks.get(`${centerBx + dx},${centerBz + dz}`);
          if (
            rec?.deferredInteriorSteps &&
            (rec.deferredInteriorCursor ?? 0) < rec.deferredInteriorSteps.length
          ) {
            allNearbyDone = false;
            break;
          }
        }
      }
    }

    return { ranAny: ranSteps > 0, allNearbyDone };
  };

  const updateAroundPlayer = (
    playerX: number,
    playerZ: number,
    budgetMs?: number,
    playerY?: number
  ) => {
    lastStreamDidHeavyWork = false;
    if (flightLodMode) {
      return;
    }
    const isBudgeted = budgetMs !== undefined && budgetMs > 0;
    const centerBx = Math.round(playerX / GRID_STEP);
    const centerBz = Math.round(playerZ / GRID_STEP);
    const prevBlueOnly = blueTunnelOnlyMode;
    const nextBlueOnly = computeBlueTunnelOnlyMode(playerX, playerZ, playerY);
    if (nextBlueOnly !== prevBlueOnly) {
      blueTunnelOnlyMode = nextBlueOnly;
      lastGroundStreamBx = Number.NaN;
      lastGroundStreamBz = Number.NaN;
      groundStreamComplete = false;
      deferredInteriorsDirty = true;
      surfaceCooldownFrames = 0;
      if (!nextBlueOnly && isBudgeted && playerY !== undefined && playerY < -2.4) {
        // Player just started ascending out of the Blue Line: smoothly pace full-block,
        // LOD1, surface occluder, and parked-car shadow loading across the stairwell climb.
        blueExitRampActive = true;
        blueExitCooldownFrames = 0;
        blueExitNextWorkMs = 0;
        blueExitStartBx = centerBx;
        blueExitStartBz = centerBz;
      } else {
        blueExitRampActive = false;
        blueExitCooldownFrames = 0;
        blueExitNextWorkMs = 0;
      }
    }

    const nowMs = isBudgeted ? performance.now() : 0;
    if (blueExitRampActive) {
      // Only end gentle throttling early on unbudgeted teleports or if the player leaves the
      // station vicinity horizontally (e.g. boarding a Green/Red train). Near street level we
      // smoothly step up cadence instead of abruptly dumping remaining blocks in a single frame.
      if (
        !isBudgeted ||
        Math.abs(centerBx - blueExitStartBx) > 1 ||
        Math.abs(centerBz - blueExitStartBz) > 1
      ) {
        blueExitRampActive = false;
        blueExitCooldownFrames = 0;
        blueExitNextWorkMs = 0;
        groundStreamComplete = false;
      } else if (blueExitCooldownFrames > 0 || nowMs < blueExitNextWorkMs) {
        if (blueExitCooldownFrames > 0) blueExitCooldownFrames--;
        return;
      }
    } else if (isBudgeted && !blueTunnelOnlyMode && surfaceCooldownFrames > 0) {
      // After a heavy outer-ring block build or deferred interior bake, yield a clean frame
      // whenever no immediate 3x3 block or current-block interior is waiting.
      if (!hasUrgentSurfaceWork(centerBx, centerBz)) {
        surfaceCooldownFrames--;
        return;
      }
      surfaceCooldownFrames = 0;
    }

    const cellChanged = centerBx !== lastGroundStreamBx || centerBz !== lastGroundStreamBz;
    if (cellChanged) {
      deferredInteriorsDirty = true;
    }

    if (
      groundStreamComplete &&
      !cellChanged &&
      (blueTunnelOnlyMode || (!surfaceOccludersDirty && !carHeadlightsDirty && !deferredInteriorsDirty))
    ) {
      return;
    }
    lastGroundStreamBx = centerBx;
    lastGroundStreamBz = centerBz;

    const startMs = nowMs;
    const isDeepExitClimb = playerY !== undefined && playerY < -9.0;
    const isMidExitClimb = playerY !== undefined && playerY >= -9.0 && playerY < -3.0;
    const effectiveBudgetMs =
      blueExitRampActive && isBudgeted
        ? Math.min(budgetMs!, isDeepExitClimb ? 1.5 : 2.0)
        : budgetMs;
    const maxFullPerFrame = blueExitRampActive && isBudgeted ? 1 : Infinity;
    const maxLodPerFrame = blueExitRampActive && isBudgeted ? 1 : Infinity;
    const wireOn = mats.isWireframeEnabled();

    groundNeededFullScratch.clear();
    groundNeededLodScratch.clear();
    groundPendingFullScratch.length = 0;
    groundPendingLodScratch.length = 0;

    let changed = false;
    let lodChanged = false;

    if (blueTunnelOnlyMode) {
      // Deep underground on the Blue Line: ONLY the Blue Line tunnel and stations are visible.
      // Never generate surface skyscrapers, hotels, street props, or LOD1 blocks while riding/walking the tunnel!
      // Keep any already-loaded in-range blocks so descending & immediately ascending incurs zero rebuilds;
      // they evict naturally once out of RADIUS as the train moves away.
      for (let dz = -RADIUS; dz <= RADIUS; dz++) {
        for (let dx = -RADIUS; dx <= RADIUS; dx++) {
          const bx = centerBx + dx;
          const bz = centerBz + dz;
          const key = `${bx},${bz}`;
          const existing = activeBlocks.get(key);
          if (existing) {
            groundNeededFullScratch.add(key);
            continue;
          }
          const isBlueBlock =
            (bx === 0 && bz === 0) ||
            isBlueLineStationBlock(bx, bz) ||
            hasBlueTunnelAtBlock(bx, bz);
          if (isBlueBlock) {
            groundNeededFullScratch.add(key);
            groundPendingFullScratch.push({ bx, bz, key, distSq: dx * dx + dz * dz });
          }
        }
      }
    } else {
      for (let dz = -RADIUS; dz <= RADIUS; dz++) {
        for (let dx = -RADIUS; dx <= RADIUS; dx++) {
          const bx = centerBx + dx;
          const bz = centerBz + dz;
          const key = `${bx},${bz}`;
          groundNeededFullScratch.add(key);
          const existing = activeBlocks.get(key);
          if (!existing || existing.blueOnly) {
            groundPendingFullScratch.push({ bx, bz, key, distSq: dx * dx + dz * dz });
          }
        }
      }

      // Keep the full 80-story Empire State Building loaded for 20 blocks (+1 margin for smooth fade-out)
      if (
        Math.hypot(centerBx - EMPIRE_BX, centerBz - EMPIRE_BZ) <=
        EMPIRE_FULL_VISIBLE_BLOCKS + 1
      ) {
        if (!groundNeededFullScratch.has(EMPIRE_BLOCK_KEY)) {
          groundNeededFullScratch.add(EMPIRE_BLOCK_KEY);
          const existingEmpire = activeBlocks.get(EMPIRE_BLOCK_KEY);
          if (!existingEmpire || existingEmpire.blueOnly) {
            const edx = EMPIRE_BX - centerBx;
            const edz = EMPIRE_BZ - centerBz;
            groundPendingFullScratch.push({
              bx: EMPIRE_BX,
              bz: EMPIRE_BZ,
              key: EMPIRE_BLOCK_KEY,
              distSq: edx * edx + edz * edz,
            });
          }
        }
      }

      // Stream dynamic LOD1 large-geometry blocks covering all corner/handoff blocks & +4 blocks past the fog cutoff
      // Skip scanning the 15x15 LOD ring while full blocks are still trickling in during a Blue exit climb.
      const deferLodScan =
        blueExitRampActive &&
        isBudgeted &&
        groundPendingFullScratch.length > 0 &&
        lodBlocks.size === 0;
      if (!deferLodScan) {
        for (let dz = -LOD_RADIUS; dz <= LOD_RADIUS; dz++) {
          for (let dx = -LOD_RADIUS; dx <= LOD_RADIUS; dx++) {
            const adx = Math.abs(dx);
            const adz = Math.abs(dz);
            const minDx = Math.max(0, (adx - 1) * GRID_STEP);
            const minDz = Math.max(0, (adz - 1) * GRID_STEP);
            if (minDx * minDx + minDz * minDz >= LOD_MIN_DIST_CUTOFF_SQ) continue;

            const bx = centerBx + dx;
            const bz = centerBz + dz;
            const key = `${bx},${bz}`;
            groundNeededLodScratch.add(key);
            if (!lodBlocks.has(key)) {
              groundPendingLodScratch.push({ bx, bz, key, distSq: dx * dx + dz * dz });
            }
          }
        }
      }
    }

    let builtFullCount = 0;
    if (groundPendingFullScratch.length > 0) {
      if (isBudgeted && groundPendingFullScratch.length > 1) {
        groundPendingFullScratch.sort((a, b) => a.distSq - b.distSq);
      }
      // On the surface, keep the immediate 3x3 (distSq <= 2) synchronous.
      // Underground, during Blue exit ramp, or in Blue tunnel-only mode, only the immediate
      // block(s) bypass the frame budget so ascending out of a Blue station never freezes a frame.
      const syncDistLimitSq = blueTunnelOnlyMode
        ? 1
        : blueExitRampActive || (playerY !== undefined && playerY < -2.4)
          ? 0
          : 2;
      for (let i = 0; i < groundPendingFullScratch.length; i++) {
        const item = groundPendingFullScratch[i];
        if (
          isBudgeted &&
          item.distSq > syncDistLimitSq &&
          builtFullCount > 0 &&
          (builtFullCount >= maxFullPerFrame ||
            performance.now() - startMs >= effectiveBudgetMs! * 0.55)
        ) {
          break;
        }
        const blockStartMs = blueExitRampActive && isBudgeted ? performance.now() : 0;
        const prevRec = activeBlocks.get(item.key);
        if (prevRec) {
          disposeBlockRecord(prevRec);
          activeBlocks.delete(item.key);
        }
        const rec = blueTunnelOnlyMode
          ? createBlueOnlyBlock(item.bx, item.bz)
          : createBlock(item.bx, item.bz);
        if (rec.deferredInteriorSteps && rec.deferredInteriorSteps.length > 0) {
          deferredInteriorsDirty = true;
        }
        if (wireOn) {
          mats.applyWireframeToObject(rec.group, true);
        }
        expandBlockBoundsToContents(rec);
        activeBlocks.set(item.key, rec);
        rootGroup.add(rec.group);
        changed = true;
        builtFullCount++;
        if (blueExitRampActive && isBudgeted) {
          const finishMs = performance.now();
          const blockBuildMs = finishMs - blockStartMs;
          // Depth-staged ultra-gentle pacing: generous breathing frames & wall-clock spacing
          // while deep on the stairs, smoothly tightening only as the player approaches street level.
          const minFrames = isDeepExitClimb ? 5 : isMidExitClimb ? 3 : 1;
          const maxFrames = isDeepExitClimb ? 14 : isMidExitClimb ? 10 : 5;
          const msPerFrameStep = isDeepExitClimb ? 2.2 : isMidExitClimb ? 3.0 : 5.0;
          const minGapMs = isDeepExitClimb ? 95 : isMidExitClimb ? 65 : 34;
          const maxGapMs = isDeepExitClimb ? 260 : isMidExitClimb ? 180 : 90;
          blueExitCooldownFrames = Math.max(
            minFrames,
            Math.min(maxFrames, Math.ceil(blockBuildMs / msPerFrameStep))
          );
          blueExitNextWorkMs =
            finishMs + Math.max(minGapMs, Math.min(maxGapMs, blockBuildMs * 3.5));
          if (builtFullCount >= maxFullPerFrame) {
            break;
          }
        }
      }
      if (isBudgeted && !blueExitRampActive && builtFullCount > 0) {
        const fullElapsed = performance.now() - startMs;
        if (fullElapsed >= 4.0) {
          lastStreamDidHeavyWork = true;
        }
        if (fullElapsed >= 10.0 && builtFullCount < groundPendingFullScratch.length) {
          surfaceCooldownFrames = 1;
        }
      }
    }

    let builtLodCount = 0;
    const skipLodThisFrame =
      (blueExitRampActive && isBudgeted && groundPendingFullScratch.length > 0) ||
      (isBudgeted && builtFullCount > 0 && performance.now() - startMs >= effectiveBudgetMs!);
    if (!skipLodThisFrame && groundPendingLodScratch.length > 0) {
      if (isBudgeted && groundPendingLodScratch.length > 1) {
        groundPendingLodScratch.sort((a, b) => a.distSq - b.distSq);
      }
      for (let i = 0; i < groundPendingLodScratch.length; i++) {
        if (
          isBudgeted &&
          (builtLodCount >= maxLodPerFrame ||
            ((builtFullCount > 0 || builtLodCount > 0) &&
              performance.now() - startMs >= effectiveBudgetMs!))
        ) {
          break;
        }
        const item = groundPendingLodScratch[i];
        const lodRec = blockLod.buildLodBlock(item.bx, item.bz);
        lodBlocks.set(item.key, lodRec);
        if (lodRec) {
          if (wireOn) {
            mats.applyWireframeToObject(lodRec.mesh, true);
          }
          lodRootGroup.add(lodRec.mesh);
          lodChanged = true;
        }
        builtLodCount++;
      }
      if (blueExitRampActive && isBudgeted && builtLodCount > 0) {
        const finishMs = performance.now();
        blueExitCooldownFrames = Math.max(blueExitCooldownFrames, isDeepExitClimb ? 2 : 1);
        blueExitNextWorkMs = Math.max(
          blueExitNextWorkMs,
          finishMs + (isDeepExitClimb ? 42 : isMidExitClimb ? 32 : 20)
        );
      }
    }

    for (const [key, rec] of activeBlocks.entries()) {
      if (!groundNeededFullScratch.has(key)) {
        disposeBlockRecord(rec);
        activeBlocks.delete(key);
        changed = true;
      }
    }

    if (blueTunnelOnlyMode) {
      // Evict stale surface LOD1 blocks that fall outside LOD_RADIUS without building any new ones
      if (lodBlocks.size > 0) {
        for (const [key, lodRec] of lodBlocks.entries()) {
          let lbx: number;
          let lbz: number;
          if (lodRec) {
            lbx = Math.round((lodRec.boundingBox.min.x + lodRec.boundingBox.max.x) * 0.5 / GRID_STEP);
            lbz = Math.round((lodRec.boundingBox.min.z + lodRec.boundingBox.max.z) * 0.5 / GRID_STEP);
          } else {
            const comma = key.indexOf(',');
            lbx = Number(key.slice(0, comma));
            lbz = Number(key.slice(comma + 1));
          }
          if (Math.abs(lbx - centerBx) > LOD_RADIUS || Math.abs(lbz - centerBz) > LOD_RADIUS) {
            if (lodRec) {
              lodRootGroup.remove(lodRec.mesh);
              lodRec.mesh.geometry.dispose();
              lodChanged = true;
            }
            lodBlocks.delete(key);
          }
        }
      }
    } else if (groundNeededLodScratch.size > 0) {
      for (const [key, lodRec] of lodBlocks.entries()) {
        if (!groundNeededLodScratch.has(key)) {
          if (lodRec) {
            lodRootGroup.remove(lodRec.mesh);
            lodRec.mesh.geometry.dispose();
            lodChanged = true;
          }
          lodBlocks.delete(key);
        }
      }
    }

    const allFullBuilt = builtFullCount >= groundPendingFullScratch.length;
    const allLodBuilt =
      builtLodCount >= groundPendingLodScratch.length &&
      !(blueExitRampActive && isBudgeted && groundPendingFullScratch.length > 0 && lodBlocks.size === 0);

    if (lodChanged) {
      cachedLodBlocks.length = 0;
      for (const lodRec of lodBlocks.values()) {
        if (lodRec) {
          cachedLodBlocks.push(lodRec);
        }
      }
    }

    const deferSurfaceCaches =
      blueTunnelOnlyMode ||
      (blueExitRampActive &&
        isBudgeted &&
        (playerY === undefined || playerY < -2.4) &&
        !allFullBuilt);
    if (changed) {
      rebuildCaches(deferSurfaceCaches);
    }

    let ranDeferredInterior = false;
    if (!blueTunnelOnlyMode && deferredInteriorsDirty) {
      const isFlyingHigh = playerY !== undefined && playerY > 24.0;
      const allowNearbyDeferred =
        isBudgeted &&
        builtFullCount === 0 &&
        builtLodCount === 0 &&
        !isFlyingHigh &&
        (!blueExitRampActive || allFullBuilt);
      const deferredMaxSteps = blueExitRampActive ? 1 : 4;
      const deferredRes = drainDeferredInteriors(
        centerBx,
        centerBz,
        isBudgeted,
        allowNearbyDeferred,
        effectiveBudgetMs ?? 5.5,
        startMs,
        wireOn,
        deferredMaxSteps
      );
      ranDeferredInterior = deferredRes.ranAny;
      deferredInteriorsDirty = !deferredRes.allNearbyDone;
      if (ranDeferredInterior && isBudgeted) {
        lastStreamDidHeavyWork = true;
        const totalElapsed = performance.now() - startMs;
        if (blueExitRampActive) {
          const finishMs = performance.now();
          blueExitCooldownFrames = Math.max(blueExitCooldownFrames, isDeepExitClimb ? 2 : 1);
          blueExitNextWorkMs = Math.max(
            blueExitNextWorkMs,
            finishMs + (isDeepExitClimb ? 42 : isMidExitClimb ? 30 : 20)
          );
        } else if (totalElapsed >= 9.0 && deferredInteriorsDirty) {
          surfaceCooldownFrames = Math.max(surfaceCooldownFrames, 1);
        }
      }
    }

    if (
      !blueTunnelOnlyMode &&
      (!blueExitRampActive ||
        (allFullBuilt && allLodBuilt) ||
        (playerY !== undefined && playerY >= -2.4))
    ) {
      if (surfaceOccludersDirty) {
        if (!isBudgeted || (builtFullCount === 0 && builtLodCount === 0 && !ranDeferredInterior)) {
          rebuildCaches(false);
          if (blueExitRampActive && isBudgeted) {
            const finishMs = performance.now();
            blueExitCooldownFrames = Math.max(blueExitCooldownFrames, 2);
            blueExitNextWorkMs = Math.max(blueExitNextWorkMs, finishMs + 50);
          }
        }
      } else if (carHeadlightsDirty) {
        if (!isBudgeted) {
          bakePendingCarHeadlights();
          carHeadlightsDirty = false;
        } else if (builtFullCount === 0 && builtLodCount === 0 && !ranDeferredInterior) {
          const hlStart = performance.now();
          const allBaked = bakePendingCarHeadlights(1, effectiveBudgetMs, startMs);
          carHeadlightsDirty = !allBaked;
          if (performance.now() - hlStart >= 3.0) {
            lastStreamDidHeavyWork = true;
          }
          if (blueExitRampActive && !allBaked) {
            const finishMs = performance.now();
            blueExitCooldownFrames = Math.max(blueExitCooldownFrames, isDeepExitClimb ? 2 : 1);
            blueExitNextWorkMs = Math.max(
              blueExitNextWorkMs,
              finishMs + (isDeepExitClimb ? 45 : 30)
            );
          }
        }
      }
    }

    groundStreamComplete =
      allFullBuilt &&
      allLodBuilt &&
      (blueTunnelOnlyMode ||
        (!surfaceOccludersDirty && !carHeadlightsDirty && !deferredInteriorsDirty));

    if (blueExitRampActive && groundStreamComplete) {
      blueExitRampActive = false;
      blueExitCooldownFrames = 0;
      blueExitNextWorkMs = 0;
    }
  };

  const isOpenAirAt = (x: number, y: number, z: number): boolean => {
    const ob = GREEN_YARD_OFFICE_BOUNDS;
    if (
      y < ob.floorY + 3.45 &&
      x >= ob.minX &&
      x <= ob.maxX &&
      z >= ob.minZ &&
      z <= ob.maxZ
    ) {
      return false;
    }
    if (y >= -0.6) return true;
    if (isRedYardRampOpenAirAt(x, y, z)) return true;
    if (x >= GREEN_YARD_MIN_X && x <= GREEN_YARD_MAX_X && Math.abs(z) <= 35.0) {
      if (
        y >= -7.5 &&
        x >= GREEN_YARD_WEST_PORTAL_X &&
        x <= GREEN_YARD_EAST_PORTAL_X &&
        z >= 3.5 &&
        z <= 15.3
      ) {
        return true;
      }
      return false;
    }
    const bx = Math.round(x / GRID_STEP);
    const bz = Math.round(z / GRID_STEP);
    const rec = activeBlocks.get(`${bx},${bz}`);
    if (rec?.romanGarden) {
      const rg = rec.romanGarden;
      if (y < rg.floorY - 0.8) return false;
      return isLocalInRomanGardenBasin(rg, x - rg.worldX, z - rg.worldZ, 0.05);
    }
    if (rec?.plazaSunken && y >= rec.plazaSunken.floorY - 0.5) {
      const [lx, lz] = worldToLocalXZ(x, z, bx * GRID_STEP, bz * GRID_STEP, rec.plazaSunken.rotSteps);
      if (
        Math.abs(lx) <= rec.plazaSunken.basinHalf + 0.15 &&
        Math.abs(lz) <= rec.plazaSunken.basinHalf + 0.15
      ) {
        return true;
      }
    }
    return false;
  };

  const getOpenAirFactor = (x: number, y: number, z: number): number => {
    const ob = GREEN_YARD_OFFICE_BOUNDS;
    if (
      y < ob.floorY + 3.45 &&
      x >= ob.minX &&
      x <= ob.maxX &&
      z >= ob.minZ &&
      z <= ob.maxZ
    ) {
      return 0.25;
    }
    if (y >= -0.6) return 1.0;
    if (isRedYardRampOpenAirAt(x, y, z)) return 1.0;
    if (
      x >= GREEN_YARD_MIN_X &&
      x <= GREEN_YARD_MAX_X &&
      Math.abs(z) <= 35.0 &&
      z >= 3.5 &&
      z <= 15.3 &&
      y >= -7.5
    ) {
      if (x >= GREEN_YARD_WEST_PORTAL_X && x <= GREEN_YARD_EAST_PORTAL_X) {
        return 1.0;
      }
      if (x < GREEN_YARD_WEST_PORTAL_X) {
        return THREE.MathUtils.clamp((x - (GREEN_YARD_WEST_PORTAL_X - 4.0)) / 4.0, 0, 1);
      }
      return THREE.MathUtils.clamp((GREEN_YARD_EAST_PORTAL_X + 4.0 - x) / 4.0, 0, 1);
    }
    const bx = Math.round(x / GRID_STEP);
    const bz = Math.round(z / GRID_STEP);
    const rec = activeBlocks.get(`${bx},${bz}`);
    if (rec?.romanGarden) {
      const rg = rec.romanGarden;
      if (y < rg.floorY - 0.8) return 0.0;
      const lx = x - rg.worldX;
      const lz = z - rg.worldZ;
      if (isLocalInRomanGardenBasin(rg, lx, lz, 0.05)) return 1.0;
      // Smooth 4m fade as player steps through a stone tunnel arch into an enclosed under-street tunnel stub
      const outX = Math.max(-GARDEN_BASIN_HALF - lx, lx - GARDEN_BASIN_HALF, 0);
      const outZ = Math.max(-GARDEN_BASIN_HALF - lz, lz - GARDEN_BASIN_HALF, 0);
      const outDist = Math.hypot(outX, outZ);
      if (outDist < 4.0) {
        return 1.0 - THREE.MathUtils.clamp(outDist / 4.0, 0, 1);
      }
      return 0.0;
    }
    if (rec?.plazaSunken && y >= rec.plazaSunken.floorY - 0.5) {
      const [lx, lz] = worldToLocalXZ(x, z, bx * GRID_STEP, bz * GRID_STEP, rec.plazaSunken.rotSteps);
      if (
        Math.abs(lx) <= rec.plazaSunken.basinHalf + 0.15 &&
        Math.abs(lz) <= rec.plazaSunken.basinHalf + 0.15
      ) {
        return 1.0;
      }
    }
    return THREE.MathUtils.clamp((y + 3.4) / 2.6, 0, 1);
  };

  const isNearSubwayGarden = (x: number, z: number): boolean => {
    for (let i = 0; i < cachedGardens.length; i++) {
      const rg = cachedGardens[i];
      if (!rg.hasSubwayTracks) continue;
      const dx = rg.worldX - x;
      const dz = rg.worldZ - z;
      if (dx * dx + dz * dz < 105 * 105) return true;
    }
    return false;
  };

  const isNearMonorail = (x: number, z: number): boolean => {
    const u = (x - z) * Math.SQRT1_2;
    const v = (x + z) * Math.SQRT1_2;
    return Math.abs(v) < 165 && u > -360;
  };

  const isNearGreenYard = (x: number, z: number): boolean =>
    x >= GREEN_YARD_MIN_X - 95 && x <= GREEN_YARD_MAX_X + 95 && Math.abs(z) <= 95;

  const isNearRedYard = (x: number, z: number): boolean =>
    x >= (RED_YARD_LOOP_BX - 1.5) * GRID_STEP &&
    x <= (RED_YARD_PORTAL_BX + 1.5) * GRID_STEP &&
    Math.abs(z - RED_YARD_ROW_Z) <= 135;

  const isNearEmpire = (x: number, z: number): boolean => {
    const dx = x - EMPIRE_CENTER_X;
    const dz = z - EMPIRE_CENTER_Z;
    return dx * dx + dz * dz < 245 * 245;
  };

  const isOnEmpireCrane = (x: number, y: number, z: number): boolean => {
    const rec = activeBlocks.get(EMPIRE_BLOCK_KEY);
    if (!rec?.empireSite) return false;
    return empireState.isPlayerOnEmpireCrane(rec.empireSite, x, y, z);
  };

  const getEmpireLocationInfo = (
    x: number,
    y: number,
    z: number
  ): EmpireLocationInfo | null => {
    const rec = activeBlocks.get(EMPIRE_BLOCK_KEY);
    if (!rec?.empireSite) return null;
    return empireState.getEmpireLocationInfo(rec.empireSite, x, y, z);
  };

  const appendDynamicEmpireOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    const rec = activeBlocks.get(EMPIRE_BLOCK_KEY);
    if (!rec?.empireSite || !rec.group.visible || !rec.surfaceGroup.visible) return ptr;
    return empireState.appendDynamicCraneOccluders(
      rec.empireSite,
      cone,
      extrudeDist,
      bias,
      getBuffer,
      ptr
    );
  };

  const appendDirectionalEmpireOccluders: DynamicTrainDirectionalOccluderAppender = (
    lightDir,
    extrudeDist,
    bias,
    cameraPos,
    getBuffer,
    ptr
  ) => {
    const rec = activeBlocks.get(EMPIRE_BLOCK_KEY);
    if (!rec?.empireSite || !rec.group.visible || !rec.surfaceGroup.visible) return ptr;
    return empireState.appendDirectionalCraneOccluders(
      rec.empireSite,
      lightDir,
      extrudeDist,
      bias,
      cameraPos,
      getBuffer,
      ptr
    );
  };

  let lastPlayerInsideHotel = false;
  let lastClosedHotelKey: string | null = null;
  const HOTEL_DOOR_CLOSED_EPS = 0.004;

  const hasAnyExtraDoorOpen = (hi: HotelInteriorZone): boolean => {
    if (!hi.extraDoors) return false;
    for (let i = 0; i < hi.extraDoors.length; i++) {
      if (hi.extraDoors[i].openAmount > HOTEL_DOOR_CLOSED_EPS) return true;
    }
    return false;
  };

  const isPointInsideInteriorZone = (
    hi: HotelInteriorZone,
    px: number,
    py: number,
    pz: number,
    ignoreOpenAir = false
  ): boolean => {
    if (py < -1.5) return false;
    if (!ignoreOpenAir && hi.openAirAboveY !== undefined && py >= hi.openAirAboveY) {
      return false;
    }
    const maxY = (hi.ceilY ?? 22.5) + 1.0;
    if (py > maxY) return false;
    const [lx, lz] = worldToLocalXZ(px, pz, hi.worldX, hi.worldZ, hi.rotSteps);
    let minX = (hi.minX ?? -16.8) - 0.2;
    let maxX = (hi.maxX ?? 16.8) + 0.2;
    let minZ = (hi.minZ ?? -15.6) - 0.2;
    let maxZ = hi.isChatsworthComplex ? (hi.maxZ ?? 17.25) + 0.15 : 17.25;
    if (!ignoreOpenAir && hi.isChatsworthComplex) {
      if (hi.chatsworthRole === 'center' && py >= 79.8) {
        minX = -14.05;
        maxX = 14.05;
        minZ = -14.05;
        maxZ = 14.05;
      } else if (py >= 22.8) {
        const half = hi.chatsworthRole === 'center' ? 15.05 : 12.45;
        minX = -half;
        maxX = half;
        minZ = -half;
        maxZ = half;
      }
    }
    if (lx >= minX && lx <= maxX && lz >= minZ && lz <= maxZ) {
      return true;
    }
    // Open-air walkways are ONLY matched when ignoreOpenAir is true (for HUD labels, not interior culling!)
    if (ignoreOpenAir && hi.bridgeZones) {
      for (let i = 0; i < hi.bridgeZones.length; i++) {
        const b = hi.bridgeZones[i];
        if (
          lx >= b.minX &&
          lx <= b.maxX &&
          lz >= b.minZ &&
          lz <= b.maxZ &&
          py >= b.minY &&
          py <= b.maxY
        ) {
          return true;
        }
      }
    }
    return false;
  };

  const isInsideHotelAt = (px: number, py: number, pz: number): boolean => {
    if (py < -1.5) return false;
    const rec = getBlockAt(px, pz);
    if (!rec || (rec.kind !== 'hotel' && rec.kind !== 'chatsworth') || !rec.hotelInterior) {
      return false;
    }
    return isPointInsideInteriorZone(rec.hotelInterior, px, py, pz, false);
  };

  // Static multi-block landmark shelter boxes (Crystal Palace Botanical Gardens, Green Yard Workshops & Office, Titanic interior)
  const GLOBAL_RAIN_SHELTERS: readonly RainShelterBox[] = [
    // Crystal Palace Grand Botanical Gardens (centered at 175, -175; 108m × 108m glass hall, wings to 37.5m, dome to 49.55m)
    {
      minX: BOTANICAL_CENTER_X - 54.3,
      maxX: BOTANICAL_CENTER_X + 54.3,
      minY: -1.5,
      maxY: 20.8,
      minZ: BOTANICAL_CENTER_Z - 54.3,
      maxZ: BOTANICAL_CENTER_Z + 54.3,
    },
    {
      minX: BOTANICAL_CENTER_X - 54.3,
      maxX: BOTANICAL_CENTER_X + 54.3,
      minY: 19.5,
      maxY: 38.4,
      minZ: BOTANICAL_CENTER_Z - 18.5,
      maxZ: BOTANICAL_CENTER_Z + 18.5,
    },
    {
      minX: BOTANICAL_CENTER_X - 7.2,
      maxX: BOTANICAL_CENTER_X + 7.2,
      minY: 19.5,
      maxY: 28.5,
      minZ: BOTANICAL_CENTER_Z - 54.3,
      maxZ: BOTANICAL_CENTER_Z + 54.3,
    },
    {
      minX: BOTANICAL_CENTER_X - 25.0,
      maxX: BOTANICAL_CENTER_X + 25.0,
      minY: 19.5,
      maxY: 51.5,
      minZ: BOTANICAL_CENTER_Z - 25.0,
      maxZ: BOTANICAL_CENTER_Z + 25.0,
    },
    // Green Yard West & East Car Repair Workshops
    ...GREEN_YARD_WORKSHOPS.map((w) => ({
      minX: Math.min(w.closedX, w.doorX) - 0.25,
      maxX: Math.max(w.closedX, w.doorX) + 0.25,
      minY: -0.5,
      maxY: 10.8,
      minZ: GREEN_YARD_SHOP_MIN_Z - 0.25,
      maxZ: GREEN_YARD_SHOP_MAX_Z + 0.25,
    })),
    // Green Yard Yardmaster Office
    {
      minX: GREEN_YARD_OFFICE_BOUNDS.minX - 0.15,
      maxX: GREEN_YARD_OFFICE_BOUNDS.maxX + 0.15,
      minY: -0.5,
      maxY: GREEN_YARD_OFFICE_BOUNDS.floorY + GREEN_YARD_OFFICE_BOUNDS.wallHeight + 0.6,
      minZ: GREEN_YARD_OFFICE_BOUNDS.minZ - 0.15,
      maxZ: GREEN_YARD_OFFICE_BOUNDS.maxZ + 0.15,
    },
    // RMS Titanic enclosed lower decks (Engine Room, D/C/B/A Decks & enclosed promenade below open Boat Deck)
    {
      minX: TITANIC_CENTER_X - 12.6,
      maxX: TITANIC_CENTER_X + 12.6,
      minY: -2.5,
      maxY: BOAT_DECK_Y + 0.15,
      minZ: TITANIC_CENTER_Z - 64.5,
      maxZ: TITANIC_CENTER_Z + 62.5,
    },
  ];

  const rankedSheltersScratch: Array<{ box: RainShelterBox; distSq: number }> = [];

  const getNearbyRainShelters = (
    px: number,
    py: number,
    pz: number,
    out: RainShelterBox[]
  ): boolean => {
    out.length = 0;
    rankedSheltersScratch.length = 0;
    let playerInside = false;
    const maxRadius = 28.0; // Exceeds RAIN_RADIUS (22m) so rain inside visible doorways/windows is excluded too
    const maxRadiusSq = maxRadius * maxRadius;

    const considerBox = (b: RainShelterBox) => {
      if (py + 16.0 < b.minY || py - 10.0 > b.maxY) return;
      const dx = px < b.minX ? b.minX - px : px > b.maxX ? px - b.maxX : 0;
      const dz = pz < b.minZ ? b.minZ - pz : pz > b.maxZ ? pz - b.maxZ : 0;
      const d2 = dx * dx + dz * dz;
      if (d2 > maxRadiusSq) return;
      if (d2 === 0 && py >= b.minY && py <= b.maxY) {
        playerInside = true;
      }
      rankedSheltersScratch.push({ box: b, distSq: d2 });
    };

    for (let i = 0; i < GLOBAL_RAIN_SHELTERS.length; i++) {
      considerBox(GLOBAL_RAIN_SHELTERS[i]);
    }
    if (pz < -6940.0) {
      for (let i = 0; i < skiChalet.rainShelters.length; i++) {
        considerBox(skiChalet.rainShelters[i]);
      }
    }
    if (
      px >= SALVAGE_CLEAR_MIN_X - 24.0 &&
      px <= SALVAGE_CLEAR_MAX_X + 24.0 &&
      pz >= SALVAGE_CLEAR_MIN_Z - 24.0 &&
      pz <= SALVAGE_CLEAR_MAX_Z + 24.0
    ) {
      for (let i = 0; i < salvageMarket.rainShelters.length; i++) {
        considerBox(salvageMarket.rainShelters[i]);
      }
    }
    if (
      px >= SCIENCE_BASE_CLEAR_MIN_X - 24.0 &&
      px <= SCIENCE_BASE_CLEAR_MAX_X + 24.0 &&
      pz >= SCIENCE_BASE_CLEAR_MIN_Z - 24.0 &&
      pz <= SCIENCE_BASE_CLEAR_MAX_Z + 24.0
    ) {
      for (let i = 0; i < scienceInstallation.rainShelters.length; i++) {
        considerBox(scienceInstallation.rainShelters[i]);
      }
    }

    const cbx = Math.round(px / GRID_STEP);
    const cbz = Math.round(pz / GRID_STEP);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const rec = activeBlocks.get(`${cbx + dx},${cbz + dz}`);
        const shelters = rec?.rainShelters;
        if (!shelters) continue;
        for (let i = 0; i < shelters.length; i++) {
          considerBox(shelters[i]);
        }
      }
    }

    if (rankedSheltersScratch.length > 16) {
      rankedSheltersScratch.sort((a, b) => a.distSq - b.distSq);
      rankedSheltersScratch.length = 16;
    }
    for (let i = 0; i < rankedSheltersScratch.length; i++) {
      out.push(rankedSheltersScratch[i].box);
    }
    return playerInside;
  };

  const getNearbyRainSpouts = (px: number, pz: number, out: RainSpoutPoint[]): void => {
    out.length = 0;
    const cbx = Math.round(px / GRID_STEP);
    const cbz = Math.round(pz / GRID_STEP);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const rec = activeBlocks.get(`${cbx + dx},${cbz + dz}`);
        const spouts = rec?.rainSpouts;
        if (!spouts) continue;
        for (let i = 0; i < spouts.length; i++) {
          out.push(spouts[i]);
        }
      }
    }
  };

  const findClosedHotelContaining = (
    px: number,
    py: number,
    pz: number
  ): CityBlockRecord | null => {
    if (py < -1.5) return null;
    const rec = getBlockAt(px, pz);
    if (!rec || (rec.kind !== 'hotel' && rec.kind !== 'chatsworth') || !rec.hotelInterior) {
      return null;
    }
    const hi = rec.hotelInterior;
    if (hi.doorOpenAmount > HOTEL_DOOR_CLOSED_EPS || hasAnyExtraDoorOpen(hi)) return null;
    if (!isPointInsideInteriorZone(hi, px, py, pz, false)) return null;
    return rec;
  };

  // Show per-floor office interior details ONLY when the player is within ±2 floors vertically
  const updateFloorDetailVisibility = (
    hi: HotelInteriorZone,
    visible: boolean,
    playerY: number
  ): void => {
    const fdg = hi.floorDetailGroups;
    if (!fdg || fdg.length === 0) return;
    if (!visible) {
      for (let j = 0; j < fdg.length; j++) {
        fdg[j].group.visible = false;
      }
      return;
    }
    const footY = playerY - 1.72;
    const floorYs = hi.floorYs;
    let curFloorIdx = 0;
    if (floorYs && floorYs.length > 0) {
      for (let fi = floorYs.length - 1; fi >= 0; fi--) {
        if (footY + 0.65 >= floorYs[fi]) {
          curFloorIdx = fi;
          break;
        }
      }
    }
    for (let j = 0; j < fdg.length; j++) {
      fdg[j].group.visible = Math.abs(fdg[j].floorIdx - curFloorIdx) <= 2;
    }
  };

  const getHotelLocationInfo = (
    px: number,
    py: number,
    pz: number
  ): {
    hotelName: string;
    floorNum: number;
    numFloors: number;
    inElevator: boolean;
    inGuestRoom: boolean;
    cabY: number;
  } | null => {
    if (py < -1.2) return null;
    const rec = getBlockAt(px, pz);
    if (!rec || (rec.kind !== 'hotel' && rec.kind !== 'chatsworth') || !rec.hotelInterior) {
      return null;
    }
    const hi = rec.hotelInterior;
    if (!isPointInsideInteriorZone(hi, px, py, pz, true)) return null;
    const [lx, lz] = worldToLocalXZ(px, pz, hi.worldX, hi.worldZ, hi.rotSteps);

    const footY = py - 1.72;
    const floorYs = hi.floorYs ?? [0.18];
    const numFloors = hi.numFloors ?? floorYs.length;
    let nearestFloor = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < floorYs.length; i++) {
      const d = Math.abs(floorYs[i] - footY);
      if (d < bestDiff) {
        bestDiff = d;
        nearestFloor = i;
      }
    }
    const el = hi.elevator;
    const inElevator = Boolean(
      el &&
        lx >= el.minX - 0.12 &&
        lx <= el.maxX + 0.12 &&
        lz >= el.minZ - 0.12 &&
        lz <= el.maxZ + 0.12 &&
        Math.abs(el.currentY + 0.135 - footY) <= 2.2
    );
    const inGuestRoom = rec.kind === 'hotel' && nearestFloor >= 1 && Math.abs(lx) > 7.45;
    return {
      hotelName: hi.hotelName ?? rec.name,
      floorNum: nearestFloor + 1,
      numFloors,
      inElevator,
      inGuestRoom,
      cabY: el ? el.currentY : floorYs[nearestFloor],
    };
  };

  const cullBlocks = (
    frustum: THREE.Frustum,
    playerPos: THREE.Vector3,
    elapsed = 0,
    fadePos?: THREE.Vector3
  ) => {
    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const fx = fadePos ? fadePos.x : px;
    const fz = fadePos ? fadePos.z : pz;
    const playerOpenAir = isOpenAirAt(px, py, pz);
    const wireframeActive = mats.isWireframeEnabled();
    const playerInsideHotel = wireframeActive ? false : isInsideHotelAt(px, py, pz);
    lastPlayerInsideHotel = playerInsideHotel;
    const closedHotelRec = wireframeActive ? null : findClosedHotelContaining(px, py, pz);
    lastClosedHotelKey = closedHotelRec
      ? closedHotelRec.kind === 'chatsworth'
        ? CHATSWORTH_COMPLEX_HOTEL_KEY
        : closedHotelRec.key
      : null;

    // When the player is inside a hotel (or enclosed Chatsworth complex interior) and its doors are closed,
    // render ONLY that interior (plus its enclosing structural shell & closed entrance doors) and hide
    // every other block & harbor structure.
    if (closedHotelRec) {
      titanicHarbor.group.visible = false;
      titanicHarbor.shadowVolumeMesh.visible = false;
      titanicHarbor.interiorShadowVolumeMesh.visible = false;
      industrialPier.group.visible = false;
      industrialPier.shadowVolumeMesh.visible = false;
      skiChalet.group.visible = false;
      skiChalet.shadowVolumeGroup.visible = false;
      salvageMarket.group.visible = false;
      salvageMarket.shadowVolumeGroup.visible = false;
      scienceInstallation.group.visible = false;
      scienceInstallation.shadowVolumeGroup.visible = false;
      empireLandmark.update(false);
      botanicalGardens.updateLighthouse(elapsed, false, playerPos);
      lodRootGroup.visible = false;
      flightLodRootGroup.visible = false;
      for (let i = 0; i < cachedBlocks.length; i++) {
        const rec = cachedBlocks[i];
        const isCurrentHotel =
          rec === closedHotelRec ||
          (closedHotelRec.kind === 'chatsworth' && rec.kind === 'chatsworth');
        rec.group.visible = isCurrentHotel;
        rec.surfaceGroup.visible = false;
        if (rec.hotelShellGroup) {
          rec.hotelShellGroup.visible = isCurrentHotel;
        }
        if (rec.hotelInteriorGroup) {
          rec.hotelInteriorGroup.visible = isCurrentHotel;
        }
        if (rec.hotelInterior) {
          rec.hotelInterior.isVisible = isCurrentHotel;
          updateFloorDetailVisibility(rec.hotelInterior, isCurrentHotel && rec === closedHotelRec, py);
        }
        if (rec.hotelInteriorShadowMesh) {
          rec.hotelInteriorShadowMesh.visible = isCurrentHotel;
        }
        if (rec.shadowVolumeMesh) {
          rec.shadowVolumeMesh.visible = false;
        }
        if (rec.monorailGroup) {
          rec.monorailGroup.visible = false;
        }
        if (rec.monorailShadowMesh) {
          rec.monorailShadowMesh.visible = false;
        }
        if (rec.streetcarShadowMesh) {
          rec.streetcarShadowMesh.visible = false;
        }
        if (rec.westRailShadowMesh) {
          rec.westRailShadowMesh.visible = false;
        }
        if (rec.cargoShipGroup) {
          rec.cargoShipGroup.visible = false;
        }
        if (rec.cargoShipShadowMesh) {
          rec.cargoShipShadowMesh.visible = false;
        }
        if (rec.undergroundGroup) {
          rec.undergroundGroup.visible = false;
        }
        if (rec.subwayStation) {
          rec.subwayStation.isUndergroundVisible = false;
        }
        if (rec.blueStation) {
          rec.blueStation.isUndergroundVisible = false;
        }
      }
      return;
    }

    // When the player is deep underground on the Blue Line (tunnel/platform/train, never open-air),
    // render ONLY Blue Line underground geometry and hide every surface block, landmark, LOD & moonlight shadow volume.
    if (blueTunnelOnlyMode && !wireframeActive) {
      titanicHarbor.group.visible = false;
      titanicHarbor.shadowVolumeMesh.visible = false;
      titanicHarbor.interiorShadowVolumeMesh.visible = false;
      industrialPier.group.visible = false;
      industrialPier.shadowVolumeMesh.visible = false;
      skiChalet.group.visible = false;
      skiChalet.shadowVolumeGroup.visible = false;
      salvageMarket.group.visible = false;
      salvageMarket.shadowVolumeGroup.visible = false;
      scienceInstallation.group.visible = false;
      scienceInstallation.shadowVolumeGroup.visible = false;
      empireLandmark.update(false);
      botanicalGardens.updateLighthouse(elapsed, false, playerPos);
      lodRootGroup.visible = false;
      flightLodRootGroup.visible = false;
      for (let i = 0; i < cachedBlocks.length; i++) {
        const rec = cachedBlocks[i];
        const isBlueBlock = Boolean(
          rec.hasBlueTunnel || rec.blueStation || rec.subwayStation?.hasBlueLowerLevel
        );
        let showBlue = false;
        if (isBlueBlock) {
          const dx = rec.bx * GRID_STEP - px;
          const dz = rec.bz * GRID_STEP - pz;
          const distSq = dx * dx + dz * dz;
          showBlue =
            distSq < 88 * 88 ||
            (distSq < 250 * 250 && frustum.intersectsBox(rec.boundingBox));
        }
        rec.group.visible = showBlue;
        rec.surfaceGroup.visible = false;
        if (rec.hotelShellGroup) rec.hotelShellGroup.visible = false;
        if (rec.hotelInteriorGroup) rec.hotelInteriorGroup.visible = false;
        if (rec.hotelInterior) rec.hotelInterior.isVisible = false;
        if (rec.hotelInteriorShadowMesh) rec.hotelInteriorShadowMesh.visible = false;
        if (rec.shadowVolumeMesh) rec.shadowVolumeMesh.visible = false;
        if (rec.monorailGroup) rec.monorailGroup.visible = false;
        if (rec.monorailShadowMesh) rec.monorailShadowMesh.visible = false;
        if (rec.streetcarShadowMesh) rec.streetcarShadowMesh.visible = false;
        if (rec.westRailShadowMesh) rec.westRailShadowMesh.visible = false;
        if (rec.cargoShipGroup) rec.cargoShipGroup.visible = false;
        if (rec.cargoShipShadowMesh) rec.cargoShipShadowMesh.visible = false;
        if (rec.undergroundGroup) {
          rec.undergroundGroup.visible = showBlue;
        }
        if (rec.blueStation) {
          rec.blueStation.isUndergroundVisible = showBlue;
        }
        if (rec.subwayStation) {
          rec.subwayStation.isUndergroundVisible =
            showBlue && Boolean(rec.subwayStation.hasBlueLowerLevel);
        }
      }
      return;
    }

    const playerDiagU = (px + pz) * Math.SQRT1_2;
    const playerDiagV = (-px + pz) * Math.SQRT1_2;
    titanicHarbor.update(playerPos, true, elapsed, flightLodMode);
    industrialPier.update(playerPos, true, elapsed, flightLodMode);
    const showDistantSurface = (playerOpenAir || py >= -2.4) && !playerInsideHotel;
    empireLandmark.update(showDistantSurface);
    botanicalGardens.updateLighthouse(elapsed, showDistantSurface, playerPos);
    empireState.updateEmpireDistanceFade(fx, fz);

    if (flightLodMode) {
      // While flying, render the entire city in low level of detail out to 30 blocks radius (2100m)
      // using merged 5x5 super-chunks and hide heavy high-detail city blocks & static shadows.
      lodRootGroup.visible = false;
      for (let i = 0; i < cachedBlocks.length; i++) {
        const rec = cachedBlocks[i];
        rec.group.visible = false;
        if (rec.shadowVolumeMesh) rec.shadowVolumeMesh.visible = false;
        if (rec.monorailShadowMesh) rec.monorailShadowMesh.visible = false;
        if (rec.streetcarShadowMesh) rec.streetcarShadowMesh.visible = false;
        if (rec.westRailShadowMesh) rec.westRailShadowMesh.visible = false;
        if (rec.cargoShipShadowMesh) rec.cargoShipShadowMesh.visible = false;
        if (rec.hotelInteriorShadowMesh) rec.hotelInteriorShadowMesh.visible = false;
        if (rec.hotelInterior) rec.hotelInterior.isVisible = false;
        if (rec.subwayStation) rec.subwayStation.isUndergroundVisible = false;
        if (rec.blueStation) rec.blueStation.isUndergroundVisible = false;
      }

      flightLodRootGroup.visible = showDistantSurface;
      if (showDistantSurface) {
        const flightFarMaxSq = (FLIGHT_LOD_FADE_END + 16) * (FLIGHT_LOD_FADE_END + 16);
        for (let i = 0; i < cachedFlightLodChunks.length; i++) {
          const chunk = cachedFlightLodChunks[i];
          const bb = chunk.boundingBox;
          if (!wireframeActive) {
            const nearDx = fx < bb.min.x ? bb.min.x - fx : fx > bb.max.x ? fx - bb.max.x : 0;
            const nearDz = fz < bb.min.z ? bb.min.z - fz : fz > bb.max.z ? fz - bb.max.z : 0;
            if (nearDx * nearDx + nearDz * nearDz > flightFarMaxSq) {
              chunk.mesh.visible = false;
              continue;
            }
          }
          chunk.mesh.visible = frustum.intersectsBox(bb);
        }
      }
      return;
    }

    flightLodRootGroup.visible = false;
    const maxDistSq = 285 * 285;
    const empireMaxDistSq = (EMPIRE_FULL_VISIBLE_DIST + 70) * (EMPIRE_FULL_VISIBLE_DIST + 70);
    const shadowMaxDistSq = 225 * 225;

    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      const dx = rec.bx * GRID_STEP - px;
      const dz = rec.bz * GRID_STEP - pz;
      const distSq = dx * dx + dz * dz;
      const effDistSq = rec.harborWalkable
        ? Math.min(distSq, rec.boundingBox.distanceToPoint(playerPos) ** 2)
        : distSq;
      const blockDiagU = (rec.bx * GRID_STEP + rec.bz * GRID_STEP) * Math.SQRT1_2;
      const isDiagBlock = Boolean(
        rec.hasDiagonalTunnel || rec.subwayStation?.hasDiagonalLowerLevel
      );
      const isBlueBlock = Boolean(
        rec.hasBlueTunnel || rec.blueStation || rec.subwayStation?.hasBlueLowerLevel
      );
      const nearBlueLine = isBlueBlock && py < -13.5 && distSq < 250 * 250;
      const nearRedYardPortal =
        ((rec.bx === RED_YARD_CURVE_BX && rec.bz === RED_YARD_ROW_BZ) ||
          (rec.bx === RED_YARD_CURVE_BX + 1 && rec.bz === RED_YARD_ROW_BZ + 1)) &&
        Math.abs(px - RED_YARD_PORTAL_WORLD_X) < 185 &&
        Math.abs(pz - RED_YARD_ROW_Z) < 120;
      const sameDiagLine =
        isDiagBlock &&
        py < -4.5 &&
        Math.abs(playerDiagV) < 48 &&
        Math.abs(blockDiagU - playerDiagU) < 220;

      const blockMaxDistSq = rec.kind === 'empire' ? empireMaxDistSq : maxDistSq;
      const inView =
        effDistSq < 42 * 42 ||
        (py < 0.15 && distSq < 88 * 88) ||
        sameDiagLine ||
        nearBlueLine ||
        nearRedYardPortal ||
        (effDistSq <= blockMaxDistSq && frustum.intersectsBox(rec.boundingBox));
      rec.group.visible = inView;

      let surfaceVisible = playerOpenAir || py >= -2.4;
      if (!surfaceVisible && rec.romanGarden && distSq < 115 * 115) {
        surfaceVisible = true;
      }
      if (
        !surfaceVisible &&
        (rec.kind === 'green_yard' || rec.kind === 'red_yard') &&
        distSq < 215 * 215
      ) {
        surfaceVisible = true;
      }
      if (!surfaceVisible && rec.subwayStation) {
        const sdx = rec.subwayStation.stairWorldEntrance.x - px;
        const sdz = rec.subwayStation.stairWorldEntrance.z - pz;
        surfaceVisible = sdx * sdx + sdz * sdz < 28 * 28;
      }
      if (!surfaceVisible && rec.southSubwayEntrance) {
        const sdx = rec.southSubwayEntrance.x - px;
        const sdz = rec.southSubwayEntrance.z - pz;
        surfaceVisible = sdx * sdx + sdz * sdz < 28 * 28;
      }
      if (!surfaceVisible && rec.redLoopEntrance) {
        const rdx = rec.redLoopEntrance.x - px;
        const rdz = rec.redLoopEntrance.z - pz;
        surfaceVisible = rdx * rdx + rdz * rdz < 28 * 28;
      }
      if (rec.shadowVolumeMesh && rec.shadowVolumeBounds) {
        rec.shadowVolumeMesh.visible =
          surfaceVisible &&
          (effDistSq < 48 * 48 ||
            (effDistSq <= shadowMaxDistSq && frustum.intersectsBox(rec.shadowVolumeBounds)));
      }
      if (rec.monorailGroup) {
        rec.monorailGroup.visible = inView && surfaceVisible && !playerInsideHotel;
      }
      if (rec.monorailShadowMesh && rec.monorailShadowBounds) {
        rec.monorailShadowMesh.visible =
          !playerInsideHotel &&
          surfaceVisible &&
          (effDistSq < 48 * 48 ||
            (effDistSq <= shadowMaxDistSq && frustum.intersectsBox(rec.monorailShadowBounds)));
      }
      if (rec.streetcarShadowMesh && rec.streetcarShadowBounds) {
        rec.streetcarShadowMesh.visible =
          !playerInsideHotel &&
          surfaceVisible &&
          (effDistSq < 48 * 48 ||
            (effDistSq <= shadowMaxDistSq && frustum.intersectsBox(rec.streetcarShadowBounds)));
      }
      if (rec.westRailShadowMesh && rec.westRailShadowBounds) {
        rec.westRailShadowMesh.visible =
          !playerInsideHotel &&
          surfaceVisible &&
          (effDistSq < 48 * 48 ||
            (effDistSq <= shadowMaxDistSq && frustum.intersectsBox(rec.westRailShadowBounds)));
      }
      if (rec.cargoShipShadowMesh && rec.cargoShipShadowBounds) {
        rec.cargoShipShadowMesh.visible =
          cargoShipsVisible &&
          surfaceVisible &&
          (effDistSq < 48 * 48 ||
            (effDistSq <= shadowMaxDistSq && frustum.intersectsBox(rec.cargoShipShadowBounds)));
      }

      if (inView) {
        rec.surfaceGroup.visible = surfaceVisible;
        if (rec.empireSite) {
          rec.empireSite.siteGroundGroup.visible = surfaceVisible && distSq <= 245 * 245;
        }
        if (rec.hotelShellGroup) {
          rec.hotelShellGroup.visible = surfaceVisible;
        }
        if (rec.cargoShipGroup) {
          rec.cargoShipGroup.visible = cargoShipsVisible && surfaceVisible;
        }
        if (rec.unionClockHands) {
          const totalMins = 10 * 60 + 10 + elapsed / 60;
          const minAngle = -((totalMins % 60) / 60) * Math.PI * 2;
          const hourAngle = -(((totalMins / 60) % 12) / 12) * Math.PI * 2;
          for (let h = 0; h < rec.unionClockHands.length; h++) {
            rec.unionClockHands[h].minutePivot.rotation.z = minAngle;
            rec.unionClockHands[h].hourPivot.rotation.z = hourAngle;
          }
        }
        if (rec.windmillRotors && surfaceVisible) {
          for (let w = 0; w < rec.windmillRotors.length; w++) {
            const wm = rec.windmillRotors[w];
            wm.rotor.rotation.z = -(elapsed * 0.74 + Math.sin(elapsed * 0.42 + wm.phase) * 0.25);
          }
        }
        if (rec.tardisBeacon) {
          const tb = rec.tardisBeacon;
          const pulse01 = 0.5 - 0.5 * Math.cos(elapsed * tb.pulseRate + tb.phase);
          tb.mat.emissiveIntensity =
            tb.minEmissive + (tb.maxEmissive - tb.minEmissive) * pulse01;
        }
        if (rec.hotelInteriorGroup && rec.hotelInterior) {
          const hi = rec.hotelInterior;
          const hiMaxY = (hi.ceilY ?? 22.5) + 1.0;
          let showInterior = false;
          if (rec.kind === 'union') {
            showInterior = py >= -12.5 && distSq < 130 * 130;
          } else if (
            rec.kind === 'storefront' ||
            rec.kind === 'brownstone' ||
            rec.kind === 'small_house' ||
            rec.kind === 'waterfront' ||
            rec.kind === 'farm' ||
            rec.kind === 'village'
          ) {
            showInterior = surfaceVisible && py <= hiMaxY + 4.0 && distSq < 58 * 58;
          } else if (rec.kind === 'chatsworth') {
            if (py >= -1.5 && py <= hiMaxY + 2.0 && distSq < 58 * 58) {
              const insideOrObs = isPointInsideInteriorZone(hi, px, py, pz, true);
              const doorOpen = hi.doorOpenAmount > HOTEL_DOOR_CLOSED_EPS || hasAnyExtraDoorOpen(hi);
              showInterior = insideOrObs || doorOpen;
            }
          } else if (py >= -1.5 && py <= hiMaxY && distSq < 52 * 52) {
            const [lx, lz] = worldToLocalXZ(px, pz, hi.worldX, hi.worldZ, hi.rotSteps);
            const hMinX = (hi.minX ?? -16.8) - 0.2;
            const hMaxX = (hi.maxX ?? 16.8) + 0.2;
            const hMinZ = (hi.minZ ?? -15.6) - 0.2;
            const insideHotel = lx >= hMinX && lx <= hMaxX && lz >= hMinZ && lz <= 17.25;
            const doorOpen = hi.doorOpenAmount > HOTEL_DOOR_CLOSED_EPS;
            // Don't render hotel interior or lights when doors are closed and player is not inside
            showInterior = insideHotel || doorOpen;
          }
          rec.hotelInteriorGroup.visible = showInterior;
          hi.isVisible = showInterior;
          updateFloorDetailVisibility(hi, showInterior, py);
          if (rec.hotelInteriorShadowMesh) {
            rec.hotelInteriorShadowMesh.visible = showInterior;
          }
          // Every 10 seconds, country church lights flicker out for 5 seconds (15s cycle: 0..10s lit, 10..15s out).
          // Only flicker the church lights [0 .. interiorLightBaseIntensities.length), leaving cottage lights steady.
          if (
            rec.kind === 'village' &&
            showInterior &&
            hi.organWorldPos &&
            hi.interiorLights &&
            hi.interiorLightBaseIntensities
          ) {
            const flicker = computeChurchLightFlicker(elapsed);
            const churchLightCount = Math.min(
              hi.interiorLights.length,
              hi.interiorLightBaseIntensities.length
            );
            for (let li = 0; li < churchLightCount; li++) {
              hi.interiorLights[li].intensity = hi.interiorLightBaseIntensities[li] * flicker;
            }
            if (hi.interiorLightBulbMat) {
              hi.interiorLightBulbMat.emissiveIntensity = 0.95 * flicker;
            }
          }
        } else if (rec.hotelInterior && rec.kind === 'village') {
          const hi = rec.hotelInterior;
          const [lx, lz] = worldToLocalXZ(px, pz, hi.worldX, hi.worldZ, hi.rotSteps);
          const nearChurch =
            py >= -1.0 &&
            py <= (hi.ceilY ?? 14.0) + 2.5 &&
            lx >= (hi.minX ?? -22.5) - 10.0 &&
            lx <= (hi.maxX ?? -8.3) + 10.0 &&
            lz >= (hi.minZ ?? -26.0) - 10.0 &&
            lz <= (hi.maxZ ?? -5.0) + 14.0;
          hi.isVisible = nearChurch;

          // Every 10 seconds, church lights flicker out for 5 seconds (15s cycle: 0..10s lit, 10..15s out)
          if (nearChurch && hi.organWorldPos && hi.interiorLights && hi.interiorLightBaseIntensities) {
            const flicker = computeChurchLightFlicker(elapsed);
            const churchLightCount = Math.min(
              hi.interiorLights.length,
              hi.interiorLightBaseIntensities.length
            );
            for (let li = 0; li < churchLightCount; li++) {
              hi.interiorLights[li].intensity = hi.interiorLightBaseIntensities[li] * flicker;
            }
            if (hi.interiorLightBulbMat) {
              hi.interiorLightBulbMat.emissiveIntensity = 0.95 * flicker;
            }
          }
        }
        if (rec.subwayStation) {
          let showUg = false;
          if (py < 0.15) {
            // Keep current station and immediate neighboring stations along E-W, N-S, 45° diagonal, and Blue Line visible
            const sameEWLine =
              Math.abs(rec.subwayStation.trackWorldCenter.z - pz) < 48 &&
              Math.abs(rec.subwayStation.worldX - px) < 185;
            const sameNSLine =
              Math.abs(rec.subwayStation.worldX - px) < 48 &&
              Math.abs(rec.subwayStation.worldZ - pz) < 155;
            showUg = sameEWLine || sameNSLine || sameDiagLine || nearBlueLine || distSq < 68 * 68;
          } else {
            const sdx = rec.subwayStation.stairWorldEntrance.x - px;
            const sdz = rec.subwayStation.stairWorldEntrance.z - pz;
            const ndx = rec.subwayStation.southStairWorldEntrance.x - px;
            const ndz = rec.subwayStation.southStairWorldEntrance.z - pz;
            showUg = sdx * sdx + sdz * sdz < 78 * 78 || ndx * ndx + ndz * ndz < 78 * 78;
          }
          // Keep stations adjacent to a nearby sunken Roman garden visible so trains & tunnel portals render cleanly
          if (!showUg) {
            for (let g = 0; g < cachedGardens.length; g++) {
              const rg = cachedGardens[g];
              const gdx = rg.worldX - px;
              const gdz = rg.worldZ - pz;
              if (gdx * gdx + gdz * gdz > 110 * 110) continue;
              const adjEW =
                rg.hasSubwayTracks &&
                Math.abs(rg.worldZ - rec.subwayStation.worldZ) < 5 &&
                Math.abs(rg.worldX - rec.subwayStation.worldX) <= GRID_STEP + 5;
              const adjNS =
                (rg.hasNSTunnel || rg.hasSouthNSTunnel || rg.hasNorthPedTunnel || rg.hasSouthPedTunnel) &&
                Math.abs(rg.worldX - rec.subwayStation.worldX) < 5 &&
                Math.abs(rg.worldZ - rec.subwayStation.worldZ) <= GRID_STEP + 5;
              if (adjEW || adjNS) {
                showUg = true;
                break;
              }
            }
          }
          if (!showUg && rec.bz === 0) {
            if (
              rec.bx === 6 &&
              Math.abs(px - GREEN_YARD_WEST_PORTAL_X) < 165 &&
              Math.abs(pz - 9.4) < 70
            ) {
              showUg = true;
            } else if (
              rec.bx === 14 &&
              Math.abs(px - GREEN_YARD_EAST_PORTAL_X) < 165 &&
              Math.abs(pz - 9.4) < 70
            ) {
              showUg = true;
            }
          }
          if (!showUg && nearRedYardPortal) {
            showUg = true;
          }
          if (rec.undergroundGroup) {
            rec.undergroundGroup.visible = showUg;
          }
          rec.subwayStation.isUndergroundVisible = rec.romanGarden
            ? surfaceVisible || showUg
            : showUg;
          if (rec.blueStation) {
            rec.blueStation.isUndergroundVisible = showUg;
          }
        } else if (rec.undergroundGroup) {
          // N-S transfer corridor, E-W inter-station subway tunnel, 45° diagonal Red Line tunnel, Blue Line tunnel, south entrance & yard portals
          const nearSouthEntry =
            rec.southSubwayEntrance !== undefined &&
            Math.hypot(rec.southSubwayEntrance.x - px, rec.southSubwayEntrance.z - pz) < 78;
          const nearRedLoopEntry =
            rec.redLoopEntrance !== undefined &&
            Math.hypot(rec.redLoopEntrance.x - px, rec.redLoopEntrance.z - pz) < 78;
          const sameEWSubway = py < 0.15 && Math.abs(dz) < 48 && Math.abs(dx) < 185;
          const sameNSSubway = py < 0.15 && Math.abs(dx) < 52 && Math.abs(dz) < 125;
          const nearYardPortal =
            ((rec.bx === 7 || rec.bx === 8) &&
              Math.abs(px - GREEN_YARD_WEST_PORTAL_X) < 165 &&
              Math.abs(pz - 9.4) < 70) ||
            ((rec.bx === 12 || rec.bx === 13) &&
              Math.abs(px - GREEN_YARD_EAST_PORTAL_X) < 165 &&
              Math.abs(pz - 9.4) < 70);
          rec.undergroundGroup.visible =
            nearSouthEntry ||
            nearRedLoopEntry ||
            sameEWSubway ||
            sameNSSubway ||
            sameDiagLine ||
            nearBlueLine ||
            nearYardPortal ||
            nearRedYardPortal;
          if (rec.blueStation) {
            rec.blueStation.isUndergroundVisible = rec.undergroundGroup.visible;
          }
        }
      } else {
        if (rec.subwayStation) {
          const keepYardSeamStation =
            nearRedYardPortal ||
            (rec.bz === 0 &&
              ((rec.bx === 6 &&
                Math.abs(px - GREEN_YARD_WEST_PORTAL_X) < 165 &&
                Math.abs(pz - 9.4) < 70) ||
                (rec.bx === 14 &&
                  Math.abs(px - GREEN_YARD_EAST_PORTAL_X) < 165 &&
                  Math.abs(pz - 9.4) < 70)));
          rec.subwayStation.isUndergroundVisible = keepYardSeamStation;
        }
        if (rec.blueStation) {
          rec.blueStation.isUndergroundVisible = false;
        }
        if (rec.undergroundGroup && !rec.subwayStation) {
          rec.undergroundGroup.visible = false;
        }
        if (rec.hotelInteriorGroup && rec.hotelInterior) {
          rec.hotelInteriorGroup.visible = false;
          rec.hotelInterior.isVisible = false;
        } else if (rec.hotelInterior) {
          rec.hotelInterior.isVisible = false;
        }
        if (rec.hotelInteriorShadowMesh) {
          rec.hotelInteriorShadowMesh.visible = false;
        }
      }
    }

    // Cull dynamic LOD1 large-geometry blocks AFTER high-detail blocks so any corner block
    // whose high-detail mesh is culled (e.g. (±3,±3) beyond 285m) immediately renders in low LOD.
    lodRootGroup.visible = showDistantSurface;
    if (showDistantSurface) {
      const lodFarMaxSq = (CITY_LOD_FADE_END + 8) * (CITY_LOD_FADE_END + 8);
      const lodNearMinSq = (LOD_IN_START - 12) * (LOD_IN_START - 12);
      for (let i = 0; i < cachedLodBlocks.length; i++) {
        const lodRec = cachedLodBlocks[i];
        const highRec = activeBlocks.get(lodRec.key);
        const highSurfaceVisible = Boolean(
          highRec && highRec.group.visible && highRec.surfaceGroup.visible
        );
        if (wireframeActive) {
          // In wireframe mode (no dissolve), fill every block not currently shown in high LOD
          lodRec.mesh.visible = !highSurfaceVisible && frustum.intersectsBox(lodRec.boundingBox);
          continue;
        }
        const bb = lodRec.boundingBox;
        const nearDx = fx < bb.min.x ? bb.min.x - fx : fx > bb.max.x ? fx - bb.max.x : 0;
        const nearDz = fz < bb.min.z ? bb.min.z - fz : fz > bb.max.z ? fz - bb.max.z : 0;
        if (nearDx * nearDx + nearDz * nearDz > lodFarMaxSq) {
          lodRec.mesh.visible = false;
          continue;
        }
        if (highSurfaceVisible) {
          const farDx = Math.max(Math.abs(fx - bb.min.x), Math.abs(fx - bb.max.x));
          const farDz = Math.max(Math.abs(fz - bb.min.z), Math.abs(fz - bb.max.z));
          if (farDx * farDx + farDz * farDz < lodNearMinSq) {
            lodRec.mesh.visible = false;
            continue;
          }
        }
        lodRec.mesh.visible = frustum.intersectsBox(bb);
      }
    }
  };

  const updateHotelDoors = (playerPos: THREE.Vector3, delta: number, elapsed = 0) => {
    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const onLobbyLevel = py >= -1.5 && py <= 6.2;

    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      const hi = rec.hotelInterior;
      if (!hi) continue;

      const dx = hi.worldX - px;
      const dz = hi.worldZ - pz;
      const distSq = dx * dx + dz * dz;

      if (hi.leftDoorPivot && hi.rightDoorPivot) {
        let targetOpen = 0;
        if (onLobbyLevel && distSq < 44 * 44) {
          const [lx, lz] = worldToLocalXZ(px, pz, hi.worldX, hi.worldZ, hi.rotSteps);
          const doorZ = hi.doorLocalZ ?? 17.3;
          if (Math.hypot(lx, lz - doorZ) <= 8.2) {
            targetOpen = 1;
          }
        }

        if (distSq >= 46 * 46) {
          hi.doorOpenAmount = 0;
        } else {
          hi.doorOpenAmount = THREE.MathUtils.damp(hi.doorOpenAmount, targetOpen, 8.2, delta);
          if (targetOpen === 0 && hi.doorOpenAmount < 0.004) {
            hi.doorOpenAmount = 0;
          }
        }

        const swingAngle = hi.doorOpenAmount * 1.48;
        hi.leftDoorPivot.rotation.y = swingAngle;
        hi.rightDoorPivot.rotation.y = -swingAngle;

        if (hi.doorCollider) {
          hi.doorCollider.maxY = hi.doorOpenAmount < 0.48 ? 5.0 : -10;
        }
      }

      if (hi.extraDoors && hi.extraDoors.length > 0) {
        const [lx, lz] = worldToLocalXZ(px, pz, hi.worldX, hi.worldZ, hi.rotSteps);
        for (let d = 0; d < hi.extraDoors.length; d++) {
          const ed = hi.extraDoors[d];
          let targetOpen = 0;
          if (
            distSq < 46 * 46 &&
            py >= ed.floorY - 0.5 &&
            py <= ed.floorY + 5.2 &&
            Math.hypot(lx - ed.localX, lz - ed.localZ) <= 6.8
          ) {
            targetOpen = 1;
          }
          if (distSq >= 48 * 48) {
            ed.openAmount = 0;
          } else {
            ed.openAmount = THREE.MathUtils.damp(ed.openAmount, targetOpen, 8.5, delta);
            if (targetOpen === 0 && ed.openAmount < HOTEL_DOOR_CLOSED_EPS) {
              ed.openAmount = 0;
            }
          }
          const swingAngle = ed.openAmount * 1.48;
          ed.leftPivot.rotation.y = swingAngle;
          ed.rightPivot.rotation.y = -swingAngle;
          ed.collider.maxY = ed.openAmount < 0.48 ? ed.floorY + 4.2 : -10;
        }
      }

      // Animate central open birdcage elevator & sliding metal lattice doors for nearby/visible hotels
      if (hi.elevator && (hi.isVisible || distSq < 58 * 58)) {
        const el = hi.elevator;
        const st = evalHotelElevatorState(el.floorYs, elapsed, el.phaseOffset);
        el.currentY = st.y;
        el.doorOpen = st.doorOpen;
        el.stoppedFloor = st.stoppedFloor;
        el.cabGroup.position.y = st.y;
        el.cabGroup.position.x = st.cabShudderX;
        el.cabGroup.rotation.z = st.cabShudderRoll;
        if (el.cabDoorGroup.userData.baseZ === undefined) {
          el.cabDoorGroup.userData.baseZ = el.cabDoorGroup.position.z;
        }
        el.cabDoorGroup.position.z =
          (el.cabDoorGroup.userData.baseZ as number) + st.doorShudderZ;
        const cabLeafScaleX = THREE.MathUtils.lerp(1.0, 0.14, st.doorOpen);
        for (let c = 0; c < el.cabDoorGroup.children.length; c++) {
          el.cabDoorGroup.children[c].scale.x = cabLeafScaleX;
        }

        for (let f = 0; f < el.floorDoorGroups.length; f++) {
          const isActiveFloor = st.stoppedFloor === f;
          const fOpen = isActiveFloor ? st.doorOpen : 0;
          const floorLeafScaleX = THREE.MathUtils.lerp(1.0, 0.14, fOpen);
          const fGrp = el.floorDoorGroups[f];
          if (fGrp.userData.baseZ === undefined) {
            fGrp.userData.baseZ = fGrp.position.z;
          }
          fGrp.position.z =
            (fGrp.userData.baseZ as number) + (isActiveFloor ? st.doorShudderZ : 0);
          for (let c = 0; c < fGrp.children.length; c++) {
            fGrp.children[c].scale.x = floorLeafScaleX;
          }
          const gateCol = el.floorGateColliders[f];
          gateCol.maxY = fOpen >= 0.45 ? -10 : el.floorYs[f] + 2.85;
        }

        el.cabFrontCollider.minY = st.y;
        el.cabFrontCollider.maxY = st.doorOpen >= 0.45 ? -10 : st.y + 2.85;

        if (el.cableMesh) {
          const cableTop = el.ceilY - 0.55;
          const cableBot = st.y + 3.04;
          const cableH = Math.max(0.1, cableTop - cableBot);
          el.cableMesh.scale.y = cableH;
          el.cableMesh.position.y = cableBot + cableH * 0.5;
        }
        if (el.counterweightMesh) {
          el.counterweightMesh.position.y = el.ceilY - 2.6 - (st.y - el.floorYs[0]);
        }
        if (el.cabLight) {
          el.cabGroup.updateWorldMatrix(true, false);
          el.cabLight.origin.set(0, 2.46, 0.10).applyMatrix4(el.cabGroup.matrixWorld);
        }
      }
    }

    const empireRec = activeBlocks.get(EMPIRE_BLOCK_KEY);
    if (empireRec?.empireSite) {
      empireState.updateEmpireCrane(empireRec.empireSite, playerPos, delta, elapsed);
    }
  };

  const getCollidersNear = (x: number, z: number): CollisionBox[] => {
    const bx = Math.round(x / GRID_STEP);
    const bz = Math.round(z / GRID_STEP);
    const out: CollisionBox[] = [];
    const visited = new Set<string>();
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const key = `${bx + dx},${bz + dz}`;
        visited.add(key);
        const rec = activeBlocks.get(key);
        if (rec) {
          for (let i = 0; i < rec.colliders.length; i++) {
            out.push(rec.colliders[i]);
          }
        }
      }
    }
    // Include waterfront piers & docked cargo ships that extend south over ocean blocks (bz >= 2)
    if (z >= SEAWALL_Z - 12.0) {
      for (let dx = -1; dx <= 1; dx++) {
        const wfKey = `${bx + dx},${WATERFRONT_BZ}`;
        if (visited.has(wfKey)) continue;
        const wfRec = activeBlocks.get(wfKey);
        if (wfRec) {
          for (let i = 0; i < wfRec.colliders.length; i++) {
            out.push(wfRec.colliders[i]);
          }
        }
      }
      for (let i = 0; i < titanicHarbor.colliders.length; i++) {
        out.push(titanicHarbor.colliders[i]);
      }
    }
    if (z <= -6940.0 && x >= -380.0 && x <= -95.0) {
      for (let i = 0; i < skiChalet.colliders.length; i++) {
        out.push(skiChalet.colliders[i]);
      }
    }
    if (
      x >= SALVAGE_CLEAR_MIN_X - 8.0 &&
      x <= SALVAGE_CLEAR_MAX_X + 8.0 &&
      z >= SALVAGE_CLEAR_MIN_Z - 8.0 &&
      z <= SALVAGE_CLEAR_MAX_Z + 8.0
    ) {
      for (let i = 0; i < salvageMarket.colliders.length; i++) {
        out.push(salvageMarket.colliders[i]);
      }
    }
    if (
      x >= SCIENCE_BASE_CLEAR_MIN_X - 8.0 &&
      x <= SCIENCE_BASE_CLEAR_MAX_X + 8.0 &&
      z >= SCIENCE_BASE_CLEAR_MIN_Z - 8.0 &&
      z <= SCIENCE_BASE_CLEAR_MAX_Z + 8.0
    ) {
      for (let i = 0; i < scienceInstallation.colliders.length; i++) {
        out.push(scienceInstallation.colliders[i]);
      }
    }
    if (x >= -2090.0 && x <= -2010.0 && z >= -600.0 && z <= 455.0) {
      for (let i = 0; i < industrialPier.colliders.length; i++) {
        out.push(industrialPier.colliders[i]);
      }
    }
    return out;
  };

  const getGroundHeightAt = (x: number, z: number, currentFootY: number): number => {
    if (z <= -6940.0 && x >= -380.0 && x <= -95.0) {
      const chaletY = skiChalet.getGroundHeightAt(x, z, currentFootY);
      if (chaletY !== null) {
        return chaletY;
      }
    }
    if (
      x >= SALVAGE_CLEAR_MIN_X &&
      x <= SALVAGE_CLEAR_MAX_X &&
      z >= SALVAGE_CLEAR_MIN_Z &&
      z <= SALVAGE_CLEAR_MAX_Z
    ) {
      const salvageY = salvageMarket.getGroundHeightAt(x, z, currentFootY);
      if (salvageY !== null) {
        return salvageY;
      }
    }
    if (
      x >= SCIENCE_BASE_CLEAR_MIN_X &&
      x <= SCIENCE_BASE_CLEAR_MAX_X &&
      z >= SCIENCE_BASE_CLEAR_MIN_Z &&
      z <= SCIENCE_BASE_CLEAR_MAX_Z
    ) {
      const scienceY = scienceInstallation.getGroundHeightAt(x, z, currentFootY);
      if (scienceY !== null) {
        return scienceY;
      }
    }
    const yardY = getGreenYardGroundHeightAt(x, z, currentFootY);
    if (yardY !== null) {
      return yardY;
    }
    const redYardY = getRedYardGroundHeightAt(x, z, currentFootY);
    if (redYardY !== null) {
      return redYardY;
    }
    const beachY = getCountryBeachGroundHeightAt(x, z, currentFootY);
    if (beachY !== null) {
      return beachY;
    }

    // Level grade crossings rise smoothly via gentle approach ramps to flush railhead height (0.296m)
    const wrCross = evalWestRailRoadCrossingY(seed, x, z, 0.25);
    if (wrCross && currentFootY > -1.0) {
      return wrCross.y;
    }

    // Union West Victorian Station platforms, concourse & ramps on block (-1, 0)
    if (x >= -111.5 && x <= -45.0 && z >= -28.0 && z <= 29.6) {
      // South cross-platform connecting all 3 platforms behind buffer stops
      if (x >= -111.0 && x <= -84.0 && z >= 27.6 && z <= 29.3) {
        if (x <= -107.35) {
          const t = THREE.MathUtils.clamp((29.3 - z) / 1.7, 0, 1);
          return THREE.MathUtils.lerp(0.14, WEST_RAIL_PLATFORM_Y, t);
        }
        return WEST_RAIL_PLATFORM_Y;
      }
      // West platform, Center island platform, East concourse platform
      if (z >= -27.6 && z <= 27.6) {
        if (x >= -111.0 && x <= -107.35) return WEST_RAIL_PLATFORM_Y;
        if (x >= -102.65 && x <= -99.35) return WEST_RAIL_PLATFORM_Y;
        if (x >= -94.65 && x <= -84.0) return WEST_RAIL_PLATFORM_Y;
      }
      // Grand concourse-to-platform ramp (lx ∈ [-14, -8] -> x ∈ [-84, -78])
      if (x > -84.0 && x <= -78.0 && z >= -21.0 && z <= 21.0) {
        const t = THREE.MathUtils.clamp((-78.0 - x) / 6.0, 0, 1);
        return THREE.MathUtils.lerp(0.20, WEST_RAIL_PLATFORM_Y, t);
      }
      // Concourse flagstone floor
      if (x > -78.0 && x <= -45.5 && z >= -27.6 && z <= 27.6) {
        return 0.20;
      }
    }

    // 20-block West Rail passing siding platforms & end ramps
    if (x >= -114.5 && x <= -95.5 && z <= -1300) {
      const sbz = Math.round(z / GRID_STEP);
      if (isWestRailSidingBz(sbz)) {
        const scz = sbz * GRID_STEP;
        const onEastPlat = x >= -99.55 && x <= -96.15;
        const onWestPlat = x >= -113.85 && x <= -110.45;
        if (onEastPlat || onWestPlat) {
          const az = Math.abs(z - scz);
          if (az <= 27.0) return WEST_RAIL_PLATFORM_Y;
          if (az <= 29.0) {
            const t = THREE.MathUtils.clamp((29.0 - az) / 2.0, 0, 1);
            return THREE.MathUtils.lerp(0.14, WEST_RAIL_PLATFORM_Y, t);
          }
        }
      }
    }

    // Roman Garden stone viaduct deck (leaves garden floor at y = -6.0 walkable underneath; trimmed to garden span)
    if (currentFootY > -2.0 && z < -35 && Math.abs(x - WEST_RAIL_X) <= 3.7) {
      const vbz = Math.round(z / GRID_STEP);
      if (isWestRailViaductAtBz(seed, vbz)) {
        const vlz = z - vbz * GRID_STEP;
        const vMinZ = isWestRailViaductAtBz(seed, vbz - 1) ? -35.0 : -24.5;
        const vMaxZ = isWestRailViaductAtBz(seed, vbz + 1) ? 35.0 : 24.5;
        if (vlz >= vMinZ && vlz <= vMaxZ) {
          return 0.18;
        }
      }
    }
    void WEST_RAIL_FLOOR_Y;

    const bx = Math.round(x / GRID_STEP);
    const bz = Math.round(z / GRID_STEP);

    // Check walkable harbor piers, boarding gangways, cargo ship decks, companionway stairs & bridges
    if (z >= SEAWALL_Z - 6.0) {
      for (let dx = -1; dx <= 1; dx++) {
        const wfRec = activeBlocks.get(`${bx + dx},${WATERFRONT_BZ}`);
        const hw = wfRec?.harborWalkable;
        if (!hw) continue;
        const lx = x - hw.worldX;
        const lz = z - hw.worldZ;
        if (
          lx < hw.minX - 0.5 ||
          lx > hw.maxX + 0.5 ||
          lz < hw.minZ - 0.5 ||
          lz > hw.maxZ + 0.5
        ) {
          continue;
        }
        let stairY: number | null = null;
        let stairDiff = Infinity;
        for (let i = 0; i < hw.stairs.length; i++) {
          const st = hw.stairs[i];
          if (
            lx >= st.minX - 0.14 &&
            lx <= st.maxX + 0.14 &&
            lz >= st.minZ - 0.14 &&
            lz <= st.maxZ + 0.14
          ) {
            const span = st.axis === 'z' ? st.maxZ - st.minZ : st.maxX - st.minX;
            const coord = st.axis === 'z' ? lz - st.minZ : lx - st.minX;
            const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
            const t = st.dir === 1 ? rawT : 1 - rawT;
            const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
            const deltaY = sy - currentFootY;
            if (deltaY >= -1.25 && deltaY <= 1.25 && Math.abs(deltaY) < stairDiff) {
              stairDiff = Math.abs(deltaY);
              stairY = sy;
            }
          }
        }
        if (stairY !== null) return stairY;

        let floorY: number | null = null;
        let floorDiff = Infinity;
        for (let i = 0; i < hw.floors.length; i++) {
          const fl = hw.floors[i];
          if (
            lx >= fl.minX - 0.14 &&
            lx <= fl.maxX + 0.14 &&
            lz >= fl.minZ - 0.14 &&
            lz <= fl.maxZ + 0.14
          ) {
            const deltaY = fl.y - currentFootY;
            if (deltaY <= 1.45 && Math.abs(deltaY) < floorDiff) {
              floorDiff = Math.abs(deltaY);
              floorY = fl.y;
            }
          }
        }
        if (floorY !== null) return floorY;
      }
    }

    const industrialGroundY = industrialPier.getGroundHeightAt(x, z, currentFootY);
    if (industrialGroundY !== null) {
      return industrialGroundY;
    }

    const riverGroundY = getRiverGroundHeightAt(seed, x, z, currentFootY);
    if (riverGroundY !== null) {
      return riverGroundY;
    }

    const harborGroundY = titanicHarbor.getGroundHeightAt(x, z, currentFootY);
    if (harborGroundY !== null) {
      return harborGroundY;
    }

    // Underground Green Line under-river curved cast-iron tunnel trackbed & maintenance walkways
    if (
      currentFootY < -3.4 &&
      bz <= 0 &&
      bz % 2 === 0 &&
      isRiverBlock(bx, bz) &&
      isGreenLineSubwayBlock(bx, bz)
    ) {
      const lz = z - bz * GRID_STEP;
      if (lz >= 3.8 && lz <= 15.0) {
        const dipY = evalGreenRiverTunnelDip(x, bz).dipY;
        const onWalkway = lz <= 4.82 || lz >= 13.98;
        return (onWalkway ? -6.52 : -7.12) + dipY;
      }
    }

    // World-space lookup for 45° Diagonal Red Line transfer stairs, mezzanine, and lower island platform
    if (currentFootY < -5.2) {
      const uWorld = (x + z) * Math.SQRT1_2;
      const vWorld = (-x + z) * Math.SQRT1_2;
      if (Math.abs(vWorld) <= 13.0) {
        const diagIdx = Math.round(uWorld / DIAG_STATION_SPACING);
        if (diagIdx < 0 && activeBlocks.has(`${diagIdx * 2},${diagIdx * 2}`)) {
          const scx = diagIdx * 2 * GRID_STEP;
          const scz = diagIdx * 2 * GRID_STEP;
          const lx = x - scx;
          const lz = z - scz;
          const lu = uWorld - diagIdx * DIAG_STATION_SPACING;
          const lv = vWorld;

          if (lx >= -16.75 && lx <= -9.45 && lz >= -10.5 && lz <= -7.1 && currentFootY > -12.0) {
            const t = THREE.MathUtils.clamp((lx + 16.6) / 7.0, 0, 1);
            return THREE.MathUtils.lerp(-6.0, DIAG_MEZZ_Y, t);
          }
          if (
            lu >= -14.25 &&
            lu <= -10.5 &&
            Math.abs(lv) <= 1.85 &&
            currentFootY > -12.5 &&
            currentFootY < -8.0
          ) {
            return DIAG_MEZZ_Y;
          }
          if (lu >= -10.65 && lu <= -2.55 && Math.abs(lv) <= 1.85 && currentFootY < -9.0) {
            const t = THREE.MathUtils.clamp((lu + 10.6) / 8.0, 0, 1);
            const sy = THREE.MathUtils.lerp(DIAG_MEZZ_Y, DIAG_FLOOR_Y, t);
            if (Math.abs(sy - currentFootY) <= 1.85) {
              return sy;
            }
          }
          if (Math.abs(lu) <= 24.8 && Math.abs(lv) <= 4.4 && currentFootY < -13.5) {
            return DIAG_FLOOR_Y;
          }
        }
      }
    }

    // World-space lookup for Union Station's 45° Red Line diagonal & Curved Blue Vault extending past ±35m into adjacent blocks
    if (
      currentFootY < -10.5 &&
      Math.abs(x) <= 42.5 &&
      Math.abs(z) <= 42.5 &&
      activeBlocks.has('0,0')
    ) {
      const vaultY = getUnionVaultGroundHeightAt(x, z, currentFootY);
      if (vaultY !== null) {
        return vaultY;
      }
    }

    const rec = activeBlocks.get(`${bx},${bz}`);
    if (!rec) {
      if (currentFootY < -20.5 && hasBlueTunnelFootprintAtBlock(bx, bz)) {
        return BLUE_RAIL_Y - 0.16;
      }
      return 0.0;
    }

    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;

    const loopY = getRedLineLoopGroundHeightAt(x, z, currentFootY);
    if (loopY !== null) {
      return loopY;
    }

    if (rec.blueStation && currentFootY < -4.8) {
      const blueY = getBlueStationGroundHeightAt(rec.blueStation, x, z, currentFootY);
      if (blueY !== null) {
        return blueY;
      }
    }

    if (rec.kind === 'union') {
      const vaultY = getUnionVaultGroundHeightAt(x - cx, z - cz, currentFootY);
      if (vaultY !== null) {
        return vaultY;
      }
    }

    if ((rec.hasBlueTunnel || hasBlueTunnelFootprintAtBlock(bx, bz)) && currentFootY < -20.5) {
      return BLUE_RAIL_Y - 0.16;
    }

    if (rec.kind !== 'union' && rec.subwayStation && !rec.romanGarden) {
      const st = rec.subwayStation;
      const [lx, lz] = worldToLocalXZ(x, z, cx, cz, st.rotSteps);
      const stairTopY = 0.14;

      if (
        currentFootY < 2.5 &&
        lx >= st.stairMinX - 0.1 &&
        lx <= st.stairMaxX + 0.1 &&
        lz >= st.stairTopZ &&
        lz <= st.stairBotZ
      ) {
        const t = THREE.MathUtils.clamp(
          (lz - st.stairTopZ) / (st.stairBotZ - st.stairTopZ),
          0,
          1
        );
        return THREE.MathUtils.lerp(stairTopY, -6.0, t);
      }

      if (
        lx >= st.stairMinX - 0.1 &&
        lx <= st.stairMaxX + 0.1 &&
        lz > st.stairBotZ &&
        lz <= st.platMinZ + 0.25 &&
        currentFootY < -1.1
      ) {
        return -6.0;
      }

      if (currentFootY < -1.1) {
        const inTransferX = lx >= -22.95 && lx <= -19.05;
        if (inTransferX) {
          if (lz >= -35.4 && lz < -11.0) return -6.0;
          if (lz >= -3.2 && lz <= 2.8 && currentFootY < -5.4) {
            const t = THREE.MathUtils.clamp((lz - -3.2) / 6.0, 0, 1);
            return THREE.MathUtils.lerp(-6.0, -10.2, t);
          }
          if (lz > 2.8 && lz < 16.4 && currentFootY <= -8.1) {
            return -10.2;
          }
          if (lz >= 16.4 && lz <= 22.4 && currentFootY < -5.4) {
            const t = THREE.MathUtils.clamp((lz - 16.4) / 6.0, 0, 1);
            return THREE.MathUtils.lerp(-10.2, -6.0, t);
          }
          if (lz > 22.4 && lz <= 35.4) {
            return -6.0;
          }
        }

        // East under-street entry corridor (x: 3.2..7.6, z: 26.2..35.0)
        if (lx >= 3.05 && lx <= 7.75 && lz >= 25.8 && lz <= 35.4) {
          return -6.0;
        }

        if (
          lx >= st.platMinX - 0.5 &&
          lx <= st.platMaxX + 0.5 &&
          ((lz >= st.platMinZ - 0.5 && lz <= st.platMaxZ + 0.5) ||
            (lz >= st.southPlatMinZ - 0.5 && lz <= st.southPlatMaxZ + 0.5))
        ) {
          return -6.0;
        }
      }
    } else if (!rec.romanGarden) {
      const lx = x - cx;
      const lz = z - cz;
      if (
        rec.southSubwayEntrance &&
        lx >= 7.5 &&
        lx <= 18.7 &&
        lz >= -24.7 &&
        lz <= -20.1
      ) {
        const t = THREE.MathUtils.clamp((18.6 - lx) / 11.0, 0, 1);
        return THREE.MathUtils.lerp(0.14, -6.0, t);
      }
      if (currentFootY < -1.1) {
        if (
          rec.southSubwayEntrance &&
          lx >= 3.05 &&
          lx <= 7.75 &&
          lz >= -35.4 &&
          lz <= -20.1
        ) {
          return -6.0;
        }
        if (
          bz <= -1 &&
          Math.abs(bx) % 2 === 0 &&
          Math.abs(bz) % 2 === 1 &&
          lx >= -22.95 &&
          lx <= -19.05 &&
          lz >= -35.4 &&
          lz <= 35.4
        ) {
          return -6.0;
        }
      }
    }

    if (
      currentFootY >= -1.0 &&
      Math.abs(z) <= 16.0 &&
      Math.abs(x) >= 39.72 &&
      Math.abs(x) <= 43.84
    ) {
      const ax = Math.abs(x);
      const az = Math.abs(z);
      const tX = ax <= 43.48 ? 1 : Math.max(0, Math.min(1, (43.84 - ax) / 0.36));
      const tZ = az <= 15.2 ? 1 : Math.max(0, Math.min(1, (16.0 - az) / 0.8));
      return 0.14 + 0.14 * Math.min(tX, tZ);
    }

    if (rec.romanGarden && currentFootY >= -11.5) {
      const rg = rec.romanGarden;
      const lx = x - cx;
      const lz = z - cz;

      if (currentFootY < -1.1) {
        // Intersecting N-S pedestrian transfer tunnel stubs (under street at x = -21.0)
        const hasSouthNS = rg.hasSouthNSTunnel ?? rg.hasNSTunnel;
        if (
          lx >= -23.15 &&
          lx <= -18.85 &&
          ((rg.hasNSTunnel && !rg.mergeNorth && lz <= -GARDEN_BASIN_HALF + 0.25) ||
            (hasSouthNS && !rg.mergeSouth && lz >= GARDEN_BASIN_HALF - 0.25))
        ) {
          return rg.floorY;
        }
        // Intersecting North/South station East pedestrian entry tunnel stubs (under street at x = 5.4)
        if (
          lx >= 3.05 &&
          lx <= 7.75 &&
          ((rg.hasNorthPedTunnel && !rg.mergeNorth && lz <= -GARDEN_BASIN_HALF + 0.25) ||
            (rg.hasSouthPedTunnel && !rg.mergeSouth && lz >= GARDEN_BASIN_HALF - 0.25))
        ) {
          return rg.floorY;
        }
      }

      if (isLocalInRomanGardenBasin(rg, lx, lz, 0)) {
        let stairY: number | null = null;
        for (let i = 0; i < rg.stairs.length; i++) {
          const st = rg.stairs[i];
          if (
            lx >= st.minX - 0.18 &&
            lx <= st.maxX + 0.18 &&
            lz >= st.minZ - 0.18 &&
            lz <= st.maxZ + 0.18
          ) {
            const span = st.axis === 'z' ? st.maxZ - st.minZ : st.maxX - st.minX;
            const coord = st.axis === 'z' ? lz - st.minZ : lx - st.minX;
            const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
            const t = st.dir === 1 ? rawT : 1 - rawT;
            const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
            // Solid masonry stairs have no walkable underside: always support players above or stepping onto them
            if (sy <= currentFootY + 1.65 && (stairY === null || sy > stairY)) {
              stairY = sy;
            }
          }
        }
        if (stairY !== null) return stairY;

        let floorY: number | null = null;
        for (let i = 0; i < rg.floors.length; i++) {
          const fl = rg.floors[i];
          if (
            lx >= fl.minX - 0.18 &&
            lx <= fl.maxX + 0.18 &&
            lz >= fl.minZ - 0.18 &&
            lz <= fl.maxZ + 0.18
          ) {
            if (fl.y <= currentFootY + 1.65 && (floorY === null || fl.y > floorY)) {
              floorY = fl.y;
            }
          }
        }
        if (floorY !== null) return floorY;
        return rg.floorY;
      }

      // Non-sunken surface cell on a Roman garden block (accounts for extended sidewalks across omitted roads)
      return getRomanGardenSurfaceY(rg, lx, lz);
    }

    if (rec.monorailStation) {
      const ms = rec.monorailStation;
      const [lu, lv] = localXZToMonoUV(x - cx, z - cz);

      let stairY: number | null = null;
      let stairDiff = Infinity;
      for (let i = 0; i < ms.stairs.length; i++) {
        const st = ms.stairs[i];
        if (
          lu >= st.minU - 0.18 &&
          lu <= st.maxU + 0.18 &&
          lv >= st.minV - 0.18 &&
          lv <= st.maxV + 0.18
        ) {
          const span = st.axis === 'u' ? st.maxU - st.minU : st.maxV - st.minV;
          const coord = st.axis === 'u' ? lu - st.minU : lv - st.minV;
          const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
          const t = st.dir === 1 ? rawT : 1 - rawT;
          const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
          const deltaY = sy - currentFootY;
          if (deltaY >= -1.25 && deltaY <= 1.25 && Math.abs(deltaY) < stairDiff) {
            stairDiff = Math.abs(deltaY);
            stairY = sy;
          }
        }
      }
      if (stairY !== null) return stairY;

      let floorY: number | null = null;
      let floorDiff = Infinity;
      for (let i = 0; i < ms.floors.length; i++) {
        const fl = ms.floors[i];
        if (
          lu >= fl.minU - 0.18 &&
          lu <= fl.maxU + 0.18 &&
          lv >= fl.minV - 0.18 &&
          lv <= fl.maxV + 0.18
        ) {
          const deltaY = fl.y - currentFootY;
          if (deltaY >= -1.65 && deltaY <= 1.45 && Math.abs(deltaY) < floorDiff) {
            floorDiff = Math.abs(deltaY);
            floorY = fl.y;
          }
        }
      }
      if (floorY !== null) return floorY;
    }

    if (rec.hotelInterior) {
      const hi = rec.hotelInterior;
      const [lx, lz] = worldToLocalXZ(x, z, cx, cz, hi.rotSteps);

      // Moving central open elevator cab floor (smooth vertical riding from lobby to top floor and back!)
      if (hi.elevator) {
        const el = hi.elevator;
        if (
          lx >= el.minX - 0.12 &&
          lx <= el.maxX + 0.12 &&
          lz >= el.minZ - 0.12 &&
          lz <= el.maxZ + 0.12 &&
          Math.abs(el.currentY + 0.135 - currentFootY) <= 2.2
        ) {
          return el.currentY + 0.135;
        }
      }

      // Helical spiral staircases (e.g. Chatsworth Spire 4-story Grand Lobby spiral around elevator shaft)
      if (hi.spiralStairs && hi.spiralStairs.length > 0) {
        let spiralY: number | null = null;
        let spiralDiff = Infinity;
        for (let i = 0; i < hi.spiralStairs.length; i++) {
          const sp = hi.spiralStairs[i];
          const dx = lx - sp.centerX;
          const dz = lz - sp.centerZ;
          const r = Math.hypot(dx, dz);
          if (r >= sp.innerR - 0.18 && r <= sp.outerR + 0.18) {
            const phi = Math.atan2(dz, dx);
            const dir = sp.totalAngle >= 0 ? 1 : -1;
            const absTotal = Math.abs(sp.totalAngle);
            const maxTurns = Math.ceil(absTotal / (Math.PI * 2)) + 1;
            let base = (phi - sp.startAngle) * dir;
            base = ((base % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
            for (let turn = -1; turn <= maxTurns; turn++) {
              const s = base + turn * Math.PI * 2;
              if (s < -0.10 || s > absTotal + 0.10) continue;
              const t = THREE.MathUtils.clamp(s / absTotal, 0, 1);
              const sy = THREE.MathUtils.lerp(sp.yLow, sp.yHigh, t);
              const deltaY = sy - currentFootY;
              if (deltaY >= -1.05 && deltaY <= 1.05 && Math.abs(deltaY) < spiralDiff) {
                spiralDiff = Math.abs(deltaY);
                spiralY = sy;
              }
            }
          }
        }
        if (spiralY !== null) return spiralY;
      }

      // Prefer any stair ramp whose elevation smoothly matches player's current foot height
      let stairY: number | null = null;
      let stairDiff = Infinity;
      for (let i = 0; i < hi.stairs.length; i++) {
        const st = hi.stairs[i];
        if (
          lx >= st.minX - 0.12 &&
          lx <= st.maxX + 0.12 &&
          lz >= st.minZ - 0.12 &&
          lz <= st.maxZ + 0.12
        ) {
          const span = st.axis === 'z' ? st.maxZ - st.minZ : st.maxX - st.minX;
          const coord = st.axis === 'z' ? lz - st.minZ : lx - st.minX;
          const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
          const t = st.dir === 1 ? rawT : 1 - rawT;
          const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
          const deltaY = sy - currentFootY;
          if (deltaY >= -0.95 && deltaY <= 0.95 && Math.abs(deltaY) < stairDiff) {
            stairDiff = Math.abs(deltaY);
            stairY = sy;
          }
        }
      }
      if (stairY !== null) return stairY;

      let floorY: number | null = null;
      let floorDiff = Infinity;
      for (let i = 0; i < hi.floors.length; i++) {
        const fl = hi.floors[i];
        if (
          lx >= fl.minX - 0.12 &&
          lx <= fl.maxX + 0.12 &&
          lz >= fl.minZ - 0.12 &&
          lz <= fl.maxZ + 0.12
        ) {
          const deltaY = fl.y - currentFootY;
          if (deltaY <= 1.45 && Math.abs(deltaY) < floorDiff) {
            floorDiff = Math.abs(deltaY);
            floorY = fl.y;
          }
        }
      }
      if (floorY !== null) return floorY;
    }

    if (rec.empireSite) {
      const empireY = empireState.getEmpireGroundHeightAt(rec.empireSite, x, z, currentFootY);
      if (empireY !== null) return empireY;
    }

    if (rec.harborWalkable && currentFootY >= -1.0) {
      const hw = rec.harborWalkable;
      const lx = x - hw.worldX;
      const lz = z - hw.worldZ;
      if (
        lx >= hw.minX - 0.5 &&
        lx <= hw.maxX + 0.5 &&
        lz >= hw.minZ - 0.5 &&
        lz <= hw.maxZ + 0.5
      ) {
        let stairY: number | null = null;
        let stairDiff = Infinity;
        for (let i = 0; i < hw.stairs.length; i++) {
          const st = hw.stairs[i];
          if (
            lx >= st.minX - 0.16 &&
            lx <= st.maxX + 0.16 &&
            lz >= st.minZ - 0.16 &&
            lz <= st.maxZ + 0.16
          ) {
            const span = st.axis === 'z' ? st.maxZ - st.minZ : st.maxX - st.minX;
            const coord = st.axis === 'z' ? lz - st.minZ : lx - st.minX;
            const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
            const t = st.dir === 1 ? rawT : 1 - rawT;
            const sy = THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
            const deltaY = sy - currentFootY;
            if (deltaY >= -1.25 && deltaY <= 1.25 && Math.abs(deltaY) < stairDiff) {
              stairDiff = Math.abs(deltaY);
              stairY = sy;
            }
          }
        }
        if (stairY !== null) return stairY;

        let floorY: number | null = null;
        let floorDiff = Infinity;
        for (let i = 0; i < hw.floors.length; i++) {
          const fl = hw.floors[i];
          if (
            lx >= fl.minX - 0.16 &&
            lx <= fl.maxX + 0.16 &&
            lz >= fl.minZ - 0.16 &&
            lz <= fl.maxZ + 0.16
          ) {
            const deltaY = fl.y - currentFootY;
            if (deltaY <= 1.45 && Math.abs(deltaY) < floorDiff) {
              floorDiff = Math.abs(deltaY);
              floorY = fl.y;
            }
          }
        }
        if (floorY !== null) return floorY;
      }
    }

    if (rec.plazaSunken && currentFootY >= -1.0) {
      const ps = rec.plazaSunken;
      const [lx, lz] = worldToLocalXZ(x, z, ps.worldX, ps.worldZ, ps.rotSteps);
      for (let i = 0; i < ps.stairs.length; i++) {
        const st = ps.stairs[i];
        if (
          lx >= st.minX - 0.12 &&
          lx <= st.maxX + 0.12 &&
          lz >= st.minZ - 0.12 &&
          lz <= st.maxZ + 0.12
        ) {
          const span = st.axis === 'z' ? st.maxZ - st.minZ : st.maxX - st.minX;
          const coord = st.axis === 'z' ? lz - st.minZ : lx - st.minX;
          const rawT = THREE.MathUtils.clamp(coord / span, 0, 1);
          const t = st.dir === 1 ? rawT : 1 - rawT;
          return THREE.MathUtils.lerp(st.yLow, st.yHigh, t);
        }
      }
      if (Math.abs(lx) < ps.basinHalf && Math.abs(lz) < ps.basinHalf) {
        return ps.floorY;
      }
    }

    if (rec.plazaNeighbors) {
      return getPlazaSurfaceY(rec.plazaNeighbors, x - cx, z - cz);
    }

    const localDx = Math.abs(x - cx);
    const localDz = z - cz;
    if (bz === WATERFRONT_BZ && localDx <= GRID_STEP / 2 && localDz >= 29 && localDz <= 35.05) {
      return 0.14;
    }
    if (rec.kind === 'mountain') {
      // Raised gravel & limestone tunnel-side maintenance apron (safe player ejection terrace)
      if (
        x >= WEST_RAIL_X + 3.4 &&
        x <= WEST_RAIL_X + 9.8 &&
        z >= WEST_RAIL_TUNNEL_PORTAL_Z + 1.5 &&
        z <= WEST_RAIL_TUNNEL_PORTAL_Z + 24.5
      ) {
        return 0.14;
      }
      return Math.max(0.0, getMountainHeightAt(seed, x, z));
    }
    if (isWildernessBlockKind(rec.kind)) {
      const terrainY = Math.max(
        getCountryTerrainHeightAt(seed, x, z),
        getMountainHeightAt(seed, x, z)
      );
      if (
        Math.hypot(bx, bz) < COUNTRY_WILDERNESS_BLOCKS &&
        localDx <= BLOCK_SIZE / 2 + 0.4 &&
        Math.abs(localDz) <= BLOCK_SIZE / 2 + 0.4
      ) {
        return terrainY + 0.045;
      }
      return terrainY;
    }
    if (rec.kind === 'farm' || rec.kind === 'village') {
      const terrainY = Math.max(
        getCountryTerrainHeightAt(seed, x, z),
        getMountainHeightAt(seed, x, z)
      );
      if (localDx <= BLOCK_SIZE / 2 + 0.4 && Math.abs(localDz) <= BLOCK_SIZE / 2 + 0.4) {
        return terrainY + 0.045;
      }
      return terrainY;
    }
    if (localDx <= BLOCK_SIZE / 2 && Math.abs(localDz) <= BLOCK_SIZE / 2) {
      return rec.kind === 'hotel' || rec.kind === 'union' ? 0.18 : 0.14;
    }
    return 0.0;
  };

  const getActiveSubwayZones = (): SubwayStationZone[] => cachedSubwayZones;
  const getAllArtifacts = (): WorldArtifact[] => cachedArtifacts;
  const getAllLightAnchors = (): LightAnchor[] => cachedLightAnchors;
  const getSkyObstacles = (): CollisionBox[] => cachedSkyObstacles;
  const getOpenPlazas = (): Array<{ x: number; z: number }> => cachedOpenPlazas;
  const isHotelInteriorVisible = (hotelKey: string): boolean => {
    if (lastClosedHotelKey !== null) {
      return hotelKey === lastClosedHotelKey;
    }
    if (hotelKey === 'titanic_interior') {
      return titanicHarbor.isInteriorVisible();
    }
    if (hotelKey === CHATSWORTH_COMPLEX_HOTEL_KEY) {
      for (let i = 0; i < cachedBlocks.length; i++) {
        const rec = cachedBlocks[i];
        if (rec.kind === 'chatsworth' && rec.hotelInterior?.isVisible) {
          return true;
        }
      }
      return false;
    }
    const rec = activeBlocks.get(hotelKey);
    return Boolean(rec?.hotelInterior?.isVisible);
  };

  const getBlockAt = (x: number, z: number): CityBlockRecord | undefined => {
    const bx = Math.round(x / GRID_STEP);
    const bz = Math.round(z / GRID_STEP);
    return activeBlocks.get(`${bx},${bz}`);
  };

  const findNearestHotelEntrance = (x: number, z: number): THREE.Vector3 | null => {
    let best: THREE.Vector3 | null = null;
    let bestDist = Infinity;
    for (const rec of activeBlocks.values()) {
      if (rec.kind !== 'hotel') continue;
      const cx = rec.bx * GRID_STEP;
      const cz = rec.bz * GRID_STEP;
      const dist = Math.hypot(cx - x, cz - z);
      if (dist < bestDist) {
        bestDist = dist;
        const rotSteps = getHotelRotSteps(seed, rec.bx, rec.bz);
        const angle = rotSteps * (Math.PI / 2);
        const cos = Math.round(Math.cos(angle));
        const sin = Math.round(Math.sin(angle));
        best = new THREE.Vector3(cx + 28 * sin, 1.72, cz + 28 * cos);
      }
    }
    return best;
  };

  const findNearestSubwayEntrance = (
    x: number,
    z: number
  ): { position: THREE.Vector3; yaw: number } | null => {
    let best: { position: THREE.Vector3; yaw: number } | null = null;
    let bestDist = Infinity;
    for (const rec of activeBlocks.values()) {
      const st = rec.subwayStation;
      if (st) {
        let wx: number;
        let wz: number;
        let wy = rec.kind === 'union' ? 1.90 : 1.86;
        let yaw: number;
        if (rec.kind === 'union') {
          wx = st.worldX - 3.6;
          wz = st.worldZ - 21.3;
          yaw = Math.PI / 2;
        } else if (rec.romanGarden) {
          if (!rec.romanGarden.mergeNorth) {
            wx = st.worldX - 13.8;
            wz = st.worldZ - 23.0;
            yaw = -Math.PI / 2;
          } else if (!rec.romanGarden.mergeSouth) {
            wx = st.worldX + 21.3;
            wz = st.worldZ + 23.0;
            yaw = Math.PI / 2;
          } else {
            wx = st.worldX - 8.5;
            wz = st.worldZ + 3.0;
            wy = -4.28;
            yaw = Math.PI;
          }
        } else {
          [wx, wz] = localToWorldXZ(
            (st.stairMinX + st.stairMaxX) * 0.5,
            st.stairTopZ - 2.5,
            st.worldX,
            st.worldZ,
            st.rotSteps
          );
          const angle = st.rotSteps * (Math.PI / 2);
          yaw = Math.PI + angle;
        }
        const dist = Math.hypot(wx - x, wz - z);
        if (dist < bestDist) {
          bestDist = dist;
          best = {
            position: new THREE.Vector3(wx, wy, wz),
            yaw,
          };
        }
      }
      if (rec.southSubwayEntrance) {
        const sx = rec.southSubwayEntrance.x + 2.5;
        const sz = rec.southSubwayEntrance.z;
        const dist = Math.hypot(sx - x, sz - z);
        if (dist < bestDist) {
          bestDist = dist;
          best = {
            position: new THREE.Vector3(sx, 1.86, sz),
            yaw: Math.PI / 2,
          };
        }
      }
    }
    return best;
  };

  const getVisibleHotelDoors = (): DynamicHotelDoorState[] => {
    if (blueTunnelOnlyMode) {
      cachedDoorStates.length = 0;
      return cachedDoorStates;
    }
    let idx = 0;
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      const hi = rec.hotelInterior;
      if (!hi || !hi.leftDoorPivot || !hi.rightDoorPivot) continue;
      const visible = Boolean(
        rec.group.visible &&
          (rec.surfaceGroup.visible || rec.hotelShellGroup?.visible || hi.isVisible)
      );
      let entry: DynamicHotelDoorState;
      if (idx < cachedDoorStates.length) {
        entry = cachedDoorStates[idx];
        entry.key = rec.key;
        entry.visible = visible;
        entry.doorOpenAmount = hi.doorOpenAmount;
        entry.leftDoorPivot = hi.leftDoorPivot;
        entry.rightDoorPivot = hi.rightDoorPivot;
      } else {
        entry = {
          key: rec.key,
          visible,
          doorOpenAmount: hi.doorOpenAmount,
          leftDoorPivot: hi.leftDoorPivot,
          rightDoorPivot: hi.rightDoorPivot,
          elevatorDoorGroups: [],
        };
        cachedDoorStates.push(entry);
      }

      if (!entry.elevatorDoorGroups) {
        entry.elevatorDoorGroups = [];
      }
      entry.elevatorDoorGroups.length = 0;
      if (visible && hi.isVisible && hi.elevator) {
        entry.elevatorCabGroup = hi.elevator.cabGroup;
        entry.elevatorDoorGroups.push(hi.elevator.cabDoorGroup);
        for (let f = 0; f < hi.elevator.floorDoorGroups.length; f++) {
          entry.elevatorDoorGroups.push(hi.elevator.floorDoorGroups[f]);
        }
      } else {
        entry.elevatorCabGroup = undefined;
      }
      idx++;
    }
    cachedDoorStates.length = idx;
    return cachedDoorStates;
  };

  const getSurfaceOccluders = (): StaticOccluderRecord[] => cachedSurfaceOccluders;
  const getUndergroundOccluders = (): StaticOccluderRecord[] => {
    cachedVisibleUgOccluders.length = 0;
    if (lastClosedHotelKey !== null) return cachedVisibleUgOccluders;
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      if (!rec.undergroundGroup?.visible || !rec.undergroundOccluders) continue;
      const occs = rec.undergroundOccluders;
      for (let j = 0; j < occs.length; j++) {
        cachedVisibleUgOccluders.push(occs[j]);
      }
    }
    return cachedVisibleUgOccluders;
  };
  const cachedVisibleTunnelLights: ConeLightData[] = [];
  const getVisibleTunnelLights = (): ConeLightData[] => {
    cachedVisibleTunnelLights.length = 0;
    if (lastClosedHotelKey !== null) return cachedVisibleTunnelLights;
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      if (!rec.undergroundGroup?.visible) continue;
      if (rec.tunnelLights) {
        const lights = rec.tunnelLights;
        for (let j = 0; j < lights.length; j++) {
          cachedVisibleTunnelLights.push(lights[j]);
        }
      }
      if (rec.blueStation?.undergroundLights) {
        const bLights = rec.blueStation.undergroundLights;
        for (let j = 0; j < bLights.length; j++) {
          cachedVisibleTunnelLights.push(bLights[j]);
        }
      }
    }
    return cachedVisibleTunnelLights;
  };
  const getVisibleHotelInteriorOccluders = (): StaticOccluderRecord[] => {
    cachedInteriorOccluders.length = 0;
    if (blueTunnelOnlyMode) return cachedInteriorOccluders;
    if (lastClosedHotelKey === null && titanicHarbor.isInteriorVisible()) {
      for (let j = 0; j < titanicHarbor.interiorOccluders.length; j++) {
        cachedInteriorOccluders.push(titanicHarbor.interiorOccluders[j]);
      }
    }
    for (let i = 0; i < cachedBlocks.length; i++) {
      const hi = cachedBlocks[i].hotelInterior;
      if (!hi || !hi.isVisible || !hi.interiorOccluders) continue;
      for (let j = 0; j < hi.interiorOccluders.length; j++) {
        cachedInteriorOccluders.push(hi.interiorOccluders[j]);
      }
    }
    return cachedInteriorOccluders;
  };

  const getVisibleHotelInteriorLights = (out: ConeLightData[]): void => {
    out.length = 0;
    if (blueTunnelOnlyMode) return;
    if (lastClosedHotelKey === null && titanicHarbor.isInteriorVisible()) {
      for (let j = 0; j < titanicHarbor.interiorLights.length; j++) {
        if (titanicHarbor.interiorLights[j].intensity > 0.005) {
          out.push(titanicHarbor.interiorLights[j]);
        }
      }
    }
    for (let i = 0; i < cachedBlocks.length; i++) {
      const hi = cachedBlocks[i].hotelInterior;
      if (!hi || !hi.isVisible || !hi.interiorLights) continue;
      for (let j = 0; j < hi.interiorLights.length; j++) {
        out.push(hi.interiorLights[j]);
      }
    }
  };

  const getVisibleMonorailStationLights = (out: ConeLightData[]): void => {
    out.length = 0;
    if (lastPlayerInsideHotel || blueTunnelOnlyMode) return;
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      if (!rec.group.visible || !rec.monorailGroup?.visible || !rec.monorailStation?.stationLights) {
        continue;
      }
      for (let j = 0; j < rec.monorailStation.stationLights.length; j++) {
        out.push(rec.monorailStation.stationLights[j]);
      }
    }
  };

  const getVisibleYardLights = (out: ConeLightData[]): void => {
    out.length = 0;
    if (lastPlayerInsideHotel || blueTunnelOnlyMode) return;
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      if (!rec.group.visible || !rec.surfaceGroup.visible || !rec.greenYardLights) continue;
      for (let j = 0; j < rec.greenYardLights.length; j++) {
        out.push(rec.greenYardLights[j]);
      }
    }
  };

  const updateGreenYardSignals = (sim: GreenYardSimulation): void => {
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      if (rec.kind === 'green_yard' && rec.group.visible && rec.surfaceGroup.visible && rec.greenYardSignals) {
        greenYard.updateGreenYardSignals(rec, sim);
      }
    }
  };

  const getVisibleShoreLights = (
    camPos: THREE.Vector3,
    frustum: THREE.Frustum,
    out: ConeLightData[]
  ): void => {
    out.length = 0;
    const maxDistSq = 78 * 78;
    if (titanicHarbor.isNearHarbor()) {
      for (let i = 0; i < titanicHarbor.shoreLights.length; i++) {
        const sl = titanicHarbor.shoreLights[i];
        if (sl.intensity <= 0.005) continue;
        if (sl.origin.distanceToSquared(camPos) > maxDistSq) continue;
        carSphereScratch.set(sl.origin, sl.range);
        if (!frustum.intersectsSphere(carSphereScratch)) continue;
        out.push(sl);
      }
    }
    if (industrialPier.isNearComplex()) {
      for (let i = 0; i < industrialPier.shoreLights.length; i++) {
        const sl = industrialPier.shoreLights[i];
        if (sl.intensity <= 0.005) continue;
        if (sl.origin.distanceToSquared(camPos) > maxDistSq) continue;
        carSphereScratch.set(sl.origin, sl.range);
        if (!frustum.intersectsSphere(carSphereScratch)) continue;
        out.push(sl);
      }
    }
    if (skiChalet.isNearRegion()) {
      for (let i = 0; i < skiChalet.coneLights.length; i++) {
        const cl = skiChalet.coneLights[i];
        if (cl.intensity <= 0.005) continue;
        if (cl.origin.distanceToSquared(camPos) > maxDistSq) continue;
        carSphereScratch.set(cl.origin, cl.range);
        if (!frustum.intersectsSphere(carSphereScratch)) continue;
        out.push(cl);
      }
    }
    if (salvageMarket.isNearRegion()) {
      for (let i = 0; i < salvageMarket.coneLights.length; i++) {
        const cl = salvageMarket.coneLights[i];
        if (cl.intensity <= 0.005) continue;
        if (cl.origin.distanceToSquared(camPos) > maxDistSq) continue;
        carSphereScratch.set(cl.origin, cl.range);
        if (!frustum.intersectsSphere(carSphereScratch)) continue;
        out.push(cl);
      }
    }
    if (scienceInstallation.isNearRegion()) {
      for (let i = 0; i < scienceInstallation.coneLights.length; i++) {
        const cl = scienceInstallation.coneLights[i];
        if (cl.intensity <= 0.005) continue;
        if (cl.origin.distanceToSquared(camPos) > maxDistSq) continue;
        carSphereScratch.set(cl.origin, cl.range);
        if (!frustum.intersectsSphere(carSphereScratch)) continue;
        out.push(cl);
      }
    }
    if (out.length > 1) {
      out.sort(
        (a, b) => a.origin.distanceToSquared(camPos) - b.origin.distanceToSquared(camPos)
      );
    }
  };

  const appendLandmarkSearchlights = (camPos: THREE.Vector3, out: ConeLightData[]): void => {
    botanicalGardens.getLighthouseSearchlight(camPos, out);
  };

  const getVisibleCarHeadlights = (
    playerPos: THREE.Vector3,
    frustum: THREE.Frustum,
    out: StaticCarHeadlightRig[]
  ): void => {
    out.length = 0;
    carSortScratch.length = 0;
    const maxDistSq = 72 * 72;

    for (let i = 0; i < cachedCarRigs.length; i++) {
      const rig = cachedCarRigs[i];
      const dx = rig.boundsCenter.x - playerPos.x;
      const dz = rig.boundsCenter.z - playerPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > maxDistSq) continue;

      carSphereScratch.set(rig.boundsCenter, rig.boundsRadius);
      if (!frustum.intersectsSphere(carSphereScratch)) continue;

      carSortScratch.push({ rig, distSq });
    }

    carSortScratch.sort((a, b) => a.distSq - b.distSq);
    const limit = Math.min(4, carSortScratch.length);
    for (let i = 0; i < limit; i++) {
      out.push(carSortScratch[i].rig);
    }
  };

  const getNearbyParkedCarObstacles = (
    px: number,
    pz: number,
    maxDist: number,
    out: TrafficVehicleObstacle[]
  ): void => {
    const maxDistSq = maxDist * maxDist;
    for (let i = 0; i < cachedParkedCars.length; i++) {
      const car = cachedParkedCars[i];
      const dx = car.x - px;
      const dz = car.z - pz;
      if (dx * dx + dz * dz <= maxDistSq) {
        out.push(car);
      }
    }
  };

  const setCargoShipsVisible = (visible: boolean): void => {
    if (cargoShipsVisible === visible) return;
    cargoShipsVisible = visible;
    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      if (rec.cargoShipGroup) {
        rec.cargoShipGroup.visible = cargoShipsVisible && rec.surfaceGroup.visible;
      }
      if (rec.cargoShipShadowMesh) {
        rec.cargoShipShadowMesh.visible = cargoShipsVisible && rec.surfaceGroup.visible;
      }
    }
    rebuildSurfaceOccluders();
  };

  const areCargoShipsVisible = (): boolean => cargoShipsVisible;

  const syncBeachWaterMaterials = (): void => {
    const oceanMat = getActiveOceanMaterial();
    for (let i = 0; i < cachedBlocks.length; i++) {
      const bw = cachedBlocks[i].beachWaterMesh;
      if (bw) bw.material = oceanMat;
    }
  };

  const setWaterShaderMode = (mode: WaterShaderMode): void => {
    currentWaterMode = mode;
    titanicHarbor.setWaterShaderMode(mode);
    riverBlock.setWaterShaderMode(mode);
    syncBeachWaterMaterials();
  };

  const setSpecularEnabled = (enabled: boolean): void => {
    specularLightingEnabled = enabled;
    titanicHarbor.setSpecularEnabled(enabled);
    industrialPier.setSpecularEnabled(enabled);
    riverBlock.setSpecularEnabled(enabled);
    syncBeachWaterMaterials();
  };

  const setAtmosphereSun = (sunAmount: number): void => {
    riverBlock.setAtmosphereSun(sunAmount);
  };

  const setFountainParticleScale = (scale: number): void => {
    builderCtx.fountainParticles.setParticleScale(scale);
  };

  const getFountainParticleStats = () => ({
    scale: builderCtx.fountainParticles.getParticleScale(),
    counts: builderCtx.fountainParticles.getDrawCounts(),
  });

  const updateFountainParticles = (
    elapsed: number,
    pointScale: number,
    camPos: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number,
    highlightsEnabled: boolean
  ): void => {
    riverBlock.update(elapsed);
    builderCtx.fountainParticles.update(
      elapsed,
      pointScale,
      camPos,
      fogColor,
      fogDensity,
      highlightsEnabled
    );
  };

  const computeChurchLightFlicker = (elapsed: number): number => {
    const cycleT = ((elapsed % 15.0) + 15.0) % 15.0;
    if (cycleT >= 9.35 && cycleT < 10.0) {
      const u = (cycleT - 9.35) / 0.65;
      const sputter = Math.sin(u * 38.0) * 0.5 + 0.5;
      const stutter = Math.sin(u * 83.0) > -0.15 ? 1.0 : 0.08;
      return Math.max(0, (1.0 - u) * sputter * stutter);
    }
    if (cycleT >= 10.0 && cycleT < 14.55) {
      return 0.0;
    }
    if (cycleT >= 14.55) {
      const u = (cycleT - 14.55) / 0.45;
      const sputter = Math.sin(u * 34.0) > -0.25 ? 1.0 : 0.12;
      return THREE.MathUtils.clamp(u * 1.15 * sputter, 0, 1);
    }
    return 1.0;
  };

  const _churchOrganStatus: ChurchOrganAudioStatus = {
    proximity: 0,
    insideChurch: false,
    pan: 0,
    lightsOut: false,
    lightLevel: 1,
  };

  const getChurchOrganAudioStatus = (
    playerPos: THREE.Vector3,
    playerYaw: number,
    elapsed: number
  ): ChurchOrganAudioStatus => {
    let bestProx = 0;
    let bestInside = false;
    let bestPan = 0;
    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);

    for (let i = 0; i < cachedBlocks.length; i++) {
      const rec = cachedBlocks[i];
      if (rec.kind !== 'village' || !rec.hotelInterior?.organWorldPos) continue;
      const hi = rec.hotelInterior;
      const organPos = hi.organWorldPos!;
      const [lx, lz] = worldToLocalXZ(playerPos.x, playerPos.z, hi.worldX, hi.worldZ, hi.rotSteps);
      const minX = hi.minX ?? -22.2;
      const maxX = hi.maxX ?? -8.6;
      const minZ = hi.minZ ?? -25.7;
      const maxZ = hi.maxZ ?? -5.3;
      const ceilY = hi.ceilY ?? 12.0;

      const insideChurch =
        playerPos.y >= 0.15 &&
        playerPos.y <= ceilY + 0.4 &&
        lx >= minX + 0.15 &&
        lx <= maxX - 0.15 &&
        lz >= minZ + 0.15 &&
        lz <= maxZ - 0.15;

      let prox = 0;
      if (insideChurch) {
        const distToOrgan = playerPos.distanceTo(organPos);
        prox = Math.min(1, 0.80 + 0.20 * Math.max(0, 1 - distToOrgan / 18.0));
      } else if (playerPos.y >= -0.5 && playerPos.y <= ceilY + 2.5) {
        const dxOut = lx < minX ? minX - lx : lx > maxX ? lx - maxX : 0;
        const dzOut = lz < minZ ? minZ - lz : lz > maxZ ? lz - maxZ : 0;
        const edgeDist = Math.hypot(dxOut, dzOut);
        if (edgeDist < 6.5) {
          // Slightly stronger right at the open South portico doorway
          const atDoorBonus = lz > maxZ && Math.abs(lx - (minX + maxX) * 0.5) < 3.6 ? 0.12 : 0;
          prox = Math.max(0, (1 - edgeDist / 6.5) * (0.38 + atDoorBonus));
        }
      }

      if (prox > bestProx) {
        bestProx = prox;
        bestInside = insideChurch;
        const dx = organPos.x - playerPos.x;
        const dz = organPos.z - playerPos.z;
        const horiz = Math.hypot(dx, dz);
        bestPan =
          horiz > 0.35
            ? THREE.MathUtils.clamp((dx * rightX + dz * rightZ) / Math.max(horiz, 2.2), -1, 1) * 0.72
            : 0;
      }
    }

    const lightLevel = computeChurchLightFlicker(elapsed);
    _churchOrganStatus.proximity = bestProx;
    _churchOrganStatus.insideChurch = bestInside;
    _churchOrganStatus.pan = bestPan;
    _churchOrganStatus.lightLevel = lightLevel;
    _churchOrganStatus.lightsOut = lightLevel < 0.35;
    return _churchOrganStatus;
  };

  return {
    rootGroup,
    shadowVolumeRoot,
    activeBlocks,
    updateAroundPlayer,
    isBlueTunnelOnlyMode,
    isBlueExitRamping,
    didStreamHeavyWorkThisFrame,
    cullBlocks,
    updateHotelDoors,
    getVisibleHotelDoors,
    getSurfaceOccluders,
    getUndergroundOccluders,
    getVisibleHotelInteriorOccluders,
    getVisibleHotelInteriorLights,
    getVisibleMonorailStationLights,
    getVisibleYardLights,
    updateGreenYardSignals,
    getVisibleShoreLights,
    appendLandmarkSearchlights,
    getVisibleCarHeadlights,
    getNearbyParkedCarObstacles,
    getCollidersNear,
    getGroundHeightAt,
    isOpenAirAt,
    getOpenAirFactor,
    isNearSubwayGarden,
    isNearMonorail,
    isNearGreenYard,
    isNearRedYard,
    isNearEmpire,
    isOnEmpireCrane,
    getEmpireLocationInfo,
    appendDynamicEmpireOccluders,
    appendDirectionalEmpireOccluders,
    getActiveSubwayZones,
    getVisibleTunnelLights,
    getAllArtifacts,
    getAllLightAnchors,
    getSkyObstacles,
    getOpenPlazas,
    isHotelInteriorVisible,
    isInsideHotelAt,
    getNearbyRainShelters,
    getNearbyRainSpouts,
    getActiveClosedHotelKey: () => lastClosedHotelKey,
    getChurchOrganAudioStatus,
    getHotelLocationInfo,
    getStreetcarNetwork: () => streetcarNetwork,
    getSkiChaletSystem: () => skiChalet,
    getSalvageMarketSystem: () => salvageMarket,
    getScienceInstallationSystem: () => scienceInstallation,
    getIndustrialPierSystem: () => industrialPier,
    getPeopleShatterSystem: () => streetProps.peopleShatter,
    getBlockAt,
    findNearestHotelEntrance,
    findNearestSubwayEntrance,
    setCargoShipsVisible,
    areCargoShipsVisible,
    setWaterShaderMode,
    setSpecularEnabled,
    setAtmosphereSun,
    setFountainParticleScale,
    getFountainParticleStats,
    updateFountainParticles,
    setFlightLodMode,
    isFlightLodMode,
    updateFlightLod,
    dispose: () => {
      for (const rec of activeBlocks.values()) {
        disposeBlockRecord(rec);
      }
      activeBlocks.clear();
      for (const lodRec of lodBlocks.values()) {
        if (lodRec) {
          lodRootGroup.remove(lodRec.mesh);
          lodRec.mesh.geometry.dispose();
        }
      }
      lodBlocks.clear();
      cachedLodBlocks.length = 0;
      lastGroundStreamBx = Number.NaN;
      lastGroundStreamBz = Number.NaN;
      groundStreamComplete = false;
      blueTunnelOnlyMode = false;
      blueExitRampActive = false;
      blueExitCooldownFrames = 0;
      blueExitNextWorkMs = 0;
      surfaceOccludersDirty = false;
      carHeadlightsDirty = false;
      disposeFlightLodChunks();
      blockLod.dispose();
      rebuildCaches();
      empireLandmark.dispose();
      titanicHarbor.dispose();
      industrialPier.dispose();
      skiChalet.dispose();
      salvageMarket.dispose();
      scienceInstallation.dispose();
      riverBlock.dispose();
      streetProps.peopleShatter.dispose();
      builderCtx.dispose();
    },
  };
}
