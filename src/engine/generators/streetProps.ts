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
import { CityBuilderContext, isInsideOppositeUnionPlatform, localToWorldXZ } from './shared';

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
  buildVintageCar: (matsLib: MaterialLibrary, isTaxi: boolean, variantIdx?: number) => THREE.Group;
  build1920sTruck: (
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

  // Composite 1930s Sculpted Vintage Sedan & Checker Cab Geometries
  const carBodyShape = new THREE.Shape();
  carBodyShape.moveTo(-2.12, 0.38);
  carBodyShape.lineTo(2.04, 0.38);
  carBodyShape.lineTo(2.08, 0.46);
  carBodyShape.lineTo(2.06, 1.04);
  carBodyShape.quadraticCurveTo(2.03, 1.15, 1.9, 1.17);
  carBodyShape.lineTo(0.86, 1.22);
  carBodyShape.lineTo(0.48, 1.66);
  carBodyShape.quadraticCurveTo(-0.22, 1.73, -1.02, 1.66);
  carBodyShape.quadraticCurveTo(-1.46, 1.38, -1.68, 1.16);
  carBodyShape.quadraticCurveTo(-2.1, 1.06, -2.16, 0.68);
  carBodyShape.closePath();

  const carBodyGeo = regGeo(
    new THREE.ExtrudeGeometry(carBodyShape, {
      depth: 1.56,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 3,
      curveSegments: 10,
    })
  );
  carBodyGeo.translate(0, 0, -0.78);
  carBodyGeo.rotateY(-Math.PI / 2);

  const carGlassShape = new THREE.Shape();
  carGlassShape.moveTo(-1.44, 1.25);
  carGlassShape.lineTo(0.81, 1.24);
  carGlassShape.lineTo(0.49, 1.61);
  carGlassShape.lineTo(-0.98, 1.61);
  carGlassShape.closePath();
  const carGlassGeo = regGeo(
    new THREE.ExtrudeGeometry(carGlassShape, {
      depth: 1.7,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.01,
      bevelSegments: 1,
    })
  );
  carGlassGeo.translate(0, 0, -0.85);
  carGlassGeo.rotateY(-Math.PI / 2);

  const carFenderShape = new THREE.Shape();
  carFenderShape.moveTo(2.08, 0.34);
  carFenderShape.lineTo(1.88, 0.26);
  carFenderShape.absarc(1.4, 0.37, 0.45, -0.16, Math.PI + 0.14, false);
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
      depth: 0.26,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.02,
      bevelSegments: 2,
      curveSegments: 16,
    })
  );
  carFenderGeo.translate(0, 0, -0.13);
  carFenderGeo.rotateY(-Math.PI / 2);

  const carPillarGeo = regGeo(new THREE.BoxGeometry(1.75, 0.38, 0.11));
  const carGrilleGeo = regGeo(new THREE.BoxGeometry(0.68, 0.68, 0.14));
  const carGrilleBarGeo = regGeo(new THREE.BoxGeometry(0.05, 0.72, 0.16));
  const carBeltTrimGeo = regGeo(new THREE.BoxGeometry(1.75, 0.05, 2.95));
  const carBumperGeo = regGeo(new THREE.BoxGeometry(1.98, 0.13, 0.1));
  const carOverriderGeo = regGeo(new THREE.BoxGeometry(0.07, 0.24, 0.12));

  const carTireGeo = regGeo(new THREE.TorusGeometry(0.275, 0.095, 10, 20));
  carTireGeo.rotateY(Math.PI / 2);
  const carWheelRimGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.15, 14));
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

  // Composite 1920s Harbor Flatbed / Stake-Bed Cargo Truck Geometries
  const truckFrameRailGeo = regGeo(new THREE.BoxGeometry(0.12, 0.16, 5.15));
  const truckBumperGeo = regGeo(new THREE.BoxGeometry(1.96, 0.16, 0.14));
  const truckCrankGeo = regGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 8));
  truckCrankGeo.rotateX(Math.PI / 2);
  const truckHoodGeo = regGeo(new THREE.BoxGeometry(0.94, 0.78, 1.24));
  const truckHoodCapGeo = regGeo(new THREE.BoxGeometry(0.9, 0.1, 1.26));
  const truckRadShellGeo = regGeo(new THREE.BoxGeometry(0.92, 0.88, 0.16));
  const truckRadCoreGeo = regGeo(new THREE.BoxGeometry(0.74, 0.72, 0.06));
  const truckRadCapGeo = regGeo(new THREE.CylinderGeometry(0.065, 0.075, 0.09, 10));
  const truckCabLowerGeo = regGeo(new THREE.BoxGeometry(1.64, 0.84, 0.92));
  const truckCabBackGeo = regGeo(new THREE.BoxGeometry(1.64, 1.56, 0.12));
  const truckCabPostGeo = regGeo(new THREE.BoxGeometry(0.08, 0.76, 0.08));
  const truckCabRoofGeo = regGeo(new THREE.BoxGeometry(1.74, 0.1, 1.12));
  const truckCabVisorGeo = regGeo(new THREE.BoxGeometry(1.66, 0.05, 0.36));
  const truckWindshieldFrameGeo = regGeo(new THREE.BoxGeometry(1.56, 0.72, 0.08));
  const truckWindshieldGlassGeo = regGeo(new THREE.BoxGeometry(1.42, 0.58, 0.095));
  const truckSeatGeo = regGeo(new THREE.BoxGeometry(1.42, 0.28, 0.44));
  const truckSteerColGeo = regGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.78, 8));
  const truckSteerWheelGeo = regGeo(new THREE.TorusGeometry(0.19, 0.025, 6, 14));
  const truckFenderTopGeo = regGeo(new THREE.BoxGeometry(0.42, 0.06, 0.86));
  const truckFenderSlopeGeo = regGeo(new THREE.BoxGeometry(0.42, 0.06, 0.58));
  const truckRunBoardGeo = regGeo(new THREE.BoxGeometry(0.36, 0.06, 1.14));
  const truckBedDeckGeo = regGeo(new THREE.BoxGeometry(2.08, 0.14, 2.92));
  const truckBedBeamGeo = regGeo(new THREE.BoxGeometry(1.86, 0.14, 0.14));
  const truckStakePostGeo = regGeo(new THREE.BoxGeometry(0.08, 1.12, 0.08));
  const truckSideSlatGeo = regGeo(new THREE.BoxGeometry(0.055, 0.16, 2.84));
  const truckFrontSlatGeo = regGeo(new THREE.BoxGeometry(1.98, 0.16, 0.055));
  const truckTailgateGeo = regGeo(new THREE.BoxGeometry(2.02, 0.62, 0.075));
  const truckLampStalkGeo = regGeo(new THREE.CylinderGeometry(0.028, 0.032, 0.34, 8));
  const truckLampBarGeo = regGeo(new THREE.CylinderGeometry(0.022, 0.022, 1.36, 8));
  truckLampBarGeo.rotateZ(Math.PI / 2);
  const truckDrumLampGeo = regGeo(new THREE.CylinderGeometry(0.14, 0.115, 0.24, 14));
  truckDrumLampGeo.rotateX(Math.PI / 2);
  const truckLampLensGeo = regGeo(new THREE.SphereGeometry(0.125, 10, 8));
  const truckFrontTireGeo = regGeo(new THREE.TorusGeometry(0.32, 0.11, 10, 18));
  truckFrontTireGeo.rotateY(Math.PI / 2);
  const truckFrontRimGeo = regGeo(new THREE.CylinderGeometry(0.27, 0.27, 0.16, 12));
  truckFrontRimGeo.rotateZ(Math.PI / 2);
  const truckRearTireGeo = regGeo(new THREE.TorusGeometry(0.37, 0.135, 10, 18));
  truckRearTireGeo.rotateY(Math.PI / 2);
  const truckRearRimGeo = regGeo(new THREE.CylinderGeometry(0.31, 0.31, 0.24, 12));
  truckRearRimGeo.rotateZ(Math.PI / 2);
  const truckHubCapGeo = regGeo(new THREE.CylinderGeometry(0.085, 0.095, 0.14, 10));
  truckHubCapGeo.rotateZ(Math.PI / 2);
  const truckCargoCrateGeo = regGeo(new THREE.BoxGeometry(0.84, 0.72, 0.84));
  const truckCargoBarrelGeo = regGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.88, 12));
  const truckAxleGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.055, 1.72, 8));
  truckAxleGeo.rotateZ(Math.PI / 2);
  const truckBrakeDrumGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.18, 0.14, 12));
  truckBrakeDrumGeo.rotateZ(Math.PI / 2);
  const truckCinderBlockLowGeo = regGeo(new THREE.BoxGeometry(0.38, 0.22, 0.26));
  const truckCinderBlockMidGeo = regGeo(new THREE.BoxGeometry(0.34, 0.2, 0.23));
  const truckTimberShimGeo = regGeo(new THREE.BoxGeometry(0.42, 0.08, 0.22));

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
    pushStaticBoxCaster(casters, cx, cz, rotSteps, carX, 0.68, carZ, 1.92, 0.72, 4.32, 0, carRotY, 0);
    const sinR = Math.sin(carRotY);
    const cosR = Math.cos(carRotY);
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      carX - 0.22 * sinR,
      1.36,
      carZ - 0.22 * cosR,
      1.66,
      0.56,
      2.05,
      0,
      carRotY,
      0
    );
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
    // Engine hood + lower chassis
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      truckX + 1.65 * sinR,
      baseY + 0.96,
      truckZ + 1.65 * cosR,
      1.42,
      1.08,
      1.5,
      0,
      truckRotY,
      0
    );
    // Tall boxy 1920s cab
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      truckX + 0.72 * sinR,
      baseY + 1.48,
      truckZ + 0.72 * cosR,
      1.7,
      1.76,
      1.04,
      0,
      truckRotY,
      0
    );
    // Wooden stake flatbed cargo body
    pushStaticBoxCaster(
      casters,
      cx,
      cz,
      rotSteps,
      truckX - 1.24 * sinR,
      baseY + 1.26,
      truckZ - 1.24 * cosR,
      2.08,
      1.36,
      2.9,
      0,
      truckRotY,
      0
    );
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
    variantIdx = 0
  ): THREE.Group {
    const g = new THREE.Group();
    const bodyMat = isTaxi
      ? matsLib.taxiYellow
      : variantIdx % 2 === 0
      ? matsLib.carSedanDark
      : matsLib.carSedanMaroon;

    // Sculpted fastback/notchback clearcoat body + window greenhouse + pillars
    const body = new THREE.Mesh(carBodyGeo, bodyMat);
    const glass = new THREE.Mesh(carGlassGeo, matsLib.carGlass);
    const bPillar = new THREE.Mesh(carPillarGeo, bodyMat);
    bPillar.position.set(0, 1.43, -0.22);
    const cPillar = new THREE.Mesh(carPillarGeo, bodyMat);
    cPillar.position.set(0, 1.43, -0.92);
    const belt = new THREE.Mesh(carBeltTrimGeo, matsLib.chromeTrim);
    belt.position.set(0, 1.08, 0.2);
    g.add(body, glass, bPillar, cPillar, belt);

    // Sweeping wheel-arch fenders & running boards
    for (const side of [-1, 1]) {
      const fender = new THREE.Mesh(carFenderGeo, bodyMat);
      fender.position.x = side * 0.86;
      g.add(fender);
    }

    // Chrome radiator grille + vertical center ornament strip
    const grille = new THREE.Mesh(carGrilleGeo, matsLib.chromeTrim);
    grille.position.set(0, 0.77, 2.09);
    const grilleBar = new THREE.Mesh(carGrilleBarGeo, matsLib.chromeTrim);
    grilleBar.position.set(0, 0.78, 2.12);
    g.add(grille, grilleBar);

    // Front & rear split chrome bumpers with vertical overrider guards
    for (const bz of [2.27, -2.28]) {
      const bumper = new THREE.Mesh(carBumperGeo, matsLib.chromeTrim);
      bumper.position.set(0, 0.36, bz);
      g.add(bumper);
      for (const ox of [-0.46, 0.46]) {
        const guard = new THREE.Mesh(carOverriderGeo, matsLib.chromeTrim);
        guard.position.set(ox, 0.38, bz);
        g.add(guard);
      }
    }

    // Bullet chrome headlamp pods, glowing warm lenses & forward headlight cones + ruby taillights
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(carLampPodGeo, matsLib.chromeTrim);
      pod.position.set(side * 0.66, 0.87, 1.98);
      const lens = new THREE.Mesh(carLampLensGeo, carLampMat);
      lens.position.set(side * 0.66, 0.87, 2.08);
      const beam = new THREE.Mesh(carHeadlightBeamGeo, matsLib.carHeadlightBeam);
      beam.position.set(side * 0.66, 0.87, 2.09);
      beam.rotation.x = 0.055;

      const tail = new THREE.Mesh(carTailLampGeo, redSigMat);
      tail.position.set(side * 0.68, 0.74, -2.14);
      g.add(pod, lens, beam, tail);
    }

    // Rear Continental spare wheel mounted on bustle trunk
    const spareTire = new THREE.Mesh(carSpareTireGeo, matsLib.carTire);
    spareTire.position.set(0, 0.81, -2.15);
    spareTire.rotation.x = -0.18;
    const spareCap = new THREE.Mesh(carSpareCapGeo, bodyMat);
    spareCap.position.set(0, 0.81, -2.16);
    spareCap.rotation.x = -0.18;
    g.add(spareTire, spareCap);

    // Illuminated Checker cab TAXI roof crest
    if (isTaxi) {
      const crest = new THREE.Mesh(carTaxiSignGeo, matsLib.taxiSignLit);
      crest.position.set(0, 1.79, 0.24);
      g.add(crest);
    }

    // 4 Realistic wheels: rubber tire + painted steel dish + gleaming chrome hubcap
    const wheelCoords: [number, number][] = [
      [-0.86, 1.4],
      [0.86, 1.4],
      [-0.86, -1.38],
      [0.86, -1.38],
    ];
    for (const [wx, wz] of wheelCoords) {
      const side = Math.sign(wx);
      const tire = new THREE.Mesh(carTireGeo, matsLib.carTire);
      tire.position.set(wx, 0.37, wz);
      const rim = new THREE.Mesh(carWheelRimGeo, bodyMat);
      rim.position.set(wx, 0.37, wz);
      const cap = new THREE.Mesh(carHubcapGeo, matsLib.chromeTrim);
      cap.position.set(wx + side * 0.08, 0.37, wz);
      g.add(tire, rim, cap);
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

    // Subtle chassis list/sag when wheels are missing asymmetrically
    const [hasFL, hasFR, hasRL, hasRR] = wheelMask;
    const leftMissing = (hasFL ? 0 : 1) + (hasRL ? 0 : 1);
    const rightMissing = (hasFR ? 0 : 1) + (hasRR ? 0 : 1);
    const frontMissing = (hasFL ? 0 : 1) + (hasFR ? 0 : 1);
    const rearMissing = (hasRL ? 0 : 1) + (hasRR ? 0 : 1);
    if (isDead) {
      bodyGroup.rotation.z = (leftMissing - rightMissing) * 0.022;
      bodyGroup.rotation.x = (frontMissing - rearMissing) * 0.016;
      // Slightly raised on tall cribbing when all 4 wheels are stripped
      if (leftMissing + rightMissing === 4) {
        bodyGroup.position.y = 0.03;
      }
    }

    // Twin steel chassis frame rails + axles + heavy front iron bumper + hand-crank lug
    for (const side of [-1, 1] as const) {
      const rail = new THREE.Mesh(truckFrameRailGeo, matsLib.rustedIron);
      rail.position.set(side * 0.48, 0.56, 0.0);
      bodyGroup.add(rail);
    }
    const frontAxle = new THREE.Mesh(truckAxleGeo, matsLib.rustedIron);
    frontAxle.position.set(0, 0.43, 1.76);
    const rearAxle = new THREE.Mesh(truckAxleGeo, matsLib.rustedIron);
    rearAxle.position.set(0, 0.5, -1.56);
    const bumper = new THREE.Mesh(truckBumperGeo, matsLib.rustedIron);
    bumper.position.set(0, 0.54, 2.6);
    const crank = new THREE.Mesh(truckCrankGeo, isDead ? matsLib.rustedIron : matsLib.agedBrass);
    crank.position.set(0, 0.64, 2.68);
    bodyGroup.add(frontAxle, rearAxle, bumper, crank);

    // Tapered 1920s upright engine hood & tall radiator shell
    const hood = new THREE.Mesh(truckHoodGeo, bodyMat);
    hood.position.set(0, 1.18, 1.76);
    const hoodCap = new THREE.Mesh(truckHoodCapGeo, bodyMat);
    hoodCap.position.set(0, 1.6, 1.76);
    const radShell = new THREE.Mesh(truckRadShellGeo, radShellMat);
    radShell.position.set(0, 1.16, 2.42);
    const radCore = new THREE.Mesh(truckRadCoreGeo, matsLib.rustedIron);
    radCore.position.set(0, 1.16, 2.49);
    const radCap = new THREE.Mesh(truckRadCapGeo, radShellMat);
    radCap.position.set(0, 1.64, 2.42);
    bodyGroup.add(hood, hoodCap, radShell, radCore, radCap);

    // Tall boxy 1920s cab (lower doors, back wall, upright split windshield, roof & sun visor)
    const cabLower = new THREE.Mesh(truckCabLowerGeo, bodyMat);
    cabLower.position.set(0, 1.14, 0.72);
    const cabBack = new THREE.Mesh(truckCabBackGeo, bodyMat);
    cabBack.position.set(0, 1.56, 0.3);
    const windshieldFrame = new THREE.Mesh(truckWindshieldFrameGeo, bodyMat);
    windshieldFrame.position.set(0, 1.9, 1.13);
    const windshieldGlass = new THREE.Mesh(truckWindshieldGlassGeo, matsLib.carGlass);
    windshieldGlass.position.set(0, 1.9, 1.13);
    const cabRoof = new THREE.Mesh(truckCabRoofGeo, matsLib.tarPaperRoof);
    cabRoof.position.set(0, 2.34, 0.76);
    const cabVisor = new THREE.Mesh(truckCabVisorGeo, bodyMat);
    cabVisor.position.set(0, 2.28, 1.38);
    cabVisor.rotation.x = 0.24;
    bodyGroup.add(cabLower, cabBack, windshieldFrame, windshieldGlass, cabRoof, cabVisor);

    for (const px of [-0.76, 0.76]) {
      for (const pz of [0.32, 1.12]) {
        const post = new THREE.Mesh(truckCabPostGeo, bodyMat);
        post.position.set(px, 1.92, pz);
        bodyGroup.add(post);
      }
    }

    // Cab interior bench seat & steering wheel silhouette
    const seat = new THREE.Mesh(truckSeatGeo, matsLib.mahoganyWood);
    seat.position.set(0, 1.12, 0.56);
    const steerCol = new THREE.Mesh(truckSteerColGeo, matsLib.rustedIron);
    steerCol.position.set(0.38, 1.36, 0.96);
    steerCol.rotation.x = -0.52;
    const steerWheel = new THREE.Mesh(truckSteerWheelGeo, matsLib.mahoganyWood);
    steerWheel.position.set(0.38, 1.68, 0.78);
    steerWheel.rotation.x = Math.PI * 0.5 - 0.52;
    bodyGroup.add(seat, steerCol, steerWheel);

    // 1920s sheet-metal front mudguard fenders & running boards
    for (const side of [-1, 1] as const) {
      const fTop = new THREE.Mesh(truckFenderTopGeo, fenderMat);
      fTop.position.set(side * 0.78, 0.96, 1.78);
      const fFront = new THREE.Mesh(truckFenderSlopeGeo, fenderMat);
      fFront.position.set(side * 0.78, 0.82, 2.34);
      fFront.rotation.x = 0.48;
      const fRear = new THREE.Mesh(truckFenderSlopeGeo, fenderMat);
      fRear.position.set(side * 0.78, 0.74, 1.24);
      fRear.rotation.x = -0.68;
      const runBoard = new THREE.Mesh(truckRunBoardGeo, matsLib.weatheredWood);
      runBoard.position.set(side * 0.82, 0.52, 0.72);
      bodyGroup.add(fTop, fFront, fRear, runBoard);
    }

    // Weathered timber flatbed + slatted stake-bed sides + tailgate
    const bedDeck = new THREE.Mesh(truckBedDeckGeo, matsLib.weatheredWood);
    bedDeck.position.set(0, 0.96, -1.24);
    bodyGroup.add(bedDeck);
    for (const bz of [-2.4, -1.6, -0.8, -0.05]) {
      const beam = new THREE.Mesh(truckBedBeamGeo, matsLib.rustedIron);
      beam.position.set(0, 0.82, bz);
      bodyGroup.add(beam);
    }
    for (const side of [-1, 1] as const) {
      for (const sz of [-2.62, -1.94, -1.25, -0.56, 0.14]) {
        // Dead trucks occasionally miss a rear stake post
        if (isDead && side === 1 && sz === -2.62) continue;
        const stake = new THREE.Mesh(truckStakePostGeo, matsLib.weatheredWood);
        stake.position.set(side * 1.0, 1.56, sz);
        if (isDead && sz === -1.94) {
          stake.rotation.z = side * 0.08;
        }
        bodyGroup.add(stake);
      }
      const slatYs = isDead ? [1.24, 1.56] : [1.24, 1.56, 1.88];
      for (const sy of slatYs) {
        const slat = new THREE.Mesh(truckSideSlatGeo, matsLib.weatheredWood);
        slat.position.set(side * 0.935, sy, -1.24);
        if (isDead && sy === 1.56 && side === 1) {
          slat.rotation.x = 0.04;
        }
        bodyGroup.add(slat);
      }
    }
    for (const sy of [1.24, 1.56, 1.88]) {
      const fSlat = new THREE.Mesh(truckFrontSlatGeo, matsLib.weatheredWood);
      fSlat.position.set(0, sy, 0.16);
      bodyGroup.add(fSlat);
    }
    // Live trucks have closed tailgate; dead trucks have tailgate dropped/hanging or missing
    if (!isDead) {
      const tailgate = new THREE.Mesh(truckTailgateGeo, matsLib.weatheredWood);
      tailgate.position.set(0, 1.32, -2.68);
      bodyGroup.add(tailgate);
    } else if (variantIdx % 2 === 0) {
      const droppedGate = new THREE.Mesh(truckTailgateGeo, matsLib.weatheredWood);
      droppedGate.position.set(0, 0.68, -2.74);
      droppedGate.rotation.x = 0.14;
      bodyGroup.add(droppedGate);
    }

    // Optional harbor cargo loaded in the stake bed
    if (withCargo && !isDead) {
      const c1 = new THREE.Mesh(truckCargoCrateGeo, matsLib.crateWood);
      c1.position.set(-0.38, 1.39, -0.58);
      c1.rotation.y = 0.08;
      const c2 = new THREE.Mesh(truckCargoCrateGeo, matsLib.crateWood);
      c2.scale.set(0.86, 0.82, 0.92);
      c2.position.set(0.42, 1.32, -1.12);
      c2.rotation.y = -0.14;
      const c3 = new THREE.Mesh(truckCargoCrateGeo, matsLib.crateWood);
      c3.scale.set(0.74, 0.72, 0.76);
      c3.position.set(-0.28, 2.01, -0.62);
      c3.rotation.y = -0.22;
      const barrel = new THREE.Mesh(truckCargoBarrelGeo, matsLib.rustedIron);
      barrel.position.set(-0.46, 1.47, -1.96);
      bodyGroup.add(c1, c2, c3, barrel);
    } else if (isDead && variantIdx % 2 === 1) {
      // Tipped-over rusted oil drum left in the stripped truck bed
      const barrel = new THREE.Mesh(truckCargoBarrelGeo, matsLib.rustedIron);
      barrel.position.set(0.18, 1.35, -1.35);
      barrel.rotation.set(Math.PI * 0.5, 0.42, 0);
      bodyGroup.add(barrel);
    }

    // Brass-rimmed 1920s drum headlights (glowing + volumetric beams when live; dark & knocked askew when dead)
    const lampBar = new THREE.Mesh(truckLampBarGeo, matsLib.rustedIron);
    lampBar.position.set(0, 0.96, 2.38);
    bodyGroup.add(lampBar);
    for (const side of [-1, 1] as const) {
      const stalk = new THREE.Mesh(truckLampStalkGeo, matsLib.rustedIron);
      stalk.position.set(side * 0.66, 0.9, 2.38);
      const pod = new THREE.Mesh(truckDrumLampGeo, radShellMat);
      pod.position.set(side * 0.66, 1.08, 2.38);
      const lens = new THREE.Mesh(truckLampLensGeo, isDead ? matsLib.carGlass : carLampMat);
      lens.position.set(side * 0.66, 1.08, 2.49);
      if (isDead && side === -1) {
        // Knocked askew dead headlamp
        pod.rotation.set(0.24, -0.18, 0.22);
        lens.position.set(side * 0.64, 1.05, 2.48);
      }
      bodyGroup.add(stalk, pod, lens);
      if (!isDead) {
        const beam = new THREE.Mesh(carHeadlightBeamGeo, matsLib.carHeadlightBeam);
        beam.position.set(side * 0.66, 1.08, 2.5);
        beam.rotation.x = 0.065;
        bodyGroup.add(beam);
      }
    }

    // Rear tail lantern (ruby glowing when live, dead rusted housing when abandoned)
    const tail = new THREE.Mesh(carTailLampGeo, isDead ? matsLib.rustedIron : redSigMat);
    tail.position.set(-0.72, 0.78, -2.69);
    bodyGroup.add(tail);

    // Wheels (or exposed rusted brake drums + stacked cinder blocks & timber cribbing when missing!)
    const wheelSlots: Array<{
      present: boolean;
      side: -1 | 1;
      isFront: boolean;
      x: number;
      y: number;
      z: number;
    }> = [
      { present: hasFL, side: -1, isFront: true, x: -0.86, y: 0.43, z: 1.76 },
      { present: hasFR, side: 1, isFront: true, x: 0.86, y: 0.43, z: 1.76 },
      { present: hasRL, side: -1, isFront: false, x: -0.9, y: 0.5, z: -1.56 },
      { present: hasRR, side: 1, isFront: false, x: 0.9, y: 0.5, z: -1.56 },
    ];

    for (let i = 0; i < wheelSlots.length; i++) {
      const slot = wheelSlots[i];
      if (slot.present) {
        const tire = new THREE.Mesh(
          slot.isFront ? truckFrontTireGeo : truckRearTireGeo,
          matsLib.carTire
        );
        tire.position.set(slot.x, slot.y, slot.z);
        const rim = new THREE.Mesh(
          slot.isFront ? truckFrontRimGeo : truckRearRimGeo,
          bodyMat
        );
        rim.position.set(slot.x, slot.y, slot.z);
        const hub = new THREE.Mesh(truckHubCapGeo, radShellMat);
        hub.position.set(slot.x + slot.side * (slot.isFront ? 0.06 : 0.08), slot.y, slot.z);
        bodyGroup.add(tire, rim, hub);
      } else {
        // Bare rusted brake drum on exposed axle stub
        const drum = new THREE.Mesh(truckBrakeDrumGeo, matsLib.rustedIron);
        drum.position.set(slot.side * 0.78, slot.y, slot.z);
        bodyGroup.add(drum);

        // Grounded stack of weathered concrete cinder blocks + timber cribbing supporting the frame rail
        const blockX = slot.side * 0.52;
        const blockZ = slot.z + (slot.isFront ? -0.16 : 0.2);
        const yawSign = (i % 2 === 0 ? 1 : -1) * slot.side;

        const bLow = new THREE.Mesh(truckCinderBlockLowGeo, matsLib.sootConcrete);
        bLow.position.set(blockX, 0.11, blockZ);
        bLow.rotation.y = yawSign * 0.11;

        const bMid = new THREE.Mesh(truckCinderBlockMidGeo, matsLib.rubbleStone);
        bMid.position.set(blockX + slot.side * 0.015, 0.322, blockZ - 0.01);
        bMid.rotation.y = -yawSign * 0.09;

        const shim = new THREE.Mesh(truckTimberShimGeo, matsLib.weatheredWood);
        shim.position.set(blockX, 0.464, blockZ);
        shim.rotation.y = yawSign * 0.06;

        g.add(bLow, bMid, shim);
      }
    }

    // On stripped dead trucks, occasionally leave one removed flat rubber tire lying on the dirt beside the truck
    if (isDead && leftMissing + rightMissing >= 2) {
      const looseTire = new THREE.Mesh(truckFrontTireGeo, matsLib.carTire);
      looseTire.rotation.z = Math.PI * 0.5;
      looseTire.position.set(-1.38, 0.115, 0.45);
      const looseRim = new THREE.Mesh(truckFrontRimGeo, bodyMat);
      looseRim.rotation.z = Math.PI * 0.5;
      looseRim.position.set(-1.38, 0.115, 0.45);
      g.add(looseTire, looseRim);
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
      clasp.position.set(0.24, 0.05, 0);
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
    spots.forEach((spot, idx) => {
      let sx = spot.x;
      let sy = spot.y;
      let sz = spot.z;
      const [initWx, initWz] = localToWorldXZ(sx, sz, cx, cz, rotSteps);
      if (isPointInStreetcarClearance(initWx, initWz, 0.85) || isInsideOppositeUnionPlatform(initWx, initWz, 0.45)) {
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
          if (!isPointInStreetcarClearance(cwx, cwz, 0.85) && !isInsideOppositeUnionPlatform(cwx, cwz, 0.45)) {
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
        if (isPointInStreetcarClearance(wax, waz, 0.75) || isInsideOppositeUnionPlatform(wax, waz, 0.45)) {
          const flippedX = sx - offX;
          const flippedZ = sz - offZ;
          const [fx, fz] = localToWorldXZ(flippedX, flippedZ, cx, cz, rotSteps);
          if (!isPointInStreetcarClearance(fx, fz, 0.75) && !isInsideOppositeUnionPlatform(fx, fz, 0.45)) {
            lx = flippedX;
            lz = flippedZ;
            wax = fx;
            waz = fz;
          } else {
            const inX = sx - Math.sign(sx || 1) * 0.55;
            const inZ = sz - Math.sign(sz || 1) * 0.55;
            const [ix, iz] = localToWorldXZ(inX, inZ, cx, cz, rotSteps);
            if (isPointInStreetcarClearance(ix, iz, 0.75) || isInsideOppositeUnionPlatform(ix, iz, 0.45)) {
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
    buildArmchair,
    buildLuggageStack,
    buildGlamorousPerson,
    buildArtifactProp,
    placeStreetCrowdAndLetters,
    pushLuggageCasters,
    pushArmchairCasters,
    pushVintageCarCasters,
    push1920sTruckCasters,
  };
}
