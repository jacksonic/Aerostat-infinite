import * as THREE from 'three';
import type { OccluderTemplate } from '../engine/shadowVolumes';

export type AtmospherePreset = 'dusk' | 'midnight' | 'dawn';
export type WeatherMode = 'clear' | 'rain' | 'storm';

/** Returns true for Dawn and any future daytime atmosphere presets where the sun is up. */
export function isDaytimePreset(preset: AtmospherePreset): boolean {
  return preset === 'dawn';
}

export interface RainSpoutPoint {
  x: number;
  y: number;
  z: number;
  groundY: number;
  outX: number;
  outZ: number;
  kind: 'building' | 'porch' | 'overhang';
}

export interface RainShelterBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface StoryArtifactTemplate {
  id: string;
  title: string;
  category:
    | 'Hotel Ledger'
    | 'Airship Log'
    | 'Civic Notice'
    | 'Personal Effect'
    | 'Broadcast'
    | 'Street Letter';
  date: string;
  provenance: string;
  excerpt: string;
  body: string;
  salutation?: string;
  signature?: string;
  propType: 'ledger' | 'watch' | 'luggage' | 'radio' | 'blueprint' | 'keyring' | 'letter';
}

export interface WorldArtifact {
  instanceId: string;
  template: StoryArtifactTemplate;
  blockKey: string;
  locationName: string;
  worldPosition: THREE.Vector3;
  hitMesh: THREE.Mesh;
  lightAnchor?: LightAnchor;
  group: THREE.Group;
  discovered: boolean;
}

export interface LightAnchor {
  worldPos: THREE.Vector3;
  color: number;
  baseIntensity: number;
  distance: number;
  decay: number;
  phase: number;
  isUnderground: boolean;
  hotelKey?: string;
  hasConeShadow?: boolean;
  isShoreLight?: boolean;
  isMonorailLight?: boolean;
  pulseRate?: number;
  pulseMinFactor?: number;
}

export interface CollisionBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY?: number;
  maxY: number;
  obb?: {
    cx: number;
    cz: number;
    cos: number;
    sin: number;
    hx: number;
    hz: number;
  };
}

export interface HotelFloorSlab {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y: number;
}

export interface HotelStairFlight {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  axis: 'x' | 'z';
  dir: 1 | -1;
  yLow: number;
  yHigh: number;
}

export interface HotelSpiralStair {
  centerX: number;
  centerZ: number;
  innerR: number;
  outerR: number;
  startAngle: number;
  totalAngle: number;
  yLow: number;
  yHigh: number;
}

export interface HotelElevatorZone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorYs: number[];
  phaseOffset: number;
  currentY: number;
  doorOpen: number;
  stoppedFloor: number; // -1 while moving, 0..floorYs.length-1 while stopped at floor
  cabGroup: THREE.Group;
  cabDoorGroup: THREE.Group;
  floorDoorGroups: THREE.Group[];
  floorGateColliders: CollisionBox[];
  cabFrontCollider: CollisionBox;
  cableMesh?: THREE.Mesh;
  counterweightMesh?: THREE.Mesh;
  cabLight?: ConeLightData;
  ceilY: number;
}

export interface HotelInteriorZone {
  worldX: number;
  worldZ: number;
  rotSteps: number;
  hotelName?: string;
  numFloors?: number;
  floorYs?: number[];
  ceilY?: number;
  minX?: number;
  maxX?: number;
  minZ?: number;
  maxZ?: number;
  floors: HotelFloorSlab[];
  stairs: HotelStairFlight[];
  spiralStairs?: HotelSpiralStair[];
  elevator?: HotelElevatorZone;
  isVisible: boolean;
  leftDoorPivot?: THREE.Group;
  rightDoorPivot?: THREE.Group;
  doorOpenAmount: number;
  doorLocalZ?: number;
  doorCollider?: CollisionBox;
  openAirAboveY?: number;
  bridgeZones?: Array<{
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    minY: number;
    maxY: number;
  }>;
  isChatsworthComplex?: boolean;
  chatsworthRole?: 'center' | 'north' | 'east' | 'south' | 'west';
  skybridgeFloorIdx?: number;
  upperSkybridgeFloorIdx?: number;
  observationFloorIdx?: number;
  floorDetailGroups?: Array<{ floorIdx: number; floorY: number; group: THREE.Group }>;
  extraDoors?: Array<{
    localX: number;
    localZ: number;
    floorY: number;
    rotY: number;
    leftPivot: THREE.Group;
    rightPivot: THREE.Group;
    openAmount: number;
    collider: CollisionBox;
  }>;
  interiorOccluders?: StaticOccluderRecord[];
  interiorLights?: ConeLightData[];
  interiorLightBaseIntensities?: number[];
  interiorLightBulbMat?: THREE.MeshStandardMaterial;
  organWorldPos?: THREE.Vector3;
}

