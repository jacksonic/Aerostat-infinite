import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  LightAnchor,
  StaticOccluderRecord,
  SubwayStationZone,
  WorldArtifact,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import {
  BLOCK_SIZE,
  BakedStaticPart,
  CityBuilderContext,
  DIAG_FLOOR_Y,
  DIAG_HALF_SPAN_U,
  DIAG_PLAT_HALF_U,
  DIAG_PLAT_HALF_V,
  DIAG_ROT_Y,
  DIAG_TRACK_V,
  GREEN_LOOP_CENTER_Z,
  GREEN_LOOP_JOIN_LOCAL_X,
  GREEN_LOOP_LEN,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  evalGreenTerminusLoopLocal,
  getGreenLineConnectionInfo,
  isDiagonalRedLineStation,
  isGreenLineSubwayBlock,
  localBoxToWorldAABB,
  localDirToWorld,
  localRotatedBoxToWorldOBB,
  localRotatedDirToWorld,
  localRotatedToWorldXZ,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { getBlueLineStationAtBlock, isBlueLineStationBlock } from './blueLinePath';
import { isRiverBlock } from './riverNetwork';

const SUBWAY_STATIONS = [
  '34th St · Penn Terminal',
  'Times Sq · 42nd St',
  '50th St · Radio City',
  '14th St · Union Sq',
  'Canal St · Broadway',
  'Fulton St · Exchange',
  'Lexington · 59th St',
  'Columbus Cir · 59th',
  'Wall St · Trinity',
  'Grand Central · 42nd',
  '23rd St · Flatiron',
  'Astor Pl · Cooper Sq',
];

const _instDummy = new THREE.Object3D();

export const MAIN_STAIR_MIN_X = 12.2;
export const MAIN_STAIR_MAX_X = 16.6;
export const MAIN_STAIR_CENTER_X = (MAIN_STAIR_MIN_X + MAIN_STAIR_MAX_X) / 2; // 14.4
export const MAIN_STAIR_TOP_Z = -22.425;
export const MAIN_STAIR_BOT_Z = -11.425;
export const MAIN_STAIR_RUN = MAIN_STAIR_BOT_Z - MAIN_STAIR_TOP_Z; // 11.0
const MAIN_STAIR_MID_Z = (MAIN_STAIR_TOP_Z + MAIN_STAIR_BOT_Z) / 2; // -16.925

export interface SubwayStationGenerator {
  addGroundWithSubwayCutout: (
    targetGroup: THREE.Group,
    hMinX: number,
    hMaxX: number,
    hMinZ: number,
    hMaxZ: number
  ) => void;
  buildSubwayStation: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rotSteps: number,
    surfaceRotGroup: THREE.Group,
    undergroundRotGroup: THREE.Group,
    rng: () => number,
    key: string,
    colliders: CollisionBox[],
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    undergroundOccluders: StaticOccluderRecord[],
    options?: { skipSurfaceKiosk?: boolean; hasLowerDiagLevel?: boolean }
  ) => SubwayStationZone;
  attachNorthSouthTransferCorridor: (rec: CityBlockRecord, rng: () => number) => void;
  attachEastWestSubwayTunnel: (rec: CityBlockRecord, rng: () => number) => void;
  attachEastWestTerminusLoop: (rec: CityBlockRecord, rng: () => number) => void;
  attachSouthSubwayEntrance: (rec: CityBlockRecord, rng: () => number) => void;
  attachDiagonalRedLineTunnel: (
    rec: CityBlockRecord,
    rng: () => number,
    isTerminusStub?: boolean
  ) => void;
  pushSubwaySurfaceCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number
  ) => void;
  pushSouthSubwaySurfaceCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number
  ) => void;
}

