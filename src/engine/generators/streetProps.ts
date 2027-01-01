import * as THREE from 'three';
import { STREET_LETTERS } from '../../data/historicalArchive';
import {
  CollisionBox,
  LightAnchor,
  StoryArtifactTemplate,
  WorldArtifact,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import { MaterialLibrary } from '../materials';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  STREET_WIDTH,
  getCityZone,
  isInsideOppositeUnionPlatform,
  isWildernessBlock,
  localToWorldXZ,
} from './shared';
import { isNearMonorailColumnFoot } from './monorailPath';
import { isTruckEWRoadOpen, isTruckNSRoadOpen } from './truckYards';
import { isPointInWestRailClearance } from './westRailNetwork';
import {
  VAN_COLOR_CINDER_LOW,
  VAN_COLOR_CINDER_MID,
  VAN_COLOR_IRON,
  VAN_COLOR_WOOD,
  VAN_FRONT_WHEEL_X,
  VAN_FRONT_WHEEL_Y,
  VAN_FRONT_WHEEL_Z,
  VAN_HEADLIGHT_X,
  VAN_HEADLIGHT_Y,
  VAN_HEADLIGHT_Z,
  VAN_REAR_DOOR_HINGE_Z,
  VAN_REAR_WHEEL_X,
  VAN_REAR_WHEEL_Y,
  VAN_REAR_WHEEL_Z,
  bakeStreamlinerVanGroup,
  buildMergedVanWheelGeometry,
  buildStreamlinerVanOccluderSpecs,
  populateStreamlinerVanBody,
  paintGeometryVertexColor,
  resolveVanColors,
} from './streamlinerVan';
import {
  bakeVintageCarGroup,
  populateVintageCarBody,
} from './vintageCar';
import {
  PersonShadowSpec,
  PersonStyle,
  PersonZone,
  createPeopleGenerator,
} from './people';
import { PeopleShatterSystem, createPeopleShatterSystem } from '../peopleShatter';

export type { PersonShadowSpec, PersonStyle, PersonZone };

export interface StreetCrowdOptions {
  /** Override city zone wardrobe selection (defaults to getCityZone(bx, bz)). */
  zone?: PersonZone;
  /** Maximum number of people to place from the candidate spots list. */
  maxCount?: number;
  /** Optional world-space colliders to avoid overlapping when picking a spot. */
  colliders?: CollisionBox[];
  /** Horizontal clearance radius around colliders in meters (default 0.65). */
  colliderPad?: number;
}

export interface TruckBuildOptions {
  variantIdx?: number;
  withCargo?: boolean;
  isDead?: boolean;
  /** [frontLeft, frontRight, rearLeft, rearRight]; false = wheel missing & supported on blocks */
  wheelMask?: [boolean, boolean, boolean, boolean];
}

export interface StreetPropsGenerator {
  lampGlobeGeo: THREE.SphereGeometry;
  ledgerBookGeo: THREE.BoxGeometry;
  ledgerPenGeo: THREE.CylinderGeometry;
  peopleShatter: PeopleShatterSystem;
  buildStreetlamp: (matsLib: MaterialLibrary) => THREE.Group;
  buildVintageCar: (
    matsLib: MaterialLibrary,
    isTaxi: boolean,
    variantIdx?: number,
    lightsOn?: boolean
  ) => THREE.Group;
  build1920sTruck: (
    matsLib: MaterialLibrary,
    options?: TruckBuildOptions
  ) => THREE.Group;
  build1930sCargoVan: (
    matsLib: MaterialLibrary,
    options?: TruckBuildOptions
  ) => THREE.Group;
  buildArmchair: (matsLib: MaterialLibrary) => THREE.Group;
  buildLuggageStack: (matsLib: MaterialLibrary) => THREE.Group;
  buildGlamorousPerson: (
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number
  ) => {
    group: THREE.Group;
    highDetailGroup: THREE.Group;
    midLodGroup: THREE.Group;
    lodGroup: THREE.Group;
    letterOffset: THREE.Vector3;
    shadowSpecs: PersonShadowSpec[];
  };
  buildArtifactProp: (
    template: StoryArtifactTemplate,
    instanceId: string,
    blockKey: string,
    locationName: string,
    worldPosition: THREE.Vector3,
    withPedestal: boolean,
    isUnderground: boolean,
    lightAnchors: LightAnchor[],
    hotelKey?: string
  ) => { group: THREE.Group; artifact: WorldArtifact };
  placeStreetCrowdAndLetters: (
    targetGroup: THREE.Group,
    spots: Array<{ x: number; z: number; y: number; rotY: number; withLetter: boolean }>,
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rotSteps: number,
    key: string,
    locationName: string,
    rng: () => number,
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    crowdCasters?: StaticShadowCaster[],
    options?: StreetCrowdOptions
  ) => void;
  pushLuggageCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    rotY: number
  ) => void;
  pushArmchairCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    rotY: number
  ) => void;
  pushVintageCarCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    carX: number,
    carZ: number,
    carRotY: number,
    baseY?: number
  ) => void;
  push1920sTruckCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    truckX: number,
    truckZ: number,
    truckRotY: number,
    baseY?: number
  ) => void;
  push1930sCargoVanCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    vanX: number,
    vanZ: number,
    vanRotY: number,
    baseY?: number
  ) => void;
}