export interface SubwayStationZone {
  worldX: number;
  worldZ: number;
  rotSteps: number; // 0 = stairwell descends -Z, platform runs along X
  stationName: string;
  // Stairwell ramp in local coords before rotation
  stairMinX: number;
  stairMaxX: number;
  stairTopZ: number;
  stairBotZ: number;
  // Underground platform bounds in local coords
  platMinX: number;
  platMaxX: number;
  platMinZ: number;
  platMaxZ: number;
  southPlatMinZ: number;
  southPlatMaxZ: number;
  // Track world axis info for animated trains
  trackWorldCenter: THREE.Vector3;
  stairWorldEntrance: THREE.Vector3;
  southStairWorldEntrance: THREE.Vector3;
  runsAlongX: boolean;
  isUndergroundVisible: boolean;
  hasDiagonalLowerLevel?: boolean;
  hasBlueLowerLevel?: boolean;
  undergroundLights?: ConeLightData[];
}

export interface BlueStationZone {
  worldX: number;
  worldZ: number;
  stationIdx: number;
  stationName: string;
  platformStyle: 'island' | 'side';
  trackYaw: number;
  floors: RotatedFloorSlab[];
  stairs: RotatedStairFlight[];
  transferFloors: HotelFloorSlab[];
  transferStairs: HotelStairFlight[];
  undergroundLights?: ConeLightData[];
  isUndergroundVisible: boolean;
}

export interface ConeLightData {
  id: string;
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  cosInner: number;
  cosOuter: number;
  sinOuter: number;
  range: number;
  color: number;
  intensity: number;
  isUnderground: boolean;
  isAirshipLight?: boolean;
  isOutdoorSpotlight?: boolean;
  includeDynamicDoors?: boolean;
  includeDynamicMonorail?: boolean;
  includeDynamicStreetcarDoors?: boolean;
  includeDynamicVehicles?: boolean;
  staticShadowGeometry?: THREE.BufferGeometry;
  staticShadowMatrix?: THREE.Matrix4;
}

export interface StaticCarHeadlightRig {
  light: ConeLightData;
  boundsCenter: THREE.Vector3;
  boundsRadius: number;
  selfOccluderStart?: number;
  selfOccluderEnd?: number;
  bakedNeighborKey?: string;
}

export interface StaticOccluderRecord {
  template: OccluderTemplate;
  matrix: THREE.Matrix4;
  sphereCenter: THREE.Vector3;
  sphereRadius: number;
}

export interface TrafficVehicleObstacle {
  id: string;
  kind: 'truck' | 'car' | 'streetcar';
  x: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  halfLen: number;
  halfWidth: number;
  speedMps: number;
  priority: number;
}

export interface RomanGardenZone {
  worldX: number;
  worldZ: number;
  basinMinX: number;
  basinMaxX: number;
  basinMinZ: number;
  basinMaxZ: number;
  floorY: number;
  hasSubwayTracks: boolean;
  isSubwayStation?: boolean;
  hasNSTunnel: boolean;
  hasSouthNSTunnel?: boolean;
  hasNorthPedTunnel: boolean;
  hasSouthPedTunnel?: boolean;
  mergeNorth: boolean;
  mergeSouth: boolean;
  mergeEast: boolean;
  mergeWest: boolean;
  mergeNW: boolean;
  mergeNE: boolean;
  mergeSW: boolean;
  mergeSE: boolean;
  floors: HotelFloorSlab[];
  stairs: HotelStairFlight[];
}

export interface RotatedFloorSlab {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
  y: number;
}

export interface RotatedStairFlight {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
  axis: 'u' | 'v';
  dir: 1 | -1;
  yLow: number;
  yHigh: number;
}

export interface MonorailStationZone {
  worldX: number;
  worldZ: number;
  stationName: string;
  stationIdx: number;
  rotY: number;
  platMinU: number;
  platMaxU: number;
  nwPlatMinV: number;
  nwPlatMaxV: number;
  sePlatMinV: number;
  sePlatMaxV: number;
  floorY: number;
  floors: RotatedFloorSlab[];
  stairs: RotatedStairFlight[];
  stationLights?: ConeLightData[];
}

export interface HarborWalkableZone {
  worldX: number;
  worldZ: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floors: HotelFloorSlab[];
  stairs: HotelStairFlight[];
}

export type PlazaArchVariant = 'classical' | 'art_nouveau' | 'mixed';
export type PlazaCenterpieceVariant = 'fountain' | 'art_deco_sculpture' | 'sunken_meeting';

