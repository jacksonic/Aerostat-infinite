import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelInteriorZone,
  HotelStairFlight,
  LightAnchor,
  RainShelterBox,
  RainSpoutPoint,
  StaticOccluderRecord,
  SubwayStationZone,
  TrafficVehicleObstacle,
  WorldArtifact,
  WorldLadder,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
  createTriangularPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  BLOCK_SIZE,
  COUNTRY_WILDERNESS_BLOCKS,
  CityBuilderContext,
  GRID_STEP,
  SCIENCE_BASE_CLEAR_MAX_X,
  SCIENCE_BASE_CLEAR_MAX_Z,
  SCIENCE_BASE_CLEAR_MIN_X,
  SCIENCE_BASE_CLEAR_MIN_Z,
  WindowBatch,
  applyBoxWorldUVs,
  bakeGroupToParts,
  buildInstancedMeshFromMatrices,
  classifyBlockKind,
  getCountryBlockElevation,
  getCountryTerrainHeightAt,
  getLowriseRotSteps,
  getSignedMountainDistM,
  isYellowMonorailBlock,
  isYellowMonorailNorthLoop,
  isPointNearScienceJeepTrail,
  localBoxToWorldAABB,
  localDirToWorld,
  localToWorldXZ,
  pushBakedBox,
  pushLightAnchor,
  pushRainShelterBox,
  pushRainSpout,
  pushRectCornerSpouts,
  sampleWildernessBiomeWeights,
} from './shared';
import { evalRiverShoreWetnessAt } from './riverNetwork';
import { getMountainHeightAt } from './mountains';
import { isNearMonorailColumnFoot } from './monorailPath';
import { StreetPropsGenerator } from './streetProps';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';
import { isPointInWestRailClearance } from './westRailNetwork';
import {
  SALVAGE_CLEAR_MAX_X,
  SALVAGE_CLEAR_MAX_Z,
  SALVAGE_CLEAR_MIN_X,
  SALVAGE_CLEAR_MIN_Z,
} from './salvageMarket';
import {
  MidtownHouseInteriorCtx,
  MidtownHouseLightSpec,
  bakeMidtownHouseInteriorLightRange,
  buildWalkableMidtownHouse,
  createMidtownHouseInteriorMaterials,
} from './midtownHouseInterior';
import { isPointInRiverChannel } from './riverNetwork';

const _instDummy = new THREE.Object3D();

export interface ZoneBlocksGenerator {
  buildSmallHouseBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry?: boolean
  ) => CityBlockRecord;
  buildParkBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry?: boolean
  ) => CityBlockRecord;
  buildVillageBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  buildFarmBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  buildScrubGrassBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  buildRockyDirtBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  buildRockFormationBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
}

/**
 * Builds an extruded triangular gable prism geometry aligned along Z (length d),
 * spanning x in [-w/2, +w/2] and y in [0, h], with clean normals & UVs.
 */
function createGablePrismGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    ua: number,
    va: number,
    ub: number,
    vb: number,
    uc: number,
    vc: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uvs.push(ua, va, ub, vb, uc, vc);
  };

  // Front triangle (+Z)
  pushTri(-hw, 0, hd, hw, 0, hd, 0, h, hd, 0, 0, w / 4, 0, w / 8, h / 4);
  // Back triangle (-Z)
  pushTri(hw, 0, -hd, -hw, 0, -hd, 0, h, -hd, 0, 0, w / 4, 0, w / 8, h / 4);
  // Left roof slope
  const slope = Math.hypot(hw, h);
  pushTri(-hw, 0, -hd, -hw, 0, hd, 0, h, hd, 0, 0, d / 4, 0, d / 4, slope / 4);
  pushTri(-hw, 0, -hd, 0, h, hd, 0, h, -hd, 0, 0, d / 4, slope / 4, 0, slope / 4);
  // Right roof slope
  pushTri(hw, 0, hd, hw, 0, -hd, 0, h, -hd, 0, 0, d / 4, 0, d / 4, slope / 4);
  pushTri(hw, 0, hd, 0, h, -hd, 0, h, hd, 0, 0, d / 4, slope / 4, 0, slope / 4);
  // Bottom cap
  pushTri(-hw, 0, hd, -hw, 0, -hd, hw, 0, -hd, 0, 0, 0, d / 4, w / 4, d / 4);
  pushTri(-hw, 0, hd, hw, 0, -hd, hw, 0, hd, 0, 0, w / 4, d / 4, w / 4, 0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

export function createZoneBlocksGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): ZoneBlocksGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
    regTex,
    streetPlaneGeo,
    sidewalkGeo,
    lampPoleOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    flushWindowBatch,
    isPointInStreetcarClearance,
  } = ctx;
  const {
    buildStreetlamp,
    buildVintageCar,
    pushVintageCarCasters,
    build1920sTruck,
    push1920sTruckCasters,
    placeStreetCrowdAndLetters,
  } = streetProps;
  const {
    addGroundWithSubwayCutout,
    buildSubwayStation,
    pushSubwaySurfaceCasters,
    pushSouthSubwaySurfaceCasters,
  } = subway;

  // Shared cached textured materials (created ONCE for all midtown & country blocks)
  const ct = mats.countryTextures;
  const midtownImats = createMidtownHouseInteriorMaterials(mats, regMat);
  const houseSidings = [
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xede6d4,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.86,
      })
    ), // warm cream clapboard
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xcfd9c2,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.86,
      })
    ), // heritage sage clapboard
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xc8d2da,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.86,
      })
    ), // colonial slate blue clapboard
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xe8d2a6,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.86,
      })
    ), // butter ochre clapboard
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xdab4a0,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.88,
      })
    ), // muted clay clapboard
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dfd2,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.84,
      })
    ), // whitewash cottage clapboard
  ];
  const roofShingles = [
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b515a,
        map: ct.roofShingle.map,
        bumpMap: ct.roofShingle.bumpMap,
        bumpScale: 0.045,
        roughness: 0.88,
      })
    ), // slate grey shingles
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0x704637,
        map: ct.roofShingle.map,
        bumpMap: ct.roofShingle.bumpMap,
        bumpScale: 0.045,
        roughness: 0.88,
      })
    ), // cedar brown shingles
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b5446,
        map: ct.roofShingle.map,
        bumpMap: ct.roofShingle.bumpMap,
        bumpScale: 0.045,
        roughness: 0.86,
      })
    ), // dark forest shingles
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0x7a403a,
        map: ct.roofShingle.map,
        bumpMap: ct.roofShingle.bumpMap,
        bumpScale: 0.045,
        roughness: 0.88,
      })
    ), // muted barn-red slate shingles
  ];
  const shutterMats = [
    regMat(new THREE.MeshStandardMaterial({ color: 0x264433, roughness: 0.78 })), // forest shutter
    regMat(new THREE.MeshStandardMaterial({ color: 0x5c2427, roughness: 0.78 })), // burgundy shutter
    regMat(new THREE.MeshStandardMaterial({ color: 0x2b3c4f, roughness: 0.78 })), // navy shutter
  ];
  const whiteTrimMat = regMat(new THREE.MeshStandardMaterial({ color: 0xeee9dd, roughness: 0.8 }));
  const brickChimneyMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb46250,
      map: mats.darkBrick.map,
      bumpMap: mats.darkBrick.bumpMap,
      bumpScale: 0.05,
      roughness: 0.9,
    })
  );
  const stoneWallMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8d4ca,
      map: ct.fieldStone.map,
      bumpMap: ct.fieldStone.bumpMap,
      bumpScale: 0.14,
      roughness: 0.90,
    })
  );
  const churchClapboardMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4efe4,
      map: ct.houseSiding.map,
      bumpMap: ct.houseSiding.bumpMap,
      bumpScale: 0.048,
      roughness: 0.84,
    })
  );
  const churchStainedGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.stainedGlass.map,
      bumpMap: ct.stainedGlass.bumpMap,
      bumpScale: 0.05,
      emissive: new THREE.Color(0xcfdaf0),
      emissiveMap: ct.stainedGlass.map,
      emissiveIntensity: 0.22,
      roughness: 0.22,
      metalness: 0.12,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const churchWoodFloorMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.churchWoodFloor.map,
      bumpMap: ct.churchWoodFloor.bumpMap,
      bumpScale: 0.04,
      roughness: 0.62,
      metalness: 0.05,
    })
  );
  const churchPlasterMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.churchPlaster.map,
      bumpMap: ct.churchPlaster.bumpMap,
      bumpScale: 0.035,
      roughness: 0.92,
    })
  );
  const churchCandleMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4b0,
      emissive: new THREE.Color(0xffc970),
      emissiveIntensity: 0.95,
      roughness: 0.4,
    })
  );
  const organIvoryMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf7f1e1,
      roughness: 0.24,
      metalness: 0.04,
    })
  );
  const organEbonyMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x161414,
      roughness: 0.22,
      metalness: 0.14,
    })
  );
  const lawnMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x628c4d,
      map: ct.grassTurf.map,
      bumpMap: ct.grassTurf.bumpMap,
      bumpScale: 0.045,
      roughness: 0.94,
    })
  );
  const meadowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x749850,
      map: ct.grassTurf.map,
      bumpMap: ct.grassTurf.bumpMap,
      bumpScale: 0.05,
      roughness: 0.95,
    })
  );
  const gravelPathMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.gravelPath.map,
      bumpMap: ct.gravelPath.bumpMap,
      bumpScale: 0.055,
      roughness: 0.95,
    })
  );
  const dirtRoadMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.dirtRoad.map,
      bumpMap: ct.dirtRoad.bumpMap,
      bumpScale: 0.065,
      roughness: 0.96,
    })
  );
  const plowedSoilMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.plowedSoil.map,
      bumpMap: ct.plowedSoil.bumpMap,
      bumpScale: 0.085,
      roughness: 0.97,
    })
  );
  const barkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.treeBark.map,
      bumpMap: ct.treeBark.bumpMap,
      bumpScale: 0.075,
      roughness: 0.94,
    })
  );
  const foliageOakMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x457c41,
      map: ct.treeFoliage.map,
      bumpMap: ct.treeFoliage.bumpMap,
      bumpScale: 0.065,
      roughness: 0.88,
    })
  );
  const foliageLightMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x62994b,
      map: ct.treeFoliage.map,
      bumpMap: ct.treeFoliage.bumpMap,
      bumpScale: 0.065,
      roughness: 0.88,
    })
  );
  const foliageAutumnMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa68e3d,
      map: ct.treeFoliage.map,
      bumpMap: ct.treeFoliage.bumpMap,
      bumpScale: 0.065,
      roughness: 0.88,
    })
  );
  const hedgeMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3a6c39,
      map: ct.treeFoliage.map,
      bumpMap: ct.treeFoliage.bumpMap,
      bumpScale: 0.06,
      roughness: 0.9,
    })
  );
  const flowerRedMat = regMat(new THREE.MeshStandardMaterial({ color: 0xb63b42, roughness: 0.82 }));
  const flowerGoldMat = regMat(new THREE.MeshStandardMaterial({ color: 0xd69f2d, roughness: 0.82 }));
  const flowerLavMat = regMat(new THREE.MeshStandardMaterial({ color: 0x7b5e99, roughness: 0.82 }));
  const barnRedMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa6342e,
      map: ct.barnSiding.map,
      bumpMap: ct.barnSiding.bumpMap,
      bumpScale: 0.05,
      roughness: 0.86,
    })
  );
  const wheatGoldMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.wheatCrop.map,
      bumpMap: ct.wheatCrop.bumpMap,
      bumpScale: 0.065,
      roughness: 0.92,
    })
  );
  const cornGreenMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.cornCrop.map,
      bumpMap: ct.cornCrop.bumpMap,
      bumpScale: 0.065,
      roughness: 0.88,
    })
  );
  const pumpkinMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.pumpkinSkin.map,
      bumpMap: ct.pumpkinSkin.bumpMap,
      bumpScale: 0.05,
      roughness: 0.85,
    })
  );
  const appleRedMat = regMat(new THREE.MeshStandardMaterial({ color: 0xb82924, roughness: 0.72 }));
  const hayBaleMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.hayStraw.map,
      bumpMap: ct.hayStraw.bumpMap,
      bumpScale: 0.06,
      roughness: 0.95,
    })
  );
  const galvMetalMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x8d959b, roughness: 0.45, metalness: 0.55 })
  );
  const darkIronMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.58, metalness: 0.62 })
  );

  // Shared procedural corrugated tin texture + materials for junk-market country barns, windmills & walkable interiors
  const gablePrismOccluder = createTriangularPrismOccluderTemplate();
  const buildCorrugatedTinPair = () => {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx2d = c.getContext('2d')!;
    const b = document.createElement('canvas');
    b.width = size;
    b.height = size;
    const bCtx = b.getContext('2d')!;
    ctx2d.fillStyle = '#8b9398';
    ctx2d.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);
    const ribs = 16;
    const rw = size / ribs;
    for (let i = 0; i < ribs; i++) {
      const x = i * rw;
      const g = ctx2d.createLinearGradient(x, 0, x + rw, 0);
      g.addColorStop(0.0, '#697176');
      g.addColorStop(0.35, '#a8b0b5');
      g.addColorStop(0.7, '#7c848a');
      g.addColorStop(1.0, '#5d656b');
      ctx2d.fillStyle = g;
      ctx2d.fillRect(x, 0, rw, size);
      const bg = bCtx.createLinearGradient(x, 0, x + rw, 0);
      bg.addColorStop(0.0, '#383838');
      bg.addColorStop(0.45, '#e0e0e0');
      bg.addColorStop(1.0, '#383838');
      bCtx.fillStyle = bg;
      bCtx.fillRect(x, 0, rw, size);
    }
    ctx2d.fillStyle = 'rgba(116, 62, 34, 0.24)';
    ctx2d.fillRect(0, 18, size, 12);
    ctx2d.fillRect(0, 76, size, 16);
    const map = regTex(new THREE.CanvasTexture(c));
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    const bumpMap = regTex(new THREE.CanvasTexture(b));
    bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
    return { map, bumpMap };
  };
  const tinTex = buildCorrugatedTinPair();
  const corrugatedTinMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa4abb0,
      map: tinTex.map,
      bumpMap: tinTex.bumpMap,
      bumpScale: 0.06,
      roughness: 0.62,
      metalness: 0.48,
    })
  );
  const rustedTinMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x90604a,
      map: tinTex.map,
      bumpMap: tinTex.bumpMap,
      bumpScale: 0.065,
      roughness: 0.78,
      metalness: 0.36,
    })
  );
  const galvSteelDarkMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x626b71, roughness: 0.50, metalness: 0.62 })
  );
  const fadedTrimMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xd8ceb6, roughness: 0.86 })
  );
  const darkTimberMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c4430,
      map: ct.barnSiding.map,
      bumpMap: ct.barnSiding.bumpMap,
      bumpScale: 0.045,
      roughness: 0.90,
    })
  );
  const enamelShadeMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x223b2c,
      roughness: 0.42,
      metalness: 0.34,
      side: THREE.DoubleSide,
    })
  );
  const warmLampBulbMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffd698 }));
  const clearShopGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9eb4c4,
      roughness: 0.16,
      metalness: 0.14,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const interiorPlankLamMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xcab496,
      map: ct.churchWoodFloor.map,
    })
  );
  const interiorPlasterLamMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xe2d8c5,
      map: ct.churchPlaster.map,
    })
  );
  const interiorTimberLamMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x6a4e37,
    })
  );
  const goodsRedLamMat = regMat(new THREE.MeshLambertMaterial({ color: 0x8d3a2c }));
  const goodsBlueLamMat = regMat(new THREE.MeshLambertMaterial({ color: 0x3b5868 }));
  const goodsGoldLamMat = regMat(new THREE.MeshLambertMaterial({ color: 0xb68b44 }));

  // Pre-baked 18-blade galvanized metal windmill rotor (shared across all country farm windmills -> 0 per-block geo alloc!)
  const bakedWindmillRotorParts = (() => {
    const rotorTemp = new THREE.Group();
    const rotorGeos: THREE.BufferGeometry[] = [];
    const rOuter = 2.25;
    const rInner = 0.72;
    const hubG = new THREE.CylinderGeometry(0.18, 0.24, 0.42, 10);
    hubG.rotateX(Math.PI * 0.5);
    rotorGeos.push(hubG);
    rotorTemp.add(new THREE.Mesh(hubG, galvSteelDarkMat));
    for (const ringR of [rInner, rOuter - 0.18, rOuter]) {
      const rg = new THREE.TorusGeometry(ringR, 0.036, 5, 24);
      rotorGeos.push(rg);
      rotorTemp.add(new THREE.Mesh(rg, galvSteelDarkMat));
    }
    for (let sp = 0; sp < 6; sp++) {
      const a = (sp / 6) * Math.PI * 2;
      const sg = new THREE.BoxGeometry(0.055, rOuter * 2, 0.055);
      sg.rotateZ(a);
      rotorGeos.push(sg);
      rotorTemp.add(new THREE.Mesh(sg, galvSteelDarkMat));
    }
    const bladeCount = 18;
    const bladeLen = rOuter - rInner;
    const bladeMidR = (rOuter + rInner) * 0.5;
    for (let bi = 0; bi < bladeCount; bi++) {
      const a = (bi / bladeCount) * Math.PI * 2;
      const bg = new THREE.BoxGeometry(0.38, bladeLen, 0.025);
      rotorGeos.push(bg);
      const bm = new THREE.Mesh(bg, bi % 6 === 0 ? rustedTinMat : galvMetalMat);
      bm.position.set(Math.cos(a) * bladeMidR, Math.sin(a) * bladeMidR, 0);
      bm.rotation.order = 'ZXY';
      bm.rotation.set(0, 0.52, a - Math.PI * 0.5);
      rotorTemp.add(bm);
    }
    const parts = bakeGroupToParts(rotorTemp, regGeo);
    for (let i = 0; i < rotorGeos.length; i++) rotorGeos[i].dispose();
    return parts;
  })();

  // Shared unit geometries for instanced crops, trees, flowers, fences, boulders, and scrub
  const unitBoxGeo = regGeo(new THREE.BoxGeometry(1, 1, 1));
  const unitCylGeo = regGeo(new THREE.CylinderGeometry(0.5, 0.5, 1, 7));
  const foliageBlobGeo = regGeo(new THREE.DodecahedronGeometry(1.0, 0));

  // Organically perturbed angular boulder geometry (watertight, faceted alpine granite silhouette)
  const buildBoulderGeo = (): THREE.BufferGeometry => {
    const raw = new THREE.DodecahedronGeometry(1.0, 1);
    const pos = raw.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const n =
        1.0 +
        0.14 * Math.sin(x * 3.7 + y * 2.3) +
        0.11 * Math.cos(z * 4.1 - x * 2.9) +
        0.08 * Math.sin(y * 5.3 + z * 3.1);
      // Slightly flatten underside for natural embedded seating
      const yScale = y < 0 ? 0.72 : 1.0;
      pos.setXYZ(i, x * n, y * n * yScale, z * n);
    }
    raw.computeVertexNormals();
    return raw;
  };
  const boulderGeo = regGeo(buildBoulderGeo());

  // Crossed wild bunchgrass / dry scrub tuft geometry (3 angled planes baked into 1 unit geometry)
  const buildScrubTuftGeo = (): THREE.BufferGeometry => {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let b = 0; b < 3; b++) {
      const ang = (b * Math.PI) / 3;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const base = b * 4;
      const hw = 0.55;
      const topW = 0.78;
      const h = 1.0;
      positions.push(
        -hw * c, -0.08, -hw * s,
        hw * c, -0.08, hw * s,
        topW * c, h, topW * s,
        -topW * c, h, -topW * s
      );
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    return g;
  };
  const scrubTuftGeo = regGeo(buildScrubTuftGeo());

  // Wilderness terrain & geological formation materials
  const scrubGrassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.scrubGrass.map,
      bumpMap: ct.scrubGrass.bumpMap,
      bumpScale: 0.065,
      roughness: 0.96,
    })
  );
  const rockyDirtMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.rockyDirt.map,
      bumpMap: ct.rockyDirt.bumpMap,
      bumpScale: 0.085,
      roughness: 0.96,
    })
  );

  // Seamless 3-way splatted PBR terrain material for roadless outer wilderness (scrub_grass / rocky_dirt / alpine rock)
  const wildernessTerrainMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.rockyDirt.map,
      bumpMap: ct.rockyDirt.bumpMap,
      bumpScale: 0.085,
      roughness: 0.96,
      metalness: 0.02,
    })
  );
  wildernessTerrainMat.customProgramCacheKey = () => 'wilderness_splat_std_v2';
  wildernessTerrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uScrubMap = { value: ct.scrubGrass.map };
    shader.uniforms.uRockMap = { value: ct.coastalRock.map };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aBiomeWeights;
        attribute vec2 aShoreWet;
        varying vec3 vBiomeWeights;
        varying vec2 vShoreWet;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBiomeWeights = aBiomeWeights;
        vShoreWet = aShoreWet;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uScrubMap;
        uniform sampler2D uRockMap;
        varying vec3 vBiomeWeights;
        varying vec2 vShoreWet;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 texScrub = texture2D( uScrubMap, vMapUv );
          vec4 texDirt = texture2D( map, vMapUv );
          vec4 texRock = texture2D( uRockMap, vMapUv * 0.85 );
          // Calibrate bright linear coastalRock texture (~0.57) to nocturnal alpine granite (~0.15) matching mountain foothills
          texRock.rgb *= vec3(0.25, 0.27, 0.31);
          vec3 bw = vBiomeWeights;
          float bSum = max(0.001, bw.x + bw.y + bw.z);
          bw /= bSum;
          vec4 sampledDiffuseColor = texScrub * bw.x + texDirt * bw.y + texRock * bw.z;
          sampledDiffuseColor = mix( sampledDiffuseColor, texRock * vec4(0.76, 0.77, 0.75, 1.0), vShoreWet.x * 0.82 );
          sampledDiffuseColor.rgb *= mix( 1.0, 0.34, vShoreWet.y );
          diffuseColor *= sampledDiffuseColor;
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor *= mix( 1.0, 0.42, vShoreWet.y );`
      );
  };

  const graniteRockMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9aa2ad,
      map: ct.coastalRock.map,
      bumpMap: ct.coastalRock.bumpMap,
      bumpScale: 0.14,
      roughness: 0.92,
      metalness: 0.04,
    })
  );
  const sandstoneRockMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb8a389,
      map: ct.coastalRock.map,
      bumpMap: ct.coastalRock.bumpMap,
      bumpScale: 0.13,
      roughness: 0.93,
      metalness: 0.03,
    })
  );
  const darkSlateRockMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6b737f,
      map: ct.fieldStone.map,
      bumpMap: ct.fieldStone.bumpMap,
      bumpScale: 0.15,
      roughness: 0.91,
      metalness: 0.06,
    })
  );
  const scrubBushMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c6b47,
      map: ct.treeFoliage.map,
      bumpMap: ct.treeFoliage.bumpMap,
      bumpScale: 0.065,
      roughness: 0.92,
    })
  );
  const scrubJuniperMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4d38,
      map: ct.treeFoliage.map,
      bumpMap: ct.treeFoliage.bumpMap,
      bumpScale: 0.07,
      roughness: 0.90,
    })
  );
  const scrubDryTuftMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa89b62,
      map: ct.dunePlant.map,
      bumpMap: ct.dunePlant.bumpMap,
      bumpScale: 0.05,
      roughness: 0.94,
      side: THREE.DoubleSide,
    })
  );

  const isCountryWobblyBlock = (bx: number, bz: number): boolean => {
    if (Math.hypot(bx, bz) >= COUNTRY_WILDERNESS_BLOCKS) return false;
    const k = classifyBlockKind(seed, bx, bz);
    return k === 'farm' || k === 'village' || k === 'scrub_grass' || k === 'rocky_dirt';
  };

  /** Unified terrain height on wilderness blocks (blends seamlessly into mountain foothills at r = 100). */
  const evalWildernessSurfaceHeight = (wx: number, wz: number): number => {
    return Math.max(getCountryTerrainHeightAt(seed, wx, wz), getMountainHeightAt(seed, wx, wz));
  };

  const sampleWildernessNormal = (wx: number, wz: number): [number, number, number] => {
    const eps = 0.6;
    const dYdX =
      (evalWildernessSurfaceHeight(wx + eps, wz) - evalWildernessSurfaceHeight(wx - eps, wz)) /
      (2 * eps);
    const dYdZ =
      (evalWildernessSurfaceHeight(wx, wz + eps) - evalWildernessSurfaceHeight(wx, wz - eps)) /
      (2 * eps);
    const len = Math.hypot(dYdX, 1, dYdZ);
    return [-dYdX / len, 1 / len, -dYdZ / len];
  };

  /**
   * Builds a seamless 14x14 subdivided smooth terrain mesh spanning [-35, +35] for
   * outer roadless wilderness blocks (scrub_grass, rocky_dirt, rock_formation).
   * Vertices past the jagged mountain foot (`dr > 0`) tuck cleanly beneath the rising
   * alpine mountain mesh and stop emitting quads past `dr > 20m` so there is zero Z-fighting
   * and zero visible block-grid straight line along the mountain border.
   */
  const buildSmoothWildernessTerrainGeo = (cx: number, cz: number): THREE.BufferGeometry => {
    const segs = 14; // 5.0m spacing -> smooth 10m rolling hills & mountain blend
    const stride = segs + 1;
    const half = GRID_STEP * 0.5;
    const step = GRID_STEP / segs;
    const uvDiv = 14.0;

    const positions = new Float32Array(stride * stride * 3);
    const normals = new Float32Array(stride * stride * 3);
    const uvs = new Float32Array(stride * stride * 2);
    const biomeWeights = new Float32Array(stride * stride * 3);
    const shoreWets = new Float32Array(stride * stride * 2);
    const signedDist = new Float32Array(stride * stride);
    const indices: number[] = [];

    for (let iz = 0; iz <= segs; iz++) {
      const lz = -half + iz * step;
      const wz = cz + lz;
      for (let ix = 0; ix <= segs; ix++) {
        const lx = -half + ix * step;
        const wx = cx + lx;
        const drM = getSignedMountainDistM(wx, wz);
        let tuck = 0;
        if (drM > 1.0) {
          const tt = Math.min(1, (drM - 1.0) / 16.0);
          tuck = tt * tt * (3 - 2 * tt) * 2.8;
        }
        const y = evalWildernessSurfaceHeight(wx, wz) - tuck;
        const [nx, ny, nz] = sampleWildernessNormal(wx, wz);
        const [bw0, bw1, bw2] = sampleWildernessBiomeWeights(seed, wx, wz, ny);
        const [swCobble, swWet] = evalRiverShoreWetnessAt(wx, wz);

        const idx = iz * stride + ix;
        signedDist[idx] = drM;
        positions[idx * 3] = lx;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = lz;
        normals[idx * 3] = nx;
        normals[idx * 3 + 1] = ny;
        normals[idx * 3 + 2] = nz;
        uvs[idx * 2] = wx / uvDiv;
        uvs[idx * 2 + 1] = wz / uvDiv;
        biomeWeights[idx * 3] = bw0;
        biomeWeights[idx * 3 + 1] = bw1;
        biomeWeights[idx * 3 + 2] = bw2;
        shoreWets[idx * 2] = swCobble;
        shoreWets[idx * 2 + 1] = swWet;
      }
    }

    for (let iz = 0; iz < segs; iz++) {
      for (let ix = 0; ix < segs; ix++) {
        const i00 = iz * stride + ix;
        const i10 = iz * stride + (ix + 1);
        const i01 = (iz + 1) * stride + ix;
        const i11 = (iz + 1) * stride + (ix + 1);
        // Skip quads well inside the mountain massif (covered 100% by distantMountains)
        if (
          signedDist[i00] > 26.0 &&
          signedDist[i10] > 26.0 &&
          signedDist[i01] > 26.0 &&
          signedDist[i11] > 26.0
        ) {
          continue;
        }
        if ((ix + iz) % 2 === 0) {
          indices.push(i00, i01, i11, i00, i11, i10);
        } else {
          indices.push(i00, i01, i10, i10, i01, i11);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aBiomeWeights', new THREE.BufferAttribute(biomeWeights, 3));
    geo.setAttribute('aShoreWet', new THREE.BufferAttribute(shoreWets, 2));
    geo.setIndex(indices);
    return geo;
  };

  /**
   * Shared deterministic 2m-step perpendicular wobble along a country-to-country block edge.
   * Both adjacent blocks query the exact same (axis, edgeIdx, blockIdx, stepIdx) so their
   * wobbly 2m boundary vertices match bit-for-bit in world space with ZERO gaps and ZERO coplanars!
   * Edges bordering non-country blocks stay straight (0) so they mesh cleanly with midtown/waterfront.
   */
  const getSharedCountryRoadEdgeWobble = (
    axis: 'NS' | 'EW',
    edgeIdx: number,
    blockIdx: number,
    stepIdx: number,
    totalSteps: number
  ): number => {
    if (stepIdx <= 0 || stepIdx >= totalSteps) return 0;
    if (axis === 'NS') {
      if (!isCountryWobblyBlock(edgeIdx - 1, blockIdx) || !isCountryWobblyBlock(edgeIdx, blockIdx)) {
        return 0;
      }
    } else {
      if (!isCountryWobblyBlock(blockIdx, edgeIdx - 1) || !isCountryWobblyBlock(blockIdx, edgeIdx)) {
        return 0;
      }
    }
    const taper = Math.min(1, Math.min(stepIdx, totalSteps - stepIdx) / 2.5);
    const saltBase = axis === 'NS' ? 9103 : 9719;
    const phase = ((hashCoords(seed, edgeIdx, blockIdx, saltBase) & 0xffff) / 65535) * Math.PI * 2;
    const h0 = ((hashCoords(seed, edgeIdx, blockIdx, saltBase + stepIdx * 31) & 0xffff) / 65535) * 2 - 1;
    const hPrev = ((hashCoords(seed, edgeIdx, blockIdx, saltBase + (stepIdx - 1) * 31) & 0xffff) / 65535) * 2 - 1;
    const hNext = ((hashCoords(seed, edgeIdx, blockIdx, saltBase + (stepIdx + 1) * 31) & 0xffff) / 65535) * 2 - 1;
    const smoothRand = h0 * 0.56 + (hPrev + hNext) * 0.22;
    const wave = Math.sin(stepIdx * 0.52 + phase) * 0.42;
    return THREE.MathUtils.clamp((smoothRand * 0.65 + wave) * 0.92 * taper, -0.88, 0.88);
  };

  const sampleCountryTerrainNormal = (wx: number, wz: number): [number, number, number] => {
    const eps = 0.25;
    const dYdX =
      (getCountryTerrainHeightAt(seed, wx + eps, wz) - getCountryTerrainHeightAt(seed, wx - eps, wz)) /
      (2 * eps);
    const dYdZ =
      (getCountryTerrainHeightAt(seed, wx, wz + eps) - getCountryTerrainHeightAt(seed, wx, wz - eps)) /
      (2 * eps);
    const len = Math.hypot(dYdX, 1, dYdZ);
    return [-dYdX / len, 1 / len, -dYdZ / len];
  };

  /**
   * Builds a 2m-segmented wobbly outer dirt/gravel road mesh that follows the country terrain
   * heightfield (flat roads at average height of adjoining blocks, smooth 2.8m embankment hills
   * to each block's plateau, and gentle 9m hills on 4-way intersections) and interlocks seamlessly
   * across ±35 wobbly edges with ZERO gaps and ZERO coplanars!
   */
  const buildWobblyCountryRoadGeo = (
    bx: number,
    bz: number,
    cx: number,
    cz: number
  ): THREE.BufferGeometry => {
    const half = GRID_STEP * 0.5; // 35.0
    const segs = Math.round(GRID_STEP / 2); // 35 segments of 2.0m per side
    // 7 radial rings: plateau inner (26.5) -> plateau edge (29.0) -> fine hill steps (29.8, 30.6, 31.4) -> road shoulder (32.2) -> wobbly seam (35.0+w)
    const fixedRingHalves = [26.5, 29.0, 29.8, 30.6, 31.4, 32.2];
    const rings: Array<Array<[number, number]>> = fixedRingHalves.map(() => []);
    const outerRing: Array<[number, number]> = [];

    // Walk CCW viewed from +Y: West, South, East, North
    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const z = -half + i * 2.0;
      const w = getSharedCountryRoadEdgeWobble('NS', bx, bz, i, segs);
      outerRing.push([-half + w, z]);
      for (let ri = 0; ri < fixedRingHalves.length; ri++) {
        const h = fixedRingHalves[ri];
        rings[ri].push([-h, -h + t * h * 2]);
      }
    }
    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const x = -half + i * 2.0;
      const w = getSharedCountryRoadEdgeWobble('EW', bz + 1, bx, i, segs);
      outerRing.push([x, half + w]);
      for (let ri = 0; ri < fixedRingHalves.length; ri++) {
        const h = fixedRingHalves[ri];
        rings[ri].push([-h + t * h * 2, h]);
      }
    }
    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const stepFromNorth = segs - i;
      const z = half - i * 2.0;
      const w = getSharedCountryRoadEdgeWobble('NS', bx + 1, bz, stepFromNorth, segs);
      outerRing.push([half + w, z]);
      for (let ri = 0; ri < fixedRingHalves.length; ri++) {
        const h = fixedRingHalves[ri];
        rings[ri].push([h, h - t * h * 2]);
      }
    }
    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const stepFromWest = segs - i;
      const x = half - i * 2.0;
      const w = getSharedCountryRoadEdgeWobble('EW', bz, bx, stepFromWest, segs);
      outerRing.push([x, -half + w]);
      for (let ri = 0; ri < fixedRingHalves.length; ri++) {
        const h = fixedRingHalves[ri];
        rings[ri].push([h - t * h * 2, -h]);
      }
    }
    rings.push(outerRing);

    const totalRing = outerRing.length;
    const ringCount = rings.length;
    const ringVertCount = ringCount * totalRing;
    const vertCount = ringVertCount + 4;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const uvDiv = 14.0;

    const writeVert = (idx: number, lx: number, lz: number) => {
      const wx = cx + lx;
      const wz = cz + lz;
      const y = getCountryTerrainHeightAt(seed, wx, wz);
      const [nx, ny, nz] = sampleCountryTerrainNormal(wx, wz);
      const p3 = idx * 3;
      positions[p3] = lx;
      positions[p3 + 1] = y;
      positions[p3 + 2] = lz;
      normals[p3] = nx;
      normals[p3 + 1] = ny;
      normals[p3 + 2] = nz;
      const p2 = idx * 2;
      uvs[p2] = wx / uvDiv;
      uvs[p2 + 1] = wz / uvDiv;
    };

    for (let ri = 0; ri < ringCount; ri++) {
      const ring = rings[ri];
      const base = ri * totalRing;
      for (let i = 0; i < totalRing; i++) {
        const [lx, lz] = ring[i];
        writeVert(base + i, lx, lz);
      }
    }

    // Center inner quad [-26.5, +26.5] at flat block elevation
    const ih = fixedRingHalves[0];
    writeVert(ringVertCount, -ih, -ih);
    writeVert(ringVertCount + 1, -ih, ih);
    writeVert(ringVertCount + 2, ih, ih);
    writeVert(ringVertCount + 3, ih, -ih);

    const indices: number[] = [];
    for (let ri = 0; ri < ringCount - 1; ri++) {
      const innerBase = ri * totalRing;
      const outerBase = (ri + 1) * totalRing;
      for (let i = 0; i < totalRing; i++) {
        const j = (i + 1) % totalRing;
        const ia = innerBase + i;
        const ib = innerBase + j;
        const oa = outerBase + i;
        const ob = outerBase + j;
        indices.push(oa, ob, ib, oa, ib, ia);
      }
    }
    indices.push(
      ringVertCount,
      ringVertCount + 1,
      ringVertCount + 2,
      ringVertCount,
      ringVertCount + 2,
      ringVertCount + 3
    );

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  };

  /**
   * Builds a 2m-segmented wobbly meadow turf slab draped over the country terrain heightfield
   * (+0.045m above terrain top, beveled grass skirt down to +0.002m above the dirt road)
   * extending organically onto the dirt road embankment while clearing fences (±28.5) and cars.
   */
  const buildWobblyCountryMeadowGeo = (
    bx: number,
    bz: number,
    cx: number,
    cz: number
  ): THREE.BufferGeometry => {
    const half = BLOCK_SIZE * 0.5; // 29.0
    const innerHalf = 25.0;
    const segs = Math.round(BLOCK_SIZE / 2); // 29 segments of 2.0m per side
    const topOff = 0.045;
    const skirtOff = 0.010;
    const skirtOut = 0.22;

    const getShoulderWobble = (side: number, i: number): number => {
      if (i <= 0 || i >= segs) return 0;
      const taper = Math.min(1, Math.min(i, segs - i) / 2.2);
      const salt = 12301 + side * 409;
      const phase = ((hashCoords(seed, bx, bz, salt) & 0xffff) / 65535) * Math.PI * 2;
      const h0 = ((hashCoords(seed, bx, bz, salt + i * 29) & 0xffff) / 65535) * 2 - 1;
      const hPrev = ((hashCoords(seed, bx, bz, salt + (i - 1) * 29) & 0xffff) / 65535) * 2 - 1;
      const hNext = ((hashCoords(seed, bx, bz, salt + (i + 1) * 29) & 0xffff) / 65535) * 2 - 1;
      const smooth = h0 * 0.54 + (hPrev + hNext) * 0.23;
      const wave = Math.sin(i * 0.62 + phase) * 0.36;
      return THREE.MathUtils.clamp((0.28 + smooth * 0.55 + wave) * taper, -0.28, 0.88);
    };

    const outerPts: Array<[number, number]> = [];
    const skirtPts: Array<[number, number]> = [];
    const innerPts: Array<[number, number]> = [];

    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const z = -half + i * 2.0;
      const w = getShoulderWobble(0, i);
      outerPts.push([-(half + w), z]);
      skirtPts.push([-(half + w + skirtOut), z]);
      innerPts.push([-innerHalf, -innerHalf + t * innerHalf * 2]);
    }
    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const x = -half + i * 2.0;
      const w = getShoulderWobble(1, i);
      outerPts.push([x, half + w]);
      skirtPts.push([x, half + w + skirtOut]);
      innerPts.push([-innerHalf + t * innerHalf * 2, innerHalf]);
    }
    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const z = half - i * 2.0;
      const w = getShoulderWobble(2, i);
      outerPts.push([half + w, z]);
      skirtPts.push([half + w + skirtOut, z]);
      innerPts.push([innerHalf, innerHalf - t * innerHalf * 2]);
    }
    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const x = half - i * 2.0;
      const w = getShoulderWobble(3, i);
      outerPts.push([x, -(half + w)]);
      skirtPts.push([x, -(half + w + skirtOut)]);
      innerPts.push([innerHalf - t * innerHalf * 2, -innerHalf]);
    }

    const totalRing = outerPts.length;
    const ringVertCount = totalRing * 3;
    const vertCount = ringVertCount + 4;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const uvDiv = 14.0;

    const writeVert = (idx: number, lx: number, lz: number, yOff: number) => {
      const wx = cx + lx;
      const wz = cz + lz;
      const y = getCountryTerrainHeightAt(seed, wx, wz) + yOff;
      const [nx, ny, nz] = sampleCountryTerrainNormal(wx, wz);
      const p3 = idx * 3;
      positions[p3] = lx;
      positions[p3 + 1] = y;
      positions[p3 + 2] = lz;
      normals[p3] = nx;
      normals[p3 + 1] = ny;
      normals[p3 + 2] = nz;
      const p2 = idx * 2;
      uvs[p2] = wx / uvDiv;
      uvs[p2 + 1] = wz / uvDiv;
    };

    const outerBase = totalRing;
    const skirtBase = totalRing * 2;
    for (let i = 0; i < totalRing; i++) {
      writeVert(i, innerPts[i][0], innerPts[i][1], topOff);
      writeVert(outerBase + i, outerPts[i][0], outerPts[i][1], topOff);
      writeVert(skirtBase + i, skirtPts[i][0], skirtPts[i][1], skirtOff);
    }

    // Center meadow quad [-25, +25] at plateau + 0.045
    writeVert(ringVertCount, -innerHalf, -innerHalf, topOff);
    writeVert(ringVertCount + 1, -innerHalf, innerHalf, topOff);
    writeVert(ringVertCount + 2, innerHalf, innerHalf, topOff);
    writeVert(ringVertCount + 3, innerHalf, -innerHalf, topOff);

    const indices: number[] = [];
    for (let i = 0; i < totalRing; i++) {
      const j = (i + 1) % totalRing;
      const ia = i;
      const ib = j;
      const oa = outerBase + i;
      const ob = outerBase + j;
      const sa = skirtBase + i;
      const sb = skirtBase + j;

      // Flat/draped meadow top ring at terrain + 0.045
      indices.push(oa, ob, ib, oa, ib, ia);
      // Gentle sloped grass lip down to terrain + 0.002 above the dirt road
      indices.push(sa, sb, ob, sa, ob, oa);
    }
    indices.push(
      ringVertCount,
      ringVertCount + 1,
      ringVertCount + 2,
      ringVertCount,
      ringVertCount + 2,
      ringVertCount + 3
    );

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  };
  const treeTrunkOccluder = createClosedPrismOccluderTemplate(0.28, 0.36, 1.0, 6);
  const treeCanopyOccluder = createClosedPrismOccluderTemplate(0.75, 0.95, 1.0, 7);
  const cypressTreeOccluder = createClosedPrismOccluderTemplate(0.18, 0.96, 1.0, 7);
  const unitCylinderOccluder = createClosedPrismOccluderTemplate(1.0, 1.0, 1.0, 10);
  const haystackOccluder = createClosedPrismOccluderTemplate(0.45, 1.0, 1.0, 8);

  interface TreeShadowContext {
    casters: StaticShadowCaster[];
    cx: number;
    cz: number;
    rotSteps: number;
  }

  const pushMatrix = (
    arr: THREE.Matrix4[],
    px: number,
    py: number,
    pz: number,
    sx: number,
    sy: number,
    sz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    _instDummy.position.set(px, py, pz);
    _instDummy.rotation.set(rx, ry, rz);
    _instDummy.scale.set(sx, sy, sz);
    _instDummy.updateMatrix();
    arr.push(_instDummy.matrix.clone());
  };

  /**
   * Appends a multi-canopy organic deciduous or evergreen tree into instanced arrays
   * and pushes proportional trunk + canopy stencil shadow casters when shadowCtx is provided.
   */
  function pushDetailedTree(
    trunkMats: THREE.Matrix4[],
    leafPrimary: THREE.Matrix4[],
    leafAccent: THREE.Matrix4[],
    x: number,
    z: number,
    baseY: number,
    scale: number,
    rng: () => number,
    variant: 'oak' | 'cypress' | 'orchard' = 'oak',
    shadowCtx?: TreeShadowContext
  ) {
    if (variant === 'cypress') {
      const h = (4.6 + rng() * 1.4) * scale;
      pushMatrix(trunkMats, x, baseY + h * 0.25, z, 0.28 * scale, h * 0.5, 0.28 * scale);
      pushMatrix(leafPrimary, x, baseY + h * 0.55, z, 1.05 * scale, h * 0.42, 1.05 * scale, 0, rng() * 3, 0);
      pushMatrix(leafAccent, x, baseY + h * 0.82, z, 0.72 * scale, h * 0.34, 0.72 * scale, 0, rng() * 3, 0);
      if (shadowCtx) {
        pushStaticPrismCaster(
          shadowCtx.casters,
          cypressTreeOccluder,
          shadowCtx.cx,
          shadowCtx.cz,
          shadowCtx.rotSteps,
          x,
          baseY + h * 0.58,
          z,
          scale,
          h * 0.78,
          scale
        );
      }
      return;
    }

    const trunkH = (variant === 'orchard' ? 1.85 : 2.6 + rng() * 1.0) * scale;
    const rTrunk = (variant === 'orchard' ? 0.28 : 0.36) * scale;
    pushMatrix(trunkMats, x, baseY + trunkH * 0.5, z, rTrunk, trunkH, rTrunk, (rng() - 0.5) * 0.08, 0, (rng() - 0.5) * 0.08);
    // Two slight bough forks
    pushMatrix(trunkMats, x - 0.32 * scale, baseY + trunkH * 0.85, z + 0.12 * scale, rTrunk * 0.55, trunkH * 0.48, rTrunk * 0.55, 0.15, 0, 0.45);
    pushMatrix(trunkMats, x + 0.3 * scale, baseY + trunkH * 0.85, z - 0.14 * scale, rTrunk * 0.55, trunkH * 0.48, rTrunk * 0.55, -0.15, 0, -0.45);

    const crownR = (variant === 'orchard' ? 1.65 : 2.15 + rng() * 0.55) * scale;
    const cy = baseY + trunkH + crownR * 0.52;
    pushMatrix(leafPrimary, x, cy, z, crownR * 1.08, crownR * 0.82, crownR * 1.04, 0, rng() * 3.1, 0);
    pushMatrix(
      leafAccent,
      x + (0.65 + rng() * 0.35) * scale,
      cy - 0.25 * scale,
      z + (0.45 + rng() * 0.3) * scale,
      crownR * 0.72,
      crownR * 0.64,
      crownR * 0.74,
      0,
      rng() * 3.1,
      0
    );
    pushMatrix(
      leafPrimary,
      x - (0.62 + rng() * 0.35) * scale,
      cy - 0.18 * scale,
      z - (0.42 + rng() * 0.3) * scale,
      crownR * 0.74,
      crownR * 0.62,
      crownR * 0.7,
      0,
      rng() * 3.1,
      0
    );
    pushMatrix(
      leafAccent,
      x + (rng() - 0.5) * 0.5 * scale,
      cy + crownR * 0.54,
      z + (rng() - 0.5) * 0.5 * scale,
      crownR * 0.65,
      crownR * 0.52,
      crownR * 0.65,
      0,
      rng() * 3.1,
      0
    );

    if (shadowCtx) {
      const trunkS = rTrunk / 0.32;
      pushStaticPrismCaster(
        shadowCtx.casters,
        treeTrunkOccluder,
        shadowCtx.cx,
        shadowCtx.cz,
        shadowCtx.rotSteps,
        x,
        baseY + trunkH * 0.5,
        z,
        trunkS,
        trunkH,
        trunkS
      );
      pushStaticPrismCaster(
        shadowCtx.casters,
        treeCanopyOccluder,
        shadowCtx.cx,
        shadowCtx.cz,
        shadowCtx.rotSteps,
        x,
        cy,
        z,
        crownR,
        crownR * 1.45,
        crownR
      );
    }
  }

  /**
   * Builds a richly detailed 1930s detached house / cottage into bakeGroup.
   * Front door & porch face local +Z before applying `yaw`.
   */
  function appendDetailedHouse(
    bakeGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    colliders: CollisionBox[],
    staticCasters: StaticShadowCaster[],
    lightAnchors: LightAnchor[],
    cx: number,
    cz: number,
    rotSteps: number,
    lx: number,
    lz: number,
    yaw: number,
    baseY: number,
    opts: {
      width: number;
      depth: number;
      stories: 1 | 2;
      sidingMat: THREE.Material;
      roofMat: THREE.Material;
      shutterMat: THREE.Material;
      addDormer?: boolean;
      addFence?: boolean;
      addPorchLight?: boolean;
      rainSpouts?: RainSpoutPoint[];
      rainShelters?: RainShelterBox[];
      walkableInterior?: {
        bctx: MidtownHouseInteriorCtx;
        houseHash: number;
        hasBackDoor?: boolean;
      };
      rng: () => number;
    }
  ) {
    const {
      width,
      depth,
      stories,
      sidingMat,
      roofMat,
      shutterMat,
      addDormer,
      addFence,
      addPorchLight,
      rainSpouts,
      rainShelters,
      walkableInterior,
      rng,
    } = opts;
    const hGroup = new THREE.Group();
    hGroup.position.set(lx, baseY, lz);
    hGroup.rotation.y = yaw;

    const addPart = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0,
      uvRef = 8
    ) => {
      pushBakedBox(hGroup, bw, bh, bd, px, py, pz, mat, uvRef, rx, ry, rz);
    };

    const foundH = 0.65;
    const wallH = stories === 2 ? 5.6 : 3.35;
    const roofH = stories === 2 ? 2.65 : 2.35;
    const roofBaseY = foundH + wallH;

    const porchW = Math.min(width - 0.8, 5.4);
    const porchD = 2.02;
    const porchStartZ = depth * 0.5 + 0.14; // strictly outside stone foundation (depth*0.5 + 0.12) -> zero coplanar overlap!
    const porchZ = porchStartZ + porchD * 0.5;
    const porchFrontZ = porchStartZ + porchD;

    // 1. Stone foundation plinth + water-table ledge
    addPart(width + 0.24, foundH, depth + 0.24, 0, foundH * 0.5, 0, stoneWallMat, 0, 0, 0, 6);
    if (!walkableInterior) {
      addPart(width + 0.34, 0.12, depth + 0.34, 0, foundH + 0.04, 0, mats.limestone);
    }

    // 2. Main house body (pierced + furnished for walkable midtown houses, solid box for country cottages)
    let shellRes: ReturnType<typeof buildWalkableMidtownHouse> | null = null;
    if (walkableInterior) {
      shellRes = buildWalkableMidtownHouse(walkableInterior.bctx, {
        lx,
        lz,
        yaw,
        baseY,
        width,
        depth,
        foundH,
        wallH,
        stories,
        sidingMat,
        whiteTrimMat,
        shutterMat,
        brickMat: brickChimneyMat,
        porchW,
        porchD,
        porchStartZ,
        houseHash: walkableInterior.houseHash,
        hasBackDoor: walkableInterior.hasBackDoor ?? true,
      });
    } else {
      addPart(width, wallH, depth, 0, foundH + wallH * 0.5, 0, sidingMat, 0, 0, 0, 4);
      if (stories === 2) {
        // Mid-story belt course trim (projects cleanly proud of corner pilasters at +0.08 -> zero coplanar!)
        addPart(width + 0.22, 0.14, depth + 0.22, 0, foundH + 2.85, 0, whiteTrimMat);
      }
    }

    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        // Inset pilaster height by 0.04 so top/bottom never coplanar with main wall inside cornice/ledge;
        // on walkable pierced houses keep pilaster strictly clear of interior wall inner face (half - 0.16)!
        const pilSize = walkableInterior ? 0.20 : 0.24;
        const pilOff = walkableInterior ? 0.01 : 0.04;
        addPart(pilSize, wallH - 0.04, pilSize, sx * (width * 0.5 - pilOff), foundH + wallH * 0.5, sz * (depth * 0.5 - pilOff), whiteTrimMat);
      }
    }
    // Roof cornice fascia
    addPart(width + 0.55, 0.16, depth + 0.55, 0, roofBaseY + 0.05, 0, whiteTrimMat);

    // 3. True triangular gable prism roof (overhanging eaves) + ridge cap
    const gableWallGeo = createGablePrismGeometry(width, roofH - 0.1, depth);
    tmpGeos.push(gableWallGeo);
    const gableWall = new THREE.Mesh(gableWallGeo, sidingMat);
    gableWall.position.set(0, roofBaseY, 0);
    hGroup.add(gableWall);

    const slopeLen = Math.hypot(width * 0.5 + 0.45, roofH + 0.22);
    const slopeAng = Math.atan2(roofH + 0.22, width * 0.5 + 0.45);
    for (const side of [-1, 1] as const) {
      addPart(
        slopeLen,
        0.18,
        side > 0 ? depth + 0.72 : depth + 0.70,
        side * (width * 0.25 + 0.16),
        roofBaseY + roofH * 0.5 + 0.08,
        0,
        roofMat,
        0,
        0,
        -side * slopeAng,
        4
      );
    }
    // Roof ridge beam
    addPart(0.26, 0.22, depth + 0.76, 0, roofBaseY + roofH + 0.18, 0, whiteTrimMat);

    // 4. Optional front roof dormer with lit window
    if (addDormer) {
      const dmX = rng() > 0.5 ? -width * 0.18 : width * 0.18;
      const dmY = roofBaseY + roofH * 0.36;
      const dmZ = depth * 0.28;
      addPart(1.85, 1.35, 1.9, dmX, dmY, dmZ, sidingMat, 0, 0, 0, 4);
      addPart(2.15, 0.14, 2.2, dmX, dmY + 0.72, dmZ + 0.05, roofMat, 0, 0, 0, 4);
      addPart(1.1, 0.92, 0.08, dmX, dmY + 0.02, dmZ + 0.97, whiteTrimMat);
      addPart(0.92, 0.76, 0.06, dmX, dmY + 0.02, dmZ + 1.02, mats.windowWarmLit);
    }

    // 5. Brick chimney with corbeled cap & terracotta flue pots (aligned to exterior fireplace wall when walkable!)
    const chimX = shellRes ? shellRes.chimX : (rng() > 0.5 ? 1 : -1) * (width * 0.32);
    const chimZ = shellRes ? shellRes.chimZ : -depth * 0.15;
    const chimTopY = roofBaseY + roofH + 1.05;
    const chimBaseY = foundH + 0.15;
    const chimH = chimTopY - chimBaseY;
    addPart(0.92, chimH, 0.92, chimX, chimBaseY + chimH * 0.5, chimZ, brickChimneyMat);
    addPart(1.12, 0.2, 1.12, chimX, chimTopY + 0.08, chimZ, mats.limestone);
    addPart(0.28, 0.38, 0.28, chimX - 0.18, chimTopY + 0.32, chimZ, mats.terracotta);
    addPart(0.28, 0.38, 0.28, chimX + 0.18, chimTopY + 0.32, chimZ, mats.terracotta);

    // 6. Covered Front Porch (+Z side) with steps, columns, railings, sloped roof & front door
    // Porch deck & base skirt (stacked cleanly without overlapping the stone foundation, water-table ledge, or doorway threshold!)
    if (walkableInterior) {
      const porchBaseH = foundH - 0.06;
      addPart(porchW, porchBaseH, porchD, 0, porchBaseH * 0.5, porchZ, mats.weatheredWood);
      // Porch trim deck cap starts strictly at porchStartZ (halfD + 0.14) -> zero overlap with threshold or foundation!
      addPart(porchW + 0.16, 0.066, porchD + 0.06, 0, foundH - 0.027, porchZ + 0.03, whiteTrimMat);
    } else {
      addPart(porchW, foundH, porchD, 0, foundH * 0.5, porchZ, mats.weatheredWood);
      addPart(porchW + 0.16, 0.1, porchD + 0.10, 0, foundH + 0.04, porchZ + 0.02, whiteTrimMat);
    }
    // Front entry steps (non-overlapping depth & subtly stepped width -> zero side/back coplanars!)
    for (let st = 0; st < 3; st++) {
      const stepH = (foundH / 3) * (3 - st);
      addPart(
        1.86 - st * 0.02,
        stepH,
        0.35,
        0,
        stepH * 0.5 + 0.002 * st,
        porchFrontZ + 0.20 + st * 0.36,
        mats.limestone
      );
    }
    // Porch posts & railings (leaving central 1.85m gap for steps)
    const postH = 2.45;
    for (const px of [-porchW * 0.46, -0.98, 0.98, porchW * 0.46]) {
      addPart(0.16, postH, 0.16, px, foundH + postH * 0.5 + 0.01, porchFrontZ - 0.14, whiteTrimMat);
    }
    const sideRailLen = Math.max(0.4, porchW * 0.46 - 1.02);
    for (const sgn of [-1, 1] as const) {
      const rx = sgn * (1.0 + sideRailLen * 0.5);
      addPart(sideRailLen, 0.09, 0.12, rx, foundH + 0.82, porchFrontZ - 0.14, whiteTrimMat);
      addPart(sideRailLen, 0.08, 0.1, rx, foundH + 0.2, porchFrontZ - 0.14, whiteTrimMat);
      // Side rail stops cleanly before front post (no corner coplanar with front rail!)
      addPart(0.12, 0.09, porchD - 0.34, sgn * (porchW * 0.46), foundH + 0.81, porchZ - 0.09, whiteTrimMat);
    }
    // Sloped porch roof
    addPart(porchW + 0.46, 0.16, porchD + 0.52, 0, foundH + postH + 0.18, porchZ, roofMat, 0.18, 0, 0);
    addPart(porchW + 0.3, 0.16, 0.14, 0, foundH + postH + 0.04, porchFrontZ - 0.06, whiteTrimMat);
    if (rainSpouts) {
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const porchRoofCornerY = baseY + foundH + postH + 0.02;
      const porchCornerZ = porchFrontZ + 0.22;
      for (const sgn of [-1, 1] as const) {
        const pxLocal = sgn * (porchW * 0.5 + 0.22);
        const rx = lx + pxLocal * cosY + porchCornerZ * sinY;
        const rz = lz - pxLocal * sinY + porchCornerZ * cosY;
        const ox = sgn * 0.65 * cosY + sinY;
        const oz = -sgn * 0.65 * sinY + cosY;
        pushRainSpout(rainSpouts, cx, cz, rotSteps, rx, porchRoofCornerY, rz, baseY, ox, oz, 'porch');
      }
      pushRectCornerSpouts(
        rainSpouts,
        cx,
        cz,
        rotSteps,
        lx,
        lz,
        width * 0.5 + 0.28,
        depth * 0.5 + 0.28,
        baseY + roofBaseY - 0.02,
        baseY,
        'building',
        yaw
      );
    }
    if (rainShelters) {
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const pHalfW = porchW * 0.5 + 0.22;
      const pHalfD = porchD * 0.5 + 0.24;
      const pCx = lx + porchZ * sinY;
      const pCz = lz + porchZ * cosY;
      const extX = Math.abs(cosY) * pHalfW + Math.abs(sinY) * pHalfD;
      const extZ = Math.abs(sinY) * pHalfW + Math.abs(cosY) * pHalfD;
      pushRainShelterBox(
        rainShelters,
        cx,
        cz,
        rotSteps,
        pCx,
        pCz,
        extX,
        extZ,
        baseY - 0.5,
        baseY + foundH + postH + 0.45
      );
      if (walkableInterior) {
        const hExtX = Math.abs(cosY) * (width * 0.5 + 0.25) + Math.abs(sinY) * (depth * 0.5 + 0.25);
        const hExtZ = Math.abs(sinY) * (width * 0.5 + 0.25) + Math.abs(cosY) * (depth * 0.5 + 0.25);
        pushRainShelterBox(
          rainShelters,
          cx,
          cz,
          rotSteps,
          lx,
          lz,
          hExtX,
          hExtZ,
          baseY - 0.5,
          baseY + roofBaseY + roofH
        );
      }
    }

    if (!walkableInterior) {
      // Paneled front door + trim + warm transom + glowing porch lamp (strictly stacked Z depths!)
      addPart(1.28, 2.24, 0.08, 0, foundH + 1.13, depth * 0.5 + 0.045, whiteTrimMat);
      addPart(1.04, 2.08, 0.06, 0, foundH + 1.09, depth * 0.5 + 0.09, mats.mahoganyWood);
      addPart(0.96, 0.32, 0.06, 0, foundH + 2.38, depth * 0.5 + 0.09, mats.windowWarmLit);
      // Brass porch lantern
      addPart(0.16, 0.26, 0.16, 0.88, foundH + 1.95, depth * 0.5 + 0.16, mats.windowWarmLit);
    }
    if (addPorchLight) {
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const plx = lx + sinY * (depth * 0.5 + 1.4);
      const plz = lz + cosY * (depth * 0.5 + 1.4);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        plx,
        baseY + foundH + 2.2,
        plz,
        0xffc87a,
        6.5,
        14,
        1.7,
        rng() * Math.PI * 2,
        false
      );
    }

    if (!walkableInterior) {
      // 7. Framed multi-pane windows with shutters, sills & mullions on all 4 facades
      // Strictly stacked outward in +Z so zero front OR back planes are coplanar!
      const addWindow = (wx: number, wy: number, wz: number, wRotY: number, isLit: boolean) => {
        const gWin = new THREE.Group();
        gWin.position.set(wx, wy, wz);
        gWin.rotation.y = wRotY;
        const pushW = (bw: number, bh: number, bd: number, px: number, py: number, pz: number, mat: THREE.Material) => {
          const g = new THREE.BoxGeometry(bw, bh, bd);
          tmpGeos.push(g);
          const m = new THREE.Mesh(g, mat);
          m.position.set(px, py, pz);
          gWin.add(m);
        };
        // Outer white frame & sill (strictly proud of wall face at z=0, sill seated cleanly beneath frame)
        pushW(1.18, 1.44, 0.06, 0, 0, 0.032, whiteTrimMat);
        pushW(1.32, 0.12, 0.16, 0, -0.785, 0.092, mats.limestone);
        // Glass pane + offset cross mullions (non-overlapping back & front planes!)
        pushW(0.96, 1.22, 0.04, 0, 0, 0.064, isLit ? mats.windowWarmLit : mats.windowDark);
        pushW(0.06, 1.22, 0.03, 0, 0, 0.088, whiteTrimMat);
        pushW(0.96, 0.06, 0.03, 0, 0.05, 0.104, whiteTrimMat);
        // Decorative louvered shutters flanking window
        pushW(0.36, 1.38, 0.06, -0.78, 0, 0.035, shutterMat);
        pushW(0.36, 1.38, 0.06, 0.78, 0, 0.035, shutterMat);
        hGroup.add(gWin);
      };

      const frontWinX = Math.max(2.1, width * 0.32);
      // Ground floor front windows
      addWindow(-frontWinX, foundH + 1.48, depth * 0.5, 0, rng() > 0.35);
      addWindow(frontWinX, foundH + 1.48, depth * 0.5, 0, rng() > 0.35);
      // Back windows
      addWindow(-frontWinX * 0.85, foundH + 1.48, -depth * 0.5, Math.PI, rng() > 0.45);
      addWindow(frontWinX * 0.85, foundH + 1.48, -depth * 0.5, Math.PI, rng() > 0.45);
      // Side windows
      addWindow(-width * 0.5, foundH + 1.48, 0, -Math.PI / 2, rng() > 0.45);
      addWindow(width * 0.5, foundH + 1.48, 0, Math.PI / 2, rng() > 0.45);

      if (stories === 2) {
        addWindow(-frontWinX, foundH + 4.2, depth * 0.5, 0, rng() > 0.4);
        addWindow(0, foundH + 4.2, depth * 0.5, 0, rng() > 0.5);
        addWindow(frontWinX, foundH + 4.2, depth * 0.5, 0, rng() > 0.4);
        addWindow(-width * 0.5, foundH + 4.2, 0, -Math.PI / 2, rng() > 0.5);
        addWindow(width * 0.5, foundH + 4.2, 0, Math.PI / 2, rng() > 0.5);
      }
    }

    // 8. Front flowerbed boxes (strictly in front of porch flanking entry steps -> zero porch/step overlap!)
    const flowerX = Math.max(1.85, porchW * 0.5 - 0.55);
    const flowerZ = porchFrontZ + 0.36;
    for (const sgn of [-1, 1] as const) {
      addPart(1.4, 0.3, 0.48, sgn * flowerX, 0.16, flowerZ, brickChimneyMat);
      addPart(1.26, 0.24, 0.34, sgn * flowerX, 0.38, flowerZ, hedgeMat);
      addPart(0.32, 0.16, 0.26, sgn * flowerX - 0.28, 0.52, flowerZ, flowerRedMat);
      addPart(0.32, 0.16, 0.26, sgn * flowerX + 0.28, 0.52, flowerZ, flowerGoldMat);
    }
    // Front walkway slab starting strictly past the bottom front porch step (zero overlap!)
    addPart(1.45, 0.04, 3.8, 0, 0.025, porchFrontZ + 1.12 + 1.9, mats.sidewalk);

    if (addFence) {
      const fz = depth * 0.5 + porchD + 4.4;
      const halfSpan = width * 0.5 + 1.4;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const isFencePtClear = (fxLocal: number, fzLocal: number): boolean => {
        const blkX = lx + fxLocal * cosY + fzLocal * sinY;
        const blkZ = lz - fxLocal * sinY + fzLocal * cosY;
        const [wx, wz] = localToWorldXZ(blkX, blkZ, cx, cz, rotSteps);
        return !isPointInWestRailClearance(wx, wz, 0.45);
      };
      for (const sgn of [-1, 1] as const) {
        const segLen = Math.max(1.2, halfSpan - 1.0);
        const mx = sgn * (1.0 + segLen * 0.5);
        const endA = sgn * 1.0;
        const endB = sgn * (1.0 + segLen);
        if (!isFencePtClear(mx, fz) || !isFencePtClear(endA, fz) || !isFencePtClear(endB, fz)) {
          continue;
        }
        addPart(segLen, 0.08, 0.07, mx, 0.72, fz, whiteTrimMat);
        addPart(segLen, 0.08, 0.07, mx, 0.28, fz, whiteTrimMat);
        const pickets = Math.max(4, Math.floor(segLen / 0.38));
        for (let p = 0; p <= pickets; p++) {
          const px = sgn * (1.0 + (p / pickets) * segLen);
          addPart(0.08, 0.88, 0.05, px, 0.44, fz, whiteTrimMat);
        }
        const fBlkX = lx + mx * cosY + fz * sinY;
        const fBlkZ = lz - mx * sinY + fz * cosY;
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, fBlkX, baseY + 0.44, fBlkZ, segLen, 0.88, 0.08, 0, yaw, 0);
      }
    }

    bakeGroup.add(hGroup);

    // Collision box & shadow casters (rotated into block space)
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const pushHouseCaster = (
      hx: number,
      hy: number,
      hz: number,
      bw: number,
      bh: number,
      bd: number,
      rx = 0
    ) => {
      const blkX = lx + hx * cosY + hz * sinY;
      const blkZ = lz - hx * sinY + hz * cosY;
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, blkX, baseY + hy, blkZ, bw, bh, bd, rx, yaw, 0);
    };

    if (!walkableInterior) {
      const isTurned = Math.abs(Math.sin(yaw)) > 0.7;
      const hw = isTurned ? depth * 0.5 + 0.9 : width * 0.5 + 0.2;
      const hd = isTurned ? width * 0.5 + 0.2 : depth * 0.5 + 0.9;
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, lx, lz, hw, hd, baseY + roofBaseY + roofH, baseY - 0.2)
      );
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        rotSteps,
        lx,
        baseY + foundH + wallH * 0.5,
        lz,
        width,
        wallH + foundH,
        depth,
        0,
        yaw,
        0
      );
    } else {
      // Watertight attic ceiling & foundation plinth shadow casters (prevents moonlight leaking through gable roof!)
      pushHouseCaster(0, roofBaseY + 0.14, 0, width + 0.45, 0.24, depth + 0.45);
      pushHouseCaster(0, foundH * 0.5, 0, width + 0.24, foundH, depth + 0.24);
    }

    // Chimney shadow caster
    pushHouseCaster(chimX, chimBaseY + chimH * 0.5, chimZ, 0.92, chimH, 0.92);

    // Front porch deck, posts, railings, and sloped roof shadow casters
    pushHouseCaster(0, foundH * 0.5, porchZ, porchW, foundH, porchD);
    pushHouseCaster(0, foundH + postH + 0.18, porchZ, porchW + 0.46, 0.18, porchD + 0.52, 0.18);
    for (const px of [-porchW * 0.46, -0.98, 0.98, porchW * 0.46]) {
      pushHouseCaster(px, foundH + postH * 0.5 + 0.01, porchFrontZ - 0.14, 0.16, postH, 0.16);
    }
    for (const sgn of [-1, 1] as const) {
      const rx = sgn * (1.0 + sideRailLen * 0.5);
      pushHouseCaster(rx, foundH + 0.82, porchFrontZ - 0.14, sideRailLen, 0.1, 0.12);
      pushHouseCaster(sgn * (porchW * 0.46), foundH + 0.81, porchZ - 0.09, 0.12, 0.1, porchD - 0.34);
    }

    // Front flowerbed garden planters & foliage shadow casters
    for (const sgn of [-1, 1] as const) {
      pushHouseCaster(sgn * flowerX, 0.28, flowerZ, 1.4, 0.54, 0.48);
    }
  }

  /**
   * 1. MIDTOWN: Detailed Small House Developments (`small_house`)
   */
  function buildSmallHouseBlock(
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

    const hotelInteriorGroup = new THREE.Group();
    hotelInteriorGroup.visible = false;
    blockGroup.add(hotelInteriorGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainSpouts: RainSpoutPoint[] = [];
    const rainShelters: RainShelterBox[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };
    const staticCasters: StaticShadowCaster[] = [];
    const interiorCasters: StaticShadowCaster[] = [];
    const mhFloors: HotelFloorSlab[] = [];
    const mhStairs: HotelStairFlight[] = [];
    const interiorLightSpecs: MidtownHouseLightSpec[] = [];
    const parkedCars: TrafficVehicleObstacle[] = [];

    const rotSteps = getLowriseRotSteps(seed, bx, bz);
    const localRotGroup = new THREE.Group();
    localRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    surfaceGroup.add(localRotGroup);

    const localIntRotGroup = new THREE.Group();
    localIntRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    hotelInteriorGroup.add(localIntRotGroup);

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
      pushSubwaySurfaceCasters(staticCasters, cx, cz, rotSteps);
    } else if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      localRotGroup.add(street);
      const sw = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sw.position.y = 0.07;
      sw.receiveShadow = true;
      localRotGroup.add(sw);
    }

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const intGroup = new THREE.Group();
    const tmpIntGeos: THREE.BufferGeometry[] = [];
    const mhBctx: MidtownHouseInteriorCtx = {
      cx,
      cz,
      rotSteps,
      mats,
      imats: midtownImats,
      extGroup: bakeGroup,
      tmpExtGeos: tmpGeos,
      intGroup,
      tmpIntGeos,
      colliders,
      staticCasters,
      interiorCasters,
      floors: mhFloors,
      stairs: mhStairs,
      lightSpecs: interiorLightSpecs,
      pushStaticBoxCaster,
      deferredInteriorSteps: [],
      deferredIntParent: localIntRotGroup,
    };
    const deferredInteriorSteps = mhBctx.deferredInteriorSteps!;
    const addBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      pushBakedBox(bakeGroup, bw, bh, bd, px, py, pz, mat, 16);
    };

    // Residential lawn pad inside sidewalk rim (leave subway kiosk corner clear)
    if (hasSubway || hasSouthSubwayEntry) {
      addBox(24.0, 0.06, 51.0, -13.5, 0.16, 0, lawnMat);
      addBox(27.0, 0.06, 28.0, 12.0, 0.16, 11.5, lawnMat);
    } else {
      addBox(51.0, 0.06, 51.0, 0, 0.16, 0, lawnMat);
    }

    // Central garden hedgerow divider + concrete driveways
    addBox(48.0, 0.95, 0.85, 0, 0.64, 0, hedgeMat);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 24.0, 0.45, 1.15, 0.1));

    const trunkMats: THREE.Matrix4[] = [];
    const leafPrimary: THREE.Matrix4[] = [];
    const leafAccent: THREE.Matrix4[] = [];

    const hasMono = isYellowMonorailBlock(bx, bz);
    const lots: Array<{ x: number; z: number; yaw: number }> = [
      { x: -16.5, z: 14.5, yaw: 0 },
      { x: 0.0, z: 14.5, yaw: 0 },
      { x: 16.5, z: 14.5, yaw: 0 },
      { x: -16.5, z: -14.5, yaw: Math.PI },
      { x: 0.0, z: -14.5, yaw: Math.PI },
      { x: 16.5, z: -14.5, yaw: Math.PI },
    ];

    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i];
      if ((hasSubway || hasSouthSubwayEntry) && lot.x > 4 && lot.z < 0) continue;
      if (hasMono) {
        const [wx, wz] = localToWorldXZ(lot.x, lot.z, cx, cz, rotSteps);
        if (isNearMonorailColumnFoot(seed, wx, wz, 7.5)) continue;
      }

      const w = 8.4 + rng() * 2.2;
      const d = 7.4 + rng() * 1.4;
      const stories: 1 | 2 = rng() > 0.42 ? 2 : 1;
      const sidingMat = houseSidings[Math.floor(rng() * houseSidings.length)];
      const roofMat = roofShingles[Math.floor(rng() * roofShingles.length)];
      const shutterMat = shutterMats[Math.floor(rng() * shutterMats.length)];
      const houseHash = hashCoords(seed, bx * 19 + i, bz * 23 + (lot.z > 0 ? 1 : 0), 613);

      appendDetailedHouse(
        bakeGroup,
        tmpGeos,
        colliders,
        staticCasters,
        lightAnchors,
        cx,
        cz,
        rotSteps,
        lot.x,
        lot.z,
        lot.yaw,
        0.19,
        {
          width: w,
          depth: d,
          stories,
          sidingMat,
          roofMat,
          shutterMat,
          addDormer: stories === 1 || rng() > 0.4,
          addFence: rng() > 0.25,
          addPorchLight: i % 2 === 0,
          rainSpouts,
          rainShelters,
          walkableInterior: {
            bctx: mhBctx,
            houseHash,
            hasBackDoor: true,
          },
          rng,
        }
      );

      // Paved driveway strip beside house + backyard timber shed
      const driveX = lot.x + (lot.yaw === 0 ? w * 0.5 + 1.55 : -(w * 0.5 + 1.55));
      if (Math.abs(driveX) < 23.5) {
        addBox(2.35, 0.05, 13.0, driveX, 0.18, lot.z + (lot.yaw === 0 ? 5.2 : -5.2), mats.sidewalk);
      }
      if (rng() > 0.45) {
        const shedZ = lot.z + (lot.yaw === 0 ? -7.8 : 7.8);
        addBox(2.6, 2.2, 2.2, lot.x - 3.2, 1.28, shedZ, mats.weatheredWood);
        addBox(2.9, 0.18, 2.5, lot.x - 3.2, 2.42, shedZ, roofMat);
      }

      // Front yard shade tree beside walkway
      const treeX = lot.x + (lot.x < 0 ? -5.8 : 5.8);
      const treeZ = lot.z + (lot.yaw === 0 ? 7.6 : -7.6);
      if (Math.abs(treeX) < 23.8) {
        pushDetailedTree(trunkMats, leafPrimary, leafAccent, treeX, treeZ, 0.18, 0.88 + rng() * 0.24, rng, 'oak', {
          casters: staticCasters,
          cx,
          cz,
          rotSteps,
        });
      }
    }

    // Side-yard boundary hedges & trees (keep foliage canopies clear of West Rail tracks & siding platforms)
    for (const tz of [-7.0, 7.0]) {
      for (const tx of [-23.2, 23.2]) {
        const [wx, wz] = localToWorldXZ(tx, tz, cx, cz, rotSteps);
        if (isPointInWestRailClearance(wx, wz, 3.6)) continue;
        pushDetailedTree(trunkMats, leafPrimary, leafAccent, tx, tz, 0.18, 0.92, rng, 'oak', {
          casters: staticCasters,
          cx,
          cz,
          rotSteps,
        });
      }
    }

    // Streetlamps & curbside parked vintage cars
    for (const [lx, lz] of [
      [-18.0, 27.6],
      [18.0, 27.6],
      [-18.0, -27.6],
      [18.0, -27.6],
    ] as const) {
      if ((hasSubway || hasSouthSubwayEntry) && lx > 4 && lz < -18) continue;
      const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
      if (isPointInStreetcarClearance(wx, wz, 0.7) || isPointInWestRailClearance(wx, wz, 0.85)) continue;
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      localRotGroup.add(lamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lx, 2.94, lz);
      if (lx < 0) {
        pushLightAnchor(lightAnchors, cx, cz, rotSteps, lx, 5.64, lz, 0xffbe6b, 14, 24, 1.7, rng() * 6.28, false);
      }
    }

    // Park 1-2 vintage cars on sidewalk bays clear of streetcars & West Rail
    for (const [carX, carZ, carRotY] of [
      [-9.5, 27.4, Math.PI / 2],
      [8.5, -27.4, -Math.PI / 2],
    ] as const) {
      if ((hasSubway || hasSouthSubwayEntry) && carZ < -18 && carX > 4) continue;
      if (rng() > 0.65) continue;
      const [wx, wz] = localToWorldXZ(carX, carZ, cx, cz, rotSteps);
      if (isPointInStreetcarClearance(wx, wz, 1.5) || isPointInWestRailClearance(wx, wz, 1.8)) continue;
      const car = buildVintageCar(mats, false, Math.abs(bx * 3 + bz));
      car.position.set(carX, 0.14, carZ);
      car.rotation.y = carRotY;
      localRotGroup.add(car);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, carX, carZ, 2.25, 1.05, 1.9, 0.1));
      pushVintageCarCasters(staticCasters, cx, cz, rotSteps, carX, carZ, carRotY);
      const fwd = localDirToWorld(Math.sin(carRotY), 0, Math.cos(carRotY), rotSteps);
      parkedCars.push({
        id: `${key}_car_${carX}`,
        kind: 'car',
        x: wx,
        z: wz,
        fwdX: fwd.x,
        fwdZ: fwd.z,
        halfLen: 2.25,
        halfWidth: 1.0,
        speedMps: 0,
        priority: 0,
      });
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      localRotGroup.add(mesh);
    }

    const bakedIntParts = bakeGroupToParts(intGroup, (g) => g);
    for (let i = 0; i < tmpIntGeos.length; i++) tmpIntGeos[i].dispose();
    for (let i = 0; i < bakedIntParts.length; i++) {
      const mesh = new THREE.Mesh(bakedIntParts[i].geo, bakedIntParts[i].mat);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      localIntRotGroup.add(mesh);
    }

    if (trunkMats.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(unitCylGeo, barkMat, trunkMats));
    if (leafPrimary.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageOakMat, leafPrimary));
    if (leafAccent.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageLightMat, leafAccent));

    flushWindowBatch(localRotGroup, windowBatch);

    // 1 Midtown resident strolling along front sidewalk (clear of houses, trees, cars, and subway stairwell)
    const rawSmallHouseSpots = [
      { x: 3.5, z: 26.2, y: 0.14, rotY: 0.35 + rng() * 0.9, withLetter: false },
      { x: -3.5, z: -26.2, y: 0.14, rotY: -2.4 + rng() * 0.9, withLetter: false },
      { x: 13.5, z: 26.2, y: 0.14, rotY: -0.55 + rng() * 0.8, withLetter: false },
      { x: -13.5, z: -26.2, y: 0.14, rotY: 2.3 + rng() * 0.8, withLetter: false },
      { x: -23.5, z: 25.8, y: 0.14, rotY: 0.8 + rng() * 0.7, withLetter: false },
    ].filter((spot) => {
      if ((hasSubway || hasSouthSubwayEntry) && spot.x > 4 && spot.z < -16) return false;
      if (hasSouthSubwayEntry) {
        const [wlx, wlz] = localToWorldXZ(spot.x, spot.z, 0, 0, rotSteps);
        if (wlx >= 6.8 && wlx <= 19.6 && wlz >= -25.4 && wlz <= -19.4) return false;
      }
      return true;
    });
    if (rawSmallHouseSpots.length > 0) {
      const start = Math.abs(hashCoords(seed, bx, bz, 839)) % rawSmallHouseSpots.length;
      const ordered = [...rawSmallHouseSpots.slice(start), ...rawSmallHouseSpots.slice(0, start)];
      placeStreetCrowdAndLetters(
        localRotGroup,
        ordered,
        bx,
        bz,
        cx,
        cz,
        rotSteps,
        key,
        'Midtown Bungalow Terrace',
        rng,
        artifacts,
        lightAnchors,
        staticCasters,
        { zone: 'midtown', maxCount: 1, colliders, colliderPad: 0.7 }
      );
    }

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const mhInteriorLights: ConeLightData[] = [];
    const mhInterior: HotelInteriorZone = {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      minX: -26.0,
      maxX: 26.0,
      minZ: -25.0,
      maxZ: 25.0,
      ceilY: 11.0,
      floors: mhFloors,
      stairs: mhStairs,
      isVisible: false,
      doorOpenAmount: 1,
      interiorOccluders: [],
      interiorLights: mhInteriorLights,
    };

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, hasSubway ? -14 : -1, cz - 38),
      new THREE.Vector3(cx + 38, 16, cz + 38)
    );

    const record: CityBlockRecord = {
      key,
      bx,
      bz,
      kind: 'small_house',
      name: 'Midtown Bungalow Terrace',
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      hotelInteriorGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      hotelInterior: mhInterior,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      undergroundOccluders: undergroundOccluders.length > 0 ? undergroundOccluders : undefined,
      parkedCars: parkedCars.length > 0 ? parkedCars : undefined,
      rainSpouts,
      rainShelters,
      lightAnchors,
      deferredInteriorSteps,
    };

    deferredInteriorSteps.push(() => {
      const interiorShadow = finalizeBlockShadowMesh(interiorCasters, 22);
      interiorShadow.mesh.visible = mhInterior.isVisible;
      record.hotelInteriorShadowMesh = interiorShadow.mesh;
      const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
      mhInterior.interiorOccluders = interiorOccs;
      const lightOccPool: StaticOccluderRecord[] = [...surfaceOccluders, ...interiorOccs];
      const LIGHTS_PER_STEP = 4;
      for (let start = 0; start < interiorLightSpecs.length; start += LIGHTS_PER_STEP) {
        const end = Math.min(interiorLightSpecs.length, start + LIGHTS_PER_STEP);
        deferredInteriorSteps.push(() => {
          bakeMidtownHouseInteriorLightRange(
            key,
            cx,
            cz,
            rotSteps,
            interiorLightSpecs,
            lightOccPool,
            start,
            end,
            mhInteriorLights
          );
        });
      }
    });

    return record;
  }

  /**
   * 2. MIDTOWN: Less-Grand Detailed Neighborhood Park Blocks (`park`, replaces Plazas in Midtown)
   */
  function buildParkBlock(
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

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    const rotSteps = getLowriseRotSteps(seed, bx, bz);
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
      pushSubwaySurfaceCasters(staticCasters, cx, cz, rotSteps);
    } else if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      localRotGroup.add(street);
      const sw = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sw.position.y = 0.07;
      sw.receiveShadow = true;
      localRotGroup.add(sw);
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
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 14);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.y = ry;
      bakeGroup.add(m);
    };
    const addCyl = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const g = new THREE.CylinderGeometry(rt, rb, h, segs);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      bakeGroup.add(m);
    };

    // Manicured neighborhood lawn + stone edge coping (leave subway cutout clear)
    if (hasSubway || hasSouthSubwayEntry) {
      addBox(24.0, 0.08, 49.0, -12.5, 0.17, 0, lawnMat);
      addBox(26.0, 0.08, 28.0, 11.5, 0.17, 10.5, lawnMat);
    } else {
      addBox(49.0, 0.08, 49.0, 0, 0.17, 0, lawnMat);
    }

    // Low perimeter limestone curbing with 4 open pathway entrances
    for (const sgn of [-1, 1] as const) {
      for (const seg of [-15.5, 15.5]) {
        if ((hasSubway || hasSouthSubwayEntry) && sgn === -1 && seg > 0) continue;
        addBox(14.5, 0.32, 0.44, seg, 0.3, sgn * 24.5, mats.limestone);
        addBox(0.44, 0.32, 14.5, sgn * 24.5, 0.3, seg, mats.limestone);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, seg, 0.3, sgn * 24.5, 14.5, 0.32, 0.44);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sgn * 24.5, 0.3, seg, 0.44, 0.32, 14.5);
      }
      // Corner stone entrance piers with warm globe lamps
      for (const cornerX of [-24.5, 24.5]) {
        if ((hasSubway || hasSouthSubwayEntry) && cornerX > 0 && sgn < 0) continue;
        addBox(0.85, 1.35, 0.85, cornerX, 0.82, sgn * 24.5, mats.limestone);
        addBox(0.98, 0.14, 0.98, cornerX, 1.54, sgn * 24.5, mats.romanTravertine);
        addCyl(0.22, 0.22, 0.32, 8, cornerX, 1.78, sgn * 24.5, mats.windowWarmLit);
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, cornerX, sgn * 24.5, 0.48, 0.48, 1.9, 0.1));
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, cornerX, 0.95, sgn * 24.5, 0.92, 1.65, 0.92);
      }
    }

    // Intersecting warm gravel park footpaths + central circular gravel court
    addBox(48.0, 0.06, 3.6, 0, 0.21, 0, gravelPathMat);
    addBox(3.6, 0.06, 48.0, 0, 0.21, 0, gravelPathMat);
    addBox(38.0, 0.05, 2.5, 0, 0.205, 0, gravelPathMat, Math.PI / 4);
    addBox(38.0, 0.05, 2.5, 0, 0.205, 0, gravelPathMat, -Math.PI / 4);
    addCyl(7.6, 7.6, 0.07, 20, 0, 0.215, 0, gravelPathMat);

    // Intimate Park Centerpiece (Gazebo OR Low Stone Fountain; keep low if Yellow Monorail passes overhead)
    const hasMono = isYellowMonorailBlock(bx, bz);
    const variant = hasMono ? 1 : hashCoords(seed, bx, bz, 619) % 2;

    if (variant === 0) {
      // Octagonal wooden & verdigris-copper neighborhood bandstand gazebo
      addCyl(4.4, 4.6, 0.65, 8, 0, 0.52, 0, mats.limestone);
      addCyl(4.2, 4.2, 0.12, 8, 0, 0.88, 0, mats.weatheredWood);
      // Steps on south entrance
      addBox(1.8, 0.36, 0.7, 0, 0.36, 4.5, mats.limestone);
      addBox(1.8, 0.18, 0.7, 0, 0.18, 5.1, mats.limestone);
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const px = Math.cos(ang) * 3.85;
        const pz = Math.sin(ang) * 3.85;
        addCyl(0.11, 0.13, 3.0, 8, px, 2.4, pz, whiteTrimMat);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, px, 2.4, pz, 0.24, 3.0, 0.24);
        // Balustrade segments (skip south entry i === 1)
        if (i !== 1) {
          const angNext = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
          const mx = (px + Math.cos(angNext) * 3.85) * 0.5;
          const mz = (pz + Math.sin(angNext) * 3.85) * 0.5;
          const ry = Math.atan2(px - Math.cos(angNext) * 3.85, pz - Math.sin(angNext) * 3.85);
          addBox(0.12, 0.78, 2.85, mx, 1.32, mz, whiteTrimMat, ry);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, mx, 1.32, mz, 0.14, 0.78, 2.85, 0, ry, 0);
        }
      }
      // Octagonal pitched copper roof + finial
      const roofGeo = new THREE.ConeGeometry(4.95, 2.35, 8);
      tmpGeos.push(roofGeo);
      const roof = new THREE.Mesh(roofGeo, mats.verdigrisCopper);
      roof.position.set(0, 5.05, 0);
      bakeGroup.add(roof);
      addCyl(0.08, 0.18, 0.85, 8, 0, 6.45, 0, mats.agedBrass);
      addCyl(0.24, 0.24, 0.28, 8, 0, 3.65, 0, mats.windowWarmLit);
      pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, 3.55, 0, 0xffcc7a, 14, 24, 1.5, rng() * 6.28, false);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 4.35, 4.35, 4.2, 0.1));
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, rotSteps, 0, 0.56, 0, 4.5, 0.72, 4.5);
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, rotSteps, 0, 4.65, 0, 4.6, 1.5, 4.6);
    } else {
      // Intimate low stone neighborhood fountain basin (no towering grand monument)
      addCyl(3.9, 4.1, 0.74, 14, 0, 0.56, 0, mats.limestone);
      addCyl(3.45, 3.45, 0.12, 14, 0, 0.78, 0, mats.fountainWater);
      addCyl(0.52, 0.74, 1.55, 10, 0, 1.35, 0, mats.romanTravertine);
      addCyl(1.45, 0.55, 0.28, 12, 0, 2.15, 0, mats.romanTravertine);
      addCyl(0.28, 0.38, 0.75, 10, 0, 2.6, 0, mats.verdigrisCopper);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 3.9, 3.9, 2.8, 0.1));
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, rotSteps, 0, 0.56, 0, 4.0, 0.74, 4.0);
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, rotSteps, 0, 1.45, 0, 0.65, 1.65, 0.65);
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, rotSteps, 0, 2.2, 0, 1.35, 0.38, 1.35);
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, rotSteps, 0, 2.65, 0, 0.34, 0.72, 0.34);
    }

    // Slatted wood & iron park benches set cleanly on lawn edges flanking the footpaths (never blocking paths!)
    const addBench = (bxp: number, bzp: number, ry: number) => {
      const bg = new THREE.Group();
      bg.position.set(bxp, 0.22, bzp);
      bg.rotation.y = ry;
      const pushB = (bw: number, bh: number, bd: number, px: number, py: number, pz: number, mat: THREE.Material, rx = 0) => {
        const g = new THREE.BoxGeometry(bw, bh, bd);
        tmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        m.rotation.x = rx;
        bg.add(m);
      };
      pushB(1.9, 0.08, 0.52, 0, 0.44, 0, mats.weatheredWood);
      pushB(1.9, 0.42, 0.07, 0, 0.76, -0.24, mats.weatheredWood, -0.18);
      pushB(0.08, 0.46, 0.52, -0.82, 0.23, 0, darkIronMat);
      pushB(0.08, 0.46, 0.52, 0.82, 0.23, 0, darkIronMat);
      bakeGroup.add(bg);
      const swapped = Math.abs(Math.sin(ry)) > 0.7;
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, bxp, bzp, swapped ? 0.45 : 0.95, swapped ? 0.95 : 0.45, 1.0, 0.1)
      );
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, bxp, 0.62, bzp, 1.9, 0.86, 0.56, 0, ry, 0);
    };

    // Flanking the E-W footpath on the grass edges (path spans z ∈ [-1.8, +1.8])
    addBench(-15.5, 2.8, Math.PI);
    addBench(15.5, 2.8, Math.PI);
    addBench(-15.5, -2.8, 0);
    // Flanking the N-S footpath on the grass edges (path spans x ∈ [-1.8, +1.8])
    addBench(-2.8, 13.5, Math.PI / 2);
    addBench(2.8, 13.5, -Math.PI / 2);
    addBench(-2.8, -13.5, Math.PI / 2);

    // Wooden picnic tables in quiet lawn quadrants (well clear of diagonal footpaths)
    for (const [px, pz] of [
      [-16.5, 10.5],
      [16.5, 10.5],
      [-16.5, -10.5],
    ] as const) {
      addBox(2.2, 0.1, 1.05, px, 0.92, pz, mats.crateWood);
      addBox(2.2, 0.08, 0.36, px, 0.58, pz + 0.82, mats.crateWood);
      addBox(2.2, 0.08, 0.36, px, 0.58, pz - 0.82, mats.crateWood);
      addBox(0.14, 0.72, 1.7, px - 0.75, 0.52, pz, mats.weatheredWood);
      addBox(0.14, 0.72, 1.7, px + 0.75, 0.52, pz, mats.weatheredWood);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, px, pz, 1.15, 1.0, 1.0, 0.1));
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, px, 0.54, pz, 2.2, 0.88, 1.95);
    }

    // Blooming stone-edged flowerbeds tucked cleanly in the lawn pockets off all footpaths & diagonal walks
    const flowerBeds: Array<[number, number, THREE.Material]> = [
      [-4.8, 9.2, flowerRedMat],
      [4.8, 9.2, flowerGoldMat],
      [-4.8, -9.2, flowerLavMat],
      [4.8, -9.2, flowerRedMat],
    ];
    for (const [fx, fz, fMat] of flowerBeds) {
      if ((hasSubway || hasSouthSubwayEntry) && fx > 0 && fz < 0) continue;
      addBox(3.4, 0.28, 1.8, fx, 0.32, fz, mats.limestone);
      addBox(3.0, 0.24, 1.4, fx, 0.46, fz, hedgeMat);
      for (let b = -1; b <= 1; b++) {
        addBox(0.42, 0.18, 0.42, fx + b * 0.85, 0.62, fz + (b % 2) * 0.2, fMat);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, fx, fz, 1.7, 0.9, 0.72, 0.15));
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, fx, 0.42, fz, 3.4, 0.56, 1.8);
    }

    // Lush groves of multi-canopy deciduous & cypress trees
    const trunkMats: THREE.Matrix4[] = [];
    const leafPrimary: THREE.Matrix4[] = [];
    const leafAccent: THREE.Matrix4[] = [];
    const treeSpots: Array<[number, number, 'oak' | 'cypress']> = [
      [-19.5, 19.5, 'oak'],
      [-11.5, 18.5, 'oak'],
      [11.5, 19.0, 'oak'],
      [19.5, 18.0, 'cypress'],
      [-19.5, -19.0, 'oak'],
      [-12.0, -18.5, 'cypress'],
      [-20.0, 6.5, 'oak'],
      [-20.0, -7.0, 'oak'],
      [20.0, 7.0, 'oak'],
      [18.5, -6.5, 'cypress'],
      [19.5, -19.5, 'oak'],
      [10.5, -19.5, 'oak'],
    ];

    for (const [tx, tz, tv] of treeSpots) {
      if ((hasSubway || hasSouthSubwayEntry) && tx > 4 && tz < -4) continue;
      const [wx, wz] = localToWorldXZ(tx, tz, cx, cz, rotSteps);
      if (isPointInWestRailClearance(wx, wz, 3.6)) continue;
      if (hasMono) {
        if (isNearMonorailColumnFoot(seed, wx, wz, 5.5)) continue;
        // Keep away from overhead monorail station deck
        const mv = Math.abs((tx + tz) * Math.SQRT1_2);
        if (mv < 9.0) continue;
      }
      pushDetailedTree(trunkMats, leafPrimary, leafAccent, tx, tz, 0.2, 0.92 + rng() * 0.35, rng, tv, {
        casters: staticCasters,
        cx,
        cz,
        rotSteps,
      });
    }

    // Victorian park lamps along footpaths
    for (const [lx, lz] of [
      [-10.5, 3.2],
      [10.5, -3.2],
      [3.2, 14.5],
      [-3.2, -14.5],
    ] as const) {
      if ((hasSubway || hasSouthSubwayEntry) && lx > 4 && lz < -8) continue;
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.2, lz);
      localRotGroup.add(lamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lx, 2.94, lz);
      pushLightAnchor(lightAnchors, cx, cz, rotSteps, lx, 5.64, lz, 0xffd188, 13, 24, 1.55, rng() * 6.28, false);
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      localRotGroup.add(mesh);
    }

    if (trunkMats.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(unitCylGeo, barkMat, trunkMats));
    if (leafPrimary.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageOakMat, leafPrimary));
    if (leafAccent.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageLightMat, leafAccent));

    // 1 Midtown stroller on gravel park footpaths / court edge (clear of gazebo, fountain, benches & subway stairwell)
    const rawParkSpots = [
      { x: -11.5, z: 0.9, y: 0.24, rotY: 0.65 + rng() * 0.9, withLetter: false },
      { x: 11.5, z: -0.9, y: 0.24, rotY: -2.2 + rng() * 0.9, withLetter: false },
      { x: 0.9, z: 11.5, y: 0.24, rotY: -0.45 + rng() * 0.8, withLetter: false },
      { x: -0.9, z: -11.5, y: 0.24, rotY: 2.6 + rng() * 0.8, withLetter: false },
      { x: -5.8, z: 4.8, y: 0.25, rotY: -0.8 + rng() * 0.7, withLetter: false },
      { x: 5.8, z: 4.8, y: 0.25, rotY: 0.8 + rng() * 0.7, withLetter: false },
    ].filter((spot) => {
      if ((hasSubway || hasSouthSubwayEntry) && spot.x > 4 && spot.z < -8) return false;
      if (hasSouthSubwayEntry) {
        const [wlx, wlz] = localToWorldXZ(spot.x, spot.z, 0, 0, rotSteps);
        if (wlx >= 6.8 && wlx <= 19.6 && wlz >= -25.4 && wlz <= -19.4) return false;
      }
      return true;
    });
    if (rawParkSpots.length > 0) {
      const start = Math.abs(hashCoords(seed, bx, bz, 853)) % rawParkSpots.length;
      const ordered = [...rawParkSpots.slice(start), ...rawParkSpots.slice(0, start)];
      placeStreetCrowdAndLetters(
        localRotGroup,
        ordered,
        bx,
        bz,
        cx,
        cz,
        rotSteps,
        key,
        'Midtown Neighborhood Park',
        rng,
        artifacts,
        lightAnchors,
        staticCasters,
        { zone: 'midtown', maxCount: 1, colliders, colliderPad: 0.7 }
      );
    }

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, hasSubway ? -14 : -1, cz - 38),
      new THREE.Vector3(cx + 38, 16, cz + 38)
    );

    return {
      key,
      bx,
      bz,
      kind: 'park',
      name: 'Midtown Neighborhood Park',
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      undergroundOccluders: undergroundOccluders.length > 0 ? undergroundOccluders : undefined,
      lightAnchors,
    };
  }

  /**
   * 3. COUNTRY: Small Detailed House Villages (`village`)
   */
  function buildVillageBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainSpouts: RainSpoutPoint[] = [];
    const rainShelters: RainShelterBox[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    const blockY = getCountryBlockElevation(seed, bx, bz);
    const rootBakeGroup = new THREE.Group();
    const bakeGroup = new THREE.Group();
    bakeGroup.position.y = blockY;
    rootBakeGroup.add(bakeGroup);
    const tmpGeos: THREE.BufferGeometry[] = [];

    // Interlocking 2m-segmented wobbly gravel perimeter road following country terrain heightfield
    const roadGeo = buildWobblyCountryRoadGeo(bx, bz, cx, cz);
    tmpGeos.push(roadGeo);
    rootBakeGroup.add(new THREE.Mesh(roadGeo, gravelPathMat));

    const addBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      ry = 0,
      rx = 0,
      rz = 0,
      uvRef = 14
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      bakeGroup.add(m);
    };
    const addCyl = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const g = new THREE.CylinderGeometry(rt, rb, h, segs);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      bakeGroup.add(m);
    };

    // Soft interior meadow turf draped over country terrain heightfield (+0.045m top, skirt +0.002m)
    const meadowGeo = buildWobblyCountryMeadowGeo(bx, bz, cx, cz);
    tmpGeos.push(meadowGeo);
    rootBakeGroup.add(new THREE.Mesh(meadowGeo, meadowMat));

    // Non-overlapping interior village cross-lane arms meeting the central circular green (zero coplanar edges!)
    // Bottom at y = 0.046 (strictly above meadow 0.045), inset 0.02m from ±29.0 meadow edge, top at 0.070; circle top 0.078
    addBox(22.36, 0.024, 4.6, -17.80, 0.058, 0, gravelPathMat);
    addBox(22.36, 0.024, 4.6, 17.80, 0.058, 0, gravelPathMat);
    addBox(4.6, 0.024, 22.36, 0, 0.058, -17.80, gravelPathMat);
    addBox(4.6, 0.024, 22.36, 0, 0.058, 17.80, gravelPathMat);
    addCyl(7.2, 7.2, 0.032, 18, 0, 0.062, 0, gravelPathMat);

    let churchInterior: HotelInteriorZone | undefined;
    let storeInteriorGroup: THREE.Group | undefined;

    // Village Centerpiece (Grand Country Parish Church, General Store, or Stone Wishing Well Green)
    const centerVariant = hashCoords(seed, bx, bz, 743) % 3;
    if (centerVariant === 0) {
      // Doubled-Size Textured Country Parish Church with Bell Tower, Open Belfry, Copper Spire & Full Walkable Sanctuary Interior!
      const cxp = -15.4;
      const czp = -15.5;
      const cW = 13.6; // x ∈ [-22.2, -8.6]
      const cL = 20.4; // z ∈ [-25.7, -5.3]
      const halfW = cW * 0.5; // 6.8
      const halfL = cL * 0.5; // 10.2
      const floorY = 0.68;
      const chancelY = 1.18;
      const wallH = 6.6; // walls y ∈ [0.68, 7.28]
      const eaveY = floorY + wallH; // 7.28
      const roofRise = 4.6; // ridge at y = 11.88
      const doorHalfW = 1.6; // 3.2m wide open double-door sanctuary entrance
      const doorH = 3.5;

      const churchInteriorCasters: StaticShadowCaster[] = [];
      const pushChurchCaster = (
        lx: number,
        ly: number,
        lz: number,
        w: number,
        h: number,
        d: number,
        rx = 0,
        ry = 0,
        rz = 0,
        includeInterior = true
      ) => {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, ly, lz, w, h, d, rx, ry, rz);
        if (includeInterior) {
          pushStaticBoxCaster(churchInteriorCasters, cx, cz, 0, lx, ly, lz, w, h, d, rx, ry, rz);
        }
      };

      const addChurchBox = (
        bw: number,
        bh: number,
        bd: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx = 0,
        ry = 0,
        rz = 0,
        uvRef = 6
      ) => {
        const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
        tmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        m.rotation.set(rx, ry, rz);
        bakeGroup.add(m);
      };

      // 1. Dressed Fieldstone Foundation Plinth + Polished Oak Sanctuary Floor + Crimson Velvet Aisle Runner
      addChurchBox(cW + 0.44, floorY - 0.04, cL + 0.44, cxp, (floorY - 0.04) * 0.5, czp, stoneWallMat, 0, 0, 0, 5);
      addChurchBox(cW + 0.56, 0.10, cL + 0.56, cxp, floorY - 0.02, czp, mats.limestone, 0, 0, 0, 8);
      addChurchBox(cW - 0.56, 0.08, cL - 0.56, cxp, floorY - 0.04, czp, churchWoodFloorMat, 0, 0, 0, 4);
      // Crimson center aisle runner leading from open doors to chancel steps
      addChurchBox(2.2, 0.022, 13.7, cxp, floorY + 0.012, czp + 2.9, mats.velvetCrimson, 0, 0, 0, 6);
      // Gold carpet edge trim strips
      for (const sgn of [-1, 1] as const) {
        addChurchBox(0.08, 0.024, 13.7, cxp + sgn * 1.08, floorY + 0.013, czp + 2.9, mats.agedBrass, 0, 0, 0, 4);
      }

      // 2. Wide Limestone Front Entry Steps (z ∈ [czp + 10.2, czp + 12.2], y = 0.045 -> 0.68)
      const frontStepCount = 4;
      for (let st = 0; st < frontStepCount; st++) {
        const stepH = (floorY / frontStepCount) * (frontStepCount - st);
        addChurchBox(
          4.8 - st * 0.06,
          stepH,
          0.52,
          cxp,
          stepH * 0.5 + 0.002 * st,
          czp + halfL + 0.30 + st * 0.50,
          mats.limestone,
          0,
          0,
          0,
          6
        );
      }
      // Stone cheek walls flanking front steps
      for (const sgn of [-1, 1] as const) {
        addChurchBox(0.36, 0.85, 2.25, cxp + sgn * 2.55, 0.44, czp + halfL + 1.15, stoneWallMat, 0, 0, 0, 4);
        addChurchBox(0.44, 0.10, 2.34, cxp + sgn * 2.55, 0.90, czp + halfL + 1.15, mats.limestone, 0, 0, 0, 4);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, cxp + sgn * 2.55, 0.45, czp + halfL + 1.15, 0.4, 0.9, 2.3);
      }

      // 3. Classical Pedimented Entrance Portico (4 fluted white columns on brick base plinths + gabled portico roof + dim porch lantern)
      const portZ = czp + halfL + 2.28;
      for (const pxOff of [-3.2, -1.85, 1.85, 3.2]) {
        // Grounded red-brick base plinth (y = 0.0 -> floorY = 0.68) with dressed limestone cap
        addChurchBox(0.62, floorY - 0.04, 0.62, cxp + pxOff, (floorY - 0.04) * 0.5, portZ, brickChimneyMat, 0, 0, 0, 3);
        addChurchBox(0.68, 0.08, 0.68, cxp + pxOff, floorY - 0.02, portZ, mats.limestone, 0, 0, 0, 4);
        addChurchBox(0.44, 0.24, 0.44, cxp + pxOff, floorY + 0.14, portZ, whiteTrimMat);
        addCyl(0.18, 0.21, 3.65, 10, cxp + pxOff, floorY + 2.05, portZ, whiteTrimMat);
        addChurchBox(0.46, 0.22, 0.46, cxp + pxOff, floorY + 3.96, portZ, whiteTrimMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, cxp + pxOff, portZ, 0.34, 0.34, floorY + 4.2, 0));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, cxp + pxOff, (floorY + 4.0) * 0.5, portZ, 0.52, floorY + 4.0, 0.52);
      }
      addChurchBox(7.2, 0.34, 2.75, cxp, floorY + 4.22, czp + halfL + 1.25, whiteTrimMat);
      const portGable = createGablePrismGeometry(7.5, 1.85, 2.95);
      tmpGeos.push(portGable);
      const pgMesh = new THREE.Mesh(portGable, roofShingles[0]);
      pgMesh.position.set(cxp, floorY + 4.38, czp + halfL + 1.25);
      bakeGroup.add(pgMesh);
      for (const sgn of [-1, 1] as const) {
        pushRainSpout(
          rainSpouts,
          cx,
          cz,
          0,
          cxp + sgn * 3.72,
          floorY + 4.34,
          czp + halfL + 2.68,
          0.04,
          sgn * 0.65,
          1,
          'porch'
        );
      }
      pushRectCornerSpouts(
        rainSpouts,
        cx,
        cz,
        0,
        cxp,
        czp,
        halfW + 0.35,
        halfL + 0.35,
        eaveY,
        0.04,
        'building'
      );
      // Country Church nave & sanctuary interior shelter (offset by blockY below)
      pushRainShelterBox(
        rainShelters,
        cx,
        cz,
        0,
        cxp,
        czp,
        halfW + 0.25,
        halfL + 0.25,
        -0.5,
        eaveY + roofRise + 0.8
      );
      // Country Church classical pedimented entrance portico shelter
      pushRainShelterBox(
        rainShelters,
        cx,
        cz,
        0,
        cxp,
        czp + halfL + 1.35,
        3.75,
        1.55,
        -0.5,
        floorY + 5.8
      );
      pushStaticBoxCaster(staticCasters, cx, cz, 0, cxp, floorY + 5.0, czp + halfL + 1.25, 7.2, 1.4, 2.8);
      // Soft hanging brass porch lantern (kept dim so interior stays moody)
      addChurchBox(0.06, 0.55, 0.06, cxp, floorY + 3.82, czp + halfL + 1.15, darkIronMat);
      addChurchBox(0.32, 0.42, 0.32, cxp, floorY + 3.42, czp + halfL + 1.15, mats.windowWarmLit);
      pushLightAnchor(lightAnchors, cx, cz, 0, cxp, floorY + 3.3, czp + halfL + 1.2, 0xffd284, 3.6, 11, 1.6, rng() * 6.28, false);

      // 4. Hollow Textured Nave Walls with REAL Window Openings & Mullions so Moonlight Casts Shadows Inside!
      // West & East Side Walls (x = cxp ± 6.8)
      const sideWinZOffs = [-7.2, -3.6, 0, 3.6, 7.2];
      const sideWinY = floorY + 3.45;
      const sideWinH = 3.55;
      const sideWinW = 1.42;
      const sideWinBot = sideWinY - sideWinH * 0.5;
      const sideWinTop = sideWinY + sideWinH * 0.5;
      const sideLowH = sideWinBot - floorY;
      const sideTopH = eaveY - sideWinTop;
      const sidePierSpans: [number, number][] = [
        [-halfL, sideWinZOffs[0] - sideWinW * 0.5],
        [sideWinZOffs[0] + sideWinW * 0.5, sideWinZOffs[1] - sideWinW * 0.5],
        [sideWinZOffs[1] + sideWinW * 0.5, sideWinZOffs[2] - sideWinW * 0.5],
        [sideWinZOffs[2] + sideWinW * 0.5, sideWinZOffs[3] - sideWinW * 0.5],
        [sideWinZOffs[3] + sideWinW * 0.5, sideWinZOffs[4] - sideWinW * 0.5],
        [sideWinZOffs[4] + sideWinW * 0.5, halfL],
      ];

      for (const sgn of [-1, 1] as const) {
        const extX = cxp + sgn * (halfW - 0.13);
        const intX = cxp + sgn * (halfW - 0.35);
        const wallMidX = cxp + sgn * (halfW - 0.22);

        // Continuous lower wall band below lancet window sills
        addChurchBox(0.26, sideLowH, cL, extX, floorY + sideLowH * 0.5, czp, churchClapboardMat, 0, 0, 0, 4);
        addChurchBox(0.18, sideLowH, cL - 0.56, intX, floorY + sideLowH * 0.5, czp, churchPlasterMat, 0, 0, 0, 5);
        pushChurchCaster(wallMidX, floorY + sideLowH * 0.5, czp, 0.44, sideLowH, cL);

        // Continuous upper wall band above lancet window lintels
        addChurchBox(0.26, sideTopH, cL, extX, sideWinTop + sideTopH * 0.5, czp, churchClapboardMat, 0, 0, 0, 4);
        addChurchBox(0.18, sideTopH, cL - 0.56, intX, sideWinTop + sideTopH * 0.5, czp, churchPlasterMat, 0, 0, 0, 5);
        pushChurchCaster(wallMidX, sideWinTop + sideTopH * 0.5, czp, 0.44, sideTopH, cL);

        // 6 solid wall piers between and outside the 5 lancet window openings
        for (const [z0, z1] of sidePierSpans) {
          const pierLen = z1 - z0;
          const pierMidZ = czp + (z0 + z1) * 0.5;
          const intZ0 = Math.max(-halfL + 0.28, z0);
          const intZ1 = Math.min(halfL - 0.28, z1);
          const intLen = Math.max(0.1, intZ1 - intZ0);
          const intMidZ = czp + (intZ0 + intZ1) * 0.5;
          addChurchBox(0.26, sideWinH, pierLen, extX, sideWinY, pierMidZ, churchClapboardMat, 0, 0, 0, 4);
          addChurchBox(0.18, sideWinH, intLen, intX, sideWinY, intMidZ, churchPlasterMat, 0, 0, 0, 5);
          pushChurchCaster(wallMidX, sideWinY, pierMidZ, 0.44, sideWinH, pierLen);
        }

        // Interior oak wainscoting dado & chair rail (fits cleanly below window sills)
        addChurchBox(0.06, 1.48, cL - 0.60, cxp + sgn * (halfW - 0.47), floorY + 0.74, czp, mats.mahoganyWood, 0, 0, 0, 4);
        addChurchBox(0.10, 0.09, cL - 0.58, cxp + sgn * (halfW - 0.48), floorY + 1.50, czp, mats.mahoganyWood, 0, 0, 0, 4);
        // Exterior corner pilasters & cornice trim
        for (const zCorner of [-halfL + 0.18, halfL - 0.18]) {
          addChurchBox(0.34, wallH - 0.06, 0.42, cxp + sgn * (halfW - 0.02), floorY + wallH * 0.5, czp + zCorner, whiteTrimMat);
        }
        addChurchBox(0.46, 0.24, cL + 0.5, cxp + sgn * (halfW + 0.04), eaveY - 0.08, czp, whiteTrimMat);
        // Continuous wall collider
        colliders.push(localBoxToWorldAABB(cx, cz, 0, wallMidX, czp, 0.28, halfL + 0.1, eaveY + 1.0, 0));

        // 5 Translucent Gothic Stained-Glass Lancet Windows with shadow-casting mullions & transoms!
        for (const wzOff of sideWinZOffs) {
          const wz = czp + wzOff;
          // Thin translucent stained-glass pane recessed inside the real wall opening
          addChurchBox(0.04, sideWinH, sideWinW, wallMidX, sideWinY, wz, churchStainedGlassMat, 0, 0, 0, 2);
          // Sill, lintel, and deep wall reveal jambs
          addChurchBox(0.54, 0.14, sideWinW + 0.28, wallMidX, sideWinBot - 0.06, wz, mats.limestone);
          addChurchBox(0.52, 0.14, sideWinW + 0.24, wallMidX, sideWinTop + 0.06, wz, whiteTrimMat);
          addChurchBox(0.50, sideWinH + 0.04, 0.10, wallMidX, sideWinY, wz - sideWinW * 0.5 - 0.04, whiteTrimMat);
          addChurchBox(0.50, sideWinH + 0.04, 0.10, wallMidX, sideWinY, wz + sideWinW * 0.5 + 0.04, whiteTrimMat);
          // Center vertical wrought-iron mullion + 2 horizontal transom bars casting crisp moonlight cross-shadows!
          addChurchBox(0.12, sideWinH, 0.08, wallMidX, sideWinY, wz, darkIronMat);
          pushChurchCaster(wallMidX, sideWinY, wz, 0.14, sideWinH, 0.09);
          for (const tyOff of [-0.62, 0.62]) {
            addChurchBox(0.11, 0.07, sideWinW, wallMidX, sideWinY + tyOff, wz, darkIronMat);
            pushChurchCaster(wallMidX, sideWinY + tyOff, wz, 0.13, 0.08, sideWinW);
          }
        }
      }

      // North Apse Wall (z = czp - halfL) — cut cleanly around 3 stained-glass triptych altar windows!
      const apseExtZ = czp - halfL + 0.13;
      const apseIntZ = czp - halfL + 0.35;
      const apseMidZ = czp - halfL + 0.22;
      const apseLowY = floorY + 2.1; // bottom of tallest center triptych window
      const apseTopY = floorY + 6.2; // top of tallest center triptych window
      const apseLowH = apseLowY - floorY;
      const apseBandH = apseTopY - apseLowY;
      const apseTopH = eaveY - apseTopY;
      addChurchBox(cW, apseLowH, 0.26, cxp, floorY + apseLowH * 0.5, apseExtZ, churchClapboardMat, 0, 0, 0, 4);
      addChurchBox(cW - 0.56, apseLowH, 0.18, cxp, floorY + apseLowH * 0.5, apseIntZ, churchPlasterMat, 0, 0, 0, 5);
      addChurchBox(cW - 0.60, 1.98, 0.06, cxp, floorY + 0.99, czp - halfL + 0.47, mats.mahoganyWood, 0, 0, 0, 4);
      pushChurchCaster(cxp, floorY + apseLowH * 0.5, apseMidZ, cW, apseLowH, 0.44);

      addChurchBox(cW, apseTopH, 0.26, cxp, apseTopY + apseTopH * 0.5, apseExtZ, churchClapboardMat, 0, 0, 0, 4);
      addChurchBox(cW - 0.56, apseTopH, 0.18, cxp, apseTopY + apseTopH * 0.5, apseIntZ, churchPlasterMat, 0, 0, 0, 5);
      pushChurchCaster(cxp, apseTopY + apseTopH * 0.5, apseMidZ, cW, apseTopH, 0.44);

      const apsePierSpans: [number, number][] = [
        [-halfW, -2.94],
        [-1.56, -0.69],
        [0.69, 1.56],
        [2.94, halfW],
      ];
      for (const [x0, x1] of apsePierSpans) {
        const pw = x1 - x0;
        const pMidX = cxp + (x0 + x1) * 0.5;
        const intX0 = Math.max(-halfW + 0.28, x0);
        const intX1 = Math.min(halfW - 0.28, x1);
        const intW = Math.max(0.1, intX1 - intX0);
        const intMidX = cxp + (intX0 + intX1) * 0.5;
        addChurchBox(pw, apseBandH, 0.26, pMidX, apseLowY + apseBandH * 0.5, apseExtZ, churchClapboardMat, 0, 0, 0, 4);
        addChurchBox(intW, apseBandH, 0.18, intMidX, apseLowY + apseBandH * 0.5, apseIntZ, churchPlasterMat, 0, 0, 0, 5);
        pushChurchCaster(pMidX, apseLowY + apseBandH * 0.5, apseMidZ, pw, apseBandH, 0.44);
      }
      // Small sill/lintel wall infills for the two shorter outer triptych windows (x = ±2.25)
      for (const sxOff of [-2.25, 2.25]) {
        const sWinBot = floorY + 2.2;
        const sWinTop = floorY + 5.6;
        const botFill = sWinBot - apseLowY;
        const topFill = apseTopY - sWinTop;
        addChurchBox(1.38, botFill, 0.26, cxp + sxOff, apseLowY + botFill * 0.5, apseExtZ, churchClapboardMat, 0, 0, 0, 4);
        addChurchBox(1.38, botFill, 0.18, cxp + sxOff, apseLowY + botFill * 0.5, apseIntZ, churchPlasterMat, 0, 0, 0, 5);
        pushChurchCaster(cxp + sxOff, apseLowY + botFill * 0.5, apseMidZ, 1.38, botFill, 0.44);
        addChurchBox(1.38, topFill, 0.26, cxp + sxOff, sWinTop + topFill * 0.5, apseExtZ, churchClapboardMat, 0, 0, 0, 4);
        addChurchBox(1.38, topFill, 0.18, cxp + sxOff, sWinTop + topFill * 0.5, apseIntZ, churchPlasterMat, 0, 0, 0, 5);
        pushChurchCaster(cxp + sxOff, sWinTop + topFill * 0.5, apseMidZ, 1.38, topFill, 0.44);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, cxp, apseMidZ, halfW + 0.1, 0.28, eaveY + 1.0, 0));

      // Triptych Stained-Glass Altar Windows on North Apse Wall with mullions & transoms
      for (const [wxOff, wh, wy] of [
        [-2.25, 3.4, floorY + 3.9],
        [0, 4.1, floorY + 4.15],
        [2.25, 3.4, floorY + 3.9],
      ] as const) {
        addChurchBox(1.38, wh, 0.04, cxp + wxOff, wy, apseMidZ, churchStainedGlassMat, 0, 0, 0, 2);
        addChurchBox(1.58, 0.14, 0.58, cxp + wxOff, wy - wh * 0.5 - 0.06, apseMidZ, mats.limestone);
        addChurchBox(1.56, 0.14, 0.56, cxp + wxOff, wy + wh * 0.5 + 0.06, apseMidZ, whiteTrimMat);
        addChurchBox(0.08, wh, 0.12, cxp + wxOff, wy, apseMidZ, darkIronMat);
        pushChurchCaster(cxp + wxOff, wy, apseMidZ, 0.09, wh, 0.14);
        for (const tyOff of [-0.65, 0.65]) {
          addChurchBox(1.38, 0.07, 0.11, cxp + wxOff, wy + tyOff, apseMidZ, darkIronMat);
          pushChurchCaster(cxp + wxOff, wy + tyOff, apseMidZ, 1.38, 0.08, 0.13);
        }
      }

      // South Entrance Wall (z = czp + halfL) — split cleanly around 3.2m wide open sanctuary doorway & circular rose window!
      const southExtZ = czp + halfL - 0.13;
      const southIntZ = czp + halfL - 0.35;
      const southMidZ = czp + halfL - 0.22;
      const cheekW = halfW - doorHalfW; // 5.2m
      for (const sgn of [-1, 1] as const) {
        const chX = cxp + sgn * (doorHalfW + cheekW * 0.5);
        addChurchBox(cheekW, wallH, 0.26, chX, floorY + wallH * 0.5, southExtZ, churchClapboardMat, 0, 0, 0, 4);
        addChurchBox(cheekW - 0.28, wallH, 0.18, chX - sgn * 0.14, floorY + wallH * 0.5, southIntZ, churchPlasterMat, 0, 0, 0, 5);
        addChurchBox(cheekW - 0.30, 1.48, 0.06, chX - sgn * 0.15, floorY + 0.74, czp + halfL - 0.47, mats.mahoganyWood, 0, 0, 0, 4);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, chX, southMidZ, cheekW * 0.5 + 0.04, 0.28, eaveY + 1.0, 0));
        pushChurchCaster(chX, floorY + wallH * 0.5, southMidZ, cheekW, wallH, 0.44);
      }
      // Doorway header spandrel cut around the South Circular Rose Window (y ∈ [floorY + 4.35, floorY + 6.15], x ∈ [cxp ± 0.90])
      const roseY = floorY + 5.25;
      const roseCutHalf = 0.90;
      const spBotH = roseY - roseCutHalf - (floorY + doorH); // 0.85m
      const spTopH = eaveY - (roseY + roseCutHalf); // 0.45m
      addChurchBox(doorHalfW * 2, spBotH, 0.26, cxp, floorY + doorH + spBotH * 0.5, southExtZ, churchClapboardMat, 0, 0, 0, 4);
      addChurchBox(doorHalfW * 2, spBotH, 0.18, cxp, floorY + doorH + spBotH * 0.5, southIntZ, churchPlasterMat, 0, 0, 0, 5);
      pushChurchCaster(cxp, floorY + doorH + spBotH * 0.5, southMidZ, doorHalfW * 2, spBotH, 0.44);

      addChurchBox(doorHalfW * 2, spTopH, 0.26, cxp, roseY + roseCutHalf + spTopH * 0.5, southExtZ, churchClapboardMat, 0, 0, 0, 4);
      addChurchBox(doorHalfW * 2, spTopH, 0.18, cxp, roseY + roseCutHalf + spTopH * 0.5, southIntZ, churchPlasterMat, 0, 0, 0, 5);
      pushChurchCaster(cxp, roseY + roseCutHalf + spTopH * 0.5, southMidZ, doorHalfW * 2, spTopH, 0.44);

      const roseSideW = doorHalfW - roseCutHalf; // 0.70m
      for (const sgn of [-1, 1] as const) {
        const rsX = cxp + sgn * (roseCutHalf + roseSideW * 0.5);
        addChurchBox(roseSideW, roseCutHalf * 2, 0.26, rsX, roseY, southExtZ, churchClapboardMat, 0, 0, 0, 4);
        addChurchBox(roseSideW, roseCutHalf * 2, 0.18, rsX, roseY, southIntZ, churchPlasterMat, 0, 0, 0, 5);
        pushChurchCaster(rsX, roseY, southMidZ, roseSideW, roseCutHalf * 2, 0.44);
      }

      // Heavy white door surround jambs & header + wide-open red double sanctuary doors
      for (const sgn of [-1, 1] as const) {
        addChurchBox(0.18, doorH + 0.12, 0.56, cxp + sgn * (doorHalfW - 0.06), floorY + doorH * 0.5, southMidZ, whiteTrimMat);
        // Paneled barn-red door leaf swung wide open inward (~78°) so players walk straight in!
        const hingeX = cxp + sgn * (doorHalfW - 0.14);
        const hingeZ = czp + halfL - 0.44;
        const leafRotY = sgn * 1.35;
        const leafGrp = new THREE.Group();
        leafGrp.position.set(hingeX, floorY, hingeZ);
        leafGrp.rotation.y = leafRotY;
        const leafGeo = applyBoxWorldUVs(new THREE.BoxGeometry(1.42, doorH - 0.08, 0.10), 1.42, doorH - 0.08, 0.10, 4);
        tmpGeos.push(leafGeo);
        const leafMesh = new THREE.Mesh(leafGeo, barnRedMat);
        leafMesh.position.set(-sgn * 0.71, (doorH - 0.08) * 0.5, 0);
        leafGrp.add(leafMesh);
        const kickGeo = new THREE.BoxGeometry(1.36, 0.24, 0.12);
        tmpGeos.push(kickGeo);
        const kickMesh = new THREE.Mesh(kickGeo, mats.agedBrass);
        kickMesh.position.set(-sgn * 0.71, 0.16, 0);
        leafGrp.add(kickMesh);
        bakeGroup.add(leafGrp);
        // Swung-open door shadow caster so moonlight & rear chandelier cast open-door shadows!
        const dMidX = hingeX - sgn * 0.71 * Math.cos(leafRotY);
        const dMidZ = hingeZ + sgn * 0.71 * Math.sin(leafRotY);
        pushChurchCaster(dMidX, floorY + (doorH - 0.08) * 0.5, dMidZ, 1.42, doorH - 0.08, 0.12, 0, leafRotY, 0);
      }
      addChurchBox(doorHalfW * 2 + 0.28, 0.22, 0.58, cxp, floorY + doorH + 0.08, southMidZ, whiteTrimMat);
      // Translucent Circular Stained-Glass Rose Window high on the South wall with cross mullions!
      const roseGeo = new THREE.CylinderGeometry(1.05, 1.05, 0.04, 18);
      roseGeo.rotateX(Math.PI / 2);
      tmpGeos.push(roseGeo);
      const roseMesh = new THREE.Mesh(roseGeo, churchStainedGlassMat);
      roseMesh.position.set(cxp, roseY, southMidZ);
      bakeGroup.add(roseMesh);
      const roseRingGeo = new THREE.TorusGeometry(1.04, 0.11, 8, 18);
      tmpGeos.push(roseRingGeo);
      const roseRingExt = new THREE.Mesh(roseRingGeo, mats.agedBrass);
      roseRingExt.position.set(cxp, roseY, czp + halfL + 0.04);
      const roseRingInt = new THREE.Mesh(roseRingGeo, mats.agedBrass);
      roseRingInt.position.set(cxp, roseY, czp + halfL - 0.48);
      bakeGroup.add(roseRingExt, roseRingInt);
      // Rose window wrought-iron cross mullions casting moonlight wheel-cross shadows!
      addChurchBox(0.08, 1.9, 0.12, cxp, roseY, southMidZ, darkIronMat);
      addChurchBox(1.9, 0.08, 0.12, cxp, roseY, southMidZ, darkIronMat);
      pushChurchCaster(cxp, roseY, southMidZ, 0.09, 1.9, 0.14);
      pushChurchCaster(cxp, roseY, southMidZ, 1.9, 0.09, 0.14);

      // 5. Hollow Two-Slope Pitched Slate Roof + Gable End Walls + 5 Exposed Vaulted Oak Roof Trusses!
      const roofRun = halfW + 0.65; // 7.45m with overhanging eaves
      const roofLen = Math.hypot(roofRun, roofRise + 0.35);
      const roofAng = Math.atan2(roofRise + 0.35, roofRun);
      const roofMidY = eaveY + roofRise * 0.5;
      for (const sgn of [-1, 1] as const) {
        addChurchBox(
          roofLen,
          0.22,
          cL + 1.1,
          cxp + sgn * (roofRun * 0.5 - 0.12),
          roofMidY + 0.06,
          czp,
          roofShingles[0],
          0,
          0,
          -sgn * roofAng,
          4
        );
        // Dark timber interior vaulted ceiling planking right under slate roof
        addChurchBox(
          roofLen - 0.6,
          0.10,
          cL - 0.4,
          cxp + sgn * (roofRun * 0.5 - 0.24),
          roofMidY - 0.10,
          czp,
          mats.mahoganyWood,
          0,
          0,
          -sgn * roofAng,
          4
        );
        pushChurchCaster(
          cxp + sgn * (roofRun * 0.5 - 0.12),
          roofMidY + 0.06,
          czp,
          roofLen,
          0.26,
          cL + 1.0,
          0,
          0,
          -sgn * roofAng
        );
      }
      // Ridge beam cap
      addChurchBox(0.38, 0.32, cL + 1.15, cxp, eaveY + roofRise + 0.16, czp, roofShingles[0], 0, 0, 0, 4);
      // Thin North & South triangular gable walls closing roof ends (hollow interior + stepped shadow casters sealing gables!)
      for (const zGable of [czp - halfL + 0.22, czp + halfL - 0.22]) {
        const gTri = createGablePrismGeometry(cW + 0.08, roofRise, 0.42);
        tmpGeos.push(gTri);
        const gMesh = new THREE.Mesh(gTri, churchClapboardMat);
        gMesh.position.set(cxp, eaveY - 0.02, zGable);
        bakeGroup.add(gMesh);
        // 4 stepped horizontal shadow caster bands sealing the triangular gable from stray moonlight
        const gableBands = 4;
        const bandH = roofRise / gableBands;
        for (let gb = 0; gb < gableBands; gb++) {
          const fracTop = (gb + 0.5) / gableBands;
          const bandW = cW * (1 - fracTop * 0.88);
          pushChurchCaster(cxp, eaveY + (gb + 0.5) * bandH, zGable, bandW, bandH + 0.08, 0.46);
        }
      }

      // 5 Heavy Exposed Dark-Oak Hammer-Beam Roof Trusses spanning the vaulted sanctuary (casting overhead shadows!)
      for (const tzOff of [-7.2, -3.6, 0, 3.6, 7.2]) {
        const tz = czp + tzOff;
        // Horizontal tie beam + vertical king post + diagonal principal rafters + wall corbels
        addChurchBox(cW - 0.9, 0.28, 0.26, cxp, eaveY + 0.08, tz, mats.mahoganyWood);
        pushChurchCaster(cxp, eaveY + 0.08, tz, cW - 0.9, 0.28, 0.26);
        addChurchBox(0.24, roofRise - 0.35, 0.24, cxp, eaveY + (roofRise - 0.2) * 0.5, tz, mats.mahoganyWood);
        for (const sgn of [-1, 1] as const) {
          addChurchBox(3.4, 0.20, 0.20, cxp + sgn * 1.45, eaveY + 1.55, tz, mats.mahoganyWood, 0, 0, sgn * 0.72);
          addChurchBox(0.32, 1.35, 0.24, cxp + sgn * (halfW - 0.58), eaveY - 0.65, tz, mats.mahoganyWood);
          pushChurchCaster(cxp + sgn * (halfW - 0.58), eaveY - 0.65, tz, 0.32, 1.35, 0.24);
        }
      }

      // 6. Monumental Clapboard Bell Tower, Open Arched Belfry with Bronze Bell & Tall Verdigris Copper Spire!
      const twZ = czp + halfL - 2.3;
      const twW = 4.2;
      addChurchBox(twW, 7.6, twW, cxp, eaveY + 3.8, twZ, churchClapboardMat, 0, 0, 0, 4);
      addChurchBox(twW + 0.38, 0.26, twW + 0.38, cxp, eaveY + 7.62, twZ, whiteTrimMat);
      addChurchBox(twW + 0.28, 0.20, twW + 0.28, cxp, eaveY + 4.2, twZ, whiteTrimMat);
      // Dark louvered belfry vents on upper tower
      for (const sgn of [-1, 1] as const) {
        addChurchBox(1.5, 2.2, 0.14, cxp, eaveY + 5.9, twZ + sgn * (twW * 0.5 + 0.02), darkIronMat);
        addChurchBox(0.14, 2.2, 1.5, cxp + sgn * (twW * 0.5 + 0.02), eaveY + 5.9, twZ, darkIronMat);
      }
      // Open-Arched Belfry Pavilion (y ∈ [14.9, 18.3]) with 4 corner columns & hanging bronze church bell
      const belfryBaseY = eaveY + 7.75;
      const belfryH = 3.3;
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          addChurchBox(0.46, belfryH, 0.46, cxp + sx * 1.48, belfryBaseY + belfryH * 0.5, twZ + sz * 1.48, whiteTrimMat);
        }
      }
      addChurchBox(3.7, 0.38, 3.7, cxp, belfryBaseY + belfryH + 0.18, twZ, whiteTrimMat);
      addChurchBox(3.4, 0.20, 0.24, cxp, belfryBaseY + belfryH - 0.35, twZ, mats.mahoganyWood);
      // Cast-bronze church bell hanging inside open belfry
      addCyl(0.32, 0.72, 1.15, 12, cxp, belfryBaseY + 1.85, twZ, mats.agedBrass);
      addCyl(0.14, 0.14, 0.35, 8, cxp, belfryBaseY + 1.20, twZ, darkIronMat);

      // Tall 4-sided Verdigris Copper Spire + Gilded Aged-Brass Cross!
      const spireBaseY = belfryBaseY + belfryH + 0.36;
      const spireH = 8.4;
      const spireGeo = new THREE.ConeGeometry(2.35, spireH, 4);
      tmpGeos.push(spireGeo);
      const spire = new THREE.Mesh(spireGeo, mats.verdigrisCopper);
      spire.rotation.y = Math.PI / 4;
      spire.position.set(cxp, spireBaseY + spireH * 0.5, twZ);
      bakeGroup.add(spire);
      // Gilded Cross crowning spire
      const crossBaseY = spireBaseY + spireH;
      addChurchBox(0.14, 2.1, 0.14, cxp, crossBaseY + 0.95, twZ, mats.agedBrass);
      addChurchBox(1.25, 0.14, 0.14, cxp, crossBaseY + 1.38, twZ, mats.agedBrass);

      // Tower, Belfry & Spire stencil shadow casters
      pushStaticBoxCaster(staticCasters, cx, cz, 0, cxp, eaveY + 5.6, twZ, twW, 11.2, twW);
      pushStaticPrismCaster(staticCasters, haystackOccluder, cx, cz, 0, cxp, spireBaseY + spireH * 0.5, twZ, 1.85, spireH, 1.85);

      // 7. Walkable Raised Chancel, Carved High Altar, Pulpit, Golden Pipe Organ, 12 Oak Pews & 3 Chandeliers!
      // Raised Chancel Deck (z ∈ [czp - 9.85, czp - 5.15], y = 1.18) + 3 Chancel Steps (z ∈ [czp - 5.15, czp - 3.95])
      addChurchBox(cW - 0.88, chancelY - floorY, 4.7, cxp, floorY + (chancelY - floorY) * 0.5, czp - 7.5, churchWoodFloorMat, 0, 0, 0, 4);
      addChurchBox(3.4, 0.022, 4.4, cxp, chancelY + 0.012, czp - 7.4, mats.velvetCrimson, 0, 0, 0, 6);
      for (let cs = 0; cs < 3; cs++) {
        const chStepH = ((chancelY - floorY) / 3) * (3 - cs);
        addChurchBox(
          4.8,
          chStepH,
          0.42,
          cxp,
          floorY + chStepH * 0.5 + 0.002 * cs,
          czp - 5.15 + 0.21 + cs * 0.40,
          mats.limestone,
          0,
          0,
          0,
          6
        );
      }
      // Turned-oak Communion Rail flanking chancel opening (with shadow casters!)
      for (const sgn of [-1, 1] as const) {
        const rx = cxp + sgn * 4.25;
        addChurchBox(3.7, 0.08, 0.14, rx, chancelY + 0.86, czp - 5.22, mats.mahoganyWood);
        pushChurchCaster(rx, chancelY + 0.86, czp - 5.22, 3.7, 0.09, 0.14);
        for (let b = -1.5; b <= 1.5; b += 0.75) {
          addChurchBox(0.08, 0.84, 0.08, rx + b, chancelY + 0.42, czp - 5.22, mats.mahoganyWood);
          pushChurchCaster(rx + b, chancelY + 0.42, czp - 5.22, 0.09, 0.84, 0.09);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, rx, czp - 5.22, 1.85, 0.16, chancelY + 1.0, floorY));
      }

      // High Altar with Marble Mensa, Crimson Frontal Cloth, Brass Cross & 6 Glowing Candlesticks
      const altZ = czp - 8.35;
      addChurchBox(3.4, 1.02, 1.22, cxp, chancelY + 0.51, altZ, mats.mahoganyWood, 0, 0, 0, 4);
      addChurchBox(3.64, 0.14, 1.40, cxp, chancelY + 1.08, altZ, mats.lobbyMarble, 0, 0, 0, 6);
      addChurchBox(2.8, 0.88, 0.06, cxp, chancelY + 0.56, altZ + 0.63, mats.velvetCrimson);
      addChurchBox(0.18, 0.62, 0.07, cxp, chancelY + 0.58, altZ + 0.65, mats.agedBrass);
      addChurchBox(0.46, 0.14, 0.07, cxp, chancelY + 0.68, altZ + 0.65, mats.agedBrass);
      // Altar Brass Cross & 6 Candlesticks
      addChurchBox(0.42, 0.12, 0.34, cxp, chancelY + 1.21, altZ - 0.15, mats.agedBrass);
      addChurchBox(0.10, 1.38, 0.10, cxp, chancelY + 1.94, altZ - 0.15, mats.agedBrass);
      addChurchBox(0.84, 0.10, 0.10, cxp, chancelY + 2.24, altZ - 0.15, mats.agedBrass);
      pushChurchCaster(cxp, chancelY + 1.94, altZ - 0.15, 0.11, 1.38, 0.11);
      pushChurchCaster(cxp, chancelY + 2.24, altZ - 0.15, 0.84, 0.11, 0.11);
      for (const cxOff of [-1.42, -1.06, -0.70, 0.70, 1.06, 1.42]) {
        addCyl(0.05, 0.08, 0.42, 6, cxp + cxOff, chancelY + 1.36, altZ - 0.15, mats.agedBrass);
        addCyl(0.035, 0.035, 0.24, 6, cxp + cxOff, chancelY + 1.68, altZ - 0.15, whiteTrimMat);
        addChurchBox(0.05, 0.08, 0.05, cxp + cxOff, chancelY + 1.84, altZ - 0.15, churchCandleMat);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, cxp, altZ, 1.85, 0.75, chancelY + 2.5, chancelY));
      pushChurchCaster(cxp, chancelY + 0.58, altZ, 3.5, 1.15, 1.3);

      // Carved Oak Pulpit on Chancel Left (West)
      const pulX = cxp - 4.2;
      const pulZ = czp - 6.3;
      addChurchBox(1.35, 1.22, 1.15, pulX, chancelY + 0.61, pulZ, mats.mahoganyWood);
      addChurchBox(1.48, 0.12, 1.26, pulX, chancelY + 1.26, pulZ, mats.agedBrass);
      addChurchBox(0.95, 0.10, 0.58, pulX, chancelY + 1.42, pulZ + 0.12, mats.mahoganyWood, 0.32, 0, 0);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, pulX, pulZ, 0.78, 0.68, chancelY + 1.6, chancelY));
      pushChurchCaster(pulX, chancelY + 0.65, pulZ, 1.4, 1.3, 1.2);

      // Golden Pipe Organ on Chancel Right (North-East) with Two-Manual Stepped Keyboards, Draw-Stops, Pedalboard & Bench!
      const orgX = cxp + 4.35;
      const orgZ = czp - 8.65;
      // Rear windchest & pipe casework + recessed console knee panel + flanking mahogany console cheeks
      addChurchBox(2.96, 1.56, 0.72, orgX, chancelY + 0.78, orgZ - 0.34, mats.mahoganyWood, 0, 0, 0, 4);
      addChurchBox(3.06, 0.18, 0.78, orgX, chancelY + 1.62, orgZ - 0.34, mats.mahoganyWood, 0, 0, 0, 4);
      addChurchBox(2.52, 0.88, 0.14, orgX, chancelY + 0.44, orgZ + 0.08, mats.mahoganyWood, 0, 0, 0, 4);
      for (const sgn of [-1, 1] as const) {
        addChurchBox(0.16, 1.38, 0.90, orgX + sgn * 1.34, chancelY + 0.69, orgZ + 0.44, mats.mahoganyWood, 0, 0, 0, 4);
        addChurchBox(0.20, 0.10, 0.94, orgX + sgn * 1.34, chancelY + 1.41, orgZ + 0.44, mats.agedBrass);
      }
      // Molded keybed shelf supporting the two stepped organ manuals
      addChurchBox(2.54, 0.09, 0.76, orgX, chancelY + 0.86, orgZ + 0.46, mats.mahoganyWood, 0, 0, 0, 4);

      // Two-Manual Stepped Organ Keyboards (Lower = Great Manual, Upper = Swell Manual)
      // 35 individual ivory white keys + 25 raised glossy ebony sharp/flat keys per manual (5 octaves C2..B6)!
      const orgWhiteCount = 35;
      const orgKeySpan = 1.62;
      const orgKeyStep = orgKeySpan / orgWhiteCount;
      const manualSpecs = [
        { yBase: chancelY + 0.916, zCenter: orgZ + 0.67, keyDepth: 0.25, sharpDepth: 0.155, sharpZOff: -0.055 },
        { yBase: chancelY + 1.036, zCenter: orgZ + 0.43, keyDepth: 0.24, sharpDepth: 0.145, sharpZOff: -0.052 },
      ] as const;
      // Mahogany riser stepping up to upper Swell manual
      addChurchBox(1.78, 0.10, 0.28, orgX, chancelY + 0.975, orgZ + 0.43, mats.mahoganyWood);
      for (let mi = 0; mi < manualSpecs.length; mi++) {
        const ms = manualSpecs[mi];
        // Dark recessed keybed backing so individual ivory keys show crisp dark gaps between them
        addChurchBox(orgKeySpan + 0.04, 0.020, ms.keyDepth + 0.02, orgX, ms.yBase, ms.zCenter, organEbonyMat);
        // Carved mahogany end cheek blocks framing each manual
        for (const sgn of [-1, 1] as const) {
          addChurchBox(0.068, 0.074, ms.keyDepth + 0.03, orgX + sgn * (orgKeySpan * 0.5 + 0.045), ms.yBase + 0.032, ms.zCenter, mats.mahoganyWood);
        }
        // 35 individual ivory white keys
        for (let wi = 0; wi < orgWhiteCount; wi++) {
          const kx = orgX - orgKeySpan * 0.5 + (wi + 0.5) * orgKeyStep;
          addChurchBox(orgKeyStep * 0.88, 0.025, ms.keyDepth, kx, ms.yBase + 0.017, ms.zCenter + 0.006, organIvoryMat);
        }
        // 25 glossy ebony sharp/flat keys in authentic 2-3 octave groupings
        for (let wi = 0; wi < orgWhiteCount - 1; wi++) {
          const noteInOct = wi % 7; // C=0, D=1, E=2, F=3, G=4, A=5, B=6
          if (noteInOct === 2 || noteInOct === 6) continue;
          const sx = orgX - orgKeySpan * 0.5 + (wi + 1) * orgKeyStep;
          addChurchBox(orgKeyStep * 0.56, 0.028, ms.sharpDepth, sx, ms.yBase + 0.040, ms.zCenter + ms.sharpZOff, organEbonyMat);
        }
        // Brass-rimmed ivory combination thumb pistons tucked under each manual keyslip
        for (let pi = 0; pi < 8; pi++) {
          const px = orgX - 0.56 + pi * 0.16;
          addChurchBox(0.026, 0.018, 0.026, px, ms.yBase - 0.022, ms.zCenter + ms.keyDepth * 0.5 + 0.012, organIvoryMat);
        }
      }

      // Angled Left & Right Draw-Stop Jambs with 16 Ivory-Faced Brass Organ Draw-Stops!
      for (const sgn of [-1, 1] as const) {
        const jambX = orgX + sgn * 1.07;
        const jambZ = orgZ + 0.45;
        const jambYaw = -sgn * 0.22;
        addChurchBox(0.32, 0.44, 0.09, jambX, chancelY + 1.13, jambZ, mats.mahoganyWood, 0, jambYaw, 0);
        for (let row = 0; row < 4; row++) {
          for (let col = 0; col < 2; col++) {
            const localU = (col - 0.5) * 0.11;
            const pullOut = (row + col + (sgn > 0 ? 1 : 0)) % 3 === 0 ? 0.062 : 0.032;
            const kx = jambX + localU * Math.cos(jambYaw) + Math.sin(jambYaw) * (0.045 + pullOut * 0.5);
            const kz = jambZ - localU * Math.sin(jambYaw) + Math.cos(jambYaw) * (0.045 + pullOut * 0.5);
            const ky = chancelY + 0.99 + row * 0.095;
            addChurchBox(0.022, 0.022, pullOut, kx, ky, kz, mats.agedBrass, 0, jambYaw, 0);
            const fx = jambX + localU * Math.cos(jambYaw) + Math.sin(jambYaw) * (0.048 + pullOut);
            const fz = jambZ - localU * Math.sin(jambYaw) + Math.cos(jambYaw) * (0.048 + pullOut);
            addChurchBox(0.044, 0.044, 0.016, fx, ky, fz, organIvoryMat, 0, jambYaw, 0);
          }
        }
      }

      // Slanted Carved Music Rack, Open Liturgical Hymnal & Brass Console Reading Lamp
      addChurchBox(1.36, 0.044, 0.10, orgX, chancelY + 1.24, orgZ + 0.25, mats.mahoganyWood);
      addChurchBox(1.30, 0.36, 0.03, orgX, chancelY + 1.42, orgZ + 0.18, mats.mahoganyWood, -0.26, 0, 0);
      // Open two-page hymnal with crimson leather spine & dark musical staff markings
      addChurchBox(0.04, 0.30, 0.02, orgX, chancelY + 1.42, orgZ + 0.20, mats.velvetCrimson, -0.26, 0, 0);
      for (const pSgn of [-1, 1] as const) {
        addChurchBox(0.32, 0.28, 0.014, orgX + pSgn * 0.175, chancelY + 1.42, orgZ + 0.208, organIvoryMat, -0.26, -pSgn * 0.08, 0);
        for (let st = -1; st <= 1; st++) {
          addChurchBox(0.24, 0.012, 0.008, orgX + pSgn * 0.175, chancelY + 1.42 + st * 0.07, orgZ + 0.218 + st * 0.018, organEbonyMat, -0.26, -pSgn * 0.08, 0);
        }
      }
      // Brass console reading lamp (dims automatically when the church lights go out!)
      addChurchBox(0.46, 0.05, 0.07, orgX, chancelY + 1.62, orgZ + 0.22, mats.agedBrass);
      addChurchBox(0.38, 0.018, 0.035, orgX, chancelY + 1.59, orgZ + 0.22, churchCandleMat);

      // Radiating Wooden Pedalboard (18 Natural + 12 Ebony Sharp Foot Pedals) & 2 Brass Swell Expression Shoes
      addChurchBox(1.48, 0.06, 0.72, orgX, chancelY + 0.03, orgZ + 0.56, mats.mahoganyWood);
      const pedSpan = 1.28;
      const pedCount = 18;
      const pedStep = pedSpan / pedCount;
      for (let pi = 0; pi < pedCount; pi++) {
        const px = orgX - pedSpan * 0.5 + (pi + 0.5) * pedStep;
        addChurchBox(pedStep * 0.56, 0.036, 0.62, px, chancelY + 0.075, orgZ + 0.56, mats.weatheredWood);
        if (pi < pedCount - 1) {
          const n = pi % 7;
          if (n !== 2 && n !== 6) {
            const sx = orgX - pedSpan * 0.5 + (pi + 1) * pedStep;
            addChurchBox(pedStep * 0.44, 0.055, 0.19, sx, chancelY + 0.115, orgZ + 0.33, organEbonyMat);
          }
        }
      }
      // Two slanted brass swell/crescendo expression pedals above pedalboard
      for (const sgn of [-1, 1] as const) {
        addChurchBox(0.13, 0.035, 0.26, orgX + sgn * 0.14, chancelY + 0.24, orgZ + 0.24, mats.agedBrass, -0.45, 0, 0);
      }

      // Carved Mahogany Organist Bench with Crimson Velvet Cushion in front of the console
      const benchZ = orgZ + 1.22;
      addChurchBox(1.56, 0.07, 0.40, orgX, chancelY + 0.57, benchZ, mats.mahoganyWood);
      addChurchBox(1.48, 0.045, 0.34, orgX, chancelY + 0.625, benchZ, mats.velvetCrimson);
      for (const sgn of [-1, 1] as const) {
        addChurchBox(0.08, 0.54, 0.36, orgX + sgn * 0.68, chancelY + 0.27, benchZ, mats.mahoganyWood);
      }
      addChurchBox(1.30, 0.06, 0.07, orgX, chancelY + 0.18, benchZ, mats.mahoganyWood);

      // 11 Graduated Golden Brass Organ Pipes with Conical Feet, Dark Mouths & Brass Retaining Rack!
      for (let pi = 0; pi < 11; pi++) {
        const px = orgX - 1.25 + pi * 0.25;
        const distFromCenter = Math.abs(pi - 5);
        const pipeH = 4.05 - distFromCenter * 0.38;
        const pipeR = 0.092 - distFromCenter * 0.005;
        const footH = 0.42;
        addCyl(pipeR, pipeR * 0.36, footH, 8, px, chancelY + 1.71 + footH * 0.5, orgZ - 0.30, mats.agedBrass);
        addChurchBox(pipeR * 1.15, 0.11, 0.04, px, chancelY + 1.71 + footH + 0.04, orgZ - 0.30 + pipeR * 0.92, organEbonyMat);
        addCyl(pipeR, pipeR, pipeH, 8, px, chancelY + 1.71 + footH + pipeH * 0.5, orgZ - 0.30, mats.agedBrass);
      }
      // Ornamental mahogany & brass pipe-retaining rack rail spanning the pipe rank
      addChurchBox(2.96, 0.14, 0.20, orgX, chancelY + 3.45, orgZ - 0.30, mats.mahoganyWood);
      addChurchBox(3.00, 0.05, 0.24, orgX, chancelY + 3.45, orgZ - 0.30, mats.agedBrass);

      colliders.push(localBoxToWorldAABB(cx, cz, 0, orgX, orgZ + 0.18, 1.55, 1.28, chancelY + 5.8, chancelY));
      pushChurchCaster(orgX, chancelY + 2.2, orgZ, 2.95, 4.6, 1.45);
      pushChurchCaster(orgX, chancelY + 0.32, benchZ, 1.56, 0.65, 0.40);

      // 12 Carved Oak Pews (6 rows × 2 sides flanking the 2.6m crimson center aisle!)
      for (const pzOff of [-2.4, -0.4, 1.6, 3.6, 5.6, 7.5]) {
        const pz = czp + pzOff;
        for (const sgn of [-1, 1] as const) {
          const px = cxp + sgn * 3.5;
          const pewW = 4.1;
          // Seat bench, angled backrest, kneeler & carved end-standards
          addChurchBox(pewW, 0.10, 0.50, px, floorY + 0.48, pz, mats.mahoganyWood);
          addChurchBox(pewW, 0.64, 0.09, px, floorY + 0.80, pz + 0.22, mats.mahoganyWood, 0.16, 0, 0);
          addChurchBox(pewW - 0.2, 0.08, 0.22, px, floorY + 0.16, pz - 0.34, mats.velvetCrimson);
          for (const eSgn of [-1, 1] as const) {
            addChurchBox(0.14, 1.04, 0.62, px + eSgn * (pewW * 0.5 - 0.05), floorY + 0.52, pz + 0.02, mats.mahoganyWood);
          }
          colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz + 0.02, pewW * 0.5, 0.34, floorY + 1.1, floorY));
          pushChurchCaster(px, floorY + 0.52, pz + 0.02, pewW, 1.0, 0.58);
        }
      }

      // 3 Hanging Wrought-Iron & Brass Wheel Chandeliers suspended from vaulted roof trusses
      const chandZOffs = [-3.6, 0.4, 4.4];
      const chY = 5.35;
      for (const chZOff of chandZOffs) {
        const chZ = czp + chZOff;
        addCyl(0.03, 0.03, eaveY + 0.08 - chY, 6, cxp, (eaveY + 0.08 + chY) * 0.5, chZ, darkIronMat);
        const ringGeo = new THREE.TorusGeometry(0.92, 0.055, 6, 14);
        ringGeo.rotateX(Math.PI / 2);
        tmpGeos.push(ringGeo);
        const ring = new THREE.Mesh(ringGeo, mats.agedBrass);
        ring.position.set(cxp, chY, chZ);
        bakeGroup.add(ring);
        for (let ci = 0; ci < 6; ci++) {
          const ang = (ci / 6) * Math.PI * 2;
          const bxOff = Math.cos(ang) * 0.92;
          const bzOff = Math.sin(ang) * 0.92;
          addChurchBox(0.10, 0.22, 0.10, cxp + bxOff, chY + 0.14, chZ + bzOff, churchCandleMat);
        }
      }

      // Bake Low-Level Shadowed Interior Cone Lights (3 dim chandelier downlights + 1 dim altar sanctuary light)
      // Keeps interior light level low & atmospheric while casting crisp perspective shadows off pews, altar, pulpit, organ & walls!
      if (blockY !== 0) {
        for (let i = 0; i < churchInteriorCasters.length; i++) {
          churchInteriorCasters[i].matrix.elements[13] += blockY;
        }
      }
      const churchInteriorOccs = churchInteriorCasters.map(buildStaticOccluderRecord);
      const bakeChurchLight = (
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
        const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, 0);
        const cone: ConeLightData = {
          id: `${key}_church_${suffix}`,
          origin: new THREE.Vector3(wx, ly + blockY, wz),
          direction: localDirToWorld(dlx, dly, dlz, 0),
          cosInner: Math.cos(innerAng),
          cosOuter: Math.cos(outerAng),
          sinOuter: Math.sin(outerAng),
          range,
          color,
          intensity,
          isUnderground: false,
          includeDynamicDoors: false,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          churchInteriorOccs,
          cone,
          range + 6,
          -1,
          -1,
          0.025
        );
        return cone;
      };

      const churchLights: ConeLightData[] = [
        ...chandZOffs.map((chZOff, idx) =>
          bakeChurchLight(
            `chand_${idx}`,
            cxp,
            chY - 0.14,
            czp + chZOff,
            0,
            -1,
            0,
            0.56,
            1.46,
            17,
            0xffca7a,
            0.36
          )
        ),
        bakeChurchLight(
          'altar',
          cxp,
          chancelY + 3.4,
          altZ + 0.65,
          0,
          -0.95,
          -0.31,
          0.48,
          1.36,
          13,
          0xffd792,
          0.34
        ),
      ];

      // Register walkable sanctuary floor, raised chancel floor, front entry steps, and chancel steps!
      const churchFloors: HotelFloorSlab[] = [
        {
          minX: cxp - halfW + 0.3,
          maxX: cxp + halfW - 0.3,
          minZ: czp - 5.15,
          maxZ: czp + halfL + 0.2,
          y: floorY + blockY,
        },
        {
          minX: cxp - halfW + 0.3,
          maxX: cxp + halfW - 0.3,
          minZ: czp - halfL + 0.3,
          maxZ: czp - 5.15,
          y: chancelY + blockY,
        },
      ];
      const churchStairs: HotelStairFlight[] = [
        // Front limestone entry steps (z = czp + 12.2 -> czp + 10.2, y = 0.045 -> 0.68)
        {
          minX: cxp - 2.35,
          maxX: cxp + 2.35,
          minZ: czp + halfL,
          maxZ: czp + halfL + 2.15,
          yLow: 0.045 + blockY,
          yHigh: floorY + blockY,
          axis: 'z',
          dir: -1,
        },
        // Sanctuary chancel steps (z = czp - 3.95 -> czp - 5.15, y = 0.68 -> 1.18)
        {
          minX: cxp - 2.45,
          maxX: cxp + 2.45,
          minZ: czp - 5.15,
          maxZ: czp - 3.95,
          yLow: floorY + blockY,
          yHigh: chancelY + blockY,
          axis: 'z',
          dir: -1,
        },
      ];
      churchInterior = {
        worldX: cx,
        worldZ: cz,
        rotSteps: 0,
        minX: cxp - halfW,
        maxX: cxp + halfW,
        minZ: czp - halfL,
        maxZ: czp + halfL,
        ceilY: eaveY + roofRise + blockY,
        floors: churchFloors,
        stairs: churchStairs,
        isVisible: false,
        doorOpenAmount: 1,
        interiorOccluders: churchInteriorOccs,
        interiorLights: churchLights,
        interiorLightBaseIntensities: churchLights.map((l) => l.intensity),
        interiorLightBulbMat: churchCandleMat,
        organWorldPos: new THREE.Vector3(cx + orgX, chancelY + 2.4 + blockY, cz + orgZ),
      };
    } else if (centerVariant === 1) {
      // WALKABLE 1930s Country General Store & Post Office with false front, porch steps, striped awning & stocked interior!
      const sxp = -14.5;
      const szp = -14.5;
      const stW = 10.8;
      const stD = 8.4;
      const stHalfW = stW * 0.5; // 5.4
      const stHalfD = stD * 0.5; // 4.2
      const stWallT = 0.28;
      const stFloorY = 0.48;
      const stEaveY = 4.40;
      const stWallH = stEaveY - stFloorY;

      storeInteriorGroup = new THREE.Group();
      storeInteriorGroup.visible = false;
      blockGroup.add(storeInteriorGroup);

      const stIntRoot = new THREE.Group();
      const stIntBake = new THREE.Group();
      stIntBake.position.y = blockY;
      stIntRoot.add(stIntBake);
      const stIntGeos: THREE.BufferGeometry[] = [];
      const storeLightCasters: StaticShadowCaster[] = [];

      const addStIntBox = (
        bw: number,
        bh: number,
        bd: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        castShadow = false,
        ry = 0,
        uvRef = 6
      ) => {
        const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
        stIntGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        if (ry) m.rotation.y = ry;
        stIntBake.add(m);
        if (castShadow) {
          pushStaticBoxCaster(storeLightCasters, cx, cz, 0, px, py, pz, bw, bh, bd, 0, ry, 0);
        }
      };
      const addStIntCyl = (
        rt: number,
        rb: number,
        h: number,
        segs: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material
      ) => {
        const g = new THREE.CylinderGeometry(rt, rb, h, segs);
        stIntGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        stIntBake.add(m);
      };

      const addStoreWall = (wx: number, wy: number, wz: number, w: number, h: number, d: number, withCol = true) => {
        addBox(w, h, d, wx, wy, wz, mats.weatheredWood, 0, 0, 0, 5);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wy, wz, w, h, d);
        pushStaticBoxCaster(storeLightCasters, cx, cz, 0, wx, wy, wz, w, h, d);
        if (withCol) {
          colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, w * 0.5 + 0.05, d * 0.5 + 0.05, wy + h * 0.5, stFloorY - 0.15));
        }
      };

      const addStoreWindow = (
        wx: number,
        wyBot: number,
        wz: number,
        winW: number,
        winH: number,
        axis: 'NS' | 'EW',
        outSign: -1 | 1
      ) => {
        const wyMid = wyBot + winH * 0.5;
        if (axis === 'NS') {
          addBox(winW + 0.24, 0.10, 0.15, wx, wyBot - 0.05, wz + outSign * 0.17, whiteTrimMat, 0, 0, 0, 4);
          addBox(winW + 0.24, 0.11, 0.14, wx, wyBot + winH + 0.055, wz + outSign * 0.17, whiteTrimMat, 0, 0, 0, 4);
          addBox(0.065, winH - 0.02, stWallT + 0.04, wx - winW * 0.5, wyMid, wz, whiteTrimMat, 0, 0, 0, 3);
          addBox(0.065, winH - 0.02, stWallT + 0.04, wx + winW * 0.5, wyMid, wz, whiteTrimMat, 0, 0, 0, 3);
          addBox(0.05, winH - 0.04, 0.068, wx, wyMid, wz, whiteTrimMat, 0, 0, 0, 2);
          addBox(winW - 0.04, 0.05, 0.048, wx, wyMid, wz, whiteTrimMat, 0, 0, 0, 2);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, 0.05, winH - 0.04, 0.068);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, winW - 0.04, 0.05, 0.048);
          pushStaticBoxCaster(storeLightCasters, cx, cz, 0, wx, wyMid, wz, 0.05, winH - 0.04, 0.068);
          pushStaticBoxCaster(storeLightCasters, cx, cz, 0, wx, wyMid, wz, winW - 0.04, 0.05, 0.048);
          addBox(winW - 0.08, winH - 0.08, 0.016, wx, wyMid, wz, clearShopGlassMat, 0, 0, 0, 2);
        } else {
          addBox(0.15, 0.10, winW + 0.24, wx + outSign * 0.17, wyBot - 0.05, wz, whiteTrimMat, 0, 0, 0, 4);
          addBox(0.14, 0.11, winW + 0.24, wx + outSign * 0.17, wyBot + winH + 0.055, wz, whiteTrimMat, 0, 0, 0, 4);
          addBox(stWallT + 0.04, winH - 0.02, 0.065, wx, wyMid, wz - winW * 0.5, whiteTrimMat, 0, 0, 0, 3);
          addBox(stWallT + 0.04, winH - 0.02, 0.065, wx, wyMid, wz + winW * 0.5, whiteTrimMat, 0, 0, 0, 3);
          addBox(0.068, winH - 0.04, 0.05, wx, wyMid, wz, whiteTrimMat, 0, 0, 0, 2);
          addBox(0.048, 0.05, winW - 0.04, wx, wyMid, wz, whiteTrimMat, 0, 0, 0, 2);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, 0.068, winH - 0.04, 0.05);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, 0.048, 0.05, winW - 0.04);
          pushStaticBoxCaster(storeLightCasters, cx, cz, 0, wx, wyMid, wz, 0.068, winH - 0.04, 0.05);
          pushStaticBoxCaster(storeLightCasters, cx, cz, 0, wx, wyMid, wz, 0.048, 0.05, winW - 0.04);
          addBox(0.016, winH - 0.08, winW - 0.08, wx, wyMid, wz, clearShopGlassMat, 0, 0, 0, 2);
        }
      };

      // Stone foundation plinth (y = 0.02..0.40) + interior plank floor (y = 0.40..0.48) + doorway sill
      addBox(stW + 0.28, 0.38, stD + 0.28, sxp, 0.21, szp, stoneWallMat, 0, 0, 0, 6);
      addStIntBox(stW - stWallT, 0.08, stD - stWallT, sxp, stFloorY - 0.04, szp, interiorPlankLamMat, false, 0, 5);
      addBox(1.84, 0.08, stWallT, sxp, stFloorY - 0.04, szp + stHalfD, darkTimberMat, 0, 0, 0, 3);

      // Pierced South Front Wall (z = szp + 4.20): 1.80m open centered doorway + twin 2.60m x 1.75m display windows!
      // Doorway lintel (x in [-0.90, +0.90], y = 2.96..4.40)
      addStoreWall(sxp, 2.96 + (stEaveY - 2.96) * 0.5, szp + stHalfD, 1.80, stEaveY - 2.96, stWallT, false);
      for (const sgn of [-1, 1] as const) {
        // Inner pier flanking door (0.90..1.70, len 0.80)
        addStoreWall(sxp + sgn * 1.30, stFloorY + stWallH * 0.5, szp + stHalfD, 0.80, stWallH, stWallT);
        // Display window bay (1.70..4.30, center ±3.00, w = 2.60, y = 1.18..2.93)
        addStoreWall(sxp + sgn * 3.00, stFloorY + 0.35, szp + stHalfD, 2.60, 0.70, stWallT);
        addStoreWall(sxp + sgn * 3.00, 2.93 + (stEaveY - 2.93) * 0.5, szp + stHalfD, 2.60, stEaveY - 2.93, stWallT, false);
        addStoreWindow(sxp + sgn * 3.00, 1.18, szp + stHalfD, 2.60, 1.75, 'NS', 1);
        // Outer corner pier (4.30..5.40, len 1.10)
        addStoreWall(sxp + sgn * 4.85, stFloorY + stWallH * 0.5, szp + stHalfD, 1.10, stWallH, stWallT);
      }
      // Swung-open paneled mahogany front door leaf inward on west jamb
      addBox(0.08, 2.44, 1.36, sxp - 0.78, stFloorY + 1.24, szp + stHalfD - 0.74, mats.mahoganyWood, -0.22, 0, 0, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp - 0.78, stFloorY + 1.24, szp + stHalfD - 0.74, 0.08, 2.44, 1.36, 0, -0.22, 0);
      pushStaticBoxCaster(storeLightCasters, cx, cz, 0, sxp - 0.78, stFloorY + 1.24, szp + stHalfD - 0.74, 0.08, 2.44, 1.36, 0, -0.22, 0);

      // North Solid Back Wall
      addStoreWall(sxp, stFloorY + stWallH * 0.5, szp - stHalfD, stW, stWallH, stWallT);

      // East & West Side Walls (trimmed cleanly between inner faces of N/S walls, each with a transparent framed window!)
      const stInnerD = stD - stWallT;
      for (const sgn of [-1, 1] as const) {
        const wx = sxp + sgn * stHalfW;
        const winL = 1.60;
        const pLen = (stInnerD - winL) * 0.5;
        addStoreWall(wx, stFloorY + stWallH * 0.5, szp - winL * 0.5 - pLen * 0.5, stWallT, stWallH, pLen);
        addStoreWall(wx, stFloorY + stWallH * 0.5, szp + winL * 0.5 + pLen * 0.5, stWallT, stWallH, pLen);
        addStoreWall(wx, stFloorY + 0.42, szp, stWallT, 0.84, winL);
        addStoreWall(wx, 2.74 + (stEaveY - 2.74) * 0.5, szp, stWallT, stEaveY - 2.74, winL, false);
        addStoreWindow(wx, 1.32, szp, winL, 1.42, 'EW', sgn);
      }

      // Flat Roof Slab + False-Front Clapboard Parapet Facade & Mahogany Crown Cornice
      addBox(stW + 0.16, 0.24, stD + 0.16, sxp, stEaveY + 0.12, szp, roofShingles[0], 0, 0, 0, 6);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp, stEaveY + 0.12, szp, stW + 0.16, 0.24, stD + 0.16);
      pushStaticBoxCaster(storeLightCasters, cx, cz, 0, sxp, stEaveY + 0.12, szp, stW + 0.16, 0.24, stD + 0.16);
      addBox(11.0, 1.68, 0.42, sxp, 5.26, szp + 4.10, houseSidings[0], 0, 0, 0, 5);
      addBox(11.3, 0.24, 0.62, sxp, 6.20, szp + 4.10, mats.mahoganyWood, 0, 0, 0, 5);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp, 5.26, szp + 4.10, 11.0, 1.80, 0.45);

      // Wooden Front Porch Deck (strictly outside South outer wall: z in [szp + 4.34, szp + 6.50], top y = 0.48 -> zero coplanar!)
      addBox(10.84, 0.44, 2.16, sxp, 0.26, szp + 5.42, mats.crateWood, 0, 0, 0, 5);
      addBox(10.92, 0.16, 2.48, sxp, 3.40, szp + 5.46, mats.awningStripedBurgundy, 0, 0.10, 0, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp, 3.40, szp + 5.46, 10.92, 0.18, 2.48, 0.10, 0, 0);
      pushStaticBoxCaster(storeLightCasters, cx, cz, 0, sxp, 3.40, szp + 5.46, 10.92, 0.18, 2.48, 0.10, 0, 0);
      // 3 non-overlapping wooden porch steps (x in [sxp - 1.5, sxp + 1.5], z = szp + 6.50 .. szp + 7.46)
      for (let si = 0; si < 3; si++) {
        const topY = THREE.MathUtils.lerp(0.18, stFloorY, si / 2);
        const stepZ = szp + 7.30 - si * 0.32;
        addBox(3.0, topY, 0.32, sxp, topY * 0.5, stepZ, mats.crateWood, 0, 0, 0, 4);
      }
      for (const px of [-4.8, -1.6, 1.6, 4.8]) {
        addBox(0.16, 2.86, 0.16, sxp + px, stFloorY + 1.43, szp + 6.35, whiteTrimMat, 0, 0, 0, 3);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp + px, stFloorY + 1.43, szp + 6.35, 0.16, 2.86, 0.16);
        pushStaticBoxCaster(storeLightCasters, cx, cz, 0, sxp + px, stFloorY + 1.43, szp + 6.35, 0.16, 2.86, 0.16);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp + px, szp + 6.35, 0.14, 0.14, 3.5, 0.2));
      }
      // Porch wooden supply crates tucked at outer ends (clear of wide front steps & doorway!)
      addBox(0.75, 0.72, 0.75, sxp - 4.1, stFloorY + 0.36, szp + 5.3, mats.crateWood, 0, 0, 0, 3);
      addBox(0.68, 0.65, 0.68, sxp + 4.1, stFloorY + 0.325, szp + 5.4, mats.crateWood, 0, 0, 0, 3);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp - 4.1, szp + 5.3, 0.44, 0.44, stFloorY + 0.9, stFloorY - 0.1));
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp + 4.1, szp + 5.4, 0.40, 0.40, stFloorY + 0.8, stFloorY - 0.1));

      // Walkable General Store & Post Office Interior (inside proximity-culled storeInteriorGroup!)
      // Ceiling beams + plaster ceiling soffit
      addStIntBox(stW - stWallT, 0.06, stD - stWallT, sxp, stEaveY - 0.03, szp, interiorPlasterLamMat, false, 0, 5);
      for (const jx of [-3.4, -1.1, 1.1, 3.4]) {
        addStIntBox(0.16, 0.18, stInnerD - 0.04, sxp + jx, stEaveY - 0.15, szp, interiorTimberLamMat, false, 0, 4);
      }
      // Long oak general-store sales counter along the North rear half (leaving spacious 5m+ walkable shop floor!)
      addStIntBox(6.8, 0.96, 0.92, sxp - 0.6, stFloorY + 0.48, szp - 1.55, mats.mahoganyWood, true, 0, 4);
      addStIntBox(7.0, 0.07, 1.04, sxp - 0.6, stFloorY + 0.995, szp - 1.55, interiorPlankLamMat, false, 0, 4);
      // Brass cash register & parcel scale on counter
      addStIntBox(0.46, 0.36, 0.38, sxp - 2.2, stFloorY + 1.21, szp - 1.55, mats.agedBrass, false, 0.08, 2);
      addStIntBox(0.38, 0.24, 0.32, sxp + 0.9, stFloorY + 1.15, szp - 1.55, mats.agedBrass, false, -0.1, 2);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp - 0.6, szp - 1.55, 3.55, 0.56, stFloorY + 1.3, stFloorY - 0.1));

      // Post-Office wooden mail cubbies & stocked apothecary/grocery wall shelving along North back wall
      addStIntBox(8.6, 2.35, 0.48, sxp - 0.2, stFloorY + 1.175, szp - stHalfD + 0.40, interiorTimberLamMat, true, 0, 4);
      for (let row = 0; row < 4; row++) {
        const sy = stFloorY + 0.52 + row * 0.48;
        for (let col = 0; col < 8; col++) {
          const gMat = col % 3 === 0 ? goodsRedLamMat : col % 3 === 1 ? goodsBlueLamMat : goodsGoldLamMat;
          addStIntBox(0.48, 0.28, 0.30, sxp - 3.6 + col * 1.02, sy, szp - stHalfD + 0.66, gMat, false, 0, 2);
        }
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp - 0.2, szp - stHalfD + 0.46, 4.4, 0.34, stFloorY + 2.4, stFloorY - 0.1));

      // Stocked dry-goods shelving along West & East interior walls (south of side windows)
      for (const sgn of [-1, 1] as const) {
        const shfX = sxp + sgn * (stHalfW - 0.42);
        addStIntBox(0.46, 2.05, 2.4, shfX, stFloorY + 1.025, szp + 2.1, interiorTimberLamMat, true, 0, 3);
        for (let row = 0; row < 3; row++) {
          const gMat = row === 0 ? goodsGoldLamMat : row === 1 ? goodsRedLamMat : goodsBlueLamMat;
          addStIntBox(0.28, 0.26, 1.9, shfX - sgn * 0.14, stFloorY + 0.56 + row * 0.52, szp + 2.1, gMat, false, 0, 2);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, shfX, szp + 2.1, 0.32, 1.26, stFloorY + 2.1, stFloorY - 0.1));
      }

      // Cracker barrel, flour crate & cast-iron potbelly stove with stovepipe in NE corner
      addStIntCyl(0.36, 0.40, 0.88, 10, sxp - 3.4, stFloorY + 0.44, szp + 0.4, mats.crateWood);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp - 3.4, szp + 0.4, 0.44, 0.44, stFloorY + 1.0, stFloorY - 0.1));
      addStIntCyl(0.34, 0.38, 1.08, 10, sxp + 4.15, stFloorY + 0.54, szp - 2.6, darkIronMat);
      addStIntCyl(0.09, 0.09, 2.75, 8, sxp + 4.15, stFloorY + 2.44, szp - 2.6, darkIronMat);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp + 4.15, szp - 2.6, 0.46, 0.46, stEaveY, stFloorY - 0.1));

      // Two dim, warm hanging enamel store lamps casting window-grid & doorway shadows out onto the porch!
      const storeLampPos: Array<[number, number, number, number, number, number]> = [
        [sxp - 1.6, stFloorY + 2.95, szp + 0.9, -0.10, -0.42, 0.90],
        [sxp + 1.6, stFloorY + 2.95, szp + 0.9, 0.10, -0.42, 0.90],
      ];
      for (let li = 0; li < storeLampPos.length; li++) {
        const [lx, ly, lz] = storeLampPos[li];
        addStIntCyl(0.02, 0.02, 0.78, 6, lx, ly + 0.50, lz, darkIronMat);
        const sG = new THREE.ConeGeometry(0.30, 0.20, 10, 1, false);
        stIntGeos.push(sG);
        const sM = new THREE.Mesh(sG, enamelShadeMat);
        sM.position.set(lx, ly + 0.11, lz);
        stIntBake.add(sM);
        const bG = new THREE.SphereGeometry(0.09, 7, 5);
        stIntGeos.push(bG);
        const bM = new THREE.Mesh(bG, warmLampBulbMat);
        bM.position.set(lx, ly + 0.01, lz);
        stIntBake.add(bM);
      }

      const stBakedParts = bakeGroupToParts(stIntRoot, (g) => g);
      for (let i = 0; i < stIntGeos.length; i++) stIntGeos[i].dispose();
      for (let i = 0; i < stBakedParts.length; i++) {
        const m = new THREE.Mesh(stBakedParts[i].geo, stBakedParts[i].mat);
        m.castShadow = false;
        m.receiveShadow = true;
        storeInteriorGroup.add(m);
      }

      if (blockY !== 0) {
        for (let i = 0; i < storeLightCasters.length; i++) {
          storeLightCasters[i].matrix.elements[13] += blockY;
        }
      }
      const storeOccs = storeLightCasters.map(buildStaticOccluderRecord);
      const storeLights: ConeLightData[] = storeLampPos.map(([lx, ly, lz, dx, dy, dz], li) => {
        const ox = cx + lx;
        const oy = ly - 0.08 + blockY;
        const oz = cz + lz;
        const dir = new THREE.Vector3(dx, dy, dz).normalize();
        const outerRad = THREE.MathUtils.degToRad(70);
        const cone: ConeLightData = {
          id: `village_store_${bx}_${bz}_${li}`,
          origin: new THREE.Vector3(ox, oy, oz),
          direction: dir,
          cosInner: Math.cos(THREE.MathUtils.degToRad(32)),
          cosOuter: Math.cos(outerRad),
          sinOuter: Math.sin(outerRad),
          range: 17.0,
          color: 0xffb766,
          intensity: 0.30,
          isUnderground: false,
          includeDynamicVehicles: false,
        };
        const filtered = storeOccs.filter((occ) => {
          if (occ.sphereRadius >= 3.2) return true;
          const ddx = occ.sphereCenter.x - ox;
          const ddy = occ.sphereCenter.y - oy;
          const ddz = occ.sphereCenter.z - oz;
          return ddx * ddx + ddy * ddy + ddz * ddz > 0.55 * 0.55;
        });
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(filtered, cone, 20.0, -1, -1, 0.035);
        return cone;
      });

      churchInterior = {
        worldX: cx,
        worldZ: cz,
        rotSteps: 0,
        minX: sxp - stHalfW - 0.4,
        maxX: sxp + stHalfW + 0.4,
        minZ: szp - stHalfD - 0.4,
        maxZ: szp + 7.6,
        ceilY: stEaveY + 1.8 + blockY,
        floors: [
          {
            minX: sxp - stHalfW + 0.14,
            maxX: sxp + stHalfW - 0.14,
            minZ: szp - stHalfD + 0.14,
            maxZ: szp + 6.50,
            y: stFloorY + blockY,
          },
        ],
        stairs: [
          {
            minX: sxp - 1.55,
            maxX: sxp + 1.55,
            minZ: szp + 6.45,
            maxZ: szp + 7.52,
            axis: 'z',
            dir: -1,
            yLow: 0.045 + blockY,
            yHigh: stFloorY + blockY,
          },
        ],
        isVisible: false,
        doorOpenAmount: 1,
        interiorOccluders: storeOccs,
        interiorLights: storeLights,
      };

      pushRainShelterBox(rainShelters, cx, cz, 0, sxp, szp + 1.15, stHalfW + 0.3, stHalfD + 1.4, -0.5, stEaveY + 0.3);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, sxp, szp + 0.8, 5.8, 5.6, 6.6, 0));

      // Parked vintage delivery truck nearby (clear of front porch steps!)
      const truck = build1920sTruck(mats, { variantIdx: Math.abs(bx + bz), withCargo: true });
      truck.position.set(sxp + 7.4, 0.045 + blockY, szp + 6.4);
      truck.rotation.y = 0.25;
      surfaceGroup.add(truck);
      push1920sTruckCasters(staticCasters, cx, cz, 0, sxp + 7.4, szp + 6.4, 0.25);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp + 7.4, szp + 6.4, 1.5, 3.4, 2.6, 0));
      pushLightAnchor(lightAnchors, cx, cz, 0, sxp, 3.10, szp + 0.5, 0xffc670, 8.0, 16, 1.65, rng() * 6.28, false);
      pushLightAnchor(lightAnchors, cx, cz, 0, sxp, 3.10, szp + 5.6, 0xffc670, 7.0, 15, 1.65, rng() * 6.28, false);
    } else {
      // Stone Village Wishing Well & Signpost Green at (0, 0)
      addCyl(1.45, 1.6, 1.05, 10, 0, 0.56, 0, stoneWallMat);
      addBox(0.16, 1.9, 0.16, -1.2, 1.89, 0, mats.weatheredWood);
      addBox(0.16, 1.9, 0.16, 1.2, 1.89, 0, mats.weatheredWood);
      const wellRoof = createGablePrismGeometry(2.9, 1.15, 2.2);
      tmpGeos.push(wellRoof);
      const wrMesh = new THREE.Mesh(wellRoof, roofShingles[1]);
      wrMesh.position.set(0, 2.79, 0);
      bakeGroup.add(wrMesh);
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, 0, 0, 0.56, 0, 1.52, 1.05, 1.52);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, -1.2, 1.89, 0, 0.16, 1.9, 0.16);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 1.2, 1.89, 0, 0.16, 1.9, 0.16);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, 3.25, 0, 2.9, 0.9, 2.2);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 0, 0, 1.65, 1.65, 3.8, 0));
    }

    // 3-4 Detailed Country Cottages facing the central village lanes (all with walkable furnished interiors!)
    const villageInteriorGroup = storeInteriorGroup ?? new THREE.Group();
    if (!storeInteriorGroup) {
      villageInteriorGroup.visible = false;
      blockGroup.add(villageInteriorGroup);
    }
    const cottageDeferredParent = new THREE.Group();
    cottageDeferredParent.position.y = blockY;
    villageInteriorGroup.add(cottageDeferredParent);
    const deferredInteriorSteps: Array<() => void> = [];

    const cottageIntRoot = new THREE.Group();
    const cottageIntBake = new THREE.Group();
    cottageIntBake.position.y = blockY;
    cottageIntRoot.add(cottageIntBake);
    const cottageIntTmpGeos: THREE.BufferGeometry[] = [];
    const cottageInteriorCasters: StaticShadowCaster[] = [];
    const cottageFloors: HotelFloorSlab[] = [];
    const cottageStairs: HotelStairFlight[] = [];
    const cottageLightSpecs: MidtownHouseLightSpec[] = [];
    const cottageBctx: MidtownHouseInteriorCtx = {
      cx,
      cz,
      rotSteps: 0,
      mats,
      imats: midtownImats,
      extGroup: bakeGroup,
      tmpExtGeos: tmpGeos,
      intGroup: cottageIntBake,
      tmpIntGeos: cottageIntTmpGeos,
      colliders,
      staticCasters,
      interiorCasters: cottageInteriorCasters,
      floors: cottageFloors,
      stairs: cottageStairs,
      lightSpecs: cottageLightSpecs,
      pushStaticBoxCaster,
      deferredInteriorSteps,
      deferredIntParent: cottageDeferredParent,
      deferredYOffset: blockY,
    };

    const cottageLots: Array<{ x: number; z: number; yaw: number }> = [
      { x: 15.0, z: -15.0, yaw: 0 },
      { x: -15.0, z: 15.0, yaw: Math.PI },
      { x: 15.0, z: 15.0, yaw: Math.PI },
      { x: 17.5, z: -15.0, yaw: -Math.PI / 2 },
    ];
    // Include NW cottage when village green is at center (variant 2)
    const activeLots =
      centerVariant === 2
        ? [
            { x: -15.5, z: -15.5, yaw: 0 },
            { x: 15.5, z: -15.5, yaw: 0 },
            { x: -15.5, z: 15.5, yaw: Math.PI },
            { x: 15.5, z: 15.5, yaw: Math.PI },
          ]
        : cottageLots.slice(0, 3);

    for (let i = 0; i < activeLots.length; i++) {
      const lot = activeLots[i];
      const cottageHash = hashCoords(seed, bx * 23 + i, bz * 19 + (lot.z > 0 ? 1 : 0), 751);
      appendDetailedHouse(
        bakeGroup,
        tmpGeos,
        colliders,
        staticCasters,
        lightAnchors,
        cx,
        cz,
        0,
        lot.x,
        lot.z,
        lot.yaw,
        0.045,
        {
          width: 8.2 + rng() * 1.4,
          depth: 7.3 + rng() * 0.9,
          stories: rng() > 0.65 ? 2 : 1,
          sidingMat: houseSidings[Math.floor(rng() * houseSidings.length)],
          roofMat: roofShingles[Math.floor(rng() * roofShingles.length)],
          shutterMat: shutterMats[Math.floor(rng() * shutterMats.length)],
          addDormer: rng() > 0.35,
          addFence: true,
          addPorchLight: true,
          rainSpouts,
          rainShelters,
          walkableInterior: {
            bctx: cottageBctx,
            houseHash: cottageHash,
            hasBackDoor: true,
          },
          rng,
        }
      );
      // Kitchen vegetable garden bed + stacked firewood next to cottage
      const gx = lot.x + (lot.x < 0 ? -7.2 : 7.2);
      if (Math.abs(gx) < 26) {
        addBox(3.8, 0.14, 5.2, gx, 0.08, lot.z, plowedSoilMat);
        for (let r = -1; r <= 1; r++) {
          addBox(0.55, 0.32, 4.4, gx + r * 1.05, 0.28, lot.z, cornGreenMat);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, gx + r * 1.05, 0.28, lot.z, 0.55, 0.32, 4.4);
        }
        addBox(1.4, 0.78, 0.72, gx, 0.42, lot.z + 3.4, mats.weatheredWood);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, gx, 0.42, lot.z + 3.4, 1.4, 0.78, 0.72);
      }
    }

    // Dry-stone walls bordering village lanes (trimmed cleanly clear of West Rail tracks & sidings!)
    for (const sgn of [-1, 1] as const) {
      for (const wzOff of [-28.5, 28.5] as const) {
        let xMin = sgn < 0 ? -25.0 : 7.0;
        let xMax = sgn < 0 ? -7.0 : 25.0;
        while (xMin < xMax - 1.0 && isPointInWestRailClearance(cx + xMin, cz + wzOff, 0.5)) xMin += 1.0;
        while (xMax > xMin + 1.0 && isPointInWestRailClearance(cx + xMax, cz + wzOff, 0.5)) xMax -= 1.0;
        if (xMax - xMin >= 2.0) {
          addBox(xMax - xMin, 0.85, 0.55, (xMin + xMax) * 0.5, 0.44, wzOff, stoneWallMat);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, (xMin + xMax) * 0.5, 0.44, wzOff, xMax - xMin, 0.85, 0.55);
        }
      }
    }

    // Rustic village lantern posts
    for (const [lx, lz] of [
      [-4.2, 4.2],
      [4.2, -4.2],
    ] as const) {
      addBox(0.18, 3.6, 0.18, lx, 1.8, lz, mats.weatheredWood);
      addBox(0.65, 0.14, 0.14, lx + 0.24, 3.45, lz, darkIronMat);
      addBox(0.28, 0.34, 0.28, lx + 0.52, 3.22, lz, mats.windowWarmLit);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, 1.8, lz, 0.18, 3.6, 0.18);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, lx + 0.24, 3.45, lz, 0.65, 0.14, 0.14);
      pushLightAnchor(lightAnchors, cx, cz, 0, lx + 0.52, 3.2, lz, 0xffc66e, 14, 24, 1.55, rng() * 6.28, false);
    }

    // Country shade trees around perimeter & village green
    const trunkMats: THREE.Matrix4[] = [];
    const leafPrimary: THREE.Matrix4[] = [];
    const leafAccent: THREE.Matrix4[] = [];
    for (const [tx, tz] of [
      [-26.0, -24.0],
      [-26.0, -6.0],
      [-26.0, 8.0],
      [-26.0, 24.0],
      [26.0, -24.0],
      [26.0, -7.0],
      [26.0, 8.0],
      [26.0, 24.0],
      [-6.5, -26.0],
      [7.0, 26.0],
    ] as const) {
      if (isPointInWestRailClearance(cx + tx, cz + tz, 3.6)) continue;
      pushDetailedTree(
        trunkMats,
        leafPrimary,
        leafAccent,
        tx,
        tz,
        0.04,
        1.0 + rng() * 0.35,
        rng,
        rng() > 0.72 ? 'cypress' : 'oak',
        { casters: staticCasters, cx, cz, rotSteps: 0 }
      );
    }

    if (blockY !== 0) {
      for (let i = 0; i < colliders.length; i++) {
        colliders[i].minY = (colliders[i].minY ?? 0) + blockY;
        colliders[i].maxY += blockY;
      }
      for (let i = 0; i < staticCasters.length; i++) {
        staticCasters[i].matrix.elements[13] += blockY;
      }
      for (let i = 0; i < cottageInteriorCasters.length; i++) {
        cottageInteriorCasters[i].matrix.elements[13] += blockY;
      }
      for (let i = 0; i < cottageFloors.length; i++) {
        cottageFloors[i].y += blockY;
      }
      for (let i = 0; i < cottageStairs.length; i++) {
        cottageStairs[i].yLow += blockY;
        cottageStairs[i].yHigh += blockY;
      }
      for (let i = 0; i < cottageLightSpecs.length; i++) {
        cottageLightSpecs[i].y += blockY;
        cottageLightSpecs[i].floorMinY += blockY;
        cottageLightSpecs[i].floorMaxY += blockY;
      }
      for (let i = 0; i < lightAnchors.length; i++) {
        lightAnchors[i].worldPos.y += blockY;
      }
      for (let i = 0; i < rainSpouts.length; i++) {
        rainSpouts[i].y += blockY;
        rainSpouts[i].groundY += blockY;
      }
      for (let i = 0; i < rainShelters.length; i++) {
        rainShelters[i].minY += blockY;
        rainShelters[i].maxY += blockY;
      }
    }

    const bakedParts = bakeGroupToParts(rootBakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const mat = bakedParts[i].mat;
      const isTransparent = !Array.isArray(mat) && Boolean(mat.transparent);
      const mesh = new THREE.Mesh(bakedParts[i].geo, mat);
      mesh.castShadow = !isSoftwareGl && !isTransparent;
      mesh.receiveShadow = !isTransparent;
      surfaceGroup.add(mesh);
    }

    const bakedCottageIntParts = bakeGroupToParts(cottageIntRoot, (g) => g);
    for (let i = 0; i < cottageIntTmpGeos.length; i++) cottageIntTmpGeos[i].dispose();
    for (let i = 0; i < bakedCottageIntParts.length; i++) {
      const mesh = new THREE.Mesh(bakedCottageIntParts[i].geo, bakedCottageIntParts[i].mat);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      villageInteriorGroup.add(mesh);
    }

    const addInst = (mesh: THREE.InstancedMesh) => {
      mesh.position.y = blockY;
      surfaceGroup.add(mesh);
    };
    if (trunkMats.length > 0) addInst(buildInstancedMeshFromMatrices(unitCylGeo, barkMat, trunkMats));
    if (leafPrimary.length > 0) addInst(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageOakMat, leafPrimary));
    if (leafAccent.length > 0) addInst(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageAutumnMat, leafAccent));

    // 1 Country villager on interior village gravel lanes / central green (after blockY shift, clear of church/cottages/well)
    const rawVillageSpots = [
      { x: -11.0, z: 1.1, y: blockY + 0.07, rotY: 0.7 + rng() * 0.9, withLetter: false },
      { x: 11.0, z: -1.1, y: blockY + 0.07, rotY: -2.1 + rng() * 0.9, withLetter: false },
      { x: 1.1, z: 11.5, y: blockY + 0.07, rotY: -0.4 + rng() * 0.8, withLetter: false },
      { x: -1.1, z: -11.5, y: blockY + 0.07, rotY: 2.5 + rng() * 0.8, withLetter: false },
      { x: 4.8, z: 3.4, y: blockY + 0.078, rotY: -1.2 + rng() * 0.8, withLetter: false },
      { x: -4.8, z: -3.4, y: blockY + 0.078, rotY: 1.2 + rng() * 0.8, withLetter: false },
    ];
    const villageStart = Math.abs(hashCoords(seed, bx, bz, 877)) % rawVillageSpots.length;
    const orderedVillageSpots = [
      ...rawVillageSpots.slice(villageStart),
      ...rawVillageSpots.slice(0, villageStart),
    ];
    placeStreetCrowdAndLetters(
      surfaceGroup,
      orderedVillageSpots,
      bx,
      bz,
      cx,
      cz,
      0,
      key,
      centerVariant === 0 ? 'Countryside Parish Village' : 'Countryside Village',
      rng,
      artifacts,
      lightAnchors,
      staticCasters,
      { zone: 'country', maxCount: 1, colliders, colliderPad: 0.75 }
    );

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const syncFloorsEnd = cottageFloors.length;
    const syncStairsEnd = cottageStairs.length;
    if (churchInterior) {
      churchInterior.minX = -26.0;
      churchInterior.maxX = 26.0;
      churchInterior.minZ = -26.0;
      churchInterior.maxZ = 26.0;
      churchInterior.ceilY = Math.max(churchInterior.ceilY ?? 14.0, 11.0 + blockY);
      churchInterior.floors.push(...cottageFloors);
      churchInterior.stairs.push(...cottageStairs);
      if (!churchInterior.interiorOccluders) {
        churchInterior.interiorOccluders = [];
      }
      if (!churchInterior.interiorLights) {
        churchInterior.interiorLights = [];
      }
    } else {
      churchInterior = {
        worldX: cx,
        worldZ: cz,
        rotSteps: 0,
        minX: -26.0,
        maxX: 26.0,
        minZ: -26.0,
        maxZ: 26.0,
        ceilY: 11.0 + blockY,
        floors: cottageFloors,
        stairs: cottageStairs,
        isVisible: false,
        doorOpenAmount: 1,
        interiorOccluders: [],
        interiorLights: [],
      };
    }
    const villageInteriorZone = churchInterior;

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, -1, cz - 38),
      new THREE.Vector3(cx + 38, 30 + blockY, cz + 38)
    );

    const record: CityBlockRecord = {
      key,
      bx,
      bz,
      kind: 'village',
      name: centerVariant === 0 ? 'Countryside Parish Village' : 'Countryside Village',
      group: blockGroup,
      surfaceGroup,
      hotelInteriorGroup: villageInteriorGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      hotelInterior: villageInteriorZone,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      rainSpouts,
      rainShelters,
      lightAnchors,
      deferredInteriorSteps,
    };

    deferredInteriorSteps.push(() => {
      if (villageInteriorZone.floors !== cottageFloors) {
        for (let i = syncFloorsEnd; i < cottageFloors.length; i++) {
          villageInteriorZone.floors.push(cottageFloors[i]);
        }
      }
      if (villageInteriorZone.stairs !== cottageStairs) {
        for (let i = syncStairsEnd; i < cottageStairs.length; i++) {
          villageInteriorZone.stairs.push(cottageStairs[i]);
        }
      }
      const cottageInteriorShadow = finalizeBlockShadowMesh(cottageInteriorCasters, 22);
      cottageInteriorShadow.mesh.visible = villageInteriorZone.isVisible;
      record.hotelInteriorShadowMesh = cottageInteriorShadow.mesh;
      const cottageInteriorOccs = cottageInteriorCasters.map(buildStaticOccluderRecord);
      villageInteriorZone.interiorOccluders!.push(...cottageInteriorOccs);
      const lightOccPool: StaticOccluderRecord[] = [...surfaceOccluders, ...cottageInteriorOccs];
      const targetLights = villageInteriorZone.interiorLights!;
      const LIGHTS_PER_STEP = 4;
      for (let start = 0; start < cottageLightSpecs.length; start += LIGHTS_PER_STEP) {
        const end = Math.min(cottageLightSpecs.length, start + LIGHTS_PER_STEP);
        deferredInteriorSteps.push(() => {
          bakeMidtownHouseInteriorLightRange(
            key,
            cx,
            cz,
            0,
            cottageLightSpecs,
            lightOccPool,
            start,
            end,
            targetLights
          );
        });
      }
    });

    return record;
  }

  /**
   * 4. COUNTRY: Varied Detailed Farm Field Blocks (`farm`)
   * 4 distinct archetypes: Golden Wheat & Red Barn, Corn & Vegetable Row-Crops,
   * Apple/Fruit Orchard & Cider Press, and Stone-Wall Pasture & Stable.
   */
  function buildFarmBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);
    const hotelInteriorGroup = new THREE.Group();
    hotelInteriorGroup.visible = false;
    blockGroup.add(hotelInteriorGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainShelters: RainShelterBox[] = [];
    const staticCasters: StaticShadowCaster[] = [];
    const interiorCasters: StaticShadowCaster[] = [];
    const interiorFloors: HotelFloorSlab[] = [];
    const interiorStairs: HotelStairFlight[] = [];
    const interiorLightSpecs: Array<{
      x: number;
      y: number;
      z: number;
      dx: number;
      dy: number;
      dz: number;
      innerDeg: number;
      outerDeg: number;
      range: number;
      color: number;
      intensity: number;
      hangH: number;
    }> = [];
    const windmillRotors: Array<{ rotor: THREE.Object3D; phase: number }> = [];
    const ladders: WorldLadder[] = [];

    const isMonoLoopBlock = isYellowMonorailNorthLoop(bx, bz);
    const farmType = isMonoLoopBlock ? 3 : hashCoords(seed, bx, bz, 331) % 4;

    const blockY = getCountryBlockElevation(seed, bx, bz);
    const rootBakeGroup = new THREE.Group();
    const bakeGroup = new THREE.Group();
    bakeGroup.position.y = blockY;
    rootBakeGroup.add(bakeGroup);
    const tmpGeos: THREE.BufferGeometry[] = [];

    const intRootBakeGroup = new THREE.Group();
    const intBakeGroup = new THREE.Group();
    intBakeGroup.position.y = blockY;
    intRootBakeGroup.add(intBakeGroup);
    const intTmpGeos: THREE.BufferGeometry[] = [];

    // Interlocking 2m-segmented wobbly dirt perimeter road following country terrain heightfield
    const roadGeo = buildWobblyCountryRoadGeo(bx, bz, cx, cz);
    tmpGeos.push(roadGeo);
    rootBakeGroup.add(new THREE.Mesh(roadGeo, dirtRoadMat));

    const addBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      ry = 0,
      rx = 0,
      rz = 0,
      uvRef = 14
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      bakeGroup.add(m);
    };
    const addCyl = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = new THREE.CylinderGeometry(rt, rb, h, segs);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      bakeGroup.add(m);
    };
    const addIntBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      castLightShadow = false,
      ry = 0,
      rx = 0,
      rz = 0,
      uvRef = 8
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
      intTmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      intBakeGroup.add(m);
      if (castLightShadow) {
        pushStaticBoxCaster(interiorCasters, cx, cz, 0, px, py, pz, bw, bh, bd, rx, ry, rz);
      }
    };
    const addIntCyl = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = new THREE.CylinderGeometry(rt, rb, h, segs);
      intTmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      intBakeGroup.add(m);
    };

    /** Adds a pierced framed transparent window (with cross-mullions casting crisp shadows!) into an exterior wall opening. */
    const addFarmFramedWindow = (
      wx: number,
      wyBot: number,
      wz: number,
      winW: number,
      winH: number,
      wallT: number,
      axis: 'NS' | 'EW',
      outSign: -1 | 1
    ) => {
      const wyMid = wyBot + winH * 0.5;
      if (axis === 'NS') {
        addBox(winW + 0.22, 0.09, 0.14, wx, wyBot - 0.045, wz + outSign * (wallT * 0.5 + 0.04), fadedTrimMat, 0, 0, 0, 4);
        addBox(winW + 0.22, 0.10, 0.12, wx, wyBot + winH + 0.05, wz + outSign * (wallT * 0.5 + 0.04), fadedTrimMat, 0, 0, 0, 4);
        addBox(0.06, winH - 0.02, wallT + 0.04, wx - winW * 0.5, wyMid, wz, fadedTrimMat, 0, 0, 0, 3);
        addBox(0.06, winH - 0.02, wallT + 0.04, wx + winW * 0.5, wyMid, wz, fadedTrimMat, 0, 0, 0, 3);
        // Stepped cross-mullion depths (0.065 vs 0.045 -> zero center-cross Z-fighting!)
        addBox(0.05, winH - 0.04, 0.065, wx, wyMid, wz, fadedTrimMat, 0, 0, 0, 2);
        addBox(winW - 0.04, 0.05, 0.045, wx, wyMid, wz, fadedTrimMat, 0, 0, 0, 2);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, 0.05, winH - 0.04, 0.065);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, winW - 0.04, 0.05, 0.045);
        addBox(winW - 0.08, winH - 0.08, 0.016, wx, wyMid, wz, clearShopGlassMat, 0, 0, 0, 2);
      } else {
        addBox(0.14, 0.09, winW + 0.22, wx + outSign * (wallT * 0.5 + 0.04), wyBot - 0.045, wz, fadedTrimMat, 0, 0, 0, 4);
        addBox(0.12, 0.10, winW + 0.22, wx + outSign * (wallT * 0.5 + 0.04), wyBot + winH + 0.05, wz, fadedTrimMat, 0, 0, 0, 4);
        addBox(wallT + 0.04, winH - 0.02, 0.06, wx, wyMid, wz - winW * 0.5, fadedTrimMat, 0, 0, 0, 3);
        addBox(wallT + 0.04, winH - 0.02, 0.06, wx, wyMid, wz + winW * 0.5, fadedTrimMat, 0, 0, 0, 3);
        addBox(0.065, winH - 0.04, 0.05, wx, wyMid, wz, fadedTrimMat, 0, 0, 0, 2);
        addBox(0.045, 0.05, winW - 0.04, wx, wyMid, wz, fadedTrimMat, 0, 0, 0, 2);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, 0.065, winH - 0.04, 0.05);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, 0.045, 0.05, winW - 0.04);
        addBox(0.016, winH - 0.08, winW - 0.08, wx, wyMid, wz, clearShopGlassMat, 0, 0, 0, 2);
      }
    };

    /**
     * Reusable Walkable Junk Market Barn Model (gambrel tin roof, sliding X-braced red doors,
     * hay-hood boom & pulley, louvered roof cupola & weathervane, timber post-and-beam bents,
     * rear mezzanine hayloft, themed farm interior & warm shadow-casting hanging lanterns!).
     * Half of all country barns (`isRamshackle === true`) are built with loose, crooked boards,
     * missing planks & jagged holes through walls, gables, and tin roof sheets so moonlight &
     * warm interior lanterns cast slatted shafts across the barn floor and yard.
     */
    const appendJunkMarketBarn = (
      bxp: number,
      bzp: number,
      barnW: number,
      barnL: number,
      siloSide: -1 | 1,
      theme: 'wheat' | 'orchard',
      isRamshackle: boolean
    ) => {
      const floorY = 0.20;
      const wallT = 0.34;
      const eaveY = 5.20;
      const halfW = barnW * 0.5;
      const halfL = barnL * 0.5;
      const bMinX = bxp - halfW;
      const bMaxX = bxp + halfW;
      const bMinZ = bzp - halfL;
      const bMaxZ = bzp + halfL;
      const wallH = eaveY - floorY;

      // Deterministic local PRNG for ramshackle board holes, missing sheets & loose plank tilt
      let ramSeed = (hashCoords(seed, bx, bz, 997) ^ 0x51a7b3) >>> 0;
      const ramRand = () => {
        ramSeed = (Math.imul(ramSeed, 1664525) + 1013904223) >>> 0;
        return ramSeed / 0xffffffff;
      };

      // Stone rubble foundation plinth (y = 0.02..0.16) + proximity-culled plank interior floor (y = 0.12..0.20)
      addBox(barnW + 0.36, 0.14, barnL + 0.36, bxp, 0.09, bzp, stoneWallMat, 0, 0, 0, 6);
      addIntBox(barnW - wallT, 0.08, barnL - wallT, bxp, floorY - 0.04, bzp, interiorPlankLamMat, false, 0, 0, 0, 5);
      // Permanent plank threshold sill strips across open doorways so no step gap shows beyond 58m
      const frontDoorHalf = 2.65; // 5.3m wide double barn entrance on +Z
      const backDoorHalf = 1.70; // 3.4m wide rear doorway on -Z
      const sideDoorHalf = 1.80; // 3.6m wide walk-through side doorway on open side (-siloSide)
      addBox(frontDoorHalf * 2 + 0.1, 0.08, wallT, bxp, floorY - 0.04, bMaxZ, darkTimberMat, 0, 0, 0, 4);
      addBox(backDoorHalf * 2 + 0.1, 0.08, wallT, bxp, floorY - 0.04, bMinZ, darkTimberMat, 0, 0, 0, 4);
      const openSideX = bxp - siloSide * halfW;
      addBox(wallT, 0.08, sideDoorHalf * 2 + 0.1, openSideX, floorY - 0.04, bzp, darkTimberMat, 0, 0, 0, 4);

      // Gentle wooden threshold ramps at all 3 open doorways (meadow 0.045 -> floorY = 0.20)
      addBox(frontDoorHalf * 2 + 0.2, 0.08, 1.55, bxp, 0.10, bMaxZ + 0.80, mats.weatheredWood, 0, 0.085, 0, 4);
      addBox(backDoorHalf * 2 + 0.2, 0.08, 1.45, bxp, 0.10, bMinZ - 0.74, mats.weatheredWood, 0, -0.085, 0, 4);
      addBox(1.45, 0.08, sideDoorHalf * 2 + 0.2, openSideX - siloSide * 0.74, 0.10, bzp, mats.weatheredWood, 0, 0, -siloSide * 0.085, 4);

      interiorFloors.push({
        minX: bMinX + 0.16,
        maxX: bMaxX - 0.16,
        minZ: bMinZ + 0.16,
        maxZ: bMaxZ - 0.16,
        y: floorY + blockY,
      });
      interiorStairs.push(
        {
          minX: bxp - frontDoorHalf,
          maxX: bxp + frontDoorHalf,
          minZ: bMaxZ - 0.10,
          maxZ: bMaxZ + 1.58,
          axis: 'z',
          dir: -1,
          yLow: 0.045 + blockY,
          yHigh: floorY + blockY,
        },
        {
          minX: bxp - backDoorHalf,
          maxX: bxp + backDoorHalf,
          minZ: bMinZ - 1.48,
          maxZ: bMinZ + 0.10,
          axis: 'z',
          dir: 1,
          yLow: 0.045 + blockY,
          yHigh: floorY + blockY,
        },
        {
          minX: siloSide > 0 ? openSideX - 1.48 : openSideX - 0.10,
          maxX: siloSide > 0 ? openSideX + 0.10 : openSideX + 1.48,
          minZ: bzp - sideDoorHalf,
          maxZ: bzp + sideDoorHalf,
          axis: 'x',
          dir: siloSide > 0 ? 1 : -1,
          yLow: 0.045 + blockY,
          yHigh: floorY + blockY,
        }
      );

      /**
       * Emits a barn wall segment. On intact barns this is a single clean solid wall; on ramshackle
       * barns it builds exposed horizontal timber framing girts backed by individual loose vertical
       * planks with jagged holes, missing boards, snapped half-boards, and crooked leaning planks!
       */
      const addBarnWall = (wx: number, wy: number, wz: number, w: number, h: number, d: number, withCol = true) => {
        if (!isRamshackle) {
          addBox(w, h, d, wx, wy, wz, barnRedMat, 0, 0, 0, 5);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wy, wz, w, h, d);
          if (withCol) {
            colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, w * 0.5 + 0.06, d * 0.5 + 0.06, wy + h * 0.5, floorY - 0.15));
          }
          return;
        }

        const alongX = w >= d;
        const span = alongX ? w : d;
        const outSign = alongX ? (wz >= bzp ? 1 : -1) : wx >= bxp ? 1 : -1;
        const yBot = wy - h * 0.5;
        const yTop = wy + h * 0.5;

        // Horizontal structural timber framing girts inset cleanly inside the siding plane (zero coplanars!)
        const girtT = 0.12;
        const girtInset = -outSign * 0.09;
        const girtYs = h > 2.4 ? [yBot + 0.08, wy, yTop - 0.08] : [yBot + 0.08, yTop - 0.08];
        for (let gi = 0; gi < girtYs.length; gi++) {
          const gy = girtYs[gi];
          const gx = alongX ? wx : wx + girtInset;
          const gz = alongX ? wz + girtInset : wz;
          const gw = alongX ? span : girtT;
          const gd = alongX ? girtT : span;
          addBox(gw, 0.13, gd, gx, gy, gz, darkTimberMat, 0, 0, 0, 4);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, gx, gy, gz, gw, 0.13, gd);
        }

        // Individual vertical loose barn boards with narrow daylight gaps, jagged holes & crooked hanging planks!
        const pitch = 0.42;
        const count = Math.max(1, Math.round(span / pitch));
        const slotW = span / count;
        const boardT = 0.075;
        const holeCluster = ramRand() * Math.PI * 2;
        for (let i = 0; i < count; i++) {
          const sOff = -span * 0.5 + (i + 0.5) * slotW;
          const r = ramRand();
          const clusterWave = Math.sin(i * 0.72 + holeCluster);
          const isEdgeBoard = i === 0 || i === count - 1;

          // ~20% completely missing planks (weighted toward clustered holes, preserving outer corner boards)
          if (!isEdgeBoard && (r < 0.16 || (clusterWave > 0.62 && r < 0.42))) {
            continue;
          }

          // Pick weathered board finish (mostly faded barn red, mixed with bare silver-gray & dark rotted planks)
          const matRoll = ramRand();
          const pMat = matRoll < 0.66 ? barnRedMat : matRoll < 0.88 ? mats.weatheredWood : darkTimberMat;
          // Distinct outward jitter per board (±0.015..0.045m) so crooked neighboring planks NEVER coplanar-fight!
          const looseOut = outSign * (0.08 + (i % 3) * 0.014 + (ramRand() - 0.35) * 0.035);
          const bw = Math.max(0.18, slotW - 0.055 - ramRand() * 0.035);

          const emitPlank = (segBot: number, segTop: number, extraTilt = 0) => {
            const ph = segTop - segBot;
            if (ph < 0.24) return;
            const py = (segBot + segTop) * 0.5;
            const px = alongX ? wx + sOff : wx + looseOut;
            const pz = alongX ? wz + looseOut : wz + sOff;
            const tiltInPlane = extraTilt || (ramRand() < 0.34 ? (ramRand() - 0.5) * 0.16 : (ramRand() - 0.5) * 0.03);
            const bowOut = ramRand() < 0.28 ? outSign * (ramRand() * 0.09) : 0;
            const rx = alongX ? bowOut : tiltInPlane;
            const rz = alongX ? tiltInPlane : -bowOut;
            const mw = alongX ? bw : boardT;
            const md = alongX ? boardT : bw;
            addBox(mw, ph, md, px, py, pz, pMat, 0, rx, rz, 4);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, px, py, pz, mw, ph, md, rx, 0, rz);
          };

          if (h > 2.2 && !isEdgeBoard && r >= 0.16 && r < 0.36) {
            // Jagged mid-wall hole: board snapped in two with a ragged gap in the middle!
            const holeMid = yBot + h * (0.34 + ramRand() * 0.34);
            const holeHalf = 0.45 + ramRand() * 0.48;
            emitPlank(yBot, Math.min(yTop, holeMid - holeHalf), (ramRand() - 0.5) * 0.08);
            emitPlank(Math.max(yBot, holeMid + holeHalf), yTop, (ramRand() - 0.5) * 0.16);
          } else if (h > 1.6 && !isEdgeBoard && r >= 0.36 && r < 0.52) {
            // Bottom-rotted or top-snapped half plank dangling loosely from one nail!
            if (ramRand() < 0.52) {
              emitPlank(yBot + h * (0.30 + ramRand() * 0.28), yTop, (ramRand() - 0.5) * 0.20);
            } else {
              emitPlank(yBot, yTop - h * (0.28 + ramRand() * 0.28), (ramRand() - 0.5) * 0.12);
            }
          } else {
            emitPlank(yBot, yTop);
          }
        }

        if (withCol) {
          colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, w * 0.5 + 0.06, d * 0.5 + 0.06, wy + h * 0.5, floorY - 0.15));
        }
      };

      const addBarnWindow = (wx: number, wyBot: number, wz: number, winW: number, winH: number, axis: 'NS' | 'EW', outSign: -1 | 1) => {
        if (!isRamshackle) {
          addFarmFramedWindow(wx, wyBot, wz, winW, winH, wallT, axis, outSign);
          return;
        }
        // Broken glassless ramshackle window frame with a crooked/missing mullion slat!
        const wyMid = wyBot + winH * 0.5;
        if (axis === 'EW') {
          addBox(0.14, 0.09, winW + 0.20, wx + outSign * 0.16, wyBot - 0.045, wz, mats.weatheredWood, 0, 0, 0, 3);
          addBox(0.12, 0.09, winW + 0.20, wx + outSign * 0.16, wyBot + winH + 0.045, wz, mats.weatheredWood, 0, 0.04, 0, 3);
          addBox(0.065, winH - 0.08, 0.05, wx, wyMid, wz, mats.weatheredWood, 0, 0.18, 0, 2);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, 0.065, winH - 0.08, 0.05, 0.18, 0, 0);
        } else {
          addBox(winW + 0.20, 0.09, 0.14, wx, wyBot - 0.045, wz + outSign * 0.16, mats.weatheredWood, 0, 0, 0, 3);
          addBox(winW + 0.20, 0.09, 0.12, wx, wyBot + winH + 0.045, wz + outSign * 0.16, mats.weatheredWood, 0, 0, 0.04, 3);
          addBox(0.05, winH - 0.08, 0.065, wx, wyMid, wz, mats.weatheredWood, 0, 0, 0.18, 2);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wyMid, wz, 0.05, winH - 0.08, 0.065, 0, 0, 0.18);
        }
      };

      // South Front Wall (z = bMaxZ) with 5.3m x 4.15m open double barn doorway + rolled-open X-braced sliding doors!
      const fPierW = halfW - frontDoorHalf;
      addBarnWall(bMinX + fPierW * 0.5, floorY + wallH * 0.5, bMaxZ, fPierW, wallH, wallT);
      addBarnWall(bMaxX - fPierW * 0.5, floorY + wallH * 0.5, bMaxZ, fPierW, wallH, wallT);
      addBarnWall(bxp, 4.35 + (eaveY - 4.35) * 0.5, bMaxZ, frontDoorHalf * 2, eaveY - 4.35, wallT, false);
      // Faded cream doorway jamb trim & header (weathered & slightly askew on ramshackle barns)
      const trimMat = isRamshackle ? mats.weatheredWood : fadedTrimMat;
      addBox(0.20, 4.18, 0.08, bxp - frontDoorHalf - 0.04, 2.28, bMaxZ + 0.20, trimMat, 0, 0, isRamshackle ? 0.03 : 0, 3);
      addBox(0.20, 4.18, 0.08, bxp + frontDoorHalf + 0.04, 2.28, bMaxZ + 0.20, trimMat, 0, 0, isRamshackle ? -0.02 : 0, 3);
      addBox(frontDoorHalf * 2 + 0.44, 0.22, 0.10, bxp, 4.44, bMaxZ + 0.20, trimMat, 0, 0, isRamshackle ? 0.025 : 0, 4);
      // Overhead iron sliding-door rail & twin massive X-braced red barn doors rolled wide open!
      const railW = Math.min(barnW - 0.8, 12.6);
      addBox(railW, 0.13, 0.12, bxp, 4.66, bMaxZ + 0.32, darkIronMat, 0, 0, isRamshackle ? -0.02 : 0, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, 4.66, bMaxZ + 0.32, railW, 0.13, 0.12, 0, 0, isRamshackle ? -0.02 : 0);
      const slideDoorW = Math.min(2.85, fPierW - 0.25);
      for (const sgn of [-1, 1] as const) {
        const dx = bxp + sgn * (frontDoorHalf + slideDoorW * 0.5 + 0.12);
        if (!isRamshackle) {
          addBox(slideDoorW, 4.14, 0.13, dx, 2.30, bMaxZ + 0.29, barnRedMat, 0, 0, 0, 4);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, dx, 2.30, bMaxZ + 0.29, slideDoorW, 4.14, 0.13);
          addBox(0.18, 4.14, 0.055, dx - slideDoorW * 0.5 + 0.09, 2.30, bMaxZ + 0.38, fadedTrimMat, 0, 0, 0, 3);
          addBox(0.18, 4.14, 0.055, dx + slideDoorW * 0.5 - 0.09, 2.30, bMaxZ + 0.38, fadedTrimMat, 0, 0, 0, 3);
          addBox(slideDoorW - 0.36, 0.18, 0.055, dx, 4.28, bMaxZ + 0.38, fadedTrimMat, 0, 0, 0, 3);
          addBox(slideDoorW - 0.36, 0.18, 0.055, dx, 0.32, bMaxZ + 0.38, fadedTrimMat, 0, 0, 0, 3);
          const xDiag = Math.hypot(slideDoorW - 0.45, 3.76);
          const xAng = Math.atan2(3.76, slideDoorW - 0.45);
          addBox(xDiag, 0.16, 0.045, dx, 2.30, bMaxZ + 0.385, fadedTrimMat, 0, 0, xAng, 3);
          addBox(xDiag, 0.16, 0.045, dx, 2.30, bMaxZ + 0.405, fadedTrimMat, 0, 0, -xAng, 3);
        } else {
          // Ramshackle sliding barn door: one door sags crookedly off its rail with missing vertical slats & broken X-brace!
          const doorTilt = sgn > 0 ? -0.11 : 0.035;
          const doorDrop = sgn > 0 ? -0.16 : 0.0;
          const slatCount = 6;
          const slW = slideDoorW / slatCount;
          for (let si = 0; si < slatCount; si++) {
            if ((sgn > 0 && si === 2) || (sgn < 0 && si === 4)) continue; // Missing door plank hole!
            const lx = -slideDoorW * 0.5 + (si + 0.5) * slW;
            const slatH = si === 1 && sgn < 0 ? 2.55 : 4.08;
            const sy = 2.30 + doorDrop + (4.08 - slatH) * 0.5 - lx * Math.sin(doorTilt);
            const sx = dx + lx * Math.cos(doorTilt);
            const sMat = si % 3 === 0 ? mats.weatheredWood : barnRedMat;
            addBox(slW - 0.04, slatH, 0.11, sx, sy, bMaxZ + 0.29 + (si % 2) * 0.014, sMat, 0, 0, doorTilt, 4);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, sy, bMaxZ + 0.29, slW - 0.04, slatH, 0.11, 0, 0, doorTilt);
          }
          // Weathered rails & single surviving diagonal X-brace slat
          addBox(slideDoorW - 0.12, 0.18, 0.06, dx, 4.24 + doorDrop, bMaxZ + 0.38, fadedTrimMat, 0, 0, doorTilt, 3);
          addBox(slideDoorW - 0.12, 0.18, 0.06, dx, 0.38 + doorDrop, bMaxZ + 0.38, fadedTrimMat, 0, 0, doorTilt, 3);
          const xDiag = Math.hypot(slideDoorW - 0.45, 3.76);
          const xAng = Math.atan2(3.76, slideDoorW - 0.45);
          addBox(xDiag, 0.16, 0.05, dx, 2.30 + doorDrop, bMaxZ + 0.39, fadedTrimMat, 0, 0, sgn * xAng + doorTilt, 3);
        }
      }

      // North Back Wall (z = bMinZ) with 3.4m x 3.2m open back doorway
      const bPierW = halfW - backDoorHalf;
      addBarnWall(bMinX + bPierW * 0.5, floorY + wallH * 0.5, bMinZ, bPierW, wallH, wallT);
      addBarnWall(bMaxX - bPierW * 0.5, floorY + wallH * 0.5, bMinZ, bPierW, wallH, wallT);
      addBarnWall(bxp, 3.40 + (eaveY - 3.40) * 0.5, bMinZ, backDoorHalf * 2, eaveY - 3.40, wallT, false);
      addBox(0.18, 3.22, 0.08, bxp - backDoorHalf - 0.04, 1.80, bMinZ - 0.20, trimMat, 0, 0, 0, 3);
      addBox(0.18, 3.22, 0.08, bxp + backDoorHalf + 0.04, 1.80, bMinZ - 0.20, trimMat, 0, 0, 0, 3);
      addBox(backDoorHalf * 2 + 0.40, 0.20, 0.09, bxp, 3.46, bMinZ - 0.20, trimMat, 0, 0, 0, 3);

      // East & West Side Walls trimmed strictly between inner faces of N/S walls (zero corner overlap!)
      const innerMinZ = bMinZ + wallT * 0.5;
      const innerMaxZ = bMaxZ - wallT * 0.5;
      const sideSpan = innerMaxZ - innerMinZ;
      for (const sgn of [-1, 1] as const) {
        const wx = bxp + sgn * halfW;
        if (sgn !== siloSide) {
          // Open side wall: centered 3.6m walk-through doorway + twin flanking open barn window cutouts!
          const sSegLen = (sideSpan - sideDoorHalf * 2) * 0.5;
          for (const zSgn of [-1, 1] as const) {
            const segMidZ = bzp + zSgn * (sideDoorHalf + sSegLen * 0.5);
            addBarnWall(wx, floorY + 0.90, segMidZ, wallT, 1.80, sSegLen);
            addBarnWall(wx, 3.45 + (eaveY - 3.45) * 0.5, segMidZ, wallT, eaveY - 3.45, sSegLen, false);
            const winHalf = 0.78;
            const pierL = Math.max(0.4, sSegLen * 0.5 - winHalf);
            addBarnWall(wx, 2.725, segMidZ - winHalf - pierL * 0.5, wallT, 1.45, pierL);
            addBarnWall(wx, 2.725, segMidZ + winHalf + pierL * 0.5, wallT, 1.45, pierL);
            addBarnWindow(wx, 2.00, segMidZ, winHalf * 2, 1.45, 'EW', sgn);
          }
          // Lintel & trim framing open side doorway
          addBarnWall(wx, 3.70 + (eaveY - 3.70) * 0.5, bzp, wallT, eaveY - 3.70, sideDoorHalf * 2, false);
          addBox(0.08, 3.52, 0.18, wx + sgn * 0.20, 1.96, bzp - sideDoorHalf - 0.04, trimMat, 0, 0, 0, 3);
          addBox(0.08, 3.52, 0.18, wx + sgn * 0.20, 1.96, bzp + sideDoorHalf + 0.04, trimMat, 0, 0, 0, 3);
          addBox(0.09, 0.20, sideDoorHalf * 2 + 0.40, wx + sgn * 0.20, 3.76, bzp, trimMat, 0, 0, 0, 3);
        } else {
          // Silo side wall: north half (where silo feed chute meets barn) + south half with open barn window!
          const northLen = sideSpan * 0.52;
          const southLen = sideSpan - northLen;
          addBarnWall(wx, floorY + wallH * 0.5, innerMinZ + northLen * 0.5, wallT, wallH, northLen);
          const sMidZ = innerMaxZ - southLen * 0.5;
          addBarnWall(wx, floorY + 0.90, sMidZ, wallT, 1.80, southLen);
          addBarnWall(wx, 3.45 + (eaveY - 3.45) * 0.5, sMidZ, wallT, eaveY - 3.45, southLen, false);
          const winHalf = 0.85;
          const pierL = Math.max(0.4, southLen * 0.5 - winHalf);
          addBarnWall(wx, 2.725, sMidZ - winHalf - pierL * 0.5, wallT, 1.45, pierL);
          addBarnWall(wx, 2.725, sMidZ + winHalf + pierL * 0.5, wallT, 1.45, pierL);
          addBarnWindow(wx, 2.00, sMidZ, winHalf * 2, 1.45, 'EW', sgn);
        }
      }

      // Two-Pitch Gambrel Tin Roof (intact slabs OR ramshackle missing/peeling sheets exposing timber rafters!)
      const knuckleX = halfW * 0.60;
      const knuckleY = eaveY + halfW * 0.36;
      const ridgeY = eaveY + halfW * 0.56;
      const roofLenZ = barnL + 1.25;

      const lowRunX = halfW + 0.35 - knuckleX;
      const lowRiseY = knuckleY - (eaveY - 0.24);
      const lowLen = Math.hypot(lowRunX, lowRiseY) + 0.26;
      const lowAng = Math.atan2(lowRiseY, lowRunX);
      const lowMidX = (halfW + 0.35 + knuckleX) * 0.5;
      const lowMidY = (eaveY - 0.24 + knuckleY) * 0.5;

      const upRunX = knuckleX;
      const upRiseY = ridgeY - knuckleY;
      const upLen = Math.hypot(upRunX, upRiseY) + 0.26;
      const upAng = Math.atan2(upRiseY, upRunX);
      const upMidX = knuckleX * 0.5;
      const upMidY = (knuckleY + ridgeY) * 0.5;

      if (!isRamshackle) {
        for (const sgn of [-1, 1] as const) {
          addBox(lowLen, 0.22, roofLenZ, bxp + sgn * lowMidX, lowMidY, bzp, corrugatedTinMat, 0, 0, -sgn * lowAng, 7);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp + sgn * lowMidX, lowMidY, bzp, lowLen, 0.22, roofLenZ, 0, 0, -sgn * lowAng);
          addBox(upLen, 0.22, roofLenZ, bxp + sgn * upMidX, upMidY, bzp, rustedTinMat, 0, 0, -sgn * upAng, 7);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp + sgn * upMidX, upMidY, bzp, upLen, 0.22, roofLenZ, 0, 0, -sgn * upAng);
        }
      } else {
        // Exposed dark-timber gambrel rafters + horizontal roof purlins beneath the holey tin sheets!
        const rafterCount = 7;
        for (let ri = 0; ri < rafterCount; ri++) {
          const rz = bzp - halfL + (ri / (rafterCount - 1)) * barnL;
          for (const sgn of [-1, 1] as const) {
            addBox(lowLen - 0.15, 0.16, 0.15, bxp + sgn * lowMidX, lowMidY - 0.17, rz, darkTimberMat, 0, 0, -sgn * lowAng, 4);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp + sgn * lowMidX, lowMidY - 0.17, rz, lowLen - 0.15, 0.16, 0.15, 0, 0, -sgn * lowAng);
            addBox(upLen - 0.15, 0.16, 0.15, bxp + sgn * upMidX, upMidY - 0.17, rz, darkTimberMat, 0, 0, -sgn * upAng, 4);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp + sgn * upMidX, upMidY - 0.17, rz, upLen - 0.15, 0.16, 0.15, 0, 0, -sgn * upAng);
          }
        }
        // Individual tin roof sheets along Z: ~30% missing or torn half-off -> moonlight pours right through roof holes!
        const sheetCount = 8;
        const sheetZLen = roofLenZ / sheetCount;
        for (const sgn of [-1, 1] as const) {
          for (let si = 0; si < sheetCount; si++) {
            const sz = bzp - roofLenZ * 0.5 + (si + 0.5) * sheetZLen;
            // Lower gambrel sheet
            const rLow = ramRand();
            if (rLow >= 0.26) {
              const halfTorn = rLow < 0.42;
              const sLen = halfTorn ? lowLen * 0.56 : lowLen;
              const shiftSlope = halfTorn ? (ramRand() < 0.5 ? -0.22 : 0.22) * lowLen : 0;
              const sx = bxp + sgn * (lowMidX + Math.cos(lowAng) * shiftSlope);
              const sy = lowMidY - Math.sin(lowAng) * shiftSlope + (si % 2) * 0.018;
              const curl = ramRand() < 0.35 ? (ramRand() - 0.5) * 0.11 : 0;
              const sMat = ramRand() < 0.55 ? rustedTinMat : corrugatedTinMat;
              addBox(sLen, 0.12, sheetZLen - 0.06, sx, sy, sz, sMat, 0, curl, -sgn * lowAng + curl * 0.6, 6);
              pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, sy, sz, sLen, 0.12, sheetZLen - 0.06, curl, 0, -sgn * lowAng + curl * 0.6);
            }
            // Upper gambrel sheet
            const rUp = ramRand();
            if (rUp >= 0.28) {
              const halfTorn = rUp < 0.44;
              const sLen = halfTorn ? upLen * 0.58 : upLen;
              const shiftSlope = halfTorn ? (ramRand() < 0.5 ? -0.20 : 0.20) * upLen : 0;
              const sx = bxp + sgn * (upMidX + Math.cos(upAng) * shiftSlope);
              const sy = upMidY - Math.sin(upAng) * shiftSlope + (si % 2) * 0.018;
              const curl = ramRand() < 0.35 ? (ramRand() - 0.5) * 0.10 : 0;
              const sMat = ramRand() < 0.72 ? rustedTinMat : corrugatedTinMat;
              addBox(sLen, 0.12, sheetZLen - 0.06, sx, sy, sz, sMat, 0, curl, -sgn * upAng + curl * 0.6, 6);
              pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, sy, sz, sLen, 0.12, sheetZLen - 0.06, curl, 0, -sgn * upAng + curl * 0.6);
            }
          }
        }
      }

      // Ridge cap beam + projecting South Hay-Hood Boom, rusted tin hood, iron pulley & hanging rope!
      addBox(0.42, 0.28, roofLenZ + 0.25, bxp, ridgeY + 0.10, bzp, darkTimberMat, 0, 0, 0, 6);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, ridgeY + 0.10, bzp, 0.42, 0.28, roofLenZ + 0.25);
      addBox(0.24, 0.24, 2.6, bxp, ridgeY - 0.28, bMaxZ + 1.20, darkTimberMat, 0, isRamshackle ? 0.06 : 0, 0, 4);
      addBox(1.9, 0.20, 2.35, bxp, ridgeY + 0.02, bMaxZ + 1.00, rustedTinMat, 0, isRamshackle ? 0.06 : 0, isRamshackle ? -0.05 : 0, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, ridgeY + 0.02, bMaxZ + 1.00, 1.9, 0.20, 2.35);
      addCyl(0.15, 0.15, 0.08, 8, bxp, ridgeY - 0.66, bMaxZ + 2.15, darkIronMat, 0, 0, Math.PI * 0.5);
      addCyl(0.024, 0.024, 2.3, 5, bxp, ridgeY - 1.85, bMaxZ + 2.15, hayBaleMat);

      // South & North Gambrel Gable End Walls (intact extruded pentagon OR loose-board slatted gable full of loft holes!)
      const kRise = knuckleY - eaveY;
      const rRise = ridgeY - eaveY;
      if (!isRamshackle) {
        for (const wz of [bMinZ, bMaxZ]) {
          const gShape = new THREE.Shape();
          gShape.moveTo(-halfW, 0);
          gShape.lineTo(halfW, 0);
          gShape.lineTo(knuckleX, kRise);
          gShape.lineTo(0, rRise);
          gShape.lineTo(-knuckleX, kRise);
          gShape.closePath();
          const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: wallT, bevelEnabled: false });
          gGeo.translate(0, 0, -wallT * 0.5);
          const uvA = gGeo.attributes.uv;
          for (let i = 0; i < uvA.count; i++) {
            uvA.setXY(i, uvA.getX(i) / 5.0, uvA.getY(i) / 5.0);
          }
          tmpGeos.push(gGeo);
          const gm = new THREE.Mesh(gGeo, barnRedMat);
          gm.position.set(bxp, eaveY, wz);
          bakeGroup.add(gm);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, eaveY + kRise * 0.5, wz, knuckleX * 2 + 1.2, kRise, wallT);
          pushStaticPrismCaster(staticCasters, gablePrismOccluder, cx, cz, 0, bxp, eaveY + kRise, wz, knuckleX * 2, rRise - kRise, wallT, 0);
        }
        // South Gable Hayloft Shuttered Door + Cream Trim
        addBox(1.85, 1.95, 0.12, bxp, eaveY + 1.65, bMaxZ + 0.22, darkTimberMat, 0, 0, 0, 4);
        addBox(2.02, 2.10, 0.055, bxp, eaveY + 1.65, bMaxZ + 0.30, fadedTrimMat, 0, 0, 0, 4);
      } else {
        // Ramshackle loose-board slatted gambrel gables with missing loft boards & crooked hanging hayloft shutter!
        const gableHeightAt = (lx: number): number => {
          const ax = Math.abs(lx);
          if (ax >= halfW) return 0;
          if (ax <= knuckleX) return rRise - (ax / knuckleX) * (rRise - kRise);
          return kRise * ((halfW - ax) / (halfW - knuckleX));
        };
        for (const wz of [bMinZ, bMaxZ]) {
          const outSign = wz >= bzp ? 1 : -1;
          // Horizontal gable tie beam at knuckle height
          addBox(knuckleX * 2 - 0.1, 0.16, 0.14, bxp, knuckleY - 0.08, wz - outSign * 0.09, darkTimberMat, 0, 0, 0, 4);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, knuckleY - 0.08, wz - outSign * 0.09, knuckleX * 2 - 0.1, 0.16, 0.14);
          const gCount = Math.round(barnW / 0.46);
          const gSlotW = barnW / gCount;
          for (let gi = 0; gi < gCount; gi++) {
            const lx = -halfW + (gi + 0.5) * gSlotW;
            const gh = gableHeightAt(lx);
            if (gh < 0.35) continue;
            // Open broken hayloft doorway on South gable center
            if (outSign > 0 && Math.abs(lx) < 0.92) {
              const upperH = gh - 2.45;
              if (upperH > 0.3 && ramRand() > 0.25) {
                const gy = eaveY + 2.45 + upperH * 0.5;
                addBox(gSlotW - 0.06, upperH, 0.075, bxp + lx, gy, wz + outSign * (0.08 + (gi % 2) * 0.015), barnRedMat, 0, 0, 0, 4);
                pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp + lx, gy, wz + outSign * 0.08, gSlotW - 0.06, upperH, 0.075);
              }
              continue;
            }
            const r = ramRand();
            if (r < 0.28) continue; // Missing gable board -> crisp high loft daylight hole!
            const cutH = r < 0.45 ? gh * (0.48 + ramRand() * 0.32) : gh;
            const gy = eaveY + cutH * 0.5 + (r < 0.36 ? gh - cutH : 0);
            const gMat = ramRand() < 0.65 ? barnRedMat : mats.weatheredWood;
            const tilt = ramRand() < 0.30 ? (ramRand() - 0.5) * 0.14 : 0;
            const gz = wz + outSign * (0.08 + (gi % 3) * 0.015);
            addBox(gSlotW - 0.06, cutH, 0.075, bxp + lx, gy, gz, gMat, 0, 0, tilt, 4);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp + lx, gy, gz, gSlotW - 0.06, cutH, 0.075, 0, 0, tilt);
          }
        }
        // Crooked broken hayloft shutter hanging off one hinge beside the open South loft gap!
        addBox(0.95, 1.85, 0.09, bxp - 1.28, eaveY + 1.32, bMaxZ + 0.22, darkTimberMat, 0.32, 0.06, 0.24, 3);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp - 1.28, eaveY + 1.32, bMaxZ + 0.22, 0.95, 1.85, 0.09, 0.06, 0.32, 0.24);
      }

      // Crowning Louvered Red Barn Roof Cupola + Pyramidal Rusted-Tin Roof & Iron Weathervane (slightly canted when ramshackle!)
      const cupBaseY = ridgeY + 0.65;
      const cupTilt = isRamshackle ? 0.085 : 0;
      addBox(2.35, 1.55, 2.35, bxp, cupBaseY, bzp, isRamshackle ? mats.weatheredWood : barnRedMat, 0, 0, cupTilt, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, cupBaseY, bzp, 2.35, 1.55, 2.35, 0, 0, cupTilt);
      for (const sgn of [-1, 1] as const) {
        if (!isRamshackle || sgn < 0) {
          addBox(0.08, 0.95, 1.32, bxp + sgn * 1.21, cupBaseY + 0.08, bzp, darkTimberMat, 0, 0, cupTilt, 3);
        }
        addBox(1.32, 0.95, 0.08, bxp, cupBaseY + 0.08, bzp + sgn * 1.21, darkTimberMat, 0, 0, cupTilt, 3);
      }
      const cupRoof = new THREE.ConeGeometry(2.02, 1.22, 4);
      cupRoof.rotateY(Math.PI * 0.25);
      tmpGeos.push(cupRoof);
      const cupMesh = new THREE.Mesh(cupRoof, rustedTinMat);
      cupMesh.position.set(bxp - Math.sin(cupTilt) * 0.72, cupBaseY + 1.36, bzp);
      cupMesh.rotation.z = cupTilt;
      bakeGroup.add(cupMesh);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, cupBaseY + 1.18, bzp, 2.1, 0.92, 2.1, 0, 0, cupTilt);
      addCyl(0.028, 0.028, 1.35, 6, bxp - Math.sin(cupTilt) * 1.4, cupBaseY + 2.48, bzp, darkIronMat, 0, 0, cupTilt * 1.4);
      addBox(1.15, 0.12, 0.04, bxp - Math.sin(cupTilt) * 1.6, cupBaseY + 2.88, bzp, rustedTinMat, 0.42, 0, cupTilt * 1.4, 2);

      // Fallen loose weathered planks scattered along outer barn walls & interior corners (clear of all doorways!)
      if (isRamshackle) {
        const fallenSpots: Array<[number, number, number, number]> = [
          [bxp - frontDoorHalf - 1.5, bMaxZ + 0.95, 0.22, 2.3],
          [bxp + frontDoorHalf + 1.8, bMaxZ + 1.15, -0.35, 1.9],
          [openSideX - siloSide * 0.95, bzp - sideDoorHalf - 1.9, 1.42, 2.2],
          [openSideX - siloSide * 1.10, bzp + sideDoorHalf + 2.1, 1.72, 2.0],
          [bxp - backDoorHalf - 1.6, bMinZ - 0.92, -0.18, 2.1],
        ];
        for (let fi = 0; fi < fallenSpots.length; fi++) {
          const [fx, fz, fyaw, flen] = fallenSpots[fi];
          const fMat = fi % 2 === 0 ? barnRedMat : mats.weatheredWood;
          addBox(flen, 0.06, 0.30, fx, 0.095 + (fi % 2) * 0.012, fz, fMat, fyaw, 0, 0, 3);
        }
      }

      // Walkable Timber-Framed Interior (proximity-culled inside hotelInteriorGroup!)
      const loftTopY = 3.60; // Walkable loft deck top (above 3.40m north back doorway lintel, >2.45m headroom!)
      const northBentZ = bzp - halfL * 0.46;
      const postXOff = halfW * 0.56;
      for (const bzOff of [-halfL * 0.46, 0, halfL * 0.46]) {
        const pz = bzp + bzOff;
        // Raise north bent cross-tie beam & posts to y=6.65 (still >1.1m below gambrel roof) for generous loft headroom
        const tieY = bzOff < 0 ? eaveY + 1.45 : eaveY;
        const postH = tieY - floorY;
        for (const sgn of [-1, 1] as const) {
          const px = bxp + sgn * postXOff;
          addIntBox(0.30, postH, 0.30, px, floorY + postH * 0.5, pz, darkTimberMat, true, 0, 0, 0, 4);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 0.20, 0.20, tieY, floorY - 0.1));
          addIntBox(1.75, 0.20, 0.20, px - sgn * 0.78, tieY - 0.55, pz, darkTimberMat, false, 0, 0, sgn * 0.68, 3);
        }
        addIntBox(postXOff * 2 + 0.5, 0.28, 0.26, bxp, tieY - 0.04, pz, darkTimberMat, true, 0, 0, 0, 5);
      }

      // Rear Mezzanine Hayloft (North end, flush against north face of north bent posts — zero post/slab overlap!)
      const loftMinZ = bMinZ + wallT * 0.5;
      const loftEdgeZ = northBentZ - 0.15;
      const loftD = loftEdgeZ - loftMinZ;
      const loftZ = (loftMinZ + loftEdgeZ) * 0.5;
      // Plank loft deck (y = 3.42..3.60) + heavy front header girder + 6 floor joists + 4 grounded support posts
      addIntBox(barnW - wallT - 0.04, 0.18, loftD, bxp, loftTopY - 0.09, loftZ, interiorTimberLamMat, true, 0, 0, 0, 5);
      addIntBox(barnW - wallT - 0.12, 0.26, 0.24, bxp, loftTopY - 0.31, loftEdgeZ - 0.13, darkTimberMat, true, 0, 0, 0, 5);
      for (const jxOff of [-(halfW - 0.55), -halfW * 0.56, -(backDoorHalf + 0.22), backDoorHalf + 0.22, halfW * 0.56, halfW - 0.55]) {
        addIntBox(0.16, 0.18, loftD - 0.28, bxp + jxOff, loftTopY - 0.27, loftZ - 0.12, darkTimberMat, false, 0, 0, 0, 4);
      }
      const loftPostH = loftTopY - 0.44 - floorY;
      for (const spXOff of [-(halfW - 0.38), -(backDoorHalf + 0.28), backDoorHalf + 0.28, halfW - 0.38]) {
        const spX = bxp + spXOff;
        addIntBox(0.24, loftPostH, 0.24, spX, floorY + loftPostH * 0.5, loftEdgeZ - 0.13, darkTimberMat, true, 0, 0, 0, 4);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, spX, loftEdgeZ - 0.13, 0.18, 0.18, loftTopY - 0.12, floorY - 0.1));
      }
      interiorFloors.push({
        minX: bMinX + 0.18,
        maxX: bMaxX - 0.18,
        minZ: bMinZ + 0.18,
        maxZ: loftEdgeZ + 0.04,
        y: loftTopY + blockY,
      });

      // Walkable Wooden Hayloft Ramp along the Silo-Side Inner Wall Bay (clear of all 3 doorways & structural bents!)
      const rampW = 1.48;
      const rampX = bxp + siloSide * (halfW - 1.02);
      const rampTopZ = loftEdgeZ;
      const rampRun = 6.20;
      const rampBotZ = rampTopZ + rampRun;
      const rampRise = loftTopY - floorY;
      const rampLen = Math.hypot(rampRun, rampRise);
      const rampAng = Math.atan2(rampRise, rampRun); // Positive X rotation climbs South (+Z) -> North (-Z)!
      const rampMidZ = (rampBotZ + rampTopZ) * 0.5;
      const rampMidY = (floorY + loftTopY) * 0.5;

      // Inclined plank deck (top surface meets floorY at rampBotZ and loftTopY at rampTopZ flush)
      addIntBox(rampW, 0.16, rampLen, rampX, rampMidY - 0.08 / Math.cos(rampAng), rampMidZ, interiorTimberLamMat, true, 0, rampAng, 0, 5);
      // Anti-slip wooden cross-cleats proud of the ramp top
      for (let ci = 1; ci <= 15; ci++) {
        const ct = ci / 16;
        const czC = THREE.MathUtils.lerp(rampBotZ, rampTopZ, ct);
        const cyC = THREE.MathUtils.lerp(floorY, loftTopY, ct) + 0.014;
        addIntBox(rampW - 0.14, 0.028, 0.075, rampX, cyC, czC, darkTimberMat, false, 0, rampAng, 0, 2);
      }
      // Twin timber stringers + grounded vertical trestle posts supporting the ramp down to the floor
      for (const sgn of [-1, 1] as const) {
        const sx = rampX + sgn * (rampW * 0.5 - 0.06);
        addIntBox(0.12, 0.22, rampLen, sx, rampMidY - 0.19, rampMidZ, darkTimberMat, true, 0, rampAng, 0, 5);
        for (let pi = 1; pi <= 4; pi++) {
          const pt = pi / 4;
          const pz = THREE.MathUtils.lerp(rampBotZ - 0.10, rampTopZ + 0.10, pt);
          const py = THREE.MathUtils.lerp(floorY, loftTopY, pt);
          const legH = Math.max(0.20, py - 0.22 - floorY);
          addIntBox(0.15, legH, 0.15, sx, floorY + legH * 0.5, pz, darkTimberMat, true, 0, 0, 0, 3);
        }
      }
      // Sloped handrail with grounded balusters on the open inner (-siloSide) edge of the ramp
      const innerRailX = rampX - siloSide * (rampW * 0.5 - 0.06);
      addIntBox(0.09, 0.09, rampLen, innerRailX, rampMidY + 0.92, rampMidZ, darkTimberMat, true, 0, rampAng, 0, 4);
      addIntBox(0.07, 0.07, rampLen, innerRailX, rampMidY + 0.48, rampMidZ, darkTimberMat, false, 0, rampAng, 0, 4);
      for (let pi = 0; pi <= 4; pi++) {
        const pt = pi / 4;
        const pz = THREE.MathUtils.lerp(rampBotZ - 0.10, rampTopZ + 0.10, pt);
        const py = THREE.MathUtils.lerp(floorY, loftTopY, pt);
        addIntBox(0.09, 0.94, 0.09, innerRailX, py + 0.46, pz, darkTimberMat, true, 0, 0, 0, 3);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, innerRailX, rampMidZ, 0.07, rampRun * 0.5, loftTopY + 1.35, floorY - 0.1));
      interiorStairs.push({
        minX: rampX - rampW * 0.5,
        maxX: rampX + rampW * 0.5,
        minZ: rampTopZ,
        maxZ: rampBotZ,
        axis: 'z',
        dir: -1,
        yLow: floorY + blockY,
        yHigh: loftTopY + blockY,
      });

      // Grounded Loft Guardrail along south loft edge (clean openings for the silo-side ramp & the leaning hayloft ladder!)
      const ladX = bxp - siloSide * (backDoorHalf + 1.15);
      const ladGateHalf = 0.56;
      const railStartX = bxp - siloSide * (halfW - 0.24);
      const railEndX = rampX - siloSide * (rampW * 0.5);
      const railMinX = Math.min(railStartX, railEndX);
      const railMaxX = Math.max(railStartX, railEndX);
      const railZ = loftEdgeZ - 0.09;
      const addLoftRailSegment = (segMinX: number, segMaxX: number) => {
        const segSpan = segMaxX - segMinX;
        if (segSpan < 0.25) return;
        const segMidX = (segMinX + segMaxX) * 0.5;
        addIntBox(segSpan, 0.10, 0.10, segMidX, loftTopY + 0.94, railZ, darkTimberMat, true, 0, 0, 0, 4);
        addIntBox(segSpan, 0.08, 0.08, segMidX, loftTopY + 0.48, railZ, darkTimberMat, false, 0, 0, 0, 4);
        const segPosts = Math.max(2, Math.round(segSpan / 1.85));
        for (let pi = 0; pi <= segPosts; pi++) {
          const pxR = THREE.MathUtils.lerp(segMinX + 0.06, segMaxX - 0.06, pi / segPosts);
          addIntBox(0.10, 0.94, 0.10, pxR, loftTopY + 0.47, railZ, darkTimberMat, true, 0, 0, 0, 3);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, segMidX, railZ, segSpan * 0.5, 0.12, loftTopY + 1.35, loftTopY - 0.1));
      };
      addLoftRailSegment(railMinX, ladX - ladGateHalf);
      addLoftRailSegment(ladX + ladGateHalf, railMaxX);

      // Exact-Alignment Climbable Leaning Wooden Hayloft Ladder (opposite side of north doorway from ramp; rungs locked into rails!)
      const ladBotZ = loftEdgeZ + 0.90;
      const ladBotY = floorY;
      const ladTopZ = loftEdgeZ + 0.02;
      const ladTopY = loftTopY + 0.08;
      const ladDz = ladTopZ - ladBotZ;
      const ladDy = ladTopY - ladBotY;
      const ladLen = Math.hypot(ladDz, ladDy);
      const ladRotX = Math.atan2(ladDz, ladDy); // Negative X rotation leans vertical rails North (-Z) into the loft!
      const ladRailExt = 0.44; // Side rails rise cleanly as handholds flush with the loft guardrail line
      const ladRailLen = ladLen + ladRailExt;
      const ladUz = ladDz / ladLen;
      const ladUy = ladDy / ladLen;
      for (const lxOff of [-0.30, 0.30]) {
        addIntBox(
          0.08,
          ladRailLen,
          0.08,
          ladX + lxOff,
          ladBotY + ladUy * (ladRailLen * 0.5),
          ladBotZ + ladUz * (ladRailLen * 0.5),
          mats.weatheredWood,
          true,
          0,
          ladRotX,
          0,
          3
        );
      }
      const ladRungs = 10;
      for (let r = 0; r < ladRungs; r++) {
        const f = (r + 0.5) / ladRungs;
        addIntBox(0.62, 0.055, 0.055, ladX, ladBotY + f * ladDy, ladBotZ + f * ladDz, mats.weatheredWood, false, 0, 0, 0, 2);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, ladX, (ladBotZ + ladTopZ) * 0.5, 0.36, 0.44, loftTopY - 0.16, floorY - 0.1));
      ladders.push({
        id: `farm_barn_ladder_${bx}_${bz}`,
        label: theme === 'wheat' ? 'Barn Hayloft Ladder' : 'Cider Barn Hayloft Ladder',
        bottomX: cx + ladX,
        bottomY: floorY + blockY,
        bottomZ: cz + ladBotZ + 0.72,
        topX: cx + ladX,
        topY: loftTopY + blockY,
        topZ: cz + loftEdgeZ - 0.95,
        climbX: cx + ladX,
        climbZ: cz + ladBotZ + 0.42,
        climbTopX: cx + ladX,
        climbTopZ: cz + ladTopZ + 0.38,
        climbSpeed: 2.4,
        faceYaw: 0,
      });

      // Grounded Hay Bales along the North half of the mezzanine loft (zero floating bales, wide walkable loft promenade!)
      const loftBaleZ = loftMinZ + 0.92;
      const loftBales: Array<[number, number, number]> = [
        [-halfW * 0.64, 0, 0.12],
        [-halfW * 0.24, 0, -0.10],
        [-halfW * 0.24, 1, 0.16], // 2nd-tier bale resting squarely on top of bottom bale #1!
        [halfW * 0.18, 0, 0.08],
        [halfW * 0.56, 0, -0.14],
      ];
      for (let hb = 0; hb < loftBales.length; hb++) {
        const [bxOff, tier, bYaw] = loftBales[hb];
        const hbx = bxp + bxOff;
        addIntBox(1.42, 0.72, 0.90, hbx, loftTopY + 0.36 + tier * 0.72, loftBaleZ, hayBaleMat, true, bYaw, 0, 0, 3);
        if (tier === 0) {
          colliders.push(localBoxToWorldAABB(cx, cz, 0, hbx, loftBaleZ, 0.76, 0.52, loftTopY + 1.5, loftTopY - 0.1));
        }
      }

      // Ground-Floor Themed Walkable Farm Interior (wide central aisle & silo-side ramp approach kept 100% unobstructed!)
      const propSideX = bxp + siloSide * (halfW - 1.55);
      const oppSideX = bxp - siloSide * (halfW - 1.65);
      if (theme === 'wheat') {
        // Wooden farm workbench along north-west wall (north of open side doorway, clear of ramp!)
        addIntBox(1.15, 0.88, 3.2, oppSideX, floorY + 0.44, bzp - 4.4, mats.weatheredWood, true, 0, 0, 0, 4);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, oppSideX, bzp - 4.4, 0.66, 1.68, floorY + 1.2, floorY - 0.1));
        // 3 grain bins tucked in the south-east corner (well south of rampBotZ -> wide open ramp entry!)
        for (let gb = 0; gb < 3; gb++) {
          const gbz = bzp + 4.4 + gb * 1.45;
          addIntBox(1.05, 0.84, 1.05, propSideX, floorY + 0.42, gbz, mats.crateWood, true, (gb - 1) * 0.08, 0, 0, 3);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, propSideX, gbz, 0.60, 0.60, floorY + 1.0, floorY - 0.1));
        }
        // Stacked golden hay bales in the far north-west / south-west corners (clear of doorway & workbench!)
        for (const zOff of [-halfL + 1.45, halfL - 2.4]) {
          addIntBox(1.75, 0.95, 1.15, oppSideX, floorY + 0.475, bzp + zOff, hayBaleMat, true, 0.12, 0, 0, 3);
          addIntBox(1.65, 0.92, 1.10, oppSideX - siloSide * 0.12, floorY + 1.41, bzp + zOff, hayBaleMat, true, -0.18, 0, 0, 3);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, oppSideX, bzp + zOff, 0.96, 0.66, floorY + 2.0, floorY - 0.1));
        }
      } else {
        // Orchard Cider Press Barn interior: timber screw cider press in south-west corner (clear of ramp approach!),
        // oak cider barrels along north-east wall & wooden apple crates in opposite corners!
        const pressX = propSideX - siloSide * 0.10;
        const pressZ = bzp + 5.65;
        addIntBox(1.85, 0.92, 1.85, pressX, floorY + 0.46, pressZ, darkTimberMat, true, 0, 0, 0, 4);
        addIntCyl(0.62, 0.62, 0.96, 10, pressX, floorY + 1.40, pressZ, mats.crateWood);
        addIntBox(0.18, 2.15, 0.18, pressX, floorY + 1.98, pressZ - 0.78, darkTimberMat, false, 0, 0, 0, 3);
        addIntBox(0.18, 2.15, 0.18, pressX, floorY + 1.98, pressZ + 0.78, darkTimberMat, false, 0, 0, 0, 3);
        addIntBox(0.24, 0.24, 1.85, pressX, floorY + 3.05, pressZ, darkTimberMat, false, 0, 0, 0, 3);
        addIntCyl(0.06, 0.06, 1.45, 7, pressX, floorY + 2.38, pressZ, darkIronMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, pressX, pressZ, 1.02, 1.02, floorY + 3.2, floorY - 0.1));
        // Oak cider barrels along north-east wall (clear of open side doorway & ramp!)
        for (let bi = 0; bi < 3; bi++) {
          const bzz = bzp - 3.4 - bi * 1.15;
          addIntCyl(0.40, 0.44, 0.96, 10, oppSideX, floorY + 0.48, bzz, mats.mahoganyWood);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, oppSideX, bzz, 0.50, 0.50, floorY + 1.1, floorY - 0.1));
        }
        // Wooden apple crates in far north-east & south-east corners
        for (const zOff of [-halfL + 1.1, halfL - 2.2]) {
          addIntBox(0.88, 0.72, 0.88, oppSideX, floorY + 0.36, bzp + zOff, mats.crateWood, true, 0.12, 0, 0, 3);
          addIntBox(0.76, 0.22, 0.76, oppSideX, floorY + 0.78, bzp + zOff, appleRedMat, false, 0.12, 0, 0, 2);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, oppSideX, bzp + zOff, 0.52, 0.52, floorY + 1.0, floorY - 0.1));
        }
      }

      // Two dim, warm hanging enamel-shaded barn lanterns (casting shadows out the open barn doorways & windows!)
      interiorLightSpecs.push(
        {
          x: bxp,
          y: 4.55,
          z: bzp + halfL * 0.32,
          dx: 0.0,
          dy: -0.78,
          dz: 0.62,
          innerDeg: 32,
          outerDeg: 68,
          range: 18.0,
          color: 0xffb866,
          intensity: 0.34,
          hangH: 0.62,
        },
        {
          x: bxp,
          y: 4.55,
          z: bzp - halfL * 0.24,
          dx: -siloSide * 0.22,
          dy: -0.94,
          dz: -0.24,
          innerDeg: 32,
          outerDeg: 66,
          range: 16.0,
          color: 0xffb25e,
          intensity: 0.30,
          hangH: 0.62,
        }
      );
      pushLightAnchor(lightAnchors, cx, cz, 0, bxp, 4.3, bzp + 1.5, 0xffbe68, 8.5, 17, 1.65, rng() * 6.28, false);
      pushLightAnchor(lightAnchors, cx, cz, 0, bxp, 4.6, bMaxZ + 0.8, 0xffbe68, 7.5, 16, 1.65, rng() * 6.28, false);

      pushRainShelterBox(rainShelters, cx, cz, 0, bxp, bzp, halfW + 0.4, halfL + 0.4, -0.5, ridgeY + 0.2);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, bxp, bzp, halfW + 0.9, halfL + 0.9, cupBaseY + 3.2, 0));
    };

    /** Cylindrical limestone grain silo with iron hoop rings, galvanized dome cap & barn feed chute. */
    const appendGrainSilo = (silX: number, silZ: number, barnDirX: -1 | 1) => {
      addCyl(2.45, 2.55, 12.6, 14, silX, 6.32, silZ, mats.limestone);
      const domeGeo = new THREE.SphereGeometry(2.48, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
      tmpGeos.push(domeGeo);
      const dome = new THREE.Mesh(domeGeo, galvMetalMat);
      dome.position.set(silX, 12.57, silZ);
      bakeGroup.add(dome);
      for (const hy of [2.4, 5.2, 8.0, 10.8]) {
        const hoop = new THREE.TorusGeometry(2.50, 0.04, 5, 18);
        hoop.rotateX(Math.PI * 0.5);
        tmpGeos.push(hoop);
        const hm = new THREE.Mesh(hoop, darkIronMat);
        hm.position.set(silX, hy, silZ);
        bakeGroup.add(hm);
      }
      addBox(0.95, 11.4, 0.85, silX + barnDirX * 2.35, 5.72, silZ, galvMetalMat, 0, 0, 0, 6);
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, 0, silX, 6.9, silZ, 2.5, 13.8, 2.5);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, silX, silZ, 2.6, 2.6, 15.0, 0));
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, silX, silZ, 2.9, 2.9, 15.6, 0));
    };

    /**
     * Detailed Animated 18-Blade Galvanized Metal Windmill & Wooden Water Cistern
     * (identical architectural model to the Sector 80 Homestead windmill, with shared baked rotor!).
     */
    const appendDetailedWindmill = (
      wmX: number,
      wmZ: number,
      cisOffX: number,
      cisOffZ: number,
      wmYaw: number
    ) => {
      const wmTopY = 13.6;
      const wmBaseHalf = 1.65;
      const wmTopHalf = 0.38;
      const legRun = wmBaseHalf - wmTopHalf;
      const legDiagLen = Math.hypot(wmTopY, legRun * Math.SQRT2);
      const legTilt = Math.atan2(legRun, wmTopY);

      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const) {
        addBox(0.46, 0.46, 0.46, wmX + sx * wmBaseHalf, 0.23, wmZ + sz * wmBaseHalf, stoneWallMat, 0, 0, 0, 3);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wmX + sx * wmBaseHalf, 0.23, wmZ + sz * wmBaseHalf, 0.46, 0.46, 0.46);
        const midR = (wmBaseHalf + wmTopHalf) * 0.5;
        addBox(0.13, legDiagLen, 0.13, wmX + sx * midR, wmTopY * 0.5, wmZ + sz * midR, galvMetalMat, 0, -sz * legTilt, sx * legTilt, 4);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wmX + sx * midR, wmTopY * 0.5, wmZ + sz * midR, 0.13, legDiagLen, 0.13, -sz * legTilt, 0, sx * legTilt);
      }

      const bayHeights = [2.2, 4.6, 7.0, 9.4, 11.8, 13.45];
      for (let bi = 0; bi < bayHeights.length; bi++) {
        const y = bayHeights[bi];
        const hw = THREE.MathUtils.lerp(wmBaseHalf, wmTopHalf, y / wmTopY);
        const span = hw * 2;
        for (const sgn of [-1, 1] as const) {
          addBox(span, 0.08, 0.08, wmX, y, wmZ + sgn * hw, galvSteelDarkMat, 0, 0, 0, 3);
          addBox(0.08, 0.08, span, wmX + sgn * hw, y, wmZ, galvSteelDarkMat, 0, 0, 0, 3);
        }
        if (bi > 0) {
          const yPrev = bayHeights[bi - 1];
          const yMid = (y + yPrev) * 0.5;
          const dy = y - yPrev;
          const hwMid = THREE.MathUtils.lerp(wmBaseHalf, wmTopHalf, yMid / wmTopY);
          const diagLen = Math.hypot(hwMid * 2, dy);
          const diagAng = Math.atan2(dy, hwMid * 2);
          for (const sgn of [-1, 1] as const) {
            addBox(diagLen, 0.045, 0.045, wmX, yMid, wmZ + sgn * hwMid, galvSteelDarkMat, 0, 0, diagAng, 2);
            addBox(diagLen, 0.045, 0.045, wmX, yMid, wmZ + sgn * hwMid, galvSteelDarkMat, 0, 0, -diagAng, 2);
            addBox(0.045, 0.045, diagLen, wmX + sgn * hwMid, yMid, wmZ, galvSteelDarkMat, 0, diagAng, 0, 2);
            addBox(0.045, 0.045, diagLen, wmX + sgn * hwMid, yMid, wmZ, galvSteelDarkMat, 0, -diagAng, 0, 2);
          }
        }
      }

      // Elevated wooden maintenance platform, central steel pump rod & access ladder
      addBox(1.52, 0.12, 1.52, wmX, 12.45, wmZ, mats.weatheredWood, 0, 0, 0, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, wmX, 12.45, wmZ, 1.52, 0.12, 1.52);
      addCyl(0.055, 0.055, 13.8, 7, wmX, 7.0, wmZ, galvSteelDarkMat);
      for (let lr = 0; lr < 20; lr++) {
        const ly = 0.70 + lr * 0.58;
        const lz = wmZ + THREE.MathUtils.lerp(wmBaseHalf, wmTopHalf, ly / wmTopY) + 0.08;
        addBox(0.44, 0.035, 0.035, wmX, ly, lz, galvSteelDarkMat, 0, 0, 0, 2);
      }

      // Base pumphead, connecting supply pipe & hooped wooden water cistern
      addCyl(0.12, 0.16, 1.25, 8, wmX, 0.65, wmZ, darkIronMat);
      const cisX = wmX + cisOffX;
      const cisZ = wmZ + cisOffZ;
      const pipeLen = Math.hypot(cisOffX, cisOffZ);
      const pipeYaw = Math.atan2(cisOffX, cisOffZ);
      addCyl(0.05, 0.05, pipeLen, 6, (wmX + cisX) * 0.5, 1.15, (wmZ + cisZ) * 0.5, darkIronMat, Math.PI * 0.5, pipeYaw, 0);
      addCyl(1.42, 1.46, 1.75, 14, cisX, 0.90, cisZ, mats.weatheredWood);
      for (const hy of [0.35, 0.92, 1.48]) {
        const hGeo = new THREE.TorusGeometry(1.45, 0.028, 5, 16);
        hGeo.rotateX(Math.PI * 0.5);
        tmpGeos.push(hGeo);
        const hm = new THREE.Mesh(hGeo, darkIronMat);
        hm.position.set(cisX, hy, cisZ);
        bakeGroup.add(hm);
      }
      addCyl(1.34, 1.34, 0.06, 14, cisX, 1.66, cisZ, mats.fountainWater);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, cisX, 0.90, cisZ, 2.75, 1.75, 2.75);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, wmX, wmZ, 1.75, 1.75, 14.0, 0));
      colliders.push(localBoxToWorldAABB(cx, cz, 0, cisX, cisZ, 1.52, 1.52, 1.85, 0));

      // Iron gearbox head, tail boom & barn-red-tipped galvanized tail vane
      const headY = 14.15;
      addBox(0.68, 0.62, 1.35, wmX, headY, wmZ, galvSteelDarkMat, wmYaw, 0, 0, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, wmX, headY, wmZ, 0.68, 0.62, 1.35, 0, wmYaw, 0);
      const tailDist = 2.65;
      const tailX = wmX - Math.sin(wmYaw) * tailDist;
      const tailZ = wmZ - Math.cos(wmYaw) * tailDist;
      addBox(0.10, 0.14, tailDist, (tailX + wmX) * 0.5, headY + 0.06, (tailZ + wmZ) * 0.5, galvMetalMat, wmYaw, 0, 0, 3);
      addBox(0.06, 1.48, 2.05, tailX, headY + 0.16, tailZ, galvMetalMat, wmYaw, 0, 0, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, tailX, headY + 0.16, tailZ, 0.08, 1.48, 2.05, 0, wmYaw, 0);
      const tipDist = tailDist + 0.85;
      addBox(0.075, 1.52, 0.42, wmX - Math.sin(wmYaw) * tipDist, headY + 0.16, wmZ - Math.cos(wmYaw) * tipDist, barnRedMat, wmYaw, 0, 0, 3);

      // Animated 18-blade shared rotor mounted on pivot (zero per-block geometry allocation!)
      const rotorHubOffset = 0.82;
      const rotorPivot = new THREE.Group();
      rotorPivot.position.set(
        wmX + Math.sin(wmYaw) * rotorHubOffset,
        headY + blockY,
        wmZ + Math.cos(wmYaw) * rotorHubOffset
      );
      rotorPivot.rotation.y = wmYaw;
      const rotorSpin = new THREE.Group();
      for (let rpi = 0; rpi < bakedWindmillRotorParts.length; rpi++) {
        const rp = bakedWindmillRotorParts[rpi];
        const rm = new THREE.Mesh(rp.geo, rp.mat);
        rm.receiveShadow = true;
        rotorSpin.add(rm);
      }
      rotorPivot.add(rotorSpin);
      surfaceGroup.add(rotorPivot);
      windmillRotors.push({ rotor: rotorSpin, phase: (bx * 1.7 + bz * 2.3) % 6.28 });
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        0,
        wmX + Math.sin(wmYaw) * rotorHubOffset,
        headY,
        wmZ + Math.cos(wmYaw) * rotorHubOffset,
        4.1,
        4.1,
        0.35,
        0,
        wmYaw,
        0
      );
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, wmX, wmZ, 2.6, 3.2, 16.8, 0));
    };

    // Soft interior meadow turf draped over country terrain heightfield (+0.045m top, skirt +0.002m)
    const meadowGeo = buildWobblyCountryMeadowGeo(bx, bz, cx, cz);
    tmpGeos.push(meadowGeo);
    rootBakeGroup.add(new THREE.Mesh(meadowGeo, meadowMat));

    // Instanced detail arrays
    const trunkMats: THREE.Matrix4[] = [];
    const leafPrimary: THREE.Matrix4[] = [];
    const leafAccent: THREE.Matrix4[] = [];
    const woodFenceMats: THREE.Matrix4[] = [];
    const wheatMats: THREE.Matrix4[] = [];
    const cornMats: THREE.Matrix4[] = [];
    const appleMats: THREE.Matrix4[] = [];
    const pumpkinMats: THREE.Matrix4[] = [];
    const hayMats: THREE.Matrix4[] = [];

    // Helper: split-rail wooden fence segment (clips cleanly around West Rail tracks & siding platforms!)
    const pushSplitRailFence = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const spans = Math.max(1, Math.round(len / 3.4));
      const ang = Math.atan2(x1 - x0, z1 - z0);
      for (let i = 0; i <= spans; i++) {
        const t = i / spans;
        const px = THREE.MathUtils.lerp(x0, x1, t);
        const pz = THREE.MathUtils.lerp(z0, z1, t);
        if (isPointInWestRailClearance(cx + px, cz + pz, 0.45)) continue;
        pushMatrix(woodFenceMats, px, 0.62, pz, 0.14, 1.24, 0.14);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px, 0.62, pz, 0.14, 1.24, 0.14);
      }
      for (let i = 0; i < spans; i++) {
        const t0 = i / spans;
        const t1 = (i + 1) / spans;
        const tm = (i + 0.5) / spans;
        const xa = THREE.MathUtils.lerp(x0, x1, t0);
        const za = THREE.MathUtils.lerp(z0, z1, t0);
        const xb = THREE.MathUtils.lerp(x0, x1, t1);
        const zb = THREE.MathUtils.lerp(z0, z1, t1);
        const mx = THREE.MathUtils.lerp(x0, x1, tm);
        const mz = THREE.MathUtils.lerp(z0, z1, tm);
        if (
          isPointInWestRailClearance(cx + mx, cz + mz, 0.45) ||
          isPointInWestRailClearance(cx + xa, cz + za, 0.35) ||
          isPointInWestRailClearance(cx + xb, cz + zb, 0.35)
        ) {
          continue;
        }
        const sl = len / spans + 0.12;
        pushMatrix(woodFenceMats, mx, 0.96, mz, 0.09, 0.11, sl, 0, ang, 0);
        pushMatrix(woodFenceMats, mx, 0.5, mz, 0.09, 0.11, sl, 0, ang, 0);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, mx, 0.96, mz, 0.09, 0.11, sl, 0, ang, 0);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, mx, 0.5, mz, 0.09, 0.11, sl, 0, ang, 0);
      }
    };

    // Perimeter farm fencing (leaving a farm gate entrance on south)
    pushSplitRailFence(-28.5, -28.5, 28.5, -28.5);
    pushSplitRailFence(-28.5, -28.5, -28.5, 28.5);
    pushSplitRailFence(28.5, -28.5, 28.5, 28.5);
    pushSplitRailFence(-28.5, 28.5, -4.5, 28.5);
    pushSplitRailFence(4.5, 28.5, 28.5, 28.5);

    let blockLabel = 'Country Farmland';
    let interiorBounds: { minX: number; maxX: number; minZ: number; maxZ: number; ceilY: number } | null = null;

    if (farmType === 0) {
      // ARCHETYPE 0: Golden Wheat Field, Walkable Junk-Market Red Gambrel Barn, Silo & Animated Metal Windmill
      blockLabel = 'Golden Wheat Homestead';
      const bxp = -15.5;
      const bzp = -14.5;
      const isRamshackleBarn = (hashCoords(seed, bx, bz, 991) & 1) === 1;
      appendJunkMarketBarn(bxp, bzp, 16.0, 18.0, 1, 'wheat', isRamshackleBarn);
      appendGrainSilo(-4.4, -17.5, -1);
      appendDetailedWindmill(-3.8, -8.5, 3.1, 0.0, -0.45);
      interiorBounds = { minX: bxp - 8.5, maxX: bxp + 8.5, minZ: bzp - 9.5, maxZ: bzp + 9.5, ceilY: 10.5 };

      // Dense golden wheat field covering East half of block (trimmed strictly clear of silo, windmill & cistern!)
      addBox(25.6, 0.032, 48.0, 14.2, 0.064, 1.0, plowedSoilMat);
      for (let gx = 2.4; gx <= 26.0; gx += 2.35) {
        const overlapsGateApron = gx < 4.2;
        for (let gz = -22.0; gz <= 24.0; gz += 2.35) {
          if (overlapsGateApron && gz > 11.5) continue;
          const jx = gx + (rng() - 0.5) * 0.45;
          const jz = gz + (rng() - 0.5) * 0.45;
          const h = 1.05 + rng() * 0.35;
          pushMatrix(wheatMats, jx, h * 0.5 + 0.06, jz, 1.85, h, 1.85, 0, rng() * 0.4, 0);
        }
        if (overlapsGateApron) {
          pushStaticBoxCaster(staticCasters, cx, cz, 0, gx, 0.66, -5.5, 1.85, 1.18, 33.4);
        } else {
          pushStaticBoxCaster(staticCasters, cx, cz, 0, gx, 0.66, 1.0, 1.85, 1.18, 46.8);
        }
      }
      // Stacked golden hay bales flanking west yard (clear of open barn double doorway!)
      for (const [hx, hz, ry] of [
        [-22.2, 4.5, 0.12],
        [-20.0, 4.8, -0.18],
        [-21.1, 4.6, 0.05],
        [-11.2, 13.8, 0.32],
        [-9.0, 14.2, -0.14],
      ] as const) {
        const hy = hx === -21.1 ? 1.58 : 0.58;
        pushMatrix(hayMats, hx, hy, hz, 1.85, 1.05, 1.15, 0, ry, 0);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, hx, hy, hz, 1.85, 1.05, 1.15, 0, ry, 0);
      }
      // Dirt farm track from south meadow edge (+28.98) straight up to the barn's open front ramp + truck apron
      addBox(5.4, 0.024, 32.8, bxp, 0.058, 12.56, dirtRoadMat);
      addBox(5.4, 0.024, 16.5, 0, 0.094, 20.72, dirtRoadMat);
    } else if (farmType === 1) {
      // ARCHETYPE 1: Tilled Row-Crop Corn & Vegetable Farm + Walkable Packing Shed + Farm Truck
      blockLabel = 'Row-Crop Corn & Vegetable Farm';
      addBox(48.0, 0.032, 48.0, 0, 0.064, 0, plowedSoilMat);
      // North-West & North-East tall green cornstalk rows
      for (let rx = -24.0; rx <= 24.0; rx += 2.2) {
        addBox(0.95, 0.12, 26.0, rx, 0.142, -11.5, plowedSoilMat);
        for (let rz = -23.5; rz <= 0.5; rz += 2.1) {
          const ch = 1.75 + rng() * 0.55;
          pushMatrix(cornMats, rx + (rng() - 0.5) * 0.2, ch * 0.5 + 0.14, rz, 0.85, ch, 0.85, 0, rng() * 1.5, 0);
        }
        pushStaticBoxCaster(staticCasters, cx, cz, 0, rx, 1.12, -11.5, 0.85, 1.95, 24.8);
      }
      // South-West vegetable & orange pumpkin patch
      for (let px = -23.0; px <= -4.0; px += 2.6) {
        addBox(1.1, 0.12, 18.0, px, 0.142, 14.5, plowedSoilMat);
        for (let pz = 6.5; pz <= 22.5; pz += 2.4) {
          pushMatrix(cornMats, px, 0.30, pz, 1.15, 0.36, 1.15, 0, rng() * 3.1, 0);
          if (rng() > 0.32) {
            pushMatrix(pumpkinMats, px + (rng() - 0.5) * 0.5, 0.38, pz + (rng() - 0.5) * 0.5, 0.42, 0.34, 0.42);
          }
        }
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px, 0.30, 14.5, 1.15, 0.36, 17.0);
      }
      // Wooden scarecrow standing guard in the patch
      addBox(0.14, 2.2, 0.14, -13.0, 1.12, 14.0, mats.weatheredWood);
      addBox(1.5, 0.12, 0.12, -13.0, 1.77, 14.0, mats.weatheredWood);
      addBox(0.45, 0.45, 0.45, -13.0, 2.27, 14.0, hayBaleMat);
      addBox(0.9, 0.08, 0.9, -13.0, 2.54, 14.0, roofShingles[1]);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, -13.0, 1.12, 14.0, 0.16, 2.2, 0.16);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, -13.0, 1.77, 14.0, 1.5, 0.14, 0.14);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, -13.0, 2.34, 14.0, 0.52, 0.52, 0.52);

      // South-East WALKABLE Timber Packing Shed (8.6m x 6.2m at (16.5, 14.5))
      const shX = 16.5;
      const shZ = 14.5;
      const shW = 8.6;
      const shD = 6.2;
      const shHalfW = shW * 0.5;
      const shHalfD = shD * 0.5;
      const shWallT = 0.24;
      const shFloorY = 0.22;
      const shEaveY = 3.46;
      const shWallH = shEaveY - shFloorY;

      // Stone foundation sill + plank interior floor + wooden entry threshold ramp
      addBox(shW + 0.24, 0.12, shD + 0.24, shX, 0.11, shZ, stoneWallMat, 0, 0, 0, 5);
      addIntBox(shW - shWallT, 0.08, shD - shWallT, shX, shFloorY - 0.04, shZ, interiorPlankLamMat, false, 0, 0, 0, 4);
      addBox(2.04, 0.08, shWallT, shX - 1.5, shFloorY - 0.04, shZ + shHalfD, darkTimberMat, 0, 0, 0, 3);
      addBox(2.15, 0.07, 1.15, shX - 1.5, 0.135, shZ + shHalfD + 0.62, mats.weatheredWood, 0, 0.11, 0, 3);
      interiorFloors.push({
        minX: shX - shHalfW + 0.14,
        maxX: shX + shHalfW - 0.14,
        minZ: shZ - shHalfD + 0.14,
        maxZ: shZ + shHalfD - 0.14,
        y: shFloorY + blockY,
      });
      interiorStairs.push({
        minX: shX - 2.5,
        maxX: shX - 0.5,
        minZ: shZ + shHalfD - 0.08,
        maxZ: shZ + shHalfD + 1.25,
        axis: 'z',
        dir: -1,
        yLow: 0.08 + blockY,
        yHigh: shFloorY + blockY,
      });

      const addShedWall = (wx: number, wy: number, wz: number, w: number, h: number, d: number, withCol = true) => {
        addBox(w, h, d, wx, wy, wz, mats.weatheredWood, 0, 0, 0, 5);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wy, wz, w, h, d);
        if (withCol) {
          colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, w * 0.5 + 0.05, d * 0.5 + 0.05, wy + h * 0.5, shFloorY - 0.15));
        }
      };

      // South Front Wall: open 2.0m doorway at x = shX - 1.5 + swung-open door leaf + transparent window at x = shX + 2.0!
      // Left pier: shX - 4.3 .. shX - 2.5 (len 1.8)
      addShedWall(shX - 3.4, shFloorY + shWallH * 0.5, shZ + shHalfD, 1.8, shWallH, shWallT);
      // Door lintel: shX - 2.5 .. shX - 0.5 (y = 2.68 .. 3.46)
      addShedWall(shX - 1.5, 2.68 + (shEaveY - 2.68) * 0.5, shZ + shHalfD, 2.0, shEaveY - 2.68, shWallT, false);
      // Center pier: shX - 0.5 .. shX + 1.3 (len 1.8)
      addShedWall(shX + 0.4, shFloorY + shWallH * 0.5, shZ + shHalfD, 1.8, shWallH, shWallT);
      // Right window bay: shX + 1.3 .. shX + 2.7 (len 1.4, window y = 1.18 .. 2.38)
      addShedWall(shX + 2.0, shFloorY + 0.48, shZ + shHalfD, 1.4, 0.96, shWallT);
      addShedWall(shX + 2.0, 2.38 + (shEaveY - 2.38) * 0.5, shZ + shHalfD, 1.4, shEaveY - 2.38, shWallT, false);
      addFarmFramedWindow(shX + 2.0, 1.18, shZ + shHalfD, 1.4, 1.20, shWallT, 'NS', 1);
      // Right pier: shX + 2.7 .. shX + 4.3 (len 1.6)
      addShedWall(shX + 3.5, shFloorY + shWallH * 0.5, shZ + shHalfD, 1.6, shWallH, shWallT);
      // Swung-open mahogany packing shed door leaf inward on left jamb
      addBox(0.08, 2.40, 1.45, shX - 2.36, shFloorY + 1.22, shZ + shHalfD - 0.80, mats.mahoganyWood, -0.22, 0, 0, 4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, shX - 2.36, shFloorY + 1.22, shZ + shHalfD - 0.80, 0.08, 2.40, 1.45, 0, -0.22, 0);

      // North Solid Back Wall
      addShedWall(shX, shFloorY + shWallH * 0.5, shZ - shHalfD, shW, shWallH, shWallT);

      // East & West Side Walls (trimmed cleanly between inner faces of N/S walls, each with a framed window!)
      const shInnerD = shD - shWallT;
      for (const sgn of [-1, 1] as const) {
        const wx = shX + sgn * shHalfW;
        const winL = 1.40;
        const pLen = (shInnerD - winL) * 0.5;
        addShedWall(wx, shFloorY + shWallH * 0.5, shZ - winL * 0.5 - pLen * 0.5, shWallT, shWallH, pLen);
        addShedWall(wx, shFloorY + shWallH * 0.5, shZ + winL * 0.5 + pLen * 0.5, shWallT, shWallH, pLen);
        addShedWall(wx, shFloorY + 0.48, shZ, shWallT, 0.96, winL);
        addShedWall(wx, 2.38 + (shEaveY - 2.38) * 0.5, shZ, shWallT, shEaveY - 2.38, winL, false);
        addFarmFramedWindow(wx, 1.18, shZ, winL, 1.20, shWallT, 'EW', sgn);
      }

      // Hollow Two-Slope Pitched Shingle Roof + Gable End Triangles + Exposed Timber Rafters
      const shRoofRise = 1.95;
      const shSlopeRun = shHalfD + 0.35;
      const shSlopeLen = Math.hypot(shSlopeRun, shRoofRise) + 0.16;
      const shSlopeAng = Math.atan2(shRoofRise, shSlopeRun);
      for (const sgn of [-1, 1] as const) {
        addBox(shW + 0.65, 0.18, shSlopeLen, shX, shEaveY + shRoofRise * 0.5 - 0.04, shZ + sgn * (shSlopeRun * 0.5), roofShingles[1], 0, sgn * shSlopeAng, 0, 5);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, shX, shEaveY + shRoofRise * 0.5 - 0.04, shZ + sgn * (shSlopeRun * 0.5), shW + 0.65, 0.18, shSlopeLen, sgn * shSlopeAng, 0, 0);
      }
      for (const gx of [shX - shHalfW, shX + shHalfW]) {
        const gShape = new THREE.Shape();
        gShape.moveTo(-shHalfD, 0);
        gShape.lineTo(shHalfD, 0);
        gShape.lineTo(0, shRoofRise);
        gShape.closePath();
        const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: shWallT, bevelEnabled: false });
        gGeo.translate(0, 0, -shWallT * 0.5);
        gGeo.rotateY(Math.PI * 0.5);
        tmpGeos.push(gGeo);
        const gm = new THREE.Mesh(gGeo, mats.weatheredWood);
        gm.position.set(gx, shEaveY, shZ);
        bakeGroup.add(gm);
        pushStaticPrismCaster(staticCasters, gablePrismOccluder, cx, cz, 0, gx, shEaveY, shZ, shD, shRoofRise, shWallT, Math.PI * 0.5);
      }
      for (const rxOff of [-2.4, 0, 2.4]) {
        addIntBox(0.16, 0.18, shInnerD, shX + rxOff, shEaveY - 0.06, shZ, darkTimberMat, false, 0, 0, 0, 4);
      }

      // Walkable Packing Shed Interior: North wooden sorting table, crates, pumpkins & East storage shelf
      addIntBox(5.6, 0.88, 1.05, shX + 0.3, shFloorY + 0.44, shZ - shHalfD + 0.72, mats.weatheredWood, true, 0, 0, 0, 4);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, shX + 0.3, shZ - shHalfD + 0.72, 2.86, 0.60, shFloorY + 1.2, shFloorY - 0.1));
      for (let pi = 0; pi < 3; pi++) {
        addIntBox(0.76, 0.58, 0.76, shX - 1.5 + pi * 1.45, shFloorY + 1.17, shZ - shHalfD + 0.72, mats.crateWood, false, (pi - 1) * 0.12, 0, 0, 2);
      }
      addIntBox(0.42, 0.34, 0.42, shX + 2.2, shFloorY + 1.05, shZ - shHalfD + 0.72, pumpkinMat, false, 0.3, 0, 0, 2);
      addIntBox(0.75, 1.75, 2.4, shX + shHalfW - 0.56, shFloorY + 0.875, shZ + 0.3, mats.crateWood, true, 0, 0, 0, 3);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, shX + shHalfW - 0.56, shZ + 0.3, 0.45, 1.26, shFloorY + 1.9, shFloorY - 0.1));

      interiorLightSpecs.push({
        x: shX,
        y: shEaveY - 0.42,
        z: shZ + 0.2,
        dx: -0.18,
        dy: -0.78,
        dz: 0.60,
        innerDeg: 32,
        outerDeg: 70,
        range: 15.0,
        color: 0xffba68,
        intensity: 0.30,
        hangH: 0.34,
      });
      interiorBounds = { minX: shX - shHalfW - 0.6, maxX: shX + shHalfW + 0.6, minZ: shZ - shHalfD - 0.6, maxZ: shZ + shHalfD + 1.4, ceilY: shEaveY + shRoofRise };
      pushRainShelterBox(rainShelters, cx, cz, 0, shX, shZ, shHalfW + 0.35, shHalfD + 0.35, -0.5, shEaveY + shRoofRise);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, shX, shZ, shHalfW + 0.5, shHalfD + 0.5, shEaveY + shRoofRise + 0.6, 0));

      // Elevated wooden water tank & irrigation trough (water sits cleanly proud of trough!)
      addCyl(1.45, 1.45, 2.2, 12, shX - 6.8, 4.12, shZ - 1.5, mats.crateWood);
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, 0, shX - 6.8, 4.12, shZ - 1.5, 1.45, 2.2, 1.45);
      for (const [tx, tz] of [
        [-0.9, -0.9],
        [0.9, -0.9],
        [-0.9, 0.9],
        [0.9, 0.9],
      ] as const) {
        addBox(0.18, 3.1, 0.18, shX - 6.8 + tx, 1.57, shZ - 1.5 + tz, mats.weatheredWood);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, shX - 6.8 + tx, 1.57, shZ - 1.5 + tz, 0.18, 3.1, 0.18);
      }
      addBox(3.4, 0.55, 0.95, shX - 6.8, 0.32, shZ + 1.8, mats.weatheredWood);
      addBox(3.1, 0.08, 0.72, shX - 6.8, 0.60, shZ + 1.8, mats.fountainWater);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, shX - 6.8, 0.32, shZ + 1.8, 3.4, 0.55, 0.95);
      // Harvest crates placed cleanly east of the open packing shed doorway!
      for (let c = 0; c < 3; c++) {
        addBox(0.85, 0.72, 0.85, shX + 1.2 + c * 0.95, 0.42, shZ + 4.1, mats.crateWood);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, shX + 1.2 + c * 0.95, 0.42, shZ + 4.1, 0.85, 0.72, 0.85);
      }
      // Vintage farm flatbed truck parked on plowed yard
      const fTruck = build1920sTruck(mats, { variantIdx: Math.abs(bx * 5 + bz), withCargo: true });
      fTruck.position.set(4.5, 0.08 + blockY, 17.5);
      fTruck.rotation.y = 0.12;
      surfaceGroup.add(fTruck);
      push1920sTruckCasters(staticCasters, cx, cz, 0, 4.5, 17.5, 0.12);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 4.5, 17.5, 1.5, 3.4, 2.6, 0));
      pushLightAnchor(lightAnchors, cx, cz, 0, shX, 2.8, shZ + 0.5, 0xffc66e, 8.5, 16, 1.65, rng() * 6.28, false);
    } else if (farmType === 2) {
      // ARCHETYPE 2: Geometric Apple / Fruit Orchard + Walkable Junk-Market Cider Barn, Silo & Animated Windmill!
      blockLabel = 'Country Apple Orchard';
      // Low dry-stone orchard wall along south (trimmed cleanly clear of West Rail tracks/sidings!)
      for (const sgn of [-1, 1] as const) {
        let xMin = sgn < 0 ? -27.5 : 5.5;
        let xMax = sgn < 0 ? -5.5 : 27.5;
        while (xMin < xMax - 1.0 && isPointInWestRailClearance(cx + xMin, cz + 27.6, 0.6)) xMin += 1.0;
        while (xMax > xMin + 1.0 && isPointInWestRailClearance(cx + xMax, cz + 27.6, 0.6)) xMax -= 1.0;
        if (xMax - xMin >= 2.0) {
          addBox(xMax - xMin, 0.88, 0.65, (xMin + xMax) * 0.5, 0.46, 27.6, stoneWallMat);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, (xMin + xMax) * 0.5, 0.46, 27.6, xMax - xMin, 0.88, 0.65);
        }
      }
      // Dirt orchard cart track up center (strictly above meadow 0.045, inset 0.02 from ±29 -> zero edge coplanar!)
      addBox(4.4, 0.024, 57.96, 0, 0.058, 0, dirtRoadMat);
      // Ordered grid of fruiting apple trees with red apple speckles & wooden crates (clear of NE barn, silo & windmill!)
      const orchCols = [-22.0, -14.5, -7.0, 7.0, 14.5, 22.0];
      const orchRows = [-22.0, -13.5, -5.0, 3.5, 12.0, 20.5];
      for (const ox of orchCols) {
        for (const oz of orchRows) {
          if (ox > 1.5 && oz < -3.0) continue; // Space for walkable cider barn, silo & windmill!
          if (isPointInWestRailClearance(cx + ox, cz + oz, 3.6)) continue;
          pushDetailedTree(trunkMats, leafPrimary, leafAccent, ox, oz, 0.045, 0.86 + rng() * 0.16, rng, 'orchard', {
            casters: staticCasters,
            cx,
            cz,
            rotSteps: 0,
          });
          for (let a = 0; a < 4; a++) {
            const ang = (a / 4) * Math.PI * 2 + rng();
            pushMatrix(
              appleMats,
              ox + Math.cos(ang) * 1.15,
              2.45 + rng() * 0.9,
              oz + Math.sin(ang) * 1.15,
              0.22,
              0.22,
              0.22
            );
          }
          if (rng() > 0.72) {
            addBox(0.76, 0.62, 0.76, ox + 1.1, 0.35, oz + 0.8, mats.crateWood);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, ox + 1.1, 0.35, oz + 0.8, 0.76, 0.62, 0.76);
          }
        }
      }
      // Walkable Junk-Market Cider Press Barn + Cylindrical Silo + Animated Galvanized Metal Windmill at NE corner!
      const cbx = 16.0;
      const cbz = -16.5;
      const isRamshackleBarn = (hashCoords(seed, bx, bz, 991) & 1) === 1;
      appendJunkMarketBarn(cbx, cbz, 14.4, 16.0, -1, 'orchard', isRamshackleBarn);
      appendGrainSilo(5.7, -19.0, 1);
      appendDetailedWindmill(5.4, -10.5, 0.0, 3.2, 0.42);
      interiorBounds = { minX: cbx - 7.8, maxX: cbx + 7.8, minZ: cbz - 8.6, maxZ: cbz + 8.6, ceilY: 10.2 };
      // Stacked cider barrels beside the west front barn pier (clear of open double doorway!)
      for (let i = 0; i < 3; i++) {
        addCyl(0.38, 0.42, 0.95, 10, cbx - 5.4 + i * 0.95, 0.52, cbz + 9.2, mats.mahoganyWood);
        pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, 0, cbx - 5.4 + i * 0.95, 0.52, cbz + 9.2, 0.4, 0.95, 0.4);
      }
    } else {
      // ARCHETYPE 3: Rolling Meadow Pasture, Dry-Stone Paddocks, Haystacks & Walkable Horse Stable
      // (Also used on Monorail North Loop block (29,-29) with central meadow clear for A-frame bents!)
      blockLabel = isMonoLoopBlock ? 'Monorail Terminus Meadow' : 'Country Meadow Pasture';
      if (!isMonoLoopBlock) {
        // Interior dry-stone cross paddock wall (ends north of south gate truck loading apron)
        addBox(0.65, 0.9, 36.5, 0, 0.48, -6.75, stoneWallMat);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, 0.48, -6.75, 0.65, 0.9, 36.5);
        addBox(5.4, 0.024, 16.5, 0, 0.058, 20.72, dirtRoadMat);

        // WALKABLE Timber Horse Stable & Hay Shelter at (-17.5, -17.5)
        const stx = -17.5;
        const stz = -17.5;
        const stW = 11.6;
        const stD = 7.8;
        const stHalfW = stW * 0.5;
        const stHalfD = stD * 0.5;
        const stWallT = 0.26;
        const stFloorY = 0.18;
        const stEaveY = 3.55;
        const stWallH = stEaveY - stFloorY;

        addBox(stW + 0.28, 0.12, stD + 0.28, stx, 0.09, stz, stoneWallMat, 0, 0, 0, 5);
        addIntBox(stW - stWallT, 0.08, stD - stWallT, stx, stFloorY - 0.04, stz, interiorPlankLamMat, false, 0, 0, 0, 5);
        addBox(2.64, 0.08, stWallT, stx, stFloorY - 0.04, stz + stHalfD, darkTimberMat, 0, 0, 0, 3);
        addBox(2.75, 0.07, 1.15, stx, 0.11, stz + stHalfD + 0.62, mats.weatheredWood, 0, 0.09, 0, 3);
        interiorFloors.push({
          minX: stx - stHalfW + 0.14,
          maxX: stx + stHalfW - 0.14,
          minZ: stz - stHalfD + 0.14,
          maxZ: stz + stHalfD - 0.14,
          y: stFloorY + blockY,
        });
        interiorStairs.push({
          minX: stx - 1.35,
          maxX: stx + 1.35,
          minZ: stz + stHalfD - 0.08,
          maxZ: stz + stHalfD + 1.25,
          axis: 'z',
          dir: -1,
          yLow: 0.045 + blockY,
          yHigh: stFloorY + blockY,
        });

        const addStabWall = (wx: number, wy: number, wz: number, w: number, h: number, d: number, withCol = true) => {
          addBox(w, h, d, wx, wy, wz, mats.weatheredWood, 0, 0, 0, 5);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, wy, wz, w, h, d);
          if (withCol) {
            colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, w * 0.5 + 0.05, d * 0.5 + 0.05, wy + h * 0.5, stFloorY - 0.15));
          }
        };

        // South Front Wall: open 2.6m central breezeway doorway + twin open-top Dutch stall bays (lower barn-red half-doors)!
        addStabWall(stx, 2.86 + (stEaveY - 2.86) * 0.5, stz + stHalfD, 2.6, stEaveY - 2.86, stWallT, false);
        for (const sgn of [-1, 1] as const) {
          // Inner pier between breezeway (1.3) and Dutch stall bay (2.5..4.5)
          addStabWall(stx + sgn * 1.9, stFloorY + stWallH * 0.5, stz + stHalfD, 1.2, stWallH, stWallT);
          // Outer corner pier (4.5..5.8)
          addStabWall(stx + sgn * 5.15, stFloorY + stWallH * 0.5, stz + stHalfD, 1.3, stWallH, stWallT);
          // Lower barn-red Dutch stall half-door (y = 0.18..1.38) + upper lintel (2.68..3.55), leaving open stall window (1.38..2.68)!
          addBox(2.0, 1.20, 0.14, stx + sgn * 3.5, stFloorY + 0.60, stz + stHalfD + 0.02, barnRedMat, 0, 0, 0, 3);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, stx + sgn * 3.5, stFloorY + 0.60, stz + stHalfD + 0.02, 2.0, 1.20, 0.14);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, stx + sgn * 3.5, stz + stHalfD, 1.02, 0.18, stFloorY + 1.45, stFloorY - 0.15));
          addStabWall(stx + sgn * 3.5, 2.68 + (stEaveY - 2.68) * 0.5, stz + stHalfD, 2.0, stEaveY - 2.68, stWallT, false);
        }

        // North Back Wall with twin framed stable windows
        addStabWall(stx, stFloorY + stWallH * 0.5, stz - stHalfD, 4.4, stWallH, stWallT);
        for (const sgn of [-1, 1] as const) {
          addStabWall(stx + sgn * 4.9, stFloorY + stWallH * 0.5, stz - stHalfD, 1.8, stWallH, stWallT);
          addStabWall(stx + sgn * 3.1, stFloorY + 0.65, stz - stHalfD, 1.8, 1.30, stWallT);
          addStabWall(stx + sgn * 3.1, 2.62 + (stEaveY - 2.62) * 0.5, stz - stHalfD, 1.8, stEaveY - 2.62, stWallT, false);
          addFarmFramedWindow(stx + sgn * 3.1, 1.48, stz - stHalfD, 1.8, 1.14, stWallT, 'NS', -1);
        }

        // East & West Side Walls (trimmed cleanly between inner faces of N/S walls)
        const stInnerD = stD - stWallT;
        for (const sgn of [-1, 1] as const) {
          addStabWall(stx + sgn * stHalfW, stFloorY + stWallH * 0.5, stz, stWallT, stWallH, stInnerD);
        }

        // Hollow Two-Slope Pitched Shingle Roof + Gable End Triangles + Exposed Rafters
        const stRoofRise = 2.35;
        const stSlopeRun = stHalfD + 0.35;
        const stSlopeLen = Math.hypot(stSlopeRun, stRoofRise) + 0.16;
        const stSlopeAng = Math.atan2(stRoofRise, stSlopeRun);
        for (const sgn of [-1, 1] as const) {
          addBox(stW + 0.65, 0.18, stSlopeLen, stx, stEaveY + stRoofRise * 0.5 - 0.04, stz + sgn * (stSlopeRun * 0.5), roofShingles[2], 0, sgn * stSlopeAng, 0, 5);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, stx, stEaveY + stRoofRise * 0.5 - 0.04, stz + sgn * (stSlopeRun * 0.5), stW + 0.65, 0.18, stSlopeLen, sgn * stSlopeAng, 0, 0);
        }
        for (const gx of [stx - stHalfW, stx + stHalfW]) {
          const gShape = new THREE.Shape();
          gShape.moveTo(-stHalfD, 0);
          gShape.lineTo(stHalfD, 0);
          gShape.lineTo(0, stRoofRise);
          gShape.closePath();
          const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: stWallT, bevelEnabled: false });
          gGeo.translate(0, 0, -stWallT * 0.5);
          gGeo.rotateY(Math.PI * 0.5);
          tmpGeos.push(gGeo);
          const gm = new THREE.Mesh(gGeo, mats.weatheredWood);
          gm.position.set(gx, stEaveY, stz);
          bakeGroup.add(gm);
          pushStaticPrismCaster(staticCasters, gablePrismOccluder, cx, cz, 0, gx, stEaveY, stz, stD, stRoofRise, stWallT, Math.PI * 0.5);
        }
        for (const rxOff of [-3.4, -1.2, 1.2, 3.4]) {
          addIntBox(0.16, 0.18, stInnerD, stx + rxOff, stEaveY - 0.06, stz, darkTimberMat, false, 0, 0, 0, 4);
        }

        // Walkable Stable Interior: 4 open walk-in wooden stall bays flanking the wide 2.8m central breezeway + hay mangers!
        for (const sgn of [-1, 1] as const) {
          // Cross partition dividing north & south stalls on each flank (leaving wide walk-in aisle at x = stx ± 1.4!)
          const partX = stx + sgn * 3.65;
          addIntBox(4.0, 1.55, 0.14, partX, stFloorY + 0.775, stz, darkTimberMat, true, 0, 0, 0, 4);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, partX, stz, 2.04, 0.12, stFloorY + 1.65, stFloorY - 0.1));
          // Corner posts facing central aisle (stx ± 1.65)
          addIntBox(0.18, stWallH, 0.18, stx + sgn * 1.65, stFloorY + stWallH * 0.5, stz, darkTimberMat, true, 0, 0, 0, 3);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, stx + sgn * 1.65, stz, 0.15, 0.15, stEaveY, stFloorY - 0.1));
          // Hay bales & feed mangers tucked cleanly against outer East/West stall walls
          for (const zOff of [-2.2, 2.0]) {
            addIntBox(0.92, 0.68, 1.28, stx + sgn * (stHalfW - 0.72), stFloorY + 0.34, stz + zOff, hayBaleMat, false, 0, 0, 0, 3);
            colliders.push(localBoxToWorldAABB(cx, cz, 0, stx + sgn * (stHalfW - 0.72), stz + zOff, 0.52, 0.70, stFloorY + 0.9, stFloorY - 0.1));
          }
        }
        // Feed barrel tucked in North central aisle end
        addIntCyl(0.38, 0.42, 0.92, 10, stx, stFloorY + 0.46, stz - stHalfD + 0.65, mats.mahoganyWood);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, stx, stz - stHalfD + 0.65, 0.46, 0.46, stFloorY + 1.0, stFloorY - 0.1));

        interiorLightSpecs.push({
          x: stx,
          y: stEaveY - 0.40,
          z: stz + 0.4,
          dx: 0.0,
          dy: -0.78,
          dz: 0.62,
          innerDeg: 34,
          outerDeg: 70,
          range: 16.0,
          color: 0xffb968,
          intensity: 0.30,
          hangH: 0.34,
        });
        interiorBounds = { minX: stx - stHalfW - 0.6, maxX: stx + stHalfW + 0.6, minZ: stz - stHalfD - 0.6, maxZ: stz + stHalfD + 1.4, ceilY: stEaveY + stRoofRise };
        pushRainShelterBox(rainShelters, cx, cz, 0, stx, stz, stHalfW + 0.35, stHalfD + 0.35, -0.5, stEaveY + stRoofRise);
        skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, stx, stz, stHalfW + 0.5, stHalfD + 0.5, stEaveY + stRoofRise + 0.6, 0));

        // Wooden watering trough (water sits cleanly proud of trough!)
        addBox(3.4, 0.62, 1.0, stx + 8.5, 0.34, stz + 2.5, mats.weatheredWood);
        addBox(3.1, 0.08, 0.78, stx + 8.5, 0.66, stz + 2.5, mats.fountainWater);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, stx + 8.5, 0.34, stz + 2.5, 3.4, 0.62, 1.0);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, stx + 8.5, stz + 2.5, 1.78, 0.58, 0.9, 0));
        pushLightAnchor(lightAnchors, cx, cz, 0, stx, 2.9, stz + 0.8, 0xffc66e, 8.5, 16, 1.65, rng() * 6.28, false);

        // Large golden haystacks scattered across east pasture
        for (const [hx, hz, hr] of [
          [14.0, -12.0, 2.4],
          [19.5, 5.0, 2.2],
          [10.5, 14.5, 2.5],
          [-14.5, 11.5, 2.1],
        ] as const) {
          addCyl(hr * 0.45, hr, 2.5, 10, hx, 1.28, hz, hayBaleMat);
          pushStaticPrismCaster(staticCasters, haystackOccluder, cx, cz, 0, hx, 1.28, hz, hr, 2.5, hr);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, hx, hz, hr * 0.85, hr * 0.85, 2.6, 0));
        }
      } else {
        // Monorail turnaround loop meadow: keep center clear for elevated loop piers, place hay bales on perimeter
        for (const [hx, hz] of [
          [-24.0, -24.0],
          [-21.5, -23.5],
          [23.5, 23.5],
        ] as const) {
          pushMatrix(hayMats, hx, 0.58, hz, 1.9, 1.05, 1.15, 0, 0.2, 0);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, hx, 0.58, hz, 1.9, 1.05, 1.15, 0, 0.2, 0);
        }
      }
      // Spreading pasture shade oaks around field corners
      for (const [tx, tz] of [
        [-25.5, 23.0],
        [25.5, -24.0],
        [24.5, 23.5],
        [-24.5, -4.0],
      ] as const) {
        if (isPointInWestRailClearance(cx + tx, cz + tz, 3.6)) continue;
        pushDetailedTree(trunkMats, leafPrimary, leafAccent, tx, tz, 0.045, 1.18 + rng() * 0.25, rng, 'oak', {
          casters: staticCasters,
          cx,
          cz,
          rotSteps: 0,
        });
      }
    }

    // Perimeter windbreak trees along north meadow edge (strictly inside |z| <= 29.0, clear of country road & tracks!)
    for (let i = 0; i < 4; i++) {
      const tx = -24.0 + i * 16.0 + (rng() - 0.5) * 2.5;
      if (isMonoLoopBlock && Math.abs(tx) < 16) continue;
      if (isPointInWestRailClearance(cx + tx, cz - 26.8, 3.6)) continue;
      pushDetailedTree(
        trunkMats,
        leafPrimary,
        leafAccent,
        tx,
        -26.8,
        0.045,
        0.95 + rng() * 0.3,
        rng,
        rng() > 0.5 ? 'oak' : 'cypress',
        { casters: staticCasters, cx, cz, rotSteps: 0 }
      );
    }

    // Add hanging enamel lamp fixtures into interior bake group for every farm interior cone light
    for (let li = 0; li < interiorLightSpecs.length; li++) {
      const ls = interiorLightSpecs[li];
      if (ls.hangH > 0.05) {
        addIntCyl(0.022, 0.022, ls.hangH, 6, ls.x, ls.y + ls.hangH * 0.5 + 0.12, ls.z, darkIronMat);
      }
      const shadeG = new THREE.ConeGeometry(0.32, 0.22, 10, 1, false);
      intTmpGeos.push(shadeG);
      const shadeM = new THREE.Mesh(shadeG, enamelShadeMat);
      shadeM.position.set(ls.x, ls.y + 0.12, ls.z);
      intBakeGroup.add(shadeM);
      const bulbG = new THREE.SphereGeometry(0.095, 7, 5);
      intTmpGeos.push(bulbG);
      const bulbM = new THREE.Mesh(bulbG, warmLampBulbMat);
      bulbM.position.set(ls.x, ls.y + 0.01, ls.z);
      intBakeGroup.add(bulbM);
    }

    if (blockY !== 0) {
      for (let i = 0; i < colliders.length; i++) {
        colliders[i].minY = (colliders[i].minY ?? 0) + blockY;
        colliders[i].maxY += blockY;
      }
      for (let i = 0; i < skyObstacles.length; i++) {
        skyObstacles[i].minY = (skyObstacles[i].minY ?? 0) + blockY;
        skyObstacles[i].maxY += blockY;
      }
      for (let i = 0; i < staticCasters.length; i++) {
        staticCasters[i].matrix.elements[13] += blockY;
      }
      for (let i = 0; i < interiorCasters.length; i++) {
        interiorCasters[i].matrix.elements[13] += blockY;
      }
      for (let i = 0; i < lightAnchors.length; i++) {
        lightAnchors[i].worldPos.y += blockY;
      }
      for (let i = 0; i < rainShelters.length; i++) {
        rainShelters[i].minY += blockY;
        rainShelters[i].maxY += blockY;
      }
    }

    const bakedParts = bakeGroupToParts(rootBakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const mat = bakedParts[i].mat;
      const isTransparent = !Array.isArray(mat) && Boolean(mat.transparent);
      const mesh = new THREE.Mesh(bakedParts[i].geo, mat);
      mesh.castShadow = !isSoftwareGl && !isTransparent;
      mesh.receiveShadow = !isTransparent;
      surfaceGroup.add(mesh);
    }

    const bakedIntParts = bakeGroupToParts(intRootBakeGroup, (g) => g);
    for (let i = 0; i < intTmpGeos.length; i++) intTmpGeos[i].dispose();
    for (let i = 0; i < bakedIntParts.length; i++) {
      const mesh = new THREE.Mesh(bakedIntParts[i].geo, bakedIntParts[i].mat);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      hotelInteriorGroup.add(mesh);
    }

    const addInst = (mesh: THREE.InstancedMesh) => {
      mesh.position.y = blockY;
      surfaceGroup.add(mesh);
    };
    if (woodFenceMats.length > 0) addInst(buildInstancedMeshFromMatrices(unitBoxGeo, mats.weatheredWood, woodFenceMats));
    if (wheatMats.length > 0) addInst(buildInstancedMeshFromMatrices(unitBoxGeo, wheatGoldMat, wheatMats));
    if (cornMats.length > 0) addInst(buildInstancedMeshFromMatrices(unitBoxGeo, cornGreenMat, cornMats));
    if (appleMats.length > 0) addInst(buildInstancedMeshFromMatrices(foliageBlobGeo, appleRedMat, appleMats));
    if (pumpkinMats.length > 0) addInst(buildInstancedMeshFromMatrices(foliageBlobGeo, pumpkinMat, pumpkinMats));
    if (hayMats.length > 0) addInst(buildInstancedMeshFromMatrices(unitBoxGeo, hayBaleMat, hayMats));
    if (trunkMats.length > 0) addInst(buildInstancedMeshFromMatrices(unitCylGeo, barkMat, trunkMats));
    if (leafPrimary.length > 0) addInst(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageOakMat, leafPrimary));
    if (leafAccent.length > 0) addInst(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageLightMat, leafAccent));

    // 1 Country farmer / resident per farm block on clear yard or cart track (never in Scrub!)
    const rawFarmSpots =
      farmType === 0
        ? [
            { x: -15.5, z: 8.5, y: blockY + 0.07, rotY: 0.35 + rng() * 0.9, withLetter: false },
            { x: -15.5, z: 18.0, y: blockY + 0.07, rotY: -0.4 + rng() * 0.9, withLetter: false },
            { x: -1.5, z: 19.5, y: blockY + 0.106, rotY: -0.8 + rng() * 0.9, withLetter: false },
            { x: -6.5, z: 8.0, y: blockY + 0.045, rotY: 0.9 + rng() * 0.8, withLetter: false },
          ]
        : farmType === 1
          ? [
              { x: 0.5, z: 14.5, y: blockY + 0.08, rotY: 0.5 + rng() * 0.9, withLetter: false },
              { x: 0.5, z: 21.5, y: blockY + 0.08, rotY: -0.5 + rng() * 0.9, withLetter: false },
              { x: 1.0, z: 7.5, y: blockY + 0.08, rotY: 1.1 + rng() * 0.8, withLetter: false },
              { x: 9.5, z: 22.5, y: blockY + 0.08, rotY: -1.2 + rng() * 0.8, withLetter: false },
            ]
          : farmType === 2
            ? [
                { x: 0.0, z: 14.0, y: blockY + 0.07, rotY: 0.4 + rng() * 1.0, withLetter: false },
                { x: 0.0, z: 4.0, y: blockY + 0.07, rotY: -0.8 + rng() * 1.0, withLetter: false },
                { x: 0.0, z: -8.0, y: blockY + 0.07, rotY: 1.2 + rng() * 1.0, withLetter: false },
                { x: 11.5, z: -5.5, y: blockY + 0.045, rotY: -0.4 + rng() * 0.8, withLetter: false },
              ]
            : isMonoLoopBlock
              ? [
                  { x: -19.0, z: 16.0, y: blockY + 0.045, rotY: 0.6 + rng() * 0.9, withLetter: false },
                  { x: 18.0, z: -16.0, y: blockY + 0.045, rotY: -2.2 + rng() * 0.9, withLetter: false },
                  { x: -18.0, z: -12.0, y: blockY + 0.045, rotY: 1.3 + rng() * 0.9, withLetter: false },
                  { x: 18.0, z: 14.0, y: blockY + 0.045, rotY: -0.7 + rng() * 0.9, withLetter: false },
                ]
              : [
                  { x: 0.0, z: 18.5, y: blockY + 0.07, rotY: 0.3 + rng() * 0.9, withLetter: false },
                  { x: -16.0, z: -8.5, y: blockY + 0.045, rotY: 0.2 + rng() * 0.9, withLetter: false },
                  { x: -6.5, z: 8.0, y: blockY + 0.045, rotY: -0.8 + rng() * 0.9, withLetter: false },
                  { x: 8.5, z: 3.0, y: blockY + 0.045, rotY: 1.6 + rng() * 0.9, withLetter: false },
                ];
    const farmStart = Math.abs(hashCoords(seed, bx, bz, 887)) % rawFarmSpots.length;
    const orderedFarmSpots = [
      ...rawFarmSpots.slice(farmStart),
      ...rawFarmSpots.slice(0, farmStart),
    ];
    placeStreetCrowdAndLetters(
      surfaceGroup,
      orderedFarmSpots,
      bx,
      bz,
      cx,
      cz,
      0,
      key,
      blockLabel,
      rng,
      artifacts,
      lightAnchors,
      staticCasters,
      { zone: 'country', maxCount: 1, colliders, colliderPad: 0.75 }
    );

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    // Pre-bake perspective-shadowed interior warm lights occluded by pierced exterior walls + interior framing!
    let farmInterior: HotelInteriorZone | undefined;
    if (interiorBounds && interiorFloors.length > 0) {
      const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
      const lightOccPool: StaticOccluderRecord[] = [...surfaceOccluders, ...interiorOccs];
      const farmLights: ConeLightData[] = [];
      for (let li = 0; li < interiorLightSpecs.length; li++) {
        const ls = interiorLightSpecs[li];
        const ox = cx + ls.x;
        const oy = ls.y - 0.08 + blockY;
        const oz = cz + ls.z;
        const dir = new THREE.Vector3(ls.dx, ls.dy, ls.dz).normalize();
        const outerRad = THREE.MathUtils.degToRad(ls.outerDeg);
        const cone: ConeLightData = {
          id: `farm_int_${bx}_${bz}_${li}`,
          origin: new THREE.Vector3(ox, oy, oz),
          direction: dir,
          cosInner: Math.cos(THREE.MathUtils.degToRad(ls.innerDeg)),
          cosOuter: Math.cos(outerRad),
          sinOuter: Math.sin(outerRad),
          range: ls.range,
          color: ls.color,
          intensity: ls.intensity,
          isUnderground: false,
          includeDynamicVehicles: false,
        };
        const filteredPool = lightOccPool.filter((occ) => {
          if (occ.sphereRadius >= 3.2) return true;
          const dx = occ.sphereCenter.x - ox;
          const dy = occ.sphereCenter.y - oy;
          const dz = occ.sphereCenter.z - oz;
          return dx * dx + dy * dy + dz * dz > 0.55 * 0.55;
        });
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          filteredPool,
          cone,
          ls.range + 3.0,
          -1,
          -1,
          0.035
        );
        farmLights.push(cone);
      }
      farmInterior = {
        worldX: cx,
        worldZ: cz,
        rotSteps: 0,
        minX: interiorBounds.minX,
        maxX: interiorBounds.maxX,
        minZ: interiorBounds.minZ,
        maxZ: interiorBounds.maxZ,
        ceilY: interiorBounds.ceilY + blockY,
        floors: interiorFloors,
        stairs: interiorStairs,
        isVisible: false,
        doorOpenAmount: 1,
        interiorOccluders: interiorOccs,
        interiorLights: farmLights,
      };
    }

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, -1, cz - 38),
      new THREE.Vector3(cx + 38, 22 + blockY, cz + 38)
    );

    return {
      key,
      bx,
      bz,
      kind: 'farm',
      name: blockLabel,
      group: blockGroup,
      surfaceGroup,
      hotelInteriorGroup: farmInterior ? hotelInteriorGroup : undefined,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      hotelInterior: farmInterior,
      windmillRotors: windmillRotors.length > 0 ? windmillRotors : undefined,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      rainShelters,
      ladders: ladders.length > 0 ? ladders : undefined,
      lightAnchors,
    };
  }

  // =========================================================================
  // 5–7. OUTER COUNTRY WILDERNESS BLOCKS:
  //      - Scrub Grass (`scrub_grass`)
  //      - Rocky Dirt (`rocky_dirt`)
  //      - Rock Formation (`rock_formation`)
  // Smoothly varying up to 10m elevation & blending organically into the
  // distant snow-capped mountains at r = 100 blocks!
  // =========================================================================

  function buildWildernessBlock(
    variant: 'scrub_grass' | 'rocky_dirt' | 'rock_formation',
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    const isRoadlessWilderness = Math.hypot(bx, bz) >= COUNTRY_WILDERNESS_BLOCKS;
    const isWestRailCol = bx === -2 || bx === -1;

    // 1. Terrain surface mesh
    if (isRoadlessWilderness) {
      // Seamless 14x14 smooth terrain mesh with continuous 3-way biome splatting
      const terrainGeo = buildSmoothWildernessTerrainGeo(cx, cz);
      const terrainMesh = new THREE.Mesh(terrainGeo, wildernessTerrainMat);
      terrainMesh.receiveShadow = true;
      surfaceGroup.add(terrainMesh);
    } else {
      // Farm-mix transition band (60 <= r < 70): match adjacent farm wobbly dirt roads + draped scrub/dirt slab
      const roadGeo = buildWobblyCountryRoadGeo(bx, bz, cx, cz);
      const roadMesh = new THREE.Mesh(roadGeo, dirtRoadMat);
      roadMesh.receiveShadow = true;
      surfaceGroup.add(roadMesh);

      const slabGeo = buildWobblyCountryMeadowGeo(bx, bz, cx, cz);
      const slabMesh = new THREE.Mesh(
        slabGeo,
        variant === 'scrub_grass' ? scrubGrassMat : rockyDirtMat
      );
      slabMesh.receiveShadow = true;
      surfaceGroup.add(slabMesh);
    }

    const sampleGroundY = (lx: number, lz: number): number => {
      const base = evalWildernessSurfaceHeight(cx + lx, cz + lz);
      if (!isRoadlessWilderness && Math.abs(lx) <= BLOCK_SIZE * 0.5 && Math.abs(lz) <= BLOCK_SIZE * 0.5) {
        return base + 0.045;
      }
      return base;
    };

    // Instanced prop buckets (minimal draw calls per block)
    const graniteBoulderMats: THREE.Matrix4[] = [];
    const sandstoneBoulderMats: THREE.Matrix4[] = [];
    const slateBoulderMats: THREE.Matrix4[] = [];
    const scrubBushMats: THREE.Matrix4[] = [];
    const scrubJuniperMats: THREE.Matrix4[] = [];
    const scrubTuftMats: THREE.Matrix4[] = [];
    const scrubTrunkMats: THREE.Matrix4[] = [];

    let minBlockY = 0;
    let maxBlockY = 4;
    for (const sx of [-35, 0, 35]) {
      for (const sz of [-35, 0, 35]) {
        const y = sampleGroundY(sx, sz);
        if (y < minBlockY) minBlockY = y;
        if (y > maxBlockY) maxBlockY = y;
      }
    }

    const pushInstMatrix = (
      arr: THREE.Matrix4[],
      lx: number,
      ly: number,
      lz: number,
      sx: number,
      sy: number,
      sz: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      _instDummy.position.set(lx, ly, lz);
      _instDummy.rotation.set(rx, ry, rz);
      _instDummy.scale.set(sx, sy, sz);
      _instDummy.updateMatrix();
      arr.push(_instDummy.matrix.clone());
    };

    const isClearForProp = (lx: number, lz: number, pad: number, allowMountainToe = false): boolean => {
      const wx = cx + lx;
      const wz = cz + lz;
      if (isPointInWestRailClearance(wx, wz, pad)) return false;
      if (isPointInRiverChannel(wx, wz, pad + 3.5)) return false;
      // Keep Ski Chalet base station, footpath & lower cable launch corridor completely clear
      if (wx >= -196.0 - pad && wx <= -124.0 + pad && wz >= -7075.0 - pad && wz <= -6960.0 + pad) {
        return false;
      }
      // Keep Sector 80 Salvage Barn, wide market outbuildings & wrecking yards completely clear
      if (
        wx >= SALVAGE_CLEAR_MIN_X - pad &&
        wx <= SALVAGE_CLEAR_MAX_X + pad &&
        wz >= SALVAGE_CLEAR_MIN_Z - pad &&
        wz <= SALVAGE_CLEAR_MAX_Z + pad
      ) {
        return false;
      }
      // Keep Sector IX Secret Science Installation plateau, proving yard & scrubland Jeep trail clear
      if (
        wx >= SCIENCE_BASE_CLEAR_MIN_X - pad &&
        wx <= SCIENCE_BASE_CLEAR_MAX_X + pad &&
        wz >= SCIENCE_BASE_CLEAR_MIN_Z - pad &&
        wz <= SCIENCE_BASE_CLEAR_MAX_Z + pad
      ) {
        return false;
      }
      if (isPointNearScienceJeepTrail(wx, wz, pad)) {
        return false;
      }
      // Keep vegetation off rising mountain cliffs while allowing occasional foothill boulders at the jagged toe
      const maxMtnDist = allowMountainToe ? 10.0 : 3.0;
      if (getSignedMountainDistM(wx, wz) > maxMtnDist) return false;
      if (!isRoadlessWilderness && (Math.abs(lx) > 27.5 - pad * 0.3 || Math.abs(lz) > 27.5 - pad * 0.3)) {
        return false;
      }
      return true;
    };

    // Helper: place an embedded angular boulder with collider + watertight moonlight shadow caster
    const addBoulder = (
      lx: number,
      lz: number,
      rx: number,
      ry: number,
      rz: number,
      matKind: 0 | 1 | 2,
      withCollider = true,
      withShadow = true
    ) => {
      const gy = sampleGroundY(lx, lz);
      const yaw = rng() * Math.PI * 2;
      const tiltX = (rng() - 0.5) * 0.22;
      const tiltZ = (rng() - 0.5) * 0.22;
      // Embed bottom solidly into sloped terrain so boulders never float on 10m hillsides
      const centerY = gy + ry * 0.42;
      const targetArr =
        matKind === 0 ? graniteBoulderMats : matKind === 1 ? sandstoneBoulderMats : slateBoulderMats;
      pushInstMatrix(targetArr, lx, centerY, lz, rx, ry, rz, tiltX, yaw, tiltZ);
      const topY = centerY + ry * 0.96;
      if (topY > maxBlockY) maxBlockY = topY;

      if (withShadow) {
        const shH = Math.max(0.45, ry * 1.45);
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          0,
          lx,
          gy + shH * 0.42,
          lz,
          rx * 1.55,
          shH,
          rz * 1.55
        );
      }
      if (withCollider && Math.max(rx, rz) >= 0.65) {
        const rad = Math.max(rx, rz) * 0.82;
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, lx, lz, rad, rad, topY, gy - 0.8)
        );
      }
    };

    // Helper: place a low sagebrush / chaparral scrub bush cluster with soft moonlight shadow
    const addScrubBush = (lx: number, lz: number, scale: number, juniper: boolean) => {
      const gy = sampleGroundY(lx, lz);
      const lobes = 2 + Math.floor(rng() * 2);
      const target = juniper ? scrubJuniperMats : scrubBushMats;
      for (let i = 0; i < lobes; i++) {
        const ox = i === 0 ? 0 : (rng() - 0.5) * scale * 0.9;
        const oz = i === 0 ? 0 : (rng() - 0.5) * scale * 0.9;
        const s = scale * (i === 0 ? 1.0 : 0.68 + rng() * 0.28);
        const h = s * (0.58 + rng() * 0.22);
        const lgy = sampleGroundY(lx + ox, lz + oz);
        pushInstMatrix(target, lx + ox, lgy + h * 0.42, lz + oz, s, h, s * (0.85 + rng() * 0.3), 0, rng() * Math.PI * 2, 0);
      }
      if (scale >= 0.72) {
        const shH = scale * 0.85;
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, gy + shH * 0.45, lz, scale * 1.4, shH, scale * 1.4);
      }
    };

    // Helper: place a gnarled windswept scrub juniper / highland pine tree grounded deeply on slope
    const addWindsweptTree = (lx: number, lz: number, scale: number) => {
      const gy = sampleGroundY(lx, lz);
      const trunkH = (2.4 + rng() * 1.8) * scale;
      const trunkR = 0.20 * scale;
      const leanX = (rng() - 0.5) * 0.20;
      const leanZ = (rng() - 0.5) * 0.20;
      pushInstMatrix(scrubTrunkMats, lx, gy + trunkH * 0.5 - 0.35, lz, trunkR * 2, trunkH + 0.7, trunkR * 2, leanX, rng() * Math.PI, leanZ);
      const topX = lx + Math.sin(leanZ) * trunkH * 0.6;
      const topZ = lz + Math.sin(leanX) * trunkH * 0.6;
      const crownBaseY = gy + trunkH * 0.82;
      const tiers = 2 + Math.floor(rng() * 2);
      for (let t = 0; t < tiers; t++) {
        const cr = (1.35 + rng() * 0.65 - t * 0.28) * scale;
        const ch = (0.85 + rng() * 0.35) * scale;
        pushInstMatrix(
          scrubJuniperMats,
          topX + (rng() - 0.5) * 0.7 * scale,
          crownBaseY + t * 0.75 * scale,
          topZ + (rng() - 0.5) * 0.7 * scale,
          cr,
          ch,
          cr * (0.85 + rng() * 0.3),
          0,
          rng() * Math.PI * 2,
          0
        );
      }
      const treeTopY = crownBaseY + tiers * 0.9 * scale + 0.8;
      if (treeTopY > maxBlockY) maxBlockY = treeTopY;
      pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, gy + trunkH * 0.5, lz, trunkR * 2.2, trunkH, trunkR * 2.2);
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        0,
        topX,
        crownBaseY + tiers * 0.45 * scale,
        topZ,
        2.3 * scale,
        1.7 * scale,
        2.3 * scale
      );
      colliders.push(localBoxToWorldAABB(cx, cz, 0, lx, lz, trunkR + 0.22, trunkR + 0.22, gy + trunkH, gy - 0.6));
    };

    const scatterSpan = isRoadlessWilderness ? 31.5 : 25.5;

    // ---------------------------------------------------------------------
    // A. SCRUB GRASS BLOCK (`scrub_grass`)
    // ---------------------------------------------------------------------
    if (variant === 'scrub_grass') {
      // Rich sagebrush & chaparral scrub bushes
      const bushCount = 16 + Math.floor(rng() * 10);
      for (let i = 0; i < bushCount; i++) {
        const lx = (rng() * 2 - 1) * scatterSpan;
        const lz = (rng() * 2 - 1) * scatterSpan;
        if (!isClearForProp(lx, lz, 2.2)) continue;
        addScrubBush(lx, lz, 0.55 + rng() * 0.85, rng() < 0.32);
      }

      // Dry highland bunchgrass tufts scattered across the slopes
      const tuftCount = 34 + Math.floor(rng() * 18);
      for (let i = 0; i < tuftCount; i++) {
        const lx = (rng() * 2 - 1) * scatterSpan;
        const lz = (rng() * 2 - 1) * scatterSpan;
        if (!isClearForProp(lx, lz, 1.5)) continue;
        const gy = sampleGroundY(lx, lz);
        const s = 0.55 + rng() * 0.75;
        const h = 0.45 + rng() * 0.55;
        pushInstMatrix(scrubTuftMats, lx, gy - 0.02, lz, s, h, s, 0, rng() * Math.PI * 2, 0);
      }

      // Occasional weathered boulders peeking out of the scrub
      const rockCount = 3 + Math.floor(rng() * 4);
      for (let i = 0; i < rockCount; i++) {
        const lx = (rng() * 2 - 1) * (scatterSpan - 2.0);
        const lz = (rng() * 2 - 1) * (scatterSpan - 2.0);
        if (!isClearForProp(lx, lz, 3.5)) continue;
        const rBase = 0.7 + rng() * 1.4;
        addBoulder(lx, lz, rBase * (0.9 + rng() * 0.45), rBase * (0.55 + rng() * 0.35), rBase * (0.85 + rng() * 0.45), rng() < 0.6 ? 0 : 1);
      }

      // 2-4 gnarled windswept highland juniper trees
      const treeCount = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < treeCount; i++) {
        const lx = (rng() * 2 - 1) * (scatterSpan - 3.5);
        const lz = (rng() * 2 - 1) * (scatterSpan - 3.5);
        if (!isClearForProp(lx, lz, 4.5)) continue;
        addWindsweptTree(lx, lz, 0.85 + rng() * 0.55);
      }
    }

    // ---------------------------------------------------------------------
    // B. ROCKY DIRT BLOCK (`rocky_dirt`)
    // ---------------------------------------------------------------------
    if (variant === 'rocky_dirt') {
      // Scattered angular boulders & scree clusters
      const clusterCount = 4 + Math.floor(rng() * 4);
      for (let c = 0; c < clusterCount; c++) {
        const clx = (rng() * 2 - 1) * (scatterSpan - 3.0);
        const clz = (rng() * 2 - 1) * (scatterSpan - 3.0);
        if (!isClearForProp(clx, clz, 4.2)) continue;
        const matKind: 0 | 1 | 2 = rng() < 0.42 ? 0 : rng() < 0.78 ? 1 : 2;
        const mainR = 1.0 + rng() * 1.9;
        addBoulder(
          clx,
          clz,
          mainR * (0.9 + rng() * 0.45),
          mainR * (0.55 + rng() * 0.45),
          mainR * (0.85 + rng() * 0.45),
          matKind
        );
        // Companion scree stones around main boulder
        const subCount = 1 + Math.floor(rng() * 3);
        for (let s = 0; s < subCount; s++) {
          const ang = rng() * Math.PI * 2;
          const dist = mainR * (1.0 + rng() * 1.15);
          const sx = clx + Math.cos(ang) * dist;
          const sz = clz + Math.sin(ang) * dist;
          if (!isClearForProp(sx, sz, 2.4)) continue;
          const sr = 0.42 + rng() * 0.72;
          addBoulder(sx, sz, sr * 1.1, sr * 0.65, sr, matKind, sr > 0.7, sr > 0.65);
        }
      }

      // Low fractured rock slabs emerging from the dirt
      const slabCount = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < slabCount; i++) {
        const lx = (rng() * 2 - 1) * (scatterSpan - 4.0);
        const lz = (rng() * 2 - 1) * (scatterSpan - 4.0);
        if (!isClearForProp(lx, lz, 4.8)) continue;
        addBoulder(lx, lz, 2.2 + rng() * 1.8, 0.75 + rng() * 0.65, 1.5 + rng() * 1.3, rng() < 0.5 ? 2 : 1);
      }

      // Sparse hardy scrub bushes & dry tufts tucked across the dirt
      const bushCount = 3 + Math.floor(rng() * 4);
      for (let i = 0; i < bushCount; i++) {
        const lx = (rng() * 2 - 1) * scatterSpan;
        const lz = (rng() * 2 - 1) * scatterSpan;
        if (!isClearForProp(lx, lz, 2.0)) continue;
        addScrubBush(lx, lz, 0.42 + rng() * 0.45, false);
      }
      const tuftCount = 10 + Math.floor(rng() * 8);
      for (let i = 0; i < tuftCount; i++) {
        const lx = (rng() * 2 - 1) * scatterSpan;
        const lz = (rng() * 2 - 1) * scatterSpan;
        if (!isClearForProp(lx, lz, 1.5)) continue;
        const gy = sampleGroundY(lx, lz);
        pushInstMatrix(scrubTuftMats, lx, gy - 0.02, lz, 0.45 + rng() * 0.45, 0.35 + rng() * 0.35, 0.45 + rng() * 0.45, 0, rng() * Math.PI * 2, 0);
      }
    }

    // ---------------------------------------------------------------------
    // C. ROCK FORMATION BLOCK (`rock_formation` — monumental crags, mesas & stone arches)
    // ---------------------------------------------------------------------
    if (variant === 'rock_formation') {
      const formVariant = hashCoords(seed, bx, bz, 733) % 3;
      const formMatKind: 0 | 1 | 2 = (hashCoords(seed, bx, bz, 757) % 3) as 0 | 1 | 2;
      const formRockMat =
        formMatKind === 0 ? graniteRockMat : formMatKind === 1 ? sandstoneRockMat : darkSlateRockMat;
      const formYaw = rng() * Math.PI * 2;
      const cosF = Math.cos(formYaw);
      const sinF = Math.sin(formYaw);

      // Keep West Rail corridor completely clear: shift hero rock massif well off the tracks
      const centerLx = isWestRailCol ? (bx === -1 ? 15.0 : -15.0) : (rng() - 0.5) * 14.0;
      const centerLz = (rng() - 0.5) * 14.0;

      const bakeGroup = new THREE.Group();
      const tmpGeos: THREE.BufferGeometry[] = [];
      const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
        tmpGeos.push(g);
        return g;
      };

      const toBlockXZ = (ox: number, oz: number): [number, number] => [
        centerLx + ox * cosF - oz * sinF,
        centerLz + ox * sinF + oz * cosF,
      ];

      // Helper: build a deeply grounded tapered rock crag/pillar with shadow caster & collider
      const addRockPrism = (
        ox: number,
        oz: number,
        rBot: number,
        rTop: number,
        height: number,
        sides: number,
        tiltX = 0,
        tiltZ = 0,
        baseOffsetY = 0,
        addCollider = true
      ) => {
        const [lx, lz] = toBlockXZ(ox, oz);
        const wx = cx + lx;
        const wz = cz + lz;
        if (isPointInWestRailClearance(wx, wz, rBot + 2.5)) return;
        if (wx >= -198.0 - rBot && wx <= -122.0 + rBot && wz >= -7080.0 - rBot && wz <= -6958.0 + rBot) {
          return;
        }
        if (
          wx >= SCIENCE_BASE_CLEAR_MIN_X - rBot &&
          wx <= SCIENCE_BASE_CLEAR_MAX_X + rBot &&
          wz >= SCIENCE_BASE_CLEAR_MIN_Z - rBot &&
          wz <= SCIENCE_BASE_CLEAR_MAX_Z + rBot
        ) {
          return;
        }
        if (isPointNearScienceJeepTrail(wx, wz, rBot + 1.5)) {
          return;
        }
        if (getSignedMountainDistM(wx, wz) > 12.0) return;
        const gy = sampleGroundY(lx, lz);
        const embed = baseOffsetY > 0.2 ? 0.0 : 2.2;
        const totalH = height + embed;
        const geo = regTmp(new THREE.CylinderGeometry(rTop, rBot, totalH, sides, 2));
        // Organically facet rock vertices for natural alpine crag silhouette
        const pos = geo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const vx = pos.getX(i);
          const vy = pos.getY(i);
          const vz = pos.getZ(i);
          const jitter =
            1.0 +
            0.13 * Math.sin(vx * 0.9 + vy * 0.55 + ox) +
            0.10 * Math.cos(vz * 1.1 - vy * 0.42 + oz);
          pos.setXYZ(i, vx * jitter, vy, vz * jitter);
        }
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, formRockMat);
        const midY = gy + baseOffsetY + (height - embed) * 0.5;
        mesh.position.set(lx, midY, lz);
        mesh.rotation.set(tiltX, formYaw + rng() * 0.8, tiltZ);
        mesh.receiveShadow = true;
        bakeGroup.add(mesh);

        const topY = gy + baseOffsetY + height;
        if (topY > maxBlockY) maxBlockY = topY;

        // Watertight CCW static shadow caster matching the rock crag volume
        const shTemplate = rTop < rBot * 0.7 ? haystackOccluder : unitCylinderOccluder;
        const shRad = rBot * 0.94;
        const shH = height + embed * 0.35;
        pushStaticPrismCaster(
          staticCasters,
          shTemplate,
          cx,
          cz,
          0,
          lx,
          gy + baseOffsetY + (height - embed * 0.35) * 0.5,
          lz,
          shRad,
          shH,
          shRad
        );
        if (addCollider) {
          const colR = Math.max(rBot, rTop) * 0.92;
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, lx, lz, colR, colR, topY, gy + baseOffsetY - 1.2)
          );
        }
      };

      if (formVariant === 0) {
        // VARIANT 0: Towering Alpine Granite Spire / Tor Crag
        const mainH = 11.5 + rng() * 8.0;
        const mainR = 4.6 + rng() * 2.2;
        addRockPrism(0, 0, mainR, mainR * 0.32, mainH, 7, (rng() - 0.5) * 0.14, (rng() - 0.5) * 0.14);
        // Flanking rocky buttresses & secondary spires
        const buttressCount = 4 + Math.floor(rng() * 3);
        for (let i = 0; i < buttressCount; i++) {
          const ang = (i / buttressCount) * Math.PI * 2 + rng() * 0.45;
          const dist = mainR * (0.85 + rng() * 0.7);
          const br = mainR * (0.45 + rng() * 0.3);
          const bh = mainH * (0.38 + rng() * 0.42);
          addRockPrism(
            Math.cos(ang) * dist,
            Math.sin(ang) * dist,
            br,
            br * (0.38 + rng() * 0.28),
            bh,
            6,
            (rng() - 0.5) * 0.18,
            (rng() - 0.5) * 0.18
          );
        }
      } else if (formVariant === 1) {
        // VARIANT 1: Stratified Mesa / Stepped Escarpment Bluff
        const mesaH = 6.5 + rng() * 6.0;
        const baseR = 8.2 + rng() * 3.0;
        // Tier 1: broad base plinth
        addRockPrism(0, 0, baseR, baseR * 0.84, mesaH * 0.48, 8);
        // Tier 2: stepped middle rock bench
        addRockPrism(
          (rng() - 0.5) * 2.2,
          (rng() - 0.5) * 2.2,
          baseR * 0.72,
          baseR * 0.64,
          mesaH * 0.42,
          8,
          0,
          0,
          mesaH * 0.42
        );
        // Tier 3: bold overhanging caprock crest
        addRockPrism(
          (rng() - 0.5) * 2.6,
          (rng() - 0.5) * 2.6,
          baseR * 0.52,
          baseR * 0.58,
          mesaH * 0.28,
          7,
          0,
          0,
          mesaH * 0.78
        );
        // Flanking talus ribs
        for (let i = 0; i < 3; i++) {
          const ang = (i / 3) * Math.PI * 2 + rng() * 0.7;
          addRockPrism(Math.cos(ang) * (baseR * 0.92), Math.sin(ang) * (baseR * 0.92), 3.4, 1.8, mesaH * 0.45, 6);
        }
      } else {
        // VARIANT 2: Walkable Natural Stone Arch & Twin Crag Pillars
        const pillarSep = 5.8 + rng() * 1.6;
        const archH = 9.5 + rng() * 5.0;
        const pillarR = 3.2 + rng() * 0.9;
        addRockPrism(-pillarSep, 0, pillarR * 1.15, pillarR * 0.72, archH, 7, 0, -0.09);
        addRockPrism(pillarSep, 0, pillarR * 1.15, pillarR * 0.72, archH * (0.94 + rng() * 0.12), 7, 0, 0.09);

        // Massive natural stone bridge spanning cleanly overhead (walkable clearance underneath!)
        const [blx, blz] = toBlockXZ(0, 0);
        const archWx = cx + blx;
        const archWz = cz + blz;
        const archInScienceBase =
          (archWx >= SCIENCE_BASE_CLEAR_MIN_X - (pillarSep + 4.0) &&
            archWx <= SCIENCE_BASE_CLEAR_MAX_X + (pillarSep + 4.0) &&
            archWz >= SCIENCE_BASE_CLEAR_MIN_Z - (pillarSep + 4.0) &&
            archWz <= SCIENCE_BASE_CLEAR_MAX_Z + (pillarSep + 4.0)) ||
          isPointNearScienceJeepTrail(archWx, archWz, pillarSep + 3.0);
        if (!archInScienceBase && !isPointInWestRailClearance(archWx, archWz, pillarSep + 3.0)) {
          const bridgeGy = Math.max(
            sampleGroundY(...toBlockXZ(-pillarSep, 0)),
            sampleGroundY(...toBlockXZ(pillarSep, 0)),
            sampleGroundY(blx, blz)
          );
          const spanW = pillarSep * 2 + pillarR * 1.25;
          const beamH = 2.8 + rng() * 1.1;
          const beamD = 3.8 + rng() * 1.2;
          const beamBottomY = bridgeGy + archH - beamH - 0.55;
          const beamMidY = beamBottomY + beamH * 0.5;
          const lintelGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(spanW, beamH, beamD, 4, 2, 2), spanW, beamH, beamD, 6));
          const lPos = lintelGeo.attributes.position as THREE.BufferAttribute;
          for (let i = 0; i < lPos.count; i++) {
            const lxV = lPos.getX(i);
            const lyV = lPos.getY(i);
            const lzV = lPos.getZ(i);
            // Gentle upward stone arch camber at center of span
            const uSpan = lxV / (spanW * 0.5);
            const archLift = (1 - uSpan * uSpan) * 1.15;
            const crag = 0.22 * Math.sin(lxV * 0.8 + lzV * 1.1);
            lPos.setXYZ(i, lxV, lyV + archLift + crag, lzV + 0.18 * Math.cos(lxV * 0.7));
          }
          lintelGeo.computeVertexNormals();
          const lintelMesh = new THREE.Mesh(lintelGeo, formRockMat);
          lintelMesh.position.set(blx, beamMidY, blz);
          lintelMesh.rotation.y = formYaw;
          lintelMesh.receiveShadow = true;
          bakeGroup.add(lintelMesh);

          if (beamMidY + beamH + 1.5 > maxBlockY) maxBlockY = beamMidY + beamH + 1.5;
          // Shadow caster for the overhead arch span (uses OBB-aligned rotation via group or horizontal box segments)
          const segs = 3;
          for (let s = 0; s < segs; s++) {
            const u = ((s + 0.5) / segs - 0.5) * (spanW * 0.78);
            const [slx, slz] = toBlockXZ(u, 0);
            const archArch = (1 - (u / (spanW * 0.5)) ** 2) * 1.05;
            pushStaticBoxCaster(
              staticCasters,
              cx,
              cz,
              0,
              slx,
              beamMidY + archArch,
              slz,
              spanW / segs + 0.4,
              beamH,
              beamD * 0.92
            );
          }
          // Elevated collider for lintel only (minY = beamBottomY -> leaves archway cleanly walkable underneath!)
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, blx, blz, spanW * 0.45, beamD * 0.5, beamMidY + beamH + 1.2, beamBottomY)
          );
        }
      }

      // Talus boulder ring & sparse hardy juniper around the rock formation
      const talusCount = 9 + Math.floor(rng() * 7);
      for (let i = 0; i < talusCount; i++) {
        const ang = (i / talusCount) * Math.PI * 2 + rng() * 0.5;
        const dist = 6.5 + rng() * 19.0;
        const lx = THREE.MathUtils.clamp(centerLx + Math.cos(ang) * dist, -31.0, 31.0);
        const lz = THREE.MathUtils.clamp(centerLz + Math.sin(ang) * dist, -31.0, 31.0);
        if (!isClearForProp(lx, lz, 3.2)) continue;
        const r = 0.8 + rng() * 1.9;
        addBoulder(lx, lz, r * (0.9 + rng() * 0.45), r * (0.55 + rng() * 0.45), r * (0.85 + rng() * 0.45), formMatKind);
      }

      const bushCount = 4 + Math.floor(rng() * 4);
      for (let i = 0; i < bushCount; i++) {
        const lx = (rng() * 2 - 1) * scatterSpan;
        const lz = (rng() * 2 - 1) * scatterSpan;
        if (!isClearForProp(lx, lz, 2.2)) continue;
        addScrubBush(lx, lz, 0.5 + rng() * 0.55, rng() < 0.6);
      }

      const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
      for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
      for (let i = 0; i < bakedParts.length; i++) {
        const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = true;
        surfaceGroup.add(mesh);
      }
    }

    // Flush instanced wilderness props (0-6 draw calls total)
    if (graniteBoulderMats.length > 0) {
      surfaceGroup.add(buildInstancedMeshFromMatrices(boulderGeo, graniteRockMat, graniteBoulderMats));
    }
    if (sandstoneBoulderMats.length > 0) {
      surfaceGroup.add(buildInstancedMeshFromMatrices(boulderGeo, sandstoneRockMat, sandstoneBoulderMats));
    }
    if (slateBoulderMats.length > 0) {
      surfaceGroup.add(buildInstancedMeshFromMatrices(boulderGeo, darkSlateRockMat, slateBoulderMats));
    }
    if (scrubBushMats.length > 0) {
      surfaceGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, scrubBushMat, scrubBushMats));
    }
    if (scrubJuniperMats.length > 0) {
      surfaceGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, scrubJuniperMat, scrubJuniperMats));
    }
    if (scrubTuftMats.length > 0) {
      surfaceGroup.add(buildInstancedMeshFromMatrices(scrubTuftGeo, scrubDryTuftMat, scrubTuftMats));
    }
    if (scrubTrunkMats.length > 0) {
      surfaceGroup.add(buildInstancedMeshFromMatrices(unitCylGeo, barkMat, scrubTrunkMats));
    }

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, minBlockY - 2, cz - 38),
      new THREE.Vector3(cx + 38, maxBlockY + 4, cz + 38)
    );

    const blockLabel =
      variant === 'scrub_grass'
        ? 'Highland Scrub'
        : variant === 'rocky_dirt'
        ? 'Rocky Foothills'
        : 'Alpine Rock Formation';

    return {
      key,
      bx,
      bz,
      kind: variant,
      name: blockLabel,
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      lightAnchors,
    };
  }

  function buildScrubGrassBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    return buildWildernessBlock('scrub_grass', bx, bz, cx, cz, rng, key);
  }

  function buildRockyDirtBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    return buildWildernessBlock('rocky_dirt', bx, bz, cx, cz, rng, key);
  }

  function buildRockFormationBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    return buildWildernessBlock('rock_formation', bx, bz, cx, cz, rng, key);
  }

  return {
    buildSmallHouseBlock,
    buildParkBlock,
    buildVillageBlock,
    buildFarmBlock,
    buildScrubGrassBlock,
    buildRockyDirtBlock,
    buildRockFormationBlock,
  };
}
