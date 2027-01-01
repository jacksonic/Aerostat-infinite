import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AtmospherePreset,
  CollisionBox,
  ConeLightData,
  ExplorerTelemetry,
  FidelityLevel,
  FidelityMode,
  HighlightsMode,
  LadderPromptState,
  LightAnchor,
  PlayerPose,
  RainSpoutPoint,
  StaticCarHeadlightRig,
  StaticOccluderRecord,
  TrafficVehicleObstacle,
  WaterShaderMode,
  WeatherMode,
  WorldArtifact,
  WorldLadder,
  isDaytimePreset,
} from '../types/world';
import { formatStreetAddress, getCompassBearing } from '../utils/prng';
import { AtmosphericAudioEngine } from './audioEngine';
import { CityGenerator, GRID_STEP, createCityGenerator } from './cityGenerator';
import { MaterialLibrary, createMaterialLibrary } from './materials';
import { PerformanceMonitor } from './performanceMonitor';
import {
  BOTANICAL_CENTER_X,
  BOTANICAL_CENTER_Z,
  DIAG_STATION_SPACING,
  DIAG_TRACK_V,
  MONO_FLOOR_Y,
  MONO_LOOP_LEN,
  MONO_PLAT_HALF_U,
  MONO_STATION_SPACING,
  MONO_TRACK_V,
  RED_LINE_MAX_STATION_IDX,
  RED_LOOP_CENTER_X,
  RED_LOOP_CENTER_Z,
  RED_LOOP_LEN,
  RED_UNION_Q,
  evalRedTrackFloorY,
} from './generators/shared';
import {
  MONO_CAR_OFFSETS,
  MONO_CAR_PITCH,
  MonoCarPose,
  evalMonoCarPoseOnTrack,
} from './generators/monorailTrain';
import {
  findNearestMonoStationByQ,
  setActiveMonoTrackSeed,
} from './generators/monorailPath';
import {
  RideableTrainState,
  SUBWAY_CAR_OFFSETS,
  SUBWAY_DIAG_TRAIN_FLOOR_WORLD_Y,
  SUBWAY_TRAIN_FLOOR_WORLD_Y,
  SubwayTrainSystem,
  TrainHitBoardingResult,
  YardRiderFrame,
  createSubwayTrainSystem,
  evalBlueCarPoseOnTrack,
  evalMonoCarBank,
  evalMonoCarRockAtLocalX,
  evalRedCarPoseOnTrack,
  evalSubwayCarRockAtLocalX,
} from './generators/subwayTrain';
import { BLUE_FLOOR_Y, BLUE_LINE_STATIONS } from './generators/blueLinePath';
import { evalGreenRiverTunnelDip } from './generators/riverNetwork';
import {
  GREEN_YARD_OFFICE_BOUNDS,
  GREEN_YARD_PLAT_MAX_X,
  GREEN_YARD_PLAT_MIN_X,
} from './generators/greenYardPath';
import {
  STREETCAR_CAR_HALF_LEN,
  STREETCAR_CAR_HALF_WIDTH,
  STREETCAR_FLOOR_OFFSET_Y,
  StreetcarEvalState,
  StreetcarTrackDir,
} from './generators/streetcarNetwork';
import {
  StreetcarSystem,
  createStreetcarSystem,
} from './generators/streetcarVehicle';
import {
  DrivingTruckSystem,
  TRUCK_BED_FLOOR_Y,
  TRUCK_BED_HALF_LAT,
  TRUCK_BED_MAX_ALONG,
  TRUCK_BED_MIN_ALONG,
  TRUCK_HALF_LEN,
  TRUCK_HALF_WIDTH,
  TruckRiderState,
  createDrivingTruckSystem,
} from './generators/drivingTrucks';
import {
  CAR_HALF_LEN,
  CAR_HALF_WIDTH,
  CAR_REAR_SEAT_LAT,
  CarRiderState,
  DrivingCarSystem,
  createDrivingCarSystem,
} from './generators/drivingCars';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  KEY_LIGHT_DIR,
  PointLightShadowData,
  ShadowVolumeSystem,
  computeConeBoundingSphere,
} from './shadowVolumes';
import { MoonSkySystem, createMoonSky } from './moonSky';
import { RainShelterBox, RainShelterObb, RainSystem, createRainSystem } from './rainSystem';
import {
  PIER_MAX_X,
  PIER_MAX_Z,
  PIER_MIN_X,
  PIER_MIN_Z,
  TITANIC_CENTER_X,
  TITANIC_CENTER_Z,
  TITANIC_PIANO_POSITIONS,
  TITANIC_SHIP_BOARDING_POS,
} from './generators/titanic';
import { ZeppelinFleet, createZeppelinFleet } from './generators/airship';
import {
  SpruceGooseSystem,
  createSpruceGooseSystem,
} from './generators/spruceGoose';
import {
  DistantMountainsSystem,
  createDistantMountainsSystem,
  getMountainCliffRiseAt,
} from './generators/mountains';
import {
  RiverWaterfallsSystem,
  createRiverWaterfallsSystem,
} from './generators/riverWaterfalls';
import { ObservatoryTelescopeState } from './generators/scienceInstallation';
import {
  WEST_RAIL_CAB_FLOOR_STEP,
  WEST_RAIL_FLOOR_Y,
  WEST_RAIL_INTER_CAR_GAP,
  WEST_RAIL_TUNNEL_EJECT_X,
  WEST_RAIL_TUNNEL_EJECT_Z,
  WEST_RAIL_TUNNEL_PORTAL_Z,
} from './generators/westRailNetwork';
import {
  WestRailCarPose,
  WestRailSystem,
  createWestRailSystem,
} from './generators/westRailVehicle';
import { CableCarRiderState } from './generators/skiChaletCableCar';
import {
  JEEP_HALF_WIDTH,
  JEEP_SEAT_MAX_LAT,
  JeepRiderState,
  ScienceJeepSystem,
  createScienceJeepSystem,
} from './generators/scienceJeep';

interface PresetConfig {
  skyHex: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  rimColor: number;
  rimIntensity: number;
  shadowTint: number;
  shadowOpacity: number;
}

const PRESETS: Record<AtmospherePreset, PresetConfig> = {
  dusk: {
    skyHex: 0x070b14,
    fogDensity: 0.0102,
    hemiSky: 0x2a3b5c,
    hemiGround: 0x090b10,
    hemiIntensity: 0.25,
    keyColor: 0xcfe2ff,
    keyIntensity: 1.55,
    rimColor: 0x3b5882,
    rimIntensity: 0.42,
    shadowTint: 0x050814,
    shadowOpacity: 0.45,
  },
  midnight: {
    skyHex: 0x03060d,
    fogDensity: 0.0118,
    hemiSky: 0x1b2b48,
    hemiGround: 0x06070b,
    hemiIntensity: 0.19,
    keyColor: 0xd8e8ff,
    keyIntensity: 1.45,
    rimColor: 0x2e4a73,
    rimIntensity: 0.38,
    shadowTint: 0x02040a,
    shadowOpacity: 0.42,
  },
  dawn: {
    skyHex: 0xb09288,
    fogDensity: 0.0030,
    hemiSky: 0x9ec0e8,
    hemiGround: 0x5a463d,
    hemiIntensity: 0.95,
    keyColor: 0xffcfa0,
    keyIntensity: 2.65,
    rimColor: 0x8fb0de,
    rimIntensity: 0.55,
    shadowTint: 0x1e2b4a,
    shadowOpacity: 0.42,
  },
};

export interface EngineCallbacks {
  onTelemetry: (t: ExplorerTelemetry) => void;
  onInspectArtifact: (artifact: WorldArtifact, intersection: string) => void;
  onContextLost?: (lost: boolean) => void;
}

// Pre-allocated math helpers (zero GC inside animation loop)
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _handPos = new THREE.Vector3();
const _handTarget = new THREE.Vector3();
const _handDir = new THREE.Vector3();
const _moveDir = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _trainRollAxis = new THREE.Vector3();
const _trainRollQuat = new THREE.Quaternion();
const _ndc = new THREE.Vector2(0, 0);
const _centerNdc = new THREE.Vector2(0, 0);
const _projScreenMatrix = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _lightSphere = new THREE.Sphere();
const _targetSkyColor = new THREE.Color();
const _targetHemiSky = new THREE.Color();
const _targetHemiGround = new THREE.Color();
const _targetKeyColor = new THREE.Color();
const _targetRimColor = new THREE.Color();
const _targetShadowTint = new THREE.Color();
const _overcastSkyColor = new THREE.Color();
const _overcastHemiSky = new THREE.Color(0x4b5769);
const _overcastHemiGround = new THREE.Color(0x0c0f14);
const _overcastKeyColor = new THREE.Color(0x9fb0c8);
const _overcastRimColor = new THREE.Color(0x4a5b72);
const _dawnOvercastHemiSky = new THREE.Color(0x8e9bb0);
const _dawnOvercastHemiGround = new THREE.Color(0x3a3f48);
const _dawnOvercastKeyColor = new THREE.Color(0xd2d9e4);
const _dawnOvercastRimColor = new THREE.Color(0x7c8a9e);
const _blendedOvercastHemiSky = new THREE.Color();
const _blendedOvercastHemiGround = new THREE.Color();
const _blendedOvercastKeyColor = new THREE.Color();
const _blendedOvercastRimColor = new THREE.Color();
const EMPTY_AIRSHIP_GROUPS: THREE.Group[] = [];
const EMPTY_STATIC_OCCLUDERS: StaticOccluderRecord[] = [];
const SILENT_SPRUCE_STATUS = {
  worldX: 0,
  worldY: 0,
  worldZ: 0,
  altitudeM: 0,
  engineRpm: 0,
  powerLoad: 0,
  waterSplash: 0,
};
const SILENT_ZEPP_STATUS = {
  elevationFactor: 0,
  pan: 0,
};
const SILENT_STREETCAR_STATUS = {
  rumbleIntensity: 0,
  pan: 0,
  clackIntensity: 0,
  curveSqueal: 0,
  curveGrind: 0,
  curvePan: 0,
};
const SILENT_TRUCK_STATUS = {
  nearestDist: 9999,
  engineIntensity: 0,
  engineRpm: 0,
  engineLurch: 0,
  enginePan: 0,
  brakeSqueal: 0,
  brakePan: 0,
};
const SILENT_CAR_STATUS = {
  nearestDist: 9999,
  engineIntensity: 0,
  engineRpm: 0,
  enginePan: 0,
  brakeSqueal: 0,
  brakePan: 0,
};
const SILENT_CHURCH_ORGAN_STATUS = {
  proximity: 0,
  insideChurch: false,
  pan: 0,
  lightsOut: false,
  lightLevel: 1,
};
const _dustDrawSize = new THREE.Vector2();

const LIGHT_POOL_SIZE = 16;
const LIGHT_PHASE_IN_DIST = 125;
const LIGHT_UNDERGROUND_SURFACE_DIST = 36;
const LIGHT_FADE_DURATION = 0.3;
const DUST_COUNT = 520;
const DUST_SPAN_X = 44;
const DUST_SPAN_Y = 20;
const DUST_SPAN_Z = 44;
const DUST_HALF_X = DUST_SPAN_X * 0.5;
const DUST_HALF_Y = DUST_SPAN_Y * 0.5;
const DUST_HALF_Z = DUST_SPAN_Z * 0.5;

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class ExplorationEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  public audio: AtmosphericAudioEngine;

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmremTexture: THREE.Texture;

  private mats: MaterialLibrary;
  private city: CityGenerator;
  private zeppelins: ZeppelinFleet;
  private spruceGoose: SpruceGooseSystem;
  private subwayTrains: SubwayTrainSystem;
  private streetcars: StreetcarSystem;
  private westRail: WestRailSystem;
  private drivingTrucks: DrivingTruckSystem;
  private drivingCars: DrivingCarSystem;
  private scienceJeep: ScienceJeepSystem;

  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private moonSky: MoonSkySystem;
  private rainSystem: RainSystem;
  private distantMountains: DistantMountainsSystem;
  private riverWaterfalls: RiverWaterfallsSystem;
  private flashlight: THREE.SpotLight;
  private flashlightTarget: THREE.Object3D;
  private shadowVolumes: ShadowVolumeSystem;
  private airshipGroups: THREE.Group[] = [];
  private searchlightScratch: ConeLightData[] = [];
  private airshipLightScratch: ConeLightData[] = [];
  private trainHeadlightScratch: ConeLightData[] = [];
  private streetcarHeadlightScratch: ConeLightData[] = [];
  private streetcarInteriorLightScratch: ConeLightData[] = [];
  private westRailHeadlightScratch: ConeLightData[] = [];
  private truckHeadlightScratch: ConeLightData[] = [];
  private carHeadlightDynamicScratch: ConeLightData[] = [];
  private trkCandidateScratch: ConeLightData[] = [];
  private carObstacleScratch: TrafficVehicleObstacle[] = [];
  private vehicleObstacleScratch: TrafficVehicleObstacle[] = [];
  private carHeadlightScratch: StaticCarHeadlightRig[] = [];
  private hotelInteriorLightScratch: ConeLightData[] = [];
  private monoStationLightScratch: ConeLightData[] = [];
  private shoreLightScratch: ConeLightData[] = [];
  private undergroundLightScratch: ConeLightData[] = [];
  private yardLightScratch: ConeLightData[] = [];
  private lightPool: THREE.PointLight[] = [];
  private pointLightScratch: PointLightShadowData[] = Array.from(
    { length: LIGHT_POOL_SIZE },
    () => ({
      position: new THREE.Vector3(),
      distance: 24,
      decay: 1.6,
      intensity: 0,
    })
  );
  private topLightAnchors: Array<LightAnchor | null> = new Array(LIGHT_POOL_SIZE).fill(null);
  private topLightDistSq = new Float64Array(LIGHT_POOL_SIZE);
  private lightSlotStates: Array<{
    active: LightAnchor | null;
    pending: LightAnchor | null;
    fade: number;
    state: 'idle' | 'fading_in' | 'active' | 'fading_out';
  }> = Array.from({ length: LIGHT_POOL_SIZE }, () => ({
    active: null,
    pending: null,
    fade: 0,
    state: 'idle' as const,
  }));
  private desiredLightSet = new Set<LightAnchor>();
  private assignedLightSet = new Set<LightAnchor>();

  private dustPoints: THREE.Points;
  private dustMat: THREE.ShaderMaterial;
  private dustBaseOffsets: Float32Array;

  private currentPreset: AtmospherePreset = 'dusk';
  private sunAmount = 0;
  private currentShadowTint = new THREE.Color(PRESETS.dusk.shadowTint);
  private currentShadowOpacity = PRESETS.dusk.shadowOpacity;
  private seed: number;

  // Player & Camera state
  private playerPos = new THREE.Vector3(0, 1.72, -32);
  private velocity = new THREE.Vector3();
  private yaw = 0; // Looking North (-Z) toward flagship hotel at (0, -70)
  private pitch = 0.08;
  private targetYaw = 0;
  private targetPitch = 0.08;
  private headBobPhase = 0;

  private flashlightOn = false;
  private flashlightLevel = 0;
  private playerFlashlightData: ConeLightData = {
    id: 'player_flashlight',
    origin: new THREE.Vector3(),
    direction: new THREE.Vector3(0, 0, -1),
    cosInner: Math.cos((Math.PI / 5.4) * 0.52),
    cosOuter: Math.cos(Math.PI / 5.4),
    sinOuter: Math.sin(Math.PI / 5.4),
    range: 48,
    color: 0xffe0ad,
    intensity: 0,
    isUnderground: false,
  };
  private shadowVolumesOn = true;
  private waterShaderMode: WaterShaderMode = 'waves';
  private weatherMode: WeatherMode = 'clear';
  private rainIntensity = 0;
  private overcastAmount = 0;
  private rainVehicleScratch: TrafficVehicleObstacle[] = [];
  private rainSpoutScratch: RainSpoutPoint[] = [];
  private rainSheltersScratch: RainShelterBox[] = [];
  private rainVehicleShelterScratch: RainShelterObb = {
    center: new THREE.Vector3(),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, 1),
    halfExtents: new THREE.Vector3(),
  };
  private rainVehicleShelterScratch2: RainShelterObb = {
    center: new THREE.Vector3(),
    right: new THREE.Vector3(1, 0, 0),
    up: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(0, 0, 1),
    halfExtents: new THREE.Vector3(),
  };
  private rainVehicleHasSecondary = false;
  private wireframeMode = false;
  private wireframeVerticalInput = 0;
  private zephyrDisabled = false;
  private perfMonitor = new PerformanceMonitor();
  private appliedHighlightsEnabled = true;
  private appliedFidelityLevel: FidelityLevel = 'high';
  private lastRenderCalls = 0;
  private lastRenderTriangles = 0;
  private isExploring = false;
  private isPausedByModal = false;
  private isPointerLocked = false;
  private isDraggingLook = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Multi-touch look & virtual joystick state
  private lookTouchId: number | null = null;
  private touchStartX = 0;
  private touchStartY = 0;
  private lastTouchX = 0;
  private lastTouchY = 0;
  private touchStartTime = 0;
  private touchMovedDist = 0;
  private touchMoveX = 0;
  private touchMoveY = 0;

  private keys: Record<string, boolean> = {};
  private raycaster = new THREE.Raycaster();
  private hoveredArtifact: WorldArtifact | null = null;
  private discoveredIds = new Set<string>();

  private frameId = 0;
  private disposed = false;
  private clock = new THREE.Clock();
  private prevElapsed = 0;
  private lastTelemetryTime = 0;
  private lastStreamBx = 9999;
  private lastStreamBz = 9999;
  private ridingStreetcar: {
    routeIdx: number;
    trackDir: StreetcarTrackDir;
    carId: number;
    isTrailer?: boolean;
    relAlong: number;
    relLat: number;
    lastYaw: number;
  } | null = null;
  private ridingWestRail: {
    trainId: number;
    carIdx: number;
    relAlong: number;
    relLat: number;
    lastYaw: number;
  } | null = null;
  private ridingWestRailScratch: WestRailCarPose = {
    trainId: 0,
    carIdx: 1,
    centerX: 0,
    centerY: 0,
    centerZ: 0,
    fwdX: 0,
    fwdZ: -1,
    sideX: 1,
    sideZ: 0,
    yaw: 0,
    length: 11.8,
    halfWidth: 1.52,
    doorOpen: 0,
    dir: 1,
    terminalTrack: 0,
    atStationIdx: -1,
    statusLabel: 'SILVER ZEPHYR',
  };
  private ridingWestRailAdjScratch: WestRailCarPose = {
    trainId: 0,
    carIdx: 1,
    centerX: 0,
    centerY: 0,
    centerZ: 0,
    fwdX: 0,
    fwdZ: -1,
    sideX: 1,
    sideZ: 0,
    yaw: 0,
    length: 35.6,
    halfWidth: 2.21,
    doorOpen: 0,
    dir: 1,
    terminalTrack: 0,
    atStationIdx: -1,
    statusLabel: 'SILVER ZEPHYR',
  };
  private ridingStreetcarScratch: StreetcarEvalState = {
    routeIdx: 0,
    trackDir: 0,
    carId: 0,
    q: 0,
    centerX: 0,
    centerY: 0,
    centerZ: 0,
    fwdX: 0,
    fwdZ: 1,
    sideX: -1,
    sideZ: 0,
    yaw: 0,
    pitchRad: 0,
    rollRad: 0,
    poleYawOffset: 0,
    polePitchRad: 0,
    poleWireQ: 0,
    doorOpen: 0,
    speedMps: 0,
    speedNorm: 0,
    maxCurvature: 0,
    shudderY: 0,
    shudderAlong: 0,
    shudderPitchRad: 0,
    shudderRollRad: 0,
    atStopIdx: -1,
    destLabel: 'WATERFRONT · PIER 54',
    rearBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
    frontBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
  };
  private ridingTruck: {
    truckId: number;
    relAlong: number;
    relLat: number;
    lastYaw: number;
  } | null = null;
  private ridingCar: {
    carId: number;
    seatSide: -1 | 1;
    relLat: number;
    lastYaw: number;
  } | null = null;
  private ridingJeep: {
    jeepId: number;
    seatSide: -1 | 1;
    relLat: number;
    lastYaw: number;
  } | null = null;
  private ridingJeepScratch: JeepRiderState = {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    fwdX: 0,
    fwdZ: -1,
    speed: 0,
    atStop: null,
    statusLabel: 'Sector IX Recon Jeep',
  };
  private ridingTelescope = false;
  private telescopeEyepiece = false;
  private telescopeEyepieceFov = 18;
  private telescopeCurrentFov = 64;
  private telescopeModeBlend = 0;
  private telescopeZoomBlend = 0;
  private telescopeTargetLabel: string | null = null;
  private telescopeStateScratch: ObservatoryTelescopeState = {
    azimuth: 2.38,
    altitude: 0.54,
    compassDeg: 44,
    altDeg: 31,
    dirX: 0,
    dirY: 0.51,
    dirZ: -0.85,
    slewSpeed: 0,
  };
  private telescopeDirScratch = new THREE.Vector3();
  private ridePrompt: string | null = null;
  private nearbyLadder: {
    ladder: WorldLadder;
    action: 'ascend' | 'descend';
  } | null = null;
  private activeLadderClimb: {
    ladder: WorldLadder;
    action: 'ascend' | 'descend';
    elapsed: number;
    duration: number;
    startX: number;
    startY: number;
    startZ: number;
    startYaw: number;
    startPitch: number;
  } | null = null;
  private ladderPrompt: LadderPromptState | null = null;
  private ladderTelemetryAccum = 0;
  private ridingIndustrialTrain: {
    hopperIdx: number;
    relX: number;
    relZ: number;
  } | null = null;
  private industrialDumpDrop: {
    holdIdx: number;
    elapsed: number;
    duration: number;
    startPos: THREE.Vector3;
  } | null = null;
  private industrialRideScratch = new THREE.Vector3();
  private industrialBoardCooldown = 0;
  private ridingTruckScratch: TruckRiderState = {
    truckId: 0,
    isVan: false,
    x: 0,
    y: 0,
    z: 0,
    fwdX: 0,
    fwdZ: 1,
    yaw: 0,
    bedFloorY: TRUCK_BED_FLOOR_Y,
    cabPitchRad: 0,
    cabRollRad: 0,
    cabBounceY: 0,
    signedSpeed: 0,
    phase: 'PARKED_IN_YARD',
    destLabel: '',
  };
  private ridingCarScratch: CarRiderState = {
    carId: 0,
    x: 0,
    y: 0,
    z: 0,
    fwdX: 0,
    fwdZ: 1,
    yaw: 0,
    bodyPitchRad: 0,
    bodyRollRad: 0,
    bodyBounceY: 0,
    signedSpeed: 0,
    phase: 'PARKED_AT_HOTEL',
    vehicleLabel: '1930s Art Deco Sedan',
    originHotelName: '',
    destHotelName: '',
  };
  private ridingCableCar: {
    carIdx: number;
    relAlong: number;
    relLat: number;
    lastYaw: number;
  } | null = null;
  private ridingCableCarScratch: CableCarRiderState = {
    carIdx: 0,
    floorX: 0,
    floorY: 0,
    floorZ: 0,
    fwdX: 0,
    fwdZ: -1,
    sideX: 1,
    sideZ: 0,
    yaw: 0,
    speed: 0,
    doorOpen: 0,
    inStation: null,
    phaseLabel: 'Alpine Cable Car',
    pitchRad: 0,
    rollRad: 0,
  };
  private appendCombinedTrainOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    if (!cone.includeDynamicStreetcarDoors && !cone.includeDynamicVehicles) {
      ptr = this.subwayTrains.appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
    }
    if (!cone.isUnderground) {
      ptr = this.streetcars.appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
      ptr = this.westRail.appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
      if (!cone.includeDynamicStreetcarDoors) {
        ptr = this.drivingTrucks.appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
        ptr = this.drivingCars.appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
        ptr = this.city.appendDynamicEmpireOccluders(cone, extrudeDist, bias, getBuffer, ptr);
        ptr = this.city
          .getSkiChaletSystem()
          .appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
        ptr = this.city
          .getScienceInstallationSystem()
          .appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
        ptr = this.city
          .getIndustrialPierSystem()
          .appendDynamicShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
        ptr = this.scienceJeep.appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
        ptr = this.city
          .getPeopleShatterSystem()
          .appendShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
      }
    }
    return ptr;
  };
  private appendCombinedDirectionalTrainOccluders: DynamicTrainDirectionalOccluderAppender = (
    lightDir,
    extrudeDist,
    bias,
    cameraPos,
    getBuffer,
    ptr
  ) => {
    ptr = this.subwayTrains.appendDirectionalShadowOccluders(
      lightDir,
      extrudeDist,
      bias,
      cameraPos,
      getBuffer,
      ptr
    );
    ptr = this.streetcars.appendDirectionalShadowOccluders(
      lightDir,
      extrudeDist,
      bias,
      cameraPos,
      getBuffer,
      ptr
    );
    ptr = this.westRail.appendDirectionalShadowOccluders(
      lightDir,
      extrudeDist,
      bias,
      cameraPos,
      getBuffer,
      ptr
    );
    ptr = this.drivingTrucks.appendDirectionalShadowOccluders(
      lightDir,
      extrudeDist,
      bias,
      cameraPos,
      getBuffer,
      ptr
    );
    ptr = this.drivingCars.appendDirectionalShadowOccluders(
      lightDir,
      extrudeDist,
      bias,
      cameraPos,
      getBuffer,
      ptr
    );
    ptr = this.city.appendDirectionalEmpireOccluders(
      lightDir,
      extrudeDist,
      bias,
      cameraPos,
      getBuffer,
      ptr
    );
    ptr = this.city
      .getSkiChaletSystem()
      .appendDirectionalShadowOccluders(lightDir, extrudeDist, bias, cameraPos, getBuffer, ptr);
    ptr = this.city
      .getScienceInstallationSystem()
      .appendDirectionalShadowOccluders(lightDir, extrudeDist, bias, cameraPos, getBuffer, ptr);
    ptr = this.city
      .getIndustrialPierSystem()
      .appendDirectionalShadowOccluders(lightDir, extrudeDist, bias, cameraPos, getBuffer, ptr);
    ptr = this.scienceJeep.appendDirectionalShadowOccluders(
      lightDir,
      extrudeDist,
      bias,
      cameraPos,
      getBuffer,
      ptr
    );
    ptr = this.city
      .getPeopleShatterSystem()
      .appendDirectionalShadowOccluders(lightDir, extrudeDist, bias, cameraPos, getBuffer, ptr);
    return ptr;
  };
  private ridingTrain: {
    lineType: 'ew' | 'diag' | 'mono' | 'yard' | 'blue';
    lineZ: number;
    track: 0 | 1;
    trainId: number;
    monoRelAlong?: number;
    monoRelLat?: number;
    monoLastYaw?: number;
    redRelAlong?: number;
    redRelLat?: number;
    redLastYaw?: number;
    blueRelAlong?: number;
    blueRelLat?: number;
    blueLastYaw?: number;
    yardUid?: number;
    yardRelAlong?: number;
    yardRelLat?: number;
    yardLastYaw?: number;
    ewLoopRelAlong?: number;
    ewLoopRelLat?: number;
    ewLoopLastYaw?: number;
  } | null = null;
  private trainCarryScratch = new THREE.Vector2();
  private ridingTrainScratch: RideableTrainState = {
    lineType: 'ew',
    lineZ: 0,
    track: 0,
    trainId: 0,
    dirSign: 1,
    worldX: 0,
    worldZ: 0,
    floorY: SUBWAY_TRAIN_FLOOR_WORLD_Y,
    pivotYOffset: -1.02,
    fwdX: 1,
    fwdZ: 0,
    sideX: 0,
    sideZ: 1,
    stationSpacing: 140,
    doorOpen: 0,
    speedNorm: 0,
    accelNorm: 0,
    rollRad: 0,
    lateralOffset: 0,
    phaseSeed: 0,
    brakeRollRad: 0,
    shudderAlong: 0,
    shudderY: 0,
    shudderPitchRad: 0,
    q: 0,
    yaw: 0,
    bankRad: 0,
  };
  private ridingCarRockScratch = { rollRad: 0, lateralOffset: 0 };
  private monoPoseA: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  };
  private monoPoseB: MonoCarPose = {
    carX: 0,
    carZ: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    rearBogieX: 0,
    rearBogieZ: 0,
    rearBogieYaw: 0,
    frontBogieX: 0,
    frontBogieZ: 0,
    frontBogieYaw: 0,
    curvature: 0,
  };
  private monoRiderFrame = {
    x: 0,
    z: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    bankRad: 0,
  };
  private yardRiderFrameScratch: YardRiderFrame = {
    x: 0,
    y: 0,
    z: 0,
    fwdX: 1,
    fwdZ: 0,
    rightX: 0,
    rightZ: 1,
    yaw: 0,
    pitch: 0,
  };
  private trainHitScratch: TrainHitBoardingResult = {
    lineType: 'ew',
    lineZ: 0,
    track: 0,
    trainId: 0,
    worldX: 0,
    worldY: 0,
    worldZ: 0,
    relAlong: 0,
    relLat: 0,
    yaw: 0,
  };
  private ridingAirship = false;
  private airshipLocalPos = new THREE.Vector3(0, -11.0, 15.2);
  private airshipZoneLabel = 'Flagship Airship · Observation Gondola';
  private prevFlagshipYaw = 0;
  private ridingAirshipEyeScratch = new THREE.Vector3();
  private flagshipWorldPosScratch = new THREE.Vector3();

  private ridingSpruceGoose = false;
  private flightLodActive = false;
  private spruceGooseLocalPos = new THREE.Vector3(-2.35, 2.55, 19.8);
  private spruceGooseZoneLabel = 'Spruce Goose · Birchwood Cargo Hold';
  private prevSpruceGooseYaw = Math.PI;
  private spruceGooseEyeScratch = new THREE.Vector3();
  private spruceGooseWorldPosScratch = new THREE.Vector3();
  private spruceGooseGateColScratch = new THREE.Vector3();
  private spruceGooseTiltQuat = new THREE.Quaternion();
  private appendCombinedAirshipInteriorOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    ptr = this.zeppelins.appendGondolaShadowOccluders(cone, extrudeDist, bias, getBuffer, ptr);
    if (
      this.ridingSpruceGoose ||
      this.camera.position.distanceToSquared(this.spruceGooseWorldPosScratch) < 95 * 95
    ) {
      ptr = this.spruceGoose.appendInteriorShadowOccluders(
        cone,
        extrudeDist,
        bias,
        getBuffer,
        ptr
      );
    }
    return ptr;
  };

  constructor(container: HTMLElement, seed: number, callbacks: EngineCallbacks) {
    this.container = container;
    this.seed = seed;
    this.callbacks = callbacks;
    this.audio = new AtmosphericAudioEngine();
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      stencil: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.setPixelRatio(this.getTargetPixelRatio(this.appliedFidelityLevel));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = false;
    this.renderer.info.autoReset = false;
    this.renderer.domElement.style.touchAction = 'none';

    const drawSize = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(drawSize);
    this.shadowVolumes = new ShadowVolumeSystem(drawSize.x, drawSize.y);

    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const initPreset = PRESETS[this.currentPreset];
    this.scene.background = new THREE.Color(initPreset.skyHex);
    this.scene.fog = new THREE.FogExp2(initPreset.skyHex, initPreset.fogDensity);

    // Mandatory studio environment map for metallic brass / copper / glass reflections,
    // calibrated low so dark alleys stay moody while specular highlights stay vivid.
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.pmremTexture;
    this.scene.environmentIntensity = 0.20;
    pmremGenerator.dispose();

    this.camera = new THREE.PerspectiveCamera(64, width / height, 0.12, 28000);
    this.camera.position.copy(this.playerPos);

    // Three-point outdoor atmospheric lighting
    this.hemiLight = new THREE.HemisphereLight(
      initPreset.hemiSky,
      initPreset.hemiGround,
      initPreset.hemiIntensity
    );
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(initPreset.keyColor, initPreset.keyIntensity);
    this.keyLight.position.copy(KEY_LIGHT_DIR).multiplyScalar(110);
    this.keyLight.castShadow = false;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(initPreset.rimColor, initPreset.rimIntensity);
    this.rimLight.position.set(-KEY_LIGHT_DIR.x * 100, 68, -KEY_LIGHT_DIR.z * 100);
    this.scene.add(this.rimLight);

    this.moonSky = createMoonSky(KEY_LIGHT_DIR);
    this.scene.add(this.moonSky.group);

    this.rainSystem = createRainSystem();
    this.scene.add(this.rainSystem.group);

    this.distantMountains = createDistantMountainsSystem(this.seed, KEY_LIGHT_DIR);
    this.scene.add(this.distantMountains.group);

    this.riverWaterfalls = createRiverWaterfallsSystem(this.seed);
    this.scene.add(this.riverWaterfalls.group);

    // Handheld warm brass flashlight attached to camera view (starts off on load)
    this.flashlight = new THREE.SpotLight(0xffe0ad, 0, 48, Math.PI / 5.4, 0.48, 1.45);
    this.flashlightTarget = new THREE.Object3D();
    this.scene.add(this.flashlight);
    this.scene.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

    // Fixed-size PointLight pool keeps Three.js NUM_POINT_LIGHTS shader count bounded at 16
    for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
      const pt = new THREE.PointLight(0xffb866, 0, 24, 1.6);
      this.scene.add(pt);
      this.lightPool.push(pt);
    }

    // Materials, Procedural City & Zeppelin Fleet
    setActiveMonoTrackSeed(this.seed);
    this.mats = createMaterialLibrary(this.renderer);
    this.city = createCityGenerator(this.seed, this.mats, this.isSoftwareGl);
    this.city.setFountainParticleScale(this.perfMonitor.getFountainParticleScale());
    this.scene.add(this.city.rootGroup);
    this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
    this.shadowVolumes.attachStaticCityRoot(this.city.shadowVolumeRoot);

    this.zeppelins = createZeppelinFleet(this.mats);
    this.scene.add(this.zeppelins.group);
    this.spruceGoose = createSpruceGooseSystem(this.mats);
    this.scene.add(this.spruceGoose.group);
    this.airshipGroups = [...this.zeppelins.getShadowGroups(), this.spruceGoose.shadowGroup];
    this.shadowVolumes.setFlagshipInteriorTemplate(
      this.zeppelins.getFlagshipInteriorTemplate()
    );

    this.subwayTrains = createSubwayTrainSystem(this.mats, this.seed);
    this.scene.add(this.subwayTrains.group);

    this.streetcars = createStreetcarSystem(this.mats, this.city.getStreetcarNetwork());
    this.scene.add(this.streetcars.group);

    this.westRail = createWestRailSystem(this.mats, this.seed);
    this.scene.add(this.westRail.group);

    this.drivingTrucks = createDrivingTruckSystem(
      this.seed,
      this.mats,
      this.city.getStreetcarNetwork()
    );
    this.scene.add(this.drivingTrucks.group);

    this.drivingCars = createDrivingCarSystem(
      this.seed,
      this.mats,
      this.city.getStreetcarNetwork()
    );
    this.scene.add(this.drivingCars.group);

    this.scienceJeep = createScienceJeepSystem(this.mats, this.seed);
    this.scene.add(this.scienceJeep.group);

    // World-stationary atmospheric dust/soot particles that fade with distance from player
    const dustPos = new Float32Array(DUST_COUNT * 3);
    this.dustBaseOffsets = new Float32Array(DUST_COUNT * 3);
    for (let i = 0; i < DUST_COUNT; i++) {
      const px = this.playerPos.x + (Math.random() - 0.5) * DUST_SPAN_X;
      const py = this.playerPos.y + (Math.random() - 0.5) * DUST_SPAN_Y;
      const pz = this.playerPos.z + (Math.random() - 0.5) * DUST_SPAN_Z;
      this.dustBaseOffsets[i * 3] = px;
      this.dustBaseOffsets[i * 3 + 1] = py;
      this.dustBaseOffsets[i * 3 + 2] = pz;
      dustPos[i * 3] = px;
      dustPos[i * 3 + 1] = py;
      dustPos[i * 3 + 2] = pz;
    }
    const dustGeo = new THREE.BufferGeometry();
    const dustPosAttr = new THREE.BufferAttribute(dustPos, 3);
    dustPosAttr.setUsage(THREE.DynamicDrawUsage);
    dustGeo.setAttribute('position', dustPosAttr);
    this.dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xd8cdb8) },
        uOpacity: { value: 0.48 },
        uSize: { value: 0.07 },
        uPointScale: { value: drawSize.y * 0.5 },
        uCenterPos: { value: new THREE.Vector3().copy(this.playerPos) },
      },
      vertexShader: `
        uniform float uSize;
        uniform float uPointScale;
        uniform float uOpacity;
        uniform vec3 uCenterPos;
        varying float vAlpha;

        void main() {
          vec3 offset = position - uCenterPos;
          float dist = length(offset);
          float nearFade = smoothstep(0.25, 0.9, dist);
          float distFade = 1.0 - smoothstep(3.0, 19.5, dist);
          float boxFade =
            (1.0 - smoothstep(15.0, 21.2, abs(offset.x))) *
            (1.0 - smoothstep(5.5, 9.6, abs(offset.y))) *
            (1.0 - smoothstep(15.0, 21.2, abs(offset.z)));
          vAlpha = uOpacity * nearFade * distFade * boxFade;

          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          float depth = max(0.2, -mvPosition.z);
          gl_PointSize = clamp(uSize * projectionMatrix[1][1] * uPointScale / depth, 1.0, 16.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;

        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float circle = 1.0 - smoothstep(0.18, 0.5, d);
          float alpha = vAlpha * circle;
          if (alpha <= 0.002) discard;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });
    this.dustPoints = new THREE.Points(dustGeo, this.dustMat);
    this.dustPoints.frustumCulled = false;
    this.scene.add(this.dustPoints);

    // Raycaster configured strictly for Layer 1 simplified artifact hitboxes
    this.raycaster.layers.set(1);
    this.raycaster.far = 7.5;

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.startLoop();
  }

  private onVisibilityChange = (): void => {
    if (!document.hidden) {
      this.clock.getDelta();
      this.perfMonitor.resetWarmup();
    }
  };

  private bindEvents(): void {
    const canvas = this.renderer.domElement;

    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    canvas.addEventListener('mousedown', this.onCanvasMouseDown);
    canvas.addEventListener('wheel', this.onCanvasWheel, { passive: false });
    window.addEventListener('mousemove', this.onWindowMouseMove);
    window.addEventListener('mouseup', this.onWindowMouseUp);
    canvas.addEventListener('touchstart', this.onCanvasTouchStart, { passive: false });
    canvas.addEventListener('touchmove', this.onCanvasTouchMove, { passive: false });
    canvas.addEventListener('touchend', this.onCanvasTouchEnd, { passive: false });
    canvas.addEventListener('touchcancel', this.onCanvasTouchCancel);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private onResize = (): void => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.getTargetPixelRatio());
    this.renderer.setSize(width, height);
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onContextLost?.(true);
  };

  private onContextRestored = (): void => {
    this.callbacks.onContextLost?.(false);
  };

  private onPointerLockChange = (): void => {
    this.isPointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitTelemetryNow();
  };

  private onPointerLockError = (): void => {
    this.isPointerLocked = false;
  };

  private onCanvasMouseDown = (e: MouseEvent): void => {
    if (!this.isExploring || this.isPausedByModal) return;
    this.audio.initAndStart();

    // If clicking directly while unlocked and hovering an artifact, inspect it!
    if (!this.isPointerLocked && this.hoveredArtifact) {
      this.inspectHoveredArtifact();
      return;
    }

    // If pointer locked, clicking inspects hovered artifact
    if (this.isPointerLocked && this.hoveredArtifact) {
      this.inspectHoveredArtifact();
      return;
    }

    // Start drag-to-look AND attempt pointer lock on double/clean click
    this.isDraggingLook = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private onCanvasWheel = (e: WheelEvent): void => {
    if (!this.isExploring || this.isPausedByModal || !this.ridingTelescope) return;
    e.preventDefault();
    if (e.deltaY < 0) {
      if (!this.telescopeEyepiece) {
        this.telescopeEyepiece = true;
        this.telescopeEyepieceFov = 24;
      } else {
        this.telescopeEyepieceFov = THREE.MathUtils.clamp(this.telescopeEyepieceFov * 0.84, 6.0, 34.0);
      }
      this.emitTelemetryNow();
    } else if (e.deltaY > 0 && this.telescopeEyepiece) {
      const nextFov = this.telescopeEyepieceFov * 1.19;
      if (nextFov > 34.5) {
        this.telescopeEyepiece = false;
      } else {
        this.telescopeEyepieceFov = THREE.MathUtils.clamp(nextFov, 6.0, 34.0);
      }
      this.emitTelemetryNow();
    }
  };

  private onWindowMouseMove = (e: MouseEvent): void => {
    if (!this.isExploring || this.isPausedByModal) return;
    if (this.ridingTelescope && this.telescopeEyepiece) return;

    if (this.isPointerLocked) {
      const sens = 0.0021;
      this.targetYaw -= e.movementX * sens;
      this.targetPitch = THREE.MathUtils.clamp(
        this.targetPitch - e.movementY * sens,
        -1.32,
        1.38
      );
      _ndc.set(0, 0);
    } else {
      const rect = this.renderer.domElement.getBoundingClientRect();
      _ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      if (this.isDraggingLook) {
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        const dragSens = 0.0042;
        this.targetYaw -= dx * dragSens;
        this.targetPitch = THREE.MathUtils.clamp(
          this.targetPitch - dy * dragSens,
          -1.32,
          1.38
        );
      }
    }
  };

  private onWindowMouseUp = (): void => {
    this.isDraggingLook = false;
  };

  private onCanvasTouchStart = (e: TouchEvent): void => {
    if (!this.isExploring || this.isPausedByModal) return;
    e.preventDefault();
    this.audio.initAndStart();

    if (this.lookTouchId === null && e.changedTouches.length > 0) {
      const t = e.changedTouches[0];
      this.lookTouchId = t.identifier;
      this.touchStartX = t.clientX;
      this.touchStartY = t.clientY;
      this.lastTouchX = t.clientX;
      this.lastTouchY = t.clientY;
      this.touchStartTime = performance.now();
      this.touchMovedDist = 0;

      const rect = this.renderer.domElement.getBoundingClientRect();
      _ndc.x = ((t.clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((t.clientY - rect.top) / rect.height) * 2 + 1;
    }
  };

  private onCanvasTouchMove = (e: TouchEvent): void => {
    if (!this.isExploring || this.isPausedByModal || this.lookTouchId === null) return;
    e.preventDefault();
    if (this.ridingTelescope && this.telescopeEyepiece) return;

    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.lookTouchId) {
        const dx = t.clientX - this.lastTouchX;
        const dy = t.clientY - this.lastTouchY;
        this.lastTouchX = t.clientX;
        this.lastTouchY = t.clientY;
        this.touchMovedDist += Math.hypot(dx, dy);

        const touchSens = 0.0048;
        this.targetYaw -= dx * touchSens;
        this.targetPitch = THREE.MathUtils.clamp(
          this.targetPitch - dy * touchSens,
          -1.32,
          1.38
        );

        const rect = this.renderer.domElement.getBoundingClientRect();
        _ndc.x = ((t.clientX - rect.left) / rect.width) * 2 - 1;
        _ndc.y = -((t.clientY - rect.top) / rect.height) * 2 + 1;
        break;
      }
    }
  };

  private onCanvasTouchEnd = (e: TouchEvent): void => {
    if (this.lookTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.lookTouchId) {
        const elapsedMs = performance.now() - this.touchStartTime;
        if (this.isExploring && !this.isPausedByModal && this.touchMovedDist < 14 && elapsedMs < 300) {
          // Tap-to-inspect: raycast at tapped point or inspect hovered artifact
          const rect = this.renderer.domElement.getBoundingClientRect();
          _ndc.x = ((t.clientX - rect.left) / rect.width) * 2 - 1;
          _ndc.y = -((t.clientY - rect.top) / rect.height) * 2 + 1;
          this.updateRaycasting();
          if (this.hoveredArtifact) {
            this.inspectHoveredArtifact();
          }
          // Reset ray origin to screen center after tap
          _ndc.set(0, 0);
        }
        this.lookTouchId = null;
        break;
      }
    }
  };

  private onCanvasTouchCancel = (e: TouchEvent): void => {
    if (this.lookTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === this.lookTouchId) {
        this.lookTouchId = null;
        break;
      }
    }
  };

  public setTouchMove(x: number, y: number): void {
    this.touchMoveX = THREE.MathUtils.clamp(x, -1, 1);
    this.touchMoveY = THREE.MathUtils.clamp(y, -1, 1);
  }

  public setWireframeVerticalInput(dir: -1 | 0 | 1): void {
    this.wireframeVerticalInput = dir;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.keys[e.code] = true;
    if (!this.isExploring || this.isPausedByModal) return;

    if (
      (this.wireframeMode || this.ridingTelescope) &&
      (e.code === 'Space' || e.code === 'PageUp' || e.code === 'PageDown')
    ) {
      e.preventDefault();
    }

    if (this.ridingTelescope) {
      if (e.code === 'Space' || e.code === 'KeyZ') {
        this.telescopeEyepiece = !this.telescopeEyepiece;
        this.emitTelemetryNow();
        return;
      }
      if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.code === 'BracketRight') {
        if (!this.telescopeEyepiece) {
          this.telescopeEyepiece = true;
          this.telescopeEyepieceFov = 22;
        } else {
          this.telescopeEyepieceFov = THREE.MathUtils.clamp(this.telescopeEyepieceFov * 0.80, 6.0, 34.0);
        }
        this.emitTelemetryNow();
        return;
      }
      if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.code === 'BracketLeft') {
        if (this.telescopeEyepiece) {
          const nextFov = this.telescopeEyepieceFov * 1.24;
          if (nextFov > 34.5) {
            this.telescopeEyepiece = false;
          } else {
            this.telescopeEyepieceFov = THREE.MathUtils.clamp(nextFov, 6.0, 34.0);
          }
          this.emitTelemetryNow();
        }
        return;
      }
    }

    if (e.code === 'KeyF') {
      this.toggleFlashlight();
    } else if (e.code === 'KeyV') {
      this.cycleHighlightsMode();
    } else if (e.code === 'KeyO') {
      this.cycleWaterShaderMode();
    } else if (e.code === 'KeyP') {
      this.cycleWeatherMode();
    } else if (e.code === 'KeyB') {
      this.toggleBoardLowAirship();
    } else if (e.code === 'KeyE') {
      if (this.hoveredArtifact) {
        this.inspectHoveredArtifact();
      } else if (this.activeLadderClimb) {
        // Already animating along a ladder
      } else if (
        this.nearbyLadder &&
        !this.ridingAirship &&
        !this.ridingSpruceGoose &&
        !this.ridingTelescope &&
        !this.ridingTrain &&
        !this.ridingStreetcar &&
        !this.ridingWestRail &&
        !this.ridingCableCar &&
        !this.ridingJeep &&
        !this.ridingCar &&
        !this.ridingTruck &&
        !this.ridingIndustrialTrain &&
        !this.industrialDumpDrop
      ) {
        this.triggerNearbyLadder();
      } else {
        this.tryToggleVehicleRide();
      }
    }
  };

  private exitTelescopeSeatState(): void {
    this.ridingTelescope = false;
    this.telescopeEyepiece = false;
    this.telescopeTargetLabel = null;
    this.telescopeCurrentFov = 64;
    if (Math.abs(this.camera.fov - 64) > 0.01) {
      this.camera.fov = 64;
      this.camera.updateProjectionMatrix();
    }
    this.audio.updateTelescopeMotor(0);
  }

  public toggleTelescopeEyepiece(): void {
    if (!this.ridingTelescope) return;
    this.telescopeEyepiece = !this.telescopeEyepiece;
    this.emitTelemetryNow();
  }

  public adjustTelescopeZoom(dir: -1 | 1): void {
    if (!this.ridingTelescope) return;
    if (dir > 0) {
      if (!this.telescopeEyepiece) {
        this.telescopeEyepiece = true;
        this.telescopeEyepieceFov = 22;
      } else {
        this.telescopeEyepieceFov = THREE.MathUtils.clamp(this.telescopeEyepieceFov * 0.78, 6.0, 34.0);
      }
      this.emitTelemetryNow();
    } else if (this.telescopeEyepiece) {
      const nextFov = this.telescopeEyepieceFov * 1.26;
      if (nextFov > 34.5) {
        this.telescopeEyepiece = false;
      } else {
        this.telescopeEyepieceFov = THREE.MathUtils.clamp(nextFov, 6.0, 34.0);
      }
      this.emitTelemetryNow();
    }
  }

  private findNearbyLadder(
    px: number,
    pz: number,
    footY: number
  ): { ladder: WorldLadder; action: 'ascend' | 'descend' } | null {
    const sci = this.city.getScienceInstallationSystem();
    const indPier = this.city.getIndustrialPierSystem();
    const salvage = this.city.getSalvageMarketSystem();
    const curBlock = this.city.getBlockAt(px, pz);
    const pools: Array<WorldLadder[]> = [];
    if (sci.isNearRegion()) pools.push(sci.ladders);
    if (indPier.isNearComplex()) pools.push(indPier.ladders);
    if (salvage.isNearRegion() && salvage.ladders.length > 0) pools.push(salvage.ladders);
    if (curBlock?.ladders && curBlock.ladders.length > 0) pools.push(curBlock.ladders);
    if (pools.length === 0) return null;

    let best: { ladder: WorldLadder; action: 'ascend' | 'descend'; dist: number } | null = null;
    for (let p = 0; p < pools.length; p++) {
      const ladders = pools[p];
      for (let i = 0; i < ladders.length; i++) {
        const lad = ladders[i];
        // Bottom mount zone (in front of rungs on ground or cargo hold floor)
        if (Math.abs(footY - lad.bottomY) <= 2.4) {
          const dBot = Math.min(
            Math.hypot(px - lad.bottomX, pz - lad.bottomZ),
            Math.hypot(px - lad.climbX, pz - lad.climbZ)
          );
          if (dBot <= 2.95 && (!best || dBot < best.dist)) {
            best = { ladder: lad, action: 'ascend', dist: dBot };
          }
        }
        // Top dismount/descend zone (inside walkable platform or ship main deck near ladder gate)
        if (Math.abs(footY - lad.topY) <= 1.65) {
          const topClimbX = lad.climbTopX ?? lad.climbX;
          const topClimbZ = lad.climbTopZ ?? lad.climbZ;
          const dTop = Math.min(
            Math.hypot(px - lad.topX, pz - lad.topZ),
            Math.hypot(px - topClimbX, pz - topClimbZ)
          );
          if (dTop <= 2.45 && (!best || dTop < best.dist)) {
            best = { ladder: lad, action: 'descend', dist: dTop };
          }
        }
      }
    }
    return best ? { ladder: best.ladder, action: best.action } : null;
  }

  /** Automatically animate ascending or descending the nearby ladder (triggered by E or Ladder UI button). */
  public triggerNearbyLadder(): boolean {
    if (
      this.activeLadderClimb ||
      this.wireframeMode ||
      this.ridingAirship ||
      this.ridingSpruceGoose ||
      this.ridingTelescope ||
      this.ridingTrain ||
      this.ridingStreetcar ||
      this.ridingWestRail ||
      this.ridingCableCar ||
      this.ridingJeep ||
      this.ridingCar ||
      this.ridingTruck ||
      this.ridingIndustrialTrain ||
      this.industrialDumpDrop
    ) {
      return false;
    }
    const footY = this.playerPos.y - 1.72;
    const candidate = this.nearbyLadder ?? this.findNearbyLadder(this.playerPos.x, this.playerPos.z, footY);
    if (!candidate) return false;

    const { ladder, action } = candidate;
    const heightDelta = Math.abs(ladder.topY - ladder.bottomY);
    const climbSpeed = ladder.climbSpeed ?? 2.75;
    const duration = Math.max(2.4, heightDelta / climbSpeed + 0.85);
    this.activeLadderClimb = {
      ladder,
      action,
      elapsed: 0,
      duration,
      startX: this.playerPos.x,
      startY: this.playerPos.y,
      startZ: this.playerPos.z,
      startYaw: this.yaw,
      startPitch: this.pitch,
    };
    this.ladderTelemetryAccum = 0;
    this.ridePrompt = null;
    this.velocity.set(0, 0, 0);
    this.ladderPrompt = {
      ladderId: ladder.id,
      label: ladder.label,
      action,
      climbing: true,
      progress: 0,
    };
    this.emitTelemetryNow();
    return true;
  }

  public tryToggleVehicleRide(): boolean {
    if (this.ridingAirship || this.ridingTrain || this.ridingStreetcar || this.industrialDumpDrop) {
      return false;
    }

    if (this.ridingIndustrialTrain) {
      const indPier = this.city.getIndustrialPierSystem();
      const st = indPier.getHopperRiderState(
        this.ridingIndustrialTrain.hopperIdx,
        this.ridingIndustrialTrain.relX,
        this.ridingIndustrialTrain.relZ,
        this.industrialRideScratch
      );
      if (!st || !st.canExitSafely) return false;
      const exitOut = new THREE.Vector3();
      if (!indPier.getHopperExitWorldPos(this.ridingIndustrialTrain.hopperIdx, exitOut)) {
        return false;
      }
      this.ridingIndustrialTrain = null;
      this.industrialBoardCooldown = 2.5;
      this.ridePrompt = null;
      this.velocity.set(0, 0, 0);
      this.playerPos.copy(exitOut);
      this.emitTelemetryNow();
      return true;
    }

    if (this.ridingTelescope) {
      const scienceSys = this.city.getScienceInstallationSystem();
      const st = scienceSys.getTelescopeState(this.telescopeStateScratch);
      scienceSys.computeTelescopeExitWorldPos(this.playerPos);
      this.exitTelescopeSeatState();
      this.ridePrompt = null;
      this.velocity.set(0, 0, 0);
      this.yaw = st.azimuth + Math.PI;
      this.targetYaw = this.yaw;
      this.pitch = 0.08;
      this.targetPitch = 0.08;
      this.emitTelemetryNow();
      return true;
    }

    if (this.ridingSpruceGoose) {
      if (!this.spruceGoose.isBoardable()) return false;
      this.ridingSpruceGoose = false;
      this.ridePrompt = null;
      this.velocity.set(0, 0, 0);
      this.spruceGoose.getPierDisembarkWorldPos(this.playerPos);
      this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
      this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
      this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
      this.emitTelemetryNow();
      return true;
    }

    if (this.ridingCableCar) {
      const skiChaletSys = this.city.getSkiChaletSystem();
      const exitOut = new THREE.Vector3();
      const ex = skiChaletSys.getCarExitPosition(this.ridingCableCar.carIdx, exitOut);
      if (!ex.ok) return false;
      this.ridingCableCar = null;
      this.ridePrompt = null;
      this.velocity.set(0, 0, 0);
      this.playerPos.copy(exitOut);
      this.emitTelemetryNow();
      return true;
    }

    const colliders = this.city.getCollidersNear(this.playerPos.x, this.playerPos.z);
    const radius = 0.55;

    if (this.ridingJeep) {
      const st = this.scienceJeep.getRiderState(this.ridingJeepScratch, this.ridingJeep.jeepId);
      const prefSide = this.ridingJeep.seatSide;
      this.ridingJeep = null;
      this.ridePrompt = null;
      this.velocity.set(0, 0, 0);
      const sideX = -st.fwdZ;
      const sideZ = st.fwdX;
      const exitCandidates: Array<{ x: number; z: number }> = [
        {
          x: st.x + sideX * prefSide * (JEEP_HALF_WIDTH + 0.95),
          z: st.z + sideZ * prefSide * (JEEP_HALF_WIDTH + 0.95),
        },
        {
          x: st.x - sideX * prefSide * (JEEP_HALF_WIDTH + 0.95),
          z: st.z - sideZ * prefSide * (JEEP_HALF_WIDTH + 0.95),
        },
        {
          x: st.x - st.fwdX * 3.0,
          z: st.z - st.fwdZ * 3.0,
        },
      ];
      for (const cand of exitCandidates) {
        const gy = this.city.getGroundHeightAt(cand.x, cand.z, st.y);
        if (!this.collidesXZ(cand.x, cand.z, radius, colliders, gy, gy + 1.84)) {
          this.playerPos.set(cand.x, gy + 1.72, cand.z);
          this.emitTelemetryNow();
          return true;
        }
      }
      const fallbackGy = this.city.getGroundHeightAt(exitCandidates[0].x, exitCandidates[0].z, st.y);
      this.playerPos.set(exitCandidates[0].x, fallbackGy + 1.72, exitCandidates[0].z);
      this.emitTelemetryNow();
      return true;
    }

    if (this.ridingCar) {
      const st = this.drivingCars.getCarRiderStateById(
        this.ridingCar.carId,
        this.ridingCarScratch
      );
      const prefSide = this.ridingCar.seatSide;
      this.ridingCar = null;
      this.ridePrompt = null;
      this.velocity.set(0, 0, 0);
      if (st) {
        const sideX = -st.fwdZ;
        const sideZ = st.fwdX;
        const exitCandidates: Array<{ x: number; z: number; doorSide: -1 | 1 }> = [
          {
            x: st.x + st.fwdX * -0.7 + sideX * prefSide * (CAR_HALF_WIDTH + 0.92),
            z: st.z + st.fwdZ * -0.7 + sideZ * prefSide * (CAR_HALF_WIDTH + 0.92),
            doorSide: prefSide,
          },
          {
            x: st.x + st.fwdX * -0.7 - sideX * prefSide * (CAR_HALF_WIDTH + 0.92),
            z: st.z + st.fwdZ * -0.7 - sideZ * prefSide * (CAR_HALF_WIDTH + 0.92),
            doorSide: (prefSide === 1 ? -1 : 1) as -1 | 1,
          },
          {
            x: st.x - st.fwdX * 3.1,
            z: st.z - st.fwdZ * 3.1,
            doorSide: prefSide,
          },
        ];
        for (const cand of exitCandidates) {
          const gy = this.city.getGroundHeightAt(cand.x, cand.z, 0);
          if (!this.collidesXZ(cand.x, cand.z, radius, colliders, gy, gy + 1.84)) {
            this.drivingCars.triggerRearDoorOpen(st.carId, cand.doorSide, 1.5);
            this.playerPos.set(cand.x, gy + 1.72, cand.z);
            this.emitTelemetryNow();
            return true;
          }
        }
        this.drivingCars.triggerRearDoorOpen(st.carId, prefSide, 1.5);
        this.playerPos.set(
          exitCandidates[0].x,
          this.city.getGroundHeightAt(exitCandidates[0].x, exitCandidates[0].z, 0) + 1.72,
          exitCandidates[0].z
        );
      }
      this.emitTelemetryNow();
      return true;
    }

    if (this.ridingTruck) {
      const st = this.drivingTrucks.getTruckRiderStateById(
        this.ridingTruck.truckId,
        this.ridingTruckScratch
      );
      const curLat = this.ridingTruck.relLat;
      const exitedTruckId = this.ridingTruck.truckId;
      this.ridingTruck = null;
      this.ridePrompt = null;
      this.velocity.set(0, 0, 0);
      if (st) {
        this.drivingTrucks.triggerRearDoorOpen(exitedTruckId, 1.5);
        const sideX = -st.fwdZ;
        const sideZ = st.fwdX;
        const prefSide: -1 | 1 = curLat >= 0 ? 1 : -1;
        const exitCandidates: Array<{ x: number; z: number }> = [
          {
            x: st.x - st.fwdX * (TRUCK_HALF_LEN + 0.85),
            z: st.z - st.fwdZ * (TRUCK_HALF_LEN + 0.85),
          },
          {
            x: st.x + st.fwdX * -2.0 + sideX * prefSide * (TRUCK_HALF_WIDTH + 0.95),
            z: st.z + st.fwdZ * -2.0 + sideZ * prefSide * (TRUCK_HALF_WIDTH + 0.95),
          },
          {
            x: st.x + st.fwdX * -2.0 - sideX * prefSide * (TRUCK_HALF_WIDTH + 0.95),
            z: st.z + st.fwdZ * -2.0 - sideZ * prefSide * (TRUCK_HALF_WIDTH + 0.95),
          },
        ];
        for (const cand of exitCandidates) {
          const gy = this.city.getGroundHeightAt(cand.x, cand.z, 0);
          if (!this.collidesXZ(cand.x, cand.z, radius, colliders, gy, gy + 1.84)) {
            this.playerPos.set(cand.x, gy + 1.72, cand.z);
            this.emitTelemetryNow();
            return true;
          }
        }
        this.playerPos.set(
          exitCandidates[0].x,
          this.city.getGroundHeightAt(exitCandidates[0].x, exitCandidates[0].z, 0) + 1.72,
          exitCandidates[0].z
        );
      }
      this.emitTelemetryNow();
      return true;
    }

    const footY = this.playerPos.y - 1.72;
    if (
      this.spruceGoose.isBoardable() &&
      this.spruceGoose.isNearPierBoardingPrompt(this.playerPos.x, footY, this.playerPos.z)
    ) {
      this.ridingSpruceGoose = true;
      this.spruceGoose.getDefaultBoardingLocalPos(this.spruceGooseLocalPos);
      this.prevSpruceGooseYaw = this.spruceGoose.getYaw();
      this.velocity.set(0, 0, 0);
      this.spruceGoose.computeEyeWorld(this.spruceGooseLocalPos, 0, 0, this.playerPos);
      this.emitTelemetryNow();
      return true;
    }
    const skiChaletSys = this.city.getSkiChaletSystem();
    const ccCand = skiChaletSys.findBoardableCarNear(
      this.playerPos.x,
      footY,
      this.playerPos.z,
      3.6
    );
    if (ccCand) {
      this.ridingCableCar = {
        carIdx: ccCand.carIdx,
        relAlong: ccCand.relAlong,
        relLat: Math.min(ccCand.relLat, 0.35),
        lastYaw: ccCand.yaw,
      };
      this.ridePrompt = 'Alpine Cable Car at Station · Walk Out or Press E to Exit';
      this.velocity.set(0, 0, 0);
      skiChaletSys.computeRiderEyeWorld(
        ccCand.carIdx,
        this.ridingCableCar.relAlong,
        this.ridingCableCar.relLat,
        this.playerPos
      );
      this.emitTelemetryNow();
      return true;
    }

    const scienceSys = this.city.getScienceInstallationSystem();
    if (scienceSys.isNearTelescopeSeat(this.playerPos.x, footY, this.playerPos.z)) {
      this.ridingTelescope = true;
      this.telescopeEyepiece = false;
      this.telescopeEyepieceFov = 18;
      const st = scienceSys.getTelescopeState(this.telescopeStateScratch);
      scienceSys.computeTelescopeSeatEyeWorld(this.playerPos);
      this.yaw = st.azimuth + Math.PI;
      this.targetYaw = this.yaw;
      this.pitch = THREE.MathUtils.clamp(st.altitude, -1.2, 1.36);
      this.targetPitch = this.pitch;
      this.velocity.set(0, 0, 0);
      this.emitTelemetryNow();
      return true;
    }

    const indHopper = this.city
      .getIndustrialPierSystem()
      .findBoardableHopperNear(this.playerPos.x, footY, this.playerPos.z, 6.8);
    if (indHopper) {
      this.ridingIndustrialTrain = {
        hopperIdx: indHopper.hopperIdx,
        relX: 0,
        relZ: 0,
      };
      this.velocity.set(0, 0, 0);
      const st = this.city
        .getIndustrialPierSystem()
        .getHopperRiderState(indHopper.hopperIdx, 0, 0, this.playerPos);
      this.ridePrompt = st?.statusLabel ?? 'Riding Coal Hopper Train';
      this.emitTelemetryNow();
      return true;
    }

    const jeepCand = this.scienceJeep.findBoardableJeepNear(
      this.playerPos.x,
      this.playerPos.z,
      footY
    );
    if (jeepCand && this.boardJeep(jeepCand.jeepId, jeepCand.seatSide)) return true;

    const carCand = this.drivingCars.findBoardableCarNear(
      this.playerPos.x,
      this.playerPos.z,
      footY
    );
    const truckCand = this.drivingTrucks.findBoardableTruckBedNear(
      this.playerPos.x,
      this.playerPos.z,
      footY
    );
    const pickCar =
      carCand !== null && (truckCand === null || carCand.distance <= truckCand.distance);

    if (pickCar && carCand && this.boardCar(carCand.carId, carCand.seatSide)) return true;
    if (truckCand && this.boardTruck(truckCand.truckId, truckCand.relAlong, truckCand.relLat)) {
      return true;
    }
    return false;
  }

  private boardJeep(jeepId: number, seatSide: -1 | 1): boolean {
    const st = this.scienceJeep.getRiderState(this.ridingJeepScratch, jeepId);
    const relLat = seatSide * JEEP_SEAT_MAX_LAT;
    this.ridingJeep = { jeepId, seatSide, relLat, lastYaw: st.yaw };
    this.ridePrompt = `${st.statusLabel} · Press E to Exit`;
    this.scienceJeep.computeRiderEyeWorld(relLat, this.playerPos, jeepId);
    this.yaw = st.yaw + Math.PI;
    this.targetYaw = this.yaw;
    this.pitch = -0.04;
    this.targetPitch = -0.04;
    this.velocity.set(0, 0, 0);
    this.emitTelemetryNow();
    return true;
  }

  private boardCar(carId: number, seatSide: -1 | 1): boolean {
    const st = this.drivingCars.getCarRiderStateById(carId, this.ridingCarScratch);
    if (!st) return false;
    const relLat = seatSide * CAR_REAR_SEAT_LAT;
    this.ridingCar = { carId, seatSide, relLat, lastYaw: st.yaw };
    this.ridePrompt = `Riding ${st.vehicleLabel} · Press E to Exit`;
    this.drivingCars.triggerRearDoorOpen(carId, seatSide, 1.35);
    this.drivingCars.computeCarSeatEyeWorld(carId, relLat, this.playerPos);
    this.yaw = st.yaw + Math.PI;
    this.targetYaw = this.yaw;
    this.pitch = -0.04;
    this.targetPitch = -0.04;
    this.velocity.set(0, 0, 0);
    this.emitTelemetryNow();
    return true;
  }

  private boardTruck(truckId: number, relAlong: number, relLat: number): boolean {
    const st = this.drivingTrucks.getTruckRiderStateById(truckId, this.ridingTruckScratch);
    if (!st) return false;
    this.ridingTruck = { truckId, relAlong, relLat, lastYaw: st.yaw };
    this.ridePrompt = st.isVan
      ? 'Riding in Cargo Van · Press E to Step Off'
      : 'Riding in Truck Bed · Press E to Step Off';
    this.drivingTrucks.triggerRearDoorOpen(truckId, 1.5);
    this.drivingTrucks.computeTruckBedEyeWorld(truckId, relAlong, relLat, this.playerPos);
    this.velocity.set(0, 0, 0);
    this.emitTelemetryNow();
    return true;
  }

  /**
   * HUD button: exits the current car/truck/jeep if riding one, otherwise boards the
   * nearest car, truck, or Sector IX Jeep (regardless of whether it is moving or the player is at a door).
   */
  public toggleNearestVehicleRide(): boolean {
    if (this.ridingTelescope || this.ridingJeep || this.ridingCar || this.ridingTruck) {
      return this.tryToggleVehicleRide();
    }
    if (this.ridingAirship || this.ridingSpruceGoose || this.ridingTrain || this.ridingStreetcar) {
      return false;
    }
    const maxDist = 400;
    const jeep = this.scienceJeep.findNearestJeep(this.playerPos.x, this.playerPos.z, maxDist);
    const car = this.drivingCars.findNearestCar(this.playerPos.x, this.playerPos.z, maxDist);
    const truck = this.drivingTrucks.findNearestTruck(this.playerPos.x, this.playerPos.z, maxDist);
    let boarded = false;
    if (
      jeep &&
      (!car || jeep.distance <= car.distance) &&
      (!truck || jeep.distance <= truck.distance)
    ) {
      boarded = this.boardJeep(jeep.jeepId, jeep.seatSide);
    }
    if (!boarded && car && (!truck || car.distance <= truck.distance)) {
      boarded = this.boardCar(car.carId, car.seatSide);
    }
    if (!boarded && truck) {
      const relAlong = (TRUCK_BED_MIN_ALONG + TRUCK_BED_MAX_ALONG) * 0.5;
      boarded = this.boardTruck(truck.truckId, relAlong, 0);
    }
    if (boarded) {
      this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
      this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
      this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
    }
    return boarded;
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys[e.code] = false;
  };

  public enterExploration(lockMouse = true): void {
    this.isExploring = true;
    this.isPausedByModal = false;
    this.audio.initAndStart();
    if (lockMouse && this.renderer.domElement.requestPointerLock) {
      try {
        const res = this.renderer.domElement.requestPointerLock() as unknown;
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      } catch {
        // Fallback drag-to-look remains active automatically
      }
    }
  }

  public requestPointerLock(): void {
    if (!this.isExploring || this.isPausedByModal) return;
    try {
      const res = this.renderer.domElement.requestPointerLock?.() as unknown;
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch(() => {});
      }
    } catch {
      // Ignore
    }
  }

  public setModalPaused(paused: boolean): void {
    this.isPausedByModal = paused;
    if (paused && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    if (paused) {
      this.keys = {};
      this.isDraggingLook = false;
      this.lookTouchId = null;
      this.touchMoveX = 0;
      this.touchMoveY = 0;
      this.wireframeVerticalInput = 0;
    } else {
      this.perfMonitor.resetWarmup();
    }
  }

  public toggleFlashlight(): boolean {
    this.flashlightOn = !this.flashlightOn;
    this.audio.playFlashlightClick();
    this.emitTelemetryNow();
    return this.flashlightOn;
  }

  public cycleHighlightsMode(): HighlightsMode {
    const { mode, highlightsEnabled } = this.perfMonitor.cycleHighlightsMode();
    this.applyHighlightsState(highlightsEnabled);
    this.audio.playFlashlightClick();
    return mode;
  }

  public setFidelityMode(mode: FidelityMode, playSound = false): FidelityMode {
    const prevMode = this.perfMonitor.getFidelityMode();
    const { mode: nextMode, fidelityLevel } = this.perfMonitor.setFidelityMode(mode);
    this.applyFidelityLevel(fidelityLevel);
    if (playSound && nextMode !== prevMode) {
      this.audio.playFlashlightClick();
    }
    return nextMode;
  }

  public cycleFidelityMode(): FidelityMode {
    const { mode, fidelityLevel } = this.perfMonitor.cycleFidelityMode();
    this.applyFidelityLevel(fidelityLevel);
    this.audio.playFlashlightClick();
    return mode;
  }

  public getFidelityMode(): FidelityMode {
    return this.perfMonitor.getFidelityMode();
  }

  public cycleWaterShaderMode(): WaterShaderMode {
    const order: WaterShaderMode[] = ['waves', 'specular', 'flat'];
    const nextIdx = (order.indexOf(this.waterShaderMode) + 1) % order.length;
    this.waterShaderMode = order[nextIdx];
    this.mats.setWaterShaderMode(this.waterShaderMode);
    this.city.setWaterShaderMode(this.waterShaderMode);
    this.audio.playFlashlightClick();
    this.emitTelemetryNow();
    return this.waterShaderMode;
  }

  public cycleWeatherMode(): WeatherMode {
    const order: WeatherMode[] = ['clear', 'rain', 'storm'];
    const nextIdx = (order.indexOf(this.weatherMode) + 1) % order.length;
    this.weatherMode = order[nextIdx];
    this.audio.playFlashlightClick();
    this.emitTelemetryNow();
    return this.weatherMode;
  }

  public setWeatherMode(mode: WeatherMode): void {
    this.weatherMode = mode;
    if (mode === 'clear') {
      this.rainIntensity = 0;
      this.overcastAmount = 0;
      this.rainSystem.resetEffects();
    } else if (mode === 'rain') {
      this.rainIntensity = 0.78;
      this.overcastAmount = 0.88;
    } else {
      this.rainIntensity = 1.0;
      this.overcastAmount = 1.0;
    }
    this.emitTelemetryNow();
  }

  public getWeatherMode(): WeatherMode {
    return this.weatherMode;
  }

  private setFlightLodActive(active: boolean, skipGroundRefresh = false): void {
    if (this.flightLodActive === active) return;
    this.flightLodActive = active;
    this.mats.setFlightLodActive(active);
    this.city.setFlightLodMode(active);
    if (active) {
      this.city.updateFlightLod(this.playerPos.x, this.playerPos.z);
    } else if (!skipGroundRefresh) {
      this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
      this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
      this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
    }
  }

  public toggleWireframeMode(): boolean {
    this.wireframeMode = !this.wireframeMode;
    this.mats.setWireframeEnabled(this.wireframeMode);
    this.mats.applyWireframeToObject(this.scene, this.wireframeMode);
    if (this.wireframeMode) {
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.density = 0;
      }
      this.ridingAirship = false;
      this.ridingSpruceGoose = false;
      this.setFlightLodActive(false);
      this.ridingTrain = null;
      this.ridingStreetcar = null;
      this.ridingWestRail = null;
      this.ridingCableCar = null;
      this.ridingTruck = null;
      this.ridingCar = null;
      this.ridingJeep = null;
      this.exitTelescopeSeatState();
      this.activeLadderClimb = null;
      this.ridingIndustrialTrain = null;
      this.industrialDumpDrop = null;
      this.nearbyLadder = null;
      this.ladderPrompt = null;
      this.ridePrompt = null;
    } else {
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.density = PRESETS[this.currentPreset].fogDensity;
      }
      this.wireframeVerticalInput = 0;
      this.velocity.set(0, 0, 0);
    }
    this.audio.playFlashlightClick();
    this.emitTelemetryNow();
    return this.wireframeMode;
  }

  public toggleZephyrDisabled(): boolean {
    this.zephyrDisabled = !this.zephyrDisabled;
    this.westRail.setTrainsEnabled(!this.zephyrDisabled);
    if (this.zephyrDisabled) {
      this.ridingWestRail = null;
      this.westRailHeadlightScratch.length = 0;
    }
    this.audio.playFlashlightClick();
    this.emitTelemetryNow();
    return this.zephyrDisabled;
  }

  private getDefaultPixelRatio(): number {
    return this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  }

  private getTargetPixelRatio(level: FidelityLevel = this.appliedFidelityLevel): number {
    const baseRatio = this.getDefaultPixelRatio();
    return level === 'low' ? baseRatio * 0.5 : baseRatio;
  }

  private applyFidelityLevel(level: FidelityLevel): void {
    if (level !== this.appliedFidelityLevel) {
      this.appliedFidelityLevel = level;
      this.renderer.setPixelRatio(this.getTargetPixelRatio(level));
    }
    this.emitTelemetryNow();
  }

  private applyHighlightsState(enabled: boolean): void {
    if (enabled !== this.appliedHighlightsEnabled) {
      this.appliedHighlightsEnabled = enabled;
      this.scene.environment = enabled ? this.pmremTexture : null;
      this.scene.environmentIntensity = enabled
        ? THREE.MathUtils.lerp(0.20, 0.46, this.sunAmount)
        : 0;
      this.mats.setHighlightsEnabled(enabled);
      this.city.setSpecularEnabled(enabled);
    }
    this.emitTelemetryNow();
  }

  public setAtmospherePreset(preset: AtmospherePreset, immediate = false): void {
    this.currentPreset = preset;
    if (immediate) {
      const p = PRESETS[preset];
      this.sunAmount = isDaytimePreset(preset) ? 1 : 0;
      if (this.scene.background instanceof THREE.Color) {
        this.scene.background.setHex(p.skyHex);
      }
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.setHex(p.skyHex);
        this.scene.fog.density = this.wireframeMode ? 0 : p.fogDensity;
      }
      this.hemiLight.color.setHex(p.hemiSky);
      this.hemiLight.groundColor.setHex(p.hemiGround);
      this.hemiLight.intensity = p.hemiIntensity;
      this.keyLight.color.setHex(p.keyColor);
      this.keyLight.intensity = p.keyIntensity;
      this.rimLight.color.setHex(p.rimColor);
      this.rimLight.intensity = p.rimIntensity;
      this.currentShadowTint.setHex(p.shadowTint);
      this.currentShadowOpacity = p.shadowOpacity;
      this.mats.setAtmosphereSun(this.sunAmount);
      this.city.setAtmosphereSun(this.sunAmount);
      this.zeppelins.setAtmosphereSun(this.sunAmount);
    }
  }

  public regenerateCity(newSeed: number): void {
    this.seed = newSeed;
    setActiveMonoTrackSeed(this.seed);
    this.shadowVolumes.detachStaticCityRoot(this.city.shadowVolumeRoot);
    this.scene.remove(this.city.rootGroup);
    this.city.dispose();
    this.scene.remove(this.streetcars.group);
    this.streetcars.dispose();
    this.scene.remove(this.drivingTrucks.group);
    this.drivingTrucks.dispose();
    this.scene.remove(this.drivingCars.group);
    this.drivingCars.dispose();
    this.scene.remove(this.scienceJeep.group);
    this.scienceJeep.dispose();
    this.scene.remove(this.distantMountains.group);
    this.distantMountains.dispose();
    this.scene.remove(this.riverWaterfalls.group);
    this.riverWaterfalls.dispose();

    this.distantMountains = createDistantMountainsSystem(this.seed, KEY_LIGHT_DIR);
    this.scene.add(this.distantMountains.group);
    this.riverWaterfalls = createRiverWaterfallsSystem(this.seed);
    this.scene.add(this.riverWaterfalls.group);
    this.city = createCityGenerator(this.seed, this.mats, this.isSoftwareGl);
    this.city.setWaterShaderMode(this.waterShaderMode);
    this.city.setSpecularEnabled(this.appliedHighlightsEnabled);
    this.city.setAtmosphereSun(this.sunAmount);
    this.perfMonitor.resetWarmup();
    this.scene.add(this.city.rootGroup);
    this.shadowVolumes.attachStaticCityRoot(this.city.shadowVolumeRoot);
    this.streetcars = createStreetcarSystem(this.mats, this.city.getStreetcarNetwork());
    this.scene.add(this.streetcars.group);
    this.drivingTrucks = createDrivingTruckSystem(
      this.seed,
      this.mats,
      this.city.getStreetcarNetwork()
    );
    this.scene.add(this.drivingTrucks.group);
    this.drivingCars = createDrivingCarSystem(
      this.seed,
      this.mats,
      this.city.getStreetcarNetwork()
    );
    this.scene.add(this.drivingCars.group);
    this.scienceJeep = createScienceJeepSystem(this.mats, this.seed);
    this.scene.add(this.scienceJeep.group);

    this.playerPos.set(0, 1.72, -32);
    this.velocity.set(0, 0, 0);
    this.ridingTrain = null;
    this.ridingStreetcar = null;
    this.ridingWestRail = null;
    this.ridingCableCar = null;
    this.ridingTruck = null;
    this.ridingCar = null;
    this.ridingJeep = null;
    this.exitTelescopeSeatState();
    this.activeLadderClimb = null;
    this.ridingIndustrialTrain = null;
    this.industrialDumpDrop = null;
    this.nearbyLadder = null;
    this.ladderPrompt = null;
    this.ridingAirship = false;
    this.ridingSpruceGoose = false;
    this.setFlightLodActive(false, true);
    this.yaw = 0;
    this.targetYaw = 0;
    this.pitch = 0.08;
    this.targetPitch = 0.08;
    this.lastStreamBx = 9999;
    this.lastStreamBz = 9999;
    this.discoveredIds.clear();
    this.rainSystem.resetEffects();

    this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
    if (this.wireframeMode) {
      this.mats.applyWireframeToObject(this.scene, true);
    }
    this.perfMonitor.resetWarmup();
    this.emitTelemetryNow();
  }

  public teleportToUnionStation(): void {
    this.playerPos.set(0, 0.18 + 1.72, -15.0);
    this.yaw = Math.PI;
    this.targetYaw = Math.PI;
    this.pitch = 0.12;
    this.targetPitch = 0.12;
    this.velocity.set(0, 0, 0);
    this.ridingTrain = null;
    this.ridingStreetcar = null;
    this.ridingWestRail = null;
    this.ridingCableCar = null;
    this.ridingTruck = null;
    this.ridingCar = null;
      this.ridingJeep = null;
      this.exitTelescopeSeatState();
      this.activeLadderClimb = null;
      this.ridingIndustrialTrain = null;
      this.industrialDumpDrop = null;
      this.nearbyLadder = null;
      this.ladderPrompt = null;
    this.ridingAirship = false;
    this.ridingSpruceGoose = false;
    this.setFlightLodActive(false, true);
    this.lastStreamBx = 0;
    this.lastStreamBz = 0;
    this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
    this.perfMonitor.resetWarmup();
    this.emitTelemetryNow();
  }

  public teleportToNearestHotel(): void {
    const dest = this.city.findNearestHotelEntrance(this.playerPos.x, this.playerPos.z);
    if (dest) {
      this.playerPos.copy(dest);
      this.velocity.set(0, 0, 0);
      this.ridingTrain = null;
      this.ridingStreetcar = null;
      this.ridingWestRail = null;
      this.ridingCableCar = null;
      this.ridingTruck = null;
      this.ridingCar = null;
      this.ridingJeep = null;
      this.exitTelescopeSeatState();
      this.activeLadderClimb = null;
      this.ridingIndustrialTrain = null;
      this.industrialDumpDrop = null;
      this.nearbyLadder = null;
      this.ladderPrompt = null;
      this.ridingAirship = false;
      this.ridingSpruceGoose = false;
      this.setFlightLodActive(false, true);
      this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
      this.emitTelemetryNow();
    }
  }

  public teleportToNearestSubway(): void {
    const dest = this.city.findNearestSubwayEntrance(this.playerPos.x, this.playerPos.z);
    if (dest) {
      this.playerPos.copy(dest.position);
      this.yaw = dest.yaw;
      this.targetYaw = dest.yaw;
      this.pitch = -0.12;
      this.targetPitch = -0.12;
      this.velocity.set(0, 0, 0);
      this.ridingTrain = null;
      this.ridingStreetcar = null;
      this.ridingWestRail = null;
      this.ridingCableCar = null;
      this.ridingTruck = null;
      this.ridingCar = null;
      this.ridingJeep = null;
      this.exitTelescopeSeatState();
      this.activeLadderClimb = null;
      this.ridingIndustrialTrain = null;
      this.industrialDumpDrop = null;
      this.nearbyLadder = null;
      this.ladderPrompt = null;
      this.ridingAirship = false;
      this.ridingSpruceGoose = false;
      this.setFlightLodActive(false, true);
      this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
      this.emitTelemetryNow();
    }
  }

  public teleportToShip(): void {
    this.playerPos.set(
      TITANIC_SHIP_BOARDING_POS.x,
      TITANIC_SHIP_BOARDING_POS.y,
      TITANIC_SHIP_BOARDING_POS.z
    );
    this.yaw = TITANIC_SHIP_BOARDING_POS.yaw;
    this.targetYaw = TITANIC_SHIP_BOARDING_POS.yaw;
    this.pitch = 0.04;
    this.targetPitch = 0.04;
    this.velocity.set(0, 0, 0);
    this.ridingTrain = null;
    this.ridingStreetcar = null;
    this.ridingWestRail = null;
    this.ridingCableCar = null;
    this.ridingTruck = null;
    this.ridingCar = null;
      this.ridingJeep = null;
      this.exitTelescopeSeatState();
      this.activeLadderClimb = null;
      this.ridingIndustrialTrain = null;
      this.industrialDumpDrop = null;
      this.nearbyLadder = null;
      this.ladderPrompt = null;
    this.ridingAirship = false;
    this.ridingSpruceGoose = false;
    this.setFlightLodActive(false, true);
    this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
    this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
    this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
    this.emitTelemetryNow();
  }

  public getSeed(): number {
    return this.seed;
  }

  /** Current eye position and view angles, for saving or sharing a location. */
  public getPlayerPose(): PlayerPose {
    let x = this.playerPos.x;
    let y = this.playerPos.y;
    let z = this.playerPos.z;
    if (this.ridingAirship) {
      // The airship drifts away; save the street below instead of mid-air.
      y = this.city.getGroundHeightAt(x, z, 0) + 1.72;
    } else if (this.ridingSpruceGoose) {
      // Save Pier 58 boarding finger dock instead of mid-air over the harbor/ocean.
      const dockPos = new THREE.Vector3();
      this.spruceGoose.getPierDisembarkWorldPos(dockPos);
      x = dockPos.x;
      y = dockPos.y;
      z = dockPos.z;
    } else if (this.ridingCableCar) {
      // Save the alpine base station concourse rather than mid-air on the cable.
      x = -150.5;
      z = -7001.5;
      y = this.city.getGroundHeightAt(x, z, 0.9) + 1.72;
    }
    return { x, y, z, yaw: this.yaw, pitch: this.pitch };
  }

  /** Teleport to a previously saved pose (dismounting any vehicle). */
  public setPlayerPose(pose: PlayerPose): void {
    if (![pose.x, pose.y, pose.z, pose.yaw, pose.pitch].every(Number.isFinite)) return;
    const pitch = THREE.MathUtils.clamp(pose.pitch, -1.32, 1.38);
    this.playerPos.set(pose.x, pose.y, pose.z);
    this.yaw = pose.yaw;
    this.targetYaw = pose.yaw;
    this.pitch = pitch;
    this.targetPitch = pitch;
    this.velocity.set(0, 0, 0);
    this.ridingTrain = null;
    this.ridingStreetcar = null;
    this.ridingWestRail = null;
    this.ridingCableCar = null;
    this.ridingTruck = null;
    this.ridingCar = null;
      this.ridingJeep = null;
      this.exitTelescopeSeatState();
      this.activeLadderClimb = null;
      this.ridingIndustrialTrain = null;
      this.industrialDumpDrop = null;
      this.nearbyLadder = null;
      this.ladderPrompt = null;
    this.ridingAirship = false;
    this.ridingSpruceGoose = false;
    this.setFlightLodActive(false, true);
    this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
    this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
    this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z, undefined, this.playerPos.y);
    this.perfMonitor.resetWarmup();
    this.emitTelemetryNow();
  }

  public toggleBoardLowAirship(): void {
    if (this.ridingAirship) {
      this.ridingAirship = false;
      this.setFlightLodActive(false, true);
      this.velocity.set(0, 0, 0);
      this.zeppelins.getFlagshipWorldPosition(this.flagshipWorldPosScratch);
      const fx = this.flagshipWorldPosScratch.x;
      const fz = this.flagshipWorldPosScratch.z;
      this.city.updateAroundPlayer(fx, fz);

      let landed = false;
      const radii = [0, 12, 24, 36, 48];
      for (let rIdx = 0; rIdx < radii.length && !landed; rIdx++) {
        const rad = radii[rIdx];
        const steps = rad === 0 ? 1 : 8;
        for (let s = 0; s < steps; s++) {
          const ang = (s / steps) * Math.PI * 2;
          const cx = fx + Math.cos(ang) * rad;
          const cz = fz + Math.sin(ang) * rad;
          const gy = this.city.getGroundHeightAt(cx, cz, 0);
          if (gy < -0.3 || gy > 2.5) continue;
          const colliders = this.city.getCollidersNear(cx, cz);
          if (!this.collidesXZ(cx, cz, 0.78, colliders, gy, gy + 1.84)) {
            this.playerPos.set(cx, gy + 1.72, cz);
            landed = true;
            break;
          }
        }
      }
      if (!landed) {
        const hotelDest = this.city.findNearestHotelEntrance(fx, fz);
        if (hotelDest) {
          this.playerPos.copy(hotelDest);
        } else {
          this.playerPos.set(fx, 1.72, fz);
        }
      }
      this.pitch = 0.08;
      this.targetPitch = 0.08;
      this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
      this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
      this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
      this.emitTelemetryNow();
      return;
    }

    this.ridingTrain = null;
    this.ridingStreetcar = null;
    this.ridingWestRail = null;
    this.ridingCableCar = null;
    this.ridingTruck = null;
    this.ridingCar = null;
      this.ridingJeep = null;
      this.exitTelescopeSeatState();
      this.activeLadderClimb = null;
      this.ridingIndustrialTrain = null;
      this.industrialDumpDrop = null;
      this.nearbyLadder = null;
      this.ladderPrompt = null;
    this.ridingSpruceGoose = false;
    this.ridingAirship = true;
    this.velocity.set(0, 0, 0);
    this.zeppelins.getFlagshipBoardingLocalPos(this.airshipLocalPos);
    this.prevFlagshipYaw = this.zeppelins.getFlagshipYaw();
    this.yaw = this.prevFlagshipYaw + Math.PI;
    this.targetYaw = this.yaw;
    this.pitch = -0.14;
    this.targetPitch = -0.14;
    this.airshipZoneLabel = 'Flagship Airship · Observation Gondola';
    this.zeppelins.computeFlagshipEyeWorld(this.airshipLocalPos, 0, 0, this.playerPos);
    this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
    this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
    this.setFlightLodActive(false, true);
    this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
    this.emitTelemetryNow();
  }

  public inspectHoveredArtifact(): void {
    if (!this.hoveredArtifact) return;
    const art = this.hoveredArtifact;
    art.discovered = true;
    this.discoveredIds.add(art.instanceId);
    if (art.lightAnchor) {
      art.lightAnchor.baseIntensity = 1.6;
    }
    this.audio.playDiscoveryChime();
    const bx = Math.round(this.playerPos.x / GRID_STEP);
    const bz = Math.round(this.playerPos.z / GRID_STEP);
    const addr = formatStreetAddress(bx, bz);
    this.callbacks.onInspectArtifact(art, addr.intersection);
    this.emitTelemetryNow();
  }

  private getTrainCorridorHalfWidth(trainRelX: number, isMono = false): number {
    // Narrow to accordion gangway bellows width between cars
    const joins = isMono ? [-5.56, 5.56] : [-11.12, 0, 11.12];
    for (let i = 0; i < joins.length; i++) {
      if (Math.abs(trainRelX - joins[i]) < 0.78) {
        return 0.40;
      }
    }
    return 0.84;
  }

  private evalMonoRiderFrame(
    qCenter: number,
    relAlong: number,
    relLat: number,
    speedNorm: number
  ) {
    const halfCar = MONO_CAR_PITCH * 0.5;
    const blendHalf = 0.55;
    let idxA = relAlong < -halfCar ? 0 : relAlong > halfCar ? 2 : 1;
    let idxB = idxA;
    let blendT = 0;

    if (Math.abs(relAlong + halfCar) < blendHalf) {
      idxA = 0;
      idxB = 1;
      const t = THREE.MathUtils.clamp((relAlong - (-halfCar - blendHalf)) / (2 * blendHalf), 0, 1);
      blendT = t * t * t * (10 + t * (-15 + 6 * t));
    } else if (Math.abs(relAlong - halfCar) < blendHalf) {
      idxA = 1;
      idxB = 2;
      const t = THREE.MathUtils.clamp((relAlong - (halfCar - blendHalf)) / (2 * blendHalf), 0, 1);
      blendT = t * t * t * (10 + t * (-15 + 6 * t));
    }

    const offA = MONO_CAR_OFFSETS[idxA];
    const pA = evalMonoCarPoseOnTrack(qCenter, offA, this.monoPoseA);
    const locA = relAlong - offA;
    const xA = pA.carX + locA * pA.fwdX + relLat * pA.rightX;
    const zA = pA.carZ + locA * pA.fwdZ + relLat * pA.rightZ;
    const bankA = evalMonoCarBank(qCenter + offA, speedNorm);

    if (idxB === idxA || blendT <= 0) {
      this.monoRiderFrame.x = xA;
      this.monoRiderFrame.z = zA;
      this.monoRiderFrame.fwdX = pA.fwdX;
      this.monoRiderFrame.fwdZ = pA.fwdZ;
      this.monoRiderFrame.rightX = pA.rightX;
      this.monoRiderFrame.rightZ = pA.rightZ;
      this.monoRiderFrame.yaw = pA.yaw;
      this.monoRiderFrame.bankRad = bankA;
      return this.monoRiderFrame;
    }

    const offB = MONO_CAR_OFFSETS[idxB];
    const pB = evalMonoCarPoseOnTrack(qCenter, offB, this.monoPoseB);
    const locB = relAlong - offB;
    const xB = pB.carX + locB * pB.fwdX + relLat * pB.rightX;
    const zB = pB.carZ + locB * pB.fwdZ + relLat * pB.rightZ;
    const bankB = evalMonoCarBank(qCenter + offB, speedNorm);

    const dYaw = Math.atan2(Math.sin(pB.yaw - pA.yaw), Math.cos(pB.yaw - pA.yaw));
    const yaw = pA.yaw + dYaw * blendT;
    const fwdX = Math.cos(yaw);
    const fwdZ = -Math.sin(yaw);

    this.monoRiderFrame.x = THREE.MathUtils.lerp(xA, xB, blendT);
    this.monoRiderFrame.z = THREE.MathUtils.lerp(zA, zB, blendT);
    this.monoRiderFrame.fwdX = fwdX;
    this.monoRiderFrame.fwdZ = fwdZ;
    this.monoRiderFrame.rightX = -fwdZ;
    this.monoRiderFrame.rightZ = fwdX;
    this.monoRiderFrame.yaw = yaw;
    this.monoRiderFrame.bankRad = THREE.MathUtils.lerp(bankA, bankB, blendT);
    return this.monoRiderFrame;
  }

  private evalRedRiderFrame(
    qCenter: number,
    relAlong: number,
    relLat: number
  ) {
    const blendHalf = 0.55;
    const joins = [
      (SUBWAY_CAR_OFFSETS[0] + SUBWAY_CAR_OFFSETS[1]) * 0.5,
      (SUBWAY_CAR_OFFSETS[1] + SUBWAY_CAR_OFFSETS[2]) * 0.5,
      (SUBWAY_CAR_OFFSETS[2] + SUBWAY_CAR_OFFSETS[3]) * 0.5,
    ];
    let idxA = relAlong < joins[0] ? 0 : relAlong < joins[1] ? 1 : relAlong < joins[2] ? 2 : 3;
    let idxB = idxA;
    let blendT = 0;

    for (let j = 0; j < joins.length; j++) {
      const jPos = joins[j];
      if (Math.abs(relAlong - jPos) < blendHalf) {
        idxA = j;
        idxB = j + 1;
        const t = THREE.MathUtils.clamp((relAlong - (jPos - blendHalf)) / (2 * blendHalf), 0, 1);
        blendT = t * t * t * (10 + t * (-15 + 6 * t));
        break;
      }
    }

    const offA = SUBWAY_CAR_OFFSETS[idxA];
    const pA = evalRedCarPoseOnTrack(qCenter, offA, this.monoPoseA);
    const locA = relAlong - offA;
    const xA = pA.carX + locA * pA.fwdX + relLat * pA.rightX;
    const zA = pA.carZ + locA * pA.fwdZ + relLat * pA.rightZ;

    if (idxB === idxA || blendT <= 0) {
      this.monoRiderFrame.x = xA;
      this.monoRiderFrame.z = zA;
      this.monoRiderFrame.fwdX = pA.fwdX;
      this.monoRiderFrame.fwdZ = pA.fwdZ;
      this.monoRiderFrame.rightX = pA.rightX;
      this.monoRiderFrame.rightZ = pA.rightZ;
      this.monoRiderFrame.yaw = pA.yaw;
      this.monoRiderFrame.bankRad = 0;
      return this.monoRiderFrame;
    }

    const offB = SUBWAY_CAR_OFFSETS[idxB];
    const pB = evalRedCarPoseOnTrack(qCenter, offB, this.monoPoseB);
    const locB = relAlong - offB;
    const xB = pB.carX + locB * pB.fwdX + relLat * pB.rightX;
    const zB = pB.carZ + locB * pB.fwdZ + relLat * pB.rightZ;

    const dYaw = Math.atan2(Math.sin(pB.yaw - pA.yaw), Math.cos(pB.yaw - pA.yaw));
    const yaw = pA.yaw + dYaw * blendT;
    const fwdX = Math.cos(yaw);
    const fwdZ = -Math.sin(yaw);

    this.monoRiderFrame.x = THREE.MathUtils.lerp(xA, xB, blendT);
    this.monoRiderFrame.z = THREE.MathUtils.lerp(zA, zB, blendT);
    this.monoRiderFrame.fwdX = fwdX;
    this.monoRiderFrame.fwdZ = fwdZ;
    this.monoRiderFrame.rightX = -fwdZ;
    this.monoRiderFrame.rightZ = fwdX;
    this.monoRiderFrame.yaw = yaw;
    this.monoRiderFrame.bankRad = 0;
    return this.monoRiderFrame;
  }

  private evalBlueRiderFrame(
    track: 0 | 1,
    qCenter: number,
    relAlong: number,
    relLat: number
  ) {
    const blendHalf = 0.55;
    const joins = [
      (SUBWAY_CAR_OFFSETS[0] + SUBWAY_CAR_OFFSETS[1]) * 0.5,
      (SUBWAY_CAR_OFFSETS[1] + SUBWAY_CAR_OFFSETS[2]) * 0.5,
      (SUBWAY_CAR_OFFSETS[2] + SUBWAY_CAR_OFFSETS[3]) * 0.5,
    ];
    let idxA = relAlong < joins[0] ? 0 : relAlong < joins[1] ? 1 : relAlong < joins[2] ? 2 : 3;
    let idxB = idxA;
    let blendT = 0;

    for (let j = 0; j < joins.length; j++) {
      const jPos = joins[j];
      if (Math.abs(relAlong - jPos) < blendHalf) {
        idxA = j;
        idxB = j + 1;
        const t = THREE.MathUtils.clamp((relAlong - (jPos - blendHalf)) / (2 * blendHalf), 0, 1);
        blendT = t * t * t * (10 + t * (-15 + 6 * t));
        break;
      }
    }

    const offA = SUBWAY_CAR_OFFSETS[idxA];
    const pA = evalBlueCarPoseOnTrack(track, qCenter, offA, this.monoPoseA);
    const locA = relAlong - offA;
    const xA = pA.carX + locA * pA.fwdX + relLat * pA.rightX;
    const zA = pA.carZ + locA * pA.fwdZ + relLat * pA.rightZ;

    if (idxB === idxA || blendT <= 0) {
      this.monoRiderFrame.x = xA;
      this.monoRiderFrame.z = zA;
      this.monoRiderFrame.fwdX = pA.fwdX;
      this.monoRiderFrame.fwdZ = pA.fwdZ;
      this.monoRiderFrame.rightX = pA.rightX;
      this.monoRiderFrame.rightZ = pA.rightZ;
      this.monoRiderFrame.yaw = pA.yaw;
      this.monoRiderFrame.bankRad = 0;
      return this.monoRiderFrame;
    }

    const offB = SUBWAY_CAR_OFFSETS[idxB];
    const pB = evalBlueCarPoseOnTrack(track, qCenter, offB, this.monoPoseB);
    const locB = relAlong - offB;
    const xB = pB.carX + locB * pB.fwdX + relLat * pB.rightX;
    const zB = pB.carZ + locB * pB.fwdZ + relLat * pB.rightZ;

    const dYaw = Math.atan2(Math.sin(pB.yaw - pA.yaw), Math.cos(pB.yaw - pA.yaw));
    const yaw = pA.yaw + dYaw * blendT;
    const fwdX = Math.cos(yaw);
    const fwdZ = -Math.sin(yaw);

    this.monoRiderFrame.x = THREE.MathUtils.lerp(xA, xB, blendT);
    this.monoRiderFrame.z = THREE.MathUtils.lerp(zA, zB, blendT);
    this.monoRiderFrame.fwdX = fwdX;
    this.monoRiderFrame.fwdZ = fwdZ;
    this.monoRiderFrame.rightX = -fwdZ;
    this.monoRiderFrame.rightZ = fwdX;
    this.monoRiderFrame.yaw = yaw;
    this.monoRiderFrame.bankRad = 0;
    return this.monoRiderFrame;
  }

  private tryHandoffYardRiderToMainline(elapsed: number): boolean {
    if (!this.ridingTrain || this.ridingTrain.lineType !== 'yard') return false;
    const yardSim = this.subwayTrains.getGreenYardSimulation();
    const uid = this.ridingTrain.trainId;
    const yt = yardSim.getTrainByUid(uid);
    let track: 0 | 1;
    let mainlineTrainId: number;
    let dirSign: 1 | -1;

    if (!yt) {
      const handoff = yardSim.getCompletedDepartureHandoff(uid);
      if (!handoff) {
        this.ridingTrain = null;
        return false;
      }
      track = handoff.track;
      mainlineTrainId = handoff.mainlineTrainId;
      dirSign = handoff.dirSign;
    } else if (yt.phase === 'departing' && yt.s >= yt.route.seamS - 0.05 && elapsed >= yt.seamTime - 1e-6) {
      track = yt.route.mainlineTrack;
      mainlineTrainId = yt.mainlineTrainId;
      dirSign = yt.facingDir;
      yt.hasRider = false;
    } else {
      return false;
    }

    const ewState = this.subwayTrains.getLocalTrainStateById(
      'ew',
      0,
      track,
      mainlineTrainId,
      elapsed,
      this.ridingTrainScratch
    );
    const relAlong = this.ridingTrain.yardRelAlong ?? 0;
    const relLat = this.ridingTrain.yardRelLat ?? 0;
    this.playerPos.x = ewState.worldX + relAlong * dirSign;
    this.playerPos.z = ewState.worldZ + relLat * dirSign;
    this.playerPos.y = ewState.floorY + 1.72;
    this.ridingTrain = {
      lineType: 'ew',
      lineZ: 0,
      track,
      trainId: mainlineTrainId,
    };
    return true;
  }

  private ejectFromWestRailAtMountainTunnel(): void {
    this.ridingWestRail = null;
    this.playerPos.x = WEST_RAIL_TUNNEL_EJECT_X;
    this.playerPos.z = WEST_RAIL_TUNNEL_EJECT_Z;
    this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
    this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
    this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
    const groundY = this.city.getGroundHeightAt(this.playerPos.x, this.playerPos.z, 0.2);
    this.playerPos.y = groundY + 1.72;
    this.velocity.set(0, 0, 0);
  }

  private resolveMovement(delta: number, elapsed: number): number {
    // Carry player smoothly with any boarded West Rail train, streetcar, IRT train, or articulated monorail prior to walking displacement
    if (this.ridingWestRail) {
      const wr = this.westRail.getCarPoseById(
        this.ridingWestRail.trainId,
        this.ridingWestRail.carIdx,
        elapsed,
        this.ridingWestRailScratch
      );
      this.playerPos.x = wr.centerX + this.ridingWestRail.relAlong * wr.fwdX + this.ridingWestRail.relLat * wr.sideX;
      this.playerPos.z = wr.centerZ + this.ridingWestRail.relAlong * wr.fwdZ + this.ridingWestRail.relLat * wr.sideZ;
      if (this.playerPos.z <= WEST_RAIL_TUNNEL_PORTAL_Z + 2.5) {
        this.ejectFromWestRailAtMountainTunnel();
        return 0;
      }
      const deltaYaw = Math.atan2(
        Math.sin(wr.yaw - this.ridingWestRail.lastYaw),
        Math.cos(wr.yaw - this.ridingWestRail.lastYaw)
      );
      this.ridingWestRail.lastYaw = wr.yaw;
      this.yaw += deltaYaw;
      this.targetYaw += deltaYaw;
    } else if (this.ridingStreetcar) {
      const st = this.streetcars.getStreetcarStateById(
        this.ridingStreetcar.routeIdx,
        this.ridingStreetcar.trackDir,
        this.ridingStreetcar.carId,
        elapsed,
        this.ridingStreetcarScratch,
        Boolean(this.ridingStreetcar.isTrailer)
      );
      if (!st) {
        this.ridingStreetcar = null;
      } else {
        this.playerPos.x =
          st.centerX +
          this.ridingStreetcar.relAlong * st.fwdX +
          this.ridingStreetcar.relLat * st.sideX;
        this.playerPos.z =
          st.centerZ +
          this.ridingStreetcar.relAlong * st.fwdZ +
          this.ridingStreetcar.relLat * st.sideZ;
        const deltaYaw = Math.atan2(
          Math.sin(st.yaw - this.ridingStreetcar.lastYaw),
          Math.cos(st.yaw - this.ridingStreetcar.lastYaw)
        );
        this.ridingStreetcar.lastYaw = st.yaw;
        this.yaw += deltaYaw;
        this.targetYaw += deltaYaw;
      }
    } else if (this.ridingTrain) {
      if (this.ridingTrain.lineType === 'mono') {
        const mState = this.subwayTrains.getLocalTrainStateById(
          'mono',
          0,
          this.ridingTrain.track,
          this.ridingTrain.trainId,
          elapsed,
          this.ridingTrainScratch
        );
        this.ridingTrain.track = mState.track;
        const frame = this.evalMonoRiderFrame(
          mState.q ?? 0,
          this.ridingTrain.monoRelAlong ?? 0,
          this.ridingTrain.monoRelLat ?? 0,
          mState.speedNorm
        );
        const prevYaw = this.ridingTrain.monoLastYaw ?? frame.yaw;
        const deltaYaw = Math.atan2(Math.sin(frame.yaw - prevYaw), Math.cos(frame.yaw - prevYaw));
        this.ridingTrain.monoLastYaw = frame.yaw;
        this.yaw += deltaYaw;
        this.targetYaw += deltaYaw;
      } else if (this.ridingTrain.lineType === 'diag') {
        const dState = this.subwayTrains.getLocalTrainStateById(
          'diag',
          0,
          this.ridingTrain.track,
          this.ridingTrain.trainId,
          elapsed,
          this.ridingTrainScratch
        );
        this.ridingTrain.track = dState.track;
        const frame = this.evalRedRiderFrame(
          dState.q ?? 0,
          this.ridingTrain.redRelAlong ?? 0,
          this.ridingTrain.redRelLat ?? 0
        );
        const prevYaw = this.ridingTrain.redLastYaw ?? frame.yaw;
        const deltaYaw = Math.atan2(Math.sin(frame.yaw - prevYaw), Math.cos(frame.yaw - prevYaw));
        this.ridingTrain.redLastYaw = frame.yaw;
        this.yaw += deltaYaw;
        this.targetYaw += deltaYaw;
      } else if (this.ridingTrain.lineType === 'blue') {
        const bState = this.subwayTrains.getLocalTrainStateById(
          'blue',
          0,
          this.ridingTrain.track,
          this.ridingTrain.trainId,
          elapsed,
          this.ridingTrainScratch
        );
        const frame = this.evalBlueRiderFrame(
          this.ridingTrain.track,
          bState.q ?? 0,
          this.ridingTrain.blueRelAlong ?? 0,
          this.ridingTrain.blueRelLat ?? 0
        );
        const prevYaw = this.ridingTrain.blueLastYaw ?? frame.yaw;
        const deltaYaw = Math.atan2(Math.sin(frame.yaw - prevYaw), Math.cos(frame.yaw - prevYaw));
        this.ridingTrain.blueLastYaw = frame.yaw;
        this.yaw += deltaYaw;
        this.targetYaw += deltaYaw;
      } else if (this.ridingTrain.lineType === 'yard') {
        if (!this.tryHandoffYardRiderToMainline(elapsed)) {
          const yt = this.subwayTrains.getGreenYardSimulation().getTrainByUid(this.ridingTrain.trainId);
          if (!yt) {
            this.ridingTrain = null;
          } else {
            yt.hasRider = true;
            if (
              this.subwayTrains.evalYardRiderFrame(
                yt.uid,
                this.ridingTrain.yardRelAlong ?? 0,
                this.ridingTrain.yardRelLat ?? 0,
                this.yardRiderFrameScratch
              )
            ) {
              const prevYaw = this.ridingTrain.yardLastYaw ?? this.yardRiderFrameScratch.yaw;
              const deltaYaw = Math.atan2(
                Math.sin(this.yardRiderFrameScratch.yaw - prevYaw),
                Math.cos(this.yardRiderFrameScratch.yaw - prevYaw)
              );
              this.ridingTrain.yardLastYaw = this.yardRiderFrameScratch.yaw;
              this.yaw += deltaYaw;
              this.targetYaw += deltaYaw;
            }
          }
        }
      } else {
        const handoff = this.subwayTrains.getEwLoopHandoff(
          this.ridingTrain.lineZ,
          this.ridingTrain.track,
          this.ridingTrain.trainId,
          elapsed
        );
        if (handoff) {
          const relAlong = this.ridingTrain.ewLoopRelAlong ?? 0;
          const relLat = this.ridingTrain.ewLoopRelLat ?? 0;
          this.ridingTrain.track = handoff.track;
          this.ridingTrain.trainId = handoff.trainId;
          this.ridingTrain.ewLoopRelAlong = undefined;
          this.ridingTrain.ewLoopRelLat = undefined;
          this.ridingTrain.ewLoopLastYaw = undefined;
          const ewState = this.subwayTrains.getLocalTrainStateById(
            'ew',
            this.ridingTrain.lineZ,
            handoff.track,
            handoff.trainId,
            elapsed,
            this.ridingTrainScratch
          );
          this.playerPos.x = ewState.worldX + relAlong * handoff.dirSign;
          this.playerPos.z = ewState.worldZ + relLat * handoff.dirSign;
        } else {
          const ewPrev = this.subwayTrains.getLocalTrainStateById(
            'ew',
            this.ridingTrain.lineZ,
            this.ridingTrain.track,
            this.ridingTrain.trainId,
            elapsed,
            this.ridingTrainScratch
          );
          if (ewPrev.q !== undefined) {
            if (this.ridingTrain.ewLoopRelAlong === undefined) {
              const dx = this.playerPos.x - ewPrev.worldX;
              const dz = this.playerPos.z - ewPrev.worldZ;
              this.ridingTrain.ewLoopRelAlong = THREE.MathUtils.clamp(
                dx * ewPrev.fwdX + dz * ewPrev.fwdZ,
                -21.35,
                21.35
              );
              this.ridingTrain.ewLoopRelLat = THREE.MathUtils.clamp(
                dx * ewPrev.sideX + dz * ewPrev.sideZ,
                -0.84,
                0.84
              );
              this.ridingTrain.ewLoopLastYaw = ewPrev.yaw ?? (ewPrev.dirSign > 0 ? 0 : Math.PI);
            }
            if (
              this.subwayTrains.evalEwLoopRiderFrame(
                this.ridingTrain.lineZ,
                this.ridingTrain.track,
                this.ridingTrain.trainId,
                elapsed,
                this.ridingTrain.ewLoopRelAlong,
                this.ridingTrain.ewLoopRelLat ?? 0,
                this.yardRiderFrameScratch
              )
            ) {
              const prevYaw = this.ridingTrain.ewLoopLastYaw ?? this.yardRiderFrameScratch.yaw;
              const deltaYaw = Math.atan2(
                Math.sin(this.yardRiderFrameScratch.yaw - prevYaw),
                Math.cos(this.yardRiderFrameScratch.yaw - prevYaw)
              );
              this.ridingTrain.ewLoopLastYaw = this.yardRiderFrameScratch.yaw;
              this.yaw += deltaYaw;
              this.targetYaw += deltaYaw;
            }
          } else {
            this.subwayTrains.getLocalTrainDelta(
              this.ridingTrain.lineType,
              this.ridingTrain.lineZ,
              this.ridingTrain.track,
              this.ridingTrain.trainId,
              this.prevElapsed,
              elapsed,
              this.trainCarryScratch
            );
            this.playerPos.x += this.trainCarryScratch.x;
            this.playerPos.z += this.trainCarryScratch.y;
          }
        }
      }
    } else if (this.ridingTruck) {
      const st = this.drivingTrucks.getTruckRiderStateById(
        this.ridingTruck.truckId,
        this.ridingTruckScratch
      );
      if (!st) {
        this.ridingTruck = null;
      }
    } else if (this.ridingCar) {
      const st = this.drivingCars.getCarRiderStateById(
        this.ridingCar.carId,
        this.ridingCarScratch
      );
      if (!st) {
        this.ridingCar = null;
      }
    }

    const keyForward = Number(Boolean(this.keys['KeyW'] || this.keys['ArrowUp'])) -
      Number(Boolean(this.keys['KeyS'] || this.keys['ArrowDown']));
    const keyRight = Number(Boolean(this.keys['KeyD'] || this.keys['ArrowRight'])) -
      Number(Boolean(this.keys['KeyA'] || this.keys['ArrowLeft']));

    const moveForward = THREE.MathUtils.clamp(keyForward + this.touchMoveY, -1, 1);
    const moveRight = THREE.MathUtils.clamp(keyRight + this.touchMoveX, -1, 1);

    const stickMag = Math.hypot(this.touchMoveX, this.touchMoveY);
    const isBrisk =
      Boolean(this.keys['ShiftLeft'] || this.keys['ShiftRight']) || stickMag > 0.85;
    const maxSpeed = this.wireframeMode
      ? isBrisk
        ? 24.0
        : 11.0
      : isBrisk
        ? 9.2
        : 5.4;

    _forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).normalize();

    _moveDir.set(0, 0, 0);
    if (Math.abs(moveForward) > 0.01) _moveDir.addScaledVector(_forward, moveForward);
    if (Math.abs(moveRight) > 0.01) _moveDir.addScaledVector(_right, moveRight);

    const dirLen = _moveDir.length();
    if (dirLen > 1) _moveDir.divideScalar(dirLen);

    const targetVx = _moveDir.x * maxSpeed;
    const targetVz = _moveDir.z * maxSpeed;
    this.velocity.x = THREE.MathUtils.damp(this.velocity.x, targetVx, 10, delta);
    this.velocity.z = THREE.MathUtils.damp(this.velocity.z, targetVz, 10, delta);

    if (this.wireframeMode) {
      const keyVert =
        Number(Boolean(this.keys['Space'] || this.keys['PageUp'] || this.keys['KeyR'])) -
        Number(
          Boolean(
            this.keys['KeyC'] ||
              this.keys['KeyQ'] ||
              this.keys['PageDown'] ||
              this.keys['ControlLeft']
          )
        );
      const moveVert = THREE.MathUtils.clamp(keyVert + this.wireframeVerticalInput, -1, 1);
      const vertSpeed = isBrisk ? 18.0 : 8.5;
      this.velocity.y = THREE.MathUtils.damp(this.velocity.y, moveVert * vertSpeed, 10, delta);
      this.playerPos.x += this.velocity.x * delta;
      this.playerPos.y += this.velocity.y * delta;
      this.playerPos.z += this.velocity.z * delta;
      this.ridePrompt = null;
      this.nearbyLadder = null;
      this.ladderPrompt = null;
      return 0;
    }

    if (this.activeLadderClimb) {
      const c = this.activeLadderClimb;
      c.elapsed = Math.min(c.duration, c.elapsed + delta);
      const p = THREE.MathUtils.clamp(c.elapsed / c.duration, 0, 1);
      const { ladder, action } = c;
      const eyeH = 1.72;
      const mountEnd = Math.min(0.16, 0.65 / c.duration);
      const dismountStart = 1 - mountEnd;

      const topClimbX = ladder.climbTopX ?? ladder.climbX;
      const topClimbZ = ladder.climbTopZ ?? ladder.climbZ;
      const startClimbX = action === 'ascend' ? ladder.climbX : topClimbX;
      const startClimbZ = action === 'ascend' ? ladder.climbZ : topClimbZ;
      const endClimbX = action === 'ascend' ? topClimbX : ladder.climbX;
      const endClimbZ = action === 'ascend' ? topClimbZ : ladder.climbZ;

      const fromFootY = action === 'ascend' ? ladder.bottomY : ladder.topY;
      const toFootY = action === 'ascend' ? ladder.topY : ladder.bottomY;
      const endX = action === 'ascend' ? ladder.topX : ladder.bottomX;
      const endZ = action === 'ascend' ? ladder.topZ : ladder.bottomZ;
      const targetClimbPitch = action === 'ascend' ? 0.24 : -0.32;
      const smoothstep = (t: number) => t * t * (3 - 2 * t);
      const yawDiff = Math.atan2(
        Math.sin(ladder.faceYaw - c.startYaw),
        Math.cos(ladder.faceYaw - c.startYaw)
      );

      if (p < mountEnd) {
        // Phase 1: Glide smoothly onto the ladder climb line and turn to face the rungs
        const t = smoothstep(p / mountEnd);
        let px: number;
        let pz: number;
        if (action === 'descend') {
          // Route cleanly through the center of the open parapet ladder gate before backing onto rungs
          const u = 1 - t;
          px = u * u * c.startX + 2 * u * t * ladder.topX + t * t * startClimbX;
          pz = u * u * c.startZ + 2 * u * t * ladder.topZ + t * t * startClimbZ;
        } else {
          px = THREE.MathUtils.lerp(c.startX, startClimbX, t);
          pz = THREE.MathUtils.lerp(c.startZ, startClimbZ, t);
        }
        this.playerPos.set(px, THREE.MathUtils.lerp(c.startY, fromFootY + eyeH, t), pz);
        this.yaw = c.startYaw + yawDiff * t;
        this.targetYaw = this.yaw;
        this.pitch = THREE.MathUtils.lerp(c.startPitch, targetClimbPitch, t);
        this.targetPitch = this.pitch;
      } else if (p < dismountStart) {
        // Phase 2: Rhythmic vertical/tapered climb/descent synced to the steel rungs with subtle shoulder sway
        const tRaw = (p - mountEnd) / (dismountStart - mountEnd);
        const t = THREE.MathUtils.lerp(tRaw, smoothstep(tRaw), 0.3);
        const curFootY = THREE.MathUtils.lerp(fromFootY, toFootY, t);
        const curClimbX = THREE.MathUtils.lerp(startClimbX, endClimbX, t);
        const curClimbZ = THREE.MathUtils.lerp(startClimbZ, endClimbZ, t);
        const rungHeight = Math.abs(toFootY - fromFootY);
        const climbPhaseSec = c.duration * (dismountStart - mountEnd);
        const rungCycles = Math.min(rungHeight / 0.72, climbPhaseSec * 2.1) * tRaw;
        const rungBobY = Math.sin(rungCycles * Math.PI * 2) * 0.055;
        const swayLat = Math.sin(rungCycles * Math.PI) * 0.045;
        const rightX = Math.cos(ladder.faceYaw);
        const rightZ = -Math.sin(ladder.faceYaw);
        this.playerPos.set(
          curClimbX + rightX * swayLat,
          curFootY + eyeH + rungBobY,
          curClimbZ + rightZ * swayLat
        );
      } else {
        // Phase 3: Crest the top parapet (or step off the bottom) onto the landing cleanly
        const t = smoothstep((p - dismountStart) / (1 - dismountStart));
        const crestLift = action === 'ascend' ? Math.sin(t * Math.PI) * 0.14 : 0;
        this.playerPos.set(
          THREE.MathUtils.lerp(endClimbX, endX, t),
          toFootY + eyeH + crestLift,
          THREE.MathUtils.lerp(endClimbZ, endZ, t)
        );
        this.pitch = THREE.MathUtils.lerp(this.pitch, 0, Math.min(1, delta * 6.5));
        this.targetPitch = this.pitch;
      }

      this.velocity.set(0, 0, 0);
      this.ridePrompt = null;
      this.ladderPrompt = {
        ladderId: ladder.id,
        label: ladder.label,
        action,
        climbing: true,
        progress: p,
      };
      this.ladderTelemetryAccum += delta;
      if (this.ladderTelemetryAccum >= 0.06) {
        this.ladderTelemetryAccum = 0;
        this.emitTelemetryNow();
      }

      if (p >= 1) {
        this.playerPos.set(endX, toFootY + eyeH, endZ);
        this.activeLadderClimb = null;
        const nextAction = action === 'ascend' ? 'descend' : 'ascend';
        this.nearbyLadder = { ladder, action: nextAction };
        this.ladderPrompt = {
          ladderId: ladder.id,
          label: ladder.label,
          action: nextAction,
          climbing: false,
          progress: 0,
        };
        this.emitTelemetryNow();
        return 0;
      }
      return p >= mountEnd && p < dismountStart ? 2.6 : 0.8;
    }

    if (this.ridingAirship) {
      const rideState = this.zeppelins.resolveFlagshipMovement(
        this.airshipLocalPos,
        this.velocity.x,
        this.velocity.z,
        delta,
        this.ridingAirshipEyeScratch
      );
      this.airshipZoneLabel = rideState.zoneLabel;
      this.playerPos.copy(this.ridingAirshipEyeScratch);
      this.ridePrompt = null;
      return Math.hypot(this.velocity.x, this.velocity.z);
    }

    if (this.ridingSpruceGoose) {
      const rideRes = this.spruceGoose.resolveAboardMovement(
        this.spruceGooseLocalPos,
        this.velocity.x,
        this.velocity.z,
        delta,
        this.spruceGooseEyeScratch
      );
      this.spruceGooseZoneLabel = rideRes.zoneLabel;
      if (rideRes.exitedToPier) {
        this.ridingSpruceGoose = false;
        this.ridePrompt = null;
        this.playerPos.copy(rideRes.exitWorldPos);
        this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
        this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
        this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
        this.emitTelemetryNow();
        return Math.hypot(this.velocity.x, this.velocity.z);
      }
      this.playerPos.copy(this.spruceGooseEyeScratch);
      const sgSt = this.spruceGoose.getStatus();
      if (sgSt.isBoardable) {
        const rem = Math.max(0, Math.ceil(sgSt.secondsToDeparture));
        const mm = Math.floor(rem / 60);
        const ss = String(rem % 60).padStart(2, '0');
        this.ridePrompt = `Aboard Spruce Goose · Departs in ${mm}:${ss} · Walk Out or Press E`;
      } else {
        this.ridePrompt = sgSt.phaseLabel;
      }
      return Math.hypot(this.velocity.x, this.velocity.z);
    }

    if (this.industrialDumpDrop) {
      const indPier = this.city.getIndustrialPierSystem();
      const dd = this.industrialDumpDrop;
      dd.elapsed += delta;
      const t = Math.min(1, dd.elapsed / dd.duration);
      const landing = indPier.evalDumpChutePosition(dd.holdIdx, t, dd.startPos, this.playerPos);
      this.velocity.set(0, 0, 0);
      this.ridePrompt = `Dumping into SS Metropolis Titan · Hold ${dd.holdIdx + 1}!`;
      // Gently tilt camera slightly downward as you slide down the ore chute into the hold
      const targetLookPitch = t < 0.72 ? -0.36 : -0.18;
      this.pitch = THREE.MathUtils.lerp(this.pitch, targetLookPitch, Math.min(1, delta * 3.5));
      this.targetPitch = this.pitch;
      if (t >= 1) {
        this.playerPos.set(landing.landX, landing.landY, landing.landZ);
        this.industrialDumpDrop = null;
        this.ridePrompt = null;
        this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
        this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
        this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
        this.emitTelemetryNow();
      }
      return 3.5;
    }

    if (this.ridingIndustrialTrain) {
      const indPier = this.city.getIndustrialPierSystem();
      // Allow walking around inside the open coal hopper bed!
      this.ridingIndustrialTrain.relX = THREE.MathUtils.clamp(
        this.ridingIndustrialTrain.relX + this.velocity.x * delta * 0.65,
        -0.82,
        0.82
      );
      this.ridingIndustrialTrain.relZ = THREE.MathUtils.clamp(
        this.ridingIndustrialTrain.relZ + this.velocity.z * delta * 0.65,
        -4.1,
        4.1
      );
      const st = indPier.getHopperRiderState(
        this.ridingIndustrialTrain.hopperIdx,
        this.ridingIndustrialTrain.relX,
        this.ridingIndustrialTrain.relZ,
        this.industrialRideScratch
      );
      if (!st) {
        this.ridingIndustrialTrain = null;
        this.ridePrompt = null;
      } else {
        this.playerPos.copy(this.industrialRideScratch);
        this.ridePrompt = st.statusLabel;

        // Keep surrounding city blocks streamed as the coal train shunts from Coal Heap -> Pier 84!
        const curBx = Math.round(this.playerPos.x / GRID_STEP);
        const curBz = Math.round(this.playerPos.z / GRID_STEP);
        if (curBx !== this.lastStreamBx || curBz !== this.lastStreamBz) {
          this.lastStreamBx = curBx;
          this.lastStreamBz = curBz;
          this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z);
        }

        // Trigger the dump chute drop straight into SS Metropolis Titan's cargo hold!
        if (st.dumpHoldIdx !== null) {
          this.industrialDumpDrop = {
            holdIdx: st.dumpHoldIdx,
            elapsed: 0,
            duration: 2.65,
            startPos: this.playerPos.clone(),
          };
          this.ridingIndustrialTrain = null;
          this.velocity.set(0, 0, 0);
          this.ridePrompt = `Dumping into SS Metropolis Titan · Hold ${st.dumpHoldIdx + 1}!`;
          this.emitTelemetryNow();
          return 3.5;
        }
        return Math.hypot(this.velocity.x, this.velocity.z) * 0.4;
      }
    }

    if (this.ridingTelescope) {
      const scienceSys = this.city.getScienceInstallationSystem();
      const azInput = -moveRight; // A / Left rotates dome & telescope CCW (left across sky); D / Right rotates CW
      const altInput = moveForward; // W / Up raises altitude; S / Down lowers altitude
      const slew = scienceSys.slewTelescope(azInput, altInput, isBrisk, delta);
      if (!this.telescopeEyepiece) {
        this.yaw += slew.dAz;
        this.targetYaw += slew.dAz;
        if (Math.abs(slew.dAlt) > 1e-6) {
          this.pitch = THREE.MathUtils.clamp(this.pitch + slew.dAlt, -1.32, 1.38);
          this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + slew.dAlt, -1.32, 1.38);
        }
      }
      this.velocity.set(0, 0, 0);
      this.audio.updateTelescopeMotor(THREE.MathUtils.clamp(slew.slewSpeed / 0.24, 0, 1));

      const st = scienceSys.getTelescopeState(this.telescopeStateScratch);
      this.telescopeDirScratch.set(st.dirX, st.dirY, st.dirZ);
      const celTarget = this.moonSky.findCelestialTarget(this.telescopeDirScratch);
      this.telescopeTargetLabel = celTarget ? celTarget.name : null;

      const azStr = String(Math.round(st.compassDeg) % 360).padStart(3, '0');
      const altStr = String(Math.round(st.altDeg)).padStart(2, '0');
      const targetSuffix = celTarget ? ` · ${celTarget.name}` : '';
      if (this.telescopeEyepiece) {
        const mag = 64 / Math.max(4, this.telescopeEyepieceFov);
        scienceSys.computeTelescopeEyepieceWorld(this.playerPos);
        this.ridePrompt = `Eyepiece ${mag.toFixed(1)}× · Az ${azStr}° Alt ${altStr}°${targetSuffix} · WASD Slew · Scroll Zoom · Space Seat · E Exit`;
      } else {
        scienceSys.computeTelescopeSeatEyeWorld(this.playerPos);
        this.ridePrompt = `Telescope · Az ${azStr}° Alt ${altStr}°${targetSuffix} · WASD Slew · Space Eyepiece · E Exit`;
      }
      return 0;
    }

    if (this.ridingJeep) {
      const st = this.scienceJeep.getRiderState(this.ridingJeepScratch, this.ridingJeep.jeepId);
      const sideX = -st.fwdZ;
      const sideZ = st.fwdX;
      const velLat = this.velocity.x * sideX + this.velocity.z * sideZ;
      this.ridingJeep.relLat = THREE.MathUtils.clamp(
        this.ridingJeep.relLat + velLat * delta * 0.35,
        -JEEP_SEAT_MAX_LAT,
        JEEP_SEAT_MAX_LAT
      );
      this.ridingJeep.seatSide = this.ridingJeep.relLat >= 0 ? 1 : -1;
      this.scienceJeep.computeRiderEyeWorld(
        this.ridingJeep.relLat,
        this.playerPos,
        this.ridingJeep.jeepId
      );
      this.ridePrompt = `${st.statusLabel} · Press E to Exit`;
      return 0;
    }

    if (this.ridingCar) {
      const st = this.drivingCars.getCarRiderStateById(
        this.ridingCar.carId,
        this.ridingCarScratch
      );
      if (st) {
        const sideX = -st.fwdZ;
        const sideZ = st.fwdX;
        // Allow gentle side-to-side shifting across the plush rear passenger bench
        const velLat = this.velocity.x * sideX + this.velocity.z * sideZ;
        this.ridingCar.relLat = THREE.MathUtils.clamp(
          this.ridingCar.relLat + velLat * delta * 0.35,
          -CAR_REAR_SEAT_LAT,
          CAR_REAR_SEAT_LAT
        );
        this.ridingCar.seatSide = this.ridingCar.relLat >= 0 ? 1 : -1;
        this.drivingCars.computeCarSeatEyeWorld(
          this.ridingCar.carId,
          this.ridingCar.relLat,
          this.playerPos
        );
        this.ridePrompt = `Riding ${st.vehicleLabel} · Press E to Exit`;
        return 0;
      }
      this.ridingCar = null;
    }

    if (this.ridingTruck) {
      const st = this.drivingTrucks.getTruckRiderStateById(
        this.ridingTruck.truckId,
        this.ridingTruckScratch
      );
      if (st) {
        const sideX = -st.fwdZ;
        const sideZ = st.fwdX;
        const velAlong = this.velocity.x * st.fwdX + this.velocity.z * st.fwdZ;
        const velLat = this.velocity.x * sideX + this.velocity.z * sideZ;
        const canStepOffTailgate = Math.abs(st.signedSpeed) < 2.2;
        const rawAlong = this.ridingTruck.relAlong + velAlong * delta;
        const nextLat = THREE.MathUtils.clamp(
          this.ridingTruck.relLat + velLat * delta,
          -TRUCK_BED_HALF_LAT,
          TRUCK_BED_HALF_LAT
        );
        if (canStepOffTailgate && rawAlong < TRUCK_BED_MIN_ALONG - 0.22) {
          this.drivingTrucks.triggerRearDoorOpen(this.ridingTruck.truckId, 1.45);
          const exitX = st.x - st.fwdX * (TRUCK_HALF_LEN + 0.78) + sideX * nextLat;
          const exitZ = st.z - st.fwdZ * (TRUCK_HALF_LEN + 0.78) + sideZ * nextLat;
          const gy = this.city.getGroundHeightAt(exitX, exitZ, 0);
          this.ridingTruck = null;
          this.playerPos.set(exitX, gy + 1.72, exitZ);
          this.ridePrompt = null;
          return Math.hypot(this.velocity.x, this.velocity.z);
        }
        const nextAlong = THREE.MathUtils.clamp(
          rawAlong,
          TRUCK_BED_MIN_ALONG,
          TRUCK_BED_MAX_ALONG
        );
        this.ridingTruck.relAlong = nextAlong;
        this.ridingTruck.relLat = nextLat;
        this.drivingTrucks.computeTruckBedEyeWorld(
          this.ridingTruck.truckId,
          nextAlong,
          nextLat,
          this.playerPos
        );
        this.ridePrompt = st.isVan
          ? 'Riding in Cargo Van · Press E to Step Off'
          : 'Riding in Truck Bed · Press E to Step Off';
        return Math.hypot(velAlong, velLat) * 0.5;
      }
      this.ridingTruck = null;
    }

    const colliders = this.city.getCollidersNear(this.playerPos.x, this.playerPos.z);
    const radius = 0.55;
    const footY = this.playerPos.y - 1.72;
    const headY = this.playerPos.y + 0.12;

    if (this.ridingCableCar) {
      const skiChaletSys = this.city.getSkiChaletSystem();
      if (!skiChaletSys.getCarRiderState(this.ridingCableCar.carIdx, this.ridingCableCarScratch)) {
        this.ridingCableCar = null;
        this.ridePrompt = null;
      } else {
        const cc = this.ridingCableCarScratch;
        const velAlong = this.velocity.x * cc.fwdX + this.velocity.z * cc.fwdZ;
        const velLat = this.velocity.x * cc.sideX + this.velocity.z * cc.sideZ;
        const nextAlong = THREE.MathUtils.clamp(
          this.ridingCableCar.relAlong + velAlong * delta,
          -0.84,
          0.84
        );
        const doorReady = cc.inStation !== null && cc.doorOpen > 0.45;
        const inDoorOpening = doorReady && Math.abs(nextAlong) <= 0.62;
        const nextLat = THREE.MathUtils.clamp(
          this.ridingCableCar.relLat + velLat * delta,
          -0.58,
          inDoorOpening ? 1.55 : 0.58
        );

        if (inDoorOpening && nextLat > 1.02) {
          const exitOut = new THREE.Vector3();
          const ex = skiChaletSys.getCarExitPosition(this.ridingCableCar.carIdx, exitOut);
          this.ridingCableCar = null;
          this.ridePrompt = null;
          this.velocity.set(0, 0, 0);
          if (ex.ok) {
            this.playerPos.copy(exitOut);
          }
          this.emitTelemetryNow();
          return 0;
        }

        this.ridingCableCar.relAlong = nextAlong;
        this.ridingCableCar.relLat = nextLat;
        this.ridePrompt = doorReady
          ? 'Alpine Cable Car at Station · Walk Out or Press E to Exit'
          : null;
        skiChaletSys.computeRiderEyeWorld(
          this.ridingCableCar.carIdx,
          nextAlong,
          nextLat,
          this.playerPos
        );
        return Math.hypot(this.velocity.x, this.velocity.z);
      }
    }

    if (this.ridingWestRail) {
      const wr = this.westRail.getCarPoseById(
        this.ridingWestRail.trainId,
        this.ridingWestRail.carIdx,
        elapsed,
        this.ridingWestRailScratch
      );
      const uX = wr.fwdX;
      const uZ = wr.fwdZ;
      const vX = wr.sideX;
      const vZ = wr.sideZ;
      const velAlong = this.velocity.x * uX + this.velocity.z * uZ;
      const velLat = this.velocity.x * vX + this.velocity.z * vZ;
      let nextAlong = this.ridingWestRail.relAlong + velAlong * delta;
      let nextLat = this.ridingWestRail.relLat + velLat * delta;
      const openDoor = this.westRail.isOpenDoorAt(wr.carIdx, this.ridingWestRail.relAlong, wr.doorOpen);

      const curAlong = this.ridingWestRail.relAlong;
      const alreadyInGangway =
        (wr.carIdx === 0 && curAlong < -18.25) ||
        ((wr.carIdx === 1 || wr.carIdx === 2) && Math.abs(curAlong) > 17.65) ||
        (wr.carIdx === 3 && curAlong > 17.65);

      // Lateral corridor bounds: engine-room hallway, panoramic front cab, coach aisles & vestibules, rounded observation stern, open doors
      let maxLat = 0.74;
      if (alreadyInGangway) {
        maxLat = 0.68;
      } else if (wr.carIdx === 0) {
        maxLat = nextAlong > 10.90 ? 1.32 : 0.68;
      } else if (openDoor !== null) {
        maxLat = 3.25;
      } else if (wr.carIdx === 3) {
        if (nextAlong > 14.9) {
          maxLat = 1.66;
        } else if (nextAlong < -11.8) {
          const uTail = Math.max(0, Math.min(0.95, (-11.8 - nextAlong) / 6.0));
          const tailHalf = 1.15 * Math.pow(Math.max(0.01, 1 - Math.pow(uTail, 2.45)), 1 / 2.45);
          maxLat = Math.max(0.40, tailHalf);
        }
      } else if (Math.abs(nextAlong) > 14.9) {
        maxLat = 1.66;
      }
      nextLat = THREE.MathUtils.clamp(nextLat, -maxLat, maxLat);

      // Seamless inter-car gangway transitions across all 4 double-length cars (Loco <-> Diner <-> Lounge <-> Observation Car)
      const halfGap = WEST_RAIL_INTER_CAR_GAP * 0.5;
      const locoRearMid = -18.4 - halfGap;
      const coachEndMid = 17.8 + halfGap;
      const inGangway = Math.abs(nextLat) <= 0.68;
      if (wr.carIdx === 0) {
        if (inGangway && nextAlong < locoRearMid) {
          this.ridingWestRail.carIdx = 1;
          nextAlong = coachEndMid + (nextAlong - locoRearMid);
        } else {
          nextAlong = THREE.MathUtils.clamp(nextAlong, inGangway ? locoRearMid : -18.25, 12.95);
        }
      } else if (wr.carIdx === 1) {
        if (inGangway && nextAlong > coachEndMid) {
          this.ridingWestRail.carIdx = 0;
          nextAlong = locoRearMid + (nextAlong - coachEndMid);
        } else if (inGangway && nextAlong < -coachEndMid) {
          this.ridingWestRail.carIdx = 2;
          nextAlong = coachEndMid + (nextAlong + coachEndMid);
        } else {
          const lim = inGangway ? coachEndMid : 17.65;
          nextAlong = THREE.MathUtils.clamp(nextAlong, -lim, lim);
        }
      } else if (wr.carIdx === 2) {
        if (inGangway && nextAlong > coachEndMid) {
          this.ridingWestRail.carIdx = 1;
          nextAlong = -coachEndMid + (nextAlong - coachEndMid);
        } else if (inGangway && nextAlong < -coachEndMid) {
          this.ridingWestRail.carIdx = 3;
          nextAlong = coachEndMid + (nextAlong + coachEndMid);
        } else {
          const lim = inGangway ? coachEndMid : 17.65;
          nextAlong = THREE.MathUtils.clamp(nextAlong, -lim, lim);
        }
      } else {
        if (inGangway && nextAlong > coachEndMid) {
          this.ridingWestRail.carIdx = 2;
          nextAlong = -coachEndMid + (nextAlong - coachEndMid);
        } else {
          nextAlong = THREE.MathUtils.clamp(nextAlong, -16.55, inGangway ? coachEndMid : 17.65);
        }
      }

      const wrCur = this.westRail.getCarPoseById(
        this.ridingWestRail.trainId,
        this.ridingWestRail.carIdx,
        elapsed,
        this.ridingWestRailScratch
      );
      this.playerPos.x = wrCur.centerX + nextAlong * wrCur.fwdX + nextLat * wrCur.sideX;
      this.playerPos.z = wrCur.centerZ + nextAlong * wrCur.fwdZ + nextLat * wrCur.sideZ;
      if (this.playerPos.z <= WEST_RAIL_TUNNEL_PORTAL_Z + 2.5) {
        this.ejectFromWestRailAtMountainTunnel();
        return 0;
      }
      this.ridingWestRail.relAlong = nextAlong;
      this.ridingWestRail.relLat = nextLat;
      this.ridingWestRail.lastYaw = wrCur.yaw;

      if ((wrCur.carIdx === 1 || wrCur.carIdx === 2 || wrCur.carIdx === 3) && Math.abs(nextLat) > 2.68) {
        this.ridingWestRail = null;
      } else {
        const cabAlong = wrCur.carIdx === 0 ? nextAlong : -10;
        const cabStep =
          cabAlong > 10.60
            ? WEST_RAIL_CAB_FLOOR_STEP * THREE.MathUtils.smoothstep(cabAlong, 10.60, 11.20)
            : 0;
        this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, WEST_RAIL_FLOOR_Y + cabStep + 1.72, 18, delta);
        return Math.hypot(this.velocity.x, this.velocity.z);
      }
    }

    if (this.ridingStreetcar) {
      const st = this.streetcars.getStreetcarStateById(
        this.ridingStreetcar.routeIdx,
        this.ridingStreetcar.trackDir,
        this.ridingStreetcar.carId,
        elapsed,
        this.ridingStreetcarScratch,
        Boolean(this.ridingStreetcar.isTrailer)
      );
      if (!st) {
        this.ridingStreetcar = null;
      } else {
        const curRelAlong = this.ridingStreetcar.relAlong;
        let curRelLat = this.ridingStreetcar.relLat;
        const openDoor = this.streetcars.isOpenDoorAt(curRelAlong, st.doorOpen);
        if (curRelLat > 0.84 && openDoor === null) {
          if (curRelLat > 1.28) {
            curRelLat = 1.92;
            this.playerPos.x = st.centerX + curRelAlong * st.fwdX + curRelLat * st.sideX;
            this.playerPos.z = st.centerZ + curRelAlong * st.fwdZ + curRelLat * st.sideZ;
            this.ridingStreetcar = null;
          } else {
            curRelLat = 0.78;
            this.ridingStreetcar.relLat = curRelLat;
          }
        }
        if (this.ridingStreetcar) {
          const uX = st.fwdX;
          const uZ = st.fwdZ;
          const vX = st.sideX;
          const vZ = st.sideZ;
          let velAlong = this.velocity.x * uX + this.velocity.z * uZ;
          let velLat = this.velocity.x * vX + this.velocity.z * vZ;

          const nextRelAlong = THREE.MathUtils.clamp(
            curRelAlong + velAlong * delta,
            -6.20,
            6.15
          );
          let finalRelAlong = nextRelAlong;
          if (curRelLat > 0.82 && openDoor !== null) {
            finalRelAlong = THREE.MathUtils.clamp(
              nextRelAlong,
              openDoor - 0.44,
              openDoor + 0.44
            );
            if (finalRelAlong !== nextRelAlong) {
              velAlong = 0;
            }
          }

          const alignedOpenDoor = this.streetcars.isOpenDoorAt(finalRelAlong, st.doorOpen);
          const maxRelLat =
            alignedOpenDoor !== null && Math.abs(finalRelAlong - alignedOpenDoor) <= 0.54
              ? 2.35
              : 0.78;
          const nextRelLat = curRelLat + velLat * delta;
          const clampedRelLat = THREE.MathUtils.clamp(nextRelLat, -0.78, maxRelLat);
          if (clampedRelLat !== nextRelLat) {
            velLat = 0;
          }

          this.playerPos.x = st.centerX + finalRelAlong * uX + clampedRelLat * vX;
          this.playerPos.z = st.centerZ + finalRelAlong * uZ + clampedRelLat * vZ;
          this.velocity.x = velAlong * uX + velLat * vX;
          this.velocity.z = velAlong * uZ + velLat * vZ;
          this.ridingStreetcar.relAlong = finalRelAlong;
          this.ridingStreetcar.relLat = clampedRelLat;
          this.ridingStreetcar.lastYaw = st.yaw;

          if (clampedRelLat > 1.85) {
            this.ridingStreetcar = null;
          }
          if (this.ridingStreetcar) {
            const floorY =
              (st.centerY - st.shudderY) +
              (clampedRelLat > 0.86
                ? THREE.MathUtils.lerp(
                    STREETCAR_FLOOR_OFFSET_Y,
                    0.38,
                    THREE.MathUtils.clamp((clampedRelLat - 0.86) / 0.65, 0, 1)
                  )
                : STREETCAR_FLOOR_OFFSET_Y);
            const targetEyeY = floorY + 1.72;
            this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);
            return Math.hypot(this.velocity.x, this.velocity.z);
          }
        }
      }
    }

    if (this.ridingTrain) {
      const state = this.subwayTrains.getLocalTrainStateById(
        this.ridingTrain.lineType,
        this.ridingTrain.lineZ,
        this.ridingTrain.track,
        this.ridingTrain.trainId,
        elapsed,
        this.ridingTrainScratch
      );

      if (state.lineType === 'mono') {
        const qEff = state.q ?? 0;
        const absQ = Math.abs(qEff);
        const { stationIdx: stIdx, stationQ } = findNearestMonoStationByQ(absQ, this.seed);
        const nearestStQ = (qEff >= 0 ? 1 : -1) * stationQ;
        const atPlatform = Math.abs(qEff - nearestStQ) < 0.8;
        const curRelAlong = this.ridingTrain.monoRelAlong ?? 0;
        let curRelLat = this.ridingTrain.monoRelLat ?? 0;
        const openDoor = atPlatform
          ? this.subwayTrains.isTrainOpenDoorAt(curRelAlong, state.doorOpen, 'mono')
          : null;

        // Platform door side is always local -Z on both Track 0 and Track 1
        if (openDoor === null && -curRelLat > 0.84) {
          if (-curRelLat <= 1.45) {
            curRelLat = -0.84;
            this.ridingTrain.monoRelLat = curRelLat;
          } else {
            const stU = stIdx * MONO_STATION_SPACING;
            const localAlong = state.track === 0 ? curRelAlong : -curRelAlong;
            const absU = THREE.MathUtils.clamp(stU + localAlong, stU - 16.8, stU + 16.8);
            const targetV = state.track === 0 ? -4.45 : 4.45;
            this.playerPos.x = (absU + targetV) * Math.SQRT1_2;
            this.playerPos.z = (-absU + targetV) * Math.SQRT1_2;
            this.ridingTrain = null;
          }
        }

        if (this.ridingTrain) {
          const frameBefore = this.evalMonoRiderFrame(
            qEff,
            curRelAlong,
            curRelLat,
            state.speedNorm
          );
          let velAlong = this.velocity.x * frameBefore.fwdX + this.velocity.z * frameBefore.fwdZ;
          let velLat = this.velocity.x * frameBefore.rightX + this.velocity.z * frameBefore.rightZ;
          const maxHalfCarAlong = 15.80;
          const nextRelAlong = THREE.MathUtils.clamp(
            curRelAlong + velAlong * delta,
            -maxHalfCarAlong,
            maxHalfCarAlong
          );
          const halfLatNext = this.getTrainCorridorHalfWidth(nextRelAlong, true);

          let allowAlong = Math.abs(curRelLat) <= halfLatNext;
          if (-curRelLat > 0.84 && openDoor !== null) {
            allowAlong = Math.abs(nextRelAlong - openDoor) <= 0.36;
          }
          let finalRelAlong = curRelAlong;
          if (allowAlong) {
            finalRelAlong = nextRelAlong;
          } else {
            velAlong = 0;
          }

          const halfLatCur = this.getTrainCorridorHalfWidth(finalRelAlong, true);
          const nextRelLat = curRelLat + velLat * delta;
          const minRelLat = openDoor !== null ? -2.35 : -halfLatCur;
          const maxRelLat = halfLatCur;
          const clampedRelLat = THREE.MathUtils.clamp(nextRelLat, minRelLat, maxRelLat);

          if (nextRelLat > maxRelLat || (nextRelLat < minRelLat && openDoor === null)) {
            velLat = 0;
          }

          const frameAfter = this.evalMonoRiderFrame(
            qEff,
            finalRelAlong,
            clampedRelLat,
            state.speedNorm
          );
          this.playerPos.x = frameAfter.x;
          this.playerPos.z = frameAfter.z;
          this.ridingTrain.monoRelAlong = finalRelAlong;
          this.ridingTrain.monoRelLat = clampedRelLat;
          this.ridingTrain.monoLastYaw = frameAfter.yaw;
          this.velocity.x = velAlong * frameAfter.fwdX + velLat * frameAfter.rightX;
          this.velocity.z = velAlong * frameAfter.fwdZ + velLat * frameAfter.rightZ;

          if (-clampedRelLat > 1.75) {
            this.ridingTrain = null;
          }
        }

        if (this.ridingTrain) {
          const targetEyeY = state.floorY + 1.72;
          this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);
          return Math.hypot(this.velocity.x, this.velocity.z);
        }
      } else if (state.lineType === 'diag') {
        const qEff = state.q ?? 0;
        const absQ = Math.abs(qEff);
        const stIdx = THREE.MathUtils.clamp(
          Math.round((absQ - RED_UNION_Q) / DIAG_STATION_SPACING),
          0,
          RED_LINE_MAX_STATION_IDX
        );
        const nearestStQ = (qEff >= 0 ? 1 : -1) * (RED_UNION_Q + stIdx * DIAG_STATION_SPACING);
        const atPlatform = Math.abs(qEff - nearestStQ) < 0.8;
        const curRelAlong = this.ridingTrain.redRelAlong ?? 0;
        let curRelLat = this.ridingTrain.redRelLat ?? 0;
        const openDoor = atPlatform
          ? this.subwayTrains.isTrainOpenDoorAt(curRelAlong, state.doorOpen, 'diag')
          : null;

        // Platform door side is always local -Z on both Track 0 and Track 1
        if (openDoor === null && -curRelLat > 0.84) {
          if (-curRelLat <= 1.45) {
            curRelLat = -0.84;
            this.ridingTrain.redRelLat = curRelLat;
          } else {
            const stU = -stIdx * DIAG_STATION_SPACING;
            const localAlong = state.track === 1 ? curRelAlong : -curRelAlong;
            const absU = THREE.MathUtils.clamp(stU + localAlong, stU - 23.5, stU + 23.5);
            const targetV = state.track === 0 ? -3.78 : 3.78;
            const diagS = Math.SQRT1_2;
            this.playerPos.x = (absU - targetV) * diagS;
            this.playerPos.z = (absU + targetV) * diagS;
            this.ridingTrain = null;
          }
        }

        if (this.ridingTrain) {
          const frameBefore = this.evalRedRiderFrame(qEff, curRelAlong, curRelLat);
          let velAlong = this.velocity.x * frameBefore.fwdX + this.velocity.z * frameBefore.fwdZ;
          let velLat = this.velocity.x * frameBefore.rightX + this.velocity.z * frameBefore.rightZ;
          const maxHalfCarAlong = 21.35;
          const nextRelAlong = THREE.MathUtils.clamp(
            curRelAlong + velAlong * delta,
            -maxHalfCarAlong,
            maxHalfCarAlong
          );
          const halfLatNext = this.getTrainCorridorHalfWidth(nextRelAlong, false);

          let allowAlong = Math.abs(curRelLat) <= halfLatNext;
          if (-curRelLat > 0.84 && openDoor !== null) {
            allowAlong = Math.abs(nextRelAlong - openDoor) <= 0.36;
          }
          let finalRelAlong = curRelAlong;
          if (allowAlong) {
            finalRelAlong = nextRelAlong;
          } else {
            velAlong = 0;
          }

          const halfLatCur = this.getTrainCorridorHalfWidth(finalRelAlong, false);
          const nextRelLat = curRelLat + velLat * delta;
          const minRelLat = openDoor !== null ? -2.35 : -halfLatCur;
          const maxRelLat = halfLatCur;
          const clampedRelLat = THREE.MathUtils.clamp(nextRelLat, minRelLat, maxRelLat);

          if (nextRelLat > maxRelLat || (nextRelLat < minRelLat && openDoor === null)) {
            velLat = 0;
          }

          const frameAfter = this.evalRedRiderFrame(qEff, finalRelAlong, clampedRelLat);
          this.playerPos.x = frameAfter.x;
          this.playerPos.z = frameAfter.z;
          this.ridingTrain.redRelAlong = finalRelAlong;
          this.ridingTrain.redRelLat = clampedRelLat;
          this.ridingTrain.redLastYaw = frameAfter.yaw;
          this.velocity.x = velAlong * frameAfter.fwdX + velLat * frameAfter.rightX;
          this.velocity.z = velAlong * frameAfter.fwdZ + velLat * frameAfter.rightZ;

          if (-clampedRelLat > 1.75) {
            this.ridingTrain = null;
          }
        }

        if (this.ridingTrain) {
          const riderFloorY = evalRedTrackFloorY(qEff + (this.ridingTrain.redRelAlong ?? 0));
          const targetEyeY = riderFloorY + 1.72;
          this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);
          return Math.hypot(this.velocity.x, this.velocity.z);
        }
      } else if (state.lineType === 'blue') {
        const qEff = state.q ?? 0;
        const curRelAlong = this.ridingTrain.blueRelAlong ?? 0;
        let curRelLat = this.ridingTrain.blueRelLat ?? 0;
        const atPlatform = (state.atStationIdx ?? -1) >= 0 && state.doorOpen > 0.58;
        const openDoor = atPlatform
          ? this.subwayTrains.isTrainOpenDoorAt(curRelAlong, state.doorOpen, 'blue')
          : null;
        const canExitMinus =
          openDoor !== null && (state.openDoorSide === 'minus' || state.openDoorSide === 'both');
        const canExitPlus =
          openDoor !== null && (state.openDoorSide === 'plus' || state.openDoorSide === 'both');

        // If doors close while stepping across a threshold, pull back inside or finish stepping onto solid platform
        if (!canExitMinus && -curRelLat > 0.84) {
          if (-curRelLat <= 1.45) {
            curRelLat = -0.84;
            this.ridingTrain.blueRelLat = curRelLat;
          } else {
            const exitFrame = this.evalBlueRiderFrame(state.track, qEff, curRelAlong, -2.32);
            this.playerPos.x = exitFrame.x;
            this.playerPos.z = exitFrame.z;
            this.ridingTrain = null;
          }
        } else if (!canExitPlus && curRelLat > 0.84) {
          if (curRelLat <= 1.45) {
            curRelLat = 0.84;
            this.ridingTrain.blueRelLat = curRelLat;
          } else {
            const exitFrame = this.evalBlueRiderFrame(state.track, qEff, curRelAlong, 2.32);
            this.playerPos.x = exitFrame.x;
            this.playerPos.z = exitFrame.z;
            this.ridingTrain = null;
          }
        }

        if (this.ridingTrain) {
          const frameBefore = this.evalBlueRiderFrame(state.track, qEff, curRelAlong, curRelLat);
          let velAlong = this.velocity.x * frameBefore.fwdX + this.velocity.z * frameBefore.fwdZ;
          let velLat = this.velocity.x * frameBefore.rightX + this.velocity.z * frameBefore.rightZ;
          const maxHalfCarAlong = 21.35;
          const nextRelAlong = THREE.MathUtils.clamp(
            curRelAlong + velAlong * delta,
            -maxHalfCarAlong,
            maxHalfCarAlong
          );
          const halfLatNext = this.getTrainCorridorHalfWidth(nextRelAlong, false);

          let allowAlong = Math.abs(curRelLat) <= halfLatNext;
          if (Math.abs(curRelLat) > 0.84 && openDoor !== null) {
            allowAlong = Math.abs(nextRelAlong - openDoor) <= 0.36;
          }
          let finalRelAlong = curRelAlong;
          if (allowAlong) {
            finalRelAlong = nextRelAlong;
          } else {
            velAlong = 0;
          }

          const halfLatCur = this.getTrainCorridorHalfWidth(finalRelAlong, false);
          const nextRelLat = curRelLat + velLat * delta;
          const minRelLat = canExitMinus ? -2.65 : -halfLatCur;
          const maxRelLat = canExitPlus ? 2.65 : halfLatCur;
          const clampedRelLat = THREE.MathUtils.clamp(nextRelLat, minRelLat, maxRelLat);

          if ((nextRelLat > maxRelLat && !canExitPlus) || (nextRelLat < minRelLat && !canExitMinus)) {
            velLat = 0;
          }

          const frameAfter = this.evalBlueRiderFrame(state.track, qEff, finalRelAlong, clampedRelLat);
          this.playerPos.x = frameAfter.x;
          this.playerPos.z = frameAfter.z;
          this.ridingTrain.blueRelAlong = finalRelAlong;
          this.ridingTrain.blueRelLat = clampedRelLat;
          this.ridingTrain.blueLastYaw = frameAfter.yaw;
          this.velocity.x = velAlong * frameAfter.fwdX + velLat * frameAfter.rightX;
          this.velocity.z = velAlong * frameAfter.fwdZ + velLat * frameAfter.rightZ;

          if ((canExitMinus && -clampedRelLat > 1.75) || (canExitPlus && clampedRelLat > 1.75)) {
            // Keep player supported across Union's wider curved platform gap until feet are on solid platform floor
            const exitGroundY = this.city.getGroundHeightAt(frameAfter.x, frameAfter.z, BLUE_FLOOR_Y);
            if (exitGroundY >= BLUE_FLOOR_Y - 0.35 || Math.abs(clampedRelLat) >= 2.52) {
              this.ridingTrain = null;
            }
          }
        }

        if (this.ridingTrain) {
          const targetEyeY = BLUE_FLOOR_Y + 1.72;
          this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);
          return Math.hypot(this.velocity.x, this.velocity.z);
        }
      } else if (state.lineType === 'yard') {
        const yt = this.subwayTrains.getGreenYardSimulation().getTrainByUid(this.ridingTrain.trainId);
        if (!yt) {
          this.tryHandoffYardRiderToMainline(elapsed);
        } else {
          yt.hasRider = true;
          const curRelAlong = this.ridingTrain.yardRelAlong ?? 0;
          let curRelLat = this.ridingTrain.yardRelLat ?? 0;
          const twoSided = !state.platformOnlyDoors;
          const openDoor =
            state.speedNorm < 0.04
              ? this.subwayTrains.isTrainOpenDoorAt(curRelAlong, state.doorOpen, 'yard')
              : null;

          // Safety resolve if doors close while player lingers on doorway sill
          const outsideBody = state.platformOnlyDoors
            ? -curRelLat > 0.84
            : Math.abs(curRelLat) > 0.84;
          if (openDoor === null && outsideBody) {
            if (Math.abs(curRelLat) <= 1.45) {
              curRelLat = (curRelLat >= 0 ? 1 : -1) * 0.84;
              this.ridingTrain.yardRelLat = curRelLat;
            } else {
              const exitSideLat = state.platformOnlyDoors ? -2.25 : (curRelLat >= 0 ? 1 : -1) * 1.95;
              if (
                this.subwayTrains.evalYardRiderFrame(
                  yt.uid,
                  curRelAlong,
                  exitSideLat,
                  this.yardRiderFrameScratch
                )
              ) {
                this.playerPos.x = this.yardRiderFrameScratch.x;
                this.playerPos.z = this.yardRiderFrameScratch.z;
              }
              yt.hasRider = false;
              this.ridingTrain = null;
            }
          }

          if (
            this.ridingTrain &&
            this.subwayTrains.evalYardRiderFrame(
              yt.uid,
              curRelAlong,
              curRelLat,
              this.yardRiderFrameScratch
            )
          ) {
            const frameBefore = this.yardRiderFrameScratch;
            let velAlong = this.velocity.x * frameBefore.fwdX + this.velocity.z * frameBefore.fwdZ;
            let velLat = this.velocity.x * frameBefore.rightX + this.velocity.z * frameBefore.rightZ;
            const maxHalfCarAlong = 21.35;
            const nextRelAlong = THREE.MathUtils.clamp(
              curRelAlong + velAlong * delta,
              -maxHalfCarAlong,
              maxHalfCarAlong
            );
            const halfLatNext = this.getTrainCorridorHalfWidth(nextRelAlong, false);

            let allowAlong = Math.abs(curRelLat) <= halfLatNext;
            if (Math.abs(curRelLat) > 0.84 && openDoor !== null) {
              allowAlong = Math.abs(nextRelAlong - openDoor) <= 0.36;
            }
            let finalRelAlong = curRelAlong;
            if (allowAlong) {
              finalRelAlong = nextRelAlong;
            } else {
              velAlong = 0;
            }

            const halfLatCur = this.getTrainCorridorHalfWidth(finalRelAlong, false);
            const nextRelLat = curRelLat + velLat * delta;
            const allowNegExit = openDoor !== null;
            const allowPosExit = openDoor !== null && twoSided;
            const minRelLat = allowNegExit ? -2.35 : -halfLatCur;
            const maxRelLat = allowPosExit ? 2.35 : halfLatCur;
            const clampedRelLat = THREE.MathUtils.clamp(nextRelLat, minRelLat, maxRelLat);

            if (
              (nextRelLat > maxRelLat && !allowPosExit) ||
              (nextRelLat < minRelLat && !allowNegExit)
            ) {
              velLat = 0;
            }

            this.subwayTrains.evalYardRiderFrame(
              yt.uid,
              finalRelAlong,
              clampedRelLat,
              this.yardRiderFrameScratch
            );
            const frameAfter = this.yardRiderFrameScratch;
            this.playerPos.x = frameAfter.x;
            this.playerPos.z = frameAfter.z;
            this.ridingTrain.yardRelAlong = finalRelAlong;
            this.ridingTrain.yardRelLat = clampedRelLat;
            this.ridingTrain.yardLastYaw = frameAfter.yaw;
            this.velocity.x = velAlong * frameAfter.fwdX + velLat * frameAfter.rightX;
            this.velocity.z = velAlong * frameAfter.fwdZ + velLat * frameAfter.rightZ;

            if (Math.abs(clampedRelLat) > 1.72) {
              yt.hasRider = false;
              this.ridingTrain = null;
            } else {
              const targetEyeY = frameAfter.y + 1.72;
              this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);
              return Math.hypot(this.velocity.x, this.velocity.z);
            }
          }
        }
      } else if (state.q !== undefined) {
        const curRelAlong = this.ridingTrain.ewLoopRelAlong ?? 0;
        const curRelLat = this.ridingTrain.ewLoopRelLat ?? 0;
        if (
          this.subwayTrains.evalEwLoopRiderFrame(
            this.ridingTrain.lineZ,
            this.ridingTrain.track,
            this.ridingTrain.trainId,
            elapsed,
            curRelAlong,
            curRelLat,
            this.yardRiderFrameScratch
          )
        ) {
          const frameBefore = this.yardRiderFrameScratch;
          let velAlong = this.velocity.x * frameBefore.fwdX + this.velocity.z * frameBefore.fwdZ;
          let velLat = this.velocity.x * frameBefore.rightX + this.velocity.z * frameBefore.rightZ;
          const maxHalfCarAlong = 21.35;
          const nextRelAlong = THREE.MathUtils.clamp(
            curRelAlong + velAlong * delta,
            -maxHalfCarAlong,
            maxHalfCarAlong
          );
          const halfLatNext = this.getTrainCorridorHalfWidth(nextRelAlong, false);
          let finalRelAlong = curRelAlong;
          if (Math.abs(curRelLat) <= halfLatNext) {
            finalRelAlong = nextRelAlong;
          } else {
            velAlong = 0;
          }
          const halfLatCur = this.getTrainCorridorHalfWidth(finalRelAlong, false);
          const nextRelLat = curRelLat + velLat * delta;
          const clampedRelLat = THREE.MathUtils.clamp(nextRelLat, -halfLatCur, halfLatCur);
          if (nextRelLat > halfLatCur || nextRelLat < -halfLatCur) {
            velLat = 0;
          }
          this.subwayTrains.evalEwLoopRiderFrame(
            this.ridingTrain.lineZ,
            this.ridingTrain.track,
            this.ridingTrain.trainId,
            elapsed,
            finalRelAlong,
            clampedRelLat,
            this.yardRiderFrameScratch
          );
          const frameAfter = this.yardRiderFrameScratch;
          this.playerPos.x = frameAfter.x;
          this.playerPos.z = frameAfter.z;
          this.ridingTrain.ewLoopRelAlong = finalRelAlong;
          this.ridingTrain.ewLoopRelLat = clampedRelLat;
          this.ridingTrain.ewLoopLastYaw = frameAfter.yaw;
          this.velocity.x = velAlong * frameAfter.fwdX + velLat * frameAfter.rightX;
          this.velocity.z = velAlong * frameAfter.fwdZ + velLat * frameAfter.rightZ;
          const targetEyeY = frameAfter.y + 1.72;
          this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);
          return Math.hypot(this.velocity.x, this.velocity.z);
        }
      } else {
        const uX = 1;
        const uZ = 0;
        const vX = 0;
        const vZ = 1;
        const exitSign = this.ridingTrain.track === 0 ? -1 : 1;
        const trainAlong = state.worldX * uX + state.worldZ * uZ;
        const nearestStAlong =
          Math.round(trainAlong / state.stationSpacing) * state.stationSpacing;
        const atPlatform = Math.abs(trainAlong - nearestStAlong) < 0.8;
        const relDx = this.playerPos.x - state.worldX;
        const relDz = this.playerPos.z - state.worldZ;
        const curRelAlong = relDx * uX + relDz * uZ;
        let curRelLat = relDx * vX + relDz * vZ;
        const openDoor = atPlatform
          ? this.subwayTrains.isTrainOpenDoorAt(curRelAlong, state.doorOpen, state.lineType)
          : null;

        // Safety resolve if doors close while player lingers on doorway sill
        if (openDoor === null && exitSign * curRelLat > 0.84) {
          if (exitSign * curRelLat <= 1.45) {
            curRelLat = exitSign * 0.84;
            this.playerPos.x = state.worldX + curRelAlong * uX + curRelLat * vX;
            this.playerPos.z = state.worldZ + curRelAlong * uZ + curRelLat * vZ;
          } else {
            this.playerPos.z = state.lineZ + (this.ridingTrain.track === 0 ? 4.48 : 14.32);
            this.ridingTrain = null;
          }
        }

        if (this.ridingTrain) {
          const maxHalfCarAlong = 21.35;
          let velAlong = this.velocity.x * uX + this.velocity.z * uZ;
          let velLat = this.velocity.x * vX + this.velocity.z * vZ;
          const nextRelAlong = THREE.MathUtils.clamp(
            curRelAlong + velAlong * delta,
            -maxHalfCarAlong,
            maxHalfCarAlong
          );
          const halfLatNext = this.getTrainCorridorHalfWidth(nextRelAlong, false);

          let allowAlong = Math.abs(curRelLat) <= halfLatNext;
          if (exitSign * curRelLat > 0.84 && openDoor !== null) {
            allowAlong = Math.abs(nextRelAlong - openDoor) <= 0.36;
          }
          let finalRelAlong = curRelAlong;
          if (allowAlong) {
            finalRelAlong = nextRelAlong;
          } else {
            velAlong = 0;
          }

          const halfLatCur = this.getTrainCorridorHalfWidth(finalRelAlong, false);
          const nextRelLat = curRelLat + velLat * delta;
          const minRelLat = exitSign === -1 && openDoor !== null ? -2.35 : -halfLatCur;
          const maxRelLat = exitSign === 1 && openDoor !== null ? 2.35 : halfLatCur;
          const clampedRelLat = THREE.MathUtils.clamp(nextRelLat, minRelLat, maxRelLat);

          if (
            (nextRelLat > maxRelLat && (exitSign !== 1 || openDoor === null)) ||
            (nextRelLat < minRelLat && (exitSign !== -1 || openDoor === null))
          ) {
            velLat = 0;
          }
          this.playerPos.x = state.worldX + finalRelAlong * uX + clampedRelLat * vX;
          this.playerPos.z = state.worldZ + finalRelAlong * uZ + clampedRelLat * vZ;
          this.velocity.x = velAlong * uX + velLat * vX;
          this.velocity.z = velAlong * uZ + velLat * vZ;

          // Disembark smoothly onto adjacent station platform once clear onto platform slab
          if (exitSign * clampedRelLat > 1.75) {
            this.ridingTrain = null;
          }
        }

        if (this.ridingTrain) {
          const riderDipY = evalGreenRiverTunnelDip(
            this.playerPos.x,
            Math.round(state.lineZ / GRID_STEP)
          ).dipY;
          const targetEyeY = SUBWAY_TRAIN_FLOOR_WORLD_Y + riderDipY + 1.72;
          this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 22, delta);
          if (
            state.lineZ === 0 &&
            ((state.dirSign > 0 && state.worldX >= 490.0 && state.worldX < 525.0) ||
              (state.dirSign < 0 && state.worldX <= 910.0 && state.worldX > 875.0))
          ) {
            const yardEnd: 'west' | 'east' = state.dirSign > 0 ? 'west' : 'east';
            const adopted =
              this.subwayTrains
                .getGreenYardSimulation()
                .claimArrivingTrainForRider(yardEnd, this.ridingTrain.trainId) ??
              this.subwayTrains.adoptRiderIntoGreenYard(state.dirSign, state.worldX);
            if (adopted) {
              const handoffRelAlong = (this.playerPos.x - state.worldX) * state.dirSign;
              const handoffRelLat = (this.playerPos.z - state.worldZ) * state.dirSign;
              this.ridingTrain = {
                lineType: 'yard',
                lineZ: 0,
                track: this.ridingTrain.track,
                trainId: adopted.uid,
                yardUid: adopted.uid,
                yardRelAlong: handoffRelAlong,
                yardRelLat: handoffRelLat,
                yardLastYaw: state.dirSign > 0 ? 0 : Math.PI,
              };
            }
          }
          return Math.hypot(this.velocity.x, this.velocity.z);
        }
      }
    }

    // Standard city/platform movement with dynamic platform-edge safety & open-door train boarding
    const stations = this.city.getActiveSubwayZones();
    const curBlock = this.city.getBlockAt(this.playerPos.x, this.playerPos.z);

    if (curBlock?.monorailStation && footY >= 10.6 && footY <= 12.8) {
      const ms = curBlock.monorailStation;
      const diagS = Math.SQRT1_2;
      const curU = (this.playerPos.x - this.playerPos.z) * diagS;
      const curV = (this.playerPos.x + this.playerPos.z) * diagS;
      const stU = (ms.worldX - ms.worldZ) * diagS;
      const localStU = curU - stU;
      const onMonoPlatU = Math.abs(localStU) <= MONO_PLAT_HALF_U + 0.35;
      const onMonoTrack0Edge = onMonoPlatU && curV > -5.6 && curV < -3.3;
      const onMonoTrack1Edge = onMonoPlatU && curV > 3.3 && curV < 5.6;
      const onMonoPlatformEdge = onMonoTrack0Edge || onMonoTrack1Edge;

      if (onMonoPlatformEdge) {
        const boardableMono = this.subwayTrains.findStopOrBoardingTrainNear(
          this.playerPos.x,
          this.playerPos.z,
          footY,
          elapsed,
          stations,
          this.ridingTrainScratch
        );
        const boardableTrain =
          boardableMono && boardableMono.lineType === 'mono' ? boardableMono : null;
        const boardU = boardableTrain
          ? (boardableTrain.worldX - boardableTrain.worldZ) * diagS
          : 0;

        let velU = this.velocity.x * diagS - this.velocity.z * diagS;
        let velV = this.velocity.x * diagS + this.velocity.z * diagS;
        const nextU = curU + velU * delta;
        const tryUX = (nextU + curV) * diagS;
        const tryUZ = (-nextU + curV) * diagS;
        let allowU = !this.collidesXZ(tryUX, tryUZ, radius, colliders, footY, headY);
        if (allowU && ((onMonoTrack0Edge && curV > -4.35) || (onMonoTrack1Edge && curV < 4.35))) {
          const doorCenter =
            boardableTrain !== null
              ? this.subwayTrains.isTrainOpenDoorAt(nextU - boardU, boardableTrain.doorOpen, 'mono')
              : null;
          if (doorCenter === null) allowU = false;
        }
        const finalU = allowU ? nextU : curU;
        if (!allowU) velU = 0;

        let nextV = curV + velV * delta;
        if (onMonoTrack0Edge && nextV > -4.42) {
          const doorCenter =
            boardableTrain !== null && boardableTrain.track === 0
              ? this.subwayTrains.isTrainOpenDoorAt(finalU - boardU, boardableTrain.doorOpen, 'mono')
              : null;
          if (doorCenter !== null && Math.abs(finalU - (boardU + doorCenter)) <= 0.42) {
            const track0V = -MONO_TRACK_V;
            nextV = Math.min(nextV, track0V + 0.84);
            if (nextV >= track0V - 1.55) {
              const initX = (finalU + nextV) * diagS;
              const initZ = (-finalU + nextV) * diagS;
              const relDx = initX - boardableTrain!.worldX;
              const relDz = initZ - boardableTrain!.worldZ;
              const monoRelAlong = THREE.MathUtils.clamp(
                relDx * boardableTrain!.fwdX + relDz * boardableTrain!.fwdZ,
                -15.80,
                15.80
              );
              const monoRelLat =
                relDx * boardableTrain!.sideX + relDz * boardableTrain!.sideZ;
              this.ridingTrain = {
                lineType: 'mono',
                lineZ: 0,
                track: 0,
                trainId: boardableTrain!.trainId,
                monoRelAlong,
                monoRelLat,
                monoLastYaw:
                  boardableTrain!.yaw ??
                  Math.atan2(-boardableTrain!.fwdZ, boardableTrain!.fwdX),
              };
            }
          } else {
            nextV = Math.min(nextV, -4.42);
            velV = 0;
          }
        } else if (onMonoTrack1Edge && nextV < 4.42) {
          const doorCenter =
            boardableTrain !== null && boardableTrain.track === 1
              ? this.subwayTrains.isTrainOpenDoorAt(finalU - boardU, boardableTrain.doorOpen, 'mono')
              : null;
          if (doorCenter !== null && Math.abs(finalU - (boardU + doorCenter)) <= 0.42) {
            const track1V = MONO_TRACK_V;
            nextV = Math.max(nextV, track1V - 0.84);
            if (nextV <= track1V + 1.55) {
              const initX = (finalU + nextV) * diagS;
              const initZ = (-finalU + nextV) * diagS;
              const relDx = initX - boardableTrain!.worldX;
              const relDz = initZ - boardableTrain!.worldZ;
              const monoRelAlong = THREE.MathUtils.clamp(
                relDx * boardableTrain!.fwdX + relDz * boardableTrain!.fwdZ,
                -15.80,
                15.80
              );
              const monoRelLat =
                relDx * boardableTrain!.sideX + relDz * boardableTrain!.sideZ;
              this.ridingTrain = {
                lineType: 'mono',
                lineZ: 0,
                track: 1,
                trainId: boardableTrain!.trainId,
                monoRelAlong,
                monoRelLat,
                monoLastYaw:
                  boardableTrain!.yaw ??
                  Math.atan2(-boardableTrain!.fwdZ, boardableTrain!.fwdX),
              };
            }
          } else {
            nextV = Math.max(nextV, 4.42);
            velV = 0;
          }
        }

        const tryVX = (finalU + nextV) * diagS;
        const tryVZ = (-finalU + nextV) * diagS;
        if (!this.collidesXZ(tryVX, tryVZ, radius, colliders, footY, headY)) {
          this.playerPos.x = tryVX;
          this.playerPos.z = tryVZ;
        } else {
          this.playerPos.x = (finalU + curV) * diagS;
          this.playerPos.z = (-finalU + curV) * diagS;
          velV = 0;
        }
        this.velocity.x = (velU + velV) * diagS;
        this.velocity.z = (-velU + velV) * diagS;

        const targetEyeY = MONO_FLOOR_Y + 1.72;
        this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);
        return Math.hypot(this.velocity.x, this.velocity.z);
      }
    }

    if (footY < -19.0) {
      const onBluePlatform = footY >= BLUE_FLOOR_Y - 0.55 && footY <= BLUE_FLOOR_Y + 0.45;
      const boardableCand = onBluePlatform
        ? this.subwayTrains.findStopOrBoardingTrainNear(
            this.playerPos.x,
            this.playerPos.z,
            footY,
            elapsed,
            stations,
            this.ridingTrainScratch
          )
        : null;
      const boardableBlue =
        boardableCand && boardableCand.lineType === 'blue' && boardableCand.doorOpen > 0.58
          ? boardableCand
          : null;

      const checkBlueDoorBoarding = (
        tryX: number,
        tryZ: number
      ): { allowStep: boolean; boardPose?: { relAlong: number; relLat: number; yaw: number } } => {
        if (!boardableBlue) return { allowStep: false };
        const qEff = boardableBlue.q ?? 0;
        const dSide = boardableBlue.openDoorSide;
        let bestAbsLat = Infinity;
        let bestAlong = 0;
        let bestLat = 0;
        let bestYaw = 0;
        for (let cIdx = 0; cIdx < 4; cIdx++) {
          const off = SUBWAY_CAR_OFFSETS[cIdx];
          const pose = evalBlueCarPoseOnTrack(boardableBlue.track, qEff, off, this.monoPoseA);
          const dx = tryX - pose.carX;
          const dz = tryZ - pose.carZ;
          const locAlong = dx * pose.fwdX + dz * pose.fwdZ;
          const locLat = dx * pose.rightX + dz * pose.rightZ;
          if (Math.abs(locAlong) <= 5.85 && Math.abs(locLat) < bestAbsLat) {
            bestAbsLat = Math.abs(locLat);
            bestAlong = off + locAlong;
            bestLat = locLat;
            bestYaw = pose.yaw;
          }
        }
        if (bestAbsLat > 2.52) return { allowStep: false };
        const sideAllowed =
          dSide === 'both' ||
          (dSide === 'plus' && bestLat > -0.2) ||
          (dSide === 'minus' && bestLat < 0.2);
        if (!sideAllowed) return { allowStep: false };
        const doorCenter = this.subwayTrains.isTrainOpenDoorAt(
          bestAlong,
          boardableBlue.doorOpen,
          'blue'
        );
        if (doorCenter === null || Math.abs(bestAlong - doorCenter) > 0.52) {
          return { allowStep: false };
        }
        return {
          allowStep: true,
          boardPose:
            bestAbsLat <= 2.28
              ? {
                  relAlong: THREE.MathUtils.clamp(bestAlong, -21.35, 21.35),
                  relLat: THREE.MathUtils.clamp(bestLat, -1.42, 1.42),
                  yaw: bestYaw,
                }
              : undefined,
        };
      };

      let boardedBluePose: { relAlong: number; relLat: number; yaw: number } | undefined;
      let bridgingBlueDoor = false;
      const tryX = this.playerPos.x + this.velocity.x * delta;
      let allowX = !this.collidesXZ(tryX, this.playerPos.z, radius, colliders, footY, headY);
      if (allowX && onBluePlatform) {
        const gY = this.city.getGroundHeightAt(tryX, this.playerPos.z, footY);
        if (gY < BLUE_FLOOR_Y - 0.5) {
          const bCheck = checkBlueDoorBoarding(tryX, this.playerPos.z);
          allowX = bCheck.allowStep;
          if (bCheck.allowStep) bridgingBlueDoor = true;
          if (bCheck.boardPose) boardedBluePose = bCheck.boardPose;
        }
      }
      if (allowX) {
        this.playerPos.x = tryX;
      } else {
        this.velocity.x = 0;
      }

      const tryZ = this.playerPos.z + this.velocity.z * delta;
      let allowZ = !this.collidesXZ(this.playerPos.x, tryZ, radius, colliders, footY, headY);
      if (allowZ && onBluePlatform) {
        const gY = this.city.getGroundHeightAt(this.playerPos.x, tryZ, footY);
        if (gY < BLUE_FLOOR_Y - 0.5) {
          const bCheck = checkBlueDoorBoarding(this.playerPos.x, tryZ);
          allowZ = bCheck.allowStep;
          if (bCheck.allowStep) bridgingBlueDoor = true;
          if (bCheck.boardPose) boardedBluePose = bCheck.boardPose;
        }
      }
      if (allowZ) {
        this.playerPos.z = tryZ;
      } else {
        this.velocity.z = 0;
      }

      if (boardedBluePose && boardableBlue) {
        this.ridingTrain = {
          lineType: 'blue',
          lineZ: 0,
          track: boardableBlue.track,
          trainId: boardableBlue.trainId,
          blueRelAlong: boardedBluePose.relAlong,
          blueRelLat: boardedBluePose.relLat,
          blueLastYaw: boardedBluePose.yaw,
        };
      } else if (!this.ridingTrain) {
        const hit = this.subwayTrains.findMovingTrainHittingPlayer(
          this.playerPos.x,
          this.playerPos.z,
          footY,
          headY,
          elapsed,
          this.trainHitScratch
        );
        if (hit && hit.lineType === 'blue') {
          this.playerPos.set(hit.worldX, hit.worldY + 1.72, hit.worldZ);
          this.velocity.set(0, 0, 0);
          this.ridingTrain = {
            lineType: 'blue',
            lineZ: 0,
            track: hit.track,
            trainId: hit.trainId,
            blueRelAlong: hit.relAlong,
            blueRelLat: hit.relLat,
            blueLastYaw: hit.yaw,
          };
          return 0;
        }
      }

      const groundY =
        this.ridingTrain || bridgingBlueDoor
          ? BLUE_FLOOR_Y
          : this.city.getGroundHeightAt(this.playerPos.x, this.playerPos.z, footY);
      const targetEyeY = groundY + 1.72;
      this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);
      return Math.hypot(this.velocity.x, this.velocity.z);
    }

    if (
      footY < -10.55 &&
      !curBlock?.blueStation &&
      !(curBlock?.kind === 'union' && this.playerPos.x < -19.0 && footY > -12.5)
    ) {
      const diagS = Math.SQRT1_2;
      const curU = (this.playerPos.x + this.playerPos.z) * diagS;
      const curV = (-this.playerPos.x + this.playerPos.z) * diagS;
      const stU = curBlock?.subwayStation
        ? (curBlock.subwayStation.worldX + curBlock.subwayStation.worldZ) * diagS
        : 0;
      const localStU = curU - stU;
      const onLowerPlat =
        Boolean(curBlock?.subwayStation?.hasDiagonalLowerLevel) &&
        footY < -14.2 &&
        footY > -17.4 &&
        Math.abs(localStU) < 24.8;
      const onDiagTrack0Edge = onLowerPlat && curV < -2.2;
      const onDiagTrack1Edge = onLowerPlat && curV > 2.2;
      const onDiagPlatformEdge = onDiagTrack0Edge || onDiagTrack1Edge;

      const boardableDiag = onDiagPlatformEdge
        ? this.subwayTrains.findStopOrBoardingTrainNear(
            this.playerPos.x,
            this.playerPos.z,
            footY,
            elapsed,
            stations,
            this.ridingTrainScratch
          )
        : null;
      const boardableTrain =
        boardableDiag && boardableDiag.lineType === 'diag' ? boardableDiag : null;
      const boardU = boardableTrain ? (boardableTrain.worldX + boardableTrain.worldZ) * diagS : 0;
      const boardDir = boardableTrain ? (boardableTrain.track === 1 ? 1 : -1) : 1;

      let velU = this.velocity.x * diagS + this.velocity.z * diagS;
      let velV = -this.velocity.x * diagS + this.velocity.z * diagS;
      const nextU = curU + velU * delta;
      const tryUX = (nextU - curV) * diagS;
      const tryUZ = (nextU + curV) * diagS;
      let allowU = !this.collidesXZ(tryUX, tryUZ, radius, colliders, footY, headY);
      if (allowU && ((onDiagTrack0Edge && curV < -3.85) || (onDiagTrack1Edge && curV > 3.85))) {
        const doorCenter =
          boardableTrain !== null
            ? this.subwayTrains.isTrainOpenDoorAt(
                (nextU - boardU) * boardDir,
                boardableTrain.doorOpen,
                'diag'
              )
            : null;
        if (doorCenter === null) allowU = false;
      }
      const finalU = allowU ? nextU : curU;
      if (!allowU) velU = 0;

      let nextV = curV + velV * delta;
      if (onDiagTrack0Edge && nextV < -3.8) {
        const doorCenter =
          boardableTrain !== null && boardableTrain.track === 0
            ? this.subwayTrains.isTrainOpenDoorAt(
                (finalU - boardU) * boardDir,
                boardableTrain.doorOpen,
                'diag'
              )
            : null;
        if (doorCenter !== null && Math.abs(finalU - (boardU + doorCenter * boardDir)) <= 0.42) {
          const track0V = -DIAG_TRACK_V;
          nextV = Math.max(nextV, track0V - 0.84);
          if (nextV <= track0V + 1.48) {
            const initX = (finalU - nextV) * diagS;
            const initZ = (finalU + nextV) * diagS;
            const relDx = initX - boardableTrain!.worldX;
            const relDz = initZ - boardableTrain!.worldZ;
            this.ridingTrain = {
              lineType: 'diag',
              lineZ: boardableTrain!.lineZ,
              track: 0,
              trainId: boardableTrain!.trainId,
              redRelAlong: THREE.MathUtils.clamp(
                relDx * boardableTrain!.fwdX + relDz * boardableTrain!.fwdZ,
                -21.35,
                21.35
              ),
              redRelLat: relDx * boardableTrain!.sideX + relDz * boardableTrain!.sideZ,
              redLastYaw: boardableTrain!.yaw ?? 0,
            };
          }
        } else {
          nextV = Math.max(nextV, -3.8);
          velV = 0;
        }
      } else if (onDiagTrack1Edge && nextV > 3.8) {
        const doorCenter =
          boardableTrain !== null && boardableTrain.track === 1
            ? this.subwayTrains.isTrainOpenDoorAt(
                (finalU - boardU) * boardDir,
                boardableTrain.doorOpen,
                'diag'
              )
            : null;
        if (doorCenter !== null && Math.abs(finalU - (boardU + doorCenter * boardDir)) <= 0.42) {
          const track1V = DIAG_TRACK_V;
          nextV = Math.min(nextV, track1V + 0.84);
          if (nextV >= track1V - 1.48) {
            const initX = (finalU - nextV) * diagS;
            const initZ = (finalU + nextV) * diagS;
            const relDx = initX - boardableTrain!.worldX;
            const relDz = initZ - boardableTrain!.worldZ;
            this.ridingTrain = {
              lineType: 'diag',
              lineZ: boardableTrain!.lineZ,
              track: 1,
              trainId: boardableTrain!.trainId,
              redRelAlong: THREE.MathUtils.clamp(
                relDx * boardableTrain!.fwdX + relDz * boardableTrain!.fwdZ,
                -21.35,
                21.35
              ),
              redRelLat: relDx * boardableTrain!.sideX + relDz * boardableTrain!.sideZ,
              redLastYaw: boardableTrain!.yaw ?? 0,
            };
          }
        } else {
          nextV = Math.min(nextV, 3.8);
          velV = 0;
        }
      }

      const tryVX = (finalU - nextV) * diagS;
      const tryVZ = (finalU + nextV) * diagS;
      if (!this.collidesXZ(tryVX, tryVZ, radius, colliders, footY, headY)) {
        this.playerPos.x = tryVX;
        this.playerPos.z = tryVZ;
      } else {
        this.playerPos.x = (finalU - curV) * diagS;
        this.playerPos.z = (finalU + curV) * diagS;
        velV = 0;
      }
      this.velocity.x = velU * diagS - velV * diagS;
      this.velocity.z = velU * diagS + velV * diagS;

      const groundY =
        this.ridingTrain || onDiagPlatformEdge
          ? SUBWAY_DIAG_TRAIN_FLOOR_WORLD_Y
          : this.city.getGroundHeightAt(this.playerPos.x, this.playerPos.z, footY);
      const targetEyeY = groundY + 1.72;
      this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);

      return Math.hypot(this.velocity.x, this.velocity.z);
    }

    const nearLineZ = Math.round(this.playerPos.z / 140) * 140;
    const localPlatformZ = this.playerPos.z - nearLineZ;
    const onSubwayLevel = Boolean(curBlock?.subwayStation) && footY < -4.5 && footY > -7.2;
    const onNorthEdge = onSubwayLevel && localPlatformZ > 3.5 && localPlatformZ < 8.0;
    const onSouthEdge = onSubwayLevel && localPlatformZ > 10.8 && localPlatformZ < 15.3;
    const onPlatformEdge = onNorthEdge || onSouthEdge;

    const boardableCandidate = onPlatformEdge
      ? this.subwayTrains.findStopOrBoardingTrainNear(
          this.playerPos.x,
          this.playerPos.z,
          footY,
          elapsed,
          stations,
          this.ridingTrainScratch
        )
      : null;
    const boardableTrain =
      boardableCandidate && boardableCandidate.lineType === 'ew' ? boardableCandidate : null;

    const nextX = this.playerPos.x + this.velocity.x * delta;
    let allowX = !this.collidesXZ(nextX, this.playerPos.z, radius, colliders, footY, headY);
    if (
      allowX &&
      ((onNorthEdge && localPlatformZ > 4.55) || (onSouthEdge && localPlatformZ < 14.25))
    ) {
      const doorCenter =
        boardableTrain !== null
          ? this.subwayTrains.isTrainOpenDoorAt(
              nextX - boardableTrain.worldX,
              boardableTrain.doorOpen
            )
          : null;
      if (doorCenter === null) allowX = false;
    }
    if (allowX) {
      this.playerPos.x = nextX;
    } else {
      this.velocity.x = 0;
    }

    let nextZ = this.playerPos.z + this.velocity.z * delta;
    if (onNorthEdge && nextZ > nearLineZ + 4.50) {
      const doorCenter =
        boardableTrain !== null && boardableTrain.track === 0
          ? this.subwayTrains.isTrainOpenDoorAt(
              this.playerPos.x - boardableTrain.worldX,
              boardableTrain.doorOpen
            )
          : null;
      if (
        doorCenter !== null &&
        Math.abs(this.playerPos.x - (boardableTrain!.worldX + doorCenter)) <= 0.42
      ) {
        // Walk cleanly across level platform gap into Track 0 car interior
        nextZ = Math.min(nextZ, boardableTrain!.worldZ + 0.84);
        if (nextZ >= boardableTrain!.worldZ - 1.48) {
          this.ridingTrain = {
            lineType: 'ew',
            lineZ: boardableTrain!.lineZ,
            track: 0,
            trainId: boardableTrain!.trainId,
          };
        }
      } else {
        // Hold behind yellow platform edge safety curb when no open door is aligned
        nextZ = Math.min(nextZ, nearLineZ + 4.50);
        this.velocity.z = 0;
      }
    } else if (onSouthEdge && nextZ < nearLineZ + 14.30) {
      const doorCenter =
        boardableTrain !== null && boardableTrain.track === 1
          ? this.subwayTrains.isTrainOpenDoorAt(
              this.playerPos.x - boardableTrain.worldX,
              boardableTrain.doorOpen
            )
          : null;
      if (
        doorCenter !== null &&
        Math.abs(this.playerPos.x - (boardableTrain!.worldX + doorCenter)) <= 0.42
      ) {
        // Walk cleanly across level platform gap into Track 1 car interior
        nextZ = Math.max(nextZ, boardableTrain!.worldZ - 0.84);
        if (nextZ <= boardableTrain!.worldZ + 1.48) {
          this.ridingTrain = {
            lineType: 'ew',
            lineZ: boardableTrain!.lineZ,
            track: 1,
            trainId: boardableTrain!.trainId,
          };
        }
      } else {
        // Hold behind yellow south platform safety curb when no open door is aligned
        nextZ = Math.max(nextZ, nearLineZ + 14.30);
        this.velocity.z = 0;
      }
    }

    if (!this.collidesXZ(this.playerPos.x, nextZ, radius, colliders, footY, headY)) {
      this.playerPos.z = nextZ;
    } else {
      this.velocity.z = 0;
    }

    if (!this.ridingTrain && !this.ridingStreetcar) {
      const hit = this.subwayTrains.findMovingTrainHittingPlayer(
        this.playerPos.x,
        this.playerPos.z,
        footY,
        headY,
        elapsed,
        this.trainHitScratch
      );
      if (hit) {
        this.playerPos.set(hit.worldX, hit.worldY + 1.72, hit.worldZ);
        this.velocity.set(0, 0, 0);
        if (hit.lineType === 'yard') {
          this.ridingTrain = {
            lineType: 'yard',
            lineZ: 0,
            track: hit.track,
            trainId: hit.trainId,
            yardUid: hit.trainId,
            yardRelAlong: hit.relAlong,
            yardRelLat: hit.relLat,
            yardLastYaw: hit.yaw,
          };
        } else if (hit.lineType === 'diag') {
          this.ridingTrain = {
            lineType: 'diag',
            lineZ: 0,
            track: hit.track,
            trainId: hit.trainId,
            redRelAlong: hit.relAlong,
            redRelLat: hit.relLat,
            redLastYaw: hit.yaw,
          };
        } else if (hit.lineType === 'blue') {
          this.ridingTrain = {
            lineType: 'blue',
            lineZ: 0,
            track: hit.track,
            trainId: hit.trainId,
            blueRelAlong: hit.relAlong,
            blueRelLat: hit.relLat,
            blueLastYaw: hit.yaw,
          };
        } else if (hit.lineType === 'mono') {
          this.ridingTrain = {
            lineType: 'mono',
            lineZ: 0,
            track: hit.track,
            trainId: hit.trainId,
            monoRelAlong: hit.relAlong,
            monoRelLat: hit.relLat,
            monoLastYaw: hit.yaw,
          };
        } else {
          this.ridingTrain = {
            lineType: 'ew',
            lineZ: hit.lineZ,
            track: hit.track,
            trainId: hit.trainId,
          };
        }
        return 0;
      }
    }

    if (!this.ridingTrain && curBlock?.kind === 'green_yard') {
      const yardTrains = this.subwayTrains.getGreenYardSimulation().getTrains();
      const onYardPlatform =
        footY >= 0.65 &&
        footY <= 1.45 &&
        this.playerPos.x >= GREEN_YARD_PLAT_MIN_X - 0.5 &&
        this.playerPos.x <= GREEN_YARD_PLAT_MAX_X + 0.5;
      for (let i = 0; i < yardTrains.length; i++) {
        const yt = yardTrains[i];
        if (!this.subwayTrains.evalYardRiderFrame(yt.uid, 0, 0, this.yardRiderFrameScratch)) {
          continue;
        }
        const frame = this.yardRiderFrameScratch;
        if (headY <= frame.y - 0.65 || footY >= frame.y + 3.0) continue;

        const uX = frame.fwdX;
        const uZ = frame.fwdZ;
        const rX = frame.rightX;
        const rZ = frame.rightZ;
        const dx = this.playerPos.x - frame.x;
        const dz = this.playerPos.z - frame.z;
        const relAlong = dx * uX + dz * uZ;
        const relLat = dx * rX + dz * rZ;

        const doorCenter =
          yt.doorOpen > 0.35 && Math.abs(yt.speed) < 0.05
            ? this.subwayTrains.isTrainOpenDoorAt(relAlong, yt.doorOpen, 'yard')
            : null;
        const inOpenDoorway =
          onYardPlatform &&
          doorCenter !== null &&
          Math.abs(relAlong - doorCenter) <= 0.42 &&
          (!yt.platformOnlyDoors || relLat < 0);

        if (inOpenDoorway && Math.abs(relLat) <= 1.66) {
          yt.hasRider = true;
          this.ridingTrain = {
            lineType: 'yard',
            lineZ: 0,
            track: yt.facingDir > 0 ? 0 : 1,
            trainId: yt.uid,
            yardUid: yt.uid,
            yardRelAlong: THREE.MathUtils.clamp(relAlong, doorCenter - 0.34, doorCenter + 0.34),
            yardRelLat: THREE.MathUtils.clamp(relLat, -1.5, 1.5),
            yardLastYaw: frame.yaw,
          };
          break;
        }

        if (inOpenDoorway) continue;
        if (Math.abs(yt.speed) > 0.35 && !onYardPlatform) continue;

        const trainHullPad = Math.min(radius, 0.45);
        const halfA = 22.35 + trainHullPad;
        const halfL = 1.35 + trainHullPad;
        const penA = halfA - Math.abs(relAlong);
        const penL = halfL - Math.abs(relLat);
        if (penA > 0 && penL > 0) {
          let pushed = false;
          if (penL <= penA || yt.speed > 0.5) {
            const signL = relLat >= 0 ? 1 : -1;
            const pushX = this.playerPos.x + signL * penL * rX;
            const pushZ = this.playerPos.z + signL * penL * rZ;
            if (!this.collidesXZ(pushX, pushZ, radius, colliders, footY, headY)) {
              this.playerPos.x = pushX;
              this.playerPos.z = pushZ;
              const velL = this.velocity.x * rX + this.velocity.z * rZ;
              if (velL * signL < 0) {
                this.velocity.x -= velL * rX;
                this.velocity.z -= velL * rZ;
              }
              pushed = true;
            }
          }
          if (!pushed && penL <= penA) {
            const velL = this.velocity.x * rX + this.velocity.z * rZ;
            const signL = relLat >= 0 ? 1 : -1;
            if (velL * signL < 0) {
              this.velocity.x -= velL * rX;
              this.velocity.z -= velL * rZ;
            }
          } else if (!pushed) {
            const signA = relAlong >= 0 ? 1 : -1;
            const pushX = this.playerPos.x + signA * penA * uX;
            const pushZ = this.playerPos.z + signA * penA * uZ;
            if (!this.collidesXZ(pushX, pushZ, radius, colliders, footY, headY)) {
              this.playerPos.x = pushX;
              this.playerPos.z = pushZ;
            }
            const velA = this.velocity.x * uX + this.velocity.z * uZ;
            if (velA * signA < 0) {
              this.velocity.x -= velA * uX;
              this.velocity.z -= velA * uZ;
            }
          }
        }
      }
    }

    if (!this.ridingTrain && !this.ridingStreetcar && !this.ridingWestRail && footY >= -0.45 && footY <= WEST_RAIL_FLOOR_Y + 0.75) {
      const boardableWr = this.westRail.findBoardableCarNear(
        this.playerPos.x,
        footY,
        this.playerPos.z,
        elapsed,
        2.2
      );
      if (boardableWr) {
        const dx = this.playerPos.x - boardableWr.centerX;
        const dz = this.playerPos.z - boardableWr.centerZ;
        const relAlong = dx * boardableWr.fwdX + dz * boardableWr.fwdZ;
        const relLat = dx * boardableWr.sideX + dz * boardableWr.sideZ;
        if (Math.abs(relLat) <= boardableWr.halfWidth + 0.55) {
          this.ridingWestRail = {
            trainId: boardableWr.trainId,
            carIdx: boardableWr.carIdx,
            relAlong: THREE.MathUtils.clamp(relAlong, -16.8, 16.8),
            relLat: THREE.MathUtils.clamp(relLat, -1.45, 1.45),
            lastYaw: boardableWr.yaw,
          };
        }
      }
      if (!this.ridingWestRail) {
        const wrCol = this.westRail.resolveExteriorCollision(
          this.playerPos.x,
          footY,
          this.playerPos.z,
          radius,
          elapsed
        );
        if (wrCol && !this.collidesXZ(wrCol.x, wrCol.z, radius, colliders, footY, headY)) {
          this.playerPos.x = wrCol.x;
          this.playerPos.z = wrCol.z;
        }
      }
    }

    if (!this.ridingTrain && !this.ridingStreetcar && !this.ridingWestRail && footY >= -0.45 && footY <= 1.35) {
      const boardableSc = this.streetcars.findBoardableStreetcarNear(
        this.playerPos.x,
        this.playerPos.z,
        footY,
        elapsed,
        this.ridingStreetcarScratch
      );
      let boarded = false;
      if (boardableSc) {
        const dx = this.playerPos.x - boardableSc.centerX;
        const dz = this.playerPos.z - boardableSc.centerZ;
        const relAlong = dx * boardableSc.fwdX + dz * boardableSc.fwdZ;
        const relLat = dx * boardableSc.sideX + dz * boardableSc.sideZ;
        const doorCenter =
          relLat >= 0.40 && relLat <= 1.82
            ? this.streetcars.isOpenDoorAt(relAlong, boardableSc.doorOpen)
            : null;
        if (doorCenter !== null && Math.abs(relAlong - doorCenter) <= 0.56) {
          this.ridingStreetcar = {
            routeIdx: boardableSc.routeIdx,
            trackDir: boardableSc.trackDir,
            carId: boardableSc.carId,
            isTrailer: Boolean(boardableSc.isTrailer),
            relAlong: THREE.MathUtils.clamp(relAlong, doorCenter - 0.42, doorCenter + 0.42),
            relLat: Math.min(relLat, 1.25),
            lastYaw: boardableSc.yaw,
          };
          boarded = true;
        }
      }
      if (!boarded) {
        let scCol = this.streetcars.resolveExteriorCollision(
          this.playerPos.x,
          this.playerPos.z,
          radius,
          footY
        );
        if (scCol.hit) {
          if (!this.collidesXZ(scCol.x, scCol.z, radius, colliders, footY, headY)) {
            this.playerPos.x = scCol.x;
            this.playerPos.z = scCol.z;
          } else if (scCol.bounced && scCol.bounceSide !== 0) {
            const altCol = this.streetcars.resolveExteriorCollision(
              this.playerPos.x,
              this.playerPos.z,
              radius,
              footY,
              scCol.bounceSide === 1 ? -1 : 1
            );
            if (!this.collidesXZ(altCol.x, altCol.z, radius, colliders, footY, headY)) {
              scCol = altCol;
              this.playerPos.x = scCol.x;
              this.playerPos.z = scCol.z;
            } else {
              if (!this.collidesXZ(scCol.x, this.playerPos.z, radius, colliders, footY, headY)) {
                this.playerPos.x = scCol.x;
              }
              if (!this.collidesXZ(this.playerPos.x, scCol.z, radius, colliders, footY, headY)) {
                this.playerPos.z = scCol.z;
              }
            }
          } else {
            if (!this.collidesXZ(scCol.x, this.playerPos.z, radius, colliders, footY, headY)) {
              this.playerPos.x = scCol.x;
            }
            if (!this.collidesXZ(this.playerPos.x, scCol.z, radius, colliders, footY, headY)) {
              this.playerPos.z = scCol.z;
            }
          }
          if (scCol.bounced) {
            this.velocity.x = scCol.impulseX;
            this.velocity.z = scCol.impulseZ;
          }
        }
      }
    }

    if (!this.ridingTrain && !this.ridingStreetcar && footY >= -0.45 && footY <= 3.1) {
      // Natural tailgate walk-up boarding onto slow/stopped truck beds
      const truckCandPre = this.drivingTrucks.findBoardableTruckBedNear(
        this.playerPos.x,
        this.playerPos.z,
        footY
      );
      if (truckCandPre && truckCandPre.autoStepIn) {
        const st = this.drivingTrucks.getTruckRiderStateById(
          truckCandPre.truckId,
          this.ridingTruckScratch
        );
        if (st) {
          const velTowardTruck = this.velocity.x * st.fwdX + this.velocity.z * st.fwdZ;
          if (velTowardTruck > 0.35) {
            this.ridingTruck = {
              truckId: truckCandPre.truckId,
              relAlong: TRUCK_BED_MIN_ALONG + 0.16,
              relLat: truckCandPre.relLat,
              lastYaw: st.yaw,
            };
            this.drivingTrucks.triggerRearDoorOpen(truckCandPre.truckId, 1.35);
            this.drivingTrucks.computeTruckBedEyeWorld(
              truckCandPre.truckId,
              this.ridingTruck.relAlong,
              this.ridingTruck.relLat,
              this.playerPos
            );
            this.ridePrompt = st.isVan
              ? 'Riding in Cargo Van · Press E to Step Off'
              : 'Riding in Truck Bed · Press E to Step Off';
            return Math.hypot(this.velocity.x, this.velocity.z);
          }
        }
      }

      let trkCol = this.drivingTrucks.resolvePlayerCollision(
        this.playerPos.x,
        this.playerPos.z,
        radius,
        footY
      );
      if (trkCol.hit) {
        if (!this.collidesXZ(trkCol.x, trkCol.z, radius, colliders, footY, headY)) {
          this.playerPos.x = trkCol.x;
          this.playerPos.z = trkCol.z;
        } else if (trkCol.shoved && trkCol.shoveSide !== 0) {
          const altCol = this.drivingTrucks.resolvePlayerCollision(
            this.playerPos.x,
            this.playerPos.z,
            radius,
            footY,
            trkCol.shoveSide === 1 ? -1 : 1
          );
          if (!this.collidesXZ(altCol.x, altCol.z, radius, colliders, footY, headY)) {
            trkCol = altCol;
            this.playerPos.x = trkCol.x;
            this.playerPos.z = trkCol.z;
          } else {
            if (!this.collidesXZ(trkCol.x, this.playerPos.z, radius, colliders, footY, headY)) {
              this.playerPos.x = trkCol.x;
            }
            if (!this.collidesXZ(this.playerPos.x, trkCol.z, radius, colliders, footY, headY)) {
              this.playerPos.z = trkCol.z;
            }
          }
        } else {
          if (!this.collidesXZ(trkCol.x, this.playerPos.z, radius, colliders, footY, headY)) {
            this.playerPos.x = trkCol.x;
          }
          if (!this.collidesXZ(this.playerPos.x, trkCol.z, radius, colliders, footY, headY)) {
            this.playerPos.z = trkCol.z;
          }
        }
        if (trkCol.shoved) {
          this.velocity.x = trkCol.impulseX;
          this.velocity.z = trkCol.impulseZ;
        }
      }

      let carCol = this.drivingCars.resolvePlayerCollision(
        this.playerPos.x,
        this.playerPos.z,
        radius,
        footY
      );
      if (carCol.hit) {
        if (!this.collidesXZ(carCol.x, carCol.z, radius, colliders, footY, headY)) {
          this.playerPos.x = carCol.x;
          this.playerPos.z = carCol.z;
        } else if (carCol.shoved && carCol.shoveSide !== 0) {
          const altCol = this.drivingCars.resolvePlayerCollision(
            this.playerPos.x,
            this.playerPos.z,
            radius,
            footY,
            carCol.shoveSide === 1 ? -1 : 1
          );
          if (!this.collidesXZ(altCol.x, altCol.z, radius, colliders, footY, headY)) {
            carCol = altCol;
            this.playerPos.x = carCol.x;
            this.playerPos.z = carCol.z;
          } else {
            if (!this.collidesXZ(carCol.x, this.playerPos.z, radius, colliders, footY, headY)) {
              this.playerPos.x = carCol.x;
            }
            if (!this.collidesXZ(this.playerPos.x, carCol.z, radius, colliders, footY, headY)) {
              this.playerPos.z = carCol.z;
            }
          }
        } else {
          if (!this.collidesXZ(carCol.x, this.playerPos.z, radius, colliders, footY, headY)) {
            this.playerPos.x = carCol.x;
          }
          if (!this.collidesXZ(this.playerPos.x, carCol.z, radius, colliders, footY, headY)) {
            this.playerPos.z = carCol.z;
          }
        }
        if (carCol.shoved) {
          this.velocity.x = carCol.impulseX;
          this.velocity.z = carCol.impulseZ;
        }
      }

      const nearJeep = this.scienceJeep.findBoardableJeepNear(
        this.playerPos.x,
        this.playerPos.z,
        footY
      );
      const jeepCol = this.scienceJeep.resolvePlayerCollision(
        this.playerPos.x,
        this.playerPos.z,
        footY,
        radius
      );
      if (jeepCol && !this.collidesXZ(jeepCol.x, jeepCol.z, radius, colliders, footY, headY)) {
        this.playerPos.x = jeepCol.x;
        this.playerPos.z = jeepCol.z;
      }

      const nearCar = this.drivingCars.findBoardableCarNear(
        this.playerPos.x,
        this.playerPos.z,
        footY
      );
      const nearTruck = this.drivingTrucks.findBoardableTruckBedNear(
        this.playerPos.x,
        this.playerPos.z,
        footY
      );
      if (nearJeep) {
        this.ridePrompt = `Press E to Ride ${nearJeep.vehicleLabel}`;
      } else if (nearCar && (!nearTruck || nearCar.distance <= nearTruck.distance)) {
        this.ridePrompt = `Press E to Ride in ${nearCar.vehicleLabel} Rear Seat`;
      } else if (nearTruck) {
        this.ridePrompt = nearTruck.isVan
          ? 'Press E to Climb into Cargo Van'
          : 'Press E to Climb into Truck Bed';
      } else {
        this.ridePrompt = null;
      }
    } else {
      this.ridePrompt = null;
    }

    // Sector IX Watchtower ladders (ground mount and elevated ~8.7m platform descend)
    if (
      !this.ridingTrain &&
      !this.ridingStreetcar &&
      !this.ridingWestRail &&
      !this.ridingCableCar &&
      !this.ridingSpruceGoose &&
      !this.ridingTelescope &&
      !this.ridingAirship &&
      !this.ridingJeep &&
      !this.ridingCar &&
      !this.ridingTruck
    ) {
      const prevLadderId = this.ladderPrompt?.ladderId ?? null;
      const prevLadderAction = this.ladderPrompt?.action ?? null;
      const prevLadderClimbing = this.ladderPrompt?.climbing ?? false;
      const nearLad = this.findNearbyLadder(this.playerPos.x, this.playerPos.z, footY);
      this.nearbyLadder = nearLad;
      if (nearLad) {
        this.ladderPrompt = {
          ladderId: nearLad.ladder.id,
          label: nearLad.ladder.label,
          action: nearLad.action,
          climbing: false,
          progress: 0,
        };
      } else {
        this.ladderPrompt = null;
      }
      if (
        (this.ladderPrompt?.ladderId ?? null) !== prevLadderId ||
        (this.ladderPrompt?.action ?? null) !== prevLadderAction ||
        (this.ladderPrompt?.climbing ?? false) !== prevLadderClimbing
      ) {
        this.emitTelemetryNow();
      }
    } else if (this.ladderPrompt !== null) {
      this.nearbyLadder = null;
      this.ladderPrompt = null;
      this.emitTelemetryNow();
    }

    if (this.industrialBoardCooldown > 0) {
      this.industrialBoardCooldown = Math.max(0, this.industrialBoardCooldown - delta);
    }

    // Sector IX Observatory Telescope & Industrial Coal Hopper Train walk-in / E-key boarding prompts
    if (
      !this.ridingTrain &&
      !this.ridingStreetcar &&
      !this.ridingWestRail &&
      !this.ridingCableCar &&
      !this.ridingSpruceGoose &&
      !this.ridingTelescope &&
      !this.ridingIndustrialTrain &&
      !this.industrialDumpDrop
    ) {
      const indPier = this.city.getIndustrialPierSystem();
      const walkInHopper =
        this.industrialBoardCooldown <= 0
          ? indPier.isWalkInBoardable(this.playerPos.x, footY, this.playerPos.z)
          : null;
      if (walkInHopper) {
        this.ridingIndustrialTrain = {
          hopperIdx: walkInHopper.hopperIdx,
          relX: 0,
          relZ: 0,
        };
        this.velocity.set(0, 0, 0);
        const st = indPier.getHopperRiderState(walkInHopper.hopperIdx, 0, 0, this.playerPos);
        this.ridePrompt = st?.statusLabel ?? 'Riding Coal Hopper Train';
        this.emitTelemetryNow();
        return 0;
      }
      if (!this.ridePrompt) {
        if (
          this.city
            .getScienceInstallationSystem()
            .isNearTelescopeSeat(this.playerPos.x, footY, this.playerPos.z)
        ) {
          this.ridePrompt = 'Press E to Ride Observatory Telescope';
        } else if (indPier.findBoardableHopperNear(this.playerPos.x, footY, this.playerPos.z, 6.8)) {
          this.ridePrompt = 'Walk In or Press E to Board Coal Hopper Train';
        } else {
          const loadingPrompt = indPier.getLoadingStationPrompt(
            this.playerPos.x,
            footY,
            this.playerPos.z
          );
          if (loadingPrompt) {
            this.ridePrompt = loadingPrompt;
          }
        }
      }
    }

    // Alpine Aerial Cable Car walk-in boarding, exterior collision & E-prompt at Base and Summit Stations
    if (!this.ridingTrain && !this.ridingStreetcar && !this.ridingWestRail && !this.ridingCableCar) {
      const skiChaletSys = this.city.getSkiChaletSystem();
      const boardCand = skiChaletSys.findBoardableCarNear(
        this.playerPos.x,
        footY,
        this.playerPos.z,
        3.4
      );
      if (boardCand && boardCand.distance <= 1.62) {
        this.ridingCableCar = {
          carIdx: boardCand.carIdx,
          relAlong: boardCand.relAlong,
          relLat: Math.min(boardCand.relLat, 0.42),
          lastYaw: boardCand.yaw,
        };
        this.ridePrompt = 'Riding Alpine Cable Car · Walk Out or Press E at Station';
        this.emitTelemetryNow();
      } else {
        if (boardCand && !this.ridePrompt) {
          this.ridePrompt = 'Walk In or Press E to Board Alpine Cable Car';
        }
        const ccCol = skiChaletSys.resolveExteriorCarCollision(
          this.playerPos.x,
          footY,
          this.playerPos.z,
          radius
        );
        if (ccCol && !this.collidesXZ(ccCol.x, ccCol.z, radius, colliders, footY, headY)) {
          this.playerPos.x = ccCol.x;
          this.playerPos.z = ccCol.z;
        }
      }
    }

    // Hughes H-4 Hercules ("Spruce Goose") seamless walk-on boarding at Pier 58 & closed-gate safety collider
    if (!this.ridingTrain && !this.ridingStreetcar && !this.ridingWestRail && !this.ridingCableCar) {
      if (this.spruceGoose.canWalkBoardFromPier(this.playerPos.x, footY, this.playerPos.z)) {
        this.ridingSpruceGoose = true;
        this.spruceGoose.worldToLocalFoot(
          this.playerPos.x,
          footY,
          this.playerPos.z,
          this.spruceGooseLocalPos
        );
        this.prevSpruceGooseYaw = this.spruceGoose.getYaw();
        this.spruceGoose.computeEyeWorld(this.spruceGooseLocalPos, 0, 0, this.playerPos);
        this.emitTelemetryNow();
      } else {
        if (
          this.spruceGoose.isNearPierBoardingPrompt(this.playerPos.x, footY, this.playerPos.z) &&
          !this.ridePrompt
        ) {
          const sgSt = this.spruceGoose.getStatus();
          if (sgSt.isBoardable) {
            const rem = Math.max(0, Math.ceil(sgSt.secondsToDeparture));
            const mm = Math.floor(rem / 60);
            const ss = String(rem % 60).padStart(2, '0');
            this.ridePrompt = `Walk On or Press E to Board Spruce Goose · Departs in ${mm}:${ss}`;
          } else {
            this.ridePrompt = `${sgSt.phaseLabel} · Next Boarding at Pier 58`;
          }
        }
        if (
          this.spruceGoose.resolvePierGateCollision(
            this.playerPos.x,
            footY,
            this.playerPos.z,
            radius,
            this.spruceGooseGateColScratch
          )
        ) {
          this.playerPos.x = this.spruceGooseGateColScratch.x;
          this.playerPos.z = this.spruceGooseGateColScratch.z;
        }
      }
    }

    // Smooth elevation tracking for sidewalks, lobby floors, subway stairs, station platforms, hotel elevators, and crane hoist
    const hotelInfo = this.city.getHotelLocationInfo(
      this.playerPos.x,
      this.playerPos.y,
      this.playerPos.z
    );
    const onEmpireCrane = this.city.isOnEmpireCrane(
      this.playerPos.x,
      this.playerPos.y,
      this.playerPos.z
    );
    const groundY = this.ridingStreetcar
      ? this.ridingStreetcarScratch.centerY + STREETCAR_FLOOR_OFFSET_Y
      : this.ridingTrain || onPlatformEdge
        ? SUBWAY_TRAIN_FLOOR_WORLD_Y
        : this.city.getGroundHeightAt(this.playerPos.x, this.playerPos.z, footY);
    const targetEyeY = groundY + 1.72;
    this.playerPos.y =
      hotelInfo?.inElevator || onEmpireCrane
        ? targetEyeY
        : THREE.MathUtils.damp(this.playerPos.y, targetEyeY, 18, delta);

    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  private collidesXZ(
    x: number,
    z: number,
    r: number,
    boxes: CollisionBox[],
    footY: number,
    headY: number
  ): boolean {
    if (
      footY >= -0.6 &&
      getMountainCliffRiseAt(this.seed, x, z) > 22.0 &&
      !this.city.getSkiChaletSystem().isOnWalkableMountainStructure(x, z)
    ) {
      return true;
    }
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const minY = b.minY ?? -0.5;
      if (b.maxY < footY + 0.38 || minY > headY) continue;
      if (x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ) {
        if (b.obb) {
          const dx = x - b.obb.cx;
          const dz = z - b.obb.cz;
          const lu = dx * b.obb.cos - dz * b.obb.sin;
          const lv = dx * b.obb.sin + dz * b.obb.cos;
          const cx = Math.max(-b.obb.hx, Math.min(b.obb.hx, lu));
          const cz = Math.max(-b.obb.hz, Math.min(b.obb.hz, lv));
          const ex = lu - cx;
          const ez = lv - cz;
          if (ex * ex + ez * ez < r * r) {
            return true;
          }
          continue;
        }
        return true;
      }
    }
    return false;
  }

  private updateRaycasting(): void {
    const artifacts = this.city.getAllArtifacts();
    const hitMeshes: THREE.Object3D[] = [];
    for (let i = 0; i < artifacts.length; i++) {
      const art = artifacts[i];
      const hotelKey = art.lightAnchor?.hotelKey;
      if (hotelKey && !this.city.isHotelInteriorVisible(hotelKey)) continue;
      if (Math.abs(art.worldPosition.y - this.playerPos.y) > 3.2) continue;
      if (art.worldPosition.distanceToSquared(this.playerPos) < 64) {
        hitMeshes.push(art.hitMesh);
      }
    }

    if (hitMeshes.length === 0) {
      this.hoveredArtifact = null;
      return;
    }

    const rayOrigin = this.isPointerLocked ? _centerNdc : _ndc;
    this.raycaster.setFromCamera(rayOrigin, this.camera);
    const hits = this.raycaster.intersectObjects(hitMeshes, false);

    if (hits.length > 0) {
      this.hoveredArtifact = (hits[0].object.userData.artifact as WorldArtifact) || null;
    } else {
      // Also allow proximity auto-focus within 2.5m if looking generally toward it
      let closest: WorldArtifact | null = null;
      let minDist = 6.25;
      for (let i = 0; i < artifacts.length; i++) {
        const art = artifacts[i];
        const hotelKey = art.lightAnchor?.hotelKey;
        if (hotelKey && !this.city.isHotelInteriorVisible(hotelKey)) continue;
        if (Math.abs(art.worldPosition.y - this.playerPos.y) > 3.2) continue;
        const d2 = art.worldPosition.distanceToSquared(this.playerPos);
        if (d2 < minDist) {
          minDist = d2;
          closest = art;
        }
      }
      this.hoveredArtifact = closest;
    }
  }

  private updateAtmosphere(delta: number): void {
    const p = PRESETS[this.currentPreset];
    const targetRain =
      this.weatherMode === 'storm' ? 1.0 : this.weatherMode === 'rain' ? 0.78 : 0.0;
    const targetOvercast =
      this.weatherMode === 'storm' ? 1.0 : this.weatherMode === 'rain' ? 0.88 : 0.0;
    const targetSun = isDaytimePreset(this.currentPreset) ? 1.0 : 0.0;
    this.rainIntensity = THREE.MathUtils.damp(this.rainIntensity, targetRain, 2.2, delta);
    this.overcastAmount = THREE.MathUtils.damp(this.overcastAmount, targetOvercast, 1.8, delta);
    this.sunAmount = THREE.MathUtils.damp(this.sunAmount, targetSun, 2.6, delta);
    if (Math.abs(this.sunAmount - targetSun) < 0.0005) {
      this.sunAmount = targetSun;
    }
    const ov = this.overcastAmount;
    const sun = this.sunAmount;

    _targetSkyColor.setHex(p.skyHex);
    _targetHemiSky.setHex(p.hemiSky);
    _targetHemiGround.setHex(p.hemiGround);
    _targetKeyColor.setHex(p.keyColor);
    _targetRimColor.setHex(p.rimColor);
    _targetShadowTint.setHex(p.shadowTint);

    if (ov > 0.001) {
      // Overcast slate-gray cloud sky & diffused damp atmosphere (brighter pewter-slate at dawn)
      const overcastSkyHex =
        this.currentPreset === 'midnight'
          ? 0x0f141d
          : isDaytimePreset(this.currentPreset)
            ? 0x6f7989
            : 0x161c26;
      _overcastSkyColor.setHex(overcastSkyHex);
      _blendedOvercastHemiSky.copy(_overcastHemiSky).lerp(_dawnOvercastHemiSky, sun);
      _blendedOvercastHemiGround.copy(_overcastHemiGround).lerp(_dawnOvercastHemiGround, sun);
      _blendedOvercastKeyColor.copy(_overcastKeyColor).lerp(_dawnOvercastKeyColor, sun);
      _blendedOvercastRimColor.copy(_overcastRimColor).lerp(_dawnOvercastRimColor, sun);
      _targetSkyColor.lerp(_overcastSkyColor, ov);
      _targetHemiSky.lerp(_blendedOvercastHemiSky, ov * 0.85);
      _targetHemiGround.lerp(_blendedOvercastHemiGround, ov * 0.7);
      _targetKeyColor.lerp(_blendedOvercastKeyColor, ov * 0.8);
      _targetRimColor.lerp(_blendedOvercastRimColor, ov * 0.75);
    }

    const targetFogDensity = p.fogDensity * (1.0 + ov * (this.weatherMode === 'storm' ? 0.45 : 0.30));

    const lambda = 2.6;
    const lerpAlpha = 1 - Math.exp(-lambda * delta);
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.lerp(_targetSkyColor, lerpAlpha);
    }
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.lerp(_targetSkyColor, lerpAlpha);
      this.scene.fog.density = this.wireframeMode
        ? 0
        : THREE.MathUtils.damp(this.scene.fog.density, targetFogDensity, lambda, delta);
    }

    const exteriorLightScale = this.city.getOpenAirFactor(
      this.playerPos.x,
      this.playerPos.y,
      this.playerPos.z
    );
    const hemiFloor = THREE.MathUtils.lerp(0.14, 0.05, sun);
    const envFloor = 0.055;
    const outdoorEnv = THREE.MathUtils.lerp(0.20, 0.46, sun) * (1.0 - ov * 0.30 * sun);

    // Overcast clouds diffuse harsh moonlight softly at night and dampen direct morning brightness at dawn
    const overcastHemiBoost = 1.0 + ov * THREE.MathUtils.lerp(0.55, -0.22, sun);
    const overcastKeyAtten = 1.0 - ov * THREE.MathUtils.lerp(0.56, 0.68, sun);
    const overcastRimAtten = 1.0 - ov * 0.30;

    this.hemiLight.color.lerp(_targetHemiSky, lerpAlpha);
    this.hemiLight.groundColor.lerp(_targetHemiGround, lerpAlpha);
    this.hemiLight.intensity = THREE.MathUtils.damp(
      this.hemiLight.intensity,
      p.hemiIntensity * overcastHemiBoost * (hemiFloor + (1 - hemiFloor) * exteriorLightScale),
      lambda,
      delta
    );

    this.keyLight.color.lerp(_targetKeyColor, lerpAlpha);
    this.keyLight.intensity = THREE.MathUtils.damp(
      this.keyLight.intensity,
      p.keyIntensity * overcastKeyAtten * exteriorLightScale,
      lambda,
      delta
    );
    this.rimLight.color.lerp(_targetRimColor, lerpAlpha);
    this.rimLight.intensity = THREE.MathUtils.damp(
      this.rimLight.intensity,
      p.rimIntensity * overcastRimAtten * exteriorLightScale,
      lambda,
      delta
    );
    this.scene.environmentIntensity = this.appliedHighlightsEnabled
      ? THREE.MathUtils.damp(
          this.scene.environmentIntensity,
          envFloor + (outdoorEnv - envFloor) * exteriorLightScale,
          lambda,
          delta
        )
      : 0;

    this.currentShadowTint.lerp(_targetShadowTint, lerpAlpha);
    this.currentShadowOpacity = THREE.MathUtils.damp(
      this.currentShadowOpacity,
      p.shadowOpacity * (1.0 - ov * 0.58),
      lambda,
      delta
    );
    this.mats.setAtmosphereSun(sun);
    this.city.setAtmosphereSun(sun);
    this.zeppelins.setAtmosphereSun(sun);
  }

  /**
   * Computes an exact Frame-N oriented bounding box enclosing the roofed interior of
   * whichever vehicle the player is currently riding (vintage car, cargo van / truck cab,
   * streetcar, Silver Zephyr, monorail/subway train, or flagship airship) so rain falls
   * cleanly outside the windows without ever entering the cabin.
   */
  private computeRidingVehicleRainShelterObb(elapsed: number): RainShelterObb | null {
    const obb = this.rainVehicleShelterScratch;
    this.rainVehicleHasSecondary = false;

    if (this.ridingJeep) {
      const st = this.scienceJeep.getRiderState(this.ridingJeepScratch, this.ridingJeep.jeepId);
      obb.center.set(st.x, st.y + 1.25, st.z);
      obb.forward.set(st.fwdX, 0, st.fwdZ).normalize();
      obb.right.set(-obb.forward.z, 0, obb.forward.x);
      obb.up.set(0, 1, 0);
      if (this.scienceJeep.getBodyTiltQuaternion(_trainRollQuat, this.ridingJeep.jeepId)) {
        obb.forward.applyQuaternion(_trainRollQuat).normalize();
        obb.right.applyQuaternion(_trainRollQuat).normalize();
        obb.up.applyQuaternion(_trainRollQuat).normalize();
      }
      obb.halfExtents.set(JEEP_HALF_WIDTH + 0.12, 0.96, 1.15);
      return obb;
    }

    if (this.ridingCar) {
      const st = this.drivingCars.getCarRiderStateById(
        this.ridingCar.carId,
        this.ridingCarScratch
      );
      if (!st) return null;
      // Roof reaches ~2.05m above road; add +0.36m roof margin so falling streak billboards never poke through ceiling
      obb.center.set(st.x, st.y + 1.24 + st.bodyBounceY, st.z);
      obb.forward.set(st.fwdX, 0, st.fwdZ).normalize();
      obb.right.set(-obb.forward.z, 0, obb.forward.x);
      obb.up.set(0, 1, 0);
      if (this.drivingCars.getCarBodyTiltQuaternion(this.ridingCar.carId, _trainRollQuat)) {
        obb.forward.applyQuaternion(_trainRollQuat).normalize();
        obb.right.applyQuaternion(_trainRollQuat).normalize();
        obb.up.applyQuaternion(_trainRollQuat).normalize();
      }
      obb.halfExtents.set(CAR_HALF_WIDTH + 0.12, 1.18, CAR_HALF_LEN + 0.10);
      return obb;
    }

    if (this.ridingTruck) {
      const st = this.drivingTrucks.getTruckRiderStateById(
        this.ridingTruck.truckId,
        this.ridingTruckScratch
      );
      if (!st) return null;
      obb.forward.set(st.fwdX, 0, st.fwdZ).normalize();
      obb.right.set(-obb.forward.z, 0, obb.forward.x);
      obb.up.set(0, 1, 0);
      if (this.drivingTrucks.getTruckBodyTiltQuaternion(this.ridingTruck.truckId, _trainRollQuat)) {
        obb.forward.applyQuaternion(_trainRollQuat).normalize();
        obb.right.applyQuaternion(_trainRollQuat).normalize();
        obb.up.applyQuaternion(_trainRollQuat).normalize();
      }
      if (st.isVan) {
        // Enclosed 1930s streamliner cargo van (full roofed body & windows)
        obb.center.set(st.x, st.y + 1.92 + st.cabBounceY, st.z);
        obb.halfExtents.set(TRUCK_HALF_WIDTH + 0.14, 1.72, TRUCK_HALF_LEN + 0.12);
      } else {
        // 1920s flatbed freight truck: enclosed front cab (along ∈ [-1.05, +2.65]), open rear flatbed
        obb.center.set(
          st.x + obb.forward.x * 0.8,
          st.y + 1.95 + st.cabBounceY,
          st.z + obb.forward.z * 0.8
        );
        obb.halfExtents.set(TRUCK_HALF_WIDTH + 0.10, 1.65, 1.88);
      }
      return obb;
    }

    if (this.ridingStreetcar) {
      const st = this.streetcars.getStreetcarStateById(
        this.ridingStreetcar.routeIdx,
        this.ridingStreetcar.trackDir,
        this.ridingStreetcar.carId,
        elapsed,
        this.ridingStreetcarScratch,
        Boolean(this.ridingStreetcar.isTrailer)
      );
      if (!st) return null;
      obb.center.set(st.centerX, st.centerY + 2.02 + st.shudderY, st.centerZ);
      obb.forward.set(st.fwdX, 0, st.fwdZ).normalize();
      obb.right.set(st.sideX, 0, st.sideZ).normalize();
      obb.up.set(0, 1, 0);
      if (Math.abs(st.rollRad) > 1e-4) {
        _trainRollQuat.setFromAxisAngle(obb.forward, st.rollRad);
        obb.right.applyQuaternion(_trainRollQuat).normalize();
        obb.up.applyQuaternion(_trainRollQuat).normalize();
      }
      obb.halfExtents.set(STREETCAR_CAR_HALF_WIDTH + 0.12, 2.02, STREETCAR_CAR_HALF_LEN + 0.14);
      return obb;
    }

    if (this.ridingWestRail) {
      const curIdx = this.ridingWestRail.carIdx;
      const wr = this.westRail.getCarPoseById(
        this.ridingWestRail.trainId,
        curIdx,
        elapsed,
        this.ridingWestRailScratch
      );
      // Streamliner arched roof peaks at 6.04m above railhead (centerY); extend along-car overlap across the 1.40m diaphragm
      const gangwayOverlap = WEST_RAIL_INTER_CAR_GAP * 0.5 + 0.30;
      obb.center.set(wr.centerX, wr.centerY + 3.25, wr.centerZ);
      obb.forward.set(wr.fwdX, 0, wr.fwdZ).normalize();
      obb.right.set(wr.sideX, 0, wr.sideZ).normalize();
      obb.up.set(0, 1, 0);
      obb.halfExtents.set(wr.halfWidth + 0.16, 3.35, wr.length * 0.5 + gangwayOverlap);

      // Also shelter the nearest adjacent car across the inter-car gangway so joins and vestibules stay completely dry
      const adjIdx =
        curIdx === 0
          ? 1
          : curIdx === 3
            ? 2
            : this.ridingWestRail.relAlong >= 0
              ? curIdx - 1
              : curIdx + 1;
      const adj = this.westRail.getCarPoseById(
        this.ridingWestRail.trainId,
        adjIdx,
        elapsed,
        this.ridingWestRailAdjScratch
      );
      const obb2 = this.rainVehicleShelterScratch2;
      obb2.center.set(adj.centerX, adj.centerY + 3.25, adj.centerZ);
      obb2.forward.set(adj.fwdX, 0, adj.fwdZ).normalize();
      obb2.right.set(adj.sideX, 0, adj.sideZ).normalize();
      obb2.up.set(0, 1, 0);
      obb2.halfExtents.set(adj.halfWidth + 0.16, 3.35, adj.length * 0.5 + gangwayOverlap);
      this.rainVehicleHasSecondary = true;
      return obb;
    }

    if (this.ridingTrain) {
      const st = this.ridingTrainScratch;
      obb.center.set(st.worldX, st.floorY + 2.05, st.worldZ);
      obb.forward.set(st.fwdX, 0, st.fwdZ).normalize();
      obb.right.set(st.sideX, 0, st.sideZ).normalize();
      obb.up.set(0, 1, 0);
      if (Math.abs(st.rollRad) > 1e-4) {
        _trainRollQuat.setFromAxisAngle(obb.forward, st.rollRad);
        obb.right.applyQuaternion(_trainRollQuat).normalize();
        obb.up.applyQuaternion(_trainRollQuat).normalize();
      }
      obb.halfExtents.set(1.94, 2.15, st.lineType === 'mono' ? 17.6 : 23.2);
      return obb;
    }

    if (this.ridingCableCar) {
      return this.city
        .getSkiChaletSystem()
        .getCarRainShelterObb(this.ridingCableCar.carIdx, obb)
        ? obb
        : null;
    }

    if (this.ridingAirship) {
      return this.zeppelins.getFlagshipRainShelterObb(obb) ? obb : null;
    }

    if (this.ridingSpruceGoose) {
      return this.spruceGoose.getRainShelterObb(obb) ? obb : null;
    }

    return null;
  }

  private emitTelemetryNow(): void {
    const bx = Math.round(this.playerPos.x / GRID_STEP);
    const bz = Math.round(this.playerPos.z / GRID_STEP);
    const addr = formatStreetAddress(bx, bz);
    const block = this.city.getBlockAt(this.playerPos.x, this.playerPos.z);

    let landmarkLabel = block ? block.name : addr.district;
    const chaletLandmark = this.city
      .getSkiChaletSystem()
      .getLandmarkLabelAt(this.playerPos.x, this.playerPos.y, this.playerPos.z);
    if (chaletLandmark) {
      landmarkLabel = chaletLandmark;
    } else {
      const scienceLandmark = this.city
        .getScienceInstallationSystem()
        .getLandmarkLabelAt(this.playerPos.x, this.playerPos.y, this.playerPos.z);
      if (scienceLandmark) {
        landmarkLabel = scienceLandmark;
      }
    }
    if (this.ridingAirship) {
      landmarkLabel = this.airshipZoneLabel;
    } else if (this.ridingSpruceGoose) {
      landmarkLabel = this.spruceGooseZoneLabel;
    } else if (this.ridingCableCar) {
      const ok = this.city
        .getSkiChaletSystem()
        .getCarRiderState(this.ridingCableCar.carIdx, this.ridingCableCarScratch);
      landmarkLabel = ok ? this.ridingCableCarScratch.phaseLabel : 'Alpine Cable Car';
    } else if (this.ridingTelescope) {
      landmarkLabel = this.telescopeTargetLabel
        ? `Sector IX Observatory · ${this.telescopeTargetLabel}`
        : 'Sector IX · Observatory Telescope Seat';
    } else if (this.ridingJeep) {
      const st = this.scienceJeep.getRiderState(this.ridingJeepScratch, this.ridingJeep.jeepId);
      landmarkLabel = st.statusLabel;
    } else if (this.ridingCar) {
      const st = this.drivingCars.getCarRiderStateById(
        this.ridingCar.carId,
        this.ridingCarScratch
      );
      landmarkLabel = st
        ? st.phase === 'PARKED_AT_HOTEL'
          ? `${st.vehicleLabel} · Parked at ${st.originHotelName}`
          : `${st.vehicleLabel} · En Route to ${st.destHotelName}`
        : '1930s Sedan · Rear Seat';
    } else if (this.ridingTruck) {
      const st = this.drivingTrucks.getTruckRiderStateById(
        this.ridingTruck.truckId,
        this.ridingTruckScratch
      );
      const rigLabel = st?.isVan ? '1930s Streamliner Cargo Van' : '1920s Freight Truck Bed';
      landmarkLabel = st
        ? st.phase === 'PARKED_IN_YARD'
          ? `${rigLabel} · Parked at ${st.destLabel}`
          : `${rigLabel} · Bound for ${st.destLabel}`
        : rigLabel;
    } else if (this.ridingStreetcar) {
      const st = this.streetcars.getStreetcarStateById(
        this.ridingStreetcar.routeIdx,
        this.ridingStreetcar.trackDir,
        this.ridingStreetcar.carId,
        this.prevElapsed,
        this.ridingStreetcarScratch,
        Boolean(this.ridingStreetcar.isTrailer)
      );
      const route = this.city.getStreetcarNetwork().getRoute(this.ridingStreetcar.routeIdx);
      const track = route.tracks[this.ridingStreetcar.trackDir];
      const carTag = this.ridingStreetcar.isTrailer ? `${route.label} Trailer` : route.label;
      if (st && st.speedNorm < 0.02) {
        const doorMsg = st.doorOpen > 0.58 ? 'Doors Open' : 'Boarding';
        const stopName = st.atStopIdx >= 0 ? track.stops[st.atStopIdx]?.label : undefined;
        landmarkLabel = stopName
          ? `${stopName} · ${carTag} (${doorMsg})`
          : `${carTag} · ${st.destLabel} (${doorMsg})`;
      } else if (st) {
        landmarkLabel = `${carTag} · ${st.destLabel}`;
      } else {
        landmarkLabel = 'PCC Streetcar';
      }
    } else if (this.ridingTrain) {
      const state = this.subwayTrains.getLocalTrainStateById(
        this.ridingTrain.lineType,
        this.ridingTrain.lineZ,
        this.ridingTrain.track,
        this.ridingTrain.trainId,
        this.prevElapsed,
        this.ridingTrainScratch
      );
      const isDiag = state.lineType === 'diag';
      const isBlue = state.lineType === 'blue';
      const isMono = state.lineType === 'mono';
      const isYard = state.lineType === 'yard';
      const yt = isYard
        ? this.subwayTrains.getGreenYardSimulation().getTrainByUid(this.ridingTrain.trainId)
        : null;
      const uX = isDiag ? Math.SQRT1_2 : 1;
      const uZ = isDiag ? Math.SQRT1_2 : 0;
      const onLoop = isMono && Math.abs(state.q ?? 0) <= MONO_LOOP_LEN * 0.5 + 15;
      const onRedLoop = isDiag && Math.abs(state.q ?? 0) <= RED_LOOP_LEN * 0.5 + 15;
      const dirLabel = isMono
        ? onLoop
          ? 'Harbor Loop'
          : state.track === 0
            ? 'NE Express'
            : 'SW to Union Stn'
        : isBlue
          ? state.track === 0
            ? 'Clockwise Loop'
            : 'Counter-Clockwise Loop'
          : isDiag
            ? onRedLoop
              ? 'Harbourfront Loop'
              : state.track === 1
                ? 'SE to Union Stn'
                : 'NW Express'
            : isYard
              ? yt?.phase === 'parked'
                ? 'Yard Parked'
                : yt?.phase === 'pre_depart'
                  ? 'Departing Soon'
                  : state.dirSign > 0
                    ? 'Eastbound'
                    : 'Westbound'
              : state.dirSign > 0
                ? 'Eastbound'
                : 'Westbound';
      const linePrefix = isMono
        ? 'Yellow Line Monorail'
        : isBlue
          ? 'IRT Blue Line'
          : isDiag
            ? 'IRT Red Line'
            : isYard
              ? 'IRT Green Line'
              : 'IRT';
      const offsets = isMono ? MONO_CAR_OFFSETS : SUBWAY_CAR_OFFSETS;
      const localCarX = isMono
        ? (this.ridingTrain.monoRelAlong ?? 0)
        : isBlue
          ? (this.ridingTrain.blueRelAlong ?? 0)
          : isDiag
            ? (this.ridingTrain.redRelAlong ?? 0)
            : isYard
              ? (this.ridingTrain.yardRelAlong ?? 0)
              : ((this.playerPos.x - state.worldX) * uX + (this.playerPos.z - state.worldZ) * uZ) *
                state.dirSign;
      let carNum = 1;
      let bestDist = Infinity;
      for (let i = 0; i < offsets.length; i++) {
        const d = Math.abs(localCarX - offsets[i]);
        if (d < bestDist) {
          bestDist = d;
          carNum = i + 1;
        }
      }
      const stationName = isMono
        ? block?.monorailStation?.stationName
        : isBlue && state.atStationIdx !== undefined && state.atStationIdx >= 0
          ? BLUE_LINE_STATIONS[state.atStationIdx]?.name
          : block?.subwayStation?.stationName;
      if (isYard && yt && (yt.phase === 'parked' || yt.phase === 'pre_depart')) {
        const yardStatus = yt.phase === 'pre_depart' ? 'Lights On · Departing Soon' : 'Doors Open';
        landmarkLabel = `Green Line Yard Slot ${yt.slot + 1} · ${linePrefix} Car ${carNum}/${offsets.length} (${yardStatus})`;
      } else if (state.speedNorm < 0.02 && stationName) {
        const doorMsg = state.doorOpen > 0.58 ? 'Doors Open' : 'Boarding';
        landmarkLabel = `${stationName} · ${linePrefix} ${dirLabel} Car ${carNum}/${offsets.length} (${doorMsg})`;
      } else {
        landmarkLabel = `${linePrefix} ${dirLabel} · Car ${carNum}/${offsets.length}`;
      }
    } else if (
      Math.hypot(this.playerPos.x - RED_LOOP_CENTER_X, this.playerPos.z - RED_LOOP_CENTER_Z) <=
        2.75 &&
      this.playerPos.y > -14.1 &&
      this.playerPos.y < 1.35
    ) {
      landmarkLabel = 'Harbourfront Loop · Service Spiral Staircase';
    } else if (
      Math.hypot(this.playerPos.x - RED_LOOP_CENTER_X, this.playerPos.z - RED_LOOP_CENTER_Z) <=
        3.2 &&
      this.playerPos.y >= 1.35 &&
      this.playerPos.y <= 3.5
    ) {
      landmarkLabel = 'Redline Harbourfront Loop · Service Entrance Only';
    } else if (
      this.playerPos.y < -11.0 &&
      (Math.hypot(this.playerPos.x - RED_LOOP_CENTER_X, this.playerPos.z - RED_LOOP_CENTER_Z) <=
        25.5 ||
        ((this.playerPos.x + this.playerPos.z) * Math.SQRT1_2 >= 48.0 &&
          (this.playerPos.x + this.playerPos.z) * Math.SQRT1_2 <= 85.0 &&
          Math.abs((-this.playerPos.x + this.playerPos.z) * Math.SQRT1_2) <= 9.5))
    ) {
      landmarkLabel = 'IRT Red Line · Harbourfront Loop';
    } else if (
      this.playerPos.y >= 1.5 &&
      this.playerPos.y < 3.5 &&
      Math.abs(this.playerPos.z) <= 16.0 &&
      Math.abs(this.playerPos.x) >= 39.7 &&
      Math.abs(this.playerPos.x) <= 43.8
    ) {
      landmarkLabel =
        this.playerPos.x < 0
          ? 'Union Station · West Annex Streetcar Platform'
          : 'Union Station · East Annex Streetcar Platform';
    } else if (block?.romanGarden) {
      const inOpenAir = this.city.isOpenAirAt(
        this.playerPos.x,
        this.playerPos.y,
        this.playerPos.z
      );
      if (!inOpenAir && this.playerPos.y < -1.0) {
        landmarkLabel =
          this.playerPos.y < -10.5
            ? `${block.name} · 45° Red Line Tunnel`
            : `${block.name} · Stone Tunnel Arch`;
      } else if (this.playerPos.y < 0.5) {
        if (block.subwayStation) {
          landmarkLabel =
            this.playerPos.y > -2.5
              ? `${block.subwayStation.stationName} · Overpass`
              : `${block.subwayStation.stationName} · Outdoor Platforms`;
        } else {
          landmarkLabel = `${block.name} · Sunken Roman Garden`;
        }
      } else {
        landmarkLabel = block.subwayStation
          ? `${block.subwayStation.stationName} · Upper Balustrade`
          : `${block.name} · Upper Balustrade`;
      }
    } else if (block?.blueStation && this.playerPos.y < -12.0) {
      const styleTag =
        block.blueStation.platformStyle === 'island' ? 'Center Island' : 'Side Platforms';
      landmarkLabel = `${block.blueStation.stationName} · IRT Blue Line (${styleTag})`;
    } else if (block?.kind === 'union') {
      if (this.playerPos.y < -18.8) {
        landmarkLabel = 'Union Station · Curved Blue Line Vault';
      } else if (this.playerPos.y < -12.5) {
        landmarkLabel = 'Union Station · Grand Vault (45° Red Line)';
      } else if (this.playerPos.y < -7.8) {
        landmarkLabel = 'Union Station · Mid-Vault Skybridge';
      } else if (this.playerPos.y < -1.0) {
        landmarkLabel = 'Union Station · Grand Vault (Elevated Green Line)';
      } else if (this.playerPos.y >= 10.6) {
        landmarkLabel = 'Union Station · Yellow Line Monorail Platform';
      } else if (this.playerPos.y >= 6.0) {
        landmarkLabel = 'Union Station · Grand Balcony';
      } else if (
        this.playerPos.y >= 1.5 &&
        this.playerPos.y < 3.5 &&
        Math.abs(this.playerPos.z) <= 16.0 &&
        Math.abs(this.playerPos.x) >= 26.5 &&
        Math.abs(this.playerPos.x) <= 30.3
      ) {
        landmarkLabel =
          this.playerPos.x < 0
            ? 'Union Station · West Streetcar Platform'
            : 'Union Station · East Streetcar Platform';
      } else if (Math.abs(this.playerPos.x) < 26.8 && Math.abs(this.playerPos.z) < 26.8) {
        landmarkLabel = 'Union Station · Grand Clock Gallery';
      } else {
        landmarkLabel = 'Union Station';
      }
    } else if (block?.monorailStation && this.playerPos.y >= 6.0) {
      landmarkLabel = `${block.monorailStation.stationName} · Yellow Line Monorail`;
    } else if (block?.kind === 'botanical' && this.playerPos.y >= -1.0) {
      const bpx = this.playerPos.x - BOTANICAL_CENTER_X;
      const bpz = this.playerPos.z - BOTANICAL_CENTER_Z;
      if (Math.hypot(bpx, bpz) < 24.5) {
        landmarkLabel = 'Crystal Palace · Central Glass Dome';
      } else if (Math.abs(bpz) <= 18.0 && bpx <= -21.0) {
        landmarkLabel = 'Crystal Palace · West Arched Conservatory';
      } else if (Math.abs(bpz) <= 18.0 && bpx >= 21.0) {
        landmarkLabel = 'Crystal Palace · East Arched Conservatory';
      } else {
        landmarkLabel = 'Crystal Palace · Grand Botanical Gardens';
      }
    } else if (block?.kind === 'empire' && this.playerPos.y >= -1.0) {
      const eInfo = this.city.getEmpireLocationInfo(
        this.playerPos.x,
        this.playerPos.y,
        this.playerPos.z
      );
      if (eInfo) {
        landmarkLabel = eInfo.label;
      }
    } else if (block?.kind === 'hotel' && this.playerPos.y >= -1.0) {
      const hInfo = this.city.getHotelLocationInfo(
        this.playerPos.x,
        this.playerPos.y,
        this.playerPos.z
      );
      if (hInfo) {
        const flStr =
          hInfo.floorNum === 1
            ? `Lobby (1/${hInfo.numFloors})`
            : hInfo.floorNum === hInfo.numFloors
              ? `Floor ${hInfo.floorNum}/${hInfo.numFloors} · Penthouse`
              : `Floor ${hInfo.floorNum}/${hInfo.numFloors}`;
        landmarkLabel = hInfo.inElevator
          ? `${hInfo.hotelName} · Open Elevator · ${flStr}`
          : hInfo.inGuestRoom
            ? `${hInfo.hotelName} · ${flStr} · Guest Suite`
            : `${hInfo.hotelName} · ${flStr}`;
      }
    } else if (block?.kind === 'chatsworth' && this.playerPos.y >= -1.0) {
      const hInfo = this.city.getHotelLocationInfo(
        this.playerPos.x,
        this.playerPos.y,
        this.playerPos.z
      );
      if (hInfo) {
        const isObs =
          block.hotelInterior?.observationFloorIdx !== undefined &&
          hInfo.floorNum - 1 === block.hotelInterior.observationFloorIdx;
        const isLowerBridge =
          block.hotelInterior?.skybridgeFloorIdx !== undefined &&
          hInfo.floorNum - 1 === block.hotelInterior.skybridgeFloorIdx;
        const isUpperBridge =
          block.hotelInterior?.upperSkybridgeFloorIdx !== undefined &&
          hInfo.floorNum - 1 === block.hotelInterior.upperSkybridgeFloorIdx;
        const flStr =
          hInfo.floorNum === 1
            ? `Lobby (1/${hInfo.numFloors})`
            : isObs
              ? `Crown Observation Deck (${hInfo.floorNum}/${hInfo.numFloors})`
              : isUpperBridge
                ? `Floor ${hInfo.floorNum}/${hInfo.numFloors} · Upper Skywalk`
                : isLowerBridge
                  ? `Floor ${hInfo.floorNum}/${hInfo.numFloors} · Lower Skywalk`
                  : `Floor ${hInfo.floorNum}/${hInfo.numFloors} · Offices`;
        landmarkLabel = hInfo.inElevator
          ? `${hInfo.hotelName} · Open Elevator · ${flStr}`
          : `${hInfo.hotelName} · ${flStr}`;
      }
    } else if (block?.kind === 'green_yard') {
      if (
        this.playerPos.x >= GREEN_YARD_OFFICE_BOUNDS.minX &&
        this.playerPos.x <= GREEN_YARD_OFFICE_BOUNDS.maxX &&
        this.playerPos.z >= GREEN_YARD_OFFICE_BOUNDS.minZ &&
        this.playerPos.z <= GREEN_YARD_OFFICE_BOUNDS.maxZ &&
        this.playerPos.y <= GREEN_YARD_OFFICE_BOUNDS.floorY + GREEN_YARD_OFFICE_BOUNDS.wallHeight + 0.5
      ) {
        landmarkLabel = "IRT Green Line · Yardmaster's Office";
      } else if (bx === 8) {
        landmarkLabel = 'IRT Green Line · West Tunnel Ramp';
      } else if (bx === 12) {
        landmarkLabel = 'IRT Green Line · East Tunnel Ramp';
      } else {
        landmarkLabel = 'IRT Green Line · Switching Yard';
      }
    } else if (this.playerPos.y < -1.0 && block?.subwayStation) {
      if (block.subwayStation.hasDiagonalLowerLevel && this.playerPos.y < -12.5) {
        landmarkLabel = `${block.subwayStation.stationName} · Lower Platform (45° Red Line)`;
      } else if (block.subwayStation.hasDiagonalLowerLevel && this.playerPos.y < -7.8) {
        landmarkLabel = `${block.subwayStation.stationName} · Transfer Mezzanine`;
      } else {
        landmarkLabel =
          this.playerPos.y < -7.5
            ? `${block.subwayStation.stationName} · Transfer Underpass`
            : `${block.subwayStation.stationName} · Subway`;
      }
    } else if (this.playerPos.y < -10.5 && block?.hasDiagonalTunnel) {
      landmarkLabel = 'IRT Red Line · 45° Tunnel';
    } else if (
      this.playerPos.y < -1.0 &&
      Math.abs(bx) % 2 === 0 &&
      Math.abs(bz) % 2 === 1
    ) {
      landmarkLabel = 'IRT Transfer Corridor · Line N–S';
    } else if (
      this.playerPos.x >= -27.5 &&
      this.playerPos.x <= 4.0 &&
      this.playerPos.z >= 115 &&
      this.playerPos.z <= 386 &&
      this.playerPos.y >= -1.8
    ) {
      const s = this.playerPos.z - 250.0;
      const sx = this.playerPos.x - -12.5;
      if (this.playerPos.x > 1.2 && this.playerPos.y >= 1.5) {
        landmarkLabel = 'RMS Titanic · White Star Boarding Gangway';
      } else if (this.playerPos.y >= 20.4) {
        landmarkLabel =
          s >= -27.2 && s <= -13.2 && Math.abs(sx) <= 7.4
            ? 'RMS Titanic · Boat Deck Dome Vestibule'
            : 'RMS Titanic · Boat Deck Promenade';
      } else if (this.playerPos.y >= 16.5) {
        if (s < -39.0) {
          landmarkLabel = 'RMS Titanic · A-Deck Fore Observation Deck';
        } else if (s > -5.0 || Math.abs(sx) > 10.2) {
          landmarkLabel = 'RMS Titanic · A-Deck Exterior Promenade';
        } else {
          landmarkLabel = 'RMS Titanic · A-Deck Dome Gallery';
        }
      } else if (this.playerPos.y >= 12.6) {
        if (s < -93.0) {
          landmarkLabel = 'RMS Titanic · Forecastle Bow Deck';
        } else if (s < -62.0) {
          landmarkLabel = 'RMS Titanic · Forward Well Deck';
        } else if (s < -44.0) {
          landmarkLabel = 'RMS Titanic · B-Deck Fore Promenade';
        } else if (s > 106.0) {
          landmarkLabel = 'RMS Titanic · Poop Stern Deck';
        } else if (s > 59.5) {
          landmarkLabel = 'RMS Titanic · Aft Well Deck';
        } else if (s > 2.0) {
          landmarkLabel = 'RMS Titanic · B-Deck Aft Promenade';
        } else {
          landmarkLabel =
            s >= -13.0 ? 'RMS Titanic · B-Deck Café Parisien' : 'RMS Titanic · B-Deck Gallery';
        }
      } else if (s >= 4.0 && this.playerPos.y < 11.2) {
        if (s >= 49.0) {
          landmarkLabel = 'RMS Titanic · Aft Reciprocating Engine Room';
        } else if (s >= 14.0) {
          landmarkLabel = 'RMS Titanic · Boiler Rooms & Firing Aisle';
        } else {
          landmarkLabel = 'RMS Titanic · Engine Room Observation Gallery';
        }
      } else if (this.playerPos.y >= 8.4) {
        landmarkLabel = 'RMS Titanic · C-Deck Grand Staircase Mezzanine';
      } else if (this.playerPos.y >= 6.2) {
        landmarkLabel = 'RMS Titanic · Grand Staircase Clock Landing';
      } else if (s >= -12.5) {
        landmarkLabel = 'RMS Titanic · D-Deck First-Class Dining Saloon';
      } else if (Math.abs(sx) <= 7.2 && s >= -36 && s <= -13) {
        landmarkLabel = 'RMS Titanic · Grand Staircase Atrium';
      } else {
        landmarkLabel = 'RMS Titanic · D-Deck Boarding Reception';
      }
    } else if (
      this.playerPos.x >= PIER_MIN_X &&
      this.playerPos.x <= PIER_MAX_X &&
      this.playerPos.z >= PIER_MIN_Z &&
      this.playerPos.z <= PIER_MAX_Z
    ) {
      if (this.playerPos.z < 165) {
        landmarkLabel = 'Pier 54 · RMS Titanic Bow';
      } else if (this.playerPos.z < 295) {
        landmarkLabel = 'Pier 54 · RMS Titanic Gangways';
      } else {
        landmarkLabel = 'Pier 54 · RMS Titanic Stern';
      }
    } else if (
      this.city.getIndustrialPierSystem().isNearComplex() &&
      this.city
        .getIndustrialPierSystem()
        .getLocationLabel(this.playerPos.x, this.playerPos.y, this.playerPos.z) !== null
    ) {
      landmarkLabel =
        this.city
          .getIndustrialPierSystem()
          .getLocationLabel(this.playerPos.x, this.playerPos.y, this.playerPos.z) ?? landmarkLabel;
    } else if (block?.kind === 'hotel' && this.city.isHotelInteriorVisible(block.key)) {
      if (this.playerPos.y >= 16.8) {
        landmarkLabel = `${block.name} · Floor 4 · Penthouse`;
      } else if (this.playerPos.y >= 11.8) {
        landmarkLabel = `${block.name} · Floor 3 · Ballroom`;
      } else if (this.playerPos.y >= 6.6) {
        landmarkLabel = `${block.name} · Floor 2 · Mezzanine`;
      } else if (this.playerPos.y >= 4.0) {
        landmarkLabel = `${block.name} · Grand Stair Landing`;
      }
    } else if (block?.plazaSunken && this.playerPos.y < 1.8) {
      const ps = block.plazaSunken;
      if (
        Math.abs(this.playerPos.x - ps.worldX) <= ps.basinHalf + 0.3 &&
        Math.abs(this.playerPos.z - ps.worldZ) <= ps.basinHalf + 0.3
      ) {
        landmarkLabel = `${block.name} · Sunken Meeting Court`;
      }
    }

    this.callbacks.onTelemetry({
      intersection: addr.intersection,
      districtLabel: addr.district,
      bearingLabel: getCompassBearing(this.yaw),
      nearestLandmark: landmarkLabel,
      unionStationDist: Math.round(Math.hypot(this.playerPos.x, this.playerPos.z)),
      discoveredCount: this.discoveredIds.size,
      totalSeenInWorld: this.city.getAllArtifacts().length,
      flashlightOn: this.flashlightOn,
      highlightsEnabled: this.perfMonitor.isHighlightsEnabled(),
      highlightsMode: this.perfMonitor.getHighlightsMode(),
      fidelityMode: this.perfMonitor.getFidelityMode(),
      fidelityLevel: this.perfMonitor.getFidelityLevel(),
      waterShaderMode: this.waterShaderMode,
      weatherMode: this.weatherMode,
      wireframeMode: this.wireframeMode,
      zephyrDisabled: this.zephyrDisabled,
      fountainParticleScale: this.perfMonitor.getFountainParticleScale(),
      fps: Math.round(this.perfMonitor.getFps()),
      frameTimeMs: this.perfMonitor.getFrameTimeMs(),
      renderCalls: this.lastRenderCalls,
      renderTriangles: this.lastRenderTriangles,
      ridingAirship: this.ridingAirship,
      ridingSpruceGoose: this.ridingSpruceGoose,
      ridingVehicle: this.ridingJeep || this.ridingCar ? 'car' : this.ridingTruck ? 'truck' : null,
      ridingTelescope: this.ridingTelescope,
      telescopeEyepieceActive: this.ridingTelescope && this.telescopeEyepiece,
      ridePrompt: this.ridePrompt,
      ladderPrompt: this.ladderPrompt,
      isPointerLocked: this.isPointerLocked,
      hoveredArtifact: this.hoveredArtifact,
    });
  }

  private tick = (): void => {
    if (this.disposed) return;

    const rawDelta = this.clock.getDelta();
    const perf = this.perfMonitor.sample(rawDelta);
    if (perf.highlightsChanged) {
      this.applyHighlightsState(perf.highlightsEnabled);
    }
    if (perf.fidelityChanged) {
      this.applyFidelityLevel(perf.fidelityLevel);
    }
    if (perf.fountainParticleScaleChanged) {
      this.city.setFountainParticleScale(perf.fountainParticleScale);
    }
    const delta = Math.min(rawDelta, 0.08);
    const elapsed = this.clock.getElapsedTime();
    this.subwayTrains.syncGreenYardSimulation(elapsed);

    let speed = 0;
    let cameraYaw = this.yaw;
    let cameraPitch = this.pitch;
    if (!this.isExploring) {
      // Gentle atmospheric title-screen vista slowly panning up toward hotel & Zeppelins
      // without overwriting restored player yaw/pitch before entering exploration.
      cameraYaw = Math.sin(elapsed * 0.14) * 0.24;
      cameraPitch = 0.22 + Math.sin(elapsed * 0.18) * 0.07;
      this.camera.position.set(
        Math.sin(elapsed * 0.12) * 3.2,
        2.3,
        -31.5 + Math.cos(elapsed * 0.1) * 1.5
      );
      this.city.updateHotelDoors(this.camera.position, delta, elapsed);
    } else if (!this.isPausedByModal) {
      // Advance hotel doors, elevators, and the Empire State crane BEFORE player movement
      // so moving vertical platforms, their colliders, and player/camera elevation lock to exact Frame-N height.
      if (
        !this.city.isBlueTunnelOnlyMode() &&
        !(this.city.isBlueExitRamping() && this.playerPos.y < -4.0)
      ) {
        this.city.updateHotelDoors(this.playerPos, delta, elapsed);
      }

      // Smooth damped camera look
      this.yaw = THREE.MathUtils.damp(this.yaw, this.targetYaw, 18, delta);
      this.pitch = THREE.MathUtils.damp(this.pitch, this.targetPitch, 18, delta);
      cameraYaw = this.yaw;
      cameraPitch = this.pitch;

      speed = this.resolveMovement(delta, elapsed);

      // Subtle head-bob when walking (suppressed inside small vehicles, telescope seat, and during ladder climb animation)
      const seatedInSmallVehicle = Boolean(
        this.ridingCar || this.ridingJeep || this.ridingTelescope || this.activeLadderClimb
      );
      if (speed > 0.4 && !seatedInSmallVehicle) {
        this.headBobPhase += delta * (speed * 1.45);
      }
      const bobY = speed > 0.4 && !seatedInSmallVehicle ? Math.sin(this.headBobPhase) * 0.042 : 0;
      const bobX = speed > 0.4 && !seatedInSmallVehicle ? Math.cos(this.headBobPhase * 0.5) * 0.02 : 0;

      // Slight extra floor height inside hotel lobbies (y = 0.18)
      this.camera.position.set(
        this.playerPos.x + bobX,
        this.playerPos.y + bobY,
        this.playerPos.z
      );

      // Stream city blocks incrementally around player within a per-frame CPU budget
      // (returns immediately in O(1) once all blocks and LODs for the current cell are ready)
      const curBx = Math.round(this.playerPos.x / GRID_STEP);
      const curBz = Math.round(this.playerPos.z / GRID_STEP);
      this.lastStreamBx = curBx;
      this.lastStreamBz = curBz;
      this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z, 5.5, this.playerPos.y);
    } else {
      if (
        !this.city.isBlueTunnelOnlyMode() &&
        !(this.city.isBlueExitRamping() && this.playerPos.y < -4.0)
      ) {
        this.city.updateHotelDoors(this.playerPos, delta, elapsed);
      }
      const pausedHotelInfo = this.city.getHotelLocationInfo(
        this.playerPos.x,
        this.playerPos.y,
        this.playerPos.z
      );
      const pausedOnCrane = this.city.isOnEmpireCrane(
        this.playerPos.x,
        this.playerPos.y,
        this.playerPos.z
      );
      if (pausedHotelInfo?.inElevator || pausedOnCrane) {
        const groundY = this.city.getGroundHeightAt(
          this.playerPos.x,
          this.playerPos.z,
          this.playerPos.y - 1.72
        );
        this.playerPos.y = groundY + 1.72;
        this.camera.position.y = this.playerPos.y;
      }
    }

    _euler.set(cameraPitch, cameraYaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(_euler);

    // Match gentle rigid-body rocking, centrifugal banking, lateral sway, and brake-slippage shudder when riding inside a rail vehicle
    // (Car and truck riders are rigidly locked to exact Frame-N bodyPivot.matrixWorld right after drivingCars/drivingTrucks.update)
    if (this.isExploring && this.ridingStreetcar) {
      const st = this.streetcars.getStreetcarStateById(
        this.ridingStreetcar.routeIdx,
        this.ridingStreetcar.trackDir,
        this.ridingStreetcar.carId,
        elapsed,
        this.ridingStreetcarScratch,
        Boolean(this.ridingStreetcar.isTrailer)
      );
      if (st) {
        const relLat = this.ridingStreetcar.relLat;
        if (Math.abs(st.rollRad) > 1e-6) {
          const hPivot = this.camera.position.y - st.centerY;
          const cosR = Math.cos(st.rollRad);
          const sinR = Math.sin(st.rollRad);
          const dLat = relLat * (cosR - 1) + hPivot * sinR;
          const dY = hPivot * (cosR - 1) - relLat * sinR;
          this.camera.position.x += dLat * st.sideX;
          this.camera.position.y += dY;
          this.camera.position.z += dLat * st.sideZ;
          _trainRollAxis.set(st.fwdX, 0, st.fwdZ);
          _trainRollQuat.setFromAxisAngle(_trainRollAxis, st.rollRad);
          this.camera.quaternion.premultiply(_trainRollQuat);
        }
        if (Math.abs(st.pitchRad) > 1e-6) {
          _trainRollAxis.set(st.sideX, 0, st.sideZ);
          _trainRollQuat.setFromAxisAngle(_trainRollAxis, st.pitchRad);
          this.camera.quaternion.premultiply(_trainRollQuat);
        }
        if (Math.abs(st.shudderY) > 1e-6) {
          this.camera.position.y += st.shudderY;
        }
      }
    } else if (this.isExploring && this.ridingTrain) {
      const st = this.subwayTrains.getLocalTrainStateById(
        this.ridingTrain.lineType,
        this.ridingTrain.lineZ,
        this.ridingTrain.track,
        this.ridingTrain.trainId,
        elapsed,
        this.ridingTrainScratch
      );
      if (st.lineType === 'mono') {
        const relAlong = this.ridingTrain.monoRelAlong ?? 0;
        const relLat = this.ridingTrain.monoRelLat ?? 0;
        const frame = this.evalMonoRiderFrame(st.q ?? 0, relAlong, relLat, st.speedNorm);
        const carRoll = evalMonoCarRockAtLocalX(
          elapsed,
          st.speedNorm,
          st.phaseSeed,
          st.brakeRollRad,
          relAlong
        );
        const totalRoll = frame.bankRad + carRoll;
        if (Math.abs(totalRoll) > 1e-6) {
          const hPivot = this.camera.position.y - (st.floorY + st.pivotYOffset);
          const cosR = Math.cos(totalRoll);
          const sinR = Math.sin(totalRoll);
          const dLat = relLat * (cosR - 1) + hPivot * sinR;
          const dY = hPivot * (cosR - 1) - relLat * sinR;
          this.camera.position.x += dLat * frame.rightX;
          this.camera.position.y += dY;
          this.camera.position.z += dLat * frame.rightZ;
          _trainRollAxis.set(frame.fwdX, 0, frame.fwdZ);
          _trainRollQuat.setFromAxisAngle(_trainRollAxis, totalRoll);
          this.camera.quaternion.premultiply(_trainRollQuat);
        }
        if (Math.abs(st.shudderAlong) > 1e-6 || Math.abs(st.shudderY) > 1e-6) {
          this.camera.position.x += st.shudderAlong * frame.fwdX;
          this.camera.position.y += st.shudderY;
          this.camera.position.z += st.shudderAlong * frame.fwdZ;
        }
        if (Math.abs(st.shudderPitchRad) > 1e-6) {
          _trainRollAxis.set(frame.rightX, 0, frame.rightZ);
          _trainRollQuat.setFromAxisAngle(_trainRollAxis, -st.shudderPitchRad);
          this.camera.quaternion.premultiply(_trainRollQuat);
        }
      } else if (st.lineType === 'diag') {
        const relAlong = this.ridingTrain.redRelAlong ?? 0;
        const relLat = this.ridingTrain.redRelLat ?? 0;
        const frame = this.evalRedRiderFrame(st.q ?? 0, relAlong, relLat);
        const carRock = evalSubwayCarRockAtLocalX(
          elapsed,
          st.speedNorm,
          st.phaseSeed,
          st.brakeRollRad,
          relAlong,
          this.ridingCarRockScratch
        );
        const carRoll = carRock.rollRad;
        const carLat = carRock.lateralOffset;
        if (Math.abs(carRoll) > 1e-6 || Math.abs(carLat) > 1e-6) {
          const riderFloorY = evalRedTrackFloorY((st.q ?? 0) + relAlong);
          const hPivot = this.camera.position.y - (riderFloorY + st.pivotYOffset);
          const cosR = Math.cos(carRoll);
          const sinR = Math.sin(carRoll);
          const dLat = relLat * (cosR - 1) + hPivot * sinR + carLat;
          const dY = hPivot * (cosR - 1) - relLat * sinR;
          this.camera.position.x += dLat * frame.rightX;
          this.camera.position.y += dY;
          this.camera.position.z += dLat * frame.rightZ;
          if (Math.abs(carRoll) > 1e-6) {
            _trainRollAxis.set(frame.fwdX, 0, frame.fwdZ);
            _trainRollQuat.setFromAxisAngle(_trainRollAxis, carRoll);
            this.camera.quaternion.premultiply(_trainRollQuat);
          }
        }
        if (Math.abs(st.shudderAlong) > 1e-6 || Math.abs(st.shudderY) > 1e-6) {
          this.camera.position.x += st.shudderAlong * frame.fwdX;
          this.camera.position.y += st.shudderY;
          this.camera.position.z += st.shudderAlong * frame.fwdZ;
        }
        if (Math.abs(st.shudderPitchRad) > 1e-6) {
          _trainRollAxis.set(frame.rightX, 0, frame.rightZ);
          _trainRollQuat.setFromAxisAngle(_trainRollAxis, -st.shudderPitchRad);
          this.camera.quaternion.premultiply(_trainRollQuat);
        }
      } else if (st.lineType === 'blue') {
        const relAlong = this.ridingTrain.blueRelAlong ?? 0;
        const relLat = this.ridingTrain.blueRelLat ?? 0;
        const frame = this.evalBlueRiderFrame(st.track, st.q ?? 0, relAlong, relLat);
        const carRock = evalSubwayCarRockAtLocalX(
          elapsed,
          st.speedNorm,
          st.phaseSeed,
          st.brakeRollRad,
          relAlong,
          this.ridingCarRockScratch
        );
        const carRoll = carRock.rollRad;
        const carLat = carRock.lateralOffset;
        if (Math.abs(carRoll) > 1e-6 || Math.abs(carLat) > 1e-6) {
          const hPivot = this.camera.position.y - (BLUE_FLOOR_Y + st.pivotYOffset);
          const cosR = Math.cos(carRoll);
          const sinR = Math.sin(carRoll);
          const dLat = relLat * (cosR - 1) + hPivot * sinR + carLat;
          const dY = hPivot * (cosR - 1) - relLat * sinR;
          this.camera.position.x += dLat * frame.rightX;
          this.camera.position.y += dY;
          this.camera.position.z += dLat * frame.rightZ;
          if (Math.abs(carRoll) > 1e-6) {
            _trainRollAxis.set(frame.fwdX, 0, frame.fwdZ);
            _trainRollQuat.setFromAxisAngle(_trainRollAxis, carRoll);
            this.camera.quaternion.premultiply(_trainRollQuat);
          }
        }
      } else if (st.lineType === 'yard') {
        const relAlong = this.ridingTrain.yardRelAlong ?? 0;
        const relLat = this.ridingTrain.yardRelLat ?? 0;
        if (
          this.subwayTrains.evalYardRiderFrame(
            this.ridingTrain.trainId,
            relAlong,
            relLat,
            this.yardRiderFrameScratch
          )
        ) {
          const frame = this.yardRiderFrameScratch;
          if (
            st.speedNorm > 0.001 ||
            Math.abs(st.brakeRollRad) > 1e-6 ||
            Math.abs(st.shudderAlong) > 1e-6 ||
            Math.abs(st.shudderY) > 1e-6 ||
            Math.abs(st.shudderPitchRad) > 1e-6
          ) {
            const carRock = evalSubwayCarRockAtLocalX(
              elapsed,
              st.speedNorm,
              st.phaseSeed,
              st.brakeRollRad,
              relAlong,
              this.ridingCarRockScratch
            );
            const carRoll = carRock.rollRad * st.dirSign;
            const carLat = carRock.lateralOffset * st.dirSign;
            if (Math.abs(carRoll) > 1e-6 || Math.abs(carLat) > 1e-6) {
              const hPivot = this.camera.position.y - (frame.y + st.pivotYOffset);
              const cosR = Math.cos(carRoll);
              const sinR = Math.sin(carRoll);
              const dLat = relLat * (cosR - 1) + hPivot * sinR + carLat;
              const dY = hPivot * (cosR - 1) - relLat * sinR;
              this.camera.position.x += dLat * frame.rightX;
              this.camera.position.y += dY;
              this.camera.position.z += dLat * frame.rightZ;
              if (Math.abs(carRoll) > 1e-6) {
                _trainRollAxis.set(frame.fwdX, 0, frame.fwdZ);
                _trainRollQuat.setFromAxisAngle(_trainRollAxis, carRoll);
                this.camera.quaternion.premultiply(_trainRollQuat);
              }
            }
            if (Math.abs(st.shudderAlong) > 1e-6 || Math.abs(st.shudderY) > 1e-6) {
              this.camera.position.x += st.shudderAlong * frame.fwdX;
              this.camera.position.y += st.shudderY;
              this.camera.position.z += st.shudderAlong * frame.fwdZ;
            }
            if (Math.abs(st.shudderPitchRad) > 1e-6) {
              _trainRollAxis.set(frame.rightX, 0, frame.rightZ);
              _trainRollQuat.setFromAxisAngle(_trainRollAxis, -st.shudderPitchRad);
              this.camera.quaternion.premultiply(_trainRollQuat);
            }
          }
          if (Math.abs(frame.pitch) > 1e-6) {
            _trainRollAxis.set(frame.rightX, 0, frame.rightZ);
            _trainRollQuat.setFromAxisAngle(_trainRollAxis, frame.pitch);
            this.camera.quaternion.premultiply(_trainRollQuat);
          }
        }
      } else if (
        st.speedNorm > 0.001 ||
        Math.abs(st.brakeRollRad) > 1e-6 ||
        Math.abs(st.shudderAlong) > 1e-6 ||
        Math.abs(st.shudderY) > 1e-6 ||
        Math.abs(st.shudderPitchRad) > 1e-6
      ) {
        const ewDip =
          st.lineType === 'ew'
            ? evalGreenRiverTunnelDip(this.camera.position.x, Math.round(st.lineZ / GRID_STEP))
            : null;
        const relDx = this.camera.position.x - st.worldX;
        const relDz = this.camera.position.z - st.worldZ;
        const relAlong = relDx * st.fwdX + relDz * st.fwdZ;
        const relLat = relDx * st.sideX + relDz * st.sideZ;
        const carRock = evalSubwayCarRockAtLocalX(
          elapsed,
          st.speedNorm,
          st.phaseSeed,
          st.brakeRollRad,
          relAlong * st.dirSign,
          this.ridingCarRockScratch
        );
        const carRoll = carRock.rollRad;
        const carLat = carRock.lateralOffset;
        if (Math.abs(carRoll) > 1e-6 || Math.abs(carLat) > 1e-6) {
          const floorYAtCam = ewDip ? SUBWAY_TRAIN_FLOOR_WORLD_Y + ewDip.dipY : st.floorY;
          const hPivot = this.camera.position.y - (floorYAtCam + st.pivotYOffset);
          const cosR = Math.cos(carRoll);
          const sinR = Math.sin(carRoll);
          const dLat = relLat * (cosR - 1) + hPivot * sinR + carLat;
          const dY = hPivot * (cosR - 1) - relLat * sinR;
          this.camera.position.x += dLat * st.sideX;
          this.camera.position.y += dY;
          this.camera.position.z += dLat * st.sideZ;
          if (Math.abs(carRoll) > 1e-6) {
            _trainRollAxis.set(st.fwdX, 0, st.fwdZ);
            _trainRollQuat.setFromAxisAngle(_trainRollAxis, carRoll);
            this.camera.quaternion.premultiply(_trainRollQuat);
          }
        }
        if (Math.abs(st.shudderAlong) > 1e-6 || Math.abs(st.shudderY) > 1e-6) {
          const alongWorld = st.shudderAlong * st.dirSign;
          this.camera.position.x += alongWorld * st.fwdX;
          this.camera.position.y += st.shudderY;
          this.camera.position.z += alongWorld * st.fwdZ;
        }
        if (Math.abs(st.shudderPitchRad) > 1e-6) {
          _trainRollAxis.set(st.sideX * st.dirSign, 0, st.sideZ * st.dirSign);
          _trainRollQuat.setFromAxisAngle(_trainRollAxis, -st.shudderPitchRad);
          this.camera.quaternion.premultiply(_trainRollQuat);
        }
        if (ewDip && Math.abs(ewDip.slopeX) > 1e-6) {
          _trainRollAxis.set(0, 0, 1);
          _trainRollQuat.setFromAxisAngle(_trainRollAxis, Math.atan(ewDip.slopeX));
          this.camera.quaternion.premultiply(_trainRollQuat);
        }
      }
    }

    this.camera.updateMatrixWorld();

    // Build camera view frustum once per frame & cull out-of-view / buried blocks
    _projScreenMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    _frustum.setFromProjectionMatrix(_projScreenMatrix);
    this.city.cullBlocks(_frustum, this.playerPos, elapsed, this.camera.position);
    const closedHotelKey = this.city.getActiveClosedHotelKey();
    const isolatedInClosedHotel = closedHotelKey !== null;
    const blueTunnelOnly =
      !isolatedInClosedHotel && !this.wireframeMode && this.city.isBlueTunnelOnlyMode();
    const isolatedInBlueTunnel =
      blueTunnelOnly ||
      (!isolatedInClosedHotel &&
        !this.wireframeMode &&
        this.city.isBlueExitRamping() &&
        this.playerPos.y < -4.0);
    const hideSurfaceGroups = isolatedInClosedHotel || isolatedInBlueTunnel;
    this.moonSky.group.visible = !hideSurfaceGroups;
    this.zeppelins.group.visible = !hideSurfaceGroups;
    this.spruceGoose.setRenderEnabled(!hideSurfaceGroups);
    this.subwayTrains.group.visible = !isolatedInClosedHotel;
    this.streetcars.group.visible = !hideSurfaceGroups;
    this.drivingTrucks.group.visible = !hideSurfaceGroups;
    this.drivingCars.group.visible = !hideSurfaceGroups;
    this.dustPoints.visible = !isolatedInClosedHotel;
    if (!isolatedInBlueTunnel) {
      this.city.updateGreenYardSignals(this.subwayTrains.getGreenYardSimulation());
    }

    if (this.isExploring && !this.isPausedByModal) {
      this.updateRaycasting();
    }

    const bobY = this.isExploring && !this.isPausedByModal && speed > 0.4 ? Math.sin(this.headBobPhase) * 0.042 : 0;
    const bobX = this.isExploring && !this.isPausedByModal && speed > 0.4 ? Math.cos(this.headBobPhase * 0.5) * 0.02 : 0;

    const playerOpenAirFactor =
      this.ridingAirship || this.ridingSpruceGoose
        ? 1.0
        : isolatedInBlueTunnel
          ? 0.0
          : this.city.getOpenAirFactor(this.playerPos.x, this.playerPos.y, this.playerPos.z);

    // Update Hughes H-4 Hercules ("Spruce Goose") before camera lock so Frame-N matrixWorld has zero jitter
    const spruceStatus = isolatedInBlueTunnel
      ? SILENT_SPRUCE_STATUS
      : this.spruceGoose.update(
          elapsed,
          delta,
          this.playerPos,
          this.ridingSpruceGoose,
          this.shadowVolumesOn
        );
    if (!isolatedInBlueTunnel) {
      this.spruceGoose.getWorldPosition(this.spruceGooseWorldPosScratch);
    }

    if (this.ridingSpruceGoose) {
      const currYaw = this.spruceGoose.getYaw();
      const deltaYaw = Math.atan2(
        Math.sin(currYaw - this.prevSpruceGooseYaw),
        Math.cos(currYaw - this.prevSpruceGooseYaw)
      );
      this.prevSpruceGooseYaw = currYaw;
      this.yaw += deltaYaw;
      this.targetYaw += deltaYaw;

      this.spruceGoose.computeEyeWorld(this.spruceGooseLocalPos, 0, 0, this.playerPos);
      this.spruceGoose.computeEyeWorld(
        this.spruceGooseLocalPos,
        bobX,
        bobY,
        this.camera.position
      );
      _euler.set(this.pitch, this.yaw, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(_euler);
      this.spruceGoose.getTiltQuaternion(this.spruceGooseTiltQuat);
      this.camera.quaternion.premultiply(this.spruceGooseTiltQuat);
      this.camera.updateMatrixWorld();
      _projScreenMatrix.multiplyMatrices(
        this.camera.projectionMatrix,
        this.camera.matrixWorldInverse
      );
      _frustum.setFromProjectionMatrix(_projScreenMatrix);
      // Use 30-block low-LOD flying mode only at Spruce Goose flight altitudes (above low airship gondola height)
      const spruceHighAltitude = this.flightLodActive
        ? spruceStatus.altitudeM > 45.0
        : spruceStatus.altitudeM > 52.0;
      this.setFlightLodActive(spruceHighAltitude);
      if (this.flightLodActive) {
        this.city.updateFlightLod(this.playerPos.x, this.playerPos.z);
      } else {
        this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
        this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
        this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z, 5.5);
      }
      this.city.cullBlocks(_frustum, this.playerPos, elapsed, this.camera.position);
      this.mats.updateDistanceFade(this.camera.position.x, this.camera.position.z);
    }

    // Update overhead Zeppelins first when aboard so camera locks to exact frame-N matrixWorld (zero jitter)
    const zeppStatus = isolatedInBlueTunnel
      ? SILENT_ZEPP_STATUS
      : this.zeppelins.update(
          elapsed,
          delta,
          this.playerPos,
          _frustum,
          this.city.getSkyObstacles(),
          this.city.getOpenPlazas(),
          this.ridingAirship,
          this.shadowVolumesOn,
          undefined,
          playerOpenAirFactor
        );
    if (this.ridingAirship) {
      const currYaw = this.zeppelins.getFlagshipYaw();
      const deltaYaw = Math.atan2(
        Math.sin(currYaw - this.prevFlagshipYaw),
        Math.cos(currYaw - this.prevFlagshipYaw)
      );
      this.prevFlagshipYaw = currYaw;
      this.yaw += deltaYaw;
      this.targetYaw += deltaYaw;

      this.zeppelins.computeFlagshipEyeWorld(this.airshipLocalPos, 0, 0, this.playerPos);
      this.zeppelins.computeFlagshipEyeWorld(
        this.airshipLocalPos,
        bobX,
        bobY,
        this.camera.position
      );
      _euler.set(this.pitch, this.yaw, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(_euler);
      this.camera.updateMatrixWorld();
      _projScreenMatrix.multiplyMatrices(
        this.camera.projectionMatrix,
        this.camera.matrixWorldInverse
      );
      _frustum.setFromProjectionMatrix(_projScreenMatrix);
      if (this.flightLodActive) {
        this.setFlightLodActive(false);
      }
      this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
      this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
      this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z, 5.5);
      this.city.cullBlocks(_frustum, this.playerPos, elapsed, this.camera.position);
      this.mats.updateDistanceFade(this.camera.position.x, this.camera.position.z);
    } else if (!this.ridingSpruceGoose && this.flightLodActive) {
      this.setFlightLodActive(false);
    }

    // Update handheld flashlight position (offset lower-left as if held in hand) & aim
    _forward.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    _right.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
    _up.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();

    const handBob = speed > 0.4 ? THREE.MathUtils.clamp(speed / 6.5, 0, 1) * 0.015 : 0;
    const swayX = Math.sin(this.headBobPhase * 0.5) * handBob;
    const swayY = Math.abs(Math.cos(this.headBobPhase)) * handBob;

    _handPos
      .copy(this.camera.position)
      .addScaledVector(_right, -0.34 + swayX)
      .addScaledVector(_up, -0.30 + swayY)
      .addScaledVector(_forward, 0.26);
    _handTarget.copy(this.camera.position).addScaledVector(_forward, 16);
    _handDir.subVectors(_handTarget, _handPos).normalize();

    this.flashlight.position.copy(_handPos);
    this.flashlightTarget.position.copy(_handTarget);

    const targetFlashlightOn = this.isExploring && this.flashlightOn ? 1 : 0;
    this.flashlightLevel = THREE.MathUtils.damp(
      this.flashlightLevel,
      targetFlashlightOn,
      16,
      delta
    );
    if (targetFlashlightOn === 0 && this.flashlightLevel < 0.002) {
      this.flashlightLevel = 0;
    }

    if (this.shadowVolumesOn && !this.wireframeMode) {
      this.flashlight.intensity = 0;
      this.playerFlashlightData.origin.copy(_handPos);
      this.playerFlashlightData.direction.copy(_handDir);
      this.playerFlashlightData.intensity = this.flashlightLevel * 0.21;
      this.playerFlashlightData.isUnderground =
        playerOpenAirFactor < 0.5 && this.playerPos.y < -1.8;
    } else {
      this.flashlight.intensity = this.flashlightLevel * 13;
      this.playerFlashlightData.intensity = 0;
    }

    // Anchor moonlight directional key light to snapped world grid along exact moon vector
    const snapX = Math.round(this.playerPos.x / 20) * 20;
    const snapZ = Math.round(this.playerPos.z / 20) * 20;
    this.keyLight.position.set(
      snapX + KEY_LIGHT_DIR.x * 110,
      KEY_LIGHT_DIR.y * 110,
      snapZ + KEY_LIGHT_DIR.z * 110
    );
    this.keyLight.target.position.set(snapX, 0, snapZ);

    // Assign pooled PointLights to closest frustum-visible flickering anchors
    this.updateLightPool(elapsed, delta);
    this.mats.updateFountainWater(elapsed);
    if (!isolatedInBlueTunnel) {
      this.mats.updateOceanWater(elapsed);
    }
    this.mats.updateDistanceFade(this.camera.position.x, this.camera.position.z);

    // Update underground Subway Trains & spatial audio (hide monorails when player is inside a hotel)
    const insideHotel =
      !this.wireframeMode &&
      !isolatedInBlueTunnel &&
      this.city.isInsideHotelAt(this.playerPos.x, this.playerPos.y, this.playerPos.z);
    const disableSurfaceLights =
      isDaytimePreset(this.currentPreset) || this.sunAmount >= 0.45;
    const trainStatus = this.subwayTrains.update(
      elapsed,
      this.playerPos,
      this.yaw,
      _frustum,
      this.city.getActiveSubwayZones(),
      {
        hideMonorails: insideHotel || isolatedInBlueTunnel,
        disableSurfaceHeadlights: disableSurfaceLights,
        isOpenAirAt: this.city.isOpenAirAt,
        blueOnly: blueTunnelOnly,
      }
    );
    const skiChaletSys = this.city.getSkiChaletSystem();
    let streetcarStatus = SILENT_STREETCAR_STATUS;
    let truckStatus = SILENT_TRUCK_STATUS;
    let carStatus = SILENT_CAR_STATUS;
    if (isolatedInBlueTunnel) {
      this.westRail.group.visible = false;
    } else {
      streetcarStatus = this.streetcars.update(
        elapsed,
        this.playerPos,
        this.yaw,
        _frustum,
        { hideForHotel: insideHotel }
      );
      this.westRail.group.visible = !insideHotel;
      if (!insideHotel) {
        this.westRail.update(elapsed, this.playerPos, _frustum, disableSurfaceLights);
      }
      const surfaceLandmarkVisible =
        !insideHotel && (playerOpenAirFactor > 0.05 || this.playerPos.y >= -2.4);
      skiChaletSys.update(
        delta,
        elapsed,
        this.playerPos,
        _frustum,
        surfaceLandmarkVisible,
        this.overcastAmount
      );
      this.city
        .getSalvageMarketSystem()
        .update(delta, elapsed, this.playerPos, surfaceLandmarkVisible);
      this.city
        .getScienceInstallationSystem()
        .update(delta, elapsed, this.playerPos, surfaceLandmarkVisible);
      this.streetcars.getActiveVehicleObstacles(this.vehicleObstacleScratch);
      this.city.getNearbyParkedCarObstacles(
        this.playerPos.x,
        this.playerPos.z,
        260,
        this.vehicleObstacleScratch
      );
      const sharedObsCount = this.vehicleObstacleScratch.length;
      this.drivingCars.getActiveVehicleObstacles(this.vehicleObstacleScratch);
      truckStatus = this.drivingTrucks.update(
        delta,
        elapsed,
        this.playerPos,
        this.yaw,
        _frustum,
        this.vehicleObstacleScratch,
        { hideForHotel: insideHotel }
      );
      this.carObstacleScratch.length = 0;
      for (let i = 0; i < sharedObsCount; i++) {
        this.carObstacleScratch.push(this.vehicleObstacleScratch[i]);
      }
      this.drivingTrucks.getActiveVehicleObstacles(this.carObstacleScratch);
      carStatus = this.drivingCars.update(
        delta,
        elapsed,
        this.playerPos,
        this.yaw,
        _frustum,
        this.carObstacleScratch,
        { hideForHotel: insideHotel }
      );
      this.scienceJeep.update(
        delta,
        elapsed,
        this.playerPos,
        this.ridingJeep ? this.ridingJeep.jeepId : null,
        insideHotel
      );
    }

    // Smoothly blend sky starfield reveal & optical eyepiece FOV when riding the observatory telescope
    this.telescopeModeBlend = THREE.MathUtils.damp(
      this.telescopeModeBlend,
      this.ridingTelescope ? 1 : 0,
      4.5,
      delta
    );
    const targetZoomNorm =
      this.ridingTelescope && this.telescopeEyepiece
        ? THREE.MathUtils.clamp((36 - this.telescopeEyepieceFov) / 30, 0.28, 1.0)
        : this.ridingTelescope
          ? 0.22
          : 0;
    this.telescopeZoomBlend = THREE.MathUtils.damp(
      this.telescopeZoomBlend,
      targetZoomNorm,
      6.0,
      delta
    );
    const desiredFov = this.ridingTelescope && this.telescopeEyepiece ? this.telescopeEyepieceFov : 64;
    this.telescopeCurrentFov = THREE.MathUtils.damp(this.telescopeCurrentFov, desiredFov, 9.5, delta);
    if (Math.abs(this.camera.fov - this.telescopeCurrentFov) > 0.01) {
      this.camera.fov = this.telescopeCurrentFov;
      this.camera.updateProjectionMatrix();
    }
    if (!this.ridingTelescope) {
      this.audio.updateTelescopeMotor(0);
    }

    // Lock player position, camera, frustum & flashlight to exact Frame-N vehicle bodyPivot.matrixWorld (zero 1-frame lag or relative cabin jitter!)
    if (
      this.isExploring &&
      (this.ridingTelescope ||
        this.ridingJeep ||
        this.ridingCar ||
        this.ridingTruck ||
        this.ridingCableCar)
    ) {
      let lockedVehicle = false;
      if (this.ridingTelescope) {
        const scienceSys = this.city.getScienceInstallationSystem();
        const st = scienceSys.getTelescopeState(this.telescopeStateScratch);
        if (this.telescopeEyepiece) {
          scienceSys.computeTelescopeEyepieceWorld(this.playerPos);
          this.camera.position.copy(this.playerPos);
          const optYaw = st.azimuth + Math.PI;
          this.yaw = optYaw;
          this.targetYaw = optYaw;
          this.pitch = st.altitude;
          this.targetPitch = st.altitude;
          _euler.set(st.altitude, optYaw, 0, 'YXZ');
          this.camera.quaternion.setFromEuler(_euler);
        } else {
          scienceSys.computeTelescopeSeatEyeWorld(this.playerPos);
          this.camera.position.copy(this.playerPos);
          _euler.set(this.pitch, this.yaw, 0, 'YXZ');
          this.camera.quaternion.setFromEuler(_euler);
        }
        lockedVehicle = true;
      } else if (this.ridingJeep) {
        const st = this.scienceJeep.getRiderState(this.ridingJeepScratch, this.ridingJeep.jeepId);
        const deltaYaw = Math.atan2(
          Math.sin(st.yaw - this.ridingJeep.lastYaw),
          Math.cos(st.yaw - this.ridingJeep.lastYaw)
        );
        this.ridingJeep.lastYaw = st.yaw;
        this.yaw += deltaYaw;
        this.targetYaw += deltaYaw;
        this.scienceJeep.computeRiderEyeWorld(
          this.ridingJeep.relLat,
          this.playerPos,
          this.ridingJeep.jeepId
        );
        this.camera.position.copy(this.playerPos);
        _euler.set(this.pitch, this.yaw, 0, 'YXZ');
        this.camera.quaternion.setFromEuler(_euler);
        if (this.scienceJeep.getBodyTiltQuaternion(_trainRollQuat, this.ridingJeep.jeepId)) {
          this.camera.quaternion.premultiply(_trainRollQuat);
        }
        lockedVehicle = true;
      } else if (this.ridingCar) {
        const st = this.drivingCars.getCarRiderStateById(
          this.ridingCar.carId,
          this.ridingCarScratch
        );
        if (st) {
          const deltaYaw = Math.atan2(
            Math.sin(st.yaw - this.ridingCar.lastYaw),
            Math.cos(st.yaw - this.ridingCar.lastYaw)
          );
          this.ridingCar.lastYaw = st.yaw;
          this.yaw += deltaYaw;
          this.targetYaw += deltaYaw;
          this.drivingCars.computeCarSeatEyeWorld(
            this.ridingCar.carId,
            this.ridingCar.relLat,
            this.playerPos
          );
          this.camera.position.copy(this.playerPos);
          _euler.set(this.pitch, this.yaw, 0, 'YXZ');
          this.camera.quaternion.setFromEuler(_euler);
          if (this.drivingCars.getCarBodyTiltQuaternion(this.ridingCar.carId, _trainRollQuat)) {
            this.camera.quaternion.premultiply(_trainRollQuat);
          }
          lockedVehicle = true;
        } else {
          this.ridingCar = null;
        }
      } else if (this.ridingTruck) {
        const st = this.drivingTrucks.getTruckRiderStateById(
          this.ridingTruck.truckId,
          this.ridingTruckScratch
        );
        if (st) {
          const deltaYaw = Math.atan2(
            Math.sin(st.yaw - this.ridingTruck.lastYaw),
            Math.cos(st.yaw - this.ridingTruck.lastYaw)
          );
          this.ridingTruck.lastYaw = st.yaw;
          this.yaw += deltaYaw;
          this.targetYaw += deltaYaw;
          this.drivingTrucks.computeTruckBedEyeWorld(
            this.ridingTruck.truckId,
            this.ridingTruck.relAlong,
            this.ridingTruck.relLat,
            this.playerPos
          );
          this.camera.position.set(
            this.playerPos.x + bobX,
            this.playerPos.y + bobY,
            this.playerPos.z
          );
          _euler.set(this.pitch, this.yaw, 0, 'YXZ');
          this.camera.quaternion.setFromEuler(_euler);
          if (
            this.drivingTrucks.getTruckBodyTiltQuaternion(
              this.ridingTruck.truckId,
              _trainRollQuat
            )
          ) {
            this.camera.quaternion.premultiply(_trainRollQuat);
          }
          lockedVehicle = true;
        } else {
          this.ridingTruck = null;
        }
      } else if (this.ridingCableCar) {
        if (skiChaletSys.getCarRiderState(this.ridingCableCar.carIdx, this.ridingCableCarScratch)) {
          const cc = this.ridingCableCarScratch;
          const deltaYaw = Math.atan2(
            Math.sin(cc.yaw - this.ridingCableCar.lastYaw),
            Math.cos(cc.yaw - this.ridingCableCar.lastYaw)
          );
          this.ridingCableCar.lastYaw = cc.yaw;
          this.yaw += deltaYaw;
          this.targetYaw += deltaYaw;
          skiChaletSys.computeRiderEyeWorld(
            this.ridingCableCar.carIdx,
            this.ridingCableCar.relAlong,
            this.ridingCableCar.relLat,
            this.playerPos
          );
          this.camera.position.set(
            this.playerPos.x + bobX * 0.4,
            this.playerPos.y + bobY * 0.4,
            this.playerPos.z
          );
          _euler.set(this.pitch, this.yaw, 0, 'YXZ');
          this.camera.quaternion.setFromEuler(_euler);
          if (skiChaletSys.getCarTiltQuaternion(this.ridingCableCar.carIdx, _trainRollQuat)) {
            this.camera.quaternion.premultiply(_trainRollQuat);
          }
          lockedVehicle = true;
        } else {
          this.ridingCableCar = null;
        }
      }

      if (lockedVehicle) {
        this.camera.updateMatrixWorld();
        _projScreenMatrix.multiplyMatrices(
          this.camera.projectionMatrix,
          this.camera.matrixWorldInverse
        );
        _frustum.setFromProjectionMatrix(_projScreenMatrix);

        // Keep handheld flashlight locked to Frame-N camera as well
        _forward.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        _right.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
        _up.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
        _handPos
          .copy(this.camera.position)
          .addScaledVector(_right, -0.34 + swayX)
          .addScaledVector(_up, -0.30 + swayY)
          .addScaledVector(_forward, 0.26);
        _handTarget.copy(this.camera.position).addScaledVector(_forward, 16);
        _handDir.subVectors(_handTarget, _handPos).normalize();
        this.flashlight.position.copy(_handPos);
        this.flashlightTarget.position.copy(_handTarget);
        if (this.shadowVolumesOn) {
          this.playerFlashlightData.origin.copy(_handPos);
          this.playerFlashlightData.direction.copy(_handDir);
        }

        this.lastStreamBx = Math.round(this.playerPos.x / GRID_STEP);
        this.lastStreamBz = Math.round(this.playerPos.z / GRID_STEP);
        this.city.updateAroundPlayer(this.playerPos.x, this.playerPos.z, 5.5);
        this.city.cullBlocks(_frustum, this.playerPos, elapsed, this.camera.position);
        this.mats.updateDistanceFade(this.camera.position.x, this.camera.position.z);
      }
    }

    const peopleShatter = this.city.getPeopleShatterSystem();
    peopleShatter.group.visible = !insideHotel && !isolatedInBlueTunnel;
    if (
      this.isExploring &&
      !this.wireframeMode &&
      !insideHotel &&
      !isolatedInBlueTunnel &&
      !this.ridingAirship &&
      !this.ridingSpruceGoose &&
      !this.ridingTelescope &&
      !this.ridingTrain &&
      !this.ridingStreetcar &&
      !this.ridingWestRail &&
      !this.ridingCableCar &&
      !this.ridingIndustrialTrain &&
      !this.ridingCar &&
      !this.ridingTruck &&
      !this.ridingJeep
    ) {
      const impacts = peopleShatter.checkPlayerCollisions(
        this.playerPos.x,
        this.playerPos.y - 1.72,
        this.playerPos.z,
        this.velocity.x,
        this.velocity.z
      );
      if (impacts.length > 0) {
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        for (let i = 0; i < impacts.length; i++) {
          const ev = impacts[i];
          const dx = ev.worldX - this.playerPos.x;
          const dz = ev.worldZ - this.playerPos.z;
          const horiz = Math.hypot(dx, dz);
          const pan = horiz > 0.05 ? (dx * rightX + dz * rightZ) / horiz : 0;
          this.audio.playMannequinShatter(ev.impactSpeed, pan);
        }
      }
    }
    const allowColdPersonLodBuild =
      !this.city.didStreamHeavyWorkThisFrame() && !this.city.isBlueExitRamping();
    peopleShatter.updateLod(this.camera.position.x, this.camera.position.z, allowColdPersonLodBuild);
    peopleShatter.update(delta, this.city.getGroundHeightAt, this.city.getCollidersNear);

    const undergroundFactor = 1 - playerOpenAirFactor;
    const streetcarRumble = insideHotel ? 0 : streetcarStatus.rumbleIntensity;
    const useStreetcarTrainAudio =
      !insideHotel &&
      streetcarRumble >= trainStatus.trainIntensity * (playerOpenAirFactor >= 0.4 ? 0.65 : 1.35) &&
      streetcarRumble > 0.01;
    const mergedTrainIntensity = useStreetcarTrainAudio
      ? streetcarRumble
      : Math.max(
          trainStatus.trainIntensity,
          streetcarRumble * (playerOpenAirFactor >= 0.4 ? 0.85 : 0.4)
        );
    const mergedTrainPan = useStreetcarTrainAudio ? streetcarStatus.pan : trainStatus.pan;
    const mergedClack = useStreetcarTrainAudio
      ? streetcarStatus.clackIntensity
      : Math.max(trainStatus.clackIntensity, (insideHotel ? 0 : streetcarStatus.clackIntensity) * 0.6);
    const mergedIsElevated = useStreetcarTrainAudio ? true : trainStatus.isNearestElevated;

    const scCurveSqueal = insideHotel ? 0 : streetcarStatus.curveSqueal;
    const scCurveGrind = insideHotel ? 0 : streetcarStatus.curveGrind;
    const useStreetcarCurve = scCurveSqueal >= trainStatus.curveSqueal && scCurveSqueal > 0.01;
    const mergedCurveSqueal = Math.max(trainStatus.curveSqueal, scCurveSqueal);
    const mergedCurveGrind = Math.max(trainStatus.curveGrind, scCurveGrind);
    const mergedCurvePan = useStreetcarCurve ? streetcarStatus.curvePan : trainStatus.curvePan;
    const mergedCurvePitch = useStreetcarCurve ? 0.62 : trainStatus.curvePitchFactor;
    const mergedCurveElevated = useStreetcarCurve ? true : trainStatus.curveIsElevated;

    let pianoProximity = 0;
    let pianoPan = 0;
    if (
      !this.ridingAirship &&
      this.playerPos.y >= 2.0 &&
      Math.abs(this.playerPos.z - TITANIC_CENTER_Z) <= 65 &&
      Math.abs(this.playerPos.x - TITANIC_CENTER_X) <= 20
    ) {
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      let bestProx = 0;
      for (const p of TITANIC_PIANO_POSITIONS) {
        const dx = p.x - this.playerPos.x;
        const dy = p.y - this.playerPos.y;
        const dz = p.z - this.playerPos.z;
        const effDist = Math.hypot(dx, dy * 2.8, dz);
        const prox = Math.max(0, Math.min(1, 1 - Math.max(0, effDist - 2.4) / 14.5));
        if (prox > bestProx) {
          bestProx = prox;
          const horiz = Math.hypot(dx, dz);
          pianoPan =
            horiz > 0.25
              ? Math.max(-1, Math.min(1, (dx * rightX + dz * rightZ) / Math.max(horiz, 2.0)))
              : 0;
        }
      }
      pianoProximity = bestProx;
    }

    const churchOrgan = isolatedInBlueTunnel
      ? SILENT_CHURCH_ORGAN_STATUS
      : this.city.getChurchOrganAudioStatus(this.playerPos, this.yaw, elapsed);

    this.audio.updateSpatial(
      zeppStatus.elevationFactor,
      zeppStatus.pan,
      speed,
      delta,
      undergroundFactor,
      mergedTrainIntensity,
      mergedTrainPan,
      mergedClack,
      mergedIsElevated,
      mergedCurveSqueal,
      mergedCurveGrind,
      mergedCurvePan,
      mergedCurvePitch,
      mergedCurveElevated,
      pianoProximity,
      pianoPan,
      churchOrgan.proximity,
      churchOrgan.pan,
      churchOrgan.lightsOut,
      churchOrgan.insideChurch
    );
    const carEngWeighted = carStatus.engineIntensity * 0.72;
    const useCarEngine = carEngWeighted > truckStatus.engineIntensity;
    const useCarBrake = carStatus.brakeSqueal > truckStatus.brakeSqueal;
    this.audio.updateTruckAudio(
      insideHotel || isolatedInBlueTunnel
        ? 0
        : Math.max(truckStatus.engineIntensity, carEngWeighted),
      useCarEngine ? Math.min(1, carStatus.engineRpm * 1.15) : truckStatus.engineRpm,
      useCarEngine ? 0.05 : truckStatus.engineLurch,
      useCarEngine ? carStatus.enginePan : truckStatus.enginePan,
      insideHotel || isolatedInBlueTunnel
        ? 0
        : Math.max(truckStatus.brakeSqueal, carStatus.brakeSqueal),
      useCarBrake ? carStatus.brakePan : truckStatus.brakePan,
      undergroundFactor
    );
    const sgDx = spruceStatus.worldX - this.playerPos.x;
    const sgDy = spruceStatus.worldY - this.playerPos.y;
    const sgDz = spruceStatus.worldZ - this.playerPos.z;
    const sgDist = Math.hypot(sgDx, sgDy, sgDz);
    const sgProx = this.ridingSpruceGoose
      ? 1.0
      : THREE.MathUtils.clamp(1 - sgDist / 520.0, 0, 1);
    const sgPan =
      sgDist > 1
        ? THREE.MathUtils.clamp(
            (sgDx * _right.x + sgDz * _right.z) / Math.max(12, Math.hypot(sgDx, sgDz)),
            -1,
            1
          )
        : 0;
    this.audio.updateSpruceGooseAudio(
      isolatedInClosedHotel || isolatedInBlueTunnel ? 0 : sgProx,
      spruceStatus.engineRpm,
      spruceStatus.powerLoad,
      spruceStatus.waterSplash,
      sgPan,
      this.ridingSpruceGoose,
      undergroundFactor
    );

    // Update world-space wind-drifting & subway-draft dust motes wrapped around player
    const gustWave =
      0.5 + 0.5 * Math.sin(elapsed * 0.24 + Math.sin(elapsed * 0.09) * 1.35);
    const gustStrength = Math.pow(gustWave, 2.2);
    const windAngle =
      0.42 + Math.sin(elapsed * 0.07) * 0.52 + Math.cos(elapsed * 0.13) * 0.24;
    const windSpeed = 0.14 + gustStrength * 0.78;
    const windVx = Math.cos(windAngle) * windSpeed;
    const windVy = 0.02 + Math.sin(elapsed * 0.29) * 0.05 + gustStrength * 0.04;
    const windVz = Math.sin(windAngle) * windSpeed;
    const trainWinds = this.subwayTrains.getActiveTrainWinds();

    if (!isolatedInClosedHotel) {
      const dustCenter = this.isExploring ? this.playerPos : this.camera.position;
      const cx = dustCenter.x;
      const cy = dustCenter.y;
      const cz = dustCenter.z;
      const posAttr = this.dustPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        let px =
          cx +
          ((((this.dustBaseOffsets[i * 3] - cx + DUST_HALF_X) % DUST_SPAN_X) + DUST_SPAN_X) %
            DUST_SPAN_X) -
          DUST_HALF_X;
        let py =
          cy +
          ((((this.dustBaseOffsets[i * 3 + 1] - cy + DUST_HALF_Y) % DUST_SPAN_Y) + DUST_SPAN_Y) %
            DUST_SPAN_Y) -
          DUST_HALF_Y;
        let pz =
          cz +
          ((((this.dustBaseOffsets[i * 3 + 2] - cz + DUST_HALF_Z) % DUST_SPAN_Z) + DUST_SPAN_Z) %
            DUST_SPAN_Z) -
          DUST_HALF_Z;

        const speedScale = 0.8 + ((i * 37) % 11) * 0.04;
        const aboveGround = THREE.MathUtils.smoothstep(py, -1.6, 0.2);
        const airFactor = 0.06 + 0.94 * aboveGround;
        let vx = (windVx * airFactor + Math.sin(elapsed * 0.35 + i * 1.73) * 0.09) * speedScale;
        let vy = (windVy * airFactor + Math.sin(elapsed * 0.28 + i * 2.41) * 0.04) * speedScale;
        let vz = (windVz * airFactor + Math.cos(elapsed * 0.31 + i * 1.19) * 0.09) * speedScale;

        if (trainWinds.length > 0 && (py < 0.2 || py > 8.0)) {
          for (let t = 0; t < trainWinds.length; t++) {
            const tw = trainWinds[t];
            const yFactor = 1 - THREE.MathUtils.smoothstep(Math.abs(py - tw.y), 2.2, 4.4);
            if (yFactor <= 0.001) continue;
            const dx = px - tw.x;
            const dz = pz - tw.z;
            const along = dx * tw.fwdX + dz * tw.fwdZ;
            const lat = -dx * tw.fwdZ + dz * tw.fwdX;
            let alongFactor = 0;
            if (along >= -22 && along <= 22) {
              alongFactor = 1;
            } else if (along > 22 && along < 48) {
              alongFactor = 1 - THREE.MathUtils.smoothstep(along, 22, 48);
            } else if (along < -22 && along > -54) {
              alongFactor = 1 - THREE.MathUtils.smoothstep(-along, 22, 54);
            }
            if (alongFactor <= 0.001) continue;
            const latFactor = 1 - THREE.MathUtils.smoothstep(Math.abs(lat), 1.6, 13.5);
            const strength = tw.speedNorm * alongFactor * latFactor * yFactor;
            if (strength > 0.001) {
              const gust = strength * 12.0 * speedScale;
              vx += tw.fwdX * gust;
              vz += tw.fwdZ * gust;
              vy += Math.sin(elapsed * 5.2 + i * 2.1) * 1.2 * strength;
            }
          }
        }

        px += vx * delta;
        py += vy * delta;
        pz += vz * delta;

        px =
          cx +
          ((((px - cx + DUST_HALF_X) % DUST_SPAN_X) + DUST_SPAN_X) % DUST_SPAN_X) -
          DUST_HALF_X;
        py =
          cy +
          ((((py - cy + DUST_HALF_Y) % DUST_SPAN_Y) + DUST_SPAN_Y) % DUST_SPAN_Y) -
          DUST_HALF_Y;
        pz =
          cz +
          ((((pz - cz + DUST_HALF_Z) % DUST_SPAN_Z) + DUST_SPAN_Z) % DUST_SPAN_Z) -
          DUST_HALF_Z;

        this.dustBaseOffsets[i * 3] = px;
        this.dustBaseOffsets[i * 3 + 1] = py;
        this.dustBaseOffsets[i * 3 + 2] = pz;
        posAttr.setXYZ(i, px, py, pz);
      }
      posAttr.needsUpdate = true;
      this.renderer.getDrawingBufferSize(_dustDrawSize);
      this.dustMat.uniforms.uPointScale.value = _dustDrawSize.y * 0.5;
      this.dustMat.uniforms.uCenterPos.value.set(cx, cy, cz);
    }

    this.updateAtmosphere(delta);
    this.renderer.getDrawingBufferSize(_dustDrawSize);
    if (!isolatedInClosedHotel) {
      const fountainFogColor =
        this.scene.fog instanceof THREE.FogExp2 ? this.scene.fog.color : _targetSkyColor;
      const fountainFogDensity =
        this.scene.fog instanceof THREE.FogExp2
          ? this.scene.fog.density
          : PRESETS[this.currentPreset].fogDensity;
      this.city.updateFountainParticles(
        elapsed,
        _dustDrawSize.y * 0.5,
        this.camera.position,
        fountainFogColor,
        fountainFogDensity,
        this.perfMonitor.isHighlightsEnabled()
      );
      if (isolatedInBlueTunnel) {
        this.rainSystem.group.visible = false;
        this.audio.updateRainAmbience(this.rainIntensity, 0.0, true);
        this.distantMountains.update(
          false,
          this.camera.position,
          _targetSkyColor,
          this.keyLight.color,
          this.hemiLight.color,
          this.keyLight.intensity,
          this.hemiLight.intensity,
          0.0102
        );
        this.riverWaterfalls.update(
          false,
          elapsed,
          this.camera.position,
          _targetSkyColor,
          this.keyLight.color,
          this.hemiLight.color
        );
      } else {
        const skyBg =
          this.scene.background instanceof THREE.Color ? this.scene.background : _targetSkyColor;
        this.moonSky.update(
          elapsed,
          this.camera.position,
          skyBg,
          this.keyLight.color,
          this.overcastAmount,
          this.telescopeModeBlend,
          this.telescopeZoomBlend,
          this.sunAmount
        );

        let hasShelter = false;
        if (this.rainIntensity > 0.004 && playerOpenAirFactor > 0.01) {
          hasShelter = this.city.getNearbyRainShelters(
            this.playerPos.x,
            this.playerPos.y,
            this.playerPos.z,
            this.rainSheltersScratch
          );
          this.streetcars.getActiveVehicleObstacles(this.rainVehicleScratch);
          this.drivingTrucks.getActiveVehicleObstacles(this.rainVehicleScratch);
          this.drivingCars.getActiveVehicleObstacles(this.rainVehicleScratch);
          this.scienceJeep.appendVehicleObstacle(this.rainVehicleScratch);
          this.city.getNearbyRainSpouts(
            this.playerPos.x,
            this.playerPos.z,
            this.rainSpoutScratch
          );
        } else {
          this.rainSheltersScratch.length = 0;
          this.rainVehicleScratch.length = 0;
          this.rainSpoutScratch.length = 0;
        }

        const groundAtPlayer =
          this.playerPos.y > -2.0
            ? this.city.getGroundHeightAt(this.playerPos.x, this.playerPos.z, 0.5)
            : -16.0;

        const vehicleShelterObb = this.computeRidingVehicleRainShelterObb(elapsed);

        this.rainSystem.update({
          dt: delta,
          elapsed,
          camera: this.camera,
          playerPos: this.playerPos,
          drawingBufferHeight: _dustDrawSize.y,
          weatherMode: this.weatherMode,
          rainIntensity: this.rainIntensity,
          openAirFactor: playerOpenAirFactor,
          fogColor: fountainFogColor,
          fogDensity: fountainFogDensity,
          groundFloorY: groundAtPlayer,
          shelterBoxes: this.rainSheltersScratch,
          vehicleShelterObb,
          vehicleShelterObb2: this.rainVehicleHasSecondary
            ? this.rainVehicleShelterScratch2
            : null,
          vehicles: this.rainVehicleScratch,
          getGroundY: (vx, vz) => this.city.getGroundHeightAt(vx, vz, 0.5),
          candidateSpouts: this.rainSpoutScratch,
        });

        const rainSheltered =
          hasShelter ||
          this.ridingAirship ||
          this.ridingSpruceGoose ||
          this.ridingTelescope ||
          Boolean(this.ridingJeep) ||
          Boolean(this.ridingCar) ||
          Boolean(this.ridingStreetcar) ||
          Boolean(this.ridingWestRail) ||
          Boolean(this.ridingCableCar) ||
          Boolean(this.ridingTrain) ||
          Boolean(this.ridingTruck && this.ridingTruckScratch.isVan);
        this.audio.updateRainAmbience(this.rainIntensity, playerOpenAirFactor, rainSheltered);

        const showMountains = !insideHotel && (playerOpenAirFactor > 0.05 || this.playerPos.y >= -2.4);
        const activeFogDensity =
          this.scene.fog instanceof THREE.FogExp2 ? this.scene.fog.density : 0.0102;
        this.distantMountains.update(
          showMountains,
          this.camera.position,
          skyBg,
          this.keyLight.color,
          this.hemiLight.color,
          this.keyLight.intensity,
          this.hemiLight.intensity,
          activeFogDensity
        );
        this.riverWaterfalls.update(
          showMountains,
          elapsed,
          this.camera.position,
          skyBg,
          this.keyLight.color,
          this.hemiLight.color
        );
      }
    } else {
      this.rainSystem.group.visible = false;
      this.audio.updateRainAmbience(this.rainIntensity, 1.0, true);
      this.distantMountains.update(
        false,
        this.camera.position,
        _targetSkyColor,
        this.keyLight.color,
        this.hemiLight.color,
        this.keyLight.intensity,
        this.hemiLight.intensity,
        0.0102
      );
      this.riverWaterfalls.update(
        false,
        elapsed,
        this.camera.position,
        _targetSkyColor,
        this.keyLight.color,
        this.hemiLight.color
      );
    }

    if (elapsed - this.lastTelemetryTime > 0.12) {
      this.lastTelemetryTime = elapsed;
      this.emitTelemetryNow();
    }

    if (this.shadowVolumesOn && !this.wireframeMode) {
      if (isolatedInClosedHotel || isolatedInBlueTunnel) {
        this.searchlightScratch.length = 0;
        this.airshipLightScratch.length = 0;
      } else {
        if (disableSurfaceLights) {
          this.searchlightScratch.length = 0;
        } else {
          this.zeppelins.getSearchlights(this.searchlightScratch);
          this.spruceGoose.appendSearchlights(this.searchlightScratch);
          this.city.appendLandmarkSearchlights(this.camera.position, this.searchlightScratch);
        }
        this.zeppelins.getFlagshipWorldPosition(this.flagshipWorldPosScratch);
        if (
          this.ridingAirship ||
          this.camera.position.distanceToSquared(this.flagshipWorldPosScratch) < 75 * 75
        ) {
          this.zeppelins.getAirshipLights(this.airshipLightScratch);
        } else {
          this.airshipLightScratch.length = 0;
        }
        if (
          this.ridingSpruceGoose ||
          this.camera.position.distanceToSquared(this.spruceGooseWorldPosScratch) < 95 * 95
        ) {
          this.spruceGoose.appendInteriorLights(this.airshipLightScratch);
        }
      }
      const nearSubwayGarden =
        !isolatedInClosedHotel &&
        !isolatedInBlueTunnel &&
        this.city.isNearSubwayGarden(this.playerPos.x, this.playerPos.z);
      const nearMonorail =
        !insideHotel &&
        !isolatedInBlueTunnel &&
        this.city.isNearMonorail(this.playerPos.x, this.playerPos.z);
      const nearGreenYard =
        !insideHotel &&
        !isolatedInBlueTunnel &&
        this.city.isNearGreenYard(this.playerPos.x, this.playerPos.z);
      const nearRedYard =
        !insideHotel &&
        !isolatedInBlueTunnel &&
        this.city.isNearRedYard(this.playerPos.x, this.playerPos.z);
      const nearEmpire =
        !insideHotel &&
        !isolatedInBlueTunnel &&
        this.city.isNearEmpire(this.playerPos.x, this.playerPos.z);
      if (this.ridingAirship || (playerOpenAirFactor < 0.05 && this.playerPos.y < -2.4)) {
        this.carHeadlightScratch.length = 0;
        this.hotelInteriorLightScratch.length = 0;
        this.shoreLightScratch.length = 0;
      } else {
        if (!isolatedInClosedHotel && !disableSurfaceLights) {
          this.city.getVisibleCarHeadlights(
            this.camera.position,
            _frustum,
            this.carHeadlightScratch
          );
        } else {
          this.carHeadlightScratch.length = 0;
        }
        if (!insideHotel) {
          this.city.getVisibleShoreLights(
            this.camera.position,
            _frustum,
            this.shoreLightScratch
          );
          if (disableSurfaceLights) {
            for (let i = this.shoreLightScratch.length - 1; i >= 0; i--) {
              const sl = this.shoreLightScratch[i];
              if (sl.isOutdoorSpotlight && !sl.isUnderground) {
                this.shoreLightScratch.splice(i, 1);
              }
            }
          }
        } else {
          this.shoreLightScratch.length = 0;
        }
        this.city.getVisibleHotelInteriorLights(this.hotelInteriorLightScratch);
        if (!insideHotel) {
          this.city.getVisibleMonorailStationLights(this.monoStationLightScratch);
          for (let i = 0; i < this.monoStationLightScratch.length; i++) {
            this.hotelInteriorLightScratch.push(this.monoStationLightScratch[i]);
          }
          this.city.getVisibleYardLights(this.yardLightScratch);
          for (let i = 0; i < this.yardLightScratch.length; i++) {
            this.hotelInteriorLightScratch.push(this.yardLightScratch[i]);
          }
        } else {
          this.monoStationLightScratch.length = 0;
          this.yardLightScratch.length = 0;
        }
        const px = this.playerPos.x;
        const py = this.playerPos.y;
        const pz = this.playerPos.z;
        const sx = px - TITANIC_CENTER_X;
        const s = pz - TITANIC_CENTER_Z;
        const insideTitanicInterior =
          (py >= -1.8 && py <= 10.9 && s >= 3.8 && s <= 82.5 && sx >= -13.8 && sx <= 13.8) ||
          (py >= 2.8 && py <= 11.4 && s >= -86.5 && s <= 4.3 && sx >= -13.8 && sx <= 13.8) ||
          (py > 11.4 && py <= 15.3 && s >= -44.2 && s <= 2.2 && sx >= -11.8 && sx <= 11.8) ||
          (py > 15.3 && py <= 19.3 && s >= -39.2 && s <= -4.8 && sx >= -10.3 && sx <= 10.3) ||
          (py > 19.3 && py <= 25.5 && s >= -55.0 && s <= -13.0 && sx >= -7.3 && sx <= 7.3);

        if (this.hotelInteriorLightScratch.length > 0) {
          const camPos = this.camera.position;
          for (let i = this.hotelInteriorLightScratch.length - 1; i >= 0; i--) {
            const c = this.hotelInteriorLightScratch[i];
            // Downward single-deck ceiling chandeliers located below the player's floor cannot illuminate this deck
            if (
              !c.id.endsWith('_elev_cab') &&
              c.range < 20 &&
              c.direction.y < -0.45 &&
              c.origin.y < py - 1.65
            ) {
              this.hotelInteriorLightScratch.splice(i, 1);
              continue;
            }
            _lightSphere.radius = computeConeBoundingSphere(c, _lightSphere.center);
            if (!_frustum.intersectsSphere(_lightSphere) && c.origin.distanceToSquared(camPos) > 16 * 16) {
              this.hotelInteriorLightScratch.splice(i, 1);
            }
          }
          if (this.hotelInteriorLightScratch.length > 1) {
            const idealCeilY = py + 3.25;
            const scoreInteriorCone = (c: ConeLightData): number => {
              const dx = c.origin.x - px;
              const dz = c.origin.z - pz;
              const horizSq = dx * dx + dz * dz;
              if (c.id.endsWith('_elev_cab')) {
                const dy = c.origin.y - (py + 1.2);
                return horizSq + dy * dy * 1.4;
              }
              if (c.range >= 20) {
                const inVerticalShaft = py <= c.origin.y + 0.5 && py >= c.origin.y - c.range;
                const dyShaft = c.origin.y - idealCeilY;
                const shaftPenalty = inVerticalShaft
                  ? dyShaft * dyShaft * 0.6
                  : 2500 + dyShaft * dyShaft * 16;
                return horizSq + shaftPenalty;
              }
              if (c.range <= 12.5) {
                const dyRoom = c.origin.y - (py + 0.85);
                const wrongFloorPenalty =
                  c.origin.y < py - 0.55 ? 4000 : c.origin.y > py + 2.1 ? 2200 : 0;
                return horizSq + dyRoom * dyRoom * 4.0 + wrongFloorPenalty;
              }
              const dyCeil = c.origin.y - idealCeilY;
              const wrongDeckPenalty =
                c.origin.y < py - 1.45 ? 4000 : c.origin.y > py + 4.85 ? 2200 : 0;
              return horizSq + dyCeil * dyCeil * 4.0 + wrongDeckPenalty;
            };
            this.hotelInteriorLightScratch.sort(
              (a, b) => scoreInteriorCone(a) - scoreInteriorCone(b)
            );
          }
          const maxInteriorCones = this.shoreLightScratch.length > 0
            ? (insideTitanicInterior ? 6 : 2)
            : 8;
          if (this.hotelInteriorLightScratch.length > maxInteriorCones) {
            this.hotelInteriorLightScratch.length = maxInteriorCones;
          }
        }
        const maxShoreCones = insideTitanicInterior ? 3 : 7;
        if (this.shoreLightScratch.length > maxShoreCones) {
          this.shoreLightScratch.length = maxShoreCones;
        }
      }

      this.undergroundLightScratch.length = 0;
      this.trainHeadlightScratch.length = 0;
      if (!insideHotel && !isolatedInBlueTunnel) {
        this.streetcars.getHeadlights(this.streetcarHeadlightScratch);
        this.streetcars.getInteriorLights(this.streetcarInteriorLightScratch);
        this.westRail.getHeadlights(this.westRailHeadlightScratch);
        this.drivingTrucks.getHeadlights(this.truckHeadlightScratch);
        this.drivingCars.getHeadlights(this.carHeadlightDynamicScratch);
        this.scienceJeep.getHeadlights(this.carHeadlightDynamicScratch);
      } else {
        this.streetcarHeadlightScratch.length = 0;
        this.streetcarInteriorLightScratch.length = 0;
        this.westRailHeadlightScratch.length = 0;
        this.truckHeadlightScratch.length = 0;
        this.carHeadlightDynamicScratch.length = 0;
      }
      const hasVisibleStreetcars = this.streetcarHeadlightScratch.length > 0;
      const hasVisibleWestRail = this.westRailHeadlightScratch.length > 0;
      const hasVisibleTrucks = this.truckHeadlightScratch.length > 0;
      const hasVisibleCars = this.carHeadlightDynamicScratch.length > 0;
      if (this.playerPos.y < -1.5 || nearSubwayGarden || nearMonorail || nearGreenYard) {
        const camPos = this.camera.position;
        const inUnionVault =
          Math.abs(camPos.x) < 32 && Math.abs(camPos.z) < 32 && camPos.y < 1.5;
        const inRedLoop =
          Math.hypot(camPos.x - RED_LOOP_CENTER_X, camPos.z - RED_LOOP_CENTER_Z) < 34 &&
          camPos.y < -8.0;
        if (this.playerPos.y < -2.2 || nearSubwayGarden || nearMonorail || nearGreenYard) {
          this.subwayTrains.getHeadlights(this.trainHeadlightScratch);
          for (let i = this.trainHeadlightScratch.length - 1; i >= 0; i--) {
            const hl = this.trainHeadlightScratch[i];
            if (disableSurfaceLights && !hl.isUnderground) {
              this.trainHeadlightScratch.splice(i, 1);
              continue;
            }
            if (hl.isUnderground && this.playerPos.y >= -2.2 && !nearSubwayGarden && !nearGreenYard) {
              this.trainHeadlightScratch.splice(i, 1);
              continue;
            }
            const maxHlDeltaY = !hl.isUnderground ? 24.0 : inUnionVault ? 16.0 : 5.5;
            const maxHlDistSq = !hl.isUnderground ? 105 * 105 : 75 * 75;
            if (
              Math.abs(hl.origin.y - camPos.y) > maxHlDeltaY ||
              hl.origin.distanceToSquared(camPos) > maxHlDistSq
            ) {
              this.trainHeadlightScratch.splice(i, 1);
              continue;
            }
            _lightSphere.radius = computeConeBoundingSphere(hl, _lightSphere.center);
            if (!_frustum.intersectsSphere(_lightSphere)) {
              this.trainHeadlightScratch.splice(i, 1);
            }
          }
          if (this.trainHeadlightScratch.length > 1) {
            this.trainHeadlightScratch.sort(
              (a, b) => a.origin.distanceToSquared(camPos) - b.origin.distanceToSquared(camPos)
            );
          }
          const maxHl = inUnionVault
            ? this.isSoftwareGl
              ? 2
              : 3
            : this.isSoftwareGl
              ? 1
              : 2;
          if (this.trainHeadlightScratch.length > maxHl) {
            this.trainHeadlightScratch.length = maxHl;
          }
        }

        if (this.playerPos.y < -1.5) {
          const stations = this.city.getActiveSubwayZones();
          const maxUgDeltaY = inUnionVault ? 18.0 : 7.0;
          const maxUgDistSq =
            inUnionVault || inRedLoop ? 42 * 42 : this.ridingTrain ? 34 * 34 : 28 * 28;
          const considerUgCone = (c: ConeLightData) => {
            if (
              Math.abs(c.origin.y - camPos.y) > maxUgDeltaY ||
              c.origin.distanceToSquared(camPos) > maxUgDistSq
            ) {
              return;
            }
            _lightSphere.radius = computeConeBoundingSphere(c, _lightSphere.center);
            if (!_frustum.intersectsSphere(_lightSphere)) return;
            this.undergroundLightScratch.push(c);
          };
          for (let s = 0; s < stations.length; s++) {
            const st = stations[s];
            if (!st.isUndergroundVisible || !st.undergroundLights) continue;
            for (let k = 0; k < st.undergroundLights.length; k++) {
              considerUgCone(st.undergroundLights[k]);
            }
          }
          const tunnelLights = this.city.getVisibleTunnelLights();
          for (let k = 0; k < tunnelLights.length; k++) {
            considerUgCone(tunnelLights[k]);
          }
          this.undergroundLightScratch.sort(
            (a, b) => a.origin.distanceToSquared(camPos) - b.origin.distanceToSquared(camPos)
          );
          const maxUg =
            inUnionVault || inRedLoop
              ? this.isSoftwareGl
                ? 4
                : 8
              : this.ridingTrain
                ? this.isSoftwareGl
                  ? 3
                  : 5
                : this.isSoftwareGl
                  ? 3
                  : 6;
          if (this.undergroundLightScratch.length > maxUg) {
            this.undergroundLightScratch.length = maxUg;
          }
        }
      }

      if (!insideHotel && this.playerPos.y >= -2.5 && hasVisibleStreetcars) {
        const camPos = this.camera.position;
        if (!disableSurfaceLights) {
          const scCandidates: ConeLightData[] = [];
          for (let i = 0; i < this.streetcarHeadlightScratch.length; i++) {
            const hl = this.streetcarHeadlightScratch[i];
            if (hl.origin.distanceToSquared(camPos) > 85 * 85) continue;
            _lightSphere.radius = computeConeBoundingSphere(hl, _lightSphere.center);
            if (!_frustum.intersectsSphere(_lightSphere)) continue;
            scCandidates.push(hl);
          }
          if (scCandidates.length > 1) {
            scCandidates.sort(
              (a, b) => a.origin.distanceToSquared(camPos) - b.origin.distanceToSquared(camPos)
            );
          }
          const maxScHl = this.isSoftwareGl ? 1 : 2;
          for (let i = 0; i < Math.min(maxScHl, scCandidates.length); i++) {
            this.trainHeadlightScratch.push(scCandidates[i]);
          }
        }

        for (let i = this.streetcarInteriorLightScratch.length - 1; i >= 0; i--) {
          const il = this.streetcarInteriorLightScratch[i];
          const dSq = il.origin.distanceToSquared(camPos);
          if (dSq > 42 * 42) {
            this.streetcarInteriorLightScratch.splice(i, 1);
            continue;
          }
          if (dSq > 16 * 16) {
            _lightSphere.radius = computeConeBoundingSphere(il, _lightSphere.center);
            if (!_frustum.intersectsSphere(_lightSphere)) {
              this.streetcarInteriorLightScratch.splice(i, 1);
            }
          }
        }
        if (this.streetcarInteriorLightScratch.length > 1) {
          this.streetcarInteriorLightScratch.sort(
            (a, b) => a.origin.distanceToSquared(camPos) - b.origin.distanceToSquared(camPos)
          );
        }
        const maxScInt = this.isSoftwareGl ? 2 : 4;
        if (this.streetcarInteriorLightScratch.length > maxScInt) {
          this.streetcarInteriorLightScratch.length = maxScInt;
        }
      } else {
        this.streetcarInteriorLightScratch.length = 0;
      }

      if (!insideHotel && this.playerPos.y >= -2.5 && hasVisibleWestRail) {
        const camPos = this.camera.position;
        for (let i = 0; i < this.westRailHeadlightScratch.length; i++) {
          const hl = this.westRailHeadlightScratch[i];
          if (disableSurfaceLights && !hl.isUnderground) continue;
          if (hl.origin.distanceToSquared(camPos) > 140 * 140) continue;
          this.trainHeadlightScratch.push(hl);
        }
      }

      if (
        !insideHotel &&
        !disableSurfaceLights &&
        this.playerPos.y >= -2.5 &&
        (hasVisibleTrucks || hasVisibleCars)
      ) {
        const camPos = this.camera.position;
        const trkCandidates = this.trkCandidateScratch;
        trkCandidates.length = 0;
        for (let i = 0; i < this.truckHeadlightScratch.length; i++) {
          const hl = this.truckHeadlightScratch[i];
          _lightSphere.radius = computeConeBoundingSphere(hl, _lightSphere.center);
          if (
            hl.origin.distanceToSquared(camPos) > 95 * 95 &&
            _lightSphere.center.distanceToSquared(camPos) > 85 * 85
          ) {
            continue;
          }
          if (!_frustum.intersectsSphere(_lightSphere)) continue;
          trkCandidates.push(hl);
        }
        for (let i = 0; i < this.carHeadlightDynamicScratch.length; i++) {
          const hl = this.carHeadlightDynamicScratch[i];
          _lightSphere.radius = computeConeBoundingSphere(hl, _lightSphere.center);
          if (
            hl.origin.distanceToSquared(camPos) > 95 * 95 &&
            _lightSphere.center.distanceToSquared(camPos) > 85 * 85
          ) {
            continue;
          }
          if (!_frustum.intersectsSphere(_lightSphere)) continue;
          trkCandidates.push(hl);
        }
        if (trkCandidates.length > 1) {
          const riddenCarHlId = this.ridingCar ? `driving_car_hl_${this.ridingCar.carId}` : '';
          const riddenTruckHlId = this.ridingTruck
            ? `driving_truck_hl_${this.ridingTruck.truckId}`
            : '';
          const scoreHl = (hl: ConeLightData): number => {
            if (hl.id === riddenCarHlId || hl.id === riddenTruckHlId) return -1e6;
            const dOrig = hl.origin.distanceTo(camPos);
            const mx = hl.origin.x + hl.direction.x * (hl.range * 0.45);
            const my = hl.origin.y + hl.direction.y * (hl.range * 0.45);
            const mz = hl.origin.z + hl.direction.z * (hl.range * 0.45);
            const dMid = Math.hypot(mx - camPos.x, my - camPos.y, mz - camPos.z);
            const isMoving = hl.intensity > 1.5;
            return Math.min(dOrig, dMid) + (isMoving ? 0 : 18);
          };
          trkCandidates.sort((a, b) => scoreHl(a) - scoreHl(b));
        }
        const maxVehHl = this.isSoftwareGl ? 3 : 5;
        for (let i = 0; i < Math.min(maxVehHl, trkCandidates.length); i++) {
          this.trainHeadlightScratch.push(trkCandidates[i]);
        }
      }

      const p = PRESETS[this.currentPreset];
      const fogDensity =
        this.scene.fog instanceof THREE.FogExp2 ? this.scene.fog.density : p.fogDensity;

      this.renderer.info.reset();
      this.shadowVolumes.render(this.renderer, this.scene, this.camera, {
        playerY: this.playerPos.y,
        openAirFactor: playerOpenAirFactor,
        showGardenTrains:
          !isolatedInClosedHotel &&
          !isolatedInBlueTunnel &&
          (nearSubwayGarden ||
            nearMonorail ||
            nearGreenYard ||
            nearRedYard ||
            nearEmpire ||
            hasVisibleStreetcars ||
            hasVisibleWestRail ||
            hasVisibleTrucks ||
            hasVisibleCars ||
            this.city.getSkiChaletSystem().hasVisibleCars() ||
            this.city.getScienceInstallationSystem().hasVisibleDynamicCasters() ||
            this.city.getIndustrialPierSystem().isNearComplex() ||
            this.scienceJeep.isVisible() ||
            this.city.getPeopleShatterSystem().hasActiveCasters()),
        shadowTintHex: this.currentShadowTint.getHex(),
        shadowOpacity: this.currentShadowOpacity,
        fogDensity,
        searchlights: this.searchlightScratch,
        trainHeadlights: this.trainHeadlightScratch,
        carHeadlights: this.carHeadlightScratch,
        hotelInteriorLights: this.hotelInteriorLightScratch,
        streetcarInteriorLights: this.streetcarInteriorLightScratch,
        shoreLights: this.shoreLightScratch,
        undergroundLights: this.undergroundLightScratch,
        airshipLights: this.airshipLightScratch,
        playerFlashlight:
          this.playerFlashlightData.intensity > 0.01 ? this.playerFlashlightData : null,
        pointLights: this.pointLightScratch,
        surfaceOccluders: isolatedInBlueTunnel
          ? EMPTY_STATIC_OCCLUDERS
          : this.city.getSurfaceOccluders(),
        undergroundOccluders: this.city.getUndergroundOccluders(),
        interiorOccluders: this.city.getVisibleHotelInteriorOccluders(),
        airshipGroups:
          isolatedInClosedHotel || isolatedInBlueTunnel
            ? EMPTY_AIRSHIP_GROUPS
            : this.airshipGroups,
        hotelDoors: this.city.getVisibleHotelDoors(),
        appendDynamicTrainOccluders: this.appendCombinedTrainOccluders,
        appendDirectionalTrainOccluders: this.appendCombinedDirectionalTrainOccluders,
        appendAirshipGondolaOccluders: this.appendCombinedAirshipInteriorOccluders,
        playerInsideAirship: this.ridingAirship,
        playerShadowActive:
          this.isExploring && !this.ridingCar && !this.ridingJeep && !this.ridingTelescope,
        playerShadowPos: this.playerPos,
        playerShadowYaw: this.yaw,
        maxConeLights: this.isSoftwareGl ? 8 : 14,
      });
    } else {
      this.renderer.info.reset();
      this.renderer.render(this.scene, this.camera);
    }
    this.lastRenderCalls = this.renderer.info.render.calls;
    this.lastRenderTriangles = this.renderer.info.render.triangles;
    this.prevElapsed = elapsed;
    this.scheduleNextFrame();
  };

  private updateLightPool(elapsed: number, dt: number): void {
    const activePoolLimit = LIGHT_POOL_SIZE;
    this.desiredLightSet.clear();
    this.assignedLightSet.clear();

    let count = 0;
    for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
      this.topLightAnchors[i] = null;
      this.topLightDistSq[i] = Infinity;
    }

    if (!this.ridingAirship) {
      const anchors = this.city.getAllLightAnchors();
      const px = this.playerPos.x;
      const py = this.playerPos.y;
      const pz = this.playerPos.z;
      const playerOpenAir = this.city.isOpenAirAt(px, py, pz);
      const playerInsideHotel = this.city.isInsideHotelAt(px, py, pz);
      const closedHotelKey = this.city.getActiveClosedHotelKey();
      const inSubway = !playerOpenAir || py < 0.15;
      const deepSubway = !playerOpenAir && py < -2.2;
      const maxPhaseInDistSq = LIGHT_PHASE_IN_DIST * LIGHT_PHASE_IN_DIST;
      const maxUndergroundSurfaceDistSq =
        LIGHT_UNDERGROUND_SURFACE_DIST * LIGHT_UNDERGROUND_SURFACE_DIST;

      const disableSurfaceSpots =
        isDaytimePreset(this.currentPreset) || this.sunAmount >= 0.45;
      for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        if (a.baseIntensity <= 0.005) continue;
        if (closedHotelKey !== null && a.hotelKey !== closedHotelKey) continue;
        if (playerInsideHotel && a.isMonorailLight) continue;
        if (a.isShoreLight && !a.isUnderground && (disableSurfaceSpots || (this.shadowVolumesOn && a.hasConeShadow))) continue;
        const dx = a.worldPos.x - px;
        const dy = a.worldPos.y - py;
        const dz = a.worldPos.z - pz;
        const distSq = dx * dx + dy * dy + dz * dz;

        if (distSq > maxPhaseInDistSq) continue;
        if (a.hotelKey && !this.city.isHotelInteriorVisible(a.hotelKey)) continue;
        if (
          a.hotelKey === 'titanic_interior' &&
          a.hasConeShadow &&
          a.distance < 22 &&
          (a.worldPos.y < py - 0.25 || a.worldPos.y > py + 4.85)
        ) {
          continue;
        }
        if (a.isUnderground && !inSubway && distSq > maxUndergroundSurfaceDistSq) continue;
        if (!a.isUnderground && deepSubway) continue;

        if (distSq > 22 * 22) {
          _lightSphere.set(a.worldPos, a.distance * 0.65);
          if (!_frustum.intersectsSphere(_lightSphere)) continue;
        }

        let rankSq = distSq;
        if (a.hotelKey === 'titanic_interior' && !a.hasConeShadow && (dy < -0.5 || dy > 4.2)) {
          rankSq += 900;
        }

        if (count < activePoolLimit || rankSq < this.topLightDistSq[activePoolLimit - 1]) {
          let insertAt = count < activePoolLimit ? count : activePoolLimit - 1;
          while (insertAt > 0 && rankSq < this.topLightDistSq[insertAt - 1]) {
            if (insertAt < activePoolLimit) {
              this.topLightAnchors[insertAt] = this.topLightAnchors[insertAt - 1];
              this.topLightDistSq[insertAt] = this.topLightDistSq[insertAt - 1];
            }
            insertAt--;
          }
          this.topLightAnchors[insertAt] = a;
          this.topLightDistSq[insertAt] = rankSq;
          if (count < activePoolLimit) count++;
        }
      }

      for (let i = 0; i < count; i++) {
        const a = this.topLightAnchors[i];
        if (a) this.desiredLightSet.add(a);
      }
    }

    // Pass 1: Keep slots whose active anchor is still desired (sticky assignment prevents rank-swap flicker)
    for (let i = 0; i < activePoolLimit; i++) {
      const slot = this.lightSlotStates[i];
      if (slot.active !== null && this.desiredLightSet.has(slot.active)) {
        this.assignedLightSet.add(slot.active);
        slot.pending = null;
        if (slot.state === 'fading_out') {
          slot.state = 'fading_in';
        }
      }
    }

    // Pass 2: Preserve queued pending anchors that are still desired, and begin fading out deallocated active anchors
    for (let i = 0; i < activePoolLimit; i++) {
      const slot = this.lightSlotStates[i];
      if (slot.active !== null && !this.desiredLightSet.has(slot.active)) {
        slot.state = 'fading_out';
        if (
          slot.pending !== null &&
          this.desiredLightSet.has(slot.pending) &&
          !this.assignedLightSet.has(slot.pending)
        ) {
          this.assignedLightSet.add(slot.pending);
        } else {
          slot.pending = null;
        }
      } else if (slot.active === null) {
        slot.pending = null;
        slot.state = 'idle';
        slot.fade = 0;
      }
    }

    // Pass 3: Allocate newly desired anchors into idle slots first, or queue onto fading-out slots (lowest fade first)
    for (let k = 0; k < count; k++) {
      const a = this.topLightAnchors[k];
      if (!a || this.assignedLightSet.has(a)) continue;

      let targetSlotIdx = -1;
      for (let i = 0; i < activePoolLimit; i++) {
        if (this.lightSlotStates[i].state === 'idle') {
          targetSlotIdx = i;
          break;
        }
      }

      if (targetSlotIdx !== -1) {
        const slot = this.lightSlotStates[targetSlotIdx];
        slot.active = a;
        slot.pending = null;
        slot.fade = 0;
        slot.state = 'fading_in';
        this.assignedLightSet.add(a);
        continue;
      }

      let bestFade = Infinity;
      for (let i = 0; i < activePoolLimit; i++) {
        const slot = this.lightSlotStates[i];
        if (slot.state === 'fading_out' && slot.pending === null && slot.fade < bestFade) {
          bestFade = slot.fade;
          targetSlotIdx = i;
        }
      }
      if (targetSlotIdx !== -1) {
        this.lightSlotStates[targetSlotIdx].pending = a;
        this.assignedLightSet.add(a);
      }
    }

    // Pass 4: Advance 0.3s fade-out / 0.3s fade-in timers and apply to PointLights
    const fadeStep = Math.max(0, dt) / LIGHT_FADE_DURATION;
    for (let i = 0; i < activePoolLimit; i++) {
      const slot = this.lightSlotStates[i];
      const pt = this.lightPool[i];
      const plShadow = this.pointLightScratch[i];

      if (slot.state === 'fading_out') {
        slot.fade = Math.max(0, slot.fade - fadeStep);
        if (slot.fade <= 0) {
          if (slot.pending !== null) {
            slot.active = slot.pending;
            slot.pending = null;
            slot.fade = 0;
            slot.state = 'fading_in';
          } else {
            slot.active = null;
            slot.fade = 0;
            slot.state = 'idle';
          }
        }
      } else if (slot.state === 'fading_in') {
        slot.fade = Math.min(1, slot.fade + fadeStep);
        if (slot.fade >= 1) {
          slot.state = 'active';
        }
      }

      const a = slot.active;
      if (!a || slot.fade <= 0) {
        pt.intensity = 0;
        plShadow.intensity = 0;
        continue;
      }

      const fadeWeight = slot.fade * slot.fade * (3 - 2 * slot.fade);
      let targetIntensity: number;
      if (a.pulseRate !== undefined) {
        const pulse01 = 0.5 - 0.5 * Math.cos(elapsed * a.pulseRate + a.phase);
        const minFactor = a.pulseMinFactor ?? 0.16;
        targetIntensity = a.baseIntensity * (minFactor + (1 - minFactor) * pulse01);
      } else {
        const wave =
          Math.sin(elapsed * 2.1 + a.phase) * 0.08 +
          Math.sin(elapsed * 13.7 + a.phase) * 0.04;
        const glitch = Math.sin(elapsed * 0.9 + a.phase * 3) > 0.96 ? -0.35 : 0;
        const hotelBounceScale =
          this.shadowVolumesOn && a.hotelKey && (a.hasConeShadow || a.baseIntensity >= 10)
            ? 0.26
            : 1;
        const subwayBounceScale =
          this.shadowVolumesOn && a.isUnderground && a.hasConeShadow
            ? this.ridingTrain
              ? 0.10
              : 0.18
            : 1;
        const minIntensity =
          a.isUnderground && a.hasConeShadow
            ? Math.min(0.25, a.baseIntensity * 0.06)
            : a.hotelKey && a.hasConeShadow
              ? Math.min(0.4, a.baseIntensity * 0.25)
              : Math.min(1.2, a.baseIntensity * 0.8);
        targetIntensity = Math.max(
          minIntensity,
          a.baseIntensity * 1.18 * hotelBounceScale * subwayBounceScale * (1 + wave + glitch)
        );
      }
      pt.position.copy(a.worldPos);
      pt.color.setHex(a.color);
      pt.distance = a.distance;
      pt.decay = a.decay;
      pt.intensity = targetIntensity * fadeWeight;

      plShadow.position.copy(pt.position);
      plShadow.distance = pt.distance;
      plShadow.decay = pt.decay;
      plShadow.intensity =
        a.hasConeShadow || a.baseIntensity < 1.5 || (a.hotelKey && a.baseIntensity >= 10)
          ? 0
          : pt.intensity;
    }
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    if (!sync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        gl.deleteSync(sync);
        return;
      }
      const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    this.clock.start();
    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(this.tick, 16);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);

    const canvas = this.renderer.domElement;
    canvas.removeEventListener('mousedown', this.onCanvasMouseDown);
    canvas.removeEventListener('wheel', this.onCanvasWheel);
    window.removeEventListener('mousemove', this.onWindowMouseMove);
    window.removeEventListener('mouseup', this.onWindowMouseUp);
    canvas.removeEventListener('touchstart', this.onCanvasTouchStart);
    canvas.removeEventListener('touchmove', this.onCanvasTouchMove);
    canvas.removeEventListener('touchend', this.onCanvasTouchEnd);
    canvas.removeEventListener('touchcancel', this.onCanvasTouchCancel);
    canvas.removeEventListener('webglcontextlost', this.onContextLost);
    canvas.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.audio.dispose();
    this.shadowVolumes.dispose();
    this.moonSky.dispose();
    this.rainSystem.dispose();
    this.distantMountains.dispose();
    this.riverWaterfalls.dispose();
    this.city.dispose();
    this.zeppelins.dispose();
    this.spruceGoose.dispose();
    this.subwayTrains.dispose();
    this.streetcars.dispose();
    this.westRail.dispose();
    this.drivingTrucks.dispose();
    this.drivingCars.dispose();
    this.scienceJeep.dispose();
    this.mats.dispose();
    this.dustPoints.geometry.dispose();
    (this.dustPoints.material as THREE.Material).dispose();
    this.pmremTexture.dispose();
    this.renderer.dispose();

    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
  }
}