export interface PlazaVariantInfo {
  archVariant: PlazaArchVariant;
  centerpiece: PlazaCenterpieceVariant;
  artDecoStyle: 0 | 1 | 2;
  hasLowWalls: boolean;
}

export interface PlazaNeighbors {
  north: boolean;
  south: boolean;
  east: boolean;
  west: boolean;
  nw: boolean;
  ne: boolean;
  sw: boolean;
  se: boolean;
}

export interface PlazaSunkenZone {
  worldX: number;
  worldZ: number;
  rotSteps: number;
  basinHalf: number;
  floorY: number;
  stairs: HotelStairFlight[];
}

export interface GreenYardSignalHeadMeshes {
  end: 'west' | 'east';
  slot?: number;
  track?: 0 | 1;
  redLens: THREE.Mesh;
  yellowLens?: THREE.Mesh;
  greenLens: THREE.Mesh;
}

export interface GreenYardMimicLampMeshes {
  slot: number;
  lamp: THREE.Mesh;
}

export interface GreenYardSignalRig {
  gantryHeads: GreenYardSignalHeadMeshes[];
  portalHeads: GreenYardSignalHeadMeshes[];
  mimicLamps: GreenYardMimicLampMeshes[];
}

export type EmpireCranePhase =
  | 'AT_BOTTOM'
  | 'LIFTING'
  | 'AT_TOP'
  | 'LOWERING'
  | 'AT_MID'
  | 'CALLING_TO_MID';

export interface EmpireSiteZone {
  worldX: number;
  worldZ: number;
  floors: HotelFloorSlab[];
  stairs: HotelStairFlight[];
  craneMinX: number;
  craneMaxX: number;
  craneMinZ: number;
  craneMaxZ: number;
  craneBottomY: number;
  craneMidY: number;
  craneTopY: number;
  craneCurrentY: number;
  craneVelY: number;
  craneDir: 1 | -1;
  craneTargetY: number;
  cranePhase: EmpireCranePhase;
  craneTriggerTimer: number;
  craneExitedBottom: boolean;
  craneExitedMid: boolean;
  craneExitedTop: boolean;
  craneGateClosed: number;
  cranePlatformGroup: THREE.Group;
  craneCableLeftMesh: THREE.Mesh;
  craneCableRightMesh: THREE.Mesh;
  craneCableTopY: number;
  craneNorthGateMesh: THREE.Mesh;
  craneSouthGateMesh: THREE.Mesh;
  craneNorthGateCollider: CollisionBox;
  craneSouthGateCollider: CollisionBox;
  craneWestRailCollider: CollisionBox;
  craneEastRailCollider: CollisionBox;
  craneMidBridgeGateCollider: CollisionBox;
  craneTopBridgeGateCollider: CollisionBox;
  siteGroundGroup: THREE.Group;
  craneWinchDrum?: THREE.Object3D;
  craneBeaconMat?: THREE.MeshStandardMaterial;
  craneLightAnchor?: LightAnchor;
}