export function createSubwayStationGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
): SubwayStationGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
    regTex,
    redSigMat,
    greenSigMat,
    blueSigMat,
    pedestalOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
  } = ctx;
  const { buildArtifactProp, lampGlobeGeo, ledgerBookGeo, ledgerPenGeo } = streetProps;

  const pushSubwaySurfaceCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    rotSteps: number
  ) => {
    // North Kiosk canopy, twin pillars, signboard & stair perimeter railings
    pushStaticBoxCaster(casters, cx, cz, rotSteps, MAIN_STAIR_CENTER_X, 4.0, MAIN_STAIR_TOP_Z + 0.9, 5.5, 0.42, 3.0);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, MAIN_STAIR_MIN_X - 0.15, 1.965, MAIN_STAIR_TOP_Z + 0.1, 0.42, 3.65, 0.42);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, MAIN_STAIR_MAX_X + 0.15, 1.965, MAIN_STAIR_TOP_Z + 0.1, 0.42, 3.65, 0.42);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, MAIN_STAIR_CENTER_X, 3.29, MAIN_STAIR_TOP_Z - 0.48, 4.9, 1.0, 0.24);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, MAIN_STAIR_MIN_X - 0.1, 0.75, MAIN_STAIR_MID_Z + 0.17, 0.24, 1.24, 10.72);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, MAIN_STAIR_MAX_X + 0.1, 0.75, MAIN_STAIR_MID_Z + 0.17, 0.24, 1.24, 10.72);
    pushStaticBoxCaster(casters, cx, cz, rotSteps, MAIN_STAIR_CENTER_X, 0.75, MAIN_STAIR_BOT_Z + 0.12, 4.84, 1.24, 0.24);
  };

  const pushSouthSubwaySurfaceCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number
  ) => {
    // South Kiosk (across street, x:7.6..18.6, z:-24.6..-20.2) canopy, pillars, signs & railings
    pushStaticBoxCaster(casters, cx, cz, 0, 17.7, 4.0, -22.4, 3.0, 0.42, 5.5);
    pushStaticBoxCaster(casters, cx, cz, 0, 18.5, 1.965, -24.75, 0.42, 3.65, 0.42);
    pushStaticBoxCaster(casters, cx, cz, 0, 18.5, 1.965, -20.05, 0.42, 3.65, 0.42);
    pushStaticBoxCaster(casters, cx, cz, 0, 19.05, 3.22, -22.4, 0.24, 1.0, 4.9);
    pushStaticBoxCaster(casters, cx, cz, 0, 17.6, 3.22, -25.12, 2.8, 0.9, 0.2);
    pushStaticBoxCaster(casters, cx, cz, 0, 12.93, 0.75, -24.7, 10.72, 1.24, 0.24);
    pushStaticBoxCaster(casters, cx, cz, 0, 12.93, 0.75, -20.1, 10.72, 1.24, 0.24);
    pushStaticBoxCaster(casters, cx, cz, 0, 7.48, 0.75, -22.4, 0.24, 1.24, 4.82);
  };

  // Subway Ticket Booth Interior Materials (Ticket Machine enamel, marquee/flag decals, clear teller glass)
  const subTicketGreenMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e4436,
      roughness: 0.34,
      metalness: 0.34,
      side: THREE.DoubleSide,
    })
  );
  const subBoothGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd6ebe4,
      transparent: true,
      opacity: 0.12,
      roughness: 0.08,
      metalness: 0.12,
      depthWrite: false,
    })
  );
  const subTicketFaceCanvas = document.createElement('canvas');
  subTicketFaceCanvas.width = 256;
  subTicketFaceCanvas.height = 128;
  const subTicketCtx = subTicketFaceCanvas.getContext('2d')!;
  subTicketCtx.fillStyle = '#141d19';
  subTicketCtx.fillRect(0, 0, 256, 128);
  subTicketCtx.strokeStyle = '#c89b54';
  subTicketCtx.lineWidth = 6;
  subTicketCtx.strokeRect(6, 6, 244, 116);
  subTicketCtx.fillStyle = '#f4ebd4';
  subTicketCtx.font = 'bold 28px Georgia, serif';
  subTicketCtx.textAlign = 'center';
  subTicketCtx.fillText('IRT TICKETS', 128, 54);
  subTicketCtx.fillStyle = '#e8ba68';
  subTicketCtx.font = 'bold 24px monospace';
  subTicketCtx.fillText('5¢ · TOKEN', 128, 94);
  const subTicketFaceTex = regTex(new THREE.CanvasTexture(subTicketFaceCanvas));
  subTicketFaceTex.colorSpace = THREE.SRGBColorSpace;
  const subTicketFaceMat = regMat(
    new THREE.MeshStandardMaterial({
      map: subTicketFaceTex,
      emissiveMap: subTicketFaceTex,
      emissive: new THREE.Color(0xd9a85a),
      emissiveIntensity: 0.55,
      roughness: 0.38,
      metalness: 0.15,
    })
  );

  const subCashFlagCanvas = document.createElement('canvas');
  subCashFlagCanvas.width = 256;
  subCashFlagCanvas.height = 128;
  const subCashCtx = subCashFlagCanvas.getContext('2d')!;
  subCashCtx.fillStyle = '#111111';
  subCashCtx.fillRect(0, 0, 256, 128);
  subCashCtx.strokeStyle = '#d4aa62';
  subCashCtx.lineWidth = 6;
  subCashCtx.strokeRect(8, 8, 240, 112);
  subCashCtx.fillStyle = '#fff1cf';
  subCashCtx.font = 'bold 52px Georgia, serif';
  subCashCtx.textAlign = 'center';
  subCashCtx.fillText('0.05', 128, 68);
  subCashCtx.fillStyle = '#d4aa62';
  subCashCtx.font = 'bold 20px monospace';
  subCashCtx.fillText('FARE PAID · 5¢', 128, 104);
  const subCashFlagTex = regTex(new THREE.CanvasTexture(subCashFlagCanvas));
  subCashFlagTex.colorSpace = THREE.SRGBColorSpace;
  const subCashFlagMat = regMat(
    new THREE.MeshStandardMaterial({
      map: subCashFlagTex,
      emissiveMap: subCashFlagTex,
      emissive: new THREE.Color(0xffe0a6),
      emissiveIntensity: 0.62,
      roughness: 0.3,
      metalness: 0.1,
    })
  );

  // Shared Subway Station Instanced Geometries
  const subStairW = 4.4;
  const subStairRun = 11.0;
  const subStepCount = 24;
  const subStepD = subStairRun / subStepCount;
  const subStepGeo = regGeo(
    applyBoxWorldUVs(
      new THREE.BoxGeometry(subStairW - 0.01, 0.34, subStepD + 0.004),
      subStairW - 0.01,
      0.34,
      subStepD + 0.004,
      12
    )
  );
  const subTreadGeo = regGeo(new THREE.BoxGeometry(subStairW - 0.06, 0.04, 0.09));
  const subPlaqueGeo = regGeo(new THREE.PlaneGeometry(3.8, 0.95));
  const subFrameGeo = regGeo(new THREE.BoxGeometry(1.4, 2.0, 0.08));
  const subPosterGeo = regGeo(new THREE.PlaneGeometry(1.25, 1.85));
  const subBoothPostGeo = regGeo(new THREE.BoxGeometry(0.14, 1.4, 0.14));
  const subTurnstilePedGeo = regGeo(new THREE.BoxGeometry(0.32, 1.05, 0.62));
  const subTurnstileCapGeo = regGeo(new THREE.BoxGeometry(0.36, 0.12, 0.66));
  const subTurnstileArmGeo = regGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6));
  const subColBaseGeo = regGeo(new THREE.BoxGeometry(0.58, 0.45, 0.58));
  const subColShaftGeo = regGeo(new THREE.BoxGeometry(0.36, 4.07, 0.36));
  const subGirderGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(0.45, 0.38, 36.95), 0.45, 0.38, 36.95, 12)
  );
  const subBenchSeatGeo = regGeo(new THREE.BoxGeometry(3.4, 0.14, 1.0));
  const subBenchBackGeo = regGeo(new THREE.BoxGeometry(3.4, 0.52, 0.12));
  const subBenchLegGeo = regGeo(new THREE.BoxGeometry(0.16, 0.46, 0.85));
  const subCordGeo = regGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 6));
  const subBulbGeo = regGeo(new THREE.SphereGeometry(0.18, 8, 8));
  const subRailGeo = regGeo(new THREE.BoxGeometry(70, 0.14, 0.12));
  const subTieGeo = regGeo(new THREE.BoxGeometry(0.32, 0.12, 2.35));
  const subMidColGeo = regGeo(new THREE.BoxGeometry(0.32, 6.15, 0.32));
  const subTunnelRoofGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(10.55, 0.45, 12.8), 10.55, 0.45, 12.8, 12)
  );
  const subTunnelSideGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(10.55, 6.25, 0.45), 10.55, 6.25, 0.45, 12)
  );
  const subSigGeo = regGeo(new THREE.SphereGeometry(0.2, 8, 8));
  const subWallLampShadeGeo = regGeo(new THREE.BoxGeometry(0.32, 0.16, 0.22));
  const subWallLampBulbGeo = regGeo(new THREE.SphereGeometry(0.14, 8, 8));
  const subUnderStepCount = 16;
  const subUnderStepRun = 6.0;
  const subUnderStepD = subUnderStepRun / subUnderStepCount;
  const subUnderStepGeo = regGeo(
    applyBoxWorldUVs(
      new THREE.BoxGeometry(3.59, 0.44, subUnderStepD + 0.004),
      3.59,
      0.44,
      subUnderStepD + 0.004,
      48.4,
      15.4
    )
  );
  const subUnderTreadGeo = regGeo(new THREE.BoxGeometry(3.54, 0.04, 0.09));
  const subConnFloorGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(4.0, 0.24, 70.0), 4.0, 0.24, 70.0, 48.4, 15.4)
  );
  const subConnWallGeo = regGeo(
    applyBoxWorldUVs(
      new THREE.BoxGeometry(0.35, 4.0, 70.0),
      0.35,
      4.0,
      70.0,
      16,
      5.2,
      1 - 4.0 / 5.2
    )
  );
  const subConnRoofGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.45, 70.0), 4.4, 0.45, 70.0, 12)
  );

  // Shared Subway Token Booth Interior Geometries (hollow booth, ticket machine, cash register, clerk desk & stool)
  const subBoothFloorMatGeo = regGeo(new THREE.BoxGeometry(2.82, 0.03, 1.72));
  const subBoothWallFBGeo = regGeo(new THREE.BoxGeometry(3.1, 1.14, 0.14));
  const subBoothWallLRGeo = regGeo(new THREE.BoxGeometry(0.14, 1.14, 1.72));
  const subBoothDoorPanelGeo = regGeo(new THREE.BoxGeometry(0.03, 0.96, 0.78));
  const subBoothDoorKnobGeo = regGeo(new THREE.SphereGeometry(0.035, 8, 6));
  const subBoothSillFBGeo = regGeo(new THREE.BoxGeometry(3.3, 0.12, 0.4));
  const subBoothSillLRGeo = regGeo(new THREE.BoxGeometry(0.4, 0.12, 1.4));
  const subBoothRoofGeo = regGeo(new THREE.BoxGeometry(3.4, 0.55, 2.3));
  const subBoothSignGeo = regGeo(new THREE.PlaneGeometry(2.4, 0.52));
  const subBoothTransomFBGeo = regGeo(new THREE.BoxGeometry(2.9, 0.055, 0.06));
  const subBoothTransomLRGeo = regGeo(new THREE.BoxGeometry(0.06, 0.055, 1.8));
  const subBoothBarFullGeo = regGeo(new THREE.BoxGeometry(0.024, 1.14, 0.024));
  const subBoothBarPassGeo = regGeo(new THREE.BoxGeometry(0.024, 0.88, 0.024));
  const subBoothGlassFBGeo = regGeo(new THREE.BoxGeometry(2.86, 0.2, 0.012));
  const subBoothGlassBayGeo = regGeo(new THREE.BoxGeometry(1.32, 0.92, 0.012));
  const subBoothGlassSideGeo = regGeo(new THREE.BoxGeometry(0.012, 1.12, 1.76));
  const subBoothLampCanopyGeo = regGeo(new THREE.CylinderGeometry(0.09, 0.12, 0.04, 10));
  const subBoothLampStemGeo = regGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 8));
  const subBoothLampShadeGeo = regGeo(new THREE.ConeGeometry(0.24, 0.14, 12, 1, true));
  const subBoothLampBulbGeo = regGeo(new THREE.SphereGeometry(0.065, 8, 8));

  // Clerk Desk, Coin Tray & Swivel Stool
  const subBoothDeskTopGeo = regGeo(new THREE.BoxGeometry(1.22, 0.08, 0.56));
  const subBoothDeskSideGeo = regGeo(new THREE.BoxGeometry(0.06, 1.13, 0.52));
  const subBoothDeskDrawerGeo = regGeo(new THREE.BoxGeometry(0.48, 0.18, 0.46));
  const subBoothCoinTrayGeo = regGeo(new THREE.BoxGeometry(0.22, 0.022, 0.15));
  const subBoothCoinStackGeo = regGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 8));
  const subBoothStoolPedGeo = regGeo(new THREE.CylinderGeometry(0.05, 0.22, 0.42, 8));
  const subBoothStoolRingGeo = regGeo(new THREE.TorusGeometry(0.18, 0.016, 6, 14));
  subBoothStoolRingGeo.rotateX(Math.PI / 2);
  const subBoothStoolSpindleGeo = regGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.34, 8));
  const subBoothStoolBaseGeo = regGeo(new THREE.CylinderGeometry(0.2, 0.19, 0.04, 12));
  const subBoothStoolCushionGeo = regGeo(new THREE.CylinderGeometry(0.19, 0.2, 0.07, 12));

  // Vintage 1930s IRT Mechanical Ticket Machine
  const subTmPlinthGeo = regGeo(new THREE.BoxGeometry(0.66, 0.12, 0.54));
  const subTmLowerCabGeo = regGeo(new THREE.BoxGeometry(0.56, 0.96, 0.46));
  const subTmVaultDoorGeo = regGeo(new THREE.BoxGeometry(0.38, 0.54, 0.035));
  const subTmDoorHandleGeo = regGeo(new THREE.BoxGeometry(0.09, 0.025, 0.04));
  const subTmWaistCollarGeo = regGeo(new THREE.BoxGeometry(0.62, 0.06, 0.52));
  const subTmUpperCabGeo = regGeo(new THREE.BoxGeometry(0.52, 0.42, 0.38));
  const subTmControlDeckGeo = regGeo(new THREE.BoxGeometry(0.48, 0.1, 0.2));
  const subTmButtonGeo = regGeo(new THREE.BoxGeometry(0.055, 0.035, 0.04));
  const subTmCoinSlotGeo = regGeo(new THREE.BoxGeometry(0.06, 0.08, 0.03));
  const subTmChuteGeo = regGeo(new THREE.BoxGeometry(0.13, 0.05, 0.08));
  const subTmTicketStripGeo = regGeo(new THREE.BoxGeometry(0.08, 0.012, 0.1));
  const subTmWindowFrameGeo = regGeo(new THREE.BoxGeometry(0.36, 0.22, 0.04));
  const subTmRollGeo = regGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.2, 12));
  subTmRollGeo.rotateZ(Math.PI / 2);
  const subTmCrestGeo = regGeo(new THREE.BoxGeometry(0.54, 0.14, 0.4));
  const subTmMarqueeGeo = regGeo(new THREE.BoxGeometry(0.42, 0.12, 0.02));
  const subTmTopGlobeGeo = regGeo(new THREE.SphereGeometry(0.065, 10, 8));
  const subTmCrankArmGeo = regGeo(new THREE.BoxGeometry(0.04, 0.22, 0.04));
  const subTmCrankGripGeo = regGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.1, 8));
  subTmCrankGripGeo.rotateZ(Math.PI / 2);

  // Vintage 1930s Brass Cash Register
  const subCashBaseGeo = regGeo(new THREE.BoxGeometry(0.46, 0.14, 0.36));
  const subCashDrawerGeo = regGeo(new THREE.BoxGeometry(0.4, 0.09, 0.14));
  const subCashHandleGeo = regGeo(new THREE.BoxGeometry(0.14, 0.025, 0.04));
  const subCashBodyGeo = regGeo(new THREE.BoxGeometry(0.42, 0.26, 0.26));
  const subCashTopCrestGeo = regGeo(new THREE.BoxGeometry(0.38, 0.06, 0.22));
  const subCashKeyDeckGeo = regGeo(new THREE.BoxGeometry(0.37, 0.16, 0.17));
  const subCashKeyRowGeo = regGeo(new THREE.BoxGeometry(0.33, 0.028, 0.032));
  const subCashFlagFrameGeo = regGeo(new THREE.BoxGeometry(0.3, 0.16, 0.06));
  const subCashFlagFaceGeo = regGeo(new THREE.BoxGeometry(0.25, 0.11, 0.07));
  const subCashReceiptDrumGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.1, 10));
  subCashReceiptDrumGeo.rotateZ(Math.PI / 2);
  const subCashReceiptPaperGeo = regGeo(new THREE.BoxGeometry(0.04, 0.08, 0.01));
  const subCashCrankArmGeo = regGeo(new THREE.BoxGeometry(0.028, 0.17, 0.03));
  const subCashCrankGripGeo = regGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.08, 8));
  subCashCrankGripGeo.rotateZ(Math.PI / 2);

  // Pre-bake static underground subway station & hollow token booth prototype once across all stations
  const SUB_STAIR_MIN_X = MAIN_STAIR_MIN_X;
  const SUB_STAIR_MAX_X = MAIN_STAIR_MAX_X;
  const SUB_STAIR_CENTER_X = MAIN_STAIR_CENTER_X;
  const SUB_STAIR_TOP_Z = MAIN_STAIR_TOP_Z;
  const SUB_STAIR_BOT_Z = MAIN_STAIR_BOT_Z;
  const SUB_TURNSTILE_XS = [-3.6, -1.8, 0.0, 1.8];
  const SUB_COL_XS = [-18, -9, 0, 9, 18];
  const SUB_BENCH_XS = [-13.5, -4.5, 13.5];
  const SUB_PLAT_LIGHTS_X = [-15, -4, 6, 16];
  const SUB_MID_COL_COUNT = 14;
  const SUB_TUNNEL_SCONCE_XS = [30];

  const subNorthPlatFullGeo = regGeo(
    applyBoxWorldUVs(new THREE.BoxGeometry(48.0, 0.24, 7.775), 48.0, 0.24, 7.775, 48.4, 15.4)
  );
  const subNorthPlatCutDefs: Array<{ cx: number; cz: number; geo: THREE.BoxGeometry }> = (
    [
      [-24.0, -16.6, -10.975, -3.2],
      [-9.6, 24.0, -10.975, -3.2],
      [-16.6, -9.6, -10.975, -10.4],
      [-16.6, -9.6, -7.2, -3.2],
    ] as Array<[number, number, number, number]>
  ).map(([x0, x1, z0, z1]) => {
    const w = x1 - x0;
    const d = z1 - z0;
    return {
      cx: (x0 + x1) / 2,
      cz: (z0 + z1) / 2,
      geo: regGeo(applyBoxWorldUVs(new THREE.BoxGeometry(w, 0.24, d), w, 0.24, d, 48.4, 15.4)),
    };
  });

  const bakedSubwayStationParts: BakedStaticPart[] = (() => {
    const protoGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    // Stepped Stairwell (descends +Z evenly from z = -22.425, y = 0.14 down to z = -11.425, y = -6.0, flush with station north wall)
    const stepsInst = new THREE.InstancedMesh(subStepGeo, mats.sootConcrete, subStepCount);
    const treadsInst = new THREE.InstancedMesh(subTreadGeo, mats.agedBrass, subStepCount);
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < subStepCount; i++) {
      const t = (i + 0.5) / subStepCount;
      const sy = THREE.MathUtils.lerp(0.14, -6.0, t) - 0.17;
      const sz = THREE.MathUtils.lerp(SUB_STAIR_TOP_Z, SUB_STAIR_BOT_Z, t);
      _instDummy.position.set(SUB_STAIR_CENTER_X, sy, sz);
      _instDummy.updateMatrix();
      stepsInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(SUB_STAIR_CENTER_X, sy + 0.18, sz + subStepD * 0.36);
      _instDummy.updateMatrix();
      treadsInst.setMatrixAt(i, _instDummy.matrix);
    }
    stepsInst.receiveShadow = true;
    protoGroup.add(stepsInst, treadsInst);

    // Full-length tiled stairwell side walls (z = -22.425 .. -11.425) meeting north station wall cleanly flush
    const stairWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.32, 6.0, MAIN_STAIR_RUN), 0.32, 6.0, MAIN_STAIR_RUN, 16, 6.0)
    );
    const sWallL = new THREE.Mesh(stairWallGeo, mats.subwayTileWall);
    sWallL.position.set(SUB_STAIR_MIN_X - 0.16, -3.0, MAIN_STAIR_MID_Z);
    const sWallR = new THREE.Mesh(stairWallGeo, mats.subwayTileWall);
    sWallR.position.set(SUB_STAIR_MAX_X + 0.16, -3.0, MAIN_STAIR_MID_Z);
    protoGroup.add(sWallL, sWallR);

    // North & South Concourse/Platform Tiles (underpass stair pit cutouts at x:-22.8..-19.2; north back floor added per station)
    const addPlatTileBox = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      const mesh = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, 0.24, d), w, 0.24, d, 48.4, 15.4)),
        mats.subwayFloor
      );
      mesh.position.set((x0 + x1) / 2, -6.12, (z0 + z1) / 2);
      mesh.receiveShadow = true;
      protoGroup.add(mesh);
    };
    // North stairwell doorway threshold floor (z = -11.425 .. -10.975, seamlessly meeting bottom step)
    addPlatTileBox(SUB_STAIR_MIN_X, SUB_STAIR_MAX_X, -11.425, -10.975);
    // North platform tiles (z = -3.2 .. 4.95; back zone -10.975 .. -3.2 is added dynamically in buildSubwayStation)
    addPlatTileBox(-24.0, 24.0, 2.8, 4.95);
    addPlatTileBox(-24.0, -22.8, -3.2, 2.8);
    addPlatTileBox(-19.2, 24.0, -3.2, 2.8);
    // South platform tiles (z = 13.85 .. 25.975, x = -24.0 .. 24.0, pit cutout at z = 16.4 .. 22.4)
    addPlatTileBox(-24.0, 24.0, 13.85, 16.4);
    addPlatTileBox(-24.0, 24.0, 22.4, 25.975);
    addPlatTileBox(-24.0, -22.8, 16.4, 22.4);
    addPlatTileBox(-19.2, 24.0, 16.4, 22.4);

    const platApronGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(48.0, 1.01, 0.35), 48.0, 1.01, 0.35, 12)
    );
    const platApronNorth = new THREE.Mesh(platApronGeo, mats.sootConcrete);
    platApronNorth.position.set(0, -6.745, 4.725);
    const platApronSouth = new THREE.Mesh(platApronGeo, mats.sootConcrete);
    platApronSouth.position.set(0, -6.745, 14.075);
    protoGroup.add(platApronNorth, platApronSouth);

    const yellowStrip = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(47.98, 0.05, 0.52)),
      mats.subwaySafetyYellow
    );
    yellowStrip.position.set(0, -5.985, 4.66);
    const yellowStripSouth = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(47.98, 0.05, 0.52)),
      mats.subwaySafetyYellow
    );
    yellowStripSouth.position.set(0, -5.985, 14.14);
    protoGroup.add(yellowStrip, yellowStripSouth);

    // Continuous station ceiling slab (z = -10.975 .. +26.425, underside at y = -1.10) + north-wall cap strips clear of nLintel
    const ceilingSlab = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(48.9, 0.45, 37.4), 48.9, 0.45, 37.4, 12)),
      mats.sootConcrete
    );
    ceilingSlab.position.set(0, -0.875, 7.725);
    const ceilLeftStrip = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(36.65, 0.45, 0.45), 36.65, 0.45, 0.45, 12)),
      mats.sootConcrete
    );
    ceilLeftStrip.position.set(-6.125, -0.875, -11.2);
    const ceilRightStrip = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(7.85, 0.45, 0.45), 7.85, 0.45, 0.45, 12)),
      mats.sootConcrete
    );
    ceilRightStrip.position.set(20.525, -0.875, -11.2);
    protoGroup.add(ceilingSlab, ceilLeftStrip, ceilRightStrip);

    const nWallWest = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(1.2, 4.9, 0.45), 1.2, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    nWallWest.position.set(-23.4, -3.55, -11.2);
    const nTransferLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(3.6, 1.8, 0.45),
          3.6,
          1.8,
          0.45,
          16,
          4.9,
          1 - 1.8 / 4.9
        )
      ),
      mats.subwayTileWall
    );
    nTransferLintel.position.set(-21.0, -2.0, -11.2);
    const nWallMid = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(31.4, 4.9, 0.45), 31.4, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    nWallMid.position.set(-3.5, -3.55, -11.2);
    const nWallRight = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(7.4, 4.9, 0.45), 7.4, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    nWallRight.position.set(20.3, -3.55, -11.2);
    // Main stair entrance overhead header (y = -1.48 .. 0.00 -> 4.52m headroom matching station girders, sealing cleanly to street level)
    const nLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(4.4, 1.48, 0.45),
          4.4,
          1.48,
          0.45,
          16,
          4.9,
          1 - 1.48 / 4.9
        )
      ),
      mats.subwayTileWall
    );
    nLintel.position.set(SUB_STAIR_CENTER_X, -0.74, -11.2);

    const endWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.45, 4.9, 15.5), 0.45, 4.9, 15.5, 16, 4.9)
    );
    const wWall = new THREE.Mesh(endWallGeo, mats.subwayTileWall);
    wWall.position.set(-24.225, -3.55, -3.675);
    const eWall = new THREE.Mesh(endWallGeo, mats.subwayTileWall);
    eWall.position.set(24.225, -3.55, -3.675);
    const portalCornerGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.45, 6.25, 0.875), 0.45, 6.25, 0.875, 16, 5.2)
    );
    const nwCorner = new THREE.Mesh(portalCornerGeo, mats.subwayTileWall);
    nwCorner.position.set(-24.225, -4.225, 4.5125);
    const neCorner = new THREE.Mesh(portalCornerGeo, mats.subwayTileWall);
    neCorner.position.set(24.225, -4.225, 4.5125);
    protoGroup.add(
      nWallWest,
      nTransferLintel,
      nWallMid,
      nWallRight,
      nLintel,
      wWall,
      eWall,
      nwCorner,
      neCorner
    );

    // South Platform Back Wall (with N-S transfer portal at x=-21.0 and Under-Street Entry portal at x=5.4) & End Walls
    const sWallWest = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(1.2, 4.9, 0.45), 1.2, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    sWallWest.position.set(-23.4, -3.55, 26.2);
    const sTransferLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(3.6, 1.8, 0.45),
          3.6,
          1.8,
          0.45,
          16,
          4.9,
          1 - 1.8 / 4.9
        )
      ),
      mats.subwayTileWall
    );
    sTransferLintel.position.set(-21.0, -2.0, 26.2);
    const sWallMid = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(22.4, 4.9, 0.45), 22.4, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    sWallMid.position.set(-8.0, -3.55, 26.2);
    const sEntryLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(4.4, 1.8, 0.45),
          4.4,
          1.8,
          0.45,
          16,
          4.9,
          1 - 1.8 / 4.9
        )
      ),
      mats.subwayTileWall
    );
    sEntryLintel.position.set(5.4, -2.0, 26.2);
    const sWallEast = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(16.4, 4.9, 0.45), 16.4, 4.9, 0.45, 16, 4.9)),
      mats.subwayTileWall
    );
    sWallEast.position.set(15.8, -3.55, 26.2);

    const sEndWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.45, 4.9, 11.7), 0.45, 4.9, 11.7, 16, 4.9)
    );
    const swWall = new THREE.Mesh(sEndWallGeo, mats.subwayTileWall);
    swWall.position.set(-24.225, -3.55, 20.575);
    const seWall = new THREE.Mesh(sEndWallGeo, mats.subwayTileWall);
    seWall.position.set(24.225, -3.55, 20.575);
    const swCorner = new THREE.Mesh(portalCornerGeo, mats.subwayTileWall);
    swCorner.position.set(-24.225, -4.225, 14.2875);
    const seCorner = new THREE.Mesh(portalCornerGeo, mats.subwayTileWall);
    seCorner.position.set(24.225, -4.225, 14.2875);
    protoGroup.add(
      sWallWest,
      sTransferLintel,
      sWallMid,
      sEntryLintel,
      sWallEast,
      swWall,
      seWall,
      swCorner,
      seCorner
    );

    // North Transfer Stub (z = -35.0 .. -11.425 walls/roof, floor extends to -10.975)
    const nStubFloor = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(4.0, 0.24, 24.025), 4.0, 0.24, 24.025, 48.4, 15.4)
      ),
      mats.subwayFloor
    );
    nStubFloor.position.set(-21.0, -6.12, -22.9875);
    const nStubWallGeo = regTmp(
      applyBoxWorldUVs(
        new THREE.BoxGeometry(0.35, 4.0, 23.575),
        0.35,
        4.0,
        23.575,
        16,
        5.2,
        1 - 4.0 / 5.2
      )
    );
    const nStubWallL = new THREE.Mesh(nStubWallGeo, mats.subwayTileWall);
    nStubWallL.position.set(-22.975, -4.0, -23.2125);
    const nStubWallR = new THREE.Mesh(nStubWallGeo, mats.subwayTileWall);
    nStubWallR.position.set(-19.025, -4.0, -23.2125);
    const nStubRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.45, 23.575), 4.4, 0.45, 23.575, 12)),
      mats.sootConcrete
    );
    nStubRoof.position.set(-21.0, -1.775, -23.2125);
    const nTransferSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.2, 0.62)),
      mats.createSubwaySignMaterial('TRANSFER · LINE N')
    );
    nTransferSign.position.set(-21.0, -2.5, -10.935);
    protoGroup.add(nStubFloor, nStubWallL, nStubWallR, nStubRoof, nTransferSign);
    for (const tz of [-17.0, -29.0]) {
      const bulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
      bulb.position.set(-21.0, -2.14, tz);
      protoGroup.add(bulb);
    }

    // Platform Underpass Stair Pit Railings (North & South Pits)
    const pitRailSideGeo = regTmp(new THREE.BoxGeometry(0.14, 1.06, 5.97));
    const pitRailTopSideGeo = regTmp(new THREE.BoxGeometry(0.18, 0.08, 5.95));
    const pitRailL = new THREE.Mesh(pitRailSideGeo, mats.rustedIron);
    pitRailL.position.set(-22.88, -5.47, -0.215);
    const pitRailR = new THREE.Mesh(pitRailSideGeo, mats.rustedIron);
    pitRailR.position.set(-19.12, -5.47, -0.215);
    const pitTopL = new THREE.Mesh(pitRailTopSideGeo, mats.agedBrass);
    pitTopL.position.set(-22.88, -4.9, -0.225);
    const pitTopR = new THREE.Mesh(pitRailTopSideGeo, mats.agedBrass);
    pitTopR.position.set(-19.12, -4.9, -0.225);
    const pitEndBar = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.9, 1.06, 0.14)),
      mats.rustedIron
    );
    pitEndBar.position.set(-21.0, -5.47, 2.84);
    const pitEndCap = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.94, 0.08, 0.18)),
      mats.agedBrass
    );
    pitEndCap.position.set(-21.0, -4.9, 2.84);
    const sTransferSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.2, 0.62)),
      mats.createSubwaySignMaterial('CROSSOVER · OPPOSITE')
    );
    sTransferSign.position.set(-21.0, -2.5, -3.15);
    sTransferSign.rotation.y = Math.PI;
    protoGroup.add(pitRailL, pitRailR, pitTopL, pitTopR, pitEndBar, pitEndCap, sTransferSign);

    // South Pit Railings (trackside end at z = 16.36, open into concourse at z = 22.4)
    const sPitRailL = new THREE.Mesh(pitRailSideGeo, mats.rustedIron);
    sPitRailL.position.set(-22.88, -5.47, 19.415);
    const sPitRailR = new THREE.Mesh(pitRailSideGeo, mats.rustedIron);
    sPitRailR.position.set(-19.12, -5.47, 19.415);
    const sPitTopL = new THREE.Mesh(pitRailTopSideGeo, mats.agedBrass);
    sPitTopL.position.set(-22.88, -4.9, 19.425);
    const sPitTopR = new THREE.Mesh(pitRailTopSideGeo, mats.agedBrass);
    sPitTopR.position.set(-19.12, -4.9, 19.425);
    const sPitEndBar = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.9, 1.06, 0.14)),
      mats.rustedIron
    );
    sPitEndBar.position.set(-21.0, -5.47, 16.36);
    const sPitEndCap = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.94, 0.08, 0.18)),
      mats.agedBrass
    );
    sPitEndCap.position.set(-21.0, -4.9, 16.36);
    const nCrossoverSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.2, 0.62)),
      mats.createSubwaySignMaterial('CROSSOVER · OPPOSITE')
    );
    nCrossoverSign.position.set(-21.0, -2.5, 22.35);
    protoGroup.add(sPitRailL, sPitRailR, sPitTopL, sPitTopR, sPitEndBar, sPitEndCap, nCrossoverSign);

    const downStairWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.35, 3.96, 6.0), 0.35, 3.96, 6.0, 16, 4.3)
    );
    const downStairWallL = new THREE.Mesh(downStairWallGeo, mats.subwayTileWall);
    downStairWallL.position.set(-22.975, -8.22, -0.2);
    const downStairWallR = new THREE.Mesh(downStairWallGeo, mats.subwayTileWall);
    downStairWallR.position.set(-19.025, -8.22, -0.2);
    const upStairWallL = new THREE.Mesh(downStairWallGeo, mats.subwayTileWall);
    upStairWallL.position.set(-22.975, -8.22, 19.4);
    const upStairWallR = new THREE.Mesh(downStairWallGeo, mats.subwayTileWall);
    upStairWallR.position.set(-19.025, -8.22, 19.4);
    const soffitGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(3.6, 1.31, 0.35), 3.6, 1.31, 0.35, 16, 4.3)
    );
    const downStairSoffit = new THREE.Mesh(soffitGeo, mats.subwayTileWall);
    downStairSoffit.position.set(-21.0, -6.895, 2.975);
    const upStairSoffit = new THREE.Mesh(soffitGeo, mats.subwayTileWall);
    upStairSoffit.position.set(-21.0, -6.895, 16.225);
    const stairHeadCord = new THREE.Mesh(subCordGeo, mats.rustedIron);
    stairHeadCord.position.set(-21.0, -1.38, 0.2);
    const stairHeadBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    stairHeadBulb.position.set(-21.0, -1.68, 0.2);
    const sStairHeadCord = new THREE.Mesh(subCordGeo, mats.rustedIron);
    sStairHeadCord.position.set(-21.0, -1.38, 19.0);
    const sStairHeadBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    sStairHeadBulb.position.set(-21.0, -1.68, 19.0);
    protoGroup.add(
      downStairWallL,
      downStairWallR,
      upStairWallL,
      upStairWallR,
      downStairSoffit,
      upStairSoffit,
      stairHeadCord,
      stairHeadBulb,
      sStairHeadCord,
      sStairHeadBulb
    );

    // Underpass Steps & Treads
    const uStepsInst = new THREE.InstancedMesh(
      subUnderStepGeo,
      mats.subwayFloor,
      subUnderStepCount * 2
    );
    const uTreadsInst = new THREE.InstancedMesh(
      subUnderTreadGeo,
      mats.agedBrass,
      subUnderStepCount * 2
    );
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < subUnderStepCount; i++) {
      const t = (i + 0.5) / subUnderStepCount;
      const dTopY = THREE.MathUtils.lerp(-6.0, -10.2, t);
      const dSz = THREE.MathUtils.lerp(-3.2, 2.8, t);
      _instDummy.position.set(-21.0, dTopY - 0.22, dSz);
      _instDummy.updateMatrix();
      uStepsInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(-21.0, dTopY + 0.012, dSz + subUnderStepD * 0.36);
      _instDummy.updateMatrix();
      uTreadsInst.setMatrixAt(i, _instDummy.matrix);

      const uTopY = THREE.MathUtils.lerp(-10.2, -6.0, t);
      const uSz = THREE.MathUtils.lerp(16.4, 22.4, t);
      _instDummy.position.set(-21.0, uTopY - 0.22, uSz);
      _instDummy.updateMatrix();
      uStepsInst.setMatrixAt(subUnderStepCount + i, _instDummy.matrix);
      _instDummy.position.set(-21.0, uTopY + 0.012, uSz - subUnderStepD * 0.36);
      _instDummy.updateMatrix();
      uTreadsInst.setMatrixAt(subUnderStepCount + i, _instDummy.matrix);
    }
    uStepsInst.receiveShadow = true;
    protoGroup.add(uStepsInst, uTreadsInst);

    // Under-track Cross-Passage
    const underFloor = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(4.0, 0.24, 13.6), 4.0, 0.24, 13.6, 48.4, 15.4)
      ),
      mats.subwayFloor
    );
    underFloor.position.set(-21.0, -10.32, 9.6);
    const underWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(0.35, 2.43, 13.6), 0.35, 2.43, 13.6, 16, 2.8)
    );
    const underWallL = new THREE.Mesh(underWallGeo, mats.subwayTileWall);
    underWallL.position.set(-22.975, -8.985, 9.6);
    const underWallR = new THREE.Mesh(underWallGeo, mats.subwayTileWall);
    underWallR.position.set(-19.025, -8.985, 9.6);
    const underCeiling = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.3, 0.22, 13.6), 4.3, 0.22, 13.6, 12)),
      mats.sootConcrete
    );
    underCeiling.position.set(-21.0, -7.66, 9.6);
    protoGroup.add(underFloor, underWallL, underWallR, underCeiling);
    for (const uz of [5.8, 13.4]) {
      const bulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
      bulb.position.set(-21.0, -7.88, uz);
      protoGroup.add(bulb);
    }

    // South Transfer Stub (z = 26.425 .. 35.0 walls/roof, floor starts at 25.975)
    const sStubFloor = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(4.0, 0.24, 9.025), 4.0, 0.24, 9.025, 48.4, 15.4)
      ),
      mats.subwayFloor
    );
    sStubFloor.position.set(-21.0, -6.12, 30.4875);
    const sStubWallGeo = regTmp(
      applyBoxWorldUVs(
        new THREE.BoxGeometry(0.35, 4.0, 8.575),
        0.35,
        4.0,
        8.575,
        16,
        5.2,
        1 - 4.0 / 5.2
      )
    );
    const sStubWallL = new THREE.Mesh(sStubWallGeo, mats.subwayTileWall);
    sStubWallL.position.set(-22.975, -4.0, 30.7125);
    const sStubWallR = new THREE.Mesh(sStubWallGeo, mats.subwayTileWall);
    sStubWallR.position.set(-19.025, -4.0, 30.7125);
    const sStubRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.45, 8.575), 4.4, 0.45, 8.575, 12)),
      mats.sootConcrete
    );
    sStubRoof.position.set(-21.0, -1.775, 30.7125);
    const sStubBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    sStubBulb.position.set(-21.0, -2.14, 30.6);
    const sTransferPortalSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.2, 0.62)),
      mats.createSubwaySignMaterial('TRANSFER · LINE S')
    );
    sTransferPortalSign.position.set(-21.0, -2.5, 25.935);
    sTransferPortalSign.rotation.y = Math.PI;
    protoGroup.add(sStubFloor, sStubWallL, sStubWallR, sStubRoof, sStubBulb, sTransferPortalSign);

    // East Under-Street Entrance Connector (x = 5.4, x:3.2..7.6, z = 26.425 .. 35.0 walls/roof)
    const sEntryFloor = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.24, 9.025), 4.4, 0.24, 9.025, 48.4, 15.4)
      ),
      mats.subwayFloor
    );
    sEntryFloor.position.set(5.4, -6.12, 30.4875);
    const sEntryWallL = new THREE.Mesh(sStubWallGeo, mats.subwayTileWall);
    sEntryWallL.position.set(3.025, -4.0, 30.7125);
    const sEntryWallR = new THREE.Mesh(sStubWallGeo, mats.subwayTileWall);
    sEntryWallR.position.set(7.775, -4.0, 30.7125);
    const sEntryRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(5.1, 0.45, 8.575), 5.1, 0.45, 8.575, 12)),
      mats.sootConcrete
    );
    sEntryRoof.position.set(5.4, -1.775, 30.7125);
    const sEntryBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    sEntryBulb.position.set(5.4, -2.14, 30.6);
    const sEntryPortalSign = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.6, 0.62)),
      mats.createSubwaySignMaterial('STREET EXIT · ACROSS AVE')
    );
    sEntryPortalSign.position.set(5.4, -2.5, 25.935);
    sEntryPortalSign.rotation.y = Math.PI;
    protoGroup.add(
      sEntryFloor,
      sEntryWallL,
      sEntryWallR,
      sEntryRoof,
      sEntryBulb,
      sEntryPortalSign
    );

    // Posters & Brass Frames (North & South platforms)
    const posterXs = [-12.0, -9.5, 2.0, 20.2];
    const southPosterXs = [-11.5, 0.5, 10.0, 20.2];
    const frameInst = new THREE.InstancedMesh(
      subFrameGeo,
      mats.agedBrass,
      posterXs.length + southPosterXs.length
    );
    for (let i = 0; i < posterXs.length; i++) {
      const px = posterXs[i];
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.position.set(px, -3.45, -10.945);
      _instDummy.updateMatrix();
      frameInst.setMatrixAt(i, _instDummy.matrix);
      const poster = new THREE.Mesh(subPosterGeo, mats.createSubwayPosterMaterial(i));
      poster.position.set(px, -3.45, -10.885);
      protoGroup.add(poster);
    }
    for (let i = 0; i < southPosterXs.length; i++) {
      const px = southPosterXs[i];
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.position.set(px, -3.45, 25.945);
      _instDummy.updateMatrix();
      frameInst.setMatrixAt(posterXs.length + i, _instDummy.matrix);
      const poster = new THREE.Mesh(subPosterGeo, mats.createSubwayPosterMaterial(i + 1));
      poster.position.set(px, -3.45, 25.885);
      poster.rotation.y = Math.PI;
      protoGroup.add(poster);
    }
    protoGroup.add(frameInst);

    // Hollow Art Deco Token Booth with Detailed Interior
    const boothGroup = new THREE.Group();
    boothGroup.position.set(4.2, -6.0, -5.4);

    const boothMat = new THREE.Mesh(subBoothFloorMatGeo, mats.carTire);
    boothMat.position.set(0, 0.015, 0);
    boothMat.receiveShadow = true;

    const wallNorth = new THREE.Mesh(subBoothWallFBGeo, mats.mahoganyWood);
    wallNorth.position.set(0, 0.57, -0.93);
    const wallSouth = new THREE.Mesh(subBoothWallFBGeo, mats.mahoganyWood);
    wallSouth.position.set(0, 0.57, 0.93);
    const wallWest = new THREE.Mesh(subBoothWallLRGeo, mats.mahoganyWood);
    wallWest.position.set(-1.48, 0.57, 0);
    const wallEast = new THREE.Mesh(subBoothWallLRGeo, mats.mahoganyWood);
    wallEast.position.set(1.48, 0.57, 0);

    const doorPanel = new THREE.Mesh(subBoothDoorPanelGeo, mats.mahoganyWood);
    doorPanel.position.set(1.555, 0.52, 0.25);
    const doorKnob = new THREE.Mesh(subBoothDoorKnobGeo, mats.agedBrass);
    doorKnob.position.set(1.585, 0.96, -0.05);

    const sillNorth = new THREE.Mesh(subBoothSillFBGeo, mats.agedBrass);
    sillNorth.position.set(0, 1.18, -0.9);
    const sillSouth = new THREE.Mesh(subBoothSillFBGeo, mats.agedBrass);
    sillSouth.position.set(0, 1.18, 0.9);
    const sillWest = new THREE.Mesh(subBoothSillLRGeo, mats.agedBrass);
    sillWest.position.set(-1.46, 1.18, 0);
    const sillEast = new THREE.Mesh(subBoothSillLRGeo, mats.agedBrass);
    sillEast.position.set(1.46, 1.18, 0);

    const postInst = new THREE.InstancedMesh(subBoothPostGeo, mats.agedBrass, 6);
    let postIdx = 0;
    for (const bxOff of [-1.45, 0, 1.45]) {
      for (const bzOff of [-0.9, 0.9]) {
        _instDummy.position.set(bxOff, 1.9, bzOff);
        _instDummy.updateMatrix();
        postInst.setMatrixAt(postIdx++, _instDummy.matrix);
      }
    }

    const transomN = new THREE.Mesh(subBoothTransomFBGeo, mats.agedBrass);
    transomN.position.set(0, 2.18, -0.9);
    const transomS = new THREE.Mesh(subBoothTransomFBGeo, mats.agedBrass);
    transomS.position.set(0, 2.18, 0.9);
    const transomW = new THREE.Mesh(subBoothTransomLRGeo, mats.agedBrass);
    transomW.position.set(-1.45, 2.18, 0);
    const transomE = new THREE.Mesh(subBoothTransomLRGeo, mats.agedBrass);
    transomE.position.set(1.45, 2.18, 0);

    const barL1 = new THREE.Mesh(subBoothBarFullGeo, mats.agedBrass);
    barL1.position.set(-1.18, 1.81, -0.9);
    const barL2 = new THREE.Mesh(subBoothBarFullGeo, mats.agedBrass);
    barL2.position.set(-0.26, 1.81, -0.9);
    const barR1 = new THREE.Mesh(subBoothBarPassGeo, mats.agedBrass);
    barR1.position.set(0.34, 1.94, -0.9);
    const barR2 = new THREE.Mesh(subBoothBarPassGeo, mats.agedBrass);
    barR2.position.set(0.72, 1.94, -0.9);
    const barR3 = new THREE.Mesh(subBoothBarPassGeo, mats.agedBrass);
    barR3.position.set(1.1, 1.94, -0.9);

    const glassTransomN = new THREE.Mesh(subBoothGlassFBGeo, subBoothGlassMat);
    glassTransomN.position.set(0, 2.28, -0.9);
    const glassBayL = new THREE.Mesh(subBoothGlassBayGeo, subBoothGlassMat);
    glassBayL.position.set(-0.72, 1.71, -0.9);
    const glassS = new THREE.Mesh(subBoothGlassSideGeo, subBoothGlassMat);
    glassS.rotation.y = Math.PI / 2;
    glassS.scale.set(1, 1, 2.86 / 1.76);
    glassS.position.set(0, 1.81, 0.9);
    const glassW = new THREE.Mesh(subBoothGlassSideGeo, subBoothGlassMat);
    glassW.position.set(-1.45, 1.81, 0);
    const glassE = new THREE.Mesh(subBoothGlassSideGeo, subBoothGlassMat);
    glassE.position.set(1.45, 1.81, 0);

    const boothRoof = new THREE.Mesh(subBoothRoofGeo, mats.verdigrisCopper);
    boothRoof.position.set(0, 2.65, 0);
    const signMatToken = mats.createSubwaySignMaterial('TOKENS · 5¢');
    const tokenSignSouth = new THREE.Mesh(subBoothSignGeo, signMatToken);
    tokenSignSouth.position.set(0, 2.65, 1.17);
    const tokenSignNorth = new THREE.Mesh(subBoothSignGeo, signMatToken);
    tokenSignNorth.position.set(0, 2.65, -1.17);
    tokenSignNorth.rotation.y = Math.PI;

    const lampCanopy = new THREE.Mesh(subBoothLampCanopyGeo, mats.agedBrass);
    lampCanopy.position.set(0, 2.355, 0);
    const lampStem = new THREE.Mesh(subBoothLampStemGeo, mats.agedBrass);
    lampStem.position.set(0, 2.26, 0);
    const lampShade = new THREE.Mesh(subBoothLampShadeGeo, subTicketGreenMat);
    lampShade.position.set(0, 2.16, 0);
    const lampBulb = new THREE.Mesh(subBoothLampBulbGeo, mats.windowWarmLit);
    lampBulb.position.set(0, 2.11, 0);

    const deskTop = new THREE.Mesh(subBoothDeskTopGeo, mats.mahoganyWood);
    deskTop.position.set(0.72, 1.2, -0.45);
    const deskSideL = new THREE.Mesh(subBoothDeskSideGeo, mats.mahoganyWood);
    deskSideL.position.set(0.15, 0.595, -0.45);
    const deskSideR = new THREE.Mesh(subBoothDeskSideGeo, mats.mahoganyWood);
    deskSideR.position.set(1.29, 0.595, -0.45);
    const deskDrawer = new THREE.Mesh(subBoothDeskDrawerGeo, mats.mahoganyWood);
    deskDrawer.position.set(0.44, 1.07, -0.43);
    const deskKnob = new THREE.Mesh(subBoothDoorKnobGeo, mats.agedBrass);
    deskKnob.position.set(0.44, 1.07, -0.18);
    deskKnob.scale.setScalar(0.6);

    const coinTray = new THREE.Mesh(subBoothCoinTrayGeo, mats.agedBrass);
    coinTray.position.set(0.72, 1.251, -0.91);
    const tokenStackA = new THREE.Mesh(subBoothCoinStackGeo, mats.agedBrass);
    tokenStackA.position.set(0.67, 1.272, -0.91);
    const tokenStackB = new THREE.Mesh(subBoothCoinStackGeo, mats.chromeTrim);
    tokenStackB.position.set(0.75, 1.272, -0.9);
    const clerkLedger = new THREE.Mesh(ledgerBookGeo, mats.velvetCrimson);
    clerkLedger.position.set(0.32, 1.285, -0.42);
    clerkLedger.rotation.y = 0.22;
    const clerkPen = new THREE.Mesh(ledgerPenGeo, mats.agedBrass);
    clerkPen.position.set(0.35, 1.335, -0.34);
    clerkPen.rotation.z = Math.PI / 2;
    clerkPen.rotation.y = -0.35;

    const stoolGroup = new THREE.Group();
    stoolGroup.position.set(0.68, 0.03, 0.32);
    const stoolPed = new THREE.Mesh(subBoothStoolPedGeo, mats.rustedIron);
    stoolPed.position.set(0, 0.21, 0);
    const stoolRing = new THREE.Mesh(subBoothStoolRingGeo, mats.agedBrass);
    stoolRing.position.set(0, 0.26, 0);
    const stoolSpindle = new THREE.Mesh(subBoothStoolSpindleGeo, mats.agedBrass);
    stoolSpindle.position.set(0, 0.56, 0);
    const stoolBase = new THREE.Mesh(subBoothStoolBaseGeo, mats.mahoganyWood);
    stoolBase.position.set(0, 0.74, 0);
    const stoolCushion = new THREE.Mesh(subBoothStoolCushionGeo, mats.velvetCrimson);
    stoolCushion.position.set(0, 0.79, 0);
    stoolGroup.add(stoolPed, stoolRing, stoolSpindle, stoolBase, stoolCushion);

    const ticketMachineGroup = new THREE.Group();
    ticketMachineGroup.position.set(-0.74, 0.03, -0.1);
    ticketMachineGroup.rotation.y = Math.PI - 0.38;
    const tmPlinth = new THREE.Mesh(subTmPlinthGeo, mats.rustedIron);
    tmPlinth.position.set(0, 0.06, 0);
    const tmLowerCab = new THREE.Mesh(subTmLowerCabGeo, subTicketGreenMat);
    tmLowerCab.position.set(0, 0.6, 0);
    const tmVaultDoor = new THREE.Mesh(subTmVaultDoorGeo, mats.rustedIron);
    tmVaultDoor.position.set(0, 0.48, 0.235);
    const tmDoorHandle = new THREE.Mesh(subTmDoorHandleGeo, mats.agedBrass);
    tmDoorHandle.position.set(0.11, 0.52, 0.265);
    const tmWaistCollar = new THREE.Mesh(subTmWaistCollarGeo, mats.agedBrass);
    tmWaistCollar.position.set(0, 1.11, 0);
    const tmUpperCab = new THREE.Mesh(subTmUpperCabGeo, subTicketGreenMat);
    tmUpperCab.position.set(0, 1.35, -0.04);
    const tmControlDeck = new THREE.Mesh(subTmControlDeckGeo, mats.agedBrass);
    tmControlDeck.position.set(0, 1.17, 0.18);
    tmControlDeck.rotation.x = 0.42;
    const tmBtn1 = new THREE.Mesh(subTmButtonGeo, mats.silkIvory);
    tmBtn1.position.set(-0.13, 1.222, 0.2);
    tmBtn1.rotation.x = 0.42;
    const tmBtn2 = new THREE.Mesh(subTmButtonGeo, mats.silkIvory);
    tmBtn2.position.set(0, 1.222, 0.2);
    tmBtn2.rotation.x = 0.42;
    const tmBtn3 = new THREE.Mesh(subTmButtonGeo, mats.silkIvory);
    tmBtn3.position.set(0.13, 1.222, 0.2);
    tmBtn3.rotation.x = 0.42;
    const tmCoinSlot = new THREE.Mesh(subTmCoinSlotGeo, mats.chromeTrim);
    tmCoinSlot.position.set(0.19, 1.31, 0.155);
    const tmChute = new THREE.Mesh(subTmChuteGeo, mats.rustedIron);
    tmChute.position.set(0, 1.125, 0.255);
    const tmTicketStrip = new THREE.Mesh(subTmTicketStripGeo, mats.letterParchment);
    tmTicketStrip.position.set(0, 1.115, 0.295);
    const tmWinFrame = new THREE.Mesh(subTmWindowFrameGeo, mats.agedBrass);
    tmWinFrame.position.set(0, 1.38, 0.15);
    const tmRoll = new THREE.Mesh(subTmRollGeo, mats.letterParchment);
    tmRoll.position.set(0, 1.38, 0.14);
    const tmCrest = new THREE.Mesh(subTmCrestGeo, mats.agedBrass);
    tmCrest.position.set(0, 1.63, -0.04);
    const tmMarquee = new THREE.Mesh(subTmMarqueeGeo, subTicketFaceMat);
    tmMarquee.position.set(0, 1.63, 0.165);
    const tmTopGlobe = new THREE.Mesh(subTmTopGlobeGeo, mats.windowWarmLit);
    tmTopGlobe.position.set(0, 1.75, -0.04);
    const tmCrankArm = new THREE.Mesh(subTmCrankArmGeo, mats.chromeTrim);
    tmCrankArm.position.set(0.285, 1.32, 0.02);
    tmCrankArm.rotation.x = -0.38;
    const tmCrankGrip = new THREE.Mesh(subTmCrankGripGeo, mats.mahoganyWood);
    tmCrankGrip.position.set(0.335, 1.23, 0.055);
    ticketMachineGroup.add(
      tmPlinth,
      tmLowerCab,
      tmVaultDoor,
      tmDoorHandle,
      tmWaistCollar,
      tmUpperCab,
      tmControlDeck,
      tmBtn1,
      tmBtn2,
      tmBtn3,
      tmCoinSlot,
      tmChute,
      tmTicketStrip,
      tmWinFrame,
      tmRoll,
      tmCrest,
      tmMarquee,
      tmTopGlobe,
      tmCrankArm,
      tmCrankGrip
    );

    const cashRegisterGroup = new THREE.Group();
    cashRegisterGroup.position.set(0.84, 1.24, -0.44);
    cashRegisterGroup.rotation.y = 0.58;
    const cashBase = new THREE.Mesh(subCashBaseGeo, mats.mahoganyWood);
    cashBase.position.set(0, 0.07, 0);
    const cashDrawer = new THREE.Mesh(subCashDrawerGeo, mats.agedBrass);
    cashDrawer.position.set(0, 0.065, 0.19);
    const cashHandle = new THREE.Mesh(subCashHandleGeo, mats.chromeTrim);
    cashHandle.position.set(0, 0.065, 0.27);
    const cashCoinA = new THREE.Mesh(subBoothCoinStackGeo, mats.agedBrass);
    cashCoinA.position.set(-0.08, 0.105, 0.22);
    const cashCoinB = new THREE.Mesh(subBoothCoinStackGeo, mats.chromeTrim);
    cashCoinB.position.set(0.08, 0.105, 0.22);
    const cashBody = new THREE.Mesh(subCashBodyGeo, mats.agedBrass);
    cashBody.position.set(0, 0.27, -0.03);
    const cashTopCrest = new THREE.Mesh(subCashTopCrestGeo, mats.agedBrass);
    cashTopCrest.position.set(0, 0.43, -0.03);
    const cashKeyDeck = new THREE.Mesh(subCashKeyDeckGeo, mats.rustedIron);
    cashKeyDeck.position.set(0, 0.19, 0.1);
    cashKeyDeck.rotation.x = 0.52;
    const cashKeyRow1 = new THREE.Mesh(subCashKeyRowGeo, mats.silkIvory);
    cashKeyRow1.position.set(0, 0.235, 0.185);
    cashKeyRow1.rotation.x = 0.52;
    const cashKeyRow2 = new THREE.Mesh(subCashKeyRowGeo, mats.silkIvory);
    cashKeyRow2.position.set(0, 0.265, 0.145);
    cashKeyRow2.rotation.x = 0.52;
    const cashKeyRow3 = new THREE.Mesh(subCashKeyRowGeo, mats.silkIvory);
    cashKeyRow3.position.set(0, 0.295, 0.105);
    cashKeyRow3.rotation.x = 0.52;
    const cashFlagFrame = new THREE.Mesh(subCashFlagFrameGeo, mats.agedBrass);
    cashFlagFrame.position.set(0, 0.53, -0.02);
    const cashFlagFace = new THREE.Mesh(subCashFlagFaceGeo, subCashFlagMat);
    cashFlagFace.position.set(0, 0.53, -0.02);
    const cashReceiptDrum = new THREE.Mesh(subCashReceiptDrumGeo, mats.agedBrass);
    cashReceiptDrum.position.set(-0.22, 0.29, -0.02);
    const cashReceiptPaper = new THREE.Mesh(subCashReceiptPaperGeo, mats.letterParchment);
    cashReceiptPaper.position.set(-0.22, 0.35, 0.01);
    const cashCrankArm = new THREE.Mesh(subCashCrankArmGeo, mats.chromeTrim);
    cashCrankArm.position.set(0.225, 0.27, 0.02);
    cashCrankArm.rotation.x = 0.35;
    const cashCrankGrip = new THREE.Mesh(subCashCrankGripGeo, mats.mahoganyWood);
    cashCrankGrip.position.set(0.265, 0.33, 0.05);
    cashRegisterGroup.add(
      cashBase,
      cashDrawer,
      cashHandle,
      cashCoinA,
      cashCoinB,
      cashBody,
      cashTopCrest,
      cashKeyDeck,
      cashKeyRow1,
      cashKeyRow2,
      cashKeyRow3,
      cashFlagFrame,
      cashFlagFace,
      cashReceiptDrum,
      cashReceiptPaper,
      cashCrankArm,
      cashCrankGrip
    );

    boothGroup.add(
      boothMat,
      wallNorth,
      wallSouth,
      wallWest,
      wallEast,
      doorPanel,
      doorKnob,
      sillNorth,
      sillSouth,
      sillWest,
      sillEast,
      postInst,
      transomN,
      transomS,
      transomW,
      transomE,
      barL1,
      barL2,
      barR1,
      barR2,
      barR3,
      glassTransomN,
      glassBayL,
      glassS,
      glassW,
      glassE,
      boothRoof,
      tokenSignSouth,
      tokenSignNorth,
      lampCanopy,
      lampStem,
      lampShade,
      lampBulb,
      deskTop,
      deskSideL,
      deskSideR,
      deskDrawer,
      deskKnob,
      coinTray,
      tokenStackA,
      tokenStackB,
      clerkLedger,
      clerkPen,
      stoolGroup,
      ticketMachineGroup,
      cashRegisterGroup
    );
    protoGroup.add(boothGroup);

    // Turnstiles & Barrier Fences
    const pedInst = new THREE.InstancedMesh(subTurnstilePedGeo, mats.rustedIron, 4);
    const capInst = new THREE.InstancedMesh(subTurnstileCapGeo, mats.agedBrass, 4);
    const armInst = new THREE.InstancedMesh(subTurnstileArmGeo, mats.agedBrass, 4);
    for (let i = 0; i < SUB_TURNSTILE_XS.length; i++) {
      const tx = SUB_TURNSTILE_XS[i];
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.position.set(tx, -5.47, -5.4);
      _instDummy.updateMatrix();
      pedInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(tx, -4.92, -5.4);
      _instDummy.updateMatrix();
      capInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(tx + 0.28, -5.18, -5.4);
      _instDummy.rotation.set(0, 0, 0.7);
      _instDummy.updateMatrix();
      armInst.setMatrixAt(i, _instDummy.matrix);
    }
    _instDummy.rotation.set(0, 0, 0);
    protoGroup.add(pedInst, capInst, armInst);

    const fenceL = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.2, 1.15, 0.16)),
      mats.rustedIron
    );
    fenceL.position.set(-5.8, -5.42, -5.4);
    const fenceR = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(3.4, 1.15, 0.16)),
      mats.rustedIron
    );
    fenceR.position.set(7.6, -5.42, -5.4);
    protoGroup.add(fenceL, fenceR);

    // Cast-Iron Columns & Ceiling Girders (North & South platforms)
    const girderInst = new THREE.InstancedMesh(subGirderGeo, mats.rustedIron, 5);
    const colBaseInst = new THREE.InstancedMesh(subColBaseGeo, mats.rustedIron, 20);
    const colShaftInst = new THREE.InstancedMesh(subColShaftGeo, mats.verdigrisCopper, 20);
    let colIdx = 0;
    for (let gIdx = 0; gIdx < SUB_COL_XS.length; gIdx++) {
      const colX = SUB_COL_XS[gIdx];
      _instDummy.position.set(colX, -1.29, 7.5);
      _instDummy.updateMatrix();
      girderInst.setMatrixAt(gIdx, _instDummy.matrix);
      for (const colZ of [-0.8, 2.4, 16.4, 20.6]) {
        _instDummy.position.set(colX, -5.775, colZ);
        _instDummy.updateMatrix();
        colBaseInst.setMatrixAt(colIdx, _instDummy.matrix);
        _instDummy.position.set(colX, -3.515, colZ);
        _instDummy.updateMatrix();
        colShaftInst.setMatrixAt(colIdx, _instDummy.matrix);
        colIdx++;
      }
    }
    protoGroup.add(girderInst, colBaseInst, colShaftInst);

    // Mahogany Benches (North & South platforms)
    const benchSeatInst = new THREE.InstancedMesh(subBenchSeatGeo, mats.mahoganyWood, 6);
    const benchBackInst = new THREE.InstancedMesh(subBenchBackGeo, mats.mahoganyWood, 6);
    const benchLegInst = new THREE.InstancedMesh(subBenchLegGeo, mats.rustedIron, 12);
    for (let i = 0; i < SUB_BENCH_XS.length; i++) {
      const bxPos = SUB_BENCH_XS[i];
      for (let p = 0; p < 2; p++) {
        const bIdx = p * SUB_BENCH_XS.length + i;
        const bzPos = p === 0 ? 0.2 : 20.2;
        _instDummy.position.set(bxPos, -5.48, bzPos);
        _instDummy.updateMatrix();
        benchSeatInst.setMatrixAt(bIdx, _instDummy.matrix);
        _instDummy.position.set(bxPos, -5.18, bzPos);
        _instDummy.updateMatrix();
        benchBackInst.setMatrixAt(bIdx, _instDummy.matrix);
        _instDummy.position.set(bxPos - 1.35, -5.75, bzPos);
        _instDummy.updateMatrix();
        benchLegInst.setMatrixAt(bIdx * 2, _instDummy.matrix);
        _instDummy.position.set(bxPos + 1.35, -5.75, bzPos);
        _instDummy.updateMatrix();
        benchLegInst.setMatrixAt(bIdx * 2 + 1, _instDummy.matrix);
      }
    }
    protoGroup.add(benchSeatInst, benchBackInst, benchLegInst);

    // Overhead Platform Edison Lamps (North & South platforms)
    const cordInst = new THREE.InstancedMesh(
      subCordGeo,
      mats.rustedIron,
      SUB_PLAT_LIGHTS_X.length * 2
    );
    const bulbInst = new THREE.InstancedMesh(
      subBulbGeo,
      mats.windowWarmLit,
      SUB_PLAT_LIGHTS_X.length * 2
    );
    for (let i = 0; i < SUB_PLAT_LIGHTS_X.length; i++) {
      const lx = SUB_PLAT_LIGHTS_X[i];
      for (let p = 0; p < 2; p++) {
        const lIdx = p * SUB_PLAT_LIGHTS_X.length + i;
        const lz = p === 0 ? 0.9 : 18.2;
        _instDummy.position.set(lx, -1.35, lz);
        _instDummy.updateMatrix();
        cordInst.setMatrixAt(lIdx, _instDummy.matrix);
        _instDummy.position.set(lx, -1.68, lz);
        _instDummy.updateMatrix();
        bulbInst.setMatrixAt(lIdx, _instDummy.matrix);
      }
    }
    protoGroup.add(cordInst, bulbInst);

    // Track Pit, Ties, Rails, Center Columns & Station-Block E-W Tunnel Stubs (x = -35..+35)
    const ballast = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(70, 0.3, 10.65), 70, 0.3, 10.65, 48, 10.65)),
      mats.gravelBallast
    );
    ballast.position.set(0, -7.4, 9.4);
    protoGroup.add(ballast);

    const railZs = [6.0, 7.4, 11.4, 12.8];
    const railInst = new THREE.InstancedMesh(subRailGeo, mats.agedBrass, railZs.length);
    for (let i = 0; i < railZs.length; i++) {
      _instDummy.position.set(0, -7.12, railZs[i]);
      _instDummy.updateMatrix();
      railInst.setMatrixAt(i, _instDummy.matrix);
    }
    protoGroup.add(railInst);

    const tieCountPerTrack = 50;
    const tiesMesh = new THREE.InstancedMesh(subTieGeo, mats.mahoganyWood, tieCountPerTrack * 2);
    let tieIdx = 0;
    for (let i = 0; i < tieCountPerTrack; i++) {
      const tx = -34.3 + i * 1.4;
      _instDummy.position.set(tx, -7.2, 6.7);
      _instDummy.updateMatrix();
      tiesMesh.setMatrixAt(tieIdx++, _instDummy.matrix);
      _instDummy.position.set(tx, -7.2, 12.1);
      _instDummy.updateMatrix();
      tiesMesh.setMatrixAt(tieIdx++, _instDummy.matrix);
    }
    protoGroup.add(tiesMesh);

    const midColInst = new THREE.InstancedMesh(subMidColGeo, mats.rustedIron, SUB_MID_COL_COUNT);
    for (let i = 0; i < SUB_MID_COL_COUNT; i++) {
      _instDummy.position.set(-32.5 + i * 5.0, -4.175, 9.4);
      _instDummy.updateMatrix();
      midColInst.setMatrixAt(i, _instDummy.matrix);
    }
    protoGroup.add(midColInst);

    const tunnelRoofInst = new THREE.InstancedMesh(subTunnelRoofGeo, mats.sootConcrete, 2);
    const tunnelSideInst = new THREE.InstancedMesh(subTunnelSideGeo, mats.sootConcrete, 4);
    const sigRedInst = new THREE.InstancedMesh(subSigGeo, redSigMat, 1);
    const sigGreenInst = new THREE.InstancedMesh(subSigGeo, greenSigMat, 1);
    const tunnelShadeInst = new THREE.InstancedMesh(
      subWallLampShadeGeo,
      mats.agedBrass,
      SUB_TUNNEL_SCONCE_XS.length * 4
    );
    const tunnelBulbInst = new THREE.InstancedMesh(
      subWallLampBulbGeo,
      mats.windowWarmLit,
      SUB_TUNNEL_SCONCE_XS.length * 4
    );
    let sconceIdx = 0;
    const sides = [-1, 1];
    for (let sIdx = 0; sIdx < sides.length; sIdx++) {
      const side = sides[sIdx];
      const tx = side * 29.725;
      _instDummy.position.set(tx, -0.875, 9.4);
      _instDummy.updateMatrix();
      tunnelRoofInst.setMatrixAt(sIdx, _instDummy.matrix);
      _instDummy.position.set(tx, -4.225, 3.85);
      _instDummy.updateMatrix();
      tunnelSideInst.setMatrixAt(sIdx * 2, _instDummy.matrix);
      _instDummy.position.set(tx, -4.225, 14.95);
      _instDummy.updateMatrix();
      tunnelSideInst.setMatrixAt(sIdx * 2 + 1, _instDummy.matrix);
      _instDummy.position.set(side * 31.5, -3.4, 9.4);
      _instDummy.updateMatrix();
      if (side < 0) sigRedInst.setMatrixAt(0, _instDummy.matrix);
      else sigGreenInst.setMatrixAt(0, _instDummy.matrix);

      for (let tIdx = 0; tIdx < SUB_TUNNEL_SCONCE_XS.length; tIdx++) {
        const lx = side * SUB_TUNNEL_SCONCE_XS[tIdx];
        for (const wz of [4.16, 14.64]) {
          _instDummy.position.set(lx, -2.72, wz);
          _instDummy.updateMatrix();
          tunnelShadeInst.setMatrixAt(sconceIdx, _instDummy.matrix);
          _instDummy.position.set(lx, -2.86, wz);
          _instDummy.updateMatrix();
          tunnelBulbInst.setMatrixAt(sconceIdx++, _instDummy.matrix);
        }
      }
    }
    protoGroup.add(
      tunnelRoofInst,
      tunnelSideInst,
      sigRedInst,
      sigGreenInst,
      tunnelShadeInst,
      tunnelBulbInst
    );

    const baked = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    return baked;
  })();

  // Pre-bake 70m inter-station E-W subway tunnel segment (used on non-garden odd-bx, even-bz blocks)
  const EW_TUNNEL_SCONCE_XS = [-22, 0, 22];
  const bakedEastWestTunnelParts: BakedStaticPart[] = (() => {
    const protoGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const ballast = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(70, 0.3, 10.65), 70, 0.3, 10.65, 48, 10.65)),
      mats.gravelBallast
    );
    ballast.position.set(0, -7.4, 9.4);
    protoGroup.add(ballast);

    const railZs = [6.0, 7.4, 11.4, 12.8];
    const railInst = new THREE.InstancedMesh(subRailGeo, mats.agedBrass, railZs.length);
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < railZs.length; i++) {
      _instDummy.position.set(0, -7.12, railZs[i]);
      _instDummy.updateMatrix();
      railInst.setMatrixAt(i, _instDummy.matrix);
    }
    protoGroup.add(railInst);

    const tieCountPerTrack = 50;
    const tiesMesh = new THREE.InstancedMesh(subTieGeo, mats.mahoganyWood, tieCountPerTrack * 2);
    let tieIdx = 0;
    for (let i = 0; i < tieCountPerTrack; i++) {
      const tx = -34.3 + i * 1.4;
      _instDummy.position.set(tx, -7.2, 6.7);
      _instDummy.updateMatrix();
      tiesMesh.setMatrixAt(tieIdx++, _instDummy.matrix);
      _instDummy.position.set(tx, -7.2, 12.1);
      _instDummy.updateMatrix();
      tiesMesh.setMatrixAt(tieIdx++, _instDummy.matrix);
    }
    protoGroup.add(tiesMesh);

    const midColInst = new THREE.InstancedMesh(subMidColGeo, mats.rustedIron, SUB_MID_COL_COUNT);
    for (let i = 0; i < SUB_MID_COL_COUNT; i++) {
      _instDummy.position.set(-32.5 + i * 5.0, -4.175, 9.4);
      _instDummy.updateMatrix();
      midColInst.setMatrixAt(i, _instDummy.matrix);
    }
    protoGroup.add(midColInst);

    const roof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(70.0, 0.45, 12.8), 70.0, 0.45, 12.8, 12)),
      mats.sootConcrete
    );
    roof.position.set(0, -0.875, 9.4);
    const sideN = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(70.0, 6.25, 0.45), 70.0, 6.25, 0.45, 12)),
      mats.sootConcrete
    );
    sideN.position.set(0, -4.225, 3.85);
    const sideS = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(70.0, 6.25, 0.45), 70.0, 6.25, 0.45, 12)),
      mats.sootConcrete
    );
    sideS.position.set(0, -4.225, 14.95);
    protoGroup.add(roof, sideN, sideS);

    const sigR = new THREE.Mesh(subSigGeo, redSigMat);
    sigR.position.set(16, -3.4, 9.4);
    const sigG = new THREE.Mesh(subSigGeo, greenSigMat);
    sigG.position.set(-16, -3.4, 9.4);
    protoGroup.add(sigR, sigG);

    const shadeInst = new THREE.InstancedMesh(
      subWallLampShadeGeo,
      mats.agedBrass,
      EW_TUNNEL_SCONCE_XS.length * 2
    );
    const bulbInst = new THREE.InstancedMesh(
      subWallLampBulbGeo,
      mats.windowWarmLit,
      EW_TUNNEL_SCONCE_XS.length * 2
    );
    let idx = 0;
    for (let tIdx = 0; tIdx < EW_TUNNEL_SCONCE_XS.length; tIdx++) {
      const lx = EW_TUNNEL_SCONCE_XS[tIdx];
      for (const wz of [4.16, 14.64]) {
        _instDummy.position.set(lx, -2.72, wz);
        _instDummy.updateMatrix();
        shadeInst.setMatrixAt(idx, _instDummy.matrix);
        _instDummy.position.set(lx, -2.86, wz);
        _instDummy.updateMatrix();
        bulbInst.setMatrixAt(idx++, _instDummy.matrix);
      }
    }
    protoGroup.add(shadeInst, bulbInst);

    const baked = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    return baked;
  })();

  // 45° Diagonal Red Line Lower Level constants (station-local before DIAG_ROT_Y = -PI/4)
  const DIAG_ST_U_BACK = -20 * Math.SQRT1_2; // -14.142135624 (meets Flight 1 corner (-9.6, -10.4))
  const DIAG_ST_U_FRONT = -10.6;
  const DIAG_ST_U_CUT_MAX = -5.0; // Lower ceiling cutout end (3.20m headroom)
  const DIAG_ST_U_BOT = -2.6; // Flight 2 foot on lower island y = -16.0
  const DIAG_ST_V_HALF = 2.4 * Math.SQRT1_2; // 1.697056275 (meets Flight 1 corner (-9.6, -7.2))
  const DIAG_MEZZ_BACK_V_END = -0.8 * Math.SQRT1_2; // -0.565685425 (exact v of (-9.6, -10.4))
  const DIAG_MEZZ_SW_U_START = -16.8 * Math.SQRT1_2; // -11.879393924 (exact u of (-9.6, -7.2))
  const DIAG_SHAFT_CEIL_BOT = -6.44; // Underside of mezzanine/Flight 2 shaft ceiling cap (-6.44..-6.24)
  const DIAG_LOWER_CEIL_BOT = -11.15;
  const DIAG_LOWER_CEIL_TOP = -10.75;
  const DIAG_MEZZ_Y = -10.5;
  const DIAG_COL_US = [-21.5, -15.1, -11.4, -1.2, 4.1, 11.1, 15.1, 21.5];
  const DIAG_BENCH_US = [-18.5, 5.5, 14.5];
  const DIAG_PLAT_LIGHTS_U = [-19.5, -12.5, -1.8, 4.5, 13.5, 21.5];
  const DIAG_STATION_SCONCE_US = [32, 43];
  const DIAG_TUNNEL_SCONCE_US = [-36, -12, 12, 36];

  // Helper to populate standard diagonal twin-track tunnel geometry over [u0, u1]
  const populateDiagTunnelSegment = (
    diagProto: THREE.Group,
    regTmp: <T extends THREE.BufferGeometry>(g: T) => T,
    u0: number,
    u1: number,
    includeOuterWalls: boolean,
    sconceUs: number[],
    colStepStart: number,
    colStepEnd: number
  ) => {
    const len = u1 - u0;
    const midU = (u0 + u1) * 0.5;

    // Gravel ballast
    const ballast = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(len, 0.3, 17.6), len, 0.3, 17.6, 48, 17.6)),
      mats.gravelBallast
    );
    ballast.position.set(midU, -17.4, 0);
    diagProto.add(ballast);

    // Steel rails along v = -6.0 ± 0.72 and v = +6.0 ± 0.72
    const railGeo = regTmp(new THREE.BoxGeometry(len, 0.14, 0.12));
    const railVs = [-DIAG_TRACK_V - 0.72, -DIAG_TRACK_V + 0.72, DIAG_TRACK_V - 0.72, DIAG_TRACK_V + 0.72];
    for (let i = 0; i < railVs.length; i++) {
      const rMesh = new THREE.Mesh(railGeo, mats.agedBrass);
      rMesh.position.set(midU, -17.12, railVs[i]);
      diagProto.add(rMesh);
    }

    // Wooden sleepers
    const tieSpacing = 1.4;
    const tieCount = Math.max(2, Math.floor(len / tieSpacing));
    const tiesInst = new THREE.InstancedMesh(subTieGeo, mats.mahoganyWood, tieCount * 2);
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    let tieIdx = 0;
    for (let i = 0; i < tieCount; i++) {
      const tu = u0 + ((i + 0.5) / tieCount) * len;
      _instDummy.position.set(tu, -17.2, -DIAG_TRACK_V);
      _instDummy.updateMatrix();
      tiesInst.setMatrixAt(tieIdx++, _instDummy.matrix);
      _instDummy.position.set(tu, -17.2, DIAG_TRACK_V);
      _instDummy.updateMatrix();
      tiesInst.setMatrixAt(tieIdx++, _instDummy.matrix);
    }
    diagProto.add(tiesInst);

    if (includeOuterWalls) {
      const roof = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(len, 0.4, 18.36), len, 0.4, 18.36, 12)),
        mats.sootConcrete
      );
      roof.position.set(midU, (DIAG_LOWER_CEIL_BOT + DIAG_LOWER_CEIL_TOP) * 0.5, 0);
      const sideWallGeo = regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(len, 6.25, 0.45), len, 6.25, 0.45, 12)
      );
      const wallNE = new THREE.Mesh(sideWallGeo, mats.sootConcrete);
      wallNE.position.set(midU, -14.275, -8.95);
      const wallSW = new THREE.Mesh(sideWallGeo, mats.sootConcrete);
      wallSW.position.set(midU, -14.275, 8.95);
      diagProto.add(roof, wallNE, wallSW);

      // Center track-divider iron columns along v = 0
      const colSpan = colStepEnd - colStepStart;
      const colStep = 7.0;
      const cCount = Math.floor(colSpan / colStep) + 1;
      if (cCount > 0) {
        const colInst = new THREE.InstancedMesh(subMidColGeo, mats.rustedIron, cCount);
        for (let i = 0; i < cCount; i++) {
          _instDummy.position.set(colStepStart + i * colStep, -14.225, 0);
          _instDummy.updateMatrix();
          colInst.setMatrixAt(i, _instDummy.matrix);
        }
        diagProto.add(colInst);
      }

      // Tunnel sconces along outer walls
      if (sconceUs.length > 0) {
        const shadeInst = new THREE.InstancedMesh(
          subWallLampShadeGeo,
          mats.agedBrass,
          sconceUs.length * 2
        );
        const bulbInst = new THREE.InstancedMesh(
          subWallLampBulbGeo,
          mats.windowWarmLit,
          sconceUs.length * 2
        );
        let sIdx = 0;
        for (let i = 0; i < sconceUs.length; i++) {
          const su = sconceUs[i];
          for (const wv of [-8.62, 8.62]) {
            _instDummy.position.set(su, -12.72, wv);
            _instDummy.updateMatrix();
            shadeInst.setMatrixAt(sIdx, _instDummy.matrix);
            _instDummy.position.set(su, -12.86, wv);
            _instDummy.updateMatrix();
            bulbInst.setMatrixAt(sIdx++, _instDummy.matrix);
          }
        }
        diagProto.add(shadeInst, bulbInst);
      }
    }
  };

  // Pre-bake 45° Diagonal Red Line Lower Level Station + 2-Flight Transfer Staircase
  const bakedDiagLowerStationParts: BakedStaticPart[] = (() => {
    const protoGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    // 1. Upper North Platform Transfer Pit Guardrails (lx in [-16.6, -9.6], lz in [-10.4, -7.2])
    const railSideGeo = regTmp(new THREE.BoxGeometry(7.24, 1.06, 0.14));
    const railSideCapGeo = regTmp(new THREE.BoxGeometry(7.28, 0.08, 0.18));
    const railEastGeo = regTmp(new THREE.BoxGeometry(0.14, 1.06, 3.44));
    const railEastCapGeo = regTmp(new THREE.BoxGeometry(0.18, 0.08, 3.48));

    const rN = new THREE.Mesh(railSideGeo, mats.rustedIron);
    rN.position.set(-13.1, -5.47, -10.45);
    const rNCap = new THREE.Mesh(railSideCapGeo, mats.agedBrass);
    rNCap.position.set(-13.1, -4.9, -10.45);
    const rS = new THREE.Mesh(railSideGeo, mats.rustedIron);
    rS.position.set(-13.1, -5.47, -7.15);
    const rSCap = new THREE.Mesh(railSideCapGeo, mats.agedBrass);
    rSCap.position.set(-13.1, -4.9, -7.15);
    const rE = new THREE.Mesh(railEastGeo, mats.rustedIron);
    rE.position.set(-9.55, -5.47, -8.8);
    const rECap = new THREE.Mesh(railEastCapGeo, mats.agedBrass);
    rECap.position.set(-9.55, -4.9, -8.8);
    protoGroup.add(rN, rNCap, rS, rSCap, rE, rECap);

    // 2. Flight 1: Axis-aligned Eastward staircase (lx = -16.6..-9.6, lz = -10.4..-7.2, y = -6.00 -> -10.50)
    const f1Steps = 18;
    const f1Run = 7.0;
    const f1StepD = f1Run / f1Steps;
    const f1TreadGeo = regTmp(new THREE.BoxGeometry(0.08, 0.04, 3.12));
    const f1TreadsInst = new THREE.InstancedMesh(f1TreadGeo, mats.agedBrass, f1Steps);
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < f1Steps; i++) {
      const t = (i + 0.5) / f1Steps;
      const sx = THREE.MathUtils.lerp(-16.6, -9.6, t);
      const syTop = THREE.MathUtils.lerp(-6.0, DIAG_MEZZ_Y, t);
      const sh = syTop - DIAG_LOWER_CEIL_TOP;
      const sMesh = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(f1StepD + 0.004, sh, 3.19), f1StepD, sh, 3.19, 12)),
        mats.subwayFloor
      );
      sMesh.position.set(sx, DIAG_LOWER_CEIL_TOP + sh * 0.5, -8.8);
      sMesh.receiveShadow = true;
      protoGroup.add(sMesh);

      // Leading (+X) brass safety nosing on each descending step
      _instDummy.position.set(sx + f1StepD * 0.36, syTop + 0.012, -8.8);
      _instDummy.updateMatrix();
      f1TreadsInst.setMatrixAt(i, _instDummy.matrix);
    }
    protoGroup.add(f1TreadsInst);

    // Flight 1 Tiled Side Walls (sitting flush on DIAG_LOWER_CEIL_TOP up to upper slab -6.24)
    const f1WallH = -6.24 - DIAG_LOWER_CEIL_TOP; // 4.51m
    const f1WallY = (DIAG_LOWER_CEIL_TOP + -6.24) * 0.5;
    const f1WallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(7.0, f1WallH, 0.32), 7.0, f1WallH, 0.32, 16, 4.9)
    );
    const f1WallN = new THREE.Mesh(f1WallGeo, mats.subwayTileWall);
    f1WallN.position.set(-13.1, f1WallY, -10.56);
    const f1WallS = new THREE.Mesh(f1WallGeo, mats.subwayTileWall);
    f1WallS.position.set(-13.1, f1WallY, -7.04);
    protoGroup.add(f1WallN, f1WallS);

    // Flight 1 overhead pendant bulbs
    const f1UpperCord = new THREE.Mesh(subCordGeo, mats.rustedIron);
    f1UpperCord.position.set(-14.0, -1.35, -8.8);
    const f1UpperBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    f1UpperBulb.position.set(-14.0, -1.68, -8.8);
    const f1LowBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    f1LowBulb.position.set(-11.2, -6.5, -8.8);
    protoGroup.add(f1UpperCord, f1UpperBulb, f1LowBulb);

    // 3. Diagonal 45° Sub-Group (rotated by DIAG_ROT_Y = -PI/4)
    const diagProto = new THREE.Group();
    diagProto.rotation.y = DIAG_ROT_Y;
    protoGroup.add(diagProto);

    // Mezzanine floor slab (u in [uBack, uFront], y in [DIAG_LOWER_CEIL_TOP, DIAG_MEZZ_Y])
    const mezzU = DIAG_ST_U_FRONT - DIAG_ST_U_BACK;
    const mezzW = DIAG_ST_V_HALF * 2;
    const mezzH = DIAG_MEZZ_Y - DIAG_LOWER_CEIL_TOP; // 0.25m
    const mezzFloor = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(mezzU, mezzH, mezzW), mezzU, mezzH, mezzW, 48.4, 15.4)),
      mats.subwayFloor
    );
    mezzFloor.position.set((DIAG_ST_U_BACK + DIAG_ST_U_FRONT) * 0.5, DIAG_LOWER_CEIL_TOP + mezzH * 0.5, 0);
    mezzFloor.receiveShadow = true;
    diagProto.add(mezzFloor);

    // Mezzanine + Flight 2 Upper Shaft Ceiling Cap (-6.44..-6.24) clipped strictly to lx >= -9.6 (u - v >= -9.6*SQRT2)
    // so it seals flush beneath the Upper North Platform without protruding west into Flight 1's open stairwell
    const capUMin = DIAG_ST_U_BACK - 0.32;
    const capUMax = DIAG_ST_U_CUT_MAX + 0.32;
    const capVMax = DIAG_ST_V_HALF + 0.32;
    const capVMin = -capVMax;
    const clipLineC = -9.6 * Math.SQRT2;
    const capUClip = clipLineC + capVMax; // intersection on v = +capVMax
    const capVClip = capUMin - clipLineC; // intersection on u = capUMin
    const shaftCapShape = new THREE.Shape();
    shaftCapShape.moveTo(capUMin, capVMin);
    shaftCapShape.lineTo(capUMax, capVMin);
    shaftCapShape.lineTo(capUMax, capVMax);
    shaftCapShape.lineTo(capUClip, capVMax);
    shaftCapShape.lineTo(capUMin, capVClip);
    shaftCapShape.closePath();
    const shaftCapGeo = regTmp(
      new THREE.ExtrudeGeometry(shaftCapShape, { depth: 0.2, bevelEnabled: false })
    );
    // Rotate XY-plane polygon into XZ-plane: (x, y, z) -> (x, -z, y), spanning y in [-0.20, 0]
    shaftCapGeo.rotateX(Math.PI / 2);
    const capPosAttr = shaftCapGeo.attributes.position;
    const capUvAttr = shaftCapGeo.attributes.uv;
    if (capUvAttr) {
      for (let i = 0; i < capPosAttr.count; i++) {
        capUvAttr.setXY(i, capPosAttr.getX(i) / 12, capPosAttr.getZ(i) / 12);
      }
      capUvAttr.needsUpdate = true;
    }
    const shaftCap = new THREE.Mesh(shaftCapGeo, mats.sootConcrete);
    shaftCap.position.set(0, -6.24, 0);
    diagProto.add(shaftCap);

    // Mezzanine enclosing walls (y = DIAG_LOWER_CEIL_TOP .. DIAG_SHAFT_CEIL_BOT, stopping cleanly below shaftCap)
    const mezzWallH = DIAG_SHAFT_CEIL_BOT - DIAG_LOWER_CEIL_TOP; // 4.31m
    const mezzWallY = (DIAG_LOWER_CEIL_TOP + DIAG_SHAFT_CEIL_BOT) * 0.5;
    const mezzBackSpan = DIAG_MEZZ_BACK_V_END - -(DIAG_ST_V_HALF + 0.32);
    const mezzBackWall = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(0.32, mezzWallH, mezzBackSpan),
          0.32,
          mezzWallH,
          mezzBackSpan,
          16,
          4.9
        )
      ),
      mats.subwayTileWall
    );
    mezzBackWall.position.set(
      DIAG_ST_U_BACK - 0.16,
      mezzWallY,
      (-(DIAG_ST_V_HALF + 0.32) + DIAG_MEZZ_BACK_V_END) * 0.5
    );
    const mezzNEMid = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(mezzU, mezzWallH, 0.32), mezzU, mezzWallH, 0.32, 16, 4.9)),
      mats.subwayTileWall
    );
    mezzNEMid.position.set((DIAG_ST_U_BACK + DIAG_ST_U_FRONT) * 0.5, mezzWallY, -(DIAG_ST_V_HALF + 0.16));
    const mezzSWLen = DIAG_ST_U_FRONT - DIAG_MEZZ_SW_U_START;
    const mezzSWWall = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(mezzSWLen, mezzWallH, 0.32), mezzSWLen, mezzWallH, 0.32, 16, 4.9)),
      mats.subwayTileWall
    );
    mezzSWWall.position.set((DIAG_MEZZ_SW_U_START + DIAG_ST_U_FRONT) * 0.5, mezzWallY, DIAG_ST_V_HALF + 0.16);
    const mezzBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    mezzBulb.position.set(-12.2, DIAG_SHAFT_CEIL_BOT - 0.14, 0);
    const f2ShaftBulb = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    f2ShaftBulb.position.set(-7.8, DIAG_SHAFT_CEIL_BOT - 0.14, 0);
    diagProto.add(mezzBackWall, mezzNEMid, mezzSWWall, mezzBulb, f2ShaftBulb);

    // Flight 2: Diagonal SE Staircase (u = -10.6 .. -2.6, y = -10.50 -> -16.00)
    const f2Steps = 20;
    const f2Run = DIAG_ST_U_BOT - DIAG_ST_U_FRONT; // 8.0m
    const f2StepD = f2Run / f2Steps;
    const f2TreadGeo = regTmp(new THREE.BoxGeometry(0.08, 0.04, mezzW - 0.06));
    const f2TreadsInst = new THREE.InstancedMesh(f2TreadGeo, mats.agedBrass, f2Steps);
    for (let j = 0; j < f2Steps; j++) {
      const t = (j + 0.5) / f2Steps;
      const su = THREE.MathUtils.lerp(DIAG_ST_U_FRONT, DIAG_ST_U_BOT, t);
      const syTop = THREE.MathUtils.lerp(DIAG_MEZZ_Y, DIAG_FLOOR_Y, t);
      const sh = syTop - DIAG_FLOOR_Y;
      const sMesh = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(f2StepD + 0.004, sh, mezzW - 0.01), f2StepD, sh, mezzW, 12)),
        mats.subwayFloor
      );
      sMesh.position.set(su, DIAG_FLOOR_Y + sh * 0.5, 0);
      sMesh.receiveShadow = true;
      diagProto.add(sMesh);

      _instDummy.position.set(su + f2StepD * 0.36, syTop + 0.012, 0);
      _instDummy.updateMatrix();
      f2TreadsInst.setMatrixAt(j, _instDummy.matrix);
    }
    diagProto.add(f2TreadsInst);

    // Flight 2 Upper Shaft Walls (u in [-10.6, -5.0], full height from -16.00 up to shaftCap underside -6.44)
    const f2ShaftLen = DIAG_ST_U_CUT_MAX - DIAG_ST_U_FRONT; // 5.6m
    const f2ShaftH = DIAG_SHAFT_CEIL_BOT - DIAG_FLOOR_Y; // 9.56m
    const f2ShaftWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(f2ShaftLen, f2ShaftH, 0.32), f2ShaftLen, f2ShaftH, 0.32, 16, 4.9)
    );
    const f2ShaftNE = new THREE.Mesh(f2ShaftWallGeo, mats.subwayTileWall);
    f2ShaftNE.position.set((DIAG_ST_U_FRONT + DIAG_ST_U_CUT_MAX) * 0.5, DIAG_FLOOR_Y + f2ShaftH * 0.5, -(DIAG_ST_V_HALF + 0.16));
    const f2ShaftSW = new THREE.Mesh(f2ShaftWallGeo, mats.subwayTileWall);
    f2ShaftSW.position.set((DIAG_ST_U_FRONT + DIAG_ST_U_CUT_MAX) * 0.5, DIAG_FLOOR_Y + f2ShaftH * 0.5, DIAG_ST_V_HALF + 0.16);
    diagProto.add(f2ShaftNE, f2ShaftSW);

    // Flight 2 NW Stair-Core End Closure Veneer (u = -10.6, full outer width capping f2ShaftNE/SW cleanly)
    const f2BackH = DIAG_LOWER_CEIL_BOT - DIAG_FLOOR_Y; // 4.85m
    const f2BackVeneer = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.16, f2BackH, mezzW + 0.64), 0.16, f2BackH, mezzW + 0.64, 16, 4.9)),
      mats.subwayTileWall
    );
    f2BackVeneer.position.set(DIAG_ST_U_FRONT - 0.08, DIAG_FLOOR_Y + f2BackH * 0.5, 0);
    diagProto.add(f2BackVeneer);

    // Flight 2 Lower Stepped Art Deco Balustrade Side Walls & Brass Caps (u in [-5.0, -2.6], stepping down with stairs)
    const f2ParTiers: Array<[number, number, number]> = [
      [-5.0, -4.2, 2.75], // top -13.25 (~1.10..1.65m above steps)
      [-4.2, -3.4, 2.20], // top -13.80 (~1.10..1.65m above steps)
      [-3.4, -2.6, 1.65], // top -14.35 (~1.10..1.65m above steps/floor)
    ];
    for (let tIdx = 0; tIdx < f2ParTiers.length; tIdx++) {
      const [u0, u1, tierH] = f2ParTiers[tIdx];
      const segLen = u1 - u0;
      const segMidU = (u0 + u1) * 0.5;
      const tierGeo = regTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(segLen, tierH, 0.32), segLen, tierH, 0.32, 16, 4.9)
      );
      const capGeo = regTmp(new THREE.BoxGeometry(segLen + 0.06, 0.09, 0.36));
      for (const sign of [-1, 1]) {
        const pv = sign * (DIAG_ST_V_HALF + 0.16);
        const pw = new THREE.Mesh(tierGeo, mats.subwayTileWall);
        pw.position.set(segMidU, DIAG_FLOOR_Y + tierH * 0.5, pv);
        const pc = new THREE.Mesh(capGeo, mats.agedBrass);
        pc.position.set(segMidU, DIAG_FLOOR_Y + tierH + 0.045, pv);
        diagProto.add(pw, pc);
      }
    }

    // Shaft Vertical Lintel at u = -5.0 sealing vertical step cleanly between lower ceiling top (-10.75) and shaftCap (-6.44)
    const f2LintelH = DIAG_SHAFT_CEIL_BOT - DIAG_LOWER_CEIL_TOP; // 4.31m (zero overlap with -11.15..-10.75 slab)
    const f2Lintel = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.32, f2LintelH, mezzW + 0.64), 0.32, f2LintelH, mezzW + 0.64, 16, 4.9)),
      mats.subwayTileWall
    );
    f2Lintel.position.set(DIAG_ST_U_CUT_MAX + 0.16, DIAG_LOWER_CEIL_TOP + f2LintelH * 0.5, 0);
    // Crisp brass header trim framing the lower ceiling cutout lip at u = -5.0
    const f2CutTrim = new THREE.Mesh(
      regTmp(new THREE.BoxGeometry(0.18, 0.1, mezzW)),
      mats.agedBrass
    );
    f2CutTrim.position.set(DIAG_ST_U_CUT_MAX + 0.09, DIAG_LOWER_CEIL_BOT - 0.05, 0);
    diagProto.add(f2Lintel, f2CutTrim);

    // 4. Lower 45° Center Island Platform (u in [-24.5, +24.5], v in [-4.25, +4.25], y = -16.00)
    const platLen = DIAG_PLAT_HALF_U * 2; // 49.0
    const platW = DIAG_PLAT_HALF_V * 2; // 8.5
    const islandFloor = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(platLen, 0.24, platW), platLen, 0.24, platW, 48.4, 15.4)),
      mats.subwayFloor
    );
    islandFloor.position.set(0, DIAG_FLOOR_Y - 0.12, 0);
    islandFloor.receiveShadow = true;
    diagProto.add(islandFloor);

    const apronGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(platLen, 1.01, 0.35), platLen, 1.01, 0.35, 12));
    const apronNE = new THREE.Mesh(apronGeo, mats.sootConcrete);
    apronNE.position.set(0, -16.745, -DIAG_PLAT_HALF_V + 0.175);
    const apronSW = new THREE.Mesh(apronGeo, mats.sootConcrete);
    apronSW.position.set(0, -16.745, DIAG_PLAT_HALF_V - 0.175);
    const yellowGeo = regTmp(new THREE.BoxGeometry(platLen - 0.04, 0.05, 0.52));
    const yellowNE = new THREE.Mesh(yellowGeo, mats.subwaySafetyYellow);
    yellowNE.position.set(0, DIAG_FLOOR_Y + 0.015, -DIAG_PLAT_HALF_V + 0.29);
    const yellowSW = new THREE.Mesh(yellowGeo, mats.subwaySafetyYellow);
    yellowSW.position.set(0, DIAG_FLOOR_Y + 0.015, DIAG_PLAT_HALF_V - 0.29);
    diagProto.add(apronNE, apronSW, yellowNE, yellowSW);

    // Platform end safety balustrades at u = ±24.42
    const endRailBarGeo = regTmp(new THREE.BoxGeometry(0.16, 1.06, platW - 0.2));
    const endRailCapGeo = regTmp(new THREE.BoxGeometry(0.22, 0.09, platW - 0.12));
    for (const endSign of [-1, 1]) {
      const eu = endSign * (DIAG_PLAT_HALF_U - 0.08);
      const bar = new THREE.Mesh(endRailBarGeo, mats.rustedIron);
      bar.position.set(eu, DIAG_FLOOR_Y + 0.53, 0);
      const cap = new THREE.Mesh(endRailCapGeo, mats.agedBrass);
      cap.position.set(eu, DIAG_FLOOR_Y + 1.1, 0);
      diagProto.add(bar, cap);
    }

    // Platform Columns along v = ±2.35 (crimson/iron aesthetic matching Red Line)
    const dColH = DIAG_LOWER_CEIL_BOT - DIAG_FLOOR_Y; // 4.85m
    const dColShaftGeo = regTmp(new THREE.BoxGeometry(0.36, dColH - 0.7, 0.36));
    const dColCapGeo = regTmp(new THREE.BoxGeometry(0.56, 0.25, 0.56));
    const dColCount = DIAG_COL_US.length * 2;
    const dColBaseInst = new THREE.InstancedMesh(subColBaseGeo, mats.rustedIron, dColCount);
    const dColShaftInst = new THREE.InstancedMesh(dColShaftGeo, mats.velvetCrimson, dColCount);
    const dColCapInst = new THREE.InstancedMesh(dColCapGeo, mats.agedBrass, dColCount);
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    let dcIdx = 0;
    for (let i = 0; i < DIAG_COL_US.length; i++) {
      const cu = DIAG_COL_US[i];
      for (const cv of [-2.35, 2.35]) {
        _instDummy.position.set(cu, DIAG_FLOOR_Y + 0.225, cv);
        _instDummy.updateMatrix();
        dColBaseInst.setMatrixAt(dcIdx, _instDummy.matrix);
        _instDummy.position.set(cu, DIAG_FLOOR_Y + 0.45 + (dColH - 0.7) * 0.5, cv);
        _instDummy.updateMatrix();
        dColShaftInst.setMatrixAt(dcIdx, _instDummy.matrix);
        _instDummy.position.set(cu, DIAG_LOWER_CEIL_BOT - 0.125, cv);
        _instDummy.updateMatrix();
        dColCapInst.setMatrixAt(dcIdx++, _instDummy.matrix);
      }
    }
    diagProto.add(dColBaseInst, dColShaftInst, dColCapInst);

    // Centerline Mahogany Benches on Island Platform (v = 0)
    const dBenchSeatInst = new THREE.InstancedMesh(subBenchSeatGeo, mats.mahoganyWood, DIAG_BENCH_US.length);
    const dBenchBackInst = new THREE.InstancedMesh(subBenchBackGeo, mats.mahoganyWood, DIAG_BENCH_US.length);
    const dBenchLegInst = new THREE.InstancedMesh(subBenchLegGeo, mats.rustedIron, DIAG_BENCH_US.length * 2);
    for (let i = 0; i < DIAG_BENCH_US.length; i++) {
      const bu = DIAG_BENCH_US[i];
      _instDummy.position.set(bu, DIAG_FLOOR_Y + 0.52, 0);
      _instDummy.updateMatrix();
      dBenchSeatInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(bu, DIAG_FLOOR_Y + 0.82, 0);
      _instDummy.updateMatrix();
      dBenchBackInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(bu - 1.35, DIAG_FLOOR_Y + 0.25, 0);
      _instDummy.updateMatrix();
      dBenchLegInst.setMatrixAt(i * 2, _instDummy.matrix);
      _instDummy.position.set(bu + 1.35, DIAG_FLOOR_Y + 0.25, 0);
      _instDummy.updateMatrix();
      dBenchLegInst.setMatrixAt(i * 2 + 1, _instDummy.matrix);
    }
    diagProto.add(dBenchSeatInst, dBenchBackInst, dBenchLegInst);

    // Lower Station Ceiling (4 non-overlapping slabs around shaft cutout u in [-10.6, -5.0], v in [-(vHalf+0.32), +(vHalf+0.32)])
    const ceilCutV = DIAG_ST_V_HALF + 0.32;
    const addLowerCeilSlab = (u0: number, u1: number, v0: number, v1: number) => {
      const lu = u1 - u0;
      const lv = v1 - v0;
      const m = new THREE.Mesh(
        regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(lu, 0.4, lv), lu, 0.4, lv, 12)),
        mats.sootConcrete
      );
      m.position.set((u0 + u1) * 0.5, (DIAG_LOWER_CEIL_BOT + DIAG_LOWER_CEIL_TOP) * 0.5, (v0 + v1) * 0.5);
      diagProto.add(m);
    };
    addLowerCeilSlab(-DIAG_PLAT_HALF_U, DIAG_ST_U_FRONT, -9.18, 9.18);
    addLowerCeilSlab(DIAG_ST_U_CUT_MAX, DIAG_PLAT_HALF_U, -9.18, 9.18);
    addLowerCeilSlab(DIAG_ST_U_FRONT, DIAG_ST_U_CUT_MAX, -9.18, -ceilCutV);
    addLowerCeilSlab(DIAG_ST_U_FRONT, DIAG_ST_U_CUT_MAX, ceilCutV, 9.18);

    // Transverse Lower Ceiling Girders (skipping over Flight 2 cutout)
    const dGirderGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.42, 0.34, 17.9), 0.42, 0.34, 17.9, 12));
    const dGirderInst = new THREE.InstancedMesh(dGirderGeo, mats.rustedIron, DIAG_COL_US.length);
    for (let i = 0; i < DIAG_COL_US.length; i++) {
      _instDummy.position.set(DIAG_COL_US[i], DIAG_LOWER_CEIL_BOT - 0.17, 0);
      _instDummy.updateMatrix();
      dGirderInst.setMatrixAt(i, _instDummy.matrix);
    }
    diagProto.add(dGirderInst);

    // Overhead Lower Platform Edison Lamps
    const dCordInst = new THREE.InstancedMesh(subCordGeo, mats.rustedIron, DIAG_PLAT_LIGHTS_U.length * 2);
    const dBulbInst = new THREE.InstancedMesh(subBulbGeo, mats.windowWarmLit, DIAG_PLAT_LIGHTS_U.length * 2);
    let dlIdx = 0;
    for (let i = 0; i < DIAG_PLAT_LIGHTS_U.length; i++) {
      const lu = DIAG_PLAT_LIGHTS_U[i];
      for (const lv of [-1.8, 1.8]) {
        _instDummy.position.set(lu, DIAG_LOWER_CEIL_BOT - 0.25, lv);
        _instDummy.updateMatrix();
        dCordInst.setMatrixAt(dlIdx, _instDummy.matrix);
        _instDummy.position.set(lu, DIAG_LOWER_CEIL_BOT - 0.58, lv);
        _instDummy.updateMatrix();
        dBulbInst.setMatrixAt(dlIdx++, _instDummy.matrix);
      }
    }
    diagProto.add(dCordInst, dBulbInst);

    // Lower Station Outer Tiled Walls & Signature Crimson Red Line Stripe
    const outWallGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(platLen, 6.25, 0.45), platLen, 6.25, 0.45, 16, 4.9)
    );
    const stripeGeo = regTmp(new THREE.BoxGeometry(platLen, 0.28, 0.06));
    for (const sSign of [-1, 1]) {
      const wv = sSign * 8.95;
      const w = new THREE.Mesh(outWallGeo, mats.subwayTileWall);
      w.position.set(0, -14.275, wv);
      const stripe = new THREE.Mesh(stripeGeo, mats.velvetCrimson);
      stripe.position.set(0, -12.95, sSign * 8.71);
      diagProto.add(w, stripe);
    }

    // Continuous track ballast, sleepers, and rails across full diagonal station block [-DIAG_HALF_SPAN_U, +DIAG_HALF_SPAN_U]
    populateDiagTunnelSegment(diagProto, regTmp, -DIAG_HALF_SPAN_U, DIAG_HALF_SPAN_U, false, [], 0, -1);

    // Station-end diagonal approach tunnels ([-DIAG_HALF_SPAN_U..-24.5] & [+24.5..+DIAG_HALF_SPAN_U])
    const appLen = DIAG_HALF_SPAN_U - DIAG_PLAT_HALF_U;
    const appRoofGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(appLen, 0.4, 18.36), appLen, 0.4, 18.36, 12));
    const appWallGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(appLen, 6.25, 0.45), appLen, 6.25, 0.45, 12));
    const appCenterUs = [-47.5, -40.5, -33.5, -26.5, 26.5, 33.5, 40.5, 47.5];
    const appColInst = new THREE.InstancedMesh(subMidColGeo, mats.rustedIron, appCenterUs.length);
    for (let i = 0; i < appCenterUs.length; i++) {
      _instDummy.position.set(appCenterUs[i], -14.225, 0);
      _instDummy.updateMatrix();
      appColInst.setMatrixAt(i, _instDummy.matrix);
    }
    const appShadeInst = new THREE.InstancedMesh(
      subWallLampShadeGeo,
      mats.agedBrass,
      DIAG_STATION_SCONCE_US.length * 4
    );
    const appBulbInst = new THREE.InstancedMesh(
      subWallLampBulbGeo,
      mats.windowWarmLit,
      DIAG_STATION_SCONCE_US.length * 4
    );
    let asIdx = 0;
    for (const endSign of [-1, 1]) {
      const midU = endSign * (DIAG_PLAT_HALF_U + appLen * 0.5);
      const roof = new THREE.Mesh(appRoofGeo, mats.sootConcrete);
      roof.position.set(midU, (DIAG_LOWER_CEIL_BOT + DIAG_LOWER_CEIL_TOP) * 0.5, 0);
      const wNE = new THREE.Mesh(appWallGeo, mats.sootConcrete);
      wNE.position.set(midU, -14.275, -8.95);
      const wSW = new THREE.Mesh(appWallGeo, mats.sootConcrete);
      wSW.position.set(midU, -14.275, 8.95);
      diagProto.add(roof, wNE, wSW);

      const sig = new THREE.Mesh(subSigGeo, endSign < 0 ? greenSigMat : redSigMat);
      sig.position.set(endSign * 31.5, -13.4, 0);
      diagProto.add(sig);

      for (let i = 0; i < DIAG_STATION_SCONCE_US.length; i++) {
        const su = endSign * DIAG_STATION_SCONCE_US[i];
        for (const wv of [-8.62, 8.62]) {
          _instDummy.position.set(su, -12.72, wv);
          _instDummy.updateMatrix();
          appShadeInst.setMatrixAt(asIdx, _instDummy.matrix);
          _instDummy.position.set(su, -12.86, wv);
          _instDummy.updateMatrix();
          appBulbInst.setMatrixAt(asIdx++, _instDummy.matrix);
        }
      }
    }
    diagProto.add(appColInst, appShadeInst, appBulbInst);

    const baked = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    return baked;
  })();

  // Pre-bake full diagonal running tunnel segment for odd diagonal blocks (k, k)
  const bakedDiagTunnelParts: BakedStaticPart[] = (() => {
    const protoGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const diagProto = new THREE.Group();
    diagProto.rotation.y = DIAG_ROT_Y;
    protoGroup.add(diagProto);

    populateDiagTunnelSegment(
      diagProto,
      regTmp,
      -DIAG_HALF_SPAN_U,
      DIAG_HALF_SPAN_U,
      true,
      DIAG_TUNNEL_SCONCE_US,
      -49,
      49
    );
    const sigR = new THREE.Mesh(subSigGeo, redSigMat);
    sigR.position.set(16, -13.4, 0);
    const sigG = new THREE.Mesh(subSigGeo, greenSigMat);
    sigG.position.set(-16, -13.4, 0);
    diagProto.add(sigR, sigG);

    const baked = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    return baked;
  })();

  // Pre-bake sealed SE turnaround stub on waterfront block (1, 1)
  const DIAG_STUB_END_U = 26.0;
  const bakedDiagTerminusStubParts: BakedStaticPart[] = (() => {
    const protoGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const diagProto = new THREE.Group();
    diagProto.rotation.y = DIAG_ROT_Y;
    protoGroup.add(diagProto);

    populateDiagTunnelSegment(
      diagProto,
      regTmp,
      -DIAG_HALF_SPAN_U,
      DIAG_STUB_END_U,
      true,
      [-36, -12, 12],
      -49,
      21
    );

    const bulkhead = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.6, 6.65, 18.36), 0.6, 6.65, 18.36, 12)),
      mats.sootConcrete
    );
    bulkhead.position.set(DIAG_STUB_END_U + 0.3, -14.075, 0);
    diagProto.add(bulkhead);

    const bumperGeo = regTmp(new THREE.BoxGeometry(0.95, 0.9, 2.2));
    const bumperSignGeo = regTmp(new THREE.PlaneGeometry(3.8, 0.72));
    const endSignMat = mats.createRedLineSignMaterial('HARBOR TERMINUS · END OF LINE');
    for (const tv of [-DIAG_TRACK_V, DIAG_TRACK_V]) {
      const bumper = new THREE.Mesh(bumperGeo, mats.rustedIron);
      bumper.position.set(DIAG_STUB_END_U - 1.1, -16.85, tv);
      const lamp = new THREE.Mesh(subSigGeo, redSigMat);
      lamp.position.set(DIAG_STUB_END_U - 1.5, -16.1, tv);
      diagProto.add(bumper, lamp);
    }
    const bulkSign = new THREE.Mesh(bumperSignGeo, endSignMat);
    bulkSign.position.set(DIAG_STUB_END_U - 0.04, -13.2, 0);
    bulkSign.rotation.y = -Math.PI / 2;
    diagProto.add(bulkSign);

    const baked = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    return baked;
  })();

  // Pre-bake Across-the-Street South Subway Entrance Stairwell + L-Turn Under-Street Connector
  const bakedSouthSubwayEntryParts: BakedStaticPart[] = (() => {
    const protoGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    // 24 Stepped stairs descending Westward from x = 18.6 (y = 0.14) down to x = 7.6 (y = -6.0)
    const sStepGeo = regTmp(
      applyBoxWorldUVs(
        new THREE.BoxGeometry(subStepD + 0.004, 0.34, subStairW - 0.01),
        subStepD + 0.004,
        0.34,
        subStairW - 0.01,
        12
      )
    );
    const sTreadGeo = regTmp(new THREE.BoxGeometry(0.09, 0.04, subStairW - 0.06));
    const stepsInst = new THREE.InstancedMesh(sStepGeo, mats.sootConcrete, subStepCount);
    const treadsInst = new THREE.InstancedMesh(sTreadGeo, mats.agedBrass, subStepCount);
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < subStepCount; i++) {
      const t = (i + 0.5) / subStepCount;
      const sy = THREE.MathUtils.lerp(0.14, -6.0, t) - 0.17;
      const sx = THREE.MathUtils.lerp(18.6, 7.6, t);
      _instDummy.position.set(sx, sy, -22.4);
      _instDummy.updateMatrix();
      stepsInst.setMatrixAt(i, _instDummy.matrix);
      _instDummy.position.set(sx - subStepD * 0.36, sy + 0.18, -22.4);
      _instDummy.updateMatrix();
      treadsInst.setMatrixAt(i, _instDummy.matrix);
    }
    stepsInst.receiveShadow = true;
    protoGroup.add(stepsInst, treadsInst);

    const stairSideGeo = regTmp(
      applyBoxWorldUVs(new THREE.BoxGeometry(11.0, 6.0, 0.32), 11.0, 6.0, 0.32, 16, 6.0)
    );
    const wallN = new THREE.Mesh(stairSideGeo, mats.subwayTileWall);
    wallN.position.set(13.1, -3.0, -24.76);
    const wallS = new THREE.Mesh(stairSideGeo, mats.subwayTileWall);
    wallS.position.set(13.1, -3.0, -20.04);
    protoGroup.add(wallN, wallS);

    // Bottom L-turn landing (x: 3.2..7.6, z': -24.6..-20.2) + Under-street tunnel (z': -35.0..-24.6)
    const lowerFloor = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.24, 14.8), 4.4, 0.24, 14.8, 48.4, 15.4)),
      mats.subwayFloor
    );
    lowerFloor.position.set(5.4, -6.12, -27.6);
    lowerFloor.receiveShadow = true;
    const tunnelRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(5.1, 0.45, 10.08), 5.1, 0.45, 10.08, 12)),
      mats.sootConcrete
    );
    tunnelRoof.position.set(5.4, -1.775, -29.96);
    const cornerRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.75, 0.45, 0.32), 4.75, 0.45, 0.32, 12)),
      mats.sootConcrete
    );
    cornerRoof.position.set(5.225, -1.775, -24.76);
    const landingRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(4.4, 0.45, 4.75), 4.4, 0.45, 4.75, 12)),
      mats.sootConcrete
    );
    landingRoof.position.set(5.05, -1.775, -22.225);
    const landingCornerRoof = new THREE.Mesh(
      regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.35, 0.45, 0.35), 0.35, 0.45, 0.35, 12)),
      mats.sootConcrete
    );
    landingCornerRoof.position.set(7.425, -1.775, -20.025);
    const westWall = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(0.35, 4.0, 14.8),
          0.35,
          4.0,
          14.8,
          16,
          5.2,
          1 - 4.0 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    westWall.position.set(3.025, -4.0, -27.6);
    const eastConnWall = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(0.35, 4.0, 10.08),
          0.35,
          4.0,
          10.08,
          16,
          5.2,
          1 - 4.0 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    eastConnWall.position.set(7.775, -4.0, -29.96);
    const southLandWall = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(4.75, 4.0, 0.35),
          4.75,
          4.0,
          0.35,
          16,
          5.2,
          1 - 4.0 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    southLandWall.position.set(5.225, -4.0, -20.025);
    const stairTurnLintel = new THREE.Mesh(
      regTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(0.35, 2.9, 4.4),
          0.35,
          2.9,
          4.4,
          16,
          5.2,
          1 - 2.9 / 5.2
        )
      ),
      mats.subwayTileWall
    );
    stairTurnLintel.position.set(7.425, -1.45, -22.4);

    const bulbLand = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    bulbLand.position.set(5.4, -2.18, -22.4);
    const bulbTun = new THREE.Mesh(subBulbGeo, mats.windowWarmLit);
    bulbTun.position.set(5.4, -2.18, -29.8);
    const signToPlat = new THREE.Mesh(
      regTmp(new THREE.PlaneGeometry(3.4, 0.62)),
      mats.createSubwaySignMaterial('TO TRAINS · SOUTHBOUND')
    );
    signToPlat.position.set(5.4, -2.5, -24.4);
    protoGroup.add(
      lowerFloor,
      tunnelRoof,
      cornerRoof,
      landingRoof,
      landingCornerRoof,
      westWall,
      eastConnWall,
      southLandWall,
      stairTurnLintel,
      bulbLand,
      bulbTun,
      signToPlat
    );

    const baked = bakeGroupToParts(protoGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    return baked;
  })();

  function addGroundWithSubwayCutout(
    targetGroup: THREE.Group,
    hMinX: number,
    hMaxX: number,
    hMinZ: number,
    hMaxZ: number
  ): void {
    const addPlaneStrip = (
      x0: number,
      x1: number,
      z0: number,
      z1: number,
      y: number,
      totalSpan: number,
      mat: THREE.Material
    ) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (w / totalSpan), uv.getY(i) * (d / totalSpan));
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      mesh.receiveShadow = true;
      targetGroup.add(mesh);
    };

    const addSidewalkStrip = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      const geo = applyBoxWorldUVs(
        new THREE.BoxGeometry(w, 0.14, d),
        w,
        0.14,
        d,
        BLOCK_SIZE
      );
      const mesh = new THREE.Mesh(geo, mats.sidewalk);
      mesh.position.set((x0 + x1) / 2, 0.07, (z0 + z1) / 2);
      mesh.receiveShadow = true;
      targetGroup.add(mesh);
    };

    const sHalf = GRID_STEP / 2;
    addPlaneStrip(-sHalf, hMinX, -sHalf, sHalf, 0, GRID_STEP, mats.asphalt);
    addPlaneStrip(hMaxX, sHalf, -sHalf, sHalf, 0, GRID_STEP, mats.asphalt);
    addPlaneStrip(hMinX, hMaxX, -sHalf, hMinZ, 0, GRID_STEP, mats.asphalt);
    addPlaneStrip(hMinX, hMaxX, hMaxZ, sHalf, 0, GRID_STEP, mats.asphalt);

    const bHalf = BLOCK_SIZE / 2;
    addSidewalkStrip(-bHalf, hMinX, -bHalf, bHalf);
    addSidewalkStrip(hMaxX, bHalf, -bHalf, bHalf);
    addSidewalkStrip(hMinX, hMaxX, -bHalf, hMinZ);
    addSidewalkStrip(hMinX, hMaxX, hMaxZ, bHalf);
  }

  function buildSubwayStation(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rotSteps: number,
    surfaceRotGroup: THREE.Group,
    undergroundRotGroup: THREE.Group,
    rng: () => number,
    key: string,
    colliders: CollisionBox[],
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    undergroundOccluders: StaticOccluderRecord[],
    options?: { skipSurfaceKiosk?: boolean; hasLowerDiagLevel?: boolean }
  ): SubwayStationZone {
    const blueSpec = getBlueLineStationAtBlock(bx, bz);
    const stationName =
      bx === 0 && bz === 0
        ? 'Union Station'
        : bx === 2 && bz === -2
          ? 'Botanical Gardens'
          : blueSpec
            ? blueSpec.name
            : SUBWAY_STATIONS[hashCoords(seed, bx, bz, 303) % SUBWAY_STATIONS.length];
    const hasLowerDiagLevel = options?.hasLowerDiagLevel ?? isDiagonalRedLineStation(bx, bz);
    const hasBlueLowerLevel = isBlueLineStationBlock(bx, bz);
    const skipSurfaceKiosk = Boolean(options?.skipSurfaceKiosk);

    const stairMinX = MAIN_STAIR_MIN_X;
    const stairMaxX = MAIN_STAIR_MAX_X;
    const stairCenterX = MAIN_STAIR_CENTER_X; // 14.4
    const stairW = stairMaxX - stairMinX; // 4.4
    const stairTopZ = MAIN_STAIR_TOP_Z; // -22.425
    const stairBotZ = MAIN_STAIR_BOT_Z; // -11.425
    const stairRun = MAIN_STAIR_RUN; // 11.0
    const stairMidZ = MAIN_STAIR_MID_Z; // -16.925

    const signMat = mats.createSubwaySignMaterial(stationName);

    // 1. Surface Art Deco Wrought-Iron Kiosk & Railings (omitted inside Union Station's grand interior concourse)
    if (!skipSurfaceKiosk) {
      const railSideGeo = new THREE.BoxGeometry(0.18, 1.15, 10.72);
      const railBackGeo = new THREE.BoxGeometry(4.78, 1.15, 0.18);
      const railTopSideGeo = new THREE.BoxGeometry(0.24, 0.12, 10.7);
      const railTopBackGeo = new THREE.BoxGeometry(4.84, 0.12, 0.24);

      const railL = new THREE.Mesh(railSideGeo, mats.rustedIron);
      railL.position.set(stairMinX - 0.1, 0.715, stairMidZ + 0.17);
      const railR = new THREE.Mesh(railSideGeo, mats.rustedIron);
      railR.position.set(stairMaxX + 0.1, 0.715, stairMidZ + 0.17);
      const railBack = new THREE.Mesh(railBackGeo, mats.rustedIron);
      railBack.position.set(stairCenterX, 0.715, stairBotZ + 0.12);

      const topL = new THREE.Mesh(railTopSideGeo, mats.agedBrass);
      topL.position.set(stairMinX - 0.1, 1.35, stairMidZ + 0.16);
      const topR = new THREE.Mesh(railTopSideGeo, mats.agedBrass);
      topR.position.set(stairMaxX + 0.1, 1.35, stairMidZ + 0.16);
      const topBack = new THREE.Mesh(railTopBackGeo, mats.agedBrass);
      topBack.position.set(stairCenterX, 1.35, stairBotZ + 0.13);
      surfaceRotGroup.add(railL, railR, railBack, topL, topR, topBack);

      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, stairMinX - 0.16, stairMidZ, 0.16, 5.5, 2.0, -0.2),
        localBoxToWorldAABB(cx, cz, rotSteps, stairMaxX + 0.16, stairMidZ, 0.16, 5.5, 2.0, -0.2),
        localBoxToWorldAABB(cx, cz, rotSteps, stairCenterX, stairBotZ + 0.22, 2.4, 0.16, 2.0, -0.2)
      );

      const pillarGeo = new THREE.BoxGeometry(0.42, 3.65, 0.42);
      const pLeft = new THREE.Mesh(pillarGeo, mats.verdigrisCopper);
      pLeft.position.set(stairMinX - 0.15, 1.965, stairTopZ + 0.1);
      const pRight = new THREE.Mesh(pillarGeo, mats.verdigrisCopper);
      pRight.position.set(stairMaxX + 0.15, 1.965, stairTopZ + 0.1);

      const hood = new THREE.Mesh(
        new THREE.BoxGeometry(stairW + 1.1, 0.42, 3.0),
        mats.verdigrisCopper
      );
      hood.position.set(stairCenterX, 4.0, stairTopZ + 0.9);
      hood.castShadow = !isSoftwareGl;

      const signBoard = new THREE.Mesh(new THREE.BoxGeometry(stairW + 0.5, 1.0, 0.24), signMat);
      signBoard.position.set(stairCenterX, 3.29, stairTopZ - 0.48);

      const kioskGlobe = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
      kioskGlobe.position.set(stairCenterX, 3.54, stairTopZ + 0.9);
      surfaceRotGroup.add(pLeft, pRight, hood, signBoard, kioskGlobe);

      if (hasLowerDiagLevel) {
        const redSurfaceMat = mats.createRedLineSignMaterial('RED LINE EXPRESS');
        const redSign = new THREE.Mesh(
          new THREE.BoxGeometry(stairW + 0.3, 0.56, 0.22),
          redSurfaceMat
        );
        redSign.position.set(stairCenterX, 4.52, stairTopZ - 0.48);
        const redTrimGeo = new THREE.BoxGeometry(stairW + 0.42, 0.06, 0.26);
        const redTrimBot = new THREE.Mesh(redTrimGeo, mats.agedBrass);
        redTrimBot.position.set(stairCenterX, 4.24, stairTopZ - 0.48);
        const redTrimTop = new THREE.Mesh(redTrimGeo, mats.agedBrass);
        redTrimTop.position.set(stairCenterX, 4.82, stairTopZ - 0.48);
        const redStemGeo = new THREE.CylinderGeometry(0.05, 0.08, 0.22, 8);
        const redGlobeGeo = new THREE.SphereGeometry(0.19, 10, 8);
        for (const gx of [stairMinX - 0.15, stairMaxX + 0.15]) {
          const stem = new THREE.Mesh(redStemGeo, mats.agedBrass);
          stem.position.set(gx, 4.32, stairTopZ - 0.48);
          const globe = new THREE.Mesh(redGlobeGeo, redSigMat);
          globe.position.set(gx, 4.54, stairTopZ - 0.48);
          surfaceRotGroup.add(stem, globe);
        }
        surfaceRotGroup.add(redSign, redTrimBot, redTrimTop);
      }

      if (hasBlueLowerLevel) {
        const blueSurfaceMat = mats.createBlueLineSignMaterial('BLUE LINE EXPRESS');
        const blueSign = new THREE.Mesh(
          new THREE.BoxGeometry(stairW + 0.3, 0.56, 0.22),
          blueSurfaceMat
        );
        blueSign.position.set(stairCenterX, 4.52, stairTopZ - 0.48);
        const blueTrimGeo = new THREE.BoxGeometry(stairW + 0.42, 0.06, 0.26);
        const blueTrimBot = new THREE.Mesh(blueTrimGeo, mats.agedBrass);
        blueTrimBot.position.set(stairCenterX, 4.21, stairTopZ - 0.48);
        const blueTrimTop = new THREE.Mesh(blueTrimGeo, mats.agedBrass);
        blueTrimTop.position.set(stairCenterX, 4.83, stairTopZ - 0.48);
        const blueStemGeo = new THREE.CylinderGeometry(0.05, 0.08, 0.22, 8);
        const blueGlobeGeo = new THREE.SphereGeometry(0.19, 10, 8);
        for (const gx of [stairMinX - 0.15, stairMaxX + 0.15]) {
          const stem = new THREE.Mesh(blueStemGeo, mats.agedBrass);
          stem.position.set(gx, 4.32, stairTopZ - 0.48);
          const globe = new THREE.Mesh(blueGlobeGeo, blueSigMat);
          globe.position.set(gx, 4.54, stairTopZ - 0.48);
          surfaceRotGroup.add(stem, globe);
        }
        surfaceRotGroup.add(blueSign, blueTrimBot, blueTrimTop);
      }

      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        stairCenterX,
        3.3,
        stairTopZ + 0.9,
        0xffca7a,
        1.8,
        20,
        1.5,
        rng() * Math.PI * 2,
        false
      );
    }

    // 2. Shared pre-baked Underground Station & Token Booth meshes (merged by material)
    for (let i = 0; i < bakedSubwayStationParts.length; i++) {
      const part = bakedSubwayStationParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.renderOrder = part.renderOrder;
      m.receiveShadow = part.receiveShadow;
      undergroundRotGroup.add(m);
    }

    // Upper North Platform Back Floor Slab (solid on standard stations; cut around Flight 1 pit on diagonal/Blue stations)
    if (!hasLowerDiagLevel && !hasBlueLowerLevel) {
      const nBackMesh = new THREE.Mesh(subNorthPlatFullGeo, mats.subwayFloor);
      nBackMesh.position.set(0, -6.12, -7.0875);
      nBackMesh.receiveShadow = true;
      undergroundRotGroup.add(nBackMesh);
    } else {
      for (let i = 0; i < subNorthPlatCutDefs.length; i++) {
        const piece = subNorthPlatCutDefs[i];
        const m = new THREE.Mesh(piece.geo, mats.subwayFloor);
        m.position.set(piece.cx, -6.12, piece.cz);
        m.receiveShadow = true;
        undergroundRotGroup.add(m);
      }
    }

    // Coastal or river-adjacent boundary station: seal the south N-S transfer stub cleanly
    const southBlockedByRiver = isRiverBlock(bx, bz + 1) || isRiverBlock(bx, bz + 2);
    if (bz === 0 || southBlockedByRiver) {
      const sealWall = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(3.6, 3.1, 0.45), 3.6, 3.1, 0.45, 16, 4.9),
        mats.subwayTileWall
      );
      sealWall.position.set(-21.0, -4.45, 26.2);
      const sealSign = new THREE.Mesh(
        new THREE.PlaneGeometry(3.35, 0.68),
        mats.createSubwaySignMaterial(
          southBlockedByRiver ? 'RIVER BULKHEAD · CLOSED' : 'HARBOR LINE · TERMINUS'
        )
      );
      sealSign.position.set(-21.0, -2.5, 25.915);
      sealSign.rotation.y = Math.PI;
      const sealGate = new THREE.Mesh(new THREE.BoxGeometry(3.55, 2.9, 0.14), mats.rustedIron);
      sealGate.position.set(-21.0, -4.55, 25.92);
      undergroundRotGroup.add(sealWall, sealSign, sealGate);

      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, -21.0, 26.2, 2.0, 0.45, -0.8, -7.5)
      );
    }

    // Northern or river-adjacent boundary station: seal the north N-S pedestrian transfer stub
    const northBlockedByRiver = isRiverBlock(bx, bz - 1) || isRiverBlock(bx, bz - 2);
    if (!isGreenLineSubwayBlock(bx, bz - 2) || northBlockedByRiver) {
      const nSealWall = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(3.6, 4.0, 0.45), 3.6, 4.0, 0.45, 16, 5.2),
        mats.subwayTileWall
      );
      nSealWall.position.set(-21.0, -4.0, -11.2);
      const nSealGate = new THREE.Mesh(new THREE.BoxGeometry(3.55, 3.1, 0.14), mats.rustedIron);
      nSealGate.position.set(-21.0, -4.45, -10.92);
      const nSealSign = new THREE.Mesh(
        new THREE.PlaneGeometry(3.35, 0.68),
        mats.createSubwaySignMaterial(
          northBlockedByRiver ? 'RIVER BULKHEAD · CLOSED' : 'NORTHERN LINE · TERMINUS'
        )
      );
      nSealSign.position.set(-21.0, -2.5, -10.90);
      undergroundRotGroup.add(nSealWall, nSealGate, nSealSign);

      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, -21.0, -11.2, 2.0, 0.45, -0.8, -7.5)
      );
    }

    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, stairMinX - 0.20, stairMidZ, 0.20, 5.5, -0.2, -6.8),
      localBoxToWorldAABB(cx, cz, rotSteps, stairMaxX + 0.20, stairMidZ, 0.20, 5.5, -0.2, -6.8),
      localBoxToWorldAABB(cx, cz, rotSteps, -23.5, -11.2, 0.7, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -3.5, -11.2, 15.7, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 20.5, -11.2, 3.9, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -24.2, -3.2, 0.35, 8.2, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 24.2, -3.2, 0.35, 8.2, -0.8, -7.5),
      // South platform back walls, end walls, transfer stub & under-street entry corridor
      localBoxToWorldAABB(cx, cz, rotSteps, -23.5, 26.2, 0.7, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -8.0, 26.2, 11.2, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 15.9, 26.2, 8.3, 0.35, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -24.2, 20.1, 0.35, 6.2, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 24.2, 20.1, 0.35, 6.2, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -23.0, -23.1, 0.25, 11.9, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.0, -23.1, 0.25, 11.9, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -22.92, -0.175, 0.2, 3.05, -4.2, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.08, -0.175, 0.2, 3.05, -4.2, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -21.0, 2.84, 1.9, 0.2, -4.2, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, -23.0, 9.6, 0.25, 6.8, -6.4, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.0, 9.6, 0.25, 6.8, -6.4, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -22.92, 19.375, 0.2, 3.05, -4.2, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.08, 19.375, 0.2, 3.05, -4.2, -11.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -21.0, 16.36, 1.9, 0.2, -4.2, -6.2),
      localBoxToWorldAABB(cx, cz, rotSteps, -23.0, 30.6, 0.25, 4.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -19.0, 30.6, 0.25, 4.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 3.0, 30.6, 0.25, 4.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 7.8, 30.6, 0.25, 4.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 4.2, -5.4, 1.7, 1.15, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, -5.8, -5.4, 1.6, 0.25, -0.8, -7.5),
      localBoxToWorldAABB(cx, cz, rotSteps, 7.6, -5.4, 1.7, 0.25, -0.8, -7.5)
    );

    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      stairCenterX,
      -1.6,
      stairMidZ,
      0xffc978,
      1.2,
      14,
      1.6,
      rng() * Math.PI * 2,
      true
    );
    for (const tz of [-17.0, -29.0]) {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -21.0,
        -2.25,
        tz,
        0xffc978,
        14,
        16,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      -21.0,
      -5.6,
      0.0,
      0xffca7a,
      1.4,
      15,
      1.5,
      rng() * Math.PI * 2,
      true
    );
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      -21.0,
      -5.6,
      19.2,
      0xffca7a,
      1.4,
      15,
      1.5,
      rng() * Math.PI * 2,
      true
    );
    for (const uz of [5.8, 13.4]) {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -21.0,
        -8.05,
        uz,
        0xffc978,
        13,
        14,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }
    if (bz !== 0) {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -21.0,
        -2.25,
        30.6,
        0xffc978,
        14,
        16,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      5.4,
      -2.25,
      30.6,
      0xffc978,
      14,
      16,
      1.5,
      rng() * Math.PI * 2,
      true
    );
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      4.2,
      -3.9,
      -5.4,
      0xffcb78,
      12,
      14,
      1.6,
      rng() * Math.PI * 2,
      true
    );

    // Per-Station Instanced Mosaic Name Plaques (North & South back walls)
    const plaqueXs = [-15, -2, 6.5];
    const southPlaqueXs = [-15, -2, 13];
    const plaqueInst = new THREE.InstancedMesh(
      subPlaqueGeo,
      signMat,
      plaqueXs.length + southPlaqueXs.length
    );
    for (let i = 0; i < plaqueXs.length; i++) {
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.scale.set(1, 1, 1);
      _instDummy.position.set(plaqueXs[i], -2.75, -10.935);
      _instDummy.updateMatrix();
      plaqueInst.setMatrixAt(i, _instDummy.matrix);
    }
    for (let i = 0; i < southPlaqueXs.length; i++) {
      _instDummy.rotation.set(0, Math.PI, 0);
      _instDummy.scale.set(1, 1, 1);
      _instDummy.position.set(southPlaqueXs[i], -2.75, 25.935);
      _instDummy.updateMatrix();
      plaqueInst.setMatrixAt(plaqueXs.length + i, _instDummy.matrix);
    }
    _instDummy.rotation.set(0, 0, 0);
    plaqueInst.instanceMatrix.needsUpdate = true;
    plaqueInst.computeBoundingSphere();
    undergroundRotGroup.add(plaqueInst);

    // Directional track signs & Red/Yellow connection directory plaques hanging over North & South platform edges
    const connInfo = getGreenLineConnectionInfo(bx, bz);
    const nDirMat = mats.createSubwaySignMaterial(connInfo.northDirLabel);
    const sDirMat = mats.createSubwaySignMaterial(connInfo.southDirLabel);
    const dirSignGeo = new THREE.BoxGeometry(4.2, 0.64, 0.14);
    const dirRodGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.66, 6);
    const nDirSign = new THREE.Mesh(dirSignGeo, nDirMat);
    nDirSign.position.set(-4.0, -2.05, 3.85);
    const sDirSign = new THREE.Mesh(dirSignGeo, sDirMat);
    sDirSign.position.set(-4.0, -2.05, 14.95);
    undergroundRotGroup.add(nDirSign, sDirSign);
    for (const sz of [3.85, 14.95]) {
      for (const rx of [-5.7, -2.3]) {
        const rod = new THREE.Mesh(dirRodGeo, mats.agedBrass);
        rod.position.set(rx, -1.41, sz);
        undergroundRotGroup.add(rod);
      }
    }

    const connSignMat = mats.createGreenTransferSignMaterial(
      connInfo.redText,
      connInfo.yellowText
    );
    const connSignGeo = new THREE.BoxGeometry(4.6, 1.24, 0.16);
    const connRodGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.60, 6);
    for (const sz of [3.65, 15.15]) {
      for (const cxSign of [-13.5, 4.5]) {
        const signMesh = new THREE.Mesh(connSignGeo, connSignMat);
        signMesh.position.set(cxSign, -2.28, sz);
        undergroundRotGroup.add(signMesh);
        for (const rxOff of [-1.85, 1.85]) {
          const rod = new THREE.Mesh(connRodGeo, mats.agedBrass);
          rod.position.set(cxSign + rxOff, -1.37, sz);
          undergroundRotGroup.add(rod);
        }
      }
    }

    const turnstileXs = SUB_TURNSTILE_XS;
    const colXs = SUB_COL_XS;
    for (let gIdx = 0; gIdx < colXs.length; gIdx++) {
      const colX = colXs[gIdx];
      for (const colZ of [-0.8, 2.4, 16.4, 20.6]) {
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, colX, colZ, 0.34, 0.34, -0.8, -7.5)
        );
      }
    }

    const benchXs = SUB_BENCH_XS;
    const platLightsX = SUB_PLAT_LIGHTS_X;
    for (let i = 0; i < platLightsX.length; i++) {
      for (const lz of [0.9, 18.2]) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          rotSteps,
          platLightsX[i],
          -1.85,
          lz,
          0xffcb82,
          7.3,
          22,
          1.45,
          rng() * Math.PI * 2,
          true,
          undefined,
          true
        );
      }
    }

    // Underground Platform Archival Artifact
    const artIndex = hashCoords(seed, bx, bz, 404) % HISTORICAL_ARTIFACTS.length;
    const template = HISTORICAL_ARTIFACTS[artIndex];
    const [wax, waz] = localToWorldXZ(-6.8, -0.5, cx, cz, rotSteps);
    const worldArtPos = new THREE.Vector3(wax, -6.0, waz);
    const builtArt = buildArtifactProp(
      template,
      `${key}_sub_art`,
      key,
      stationName,
      worldArtPos,
      true,
      true,
      lightAnchors
    );
    builtArt.group.position.set(-6.8, -6.0, -0.5);
    undergroundRotGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);

    const midColCount = SUB_MID_COL_COUNT;
    const tunnelSconceXs = SUB_TUNNEL_SCONCE_XS;
    const sides = [-1, 1];
    for (let sIdx = 0; sIdx < sides.length; sIdx++) {
      const side = sides[sIdx];
      for (let tIdx = 0; tIdx < tunnelSconceXs.length; tIdx++) {
        const lx = side * tunnelSconceXs[tIdx];
        for (const wz of [4.24, 14.56]) {
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            rotSteps,
            lx,
            -2.86,
            wz,
            0xffb866,
            10,
            20,
            1.45,
            rng() * Math.PI * 2,
            true,
            undefined,
            true
          );
        }
      }
    }

    const [trackWorldX, trackWorldZ] = localToWorldXZ(0, 9.4, cx, cz, rotSteps);
    const [stairEntX, stairEntZ] = localToWorldXZ(stairCenterX, stairTopZ, cx, cz, rotSteps);
    const [sStairEntX, sStairEntZ] = localToWorldXZ(18.6, 70 - 22.4, cx, cz, rotSteps);

    // Record underground shadow occluders (columns, benches, booth, tunnel walls) for train headlights
    const ugCasters: StaticShadowCaster[] = [];
    // North platform back walls, doorway lintel, stair walls & end walls
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -23.5, -3.5, -11.2, 1.4, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -21.0, -1.9, -11.2, 3.8, 2.0, 0.5);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -3.5, -3.5, -11.2, 31.4, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 20.5, -3.5, -11.2, 7.8, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, stairCenterX, -0.74, -11.2, 4.6, 1.48, 0.5);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, stairMinX - 0.16, -2.9, (stairTopZ + stairBotZ) / 2, 0.32, 6.4, stairRun + 0.6);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, stairMaxX + 0.16, -2.9, (stairTopZ + stairBotZ) / 2, 0.32, 6.4, stairRun + 0.6);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -24.2, -3.5, -3.2, 0.45, 5.2, 16.4);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 24.2, -3.5, -3.2, 0.45, 5.2, 16.4);
    // South platform back walls, portal lintels, end walls & corners
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -23.5, -3.5, 26.2, 1.4, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -21.0, -1.9, 26.2, 3.8, 2.0, 0.5);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -8.0, -3.5, 26.2, 22.4, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 5.4, -1.9, 26.2, 4.6, 2.0, 0.5);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 15.9, -3.5, 26.2, 16.6, 5.2, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -24.2, -3.5, 20.55, 0.45, 5.2, 11.7);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 24.2, -3.5, 20.55, 0.45, 5.2, 11.7);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -24.2, -4.1, 14.35, 0.45, 6.4, 1.3);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 24.2, -4.1, 14.35, 0.45, 6.4, 1.3);
    // Hollow token booth walls, ticket machine, desk & cash register, roof, turnstile pedestals & barrier fences
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 4.2, -5.43, -6.33, 3.1, 1.14, 0.14);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 4.2, -5.43, -4.47, 3.1, 1.14, 0.14);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 2.72, -5.43, -5.4, 0.14, 1.14, 1.72);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 5.68, -5.43, -5.4, 0.14, 1.14, 1.72);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 3.46, -5.12, -5.5, 0.58, 1.66, 0.48);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 4.92, -5.36, -5.85, 1.22, 1.22, 0.56);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 5.04, -4.52, -5.84, 0.44, 0.48, 0.36);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 4.2, -3.35, -5.4, 3.4, 0.55, 2.3);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -5.8, -5.42, -5.4, 3.2, 1.15, 0.16);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 7.6, -5.42, -5.4, 3.4, 1.15, 0.16);
    for (let i = 0; i < turnstileXs.length; i++) {
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, turnstileXs[i], -5.42, -5.4, 0.36, 1.12, 0.66);
    }
    pushStaticPrismCaster(ugCasters, pedestalOccluder, cx, cz, rotSteps, -6.8, -6.0 + 0.43, -0.5);
    // Cast-iron platform columns (North & South platforms)
    for (let gIdx = 0; gIdx < colXs.length; gIdx++) {
      const colX = colXs[gIdx];
      for (const colZ of [-0.8, 2.4, 16.4, 20.6]) {
        pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, colX, -3.55, colZ, 0.42, 4.6, 0.42);
      }
    }
    // Mahogany benches (North & South platforms)
    for (let bIdx = 0; bIdx < benchXs.length; bIdx++) {
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, benchXs[bIdx], -5.45, 0.2, 3.4, 0.72, 1.0);
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, benchXs[bIdx], -5.45, 20.2, 3.4, 0.72, 1.0);
    }
    // Platform retaining aprons & center track-divider iron columns
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 0, -6.745, 4.725, 48.0, 1.01, 0.35);
    pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, 0, -6.745, 14.075, 48.0, 1.01, 0.35);
    for (let i = 0; i < midColCount; i++) {
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, -32.5 + i * 5.0, -4.175, 9.4, 0.34, 6.15, 0.34);
    }
    const sconceOccCount = ugCasters.length;
    for (const side of [-1, 1]) {
      const tx = side * 29.725;
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, tx, -4.1, 3.85, 10.6, 6.5, 0.45);
      pushStaticBoxCaster(ugCasters, cx, cz, rotSteps, tx, -4.1, 14.95, 10.6, 6.5, 0.45);
    }
    const stationOccs: StaticOccluderRecord[] = [];
    for (let i = 0; i < ugCasters.length; i++) {
      const occRec = buildStaticOccluderRecord(ugCasters[i]);
      stationOccs.push(occRec);
      undergroundOccluders.push(occRec);
    }
    const sconceOccs = stationOccs.slice(0, sconceOccCount);

    const undergroundLights: ConeLightData[] = [];
    const makeUgCone = (
      suffix: string,
      lx: number,
      ly: number,
      lz: number,
      dlx: number,
      dly: number,
      dlz: number,
      innerAng: number,
      outerAng: number,
      range: number,
      color: number,
      intensity: number
    ): ConeLightData => {
      const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
      const cone: ConeLightData = {
        id: `${key}_${suffix}`,
        origin: new THREE.Vector3(wx, ly, wz),
        direction: localDirToWorld(dlx, dly, dlz, rotSteps),
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color,
        intensity,
        isUnderground: true,
      };
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        sconceOccs,
        cone,
        range + 4,
        -1,
        -1,
        0.035
      );
      return cone;
    };

    for (let i = 0; i < platLightsX.length; i++) {
      const lx = platLightsX[i];
      undergroundLights.push(
        makeUgCone(
          `nplat_${i}`,
          lx,
          -1.78,
          0.9,
          0,
          -1,
          0,
          0.55,
          1.24,
          17.5,
          0xffcb82,
          0.19
        ),
        makeUgCone(
          `splat_${i}`,
          lx,
          -1.78,
          18.2,
          0,
          -1,
          0,
          0.55,
          1.24,
          17.5,
          0xffcb82,
          0.19
        )
      );
    }

    for (let sIdx = 0; sIdx < sides.length; sIdx++) {
      const side = sides[sIdx];
      for (let tIdx = 0; tIdx < tunnelSconceXs.length; tIdx++) {
        const lx = side * tunnelSconceXs[tIdx];
        undergroundLights.push(
          makeUgCone(
            `nsconce_${sIdx}_${tIdx}`,
            lx,
            -2.86,
            4.24,
            0,
            -0.46,
            0.888,
            0.45,
            1.22,
            19.5,
            0xffb866,
            0.46
          ),
          makeUgCone(
            `ssconce_${sIdx}_${tIdx}`,
            lx,
            -2.86,
            14.56,
            0,
            -0.46,
            -0.888,
            0.45,
            1.22,
            19.5,
            0xffb866,
            0.46
          )
        );
      }
    }

    if (hasLowerDiagLevel) {
      // Upper North Platform Red Line double-sided pit gantry & trackside hanging signs (avoid overlapping north wall mosaic plaques)
      const redPitSignMat = mats.createRedLineSignMaterial('RED LINE (45°) · LOWER LEVEL');
      const pitGantrySign = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.72, 3.2),
        redPitSignMat
      );
      pitGantrySign.position.set(-16.6, -2.4, -8.8);
      const pitTracksideSign = new THREE.Mesh(
        new THREE.BoxGeometry(3.8, 0.68, 0.16),
        mats.createRedLineSignMaterial('RED LINE (45°) · DOWN')
      );
      pitTracksideSign.position.set(-13.1, -2.25, -7.15);
      undergroundRotGroup.add(pitGantrySign, pitTracksideSign);

      // Flight 1 + Pit Guardrail colliders (keep Flight 1 walls above y = -11.0 clear of -16.0 lower walkways)
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, -13.1, -10.56, 3.6, 0.18, -4.2, -11.0),
        localBoxToWorldAABB(cx, cz, rotSteps, -13.1, -7.04, 3.6, 0.18, -4.2, -11.0),
        localBoxToWorldAABB(cx, cz, rotSteps, -9.55, -8.8, 0.2, 1.85, -4.2, -6.2)
      );

      // Baked Flight 1 + Mezzanine + Flight 2 + Lower 45° Island Station & Approach Tunnels
      for (let i = 0; i < bakedDiagLowerStationParts.length; i++) {
        const part = bakedDiagLowerStationParts[i];
        const m = new THREE.Mesh(part.geo, part.mat);
        m.renderOrder = part.renderOrder;
        m.receiveShadow = part.receiveShadow;
        undergroundRotGroup.add(m);
      }

      // Per-station crimson mosaic plaques & track direction signage inside 45° lower hall
      const diagSignGroup = new THREE.Group();
      diagSignGroup.rotation.y = DIAG_ROT_Y;
      undergroundRotGroup.add(diagSignGroup);

      const redStationPlaqueMat = mats.createRedLineSignMaterial(stationName);
      const redNwDirMat = mats.createRedLineSignMaterial('RED LINE · <- NW EXPRESS');
      const redSeDirMat = mats.createRedLineSignMaterial(
        bx === 0 && bz === 0
          ? 'UNION STA. TERMINUS · ARRIVALS'
          : 'RED LINE · SE TO UNION STA. ->'
      );
      const redUpExitMat = mats.createRedLineSignMaterial('UP TO GREEN E-W & STREET');

      const dPlaqueGeo = new THREE.PlaneGeometry(3.8, 0.95);
      const dDirGeo = new THREE.PlaneGeometry(3.8, 0.64);
      for (const pu of [-16.0, 0.0, 16.0]) {
        const pNE = new THREE.Mesh(dPlaqueGeo, redStationPlaqueMat);
        pNE.position.set(pu, -12.15, -8.7);
        const pSW = new THREE.Mesh(dPlaqueGeo, redStationPlaqueMat);
        pSW.position.set(pu, -12.15, 8.7);
        pSW.rotation.y = Math.PI;
        diagSignGroup.add(pNE, pSW);
      }
      const dDirNE = new THREE.Mesh(dDirGeo, redNwDirMat);
      dDirNE.position.set(4.5, -12.05, -3.15);
      const dDirSW = new THREE.Mesh(dDirGeo, redSeDirMat);
      dDirSW.position.set(4.5, -12.05, 3.15);
      dDirSW.rotation.y = Math.PI;
      const dCoreSign = new THREE.Mesh(dDirGeo, redUpExitMat);
      dCoreSign.position.set(DIAG_ST_U_FRONT - 0.175, -12.85, 0);
      dCoreSign.rotation.y = -Math.PI / 2;
      diagSignGroup.add(dDirNE, dDirSW, dCoreSign);

      // OBB Colliders in 45° station coordinates (stationYaw = rotSteps*PI/2 + DIAG_ROT_Y)
      const diagYaw = rotSteps * (Math.PI / 2) + DIAG_ROT_Y;
      const mezzU = DIAG_ST_U_FRONT - DIAG_ST_U_BACK;
      const mezzSWLen = DIAG_ST_U_FRONT - DIAG_MEZZ_SW_U_START;
      colliders.push(
        // Mezzanine enclosing walls (y = -10.8 .. -6.4)
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          DIAG_ST_U_BACK - 0.16,
          (-(DIAG_ST_V_HALF + 0.32) + DIAG_MEZZ_BACK_V_END) * 0.5,
          0.18,
          (DIAG_MEZZ_BACK_V_END - -(DIAG_ST_V_HALF + 0.32)) * 0.5,
          DIAG_SHAFT_CEIL_BOT,
          -10.8
        ),
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          (DIAG_ST_U_BACK + DIAG_ST_U_FRONT) * 0.5,
          -(DIAG_ST_V_HALF + 0.16),
          mezzU * 0.5 + 0.1,
          0.18,
          DIAG_SHAFT_CEIL_BOT,
          -10.8
        ),
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          (DIAG_MEZZ_SW_U_START + DIAG_ST_U_FRONT) * 0.5,
          DIAG_ST_V_HALF + 0.16,
          mezzSWLen * 0.5 + 0.05,
          0.18,
          DIAG_SHAFT_CEIL_BOT,
          -10.8
        ),
        // Flight 2 full-height shaft walls & lower parapet walls
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          (DIAG_ST_U_FRONT + DIAG_ST_U_CUT_MAX) * 0.5,
          -(DIAG_ST_V_HALF + 0.16),
          (DIAG_ST_U_CUT_MAX - DIAG_ST_U_FRONT) * 0.5,
          0.18,
          DIAG_SHAFT_CEIL_BOT,
          -17.0
        ),
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          (DIAG_ST_U_FRONT + DIAG_ST_U_CUT_MAX) * 0.5,
          DIAG_ST_V_HALF + 0.16,
          (DIAG_ST_U_CUT_MAX - DIAG_ST_U_FRONT) * 0.5,
          0.18,
          DIAG_SHAFT_CEIL_BOT,
          -17.0
        ),
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          (DIAG_ST_U_CUT_MAX + DIAG_ST_U_BOT) * 0.5,
          -(DIAG_ST_V_HALF + 0.16),
          (DIAG_ST_U_BOT - DIAG_ST_U_CUT_MAX) * 0.5 + 0.1,
          0.18,
          -12.5,
          -17.0
        ),
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          (DIAG_ST_U_CUT_MAX + DIAG_ST_U_BOT) * 0.5,
          DIAG_ST_V_HALF + 0.16,
          (DIAG_ST_U_BOT - DIAG_ST_U_CUT_MAX) * 0.5 + 0.1,
          0.18,
          -12.5,
          -17.0
        ),
        // Flight 2 NW stair-core end wall (maxY = -11.4 allows Mezzanine walkers at -10.50 to step onto Flight 2 while blocking -16.0 platform walkers)
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          DIAG_ST_U_FRONT - 0.18,
          0,
          0.22,
          DIAG_ST_V_HALF + 0.16,
          -11.4,
          -17.0
        ),
        // Platform end safety balustrades
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          -DIAG_PLAT_HALF_U + 0.08,
          0,
          0.2,
          DIAG_PLAT_HALF_V,
          -13.5,
          -17.0
        ),
        localRotatedBoxToWorldOBB(
          cx,
          cz,
          diagYaw,
          DIAG_PLAT_HALF_U - 0.08,
          0,
          0.2,
          DIAG_PLAT_HALF_V,
          -13.5,
          -17.0
        ),
        // Outer Red Line track walls
        localRotatedBoxToWorldOBB(cx, cz, diagYaw, 0, -8.95, DIAG_HALF_SPAN_U, 0.35, -11.0, -17.6),
        localRotatedBoxToWorldOBB(cx, cz, diagYaw, 0, 8.95, DIAG_HALF_SPAN_U, 0.35, -11.0, -17.6)
      );

      for (let i = 0; i < DIAG_COL_US.length; i++) {
        const cu = DIAG_COL_US[i];
        colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, diagYaw, cu, -2.35, 0.25, 0.25, -11.0, -17.0),
          localRotatedBoxToWorldOBB(cx, cz, diagYaw, cu, 2.35, 0.25, 0.25, -11.0, -17.0)
        );
      }
      for (let i = 0; i < DIAG_BENCH_US.length; i++) {
        colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, diagYaw, DIAG_BENCH_US[i], 0, 1.72, 0.52, -14.2, -17.0)
        );
      }
      for (const appU of [-47.5, -40.5, -33.5, -26.5, 26.5, 33.5, 40.5, 47.5]) {
        colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, diagYaw, appU, 0, 0.22, 0.22, -11.0, -17.6)
        );
      }

      // Light anchors for Flight 1, Mezzanine, Lower Platform, and Diagonal Approach Tunnels
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -14.0,
        -2.2,
        -8.8,
        0xffc978,
        1.4,
        16,
        1.5,
        rng() * Math.PI * 2,
        true
      );
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        -11.2,
        -6.8,
        -8.8,
        0xffc978,
        1.5,
        16,
        1.5,
        rng() * Math.PI * 2,
        true
      );
      const pushDiagLightAnchor = (
        lu: number,
        ly: number,
        lv: number,
        color: number,
        baseInt: number,
        dist: number,
        decay: number,
        hasConeShadow = false
      ) => {
        const [wx, wz] = localRotatedToWorldXZ(lu, lv, cx, cz, diagYaw);
        lightAnchors.push({
          worldPos: new THREE.Vector3(wx, ly, wz),
          color,
          baseIntensity: baseInt,
          distance: dist,
          decay,
          phase: rng() * Math.PI * 2,
          isUnderground: true,
          hasConeShadow,
        });
      };
      pushDiagLightAnchor(-12.2, -6.9, 0, 0xffc978, 1.6, 17, 1.45);
      pushDiagLightAnchor(-7.8, -6.9, 0, 0xffc978, 1.6, 17, 1.45);
      for (let i = 0; i < DIAG_PLAT_LIGHTS_U.length; i++) {
        for (const lv of [-1.8, 1.8]) {
          pushDiagLightAnchor(DIAG_PLAT_LIGHTS_U[i], -12.05, lv, 0xffca82, 7.7, 24, 1.4, true);
        }
      }
      for (const endSign of [-1, 1]) {
        for (let i = 0; i < DIAG_STATION_SCONCE_US.length; i++) {
          const su = endSign * DIAG_STATION_SCONCE_US[i];
          for (const wv of [-8.55, 8.55]) {
            pushDiagLightAnchor(su, -12.86, wv, 0xffb866, 11, 21, 1.45, true);
          }
        }
      }

      // Lower-level static shadow occluders (diagonal columns, benches, stair core & outer walls)
      const diagCasters: StaticShadowCaster[] = [];
      const pushDiagBoxCaster = (
        lu: number,
        ly: number,
        lv: number,
        w: number,
        h: number,
        d: number
      ) => {
        const [slx, slz] = localRotatedToWorldXZ(lu, lv, 0, 0, DIAG_ROT_Y);
        pushStaticBoxCaster(diagCasters, cx, cz, rotSteps, slx, ly, slz, w, h, d, 0, DIAG_ROT_Y, 0);
      };
      // Flight 2 stair core & shaft walls
      pushDiagBoxCaster(
        (DIAG_ST_U_FRONT + DIAG_ST_U_BOT) * 0.5,
        -14.3,
        0,
        DIAG_ST_U_BOT - DIAG_ST_U_FRONT,
        3.4,
        DIAG_ST_V_HALF * 2
      );
      pushDiagBoxCaster(
        (DIAG_ST_U_FRONT + DIAG_ST_U_CUT_MAX) * 0.5,
        -11.12,
        -(DIAG_ST_V_HALF + 0.16),
        DIAG_ST_U_CUT_MAX - DIAG_ST_U_FRONT,
        9.76,
        0.32
      );
      pushDiagBoxCaster(
        (DIAG_ST_U_FRONT + DIAG_ST_U_CUT_MAX) * 0.5,
        -11.12,
        DIAG_ST_V_HALF + 0.16,
        DIAG_ST_U_CUT_MAX - DIAG_ST_U_FRONT,
        9.76,
        0.32
      );
      // Lower platform columns, benches & retaining aprons
      for (let i = 0; i < DIAG_COL_US.length; i++) {
        for (const cv of [-2.35, 2.35]) {
          pushDiagBoxCaster(DIAG_COL_US[i], -13.6, cv, 0.42, 4.8, 0.42);
        }
      }
      for (let i = 0; i < DIAG_BENCH_US.length; i++) {
        pushDiagBoxCaster(DIAG_BENCH_US[i], -15.45, 0, 3.4, 0.72, 1.0);
      }
      pushDiagBoxCaster(0, -16.745, -DIAG_PLAT_HALF_V + 0.175, DIAG_PLAT_HALF_U * 2, 1.01, 0.35);
      pushDiagBoxCaster(0, -16.745, DIAG_PLAT_HALF_V - 0.175, DIAG_PLAT_HALF_U * 2, 1.01, 0.35);
      for (const appU of [-47.5, -40.5, -33.5, -26.5, 26.5, 33.5, 40.5, 47.5]) {
        pushDiagBoxCaster(appU, -14.225, 0, 0.34, 6.15, 0.34);
      }
      const diagConeOccCount = diagCasters.length;
      pushDiagBoxCaster(0, -14.275, -8.95, DIAG_HALF_SPAN_U * 2, 6.25, 0.45);
      pushDiagBoxCaster(0, -14.275, 8.95, DIAG_HALF_SPAN_U * 2, 6.25, 0.45);

      const diagOccs: StaticOccluderRecord[] = [];
      for (let i = 0; i < diagCasters.length; i++) {
        const occRec = buildStaticOccluderRecord(diagCasters[i]);
        diagOccs.push(occRec);
        undergroundOccluders.push(occRec);
      }
      const diagPlatConeOccs = diagOccs.slice(0, diagConeOccCount);

      const makeDiagCone = (
        suffix: string,
        lu: number,
        ly: number,
        lv: number,
        dlu: number,
        dly: number,
        dlv: number,
        innerAng: number,
        outerAng: number,
        range: number,
        color: number,
        intensity: number
      ): ConeLightData => {
        const [wx, wz] = localRotatedToWorldXZ(lu, lv, cx, cz, diagYaw);
        const cone: ConeLightData = {
          id: `${key}_diag_${suffix}`,
          origin: new THREE.Vector3(wx, ly, wz),
          direction: localRotatedDirToWorld(dlu, dly, dlv, diagYaw),
          cosInner: Math.cos(innerAng),
          cosOuter: Math.cos(outerAng),
          sinOuter: Math.sin(outerAng),
          range,
          color,
          intensity,
          isUnderground: true,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          diagPlatConeOccs,
          cone,
          range + 4,
          -1,
          -1,
          0.035
        );
        return cone;
      };

      for (const endSign of [-1, 1]) {
        for (let i = 0; i < DIAG_STATION_SCONCE_US.length; i++) {
          const su = endSign * DIAG_STATION_SCONCE_US[i];
          undergroundLights.push(
            makeDiagCone(`ne_sconce_${endSign}_${i}`, su, -12.86, -8.55, 0, -0.46, 0.888, 0.45, 1.22, 19.5, 0xffb866, 0.46),
            makeDiagCone(`sw_sconce_${endSign}_${i}`, su, -12.86, 8.55, 0, -0.46, -0.888, 0.45, 1.22, 19.5, 0xffb866, 0.46)
          );
        }
      }
      for (let i = 0; i < DIAG_PLAT_LIGHTS_U.length; i++) {
        const spotU = DIAG_PLAT_LIGHTS_U[i];
        undergroundLights.push(
          makeDiagCone(`spot_${i}`, spotU, -11.95, 0, 0, -1, 0, 0.52, 1.24, 16.5, 0xffca82, 0.17)
        );
      }
      undergroundLights.push(
        makeDiagCone('mezz_spot', -12.2, -6.58, 0, 0, -1, 0, 0.45, 1.18, 12.0, 0xffc978, 0.044)
      );
    }

    return {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      stationName,
      stairMinX,
      stairMaxX,
      stairTopZ,
      stairBotZ,
      platMinX: -24.0,
      platMaxX: 24.0,
      platMinZ: -11.0,
      platMaxZ: 4.95,
      southPlatMinZ: 13.85,
      southPlatMaxZ: 26.2,
      trackWorldCenter: new THREE.Vector3(trackWorldX, -7.0, trackWorldZ),
      stairWorldEntrance: new THREE.Vector3(stairEntX, 0.14, stairEntZ),
      southStairWorldEntrance: new THREE.Vector3(sStairEntX, 0.14, sStairEntZ),
      runsAlongX: rotSteps % 2 === 0,
      isUndergroundVisible: false,
      hasDiagonalLowerLevel: hasLowerDiagLevel,
      hasBlueLowerLevel,
      undergroundLights,
    };
  }

  function attachNorthSouthTransferCorridor(
    rec: CityBlockRecord,
    rng: () => number
  ): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const ug = new THREE.Group();
    rec.group.add(ug);
    rec.undergroundGroup = ug;

    const floor = new THREE.Mesh(subConnFloorGeo, mats.subwayFloor);
    floor.position.set(-21.0, -6.12, 0);
    floor.receiveShadow = true;

    const wallL = new THREE.Mesh(subConnWallGeo, mats.subwayTileWall);
    wallL.position.set(-22.975, -4.0, 0);
    const wallR = new THREE.Mesh(subConnWallGeo, mats.subwayTileWall);
    wallR.position.set(-19.025, -4.0, 0);

    const roof = new THREE.Mesh(subConnRoofGeo, mats.sootConcrete);
    roof.position.set(-21.0, -1.775, 0);
    ug.add(floor, wallL, wallR, roof);

    const lampZs = [-25, -8, 8, 25];
    const bulbInst = new THREE.InstancedMesh(subBulbGeo, mats.windowWarmLit, lampZs.length);
    for (let i = 0; i < lampZs.length; i++) {
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.scale.set(1, 1, 1);
      _instDummy.position.set(-21.0, -2.14, lampZs[i]);
      _instDummy.updateMatrix();
      bulbInst.setMatrixAt(i, _instDummy.matrix);
    }
    bulbInst.instanceMatrix.needsUpdate = true;
    bulbInst.computeBoundingSphere();
    ug.add(bulbInst);

    for (const az of [-18, 18]) {
      pushLightAnchor(
        rec.lightAnchors,
        cx,
        cz,
        0,
        -21.0,
        -2.25,
        az,
        0xffc978,
        15,
        18,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }

    rec.colliders.push(
      localBoxToWorldAABB(cx, cz, 0, -23.0, 0, 0.25, 35.0, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, 0, -19.0, 0, 0.25, 35.0, -1.5, -7.5)
    );
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -12);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 38);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 38);
  }

  function attachSouthSubwayEntrance(
    rec: CityBlockRecord,
    rng: () => number
  ): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const stationBz = rec.bz - 1;
    const blueSpecSouth = getBlueLineStationAtBlock(rec.bx, stationBz);
    const stationName =
      rec.bx === 0 && stationBz === 0
        ? 'Union Station'
        : blueSpecSouth
          ? blueSpecSouth.name
          : SUBWAY_STATIONS[hashCoords(seed, rec.bx, stationBz, 303) % SUBWAY_STATIONS.length];

    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }

    // 1. Pre-baked underground stairwell, L-turn landing & under-street tunnel
    for (let i = 0; i < bakedSouthSubwayEntryParts.length; i++) {
      const part = bakedSouthSubwayEntryParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.renderOrder = part.renderOrder;
      m.receiveShadow = part.receiveShadow;
      rec.undergroundGroup.add(m);
    }

    // 2. Surface wrought-iron railings & verdigris copper Art Deco entrance kiosk (unrotated)
    const railSideGeo = new THREE.BoxGeometry(10.72, 1.15, 0.18);
    const railBackGeo = new THREE.BoxGeometry(0.18, 1.15, 4.78);
    const railTopSideGeo = new THREE.BoxGeometry(10.69, 0.12, 0.24);
    const railTopBackGeo = new THREE.BoxGeometry(0.24, 0.12, 4.82);

    const railN = new THREE.Mesh(railSideGeo, mats.rustedIron);
    railN.position.set(12.93, 0.715, -24.7);
    const railS = new THREE.Mesh(railSideGeo, mats.rustedIron);
    railS.position.set(12.93, 0.715, -20.1);
    const railW = new THREE.Mesh(railBackGeo, mats.rustedIron);
    railW.position.set(7.48, 0.715, -22.4);

    const topN = new THREE.Mesh(railTopSideGeo, mats.agedBrass);
    topN.position.set(12.945, 1.32, -24.7);
    const topS = new THREE.Mesh(railTopSideGeo, mats.agedBrass);
    topS.position.set(12.945, 1.32, -20.1);
    const topW = new THREE.Mesh(railTopBackGeo, mats.agedBrass);
    topW.position.set(7.48, 1.32, -22.4);

    const pillarGeo = new THREE.BoxGeometry(0.42, 3.65, 0.42);
    const pNorth = new THREE.Mesh(pillarGeo, mats.verdigrisCopper);
    pNorth.position.set(18.5, 1.965, -24.75);
    const pSouth = new THREE.Mesh(pillarGeo, mats.verdigrisCopper);
    pSouth.position.set(18.5, 1.965, -20.05);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.42, 5.5), mats.verdigrisCopper);
    hood.position.set(17.7, 4.0, -22.4);
    hood.castShadow = !isSoftwareGl;

    const signMat = mats.createSubwaySignMaterial(stationName);
    const signEast = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.0, 4.9), signMat);
    signEast.position.set(19.05, 3.22, -22.4);
    const signStreet = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.9, 0.2), signMat);
    signStreet.position.set(17.6, 3.22, -25.12);

    const kioskGlobe = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
    kioskGlobe.position.set(18.15, 3.54, -22.4);
    rec.surfaceGroup.add(
      railN,
      railS,
      railW,
      topN,
      topS,
      topW,
      pNorth,
      pSouth,
      hood,
      signEast,
      signStreet,
      kioskGlobe
    );

    const hasRedSouth = isDiagonalRedLineStation(rec.bx, stationBz);
    if (hasRedSouth) {
      const redSurfaceMat = mats.createRedLineSignMaterial('RED LINE EXPRESS');
      const redSignEast = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, 4.6), redSurfaceMat);
      redSignEast.position.set(19.05, 4.52, -22.4);
      const redEastTrimGeo = new THREE.BoxGeometry(0.26, 0.06, 4.72);
      const redEastBot = new THREE.Mesh(redEastTrimGeo, mats.agedBrass);
      redEastBot.position.set(19.05, 4.24, -22.4);
      const redEastTop = new THREE.Mesh(redEastTrimGeo, mats.agedBrass);
      redEastTop.position.set(19.05, 4.82, -22.4);

      const redSignStreet = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.52, 0.2), redSurfaceMat);
      redSignStreet.position.set(17.6, 4.5, -25.12);
      const redStreetTrimGeo = new THREE.BoxGeometry(2.72, 0.06, 0.24);
      const redStreetBot = new THREE.Mesh(redStreetTrimGeo, mats.agedBrass);
      redStreetBot.position.set(17.6, 4.24, -25.12);
      const redStreetTop = new THREE.Mesh(redStreetTrimGeo, mats.agedBrass);
      redStreetTop.position.set(17.6, 4.78, -25.12);

      const redStemGeo = new THREE.CylinderGeometry(0.05, 0.08, 0.22, 8);
      const redGlobeGeo = new THREE.SphereGeometry(0.19, 10, 8);
      for (const gz of [-24.85, -19.95]) {
        const stem = new THREE.Mesh(redStemGeo, mats.agedBrass);
        stem.position.set(19.05, 4.32, gz);
        const globe = new THREE.Mesh(redGlobeGeo, redSigMat);
        globe.position.set(19.05, 4.54, gz);
        rec.surfaceGroup.add(stem, globe);
      }
      rec.surfaceGroup.add(
        redSignEast,
        redEastBot,
        redEastTop,
        redSignStreet,
        redStreetBot,
        redStreetTop
      );
    }

    if (blueSpecSouth) {
      const yOff = hasRedSouth ? 0.62 : 0.0;
      const blueSurfaceMat = mats.createBlueLineSignMaterial('BLUE LINE EXPRESS');
      const blueSignEast = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, 4.6), blueSurfaceMat);
      blueSignEast.position.set(19.05, 4.52 + yOff, -22.4);
      const blueEastTrimGeo = new THREE.BoxGeometry(0.26, 0.06, 4.72);
      const blueEastBot = new THREE.Mesh(blueEastTrimGeo, mats.agedBrass);
      blueEastBot.position.set(19.05, 4.24 + yOff, -22.4);
      const blueEastTop = new THREE.Mesh(blueEastTrimGeo, mats.agedBrass);
      blueEastTop.position.set(19.05, 4.82 + yOff, -22.4);

      const blueSignStreet = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.52, 0.2), blueSurfaceMat);
      blueSignStreet.position.set(17.6, 4.5 + yOff, -25.12);
      const blueStreetTrimGeo = new THREE.BoxGeometry(2.72, 0.06, 0.24);
      const blueStreetBot = new THREE.Mesh(blueStreetTrimGeo, mats.agedBrass);
      blueStreetBot.position.set(17.6, 4.24 + yOff, -25.12);
      const blueStreetTop = new THREE.Mesh(blueStreetTrimGeo, mats.agedBrass);
      blueStreetTop.position.set(17.6, 4.78 + yOff, -25.12);

      const blueStemGeo = new THREE.CylinderGeometry(0.05, 0.08, 0.22, 8);
      const blueGlobeGeo = new THREE.SphereGeometry(0.19, 10, 8);
      for (const gz of [-24.85, -19.95]) {
        const stem = new THREE.Mesh(blueStemGeo, mats.agedBrass);
        stem.position.set(19.05, 4.32 + yOff, gz);
        const globe = new THREE.Mesh(blueGlobeGeo, blueSigMat);
        globe.position.set(19.05, 4.54 + yOff, gz);
        rec.surfaceGroup.add(stem, globe);
      }
      rec.surfaceGroup.add(
        blueSignEast,
        blueEastBot,
        blueEastTop,
        blueSignStreet,
        blueStreetBot,
        blueStreetTop
      );
    }

    pushLightAnchor(
      rec.lightAnchors,
      cx,
      cz,
      0,
      18.15,
      3.3,
      -22.4,
      0xffca7a,
      1.8,
      20,
      1.5,
      rng() * Math.PI * 2,
      false
    );
    for (const lz of [-22.4, -29.8]) {
      pushLightAnchor(
        rec.lightAnchors,
        cx,
        cz,
        0,
        5.4,
        -2.35,
        lz,
        0xffc978,
        lz === -22.4 ? 1.4 : 14,
        16,
        1.5,
        rng() * Math.PI * 2,
        true
      );
    }

    rec.colliders.push(
      // Surface stair railings (inner faces flush with underground stairwell walls at z = -24.6 / -20.2)
      localBoxToWorldAABB(cx, cz, 0, 13.1, -24.76, 5.5, 0.16, 2.0, -0.2),
      localBoxToWorldAABB(cx, cz, 0, 13.1, -20.04, 5.5, 0.16, 2.0, -0.2),
      localBoxToWorldAABB(cx, cz, 0, 7.38, -22.4, 0.16, 2.4, 2.0, -0.2),
      // Underground stairwell & under-street entry walls
      localBoxToWorldAABB(cx, cz, 0, 13.1, -24.80, 5.5, 0.20, -0.2, -6.8),
      localBoxToWorldAABB(cx, cz, 0, 13.1, -20.00, 5.5, 0.20, -0.2, -6.8),
      localBoxToWorldAABB(cx, cz, 0, 3.0, -27.6, 0.25, 7.4, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, 0, 7.8, -29.8, 0.25, 5.2, -1.5, -7.5),
      localBoxToWorldAABB(cx, cz, 0, 5.4, -20.0, 2.5, 0.25, -1.5, -7.5)
    );
    rec.southSubwayEntrance = new THREE.Vector3(cx + 18.6, 0.14, cz - 22.4);
  }

  function attachEastWestSubwayTunnel(
    rec: CityBlockRecord,
    rng: () => number
  ): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }
    for (let i = 0; i < bakedEastWestTunnelParts.length; i++) {
      const p = bakedEastWestTunnelParts[i];
      const mesh = new THREE.Mesh(p.geo, p.mat);
      mesh.receiveShadow = p.receiveShadow;
      rec.undergroundGroup.add(mesh);
    }
    const ugCasters: StaticShadowCaster[] = [];
    for (let i = 0; i < SUB_MID_COL_COUNT; i++) {
      pushStaticBoxCaster(ugCasters, cx, cz, 0, -32.5 + i * 5.0, -4.175, 9.4, 0.34, 6.15, 0.34);
    }
    pushStaticBoxCaster(ugCasters, cx, cz, 0, 0, -4.1, 3.85, 70.0, 6.5, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, 0, 0, -4.1, 14.95, 70.0, 6.5, 0.45);
    if (!rec.undergroundOccluders) {
      rec.undergroundOccluders = [];
    }
    const ewOccs: StaticOccluderRecord[] = [];
    for (let i = 0; i < ugCasters.length; i++) {
      const occ = buildStaticOccluderRecord(ugCasters[i]);
      ewOccs.push(occ);
      rec.undergroundOccluders.push(occ);
    }
    if (!rec.tunnelLights) {
      rec.tunnelLights = [];
    }
    const cosInnerEw = Math.cos(0.45);
    const cosOuterEw = Math.cos(1.22);
    const sinOuterEw = Math.sin(1.22);
    for (let tIdx = 0; tIdx < EW_TUNNEL_SCONCE_XS.length; tIdx++) {
      const lx = EW_TUNNEL_SCONCE_XS[tIdx];
      for (const wz of [4.24, 14.56]) {
        pushLightAnchor(
          rec.lightAnchors,
          cx,
          cz,
          0,
          lx,
          -2.86,
          wz,
          0xffb866,
          9.5,
          22,
          1.45,
          rng() * Math.PI * 2,
          true,
          undefined,
          true
        );
        const isNorth = wz < 9.4;
        const cone: ConeLightData = {
          id: `${rec.key}_ew_sconce_${isNorth ? 'n' : 's'}_${tIdx}`,
          origin: new THREE.Vector3(cx + lx, -2.86, cz + wz),
          direction: new THREE.Vector3(0, -0.46, isNorth ? 0.888 : -0.888).normalize(),
          cosInner: cosInnerEw,
          cosOuter: cosOuterEw,
          sinOuter: sinOuterEw,
          range: 19.5,
          color: 0xffb866,
          intensity: 0.48,
          isUnderground: true,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          ewOccs,
          cone,
          23.5,
          -1,
          -1,
          0.035
        );
        rec.tunnelLights.push(cone);
      }
    }
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -12);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 38);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 38);
  }

  function attachDiagonalRedLineTunnel(
    rec: CityBlockRecord,
    rng: () => number,
    isTerminusStub = false
  ): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }

    const parts = isTerminusStub ? bakedDiagTerminusStubParts : bakedDiagTunnelParts;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const mesh = new THREE.Mesh(p.geo, p.mat);
      mesh.receiveShadow = p.receiveShadow;
      rec.undergroundGroup.add(mesh);
    }

    const ugCasters: StaticShadowCaster[] = [];
    const pushTunnelBoxCaster = (
      lu: number,
      ly: number,
      lv: number,
      w: number,
      h: number,
      d: number
    ) => {
      const [lx, lz] = localRotatedToWorldXZ(lu, lv, 0, 0, DIAG_ROT_Y);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, lx, ly, lz, w, h, d, 0, DIAG_ROT_Y, 0);
    };

    const uMin = -DIAG_HALF_SPAN_U;
    const uMax = isTerminusStub ? DIAG_STUB_END_U : DIAG_HALF_SPAN_U;
    const tunnelSpan = uMax - uMin;
    const tunnelMidU = (uMin + uMax) * 0.5;
    const colStart = -49;
    const colEnd = isTerminusStub ? 21 : 49;
    for (let cu = colStart; cu <= colEnd; cu += 7) {
      pushTunnelBoxCaster(cu, -14.225, 0, 0.34, 6.15, 0.34);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, cu, 0, 0.22, 0.22, -11.0, -17.6)
      );
    }
    pushTunnelBoxCaster(tunnelMidU, -14.275, -8.95, tunnelSpan, 6.25, 0.45);
    pushTunnelBoxCaster(tunnelMidU, -14.275, 8.95, tunnelSpan, 6.25, 0.45);
    rec.colliders.push(
      localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, tunnelMidU, -8.95, tunnelSpan * 0.5, 0.35, -11.0, -17.6),
      localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, tunnelMidU, 8.95, tunnelSpan * 0.5, 0.35, -11.0, -17.6)
    );
    if (isTerminusStub) {
      pushTunnelBoxCaster(DIAG_STUB_END_U + 0.3, -14.075, 0, 0.6, 6.65, 18.36);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, DIAG_STUB_END_U + 0.2, 0, 0.4, 9.2, -11.0, -17.6)
      );
    }

    if (!rec.undergroundOccluders) {
      rec.undergroundOccluders = [];
    }
    const diagOccs: StaticOccluderRecord[] = [];
    for (let i = 0; i < ugCasters.length; i++) {
      const occ = buildStaticOccluderRecord(ugCasters[i]);
      diagOccs.push(occ);
      rec.undergroundOccluders.push(occ);
    }

    if (!rec.tunnelLights) {
      rec.tunnelLights = [];
    }
    const cosInnerDiag = Math.cos(0.45);
    const cosOuterDiag = Math.cos(1.22);
    const sinOuterDiag = Math.sin(1.22);
    const sconceUs = isTerminusStub ? [-36, -12, 12] : DIAG_TUNNEL_SCONCE_US;
    for (let i = 0; i < sconceUs.length; i++) {
      const su = sconceUs[i];
      for (const wv of [-8.55, 8.55]) {
        const [wx, wz] = localRotatedToWorldXZ(su, wv, cx, cz, DIAG_ROT_Y);
        rec.lightAnchors.push({
          worldPos: new THREE.Vector3(wx, -12.86, wz),
          color: 0xffb866,
          baseIntensity: 10.5,
          distance: 22,
          decay: 1.45,
          phase: rng() * Math.PI * 2,
          isUnderground: true,
          hasConeShadow: true,
        });
        const isNE = wv < 0;
        const cone: ConeLightData = {
          id: `${rec.key}_diag_sconce_${isNE ? 'ne' : 'sw'}_${i}`,
          origin: new THREE.Vector3(wx, -12.86, wz),
          direction: localRotatedDirToWorld(0, -0.46, isNE ? 0.888 : -0.888, DIAG_ROT_Y),
          cosInner: cosInnerDiag,
          cosOuter: cosOuterDiag,
          sinOuter: sinOuterDiag,
          range: 19.5,
          color: 0xffb866,
          intensity: 0.48,
          isUnderground: true,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          diagOccs,
          cone,
          23.5,
          -1,
          -1,
          0.035
        );
        rec.tunnelLights.push(cone);
      }
    }

    rec.hasDiagonalTunnel = true;
    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -20);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 44);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 44);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 44);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 44);
  }

  /**
   * Underground C1-continuous balloon turnaround loop vault at the East/West Country-Zone
   * boundary of each Green Line subway, level with `bakedEastWestTunnelParts` (ballast y = -7.40,
   * railhead y = -7.05, walls y = -7.35..-1.10, ceiling underside y = -1.10), curving the north
   * track (z = +6.7) seamlessly onto the south track (z = +12.1).
   */
  function attachEastWestTerminusLoop(rec: CityBlockRecord, rng: () => number): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const dir: 1 | -1 = rec.bx > 0 ? 1 : -1;
    const ug = rec.undergroundGroup ?? new THREE.Group();
    if (!rec.undergroundGroup) {
      rec.undergroundGroup = ug;
      rec.group.add(ug);
    }

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const addBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      ry = 0
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 12);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.y = ry;
      bakeGroup.add(m);
    };

    const centerZ = GREEN_LOOP_CENTER_Z;
    const joinLocalX = -dir * GREEN_LOOP_JOIN_LOCAL_X; // -dir * 25.0 (10m from entry edge -dir * 35.0)

    // 1. Straight twin-track approach tunnel from entry block edge (-dir * 35) to joinLocalX (-dir * 25)
    // Exact flush match with bakedEastWestTunnelParts: ballast -7.40, ties -7.20, rails -7.12, walls -4.225 (h=6.25), roof -0.875 (h=0.45)
    const apprLen = 10.2;
    const apprMidX = -dir * 30.0;
    addBox(apprLen, 0.3, 10.65, apprMidX, -7.4, centerZ, mats.gravelBallast);
    addBox(apprLen, 0.45, 12.8, apprMidX, -0.875, centerZ, mats.sootConcrete);
    addBox(apprLen, 6.25, 0.45, apprMidX, -4.225, 3.85, mats.sootConcrete);
    addBox(apprLen, 6.25, 0.45, apprMidX, -4.225, 14.95, mats.sootConcrete);
    for (const colOff of [32.5, 27.5]) {
      addBox(0.32, 6.15, 0.32, -dir * colOff, -4.175, centerZ, mats.rustedIron);
    }
    for (const rz of [6.0, 7.4, 11.4, 12.8]) {
      addBox(apprLen, 0.14, 0.12, apprMidX, -7.12, rz, mats.agedBrass);
    }
    for (let tx = 34.3; tx >= 25.5; tx -= 1.4) {
      addBox(0.32, 0.12, 2.35, -dir * tx, -7.2, 6.7, mats.mahoganyWood);
      addBox(0.32, 0.12, 2.35, -dir * tx, -7.2, 12.1, mats.mahoganyWood);
    }

    // Open throat floor & ceiling fill slab spanning the twin-track flare past joinLocalX
    addBox(10.6, 0.3, 13.0, joinLocalX + dir * 5.2, -7.4, centerZ, mats.gravelBallast);
    addBox(10.6, 0.45, 14.6, joinLocalX + dir * 5.2, -0.875, centerZ, mats.sootConcrete);

    // 2. Curved C1-continuous balloon loop chamber
    const segs = 36;
    const samples: Array<{ x: number; z: number; tx: number; tz: number }> = [];
    for (let i = 0; i <= segs; i++) {
      const pt = evalGreenTerminusLoopLocal(dir, (i / segs) * GREEN_LOOP_LEN, false);
      samples.push({ x: pt.x, z: pt.z, tx: pt.tx, tz: pt.tz });
    }

    const isInnerWallClear = (wx: number, wz: number, selfIdx: number): boolean => {
      // Keep the twin-track approach throat completely unobstructed
      if ((wx - joinLocalX) * dir < 4.5 && Math.abs(wz - centerZ) < 6.0) return false;
      for (let j = 0; j < segs; j++) {
        if (Math.abs(j - selfIdx) <= 3) continue;
        const sx = (samples[j].x + samples[j + 1].x) * 0.5;
        const sz = (samples[j].z + samples[j + 1].z) * 0.5;
        const dSq = (wx - sx) * (wx - sx) + (wz - sz) * (wz - sz);
        if (dSq < 3.05 * 3.05) return false;
      }
      return true;
    };

    for (let i = 0; i < segs; i++) {
      const p0 = samples[i];
      const p1 = samples[i + 1];
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const segLen = Math.hypot(dx, dz);
      const mx = (p0.x + p1.x) * 0.5;
      const mz = (p0.z + p1.z) * 0.5;
      const tx = dx / segLen;
      const tz = dz / segLen;
      const yaw = Math.atan2(-dz, dx);
      // Outward normal always points away from the balloon loop interior for both dir = +1 and dir = -1
      const outX = dir * tz;
      const outZ = -dir * tx;

      // Ballast bed & concrete tunnel ceiling flush with E-W mainline tunnel
      addBox(segLen + 0.65, 0.3, 6.4, mx, -7.4, mz, mats.gravelBallast, yaw);
      addBox(segLen + 0.65, 0.45, 6.8, mx, -0.875, mz, mats.sootConcrete, yaw);

      // Outer curved concrete tunnel wall (always present, inner face 2.725m from track center > 2.42m car sweep)
      const outerWx = mx + outX * 2.95;
      const outerWz = mz + outZ * 2.95;
      addBox(segLen + 0.55, 6.25, 0.45, outerWx, -4.225, outerWz, mats.sootConcrete, yaw);
      rec.colliders.push(
        localRotatedBoxToWorldOBB(cx + outerWx, cz + outerWz, yaw, 0, 0, (segLen + 0.4) * 0.5, 0.3, -1.0, -7.6)
      );

      // Inner island wall only where clear of the opposing track throat
      const innerWx = mx - outX * 2.95;
      const innerWz = mz - outZ * 2.95;
      if (isInnerWallClear(innerWx, innerWz, i)) {
        addBox(segLen + 0.45, 6.25, 0.45, innerWx, -4.225, innerWz, mats.sootConcrete, yaw);
        rec.colliders.push(
          localRotatedBoxToWorldOBB(cx + innerWx, cz + innerWz, yaw, 0, 0, (segLen + 0.3) * 0.5, 0.3, -1.0, -7.6)
        );
      }

      // Curved running rails (±0.70m gauge, railhead y = -7.05) & wooden sleepers (y = -7.20)
      addBox(segLen + 0.1, 0.14, 0.12, mx + outX * 0.7, -7.12, mz + outZ * 0.7, mats.agedBrass, yaw);
      addBox(segLen + 0.1, 0.14, 0.12, mx - outX * 0.7, -7.12, mz - outZ * 0.7, mats.agedBrass, yaw);
      for (const f of [0.25, 0.75]) {
        const sx = THREE.MathUtils.lerp(p0.x, p1.x, f);
        const sz = THREE.MathUtils.lerp(p0.z, p1.z, f);
        addBox(0.32, 0.12, 2.35, sx, -7.2, sz, mats.mahoganyWood, yaw);
      }

      // Warm wall sconces matching E-W tunnel sconce height (y = -2.86)
      if (i % 4 === 2) {
        const lx = mx + outX * 2.64;
        const lz = mz + outZ * 2.64;
        addBox(0.32, 0.16, 0.22, lx, -2.72, lz, mats.agedBrass, yaw);
        addBox(0.24, 0.24, 0.24, lx, -2.86, lz, mats.windowWarmLit, yaw);
        pushLightAnchor(
          rec.lightAnchors,
          cx,
          cz,
          0,
          lx,
          -2.86,
          lz,
          0xffb866,
          9.5,
          22,
          1.45,
          rng() * Math.PI * 2,
          true,
          undefined,
          false
        );
      }
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
      mesh.receiveShadow = true;
      ug.add(mesh);
    }

    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -9.0);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 38);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 38);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 20);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 38);
  }

  return {
    addGroundWithSubwayCutout,
    buildSubwayStation,
    attachNorthSouthTransferCorridor,
    attachEastWestSubwayTunnel,
    attachEastWestTerminusLoop,
    attachSouthSubwayEntrance,
    attachDiagonalRedLineTunnel,
    pushSubwaySurfaceCasters,
    pushSouthSubwaySurfaceCasters,
  };
}