export function createStreetPropsGenerator(ctx: CityBuilderContext): StreetPropsGenerator {
  const {
    seed,
    mats,
    regGeo,
    redSigMat,
    carLampMat,
    pushStaticBoxCaster,
    isPointInStreetcarClearance,
  } = ctx;

  const peopleGen = createPeopleGenerator(mats, regGeo);
  const peopleShatter = createPeopleShatterSystem(peopleGen, mats);

  const _poseBlockObj = new THREE.Object3D();
  const _partOffsetMat = new THREE.Matrix4();
  const _partLocalMat = new THREE.Matrix4();
  const _partQuat = new THREE.Quaternion();
  const _partEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _partScale = new THREE.Vector3(1, 1, 1);

  // Composite Streetlamp Parts (bottom-center pivot)
  const lampBaseGeo = regGeo(new THREE.CylinderGeometry(0.22, 0.34, 0.85, 8));
  const lampPoleGeo = regGeo(new THREE.CylinderGeometry(0.08, 0.12, 4.4, 8));
  const lampNeckGeo = regGeo(new THREE.CylinderGeometry(0.28, 0.12, 0.45, 8));
  const lampGlobeGeo = regGeo(new THREE.SphereGeometry(0.28, 10, 10));
  const lampCapGeo = regGeo(new THREE.ConeGeometry(0.34, 0.35, 8));

  // Volumetric forward headlight beam shared by lit static sedans and streamliner cargo vans
  const carHeadlightBeamGeo = regGeo(
    new THREE.CylinderGeometry(0.09, 1.75, 11.5, 20, 6, true)
  );
  carHeadlightBeamGeo.rotateX(-Math.PI / 2);
  carHeadlightBeamGeo.translate(0, 0, 5.75);
  const carTailLampGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 8));
  carTailLampGeo.rotateX(Math.PI / 2);

  // Composite 1920s Harbor Flatbed / Stake-Bed Cargo Truck Geometries (scaled 1.2x + hollow cab interior)
  const TS = 1.2;
  const truckFrameRailGeo = regGeo(new THREE.BoxGeometry(0.12 * TS, 0.16 * TS, 5.15 * TS));
  const truckBumperGeo = regGeo(new THREE.BoxGeometry(1.96 * TS, 0.16 * TS, 0.14 * TS));
  const truckCrankGeo = regGeo(new THREE.CylinderGeometry(0.035 * TS, 0.035 * TS, 0.22 * TS, 8));
  truckCrankGeo.rotateX(Math.PI / 2);
  const truckHoodGeo = regGeo(new THREE.BoxGeometry(0.94 * TS, 0.78 * TS, 1.24 * TS));
  const truckHoodCapGeo = regGeo(new THREE.BoxGeometry(0.9 * TS, 0.1 * TS, 1.26 * TS));
  const truckRadShellGeo = regGeo(new THREE.BoxGeometry(0.92 * TS, 0.88 * TS, 0.16 * TS));
  const truckRadCoreGeo = regGeo(new THREE.BoxGeometry(0.74 * TS, 0.72 * TS, 0.06 * TS));
  const truckRadCapGeo = regGeo(new THREE.CylinderGeometry(0.065 * TS, 0.075 * TS, 0.09 * TS, 10));

  // Hollow 1920s truck cab panels + transparent windshield & rear window + interior details
  const truckCabFloorGeo = regGeo(new THREE.BoxGeometry(1.74, 0.08, 1.02));
  const truckCabFirewallGeo = regGeo(new THREE.BoxGeometry(1.8, 0.88, 0.08));
  const truckCabDoorGeo = regGeo(new THREE.BoxGeometry(0.1, 0.92, 0.94));
  const truckCabDoorCardGeo = regGeo(new THREE.BoxGeometry(0.04, 0.76, 0.8));
  const truckCabDoorHandleGeo = regGeo(new THREE.BoxGeometry(0.04, 0.036, 0.16));
  const truckCabBackLowerGeo = regGeo(new THREE.BoxGeometry(1.8, 0.98, 0.11));
  const truckCabBackHeaderGeo = regGeo(new THREE.BoxGeometry(1.8, 0.24, 0.11));
  const truckCabBackPillarGeo = regGeo(new THREE.BoxGeometry(0.34, 0.65, 0.08));
  const truckRearGlassGeo = regGeo(new THREE.BoxGeometry(1.0, 0.58, 0.02));
  const truckCabPostGeo = regGeo(new THREE.BoxGeometry(0.096, 0.86, 0.096));
  const truckCabRoofGeo = regGeo(new THREE.BoxGeometry(1.74 * TS, 0.1 * TS, 1.12 * TS));
  const truckCabHeadlinerGeo = regGeo(new THREE.BoxGeometry(1.72, 0.028, 0.82));
  const truckCabVisorGeo = regGeo(new THREE.BoxGeometry(1.66 * TS, 0.05 * TS, 0.36 * TS));
  const truckWindshieldRailGeo = regGeo(new THREE.BoxGeometry(1.68, 0.07, 0.08));
  const truckWindshieldMullionGeo = regGeo(new THREE.BoxGeometry(0.05, 0.72, 0.08));
  const truckWindshieldGlassGeo = regGeo(new THREE.BoxGeometry(1.64, 0.7, 0.02));
  const truckDashGeo = regGeo(new THREE.BoxGeometry(1.7, 0.3, 0.22));
  const truckInstrumentPlateGeo = regGeo(new THREE.BoxGeometry(0.54, 0.15, 0.04));
  const truckDialGeo = regGeo(new THREE.CylinderGeometry(0.046, 0.046, 0.03, 10));
  truckDialGeo.rotateX(Math.PI / 2);
  const truckSeatBaseGeo = regGeo(new THREE.BoxGeometry(1.6, 0.17, 0.46));
  const truckSeatGeo = regGeo(new THREE.BoxGeometry(1.64, 0.21, 0.52));
  const truckSeatBackGeo = regGeo(new THREE.BoxGeometry(1.64, 0.62, 0.13));
  const truckSteerColGeo = regGeo(new THREE.CylinderGeometry(0.034, 0.034, 0.88, 8));
  const truckSteerWheelGeo = regGeo(new THREE.TorusGeometry(0.22, 0.026, 6, 14));
  const truckSteerSpokeGeo = regGeo(new THREE.BoxGeometry(0.4, 0.026, 0.026));
  const truckShiftLeverGeo = regGeo(new THREE.CylinderGeometry(0.018, 0.02, 0.64, 6));
  const truckShiftKnobGeo = regGeo(new THREE.SphereGeometry(0.04, 8, 6));
  const truckBrakeLeverGeo = regGeo(new THREE.CylinderGeometry(0.016, 0.018, 0.52, 6));
  const truckPedalGeo = regGeo(new THREE.BoxGeometry(0.07, 0.12, 0.03));

  const truckFenderTopGeo = regGeo(new THREE.BoxGeometry(0.42 * TS, 0.06 * TS, 0.86 * TS));
  const truckFenderSlopeGeo = regGeo(new THREE.BoxGeometry(0.4 * TS, 0.06 * TS, 0.58 * TS));
  const truckRunBoardGeo = regGeo(new THREE.BoxGeometry(0.36 * TS, 0.06 * TS, 1.14 * TS));
  const truckBedDeckGeo = regGeo(new THREE.BoxGeometry(2.0 * TS, 0.14 * TS, 2.92 * TS));
  const truckBedBeamGeo = regGeo(new THREE.BoxGeometry(1.86 * TS, 0.14 * TS, 0.14 * TS));
  const truckStakePostGeo = regGeo(new THREE.BoxGeometry(0.08 * TS, 1.12 * TS, 0.08 * TS));
  const truckSideSlatGeo = regGeo(new THREE.BoxGeometry(0.055 * TS, 0.16 * TS, 2.76 * TS));
  const truckFrontSlatGeo = regGeo(new THREE.BoxGeometry(1.76 * TS, 0.16 * TS, 0.055 * TS));
  const truckTailgateGeo = regGeo(new THREE.BoxGeometry(1.9 * TS, 0.52 * TS, 0.075 * TS));
  const truckLampStalkGeo = regGeo(new THREE.CylinderGeometry(0.028 * TS, 0.032 * TS, 0.34 * TS, 8));
  const truckLampBarGeo = regGeo(new THREE.CylinderGeometry(0.022 * TS, 0.022 * TS, 1.36 * TS, 8));
  truckLampBarGeo.rotateZ(Math.PI / 2);
  const truckDrumLampGeo = regGeo(new THREE.CylinderGeometry(0.14 * TS, 0.115 * TS, 0.24 * TS, 14));
  truckDrumLampGeo.rotateX(Math.PI / 2);
  const truckLampLensGeo = regGeo(new THREE.SphereGeometry(0.125 * TS, 10, 8));
  const truckFrontTireGeo = regGeo(new THREE.TorusGeometry(0.32 * TS, 0.11 * TS, 10, 18));
  truckFrontTireGeo.rotateY(Math.PI / 2);
  const truckFrontRimGeo = regGeo(new THREE.CylinderGeometry(0.27 * TS, 0.27 * TS, 0.16 * TS, 12));
  truckFrontRimGeo.rotateZ(Math.PI / 2);
  const truckRearTireGeo = regGeo(new THREE.TorusGeometry(0.37 * TS, 0.135 * TS, 10, 18));
  truckRearTireGeo.rotateY(Math.PI / 2);
  const truckRearRimGeo = regGeo(new THREE.CylinderGeometry(0.31 * TS, 0.31 * TS, 0.24 * TS, 12));
  truckRearRimGeo.rotateZ(Math.PI / 2);
  const truckHubCapGeo = regGeo(new THREE.CylinderGeometry(0.085 * TS, 0.095 * TS, 0.14 * TS, 10));
  truckHubCapGeo.rotateZ(Math.PI / 2);
  const truckCargoCrateGeo = regGeo(new THREE.BoxGeometry(0.84 * TS, 0.72 * TS, 0.84 * TS));
  const truckCargoBarrelGeo = regGeo(new THREE.CylinderGeometry(0.32 * TS, 0.32 * TS, 0.88 * TS, 12));
  const truckAxleGeo = regGeo(new THREE.CylinderGeometry(0.055 * TS, 0.055 * TS, 1.72 * TS, 8));
  truckAxleGeo.rotateZ(Math.PI / 2);
  const truckBrakeDrumGeo = regGeo(new THREE.CylinderGeometry(0.18 * TS, 0.18 * TS, 0.14 * TS, 12));
  truckBrakeDrumGeo.rotateZ(Math.PI / 2);
  const truckCinderBlockLowGeo = regGeo(new THREE.BoxGeometry(0.38 * TS, 0.22 * TS, 0.26 * TS));
  const truckCinderBlockMidGeo = regGeo(new THREE.BoxGeometry(0.34 * TS, 0.2 * TS, 0.23 * TS));
  const truckTimberShimGeo = regGeo(new THREE.BoxGeometry(0.42 * TS, 0.08 * TS, 0.22 * TS));
  const vanBrakeDrumGeo = regGeo(
    paintGeometryVertexColor(truckBrakeDrumGeo.clone(), VAN_COLOR_IRON)
  );
  const vanCinderLowGeo = regGeo(
    paintGeometryVertexColor(truckCinderBlockLowGeo.clone(), VAN_COLOR_CINDER_LOW)
  );
  const vanCinderMidGeo = regGeo(
    paintGeometryVertexColor(truckCinderBlockMidGeo.clone(), VAN_COLOR_CINDER_MID)
  );
  const vanTimberShimGeo = regGeo(
    paintGeometryVertexColor(truckTimberShimGeo.clone(), VAN_COLOR_WOOD)
  );

  // Composite Hotel Interior & Street Props
  const chairSeatGeo = regGeo(new THREE.BoxGeometry(1.05, 0.42, 1.0));
  const chairBackGeo = regGeo(new THREE.BoxGeometry(1.05, 0.78, 0.24));
  const chairArmGeo = regGeo(new THREE.BoxGeometry(0.2, 0.56, 0.96));
  const trunkBodyGeo = regGeo(new THREE.BoxGeometry(1.15, 0.72, 0.68));
  const trunkStrapGeo = regGeo(new THREE.BoxGeometry(1.18, 0.75, 0.1));
  const hitBoxGeo = regGeo(new THREE.BoxGeometry(1.7, 1.7, 1.7));

  // Artifact 3D Prop Geometries
  const pedestalGeo = regGeo(new THREE.CylinderGeometry(0.32, 0.42, 0.85, 10));
  const pedestalTrimGeo = regGeo(new THREE.CylinderGeometry(0.35, 0.35, 0.06, 10));
  const ledgerBookGeo = regGeo(new THREE.BoxGeometry(0.52, 0.09, 0.38));
  const ledgerClaspGeo = regGeo(new THREE.BoxGeometry(0.12, 0.1, 0.08));
  const ledgerPenGeo = regGeo(new THREE.CylinderGeometry(0.015, 0.008, 0.32, 6));
  const watchBodyGeo = regGeo(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 16));
  const radioBoxGeo = regGeo(new THREE.BoxGeometry(0.46, 0.34, 0.28));
  const radioDialGeo = regGeo(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 12));
  radioDialGeo.rotateX(Math.PI / 2);
  const blueprintRollGeo = regGeo(new THREE.CylinderGeometry(0.07, 0.07, 0.58, 10));
  blueprintRollGeo.rotateZ(Math.PI / 2);
  const keyringTorusGeo = regGeo(new THREE.TorusGeometry(0.16, 0.025, 8, 16));
  keyringTorusGeo.rotateX(Math.PI / 2);
  const brassTagGeo = regGeo(new THREE.BoxGeometry(0.18, 0.02, 0.12));
  const keyBladeGeo = regGeo(new THREE.BoxGeometry(0.18, 0.02, 0.05));
  const glintGeo = regGeo(new THREE.OctahedronGeometry(0.075, 0));

  // Street Letter 3D Prop Geometries
  const letterSheetGeo = regGeo(new THREE.BoxGeometry(0.28, 0.012, 0.36));
  const letterEnvelopeGeo = regGeo(new THREE.BoxGeometry(0.27, 0.016, 0.16));
  const letterWaxSealGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.036, 0.012, 12));

  const pushLuggageCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    rotY: number
  ) => {
    pushStaticBoxCaster(casters, cx, cz, rotSteps, lx, ly + 0.36, lz, 1.15, 0.72, 0.68, 0, rotY, 0);
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const topX = lx + 0.08 * cosR + 0.04 * sinR;
    const topZ = lz - 0.08 * sinR + 0.04 * cosR;
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      topX,
      ly + 0.99,
      topZ,
      0.87,
      0.55,
      0.52,
      0,
      rotY + 0.24,
      0
    );
  };

  const pushArmchairCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    ly: number,
    lz: number,
    rotY: number
  ) => {
    pushStaticBoxCaster(casters, cx, cz, rotSteps, lx, ly + 0.21, lz, 1.05, 0.42, 1.0, 0, rotY, 0);
    const sinR = Math.sin(rotY);
    const cosR = Math.cos(rotY);
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      lx - 0.38 * sinR,
      ly + 0.72,
      lz - 0.38 * cosR,
      1.05,
      0.78,
      0.24,
      0,
      rotY,
      0
    );
    for (const side of [-1, 1] as const) {
      const armOffsetX = side * 0.425;
      pushStaticBoxCaster(
        casters,
        cx,
        cz,
        rotSteps,
        lx + armOffsetX * cosR,
        ly + 0.52,
        lz - armOffsetX * sinR,
        0.2,
        0.56,
        0.96,
        0,
        rotY,
        0
      );
    }
  };

  const pushVintageCarCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    carX: number,
    carZ: number,
    carRotY: number,
    baseY = 0
  ) => {
    const sinR = Math.sin(carRotY);
    const cosR = Math.cos(carRotY);
    const pushLocal = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number
    ) => {
      pushStaticBoxCaster(
        casters,
        cx,
        cz,
        rotSteps,
        carX + lx * cosR + lz * sinR,
        baseY + ly,
        carZ - lx * sinR + lz * cosR,
        w,
        h,
        d,
        0,
        carRotY,
        0
      );
    };
    // Lower sculpted body, hood, fenders & trunk + front/rear wheel blocks (grounded shadows for low headlights)
    pushLocal(0, 0.76, 0.0, 1.9, 0.78, 4.32);
    pushLocal(0, 0.34, 1.42, 1.94, 0.64, 0.7);
    pushLocal(0, 0.34, -1.38, 1.94, 0.64, 0.7);
    // Crowned cabin roof slab
    pushLocal(0, 1.74, -0.32, 1.5, 0.11, 1.66);
    // Side A/B/C roof pillars so window frames cast crisp shadows across interior seats & road
    for (const side of [-1, 1] as const) {
      pushLocal(side * 0.7, 1.43, 0.55, 0.08, 0.52, 0.09);
      pushLocal(side * 0.7, 1.43, -0.24, 0.09, 0.52, 0.11);
      pushLocal(side * 0.7, 1.43, -1.14, 0.09, 0.54, 0.16);
    }
  };

  const push1920sTruckCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    truckX: number,
    truckZ: number,
    truckRotY: number,
    baseY = 0.14
  ) => {
    const sinR = Math.sin(truckRotY);
    const cosR = Math.cos(truckRotY);
    const pushLocal = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number
    ) => {
      pushStaticBoxCaster(
        casters,
        cx,
        cz,
        rotSteps,
        truckX + lx * cosR + lz * sinR,
        baseY + ly,
        truckZ - lx * sinR + lz * cosR,
        w,
        h,
        d,
        0,
        truckRotY,
        0
      );
    };
    // Scaled 1.2x hood + radiator + front fenders + front/rear wheel/axle blocks
    pushLocal(0, 1.14, 2.02, 1.68, 1.28, 1.78);
    pushLocal(0, 0.5, 1.76 * TS, 2.26, 0.96, 1.0);
    pushLocal(0, 0.58, -1.56 * TS, 2.38, 1.12, 1.16);
    // Hollow 1.2x cab: lower doors/beltline + roof + corner posts (leaves windshield/doors/rear window open to light!)
    pushLocal(0, 1.38, 0.864, 2.0, 1.0, 1.1);
    pushLocal(0, 2.81, 0.912, 2.08, 0.14, 1.36);
    for (const side of [-1, 1] as const) {
      pushLocal(side * 0.86, 2.31, 0.36, 0.22, 0.88, 0.14);
      pushLocal(side * 0.88, 2.31, 1.34, 0.12, 0.88, 0.12);
    }
    // Open-bed 1.2x stake flatbed: deck slab + left/right stake rails + front headboard
    pushLocal(0, 1.14, -1.488, 2.42, 0.22, 3.5);
    for (const side of [-1, 1] as const) {
      pushLocal(side * 1.15, 1.82, -1.488, 0.14, 1.14, 3.36);
    }
    pushLocal(0, 1.82, 0.18, 2.18, 1.14, 0.14);
  };

  const vanOccluderSpecs = buildStreamlinerVanOccluderSpecs(0);
  const push1930sCargoVanCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number,
    vanX: number,
    vanZ: number,
    vanRotY: number,
    baseY = 0.14
  ) => {
    const sinR = Math.sin(vanRotY);
    const cosR = Math.cos(vanRotY);
    const pushLocal = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number
    ) => {
      pushStaticBoxCaster(
        casters,
        cx,
        cz,
        rotSteps,
        vanX + lx * cosR + lz * sinR,
        baseY + ly,
        vanZ - lx * sinR + lz * cosR,
        w,
        h,
        d,
        0,
        vanRotY,
        0
      );
    };
    for (let i = 0; i < vanOccluderSpecs.length; i++) {
      const s = vanOccluderSpecs[i];
      pushLocal(s.x, s.y, s.z, s.w, s.h, s.d);
    }
    for (const side of [-1, 1] as const) {
      pushLocal(side * 0.49, 1.27, VAN_REAR_DOOR_HINGE_Z, 0.92, 0.98, 0.07);
    }
  };

  function buildStreetlamp(matsLib: MaterialLibrary): THREE.Group {
    const g = new THREE.Group();
    const base = new THREE.Mesh(lampBaseGeo, matsLib.rustedIron);
    base.position.y = 0.425;
    const pole = new THREE.Mesh(lampPoleGeo, matsLib.rustedIron);
    pole.position.y = 3.0;
    const neck = new THREE.Mesh(lampNeckGeo, matsLib.agedBrass);
    neck.position.y = 5.35;
    const globe = new THREE.Mesh(lampGlobeGeo, matsLib.windowWarmLit);
    globe.position.y = 5.7;
    const cap = new THREE.Mesh(lampCapGeo, matsLib.verdigrisCopper);
    cap.position.y = 6.08;
    g.add(base, pole, neck, globe, cap);
    return g;
  }

  const staticCarCache = new Map<
    string,
    Array<{ geo: THREE.BufferGeometry; mat: THREE.Material }>
  >();

  function buildVintageCar(
    matsLib: MaterialLibrary,
    isTaxi: boolean,
    variantIdx = 0,
    lightsOn = true
  ): THREE.Group {
    const normVariant = isTaxi ? 0 : 1 + (Math.abs(variantIdx) % 4);
    const cacheKey = `${normVariant}_${lightsOn ? 1 : 0}`;
    let bakedParts = staticCarCache.get(cacheKey);
    if (!bakedParts) {
      const tempGroup = new THREE.Group();
      const tmpGeos: THREE.BufferGeometry[] = [];
      populateVintageCarBody(tempGroup, tmpGeos, matsLib, {
        variantIdx: normVariant,
        bodyPivotY: 0,
        includeStaticRearDoors: true,
        includeStaticWheels: true,
        includeStaticTailLamps: true,
        lightsOn,
      });
      bakedParts = bakeVintageCarGroup(tempGroup, tmpGeos, regGeo);
      staticCarCache.set(cacheKey, bakedParts);
    }

    const g = new THREE.Group();
    for (let i = 0; i < bakedParts.length; i++) {
      g.add(new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat));
    }

    if (lightsOn) {
      for (const side of [-1, 1] as const) {
        const beam = new THREE.Mesh(carHeadlightBeamGeo, matsLib.carHeadlightBeam);
        beam.position.set(side * 0.66, 0.87, 2.09);
        beam.rotation.x = 0.055;
        g.add(beam);
      }
    }
    return g;
  }

  function build1920sTruck(
    matsLib: MaterialLibrary,
    options: TruckBuildOptions = {}
  ): THREE.Group {
    const {
      variantIdx = 0,
      withCargo = true,
      isDead = false,
      wheelMask = isDead ? [false, false, false, false] : [true, true, true, true],
    } = options;

    const g = new THREE.Group();
    const bodyGroup = new THREE.Group();
    g.add(bodyGroup);

    const paintPool = matsLib.truckPaints.length > 0 ? matsLib.truckPaints : [matsLib.carSedanDark];
    const bodyMat = paintPool[Math.abs(variantIdx) % paintPool.length];
    const fenderMat = variantIdx % 3 === 0 ? bodyMat : matsLib.rustedIron;
    const radShellMat = isDead
      ? variantIdx % 2 === 0
        ? matsLib.verdigrisCopper
        : matsLib.rustedIron
      : matsLib.agedBrass;

    const [hasFL, hasFR, hasRL, hasRR] = wheelMask;
    const leftMissing = (hasFL ? 0 : 1) + (hasRL ? 0 : 1);
    const rightMissing = (hasFR ? 0 : 1) + (hasRR ? 0 : 1);
    const frontMissing = (hasFL ? 0 : 1) + (hasFR ? 0 : 1);
    const rearMissing = (hasRL ? 0 : 1) + (hasRR ? 0 : 1);
    if (isDead) {
      bodyGroup.rotation.z = (leftMissing - rightMissing) * 0.022;
      bodyGroup.rotation.x = (frontMissing - rearMissing) * 0.016;
      if (leftMissing + rightMissing === 4) {
        bodyGroup.position.y = 0.036;
      }
    }

    const addBody = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      bodyGroup.add(m);
      return m;
    };

    // Twin steel chassis frame rails + axles + heavy front iron bumper + hand-crank lug (1.2x scale)
    for (const side of [-1, 1] as const) {
      addBody(truckFrameRailGeo, matsLib.rustedIron, side * 0.48 * TS, 0.56 * TS, 0.0);
    }
    addBody(truckAxleGeo, matsLib.rustedIron, 0, 0.43 * TS, 1.76 * TS);
    addBody(truckAxleGeo, matsLib.rustedIron, 0, 0.5 * TS, -1.56 * TS);
    addBody(truckBumperGeo, matsLib.rustedIron, 0, 0.54 * TS, 2.6 * TS);
    addBody(
      truckCrankGeo,
      isDead ? matsLib.rustedIron : matsLib.agedBrass,
      0,
      0.64 * TS,
      2.68 * TS
    );

    // Tapered 1920s upright engine hood & tall radiator shell (1.2x scale)
    addBody(truckHoodGeo, bodyMat, 0, 1.18 * TS, 1.78 * TS);
    addBody(truckHoodCapGeo, bodyMat, 0, 1.6 * TS, 1.78 * TS);
    addBody(truckRadShellGeo, radShellMat, 0, 1.16 * TS, 2.44 * TS);
    addBody(truckRadCoreGeo, matsLib.rustedIron, 0, 1.16 * TS, 2.52 * TS);
    addBody(truckRadCapGeo, radShellMat, 0, 1.64 * TS, 2.44 * TS);

    // Hollow 1920s Cab (floorboard, firewall, left/right doors + interior panels, rear bulkhead w/ window, split windshield, roof & visor)
    addBody(truckCabFloorGeo, matsLib.weatheredWood, 0, 0.9, 0.85);
    addBody(truckCabFirewallGeo, bodyMat, 0, 1.41, 1.3);
    for (const side of [-1, 1] as const) {
      addBody(truckCabDoorGeo, bodyMat, side * 0.96, 1.41, 0.85);
      addBody(truckCabDoorCardGeo, matsLib.carInteriorLeather, side * 0.905, 1.41, 0.85);
      addBody(truckCabDoorHandleGeo, radShellMat, side * 1.03, 1.72, 0.62);
    }
    // Rear cab bulkhead with open transparent window aperture
    addBody(truckCabBackLowerGeo, bodyMat, 0, 1.42, 0.34);
    addBody(truckCabBackHeaderGeo, bodyMat, 0, 2.64, 0.34);
    for (const side of [-1, 1] as const) {
      addBody(truckCabBackPillarGeo, bodyMat, side * 0.71, 2.215, 0.34);
    }
    addBody(
      truckRearGlassGeo,
      isDead ? matsLib.carGlass : matsLib.vehicleWindowGlass,
      0,
      2.215,
      0.34
    );

    // 4 Corner cab posts + split windshield rails/mullion/transparent glass + roof + headliner + visor
    for (const px of [-0.92, 0.92]) {
      for (const pz of [0.465, 1.3]) {
        addBody(truckCabPostGeo, bodyMat, px, 2.31, pz);
      }
    }
    addBody(truckWindshieldRailGeo, bodyMat, 0, 2.7, 1.31);
    addBody(truckWindshieldRailGeo, bodyMat, 0, 1.92, 1.31);
    addBody(truckWindshieldMullionGeo, bodyMat, 0, 2.31, 1.31);
    addBody(
      truckWindshieldGlassGeo,
      isDead ? matsLib.carGlass : matsLib.vehicleWindowGlass,
      0,
      2.31,
      1.31
    );
    addBody(truckCabRoofGeo, matsLib.tarPaperRoof, 0, 2.34 * TS, 0.76 * TS);
    addBody(truckCabHeadlinerGeo, matsLib.weatheredWood, 0, 2.715, 0.84);
    addBody(truckCabVisorGeo, bodyMat, 0, 2.28 * TS, 1.38 * TS, 0.24, 0, 0);

    // Detailed 1920s Cab Interior: mahogany dash, brass gauges, upholstered bench seat & backrest, spoked wheel, shifters & pedals
    addBody(truckDashGeo, matsLib.mahoganyWood, 0, 1.66, 1.13);
    addBody(truckInstrumentPlateGeo, radShellMat, 0.36, 1.68, 1.015);
    addBody(truckDialGeo, isDead ? matsLib.rustedIron : matsLib.carDashGlow, 0.24, 1.68, 0.985);
    addBody(truckDialGeo, isDead ? matsLib.rustedIron : matsLib.carDashGlow, 0.48, 1.68, 0.985);
    addBody(truckSeatBaseGeo, matsLib.mahoganyWood, 0, 1.045, 0.69);
    addBody(truckSeatGeo, matsLib.carInteriorLeather, 0, 1.255, 0.69);
    addBody(truckSeatBackGeo, matsLib.carInteriorLeather, 0, 1.69, 0.49, -0.1, 0, 0);
    addBody(truckSteerColGeo, matsLib.rustedIron, 0.44, 1.54, 1.09, -0.56, 0, 0);
    addBody(
      truckSteerWheelGeo,
      matsLib.mahoganyWood,
      0.44,
      1.88,
      0.88,
      Math.PI * 0.5 - 0.56,
      0,
      0
    );
    addBody(truckSteerSpokeGeo, matsLib.rustedIron, 0.44, 1.88, 0.88, -0.56, 0, 0);
    addBody(truckShiftLeverGeo, matsLib.rustedIron, 0.04, 1.26, 0.99, -0.22, 0, 0);
    addBody(truckShiftKnobGeo, radShellMat, 0.04, 1.57, 0.92);
    addBody(truckBrakeLeverGeo, matsLib.rustedIron, -0.12, 1.2, 0.93, -0.18, 0, 0);
    for (const px of [0.28, 0.42, 0.56]) {
      addBody(truckPedalGeo, matsLib.rustedIron, px, 1.05, 1.18, -0.35, 0, 0);
    }

    // 1920s sheet-metal front mudguard fenders & running boards (1.2x scale)
    for (const side of [-1, 1] as const) {
      addBody(truckFenderTopGeo, fenderMat, side * 0.78 * TS, 0.96 * TS, 1.78 * TS);
      addBody(truckFenderSlopeGeo, fenderMat, side * 0.78 * TS, 0.82 * TS, 2.34 * TS, 0.48, 0, 0);
      addBody(truckFenderSlopeGeo, fenderMat, side * 0.78 * TS, 0.74 * TS, 1.24 * TS, -0.68, 0, 0);
      addBody(truckRunBoardGeo, matsLib.weatheredWood, side * 0.82 * TS, 0.52 * TS, 0.72 * TS);
    }

    // Weathered timber flatbed + cross beams + slatted stake-bed sides + tailgate (1.2x scale)
    addBody(truckBedDeckGeo, matsLib.weatheredWood, 0, 0.96 * TS, -1.24 * TS);
    for (const bz of [-2.4, -1.6, -0.8, -0.05]) {
      addBody(truckBedBeamGeo, matsLib.rustedIron, 0, 0.84 * TS, bz * TS);
    }
    for (const side of [-1, 1] as const) {
      for (const sz of [-2.62, -1.94, -1.25, -0.56, 0.14]) {
        if (isDead && side === 1 && sz === -2.62) continue;
        const stake = addBody(
          truckStakePostGeo,
          matsLib.weatheredWood,
          side * 1.0 * TS,
          1.56 * TS,
          sz * TS
        );
        if (isDead && sz === -1.94) {
          stake.rotation.z = side * 0.08;
        }
      }
      const slatYs = isDead ? [1.24, 1.56] : [1.24, 1.56, 1.88];
      for (const sy of slatYs) {
        const slat = addBody(
          truckSideSlatGeo,
          matsLib.weatheredWood,
          side * 0.92 * TS,
          sy * TS,
          -1.24 * TS
        );
        if (isDead && sy === 1.56 && side === 1) {
          slat.rotation.x = 0.04;
        }
      }
    }
    for (const sy of [1.24, 1.56, 1.88]) {
      addBody(truckFrontSlatGeo, matsLib.weatheredWood, 0, sy * TS, 0.15 * TS);
    }
    if (!isDead) {
      addBody(truckTailgateGeo, matsLib.weatheredWood, 0, 1.28 * TS, -2.69 * TS);
    } else if (variantIdx % 2 === 0) {
      addBody(truckTailgateGeo, matsLib.weatheredWood, 0, 0.68 * TS, -2.74 * TS, 0.14, 0, 0);
    }

    // Optional harbor cargo loaded toward the front of the stake bed (leaving open rear deck room!)
    if (withCargo && !isDead) {
      const c1 = addBody(
        truckCargoCrateGeo,
        matsLib.crateWood,
        -0.46 * TS,
        1.398 * TS,
        -0.46 * TS,
        0,
        0.08,
        0
      );
      c1.scale.set(0.92, 0.92, 0.92);
      const c2 = addBody(
        truckCargoCrateGeo,
        matsLib.crateWood,
        0.48 * TS,
        1.31 * TS,
        -0.52 * TS,
        0,
        -0.12,
        0
      );
      c2.scale.set(0.8, 0.78, 0.84);
      const barrel = addBody(
        truckCargoBarrelGeo,
        matsLib.rustedIron,
        -0.58 * TS,
        1.48 * TS,
        -1.22 * TS
      );
      barrel.scale.set(0.95, 0.95, 0.95);
    } else if (isDead && variantIdx % 2 === 1) {
      addBody(
        truckCargoBarrelGeo,
        matsLib.rustedIron,
        0.18 * TS,
        1.35 * TS,
        -1.35 * TS,
        Math.PI * 0.5,
        0.42,
        0
      );
    }

    // Brass-rimmed 1920s drum headlights (1.2x scale)
    addBody(truckLampBarGeo, matsLib.rustedIron, 0, 0.96 * TS, 2.4 * TS);
    for (const side of [-1, 1] as const) {
      addBody(truckLampStalkGeo, matsLib.rustedIron, side * 0.66 * TS, 0.9 * TS, 2.4 * TS);
      const pod = addBody(truckDrumLampGeo, radShellMat, side * 0.66 * TS, 1.08 * TS, 2.4 * TS);
      const lens = addBody(
        truckLampLensGeo,
        isDead ? matsLib.carGlass : carLampMat,
        side * 0.66 * TS,
        1.08 * TS,
        2.51 * TS
      );
      if (isDead && side === -1) {
        pod.rotation.set(0.24, -0.18, 0.22);
        lens.position.set(side * 0.64 * TS, 1.05 * TS, 2.5 * TS);
      }
      if (!isDead) {
        const beam = new THREE.Mesh(carHeadlightBeamGeo, matsLib.carHeadlightBeam);
        beam.position.set(side * 0.66 * TS, 1.08 * TS, 2.52 * TS);
        beam.rotation.x = 0.065;
        bodyGroup.add(beam);
      }
    }

    // Rear tail lantern
    addBody(
      carTailLampGeo,
      isDead ? matsLib.rustedIron : redSigMat,
      -0.72 * TS,
      0.78 * TS,
      -2.69 * TS
    );

    // Wheels (1.2x scale) or exposed brake drums + cinder blocks
    const wheelSlots: Array<{
      present: boolean;
      side: -1 | 1;
      isFront: boolean;
      x: number;
      y: number;
      z: number;
    }> = [
      { present: hasFL, side: -1, isFront: true, x: -0.86 * TS, y: 0.43 * TS, z: 1.76 * TS },
      { present: hasFR, side: 1, isFront: true, x: 0.86 * TS, y: 0.43 * TS, z: 1.76 * TS },
      { present: hasRL, side: -1, isFront: false, x: -0.9 * TS, y: 0.5 * TS, z: -1.56 * TS },
      { present: hasRR, side: 1, isFront: false, x: 0.9 * TS, y: 0.5 * TS, z: -1.56 * TS },
    ];

    for (let i = 0; i < wheelSlots.length; i++) {
      const slot = wheelSlots[i];
      if (slot.present) {
        addBody(
          slot.isFront ? truckFrontTireGeo : truckRearTireGeo,
          matsLib.carTire,
          slot.x,
          slot.y,
          slot.z
        );
        addBody(
          slot.isFront ? truckFrontRimGeo : truckRearRimGeo,
          bodyMat,
          slot.x,
          slot.y,
          slot.z
        );
        addBody(
          truckHubCapGeo,
          radShellMat,
          slot.x + slot.side * (slot.isFront ? 0.06 * TS : 0.08 * TS),
          slot.y,
          slot.z
        );
      } else {
        addBody(truckBrakeDrumGeo, matsLib.rustedIron, slot.side * 0.78 * TS, slot.y, slot.z);

        const blockX = slot.side * 0.52 * TS;
        const blockZ = slot.z + (slot.isFront ? -0.16 * TS : 0.2 * TS);
        const yawSign = (i % 2 === 0 ? 1 : -1) * slot.side;

        const bLow = new THREE.Mesh(truckCinderBlockLowGeo, matsLib.sootConcrete);
        bLow.position.set(blockX, 0.11 * TS, blockZ);
        bLow.rotation.y = yawSign * 0.11;

        const bMid = new THREE.Mesh(truckCinderBlockMidGeo, matsLib.rubbleStone);
        bMid.position.set(blockX + slot.side * 0.015 * TS, 0.322 * TS, blockZ - 0.01 * TS);
        bMid.rotation.y = -yawSign * 0.09;

        const shim = new THREE.Mesh(truckTimberShimGeo, matsLib.weatheredWood);
        shim.position.set(blockX, 0.464 * TS, blockZ);
        shim.rotation.y = yawSign * 0.06;

        g.add(bLow, bMid, shim);
      }
    }

    if (isDead && leftMissing + rightMissing >= 2) {
      const looseTire = new THREE.Mesh(truckFrontTireGeo, matsLib.carTire);
      looseTire.rotation.z = Math.PI * 0.5;
      looseTire.position.set(-1.38 * TS, 0.115 * TS, 0.45 * TS);
      const looseRim = new THREE.Mesh(truckFrontRimGeo, bodyMat);
      looseRim.rotation.z = Math.PI * 0.5;
      looseRim.position.set(-1.38 * TS, 0.115 * TS, 0.45 * TS);
      g.add(looseTire, looseRim);
    }

    return g;
  }

  const staticVanBodyCache = new Map<
    string,
    Array<{ geo: THREE.BufferGeometry; mat: THREE.Material }>
  >();

  const staticVanWheelCache = new Map<string, THREE.BufferGeometry>();
  const getStaticVanWheelGeo = (
    matsLib: MaterialLibrary,
    isFront: boolean,
    side: -1 | 1,
    chromeHex: number
  ): THREE.BufferGeometry => {
    const key = `${isFront ? 'f' : 'r'}_${side}_${chromeHex}`;
    let geo = staticVanWheelCache.get(key);
    if (!geo) {
      geo = buildMergedVanWheelGeometry(isFront, side, chromeHex, regGeo, matsLib);
      staticVanWheelCache.set(key, geo);
    }
    return geo;
  };
  let staticVanLiveWheelsetGeo: THREE.BufferGeometry | null = null;
  const getStaticVanLiveWheelsetGeo = (matsLib: MaterialLibrary): THREE.BufferGeometry => {
    if (staticVanLiveWheelsetGeo) return staticVanLiveWheelsetGeo;
    const tempGroup = new THREE.Group();
    const specs: Array<{ isFront: boolean; side: -1 | 1; x: number; y: number; z: number }> = [
      { isFront: true, side: -1, x: -VAN_FRONT_WHEEL_X, y: VAN_FRONT_WHEEL_Y, z: VAN_FRONT_WHEEL_Z },
      { isFront: true, side: 1, x: VAN_FRONT_WHEEL_X, y: VAN_FRONT_WHEEL_Y, z: VAN_FRONT_WHEEL_Z },
      { isFront: false, side: -1, x: -VAN_REAR_WHEEL_X, y: VAN_REAR_WHEEL_Y, z: VAN_REAR_WHEEL_Z },
      { isFront: false, side: 1, x: VAN_REAR_WHEEL_X, y: VAN_REAR_WHEEL_Y, z: VAN_REAR_WHEEL_Z },
    ];
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const m = new THREE.Mesh(
        getStaticVanWheelGeo(matsLib, s.isFront, s.side, 0xd9e1eb),
        matsLib.vanBodyLambert
      );
      m.position.set(s.x, s.y, s.z);
      tempGroup.add(m);
    }
    const baked = bakeStreamlinerVanGroup(tempGroup, [], regGeo);
    staticVanLiveWheelsetGeo = baked[0].geo;
    return staticVanLiveWheelsetGeo;
  };

  function build1930sCargoVan(
    matsLib: MaterialLibrary,
    options: TruckBuildOptions = {}
  ): THREE.Group {
    const {
      variantIdx = 0,
      withCargo = true,
      isDead = false,
      wheelMask = isDead ? [false, false, false, false] : [true, true, true, true],
    } = options;

    const normIdx = Math.abs(variantIdx) % 8;
    const { chromeHex } = resolveVanColors(normIdx, isDead);

    const cacheKey = `${normIdx}_${withCargo ? 1 : 0}_${isDead ? 1 : 0}`;
    let bakedBody = staticVanBodyCache.get(cacheKey);
    if (!bakedBody) {
      const tempGroup = new THREE.Group();
      const tmpGeos: THREE.BufferGeometry[] = [];
      populateStreamlinerVanBody(tempGroup, tmpGeos, matsLib, {
        variantIdx: normIdx,
        withCargo,
        isDead,
        bodyPivotY: 0,
        includeStaticRearDoors: true,
        includeStaticTailLamps: true,
      });
      bakedBody = bakeStreamlinerVanGroup(tempGroup, tmpGeos, regGeo);
      staticVanBodyCache.set(cacheKey, bakedBody);
    }

    const g = new THREE.Group();
    const bodyGroup = new THREE.Group();
    g.add(bodyGroup);

    const [hasFL, hasFR, hasRL, hasRR] = wheelMask;
    const leftMissing = (hasFL ? 0 : 1) + (hasRL ? 0 : 1);
    const rightMissing = (hasFR ? 0 : 1) + (hasRR ? 0 : 1);
    const frontMissing = (hasFL ? 0 : 1) + (hasFR ? 0 : 1);
    const rearMissing = (hasRL ? 0 : 1) + (hasRR ? 0 : 1);
    if (isDead) {
      bodyGroup.rotation.z = (leftMissing - rightMissing) * 0.022;
      bodyGroup.rotation.x = (frontMissing - rearMissing) * 0.016;
      if (leftMissing + rightMissing === 4) {
        bodyGroup.position.y = 0.036;
      }
    }

    for (let i = 0; i < bakedBody.length; i++) {
      const m = new THREE.Mesh(bakedBody[i].geo, bakedBody[i].mat);
      bodyGroup.add(m);
    }

    if (!isDead) {
      for (const side of [-1, 1] as const) {
        const beam = new THREE.Mesh(carHeadlightBeamGeo, matsLib.carHeadlightBeam);
        beam.position.set(side * VAN_HEADLIGHT_X, VAN_HEADLIGHT_Y, VAN_HEADLIGHT_Z);
        beam.rotation.x = 0.065;
        bodyGroup.add(beam);
      }
    }

    if (!isDead && hasFL && hasFR && hasRL && hasRR) {
      bodyGroup.add(new THREE.Mesh(getStaticVanLiveWheelsetGeo(matsLib), matsLib.vanBodyLambert));
    } else {
      const wheelSlots: Array<{
        present: boolean;
        side: -1 | 1;
        isFront: boolean;
        x: number;
        y: number;
        z: number;
      }> = [
        { present: hasFL, side: -1, isFront: true, x: -VAN_FRONT_WHEEL_X, y: VAN_FRONT_WHEEL_Y, z: VAN_FRONT_WHEEL_Z },
        { present: hasFR, side: 1, isFront: true, x: VAN_FRONT_WHEEL_X, y: VAN_FRONT_WHEEL_Y, z: VAN_FRONT_WHEEL_Z },
        { present: hasRL, side: -1, isFront: false, x: -VAN_REAR_WHEEL_X, y: VAN_REAR_WHEEL_Y, z: VAN_REAR_WHEEL_Z },
        { present: hasRR, side: 1, isFront: false, x: VAN_REAR_WHEEL_X, y: VAN_REAR_WHEEL_Y, z: VAN_REAR_WHEEL_Z },
      ];

      for (let i = 0; i < wheelSlots.length; i++) {
        const slot = wheelSlots[i];
        if (slot.present) {
          const wheel = new THREE.Mesh(
            getStaticVanWheelGeo(matsLib, slot.isFront, slot.side, chromeHex),
            matsLib.vanBodyLambert
          );
          wheel.position.set(slot.x, slot.y, slot.z);
          bodyGroup.add(wheel);
        } else {
          const drum = new THREE.Mesh(vanBrakeDrumGeo, matsLib.vanBodyLambert);
          drum.position.set(slot.side * 0.78, slot.y, slot.z);
          bodyGroup.add(drum);

          const blockX = slot.side * 0.56;
          const blockZ = slot.z + (slot.isFront ? -0.16 * TS : 0.2 * TS);
          const yawSign = (i % 2 === 0 ? 1 : -1) * slot.side;

          const bLow = new THREE.Mesh(vanCinderLowGeo, matsLib.vanBodyLambert);
          bLow.position.set(blockX, 0.11 * TS, blockZ);
          bLow.rotation.y = yawSign * 0.11;

          const bMid = new THREE.Mesh(vanCinderMidGeo, matsLib.vanBodyLambert);
          bMid.position.set(blockX + slot.side * 0.015 * TS, 0.305 * TS, blockZ - 0.01 * TS);
          bMid.rotation.y = -yawSign * 0.09;

          const shim = new THREE.Mesh(vanTimberShimGeo, matsLib.vanBodyLambert);
          shim.position.set(blockX, 0.432 * TS, blockZ);
          shim.rotation.y = yawSign * 0.06;

          g.add(bLow, bMid, shim);
        }
      }

      if (isDead && leftMissing + rightMissing >= 2) {
        const looseWheel = new THREE.Mesh(
          getStaticVanWheelGeo(matsLib, true, 1, chromeHex),
          matsLib.vanBodyLambert
        );
        looseWheel.rotation.z = Math.PI * 0.5;
        looseWheel.position.set(-1.38 * TS, 0.115 * TS, 0.45 * TS);
        g.add(looseWheel);
      }
    }

    return g;
  }

  function buildArmchair(matsLib: MaterialLibrary): THREE.Group {
    const g = new THREE.Group();
    const seat = new THREE.Mesh(chairSeatGeo, matsLib.velvetCrimson);
    seat.position.y = 0.25;
    const back = new THREE.Mesh(chairBackGeo, matsLib.velvetCrimson);
    back.position.set(0, 0.72, -0.38);
    const armL = new THREE.Mesh(chairArmGeo, matsLib.mahoganyWood);
    armL.position.set(-0.48, 0.44, 0);
    const armR = new THREE.Mesh(chairArmGeo, matsLib.mahoganyWood);
    armR.position.set(0.48, 0.44, 0);
    g.add(seat, back, armL, armR);
    return g;
  }

  function buildLuggageStack(matsLib: MaterialLibrary): THREE.Group {
    const g = new THREE.Group();
    const t1 = new THREE.Mesh(trunkBodyGeo, matsLib.mahoganyWood);
    t1.position.y = 0.36;
    const s1a = new THREE.Mesh(trunkStrapGeo, matsLib.agedBrass);
    s1a.position.set(0, 0.36, -0.2);
    const s1b = new THREE.Mesh(trunkStrapGeo, matsLib.agedBrass);
    s1b.position.set(0, 0.36, 0.2);

    const t2 = new THREE.Mesh(trunkBodyGeo, matsLib.sootConcrete);
    t2.scale.set(0.76, 0.76, 0.76);
    t2.position.set(0.08, 0.99, 0.04);
    t2.rotation.y = 0.24;

    g.add(t1, s1a, s1b, t2);
    return g;
  }

  function buildGlamorousPerson(
    style: PersonStyle,
    poseIdx: number,
    variantSeed: number,
    lazyLod = false
  ): {
    group: THREE.Group;
    highDetailGroup: THREE.Group;
    midLodGroup: THREE.Group;
    lodGroup: THREE.Group;
    letterOffset: THREE.Vector3;
    shadowSpecs: PersonShadowSpec[];
  } {
    return peopleGen.buildPerson(style, poseIdx, variantSeed, lazyLod);
  }

  function buildArtifactProp(
    template: StoryArtifactTemplate,
    instanceId: string,
    blockKey: string,
    locationName: string,
    worldPosition: THREE.Vector3,
    withPedestal: boolean,
    isUnderground: boolean,
    lightAnchors: LightAnchor[],
    hotelKey?: string
  ): { group: THREE.Group; artifact: WorldArtifact } {
    const g = new THREE.Group();
    const baseHeight = withPedestal ? 0.85 : 0.0;

    if (withPedestal) {
      const ped = new THREE.Mesh(pedestalGeo, mats.mahoganyWood);
      ped.position.y = 0.425;
      const trim = new THREE.Mesh(pedestalTrimGeo, mats.agedBrass);
      trim.position.y = 0.85;
      g.add(ped, trim);
    }

    const propGroup = new THREE.Group();
    propGroup.position.y = withPedestal ? baseHeight + 0.04 : 0.008;

    if (template.propType === 'ledger') {
      const cover = new THREE.Mesh(ledgerBookGeo, mats.velvetCrimson);
      cover.position.y = 0.045;
      const clasp = new THREE.Mesh(ledgerClaspGeo, mats.agedBrass);
      clasp.position.set(0.24, 0.062, 0);
      const pen = new THREE.Mesh(ledgerPenGeo, mats.agedBrass);
      pen.rotation.z = Math.PI / 2;
      pen.rotation.y = 0.4;
      pen.position.set(-0.04, 0.1, 0.05);
      propGroup.add(cover, clasp, pen);
    } else if (template.propType === 'watch') {
      const body = new THREE.Mesh(watchBodyGeo, mats.relicGlow);
      body.position.y = 0.04;
      const lid = new THREE.Mesh(watchBodyGeo, mats.agedBrass);
      lid.position.set(-0.18, 0.18, 0);
      lid.rotation.z = 1.1;
      const fob = new THREE.Mesh(keyringTorusGeo, mats.agedBrass);
      fob.scale.setScalar(0.55);
      fob.position.set(0.22, 0.02, 0.08);
      propGroup.add(body, lid, fob);
    } else if (template.propType === 'radio') {
      const box = new THREE.Mesh(radioBoxGeo, mats.mahoganyWood);
      box.position.y = 0.17;
      const dial = new THREE.Mesh(radioDialGeo, mats.relicGlow);
      dial.position.set(0, 0.18, 0.145);
      const knobL = new THREE.Mesh(radioDialGeo, mats.agedBrass);
      knobL.scale.setScalar(0.45);
      knobL.position.set(-0.14, 0.1, 0.145);
      const knobR = knobL.clone();
      knobR.position.x = 0.14;
      propGroup.add(box, dial, knobL, knobR);
    } else if (template.propType === 'blueprint') {
      const roll = new THREE.Mesh(blueprintRollGeo, mats.verdigrisCopper);
      roll.position.set(0, 0.08, 0);
      roll.rotation.y = 0.3;
      const ringA = new THREE.Mesh(keyringTorusGeo, mats.agedBrass);
      ringA.scale.setScalar(0.55);
      ringA.rotation.z = Math.PI / 2;
      ringA.position.set(-0.14, 0.08, 0);
      const ringB = ringA.clone();
      ringB.position.set(0.14, 0.08, 0);
      propGroup.add(roll, ringA, ringB);
    } else if (template.propType === 'luggage') {
      const miniTrunk = new THREE.Mesh(trunkBodyGeo, mats.mahoganyWood);
      miniTrunk.scale.setScalar(0.55);
      miniTrunk.position.y = 0.2;
      const brassTag = new THREE.Mesh(brassTagGeo, mats.relicGlow);
      brassTag.position.set(0.1, 0.41, 0.06);
      propGroup.add(miniTrunk, brassTag);
    } else if (template.propType === 'letter') {
      const env = new THREE.Mesh(letterEnvelopeGeo, mats.letterParchment);
      env.position.set(-0.07, 0.008, -0.05);
      env.rotation.y = 0.42;
      const seal = new THREE.Mesh(letterWaxSealGeo, mats.waxSealCrimson);
      seal.position.set(-0.07, 0.02, -0.04);
      const sheet = new THREE.Mesh(letterSheetGeo, mats.letterParchment);
      sheet.position.set(0.11, 0.014, 0.08);
      sheet.rotation.y = -0.28;
      propGroup.add(env, seal, sheet);
    } else {
      const ring = new THREE.Mesh(keyringTorusGeo, mats.relicGlow);
      ring.position.y = 0.03;
      for (let k = 0; k < 4; k++) {
        const key = new THREE.Mesh(keyBladeGeo, mats.agedBrass);
        const a = (k / 4) * Math.PI * 2;
        key.position.set(Math.cos(a) * 0.22, 0.03, Math.sin(a) * 0.22);
        key.rotation.y = -a;
        propGroup.add(key);
      }
      propGroup.add(ring);
    }

    const glint = new THREE.Mesh(glintGeo, mats.relicGlow);
    glint.position.y = template.propType === 'letter' ? 0.24 : 0.55;
    propGroup.add(glint);
    g.add(propGroup);

    const lightAnchor: LightAnchor = {
      worldPos: new THREE.Vector3(
        worldPosition.x,
        worldPosition.y + baseHeight + (template.propType === 'letter' ? 0.45 : 0.7),
        worldPosition.z
      ),
      color: 0xf2b563,
      baseIntensity: template.propType === 'letter' ? 3.2 : 4.2,
      distance: template.propType === 'letter' ? 6.5 : 7.5,
      decay: 1.8,
      phase: Math.abs(worldPosition.x * 0.27 + worldPosition.z * 0.19) % (Math.PI * 2),
      isUnderground,
      hotelKey,
    };
    lightAnchors.push(lightAnchor);

    // Layer 1 invisible simplified hit box for high-performance raycasting
    const hitMesh = new THREE.Mesh(hitBoxGeo, mats.hitInvisible);
    hitMesh.position.set(0, baseHeight + 0.3, 0);
    hitMesh.layers.set(1);
    g.add(hitMesh);

    const artifact: WorldArtifact = {
      instanceId,
      template,
      blockKey,
      locationName,
      worldPosition: worldPosition.clone().add(new THREE.Vector3(0, baseHeight + 0.3, 0)),
      hitMesh,
      lightAnchor,
      group: g,
      discovered: false,
    };

    hitMesh.userData.artifact = artifact;
    return { group: g, artifact };
  }

  function isPointOnOpenVehicleRoad(wx: number, wz: number, curbMargin: number): boolean {
    const roadHalf = STREET_WIDTH * 0.5 + curbMargin;
    const sx = Math.round(wx / GRID_STEP + 0.5);
    const sz = Math.round(wz / GRID_STEP + 0.5);
    const streetX = (sx - 0.5) * GRID_STEP;
    const streetZ = (sz - 0.5) * GRID_STEP;
    const onNSBand = Math.abs(wx - streetX) < roadHalf;
    const onEWBand = Math.abs(wz - streetZ) < roadHalf;
    if (!onNSBand && !onEWBand) return false;

    if (onNSBand && onEWBand) {
      return (
        isTruckNSRoadOpen(seed, sx, sz - 1) ||
        isTruckNSRoadOpen(seed, sx, sz) ||
        isTruckEWRoadOpen(seed, sx - 1, sz) ||
        isTruckEWRoadOpen(seed, sx, sz)
      );
    }
    if (onNSBand) {
      const nbz = Math.round(wz / GRID_STEP);
      return isTruckNSRoadOpen(seed, sx, nbz);
    }
    const nbx = Math.round(wx / GRID_STEP);
    return isTruckEWRoadOpen(seed, nbx, sz);
  }

  function placeStreetCrowdAndLetters(
    targetGroup: THREE.Group,
    spots: Array<{ x: number; z: number; y: number; rotY: number; withLetter: boolean }>,
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rotSteps: number,
    key: string,
    locationName: string,
    rng: () => number,
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    crowdCasters?: StaticShadowCaster[],
    options?: StreetCrowdOptions
  ): void {
    // Roadless outer Scrub / Wilderness never spawns people
    if (isWildernessBlock(bx, bz)) return;

    const personZone: PersonZone = options?.zone ?? getCityZone(bx, bz);
    const maxCount = options?.maxCount ?? spots.length;
    const colliders = options?.colliders;
    const colliderPad = options?.colliderPad ?? 0.65;

    const isInsideCollider = (wx: number, wz: number, py: number): boolean => {
      if (!colliders || colliders.length === 0) return false;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const minY = c.minY ?? -10;
        if (py >= c.maxY || py + 1.85 <= minY) continue;
        if (
          wx >= c.minX - colliderPad &&
          wx <= c.maxX + colliderPad &&
          wz >= c.minZ - colliderPad &&
          wz <= c.maxZ + colliderPad
        ) {
          return true;
        }
      }
      return false;
    };

    const isBlockedForPerson = (wx: number, wz: number, py: number): boolean =>
      (py >= -1.0 &&
        (isPointInStreetcarClearance(wx, wz, 0.85) ||
          isPointInWestRailClearance(wx, wz, 0.85) ||
          isInsideOppositeUnionPlatform(wx, wz, 0.45) ||
          isPointOnOpenVehicleRoad(wx, wz, 1.15))) ||
      isNearMonorailColumnFoot(seed, wx, wz, 1.35) ||
      isInsideCollider(wx, wz, py);

    const isBlockedForLetter = (wx: number, wz: number): boolean =>
      isPointInStreetcarClearance(wx, wz, 0.75) ||
      isPointInWestRailClearance(wx, wz, 0.85) ||
      isInsideOppositeUnionPlatform(wx, wz, 0.45) ||
      isPointOnOpenVehicleRoad(wx, wz, 0.85) ||
      isNearMonorailColumnFoot(seed, wx, wz, 1.35);

    let placedCount = 0;
    for (let idx = 0; idx < spots.length; idx++) {
      if (placedCount >= maxCount) break;
      const spot = spots[idx];
      let sx = spot.x;
      let sy = spot.y;
      let sz = spot.z;
      const [initWx, initWz] = localToWorldXZ(sx, sz, cx, cz, rotSteps);
      if (isBlockedForPerson(initWx, initWz, sy)) {
        // When choosing 1 from a candidate list, try remaining clean candidates first before nudging
        if (maxCount < spots.length) continue;

        const candidates: Array<[number, number]> = [];
        for (const inset of [26.6, 25.0, 23.5]) {
          const ix = Math.abs(spot.x) > inset ? Math.sign(spot.x) * inset : spot.x;
          const iz = Math.abs(spot.z) > inset ? Math.sign(spot.z) * inset : spot.z;
          if (Math.abs(spot.z) >= Math.abs(spot.x)) {
            candidates.push([spot.x, iz], [ix, iz], [ix, spot.z]);
          } else {
            candidates.push([ix, spot.z], [ix, iz], [spot.x, iz]);
          }
        }
        const dirInX = -Math.sign(spot.x || 1);
        const dirInZ = -Math.sign(spot.z || 1);
        if (Math.abs(spot.z) >= Math.abs(spot.x)) {
          candidates.push([spot.x, spot.z + dirInZ * 2.5], [spot.x, spot.z + dirInZ * 4.5]);
        } else {
          candidates.push([spot.x + dirInX * 2.5, spot.z], [spot.x + dirInX * 4.5, spot.z]);
        }

        let picked = false;
        for (let c = 0; c < candidates.length; c++) {
          const [nx, nz] = candidates[c];
          const [cwx, cwz] = localToWorldXZ(nx, nz, cx, cz, rotSteps);
          if (!isBlockedForPerson(cwx, cwz, sy)) {
            sx = nx;
            sz = nz;
            if (
              personZone !== 'country' &&
              sy >= -0.05 &&
              sy < 0.14 &&
              Math.abs(sx) <= 28.8 &&
              Math.abs(sz) <= 28.8
            ) {
              sy = 0.14;
            }
            picked = true;
            break;
          }
        }
        if (!picked) continue;
      }

      const style = peopleGen.pickStyleForZone(personZone, bx, bz, placedCount);
      const poseIdx = Math.floor(rng() * 6);
      const variantSeed = Math.abs(hashCoords(seed, bx + idx, bz - idx, 61 + idx));
      const built = buildGlamorousPerson(style, poseIdx, variantSeed, true);
      built.group.position.set(sx, sy, sz);
      built.group.rotation.y = spot.rotY;

      // Compute exact world-space shadow occluder transforms & register as dynamic standing person
      // (so both standing and shattered piece shadows update instantaneously on player impact).
      void crowdCasters;
      const [worldX, worldZ] = localToWorldXZ(sx, sz, cx, cz, rotSteps);
      const worldYaw = rotSteps * (Math.PI / 2) + spot.rotY;
      _poseBlockObj.position.set(cx, 0, cz);
      _poseBlockObj.rotation.set(0, rotSteps * (Math.PI / 2), 0);
      _poseBlockObj.updateMatrixWorld(true);
      built.group.updateMatrixWorld(true);

      const worldShadowSpecs: Array<{ template: PersonShadowSpec['template']; worldMatrix: THREE.Matrix4 }> = [];
      for (let s = 0; s < built.shadowSpecs.length; s++) {
        const spec = built.shadowSpecs[s];
        if (spec.localMatrix) {
          _partLocalMat.multiplyMatrices(built.group.matrixWorld, spec.localMatrix);
        } else {
          if (spec.rot) {
            _partEuler.copy(spec.rot);
            _partQuat.setFromEuler(_partEuler);
          } else {
            _partQuat.identity();
          }
          if (spec.scale) {
            _partScale.copy(spec.scale);
          } else {
            _partScale.set(1, 1, 1);
          }
          _partOffsetMat.compose(spec.offset, _partQuat, _partScale);
          _partLocalMat.multiplyMatrices(spec.parent.matrixWorld, _partOffsetMat);
        }
        const worldMat = new THREE.Matrix4().multiplyMatrices(
          _poseBlockObj.matrixWorld,
          _partLocalMat
        );
        worldShadowSpecs.push({
          template: spec.template,
          worldMatrix: worldMat,
        });
      }

      peopleShatter.registerPerson({
        bx,
        bz,
        worldX,
        worldY: sy,
        worldZ,
        worldYaw,
        style,
        poseIdx,
        variantSeed,
        group: built.group,
        highDetailGroup: built.highDetailGroup,
        midLodGroup: built.midLodGroup,
        lodGroup: built.lodGroup,
        shadowSpecs: worldShadowSpecs,
      });

      targetGroup.add(built.group);
      placedCount++;

      if (spot.withLetter) {
        const cosR = Math.cos(spot.rotY);
        const sinR = Math.sin(spot.rotY);
        const offX = built.letterOffset.x * cosR + built.letterOffset.z * sinR;
        const offZ = -built.letterOffset.x * sinR + built.letterOffset.z * cosR;
        let lx = sx + offX;
        let lz = sz + offZ;
        let [wax, waz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
        const letterYaw = rng() * Math.PI * 2;
        if (isBlockedForLetter(wax, waz)) {
          const flippedX = sx - offX;
          const flippedZ = sz - offZ;
          const [fx, fz] = localToWorldXZ(flippedX, flippedZ, cx, cz, rotSteps);
          if (!isBlockedForLetter(fx, fz)) {
            lx = flippedX;
            lz = flippedZ;
            wax = fx;
            waz = fz;
          } else {
            const inX = sx - Math.sign(sx || 1) * 0.55;
            const inZ = sz - Math.sign(sz || 1) * 0.55;
            const [ix, iz] = localToWorldXZ(inX, inZ, cx, cz, rotSteps);
            if (isBlockedForLetter(ix, iz)) {
              continue;
            }
            lx = inX;
            lz = inZ;
            wax = ix;
            waz = iz;
          }
        }
        const worldPos = new THREE.Vector3(wax, sy, waz);
        const letterTpl =
          STREET_LETTERS[hashCoords(seed, bx, bz, 303 + idx) % STREET_LETTERS.length];
        const builtLetter = buildArtifactProp(
          letterTpl,
          `${key}_letter${idx}`,
          key,
          `${locationName} · Street`,
          worldPos,
          false,
          false,
          lightAnchors
        );
        builtLetter.group.position.set(lx, sy, lz);
        builtLetter.group.rotation.y = letterYaw;
        targetGroup.add(builtLetter.group);
        artifacts.push(builtLetter.artifact);
      }
    }
  }

  return {
    lampGlobeGeo,
    ledgerBookGeo,
    ledgerPenGeo,
    peopleShatter,
    buildStreetlamp,
    buildVintageCar,
    build1920sTruck,
    build1930sCargoVan,
    buildArmchair,
    buildLuggageStack,
    buildGlamorousPerson,
    buildArtifactProp,
    placeStreetCrowdAndLetters,
    pushLuggageCasters,
    pushArmchairCasters,
    pushVintageCarCasters,
    push1920sTruckCasters,
    push1930sCargoVanCasters,
  };
}