export interface CityBlockRecord {
  key: string;
  bx: number;
  bz: number;
  kind:
    | 'hotel'
    | 'district'
    | 'plaza'
    | 'garden'
    | 'waterfront'
    | 'ocean'
    | 'union'
    | 'storefront'
    | 'brownstone'
    | 'green_yard'
    | 'west_terminal'
    | 'small_house'
    | 'park'
    | 'village'
    | 'farm'
    | 'red_yard'
    | 'botanical'
    | 'empire'
    | 'chatsworth'
    | 'mountain'
    | 'scrub_grass'
    | 'rocky_dirt'
    | 'rock_formation'
    | 'river'
    | 'industrial'
    | 'industrial_yard';
  name: string;
  group: THREE.Group;
  surfaceGroup: THREE.Group;
  undergroundGroup?: THREE.Group;
  hotelShellGroup?: THREE.Group;
  hotelInteriorGroup?: THREE.Group;
  boundingBox: THREE.Box3;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  artifacts: WorldArtifact[];
  subwayStation?: SubwayStationZone;
  southSubwayEntrance?: THREE.Vector3;
  redLoopEntrance?: THREE.Vector3;
  hotelInterior?: HotelInteriorZone;
  romanGarden?: RomanGardenZone;
  harborWalkable?: HarborWalkableZone;
  monorailStation?: MonorailStationZone;
  plazaSunken?: PlazaSunkenZone;
  empireSite?: EmpireSiteZone;
  plazaVariant?: PlazaVariantInfo;
  plazaNeighbors?: PlazaNeighbors;
  hasMonorail?: boolean;
  monorailGroup?: THREE.Group;
  unionClockHands?: Array<{ hourPivot: THREE.Object3D; minutePivot: THREE.Object3D }>;
  windmillRotors?: Array<{ rotor: THREE.Object3D; phase: number }>;
  tardisBeacon?: {
    mat: THREE.MeshStandardMaterial;
    phase: number;
    pulseRate: number;
    minEmissive: number;
    maxEmissive: number;
  };
  hasDiagonalTunnel?: boolean;
  hasBlueTunnel?: boolean;
  blueOnly?: boolean;
  blueStation?: BlueStationZone;
  beachWaterMesh?: THREE.Mesh;
  cargoShipGroup?: THREE.Group;
  cargoShipShadowMesh?: THREE.Mesh;
  cargoShipShadowBounds?: THREE.Box3;
  cargoShipOccluders?: StaticOccluderRecord[];
  monorailShadowMesh?: THREE.Mesh;
  monorailShadowBounds?: THREE.Box3;
  streetcarShadowMesh?: THREE.Mesh;
  streetcarShadowBounds?: THREE.Box3;
  westRailShadowMesh?: THREE.Mesh;
  westRailShadowBounds?: THREE.Box3;
  shadowVolumeMesh?: THREE.Mesh;
  shadowVolumeBounds?: THREE.Box3;
  hotelInteriorShadowMesh?: THREE.Mesh;
  surfaceOccluders?: StaticOccluderRecord[];
  undergroundOccluders?: StaticOccluderRecord[];
  tunnelLights?: ConeLightData[];
  greenYardSignals?: GreenYardSignalRig;
  greenYardLights?: ConeLightData[];
  carHeadlights?: StaticCarHeadlightRig[];
  parkedCar?: TrafficVehicleObstacle;
  parkedCars?: TrafficVehicleObstacle[];
  rainSpouts?: RainSpoutPoint[];
  rainShelters?: RainShelterBox[];
  ladders?: WorldLadder[];
  lightAnchors: LightAnchor[];
  /** Incremental interior geometry & perspective-light shadow bake steps drained as the player approaches. */
  deferredInteriorSteps?: Array<() => void>;
  deferredInteriorCursor?: number;
}

export type WaterShaderMode = 'waves' | 'specular' | 'flat';
export type HighlightsMode = 'off' | 'on' | 'auto';
export type FidelityMode = 'auto' | 'low' | 'high';
export type FidelityLevel = 'low' | 'high';

/** Player eye position (world metres) and view angles (radians). */
export interface PlayerPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export interface WorldLadder {
  id: string;
  label: string;
  /** World-space standing spot at the base of the ladder */
  bottomX: number;
  bottomY: number;
  bottomZ: number;
  /** World-space standing spot safely inside the upper walkable platform */
  topX: number;
  topY: number;
  topZ: number;
  /** World-space climb-axis position directly in front of the rungs (bottom) */
  climbX: number;
  climbZ: number;
  /** Optional top climb-axis position for tapered/sloped tower ladders (defaults to climbX/climbZ) */
  climbTopX?: number;
  climbTopZ?: number;
  /** Optional vertical climb speed in m/s (defaults to 2.75 m/s) */
  climbSpeed?: number;
  /** Camera yaw (rad) looking directly into the ladder rungs */
  faceYaw: number;
}

export interface LadderPromptState {
  ladderId: string;
  label: string;
  action: 'ascend' | 'descend';
  climbing: boolean;
  progress: number;
}

export interface ExplorerTelemetry {
  intersection: string;
  districtLabel: string;
  bearingLabel: string;
  nearestLandmark: string;
  unionStationDist: number;
  discoveredCount: number;
  totalSeenInWorld: number;
  flashlightOn: boolean;
  highlightsEnabled: boolean;
  highlightsMode: HighlightsMode;
  fidelityMode: FidelityMode;
  fidelityLevel: FidelityLevel;
  waterShaderMode: WaterShaderMode;
  weatherMode: WeatherMode;
  wireframeMode: boolean;
  zephyrDisabled: boolean;
  fountainParticleScale: number;
  fps: number;
  frameTimeMs: number;
  renderCalls: number;
  renderTriangles: number;
  ridingAirship: boolean;
  ridingSpruceGoose?: boolean;
  ridingVehicle?: 'truck' | 'car' | null;
  ridingTelescope?: boolean;
  telescopeEyepieceActive?: boolean;
  ridePrompt?: string | null;
  ladderPrompt?: LadderPromptState | null;
  isPointerLocked: boolean;
  hoveredArtifact: WorldArtifact | null;
}

export interface DiscoveredEntry {
  instanceId: string;
  template: StoryArtifactTemplate;
  locationName: string;
  intersection: string;
  discoveredAt: string;
}
