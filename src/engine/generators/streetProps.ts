import * as THREE from 'three';
import { STREET_LETTERS } from '../../data/historicalArchive';
import { LightAnchor, StoryArtifactTemplate, WorldArtifact } from '../../types/world';
import { hashCoords } from '../../utils/prng';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  STREET_WIDTH,
  isInsideOppositeUnionPlatform,
  localToWorldXZ,
} from './shared';
import { isNearMonorailColumnFoot } from './monorailPath';
import { isTruckEWRoadOpen, isTruckNSRoadOpen } from './truckYards';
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

export interface PersonShadowSpec {
  parent: THREE.Object3D;
  template: OccluderTemplate;
  offset: THREE.Vector3;
  rot?: THREE.Euler;
  scale?: THREE.Vector3;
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
    style: 'gown' | 'tuxedo',
    poseIdx: number,
    variantSeed: number
  ) => {
    group: THREE.Group;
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
    crowdCasters?: StaticShadowCaster[]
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
    carRotY: number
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

  // Articulated standing-person occluder templates (heads, 1934 hats, gowns, tailored torsos, limbs, canes)
  const personHeadOccluder = createClosedPrismOccluderTemplate(0.092, 0.102, 0.21, 8);
  const clocheHatOccluder = createClosedPrismOccluderTemplate(0.165, 0.18, 0.085, 10);
  const topHatBrimOccluder = createClosedPrismOccluderTemplate(0.185, 0.185, 0.028, 10);
  const topHatCrownOccluder = createClosedPrismOccluderTemplate(0.122, 0.11, 0.19, 10);
  const gownSkirtOccluder = createClosedPrismOccluderTemplate(0.145, 0.305, 1.02, 10);
  const gownBodiceOccluder = createClosedPrismOccluderTemplate(0.185, 0.15, 0.42, 8);
  const tuxTorsoOccluder = createClosedPrismOccluderTemplate(0.2, 0.16, 0.6, 8);
  const tuxWaistOccluder = createClosedPrismOccluderTemplate(0.16, 0.18, 0.26, 8);
  const armPrismOccluder = createClosedPrismOccluderTemplate(0.048, 0.04, 0.52, 6);
  const legPrismOccluder = createClosedPrismOccluderTemplate(0.068, 0.056, 0.43, 6);
  const shinPrismOccluder = createClosedPrismOccluderTemplate(0.056, 0.046, 0.43, 6);
  const canePrismOccluder = createClosedPrismOccluderTemplate(0.022, 0.02, 0.88, 6);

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

  // Composite 1930s Sculpted Vintage Sedan & Checker Cab Geometries (hollow cabin + detailed interior)
  const carFenderShape = new THREE.Shape();
  carFenderShape.moveTo(2.08, 0.34);
  carFenderShape.lineTo(1.88, 0.26);
  carFenderShape.absarc(1.42, 0.37, 0.45, -0.16, Math.PI + 0.14, false);
  carFenderShape.lineTo(0.86, 0.25);
  carFenderShape.lineTo(-0.84, 0.25);
  carFenderShape.absarc(-1.38, 0.37, 0.45, -0.14, Math.PI + 0.16, false);
  carFenderShape.lineTo(-1.86, 0.26);
  carFenderShape.lineTo(-2.08, 0.33);
  carFenderShape.lineTo(-2.06, 0.5);
  carFenderShape.bezierCurveTo(-1.84, 1.12, -0.92, 1.12, -0.74, 0.38);
  carFenderShape.lineTo(0.76, 0.38);
  carFenderShape.bezierCurveTo(0.94, 1.12, 1.86, 1.12, 2.08, 0.48);
  carFenderShape.closePath();
  const carFenderGeo = regGeo(
    new THREE.ExtrudeGeometry(carFenderShape, {
      depth: 0.2,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
      curveSegments: 16,
    })
  );
  carFenderGeo.translate(0, 0, -0.1);
  carFenderGeo.rotateY(-Math.PI / 2);

  // Sculpted lower body, hollow cabin shell, pillars, roof & transparent windows
  const carUnderbodyGeo = regGeo(new THREE.BoxGeometry(1.44, 0.05, 2.02));
  const carHoodLowerGeo = regGeo(new THREE.BoxGeometry(1.3, 0.66, 1.36));
  const carHoodCrownGeo = regGeo(new THREE.BoxGeometry(1.18, 0.14, 1.3));
  const carHoodOrnamentGeo = regGeo(new THREE.BoxGeometry(0.045, 0.075, 0.32));
  const carHoodLouverGeo = regGeo(new THREE.BoxGeometry(0.05, 0.04, 0.72));
  const carTrunkLowerGeo = regGeo(new THREE.BoxGeometry(1.42, 0.66, 0.84));
  const carTrunkLidGeo = regGeo(new THREE.BoxGeometry(1.34, 0.16, 0.76));
  const carFirewallGeo = regGeo(new THREE.BoxGeometry(1.34, 0.72, 0.09));
  const carRearBulkheadGeo = regGeo(new THREE.BoxGeometry(1.34, 0.72, 0.09));
  const carDoorLowerFrontGeo = regGeo(new THREE.BoxGeometry(0.06, 0.72, 0.82));
  const carDoorLowerRearGeo = regGeo(new THREE.BoxGeometry(0.06, 0.72, 0.9));
  const carDoorCardFrontGeo = regGeo(new THREE.BoxGeometry(0.022, 0.6, 0.74));
  const carDoorCardRearGeo = regGeo(new THREE.BoxGeometry(0.022, 0.6, 0.82));
  const carDoorHandleGeo = regGeo(new THREE.BoxGeometry(0.035, 0.032, 0.15));
  const carBeltSideGeo = regGeo(new THREE.BoxGeometry(0.036, 0.04, 1.76));
  const carRunTrimGeo = regGeo(new THREE.BoxGeometry(0.055, 0.035, 1.48));
  const carAPillarGeo = regGeo(new THREE.BoxGeometry(0.036, 0.56, 0.065));
  const carBPillarGeo = regGeo(new THREE.BoxGeometry(0.036, 0.5, 0.085));
  const carCPillarGeo = regGeo(new THREE.BoxGeometry(0.036, 0.55, 0.13));
  const carRoofRailGeo = regGeo(new THREE.BoxGeometry(0.08, 0.08, 1.56));
  const carRoofMainGeo = regGeo(new THREE.BoxGeometry(1.52, 0.06, 1.62));
  const carRoofCrownGeo = regGeo(new THREE.BoxGeometry(1.26, 0.06, 1.34));
  const carHeadlinerGeo = regGeo(new THREE.BoxGeometry(1.24, 0.022, 1.44));
  const carDomeLampGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.024, 10));
  const carWindshieldGlassGeo = regGeo(new THREE.BoxGeometry(1.28, 0.48, 0.018));
  const carWindshieldMullionGeo = regGeo(new THREE.BoxGeometry(0.034, 0.5, 0.036));
  const carRearGlassGeo = regGeo(new THREE.BoxGeometry(1.24, 0.45, 0.018));
  const carFrontSideGlassGeo = regGeo(new THREE.BoxGeometry(0.018, 0.46, 0.66));
  const carRearSideGlassGeo = regGeo(new THREE.BoxGeometry(0.018, 0.46, 0.74));

  // Detailed 1930s car interior geometries
  const carCarpetGeo = regGeo(new THREE.BoxGeometry(1.3, 0.028, 1.84));
  const carTunnelGeo = regGeo(new THREE.BoxGeometry(0.22, 0.11, 1.7));
  const carDashGeo = regGeo(new THREE.BoxGeometry(1.24, 0.24, 0.22));
  const carDashTrimGeo = regGeo(new THREE.BoxGeometry(1.2, 0.032, 0.04));
  const carGaugeGeo = regGeo(new THREE.CylinderGeometry(0.046, 0.046, 0.032, 10));
  carGaugeGeo.rotateX(Math.PI / 2);
  const carSteerColGeo = regGeo(new THREE.CylinderGeometry(0.024, 0.026, 0.48, 8));
  const carSteerWheelGeo = regGeo(new THREE.TorusGeometry(0.18, 0.02, 6, 14));
  const carSteerSpokeGeo = regGeo(new THREE.BoxGeometry(0.32, 0.022, 0.022));
  const carSeatBaseGeo = regGeo(new THREE.BoxGeometry(1.14, 0.16, 0.36));
  const carFrontCushionGeo = regGeo(new THREE.BoxGeometry(1.24, 0.19, 0.45));
  const carFrontBackGeo = regGeo(new THREE.BoxGeometry(1.2, 0.46, 0.12));
  const carRearCushionGeo = regGeo(new THREE.BoxGeometry(1.24, 0.21, 0.48));
  const carRearBackGeo = regGeo(new THREE.BoxGeometry(1.2, 0.52, 0.13));
  const carRearArmrestGeo = regGeo(new THREE.BoxGeometry(0.1, 0.09, 0.38));
  const carParcelShelfGeo = regGeo(new THREE.BoxGeometry(1.24, 0.04, 0.18));
  const carGrabRailGeo = regGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.92, 8));
  carGrabRailGeo.rotateZ(Math.PI / 2);

  const carGrilleGeo = regGeo(new THREE.BoxGeometry(0.72, 0.7, 0.12));
  const carGrilleBarGeo = regGeo(new THREE.BoxGeometry(0.04, 0.72, 0.05));
  const carBumperGeo = regGeo(new THREE.BoxGeometry(1.98, 0.13, 0.1));
  const carOverriderGeo = regGeo(new THREE.BoxGeometry(0.07, 0.24, 0.14));

  const carTireGeo = regGeo(new THREE.TorusGeometry(0.275, 0.095, 10, 20));
  carTireGeo.rotateY(Math.PI / 2);
  const carWhitewallGeo = regGeo(new THREE.TorusGeometry(0.235, 0.026, 6, 16));
  carWhitewallGeo.rotateY(Math.PI / 2);
  const carWheelRimGeo = regGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.15, 14));
  carWheelRimGeo.rotateZ(Math.PI / 2);
  const carHubcapGeo = regGeo(new THREE.SphereGeometry(0.13, 12, 8));
  carHubcapGeo.scale(0.45, 1, 1);

  const carSpareTireGeo = regGeo(new THREE.TorusGeometry(0.25, 0.085, 8, 18));
  const carSpareCapGeo = regGeo(new THREE.CylinderGeometry(0.23, 0.23, 0.14, 14));
  carSpareCapGeo.rotateX(Math.PI / 2);

  const carLampPodGeo = regGeo(new THREE.CylinderGeometry(0.12, 0.06, 0.24, 12));
  carLampPodGeo.rotateX(Math.PI / 2);
  const carLampLensGeo = regGeo(new THREE.SphereGeometry(0.11, 10, 8));
  const carHeadlightBeamGeo = regGeo(
    new THREE.CylinderGeometry(0.09, 1.75, 11.5, 20, 6, true)
  );
  carHeadlightBeamGeo.rotateX(-Math.PI / 2);
  carHeadlightBeamGeo.translate(0, 0, 5.75);
  const carTailLampGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 8));
  carTailLampGeo.rotateX(Math.PI / 2);
  const carTaxiSignGeo = regGeo(new THREE.BoxGeometry(0.56, 0.18, 0.24));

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

  // Glamorous 1934 Street Figure Shared Geometries
  const gownLathePoints = [
    new THREE.Vector2(0.31, 0.0),
    new THREE.Vector2(0.26, 0.22),
    new THREE.Vector2(0.21, 0.48),
    new THREE.Vector2(0.22, 0.8),
    new THREE.Vector2(0.145, 1.02),
    new THREE.Vector2(0.19, 1.24),
    new THREE.Vector2(0.17, 1.38),
    new THREE.Vector2(0.06, 1.41),
  ];
  const gownLatheGeo = regGeo(new THREE.LatheGeometry(gownLathePoints, 14));
  const furStoleGeo = regGeo(new THREE.TorusGeometry(0.175, 0.055, 8, 16, Math.PI * 1.42));
  const pearlCollarGeo = regGeo(new THREE.TorusGeometry(0.092, 0.017, 6, 14));
  const personNeckGeo = regGeo(new THREE.CylinderGeometry(0.045, 0.054, 0.12, 8));
  const personHeadGeo = regGeo(new THREE.SphereGeometry(0.104, 12, 10));
  personHeadGeo.scale(0.88, 1.08, 0.96);
  const personHairBobGeo = regGeo(new THREE.SphereGeometry(0.112, 12, 10));
  personHairBobGeo.scale(0.92, 0.96, 1.04);
  const personHairSlickGeo = regGeo(new THREE.SphereGeometry(0.106, 10, 8));
  personHairSlickGeo.scale(0.9, 0.92, 1.02);
  const clocheGeo = regGeo(
    new THREE.SphereGeometry(0.118, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56)
  );
  const clocheBrimGeo = regGeo(new THREE.CylinderGeometry(0.16, 0.175, 0.024, 12));
  const hairPinGeo = regGeo(new THREE.BoxGeometry(0.06, 0.016, 0.025));
  const personUpperArmGeo = regGeo(new THREE.CylinderGeometry(0.04, 0.035, 0.27, 8));
  const personForearmGeo = regGeo(new THREE.CylinderGeometry(0.035, 0.027, 0.28, 8));
  const personHandGeo = regGeo(new THREE.SphereGeometry(0.033, 8, 6));
  const clutchGeo = regGeo(new THREE.BoxGeometry(0.22, 0.055, 0.12));

  const tuxTorsoGeo = regGeo(new THREE.CylinderGeometry(0.2, 0.155, 0.56, 10));
  tuxTorsoGeo.scale(1.18, 1, 0.72);
  const tuxWaistGeo = regGeo(new THREE.CylinderGeometry(0.155, 0.18, 0.24, 10));
  tuxWaistGeo.scale(1.12, 1, 0.74);
  const shirtFrontGeo = regGeo(new THREE.BoxGeometry(0.125, 0.34, 0.035));
  const bowTieGeo = regGeo(new THREE.BoxGeometry(0.092, 0.03, 0.025));
  const pocketSquareGeo = regGeo(new THREE.BoxGeometry(0.05, 0.04, 0.02));
  const tuxSleeveGeo = regGeo(new THREE.CylinderGeometry(0.048, 0.038, 0.52, 8));
  const tuxThighGeo = regGeo(new THREE.CylinderGeometry(0.072, 0.058, 0.44, 8));
  const tuxShinGeo = regGeo(new THREE.CylinderGeometry(0.056, 0.044, 0.44, 8));
  const dressShoeGeo = regGeo(new THREE.BoxGeometry(0.088, 0.058, 0.22));
  const topHatBrimGeo = regGeo(new THREE.CylinderGeometry(0.185, 0.185, 0.02, 14));
  const topHatCrownGeo = regGeo(new THREE.CylinderGeometry(0.122, 0.11, 0.19, 14));
  const topHatBandGeo = regGeo(new THREE.CylinderGeometry(0.114, 0.112, 0.036, 14));
  const caneShaftGeo = regGeo(new THREE.CylinderGeometry(0.015, 0.012, 0.88, 6));
  const caneTipGeo = regGeo(new THREE.CylinderGeometry(0.017, 0.017, 0.11, 6));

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
    carRotY: number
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
        ly,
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

  function buildVintageCar(
    matsLib: MaterialLibrary,
    isTaxi: boolean,
    variantIdx = 0,
    lightsOn = true
  ): THREE.Group {
    const g = new THREE.Group();
    const sedanPalette = [
      matsLib.carSedanDark,
      matsLib.carSedanMaroon,
      matsLib.carSedanNavy,
      matsLib.carSedanForest,
    ];
    const bodyMat = isTaxi
      ? matsLib.taxiYellow
      : sedanPalette[Math.abs(variantIdx) % sedanPalette.length];
    const seatMat = isTaxi
      ? matsLib.carInteriorLeather
      : variantIdx % 2 === 0
      ? matsLib.velvetCrimson
      : matsLib.carInteriorLeather;

    const addPart = (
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
      g.add(m);
      return m;
    };

    // Underbody pan + sculpted Art Deco engine hood + rear bustle trunk
    addPart(carUnderbodyGeo, matsLib.rustedIron, 0, 0.385, -0.28);
    addPart(carHoodLowerGeo, bodyMat, 0, 0.74, 1.4);
    addPart(carHoodCrownGeo, bodyMat, 0, 1.12, 1.39);
    addPart(carHoodOrnamentGeo, matsLib.chromeTrim, 0, 1.245, 1.92);
    addPart(carTrunkLowerGeo, bodyMat, 0, 0.74, -1.7);
    addPart(carTrunkLidGeo, bodyMat, 0, 1.13, -1.66, -0.22, 0, 0);
    for (const side of [-1, 1] as const) {
      addPart(carHoodLouverGeo, matsLib.chromeTrim, side * 0.655, 0.9, 1.42);
      addPart(carHoodLouverGeo, matsLib.chromeTrim, side * 0.655, 0.8, 1.42);
    }

    // Hollow cabin shell: front firewall, rear bulkhead, lower doors, door cards, handles & chrome belt trim
    addPart(carFirewallGeo, bodyMat, 0, 0.8, 0.66);
    addPart(carRearBulkheadGeo, bodyMat, 0, 0.8, -1.22);
    for (const side of [-1, 1] as const) {
      addPart(carDoorLowerFrontGeo, bodyMat, side * 0.7, 0.8, 0.19);
      addPart(carDoorLowerRearGeo, bodyMat, side * 0.7, 0.8, -0.71);
      addPart(carDoorCardFrontGeo, seatMat, side * 0.648, 0.8, 0.19);
      addPart(carDoorCardRearGeo, seatMat, side * 0.648, 0.8, -0.71);
      addPart(carBeltSideGeo, matsLib.chromeTrim, side * 0.732, 1.09, -0.28);
      addPart(carDoorHandleGeo, matsLib.chromeTrim, side * 0.762, 1.01, -0.09);
      addPart(carDoorHandleGeo, matsLib.chromeTrim, side * 0.762, 1.01, -0.44);
      addPart(carRunTrimGeo, matsLib.chromeTrim, side * 0.968, 0.34, 0.0);
    }

    // Hollow upper greenhouse: A/B/C pillars, crowned Art Deco roof, interior headliner, dome lamp & transparent glass
    for (const side of [-1, 1] as const) {
      addPart(carAPillarGeo, bodyMat, side * 0.7, 1.43, 0.55, -0.3, 0, 0);
      addPart(carBPillarGeo, bodyMat, side * 0.7, 1.43, -0.24);
      addPart(carCPillarGeo, bodyMat, side * 0.7, 1.43, -1.14, 0.24, 0, 0);
      addPart(carRoofRailGeo, bodyMat, side * 0.695, 1.695, -0.3);
      addPart(carFrontSideGlassGeo, matsLib.vehicleWindowGlass, side * 0.7, 1.42, 0.16);
      addPart(carRearSideGlassGeo, matsLib.vehicleWindowGlass, side * 0.7, 1.42, -0.68);
    }
    addPart(carRoofMainGeo, bodyMat, 0, 1.745, -0.3);
    addPart(carRoofCrownGeo, bodyMat, 0, 1.795, -0.3);
    addPart(carHeadlinerGeo, matsLib.carInteriorCarpet, 0, 1.675, -0.3);
    addPart(carDomeLampGeo, matsLib.carDashGlow, 0, 1.652, -0.3);
    addPart(carWindshieldGlassGeo, matsLib.vehicleWindowGlass, 0, 1.43, 0.55, -0.3, 0, 0);
    addPart(carWindshieldMullionGeo, matsLib.chromeTrim, 0, 1.43, 0.55, -0.3, 0, 0);
    addPart(carRearGlassGeo, matsLib.vehicleWindowGlass, 0, 1.43, -1.14, 0.24, 0, 0);

    // Detailed 1930s Cabin Interior: carpet, tunnel, walnut dashboard, glowing gauges, steering wheel, front & rear bench seats
    addPart(carCarpetGeo, matsLib.carInteriorCarpet, 0, 0.435, -0.28);
    addPart(carTunnelGeo, matsLib.carInteriorCarpet, 0, 0.49, -0.28);
    addPart(carDashGeo, matsLib.mahoganyWood, 0, 1.07, 0.49);
    addPart(carDashTrimGeo, matsLib.chromeTrim, 0, 1.08, 0.376);
    addPart(carGaugeGeo, matsLib.carDashGlow, 0.36, 1.09, 0.358);
    addPart(carGaugeGeo, matsLib.carDashGlow, 0.21, 1.09, 0.358);
    addPart(carGaugeGeo, matsLib.carDashGlow, -0.02, 1.09, 0.358);
    addPart(carSteerColGeo, matsLib.chromeTrim, 0.36, 0.97, 0.4, -0.74, 0, 0);
    addPart(carSteerWheelGeo, matsLib.mahoganyWood, 0.36, 1.16, 0.19, Math.PI * 0.5 - 0.74, 0, 0);
    addPart(carSteerSpokeGeo, matsLib.chromeTrim, 0.36, 1.16, 0.19, -0.74, 0, 0);

    // Front bench seat + rear passenger grab bar
    addPart(carSeatBaseGeo, matsLib.mahoganyWood, 0, 0.54, -0.04);
    addPart(carFrontCushionGeo, seatMat, 0, 0.69, -0.03);
    addPart(carFrontBackGeo, seatMat, 0, 0.97, -0.22, -0.14, 0, 0);
    addPart(carGrabRailGeo, matsLib.chromeTrim, 0, 1.09, -0.31);

    // Plush rear passenger bench seat + tufted backrest + armrests + rear parcel shelf
    addPart(carSeatBaseGeo, matsLib.mahoganyWood, 0, 0.54, -0.84);
    addPart(carRearCushionGeo, seatMat, 0, 0.7, -0.84);
    addPart(carRearBackGeo, seatMat, 0, 1.02, -1.07, -0.15, 0, 0);
    for (const side of [-1, 1] as const) {
      addPart(carRearArmrestGeo, seatMat, side * 0.57, 0.87, -0.82);
    }
    addPart(carParcelShelfGeo, matsLib.carInteriorCarpet, 0, 1.17, -1.11);

    // Sweeping wheel-arch fenders & running boards
    for (const side of [-1, 1]) {
      const fender = new THREE.Mesh(carFenderGeo, bodyMat);
      fender.position.x = side * 0.86;
      g.add(fender);
    }

    // Fluted Art Deco chrome radiator grille
    addPart(carGrilleGeo, matsLib.chromeTrim, 0, 0.77, 2.13);
    for (const gx of [-0.26, -0.13, 0, 0.13, 0.26]) {
      addPart(carGrilleBarGeo, matsLib.chromeTrim, gx, 0.78, 2.195);
    }

    // Front & rear split chrome bumpers with vertical overrider guards
    for (const bz of [2.3, -2.29]) {
      addPart(carBumperGeo, matsLib.chromeTrim, 0, 0.36, bz);
      for (const ox of [-0.46, 0.46]) {
        addPart(carOverriderGeo, matsLib.chromeTrim, ox, 0.38, bz);
      }
    }

    // Bullet chrome headlamp pods, glowing warm lenses & forward headlight cones + ruby taillights
    for (const side of [-1, 1]) {
      addPart(carLampPodGeo, matsLib.chromeTrim, side * 0.66, 0.87, 1.98);
      addPart(
        carLampLensGeo,
        lightsOn ? carLampMat : matsLib.carGlass,
        side * 0.66,
        0.87,
        2.08
      );
      if (lightsOn) {
        const beam = new THREE.Mesh(carHeadlightBeamGeo, matsLib.carHeadlightBeam);
        beam.position.set(side * 0.66, 0.87, 2.09);
        beam.rotation.x = 0.055;
        g.add(beam);
      }

      addPart(
        carTailLampGeo,
        lightsOn ? redSigMat : matsLib.rustedIron,
        side * 0.68,
        0.74,
        -2.14
      );
    }

    // Rear Continental spare wheel mounted on bustle trunk
    addPart(carSpareTireGeo, matsLib.carTire, 0, 0.81, -2.17, -0.18, 0, 0);
    addPart(carSpareCapGeo, bodyMat, 0, 0.81, -2.18, -0.18, 0, 0);

    // Illuminated Checker cab TAXI roof crest
    if (isTaxi) {
      addPart(carTaxiSignGeo, matsLib.taxiSignLit, 0, 1.88, 0.2);
    }

    // 4 Realistic whitewall wheels: rubber tire + ivory whitewall ring + painted steel dish + gleaming chrome hubcap
    const wheelCoords: [number, number][] = [
      [-0.86, 1.42],
      [0.86, 1.42],
      [-0.86, -1.38],
      [0.86, -1.38],
    ];
    for (const [wx, wz] of wheelCoords) {
      const side = Math.sign(wx);
      addPart(carTireGeo, matsLib.carTire, wx, 0.37, wz);
      addPart(carWhitewallGeo, matsLib.silkIvory, wx + side * 0.055, 0.37, wz);
      addPart(carWheelRimGeo, bodyMat, wx, 0.37, wz);
      addPart(carHubcapGeo, matsLib.chromeTrim, wx + side * 0.085, 0.37, wz);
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
    style: 'gown' | 'tuxedo',
    poseIdx: number,
    variantSeed: number
  ): {
    group: THREE.Group;
    letterOffset: THREE.Vector3;
    shadowSpecs: PersonShadowSpec[];
  } {
    const g = new THREE.Group();
    const bodyRoot = new THREE.Group();
    g.add(bodyRoot);

    const headPivot = new THREE.Group();
    const armLPivot = new THREE.Group();
    const armRPivot = new THREE.Group();
    const shadowSpecs: PersonShadowSpec[] = [];

    let thighLPivot: THREE.Group | null = null;
    let thighRPivot: THREE.Group | null = null;
    let shinLPivot: THREE.Group | null = null;
    let shinRPivot: THREE.Group | null = null;

    if (style === 'gown') {
      const gownMats = [
        mats.gownEmerald,
        mats.gownGold,
        mats.gownSapphire,
        mats.velvetCrimson,
      ];
      const gownMat = gownMats[variantSeed % gownMats.length];
      const gloveMat = variantSeed % 3 === 0 ? mats.tuxedoWool : mats.silkIvory;
      const hairMat = variantSeed % 3 === 1 ? mats.gownGold : mats.mahoganyWood;

      const gown = new THREE.Mesh(gownLatheGeo, gownMat);
      bodyRoot.add(gown);

      const stole = new THREE.Mesh(furStoleGeo, mats.furStole);
      stole.position.set(0, 1.32, -0.01);
      stole.rotation.set(Math.PI / 2 - 0.15, 0, Math.PI * 0.29);
      bodyRoot.add(stole);

      const pearls = new THREE.Mesh(pearlCollarGeo, mats.silkIvory);
      pearls.position.set(0, 1.39, 0.01);
      pearls.rotation.x = Math.PI / 2;
      bodyRoot.add(pearls);

      const neck = new THREE.Mesh(personNeckGeo, mats.porcelainSkin);
      neck.position.set(0, 1.44, 0);
      bodyRoot.add(neck);

      headPivot.position.set(0, 1.5, 0);
      const head = new THREE.Mesh(personHeadGeo, mats.porcelainSkin);
      head.position.y = 0.06;
      const hair = new THREE.Mesh(personHairBobGeo, hairMat);
      hair.position.set(0, 0.075, -0.022);
      headPivot.add(head, hair);

      shadowSpecs.push(
        { parent: bodyRoot, template: gownSkirtOccluder, offset: new THREE.Vector3(0, 0.51, 0) },
        { parent: bodyRoot, template: gownBodiceOccluder, offset: new THREE.Vector3(0, 1.23, 0) },
        { parent: headPivot, template: personHeadOccluder, offset: new THREE.Vector3(0, 0.065, 0) }
      );

      if (variantSeed % 2 === 0) {
        const cloche = new THREE.Mesh(clocheGeo, gownMat);
        cloche.position.set(0.01, 0.1, -0.01);
        cloche.rotation.set(-0.18, 0, 0.22);
        const brim = new THREE.Mesh(clocheBrimGeo, gownMat);
        brim.position.set(0.01, 0.095, 0);
        brim.rotation.set(-0.18, 0, 0.22);
        headPivot.add(cloche, brim);

        shadowSpecs.push({
          parent: headPivot,
          template: clocheHatOccluder,
          offset: new THREE.Vector3(0.01, 0.11, -0.005),
          rot: new THREE.Euler(-0.18, 0, 0.22),
        });
      } else {
        const pin = new THREE.Mesh(hairPinGeo, mats.agedBrass);
        pin.position.set(0.095, 0.11, 0.02);
        pin.rotation.z = -0.35;
        headPivot.add(pin);
      }
      bodyRoot.add(headPivot);

      for (const [side, pivot] of [
        [1, armLPivot],
        [-1, armRPivot],
      ] as const) {
        pivot.position.set(side * 0.19, 1.32, 0);
        const upper = new THREE.Mesh(personUpperArmGeo, mats.porcelainSkin);
        upper.position.y = -0.13;
        const fore = new THREE.Mesh(personForearmGeo, gloveMat);
        fore.position.y = -0.36;
        const hand = new THREE.Mesh(personHandGeo, gloveMat);
        hand.position.y = -0.51;
        pivot.add(upper, fore, hand);
        bodyRoot.add(pivot);

        shadowSpecs.push({
          parent: pivot,
          template: armPrismOccluder,
          offset: new THREE.Vector3(0, -0.26, 0),
        });
      }

      // Evening clutch resting neatly at her side
      const clutch = new THREE.Mesh(
        clutchGeo,
        variantSeed % 2 === 0 ? mats.agedBrass : mats.gownGold
      );
      clutch.position.set(-0.34, 0.03, 0.18);
      clutch.rotation.y = 0.62;
      g.add(clutch);
    } else {
      const jacketMat = variantSeed % 2 === 0 ? mats.tuxedoWool : mats.carSedanDark;
      const hairMat = variantSeed % 3 === 0 ? mats.mahoganyWood : mats.tuxedoWool;

      thighLPivot = new THREE.Group();
      thighRPivot = new THREE.Group();
      shinLPivot = new THREE.Group();
      shinRPivot = new THREE.Group();

      for (const [side, tPivot, sPivot] of [
        [1, thighLPivot, shinLPivot],
        [-1, thighRPivot, shinRPivot],
      ] as const) {
        tPivot.position.set(side * 0.1, 0.84, 0);
        const thigh = new THREE.Mesh(tuxThighGeo, jacketMat);
        thigh.position.y = -0.21;
        sPivot.position.set(0, -0.42, 0);
        const shin = new THREE.Mesh(tuxShinGeo, jacketMat);
        shin.position.y = -0.21;
        const shoe = new THREE.Mesh(dressShoeGeo, mats.carTire);
        shoe.position.set(0, -0.41, 0.055);
        sPivot.add(shin, shoe);
        tPivot.add(thigh, sPivot);
        bodyRoot.add(tPivot);

        shadowSpecs.push(
          { parent: tPivot, template: legPrismOccluder, offset: new THREE.Vector3(0, -0.21, 0) },
          { parent: sPivot, template: shinPrismOccluder, offset: new THREE.Vector3(0, -0.21, 0) },
          {
            parent: sPivot,
            template: UNIT_BOX_OCCLUDER,
            offset: new THREE.Vector3(0, -0.41, 0.055),
            scale: new THREE.Vector3(0.095, 0.065, 0.22),
          }
        );
      }

      const waist = new THREE.Mesh(tuxWaistGeo, jacketMat);
      waist.position.y = 0.88;
      const torso = new THREE.Mesh(tuxTorsoGeo, jacketMat);
      torso.position.y = 1.18;
      const shirt = new THREE.Mesh(shirtFrontGeo, mats.silkIvory);
      shirt.position.set(0, 1.21, 0.125);
      const bow = new THREE.Mesh(
        bowTieGeo,
        variantSeed % 2 === 0 ? mats.silkIvory : mats.velvetCrimson
      );
      bow.position.set(0, 1.39, 0.145);
      const pocketSq = new THREE.Mesh(pocketSquareGeo, mats.silkIvory);
      pocketSq.position.set(0.11, 1.29, 0.132);
      const neck = new THREE.Mesh(personNeckGeo, mats.porcelainSkin);
      neck.position.y = 1.47;
      bodyRoot.add(waist, torso, shirt, bow, pocketSq, neck);

      headPivot.position.set(0, 1.53, 0);
      const head = new THREE.Mesh(personHeadGeo, mats.porcelainSkin);
      head.position.y = 0.06;
      const hair = new THREE.Mesh(personHairSlickGeo, hairMat);
      hair.position.set(0, 0.08, -0.015);
      headPivot.add(head, hair);

      shadowSpecs.push(
        {
          parent: bodyRoot,
          template: tuxWaistOccluder,
          offset: new THREE.Vector3(0, 0.87, 0),
          scale: new THREE.Vector3(1.12, 1, 0.74),
        },
        {
          parent: bodyRoot,
          template: tuxTorsoOccluder,
          offset: new THREE.Vector3(0, 1.16, 0),
          scale: new THREE.Vector3(1.18, 1, 0.74),
        },
        { parent: headPivot, template: personHeadOccluder, offset: new THREE.Vector3(0, 0.065, 0) }
      );

      // Worn silk top hat on upright gentleman
      if (variantSeed % 2 === 0) {
        const hatGroup = new THREE.Group();
        const brim = new THREE.Mesh(topHatBrimGeo, mats.tuxedoWool);
        const crown = new THREE.Mesh(topHatCrownGeo, mats.tuxedoWool);
        crown.position.y = 0.1;
        const band = new THREE.Mesh(topHatBandGeo, mats.velvetCrimson);
        band.position.y = 0.03;
        hatGroup.add(brim, crown, band);
        hatGroup.position.set(0, 0.135, -0.01);
        hatGroup.rotation.set(-0.04, 0, 0.05);
        headPivot.add(hatGroup);

        shadowSpecs.push(
          { parent: hatGroup, template: topHatBrimOccluder, offset: new THREE.Vector3(0, 0, 0) },
          { parent: hatGroup, template: topHatCrownOccluder, offset: new THREE.Vector3(0, 0.1, 0) }
        );
      }
      bodyRoot.add(headPivot);

      for (const [side, pivot] of [
        [1, armLPivot],
        [-1, armRPivot],
      ] as const) {
        pivot.position.set(side * 0.23, 1.36, 0);
        const sleeve = new THREE.Mesh(tuxSleeveGeo, jacketMat);
        sleeve.position.y = -0.25;
        const hand = new THREE.Mesh(personHandGeo, mats.porcelainSkin);
        hand.position.y = -0.52;
        pivot.add(sleeve, hand);
        bodyRoot.add(pivot);

        shadowSpecs.push({
          parent: pivot,
          template: armPrismOccluder,
          offset: new THREE.Vector3(0, -0.26, 0),
        });
      }

      // Standing brass-tipped cane planted vertically beside right hand
      const caneGroup = new THREE.Group();
      const shaft = new THREE.Mesh(caneShaftGeo, mats.mahoganyWood);
      const tip = new THREE.Mesh(caneTipGeo, mats.agedBrass);
      tip.position.y = 0.44;
      caneGroup.add(shaft, tip);
      caneGroup.position.set(-0.28, 0.44, 0.18);
      caneGroup.rotation.set(0.08, 0, 0.05);
      g.add(caneGroup);

      shadowSpecs.push({
        parent: caneGroup,
        template: canePrismOccluder,
        offset: new THREE.Vector3(0, 0, 0),
      });
    }

    // Apply one of 4 natural upright standing 1934 street poses
    const pose = poseIdx % 4;
    const letterOffset = new THREE.Vector3(0.45, 0, 0.42);
    bodyRoot.position.set(0, style === 'gown' ? 0.0 : 0.02, 0);
    bodyRoot.rotation.set(0, 0, 0);

    if (pose === 0) {
      // Skyward gaze toward overhead airships
      headPivot.rotation.set(-0.26, 0.2, 0.04);
      armLPivot.rotation.set(-0.34, 0, 0.15);
      armRPivot.rotation.set(0.16, 0, -0.18);
      if (thighLPivot && thighRPivot && shinLPivot && shinRPivot) {
        thighLPivot.rotation.set(-0.14, 0, 0.06);
        shinLPivot.rotation.set(0.18, 0, 0);
        thighRPivot.rotation.set(0.16, 0, -0.06);
        shinRPivot.rotation.set(0.06, 0, 0);
      }
      letterOffset.set(0.45, 0, 0.42);
    } else if (pose === 1) {
      // Hand on hip / poise
      bodyRoot.rotation.set(0.02, 0, -0.03);
      headPivot.rotation.set(0.04, -0.28, -0.05);
      armLPivot.rotation.set(0.14, 0, 0.44);
      armRPivot.rotation.set(-0.22, 0, -0.16);
      if (thighLPivot && thighRPivot && shinLPivot && shinRPivot) {
        thighLPivot.rotation.set(0.06, 0, 0.09);
        thighRPivot.rotation.set(-0.08, 0, -0.09);
      }
      letterOffset.set(-0.48, 0, 0.36);
    } else if (pose === 2) {
      // Checking pocket watch / reading telegram
      bodyRoot.rotation.set(0.04, 0, 0);
      headPivot.rotation.set(0.24, 0.16, 0);
      armLPivot.rotation.set(-0.92, -0.35, 0.22);
      armRPivot.rotation.set(0.14, 0, -0.15);
      if (thighLPivot && thighRPivot && shinLPivot && shinRPivot) {
        thighLPivot.rotation.set(0.1, 0, 0.07);
        thighRPivot.rotation.set(-0.1, 0, -0.07);
      }
      letterOffset.set(0.32, 0, 0.56);
    } else {
      // Mid-stride conversational gesture
      bodyRoot.rotation.set(-0.02, 0, 0.02);
      headPivot.rotation.set(-0.08, -0.22, 0.06);
      armLPivot.rotation.set(-0.18, 0, 0.28);
      armRPivot.rotation.set(-0.55, 0.25, -0.32);
      if (thighLPivot && thighRPivot && shinLPivot && shinRPivot) {
        thighLPivot.rotation.set(0.22, 0, 0.05);
        shinLPivot.rotation.set(0.12, 0, 0);
        thighRPivot.rotation.set(-0.2, 0, -0.05);
        shinRPivot.rotation.set(0.24, 0, 0);
      }
      letterOffset.set(-0.36, 0, 0.52);
    }

    return {
      group: g,
      letterOffset,
      shadowSpecs,
    };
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
    crowdCasters?: StaticShadowCaster[]
  ): void {
    const isBlockedForPerson = (wx: number, wz: number): boolean =>
      isPointInStreetcarClearance(wx, wz, 0.85) ||
      isInsideOppositeUnionPlatform(wx, wz, 0.45) ||
      isPointOnOpenVehicleRoad(wx, wz, 1.15) ||
      isNearMonorailColumnFoot(seed, wx, wz, 1.35);

    const isBlockedForLetter = (wx: number, wz: number): boolean =>
      isPointInStreetcarClearance(wx, wz, 0.75) ||
      isInsideOppositeUnionPlatform(wx, wz, 0.45) ||
      isPointOnOpenVehicleRoad(wx, wz, 0.85) ||
      isNearMonorailColumnFoot(seed, wx, wz, 1.35);

    spots.forEach((spot, idx) => {
      let sx = spot.x;
      let sy = spot.y;
      let sz = spot.z;
      const [initWx, initWz] = localToWorldXZ(sx, sz, cx, cz, rotSteps);
      if (isBlockedForPerson(initWx, initWz)) {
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
          if (!isBlockedForPerson(cwx, cwz)) {
            sx = nx;
            sz = nz;
            if (sy < 0.14 && Math.abs(sx) <= 28.8 && Math.abs(sz) <= 28.8) {
              sy = 0.14;
            }
            picked = true;
            break;
          }
        }
        if (!picked) return;
      }

      const style: 'gown' | 'tuxedo' = (bx + bz + idx) % 2 === 0 ? 'gown' : 'tuxedo';
      const poseIdx = Math.floor(rng() * 4);
      const variantSeed = Math.abs(hashCoords(seed, bx + idx, bz - idx, 61 + idx));
      const built = buildGlamorousPerson(style, poseIdx, variantSeed);
      built.group.position.set(sx, sy, sz);
      built.group.rotation.y = spot.rotY;

      if (crowdCasters) {
        _poseBlockObj.position.set(cx, 0, cz);
        _poseBlockObj.rotation.set(0, rotSteps * (Math.PI / 2), 0);
        _poseBlockObj.updateMatrixWorld(true);
        built.group.updateMatrixWorld(true);

        for (let s = 0; s < built.shadowSpecs.length; s++) {
          const spec = built.shadowSpecs[s];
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
          const worldMat = new THREE.Matrix4().multiplyMatrices(
            _poseBlockObj.matrixWorld,
            _partLocalMat
          );
          crowdCasters.push({
            template: spec.template,
            matrix: worldMat,
          });
        }
      }

      targetGroup.add(built.group);

      if (spot.withLetter) {
        const cosR = Math.cos(spot.rotY);
        const sinR = Math.sin(spot.rotY);
        const offX = built.letterOffset.x * cosR + built.letterOffset.z * sinR;
        const offZ = -built.letterOffset.x * sinR + built.letterOffset.z * cosR;
        let lx = sx + offX;
        let lz = sz + offZ;
        let [wax, waz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
        let letterYaw = rng() * Math.PI * 2;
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
              return;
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
    });
  }

  return {
    lampGlobeGeo,
    ledgerBookGeo,
    ledgerPenGeo,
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
